/**
 * Concept B's view of a conversation: a list of questions. Pure, so the
 * screens and the tests agree.
 *
 *   - A question is a message you typed that is not a reply (the ask form).
 *   - Its answers are the models' answers to it (the Chairman's summary, if
 *     you asked for one with the question, is listed with the results).
 *   - Follow-ups are your replies (and the replies they got). A follow-up
 *     belongs to the question of the answer it follows up, even if you asked
 *     a newer question in between.
 *   - Results are what the tools produced. A tool started on one answer
 *     (Critique, Red Team this answer, Chairman review) belongs to that
 *     answer's question. A whole-discussion tool (Synthesize, Debate,
 *     Consensus, Red Team, Final Verdict) belongs to the round it worked on:
 *     the latest question with two or more independent answers at the time,
 *     exactly as the planner chooses it (findAnchor).
 *
 * Nothing here decides routing; it only arranges stored messages.
 */
import { isInFlight } from './view';
import type { Message } from '../types';

export interface Exchange {
  /** Your follow-up or the tool you started (for a Chairman summary asked with the question: the question). */
  request: Message;
  responses: Message[];
}

export interface QuestionView {
  question: Message;
  /** 1-based position in the conversation. */
  number: number;
  /** The models' answers to the question (members only). */
  answers: Message[];
  followUps: Exchange[];
  results: Exchange[];
  /** Two or more independent answers: the discussion tools can work on it. */
  isRound: boolean;
  /** Something for this question is still arriving. */
  running: boolean;
}

export const isQuestion = (m: Message) => m.authorType === 'user' && m.mode === 'user' && !m.parentMessageId;

export function groupQuestions(messages: Message[]): QuestionView[] {
  const ordered = [...messages].sort((a, b) => a.seq - b.seq);
  const byRequest = new Map<string, Message[]>();
  for (const m of ordered) {
    if (m.authorType !== 'model' || !m.requestMessageId) continue;
    const list = byRequest.get(m.requestMessageId) ?? [];
    list.push(m);
    byRequest.set(m.requestMessageId, list);
  }
  const out: QuestionView[] = [];
  /** Which question each message belongs to. */
  const owner = new Map<string, QuestionView>();
  let current: QuestionView | null = null;
  let round: QuestionView | null = null;
  for (const m of ordered) {
    if (m.authorType !== 'user') continue;
    const responses = byRequest.get(m.id) ?? [];
    if (isQuestion(m)) {
      const answers = responses.filter((r) => r.role !== 'chairman');
      const chair = responses.filter((r) => r.role === 'chairman');
      current = {
        question: m,
        number: out.length + 1,
        answers,
        followUps: [],
        results: chair.length ? [{ request: m, responses: chair }] : [],
        isRound: answers.filter((a) => a.mode === 'independent').length >= 2,
        running: responses.some(isInFlight),
      };
      out.push(current);
      if (current.isRound) round = current;
      for (const x of [m, ...responses]) owner.set(x.id, current);
      continue;
    }
    // A reply or a tool on one answer follows that answer; a whole-discussion tool follows its round.
    const parentOwner = m.parentMessageId ? owner.get(m.parentMessageId) : undefined;
    const target = parentOwner ?? (m.mode === 'action' ? (round ?? current) : current);
    if (!target) continue; // nothing to attach to (cannot happen in Concept B)
    const exchange = { request: m, responses };
    if (m.mode === 'action') target.results.push(exchange);
    else target.followUps.push(exchange);
    if (responses.some(isInFlight)) target.running = true;
    for (const x of [m, ...responses]) owner.set(x.id, target);
  }
  return out;
}

/** The question a message belongs to (for jumping to an answer from anywhere). */
export function questionOf(questions: QuestionView[], messageId: string): QuestionView | null {
  for (const q of questions) {
    if (q.question.id === messageId || q.answers.some((a) => a.id === messageId)) return q;
    for (const ex of [...q.followUps, ...q.results]) if (ex.request.id === messageId || ex.responses.some((r) => r.id === messageId)) return q;
  }
  return null;
}
