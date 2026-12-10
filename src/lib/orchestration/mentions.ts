/**
 * @mention parsing and routing — the most safety-critical logic in Round Table:
 * a bug here sends a prompt to the wrong provider (or to every provider).
 *
 * Pure and dependency-free so the composer can show an exact routing preview
 * ("→ Claude, Grok") using the same code the server uses to dispatch.
 *
 * Rules:
 *  - `@Name` addresses a seat. Matching is case-insensitive against the seat
 *    id, display alias and extra handles (multi-word aliases work).
 *  - `@Name's` is a *reference* ("critique @OpenAI's answer"), not an address.
 *  - `@Table` / `@All` / `@Everyone` / `@Council` address every enabled seat.
 *  - `@Chairman` / `@Chair` address whichever seat is currently Chairman.
 *  - An `@` must start a word: emails, URLs (`medium.com/@grok`) and
 *    `foo@bar` are ignored.
 *  - An unknown handle at the start of a message (`@Gemini hi`) is refused
 *    rather than broadcast; unknown handles later in the text (`@Override`,
 *    `@media`) are ordinary text.
 */
import { chairmanProblem, enabledParticipants, getChairman, getParticipant, namesFor } from '../council/defaults';
import type { CouncilSettings } from '../types';

export type MentionTarget =
  | { kind: 'participant'; id: string }
  | { kind: 'table' }
  | { kind: 'chairman' };

export interface MentionToken {
  /** Exact text matched, including the @ and any possessive suffix. */
  raw: string;
  handle: string;
  start: number;
  end: number;
  possessive: boolean;
  /** True for the run of mentions at the very start of the message ("@Claude @Grok …"). */
  leading: boolean;
  target: MentionTarget | null;
}

export interface ParsedMentions {
  tokens: MentionToken[];
  /** Seats explicitly addressed (non-possessive), in order of appearance, de-duplicated. */
  targets: string[];
  table: boolean;
  chairman: boolean;
  /** Seats referenced possessively (`@OpenAI's`). */
  possessiveRefs: string[];
  /** `@Chairman's …` — a reference to the Chairman's latest ruling. */
  chairmanRef: boolean;
  /** Unknown handles in the leading address position (these block sending). */
  unknown: string[];
  /** Text with leading addresses removed and remaining mentions turned into plain names. */
  cleanText: string;
}

export const TABLE_HANDLES = ['table', 'all', 'everyone', 'council'];
export const CHAIRMAN_HANDLES = ['chairman', 'chair'];

interface HandleEntry {
  handle: string;
  target: MentionTarget;
}

/** All known handles, longest first so "@Claude Opus" beats "@Claude". */
export function buildHandleIndex(settings: CouncilSettings): HandleEntry[] {
  const entries: HandleEntry[] = [];
  for (const p of settings.participants) {
    for (const name of namesFor(p)) entries.push({ handle: name, target: { kind: 'participant', id: p.id } });
  }
  for (const h of TABLE_HANDLES) entries.push({ handle: h, target: { kind: 'table' } });
  for (const h of CHAIRMAN_HANDLES) entries.push({ handle: h, target: { kind: 'chairman' } });
  return entries.sort((a, b) => b.handle.length - a.handle.length);
}

const WORD_CHAR = /[A-Za-z0-9_]/;
const POSSESSIVE = /^['’]s(?![A-Za-z0-9_])/;
/** Characters that may precede an @mention. Anything else (letters, "/", ".") means it is not a mention. */
const MENTION_BOUNDARY = /[\s(\[{"'“‘,;:>]/;

export function parseMentions(text: string, settings: CouncilSettings): ParsedMentions {
  const index = buildHandleIndex(settings);
  const tokens: MentionToken[] = [];
  let leadingEnd = 0;
  let inLeadingRun = true;

  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@') continue;
    const prev = i > 0 ? text[i - 1] : '';
    if (prev && !MENTION_BOUNDARY.test(prev)) continue;

    const rest = text.slice(i + 1);
    const restLower = rest.toLowerCase();
    let match: HandleEntry | null = null;
    for (const entry of index) {
      const h = entry.handle.toLowerCase();
      if (!restLower.startsWith(h)) continue;
      const next = rest.charAt(h.length);
      if (next && WORD_CHAR.test(next)) continue; // "@Claudette" is not "@Claude"
      match = entry;
      break;
    }

    let end: number;
    let token: Omit<MentionToken, 'leading'>;
    if (match) {
      const handleText = rest.slice(0, match.handle.length);
      const possessive = POSSESSIVE.test(rest.slice(match.handle.length));
      end = i + 1 + match.handle.length + (possessive ? 2 : 0);
      token = { raw: text.slice(i, end), handle: handleText, start: i, end, possessive, target: match.target };
    } else {
      const unknown = /^[A-Za-z][\w-]*/.exec(rest);
      if (!unknown) continue;
      end = i + 1 + unknown[0].length;
      token = { raw: text.slice(i, end), handle: unknown[0], start: i, end, possessive: false, target: null };
    }
    const leading = inLeadingRun && /^[\s,;:&]*$/.test(text.slice(leadingEnd, i)) && !token.possessive;
    if (leading) leadingEnd = end;
    else inLeadingRun = false;
    tokens.push({ ...token, leading });
    i = end - 1;
  }

  const targets: string[] = [];
  const possessiveRefs: string[] = [];
  const unknown: string[] = [];
  let table = false;
  let chairman = false;
  let chairmanRef = false;

  for (const t of tokens) {
    if (!t.target) {
      if (t.leading) unknown.push(t.handle);
      continue;
    }
    if (t.possessive) {
      if (t.target.kind === 'participant' && !possessiveRefs.includes(t.target.id)) possessiveRefs.push(t.target.id);
      if (t.target.kind === 'chairman') chairmanRef = true;
      continue;
    }
    if (t.target.kind === 'table') table = true;
    else if (t.target.kind === 'chairman') chairman = true;
    else if (!targets.includes(t.target.id)) targets.push(t.target.id);
  }

  return { tokens, targets, table, chairman, possessiveRefs, chairmanRef, unknown, cleanText: cleanMentions(text, tokens, settings) };
}

/**
 * Produce the text a model sees: "@Claude @Grok do you agree with @OpenAI's
 * answer?" → "do you agree with OpenAI's answer?"
 */
function cleanMentions(text: string, tokens: MentionToken[], settings: CouncilSettings): string {
  let out = '';
  let cursor = 0;
  for (const t of tokens) {
    if (t.leading && t.target) {
      cursor = t.end;
      continue;
    }
    out += text.slice(cursor, t.start);
    if (!t.target) out += t.raw;
    else {
      const name =
        t.target.kind === 'table'
          ? 'the Table'
          : t.target.kind === 'chairman'
            ? 'the Chairman'
            : (getParticipant(settings, t.target.id)?.displayName ?? t.handle);
      out += name + (t.possessive ? "'s" : '');
    }
    cursor = t.end;
  }
  out += text.slice(cursor);
  return out.replace(/^[\s,;:&]+/, '').trim();
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface Routing {
  /** Seats that answer as members, in stable council order. */
  members: string[];
  /** Whether the Chairman answers (after members, if both). */
  chairman: boolean;
  chairmanId: string | null;
  /** Why these seats were chosen when the user did not name anyone. */
  defaulted: 'table' | 'reply' | null;
  warnings: string[];
}

export interface RoutingOptions {
  /** Author seat of the message being replied to, if any. */
  replyToParticipantId?: string | null;
}

function notAsked(settings: CouncilSettings, id: string): string {
  const p = getParticipant(settings, id);
  const name = p?.displayName ?? id;
  if (p && p.enabled && settings.unavailable?.[id]) return `${name} was not asked — ${settings.unavailable[id]}`;
  return `${name} is disabled and was not asked.`;
}

/**
 * Decide exactly which seats will be called. Nothing outside this set is ever
 * contacted for a user message.
 */
export function resolveRouting(parsed: ParsedMentions, settings: CouncilSettings, opts: RoutingOptions = {}): Routing {
  const warnings: string[] = [];
  const enabled = enabledParticipants(settings).map((p) => p.id);
  const order = (ids: string[]) => settings.participants.map((p) => p.id).filter((id) => ids.includes(id));

  let members: string[] = [];
  if (parsed.table) {
    members = [...enabled];
  } else {
    for (const id of parsed.targets) {
      if (enabled.includes(id)) members.push(id);
      else warnings.push(notAsked(settings, id));
    }
  }

  const chairmanSeat = getChairman(settings);
  let chairman = false;
  if (parsed.chairman) {
    if (chairmanSeat) chairman = true;
    else warnings.push(chairmanProblem(settings));
  }

  for (const u of parsed.unknown) warnings.push(`@${u} is not a member of this table.`);

  let defaulted: Routing['defaulted'] = null;
  // An unknown @handle means the user meant *someone*: never silently broadcast to the whole table.
  const addressedAnyone = parsed.table || parsed.chairman || parsed.targets.length > 0 || parsed.unknown.length > 0;
  if (!addressedAnyone && members.length === 0) {
    const replySeat = opts.replyToParticipantId;
    if (replySeat && enabled.includes(replySeat)) {
      members = [replySeat];
      defaulted = 'reply';
    } else if (replySeat) {
      warnings.push(`${notAsked(settings, replySeat)} @mention who should answer.`);
    } else {
      members = [...enabled];
      defaulted = 'table';
    }
  }

  // Convening the table: say which switched-on seats were skipped because they can't be called.
  if (parsed.table || defaulted === 'table') {
    for (const p of settings.participants) {
      if (p.enabled && settings.unavailable?.[p.id]) warnings.push(notAsked(settings, p.id));
    }
  }

  return {
    members: order(members),
    chairman,
    chairmanId: chairman && chairmanSeat ? chairmanSeat.id : null,
    defaulted,
    warnings,
  };
}
