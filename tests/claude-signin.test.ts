/**
 * Claude sign-in recovery — SIMULATED with tests/fixtures/fake-claude.mjs
 * (which mirrors what the real Claude Code printed and opened when observed:
 * an automatic link via BROWSER that returns to localhost, plus a printed
 * backup link that ends on a code page). No real account or Anthropic page
 * is involved.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionStatus } from '../src/lib/types';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-signin-'));
const DATA_DIR = path.join(ROOT, 'data');
const BIN = path.join(ROOT, 'bin');
const LOG = path.join(ROOT, 'calls.jsonl');
const AUTH_FILE = path.join(ROOT, 'auth-state');
const COMPLETE = path.join(ROOT, 'approve');
const HOST = 'localhost:3000';

type Mods = {
  index: typeof import('../src/lib/connections/index');
  login: typeof import('../src/lib/connections/cli-login');
  state: typeof import('../src/lib/connections/state');
  route: typeof import('../src/app/api/connections/[id]/[action]/route');
  list: typeof import('../src/app/api/connections/route');
};
let m: Mods;

const calls = (): Record<string, any>[] =>
  fs.existsSync(LOG)
    ? fs
        .readFileSync(LOG, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const loginPids = () => calls().filter((c) => c.event === 'login-start').map((c) => c.pid as number);
const runningLogins = () =>
  execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes(path.join(BIN, 'claude')) && l.includes(' auth login'));

async function claude(): Promise<ConnectionStatus> {
  return (await m.index.connectionStatuses()).find((c) => c.id === 'claude-code')!;
}

async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await sleep(40);
  }
}

/** Every file Round Table wrote under its data folder and its sandbox. */
function allFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? allFiles(p) : e.isFile() ? [p] : [];
  });
}

beforeAll(async () => {
  fs.mkdirSync(BIN, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'fake-claude.mjs'), path.join(BIN, 'claude'));
  fs.chmodSync(path.join(BIN, 'claude'), 0o755);
  Object.assign(process.env, {
    ROUND_TABLE_DATA_DIR: DATA_DIR,
    ROUND_TABLE_CLAUDE_PATH: path.join(BIN, 'claude'),
    FAKE_LOG: LOG,
    FAKE_CLAUDE_AUTH_FILE: AUTH_FILE,
    FAKE_LOGIN_COMPLETE_FILE: COMPLETE,
  });
  delete process.env.ROUND_TABLE_MOCK;
  m = {
    index: await import('../src/lib/connections/index'),
    login: await import('../src/lib/connections/cli-login'),
    state: await import('../src/lib/connections/state'),
    route: await import('../src/app/api/connections/[id]/[action]/route'),
    list: await import('../src/app/api/connections/route'),
  };
});

beforeEach(() => {
  fs.writeFileSync(AUTH_FILE, 'loggedout');
  m.state.setConnState('claude-code', { blocked: undefined, limit: undefined });
  fs.rmSync(COMPLETE, { force: true });
  fs.rmSync(LOG, { force: true });
  process.env.FAKE_LOGIN_MODE = 'browser';
  process.env.FAKE_LOGIN_URL_DELAY_MS = '300';
  Object.assign(m.login.loginTimeouts, { attemptMs: 10 * 60 * 1000, noLinkMs: 15_000, killGraceMs: 3000 });
  m.state.invalidateStatus();
});

afterEach(async () => {
  await m.login.resetLogins();
  vi.restoreAllMocks();
});

afterAll(() => {
  for (const k of ['ROUND_TABLE_CLAUDE_PATH', 'FAKE_LOG', 'FAKE_CLAUDE_AUTH_FILE', 'FAKE_LOGIN_COMPLETE_FILE', 'FAKE_LOGIN_MODE', 'FAKE_LOGIN_URL_DELAY_MS']) delete process.env[k];
  fs.rmSync(ROOT, { recursive: true, force: true });
});

describe('Claude sign-in started from Round Table (simulated Claude Code)', () => {
  it('the link arrives after the first response, is verified, and Connected comes from the real status check', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    const started = await m.index.runConnectionAction('claude-code', 'signin');
    expect(started.attemptId).toBeTruthy();
    expect(started.url ?? null).toBeNull(); // the link does not exist yet when the button's request returns

    const first = await claude();
    expect(first.signingIn).toBe(true);
    expect(first.signIn).toMatchObject({ attemptId: started.attemptId, url: null });
    expect(['starting', 'waiting']).toContain(first.signIn!.phase);

    const waiting = await until(async () => {
      const c = await claude();
      return c.signIn?.url ? c : null;
    });
    const url = new URL(waiting.signIn!.url!);
    expect(waiting.signIn!.attemptId).toBe(started.attemptId);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('claude.com');
    expect(new URL(url.searchParams.get('redirect_uri')!).hostname).toBe('localhost'); // finishes by itself, no code
    expect(waiting.state).not.toBe('connected'); // a link alone is not a sign-in

    // The person approves in the browser; Claude Code finishes; Round Table confirms with `claude auth status`.
    fs.writeFileSync(COMPLETE, 'yes');
    const done = await until(async () => {
      const c = await claude();
      return c.signIn?.phase === 'connected' ? c : null;
    });
    expect(done.state).toBe('connected');
    expect(done.signingIn).toBe(false);
    expect(done.signIn!.url).toBeNull();
    expect(done.signIn!.message).toMatch(/Signed in/);
    const statusChecks = calls().filter((c) => c.args?.[0] === 'auth' && c.args?.[1] === 'status');
    expect(statusChecks.length).toBeGreaterThan(0);

    // Round Table never typed anything into Claude Code (e.g. a code), and never logged or stored the link.
    expect(calls().find((c) => c.event === 'login-done')!.stdinBytes).toBe(0);
    for (const spy of logs) for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain(url.toString());
    for (const f of [...allFiles(DATA_DIR), ...allFiles(path.join(os.tmpdir(), `round-table-sandbox-${process.getuid!()}`))]) {
      expect(fs.readFileSync(f, 'utf8'), f).not.toContain(url.searchParams.get('state')!);
    }
    expect(runningLogins()).toEqual([]);
  });

  it('a second click never starts an overlapping sign-in', async () => {
    const a = await m.index.runConnectionAction('claude-code', 'signin');
    const b = await m.index.runConnectionAction('claude-code', 'signin');
    expect(b.attemptId).toBe(a.attemptId);
    expect(b.message).toMatch(/already in progress/);
    await sleep(400);
    expect(calls().filter((c) => c.event === 'login-start')).toHaveLength(1);
  });

  it('Cancel stops Claude Code, drops the link, and leaves nothing running', async () => {
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => (await claude()).signIn?.url);
    const r = await m.index.runConnectionAction('claude-code', 'cancel');
    expect(r.message).toMatch(/cancelled/i);
    const c = await claude();
    expect(c.signIn).toMatchObject({ phase: 'cancelled', url: null });
    expect(c.signingIn).toBe(false);
    expect(c.state).not.toBe('connected');
    await sleep(200);
    for (const pid of loginPids()) expect(alive(pid)).toBe(false);
    expect(runningLogins()).toEqual([]);
    // This attempt's private socket folder and BROWSER helper are gone.
    const start = calls().find((x) => x.event === 'login-start')!;
    expect(fs.existsSync(path.dirname(start.socket))).toBe(false);
    expect(fs.existsSync(start.browser)).toBe(false);
    const sockets = allFiles(path.join(os.tmpdir(), `round-table-sandbox-${process.getuid!()}`)).filter((f) => f.endsWith('.sock'));
    expect(sockets).toEqual([]);
  });

  it('the private socket lives in a short, owner-only folder (macOS limits socket paths to ~103 characters)', async () => {
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => (await claude()).signIn?.url);
    const { socket } = calls().find((x) => x.event === 'login-start')!;
    expect(Buffer.byteLength(socket)).toBeLessThan(100);
    expect(fs.statSync(path.dirname(socket)).mode & 0o777).toBe(0o700);
  });

  it('two clicks while an old sign-in is still shutting down start only one new sign-in', async () => {
    m.login.loginTimeouts.attemptMs = 500;
    m.login.loginTimeouts.killGraceMs = 300;
    process.env.FAKE_LOGIN_MODE = 'stubborn'; // ignores SIGTERM, so it takes killGraceMs to go away
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => ((await claude()).signIn?.phase === 'timed_out' ? true : null));
    m.login.loginTimeouts.attemptMs = 10 * 60 * 1000;
    process.env.FAKE_LOGIN_MODE = 'browser';
    const [x, y] = await Promise.all([m.index.runConnectionAction('claude-code', 'signin'), m.index.runConnectionAction('claude-code', 'signin')]);
    expect([x.message, y.message].filter((t) => /already in progress/.test(t))).toHaveLength(1);
    await sleep(400);
    expect(calls().filter((c) => c.event === 'login-start')).toHaveLength(2); // the old one + exactly one new one
    await m.index.runConnectionAction('claude-code', 'cancel');
    await sleep(200);
    expect(runningLogins()).toEqual([]);
  });

  it('Cancel is refused once Claude Code has finished signing in and the result is being confirmed', async () => {
    let release!: (s: ConnectionStatus) => void;
    const spec = {
      id: 'claude-code' as const,
      tool: 'Claude Code',
      exe: path.join(BIN, 'claude'),
      args: ['auth', 'login'],
      env: { ...process.env },
      cwd: ROOT,
      captureLink: m.login.checkClaudeLink,
      verify: () => new Promise<ConnectionStatus>((r) => (release = r)),
    };
    await m.login.startLogin(spec);
    await until(async () => m.login.loginProgress('claude-code')?.url);
    fs.writeFileSync(COMPLETE, 'yes');
    await until(async () => m.login.loginProgress('claude-code')?.phase === 'checking');
    const r = await m.login.cancelLogin('claude-code');
    expect(r.cancelled).toBe(false);
    expect(r.message).toMatch(/already finished signing in/);
    release({ ...(await claude()), state: 'connected', detail: 'Signed in.' });
    await until(async () => m.login.loginProgress('claude-code')?.phase === 'connected');
  });

  it('signing out while a finished sign-in is being confirmed never ends in "Signed in"', async () => {
    let release!: (s: ConnectionStatus) => void;
    await m.login.startLogin({
      id: 'claude-code',
      tool: 'Claude Code',
      exe: path.join(BIN, 'claude'),
      args: ['auth', 'login'],
      env: { ...process.env },
      cwd: ROOT,
      captureLink: m.login.checkClaudeLink,
      verify: () => new Promise<ConnectionStatus>((r) => (release = r)),
    });
    await until(async () => m.login.loginProgress('claude-code')?.url);
    fs.writeFileSync(COMPLETE, 'yes');
    await until(async () => m.login.loginProgress('claude-code')?.phase === 'checking');
    await m.index.runConnectionAction('claude-code', 'signout');
    release({ ...(await claude()), state: 'connected', detail: 'stale' });
    await sleep(100);
    const c = await claude();
    expect(c.state).toBe('signin');
    expect(c.signIn?.phase).toBe('cancelled');
  });

  it('after signing in and then out, no old "Signed in" result is shown', async () => {
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => (await claude()).signIn?.url);
    fs.writeFileSync(COMPLETE, 'yes');
    await until(async () => ((await claude()).signIn?.phase === 'connected' ? true : null));
    await m.index.runConnectionAction('claude-code', 'signout');
    const c = await claude();
    expect(c.state).toBe('signin');
    expect(c.signIn).toBeNull();
  });

  it('a fresh sign-in clears an earlier "stopped" marker instead of reporting failure', async () => {
    m.state.setConnState('claude-code', { blocked: { since: new Date().toISOString(), message: 'Claude Code started with an API key.' } });
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => (await claude()).signIn?.url);
    fs.writeFileSync(COMPLETE, 'yes');
    const c = await until(async () => {
      const s = await claude();
      return s.signIn && !['starting', 'waiting', 'checking'].includes(s.signIn.phase) ? s : null;
    });
    expect(c.signIn!.phase).toBe('connected');
    expect(c.state).toBe('connected');
  });

  it('link checks: exactly one return address on this computer', () => {
    const base = 'https://claude.com/cai/oauth/authorize?code=true&client_id=x&state=s';
    const local = encodeURIComponent('http://localhost:4100/callback');
    expect(m.login.checkClaudeLink(`${base}&redirect_uri=${local}`).ok).toBe(true);
    expect(m.login.checkClaudeLink(`${base}&redirect_uri=${encodeURIComponent('https://127.0.0.1:4100/callback')}`).ok).toBe(true);
    expect(m.login.checkClaudeLink(`${base}&redirect_uri=${local}&redirect_uri=${encodeURIComponent('https://evil.example/callback')}`).ok).toBe(false);
    expect(m.login.checkClaudeLink(`${base}&redirect_uri=${encodeURIComponent('http://user@localhost:4100/callback')}`).ok).toBe(false);
    expect(m.login.checkClaudeLink(`${base}&redirect_uri=${encodeURIComponent('http://localhost.evil.example/callback')}`).ok).toBe(false);
    expect(m.login.checkClaudeLink(`https://claude.com:8443/cai/oauth/authorize?redirect_uri=${local}`).ok).toBe(false);
    expect(m.login.checkClaudeLink(`http://claude.com/cai/oauth/authorize?redirect_uri=${local}`).ok).toBe(false);
  });

  it('times out instead of waiting forever, then a retry is a fresh attempt with its own link', async () => {
    m.login.loginTimeouts.attemptMs = 700;
    m.login.loginTimeouts.noLinkMs = 200;
    process.env.FAKE_LOGIN_MODE = 'no-browser';
    const first = await m.index.runConnectionAction('claude-code', 'signin');
    const hint = await until(async () => {
      const c = await claude();
      return c.signIn?.noLink ? c : null;
    });
    expect(hint.signIn!.url).toBeNull(); // the printed backup link (code page) is never offered
    const timedOut = await until(async () => {
      const c = await claude();
      return c.signIn?.phase === 'timed_out' ? c : null;
    });
    expect(timedOut.signingIn).toBe(false);
    expect(timedOut.signIn!.message).toMatch(/wasn't finished within/);
    await sleep(300);
    for (const pid of loginPids()) expect(alive(pid)).toBe(false);

    // Retry.
    m.login.loginTimeouts.attemptMs = 10 * 60 * 1000;
    process.env.FAKE_LOGIN_MODE = 'browser';
    const second = await m.index.runConnectionAction('claude-code', 'signin');
    expect(second.attemptId).not.toBe(first.attemptId);
    const c = await until(async () => {
      const s = await claude();
      return s.signIn?.url ? s : null;
    });
    expect(c.signIn!.attemptId).toBe(second.attemptId);
    expect(calls().filter((x) => x.event === 'login-start')).toHaveLength(2);
    expect(c.signIn!.url).toBe(calls().filter((x) => x.event === 'login-start')[1].auto);
  });

  it('links that are not Anthropic’s automatic sign-in are never shown', async () => {
    for (const [mode, problem] of [
      ['evil', /does not go to Anthropic/],
      ['manual-only', /code to copy.*never accepts sign-in codes.*Terminal/],
    ] as const) {
      process.env.FAKE_LOGIN_MODE = mode;
      await m.index.runConnectionAction('claude-code', 'signin');
      const c = await until(async () => {
        const s = await claude();
        return s.signIn?.linkProblem ? s : null;
      });
      expect(c.signIn!.url).toBeNull();
      expect(c.signIn!.linkProblem).toMatch(problem);
      expect(c.signIn!.linkProblem).not.toMatch(/https?:/);
      await m.index.runConnectionAction('claude-code', 'cancel');
    }
  });

  it('“finished” without a subscription sign-in is a failure, not Connected', async () => {
    process.env.FAKE_LOGIN_MODE = 'exit-unsigned';
    await m.index.runConnectionAction('claude-code', 'signin');
    const c = await until(async () => {
      const s = await claude();
      return s.signIn?.phase === 'failed' ? s : null;
    });
    expect(c.state).toBe('signin');
    expect(c.signIn!.message).toMatch(/finished, but it is not signed in/);
  });

  it('a failed sign-in explains itself without showing links or long codes', async () => {
    process.env.FAKE_LOGIN_MODE = 'fail';
    await m.index.runConnectionAction('claude-code', 'signin');
    const c = await until(async () => {
      const s = await claude();
      return s.signIn?.phase === 'failed' ? s : null;
    });
    expect(c.signIn!.message).toMatch(/stopped without signing in \(exit 1\)/);
    expect(c.signIn!.message).not.toMatch(/https?:\/\//);
    expect(c.signIn!.message).not.toMatch(/abcdefghijklmnopqrstuvwxyz0123456789ABCD/);
  });

  it('a Claude Code that ignores Stop is force-stopped', async () => {
    m.login.loginTimeouts.killGraceMs = 200;
    process.env.FAKE_LOGIN_MODE = 'stubborn';
    await m.index.runConnectionAction('claude-code', 'signin');
    await until(async () => (await claude()).signIn?.url);
    await m.index.runConnectionAction('claude-code', 'cancel');
    await sleep(500);
    expect(calls().some((c) => c.event === 'ignored-sigterm')).toBe(true);
    for (const pid of loginPids()) expect(alive(pid)).toBe(false);
  });

  it('API: sign-in returns at once; the link arrives later through GET /api/connections; cancel works', async () => {
    const post = (action: string) =>
      m.route.POST(
        new Request(`http://${HOST}/api/connections/claude-code/${action}`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: '{}' }),
        { params: Promise.resolve({ id: 'claude-code', action }) },
      );
    const res = await (await post('signin')).json();
    expect(res.attemptId).toBeTruthy();
    expect(res.url ?? null).toBeNull();
    const later = await until(async () => {
      const r = await m.list.GET(new Request(`http://${HOST}/api/connections`, { headers: { host: HOST } }));
      const c = ((await r.json()) as { connections: ConnectionStatus[] }).connections.find((x) => x.id === 'claude-code')!;
      return c.signIn?.url ? c : null;
    });
    expect(later.signIn!.attemptId).toBe(res.attemptId);
    const cancelled = await (await post('cancel')).json();
    expect(cancelled.connections.find((x: ConnectionStatus) => x.id === 'claude-code').signIn.phase).toBe('cancelled');
  });
});
