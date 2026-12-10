import { AdminHttpError } from "@fullparty/admin";
import type {
  GuildResourceSnapshot,
  GuildSettingsChange,
} from "@fullparty/admin/contracts";
import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type Role,
} from "discord.js";
import type { BotContext } from "../bot/context.js";
import { getScheduleMode } from "../guildSchedule/settings.js";
import { guildSettingsRevision, GuildSettingsConflict } from "../guildSettings/store.js";
import type { GuildSettings, GuildSettingsPatch } from "../guildSettings/types.js";
import type { GuildMemberCacheSchedulerEnqueueResult } from "../guildMembership/memberCacheScheduler.js";
import { getDiscordApiErrorCode } from "../lib/errors.js";

export function requireDashboardGuild(client: Pick<Client, "guilds">, id: string): Guild {
  const guild = client.guilds.cache.get(id);
  if (!guild)
    throw new AdminHttpError(
      404,
      "guild_not_present",
      "The bot is no longer in this server.",
    );
  if (!guild.available)
    throw new AdminHttpError(
      409,
      "guild_unavailable",
      "Discord reports that this server is unavailable.",
    );
  return guild;
}

export async function inspectGuildResources(
  guild: Guild,
  context: Pick<BotContext, "guildSettings">,
): Promise<GuildResourceSnapshot> {
  const settings = await context.guildSettings.get(guild.id);
  return projectGuildResources(guild, settings);
}

export async function fetchGuildForDashboard(
  client: Pick<Client, "guilds">,
  id: string,
): Promise<Guild> {
  if (client.guilds.cache.has(id)) return requireDashboardGuild(client, id);
  try {
    // REST guilds don't include a gateway channel cache. Keep this one out of the gateway cache.
    return await client.guilds.fetch({ guild: id, force: true, cache: false });
  } catch (error) {
    throw guildInspectionError(error);
  }
}

export async function refreshGuildResources(
  guild: Guild,
  context: Pick<BotContext, "guildSettings">,
): Promise<GuildResourceSnapshot> {
  const settings = await context.guildSettings.get(guild.id);
  try {
    const [channels, roles, me] = await Promise.all([
      guild.channels.fetch(undefined, { cache: guild.available }),
      guild.roles.fetch(),
      guild.members.fetchMe({ force: true }),
    ]);
    return projectGuildResources(guild, settings, {
      channels: [...channels.values()].filter((channel) => channel !== null),
      roles: [...roles.values()],
      me,
    });
  } catch (error) {
    throw guildInspectionError(error);
  }
}

function guildInspectionError(error: unknown): AdminHttpError {
  const code = getDiscordApiErrorCode(error);
  if (code === "10004" || code === "50001")
    return new AdminHttpError(
      404,
      "guild_not_present",
      "Discord no longer gives the bot access to this server.",
    );
  if (code === "50013")
    return new AdminHttpError(
      403,
      "guild_inspection_denied",
      "Discord denied access to the server's roles, channels, or bot membership.",
    );
  return new AdminHttpError(
    424,
    "guild_inspection_failed",
    "Discord could not reload this server's details. Try again shortly.",
  );
}

export async function updateDashboardGuildSettings(
  guild: Guild,
  context: Pick<BotContext, "guildSettings">,
  change: GuildSettingsChange,
): Promise<GuildResourceSnapshot> {
  const { patch, revision } = change;
  const store = context.guildSettings;
  if (!store.updateIfUnchanged)
    throw new AdminHttpError(
      503,
      "settings_unavailable",
      "Guild settings are read-only right now.",
    );
  const current = await store.get(guild.id);
  if (guildSettingsRevision(current) !== revision) throw settingsConflict();
  const resources = projectGuildResources(guild, current);
  for (const id of [patch.botLogChannelId, patch.runAnnouncementChannelId]) {
    if (
      id &&
      !resources.channels.some(
        (channel) =>
          channel.id === id &&
          channel.postChannel &&
          channel.viewable &&
          channel.sendable &&
          channel.canEmbed,
      )
    )
      throw new AdminHttpError(
        400,
        "guild_channel_unusable",
        "Choose a server text channel where the bot can view, send and embed messages.",
      );
  }
  if (
    patch.botModeratorRoleId &&
    !resources.roles.some(
      (role) => role.id === patch.botModeratorRoleId && !role.everyone && !role.managed,
    )
  )
    throw new AdminHttpError(
      400,
      "guild_moderator_role_unusable",
      "Choose a regular server role as the moderation role.",
    );
  if (
    patch.upcomingRaiderRoleId &&
    !resources.roles.some(
      (role) => role.id === patch.upcomingRaiderRoleId && role.assignable,
    )
  )
    throw new AdminHttpError(
      400,
      "guild_template_role_unusable",
      "Choose a template role below the bot's highest role.",
    );
  if (
    patch.syncDiscordNamesToFf14 === true &&
    !guild.members.me?.permissions.has(PermissionFlagsBits.ManageNicknames)
  )
    throw new AdminHttpError(
      400,
      "guild_nickname_permission_missing",
      "The bot needs Manage Nicknames before enabling sync.",
    );
  if (
    (patch.scheduleMode !== undefined || patch.runAnnouncementChannelId !== undefined) &&
    (patch.scheduleMode ?? getScheduleMode(current)) !== "disabled"
  ) {
    const channelId =
      patch.runAnnouncementChannelId === undefined
        ? current.runAnnouncementChannelId
        : patch.runAnnouncementChannelId;
    if (!channelId)
      throw new AdminHttpError(
        400,
        "guild_schedule_channel_required",
        "Choose a Member-Facing Channel or disable automatic scheduling.",
      );
    const channel = resources.channels.find((entry) => entry.id === channelId);
    if (
      !channel?.postChannel ||
      !channel.viewable ||
      !channel.sendable ||
      !channel.readHistory
    )
      throw new AdminHttpError(
        400,
        "guild_schedule_channel_unusable",
        "Automatic scheduling needs View Channel, Send Messages and Read Message History in the Member-Facing Channel.",
      );
  }

  const validated: GuildSettingsPatch = {
    ...(patch.botLogChannelId === undefined
      ? {}
      : { botLogChannelId: patch.botLogChannelId }),
    ...(patch.runAnnouncementChannelId === undefined
      ? {}
      : { runAnnouncementChannelId: patch.runAnnouncementChannelId }),
    ...(patch.botModeratorRoleId === undefined
      ? {}
      : { botModeratorRoleId: patch.botModeratorRoleId }),
    ...(patch.upcomingRaiderRoleId === undefined
      ? {}
      : { upcomingRaiderRoleId: patch.upcomingRaiderRoleId }),
    ...(patch.syncDiscordNamesToFf14 === undefined
      ? {}
      : { syncDiscordNamesToFf14: patch.syncDiscordNamesToFf14 }),
    ...(patch.scheduleMode === undefined ? {} : { scheduleMode: patch.scheduleMode }),
    ...(patch.scheduleFormat === undefined
      ? {}
      : { scheduleFormat: patch.scheduleFormat }),
    ...(patch.scheduleRefreshIntervalDays === undefined
      ? {}
      : { scheduleRefreshIntervalDays: patch.scheduleRefreshIntervalDays }),
  };
  try {
    await store.updateIfUnchanged(guild.id, validated, revision);
  } catch (error) {
    if (error instanceof GuildSettingsConflict) throw settingsConflict();
    throw error;
  }
  return inspectGuildResources(guild, context);
}

export async function requestGuildAdoptionRefresh(
  guild: Guild,
  context: Pick<
    BotContext,
    "guildMemberCacheScheduler" | "guildMemberCache" | "guildSettings"
  >,
  now: number,
): Promise<GuildMemberCacheSchedulerEnqueueResult> {
  const scheduler = context.guildMemberCacheScheduler;
  if (!scheduler)
    throw new AdminHttpError(
      503,
      "guild_cache_unavailable",
      "The cache scheduler is unavailable.",
    );
  if (!(await context.guildSettings.get(guild.id)).linkedAt)
    throw new AdminHttpError(
      409,
      "guild_not_linked",
      "Only linked guilds use the background member cache.",
    );
  const cache = await context.guildMemberCache?.getSnapshot(guild.id, {
    includeUserIds: false,
  });
  if (cache?.lastFullRefreshAt && now - Date.parse(cache.lastFullRefreshAt) < 60_000)
    throw new AdminHttpError(
      429,
      "guild_cache_recently_refreshed",
      "The member cache was refreshed less than a minute ago.",
    );
  return scheduler.enqueueRefresh(guild.id, "dashboard_request");
}

function settingsConflict(): AdminHttpError {
  return new AdminHttpError(
    409,
    "guild_settings_conflict",
    "Settings changed in Discord or FullParty. Reload and review them before saving.",
  );
}

function projectGuildResources(
  guild: Guild,
  config: GuildSettings,
  fresh?: { channels: GuildBasedChannel[]; roles: Role[]; me: GuildMember },
): GuildResourceSnapshot {
  const me = fresh?.me ?? guild.members.me;
  const settings = {
    botLogChannelId: config.botLogChannelId ?? null,
    runAnnouncementChannelId: config.runAnnouncementChannelId ?? null,
    botModeratorRoleId: config.botModeratorRoleId ?? null,
    upcomingRaiderRoleId: config.upcomingRaiderRoleId ?? null,
    syncDiscordNamesToFf14: config.syncDiscordNamesToFf14,
    scheduleMode: getScheduleMode(config),
    scheduleFormat: config.scheduleFormat ?? "plain",
    scheduleRefreshIntervalDays: config.scheduleRefreshIntervalDays ?? 1,
  };
  const channels = (fresh?.channels ?? [...guild.channels.cache.values()])
    .map((channel) => {
      const permissions = me ? channel.permissionsFor(me) : null;
      return {
        id: channel.id,
        name: channel.name,
        kind: ChannelType[channel.type],
        viewable: permissions?.has(PermissionFlagsBits.ViewChannel) ?? false,
        sendable:
          channel.isTextBased() &&
          (permissions?.has(PermissionFlagsBits.SendMessages) ?? false),
        canEmbed: permissions?.has(PermissionFlagsBits.EmbedLinks) ?? false,
        readHistory: permissions?.has(PermissionFlagsBits.ReadMessageHistory) ?? false,
        canCopyOverwrites:
          permissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.ManageRoles,
          ]) ?? false,
        postChannel:
          channel.type === ChannelType.GuildText ||
          channel.type === ChannelType.GuildAnnouncement,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const roles = (fresh?.roles ?? [...guild.roles.cache.values()])
    .sort((a, b) => b.position - a.position || a.name.localeCompare(b.name))
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: role.hexColor === "#000000" ? "#ffffff" : role.hexColor,
      colorSecondary:
        role.colors.secondaryColor === null
          ? null
          : `#${role.colors.secondaryColor.toString(16).padStart(6, "0")}`,
      everyone: role.id === guild.id,
      managed: role.managed,
      assignable: Boolean(me && role.id !== guild.id && !role.managed && role.editable),
    }));
  const checks: GuildResourceSnapshot["checks"] = [];
  function channelCheck(name: string, id: string | null) {
    const channel = channels.find((entry) => entry.id === id);
    const good =
      channel?.postChannel && channel.viewable && channel.sendable && channel.canEmbed;
    const status = !id ? "not_configured" : !me ? "unknown" : good ? "ready" : "blocked";
    checks.push({
      name,
      status,
      detail: !id
        ? "No channel selected."
        : !channel
          ? "The configured channel no longer exists or is inaccessible."
          : good
            ? `Can send messages and embeds in #${channel.name}.`
            : `Check View Channel, Send Messages and Embed Links for #${channel.name}.`,
    });
  }
  channelCheck("Bot log", settings.botLogChannelId);
  channelCheck("Member-facing posts", settings.runAnnouncementChannelId);
  if (settings.scheduleMode !== "disabled") {
    const channel = channels.find(
      (entry) => entry.id === settings.runAnnouncementChannelId,
    );
    const ready =
      channel?.postChannel && channel.viewable && channel.sendable && channel.readHistory;
    checks.push({
      name: "Automatic schedule replacement",
      status: !settings.runAnnouncementChannelId
        ? "not_configured"
        : !me
          ? "unknown"
          : ready
            ? "ready"
            : "blocked",
      detail: ready
        ? `Can replace the schedule in #${channel.name}.`
        : "Requires a Member-Facing Channel the bot can view, post in, and read message history from.",
    });
  }
  const template = roles.find((role) => role.id === settings.upcomingRaiderRoleId);
  const canManageRoles = me?.permissions.has(PermissionFlagsBits.ManageRoles);
  checks.push({
    name: "Run roles",
    status: !settings.upcomingRaiderRoleId
      ? "not_configured"
      : !me
        ? "unknown"
        : canManageRoles && template?.assignable
          ? "ready"
          : "blocked",
    detail: !settings.upcomingRaiderRoleId
      ? "No template role selected."
      : template?.assignable && canManageRoles
        ? `Can create roles using ${template.name}. Channel overwrites also require per-channel access.`
        : "Check Manage Roles and keep the bot role above the template role.",
  });
  const canSyncNames = me?.permissions.has(PermissionFlagsBits.ManageNicknames);
  checks.push({
    name: "Nickname sync",
    status: !settings.syncDiscordNamesToFf14
      ? "not_configured"
      : !me
        ? "unknown"
        : canSyncNames
          ? "ready"
          : "blocked",
    detail: !settings.syncDiscordNamesToFf14
      ? "Nickname sync is disabled."
      : canSyncNames
        ? "Can edit nicknames for manageable members below the bot's highest role."
        : "The bot needs Manage Nicknames.",
  });
  return {
    revision: guildSettingsRevision(config),
    updatedAt: config.updatedAt ?? null,
    settings,
    overrides: (config.runRoleTemplateOverrides ?? []).map(
      ({ activityId, activityName, roleId }) => ({ activityId, activityName, roleId }),
    ),
    channels,
    roles,
    checks,
  };
}
