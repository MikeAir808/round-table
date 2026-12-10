/**
 * Stabilization pass: settings/API-key endpoints called directly (bypassing the
 * UI), and deleting a conversation while a provider request is still running.
 *
 * Route handlers are imported after the data directory and mock mode are set,
 * so these tests use a throwaway SQLite file and never call a real provider.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/lib/db';
import { createConversation, getConversation, getMessages } from '../src/lib/db/repo';
import { runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { planMessageTurn } from '../src/lib/orchestration/plan';
import { finishRun, registerRun, stopRunsAndWait } from '../src/lib/orchestration/runs';
import { BaseProvider, type GenerateRequest, type GenerateResult } from '../src/lib/providers/types';
import type { CouncilSettings, ProviderId, SettingsResponse, TurnEvent } from '../src/lib/types';
import { settings as defaultSettings } from './helpers';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'round-table-test-'));
const HOST = 'localhost:3000';

type Routes = {
  settings: typeof import('../src/app/api/settings/route');
  keys: typeof import('../src/app/api/settings/keys/route');
  turn: typeof import('../src/app/api/turn/route');
  convo: typeof import('../src/app/api/conversations/[id]/route');
};
let routes: Routes;

beforeAll(async () => {
  process.env.ROUND_TABLE_DATA_DIR = DATA_DIR;
  process.env.ROUND_TABLE_MOCK = '1';
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY']) delete process.env[k];
  routes = {
    settings: await import('../src/app/api/settings/route'),
    keys: await import('../src/app/api/settings/keys/route'),
    turn: await import('../src/app/api/turn/route'),
    convo: await import('../src/app/api/conversations/[id]/route'),
  };
});

afterAll(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const json = (method: string, url: string, body: unknown) =>
  new Request(`http://${HOST}${url}`, { method, headers: { host: HOST, 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function getSettingsViaApi(): Promise<SettingsResponse> {
  return (await routes.settings.GET(new Request(`http://${HOST}/api/settings`, { headers: { host: HOST } }))).json();
}

async function putSettings(s: CouncilSettings): Promise<Response> {
  return routes.settings.PUT(json('PUT', '/api/settings', s));
}

// ---------------------------------------------------------------------------
// Settings validation via the API
// ---------------------------------------------------------------------------

describe('PUT /api/settings rejects invalid councils (direct API calls)', () => {
  it('rejects a disabled Chairman and leaves stored settings unchanged', async () => {
    const before = (await getSettingsViaApi()).settings;
    const s = defaultSettings({ chairmanId: 'openai' });
    s.participants.find((p) => p.id === 'openai')!.enabled = false;
    const res = await putSettings(s);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Chairman \(OpenAI\) is disabled/);
    expect((await getSettingsViaApi()).settings).toEqual(before);
  });

  it('rejects a council with every member disabled', async () => {
    const s = defaultSettings();
    for (const p of s.participants) p.enabled = false;
    const res = await putSettings(s);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/At least one council member must be enabled/);
  });

  it('rejects a Chairman that is not a member', async () => {
    const res = await putSettings({ ...defaultSettings(), chairmanId: 'gemini' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/must be a council member/);
  });

  it('rejects a retired model id and a reserved handle', async () => {
    const retired = defaultSettings();
    retired.participants.find((p) => p.id === 'claude')!.modelId = 'claude-3-opus-20240229';
    expect((await putSettings(retired)).status).toBe(400);
    const reserved = defaultSettings();
    reserved.participants.find((p) => p.id === 'grok')!.handles = ['all'];
    expect((await putSettings(reserved)).status).toBe(400);
  });

  it('accepts a valid change, including a custom model id', async () => {
    const s = defaultSettings({ chairmanId: 'claude' });
    s.participants.find((p) => p.id === 'grok')!.enabled = false;
    s.participants.find((p) => p.id === 'openai')!.modelId = 'gpt-6-sol-2026-09-01';
    const res = await putSettings(s);
    expect(res.status).toBe(200);
    const saved = ((await res.json()) as SettingsResponse).settings;
    expect(saved.chairmanId).toBe('claude');
    expect(saved.participants.find((p) => p.id === 'openai')!.modelId).toBe('gpt-6-sol-2026-09-01');
    expect(saved.participants.find((p) => p.id === 'grok')!.enabled).toBe(false);
    await putSettings(defaultSettings()); // restore for later tests
  });
});

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

describe('PUT /api/settings/keys', () => {
  const KEY = 'sk-ant-test-0123456789abcdefWXYZ';

  it('stores the key server-side and returns only a hint', async () => {
    const res = await routes.keys.PUT(json('PUT', '/api/settings/keys', { providerId: 'anthropic', key: KEY }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(KEY);
    const body = JSON.parse(text) as SettingsResponse;
    expect(body.providers.find((p) => p.id === 'anthropic')!.key).toMatchObject({ configured: true, source: 'local', hint: '…WXYZ' });
    const file = path.join(DATA_DIR, 'secrets.json');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).anthropic).toBe(KEY);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('saving a key does not touch council settings', async () => {
    const s = defaultSettings({ chairmanId: 'grok' });
    await putSettings(s);
    const res = await routes.keys.PUT(json('PUT', '/api/settings/keys', { providerId: 'openai', key: 'sk-test-openai-9999' }));
    expect(((await res.json()) as SettingsResponse).settings.chairmanId).toBe('grok');
    await putSettings(defaultSettings());
  });

  it('rejects malformed keys without storing them', async () => {
    const res = await routes.keys.PUT(json('PUT', '/api/settings/keys', { providerId: 'xai', key: 'xai-abc def' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/spaces/);
    expect(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'secrets.json'), 'utf8')).xai).toBeUndefined();
  });

  it('reports a storage failure as an error that does not echo the key', async () => {
    const blocker = path.join(DATA_DIR, 'not-a-dir');
    fs.writeFileSync(blocker, 'x');
    process.env.ROUND_TABLE_DATA_DIR = path.join(blocker, 'sub'); // mkdir fails: parent is a file
    try {
      const res = await routes.keys.PUT(json('PUT', '/api/settings/keys', { providerId: 'xai', key: 'xai-secret-value-777' }));
      expect(res.status).toBe(500);
      const text = await res.text();
      expect(text).toMatch(/could not be stored/);
      expect(text).not.toContain('xai-secret-value-777');
    } finally {
      process.env.ROUND_TABLE_DATA_DIR = DATA_DIR;
    }
  });
});

// ---------------------------------------------------------------------------
// Deleting a conversation during an active request
// ---------------------------------------------------------------------------

/** A provider that streams slowly and may ignore abort (worst case: a late completion). */
class SlowProvider extends BaseProvider {
  readonly name = 'Slow';
  readonly availableModels = [];
  readonly capabilities = { streaming: true, systemPrompt: true, temperature: false, reasoningEfforts: null, usageReporting: true, tools: false, imageInput: false };
  calls: string[] = [];
  aborted: string[] = [];
  constructor(
    readonly id: ProviderId,
    private readonly opts: { honourAbort: boolean; ms: number },
  ) {
    super();
  }
  isConfigured() {
    return true;
  }
  async streamMessage(req: GenerateRequest, onDelta: (t: string) => void): Promise<GenerateResult> {
    const who = /You are ([^,]+),/.exec(req.system)?.[1] ?? '?';
    this.calls.push(who);
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, this.opts.ms / 10));
      if (req.signal?.aborted) {
        this.aborted.push(who);
        if (this.opts.honourAbort) throw new DOMException('Aborted', 'AbortError');
      }
      onDelta(`chunk${i} `);
    }
    return { text: 'late answer', usage: { inputTokens: 1, outputTokens: 1 }, finishReason: 'stop' };
  }
}

function wellFormed(events: TurnEvent[]) {
  for (const e of events) {
    expect(typeof e.type).toBe('string');
    if (e.type === 'message') expect(e.message?.id).toEqual(expect.any(String));
    if (e.type === 'conversation') expect(e.conversation?.id).toEqual(expect.any(String));
  }
}

describe('deleting a conversation during an active request', () => {
  it('a provider that ignores abort and completes late writes nothing and starts no further stage', async () => {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const s = defaultSettings();
    const provider = new SlowProvider('mock', { honourAbort: false, ms: 120 });
    const events: TurnEvent[] = [];
    const deps: ExecuteDeps = { db, settings: s, emit: (e) => events.push(e), resolveProvider: () => provider, persistIntervalMs: 0 };

    const turn = runTurn(deps, convo.id, planMessageTurn({ text: '@Table @Chairman decide', messages: [], settings: s }));
    await new Promise((r) => setTimeout(r, 50)); // members are mid-stream
    expect(getMessages(db, convo.id).filter((m) => m.authorType === 'model')).toHaveLength(3);
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(convo.id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(convo.id);

    await expect(turn).resolves.toBeDefined(); // no rejection, no null assertion
    expect(provider.calls).toHaveLength(3); // the Chairman stage never started
    expect(provider.aborted.length).toBeGreaterThan(0); // each job aborted its own call once its row vanished
    expect(getConversation(db, convo.id)).toBeNull();
    expect(getMessages(db, convo.id)).toEqual([]);
    wellFormed(events);
    const lastFinished = events.filter((e) => e.type === 'message' && e.message.status === 'finished' && e.message.authorType === 'model');
    expect(lastFinished).toEqual([]);
  });

  it('stopping tracked runs before deletion aborts providers and lets the turn settle', async () => {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const s = defaultSettings();
    const provider = new SlowProvider('mock', { honourAbort: true, ms: 2000 });
    const run = registerRun(convo.id);
    const events: TurnEvent[] = [];
    const turn = runTurn(
      { db, settings: s, emit: (e) => events.push(e), resolveProvider: () => provider, signal: run.signal },
      convo.id,
      planMessageTurn({ text: 'convene', messages: [], settings: s }),
    ).finally(() => finishRun(convo.id, run));

    await new Promise((r) => setTimeout(r, 250));
    const settled = await stopRunsAndWait(convo.id, 3000);
    expect(settled).toBe(true);
    await turn;
    expect(provider.aborted.sort()).toEqual(['Claude', 'Grok', 'OpenAI']);
    expect(getMessages(db, convo.id).filter((m) => m.authorType === 'model').every((m) => m.status === 'cancelled')).toBe(true);
    wellFormed(events);
  });

  it('API: DELETE while /api/turn is streaming (mock mode) stops the run, deletes everything, and the stream ends cleanly', async () => {
    const res = await routes.turn.POST(json('POST', '/api/turn', { type: 'message', text: 'What should we build next?' }));
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const events: TurnEvent[] = [];
    const readSome = async (until: (e: TurnEvent[]) => boolean) => {
      while (!until(events)) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.trim()) events.push(JSON.parse(line)); // every line must be valid JSON
        }
      }
    };

    // Wait until all three members are running.
    await readSome((ev) => ev.filter((e) => e.type === 'message' && e.message.authorType === 'model').length >= 3);
    const convoId = (events.find((e) => e.type === 'conversation') as Extract<TurnEvent, { type: 'conversation' }>).conversation.id;

    const del = await routes.convo.DELETE(new Request(`http://${HOST}/api/conversations/${convoId}`, { method: 'DELETE', headers: { host: HOST } }), {
      params: Promise.resolve({ id: convoId }),
    });
    expect(del.status).toBe(200);
    expect(await del.json()).toMatchObject({ ok: true, stoppedRuns: 1, runsSettled: true });

    await readSome(() => false); // drain to the end
    expect(events.at(-1)).toEqual({ type: 'end' });
    wellFormed(events);
    expect(events.some((e) => e.type === 'notice' && e.level === 'error')).toBe(false);

    const get = await routes.convo.GET(new Request(`http://${HOST}/api/conversations/${convoId}`, { headers: { host: HOST } }), {
      params: Promise.resolve({ id: convoId }),
    });
    expect(get.status).toBe(404);
    const { getDb } = await import('../src/lib/db');
    expect(getMessages(getDb(), convoId)).toEqual([]);
  });

  it('API: deleting an idle or unknown conversation', async () => {
    const del = (id: string) =>
      routes.convo.DELETE(new Request(`http://${HOST}/api/conversations/${id}`, { method: 'DELETE', headers: { host: HOST } }), { params: Promise.resolve({ id }) });
    expect((await del('does-not-exist')).status).toBe(404);
    const { getDb } = await import('../src/lib/db');
    const c = createConversation(getDb());
    expect(await (await del(c.id)).json()).toMatchObject({ ok: true, stoppedRuns: 0 });
  });
});
