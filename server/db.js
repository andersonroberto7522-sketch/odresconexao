import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  /* v1 — esquema inicial */
  `
  CREATE TABLE stores (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    name   TEXT NOT NULL UNIQUE COLLATE NOCASE,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE users (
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
  CREATE UNIQUE INDEX ux_users_cpf ON users (cpf_hash) WHERE cpf_hash IS NOT NULL;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX ix_sessions_user ON sessions (user_id);

  CREATE TABLE records (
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
  CREATE INDEX ix_records_date ON records (call_date);
  CREATE INDEX ix_records_store ON records (store, call_date);
  `,
];

export function openDatabase(config) {
  if (config.dbPath !== ':memory:') mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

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

  const { total } = db.prepare('SELECT COUNT(*) AS total FROM stores').get();
  if (total === 0) {
    const insert = db.prepare('INSERT INTO stores (name) VALUES (?)');
    for (const name of config.stores) insert.run(name);
  }
  return db;
}

/** Executa `fn` dentro de uma transação (síncrona). */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
