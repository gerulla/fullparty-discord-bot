import { z } from "zod";
import { adminDiscordIdSchema } from "./accounts.js";

export const activityKinds = [
  "events",
  "commands",
  "dms",
  "guild-messages",
  "dm-queue",
  "automation",
  "jobs",
  "failures",
] as const;
export const activityKindSchema = z.enum(activityKinds);
export const activityWindowSchema = z.enum(["24h", "7d", "30d"]);
export const activityStatusSchema = z.enum([
  "accepted",
  "failed",
  "succeeded",
  "sent",
  "skipped",
  "queued",
  "retrying",
  "unknown",
  "completed",
  "partial",
  "processing",
  "warn",
  "error",
]);
const cursor = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|[1-9]\d{0,14}$/u);

export const activityQuerySchema = z
  .object({
    window: activityWindowSchema.default("24h"),
    q: z.string().trim().max(80).default(""),
    status: activityStatusSchema.optional(),
    guild: adminDiscordIdSchema.optional(),
    trace: z.uuid().optional(),
    type: z.string().min(1).max(100).optional(),
    impact: z.enum(["health", "non-health"]).optional(),
    before: cursor.optional(),
    after: cursor.optional(),
  })
  .refine((value) => !(value.before && value.after));

export const activityRowSchema = z.object({
  id: z.number().int().positive(),
  kind: activityKindSchema,
  at: z.string(),
  title: z.string(),
  status: activityStatusSchema,
  guildId: z.string().nullable(),
  guildName: z.string().nullable(),
  subtitle: z.string().nullable(),
  code: z.string().nullable(),
  trace: z.uuid().nullable(),
});
export const activityPageSchema = z.object({
  rows: z.array(activityRowSchema),
  types: z.array(z.string()),
  total: z.number().int().nonnegative(),
  before: cursor.nullable(),
  after: cursor.nullable(),
});
export const activityDetailSchema = z.object({
  record: activityRowSchema,
  summary: z.string(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  hints: z.array(z.string()),
  related: z.array(activityRowSchema),
  opsNotes: z.array(z.string()),
});
export const dmQueueOverviewSchema = z.object({
  awaiting: z.number().int().nonnegative(),
  retrying: z.number().int().nonnegative(),
  unknown24h: z.number().int().nonnegative(),
  oldestAt: z.string().nullable(),
});

export const activityPayloadSourceSchema = z.enum([
  "webhook",
  "webhook_result",
  "interaction",
  "fullparty_request",
  "fullparty_response",
  "automation_input",
  "automation_result",
  "discord_dm",
  "discord_channel",
]);
export const activityPayloadSummarySchema = z.object({
  id: z.number().int().positive(),
  capturedAt: z.string(),
  source: activityPayloadSourceSchema,
  label: z.string(),
  bytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export const activityPayloadListSchema = z.object({
  captures: z.array(activityPayloadSummarySchema),
  next: z.number().int().positive().nullable(),
});
export const activityPayloadDetailSchema = activityPayloadSummarySchema.extend({
  json: z.string(),
});
export type ActivityPayloadSource = z.infer<typeof activityPayloadSourceSchema>;
export type ActivityPayloadDetail = z.infer<typeof activityPayloadDetailSchema>;

export type ActivityKind = z.infer<typeof activityKindSchema>;
export type ActivityQuery = z.infer<typeof activityQuerySchema>;
export type ActivityRow = z.infer<typeof activityRowSchema>;
export type ActivityPage = z.infer<typeof activityPageSchema>;
export type ActivityDetail = z.infer<typeof activityDetailSchema>;
