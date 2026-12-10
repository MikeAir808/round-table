#!/usr/bin/env node
/**
 * Round Table release candidate: a test copy for controlled testing with real
 * models, next to an installed Round Table.
 *
 *   npm run rc                    start on http://127.0.0.1:3200
 *   npm run rc -- --port 3300     another port
 *
 * Normal mode (not simulated): questions go to your ChatGPT plan and your
 * Claude plan once they are connected in this copy's Settings. Its data
 * (conversations, settings, this copy's ChatGPT sign-in) stays in `test-data`
 * inside this folder. See RC-SETUP-MAC.md. Press Ctrl+C to stop it.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO, INSTALLED, envFilesIn, rcEnvironment, rcPort } from './rc-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const say = (s) => process.stdout.write(`${s}\n`);
const args = process.argv.slice(2);
const port = rcPort(args);
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

function portFree(p) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

async function main() {
  if (port === INSTALLED.port || port === DEMO.port) {
    say(`Port ${port} is kept for ${port === INSTALLED.port ? 'your installed Round Table' : 'the simulated demo'}. Choose another one, e.g.  npm run rc -- --port 3300`);
    process.exit(1);
  }
  const envFiles = envFilesIn(ROOT);
  if (envFiles.length) {
    say(`This folder contains ${envFiles.join(', ')}. The test copy doesn't start with ${envFiles.length === 1 ? 'it' : 'them'}: Next.js would load ${envFiles.length === 1 ? 'it' : 'them'}, which could switch on simulated mode, point at another data folder or add API keys. Move ${envFiles.length === 1 ? 'it' : 'them'} out of this folder, then run npm run rc again.`);
    process.exit(1);
  }
  if (!fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) {
    say('No production build yet: running "npm run build" first (about a minute)…');
    const r = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  if (!(await portFree(port))) {
    say(`Port ${port} is already in use (is the test copy already running in another window?). Or choose another port: npm run rc -- --port ${port + 100}`);
    process.exit(1);
  }

  const { env, dataDir, removed } = rcEnvironment(process.env, ROOT);
  const fresh = !fs.existsSync(path.join(dataDir, 'round-table.db'));
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  let ready = false;
  const onOutput = (d) => {
    if (ready) process.stdout.write(d);
    else log += d;
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  const stop = () => child.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', (code) => process.exit(code ?? 0));

  const base = `http://127.0.0.1:${port}`;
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
  ready = true;

  say('');
  say(`Round Table ${version} (test copy, real models) is running at ${base}`);
  say(`Test data folder: ${dataDir}${fresh ? ' (new and empty)' : ''}`);
  say('Not simulated: once ChatGPT and Claude are connected in Settings, questions go to your plans.');
  say('API keys set in this Mac\'s environment are left out of this copy.');
  if (removed.length) say(`Left out of this copy's environment: ${removed.join(', ')}`);
  say('Your installed Round Table (http://127.0.0.1:3000) and its data are not used. Press Ctrl+C to stop.');
}

main().catch((e) => {
  say(String(e?.stack ?? e));
  process.exit(1);
});
