/**
 * 1.5.0 preview.3: Details reads the record kept when an answer was sent.
 *
 * In a real browser against a simulated server. Two states that the
 * simulation can't produce by itself are made directly in the throwaway
 * database, exactly as they would be left by the real events:
 *   - an attached answer whose text was replaced later (what Retry does), and
 *   - an answer saved by an earlier version, which has no record.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { apiMessages, apiTurn, openAt } from './b-helpers.mjs';
import { dataDirOf, launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
let db;
const DESKTOP = { viewport: { width: 1440, height: 900 } };

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_MOCK_SPEED: '8' } });
  browser = await launchBrowser();
  db = new DatabaseSync(path.join(dataDirOf(base), 'round-table.db'));
  db.exec('PRAGMA busy_timeout = 3000');
});
after(async () => {
  db?.close();
  await browser?.close();
  await stopAll();
});

async function openSynthesisDetails(page, t) {
  await openAt(page, base, { t, tab: 'combine' });
  const result = page.locator('.b-results .b-exchange').first();
  const details = result.locator('details').first();
  await details.locator('summary').click();
  return details;
}

describe('Details: what was sent, as recorded', () => {
  test('an answer replaced after the summary is reported as replaced, with its original length, and its new text is not shown as sent', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Details test: which logger should we use?' });
    await apiTurn(base, { type: 'action', conversationId: t, action: { kind: 'synthesize' } });
    const msgs = await apiMessages(base, t);
    const claude = msgs.find((m) => m.participantId === 'claude' && m.mode === 'independent');
    const length = claude.content.trim().length;
    // What a Retry leaves behind: the same id, a new text.
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run('REPLACEMENT TEXT FROM A LATER RETRY', claude.id);

    const page = await browser.newPage(DESKTOP);
    const details = await openSynthesisDetails(page, t);
    await details.getByText(/^Recorded when it was sent/).waitFor();
    const text = await details.innerText();
    assert.match(text, /Claude\s*complete\s*replaced since \(Retry\); the text sent then isn't kept/);
    assert.doesNotMatch(text, /REPLACEMENT TEXT FROM A LATER RETRY/);
    // The record kept the length that was sent.
    const synthesis = (await apiMessages(base, t)).find((m) => m.mode === 'synthesis');
    assert.equal(synthesis.contextReport.items.find((i) => i.id === claude.id).total, length);
    await page.close();
  });

  test('an answer saved by an earlier version (no record) says "Not recorded" and shows no excerpts', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Old record test: which database?' });
    await apiTurn(base, { type: 'action', conversationId: t, action: { kind: 'synthesize' } });
    const synthesis = (await apiMessages(base, t)).find((m) => m.mode === 'synthesis');
    db.prepare('UPDATE messages SET context_report = NULL WHERE id = ?').run(synthesis.id);

    const page = await browser.newPage(DESKTOP);
    const details = await openSynthesisDetails(page, t);
    await details.getByText(/^Not recorded\./).waitFor();
    const text = await details.innerText();
    assert.match(text, /how much of each was sent, and which version, was not recorded/);
    assert.doesNotMatch(text, /complete|first [\d,]+ of/);
    assert.equal(await details.locator('li').count(), 0);
    await page.close();
  });

  test('a fresh answer reports each earlier message as complete or cut, with its text as sent', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Fresh record test: which queue?' });
    await apiTurn(base, { type: 'action', conversationId: t, action: { kind: 'synthesize' } });
    const page = await browser.newPage(DESKTOP);
    const details = await openSynthesisDetails(page, t);
    await details.getByText(/^Recorded when it was sent/).waitFor();
    const rows = await details.locator('li').allInnerTexts();
    assert.ok(rows.length >= 4, `rows: ${rows.length}`);
    for (const r of rows) assert.match(r, /complete|first [\d,]+ of [\d,]+ characters/);
    assert.doesNotMatch(await details.innerText(), /replaced since|Not recorded|in full/);
    await page.close();
  });
});
