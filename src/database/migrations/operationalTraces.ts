import type { DatabaseSync } from "node:sqlite";

export function operationalTraces(database: DatabaseSync): void {
  database.exec(`
    ALTER TABLE bot_failures ADD COLUMN trace_id TEXT;
    ALTER TABLE guild_run_reminder_jobs ADD COLUMN trace_id TEXT;
    ALTER TABLE user_dm_jobs ADD COLUMN trace_id TEXT;
    ALTER TABLE user_dm_jobs ADD COLUMN notification_type TEXT;
    CREATE INDEX IF NOT EXISTS bot_failures_trace_idx ON bot_failures(trace_id, occurred_at) WHERE trace_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS bot_failures_status_time_idx ON bot_failures(affects_health, occurred_at, id);
    CREATE INDEX IF NOT EXISTS bot_failures_signature_time_idx ON bot_failures(
      source, action, error_code, discord_guild_id, affects_health, occurred_at
    );
    CREATE INDEX IF NOT EXISTS automation_queue_trace_idx ON guild_run_reminder_jobs(trace_id) WHERE trace_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS automation_queue_guild_time_idx ON guild_run_reminder_jobs(discord_guild_id, created_at, id);
    CREATE INDEX IF NOT EXISTS dm_queue_trace_idx ON user_dm_jobs(trace_id) WHERE trace_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS dm_queue_time_idx ON user_dm_jobs(queued_at, id);
  `);
}
