/**
 * Preview.2 (audit items 2 and 3): what the interface says is sent must match
 * what is sent, including its limits. Runs the real planner, executor and
 * buildContext() with recording fake providers (no model is called), and
 * leaves the context policy exactly as it is:
 *   - answers attached to a request are cut at REFERENCE_CHARS (30,000);
 *   - the Chairman reads from the question onward, newest first, within
 *     CHAIRMAN_BUDGET_CHARS (200,000), so older messages can be left out;
 *   - the Chairman's context is not limited to the 40 explicit references;
 *   - a follow-up to one model is part of the recent messages a later
 *     ordinary question receives.
 */
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { sentView } from '../src/lib/client/sentRecord';
import { TOOL_SCOPE } from '../src/lib/client/scope';
import { buildContext, CHAIRMAN_BUDGET_CHARS, NEARBY_CHARS, REFERENCE_CHARS } from '../src/lib/orchestration/context';
import { runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { MAX_CHAIRMAN_MATERIAL, planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import type { AIProvider } from '../src/lib/providers/types';
import type { CouncilAction, Message, ProviderId } from '../src/lib/types';
import { FakeProvider, settings, type RecordedCall } from './helpers';

const s = settings({ chairmanId: 'openai' });

function table(replies: Record<string, string> = {}) {
  const db = openDatabase(':memory:');
  const convo = createConversation(db);
  const calls: RecordedCall[] = [];
  const providers = new Map<string, AIProvider>();
  const behaviour: Record<string, { reply?: string }> = Object.fromEntries(Object.entries(replies).map(([k, v]) => [k, { reply: v }]));
  const deps: ExecuteDeps = {
    db,
    settings: s,
    emit: () => undefined,
    persistIntervalMs: 0,
    resolveProvider: (p) => {
      if (!providers.has(p.id)) providers.set(p.id, new FakeProvider(p.providerId as ProviderId, p.id, calls, (behaviour[p.id] ??= {})));
      return providers.get(p.id)!;
    },
  };
  const messages = () => getMessages(db, convo.id);
  return {
    calls,
    behaviour,
    messages,
    ask: (text: string, parentMessageId: string | null = null) =>
      runTurn(deps, convo.id, planMessageTurn({ text, parentMessageId, messages: messages(), settings: s })),
    act: (action: CouncilAction) => runTurn(deps, convo.id, planAction(action, messages(), s)),
  };
}

/** A long answer: words, then a sentinel at the very end. */
const long = (chars: number, tag: string) => `${`${tag} `.repeat(Math.ceil(chars / (tag.length + 1))).slice(0, chars - 12)}END-${tag.slice(0, 7)}`.padEnd(chars, '.');
const lastPrompt = (t: ReturnType<typeof table>, seat: string) => t.calls.filter((c) => c.seat === seat).at(-1)!.request.messages.map((m) => m.content).join('\n');
const byMode = (all: Message[], mode: Message['mode']) => all.find((m) => m.mode === mode)!;
/** The send-time record of an answer, as Details reads it. */
const recordOf = (m: Message) => {
  expect(m.contextReport, 'a record was kept').not.toBeNull();
  return m.contextReport!;
};

describe('a long answer is cut, and Details says so', () => {
  it('a 31,000-character answer reaches the Chairman cut to 30,000; the report shows exactly that', async () => {
    const t = table({ claude: long(31_000, 'CLAUDELONG') });
    await t.ask('Q1: what is the plan?');
    await t.act({ kind: 'synthesize' });
    const all = t.messages();
    const claude = all.find((m) => m.participantId === 'claude' && m.mode === 'independent')!;
    const synthesis = byMode(all, 'synthesis');

    // What was sent: included (by id), but not every character.
    expect(synthesis.contextMessageIds).toContain(claude.id);
    const prompt = lastPrompt(t, 'openai');
    expect(prompt).not.toContain('END-CLAUDEL');
    expect(prompt).toMatch(/…\[truncated 1000 characters\]/);

    // Details: worked out from the real buildContext(), and it matches what was stored.
    const report = recordOf(synthesis);
    expect(report.items.find((i) => i.id === claude.id)).toMatchObject({ id: claude.id, sent: REFERENCE_CHARS, total: 31_000 });
    const others = report.items.filter((i) => i.id !== claude.id);
    expect(others.every((i) => i.sent === i.total)).toBe(true);

    // The explanations state the limit instead of "in full".
    for (const key of ['synthesize', 'consensus', 'verdict', 'debate', 'critique', 'redteam-answer', 'chairman-review', 'follow-up', 'ask-chairman'] as const) {
      const text = Object.values(TOOL_SCOPE[key]).join(' ');
      expect(text, key).toContain(REFERENCE_CHARS.toLocaleString('en-US'));
      expect(text, key).not.toMatch(/in full/);
    }
  });

  it('recent messages are cut at about 3,000 characters, and the report says so', async () => {
    const t = table({ grok: long(5_000, 'GROKMEDIUM') });
    await t.ask('Q1: what is the plan?');
    const grok = t.messages().find((m) => m.participantId === 'grok')!;
    await t.ask('@Claude a new thought, unrelated'); // directed: grok's answer is only among the recent messages
    const reply = t.messages().filter((m) => m.participantId === 'claude').at(-1)!;
    const report = recordOf(reply);
    expect(report.items.find((i) => i.id === grok.id)).toMatchObject({ id: grok.id, sent: NEARBY_CHARS, total: 5_000 });
  });
});

describe("over the Chairman's character budget, older messages are left out", () => {
  it('four 60,000-character answers: the oldest original answer is left out, the question is kept, and Details lists it', async () => {
    const t = table({ openai: long(60_000, 'OPENAIOLD'), claude: long(60_000, 'CLAUDEMID'), grok: long(60_000, 'GROKMIDDLE') });
    await t.ask('Q1: what is the plan?');
    const q1 = t.messages()[0];
    const openai = t.messages().find((m) => m.participantId === 'openai' && m.mode === 'independent')!;
    t.behaviour.claude.reply = long(60_000, 'CLAUDENEW');
    await t.ask('Follow-up: and the risks?', t.messages().find((m) => m.participantId === 'claude')!.id);
    await t.act({ kind: 'synthesize' });
    const all = t.messages();
    const synthesis = byMode(all, 'synthesis');

    expect(synthesis.contextMessageIds).toContain(q1.id); // the question is always kept
    expect(synthesis.contextMessageIds).not.toContain(openai.id); // the oldest answer is left out
    expect(synthesis.referencedMessageIds).toContain(openai.id); // ... although the planner referenced it
    expect(lastPrompt(t, 'openai')).not.toContain('OPENAIOLD');

    const report = recordOf(synthesis);
    expect(report.omitted).toEqual([openai.id]);
    const sentTotal = report.items.reduce((n, i) => n + i.total, 0);
    expect(sentTotal).toBeLessThanOrEqual(CHAIRMAN_BUDGET_CHARS);
    expect(TOOL_SCOPE.synthesize.note).toMatch(/oldest messages after the question are left out; the question itself is always kept/);
    expect(TOOL_SCOPE.synthesize.note).toContain(CHAIRMAN_BUDGET_CHARS.toLocaleString('en-US'));
  });
});

describe('the Chairman is not limited to 40 answers', () => {
  it('45 short follow-ups: the planner references the latest 40, the Chairman is sent all 48 answers, and no text claims a 40 limit', async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    const claude = t.messages().find((m) => m.participantId === 'claude')!;
    for (let i = 0; i < 45; i++) await t.ask(`Follow-up ${i}: one more detail?`, claude.id);
    await t.act({ kind: 'synthesize' });
    const all = t.messages();
    const synthesis = byMode(all, 'synthesis');
    const modelAnswers = synthesis.contextMessageIds.map((id) => all.find((m) => m.id === id)!).filter((m) => m.authorType === 'model');
    expect(synthesis.referencedMessageIds).toHaveLength(MAX_CHAIRMAN_MATERIAL);
    expect(modelAnswers).toHaveLength(48);
    expect(recordOf(synthesis).omitted).toEqual([]);
    expect(recordOf(synthesis).items.filter((i) => all.find((m) => m.id === i.id)!.authorType === 'model')).toHaveLength(48);
    for (const scope of Object.values(TOOL_SCOPE)) expect(Object.values(scope).join(' ')).not.toMatch(/\b40\b/);
  });
});

describe('follow-ups: who is asked now, and who can see them later', () => {
  it("a Claude-only follow-up is later sent to ChatGPT with an ordinary question, as the corrected wording says", async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    const claude = t.messages().find((m) => m.participantId === 'claude')!;
    await t.ask('FOLLOWUP-FOR-CLAUDE: and the budget?', claude.id);
    const followUp = t.messages().find((m) => m.content.startsWith('FOLLOWUP-FOR-CLAUDE'))!;
    const reply = t.messages().find((m) => m.requestMessageId === followUp.id)!;
    expect(reply.participantId).toBe('claude'); // only Claude was asked
    await t.ask('@ChatGPT an ordinary new question');
    const chatgpt = t.messages().filter((m) => m.participantId === 'openai').at(-1)!;
    expect(chatgpt.contextMessageIds).toEqual(expect.arrayContaining([followUp.id, reply.id]));
    expect(lastPrompt(t, 'openai')).toContain('FOLLOWUP-FOR-CLAUDE');

    const wording = [TOOL_SCOPE['follow-up'].uses, TOOL_SCOPE['follow-up'].note].join(' ');
    expect(wording).not.toMatch(/don't see|do not see|unless you later run a tool/);
    expect(wording).toMatch(/later questions and tools can include them/);
    expect(TOOL_SCOPE.ask.followUps).toMatch(/including ones sent to a single model/);
  });

  it('a follow-up that @mentions another model is planned to that model, and the box names it', async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    const claude = t.messages().find((m) => m.participantId === 'claude')!;
    const plan = planMessageTurn({ text: '@Grok thoughts on this?', parentMessageId: claude.id, messages: t.messages(), settings: s });
    expect(plan.stages[0].map((j) => j.participantId)).toEqual(['grok']);
  });
});

describe('Details never guesses', () => {
  it('an answer without a record (older versions) is "not recorded"; a message gone since is reported as gone', async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    await t.act({ kind: 'synthesize' });
    const all = t.messages();
    const synthesis = byMode(all, 'synthesis');
    const byId = new Map(all.map((m) => [m.id, m]));
    expect(sentView({ ...synthesis, contextReport: null }, byId)).toEqual({ recorded: false, ids: synthesis.contextMessageIds });
    const grok = all.find((m) => m.participantId === 'grok' && m.mode === 'independent')!;
    const withoutGrok = new Map(all.filter((m) => m.id !== grok.id).map((m) => [m.id, m]));
    const view = sentView(synthesis, withoutGrok);
    expect(view.recorded && view.rows.find((r) => r.id === grok.id)?.state).toBe('gone');
    // And building the context is unchanged by the reporting: same prompt with or without reading the report.
    const request = all.find((m) => m.id === synthesis.requestMessageId)!;
    const before = all.filter((m) => m.seq < synthesis.seq);
    const a = buildContext({ job: synthesis.job!, messages: before, requestMessage: request, selfMessageId: synthesis.id, settings: s });
    const b = buildContext({ job: synthesis.job!, messages: before, requestMessage: request, selfMessageId: synthesis.id, settings: s });
    expect(a.prompt).toBe(b.prompt);
    expect(a.includedMessageIds).toEqual(synthesis.contextMessageIds);
  });
});
