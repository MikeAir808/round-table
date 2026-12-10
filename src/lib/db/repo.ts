/**
 * Persistence for conversations, messages and settings.
 * Every function takes the db handle so tests can use an in-memory database.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS, normalizeSettings, reconcileSettings } from '../council/defaults';
import type {
  AuthorType,
  ContextReport,
  ContextReportItem,
  Conversation,
  ConversationSummary,
  CouncilSettings,
  JobSpec,
  Message,
  MessageMode,
  ParticipantRole,
  ProviderId,
  RequestStatus,
  TokenUsage,
} from '../types';
import { transaction, type DB } from './index';

export const newId = () => randomUUID();
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

interface ConversationRow {
  id: string;
  title: string;
  title_is_custom: number;
  created_at: string;
  updated_at: string;
}

const toConversation = (r: ConversationRow): Conversation => ({
  id: r.id,
  title: r.title,
  titleIsCustom: !!r.title_is_custom,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createConversation(db: DB, title = 'New Table'): Conversation {
  const id = newId();
  const t = now();
  db.prepare('INSERT INTO conversations (id, title, title_is_custom, created_at, updated_at) VALUES (?, ?, 0, ?, ?)').run(id, title, t, t);
  return { id, title, titleIsCustom: false, createdAt: t, updatedAt: t };
}

export function getConversation(db: DB, id: string): Conversation | null {
  const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as unknown as ConversationRow | undefined;
  return row ? toConversation(row) : null;
}

export function listConversations(db: DB): ConversationSummary[] {
  const rows = db
    .prepare(
      `SELECT c.*, COUNT(m.seq) AS message_count, COALESCE(SUM(m.cost_usd), 0) AS total_cost
       FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
       GROUP BY c.id ORDER BY c.updated_at DESC`,
    )
    .all() as unknown as (ConversationRow & { message_count: number; total_cost: number })[];
  return rows.map((r) => ({ ...toConversation(r), messageCount: r.message_count, totalCostUsd: r.total_cost }));
}

export function renameConversation(db: DB, id: string, title: string, custom = true): void {
  db.prepare('UPDATE conversations SET title = ?, title_is_custom = ?, updated_at = ? WHERE id = ?').run(title, custom ? 1 : 0, now(), id);
}

export function touchConversation(db: DB, id: string): void {
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), id);
}

export function deleteConversation(db: DB, id: string): void {
  transaction(db, () => {
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  });
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

interface MessageRow {
  seq: number;
  id: string;
  conversation_id: string;
  author_type: string;
  participant_id: string | null;
  provider_id: string | null;
  model_id: string | null;
  display_name: string | null;
  role: string | null;
  content: string;
  created_at: string;
  completed_at: string | null;
  parent_message_id: string | null;
  referenced_message_ids: string;
  context_message_ids: string;
  request_message_id: string | null;
  round_id: string | null;
  round_label: string | null;
  mode: string;
  status: string;
  error: string | null;
  usage: string | null;
  cost_usd: number | null;
  latency_ms: number | null;
  mentions: string;
  job: string | null;
  billing: string | null;
  context_report?: string | null;
}

function parseJson<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  conversationId: r.conversation_id,
  seq: r.seq,
  authorType: r.author_type as AuthorType,
  participantId: r.participant_id,
  providerId: r.provider_id as ProviderId | null,
  modelId: r.model_id,
  displayName: r.display_name,
  role: r.role as ParticipantRole | null,
  content: r.content,
  createdAt: r.created_at,
  completedAt: r.completed_at,
  parentMessageId: r.parent_message_id,
  referencedMessageIds: parseJson<string[]>(r.referenced_message_ids, []),
  contextMessageIds: parseJson<string[]>(r.context_message_ids, []),
  requestMessageId: r.request_message_id,
  roundId: r.round_id,
  roundLabel: r.round_label,
  mode: r.mode as MessageMode,
  status: r.status as RequestStatus,
  error: r.error,
  usage: parseJson<TokenUsage | null>(r.usage, null),
  costUsd: r.cost_usd,
  latencyMs: r.latency_ms,
  mentions: parseJson<string[]>(r.mentions, []),
  job: parseJson<JobSpec | null>(r.job, null),
  billing: r.billing === 'plan' || r.billing === 'api' || r.billing === 'mock' ? r.billing : null,
  contextReport: parseReport(r.context_report ?? null),
});

/** A stored ContextReport, or null if missing or not in the expected shape (never guessed). */
function parseReport(s: string | null): ContextReport | null {
  const r = parseJson<ContextReport | null>(s, null);
  if (!r || r.v !== 1 || typeof r.answer !== 'string' || !Array.isArray(r.items) || !Array.isArray(r.omitted)) return null;
  const okItem = (i: ContextReportItem) =>
    i && typeof i.id === 'string' && Number.isFinite(i.sent) && Number.isFinite(i.total) && typeof i.fp === 'string';
  if (!r.items.every(okItem) || !r.omitted.every((x) => typeof x === 'string')) return null;
  return r;
}

export type MessageDraft = Omit<Message, 'id' | 'seq' | 'createdAt' | 'billing' | 'contextReport'> & {
  id?: string;
  createdAt?: string;
  billing?: Message['billing'];
};

export function insertMessage(db: DB, d: MessageDraft): Message {
  const id = d.id ?? newId();
  const createdAt = d.createdAt ?? now();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, author_type, participant_id, provider_id, model_id, display_name, role,
      content, created_at, completed_at, parent_message_id, referenced_message_ids, context_message_ids,
      request_message_id, round_id, round_label, mode, status, error, usage, cost_usd, latency_ms, mentions, job, billing)
     VALUES (@id, @conversationId, @authorType, @participantId, @providerId, @modelId, @displayName, @role,
      @content, @createdAt, @completedAt, @parentMessageId, @referencedMessageIds, @contextMessageIds,
      @requestMessageId, @roundId, @roundLabel, @mode, @status, @error, @usage, @costUsd, @latencyMs, @mentions, @job, @billing)`,
  ).run({
    id,
    conversationId: d.conversationId,
    authorType: d.authorType,
    participantId: d.participantId,
    providerId: d.providerId,
    modelId: d.modelId,
    displayName: d.displayName,
    role: d.role,
    content: d.content,
    createdAt,
    completedAt: d.completedAt,
    parentMessageId: d.parentMessageId,
    referencedMessageIds: JSON.stringify(d.referencedMessageIds),
    contextMessageIds: JSON.stringify(d.contextMessageIds),
    requestMessageId: d.requestMessageId,
    roundId: d.roundId,
    roundLabel: d.roundLabel,
    mode: d.mode,
    status: d.status,
    error: d.error,
    usage: d.usage ? JSON.stringify(d.usage) : null,
    costUsd: d.costUsd,
    latencyMs: d.latencyMs,
    mentions: JSON.stringify(d.mentions),
    job: d.job ? JSON.stringify(d.job) : null,
    billing: d.billing ?? null,
  });
  touchConversation(db, d.conversationId);
  return getMessage(db, id)!;
}

export type MessagePatch = Partial<
  Pick<
    Message,
    | 'content'
    | 'status'
    | 'error'
    | 'usage'
    | 'costUsd'
    | 'latencyMs'
    | 'completedAt'
    | 'contextMessageIds'
    | 'modelId'
    | 'providerId'
    | 'displayName'
    | 'billing'
    | 'contextReport'
    | 'job'
  >
>;

const COLUMN: Record<keyof MessagePatch, string> = {
  content: 'content',
  status: 'status',
  error: 'error',
  usage: 'usage',
  costUsd: 'cost_usd',
  latencyMs: 'latency_ms',
  completedAt: 'completed_at',
  contextMessageIds: 'context_message_ids',
  modelId: 'model_id',
  providerId: 'provider_id',
  displayName: 'display_name',
  billing: 'billing',
  contextReport: 'context_report',
  job: 'job',
};

/**
 * Update a message and return the new row, or null if the row no longer exists
 * (its conversation was deleted while a provider call was still running).
 */
export function updateMessage(db: DB, id: string, patch: MessagePatch): Message | null {
  const keys = Object.keys(patch) as (keyof MessagePatch)[];
  if (keys.length) {
    const sets = keys.map((k) => `${COLUMN[k]} = @${k}`).join(', ');
    const values: Record<string, string | number | null> = { id };
    for (const k of keys) {
      const v = patch[k];
      values[k] =
        k === 'usage' || k === 'contextMessageIds' || k === 'contextReport' || k === 'job' ? (v == null ? null : JSON.stringify(v)) : ((v ?? null) as string | number | null);
    }
    db.prepare(`UPDATE messages SET ${sets} WHERE id = @id`).run(values);
  }
  return getMessage(db, id);
}

export function getMessage(db: DB, id: string): Message | null {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageRow | undefined;
  return row ? toMessage(row) : null;
}

export function getMessages(db: DB, conversationId: string): Message[] {
  return (db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq').all(conversationId) as unknown as MessageRow[]).map(toMessage);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function getSettings(db: DB): CouncilSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'council'").get() as unknown as { value: string } | undefined;
  if (!row) return normalizeSettings(DEFAULT_SETTINGS);
  const raw = parseJson<Partial<CouncilSettings>>(row.value, DEFAULT_SETTINGS);
  const normalized = normalizeSettings(raw);
  // One-time repair of stored settings that can no longer work (retired model ids,
  // a disabled Chairman). The change is persisted and reported once in Settings.
  const { settings, changes } = reconcileSettings(normalized);
  // Upgrading from 1.2: seats had no billing mode and used paid API keys. They now use the plan.
  if ((raw.participants ?? []).some((p) => !p || (p as { billing?: string }).billing === undefined)) {
    changes.push(
      'Round Table now uses your subscription plans by default. Paid API keys are no longer used unless you switch a member to "Paid API key" in Council settings.',
    );
  }
  if (changes.length) {
    transaction(db, () => {
      writeSetting(db, 'council', JSON.stringify(settings));
      writeSetting(db, 'notices', JSON.stringify([...readNotices(db), ...changes]));
    });
  }
  return settings;
}

function writeSetting(db: DB, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

function readNotices(db: DB): string[] {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'notices'").get() as unknown as { value: string } | undefined;
  return parseJson<string[]>(row?.value ?? null, []);
}

/** Settings-migration notices not yet shown to the user; reading them clears them. */
export function takeSettingsNotices(db: DB): string[] {
  const notices = readNotices(db);
  if (notices.length) db.prepare("DELETE FROM settings WHERE key = 'notices'").run();
  return notices;
}

export function saveSettings(db: DB, settings: CouncilSettings): CouncilSettings {
  const clean = normalizeSettings(settings);
  writeSetting(db, 'council', JSON.stringify(clean));
  return clean;
}
