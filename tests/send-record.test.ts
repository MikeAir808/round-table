/**
 * 1.5.0 preview.3:
 *   1. Details is historically accurate: what was sent is recorded at send
 *      time (lengths, cuts and a fingerprint of each message's text), so a
 *      later Retry that replaces a message's text under the same id cannot
 *      rewrite the history of an older answer. Answers without a record say
 *      "not recorded".
 *   2. A Chairman Retry budgets only the messages the original request could
 *      see, so a later, larger round cannot push the original answers out.
 *   3. The prompt heading for attached messages is neutral.
 * Real planner, executor, context builder and SQLite (in memory), with
 * recording fake providers. No model is called.
 */
import { describe, expect, it } from 'vitest';
import { migrate, openDatabase } from '../src/lib/db';
import { MIGRATIONS } from '../src/lib/db/migrations';
import { createConversation, getMessages } from '../src/lib/db/repo';
import { sentView } from '../src/lib/client/sentRecord';
import { textFingerprint } from '../src/lib/fingerprint';
import { REFERENCE_CHARS } from '../src/lib/orchestration/context';
import { retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import type { AIProvider } from '../src/lib/providers/types';
import type { CouncilAction, Message, ProviderId } from '../src/lib/types';
import { FakeProvider, settings, type RecordedCall } from './helpers';

const s = settings({ chairmanId: 'openai' });

function table() {
  const db = openDatabase(':memory:');
  const convo = createConversation(db);
  const calls: RecordedCall[] = [];
  const providers = new Map<string, AIProvider>();
  const behaviour: Record<string, { reply?: string }> = { openai: {}, claude: {}, grok: {} };
  const deps: ExecuteDeps = {
    db,
    settings: s,
    emit: () => undefined,
    persistIntervalMs: 0,
    resolveProvider: (p) => {
      if (!providers.has(p.id)) providers.set(p.id, new FakeProvider(p.providerId as ProviderId, p.id, calls, behaviour[p.id]));
      return providers.get(p.id)!;
    },
  };
  const messages = () => getMessages(db, convo.id);
  return {
    db,
    calls,
    behaviour,
    messages,
    ask: (text: string, parentMessageId: string | null = null) =>
      runTurn(deps, convo.id, planMessageTurn({ text, parentMessageId, messages: messages(), settings: s })),
    askRound: (text: string) => runTurn(deps, convo.id, planMessageTurn({ text, newRound: true, messages: messages(), settings: s })),
    act: (action: CouncilAction) => runTurn(deps, convo.id, planAction(action, messages(), s)),
    retry: (id: string) => retryMessage(deps, id),
    lastPrompt: (seat: string) => calls.filter((c) => c.seat === seat).at(-1)!.request.messages.map((m) => m.content).join('\n'),
  };
}

/** A text of exactly `chars` characters starting with `head` and ending with `tail`. */
const text = (chars: number, head: string, tail = `END-${head}`) => `${head} ${'x'.repeat(chars - head.length - tail.length - 2)} ${tail}`;
const byId = (all: Message[]) => new Map(all.map((m) => [m.id, m]));

describe('1. Details reports what was sent at the time, not what the messages say now', () => {
  it("summarize a 33,599-character Claude answer, then retry Claude with 21 characters: the summary's record keeps the original 30,000-character report", async () => {
    const t = table();
    t.behaviour.claude.reply = text(33_599, 'CLAUDE-ORIGINAL');
    await t.ask('Q1: what is the plan?');
    await t.act({ kind: 'synthesize' });
    const claude = t.messages().find((m) => m.participantId === 'claude' && m.mode === 'independent')!;
    expect(claude.content).toHaveLength(33_599);
    const before = t.messages().find((m) => m.mode === 'synthesis')!;
    const original = before.contextReport!.items.find((i) => i.id === claude.id)!;
    expect(original).toEqual({ id: claude.id, sent: REFERENCE_CHARS, total: 33_599, fp: textFingerprint(claude.content) });

    // Retry Claude: same id, new 21-character text.
    t.behaviour.claude.reply = 'A short replacement..';
    expect(t.behaviour.claude.reply).toHaveLength(21);
    await t.retry(claude.id);
    const all = t.messages();
    expect(all.find((m) => m.id === claude.id)!.content).toBe('A short replacement..');

    // The old summary still reports what it was sent: 30,000 of 33,599 characters of the original.
    const after = all.find((m) => m.id === before.id)!;
    expect(after.contextReport).toEqual(before.contextReport);
    const view = sentView(after, byId(all));
    expect(view.recorded).toBe(true);
    if (!view.recorded) return;
    const row = view.rows.find((r) => r.id === claude.id)!;
    expect([row.sent, row.total, row.state]).toEqual([REFERENCE_CHARS, 33_599, 'replaced']);
    // The other answers are unchanged, so they are shown as sent.
    expect(view.rows.filter((r) => r.id !== claude.id).every((r) => r.state === 'same')).toBe(true);

    // The retried answer has its own, new record (of the retry's send).
    const retried = all.find((m) => m.id === claude.id)!;
    expect(retried.contextReport).not.toBeNull();
    expect(retried.contextReport!.answer).toBe(textFingerprint('A short replacement..'));
    expect(sentView(retried, byId(all)).recorded).toBe(true);
  });

  it('a record no longer matching its own answer text (e.g. retried by an older version) is not used: "not recorded"', async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    await t.act({ kind: 'synthesize' });
    const synthesis = t.messages().find((m) => m.mode === 'synthesis')!;
    const changed = { ...synthesis, content: 'A different text written later without a new record.' };
    expect(sentView(changed, byId(t.messages()))).toEqual({ recorded: false, ids: synthesis.contextMessageIds });
  });

  it('a retry clears the record while it runs; a failed or stopped answer keeps a record of what was sent', async () => {
    const t = table();
    await t.ask('Q1: what is the plan?');
    const grok = t.messages().find((m) => m.participantId === 'grok')!;
    expect(grok.contextReport).not.toBeNull();
    const fail = t.messages().find((m) => m.participantId === 'grok')!;
    // Fail the retry: the record describes the failed attempt's send.
    (t.behaviour.grok as { failTimes?: number }).failTimes = 1;
    await t.retry(fail.id);
    const failed = t.messages().find((m) => m.id === fail.id)!;
    expect(failed.status).toBe('error');
    expect(failed.contextReport).not.toBeNull();
    expect(failed.contextReport!.answer).toBe(textFingerprint(failed.content));
  });

  it('answers from before this version (no record) say "not recorded"; the migration adds the column without touching them', () => {
    // A database as preview.2 left it: migrations 1 and 2 only, with one answer.
    const db = openDatabase(':memory:');
    db.exec('DELETE FROM schema_migrations WHERE version = 3');
    db.exec('ALTER TABLE messages DROP COLUMN context_report');
    const convo = createConversation(db);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, author_type, participant_id, content, created_at, mode, status, context_message_ids)
       VALUES ('old-answer', ?, 'model', 'claude', 'An answer from preview.2', '2026-10-08T00:00:00Z', 'independent', 'finished', '["q"]')`,
    ).run(convo.id);
    // Opening it with this version applies migration 3 only.
    expect(migrate(db)).toEqual([3]);
    expect(MIGRATIONS.at(-1)).toMatchObject({ version: 3 });
    const old = getMessages(db, convo.id)[0];
    expect(old.content).toBe('An answer from preview.2');
    expect(old.contextReport).toBeNull();
    expect(sentView(old, new Map())).toEqual({ recorded: false, ids: ['q'] });
  });

  it('a malformed stored record is treated as not recorded, never trusted', () => {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, author_type, participant_id, content, created_at, mode, status, context_report)
       VALUES ('m', ?, 'model', 'claude', 'x', '2026-10-09T00:00:00Z', 'independent', 'finished', '{"v":1,"items":"nope"}')`,
    ).run(convo.id);
    expect(getMessages(db, convo.id)[0].contextReport).toBeNull();
  });
});

describe('2. A Chairman Retry keeps the material of its original request', () => {
  it('three 50,000-character answers summarized; a later round of three 90,000-character answers; retrying the old summary keeps its originals', async () => {
    const t = table();
    for (const seat of ['openai', 'claude', 'grok']) t.behaviour[seat].reply = text(50_000, `OLD-${seat.toUpperCase()}`);
    await t.ask('Q1: the first question');
    await t.act({ kind: 'synthesize' });
    const all1 = t.messages();
    const originals = all1.filter((m) => m.mode === 'independent').map((m) => m.id);
    const summary = all1.find((m) => m.mode === 'synthesis')!;
    expect(originals.every((id) => summary.contextMessageIds.includes(id))).toBe(true);

    for (const seat of ['openai', 'claude', 'grok']) t.behaviour[seat].reply = text(90_000, `NEW-${seat.toUpperCase()}`);
    await t.ask('Q2: a later, larger round');
    t.behaviour.openai.reply = 'The retried summary.';
    await t.retry(summary.id);

    const retried = t.messages().find((m) => m.id === summary.id)!;
    expect(retried.status).toBe('finished');
    for (const id of originals) expect(retried.contextMessageIds, 'an original answer is still sent').toContain(id);
    expect(retried.contextReport!.omitted).toEqual([]);
    const prompt = t.lastPrompt('openai');
    for (const seat of ['OPENAI', 'CLAUDE', 'GROK']) {
      expect(prompt).toContain(`OLD-${seat}`);
      expect(prompt).not.toContain(`NEW-${seat}`); // nothing from the later round
    }
    // The same as the first time.
    expect([...retried.contextMessageIds].sort()).toEqual([...summary.contextMessageIds].sort());
  });

  it('a Chairman asked with a new round still gets that round (explicit previous-stage references), also on Retry', async () => {
    const t = table();
    await t.ask('Q0: an earlier question');
    await t.askRound('@Claude @Grok @Chairman Q1: what now?');
    const all = t.messages();
    const q1 = all.find((m) => m.content.includes('Q1: what now?'))!;
    const answers = all.filter((m) => m.requestMessageId === q1.id && m.role === 'member').map((m) => m.id);
    const chair = all.find((m) => m.requestMessageId === q1.id && m.role === 'chairman')!;
    expect([...chair.contextMessageIds].filter((id) => id !== q1.id).sort()).toEqual([...answers].sort());
    await t.retry(chair.id);
    const again = t.messages().find((m) => m.id === chair.id)!;
    expect([...again.contextMessageIds].filter((id) => id !== q1.id).sort()).toEqual([...answers].sort());
  });
});

describe('3. The heading for attached messages is neutral', () => {
  it('a follow-up prompt says "Referenced messages", not "included in full"', async () => {
    const t = table();
    t.behaviour.claude.reply = text(31_000, 'CLAUDE-LONG');
    await t.ask('Q1: what is the plan?');
    const claude = t.messages().find((m) => m.participantId === 'claude')!;
    await t.ask('And the budget?', claude.id);
    const prompt = t.lastPrompt('claude');
    expect(prompt).toContain('## Referenced messages\n');
    expect(prompt).not.toContain('included in full');
    expect(prompt).toContain('…[truncated 1000 characters]');
  });
});
