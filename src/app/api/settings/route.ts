/** GET / PUT council settings (seats, models, aliases, Chairman, advanced params). */
import { getDb } from '@/lib/db';
import { saveSettings } from '@/lib/db/repo';
import { invalidateStatus } from '@/lib/connections/state';
import { guardHost, guardMutation, jsonError, settingsResponse } from '@/lib/server/http';
import { settingsSchema } from '@/lib/validation';
import type { CouncilSettings } from '@/lib/types';
import { validateSettings } from '@/lib/council/validate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const blocked = guardHost(req);
  if (blocked) return blocked;
  const force = new URL(req.url).searchParams.get('refresh') === '1';
  return Response.json(await settingsResponse({ force }));
}

export async function PUT(req: Request) {
  const blocked = guardMutation(req);
  if (blocked) return blocked;
  const parsed = settingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return jsonError(`Invalid settings: ${issue?.path.join('.')} ${issue?.message}`);
  }
  const settings = parsed.data as CouncilSettings;
  const invalid = validateSettings(settings);
  if (invalid) return jsonError(invalid);
  saveSettings(getDb(), settings);
  // The experimental Grok switch (and anything else in settings) must take effect now, not when a cache expires.
  invalidateStatus('grok-build');
  return Response.json(await settingsResponse());
}
