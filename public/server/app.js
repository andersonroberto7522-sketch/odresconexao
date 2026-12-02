import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createDatabase } from './db.js';
import { ApiError, parseCookies, readJson, serializeCookie } from './http.js';
import { RateLimiter } from './security.js';
import { createAuthService, toProfile } from './services/auth.js';
import { createRecordService } from './services/records.js';
import { createUserService } from './services/users.js';

const SESSION_COOKIE = 'odres9_sid';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg']);

export function createApp(config) {
  const db = createDatabase(config);
  const limiter = new RateLimiter();
  const auth = createAuthService({ db, config, limiter });
  const users = createUserService({ db, config, auth });
  const records = createRecordService({ db });

  /* ---------------------------------------------------------------- rotas */
  const routes = [];
  const add = (method, pattern, handler, { auth: needsAuth = true } = {}) => {
    const keys = [];
    const regex = new RegExp(
      '^' + pattern.replace(/:([a-z]+)/gi, (_, key) => (keys.push(key), '([^/]+)')) + '$',
    );
    routes.push({ method, regex, keys, handler, needsAuth });
  };

  const publicRoute = { auth: false };

  add('GET', '/api/health', () => ({ ok: true }), publicRoute);
  add('GET', '/api/stores', async () => ({ stores: await users.listStores() }), publicRoute);

  add('POST', '/api/auth/register', (ctx) => users.register(ctx.body), publicRoute);
  add('POST', '/api/auth/reset-password', (ctx) =>
    auth.resetPasswordWithCpf({
      username: ctx.body.username,
      cpf: ctx.body.cpf,
      password: ctx.body.password,
      ip: ctx.ip,
    }), publicRoute);

  add('POST', '/api/auth/login', async (ctx) => {
    const { token, user } = await auth.login({
      username: ctx.body.username,
      password: ctx.body.password,
      ip: ctx.ip,
      userAgent: ctx.req.headers['user-agent'],
    });
    ctx.setSessionCookie(token);
    return { profile: toProfile(user), stores: await users.listStores() };
  }, publicRoute);

  add('POST', '/api/auth/logout', async (ctx) => {
    await auth.logout(ctx.token);
    ctx.clearSessionCookie();
    return { ok: true };
  }, publicRoute);

  add('GET', '/api/me', async (ctx) => ({ profile: toProfile(ctx.user), stores: await users.listStores() }));
  add('PATCH', '/api/me', (ctx) => users.updateOwn(ctx.user, ctx.tokenHash, ctx.body));

  add('GET', '/api/data', async (ctx) => ({
    profile: toProfile(ctx.user),
    stores: await users.listStores(),
    records: await records.list(ctx.user),
  }));

  add('GET', '/api/users', (ctx) => {
    requireManager(ctx.user);
    return users.list(ctx.user);
  });
  add('POST', '/api/users', (ctx) => {
    requireManager(ctx.user);
    ctx.status = 201;
    return users.create(ctx.user, ctx.body);
  });
  add('PATCH', '/api/users/:username', (ctx) => {
    requireManager(ctx.user);
    return users.update(ctx.user, ctx.params.username, ctx.body);
  });

  add('POST', '/api/records', (ctx) => {
    ctx.status = 201;
    return records.create(ctx.user, ctx.body);
  });
  add('PUT', '/api/records/:id', (ctx) => records.update(ctx.user, ctx.params.id, ctx.body));
  add('DELETE', '/api/records/:id', (ctx) => records.remove(ctx.user, ctx.params.id));

  function requireManager(user) {
    if (!['Supervisor', 'Gerente'].includes(user.role)) {
      throw new ApiError(403, 'Você não tem permissão para acessar esta área.', 'forbidden');
    }
  }

  /* ------------------------------------------------------------ utilidades */
  const securityHeaders = {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      'font-src https://fonts.gstatic.com',
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...(config.cookieSecure ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  };

  function clientIp(req) {
    if (config.trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function sendJson(res, status, body, extraHeaders = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(payload);
  }

  /** Proteção CSRF: Origin (quando enviado) precisa bater com o Host e o corpo precisa ser JSON. */
  function checkCsrf(req) {
    const origin = req.headers.origin;
    if (origin) {
      let host;
      try {
        host = new URL(origin).host;
      } catch {
        host = '';
      }
      if (host !== req.headers.host) throw new ApiError(403, 'Origem não permitida.', 'csrf');
    }
    const type = String(req.headers['content-type'] || '');
    if (!type.toLowerCase().startsWith('application/json')) {
      throw new ApiError(415, 'Content-Type deve ser application/json.', 'csrf');
    }
  }

  /* ------------------------------------------------------------------ API */
  async function handleApi(req, res, url) {
    const method = req.method;
    const route = routes.find((r) => r.method === method && r.regex.test(url.pathname));
    if (!route) throw new ApiError(404, 'Rota não encontrada.', 'not_found');

    const match = route.regex.exec(url.pathname);
    const params = {};
    route.keys.forEach((key, i) => (params[key] = decodeURIComponent(match[i + 1])));

    if (method !== 'GET') checkCsrf(req);

    const cookies = parseCookies(req.headers.cookie);
    const cookieHeaders = [];
    const ctx = {
      req,
      res,
      params,
      ip: clientIp(req),
      token: cookies[SESSION_COOKIE] || '',
      status: 200,
      body: method === 'GET' || method === 'DELETE' ? {} : await readJson(req),
      setSessionCookie: (value) =>
        cookieHeaders.push(
          serializeCookie(SESSION_COOKIE, value, { maxAgeMs: config.sessionTtlMs, secure: config.cookieSecure }),
        ),
      clearSessionCookie: () =>
        cookieHeaders.push(serializeCookie(SESSION_COOKIE, '', { maxAgeMs: 0, secure: config.cookieSecure })),
    };

    if (route.needsAuth) {
      const session = await auth.authenticate(ctx.token);
      if (!session) {
        ctx.clearSessionCookie();
        throw new ApiError(401, 'Sessão inválida ou expirada. Entre novamente.', 'unauthenticated', {
          headers: { 'Set-Cookie': cookieHeaders },
        });
      }
      ctx.user = session.user;
      ctx.tokenHash = session.tokenHash;
    }

    const result = await route.handler(ctx);
    sendJson(res, ctx.status, result ?? {}, cookieHeaders.length ? { 'Set-Cookie': cookieHeaders } : {});
  }

  /* ------------------------------------------------------------- estáticos */
  const cache = new Map();

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(config.publicDir, relative);
    const inside = file === config.publicDir || file.startsWith(config.publicDir + path.sep);
    if (!inside || relative.split('/').some((p) => p.startsWith('.')) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Não encontrado');
    }

    const ext = path.extname(file).toLowerCase();
    const stat = statSync(file);
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ETag: etag,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }

    const wantsGzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (!wantsGzip) {
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      return req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res);
    }
    let entry = cache.get(file);
    if (!entry || entry.etag !== etag) {
      entry = { etag, body: gzipSync(await readFile(file)) };
      cache.set(file, entry);
    }
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': entry.body.length });
    res.end(req.method === 'HEAD' ? undefined : entry.body);
  }

  /* ------------------------------------------------------------ inicialização */
  let readyPromise;

  /** Migra o banco, cria as lojas iniciais e o 1º Supervisor. Roda uma vez (e é segura em paralelo). */
  function init() {
    readyPromise ??= (async () => {
      await db.migrate();
      await db.seedStores(config.stores);
      if (!(await users.hasUsers())) {
        if (config.admin.password) {
          try {
            await users.createAdmin({
              username: config.admin.username,
              name: config.admin.name,
              password: config.admin.password,
            });
            console.log(`Supervisor "${config.admin.username}" criado. Remova ADMIN_PASSWORD das variáveis.`);
          } catch (error) {
            // Outra instância pode ter criado o admin ao mesmo tempo.
            if (!(await users.hasUsers())) throw error;
          }
        } else {
          console.warn('Nenhum usuário cadastrado. Defina ADMIN_PASSWORD ou rode: npm run create-admin');
        }
      }
      await auth.purgeExpired();
    })().catch((error) => {
      readyPromise = undefined; // tenta de novo na próxima requisição
      throw error;
    });
    return readyPromise;
  }

  /* --------------------------------------------------------------- servidor */
  /** Tratador de requisições: usado pelo servidor local e pela função serverless da Vercel. */
  async function handle(req, res) {
    for (const [key, value] of Object.entries(securityHeaders)) res.setHeader(key, value);
    try {
      await init();
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url);
    } catch (error) {
      if (res.headersSent) return res.end();
      if (error instanceof ApiError) {
        const headers = { ...(error.headers || {}) };
        if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
        return sendJson(res, error.status, { message: error.message, code: error.code }, headers);
      }
      console.error('[erro]', error);
      sendJson(res, 500, { message: 'Erro interno do servidor.', code: 'internal' });
    }
  }

  const server = http.createServer(handle);

  // Em servidor tradicional, limpa sessões vencidas de hora em hora (na Vercel isso roda no init).
  const maintenance = config.serverless
    ? null
    : setInterval(() => auth.purgeExpired().catch(() => {}), 60 * 60 * 1000);
  maintenance?.unref();

  return {
    server,
    db,
    users,
    init,
    handle,
    listen: async () => {
      await init();
      return new Promise((resolve) => server.listen(config.port, config.host, () => resolve(server.address())));
    },
    close: () =>
      new Promise((resolve) => {
        if (maintenance) clearInterval(maintenance);
        limiter.close();
        server.close(async () => {
          await db.close();
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}
