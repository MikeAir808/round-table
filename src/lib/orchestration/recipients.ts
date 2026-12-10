/**
 * The recipient picker ("To: Everyone · OpenAI · Claude · Chairman") and how
 * it combines with typed @mentions. Pure, so the composer and the tests use
 * exactly the same rules — and every preview comes from the real planner.
 *
 * Rules:
 *   - No pick (null) and no @mentions → the planner's default (everyone, or
 *     the author when replying).
 *   - An explicit pick of nobody (every model unticked) is kept as it is:
 *     with no @mentions nothing can be sent until a model is ticked; with
 *     @mentions it is a conflict, explained, never silently re-ticked.
 *   - A pick and no @mentions → the pick is written as @mentions in front of
 *     the message ("@Claude …") and planned like typed text, so the preview,
 *     the Send label and what the server does can never disagree.
 *   - @mentions and no pick → the @mentions decide (as before).
 *   - @mentions AND a pick that names different people → a conflict. Nothing
 *     is sent until the person chooses one of the two; the two are never
 *     combined, so nobody extra is ever asked.
 */
import { chairmanProblem, enabledParticipants, getChairman, getParticipant, namesFor } from '../council/defaults';
import type { CouncilSettings, Message, TurnPlan } from '../types';
import { parseMentions } from './mentions';
import { PlanError, planMessageTurn } from './plan';

export interface RecipientSelection {
  /** Every connected, switched-on member. */
  everyone: boolean;
  /** Specific members (ignored when `everyone`). */
  members: string[];
  /** The Chairman answers (after any members). */
  chairman: boolean;
}

export const EMPTY_SELECTION: RecipientSelection = { everyone: false, members: [], chairman: false };

export function isEmptySelection(s: RecipientSelection | null): boolean {
  return !s || (!s.everyone && s.members.length === 0 && !s.chairman);
}

/** A pick of nobody: every model unticked on purpose (different from no pick at all, which is `null`). */
export function isNobody(s: RecipientSelection | null): boolean {
  return !!s && isEmptySelection(s);
}

/** Shown when nobody is ticked and nothing is typed: nothing can be sent. */
export const NOBODY_PICKED = 'No model is ticked. Tick at least one, or choose Everyone.';

/** A handle the mention parser maps back to exactly this seat ("@Claude"). */
export function mentionTokenFor(id: string, settings: CouncilSettings): string {
  const p = getParticipant(settings, id);
  if (!p) return id;
  for (const name of namesFor(p)) {
    const parsed = parseMentions(`@${name} x`, settings);
    if (parsed.targets.length === 1 && parsed.targets[0] === id && !parsed.table && !parsed.chairman) return name;
  }
  return p.id;
}

/** The @mentions a pick stands for, e.g. "@Claude @Grok " or "@Table @Chairman ". */
export function selectionPrefix(sel: RecipientSelection | null, settings: CouncilSettings): string {
  if (isEmptySelection(sel)) return '';
  const parts: string[] = [];
  if (sel!.everyone) parts.push('@Table');
  else for (const id of sel!.members) parts.push(`@${mentionTokenFor(id, settings)}`);
  if (sel!.chairman) parts.push('@Chairman');
  return parts.join(' ') + ' ';
}

/** Who the typed text itself addresses (possessives like "@Claude's answer" are references, not addresses). */
export function typedRecipients(text: string, settings: CouncilSettings): (RecipientSelection & { unknown: string[] }) | null {
  const p = parseMentions(text, settings);
  if (!p.table && !p.chairman && p.targets.length === 0 && p.unknown.length === 0) return null;
  return { everyone: p.table, members: p.table ? [] : p.targets, chairman: p.chairman, unknown: p.unknown };
}

export function sameRecipients(a: RecipientSelection, b: RecipientSelection): boolean {
  if (a.everyone !== b.everyone || a.chairman !== b.chairman) return false;
  if (a.everyone) return true;
  const x = [...a.members].sort();
  const y = [...b.members].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/**
 * Remove the addressing @mentions from the text so the pick applies:
 * leading ones are removed, later ones become plain names ("ask @Grok" →
 * "ask Grok"). References ("@Claude's answer") are left alone.
 */
export function stripAddressing(text: string, settings: CouncilSettings): string {
  const { tokens } = parseMentions(text, settings);
  let out = '';
  let cursor = 0;
  for (const t of tokens) {
    if (t.possessive) continue;
    if (!t.target && !t.leading) continue; // ordinary text like "@media"
    out += text.slice(cursor, t.start);
    if (!t.leading) out += t.raw.replace(/^@/, '');
    cursor = t.end;
  }
  out += text.slice(cursor);
  return out.replace(/^[\s,;:&]+/, '');
}

export interface RecipientPreview {
  /** Where the recipients come from. */
  source: 'default' | 'picker' | 'mentions';
  /** The text that is planned and sent (the pick, if any, written as @mentions). */
  effectiveText: string;
  /** Typed @mentions and the picker disagree: nothing can be sent until one is chosen. */
  conflict: { typed: RecipientSelection; picked: RecipientSelection } | null;
  plan: TurnPlan | null;
  error: string | null;
  /** True while the box is empty: the preview shows who *would* answer. */
  draft: boolean;
  /** Everyone who will answer, in order, from the planner. */
  recipients: { id: string; chairman: boolean; stage: number }[];
  requests: number;
  /** The whole table is being asked (picked, typed @Table, or the default). */
  everyone: boolean;
  /** Replying with nothing picked: the planner asks the author of the reply. */
  replyDefault: boolean;
  /** Every model was unticked on purpose. */
  nobody?: boolean;
  /**
   * Sent to the server as `newRound`: the recipients come from the picker
   * (two or more picked models), or, from the ask form (`newQuestion`), from
   * the picker or its default (Everyone). Such a question starts its own
   * independent round. Typed @mentions never set it.
   */
  newRound?: boolean;
}

const DRAFT_TEXT = 'Your question';

export function previewRecipients(input: {
  text: string;
  selection: RecipientSelection | null;
  parentMessageId?: string | null;
  messages: Message[];
  settings: CouncilSettings;
  /**
   * The ask form: a new question whose recipients the form decides (its
   * picker, or its default Everyone). Two or more models then always answer
   * as a new round, whatever the wording.
   */
  newQuestion?: boolean;
}): RecipientPreview {
  const { settings, messages } = input;
  const nobody = isNobody(input.selection);
  const selection = isEmptySelection(input.selection) ? null : input.selection;
  const draft = !input.text.trim();
  const body = draft ? DRAFT_TEXT : input.text;
  const typed = draft ? null : typedRecipients(body, settings);

  let source: RecipientPreview['source'] = 'default';
  let effectiveText = body;
  let conflict: RecipientPreview['conflict'] = null;
  if (typed) {
    source = 'mentions';
    // Unticking a model the message @mentions is a conflict to resolve, not a no-op.
    if (nobody) conflict = { typed, picked: { everyone: false, members: [], chairman: false } };
    else if (selection && !sameRecipients(typed, selection)) conflict = { typed, picked: selection };
  } else if (nobody) {
    source = 'picker';
    const recipients: RecipientPreview['recipients'] = [];
    return {
      source,
      effectiveText: '',
      conflict: null,
      plan: null,
      error: NOBODY_PICKED,
      draft,
      recipients,
      requests: 0,
      everyone: false,
      replyDefault: false,
      nobody: true,
      newRound: false,
    };
  } else if (selection) {
    source = 'picker';
    // Everyone (no Chairman, not replying) is already the planner's default: nothing to add.
    const plainEveryone = selection.everyone && !selection.chairman && !input.parentMessageId;
    effectiveText = plainEveryone ? body : selectionPrefix(selection, settings) + body;
  }

  let plan: TurnPlan | null = null;
  let error: string | null = null;
  // Picked models (two or more, a new question) start their own round, exactly as the server will plan it;
  // from the ask form, so does Everyone (picked or the default). Typed @mentions keep their 1.4 rules.
  const formRound = !!input.newQuestion && (source === 'picker' || source === 'default');
  const pickedRound =
    !input.parentMessageId && ((source === 'picker' && !selection?.everyone && (selection?.members.length ?? 0) > 1) || formRound);
  try {
    plan = planMessageTurn({ text: effectiveText, parentMessageId: input.parentMessageId ?? null, messages, settings, newRound: pickedRound });
  } catch (e) {
    error = e instanceof PlanError ? e.message : 'This message cannot be routed.';
  }

  const recipients = plan ? plan.stages.flatMap((stage, i) => stage.map((j) => ({ id: j.participantId, chairman: j.role === 'chairman', stage: i }))) : [];
  const everyone =
    source === 'picker' ? !!selection?.everyone : source === 'mentions' ? !!typed?.everyone : !input.parentMessageId;
  return {
    newRound: pickedRound,
    source,
    effectiveText: draft ? '' : effectiveText,
    conflict,
    plan,
    error,
    draft,
    recipients,
    requests: recipients.length,
    everyone,
    replyDefault: source === 'default' && !!input.parentMessageId,
  };
}

/** The Send button's words, from the same plan as the preview. */
export function sendLabel(preview: RecipientPreview, settings: CouncilSettings): string {
  if (preview.conflict) return 'Choose recipients';
  if (!preview.plan) return 'Send';
  const name = (id: string) => getParticipant(settings, id)?.displayName ?? id;
  const stages = preview.plan.stages;
  const first = stages[0] ?? [];
  // "@OpenAI ask Claude …": one member asks another.
  if (stages.length === 2 && first.length === 1 && first[0].role !== 'chairman' && stages[1].length === 1 && stages[1][0].role !== 'chairman') {
    return `${name(first[0].participantId)} asks ${name(stages[1][0].participantId)}`;
  }
  const members = preview.recipients.filter((r) => !r.chairman);
  const chair = preview.recipients.some((r) => r.chairman);
  if (members.length === 0) return chair ? 'Ask the Chairman' : 'Send';
  const who = preview.everyone && members.length > 1 ? 'everyone' : members.length === 1 ? name(members[0].id) : `${members.length} members`;
  return `Ask ${who}${chair ? ' + Chairman' : ''}`;
}

export interface RecipientChip {
  key: string;
  kind: 'everyone' | 'member' | 'chairman';
  id: string | null;
  label: string;
  accent: string;
  /** Can be asked right now. */
  available: boolean;
  /** Why not, in plain words (with a route to fix it in the UI). */
  reason: string | null;
  /** Will answer this message. */
  selected: boolean;
  /** Billed to a paid API key. */
  paid: boolean;
  /** Members asked when "Everyone" is chosen. */
  count?: number;
}

/** The picker's chips: Everyone, each switched-on member (available or not, with the reason), and the Chairman. */
export function recipientChips(preview: RecipientPreview, settings: CouncilSettings, mockMode = false): RecipientChip[] {
  const asked = new Set(preview.recipients.filter((r) => !r.chairman).map((r) => r.id));
  const chairAsked = preview.recipients.some((r) => r.chairman);
  const callable = enabledParticipants(settings);
  const chair = getChairman(settings);
  const chips: RecipientChip[] = [
    {
      key: 'everyone',
      kind: 'everyone',
      id: null,
      label: 'Everyone',
      accent: 'var(--color-ink)',
      available: callable.length > 0,
      reason: callable.length > 0 ? null : 'Nobody at the table is connected yet.',
      selected: preview.everyone && asked.size > 0,
      paid: false,
      count: callable.length,
    },
  ];
  for (const p of settings.participants) {
    if (!p.enabled) continue; // switched off in Council settings: not offered
    const reason = settings.unavailable?.[p.id] ?? null;
    chips.push({
      key: p.id,
      kind: 'member',
      id: p.id,
      label: p.displayName,
      accent: p.accent,
      available: !reason,
      reason,
      selected: asked.has(p.id),
      paid: !mockMode && p.billing === 'api',
    });
  }
  chips.push({
    key: 'chairman',
    kind: 'chairman',
    id: chair?.id ?? null,
    label: chair ? `Chairman (${chair.displayName})` : 'Chairman',
    accent: 'var(--color-gold)',
    available: !!chair,
    reason: chair ? null : chairmanProblem(settings),
    selected: chairAsked,
    paid: !mockMode && chair?.billing === 'api',
  });
  return chips;
}

/** What clicking a chip does to the pick. Picking nobody returns null (the default). */
export function toggleChip(selection: RecipientSelection | null, chip: Pick<RecipientChip, 'kind' | 'id'>): RecipientSelection | null {
  const base = selection ?? EMPTY_SELECTION;
  let next: RecipientSelection;
  if (chip.kind === 'everyone') next = { everyone: !base.everyone, members: [], chairman: base.chairman };
  else if (chip.kind === 'chairman') next = { ...base, chairman: !base.chairman };
  else {
    const id = chip.id!;
    const members = base.everyone ? [id] : base.members.includes(id) ? base.members.filter((m) => m !== id) : [...base.members, id];
    next = { everyone: false, members, chairman: base.chairman };
  }
  return isEmptySelection(next) ? null : next;
}

/** A pick as it would be shown on the chips (for the conflict message). */
export function describeSelection(sel: RecipientSelection, settings: CouncilSettings): string {
  const names = sel.everyone ? ['everyone'] : sel.members.map((id) => getParticipant(settings, id)?.displayName ?? id);
  if (sel.chairman) names.push('the Chairman');
  return names.length ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'no model';
}
