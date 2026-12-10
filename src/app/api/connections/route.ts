/** GET /api/connections[?refresh=1] — status of each subscription connection (no secrets). */
import { connectionStatuses } from '@/lib/connections';
import { getDb } from '@/lib/db';
import { getSettings } from '@/lib/db/repo';
import { guardHost } from '@/lib/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const blocked = guardHost(req);
  if (blocked) return blocked;
  const force = new URL(req.url).searchParams.get('refresh') === '1';
  return Response.json({ connections: await connectionStatuses({ force, settings: getSettings(getDb()) }) });
}
