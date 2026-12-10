/**
 * Provider for the OpenAI "Responses" API shape (POST /v1/responses).
 *
 * OpenAI recommends Responses for the GPT-6 family, and xAI exposes a
 * compatible endpoint for Grok, so both vendors share this implementation
 * with a different base URL. Streaming events used:
 *   response.output_text.delta   → visible text
 *   response.refusal.delta/.done → the model declined; the refusal text is
 *                                  streamed and kept as the answer
 *   response.completed           → final usage (the only success signal in strict mode)
 *   response.incomplete / failed → finish reason / error (strict mode: incomplete answer)
 *   error                        → stream-level error
 */
import { getApiKey } from './keys';
import { readSSE, safeJson } from './sse';
import { BaseProvider, httpError, ProviderError, type GenerateRequest, type GenerateResult } from './types';
import { getCatalogEntry, modelCapabilities } from './catalog';
import type { Capabilities, ModelInfo, ProviderId, TokenUsage } from '../types';

interface ResponsesUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
}

export class ResponsesApiProvider extends BaseProvider {
  readonly name: string;
  readonly availableModels: ModelInfo[];
  readonly capabilities: Capabilities;

  constructor(
    readonly id: ProviderId,
    private readonly baseUrl: string,
  ) {
    super();
    const entry = getCatalogEntry(id);
    this.name = entry.name;
    this.availableModels = entry.models;
    this.capabilities = entry.capabilities;
  }

  isConfigured(): boolean {
    return !!getApiKey(this.id);
  }

  normalizeUsage(u: ResponsesUsage | undefined | null): TokenUsage | null {
    if (!u) return null;
    return {
      inputTokens: u.input_tokens ?? 0,
      // Reasoning tokens are billed as output and already included in output_tokens.
      outputTokens: u.output_tokens ?? 0,
      reasoningTokens: u.output_tokens_details?.reasoning_tokens,
      cachedInputTokens: u.input_tokens_details?.cached_tokens,
    };
  }

  buildBody(req: GenerateRequest): Record<string, unknown> {
    const caps = modelCapabilities(this.id, req.modelId);
    const body: Record<string, unknown> = {
      model: req.modelId,
      // System prompt as a leading system message (accepted by both OpenAI and xAI).
      input: [{ role: 'system', content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.content }))],
      stream: true,
      store: false,
    };
    if (req.maxOutputTokens) body.max_output_tokens = req.maxOutputTokens;
    if (req.reasoningEffort && caps.reasoningEfforts?.includes(req.reasoningEffort)) {
      body.reasoning = { effort: req.reasoningEffort };
    }
    // Reasoning models reject sampling params unless reasoning is off.
    const samplingAllowed = caps.temperature || req.reasoningEffort === 'none';
    if (req.temperature != null && samplingAllowed) body.temperature = req.temperature;
    return body;
  }

  /** The bearer credential for a request. Paid-API subclasses use the API key; the ChatGPT plan uses its OAuth token. */
  protected async bearerToken(): Promise<string> {
    const key = getApiKey(this.id);
    if (!key) throw new ProviderError(`No ${this.name} API key configured. Add it in Settings or .env.local.`);
    return key;
  }

  protected endpoint(): string {
    return `${this.baseUrl}/responses`;
  }

  protected async errorFromResponse(res: Response): Promise<ProviderError> {
    return httpError(this.name, res);
  }

  /**
   * When true (ChatGPT plan usage), only `response.completed` counts as a
   * successful answer, as OpenAI's plan-usage docs require. A
   * `response.incomplete`, or a stream that ends without `response.completed`
   * (even after a complete refusal), is reported as an incomplete answer: the
   * text that arrived is kept, but the message is not marked finished.
   * The paid API keeps its lenient handling (truncation note, refusal-only).
   */
  protected readonly strictCompletion: boolean = false;

  /** The error for an answer that was not confirmed complete (strict mode). `reason` is from `response.incomplete`, or null if the stream just ended. */
  protected incompleteError(reason: string | null, hasText: boolean): ProviderError {
    const kept = hasText ? ' The text that arrived is kept above, but it may be cut off.' : '';
    return reason
      ? new ProviderError(`${this.name} ended this answer early (reported as incomplete: ${reason}).${kept}`, undefined, false, { code: 'incomplete' })
      : new ProviderError(`${this.name}: the answer was interrupted before it was confirmed complete.${kept}`, undefined, true, { code: 'interrupted', kind: 'temporary' });
  }

  protected errorFromEvent(type: 'response.failed' | 'error', data: Record<string, any>): ProviderError {
    return type === 'response.failed'
      ? new ProviderError(`${this.name}: ${data.response?.error?.message ?? 'response failed'}`, undefined, false, { code: data.response?.error?.code })
      : new ProviderError(`${this.name}: ${data.message ?? data.error?.message ?? 'stream error'}`, undefined, false, { code: data.code ?? data.error?.code });
  }

  async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    const token = await this.bearerToken();
    const body = this.buildBody(req);

    const res = await fetch(this.endpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok || !res.body) throw await this.errorFromResponse(res);

    let text = '';
    let usage: TokenUsage | null = null;
    let finishReason: string | null = null;
    // Refusals arrive as their own content part. They are shown exactly like
    // answer text (a refusal is a legitimate, complete reply), separated from
    // any answer text that came before.
    let refusal = '';
    let refusalDone = false;
    let textAfterRefusal = false;
    let completed = false;
    let incompleteReason: string | null = null;
    const emit = (chunk: string) => {
      if (!chunk) return;
      text += chunk;
      onDelta(chunk);
    };
    const emitRefusal = (chunk: string) => {
      if (!chunk) return;
      if (!refusal && text) emit('\n\n');
      refusal += chunk;
      emit(chunk);
    };

    for await (const evt of readSSE(res.body, req.signal)) {
      if (evt.data === '[DONE]') break;
      const data = safeJson<Record<string, any>>(evt.data);
      if (!data) continue;
      const type: string = data.type ?? evt.event ?? '';
      switch (type) {
        case 'response.output_text.delta':
          if (typeof data.delta === 'string' && data.delta) {
            if (refusal) textAfterRefusal = true;
            emit(data.delta);
          }
          break;
        case 'response.refusal.delta':
          if (typeof data.delta === 'string') emitRefusal(data.delta);
          break;
        case 'response.refusal.done': {
          // Authoritative full refusal text. Emit whatever the deltas did not already deliver.
          const full = typeof data.refusal === 'string' ? data.refusal : '';
          if (full.startsWith(refusal)) emitRefusal(full.slice(refusal.length));
          else if (!refusal) emitRefusal(full);
          refusalDone = true;
          break;
        }
        case 'response.completed':
          completed = true;
          usage = this.normalizeUsage(data.response?.usage);
          finishReason = refusal && text === refusal ? 'refusal' : 'stop';
          break;
        case 'response.incomplete':
          usage = this.normalizeUsage(data.response?.usage);
          incompleteReason = data.response?.incomplete_details?.reason ?? 'incomplete';
          finishReason = incompleteReason;
          break;
        case 'response.failed':
          throw this.errorFromEvent('response.failed', data);
        case 'error':
          throw this.errorFromEvent('error', data);
      }
    }

    if (this.strictCompletion) {
      // Only response.completed confirms success. Anything else is incomplete or interrupted.
      if (!completed) throw this.incompleteError(incompleteReason, text.length > 0);
      return { text, usage, finishReason, model: typeof body.model === 'string' ? body.model : undefined };
    }

    if (finishReason === null && refusalDone && !textAfterRefusal) {
      // A complete refusal was delivered but the final summary event never came.
      // The refusal itself is whole, so keep it as the answer (usage is unknown).
      finishReason = 'refusal';
    }
    if (finishReason === null) {
      // The stream closed without a terminal event: treat as a failure (partial text is kept by the caller).
      throw new ProviderError(`${this.name}: the response stream ended unexpectedly.`, undefined, true);
    }
    if (finishReason === 'max_output_tokens' && text) {
      text += '\n\n*[Response truncated at the max output limit — raise it in Settings → Advanced.]*';
    } else if (!text && finishReason === 'max_output_tokens') {
      throw new ProviderError(`${this.name} used its whole output budget on reasoning. Raise max output tokens or lower reasoning effort.`);
    }
    return { text, usage, finishReason, model: typeof body.model === 'string' ? body.model : undefined };
  }
}

export class OpenAIProvider extends ResponsesApiProvider {
  constructor() {
    super('openai', process.env.ROUND_TABLE_OPENAI_BASE_URL?.replace(/\/$/, '') || 'https://api.openai.com/v1');
  }
}

export class XAIProvider extends ResponsesApiProvider {
  constructor() {
    super('xai', process.env.ROUND_TABLE_XAI_BASE_URL?.replace(/\/$/, '') || 'https://api.x.ai/v1');
  }
}
