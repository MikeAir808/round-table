/**
 * Cross-model reference resolution.
 *
 * Turns natural phrases ("critique Claude's last answer", "do you agree with
 * either of them?", "expand on your previous answer") plus structured signals
 * (reply-to, explicit ids from UI actions) into concrete message ids. The ids
 * are stored on the job, so a model receives exactly those messages (each up
 * to REFERENCE_CHARS; see context.ts), and a retry reuses the same material.
 *
 * Structured signals (reply-to, action buttons) always win; text heuristics
 * only add references, they never remove structured ones.
 */
import { namesFor } from '../council/defaults';
import type { CouncilSettings, Message } from '../types';
import type { ParsedMentions } from './mentions';

export const MAX_REFERENCES = 10;

export interface ReferenceInput {
  text: string;
  parsed: ParsedMentions;
  /** Conversation history before the new request, in order. */
  messages: Message[];
  settings: CouncilSettings;
  /** Seats that will answer this request. */
  targets: string[];
  parentMessageId?: string | null;
  explicitIds?: string[];
}

export interface ResolvedReferences {
  ids: string[];
  /** Human-readable reason per id (debugging / context panel). */
  reasons: Record<string, string>;
}

export function isUsable(m: Message): boolean {
  return m.authorType === 'model' && m.status === 'finished' && m.content.trim().length > 0;
}

const ORDINAL_FIRST = /\b(initial|first|original|opening)\b/i;
const PLURAL_GENERIC =
  /\b(both|either|all)\s+of\s+(you|them|their|your)\b|\btheir\s+(answers|arguments|responses|positions|views|points|takes)\b|\beveryone'?s\b|\beach\s+other\b|\bthe\s+others\b|\bother\s+(answers|models|members)\b|\bbreak\s+the\s+tie\b/i;
const SINGULAR_GENERIC =
  /\b(previous|last|latest|prior|preceding|above|that)\s+(answer|response|reply|message|point|argument|take|comment)\b|\bjust\s+said\b|\bthe\s+answer\s+above\b/i;
const YOUR_GENERIC = /\byour\s+(previous|last|latest|prior|earlier|initial|first|original)\s+(answer|response|reply|message|point|argument|take|recommendation)\b/i;

const CHAIRMAN_REF =
  /\bchair(?:man)?['’]s\b|\bthe\s+(?:synthesis|verdict|final\s+verdict|ruling|consensus\s+(?:analysis|map))\b/i;

const REFERRING_BEFORE =
  '(?:agree|agrees|agreeing|disagree|disagrees|side|sides|siding)\\s+with|(?:respond|responding|reply|replying|react|reacting|answer|answering)\\s+to|(?:critique|criticize|criticise|review|evaluate|assess|rebut|refute|challenge|counter|fact-check|check|question|address|build\\s+on|expand\\s+on|push\\s+back\\s+on)';
const REFERRING_AFTER =
  '(?:just\\s+)?(?:said|says|wrote|writes|argued|argues|suggested|suggests|proposed|proposes|thinks|thought|recommended|recommends|claimed|claims|answered|responded|meant|concluded|is\\s+(?:saying|arguing|suggesting|claiming))';

/**
 * Does `text` refer to the member called `name`? True for a possessive
 * ("Claude's"), a referring verb before it ("disagree with Claude",
 * "critique Grok"), or a speech verb after it ("what OpenAI said").
 */
export function refersTo(text: string, name: string): boolean {
  const n = escapeRegExp(name);
  const edge = '(?![A-Za-z0-9_])';
  const start = '(?:^|[^A-Za-z0-9_])';
  return (
    new RegExp(`${start}${n}['’]s${edge}`, 'i').test(text) ||
    new RegExp(`\\b(?:${REFERRING_BEFORE})\\s+(?:the\\s+)?@?${n}${edge}`, 'i').test(text) ||
    new RegExp(`${start}@?${n}\\s+${REFERRING_AFTER}\\b`, 'i').test(text)
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Remove addressed (non-possessive) @mentions so "@Claude" is not read as a reference to Claude. */
function stripAddresses(text: string, parsed: ParsedMentions): string {
  let out = text;
  for (const t of [...parsed.tokens].reverse()) {
    if (t.target && !t.possessive) out = out.slice(0, t.start) + ' '.repeat(t.end - t.start) + out.slice(t.end);
  }
  return out;
}

export function resolveReferences(input: ReferenceInput): ResolvedReferences {
  const { settings, messages, parsed, targets } = input;
  const usable = messages.filter(isUsable);
  const reasons: Record<string, string> = {};
  const add = (id: string | undefined | null, reason: string) => {
    if (!id || reasons[id]) return;
    reasons[id] = reason;
  };

  const latestBy = (pid: string) => [...usable].reverse().find((m) => m.participantId === pid);
  const firstInLatestCouncil = (pid: string) =>
    [...usable].reverse().find((m) => m.participantId === pid && m.mode === 'independent') ?? latestBy(pid);

  // 1. Structured references from the UI.
  const byId = new Map(messages.map((m) => [m.id, m]));
  if (input.parentMessageId && byId.has(input.parentMessageId)) add(input.parentMessageId, 'reply-to');
  for (const id of input.explicitIds ?? []) if (byId.has(id)) add(id, 'attached');

  // 2. Named references: "Claude's answer", "@OpenAI's response", "what Grok said",
  //    "disagree with OpenAI". A bare name ("Is GPT better than Anthropic?") is
  //    *not* a reference — it must be possessive or in a referring phrase.
  const scan = stripAddresses(input.text, parsed);
  const wantsFirst = ORDINAL_FIRST.test(scan);
  let named = 0;
  for (const p of settings.participants) {
    const mentioned = parsed.possessiveRefs.includes(p.id) || namesFor(p).some((name) => refersTo(scan, name));
    if (!mentioned) continue;
    const msg = wantsFirst ? firstInLatestCouncil(p.id) : latestBy(p.id);
    if (msg) {
      add(msg.id, `named ${p.displayName}`);
      named++;
    }
  }
  // The Chairman's latest ruling: "@Chairman's synthesis", "the verdict", "the Chairman's summary".
  if (parsed.chairmanRef || CHAIRMAN_REF.test(scan)) {
    const ruling = [...usable].reverse().find((m) => m.role === 'chairman');
    if (ruling) {
      add(ruling.id, 'Chairman ruling');
      named++;
    }
  }

  // 3. Generic references, only when nobody was named explicitly.
  if (named === 0) {
    if (YOUR_GENERIC.test(scan) && targets.length > 0) {
      for (const t of targets) add(latestBy(t)?.id, 'your previous answer');
    } else if (PLURAL_GENERIC.test(scan)) {
      // Latest message from each other speaker, walking back through recent history.
      const seen = new Set<string>(targets);
      const recent = usable.slice(-12).reverse();
      for (const m of recent) {
        if (!m.participantId || seen.has(m.participantId)) continue;
        seen.add(m.participantId);
        add(m.id, 'plural reference');
      }
    } else if (SINGULAR_GENERIC.test(scan)) {
      add(usable[usable.length - 1]?.id, 'previous answer');
    }
  }

  const seq = new Map(messages.map((m) => [m.id, m.seq]));
  const ids = Object.keys(reasons)
    .sort((a, b) => (seq.get(a) ?? 0) - (seq.get(b) ?? 0))
    .slice(-MAX_REFERENCES);
  const trimmedReasons: Record<string, string> = {};
  for (const id of ids) trimmedReasons[id] = reasons[id];
  return { ids, reasons: trimmedReasons };
}
