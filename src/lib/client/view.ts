/**
 * Client-side view helpers: grouping messages into council rounds vs. a
 * chronological thread, and small formatting utilities.
 */
import type { Message } from '../types';

export type ThreadBlock =
  | { kind: 'user'; key: string; message: Message }
  | { kind: 'council'; key: string; label: string | null; messages: Message[] }
  | { kind: 'single'; key: string; message: Message };

/**
 * Council View vs Conversation View: consecutive member responses produced by
 * the same turn and mode (e.g. three independent answers, a debate round, a
 * red-team round) render side by side; everything else flows as a thread.
 */
export function groupThread(messages: Message[]): ThreadBlock[] {
  const blocks: ThreadBlock[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.authorType === 'user') {
      blocks.push({ kind: 'user', key: m.id, message: m });
      continue;
    }
    if (m.authorType === 'model' && m.role === 'member') {
      const group = [m];
      while (
        i + 1 < messages.length &&
        messages[i + 1].authorType === 'model' &&
        messages[i + 1].role === 'member' &&
        messages[i + 1].roundId === m.roundId &&
        messages[i + 1].mode === m.mode
      ) {
        group.push(messages[++i]);
      }
      if (group.length > 1) {
        blocks.push({ kind: 'council', key: group[0].id, label: m.roundLabel, messages: group });
        continue;
      }
    }
    blocks.push({ kind: 'single', key: m.id, message: m });
  }
  return blocks;
}

export function isInFlight(m: Message): boolean {
  return m.status === 'waiting' || m.status === 'thinking' || m.status === 'responding';
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function fullTime(iso: string): string {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function snippet(text: string, max = 90): string {
  const flat = text.replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export const STATUS_LABEL: Record<Message['status'], string> = {
  waiting: 'Waiting',
  thinking: 'Thinking',
  responding: 'Responding',
  finished: 'Finished',
  error: 'Error',
  cancelled: 'Stopped',
};

export const MODE_LABEL: Partial<Record<Message['mode'], string>> = {
  independent: 'Independent answer',
  directed: 'Reply',
  critique: 'Critique',
  debate: 'Debate',
  redteam: 'Red Team',
  synthesis: 'Synthesis',
  verdict: 'Final Verdict',
  consensus: 'Consensus',
  chairman: 'Chairman',
  review: 'Chairman review',
  handoff: 'Question',
  handoff_reply: 'Answer',
};
