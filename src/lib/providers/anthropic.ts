/**
 * Anthropic Messages API provider (POST /v1/messages, streaming).
 *
 * Current Claude models (Opus 5.5, Fable 5.1) think adaptively by default
 * (Sonnet 5.5 too when `thinking` is omitted), so no `thinking` parameter is
 * sent; depth is controlled with `output_config.effort`. Thinking tokens count
 * toward `max_tokens` (clamped to the model's limit). Only `text_delta` events
 * are surfaced; thinking deltas are ignored.
 */
import { getApiKey } from './keys';
import { readSSE, safeJson } from './sse';
import { BaseProvider, httpError, ProviderError, type GenerateRequest, type GenerateResult } from './types';
import { PROVIDER_CATALOG, findModel, modelCapabilities } from './catalog';
import type { TokenUsage } from '../types';

const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 16000;

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export class AnthropicProvider extends BaseProvider {
  readonly id = 'anthropic' as const;
  readonly name = PROVIDER_CATALOG.anthropic.name;
  readonly availableModels = PROVIDER_CATALOG.anthropic.models;
  readonly capabilities = PROVIDER_CATALOG.anthropic.capabilities;
  private readonly baseUrl = process.env.ROUND_TABLE_ANTHROPIC_BASE_URL?.replace(/\/$/, '') || 'https://api.anthropic.com/v1';

  isConfigured(): boolean {
    return !!getApiKey('anthropic');
  }

  normalizeUsage(u: AnthropicUsage): TokenUsage {
    return {
      // Cached reads/writes are billed as input at different rates; we fold them in for a simple estimate.
      inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
      cachedInputTokens: u.cache_read_input_tokens,
    };
  }

  buildBody(req: GenerateRequest): Record<string, unknown> {
    const caps = modelCapabilities('anthropic', req.modelId);
    const modelMax = findModel('anthropic', req.modelId)?.maxOutputTokens;
    const requested = req.maxOutputTokens ?? DEFAULT_MAX_TOKENS;
    const body: Record<string, unknown> = {
      model: req.modelId,
      max_tokens: modelMax ? Math.min(requested, modelMax) : requested,
      system: req.system,
      messages: req.messages,
      stream: true,
    };
    if (req.reasoningEffort && caps.reasoningEfforts?.includes(req.reasoningEffort)) {
      body.output_config = { effort: req.reasoningEffort };
    }
    if (req.temperature != null && caps.temperature) body.temperature = req.temperature;
    return body;
  }

  async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    const key = getApiKey('anthropic');
    if (!key) throw new ProviderError('No Anthropic API key configured. Add it in Settings or .env.local.');

    const res = await fetch(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(this.buildBody(req)),
      signal: req.signal,
    });
    if (!res.ok || !res.body) throw await httpError(this.name, res);

    let text = '';
    const usage: AnthropicUsage = {};
    let finishReason: string | null = null;
    let stopped = false;

    for await (const evt of readSSE(res.body, req.signal)) {
      const data = safeJson<Record<string, any>>(evt.data);
      if (!data) continue;
      switch (data.type ?? evt.event) {
        case 'message_start':
          Object.assign(usage, data.message?.usage ?? {});
          break;
        case 'content_block_delta':
          if (data.delta?.type === 'text_delta' && data.delta.text) {
            text += data.delta.text;
            onDelta(data.delta.text);
          }
          break;
        case 'message_delta':
          if (data.usage) Object.assign(usage, data.usage);
          if (data.delta?.stop_reason) finishReason = data.delta.stop_reason;
          break;
        case 'message_stop':
          stopped = true;
          break;
        case 'error':
          throw new ProviderError(`Anthropic: ${data.error?.message ?? 'stream error'}`, undefined, data.error?.type === 'overloaded_error');
      }
    }

    if (!stopped && !finishReason) {
      throw new ProviderError('Anthropic: the response stream ended unexpectedly.', undefined, true);
    }

    if (finishReason === 'max_tokens') {
      if (!text) throw new ProviderError('Claude used its whole output budget thinking. Raise max output tokens or lower effort.');
      text += '\n\n*[Response truncated at the max output limit — raise it in Settings → Advanced.]*';
    } else if (finishReason === 'refusal' && !text) {
      throw new ProviderError('Claude declined to respond to this request.');
    }
    return { text, usage: this.normalizeUsage(usage), finishReason };
  }
}
