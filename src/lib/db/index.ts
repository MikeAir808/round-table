/**
 * SQLite connection using Node's built-in `node:sqlite` (Node 22.13+), so there
 * is no native module to compile. One file in data/, WAL mode, migrations
 * applied on first open. The connection is cached on globalThis so Next.js
 * hot reloads in development reuse it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dataDir } from '../providers/keys';
import { MIGRATIONS } from './migrations';

export type DB = DatabaseSync;

/** Run `fn` inside a transaction (node:sqlite has no transaction helper). */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function dbPath(): string {
  return process.env.ROUND_TABLE_DB_PATH || path.join(dataDir(), 'round-table.db');
}

export function migrate(db: DB): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set((db.prepare('SELECT version FROM schema_migrations').all() as unknown as { version: number }[]).map((r) => r.version));
  const ran: number[] = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    transaction(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
    });
    ran.push(m.version);
  }
  return ran;
}

/** Open a database (":memory:" for tests) and apply migrations. */
export function openDatabase(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000');
  migrate(db);
  return db;
}

const g = globalThis as unknown as { __roundTableDb?: DB };

export function getDb(): DB {
  if (!g.__roundTableDb) {
    const db = openDatabase(dbPath());
    // A fresh process cannot own any in-flight request: anything still marked
    // as running was interrupted by a restart.
    db.prepare(
      `UPDATE messages SET status = 'error', error = 'Interrupted — the server restarted before this finished.'
       WHERE status IN ('waiting', 'thinking', 'responding')`,
    ).run();
    g.__roundTableDb = db;
  }
  return g.__roundTableDb;
}
