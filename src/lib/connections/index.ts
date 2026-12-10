/**
 * Subscription connections: status, sign-in/out and the plan providers.
 * Server only.
 */
import { getDb } from '../db';
import { getSettings } from '../db/repo';
import type { AIProvider } from '../providers/types';
import type { ConnectionId, ConnectionStatus, CouncilSettings, ProviderId } from '../types';
import {
  ChatGPTPlanProvider,
  acknowledgeWelcome,
  cancelChatGPTSignIn,
  chatgptSignInProgress,
  chatgptStatus,
  signInInProgress,
  signOutChatGPT,
  signOutMessage,
  startChatGPTSignIn,
} from './chatgpt';
import { ClaudeCodePlanProvider, claudeCodeStatus, claudeLoginSpec, claudeLogout } from './claude-code';
import { cancelLogin, cleanToolText, loginActive, loginProgress, startLogin } from './cli-login';
import { GrokBuildPlanProvider, grokBuildStatus, grokLoginSpec, grokLogout } from './grok-build';
import { cachedStatus, invalidateStatus, setConnState, storeStatus } from './state';

export const CONNECTION_IDS: ConnectionId[] = ['chatgpt', 'claude-code', 'grok-build'];

const TTL: Record<ConnectionId, number> = { chatgpt: 30_000, 'claude-code': 60_000, 'grok-build': 60_000 };

export function isMockMode(): boolean {
  return process.env.ROUND_TABLE_MOCK === '1' || process.env.ROUND_TABLE_MOCK === 'true';
}

function grokEnabled(settings?: CouncilSettings): boolean {
  return (settings ?? getSettings(getDb())).experimental?.grokBuild === true;
}

function mockStatus(id: ConnectionId): ConnectionStatus {
  const names: Record<ConnectionId, [string, Exclude<ProviderId, 'mock'>]> = {
    chatgpt: ['ChatGPT plan', 'openai'],
    'claude-code': ['Claude plan', 'anthropic'],
    'grok-build': ['Grok plan (experimental)', 'xai'],
  };
  return {
    id,
    name: names[id][0],
    providerId: names[id][1],
    state: 'connected',
    detail: 'Mock mode: answers are simulated on this Mac and no account is used.',
    support: id === 'chatgpt' ? 'documented' : id === 'claude-code' ? 'personal-use' : 'unverified',
    conflicts: [],
    checkedAt: new Date().toISOString(),
  };
}

async function compute(id: ConnectionId, settings?: CouncilSettings): Promise<ConnectionStatus> {
  try {
    if (id === 'chatgpt') return await chatgptStatus();
    if (id === 'claude-code') return await claudeCodeStatus();
    return await grokBuildStatus(grokEnabled(settings));
  } catch (err) {
    return {
      ...mockStatus(id),
      state: 'unavailable',
      detail: `Round Table couldn't check this connection: ${cleanToolText((err as Error).message)}`,
    };
  }
}

/** Live sign-in progress (memory only), laid over a possibly cached status. */
function withSignIn(status: ConnectionStatus): ConnectionStatus {
  if (status.id === 'chatgpt') {
    const signIn = chatgptSignInProgress();
    return { ...status, signIn, signingIn: !!signInInProgress() };
  }
  let signIn = loginProgress(status.id);
  // A "Signed in" result only stands while the tool still says so (e.g. not after signing out elsewhere).
  if (signIn?.phase === 'connected' && status.state !== 'connected' && status.state !== 'limit') signIn = null;
  return { ...status, signIn, signingIn: loginActive(status.id) };
}

/** Current status of every plan connection (cached briefly; `force` re-checks now). */
export async function connectionStatuses(opts: { force?: boolean; settings?: CouncilSettings } = {}): Promise<ConnectionStatus[]> {
  if (isMockMode()) return CONNECTION_IDS.map(mockStatus);
  return Promise.all(
    CONNECTION_IDS.map(async (id) => {
      const hit = opts.force ? null : cachedStatus(id, TTL[id]);
      if (hit) return withSignIn(hit);
      const status = await compute(id, opts.settings);
      storeStatus(status);
      return withSignIn(status);
    }),
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type ConnectionAction = 'signin' | 'cancel' | 'signout' | 'check' | 'ack';

export async function runConnectionAction(
  id: ConnectionId,
  action: ConnectionAction,
): Promise<{ message: string; url?: string | null; level?: 'info' | 'warning'; attemptId?: string | null }> {
  if (isMockMode()) return { message: 'Mock mode: connections are simulated.' };
  switch (action) {
    case 'check':
      // Clears a "limit reached" marker so the next request may try again. Sends no model request.
      setConnState(id, { limit: undefined, ...(id === 'chatgpt' ? {} : { blocked: undefined }) });
      invalidateStatus(id);
      return { message: 'Checked again.' };
    case 'ack':
      if (id === 'chatgpt') acknowledgeWelcome();
      return { message: 'OK' };
    case 'signin': {
      invalidateStatus(id);
      if (id === 'chatgpt') {
        const { url } = await startChatGPTSignIn();
        return { message: 'Continue in the browser tab that opened.', url, attemptId: chatgptSignInProgress()?.attemptId ?? null };
      }
      // Claude Code / Grok Build: the tool runs its own sign-in. Its link (if any) arrives a moment later
      // and is delivered through the connection status, tagged with this attempt's id.
      const spec = id === 'claude-code' ? claudeLoginSpec() : grokLoginSpec();
      if (!spec) return { message: `Install ${id === 'claude-code' ? 'Claude Code' : 'Grok Build'} first.`, level: 'warning' };
      const r = await startLogin(spec);
      return { message: r.message, attemptId: r.progress?.attemptId ?? null, level: r.started ? 'info' : 'warning' };
    }
    case 'cancel': {
      const r = id === 'chatgpt' ? cancelChatGPTSignIn() : await cancelLogin(id);
      return { message: r.message };
    }
    case 'signout':
      if (id === 'chatgpt') return signOutMessage(await signOutChatGPT());
      {
        const r = id === 'claude-code' ? await claudeLogout() : await grokLogout();
        return { message: r.message, level: r.ok ? 'info' : 'warning' };
      }
  }
}

// ---------------------------------------------------------------------------
// Plan providers (one instance each). There is deliberately no path from a
// plan provider to a paid API provider.
// ---------------------------------------------------------------------------

const g = globalThis as unknown as { __rtPlanProviders?: Partial<Record<Exclude<ProviderId, 'mock'>, AIProvider>> };

export function planProvider(providerId: Exclude<ProviderId, 'mock'>): AIProvider {
  const all = (g.__rtPlanProviders ??= {});
  if (!all[providerId]) {
    all[providerId] =
      providerId === 'openai'
        ? new ChatGPTPlanProvider()
        : providerId === 'anthropic'
          ? new ClaudeCodePlanProvider()
          : new GrokBuildPlanProvider(() => grokEnabled());
  }
  return all[providerId]!;
}
