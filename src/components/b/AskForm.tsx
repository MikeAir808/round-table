'use client';

/**
 * Concept B's ask form: the question, "Who should answer?" (Everyone available
 * or Choose models), the optional Chairman summary, and a summary of exactly
 * who will answer, how many requests that is and any paid-API use, before
 * anything is sent. Every number and name here comes from the real planner
 * (previewRecipients), so the form and the server cannot disagree.
 */
import { ArrowUp, Check } from 'lucide-react';
import { useId, useMemo, useRef, type KeyboardEvent } from 'react';
import { paidWarning, seatBilling } from '@/lib/client/billing';
import { seatLabel } from '@/lib/client/labels';
import { pickEveryone, pickerView, pickSelected, selectionForPlan, toggleChairman, toggleModel } from '@/lib/client/picker';
import { NO_LIVE_ACCESS, TOOL_SCOPE } from '@/lib/client/scope';
import { chairmanProblem, enabledParticipants, getChairman, getParticipant } from '@/lib/council/defaults';
import { BUSY_REASON } from '@/lib/orchestration/action-info';
import { NEARBY_CHARS, NEARBY_WINDOW } from '@/lib/orchestration/context';
import { findAnchor } from '@/lib/orchestration/plan';
import { isQuestion } from '@/lib/client/questions';
import { keepNotice } from '@/lib/client/notices';
import { describeSelection, previewRecipients, stripAddressing, typedRecipients, type RecipientSelection } from '@/lib/orchestration/recipients';
import { useB } from './BContext';
import { modKey, shownText } from './names';
import { accentStyle, ChairMark, listText, LogoSlot, Note, PaidNote, requestsText } from './ui';

export interface AskDraft {
  text: string;
  selection: RecipientSelection | null;
}

export function AskForm({
  draft,
  onDraft,
  conversationTitle,
  onNewConversation,
  onAsk,
}: {
  draft: AskDraft;
  onDraft: (d: AskDraft) => void;
  /** The open conversation the question joins, or null for a new one. */
  conversationTitle: string | null;
  onNewConversation: () => void;
  onAsk: (text: string, newRound: boolean) => void;
}) {
  const { settings, shown, mockMode, messages, busy, openSettings } = useB();
  const ids = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const inConversation = conversationTitle !== null;
  const history = inConversation ? messages : [];
  const callable = useMemo(() => enabledParticipants(settings).map((p) => p.id), [settings]);
  const chair = getChairman(settings);

  // The Chairman is an extra answer after two or more models; plan without it first to count the models.
  const planSel = selectionForPlan(draft.selection);
  const withoutChair = planSel ? { ...planSel, chairman: false } : null;
  const base = useMemo(
    () => previewRecipients({ text: draft.text, selection: withoutChair, parentMessageId: null, messages: history, settings, newQuestion: true }),
    [draft.text, JSON.stringify(withoutChair), history, settings], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const memberCount = base.recipients.filter((r) => !r.chairman).length;
  const canChair = !!chair && memberCount >= 2;
  const effectiveSel = planSel && planSel.chairman && !canChair ? { ...planSel, chairman: false } : planSel;
  const preview = useMemo(
    () => previewRecipients({ text: draft.text, selection: effectiveSel, parentMessageId: null, messages: history, settings, newQuestion: true }),
    [draft.text, JSON.stringify(effectiveSel), history, settings], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const view = pickerView(preview, draft.selection);
  const members = preview.recipients.filter((r) => !r.chairman);
  const chairAsked = preview.recipients.some((r) => r.chairman);
  const name = (id: string) => seatLabel(getParticipant(settings, id)?.displayName ?? id);

  const setSelection = (selection: RecipientSelection | null) => onDraft({ ...draft, selection });
  const seats = settings.participants.filter((p) => p.enabled);

  // ---- what blocks asking, in plain words ----
  const empty = !draft.text.trim();
  const blocked = busy
    ? BUSY_REASON
    : preview.conflict
      ? 'Choose recipients first (see above).'
      : preview.error
        ? shownText(preview.error, settings)
        : empty
          ? 'Type your question first.'
          : null;

  const paid = paidWarning(preview.recipients.map((r) => r.id), settings, mockMode);
  const askLabel = (() => {
    if (!preview.plan) return 'Ask';
    const n = members.length;
    const who = n === 0 ? 'the Chairman' : n === 1 ? name(members[0].id) : preview.everyone ? `everyone (${n})` : `${n} models`;
    return `Ask ${who}${chairAsked && n > 0 ? ' + Chairman' : ''}`;
  })();

  const submit = () => {
    if (blocked || !preview.plan) {
      textRef.current?.focus();
      return;
    }
    onAsk(preview.effectiveText, !!preview.newRound);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  // Radio group: arrow keys move between the two choices (and choose).
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  const choose = (i: number) => {
    if (i === 0) {
      if (callable.length) setSelection(pickEveryone(view, draft.selection));
    } else setSelection(pickSelected(view, draft.selection));
  };
  const onRadioKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = i === 0 ? 1 : 0;
    choose(next);
    radios.current[next]?.focus();
  };

  const summaryId = `${ids}-summary`;
  const paidId = `${ids}-paid`;
  const blockedId = `${ids}-blocked`;
  const chairName = chair ? seatLabel(chair.displayName) : null;
  // Is this a new round? (Two or more models answering independently.) If not, say so: the tools stay
  // on the earlier round, and a Chairman reads the discussion since then rather than only these answers.
  const roundPlanned = !!preview.plan?.stages[0]?.some((j) => j.mode === 'independent');
  const notRound = !!preview.plan && !preview.conflict && members.length >= 2 && !roundPlanned;
  const anchor = inConversation ? findAnchor(history) : null;
  const anchorNumber = anchor ? history.filter(isQuestion).findIndex((m) => m.id === anchor.id) + 1 : null;

  return (
    <div className="b-ask">
      <div className="inner">
        <h1>{inConversation ? 'Ask a new question' : 'Ask once, compare every answer'}</h1>
        <p className="lead">Each model answers on its own. You decide what happens next.</p>

        <label htmlFor={`${ids}-q`} className="sr-only-b">
          Your question
        </label>
        <textarea
          id={`${ids}-q`}
          ref={textRef}
          className="b-qfield"
          value={draft.text}
          placeholder="Type your question…"
          onChange={(e) => onDraft({ ...draft, text: e.target.value })}
          onKeyDown={onKeyDown}
          rows={3}
          aria-describedby={`${ids}-where`}
          data-focus-fallback=""
        />
        <div className="b-where" id={`${ids}-where`}>
          {inConversation ? (
            <>
              <span>
                Joins <b>“{conversationTitle}”</b>. {TOOL_SCOPE.ask.uses} Each also sees the {NEARBY_WINDOW} most recent messages here (follow-ups included), each cut to about {NEARBY_CHARS.toLocaleString('en-US')} characters.
              </span>
              <button type="button" className="b-link" onClick={onNewConversation}>
                Start a new conversation instead
              </button>
            </>
          ) : (
            <span>Starts a new conversation. {TOOL_SCOPE.ask.uses}</span>
          )}
          <span className="b-nolive">{NO_LIVE_ACCESS}</span>
        </div>

        <div className="b-sec-h">
          <h2 id={`${ids}-who`}>Who should answer?</h2>
          <div className="b-seg" role="radiogroup" aria-labelledby={`${ids}-who`}>
            {['Everyone available', 'Choose models'].map((label, i) => {
              const checked = (i === 0) === (view.mode === 'everyone');
              return (
                <button
                  key={label}
                  ref={(el) => {
                    radios.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  tabIndex={checked ? 0 : -1}
                  aria-disabled={i === 0 && callable.length === 0 ? true : undefined}
                  onClick={() => choose(i)}
                  onKeyDown={(e) => onRadioKey(e, i)}
                >
                  {i === 0 ? `${label} (${callable.length})` : label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="b-tiles" role="group" aria-label="Models">
          {seats.map((p) => {
            const reason = settings.unavailable?.[p.id] ?? null;
            const on = !reason && (view.mode === 'everyone' ? callable.includes(p.id) : view.shown.members.includes(p.id));
            const bill = seatBilling(p);
            const nameId = `${ids}-${p.id}-n`;
            const descId = `${ids}-${p.id}-d`;
            return (
              <div key={p.id} className="b-tile-wrap" style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <button
                  type="button"
                  role="checkbox"
                  className="b-tile"
                  style={accentStyle(p.accent)}
                  aria-checked={on}
                  aria-disabled={reason ? true : undefined}
                  aria-labelledby={nameId}
                  aria-describedby={descId}
                  onClick={() => {
                    if (reason) return;
                    setSelection(toggleModel(view, p.id, callable));
                  }}
                >
                  <span className="row1">
                    <LogoSlot seatId={p.id} name={seatLabel(p.displayName)} size="lg" />
                    <span className="nm" id={nameId}>
                      {seatLabel(p.displayName)}
                    </span>
                    <span className={`b-box ${on ? 'on' : reason ? 'na' : ''}`} aria-hidden>
                      {on && <Check size={13} strokeWidth={3.2} />}
                    </span>
                  </span>
                  <span className="ds" id={descId}>
                    {reason ? (
                      <>
                        <span className="na">Not connected</span>
                        <br />
                        {shownText(reason, settings)}
                      </>
                    ) : bill.paid ? (
                      <>
                        <span className="b-bill paid">Paid API</span>
                        <br />
                        {bill.long}
                      </>
                    ) : p.providerId === 'openai' ? (
                      `${bill.short}. Not the paid OpenAI API.`
                    ) : (
                      bill.short
                    )}
                  </span>
                </button>
                {reason && (
                  <button type="button" className="b-link" style={{ alignSelf: 'flex-start', fontSize: 13.5 }} onClick={(e) => openSettings(e.currentTarget)}>
                    Connect {seatLabel(p.displayName)} in Settings
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          role="switch"
          className="b-chaircard"
          aria-checked={canChair && view.shown.chairman}
          aria-disabled={!canChair ? true : undefined}
          aria-labelledby={`${ids}-chair-t`}
          aria-describedby={`${ids}-chair-d`}
          onClick={() => canChair && setSelection(toggleChairman(view))}
        >
          <ChairMark size="lg" />
          <span>
            <span className="t" id={`${ids}-chair-t`} style={{ display: 'block' }}>
              Add a Chairman summary <span style={{ color: 'var(--color-muted)', fontWeight: 600 }}>(optional)</span>
            </span>
            <span className="d" id={`${ids}-chair-d`} style={{ display: 'block' }}>
              {!chair
                ? shownText(chairmanProblem(settings), settings)
                : !canChair
                  ? `Available when two or more models answer. ${chairName} would then read their answers and write one summary.`
                  : notRound
                    ? `After they answer, ${chairName} reads their answers together with the discussion since ${anchorNumber ? `question ${anchorNumber}` : 'the start of this conversation'}, and writes one summary. +1 request.`
                    : `After they answer, ${chairName} reads this question's answers and writes one summary. One extra answer, not another send. +1 request.`}
              {chair && seatBilling(chair).paid && canChair && <> {' '}<span className="b-paidtag">Paid API</span></>}
            </span>
          </span>
          <span className={`b-switch ${canChair && view.shown.chairman ? 'on' : ''}`} aria-hidden />
        </button>

        {preview.conflict && (
          <div className="b-conflict" role="alert">
            <span>
              Your message @mentions <b>{describeSelection(preview.conflict.typed, shown)}</b>, but{' '}
              {preview.nobody || (preview.conflict.picked.members.length === 0 && !preview.conflict.picked.everyone) ? (
                <>no model is ticked</>
              ) : (
                <>
                  you picked <b>{describeSelection(preview.conflict.picked, shown)}</b>
                </>
              )}
              . Nothing is sent until you choose one.
            </span>
            <div className="acts">
              <button type="button" className="b-btn line sm" onClick={() => setSelection(null)}>
                Use my @mention
              </button>
              <button type="button" className="b-btn line sm" onClick={() => onDraft({ ...draft, text: stripAddressing(draft.text, settings) })}>
                Remove the @mention
              </button>
            </div>
          </div>
        )}
        {notRound && (
          <div style={{ marginTop: 12 }}>
            <Note>
              This won&apos;t start a new round of independent answers, because it{' '}
              {preview.source === 'mentions' ? 'addresses the models with typed @mentions' : 'refers to earlier answers'}.{' '}
              {anchorNumber ? `Combine & challenge will keep working on question ${anchorNumber}.` : 'Combine & challenge needs a round first.'}
              {preview.source === 'mentions' ? ' To start a round, remove the @mentions and tick the models instead.' : ''}
            </Note>
          </div>
        )}
        {preview.plan?.notices.filter((n) => keepNotice(n, settings, typedRecipients(draft.text, settings)?.members ?? [])).map((n) => (
          <div key={n} style={{ marginTop: 12 }}>
            <Note warn>{shownText(n, settings)}</Note>
          </div>
        ))}

        <div className="b-askbar">
          <div className="left">
            <div className="who" id={summaryId} aria-live="polite">
              {preview.conflict ? (
                <>
                  <b>Not sent yet:</b> choose between your @mention and the ticked models (above).
                </>
              ) : preview.plan ? (
                <>
                  <b>{requestsText(preview.requests)}:</b>{' '}
                  {listText(members.map((r) => name(r.id)))}
                  {chairAsked ? `${members.length ? ', then ' : ''}the Chairman (${chairName})` : ''}.
                </>
              ) : (
                <>
                  <b>0 requests.</b> Nobody is asked yet.
                </>
              )}
            </div>
            <PaidNote text={preview.plan && !preview.conflict ? paid : null} small id={paidId} />
            {blocked && !empty && (
              <span className="hint" id={blockedId} style={{ color: 'var(--color-ink-soft)' }}>
                {blocked}
              </span>
            )}
            {empty && !busy && <span className="hint">Type your question first.</span>}
            {(!blocked || empty) && <span className="hint kbd">Press {modKey()}+Enter to ask.</span>}
          </div>
          <button
            type="button"
            className="b-btn primary"
            aria-disabled={blocked ? true : undefined}
            aria-describedby={[summaryId, paid ? paidId : null, blocked && !empty ? blockedId : null].filter(Boolean).join(' ')}
            onClick={submit}
          >
            {askLabel} <ArrowUp size={16} strokeWidth={2.4} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
