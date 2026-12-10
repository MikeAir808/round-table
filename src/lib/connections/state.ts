/**
 * Non-secret, persistent connection state: "limit reached" markers and
 * "not eligible" blocks survive a restart, so Round Table does not keep
 * sending requests that are known to fail. Also holds the short-lived status
 * cache (in memory, on globalThis so Next.js dev reloads share it).
 */
import path from 'node:path';
import type { ConnectionId, ConnectionStatus } from '../types';
import { ProviderError } from '../providers/types';
import { connectionsDir, readJson, writePrivateJson } from './storage';

export interface ConnState {
  /** Usage limit reached. Cleared on success, on "Check again", or when it resets. */
  limit?: { since: string; resetsAt?: string | null; message: string; /** Paused by Round Table to avoid paid extra usage. */ pause?: boolean };
  /** Claude reported that paid extra usage is switched on for the account. */
  extraUsageOn?: boolean;
  /** ChatGPT sign-out cleared local tokens, but OpenAI did not confirm the remote revocation. */
  signOutWarning?: { at: string; reason: string };
  /** A durable refusal such as "plan not eligible"; cleared by signing in again. */
  blocked?: { since: string; message: string; code?: string };
  /** One-time "You're using your ChatGPT plan" notice has been shown. */
  welcomeShown?: boolean;
}

/** Without a reset time from the provider, assume a limit lasts this long before trying again. */
export const DEFAULT_LIMIT_HOLD_MS = 60 * 60 * 1000;

const file = () => path.join(connectionsDir(), 'state.json');

export function readAllState(): Partial<Record<ConnectionId, ConnState>> {
  return readJson<Partial<Record<ConnectionId, ConnState>>>(file()) ?? {};
}

export function getConnState(id: ConnectionId): ConnState {
  return readAllState()[id] ?? {};
}

export function setConnState(id: ConnectionId, patch: Partial<ConnState> | null): void {
  const all = readAllState();
  const next = patch === null ? {} : { ...(all[id] ?? {}), ...patch };
  for (const k of Object.keys(next) as (keyof ConnState)[]) if (next[k] === undefined) delete next[k];
  all[id] = next;
  writePrivateJson(file(), all);
  invalidateStatus(id);
}

/** The active limit, or null if there is none or it has expired. */
export function activeLimit(id: ConnectionId, now = Date.now()): ConnState['limit'] | null {
  const limit = getConnState(id).limit;
  if (!limit) return null;
  const until = limit.resetsAt ? Date.parse(limit.resetsAt) : Date.parse(limit.since) + DEFAULT_LIMIT_HOLD_MS;
  if (Number.isFinite(until) && until <= now) {
    setConnState(id, { limit: undefined });
    return null;
  }
  return limit;
}

/** Update persistent state after a plan request fails. */
export function recordProviderError(id: ConnectionId, err: unknown): void {
  if (!(err instanceof ProviderError)) return;
  if (err.kind === 'limit') {
    setConnState(id, { limit: { since: new Date().toISOString(), resetsAt: err.resetsAt ?? null, message: err.message } });
  } else if ((err.kind === 'unavailable' && err.code) || err.kind === 'conflict') {
    // Durable refusals (not eligible, or a paid API key got in the way) stay
    // visible until the user signs in again or clicks "Check again".
    setConnState(id, { blocked: { since: new Date().toISOString(), message: err.message, code: err.code ?? err.kind } });
  } else {
    invalidateStatus(id);
  }
}

export function recordSuccess(id: ConnectionId): void {
  if (getConnState(id).limit) setConnState(id, { limit: undefined });
}

// ---------------------------------------------------------------------------
// Status cache
// ---------------------------------------------------------------------------

const g = globalThis as unknown as { __rtStatusCache?: Map<ConnectionId, { status: ConnectionStatus; at: number }> };
const cache = (g.__rtStatusCache ??= new Map());

export function cachedStatus(id: ConnectionId, maxAgeMs: number): ConnectionStatus | null {
  const hit = cache.get(id);
  return hit && Date.now() - hit.at < maxAgeMs ? hit.status : null;
}

export function storeStatus(status: ConnectionStatus): void {
  cache.set(status.id, { status, at: Date.now() });
}

export function invalidateStatus(id?: ConnectionId): void {
  if (id) cache.delete(id);
  else cache.clear();
}
