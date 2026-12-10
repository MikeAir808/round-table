#!/usr/bin/env node
/**
 * Round Table 1.5.0-rc.3, simulated demo only: sets up the case behind the
 * "Retry never turns a complete audit partial" fix, so you can see it.
 *
 * In the app itself this case doesn't come up from the buttons (Retry is
 * offered only on a stopped or failed result, and real answers are far below
 * one request's 200,000 characters). This script makes it in the demo:
 *
 *   1. asks a simulated question and runs "Red Team: audit the answers" (complete);
 *   2. in the demo's own data (.demo-data), marks ChatGPT's audit result as
 *      stopped, and makes Claude's original answer 199,000 characters long,
 *      as if a Retry had replaced it with a much longer one;
 *   3. prints the address to open.
 *
 * It talks only to the simulated demo (npm run demo, http://127.0.0.1:3100) of
 * this folder: before it sends anything, it checks that the server says it is
 * simulated and that its conversations are the ones in this folder's .demo-data.
 * It writes only to that .demo-data. No model is called and nothing is billed.
 *
 *   npm run demo                       (in one window; leave it running)
 *   node scripts/demo-retry-check.mjs  (in another window, in this folder)
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--port');
const port = at >= 0 ? Number(args[at + 1]) : 3100;
if (!Number.isInteger(port) || port <= 0) {
  process.stdout.write('Usage: node scripts/demo-retry-check.mjs [--port 3100]\n');
  process.exit(1);
}
const base = `http://127.0.0.1:${port}`;
const dbFile = path.join(ROOT, '.demo-data', 'round-table.db');
const say = (s) => process.stdout.write(`${s}\n`);
const stop = (s) => {
  say(s);
  process.exit(1);
};

async function api(pathname, body) {
  const res = await fetch(`${base}${pathname}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!res.ok) stop(`The demo refused ${pathname} (${res.status}): ${await res.text()}`);
  return res;
}

async function turn(body) {
  let id = body.conversationId ?? null;
  for (const line of (await (await api('/api/turn', body)).text()).split('\n')) {
    if (line.trim() && JSON.parse(line).type === 'conversation') id = JSON.parse(line).conversation.id;
  }
  return id;
}

async function main() {
  if (!fs.existsSync(dbFile)) stop(`No demo data in this folder (${path.relative(ROOT, dbFile)}). Start the demo first: npm run demo`);
  let settings;
  try {
    settings = await (await fetch(`${base}/api/settings`)).json();
  } catch {
    stop(`Nothing answers at ${base}. Start the demo first (npm run demo), and leave it running.`);
  }
  if (settings.mockMode !== true) stop(`${base} is not the simulated demo. This script only works with the demo (npm run demo). Nothing was sent or changed.`);
  // Is it this folder's demo? Its conversations must be the ones in this folder's .demo-data.
  const served = (await (await fetch(`${base}/api/conversations`)).json()).conversations.map((c) => c.id).sort();
  const check = new DatabaseSync(dbFile, { readOnly: true });
  const stored = check.prepare('SELECT id FROM conversations').all().map((r) => r.id).sort();
  check.close();
  if (!served.length || served.join() !== stored.join()) {
    stop(`The demo at ${base} is not using this folder's demo data (.demo-data), or has no conversations yet. Start the demo from this folder (npm run demo), open it once, and try again. Nothing was sent or changed.`);
  }

  say('Asking a simulated question and running a complete Red Team audit (simulated; nothing is sent)…');
  const t = await turn({ type: 'message', text: 'rc.3 Retry check: should we hedge a SOL position with BTC?' });
  await turn({ type: 'action', conversationId: t, action: { kind: 'redteam', target: 'answers' } });

  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA busy_timeout = 3000');
  try {
    const rows = db.prepare('SELECT id, participant_id, mode, job FROM messages WHERE conversation_id = ?').all(t);
    if (!rows.length) stop("The conversation just made is not in this folder's .demo-data. Its data was not changed.");
    const audit = rows.find((r) => r.participant_id === 'openai' && r.job && JSON.parse(r.job).redteam?.target === 'answers');
    const claude = rows.find((r) => r.participant_id === 'claude' && r.mode === 'independent');
    if (!audit || !claude) stop('The demo did not make the expected answers (are ChatGPT and Claude switched on?). Apart from that simulated question, nothing was changed.');
    const note = '(Simulated: made 199,000 characters long by scripts/demo-retry-check.mjs, standing in for an answer replaced by a much longer one.) ';
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(`${note}${'x'.repeat(199_000 - note.length)}`, claude.id);
    db.prepare("UPDATE messages SET status = 'cancelled', error = 'Stopped.' WHERE id = ?").run(audit.id);
  } finally {
    db.close();
  }
  say('');
  say('Done. Open this, in Combine & challenge:');
  say(`  ${base}/?t=${t}&tab=combine`);
  say('');
  say("ChatGPT's audit result shows Stopped. Instead of a Retry button it should say why it can't be retried as it was, and offer:");
  say('  - Retry as a partial audit (1 request, cut to fit, labelled partial; replaces this result)');
  say('  - Audit each answer separately instead (one request per answer, each complete; this result stays)');
  say('Pressing nothing sends nothing. If you press the first, the result should be labelled "Partial Red Team audit"');
  say('and say "Retried as a partial audit, as you chose."');
}

main();
