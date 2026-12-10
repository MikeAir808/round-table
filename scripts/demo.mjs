#!/usr/bin/env node
/**
 * Round Table, simulated demo.
 *
 * Starts this copy of Round Table in simulated mode on http://127.0.0.1:3100
 * with its own data folder (.demo-data inside this folder), so it never
 * touches the data or the port of a Round Table you already run. The first
 * time, it fills that folder with sample conversations.
 *
 * Simulated means: every answer is sample text made on this computer. No
 * model is called, no account or subscription is used, no sign-in tool is
 * run, and nothing is billed, including seats marked "Paid API".
 *
 *   npm run demo                      all three models available
 *   npm run demo:not-connected        Grok shown as "Not connected"
 *   npm run demo:reset                delete the demo data and start fresh
 *   npm run demo -- --port 3200       another port
 *
 * Press Ctrl+C to stop it.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const port = Number(args[args.indexOf('--port') + 1]) || 3100;
const dataDir = path.join(ROOT, '.demo-data');
const base = `http://127.0.0.1:${port}`;

const say = (s) => process.stdout.write(`${s}\n`);

function portFree(p) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

async function main() {
  if (flag('--reset')) {
    fs.rmSync(dataDir, { recursive: true, force: true });
    say('Deleted the demo data (.demo-data). Fresh sample conversations will be created.');
  }
  if (!fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) {
    say('No production build yet: running "npm run build" first (about a minute)…');
    const r = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  if (!(await portFree(port))) {
    say(`Port ${port} is already in use. Choose another one, e.g.  npm run demo -- --port ${port + 100}`);
    process.exit(1);
  }
  fs.mkdirSync(dataDir, { recursive: true });

  // Simulated mode, its own data folder, and no route to any real account:
  // provider keys are removed and the sign-in tools point at paths that don't exist.
  const env = { ...process.env, NODE_ENV: 'production', ROUND_TABLE_MOCK: '1', ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_DATA_DIR: dataDir };
  for (const k of Object.keys(env)) if (/^(OPENAI|ANTHROPIC|XAI|CLAUDE_CODE)_/.test(k)) delete env[k];
  env.ROUND_TABLE_CLAUDE_PATH = path.join(dataDir, 'no-claude-here');
  env.ROUND_TABLE_GROK_PATH = path.join(dataDir, 'no-grok-here');
  env.ROUND_TABLE_CHATGPT_AUTH_BASE = 'http://127.0.0.1:9';
  env.ROUND_TABLE_CHATGPT_API_BASE = 'http://127.0.0.1:9/v1';
  if (flag('--not-connected')) env.ROUND_TABLE_MOCK_UNAVAILABLE = 'grok';
  else delete env.ROUND_TABLE_MOCK_UNAVAILABLE;

  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const stop = () => child.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', (code) => process.exit(code ?? 0));

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) {
      say(`Round Table did not start:\n${log}`);
      stop();
      return;
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  const { conversations } = await (await fetch(`${base}/api/conversations`)).json();
  if (conversations.length === 0) {
    say('Creating sample conversations (simulated, takes a few seconds)…');
    await seed();
  }
  say('');
  say(`Round Table (simulated) is running at ${base}`);
  say(flag('--not-connected') ? 'Grok is shown as "Not connected" in this run.' : 'Grok is set to "Paid API" in the demo settings, so the paid-API warnings show (nothing is billed).');
  say('Data folder: .demo-data (separate from your normal Round Table). Press Ctrl+C to stop.');
}

// ---------------------------------------------------------------------------
// Sample data, made through the app's own API in simulated mode
// ---------------------------------------------------------------------------

const JSON_HEADERS = { 'content-type': 'application/json' };

async function turn(body) {
  const res = await fetch(`${base}/api/turn`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Sample turn failed: ${(await res.json().catch(() => ({}))).error ?? res.status}`);
  let conversationId = body.conversationId ?? null;
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.type === 'conversation') conversationId = e.conversation.id;
  }
  return conversationId;
}

const messagesOf = async (id) => (await (await fetch(`${base}/api/conversations/${id}`)).json()).messages;

async function seed() {
  // Grok "Paid API" in this demo only, so the warnings can be checked. Simulated: nothing is billed.
  const { settings } = await (await fetch(`${base}/api/settings`)).json();
  settings.participants = settings.participants.map((p) => (p.id === 'grok' ? { ...p, billing: 'api' } : p));
  await fetch(`${base}/api/settings`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(settings) });

  // 1. Everyone answers, a follow-up with Claude, a Debate and a Synthesis, then a question to two picked models.
  const c1 = await turn({
    type: 'message',
    text: 'Our four-person team is building an internal inventory app for about 20 staff. Should we use SQLite or Postgres?',
  });
  const claude = (await messagesOf(c1)).find((m) => m.participantId === 'claude' && m.authorType === 'model');
  await turn({ type: 'message', conversationId: c1, parentMessageId: claude.id, text: "What would be the clearest sign that it's time to move to Postgres?" });
  await turn({ type: 'action', conversationId: c1, action: { kind: 'debate' } });
  await turn({ type: 'action', conversationId: c1, action: { kind: 'synthesize' } });
  await turn({
    type: 'message',
    conversationId: c1,
    newRound: true,
    text: '@Claude @Grok @Chairman What would make a later move to Postgres painful, and how do we avoid that now?',
  });

  // 2. One answer fails once (simulated) so Retry can be tried.
  await turn({
    type: 'message',
    text: 'Plan a one-day offsite for a 12-person team on a small budget. (Demo: "fail:grok" makes Grok fail once so you can try Retry.)',
  });
}

main().catch((e) => {
  say(String(e?.stack ?? e));
  process.exit(1);
});
