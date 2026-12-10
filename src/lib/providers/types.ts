/**
 * The provider abstraction. Every vendor integration implements AIProvider;
 * nothing outside src/lib/providers knows vendor-specific request shapes.
 *
 * To add a provider (Gemini, DeepSeek, OpenRouter, a local model…):
 *   1. add an id to ProviderId and an entry in catalog.ts,
 *   2. implement AIProvider (often by extending ChatCompletionsProvider or
 *      ResponsesApiProvider, which cover most OpenAI-compatible APIs),
 *   3. register it in registry.ts.
 */
import type { Capabilities, ModelInfo, ProviderId, ReasoningEffort, TokenUsage } from '../types';

export interface GenerateRequest {
  modelId: string;
  system: string;
  /** Round Table sends one structured user turn; multi-turn is supported for future use. */
  messages: { role: 'user' | 'assistant'; content: string }[];
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffort;
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  usage: TokenUsage | null;
  finishReason: string | null;
  /** The model that actually answered, when the provider chose it (e.g. a plan's default model). */
  model?: string;
}

export interface AIProvider {
  readonly id: ProviderId;
  readonly name: string;
  readonly availableModels: ModelInfo[];
  readonly capabilities: Capabilities;
  /** True when an API key (or equivalent) is available server-side. */
  isConfigured(): boolean;
  /** Stream a completion; `onDelta` receives visible text chunks as they arrive. */
  streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult>;
  /** Non-streaming convenience built on streamMessage. */
  sendMessage(req: GenerateRequest): Promise<GenerateResult>;
}

/**
 * What kind of failure this was, when it says something about the connection
 * rather than the single request. Plan connections use it to update their
 * status label (Sign-in required, Limit reached, Unavailable).
 */
export type ProviderErrorKind = 'signin' | 'limit' | 'unavailable' | 'conflict' | 'temporary';

/** A provider error with a user-safe message (never contains secrets). */
export class ProviderError extends Error {
  kind?: ProviderErrorKind;
  /** Machine-readable provider code, e.g. "subscription_sharing_usage_limit_exceeded". */
  code?: string;
  /** ISO time a usage limit resets, when the provider says. */
  resetsAt?: string;

  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
    extra: { kind?: ProviderErrorKind; code?: string; resetsAt?: string } = {},
  ) {
    super(message);
    this.kind = extra.kind;
    this.code = extra.code;
    this.resetsAt = extra.resetsAt;
  }
}

export abstract class BaseProvider implements AIProvider {
  abstract readonly id: ProviderId;
  abstract readonly name: string;
  abstract readonly availableModels: ModelInfo[];
  abstract readonly capabilities: Capabilities;
  abstract isConfigured(): boolean;
  abstract streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult>;

  async sendMessage(req: GenerateRequest): Promise<GenerateResult> {
    return this.streamMessage(req, () => {});
  }
}

/** Turn a failed HTTP response into a concise, secret-free ProviderError. */
export async function httpError(providerName: string, res: Response): Promise<ProviderError> {
  let detail = '';
  try {
    const body = await res.text();
    try {
      const json = JSON.parse(body);
      detail = json?.error?.message ?? json?.message ?? json?.error ?? body;
    } catch {
      detail = body;
    }
  } catch {
    /* ignore */
  }
  const hint =
    res.status === 401 || res.status === 403
      ? 'Check the API key in Settings.'
      : res.status === 404
        ? 'Check the model id in Settings.'
        : res.status === 429
          ? 'Rate limited or out of credits.'
          : '';
  const msg = [`${providerName} returned ${res.status}.`, typeof detail === 'string' ? detail.slice(0, 400) : '', hint]
    .filter(Boolean)
    .join(' ');
  return new ProviderError(msg, res.status, res.status === 429 || res.status >= 500);
}
