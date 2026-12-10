/**
 * Claude Code and Grok Build connections — SIMULATED tests.
 *
 * The `claude` and `grok` programs here are the fakes in tests/fixtures (they
 * never contact Anthropic or xAI). ROUND_TABLE_CLAUDE_PATH / ROUND_TABLE_GROK_PATH
 * point at them, and when such an override is set Round Table never falls
 * back to a real installed copy. These tests prove how Round Table drives the
 * tools and enforces its no-paid-fallback rules; they do not prove a real
 * Claude or Grok subscription works.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-cli-'));
const DATA_DIR = path.join(ROOT, 'data');
const BIN = path.join(ROOT, 'bin');
const LOG = path.join(ROOT, 'calls.jsonl');
const GROK_HOME = path.join(ROOT, 'grok-home');

type Mods = {
  claude: typeof import('../src/lib/connections/claude-code');
  grok: typeof import('../src/lib/connections/grok-build');
  state: typeof import('../src/lib/connections/state');
  index: typeof import('../src/lib/connections/index');
};
let m: Mods;

interface Call {
  tool: 'claude' | 'grok';
  args: string[];
  cwd: string;
  visible: string[];
  pid?: number;
  prompt?: string;
  system?: string | null;
  event?: string;
  methodId?: string;
  outcome?: { outcome: string; optionId?: string };
  error?: number | null;
  sessionCwd?: string;
  mcpServers?: unknown[];
  text?: string;
}

const calls = (): Call[] =>
  fs.existsSync(LOG)
    ? fs
        .readFileSync(LOG, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const runs = (tool: 'claude' | 'grok') => calls().filter((c) => c.tool === tool && (tool === 'claude' ? c.args[0] === '-p' : c.args[0] === 'agent'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** System-prompt files Round Table wrote and has not removed yet. */
const promptFiles = () => (fs.existsSync(path.join(DATA_DIR, 'tmp')) ? fs.readdirSync(path.join(DATA_DIR, 'tmp')) : []);
/** Fake `claude -p` processes still running (by command line). */
const fakeClaudeRuns = () =>
  execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.includes(path.join(BIN, 'claude')) && l.includes(' -p '));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const req = (extra: Record<string, unknown> = {}) => ({
  modelId: 'sonnet',
  system: 'SYSTEM: you are Claude at the Round Table.',
  messages: [{ role: 'user' as const, content: 'Question for the table' }],
  temperature: 0.5,
  maxOutputTokens: 1000,
  ...extra,
});

beforeAll(async () => {
  fs.mkdirSync(BIN, { recursive: true });
  fs.mkdirSync(GROK_HOME, { recursive: true });
  for (const [name, src] of [
    ['claude', 'fake-claude.mjs'],
    ['grok', 'fake-grok.mjs'],
  ]) {
    fs.copyFileSync(path.join(__dirname, 'fixtures', src), path.join(BIN, name));
    fs.chmodSync(path.join(BIN, name), 0o755);
  }
  Object.assign(process.env, {
    ROUND_TABLE_DATA_DIR: DATA_DIR,
    ROUND_TABLE_CLAUDE_PATH: path.join(BIN, 'claude'),
    ROUND_TABLE_GROK_PATH: path.join(BIN, 'grok'),
    FAKE_LOG: LOG,
    GROK_HOME,
    // Paid-API configuration that must never reach the tools:
    ANTHROPIC_API_KEY: 'sk-ant-api03-MUST-NOT-BE-USED-000000000000',
    ANTHROPIC_BASE_URL: 'https://example.invalid',
    CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-MUST-NOT-BE-USED-0000000000',
    CLAUDE_CODE_USE_BEDROCK: '1',
    XAI_API_KEY: 'xai-MUST-NOT-BE-USED-000000000000000000',
  });
  delete process.env.ROUND_TABLE_MOCK;
  m = {
    claude: await import('../src/lib/connections/claude-code'),
    grok: await import('../src/lib/connections/grok-build'),
    state: await import('../src/lib/connections/state'),
    index: await import('../src/lib/connections/index'),
  };
});

afterAll(() => {
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'XAI_API_KEY', 'FAKE_LOG', 'GROK_HOME', 'ROUND_TABLE_CLAUDE_PATH', 'ROUND_TABLE_GROK_PATH'])
    delete process.env[k];
  fs.rmSync(ROOT, { recursive: true, force: true });
});

beforeEach(() => {
  process.env.FAKE_CLAUDE_MODE = 'ok';
  process.env.FAKE_CLAUDE_AUTH = 'max';
  process.env.FAKE_GROK_MODE = 'ok';
  fs.rmSync(LOG, { force: true });
  fs.rmSync(path.join(GROK_HOME, 'config.toml'), { force: true });
  m.state.setConnState('claude-code', null);
  m.state.setConnState('grok-build', null);
  m.state.invalidateStatus();
});

describe('classifyClaudeAuth (pure)', () => {
  const c = (a: Parameters<typeof m.claude.classifyClaudeAuth>[0]) => m.claude.classifyClaudeAuth(a);
  it('maps each sign-in kind to an honest label', () => {
    expect(c({ loggedIn: false }).state).toBe('signin');
    expect(c({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', email: 'a@b.c' })).toMatchObject({
      state: 'connected',
      plan: 'Max',
      account: 'a@b.c',
    });
    expect(c({ loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' })).toMatchObject({ state: 'unavailable', action: 'fix-conflict' });
    expect(c({ loggedIn: true, authMethod: 'claude.ai', apiKeySource: 'apiKeyHelper' }).state).toBe('unavailable');
    expect(c({ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }).state).toBe('unavailable');
    expect(c({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }).state).toBe('unavailable');
    expect(c(null).state).toBe('unavailable');
  });
});

describe('Claude plan through Claude Code (simulated `claude`)', () => {
  it('reports Connected for a Claude subscription login and hides API keys from Claude Code', async () => {
    const s = await m.claude.claudeCodeStatus();
    expect(s).toMatchObject({ state: 'connected', account: 'member@example.com', plan: 'Max', toolVersion: '2.1.300', support: 'personal-use' });
    expect(s.conflicts.join(' ')).toMatch(/ANTHROPIC_API_KEY.*hides/);
    const seen = calls();
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) expect(call.visible).toEqual([]);
  });

  it('is "Unavailable" with install steps when Claude Code is not installed (never falls back to another copy)', async () => {
    const saved = process.env.ROUND_TABLE_CLAUDE_PATH;
    process.env.ROUND_TABLE_CLAUDE_PATH = path.join(ROOT, 'missing', 'claude');
    try {
      const s = await m.claude.claudeCodeStatus();
      expect(s).toMatchObject({ state: 'unavailable', action: 'install' });
    } finally {
      process.env.ROUND_TABLE_CLAUDE_PATH = saved;
    }
  });

  it('streams an answer: no tools, no user settings, no session saved, sandbox folder, system prompt from a private file', async () => {
    const p = new m.claude.ClaudeCodePlanProvider();
    let streamed = '';
    const r = await p.streamMessage(req({ reasoningEffort: 'high' }), (d) => (streamed += d));
    expect(r.text).toBe('Hello from Claude.');
    expect(streamed).toBe('Hello from Claude.');
    expect(r.usage).toMatchObject({ inputTokens: 15, outputTokens: 7 });
    expect(r.model).toBe('claude-opus-4-7'); // the model Claude Code reported, shown under the answer

    const run = runs('claude').at(-1)!;
    const flag = (name: string) => run.args[run.args.indexOf(name) + 1];
    expect(run.args[0]).toBe('-p');
    expect(flag('--output-format')).toBe('stream-json');
    expect(flag('--tools')).toBe('');
    expect(flag('--disallowedTools')).toBe('mcp__*'); // and no MCP tools either: no web search, no files
    expect(flag('--setting-sources')).toBe('project');
    expect(flag('--model')).toBe('sonnet');
    expect(flag('--effort')).toBe('high');
    expect(flag('--max-turns')).toBe('1');
    expect(run.args).toContain('--no-session-persistence');
    expect(run.args).toContain('--strict-mcp-config');
    expect(run.args.join(' ')).not.toContain('SYSTEM: you are Claude');
    expect(run.system).toBe(req().system);
    expect(run.prompt).toBe('Question for the table');
    expect(run.visible).toEqual([]);
    const sandbox = fs.realpathSync(path.join(os.tmpdir(), `round-table-sandbox-${process.getuid!()}`, 'claude'));
    expect(fs.realpathSync(run.cwd)).toBe(sandbox);
    // Outside the project, so no CLAUDE.md / AGENTS.md from Round Table's own folder can reach Claude.
    expect(sandbox.startsWith(fs.realpathSync(process.cwd()))).toBe(false);
    for (let dir = sandbox; dir !== path.dirname(dir); dir = path.dirname(dir)) {
      expect(fs.existsSync(path.join(dir, 'CLAUDE.md'))).toBe(false);
    }
    expect(fs.readdirSync(path.join(DATA_DIR, 'tmp'))).toEqual([]); // system prompt file cleaned up
  });

  it('not signed in: "Sign-in required" and nothing is run', async () => {
    process.env.FAKE_CLAUDE_AUTH = 'loggedout';
    expect((await m.claude.claudeCodeStatus()).state).toBe('signin');
    m.state.invalidateStatus();
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
    expect(runs('claude')).toHaveLength(0);
  });

  it('Claude Code set up with an API key: "Unavailable" with the conflict named, and nothing is run', async () => {
    process.env.FAKE_CLAUDE_AUTH = 'apikey';
    const s = await m.claude.claudeCodeStatus();
    expect(s.state).toBe('unavailable');
    expect(s.conflicts[0]).toMatch(/paid API key/);
    m.state.invalidateStatus();
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(runs('claude')).toHaveLength(0);
  });

  it('stops Claude Code at once if it starts with an API key anyway, and stays off until "Check again"', async () => {
    process.env.FAKE_CLAUDE_MODE = 'init-apikey';
    const started = Date.now();
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'conflict' });
    expect(Date.now() - started).toBeLessThan(4000);
    await sleep(300);
    expect(alive(runs('claude').at(-1)!.pid!)).toBe(false);

    const s = await m.claude.claudeCodeStatus();
    expect(s).toMatchObject({ state: 'unavailable', action: 'fix-conflict' });
    process.env.FAKE_CLAUDE_MODE = 'ok';
    m.state.invalidateStatus();
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(runs('claude')).toHaveLength(1);

    await m.index.runConnectionAction('claude-code', 'check');
    expect((await m.claude.claudeCodeStatus()).state).toBe('connected');
  });

  it('stops the request when the plan is used up and paid extra usage would start (overage)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'overage';
    const err = await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined).catch((e) => e);
    expect(err).toMatchObject({ kind: 'limit', code: 'overage_blocked' });
    expect(err.message).toMatch(/paid extra usage.*stopped it at once/);
    expect(err.resetsAt).toBeTruthy();
    await sleep(300);
    expect(alive(runs('claude').at(-1)!.pid!)).toBe(false);

    const s = await m.claude.claudeCodeStatus();
    expect(s.state).toBe('limit');
    expect(s.limitResetsAt).toBe(err.resetsAt);
    // While the limit stands, nothing is started at all — even after a restart (state is on disk).
    m.state.invalidateStatus();
    process.env.FAKE_CLAUDE_MODE = 'ok';
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect(runs('claude')).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'connections', 'state.json'), 'utf8'))['claude-code'].limit.resetsAt).toBe(err.resetsAt);
  });

  it('warns when paid extra usage is switched on in the Claude account', async () => {
    process.env.FAKE_CLAUDE_OVERAGE = 'allowed';
    try {
      await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined);
      const s = await m.claude.claudeCodeStatus();
      expect(s.state).toBe('connected');
      expect(s.conflicts).toContain(m.claude.EXTRA_USAGE_WARNING);
      // Once Claude reports extra usage is off, the warning goes away.
      process.env.FAKE_CLAUDE_OVERAGE = 'rejected';
      m.state.invalidateStatus();
      await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined);
      expect((await m.claude.claudeCodeStatus()).conflicts).not.toContain(m.claude.EXTRA_USAGE_WARNING);
    } finally {
      delete process.env.FAKE_CLAUDE_OVERAGE;
    }
  });

  it('pauses Claude when the plan is nearly used up and paid extra usage is on', async () => {
    process.env.FAKE_CLAUDE_OVERAGE = 'allowed';
    process.env.FAKE_CLAUDE_RL_STATUS = 'allowed_warning';
    try {
      const r = await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined);
      expect(r.text).toBe('Hello from Claude.'); // this answer was still within the plan
      const s = await m.claude.claudeCodeStatus();
      expect(s.state).toBe('limit');
      expect(s.detail).toMatch(/Paused to avoid extra charges/);
      m.state.invalidateStatus();
      await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
      expect(runs('claude')).toHaveLength(1);
      // With extra usage turned off, "Check again" lets Claude answer up to the plan's own limit.
      process.env.FAKE_CLAUDE_OVERAGE = 'rejected';
      await m.index.runConnectionAction('claude-code', 'check');
      await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined);
      expect((await m.claude.claudeCodeStatus()).state).toBe('connected');
    } finally {
      delete process.env.FAKE_CLAUDE_OVERAGE;
      delete process.env.FAKE_CLAUDE_RL_STATUS;
    }
  });

  it('usage limit reached (rejected): "Limit reached" with the reset time', async () => {
    process.env.FAKE_CLAUDE_MODE = 'limit';
    const err = await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined).catch((e) => e);
    expect(err.kind).toBe('limit');
    expect(Date.parse(err.resetsAt)).toBeGreaterThan(Date.now());
    const s = await m.claude.claudeCodeStatus();
    expect(s.state).toBe('limit');
    expect(s.detail).toMatch(/resets around/);
  });

  it('expired sign-in reported mid-run becomes "Sign-in required"', async () => {
    process.env.FAKE_CLAUDE_MODE = 'auth';
    await expect(new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
  });

  it('cancelling stops the Claude Code process and removes the prompt file', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const ctrl = new AbortController();
    const done = new m.claude.ClaudeCodePlanProvider().streamMessage(req({ signal: ctrl.signal }), () => ctrl.abort()).catch((e) => e);
    const err = await done;
    expect(err.name).toBe('AbortError');
    await sleep(300);
    expect(alive(runs('claude').at(-1)!.pid!)).toBe(false);
    expect(promptFiles()).toEqual([]);
    expect(fakeClaudeRuns()).toEqual([]);
    expect(m.state.getConnState('claude-code').limit).toBeUndefined();
  });

  it('an already-cancelled request starts no process and writes no prompt file (runClaude directly)', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const err = await m.claude.runClaude(path.join(BIN, 'claude'), req({ signal: ctrl.signal }), () => undefined).catch((e) => e);
    expect(err.name).toBe('AbortError'); // not "Cannot access 'timer' before initialization"
    expect(err.message).not.toMatch(/before initialization/);
    await sleep(200);
    expect(runs('claude')).toHaveLength(0);
    expect(promptFiles()).toEqual([]);
    expect(fakeClaudeRuns()).toEqual([]);
  });

  it('Stop pressed while the Claude connection is still being checked starts nothing', async () => {
    m.state.invalidateStatus(); // forces a status check (auth status) before the run
    const ctrl = new AbortController();
    const done = new m.claude.ClaudeCodePlanProvider().streamMessage(req({ signal: ctrl.signal }), () => undefined).catch((e) => e);
    ctrl.abort();
    const err = await done;
    expect(err.name).toBe('AbortError');
    await sleep(200);
    expect(runs('claude')).toHaveLength(0);
    expect(promptFiles()).toEqual([]);
  });

  it('Stop pressed right after Claude Code starts (before any output) stops it and cleans up', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    m.state.storeStatus(await m.claude.claudeCodeStatus()); // skip the status check so the run starts at once
    const ctrl = new AbortController();
    const done = new m.claude.ClaudeCodePlanProvider().streamMessage(req({ signal: ctrl.signal }), () => undefined).catch((e) => e);
    await sleep(5);
    ctrl.abort();
    const err = await done;
    expect(err.name).toBe('AbortError');
    await sleep(500);
    expect(fakeClaudeRuns()).toEqual([]);
    expect(promptFiles()).toEqual([]);
  });

  it('every finished, failed or limited run leaves no prompt file behind', async () => {
    for (const mode of ['ok', 'auth', 'limit', 'crash', 'init-apikey']) {
      process.env.FAKE_CLAUDE_MODE = mode;
      m.state.setConnState('claude-code', null);
      m.state.invalidateStatus();
      await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined).catch(() => undefined);
      expect(promptFiles(), mode).toEqual([]);
    }
    await sleep(300);
    expect(fakeClaudeRuns()).toEqual([]);
  });

  it('a crash is reported with Claude Code’s own message', async () => {
    process.env.FAKE_CLAUDE_MODE = 'crash';
    const err = await new m.claude.ClaudeCodePlanProvider().streamMessage(req(), () => undefined).catch((e) => e);
    expect(err.message).toMatch(/exit 3.*something broke/);
  });

  it('sign-in and sign-out use Claude Code’s own commands (subscription login, never --console)', async () => {
    const r = await m.index.runConnectionAction('claude-code', 'signin');
    expect(r.message).toMatch(/sign-in has started/);
    await sleep(500);
    // Signing out first ends the sign-in that is still waiting (no process is left behind).
    await m.index.runConnectionAction('claude-code', 'signout');
    expect((await m.index.connectionStatuses()).find((c) => c.id === 'claude-code')!.signIn?.phase).toBe('cancelled');
    const auth = calls().filter((c) => c.args[0] === 'auth').map((c) => c.args.join(' '));
    expect(auth).toEqual(expect.arrayContaining(['auth login', 'auth logout']));
    expect(auth.join(' ')).not.toContain('--console');
  });
});

describe('Grok Build — experimental (simulated `grok agent stdio`)', () => {
  it('is off by default: "Unavailable" and Grok Build is never started', async () => {
    const s = await m.grok.grokBuildStatus(false);
    expect(s).toMatchObject({ state: 'unavailable', action: 'enable-experimental', support: 'unverified' });
    expect(calls().filter((c) => c.tool === 'grok')).toHaveLength(0);
  });

  it('when switched on: signs in with the saved Grok login only, declines tool permissions, hides XAI_API_KEY', async () => {
    const s = await m.grok.grokBuildStatus(true);
    expect(s.state).toBe('connected');
    expect(s.detail).toMatch(/Experimental/);
    m.state.invalidateStatus();
    let streamed = '';
    const r = await new m.grok.GrokBuildPlanProvider(() => true).streamMessage(req({ modelId: '' }), (d) => (streamed += d));
    expect(r.text).toBe('Hello from Grok.');
    expect(streamed).toBe('Hello from Grok.');

    const seen = calls().filter((c) => c.tool === 'grok');
    expect(seen.filter((c) => c.event === 'authenticate').every((c) => c.methodId === 'cached_token')).toBe(true);
    expect(seen.find((c) => c.event === 'permission')!.outcome).toEqual({ outcome: 'selected', optionId: 'no' });
    expect(seen.find((c) => c.event === 'fs')!.error).toBe(-32601);
    expect(seen.find((c) => c.event === 'session/new')!.mcpServers).toEqual([]);
    expect(seen.find((c) => c.event === 'prompt')!.text).toMatch(/Answer in text only/);
    for (const c of seen) expect(c.visible).toEqual([]);
  });

  it('not signed in to Grok: "Sign-in required" and no prompt is sent', async () => {
    process.env.FAKE_GROK_MODE = 'nologin';
    expect((await m.grok.grokBuildStatus(true)).state).toBe('signin');
    m.state.invalidateStatus();
    await expect(new m.grok.GrokBuildPlanProvider(() => true).streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
    expect(calls().some((c) => c.event === 'prompt')).toBe(false);
    expect(calls().some((c) => c.methodId === 'xai.api_key')).toBe(false);
  });

  it('expired Grok login: "Sign-in required"', async () => {
    process.env.FAKE_GROK_MODE = 'expired';
    expect((await m.grok.grokBuildStatus(true)).state).toBe('signin');
  });

  it('a Grok usage limit becomes "Limit reached"', async () => {
    process.env.FAKE_GROK_MODE = 'limit';
    await expect(new m.grok.GrokBuildPlanProvider(() => true).streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect((await m.grok.grokBuildStatus(true)).state).toBe('limit');
  });

  it('refuses to start when Grok Build’s config names an API key', async () => {
    fs.writeFileSync(path.join(GROK_HOME, 'config.toml'), '[model]\napi_key = "xai-something"\n');
    const s = await m.grok.grokBuildStatus(true);
    expect(s).toMatchObject({ state: 'unavailable', action: 'fix-conflict' });
    expect(runs('grok')).toHaveLength(0);
    m.state.invalidateStatus();
    await expect(new m.grok.GrokBuildPlanProvider(() => true).streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(runs('grok')).toHaveLength(0);
  });

  it('switching Grok off takes effect at once, even if a "Connected" status is cached', async () => {
    m.state.storeStatus(await m.grok.grokBuildStatus(true));
    fs.rmSync(LOG, { force: true });
    await expect(new m.grok.GrokBuildPlanProvider(() => false).streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(calls().filter((c) => c.tool === 'grok')).toHaveLength(0);
  });

  it('recognises an API key in Grok Build config written in any TOML form', async () => {
    const forms = ['model.api_key = "x"', '"api_key" = "x"', 'model = { api_key = "x" }', '[model]\n  env_key = "MY_KEY"'];
    for (const f of forms) {
      fs.writeFileSync(path.join(GROK_HOME, 'config.toml'), f + '\n');
      expect(m.grok.grokConfigConflicts(), f).toHaveLength(1);
    }
    for (const f of ['# api_key = "x"', 'my_api_key_note = "x"', '[model]\nname = "grok"']) {
      fs.writeFileSync(path.join(GROK_HOME, 'config.toml'), f + '\n');
      expect(m.grok.grokConfigConflicts(), f).toHaveLength(0);
    }
  });

  it('Stop pressed while Grok Build is still starting sends no prompt', async () => {
    const ctrl = new AbortController();
    const done = new m.grok.GrokBuildPlanProvider(() => true).streamMessage(req({ signal: ctrl.signal }), () => undefined).catch((e) => e);
    setTimeout(() => ctrl.abort(), 5);
    const err = await done;
    expect(err.name).toBe('AbortError');
    await sleep(200);
    expect(calls().some((c) => c.event === 'prompt')).toBe(false);
  });

  it('cancelling sends session/cancel and stops Grok Build', async () => {
    process.env.FAKE_GROK_MODE = 'slow';
    const ctrl = new AbortController();
    const err = await new m.grok.GrokBuildPlanProvider(() => true)
      .streamMessage(req({ signal: ctrl.signal }), () => ctrl.abort())
      .catch((e) => e);
    expect(err.name).toBe('AbortError');
    await sleep(200);
    expect(calls().some((c) => c.event === 'cancel')).toBe(true);
  });
});
