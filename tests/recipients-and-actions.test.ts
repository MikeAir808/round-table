/**
 * The recipient picker vs typed @mentions, request previews, and the council /
 * response action descriptions. Everything is checked against the real
 * planners (planMessageTurn / planAction) — no model is called.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { withAvailability } from '../src/lib/council/availability';
import { COUNCIL_ACTION_MEANINGS, describeCouncilActions, describeResponseActions } from '../src/lib/orchestration/action-info';
import { planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import {
  mentionTokenFor,
  previewRecipients,
  recipientChips,
  sendLabel,
  stripAddressing,
  toggleChip,
  typedRecipients,
  type RecipientSelection,
} from '../src/lib/orchestration/recipients';
import type { ConnectionStatus, CouncilSettings, Message } from '../src/lib/types';
import { modelMsg, resetSeq, settings, userMsg } from './helpers';

const s = settings({ chairmanId: 'openai' });

const conn = (id: ConnectionStatus['id'], state: ConnectionStatus['state']): ConnectionStatus => ({
  id,
  name: id,
  providerId: id === 'chatgpt' ? 'openai' : id === 'claude-code' ? 'anthropic' : 'xai',
  state,
  detail: `${id} detail`,
  support: 'documented',
  conflicts: [],
  checkedAt: new Date().toISOString(),
});
/** ChatGPT and Claude connected; Grok's experimental connection off. */
const partly = (base: CouncilSettings = s) =>
  withAvailability(base, {
    connections: [conn('chatgpt', 'connected'), conn('claude-code', 'connected'), { ...conn('grok-build', 'unavailable'), action: 'enable-experimental' }],
    apiKeys: {},
    mockMode: false,
  });

const preview = (text: string, selection: RecipientSelection | null, extra: { parentMessageId?: string; messages?: Message[]; settings?: CouncilSettings } = {}) =>
  previewRecipients({ text, selection, parentMessageId: extra.parentMessageId ?? null, messages: extra.messages ?? [], settings: extra.settings ?? s });

const ids = (p: ReturnType<typeof preview>) => p.recipients.map((r) => (r.chairman ? `chair:${r.id}` : r.id));

/** The plan the server will make for what is actually sent. */
const serverPlan = (p: ReturnType<typeof preview>, extra: { parentMessageId?: string; messages?: Message[]; settings?: CouncilSettings } = {}) =>
  planMessageTurn({ text: p.effectiveText, parentMessageId: extra.parentMessageId ?? null, messages: extra.messages ?? [], settings: extra.settings ?? s });

function convened() {
  resetSeq();
  const q = userMsg('Should I use architecture A or B?');
  const o = modelMsg('openai', 'OpenAI prefers A', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  const c = modelMsg('claude', 'Claude prefers B', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  const g = modelMsg('grok', 'Grok prefers A', { mode: 'independent', requestMessageId: q.id, roundId: 'r1' });
  return { q, o, c, g, all: [q, o, c, g] as Message[] };
}

describe('recipient picker without @mentions', () => {
  beforeEach(resetSeq);

  it('nothing picked: everyone answers, and the preview counts requests from the planner', () => {
    const p = preview('What should I do?', null);
    expect(p.source).toBe('default');
    expect(ids(p)).toEqual(['openai', 'claude', 'grok']);
    expect(p.requests).toBe(planMessageTurn({ text: 'What should I do?', messages: [], settings: s }).stages.flat().length);
    expect(sendLabel(p, s)).toBe('Ask everyone');
  });

  it('“Everyone” means only connected, switched-on members', () => {
    const eff = partly();
    const p = preview('What should I do?', { everyone: true, members: [], chairman: false }, { settings: eff });
    expect(ids(p)).toEqual(['openai', 'claude']);
    expect(p.requests).toBe(2);
    expect(p.plan!.notices.join(' ')).toMatch(/Grok was not asked/);
    const everyone = recipientChips(p, eff).find((c) => c.kind === 'everyone')!;
    expect(everyone.count).toBe(2);
  });

  it('picking one member sends exactly what typing that @mention would', () => {
    const p = preview('Explain your choice.', { everyone: false, members: ['claude'], chairman: false });
    expect(p.source).toBe('picker');
    expect(p.effectiveText).toBe('@Claude Explain your choice.');
    expect(ids(p)).toEqual(['claude']);
    expect(sendLabel(p, s)).toBe('Ask Claude');
    const typed = planMessageTurn({ text: '@Claude Explain your choice.', messages: [], settings: s });
    expect(serverPlan(p).stages.flat().map((j) => j.participantId)).toEqual(typed.stages.flat().map((j) => j.participantId));
  });

  it('several members, the Chairman alone, and everyone + Chairman', () => {
    expect(ids(preview('Q', { everyone: false, members: ['claude', 'grok'], chairman: false }))).toEqual(['claude', 'grok']);
    expect(sendLabel(preview('Q', { everyone: false, members: ['claude', 'grok'], chairman: false }), s)).toBe('Ask 2 members');
    const chair = preview('Q', { everyone: false, members: [], chairman: true });
    expect(ids(chair)).toEqual(['chair:openai']);
    expect(sendLabel(chair, s)).toBe('Ask the Chairman');
    const both = preview('Q', { everyone: true, members: [], chairman: true });
    expect(ids(both)).toEqual(['openai', 'claude', 'grok', 'chair:openai']);
    expect(both.requests).toBe(4);
    expect(sendLabel(both, s)).toBe('Ask everyone + Chairman');
  });

  it('picking Everyone adds nothing to the message (it is the default); when replying it adds @Table', () => {
    const p = preview('What now?', { everyone: true, members: [], chairman: false });
    expect(p.source).toBe('picker');
    expect(p.effectiveText).toBe('What now?');
    expect(ids(p)).toEqual(['openai', 'claude', 'grok']);
    const h = convened();
    const r = preview('What now?', { everyone: true, members: [], chairman: false }, { parentMessageId: h.c.id, messages: h.all });
    expect(r.effectiveText).toBe('@Table What now?');
    expect(ids(r)).toEqual(['openai', 'claude', 'grok']);
  });

  it('shows who would answer (and how many requests) before anything is typed', () => {
    const p = preview('', { everyone: false, members: ['grok'], chairman: false });
    expect(p.draft).toBe(true);
    expect(ids(p)).toEqual(['grok']);
    expect(p.requests).toBe(1);
    expect(p.effectiveText).toBe('');
  });

  it('replying with nothing picked asks the author; picking Everyone asks the whole table', () => {
    const h = convened();
    const reply = preview('Why?', null, { parentMessageId: h.c.id, messages: h.all });
    expect(reply.replyDefault).toBe(true);
    expect(ids(reply)).toEqual(['claude']);
    const all = preview('Why?', { everyone: true, members: [], chairman: false }, { parentMessageId: h.c.id, messages: h.all });
    expect(ids(all)).toEqual(['openai', 'claude', 'grok']);
  });

  it('works with display names that have spaces, and with aliases', () => {
    const renamed = settings({ chairmanId: 'openai' });
    renamed.participants.find((p) => p.id === 'claude')!.displayName = 'Claude Opus';
    expect(mentionTokenFor('claude', renamed)).toBe('Claude Opus');
    const p = preview('Hi', { everyone: false, members: ['claude'], chairman: false }, { settings: renamed });
    expect(ids(p)).toEqual(['claude']);
    expect(typedRecipients('@GPT and @ChatGPT, thoughts?', s)!.members).toEqual(['openai']);
  });
});

describe('typed @mentions and the picker together', () => {
  beforeEach(resetSeq);

  it('typed @mentions decide when nothing is picked (existing behaviour and aliases preserved)', () => {
    const p = preview('@Grok @Anthropic compare notes', null);
    expect(p.source).toBe('mentions');
    expect(ids(p)).toEqual(['claude', 'grok']);
    expect(p.effectiveText).toBe('@Grok @Anthropic compare notes');
  });

  it('a pick that names different people is a visible conflict — never a combination', () => {
    const p = preview('@Grok what do you think?', { everyone: false, members: ['claude'], chairman: false });
    expect(p.conflict).not.toBeNull();
    expect(sendLabel(p, s)).toBe('Choose recipients');
    // The two ways out each ask exactly one side — nobody extra.
    const typedWins = preview('@Grok what do you think?', null);
    expect(ids(typedWins)).toEqual(['grok']);
    const pickWins = preview(stripAddressing('@Grok what do you think?', s), { everyone: false, members: ['claude'], chairman: false });
    expect(pickWins.conflict).toBeNull();
    expect(ids(pickWins)).toEqual(['claude']);
  });

  it('a pick that matches the typed @mentions is not a conflict', () => {
    const p = preview('@Claude more detail please', { everyone: false, members: ['claude'], chairman: false });
    expect(p.conflict).toBeNull();
    expect(p.effectiveText).toBe('@Claude more detail please'); // not "@Claude @Claude …"
  });

  it('references are not addresses: “@Claude’s answer” leaves the pick in charge', () => {
    expect(typedRecipients("Do you agree with @Claude's answer?", s)).toBeNull();
    const p = preview("Do you agree with @Claude's answer?", { everyone: false, members: ['grok'], chairman: false });
    expect(p.conflict).toBeNull();
    expect(ids(p)).toEqual(['grok']);
  });

  it('stripAddressing keeps the sentence readable and references intact', () => {
    expect(stripAddressing('@Claude @Grok compare notes', s)).toBe('compare notes');
    expect(stripAddressing('What would @Grok say about @Claude’s plan?', s)).toBe('What would Grok say about @Claude’s plan?');
    expect(stripAddressing('Email me at a@b.com, @Gemini', s)).toBe('Email me at a@b.com, @Gemini');
  });

  it('a handoff keeps its label and order', () => {
    const p = preview('@OpenAI ask Claude why he prefers B', null, { messages: convened().all });
    expect(sendLabel(p, s)).toBe('OpenAI asks Claude');
    expect(ids(p)).toEqual(['openai', 'claude']);
  });
});

describe('recipient chips', () => {
  it('unavailable members are listed with the reason; switched-off members are not offered', () => {
    const base = settings({ chairmanId: 'openai' });
    base.participants.find((p) => p.id === 'grok')!.enabled = false;
    const eff = withAvailability(base, {
      connections: [conn('chatgpt', 'connected'), conn('claude-code', 'signin'), conn('grok-build', 'connected')],
      apiKeys: {},
      mockMode: false,
    });
    const chips = recipientChips(preview('Q', null, { settings: eff }), eff);
    expect(chips.map((c) => c.key)).toEqual(['everyone', 'openai', 'claude', 'chairman']);
    const claude = chips.find((c) => c.key === 'claude')!;
    expect(claude).toMatchObject({ available: false, selected: false });
    expect(claude.reason).toMatch(/^Sign-in required/);
  });

  it('a picked member who cannot answer is reported, not silently replaced', () => {
    const eff = partly();
    const p = preview('Q', { everyone: false, members: ['grok'], chairman: false }, { settings: eff });
    expect(p.plan).toBeNull();
    expect(p.error).toMatch(/Grok was not asked/);
    expect(p.requests).toBe(0);
  });

  it('an unavailable Chairman is explained', () => {
    const eff = withAvailability(settings({ chairmanId: 'claude' }), {
      connections: [conn('chatgpt', 'connected'), conn('claude-code', 'signin'), conn('grok-build', 'unavailable')],
      apiKeys: {},
      mockMode: false,
    });
    const chair = recipientChips(preview('Q', null, { settings: eff }), eff).find((c) => c.kind === 'chairman')!;
    expect(chair.available).toBe(false);
    expect(chair.reason).toMatch(/Chairman \(Claude\) can't be called/);
  });

  it('paid-API members are flagged', () => {
    const paid = settings({ chairmanId: 'openai' });
    paid.participants.find((p) => p.id === 'claude')!.billing = 'api';
    const chips = recipientChips(preview('Q', null, { settings: paid }), paid);
    expect(chips.find((c) => c.key === 'claude')!.paid).toBe(true);
    expect(chips.find((c) => c.key === 'openai')!.paid).toBe(false);
  });

  it('toggling: members and Everyone exclude each other; the Chairman toggles on its own; nothing picked = default', () => {
    let sel = toggleChip(null, { kind: 'member', id: 'claude' });
    expect(sel).toEqual({ everyone: false, members: ['claude'], chairman: false });
    sel = toggleChip(sel, { kind: 'member', id: 'grok' });
    expect(sel!.members).toEqual(['claude', 'grok']);
    sel = toggleChip(sel, { kind: 'everyone', id: null });
    expect(sel).toEqual({ everyone: true, members: [], chairman: false });
    sel = toggleChip(sel, { kind: 'chairman', id: 'openai' });
    expect(sel).toEqual({ everyone: true, members: [], chairman: true });
    sel = toggleChip(sel, { kind: 'member', id: 'openai' });
    expect(sel).toEqual({ everyone: false, members: ['openai'], chairman: true });
    sel = toggleChip(toggleChip(sel, { kind: 'member', id: 'openai' }), { kind: 'chairman', id: 'openai' });
    expect(sel).toBeNull();
  });
});

describe('council action descriptions (from planAction)', () => {
  beforeEach(resetSeq);

  it('before a convened round, every action explains why it is not available yet', () => {
    const userOnly = [userMsg('@Claude hello', { mentions: ['claude'] })];
    for (const d of describeCouncilActions(userOnly, s, false)) {
      expect(d.available).toBe(false);
      expect(d.reason).toMatch(/Ask two or more models a question first/);
    }
  });

  it('after a round: who answers and the request count match the planner exactly', () => {
    const h = convened();
    const list = describeCouncilActions(h.all, s, false);
    expect(list.map((d) => d.label)).toEqual(['Synthesize', 'Debate', 'Consensus', 'Red Team: challenge the idea', 'Final Verdict']);
    for (const d of list.filter((x) => x.available)) {
      const plan = planAction(d.action, h.all, s);
      expect(d.requests).toBe(plan.stages.flat().length);
      expect(d.recipients.map((r) => r.id)).toEqual(plan.stages.flat().map((j) => j.participantId));
    }
    const by = Object.fromEntries(list.map((d) => [d.key, d]));
    expect(by.synthesize).toMatchObject({ available: true, requests: 1 });
    expect(by.synthesize.recipients[0]).toMatchObject({ id: 'openai', chairman: true });
    expect(by.debate).toMatchObject({ available: true, requests: 3, roundLabel: 'Debate — Round 2' });
    expect(by.redteam).toMatchObject({ available: true, requests: 3 });
    expect(by.verdict.available).toBe(false);
    expect(by.verdict.reason).toMatch(/after a Debate round/);
    expect(by.consensus.meaning).toBe(COUNCIL_ACTION_MEANINGS.consensus.meaning);
  });

  it('Final Verdict becomes available after a debate round', () => {
    const h = convened();
    const d1 = modelMsg('openai', 'Still A', { mode: 'debate', roundId: 'r2' });
    const d2 = modelMsg('claude', 'Still B', { mode: 'debate', roundId: 'r2' });
    const verdict = describeCouncilActions([...h.all, d1, d2], s, false).find((d) => d.key === 'verdict')!;
    expect(verdict).toMatchObject({ available: true, requests: 1 });
  });

  it('an unconnected Chairman disables Chairman actions with the reason; a running turn disables everything', () => {
    const h = convened();
    const eff = withAvailability(settings({ chairmanId: 'claude' }), {
      connections: [conn('chatgpt', 'connected'), conn('claude-code', 'signin'), conn('grok-build', 'connected')],
      apiKeys: {},
      mockMode: false,
    });
    const syn = describeCouncilActions(h.all, eff, false).find((d) => d.key === 'synthesize')!;
    expect(syn.available).toBe(false);
    expect(syn.reason).toMatch(/Chairman \(Claude\) can't be called/);
    for (const d of describeCouncilActions(h.all, s, true)) expect(d.reason).toMatch(/Wait until the current answers finish/);
  });

  it('response actions: counts come from the planner, and “this response” differs from “the whole idea”', () => {
    const h = convened();
    const r = describeResponseActions(h.c, h.all, s, false);
    expect(r.critique.map((c) => [c.label, c.requests])).toEqual([
      ['OpenAI', 1],
      ['Grok', 1],
      ['All other members', 2],
    ]);
    const [thisOne, idea] = r.redteam;
    expect(thisOne.recipients.map((x) => x.id)).toEqual(['openai', 'grok']); // the other members
    expect(idea.recipients.map((x) => x.id)).toEqual(['openai', 'claude', 'grok']); // everyone
    expect(r.chairman).toMatchObject({ requests: 1, available: true });
    const failed = modelMsg('grok', '', { status: 'error' });
    expect(describeResponseActions(failed, [...h.all, failed], s, false).chairman.available).toBe(false);
  });
});
