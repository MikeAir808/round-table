/**
 * Server-only helpers shared by API routes.
 */
import { getDb } from '../db';
import { getSettings, takeSettingsNotices } from '../db/repo';
import { PROVIDER_CATALOG } from '../providers/catalog';
import { keyStatus } from '../providers/keys';
import { isMockMode, mockUnavailableSeats } from '../providers/registry';
import type { CouncilSettings, ProviderId, ProviderStatus, SettingsResponse } from '../types';
import { withAvailability } from '../council/availability';
import { connectionStatuses } from '../connections';

export function providerStatuses(): ProviderStatus[] {
  return Object.values(PROVIDER_CATALOG).map((entry) => ({
    id: entry.id,
    name: entry.name,
    models: entry.models,
    capabilities: entry.capabilities,
    key: { ...keyStatus(entry.id as 'openai' | 'anthropic' | 'xai'), envVar: entry.envVar },
  }));
}

export function apiKeyMap(): Partial<Record<ProviderId, boolean>> {
  return Object.fromEntries(providerStatuses().map((p) => [p.id, p.key.configured]));
}

export async function settingsResponse(opts: { force?: boolean } = {}): Promise<SettingsResponse> {
  const db = getDb();
  const settings = getSettings(db);
  const connections = await connectionStatuses({ force: opts.force, settings });
  return {
    settings,
    providers: providerStatuses(),
    connections,
    mockMode: isMockMode(),
    mockUnavailable: mockUnavailableSeats(),
    notices: takeSettingsNotices(db),
  };
}

/**
 * The settings a turn actually runs with: saved settings plus which seats are
 * callable right now (see council/availability.ts).
 */
export async function effectiveSettings(): Promise<CouncilSettings> {
  const settings = getSettings(getDb());
  const connections = await connectionStatuses({ settings });
  return withAvailability(settings, { connections, apiKeys: apiKeyMap(), mockMode: isMockMode(), mockUnavailable: mockUnavailableSeats() });
}

export function jsonError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

/**
 * DNS-rebinding protection: only answer requests addressed to this machine by a
 * loopback name. (A rebinding attack makes an attacker's domain resolve to
 * 127.0.0.1, so its Host header would be the attacker's domain.) Add extra
 * names via ROUND_TABLE_ALLOWED_HOSTS=host1,host2 if you really need them.
 */
export function guardHost(req: Request): Response | null {
  const host = (req.headers.get('host') ?? '').toLowerCase();
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  const allowed = new Set(['localhost', '127.0.0.1', '[::1]', ...(process.env.ROUND_TABLE_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
  if (!allowed.has(name) && !name.endsWith('.localhost')) return jsonError('Host not allowed.', 403);
  return null;
}

/**
 * Light CSRF protection for a localhost app: a random website open in the same
 * browser must not be able to spend the owner's API credits. Mutating requests
 * must be JSON (which forces a CORS preflight we never approve) and, when the
 * browser sends an Origin, it must match the Host we are served on.
 */
export function guardMutation(req: Request, { requireJson = true } = {}): Response | null {
  const badHost = guardHost(req);
  if (badHost) return badHost;
  // Exact media type (not a substring), so "text/plain; x=application/json" — which a
  // cross-site page can send without a preflight — is refused.
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (requireJson && type !== 'application/json') return jsonError('Expected application/json.', 415);
  // Browsers say where a request came from; only this app's own pages may change things.
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return jsonError('Cross-origin request rejected.', 403);
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) return jsonError('Cross-origin request rejected.', 403);
    } catch {
      return jsonError('Bad origin.', 403);
    }
  }
  return null;
}
