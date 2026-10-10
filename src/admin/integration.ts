import {
  AdminAnnouncementError,
  handleAdminApiRequest as handleRequest,
  type AdminAnnouncements,
} from "@fullparty/admin";
import type { HealthSnapshot } from "@fullparty/admin/contracts";
import type { Client } from "discord.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { BotContext } from "../bot/context.js";
import { HttpError } from "../http/httpError.js";
import { parseAnnouncementMessage } from "./announcementMessage.js";
import { getTargetsRevision } from "./announcements/service.js";

type AdminIntegrationOptions = {
  adminApiToken?: string | undefined;
  client: Client;
  context: BotContext;
  createHealth(): Promise<HealthSnapshot>;
};

export function handleAdminApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  options: AdminIntegrationOptions,
): Promise<boolean> {
  const { context } = options;
  const scheduler = context.guildMemberCacheScheduler;
  return handleRequest(request, response, url, {
    adminApiToken: options.adminApiToken,
    store: context.adminStore,
    announcements: createAnnouncementsAdapter(context),
    createHealth: () => options.createHealth(),
    getUserDmQueues: () => context.userDmRateLimiter?.getQueueSnapshot() ?? [],
    runtimeLogs: context.runtimeLogs,
    refreshMemberCache: scheduler
      ? () => scheduler.refreshLinkedGuildsFromDashboard()
      : undefined,
    async refreshGuildRuntime() {
      for (const guild of options.client.guilds.cache.values()) {
        const settings = await context.guildSettings.get(guild.id);
        await context.adminStore?.recordGuildRuntime({
          botPermissions: guild.members.me?.permissions.bitfield.toString() ?? null,
          discordGuildId: guild.id,
          linkedAt: settings.linkedAt ?? null,
          memberCount: typeof guild.memberCount === "number" ? guild.memberCount : null,
          name: guild.name,
          unavailable: !guild.available,
        });
      }
    },
  });
}

export function createAnnouncementsAdapter(
  context: BotContext,
): AdminAnnouncements | undefined {
  const service = context.announcements;
  if (!service) return undefined;
  return {
    overview: () =>
      announcementRequest(async () => {
        const targets = await service.inspectTargets();
        return {
          previewRecipientId: context.payloadCommandAllowedUserId ?? null,
          targetsRevision: getTargetsRevision(targets),
          targets,
          batches: service.listBatches(),
        };
      }),
    getBatch: (id) => service.getBatch(id),
    preview: (json, id) =>
      announcementRequest(() => service.preview(parseAnnouncementMessage(json), id)),
    broadcast: (json, id, revision) =>
      announcementRequest(() =>
        service.createBroadcast(parseAnnouncementMessage(json), id, revision),
      ),
  };
}

async function announcementRequest<T>(action: () => T | Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError) {
      throw new AdminAnnouncementError(error.statusCode, error.code, error.message);
    }
    throw error;
  }
}
