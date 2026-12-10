/**
 * 1.5.0 release candidate, normal mode (NOT simulated), against stand-ins.
 *
 * SIMULATED CHECK, not a real-account test. Round Table runs exactly as the
 * test copy does (`npm run rc`: production build, normal mode, a fresh data
 * folder), but its two plan connections are pointed at stand-ins on this
 * computer:
 *   - ChatGPT plan: tests/fixtures/fake-openai.ts, a local server that follows
 *     OpenAI's documented "Sign in with ChatGPT" flow and Responses API;
 *   - Claude plan: tests/fixtures/fake-claude.mjs, a stand-in `claude` program
 *     that answers like Claude Code's documented `claude -p` stream, already
 *     signed in to a Max plan (as Claude Code is on a Mac that uses it).
 * A dummy OpenAI API key is saved and the paid endpoints point at the same
 * stand-ins, so any paid request would be seen. Nothing leaves this computer.
 *
 * Passing shows Round Table's normal mode drives the plan connections the
 * documented way through Concept B: sign-in, independent answers,
 * follow-ups, Debate, Synthesize, Consensus, Red Team, Final Verdict, Stop and
 * Retry, with no paid fallback and no tools. It does not show that a real
 * ChatGPT or Claude account works.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { apiMessages, askBox, askButton, askSummary, tile, waitIdle } from './b-helpers.mjs';
import { launchBrowser, startServer, stopAll } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { startFakeOpenAI } = await tsImport('../fixtures/fake-openai.ts', import.meta.url);

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const DUMMY_KEY = 'sk-test-dummy-never-used-0000';
let browser;
let base;
let fake;
let work;
let modeFile;
let logFile;
let page;
let conversation;

const calls = () =>
  fs.existsSync(logFile)
    ? fs
        .readFileSync(logFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const claudeRuns = () => calls().filter((c) => c.tool === 'claude' && c.args[0] === '-p');
const chatgptRuns = () => fake.seen.responses;
const flag = (run, name) => run.args[run.args.indexOf(name) + 1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Nothing was ever sent with the paid key, every ChatGPT request used this copy's plan sign-in, and no request carried tools. */
function noPaidNoTools() {
  for (const r of chatgptRuns()) {
    assert.match(r.auth ?? '', /^Bearer fake-access-/, 'a ChatGPT request used the plan sign-in');
    assert.doesNotMatch(r.auth ?? '', /sk-/, 'no request used the API key');
    assert.equal(r.body.store, false);
    assert.equal('tools' in r.body || 'tool_choice' in r.body, false, 'no tools were offered');
  }
  for (const run of claudeRuns()) {
    assert.equal(flag(run, '--tools'), '', 'Claude Code ran with no tools');
    assert.equal(flag(run, '--disallowedTools'), 'mcp__*');
    assert.deepEqual(run.visible, [], 'Claude Code saw no API keys');
  }
}

/** A new question in this conversation, asked of the named models only (Choose models). */
async function pick(p, names) {
  await p.getByRole('button', { name: 'New question' }).click();
  await askBox(p).waitFor();
  await p.getByRole('radio', { name: 'Choose models' }).click();
  for (const n of ['ChatGPT', 'Claude']) {
    const on = (await tile(p, n).getAttribute('aria-checked')) === 'true';
    if (on !== names.includes(n)) await tile(p, n).click();
  }
}

async function answersOf(id) {
  return (await apiMessages(base, id)).filter((m) => m.authorType === 'model');
}

before(async () => {
  fake = await startFakeOpenAI();
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-plans-'));
  const bin = path.join(work, 'bin');
  fs.mkdirSync(bin);
  fs.copyFileSync(path.join(HERE, '..', 'fixtures', 'fake-claude.mjs'), path.join(bin, 'claude'));
  fs.chmodSync(path.join(bin, 'claude'), 0o755);
  modeFile = path.join(work, 'claude-mode');
  logFile = path.join(work, 'calls.jsonl');
  base = await startServer({
    mock: false,
    env: { FAKE_CLAUDE_AUTH: 'max', FAKE_LOG: logFile, FAKE_CLAUDE_MODE_FILE: modeFile },
    standIns: {
      ROUND_TABLE_CLAUDE_PATH: path.join(bin, 'claude'),
      ROUND_TABLE_CHATGPT_AUTH_BASE: fake.base,
      ROUND_TABLE_CHATGPT_API_BASE: `${fake.base}/v1`,
      // Paid endpoints: the same stand-in (OpenAI) or a closed port, so a paid request could never leave this computer.
      ROUND_TABLE_OPENAI_BASE_URL: `${fake.base}/v1`,
      ROUND_TABLE_ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
      ROUND_TABLE_XAI_BASE_URL: 'http://127.0.0.1:9/v1',
    },
  });
  const headers = { 'content-type': 'application/json', origin: base.replace(/\/$/, '') };
  const key = await fetch(`${base}api/settings/keys`, { method: 'PUT', headers, body: JSON.stringify({ providerId: 'openai', key: DUMMY_KEY }) });
  assert.equal(key.status, 200, 'the dummy key was saved');
  browser = await launchBrowser();
  page = await browser.newPage(DESKTOP);
});

after(async () => {
  await browser?.close();
  await stopAll();
  await fake?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

describe('normal mode with the plan connections (stand-ins, not real accounts)', () => {
  test("not simulated; Claude uses the Claude Code sign-in already on the computer; ChatGPT waits for this copy's own sign-in; Grok stays off", async () => {
    await page.goto(base);
    await askBox(page).waitFor();
    assert.equal(await page.locator('.b-sim').count(), 0, 'no "Simulated mode" bar');
    assert.equal(await tile(page, 'Claude').getAttribute('aria-disabled'), null);
    assert.match(await tile(page, 'Claude').innerText(), /Claude plan/);
    for (const n of ['ChatGPT', 'Grok']) {
      assert.equal(await tile(page, n).getAttribute('aria-disabled'), 'true', `${n} is not available yet`);
      assert.match(await tile(page, n).innerText(), /Not connected/);
    }
    // The ask form says what the models can't do.
    assert.match(await page.locator('.b-nolive').innerText(), /^No live web search: Round Table gives the models no access to the web, links or live charts\./);
    assert.equal(chatgptRuns().length, 0);
    assert.equal(claudeRuns().length, 0);
  });

  test('ChatGPT: "Continue with ChatGPT" in Settings opens the (stand-in) OpenAI page in a new tab; after approval the card says Connected', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Council settings' });
    await dialog.waitFor();
    const card = dialog.getByRole('region', { name: 'ChatGPT plan' });
    assert.match(await card.innerText(), /Sign-in required/);
    const popup = page.waitForEvent('popup');
    await card.getByRole('button', { name: 'Continue with ChatGPT' }).click();
    const tab = await popup;
    // The tab goes to the stand-in's authorize page, which approves at once and returns to Round Table's loopback callback.
    await tab.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/callback\?/, { timeout: 20_000 });
    await card.getByText('Connected', { exact: true }).waitFor({ timeout: 20_000 });
    const authorize = fake.seen.authorize.at(-1);
    assert.equal(authorize.get('client_id'), 'dynamic_agent_client');
    assert.match(authorize.get('scope'), /chatgpt\.tokens\.use\.direct/);
    assert.match(authorize.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    await tab.close();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await tile(page, 'ChatGPT').getAttribute('aria-disabled'), null);
    assert.match(await tile(page, 'ChatGPT').innerText(), /ChatGPT plan/);
  });

  test('independent answers: ChatGPT and Claude each answer on their plan; Details says so; no paid key, no tools', async () => {
    await askBox(page).fill('RC check: should a four-person team use SQLite or Postgres?');
    assert.match(await askSummary(page).innerText(), /^2 requests: ChatGPT and Claude\b/);
    assert.equal(await page.locator('.b-askbar .b-paidbox').count(), 0, 'no paid-API warning');
    await askButton(page).click();
    await page.getByRole('tab', { name: /^Answers/, selected: true }).waitFor();
    await waitIdle(page);
    conversation = new URL(page.url()).searchParams.get('t');
    const answers = await answersOf(conversation);
    assert.deepEqual(
      answers.map((m) => [m.participantId, m.mode, m.status, m.billing, m.content]),
      [
        ['openai', 'independent', 'finished', 'plan', 'Hello from ChatGPT.'],
        ['claude', 'independent', 'finished', 'plan', 'Hello from Claude.'],
      ],
    );
    assert.equal(answers[0].modelId, 'gpt-5.5-sol', 'the model the ChatGPT plan offered');
    assert.equal(answers[1].modelId, 'claude-opus-4-7', 'the model Claude Code reported');
    const details = page.locator('details', { hasText: 'Details: what was sent to ChatGPT' }).first();
    await details.locator('summary').click();
    assert.match(await details.innerText(), /Paid by\s*Your ChatGPT plan \(counts toward its usage limits\)/);
    assert.equal(chatgptRuns().length, 1);
    assert.equal(claudeRuns().length, 1);
    noPaidNoTools();
  });

  test('a follow-up goes only to Claude, on the Claude plan', async () => {
    await page.getByRole('button', { name: 'Follow up with Claude about this answer' }).click();
    await page.keyboard.type('And how would we back it up?');
    await page.keyboard.press('Control+Enter');
    await page.getByRole('tab', { name: /^Follow-ups/, selected: true }).waitFor();
    await waitIdle(page);
    assert.match(await page.locator('.b-exchange').last().innerText(), /Hello from Claude\./);
    assert.equal(claudeRuns().length, 2);
    assert.equal(chatgptRuns().length, 1, 'ChatGPT was not asked');
    noPaidNoTools();
  });

  test('Debate, Synthesize, Consensus, both Red Team modes and Final Verdict run on the plans, with the Chairman on the ChatGPT plan', async () => {
    await page.getByRole('tab', { name: /^Combine/ }).click();
    const expected = [
      ['Debate', 2, 1, 1],
      ['Synthesize', 1, 1, 0],
      ['Consensus', 1, 1, 0],
      ['Red Team: challenge the idea', 2, 1, 1],
      ['Red Team: audit the answers', 2, 1, 1],
      ['Final Verdict', 1, 1, 0],
    ];
    for (const [label, requests, chatgpt, claude] of expected) {
      const card = page.getByRole('region', { name: new RegExp(`^${label}`) });
      assert.match(await card.innerText(), new RegExp(`${requests} requests?\\.`), `${label}: ${requests} request(s)`);
      assert.equal(await card.locator('.b-paidbox').count(), 0, `${label}: no paid-API warning`);
      const before = [chatgptRuns().length, claudeRuns().length];
      await card.getByRole('button', { name: `Run ${label}` }).click();
      await page.waitForFunction(() => !!document.querySelector('.b-runbar'), null, { timeout: 10_000 }).catch(() => undefined);
      await waitIdle(page);
      assert.deepEqual([chatgptRuns().length - before[0], claudeRuns().length - before[1]], [chatgpt, claude], `${label}: who was asked`);
    }
    const results = (await answersOf(conversation)).filter((m) => ['debate', 'synthesis', 'consensus', 'redteam', 'verdict'].includes(m.mode));
    assert.deepEqual(
      results.map((m) => [m.mode, m.participantId, m.status, m.billing]),
      [
        ['debate', 'openai', 'finished', 'plan'],
        ['debate', 'claude', 'finished', 'plan'],
        ['synthesis', 'openai', 'finished', 'plan'],
        ['consensus', 'openai', 'finished', 'plan'],
        ['redteam', 'openai', 'finished', 'plan'],
        ['redteam', 'claude', 'finished', 'plan'],
        ['redteam', 'openai', 'finished', 'plan'],
        ['redteam', 'claude', 'finished', 'plan'],
        ['verdict', 'openai', 'finished', 'plan'],
      ],
    );
    noPaidNoTools();
  });

  test('Stop: a Claude answer that is still arriving is stopped, its Claude Code process ends, and what arrived is kept', async () => {
    fs.writeFileSync(modeFile, 'slow'); // the stand-in writes a few words, then waits 30 s
    await pick(page, ['Claude']);
    await askBox(page).fill('RC check: a long answer to stop');
    assert.match(await askSummary(page).innerText(), /^1 request: Claude\./);
    const before = claudeRuns().length;
    await askButton(page).click();
    // Wait until Claude Code is running and its first words are on screen.
    for (let i = 0; i < 200 && claudeRuns().length === before; i++) await sleep(100);
    await page.waitForFunction(() => document.body.innerText.includes('Thinking about it'), null, { timeout: 20_000 });
    await page.getByRole('button', { name: /^Stop$/ }).click();
    await waitIdle(page, 20_000);
    const run = claudeRuns().at(-1);
    assert.equal(claudeRuns().length, before + 1);
    for (let i = 0; i < 40 && alive(run.pid); i++) await sleep(100);
    assert.equal(alive(run.pid), false, 'the Claude Code process was ended');
    assert.equal(calls().some((c) => c.event === 'not-stopped'), false, 'it did not finish after Stop');
    const stopped = (await answersOf(conversation)).at(-1);
    assert.deepEqual([stopped.participantId, stopped.status, stopped.billing], ['claude', 'cancelled', 'plan']);
    assert.match(stopped.content, /Thinking about it/);
  });

  test('Retry: the stopped answer is asked again, 1 request on the Claude plan, without a paid-API warning', async () => {
    fs.writeFileSync(modeFile, 'ok');
    const retry = page.getByRole('button', { name: /^Retry Claude/ }).first();
    await retry.waitFor();
    const note = await page.locator('.b-failbox').first().innerText();
    assert.match(note, /1 request, on your Claude plan/);
    assert.doesNotMatch(note, /Paid API/);
    const before = claudeRuns().length;
    await retry.click();
    await waitIdle(page);
    const retried = (await answersOf(conversation)).at(-1);
    assert.deepEqual([retried.participantId, retried.status, retried.billing, retried.content], ['claude', 'finished', 'plan', 'Hello from Claude.']);
    assert.equal(claudeRuns().length, before + 1);
    noPaidNoTools();
  });

  test('no paid fallback: when the ChatGPT plan reports its limit, the answer fails with the reason and nothing goes to the saved API key', async () => {
    fake.modes.responses = 'limit';
    await pick(page, ['ChatGPT']);
    await askBox(page).fill('RC check: what if the plan limit is reached?');
    assert.match(await askSummary(page).innerText(), /^1 request: ChatGPT\./);
    const before = chatgptRuns().length;
    await askButton(page).click();
    await waitIdle(page);
    const failed = (await answersOf(conversation)).at(-1);
    assert.deepEqual([failed.participantId, failed.status, failed.billing], ['openai', 'error', 'plan']);
    assert.match(failed.error, /usage limit/i);
    assert.equal(chatgptRuns().length, before + 1, 'one plan request, and no second attempt anywhere');
    noPaidNoTools();
    // The seat is still on its plan.
    const { settings } = await (await fetch(`${base}api/settings`)).json();
    assert.deepEqual(settings.participants.map((p) => [p.id, p.billing]), [['openai', 'plan'], ['claude', 'plan'], ['grok', 'plan']]);
    fake.modes.responses = 'ok';
  });
});
