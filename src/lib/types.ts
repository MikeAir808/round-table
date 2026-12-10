/**
 * Core domain types for Round Table.
 *
 * These types are shared by the server (persistence, orchestration, providers)
 * and the client (rendering, composer routing preview). Keep this file free of
 * runtime imports so it can be used anywhere.
 */

// ---------------------------------------------------------------------------
// Providers & participants
// ---------------------------------------------------------------------------

/** A vendor/API integration. Several council seats could share one provider. */
export type ProviderId = 'openai' | 'anthropic' | 'xai' | 'mock';

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * How a seat is paid for.
 *  - 'plan': the user's own subscription (ChatGPT plan, Claude plan through
 *    Claude Code, Grok plan through Grok Build). The default.
 *  - 'api': a paid developer API key. Only ever used when the user explicitly
 *    chooses it for a seat — Round Table never switches to it on its own.
 */
export type BillingMode = 'plan' | 'api';

/** The subscription connections Round Table knows how to use. */
export type ConnectionId = 'chatgpt' | 'claude-code' | 'grok-build';

/** The four honest status labels shown to the user. */
export type ConnectionState = 'connected' | 'signin' | 'limit' | 'unavailable';

/** How firmly the provider documents this kind of connection. */
export type SupportLevel = 'documented' | 'personal-use' | 'unverified';

/**
 * One sign-in attempt started from Round Table (Claude Code / Grok Build run
 * their own login). Held in memory only; the link is never written to disk,
 * logged or reused by another attempt.
 */
export interface SignInProgress {
  /** Identifies this attempt; links and results from other attempts are never mixed in. */
  attemptId: string;
  /**
   * starting  — the tool is starting its own sign-in
   * waiting   — waiting for you to approve in the browser
   * checking  — the tool finished; Round Table is confirming the sign-in with the tool's own status
   * connected — confirmed signed in (from the real status check)
   * failed / cancelled / timed_out — ended; nothing was changed by Round Table
   */
  phase: 'starting' | 'waiting' | 'checking' | 'connected' | 'failed' | 'cancelled' | 'timed_out';
  /** A verified sign-in link for this attempt (https, provider's own site, finishes by itself without a code). */
  url: string | null;
  /** True once the tool has been running a while without offering a link Round Table can use. */
  noLink: boolean;
  /** Why an offered link was not shown (e.g. it would end on a code page), if that happened. */
  linkProblem: string | null;
  startedAt: string;
  /** When Round Table stops waiting for this attempt. */
  endsAt: string;
  message: string | null;
}

export interface ConnectionStatus {
  id: ConnectionId;
  /** e.g. "ChatGPT plan" */
  name: string;
  /** The provider this connection serves ("openai", "anthropic", "xai"). */
  providerId: Exclude<ProviderId, 'mock'>;
  state: ConnectionState;
  /** One plain-language sentence explaining the state. */
  detail: string;
  support: SupportLevel;
  account?: string | null;
  plan?: string | null;
  /** When a usage limit is expected to reset, if the provider said. */
  limitResetsAt?: string | null;
  /** Models the plan offers (ChatGPT lists them; Claude Code takes aliases). */
  models?: { id: string; label: string }[];
  /** Paid-API configuration Round Table found and is deliberately ignoring or refusing. */
  conflicts: string[];
  /** Extra step the user can take, used to choose which buttons to show. */
  action?: 'signin' | 'install' | 'enable-experimental' | 'fix-conflict' | null;
  /** Local tool version (Claude Code / Grok Build), if relevant. */
  toolVersion?: string | null;
  /** A sign-in started from Round Table is in progress. */
  signingIn?: boolean;
  /** Progress of the latest sign-in attempt started from Round Table (live, memory only). */
  signIn?: SignInProgress | null;
  /** Signed in (even if not usable right now), so offer "Sign out". */
  signedIn?: boolean;
  /** A one-time message to show (e.g. "You're using your ChatGPT plan"). */
  notice?: string | null;
  checkedAt: string;
}

/**
 * What a provider/model actually supports. Orchestration and the settings UI
 * consult this rather than assuming every API accepts the same parameters.
 */
export interface Capabilities {
  streaming: boolean;
  systemPrompt: boolean;
  temperature: boolean;
  /** Supported reasoning/effort levels, or null when the model has no such control. */
  reasoningEfforts: ReasoningEffort[] | null;
  usageReporting: boolean;
  tools: boolean;
  imageInput: boolean;
}

export interface ModelPricing {
  /** USD per 1M input tokens (standard, short-context rate). */
  inputPerMTok: number;
  /** USD per 1M output tokens (standard, short-context rate). */
  outputPerMTok: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  description?: string;
  capabilities?: Partial<Capabilities>;
  pricing?: ModelPricing;
  maxOutputTokens?: number;
}

export interface ModelParams {
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffort;
}

/**
 * A seat at the table. The seat id (e.g. "claude") is stable and is what
 * messages reference; the provider/model behind it can change, and the
 * display name is a user-editable alias. `role` is reserved for future council
 * roles (Researcher, Skeptic, ...).
 */
export interface ParticipantConfig {
  id: string;
  providerId: ProviderId;
  modelId: string;
  displayName: string;
  /** Extra @mention handles, matched case-insensitively (e.g. "GPT", "xAI"). */
  handles: string[];
  enabled: boolean;
  /** Accent colour used for the seat's visual identity. */
  accent: string;
  role?: string;
  params: ModelParams;
  /** Who pays for this seat's requests. Defaults to the user's plan. */
  billing: BillingMode;
  /**
   * Model used when billing is 'plan' (a ChatGPT plan model slug, a Claude
   * Code model alias such as "opus", or empty for the tool's default).
   * `modelId` above remains the paid-API model.
   */
  planModel?: string;
}

export interface CouncilSettings {
  version: 1;
  participants: ParticipantConfig[];
  /** Seat id of the designated Chairman. */
  chairmanId: string;
  /** Opt-in features that are not officially documented by the provider. */
  experimental?: { grokBuild?: boolean };
  /**
   * Runtime only, never saved: seats that are switched on but cannot be called
   * right now (not connected, limit reached…), with the reason. Seats listed
   * here are treated as disabled by routing so they are never called.
   */
  unavailable?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export type AuthorType = 'user' | 'model' | 'system';

/**
 * Why a message exists. User messages are `user` (typed) or `action` (a
 * council action button such as DEBATE). Model messages carry the mode they
 * were generated under.
 */
export type MessageMode =
  | 'user'
  | 'action'
  | 'independent'
  | 'directed'
  | 'critique'
  | 'debate'
  | 'redteam'
  | 'synthesis'
  | 'verdict'
  | 'consensus'
  | 'chairman'
  | 'review'
  | 'handoff'
  | 'handoff_reply'
  | 'notice';

export type RequestStatus =
  | 'waiting'
  | 'thinking'
  | 'responding'
  | 'finished'
  | 'error'
  | 'cancelled';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

export type ParticipantRole = 'member' | 'chairman';

export interface Message {
  id: string;
  conversationId: string;
  /** Monotonic insertion order within the database; the canonical ordering. */
  seq: number;
  authorType: AuthorType;
  participantId: string | null;
  providerId: ProviderId | null;
  modelId: string | null;
  /** Display alias at the time the message was produced. */
  displayName: string | null;
  role: ParticipantRole | null;
  content: string;
  createdAt: string;
  completedAt: string | null;
  /** Explicit reply-to relationship. */
  parentMessageId: string | null;
  /** Messages this one explicitly responds to / was given as material. */
  referencedMessageIds: string[];
  /** Every message that was included in the model's context (transparency). */
  contextMessageIds: string[];
  /** The user/action message that triggered this model message. */
  requestMessageId: string | null;
  /** All messages created by one user turn share a round id. */
  roundId: string | null;
  roundLabel: string | null;
  mode: MessageMode;
  status: RequestStatus;
  error: string | null;
  usage: TokenUsage | null;
  costUsd: number | null;
  /** How this response was paid for: the user's plan, a paid API key, or the mock. Null for user messages and pre-1.3 rows. */
  billing: 'plan' | 'api' | 'mock' | null;
  latencyMs: number | null;
  /** For user messages: seat ids that were addressed. */
  mentions: string[];
  /** For model messages: the job that produced it (used for retry). */
  job: JobSpec | null;
  /**
   * For model messages from 1.5.0 preview.3 on: what was sent with the request
   * that produced this text, recorded at the time. Null for older answers
   * (and while an answer is being written or retried): "not recorded".
   */
  contextReport: ContextReport | null;
}

/**
 * The send-time record behind an answer's Details. Small: lengths and
 * fingerprints, never the texts themselves.
 */
export interface ContextReport {
  /** Format version. */
  v: 1;
  /** Fingerprint of this answer's own text when the record was written; a record whose answer text has changed since (e.g. retried by an older version) is not used. */
  answer: string;
  /** Each earlier message sent with the request, in conversation order. */
  items: ContextReportItem[];
  /** Chairman requests: messages left out by the character budget. */
  omitted: string[];
}

export interface ContextReportItem {
  id: string;
  /** Characters of the message that were sent. */
  sent: number;
  /** Its length then. */
  total: number;
  /** Fingerprint of its text then (see lib/fingerprint.ts). */
  fp: string;
}

export interface Conversation {
  id: string;
  title: string;
  titleIsCustom: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationSummary extends Conversation {
  messageCount: number;
  totalCostUsd: number;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export type SynthesisKind = 'synthesis' | 'verdict' | 'consensus' | 'chairman' | 'review';

/**
 * One model call. Jobs are fully resolved at planning time (targets,
 * references, mode) so that a job can be persisted and replayed exactly for
 * retries.
 */
export type AuditCoverage = 'complete' | 'separate' | 'partial';

/** What one Red Team audit request is given, decided when it is planned (Retry sends the same). */
export interface AuditJob {
  /** The question whose original answers are audited. */
  questionId: string;
  /** The original answers this request audits (all of them, or one with coverage 'separate'). */
  answerIds: string[];
  /** Your own later messages on this question (information you added), sent with the question. */
  evidenceIds: string[];
  /** Earlier critiques and Red Team results on this question, included only when chosen. */
  critiqueIds: string[];
  coverage: AuditCoverage;
  /** How many audits of this question had been run before this one. */
  priorAudits: number;
  /** The characters one request may carry (question, answers and critiques together). */
  budgetChars: number;
  /**
   * Set when you chose, on Retry, to send a complete (or one-answer) audit as a partial one,
   * because it could no longer be sent complete (1.5.0-rc.3): the coverage it was asked for.
   * A Retry never makes that change by itself.
   */
  retriedFrom?: 'complete' | 'separate';
}

export interface JobSpec {
  participantId: string;
  role: ParticipantRole;
  mode: MessageMode;
  /** The user's request (mentions normalised) or an action instruction. */
  instruction: string;
  referencedMessageIds: string[];
  parentMessageId: string | null;
  /** Original council question for actions/debates, if one exists. */
  anchorMessageId: string | null;
  roundLabel: string | null;
  /** When true, finished outputs of the previous stage are added as references. */
  includePreviousStage?: boolean;
  debate?: { round: number; ownMessageId: string | null; otherMessageIds: string[] };
  redteam?: { target: 'idea' | 'message' | 'answers'; targetMessageId: string | null };
  /** Red Team: audit the answers — exactly what this review is given (see orchestration/audit.ts). */
  audit?: AuditJob;
  synthesisKind?: SynthesisKind;
  handoff?: { fromParticipantId: string; toParticipantId: string };
  /** Seats that were expected but have no usable answer (shown to the Chairman). */
  missingParticipantIds?: string[];
}

export interface PlannedUserMessage {
  mode: 'user' | 'action';
  content: string;
  mentions: string[];
  parentMessageId: string | null;
  referencedMessageIds: string[];
}

export interface TurnPlan {
  userMessage: PlannedUserMessage;
  /** Stages run sequentially; jobs within a stage run concurrently. */
  stages: JobSpec[][];
  roundLabel: string | null;
  notices: string[];
}

// ---------------------------------------------------------------------------
// API contracts
// ---------------------------------------------------------------------------

export type CouncilAction =
  | { kind: 'synthesize' }
  | { kind: 'verdict' }
  | { kind: 'consensus' }
  | { kind: 'debate' }
  | { kind: 'redteam'; target: 'idea' | 'message'; messageId?: string; participantIds?: string[] }
  /**
   * Red Team: audit the answers. The reviewers get the question, what you added under it and every
   * original answer in full; earlier critiques only when `critiques` is true. `coverage` is how
   * material that doesn't fit in one request is handled: never cut ('complete', the default),
   * one complete answer per request ('separate'), or cut to fit and labelled partial ('partial').
   */
  | {
      kind: 'redteam';
      target: 'answers';
      critiques?: boolean;
      coverage?: AuditCoverage;
      participantIds?: string[];
      /** The question to audit; the newest one when left out. */
      questionId?: string;
    }
  | { kind: 'critique'; messageId: string; participantIds: string[] }
  | { kind: 'chairman_review'; messageId: string };

export type TurnRequest =
  | {
      type: 'message';
      conversationId?: string;
      text: string;
      parentMessageId?: string | null;
      referencedMessageIds?: string[];
      /** Two or more models picked for a new question: they answer as their own independent round. */
      newRound?: boolean;
    }
  | { type: 'action'; conversationId: string; action: CouncilAction }
  | {
      type: 'retry';
      conversationId: string;
      messageId: string;
      /** Red Team audits only: you chose to send this Retry as a partial audit (cut to fit, labelled partial). */
      coverage?: 'partial';
    };

/** Events streamed (as NDJSON) from the turn endpoint to the client. */
export type TurnEvent =
  | { type: 'conversation'; conversation: Conversation }
  | { type: 'message'; message: Message }
  | { type: 'status'; messageId: string; status: RequestStatus }
  | { type: 'delta'; messageId: string; text: string }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; text: string }
  | { type: 'end' };

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  models: ModelInfo[];
  capabilities: Capabilities;
  key: { configured: boolean; source: 'env' | 'local' | null; hint: string | null; envVar: string };
}

export interface SettingsResponse {
  settings: CouncilSettings;
  providers: ProviderStatus[];
  /** Subscription connections and their current status. */
  connections: ConnectionStatus[];
  mockMode: boolean;
  /** Simulated mode only: seats shown as not connected (ROUND_TABLE_MOCK_UNAVAILABLE). */
  mockUnavailable?: string[];
  /** One-time notices about stored settings that were repaired on load (e.g. a retired model id). */
  notices: string[];
}
