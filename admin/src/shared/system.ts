import { z } from "zod";

export const botRuntimeStateSchema = z.enum(["offline", "starting", "online", "unknown"]);

export const botRestartSchema = z.object({
  id: z.uuid(),
  state: z.enum(["pending", "completed", "failed"]),
  requestedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  reason: z.string().nullable(),
});

export const adminSystemSnapshotSchema = z.object({
  dashboard: z.object({
    version: z.string(),
    startedAt: z.iso.datetime(),
    revision: z.string().nullable(),
  }),
  bot: z.object({
    state: botRuntimeStateSchema,
    version: z.string().nullable(),
    revision: z.string().nullable().optional(),
    instanceId: z.uuid().nullable(),
    startedAt: z.iso.datetime().nullable(),
    lastSeenAt: z.iso.datetime().nullable(),
    detail: z.string().nullable(),
  }),
  restart: botRestartSchema.nullable(),
  restartEnabled: z.boolean(),
});

export type AdminSystemSnapshot = z.infer<typeof adminSystemSnapshotSchema>;
export type BotRuntimeState = z.infer<typeof botRuntimeStateSchema>;
