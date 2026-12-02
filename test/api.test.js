import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { hashPassword, verifyPassword } from '../server/security.js';
import { isValidCpf } from '../server/validators.js';

const CPFS = ['529.982.247-25', '111.444.777-35', '935.411.347-80', '390.533.447-05'];
const PASS = 'Senha1234';

let app;
let base;

before(async () => {
  app = createApp(loadConfig({ DB_PATH: ':memory:', PORT: '0', HOST: '127.0.0.1' }));
  await app.init();
  await app.users.createAdmin({ username: 'admin', name: 'Administrador', password: PASS });
  const { port } = await app.listen();
  base = `http://127.0.0.1:${port}`;
});
after(() => app.close());

/** Mini cliente HTTP que guarda o cookie de sessão. */
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.getSetCookie?.()[0];
    if (set) cookie = set.startsWith('odres9_sid=;') || /Max-Age=0/.test(set) ? '' : set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };
}

async function loginAs(username, password = PASS) {
  const api = client();
  const r = await api('POST', '/api/auth/login', { username, password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return api;
}

const record = (extra = {}) => ({
  store: 'Limeira Shopping',
  seller: 'Fulano',
  customer: 'Cliente Teste',
  phone: '(19) 99999-0000',
  callDate: '2026-11-20',
  outcome: 'Sem resposta',
  purchased: 'Não',
  saleValue: 0,
  ...extra,
});

describe('utilitários', () => {
  test('valida CPF', () => {
    for (const c of CPFS) assert.equal(isValidCpf(c), true, c);
    assert.equal(isValidCpf('111.111.111-11'), false);
    assert.equal(isValidCpf('123.456.789-00'), false);
  });

  test('hash de senha', async () => {
    const hash = await hashPassword('abc12345');
    assert.equal(await verifyPassword('abc12345', hash), true);
    assert.equal(await verifyPassword('errada123', hash), false);
  });
});

describe('autenticação', () => {
  test('rotas protegidas exigem login', async () => {
    const r = await client()('GET', '/api/data');
    assert.equal(r.status, 401);
  });

  test('login válido, /api/me e logout', async () => {
    const api = await loginAs('admin');
    const me = await api('GET', '/api/me');
    assert.equal(me.data.profile.role, 'Supervisor');
    assert.ok(me.data.stores.length >= 4);
    await api('POST', '/api/auth/logout');
    assert.equal((await api('GET', '/api/me')).status, 401);
  });

  test('senha errada não revela se o login existe', async () => {
    const a = await client()('POST', '/api/auth/login', { username: 'admin', password: 'errada123' });
    const b = await client()('POST', '/api/auth/login', { username: 'fantasma', password: 'errada123' });
    assert.equal(a.status, 401);
    assert.equal(a.data.message, b.data.message);
  });

  test('bloqueia a conta após 5 senhas erradas', async () => {
    const admin = await loginAs('admin');
    await admin('POST', '/api/users', {
      sellerName: 'Alvo Bloqueio', username: 'alvo', password: PASS, cpf: CPFS[3], role: 'Vendedor', store: 'Mogi Guaçu',
    });
    for (let i = 0; i < 5; i++) {
      const r = await client()('POST', '/api/auth/login', { username: 'alvo', password: 'errada123' });
      assert.equal(r.status, 401);
    }
    const locked = await client()('POST', '/api/auth/login', { username: 'alvo', password: PASS });
    assert.equal(locked.status, 429);
  });

  test('rejeita POST sem JSON (CSRF) e origem diferente', async () => {
    const r1 = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(r1.status, 415);
    const r2 = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{}',
    });
    assert.equal(r2.status, 403);
  });
});

describe('cadastro público e aprovação', () => {
  const novo = { sellerName: 'Maria Silva', username: 'maria', password: PASS, cpf: CPFS[0], store: 'Pátio Limeira' };

  test('valida os campos', async () => {
    const api = client();
    assert.equal((await api('POST', '/api/auth/register', { ...novo, password: '123' })).status, 400);
    assert.equal((await api('POST', '/api/auth/register', { ...novo, cpf: '123.456.789-00' })).status, 400);
    assert.equal((await api('POST', '/api/auth/register', { ...novo, store: 'Loja Fantasma' })).status, 400);
  });

  test('cadastro fica pendente, não entra, e só entra depois de aprovado', async () => {
    const api = client();
    assert.equal((await api('POST', '/api/auth/register', novo)).status, 200);
    assert.equal((await api('POST', '/api/auth/register', novo)).status, 409);

    const pendente = await client()('POST', '/api/auth/login', { username: 'maria', password: PASS });
    assert.equal(pendente.status, 403);
    assert.equal(pendente.data.code, 'pending');

    const admin = await loginAs('admin');
    const lista = await admin('GET', '/api/users');
    const maria = lista.data.users.find((u) => u.username === 'maria');
    assert.equal(maria.status, 'pendente');
    assert.equal(lista.data.users[0].status, 'pendente', 'pendentes aparecem primeiro');

    assert.equal((await admin('PATCH', '/api/users/maria', { active: true })).status, 200);
    const maria2 = await loginAs('maria');
    const me = await maria2('GET', '/api/me');
    assert.equal(me.data.profile.role, 'Vendedor');
    assert.equal(me.data.profile.store, 'Pátio Limeira');
  });

  test('CPF duplicado é recusado', async () => {
    const r = await client()('POST', '/api/auth/register', { ...novo, username: 'outra' });
    assert.equal(r.status, 409);
  });
});

describe('permissões de usuários', () => {
  test('vendedor não acessa gerenciamento', async () => {
    const maria = await loginAs('maria');
    assert.equal((await maria('GET', '/api/users')).status, 403);
    assert.equal((await maria('POST', '/api/users', {})).status, 403);
  });

  test('gerente só cria vendedores da própria loja e só vê a própria loja', async () => {
    const admin = await loginAs('admin');
    await admin('POST', '/api/users', {
      sellerName: 'Gerente Pátio', username: 'gpatio', password: PASS, cpf: CPFS[1], role: 'Gerente', store: 'Pátio Limeira',
    });
    const ger = await loginAs('gpatio');
    const criado = await ger('POST', '/api/users', {
      sellerName: 'Joao Vendedor', username: 'joao', password: PASS, cpf: CPFS[2], role: 'Supervisor', store: 'Mogi Guaçu',
    });
    assert.equal(criado.status, 201);
    const lista = await ger('GET', '/api/users');
    const joao = lista.data.users.find((u) => u.username === 'joao');
    assert.equal(joao.role, 'Vendedor');
    assert.equal(joao.store, 'Pátio Limeira');
    assert.ok(lista.data.users.every((u) => u.role === 'Vendedor' && u.store === 'Pátio Limeira'));
    assert.equal((await ger('PATCH', '/api/users/admin', { sellerName: 'Hack' })).status, 404);
  });

  test('supervisor não pode rebaixar a si mesmo', async () => {
    const admin = await loginAs('admin');
    const r = await admin('PATCH', '/api/users/admin', { role: 'Vendedor' });
    assert.equal(r.status, 400);
  });

  test('trocar senha exige a senha atual e derruba outras sessões', async () => {
    const a = await loginAs('joao');
    const b = await loginAs('joao');
    assert.equal((await a('PATCH', '/api/me', { password: 'NovaSenha99' })).status, 403);
    assert.equal((await a('PATCH', '/api/me', { password: 'NovaSenha99', currentPassword: PASS })).status, 200);
    assert.equal((await b('GET', '/api/me')).status, 401);
    assert.equal((await a('GET', '/api/me')).status, 200);
    await loginAs('joao', 'NovaSenha99');
  });

  test('redefinir senha com CPF', async () => {
    const api = client();
    const errado = await api('POST', '/api/auth/reset-password', { username: 'maria', cpf: CPFS[1], password: 'Outra12345' });
    assert.equal(errado.status, 400);
    const ok = await api('POST', '/api/auth/reset-password', { username: 'maria', cpf: CPFS[0], password: 'Outra12345' });
    assert.equal(ok.status, 200);
    await loginAs('maria', 'Outra12345');
  });
});

describe('registros', () => {
  test('vendedor cria registro forçando loja e nome; só edita os próprios', async () => {
    const maria = await loginAs('maria', 'Outra12345');
    const criado = await maria('POST', '/api/records', record({ store: 'Mogi Guaçu', seller: 'Outro Nome' }));
    assert.equal(criado.status, 201);

    const { data } = await maria('GET', '/api/data');
    const meu = data.records.find((r) => r.id === criado.data.id);
    assert.equal(meu.store, 'Pátio Limeira');
    assert.equal(meu.seller, 'Maria Silva');
    assert.equal(meu.canEdit, true);

    // registro de outro vendedor, mesma loja
    const joao = await loginAs('joao', 'NovaSenha99');
    const deJoao = await joao('POST', '/api/records', record({ customer: 'Cliente do Joao' }));
    const lista = (await maria('GET', '/api/data')).data.records;
    const visto = lista.find((r) => r.id === deJoao.data.id);
    assert.equal(visto.canEdit, false);
    assert.equal((await maria('PUT', `/api/records/${deJoao.data.id}`, record())).status, 404);
    assert.equal((await maria('DELETE', `/api/records/${deJoao.data.id}`)).status, 404);
  });

  test('isolamento entre lojas e visão do supervisor', async () => {
    const admin = await loginAs('admin');
    await admin('POST', '/api/records', record({ store: 'Mogi Guaçu', customer: 'Cliente Mogi' }));
    const ger = await loginAs('gpatio');
    const doGerente = (await ger('GET', '/api/data')).data.records;
    assert.ok(doGerente.length > 0);
    assert.ok(doGerente.every((r) => r.store === 'Pátio Limeira'));
    const todos = (await admin('GET', '/api/data')).data.records;
    assert.ok(new Set(todos.map((r) => r.store)).size >= 2);
  });

  test('valida dados e permite editar/excluir', async () => {
    const admin = await loginAs('admin');
    assert.equal((await admin('POST', '/api/records', record({ phone: 'abc' }))).status, 400);
    assert.equal((await admin('POST', '/api/records', record({ callDate: '2026-02-31' }))).status, 400);
    assert.equal((await admin('POST', '/api/records', record({ saleValue: -5 }))).status, 400);
    assert.equal((await admin('POST', '/api/records', record({ outcome: 'Qualquer' }))).status, 400);

    const { data } = await admin('POST', '/api/records', record());
    const upd = await admin('PUT', `/api/records/${data.id}`, record({ purchased: 'Sim', saleValue: 1999.9, outcome: 'Venda realizada' }));
    assert.equal(upd.status, 200);
    const after = (await admin('GET', '/api/data')).data.records.find((r) => r.id === data.id);
    assert.equal(after.saleValue, 1999.9);
    assert.equal((await admin('DELETE', `/api/records/${data.id}`)).status, 200);
  });
});

describe('estáticos', () => {
  test('não permite path traversal nem arquivos ocultos', async () => {
    const r1 = await fetch(`${base}/..%2fpackage.json`);
    assert.equal(r1.status, 404);
    const r2 = await fetch(`${base}/%2e%2e/server/config.js`);
    assert.equal(r2.status, 404);
  });

  test('envia cabeçalhos de segurança', async () => {
    const r = await fetch(`${base}/api/health`);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
});
