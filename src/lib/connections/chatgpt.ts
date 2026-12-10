/**
 * ChatGPT plan connection — OpenAI's documented "Sign in with ChatGPT" plan
 * usage for open-source and locally hosted apps
 * (https://developers.openai.com/siwc/token-sharing-open-source).
 *
 * Flow, as documented:
 *   1. A stable, opaque host id (`urn:uuid:…`) is created once for this Mac.
 *   2. Sign-in opens OpenAI's own page in the browser with PKCE, fresh state
 *      and nonce, and a loopback callback on http://127.0.0.1:<port>/callback.
 *      First sign-in registers with client_id=dynamic_agent_client; later
 *      sign-ins reuse the issued client id.
 *   3. The code is exchanged at OpenAI's token endpoint (no client secret).
 *      The ID token is verified (signature via OpenAI's JWKS, issuer,
 *      audience, expiry, nonce) and the granted scopes must include
 *      `chatgpt.tokens.use.direct` (permission to use the plan).
 *   4. Requests go to the public Responses API with the OAuth access token,
 *      `store: false`, `stream: true`, `instructions` for the system prompt
 *      (system messages are rejected), and none of the unsupported fields
 *      (max_output_tokens, temperature, …).
 *   5. Access tokens last an hour and are refreshed (serialised, latest token
 *      kept); refresh failures clear the tokens and ask for sign-in again.
 *
 * Tokens are stored in data/credentials/chatgpt.json (0600, folder 0700),
 * never sent to the browser, logged, or included in exports. Round Table never
 * reads credentials from Codex or any other app.
 */
import { createHash, createPublicKey, randomBytes, randomUUID, verify as cryptoVerify } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { dataDir, keyStatus, registerSecretSource } from '../providers/keys';
import { ResponsesApiProvider } from '../providers/responses';
import { ProviderError, type GenerateRequest, type GenerateResult } from '../providers/types';
import type { ConnectionStatus, SignInProgress } from '../types';
import { activeLimit, getConnState, invalidateStatus, recordProviderError, recordSuccess, setConnState } from './state';
import { connectionsDir, readJson, removeFile, writePrivateJson } from './storage';

export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
export const RESOURCE = 'https://api.openai.com/v1';
const APP_NAME = 'Round Table';
const SIGNIN_TIMEOUT_MS = 10 * 60 * 1000;
const MODELS_TTL_MS = 10 * 60 * 1000;
/** Sign-in, refresh, model-list and revocation calls must never hang a turn. */
const AUX_TIMEOUT_MS = 15_000;
const aux = () => AbortSignal.timeout(AUX_TIMEOUT_MS);

/** OpenAI endpoints. The overrides exist only so the test suite can run against a local fake. */
export const authBase = () => (process.env.ROUND_TABLE_CHATGPT_AUTH_BASE || 'https://auth.openai.com').replace(/\/$/, '');
export const apiBase = () => (process.env.ROUND_TABLE_CHATGPT_API_BASE || 'https://api.openai.com/v1').replace(/\/$/, '');

export interface ChatGPTCredentials {
  clientId: string;
  sub: string;
  email: string | null;
  name: string | null;
  accessToken: string;
  refreshToken: string;
  idToken: string;
  scope: string[];
  /** ms since epoch */
  expiresAt: number;
  earliestRefreshAt: number | null;
  savedAt: string;
}

// Reading must not create folders; writePrivateJson creates data/credentials (0700) when tokens are saved.
const credsFile = () => path.join(dataDir(), 'credentials', 'chatgpt.json');
const clientFile = () => path.join(connectionsDir(), 'chatgpt-client.json');
const hostFile = () => path.join(connectionsDir(), 'chatgpt-host.json');

export function readCredentials(): ChatGPTCredentials | null {
  const c = readJson<ChatGPTCredentials>(credsFile());
  return c && c.accessToken && c.refreshToken && c.clientId ? c : null;
}

function saveCredentials(c: ChatGPTCredentials): void {
  writePrivateJson(credsFile(), c);
  writePrivateJson(clientFile(), { clientId: c.clientId });
}

function clearTokens(): void {
  removeFile(credsFile());
  invalidateStatus('chatgpt');
}

/** All OAuth secrets currently held, for scrubbing from any text before it is logged or saved. */
export function chatgptSecrets(): string[] {
  const c = readJson<ChatGPTCredentials>(credsFile());
  return c ? [c.accessToken, c.refreshToken, c.idToken].filter((v): v is string => typeof v === 'string' && v.length > 8) : [];
}

registerSecretSource(chatgptSecrets);

/** The stable host id for this installation (created before the first sign-in, then reused). */
export function hostId(): string {
  const saved = readJson<{ hostId?: string }>(hostFile());
  if (saved?.hostId?.startsWith('urn:uuid:')) return saved.hostId;
  const id = `urn:uuid:${randomUUID()}`;
  writePrivateJson(hostFile(), { hostId: id });
  return id;
}

function savedClientId(): string | null {
  return readJson<{ clientId?: string }>(clientFile())?.clientId ?? null;
}

// ---------------------------------------------------------------------------
// OIDC discovery and ID token verification
// ---------------------------------------------------------------------------

interface Discovery {
  issuer?: string;
  jwks_uri: string;
  token_endpoint?: string;
  revocation_endpoint?: string;
}

const g = globalThis as unknown as {
  __rtChatgptDiscovery?: { at: number; base: string; value: Discovery };
  __rtChatgptJwks?: { at: number; uri: string; keys: Record<string, any>[] };
  __rtChatgptSignIn?: PendingSignIn | null;
  __rtChatgptLastSignIn?: { ok: boolean; message: string; at: string; phase?: 'connected' | 'failed' | 'cancelled' | 'timed_out'; attemptId?: string } | null;
  __rtChatgptRefresh?: Promise<ChatGPTCredentials> | null;
  __rtChatgptModels?: { at: number; clientId: string; models: { id: string; label: string }[] };
  /** Bumped on every sign-in start and sign-out: a refresh or callback from an older generation must not save tokens. */
  __rtChatgptGen?: number;
  /** A sign-out in progress: no new requests may start, and repeated clicks share it. */
  __rtChatgptSigningOut?: Promise<SignOutResult> | null;
  /** In-flight plan requests, so signing out can stop them. */
  __rtChatgptInflight?: Set<AbortController>;
};

const inflight = (g.__rtChatgptInflight ??= new Set());
const signingOut = () => !!g.__rtChatgptSigningOut;
const signingOutError = () =>
  new ProviderError('Round Table is signing out of ChatGPT. No request was sent.', 401, false, { kind: 'signin', code: 'signing_out' });

const generation = () => g.__rtChatgptGen ?? 0;
const bumpGeneration = () => (g.__rtChatgptGen = generation() + 1);

/**
 * Revocation retry schedule after a network failure or HTTP 5xx (OpenAI:
 * "retry with backoff while the refresh token is still available").
 * Bounded: at most 1 + delaysMs.length attempts. Exported so tests can shorten it.
 */
export const revocationRetry = { delaysMs: [500, 1500, 3000], attemptTimeoutMs: 5000 };

export type RevocationOutcome = { confirmed: true; attempts: number } | { confirmed: false; attempts: number; reason: string };

/**
 * Ask OpenAI to end the renewable session. Per OpenAI's docs, an HTTP 200 is
 * the only success (including for an already-invalid token). Network
 * failures and 5xx are retried with backoff; any other status is final.
 */
export async function revokeRefreshToken(token: string, clientId: string): Promise<RevocationOutcome> {
  let reason = 'OpenAI could not be reached';
  const maxAttempts = revocationRetry.delaysMs.length + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, revocationRetry.delaysMs[attempt - 2]));
    let endpoint: string | undefined;
    try {
      endpoint = (await discovery()).revocation_endpoint;
    } catch {
      reason = "OpenAI's sign-in service could not be reached";
      continue; // transient: retry
    }
    if (!endpoint) return { confirmed: false, attempts: attempt, reason: 'OpenAI did not provide a revocation address' };
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, token_type_hint: 'refresh_token', client_id: clientId }).toString(),
        signal: AbortSignal.timeout(revocationRetry.attemptTimeoutMs),
      });
      await res.arrayBuffer().catch(() => undefined);
      if (res.status === 200) return { confirmed: true, attempts: attempt };
      reason = `OpenAI answered with HTTP ${res.status}`;
      if (res.status < 500) return { confirmed: false, attempts: attempt, reason }; // not transient: don't retry
    } catch {
      reason = 'the network request to OpenAI failed';
    }
  }
  return { confirmed: false, attempts: maxAttempts, reason: `${reason}, after ${maxAttempts} tries` };
}

/** Revoke a refresh token Round Table is not going to keep (the outcome only matters for sign-out). */
async function discardRefreshToken(token: string | undefined, clientId: string): Promise<void> {
  if (token) await revokeRefreshToken(token, clientId).catch(() => undefined);
}

async function discovery(): Promise<Discovery> {
  const base = authBase();
  if (g.__rtChatgptDiscovery && g.__rtChatgptDiscovery.base === base && Date.now() - g.__rtChatgptDiscovery.at < 3600_000) return g.__rtChatgptDiscovery.value;
  const res = await fetch(`${base}/.well-known/openid-configuration`, { signal: aux() });
  if (!res.ok) throw new ProviderError(`OpenAI sign-in configuration could not be loaded (${res.status}).`, res.status, true, { kind: 'temporary' });
  const value = (await res.json()) as Discovery;
  g.__rtChatgptDiscovery = { at: Date.now(), base, value };
  return value;
}

async function jwks(uri: string, forceReload = false): Promise<Record<string, any>[]> {
  if (!forceReload && g.__rtChatgptJwks && g.__rtChatgptJwks.uri === uri && Date.now() - g.__rtChatgptJwks.at < 3600_000) return g.__rtChatgptJwks.keys;
  const res = await fetch(uri, { signal: aux() });
  if (!res.ok) throw new Error(`OpenAI signing keys could not be loaded (${res.status}).`);
  const keys = ((await res.json()) as { keys?: Record<string, any>[] }).keys ?? [];
  g.__rtChatgptJwks = { at: Date.now(), uri, keys };
  return keys;
}

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export interface IdTokenClaims {
  sub: string;
  email?: string;
  name?: string;
  [k: string]: unknown;
}

/** Verify an OpenAI ID token as the docs require: signature, issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, clientId: string, nonce: string | null): Promise<IdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('The ID token is malformed.');
  const header = JSON.parse(fromB64url(parts[0]).toString('utf8')) as { alg?: string; kid?: string };
  const claims = JSON.parse(fromB64url(parts[1]).toString('utf8')) as IdTokenClaims & { iss?: string; aud?: string | string[]; exp?: number; nonce?: string };
  const disc = await discovery();
  let keys = await jwks(disc.jwks_uri);
  let jwk = keys.find((k) => k.kid === header.kid) ?? (keys.length === 1 ? keys[0] : undefined);
  if (!jwk) {
    keys = await jwks(disc.jwks_uri, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('The ID token was signed with an unknown key.');
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = fromB64url(parts[2]);
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  let ok = false;
  if (header.alg === 'RS256') ok = cryptoVerify('RSA-SHA256', data, key, sig);
  else if (header.alg === 'ES256') ok = cryptoVerify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig);
  else throw new Error(`Unsupported ID token algorithm ${header.alg}.`);
  if (!ok) throw new Error('The ID token signature is invalid.');
  if (claims.iss !== authBase()) throw new Error('The ID token issuer is not OpenAI.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId)) throw new Error('The ID token was issued for a different app.');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now() - 60_000) throw new Error('The ID token has expired.');
  if (nonce !== null && claims.nonce !== nonce) throw new Error('The ID token nonce does not match this sign-in.');
  if (!claims.sub) throw new Error('The ID token has no account identifier.');
  return claims;
}

// ---------------------------------------------------------------------------
// Sign-in (authorization code + PKCE, loopback callback)
// ---------------------------------------------------------------------------

interface PendingSignIn {
  server: http.Server;
  gen: number;
  attemptId: string;
  startedAt: number;
  /** Set as soon as a callback with the right state arrives, so it can be used only once. */
  consumed: boolean;
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  url: string;
  timer: NodeJS.Timeout;
}

/** Close a sign-in's loopback server. Only clears the global slot if it still belongs to that sign-in. */
function closePending(p: PendingSignIn | null | undefined = g.__rtChatgptSignIn) {
  if (!p) return;
  clearTimeout(p.timer);
  p.server.close();
  if (g.__rtChatgptSignIn === p) g.__rtChatgptSignIn = null;
  invalidateStatus('chatgpt');
}

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(rawTitle: string, rawBody: string): string {
  const title = escapeHtml(rawTitle);
  const body = escapeHtml(rawBody);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:-apple-system,system-ui,sans-serif;background:#0a0b0d;color:#ebe8e2;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="max-width:440px;padding:24px;text-align:center"><h1 style="font-weight:500;font-size:22px">${title}</h1><p style="color:#a5a7ad;line-height:1.5">${body}</p></div></body>`;
}

function parseEpochMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

async function tokenRequest(form: Record<string, string>): Promise<Record<string, any>> {
  const disc = await discovery().catch(() => null);
  const endpoint = disc?.token_endpoint ?? `${authBase()}/api/accounts/oauth/token`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: aux(),
  });
  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON error */
  }
  if (!res.ok) {
    const code = typeof json.error === 'string' ? json.error : (json.error?.code ?? json.code ?? `http_${res.status}`);
    throw Object.assign(new Error(`OpenAI token endpoint refused the request (${code}).`), { code, status: res.status });
  }
  return json;
}

export async function startChatGPTSignIn(): Promise<{ url: string }> {
  // A sign-in started while a sign-out is finishing waits for it, so the sign-out can't delete the new tokens.
  if (g.__rtChatgptSigningOut) await g.__rtChatgptSigningOut.catch(() => undefined);
  closePending();
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const host = hostId();
  const clientId = savedClientId();
  const gen = bumpGeneration();

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  // Documented: loopback on 127.0.0.1, path exactly /callback; only the port may vary.
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  const params = new URLSearchParams({
    client_id: clientId ?? 'dynamic_agent_client',
    ...(clientId ? {} : { agent_name_hint: APP_NAME }),
    ext_agent_host_id: host,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SCOPES,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  const url = `${authBase()}/api/accounts/authorize?${params.toString()}`;

  const pending: PendingSignIn = {
    server,
    gen,
    attemptId: randomUUID(),
    startedAt: Date.now(),
    consumed: false,
    state,
    nonce,
    verifier,
    redirectUri,
    url,
    timer: undefined as unknown as NodeJS.Timeout,
  };
  pending.timer = setTimeout(() => {
    if (g.__rtChatgptSignIn === pending) {
      g.__rtChatgptLastSignIn = {
        ok: false,
        message: "The ChatGPT sign-in wasn't finished within 10 minutes, so Round Table stopped waiting. Nothing was changed.",
        at: new Date().toISOString(),
        phase: 'timed_out',
        attemptId: pending.attemptId,
      };
    }
    closePending(pending);
  }, SIGNIN_TIMEOUT_MS);
  g.__rtChatgptSignIn = pending;
  g.__rtChatgptLastSignIn = null;

  server.on('request', (req, res) => {
    void handleCallback(pending, req, res);
  });
  invalidateStatus('chatgpt');
  return { url };
}

async function handleCallback(pending: PendingSignIn, req: http.IncomingMessage, res: http.ServerResponse) {
  const u = new URL(req.url ?? '/', 'http://127.0.0.1');
  const send = (status: number, title: string, body: string) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page(title, body));
  };
  const current = g.__rtChatgptSignIn === pending && generation() === pending.gen;
  if (!current || pending.consumed || u.pathname !== '/callback') return send(404, 'Not found', 'This sign-in link is no longer active.');
  if (u.searchParams.get('state') !== pending.state) return send(400, 'Sign-in not recognised', 'This response does not match the sign-in Round Table started. Please try again from Round Table.');
  pending.consumed = true; // single use

  /** Still the sign-in the user is waiting for (not cancelled, replaced or signed out meanwhile)? */
  const stillCurrent = () => generation() === pending.gen;
  const finish = (ok: boolean, message: string) => {
    if (stillCurrent()) g.__rtChatgptLastSignIn = { ok, message, at: new Date().toISOString(), phase: ok ? 'connected' : 'failed', attemptId: pending.attemptId };
    closePending(pending);
  };

  const error = u.searchParams.get('error');
  if (error) {
    const msg = error === 'access_denied' ? 'You chose not to allow Round Table to use your ChatGPT plan.' : `OpenAI sign-in ended with "${error}".`;
    send(200, 'Not connected', `${msg} You can close this tab.`);
    return finish(false, msg);
  }
  const code = u.searchParams.get('code');
  const issuedClientId = u.searchParams.get('client_id') ?? savedClientId();
  if (!code || !issuedClientId) {
    send(400, 'Sign-in incomplete', 'OpenAI did not return what Round Table needs. Please try again.');
    return finish(false, 'OpenAI did not return an authorization code.');
  }
  try {
    const tokens = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: issuedClientId,
      code,
      code_verifier: pending.verifier,
      redirect_uri: pending.redirectUri,
      resource: RESOURCE,
    });
    const claims = await verifyIdToken(String(tokens.id_token ?? ''), issuedClientId, pending.nonce);
    const scope = String(tokens.scope ?? u.searchParams.get('scope') ?? '').split(/\s+/).filter(Boolean);
    const creds: ChatGPTCredentials = {
      clientId: issuedClientId,
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      name: typeof claims.name === 'string' ? claims.name : null,
      accessToken: String(tokens.access_token),
      refreshToken: String(tokens.refresh_token),
      idToken: String(tokens.id_token),
      scope,
      expiresAt: Date.now() + Number(tokens.expires_in ?? 3600) * 1000,
      earliestRefreshAt: parseEpochMs(tokens.earliest_refresh_at),
      savedAt: new Date().toISOString(),
    };
    if (!creds.accessToken || !creds.refreshToken || creds.accessToken === 'undefined') throw new Error('OpenAI did not return tokens.');
    if (!stillCurrent()) {
      // Signed out or restarted meanwhile: don't keep these tokens.
      await discardRefreshToken(creds.refreshToken, creds.clientId);
      send(400, 'Sign-in cancelled', 'This sign-in was cancelled in Round Table. You can close this tab.');
      return finish(false, 'Sign-in cancelled.');
    }
    writePrivateJson(clientFile(), { clientId: creds.clientId });
    if (!scope.includes(PLAN_SCOPE)) {
      // Tokens without plan permission are useless here: don't keep them.
      await discardRefreshToken(creds.refreshToken, creds.clientId);
      send(200, 'Not connected', 'You signed in, but did not allow Round Table to use your ChatGPT plan. Sign in again from Round Table and allow it to connect. You can close this tab.');
      return finish(false, 'You signed in, but did not allow Round Table to use your ChatGPT plan. Sign in again and allow it.');
    }
    saveCredentials(creds);
    setConnState('chatgpt', { blocked: undefined, limit: undefined, signOutWarning: undefined });
    send(200, 'Connected to your ChatGPT plan', 'You can close this tab and return to Round Table.');
    return finish(true, 'Connected.');
  } catch (err) {
    const msg = (err as Error).message;
    send(400, 'Sign-in failed', `${msg} Please try again from Round Table.`);
    return finish(false, msg);
  }
}

export function signInInProgress(): { url: string } | null {
  return g.__rtChatgptSignIn ? { url: g.__rtChatgptSignIn.url } : null;
}

/** Live progress of the ChatGPT sign-in for the Connections card (memory only). */
export function chatgptSignInProgress(): SignInProgress | null {
  const p = g.__rtChatgptSignIn;
  if (p) {
    return {
      attemptId: p.attemptId,
      phase: 'waiting',
      url: p.url,
      noLink: false,
      linkProblem: null,
      startedAt: new Date(p.startedAt).toISOString(),
      endsAt: new Date(p.startedAt + SIGNIN_TIMEOUT_MS).toISOString(),
      message: null,
    };
  }
  const last = g.__rtChatgptLastSignIn;
  if (!last?.phase || !last.attemptId || Date.now() - Date.parse(last.at) > SIGNIN_TIMEOUT_MS) return null;
  return {
    attemptId: last.attemptId,
    phase: last.phase,
    url: null,
    noLink: false,
    linkProblem: null,
    startedAt: last.at,
    endsAt: last.at,
    message: last.message,
  };
}

/** Stop waiting for the ChatGPT sign-in started from Round Table. */
export function cancelChatGPTSignIn(): { cancelled: boolean; message: string } {
  const p = g.__rtChatgptSignIn;
  if (!p) return { cancelled: false, message: 'No sign-in was in progress.' };
  bumpGeneration(); // a late callback from this attempt will not save tokens
  g.__rtChatgptLastSignIn = { ok: false, message: 'Sign-in cancelled. Nothing was changed.', at: new Date().toISOString(), phase: 'cancelled', attemptId: p.attemptId };
  closePending(p);
  return { cancelled: true, message: 'Sign-in cancelled. Nothing was changed.' };
}

// ---------------------------------------------------------------------------
// Tokens: refresh, sign out
// ---------------------------------------------------------------------------

const REFRESH_FAILURES = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

/** A usable access token, refreshing it first when it is about to expire. Refreshes are serialised. */
export async function freshCredentials(): Promise<ChatGPTCredentials> {
  if (signingOut()) throw signingOutError();
  const creds = readCredentials();
  if (!creds) throw new ProviderError('Sign in with ChatGPT to use your ChatGPT plan.', 401, false, { kind: 'signin' });
  const now = Date.now();
  const needs = creds.expiresAt - now < 120_000;
  const allowed = !creds.earliestRefreshAt || now >= creds.earliestRefreshAt || creds.expiresAt <= now;
  if (!needs || !allowed) return creds;
  if (!g.__rtChatgptRefresh) {
    g.__rtChatgptRefresh = refresh(creds).finally(() => {
      g.__rtChatgptRefresh = null;
    });
  }
  return g.__rtChatgptRefresh;
}

async function refresh(creds: ChatGPTCredentials): Promise<ChatGPTCredentials> {
  const gen = generation();
  try {
    // Documented: omit `scope` to keep the existing grant.
    const tokens = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      refresh_token: creds.refreshToken,
      resource: RESOURCE,
    });
    const next: ChatGPTCredentials = {
      ...creds,
      accessToken: String(tokens.access_token ?? creds.accessToken),
      refreshToken: String(tokens.refresh_token ?? creds.refreshToken),
      idToken: typeof tokens.id_token === 'string' ? tokens.id_token : creds.idToken,
      scope: typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : creds.scope,
      expiresAt: Date.now() + Number(tokens.expires_in ?? 3600) * 1000,
      earliestRefreshAt: parseEpochMs(tokens.earliest_refresh_at),
      savedAt: new Date().toISOString(),
    };
    if (generation() !== gen || !readCredentials()) {
      // Signed out (or signed in again) while this refresh was in flight: don't bring old tokens back.
      if (next.refreshToken !== creds.refreshToken) await discardRefreshToken(next.refreshToken, next.clientId);
      throw new ProviderError('You signed out of ChatGPT in Round Table. Sign in again to use your plan.', 401, false, { kind: 'signin' });
    }
    saveCredentials(next);
    invalidateStatus('chatgpt');
    return next;
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    const code = (err as { code?: string }).code ?? '';
    if (REFRESH_FAILURES.has(code)) {
      clearTokens();
      throw new ProviderError('Your ChatGPT sign-in has expired. Sign in with ChatGPT again.', 401, false, { kind: 'signin', code });
    }
    if (code === 'invalid_client') {
      clearTokens();
      writePrivateJson(clientFile(), {});
      throw new ProviderError('OpenAI no longer recognises this app registration. Sign in with ChatGPT again.', 401, false, { kind: 'signin', code });
    }
    throw new ProviderError(`Couldn't renew the ChatGPT sign-in right now (${code || (err as Error).message}). Try again shortly.`, 503, true, { kind: 'temporary' });
  }
}

export interface SignOutResult {
  /** Round Table held a ChatGPT sign-in when sign-out started. */
  wasSignedIn: boolean;
  /** What OpenAI said about ending the session (null if there was nothing to revoke). */
  remote: RevocationOutcome | null;
}

/**
 * Sign out, following OpenAI's documented order: stop requests, try to end
 * the renewable session (revoke the refresh token, retrying transient
 * failures), and — whatever the outcome — clear the tokens on this Mac.
 * The client id and host id are kept for a later sign-in.
 */
export function signOutChatGPT(): Promise<SignOutResult> {
  if (g.__rtChatgptSigningOut) return g.__rtChatgptSigningOut;
  const run = (async (): Promise<SignOutResult> => {
    bumpGeneration(); // refreshes and sign-in callbacks still in flight will not save tokens
    closePending();
    g.__rtChatgptLastSignIn = null;
    // Stop requests: answers streaming right now are stopped; new ones are refused while this runs.
    for (const c of inflight) c.abort(new Error('Signed out of ChatGPT'));
    const creds = readCredentials();
    let remote: RevocationOutcome | null = null;
    try {
      if (creds) remote = await revokeRefreshToken(creds.refreshToken, creds.clientId);
    } finally {
      clearTokens();
      g.__rtChatgptModels = undefined;
      setConnState('chatgpt', {
        blocked: undefined,
        limit: undefined,
        signOutWarning: remote && !remote.confirmed ? { at: new Date().toISOString(), reason: remote.reason } : undefined,
      });
    }
    return { wasSignedIn: !!creds, remote };
  })();
  g.__rtChatgptSigningOut = run;
  return run.finally(() => {
    g.__rtChatgptSigningOut = null;
    invalidateStatus('chatgpt');
  });
}

/** The words shown after a sign-out, and whether they need the user's attention. */
export function signOutMessage(r: SignOutResult): { message: string; level: 'info' | 'warning' } {
  if (!r.wasSignedIn) return { message: "You weren't signed in to ChatGPT in Round Table.", level: 'info' };
  if (r.remote?.confirmed) return { message: 'Signed out. OpenAI confirmed that Round Table can no longer use your ChatGPT plan.', level: 'info' };
  return {
    message: `Signed out on this Mac — Round Table deleted its ChatGPT sign-in. But OpenAI did not confirm that Round Table's access was removed (${r.remote?.reason ?? 'unknown reason'}). To be sure, open ChatGPT → Settings → Security and login and disconnect Round Table there.`,
    level: 'warning',
  };
}

export function acknowledgeWelcome(): void {
  setConnState('chatgpt', { welcomeShown: true });
}

// ---------------------------------------------------------------------------
// Errors (documented codes → status labels)
// ---------------------------------------------------------------------------

export function chatgptError(status: number | undefined, code: string | undefined, message: string, param?: string): ProviderError {
  const detail = message ? ` (${message.slice(0, 300)})` : '';
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return new ProviderError('Your ChatGPT plan usage limit for this app has been reached. Check ChatGPT → Settings → Usage.', 429, false, { kind: 'limit', code });
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return new ProviderError(`ChatGPT plan usage is temporarily unavailable. Try again in a moment.${detail}`, 503, true, { kind: 'temporary', code });
    case 'subscription_sharing_user_not_eligible':
      return new ProviderError('Your ChatGPT account is not eligible to use its plan in other apps (Plus or Pro is required).', 403, false, { kind: 'unavailable', code });
    case 'subscription_sharing_unsupported_capability':
      return new ProviderError(`The ChatGPT plan does not support part of this request${param ? ` (${param})` : ''}.${detail}`, 400, false, { code });
    case 'subscription_sharing_route_not_supported':
      return new ProviderError(`OpenAI rejected the request route.${detail}`, 403, false, { code });
    case 'subscription_sharing_invalid_user':
      clearTokens();
      return new ProviderError('OpenAI no longer accepts this ChatGPT sign-in (it may have been disconnected). Sign in again.', 401, false, { kind: 'signin', code });
    case 'chatpass_v2_scope_not_authorized':
    case 'chatpass_v2_invalid_authorization_context':
      return new ProviderError('Permission to use your ChatGPT plan is not active for this sign-in. Sign out and sign in again, allowing plan usage.', 403, false, { kind: 'unavailable', code });
  }
  if (status === 401) {
    return new ProviderError(`OpenAI did not accept the ChatGPT sign-in. Sign in again.${detail}`, 401, false, { kind: 'signin', code });
  }
  if (status === 403) return new ProviderError(`OpenAI refused this request (policy or region).${detail}`, 403, false, { code });
  if (status === 429) return new ProviderError(`OpenAI is rate-limiting requests right now. Try again shortly.${detail}`, 429, true, { kind: 'temporary', code });
  if (status && status >= 500) return new ProviderError(`OpenAI is temporarily unavailable.${detail}`, status, true, { kind: 'temporary', code });
  return new ProviderError(`ChatGPT plan request failed${status ? ` (${status})` : ''}.${detail}`, status, false, { code });
}

function parseErrorBody(text: string): { code?: string; message: string; param?: string } {
  try {
    const j = JSON.parse(text);
    const e = j.error ?? (typeof j.detail === 'object' ? j.detail : null) ?? j;
    const message = typeof e?.message === 'string' ? e.message : typeof j.detail === 'string' ? j.detail : '';
    return { code: typeof e?.code === 'string' ? e.code : undefined, message, param: typeof e?.param === 'string' ? e.param : undefined };
  } catch {
    return { message: text.slice(0, 300) };
  }
}

// ---------------------------------------------------------------------------
// Models and status
// ---------------------------------------------------------------------------

export async function planModels(force = false): Promise<{ id: string; label: string }[]> {
  const creds = await freshCredentials();
  const cached = g.__rtChatgptModels;
  if (!force && cached && cached.clientId === creds.clientId && Date.now() - cached.at < MODELS_TTL_MS) return cached.models;
  const res = await fetch(`${apiBase()}/models`, { headers: { authorization: `Bearer ${creds.accessToken}` }, signal: aux() });
  if (!res.ok) {
    const e = parseErrorBody(await res.text());
    throw chatgptError(res.status, e.code, e.message, e.param);
  }
  const body = (await res.json()) as { models?: { slug?: string; display_name?: string; visibility?: string }[] };
  const models = (body.models ?? [])
    .filter((m) => m.slug && (m.visibility === undefined || m.visibility === 'list'))
    .map((m) => ({ id: m.slug!, label: m.display_name || m.slug! }));
  g.__rtChatgptModels = { at: Date.now(), clientId: creds.clientId, models };
  return models;
}

/** The plan's default model when the user hasn't picked one: a "sol" model if listed, else the first. */
export function defaultPlanModel(models: { id: string }[]): string | null {
  return models.find((m) => /sol/i.test(m.id))?.id ?? models[0]?.id ?? null;
}

function apiKeyConflicts(): string[] {
  try {
    const k = keyStatus('openai');
    return k.configured
      ? [`An OpenAI API key is set (${k.source === 'env' ? 'in .env.local or your shell' : 'saved in Round Table'}). It is NOT used for members set to "Your ChatGPT plan".`]
      : [];
  } catch {
    return [];
  }
}

export async function chatgptStatus(): Promise<ConnectionStatus> {
  const warning = getConnState('chatgpt').signOutWarning;
  const base = {
    id: 'chatgpt' as const,
    name: 'ChatGPT plan',
    providerId: 'openai' as const,
    support: 'documented' as const,
    conflicts: [
      ...(warning
        ? [
            `When you signed out (${new Date(warning.at).toLocaleString()}), OpenAI did not confirm that Round Table's access was removed (${warning.reason}). To be sure, disconnect Round Table in ChatGPT → Settings → Security and login.`,
          ]
        : []),
      ...apiKeyConflicts(),
    ],
    signingIn: !!g.__rtChatgptSignIn,
    checkedAt: new Date().toISOString(),
  };
  const last = g.__rtChatgptLastSignIn;
  const creds = readCredentials();
  if (!creds) {
    return {
      ...base,
      state: 'signin',
      action: 'signin',
      detail: last && !last.ok ? last.message : 'Sign in with your ChatGPT account (Plus or Pro) to use your plan here.',
    };
  }
  const account = creds.email ?? creds.name ?? null;
  if (!creds.scope.includes(PLAN_SCOPE)) {
    return { ...base, account, signedIn: true, state: 'unavailable', action: 'signin', detail: 'You signed in but did not allow Round Table to use your ChatGPT plan. Sign in again and allow it.' };
  }
  const st = getConnState('chatgpt');
  if (st.blocked) return { ...base, account, signedIn: true, state: 'unavailable', action: 'signin', detail: st.blocked.message };
  let models: { id: string; label: string }[] = [];
  try {
    models = await planModels();
  } catch (err) {
    const e = err instanceof ProviderError ? err : null;
    if (e?.kind === 'signin') return { ...base, account: null, state: 'signin', action: 'signin', detail: e.message };
    if (e?.kind === 'unavailable') return { ...base, account, signedIn: true, state: 'unavailable', action: 'signin', detail: e.message };
    // Network trouble: stay connected; the model list will load next time.
  }
  const limit = activeLimit('chatgpt');
  const notice = st.welcomeShown
    ? null
    : "You're using your ChatGPT plan. Eligible usage in this app uses your ChatGPT plan. Manage usage in your ChatGPT settings.";
  if (limit) {
    return { ...base, account, models, notice, signedIn: true, state: 'limit', detail: 'Your ChatGPT plan usage limit for this app has been reached. Check ChatGPT → Settings → Usage, then click Check again.' };
  }
  return {
    ...base,
    account,
    models,
    notice,
    signedIn: true,
    state: 'connected',
    detail: `Signed in${account ? ` as ${account}` : ''}. Requests use your ChatGPT plan.`,
  };
}

// ---------------------------------------------------------------------------
// The provider
// ---------------------------------------------------------------------------

export class ChatGPTPlanProvider extends ResponsesApiProvider {
  constructor() {
    super('openai', apiBase());
    (this as { name: string }).name = 'ChatGPT plan';
  }

  override isConfigured(): boolean {
    return !!readCredentials();
  }

  protected override endpoint(): string {
    return `${apiBase()}/responses`;
  }

  /** OpenAI's plan-usage docs: treat inference as successful only after `response.completed`. */
  protected override readonly strictCompletion = true;

  protected override incompleteError(reason: string | null, hasText: boolean): ProviderError {
    const kept = hasText ? ' The text that arrived is kept above, marked incomplete — it may be cut off.' : ' No text arrived.';
    if (reason) {
      // max_output_tokens can't be changed in plan mode, so there's no setting to suggest.
      const why =
        reason === 'max_output_tokens'
          ? 'it reached the length limit OpenAI applies to plan usage'
          : reason === 'content_filter'
            ? "OpenAI's content filter stopped it"
            : `OpenAI reported it as incomplete (${reason})`;
      return new ProviderError(`ChatGPT ended this answer early: ${why}.${kept} Retry, or ask for a shorter answer.`, undefined, false, {
        code: 'incomplete',
      });
    }
    return new ProviderError(
      `The connection to ChatGPT ended before OpenAI confirmed the answer was complete.${kept} You can Retry.`,
      undefined,
      true,
      { code: 'interrupted', kind: 'temporary' },
    );
  }

  protected override async bearerToken(): Promise<string> {
    return (await freshCredentials()).accessToken;
  }

  /** Only fields the plan flow supports: instructions (not a system message), store:false, stream:true. */
  override buildBody(req: GenerateRequest): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: req.modelId,
      instructions: req.system,
      input: req.messages.map((m) => ({ role: m.role, content: m.content })),
      store: false,
      stream: true,
    };
    if (req.reasoningEffort) body.reasoning = { effort: req.reasoningEffort };
    return body;
  }

  protected override async errorFromResponse(res: Response): Promise<ProviderError> {
    const e = parseErrorBody(await res.text().catch(() => ''));
    return chatgptError(res.status, e.code, e.message, e.param);
  }

  protected override errorFromEvent(type: 'response.failed' | 'error', data: Record<string, any>): ProviderError {
    const err = type === 'response.failed' ? data.response?.error : (data.error ?? data);
    return chatgptError(undefined, err?.code, String(err?.message ?? ''), err?.param);
  }

  override async streamMessage(req: GenerateRequest, onDelta: (text: string) => void): Promise<GenerateResult> {
    if (signingOut()) throw signingOutError();
    const st = getConnState('chatgpt');
    if (st.blocked) throw new ProviderError(`${st.blocked.message} No request was sent.`, 403, false, { kind: 'unavailable' });
    if (activeLimit('chatgpt')) throw new ProviderError('Your ChatGPT plan usage limit was reached earlier. No request was sent. Once it resets, click Check again in Council settings → Your subscriptions.', 429, false, { kind: 'limit' });
    try {
      // Sign-in problems surface first (and clearly), before anything else is tried.
      await freshCredentials();
      let model = req.modelId;
      if (!model) {
        let models: { id: string; label: string }[] = [];
        try {
          models = await planModels();
        } catch (err) {
          // Only a temporary hiccup is ignored here; sign-in, limit and eligibility errors are real.
          if (!(err instanceof ProviderError) || (err.kind && err.kind !== 'temporary')) throw err;
        }
        model = defaultPlanModel(models) ?? '';
        if (!model) throw new ProviderError('No ChatGPT plan models are available to choose from right now. Try again shortly.', 503, true, { kind: 'temporary' });
      }
      if (signingOut()) throw signingOutError();
      // Signing out stops this request (OpenAI: "Stop requests" before ending the session).
      const stop = new AbortController();
      inflight.add(stop);
      try {
        const signal = req.signal ? AbortSignal.any([req.signal, stop.signal]) : stop.signal;
        const result = await super.streamMessage({ ...req, signal, modelId: model, maxOutputTokens: undefined, temperature: undefined }, onDelta);
        recordSuccess('chatgpt');
        return result;
      } catch (err) {
        if (stop.signal.aborted && !req.signal?.aborted) {
          throw new ProviderError('You signed out of ChatGPT, so Round Table stopped this answer.', 401, false, { kind: 'signin', code: 'signed_out' });
        }
        throw err;
      } finally {
        inflight.delete(stop);
      }
    } catch (err) {
      recordProviderError('chatgpt', err);
      throw err;
    }
  }
}
