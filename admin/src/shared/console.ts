import { z } from "zod";

export const consoleLevelSchema = z.enum(["debug", "info", "log", "warn", "error"]);
export const consoleEntrySchema = z.object({
  id: z.string(),
  timestamp: z.iso.datetime({ offset: true }),
  level: consoleLevelSchema,
  source: z.enum(["bot", "dashboard"]),
  message: z.string(),
  context: z.record(z.string(), z.string()),
});
export const consolePageSchema = z.object({
  entries: z.array(consoleEntrySchema),
  older: z.string().nullable(),
  head: z.string().nullable(),
  missed: z.boolean(),
  retentionDays: z.number().int().positive(),
});

export type ConsoleEntry = z.infer<typeof consoleEntrySchema>;
export type ConsolePage = z.infer<typeof consolePageSchema>;
