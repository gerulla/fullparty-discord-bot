import {
  announcementBroadcastRequestSchema,
  announcementRequestSchema,
  adminDiscordIdSchema,
  guildMemberDirectoryQuerySchema,
  guildSettingsChangeSchema,
  healthSnapshotSchema,
  userDmQueueSnapshotSchema,
} from "@fullparty/admin/schemas";
import { z } from "zod";

export const botBridgeSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/u);
export const botBridgePortSchema = z.coerce.number().int().min(1024).max(65_535);

export const botBridgeRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }),
  z.object({ action: z.literal("configuration-fullparty-check") }),
  z.object({
    action: z.literal("root-code"),
    discordId: z.string().regex(/^[1-9][0-9]{16,19}$/u),
    code: z.string().regex(/^\d{8}$/u),
  }),
  z.object({ action: z.literal("cache-refresh") }),
  z.object({ action: z.literal("guild-inventory-refresh") }),
  z.object({ action: z.literal("guild-cache-refresh"), guildId: adminDiscordIdSchema }),
  z.object({
    action: z.literal("guild-resources"),
    guildId: adminDiscordIdSchema,
    refresh: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("guild-update"),
    guildId: adminDiscordIdSchema,
    change: guildSettingsChangeSchema,
  }),
  z.object({
    action: z.literal("member-directory-load"),
    guildId: adminDiscordIdSchema,
    refresh: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("member-directory-read"),
    guildId: adminDiscordIdSchema,
    query: guildMemberDirectoryQuerySchema,
  }),
  z.object({ action: z.literal("template-test-targets") }),
  z.object({
    action: z.literal("template-test-send"),
    destination: z.object({ kind: z.enum(["dm", "channel"]), id: adminDiscordIdSchema }),
    messageJson: z.string().max(100_000),
    nonce: z.string().regex(/^[a-f0-9]{24}$/u),
  }),
  announcementRequestSchema.extend({ action: z.literal("announcement-preview") }),
  announcementBroadcastRequestSchema.extend({
    action: z.literal("announcement-broadcast"),
  }),
  z.object({ action: z.literal("announcement-overview") }),
]);

export const botBridgeStatusSchema = z.object({
  instanceId: z.uuid(),
  version: z.string(),
  revision: z.string().nullable().optional(),
  startedAt: z.iso.datetime(),
  ready: z.boolean(),
  health: healthSnapshotSchema,
  dmQueues: z.array(userDmQueueSnapshotSchema),
});

export type BotBridgeRequest = z.infer<typeof botBridgeRequestSchema>;
export type BotBridgeStatus = z.infer<typeof botBridgeStatusSchema>;
