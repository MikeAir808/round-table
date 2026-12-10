/**
 * Context construction: decides exactly which conversation messages a model
 * receives for a job, and assembles the final prompt.
 *
 * Layers (in priority order):
 *   1. the user's request (or the council action)
 *   2. directly referenced messages — each up to REFERENCE_CHARS
 *   3. the reply/parent chain
 *   4. nearby conversation — a bounded recent window, truncated per message
 *   5. council context — original question, debate material, full discussion
 *      for the Chairman
 *
 * Everything included is reported back as `includedMessageIds` and stored on
 * the response, which powers the "Context sent to this model" panel.
 *
 * Extension point: summarisation, semantic retrieval, per-model token budgets
 * and long-term memory all slot in by replacing `selectNearby` /
 * `selectChairmanDiscussion` without changing callers.
 */
import { displayNameOf, getChairman, getParticipant, isCallable } from '../council/defaults';
import { getCatalogEntry } from '../providers/catalog';
import { requestHeading, systemPrompt, taskFor, type SeatInfo } from '../prompts/templates';
import type { CouncilSettings, JobSpec, Message } from '../types';
import { auditJobParts, cutLevel, isAudit } from './audit';
import { isUsable } from './references';

export const NEARBY_WINDOW = 10;
export const NEARBY_CHARS = 3000;
export const REFERENCE_CHARS = 30000;
export const CHAIRMAN_BUDGET_CHARS = 200000;
export const PARENT_CHAIN_DEPTH = 3;

export interface ContextInput {
  job: JobSpec;
  /** All messages in the conversation, ordered by seq. */
  messages: Message[];
  /** The user/action message that triggered this job. */
  requestMessage: Message | null;
  /** The (placeholder) message this job writes into; never part of its own context. */
  selfMessageId: string | null;
  settings: CouncilSettings;
}

export interface BuiltContext {
  system: string;
  prompt: string;
  includedMessageIds: string[];
  /**
   * Reporting only (the prompt is the same without it): for each included
   * message, how many characters of it were sent and how long it is. A
   * message is cut when it is longer than its section's limit.
   */
  sentChars: Record<string, { sent: number; total: number }>;
  /** Chairman jobs: messages from the anchor onward left out because of the character budget. */
  omittedMessageIds: string[];
}

const CHAIRMAN_MODES = new Set(['synthesis', 'verdict', 'consensus', 'chairman', 'review']);

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…[truncated ${text.length - max} characters]`;
}

function seatInfo(settings: CouncilSettings, id: string): SeatInfo {
  const p = getParticipant(settings, id);
  return {
    name: p?.displayName ?? id,
    vendor: p ? getCatalogEntry(p.providerId).name : 'unknown',
    modelId: p?.modelId ?? 'unknown',
  };
}

function authorLabel(m: Message, selfId: string, settings: CouncilSettings): string {
  if (m.authorType === 'user') return m.mode === 'action' ? 'User (council action)' : 'User';
  const name = m.displayName ?? displayNameOf(settings, m.participantId);
  const you = m.participantId === selfId ? ' (you)' : '';
  const chair = m.role === 'chairman' ? ' · as Chairman' : '';
  return `${name}${you}${chair}`;
}

function renderMessage(m: Message, selfId: string, settings: CouncilSettings, maxChars: number, report?: BuiltContext['sentChars']): string {
  const kind = m.roundLabel ? ` kind="${m.roundLabel}"` : '';
  const text = m.content.trim();
  if (report) {
    const sent = Math.min(text.length, maxChars);
    report[m.id] = { sent: Math.max(sent, report[m.id]?.sent ?? 0), total: text.length };
  }
  return `<message ref="#${m.seq}" author="${authorLabel(m, selfId, settings)}"${kind}>\n${truncate(text, maxChars)}\n</message>`;
}

/** Messages that are meaningful as conversation context. */
function isContextual(m: Message): boolean {
  if (m.authorType === 'user') return m.mode === 'user' && m.content.trim().length > 0;
  return isUsable(m);
}

function selectNearby(before: Message[], exclude: Set<string>): Message[] {
  return before.filter((m) => isContextual(m) && !exclude.has(m.id)).slice(-NEARBY_WINDOW);
}

/**
 * Full discussion for the Chairman: from the anchor onward, newest kept first when over budget.
 * Only messages the request could see compete for the budget: those written before it (`cutoff`)
 * and its explicit material (which includes a previous stage's answers). So a Retry after the
 * conversation has grown sends what the original request had, and later messages never push
 * its older ones out.
 */
function selectChairmanDiscussion(
  all: Message[],
  anchor: Message | null,
  material: Set<string>,
  selfMessageId: string | null,
  cutoff: number,
  omitted: Message[] = [],
): Message[] {
  const start = anchor ? anchor.seq : -Infinity;
  const pool = all.filter(
    (m) => m.id !== selfMessageId && ((m.seq >= start && m.seq < cutoff && isContextual(m)) || (material.has(m.id) && isUsable(m))),
  );
  const kept: Message[] = [];
  let budget = CHAIRMAN_BUDGET_CHARS;
  for (let i = pool.length - 1; i >= 0; i--) {
    const cost = pool[i].content.length + 200;
    if (cost > budget && kept.length > 0 && pool[i].id !== anchor?.id) {
      omitted.unshift(pool[i]);
      continue;
    }
    budget -= cost;
    kept.unshift(pool[i]);
  }
  return kept;
}

export function buildContext(input: ContextInput): BuiltContext {
  const { job, messages, requestMessage, selfMessageId, settings } = input;
  const selfId = job.participantId;
  const self = seatInfo(settings, selfId);
  const byId = new Map(messages.map((m) => [m.id, m]));
  const chair = getChairman(settings);

  const system = systemPrompt({
    self,
    others: settings.participants.filter((p) => isCallable(settings, p.id) && p.id !== selfId).map((p) => seatInfo(settings, p.id)),
    chairmanName: chair?.displayName ?? null,
    isChairman: job.role === 'chairman',
  });

  const included = new Set<string>();
  const sections: string[] = [];
  const sentChars: BuiltContext['sentChars'] = {};
  const omitted: Message[] = [];
  const anchor = job.anchorMessageId ? byId.get(job.anchorMessageId) ?? null : null;
  const referenced = job.referencedMessageIds
    .map((id) => byId.get(id))
    .filter((m): m is Message => !!m && m.id !== selfMessageId && (isUsable(m) || m.authorType === 'user'));
  const missingNames = (job.missingParticipantIds ?? []).map((id) => displayNameOf(settings, id));
  let materialAuthors = Array.from(
    new Set(referenced.filter((m) => m.authorType === 'model').map((m) => m.displayName ?? displayNameOf(settings, m.participantId))),
  );

  // Messages strictly before the request are "history". Later messages (e.g. a
  // previous stage's output) can only arrive via explicit references.
  const cutoff = requestMessage ? requestMessage.seq : Infinity;
  let auditCut = false;
  let auditInfo: { answers: number; critiques: number; coverage: string } | undefined;
  const before = messages.filter((m) => m.seq < cutoff && m.id !== selfMessageId);

  if (CHAIRMAN_MODES.has(job.mode)) {
    // ---- Chairman: the complete relevant discussion, chronologically ----------
    const material = new Set(referenced.map((m) => m.id));
    const discussion = selectChairmanDiscussion(messages, anchor, material, selfMessageId, cutoff, omitted);
    if (discussion.length) {
      sections.push(`## Council discussion\n${discussion.map((m) => renderMessage(m, selfId, settings, REFERENCE_CHARS, sentChars)).join('\n\n')}`);
      discussion.forEach((m) => included.add(m.id));
    }
    if (job.mode === 'review') {
      const target = referenced.find((m) => m.authorType === 'model');
      if (target) {
        sections.push(`## Response under review (${target.displayName})\nSee message #${target.seq} above.`);
        included.add(target.id);
      }
    }
    materialAuthors = materialAuthors.filter(Boolean);
  } else if (job.mode === 'debate' && job.debate) {
    // ---- Debate: explicit, structured material only -------------------------
    if (anchor) {
      sections.push(`## Original question\n${renderMessage(anchor, selfId, settings, REFERENCE_CHARS, sentChars)}`);
      included.add(anchor.id);
    }
    const own = job.debate.ownMessageId ? byId.get(job.debate.ownMessageId) : undefined;
    if (own) {
      sections.push(`## Your previous answer\n${renderMessage(own, selfId, settings, REFERENCE_CHARS, sentChars)}`);
      included.add(own.id);
    }
    const others = job.debate.otherMessageIds.map((id) => byId.get(id)).filter((m): m is Message => !!m);
    if (others.length) {
      sections.push(`## Other members' answers\n${others.map((m) => renderMessage(m, selfId, settings, REFERENCE_CHARS, sentChars)).join('\n\n')}`);
      others.forEach((m) => included.add(m.id));
    }
  } else if (job.mode === 'redteam' && job.audit) {
    // ---- Red Team audit: the question, your added information and the original answers, in full ----
    const a = job.audit;
    const { question, evidence, answers, critiques, all } = auditJobParts(a, byId, selfMessageId);
    // Never more than one request can carry. Only a partial audit you chose is cut; the cuts are
    // marked in the text and recorded. (A complete or one-answer audit that no longer fits, or has
    // lost an answer, is stopped before it is sent: recheckAudit in execute.ts.)
    const level = cutLevel(all.map((m) => m.content.trim().length), a.budgetChars);
    const cap = level ?? Number.POSITIVE_INFINITY;
    auditCut = level !== null;
    const render = (m: Message) => renderMessage(m, selfId, settings, cap, sentChars);
    if (question) sections.push(`## The question (as the user asked it, with the information they supplied in it)\n${render(question)}`);
    if (evidence.length) {
      sections.push(
        `## Information the user added later on this question (their own follow-up messages; the replies to them are not included)\n${evidence.map(render).join('\n\n')}`,
      );
    }
    if (answers.length) {
      sections.push(`## The original answer${answers.length === 1 ? '' : 's'} to audit\n${answers.map(render).join('\n\n')}`);
    }
    if (critiques.length) {
      const describe = (m: Message) => {
        const target = m.job?.parentMessageId ? byId.get(m.job.parentMessageId) : undefined;
        const what = isAudit(m) ? 'Red Team audit of the answers' : m.mode === 'review' ? 'Chairman review' : m.mode === 'critique' ? 'critique' : m.job?.redteam?.target === 'message' ? 'Red Team review' : 'Red Team challenge of the idea';
        const of = target?.authorType === 'model' ? ` of ${target.displayName ?? displayNameOf(settings, target.participantId)}'s ${target.requestMessageId === a.questionId ? 'original answer' : 'reply'}` : '';
        return `Earlier ${what}${of}, by ${m.displayName ?? displayNameOf(settings, m.participantId)}:\n${render(m)}`;
      };
      sections.push(`## Earlier critiques of these answers (for reference only: they are not part of the answers)\n${critiques.map(describe).join('\n\n')}`);
    }
    for (const m of all) included.add(m.id);
    materialAuthors = answers.map((m) => m.displayName ?? displayNameOf(settings, m.participantId));
    auditInfo = { answers: answers.length, critiques: critiques.length, coverage: a.retriedFrom === 'separate' ? 'separate' : a.coverage };
  } else {
    // ---- Everyone else: nearby window + parent chain + referenced (up to REFERENCE_CHARS each)
    const materialIds = new Set(referenced.map((m) => m.id));
    // Parent chain (reply-to relationships), walking upward.
    let parent = job.parentMessageId ? byId.get(job.parentMessageId) : undefined;
    for (let depth = 0; parent && depth < PARENT_CHAIN_DEPTH; depth++) {
      if (parent.id !== selfMessageId && (isUsable(parent) || parent.authorType === 'user')) materialIds.add(parent.id);
      parent = parent.parentMessageId ? byId.get(parent.parentMessageId) : undefined;
    }

    const nearby = selectNearby(before, materialIds);
    // Anchor question for council follow-ups, if it scrolled out of the window.
    if (anchor && !nearby.some((m) => m.id === anchor.id) && !materialIds.has(anchor.id) && job.mode !== 'independent') {
      sections.push(`## Original question to the council\n${renderMessage(anchor, selfId, settings, REFERENCE_CHARS, sentChars)}`);
      included.add(anchor.id);
    }
    if (nearby.length) {
      sections.push(
        `## Conversation so far (most recent ${nearby.length} messages)\n${nearby.map((m) => renderMessage(m, selfId, settings, NEARBY_CHARS, sentChars)).join('\n\n')}`,
      );
      nearby.forEach((m) => included.add(m.id));
    }

    const material = messages.filter((m) => materialIds.has(m.id));
    if (job.mode === 'handoff_reply') {
      // The question is the asking member's handoff message from *this* turn (the latest one).
      const question = [...material]
        .reverse()
        .find((m) => m.mode === 'handoff' && m.participantId === job.handoff?.fromParticipantId && (!requestMessage || m.requestMessageId === requestMessage.id));
      const rest = material.filter((m) => m !== question);
      if (rest.length) {
        sections.push(`## Referenced messages\n${rest.map((m) => renderMessage(m, selfId, settings, REFERENCE_CHARS, sentChars)).join('\n\n')}`);
        rest.forEach((m) => included.add(m.id));
      }
      if (question) {
        sections.push(`## Question from ${question.displayName}\n${renderMessage(question, selfId, settings, REFERENCE_CHARS, sentChars)}`);
        included.add(question.id);
      }
    } else if (material.length) {
      const heading =
        job.mode === 'critique' || (job.mode === 'redteam' && job.redteam?.target === 'message')
          ? 'Material under review'
          : job.mode === 'redteam'
            ? "Council's current conclusion"
            : 'Referenced messages';
      sections.push(`## ${heading}\n${material.map((m) => renderMessage(m, selfId, settings, REFERENCE_CHARS, sentChars)).join('\n\n')}`);
      material.forEach((m) => included.add(m.id));
    }

    if (job.mode === 'redteam' && job.redteam?.target === 'idea' && anchor && !included.has(anchor.id)) {
      sections.push(`## The user's idea / original question\n${renderMessage(anchor, selfId, settings, REFERENCE_CHARS, sentChars)}`);
      included.add(anchor.id);
    }
  }

  const fromName = job.handoff ? displayNameOf(settings, job.handoff.fromParticipantId) : undefined;
  const toName = job.handoff ? displayNameOf(settings, job.handoff.toParticipantId) : undefined;
  sections.push(`## Your task\n${taskFor({ job, selfName: self.name, materialAuthors, fromName, toName, missingNames, hasAnchor: !!anchor, audit: auditInfo && { ...auditInfo, cut: auditCut } })}`);

  const heading = requestHeading(job, self.name);
  // A partial Retry you chose of an audit asked for as complete: the request says what is sent now.
  const requestText = (
    job.audit?.retriedFrom && job.audit.coverage === 'partial'
      ? job.instruction.replace(/\((complete|each answer in its own request, complete);/, '(partial: cut to fit, chosen on Retry;')
      : job.instruction
  ).trim();
  if (heading && requestText) sections.push(`## ${heading}\n${requestText}`);
  if (requestMessage) {
    included.add(requestMessage.id);
    // Your request itself is sent as the instruction, uncut.
    const total = requestMessage.content.trim().length;
    sentChars[requestMessage.id] ??= { sent: total, total };
  }

  const ordered = messages.filter((m) => included.has(m.id)).map((m) => m.id);
  return {
    system,
    prompt: sections.join('\n\n'),
    includedMessageIds: ordered,
    sentChars,
    omittedMessageIds: omitted.map((m) => m.id),
  };
}
