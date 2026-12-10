/**
 * 1.5.0-rc.2: "Red Team: audit the answers", the full-answer review.
 *
 * The paper test that prompted it: ChatGPT answered in 11,400 characters,
 * Claude in 22,864, and Red Team (now "challenge the idea") received the first
 * 3,000 of each. The audit must receive the complete question, what you added
 * under it, and every complete original answer; earlier critiques only when
 * chosen and labelled; nothing from other questions. When that doesn't fit in
 * one request it is never sent as complete. What was sent is recorded.
 *
 * Real planner, executor, context builder and SQLite (in memory), with
 * recording fake providers. No model is called.
 */
import { describe, expect, it } from 'vitest';
import { auditCoverage } from '../src/lib/client/auditView';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages, updateMessage } from '../src/lib/db/repo';
import { describeAudit, describeAuditRetry } from '../src/lib/orchestration/action-info';
import { AUDIT_BUDGET_CHARS, auditMaterial, cutLevel } from '../src/lib/orchestration/audit';
import { NEARBY_CHARS } from '../src/lib/orchestration/context';
import { AuditRetryBlockedError, retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { planAction, planMessageTurn, PlanError } from '../src/lib/orchestration/plan';
import type { AIProvider } from '../src/lib/providers/types';
import type { AuditCoverage, CouncilAction, Message, ProviderId } from '../src/lib/types';
import { turnRequestSchema } from '../src/lib/validation';
import { FakeProvider, settings, type RecordedCall } from './helpers';

// ChatGPT and Claude, as in the paper test (Grok switched off). ChatGPT is the Chairman.
const s = settings({ chairmanId: 'openai' });
s.participants = s.participants.map((p) => (p.id === 'grok' ? { ...p, enabled: false } : p));

function table() {
  const db = openDatabase(':memory:');
  const convo = createConversation(db);
  const calls: RecordedCall[] = [];
  const providers = new Map<string, AIProvider>();
  const behaviour: Record<string, { reply?: string; failTimes?: number }> = { openai: {}, claude: {}, grok: {} };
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
  const t = {
    calls,
    behaviour,
    messages,
    byId: () => new Map(messages().map((m) => [m.id, m])),
    /** A new question from the ask form, to ChatGPT and Claude. */
    question: (text: string) => runTurn(deps, convo.id, planMessageTurn({ text: `@ChatGPT @Claude ${text}`, newRound: true, messages: messages(), settings: s })),
    ask: (text: string) => runTurn(deps, convo.id, planMessageTurn({ text, messages: messages(), settings: s })),
    followUp: (text: string, parentMessageId: string) => runTurn(deps, convo.id, planMessageTurn({ text, parentMessageId, messages: messages(), settings: s })),
    act: (action: CouncilAction) => runTurn(deps, convo.id, planAction(action, messages(), s)),
    audit: (opts: { critiques?: boolean; coverage?: AuditCoverage } = {}) => t.act({ kind: 'redteam', target: 'answers', ...opts }),
    retry: (id: string, opts?: { coverage?: 'partial' }) => retryMessage(deps, id, opts),
    db,
    deps,
    conversationId: convo.id,
    /** The prompts of the last `n` requests. */
    prompts: (n: number) => calls.slice(-n).map((c) => ({ seat: c.seat, text: c.request.messages.map((m) => m.content).join('\n') })),
    answers: (questionText: string) => {
      const all = messages();
      const q = all.find((m) => m.authorType === 'user' && m.content.includes(questionText))!;
      return all.filter((m) => m.requestMessageId === q.id && m.mode === 'independent');
    },
  };
  return t;
}

/** A text of exactly `chars` characters that starts with `head` and ends with END-`head`. */
const text = (chars: number, head: string) => {
  const tail = `END-${head}`;
  return `${head} ${'lorem ipsum '.repeat(Math.ceil(chars / 12)).slice(0, chars - head.length - tail.length - 2)} ${tail}`;
};
const QUESTION = text(1_800, 'QUESTION-EVIDENCE: BTC/SOL paper positions, prices and fees as supplied');
const auditsOf = (all: Message[]) => all.filter((m) => m.job?.redteam?.target === 'answers');

async function pairOfLongAnswers(t: ReturnType<typeof table>) {
  t.behaviour.openai.reply = text(11_400, 'CHATGPT-ORIGINAL');
  t.behaviour.claude.reply = text(22_864, 'CLAUDE-ORIGINAL');
  await t.question(QUESTION);
  const [chatgpt, claude] = t.answers('QUESTION-EVIDENCE');
  expect([chatgpt.content.length, claude.content.length]).toEqual([11_400, 22_864]);
  t.behaviour.openai.reply = 'AUDIT-RESULT by ChatGPT';
  t.behaviour.claude.reply = 'AUDIT-RESULT by Claude';
  return { chatgpt, claude };
}

describe('complete coverage', () => {
  it('an 11,400- and a 22,864-character answer: each reviewer gets the complete question, your added information and both complete answers', async () => {
    const t = table();
    const { chatgpt, claude } = await pairOfLongAnswers(t);
    // Information added later under this question, by you (the reply to it is not part of the audit).
    t.behaviour.claude.reply = 'FOLLOWUP-REPLY from Claude';
    await t.followUp(text(900, 'ADDED-EVIDENCE: the funding rate was 0.01% per 8h'), claude.id);
    t.behaviour.claude.reply = 'AUDIT-RESULT by Claude';

    // Before sending: who, how many requests, and exactly what each carries.
    const d = describeAudit(t.messages(), s, false, { critiques: false, coverage: 'complete' });
    expect(d.available).toBe(true);
    expect(d.requests).toBe(2);
    expect(d.recipients.map((r) => r.id)).toEqual(['openai', 'claude']);
    expect(d.items.filter((i) => i.included).map((i) => [i.kind, i.chars, i.sent])).toEqual([
      ['question', d.items[0].chars, d.items[0].chars], // the stored question (with the picked models' @mentions)
      ['evidence', 900, 900],
      ['answer', 11_400, 11_400],
      ['answer', 22_864, 22_864],
    ]);
    expect(d.fits).toBe(true);

    await t.audit();
    const prompts = t.prompts(2);
    expect(prompts.map((p) => p.seat)).toEqual(['openai', 'claude']);
    for (const p of prompts) {
      for (const sentinel of ['END-QUESTION-EVIDENCE', 'END-ADDED-EVIDENCE', 'END-CHATGPT-ORIGINAL', 'END-CLAUDE-ORIGINAL']) expect(p.text, sentinel).toContain(sentinel);
      expect(p.text).not.toContain('[truncated');
      expect(p.text).not.toContain('FOLLOWUP-REPLY'); // the reply to your follow-up is not part of the audit
      expect(p.text).toContain('## The original answers to audit');
      expect(p.text).toContain('Everything above was sent in full.');
    }

    // The record kept at send time: original and included lengths, nothing cut.
    const results = auditsOf(t.messages());
    expect(results).toHaveLength(2);
    for (const r of results) {
      const items = new Map(r.contextReport!.items.map((i) => [i.id, i]));
      expect([items.get(chatgpt.id)!.sent, items.get(chatgpt.id)!.total]).toEqual([11_400, 11_400]);
      expect([items.get(claude.id)!.sent, items.get(claude.id)!.total]).toEqual([22_864, 22_864]);
      const view = auditCoverage(r, t.byId())!;
      expect(view.state).toBe('complete');
      expect(view.label).toBe('Red Team audit · complete');
      expect(view.lines[0]).toMatch(/^Complete: the question and all 2 answers, with your later messages, were sent in full/);
    }
  });

  it('for comparison: "Red Team: challenge the idea" still gets about 3,000 characters of each answer, and says so', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    await t.act({ kind: 'redteam', target: 'idea' });
    for (const p of t.prompts(2)) {
      expect(p.text).toContain('CHATGPT-ORIGINAL');
      expect(p.text).not.toContain('END-CHATGPT-ORIGINAL');
      expect(p.text).not.toContain('END-CLAUDE-ORIGINAL');
    }
    const challenge = t.messages().filter((m) => m.mode === 'redteam').at(-1)!;
    const cl = t.answers('QUESTION-EVIDENCE')[1];
    expect(challenge.contextReport!.items.find((i) => i.id === cl.id)).toMatchObject({ sent: NEARBY_CHARS, total: 22_864 });
    expect(auditCoverage(challenge, t.byId())).toBeNull(); // not an audit, and not labelled as one
  });

  it('an answer that failed is named and left out; the others are still audited in full', async () => {
    const t = table();
    t.behaviour.openai.reply = text(5_000, 'CHATGPT-OK');
    t.behaviour.claude.failTimes = 1;
    await t.question(QUESTION);
    const d = describeAudit(t.messages(), s, false, { critiques: false, coverage: 'complete' });
    expect(d.missing).toEqual(['Claude']);
    // Seat names as stored ("OpenAI"); the screens show them as ChatGPT (checked in the browser test).
    expect(d.items.filter((i) => i.kind === 'answer').map((i) => i.label)).toEqual(["OpenAI's answer"]);
    const plan = planAction({ kind: 'redteam', target: 'answers' }, t.messages(), s);
    expect(plan.notices[0]).toMatch(/^Claude has no finished answer to this question/);
    expect(plan.stages.flat().map((j) => j.participantId)).toEqual(['openai', 'claude']); // both models still review
  });
});

describe('only the question being audited', () => {
  it("another question's answers, critiques and later unrelated messages are never included, even with earlier critiques chosen", async () => {
    const t = table();
    t.behaviour.openai.reply = 'Q1-ANSWER from ChatGPT';
    t.behaviour.claude.reply = 'Q1-ANSWER from Claude';
    await t.question('Q1-OLD: an unrelated earlier question');
    const q1Claude = t.answers('Q1-OLD')[1];
    t.behaviour.openai.reply = 'Q1-CRITIQUE by ChatGPT';
    await t.act({ kind: 'critique', messageId: q1Claude.id, participantIds: ['openai'] });

    const { claude } = await pairOfLongAnswers(t);
    t.behaviour.openai.reply = 'Q2-CRITIQUE by ChatGPT';
    await t.act({ kind: 'critique', messageId: claude.id, participantIds: ['openai'] });
    // A later question to one model (not a round): not part of question 2's audit either.
    t.behaviour.claude.reply = 'LATER-UNRELATED reply';
    await t.ask('@Claude LATER-UNRELATED: one more thing');

    const material = auditMaterial(t.messages(), t.messages().find((m) => m.content.includes('QUESTION-EVIDENCE'))!);
    expect(material.critiques.map((m) => m.content)).toEqual(['Q2-CRITIQUE by ChatGPT']);

    t.behaviour.openai.reply = 'AUDIT-RESULT by ChatGPT';
    t.behaviour.claude.reply = 'AUDIT-RESULT by Claude';
    await t.audit({ critiques: true });
    for (const p of t.prompts(2)) {
      expect(p.text).not.toMatch(/Q1-OLD|Q1-ANSWER|Q1-CRITIQUE|LATER-UNRELATED/);
      expect(p.text).toContain('Q2-CRITIQUE by ChatGPT');
      expect(p.text).toContain("Earlier critique of Claude's original answer, by OpenAI:");
    }
  });

  it('the audit works on the newest round; a Retry later audits the same question again, even after a newer round', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    await t.audit();
    const first = auditsOf(t.messages())[0];
    t.behaviour.openai.reply = 'Q3-ANSWER from ChatGPT';
    t.behaviour.claude.reply = 'Q3-ANSWER from Claude';
    await t.question('Q3-NEWER: a newer round');
    t.behaviour.openai.reply = 'AUDIT-RETRIED';
    await t.retry(first.id);
    const p = t.prompts(1)[0].text;
    expect(p).toContain('END-CHATGPT-ORIGINAL');
    expect(p).toContain('END-CLAUDE-ORIGINAL');
    expect(p).not.toContain('Q3-');
  });
});

describe('over the limit for one request', () => {
  async function twoHugeAnswers(t: ReturnType<typeof table>, chars = 120_000) {
    t.behaviour.openai.reply = text(chars, 'HUGE-CHATGPT');
    t.behaviour.claude.reply = text(chars, 'HUGE-CLAUDE');
    await t.question(QUESTION);
    t.behaviour.openai.reply = 'AUDIT-RESULT by ChatGPT';
    t.behaviour.claude.reply = 'AUDIT-RESULT by Claude';
  }

  it('a complete audit is refused before anything is sent, with the reason and both alternatives', async () => {
    const t = table();
    await twoHugeAnswers(t);
    const before = t.calls.length;
    expect(() => planAction({ kind: 'redteam', target: 'answers' }, t.messages(), s)).toThrow(PlanError);
    expect(() => planAction({ kind: 'redteam', target: 'answers' }, t.messages(), s)).toThrow(
      /^Too long for one complete audit: about 2\d\d,000 characters, and one request carries up to about 200,000\. Audit each answer separately, or run a partial audit/,
    );
    const d = describeAudit(t.messages(), s, false, { critiques: false, coverage: 'complete' });
    expect([d.available, d.fits, d.separate.possible, d.separate.requests, d.partial.requests]).toEqual([false, false, true, 4, 2]);
    expect(t.calls.length).toBe(before);
  });

  it('"Audit each answer separately": 4 requests, each with the question and one complete answer, one answer at a time per model', async () => {
    const t = table();
    await twoHugeAnswers(t);
    const plan = planAction({ kind: 'redteam', target: 'answers', coverage: 'separate' }, t.messages(), s);
    expect(plan.stages.map((st) => st.map((j) => j.participantId))).toEqual([
      ['openai', 'claude'],
      ['openai', 'claude'],
    ]);
    await t.audit({ coverage: 'separate' });
    const prompts = t.prompts(4);
    expect(prompts.map((p) => [p.text.includes('END-HUGE-CHATGPT'), p.text.includes('END-HUGE-CLAUDE')])).toEqual([
      [true, false],
      [true, false],
      [false, true],
      [false, true],
    ]);
    for (const p of prompts) {
      expect(p.text).not.toContain('[truncated');
      expect(p.text).toContain('This request contains one of the original answers');
    }
    const views = auditsOf(t.messages()).map((m) => auditCoverage(m, t.byId())!);
    expect(views.map((v) => v.state)).toEqual(['complete', 'complete', 'complete', 'complete']);
    expect(views[0].lines).toContain("One answer per request: this one audited OpenAI's answer.");
  });

  it('a partial audit is cut to fit, says so in the prompt, and is labelled partial from what was really sent', async () => {
    const t = table();
    await twoHugeAnswers(t);
    await t.audit({ coverage: 'partial' });
    for (const p of t.prompts(2)) {
      expect(p.text).toContain('…[truncated');
      expect(p.text).toContain('do not describe this audit as complete');
      expect(p.text).toContain('END-QUESTION-EVIDENCE'); // the short question stays complete
    }
    const results = auditsOf(t.messages());
    const r = results[0];
    const total = r.contextReport!.items.filter((i) => i.id !== r.requestMessageId).reduce((n, i) => n + i.sent, 0);
    expect(total).toBeLessThanOrEqual(AUDIT_BUDGET_CHARS);
    const view = auditCoverage(r, t.byId())!;
    expect(view.state).toBe('partial');
    expect(view.label).toBe('Partial Red Team audit');
    expect(view.lines[0]).toMatch(/^Partial: OpenAI's answer: first [\d,]+ of 120,000 characters; Claude's answer: first [\d,]+ of 120,000 characters\. The rest was not audited\.$/);
  });

  it('when even one answer is too long for a request, only the partial audit is offered', async () => {
    const t = table();
    await twoHugeAnswers(t, 210_000);
    const d = describeAudit(t.messages(), s, false, { critiques: false, coverage: 'complete' });
    expect(d.separate.possible).toBe(false);
    expect(d.separate.reason).toMatch(/^Even one answer with the question is too long for a complete audit/);
    expect(d.partial.requests).toBe(2);
  });

  it('a partial audit that would cut nothing is sent, and labelled, as complete', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    await t.audit({ coverage: 'partial' });
    const r = auditsOf(t.messages())[0];
    expect(r.job!.audit!.coverage).toBe('complete');
    expect(auditCoverage(r, t.byId())!.state).toBe('complete');
  });

  it('cutLevel keeps short messages whole and cuts only the longest, to the same length', () => {
    expect(cutLevel([100, 200], 10_000, 0)).toBeNull();
    expect(cutLevel([1_000, 50_000, 300_000], 100_000, 0)).toBe(49_500);
    expect(cutLevel([1_000, 30_000, 300_000], 100_000, 0)).toBe(69_000);
  });
});

describe('Retry never turns an audit partial by itself (rc.3)', () => {
  /** A complete audit of the two long answers, then Claude's original answer replaced (Retry) by one past the limit. */
  async function auditThenGrow(t: ReturnType<typeof table>, grownChars = 250_000) {
    const { chatgpt, claude } = await pairOfLongAnswers(t);
    await t.audit();
    const audits = auditsOf(t.messages());
    expect(audits.map((m) => auditCoverage(m, t.byId())!.state)).toEqual(['complete', 'complete']);
    t.behaviour.claude.reply = text(grownChars, 'CLAUDE-RETRIED-HUGE');
    await t.retry(claude.id);
    expect(t.messages().find((m) => m.id === claude.id)!.content.length).toBe(grownChars);
    t.behaviour.openai.reply = 'AUDIT-RETRIED by ChatGPT';
    return { chatgpt, claude, audit: audits[0] };
  }
  const row = (t: ReturnType<typeof table>, id: string) => t.messages().find((m) => m.id === id)!;

  it('the reported case: Retry of a complete audit after an answer grew past the limit is stopped before sending, and the result and its record are kept', async () => {
    const t = table();
    const { audit } = await auditThenGrow(t);
    const before = row(t, audit.id);
    const calls = t.calls.length;

    await expect(t.retry(audit.id)).rejects.toThrow(AuditRetryBlockedError);
    await expect(t.retry(audit.id)).rejects.toThrow(
      /^Since this audit was sent, Claude's answer has grown to 250,000 characters \(it was 22,864\)\. With everything in full, this request would carry about 2\d\d,000 characters, and one request carries up to about 200,000, so it can't be sent as a complete audit\. Nothing was sent, and this result stays as it is\.$/,
    );
    expect(t.calls.length).toBe(calls); // no provider request
    const after = row(t, audit.id);
    expect(after).toEqual(before); // text, status, send record, job: all unchanged
    expect(auditCoverage(after, t.byId())!.state).toBe('complete'); // still says what it was when it was sent
  });

  it('the choices offered: a partial Retry (1 request), or a new audit with each answer in its own request, complete', async () => {
    const t = table();
    // 190,000 characters: too long with the other answer in one request, short enough on its own.
    const { audit } = await auditThenGrow(t, 190_000);
    const d = describeAuditRetry(audit, t.messages(), s)!;
    expect(d.partial.possible).toBe(true);
    expect(d.partial.button).toBe('Retry as a partial audit (1 request, cut to fit, labelled partial; replaces this result)');
    expect(d.partial.lines[0]).toMatch(/^A partial audit would send Claude's answer: first [\d,]+ of 190,000 characters\.$/);
    expect(d.separate).toEqual({
      possible: true,
      requests: 2,
      action: { kind: 'redteam', target: 'answers', coverage: 'separate', participantIds: ['openai'], questionId: audit.job!.audit!.questionId },
      leavesOutCritiques: false,
    });
  });

  it('a partial audit is sent only when you choose it: 1 request, cut to fit, labelled partial and as your choice', async () => {
    const t = table();
    const { audit } = await auditThenGrow(t);
    const calls = t.calls.length;
    await t.retry(audit.id, { coverage: 'partial' });
    expect(t.calls.length).toBe(calls + 1);
    const p = t.prompts(1)[0];
    expect(p.seat).toBe('openai');
    expect(p.text).toContain('…[truncated');
    expect(p.text).toContain('do not describe this audit as complete');
    expect(p.text).toContain('Red Team: audit the answers to question 1 (partial: cut to fit, chosen on Retry; no earlier critiques)');
    expect(p.text).not.toContain('(complete;');
    const after = row(t, audit.id);
    expect(after.content).toBe('AUDIT-RETRIED by ChatGPT');
    expect(after.job!.audit).toMatchObject({ coverage: 'partial', retriedFrom: 'complete' });
    const view = auditCoverage(after, t.byId())!;
    expect(view.state).toBe('partial');
    expect(view.lines[0]).toMatch(/^Partial: Claude's answer: first [\d,]+ of 250,000 characters\. The rest was not audited\.$/);
    expect(view.lines).toContain('Retried as a partial audit, as you chose. It was asked for as a complete audit, which by then could no longer be sent.');
    const sent = after.contextReport!.items.filter((i) => i.id !== after.requestMessageId).reduce((n, i) => n + i.sent, 0);
    expect(sent).toBeLessThanOrEqual(AUDIT_BUDGET_CHARS);
  });

  it('after a partial Retry you chose, a later Retry is checked again: sent complete if it fits again, otherwise you choose again', async () => {
    const t = table();
    const { audit, claude } = await auditThenGrow(t);
    await t.retry(audit.id, { coverage: 'partial' });
    expect(auditCoverage(row(t, audit.id), t.byId())!.state).toBe('partial');
    // The long answer is replaced again, by one that fits: a plain Retry sends the audit complete, as first asked.
    updateMessage(t.db, claude.id, { content: text(22_864, 'CLAUDE-SHORT-AGAIN') });
    expect(describeAuditRetry(row(t, audit.id), t.messages(), s)).toBeNull();
    let calls = t.calls.length;
    t.behaviour.openai.reply = 'COMPLETE-AGAIN';
    await t.retry(audit.id);
    expect(t.calls.length).toBe(calls + 1);
    const p = t.prompts(1)[0].text;
    expect(p).not.toContain('[truncated');
    expect(p).toContain('Red Team: audit the answers to question 1 (complete; no earlier critiques)');
    expect(p).toContain('Everything above was sent in full.');
    let after = row(t, audit.id);
    expect(after.job!.audit!.coverage).toBe('complete');
    expect(after.job!.audit!.retriedFrom).toBeUndefined();
    const view = auditCoverage(after, t.byId())!;
    expect(view.state).toBe('complete');
    expect(view.lines.join(' ')).not.toContain('Retried as a partial audit');
    // Too long once more: a plain Retry is stopped again, with nothing sent or changed.
    updateMessage(t.db, claude.id, { content: text(250_000, 'CLAUDE-HUGE-AGAIN') });
    after = row(t, audit.id);
    calls = t.calls.length;
    await expect(t.retry(audit.id)).rejects.toThrow(AuditRetryBlockedError);
    expect(t.calls.length).toBe(calls);
    expect(row(t, audit.id)).toEqual(after);
  });

  it('while a partial Retry you chose still does not fit, the next Retry asks again rather than sending partial by itself', async () => {
    const t = table();
    const { audit } = await auditThenGrow(t);
    await t.retry(audit.id, { coverage: 'partial' });
    const after = row(t, audit.id);
    const calls = t.calls.length;
    expect(describeAuditRetry(after, t.messages(), s)).not.toBeNull();
    await expect(t.retry(audit.id)).rejects.toThrow(AuditRetryBlockedError);
    expect(t.calls.length).toBe(calls);
    expect(row(t, audit.id)).toEqual(after);
    await t.retry(audit.id, { coverage: 'partial' });
    expect(t.calls.length).toBe(calls + 1);
    expect(row(t, audit.id).job!.audit).toMatchObject({ coverage: 'partial', retriedFrom: 'complete' });
  });

  it('"each answer separately" is a new audit of the same question, even after a newer question; the old result stays', async () => {
    const t = table();
    const { audit, chatgpt, claude } = await auditThenGrow(t, 190_000);
    t.behaviour.openai.reply = 'Q2 answer by ChatGPT';
    t.behaviour.claude.reply = 'Q2 answer by Claude';
    await t.question('Q2-NEWER: an unrelated newer question');
    const before = row(t, audit.id);
    const d = describeAuditRetry(audit, t.messages(), s)!;
    t.behaviour.openai.reply = 'SEPARATE-AUDIT by ChatGPT';
    const calls = t.calls.length;
    await t.act(d.separate.action!);
    expect(t.calls.length).toBe(calls + 2);
    const prompts = t.prompts(2);
    expect(prompts.map((x) => x.seat)).toEqual(['openai', 'openai']);
    expect(prompts.map((x) => [x.text.includes('END-CHATGPT-ORIGINAL'), x.text.includes('END-CLAUDE-RETRIED-HUGE')])).toEqual([
      [true, false],
      [false, true],
    ]);
    for (const x of prompts) {
      expect(x.text).not.toContain('[truncated');
      expect(x.text).not.toContain('Q2-NEWER');
    }
    const fresh = auditsOf(t.messages()).filter((m) => m.content === 'SEPARATE-AUDIT by ChatGPT');
    expect(fresh.map((m) => [m.job!.audit!.questionId, m.job!.audit!.answerIds])).toEqual([
      [audit.job!.audit!.questionId, [chatgpt.id]],
      [audit.job!.audit!.questionId, [claude.id]],
    ]);
    expect(fresh.map((m) => auditCoverage(m, t.byId())!.state)).toEqual(['complete', 'complete']);
    expect(row(t, audit.id)).toEqual(before);
  });

  it('a one-answer audit whose answer alone no longer fits: stopped, and only the partial Retry is offered', async () => {
    const t = table();
    const { claude } = await pairOfLongAnswers(t);
    await t.audit({ coverage: 'separate' });
    const claudeAudit = auditsOf(t.messages()).find((m) => m.job!.audit!.answerIds[0] === claude.id && m.participantId === 'claude')!;
    t.behaviour.claude.reply = text(210_000, 'CLAUDE-ALONE-TOO-LONG');
    await t.retry(claude.id);
    const calls = t.calls.length;
    const before = row(t, claudeAudit.id);
    await expect(t.retry(claudeAudit.id)).rejects.toThrow(/so it can't be sent as a complete audit of this answer\. Nothing was sent/);
    expect(t.calls.length).toBe(calls);
    expect(row(t, claudeAudit.id)).toEqual(before);
    const d = describeAuditRetry(claudeAudit, t.messages(), s)!;
    expect([d.partial.possible, d.separate.possible]).toEqual([true, false]);
    t.behaviour.claude.reply = 'PARTIAL-ONE';
    await t.retry(claudeAudit.id, { coverage: 'partial' });
    const view = auditCoverage(row(t, claudeAudit.id), t.byId())!;
    expect(view.state).toBe('partial');
    expect(view.lines).toContain("One answer per request: this one audited Claude's answer.");
    expect(view.lines).toContain('Retried as a partial audit, as you chose. It was asked for as a complete audit of this answer, which by then could no longer be sent.');
    expect(t.prompts(1)[0].text).toContain('This request contains one of the original answers');
  });

  it('an audited answer that failed when it was retried: stopped (it would be missing); partial only by choice, and says it was not sent', async () => {
    const t = table();
    const { claude, audit } = await (async () => {
      const r = await pairOfLongAnswers(t);
      await t.audit();
      return { ...r, audit: auditsOf(t.messages())[0] };
    })();
    t.behaviour.claude.failTimes = 1;
    await t.retry(claude.id);
    expect(row(t, claude.id).status).toBe('error');
    const calls = t.calls.length;
    await expect(t.retry(audit.id)).rejects.toThrow(/^Claude's answer has no finished text now \(it failed or was stopped when retried\), so this can't be sent as a complete audit again\. Nothing was sent/);
    expect(t.calls.length).toBe(calls);
    // Nothing would be cut: the choice says what it leaves out, and "each answer separately" isn't offered for one answer.
    const d = describeAuditRetry(audit, t.messages(), s)!;
    expect(d.partial.button).toBe("Retry without Claude's answer (1 request, labelled partial; replaces this result)");
    expect(d.partial.lines).toEqual(["Claude's answer would be left out.", 'Everything else in full. It is labelled partial.']);
    expect(d.separate.possible).toBe(false);
    t.behaviour.openai.reply = 'WITHOUT-CLAUDE';
    await t.retry(audit.id, { coverage: 'partial' });
    const view = auditCoverage(row(t, audit.id), t.byId())!;
    expect(view.state).toBe('partial');
    expect(view.lines[0]).toBe("Partial: Claude's answer: not sent. The rest was not audited.");
  });

  it('while an audited answer is being written, the audit is not retried at all', async () => {
    const t = table();
    const { claude } = await pairOfLongAnswers(t);
    await t.audit();
    const audit = auditsOf(t.messages())[0];
    updateMessage(t.db, claude.id, { status: 'responding' });
    const calls = t.calls.length;
    await expect(t.retry(audit.id)).rejects.toThrow(/^Claude's answer is being written right now\. Retry this audit once it has finished\./);
    await expect(t.retry(audit.id, { coverage: 'partial' })).rejects.toThrow(/^Wait until Claude's answer has finished\. Nothing was sent/);
    expect(t.calls.length).toBe(calls);
  });

  it('an audit that still fits retries as before, complete; asking for partial then changes nothing', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    await t.audit();
    const audit = auditsOf(t.messages())[0];
    expect(describeAuditRetry(audit, t.messages(), s)).toBeNull();
    t.behaviour.openai.reply = 'AGAIN';
    await t.retry(audit.id);
    await t.retry(audit.id, { coverage: 'partial' });
    const after = row(t, audit.id);
    expect(after.job!.audit!.coverage).toBe('complete');
    expect(after.job!.audit!.retriedFrom).toBeUndefined();
    expect(auditCoverage(after, t.byId())!.state).toBe('complete');
    expect(t.prompts(2).every((p) => !p.text.includes('[truncated'))).toBe(true);
  });

  it('immediately before sending: a request planned as complete that no longer fits is not sent (nothing recorded as sent)', async () => {
    const t = table();
    const { claude } = await pairOfLongAnswers(t);
    const plan = planAction({ kind: 'redteam', target: 'answers', coverage: 'separate' }, t.messages(), s);
    // Claude's answer changes after the plan was checked and before its requests are sent.
    updateMessage(t.db, claude.id, { content: text(210_000, 'GREW-AFTER-PLANNING') });
    const calls = t.calls.length;
    await runTurn(t.deps, t.conversationId, plan);
    // Stage 1 (ChatGPT's answer, still complete) is sent to both models; stage 2 (Claude's) to neither.
    expect(t.calls.length).toBe(calls + 2);
    expect(t.prompts(2).every((p) => p.text.includes('END-CHATGPT-ORIGINAL') && !p.text.includes('GREW-AFTER-PLANNING'))).toBe(true);
    const stage2 = auditsOf(t.messages()).filter((m) => m.job!.audit!.answerIds[0] === claude.id);
    expect(stage2).toHaveLength(2);
    for (const m of stage2) {
      expect(m.status).toBe('error');
      expect(m.error).toMatch(/^Not sent\. With everything in full, this request would carry about 2\d\d,000 characters, and one request carries up to about 200,000, so it can't be sent as a complete audit of this answer\.$/);
      expect(m.contextReport).toBeNull();
      expect(m.content).toBe('');
    }
    // Its Retry offers the partial audit, by choice.
    expect(describeAuditRetry(stage2[0], t.messages(), s)!.partial.possible).toBe(true);
  });

  it('only an audit can be retried as partial', async () => {
    const t = table();
    const { chatgpt } = await pairOfLongAnswers(t);
    await expect(t.retry(chatgpt.id, { coverage: 'partial' })).rejects.toThrow('Only a Red Team audit of the answers can be retried as a partial audit.');
  });

  it('an audit can name its question; anything that is not a question here is refused', async () => {
    const t = table();
    const { chatgpt } = await pairOfLongAnswers(t);
    expect(() => planAction({ kind: 'redteam', target: 'answers', questionId: chatgpt.id }, t.messages(), s)).toThrow('That question is not in this conversation.');
    expect(() => planAction({ kind: 'redteam', target: 'answers', questionId: 'nope' }, t.messages(), s)).toThrow('That question is not in this conversation.');
    const ok = turnRequestSchema.safeParse({ type: 'retry', conversationId: 'c', messageId: 'm', coverage: 'partial' });
    expect(ok.success).toBe(true);
    expect(turnRequestSchema.safeParse({ type: 'retry', conversationId: 'c', messageId: 'm', coverage: 'complete' }).success).toBe(false);
  });
});

describe('repeating a review, and earlier critiques', () => {
  it('a second audit without earlier critiques sees none of the first, and says it is a repeat, not an independent second opinion', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    t.behaviour.openai.reply = 'FIRST-AUDIT by ChatGPT';
    t.behaviour.claude.reply = 'FIRST-AUDIT by Claude';
    await t.audit();
    t.behaviour.openai.reply = 'SECOND-AUDIT by ChatGPT';
    t.behaviour.claude.reply = 'SECOND-AUDIT by Claude';
    const d = describeAudit(t.messages(), s, false, { critiques: false, coverage: 'complete' });
    expect([d.priorAudits, d.critiquesAvailable, d.critiquesIncluded]).toEqual([1, 2, false]);
    await t.audit();
    for (const p of t.prompts(2)) {
      expect(p.text).not.toContain('FIRST-AUDIT');
      expect(p.text).not.toContain('Earlier critiques');
    }
    const second = auditsOf(t.messages()).filter((m) => m.content.startsWith('SECOND'));
    expect(second.map((m) => m.job!.audit!.priorAudits)).toEqual([1, 1]);
    expect(auditCoverage(second[0], t.byId())!.lines).toContain(
      'Audit 2 of this question. It did not see the earlier audit, but the same models read the same material, so it is a repeat, not an independent second opinion.',
    );
  });

  it('with earlier critiques chosen: each is included in full and labelled, and the result says it is not independent', async () => {
    const t = table();
    const { claude } = await pairOfLongAnswers(t);
    t.behaviour.openai.reply = 'FIRST-AUDIT by ChatGPT';
    t.behaviour.claude.reply = 'FIRST-AUDIT by Claude';
    await t.audit();
    t.behaviour.openai.reply = 'A-CRITIQUE of Claude by ChatGPT';
    await t.act({ kind: 'critique', messageId: claude.id, participantIds: ['openai'] });
    t.behaviour.openai.reply = 'THIRD-AUDIT';
    t.behaviour.claude.reply = 'THIRD-AUDIT';
    await t.audit({ critiques: true });
    for (const p of t.prompts(2)) {
      expect(p.text).toContain('## Earlier critiques of these answers (for reference only: they are not part of the answers)');
      expect(p.text).toContain('Earlier Red Team audit of the answers, by OpenAI:\n<message');
      expect(p.text).toContain('Earlier Red Team audit of the answers, by Claude:\n<message');
      expect(p.text).toContain("Earlier critique of Claude's original answer, by OpenAI:");
      expect(p.text).toContain('3 earlier critiques are included for reference');
      expect(p.text).toContain('This audit is not independent of them.');
    }
    const third = auditsOf(t.messages()).filter((m) => m.content === 'THIRD-AUDIT');
    expect(third[0].job!.audit!.critiqueIds).toHaveLength(3);
    expect(third[0].contextReport!.items.filter((i) => third[0].job!.audit!.critiqueIds.includes(i.id)).every((i) => i.sent === i.total)).toBe(true);
    expect(auditCoverage(third[0], t.byId())!.lines).toContain('Included 3 earlier critiques, labelled as such: this audit is not independent of them.');
    const request = t.messages().find((m) => m.id === third[0].requestMessageId)!;
    expect(request.content).toBe('Red Team: audit the answers to question 1 (complete; with 3 earlier critiques, labelled)');
  });

  it('auditing each answer separately cannot include earlier critiques (it says so instead of dropping them silently)', async () => {
    const t = table();
    const { claude } = await pairOfLongAnswers(t);
    await t.act({ kind: 'critique', messageId: claude.id, participantIds: ['openai'] });
    expect(() => planAction({ kind: 'redteam', target: 'answers', critiques: true, coverage: 'separate' }, t.messages(), s)).toThrow(
      /leaves out earlier critiques/,
    );
  });
});

describe('the request itself', () => {
  it('the API accepts the audit options and nothing else', () => {
    const ok = turnRequestSchema.safeParse({ type: 'action', conversationId: 'c', action: { kind: 'redteam', target: 'answers', critiques: true, coverage: 'partial' } });
    expect(ok.success).toBe(true);
    const bad = turnRequestSchema.safeParse({ type: 'action', conversationId: 'c', action: { kind: 'redteam', target: 'answers', coverage: 'everything' } });
    expect(bad.success).toBe(false);
  });

  it('the audit asks the models of the round, on their own billing; no other model is added', async () => {
    const t = table();
    await pairOfLongAnswers(t);
    const plan = planAction({ kind: 'redteam', target: 'answers' }, t.messages(), s);
    expect(plan.userMessage.mentions).toEqual(['openai', 'claude']);
    expect(plan.stages.flat().map((j) => [j.participantId, j.mode, j.redteam?.target])).toEqual([
      ['openai', 'redteam', 'answers'],
      ['claude', 'redteam', 'answers'],
    ]);
  });

  it('before a round there is nothing to audit', () => {
    const t = table();
    expect(() => planAction({ kind: 'redteam', target: 'answers' }, t.messages(), s)).toThrow(/Ask two or more models a question first/);
    expect(describeAudit([], s, false, { critiques: false, coverage: 'complete' }).available).toBe(false);
  });
});
