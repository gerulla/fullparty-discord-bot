import { z } from "zod";

export const adminUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.-]{2,63}$/u);

export const newAdminPasswordSchema = z.string().min(14).max(256);
export const adminDiscordIdSchema = z.string().regex(/^[1-9][0-9]{16,19}$/u);
export const discordPairingCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{24}$/u);
export const discordPairingChallengeSchema = z.object({
  code: discordPairingCodeSchema,
  expiresAt: z.iso.datetime(),
});

export const adminAccountSchema = z.object({
  id: z.uuid(),
  username: adminUsernameSchema,
  role: z.enum(["root", "staff"]),
  state: z.enum(["active", "disabled", "pending"]),
  discordId: adminDiscordIdSchema.nullable(),
  createdAt: z.iso.datetime(),
});

export const adminLoginResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("authenticated"), account: adminAccountSchema }),
  z.object({ status: z.literal("mfa_required") }),
]);

export type AdminAccount = z.infer<typeof adminAccountSchema>;
