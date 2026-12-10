import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AdminHttpError,
  readAdminJson,
  sanitizeOperationalText,
  writeAdminJson,
  type AdminAccessStore,
  type AdminPrincipal,
  type SqliteAdminStore,
} from "@fullparty/admin";
import {
  adminDiscordIdSchema,
  guildCacheQueueSchema,
  guildDirectoryQuerySchema,
  guildInventoryRefreshSchema,
  guildMemberDirectoryQuerySchema,
  guildMemberRefreshQuerySchema,
  guildMemberDirectorySchema,
  guildResourceSnapshotSchema,
  guildSettingsChangeSchema,
} from "@fullparty/admin/schemas";
import { BotBridgeUnavailable, type BotBridgeClient } from "./botBridgeClient.js";
import type { GuildProfileStore } from "./guildProfileStore.js";
import { unavailableDirectory } from "./memberDirectory.js";

type Options = {
  profiles: GuildProfileStore;
  telemetry: Pick<SqliteAdminStore, "getGuildDashboard">;
  bridge: Pick<BotBridgeClient, "call">;
  audit: AdminAccessStore;
};
const prefix = "/admin/api/guild-workspace";

export async function handleGuildWorkspaceRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  principal: AdminPrincipal,
  options: Options,
): Promise<boolean> {
  const { profiles, telemetry, bridge, audit } = options;
  if (url.pathname === prefix && request.method === "GET") {
    const query = guildDirectoryQuerySchema.safeParse(
      Object.fromEntries(url.searchParams),
    );
    if (!query.success) throw invalidFilters();
    writeAdminJson(response, 200, { data: profiles.list(query.data) });
    return true;
  }
  const actor = principal.account.id;
  const assertCurrent = () => {
    if (!audit.isCurrentPrincipal(principal, Date.now()))
      throw new AdminHttpError(
        401,
        "session_expired",
        "Sign in again before making changes.",
      );
  };
  if (url.pathname === `${prefix}/inventory-refresh` && request.method === "POST") {
    assertCurrent();
    try {
      const data = await bridge.call(
        { action: "guild-inventory-refresh" },
        guildInventoryRefreshSchema,
        12_000,
      );
      audit.audit(actor, "guild.inventory_refresh", "servers", "success", Date.now());
      writeAdminJson(response, 200, { data });
    } catch (error) {
      audit.audit(actor, "guild.inventory_refresh", "servers", "failed", Date.now());
      throw error;
    }
    return true;
  }
  if (!url.pathname.startsWith(`${prefix}/`)) return false;
  const [id, action, ...rest] = url.pathname.slice(prefix.length + 1).split("/");
  const parsed = adminDiscordIdSchema.safeParse(id);
  if (rest.length || !parsed.success) throw notFound();
  const guildId = parsed.data;
  const profile = profiles.get(guildId);
  if (!profile) throw notFound();

  if (request.method === "GET" && !action) {
    const dashboard = await telemetry.getGuildDashboard(guildId);
    if (!dashboard) throw notFound();
    if (profile.presence === "active" || profile.presence === "unavailable")
      profile.health = dashboard.health.status;
    dashboard.recent = {
      automationRuns: dashboard.recent.automationRuns.map((row) => ({
        ...row,
        result: null,
      })),
      commandUsages: dashboard.recent.commandUsages.map((row) => ({
        ...row,
        discordUserId: null,
      })),
      events: dashboard.recent.events.map((row) => ({ ...row, discordUserId: null })),
      failures: dashboard.recent.failures.map((row) => ({
        ...row,
        details: null,
        discordUserId: null,
        message: sanitizeOperationalText(row.message),
      })),
      guildMessages: dashboard.recent.guildMessages.map((row) => ({
        ...row,
        errorMessage:
          row.errorMessage === null ? null : sanitizeOperationalText(row.errorMessage),
      })),
    };
    writeAdminJson(response, 200, { data: { profile, dashboard } });
    return true;
  }
  if ((request.method === "GET" || request.method === "POST") && action === "resources") {
    const refresh = request.method === "POST";
    if (refresh) assertCurrent();
    try {
      if (profile.presence === "departed")
        throw new AdminHttpError(
          409,
          "guild_departed",
          "The bot is no longer in this server.",
        );
      const snapshot = await bridge.call(
        { action: "guild-resources", guildId, ...(refresh ? { refresh } : {}) },
        guildResourceSnapshotSchema,
      );
      const observedAt = new Date().toISOString();
      profiles.recordResources(
        guildId,
        snapshot,
        observedAt,
        refresh || profile.channelCount === null,
      );
      if (refresh)
        audit.audit(actor, "guild.resources_refresh", guildId, "success", Date.now());
      writeAdminJson(response, 200, {
        data: { snapshot, observedAt, live: true, reason: null },
      });
    } catch (error) {
      if (!(error instanceof AdminHttpError)) throw error;
      if (refresh)
        audit.audit(actor, "guild.resources_refresh", guildId, "failed", Date.now());
      const previous = profiles.readResources(guildId);
      writeAdminJson(response, 200, {
        data: {
          snapshot: previous?.snapshot ?? null,
          observedAt: previous?.observedAt ?? null,
          live: false,
          reason: error.message,
        },
      });
    }
    return true;
  }
  if (request.method === "GET" && action === "members") {
    const query = guildMemberDirectoryQuerySchema.safeParse(
      Object.fromEntries(url.searchParams),
    );
    if (!query.success) throw invalidFilters();
    try {
      const data = await bridge.call(
        {
          action: "member-directory-read",
          guildId,
          query: query.data,
        },
        guildMemberDirectorySchema,
      );
      writeAdminJson(response, 200, { data });
    } catch (error) {
      if (
        !(error instanceof BotBridgeUnavailable) &&
        !(
          error instanceof AdminHttpError &&
          ["bot_not_ready", "guild_unavailable", "guild_not_present"].includes(error.code)
        )
      )
        throw error;
      writeAdminJson(response, 200, { data: unavailableDirectory(error.message) });
    }
    return true;
  }
  if (request.method !== "POST") throw notFound();
  if (profile.presence === "departed")
    throw new AdminHttpError(
      409,
      "guild_departed",
      "The bot is no longer in this server.",
    );

  assertCurrent();
  if (action === "members") {
    const query = guildMemberRefreshQuerySchema.safeParse(
      Object.fromEntries(url.searchParams),
    );
    if (!query.success) throw invalidFilters();
    try {
      const data = await bridge.call(
        {
          action: "member-directory-load",
          guildId,
          ...(query.data.refresh ? { refresh: true } : {}),
        },
        guildMemberDirectorySchema,
      );
      audit.audit(actor, "guild.members_lookup", guildId, "success", Date.now());
      writeAdminJson(response, 202, { data });
    } catch (error) {
      audit.audit(actor, "guild.members_lookup", guildId, "failed", Date.now());
      throw error;
    }
    return true;
  }
  if (action === "cache-refresh") {
    const data = await bridge.call(
      { action: "guild-cache-refresh", guildId },
      guildCacheQueueSchema,
    );
    audit.audit(actor, "guild.member_cache_refresh", guildId, "success", Date.now());
    writeAdminJson(response, 202, { data });
    return true;
  }
  if (action === "settings") {
    const change = await readAdminJson(request, guildSettingsChangeSchema);
    if (!audit.isCurrentPrincipal(principal, Date.now()))
      throw new AdminHttpError(
        401,
        "session_expired",
        "Sign in again before making changes.",
      );
    try {
      const snapshot = await bridge.call(
        { action: "guild-update", guildId, change },
        guildResourceSnapshotSchema,
      );
      const observedAt = new Date().toISOString();
      profiles.recordResources(guildId, snapshot, observedAt);
      audit.audit(actor, "guild.settings_update", guildId, "success", Date.now());
      writeAdminJson(response, 200, {
        data: { snapshot, observedAt, live: true, reason: null },
      });
    } catch (error) {
      audit.audit(actor, "guild.settings_update", guildId, "failed", Date.now());
      throw error;
    }
    return true;
  }
  throw notFound();
}

function notFound(): AdminHttpError {
  return new AdminHttpError(
    404,
    "guild_not_found",
    "This server record could not be found.",
  );
}

function invalidFilters(): AdminHttpError {
  return new AdminHttpError(400, "invalid_guild_query", "Check the search filters.");
}
