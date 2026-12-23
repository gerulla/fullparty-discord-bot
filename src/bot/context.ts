import type { AdminStore } from "@fullparty/admin";
import type { AnnouncementService } from "../admin/announcements/service.js";
import type { DiscordPairing } from "../admin/discordPairing.js";
import type { TracePayloadStore } from "../admin/tracePayloadStore.js";
import type { UserDmRateLimiter } from "../dm/userDmRateLimiter.js";
import type { FullpartyApi } from "../fullparty/client.js";
import type { GuildRunReminderQueue } from "../guildAutomation/runReminderQueue.js";
import type { GuildRunRoleStore } from "../guildAutomation/runRoleStore.js";
import type { GuildMemberCacheScheduler } from "../guildMembership/memberCacheScheduler.js";
import type { GuildMemberCacheStore } from "../guildMembership/memberCacheStore.js";
import type { GuildSettingsStore } from "../guildSettings/store.js";
import type { SqliteGuildScheduleStore } from "../guildSchedule/store.js";
import type { FailureReporter } from "../health/failureReporter.js";
import type { Logger } from "../lib/logger.js";
import type { RuntimeLogBuffer } from "../lib/runtimeLogBuffer.js";
import type { TemplatePresentationPort } from "../messageTemplates/presentation.js";
import type { LatestPayloadStore } from "../payloads/latestPayloadStore.js";

export type BotContext = {
  adminApiToken?: string | undefined;
  adminStore?: AdminStore | undefined;
  announcements?: AnnouncementService | undefined;
  developmentJsonEnabled?: boolean | undefined;
  discordPairing?: DiscordPairing | undefined;
  failureReporter?: FailureReporter | undefined;
  fullparty: FullpartyApi;
  fullpartyWebBaseUrl: string;
  guildMemberCache?: GuildMemberCacheStore | undefined;
  guildMemberCacheScheduler?: GuildMemberCacheScheduler | undefined;
  guildRunRoles?: GuildRunRoleStore | undefined;
  guildRunReminderQueue?: GuildRunReminderQueue | undefined;
  guildSettings: GuildSettingsStore;
  guildScheduleStore?:
    | Pick<SqliteGuildScheduleStore, "get" | "requestRunDetectionRefresh">
    | undefined;
  logger: Logger;
  messageTemplates?: TemplatePresentationPort | undefined;
  payloadCommandAllowedUserId?: string | undefined;
  payloads: LatestPayloadStore;
  runtimeLogs?: RuntimeLogBuffer | undefined;
  tracePayloads?: Pick<TracePayloadStore, "capture"> | undefined;
  userDmRateLimiter?: UserDmRateLimiter | undefined;
};
