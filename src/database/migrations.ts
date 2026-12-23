import type { DatabaseSync } from "node:sqlite";
import { announcements } from "./migrations/announcements.js";
import { automationQueue } from "./migrations/automationQueue.js";
import { dashboardDiscordPairing } from "./migrations/dashboardDiscordPairing.js";
import { dashboardGuildProfiles } from "./migrations/dashboardGuildProfiles.js";
import { dmQueue } from "./migrations/dmQueue.js";
import { dmRetries } from "./migrations/dmRetries.js";
import { dmDeliveryNonce } from "./migrations/dmDeliveryNonce.js";
import { failures } from "./migrations/failures.js";
import { guildSettings } from "./migrations/guildSettings.js";
import { guildGroupSlug } from "./migrations/guildGroupSlug.js";
import { guildSchedule } from "./migrations/guildSchedule.js";
import { guildScheduleFormat } from "./migrations/guildScheduleFormat.js";
import { guildScheduleModes } from "./migrations/guildScheduleModes.js";
import { memberCache } from "./migrations/memberCache.js";
import {
  automationTemplateRevisions,
  messageTemplates,
} from "./migrations/messageTemplates.js";
import { notificationDeliveryDedup } from "./migrations/notificationDeliveryDedup.js";
import { operationalTraces } from "./migrations/operationalTraces.js";
import { operationalConfiguration } from "./migrations/operationalConfiguration.js";
import { runRoles } from "./migrations/runRoles.js";
import { scheduleTemplateRevisions } from "./migrations/scheduleTemplateRevisions.js";
import { templateTestSends } from "./migrations/templateTestSends.js";
import { tracePayloads } from "./migrations/tracePayloads.js";

const migrations = [
  guildSettings,
  runRoles,
  automationQueue,
  memberCache,
  failures,
  dmQueue,
  guildSchedule,
  notificationDeliveryDedup,
  dmRetries,
  guildGroupSlug,
  guildScheduleModes,
  guildScheduleFormat,
  dmDeliveryNonce,
  announcements,
  messageTemplates,
  automationTemplateRevisions,
  dashboardDiscordPairing,
  templateTestSends,
  dashboardGuildProfiles,
  operationalTraces,
  operationalConfiguration,
  scheduleTemplateRevisions,
  tracePayloads,
];

export function migrateBotDatabase(database: DatabaseSync): void {
  database.exec(
    "CREATE TABLE IF NOT EXISTS bot_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const [index, migrate] of migrations.entries()) {
      const version = index + 1;
      if (
        database
          .prepare("SELECT version FROM bot_schema_migrations WHERE version = ?")
          .get(version)
      )
        continue;
      migrate(database);
      database
        .prepare("INSERT INTO bot_schema_migrations (version, applied_at) VALUES (?, ?)")
        .run(version, new Date().toISOString());
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
