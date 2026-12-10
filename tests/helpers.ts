import { DEFAULT_SETTINGS, normalizeSettings } from '../src/lib/council/defaults';
import { BaseProvider, ProviderError, type GenerateRequest, type GenerateResult } from '../src/lib/providers/types';
import type { CouncilSettings, JobSpec, Message, MessageMode, ProviderId } from '../src/lib/types';

export function settings(overrides: Partial<CouncilSettings> = {}): CouncilSettings {
  return normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...overrides });
}

let seq = 0;
export function resetSeq() {
  seq = 0;
}

export function userMsg(content: string, extra: Partial<Message> = {}): Message {
  seq++;
  return base({ id: `u${seq}`, seq, authorType: 'user', content, mode: 'user', displayName: 'You', ...extra });
}

export function modelMsg(participantId: string, content: string, extra: Partial<Message> = {}): Message {
  seq++;
  const names: Record<string, string> = { openai: 'OpenAI', claude: 'Claude', grok: 'Grok' };
  return base({
    id: `m${seq}-${participantId}`,
    seq,
    authorType: 'model',
    participantId,
    displayName: names[participantId] ?? participantId,
    role: 'member',
    content,
    mode: 'directed' as MessageMode,
    ...extra,
  });
}

function base(m: Partial<Message>): Message {
  return {
    id: 'x',
    conversationId: 'c1',
    seq: 0,
    authorType: 'user',
    participantId: null,
    providerId: null,
    modelId: null,
    displayName: null,
    role: null,
    content: '',
    createdAt: new Date(2026, 0, 1, 0, 0, m.seq ?? 0).toISOString(),
    completedAt: null,
    parentMessageId: null,
    referencedMessageIds: [],
    contextMessageIds: [],
    requestMessageId: null,
    roundId: null,
    roundLabel: null,
    mode: 'user',
    status: 'finished',
    error: null,
    usage: null,
    costUsd: null,
    latencyMs: null,
    mentions: [],
    job: null as JobSpec | null,
    billing: null,
    contextReport: null,
    ...m,
  };
}

export interface RecordedCall {
  seat: string;
  providerId: ProviderId;
  request: GenerateRequest;
}

/**
 * A fake provider that records every request. Failure behaviour is keyed by
 * seat id so tests can make exactly one member fail.
 */
export class FakeProvider extends BaseProvider {
  readonly name: string;
  readonly availableModels = [];
  readonly capabilities = {
    streaming: true,
    systemPrompt: true,
    temperature: true,
    reasoningEfforts: null,
    usageReporting: true,
    tools: false,
    imageInput: false,
  };
  constructor(
    readonly id: ProviderId,
    private readonly seat: string,
    private readonly calls: RecordedCall[],
    private readonly behaviour: { failTimes?: number; delayMs?: number; reply?: string } = {},
  ) {
    super();
    this.name = `Fake ${id}`;
  }
  isConfigured() {
    return true;
  }
  async streamMessage(req: GenerateRequest, onDelta: (t: string) => void): Promise<GenerateResult> {
    this.calls.push({ seat: this.seat, providerId: this.id, request: req });
    if (this.behaviour.delayMs) await new Promise((r) => setTimeout(r, this.behaviour.delayMs));
    if (this.behaviour.failTimes && this.behaviour.failTimes > 0) {
      this.behaviour.failTimes--;
      throw new ProviderError(`boom from ${this.seat} with key sk-SECRETSECRETSECRET123`);
    }
    const text = this.behaviour.reply ?? `answer from ${this.seat}`;
    for (const w of text.split(' ')) onDelta(w + ' ');
    return { text, usage: { inputTokens: 100, outputTokens: 50 }, finishReason: 'stop' };
  }
}
