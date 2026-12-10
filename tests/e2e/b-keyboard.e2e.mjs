/**
 * Concept B by keyboard only, in a real browser: the ask form (text box,
 * "Who should answer?" radio group, model tiles, Chairman switch,
 * Ctrl+Enter), answer panes that scroll from the keyboard, menus, the
 * follow-up box, and the History and Settings dialogs (focus moves in, Tab
 * stays inside, Escape closes, focus returns). Simulated answers only.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiTurn, askBox, askSummary, openAt, waitIdle } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
let t;
const DESKTOP = { viewport: { width: 1440, height: 900 } };

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_MOCK_SPEED: '6' } });
  browser = await launchBrowser();
  t = await apiTurn(base, { type: 'message', text: 'Keyboard test: how should we document the API?' });
});
after(async () => {
  await browser?.close();
  await stopAll();
});

const active = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return { tag: el?.tagName, role: el?.getAttribute('role'), name: el?.getAttribute('aria-label') ?? el?.textContent?.trim().slice(0, 60), id: el?.id };
  });

describe('the ask form', () => {
  test('radio group with arrow keys, tiles with Space, the Chairman switch, and Ctrl+Enter to ask', async () => {
    const page = await browser.newPage(DESKTOP);
    await page.goto(base);
    await askBox(page).focus();
    await page.keyboard.type('Keyboard question: which test runner?');
    await page.keyboard.press('Tab');
    assert.deepEqual((await active(page)).role, 'radio');
    assert.match((await active(page)).name, /^Everyone available/);
    await page.keyboard.press('ArrowRight');
    assert.equal((await active(page)).name, 'Choose models');
    assert.equal(await page.getByRole('radio', { name: 'Choose models' }).getAttribute('aria-checked'), 'true');

    await page.keyboard.press('Tab'); // ChatGPT tile
    assert.equal((await active(page)).role, 'checkbox');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab'); // Claude tile
    await page.keyboard.press('Space');
    assert.equal(await askSummary(page).innerText(), '2 requests: ChatGPT and Claude.');
    await page.keyboard.press('Tab'); // Grok tile
    await page.keyboard.press('Tab'); // Chairman switch
    assert.equal((await active(page)).role, 'switch');
    await page.keyboard.press('Space');
    assert.equal(await askSummary(page).innerText(), '3 requests: ChatGPT and Claude, then the Chairman (ChatGPT).');
    await page.keyboard.press('Space'); // off again

    await askBox(page).focus();
    await page.keyboard.press('Control+Enter');
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);
    assert.equal(await page.locator('.b-ritem').count(), 2);
    await page.close();
  });
});

describe('reading and acting', () => {
  test('an answer pane scrolls from the keyboard', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const body = page.locator('.b-pane-body').first();
    await body.focus();
    assert.ok(await body.evaluate((el) => el.scrollHeight > el.clientHeight), 'the answer is longer than the pane');
    await page.keyboard.press('PageDown');
    await page.waitForFunction(() => document.querySelector('.b-pane-body').scrollTop > 0);
    assert.equal(await page.locator('.b-pane-body').nth(1).evaluate((el) => el.scrollTop), 0, 'the other pane did not move');
    await page.close();
  });

  test('More menu: arrows move, Escape closes and returns focus to its button', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const more = page.getByRole('button', { name: /^More actions on ChatGPT's answer/ });
    await more.focus();
    await page.keyboard.press('Enter');
    assert.equal((await active(page)).role, 'menuitem');
    await page.keyboard.press('ArrowDown');
    assert.equal((await active(page)).role, 'menuitem');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.match((await active(page)).name, /^More actions on ChatGPT's answer/);
    await page.close();
  });

  test('follow-up box: opens focused, Ctrl+Enter sends, Escape closes and returns focus', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const follow = page.getByRole('button', { name: 'Follow up with Claude about this answer' });
    await follow.focus();
    await page.keyboard.press('Enter');
    assert.equal((await active(page)).name, 'Follow-up to Claude');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.b-fu').count(), 0);
    assert.equal((await active(page)).name, 'Follow up with Claude about this answer');

    await page.keyboard.press('Enter');
    await page.keyboard.type('Keyboard follow-up: and for internal docs?');
    await page.keyboard.press('Control+Enter');
    await page.getByRole('tab', { name: /^Follow-ups/, selected: true }).waitFor();
    await waitIdle(page);
    assert.match(await page.locator('.b-exchange').last().innerText(), /Keyboard follow-up: and for internal docs\?/);
    // The box (and its tab) went away: focus moved to the new follow-up, not to the page.
    const focused = await active(page);
    assert.equal(focused.tag, 'SECTION');
    assert.equal(focused.id, await page.locator('.b-exchange').last().getAttribute('id'));
    // Details says what was sent, and never claims "in full".
    const details = page.locator('.b-exchange').last().locator('details');
    await details.locator('summary').click();
    await details.getByText(/^Recorded when it was sent/).waitFor();
    const text = await details.innerText();
    assert.match(text, /Recorded when it was sent: \d+ earlier messages?/);
    assert.match(text, /complete|first [\d,]+ of [\d,]+ characters/);
    assert.doesNotMatch(text, /in full/);
    // The follow-up box tells the truth about who sees it later.
    await page.getByRole('tab', { name: /^Answers/ }).click();
    await page.getByRole('button', { name: 'Follow up with Claude about this answer' }).click();
    const note = await page.locator('.b-fu .extra').innerText();
    assert.match(note, /Only Claude answers now\. Your follow-up and the reply stay in this conversation: later questions and tools can include them/);
    assert.doesNotMatch(note, /don't see/);
    await page.close();
  });

  test('question menu: Enter on a question moves focus to that question; Escape returns to the menu button', async () => {
    const two = await apiTurn(base, { type: 'message', text: 'Menu focus Q1: which editor?' });
    await apiTurn(base, { type: 'message', conversationId: two, text: 'Menu focus Q2: which theme?' });
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t: two });
    const trigger = page.locator('.b-qswitch');
    await trigger.focus();
    await page.keyboard.press('Enter');
    assert.equal((await active(page)).role, 'menuitem');
    assert.match((await active(page)).name, /^2\. Menu focus Q2/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#b-question')?.textContent === 'Menu focus Q1: which editor?');
    const focused = await active(page);
    assert.equal(focused.tag, 'H1', `focus is on the selected question's heading, not ${focused.tag}`);
    assert.equal(focused.id, 'b-question');
    // Escape: the menu closes and focus returns to its button.
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu').count(), 0);
    assert.match((await active(page)).name, /^Switch question/);
    await page.close();
  });

  test('More menu: choosing an action by keyboard focuses its new result, not the page', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: /^More actions on ChatGPT's answer/ }).focus();
    await page.keyboard.press('Enter');
    assert.match((await active(page)).name, /^By Claude/);
    await page.keyboard.press('Enter');
    await page.getByRole('tab', { name: /^Combine/, selected: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.classList.contains('b-exchange'));
    assert.match(await page.evaluate(() => document.activeElement.innerText), /Critique ChatGPT's response/);
    await waitIdle(page);
    assert.notEqual((await active(page)).tag, 'BODY');
    await page.close();
  });
});

describe('dialogs', () => {
  test('History: focus moves in, Tab stays inside, Escape closes, focus returns to History', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const history = page.getByRole('button', { name: 'History' });
    await history.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'History' });
    await dialog.waitFor();
    // Enter on a question: the dialog closes, the question opens, and focus returns to History (a control that exists).
    await dialog.locator('.b-qitem').first().focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await active(page)).name, 'History');
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
      assert.ok(await dialog.evaluate((d) => d.contains(document.activeElement)), `focus stayed in the dialog (step ${i})`);
    }
    // Everything behind it is inert.
    assert.equal(await page.locator('.b-app').getAttribute('inert'), '');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await active(page)).name, 'History');
    await page.close();
  });

  test('Settings: Escape closes and focus returns to the Settings button', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    const gear = page.getByRole('button', { name: 'Settings' });
    await gear.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').first().waitFor();
    assert.ok(await page.getByRole('dialog').first().evaluate((d) => d.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').first().waitFor({ state: 'detached' }).catch(() => undefined);
    assert.equal((await active(page)).name, 'Settings');
    await page.close();
  });

  test('a skip link leads to the main content', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t });
    await page.keyboard.press('Tab');
    assert.match((await active(page)).name, /Skip to the main content/);
    await page.close();
  });
});
