import { beforeEach, describe, expect, it } from 'vitest';
import { buildContext, NEARBY_WINDOW } from '../src/lib/orchestration/context';
import { planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import type { JobSpec, Message } from '../src/lib/types';
import { modelMsg, resetSeq, settings, userMsg } from './helpers';

const s = settings();

function ctxFor(job: JobSpec, messages: Message[], request: Message | null, self: Message | null = null) {
  return buildContext({ job, messages, requestMessage: request, selfMessageId: self?.id ?? null, settings: s });
}

describe('buildContext', () => {
  beforeEach(resetSeq);

  it('independent answers never see sibling answers from the same round', () => {
    const q = userMsg('Pick A or B?');
    const plan = planMessageTurn({ text: q.content, messages: [], settings: s });
    // Simulate OpenAI finishing before Grok's context is built.
    const openaiDone = modelMsg('openai', 'SIBLING-SECRET A is best', { mode: 'independent', requestMessageId: q.id });
    const grokSelf = modelMsg('grok', '', { mode: 'independent', status: 'thinking', requestMessageId: q.id });
    const grokJob = plan.stages[0].find((j) => j.participantId === 'grok')!;
    const ctx = ctxFor(grokJob, [q, openaiDone, grokSelf], q, grokSelf);
    expect(ctx.prompt).not.toContain('SIBLING-SECRET');
    expect(ctx.includedMessageIds).toEqual([q.id]);
    expect(ctx.prompt).toContain('Pick A or B?');
    expect(ctx.system).toContain('You are Grok');
  });

  it('critique context separates the question, the answer under review and the request', () => {
    const q = userMsg('Which database?');
    const o = modelMsg('openai', 'Use Postgres.', { mode: 'independent', requestMessageId: q.id });
    const c = modelMsg('claude', 'CLAUDE-ANSWER Use SQLite.', { mode: 'independent', requestMessageId: q.id });
    const g = modelMsg('grok', 'Use DynamoDB.', { mode: 'independent', requestMessageId: q.id });
    const req = userMsg("@OpenAI critique Claude's answer");
    const history = [q, o, c, g];
    const plan = planMessageTurn({ text: req.content, messages: history, settings: s });
    const job = plan.stages[0][0];
    const self = modelMsg('openai', '', { status: 'thinking' });
    const ctx = ctxFor(job, [...history, req, self], req, self);
    expect(job.participantId).toBe('openai');
    expect(ctx.prompt).toContain('## Material under review');
    expect(ctx.prompt).toMatch(/Material under review\n<message ref="#\d+" author="Claude"[^>]*>\nCLAUDE-ANSWER/);
    expect(ctx.prompt).toContain("## The user's request to OpenAI\ncritique Claude's answer");
    expect(ctx.prompt).toContain('Critically evaluate the material under review from Claude');
    expect(ctx.includedMessageIds).toContain(c.id);
    expect(ctx.includedMessageIds).not.toContain(self.id);
    // The reviewed message appears once (in full), not duplicated in the nearby window.
    expect(ctx.prompt.match(/CLAUDE-ANSWER/g)).toHaveLength(1);
  });

  it('labels the model’s own earlier messages as "(you)"', () => {
    const q = userMsg('Q');
    const c = modelMsg('claude', 'my earlier view', { requestMessageId: q.id });
    const req = userMsg('@Claude why?');
    const plan = planMessageTurn({ text: req.content, messages: [q, c], settings: s });
    const ctx = ctxFor(plan.stages[0][0], [q, c, req], req);
    expect(ctx.prompt).toContain('author="Claude (you)"');
  });

  it('bounds the nearby window instead of sending the whole conversation', () => {
    const history: Message[] = [];
    for (let i = 0; i < 30; i++) history.push(i % 2 ? modelMsg('claude', `reply ${i}`) : userMsg(`@Claude msg ${i}`));
    const req = userMsg('@Grok thoughts?');
    const plan = planMessageTurn({ text: req.content, messages: history, settings: s });
    const ctx = ctxFor(plan.stages[0][0], [...history, req], req);
    // nearby window + the request itself
    expect(ctx.includedMessageIds.length).toBe(NEARBY_WINDOW + 1);
    expect(ctx.prompt).not.toContain('msg 0');
    expect(ctx.prompt).toContain('reply 29');
  });

  it('always includes explicitly referenced messages even when outside the window', () => {
    const early = modelMsg('openai', 'EARLY-OPENAI-POINT');
    const history: Message[] = [early];
    for (let i = 0; i < 20; i++) history.push(modelMsg('claude', `filler ${i}`));
    const req = userMsg("@Grok what about OpenAI's point?");
    const job: JobSpec = { ...planMessageTurn({ text: req.content, messages: history, settings: s }).stages[0][0], referencedMessageIds: [early.id] };
    const ctx = ctxFor(job, [...history, req], req);
    expect(ctx.prompt).toContain('EARLY-OPENAI-POINT');
    expect(ctx.includedMessageIds).toContain(early.id);
  });

  it('debate context contains the question, own answer and the others', () => {
    const q = userMsg('ORIGINAL-Q');
    const o = modelMsg('openai', 'OPENAI-A', { mode: 'independent', requestMessageId: q.id });
    const c = modelMsg('claude', 'CLAUDE-B', { mode: 'independent', requestMessageId: q.id });
    const g = modelMsg('grok', 'GROK-C', { mode: 'independent', requestMessageId: q.id });
    const history = [q, o, c, g];
    const job = planAction({ kind: 'debate' }, history, s).stages[0].find((j) => j.participantId === 'grok')!;
    const act = userMsg('Debate — Round 2', { mode: 'action' });
    const ctx = ctxFor(job, [...history, act], act);
    expect(ctx.prompt).toMatch(/## Original question\n[\s\S]*ORIGINAL-Q/);
    expect(ctx.prompt).toMatch(/## Your previous answer\n<message[^>]*author="Grok \(you\)"[^>]*>\nGROK-C/);
    expect(ctx.prompt).toMatch(/## Other members' answers[\s\S]*OPENAI-A[\s\S]*CLAUDE-B/);
    expect(ctx.prompt).toContain('Has your position changed?');
  });

  it('chairman synthesis sees the full discussion and does not count votes', () => {
    const q = userMsg('Q');
    const o = modelMsg('openai', 'OA', { mode: 'independent', requestMessageId: q.id });
    const c = modelMsg('claude', 'CB', { mode: 'independent', requestMessageId: q.id });
    const g = modelMsg('grok', 'GC', { mode: 'independent', requestMessageId: q.id });
    const f = userMsg('@Claude follow-up question');
    const c2 = modelMsg('claude', 'CLAUDE-FOLLOWUP');
    const history = [q, o, c, g, f, c2];
    const job = planAction({ kind: 'synthesize' }, history, s).stages[0][0];
    const act = userMsg('Synthesis', { mode: 'action' });
    const ctx = ctxFor(job, [...history, act], act);
    for (const m of history) expect(ctx.includedMessageIds).toContain(m.id);
    expect(ctx.prompt).toContain('## Consensus');
    expect(ctx.prompt).toContain('do not count votes');
    expect(ctx.system).toContain('Chairman seat');
  });

  it('a chairman stage after members receives their fresh outputs', () => {
    const req = userMsg('@Table @Chairman decide');
    const o = modelMsg('openai', 'FRESH-OPENAI', { requestMessageId: req.id });
    const c = modelMsg('claude', 'FRESH-CLAUDE', { requestMessageId: req.id });
    const plan = planMessageTurn({ text: req.content, messages: [], settings: s });
    const chairJob: JobSpec = { ...plan.stages[1][0], referencedMessageIds: [o.id, c.id] };
    const ctx = ctxFor(chairJob, [req, o, c], req);
    expect(ctx.prompt).toContain('FRESH-OPENAI');
    expect(ctx.prompt).toContain('FRESH-CLAUDE');
  });

  it('handoff reply shows the question from the asking member', () => {
    const q = userMsg('@OpenAI ask Claude why he believes that');
    const ask = modelMsg('openai', 'Claude, why X?', { mode: 'handoff', requestMessageId: q.id });
    const plan = planMessageTurn({ text: q.content, messages: [], settings: s });
    const job: JobSpec = { ...plan.stages[1][0], referencedMessageIds: [ask.id] };
    const ctx = ctxFor(job, [q, ask], q);
    expect(job.participantId).toBe('claude');
    expect(ctx.prompt).toContain('## Question from OpenAI');
    expect(ctx.prompt).toContain('Claude, why X?');
  });
});
