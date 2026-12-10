/**
 * Plain-language descriptions of the council actions and the actions on a
 * single response, with who answers and how many requests each makes — all
 * derived from the real action planner (planAction), never hard-coded.
 * Pure, so the UI and the tests share it. Nothing here sends anything.
 */
import { getParticipant } from '../council/defaults';
import type { AuditCoverage, CouncilAction, CouncilSettings, Message, TurnPlan } from '../types';
import { AUDIT_BUDGET_CHARS, auditFit, auditMaterial, cutLevel, isAudit, recheckAudit, type AuditGap } from './audit';
import { findAnchor, planAction, PlanError } from './plan';

export type CouncilActionKey = 'synthesize' | 'debate' | 'consensus' | 'redteam' | 'verdict';

/** The meaning of each whole-discussion action, in the words shown to the user. */
export const COUNCIL_ACTION_MEANINGS: Record<CouncilActionKey, { label: string; meaning: string; note?: string }> = {
  synthesize: {
    label: 'Synthesize',
    meaning: 'The Chairman combines the strongest reasoning into one answer, while preserving disagreements and uncertainty.',
  },
  debate: {
    label: 'Debate',
    meaning: "Members read each other's latest answers and respond in one additional round.",
    note: 'Another round only happens if you ask for it again.',
  },
  consensus: {
    label: 'Consensus',
    meaning: 'The Chairman maps agreement, partial agreement, disagreement, and unresolved questions.',
    note: 'It does not force agreement or establish factual correctness.',
  },
  redteam: {
    label: 'Red Team: challenge the idea',
    meaning: 'The models attack the overall idea: hidden assumptions, risks, counterarguments and failure modes.',
    note: 'It reads the question and recent messages, not the answers in full. To check the answers themselves, use Red Team: audit the answers.',
  },
  verdict: {
    label: 'Final Verdict',
    meaning: 'After debate, the Chairman gives a reasoned conclusion — not a majority vote.',
  },
};

export interface ActionRecipient {
  id: string;
  name: string;
  chairman: boolean;
}

export interface ActionDescription {
  key: string;
  action: CouncilAction;
  label: string;
  meaning: string;
  note?: string;
  available: boolean;
  /** Why it can't run right now, in plain words. */
  reason: string | null;
  recipients: ActionRecipient[];
  requests: number;
  /** e.g. "Debate — Round 3" */
  roundLabel: string | null;
}

function recipientsOf(plan: TurnPlan, settings: CouncilSettings): ActionRecipient[] {
  return plan.stages.flat().map((j) => ({
    id: j.participantId,
    name: getParticipant(settings, j.participantId)?.displayName ?? j.participantId,
    chairman: j.role === 'chairman',
  }));
}

/** Plan an action without running it: who answers and how many requests, or why it can't run. */
export function describePlan(action: CouncilAction, messages: Message[], settings: CouncilSettings) {
  try {
    const plan = planAction(action, messages, settings);
    const recipients = recipientsOf(plan, settings);
    return { ok: true as const, plan, recipients, requests: recipients.length };
  } catch (e) {
    return { ok: false as const, reason: e instanceof PlanError ? e.message : 'This action is not available right now.' };
  }
}

export const BUSY_REASON = 'Wait until the current answers finish (or press Stop).';
const FIRST_ROUND_REASON = 'Ask two or more models a question first — these tools work on a round of independent answers.';

/** The whole-discussion actions, in the order they appear above the composer. */
export function describeCouncilActions(messages: Message[], settings: CouncilSettings, busy: boolean): ActionDescription[] {
  const anchor = findAnchor(messages);
  const debated = !!anchor && messages.some((m) => m.seq > anchor.seq && m.mode === 'debate' && m.status === 'finished');
  const actions: [CouncilActionKey, CouncilAction][] = [
    ['synthesize', { kind: 'synthesize' }],
    ['debate', { kind: 'debate' }],
    ['consensus', { kind: 'consensus' }],
    ['redteam', { kind: 'redteam', target: 'idea' }],
    ['verdict', { kind: 'verdict' }],
  ];
  return actions.map(([key, action]) => {
    const info = COUNCIL_ACTION_MEANINGS[key];
    const d = describePlan(action, messages, settings);
    let reason: string | null = d.ok ? null : d.reason;
    // Same availability as before: council actions work on a convened round ("anchor"),
    // and Final Verdict follows a debate.
    if (!anchor) reason = FIRST_ROUND_REASON;
    else if (key === 'verdict' && !debated && !reason) reason = 'Available after a Debate round: the Final Verdict weighs the debate.';
    if (busy) reason = BUSY_REASON;
    return {
      key,
      action,
      label: info.label,
      meaning: info.meaning,
      note: info.note,
      available: !reason && d.ok,
      reason,
      recipients: d.ok ? d.recipients : [],
      requests: d.ok ? d.requests : 0,
      roundLabel: d.ok ? d.plan.roundLabel : null,
    };
  });
}

export interface ResponseActionItem {
  key: string;
  action: CouncilAction;
  label: string;
  description: string;
  available: boolean;
  reason: string | null;
  recipients: ActionRecipient[];
  requests: number;
}

/** Actions on one specific response (Critique, Red Team this response / the idea, Chairman review), planned for real. */
export function describeResponseActions(message: Message, messages: Message[], settings: CouncilSettings, busy: boolean) {
  const author = message.displayName ?? 'this member';
  const item = (key: string, action: CouncilAction, label: string, description: string): ResponseActionItem => {
    const d = describePlan(action, messages, settings);
    const reason = busy ? BUSY_REASON : d.ok ? null : d.reason;
    return { key, action, label, description, available: !reason, reason, recipients: d.ok ? d.recipients : [], requests: d.ok ? d.requests : 0 };
  };
  const others = settings.participants.filter((p) => p.enabled && !settings.unavailable?.[p.id] && p.id !== message.participantId);
  const critique = [
    ...others.map((p) =>
      item(`critique-${p.id}`, { kind: 'critique', messageId: message.id, participantIds: [p.id] }, p.displayName, `${p.displayName} critiques ${author}'s answer.`),
    ),
    ...(others.length > 1
      ? [
          item(
            'critique-all',
            { kind: 'critique', messageId: message.id, participantIds: others.map((p) => p.id) },
            'All other members',
            `Every other member critiques ${author}'s answer.`,
          ),
        ]
      : []),
  ];
  const redteam = [
    item(
      'redteam-message',
      { kind: 'redteam', target: 'message', messageId: message.id },
      'This response',
      `The other members look for flawed assumptions, risks and failure modes in ${author}'s answer.`,
    ),
    item('redteam-idea', { kind: 'redteam', target: 'idea' }, 'The whole idea', 'Every member challenges the overall idea, not just this answer.'),
  ];
  const chairman = item(
    'chairman-review',
    { kind: 'chairman_review', messageId: message.id },
    'Send to the Chairman',
    `The Chairman reviews ${author}'s answer.`,
  );
  return { critique, redteam, chairman };
}

// ---------------------------------------------------------------------------
// Red Team: audit the answers (see audit.ts)
// ---------------------------------------------------------------------------

export const AUDIT_LABEL = 'Red Team: audit the answers';
export const AUDIT_MEANING =
  'Each model checks every original answer in full: figures and arithmetic, consistency, assumptions and risks, quoting what it questions. It audits the answers; it does not answer the question again.';

export interface AuditScopeItem {
  id: string;
  kind: 'question' | 'evidence' | 'answer' | 'critique';
  label: string;
  /** Characters in the message. */
  chars: number;
  /** Characters a request would carry with the chosen coverage (less than chars when cut). */
  sent: number;
  /** Included in the requests with the chosen options. */
  included: boolean;
}

export interface AuditDescription {
  available: boolean;
  reason: string | null;
  questionNumber: number | null;
  items: AuditScopeItem[];
  /** Models asked the question without a finished answer (named). */
  missing: string[];
  critiquesAvailable: number;
  critiquesIncluded: boolean;
  priorAudits: number;
  /** Characters one complete request would carry, and the most one may carry. */
  total: number;
  budget: number;
  fits: boolean;
  fitsWithoutCritiques: boolean;
  /** The coverage that would be sent with the chosen options (a partial audit that fits is complete). */
  coverage: AuditCoverage;
  recipients: ActionRecipient[];
  requests: number;
  /** Alternatives when one complete request is too long: one answer per request (each complete), or a partial audit. */
  separate: { possible: boolean; requests: number; reason: string | null };
  partial: { requests: number };
}

/** Everything the audit card says before you send it: who, how many requests, and exactly what each request carries. */
export function describeAudit(messages: Message[], settings: CouncilSettings, busy: boolean, opts: { critiques: boolean; coverage: AuditCoverage }): AuditDescription {
  const anchor = findAnchor(messages);
  const empty: AuditDescription = {
    available: false,
    reason: FIRST_ROUND_REASON,
    questionNumber: null,
    items: [],
    missing: [],
    critiquesAvailable: 0,
    critiquesIncluded: false,
    priorAudits: 0,
    total: 0,
    budget: AUDIT_BUDGET_CHARS,
    fits: true,
    fitsWithoutCritiques: true,
    coverage: 'complete',
    recipients: [],
    requests: 0,
    separate: { possible: false, requests: 0, reason: null },
    partial: { requests: 0 },
  };
  if (!anchor) return empty;
  const material = auditMaterial(messages, anchor);
  const critiques = opts.critiques && material.critiques.length > 0;
  const fit = auditFit(material, { critiques });
  const coverage: AuditCoverage = opts.coverage === 'partial' && fit.fits ? 'complete' : opts.coverage;
  const name = (m: Message) => getParticipant(settings, m.participantId)?.displayName ?? m.displayName ?? 'A model';
  const included = [material.question, ...material.evidence, ...material.answers, ...(critiques ? material.critiques : [])];
  const level = coverage === 'partial' ? cutLevel(included.map((m) => m.content.trim().length), AUDIT_BUDGET_CHARS) : null;
  const item = (m: Message, kind: AuditScopeItem['kind'], label: string, inc: boolean): AuditScopeItem => {
    const chars = m.content.trim().length;
    return { id: m.id, kind, label, chars, sent: inc ? Math.min(chars, level ?? chars) : 0, included: inc };
  };
  const items = [
    item(material.question, 'question', 'Your question, with what you supplied in it', true),
    ...material.evidence.map((m, i) => item(m, 'evidence', `Your later message ${i + 1} on this question`, true)),
    ...material.answers.map((m) => item(m, 'answer', `${name(m)}'s answer`, true)),
    ...material.critiques.map((m) => item(m, 'critique', `Earlier ${m.mode === 'critique' ? 'critique' : m.mode === 'review' ? 'Chairman review' : 'Red Team result'} by ${name(m)}`, critiques)),
  ];
  const plan = (coverage2: AuditCoverage) => describePlan({ kind: 'redteam', target: 'answers', critiques, coverage: coverage2 }, messages, settings);
  const d = plan(coverage);
  const sep = plan('separate');
  const part = plan('partial');
  let reason: string | null = d.ok ? null : d.reason;
  if (busy) reason = BUSY_REASON;
  return {
    available: !reason && d.ok,
    reason,
    questionNumber: material.questionNumber,
    items,
    missing: material.missing.map(name),
    critiquesAvailable: material.critiques.length,
    critiquesIncluded: critiques,
    priorAudits: material.priorAudits,
    total: fit.total,
    budget: fit.budget,
    fits: fit.fits,
    fitsWithoutCritiques: fit.fitsWithoutCritiques,
    coverage,
    recipients: d.ok ? d.recipients : sep.ok ? sep.recipients.filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i) : [],
    requests: d.ok ? d.requests : 0,
    separate: { possible: sep.ok && !busy, requests: sep.ok ? sep.requests : 0, reason: sep.ok ? null : sep.reason },
    partial: { requests: part.ok ? part.requests : 0 },
  };
}

// ---------------------------------------------------------------------------
// Retrying an audit (1.5.0-rc.3)
// ---------------------------------------------------------------------------

export interface AuditRetryDescription {
  /** Why it can't be sent as it was asked for (complete, or one answer complete). */
  why: string;
  /** `why`, plus that nothing was sent and the result is kept: shown instead of a plain Retry. */
  problem: string;
  /** Retry this one request as a partial audit (cut to fit and/or without what is missing), labelled partial. Only when you choose it. */
  partial: { possible: boolean; button: string; lines: string[]; reason: string | null };
  /** Instead: a new audit of the same question by the same model, one answer per request, each complete. */
  separate: { possible: boolean; requests: number; action: CouncilAction | null; leavesOutCritiques: boolean };
}

/**
 * Null when a Retry of this audit can be sent as it was asked for. Otherwise why not, and the
 * choices: a Retry never quietly turns a complete audit into a partial one. Checked on the
 * card before anything is sent, and again by the server (route and executor) before the
 * previous result is cleared. An audit you chose to send partial on an earlier Retry is
 * checked against what it was first asked for.
 */
export function describeAuditRetry(message: Message, messages: Message[], settings: CouncilSettings): AuditRetryDescription | null {
  const a = message.job?.audit;
  if (!a || !isAudit(message)) return null;
  const asked = a.retriedFrom ?? a.coverage;
  if (asked === 'partial') return null; // a partial audit chosen from the start is cut to fit, and labelled from what is sent
  const byId = new Map(messages.map((m) => [m.id, m]));
  const r = recheckAudit(a, byId, message.id);
  if (r.complete) return null;
  const n = (x: number) => x.toLocaleString('en-US');
  const seatName = (m: Message) => getParticipant(settings, m.participantId)?.displayName ?? m.displayName ?? 'A model';
  const name = (id: string) => {
    if (id === a.questionId) return 'Your question';
    if (a.evidenceIds.includes(id)) return 'Your later message';
    const m = byId.get(id);
    if (!m) return a.answerIds.includes(id) ? 'An answer' : 'An earlier critique';
    return a.answerIds.includes(id) ? `${seatName(m)}'s answer` : `${seatName(m)}'s earlier ${m.mode === 'critique' ? 'critique' : m.mode === 'review' ? 'Chairman review' : 'Red Team result'}`;
  };
  const lower = (x: string) => x.replace(/^(Your|An) /, (w) => w.toLowerCase());
  const recorded = new Map((message.contextReport?.items ?? []).map((i) => [i.id, i.total]));
  const what = asked === 'separate' ? 'a complete audit of this answer' : 'a complete audit';
  const sentences: string[] = [];
  const running = r.gaps.filter((g) => g.why === 'running');
  const failed = r.gaps.filter((g) => g.why === 'failed');
  const gone = r.gaps.filter((g) => g.why === 'gone');
  const names = (gs: AuditGap[]) => listOf(gs.map((g, i) => (i ? lower(name(g.id)) : name(g.id))));
  if (running.length) sentences.push(`${names(running)} ${running.length === 1 ? 'is' : 'are'} being written right now. Retry this audit once ${running.length === 1 ? 'it has' : 'they have'} finished.`);
  if (failed.length) {
    sentences.push(
      `${names(failed)} ${failed.length === 1 ? 'has' : 'have'} no finished text now (${failed.length === 1 ? 'it' : 'they'} failed or ${failed.length === 1 ? 'was' : 'were'} stopped when retried), so this can't be sent as ${what} again.`,
    );
  }
  if (gone.length) sentences.push(`${names(gone)} ${gone.length === 1 ? 'is' : 'are'} no longer in this conversation, so this can't be sent as ${what} again.`);
  if (r.cut !== null) {
    const grown = r.sizes.filter((x) => recorded.has(x.id) && x.chars > recorded.get(x.id)!);
    const changed = grown.length
      ? `Since this audit was sent, ${listOf(grown.map((x) => `${lower(name(x.id))} has grown to ${n(x.chars)} characters (it was ${n(recorded.get(x.id)!)})`))}. `
      : '';
    sentences.push(
      `${changed}${capitalise(`with everything in full, this request would carry about ${n(Math.round(r.total / 1000) * 1000)} characters, and one request carries up to about ${n(r.budget)}, so it can't be sent as ${what}.`)}`,
    );
  }
  const why = sentences.join(' ');
  const answersLeft = r.sizes.filter((x) => a.answerIds.includes(x.id)).length;
  const cuts = r.cut === null ? [] : r.sizes.filter((x) => x.chars > r.cut!).map((x) => `${lower(name(x.id))}: first ${n(r.cut!)} of ${n(x.chars)} characters`);
  const left = [...failed, ...gone];
  const partialLines = [
    ...(cuts.length ? [`A partial audit would send ${listOf(cuts)}.`] : []),
    ...(left.length ? [`${names(left)} would be left out.`] : []),
    'Everything else in full. It is labelled partial.',
  ];
  const partialReason = running.length
    ? `Wait until ${lower(names(running))} ${running.length === 1 ? 'has' : 'have'} finished.`
    : answersLeft === 0
      ? 'No answer it audits has finished text now, so there is nothing to audit.'
      : !r.sizes.some((x) => x.id === a.questionId)
        ? 'The question is no longer in this conversation.'
        : null;
  const button = cuts.length
    ? `Retry as a partial audit (1 request, cut to fit${left.length ? `, without ${lower(names(left))}` : ''}, labelled partial; replaces this result)`
    : `Retry without ${lower(names(left))} (1 request, labelled partial; replaces this result)`;
  // One answer per request, by the same model, on the same question: a new audit (this result stays). Only with two or more answers.
  const seat = message.job!.participantId;
  const action: CouncilAction = { kind: 'redteam', target: 'answers', coverage: 'separate', participantIds: [seat], questionId: a.questionId };
  const sep = asked === 'complete' && !running.length ? describePlan(action, messages, settings) : null;
  const sepOk = !!sep?.ok && sep.plan.stages.length >= 2;
  return {
    why,
    problem: `${why} Nothing was sent, and this result stays as it is.`,
    partial: { possible: !partialReason, button, lines: partialReason ? [] : partialLines, reason: partialReason },
    separate: { possible: sepOk, requests: sepOk ? sep!.requests : 0, action: sepOk ? action : null, leavesOutCritiques: a.critiqueIds.length > 0 },
  };
}

const listOf = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const capitalise = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** "1 request" / "3 requests" */
export function requestsText(n: number): string {
  return `${n} request${n === 1 ? '' : 's'}`;
}
