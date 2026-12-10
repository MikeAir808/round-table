/**
 * Stabilization pass: Anthropic model catalog / retired-id migration, and
 * Responses API refusal events.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reconcileSettings } from '../src/lib/council/defaults';
import { validateSettings } from '../src/lib/council/validate';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages, getSettings, saveSettings, takeSettingsNotices } from '../src/lib/db/repo';
import { runTurn } from '../src/lib/orchestration/execute';
import { planMessageTurn } from '../src/lib/orchestration/plan';
import { PROVIDER_CATALOG, RETIRED_MODELS, retiredReplacement } from '../src/lib/providers/catalog';
import { OpenAIProvider, XAIProvider } from '../src/lib/providers/responses';
import { settings } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// Anthropic catalog
// ---------------------------------------------------------------------------

describe('Anthropic model catalog', () => {
  it('lists the current public API ids with list prices (verified 2026-09-30 against the Claude models overview)', () => {
    const models = Object.fromEntries(PROVIDER_CATALOG.anthropic.models.map((m) => [m.id, m.pricing]));
    expect(models).toEqual({
      'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
      'claude-fable-5-1': { inputPerMTok: 10, outputPerMTok: 50 },
      'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
      'claude-haiku-4-5-20251001': { inputPerMTok: 1, outputPerMTok: 5 },
    });
    expect(settings().participants.find((p) => p.id === 'claude')!.modelId).toBe('claude-opus-5-5');
  });

  it('never marks a current catalog model as retired, and every replacement is a current model', () => {
    for (const [provider, map] of Object.entries(RETIRED_MODELS)) {
      const current = new Set(PROVIDER_CATALOG[provider as 'anthropic'].models.map((m) => m.id));
      for (const [old, replacement] of Object.entries(map!)) {
        expect(current.has(old)).toBe(false);
        expect(current.has(replacement)).toBe(true);
      }
    }
  });

  it('migrates a saved retired id, keeps custom ids untouched', () => {
    const s = settings();
    s.participants.find((p) => p.id === 'claude')!.modelId = 'claude-3-opus-20240229';
    s.participants.find((p) => p.id === 'claude')!.params.reasoningEffort = 'high';
    s.participants.find((p) => p.id === 'grok')!.modelId = 'grok-4.7-custom-preview';
    const { settings: fixed, changes } = reconcileSettings(s);
    const claude = fixed.participants.find((p) => p.id === 'claude')!;
    expect(claude.modelId).toBe('claude-opus-5-5');
    expect(claude.params.reasoningEffort).toBeUndefined();
    expect(fixed.participants.find((p) => p.id === 'grok')!.modelId).toBe('grok-4.7-custom-preview');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/claude-3-opus-20240229.*retired.*claude-opus-5-5/);
  });

  it('keeps an unknown (custom) Anthropic id as-is', () => {
    const s = settings();
    s.participants.find((p) => p.id === 'claude')!.modelId = 'claude-opus-5-5-20260915';
    expect(reconcileSettings(s).changes).toEqual([]);
    expect(validateSettings(s)).toBeNull();
  });

  it('persists the migration once and reports it once', () => {
    const db = openDatabase(':memory:');
    const s = settings();
    s.participants.find((p) => p.id === 'claude')!.modelId = 'claude-sonnet-4-20250514';
    // Simulate settings saved by an older version (bypassing validation).
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('council', ?, 'x')").run(JSON.stringify(s));
    expect(getSettings(db).participants.find((p) => p.id === 'claude')!.modelId).toBe('claude-sonnet-5-5');
    expect(getSettings(db).participants.find((p) => p.id === 'claude')!.modelId).toBe('claude-sonnet-5-5');
    const notices = takeSettingsNotices(db);
    expect(notices).toHaveLength(1);
    expect(takeSettingsNotices(db)).toEqual([]);
    const raw = db.prepare("SELECT value FROM settings WHERE key = 'council'").get() as { value: string };
    expect(JSON.parse(raw.value).participants.find((p: { id: string }) => p.id === 'claude').modelId).toBe('claude-sonnet-5-5');
  });

  it('refuses to save a retired id', () => {
    const s = settings();
    s.participants.find((p) => p.id === 'claude')!.modelId = 'claude-3-5-sonnet-20241022';
    expect(validateSettings(s)).toMatch(/retired.*claude-sonnet-5-5/);
    expect(retiredReplacement('anthropic', 'claude-opus-5-5')).toBeNull();
  });

  it('repairs stored settings with a disabled Chairman on load', () => {
    const db = openDatabase(':memory:');
    const s = settings({ chairmanId: 'openai' });
    s.participants.find((p) => p.id === 'openai')!.enabled = false;
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('council', ?, 'x')").run(JSON.stringify(s));
    expect(getSettings(db).chairmanId).toBe('claude');
    expect(takeSettingsNotices(db)[0]).toMatch(/Chairman \(OpenAI\) was disabled.*Claude is now Chairman/);
    saveSettings(db, getSettings(db));
    expect(takeSettingsNotices(db)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Refusals (OpenAI / xAI Responses streaming)
// ---------------------------------------------------------------------------

function sse(events: (Record<string, unknown> | string)[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const e of events) {
        const data = typeof e === 'string' ? e : JSON.stringify(e);
        const type = typeof e === 'string' ? '' : `event: ${String(e.type)}\n`;
        c.enqueue(enc.encode(`${type}data: ${data}\n\n`));
      }
      c.close();
    },
  });
}

function stream(events: (Record<string, unknown> | string)[], provider: 'openai' | 'xai' = 'openai') {
  vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai-key-123456');
  vi.stubEnv('XAI_API_KEY', 'xai-test-key-abcdef123');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(sse(events))));
  const deltas: string[] = [];
  const p = provider === 'openai' ? new OpenAIProvider() : new XAIProvider();
  const run = p.streamMessage({ modelId: provider === 'openai' ? 'gpt-6-sol' : 'grok-4.7', system: 's', messages: [{ role: 'user', content: 'x' }] }, (d) =>
    deltas.push(d),
  );
  return { run, deltas };
}

const completed = { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 4 } } };
const REFUSAL = "I'm sorry, but I can't help with that.";

describe('Responses API refusals', () => {
  it('refusal-only stream (deltas + done + completed) is a completed answer', async () => {
    const { run, deltas } = stream([
      { type: 'response.refusal.delta', delta: "I'm sorry, " },
      { type: 'response.refusal.delta', delta: "but I can't help with that." },
      { type: 'response.refusal.done', refusal: REFUSAL },
      completed,
    ]);
    const res = await run;
    expect(res.text).toBe(REFUSAL);
    expect(res.finishReason).toBe('refusal');
    expect(res.usage).toMatchObject({ inputTokens: 10, outputTokens: 4 });
    expect(deltas.join('')).toBe(REFUSAL); // streamed to the UI, no duplication from .done
  });

  it('refusal delivered only via response.refusal.done', async () => {
    const { run, deltas } = stream([{ type: 'response.refusal.done', refusal: REFUSAL }, completed], 'xai');
    const res = await run;
    expect(res.text).toBe(REFUSAL);
    expect(deltas.join('')).toBe(REFUSAL);
  });

  it('refusal.done completes a partial set of deltas', async () => {
    const { run, deltas } = stream([{ type: 'response.refusal.delta', delta: "I'm sorry" }, { type: 'response.refusal.done', refusal: REFUSAL }, completed]);
    expect((await run).text).toBe(REFUSAL);
    expect(deltas.join('')).toBe(REFUSAL);
  });

  it('mixed answer text and refusal keeps both, in order', async () => {
    const { run, deltas } = stream([
      { type: 'response.output_text.delta', delta: 'Here is the general part.' },
      { type: 'response.refusal.delta', delta: REFUSAL },
      { type: 'response.refusal.done', refusal: REFUSAL },
      completed,
    ]);
    const res = await run;
    expect(res.text).toBe(`Here is the general part.\n\n${REFUSAL}`);
    expect(res.finishReason).toBe('stop');
    expect(deltas.join('')).toBe(res.text);
  });

  it('a complete refusal without response.completed is still kept (usage unknown)', async () => {
    const { run } = stream([{ type: 'response.refusal.delta', delta: REFUSAL }, { type: 'response.refusal.done', refusal: REFUSAL }]);
    const res = await run;
    expect(res.text).toBe(REFUSAL);
    expect(res.finishReason).toBe('refusal');
    expect(res.usage).toBeNull();
  });

  it('a refusal cut off before .done and with no terminal event is an error', async () => {
    const { run } = stream([{ type: 'response.refusal.delta', delta: "I'm sorry" }]);
    await expect(run).rejects.toThrow(/ended unexpectedly/);
  });

  it('text that continues after a refusal still needs a terminal event', async () => {
    const { run } = stream([{ type: 'response.refusal.done', refusal: REFUSAL }, { type: 'response.output_text.delta', delta: 'more' }]);
    await expect(run).rejects.toThrow(/ended unexpectedly/);
  });

  it('response.failed after a refusal is an error', async () => {
    const { run } = stream([{ type: 'response.refusal.delta', delta: REFUSAL }, { type: 'response.failed', response: { error: { message: 'boom' } } }]);
    await expect(run).rejects.toThrow(/boom/);
  });

  it('end to end: a refusal is stored as a finished response, not "empty response"', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai-key-123456');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([{ type: 'response.refusal.done', refusal: REFUSAL }, completed]))));
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const s = settings();
    const provider = new OpenAIProvider();
    await runTurn({ db, settings: s, emit: () => {}, resolveProvider: () => provider }, convo.id, planMessageTurn({ text: '@OpenAI hi', messages: [], settings: s }));
    const answer = getMessages(db, convo.id).find((m) => m.authorType === 'model')!;
    expect(answer.status).toBe('finished');
    expect(answer.content).toBe(REFUSAL);
    expect(answer.error).toBeNull();
  });
});
