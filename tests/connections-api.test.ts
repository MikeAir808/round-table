/**
 * Connection and settings endpoints called directly. No real provider is
 * contacted: first in mock mode, then as a fresh install where nothing is
 * connected yet (tool paths point at missing files, the ChatGPT endpoints at a
 * closed local port).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConnectionStatus, CouncilSettings, SettingsResponse } from '../src/lib/types';
import { settings as defaultSettings } from './helpers';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-conn-api-'));
const HOST = 'localhost:3000';

type Routes = {
  settings: typeof import('../src/app/api/settings/route');
  connections: typeof import('../src/app/api/connections/route');
  action: typeof import('../src/app/api/connections/[id]/[action]/route');
  turn: typeof import('../src/app/api/turn/route');
};
let routes: Routes;

beforeAll(async () => {
  process.env.ROUND_TABLE_DATA_DIR = DATA_DIR;
  process.env.ROUND_TABLE_MOCK = '1';
  process.env.ROUND_TABLE_CLAUDE_PATH = path.join(DATA_DIR, 'missing-claude');
  process.env.ROUND_TABLE_GROK_PATH = path.join(DATA_DIR, 'missing-grok');
  process.env.ROUND_TABLE_CHATGPT_AUTH_BASE = 'http://127.0.0.1:9';
  process.env.ROUND_TABLE_CHATGPT_API_BASE = 'http://127.0.0.1:9/v1';
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY']) delete process.env[k];
  routes = {
    settings: await import('../src/app/api/settings/route'),
    connections: await import('../src/app/api/connections/route'),
    action: await import('../src/app/api/connections/[id]/[action]/route'),
    turn: await import('../src/app/api/turn/route'),
  };
});

afterAll(() => {
  for (const k of ['ROUND_TABLE_MOCK', 'ROUND_TABLE_CLAUDE_PATH', 'ROUND_TABLE_GROK_PATH', 'ROUND_TABLE_CHATGPT_AUTH_BASE', 'ROUND_TABLE_CHATGPT_API_BASE']) delete process.env[k];
  vi.restoreAllMocks();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const get = (url: string) => new Request(`http://${HOST}${url}`, { headers: { host: HOST } });
const send = (method: string, url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://${HOST}${url}`, { method, headers: { host: HOST, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const action = (id: string, act: string, headers: Record<string, string> = {}) =>
  routes.action.POST(send('POST', `/api/connections/${id}/${act}`, {}, headers), { params: Promise.resolve({ id, action: act }) });

describe('mock mode', () => {
  it('settings include simulated connections, all Connected, with no account used', async () => {
    const r = (await (await routes.settings.GET(get('/api/settings'))).json()) as SettingsResponse;
    expect(r.connections.map((c) => [c.id, c.state])).toEqual([
      ['chatgpt', 'connected'],
      ['claude-code', 'connected'],
      ['grok-build', 'connected'],
    ]);
    expect(r.connections[0].detail).toMatch(/Mock mode/);
  });

  it('connection actions do nothing in mock mode', async () => {
    const r = await (await action('chatgpt', 'signin')).json();
    expect(r.message).toMatch(/Mock mode/);
    expect(r.url).toBeUndefined();
  });

  it('a full turn still works in mock mode', async () => {
    const res = await routes.turn.POST(send('POST', '/api/turn', { type: 'message', text: 'Hello table' }));
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    const finished = lines.filter((e) => e.type === 'message' && e.message.status === 'finished' && e.message.authorType === 'model');
    expect(finished.length).toBe(3);
    expect(finished.every((e) => e.message.billing === 'mock')).toBe(true);
  });
});

describe('validation and safety of the endpoints', () => {
  it('rejects unknown connections and actions', async () => {
    expect((await action('gemini', 'signin')).status).toBe(404);
    expect((await action('chatgpt', 'steal')).status).toBe(404);
  });

  it('rejects connection actions from another website', async () => {
    expect((await action('claude-code', 'signout', { origin: 'https://evil.example' })).status).toBe(403);
    const formPost = new Request(`http://${HOST}/api/connections/claude-code/signout`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded' }, body: 'x=1' });
    expect((await routes.action.POST(formPost, { params: Promise.resolve({ id: 'claude-code', action: 'signout' }) })).status).toBe(415);
    // A "simple" cross-site content type that merely mentions JSON, and a browser-flagged cross-site request.
    const sneaky = new Request(`http://${HOST}/api/connections/claude-code/signout`, { method: 'POST', headers: { host: HOST, 'content-type': 'text/plain; x=application/json' }, body: '{}' });
    expect((await routes.action.POST(sneaky, { params: Promise.resolve({ id: 'claude-code', action: 'signout' }) })).status).toBe(415);
    expect((await action('claude-code', 'signout', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await action('chatgpt', 'ack', { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
  });

  it('accepts billing choices and the experimental Grok switch; rejects bad values', async () => {
    const s: CouncilSettings = defaultSettings({ experimental: { grokBuild: true } });
    s.participants.find((p) => p.id === 'claude')!.planModel = 'sonnet';
    const ok = await routes.settings.PUT(send('PUT', '/api/settings', s));
    expect(ok.status).toBe(200);
    const saved = ((await ok.json()) as SettingsResponse).settings;
    expect(saved.experimental?.grokBuild).toBe(true);
    expect(saved.participants.find((p) => p.id === 'claude')!.planModel).toBe('sonnet');

    const bad = structuredClone(s) as unknown as { participants: Record<string, unknown>[] };
    bad.participants[0].billing = 'free';
    expect((await routes.settings.PUT(send('PUT', '/api/settings', bad))).status).toBe(400);
    const badModel = structuredClone(s);
    badModel.participants[0].planModel = 'gpt; rm -rf /';
    expect((await routes.settings.PUT(send('PUT', '/api/settings', badModel))).status).toBe(400);
    await routes.settings.PUT(send('PUT', '/api/settings', defaultSettings()));
  });
});

describe('fresh install, nothing connected (not mock mode)', () => {
  it('reports honest statuses and makes no outside requests', async () => {
    delete process.env.ROUND_TABLE_MOCK;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = (await (await routes.connections.GET(get('/api/connections?refresh=1'))).json()) as { connections: ConnectionStatus[] };
    const by = Object.fromEntries(r.connections.map((c) => [c.id, c]));
    expect(by.chatgpt).toMatchObject({ state: 'signin', action: 'signin', support: 'documented' });
    expect(by['claude-code']).toMatchObject({ state: 'unavailable', action: 'install', support: 'personal-use' });
    expect(by['grok-build']).toMatchObject({ state: 'unavailable', action: 'enable-experimental', support: 'unverified' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a turn is refused before anything is created or sent, explaining what to connect', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockClear();
    const res = await routes.turn.POST(send('POST', '/api/turn', { type: 'message', text: 'Anyone there?' }));
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error).toMatch(/not asked|connect|Sign-in required|Unavailable/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
