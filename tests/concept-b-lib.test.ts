/**
 * Concept B's client logic: how a conversation is arranged into questions,
 * the "Who should answer?" picker, billing wording and paid-API warnings,
 * which notes are shown, and the "what each tool uses" explanations — the
 * last checked against what buildContext() really sends, through the real
 * executor with a recording fake provider. No model is called.
 */
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { paidSummary, paidWarning, seatBilling } from '../src/lib/client/billing';
import { labelSettings, relabel, seatLabel } from '../src/lib/client/labels';
import { keepNotice, skippedUnavailableSeat } from '../src/lib/client/notices';
import { pickEveryone, pickerView, pickSelected, selectionForPlan, toggleChairman, toggleModel } from '../src/lib/client/picker';
import { groupQuestions, isQuestion, questionOf } from '../src/lib/client/questions';
import { describeMaterial, TOOL_SCOPE, toolMaterial } from '../src/lib/client/scope';
import { CHAIRMAN_BUDGET_CHARS, NEARBY_CHARS, NEARBY_WINDOW, REFERENCE_CHARS } from '../src/lib/orchestration/context';
import { runTurn, retryMessage, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import { previewRecipients, type RecipientSelection } from '../src/lib/orchestration/recipients';
import type { AIProvider } from '../src/lib/providers/types';
import type { CouncilAction, CouncilSettings, ProviderId } from '../src/lib/types';
import { FakeProvider, settings, type RecordedCall } from './helpers';

/** A real executor with a recording fake provider per seat. */
function table(s: CouncilSettings = settings({ chairmanId: 'openai' }), behaviour: Record<string, { failTimes?: number }> = {}) {
  const db = openDatabase(':memory:');
  const convo = createConversation(db);
  const calls: RecordedCall[] = [];
  const providers = new Map<string, AIProvider>();
  const deps: ExecuteDeps = {
    db,
    settings: s,
    emit: () => undefined,
    persistIntervalMs: 0,
    resolveProvider: (p) => {
      if (!providers.has(p.id)) providers.set(p.id, new FakeProvider(p.providerId as ProviderId, p.id, calls, behaviour[p.id] ?? {}));
      return providers.get(p.id)!;
    },
  };
  const messages = () => getMessages(db, convo.id);
  return {
    calls,
    messages,
    ask: (text: string, opts: { parentMessageId?: string; newRound?: boolean } = {}) =>
      runTurn(deps, convo.id, planMessageTurn({ text, messages: messages(), settings: s, parentMessageId: opts.parentMessageId ?? null, newRound: opts.newRound })),
    act: (action: CouncilAction) => runTurn(deps, convo.id, planAction(action, messages(), s)),
    retry: (id: string) => retryMessage(deps, id),
  };
}

const s = settings({ chairmanId: 'openai' });
const answerOf = (t: ReturnType<typeof table>, seat: string, text: string) =>
  t.messages().find((m) => m.participantId === seat && m.authorType === 'model' && t.messages().find((u) => u.id === m.requestMessageId)?.content.includes(text))!;

describe('a conversation as questions', () => {
  it('questions, answers, follow-ups and results, each under the question they belong to', async () => {
    const t = table();
    await t.ask('@Table @Chairman Q1: SQLite or Postgres?');
    await t.ask('Follow-up A: and backups?', { parentMessageId: answerOf(t, 'claude', 'Q1').id });
    await t.ask('@Claude Q2: and the hosting?'); // one model: not a round
    // After Q2: a follow-up on a Q1 answer, a whole-discussion tool (on the Q1 round) and a critique of the Q2 answer.
    await t.ask('Follow-up B: and restores?', { parentMessageId: answerOf(t, 'grok', 'Q1').id });
    await t.act({ kind: 'synthesize' });
    await t.act({ kind: 'critique', messageId: answerOf(t, 'claude', 'Q2').id, participantIds: ['grok'] });

    const qs = groupQuestions(t.messages());
    expect(qs.map((q) => [q.number, q.question.content, q.isRound])).toEqual([
      [1, '@Table @Chairman Q1: SQLite or Postgres?', true],
      [2, '@Claude Q2: and the hosting?', false],
    ]);
    const [q1, q2] = qs;
    expect(q1.answers.map((a) => [a.participantId, a.mode])).toEqual([
      ['openai', 'independent'],
      ['claude', 'independent'],
      ['grok', 'independent'],
    ]);
    expect(q1.followUps.map((x) => x.request.content)).toEqual(['Follow-up A: and backups?', 'Follow-up B: and restores?']);
    expect(q1.followUps[0].responses.map((r) => r.participantId)).toEqual(['claude']);
    // The Chairman summary asked with the question, then the Synthesis (on the Q1 round).
    expect(q1.results.map((x) => x.request.content)).toEqual(['@Table @Chairman Q1: SQLite or Postgres?', 'Synthesis']);
    expect(q2.answers.map((a) => a.participantId)).toEqual(['claude']);
    expect(q2.results.map((x) => x.request.content)).toEqual(["Critique Claude's response"]);
    expect(q2.followUps).toEqual([]);
    expect(qs.every((q) => !q.running)).toBe(true);

    const critique = q2.results[0].responses[0];
    expect(questionOf(qs, critique.id)?.number).toBe(2);
    expect(questionOf(qs, q1.followUps[1].responses[0].id)?.number).toBe(1);
    expect(t.messages().filter(isQuestion)).toHaveLength(2);
  });

  it('a failed answer stays listed (so it can be retried) and Retry replaces it in place', async () => {
    const t = table(s, { grok: { failTimes: 1 } });
    await t.ask('Q: which logger?');
    let q = groupQuestions(t.messages())[0];
    const grok = q.answers.find((a) => a.participantId === 'grok')!;
    expect(grok.status).toBe('error');
    await t.retry(grok.id);
    q = groupQuestions(t.messages())[0];
    expect(q.answers.map((a) => [a.participantId, a.status])).toEqual([
      ['openai', 'finished'],
      ['claude', 'finished'],
      ['grok', 'finished'],
    ]);
  });
});

describe('"Who should answer?"', () => {
  const preview = (text: string, sel: RecipientSelection | null) => previewRecipients({ text, selection: selectionForPlan(sel), messages: [], settings: s });
  const callable = ['openai', 'claude', 'grok'];

  it('no pick shows the planner default (everyone) or the typed @mentions', () => {
    expect(pickerView(preview('Q', null), null)).toEqual({ mode: 'everyone', shown: { everyone: true, members: [], chairman: false } });
    expect(pickerView(preview('@Claude Q', null), null)).toEqual({ mode: 'selected', shown: { everyone: false, members: ['claude'], chairman: false } });
  });

  it('unticking one model while Everyone is on means everyone except it', () => {
    const v = pickerView(preview('Q', null), null);
    expect(toggleModel(v, 'claude', callable)).toEqual({ everyone: false, members: ['openai', 'grok'], chairman: false });
  });

  it('Choose models starts with nobody ticked and keeps the Chairman choice; Everyone keeps it too', () => {
    const withChair: RecipientSelection = { everyone: true, members: [], chairman: true };
    const v = pickerView(preview('Q', withChair), withChair);
    const nobody = pickSelected(v, withChair)!;
    expect(nobody).toEqual({ everyone: false, members: [], chairman: true });
    expect(pickEveryone(pickerView(preview('Q', nobody), nobody), nobody)).toEqual({ everyone: true, members: [], chairman: true });
  });

  it('with no model ticked, the Chairman alone does not count: nothing can be sent', () => {
    const p = preview('Q', { everyone: false, members: [], chairman: true });
    expect(p.plan).toBeNull();
    expect(p.nobody).toBe(true);
  });

  it('the Chairman switch adds one request after the chosen models', () => {
    const sel: RecipientSelection = { everyone: false, members: ['claude', 'grok'], chairman: false };
    const on = toggleChairman(pickerView(preview('Q', sel), sel));
    const p = preview('Q', on);
    expect(p.recipients.map((r) => [r.id, r.chairman, r.stage])).toEqual([
      ['claude', false, 0],
      ['grok', false, 0],
      ['openai', true, 1],
    ]);
    expect(p.newRound).toBe(true);
  });
});

describe('billing wording and paid-API warnings', () => {
  const paid = settings({ participants: settings().participants.map((p) => (p.id === 'grok' ? { ...p, billing: 'api' as const } : p)) });

  it('says which plan or key pays, and never calls a ChatGPT plan the OpenAI API', () => {
    expect(seatBilling({ billing: 'plan', providerId: 'openai' })).toEqual({
      paid: false,
      short: 'Your ChatGPT plan',
      long: 'Uses your ChatGPT subscription, not the separately billed OpenAI API.',
    });
    expect(seatBilling({ billing: 'api', providerId: 'openai' }).long).toBe('Billed per request to your OpenAI API key, separately from your plans.');
    expect(seatBilling({ billing: 'api', providerId: 'xai' }).short).toBe('Paid API');
  });

  it('warns only when a paid seat is involved, with how many requests use which key', () => {
    expect(paidWarning(['openai', 'claude'], paid, false)).toBeNull();
    expect(paidWarning(['grok'], paid, false)).toBe('Paid API: This request uses xAI API key (Grok), billed separately from your plans.');
    expect(paidWarning(['openai', 'claude', 'grok'], paid, false)).toBe('Paid API: 1 of 3 requests uses xAI API key (Grok), billed separately from your plans.');
    expect(paidWarning(['grok', 'grok'], paid, false)).toBe('Paid API: All 2 requests use xAI API key (Grok), billed separately from your plans.');
    expect(paidSummary(['openai', 'grok', 'grok'], paid)).toEqual({ paid: 2, total: 3, names: ['Grok'], keys: ['xAI'] });
  });

  it('in simulated mode the warning still shows, and says nothing is billed', () => {
    expect(paidWarning(['grok'], paid, true)).toBe('Paid API: This request uses xAI API key (Grok), billed separately from your plans. Simulated here: nothing is sent or billed.');
  });
});

describe('names and notes', () => {
  it('OpenAI is shown as ChatGPT; the OpenAI API keeps its name', () => {
    expect(seatLabel('OpenAI')).toBe('ChatGPT');
    expect(seatLabel('Claude')).toBe('Claude');
    expect(relabel("Critique OpenAI's response; the OpenAI API key is not used", s)).toBe("Critique ChatGPT's response; the OpenAI API key is not used");
    expect(labelSettings(s).participants[0].displayName).toBe('ChatGPT');
    expect(s.participants[0].displayName).toBe('OpenAI'); // the planner's settings are untouched
  });

  it('a "not asked" note for a model you did not name is not repeated; one you named is kept', () => {
    const off = { ...s, unavailable: { grok: 'Not connected (simulated).' } };
    const plan = planMessageTurn({ text: 'Q', messages: [], settings: off });
    expect(plan.notices).toEqual(['Grok was not asked — Not connected (simulated).']);
    expect(skippedUnavailableSeat(plan.notices[0], off)).toBe('grok');
    expect(keepNotice(plan.notices[0], off)).toBe(false);
    expect(keepNotice(plan.notices[0], off, ['grok'])).toBe(true);
    expect(keepNotice('@Gemini is not a member of this table.', off)).toBe(true);
  });
});

describe('what each tool uses (checked against what is really sent)', () => {
  async function discussion() {
    const t = table();
    await t.ask('Q1: SQLite or Postgres?');
    const claude = answerOf(t, 'claude', 'Q1');
    await t.ask('Follow-up: and backups?', { parentMessageId: claude.id });
    const followUp = t.messages().find((m) => m.content === 'Follow-up: and backups?')!;
    const reply = t.messages().find((m) => m.requestMessageId === followUp.id)!;
    return { t, followUp, reply, claude };
  }

  it('the numbers in the explanations are the real limits', () => {
    expect(TOOL_SCOPE.redteam.answers).toContain(`the ${NEARBY_WINDOW} most recent messages`);
    expect(TOOL_SCOPE.redteam.answers).toContain(`about ${NEARBY_CHARS.toLocaleString('en-US')} characters`);
    expect(TOOL_SCOPE.synthesize.note).toContain(`about ${CHAIRMAN_BUDGET_CHARS.toLocaleString('en-US')} characters in all`);
    expect(TOOL_SCOPE.synthesize.answers).toContain(`up to ${REFERENCE_CHARS.toLocaleString('en-US')} characters each`);
  });

  it('Synthesize, Consensus and Final Verdict: both the original answers and the follow-ups', async () => {
    expect(TOOL_SCOPE.synthesize.uses).toMatch(/^Uses both/);
    const { t, followUp, reply } = await discussion();
    await t.act({ kind: 'synthesize' });
    const chair = t.messages().find((m) => m.mode === 'synthesis')!;
    const originals = t.messages().filter((m) => m.mode === 'independent').map((m) => m.id);
    for (const id of [...originals, followUp.id, reply.id]) expect(chair.contextMessageIds).toContain(id);
  });

  it('Debate: the original answers only, never the follow-ups', async () => {
    expect(TOOL_SCOPE.debate.followUps).toBe('No.');
    const { t, followUp, reply } = await discussion();
    await t.act({ kind: 'debate' });
    const debaters = t.messages().filter((m) => m.mode === 'debate');
    expect(debaters).toHaveLength(3);
    for (const d of debaters) {
      expect(d.contextMessageIds).not.toContain(followUp.id);
      expect(d.contextMessageIds).not.toContain(reply.id);
      const sent = t.messages().filter((m) => d.contextMessageIds.includes(m.id));
      expect(sent.filter((m) => m.authorType === 'model').every((m) => m.mode === 'independent')).toBe(true);
    }
  });

  it('Red Team (whole idea): the question, the latest Chairman result (attached) and only the recent messages', async () => {
    const { t, followUp } = await discussion();
    await t.act({ kind: 'synthesize' });
    await t.act({ kind: 'redteam', target: 'idea' });
    const reds = t.messages().filter((m) => m.mode === 'redteam');
    const synthesis = t.messages().find((m) => m.mode === 'synthesis')!;
    for (const r of reds) {
      expect(r.referencedMessageIds).toEqual([synthesis.id]); // attached, up to the 30,000-character limit
      expect(r.contextMessageIds).toContain(followUp.id); // recent follow-ups can be among the recent messages
      expect(r.contextMessageIds.length).toBeLessThanOrEqual(NEARBY_WINDOW + 3);
    }
  });

  it('a follow-up: sent to that model only, with its answer attached', async () => {
    const { t, followUp, reply, claude } = await discussion();
    expect(reply.participantId).toBe('claude');
    expect(reply.referencedMessageIds).toContain(claude.id);
    expect(t.calls.filter((c) => c.request.messages.some((m) => m.content.includes('Follow-up: and backups?'))).map((c) => c.seat)).toEqual(['claude']);
    expect(followUp.parentMessageId).toBe(claude.id);
  });

  it('what the tools work on, counted for the Combine tab', async () => {
    const { t } = await discussion();
    await t.act({ kind: 'debate' });
    await t.ask('@Claude Q2: hosting?');
    const m = toolMaterial(t.messages());
    expect(m).toMatchObject({ number: 1, answers: 3, followUps: 1, laterQuestions: 1, results: 1 });
    expect(describeMaterial(m)).toBe('Question 1: 3 answers, then 1 follow-up, 1 later question and 1 earlier result.');
    expect(describeMaterial(toolMaterial([]))).toBe('No question with two or more answers yet.');
  });
});
