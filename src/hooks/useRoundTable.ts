'use client';

/**
 * All client state for the app: settings, the session list, the open table,
 * streaming turns, and notices. Components receive plain data + callbacks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { withAvailability } from '@/lib/council/availability';
import { api, streamTurn } from '@/lib/client/api';
import { isInFlight } from '@/lib/client/view';
import type {
  ConnectionId,
  ConnectionStatus,
  Conversation,
  ConversationSummary,
  CouncilAction,
  CouncilSettings,
  Message,
  SettingsResponse,
  TurnEvent,
  TurnRequest,
} from '@/lib/types';

export interface Notice {
  id: number;
  level: 'info' | 'warning' | 'error';
  text: string;
}

function readUrlTable(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('t');
}

function writeUrlTable(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('t', id);
  else url.searchParams.delete('t');
  window.history.replaceState(null, '', url);
}

export function useRoundTable() {
  const [settingsResp, setSettingsResp] = useState<SettingsResponse | null>(null);
  const [connections, setConnections] = useState<ConnectionStatus[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [activeStreams, setActiveStreams] = useState(0);
  /** Conversations with a turn streaming from this tab (count per id). */
  const [streaming, setStreaming] = useState<Record<string, number>>({});
  const [notices, setNotices] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);

  const activeIdRef = useRef<string | null>(null);
  /**
   * Full text streamed so far per in-flight message. Deltas are accumulated
   * here (not appended to whatever is in state), so switching tables or
   * receiving a stale DB snapshot never garbles a streaming answer.
   */
  const streamed = useRef(new Map<string, string>());
  const dirty = useRef(new Set<string>());
  const frame = useRef<number | null>(null);
  const noticeId = useRef(0);

  const withStreamed = useCallback(
    (m: Message): Message => (streamed.current.has(m.id) && isInFlight(m) ? { ...m, content: streamed.current.get(m.id)! } : m),
    [],
  );


  // ---- notices ---------------------------------------------------------------
  const notify = useCallback((level: Notice['level'], text: string) => {
    const id = ++noticeId.current;
    setNotices((n) => [...n.slice(-3), { id, level, text }]);
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), level === 'error' ? 9000 : level === 'warning' ? 12000 : 6000);
  }, []);
  const dismissNotice = useCallback((id: number) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  // ---- loading -----------------------------------------------------------------
  const refreshList = useCallback(async () => {
    try {
      setConversations((await api.listConversations()).conversations);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  }, [notify]);

  const acceptSettings = useCallback(
    (resp: SettingsResponse) => {
      setSettingsResp(resp);
      setConnections(resp.connections);
      for (const n of resp.notices ?? []) notify('warning', n);
      return resp;
    },
    [notify],
  );

  const reloadSettings = useCallback(async () => {
    try {
      acceptSettings(await api.getSettings());
    } catch (e) {
      notify('error', (e as Error).message);
    }
  }, [notify, acceptSettings]);

  const open = useCallback(
    async (id: string | null) => {
      activeIdRef.current = id;
      writeUrlTable(id);
      if (!id) {
        setConversation(null);
        setMessages([]);
        return;
      }
      try {
        const data = await api.getConversation(id);
        if (activeIdRef.current !== id) return;
        setConversation(data.conversation);
        setMessages(data.messages.map(withStreamed));
      } catch {
        activeIdRef.current = null;
        writeUrlTable(null);
        setConversation(null);
        setMessages([]);
      }
    },
    [withStreamed],
  );

  useEffect(() => {
    (async () => {
      await Promise.all([reloadSettings(), refreshList(), open(readUrlTable())]);
      setLoading(false);
    })();
  }, [reloadSettings, refreshList, open]);

  // ---- streaming ---------------------------------------------------------------
  const flush = useCallback(() => {
    frame.current = null;
    if (dirty.current.size === 0) return;
    const ids = new Set(dirty.current);
    dirty.current.clear();
    setMessages((ms) =>
      ms.map((m) => (ids.has(m.id) && isInFlight(m) ? { ...m, content: streamed.current.get(m.id) ?? m.content, status: 'responding' } : m)),
    );
  }, []);

  const applyEvent = useCallback(
    (event: TurnEvent) => {
      switch (event.type) {
        case 'conversation':
          if (activeIdRef.current && activeIdRef.current !== event.conversation.id) return;
          activeIdRef.current = event.conversation.id;
          writeUrlTable(event.conversation.id);
          setConversation(event.conversation);
          setConversations((list) => {
            const rest = list.filter((c) => c.id !== event.conversation.id);
            const prev = list.find((c) => c.id === event.conversation.id);
            return [{ messageCount: 0, totalCostUsd: 0, ...prev, ...event.conversation }, ...rest];
          });
          return;
        case 'message': {
          const incoming = event.message;
          if (incoming.status === 'waiting') streamed.current.set(incoming.id, incoming.content);
          else if (!isInFlight(incoming)) streamed.current.delete(incoming.id);
          else if (!streamed.current.has(incoming.id)) streamed.current.set(incoming.id, incoming.content);
          if (incoming.conversationId !== activeIdRef.current) return;
          const next = withStreamed(incoming);
          setMessages((ms) => {
            const idx = ms.findIndex((m) => m.id === next.id);
            if (idx === -1) return [...ms, next].sort((a, b) => a.seq - b.seq);
            const copy = ms.slice();
            copy[idx] = next;
            return copy;
          });
          return;
        }
        case 'status':
          setMessages((ms) => ms.map((m) => (m.id === event.messageId ? { ...m, status: event.status } : m)));
          return;
        case 'delta':
          streamed.current.set(event.messageId, (streamed.current.get(event.messageId) ?? '') + event.text);
          dirty.current.add(event.messageId);
          if (frame.current == null) frame.current = requestAnimationFrame(flush);
          return;
        case 'notice':
          notify(event.level, event.text);
          return;
        case 'end':
          return;
      }
    },
    [flush, notify, withStreamed],
  );

  const markStreaming = useCallback((id: string, delta: 1 | -1) => {
    setStreaming((prev) => {
      const n = (prev[id] ?? 0) + delta;
      const next = { ...prev };
      if (n > 0) next[id] = n;
      else delete next[id];
      return next;
    });
  }, []);

  const runTurn = useCallback(
    async (request: TurnRequest) => {
      setActiveStreams((n) => n + 1);
      // Track which conversation this stream belongs to (a new table learns its id from the first event).
      let convId: string | null = request.conversationId ?? null;
      if (convId) markStreaming(convId, 1);
      try {
        await streamTurn(request, (event) => {
          if (!convId && event.type === 'conversation') {
            convId = event.conversation.id;
            markStreaming(convId, 1);
          }
          applyEvent(event);
        });
      } catch (e) {
        notify('error', (e as Error).message);
      } finally {
        if (convId) markStreaming(convId, -1);
        setActiveStreams((n) => n - 1);
        refreshList();
        // A turn can change a connection's status (e.g. Limit reached, Sign-in required).
        api.getConnections().then((r) => setConnections(r.connections)).catch(() => undefined);
      }
    },
    [applyEvent, markStreaming, notify, refreshList],
  );

  // If the page was refreshed mid-turn, poll until in-flight responses settle.
  const hasInFlight = messages.some(isInFlight);
  useEffect(() => {
    if (!hasInFlight || activeStreams > 0 || !conversation) return;
    const id = conversation.id;
    const t = setInterval(async () => {
      try {
        const data = await api.getConversation(id);
        if (activeIdRef.current === id) setMessages(data.messages);
      } catch {
        /* ignore */
      }
    }, 1500);
    return () => clearInterval(t);
  }, [hasInFlight, activeStreams, conversation]);

  // ---- commands ----------------------------------------------------------------
  const send = useCallback(
    (text: string, opts: { parentMessageId?: string | null; referencedMessageIds?: string[]; newRound?: boolean } = {}) =>
      runTurn({
        type: 'message',
        conversationId: activeIdRef.current ?? undefined,
        text,
        parentMessageId: opts.parentMessageId ?? null,
        referencedMessageIds: opts.referencedMessageIds,
        ...(opts.newRound ? { newRound: true } : {}),
      }),
    [runTurn],
  );

  const act = useCallback(
    (action: CouncilAction) => {
      if (!activeIdRef.current) return;
      return runTurn({ type: 'action', conversationId: activeIdRef.current, action });
    },
    [runTurn],
  );

  const retry = useCallback(
    (messageId: string, opts: { coverage?: 'partial' } = {}) => {
      if (!activeIdRef.current) return;
      return runTurn({ type: 'retry', conversationId: activeIdRef.current, messageId, ...(opts.coverage ? { coverage: opts.coverage } : {}) });
    },
    [runTurn],
  );

  const stop = useCallback(async () => {
    if (!activeIdRef.current) return;
    await api.stop(activeIdRef.current).catch(() => undefined);
  }, []);

  const rename = useCallback(
    async (title: string) => {
      if (!activeIdRef.current) return;
      try {
        const { conversation: c } = await api.renameConversation(activeIdRef.current, title);
        setConversation(c);
        setConversations((list) => list.map((x) => (x.id === c.id ? { ...x, ...c } : x)));
      } catch (e) {
        notify('error', (e as Error).message);
      }
    },
    [notify],
  );

  // A conversation is "running" if this tab is streaming it, or (for the open
  // table) the server still reports in-flight responses, e.g. after a refresh.
  const runningIds = new Set(Object.keys(streaming));
  if (hasInFlight && conversation) runningIds.add(conversation.id);
  const runningRef = useRef(runningIds);
  runningRef.current = runningIds;

  const remove = useCallback(
    async (id: string) => {
      if (runningRef.current.has(id)) {
        notify('warning', 'This table is still answering — stop it before deleting.');
        return;
      }
      try {
        await api.deleteConversation(id);
        setConversations((list) => list.filter((c) => c.id !== id));
        if (activeIdRef.current === id) open(null);
      } catch (e) {
        notify('error', (e as Error).message);
      }
    },
    [notify, open],
  );

  const saveSettings = useCallback(async (settings: CouncilSettings) => acceptSettings(await api.saveSettings(settings)), [acceptSettings]);

  /** Saves only the key. Callers keep their own unsaved settings draft; errors propagate to the caller. */
  const saveKey = useCallback(
    async (providerId: 'openai' | 'anthropic' | 'xai', key: string | null) => acceptSettings(await api.saveKey(providerId, key)),
    [acceptSettings],
  );

  // ---- subscription connections ---------------------------------------------
  const refreshConnections = useCallback(async (force = false) => {
    try {
      setConnections((await api.getConnections(force)).connections);
    } catch {
      /* ignore */
    }
  }, []);

  /**
   * The browser tab opened for a sign-in. It must be opened by the click itself
   * (pop-up blockers), before the link exists, so it starts blank and is pointed
   * at the link once it arrives — only a link from this same attempt. The tab is
   * remembered until that attempt ends: if it is cancelled, fails or times out,
   * Round Table tries to close it so an old page can't be mixed up with a new
   * attempt. (Browsers often refuse to close a tab that has moved to another
   * site, so the card also tells the person to close it.) After a successful
   * sign-in it is left for the person to close.
   */
  const signInTab = useRef<{ id: ConnectionId; tab: Window; attemptId: string | null; since: number; navigated: boolean } | null>(null);

  const openWaitingTab = (provider: string): Window | null => {
    const tab = window.open('', '_blank');
    if (!tab) return null;
    try {
      tab.opener = null; // the sign-in page can't reach back into Round Table
      tab.document.title = 'Signing in…';
      tab.document.body.style.cssText = 'font:15px/1.5 -apple-system,system-ui,sans-serif;background:#0a0b0d;color:#ebe8e2;padding:3rem;max-width:36rem';
      tab.document.body.textContent = `Waiting for ${provider}'s sign-in page… This tab moves there in a moment. If nothing happens, close this tab and use "Open sign-in page" in Round Table.`;
    } catch {
      /* the tab is still usable */
    }
    return tab;
  };

  /** Run a connection action (sign in, cancel a sign-in, sign out, check again, dismiss a notice). */
  const connectionAction = useCallback(
    async (id: ConnectionId, action: 'signin' | 'cancel' | 'signout' | 'check' | 'ack') => {
      if (action === 'signin' && (id === 'chatgpt' || id === 'claude-code')) {
        signInTab.current?.tab.close();
        const tab = openWaitingTab(id === 'chatgpt' ? 'OpenAI' : 'Anthropic');
        signInTab.current = tab ? { id, tab, attemptId: null, since: Date.now(), navigated: false } : null;
      }
      if ((action === 'cancel' || action === 'signout') && signInTab.current?.id === id) {
        signInTab.current.tab.close();
        signInTab.current = null;
      }
      try {
        const r = await api.connectionAction(id, action);
        const pending = signInTab.current;
        if (pending && pending.id === id && action === 'signin') {
          if (r.url) {
            pending.tab.location.href = r.url; // ChatGPT: the link is known at once
            if (r.attemptId) Object.assign(pending, { attemptId: r.attemptId, navigated: true });
            else signInTab.current = null;
          } else if (r.attemptId) pending.attemptId = r.attemptId;
          else {
            pending.tab.close();
            signInTab.current = null;
          }
        }
        setConnections(r.connections);
        if (action !== 'ack' && action !== 'check') notify(r.level ?? 'info', r.message);
        return r;
      } catch (e) {
        if (signInTab.current?.id === id) {
          signInTab.current.tab.close();
          signInTab.current = null;
        }
        notify('error', (e as Error).message);
        return null;
      }
    },
    [notify],
  );

  // When this attempt's link arrives, send the waiting tab there; if the attempt ends
  // without one (or no usable link comes), close the blank tab — the card explains what to do.
  useEffect(() => {
    const pending = signInTab.current;
    if (!pending || !pending.attemptId) return;
    const c = connections.find((x) => x.id === pending.id);
    const p = c?.signIn;
    if (!p || p.attemptId !== pending.attemptId) {
      // That attempt's result has been cleared or replaced. Forget a tab that already
      // went to its page; a blank waiting tab that never got a link is closed after 30 s.
      if (pending.navigated) signInTab.current = null;
      else if (Date.now() - pending.since > 30_000) {
        pending.tab.close();
        signInTab.current = null;
      }
      return;
    }
    const active = p.phase === 'starting' || p.phase === 'waiting' || p.phase === 'checking';
    if (pending.navigated) {
      if (!active) {
        if (p.phase !== 'connected') pending.tab.close();
        signInTab.current = null;
      }
      return;
    }
    if (active && p.phase !== 'checking' && p.url) {
      pending.tab.location.href = p.url;
      pending.navigated = true;
    } else if (!active || p.noLink || p.linkProblem || Date.now() - pending.since > 30_000) {
      pending.tab.close();
      signInTab.current = null;
    }
  }, [connections]);

  // While a sign-in is in progress, follow it closely (the link and the result arrive asynchronously).
  const signingIn = connections.some((c) => c.signingIn);
  useEffect(() => {
    if (!signingIn) return;
    const t = setInterval(() => refreshConnections(false), 1500);
    return () => clearInterval(t);
  }, [signingIn, refreshConnections]);

  // Seats that can't be called right now are treated as switched off everywhere in the UI.
  const effective = useMemo(() => {
    if (!settingsResp) return null;
    const apiKeys = Object.fromEntries(settingsResp.providers.map((p) => [p.id, p.key.configured]));
    return withAvailability(settingsResp.settings, {
      connections,
      apiKeys,
      mockMode: settingsResp.mockMode,
      mockUnavailable: settingsResp.mockUnavailable,
    });
  }, [settingsResp, connections]);

  return {
    loading,
    settingsResp,
    /** Effective settings: saved settings plus which seats are callable right now. */
    settings: effective,
    savedSettings: settingsResp?.settings ?? null,
    connections,
    refreshConnections,
    connectionAction,
    conversations,
    conversation,
    messages,
    busy: activeStreams > 0 || hasInFlight,
    runningIds,
    notices,
    dismissNotice,
    notify,
    open,
    send,
    act,
    retry,
    stop,
    rename,
    remove,
    saveSettings,
    saveKey,
  };
}

export type RoundTableState = ReturnType<typeof useRoundTable>;
