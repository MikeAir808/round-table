/**
 * Concept B navigation, in a real browser: asking, the three tabs, the
 * question switcher, History (reopening earlier questions and their answers),
 * the page address, and the phone's full-answer view with Previous / Next and
 * the model picker. Simulated answers only.
 *
 *   npm run build && npm run test:e2e
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiMessages, apiTurn, askBox, askButton, askSummary, openAt, questionsOf, waitIdle } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_MOCK_SPEED: '6' } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stopAll();
});

describe('asking and reading', () => {
  test('first visit shows the ask form; asking everyone opens question 1 with its answers side by side', async () => {
    const page = await browser.newPage(DESKTOP);
    await page.goto(base);
    await page.getByRole('heading', { name: 'Ask once, compare every answer' }).waitFor();
    await askBox(page).fill('Should a four-person team use SQLite or Postgres for an internal app?');
    assert.equal(await askSummary(page).innerText(), '3 requests: ChatGPT, Claude and Grok.');
    assert.match(await askButton(page).innerText(), /^Ask everyone \(3\)/);
    await askButton(page).click();

    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    assert.equal(await page.locator('#b-question').innerText(), 'Should a four-person team use SQLite or Postgres for an internal app?');
    await waitIdle(page);
    const rail = page.getByRole('complementary', { name: 'Answers to this question' });
    assert.equal(await rail.locator('.b-ritem').count(), 3);
    assert.equal(await page.locator('.b-pane').count(), 2, 'two answers side by side at 1440 px');
    assert.deepEqual((await page.locator('.b-pane h2').allInnerTexts()).map((x) => x.split('\n')[0]), ['ChatGPT', 'Claude']);
    assert.match(page.url(), /[?&]q=/);

    // Choosing another answer in the rail replaces one of the two panes.
    await rail.getByRole('button', { name: /^Grok/ }).click();
    assert.deepEqual((await page.locator('.b-pane h2').allInnerTexts()).map((x) => x.split('\n')[0]), ['ChatGPT', 'Grok']);
    assert.equal(await rail.getByRole('button', { name: /^Grok/ }).getAttribute('aria-pressed'), 'true');
    await page.close();
  });

  test('tabs: arrow keys move between Answers, Follow-ups and Combine; the address keeps the question and tab across a reload', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Tabs test: what should we name the project?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const answers = page.getByRole('tab', { name: /^Answers/ });
    await answers.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab', { name: /^Follow-ups/ }).getAttribute('aria-selected'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'tab-followups');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab', { name: /^Combine/ }).getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Home');
    assert.equal(await answers.getAttribute('aria-selected'), 'true');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'tab-combine');
    assert.equal(await page.getByRole('tabpanel').getAttribute('aria-labelledby'), 'tab-combine');

    await page.reload();
    await page.getByRole('tab', { name: /^Combine/, selected: true }).waitFor();
    assert.equal(await page.locator('#b-question').innerText(), 'Tabs test: what should we name the project?');
    await page.close();
  });
});

describe('history and earlier questions', () => {
  let convA;
  let convB;
  before(async () => {
    convA = await apiTurn(base, { type: 'message', text: 'History A1: which laptop should the team buy?' });
    await apiTurn(base, { type: 'message', conversationId: convA, text: 'History A2: and which monitor?' });
    convB = await apiTurn(base, { type: 'message', text: 'History B1: where should we hold the offsite?' });
  });

  test('History reopens an earlier conversation at any of its questions, with its answers', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t: convB });
    await page.getByRole('button', { name: 'History' }).click();
    const dialog = page.getByRole('dialog', { name: 'History' });
    await dialog.waitFor();
    // The open conversation is expanded; the other one opens on request and lists its questions.
    await dialog.getByRole('button', { name: /^History A1/ }).click();
    const items = dialog.locator(`#conv-${convA} .b-qitem`);
    await items.first().waitFor();
    assert.equal(await items.count(), 2);
    await items.filter({ hasText: 'History A1' }).click();
    await dialog.waitFor({ state: 'detached' });

    await page.waitForFunction(() => document.querySelector('#b-question')?.textContent === 'History A1: which laptop should the team buy?');
    assert.match(await page.locator('.b-qswitch').innerText(), /Question 1 of 2/);
    assert.equal(await page.locator('.b-ritem').count(), 3);
    assert.ok((await page.locator('.b-pane .prose-rt').first().innerText()).length > 200, 'the answer text is shown');
    await page.close();
  });

  test('the question switcher moves between the questions of a conversation', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t: convA });
    assert.equal(await page.locator('#b-question').innerText(), 'History A2: and which monitor?', 'opens on the latest question');
    await page.locator('.b-qswitch').click();
    await page.getByRole('menuitem', { name: /^1\. History A1/ }).click();
    assert.equal(await page.locator('#b-question').innerText(), 'History A1: which laptop should the team buy?');
    await page.close();
  });

  test('New question joins the conversation; "Start a new conversation instead" starts a fresh one', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t: convA });
    await page.getByRole('button', { name: 'New question' }).click();
    await page.getByRole('heading', { name: 'Ask a new question' }).waitFor();
    assert.match(await page.locator('.b-where').innerText(), /^Joins “History A1/);
    await page.getByRole('button', { name: /Back to question 2/ }).waitFor();
    await page.getByRole('button', { name: 'Start a new conversation instead' }).click();
    await page.getByRole('heading', { name: 'Ask once, compare every answer' }).waitFor();
    assert.match(await page.locator('.b-where').innerText(), /^Starts a new conversation/);
    assert.ok(!page.url().includes('t='), 'no conversation in the address');
    await page.close();
  });
});

describe('phone: the full-answer view', () => {
  test('cards, then the full answer with Previous / Next and the model picker; Back returns to the card', async () => {
    const t = await apiTurn(base, { type: 'message', text: 'Phone test: how do we back up the database?' });
    const msgs = await apiMessages(base, t);
    const answers = msgs.filter((m) => m.requestMessageId === questionsOf(msgs)[0].id);
    const page = await browser.newPage(PHONE);
    await openAt(page, base, { t });
    const cards = page.locator('.b-ovcard.tap');
    assert.equal(await cards.count(), 3);
    await page.getByRole('button', { name: /^Read ChatGPT's full answer/ }).click();

    const heading = page.locator('.b-answer-head h2');
    assert.match(await heading.innerText(), /^ChatGPT/);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H2', 'focus moves to the answer');
    assert.equal(await page.locator('.b-detail-bar .pos').innerText(), '1 of 3');
    assert.equal(await page.getByRole('button', { name: 'No previous answer' }).isDisabled(), true);

    await page.getByRole('button', { name: 'Next answer: Claude' }).first().click();
    assert.match(await heading.innerText(), /^Claude/);
    await page.getByLabel('Show the answer from').selectOption({ label: 'Grok · Finished' });
    assert.match(await heading.innerText(), /^Grok/);
    assert.equal(await page.getByRole('button', { name: 'No next answer' }).isDisabled(), true);
    await page.getByRole('button', { name: 'Previous answer: Claude' }).click();
    assert.match(await heading.innerText(), /^Claude/);

    await page.getByRole('button', { name: 'Back to all answers' }).click();
    const claudeId = answers.find((a) => a.participantId === 'claude').id;
    assert.equal(await page.evaluate(() => document.activeElement?.id), `card-${claudeId}`, 'focus returns to the card');

    // Bottom tab bar
    await page.getByRole('tab', { name: /^Combine/ }).click();
    await page.getByRole('heading', { name: 'Combine or challenge the answers' }).waitFor();
    await page.close();
  });
});
