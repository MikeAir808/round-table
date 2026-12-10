/**
 * Subscription billing and a partly connected table (no network, no real accounts).
 *
 *  - Seats default to their subscription plan; the paid API is used only for a
 *    seat explicitly switched to "Paid API key".
 *  - A seat whose plan is not connected is treated as switched off: it is never
 *    called, and the user is told why.
 *  - When a plan seat fails, nothing retries through a paid API provider.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { STATE_LABEL, withAvailability } from '../src/lib/council/availability';
import { DEFAULT_SETTINGS, enabledParticipants, getChairman, normalizeSettings } from '../src/lib/council/defaults';
import { openDatabase } from '../src/lib/db';
import { createConversation, getMessages, getSettings, saveSettings, takeSettingsNotices } from '../src/lib/db/repo';
import { retryMessage, runTurn, type ExecuteDeps } from '../src/lib/orchestration/execute';
import { PlanError, planAction, planMessageTurn } from '../src/lib/orchestration/plan';
import { AnthropicProvider } from '../src/lib/providers/anthropic';
import { OpenAIProvider, XAIProvider } from '../src/lib/providers/responses';
import { billingOf, defaultResolver } from '../src/lib/providers/registry';
import type { AIProvider } from '../src/lib/providers/types';
import type { ConnectionStatus, CouncilSettings, ProviderId, TurnEvent } from '../src/lib/types';
import { sumUsage } from '../src/lib/usage';
import { FakeProvider, modelMsg, settings, type RecordedCall } from './helpers';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-routing-'));

beforeAll(() => {
  process.env.ROUND_TABLE_DATA_DIR = ROOT;
  delete process.env.ROUND_TABLE_MOCK;
  // Point the plan tools at paths that do not exist (and never at a real copy).
  process.env.ROUND_TABLE_CLAUDE_PATH = path.join(ROOT, 'no-claude');
  process.env.ROUND_TABLE_GROK_PATH = path.join(ROOT, 'no-grok');
  process.env.ROUND_TABLE_CHATGPT_AUTH_BASE = 'http://127.0.0.1:9';
  process.env.ROUND_TABLE_CHATGPT_API_BASE = 'http://127.0.0.1:9/v1';
});

afterAll(() => {
  for (const k of ['ROUND_TABLE_CLAUDE_PATH', 'ROUND_TABLE_GROK_PATH', 'ROUND_TABLE_CHATGPT_AUTH_BASE', 'ROUND_TABLE_CHATGPT_API_BASE', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY'])
    delete process.env[k];
  vi.restoreAllMocks();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

const conn = (id: ConnectionStatus['id'], state: ConnectionStatus['state']): ConnectionStatus => ({
  id,
  name: id,
  providerId: id === 'chatgpt' ? 'openai' : id === 'claude-code' ? 'anthropic' : 'xai',
  state,
  detail: `${id} detail`,
  support: 'documented',
  conflicts: [],
  checkedAt: new Date().toISOString(),
});

/** ChatGPT connected, Claude needs sign-in, Grok unavailable. */
const partly = [conn('chatgpt', 'connected'), conn('claude-code', 'signin'), conn('grok-build', 'unavailable')];
const effective = (s: CouncilSettings, connections = partly, apiKeys: Partial<Record<ProviderId, boolean>> = {}) =>
  withAvailability(s, { connections, apiKeys, mockMode: false });

describe('billing defaults and upgrades', () => {
  it('every seat uses its subscription plan by default', () => {
    for (const p of DEFAULT_SETTINGS.participants) expect(p.billing).toBe('plan');
  });

  it('experimental Grok is off by default, so the Grok member is not asked until you switch it on', () => {
    expect(DEFAULT_SETTINGS.experimental?.grokBuild).toBe(false);
    expect(normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), experimental: undefined }).experimental?.grokBuild).toBe(false);
    const grokOff = { ...conn('grok-build', 'unavailable'), action: 'enable-experimental' as const };
    const t = effective(settings(), [conn('chatgpt', 'connected'), conn('claude-code', 'connected'), grokOff]);
    expect(enabledParticipants(t).map((p) => p.id)).toEqual(['openai', 'claude']);
    expect(t.unavailable?.grok).toMatch(/experimental Grok connection is switched off/);
  });

  it('a 1.2 council (no billing field) is upgraded to plan billing, with a one-time notice', () => {
    const db = openDatabase(':memory:');
    const legacy = structuredClone(DEFAULT_SETTINGS) as unknown as { participants: Record<string, unknown>[] };
    for (const p of legacy.participants) delete p.billing;
    db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('council', ?, ?)").run(JSON.stringify(legacy), new Date().toISOString());
    const s = getSettings(db);
    expect(s.participants.every((p) => p.billing === 'plan')).toBe(true);
    expect(s.experimental?.grokBuild).toBe(false); // experimental Grok stays off after upgrading
    const notices = takeSettingsNotices(db);
    expect(notices.join(' ')).toMatch(/subscription plans by default/);
    expect(takeSettingsNotices(db)).toEqual([]);
  });

  it('anything other than an explicit "api" is treated as plan billing', () => {
    const s = normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), participants: DEFAULT_SETTINGS.participants.map((p) => ({ ...p, billing: 'free' as never })) });
    expect(s.participants.every((p) => p.billing === 'plan')).toBe(true);
  });
});

describe('a partly connected table', () => {
  const s = effective(settings({ chairmanId: 'openai' }));

  it('only connected seats can be called; the others carry a plain reason', () => {
    expect(enabledParticipants(s).map((p) => p.id)).toEqual(['openai']);
    expect(s.unavailable?.claude).toMatch(new RegExp(`^${STATE_LABEL.signin}`));
    expect(s.unavailable?.grok).toMatch(/^Unavailable/);
  });

  it('convening the table calls only the connected seat and says who was left out', async () => {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const calls: RecordedCall[] = [];
    const deps: ExecuteDeps = {
      db,
      settings: s,
      emit: () => undefined,
      persistIntervalMs: 0,
      resolveProvider: (p) => new FakeProvider(p.providerId as ProviderId, p.id, calls),
    };
    const plan = planMessageTurn({ text: 'What should I do?', messages: [], settings: s });
    expect(plan.notices.join(' ')).toMatch(/Claude was not asked — Sign-in required/);
    expect(plan.notices.join(' ')).toMatch(/Grok was not asked — Unavailable/);
    await runTurn(deps, convo.id, plan);
    expect(calls.map((c) => c.seat)).toEqual(['openai']);
    expect(getMessages(db, convo.id).filter((m) => m.authorType === 'model').map((m) => m.participantId)).toEqual(['openai']);
  });

  it('@mentioning an unconnected seat does not call it', () => {
    expect(() => planMessageTurn({ text: '@Claude what do you think?', messages: [], settings: s })).toThrow(/Claude was not asked — Sign-in required/);
    const mixed = planMessageTurn({ text: '@Claude @OpenAI compare notes', messages: [], settings: s });
    expect(mixed.stages.flat().map((j) => j.participantId)).toEqual(['openai']);
    expect(mixed.notices.join(' ')).toMatch(/Claude was not asked/);
  });

  it('an unconnected Chairman is explained, never called', () => {
    const t = effective(settings({ chairmanId: 'claude' }));
    expect(getChairman(t)).toBeUndefined();
    expect(() => planAction({ kind: 'synthesize' }, [], t)).toThrow(PlanError);
    expect(() => planAction({ kind: 'synthesize' }, [], t)).toThrow(/Chairman \(Claude\) can't be called: Sign-in required/);
  });

  it('a seat switched to "Paid API key" needs a key, and is never satisfied by a plan connection', () => {
    const base = settings();
    base.participants.find((p) => p.id === 'claude')!.billing = 'api';
    const allConnected = [conn('chatgpt', 'connected'), conn('claude-code', 'connected'), conn('grok-build', 'connected')];
    expect(effective(base, allConnected).unavailable?.claude).toMatch(/no API key/);
    expect(effective(base, partly, { anthropic: true }).unavailable?.claude).toBeUndefined();
  });

  it('a configured API key never makes a plan seat callable', () => {
    const t = effective(settings(), partly, { openai: true, anthropic: true, xai: true });
    expect(enabledParticipants(t).map((p) => p.id)).toEqual(['openai']);
  });
});

describe('no automatic switch to paid API usage', () => {
  it('plan seats resolve to plan providers even when API keys are configured', () => {
    process.env.OPENAI_API_KEY = 'sk-proj-configured-but-unused-0000000';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-configured-but-unused-000';
    process.env.XAI_API_KEY = 'xai-configured-but-unused-0000000000';
    const s = settings();
    for (const p of s.participants) {
      const provider = defaultResolver(p);
      expect(provider).not.toBeInstanceOf(OpenAIProvider);
      expect(provider).not.toBeInstanceOf(AnthropicProvider);
      expect(provider).not.toBeInstanceOf(XAIProvider);
      expect(provider.name).toMatch(/plan/i);
      expect(billingOf(p, provider)).toBe('plan');
    }
    const paid = { ...s.participants[1], billing: 'api' as const };
    expect(defaultResolver(paid)).toBeInstanceOf(AnthropicProvider);
    expect(billingOf(paid, defaultResolver(paid))).toBe('api');
  });

  it('when the Claude plan cannot be used, the turn fails with a reason — the paid API is never tried', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-configured-but-unused-000';
    const apiSpy = vi.spyOn(AnthropicProvider.prototype, 'streamMessage');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const events: TurnEvent[] = [];
    // Raw settings (availability not applied) force the call, to prove the provider itself refuses.
    const s = settings({ chairmanId: 'claude' });
    const deps: ExecuteDeps = { db, settings: s, emit: (e) => events.push(e), persistIntervalMs: 0, resolveProvider: defaultResolver };
    await runTurn(deps, convo.id, planMessageTurn({ text: '@Claude hello', messages: [], settings: s }));
    const reply = getMessages(db, convo.id).find((m) => m.participantId === 'claude')!;
    expect(reply.status).toBe('error');
    expect(reply.error).toMatch(/Claude Code isn't installed.*No request was sent/);
    expect(reply.billing).toBe('plan');
    expect(reply.costUsd).toBeNull();
    expect(apiSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('when the ChatGPT plan is signed out, nothing is sent with the configured OpenAI key', async () => {
    process.env.OPENAI_API_KEY = 'sk-proj-configured-but-unused-0000000';
    const apiSpy = vi.spyOn(OpenAIProvider.prototype, 'streamMessage');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockClear();
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const s = settings({ chairmanId: 'openai' });
    const deps: ExecuteDeps = { db, settings: s, emit: () => undefined, persistIntervalMs: 0, resolveProvider: defaultResolver };
    await runTurn(deps, convo.id, planMessageTurn({ text: '@OpenAI hello', messages: [], settings: s }));
    const reply = getMessages(db, convo.id).find((m) => m.participantId === 'openai')!;
    expect(reply.status).toBe('error');
    expect(reply.error).toMatch(/Sign in with ChatGPT/);
    expect(apiSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('retry never quietly switches a plan answer to paid billing', () => {
  it('refuses to retry a plan answer once that member is set to "Paid API key"', async () => {
    const db = openDatabase(':memory:');
    const convo = createConversation(db);
    const calls: RecordedCall[] = [];
    const planSettings = settings({ chairmanId: 'openai' });
    const failing = new FakeProvider('anthropic', 'claude', calls, { failTimes: 1 });
    const deps: ExecuteDeps = { db, settings: planSettings, emit: () => undefined, persistIntervalMs: 0, resolveProvider: () => failing };
    await runTurn(deps, convo.id, planMessageTurn({ text: '@Claude hello', messages: [], settings: planSettings }));
    const failed = getMessages(db, convo.id).find((m) => m.participantId === 'claude')!;
    expect(failed).toMatchObject({ status: 'error', billing: 'plan' });

    const paidSettings = settings({ chairmanId: 'openai' });
    paidSettings.participants.find((p) => p.id === 'claude')!.billing = 'api';
    const paidDeps: ExecuteDeps = { ...deps, settings: paidSettings, resolveProvider: () => new FakeProvider('anthropic', 'claude', calls) };
    const before = calls.length;
    await expect(retryMessage(paidDeps, failed.id)).rejects.toThrow(/would be billed to your API key/);
    expect(calls.length).toBe(before);
  });
});

describe('usage totals', () => {
  it('only answers billed to a paid API key count as cost (1.2 answers count as paid)', () => {
    const usage = { inputTokens: 100, outputTokens: 50 };
    const t = sumUsage([
      modelMsg('openai', 'a', { billing: 'plan', usage, costUsd: null }),
      modelMsg('claude', 'b', { billing: 'plan', usage, costUsd: null }),
      modelMsg('grok', 'c', { billing: 'api', usage, costUsd: 0.25 }),
      modelMsg('openai', 'd', { billing: null, usage, costUsd: 0.5 }),
    ]);
    expect(t).toMatchObject({ calls: 4, paidCalls: 2, costUsd: 0.75, costIncomplete: false, inputTokens: 400 });
    expect(sumUsage([modelMsg('openai', 'a', { billing: 'plan', usage, costUsd: null })])).toMatchObject({ paidCalls: 0, costIncomplete: false });
  });
});

describe('settings persistence of billing choices', () => {
  it('saves and reloads billing, plan model and the experimental Grok switch', () => {
    const db = openDatabase(':memory:');
    const s = settings({ experimental: { grokBuild: true } });
    s.participants.find((p) => p.id === 'claude')!.planModel = 'sonnet';
    s.participants.find((p) => p.id === 'grok')!.billing = 'api';
    saveSettings(db, s);
    const back = getSettings(db);
    expect(back.experimental?.grokBuild).toBe(true);
    expect(back.participants.find((p) => p.id === 'claude')!.planModel).toBe('sonnet');
    expect(back.participants.find((p) => p.id === 'grok')!.billing).toBe('api');
    expect(back).not.toHaveProperty('unavailable');
  });
});
