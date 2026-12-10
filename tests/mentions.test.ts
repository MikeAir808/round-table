import { describe, expect, it } from 'vitest';
import { parseMentions, resolveRouting } from '../src/lib/orchestration/mentions';
import { settings } from './helpers';

const s = settings();
const route = (text: string, opts = {}) => resolveRouting(parseMentions(text, s), s, opts);

describe('parseMentions', () => {
  it('addresses a single seat, case-insensitively', () => {
    const p = parseMentions('@claude what do you think?', s);
    expect(p.targets).toEqual(['claude']);
    expect(p.cleanText).toBe('what do you think?');
  });

  it('addresses multiple seats in order and de-duplicates', () => {
    const p = parseMentions('@Grok @Claude @grok weigh in', s);
    expect(p.targets).toEqual(['grok', 'claude']);
    expect(p.cleanText).toBe('weigh in');
  });

  it('resolves aliases and handles (GPT, xAI, Anthropic)', () => {
    expect(parseMentions('@GPT hi', s).targets).toEqual(['openai']);
    expect(parseMentions('@xAI hi', s).targets).toEqual(['grok']);
    expect(parseMentions('@Anthropic hi', s).targets).toEqual(['claude']);
  });

  it('treats possessive mentions as references, not addresses', () => {
    const p = parseMentions("@Claude critique @OpenAI's last answer", s);
    expect(p.targets).toEqual(['claude']);
    expect(p.possessiveRefs).toEqual(['openai']);
    expect(p.cleanText).toBe("critique OpenAI's last answer");
  });

  it('handles curly apostrophes in possessives', () => {
    const p = parseMentions('@Grok review @Claude’s answer', s);
    expect(p.targets).toEqual(['grok']);
    expect(p.possessiveRefs).toEqual(['claude']);
  });

  it('recognises @Table synonyms and @Chairman', () => {
    for (const t of ['@Table', '@all', '@Everyone', '@council']) expect(parseMentions(`${t} go`, s).table).toBe(true);
    expect(parseMentions('@Chairman summarize', s).chairman).toBe(true);
    expect(parseMentions('@chair summarize', s).chairman).toBe(true);
  });

  it('ignores emails and words containing @', () => {
    const p = parseMentions('email me at mike@claude.com or foo@grok', s);
    expect(p.targets).toEqual([]);
    expect(p.unknown).toEqual([]);
  });

  it('does not match a handle that is a prefix of a longer word', () => {
    const p = parseMentions('@Claudette hello', s);
    expect(p.targets).toEqual([]);
    expect(p.unknown).toEqual(['Claudette']);
  });

  it('keeps inner mentions as readable names', () => {
    const p = parseMentions('@Claude do you agree with @Grok here?', s);
    expect(p.targets).toEqual(['claude', 'grok']);
    expect(p.cleanText).toBe('do you agree with Grok here?');
  });

  it('supports custom multi-word aliases', () => {
    const custom = settings();
    custom.participants[0].displayName = 'Astra Prime';
    expect(parseMentions('@Astra Prime thoughts?', custom).targets).toEqual(['openai']);
    expect(parseMentions('@astra prime thoughts?', custom).cleanText).toBe('thoughts?');
  });
});

describe('resolveRouting', () => {
  it('Ask One: only the mentioned seat', () => {
    expect(route('@Claude explain this').members).toEqual(['claude']);
  });

  it('Ask Some: only the mentioned seats, in council order', () => {
    const r = route('@Grok @Claude weigh in');
    expect(r.members).toEqual(['claude', 'grok']);
    expect(r.chairman).toBe(false);
  });

  it('Ask All: @Table calls every enabled seat', () => {
    expect(route('@Table what does everyone think?').members).toEqual(['openai', 'claude', 'grok']);
  });

  it('no mention defaults to the whole table (Convene)', () => {
    const r = route('What architecture should I use?');
    expect(r.members).toEqual(['openai', 'claude', 'grok']);
    expect(r.defaulted).toBe('table');
  });

  it('no mention while replying defaults to the replied-to author only', () => {
    const r = route('why?', { replyToParticipantId: 'grok' });
    expect(r.members).toEqual(['grok']);
    expect(r.defaulted).toBe('reply');
  });

  it('@Chairman routes only to the current chairman', () => {
    const r = route('@Chairman summarize where we landed');
    expect(r.members).toEqual([]);
    expect(r.chairman).toBe(true);
    expect(r.chairmanId).toBe('openai');
  });

  it('@Chairman follows the chairman setting', () => {
    const s2 = settings({ chairmanId: 'claude' });
    const r = resolveRouting(parseMentions('@Chairman rule on this', s2), s2);
    expect(r.chairmanId).toBe('claude');
    expect(r.members).toEqual([]);
  });

  it('never routes to disabled seats and warns instead', () => {
    const s2 = settings();
    s2.participants.find((p) => p.id === 'grok')!.enabled = false;
    const r = resolveRouting(parseMentions('@Grok @Claude hi', s2), s2);
    expect(r.members).toEqual(['claude']);
    expect(r.warnings[0]).toMatch(/Grok is disabled/);
    const t = resolveRouting(parseMentions('@Table hi', s2), s2);
    expect(t.members).toEqual(['openai', 'claude']);
  });

  it('only-unknown mentions route to nobody (no silent broadcast)', () => {
    const r = route('@Gemini hello');
    expect(r.members).toEqual([]);
    expect(r.chairman).toBe(false);
    expect(r.warnings[0]).toMatch(/@Gemini/);
  });

  it('possessive-only mention does not address that seat', () => {
    const r = route("@Claude what do you make of @Grok's answer?");
    expect(r.members).toEqual(['claude']);
  });
});
