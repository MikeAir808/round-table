#!/usr/bin/env node
/**
 * SIMULATED Claude Code, for tests only. It never contacts Anthropic.
 *
 * Behaviour is chosen with FAKE_CLAUDE_MODE (read from the environment, which
 * Round Table passes through because it is not an ANTHROPIC_* variable).
 * Every invocation appends one JSON line to FAKE_LOG describing its argv, cwd
 * and which credential-like variables it could see — so tests can prove that
 * API keys never reach Claude Code.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
// FAKE_CLAUDE_MODE_FILE (if it exists) wins, so a running test can change how the next run behaves.
const modeFile = process.env.FAKE_CLAUDE_MODE_FILE;
const mode = (modeFile && fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8').trim() : '') || process.env.FAKE_CLAUDE_MODE || 'ok';
// A sign-in finished by the fake login (FAKE_CLAUDE_AUTH_FILE) wins over FAKE_CLAUDE_AUTH.
const authFile = process.env.FAKE_CLAUDE_AUTH_FILE;
const auth = (authFile && fs.existsSync(authFile) ? fs.readFileSync(authFile, 'utf8').trim() : '') || process.env.FAKE_CLAUDE_AUTH || 'max';
const log = (extra = {}) => {
  if (!process.env.FAKE_LOG) return;
  const visible = Object.keys(process.env).filter((k) => /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|AWS_BEARER)/.test(k));
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ tool: 'claude', args, cwd: process.cwd(), visible, pid: process.pid, ...extra }) + '\n');
};
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (args[0] === '--version') {
  log();
  console.log('2.1.300 (Claude Code)');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  log();
  const statuses = {
    loggedout: { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' },
    max: { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'member@example.com', orgName: null, subscriptionType: 'max' },
    apikey: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' },
    helper: { loggedIn: true, authMethod: 'api_key_helper', apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' },
    bedrock: { loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' },
    token: { loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' },
    garbage: null,
  };
  if (auth === 'garbage') console.log('something unexpected');
  else console.log(JSON.stringify(statuses[auth] ?? statuses.max, null, 2));
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'login') {
  // Mirrors what the real Claude Code printed when we observed it: it opens the
  // AUTOMATIC link (returns to localhost) through BROWSER, and prints its
  // MANUAL backup link (ends on a code page) plus a "Paste code" prompt.
  // FAKE_LOGIN_MODE: browser (default) | no-browser | evil | manual-only | fail | exit-unsigned | stubborn
  const mode = process.env.FAKE_LOGIN_MODE || 'browser';
  const state = Math.random().toString(36).slice(2);
  const port = 40000 + Math.floor(Math.random() * 1000);
  const auto = `https://claude.com/cai/oauth/authorize?code=true&client_id=fake&response_type=code&redirect_uri=${encodeURIComponent(`http://localhost:${port}/callback`)}&state=${state}`;
  const manual = `https://claude.com/cai/oauth/authorize?code=true&client_id=fake&response_type=code&redirect_uri=${encodeURIComponent('https://platform.claude.com/oauth/code/callback')}&state=${state}`;
  let stdinBytes = 0;
  process.stdin.on('data', (d) => (stdinBytes += d.length));
  process.stdin.on('error', () => undefined);
  log({ event: 'login-start', mode, hasBrowser: !!process.env.BROWSER, browser: process.env.BROWSER, hasSocket: !!process.env.ROUND_TABLE_LOGIN_SOCKET, socket: process.env.ROUND_TABLE_LOGIN_SOCKET, auto });
  if (mode === 'stubborn') process.on('SIGTERM', () => log({ event: 'ignored-sigterm' }));
  if (mode === 'fail') {
    console.error(`Error: OAuth error at ${manual} (token abcdefghijklmnopqrstuvwxyz0123456789ABCD)`);
    process.exit(1);
  }
  console.log('Opening browser to sign in…');
  await sleep(Number(process.env.FAKE_LOGIN_URL_DELAY_MS || 200));
  const toOpen = mode === 'evil' ? auto.replace('https://claude.com', 'https://claude.com.evil.example') : mode === 'manual-only' ? manual : auto;
  if (process.env.BROWSER && mode !== 'no-browser') {
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.env.BROWSER, [toOpen], { stdio: 'ignore', env: process.env });
    log({ event: 'browser-called', status: r.status });
  }
  process.stdout.write(`If the browser didn't open, visit: ${manual}\nPaste code here if prompted > `);
  if (mode === 'exit-unsigned') {
    await sleep(200);
    process.exit(0);
  }
  // Wait until the test "approves in the browser" (creates the complete file).
  const done = process.env.FAKE_LOGIN_COMPLETE_FILE;
  for (;;) {
    await sleep(50);
    if (done && fs.existsSync(done) && mode !== 'no-browser') break;
  }
  if (authFile) fs.writeFileSync(authFile, 'max');
  log({ event: 'login-done', stdinBytes });
  console.log('\nLogin successful.');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'logout') {
  log();
  if (authFile) fs.writeFileSync(authFile, 'loggedout');
  console.log('Successfully logged out from your Anthropic account.');
  process.exit(0);
}

if (args[0] === '-p') {
  let prompt = '';
  for await (const chunk of process.stdin) prompt += chunk;
  const sysIdx = args.indexOf('--system-prompt-file');
  const system = sysIdx >= 0 ? fs.readFileSync(args[sysIdx + 1], 'utf8') : null;
  log({ prompt, system, mode });

  const init = (apiKeySource = 'none') =>
    out({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: 'fake', tools: [], mcp_servers: [], model: 'claude-opus-4-7', permissionMode: 'default', apiKeySource });
  const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null });
  const assistant = (text, error) =>
    out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, parent_tool_use_id: null, ...(error ? { error } : {}) });
  const result = (text, extra = {}) =>
    out({ type: 'result', subtype: 'success', is_error: false, result: text, stop_reason: 'end_turn', usage: { input_tokens: 12, cache_read_input_tokens: 3, output_tokens: 7 }, ...extra });

  switch (mode) {
    case 'ok':
      init();
      out({
        type: 'rate_limit_event',
        rate_limit_info: {
          status: process.env.FAKE_CLAUDE_RL_STATUS || 'allowed',
          resetsAt: Math.floor(Date.now() / 1000) + 3600,
          rateLimitType: 'five_hour',
          isUsingOverage: false,
          ...(process.env.FAKE_CLAUDE_OVERAGE ? { overageStatus: process.env.FAKE_CLAUDE_OVERAGE } : {}),
        },
      });
      delta('Hello ');
      delta('from Claude.');
      assistant('Hello from Claude.');
      result('Hello from Claude.');
      process.exit(0);
    case 'init-apikey':
      init('ANTHROPIC_API_KEY');
      await sleep(5000);
      log({ event: 'not-stopped' });
      delta('billed text');
      result('billed text');
      process.exit(0);
    case 'overage':
      init();
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: Math.floor(Date.now() / 1000) + 7200, rateLimitType: 'five_hour', isUsingOverage: true, overageStatus: 'allowed' } });
      await sleep(5000);
      log({ event: 'not-stopped' });
      delta('overage text');
      result('overage text');
      process.exit(0);
    case 'limit': {
      init();
      const resetsAt = Math.floor(Date.now() / 1000) + 5400;
      out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour', isUsingOverage: false, overageStatus: 'rejected' } });
      assistant("You've hit your limit · resets 5pm", 'rate_limit');
      result("You've hit your limit · resets 5pm", { is_error: true });
      process.exit(1);
    }
    case 'auth':
      init();
      assistant('OAuth token has expired. Please run /login', 'authentication_failed');
      result('OAuth token has expired. Please run /login', { is_error: true });
      process.exit(1);
    case 'slow':
      init();
      delta('Thinking about it');
      await sleep(30000);
      log({ event: 'not-stopped' });
      result('Thinking about it… done');
      process.exit(0);
    case 'crash':
      process.stderr.write('fatal: something broke\n');
      process.exit(3);
  }
}

log({ unknown: true });
process.exit(2);
