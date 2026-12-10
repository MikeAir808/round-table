'use client';

import { createContext, useContext } from 'react';
import type { QuestionView } from '@/lib/client/questions';
import type { CouncilAction, CouncilSettings, Message } from '@/lib/types';

export type Tab = 'answers' | 'followups' | 'combine';

export interface BContextValue {
  /** Effective settings (which seats can be called right now). Used for planning. */
  settings: CouncilSettings;
  /** The same settings with the names the interface shows ("ChatGPT"). Text only, never for planning. */
  shown: CouncilSettings;
  mockMode: boolean;
  messages: Message[];
  messagesById: Map<string, Message>;
  questions: QuestionView[];
  /** Something is still being answered (asking and the tools wait until it finishes). */
  busy: boolean;
  /** Another conversation is still being answered while this one is not: its id. */
  runningElsewhere: string | null;
  openConversation: (id: string) => void;
  stopConversation: (id: string) => void;
  followUp: (target: Message, text: string) => Promise<void> | void;
  act: (action: CouncilAction) => Promise<void> | void;
  /** Retry one answer; a Red Team audit can be retried as a partial audit only when you choose that. */
  retry: (message: Message, opts?: { coverage?: 'partial' }) => Promise<void> | void;
  stop: () => void;
  openSettings: (opener?: HTMLElement | null) => void;
  notify: (level: 'info' | 'warning' | 'error', text: string) => void;
  showTab: (tab: Tab, scrollToId?: string) => void;
  openQuestion: (id: string, tab?: Tab, opts?: { focusHeading?: boolean }) => void;
}

export const BContext = createContext<BContextValue | null>(null);

export function useB(): BContextValue {
  const ctx = useContext(BContext);
  if (!ctx) throw new Error('useB must be used inside BContext');
  return ctx;
}
