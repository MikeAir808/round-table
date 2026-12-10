/**
 * Concept B selection and routing, in a real browser: Everyone vs Choose
 * models, the exact recipients and request count before sending, the
 * Chairman option, unticking a model the question @mentions (routing fix 1),
 * picked models getting their own round that the tools then use (routing
 * fix 2), and a model that is not connected. Simulated answers only.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiMessages, apiTurn, askBox, askButton, askSummary, openAt, questionsOf, tile, waitIdle } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
const DESKTOP = { viewport: { width: 1440, height: 900 } };

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_SPEED: '6' } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stopAll();
});

const checked = async (loc) => (await loc.getAttribute('aria-checked')) === 'true';

describe('who answers, shown before sending', () => {
  test('Everyone vs Choose models: names and request count come from the planner', async () => {
    const page = await browser.newPage(DESKTOP);
    await page.goto(base);
    await askBox(page).fill('Which backup tool should we use?');
    const everyone = page.getByRole('radio', { name: /^Everyone available \(3\)/ });
    const choose = page.getByRole('radio', { name: 'Choose models' });
    assert.ok(await checked(everyone));
    for (const n of ['ChatGPT', 'Claude', 'Grok']) assert.ok(await checked(tile(page, n)), `${n} ticked`);
    assert.equal(await askSummary(page).innerText(), '3 requests: ChatGPT, Claude and Grok.');

    // Choose models starts with nobody ticked: nothing can be sent, and it says why.
    await choose.click();
    assert.ok(await checked(choose));
    for (const n of ['ChatGPT', 'Claude', 'Grok']) assert.ok(!(await checked(tile(page, n))), `${n} unticked`);
    assert.equal(await askSummary(page).innerText(), '0 requests. Nobody is asked yet.');
    assert.equal(await askButton(page).getAttribute('aria-disabled'), 'true');
    assert.match(await page.locator('.b-askbar').innerText(), /No model is ticked\. Tick at least one, or choose Everyone\./);
    await askButton(page).click({ force: true }); // refused: still on the form
    await page.getByRole('heading', { name: 'Ask once, compare every answer' }).waitFor();

    // One model: the Chairman summary needs two.
    await tile(page, 'Claude').click();
    assert.equal(await askSummary(page).innerText(), '1 request: Claude.');
    const chair = page.getByRole('switch', { name: /Add a Chairman summary/ });
    assert.equal(await chair.getAttribute('aria-disabled'), 'true');
    assert.match(await chair.innerText(), /Available when two or more models answer/);

    await tile(page, 'Grok').click();
    assert.equal(await askSummary(page).innerText(), '2 requests: Claude and Grok.');
    assert.equal(await chair.getAttribute('aria-disabled'), null);
    await chair.click();
    assert.ok(await checked(chair));
    assert.equal(await askSummary(page).innerText(), '3 requests: Claude and Grok, then the Chairman (ChatGPT).');
    assert.match(await askButton(page).innerText(), /^Ask 2 models \+ Chairman/);

    // Back to Everyone keeps the Chairman choice; unticking one model switches to Choose models.
    await everyone.click();
    assert.equal(await askSummary(page).innerText(), '4 requests: ChatGPT, Claude and Grok, then the Chairman (ChatGPT).');
    await tile(page, 'ChatGPT').click();
    assert.ok(await checked(choose));
    assert.equal(await askSummary(page).innerText(), '3 requests: Claude and Grok, then the Chairman (ChatGPT).');
    await page.close();
  });

  test('routing fix 1: unticking a model the question @mentions is explained, never silently re-ticked', async () => {
    const page = await browser.newPage(DESKTOP);
    await page.goto(base);
    await askBox(page).fill('@Claude is SQLite enough for us?');
    // With no pick, the @mention decides, and the tiles show it.
    assert.ok(await checked(tile(page, 'Claude')));
    assert.ok(!(await checked(tile(page, 'ChatGPT'))));
    assert.equal(await askSummary(page).innerText(), '1 request: Claude.');

    await tile(page, 'Claude').click();
    const conflict = page.locator('.b-conflict');
    assert.match(await conflict.innerText(), /Your message @mentions Claude, but no model is ticked\. Nothing is sent until you choose one\./);
    assert.ok(!(await checked(tile(page, 'Claude'))), 'Claude stays unticked');
    assert.equal(await askButton(page).getAttribute('aria-disabled'), 'true');
    assert.match(await askSummary(page).innerText(), /^Not sent yet/);

    // Resolution 1: the @mention decides.
    await conflict.getByRole('button', { name: 'Use my @mention' }).click();
    assert.equal(await page.locator('.b-conflict').count(), 0);
    assert.ok(await checked(tile(page, 'Claude')));
    assert.equal(await askSummary(page).innerText(), '1 request: Claude.');

    // Resolution 2: remove the @mention, then the ticks decide.
    await tile(page, 'Claude').click();
    await page.getByRole('button', { name: 'Remove the @mention' }).click();
    assert.equal(await askBox(page).inputValue(), 'is SQLite enough for us?');
    assert.equal(await page.locator('.b-conflict').count(), 0);
    assert.match(await page.locator('.b-askbar').innerText(), /No model is ticked/);
    await tile(page, 'Grok').click();
    assert.equal(await askSummary(page).innerText(), '1 request: Grok.');

    // A different pick than the @mention is a conflict too, naming both.
    await askBox(page).fill('@ChatGPT is SQLite enough for us?');
    assert.match(await page.locator('.b-conflict').innerText(), /@mentions ChatGPT, but you picked Grok/);
    await page.close();
  });
});

describe('routing fix 2: picked models start their own round', () => {
  test('after an Everyone question, Claude + Grok answer independently and the tools work on that question and those two', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Round 1: SQLite or Postgres?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: 'New question' }).click();
    await page.getByRole('radio', { name: 'Choose models' }).click();
    await tile(page, 'Claude').click();
    await tile(page, 'Grok').click();
    await askBox(page).fill('Round 2: what would make a later move painful?');
    assert.equal(await askSummary(page).innerText(), '2 requests: Claude and Grok.');
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);
    assert.equal(await page.locator('#b-question').innerText(), 'Round 2: what would make a later move painful?', 'the @mentions the picker adds are not shown');
    assert.equal(await page.locator('.b-ritem').count(), 2);

    // Server side: an independent round, and the models were told so.
    const msgs = await apiMessages(base, t);
    const q2 = questionsOf(msgs)[1];
    const answers = msgs.filter((m) => m.requestMessageId === q2.id);
    assert.deepEqual(answers.map((m) => [m.participantId, m.mode]), [['claude', 'independent'], ['grok', 'independent']]);

    await page.getByRole('tab', { name: /^Combine/ }).click();
    assert.match(await page.locator('.b-note').first().innerText(), /These tools work on this question\. Question 2: 2 answers\./);
    const debate = page.getByRole('region', { name: /^Debate/ });
    assert.match(await debate.innerText(), /Asks Claude and Grok\. 2 requests\./);
    assert.match(await page.getByRole('region', { name: /^Red Team: challenge the idea/ }).innerText(), /Asks Claude and Grok\./);
    assert.match(await page.getByRole('region', { name: /^Red Team: audit the answers/ }).innerText(), /Asks Claude and Grok\. 2 requests\. Nothing is cut\./);
    await debate.getByRole('button', { name: 'Run Debate' }).click();
    await page.locator('.b-results .b-exchange').first().waitFor();
    await waitIdle(page);
    const result = page.locator('.b-results .b-exchange').first();
    assert.match(await result.innerText(), /Debate — Round 2/);
    assert.deepEqual(await result.locator('.b-answer-head .name').allInnerTexts(), ['Claude', 'Grok']);
    // Each debater debated its round-2 answer.
    const after2 = await apiMessages(base, t);
    for (const m of after2.filter((x) => x.mode === 'debate')) {
      assert.equal(after2.find((x) => x.id === m.job.debate.ownMessageId).requestMessageId, q2.id);
    }

    // On the older question, the tools point to the newer round instead of running on it.
    await page.locator('.b-qswitch').click();
    await page.getByRole('menuitem', { name: /^1\. Round 1/ }).click();
    await page.getByRole('tab', { name: /^Combine/ }).click();
    assert.match(await page.locator('.b-note').first().innerText(), /The tools work on the newest round of answers, question 2\./);
    assert.equal(await page.getByRole('button', { name: /^Run / }).count(), 0);
    await page.close();
  });

  test("a Chairman summary asked with the picked models reads only that question's answers", async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Chair 1: which CI service?' });
    const first = (await apiMessages(base, t)).find((m) => m.participantId === 'claude' && m.authorType === 'model');
    await apiTurn(base, { type: 'message', conversationId: t, parentMessageId: first.id, text: 'Chair 1 follow-up: and the cost?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: 'New question' }).click();
    await page.getByRole('radio', { name: 'Choose models' }).click();
    await tile(page, 'Claude').click();
    await tile(page, 'Grok').click();
    await page.getByRole('switch', { name: /Add a Chairman summary/ }).click();
    await askBox(page).fill('Chair 2: how do we keep builds fast?');
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);
    await page.getByRole('tab', { name: /^Combine/ }).click();
    assert.match(await page.locator('.b-results').innerText(), /Chairman summary\s+asked together with the question/);

    const msgs = await apiMessages(base, t);
    const q2 = questionsOf(msgs)[1];
    const chair = msgs.find((m) => m.requestMessageId === q2.id && m.role === 'chairman');
    const allowed = new Set([q2.id, ...msgs.filter((m) => m.requestMessageId === q2.id && m.role === 'member').map((m) => m.id)]);
    assert.ok(chair.contextMessageIds.length > 0);
    for (const id of chair.contextMessageIds) assert.ok(allowed.has(id), 'the Chairman was sent only question 2 and its answers');
    await page.close();
  });
});

describe('preview.2: an explicit new question keeps its round, whatever its wording', () => {
  test('"Red-team my NEW PROJECT plan" to Claude + Grok + Chairman: a round on this question, a Chairman summary of it, and tools that ask Claude and Grok', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'OLD QUESTION: build or buy?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: 'New question' }).click();
    await page.getByRole('radio', { name: 'Choose models' }).click();
    await tile(page, 'Claude').click();
    await tile(page, 'Grok').click();
    await page.getByRole('switch', { name: /Add a Chairman summary/ }).click();
    await askBox(page).fill('Red-team my NEW PROJECT plan');
    assert.match(await page.getByRole('switch', { name: /Add a Chairman summary/ }).innerText(), /reads this question's answers/);
    assert.equal(await page.getByText(/won't start a new round/).count(), 0);
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);

    const msgs = await apiMessages(base, t);
    const q = questionsOf(msgs).at(-1);
    assert.deepEqual(msgs.filter((m) => m.requestMessageId === q.id && m.role === 'member').map((m) => m.mode), ['independent', 'independent']);
    const chair = msgs.find((m) => m.requestMessageId === q.id && m.role === 'chairman');
    for (const id of chair.contextMessageIds) assert.equal(msgs.find((m) => m.id === id).content.includes('OLD QUESTION'), false, 'the Chairman got no older material');

    await page.getByRole('tab', { name: /^Combine/ }).click();
    assert.match(await page.locator('.b-note').first().innerText(), /These tools work on this question\. Question 2/);
    assert.match(await page.getByRole('region', { name: /^Debate/ }).innerText(), /Asks Claude and Grok\. 2 requests\./);
    assert.match(await page.locator('.b-results').innerText(), /Chairman summary\s+asked together with the question/);
    await page.close();
  });

  test('the ask form says so when a question will not be a new round (typed @mentions)', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'OLD QUESTION 2: build or buy?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: 'New question' }).click();
    await askBox(page).fill('@Claude @Grok red-team my plan');
    const note = page.getByText(/won't start a new round/);
    assert.match(await note.innerText(), /addresses the models with typed @mentions\. Combine & challenge will keep working on question 1\. To start a round, remove the @mentions and tick the models instead\./);
    await page.close();
  });
});

describe('a model that is not connected', () => {
  let page;
  let base2;
  before(async () => {
    base2 = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_SPEED: '6', ROUND_TABLE_MOCK_UNAVAILABLE: 'grok' } });
    page = await browser.newPage(DESKTOP);
    await page.goto(base2);
    await askBox(page).waitFor();
  });
  after(() => page.close());

  test('is muted, says "Not connected" with the reason, cannot be ticked, and is not counted', async () => {
    const grok = tile(page, 'Grok');
    assert.equal(await grok.getAttribute('aria-disabled'), 'true');
    assert.equal(await grok.getAttribute('aria-checked'), 'false');
    assert.match(await grok.innerText(), /Not connected\s+Not connected \(simulated\)\./);
    assert.ok(await page.getByRole('radio', { name: /^Everyone available \(2\)/ }).isVisible());
    await askBox(page).fill('Unavailable test: which editor?');
    assert.equal(await askSummary(page).innerText(), '2 requests: ChatGPT and Claude.');
    await grok.click({ force: true });
    assert.equal(await grok.getAttribute('aria-checked'), 'false');
    assert.equal(await askSummary(page).innerText(), '2 requests: ChatGPT and Claude.');
  });

  test('asking everyone does not warn about it again, and its Settings link opens Settings', async () => {
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);
    assert.equal(await page.locator('.b-ritem').count(), 2);
    const notices = [...(await page.locator('[data-modal-exempt] [role="status"]').allInnerTexts()), ...(await page.locator('.b-note.warn').allInnerTexts())];
    assert.ok(!notices.some((n) => /Grok/.test(n)), `no repeated warning about Grok: ${notices.join(' | ')}`);
    await page.getByRole('button', { name: 'New question' }).click();
    await page.getByRole('button', { name: 'Connect Grok in Settings' }).click();
    await page.getByRole('dialog').first().waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Connect Grok in Settings', 'focus returns to the link');
  });
});
