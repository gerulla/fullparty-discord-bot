import { z } from "zod";

export const runtimeLogLevelSchema = z.enum(["debug", "info", "warn", "error"]);
export const normalLogLevelSchema = runtimeLogLevelSchema.exclude(["debug"]);

export const operationalOverridesSchema = z
  .object({
    logLevel: normalLogLevelSchema,
    dmLimit: z.number().int().min(1).max(5),
    dmWindowMs: z.number().int().min(5_000).max(3_600_000),
    automationConcurrency: z.number().int().min(1).max(3),
    memberCacheRefreshMs: z.number().int().min(3_600_000).max(259_200_000),
  })
  .partial()
  .strict();

export const operationalValuesSchema = z.object({
  logLevel: runtimeLogLevelSchema,
  dmLimit: z.number().int().positive(),
  dmWindowMs: z.number().int().positive(),
  automationConcurrency: z.number().int().positive(),
  memberCacheRefreshMs: z.number().int().positive(),
});

export const operationalHostSchema = z.object({
  defaults: operationalValuesSchema,
  memberCachePurgeAfterMs: z.number().int().positive(),
  credentials: z.object({
    discord: z.boolean(),
    fullPartyApi: z.boolean(),
    webhookSignature: z.boolean(),
    rootMfa: z.boolean(),
  }),
});

export const operationalRuntimeSchema = z.object({
  active: operationalValuesSchema,
  host: operationalHostSchema,
  observedAt: z.iso.datetime(),
  startupRevision: z.number().int().nonnegative(),
  logObservedAt: z.iso.datetime(),
  debugUntil: z.iso.datetime().nullable(),
});

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), values: operationalOverridesSchema }).strict(),
  z
    .object({ action: z.literal("restore"), revision: z.number().int().positive() })
    .strict(),
  z.object({ action: z.literal("reset") }).strict(),
]);
export const operationalPreviewRequestSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    change,
  })
  .strict();
export const operationalChangeRequestSchema = operationalPreviewRequestSchema.extend({
  confirm: z.literal(true),
});

export const operationalFieldSchema = operationalValuesSchema.keyof();
export const operationalRevisionSchema = z.object({
  id: z.number().int().positive(),
  at: z.iso.datetime(),
  author: z.string(),
  action: z.enum(["save", "restore", "reset"]),
  restoredFrom: z.number().int().positive().nullable(),
});

export const operationalComparisonSchema = z.object({
  key: operationalFieldSchema,
  previous: z.union([z.number(), runtimeLogLevelSchema]).nullable(),
  next: z.union([z.number(), runtimeLogLevelSchema]).nullable(),
  mode: z.enum(["live", "restart"]),
});
export const operationalPreviewSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  values: operationalOverridesSchema,
  comparison: z.array(operationalComparisonSchema),
});

export const operationalStorageSchema = z.object({
  retentionDays: z.number().int().positive(),
  archiveBytes: z.number().nonnegative().nullable(),
  archiveFiles: z.number().int().nonnegative().nullable(),
  volumeFreeBytes: z.number().nonnegative().nullable(),
});

export const operationalConfigurationSchema = z.object({
  version: z.number().int().nonnegative(),
  values: operationalOverridesSchema,
  runtime: operationalRuntimeSchema.nullable(),
  planned: operationalValuesSchema.nullable(),
  ignoredOverrides: z.array(operationalFieldSchema),
  pending: z.array(operationalFieldSchema),
  botOnline: z.boolean(),
  requestedDebugUntil: z.iso.datetime().nullable(),
  history: z.array(operationalRevisionSchema),
  storage: operationalStorageSchema,
});

export const operationalDebugRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      minutes: z.union([z.literal(5), z.literal(15), z.literal(30)]),
    })
    .strict(),
  z.object({ action: z.literal("stop") }).strict(),
]);

export const operationalDiagnosticsSchema = z.object({
  checkedAt: z.iso.datetime(),
  checks: z.array(
    z.object({
      key: z.enum(["discord", "fullparty", "guild_cache", "automation_queue"]),
      status: z.enum(["ok", "warning", "unavailable", "failed"]),
      detail: z.string(),
      latencyMs: z.number().nonnegative().nullable(),
    }),
  ),
});

export type OperationalOverrides = z.infer<typeof operationalOverridesSchema>;
export type OperationalValues = z.infer<typeof operationalValuesSchema>;
export type OperationalField = z.infer<typeof operationalFieldSchema>;
export type OperationalHost = z.infer<typeof operationalHostSchema>;
export type OperationalRuntime = z.infer<typeof operationalRuntimeSchema>;
export type OperationalChange = z.infer<typeof operationalPreviewRequestSchema>;
export type OperationalConfiguration = z.infer<typeof operationalConfigurationSchema>;
export type OperationalPreview = z.infer<typeof operationalPreviewSchema>;
export type OperationalDiagnostics = z.infer<typeof operationalDiagnosticsSchema>;
