import type { DatabaseSync } from "node:sqlite";

export function dashboardDiscordPairing(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE dashboard_discord_pairing (
      account_id TEXT PRIMARY KEY,
      session_scope TEXT NOT NULL,
      request_digest TEXT NOT NULL UNIQUE,
      response_digest TEXT,
      discord_id TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX dashboard_discord_pairing_expiry ON dashboard_discord_pairing(expires_at);
  `);
}
