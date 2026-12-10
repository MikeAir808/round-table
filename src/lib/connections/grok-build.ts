/**
 * Grok — EXPERIMENTAL connection through the user's own Grok Build tool.
 *
 * Status of support (checked 1 Oct 2026): xAI documents that Grok Build can
 * be driven by other apps through the Agent Client Protocol
 * (`grok agent stdio`), and that SuperGrok's weekly usage pool covers Grok
 * Build. xAI does NOT document that this kind of use from another app is
 * billed to a SuperGrok subscription, nor which plans qualify. Its
 * "sign in with your subscription" for third-party apps is only available to
 * named partners. So this connection is off by default, labelled
 * Experimental, and must be switched on by the user.
 *
 * Spend guards:
 *   - XAI_API_KEY (and every XAI_* variable) is removed from the
 *     environment, and Round Table only ever authenticates with the
 *     "cached_token" method (the sign-in made with `grok login`) — never the
 *     API-key method.
 *   - Grok Build's documented credential order puts `api_key` / `env_key` in
 *     its config file above the sign-in, so if ~/.grok/config.toml contains
 *     either, the connection is refused instead of risking API billing.
 *   - Grok Build is a coding agent. Round Table gives it an empty sandbox
 *     folder, offers it no file or terminal access, and declines every
 *     permission request.
 * Round Table never reads Grok Build's stored login (~/.grok/auth.json).
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BaseProvider, ProviderError, type GenerateRequest, type GenerateResult } from '../providers/types';
import { scrubSecrets } from '../providers/keys';
import type { Capabilities, ConnectionStatus } from '../types';
import { cleanEnv, findExecutable, lastLines, parseVersion, runCommand } from './cli';
import { cleanToolText, endLogin, loginActive, type LoginSpec } from './cli-login';
import { activeLimit, cachedStatus, getConnState, invalidateStatus, recordProviderError, recordSuccess, storeStatus } from './state';
import { sandboxDir } from './storage';

const STATUS_TTL_MS = 60 * 1000;
const RUN_TIMEOUT_MS = 15 * 60 * 1000;

export function grokPath(): string | null {
  return findExecutable('grok', 'ROUND_TABLE_GROK_PATH', ['~/.grok/bin', '~/.xai/bin']);
}

export function grokEnv(): NodeJS.ProcessEnv {
  return cleanEnv([], ['XAI_']);
}

function grokHome(): string {
  return process.env.GROK_HOME?.trim() || path.join(os.homedir(), '.grok');
}

/** Paid-API configuration that would take priority over the Grok sign-in. Pure enough to unit test via GROK_HOME. */
export function grokConfigConflicts(): string[] {
  const out: string[] = [];
  try {
    const toml = fs.readFileSync(path.join(grokHome(), 'config.toml'), 'utf8');
    // Any api_key / env_key assignment outside a comment: bare, quoted, dotted (model.api_key) or inside an inline table.
    const active = toml
      .split('\n')
      .map((line) => line.replace(/#.*$/, ''))
      .join('\n');
    if (/(^|[\s.{,"'])["']?(api_key|env_key)["']?\s*=/m.test(active)) {
      out.push(
        "Grok Build's settings file (~/.grok/config.toml) names an API key (api_key or env_key). Grok Build would use that paid key before your sign-in, so Round Table won't use Grok Build until those lines are removed.",
      );
    }
  } catch {
    /* no config file: fine */
  }
  return out;
}

function envConflicts(): string[] {
  return process.env.XAI_API_KEY
    ? ['XAI_API_KEY is set on this Mac. Round Table hides it from Grok Build so it is never used.']
    : [];
}

const g = globalThis as unknown as { __rtGrokVersion?: Map<string, string | null> };
const versions = (g.__rtGrokVersion ??= new Map());

// ---------------------------------------------------------------------------
// Minimal Agent Client Protocol (JSON-RPC 2.0 over stdio) client
// ---------------------------------------------------------------------------

type Json = Record<string, any>;

export class AcpSession {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buffer = '';
  stderr = '';
  closed = false;
  onUpdate: (update: Json) => void = () => undefined;

  constructor(readonly proc: ChildProcessWithoutNullStreams) {
    proc.stdout.on('data', (d: Buffer) => this.onData(d.toString('utf8')));
    proc.stderr.on('data', (d: Buffer) => (this.stderr = (this.stderr + d.toString('utf8')).slice(-4000)));
    proc.stdin.on('error', () => undefined);
    const onEnd = () => {
      this.closed = true;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`Grok Build exited. ${lastLines(this.stderr)}`));
      }
      this.pending.clear();
    };
    proc.on('close', onEnd);
    proc.on('error', onEnd);
  }

  static start(exe: string, cwd: string): AcpSession {
    return new AcpSession(spawn(exe, ['agent', 'stdio'], { env: grokEnv(), cwd, stdio: ['pipe', 'pipe', 'pipe'] }));
  }

  private send(msg: Json) {
    if (!this.closed) this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  }

  request(method: string, params: Json, timeoutMs = 30_000): Promise<Json> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: Json) {
    this.send({ method, params });
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg: Json;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      this.onMessage(msg);
    }
  }

  private onMessage(msg: Json) {
    // A request *from* the agent to us.
    if (msg.method && msg.id !== undefined) {
      if (msg.method === 'session/request_permission') {
        // Decline every tool permission: Round Table only wants a text answer.
        const options: Json[] = msg.params?.options ?? [];
        const reject = options.find((o) => o.kind === 'reject_once') ?? options.find((o) => String(o.kind ?? '').startsWith('reject'));
        this.send({ id: msg.id, result: { outcome: reject ? { outcome: 'selected', optionId: reject.optionId } : { outcome: 'cancelled' } } });
      } else {
        // fs/*, terminal/* and anything else: not offered.
        this.send({ id: msg.id, error: { code: -32601, message: 'Not available in Round Table' } });
      }
      return;
    }
    // A notification from the agent.
    if (msg.method) {
      if (msg.method === 'session/update') this.onUpdate(msg.params?.update ?? {});
      return;
    }
    // A response to one of our requests.
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(Object.assign(new Error(String(msg.error.message ?? 'Grok Build error')), { data: msg.error.data, code: msg.error.code }));
    else p.resolve(msg.result ?? {});
  }

  kill() {
    if (this.proc.exitCode === null && !this.proc.killed) {
      this.proc.kill('SIGTERM');
      setTimeout(() => this.proc.exitCode === null && this.proc.kill('SIGKILL'), 3000).unref?.();
    }
  }
}

const CLIENT_INIT = {
  protocolVersion: 1,
  // No file system or terminal access is offered to the agent.
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: 'round-table', version: '1.5.0-rc.3' },
};

/** Start Grok Build and sign in with the saved Grok login only (never an API key). */
async function openAuthenticated(exe: string): Promise<AcpSession> {
  const acp = AcpSession.start(exe, sandboxDir('grok'));
  try {
    const init = await acp.request('initialize', CLIENT_INIT, 30_000);
    const methods = new Set<string>((init.authMethods ?? []).map((m: Json) => m.id));
    if (!methods.has('cached_token')) {
      throw new ProviderError('Grok Build is not signed in. Sign in with your Grok account.', 401, false, { kind: 'signin' });
    }
    try {
      await acp.request('authenticate', { methodId: 'cached_token', _meta: { headless: true } }, 60_000);
    } catch (err) {
      throw new ProviderError(
        `Grok Build's sign-in is missing or expired. Sign in with your Grok account. (${scrubSecrets((err as Error).message)})`,
        401,
        false,
        { kind: 'signin' },
      );
    }
    return acp;
  } catch (err) {
    acp.kill();
    throw err;
  }
}

export async function grokBuildStatus(enabled: boolean): Promise<ConnectionStatus> {
  const base = {
    id: 'grok-build' as const,
    name: 'Grok plan (experimental)',
    providerId: 'xai' as const,
    support: 'unverified' as const,
    models: [],
    signingIn: loginActive('grok-build'),
    checkedAt: new Date().toISOString(),
  };
  const conflicts = [...grokConfigConflicts(), ...envConflicts()];
  if (!enabled) {
    return {
      ...base,
      conflicts,
      state: 'unavailable',
      action: 'enable-experimental',
      detail:
        "xAI doesn't document a way for apps like Round Table to use your SuperGrok plan. You can try the experimental Grok Build connection, which never uses an API key.",
    };
  }
  const exe = grokPath();
  if (!exe) {
    return { ...base, conflicts, state: 'unavailable', action: 'install', detail: "Grok Build isn't installed on this Mac yet. See the setup steps below." };
  }
  if (!versions.has(exe)) {
    const r = await runCommand(exe, ['--version'], { env: grokEnv(), cwd: sandboxDir('grok'), timeoutMs: 15_000 });
    versions.set(exe, parseVersion(r.stdout + r.stderr));
  }
  const toolVersion = versions.get(exe) ?? null;
  if (grokConfigConflicts().length) {
    return { ...base, conflicts, toolVersion, state: 'unavailable', action: 'fix-conflict', detail: grokConfigConflicts()[0] };
  }
  let acp: AcpSession | null = null;
  try {
    acp = await openAuthenticated(exe);
  } catch (err) {
    const e = err instanceof ProviderError ? err : new ProviderError(scrubSecrets(String((err as Error).message)));
    return {
      ...base,
      conflicts,
      toolVersion,
      state: e.kind === 'signin' ? 'signin' : 'unavailable',
      action: e.kind === 'signin' ? 'signin' : null,
      detail: e.kind === 'signin' ? 'Grok Build is installed but not signed in to your Grok account.' : `Grok Build couldn't start: ${e.message}`,
    };
  } finally {
    acp?.kill();
  }
  const blocked = getConnState('grok-build').blocked;
  if (blocked) {
    return { ...base, conflicts, toolVersion, signedIn: true, state: 'unavailable', action: 'fix-conflict', detail: `${blocked.message} Fix that, then click Check again.` };
  }
  const limit = activeLimit('grok-build');
  if (limit) {
    return { ...base, conflicts, toolVersion, signedIn: true, state: 'limit', limitResetsAt: limit.resetsAt ?? null, detail: "Grok reported a usage limit. Round Table will try again later, or click Check again." };
  }
  return {
    ...base,
    conflicts,
    toolVersion,
    signedIn: true,
    state: 'connected',
    detail: 'Grok Build is signed in. Experimental: xAI does not document how this usage is billed — check your Grok usage page after trying it.',
  };
}

/** Grok Build's own sign-in (`grok login`). Its link is not captured: the Terminal route is the fallback. */
export function grokLoginSpec(): LoginSpec | null {
  const exe = grokPath();
  if (!exe) return null;
  return { id: 'grok-build', tool: 'Grok Build', exe, args: ['login'], env: grokEnv(), cwd: sandboxDir('grok'), verify: () => grokBuildStatus(true) };
}

export async function grokLogout(): Promise<{ ok: boolean; message: string }> {
  const exe = grokPath();
  if (!exe) return { ok: false, message: 'Grok Build is not installed.' };
  await endLogin('grok-build');
  const r = await runCommand(exe, ['logout'], { env: grokEnv(), cwd: sandboxDir('grok'), timeoutMs: 30_000 });
  invalidateStatus('grok-build');
  return r.code === 0
    ? { ok: true, message: 'Signed out of Grok Build on this Mac.' }
    : { ok: false, message: `Grok Build could not sign out: ${cleanToolText(lastLines(r.stderr || r.stdout))}` };
}

/** Classify a Grok Build error message. */
export function grokError(message: string): ProviderError {
  const msg = scrubSecrets(message).slice(0, 600);
  if (/usage limit|weekly limit|limit reached|quota|rate.?limit|429|extra usage|credits/i.test(msg)) {
    return new ProviderError(`Grok reported a usage limit: ${msg}`, 429, false, { kind: 'limit' });
  }
  if (/unauthori[sz]ed|not (signed|logged) in|login|401|expired token|authenticat/i.test(msg)) {
    return new ProviderError(`Grok Build's sign-in failed or expired. Sign in again. (${msg})`, 401, false, { kind: 'signin' });
  }
  return new ProviderError(`Grok Build error: ${msg}`);
}

export class GrokBuildPlanProvider extends BaseProvider {
  readonly id = 'xai' as const;
  readonly name = 'Grok plan via Grok Build (experimental)';
  readonly availableModels = [];
  readonly capabilities: Capabilities = {
    streaming: true,
    systemPrompt: false,
    temperature: false,
    reasoningEfforts: null,
    usageReporting: false,
    tools: false,
    imageInput: false,
  };

  constructor(private readonly isEnabled: () => boolean) {
    super();
  }

  isConfigured(): boolean {
    return !!grokPath();
  }

  async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    if (!this.isEnabled()) {
      throw new ProviderError('The experimental Grok connection is switched off. No request was sent.', undefined, false, { kind: 'unavailable' });
    }
    const status = cachedStatus('grok-build', STATUS_TTL_MS) ?? (await grokBuildStatus(true));
    storeStatus(status);
    if (status.state !== 'connected') {
      const kind = status.state === 'signin' ? 'signin' : status.state === 'limit' ? 'limit' : 'unavailable';
      throw new ProviderError(`${status.detail} No request was sent.`, undefined, false, { kind });
    }
    try {
      const result = await runGrok(grokPath()!, req, onDelta);
      recordSuccess('grok-build');
      return result;
    } catch (err) {
      recordProviderError('grok-build', err);
      throw err;
    }
  }
}

/** One prompt through `grok agent stdio`. Exported for tests. */
export async function runGrok(exe: string, req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
  if (req.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  // Re-check right before starting: Grok Build's config must not name an API key.
  const conflict = grokConfigConflicts()[0];
  if (conflict) throw new ProviderError(`${conflict} No request was sent.`, undefined, false, { kind: 'conflict' });
  const acp = await openAuthenticated(exe);
  if (req.signal?.aborted) {
    acp.kill();
    throw new DOMException('Stopped', 'AbortError');
  }
  let text = '';
  acp.onUpdate = (u) => {
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && typeof u.content.text === 'string') {
      text += u.content.text;
      onDelta(u.content.text);
    }
  };
  let sessionId: string | null = null;
  const onAbort = () => {
    if (sessionId) acp.notify('session/cancel', { sessionId });
    setTimeout(() => acp.kill(), 500).unref?.();
  };
  req.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const session = await acp.request('session/new', { cwd: sandboxDir('grok'), mcpServers: [] }, 60_000);
    sessionId = session.sessionId;
    if (req.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    if (req.modelId && Array.isArray(session.models?.availableModels)) {
      // Only switch model when Grok Build offers it; otherwise keep its default.
      const wanted = session.models.availableModels.find((m: Json) => m.modelId === req.modelId);
      if (wanted) await acp.request('session/set_model', { sessionId, modelId: req.modelId }, 30_000).catch(() => undefined);
    }
    if (req.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const prompt = [
      req.system,
      'Answer in text only. Do not use tools, run commands, or read or write files.',
      ...req.messages.map((m) => m.content),
    ].join('\n\n');
    const result = await acp.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] }, RUN_TIMEOUT_MS);
    if (req.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    // Text chunks can trail the prompt response slightly (see xAI's ACP example): wait until quiet.
    let last = -1;
    for (let stable = 0; stable < 2; ) {
      await new Promise((r) => setTimeout(r, 150));
      if (text.length === last) stable++;
      else {
        last = text.length;
        stable = 0;
      }
    }
    if (result.stopReason === 'cancelled') throw new DOMException('Stopped', 'AbortError');
    if (result.stopReason === 'max_tokens' && text) text += '\n\n*[Grok stopped at its output limit.]*';
    return { text, usage: null, finishReason: result.stopReason ?? 'end_turn' };
  } catch (err) {
    if (req.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw new DOMException('Stopped', 'AbortError');
    if (err instanceof ProviderError) throw err;
    throw grokError(`${(err as Error).message} ${lastLines(acp.stderr, 2)}`);
  } finally {
    req.signal?.removeEventListener('abort', onAbort);
    acp.kill();
  }
}
