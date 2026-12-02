import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_STORES = ['Limeira Shopping', 'Pátio Limeira', 'Mogi Guaçu', 'Shopping Tivoli'];

function flag(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'sim'].includes(String(value).toLowerCase());
}

function integer(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function resolveSecret(env, dataDir, production) {
  if (env.APP_SECRET && env.APP_SECRET.length >= 16) return env.APP_SECRET;
  if (production) {
    throw new Error('APP_SECRET é obrigatório em produção (mínimo 16 caracteres).');
  }
  // Desenvolvimento: gera e reaproveita um segredo local para os hashes de CPF não "quebrarem".
  const file = path.join(dataDir, '.app-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(dataDir, { recursive: true });
  const secret = randomBytes(32).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const dataDir = path.resolve(ROOT, env.DATA_DIR || 'data');
  const memory = env.DB_PATH === ':memory:';

  if (env.VERCEL && !env.TURSO_DATABASE_URL) {
    throw new Error(
      'Na Vercel é preciso configurar TURSO_DATABASE_URL e TURSO_AUTH_TOKEN (a Vercel não guarda arquivos SQLite).',
    );
  }

  return {
    production,
    host: env.HOST || '127.0.0.1',
    port: env.PORT === undefined ? 3000 : Number.parseInt(env.PORT, 10),
    dataDir,
    dbPath: memory ? ':memory:' : path.resolve(ROOT, env.DB_PATH || path.join(dataDir, 'odres9.db')),
    publicDir: path.join(ROOT, 'public'),
    secret: memory && !env.APP_SECRET ? 'test-secret-test-secret' : resolveSecret(env, dataDir, production),
    sessionTtlMs: integer(env.SESSION_TTL_DAYS, 30) * 24 * 60 * 60 * 1000,
    cookieSecure: flag(env.COOKIE_SECURE, production),
    // Na Vercel (e em outros proxies) o IP real vem em x-forwarded-for.
    serverless: Boolean(env.VERCEL),
    trustProxy: flag(env.TRUST_PROXY, Boolean(env.VERCEL)),
    turso: {
      url: env.TURSO_DATABASE_URL || '',
      authToken: env.TURSO_AUTH_TOKEN || '',
    },
    allowSelfRegister: flag(env.ALLOW_SELF_REGISTER, true),
    allowCpfReset: flag(env.ALLOW_CPF_RESET, true),
    stores: env.STORES
      ? env.STORES.split(',').map((s) => s.trim()).filter(Boolean)
      : DEFAULT_STORES,
    admin: {
      username: env.ADMIN_USERNAME || 'admin',
      name: env.ADMIN_NAME || 'Administrador',
      password: env.ADMIN_PASSWORD || '',
    },
  };
}

export function loadEnvFile() {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    /* .env é opcional */
  }
}
