import { z } from "zod";
import { adminDiscordIdSchema } from "./accounts.js";
import { templateFixtureSchema } from "./messageTemplates.js";

export const templateTestRequestSchema = z
  .object({
    requestId: z.uuid(),
    version: z.number().int().nonnegative(),
    fixture: templateFixtureSchema,
    source: z.enum(["draft", "published"]),
    destination: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("dm") }).strict(),
      z.object({ kind: z.literal("channel"), channelId: adminDiscordIdSchema }).strict(),
    ]),
    confirm: z.literal(true),
  })
  .strict();

export const templateTestTargetsSchema = z.object({
  online: z.boolean(),
  accountRole: z.enum(["root", "staff"]),
  verifiedDiscordId: adminDiscordIdSchema.nullable(),
  channels: z.array(
    z.object({
      id: adminDiscordIdSchema,
      guildName: z.string(),
      name: z.string(),
    }),
  ),
});

export const templateTestOutcomeSchema = z.object({
  status: z.enum(["sending", "sent", "failed", "unknown"]),
  messageId: adminDiscordIdSchema.nullable(),
  detail: z.string().nullable(),
});

export type TemplateTestRequest = z.infer<typeof templateTestRequestSchema>;
export type TemplateTestOutcome = z.infer<typeof templateTestOutcomeSchema>;
