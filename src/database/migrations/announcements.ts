import type { DatabaseSync } from "node:sqlite";

export function announcements(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE admin_announcement_batches (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE TABLE admin_announcement_deliveries (
      batch_id TEXT NOT NULL REFERENCES admin_announcement_batches(id),
      guild_id TEXT NOT NULL,
      guild_name TEXT NOT NULL,
      channel_id TEXT,
      eligible INTEGER NOT NULL CHECK(eligible IN (0, 1)),
      reason TEXT,
      status TEXT NOT NULL CHECK(status IN
        ('queued', 'sending', 'sent', 'failed', 'unknown', 'skipped')),
      nonce TEXT NOT NULL,
      message_id TEXT,
      error TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(batch_id, guild_id)
    );
    CREATE INDEX admin_announcement_pending_idx
      ON admin_announcement_deliveries(status, batch_id);
    CREATE TABLE admin_announcement_previews (
      request_id TEXT PRIMARY KEY,
      discord_user_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      nonce TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sending', 'sent', 'failed', 'unknown')),
      message_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
}
