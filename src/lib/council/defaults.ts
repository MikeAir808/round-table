/**
 * Default council composition and pure helpers for reading council settings.
 *
 * The council is a list of seats rather than three hard-coded providers, so
 * more seats (Gemini, a local model, a second Claude acting as "Skeptic"...)
 * can be added without touching orchestration code.
 */
import { retiredReplacement } from '../providers/catalog';
import type { CouncilSettings, ParticipantConfig } from '../types';

export const DEFAULT_MAX_OUTPUT_TOKENS = 16000;

export const DEFAULT_PARTICIPANTS: ParticipantConfig[] = [
  {
    id: 'openai',
    providerId: 'openai',
    modelId: 'gpt-6-sol',
    displayName: 'OpenAI',
    handles: ['GPT', 'ChatGPT'],
    enabled: true,
    accent: '#6fe0c4',
    params: { maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS },
    billing: 'plan',
    planModel: '',
  },
  {
    id: 'claude',
    providerId: 'anthropic',
    modelId: 'claude-opus-5-5',
    displayName: 'Claude',
    handles: ['Anthropic'],
    enabled: true,
    accent: '#e7a07b',
    params: { maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS },
    billing: 'plan',
    planModel: 'opus',
  },
  {
    id: 'grok',
    providerId: 'xai',
    modelId: 'grok-4.7',
    displayName: 'Grok',
    handles: ['xAI'],
    enabled: true,
    accent: '#9fb3ff',
    params: { maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS },
    billing: 'plan',
    planModel: '',
  },
];

export const DEFAULT_SETTINGS: CouncilSettings = {
  version: 1,
  participants: DEFAULT_PARTICIPANTS,
  chairmanId: 'openai',
  experimental: { grokBuild: false },
};

export const CHAIRMAN_ACCENT = '#d6b86c';

export function getParticipant(settings: CouncilSettings, id: string | null | undefined): ParticipantConfig | undefined {
  if (!id) return undefined;
  return settings.participants.find((p) => p.id === id);
}

/**
 * Seats that may be called. A seat is callable when it is switched on and is
 * not listed in `settings.unavailable` (not connected, limit reached, …).
 */
export function enabledParticipants(settings: CouncilSettings): ParticipantConfig[] {
  return settings.participants.filter((p) => p.enabled && !settings.unavailable?.[p.id]);
}

export function isCallable(settings: CouncilSettings, id: string | null | undefined): boolean {
  const p = getParticipant(settings, id);
  return !!p && p.enabled && !settings.unavailable?.[p.id];
}

/** Why a seat can't be called right now, in plain words (or null if it can). */
export function unavailableReason(settings: CouncilSettings, id: string | null | undefined): string | null {
  const p = getParticipant(settings, id);
  if (!p) return null;
  if (!p.enabled) return `${p.displayName} is switched off in Council settings.`;
  return settings.unavailable?.[p.id] ?? null;
}

/** The Chairman seat, if it exists and can be called. */
export function getChairman(settings: CouncilSettings): ParticipantConfig | undefined {
  const c = getParticipant(settings, settings.chairmanId);
  return c && isCallable(settings, c.id) ? c : undefined;
}

/** A plain explanation of why there is no usable Chairman. */
export function chairmanProblem(settings: CouncilSettings): string {
  const c = getParticipant(settings, settings.chairmanId);
  if (!c) return 'Choose a Chairman in Council settings first.';
  const reason = unavailableReason(settings, c.id);
  return reason ? `The Chairman (${c.displayName}) can't be called: ${reason}` : 'Choose a Chairman in Council settings first.';
}

export function displayNameOf(settings: CouncilSettings, id: string | null | undefined): string {
  return getParticipant(settings, id)?.displayName ?? id ?? 'Unknown';
}

/** Every string that should resolve to this seat in an @mention or a plain-text reference. */
export function namesFor(p: ParticipantConfig): string[] {
  const names = new Set<string>([p.displayName, p.id, ...p.handles]);
  return [...names].filter((n) => n.trim().length > 0);
}

/**
 * Merge persisted settings over defaults so that newly added default seats or
 * fields appear after upgrades, and nothing unexpected leaks in.
 */
export function normalizeSettings(input: Partial<CouncilSettings> | null | undefined): CouncilSettings {
  const persisted = input?.participants ?? [];
  const withBilling = (p: ParticipantConfig, def?: ParticipantConfig): ParticipantConfig => ({
    ...p,
    // Seats saved before billing modes existed use the plan: never start paying silently.
    billing: p.billing === 'api' ? 'api' : 'plan',
    planModel: typeof p.planModel === 'string' ? p.planModel : (def?.planModel ?? ''),
  });
  const participants: ParticipantConfig[] = DEFAULT_PARTICIPANTS.map((def) => {
    const saved = persisted.find((p) => p.id === def.id);
    if (!saved) return def;
    return withBilling(
      {
        ...def,
        ...saved,
        handles: Array.isArray(saved.handles) ? saved.handles : def.handles,
        params: { ...def.params, ...(saved.params ?? {}) },
      },
      def,
    );
  });
  // Keep any extra seats a user may have added in the database by hand.
  for (const p of persisted) {
    if (!participants.some((q) => q.id === p.id)) participants.push(withBilling({ ...p, params: p.params ?? {} }));
  }
  const chairmanId = participants.some((p) => p.id === input?.chairmanId)
    ? (input!.chairmanId as string)
    : DEFAULT_SETTINGS.chairmanId;
  return { version: 1, participants, chairmanId, experimental: { grokBuild: input?.experimental?.grokBuild === true } };
}

/**
 * Repair *stored* settings that can no longer work, and say what changed.
 * Used when settings are loaded (never to silently accept a bad save — saves
 * are validated and rejected instead, see council/validate.ts):
 *   - a seat pointing at a retired built-in model id moves to its replacement
 *     (custom, non-retired ids are kept as-is);
 *   - if every seat is disabled, the Chairman's seat is re-enabled;
 *   - if the Chairman is disabled, the first enabled seat becomes Chairman.
 */
export function reconcileSettings(input: CouncilSettings): { settings: CouncilSettings; changes: string[] } {
  const changes: string[] = [];
  let participants = input.participants.map((p) => {
    const replacement = retiredReplacement(p.providerId, p.modelId);
    if (!replacement) return p;
    changes.push(`${p.displayName}: model "${p.modelId}" has been retired by the provider — switched to "${replacement}".`);
    // Effort/temperature were tuned for the old model; fall back to the new model's defaults.
    return { ...p, modelId: replacement, params: { ...p.params, reasoningEffort: undefined, temperature: undefined } };
  });
  let chairmanId = input.chairmanId;
  if (!participants.some((p) => p.enabled)) {
    const seat = participants.find((p) => p.id === chairmanId) ?? participants[0];
    if (seat) {
      participants = participants.map((p) => (p.id === seat.id ? { ...p, enabled: true } : p));
      changes.push(`Every member was disabled — re-enabled ${seat.displayName}.`);
    }
  }
  const chair = participants.find((p) => p.id === chairmanId);
  if (!chair || !chair.enabled) {
    const next = participants.find((p) => p.enabled);
    if (next && next.id !== chairmanId) {
      changes.push(`The Chairman (${chair?.displayName ?? chairmanId}) was disabled — ${next.displayName} is now Chairman.`);
      chairmanId = next.id;
    }
  }
  return { settings: { ...input, participants, chairmanId }, changes };
}
