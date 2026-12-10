/**
 * How each request is paid for, in plain words, and the paid-API warning shown
 * before every action that would use a paid API key: asking, following up,
 * every discussion tool, Critique, Red Team, Chairman review and Retry.
 * Display only: which seat runs on which billing is decided by Council
 * settings and enforced by the server, exactly as before.
 */
import { getParticipant } from '../council/defaults';
import type { CouncilSettings, ParticipantConfig } from '../types';
import { seatLabel } from './labels';

const KEY_OWNER: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', xai: 'xAI', mock: 'provider' };

export interface SeatBilling {
  paid: boolean;
  /** "Your ChatGPT plan" / "Paid API" */
  short: string;
  /** One sentence for tooltips and detail lines. */
  long: string;
}

export function seatBilling(p: Pick<ParticipantConfig, 'billing' | 'providerId'>): SeatBilling {
  if (p.billing === 'api') {
    return { paid: true, short: 'Paid API', long: `Billed per request to your ${KEY_OWNER[p.providerId]} API key, separately from your plans.` };
  }
  switch (p.providerId) {
    case 'openai':
      return { paid: false, short: 'Your ChatGPT plan', long: 'Uses your ChatGPT subscription, not the separately billed OpenAI API.' };
    case 'anthropic':
      return { paid: false, short: 'Your Claude plan', long: 'Uses your Claude subscription (through Claude Code).' };
    case 'xai':
      return { paid: false, short: 'Your Grok plan', long: 'Uses your Grok subscription (experimental connection).' };
    default:
      return { paid: false, short: 'Simulated', long: 'Simulated answers; nothing is sent.' };
  }
}

export interface PaidSummary {
  /** Requests billed to a paid API key. */
  paid: number;
  total: number;
  /** Paid seats by shown name, each once. */
  names: string[];
  /** Whose API keys ("xAI", "OpenAI"), each once. */
  keys: string[];
}

/** One entry per request (a seat asked twice counts twice). */
export function paidSummary(seatIds: string[], settings: CouncilSettings): PaidSummary {
  const paidSeats = seatIds.map((id) => getParticipant(settings, id)).filter((p): p is ParticipantConfig => !!p && p.billing === 'api');
  return {
    paid: paidSeats.length,
    total: seatIds.length,
    names: [...new Set(paidSeats.map((p) => seatLabel(p.displayName)))],
    keys: [...new Set(paidSeats.map((p) => KEY_OWNER[p.providerId]))],
  };
}

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : (xs[0] ?? ''));

/**
 * The warning shown before an action, or null when nothing is paid. In
 * simulated mode it still appears (so it can be checked) and says nothing is
 * billed.
 */
export function paidWarning(seatIds: string[], settings: CouncilSettings, mockMode: boolean): string | null {
  const s = paidSummary(seatIds, settings);
  if (!s.paid) return null;
  const which =
    s.paid === s.total ? (s.total === 1 ? 'This request uses' : `All ${s.total} requests use`) : `${s.paid} of ${s.total} requests ${s.paid === 1 ? 'uses' : 'use'}`;
  const text = `Paid API: ${which} ${list(s.keys)} API key${s.keys.length === 1 ? '' : 's'} (${list(s.names)}), billed separately from your plans.`;
  return mockMode ? `${text} Simulated here: nothing is sent or billed.` : text;
}
