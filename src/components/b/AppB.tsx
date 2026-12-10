'use client';

/**
 * Round Table, Concept B (compare-first). Ask once, read each model's answer
 * side by side, follow up with one model, then combine or challenge the
 * answers with tools you start yourself. All state, routing, billing
 * safeguards and Stop come from useRoundTable and the planner, as before.
 */
import { ChevronLeft, History, Plus, Settings } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery, WIDE } from '@/hooks/useMediaQuery';
import { useRoundTable } from '@/hooks/useRoundTable';
import { labelSettings } from '@/lib/client/labels';
import { keepNotice } from '@/lib/client/notices';
import { api } from '@/lib/client/api';
import { groupQuestions, questionOf, type QuestionView } from '@/lib/client/questions';
import { isInFlight } from '@/lib/client/view';
import { enabledParticipants } from '@/lib/council/defaults';
import type { Message } from '@/lib/types';
import { SettingsDrawer } from '../SettingsDrawer';
import { Toasts } from '../Toasts';
import { AskForm, type AskDraft } from './AskForm';
import { BContext, type BContextValue, type Tab } from './BContext';
import { HistoryDialog } from './HistoryDialog';
import { QuestionMenu, RunBar, Workspace } from './Workspace';
import { Note, SimBanner } from './ui';

type View = { kind: 'ask' } | { kind: 'question'; id: string } | { kind: 'sending'; after: number };
const LATEST = '$latest';

function readUrl(): { q: string | null; tab: Tab | null } {
  if (typeof window === 'undefined') return { q: null, tab: null };
  const p = new URLSearchParams(window.location.search);
  const tab = p.get('tab');
  return { q: p.get('q'), tab: tab === 'answers' || tab === 'followups' || tab === 'combine' ? tab : null };
}

function writeUrl(q: string | null, tab: Tab | null) {
  const url = new URL(window.location.href);
  if (q) url.searchParams.set('q', q);
  else url.searchParams.delete('q');
  if (q && tab && tab !== 'answers') url.searchParams.set('tab', tab);
  else url.searchParams.delete('tab');
  if (url.href !== window.location.href) window.history.replaceState(null, '', url);
}

export function AppB() {
  const rt = useRoundTable();
  const wide = useMediaQuery(WIDE);
  const [view, setView] = useState<View>({ kind: 'question', id: LATEST });
  const [tab, setTabState] = useState<Tab>('answers');
  const [phoneDetail, setPhoneDetail] = useState<string | null>(null);
  const [draft, setDraft] = useState<AskDraft>({ text: '', selection: null });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** A conversation chosen in History is loading. */
  const [opening, setOpening] = useState(false);
  const historyOpener = useRef<HTMLElement | null>(null);
  const settingsOpener = useRef<HTMLElement | null>(null);
  const pendingScroll = useRef<string | null>(null);
  /** Where keyboard focus should go once it is on screen: the question's heading, or a new follow-up/result. */
  const pendingFocus = useRef<'heading' | string | null>(null);
  const urlRead = useRef(false);

  const settings = rt.settings;
  const shown = useMemo(() => (settings ? labelSettings(settings) : null), [settings]);
  const questions = useMemo(() => groupQuestions(rt.messages), [rt.messages]);
  const messagesById = useMemo(() => new Map(rt.messages.map((m) => [m.id, m])), [rt.messages]);
  const current: QuestionView | null =
    view.kind === 'question' ? (view.id === LATEST ? (questions.at(-1) ?? null) : (questions.find((q) => q.question.id === view.id) ?? null)) : null;

  // ---- the page address remembers the open question and tab (?t=…&q=…&tab=…) ----
  useEffect(() => {
    if (rt.loading || urlRead.current) return;
    urlRead.current = true;
    const { q, tab: t } = readUrl();
    if (q) setView({ kind: 'question', id: q });
    if (t) setTabState(t);
  }, [rt.loading]);
  useEffect(() => {
    if (rt.loading || !urlRead.current) return;
    writeUrl(current?.question.id ?? null, current ? tab : null);
  }, [rt.loading, current?.question.id, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // A conversation with no questions (or none open, e.g. after deleting it) starts on the ask form.
  useEffect(() => {
    if (rt.loading || opening || view.kind !== 'question') return;
    if ((view.id === LATEST && questions.length === 0) || !rt.conversation) setView({ kind: 'ask' });
  }, [rt.loading, opening, view, questions.length, rt.conversation]);

  // After asking: switch to the new question as soon as it is saved.
  useEffect(() => {
    if (view.kind !== 'sending') return;
    if (questions.length > view.after) {
      setView({ kind: 'question', id: questions.at(-1)!.question.id });
      setTabState('answers');
      setPhoneDetail(null);
      setDraft((d) => ({ ...d, text: '' }));
    }
  }, [view, questions]);

  // Bring a just-started follow-up or result into view once it is on screen.
  useEffect(() => {
    const id = pendingScroll.current;
    if (!id) return;
    const el = document.getElementById(`msg-${id}`);
    if (el) {
      pendingScroll.current = null;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      if (pendingFocus.current === id) {
        pendingFocus.current = null;
        el.focus({ preventScroll: true });
      }
    }
  });

  // A question chosen from the question menu: focus its heading, so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (pendingFocus.current !== 'heading') return;
    const h = document.getElementById('b-question');
    if (h) {
      pendingFocus.current = null;
      h.focus();
    }
  });

  // Safety net: if the focused control disappears (a menu item, Stop when the answers finish, a tab's
  // content being replaced), focus would fall to the page itself. Put it somewhere meaningful instead.
  useEffect(() => {
    let last: Element | null = null;
    const onFocusIn = (e: FocusEvent) => {
      last = e.target instanceof Element ? e.target : null;
    };
    const rescue = () => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (!last || last.isConnected) return;
      if (document.querySelector('[aria-modal="true"]')) return; // dialogs manage their own focus
      // In order of preference (querySelector with a list would pick the first in page order instead).
      const target = ['#b-question', '.b-answer-head h2[tabindex]', '#b-content']
        .map((sel) => document.querySelector<HTMLElement>(sel))
        .find((el): el is HTMLElement => !!el);
      target?.focus({ preventScroll: true });
      last = target ?? null;
    };
    const observer = new MutationObserver(rescue);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', onFocusIn);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  const setTab = useCallback((t: Tab) => {
    setTabState(t);
  }, []);

  const showTab = useCallback((t: Tab, scrollToId?: string) => {
    setTabState(t);
    if (scrollToId) pendingScroll.current = scrollToId;
  }, []);

  const openQuestion = useCallback((id: string, t: Tab = 'answers', opts: { focusHeading?: boolean } = {}) => {
    if (opts.focusHeading) pendingFocus.current = 'heading';
    setView({ kind: 'question', id });
    setTabState(t);
    setPhoneDetail(null);
  }, []);

  /** Run a turn and, once its request message is saved, show it in `t` and scroll to it. */
  const watchNew = useRef<{ before: Set<string>; tab: Tab; switched: boolean } | null>(null);
  const runAndShow = useCallback(
    async (t: Tab, start: () => Promise<void> | undefined) => {
      const before = new Set(rt.messages.map((m) => m.id));
      watchNew.current = { before, tab: t, switched: t !== tab };
      setTabState(t);
      await start();
    },
    [rt.messages, tab],
  );
  useEffect(() => {
    const w = watchNew.current;
    if (!w) return;
    const fresh = rt.messages.find((m) => m.authorType === 'user' && !w.before.has(m.id));
    if (fresh) {
      watchNew.current = null;
      pendingScroll.current = fresh.id;
      // The control used is gone (its tab was replaced, or the box closed): focus the new follow-up or result.
      const active = document.activeElement;
      if (w.switched || !active || active === document.body || !active.isConnected || active.closest('#b-question')) pendingFocus.current = fresh.id;
      const owner = questionOf(questions, fresh.id);
      if (owner && current && owner.question.id !== current.question.id) setView({ kind: 'question', id: owner.question.id });
    }
  }, [rt.messages, questions, current]);

  // Answers still arriving in another conversation (asking waits): say so, and offer to show or stop it there.
  const openId = rt.conversation?.id ?? null;
  const runningHere = view.kind === 'sending' || (openId !== null && rt.runningIds.has(openId)) || rt.messages.some(isInFlight);
  const runningElsewhere = runningHere ? null : ([...rt.runningIds].find((id) => id !== openId) ?? null);
  const openFromHistoryRef = useRef<(c: string, q: string | null) => void>(() => undefined);

  const ctx: BContextValue | null = useMemo(() => {
    if (!settings || !shown || !rt.settingsResp) return null;
    return {
      settings,
      shown,
      mockMode: rt.settingsResp.mockMode,
      messages: rt.messages,
      messagesById,
      questions,
      busy: rt.busy,
      runningElsewhere,
      openConversation: (id: string) => openFromHistoryRef.current(id, null),
      stopConversation: (id: string) => {
        api.stop(id).catch(() => undefined);
      },
      followUp: (target: Message, text: string) => runAndShow('followups', () => rt.send(text, { parentMessageId: target.id })),
      act: (action) => runAndShow('combine', () => rt.act(action)),
      retry: (m: Message, opts?: { coverage?: 'partial' }) => rt.retry(m.id, opts),
      stop: rt.stop,
      openSettings: (opener?: HTMLElement | null) => {
        const active = document.activeElement;
        settingsOpener.current = opener ?? (active instanceof HTMLElement && active !== document.body ? active : null);
        setHistoryOpen(false);
        rt.refreshConnections(true);
        setSettingsOpen(true);
      },
      notify: rt.notify,
      showTab,
      openQuestion,
    };
  }, [settings, shown, rt, messagesById, questions, runAndShow, showTab, openQuestion, runningElsewhere]);

  if (!ctx || !settings || !shown || !rt.settingsResp) {
    return (
      <div className="b-app" style={{ alignItems: 'center', justifyContent: 'center' }} role="status">
        <span className="label animate-breathe" style={{ color: 'var(--color-muted)' }}>
          Setting the table…
        </span>
      </div>
    );
  }

  const mockMode = rt.settingsResp.mockMode;
  const nobodyConnected = !mockMode && rt.settingsResp.settings.participants.some((p) => p.enabled) && enabledParticipants(settings).length === 0;
  const modalOpen = historyOpen || settingsOpen;

  const newQuestion = () => {
    setView({ kind: 'ask' });
    setPhoneDetail(null);
  };
  const newConversation = () => {
    rt.open(null);
    setHistoryOpen(false);
    setView({ kind: 'ask' });
    setPhoneDetail(null);
  };
  const ask = async (text: string, newRound: boolean) => {
    const after = questions.length;
    setView({ kind: 'sending', after });
    await rt.send(text, { newRound });
    // Nothing was saved (e.g. the request was refused): back to the form, with the question kept.
    setView((v) => (v.kind === 'sending' ? { kind: 'ask' } : v));
  };
  const openFromHistory = async (conversationId: string, questionId: string | null) => {
    setHistoryOpen(false);
    setTabState('answers');
    setPhoneDetail(null);
    if (conversationId === rt.conversation?.id) {
      setView({ kind: 'question', id: questionId ?? LATEST });
      return;
    }
    // Show "Loading…" (not the previous conversation) until the chosen one has arrived.
    setOpening(true);
    if (questionId) setView({ kind: 'question', id: questionId });
    await rt.open(conversationId);
    setView({ kind: 'question', id: questionId ?? LATEST });
    setOpening(false);
  };

  openFromHistoryRef.current = openFromHistory;

  const topBar = (
    <header className="b-top">
      <div className="b-wordmark">
        <i aria-hidden />
        Round Table
      </div>
      {wide && questions.length > 0 ? <QuestionMenu current={current} /> : <span className="spacer" />}
      <button
        type="button"
        className={wide ? 'b-btn line sm' : 'b-icbtn'}
        aria-label={wide ? undefined : 'History'}
        onClick={(e) => {
          historyOpener.current = e.currentTarget;
          setHistoryOpen(true);
        }}
        data-focus-fallback=""
      >
        <History size={wide ? 15 : 19} aria-hidden />
        {wide && 'History'}
      </button>
      <button type="button" className="b-btn line sm" onClick={newQuestion} aria-current={view.kind === 'ask' ? 'page' : undefined}>
        <Plus size={15} aria-hidden /> {wide ? 'New question' : 'New'}
      </button>
      <button type="button" className="b-icbtn" aria-label="Settings" onClick={(e) => ctx.openSettings(e.currentTarget)}>
        <Settings size={19} aria-hidden />
      </button>
    </header>
  );

  let main: React.ReactNode;
  if (view.kind === 'ask' || (view.kind === 'question' && !current && !rt.loading && questions.length === 0)) {
    const back = questions.at(-1);
    main = (
      <div className="b-main">
        <RunBar current={null} />
        {back && (
          <div style={{ padding: '10px 20px 0' }}>
            <button type="button" className="b-btn quiet sm" style={{ paddingLeft: 4 }} onClick={() => openQuestion(back.question.id)}>
              <ChevronLeft size={16} aria-hidden /> Back to question {back.number}
            </button>
          </div>
        )}
        <AskForm
          draft={draft}
          onDraft={setDraft}
          conversationTitle={rt.conversation && questions.length ? rt.conversation.title : null}
          onNewConversation={newConversation}
          onAsk={ask}
        />
      </div>
    );
  } else if (view.kind === 'sending') {
    main = (
      <div className="b-main">
        <RunBar current={null} />
        <div className="b-scroll">
          <div className="b-col">
            <p className="b-empty" role="status">
              Sending your question…
            </p>
          </div>
        </div>
      </div>
    );
  } else if (current) {
    main = <Workspace q={current} tab={tab} setTab={setTab} wide={wide} phoneDetail={phoneDetail} setPhoneDetail={setPhoneDetail} />;
  } else {
    main = (
      <div className="b-main">
        <div className="b-scroll">
          <div className="b-col">
            {rt.loading || opening ? (
              <p className="b-empty" role="status">
                Loading…
              </p>
            ) : (
              <Note>
                That question isn&apos;t in this conversation any more.{' '}
                <button type="button" className="b-link" onClick={() => setView({ kind: 'question', id: LATEST })}>
                  Show the latest question
                </button>
              </Note>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <BContext.Provider value={ctx}>
      <a
        inert={modalOpen}
        href="#b-content"
        className="sr-only z-[70] rounded-md bg-ink px-3 py-2 text-[13px] font-medium text-bg focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to the main content
      </a>
      <div className="b-app" inert={modalOpen}>
        {mockMode && <SimBanner />}
        {topBar}
        {nobodyConnected && (
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--color-line)' }}>
            <Note>
              Connect your subscriptions to start: sign in to ChatGPT and Claude in{' '}
              <button type="button" className="b-link" onClick={(e) => ctx.openSettings(e.currentTarget)}>
                Settings
              </button>
              . Nothing is charged to a paid API key unless you choose that yourself.
            </Note>
          </div>
        )}
        <div className="b-body" id="b-content" tabIndex={-1} style={{ outline: 'none' }}>
          {main}
        </div>
      </div>

      <HistoryDialog
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        returnFocus={() => historyOpener.current}
        conversations={rt.conversations}
        currentId={rt.conversation?.id ?? null}
        currentMessages={rt.messages}
        currentQuestionId={current?.question.id ?? null}
        runningIds={rt.runningIds}
        settings={settings}
        onOpenQuestion={openFromHistory}
        onNewConversation={newConversation}
        onDelete={rt.remove}
      />
      <SettingsDrawer
        open={settingsOpen}
        data={rt.settingsResp}
        onClose={() => setSettingsOpen(false)}
        returnFocus={() => settingsOpener.current}
        onSave={rt.saveSettings}
        onSaveKey={rt.saveKey}
        connections={rt.connections}
        onConnectionAction={rt.connectionAction}
      />
      <Toasts notices={rt.notices.filter((n) => keepNotice(n.text, settings))} onDismiss={rt.dismissNotice} />
    </BContext.Provider>
  );
}
