import type { DatabaseSync } from "node:sqlite";

export function dashboardGuildProfiles(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE dashboard_guild_profiles (
      discord_guild_id TEXT PRIMARY KEY,
      description TEXT,
      icon_url TEXT,
      channel_count INTEGER,
      role_count INTEGER,
      observed_at TEXT NOT NULL,
      departure_at TEXT,
      resources_json TEXT,
      resources_observed_at TEXT
    ) STRICT;
    CREATE INDEX dashboard_guild_profile_departure
      ON dashboard_guild_profiles(departure_at);
    CREATE INDEX IF NOT EXISTS bot_failures_guild_occurred_at_idx
      ON bot_failures (discord_guild_id, occurred_at);
  `);
}
