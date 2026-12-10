/**
 * Turn execution: persists messages, builds context, calls providers
 * concurrently, streams events, and isolates failures.
 *
 * Guarantees:
 *  - Only seats named in the plan are called (no background calls).
 *  - Jobs in a stage run concurrently; a slow or failing provider never blocks
 *    or discards another seat's answer (Promise.allSettled + per-job try/catch).
 *  - Every job is persisted with its full JobSpec, so Retry replays exactly
 *    the same request (routing, references, mode) for that one seat.
 *  - Partial output is persisted periodically so a page refresh mid-stream
 *    can still show progress.
 *  - Deleting a conversation mid-turn is safe: once its rows are gone, jobs
 *    abort their provider call, stop writing, and emit nothing further; no
 *    later stage starts. (The DELETE route also stops runs first.)
 */
import { getConversation, getMessage, getMessages, insertMessage, newId, renameConversation, updateMessage, type MessagePatch } from '../db/repo';
import type { DB } from '../db';
import { getParticipant, unavailableReason } from '../council/defaults';
import { scrubSecrets } from '../providers/keys';
import { billingOf, type ProviderResolver } from '../providers/registry';
import type { ContextReport, CouncilSettings, JobSpec, Message, ParticipantConfig, TurnEvent, TurnPlan } from '../types';
import { estimateCostUsd } from '../usage';
import { textFingerprint } from '../fingerprint';
import { describeAuditRetry } from './action-info';
import { recheckAudit } from './audit';
import { buildContext, type BuiltContext } from './context';
import { THIS_REQUEST } from './plan';
import { DEFAULT_TITLE, titleFromText } from './titles';

export interface ExecuteDeps {
  db: DB;
  settings: CouncilSettings;
  resolveProvider: ProviderResolver;
  emit: (event: TurnEvent) => void;
  signal?: AbortSignal;
  /** How often partial content is written to the database while streaming. */
  persistIntervalMs?: number;
}

const PERSIST_INTERVAL_MS = 800;

/** The model id sent to the provider: the plan model for plan seats (may be empty = tool default), else the API model. */
function requestModelFor(p: ParticipantConfig): string {
  return p.billing === 'api' ? p.modelId : (p.planModel ?? '');
}

/** What to record as the model before the provider reports the one it used. */
function modelLabelFor(p: ParticipantConfig): string {
  return p.billing === 'api' ? p.modelId : p.planModel || 'automatic';
}

/**
 * Thrown when a Retry of a Red Team audit can't be sent as it was asked for (complete, or one
 * answer complete), before anything is sent or cleared. The message says why; the card offers
 * the choices (a partial audit, or each answer separately).
 */
export class AuditRetryBlockedError extends Error {}

/** Thrown when a turn targets a conversation that no longer exists. */
export class ConversationGoneError extends Error {
  constructor() {
    super('This table was deleted.');
  }
}

export async function runTurn(deps: ExecuteDeps, conversationId: string, plan: TurnPlan): Promise<Message> {
  const { db, emit } = deps;
  const roundId = newId();
  if (!getConversation(db, conversationId)) throw new ConversationGoneError();

  const userMessage = insertMessage(db, {
    conversationId,
    authorType: 'user',
    participantId: null,
    providerId: null,
    modelId: null,
    displayName: 'You',
    role: null,
    content: plan.userMessage.content,
    completedAt: new Date().toISOString(),
    parentMessageId: plan.userMessage.parentMessageId,
    referencedMessageIds: plan.userMessage.referencedMessageIds,
    contextMessageIds: [],
    requestMessageId: null,
    roundId,
    roundLabel: plan.roundLabel,
    mode: plan.userMessage.mode,
    status: 'finished',
    error: null,
    usage: null,
    costUsd: null,
    latencyMs: null,
    mentions: plan.userMessage.mentions,
    job: null,
  });
  emit({ type: 'message', message: userMessage });
  maybeAutoTitle(deps, conversationId, userMessage);
  for (const text of plan.notices) emit({ type: 'notice', level: 'warning', text });

  let previousStage: string[] = [];
  let previousFailed: string[] = [];
  for (let s = 0; s < plan.stages.length; s++) {
    const stage = plan.stages[s];
    if (s > 0 && stage.some((j) => j.includePreviousStage) && previousStage.length === 0) {
      emit({ type: 'notice', level: 'warning', text: 'Skipped the next step because the previous step produced no answer. Retry it, then ask again.' });
      break;
    }
    if (deps.signal?.aborted) break;
    if (!getConversation(db, conversationId)) break; // deleted mid-turn: start nothing new

    const jobs = stage
      // "This request" (a Chairman summarizing the round asked in this turn) becomes the saved message's id.
      .map((job) => (job.anchorMessageId === THIS_REQUEST ? { ...job, anchorMessageId: userMessage.id } : job))
      .map((job) =>
        job.includePreviousStage
          ? {
              ...job,
              referencedMessageIds: Array.from(new Set([...job.referencedMessageIds, ...previousStage])),
              // Tell a follow-on Chairman which members did not produce an answer.
              missingParticipantIds: Array.from(new Set([...(job.missingParticipantIds ?? []), ...previousFailed])),
            }
          : job,
      );
    const placeholders = jobs.map((job) => createPlaceholder(deps, conversationId, job, userMessage, roundId));
    for (const p of placeholders) emit({ type: 'message', message: p });

    const results = await Promise.allSettled(placeholders.map((p, i) => runJob(deps, p, jobs[i], userMessage)));
    const settled = results.map((r, i) =>
      r.status === 'fulfilled' && r.value ? r.value : { ...placeholders[i], status: 'error' as const },
    );
    previousStage = settled.filter((m) => m.status === 'finished').map((m) => m.id);
    previousFailed = settled.filter((m) => m.status !== 'finished').map((m) => m.participantId!).filter(Boolean);
  }
  return userMessage;
}

/**
 * Re-run a single failed/cancelled (or finished) model message with its original job.
 *
 * A Red Team audit asked for as complete (or one answer complete) is first checked against the
 * answers as they are now: if it no longer fits in one request, or an answer it audits has no
 * finished text, nothing is sent and nothing is cleared (AuditRetryBlockedError). It is sent as
 * a partial audit only when you choose that (`coverage: 'partial'`).
 */
export async function retryMessage(deps: ExecuteDeps, messageId: string, opts: { coverage?: 'partial' } = {}): Promise<Message | null> {
  const { db, emit } = deps;
  const msg = getMessage(db, messageId);
  if (!msg || msg.authorType !== 'model' || !msg.job) throw new Error('Only model responses can be retried.');
  const job = auditJobForRetry(deps, msg, opts.coverage);
  if (msg.status === 'waiting' || msg.status === 'thinking' || msg.status === 'responding') {
    throw new Error('This response is still running.');
  }
  const participant = getParticipant(deps.settings, msg.job.participantId);
  if (!participant?.enabled) throw new Error(`${msg.displayName ?? 'This member'} is disabled — enable it in Settings to retry.`);
  const blocked = unavailableReason(deps.settings, participant.id);
  if (blocked) throw new Error(`${participant.displayName} can't be retried right now: ${blocked}`);
  const provider = deps.resolveProvider(participant);
  // Never let a retry quietly turn a plan answer into a paid one.
  if (billingOf(participant, provider) === 'api' && (msg.billing === 'plan' || msg.billing === 'mock')) {
    throw new Error(
      `${participant.displayName} is now set to "Paid API key", so retrying this answer would be billed to your API key. Ask again instead if that is what you want.`,
    );
  }
  const reset = updateMessage(db, messageId, {
    ...(job !== msg.job ? { job } : {}),
    content: '',
    status: 'waiting',
    error: null,
    // The previous send's record no longer describes this answer; the retry writes a new one.
    contextReport: null,
    usage: null,
    costUsd: null,
    latencyMs: null,
    completedAt: null,
    // Pick up any model/alias/billing fixes made in Settings since the failure.
    providerId: provider.id,
    modelId: provider.id === 'mock' ? 'mock-echo' : modelLabelFor(participant),
    displayName: participant.displayName,
    billing: billingOf(participant, provider),
  });
  if (!reset) throw new ConversationGoneError();
  emit({ type: 'message', message: reset });
  const request = msg.requestMessageId ? getMessage(db, msg.requestMessageId) : null;
  return runJob(deps, reset, job, request);
}

/**
 * The job a Retry sends. An audit is checked against what it was asked for (complete, or one
 * answer complete), also when you chose a partial audit on an earlier Retry: if that fits again,
 * it is sent as asked; if not, it is sent partial only when you choose that now.
 */
function auditJobForRetry(deps: ExecuteDeps, msg: Message, coverage: 'partial' | undefined): JobSpec {
  const job = msg.job!;
  if (coverage === 'partial' && !job.audit) throw new Error('Only a Red Team audit of the answers can be retried as a partial audit.');
  const a = job.audit;
  if (!a || (a.coverage === 'partial' && !a.retriedFrom)) return job; // a partial audit chosen from the start: cut to fit, as before
  const check = describeAuditRetry(msg, getMessages(deps.db, msg.conversationId), deps.settings);
  if (!check) {
    // It fits as asked: sent as asked (a partial choice then changes nothing).
    if (!a.retriedFrom) return job;
    const { retriedFrom, ...rest } = a;
    return { ...job, audit: { ...rest, coverage: retriedFrom } };
  }
  if (coverage !== 'partial') throw new AuditRetryBlockedError(check.problem);
  if (!check.partial.possible) throw new AuditRetryBlockedError(`${check.partial.reason} Nothing was sent, and this result stays as it is.`);
  return { ...job, audit: { ...a, coverage: 'partial', retriedFrom: a.retriedFrom ?? (a.coverage === 'separate' ? 'separate' : 'complete') } };
}

function createPlaceholder(deps: ExecuteDeps, conversationId: string, job: JobSpec, request: Message, roundId: string): Message {
  const participant = getParticipant(deps.settings, job.participantId);
  const provider = participant ? deps.resolveProvider(participant) : null;
  return insertMessage(deps.db, {
    conversationId,
    authorType: 'model',
    participantId: job.participantId,
    providerId: provider?.id ?? participant?.providerId ?? null,
    modelId: provider?.id === 'mock' ? 'mock-echo' : participant ? modelLabelFor(participant) : null,
    billing: participant && provider ? billingOf(participant, provider) : null,
    displayName: participant?.displayName ?? job.participantId,
    role: job.role,
    content: '',
    completedAt: null,
    parentMessageId: job.parentMessageId,
    referencedMessageIds: job.referencedMessageIds,
    contextMessageIds: [],
    requestMessageId: request.id,
    roundId,
    roundLabel: job.roundLabel,
    mode: job.mode,
    status: 'waiting',
    error: null,
    usage: null,
    costUsd: null,
    latencyMs: null,
    mentions: [],
    job,
  });
}

/**
 * What was sent, recorded at send time (for Details): for each included
 * message, the characters sent, its length and a fingerprint of its text, so a
 * later Retry that replaces that text can be recognized. Written with the
 * answer's final text, whose own fingerprint it carries.
 */
function contextRecord(ctx: BuiltContext, history: Message[], answerText: string): ContextReport {
  const byId = new Map(history.map((m) => [m.id, m]));
  return {
    v: 1,
    answer: textFingerprint(answerText),
    items: ctx.includedMessageIds.map((id) => ({
      id,
      sent: ctx.sentChars[id]?.sent ?? 0,
      total: ctx.sentChars[id]?.total ?? 0,
      fp: textFingerprint(byId.get(id)?.content ?? ''),
    })),
    omitted: ctx.omittedMessageIds,
  };
}

async function runJob(deps: ExecuteDeps, message: Message, job: JobSpec, request: Message | null): Promise<Message | null> {
  const { db, emit, settings } = deps;

  // Each job gets its own controller (chained to the turn's) so it can stop its
  // provider call by itself if its row disappears.
  const controller = new AbortController();
  const onTurnAbort = () => controller.abort(deps.signal?.reason);
  if (deps.signal?.aborted) onTurnAbort();
  else deps.signal?.addEventListener('abort', onTurnAbort, { once: true });

  let gone = false;
  /** Persist a patch; returns null (and stops the job) if the row was deleted. */
  const update = (patch: MessagePatch): Message | null => {
    if (gone) return null;
    const row = updateMessage(db, message.id, patch);
    if (!row) {
      gone = true;
      controller.abort(new DOMException('Conversation deleted', 'AbortError'));
    }
    return row;
  };
  const emitMessage = (row: Message | null) => {
    if (row) emit({ type: 'message', message: row });
  };

  try {
    const participant = getParticipant(settings, job.participantId);
    if (!participant) {
      const failed = update({ status: 'error', error: `Seat "${job.participantId}" no longer exists.`, completedAt: new Date().toISOString() });
      emitMessage(failed);
      return failed;
    }

    const started = Date.now();
    let content = '';
    let record: ((answerText: string) => ContextReport) | null = null;
    try {
      const provider = deps.resolveProvider(participant);
      const history = getMessages(db, message.conversationId);
      // Immediately before sending: an audit asked for as complete is sent only if it still is.
      if (job.audit && job.audit.coverage !== 'partial' && !recheckAudit(job.audit, new Map(history.map((m) => [m.id, m])), message.id).complete) {
        const check = describeAuditRetry({ ...message, job }, history, settings);
        const stopped = update({
          content: '',
          status: 'error',
          error: `Not sent. ${check?.why ?? 'This audit can no longer be sent complete.'}`,
          completedAt: new Date().toISOString(),
          contextReport: null,
        });
        emitMessage(stopped);
        return stopped;
      }
      const ctx = buildContext({
        job,
        messages: history,
        requestMessage: request,
        selfMessageId: message.id,
        settings,
      });
      record = (answerText) => contextRecord(ctx, history, answerText);
      const thinking = update({ contextMessageIds: ctx.includedMessageIds, status: 'thinking' });
      if (!thinking) return null;
      emitMessage(thinking);

      let lastPersist = Date.now();
      let responding = false;
      const interval = deps.persistIntervalMs ?? PERSIST_INTERVAL_MS;
      const result = await provider.streamMessage(
        {
          modelId: requestModelFor(participant),
          system: ctx.system,
          messages: [{ role: 'user', content: ctx.prompt }],
          temperature: participant.params.temperature,
          maxOutputTokens: participant.params.maxOutputTokens,
          reasoningEffort: participant.params.reasoningEffort,
          signal: controller.signal,
        },
        (delta) => {
          if (gone) return;
          if (!responding) {
            responding = true;
            if (!update({ status: 'responding' })) return;
            emit({ type: 'status', messageId: message.id, status: 'responding' });
          }
          content += delta;
          emit({ type: 'delta', messageId: message.id, text: delta });
          if (Date.now() - lastPersist > interval) {
            lastPersist = Date.now();
            update({ content });
          }
        },
      );
      if (gone) return null;

      const text = result.text || content;
      if (!text.trim()) throw new Error(`${participant.displayName} returned an empty response.`);
      const billing = billingOf(participant, provider);
      const done = update({
        content: text,
        status: 'finished',
        error: null,
        usage: result.usage,
        ...(result.model && billing === 'plan' ? { modelId: result.model } : {}),
        // Plan usage is included in the subscription: no per-request dollar estimate.
        costUsd: billing === 'api' ? estimateCostUsd(provider.id, participant.modelId, result.usage) : billing === 'mock' ? 0 : null,
        latencyMs: Date.now() - started,
        completedAt: new Date().toISOString(),
        contextReport: record(text),
      });
      emitMessage(done);
      return done;
    } catch (err) {
      if (gone) return null; // the conversation was deleted: nothing to record or report
      const aborted = controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      const reason = aborted ? 'Stopped.' : scrubSecrets(err instanceof Error ? err.message : String(err));
      if (!aborted) console.error(`[round-table] ${participant.displayName} failed: ${reason}`);
      const failed = update({
        content,
        status: aborted ? 'cancelled' : 'error',
        error: reason,
        latencyMs: Date.now() - started,
        completedAt: new Date().toISOString(),
        // What was sent with the request is known once the context was built, also when the answer failed or was stopped.
        contextReport: record ? record(content) : null,
      });
      emitMessage(failed);
      return failed;
    }
  } catch (err) {
    // Last-resort guard (e.g. the database became unavailable): never let a job reject.
    console.error(`[round-table] job for ${job.participantId} aborted: ${scrubSecrets(err instanceof Error ? err.message : String(err))}`);
    return null;
  } finally {
    deps.signal?.removeEventListener('abort', onTurnAbort);
  }
}

function maybeAutoTitle(deps: ExecuteDeps, conversationId: string, userMessage: Message): void {
  if (userMessage.mode !== 'user') return;
  const convo = getConversation(deps.db, conversationId);
  if (!convo || convo.titleIsCustom || convo.title !== DEFAULT_TITLE) return;
  const title = titleFromText(userMessage.content, deps.settings);
  if (title === DEFAULT_TITLE) return;
  renameConversation(deps.db, conversationId, title, false);
  const renamed = getConversation(deps.db, conversationId);
  if (renamed) deps.emit({ type: 'conversation', conversation: renamed });
}
