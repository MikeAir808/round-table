/**
 * How the release-candidate test copy is started (`npm run rc`), kept apart
 * from the launcher so the test suite can check it without starting anything.
 *
 * The test copy:
 *   - runs in normal mode: real ChatGPT-plan and Claude-plan connections, the
 *     same code paths as an installed Round Table (never simulated);
 *   - keeps all its data in its own fresh folder, `test-data` inside this
 *     folder, never in an installed Round Table's `data` folder;
 *   - uses its own port (3200), apart from an installed Round Table (3000)
 *     and the simulated demo (3100);
 *   - starts with no paid API keys from the environment, so no request can
 *     be billed to an API key unless one is typed into this copy's Settings.
 */
import fs from 'node:fs';
import path from 'node:path';

export const RC_PORT = 3200;
export const RC_DATA_FOLDER = 'test-data';
/** For comparison (and the tests): an installed Round Table and the simulated demo. */
export const INSTALLED = { port: 3000, dataFolder: 'data' };
export const DEMO = { port: 3100, dataFolder: '.demo-data' };

/** Settings a person may legitimately have on their Mac, kept: where their own `claude` / `grok` programs are. */
const KEEP = new Set(['ROUND_TABLE_CLAUDE_PATH', 'ROUND_TABLE_GROK_PATH']);
/** Paid API keys and provider switches: removed, so this copy can't bill an API key it finds in the environment. */
const PROVIDER_PREFIXES = ['OPENAI_', 'ANTHROPIC_', 'XAI_'];

/**
 * The environment for the test copy, built from the current one.
 * Every other ROUND_TABLE_* setting is removed: simulated mode and its options,
 * another data folder or database file, and the test-only endpoint overrides.
 */
export function rcEnvironment(current, root) {
  const env = { ...current };
  const removed = [];
  for (const k of Object.keys(env)) {
    const roundTable = k.startsWith('ROUND_TABLE_') && !KEEP.has(k);
    const provider = PROVIDER_PREFIXES.some((p) => k.startsWith(p));
    if (roundTable || provider) {
      removed.push(k);
      delete env[k];
    }
  }
  const dataDir = path.join(root, RC_DATA_FOLDER);
  env.ROUND_TABLE_DATA_DIR = dataDir;
  env.NODE_ENV = 'production';
  return { env, dataDir, removed: removed.sort() };
}

/** `--port N` from the command line, or the test copy's own port. */
export function rcPort(args) {
  const i = args.indexOf('--port');
  const n = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : RC_PORT;
}

/**
 * `.env` files in the folder that Next.js would load into the test copy after
 * the launcher has cleaned the environment (every `.env*` file except the
 * shipped `.env.example`). One copied from another Round Table could switch on
 * simulated mode, point at another data folder or add API keys, so the
 * launcher refuses to start while any is present.
 */
export function envFilesIn(root) {
  return fs
    .readdirSync(root)
    .filter((f) => f.startsWith('.env') && f !== '.env.example')
    .sort();
}
