# Conexão Odres 9

Sistema de gestão de clientes, ligações, agendamentos e vendas — migrado do Google Apps Script para um servidor Node.js próprio, com cadastro e login seguros.

**Local:** sem dependências — só Node.js 22.13+ (HTTP, SQLite e criptografia nativos), não precisa de `npm install`.
**Vercel (grátis):** o banco fica no [Turso](https://turso.tech) (SQLite na nuvem) e a API roda como função serverless (`api/index.js`). Veja a seção *Publicar na Vercel*.

## Rodando no VS Code

1. Instale o [Node.js 22.13 ou superior](https://nodejs.org) (`node -v` para conferir).
2. Abra a pasta no VS Code (`File > Open Folder`).
3. Copie `.env.example` para `.env` e defina **`ADMIN_PASSWORD`** (senha do primeiro Supervisor; mínimo 8 caracteres, letras e números).
4. No terminal do VS Code:

   ```bash
   npm run dev      # servidor com recarga automática
   ```

5. Abra <http://127.0.0.1:3000> e entre com `admin` + a senha definida. Depois do primeiro acesso, **apague `ADMIN_PASSWORD` do `.env`**.

Outros comandos: `npm start` (produção), `npm test` (20 testes), `npm run create-admin -- login "Nome" senha`.
Depuração: `F5` no VS Code (já configurado em `.vscode/launch.json`).

## Publicar na Vercel (grátis)

A Vercel não mantém um servidor ligado nem guarda arquivos, por isso o banco precisa estar na nuvem.

1. Crie uma conta gratuita no [Turso](https://turso.tech) e, no terminal: `turso db create odres9` → `turso db show odres9 --url` (URL) → `turso db tokens create odres9` (token).
2. Na Vercel: *Project → Settings → Environment Variables*, crie:
   `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `APP_SECRET` (32+ caracteres aleatórios; **não perca**, protege os CPFs) e, só no primeiro acesso, `ADMIN_PASSWORD`.
3. Faça o deploy (git push). As tabelas e o primeiro Supervisor (`admin`) são criados no primeiro acesso.
4. Depois de entrar, **apague `ADMIN_PASSWORD`** na Vercel e faça um novo deploy.

Para usar o banco do Turso também no seu computador, coloque as mesmas variáveis no `.env`.

## Cadastro e login

| Fluxo | Como funciona |
|---|---|
| **Entrar** | Login + senha. Sessão em cookie `HttpOnly` (o JavaScript não enxerga o token), renovada enquanto o usuário usa o sistema. |
| **Criar conta** | Aba "Criar conta" na tela de acesso. Gera um **Vendedor pendente**; só entra depois que um Gerente (da mesma loja) ou Supervisor clicar em **Aprovar** em *Usuários*. |
| **Cadastro por gestor** | Supervisor cria qualquer cargo; Gerente cria apenas Vendedores da própria loja (já ativos). |
| **Esqueci minha senha** | Login + CPF (igual ao sistema antigo). Pode ser desligado com `ALLOW_CPF_RESET=false`. |
| **Meu usuário** | Trocar a senha agora exige a **senha atual** e encerra as outras sessões. |

Segurança aplicada: senhas com `scrypt` + salt, CPF guardado como HMAC (não é possível ler), validação de CPF, política de senha, bloqueio de 15 min após 5 erros, limite de tentativas por IP, mensagens que não revelam se o login existe, proteção CSRF (Origin + JSON), cabeçalhos CSP/HSTS/X-Frame-Options, SQL parametrizado, proteção contra *path traversal*.

## Permissões

| Cargo | Registros | Usuários |
|---|---|---|
| Supervisor | Todas as lojas; edita tudo | Gerencia todos |
| Gerente | Própria loja; edita tudo da loja | Só Vendedores da loja (cria, edita, aprova) |
| Vendedor | Vê a própria loja (mantém o ranking); edita/exclui só os seus | — |

Para mudar a regra de quem vê o quê, edite `canEdit` e `list` em `server/services/records.js`.

## Estrutura

```
server/
  index.js            inicialização + criação do 1º Supervisor
  app.js              rotas da API, arquivos estáticos, cabeçalhos de segurança
  config.js           variáveis de ambiente
  db.js               SQLite + migrações (PRAGMA user_version)
  security.js         scrypt, tokens, HMAC de CPF, limitador de taxa
  validators.js       CPF, senha, login, registros
  services/           auth.js · users.js · records.js
public/
  index.html  css/  js/api.js  js/script.js  assets/logo.png
test/api.test.js      testes de integração
data/                 banco SQLite (criado automaticamente, fora do git)
```

## API

`POST /api/auth/login|logout|register|reset-password` · `GET /api/me` · `PATCH /api/me` · `GET /api/data` ·
`GET|POST /api/users` · `PATCH /api/users/:login` · `POST /api/records` · `PUT|DELETE /api/records/:id` · `GET /api/stores`

## Produção

```env
NODE_ENV=production
APP_SECRET=<32+ caracteres aleatórios>     # obrigatório; não perca (protege os CPFs)
COOKIE_SECURE=true                          # exige HTTPS
TRUST_PROXY=true                            # se estiver atrás de Nginx/Render/Railway
HOST=0.0.0.0
```

Coloque atrás de um proxy HTTPS e faça backup periódico da pasta `data/`.
