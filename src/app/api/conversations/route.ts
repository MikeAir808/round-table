/** GET /api/conversations — sidebar list. */
import { getDb } from '@/lib/db';
import { listConversations } from '@/lib/db/repo';

import { guardHost } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const blocked = guardHost(req);
  if (blocked) return blocked;
  return Response.json({ conversations: listConversations(getDb()) });
}
