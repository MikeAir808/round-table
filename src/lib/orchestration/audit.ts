/**
 * Red Team: audit the answers (1.5.0-rc.2).
 *
 * "Red Team: challenge the idea" works from the question and the recent
 * messages, each cut to about 3,000 characters, so it can't check long
 * answers line by line. The audit is the full-answer review:
 *
 *   - the question, in full, with what you supplied in it;
 *   - your own later messages on that question (information you added), in full;
 *   - every original answer to that question, in full;
 *   - earlier critiques and Red Team results on that question, only when you
 *     choose to include them, each labelled as an earlier critique.
 *
 * Nothing from other questions is included. Everything one request carries
 * must fit in AUDIT_BUDGET_CHARS. When it doesn't, the audit is not sent as
 * "complete": you choose instead between auditing each answer in its own
 * request (each still complete) and a partial audit that is cut to fit and
 * labelled as such. What was really sent is recorded per request.
 *
 * Pure: the screens, the planner, the context builder and the tests share it.
 */
import { groupQuestions, isQuestion } from '../client/questions';
import type { AuditJob, Message } from '../types';
import { isUsable } from './references';

/**
 * The most one audit request carries: question, added information, answers and any earlier
 * critiques together. The same ceiling Round Table already uses for the Chairman's requests;
 * far below the context windows of the models it talks to (Claude: 200,000 tokens; the ChatGPT
 * plan models: more), so a complete audit is never refused by a model for its size.
 */
export const AUDIT_BUDGET_CHARS = 200_000;
/** Labels and markup around each message in the prompt, counted against the budget. */
export const AUDIT_OVERHEAD_CHARS = 200;

const CRITIQUE_MODES = new Set(['critique', 'redteam', 'review']);

export const isAudit = (m: Pick<Message, 'job'>) => m.job?.redteam?.target === 'answers';

export interface AuditMaterial {
  question: Message;
  /** 1-based question number in the conversation. */
  questionNumber: number;
  /** Finished original answers to the question (independent, members only), in order. */
  answers: Message[];
  /** Models asked the question that have no finished answer to audit. */
  missing: Message[];
  /** Your later messages on this question (follow-ups you wrote), with text. */
  evidence: Message[];
  /** Finished critiques, Red Team results and Chairman reviews that belong to this question. */
  critiques: Message[];
  /** Audits of this question already requested. */
  priorAudits: number;
}

/** What belongs to `question`, the same way the screens arrange a conversation (questions.ts). */
export function auditMaterial(messages: Message[], question: Message): AuditMaterial {
  const view = groupQuestions(messages).find((q) => q.question.id === question.id);
  const own = messages.filter((m) => m.requestMessageId === question.id && m.authorType === 'model' && m.role === 'member' && m.mode === 'independent');
  const exchanges = view ? [...view.followUps, ...view.results] : [];
  return {
    question,
    questionNumber: messages.filter(isQuestion).sort((a, b) => a.seq - b.seq).findIndex((m) => m.id === question.id) + 1,
    answers: own.filter(isUsable).sort((a, b) => a.seq - b.seq),
    missing: own.filter((m) => !isUsable(m)),
    evidence: (view?.followUps ?? []).map((x) => x.request).filter((m) => m.authorType === 'user' && m.mode === 'user' && m.content.trim().length > 0),
    critiques: exchanges
      .flatMap((x) => x.responses)
      .filter((m) => isUsable(m) && CRITIQUE_MODES.has(m.mode))
      .sort((a, b) => a.seq - b.seq),
    priorAudits: (view?.results ?? []).filter((x) => x.responses.some(isAudit)).length,
  };
}

const size = (m: Message) => m.content.trim().length;
const cost = (ms: Message[]) => ms.reduce((n, m) => n + size(m) + AUDIT_OVERHEAD_CHARS, 0);

export interface AuditFit {
  /** Characters one request carries with everything complete. */
  total: number;
  fits: boolean;
  /** One answer per request: the question, your added information and that answer. */
  separate: { answerId: string; total: number; fits: boolean }[];
  separateFits: boolean;
  /** Whether it would fit with the earlier critiques left out. */
  fitsWithoutCritiques: boolean;
  budget: number;
}

export function auditFit(material: AuditMaterial, opts: { critiques: boolean }, budget = AUDIT_BUDGET_CHARS): AuditFit {
  const base = cost([material.question, ...material.evidence]);
  const answers = cost(material.answers);
  const critiques = opts.critiques ? cost(material.critiques) : 0;
  const total = base + answers + critiques;
  const separate = material.answers.map((a) => {
    const t = base + cost([a]);
    return { answerId: a.id, total: t, fits: t <= budget };
  });
  return {
    total,
    fits: total <= budget,
    separate,
    separateFits: separate.length > 0 && separate.every((s) => s.fits),
    fitsWithoutCritiques: base + answers <= budget,
    budget,
  };
}

/**
 * The cut for a partial audit: the largest number of characters per message such that
 * everything fits (shorter messages stay complete; only the longest are cut, to the same
 * length). Null when everything fits without cuts.
 */
export function cutLevel(sizes: number[], budget: number, overhead = AUDIT_OVERHEAD_CHARS): number | null {
  const sorted = [...sizes].sort((a, b) => a - b);
  let room = budget - overhead * sorted.length;
  if (sorted.reduce((n, s) => n + s, 0) <= room) return null;
  for (let i = 0; i < sorted.length; i++) {
    const level = Math.floor(room / (sorted.length - i));
    if (sorted[i] > level) return Math.max(0, level);
    room -= sorted[i];
  }
  return null;
}

/**
 * What one stored audit request carries if it is sent now: the messages it lists, with their
 * current text (an answer replaced by Retry since has its new text). The context builder sends
 * exactly these, and the Retry checks below measure exactly these.
 */
export function auditJobParts(a: AuditJob, byId: Map<string, Message>, selfId: string | null) {
  const question = byId.get(a.questionId) ?? null;
  const evidence = a.evidenceIds.map((id) => byId.get(id)).filter((m): m is Message => !!m && m.authorType === 'user' && !!m.content.trim());
  const answers = a.answerIds.map((id) => byId.get(id)).filter((m): m is Message => !!m && m.id !== selfId && isUsable(m));
  const critiques = a.critiqueIds.map((id) => byId.get(id)).filter((m): m is Message => !!m && m.id !== selfId && isUsable(m));
  return { question, evidence, answers, critiques, all: [...(question ? [question] : []), ...evidence, ...answers, ...critiques] };
}

/** Why a listed answer or critique can't be sent now. */
export type AuditGap = { id: string; why: 'running' | 'failed' | 'gone' };

export interface AuditRecheck {
  /** Everything listed is available and fits in one request, so it can be sent in full. */
  complete: boolean;
  /** Characters one request would carry with everything in full (labels included). */
  total: number;
  budget: number;
  /** The per-message cut a partial audit would apply, or null when nothing needs cutting. */
  cut: number | null;
  /** Listed messages (the question, your later messages, answers, critiques) that can't be sent now. */
  gaps: AuditGap[];
  /** The listed messages that would be sent, with their current length. */
  sizes: { id: string; chars: number }[];
}

/**
 * Can this stored audit request still be sent as it was planned, complete? Checked when you
 * press Retry and again on the server before anything is sent or cleared (1.5.0-rc.3).
 */
export function recheckAudit(a: AuditJob, byId: Map<string, Message>, selfId: string | null): AuditRecheck {
  const parts = auditJobParts(a, byId, selfId);
  const sizes = parts.all.map((m) => ({ id: m.id, chars: size(m) }));
  const cut = cutLevel(
    sizes.map((x) => x.chars),
    a.budgetChars,
  );
  const sent = new Set(parts.all.map((m) => m.id));
  const gaps: AuditGap[] = [a.questionId, ...a.evidenceIds, ...a.answerIds, ...a.critiqueIds]
    .filter((id) => !sent.has(id) && id !== selfId)
    .map((id) => {
      const m = byId.get(id);
      return { id, why: !m || m.authorType === 'user' ? 'gone' : m.status === 'waiting' || m.status === 'thinking' || m.status === 'responding' ? 'running' : 'failed' };
    });
  const total = sizes.reduce((n, x) => n + x.chars + AUDIT_OVERHEAD_CHARS, 0);
  return { complete: cut === null && gaps.length === 0, total, budget: a.budgetChars, cut, gaps, sizes };
}
