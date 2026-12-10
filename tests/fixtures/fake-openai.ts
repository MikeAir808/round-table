/**
 * SIMULATED OpenAI sign-in + API server for tests only. Implements just enough
 * of the documented "Sign in with ChatGPT" plan-usage flow to exercise Round
 * Table end to end on 127.0.0.1: OIDC discovery, JWKS, the authorize redirect
 * (with dynamic client registration), the token endpoint (code + refresh),
 * revocation, GET /v1/models and streaming POST /v1/responses.
 *
 * Nothing here talks to OpenAI. Passing these tests shows Round Table follows
 * the documented protocol against a stand-in — not that a real ChatGPT
 * account works.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import http from 'node:http';

export type ResponsesMode =
  | 'ok'
  | 'limit'
  | 'not_eligible'
  | 'invalid_user'
  | 'unauthorized'
  | 'failed_event'
  | 'server_error'
  /** response.incomplete (max_output_tokens) after some text, then the stream ends. */
  | 'incomplete'
  /** Some text, then the stream ends with no terminal event. */
  | 'cut'
  /** A complete refusal (refusal.done) but no response.completed. */
  | 'refusal_no_completed'
  /** A refusal followed by response.completed — a legitimate, finished answer. */
  | 'refusal_completed'
  /** Some text, then a long pause (until the client goes away) before completing. */
  | 'slow';
export type RefreshMode = 'ok' | 'invalid_grant' | 'server_error' | 'invalid_client';
export type TokenMode = 'ok' | 'no_plan_scope' | 'bad_signature' | 'wrong_nonce';

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface FakeOpenAI {
  base: string;
  close(): Promise<void>;
  /** Mutable behaviour switches. */
  modes: {
    responses: ResponsesMode;
    refresh: RefreshMode;
    token: TokenMode;
    expiresIn: number;
    refreshDelayMs: number;
    /** The next `failTimes` revocation calls fail with `status` (or a dropped connection); later ones succeed. */
    revoke: { failTimes: number; status: number | 'drop'; delayMs: number };
  };
  /** What the fake saw. */
  seen: {
    authorize: URLSearchParams[];
    token: URLSearchParams[];
    revoked: URLSearchParams[];
    responses: { auth: string | undefined; body: Record<string, any> }[];
    models: number;
  };
  issuedClientId: string;
  /** Tokens most recently issued (so tests can check they never leak). */
  issued: { access: string[]; refresh: string[]; id: string[] };
}

export async function startFakeOpenAI(): Promise<FakeOpenAI> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { privateKey: otherKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'test-key-1';
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid, alg: 'RS256', use: 'sig' };

  const state: FakeOpenAI = {
    base: '',
    close: async () => undefined,
    modes: { responses: 'ok', refresh: 'ok', token: 'ok', expiresIn: 3600, refreshDelayMs: 0, revoke: { failTimes: 0, status: 500, delayMs: 0 } },
    seen: { authorize: [], token: [], revoked: [], responses: [], models: 0 },
    issuedClientId: 'app_issued_12345',
    issued: { access: [], refresh: [], id: [] },
  };
  // code -> { challenge, nonce, clientId, redirectUri }
  const codes = new Map<string, { challenge: string; nonce: string; clientId: string; redirectUri: string }>();
  const validAccess = new Set<string>();
  let counter = 0;

  const idToken = (claims: Record<string, unknown>, key: KeyObject = privateKey) => {
    const header = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
    const payload = b64url(JSON.stringify(claims));
    const sig = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), key);
    return `${header}.${payload}.${b64url(sig)}`;
  };

  const issueTokens = (clientId: string, nonce: string | null) => {
    counter++;
    const access = `fake-access-${counter}-${'a'.repeat(24)}`;
    const refresh = `fake-refresh-${counter}-${'r'.repeat(24)}`;
    validAccess.add(access);
    const now = Math.floor(Date.now() / 1000);
    const id = idToken(
      {
        iss: state.base,
        aud: clientId,
        sub: 'user-abc',
        email: 'member@example.com',
        exp: now + 3600,
        iat: now,
        ...(nonce !== null ? { nonce: state.modes.token === 'wrong_nonce' ? 'not-the-nonce' : nonce } : {}),
      },
      state.modes.token === 'bad_signature' ? otherKey : privateKey,
    );
    state.issued.access.push(access);
    state.issued.refresh.push(refresh);
    state.issued.id.push(id);
    const scope = state.modes.token === 'no_plan_scope' ? 'openid profile email offline_access' : 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
    return { access_token: access, refresh_token: refresh, id_token: id, token_type: 'Bearer', expires_in: state.modes.expiresIn, scope };
  };

  const readBody = (req: http.IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = '';
      req.on('data', (d) => (s += d));
      req.on('end', () => resolve(s));
    });

  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', state.base);
    const p = url.pathname;
    if (p === '/.well-known/openid-configuration') {
      return json(res, 200, {
        issuer: state.base,
        authorization_endpoint: `${state.base}/api/accounts/authorize`,
        token_endpoint: `${state.base}/api/accounts/oauth/token`,
        jwks_uri: `${state.base}/.well-known/jwks.json`,
        revocation_endpoint: `${state.base}/oauth/revoke`,
      });
    }
    if (p === '/.well-known/jwks.json') return json(res, 200, { keys: [jwk] });
    if (p === '/api/accounts/authorize') {
      const q = url.searchParams;
      state.seen.authorize.push(q);
      const clientId = q.get('client_id') === 'dynamic_agent_client' ? state.issuedClientId : q.get('client_id')!;
      const code = `code-${codes.size + 1}`;
      codes.set(code, { challenge: q.get('code_challenge')!, nonce: q.get('nonce')!, clientId, redirectUri: q.get('redirect_uri')! });
      const back = new URL(q.get('redirect_uri')!);
      if (url.searchParams.get('deny') === '1') back.searchParams.set('error', 'access_denied');
      else back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state')!);
      if (q.get('client_id') === 'dynamic_agent_client') back.searchParams.set('client_id', clientId);
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (p === '/api/accounts/oauth/token' && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      state.seen.token.push(form);
      if (form.get('grant_type') === 'authorization_code') {
        const entry = codes.get(form.get('code') ?? '');
        if (!entry) return json(res, 400, { error: 'invalid_grant' });
        const expected = b64url(createHash('sha256').update(form.get('code_verifier') ?? '').digest());
        if (expected !== entry.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE mismatch' });
        if (form.get('client_id') !== entry.clientId || form.get('redirect_uri') !== entry.redirectUri) return json(res, 400, { error: 'invalid_client' });
        codes.delete(form.get('code')!);
        return json(res, 200, issueTokens(entry.clientId, entry.nonce));
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (state.modes.refreshDelayMs) await new Promise((r) => setTimeout(r, state.modes.refreshDelayMs));
        if (state.modes.refresh === 'invalid_grant') return json(res, 400, { error: 'invalid_grant' });
        if (state.modes.refresh === 'invalid_client') return json(res, 401, { error: 'invalid_client' });
        if (state.modes.refresh === 'server_error') return json(res, 500, { error: 'server_error' });
        if (!state.issued.refresh.includes(form.get('refresh_token') ?? '')) return json(res, 400, { error: 'invalid_grant' });
        return json(res, 200, issueTokens(form.get('client_id')!, null));
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }
    if (p === '/oauth/revoke' && req.method === 'POST') {
      state.seen.revoked.push(new URLSearchParams(await readBody(req)));
      const r = state.modes.revoke;
      if (r.delayMs) await new Promise((done) => setTimeout(done, r.delayMs));
      if (r.failTimes > 0) {
        r.failTimes--;
        if (r.status === 'drop') return req.socket.destroy();
        return json(res, r.status, { error: 'server_error' });
      }
      res.writeHead(200);
      return res.end(); // documented success: an empty HTTP 200
    }
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (p === '/v1/models') {
      state.seen.models++;
      if (!validAccess.has(bearer)) return json(res, 401, { error: { message: 'invalid token', code: 'invalid_api_key' } });
      return json(res, 200, {
        models: [
          { slug: 'gpt-5.5-sol', display_name: 'GPT-5.5 Sol', visibility: 'list' },
          { slug: 'gpt-5.5-mini', display_name: 'GPT-5.5 mini', visibility: 'list' },
          { slug: 'internal-preview', display_name: 'Hidden', visibility: 'hide' },
        ],
      });
    }
    if (p === '/v1/responses' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      state.seen.responses.push({ auth: req.headers.authorization, body });
      const mode = state.modes.responses;
      if (mode === 'unauthorized' || !validAccess.has(bearer)) return json(res, 401, { error: { message: 'token expired', code: 'token_expired' } });
      if (mode === 'limit') return json(res, 429, { error: { message: 'Usage limit reached for this app.', code: 'subscription_sharing_usage_limit_exceeded' } });
      if (mode === 'not_eligible') return json(res, 403, { error: { message: 'Plan not eligible.', code: 'subscription_sharing_user_not_eligible' } });
      if (mode === 'invalid_user') return json(res, 401, { error: { message: 'Disconnected.', code: 'subscription_sharing_invalid_user' } });
      if (mode === 'server_error') return json(res, 500, { error: { message: 'boom' } });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (data: Record<string, unknown>) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
      ev({ type: 'response.created', response: { id: 'resp_1', model: body.model } });
      if (mode === 'refusal_no_completed' || mode === 'refusal_completed') {
        ev({ type: 'response.refusal.delta', delta: "I can't help with that." });
        ev({ type: 'response.refusal.done', refusal: "I can't help with that." });
        if (mode === 'refusal_completed') ev({ type: 'response.completed', response: { id: 'resp_1', model: body.model, usage: { input_tokens: 20, output_tokens: 5 } } });
        return res.end();
      }
      ev({ type: 'response.output_text.delta', delta: 'Hello ' });
      if (mode === 'incomplete') {
        ev({ type: 'response.incomplete', response: { id: 'resp_1', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 20, output_tokens: 3 } } });
        return res.end();
      }
      if (mode === 'cut') return res.end();
      if (mode === 'slow') {
        const timer = setTimeout(() => {
          ev({ type: 'response.completed', response: { id: 'resp_1', model: body.model, usage: { input_tokens: 20, output_tokens: 6 } } });
          res.end();
        }, 5000);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      if (mode === 'failed_event') {
        ev({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit hit mid-stream' } } });
        return res.end();
      }
      ev({ type: 'response.output_text.delta', delta: 'from ChatGPT.' });
      ev({ type: 'response.completed', response: { id: 'resp_1', model: body.model, usage: { input_tokens: 20, output_tokens: 6 } } });
      return res.end();
    }
    json(res, 404, { error: 'not found' });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  state.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  state.close = () => new Promise<void>((r) => server.close(() => r()));
  return state;
}

/**
 * Plays the user's part in the browser: open the authorize URL Round Table
 * produced, follow the redirect to Round Table's loopback callback, and return
 * the callback page's status and text.
 */
export async function completeBrowserSignIn(authorizeUrl: string, opts: { deny?: boolean } = {}): Promise<{ status: number; text: string }> {
  const u = new URL(authorizeUrl);
  if (opts.deny) u.searchParams.set('deny', '1');
  const r1 = await fetch(u, { redirect: 'manual' });
  const location = r1.headers.get('location');
  if (!location) throw new Error(`authorize did not redirect (${r1.status})`);
  const r2 = await fetch(location);
  return { status: r2.status, text: await r2.text() };
}
