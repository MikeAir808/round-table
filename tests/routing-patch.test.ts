/**
 * The 1.5 routing patch (see ROUTING-PATCH.md):
 *
 *  1. Unticking a model that the message @mentions is a conflict that is
 *     explained, never silently re-ticked; unticking every model blocks Send.
 *  2. Two or more models picked for a new question answer as their own
 *     independent round, and the discussion tools work on that question and
 *     its participants, not on an older Everyone round. A Chairman summary
 *     asked together with a new round summarizes that round only.
 *
 * Checked against the real planner, the real executor (with a recording fake
 * provider) and the request schema. No model is called.
 */
import { describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../src/lib/db';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { describeCouncilActions } from '../src/lib/orchestration/action-info';
import { retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { discussionAfter, findAnchor, missingSeats, planAction, planMessageTurn, roundSeats, THIS_REQUEST } from '../src/lib/orchestration/plan';
import {
  NOBODY_PICKED,
  describeSelection,
  previewRecipients,
  stripAddressing,
  type RecipientSelection,
} from '../src/lib/orchestration/recipients';
import type { AIProvider } from '../src/lib/providers/types';
import type { ProviderId } from '../src/lib/types';
import { turnRequestSchema } from '../src/lib/validation';
import { FakeProvider, settings, type RecordedCall } from './helpers';

const s = settings({ chairmanId: 'openai' });
const NOBODY: RecipientSelection = { everyone: false, members: [], chairman: false };
const pick = (...members: string[]): RecipientSelection => ({ everyone: false, members, chairman: false });
const preview = (text: string, selection: RecipientSelection | null, parentMessageId: string | null = null) =>
  previewRecipients({ text, selection, parentMessageId, messages: [], settings: s });

describe('fix 1: unticking a model named in a typed @mention', () => {
  it('is a conflict that names both sides, and nothing can be sent until it is resolved', () => {
    const p = preview('@Claude is SQLite enough?', NOBODY);
    expect(p.conflict).not.toBeNull();
    expect(describeSelection(p.conflict!.typed, s)).toBe('Claude');
    expect(describeSelection(p.conflict!.picked, s)).toBe('no model');
  });

  it('with nothing typed, unticking everyone blocks sending with a reason (it no longer falls back to everyone)', () => {
    const p = preview('Is SQLite enough?', NOBODY);
    expect(p.plan).toBeNull();
    expect(p.error).toBe(NOBODY_PICKED);
    expect(p.requests).toBe(0);
    expect(p.nobody).toBe(true);
  });

  it('either resolution works: use the @mention, or remove it and tick a model', () => {
    // "Use my @mention": the pick is cleared, the @mention decides.
    const useMention = preview('@Claude is SQLite enough?', null);
    expect(useMention.conflict).toBeNull();
    expect(useMention.recipients.map((r) => r.id)).toEqual(['claude']);
    // "Remove the @mention": the text loses it and the empty pick then blocks until a model is ticked.
    const stripped = stripAddressing('@Claude is SQLite enough?', s);
    expect(stripped).toBe('is SQLite enough?');
    expect(preview(stripped, NOBODY).error).toBe(NOBODY_PICKED);
    expect(preview(stripped, pick('grok')).recipients.map((r) => r.id)).toEqual(['grok']);
  });

  it('no pick at all keeps the 1.4 behaviour (the planner default)', () => {
    expect(preview('Is SQLite enough?', null).recipients.map((r) => r.id)).toEqual(['openai', 'claude', 'grok']);
  });
});

describe('fix 2: two or more picked models start their own independent round', () => {
  it('the preview marks a picked subset as a new round (and nothing else)', () => {
    expect(preview('Q?', pick('claude', 'grok')).newRound).toBe(true);
    expect(preview('Q?', pick('claude')).newRound).toBe(false);
    expect(preview('Q?', { everyone: true, members: [], chairman: false }).newRound).toBe(false);
    expect(preview('@Claude @Grok Q?', null).newRound).toBe(false); // typed @mentions keep 1.4 behaviour
    expect(preview('Q?', null).newRound).toBe(false);
  });

  it('the planner answers a picked subset independently; typed @mentions and single picks stay directed', () => {
    const plan = (text: string, newRound: boolean, parentMessageId: string | null = null) =>
      planMessageTurn({ text, newRound, parentMessageId, messages: [], settings: s });
    const subset = plan('@Claude @Grok Should we use SQLite?', true);
    expect(subset.stages[0].map((j) => [j.participantId, j.mode])).toEqual([
      ['claude', 'independent'],
      ['grok', 'independent'],
    ]);
    expect(subset.roundLabel).toBe('Independent answers');
    expect(subset.userMessage.mentions).toEqual(['claude', 'grok']);
    expect(plan('@Claude @Grok Should we use SQLite?', false).stages[0].map((j) => j.mode)).toEqual(['directed', 'directed']);
    expect(plan('@Claude Should we use SQLite?', true).stages[0].map((j) => j.mode)).toEqual(['directed']);
  });

  it('a Chairman summary asked with a new round is anchored on that question, with no older material', () => {
    const plan = (text: string, newRound: boolean) => planMessageTurn({ text, newRound, messages: [], settings: s });
    for (const p of [plan('@Claude @Grok @Chairman Should we use SQLite?', true), plan('@Table @Chairman Should we use SQLite?', false)]) {
      const chair = p.stages[1][0];
      expect(chair.role).toBe('chairman');
      expect(chair.anchorMessageId).toBe(THIS_REQUEST);
      expect(chair.referencedMessageIds).toEqual([]);
      expect(chair.includePreviousStage).toBe(true);
    }
  });

  it('the request schema accepts the flag and nothing else in its place', () => {
    expect(turnRequestSchema.safeParse({ type: 'message', text: 'Q', newRound: true }).success).toBe(true);
    expect(turnRequestSchema.safeParse({ type: 'message', text: 'Q' }).success).toBe(true);
    expect(turnRequestSchema.safeParse({ type: 'message', text: 'Q', newRound: 'yes' }).success).toBe(false);
  });
});

/** A real executor run with a recording fake provider per seat (no model is called). */
function table(behaviour: Record<string, { failTimes?: number; reply?: string }> = {}) {
  const db: DB = openDatabase(':memory:');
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
    retry: (id: string) => retryMessage(deps, id),
    /** Ask from Concept B's ask form: the form's own preview decides the text and newRound, as in the browser. */
    askForm: (text: string, selection: RecipientSelection | null) => {
      const p = previewRecipients({ text, selection, parentMessageId: null, messages: messages(), settings: s, newQuestion: true });
      return runTurn(deps, convo.id, planMessageTurn({ text: p.effectiveText, newRound: p.newRound, messages: messages(), settings: s }));
    },
    ask: (text: string, newRound = false, parentMessageId: string | null = null) =>
      runTurn(deps, convo.id, planMessageTurn({ text, newRound, parentMessageId, messages: messages(), settings: s })),
  };
}

describe('fix 2 end to end: the discussion tools follow the newest round and its participants', () => {
  it('after an Everyone round, a picked Claude + Grok question becomes the round the tools use', async () => {
    const t = table();
    await t.ask('Q1: SQLite or Postgres for 20 staff?'); // everyone
    await t.ask('@Claude @Grok Q2: what would make us switch later?', true);
    const all = t.messages();
    const q2 = all.find((m) => m.authorType === 'user' && m.content.includes('Q2'))!;

    expect(findAnchor(all)?.id).toBe(q2.id);
    expect(roundSeats(all, q2)).toEqual(['claude', 'grok']);

    // Debate: only Claude and Grok, each with their Q2 answer.
    const debate = planAction({ kind: 'debate' }, all, s);
    expect(debate.stages[0].map((j) => j.participantId)).toEqual(['claude', 'grok']);
    for (const j of debate.stages[0]) {
      const own = all.find((m) => m.id === j.debate!.ownMessageId)!;
      expect(own.requestMessageId).toBe(q2.id);
    }
    // Synthesize: material is Q2's answers only; ChatGPT (not asked) is not reported missing.
    const synth = planAction({ kind: 'synthesize' }, all, s);
    const material = synth.stages[0][0].referencedMessageIds.map((id) => all.find((m) => m.id === id)!);
    expect(material.every((m) => m.requestMessageId === q2.id)).toBe(true);
    expect(synth.notices).toEqual([]);
    expect(missingSeats(all, q2, s)).toEqual([]);
    expect(discussionAfter(all, q2).map((m) => m.participantId)).toEqual(['claude', 'grok']);
    // Red Team (the whole idea): the round's participants.
    expect(planAction({ kind: 'redteam', target: 'idea' }, all, s).stages[0].map((j) => j.participantId)).toEqual(['claude', 'grok']);

    // The models were told to answer independently, and could not see each other's Q2 answers.
    const q2Calls = t.calls.filter((c) => c.request.messages.some((m) => m.content.includes('Q2')));
    expect(q2Calls.map((c) => c.seat).sort()).toEqual(['claude', 'grok']);
    for (const c of q2Calls) expect(c.request.messages.map((m) => m.content).join('\n')).toMatch(/Answer it independently/);
  });

  it('with no Everyone round at all, a picked subset makes the tools available', async () => {
    const t = table();
    await t.ask('@Claude @Grok Should we use SQLite?', true);
    const tools = describeCouncilActions(t.messages(), s, false);
    expect(tools.find((x) => x.key === 'synthesize')!.available).toBe(true);
    expect(tools.find((x) => x.key === 'debate')!.recipients.map((r) => r.id)).toEqual(['claude', 'grok']);
  });

  it("a Chairman summary asked with the picked round reads only that round's answers", async () => {
    const t = table();
    await t.ask('Q1: SQLite or Postgres for 20 staff?');
    const q1Answer = t.messages().find((m) => m.participantId === 'claude' && m.authorType === 'model')!;
    await t.ask('Q1 follow-up: what about backups?', false, q1Answer.id);
    await t.ask('@Claude @Grok @Chairman Q2: what would make us switch later?', true);
    const all = t.messages();
    const q2 = all.find((m) => m.authorType === 'user' && m.content.includes('Q2'))!;
    const chair = all.find((m) => m.requestMessageId === q2.id && m.role === 'chairman')!;
    const q2Answers = all.filter((m) => m.requestMessageId === q2.id && m.role === 'member').map((m) => m.id);

    // Stored with the real question id (so Retry replays the same request), material = Q2's answers.
    expect(chair.job!.anchorMessageId).toBe(q2.id);
    expect([...chair.referencedMessageIds].sort()).toEqual([...q2Answers].sort());
    // What the Chairman was sent: Q2 and its answers; nothing from Q1 or its follow-up.
    expect(chair.contextMessageIds.filter((id) => id !== q2.id).sort()).toEqual([...q2Answers].sort());
    const sent = t.calls.filter((c) => c.seat === 'openai' && c.request.messages.some((m) => m.content.includes('Q2'))).at(-1)!;
    const text = sent.request.messages.map((m) => m.content).join('\n');
    expect(text).not.toMatch(/Q1/);
  });

  it('a Chairman asked with one model (not a round) still reads the discussion since the current round, as in 1.4', () => {
    const t = table();
    return t.ask('Q1: SQLite or Postgres?').then(() => {
      const all = t.messages();
      const p = planMessageTurn({ text: '@Claude @Chairman and backups?', messages: all, settings: s });
      const chair = p.stages[1][0];
      expect(chair.anchorMessageId).toBe(findAnchor(all)!.id);
      expect(chair.referencedMessageIds).toEqual(discussionAfter(all, findAnchor(all)).map((m) => m.id));
    });
  });

  it('typed @mentions without the flag behave exactly as in 1.4 (directed; the older round stays the anchor)', async () => {
    const t = table();
    await t.ask('Q1: SQLite or Postgres?');
    await t.ask('@Claude @Grok compare your earlier answers');
    const all = t.messages();
    expect(findAnchor(all)?.content).toBe('Q1: SQLite or Postgres?');
    expect(all.filter((m) => m.authorType === 'model' && m.seq > findAnchor(all)!.seq + 3).map((m) => m.mode)).toEqual(['directed', 'directed']);
  });
});

/**
 * Preview.2 (audit item 1): an explicit new question keeps its round even when
 * its words read like a command. Before, "Red-team my NEW PROJECT plan" asked of
 * picked Claude + Grok with the Chairman became a red-team turn: the tools stayed
 * on the older question and the Chairman read the older material.
 */
describe('an explicit new question keeps its round, whatever its wording', () => {
  const PICK: RecipientSelection = { everyone: false, members: ['claude', 'grok'], chairman: true };
  const NEW_Q = 'Red-team my NEW PROJECT plan';

  it('after an Everyone question: independent answers, the Chairman reads only them, and later tools use Claude and Grok', async () => {
    const t = table();
    await t.ask('OLD QUESTION: should we build it in-house?');
    await t.askForm(NEW_Q, PICK);
    const all = t.messages();
    const q = all.find((m) => m.authorType === 'user' && m.content.includes('NEW PROJECT'))!;
    const members = all.filter((m) => m.requestMessageId === q.id && m.role === 'member');
    expect(members.map((m) => [m.participantId, m.mode, m.roundLabel])).toEqual([
      ['claude', 'independent', 'Independent answers'],
      ['grok', 'independent', 'Independent answers'],
    ]);
    expect(findAnchor(all)?.id).toBe(q.id);

    // The Chairman summary: anchored on the new question, given only its answers.
    const chair = all.find((m) => m.requestMessageId === q.id && m.role === 'chairman')!;
    expect(chair.job!.anchorMessageId).toBe(q.id);
    expect([...chair.referencedMessageIds].sort()).toEqual(members.map((m) => m.id).sort());
    expect(chair.contextMessageIds.filter((id) => id !== q.id).sort()).toEqual(members.map((m) => m.id).sort());
    const sent = t.calls.filter((c) => c.seat === 'openai').at(-1)!.request.messages.map((m) => m.content).join('\n');
    expect(sent).toContain('NEW PROJECT');
    expect(sent).not.toContain('OLD QUESTION');

    // Later tools: Claude and Grok, on the new question.
    expect(describeCouncilActions(all, s, false).find((x) => x.key === 'debate')!.recipients.map((r) => r.id)).toEqual(['claude', 'grok']);
    expect(planAction({ kind: 'redteam', target: 'idea' }, all, s).stages[0].map((j) => j.participantId)).toEqual(['claude', 'grok']);
    const synth = planAction({ kind: 'synthesize' }, all, s).stages[0][0];
    expect(synth.anchorMessageId).toBe(q.id);
    expect(synth.referencedMessageIds.every((id) => all.find((m) => m.id === id)!.requestMessageId === q.id)).toBe(true);
  });

  it('as the first question of a conversation too', async () => {
    const t = table();
    await t.askForm(NEW_Q, PICK);
    const all = t.messages();
    const q = all.find((m) => m.authorType === 'user')!;
    expect(all.filter((m) => m.requestMessageId === q.id && m.role === 'member').map((m) => m.mode)).toEqual(['independent', 'independent']);
    expect(findAnchor(all)?.id).toBe(q.id);
    const chair = all.find((m) => m.role === 'chairman')!;
    expect(chair.job!.anchorMessageId).toBe(q.id);
  });

  it('Everyone from the ask form, with the same wording, is a round as well', async () => {
    const t = table();
    await t.ask('OLD QUESTION: should we build it in-house?');
    await t.askForm(NEW_Q, null); // the ask form's default: Everyone
    const all = t.messages();
    const q = all.find((m) => m.authorType === 'user' && m.content.includes('NEW PROJECT'))!;
    expect(all.filter((m) => m.requestMessageId === q.id).map((m) => m.mode)).toEqual(['independent', 'independent', 'independent']);
    expect(findAnchor(all)?.id).toBe(q.id);
  });

  it('Retry of a failed answer in that round replays it independently, with the same anchor', async () => {
    const grok: { failTimes?: number } = {};
    const t = table({ grok });
    await t.ask('OLD QUESTION: should we build it in-house?');
    grok.failTimes = 1; // Grok fails once, in the new round
    await t.askForm(NEW_Q, PICK);
    const q = t.messages().find((m) => m.authorType === 'user' && m.content.includes('NEW PROJECT'))!;
    const failed = t.messages().find((m) => m.requestMessageId === q.id && m.participantId === 'grok' && m.role === 'member')!;
    expect(failed.status).toBe('error');
    // The Chairman still summarized the round it had (and was told Grok is missing), anchored on the new question.
    const chair = t.messages().find((m) => m.requestMessageId === q.id && m.role === 'chairman')!;
    expect(chair.job!.anchorMessageId).toBe(q.id);
    expect(chair.job!.missingParticipantIds).toEqual(['grok']);
    await t.retry(failed.id);
    const retried = t.messages().find((m) => m.id === failed.id)!;
    expect([retried.status, retried.mode]).toEqual(['finished', 'independent']);
    const claudeNew = t.messages().find((m) => m.requestMessageId === q.id && m.participantId === 'claude')!;
    expect(retried.contextMessageIds).not.toContain(claudeNew.id); // still independent
    expect(findAnchor(t.messages())?.id).toBe(q.id);
    expect(planAction({ kind: 'debate' }, t.messages(), s).stages[0].map((j) => j.participantId)).toEqual(['claude', 'grok']);
  });

  it('typed commands keep their meaning: "@Claude @Grok red-team …" and Red Team on one answer', async () => {
    const t = table();
    await t.ask('OLD QUESTION: should we build it in-house?');
    const old = findAnchor(t.messages())!;
    // Typed @mentions decide (no newRound, also from the ask form): a red-team turn, not a round.
    const typed = previewRecipients({ text: '@Claude @Grok red-team my plan', selection: null, messages: t.messages(), settings: s, newQuestion: true });
    expect(typed.newRound).toBe(false);
    expect(typed.plan!.stages[0].map((j) => j.mode)).toEqual(['redteam', 'redteam']);
    await t.ask('@Claude @Grok red-team my plan');
    expect(findAnchor(t.messages())?.id).toBe(old.id);
    // Red Team on one answer is unchanged.
    const answer = t.messages().find((m) => m.participantId === 'claude' && m.mode === 'independent')!;
    const one = planAction({ kind: 'redteam', target: 'message', messageId: answer.id }, t.messages(), s);
    expect(one.stages[0].map((j) => [j.participantId, j.mode, j.redteam?.target])).toEqual([
      ['openai', 'redteam', 'message'],
      ['grok', 'redteam', 'message'],
    ]);
    // newRound never overrides a reply or a question that references earlier answers.
    expect(planMessageTurn({ text: "Red-team Claude's answer", newRound: true, messages: t.messages(), settings: s }).stages[0].map((j) => j.mode)).toEqual([
      'redteam',
      'redteam',
      'redteam',
    ]);
  });
});
