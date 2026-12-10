/**
 * Which seats can be called right now. Pure — used by the server before every
 * turn and by the browser for the composer's routing preview, so both always
 * agree.
 *
 * A switched-on seat is callable only when the way it pays is ready:
 *   - 'plan' seats need their plan connection to be Connected;
 *   - 'api' seats need a paid API key to be configured.
 * Anything else is listed in `settings.unavailable` with a plain reason, and
 * routing treats it as switched off — so an unconnected provider is never
 * called, and nothing ever falls back from a plan to a paid key.
 */
import type { ConnectionState, ConnectionStatus, CouncilSettings, ParticipantConfig, ProviderId } from '../types';

export const STATE_LABEL: Record<ConnectionState, string> = {
  connected: 'Connected',
  signin: 'Sign-in required',
  limit: 'Limit reached',
  unavailable: 'Unavailable',
};

export const PLAN_CONNECTION: Record<Exclude<ProviderId, 'mock'>, ConnectionStatus['id']> = {
  openai: 'chatgpt',
  anthropic: 'claude-code',
  xai: 'grok-build',
};

export interface AvailabilityInput {
  connections: ConnectionStatus[];
  /** Whether a paid API key is configured, per provider. */
  apiKeys: Partial<Record<ProviderId, boolean>>;
  mockMode: boolean;
  /**
   * Simulated mode only: seats to show as not connected, so the "Not connected"
   * state can be tried without touching a real connection
   * (ROUND_TABLE_MOCK_UNAVAILABLE=grok). Ignored outside simulated mode.
   */
  mockUnavailable?: string[];
}

/** The reason shown for a seat made unavailable in simulated mode. */
export const MOCK_NOT_CONNECTED = 'Not connected (simulated).';

export function connectionFor(p: ParticipantConfig, connections: ConnectionStatus[]): ConnectionStatus | undefined {
  const providerId = p.providerId;
  if (providerId === 'mock') return undefined;
  return connections.find((c) => c.id === PLAN_CONNECTION[providerId]);
}

export function seatProblem(p: ParticipantConfig, input: AvailabilityInput): string | null {
  if (input.mockMode) return input.mockUnavailable?.includes(p.id) ? MOCK_NOT_CONNECTED : null;
  if (p.providerId === 'mock') return null;
  if (p.billing === 'api') {
    return input.apiKeys[p.providerId] ? null : 'Paid API is selected but no API key is set.';
  }
  const c = connectionFor(p, input.connections);
  if (!c) return 'Not connected yet.';
  if (c.state === 'connected') return null;
  return shortReason(c);
}

const TOOL_NAME: Record<ConnectionStatus['id'], string> = { chatgpt: 'ChatGPT', 'claude-code': 'Claude Code', 'grok-build': 'Grok Build' };

/** A short, plain reason for the composer and routing notices (the full detail is in Council settings). */
export function shortReason(c: ConnectionStatus): string {
  const label = STATE_LABEL[c.state];
  if (c.state === 'signin') return `${label} (see Council settings)`;
  if (c.state === 'limit') return `${label} — your plan's usage limit is used up for now`;
  switch (c.action) {
    case 'install':
      return `${label} — ${TOOL_NAME[c.id]} isn't installed (see Council settings)`;
    case 'enable-experimental':
      return `${label} — the experimental Grok connection is switched off`;
    case 'fix-conflict':
      return `${label} — a paid API key setting is in the way (see Council settings)`;
    default:
      return `${label} (see Council settings)`;
  }
}

/** Settings with `unavailable` filled in for seats that can't be called right now. */
export function withAvailability(settings: CouncilSettings, input: AvailabilityInput): CouncilSettings {
  const unavailable: Record<string, string> = {};
  for (const p of settings.participants) {
    if (!p.enabled) continue;
    const problem = seatProblem(p, input);
    if (problem) unavailable[p.id] = problem;
  }
  return { ...settings, unavailable };
}

/** Short billing label for a seat, e.g. "ChatGPT plan" or "Paid API". */
export function billingLabel(p: Pick<ParticipantConfig, 'billing' | 'providerId'>, mockMode = false): string {
  if (mockMode || p.providerId === 'mock') return 'Mock';
  if (p.billing === 'api') return 'Paid API';
  return p.providerId === 'openai' ? 'ChatGPT plan' : p.providerId === 'anthropic' ? 'Claude plan' : 'Grok plan (experimental)';
}
