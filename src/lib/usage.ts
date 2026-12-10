/**
 * Usage & cost helpers. Pure functions — used by the server to record
 * estimated cost and by the client to format totals.
 */
import { findModel } from './providers/catalog';
import type { Message, ProviderId, TokenUsage } from './types';

export function estimateCostUsd(
  providerId: ProviderId,
  modelId: string,
  usage: TokenUsage | null,
): number | null {
  if (!usage) return null;
  const pricing = findModel(providerId, modelId)?.pricing;
  if (!pricing) return null;
  return (
    (usage.inputTokens / 1_000_000) * pricing.inputPerMTok +
    (usage.outputTokens / 1_000_000) * pricing.outputPerMTok
  );
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  /** Estimated cost of answers billed to a paid API key (plan answers cost nothing extra). */
  costUsd: number;
  /** True when at least one paid answer had an unknown price. */
  costIncomplete: boolean;
  calls: number;
  /** Answers billed to a paid API key (including answers saved by 1.2, which were all paid API). */
  paidCalls: number;
  /** Answers produced by mock mode. */
  mockCalls: number;
}

export function sumUsage(messages: Message[]): UsageTotals {
  const totals: UsageTotals = { inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false, calls: 0, paidCalls: 0, mockCalls: 0 };
  for (const m of messages) {
    if (m.authorType !== 'model' || !m.usage) continue;
    totals.calls += 1;
    totals.inputTokens += m.usage.inputTokens;
    totals.outputTokens += m.usage.outputTokens;
    if (m.billing === 'plan') continue;
    if (m.billing === 'mock') {
      totals.mockCalls += 1;
      continue;
    }
    totals.paidCalls += 1;
    if (m.costUsd == null) totals.costIncomplete = true;
    else totals.costUsd += m.costUsd;
  }
  return totals;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 100_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatCost(usd: number | null | undefined): string {
  if (usd == null) return '—';
  if (usd === 0) return '$0';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms == null) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}
