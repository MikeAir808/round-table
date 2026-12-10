/** GET / PATCH (rename) / DELETE a conversation. */
import { getDb } from '@/lib/db';
import { deleteConversation, getConversation, getMessages, renameConversation } from '@/lib/db/repo';
import { activeRunCount, stopRunsAndWait } from '@/lib/orchestration/runs';
import { guardHost, guardMutation, jsonError } from '@/lib/server/http';
import { renameSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const blocked = guardHost(req);
  if (blocked) return blocked;
  const { id } = await params;
  const db = getDb();
  const conversation = getConversation(db, id);
  if (!conversation) return jsonError('Conversation not found.', 404);
  return Response.json({ conversation, messages: getMessages(db, id) });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const { id } = await params;
  const parsed = renameSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Title must be 1–120 characters.');
  const db = getDb();
  if (!getConversation(db, id)) return jsonError('Conversation not found.', 404);
  renameConversation(db, id, parsed.data.title, true);
  return Response.json({ conversation: getConversation(db, id) });
}

/**
 * Delete a conversation. Any turn still running for it (from this tab, another
 * tab, or a direct API call) is stopped first and given a moment to settle, so
 * provider calls are not left writing into deleted rows. If a provider call
 * outlives the wait, the executor detects the missing rows and drops its output.
 */
export async function DELETE(req: Request, { params }: Ctx) {
  const blocked = guardMutation(req, { requireJson: false });
  if (blocked) return blocked;
  const { id } = await params;
  const db = getDb();
  if (!getConversation(db, id)) return jsonError('Conversation not found.', 404);
  const running = activeRunCount(id);
  const settled = await stopRunsAndWait(id);
  deleteConversation(db, id);
  return Response.json({ ok: true, stoppedRuns: running, runsSettled: settled });
}
