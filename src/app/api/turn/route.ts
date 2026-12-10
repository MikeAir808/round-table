/**
 * POST /api/turn — the single entry point for model calls.
 *
 * Accepts a typed message, a council action, or a retry; validates it; plans
 * it (pure routing); then streams NDJSON TurnEvents while jobs execute.
 * Planning errors (e.g. only unknown @mentions) return 400 before any model is
 * called or anything is persisted.
 */
import { getDb } from '@/lib/db';
import { createConversation, getConversation, getMessage, getMessages } from '@/lib/db/repo';
import { describeAuditRetry } from '@/lib/orchestration/action-info';
import { isAudit } from '@/lib/orchestration/audit';
import { ConversationGoneError, retryMessage, runTurn } from '@/lib/orchestration/execute';
import { scrubSecrets } from '@/lib/providers/keys';
import { PlanError, planAction, planMessageTurn } from '@/lib/orchestration/plan';
import { finishRun, registerRun } from '@/lib/orchestration/runs';
import { defaultResolver } from '@/lib/providers/registry';
import { effectiveSettings, guardMutation, jsonError } from '@/lib/server/http';
import type { TurnEvent, TurnPlan } from '@/lib/types';
import { turnRequestSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;

  const parsed = turnRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(`Invalid request: ${parsed.error.issues[0]?.message ?? 'bad body'}`);
  const body = parsed.data;

  const db = getDb();
  // Saved settings plus which seats can be called right now (unconnected seats are never called).
  const settings = await effectiveSettings();

  let conversationId = body.conversationId ?? null;
  if (conversationId && !getConversation(db, conversationId)) return jsonError('Conversation not found.', 404);
  const history = conversationId ? getMessages(db, conversationId) : [];

  // Plan before creating anything so a routing mistake never persists or calls a model.
  let plan: TurnPlan | null = null;
  try {
    if (body.type === 'message') {
      plan = planMessageTurn({
        text: body.text,
        parentMessageId: body.parentMessageId ?? null,
        referencedMessageIds: body.referencedMessageIds,
        messages: history,
        settings,
        newRound: body.newRound ?? false,
      });
    } else if (body.type === 'action') {
      plan = planAction(body.action, history, settings);
    } else {
      const target = getMessage(db, body.messageId);
      if (!target || target.conversationId !== conversationId) return jsonError('Message not found.', 404);
      // A Red Team audit is checked against the answers as they are now, before anything is sent
      // or cleared: it is sent partial only when you chose that (retryMessage checks again).
      if (body.coverage === 'partial' && !isAudit(target)) return jsonError('Only a Red Team audit of the answers can be retried as a partial audit.');
      const check = describeAuditRetry(target, history, settings);
      if (check && body.coverage !== 'partial') return jsonError(check.problem, 409);
      if (check && !check.partial.possible) return jsonError(`${check.partial.reason} Nothing was sent, and this result stays as it is.`, 409);
    }
  } catch (err) {
    if (err instanceof PlanError) return jsonError(err.message);
    throw err;
  }

  if (!conversationId) conversationId = createConversation(db).id;
  const convoId = conversationId;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: TurnEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          // Client went away (e.g. refresh). Keep generating: results are persisted
          // and the page picks them up when it reloads.
          open = false;
        }
      };
      const convo = getConversation(db, convoId);
      if (convo) emit({ type: 'conversation', conversation: convo });
      const run = registerRun(convoId);
      const deps = { db, settings, resolveProvider: defaultResolver, emit, signal: run.signal };
      try {
        if (body.type === 'retry') await retryMessage(deps, body.messageId, { coverage: body.coverage });
        else await runTurn(deps, convoId, plan!);
      } catch (err) {
        if (err instanceof ConversationGoneError) emit({ type: 'notice', level: 'info', text: err.message });
        else emit({ type: 'notice', level: 'error', text: err instanceof Error ? scrubSecrets(err.message) : 'Unexpected error.' });
      } finally {
        finishRun(convoId, run);
        emit({ type: 'end' });
        if (open) {
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
