import { describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../src/lib/db';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import type { AIProvider } from '../src/lib/providers/types';
import type { ProviderId, TurnEvent } from '../src/lib/types';
import { FakeProvider, settings, type RecordedCall } from './helpers';

const s = settings();

function setup(behaviour: Record<string, { failTimes?: number; delayMs?: number; reply?: string }> = {}) {
  const db: DB = openDatabase(':memory:');
  const convo = createConversation(db);
  const calls: RecordedCall[] = [];
  const events: TurnEvent[] = [];
  const providers = new Map<string, AIProvider>();
  const deps: ExecuteDeps = {
    db,
    settings: s,
    emit: (e) => events.push(e),
    persistIntervalMs: 0,
    resolveProvider: (p) => {
      if (!providers.has(p.id)) providers.set(p.id, new FakeProvider(p.providerId as ProviderId, p.id, calls, behaviour[p.id] ?? {}));
      return providers.get(p.id)!;
    },
  };
  const send = async (text: string, extra: { parentMessageId?: string } = {}) => {
    const plan = planMessageTurn({ text, messages: getMessages(db, convo.id), settings: s, ...extra });
    await runTurn(deps, convo.id, plan);
  };
  return { db, convo, calls, events, deps, send, messages: () => getMessages(db, convo.id) };
}

describe('runTurn', () => {
  let t: ReturnType<typeof setup>;

  it('convening calls each provider exactly once, concurrently', async () => {
    t = setup({ openai: { delayMs: 60 }, claude: { delayMs: 5 }, grok: { delayMs: 30 } });
    const started = Date.now();
    await t.send('What architecture should I use?');
    expect(Date.now() - started).toBeLessThan(150); // concurrent, not 95ms+ sequential chains
    expect(t.calls.map((c) => c.seat).sort()).toEqual(['claude', 'grok', 'openai']);
    expect(t.calls.find((c) => c.seat === 'claude')!.providerId).toBe('anthropic');
    expect(t.calls.find((c) => c.seat === 'grok')!.providerId).toBe('xai');
    const models = t.messages().filter((m) => m.authorType === 'model');
    expect(models.every((m) => m.status === 'finished' && m.mode === 'independent')).toBe(true);
    expect(new Set(models.map((m) => m.roundId)).size).toBe(1);
    // Claude (fastest) finished while others were still streaming.
    const doneOrder = t.events.filter((e) => e.type === 'message' && e.message.status === 'finished' && e.message.authorType === 'model').map((e) => (e as any).message.participantId);
    expect(doneOrder[0]).toBe('claude');
  });

  it('@mention calls only the addressed providers — no background calls', async () => {
    t = setup();
    await t.send('@Claude @Grok weigh in');
    expect(t.calls.map((c) => c.seat).sort()).toEqual(['claude', 'grok']);
    await t.send('@Claude explain further');
    expect(t.calls.map((c) => c.seat)).toEqual(expect.arrayContaining(['claude']));
    expect(t.calls).toHaveLength(3);
  });

  it('isolates a failed provider and keeps the other answers', async () => {
    t = setup({ grok: { failTimes: 1 } });
    await t.send('Question for everyone');
    const byseat = Object.fromEntries(t.messages().filter((m) => m.authorType === 'model').map((m) => [m.participantId, m]));
    expect(byseat.openai.status).toBe('finished');
    expect(byseat.claude.status).toBe('finished');
    expect(byseat.grok.status).toBe('error');
    expect(byseat.grok.error).toMatch(/boom from grok/);
    // Secrets are scrubbed from persisted errors.
    expect(byseat.grok.error).not.toContain('SECRETSECRET');
  });

  it('retry re-runs only the failed seat with the same job', async () => {
    t = setup({ grok: { failTimes: 1 } });
    await t.send('Question for everyone');
    const failed = t.messages().find((m) => m.participantId === 'grok')!;
    const before = t.calls.length;
    await retryMessage(t.deps, failed.id);
    expect(t.calls.length).toBe(before + 1);
    expect(t.calls.at(-1)!.seat).toBe('grok');
    const after = t.messages().find((m) => m.id === failed.id)!;
    expect(after.status).toBe('finished');
    expect(after.content).toBe('answer from grok');
    expect(after.job).toEqual(failed.job);
    // Retrying an independent answer still must not leak sibling answers.
    expect(t.calls.at(-1)!.request.messages[0].content).not.toContain('answer from openai');
  });

  it('critique receives the referenced answer automatically (no copy/paste)', async () => {
    t = setup({ claude: { reply: 'CLAUDE-SAYS-SQLITE' } });
    await t.send('@Claude which database?');
    await t.send("@OpenAI critique Claude's last answer");
    const call = t.calls.at(-1)!;
    expect(call.seat).toBe('openai');
    expect(call.request.messages[0].content).toContain('## Material under review');
    expect(call.request.messages[0].content).toContain('CLAUDE-SAYS-SQLITE');
    const critique = t.messages().at(-1)!;
    expect(critique.mode).toBe('critique');
    expect(critique.contextMessageIds.length).toBeGreaterThan(0);
  });

  it('debate continues when one participant fails, and the failure can be retried', async () => {
    t = setup();
    await t.send('Initial question');
    // Claude fails once during the debate round only.
    const failing = new FakeProvider('anthropic', 'claude', t.calls, { failTimes: 1 });
    const deps: ExecuteDeps = { ...t.deps, resolveProvider: (p) => (p.id === 'claude' ? failing : t.deps.resolveProvider(p)) };
    await runTurn(deps, t.convo.id, planAction({ kind: 'debate' }, t.messages(), s));
    const debate = t.messages().filter((m) => m.mode === 'debate');
    expect(debate.map((m) => [m.participantId, m.status])).toEqual([
      ['openai', 'finished'],
      ['claude', 'error'],
      ['grok', 'finished'],
    ]);
    // Synthesis can proceed with what is available: 3 initial answers + 2 debate answers.
    const synth = planAction({ kind: 'synthesize' }, t.messages(), s);
    expect(synth.stages[0][0].referencedMessageIds).toHaveLength(5);
    await retryMessage(deps, debate[1].id);
    expect(t.messages().find((m) => m.id === debate[1].id)!.status).toBe('finished');
  });

  it('chairman after members sees their fresh outputs', async () => {
    t = setup({ openai: { reply: 'OA-FRESH' }, claude: { reply: 'CL-FRESH' }, grok: { reply: 'GR-FRESH' } });
    await t.send('@Table @Chairman decide this');
    const chairCall = t.calls.at(-1)!;
    expect(chairCall.seat).toBe('openai');
    expect(chairCall.request.messages[0].content).toContain('CL-FRESH');
    expect(chairCall.request.messages[0].content).toContain('GR-FRESH');
    const chair = t.messages().at(-1)!;
    expect(chair.role).toBe('chairman');
    expect(t.calls).toHaveLength(4);
  });

  it('handoff runs exactly two model calls, then stops', async () => {
    t = setup({ openai: { reply: 'Claude, why do you think B?' } });
    await t.send('@Claude pick A or B');
    await t.send('@OpenAI ask Claude why he believes that');
    const last = t.calls.slice(-2);
    expect(last.map((c) => c.seat)).toEqual(['openai', 'claude']);
    expect(last[1].request.messages[0].content).toContain('Claude, why do you think B?');
    expect(t.calls).toHaveLength(3);
  });

  it('records usage; plan seats have no dollar estimate (included in the plan)', async () => {
    t = setup();
    await t.send('@Claude hi');
    const m = t.messages().at(-1)!;
    expect(m.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
    expect(m.billing).toBe('plan');
    expect(m.costUsd).toBeNull();
    expect(m.latencyMs).not.toBeNull();
  });

  it('records usage and estimated cost for an explicit paid-API seat', async () => {
    t = setup();
    t.deps.settings = settings();
    t.deps.settings.participants.find((p) => p.id === 'claude')!.billing = 'api';
    const plan = planMessageTurn({ text: '@Claude hi', messages: [], settings: t.deps.settings });
    await runTurn(t.deps, t.convo.id, plan);
    const m = t.messages().at(-1)!;
    expect(m.billing).toBe('api');
    // FakeProvider reports id "anthropic" and the seat's API model is claude-opus-5-5 → $4/$20 per MTok.
    expect(m.costUsd).toBeCloseTo((100 * 4 + 50 * 20) / 1e6, 10);
  });

  it('auto-titles the conversation from the first message', async () => {
    t = setup();
    await t.send('@Table What is the best architecture for a local-first notes app with sync?');
    const titleEvent = t.events.find((e) => e.type === 'conversation');
    expect(titleEvent && titleEvent.type === 'conversation' && titleEvent.conversation.title).toBe('What is the best architecture for a local-first…');
  });
});
