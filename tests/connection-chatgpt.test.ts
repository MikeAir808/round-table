/**
 * ChatGPT plan connection — SIMULATED end-to-end tests.
 *
 * Everything runs against tests/fixtures/fake-openai.ts on 127.0.0.1 (a
 * stand-in that follows OpenAI's documented "Sign in with ChatGPT" flow).
 * These tests prove Round Table follows the protocol and its safety rules;
 * they do not (and cannot) prove a real ChatGPT account works.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeBrowserSignIn, startFakeOpenAI, type FakeOpenAI } from './fixtures/fake-openai';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-chatgpt-'));
const PAID_KEY = 'sk-proj-THIS_KEY_MUST_NEVER_BE_SENT_0000000000';
let fake: FakeOpenAI;

type Mods = {
  chatgpt: typeof import('../src/lib/connections/chatgpt');
  index: typeof import('../src/lib/connections/index');
  state: typeof import('../src/lib/connections/state');
  keys: typeof import('../src/lib/providers/keys');
};
let m: Mods;

/** Forget everything held in memory, as if the app had been quit and reopened. */
async function restart() {
  for (const k of Object.keys(globalThis)) if (k.startsWith('__rt')) delete (globalThis as Record<string, unknown>)[k];
  vi.resetModules();
  m = {
    chatgpt: await import('../src/lib/connections/chatgpt'),
    index: await import('../src/lib/connections/index'),
    state: await import('../src/lib/connections/state'),
    keys: await import('../src/lib/providers/keys'),
  };
}

const req = (extra: Record<string, unknown> = {}) => ({
  modelId: '',
  system: 'SYSTEM PROMPT: you are a council member.',
  messages: [{ role: 'user' as const, content: 'What is 2+2?' }],
  temperature: 0.4,
  maxOutputTokens: 900,
  ...extra,
});

async function signIn(opts: { deny?: boolean } = {}) {
  const r = await m.index.runConnectionAction('chatgpt', 'signin');
  expect(r.url).toBeTruthy();
  return completeBrowserSignIn(r.url!, opts);
}

function credsFile() {
  return path.join(DATA_DIR, 'credentials', 'chatgpt.json');
}

function expireAccessToken() {
  const c = JSON.parse(fs.readFileSync(credsFile(), 'utf8'));
  c.expiresAt = Date.now() - 1000;
  c.earliestRefreshAt = null;
  fs.writeFileSync(credsFile(), JSON.stringify(c), { mode: 0o600 });
}

beforeAll(async () => {
  fake = await startFakeOpenAI();
  process.env.ROUND_TABLE_DATA_DIR = DATA_DIR;
  delete process.env.ROUND_TABLE_MOCK;
  process.env.ROUND_TABLE_CHATGPT_AUTH_BASE = fake.base;
  process.env.ROUND_TABLE_CHATGPT_API_BASE = `${fake.base}/v1`;
  // A paid key is configured AND the paid API provider would reach the fake —
  // so if Round Table ever fell back to it, the fake would see this key.
  process.env.OPENAI_API_KEY = PAID_KEY;
  process.env.ROUND_TABLE_OPENAI_BASE_URL = `${fake.base}/v1`;
  await restart();
});

afterAll(async () => {
  await fake.close();
  delete process.env.OPENAI_API_KEY;
  delete process.env.ROUND_TABLE_OPENAI_BASE_URL;
  delete process.env.ROUND_TABLE_CHATGPT_AUTH_BASE;
  delete process.env.ROUND_TABLE_CHATGPT_API_BASE;
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  fake.modes.responses = 'ok';
  fake.modes.refresh = 'ok';
  fake.modes.token = 'ok';
  fake.modes.refreshDelayMs = 0;
});

const neverSawPaidKey = () => expect(fake.seen.responses.some((r) => r.auth?.includes(PAID_KEY))).toBe(false);

describe('ChatGPT plan (simulated OpenAI)', () => {
  it('before sign-in: status is "Sign-in required" and no request is sent', async () => {
    const s = await m.chatgpt.chatgptStatus();
    expect(s.state).toBe('signin');
    expect(s.support).toBe('documented');
    expect(s.conflicts.join(' ')).toMatch(/OpenAI API key is set.*NOT used/);
    const p = new m.chatgpt.ChatGPTPlanProvider();
    await expect(p.streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
    expect(fake.seen.responses).toHaveLength(0);
  });

  it('first sign-in uses dynamic registration, PKCE, state, nonce and a 127.0.0.1 /callback', async () => {
    const page = await signIn();
    expect(page.status).toBe(200);
    expect(page.text).toContain('Connected to your ChatGPT plan');

    const q = fake.seen.authorize.at(-1)!;
    expect(q.get('client_id')).toBe('dynamic_agent_client');
    expect(q.get('agent_name_hint')).toBe('Round Table');
    expect(q.get('ext_agent_host_id')).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(q.get('response_type')).toBe('code');
    expect(q.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(q.get('scope')!.split(' ')).toEqual(expect.arrayContaining(['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']));
    expect(q.get('resource')).toBe('https://api.openai.com/v1');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('state')!.length).toBeGreaterThan(20);
    expect(q.get('nonce')!.length).toBeGreaterThan(20);

    const tok = fake.seen.token.at(-1)!;
    expect(tok.get('grant_type')).toBe('authorization_code');
    expect(tok.get('client_id')).toBe(fake.issuedClientId);
    expect(tok.get('client_secret')).toBeNull();

    const s = await m.chatgpt.chatgptStatus();
    expect(s.state).toBe('connected');
    expect(s.account).toBe('member@example.com');
    expect(s.models?.map((x) => x.id)).toEqual(['gpt-5.5-sol', 'gpt-5.5-mini']); // hidden model filtered out
    expect(s.notice).toMatch(/You're using your ChatGPT plan/);
  });

  it('stores tokens owner-only and never exposes them in status output', async () => {
    expect(fs.statSync(credsFile()).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(credsFile())).mode & 0o777).toBe(0o700);
    const statuses = JSON.stringify(await m.index.connectionStatuses({ force: true }));
    for (const t of [...fake.issued.access, ...fake.issued.refresh, ...fake.issued.id]) expect(statuses).not.toContain(t);
    // And the scrubber knows about them.
    const leaked = `failed with token ${fake.issued.access.at(-1)} and Bearer ${fake.issued.refresh.at(-1)}`;
    expect(m.keys.scrubSecrets(leaked)).not.toContain(fake.issued.access.at(-1));
    expect(m.keys.scrubSecrets(leaked)).not.toContain(fake.issued.refresh.at(-1));
  });

  it('requests follow the plan rules: OAuth token, store:false, stream:true, instructions, no unsupported fields', async () => {
    const p = new m.chatgpt.ChatGPTPlanProvider();
    let streamed = '';
    const r = await p.streamMessage(req({ reasoningEffort: 'high' }), (d) => (streamed += d));
    expect(r.text).toBe('Hello from ChatGPT.');
    expect(streamed).toBe('Hello from ChatGPT.');
    expect(r.model).toBe('gpt-5.5-sol'); // automatic choice from the plan's model list

    const sent = fake.seen.responses.at(-1)!;
    expect(sent.auth).toBe(`Bearer ${fake.issued.access.at(-1)}`);
    expect(sent.body).toMatchObject({ model: 'gpt-5.5-sol', store: false, stream: true, instructions: req().system, reasoning: { effort: 'high' } });
    expect(sent.body).not.toHaveProperty('max_output_tokens');
    expect(sent.body).not.toHaveProperty('temperature');
    expect(sent.body.input.some((x: { role: string }) => x.role === 'system')).toBe(false);
    neverSawPaidKey();
  });

  it('a later sign-in reuses the issued client id and the same host id', async () => {
    const firstHost = fake.seen.authorize[0].get('ext_agent_host_id');
    await signIn();
    const q = fake.seen.authorize.at(-1)!;
    expect(q.get('client_id')).toBe(fake.issuedClientId);
    expect(q.get('agent_name_hint')).toBeNull();
    expect(q.get('id_token_hint')).toBeNull(); // the sign-in URL passes through the browser: no tokens in it
    expect(q.get('ext_agent_host_id')).toBe(firstHost);
  });

  it('refreshes an expired access token once, even with concurrent requests', async () => {
    expireAccessToken();
    const before = fake.seen.token.filter((t) => t.get('grant_type') === 'refresh_token').length;
    const results = await Promise.all([1, 2, 3].map(() => m.chatgpt.freshCredentials()));
    const after = fake.seen.token.filter((t) => t.get('grant_type') === 'refresh_token');
    expect(after.length - before).toBe(1);
    expect(after.at(-1)!.get('scope')).toBeNull(); // documented: omit scope on refresh
    expect(new Set(results.map((c) => c.accessToken)).size).toBe(1);
    expect(results[0].accessToken).toBe(fake.issued.access.at(-1));
  });

  it('a temporary refresh failure keeps the sign-in', async () => {
    expireAccessToken();
    fake.modes.refresh = 'server_error';
    await expect(m.chatgpt.freshCredentials()).rejects.toMatchObject({ kind: 'temporary' });
    expect(fs.existsSync(credsFile())).toBe(true);
  });

  it('usage limit: shows "Limit reached", stops sending, survives a restart, and never falls back to the paid key', async () => {
    fake.modes.refresh = 'ok';
    await m.chatgpt.freshCredentials().catch(() => undefined);
    fake.modes.responses = 'limit';
    const p = new m.chatgpt.ChatGPTPlanProvider();
    await expect(p.streamMessage(req({ modelId: 'gpt-5.5-mini' }), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect((await m.chatgpt.chatgptStatus()).state).toBe('limit');

    const count = fake.seen.responses.length;
    fake.modes.responses = 'ok';
    await expect(p.streamMessage(req({ modelId: 'gpt-5.5-mini' }), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect(fake.seen.responses).toHaveLength(count); // refused locally, nothing sent

    await restart();
    expect((await m.chatgpt.chatgptStatus()).state).toBe('limit');
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect(fake.seen.responses).toHaveLength(count);

    await m.index.runConnectionAction('chatgpt', 'check');
    expect((await m.chatgpt.chatgptStatus()).state).toBe('connected');
    neverSawPaidKey();
  });

  it('only response.completed confirms an answer: incomplete keeps partial text, never suggests max_output_tokens', async () => {
    fake.modes.responses = 'incomplete';
    let streamed = '';
    const err = await new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), (d) => (streamed += d)).catch((e) => e);
    expect(streamed).toBe('Hello '); // partial text reached the caller (execute keeps it on the message)
    expect(err).toMatchObject({ code: 'incomplete' });
    expect(err.message).toMatch(/ended this answer early.*length limit.*kept above, marked incomplete/);
    expect(err.message).not.toMatch(/max output|max_output|output tokens|Settings/i);
    expect((await m.chatgpt.chatgptStatus()).state).toBe('connected'); // not a sign-in or limit problem
  });

  it('a stream that ends without response.completed is an interrupted answer, not a success', async () => {
    fake.modes.responses = 'cut';
    let streamed = '';
    const err = await new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), (d) => (streamed += d)).catch((e) => e);
    expect(streamed).toBe('Hello ');
    expect(err).toMatchObject({ code: 'interrupted' });
    expect(err.message).toMatch(/before OpenAI confirmed the answer was complete/);
  });

  it('a refusal counts as an answer only once response.completed arrives', async () => {
    fake.modes.responses = 'refusal_no_completed';
    const err = await new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined).catch((e) => e);
    expect(err).toMatchObject({ code: 'interrupted' });
    fake.modes.responses = 'refusal_completed';
    const r = await new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined);
    expect(r).toMatchObject({ text: "I can't help with that.", finishReason: 'refusal' });
  });

  it('an incomplete plan answer is saved with its partial text and not as a finished answer', async () => {
    fake.modes.responses = 'incomplete';
    const { openDatabase } = await import('../src/lib/db');
    const { createConversation, getMessages } = await import('../src/lib/db/repo');
    const { runTurn } = await import('../src/lib/orchestration/execute');
    const { planMessageTurn } = await import('../src/lib/orchestration/plan');
    const { settings } = await import('./helpers');
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const s = settings({ chairmanId: 'openai' });
    const provider = new m.chatgpt.ChatGPTPlanProvider();
    await runTurn({ db, settings: s, emit: () => undefined, persistIntervalMs: 0, resolveProvider: () => provider }, convo.id, planMessageTurn({ text: '@OpenAI hi', messages: [], settings: s }));
    const msg = getMessages(db, convo.id).find((x) => x.participantId === 'openai')!;
    expect(msg.status).toBe('error');
    expect(msg.content).toBe('Hello ');
    expect(msg.error).toMatch(/ended this answer early/);
  });

  it('a limit reported mid-stream (response.failed) is also recorded', async () => {
    fake.modes.responses = 'failed_event';
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'limit' });
    expect((await m.chatgpt.chatgptStatus()).state).toBe('limit');
    await m.index.runConnectionAction('chatgpt', 'check');
  });

  it('expired session (refresh rejected): tokens are removed and status is "Sign-in required"', async () => {
    expireAccessToken();
    fake.modes.refresh = 'invalid_grant';
    const count = fake.seen.responses.length;
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
    expect(fake.seen.responses).toHaveLength(count);
    expect(fs.existsSync(credsFile())).toBe(false);
    expect((await m.chatgpt.chatgptStatus()).state).toBe('signin');
  });

  it('a disconnected account (subscription_sharing_invalid_user) asks for sign-in again', async () => {
    await signIn();
    fake.modes.responses = 'invalid_user';
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
    expect((await m.chatgpt.chatgptStatus()).state).toBe('signin');
  });

  it('a plan that is not eligible becomes "Unavailable" and stays so (no repeated requests) until signing in again', async () => {
    await signIn();
    fake.modes.responses = 'not_eligible';
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(await m.chatgpt.chatgptStatus()).toMatchObject({ state: 'unavailable', signedIn: true }); // so "Sign out" is offered
    const count = fake.seen.responses.length;
    await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(fake.seen.responses).toHaveLength(count);
    await signIn();
    expect((await m.chatgpt.chatgptStatus()).state).toBe('connected');
  });

  it('sign-out revokes the refresh token, confirms it, and deletes local tokens', async () => {
    const creds = JSON.parse(fs.readFileSync(credsFile(), 'utf8'));
    const before = fake.seen.revoked.length;
    const r = await m.index.runConnectionAction('chatgpt', 'signout');
    expect(r).toMatchObject({ level: 'info' });
    expect(r.message).toMatch(/OpenAI confirmed/);
    expect(fake.seen.revoked.length - before).toBe(1);
    const sent = fake.seen.revoked.at(-1)!;
    expect(sent.get('token')).toBe(creds.refreshToken);
    expect(sent.get('token_type_hint')).toBe('refresh_token');
    expect(sent.get('client_id')).toBe(creds.clientId);
    expect(fs.existsSync(credsFile())).toBe(false);
    // The client id and host id are kept for a later sign-in.
    expect(fs.existsSync(path.join(DATA_DIR, 'connections', 'chatgpt-client.json'))).toBe(true);
    expect(fs.existsSync(path.join(DATA_DIR, 'connections', 'chatgpt-host.json'))).toBe(true);
    expect((await m.chatgpt.chatgptStatus()).state).toBe('signin');
  });

  describe('sign-out when OpenAI does not confirm revocation', () => {
    beforeEach(() => {
      m.chatgpt.revocationRetry.delaysMs = [10, 20, 40];
      fake.modes.revoke = { failTimes: 0, status: 500, delayMs: 0 };
    });
    afterAll(() => {
      fake.modes.revoke = { failTimes: 0, status: 500, delayMs: 0 };
    });

    it('HTTP 500 every time: retries with bounded backoff, still clears local tokens, and warns clearly', async () => {
      await signIn();
      fake.modes.revoke = { failTimes: 99, status: 500, delayMs: 0 };
      const before = fake.seen.revoked.length;
      const r = await m.index.runConnectionAction('chatgpt', 'signout');
      expect(fake.seen.revoked.length - before).toBe(4); // 1 try + 3 retries, then stop
      expect(r.level).toBe('warning');
      expect(r.message).toMatch(/did not confirm.*HTTP 500.*Settings → Security and login/);
      expect(r.message).not.toMatch(/^Signed out\. OpenAI confirmed/);
      expect(fs.existsSync(credsFile())).toBe(false);
      const s = await m.chatgpt.chatgptStatus();
      expect(s.state).toBe('signin');
      expect(s.conflicts.join(' ')).toMatch(/did not confirm that Round Table's access was removed/);
      // Nothing can be sent with the old sign-in.
      const count = fake.seen.responses.length;
      await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ kind: 'signin' });
      expect(fake.seen.responses).toHaveLength(count);
      // A later successful sign-in clears the warning.
      await signIn();
      expect((await m.chatgpt.chatgptStatus()).conflicts.join(' ')).not.toMatch(/did not confirm/);
    });

    it('a transient failure followed by success is confirmed', async () => {
      fake.modes.revoke = { failTimes: 2, status: 503, delayMs: 0 };
      const before = fake.seen.revoked.length;
      const r = await m.index.runConnectionAction('chatgpt', 'signout');
      expect(fake.seen.revoked.length - before).toBe(3);
      expect(r).toMatchObject({ level: 'info' });
      expect(r.message).toMatch(/OpenAI confirmed/);
      expect((await m.chatgpt.chatgptStatus()).conflicts.join(' ')).not.toMatch(/did not confirm/);
    });

    it('a dropped connection is retried; a 4xx is final (no retry) — both are reported as unconfirmed', async () => {
      await signIn();
      fake.modes.revoke = { failTimes: 99, status: 'drop', delayMs: 0 };
      let before = fake.seen.revoked.length;
      let r = await m.index.runConnectionAction('chatgpt', 'signout');
      expect(fake.seen.revoked.length - before).toBe(4);
      expect(r.message).toMatch(/network request to OpenAI failed/);
      expect(fs.existsSync(credsFile())).toBe(false);

      fake.modes.revoke = { failTimes: 0, status: 500, delayMs: 0 };
      await signIn();
      fake.modes.revoke = { failTimes: 99, status: 400, delayMs: 0 };
      before = fake.seen.revoked.length;
      r = await m.index.runConnectionAction('chatgpt', 'signout');
      expect(fake.seen.revoked.length - before).toBe(1);
      expect(r).toMatchObject({ level: 'warning' });
      expect(r.message).toMatch(/HTTP 400/);
      expect(fs.existsSync(credsFile())).toBe(false);
    });

    it('signing out stops an answer that is streaming and refuses new requests until it is done', async () => {
      fake.modes.revoke = { failTimes: 0, status: 500, delayMs: 0 };
      await signIn();
      fake.modes.responses = 'slow';
      let streamed = '';
      let resolveFirst!: () => void;
      const first = new Promise<void>((r) => (resolveFirst = r));
      const answering = new m.chatgpt.ChatGPTPlanProvider()
        .streamMessage(req(), (d) => {
          streamed += d;
          resolveFirst();
        })
        .catch((e) => e);
      await first; // the answer has started streaming
      fake.modes.revoke = { failTimes: 0, status: 500, delayMs: 300 }; // a slow revocation
      const signingOut = m.index.runConnectionAction('chatgpt', 'signout');
      const stopped = await answering;
      expect(stopped).toMatchObject({ kind: 'signin', code: 'signed_out' });
      expect(streamed).toBe('Hello ');
      // While the revocation is still in progress, a new request is refused without being sent.
      const count = fake.seen.responses.length;
      await expect(new m.chatgpt.ChatGPTPlanProvider().streamMessage(req(), () => undefined)).rejects.toMatchObject({ code: 'signing_out' });
      expect(fake.seen.responses).toHaveLength(count);
      const r = await signingOut;
      expect(r.message).toMatch(/OpenAI confirmed/);
      fake.modes.responses = 'ok';
    });
  });

  it('declining consent leaves Round Table signed out with a plain explanation', async () => {
    const page = await signIn({ deny: true });
    expect(page.text).toContain('Not connected');
    const s = await m.chatgpt.chatgptStatus();
    expect(s.state).toBe('signin');
    expect(s.detail).toMatch(/chose not to allow/);
  });

  it('signing in without granting plan usage is not "Connected", and those tokens are not kept', async () => {
    fake.modes.token = 'no_plan_scope';
    const revokedBefore = fake.seen.revoked.length;
    const page = await signIn();
    expect(page.text).toContain('Not connected');
    const s = await m.chatgpt.chatgptStatus();
    expect(s.state).toBe('signin');
    expect(s.detail).toMatch(/did not allow Round Table to use your ChatGPT plan/);
    expect(fs.existsSync(credsFile())).toBe(false);
    expect(fake.seen.revoked.length).toBe(revokedBefore + 1);
  });

  it('signing out while a token refresh is in flight does not bring the tokens back', async () => {
    await signIn();
    expireAccessToken();
    fake.modes.refreshDelayMs = 300;
    const pending = m.chatgpt.freshCredentials().catch((e) => e);
    await new Promise((r) => setTimeout(r, 50));
    await m.index.runConnectionAction('chatgpt', 'signout');
    const err = await pending;
    fake.modes.refreshDelayMs = 0;
    expect(err).toMatchObject({ kind: 'signin' });
    expect(fs.existsSync(credsFile())).toBe(false);
    // The refresh token issued during the race was revoked too.
    expect(fake.seen.revoked.map((r) => r.get('token'))).toContain(fake.issued.refresh.at(-1));
    expect((await m.chatgpt.chatgptStatus()).state).toBe('signin');
  });

  it('the callback page shows provider text safely (no HTML injection)', async () => {
    const r = await m.index.runConnectionAction('chatgpt', 'signin');
    const u = new URL(r.url!);
    const res = await fetch(`${u.searchParams.get('redirect_uri')}?state=${encodeURIComponent(u.searchParams.get('state')!)}&error=${encodeURIComponent('<img src=x onerror=alert(1)>')}`);
    const html = await res.text();
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('rejects an ID token with a bad signature or the wrong nonce (nothing is saved)', async () => {
    for (const mode of ['bad_signature', 'wrong_nonce'] as const) {
      fake.modes.token = mode;
      const page = await signIn();
      expect(page.status).toBe(400);
      expect(fs.existsSync(credsFile())).toBe(false);
    }
  });

  it('ignores a callback whose state does not match', async () => {
    const r = await m.index.runConnectionAction('chatgpt', 'signin');
    const redirect = new URL(r.url!).searchParams.get('redirect_uri')!;
    const tokenCalls = fake.seen.token.length;
    const res = await fetch(`${redirect}?code=code-1&state=forged`);
    expect(res.status).toBe(400);
    expect(fake.seen.token).toHaveLength(tokenCalls);
    expect(fs.existsSync(credsFile())).toBe(false);
  });
});
