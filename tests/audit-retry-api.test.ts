/**
 * 1.5.0-rc.3: Retry of a Red Team audit, through the API (POST /api/turn),
 * with simulated models (mock mode) and a throwaway data folder.
 *
 * A complete audit whose answers have since grown past one request's limit is
 * refused before any stream starts: nothing is sent, nothing is cleared. It is
 * sent as a partial audit only when the request says so (`coverage: 'partial'`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMessages, updateMessage } from '../src/lib/db/repo';
import type { Message, TurnEvent } from '../src/lib/types';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'round-table-audit-retry-'));
const HOST = 'localhost:3000';
let turn: typeof import('../src/app/api/turn/route');
let getDb: typeof import('../src/lib/db').getDb;

beforeAll(async () => {
  process.env.ROUND_TABLE_DATA_DIR = DATA_DIR;
  process.env.ROUND_TABLE_MOCK = '1';
  process.env.ROUND_TABLE_MOCK_SPEED = '200';
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY']) delete process.env[k];
  turn = await import('../src/app/api/turn/route');
  getDb = (await import('../src/lib/db')).getDb;
});

afterAll(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

const post = (body: unknown) =>
  turn.POST(new Request(`http://${HOST}/api/turn`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: JSON.stringify(body) }));

/** Reads the whole NDJSON stream. */
async function drain(res: Response): Promise<TurnEvent[]> {
  expect(res.status).toBe(200);
  const text = await res.text();
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as TurnEvent);
}

describe('POST /api/turn: Retry of an audit that can no longer be sent complete', () => {
  let conversationId: string;
  let audit: Message;
  let snapshot: Message[];

  it('setup: a question, a complete audit, then one answer replaced by a much longer one', async () => {
    const events = await drain(await post({ type: 'message', text: 'API retry test: hedge SOL with BTC?' }));
    conversationId = (events.find((e) => e.type === 'conversation') as Extract<TurnEvent, { type: 'conversation' }>).conversation.id;
    await drain(await post({ type: 'action', conversationId, action: { kind: 'redteam', target: 'answers' } }));
    const all = getMessages(getDb(), conversationId);
    const audits = all.filter((m) => m.job?.redteam?.target === 'answers');
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits.every((m) => m.status === 'finished' && m.job!.audit!.coverage === 'complete')).toBe(true);
    audit = audits[0];
    const claude = all.find((m) => m.mode === 'independent' && m.participantId === 'claude')!;
    updateMessage(getDb(), claude.id, { content: `GROWN ${'x'.repeat(249_990)}` });
    snapshot = getMessages(getDb(), conversationId);
  });

  it('a plain Retry is refused with the reason (409), before any stream; nothing is sent or changed', async () => {
    const res = await post({ type: 'retry', conversationId, messageId: audit.id });
    expect(res.status).toBe(409);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    const { error } = (await res.json()) as { error: string };
    expect(error).toMatch(/^Since this audit was sent, Claude's answer has grown to 249,996 characters \(it was [\d,]+\)\. With everything in full, this request would carry about [\d,]+ characters, and one request carries up to about 200,000, so it can't be sent as a complete audit\. Nothing was sent, and this result stays as it is\.$/);
    expect(getMessages(getDb(), conversationId)).toEqual(snapshot);
  });

  it('"partial" is accepted only for an audit', async () => {
    const answer = snapshot.find((m) => m.mode === 'independent')!;
    const res = await post({ type: 'retry', conversationId, messageId: answer.id, coverage: 'partial' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Only a Red Team audit of the answers can be retried as a partial audit.');
    expect(getMessages(getDb(), conversationId)).toEqual(snapshot);
  });

  it('when you choose the partial audit, it is sent once, cut to fit, and recorded as partial by your choice', async () => {
    const events = await drain(await post({ type: 'retry', conversationId, messageId: audit.id, coverage: 'partial' }));
    expect(events.at(-1)).toEqual({ type: 'end' });
    expect(events.some((e) => e.type === 'notice' && e.level === 'error')).toBe(false);
    const after = getMessages(getDb(), conversationId).find((m) => m.id === audit.id)!;
    expect(after.status).toBe('finished');
    expect(after.job!.audit).toMatchObject({ coverage: 'partial', retriedFrom: 'complete' });
    const cut = after.contextReport!.items.filter((i) => i.sent < i.total);
    expect(cut).toHaveLength(1);
    expect(cut[0].total).toBe(249_996);
    // Nothing else changed: the other results are as they were.
    const others = getMessages(getDb(), conversationId).filter((m) => m.id !== audit.id);
    expect(others).toEqual(snapshot.filter((m) => m.id !== audit.id));
  });
});
