import { z } from "zod";
import { messageTemplateSchema } from "./messageTemplates.js";

export const announcementTargetSchema = z.object({
  guildId: z.string(),
  guildName: z.string(),
  channelId: z.string().nullable(),
  status: z.enum(["ready", "skipped"]),
  detail: z.string().nullable(),
});
export type AnnouncementTarget = z.infer<typeof announcementTargetSchema>;

export const announcementDeliverySchema = announcementTargetSchema.extend({
  status: z.enum(["queued", "sending", "sent", "failed", "unknown", "skipped"]),
  messageId: z.string().nullable(),
});
export type AnnouncementDelivery = z.infer<typeof announcementDeliverySchema>;

export const announcementBatchSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  status: z.enum(["queued", "sending", "completed"]),
  deliveries: z.array(announcementDeliverySchema),
});
export type AnnouncementBatch = z.infer<typeof announcementBatchSchema>;

export const announcementOverviewSchema = z.object({
  previewRecipientId: z.string().nullable(),
  targetsRevision: z.string(),
  targets: z.array(announcementTargetSchema),
  batches: z.array(announcementBatchSchema),
});
export type AnnouncementOverview = z.infer<typeof announcementOverviewSchema>;

export const announcementOverviewResponseSchema = z.object({
  data: announcementOverviewSchema,
});
export const announcementBatchResponseSchema = z.object({
  data: announcementBatchSchema,
});
export const announcementPreviewResponseSchema = z.object({
  data: z.object({ messageId: z.string(), discordUserId: z.string() }),
});
export const announcementRequestSchema = z.object({
  messageJson: z
    .string()
    .min(1)
    .max(64 * 1024),
  requestId: z.uuid(),
});
export const announcementBroadcastRequestSchema = announcementRequestSchema.extend({
  targetsRevision: z.string().min(1).max(128),
});
export const announcementRenderRequestSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("source"),
    messageJson: announcementRequestSchema.shape.messageJson,
  }),
  z.strictObject({ mode: z.literal("visual"), definition: messageTemplateSchema }),
]);
export type AnnouncementRenderRequest = z.infer<typeof announcementRenderRequestSchema>;
export const announcementRenderResponseSchema = z.object({
  data: z.record(z.string(), z.unknown()),
});
