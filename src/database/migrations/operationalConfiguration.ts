import type { DatabaseSync } from "node:sqlite";

export function operationalConfiguration(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE dashboard_config_revisions (
      id INTEGER PRIMARY KEY,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('save', 'reset', 'restore')),
      restored_from INTEGER,
      config_json TEXT NOT NULL
    ) STRICT;
    CREATE TABLE dashboard_config_debug (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE dashboard_config_runtime (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      report_json TEXT NOT NULL
    ) STRICT;
  `);
}
