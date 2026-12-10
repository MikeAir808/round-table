/**
 * Claude plan connection — through the user's own, unmodified Claude Code.
 *
 * Why this route: Anthropic documents that `claude -p` (Claude Code's
 * non-interactive mode / Agent SDK CLI) draws from the signed-in Claude
 * subscription's usage limits, and that an end user may sign in to the
 * unmodified Claude Code binary with their own subscription. Anthropic does
 * NOT allow apps to collect or reuse Claude.ai credentials. So Round Table:
 *   - never sees, reads, copies or stores Claude credentials — Claude Code
 *     keeps its own login (macOS Keychain) and signs in through Anthropic's
 *     own browser flow;
 *   - only runs the `claude` program the user installed, the way its docs
 *     describe (`claude -p … --output-format stream-json`).
 *
 * Spend guards (no paid fallback, ever):
 *   1. Every run gets a cleaned environment: ANTHROPIC_* variables, cloud
 *      provider switches and CLAUDE_CODE_OAUTH_TOKEN are removed, so an API
 *      key set on the Mac cannot take priority over the subscription login.
 *   2. `--setting-sources project` (an empty sandbox folder) keeps the user's
 *      settings file — where an `apiKeyHelper` could live — out of the run.
 *   3. Before running, `claude auth status` must report a claude.ai
 *      subscription login, first-party, with no API key source.
 *   4. While running, if Claude Code reports an API key in use, or reports
 *      that the answer is being drawn from paid "extra usage" (overage), the
 *      process is stopped immediately. (Claude Code reports this once the
 *      request has started, so it limits — but cannot fully prevent — such a
 *      charge; the account's extra-usage setting is the real switch.)
 *   5. When Claude Code reports that the plan is nearly used up while extra
 *      usage is switched on, Claude is paused until the limit resets.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import { BaseProvider, ProviderError, type GenerateRequest, type GenerateResult } from '../providers/types';
import { scrubSecrets } from '../providers/keys';
import type { Capabilities, ConnectionStatus, ReasoningEffort, TokenUsage } from '../types';
import { cleanEnv, findExecutable, lastLines, parseVersion, runCommand } from './cli';
import { cleanToolText, endLogin, checkClaudeLink, loginActive, type LoginSpec } from './cli-login';
import { activeLimit, cachedStatus, getConnState, invalidateStatus, recordProviderError, recordSuccess, setConnState, storeStatus } from './state';
import { sandboxDir, writePrivateTemp } from './storage';

export const CLAUDE_MODELS = [
  { id: 'opus', label: 'Opus — most capable (default)' },
  { id: 'sonnet', label: 'Sonnet — faster' },
  { id: 'haiku', label: 'Haiku — fastest' },
  { id: 'fable', label: 'Fable — if your plan includes it' },
];

// Every Anthropic/Claude Code variable is removed (API keys, auth tokens,
// cloud-provider switches, and settings inherited when Round Table itself was
// started from inside a Claude Code session), so only the user's own
// subscription login can be used.
const STRIP_NAMES = ['CLAUDECODE', 'AWS_BEARER_TOKEN_BEDROCK'];
const STRIP_PREFIXES = ['ANTHROPIC_', 'CLAUDE_CODE_'];
const RUN_TIMEOUT_MS = 15 * 60 * 1000;
const STATUS_TTL_MS = 60 * 1000;

export function claudePath(): string | null {
  return findExecutable('claude', 'ROUND_TABLE_CLAUDE_PATH', ['~/.claude/local', '~/.npm-global/bin']);
}

/** The environment every `claude` process gets: no API keys, no cloud-provider switches. */
export function claudeEnv(): NodeJS.ProcessEnv {
  return cleanEnv(STRIP_NAMES, STRIP_PREFIXES);
}

/** Paid-API configuration on this Mac that Round Table is deliberately keeping away from Claude Code. */
export function claudeEnvConflicts(): string[] {
  const found = Object.keys(process.env).filter(
    (k) => STRIP_NAMES.includes(k) || STRIP_PREFIXES.some((p) => k.startsWith(p)),
  );
  const notable = found.filter((k) => /API_KEY|AUTH_TOKEN|OAUTH_TOKEN|USE_BEDROCK|USE_VERTEX|USE_FOUNDRY|BEARER/.test(k));
  return notable.length
    ? [`${notable.join(', ')} ${notable.length === 1 ? 'is' : 'are'} set on this Mac. Round Table hides ${notable.length === 1 ? 'it' : 'them'} from Claude Code so your Claude plan is used instead.`]
    : [];
}

const g = globalThis as unknown as { __rtClaudeVersion?: Map<string, string | null> };
const versions = (g.__rtClaudeVersion ??= new Map());

async function claudeVersion(exe: string): Promise<string | null> {
  if (versions.has(exe)) return versions.get(exe)!;
  const r = await runCommand(exe, ['--version'], { env: claudeEnv(), cwd: sandboxDir('claude'), timeoutMs: 15_000 });
  const v = parseVersion(r.stdout);
  versions.set(exe, v);
  return v;
}

export interface ClaudeAuthStatus {
  loggedIn?: boolean;
  authMethod?: string;
  apiProvider?: string;
  apiKeySource?: string;
  email?: string | null;
  orgName?: string | null;
  subscriptionType?: string | null;
}

/** Turn `claude auth status` JSON into one of the four status labels. Pure — unit tested. */
export function classifyClaudeAuth(auth: ClaudeAuthStatus | null): Pick<ConnectionStatus, 'state' | 'detail' | 'account' | 'plan' | 'action'> & {
  conflict?: string;
} {
  if (!auth) {
    return {
      state: 'unavailable',
      detail: "Round Table couldn't read Claude Code's sign-in status. Updating Claude Code (run `claude update` in Terminal) usually fixes this.",
      action: null,
    };
  }
  if (!auth.loggedIn) {
    return { state: 'signin', detail: 'Claude Code is installed but not signed in to your Claude account.', action: 'signin' };
  }
  if (auth.apiProvider && auth.apiProvider !== 'firstParty') {
    const conflict = `Claude Code is set up to use ${auth.apiProvider} instead of your Claude plan. That is billed separately, so Round Table won't use it.`;
    return { state: 'unavailable', detail: conflict, action: 'fix-conflict', conflict };
  }
  if (auth.apiKeySource || auth.authMethod === 'api_key' || auth.authMethod === 'api_key_helper') {
    const source = auth.apiKeySource ? ` (${auth.apiKeySource})` : '';
    const conflict = `Claude Code is set up to use a paid API key${source}, not your Claude plan. Round Table won't use it.`;
    return { state: 'unavailable', detail: conflict, action: 'fix-conflict', conflict };
  }
  if (auth.authMethod !== 'claude.ai') {
    return {
      state: 'unavailable',
      detail: `Claude Code is signed in with a method Round Table can't confirm is your Claude subscription (${auth.authMethod ?? 'unknown'}). Sign in with your Claude account instead.`,
      action: 'signin',
    };
  }
  const plan = auth.subscriptionType ? auth.subscriptionType.charAt(0).toUpperCase() + auth.subscriptionType.slice(1) : null;
  return {
    state: 'connected',
    detail: `Signed in${auth.email ? ` as ${auth.email}` : ''}${plan ? ` (Claude ${plan})` : ''}. Requests count toward your Claude plan's usage limits.`,
    account: auth.email ?? null,
    plan,
    action: null,
  };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function claudeCodeStatus(): Promise<ConnectionStatus> {
  const base = {
    id: 'claude-code' as const,
    name: 'Claude plan',
    providerId: 'anthropic' as const,
    support: 'personal-use' as const,
    models: CLAUDE_MODELS,
    conflicts: claudeEnvConflicts(),
    signingIn: loginActive('claude-code'),
    checkedAt: new Date().toISOString(),
  };
  const exe = claudePath();
  if (!exe) {
    return { ...base, state: 'unavailable', action: 'install', detail: "Claude Code isn't installed on this Mac yet. See the setup steps below." };
  }
  const toolVersion = await claudeVersion(exe);
  const r = await runCommand(exe, ['auth', 'status'], { env: claudeEnv(), cwd: sandboxDir('claude'), timeoutMs: 20_000 });
  const verdict = classifyClaudeAuth(parseJsonObject(r.stdout) as ClaudeAuthStatus | null);
  const conflicts = verdict.conflict ? [verdict.conflict, ...base.conflicts] : base.conflicts;
  const st = getConnState('claude-code');
  if (st.extraUsageOn && verdict.state === 'connected') conflicts.push(EXTRA_USAGE_WARNING);
  const status: ConnectionStatus = { ...base, ...verdict, conflicts, toolVersion, signedIn: verdict.state === 'connected' };
  const blocked = st.blocked;
  if (status.state === 'connected' && blocked) {
    // An earlier run was stopped (e.g. Claude Code started with an API key). Stay off until "Check again".
    return { ...status, state: 'unavailable', action: 'fix-conflict', detail: `${blocked.message} Fix that, then click Check again.` };
  }
  if (status.state === 'connected') {
    const limit = activeLimit('claude-code');
    if (limit) {
      const when = limit.resetsAt ? ` It resets around ${new Date(limit.resetsAt).toLocaleString()}.` : '';
      return {
        ...status,
        state: 'limit',
        limitResetsAt: limit.resetsAt ?? null,
        detail: limit.pause
          ? `Paused to avoid extra charges: your Claude plan is nearly used up and paid extra usage is switched on in your Claude account.${when} To keep using Claude without charges, turn off extra usage in claude.ai → Settings → Usage, then click Check again.`
          : limit.resetsAt
            ? `Your Claude plan's usage limit was reached.${when}`
            : "Your Claude plan's usage limit was reached. Round Table will try again later, or click Check again.",
      };
    }
  }
  return status;
}

// ---------------------------------------------------------------------------
// Sign in / out — always Claude Code's own commands and Anthropic's own pages
// ---------------------------------------------------------------------------

/**
 * How Round Table starts Claude Code's own sign-in (`claude auth login`, whose
 * default is the Claude subscription sign-in — never `--console`, which is API
 * billing). See cli-login.ts for how the attempt is run and recovered.
 */
export function claudeLoginSpec(): LoginSpec | null {
  const exe = claudePath();
  if (!exe) return null;
  return {
    id: 'claude-code',
    tool: 'Claude Code',
    exe,
    args: ['auth', 'login'],
    env: claudeEnv(),
    cwd: sandboxDir('claude'),
    captureLink: checkClaudeLink,
    verify: () => claudeCodeStatus(),
  };
}

export async function claudeLogout(): Promise<{ ok: boolean; message: string }> {
  const exe = claudePath();
  if (!exe) return { ok: false, message: 'Claude Code is not installed.' };
  await endLogin('claude-code'); // never sign out underneath a running sign-in
  const r = await runCommand(exe, ['auth', 'logout'], { env: claudeEnv(), cwd: sandboxDir('claude'), timeoutMs: 30_000 });
  invalidateStatus('claude-code');
  return r.code === 0
    ? { ok: true, message: 'Signed out of Claude Code on this Mac.' }
    : { ok: false, message: `Claude Code could not sign out: ${cleanToolText(lastLines(r.stderr || r.stdout))}` };
}

// ---------------------------------------------------------------------------
// Paid extra usage ("overage")
// ---------------------------------------------------------------------------

export const EXTRA_USAGE_WARNING =
  'Paid extra usage is switched on in your Claude account. If your plan runs out, Claude could start charging for extra usage. Round Table pauses Claude when your plan is nearly used up, but the sure way to avoid charges is to turn extra usage off in claude.ai → Settings → Usage.';

/** What Claude Code reported about plan limits during a run (fields from the Agent SDK's SDKRateLimitInfo). */
export interface ClaudeRateInfo {
  status?: 'allowed' | 'allowed_warning' | 'rejected';
  resetsAt?: string;
  overageStatus?: 'allowed' | 'allowed_warning' | 'rejected';
}

/**
 * After a successful run: remember whether paid extra usage is available on
 * the account, and if the plan is nearly used up while extra usage is on,
 * pause Claude so the next request can't spill into paid usage.
 */
export function applyRateInfo(info: ClaudeRateInfo | undefined): void {
  if (!info?.overageStatus) return;
  const extraOn = info.overageStatus === 'allowed' || info.overageStatus === 'allowed_warning';
  setConnState('claude-code', { extraUsageOn: extraOn ? true : undefined });
  if (extraOn && info.status === 'allowed_warning') {
    setConnState('claude-code', {
      limit: {
        since: new Date().toISOString(),
        resetsAt: info.resetsAt ?? null,
        message: 'Paused to avoid paid extra usage.',
        pause: true,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// The provider
// ---------------------------------------------------------------------------

const EFFORTS: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

type AnyEvent = Record<string, any>;

function toIso(epoch: unknown): string | undefined {
  if (typeof epoch !== 'number' || !Number.isFinite(epoch)) return undefined;
  return new Date(epoch < 1e12 ? epoch * 1000 : epoch).toISOString();
}

/** Map Claude Code's error categories to a connection-level error. */
export function claudeError(category: string | undefined, text: string, resetsAt?: string): ProviderError {
  const msg = scrubSecrets(text || 'Claude Code reported an error.').slice(0, 600);
  switch (category) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
      return new ProviderError(`Claude Code's sign-in was rejected or has expired. Sign in again. (${msg})`, 401, false, { kind: 'signin', code: category });
    case 'rate_limit':
      return new ProviderError(`Your Claude plan's usage limit has been reached. ${msg}`, 429, false, { kind: 'limit', code: category, resetsAt });
    case 'billing_error':
      return new ProviderError(`Claude reported a billing problem for your plan, so nothing was sent. ${msg}`, 402, false, { kind: 'limit', code: category, resetsAt });
    case 'account_on_hold':
    case 'verification_required':
      return new ProviderError(`Your Claude account needs attention on claude.ai before it can be used. ${msg}`, 403, false, { kind: 'unavailable', code: category });
    case 'overloaded':
    case 'server_error':
      return new ProviderError(`Claude is temporarily unavailable. ${msg}`, 503, true, { kind: 'temporary', code: category });
    default:
      if (/login expired|run \/login|not logged in|please log in/i.test(msg)) {
        return new ProviderError(`Claude Code is not signed in. Sign in again. (${msg})`, 401, false, { kind: 'signin' });
      }
      if (/usage limit|limit reached|rate limit/i.test(msg)) {
        return new ProviderError(`Your Claude plan's usage limit has been reached. ${msg}`, 429, false, { kind: 'limit', resetsAt });
      }
      return new ProviderError(msg, undefined, false, { code: category });
  }
}

export class ClaudeCodePlanProvider extends BaseProvider {
  readonly id = 'anthropic' as const;
  readonly name = 'Claude plan (Claude Code)';
  readonly availableModels = [];
  readonly capabilities: Capabilities = {
    streaming: true,
    systemPrompt: true,
    temperature: false,
    reasoningEfforts: EFFORTS,
    usageReporting: true,
    tools: false,
    imageInput: false,
  };

  isConfigured(): boolean {
    return !!claudePath();
  }

  /** Refuse before starting anything if the connection isn't usable. */
  private async ensureReady(): Promise<string> {
    const status = cachedStatus('claude-code', STATUS_TTL_MS) ?? (await claudeCodeStatus());
    storeStatus(status);
    if (status.state !== 'connected') {
      const kind = status.state === 'signin' ? 'signin' : status.state === 'limit' ? 'limit' : 'unavailable';
      throw new ProviderError(`${status.detail} No request was sent.`, undefined, false, { kind });
    }
    return claudePath()!;
  }

  async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    const exe = await this.ensureReady();
    try {
      const result = await runClaude(exe, req, onDelta);
      recordSuccess('claude-code');
      applyRateInfo(result.rateLimit);
      return result;
    } catch (err) {
      recordProviderError('claude-code', err);
      throw err;
    }
  }
}

/** Run one non-interactive Claude Code request and stream its text. Exported for tests. */
export function runClaude(exe: string, req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult & { rateLimit?: ClaudeRateInfo }> {
  // Cancelled before anything started: write no prompt file and start no process.
  if (req.signal?.aborted) return Promise.reject(new DOMException('Stopped', 'AbortError'));

  return new Promise<GenerateResult & { rateLimit?: ClaudeRateInfo }>((resolve, reject) => {
    let settled = false;
    let text = '';
    let streamed = false;
    let usage: TokenUsage | null = null;
    let model: string | undefined;
    let rate: ClaudeRateInfo | undefined;
    let lastError: { category?: string; resetsAt?: string } = {};
    let stderr = '';
    let buffer = '';
    // Everything cleanup touches is declared up front, so cleanup is safe on every path
    // (including a cancellation that arrives before the process or timer exist).
    let timer: NodeJS.Timeout | undefined;
    let child: ChildProcessWithoutNullStreams | undefined;
    let systemFile: string | undefined;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (timer) clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
      if (systemFile) {
        try {
          fs.rmSync(systemFile, { force: true });
        } catch {
          /* ignore */
        }
      }
    };
    const stop = () => {
      const c = child;
      if (c && c.exitCode === null && c.signalCode === null) {
        c.kill('SIGTERM');
        setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 3000).unref?.();
      }
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      stop();
      cleanup();
      reject(err);
    };
    const succeed = (r: GenerateResult & { rateLimit?: ClaudeRateInfo }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(r);
    };
    function onAbort() {
      fail(new DOMException('Stopped', 'AbortError'));
    }
    req.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      systemFile = writePrivateTemp(req.system);
      const args = [
        '-p',
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--tools', '', // no tools: Claude answers in text only and never touches files
        '--disallowedTools', 'mcp__*',
        '--strict-mcp-config',
        '--setting-sources', 'project', // the empty sandbox — keeps user settings (apiKeyHelper, env) out
        '--no-session-persistence',
        '--max-turns', '1',
        '--system-prompt-file', systemFile,
        '--model', req.modelId || 'opus',
      ];
      if (req.reasoningEffort && EFFORTS.includes(req.reasoningEffort)) args.push('--effort', req.reasoningEffort);
      child = spawn(exe, args, { env: claudeEnv(), cwd: sandboxDir('claude'), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return fail(new ProviderError(`Couldn't start Claude Code: ${(err as Error).message}`, undefined, false, { kind: 'unavailable' }));
    }
    const proc = child;
    timer = setTimeout(() => fail(new ProviderError('Claude Code took too long to answer and was stopped.', 504, true, { kind: 'temporary' })), RUN_TIMEOUT_MS);
    const prompt = req.messages.map((m) => m.content).join('\n\n');

    const handle = (e: AnyEvent) => {
      if (e.type === 'system' && e.subtype === 'init') {
        if (typeof e.model === 'string' && e.model) model = e.model;
        // Guard 4a: an API key is being used — stop before anything is billed to it.
        if (e.apiKeySource && e.apiKeySource !== 'none') {
          fail(
            new ProviderError(
              `Claude Code started with a paid API key (${e.apiKeySource}) instead of your Claude plan, so Round Table stopped it.`,
              undefined,
              false,
              { kind: 'conflict' },
            ),
          );
        }
        return;
      }
      if (e.type === 'rate_limit_event') {
        const info = e.rate_limit_info ?? {};
        const resetsAt = toIso(info.resetsAt);
        rate = { status: info.status ?? rate?.status, resetsAt: resetsAt ?? rate?.resetsAt, overageStatus: info.overageStatus ?? rate?.overageStatus };
        // Guard 4b: the plan allowance is used up and this answer is being drawn from paid extra usage.
        if (info.isUsingOverage || info.overageInUse || info.rateLimitType === 'overage') {
          setConnState('claude-code', { extraUsageOn: true });
          fail(
            new ProviderError(
              "Claude reported that this answer was being drawn from paid extra usage because your plan's limit is used up. Round Table stopped it at once and won't ask Claude again until your plan resets. To make sure nothing is charged, turn off extra usage in claude.ai → Settings → Usage.",
              429,
              false,
              { kind: 'limit', code: 'overage_blocked', resetsAt },
            ),
          );
          return;
        }
        if (info.status === 'rejected') lastError = { category: 'rate_limit', resetsAt };
        return;
      }
      if (e.type === 'stream_event' && !e.parent_tool_use_id) {
        const ev = e.event ?? {};
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          streamed = true;
          text += ev.delta.text;
          onDelta(ev.delta.text);
        }
        return;
      }
      if (e.type === 'assistant' && !e.parent_tool_use_id) {
        if (e.error) lastError = { ...lastError, category: e.error };
        if (!streamed) {
          for (const block of e.message?.content ?? []) {
            if (block?.type === 'text' && typeof block.text === 'string') {
              text += block.text;
              onDelta(block.text);
            }
          }
        }
        return;
      }
      if (e.type === 'result') {
        const u = e.usage ?? {};
        usage = {
          inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
          outputTokens: u.output_tokens ?? 0,
          cachedInputTokens: u.cache_read_input_tokens,
        };
        if (e.is_error || e.subtype !== 'success') {
          const category = lastError.category ?? (e.api_error_status === 429 ? 'rate_limit' : e.api_error_status === 401 ? 'authentication_failed' : undefined);
          const detail = typeof e.result === 'string' ? e.result : Array.isArray(e.errors) ? e.errors.join(' ') : '';
          fail(claudeError(category, detail, lastError.resetsAt));
          return;
        }
        const finalText = typeof e.result === 'string' && e.result.length >= text.length ? e.result : text;
        if (finalText.length > text.length && finalText.startsWith(text)) onDelta(finalText.slice(text.length));
        succeed({ text: finalText, usage, finishReason: e.stop_reason ?? 'stop', model, rateLimit: rate });
      }
    };

    proc.stdout.on('data', (d: Buffer) => {
      buffer += d.toString('utf8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        try {
          handle(JSON.parse(line));
        } catch {
          /* ignore malformed lines */
        }
        if (settled) return;
      }
    });
    proc.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString('utf8')).slice(-4000)));
    proc.on('error', (err) => fail(new ProviderError(`Couldn't start Claude Code: ${err.message}`, undefined, false, { kind: 'unavailable' })));
    proc.on('close', (code) => {
      if (settled) return;
      const tail = buffer.trim();
      if (tail.startsWith('{')) {
        try {
          handle(JSON.parse(tail));
        } catch {
          /* ignore */
        }
      }
      if (!settled) fail(claudeError(lastError.category, `Claude Code stopped without an answer (exit ${code}). ${lastLines(stderr)}`, lastError.resetsAt));
    });
    proc.stdin.on('error', () => undefined);
    proc.stdin.end(prompt);
  });
}
