/**
 * Helpers shared by the Concept B browser tests. Everything runs against a
 * simulated server started by harness.mjs: no model, account or key is used.
 */
import assert from 'node:assert/strict';

const JSON_HEADERS = { 'content-type': 'application/json' };

/** Run one turn through the app's API (simulated) and wait for it to finish. Returns the conversation id. */
export async function apiTurn(base, body) {
  const res = await fetch(`${base}api/turn`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  assert.ok(res.ok, `turn failed: ${res.status}`);
  let id = body.conversationId ?? null;
  for (const line of (await res.text()).split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.type === 'conversation') id = e.conversation.id;
  }
  return id;
}

export async function apiMessages(base, id) {
  return (await (await fetch(`${base}api/conversations/${id}`)).json()).messages;
}

/** Change saved settings (e.g. make a seat "Paid API"). Simulated: nothing is billed. */
export async function apiSettings(base, change) {
  const { settings } = await (await fetch(`${base}api/settings`)).json();
  const res = await fetch(`${base}api/settings`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(change(settings)) });
  assert.ok(res.ok, `settings not saved: ${res.status}`);
}

export const setBilling = (base, seatId, billing) =>
  apiSettings(base, (s) => ({ ...s, participants: s.participants.map((p) => (p.id === seatId ? { ...p, billing } : p)) }));

export const questionsOf = (messages) => messages.filter((m) => m.authorType === 'user' && m.mode === 'user' && !m.parentMessageId);

/** Open a conversation (and optionally a question and tab) by address. */
export async function openAt(page, base, { t, q, tab } = {}) {
  const u = new URL(base);
  if (t) u.searchParams.set('t', t);
  if (q) u.searchParams.set('q', q);
  if (tab) u.searchParams.set('tab', tab);
  await page.goto(u.href);
  await page.locator('.b-top').waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes('Setting the table'));
}

/** Wait until nothing in the open conversation is still being answered. */
export async function waitIdle(page, timeout = 60_000) {
  await page.waitForFunction(() => !document.querySelector('.b-runbar'), null, { timeout });
}

export const askBox = (page) => page.getByRole('textbox', { name: 'Your question' });
export const askButton = (page) => page.locator('.b-askbar .b-btn.primary');
export const askSummary = (page) => page.locator('.b-askbar .who');
export const tile = (page, name) => page.getByRole('checkbox', { name, exact: true });

/** Bounding box of the first match, in viewport coordinates. */
export const rect = (locator) => locator.first().evaluate((el) => el.getBoundingClientRect().toJSON());

/** Fully inside the viewport. */
export function onScreen(r, vp) {
  return r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vp.height + 0.5 && r.right <= vp.width + 0.5 && r.width > 0 && r.height > 0;
}

/** The page never scrolls sideways. */
export async function noSideways(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/**
 * Optional accessibility scan with axe-core. Runs only when ROUND_TABLE_AXE
 * points to axe.min.js (axe-core is not a dependency of Round Table).
 * Returns the serious and critical violations, or null when skipped.
 */
export async function axe(page) {
  const file = process.env.ROUND_TABLE_AXE;
  if (!file) return null;
  await page.addScriptTag({ path: file });
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
  });
  return result;
}
