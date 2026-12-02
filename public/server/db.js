import { mkdirSync } from 'node:fs';
import path from 'node:path';

/*
 * Camada de banco com duas implementações (mesma interface, tudo assíncrono):
 *  - Local (VS Code / servidor próprio): SQLite nativo do Node (arquivo em data/).
 *  - Nuvem (Vercel): Turso/libSQL (SQLite hospedado, plano gratuito), via TURSO_DATABASE_URL.
 *
 * As migrações usam IF NOT EXISTS para poderem rodar com segurança em várias
 * instâncias serverless iniciando ao mesmo tempo.
 */
const MIGRATIONS = [
  /* v1 — esquema inicial */
  `
  CREATE TABLE IF NOT EXISTS stores (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    name   TEXT NOT NULL UNIQUE COLLATE NOCASE,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS users (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    seller_name     TEXT NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('Supervisor','Gerente','Vendedor')),
    store           TEXT,
    status          TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','pendente','inativo')),
    password_hash   TEXT NOT NULL,
    cpf_hash        TEXT,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until    INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_users_cpf ON users (cpf_hash) WHERE cpf_hash IS NOT NULL;

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (user_id);

  CREATE TABLE IF NOT EXISTS records (
    id               TEXT PRIMARY KEY,
    store            TEXT NOT NULL,
    seller           TEXT NOT NULL,
    customer         TEXT NOT NULL,
    phone            TEXT NOT NULL,
    call_date        TEXT NOT NULL,
    call_time        TEXT NOT NULL DEFAULT '',
    outcome          TEXT NOT NULL,
    appointment_date TEXT NOT NULL DEFAULT '',
    appointment_time TEXT NOT NULL DEFAULT '',
    purchased        TEXT NOT NULL DEFAULT 'Não',
    sale_value       REAL NOT NULL DEFAULT 0,
    notes            TEXT NOT NULL DEFAULT '',
    created_by       INTEGER REFERENCES users (id) ON DELETE SET NULL,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_records_date ON records (call_date);
  CREATE INDEX IF NOT EXISTS ix_records_store ON records (store, call_date);
  `,
];

/* ------------------------------------------------------------ SQLite local */
function createLocalDatabase(config) {
  let opening;
  const open = () =>
    (opening ??= (async () => {
      const { DatabaseSync } = await import('node:sqlite');
      if (config.dbPath !== ':memory:') mkdirSync(path.dirname(config.dbPath), { recursive: true });
      const db = new DatabaseSync(config.dbPath);
      db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      return db;
    })());

  return {
    kind: 'sqlite',

    /** Statement preguiçoso: só é preparado no primeiro uso (depois da migração). */
    prepare(sql) {
      let stmt;
      const get = async () => (stmt ??= (await open()).prepare(sql));
      return {
        get: async (...args) => (await get()).get(...args),
        all: async (...args) => (await get()).all(...args),
        run: async (...args) => {
          (await get()).run(...args);
        },
      };
    },

    async migrate() {
      const db = await open();
      const { user_version: current } = db.prepare('PRAGMA user_version').get();
      for (let v = current; v < MIGRATIONS.length; v++) {
        db.exec('BEGIN');
        try {
          db.exec(MIGRATIONS[v]);
          db.exec(`PRAGMA user_version = ${v + 1}`);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
    },

    async seedStores(names) {
      const db = await open();
      const { total } = db.prepare('SELECT COUNT(*) AS total FROM stores').get();
      if (total === 0) {
        const insert = db.prepare('INSERT OR IGNORE INTO stores (name) VALUES (?)');
        for (const name of names) insert.run(name);
      }
    },

    async close() {
      if (opening) (await opening).close();
    },
  };
}

/* ------------------------------------------------------------- Turso (nuvem) */
function createTursoDatabase(config) {
  let clientPromise;
  const client = () =>
    (clientPromise ??= import('@libsql/client/web').then(({ createClient }) =>
      createClient({ url: config.turso.url, authToken: config.turso.authToken || undefined }),
    ));

  async function rows(sql, args) {
    const rs = await (await client()).execute({ sql, args });
    return rs.rows.map((row) => Object.fromEntries(rs.columns.map((col, i) => [col, row[i]])));
  }

  return {
    kind: 'turso',

    prepare(sql) {
      return {
        get: async (...args) => (await rows(sql, args))[0],
        all: (...args) => rows(sql, args),
        run: async (...args) => {
          await (await client()).execute({ sql, args });
        },
      };
    },

    async migrate() {
      const db = await client();
      await db.execute('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
      const [row] = await rows('SELECT MAX(version) AS version FROM schema_version', []);
      const current = Number(row?.version ?? 0);
      for (let v = current; v < MIGRATIONS.length; v++) {
        await db.executeMultiple(MIGRATIONS[v]);
        await db.execute({ sql: 'INSERT INTO schema_version (version) VALUES (?)', args: [v + 1] });
      }
    },

    async seedStores(names) {
      const [row] = await rows('SELECT COUNT(*) AS total FROM stores', []);
      if (Number(row.total) === 0) {
        const db = await client();
        await db.batch(
          names.map((name) => ({ sql: 'INSERT OR IGNORE INTO stores (name) VALUES (?)', args: [name] })),
          'write',
        );
      }
    },

    async close() {
      if (clientPromise) (await clientPromise).close();
    },
  };
}

export function createDatabase(config) {
  return config.turso.url ? createTursoDatabase(config) : createLocalDatabase(config);
}
