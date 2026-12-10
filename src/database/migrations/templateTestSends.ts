import type { DatabaseSync } from "node:sqlite";

export function templateTestSends(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE dashboard_template_tests (
      request_id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      template_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
      message_id TEXT,
      detail TEXT
    ) STRICT;
    CREATE INDEX dashboard_template_test_started ON dashboard_template_tests(started_at);
  `);
}
