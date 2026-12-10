/**
 * PUT /api/settings/keys — store or remove an API key server-side
 * (data/secrets.json, mode 0600). Keys are never returned to the browser.
 */
import { setLocalApiKey } from '@/lib/providers/keys';
import { guardMutation, jsonError, settingsResponse } from '@/lib/server/http';
import { keyUpdateSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const parsed = keyUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? 'Invalid key update.');
  try {
    setLocalApiKey(parsed.data.providerId, parsed.data.key);
  } catch (err) {
    // e.g. data/ is not writable. Report it without echoing the key.
    const code = (err as NodeJS.ErrnoException)?.code;
    console.error(`[round-table] could not store ${parsed.data.providerId} key${code ? ` (${code})` : ''}`);
    return jsonError(`The key could not be stored on the server${code ? ` (${code})` : ''}. Check that the data/ folder is writable, or use .env.local.`, 500);
  }
  // Only status (configured / source / last four characters) is returned — never the key.
  return Response.json(await settingsResponse());
}
