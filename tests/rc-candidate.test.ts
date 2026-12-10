/**
 * 1.5.0 release candidate: the guarantees the test copy is handed out with.
 *   1. `npm run rc` starts normal mode (never simulated) with its own fresh
 *      data folder and port, and without API keys from the environment;
 *      the simulated demo stays a separate launcher, folder and port.
 *   2. No request gives a model tools: no web search, browsing or files.
 *      The ask form says so.
 *   3. Gemini and DeepSeek are not connected anywhere: no seat, provider,
 *      logo or screen mentions them, and @Gemini is refused.
 * No server is started and nothing is sent.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JavaScript launcher module, checked here as it is shipped
import { DEMO, envFilesIn, INSTALLED, RC_DATA_FOLDER, RC_PORT, rcEnvironment, rcPort } from '../scripts/rc-env.mjs';
import { NO_LIVE_ACCESS } from '../src/lib/client/scope';
import { ChatGPTPlanProvider } from '../src/lib/connections/chatgpt';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/lib/council/defaults';
import { planMessageTurn, PlanError } from '../src/lib/orchestration/plan';
import { AnthropicProvider } from '../src/lib/providers/anthropic';
import { PROVIDER_CATALOG } from '../src/lib/providers/catalog';
import { OpenAIProvider, XAIProvider } from '../src/lib/providers/responses';
import type { GenerateRequest } from '../src/lib/providers/types';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const filesUnder = (dir: string): string[] =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('1. the test copy runs real connections, apart from the installed app and the demo', () => {
  const current = {
    PATH: '/usr/bin',
    HOME: '/Users/me',
    ROUND_TABLE_MOCK: '1',
    ROUND_TABLE_MOCK_LONG: '1',
    ROUND_TABLE_MOCK_UNAVAILABLE: 'grok',
    ROUND_TABLE_DATA_DIR: '/Users/me/round-table-1.4.3/data',
    ROUND_TABLE_DB_PATH: '/Users/me/round-table-1.4.3/data/round-table.db',
    ROUND_TABLE_CHATGPT_AUTH_BASE: 'http://127.0.0.1:9',
    ROUND_TABLE_CHATGPT_API_BASE: 'http://127.0.0.1:9/v1',
    ROUND_TABLE_OPENAI_BASE_URL: 'http://example.test',
    ROUND_TABLE_ALLOWED_HOSTS: 'my-mac.local',
    ROUND_TABLE_CLAUDE_PATH: '/opt/claude/bin/claude',
    ROUND_TABLE_GROK_PATH: '/opt/grok/bin/grok',
    OPENAI_API_KEY: 'sk-never-used',
    ANTHROPIC_API_KEY: 'sk-ant-never-used',
    XAI_API_KEY: 'xai-never-used',
    OPENAI_ORG_ID: 'org-x',
  };

  it('normal mode, its own fresh data folder, no API keys; only the locations of your own claude and grok programs are kept', () => {
    const { env, dataDir, removed } = rcEnvironment(current, '/Users/me/round-table-1.5.0-rc.1');
    expect(dataDir).toBe(path.join('/Users/me/round-table-1.5.0-rc.1', 'test-data'));
    expect(env.ROUND_TABLE_DATA_DIR).toBe(dataDir);
    expect(env.NODE_ENV).toBe('production');
    for (const k of ['ROUND_TABLE_MOCK', 'ROUND_TABLE_MOCK_LONG', 'ROUND_TABLE_MOCK_UNAVAILABLE', 'ROUND_TABLE_DB_PATH', 'ROUND_TABLE_CHATGPT_AUTH_BASE', 'ROUND_TABLE_CHATGPT_API_BASE', 'ROUND_TABLE_OPENAI_BASE_URL', 'ROUND_TABLE_ALLOWED_HOSTS', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY', 'OPENAI_ORG_ID']) {
      expect(env, k).not.toHaveProperty(k);
    }
    expect(env).toMatchObject({ PATH: '/usr/bin', HOME: '/Users/me', ROUND_TABLE_CLAUDE_PATH: '/opt/claude/bin/claude', ROUND_TABLE_GROK_PATH: '/opt/grok/bin/grok' });
    // The launcher reports names only, never values.
    expect(removed).toContain('OPENAI_API_KEY');
    expect(removed.join(' ')).not.toMatch(/sk-|xai-never/);
    // The original environment is left as it was.
    expect(current.ROUND_TABLE_MOCK).toBe('1');
  });

  it('its own port and folder, never those of the installed app or the simulated demo', () => {
    expect(RC_PORT).toBe(3200);
    expect(new Set([RC_PORT, INSTALLED.port, DEMO.port]).size).toBe(3);
    expect(new Set([RC_DATA_FOLDER, INSTALLED.dataFolder, DEMO.dataFolder]).size).toBe(3);
    expect(rcPort([])).toBe(3200);
    expect(rcPort(['--port', '3300'])).toBe(3300);
    expect(rcPort(['--port', 'nope'])).toBe(3200);
    const launcher = read('scripts/rc.mjs');
    expect(launcher).toMatch(/port === INSTALLED\.port \|\| port === DEMO\.port/); // refuses 3000 and 3100
    expect(read('.gitignore')).toMatch(/^test-data\/$/m);
  });

  it('refuses to start with a .env file in the folder, which Next.js would load after the environment was cleaned', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-rc-env-'));
    try {
      fs.writeFileSync(path.join(dir, '.env.example'), 'OPENAI_API_KEY=\n');
      expect(envFilesIn(dir)).toEqual([]); // the shipped example is not loaded by Next.js
      for (const f of ['.env.local', '.env', '.env.production']) fs.writeFileSync(path.join(dir, f), 'ROUND_TABLE_MOCK=1\n');
      expect(envFilesIn(dir)).toEqual(['.env', '.env.local', '.env.production']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(envFilesIn(ROOT)).toEqual([]); // nothing of the kind ships
    expect(read('scripts/rc.mjs')).toMatch(/const envFiles = envFilesIn\(ROOT\);\n  if \(envFiles\.length\) \{/);
  });

  it('the demo stays simulated, in .demo-data on port 3100, and the test copy is a separate command', () => {
    const demo = read('scripts/demo.mjs');
    expect(demo).toMatch(/ROUND_TABLE_MOCK: '1'/);
    expect(demo).toMatch(/'\.demo-data'/);
    expect(demo).toMatch(/\|\| 3100;/);
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts.rc).toBe('node scripts/rc.mjs');
    expect(pkg.scripts.demo).toBe('node scripts/demo.mjs');
    expect(pkg.scripts.start).toBe('next start -H 127.0.0.1'); // unchanged for a later installation
    expect(read('scripts/rc.mjs')).not.toMatch(/ROUND_TABLE_MOCK/);
  });
});

describe('2. no live web search: no request gives a model tools', () => {
  const req: GenerateRequest = { modelId: 'm', system: 'S', messages: [{ role: 'user', content: 'What is the latest price?' }], reasoningEffort: 'high', temperature: 0.5, maxOutputTokens: 500 };
  const TOOLISH = /tool|web_search|search|browse|file_search|computer|mcp|plugin/i;

  for (const [name, make] of [
    ['ChatGPT plan', () => new ChatGPTPlanProvider()],
    ['OpenAI API', () => new OpenAIProvider()],
    ['xAI API', () => new XAIProvider()],
    ['Anthropic API', () => new AnthropicProvider()],
  ] as const) {
    it(`${name}: the request has no tools field of any kind`, () => {
      const body = make().buildBody(req);
      for (const key of Object.keys(body)) expect(key, `${name} sends "${key}"`).not.toMatch(TOOLISH);
      expect(JSON.stringify(body)).not.toMatch(/web_search|"tools"|tool_choice/);
    });
  }

  it('Claude plan: Claude Code is started with no tools and no MCP servers (checked by running it in connection-cli.test.ts); the source keeps those switches', () => {
    const src = read('src/lib/connections/claude-code.ts');
    expect(src).toMatch(/'--tools', '',/);
    expect(src).toMatch(/'--disallowedTools', 'mcp__\*'/);
    expect(src).toMatch(/'--strict-mcp-config'/);
    expect(src).toMatch(/'--max-turns', '1'/);
  });

  it('Grok (experimental, off by default): every tool permission request is declined', () => {
    expect(normalizeSettings(DEFAULT_SETTINGS).experimental?.grokBuild).toBe(false);
    expect(read('src/lib/connections/grok-build.ts')).toMatch(/Decline every tool permission/);
  });

  it('the ask form says so, in both its new-conversation and same-conversation forms', () => {
    expect(NO_LIVE_ACCESS).toMatch(/^No live web search/);
    expect(NO_LIVE_ACCESS).toMatch(/web, links or live charts/);
    const form = read('src/components/b/AskForm.tsx');
    expect(form).toMatch(/<span className="b-nolive">\{NO_LIVE_ACCESS\}<\/span>/);
  });
});

describe('3. Gemini and DeepSeek are not connected anywhere', () => {
  it('no seat, provider or model for them', () => {
    expect(normalizeSettings(DEFAULT_SETTINGS).participants.map((p) => p.id)).toEqual(['openai', 'claude', 'grok']);
    expect(Object.keys(PROVIDER_CATALOG).sort()).toEqual(['anthropic', 'openai', 'xai']);
    expect(JSON.stringify(PROVIDER_CATALOG)).not.toMatch(/gemini|deepseek/i);
  });

  it('no screen, logo or placeholder mentions them', () => {
    const shipped = [...filesUnder('src/components'), ...filesUnder('src/app'), ...filesUnder('src/hooks'), ...filesUnder('src/lib/client'), ...filesUnder('public')];
    expect(shipped.length).toBeGreaterThan(20);
    for (const f of shipped) {
      expect(f, f).not.toMatch(/gemini|deepseek/i);
      if (/\.(tsx?|css|svg|json|html)$/.test(f)) expect(read(f), f).not.toMatch(/gemini|deepseek/i);
    }
  });

  it('@Gemini or @DeepSeek is refused, never sent anywhere', () => {
    const s = normalizeSettings(DEFAULT_SETTINGS);
    for (const handle of ['@Gemini', '@DeepSeek']) {
      expect(() => planMessageTurn({ text: `${handle} what do you think?`, messages: [], settings: s })).toThrow(PlanError);
    }
  });
});
