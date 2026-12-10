import { z } from "zod";

export const templateRevisionPlanSchema = z.record(
  z.string(),
  z.number().int().positive(),
);

// Missing keys in a captured plan use the built-in layout, not the current publication.
export type TemplateRevisionPlan = Readonly<z.infer<typeof templateRevisionPlanSchema>>;
