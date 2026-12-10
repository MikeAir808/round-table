/**
 * Static provider/model catalog: model ids, capability differences and list
 * prices. Pure data — safe to import on the client.
 *
 * Prices are USD per 1M tokens at standard short-context rates, taken from the
 * vendors' pricing pages in September 2026. They are only used for *estimated*
 * cost display; edit them here when prices change. Any model id not listed can
 * still be used (Settings → Custom model id); its cost simply shows as unknown.
 */
import type { Capabilities, ModelInfo, ProviderId } from '../types';

export interface ProviderCatalogEntry {
  id: ProviderId;
  name: string;
  envVar: string;
  keyPlaceholder: string;
  consoleUrl: string;
  capabilities: Capabilities;
  models: ModelInfo[];
}

const BASE: Capabilities = {
  streaming: true,
  systemPrompt: true,
  temperature: false,
  reasoningEfforts: null,
  usageReporting: true,
  tools: true,
  imageInput: true,
};

export const PROVIDER_CATALOG: Record<Exclude<ProviderId, 'mock'>, ProviderCatalogEntry> = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    envVar: 'OPENAI_API_KEY',
    keyPlaceholder: 'sk-…',
    consoleUrl: 'https://platform.openai.com/api-keys',
    // GPT-6 / GPT-5.x are reasoning models: temperature is only accepted with
    // reasoning effort "none", so we do not expose it by default.
    capabilities: { ...BASE, reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    models: [
      {
        id: 'gpt-6-sol',
        label: 'GPT-6 Sol',
        description: 'Strong reasoning at moderate cost (default)',
        pricing: { inputPerMTok: 2, outputPerMTok: 10 },
        capabilities: { reasoningEfforts: ['none', 'low', 'medium', 'high', 'xhigh'] },
      },
      {
        id: 'gpt-6-astra',
        label: 'GPT-6 Astra',
        description: 'OpenAI flagship — most capable, most expensive',
        pricing: { inputPerMTok: 10, outputPerMTok: 50 },
        capabilities: { reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
      },
      {
        id: 'gpt-6-luna',
        label: 'GPT-6 Luna',
        description: 'Fast and inexpensive',
        pricing: { inputPerMTok: 0.1, outputPerMTok: 0.5 },
        capabilities: { reasoningEfforts: ['none', 'low', 'medium', 'high', 'xhigh'] },
      },
      {
        id: 'gpt-5.6-sol',
        label: 'GPT-5.6 Sol',
        pricing: { inputPerMTok: 4, outputPerMTok: 20 },
      },
      {
        id: 'gpt-5.5',
        label: 'GPT-5.5',
        pricing: { inputPerMTok: 5, outputPerMTok: 30 },
      },
    ],
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    envVar: 'ANTHROPIC_API_KEY',
    keyPlaceholder: 'sk-ant-…',
    consoleUrl: 'https://platform.claude.com/settings/keys',
    // Current Claude models run adaptive thinking; effort is the depth control
    // (output_config.effort). Temperature is only offered on Haiku.
    capabilities: { ...BASE, reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    models: [
      {
        id: 'claude-opus-5-5',
        label: 'Claude Opus 5.5',
        description: 'Anthropic flagship for most work (default)',
        pricing: { inputPerMTok: 4, outputPerMTok: 20 },
        maxOutputTokens: 128000,
      },
      {
        id: 'claude-fable-5-1',
        label: 'Claude Fable 5.1',
        description: 'Demanding reasoning, slower',
        pricing: { inputPerMTok: 10, outputPerMTok: 50 },
        maxOutputTokens: 128000,
      },
      {
        id: 'claude-sonnet-5-5',
        label: 'Claude Sonnet 5.5',
        description: 'Speed and intelligence balance',
        pricing: { inputPerMTok: 2, outputPerMTok: 10 },
        maxOutputTokens: 128000,
      },
      {
        id: 'claude-haiku-4-5-20251001',
        label: 'Claude Haiku 4.5',
        description: 'Fastest, cheapest',
        pricing: { inputPerMTok: 1, outputPerMTok: 5 },
        maxOutputTokens: 64000,
        capabilities: { reasoningEfforts: null, temperature: true },
      },
    ],
  },
  xai: {
    id: 'xai',
    name: 'xAI',
    envVar: 'XAI_API_KEY',
    keyPlaceholder: 'xai-…',
    consoleUrl: 'https://console.x.ai',
    capabilities: { ...BASE, reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    models: [
      {
        id: 'grok-4.7',
        label: 'Grok 4.7',
        description: 'xAI flagship (default)',
        pricing: { inputPerMTok: 2, outputPerMTok: 6 },
      },
      {
        id: 'grok-4.3',
        label: 'Grok 4.3',
        description: 'Cheaper, 1M context',
        pricing: { inputPerMTok: 1.25, outputPerMTok: 2.5 },
      },
      {
        id: 'grok-build-0.1',
        label: 'Grok Build 0.1',
        description: 'Coding-focused',
        pricing: { inputPerMTok: 1, outputPerMTok: 2 },
        capabilities: { reasoningEfforts: null },
      },
    ],
  },
};

export const MOCK_CATALOG: ProviderCatalogEntry = {
  id: 'mock',
  name: 'Mock',
  envVar: 'ROUND_TABLE_MOCK',
  keyPlaceholder: '',
  consoleUrl: '',
  capabilities: { ...BASE, tools: false, imageInput: false },
  models: [{ id: 'mock-echo', label: 'Mock echo', pricing: { inputPerMTok: 0, outputPerMTok: 0 } }],
};

/**
 * Model ids that the vendor has retired (requests to them fail), mapped to the
 * current model that should replace them. Saved settings that still point at
 * one of these are migrated on load (see council/defaults.ts →
 * reconcileSettings), and the settings API refuses to save them.
 *
 * Only list ids that are retired, not merely deprecated. Any other id that is
 * not in the catalog is treated as a user-entered custom model and left alone.
 *
 * Anthropic retirements per Anthropic's model-deprecations page (as summarised
 * on endoflife.date, checked 2026-09-30). Current, valid ids are the ones in
 * PROVIDER_CATALOG.anthropic.models above.
 */
const ANTHROPIC_OPUS = 'claude-opus-5-5';
const ANTHROPIC_SONNET = 'claude-sonnet-5-5';
const ANTHROPIC_HAIKU = 'claude-haiku-4-5-20251001';

export const RETIRED_MODELS: Partial<Record<ProviderId, Record<string, string>>> = {
  anthropic: {
    'claude-opus-4-1-20250805': ANTHROPIC_OPUS,
    'claude-opus-4-1': ANTHROPIC_OPUS,
    'claude-opus-4-20250514': ANTHROPIC_OPUS,
    'claude-opus-4-0': ANTHROPIC_OPUS,
    'claude-sonnet-4-20250514': ANTHROPIC_SONNET,
    'claude-sonnet-4-0': ANTHROPIC_SONNET,
    'claude-3-7-sonnet-20250219': ANTHROPIC_SONNET,
    'claude-3-7-sonnet-latest': ANTHROPIC_SONNET,
    'claude-3-5-sonnet-20241022': ANTHROPIC_SONNET,
    'claude-3-5-sonnet-20240620': ANTHROPIC_SONNET,
    'claude-3-5-sonnet-latest': ANTHROPIC_SONNET,
    'claude-3-5-haiku-20241022': ANTHROPIC_HAIKU,
    'claude-3-5-haiku-latest': ANTHROPIC_HAIKU,
    'claude-3-haiku-20240307': ANTHROPIC_HAIKU,
    'claude-3-opus-20240229': ANTHROPIC_OPUS,
    'claude-3-opus-latest': ANTHROPIC_OPUS,
    'claude-3-sonnet-20240229': ANTHROPIC_SONNET,
    'claude-2.1': ANTHROPIC_SONNET,
    'claude-2.0': ANTHROPIC_SONNET,
    'claude-instant-1.2': ANTHROPIC_HAIKU,
  },
};

/** The replacement for a retired model id, or null if the id is not known to be retired. */
export function retiredReplacement(providerId: ProviderId, modelId: string): string | null {
  return RETIRED_MODELS[providerId]?.[modelId] ?? null;
}

export function getCatalogEntry(providerId: ProviderId): ProviderCatalogEntry {
  return providerId === 'mock' ? MOCK_CATALOG : PROVIDER_CATALOG[providerId];
}

export function findModel(providerId: ProviderId, modelId: string): ModelInfo | undefined {
  return getCatalogEntry(providerId).models.find((m) => m.id === modelId);
}

/** Effective capabilities for a specific model (provider defaults + model overrides). */
export function modelCapabilities(providerId: ProviderId, modelId: string): Capabilities {
  const entry = getCatalogEntry(providerId);
  const model = entry.models.find((m) => m.id === modelId);
  return { ...entry.capabilities, ...(model?.capabilities ?? {}) };
}

export function modelLabel(providerId: ProviderId, modelId: string): string {
  return findModel(providerId, modelId)?.label ?? modelId;
}
