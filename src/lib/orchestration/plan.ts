/**
 * Turn planning: converts a user message or a council action into an explicit,
 * serialisable plan of model jobs. Pure — no I/O — so routing decisions are
 * fully unit-testable.
 *
 * Autonomy limit: a plan is finite by construction. The only multi-stage
 * plans are (a) members → Chairman and (b) a single handoff (A asks B, B
 * answers). Nothing here schedules further turns; every additional model call
 * requires another explicit user action.
 */
import { chairmanProblem, displayNameOf, enabledParticipants, getChairman, getParticipant, isCallable, namesFor } from '../council/defaults';
import type {
  CouncilAction,
  CouncilSettings,
  JobSpec,
  Message,
  MessageMode,
  TurnPlan,
} from '../types';
import { AUDIT_BUDGET_CHARS, auditFit, auditMaterial } from './audit';
import { isQuestion } from '../client/questions';
import { parseMentions, resolveRouting } from './mentions';
import { isUsable, resolveReferences } from './references';

export class PlanError extends Error {}

const CRITIQUE_INTENT =
  /\b(critique|criticize|criticise|critic|review|evaluate|assess|poke\s+holes|push\s*back|rebut|refute|fact[- ]?check|grade|disagree|what'?s\s+wrong\s+with)\b/i;
const REDTEAM_INTENT = /\bred[- ]?team(ing)?\b/i;
/** "@OpenAI ask Claude …" — the imperative must directly follow a single leading address. */
const HANDOFF_LEAD = /^[\s,:]+(?:(?:please|can\s+you|could\s+you)\s+)?ask\s+@?/i;

/** Maximum messages handed to the Chairman as explicit material. */
export const MAX_CHAIRMAN_MATERIAL = 40;

/**
 * A job's anchor that stands for the message being sent in this turn, whose id
 * is only known once it is saved. runTurn replaces it before the job runs or is
 * stored, so a stored job (and Retry) always carries the real id.
 */
export const THIS_REQUEST = '$this-request';

// ---------------------------------------------------------------------------
// Anchors: "the current discussion"
// ---------------------------------------------------------------------------

/**
 * The anchor is the most recent user question that the council answered
 * independently (a convened round with ≥2 independent answers). Council
 * actions — Synthesize, Debate, Consensus, Red Team the idea — operate on the
 * discussion that follows it.
 */
export function findAnchor(messages: Message[]): Message | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.authorType !== 'user') continue;
    const independent = messages.filter((x) => x.requestMessageId === m.id && x.mode === 'independent');
    if (independent.length >= 2) return m;
  }
  return null;
}

/** Usable model messages that belong to the discussion after `anchor`. */
export function discussionAfter(messages: Message[], anchor: Message | null): Message[] {
  const usable = messages.filter(isUsable);
  if (!anchor) return usable.slice(-MAX_CHAIRMAN_MATERIAL);
  return usable.filter((m) => m.seq > anchor.seq).slice(-MAX_CHAIRMAN_MATERIAL);
}

function councilOrder(settings: CouncilSettings, ids: Iterable<string>): string[] {
  const set = new Set(ids);
  return settings.participants.map((p) => p.id).filter((id) => set.has(id));
}

function baseJob(partial: Partial<JobSpec> & Pick<JobSpec, 'participantId' | 'mode'>): JobSpec {
  return {
    role: 'member',
    instruction: '',
    referencedMessageIds: [],
    parentMessageId: null,
    anchorMessageId: null,
    roundLabel: null,
    ...partial,
  };
}

// ---------------------------------------------------------------------------
// Typed messages
// ---------------------------------------------------------------------------

export interface MessageTurnInput {
  text: string;
  parentMessageId?: string | null;
  referencedMessageIds?: string[];
  messages: Message[];
  settings: CouncilSettings;
  /**
   * An explicit new question: the person asked it from the ask form and chose
   * who answers there (Everyone or picked models), rather than typing
   * @mentions. Two or more models then answer independently, as their own
   * round, even if the wording reads like a command ("Red-team my plan"), and
   * the discussion tools and a Chairman summary work on that round. Ignored for
   * replies, handoffs and messages that reference earlier answers.
   */
  newRound?: boolean;
}

export function planMessageTurn(input: MessageTurnInput): TurnPlan {
  const { settings, messages } = input;
  const text = input.text.trim();
  if (!text) throw new PlanError('Message is empty.');

  const parsed = parseMentions(text, settings);
  const parent = input.parentMessageId ? messages.find((m) => m.id === input.parentMessageId) ?? null : null;
  if (input.parentMessageId && !parent) throw new PlanError('The message being replied to no longer exists.');

  // Handoff is detected before routing so "@OpenAI ask @Claude …" addresses only OpenAI.
  const handoff = detectHandoff(text, parsed, settings);
  const routing = handoff
    ? { members: [handoff.from], chairman: false, chairmanId: null, defaulted: null, warnings: [] as string[] }
    : resolveRouting(parsed, settings, { replyToParticipantId: parent?.participantId ?? null });
  const notices = [...routing.warnings];
  if (routing.members.length === 0 && !routing.chairman) {
    if (enabledParticipants(settings).length === 0 && Object.keys(settings.unavailable ?? {}).length > 0) {
      throw new PlanError('Nobody at the table can answer yet. Connect your subscriptions in Council settings → Your subscriptions.');
    }
    throw new PlanError(notices.length ? notices.join(' ') : 'Nobody at the table can answer — enable a model in Settings.');
  }

  const instruction = parsed.cleanText || text;
  const anchor = findAnchor(messages);
  const allTargets = [...routing.members, ...(routing.chairmanId ? [routing.chairmanId] : [])];
  const convened = routing.defaulted === 'table' || parsed.table || !!input.newRound;

  const refs = resolveReferences({
    text,
    parsed,
    messages,
    settings,
    targets: allTargets,
    parentMessageId: parent?.id ?? null,
    explicitIds: input.referencedMessageIds,
  });

  const userMessage = {
    mode: 'user' as const,
    content: text,
    mentions: allTargets,
    parentMessageId: parent?.id ?? null,
    referencedMessageIds: refs.ids,
  };

  if (handoff) {
    const from = handoff.from;
    const to = handoff.to;
    // Include the addressee's latest answer so the question can be specific.
    const toLatest = [...messages].reverse().find((m) => isUsable(m) && m.participantId === to);
    const handoffRefs = Array.from(new Set([...refs.ids, ...(toLatest ? [toLatest.id] : [])]));
    const label = `${displayNameOf(settings, from)} → ${displayNameOf(settings, to)}`;
    return {
      userMessage: { ...userMessage, mentions: [from, to], referencedMessageIds: handoffRefs },
      roundLabel: label,
      notices,
      stages: [
        [
          baseJob({
            participantId: from,
            mode: 'handoff',
            instruction,
            referencedMessageIds: handoffRefs,
            parentMessageId: parent?.id ?? null,
            anchorMessageId: anchor?.id ?? null,
            roundLabel: label,
            handoff: { fromParticipantId: from, toParticipantId: to },
          }),
        ],
        [
          // Exactly one model-to-model turn: B answers A's question, then control returns to the user.
          baseJob({
            participantId: to,
            mode: 'handoff_reply',
            instruction,
            referencedMessageIds: handoffRefs,
            anchorMessageId: anchor?.id ?? null,
            roundLabel: label,
            includePreviousStage: true,
            handoff: { fromParticipantId: from, toParticipantId: to },
          }),
        ],
      ],
    };
  }

  // --- Members ---------------------------------------------------------------
  let mode: MessageMode;
  let roundLabel: string | null = null;
  // An explicit new question (newRound: asked from the ask form, not typed as @mentions) to two or
  // more models is always a new round, even when its words read like a command ("Red-team my
  // plan"): the person asked a question, so each model answers it independently and the tools
  // and a Chairman summary work on it. Typed commands and replies keep the rules below.
  const explicitRound = !!input.newRound && routing.members.length > 1 && refs.ids.length === 0 && !parent;
  if (explicitRound) {
    mode = 'independent';
    roundLabel = 'Independent answers';
  } else if (REDTEAM_INTENT.test(instruction)) {
    mode = 'redteam';
    roundLabel = 'Red Team';
  } else if (CRITIQUE_INTENT.test(instruction) && refs.ids.length > 0) {
    mode = 'critique';
    roundLabel = 'Critique';
  } else if (convened && routing.members.length > 1 && refs.ids.length === 0 && !parent) {
    // Convened question (no mention, @Table, or two or more models picked for a new question):
    // each seat answers without seeing the others. Only these rounds become the anchor for
    // Debate / Synthesize / Consensus / Red Team (the idea) / Final Verdict.
    mode = 'independent';
    roundLabel = 'Independent answers';
  } else {
    mode = 'directed';
  }

  const stages: JobSpec[][] = [];
  if (routing.members.length > 0) {
    stages.push(
      routing.members.map((pid) =>
        baseJob({
          participantId: pid,
          mode,
          instruction,
          referencedMessageIds: refs.ids,
          parentMessageId: parent?.id ?? null,
          // A typed red team with nothing referenced targets the idea in the request itself, not an older question.
          anchorMessageId: mode === 'redteam' && refs.ids.length === 0 ? null : (anchor?.id ?? null),
          roundLabel,
          redteam: mode === 'redteam' ? { target: refs.ids.length ? 'message' : 'idea', targetMessageId: refs.ids.at(-1) ?? null } : undefined,
        }),
      ),
    );
  }
  if (routing.chairmanId) {
    // A Chairman summary asked together with a new round summarizes that round: its
    // material is the members' new answers (added after they finish), not an older
    // round's discussion. Otherwise (a reply, one model, @Chairman alone) it reads the
    // discussion since the current round, as before.
    const ownRound = mode === 'independent' && routing.members.length > 0;
    const material = ownRound ? [...refs.ids] : Array.from(new Set([...discussionAfter(messages, anchor).map((m) => m.id), ...refs.ids]));
    stages.push([
      baseJob({
        participantId: routing.chairmanId,
        role: 'chairman',
        mode: 'chairman',
        synthesisKind: 'chairman',
        instruction,
        referencedMessageIds: material,
        parentMessageId: parent?.id ?? null,
        anchorMessageId: ownRound ? THIS_REQUEST : (anchor?.id ?? null),
        roundLabel: 'Chairman',
        includePreviousStage: routing.members.length > 0,
      }),
    ]);
  }

  return { userMessage, stages, roundLabel, notices };
}

function detectHandoff(text: string, parsed: ReturnType<typeof parseMentions>, settings: CouncilSettings): { from: string; to: string } | null {
  const leading = parsed.tokens.filter((t) => t.leading);
  if (leading.length !== 1 || leading[0].target?.kind !== 'participant') return null;
  if (parsed.table || parsed.chairman) return null;
  const from = leading[0].target.id;
  const rest = text.slice(leading[0].end);
  const lead = HANDOFF_LEAD.exec(rest);
  if (!lead) return null;
  const after = rest.slice(lead[0].length).toLowerCase();
  const enabled = enabledParticipants(settings);
  if (!enabled.some((p) => p.id === from)) return null;
  // Longest matching name wins; it must end at a word boundary and not be possessive ("ask Claude's …").
  const candidates = enabled
    .flatMap((p) => namesFor(p).map((n) => ({ id: p.id, name: n.toLowerCase() })))
    .sort((a, b) => b.name.length - a.name.length);
  for (const c of candidates) {
    if (!after.startsWith(c.name)) continue;
    const next = after.slice(c.name.length);
    if (/^[a-z0-9_]/.test(next) || /^['’]s\b/.test(next)) continue;
    if (c.id === from) return null;
    // Nobody else may be addressed alongside the handoff.
    if (parsed.targets.some((t) => t !== from && t !== c.id)) return null;
    return { from, to: c.id };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Council actions
// ---------------------------------------------------------------------------

export function planAction(action: CouncilAction, messages: Message[], settings: CouncilSettings): TurnPlan {
  const anchor = findAnchor(messages);
  const byId = new Map(messages.map((m) => [m.id, m]));

  switch (action.kind) {
    case 'synthesize':
    case 'verdict':
    case 'consensus': {
      const chair = getChairman(settings);
      if (!chair) throw new PlanError(chairmanProblem(settings));
      const discussion = discussionAfter(messages, anchor);
      if (discussion.length === 0) throw new PlanError('There is nothing to synthesize yet — convene the Table first.');
      const mode: MessageMode = action.kind === 'synthesize' ? 'synthesis' : action.kind;
      const label = action.kind === 'synthesize' ? 'Synthesis' : action.kind === 'verdict' ? 'Final Verdict' : 'Consensus';
      const missing = missingSeats(messages, anchor, settings);
      return {
        userMessage: {
          mode: 'action',
          content: label,
          mentions: [chair.id],
          parentMessageId: null,
          referencedMessageIds: discussion.map((m) => m.id),
        },
        roundLabel: label,
        notices: missing.length
          ? [`No usable answer from ${missing.map((id) => displayNameOf(settings, id)).join(', ')} — the Chairman will be told.`]
          : [],
        stages: [
          [
            baseJob({
              participantId: chair.id,
              role: 'chairman',
              mode,
              synthesisKind: mode as JobSpec['synthesisKind'],
              instruction: label,
              referencedMessageIds: discussion.map((m) => m.id),
              anchorMessageId: anchor?.id ?? null,
              roundLabel: label,
              missingParticipantIds: missing,
            }),
          ],
        ],
      };
    }

    case 'debate': {
      if (!anchor) throw new PlanError('Convene the Table first — a debate needs independent answers to compare.');
      const chain = messages.filter(
        (m) => isUsable(m) && m.seq > anchor.seq && (m.mode === 'independent' || m.mode === 'debate'),
      );
      const enabledIds = new Set(enabledParticipants(settings).map((p) => p.id));
      const latest = new Map<string, Message>();
      for (const m of chain) if (m.participantId && enabledIds.has(m.participantId)) latest.set(m.participantId, m);
      const seats = councilOrder(settings, latest.keys());
      if (seats.length < 2) throw new PlanError('A debate needs at least two members with answers.');
      const lastRound = Math.max(1, ...chain.filter((m) => m.mode === 'debate').map((m) => m.job?.debate?.round ?? 2));
      const round = lastRound + 1;
      const label = `Debate — Round ${round}`;
      const missing = missingSeats(messages, anchor, settings).filter((id) => !seats.includes(id));
      return {
        userMessage: {
          mode: 'action',
          content: label,
          mentions: seats,
          parentMessageId: null,
          referencedMessageIds: seats.map((s) => latest.get(s)!.id),
        },
        roundLabel: label,
        notices: missing.length
          ? [`${missing.map((id) => displayNameOf(settings, id)).join(', ')} has no answer and sits this round out.`]
          : [],
        stages: [
          seats.map((pid) => {
            const own = latest.get(pid)!;
            const others = seats.filter((s) => s !== pid).map((s) => latest.get(s)!.id);
            return baseJob({
              participantId: pid,
              mode: 'debate',
              instruction: label,
              referencedMessageIds: [own.id, ...others],
              anchorMessageId: anchor.id,
              roundLabel: label,
              debate: { round, ownMessageId: own.id, otherMessageIds: others },
              missingParticipantIds: missing,
            });
          }),
        ],
      };
    }

    case 'redteam': {
      if (action.target === 'answers') {
        // A named question (offered when a Retry of an older audit can't be sent complete), else the newest.
        if (!action.questionId) return planAudit(action, messages, settings, anchor);
        const question = byId.get(action.questionId);
        if (!question || !isQuestion(question)) throw new PlanError('That question is not in this conversation.');
        return planAudit(action, messages, settings, question);
      }
      let targetMsg: Message | null = null;
      let refs: string[] = [];
      if (action.target === 'message') {
        targetMsg = action.messageId ? byId.get(action.messageId) ?? null : null;
        if (!targetMsg || !isUsable(targetMsg)) throw new PlanError('Pick a finished response to red-team.');
        refs = [targetMsg.id];
      } else {
        // "The idea": the user's question plus the current council conclusion, if any.
        const conclusion = [...discussionAfter(messages, anchor)]
          .reverse()
          .find((m) => m.role === 'chairman');
        refs = conclusion ? [conclusion.id] : [];
        if (!anchor && refs.length === 0) {
          const lastUser = [...messages].reverse().find((m) => m.authorType === 'user' && m.mode === 'user');
          if (!lastUser) throw new PlanError('There is no idea to red-team yet.');
        }
      }
      const enabled = enabledParticipants(settings).map((p) => p.id);
      let seats = (action.participantIds ?? []).filter((id) => enabled.includes(id));
      if (action.participantIds?.length && seats.length === 0) throw new PlanError('The chosen members are disabled.');
      if (seats.length === 0 && action.target === 'idea' && anchor) {
        // The whole idea is challenged by the models that took part in the current round.
        seats = roundSeats(messages, anchor).filter((id) => enabled.includes(id));
      }
      if (seats.length === 0) {
        seats = enabled.filter((id) => id !== targetMsg?.participantId);
        if (seats.length === 0) seats = enabled;
      }
      if (seats.length === 0) throw new PlanError('No enabled members to run a red team.');
      const label = 'Red Team';
      const anchorOrLastUser =
        anchor ?? [...messages].reverse().find((m) => m.authorType === 'user' && m.mode === 'user') ?? null;
      const content = targetMsg ? `Red team ${targetMsg.displayName ?? 'this'}'s response` : 'Red team the idea';
      return {
        userMessage: {
          mode: 'action',
          content,
          mentions: councilOrder(settings, seats),
          parentMessageId: targetMsg?.id ?? null,
          referencedMessageIds: refs,
        },
        roundLabel: label,
        notices: [],
        stages: [
          councilOrder(settings, seats).map((pid) =>
            baseJob({
              participantId: pid,
              mode: 'redteam',
              instruction: content,
              referencedMessageIds: refs,
              parentMessageId: targetMsg?.id ?? null,
              anchorMessageId: anchorOrLastUser?.id ?? null,
              roundLabel: label,
              redteam: { target: action.target, targetMessageId: targetMsg?.id ?? null },
            }),
          ),
        ],
      };
    }

    case 'critique': {
      const target = byId.get(action.messageId);
      if (!target || !isUsable(target)) throw new PlanError('Pick a finished response to critique.');
      const enabled = enabledParticipants(settings).map((p) => p.id);
      const seats = councilOrder(settings, action.participantIds.filter((id) => enabled.includes(id)));
      if (seats.length === 0) throw new PlanError('Choose at least one enabled member to critique.');
      const content = `Critique ${target.displayName ?? 'this'}'s response`;
      return {
        userMessage: {
          mode: 'action',
          content,
          mentions: seats,
          parentMessageId: target.id,
          referencedMessageIds: [target.id],
        },
        roundLabel: 'Critique',
        notices: [],
        stages: [
          seats.map((pid) =>
            baseJob({
              participantId: pid,
              mode: 'critique',
              instruction: content,
              referencedMessageIds: [target.id],
              parentMessageId: target.id,
              anchorMessageId: target.requestMessageId,
              roundLabel: 'Critique',
            }),
          ),
        ],
      };
    }

    case 'chairman_review': {
      const chair = getChairman(settings);
      if (!chair) throw new PlanError(chairmanProblem(settings));
      const target = byId.get(action.messageId);
      if (!target || !isUsable(target)) throw new PlanError('Pick a finished response to send to the Chairman.');
      const content = `Send ${target.displayName ?? 'this'}'s response to the Chairman`;
      return {
        userMessage: {
          mode: 'action',
          content,
          mentions: [chair.id],
          parentMessageId: target.id,
          referencedMessageIds: [target.id],
        },
        roundLabel: 'Chairman',
        notices: [],
        stages: [
          [
            baseJob({
              participantId: chair.id,
              role: 'chairman',
              mode: 'review',
              synthesisKind: 'review',
              instruction: content,
              referencedMessageIds: [target.id],
              parentMessageId: target.id,
              anchorMessageId: target.requestMessageId,
              roundLabel: 'Chairman review',
            }),
          ],
        ],
      };
    }
  }
}

const thousands = (n: number) => `about ${(Math.round(n / 1000) * 1000).toLocaleString('en-US')}`;

/** Why a complete audit can't be sent in one request, and what to do instead. */
export function auditTooLong(total: number, budget: number, critiquesIncluded: boolean, fitsWithoutCritiques: boolean): string {
  const fix = critiquesIncluded && fitsWithoutCritiques ? 'Leave out the earlier critiques, audit each answer separately, or run a partial audit.' : 'Audit each answer separately, or run a partial audit that is cut to fit and labelled partial.';
  return `Too long for one complete audit: ${thousands(total)} characters, and one request carries up to ${thousands(budget)}. ${fix}`;
}

/**
 * Red Team: audit the answers. See orchestration/audit.ts. One request per reviewer with every
 * answer ('complete' or 'partial'), or one per reviewer and answer ('separate').
 */
function planAudit(action: Extract<CouncilAction, { kind: 'redteam'; target: 'answers' }>, messages: Message[], settings: CouncilSettings, anchor: Message | null): TurnPlan {
  if (!anchor) throw new PlanError('Ask two or more models a question first — the audit checks the answers to a question.');
  const material = auditMaterial(messages, anchor);
  if (material.answers.length === 0) throw new PlanError('This question has no finished answers to audit yet.');
  const withCritiques = !!action.critiques && material.critiques.length > 0;
  const fit = auditFit(material, { critiques: withCritiques });
  let coverage = action.coverage ?? 'complete';
  if (coverage === 'partial' && fit.fits) coverage = 'complete'; // nothing would be cut
  if (coverage === 'complete' && !fit.fits) throw new PlanError(auditTooLong(fit.total, fit.budget, withCritiques, fit.fitsWithoutCritiques));
  if (coverage === 'separate') {
    if (withCritiques) throw new PlanError('Auditing each answer separately leaves out earlier critiques. Untick them, or run the audit with all answers together.');
    if (!fit.separateFits) throw new PlanError(`Even one answer with the question is too long for a complete audit (${thousands(Math.max(...fit.separate.map((x) => x.total)))} characters). Run a partial audit instead.`);
  }

  const enabled = enabledParticipants(settings).map((p) => p.id);
  let seats = (action.participantIds ?? []).filter((id) => enabled.includes(id));
  if (action.participantIds?.length && seats.length === 0) throw new PlanError('The chosen members are disabled.');
  if (seats.length === 0) seats = roundSeats(messages, anchor).filter((id) => enabled.includes(id));
  if (seats.length === 0) seats = enabled;
  if (seats.length === 0) throw new PlanError('None of the models can be asked right now. Connect them in Settings → Your subscriptions.');
  seats = councilOrder(settings, seats);

  const label = coverage === 'partial' ? 'Partial Red Team audit' : coverage === 'separate' ? 'Red Team audit, one answer per request' : 'Red Team audit';
  const n = material.critiques.length;
  const critiquesText = withCritiques ? `with ${n} earlier critique${n === 1 ? '' : 's'}, labelled` : n ? 'earlier critiques not included' : 'no earlier critiques';
  const coverageText = coverage === 'partial' ? 'partial: cut to fit' : coverage === 'separate' ? 'each answer in its own request, complete' : 'complete';
  const content = `Red Team: audit the answers to question ${material.questionNumber} (${coverageText}; ${critiquesText})`;
  const groups = coverage === 'separate' ? material.answers.map((a) => [a]) : [material.answers];
  const job = (pid: string, answers: Message[]) =>
    baseJob({
      participantId: pid,
      mode: 'redteam',
      instruction: content,
      referencedMessageIds: answers.map((a) => a.id),
      anchorMessageId: anchor.id,
      roundLabel: label,
      redteam: { target: 'answers', targetMessageId: null },
      audit: {
        questionId: anchor.id,
        answerIds: answers.map((a) => a.id),
        evidenceIds: material.evidence.map((m) => m.id),
        critiqueIds: withCritiques ? material.critiques.map((m) => m.id) : [],
        coverage,
        priorAudits: material.priorAudits,
        budgetChars: AUDIT_BUDGET_CHARS,
      },
    });
  return {
    userMessage: {
      mode: 'action',
      content,
      mentions: seats,
      parentMessageId: null,
      referencedMessageIds: material.answers.map((a) => a.id),
    },
    roundLabel: label,
    notices: material.missing.length
      ? [`${material.missing.map((m) => m.displayName ?? displayNameOf(settings, m.participantId)).join(', ')} has no finished answer to this question, so there is nothing of theirs to audit.`]
      : [],
    // Separate audits: one stage per answer, so no model is asked two things at the same time.
    stages: groups.map((answers) => seats.map((pid) => job(pid, answers))),
  };
}

/** The seats that were asked in a round (its independent answers), in council order of appearance. */
export function roundSeats(messages: Message[], anchor: Message): string[] {
  return [
    ...new Set(
      messages.filter((m) => m.requestMessageId === anchor.id && m.authorType === 'model' && m.role === 'member').map((m) => m.participantId!),
    ),
  ];
}

/**
 * Enabled seats that were asked in the anchor round but have no usable answer
 * anywhere in the discussion (e.g. their request failed and was not retried).
 */
export function missingSeats(messages: Message[], anchor: Message | null, settings: CouncilSettings): string[] {
  if (!anchor) return [];
  const asked = new Set(
    messages.filter((m) => m.requestMessageId === anchor.id && m.authorType === 'model').map((m) => m.participantId!),
  );
  const answered = new Set(discussionAfter(messages, anchor).map((m) => m.participantId));
  return councilOrder(
    settings,
    [...asked].filter((id) => !answered.has(id) && isCallable(settings, id)),
  );
}
