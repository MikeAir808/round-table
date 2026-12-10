/**
 * Regression tests for routing/context bugs found in review. Each test names
 * the failure it guards against.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { buildContext } from '../src/lib/orchestration/context';
import { retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { parseMentions, resolveRouting } from '../src/lib/orchestration/mentions';
import { findAnchor, planMessageTurn, PlanError } from '../src/lib/orchestration/plan';
import { AnthropicProvider } from '../src/lib/providers/anthropic';
import { OpenAIProvider } from '../src/lib/providers/responses';
import type { AIProvider } from '../src/lib/providers/types';
import { guardHost, guardMutation } from '../src/lib/server/http';
import type { JobSpec, Message, ProviderId } from '../src/lib/types';
import { FakeProvider, modelMsg, resetSeq, settings, userMsg, type RecordedCall } from './helpers';

const s = settings();
const plan = (text: string, messages: Message[], extra = {}) => planMessageTurn({ text, messages, settings: s, ...extra });

function councilHistory() {
  resetSeq();
  const q = userMsg('Postgres or Mongo?');
  const o = modelMsg('openai', 'Postgres', { mode: 'independent', requestMessageId: q.id });
  const c = modelMsg('claude', 'Postgres, with caveats', { mode: 'independent', requestMessageId: q.id });
  const g = modelMsg('grok', 'Mongo', { mode: 'independent', requestMessageId: q.id });
  return { q, o, c, g, all: [q, o, c, g] as Message[] };
}

describe('seat names in ordinary text are not references', () => {
  beforeEach(resetSeq);

  it('a new convened question mentioning vendors stays independent', () => {
    const h = councilHistory();
    for (const text of ['Is GPT or Anthropic better for coding?', 'I want to grok monads — where do I start?', 'Should I use Claude Code or Cursor?']) {
      const p = plan(text, h.all);
      expect(p.stages[0].map((j) => j.participantId)).toEqual(['openai', 'claude', 'grok']);
      expect(p.stages[0].every((j) => j.mode === 'independent' && j.referencedMessageIds.length === 0)).toBe(true);
    }
  });

  it('"@Table evaluate whether Claude Code is worth buying" is not a critique of Claude', () => {
    const h = councilHistory();
    const p = plan('@Table evaluate whether Claude Code is worth buying', h.all);
    expect(p.stages[0].every((j) => j.mode === 'independent')).toBe(true);
  });

  it('referring phrases still work', () => {
    const h = councilHistory();
    expect(plan('@Grok do you disagree with OpenAI?', h.all).stages[0][0].referencedMessageIds).toEqual([h.o.id]);
    expect(plan('@Grok what Claude said seems off — thoughts?', h.all).stages[0][0].referencedMessageIds).toEqual([h.c.id]);
    expect(plan('@OpenAI critique Grok', h.all).stages[0][0].referencedMessageIds).toEqual([h.g.id]);
  });

  it('a follow-up to named seats does not become the new council anchor', () => {
    const h = councilHistory();
    const f = userMsg('@Claude @Grok what about cost?');
    const p = plan(f.content, h.all);
    expect(p.stages[0].every((j) => j.mode === 'directed')).toBe(true);
    const c2 = modelMsg('claude', 'cost A', { mode: 'directed', requestMessageId: f.id });
    const g2 = modelMsg('grok', 'cost B', { mode: 'directed', requestMessageId: f.id });
    expect(findAnchor([...h.all, f, c2, g2])?.id).toBe(h.q.id);
  });
});

describe('handoffs only on an explicit "ask"', () => {
  beforeEach(resetSeq);

  it('"challenge Grok\'s claim" calls only Claude', () => {
    const h = councilHistory();
    const p = plan("@Claude challenge Grok's claim", h.all);
    expect(p.stages).toHaveLength(1);
    expect(p.stages[0].map((j) => j.participantId)).toEqual(['claude']);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.g.id]);
  });

  it('negated or incidental "ask" is not a handoff', () => {
    for (const text of ["@OpenAI, don't ask Claude, just answer", '@Claude I have a question Grok raised', "@OpenAI ask Claude's opinion"]) {
      const p = plan(text, []);
      expect(p.stages).toHaveLength(1);
      expect(p.stages[0]).toHaveLength(1);
    }
  });

  it('"@OpenAI ask @Claude why…" is a handoff, not two independent answers', () => {
    const p = plan('@OpenAI ask @Claude why he prefers B', []);
    expect(p.stages.map((st) => st.map((j) => [j.participantId, j.mode]))).toEqual([[['openai', 'handoff']], [['claude', 'handoff_reply']]]);
  });

  it('the handoff reply shows this turn’s question, not an older one', () => {
    const q1 = userMsg('@Claude ask Grok why');
    const oldQ = modelMsg('claude', 'OLD-QUESTION from Claude', { mode: 'handoff', requestMessageId: q1.id });
    const q2 = userMsg('@Grok ask Claude about that');
    const newQ = modelMsg('grok', 'NEW-QUESTION from Grok', { mode: 'handoff', requestMessageId: q2.id });
    const p = plan(q2.content, [q1, oldQ]);
    const job: JobSpec = { ...p.stages[1][0], referencedMessageIds: [...p.stages[1][0].referencedMessageIds, newQ.id] };
    expect(job.referencedMessageIds).toContain(oldQ.id); // the addressee's latest message is attached…
    const ctx = buildContext({ job, messages: [q1, oldQ, q2, newQ], requestMessage: q2, selfMessageId: null, settings: s });
    expect(ctx.prompt).toMatch(/## Question from Grok\n<message[^>]*>\nNEW-QUESTION/); // …but the question is this turn's.
  });
});

describe('mention parsing edge cases', () => {
  it('an @ inside a URL is not a mention', () => {
    const p = parseMentions('Summarize https://medium.com/@grok/some-post and x.com/@claude', s);
    expect(p.targets).toEqual([]);
    expect(resolveRouting(p, s).members).toEqual(['openai', 'claude', 'grok']);
  });

  it('unknown @tokens inside text do not block sending', () => {
    const p = planMessageTurn({ text: 'Why does Java need @Override? And CSS @media?', messages: [], settings: s });
    expect(p.stages[0]).toHaveLength(3);
  });

  it('an unknown leading @handle is refused rather than broadcast', () => {
    expect(() => planMessageTurn({ text: '@Gemini what do you think?', messages: [], settings: s })).toThrow(PlanError);
  });

  it("@Chairman's synthesis references the latest Chairman ruling", () => {
    const h = councilHistory();
    const synth = modelMsg('openai', 'SYNTHESIS', { role: 'chairman', mode: 'synthesis' });
    const later = modelMsg('openai', 'member answer later', { role: 'member' });
    const p = plan("@Claude critique @Chairman's synthesis", [...h.all, synth, later]);
    expect(p.stages[0].map((j) => j.participantId)).toEqual(['claude']);
    expect(p.stages[0][0].referencedMessageIds).toEqual([synth.id]);
    expect(plan('@Grok red-team the verdict', [...h.all, synth, later]).stages[0][0].referencedMessageIds).toEqual([synth.id]);
  });

  it('replying to a disabled seat without a mention does not broadcast', () => {
    const s2 = settings();
    s2.participants.find((p) => p.id === 'grok')!.enabled = false;
    const h = councilHistory();
    expect(() => planMessageTurn({ text: 'why?', parentMessageId: h.g.id, messages: h.all, settings: s2 })).toThrow(/disabled/);
  });

  it('a typed red team with nothing referenced targets the new idea, not the old question', () => {
    const h = councilHistory();
    const p = plan('@Grok red-team my new plan: write our own database engine', h.all);
    expect(p.stages[0][0]).toMatchObject({ mode: 'redteam', anchorMessageId: null, redteam: { target: 'idea' } });
    const ctx = buildContext({ job: p.stages[0][0], messages: h.all, requestMessage: null, selfMessageId: null, settings: s });
    expect(ctx.prompt).toContain("the idea or plan stated in the user's request below");
  });
});

describe('execution guards', () => {
  function setup(fail: string[] = []) {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const calls: RecordedCall[] = [];
    const cache = new Map<string, AIProvider>();
    const deps: ExecuteDeps = {
      db,
      settings: s,
      emit: () => {},
      resolveProvider: (p) => {
        if (!cache.has(p.id)) cache.set(p.id, new FakeProvider(p.providerId as ProviderId, p.id, calls, { failTimes: fail.includes(p.id) ? 1 : 0 }));
        return cache.get(p.id)!;
      },
    };
    return { db, convo, calls, deps };
  }

  it('a Chairman after members is told which member failed', async () => {
    const t = setup(['grok']);
    await runTurn(t.deps, t.convo.id, planMessageTurn({ text: '@Table @Chairman decide', messages: [], settings: s }));
    const chair = getMessages(t.db, t.convo.id).find((m) => m.role === 'chairman')!;
    expect(chair.job?.missingParticipantIds).toEqual(['grok']);
    expect(t.calls.at(-1)!.request.messages[0].content).toMatch(/Grok did not produce a usable answer/);
  });

  it('retry refuses a seat that has since been disabled', async () => {
    const t = setup(['grok']);
    await runTurn(t.deps, t.convo.id, planMessageTurn({ text: 'hello table', messages: [], settings: s }));
    const failed = getMessages(t.db, t.convo.id).find((m) => m.participantId === 'grok')!;
    const disabled = settings();
    disabled.participants.find((p) => p.id === 'grok')!.enabled = false;
    await expect(retryMessage({ ...t.deps, settings: disabled }, failed.id)).rejects.toThrow(/disabled/);
  });
});

describe('truncated streams are errors, not finished answers', () => {
  const body = (chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
        c.close();
      },
    });

  it('OpenAI stream without response.completed', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai-key-123456');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body(['data: {"type":"response.output_text.delta","delta":"partial"}\n\n']))));
    await expect(new OpenAIProvider().streamMessage({ modelId: 'gpt-6-sol', system: 's', messages: [{ role: 'user', content: 'x' }] }, () => {})).rejects.toThrow(/ended unexpectedly/);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('Anthropic stream without message_stop', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-key-123456');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"partial"}}\n\n']))),
    );
    await expect(new AnthropicProvider().streamMessage({ modelId: 'claude-opus-5-5', system: 's', messages: [{ role: 'user', content: 'x' }] }, () => {})).rejects.toThrow(/ended unexpectedly/);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('clamps Claude max_tokens to the model limit', () => {
    const b = new AnthropicProvider().buildBody({ modelId: 'claude-haiku-4-5-20251001', system: 's', messages: [], maxOutputTokens: 200000 });
    expect(b.max_tokens).toBe(64000);
  });
});

describe('localhost request guards', () => {
  const req = (host: string, headers: Record<string, string> = {}) => new Request(`http://${host}/api/turn`, { method: 'POST', headers: { host, ...headers } });

  it('allows loopback hosts', () => {
    for (const h of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) expect(guardHost(req(h))).toBeNull();
  });

  it('rejects DNS-rebinding hosts, even on GET', () => {
    expect(guardHost(req('evil.test:3000'))?.status).toBe(403);
  });

  it('rejects cross-origin and non-JSON mutations', () => {
    expect(guardMutation(req('localhost:3000', { 'content-type': 'application/json', origin: 'http://evil.test' }))?.status).toBe(403);
    expect(guardMutation(req('localhost:3000', { 'content-type': 'text/plain' }))?.status).toBe(415);
    expect(guardMutation(req('localhost:3000', { 'content-type': 'application/json', origin: 'http://localhost:3000' }))).toBeNull();
  });
});
