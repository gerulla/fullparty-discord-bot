import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AdminHttpError,
  readAdminJson,
  writeAdminJson,
  type AdminAccessStore,
  type AdminPrincipal,
} from "@fullparty/admin";
import { z } from "zod";
import type { DiscordPairing } from "./discordPairing.js";

const prefix = "/admin/api/discord-identity";
const confirmation = z
  .object({ code: z.string().regex(/^[A-Za-z0-9_-]{24}$/u) })
  .strict();

export async function handleDiscordPairingRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  principal: AdminPrincipal,
  pairing: DiscordPairing,
  accounts: AdminAccessStore,
): Promise<boolean> {
  if (!url.pathname.startsWith(`${prefix}/`)) return false;
  if (request.method !== "POST")
    throw new AdminHttpError(405, "method_not_allowed", "Method not allowed.");
  if (principal.account.role !== "staff")
    throw new AdminHttpError(
      403,
      "identity_managed",
      "Root Discord verification is managed on the host.",
    );
  const { account, sessionDigest } = principal;
  switch (url.pathname.slice(prefix.length + 1)) {
    case "begin": {
      if (account.discordId)
        throw new AdminHttpError(
          409,
          "identity_linked",
          "Disconnect your existing Discord identity first.",
        );
      const challenge = pairing.begin(account.id, sessionDigest, Date.now());
      if (!challenge)
        throw new AdminHttpError(
          429,
          "pairing_rate_limited",
          "Wait before requesting another connection code.",
        );
      writeAdminJson(response, 200, { data: challenge });
      return true;
    }
    case "confirm": {
      if (account.discordId)
        throw new AdminHttpError(
          409,
          "identity_linked",
          "Disconnect your existing Discord identity first.",
        );
      const { code } = await readAdminJson(request, confirmation);
      const now = Date.now();
      const discordId = pairing.confirm(account.id, sessionDigest, code, now);
      if (!discordId)
        throw new AdminHttpError(
          400,
          "pairing_invalid",
          "The code is incorrect or expired.",
        );
      const result = accounts.setStaffDiscord(principal, discordId, now);
      if (result === "already_linked")
        throw new AdminHttpError(
          409,
          "identity_in_use",
          "That Discord account is already verified for another operator.",
        );
      if (result !== "updated")
        throw new AdminHttpError(
          401,
          "session_expired",
          "Sign in again before connecting Discord.",
        );
      writeAdminJson(response, 200, { data: { discordId } });
      return true;
    }
    case "disconnect": {
      const result = accounts.setStaffDiscord(principal, null, Date.now());
      if (result !== "updated")
        throw new AdminHttpError(
          401,
          "session_expired",
          "Sign in again before disconnecting Discord.",
        );
      pairing.cancel(account.id);
      writeAdminJson(response, 200, { data: { discordId: null } });
      return true;
    }
    default:
      throw new AdminHttpError(404, "not_found", "Route not found.");
  }
}
