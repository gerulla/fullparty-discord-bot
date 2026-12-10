import type { DatabaseSync } from "node:sqlite";

export function messageTemplates(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE dashboard_template_revisions (
      id INTEGER PRIMARY KEY,
      target TEXT NOT NULL,
      definition TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('publish', 'rollback', 'restore_default')),
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      restored_from INTEGER REFERENCES dashboard_template_revisions(id)
    ) STRICT;
    CREATE INDEX dashboard_template_history ON dashboard_template_revisions(target, id DESC);
    CREATE TABLE dashboard_templates (
      target TEXT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 0,
      draft TEXT,
      published_revision INTEGER REFERENCES dashboard_template_revisions(id)
    ) STRICT;
  `);
}

export function automationTemplateRevisions(database: DatabaseSync): void {
  database.exec("ALTER TABLE guild_run_reminder_jobs ADD COLUMN template_revisions TEXT");
}
