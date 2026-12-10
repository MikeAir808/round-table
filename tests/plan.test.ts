import { beforeEach, describe, expect, it } from 'vitest';
import { findAnchor, planAction, planMessageTurn, PlanError } from '../src/lib/orchestration/plan';
import type { Message } from '../src/lib/types';
import { modelMsg, resetSeq, settings, userMsg } from './helpers';

const s = settings();

/** A standard council conversation: convened question + one follow-up to Claude. */
function councilHistory() {
  resetSeq();
  const q = userMsg('Should I use architecture A or B?');
  const o = modelMsg('openai', 'OpenAI prefers A', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  const c = modelMsg('claude', 'Claude prefers B', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  const g = modelMsg('grok', 'Grok prefers A', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  const f = userMsg('@Claude why did you prefer B?', { mentions: ['claude'] });
  const c2 = modelMsg('claude', 'Because of X', { requestMessageId: f.id, roundId: 'r2' });
  return { q, o, c, g, f, c2, all: [q, o, c, g, f, c2] as Message[] };
}

const plan = (text: string, messages: Message[], extra = {}) => planMessageTurn({ text, messages, settings: s, ...extra });
const seats = (p: ReturnType<typeof plan>, stage = 0) => p.stages[stage].map((j) => j.participantId);

describe('planMessageTurn — routing', () => {
  beforeEach(resetSeq);

  it('Scenario 1: convening sends the question to every seat independently', () => {
    const p = plan('What architecture should I use for this app?', []);
    expect(p.stages).toHaveLength(1);
    expect(seats(p)).toEqual(['openai', 'claude', 'grok']);
    for (const j of p.stages[0]) {
      expect(j.mode).toBe('independent');
      expect(j.referencedMessageIds).toEqual([]);
    }
  });

  it('Scenario 2: @Claude only calls Claude', () => {
    const h = councilHistory();
    const p = plan('@Claude explain your database recommendation further.', h.all);
    expect(seats(p)).toEqual(['claude']);
    expect(p.stages[0][0].mode).toBe('directed');
  });

  it("Scenario 3: @OpenAI critique Claude's last answer references Claude's latest message", () => {
    const h = councilHistory();
    const p = plan("@OpenAI critique Claude's last answer.", h.all);
    expect(seats(p)).toEqual(['openai']);
    const job = p.stages[0][0];
    expect(job.mode).toBe('critique');
    expect(job.referencedMessageIds).toEqual([h.c2.id]);
  });

  it("references the initial answer when asked for Claude's initial answer", () => {
    const h = councilHistory();
    const p = plan("@OpenAI critique Claude's initial answer", h.all);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.c.id]);
  });

  it('Scenario 4: two seats, with OpenAI referenced but not called', () => {
    const h = councilHistory();
    const p = plan('@Claude @Grok do either of you disagree with OpenAI here?', h.all);
    expect(seats(p)).toEqual(['claude', 'grok']);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.o.id]);
    expect(p.userMessage.mentions).toEqual(['claude', 'grok']);
  });

  it('plural references ("either of them") gather the latest message from each other speaker', () => {
    const h = councilHistory();
    const p = plan('@Grok do you agree with either of them?', h.all);
    expect(seats(p)).toEqual(['grok']);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.o.id, h.c2.id]);
  });

  it('"break the tie" gathers the other positions', () => {
    const h = councilHistory();
    const p = plan('@Grok break the tie.', h.all);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.o.id, h.c2.id]);
  });

  it('"your previous answer" references the addressed seat itself', () => {
    const h = councilHistory();
    const p = plan('@Claude expand on your previous answer', h.all);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.c2.id]);
  });

  it('"the previous answer" references the latest answer', () => {
    const h = councilHistory();
    const p = plan('@Grok what do you think of the previous answer?', h.all);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.c2.id]);
  });

  it('compares two named members', () => {
    const h = councilHistory();
    const p = plan("@Grok compare Claude's answer with OpenAI's.", h.all);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.o.id, h.c2.id]);
  });

  it('Scenario 7: @Chairman calls only the chairman, with the whole discussion as material', () => {
    const h = councilHistory();
    const p = plan('@Chairman give me the strongest conclusion from this discussion.', h.all);
    expect(p.stages).toHaveLength(1);
    const job = p.stages[0][0];
    expect(job.participantId).toBe('openai');
    expect(job.role).toBe('chairman');
    expect(job.mode).toBe('chairman');
    expect(job.anchorMessageId).toBe(h.q.id);
    expect(job.referencedMessageIds).toEqual(expect.arrayContaining([h.o.id, h.c.id, h.g.id, h.c2.id]));
  });

  it('@Table @Chairman runs members first, then the chairman over their outputs', () => {
    const p = plan('@Table @Chairman what should we do?', []);
    expect(p.stages).toHaveLength(2);
    expect(seats(p, 0)).toEqual(['openai', 'claude', 'grok']);
    expect(p.stages[1][0].role).toBe('chairman');
    expect(p.stages[1][0].includePreviousStage).toBe(true);
  });

  it('replying with no mention asks only the author of the replied-to message', () => {
    const h = councilHistory();
    const p = plan('Can you give an example?', h.all, { parentMessageId: h.g.id });
    expect(seats(p)).toEqual(['grok']);
    expect(p.stages[0][0].parentMessageId).toBe(h.g.id);
    expect(p.stages[0][0].referencedMessageIds).toContain(h.g.id);
  });

  it('Scenario 5: Reply → Grok on a Claude message gives Grok the Claude message', () => {
    const h = councilHistory();
    const p = plan('@Grok thoughts on this?', h.all, { parentMessageId: h.c.id });
    expect(seats(p)).toEqual(['grok']);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.c.id]);
    expect(p.userMessage.parentMessageId).toBe(h.c.id);
  });

  it('handoff: "@OpenAI ask Claude why…" is exactly one model-to-model turn', () => {
    const h = councilHistory();
    const p = plan('@OpenAI ask Claude why he believes that.', h.all);
    expect(p.stages).toHaveLength(2);
    expect(p.stages[0].map((j) => [j.participantId, j.mode])).toEqual([['openai', 'handoff']]);
    expect(p.stages[1].map((j) => [j.participantId, j.mode])).toEqual([['claude', 'handoff_reply']]);
    expect(p.stages[1][0].includePreviousStage).toBe(true);
  });

  it('refuses to broadcast when only unknown handles are mentioned', () => {
    expect(() => plan('@Gemini hello', [])).toThrow(PlanError);
  });

  it('does not treat a convened follow-up with references as independent', () => {
    const h = councilHistory();
    const p = plan("@Table what do you make of Claude's point?", h.all);
    expect(p.stages[0].every((j) => j.mode === 'directed')).toBe(true);
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.c2.id]);
  });
});

describe('planAction', () => {
  beforeEach(resetSeq);

  it('finds the anchor question of the latest convened round', () => {
    const h = councilHistory();
    expect(findAnchor(h.all)?.id).toBe(h.q.id);
  });

  it('Scenario 6: DEBATE gives each seat its own answer and the others', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'debate' }, h.all, s);
    const jobs = p.stages[0];
    expect(jobs.map((j) => j.participantId)).toEqual(['openai', 'claude', 'grok']);
    const claude = jobs.find((j) => j.participantId === 'claude')!;
    // Debates build on independent/debate answers, not on directed follow-ups.
    expect(claude.debate?.ownMessageId).toBe(h.c.id);
    expect(claude.debate?.otherMessageIds).toEqual([h.o.id, h.g.id]);
    expect(claude.roundLabel).toBe('Debate — Round 2');
    expect(claude.anchorMessageId).toBe(h.q.id);
  });

  it('subsequent debate rounds build on the latest round', () => {
    const h = councilHistory();
    const job = (pid: string) => ({ ...planAction({ kind: 'debate' }, h.all, s).stages[0].find((j) => j.participantId === pid)! });
    const d = ['openai', 'claude', 'grok'].map((pid) => modelMsg(pid, `${pid} round 2`, { mode: 'debate', job: job(pid) }));
    const p = planAction({ kind: 'debate' }, [...h.all, ...d], s);
    expect(p.roundLabel).toBe('Debate — Round 3');
    const grok = p.stages[0].find((j) => j.participantId === 'grok')!;
    expect(grok.debate?.ownMessageId).toBe(d[2].id);
    expect(grok.debate?.otherMessageIds).toEqual([d[0].id, d[1].id]);
  });

  it('a failed member sits out the debate and is reported missing', () => {
    resetSeq();
    const q = userMsg('Question?');
    const o = modelMsg('openai', 'A', { mode: 'independent', requestMessageId: q.id });
    const c = modelMsg('claude', 'B', { mode: 'independent', requestMessageId: q.id });
    const g = modelMsg('grok', '', { mode: 'independent', requestMessageId: q.id, status: 'error', error: 'boom' });
    const p = planAction({ kind: 'debate' }, [q, o, c, g], s);
    expect(p.stages[0].map((j) => j.participantId)).toEqual(['openai', 'claude']);
    expect(p.stages[0][0].missingParticipantIds).toEqual(['grok']);
    expect(p.notices[0]).toMatch(/Grok/);
  });

  it('debate requires a convened round', () => {
    expect(() => planAction({ kind: 'debate' }, [], s)).toThrow(PlanError);
  });

  it('SYNTHESIZE sends the discussion to the chairman only', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'synthesize' }, h.all, settings({ chairmanId: 'grok' }));
    expect(p.stages[0]).toHaveLength(1);
    expect(p.stages[0][0].participantId).toBe('grok');
    expect(p.stages[0][0].mode).toBe('synthesis');
    expect(p.stages[0][0].referencedMessageIds).toEqual([h.o.id, h.c.id, h.g.id, h.c2.id]);
  });

  it('CONSENSUS and FINAL VERDICT use their own modes', () => {
    const h = councilHistory();
    expect(planAction({ kind: 'consensus' }, h.all, s).stages[0][0].mode).toBe('consensus');
    expect(planAction({ kind: 'verdict' }, h.all, s).stages[0][0].mode).toBe('verdict');
  });

  it('Scenario 8: RED TEAM a response asks the other seats and references that response', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'redteam', target: 'message', messageId: h.c.id }, h.all, s);
    expect(p.stages[0].map((j) => j.participantId)).toEqual(['openai', 'grok']);
    for (const j of p.stages[0]) {
      expect(j.referencedMessageIds).toEqual([h.c.id]);
      expect(j.redteam).toEqual({ target: 'message', targetMessageId: h.c.id });
    }
  });

  it('RED TEAM the idea asks everyone', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'redteam', target: 'idea' }, h.all, s);
    expect(p.stages[0].map((j) => j.participantId)).toEqual(['openai', 'claude', 'grok']);
    expect(p.stages[0][0].anchorMessageId).toBe(h.q.id);
  });

  it('Critique → OpenAI calls exactly the chosen seat with the message attached', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'critique', messageId: h.c.id, participantIds: ['openai'] }, h.all, s);
    expect(p.stages[0]).toHaveLength(1);
    expect(p.stages[0][0]).toMatchObject({ participantId: 'openai', mode: 'critique', referencedMessageIds: [h.c.id], parentMessageId: h.c.id });
  });

  it('Send to Chairman reviews one message with the chairman', () => {
    const h = councilHistory();
    const p = planAction({ kind: 'chairman_review', messageId: h.g.id }, h.all, s);
    expect(p.stages[0][0]).toMatchObject({ participantId: 'openai', role: 'chairman', mode: 'review', referencedMessageIds: [h.g.id] });
  });

  it('refuses to critique a failed message', () => {
    resetSeq();
    const bad = modelMsg('grok', '', { status: 'error' });
    expect(() => planAction({ kind: 'critique', messageId: bad.id, participantIds: ['claude'] }, [bad], s)).toThrow(PlanError);
  });
});
