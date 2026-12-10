/**
 * Initialise / migrate the local SQLite database.
 * Migrations also run automatically on first request; this script lets you
 * run them explicitly (e.g. after pulling a new version).
 *
 *   npm run db:migrate
 */
import { dbPath, openDatabase } from '../src/lib/db/index';

const file = dbPath();
const db = openDatabase(file);
const rows = db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version').all() as unknown as {
  version: number;
  name: string;
  applied_at: string;
}[];
console.log(`Database: ${file}`);
for (const r of rows) console.log(`  ✓ ${r.version} ${r.name} (${r.applied_at})`);
db.close();
