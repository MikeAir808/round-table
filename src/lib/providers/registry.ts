/**
 * Provider registry. Maps a seat to the provider that serves it:
 *   - ROUND_TABLE_MOCK=1          → the mock provider for every seat;
 *   - seat.billing === 'plan'     → the user's subscription (ChatGPT plan,
 *                                   Claude Code, Grok Build) — the default;
 *   - seat.billing === 'api'      → the paid API provider (explicit opt-in).
 * The choice is made only from the seat's saved billing mode. A plan provider
 * that fails reports the failure; it never retries through a paid API.
 */
import { AnthropicProvider } from './anthropic';
import { MockProvider } from './mock';
import { OpenAIProvider, XAIProvider } from './responses';
import type { AIProvider } from './types';
import { planProvider } from '../connections';
import type { ParticipantConfig, ProviderId } from '../types';

export type ProviderResolver = (participant: ParticipantConfig) => AIProvider;

let instances: Partial<Record<ProviderId, AIProvider>> | null = null;

function all(): Partial<Record<ProviderId, AIProvider>> {
  if (!instances) {
    instances = {
      openai: new OpenAIProvider(),
      anthropic: new AnthropicProvider(),
      xai: new XAIProvider(),
      // ROUND_TABLE_MOCK_SPEED makes simulated answers arrive faster (tests) or slower (trying Stop).
      mock: new MockProvider(Number(process.env.ROUND_TABLE_MOCK_SPEED) > 0 ? Number(process.env.ROUND_TABLE_MOCK_SPEED) : 1),
    };
  }
  return instances;
}

export function isMockMode(): boolean {
  return process.env.ROUND_TABLE_MOCK === '1' || process.env.ROUND_TABLE_MOCK === 'true';
}

/** Simulated mode only: seat ids to show as not connected (ROUND_TABLE_MOCK_UNAVAILABLE=grok,claude). */
export function mockUnavailableSeats(): string[] {
  if (!isMockMode()) return [];
  return (process.env.ROUND_TABLE_MOCK_UNAVAILABLE ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getProvider(providerId: ProviderId): AIProvider {
  const p = all()[providerId];
  if (!p) throw new Error(`Unknown provider: ${providerId}`);
  return p;
}

export const defaultResolver: ProviderResolver = (participant) => {
  if (isMockMode() || participant.providerId === 'mock') return getProvider('mock');
  if (participant.billing === 'api') return getProvider(participant.providerId);
  return planProvider(participant.providerId);
};

/** How a resolved provider is billed, for the message record. */
export function billingOf(participant: ParticipantConfig, provider: AIProvider): 'plan' | 'api' | 'mock' {
  if (provider.id === 'mock') return 'mock';
  return participant.billing === 'api' ? 'api' : 'plan';
}
