import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider } from '../src/lib/providers/anthropic';
import { OpenAIProvider, XAIProvider } from '../src/lib/providers/responses';
import { parseBlock, readSSE } from '../src/lib/providers/sse';
import { scrubSecrets } from '../src/lib/providers/keys';

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

function mockFetch(chunks: string[], status = 200) {
  const fn = vi.fn(async () => new Response(status === 200 ? sseBody(chunks) : chunks.join(''), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('SSE parsing', () => {
  it('handles events split across chunks and multi-line data', async () => {
    const events = [];
    for await (const e of readSSE(sseBody(['event: a\ndata: {"x"', ':1}\n\nda', 'ta: line1\ndata: line2\n\n']))) events.push(e);
    expect(events).toEqual([
      { event: 'a', data: '{"x":1}' },
      { event: null, data: 'line1\nline2' },
    ]);
  });
  it('ignores comments', () => {
    expect(parseBlock(': keepalive')).toBeNull();
  });
});

describe('OpenAI / xAI (Responses API)', () => {
  it('streams text deltas and reads usage; sends reasoning effort, not temperature', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai-key-123456');
    const fetchFn = mockFetch([
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"lo"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":12,"output_tokens":7,"output_tokens_details":{"reasoning_tokens":3}}}}\n\n',
    ]);
    const deltas: string[] = [];
    const res = await new OpenAIProvider().streamMessage(
      { modelId: 'gpt-6-sol', system: 'SYS', messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high', temperature: 0.5, maxOutputTokens: 1000 },
      (d) => deltas.push(d),
    );
    expect(deltas.join('')).toBe('Hello');
    expect(res.usage).toEqual({ inputTokens: 12, outputTokens: 7, reasoningTokens: 3, cachedInputTokens: undefined });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'gpt-6-sol', stream: true, store: false, max_output_tokens: 1000, reasoning: { effort: 'high' } });
    expect(body.temperature).toBeUndefined();
    expect(body.input[0]).toEqual({ role: 'system', content: 'SYS' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test-openai-key-123456');
  });

  it('xAI uses its own base URL and key', async () => {
    vi.stubEnv('XAI_API_KEY', 'xai-test-key-abcdef');
    const fetchFn = mockFetch(['data: {"type":"response.output_text.delta","delta":"ok"}\n\n', 'data: {"type":"response.completed","response":{"usage":{"input_tokens":1,"output_tokens":1}}}\n\n']);
    await new XAIProvider().streamMessage({ modelId: 'grok-4.7', system: 's', messages: [{ role: 'user', content: 'x' }] }, () => {});
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('https://api.x.ai/v1/responses');
  });

  it('surfaces HTTP errors with a hint and without the key', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-openai-key-123456');
    mockFetch(['{"error":{"message":"Incorrect API key provided"}}'], 401);
    await expect(
      new OpenAIProvider().streamMessage({ modelId: 'gpt-6-sol', system: 's', messages: [{ role: 'user', content: 'x' }] }, () => {}),
    ).rejects.toThrow(/401.*Incorrect API key.*Check the API key/);
  });
});

describe('Anthropic (Messages API)', () => {
  it('streams text_delta only, sums usage, sends output_config.effort', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-key-123456');
    const fetchFn = mockFetch([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi there"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    const deltas: string[] = [];
    const res = await new AnthropicProvider().streamMessage(
      { modelId: 'claude-opus-5-5', system: 'SYS', messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high', temperature: 0.3 },
      (d) => deltas.push(d),
    );
    expect(deltas).toEqual(['Hi there']);
    expect(res.usage).toMatchObject({ inputTokens: 20, outputTokens: 9 });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'claude-opus-5-5', system: 'SYS', stream: true, output_config: { effort: 'high' } });
    expect(body.temperature).toBeUndefined(); // not supported on Opus 5.5 in our catalog
    expect((init.headers as Record<string, string>)['anthropic-version']).toBe('2023-06-01');
  });
});

describe('secret scrubbing', () => {
  it('redacts key-shaped strings', () => {
    expect(scrubSecrets('bad key sk-abcdefghijklmnop and xai-1234567890abc')).toBe('bad key [redacted] and [redacted]');
  });
});
