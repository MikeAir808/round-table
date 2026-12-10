/**
 * POST /api/connections/:id/:action
 *   signin  — start the provider's own sign-in (opens its page in the browser)
 *   cancel  — stop a sign-in started from Round Table (nothing is changed)
 *   signout — sign out (ChatGPT: revoke + delete tokens; Claude Code / Grok
 *             Build: run their own logout command)
 *   check   — clear a "limit reached" marker and re-check (sends no model request)
 *   ack     — dismiss a one-time notice
 * Responses never contain credentials.
 */
import { CONNECTION_IDS, connectionStatuses, runConnectionAction, type ConnectionAction } from '@/lib/connections';
import { getDb } from '@/lib/db';
import { getSettings } from '@/lib/db/repo';
import { scrubSecrets } from '@/lib/providers/keys';
import { guardMutation, jsonError } from '@/lib/server/http';
import type { ConnectionId } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS: ConnectionAction[] = ['signin', 'cancel', 'signout', 'check', 'ack'];

type Ctx = { params: Promise<{ id: string; action: string }> };

export async function POST(req: Request, { params }: Ctx) {
  // JSON-only: a web page on another site cannot send this without a preflight the server never approves.
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const { id, action } = await params;
  if (!CONNECTION_IDS.includes(id as ConnectionId)) return jsonError('Unknown connection.', 404);
  if (!ACTIONS.includes(action as ConnectionAction)) return jsonError('Unknown action.', 404);
  try {
    const result = await runConnectionAction(id as ConnectionId, action as ConnectionAction);
    const connections = await connectionStatuses({ force: action !== 'signin', settings: getSettings(getDb()) });
    return Response.json({ ...result, connections });
  } catch (err) {
    return jsonError(scrubSecrets(err instanceof Error ? err.message : 'Something went wrong.'), 500);
  }
}
