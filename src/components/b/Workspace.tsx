'use client';

/**
 * One question: its header, the three tabs (Answers, Follow-ups, Combine &
 * challenge), the run bar with Stop, and the tab content. Desktop shows the
 * tabs at the top; phones show them as a bottom bar.
 */
import { ChevronDown, Layers, MessagesSquare, Columns2, Square } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { QuestionView } from '@/lib/client/questions';
import { clockTime, isInFlight } from '@/lib/client/view';
import { Menu, type MenuItem } from '../Menu';
import { AnswersDesktop, AnswersPhone } from './Answers';
import { useB, type Tab } from './BContext';
import { authorName, authorTitle, excerpt, questionText } from './names';
import { CombinePanel, FollowUpsPanel } from './Panels';
import { listText } from './ui';

export const TAB_LABEL: Record<Tab, string> = { answers: 'Answers', followups: 'Follow-ups', combine: 'Combine & challenge' };
const TAB_SHORT: Record<Tab, string> = { answers: 'Answers', followups: 'Follow-ups', combine: 'Combine' };
const TABS: Tab[] = ['answers', 'followups', 'combine'];

/** Who is still writing, and a clearly labelled Stop. Shown whenever this conversation is busy. */
export function RunBar({ current }: { current: QuestionView | null }) {
  const { busy, messages, questions, stop, openQuestion, runningElsewhere, openConversation, stopConversation } = useB();
  const ids = useId();
  const [stopping, setStopping] = useState(false);
  if (!busy) {
    if (stopping) setStopping(false); // reset for the next run (allowed during render)
    return null;
  }
  if (runningElsewhere) {
    return (
      <div className="b-runbar" role="status" aria-live="polite">
        <span className="b-status writing" aria-hidden>
          <span className="b-dot pulse" />
        </span>
        <span className="txt">
          <b>Answers are still arriving in another conversation.</b> Asking and the tools wait until they finish.
        </span>
        <button type="button" className="b-btn quiet sm" onClick={() => openConversation(runningElsewhere)}>
          Show it
        </button>
        <button type="button" className="b-btn stop sm" aria-describedby={`${ids}-stop`} onClick={() => stopConversation(runningElsewhere)}>
          <Square size={11} fill="currentColor" aria-hidden /> Stop
        </button>
        <span id={`${ids}-stop`} className="sr-only-b">
          Stops every answer still being written in that conversation. What has arrived so far is kept.
        </span>
      </div>
    );
  }
  const inflight = messages.filter(isInFlight);
  const owner = inflight.length ? questions.find((q) => [q.question, ...q.answers, ...q.followUps.flatMap((x) => [x.request, ...x.responses]), ...q.results.flatMap((x) => [x.request, ...x.responses])].some((m) => m.id === inflight[0].id)) : null;
  const writing = inflight.filter((m) => m.status === 'responding' || m.status === 'thinking').map(authorTitle);
  const waiting = inflight.filter((m) => m.status === 'waiting').map(authorTitle);
  let text = 'Sending…';
  if (current && owner?.question.id === current.question.id && current.answers.some(isInFlight)) {
    const done = current.answers.filter((a) => !isInFlight(a)).length;
    text = `${done} of ${current.answers.length} answers finished.`;
  } else if (owner && current && owner.question.id !== current.question.id) {
    text = `Answers are still arriving for question ${owner.number}.`;
  } else if (inflight.length) text = '';
  const parts = [writing.length ? `${listText(writing)} ${writing.length === 1 ? 'is' : 'are'} writing.` : '', waiting.length ? `Waiting for ${listText(waiting)}.` : ''].filter(Boolean);
  return (
    <div className="b-runbar" role="status" aria-live="polite">
      <span className="b-status writing" aria-hidden>
        <span className="b-dot pulse" />
      </span>
      <span className="txt">
        {text && <b>{text} </b>}
        {parts.join(' ')}
      </span>
      {owner && current && owner.question.id !== current.question.id && (
        <button type="button" className="b-btn quiet sm" onClick={() => openQuestion(owner.question.id)}>
          Show
        </button>
      )}
      <button
        type="button"
        className="b-btn stop sm"
        aria-describedby={`${ids}-stop`}
        onClick={() => {
          setStopping(true);
          stop();
        }}
      >
        <Square size={11} fill="currentColor" aria-hidden /> {stopping ? 'Stopping…' : 'Stop'}
      </button>
      <span id={`${ids}-stop`} className="sr-only-b">
        Stops every answer still being written in this conversation. What has arrived so far is kept.
      </span>
    </div>
  );
}

/** The menu of this conversation's questions (desktop top bar and the phone question bar). */
export function QuestionMenu({ current, compact = false }: { current: QuestionView | null; compact?: boolean }) {
  const { questions, settings, openQuestion } = useB();
  if (!questions.length) return null;
  const items: MenuItem[] = [
    { type: 'heading', label: 'Questions in this conversation' },
    ...[...questions].reverse().map((q) => ({
      label: `${q.number}. ${excerpt(questionText(q.question, settings), 90)}`,
      description: `${q.answers.length} answer${q.answers.length === 1 ? '' : 's'}${q.followUps.length ? ` · ${q.followUps.length} follow-up${q.followUps.length === 1 ? '' : 's'}` : ''}${q.results.length ? ` · ${q.results.length} result${q.results.length === 1 ? '' : 's'}` : ''} · ${clockTime(q.question.createdAt)}${current?.question.id === q.question.id ? ' · showing now' : ''}`,
      onSelect: () => openQuestion(q.question.id, 'answers', { focusHeading: true }),
    })),
  ];
  return (
    <Menu
      label="Questions in this conversation"
      items={items}
      align={compact ? 'right' : 'left'}
      className={compact ? undefined : 'b-qmenu'}
      trigger={({ toggle, triggerProps }) =>
        compact ? (
          <button type="button" className="b-btn line sm" onClick={toggle} {...triggerProps} aria-label={`Switch question (${questions.length} in this conversation)`}>
            Questions <ChevronDown size={14} aria-hidden />
          </button>
        ) : (
          <button type="button" className="b-qswitch" onClick={toggle} {...triggerProps} aria-label={`Switch question. ${current ? `Showing question ${current.number} of ${questions.length}` : `${questions.length} questions`}`}>
            <span className="n">{current ? `Question ${current.number} of ${questions.length}` : `${questions.length} question${questions.length === 1 ? '' : 's'}`}</span>
            <span className="t">{current ? questionText(current.question, settings) : 'Choose a question'}</span>
            <ChevronDown size={16} aria-hidden />
          </button>
        )
      }
    />
  );
}

function useTabs(tab: Tab, setTab: (t: Tab) => void) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.indexOf(tab);
    const to = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(TABS[to]);
    refs.current[TABS[to]]?.focus();
  };
  return { refs, onKeyDown };
}

export function Workspace({
  q,
  tab,
  setTab,
  wide,
  phoneDetail,
  setPhoneDetail,
}: {
  q: QuestionView;
  tab: Tab;
  setTab: (t: Tab) => void;
  wide: boolean;
  phoneDetail: string | null;
  setPhoneDetail: (id: string | null) => void;
}) {
  const { settings, questions } = useB();
  const { refs, onKeyDown } = useTabs(tab, setTab);
  const [full, setFull] = useState(false);
  const counts: Record<Tab, number> = { answers: q.answers.length, followups: q.followUps.length, combine: q.results.length };
  const text = questionText(q.question, settings);
  const askedNames = q.answers.map(authorName);
  const chairAsked = q.results.some((r) => r.request.id === q.question.id);
  const long = text.length > 180;

  const tabButton = (t: Tab, phone: boolean) => (
    <button
      key={t}
      ref={(el) => {
        refs.current[t] = el;
      }}
      type="button"
      role="tab"
      id={`tab-${t}`}
      aria-selected={tab === t}
      aria-controls="b-tabpanel"
      tabIndex={tab === t ? 0 : -1}
      className={phone ? undefined : 'b-tab'}
      onClick={() => setTab(t)}
      onKeyDown={onKeyDown}
    >
      {t === 'answers' ? <Columns2 size={phone ? 19 : 17} aria-hidden /> : t === 'followups' ? <MessagesSquare size={phone ? 19 : 17} aria-hidden /> : <Layers size={phone ? 19 : 17} aria-hidden />}
      <span>{phone ? TAB_SHORT[t] : TAB_LABEL[t]}</span>
      {!phone && <span className="b-count">{counts[t]}</span>}
      {phone && counts[t] > 0 && <span className="sr-only-b"> ({counts[t]})</span>}
    </button>
  );

  const panel = (
    <div id="b-tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {tab === 'answers' ? (
        wide ? (
          <AnswersDesktop key={q.question.id} q={q} />
        ) : (
          <AnswersPhone q={q} detailId={phoneDetail} setDetailId={setPhoneDetail} />
        )
      ) : tab === 'followups' ? (
        <FollowUpsPanel q={q} />
      ) : (
        <CombinePanel q={q} />
      )}
    </div>
  );

  const meta = (
    <>
      <span>
        <b>Question {q.number}</b> of {questions.length}
      </span>
      <span>Asked {clockTime(q.question.createdAt)}</span>
      <span>
        To {askedNames.length ? listText(askedNames) : ''}
        {chairAsked ? `${askedNames.length ? ', then ' : ''}the Chairman` : ''}
      </span>
    </>
  );

  if (wide) {
    return (
      <div className="b-main">
        <div className="b-qhead">
          <div className="meta">{meta}</div>
          <h1 className={`q ${long && !full ? 'clamp' : ''}`} id="b-question" tabIndex={-1}>
            {text}
          </h1>
          {long && (
            <button type="button" className="b-link" style={{ fontSize: 13.5 }} onClick={() => setFull((f) => !f)} aria-expanded={full}>
              {full ? 'Show less' : 'Show the whole question'}
            </button>
          )}
        </div>
        <div className="b-tabs" role="tablist" aria-label="This question">
          {TABS.map((t) => tabButton(t, false))}
        </div>
        <RunBar current={q} />
        {panel}
      </div>
    );
  }

  return (
    <div className="b-main">
      {!(tab === 'answers' && phoneDetail) && (
        <div className="b-phone-q">
          <div className="txt">
            <div className="lbl">
              Question {q.number} of {questions.length} · {clockTime(q.question.createdAt)}
            </div>
            <h1 className="q" id="b-question" tabIndex={-1}>
              {text}
            </h1>
          </div>
          {questions.length > 1 && <QuestionMenu current={q} compact />}
        </div>
      )}
      <RunBar current={q} />
      {panel}
      <nav className="b-nav" role="tablist" aria-label="This question">
        {TABS.map((t) => tabButton(t, true))}
      </nav>
    </div>
  );
}
