import { ApiError } from '../http.js';
import { hashCpf, hashPassword, verifyPassword } from '../security.js';
import { toProfile } from './auth.js';
import { ROLES, parseCpf, parseName, parsePassword, parseUsername } from '../validators.js';

const now = () => Date.now();

export function toUserRow(u) {
  return {
    sellerName: u.seller_name,
    username: u.username,
    role: u.role,
    store: u.store || '',
    active: u.status === 'ativo',
    status: u.status,
  };
}

function conflict(error) {
  const msg = String(error?.message ?? '');
  if (/UNIQUE/i.test(msg) && /cpf/i.test(msg)) return new ApiError(409, 'Este CPF já está cadastrado.', 'cpf_taken');
  if (/UNIQUE/i.test(msg)) return new ApiError(409, 'Este login já está em uso.', 'username_taken');
  return error;
}

export function createUserService({ db, config, auth }) {
  const q = {
    byName: db.prepare('SELECT * FROM users WHERE username = ?'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    count: db.prepare('SELECT COUNT(*) AS total FROM users'),
    store: db.prepare('SELECT name FROM stores WHERE name = ? AND active = 1'),
    stores: db.prepare('SELECT name FROM stores WHERE active = 1 ORDER BY name COLLATE NOCASE'),
    insert: db.prepare(
      `INSERT INTO users (username, seller_name, role, store, status, password_hash, cpf_hash, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ),
    listAll: db.prepare(
      `SELECT * FROM users
        ORDER BY (status = 'pendente') DESC, seller_name COLLATE NOCASE`,
    ),
    listStore: db.prepare(
      `SELECT * FROM users WHERE role = 'Vendedor' AND store = ?
        ORDER BY (status = 'pendente') DESC, seller_name COLLATE NOCASE`,
    ),
    update: db.prepare(
      `UPDATE users SET username = ?, seller_name = ?, role = ?, store = ?, status = ?,
              password_hash = ?, cpf_hash = ?, updated_at = ? WHERE id = ?`,
    ),
  };

  const listStores = async () => (await q.stores.all()).map((s) => s.name);

  async function requireStore(value) {
    const name = String(value ?? '').trim();
    const row = await q.store.get(name);
    if (!row) throw new ApiError(400, 'Selecione uma loja válida.', 'validation');
    return row.name;
  }

  async function insertUser({ username, sellerName, role, store, status, password, cpf }) {
    const hash = await hashPassword(password);
    const t = now();
    try {
      await q.insert.run(username, sellerName, role, store, status, hash, cpf ? hashCpf(cpf, config.secret) : null, t, t);
    } catch (error) {
      throw conflict(error);
    }
  }

  /** Cadastro público: sempre Vendedor, aguardando aprovação. */
  async function register(input) {
    if (!config.allowSelfRegister) {
      throw new ApiError(403, 'O cadastro público está desativado. Procure seu gerente ou supervisor.', 'disabled');
    }
    const data = {
      sellerName: parseName(input.sellerName),
      username: parseUsername(input.username),
      password: parsePassword(input.password),
      cpf: parseCpf(input.cpf),
      store: await requireStore(input.store),
    };
    if (await q.byName.get(data.username)) throw new ApiError(409, 'Este login já está em uso.', 'username_taken');
    await insertUser({ ...data, role: 'Vendedor', status: 'pendente' });
    return { message: 'Cadastro enviado! Assim que um gerente ou supervisor aprovar, você poderá entrar.' };
  }

  /** Primeiro Supervisor (linha de comando / .env). */
  async function createAdmin({ username, name, password }) {
    const stores = await listStores();
    await insertUser({
      username: parseUsername(username),
      sellerName: parseName(name),
      password: parsePassword(password),
      cpf: '',
      role: 'Supervisor',
      store: stores[0] ?? null,
      status: 'ativo',
    });
  }

  async function create(actor, input) {
    const gerente = actor.role === 'Gerente';
    const role = gerente ? 'Vendedor' : String(input.role ?? '');
    if (!ROLES.includes(role)) throw new ApiError(400, 'Cargo inválido.', 'validation');
    const data = {
      sellerName: parseName(input.sellerName),
      username: parseUsername(input.username),
      password: parsePassword(input.password),
      cpf: parseCpf(input.cpf),
      store: gerente ? actor.store : await requireStore(input.store),
      role,
    };
    if (await q.byName.get(data.username)) throw new ApiError(409, 'Este login já está em uso.', 'username_taken');
    await insertUser({ ...data, status: 'ativo' });
    return { message: 'Usuário cadastrado com sucesso!' };
  }

  async function list(actor) {
    const rows = actor.role === 'Supervisor' ? await q.listAll.all() : await q.listStore.all(actor.store);
    return { users: rows.map(toUserRow) };
  }

  const canManage = (actor, target) =>
    actor.role === 'Supervisor' ||
    (actor.role === 'Gerente' && target.role === 'Vendedor' && target.store === actor.store);

  async function update(actor, originalUsername, input) {
    const target = await q.byName.get(String(originalUsername ?? ''));
    if (!target || !canManage(actor, target)) {
      throw new ApiError(404, 'Usuário não encontrado.', 'not_found');
    }
    const supervisor = actor.role === 'Supervisor';
    const self = actor.id === target.id;

    const username = input.username === undefined ? target.username : parseUsername(input.username);
    const sellerName = input.sellerName === undefined ? target.seller_name : parseName(input.sellerName);
    const cpfHash = input.cpf ? hashCpf(parseCpf(input.cpf), config.secret) : target.cpf_hash;
    const passwordHash = input.password ? await hashPassword(parsePassword(input.password)) : target.password_hash;

    let role = target.role;
    let store = target.store;
    let status = target.status;

    if (supervisor) {
      if (input.role !== undefined) {
        if (!ROLES.includes(input.role)) throw new ApiError(400, 'Cargo inválido.', 'validation');
        role = input.role;
      }
      if (input.store !== undefined) store = await requireStore(input.store);
      if (typeof input.active === 'boolean') status = input.active ? 'ativo' : 'inativo';
      if (self && (role !== target.role || status !== 'ativo')) {
        throw new ApiError(400, 'Você não pode alterar seu próprio cargo ou desativar sua própria conta.', 'forbidden');
      }
    } else {
      // Gerente: mantém o cargo de Vendedor na própria loja; só pode aprovar cadastros pendentes.
      if (input.active === true && target.status === 'pendente') status = 'ativo';
    }

    try {
      await q.update.run(username, sellerName, role, store, status, passwordHash, cpfHash, now(), target.id);
    } catch (error) {
      throw conflict(error);
    }
    if (input.password || status !== 'ativo') await auth.revokeSessions(target.id);
    return { message: 'Usuário atualizado com sucesso!' };
  }

  async function updateOwn(actor, tokenHash, input) {
    const target = await q.byId.get(actor.id);
    const sellerName = input.sellerName ? parseName(input.sellerName) : target.seller_name;
    const username = input.username ? parseUsername(input.username) : target.username;
    const cpfHash = input.cpf ? hashCpf(parseCpf(input.cpf), config.secret) : target.cpf_hash;
    let passwordHash = target.password_hash;

    if (input.password) {
      const newPassword = parsePassword(input.password);
      if (!input.currentPassword || !(await verifyPassword(String(input.currentPassword), target.password_hash))) {
        throw new ApiError(403, 'Senha atual incorreta.', 'wrong_password');
      }
      passwordHash = await hashPassword(newPassword);
    }

    try {
      await q.update.run(username, sellerName, target.role, target.store, target.status, passwordHash, cpfHash, now(), target.id);
    } catch (error) {
      throw conflict(error);
    }
    if (input.password) await auth.revokeSessions(target.id, tokenHash);
    return { profile: toProfile(await q.byId.get(target.id)), message: 'Dados atualizados com sucesso!' };
  }

  return { register, createAdmin, create, list, update, updateOwn, listStores, hasUsers: async () => Number((await q.count.get()).total) > 0 };
}
