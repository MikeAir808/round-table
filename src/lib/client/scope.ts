/**
 * What each tool and action sends to the models, in plain words: whether it
 * uses the original answers, the later follow-ups, or both. The wording is
 * written from what context.ts and plan.ts actually do (the numbers come from
 * their constants), and tests/context-honesty.test.ts and concept-b-lib.test.ts
 * check it against real buildContext() runs (long answers, the Chairman's
 * character budget, more than 40 answers), so the explanations cannot
 * quietly drift. Nothing here claims a message was sent complete: limits are
 * stated, and Details reports what was actually cut or left out.
 *
 * Display only. Nothing here changes what is sent.
 */
import { CHAIRMAN_BUDGET_CHARS, NEARBY_CHARS, NEARBY_WINDOW, PARENT_CHAIN_DEPTH, REFERENCE_CHARS } from '../orchestration/context';
import { findAnchor } from '../orchestration/plan';
import { isUsable } from '../orchestration/references';
import type { Message } from '../types';
import { isQuestion } from './questions';

export type ScopeKey =
  | 'synthesize'
  | 'consensus'
  | 'verdict'
  | 'debate'
  | 'redteam'
  | 'critique'
  | 'redteam-answer'
  | 'chairman-review'
  | 'follow-up'
  | 'retry'
  | 'ask'
  | 'ask-chairman';

export interface ToolScope {
  /** One line for the tool card: the answer to "original answers, follow-ups, or both?". */
  uses: string;
  /** Original answers: included? */
  answers: string;
  /** Your follow-ups (and the replies to them): included? */
  followUps: string;
  /** Anything else worth knowing, or null. */
  note: string | null;
}

const n = (x: number) => x.toLocaleString('en-US');
const recent = `the ${NEARBY_WINDOW} most recent messages of this conversation, each cut to about ${n(NEARBY_CHARS)} characters`;
const capped = `up to ${n(REFERENCE_CHARS)} characters each; longer ones are cut`;
const budget = `The Chairman reads from the question onward, newest first, up to about ${n(CHAIRMAN_BUDGET_CHARS)} characters in all. If there is more, the oldest messages after the question are left out; the question itself is always kept.`;

/**
 * What no request in Round Table can do, said once in the ask form: models are
 * given no tools (no web search, no browsing, no files), so they can only
 * answer from what they already know and the text in the conversation.
 */
export const NO_LIVE_ACCESS =
  'No live web search: Round Table gives the models no access to the web, links or live charts. They answer from their own knowledge and what you write or paste here.';

export const TOOL_SCOPE: Record<ScopeKey, ToolScope> = {
  synthesize: {
    uses: 'Uses both: the original answers and your follow-ups.',
    answers: `Yes, ${capped}.`,
    followUps: 'Yes: your follow-ups and their replies, critiques, Debate rounds and earlier results.',
    note: budget,
  },
  consensus: {
    uses: 'Uses both: the original answers and your follow-ups.',
    answers: `Yes, ${capped}.`,
    followUps: 'Yes: your follow-ups and their replies, critiques, Debate rounds and earlier results.',
    note: budget,
  },
  verdict: {
    uses: 'Uses both: the original answers, the Debate and your follow-ups.',
    answers: `Yes, with the Debate rounds, ${capped}.`,
    followUps: 'Yes: your follow-ups and their replies, critiques and earlier results.',
    note: budget,
  },
  debate: {
    uses: 'Uses the original answers only, not your follow-ups.',
    answers: `Yes: each model gets the question, its own latest answer and the others' latest answers, ${capped}. After a Debate, the latest answer is its Debate reply.`,
    followUps: 'No.',
    note: null,
  },
  redteam: {
    uses: "Uses the question, the Chairman's latest result and recent messages (answers or follow-ups), not the answers in full.",
    answers: `Only those among ${recent}.`,
    followUps: `Only those among ${recent}.`,
    note: `The question and the Chairman's latest result (if there is one) are sent up to ${n(REFERENCE_CHARS)} characters each.`,
  },
  critique: {
    uses: 'Uses that answer, plus recent messages.',
    answers: `That answer, up to ${n(REFERENCE_CHARS)} characters. Others only if among ${recent}.`,
    followUps: `Only those among ${recent}.`,
    note: null,
  },
  'redteam-answer': {
    uses: 'Uses that answer, plus recent messages.',
    answers: `That answer, up to ${n(REFERENCE_CHARS)} characters. Others only if among ${recent}.`,
    followUps: `Only those among ${recent}.`,
    note: null,
  },
  'chairman-review': {
    uses: 'Uses both: that answer and the discussion since the message it answered.',
    answers: `Yes: that answer and the other answers to the same message, ${capped}.`,
    followUps: 'Yes: those written after that message.',
    note: `The Chairman reads from that message onward, newest first, up to about ${n(CHAIRMAN_BUDGET_CHARS)} characters in all. If there is more, the oldest messages after it are left out; that message itself is always kept.`,
  },
  'follow-up': {
    uses: 'Goes only to the model shown, with the answer you follow up attached.',
    answers: `The answer you follow up, up to ${n(REFERENCE_CHARS)} characters (with up to ${PARENT_CHAIN_DEPTH} earlier steps of this thread). Others only if among ${recent}.`,
    followUps: `Earlier follow-ups only if among ${recent}.`,
    note: `Only the model shown answers now. Your follow-up and its reply stay in this conversation: later questions and tools can include them among the ${NEARBY_WINDOW} recent messages they receive, and the Chairman's tools read everything after the question.`,
  },
  retry: {
    uses: 'Sends the same request again, built from the messages written before the original request.',
    answers: 'As before the original request (if one of those answers was retried since, its new version is used).',
    followUps: 'Nothing written after the original request is added.',
    note: null,
  },
  ask: {
    uses: "Each model answers on its own and can't see the others' answers to this question.",
    answers: `Earlier answers only if among ${recent}.`,
    followUps: `Earlier follow-ups (including ones sent to a single model) only if among ${recent}.`,
    note: null,
  },
  'ask-chairman': {
    uses: "The Chairman reads this question's answers, after they finish, and writes one summary.",
    answers: `This question's answers only, ${capped}.`,
    followUps: 'No.',
    note: null,
  },
};

/** The question the whole-discussion tools work on, and what came after it. */
export interface ToolMaterial {
  /** Id of the question the tools use (the latest round), or null when there is no round yet. */
  questionId: string | null;
  /** Its number in the conversation (1-based). */
  number: number | null;
  /** Finished answers in that round. */
  answers: number;
  /** Your follow-ups after it (replies to answers). */
  followUps: number;
  /** Later questions that were not a new round (e.g. to one model), which the Chairman tools also read. */
  laterQuestions: number;
  /** Earlier tool results after it (Synthesize, Debate, Critique…), counted as requests made. */
  results: number;
}

export function toolMaterial(messages: Message[]): ToolMaterial {
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  const anchor = findAnchor(sorted);
  if (!anchor) return { questionId: null, number: null, answers: 0, followUps: 0, laterQuestions: 0, results: 0 };
  // Counted the way the Chairman tools read them: everything after the question, in order.
  const after = sorted.filter((m) => m.seq > anchor.seq && m.authorType === 'user');
  const own = sorted.filter((m) => m.requestMessageId === anchor.id);
  return {
    questionId: anchor.id,
    number: sorted.filter(isQuestion).findIndex((m) => m.id === anchor.id) + 1,
    answers: own.filter((m) => m.role === 'member' && isUsable(m)).length,
    followUps: after.filter((m) => m.mode === 'user' && m.parentMessageId).length,
    laterQuestions: after.filter(isQuestion).length,
    results: after.filter((m) => m.mode === 'action').length + (own.some((m) => m.role === 'chairman') ? 1 : 0),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Question 2: 3 answers, then 2 follow-ups and 1 earlier result." */
export function describeMaterial(m: ToolMaterial): string {
  if (!m.questionId) return 'No question with two or more answers yet.';
  const after = [
    m.followUps ? plural(m.followUps, 'follow-up') : null,
    m.laterQuestions ? plural(m.laterQuestions, 'later question') : null,
    m.results ? plural(m.results, 'earlier result') : null,
  ].filter(Boolean) as string[];
  const tail = after.length ? `, then ${after.length > 1 ? `${after.slice(0, -1).join(', ')} and ${after.at(-1)}` : after[0]}` : '';
  return `Question ${m.number}: ${plural(m.answers, 'answer')}${tail}.`;
}
