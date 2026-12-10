'use client';

import { ChevronRight, Diamond, KeyRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useModalDialog } from '@/hooks/useModalDialog';
import { billingLabel, connectionFor } from '@/lib/council/availability';
import { CHAIRMAN_ACCENT } from '@/lib/council/defaults';
import { validateSettings } from '@/lib/council/validate';
import { getCatalogEntry, modelCapabilities } from '@/lib/providers/catalog';
import type {
  ConnectionId,
  ConnectionStatus,
  CouncilSettings,
  ParticipantConfig,
  ProviderStatus,
  ReasoningEffort,
  SettingsResponse,
} from '@/lib/types';
import { ConnectionsPanel, StatePill } from './ConnectionsPanel';
import { LogoSlot } from './b/ui';

const CUSTOM = '__custom__';

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-lg border border-line bg-bg/60 px-2.5 py-1.5 text-[13px] text-ink outline-none transition-colors placeholder:text-faint focus:border-line-strong';

function KeyEditor({ provider, onSaveKey }: { provider: ProviderStatus; onSaveKey: (key: string | null) => Promise<void> }) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const entry = getCatalogEntry(provider.id);
  const { key } = provider;
  const save = async (k: string | null) => {
    setSaving(true);
    setStatus(null);
    try {
      await onSaveKey(k);
      // Only clear the field once the server has confirmed the save.
      setValue('');
      setStatus({ kind: 'ok', text: k ? 'Key saved.' : 'Key removed.' });
    } catch (e) {
      // Keep what was typed so the user can retry; never show success.
      setStatus({ kind: 'error', text: `Could not ${k ? 'save' : 'remove'} the key: ${(e as Error).message}` });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="rounded-lg border border-line bg-black/20 p-2.5">
      <div className="mb-2 flex items-center gap-2 text-[12px]">
        <KeyRound size={13} className={key.configured ? 'text-emerald-300/80' : 'text-faint'} />
        {key.configured ? (
          <span className="text-ink-soft">
            {provider.name} key {key.hint} <span className="text-faint">· {key.source === 'env' ? `from ${key.envVar} (.env.local)` : 'saved locally'}</span>
          </span>
        ) : (
          <span className="text-amber-200/80">No {provider.name} key</span>
        )}
        {entry.consoleUrl && (
          <a href={entry.consoleUrl} target="_blank" rel="noreferrer" className="ml-auto text-[11px] text-faint underline underline-offset-2 hover:text-ink-soft">
            Get a key
          </a>
        )}
      </div>
      {key.source !== 'env' && (
        <div className="flex gap-1.5">
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setStatus(null);
            }}
            aria-label={`${provider.name} API key`}
            placeholder={key.configured ? 'Replace key…' : entry.keyPlaceholder}
            className={inputCls}
          />
          <button
            type="button"
            disabled={!value.trim() || saving}
            onClick={() => save(value)}
            className="shrink-0 rounded-lg border border-line-strong px-2.5 text-[12px] text-ink-soft hover:text-ink disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save key'}
          </button>
          {key.configured && (
            <button type="button" disabled={saving} onClick={() => save(null)} className="shrink-0 rounded-lg px-2 text-[12px] text-faint hover:text-danger">
              Remove
            </button>
          )}
        </div>
      )}
      {status && (
        <p role={status.kind === 'error' ? 'alert' : 'status'} className={`mt-1.5 text-[11.5px] leading-snug ${status.kind === 'error' ? 'text-danger' : 'text-emerald-300/80'}`}>
          {status.text}
        </p>
      )}
      <p className="mt-1.5 text-[10.5px] leading-snug text-faint">
        Stored server-side only{key.source === 'env' ? '' : ' in data/secrets.json (0600)'}; never sent back to the browser.
      </p>
    </div>
  );
}

const PLAN_EFFORTS: Partial<Record<string, ReasoningEffort[]>> = {
  openai: ['low', 'medium', 'high', 'xhigh'],
  anthropic: ['low', 'medium', 'high', 'xhigh', 'max'],
};

function PlanModelField({ seat, connection, onChange }: { seat: ParticipantConfig; connection?: ConnectionStatus; onChange: (planModel: string) => void }) {
  if (seat.providerId === 'xai') {
    return (
      <Field label="Model">
        <div className="py-1 text-[12.5px] text-faint">Grok Build chooses its own default model.</div>
      </Field>
    );
  }
  const models = connection?.models ?? [];
  const listed = models.some((m) => m.id === seat.planModel);
  if (seat.providerId === 'openai' && models.length === 0) {
    return (
      <Field label="Model">
        <div className="py-1 text-[12.5px] text-faint">
          {seat.planModel ? `${seat.planModel} — ` : 'Automatic — '}sign in to ChatGPT above to see your plan&rsquo;s models.
        </div>
      </Field>
    );
  }
  return (
    <Field label="Model" hint={seat.providerId === 'openai' ? 'The list comes from your ChatGPT plan.' : 'Claude Code picks the newest model of the family you choose.'}>
      <select value={seat.planModel ?? ''} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        {seat.providerId === 'openai' && <option value="">Automatic (recommended)</option>}
        {seat.planModel && !listed && <option value={seat.planModel}>{seat.planModel}</option>}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SeatEditor({
  seat,
  provider,
  connection,
  isChair,
  onChange,
  onSaveKey,
  mockMode,
}: {
  seat: ParticipantConfig;
  provider: ProviderStatus | undefined;
  connection: ConnectionStatus | undefined;
  isChair: boolean;
  onChange: (next: ParticipantConfig) => void;
  onSaveKey: (key: string | null) => Promise<void>;
  mockMode: boolean;
}) {
  const entry = getCatalogEntry(seat.providerId);
  const known = entry.models.some((m) => m.id === seat.modelId);
  const [custom, setCustom] = useState(!known);
  const caps = modelCapabilities(seat.providerId, seat.modelId);
  const set = (patch: Partial<ParticipantConfig>) => onChange({ ...seat, ...patch });
  const setParam = (patch: Partial<ParticipantConfig['params']>) => onChange({ ...seat, params: { ...seat.params, ...patch } });
  const paid = seat.billing === 'api';
  const planName = billingLabel({ billing: 'plan', providerId: seat.providerId });
  const efforts = paid ? caps.reasoningEfforts : (PLAN_EFFORTS[seat.providerId] ?? null);

  return (
    <div className={`rounded-2xl border bg-surface/70 p-4 transition-opacity ${seat.enabled ? 'border-line' : 'border-line opacity-60'}`}>
      <div className="flex items-center gap-3">
        <LogoSlot seatId={seat.id} name={seat.displayName} />
        <div className="min-w-0 flex-1">
          <input
            value={seat.displayName}
            onChange={(e) => set({ displayName: e.target.value })}
            className="w-full bg-transparent font-serif text-[16px] text-ink outline-none"
            aria-label="Display name"
            maxLength={40}
          />
          <div className="text-[11.5px] text-faint">
            {isChair ? 'Chairman · ' : ''}
            {entry.name} · mention as @{seat.displayName.split(' ')[0] || seat.id}
            {seat.handles.length ? `, ${seat.handles.map((h) => '@' + h).join(', ')}` : ''}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={seat.enabled}
          onClick={() => set({ enabled: !seat.enabled })}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${seat.enabled ? 'bg-emerald-400/70' : 'bg-white/10'}`}
          title={seat.enabled ? 'Enabled' : 'Disabled'}
        >
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${seat.enabled ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
      </div>

      <div className="mt-4 space-y-3">
        <Field label="Pays with">
          <select
            aria-label={`${seat.displayName} pays with`}
            value={seat.billing}
            onChange={(e) => set({ billing: e.target.value === 'api' ? 'api' : 'plan' })}
            className={inputCls}
          >
            <option value="plan">
              {seat.providerId === 'xai' ? 'Your Grok sign-in (experimental, not verified by xAI)' : `Your ${planName} — counts toward its usage limits (recommended)`}
            </option>
            <option value="api">Paid API key — billed separately, costs money</option>
          </select>
        </Field>

        {!paid && (
          <>
            {connection && !mockMode && (
              <div className="flex items-center gap-2 text-[12px] text-faint">
                <StatePill state={connection.state} />
                <span className="min-w-0 truncate">{connection.state === 'connected' ? connection.account ?? connection.name : 'Fix this in “Your subscriptions” above.'}</span>
              </div>
            )}
            <PlanModelField seat={seat} connection={connection} onChange={(planModel) => set({ planModel })} />
          </>
        )}

        {paid && (
          <>
            <div className="rounded-lg border border-amber-300/30 bg-amber-300/[0.07] p-2.5 text-[12px] leading-snug text-amber-100/90">
              {seat.displayName} will use a paid developer API key. Every answer is billed to that key, separately from your subscription. Round Table
              only does this because you chose it here.
            </div>
            {provider && !mockMode && <KeyEditor provider={provider} onSaveKey={onSaveKey} />}
            <Field label="API model">
              <select
                value={custom ? CUSTOM : seat.modelId}
                onChange={(e) => {
                  if (e.target.value === CUSTOM) setCustom(true);
                  else {
                    setCustom(false);
                    set({ modelId: e.target.value, params: { ...seat.params, reasoningEffort: undefined, temperature: undefined } });
                  }
                }}
                className={inputCls}
              >
                {entry.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.pricing ? ` — $${m.pricing.inputPerMTok}/$${m.pricing.outputPerMTok} per MTok` : ''}
                  </option>
                ))}
                <option value={CUSTOM}>Custom model id…</option>
              </select>
            </Field>
            {custom && (
              <Field label="Custom model id" hint="Any model id your key can access. Cost estimates are unavailable for unlisted models.">
                <input value={seat.modelId} onChange={(e) => set({ modelId: e.target.value.trim() })} className={`${inputCls} font-mono`} spellCheck={false} />
              </Field>
            )}
          </>
        )}

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[12px] text-muted hover:text-ink-soft">
            <ChevronRight size={13} className="transition-transform group-open:rotate-90" /> Advanced
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {efforts ? (
              <Field label="Reasoning effort">
                <select
                  value={seat.params.reasoningEffort ?? ''}
                  onChange={(e) => setParam({ reasoningEffort: (e.target.value || undefined) as ReasoningEffort | undefined })}
                  className={inputCls}
                >
                  <option value="">Model default</option>
                  {efforts.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="Reasoning effort">
                <div className="py-1.5 text-[12px] text-faint">Not supported</div>
              </Field>
            )}
            {paid ? (
              <>
                <Field label="Max output tokens" hint="Includes reasoning tokens.">
                  <input
                    type="number"
                    min={256}
                    max={200000}
                    step={1000}
                    value={seat.params.maxOutputTokens ?? ''}
                    onChange={(e) => setParam({ maxOutputTokens: e.target.value ? Number(e.target.value) : undefined })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Temperature" hint={caps.temperature || seat.params.reasoningEffort === 'none' ? undefined : 'Not accepted by this model while reasoning.'}>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    disabled={!(caps.temperature || seat.params.reasoningEffort === 'none')}
                    value={seat.params.temperature ?? ''}
                    placeholder="default"
                    onChange={(e) => setParam({ temperature: e.target.value === '' ? undefined : Number(e.target.value) })}
                    className={`${inputCls} disabled:opacity-40`}
                  />
                </Field>
              </>
            ) : (
              <Field label="Length and temperature">
                <div className="py-1.5 text-[12px] text-faint">Set by your plan.</div>
              </Field>
            )}
            <Field label="Accent colour">
              <input type="color" value={seat.accent} onChange={(e) => set({ accent: e.target.value })} className="h-[34px] w-full cursor-pointer rounded-lg border border-line bg-transparent" />
            </Field>
          </div>
        </details>
      </div>
    </div>
  );
}

export function SettingsDrawer({
  open,
  data,
  onClose,
  returnFocus,
  onSave,
  onSaveKey,
  connections,
  onConnectionAction,
}: {
  open: boolean;
  data: SettingsResponse;
  onClose: () => void;
  /** Where focus goes when the drawer closes (defaults to the control that had focus when it opened). */
  returnFocus?: () => HTMLElement | null;
  onSave: (s: CouncilSettings) => Promise<unknown>;
  onSaveKey: (providerId: 'openai' | 'anthropic' | 'xai', key: string | null) => Promise<unknown>;
  connections: ConnectionStatus[];
  onConnectionAction: (id: ConnectionId, action: 'signin' | 'cancel' | 'signout' | 'check' | 'ack') => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<CouncilSettings>(data.settings);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  // Start a fresh draft only when the drawer opens. Later changes to the saved
  // settings (e.g. the response to saving an API key) must not wipe out edits
  // the user has not saved yet. Done while rendering (not in an effect) so the
  // first frame after reopening never shows edits that were cancelled.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(data.settings);
      setError(null);
    }
  }
  // A server error describes the draft it was given; clear it once the draft changes.
  useEffect(() => setError(null), [draft]);

  // A modal dialog: focus inside, Tab contained, Escape = Cancel, focus back to the opener.
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useModalDialog({ open, panelRef: panel, onClose, returnFocus });

  if (!open) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings);
  // Same rules the server enforces (council/validate.ts).
  const invalid = validateSettings(draft);
  const chair = draft.participants.find((p) => p.id === draft.chairmanId);

  // The experimental Grok switch saves straight away (on top of the saved
  // settings, so other unsaved edits stay in the draft and are not saved).
  const toggleGrok = async (enabled: boolean) => {
    setToggleError(null);
    const experimental = { ...data.settings.experimental, grokBuild: enabled };
    try {
      await onSave({ ...data.settings, experimental });
      setDraft((d) => ({ ...d, experimental: { ...d.experimental, grokBuild: enabled } }));
    } catch (e) {
      setToggleError((e as Error).message);
    }
  };

  const save = async () => {
    if (invalid) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-[520px] flex-col border-l border-line bg-panel shadow-2xl outline-none animate-rise"
      >
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id={titleId} className="font-serif text-[20px] font-normal text-ink">
              Council settings
            </h2>
            <p id={descId} className="text-[12px] text-faint">
              Your subscriptions, the seats and the Chairman.
            </p>
          </div>
          <button type="button" onClick={onClose} className="ml-auto rounded p-1 text-faint hover:text-ink" aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          <ConnectionsPanel
            connections={connections}
            onAction={onConnectionAction}
            grokEnabled={data.settings.experimental?.grokBuild === true}
            onToggleGrok={toggleGrok}
            mockMode={data.mockMode}
          />
          {toggleError && (
            <p role="alert" className="text-[12px] text-danger">
              Could not change the Grok setting: {toggleError}
            </p>
          )}

          <div className="label pt-2 text-gold">Council seats</div>

          <div className="rounded-2xl border border-gold/25 bg-gold/[0.04] p-4">
            <div className="mb-2 flex items-center gap-2">
              <Diamond size={13} style={{ color: CHAIRMAN_ACCENT }} />
              <span className="label text-gold">Chairman</span>
            </div>
            <select aria-label="Chairman" value={draft.chairmanId} onChange={(e) => setDraft({ ...draft, chairmanId: e.target.value })} className={inputCls}>
              {draft.participants.map((p) => (
                <option key={p.id} value={p.id} disabled={!p.enabled}>
                  {p.displayName} ({billingLabel(p)}){p.enabled ? '' : ' — disabled'}
                </option>
              ))}
            </select>
            {chair && !chair.enabled && (
              <p role="alert" className="mt-2 text-[12px] leading-snug text-danger">
                {chair.displayName} is disabled. Enable it or choose another Chairman before saving.
              </p>
            )}
            <p className="mt-2 text-[11.5px] leading-snug text-faint">
              Handles @Chairman, Synthesize, Consensus, Final Verdict and Send to Chairman. The Chairman weighs arguments — it does not count votes.
            </p>
          </div>

          {draft.participants.map((seat, i) => (
            <SeatEditor
              key={seat.id}
              seat={seat}
              isChair={draft.chairmanId === seat.id}
              provider={data.providers.find((p) => p.id === seat.providerId)}
              connection={connectionFor(seat, connections)}
              mockMode={data.mockMode}
              onChange={(next) => setDraft({ ...draft, participants: draft.participants.map((p, j) => (j === i ? next : p)) })}
              onSaveKey={async (key) => {
                // Errors propagate to the key editor, which shows them next to the field.
                await onSaveKey(seat.providerId as 'openai' | 'anthropic' | 'xai', key);
              }}
            />
          ))}
        </div>

        <div className="flex items-center gap-3 border-t border-line px-5 py-3.5">
          {error || (dirty && invalid) ? (
            <span role="alert" className="min-w-0 flex-1 text-[12px] text-danger">
              {error ?? invalid}
            </span>
          ) : (
            <span className="flex-1 text-[11.5px] text-faint">{dirty ? 'Unsaved changes' : 'Sign-ins and keys save immediately; seat changes on Save.'}</span>
          )}
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-[13px] text-muted hover:text-ink">
            Cancel
          </button>
          <button
            type="button"
            disabled={!dirty || saving || !!invalid}
            title={invalid ?? undefined}
            onClick={save}
            className="rounded-lg bg-ink px-3.5 py-1.5 text-[13px] font-medium text-bg hover:bg-white disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
