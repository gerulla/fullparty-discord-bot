import { z } from "zod";

const fieldKey = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/u;
export const templateKeySchema = z.string().regex(/^[a-z][a-z0-9_.:-]{1,159}$/u);
const variableKey = z.string().max(120).regex(fieldKey);
const text = z.string().max(4000);
const url = z.string().max(2048);
const color = z.number().int().min(0).max(0xffffff);
const condition = { when: variableKey.optional() };

const link = z.strictObject({
  label: z.string().max(240),
  url,
  emoji: z.string().min(1).max(32).optional(),
  ...condition,
});
const lineSchema = z.strictObject({
  text,
  blankBefore: z.boolean().optional(),
  ...condition,
});
const textContent = { text, lines: z.array(lineSchema).max(20).optional() };
const leafSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), ...textContent, ...condition }),
  z.strictObject({
    type: z.literal("separator"),
    large: z.boolean(),
    divider: z.boolean().optional(),
    ...condition,
  }),
  z.strictObject({
    type: z.literal("section"),
    ...textContent,
    thumbnail: url,
    alt: z.string().max(1024),
    button: link.optional(),
    ...condition,
  }),
  z.strictObject({
    type: z.literal("image"),
    url,
    alt: z.string().max(1024),
    ...condition,
  }),
  z.strictObject({ type: z.literal("links"), links: z.array(link).max(5), ...condition }),
  z.strictObject({
    type: z.literal("list"),
    field: variableKey,
    line: z.string().max(800),
    limit: z.number().int().min(1).max(12),
    sections: z
      .strictObject({
        thumbnail: url,
        between: z.enum(["none", "space", "divider"]),
      })
      .optional(),
    ...condition,
  }),
]);

const card = z.strictObject({
  type: z.literal("card"),
  color: color.optional(),
  colorFrom: variableKey.optional(),
  blocks: z.array(leafSchema).max(20),
  repeat: z
    .strictObject({ field: variableKey, limit: z.number().int().min(1).max(25) })
    .optional(),
  ...condition,
});
const botControls = z.strictObject({
  type: z.literal("controls"),
  links: z.array(link).max(5),
});
const classic = z.strictObject({
  version: z.literal(1),
  mode: z.literal("classic"),
  content: text,
  lines: z.array(lineSchema).max(20).optional(),
  repeatedContent: z
    .strictObject({ field: variableKey, text, limit: z.number().int().min(1).max(25) })
    .optional(),
  closingLines: z.array(lineSchema).max(20).optional(),
  fitContent: z.boolean().optional(),
  embed: z
    .strictObject({
      title: text,
      description: text,
      footer: text,
      color: color.optional(),
      colorFrom: variableKey.optional(),
      image: url,
      thumbnail: url,
      url,
      timestamp: variableKey.optional(),
      repeatedFields: z
        .strictObject({
          field: variableKey,
          label: text,
          value: text,
          inlineFrom: variableKey.optional(),
        })
        .optional(),
      fields: z
        .array(
          z.strictObject({ label: text, value: text, inline: z.boolean(), ...condition }),
        )
        .max(25),
    })
    .optional(),
  links: z.array(link).max(5),
});

export const messageTemplateSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    version: z.literal(1),
    mode: z.literal("original"),
    replacements: z
      .array(z.strictObject({ find: z.string().min(1).max(400), text }))
      .max(20),
  }),
  z.strictObject({
    version: z.literal(1),
    mode: z.literal("components"),
    blocks: z.array(z.union([leafSchema, card, botControls])).max(30),
    fitText: z.boolean().optional(),
  }),
  classic,
]);

export const templateScalarKindSchema = z.enum([
  "text",
  "number",
  "boolean",
  "timestamp",
  "url",
  "formatted",
]);
export const templateFieldSchema = z.object({
  key: variableKey,
  label: z.string(),
  description: z.string(),
  kind: z.union([templateScalarKindSchema, z.literal("list")]),
  optional: z.boolean(),
  items: z
    .array(
      z.object({ key: variableKey, label: z.string(), kind: templateScalarKindSchema }),
    )
    .optional(),
});

export const templateTargetSchema = z.object({
  key: templateKeySchema,
  section: z.enum(["notifications", "webhooks"]),
  event: z.string(),
  variant: z.string(),
  title: z.string(),
  description: z.string(),
  audience: z.enum(["recipient", "guild", "owner"]),
  destination: z.string(),
  fields: z.array(templateFieldSchema),
});

export const templateTriggerSchema = z.object({
  event: z.string(),
  description: z.string(),
  outputs: z.array(templateKeySchema),
});

export const templateHistorySchema = z.object({
  id: z.number().int().positive(),
  action: z.enum(["publish", "rollback", "restore_default"]),
  createdAt: z.iso.datetime(),
  author: z.string(),
  restoredFrom: z.number().int().positive().nullable(),
});

export const templateEditorSchema = z.object({
  target: templateTargetSchema,
  version: z.number().int().nonnegative(),
  draft: messageTemplateSchema,
  hasDraft: z.boolean(),
  published: messageTemplateSchema,
  publishedRevision: z.number().int().positive().nullable(),
  history: z.array(templateHistorySchema),
});

export const templatePreviewSchema = z.object({
  message: z.record(z.string(), z.unknown()).nullable(),
  warnings: z.array(z.string()),
  examples: z.record(variableKey, z.string().nullable()).optional(),
});

export const templateFixtureSchema = z.enum([
  "example",
  "minimal",
  "extended",
  "boundary",
]);
export type MessageTemplate = z.infer<typeof messageTemplateSchema>;
export type TemplateField = z.infer<typeof templateFieldSchema>;
export type TemplateTarget = z.infer<typeof templateTargetSchema>;
export type TemplateHistory = z.infer<typeof templateHistorySchema>;
export type TemplateTrigger = z.infer<typeof templateTriggerSchema>;
export type TemplateEditor = z.infer<typeof templateEditorSchema>;
export type TemplatePreview = z.infer<typeof templatePreviewSchema>;
export type TemplateFixture = z.infer<typeof templateFixtureSchema>;
export type TemplateBlock = Extract<
  MessageTemplate,
  { mode: "components" }
>["blocks"][number];
export type TemplateLeaf = z.infer<typeof leafSchema>;
export type TemplateLink = z.infer<typeof link>;
export type TemplateLine = z.infer<typeof lineSchema>;
