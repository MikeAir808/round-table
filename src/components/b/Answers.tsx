'use client';

/**
 * The Answers tab. Desktop: a rail listing every answer and two readable
 * panes side by side (one pane on narrower windows). Phones: overview cards,
 * then a full-answer view with Previous / Next and a model picker.
 */
import { ChevronLeft, ChevronRight, Layers, MessagesSquare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { TWO_PANES, useMediaQuery } from '@/hooks/useMediaQuery';
import type { QuestionView } from '@/lib/client/questions';
import { isInFlight } from '@/lib/client/view';
import { getParticipant } from '@/lib/council/defaults';
import { isUsable } from '@/lib/orchestration/references';
import type { Message } from '@/lib/types';
import { AnswerActions, AnswerBody, AnswerDetails, FollowUpBox, RetryControl } from './Answer';
import { useB } from './BContext';
import { authorName, excerpt, shownText } from './names';
import { accentStyle, LogoSlot, MessageBilling, Status, statusOf } from './ui';

/** Follow-ups and results that started from this answer, as links to their tabs. */
function Crumbs({ q, answer }: { q: QuestionView; answer: Message }) {
  const { showTab } = useB();
  const fu = q.followUps.filter((x) => x.request.parentMessageId === answer.id);
  const res = q.results.filter((x) => x.request.parentMessageId === answer.id);
  if (!fu.length && !res.length) return null;
  return (
    <div className="b-crumbs">
      {fu.length > 0 && (
        <button type="button" className="b-link" onClick={() => showTab('followups', fu[0].request.id)}>
          {fu.length} follow-up{fu.length === 1 ? '' : 's'} on this answer
        </button>
      )}
      {res.length > 0 && (
        <button type="button" className="b-link" onClick={() => showTab('combine', res[0].request.id)}>
          {res.length} result{res.length === 1 ? '' : 's'} about this answer
        </button>
      )}
    </div>
  );
}

/** Follow-up box state shared by a pane and the phone view: which answer it is for, and the button that opened it. */
function useFollow() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  return {
    open,
    start: (el: HTMLElement) => {
      opener.current = el;
      setOpen(true);
    },
    close: () => {
      setOpen(false);
      opener.current?.focus();
    },
    sent: () => setOpen(false),
  };
}

// ---------------------------------------------------------------------------
// Desktop
// ---------------------------------------------------------------------------

function Pane({ q, answer, side }: { q: QuestionView; answer: Message; side: string | null }) {
  const { settings } = useB();
  const follow = useFollow();
  const seat = getParticipant(settings, answer.participantId);
  const headId = `pane-${answer.id}`;
  return (
    <section className="b-pane" aria-labelledby={headId} style={accentStyle(seat?.accent)} id={`msg-${answer.id}`}>
      <div className="b-pane-head" style={{ boxShadow: 'inset 0 -2px 0 var(--c)' }}>
        <LogoSlot seatId={answer.participantId} name={authorName(answer)} size="lg" />
        <h2 className="name" id={headId}>
          {authorName(answer)}
          {side && <span className="sr-only-b"> (shown {side})</span>}
        </h2>
        <MessageBilling message={answer} seat={seat} />
        <Status message={answer} />
      </div>
      <div className="b-pane-body" tabIndex={0} aria-label={`${authorName(answer)}'s answer (scrollable)`}>
        <AnswerBody message={answer} />
        <Crumbs q={q} answer={answer} />
        <AnswerDetails message={answer} />
      </div>
      {follow.open && (
        <div className="b-fu-wrap">
          <FollowUpBox target={answer} onClose={follow.close} onSent={follow.sent} />
        </div>
      )}
      {isUsable(answer) && (
        <div className="b-pane-foot">
          <AnswerActions message={answer} followOpen={follow.open} onFollowUp={follow.start} />
        </div>
      )}
    </section>
  );
}

export function AnswersDesktop({ q }: { q: QuestionView }) {
  const { showTab } = useB();
  const two = useMediaQuery(TWO_PANES) && q.answers.length >= 2;
  const ids = q.answers.map((a) => a.id);
  const [shown, setShown] = useState<[string | null, string | null]>([ids[0] ?? null, ids[1] ?? null]);
  const [lastSet, setLastSet] = useState(0);
  // Answers arrive one by one: fill empty slots as they appear.
  useEffect(() => {
    setShown(([a, b]) => {
      const left = a && ids.includes(a) ? a : (ids.find((x) => x !== b) ?? null);
      const right = b && ids.includes(b) && b !== left ? b : (ids.find((x) => x !== left) ?? null);
      return left === a && right === b ? [a, b] : [left, right];
    });
  }, [ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = two ? shown : [shown[0], null];
  const pick = (id: string) => {
    if (!two) {
      setShown(([, b]) => [id, b === id ? shown[0] : b]);
      return;
    }
    if (visible.includes(id)) {
      document.getElementById(`msg-${id}`)?.querySelector<HTMLElement>('.b-pane-body')?.focus();
      return;
    }
    const slot = lastSet === 0 ? 1 : 0;
    setShown((s) => (slot === 0 ? [id, s[1]] : [s[0], id]));
    setLastSet(slot);
  };

  if (q.answers.length === 0) {
    return (
      <div className="b-scroll">
        <div className="b-col">
          <p className="b-empty">No model was asked to answer this question directly. Its result is in Combine &amp; challenge.</p>
          {q.results.length > 0 && (
            <button type="button" className="b-btn line sm" onClick={() => showTab('combine')}>
              <Layers size={15} aria-hidden /> Open Combine &amp; challenge
            </button>
          )}
        </div>
      </div>
    );
  }

  const panes = visible.filter((x): x is string => !!x).map((id) => q.answers.find((a) => a.id === id)!).filter(Boolean);
  return (
    <div className="b-split">
      <aside className="b-rail" aria-label="Answers to this question">
        <div className="rh">
          <span>
            {q.answers.length} answer{q.answers.length === 1 ? '' : 's'}
          </span>
          {q.answers.length > 1 && <span style={{ marginLeft: 'auto', fontWeight: 600 }}>{two ? 'Pick two to compare' : 'Pick one to read'}</span>}
        </div>
        <div className="list">
          {q.answers.map((a) => {
            const where = visible.indexOf(a.id);
            const st = statusOf(a);
            return (
              <button key={a.id} type="button" className="b-ritem" aria-pressed={where !== -1} onClick={() => pick(a.id)}>
                <LogoSlot seatId={a.participantId} name={authorName(a)} size="lg" />
                <span className="top">
                  <span className="nm">{authorName(a)}</span>
                  <Status message={a} />
                </span>
                <span className="ex">
                  {st.kind === 'failed'
                    ? `Didn't answer: ${a.error ?? 'the request failed'}. Open it to retry.`
                    : a.content.trim()
                      ? excerpt(a.content)
                      : isInFlight(a)
                        ? 'Not started writing yet.'
                        : 'No text.'}
                </span>
                {where !== -1 && <span className="inview">{two ? `Shown ${where === 0 ? 'left' : 'right'}` : 'Shown'}</span>}
              </button>
            );
          })}
          {q.results.length > 0 && (
            <button type="button" className="b-btn quiet sm" style={{ marginTop: 10, justifyContent: 'flex-start' }} onClick={() => showTab('combine')}>
              <Layers size={15} aria-hidden /> {q.results.length} result{q.results.length === 1 ? '' : 's'} in Combine &amp; challenge
            </button>
          )}
          {q.followUps.length > 0 && (
            <button type="button" className="b-btn quiet sm" style={{ justifyContent: 'flex-start' }} onClick={() => showTab('followups')}>
              <MessagesSquare size={15} aria-hidden /> {q.followUps.length} follow-up{q.followUps.length === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </aside>
      <div className="b-panes" style={{ ['--panes' as string]: panes.length }}>
        {panes.map((a, i) => (
          <Pane key={a.id} q={q} answer={a} side={two && panes.length > 1 ? (i === 0 ? 'left' : 'right') : null} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------

export function AnswersPhone({ q, detailId, setDetailId }: { q: QuestionView; detailId: string | null; setDetailId: (id: string | null) => void }) {
  const { settings, showTab } = useB();
  const follow = useFollow();
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<string | null>(null);
  const index = detailId ? q.answers.findIndex((a) => a.id === detailId) : -1;
  const answer = index >= 0 ? q.answers[index] : null;

  // Focus: the answer's heading when it opens or changes; its card when going back.
  useEffect(() => {
    if (answer) heading.current?.focus();
  }, [answer?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!answer && returnTo.current) {
      document.getElementById(`card-${returnTo.current}`)?.focus();
      returnTo.current = null;
    }
  }, [answer]);

  if (q.answers.length === 0) {
    return (
      <div className="b-pscroll">
        <p className="b-empty">No model was asked to answer this question directly.</p>
        {q.results.length > 0 && (
          <button type="button" className="b-btn line sm" onClick={() => showTab('combine')}>
            Open Combine
          </button>
        )}
      </div>
    );
  }

  if (!answer) {
    return (
      <div className="b-pscroll" aria-label="Answers to this question">
        {q.answers.map((a) => {
          const st = statusOf(a);
          if (st.kind === 'failed' || st.kind === 'stopped') {
            return (
              <div key={a.id} className="b-ovcard">
                <div className="h">
                  <LogoSlot seatId={a.participantId} name={authorName(a)} />
                  <span className="nm">{authorName(a)}</span>
                  <Status message={a} />
                </div>
                <div className="b-failbox" style={{ marginTop: 8, padding: '9px 11px', fontSize: 14 }}>
                  <span style={{ flex: '1 1 100%' }}>{st.kind === 'stopped' ? 'Stopped before it finished.' : shownText(a.error ?? 'The request failed.', settings)}</span>
                  <RetryControl message={a} />
                </div>
                <button id={`card-${a.id}`} type="button" className="b-link" style={{ marginTop: 8 }} onClick={() => setDetailId(a.id)}>
                  Open {authorName(a)}&apos;s answer
                </button>
              </div>
            );
          }
          return (
            <button key={a.id} id={`card-${a.id}`} type="button" className="b-ovcard tap" onClick={() => setDetailId(a.id)} aria-label={`Read ${authorName(a)}'s full answer (${st.text})`}>
              <span className="h">
                <LogoSlot seatId={a.participantId} name={authorName(a)} />
                <span className="nm">{authorName(a)}</span>
                <Status message={a} />
              </span>
              <span className="ex" style={{ display: '-webkit-box' }}>
                {a.content.trim() ? excerpt(a.content, 220) : 'Not started writing yet.'}
              </span>
              <span className="more" style={{ display: 'block' }}>
                Read full answer
              </span>
            </button>
          );
        })}
        {(q.results.length > 0 || q.followUps.length > 0) && (
          <p style={{ marginTop: 14, fontSize: 14, color: 'var(--color-ink-soft)' }}>
            {q.followUps.length > 0 && `${q.followUps.length} follow-up${q.followUps.length === 1 ? '' : 's'}. `}
            {q.results.length > 0 && `${q.results.length} result${q.results.length === 1 ? '' : 's'} in Combine.`}
          </p>
        )}
      </div>
    );
  }

  const prev = index > 0 ? q.answers[index - 1] : null;
  const next = index < q.answers.length - 1 ? q.answers[index + 1] : null;
  const seat = getParticipant(settings, answer.participantId);
  const go = (id: string) => {
    follow.sent();
    setDetailId(id);
  };
  return (
    <>
      <div className="b-detail-bar" role="toolbar" aria-label="Move between answers">
        <button
          type="button"
          className="b-icbtn"
          aria-label="Back to all answers"
          onClick={() => {
            returnTo.current = answer.id;
            setDetailId(null);
          }}
        >
          <ChevronLeft size={20} aria-hidden />
        </button>
        <label className="sr-only-b" htmlFor="b-answer-picker">
          Show the answer from
        </label>
        <select id="b-answer-picker" value={answer.id} onChange={(e) => go(e.target.value)}>
          {q.answers.map((a) => (
            <option key={a.id} value={a.id}>
              {authorName(a)} · {statusOf(a).text}
            </option>
          ))}
        </select>
        <span className="pos" aria-hidden>
          {index + 1} of {q.answers.length}
        </span>
        <button type="button" className="b-icbtn" disabled={!prev} aria-label={prev ? `Previous answer: ${authorName(prev)}` : 'No previous answer'} onClick={() => prev && go(prev.id)}>
          <ChevronLeft size={20} aria-hidden style={{ opacity: prev ? 1 : 0.35 }} />
        </button>
        <button type="button" className="b-icbtn" disabled={!next} aria-label={next ? `Next answer: ${authorName(next)}` : 'No next answer'} onClick={() => next && go(next.id)}>
          <ChevronRight size={20} aria-hidden style={{ opacity: next ? 1 : 0.35 }} />
        </button>
      </div>
      <div className="b-pscroll" style={{ padding: '14px 16px 20px', ...accentStyle(seat?.accent) }} id={`msg-${answer.id}`}>
        <div className="b-answer-head">
          <LogoSlot seatId={answer.participantId} name={authorName(answer)} size="lg" />
          <h2 className="name" ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
            {authorName(answer)}
            <span className="sr-only-b">, answer {index + 1} of {q.answers.length}</span>
          </h2>
          <Status message={answer} />
        </div>
        <div style={{ marginBottom: 12 }}>
          <MessageBilling message={answer} seat={seat} />
        </div>
        <AnswerBody message={answer} />
        <Crumbs q={q} answer={answer} />
        <AnswerDetails message={answer} />
        {isUsable(answer) && (
          <div className="b-answer-foot">
            <AnswerActions message={answer} followOpen={follow.open} onFollowUp={follow.start} />
          </div>
        )}
        {next && (
          <button type="button" className="b-btn line" style={{ width: '100%', marginTop: 16 }} onClick={() => go(next.id)}>
            Next answer: {authorName(next)} <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
      {follow.open && (
        <div className="b-dock">
          <FollowUpBox target={answer} onClose={follow.close} onSent={follow.sent} />
        </div>
      )}
    </>
  );
}
