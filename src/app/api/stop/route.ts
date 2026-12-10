/** POST /api/stop — abort in-flight model calls for a conversation. */
import { stopRuns } from '@/lib/orchestration/runs';
import { guardMutation, jsonError } from '@/lib/server/http';
import { z } from 'zod';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const parsed = z.object({ conversationId: z.string().min(1).max(100) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('conversationId required.');
  return Response.json({ stopped: stopRuns(parsed.data.conversationId) });
}
