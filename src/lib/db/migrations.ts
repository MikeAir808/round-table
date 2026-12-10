/**
 * Versioned SQLite migrations. Append new migrations; never edit applied ones.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE conversations (
        id              TEXT PRIMARY KEY,
        title           TEXT NOT NULL,
        title_is_custom INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );

      -- seq gives a canonical, monotonic order; ids are UUIDs used everywhere else.
      CREATE TABLE messages (
        seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
        id                     TEXT NOT NULL UNIQUE,
        conversation_id        TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        author_type            TEXT NOT NULL,
        participant_id         TEXT,
        provider_id            TEXT,
        model_id               TEXT,
        display_name           TEXT,
        role                   TEXT,
        content                TEXT NOT NULL DEFAULT '',
        created_at             TEXT NOT NULL,
        completed_at           TEXT,
        parent_message_id      TEXT,
        referenced_message_ids TEXT NOT NULL DEFAULT '[]',
        context_message_ids    TEXT NOT NULL DEFAULT '[]',
        request_message_id     TEXT,
        round_id               TEXT,
        round_label            TEXT,
        mode                   TEXT NOT NULL,
        status                 TEXT NOT NULL,
        error                  TEXT,
        usage                  TEXT,
        cost_usd               REAL,
        latency_ms             INTEGER,
        mentions               TEXT NOT NULL DEFAULT '[]',
        job                    TEXT
      );
      CREATE INDEX idx_messages_conversation ON messages(conversation_id, seq);
      CREATE INDEX idx_messages_round ON messages(round_id);

      CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'record how each response was paid for',
    // 'plan' (subscription), 'api' (paid key) or 'mock'. Rows from 1.2 and earlier stay NULL.
    sql: `ALTER TABLE messages ADD COLUMN billing TEXT;`,
  },
  {
    version: 3,
    name: 'record what each answer was sent, as it was sent',
    // JSON ContextReport (lengths and fingerprints only). Rows from before stay NULL: "not recorded".
    // Additive: earlier versions of Round Table ignore the column.
    sql: `ALTER TABLE messages ADD COLUMN context_report TEXT;`,
  },
];
