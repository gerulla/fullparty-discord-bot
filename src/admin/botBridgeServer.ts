import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import {
  AdminAnnouncementError,
  AdminHttpError,
  readAdminJson,
  writeAdminJson,
} from "@fullparty/admin";
import type { Client } from "discord.js";
import type { BotContext } from "../bot/context.js";
import { createHealthResponse } from "../health/healthService.js";
import { probeFullParty } from "./operationalDiagnostics.js";
import { botBridgeRequestSchema, type BotBridgeRequest } from "./botBridgeContracts.js";
import { createAnnouncementsAdapter } from "./integration.js";
import type { GuildInventoryService } from "./guildInventory.js";
import {
  fetchGuildForDashboard,
  inspectGuildResources,
  refreshGuildResources,
  requestGuildAdoptionRefresh,
  requireDashboardGuild,
  updateDashboardGuildSettings,
} from "./guildResources.js";
import type { GuildMemberDirectoryService } from "./memberDirectory.js";
import { getTemplateTestChannels, sendTemplateTest } from "./templateTestDiscord.js";

type BridgeOptions = {
  secret: string;
  rootDiscordId?: string | undefined;
  client: Client;
  context: BotContext;
  version: string;
  revision?: string | null;
  workersReady(): boolean;
  testChannelIds?: readonly string[] | undefined;
  memberDirectory?: GuildMemberDirectoryService;
  inventory?: GuildInventoryService;
};

export function createBotBridgeServer(options: BridgeOptions) {
  const instanceId = randomUUID();
  const startedAt = new Date(Date.now() - process.uptime() * 1_000).toISOString();
  const expected = Buffer.from(`Bearer ${options.secret}`);
  const server = createServer((request, response) => {
    void (async () => {
      const supplied = Buffer.from(request.headers.authorization ?? "");
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw new AdminHttpError(
          401,
          "bridge_unauthorized",
          "Bot bridge authorization is required.",
        );
      }
      if (request.method !== "POST" || request.url !== "/rpc") {
        throw new AdminHttpError(404, "not_found", "Route not found.");
      }
      const data = await readAdminJson(request, botBridgeRequestSchema, 96 * 1024);
      if (data.action === "status") {
        writeAdminJson(response, 200, {
          data: {
            instanceId,
            startedAt,
            version: options.version,
            revision: options.revision ?? null,
            ready: options.workersReady() && options.client.isReady(),
            health: await createHealthResponse(options),
            dmQueues: options.context.userDmRateLimiter?.getQueueSnapshot() ?? [],
          },
        });
        return;
      }
      if (!options.client.isReady() || !options.workersReady()) {
        throw new AdminHttpError(503, "bot_not_ready", "The Discord bot is not ready.");
      }
      writeAdminJson(response, 200, { data: await handleOperation(data, options) });
    })().catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof AdminHttpError || error instanceof AdminAnnouncementError) {
        writeAdminJson(response, error.status, {
          error: error.code,
          message: error.message,
        });
      } else {
        // Do not serialize Discord REST errors here; their request bodies can include MFA codes.
        writeAdminJson(response, 500, {
          error: "bot_action_failed",
          message: "The bot could not complete this action.",
        });
      }
    });
  });
  server.headersTimeout = 5_000;
  server.requestTimeout = 15_000;
  return server;
}

async function handleOperation(
  data: Exclude<BotBridgeRequest, { action: "status" }>,
  options: BridgeOptions,
): Promise<unknown> {
  if (data.action === "configuration-fullparty-check")
    return probeFullParty(options.context.fullpartyWebBaseUrl);
  if (data.action === "root-code") {
    if (!options.rootDiscordId || options.rootDiscordId !== data.discordId) {
      throw new AdminHttpError(
        403,
        "mfa_recipient_not_configured",
        "The root MFA recipient is not configured for this bot.",
      );
    }
    const user = await options.client.users.fetch(options.rootDiscordId);
    await user.send({
      content: `FullParty dashboard verification code: **${data.code}**\nThis one-time code expires in five minutes. Ignore this message if you did not sign in.`,
      allowedMentions: { parse: [] },
    });
    return { delivered: true };
  }
  if (data.action === "cache-refresh") {
    const scheduler = options.context.guildMemberCacheScheduler;
    if (!scheduler)
      throw new AdminHttpError(
        503,
        "cache_unavailable",
        "The guild cache scheduler is unavailable.",
      );
    return scheduler.refreshLinkedGuildsFromDashboard();
  }
  if (data.action === "guild-inventory-refresh") {
    if (!options.inventory)
      throw new AdminHttpError(
        503,
        "inventory_unavailable",
        "The Discord server inventory is unavailable.",
      );
    return options.inventory.refresh();
  }
  if (data.action === "template-test-targets")
    return getTemplateTestChannels(options.client, options.testChannelIds ?? []);
  if (data.action === "template-test-send")
    return sendTemplateTest(
      options.client,
      options.testChannelIds ?? [],
      data.destination,
      data.nonce,
      data.messageJson,
    );
  if (
    data.action === "member-directory-read" ||
    data.action === "member-directory-load"
  ) {
    const directory = options.memberDirectory;
    if (!directory)
      throw new AdminHttpError(
        503,
        "directory_disabled",
        "Member lookup is unavailable.",
      );
    return data.action === "member-directory-read"
      ? directory.read(data.guildId, data.query)
      : directory.request(
          data.guildId,
          data.refresh,
          await fetchGuildForDashboard(options.client, data.guildId),
        );
  }
  if (data.action === "guild-resources") {
    const cached = options.client.guilds.cache.has(data.guildId);
    const guild = await fetchGuildForDashboard(options.client, data.guildId);
    return data.refresh || !cached
      ? refreshGuildResources(guild, options.context)
      : inspectGuildResources(guild, options.context);
  }
  if (data.action === "guild-update" || data.action === "guild-cache-refresh") {
    const guild = requireDashboardGuild(options.client, data.guildId);
    if (data.action === "guild-update")
      return updateDashboardGuildSettings(guild, options.context, data.change);
    return requestGuildAdoptionRefresh(guild, options.context, Date.now());
  }
  const announcements = createAnnouncementsAdapter(options.context);
  if (!announcements)
    throw new AdminHttpError(
      503,
      "announcements_unavailable",
      "Announcement delivery is unavailable.",
    );
  switch (data.action) {
    case "announcement-overview":
      return announcements.overview();
    case "announcement-preview":
      return announcements.preview(data.messageJson, data.requestId);
    case "announcement-broadcast":
      return announcements.broadcast(
        data.messageJson,
        data.requestId,
        data.targetsRevision,
      );
  }
}
