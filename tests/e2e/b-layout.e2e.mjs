/**
 * Concept B layout and scrolling, in a real browser at desktop, laptop,
 * tablet and phone sizes: no sideways scrolling on any screen, readable
 * answer widths, panes that scroll on their own while the page stays put,
 * and on phones the Ask button, Stop and the tab bar staying within reach,
 * including with the on-screen keyboard open (simulated by a shorter window,
 * which is what browsers that resize the page for the keyboard do).
 * Optionally, an axe-core accessibility scan (set ROUND_TABLE_AXE).
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiMessages, apiTurn, askBox, askButton, axe, noSideways, onScreen, openAt, questionsOf, rect } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

let browser;
let base;
let t;
let q1;

before(async () => {
  base = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_LONG: '1', ROUND_TABLE_MOCK_SPEED: '8' } });
  browser = await launchBrowser();
  t = await apiTurn(base, { type: 'message', text: 'Layout test: what should a twelve-person team consider before moving its internal tools to a single shared database server?' });
  const first = await apiMessages(base, t);
  q1 = questionsOf(first)[0].id;
  const claude = first.find((m) => m.participantId === 'claude' && m.authorType === 'model');
  await apiTurn(base, { type: 'message', conversationId: t, parentMessageId: claude.id, text: 'Layout follow-up: what is the first step?' });
  await apiTurn(base, { type: 'action', conversationId: t, action: { kind: 'synthesize' } });
});
after(async () => {
  await browser?.close();
  await stopAll();
});

const SIZES = [
  ['desktop', { width: 1440, height: 900 }, false],
  ['laptop', { width: 1280, height: 800 }, false],
  ['small laptop', { width: 1024, height: 768 }, false],
  ['tablet', { width: 768, height: 1024 }, true],
  ['phone', { width: 390, height: 844 }, true],
  ['small phone', { width: 360, height: 740 }, true],
];

for (const [name, viewport, mobile] of SIZES) {
  describe(`${name} (${viewport.width}×${viewport.height})`, () => {
    let page;
    before(async () => {
      page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
    });
    after(() => page.close());

    test('no sideways scrolling on any screen; the page itself never scrolls', async () => {
      const screens = [
        ['answers', { t, q: q1 }],
        ['follow-ups', { t, q: q1, tab: 'followups' }],
        ['combine', { t, q: q1, tab: 'combine' }],
      ];
      for (const [label, at] of screens) {
        await openAt(page, base, at);
        assert.equal(await noSideways(page), 0, `${label}: no sideways scrolling`);
        // Nothing is pushed out of view or cut off (the page clips, so check the bars themselves).
        for (const bar of ['.b-top', '.b-tabs', '.b-nav', '.b-phone-q', '.b-qhead']) {
          const over = await page.locator(bar).evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
          assert.ok(over.every((x) => x <= 1), `${label}: ${bar} fits its width`);
        }
        for (const name of ['History', 'Settings', /^New/]) {
          assert.ok(onScreen(await rect(page.locator('.b-top').getByRole('button', { name, exact: typeof name === 'string' })), viewport), `${label}: ${name} on screen`);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), `${label}: the page does not scroll as a whole`);
      }
      await page.getByRole('button', { name: /^New/ }).click();
      assert.equal(await noSideways(page), 0, 'ask form');
      await page.getByRole('button', { name: 'History' }).click();
      await page.getByRole('dialog', { name: 'History' }).waitFor();
      assert.equal(await noSideways(page), 0, 'History');
      await page.keyboard.press('Escape');
    });

    if (!mobile || viewport.width >= 960) {
      test('answers: readable panes that scroll on their own', async () => {
        await openAt(page, base, { t, q: q1 });
        const panes = page.locator('.b-pane');
        const expected = viewport.width >= 1200 ? 2 : 1;
        assert.equal(await panes.count(), expected, `${expected} pane(s)`);
        const prose = await rect(page.locator('.b-pane .prose-rt'));
        assert.ok(prose.width >= 340, `answer text is at least 340 px wide (${Math.round(prose.width)})`);
        const charsPerLine = await page.locator('.b-pane .prose-rt').first().evaluate((el) => el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).fontSize) / 0.5);
        assert.ok(charsPerLine <= 80, 'lines are not too long to read');
        const body = page.locator('.b-pane-body').first();
        assert.ok(await body.evaluate((el) => el.scrollHeight > el.clientHeight + 100));
        await body.evaluate((el) => el.scrollBy(0, 400));
        assert.ok((await body.evaluate((el) => el.scrollTop)) > 0);
        assert.equal(await page.evaluate(() => window.scrollY), 0);
        // The actions under the answer stay on screen while it scrolls.
        assert.ok(onScreen(await rect(page.locator('.b-pane-foot')), viewport));
      });
    } else {
      test('phone: the tab bar and the question stay on screen; the answer list scrolls', async () => {
        await openAt(page, base, { t, q: q1 });
        assert.ok(onScreen(await rect(page.locator('.b-nav')), viewport), 'tab bar on screen');
        assert.ok(onScreen(await rect(page.locator('.b-top')), viewport), 'top bar on screen');
        await page.getByRole('button', { name: /^Read Claude's full answer/ }).click();
        const scroller = page.locator('.b-pscroll');
        assert.ok(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight));
        await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        assert.ok(onScreen(await rect(page.locator('.b-detail-bar')), viewport), 'Previous / Next stay on screen while reading');
        assert.ok(onScreen(await rect(page.locator('.b-nav')), viewport));
        // The follow-up box docks above the tab bar with its Ask button reachable.
        await page.getByRole('button', { name: 'Follow up with Claude about this answer' }).click();
        const ask = page.locator('.b-dock .b-btn.primary');
        assert.ok(onScreen(await rect(ask), viewport), 'follow-up Ask on screen');
      });

      test('phone: the Ask button stays on screen, also with the keyboard open', async () => {
        await page.goto(base);
        await askBox(page).fill('Phone layout question');
        assert.ok(onScreen(await rect(askButton(page)), viewport), 'Ask on screen');
        await page.locator('.b-ask').evaluate((el) => el.scrollTo(0, el.scrollHeight));
        assert.ok(onScreen(await rect(askButton(page)), viewport), 'Ask on screen after scrolling the form');
        // On-screen keyboard: browsers that resize the page for it leave about 55% of the height.
        const kb = { width: viewport.width, height: Math.round(viewport.height * 0.55) };
        await page.setViewportSize(kb);
        await askBox(page).focus();
        assert.ok(onScreen(await rect(askButton(page)), kb), 'Ask on screen with the keyboard open');
        assert.ok(onScreen(await rect(askBox(page)), kb) || (await rect(askBox(page))).top < kb.height, 'the question box is reachable');
        await page.setViewportSize(viewport);
      });
    }

    test('accessibility scan (axe-core, optional)', async (ctx) => {
      await openAt(page, base, { t, q: q1 });
      const answers = await axe(page);
      if (answers === null) return ctx.skip('set ROUND_TABLE_AXE to axe.min.js to run');
      await openAt(page, base, { t, q: q1, tab: 'combine' });
      const combine = await axe(page);
      await page.getByRole('button', { name: /^New/ }).click();
      const ask = await axe(page);
      assert.deepEqual([...answers, ...combine, ...ask], []);
    });
  });
}
