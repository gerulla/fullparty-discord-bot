import { z } from "zod";

const optionalText = z.string().trim().min(1).nullish().catch(undefined);
const optionalInviteUrl = z
  .url({ protocol: /^https?$/u })
  .max(512)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password;
  })
  .nullish()
  .catch(undefined);

// Optional presentation data must not prevent a reminder or its automation.
export const joiningInstructionsSchema = z
  .object({
    discord_required: z.boolean().nullish().catch(undefined),
    voice: z.enum(["none", "listen", "mic"]).nullish().catch(undefined),
    gather_minutes: z.number().int().nonnegative().nullish().catch(undefined),
    invite_url: optionalInviteUrl,
    channel: optionalText,
    extra_steps: optionalText,
  })
  .nullish()
  .catch(undefined);

export type JoiningInstructions = NonNullable<z.infer<typeof joiningInstructionsSchema>>;
