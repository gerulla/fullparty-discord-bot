import { z } from "zod";
import { adminDiscordIdSchema } from "./accounts.js";

export const guildPresenceSchema = z.enum([
  "active",
  "unavailable",
  "departed",
  "unknown",
]);
export const guildHealthToneSchema = z.enum([
  "healthy",
  "degraded",
  "unhealthy",
  "unknown",
]);
export const guildProfileSchema = z.object({
  id: adminDiscordIdSchema,
  name: z.string().nullable(),
  description: z.string().nullable(),
  iconUrl: z.url().nullable(),
  presence: guildPresenceSchema,
  health: guildHealthToneSchema,
  discordMemberCount: z.number().int().nonnegative().nullable(),
  linkedAt: z.string().nullable(),
  groupSlug: z.string().nullable(),
  observedAt: z.string().nullable(),
  departureAt: z.string().nullable(),
  channelCount: z.number().int().nonnegative().nullable(),
  roleCount: z.number().int().nonnegative().nullable(),
});
export const guildDirectoryQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  presence: z.enum(["current", "departed", "all"]).default("current"),
  linked: z.enum(["all", "linked", "unlinked"]).default("all"),
  health: z.enum(["all", "healthy", "degraded", "unhealthy", "unknown"]).default("all"),
  sort: z.enum(["name", "members", "health", "recent"]).default("name"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const guildDirectorySchema = z.object({
  guilds: z.array(guildProfileSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export const guildInventoryRefreshSchema = z.object({
  total: z.number().int().nonnegative(),
  observedAt: z.iso.datetime(),
});

export const guildMemberRefreshQuerySchema = z
  .object({
    refresh: z.enum(["true"]).optional(),
  })
  .strict();

export const guildMemberDirectoryQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  population: z.enum(["all", "people", "bots"]).default("all"),
  page: z.coerce.number().int().min(1).max(1_000).default(1),
});
export const guildMemberDirectorySchema = z.object({
  state: z.enum(["idle", "queued", "loading", "ready", "partial", "failed", "offline"]),
  detail: z.string().nullable(),
  capturedAt: z.string().nullable(),
  retryAt: z.string().nullable(),
  indexed: z.number().int().nonnegative(),
  expected: z.number().int().nonnegative().nullable(),
  matched: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  rows: z.array(
    z.object({
      id: adminDiscordIdSchema,
      username: z.string(),
      displayName: z.string(),
      avatarUrl: z.url().nullable(),
      bot: z.boolean(),
      roles: z.array(z.string()),
      additionalRoles: z.number().int().nonnegative(),
    }),
  ),
});

const optionalResource = adminDiscordIdSchema.nullable();
const settingsFields = z.object({
  botLogChannelId: optionalResource,
  runAnnouncementChannelId: optionalResource,
  botModeratorRoleId: optionalResource,
  upcomingRaiderRoleId: optionalResource,
  syncDiscordNamesToFf14: z.boolean(),
  scheduleMode: z.enum(["disabled", "timed_refresh", "run_detection"]),
  scheduleFormat: z.enum(["plain", "expanded", "interactive"]),
  scheduleRefreshIntervalDays: z.number().int().min(1).max(7),
});
export const guildSettingsChangeSchema = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/u),
    patch: settingsFields
      .partial()
      .strict()
      .refine((value) => Object.keys(value).length > 0),
    confirm: z.literal(true),
  })
  .strict();
export const guildResourceSnapshotSchema = z.object({
  revision: z.string(),
  updatedAt: z.string().nullable(),
  settings: settingsFields,
  overrides: z.array(
    z.object({
      activityId: z.number().int(),
      activityName: z.string(),
      roleId: adminDiscordIdSchema,
    }),
  ),
  channels: z.array(
    z.object({
      id: adminDiscordIdSchema,
      name: z.string(),
      kind: z.string(),
      viewable: z.boolean(),
      sendable: z.boolean(),
      canEmbed: z.boolean(),
      readHistory: z.boolean().default(false),
      canCopyOverwrites: z.boolean(),
      postChannel: z.boolean(),
    }),
  ),
  roles: z.array(
    z.object({
      id: adminDiscordIdSchema,
      name: z.string(),
      color: z.string().regex(/^#[0-9a-f]{6}$/iu),
      colorSecondary: z
        .string()
        .regex(/^#[0-9a-f]{6}$/iu)
        .nullable(),
      everyone: z.boolean(),
      managed: z.boolean(),
      assignable: z.boolean(),
    }),
  ),
  checks: z.array(
    z.object({
      name: z.string(),
      status: z.enum(["ready", "blocked", "unknown", "not_configured"]),
      detail: z.string(),
    }),
  ),
});

export const guildCacheQueueSchema = z.object({
  queued: z.boolean(),
  alreadyQueued: z.boolean(),
});
export const guildResourceResponseSchema = z.object({
  snapshot: guildResourceSnapshotSchema.nullable(),
  observedAt: z.string().nullable(),
  live: z.boolean(),
  reason: z.string().nullable(),
});

export type GuildProfile = z.infer<typeof guildProfileSchema>;
export type GuildDirectoryQuery = z.infer<typeof guildDirectoryQuerySchema>;
export type GuildInventoryRefresh = z.infer<typeof guildInventoryRefreshSchema>;
export type GuildMemberDirectory = z.infer<typeof guildMemberDirectorySchema>;
export type GuildMemberDirectoryQuery = z.infer<typeof guildMemberDirectoryQuerySchema>;
export type GuildResourceSnapshot = z.infer<typeof guildResourceSnapshotSchema>;
export type GuildSettingsChange = z.infer<typeof guildSettingsChangeSchema>;
