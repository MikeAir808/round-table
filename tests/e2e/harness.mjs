/**
 * Shared set-up for the real-browser tests in this folder: starts Round Table
 * (the production build) on a free local port with a throwaway data folder,
 * and opens a browser. A server here can never reach a real account: plan
 * tools point at paths that don't exist, OpenAI at a closed local port, and
 * provider API-key variables are removed. No model request is made.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const servers = [];

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Settings a test may point at a stand-in: a program in a throwaway folder, or a service on 127.0.0.1. */
const STAND_INS = {
  ROUND_TABLE_CLAUDE_PATH: 'program',
  ROUND_TABLE_GROK_PATH: 'program',
  ROUND_TABLE_CHATGPT_AUTH_BASE: 'service',
  ROUND_TABLE_CHATGPT_API_BASE: 'service',
  ROUND_TABLE_OPENAI_BASE_URL: 'service',
  ROUND_TABLE_ANTHROPIC_BASE_URL: 'service',
  ROUND_TABLE_XAI_BASE_URL: 'service',
};

/**
 * Start Round Table on a free port: `mock` = simulated answers; otherwise a
 * fresh install with nothing connected. `env` adds simulated-mode options
 * (ROUND_TABLE_MOCK_LONG, ROUND_TABLE_MOCK_SPEED, ROUND_TABLE_MOCK_UNAVAILABLE).
 * `standIns` (normal mode only) points connections at stand-ins instead of
 * nowhere: only programs in a throwaway temporary folder and services on
 * 127.0.0.1 are accepted, so a test can still never reach a real account.
 */
export async function startServer({ mock, env: extra = {}, standIns = null }) {
  if (!fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) throw new Error('No production build found. Run `npm run build` first.');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-e2e-'));
  const port = await freePort();
  const env = { ...process.env, ROUND_TABLE_DATA_DIR: dataDir, NODE_ENV: 'production' };
  for (const k of ['ROUND_TABLE_MOCK', 'ROUND_TABLE_MOCK_LONG', 'ROUND_TABLE_MOCK_SPEED', 'ROUND_TABLE_MOCK_UNAVAILABLE']) delete env[k];
  if (mock) env.ROUND_TABLE_MOCK = '1';
  Object.assign(env, extra);
  for (const k of Object.keys(env)) if (/^(OPENAI|ANTHROPIC|XAI|CLAUDE_CODE)_/.test(k)) delete env[k];
  env.ROUND_TABLE_CLAUDE_PATH = path.join(dataDir, 'no-claude-here');
  env.ROUND_TABLE_GROK_PATH = path.join(dataDir, 'no-grok-here');
  env.ROUND_TABLE_CHATGPT_AUTH_BASE = 'http://127.0.0.1:9';
  env.ROUND_TABLE_CHATGPT_API_BASE = 'http://127.0.0.1:9/v1';
  if (standIns) {
    if (mock) throw new Error('Stand-ins are for normal (not simulated) mode.');
    for (const [k, v] of Object.entries(standIns)) {
      const kind = STAND_INS[k];
      const ok = kind === 'program' ? path.resolve(v).startsWith(os.tmpdir() + path.sep) : kind === 'service' && /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(v);
      if (!ok) throw new Error(`Not a stand-in: ${k}=${v}`);
      env[k] = v;
    }
  }
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push({ child, dataDir, port });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(url)).ok) return url;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`Round Table did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The throwaway data folder of a server started here (to check or simulate stored records). */
export function dataDirOf(url) {
  const port = Number(new URL(url).port);
  return servers.find((s) => s.port === port)?.dataDir ?? null;
}

/** Your installed Google Chrome, or the browser named by ROUND_TABLE_E2E_BROWSER. */
export async function launchBrowser() {
  const executablePath = process.env.ROUND_TABLE_E2E_BROWSER;
  try {
    return await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
  } catch (e) {
    throw new Error(
      `Could not start a browser for these tests (${e.message.split('\n')[0]}). Install Google Chrome, or set ROUND_TABLE_E2E_BROWSER to a Chrome/Chromium executable.`,
    );
  }
}

/** Stop every server started here and delete its data folder. */
export async function stopAll() {
  for (const { child, dataDir } of servers.splice(0)) {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((r) => child.once('exit', r));
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
