/**
 * Mock provider for trying Round Table without API keys and for end-to-end
 * testing (`npm run dev:mock`, or ROUND_TABLE_MOCK=1). Every seat is served by
 * this provider; responses describe exactly what context the seat received,
 * which makes routing and cross-model references easy to verify by eye.
 *
 * Include "fail:<name>" in a message (e.g. "fail:grok") to make that seat fail
 * on its first attempt — useful for exercising Retry.
 *
 * ROUND_TABLE_MOCK_LONG=1 adds a few paragraphs of clearly labelled sample
 * text to every answer, so reading, scrolling and the side-by-side layout can
 * be tried with answers of a realistic length.
 */
import { MOCK_CATALOG } from './catalog';
import { BaseProvider, ProviderError, type GenerateRequest, type GenerateResult } from './types';

const failedOnce = new Set<string>();

const SAMPLE_POINTS = [
  'Start from what the people using it need every day, and write that down in one sentence before comparing options.',
  'Prefer the option your team can run and repair on a bad day. Simple operations usually beat small gains in speed.',
  'Check the assumptions that would change the answer: how many people, how much data, and where it will run.',
  'Keep a short note of why you chose it, so the decision can be revisited when those assumptions change.',
  'Try the smallest version first and measure it. Real numbers settle most of these debates quickly.',
  'Plan how you would move away from the choice if you had to. If that plan is cheap, the choice matters less.',
];

/** Sample reading text for layout checks (ROUND_TABLE_MOCK_LONG=1). Clearly labelled; varies a little by seat. */
function sampleText(seed: number): string {
  const pick = (i: number) => SAMPLE_POINTS[(seed + i) % SAMPLE_POINTS.length];
  return [
    '### Sample reading text (simulated)',
    'The paragraphs below are placeholder text of a realistic length. They are here so you can check reading, scrolling and side-by-side comparison; they are not advice from any model.',
    `${pick(0)} ${pick(1)}`,
    '#### Points to weigh',
    [0, 1, 2, 3].map((i) => `- ${pick(i + 2)}`).join('\n'),
    `${pick(4)} ${pick(5)} ${pick(0)}`,
    '#### A cautious next step',
    `${pick(3)} ${pick(1)}`,
  ].join('\n\n');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error('Aborted'));
    });
  });
}

export class MockProvider extends BaseProvider {
  readonly id = 'mock' as const;
  readonly name = 'Mock';
  readonly availableModels = MOCK_CATALOG.models;
  readonly capabilities = MOCK_CATALOG.capabilities;

  constructor(private readonly speed = 1) {
    super();
  }

  isConfigured(): boolean {
    return true;
  }

  async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    const self = /You are ([^,]+), running as/.exec(req.system)?.[1] ?? 'Member';
    const prompt = req.messages.map((m) => m.content).join('\n');
    const task = /## Your task\n([^\n]+)/.exec(prompt)?.[1] ?? '';
    const refs = [...prompt.matchAll(/<message ref="(#\d+)" author="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    const request = /## (?:The user's request to [^\n]+|The question)\n([\s\S]+)$/.exec(prompt)?.[1]?.trim() ?? '';

    const failKey = `${self}:${request}`;
    const failMatch = /fail:([A-Za-z]+)/i.exec(request);
    if (failMatch && failMatch[1].toLowerCase() === self.toLowerCase() && !failedOnce.has(failKey)) {
      failedOnce.add(failKey);
      await sleep(600 / this.speed, req.signal);
      throw new ProviderError(`Mock: simulated failure for ${self} (retry will succeed).`, 503, true);
    }

    // Stagger seats so status transitions are visible.
    const seed = [...self].reduce((a, c) => a + c.charCodeAt(0), 0);
    await sleep((250 + (seed % 7) * 180) / this.speed, req.signal);

    const body = [
      `**${self}** (mock) — ${task.slice(0, 140)}${task.length > 140 ? '…' : ''}`,
      '',
      request ? `> ${request.split('\n')[0].slice(0, 200)}` : '',
      '',
      refs.length
        ? `Context I received (${refs.length} messages):\n${refs.map((r) => `- ${r}`).join('\n')}`
        : 'I received no prior messages — answering independently.',
      '',
      `This is simulated output so you can exercise routing, streaming, debate and synthesis without using any subscription or API key. To hear from the actual models, turn simulation off and connect your subscriptions in Council settings.`,
      process.env.ROUND_TABLE_MOCK_LONG === '1' ? `\n${sampleText(seed)}` : '',
    ]
      .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
      .join('\n');

    let text = '';
    const chunks = body.match(/\S+\s*/g) ?? [];
    for (const chunk of chunks) {
      await sleep(18 / this.speed, req.signal);
      text += chunk;
      onDelta(chunk);
    }
    const inputTokens = Math.ceil((req.system.length + prompt.length) / 4);
    return { text, usage: { inputTokens, outputTokens: Math.ceil(text.length / 4) }, finishReason: 'stop' };
  }
}
