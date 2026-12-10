/**
 * Settings with Concept B, in a real browser: the Council settings dialog
 * (focus, Tab, Escape, unsaved changes), and two fresh installs that are NOT
 * simulated, to check what a new user sees. Nothing is ever sent: the
 * sign-in tools point at paths that don't exist, ChatGPT at a closed local
 * port, and no Ask button is pressed while a (dummy) paid key is set.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { askBox, askSummary, tile } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;

before(async () => {
  base = await startServer({ mock: true });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await stopAll();
});

const focus = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    const dialog = a?.closest('[role="dialog"]');
    const name = dialog ? dialog.getAttribute('aria-label') || document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent : null;
    return { dialog: name?.trim() ?? null, label: a === document.body ? '(page)' : (a?.getAttribute('aria-label') || a?.textContent || '').trim(), inert: !!a?.closest('[inert]') };
  });

describe('Council settings', () => {
  for (const closeWith of ['Escape', 'Close settings', 'Cancel']) {
    test(`closing with ${closeWith} returns focus to the Settings button; nothing stays inert`, async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
      await page.goto(base);
      await page.getByRole('button', { name: 'Settings' }).focus();
      await page.keyboard.press('Enter');
      const settings = page.getByRole('dialog', { name: 'Council settings' });
      await settings.waitFor();
      assert.equal((await focus(page)).dialog, 'Council settings');
      assert.equal(await page.locator('.b-app').getAttribute('inert'), '', 'the page behind is inert');
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Shift+Tab');
        assert.equal((await focus(page)).dialog, 'Council settings');
      }
      if (closeWith === 'Escape') await page.keyboard.press('Escape');
      else await settings.getByRole('button', { name: closeWith, exact: true }).click();
      await settings.waitFor({ state: 'detached' });
      assert.deepEqual(await focus(page), { dialog: null, label: 'Settings', inert: false });
      assert.equal(await page.locator('[inert]').count(), 0);
      await page.close();
    });
  }

  test('Escape on a field closes Settings like Cancel: unsaved changes are discarded', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await page.goto(base);
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Council settings' });
    const name = settings.getByRole('textbox').first();
    const before = await name.inputValue();
    await name.fill(`${before} edited`);
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Settings' }).click();
    assert.equal(await page.getByRole('dialog', { name: 'Council settings' }).getByRole('textbox').first().inputValue(), before);
    await page.close();
  });
});

describe('fresh install, not simulated, nothing connected', () => {
  let fresh;
  before(async () => {
    fresh = await startServer({ mock: false });
  });

  for (const viewport of [
    { width: 1280, height: 860 },
    { width: 390, height: 844 },
  ]) {
    test(`${viewport.width} px: every model says "Not connected" with the reason, and its Settings link returns focus to it`, async () => {
      const page = await browser.newPage({ viewport, isMobile: viewport.width < 600 });
      await page.goto(fresh);
      await askBox(page).waitFor();
      assert.equal(await page.locator('.b-sim').count(), 0, 'not marked simulated');
      assert.match(await page.locator('body').innerText(), /Connect your subscriptions to start/);
      for (const n of ['ChatGPT', 'Claude', 'Grok']) {
        assert.equal(await tile(page, n).getAttribute('aria-disabled'), 'true');
        assert.match(await tile(page, n).innerText(), /Not connected/);
      }
      await askBox(page).fill('Anything');
      assert.equal(await askSummary(page).innerText(), '0 requests. Nobody is asked yet.');
      const link = page.getByRole('button', { name: 'Connect Claude in Settings' });
      await link.focus();
      await page.keyboard.press('Enter');
      const settings = page.getByRole('dialog', { name: 'Council settings' });
      await settings.waitFor();
      await page.keyboard.press('Escape');
      await settings.waitFor({ state: 'detached' });
      assert.equal((await focus(page)).label, 'Connect Claude in Settings');
      await page.close();
    });
  }

  test('a paid-API seat (dummy key, never used): the warning is shown before asking, without the simulated note', async () => {
    const paid = await startServer({ mock: false });
    const origin = paid.replace(/\/$/, '');
    const headers = { 'content-type': 'application/json', origin };
    const key = await fetch(`${paid}api/settings/keys`, { method: 'PUT', headers, body: JSON.stringify({ providerId: 'openai', key: 'sk-test-dummy-never-used-0000' }) });
    assert.equal(key.status, 200);
    const { settings } = await (await fetch(`${paid}api/settings`)).json();
    settings.participants = settings.participants.map((p) => (p.id === 'openai' ? { ...p, billing: 'api' } : p));
    assert.equal((await fetch(`${paid}api/settings`, { method: 'PUT', headers, body: JSON.stringify(settings) })).status, 200);

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const page = await browser.newPage({ viewport });
      await page.goto(paid);
      await askBox(page).fill('Is usage-based pricing right for a small B2B tool?');
      assert.match(await tile(page, 'ChatGPT').innerText(), /Paid API\s+Billed per request to your OpenAI API key, separately from your plans\./);
      assert.equal(await askSummary(page).innerText(), '1 request: ChatGPT.');
      const warning = page.locator('.b-askbar .b-paidbox');
      assert.equal(await warning.innerText(), 'Paid API: This request uses OpenAI API key (ChatGPT), billed separately from your plans.');
      assert.notEqual(await warning.evaluate((el) => getComputedStyle(el).borderTopWidth), '0px', 'the warning keeps its box');
      await page.close(); // never press Ask: nothing is sent
    }
  });
});
