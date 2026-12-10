'use client';

/**
 * One answer, wherever it is shown (a pane, the phone's full-answer view, a
 * follow-up or a tool result): its text, what happened if it failed, the
 * actions you can take on it, and what was sent to the model. Every action
 * says how many requests it makes and, before you choose it, whether any of
 * them would be billed to a paid API key.
 */
import { ChevronDown, Copy, CornerDownRight, RotateCw } from 'lucide-react';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { paidWarning, seatBilling } from '@/lib/client/billing';
import { seatLabel } from '@/lib/client/labels';
import { sentView } from '@/lib/client/sentRecord';
import { TOOL_SCOPE } from '@/lib/client/scope';
import { CHAIRMAN_BUDGET_CHARS, NEARBY_WINDOW } from '@/lib/orchestration/context';
import { auditCoverage } from '@/lib/client/auditView';
import { clockTime, fullTime, isInFlight, MODE_LABEL } from '@/lib/client/view';
import { getParticipant } from '@/lib/council/defaults';
import { BUSY_REASON, describeAuditRetry, describeResponseActions, type AuditRetryDescription, type ResponseActionItem } from '@/lib/orchestration/action-info';
import { isUsable } from '@/lib/orchestration/references';
import { keepNotice } from '@/lib/client/notices';
import { previewRecipients, typedRecipients } from '@/lib/orchestration/recipients';
import type { Message } from '@/lib/types';
import { Markdown } from '../Markdown';
import { Menu, type MenuItem } from '../Menu';
import { useB } from './BContext';
import { authorName, authorTitle, excerpt, modKey, shownText } from './names';
import { listText, MessageBilling, Note, PaidNote, requestsText, Status, Who } from './ui';

// ---------------------------------------------------------------------------
// Text, failure and details
// ---------------------------------------------------------------------------

export function AnswerBody({ message }: { message: Message }) {
  const running = isInFlight(message);
  return (
    <>
      {message.content.trim() ? (
        <Markdown text={message.content} streaming={running} />
      ) : running ? (
        <p className="b-empty" style={{ padding: '4px 0' }}>
          {message.status === 'waiting' ? `Waiting for ${authorName(message)} to start…` : `${authorName(message)} is thinking…`}
        </p>
      ) : null}
      {message.status === 'error' && <Failure message={message} />}
      {message.status === 'cancelled' && <Failure message={message} stopped />}
    </>
  );
}

function Failure({ message, stopped = false }: { message: Message; stopped?: boolean }) {
  const { settings } = useB();
  return (
    <div className="b-failbox" style={{ marginTop: message.content.trim() ? 16 : 0 }}>
      <span style={{ flex: '1 1 260px' }}>
        {stopped ? (
          <>
            <b>Stopped</b> before it finished{message.content.trim() ? '; what arrived is shown above' : ''}.
          </>
        ) : (
          <>
            <b>Didn&apos;t answer.</b> {shownText(message.error ?? 'The request failed.', settings)}
          </>
        )}
      </span>
      <RetryControl message={message} />
    </div>
  );
}

/** Retry one answer: 1 request, with the paid-API warning beside the button when it applies. */
export function RetryControl({ message }: { message: Message }) {
  const { settings, messages, mockMode, busy, retry } = useB();
  const seat = getParticipant(settings, message.participantId);
  const unavailable = seat ? (settings.unavailable?.[seat.id] ?? (!seat.enabled ? 'Switched off in Settings.' : null)) : 'This model is no longer in your settings.';
  // The server refuses to turn a plan answer into a paid one on Retry; say so here instead of offering it.
  const wouldTurnPaid = !mockMode && seat?.billing === 'api' && message.billing === 'plan';
  const paid = seat ? paidWarning([seat.id], settings, mockMode) : null;
  // A Red Team audit is checked against the answers as they are now, before anything is sent (rc.3).
  const audit = useMemo(() => describeAuditRetry(message, messages, settings), [message, messages, settings]);
  const ids = useId();
  if (!message.job) return null;
  const reason = busy ? BUSY_REASON : unavailable ? `${seatLabel(seat?.displayName ?? '')} can't be retried right now: ${unavailable}` : null;
  if (wouldTurnPaid) {
    return (
      <span style={{ fontSize: 13.5 }}>
        {seatLabel(seat!.displayName)} is now set to Paid API, so a retry would be billed to your API key. Ask again instead if that is what you want.
      </span>
    );
  }
  if (audit && !reason) return <AuditRetryChoices message={message} audit={audit} paid={paid} />;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 220px', alignItems: 'flex-start' }}>
      <button
        type="button"
        className="b-btn line sm"
        aria-disabled={reason ? true : undefined}
        aria-describedby={[`${ids}-r`, paid ? `${ids}-p` : null].filter(Boolean).join(' ')}
        onClick={() => !reason && retry(message)}
      >
        <RotateCw size={14} aria-hidden /> Retry {authorName(message)}
      </button>
      <span id={`${ids}-r`} style={{ fontSize: 13, color: 'var(--color-ink-soft)' }}>
        {reason ?? `1 request${seat && !seatBilling(seat).paid ? `, on ${seatBilling(seat).short.replace(/^Your/, 'your')}` : ''}. ${TOOL_SCOPE.retry.uses}`}
      </span>
      <PaidNote text={reason ? null : paid} small id={`${ids}-p`} />
    </span>
  );
}

/**
 * A Retry of an audit that can no longer be sent as it was asked for (complete): why, and the
 * choices. Nothing is sent until you pick one; until then the result and its record stay.
 */
function AuditRetryChoices({ message, audit, paid }: { message: Message; audit: AuditRetryDescription; paid: string | null }) {
  const { settings, retry, act } = useB();
  const ids = useId();
  const describedBy = [`${ids}-why`, paid ? `${ids}-p` : null].filter(Boolean).join(' ');
  return (
    <div className="b-retrychoices">
      <Note warn id={`${ids}-why`}>
        <span>
          <b>Can&apos;t retry it as it was.</b> {shownText(audit.problem, settings)}
          {audit.partial.possible && (
            <span className="b-retrypreview">
              {audit.partial.lines.map((l) => (
                <span key={l}>{shownText(l, settings)}</span>
              ))}
            </span>
          )}
        </span>
      </Note>
      <PaidNote text={paid} small id={`${ids}-p`} />
      <div className="act">
        {audit.partial.possible && (
          <button type="button" className="b-btn line sm" aria-describedby={describedBy} onClick={() => retry(message, { coverage: 'partial' })}>
            {shownText(audit.partial.button, settings)}
          </button>
        )}
        {audit.separate.possible && audit.separate.action && (
          <button type="button" className="b-btn line sm" aria-describedby={describedBy} onClick={() => act(audit.separate.action!)}>
            Audit each answer separately instead ({requestsText(audit.separate.requests)}, each complete
            {audit.separate.leavesOutCritiques ? ', without the earlier critiques' : ''}; this result stays)
          </button>
        )}
      </div>
      {!audit.partial.possible && audit.partial.reason && <span className="w">{shownText(audit.partial.reason, settings)}</span>}
    </div>
  );
}

/** What this answer was: who, when, how it was paid for, and what was sent to the model, as recorded at the time. */
export function AnswerDetails({ message }: { message: Message }) {
  const { messagesById } = useB();
  const [open, setOpen] = useState(false);
  const view = useMemo(() => (open ? sentView(message, messagesById) : null), [open, message, messagesById]);
  if (isInFlight(message)) return null;
  const paidBy =
    message.billing === 'mock'
      ? 'Nothing. Simulated answer.'
      : message.billing === 'api'
        ? 'Paid API key (billed separately)'
        : message.billing === 'plan' && message.providerId
          ? `Your ${message.providerId === 'openai' ? 'ChatGPT' : message.providerId === 'anthropic' ? 'Claude' : 'Grok'} plan (counts toward its usage limits)`
          : 'Unknown';
  const n = (x: number) => x.toLocaleString('en-US');
  const who = (m: Message | null, id: string) => (!m ? 'A message' : m.authorType === 'user' ? (id === message.requestMessageId ? 'Your request' : 'You') : authorTitle(m));
  const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
  return (
    <details className="b-details" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Details: what was sent to {authorName(message)}</summary>
      <dl>
        <dt>Model</dt>
        <dd>{message.modelId ?? 'Unknown'}</dd>
        <dt>Paid by</dt>
        <dd>{paidBy}</dd>
        <dt>Asked</dt>
        <dd>{fullTime(message.createdAt)}</dd>
        {message.latencyMs != null && (
          <>
            <dt>Took</dt>
            <dd>{(message.latencyMs / 1000).toFixed(1)} s</dd>
          </>
        )}
      </dl>
      {view?.recorded && view.rows.length > 0 && (
        <>
          <p style={{ marginTop: 10 }}>
            Recorded when it was sent: {plural(view.rows.length, 'earlier message')}
            {view.rows.some((r) => r.sent < r.total) ? `, ${view.rows.filter((r) => r.sent < r.total).length} of them cut to a limit` : ', each complete'}.
          </p>
          <ul>
            {view.rows.map((r) => (
              <li key={r.id}>
                <span className="who">{who(r.message, r.id)}</span>
                {r.sent < r.total ? (
                  <span style={{ color: 'var(--color-gold-2)', flex: 'none' }}>
                    first {n(r.sent)} of {n(r.total)} characters
                  </span>
                ) : (
                  <span style={{ color: 'var(--color-muted)', flex: 'none' }}>complete</span>
                )}
                {r.state === 'same' && r.message && <span className="sn">{excerpt(r.message.content, 140)}</span>}
                {r.state === 'replaced' && <span className="sn">replaced since (Retry); the text sent then isn&apos;t kept</span>}
                {r.state === 'gone' && <span className="sn">no longer in this conversation</span>}
              </li>
            ))}
          </ul>
          {view.omitted.length > 0 && (
            <p style={{ marginTop: 8 }}>
              {plural(view.omitted.length, 'older message')} {view.omitted.length === 1 ? 'was' : 'were'} left out by the Chairman&apos;s limit of about{' '}
              {n(CHAIRMAN_BUDGET_CHARS)} characters: {view.omitted.map((o) => who(o.message, o.id)).join(', ')}.
            </p>
          )}
        </>
      )}
      {view && !view.recorded && view.ids.length > 0 && (
        <p style={{ marginTop: 10 }}>
          <b>Not recorded.</b> This answer was made before Round Table kept a record of what was sent (or it has changed since). It included{' '}
          {plural(view.ids.length, 'earlier message')}; how much of each was sent, and which version, was not recorded.
        </p>
      )}
    </details>
  );
}

// ---------------------------------------------------------------------------
// Actions under an answer
// ---------------------------------------------------------------------------

/** Follow up / Copy / More (Critique, Red Team this answer, Send to the Chairman). */
export function AnswerActions({ message, onFollowUp, followOpen }: { message: Message; onFollowUp: (opener: HTMLElement) => void; followOpen: boolean }) {
  const { settings, messages, mockMode, busy, act, notify } = useB();
  const usable = isUsable(message);
  const actions = useMemo(() => (usable ? describeResponseActions(message, messages, settings, busy) : null), [usable, message, messages, settings, busy]);
  if (!usable || !actions) return null;

  const item = (a: ResponseActionItem, label: string, scope: string): MenuItem => {
    const who = listText(a.recipients.map((r) => (r.chairman ? `the Chairman (${seatLabel(r.name)})` : seatLabel(r.name))));
    return {
      label,
      description: a.available ? `Asks ${who}. ${requestsText(a.requests)}. ${scope}` : shownText(a.reason ?? 'Not available right now.', settings),
      warning: a.available ? paidWarning(a.recipients.map((r) => r.id), settings, mockMode) : null,
      disabled: !a.available,
      onSelect: () => act(a.action),
    };
  };
  const items: MenuItem[] = [
    { type: 'heading', label: 'Critique this answer' },
    ...actions.critique.map((a) => item(a, a.key === 'critique-all' ? 'All other models' : `By ${shownText(a.label, settings)}`, TOOL_SCOPE.critique.uses)),
    { type: 'divider' },
    item(actions.redteam[0], 'Red Team this answer', TOOL_SCOPE['redteam-answer'].uses),
    ...(message.role === 'chairman' ? [] : [item(actions.chairman, 'Send to the Chairman for review', TOOL_SCOPE['chairman-review'].uses)]),
  ];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      notify('info', `Copied ${authorName(message)}'s answer.`);
    } catch {
      notify('error', 'Copying is not available in this browser.');
    }
  };

  return (
    <>
      <button
        type="button"
        className="b-reply"
        aria-expanded={followOpen}
        onClick={(e) => onFollowUp(e.currentTarget)}
        aria-label={`Follow up with ${authorName(message)} about this answer`}
      >
        <CornerDownRight size={15} aria-hidden /> Follow up with {authorName(message)}
      </button>
      <button type="button" className="b-ghost" onClick={copy} aria-label={`Copy ${authorName(message)}'s answer`}>
        <Copy size={15} aria-hidden /> Copy
      </button>
      <Menu
        label={`More actions on ${authorName(message)}'s answer`}
        align="left"
        items={items}
        trigger={({ toggle, triggerProps }) => (
          <button type="button" className="b-ghost" onClick={toggle} {...triggerProps} aria-label={`More actions on ${authorName(message)}'s answer: critique, Red Team, Chairman`}>
            More <ChevronDown size={14} aria-hidden />
          </button>
        )}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Follow-up box
// ---------------------------------------------------------------------------

export function FollowUpBox({ target, onClose, onSent }: { target: Message; onClose: () => void; onSent?: () => void }) {
  const { settings, messages, mockMode, busy, followUp } = useB();
  const [text, setText] = useState('');
  const ids = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const preview = useMemo(
    () => previewRecipients({ text, selection: null, parentMessageId: target.id, messages, settings }),
    [text, target.id, messages, settings],
  );
  const members = preview.recipients;
  const names = members.map((r) => (r.chairman ? `the Chairman (${seatLabel(getParticipant(settings, r.id)?.displayName)})` : seatLabel(getParticipant(settings, r.id)?.displayName)));
  const onlyAuthor = members.length === 1 && members[0].id === target.participantId && !members[0].chairman;
  const paid = paidWarning(members.map((r) => r.id), settings, mockMode);
  const empty = !text.trim();
  const blocked = busy ? BUSY_REASON : preview.conflict ? 'Choose who should answer.' : preview.error ? shownText(preview.error, settings) : null;
  const seat = getParticipant(settings, members[0]?.id);

  const send = async () => {
    if (empty || blocked || !preview.plan) {
      ref.current?.focus();
      return;
    }
    const value = preview.effectiveText;
    setText('');
    await followUp(target, value);
    onSent?.();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && !text.trim()) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const label = members.length === 1 ? `Ask ${names[0]}` : `Ask ${members.length} models`;

  return (
    <div className="b-fu" role="group" aria-labelledby={`${ids}-to`}>
      <div className="to" id={`${ids}-to`}>
        <CornerDownRight size={15} aria-hidden />
        {onlyAuthor ? (
          <span>
            Follow up with <b style={{ color: 'var(--color-ink)' }}>{names[0]} only</b>, its answer attached
          </span>
        ) : (
          <span>
            To <b style={{ color: 'var(--color-ink)' }}>{listText(names) || 'nobody yet'}</b>, with {authorName(target)}&apos;s answer attached
          </span>
        )}
      </div>
      <textarea
        ref={ref}
        autoFocus
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={`Ask ${authorName(target)} a follow-up…`}
        aria-label={`Follow-up to ${authorName(target)}`}
        aria-describedby={`${ids}-reqs ${ids}-scope${paid ? ` ${ids}-paid` : ''}`}
      />
      <div className="extra">
        {preview.plan?.notices
          .filter((n) => keepNotice(n, settings, typedRecipients(text, settings)?.members ?? []))
          .map((n) => (
            <Note key={n} warn>
              {shownText(n, settings)}
            </Note>
          ))}
        <PaidNote text={preview.plan ? paid : null} small id={`${ids}-paid`} />
        <div id={`${ids}-scope`} style={{ fontSize: 13, color: 'var(--color-muted)' }}>
          {members.length
            ? `${members.length === 1 ? `Only ${names[0]} answers` : `Only ${listText(names)} answer`} now. Your follow-up and the reply stay in this conversation: later questions and tools can include them among the ${NEARBY_WINDOW} recent messages they receive.`
            : null}
        </div>
      </div>
      <div className="bar">
        <span className="reqs" id={`${ids}-reqs`}>
          {blocked ? (
            blocked
          ) : (
            <>
              <b style={{ color: 'var(--color-ink)' }}>{requestsText(preview.requests)}</b>
              {seat && preview.requests === 1 ? `, ${seatBilling(seat).paid ? 'paid API' : `on ${seatBilling(seat).short.replace(/^Your/, 'your')}`}` : ''}.{' '}
              <span className="kbd">{modKey()}+Enter sends.</span>
            </>
          )}
        </span>
        <button type="button" className="b-btn quiet sm" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="b-btn primary sm" aria-disabled={empty || blocked ? true : undefined} onClick={send}>
          {label}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cards (follow-ups and results)
// ---------------------------------------------------------------------------

/** An answer as a card: used for replies to follow-ups and for tool results. */
export function ResponseCard({ message, extraHead }: { message: Message; extraHead?: ReactNode }) {
  const { settings, messagesById } = useB();
  const [follow, setFollow] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  // A Red Team audit says what it covered, from the record kept when it was sent.
  const audit = useMemo(() => auditCoverage(message, messagesById), [message, messagesById]);
  const kind = audit
    ? audit.label
    : message.role === 'chairman' && message.mode !== 'chairman'
      ? MODE_LABEL[message.mode]
      : message.mode === 'directed'
        ? null
        : MODE_LABEL[message.mode];
  const close = () => {
    setFollow(false);
    opener.current?.focus();
  };
  return (
    <article className="b-card b-answer" id={`msg-${message.id}`} aria-label={`${authorTitle(message)}${kind ? `, ${kind}` : ''}`}>
      <div className="b-answer-head">
        <Who message={message} />
        <span className="name">{authorTitle(message)}</span>
        {kind && <span className="kind">{kind}</span>}
        {extraHead}
        <MessageBilling message={message} seat={getParticipant(settings, message.participantId)} />
        <Status message={message} />
      </div>
      {audit && (
        <div className={`b-auditcov ${audit.state}`}>
          {audit.lines.map((l) => (
            <p key={l}>{shownText(l, settings)}</p>
          ))}
        </div>
      )}
      <AnswerBody message={message} />
      <AnswerDetails message={message} />
      {isUsable(message) && (
        <div className="b-answer-foot">
          <AnswerActions
            message={message}
            followOpen={follow}
            onFollowUp={(el) => {
              opener.current = el;
              setFollow(true);
            }}
          />
        </div>
      )}
      {follow && (
        <div style={{ marginTop: 10, marginBottom: 10 }}>
          <FollowUpBox target={message} onClose={close} onSent={() => setFollow(false)} />
        </div>
      )}
    </article>
  );
}

/** Your follow-up (or the tool you started) and what came back. */
export function ExchangeView({
  request,
  responses,
  title,
  showRequest = request.mode === 'user',
}: {
  request: Message;
  responses: Message[];
  title: ReactNode;
  showRequest?: boolean;
}) {
  return (
    <section className="b-exchange" id={`msg-${request.id}`} tabIndex={-1} aria-label={typeof title === 'string' ? title : undefined}>
      <div className="b-youmeta">
        {title}
        <span>· {clockTime(request.createdAt)}</span>
      </div>
      {showRequest && <div className="b-youmsg">{request.content}</div>}
      {responses.length === 0 && <p className="b-empty">Nothing came back for this one.</p>}
      {responses.map((r) => (
        <ResponseCard key={r.id} message={r} />
      ))}
    </section>
  );
}
