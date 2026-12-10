/**
 * Details: what was sent with an answer, read from the record kept at send
 * time (Message.contextReport), never worked out again afterwards.
 *
 *   - The record lists each earlier message with the characters sent, its
 *     length then and a fingerprint of its text then.
 *   - A message whose text has changed since (Retry replaces text under the
 *     same id) is reported as replaced; its current text is not shown as what
 *     was sent.
 *   - An answer without a usable record (made before 1.5.0 preview.3, or whose
 *     own text no longer matches its record) is "not recorded".
 *
 * Display only.
 */
import { textFingerprint } from '../fingerprint';
import type { Message } from '../types';

export interface SentRow {
  id: string;
  /** Characters sent, and the message's length then. */
  sent: number;
  total: number;
  /** same: its text is still what was sent; replaced: changed since (e.g. retried); gone: no longer in the conversation. */
  state: 'same' | 'replaced' | 'gone';
  message: Message | null;
}

export type SentView =
  | { recorded: true; rows: SentRow[]; omitted: { id: string; message: Message | null }[] }
  | { recorded: false; ids: string[] };

export function sentView(answer: Message, byId: Map<string, Message>): SentView {
  const r = answer.contextReport;
  if (!r || r.answer !== textFingerprint(answer.content)) return { recorded: false, ids: answer.contextMessageIds };
  return {
    recorded: true,
    rows: r.items.map((i) => {
      const m = byId.get(i.id) ?? null;
      return { id: i.id, sent: i.sent, total: i.total, state: !m ? 'gone' : textFingerprint(m.content) === i.fp ? 'same' : 'replaced', message: m };
    }),
    omitted: r.omitted.map((id) => ({ id, message: byId.get(id) ?? null })),
  };
}
