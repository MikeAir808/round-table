'use client';

/**
 * History: every conversation, and inside each its questions, so any earlier
 * question can be reopened with its answers, follow-ups and results. A modal
 * dialog: focus moves in, Tab stays inside, Escape closes, and focus returns
 * to the button that opened it.
 */
import { ChevronDown, ChevronRight, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useModalDialog } from '@/hooks/useModalDialog';
import { api } from '@/lib/client/api';
import { groupQuestions, type QuestionView } from '@/lib/client/questions';
import { clockTime, relativeTime } from '@/lib/client/view';
import type { ConversationSummary, CouncilSettings, Message } from '@/lib/types';
import { excerpt, questionText } from './names';

export function HistoryDialog({
  open,
  onClose,
  returnFocus,
  conversations,
  currentId,
  currentMessages,
  currentQuestionId,
  runningIds,
  settings,
  onOpenQuestion,
  onNewConversation,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  conversations: ConversationSummary[];
  currentId: string | null;
  currentMessages: Message[];
  currentQuestionId: string | null;
  runningIds: Set<string>;
  settings: CouncilSettings;
  onOpenQuestion: (conversationId: string, questionId: string | null) => void;
  onNewConversation: () => void;
  onDelete: (id: string) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog({ open, panelRef: panel, onClose, returnFocus });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState<Record<string, QuestionView[] | 'loading' | 'error'>>({});
  const [confirming, setConfirming] = useState<string | null>(null);

  // Opening History shows the open conversation's questions straight away.
  useEffect(() => {
    if (open) {
      setExpanded(new Set(currentId ? [currentId] : []));
      setLoaded({});
      setConfirming(null);
    }
  }, [open, currentId]);

  if (!open) return null;

  const questionsOf = (id: string): QuestionView[] | 'loading' | 'error' => (id === currentId ? groupQuestions(currentMessages) : (loaded[id] ?? 'loading'));
  const toggle = async (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (id !== currentId && !loaded[id]) {
        setLoaded((l) => ({ ...l, [id]: 'loading' }));
        try {
          const data = await api.getConversation(id);
          setLoaded((l) => ({ ...l, [id]: groupQuestions(data.messages) }));
        } catch {
          setLoaded((l) => ({ ...l, [id]: 'error' }));
        }
      }
    }
    setExpanded(next);
  };
  const sorted = [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <div className="b-dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className="b-dialog animate-rise" role="dialog" aria-modal="true" aria-labelledby="b-history-title" tabIndex={-1}>
        <div className="head">
          <h2 id="b-history-title">History</h2>
          <button type="button" className="b-btn line sm" onClick={onNewConversation}>
            <Plus size={15} aria-hidden /> New conversation
          </button>
          <button type="button" className="b-icbtn" onClick={onClose} aria-label="Close History">
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="body">
          {sorted.length === 0 && <p className="b-empty" style={{ padding: '12px 10px' }}>No conversations yet. Ask a question to start one.</p>}
          {sorted.map((c) => {
            const isOpen = expanded.has(c.id);
            const qs = isOpen ? questionsOf(c.id) : null;
            const running = runningIds.has(c.id);
            return (
              <div key={c.id} className={`b-conv ${c.id === currentId ? 'current' : ''}`}>
                <div className="row">
                  <button type="button" className="open" aria-expanded={isOpen} aria-controls={`conv-${c.id}`} onClick={() => toggle(c.id)}>
                    {isOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                    <span className="tt">{c.title}</span>
                    <span className="tm">{relativeTime(c.updatedAt)}</span>
                  </button>
                  <button
                    type="button"
                    className="b-icbtn"
                    aria-label={`Delete “${c.title}”`}
                    title={running ? 'Still answering: stop it before deleting' : `Delete “${c.title}”`}
                    aria-disabled={running ? true : undefined}
                    onClick={() => !running && setConfirming(c.id)}
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
                {confirming === c.id && (
                  <div className="b-confirm" role="group" aria-label="Confirm deletion">
                    <span>Delete “{c.title}” and all its answers? This cannot be undone.</span>
                    <button
                      type="button"
                      className="b-btn stop sm"
                      autoFocus
                      onClick={() => {
                        setConfirming(null);
                        onDelete(c.id);
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" className="b-btn quiet sm" onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                  </div>
                )}
                {isOpen && (
                  <div id={`conv-${c.id}`} className="b-qlist">
                    {qs === 'loading' && <p className="b-empty" style={{ padding: 8 }}>Loading questions…</p>}
                    {qs === 'error' && <p className="b-empty" style={{ padding: 8 }}>Couldn&apos;t load this conversation.</p>}
                    {Array.isArray(qs) && qs.length === 0 && <p className="b-empty" style={{ padding: 8 }}>No questions in this conversation.</p>}
                    {Array.isArray(qs) &&
                      [...qs].reverse().map((q) => (
                        <button
                          key={q.question.id}
                          type="button"
                          className="b-qitem"
                          aria-current={c.id === currentId && q.question.id === currentQuestionId ? 'true' : undefined}
                          onClick={() => onOpenQuestion(c.id, q.question.id)}
                        >
                          <span className="num">{q.number}.</span>
                          <span className="qt">{excerpt(questionText(q.question, settings), 140)}</span>
                          <span className="qm">
                            {q.answers.length} answer{q.answers.length === 1 ? '' : 's'}
                            {q.followUps.length ? ` · ${q.followUps.length} follow-up${q.followUps.length === 1 ? '' : 's'}` : ''} · {clockTime(q.question.createdAt)}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
