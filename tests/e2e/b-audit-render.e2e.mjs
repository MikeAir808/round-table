/**
 * 1.5.0-rc.2 and rc.3 in a real browser, simulated answers only:
 *   - Red Team: audit the answers — scope and request count before sending,
 *     coverage after; repeats and earlier critiques disclosed; over the
 *     per-request limit, a warning and two deliberate alternatives.
 *   - Equations, money and approximation tildes in an answer, on desktop and
 *     phone, including an answer saved before this version and one that is
 *     still arriving; Copy still copies the stored text; accessibility scan.
 *   - rc.3: code inside quotes and lists, indented code and code spans over
 *     two lines are shown exactly as written; a Retry of a complete audit that
 *     no longer fits sends nothing, says why and offers the choices, and is
 *     sent partial only when that is chosen.
 *
 * Long answers and the equation sample are written into the test's own
 * throwaway database (as an earlier version, or a model, would have saved
 * them); no model is called. Set ROUND_TABLE_SHOTS to a folder to save the
 * screenshots used in the verification report.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { apiMessages, apiTurn, askBox, askButton, axe, noSideways, openAt, questionsOf, waitIdle } from './b-helpers.mjs';
import { dataDirOf, launchBrowser, startServer, stopAll } from './harness.mjs';

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const SHOTS = process.env.ROUND_TABLE_SHOTS || null;
const shot = async (page, name, locator = null) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await (locator ?? page).screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

let browser;
let base;
let db;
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

const answersOf = async (t) => {
  const msgs = await apiMessages(base, t);
  const q = questionsOf(msgs).at(-1);
  return msgs.filter((m) => m.requestMessageId === q.id && m.mode === 'independent');
};
const auditCard = (page) => page.getByRole('region', { name: /^Red Team: audit the answers/ });
const n = (x) => x.toLocaleString('en-US');

describe('Red Team: audit the answers', () => {
  let t;
  test('before sending: what each reviewer gets (complete), from this question only, and how many requests', async () => {
    t = await apiTurn(base, { type: 'message', text: 'Audit test: should we hedge a SOL position with BTC?' });
    const answers = await answersOf(t);
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t, tab: 'combine' });
    const card = auditCard(page);
    const text = await card.innerText();
    for (const a of answers) {
      const name = { openai: 'ChatGPT', claude: 'Claude', grok: 'Grok' }[a.participantId];
      assert.match(text, new RegExp(`${name}'s answer: ${n(a.content.trim().length)} characters, complete`));
    }
    assert.match(text, /Your question, with what you supplied in it: \d+ characters, complete/);
    assert.match(text, /Each reviewer is sent, from question 1 only:/);
    assert.match(text, /No earlier critiques on this question\./);
    assert.match(text, /One request can carry up to 200,000\./);
    assert.match(text, /Asks ChatGPT, Claude and Grok\. 3 requests\. Nothing is cut\./);
    // The other Red Team is described as what it is.
    assert.match(await page.getByRole('region', { name: /^Red Team: challenge the idea/ }).innerText(), /not the answers in full/);
    await shot(page, 'audit-card-desktop', card);
    await page.close();
  });

  test('the results say they were complete, from what was recorded when they were sent', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t, tab: 'combine' });
    await auditCard(page).getByRole('button', { name: 'Run Red Team: audit the answers' }).click();
    await page.locator('.b-results .b-exchange').first().waitFor();
    await waitIdle(page);
    const result = page.locator('.b-results .b-exchange').first();
    assert.match(await result.innerText(), /You started\s+Red Team: audit the answers to question 1 \(complete; no earlier critiques\)/);
    assert.deepEqual(await result.locator('.b-answer-head .kind').allInnerTexts(), ['Red Team audit · complete', 'Red Team audit · complete', 'Red Team audit · complete']);
    assert.match(await result.locator('.b-auditcov').first().innerText(), /^Complete: the question and all 3 answers were sent in full \([\d,]+ characters\)\.\n+Earlier critiques: not included\.$/);
    const details = result.locator('details').first();
    await details.locator('summary').click();
    await details.getByText(/^Recorded when it was sent/).waitFor();
    assert.match(await details.innerText(), /each complete/);
    await result.locator('.b-auditcov').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, 'audit-result-desktop');
    await page.close();
  });

  test('a repeat says it is not an independent second opinion; including earlier critiques says the audit is not independent of them', async () => {
    const page = await browser.newPage(DESKTOP);
    await openAt(page, base, { t, tab: 'combine' });
    const card = auditCard(page);
    assert.match(
      await card.innerText(),
      /This question has been audited once before\. This audit doesn't see the earlier results, but the same models read the same material: it is a repeat, not an independent second opinion\./,
    );
    const box = card.getByRole('checkbox', { name: /Also include the 3 earlier critiques and Red Team results on this question/ });
    assert.equal(await box.isChecked(), false);
    assert.match(await card.innerText(), /Not included: the reviewers don't see them\./);
    await box.check();
    assert.match(await card.innerText(), /Included: the reviewers see them, so this audit is not independent of them\./);
    assert.match(await card.innerText(), /Its results are among the earlier critiques included above, so this audit is not an independent second opinion\./);
    await card.getByRole('button', { name: 'Run Red Team: audit the answers' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.b-results .b-exchange').length >= 2);
    await waitIdle(page);
    const latest = page.locator('.b-results .b-exchange').last();
    assert.match(await latest.innerText(), /\(complete; with 3 earlier critiques, labelled\)/);
    assert.match(await latest.locator('.b-auditcov').first().innerText(), /Included 3 earlier critiques, labelled as such: this audit is not independent of them\./);
    await page.close();
  });

  test('too long for one request: warned before sending, with two deliberate alternatives; a partial audit is labelled partial', async () => {
    const t2 = await apiTurn(base, { type: 'message', text: 'Over-limit test: audit three very long answers' });
    const answers = await answersOf(t2);
    const long = (tag) => `${`${tag} ${'0123456789 '.repeat(11_000)}`.slice(0, 119_999)}x`; // exactly 120,000 characters
    for (const a of answers) db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(long(`LONG-${a.participantId}`), a.id);
    for (const opts of [DESKTOP, PHONE]) {
      const page = await browser.newPage(opts);
      await openAt(page, base, { t: t2, tab: 'combine' });
      const card = auditCard(page);
      const text = await card.innerText();
      assert.match(text, /Too long for one complete audit: about 36\d,000 characters, and one request carries up to about 200,000\. Audit each answer separately, or run a partial audit/);
      assert.match(text, /A partial audit would send ChatGPT's answer: first [\d,]+ of 120,000 characters\./);
      assert.equal(await card.getByRole('button', { name: 'Run Red Team: audit the answers' }).count(), 0, 'no complete audit is offered');
      assert.ok(await card.getByRole('button', { name: 'Audit each answer separately (9 requests, each complete)' }).isVisible());
      assert.ok(await card.getByRole('button', { name: 'Run a partial audit (3 requests, cut to fit, labelled partial)' }).isVisible());
      assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling');
      assert.ok(
        await page.locator('[data-scroll="combine"]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        'the Combine tab does not scroll sideways (the alternatives wrap)',
      );
      await card.locator('.b-note').evaluate((el, block) => el.scrollIntoView({ block }), opts === PHONE ? 'start' : 'center');
      await shot(page, `audit-too-long-${opts === PHONE ? 'phone' : 'desktop'}`);
      if (opts === PHONE) {
        await card.getByRole('button', { name: /^Run a partial audit/ }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await shot(page, 'audit-too-long-phone-buttons');
      }
      if (opts === DESKTOP) {
        await card.getByRole('button', { name: /^Run a partial audit/ }).click();
        await page.locator('.b-results .b-exchange').first().waitFor();
        await waitIdle(page);
        const result = page.locator('.b-results .b-exchange').first();
        assert.deepEqual(await result.locator('.b-answer-head .kind').allInnerTexts(), ['Partial Red Team audit', 'Partial Red Team audit', 'Partial Red Team audit']);
        assert.match(
          await result.locator('.b-auditcov').first().innerText(),
          /^Partial: ChatGPT's answer: first [\d,]+ of 120,000 characters; Claude's answer: first [\d,]+ of 120,000 characters; Grok's answer: first [\d,]+ of 120,000 characters\. The rest was not audited\./,
        );
        await result.locator('.b-auditcov').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await shot(page, 'audit-partial-result-desktop');
      }
      await page.close();
    }
  });

  test('rc.3: Retry of a complete audit after an answer grew past the limit sends nothing, says why, offers the choices; partial only when chosen', async () => {
    const t3 = await apiTurn(base, { type: 'message', text: 'Retry test: audit, then an answer grows' });
    await apiTurn(base, { type: 'action', conversationId: t3, action: { kind: 'redteam', target: 'answers' } });
    const msgs = await apiMessages(base, t3);
    const chatgptAudit = msgs.find((m) => m.job?.redteam?.target === 'answers' && m.participantId === 'openai');
    const claude = msgs.find((m) => m.mode === 'independent' && m.participantId === 'claude');
    const was = claude.content.trim().length;
    // The audit was stopped part-way (as with Stop: what arrived and its send record are kept) …
    db.prepare("UPDATE messages SET status = 'cancelled', error = 'Stopped.' WHERE id = ?").run(chatgptAudit.id);
    // … and Claude's answer was then replaced (as by Retry) with a much longer one.
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(`GROWN ${'x'.repeat(198_994)}`, claude.id);
    const kept = JSON.stringify((await apiMessages(base, t3)).find((m) => m.id === chatgptAudit.id));

    // The phone only looks; the desktop then also chooses the partial audit.
    for (const opts of [PHONE, DESKTOP]) {
      const page = await browser.newPage(opts);
      const posts = [];
      page.on('request', (r) => r.method() === 'POST' && r.url().includes('/api/turn') && posts.push(r.postData()));
      await openAt(page, base, { t: t3, tab: 'combine' });
      const card = page.locator(`#msg-${chatgptAudit.id}`);
      const choices = card.locator('.b-retrychoices');
      await choices.waitFor();
      const text = (await choices.innerText()).replace(/\s+/g, ' ');
      assert.match(text, new RegExp(`^Can't retry it as it was\\. Since this audit was sent, Claude's answer has grown to 199,000 characters \\(it was ${n(was)}\\)\\. With everything in full, this request would carry about [\\d,]+ characters, and one request carries up to about 200,000, so it can't be sent as a complete audit\\. Nothing was sent, and this result stays as it is\\.`));
      assert.match(text, /A partial audit would send Claude's answer: first [\d,]+ of 199,000 characters\. Everything else in full\. It is labelled partial\./);
      assert.equal(await card.getByRole('button', { name: /^Retry ChatGPT/ }).count(), 0, 'no plain Retry is offered');
      assert.ok(await card.getByRole('button', { name: 'Retry as a partial audit (1 request, cut to fit, labelled partial; replaces this result)' }).isVisible());
      assert.ok(await card.getByRole('button', { name: 'Audit each answer separately instead (3 requests, each complete; this result stays)' }).isVisible());
      assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling');
      assert.ok(await page.locator('[data-scroll="combine"]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'the choices wrap');
      const violations = await axe(page);
      if (violations) assert.deepEqual(violations, [], 'no serious or critical accessibility issues');
      await choices.evaluate((el, block) => el.scrollIntoView({ block }), opts === PHONE ? 'start' : 'center');
      await shot(page, `retry-blocked-${opts === PHONE ? 'phone' : 'desktop'}`);
      assert.deepEqual(posts, [], 'looking sends nothing');
      if (opts === DESKTOP) {
        // Asked directly, the server refuses too, before anything is sent or cleared.
        const res = await fetch(`${base}api/turn`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: new URL(base).origin },
          body: JSON.stringify({ type: 'retry', conversationId: t3, messageId: chatgptAudit.id }),
        });
        assert.equal(res.status, 409);
        assert.match((await res.json()).error, /^Since this audit was sent, Claude's answer has grown to 199,000 characters/);
        assert.equal(JSON.stringify((await apiMessages(base, t3)).find((m) => m.id === chatgptAudit.id)), kept, 'the result and its record are unchanged');
        // Choosing the partial audit: one request, labelled partial, and as your choice.
        await card.getByRole('button', { name: /^Retry as a partial audit/ }).click();
        await card.locator('.b-answer-head .kind', { hasText: 'Partial Red Team audit' }).waitFor({ timeout: 60_000 });
        await waitIdle(page);
        assert.equal(posts.length, 1);
        assert.deepEqual(JSON.parse(posts[0]), { type: 'retry', conversationId: t3, messageId: chatgptAudit.id, coverage: 'partial' });
        const cov = (await card.locator('.b-auditcov').innerText()).replace(/\s+/g, ' ');
        assert.match(cov, /^Partial: Claude's answer: first [\d,]+ of 199,000 characters\. The rest was not audited\./);
        assert.match(cov, /Retried as a partial audit, as you chose\. It was asked for as a complete audit, which by then could no longer be sent\./);
        await card.locator('.b-auditcov').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await shot(page, 'retry-partial-result-desktop');
      }
      await page.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Equations, money and tildes
// ---------------------------------------------------------------------------

const SAMPLE = [
  '**Position sizing.** About ~$3.157bn of BTC and ~$628M of SOL (~19% of the total). The earlier target of ~~$4bn~~ was revised.',
  '',
  'The notional is \\(N = 2 \\times 1.5\\) bn, and the margin is:',
  '',
  '\\[',
  '\\text{Margin} = \\frac{N}{L} = \\mathbf{0.75}\\ \\text{bn}',
  '\\]',
  '',
  '$$ R = 1 - p^{2} $$',
  '',
  'A deliberately wide equation:',
  '',
  '$$',
  'P_{\\text{total}} = \\sum_{i=1}^{12} \\left( \\frac{w_i \\times p_i \\times (1 + r_i)^{t_i}}{\\sigma_i \\sqrt{t_i}} \\right) + \\frac{\\alpha \\times \\beta \\times \\gamma \\times \\delta \\times \\zeta}{\\epsilon \\times \\eta} + 1234567890',
  '$$',
  '',
  'Fees run ~$2.1M a year, between $5 and $10 per trade.',
  '',
  '```python',
  'exposure = 3.157e9  # "$$ \\times ~$628M ~~not struck~~"',
  '```',
  '',
  'See [the notes](https://example.com/notes).',
].join('\n');

/** The prose a reader sees in an answer: without KaTeX's MathML copy (read by screen readers, not shown) and without code blocks (checked separately). */
const seen = (locator) =>
  locator.evaluate((el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll('.katex-mathml, pre').forEach((x) => x.remove());
    return c.textContent.replace(/\s+/g, ' ');
  });

/** rc.3: code in quotes and lists, indented code and a code span over two lines, next to real math. */
const CODE_SAMPLE = [
  'Code stays as written:',
  '',
  '> ```',
  '> \\(x^2\\) and $a^2$',
  '> ```',
  '',
  '> Quoted indented code:',
  '>',
  '>     \\(y^2\\) = $$b$$',
  '',
  '- In a list:',
  '',
  '  ```',
  '  \\[z\\]',
  '  ```',
  '',
  'A span `\\(p\\) over',
  'two $q^2$ lines` and real math \\(r^2\\).',
].join('\n');
const CODE_SEEN = ['\\(x^2\\) and $a^2$', '\\(y^2\\) = $$b$$', '\\[z\\]', '\\(p\\) over two $q^2$ lines'];
const codeOf = (locator) => locator.locator('code').evaluateAll((els) => els.map((e) => e.textContent.replace(/\n$/, '').replace(/\n/g, ' ')));

describe('equations, money and approximation tildes', () => {
  let t;
  let chatgpt;
  let claude;
  before(async () => {
    t = await apiTurn(base, { type: 'message', text: 'Rendering test: size the BTC and SOL positions' });
    chatgpt = (await answersOf(t)).find((a) => a.participantId === 'openai');
    claude = (await answersOf(t)).find((a) => a.participantId === 'claude');
    // Answers saved earlier (no re-sending needed): the renderer works on stored text.
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(SAMPLE, chatgpt.id);
    db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(CODE_SAMPLE, claude.id);
  });

  test('rc.3, desktop and phone: code in quotes and lists, indented code and a two-line code span are shown exactly as written', async () => {
    for (const opts of [DESKTOP, PHONE]) {
      const page = await browser.newPage(opts);
      await openAt(page, base, { t });
      if (opts === PHONE) await page.getByRole('button', { name: /^Read Claude's full answer/ }).click();
      const body = opts === PHONE ? page.locator('.prose-rt').first() : page.locator(`#msg-${claude.id} .b-pane-body .prose-rt`);
      await body.locator('.katex').first().waitFor();
      assert.deepEqual(await codeOf(body), CODE_SEEN);
      assert.equal(await body.locator('code .katex, pre .katex').count(), 0, 'nothing inside code is typeset');
      assert.equal(await body.locator('.katex').count(), 1, 'the real equation outside the code is typeset');
      assert.ok((await noSideways(page)) <= 0);
      const violations = await axe(page);
      if (violations) assert.deepEqual(violations, [], 'no serious or critical accessibility issues');
      await body.locator('pre').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await shot(page, `code-${opts === PHONE ? 'phone' : 'desktop'}`);
      await page.close();
    }
  });

  test('desktop: equations typeset, money and tildes as typed, ~~double~~ struck, code and links kept; Copy copies the stored text', async () => {
    const context = await browser.newContext({ ...DESKTOP });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    const page = await context.newPage();
    await openAt(page, base, { t });
    const body = page.locator(`#msg-${chatgpt.id} .b-pane-body`);
    await body.locator('.katex').first().waitFor();
    assert.equal(await body.locator('.katex-display').count(), 3);
    assert.equal(await body.locator('.katex').count(), 4);
    const text = await seen(body.locator('.prose-rt'));
    for (const raw of ['\\times', '\\mathbf', '\\frac', '$$ R', '\\[', '\\(']) assert.ok(!text.includes(raw), `no raw ${raw}`);
    for (const literal of ['~$3.157bn', '~$628M', '(~19% of the total)', '~$2.1M', 'between $5 and $10 per trade']) assert.ok(text.includes(literal), literal);
    assert.deepEqual(await body.locator('del').allInnerTexts(), ['$4bn']);
    assert.equal((await body.locator('pre code').innerText()).trim(), 'exposure = 3.157e9  # "$$ \\times ~$628M ~~not struck~~"');
    assert.equal(await body.getByRole('link', { name: 'the notes' }).getAttribute('target'), '_blank');
    // The wide equation scrolls on its own and can be reached from the keyboard; the page does not scroll sideways.
    const wide = body.locator('.katex-display').last();
    for (let i = 0; i < 40 && (await wide.getAttribute('tabindex')) !== '0'; i++) await page.waitForTimeout(50);
    assert.equal(await wide.getAttribute('tabindex'), '0');
    assert.equal(await wide.getAttribute('aria-label'), 'Equation (scrolls sideways)');
    assert.equal(await body.locator('.katex-display').first().getAttribute('tabindex'), null);
    assert.ok((await noSideways(page)) <= 0);
    // Copy copies what was stored, not the typeset page.
    await page.getByRole('button', { name: "Copy ChatGPT's answer" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), SAMPLE);
    const violations = await axe(page);
    if (violations) assert.deepEqual(violations, [], 'no serious or critical accessibility issues');
    await shot(page, 'math-desktop', page.locator(`#msg-${chatgpt.id}`));
    await context.close();
  });

  test('phone: the full answer reads the same, nothing scrolls sideways, accessibility scan', async () => {
    const page = await browser.newPage(PHONE);
    await openAt(page, base, { t });
    await page.getByRole('button', { name: /^Read ChatGPT's full answer/ }).click();
    const prose = page.locator('.prose-rt').first();
    await prose.locator('.katex').first().waitFor();
    assert.equal(await prose.locator('.katex-display').count(), 3);
    const text = await seen(prose);
    assert.ok(!text.includes('\\times') && text.includes('~$3.157bn') && text.includes('~$628M'));
    assert.deepEqual(await prose.locator('del').allInnerTexts(), ['$4bn']);
    assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling on a phone');
    const violations = await axe(page);
    if (violations) assert.deepEqual(violations, [], 'no serious or critical accessibility issues');
    await shot(page, 'math-phone');
    await page.close();
  });
});

describe('an answer still arriving', () => {
  test('partial equations show as typed until complete, approximation tildes never strike through, and nothing breaks', async () => {
    const slow = await startServer({ mock: true, env: { ROUND_TABLE_MOCK_SPEED: '0.6' } });
    const page = await browser.newPage(DESKTOP);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(slow);
    // The simulated answers quote the question's first line, word by word, as they arrive.
    await askBox(page).fill('Stream test $$ a^2 + b^2 = c^2 $$ costs ~$3.157bn and ~$628M, not ~~$4bn~~');
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    const seenStates = { partialLiteral: false, struckWrongly: false };
    for (let i = 0; i < 400; i++) {
      const state = await page.evaluate(() => {
        const proses = [...document.querySelectorAll('.b-pane-body .prose-rt')];
        return {
          running: !!document.querySelector('.b-runbar'),
          partial: proses.some((p) => /\$\$ a\^2/.test(p.textContent) && !p.querySelector('.katex')),
          dels: proses.flatMap((p) => [...p.querySelectorAll('del')].map((d) => d.textContent)),
        };
      });
      if (state.partial) seenStates.partialLiteral = true;
      if (state.dels.some((d) => d !== '$4bn')) seenStates.struckWrongly = true;
      if (!state.running && i > 5) break;
      await page.waitForTimeout(25);
    }
    await waitIdle(page);
    assert.ok(seenStates.partialLiteral, 'an unfinished equation was shown as typed while arriving');
    assert.equal(seenStates.struckWrongly, false, 'no approximation tilde was ever struck through');
    const proses = page.locator('.b-pane-body .prose-rt');
    for (let i = 0; i < (await proses.count()); i++) {
      assert.ok((await proses.nth(i).locator('.katex').count()) >= 1, 'the finished answer has the equation typeset');
      assert.deepEqual(await proses.nth(i).locator('del').allInnerTexts(), ['$4bn']);
    }
    assert.deepEqual(errors, []);
    await page.close();
  });
});
