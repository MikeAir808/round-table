/**
 * Sign-in attempts for the user's own command-line tools (Claude Code's
 * `claude auth login`, Grok Build's `grok login`), started from
 * Round Table's Connections card.
 *
 * What we found about Claude Code's login (observed with the real tool):
 *   - The link it PRINTS ("If the browser didn't open, visit: …") is its
 *     manual flow: it ends on a page that shows a code, which must be typed
 *     back into that same Claude Code process. Round Table never collects
 *     sign-in codes, so that link can't finish a sign-in started here.
 *   - The link it OPENS goes through the standard `BROWSER` setting and
 *     returns to Claude Code on `http://localhost:<port>/callback` by itself —
 *     no code to copy.
 *
 * So for each attempt Round Table points `BROWSER` at a tiny helper that
 * hands that automatic link to Round Table over a private local socket. The
 * link is checked (https, Anthropic's own site, returns to localhost) and
 * then shown with "Open sign-in page" / "Copy link"; the browser tab Round
 * Table opened navigates to it. Nothing is ever written to the tool's input.
 *
 * Rules:
 *   - One attempt at a time per tool; a new one starts only after the old
 *     process has exited (no overlapping logins).
 *   - Every attempt ends: approved (then confirmed with the tool's own
 *     status check — never just "the browser opened"), failed, cancelled, or
 *     timed out (the process is stopped).
 *   - Links live only in memory for their own attempt and are dropped when
 *     it ends. They are never logged, stored, or put in error messages.
 *   - Round Table never reads or stores passwords, tokens or Keychain items.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { scrubSecrets } from '../providers/keys';
import type { ConnectionId, ConnectionStatus, SignInProgress } from '../types';
import { invalidateStatus, setConnState, storeStatus } from './state';
import { sandboxDir } from './storage';

/** Timing for sign-in attempts. Exported so tests can shorten it. */
export const loginTimeouts = {
  /** Round Table stops waiting (and stops the tool) after this long. */
  attemptMs: 10 * 60 * 1000,
  /** After this long without a usable link, suggest Terminal sign-in. */
  noLinkMs: 15 * 1000,
  /** Time allowed to exit after SIGTERM before SIGKILL. */
  killGraceMs: 3000,
  /** How long the result of a finished attempt is still shown. */
  keepResultMs: 10 * 60 * 1000,
};

export interface LoginSpec {
  id: Extract<ConnectionId, 'claude-code' | 'grok-build'>;
  /** Product name for messages, e.g. "Claude Code". */
  tool: string;
  exe: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Capture the link the tool asks the browser to open (Claude Code). */
  captureLink?: (raw: string) => { ok: true; url: string } | { ok: false; reason: string };
  /** The tool's own status check, run after it exits successfully. */
  verify: () => Promise<ConnectionStatus>;
}

interface Attempt {
  id: string;
  spec: LoginSpec;
  child: ChildProcess | null;
  phase: SignInProgress['phase'];
  url: string | null;
  linkProblem: string | null;
  message: string | null;
  startedAt: number;
  endsAt: number;
  finishedAt: number | null;
  timers: NodeJS.Timeout[];
  server: net.Server | null;
  socketPath: string | null;
  /** Files made for this attempt only (the BROWSER helper and the socket's folder); removed when it ends. */
  scratch: string[];
  output: string;
  exited: Promise<void>;
}

const g = globalThis as unknown as { __rtLogins?: Map<string, Attempt> };
const attempts = (g.__rtLogins ??= new Map());

const ACTIVE: SignInProgress['phase'][] = ['starting', 'waiting', 'checking'];
const isActive = (a: Attempt | undefined) => !!a && ACTIVE.includes(a.phase);

export function loginActive(id: string): boolean {
  return isActive(attempts.get(id));
}

/** The latest attempt's progress for the UI (memory only). */
export function loginProgress(id: string): SignInProgress | null {
  const a = attempts.get(id);
  if (!a) return null;
  if (!isActive(a) && a.finishedAt && Date.now() - a.finishedAt > loginTimeouts.keepResultMs) return null;
  const noLink = isActive(a) && a.phase !== 'checking' && !a.url && Date.now() - a.startedAt > loginTimeouts.noLinkMs;
  return {
    attemptId: a.id,
    phase: a.phase,
    url: isActive(a) && a.phase !== 'checking' ? a.url : null,
    noLink,
    linkProblem: a.linkProblem,
    startedAt: new Date(a.startedAt).toISOString(),
    endsAt: new Date(a.endsAt).toISOString(),
    message: a.message,
  };
}

/** Remove links and anything else that could be sensitive from tool output before showing it. */
export function cleanToolText(text: string): string {
  return scrubSecrets(text)
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '') // OSC sequences (terminal hyperlinks)
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '') // colour codes
    .replace(/https?:\/\/\S+/g, '[link removed]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[removed]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-300);
}

// ---------------------------------------------------------------------------
// Link capture: BROWSER helper → private local socket
// ---------------------------------------------------------------------------

const HELPER_JS = `// Round Table sign-in helper. Claude Code runs this instead of opening a browser
// (via the BROWSER setting); it passes the sign-in link to Round Table, which
// shows it to you. It reads and stores nothing else.
import net from 'node:net';
const link = process.argv[2] || '';
const socket = process.env.ROUND_TABLE_LOGIN_SOCKET;
if (!link || !socket) process.exit(1);
const c = net.createConnection(socket, () => c.end(link));
c.on('close', () => process.exit(0));
c.on('error', () => process.exit(1));
setTimeout(() => process.exit(1), 3000).unref();
`;

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Write this attempt's helper (no secrets inside) and return the command to use as BROWSER. */
function installHelper(a: Attempt, dir: string): string {
  const tag = a.id.slice(0, 8);
  const js = path.join(dir, `sign-in-helper-${tag}.mjs`);
  const sh = path.join(dir, `open-sign-in-link-${tag}`);
  a.scratch.push(js, sh);
  fs.writeFileSync(js, HELPER_JS, { mode: 0o600 });
  fs.writeFileSync(sh, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(js)} "$@"\n`, { mode: 0o700 });
  fs.chmodSync(sh, 0o700);
  return sh;
}

/**
 * A private folder for the socket. Unix socket paths must stay under ~103
 * characters on macOS, and the usual temporary folder there is already ~50,
 * so a short folder under /tmp is used (created owner-only by mkdtemp).
 */
function socketDir(a: Attempt): string {
  const base = process.platform !== 'win32' && fs.existsSync('/tmp') ? '/tmp' : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, 'rt-login-'));
  fs.chmodSync(dir, 0o700);
  a.scratch.push(dir);
  return dir;
}

function listenForLink(a: Attempt): Promise<string> {
  const socketPath = path.join(socketDir(a), 'link.sock');
  if (Buffer.byteLength(socketPath) > 100) return Promise.reject(new Error('the private sign-in folder path is too long'));
  const server = net.createServer((conn) => {
    let data = '';
    conn.setEncoding('utf8');
    conn.on('data', (d: string) => {
      data += d;
      if (data.length > 8192) conn.destroy();
    });
    conn.on('end', () => receiveLink(a, data.trim()));
    conn.on('error', () => undefined);
  });
  a.server = server;
  a.socketPath = socketPath;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      try {
        fs.chmodSync(socketPath, 0o600);
      } catch {
        /* ignore */
      }
      resolve(socketPath);
    });
  });
}

function receiveLink(a: Attempt, raw: string) {
  // Only the current attempt, only while it is waiting, only the first link.
  if (attempts.get(a.spec.id) !== a || !isActive(a) || a.phase === 'checking' || a.url || !a.spec.captureLink) return;
  const verdict = a.spec.captureLink(raw);
  if (verdict.ok) {
    a.url = verdict.url;
    a.linkProblem = null;
    a.phase = 'waiting';
  } else {
    a.linkProblem = verdict.reason; // never includes the link itself
  }
}

/** Claude Code's automatic sign-in link: https, Anthropic's own site, returning to this Mac by itself. */
export function checkClaudeLink(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: 'Claude Code offered something that is not a valid link, so it is not shown.' };
  }
  const allowed = ['claude.ai', 'claude.com', 'anthropic.com'];
  const hostOk = allowed.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`));
  if (u.protocol !== 'https:' || !hostOk || u.username || u.password || u.port) {
    return { ok: false, reason: "Claude Code offered a link that does not go to Anthropic's own sign-in site, so it is not shown." };
  }
  let back: URL | null = null;
  try {
    back = new URL(u.searchParams.get('redirect_uri') ?? '');
  } catch {
    back = null;
  }
  const local =
    u.searchParams.getAll('redirect_uri').length === 1 &&
    back &&
    (back.protocol === 'http:' || back.protocol === 'https:') &&
    !back.username &&
    !back.password &&
    ['localhost', '127.0.0.1', '[::1]'].includes(back.hostname) &&
    back.pathname === '/callback';
  if (!local) {
    return {
      ok: false,
      reason:
        "Claude Code only offered its backup link, which ends on a page with a code to copy into Claude Code. Round Table never accepts sign-in codes, so use Terminal sign-in instead.",
    };
  }
  return { ok: true, url: u.toString() };
}

// ---------------------------------------------------------------------------
// Attempt lifecycle
// ---------------------------------------------------------------------------

function clearAttempt(a: Attempt) {
  for (const t of a.timers) clearTimeout(t);
  a.timers = [];
  a.url = null;
  a.output = ''; // also holds the printed backup link
  a.finishedAt = Date.now();
  if (a.server) {
    a.server.close();
    a.server = null;
  }
  if (a.socketPath) {
    try {
      fs.rmSync(a.socketPath, { force: true });
    } catch {
      /* ignore */
    }
    a.socketPath = null;
  }
  for (const f of a.scratch.splice(0)) {
    try {
      fs.rmSync(f, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function stopProcess(a: Attempt) {
  const c = a.child;
  if (!c || c.exitCode !== null || c.signalCode !== null) return;
  c.kill('SIGTERM');
  const t = setTimeout(() => {
    if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
  }, loginTimeouts.killGraceMs);
  t.unref?.();
}

async function waitForExit(a: Attempt) {
  let t: NodeJS.Timeout | undefined;
  await Promise.race([a.exited, new Promise((r) => (t = setTimeout(r, loginTimeouts.killGraceMs + 1500)))]);
  clearTimeout(t);
}

/**
 * Start a sign-in attempt. Never overlaps: if one is running, it is returned
 * unchanged; if a previous one is still shutting down, this waits for it.
 */
export async function startLogin(spec: LoginSpec): Promise<{ started: boolean; progress: SignInProgress | null; message: string }> {
  const prev = attempts.get(spec.id);
  if (isActive(prev)) {
    return { started: false, progress: loginProgress(spec.id), message: 'A sign-in is already in progress. Finish it, or cancel it first.' };
  }
  if (prev) await waitForExit(prev);
  // Another click may have started a sign-in while the old one was shutting down.
  if (isActive(attempts.get(spec.id))) {
    return { started: false, progress: loginProgress(spec.id), message: 'A sign-in is already in progress. Finish it, or cancel it first.' };
  }

  let resolveExit!: () => void;
  const a: Attempt = {
    id: randomUUID(),
    spec,
    child: null,
    phase: 'starting',
    url: null,
    linkProblem: null,
    message: null,
    startedAt: Date.now(),
    endsAt: Date.now() + loginTimeouts.attemptMs,
    finishedAt: null,
    timers: [],
    server: null,
    socketPath: null,
    scratch: [],
    output: '',
    exited: new Promise<void>((r) => (resolveExit = r)),
  };
  attempts.set(spec.id, a);
  invalidateStatus(spec.id);

  const fail = (message: string) => {
    a.phase = 'failed';
    a.message = message;
    clearAttempt(a);
    invalidateStatus(spec.id);
  };

  const env: NodeJS.ProcessEnv = { ...spec.env };
  try {
    if (spec.captureLink) {
      env.BROWSER = installHelper(a, sandboxDir(`${spec.id}-login`));
      env.ROUND_TABLE_LOGIN_SOCKET = await listenForLink(a);
      if (attempts.get(spec.id) !== a || a.phase !== 'starting') {
        // Cancelled (or signed out) in the moment before the tool was started: don't start it.
        resolveExit();
        clearAttempt(a);
        return { started: false, progress: loginProgress(spec.id), message: a.message ?? 'Sign-in cancelled.' };
      }
    }
    // stdin is closed: Round Table never types anything (such as a code) into the tool.
    a.child = spawn(spec.exe, spec.args, { env, cwd: spec.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    resolveExit();
    fail(`Couldn't start ${spec.tool}'s sign-in: ${cleanToolText((err as Error).message)}`);
    return { started: false, progress: loginProgress(spec.id), message: a.message! };
  }

  const child = a.child;
  const onOut = (d: Buffer) => {
    if (!isActive(a)) return;
    a.output = (a.output + d.toString('utf8')).slice(-2000);
    // The tool has started its sign-in (it prints that it is opening the browser).
    if (a.phase === 'starting' && /browser|visit|sign in|log ?in|paste/i.test(a.output)) a.phase = 'waiting';
  };
  child.stdout?.on('data', onOut);
  child.stderr?.on('data', onOut);
  child.on('error', (err) => {
    if (isActive(a)) fail(`Couldn't start ${spec.tool}'s sign-in: ${cleanToolText(err.message)}`);
    resolveExit();
  });
  child.on('close', (code) => {
    resolveExit();
    if (!isActive(a) || a.phase === 'checking') return; // cancelled / timed out / already handled
    if (code !== 0) {
      const tail = cleanToolText(a.output);
      fail(`${spec.tool}'s sign-in stopped without signing in (exit ${code ?? 'signal'}).${tail ? ` It said: “${tail}”` : ''}`);
      return;
    }
    // The tool says it finished. Confirm with its own status before saying "Connected".
    a.phase = 'checking';
    a.url = null;
    // A fresh sign-in replaces whatever an earlier run was stopped for (as "Check again" does).
    setConnState(spec.id, { blocked: undefined });
    invalidateStatus(spec.id);
    const current = () => attempts.get(spec.id) === a && a.phase === 'checking';
    spec
      .verify()
      .then((status) => {
        if (!current()) return; // signed out meanwhile: this answer is stale
        storeStatus(status);
        if (status.state === 'connected' || status.state === 'limit') {
          a.phase = 'connected';
          a.message = `Signed in — confirmed by ${spec.tool}'s own status check.`;
        } else {
          a.phase = 'failed';
          a.message = `${spec.tool} finished, but it is not signed in to your subscription: ${status.detail}`;
        }
        clearAttempt(a);
      })
      .catch((err: Error) => {
        if (current()) fail(`Couldn't confirm the sign-in: ${cleanToolText(err.message)}`);
      });
  });

  a.timers.push(
    setTimeout(() => {
      if (!isActive(a) || a.phase === 'checking') return;
      a.phase = 'timed_out';
      a.message = `The sign-in wasn't finished within ${Math.round(loginTimeouts.attemptMs / 60000) || 1} minutes, so Round Table stopped it. Nothing was changed.`;
      stopProcess(a);
      clearAttempt(a);
      invalidateStatus(spec.id);
    }, loginTimeouts.attemptMs),
  );

  return { started: true, progress: loginProgress(spec.id), message: `${spec.tool}'s sign-in has started.` };
}

/** Cancel the running attempt (if any) and wait for the tool to exit. */
export async function cancelLogin(id: string): Promise<{ cancelled: boolean; message: string }> {
  const a = attempts.get(id);
  if (!a || !isActive(a)) return { cancelled: false, message: 'No sign-in was in progress.' };
  if (a.phase === 'checking') {
    // The tool has already finished signing in; "Nothing was changed" would not be true.
    return { cancelled: false, message: `${a.spec.tool} has already finished signing in. Round Table is confirming it now — to undo it, sign out afterwards.` };
  }
  await stopAttempt(a, 'Sign-in cancelled. Nothing was changed.');
  return { cancelled: true, message: a.message! };
}

async function stopAttempt(a: Attempt, message: string) {
  a.phase = 'cancelled';
  a.message = message;
  stopProcess(a);
  clearAttempt(a);
  invalidateStatus(a.spec.id);
  await waitForExit(a);
}

/**
 * Before signing out: stop any attempt (even one being confirmed) and forget a
 * finished one, so an old "Signed in" result is never shown after sign-out.
 */
export async function endLogin(id: string): Promise<void> {
  const a = attempts.get(id);
  if (!a) return;
  if (isActive(a)) await stopAttempt(a, 'Sign-in cancelled because you signed out.');
  else attempts.delete(id);
}

/** For tests: forget all attempts after stopping their processes. */
export async function resetLogins(): Promise<void> {
  for (const a of [...attempts.values()]) if (isActive(a)) await stopAttempt(a, 'Reset.');
  attempts.clear();
}
