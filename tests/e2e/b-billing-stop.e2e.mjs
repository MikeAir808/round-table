/**
 * Concept B billing safeguards and Stop, in a real browser.
 *
 * Grok is set to "Paid API" in a throwaway, simulated install: the paid-API
 * warning must appear before every action that would use it (asking, a
 * follow-up, Debate, Red Team and the other tools, the More menu, Retry) and
 * not before actions that don't. Nothing is sent or billed.
 * Stop: always labelled and on screen while answers arrive, and it stops them.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiTurn, askBox, askButton, onScreen, openAt, rect, setBilling, tile, waitIdle } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const GROK_PAID = /Paid API: .*xAI API key \(Grok\), billed separately from your plans\. Simulated here: nothing is sent or billed\./;

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_SPEED: '6' } });
  await setBilling(base, 'grok', 'api');
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stopAll();
});

describe('paid-API warnings before every action that uses a paid key', () => {
  let t;
  before(async () => {
    t = await apiTurn(base, { type: 'message', text: 'Billing test: which queue should we use?' });
  });

  test('before asking: shown with the count, tied to the Ask button, and gone when Grok is not asked', async () => {
    const page = await browser.newPage(DESKTOP);
    await page.goto(base);
    await askBox(page).fill('Billing: which queue?');
    const note = page.locator('.b-askbar .b-paidbox');
    assert.match(await note.innerText(), /^Paid API: 1 of 3 requests uses xAI API key \(Grok\)/);
    const describedBy = (await askButton(page).getAttribute('aria-describedby')).split(' ');
    assert.ok(describedBy.includes(await note.getAttribute('id')), 'screen readers hear it on the Ask button');
    assert.match(await tile(page, 'Grok').innerText(), /Paid API/);
    await tile(page, 'Grok').click(); // everyone except Grok
    assert.equal(await note.count(), 0);
    await page.close();
  });

  test('before a follow-up to the paid model, and not before one to a plan model', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: 'Follow up with Claude about this answer' }).click();
    assert.equal(await page.locator('.b-fu .b-paidbox').count(), 0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('complementary', { name: 'Answers to this question' }).getByRole('button', { name: /^Grok/ }).click();
    await page.getByRole('button', { name: 'Follow up with Grok about this answer' }).click();
    assert.match(await page.locator('.b-fu .b-paidbox').innerText(), GROK_PAID);
    assert.match(await page.locator('.b-fu .reqs').innerText(), /1 request, paid API/);
    await page.close();
  });

  test('before Debate and Red Team (and not before the Chairman tools, which use ChatGPT)', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t, tab: 'combine' });
    const card = (name) => page.getByRole('region', { name: new RegExp(`^${name}`) });
    assert.match(await card('Debate').locator('.b-paidbox').innerText(), /1 of 3 requests uses xAI API key \(Grok\)/);
    assert.match(await card('Red Team: challenge the idea').locator('.b-paidbox').innerText(), /1 of 3 requests uses xAI API key \(Grok\)/);
    assert.match(await card('Red Team: audit the answers').locator('.b-paidbox').innerText(), /1 of 3 requests uses xAI API key \(Grok\)/);
    for (const name of ['Synthesize', 'Consensus']) assert.equal(await card(name).locator('.b-paidbox').count(), 0, `${name} uses only ChatGPT`);
    // The warning is announced with the Run button.
    const run = card('Debate').getByRole('button', { name: 'Run Debate' });
    assert.match(await run.getAttribute('aria-describedby'), /tool-debate-paid/);
    await page.close();
  });

  test('in the More menu: Critique by Grok and Red Team this answer say so before you choose them', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: /^More actions on Claude's answer/ }).click();
    const menu = page.getByRole('menu');
    assert.match(await menu.getByRole('menuitem', { name: /^By Grok/ }).innerText(), /This request uses xAI API key \(Grok\)/);
    assert.match(await menu.getByRole('menuitem', { name: /^Red Team this answer/ }).innerText(), /1 of 2 requests uses xAI API key \(Grok\)/);
    assert.ok(!/Paid API/.test(await menu.getByRole('menuitem', { name: /^By ChatGPT/ }).innerText()));
    await page.keyboard.press('Escape');
    await page.close();
  });

  test('before Retry of the paid model', async () => {
    const f = await apiTurn(base, { type: 'message', text: 'Retry test fail:grok: which logger?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t: f });
    const grokItem = page.getByRole('complementary', { name: 'Answers to this question' }).getByRole('button', { name: /^Grok/ });
    assert.match(await grokItem.innerText(), /Didn't answer/);
    await grokItem.click();
    const box = page.locator('.b-failbox');
    assert.match(await box.innerText(), /This request uses xAI API key \(Grok\)/);
    const retry = box.getByRole('button', { name: 'Retry Grok' });
    assert.match(await retry.getAttribute('aria-describedby'), /-p$/);
    await retry.click();
    await waitIdle(page);
    assert.match(await grokItem.innerText(), /Finished/);
    await page.close();
  });
});

describe('Stop', () => {
  let slow;
  before(async () => {
    slow = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_MOCK_SPEED: '0.3' } });
  });

  test('answers still arriving in another conversation are named, can be shown, and stopped from here', async () => {
    const other = await apiTurn(slow, { type: 'message', text: '@Claude Short one: hello?' });
    const page = await browser.newPage(DESKTOP);
    await page.goto(slow);
    await askBox(page).fill('Long-running question in conversation A');
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    const a = new URL(page.url()).searchParams.get('t');
    // Open the other conversation while A is still answering.
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByRole('dialog', { name: 'History' }).getByRole('button', { name: /Short one/ }).first().click();
    await page.locator(`#conv-${other} .b-qitem`).first().click();
    await page.waitForFunction(() => /Short one/.test(document.querySelector('#b-question')?.textContent ?? ''));
    assert.ok(new URL(page.url()).searchParams.get('t') === other);
    const bar = page.locator('.b-runbar');
    assert.match(await bar.innerText(), /Answers are still arriving in another conversation\./);
    await bar.getByRole('button', { name: /^Stop/ }).click();
    await waitIdle(page, 20_000);
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByRole('dialog', { name: 'History' }).getByRole('button', { name: /^Long-running question/ }).first().click();
    await page.locator(`#conv-${a} .b-qitem`).first().click();
    await page.waitForFunction(() => /Long-running/.test(document.querySelector('#b-question')?.textContent ?? ''));
    assert.ok((await page.locator('.b-ritem .b-status').allInnerTexts()).some((t) => /Stopped/.test(t)), 'conversation A was stopped');
    await page.close();
  });

  for (const [name, opts] of [
    ['desktop', DESKTOP],
    ['phone', PHONE],
  ]) {
    test(`${name}: a labelled Stop is on screen while answers arrive; it stops them and keeps what arrived`, async () => {
      const page = await browser.newPage(opts);
      await page.goto(slow);
      await askBox(page).fill(`Stop test on ${name}: summarise our options.`);
      await askButton(page).click();
      await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
      const stop = page.getByRole('button', { name: /^Stop$/ });
      await stop.waitFor();
      assert.ok(onScreen(await rect(stop), opts.viewport), 'Stop is on screen');
      // It says who is still writing; wait until some text has arrived.
      await page.waitForFunction(() => /is writing|are writing/.test(document.querySelector('.b-runbar')?.innerText ?? ''), null, { timeout: 20_000 });
      await page.waitForTimeout(800);
      // Stop by keyboard. When the answers stop, the Stop button disappears: focus must land on the question, not the page.
      await stop.focus();
      await page.keyboard.press('Enter');
      await waitIdle(page, 20_000);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'b-question');
      const statuses = await page.locator(name === 'desktop' ? '.b-ritem .b-status' : '.b-ovcard .b-status').allInnerTexts();
      assert.ok(statuses.some((s) => /Stopped/.test(s)), `something was stopped: ${statuses.join(', ')}`);
      // What arrived is kept, and a stopped answer can be retried.
      if (name === 'desktop') {
        await page.locator('.b-ritem', { hasText: 'Stopped' }).first().click();
        assert.ok(await page.locator('.b-failbox', { hasText: 'Stopped' }).first().isVisible());
        assert.ok(await page.getByRole('button', { name: /^Retry / }).first().isVisible());
      } else {
        assert.ok(await page.getByRole('button', { name: /^Retry / }).first().isVisible());
      }
      await page.close();
    });
  }
});
