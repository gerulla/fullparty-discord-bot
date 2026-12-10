import { createHash } from "node:crypto";
import {
  AdminHttpError,
  type AdminAccessStore,
  type AdminPrincipal,
} from "@fullparty/admin";
import type {
  TemplateTestOutcome,
  TemplateTestRequest,
} from "@fullparty/admin/contracts";
import {
  templateTestOutcomeSchema,
  templateTestTargetsSchema,
} from "@fullparty/admin/schemas";
import { z } from "zod";
import { BotBridgeUnavailable, type BotBridgeClient } from "./botBridgeClient.js";
import { markTemplateTest } from "./templateTestDiscord.js";
import type { TemplateTestStore } from "./templateTestStore.js";

export class TemplateTestService {
  public constructor(
    private readonly bridge: Pick<BotBridgeClient, "call">,
    private readonly store: TemplateTestStore,
    private readonly audit: AdminAccessStore,
  ) {}

  public async targets(principal: AdminPrincipal) {
    const account = {
      accountRole: principal.account.role,
      verifiedDiscordId: principal.account.discordId,
    };
    try {
      const channels = await this.bridge.call(
        { action: "template-test-targets" },
        templateTestTargetsSchema.shape.channels,
      );
      return { ...account, online: true, channels };
    } catch {
      return { ...account, online: false, channels: [] };
    }
  }

  public async send(
    principal: AdminPrincipal,
    target: string,
    request: TemplateTestRequest,
    buildMessage: () => Record<string, unknown>,
  ): Promise<TemplateTestOutcome> {
    const destination =
      request.destination.kind === "dm"
        ? { kind: "dm" as const, id: principal.account.discordId }
        : { kind: "channel" as const, id: request.destination.channelId };
    if (!destination.id)
      throw new AdminHttpError(
        403,
        "discord_identity_required",
        "Verify your own Discord account before sending a test DM.",
      );
    // Validate before reserving; the bridge validates again before reaching Discord.
    const message = buildMessage();
    const messageJson = JSON.stringify(message);
    markTemplateTest(messageJson);
    const now = Date.now();
    if (!this.audit.isCurrentPrincipal(principal, now))
      throw new AdminHttpError(
        401,
        "session_expired",
        "Reload your session before sending a test.",
      );
    const existing = this.store.reserve(
      request.requestId,
      principal.account.id,
      target,
      JSON.stringify([
        target,
        request.version,
        request.fixture,
        request.source,
        destination,
        message,
      ]),
      now,
    );
    if (existing) return existing;
    this.audit.audit(
      principal.account.id,
      "template_test.requested",
      target,
      "success",
      now,
    );
    let outcome: TemplateTestOutcome;
    try {
      outcome = await this.bridge.call(
        {
          action: "template-test-send",
          messageJson,
          destination: { kind: destination.kind, id: destination.id },
          nonce: createHash("sha256")
            .update(request.requestId)
            .digest("hex")
            .slice(0, 24),
        },
        templateTestOutcomeSchema.extend({
          status: z.enum(["sent", "failed", "unknown"]),
        }),
      );
    } catch (error) {
      if (error instanceof BotBridgeUnavailable && error.connectionRefused)
        outcome = {
          status: "failed",
          messageId: null,
          detail: "The Discord bot is offline. No test was queued.",
        };
      else if (
        error instanceof AdminHttpError &&
        ((error.status >= 400 && error.status < 500) || error.code === "bot_not_ready")
      )
        outcome = { status: "failed", messageId: null, detail: error.message };
      else
        outcome = {
          status: "unknown",
          messageId: null,
          detail:
            "Delivery could not be confirmed. Check the test destination before trying again.",
        };
    }
    this.store.finish(request.requestId, outcome, Date.now());
    this.audit.audit(
      principal.account.id,
      "template_test.finished",
      target,
      outcome.status === "sent" ? "success" : "failed",
      Date.now(),
    );
    return outcome;
  }
}
