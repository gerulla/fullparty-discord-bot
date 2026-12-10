import type { TemplateFixture, TemplateTarget } from "@fullparty/admin/contracts";
import type { MessageCreateOptions } from "discord.js";
import {
  createUserConnectedMessage,
  createUserDisconnectedMessage,
} from "../discord/linkMessages.js";
import { createAdminReportMessage, type AdminReportData } from "../dm/adminReport.js";
import { createDiscordLoginMessage } from "../dm/discordLogin.js";
import { createGuildSchedulePresentation } from "../fullparty/discordGuildRunPosts.js";
import { buildRunRoleCleanupLogMessage } from "../guildAutomation/presentation/cleanup.js";
import { buildGuildRunAutomationStartedMessage } from "../guildAutomation/presentation/common.js";
import { buildRunReminderNicknameSyncLogMessage } from "../guildAutomation/presentation/nickname.js";
import { buildRunReminderRoleSyncLogMessage } from "../guildAutomation/presentation/role.js";
import { buildRunParticipantSyncLogMessage } from "../guildAutomation/runParticipantSync.js";
import type { RunParticipantSyncResult } from "../guildAutomation/runParticipantSyncTypes.js";
import type {
  GuildRunCompletedData,
  GuildRunReminderData,
} from "../guildAutomation/runReminderTypes.js";
import { buildScheduleRefreshWarning } from "../guildSchedule/scheduler.js";
import { notificationFixture } from "./notifications.js";
import { scheduleWarningValues } from "./defaults/schedule.js";
import type { TemplateVariables } from "./renderer.js";
import {
  accountWebhookVariables,
  guildRunVariables,
  hookOutput,
  participantVariables,
  reportVariables,
  scheduleVariables,
} from "./webhooks.js";

type Scenario = { original: MessageCreateOptions; variables: TemplateVariables };

const exampleDate = "2026-12-10T18:00:00Z";
const guildId = "234567890123456780";
const userId = "234567890123456781";
const roleId = "234567890123456782";
const channelId = "234567890123456783";

export function getTemplateFixture(
  target: TemplateTarget,
  fixture: TemplateFixture,
  baseUrl: string,
): Scenario {
  if (target.section === "notifications")
    return notificationFixture(target.variant, fixture, baseUrl);
  const key = target.key;
  const minimal = fixture === "minimal";
  const boundary = fixture === "boundary";
  const extended = fixture === "extended" || boundary;
  const account = minimal
    ? {}
    : {
        welcome_message: boundary
          ? "Welcome to FullParty. Your Discord account is connected. "
              .repeat(40)
              .trim()
              .slice(0, 2000)
              .trimEnd()
          : extended
            ? "Welcome to FullParty. Your Discord account is connected."
            : undefined,
        account_settings_url: "/settings/notifications",
        feedback_url: "/feedback/discord",
        disconnect_guide_image_url: extended ? "/images/discord-guide.png" : undefined,
        discord_app_install_url:
          "https://discord.com/oauth2/authorize?client_id=234567890123456789",
      };
  if (
    key === hookOutput.connect ||
    key === hookOutput.disconnect ||
    key === hookOutput.login
  ) {
    const options = {
      fullpartyWebBaseUrl: baseUrl,
      accountSettingsUrl: account.account_settings_url,
      feedbackUrl: account.feedback_url,
      disconnectGuideImageUrl: account.disconnect_guide_image_url,
      welcomeMessage: account.welcome_message,
    };
    const original =
      key === hookOutput.connect
        ? createUserConnectedMessage(options)
        : key === hookOutput.disconnect
          ? createUserDisconnectedMessage(options)
          : createDiscordLoginMessage(
              account.discord_app_install_url,
              baseUrl,
              account.account_settings_url,
            );
    return { original, variables: accountWebhookVariables(account, baseUrl) };
  }
  if (key === hookOutput.report) {
    const report: AdminReportData = {
      title: "Integration delivery report",
      message: boundary
        ? "FullParty observed repeated queue delays. "
            .repeat(120)
            .slice(0, 4096)
            .trimEnd()
        : extended
          ? "FullParty observed repeated queue delays. Review recent gateway events."
          : "The integration completed a health check.",
      severity: extended ? "critical" : "info",
      url: minimal ? undefined : new URL("/admin/integrations", baseUrl).href,
    };
    return {
      original: createAdminReportMessage(report, new Date(exampleDate)),
      variables: reportVariables(report, new Date(exampleDate)),
    };
  }
  if (key === hookOutput.participant) {
    const result: RunParticipantSyncResult = {
      discordGuildId: guildId,
      discordUserId: userId,
      runId: 84,
      roleId,
      status: boundary ? "failed" : extended ? "partial" : "completed",
      role: { status: boundary ? "failed" : "updated" },
      nickname: { status: extended ? "failed" : "unchanged" },
    };
    return {
      original: buildRunParticipantSyncLogMessage(result),
      variables: participantVariables(result),
    };
  }
  if (key === hookOutput.scheduleWarning) {
    return {
      original: buildScheduleRefreshWarning(channelId, !extended),
      variables: scheduleWarningValues(guildId, channelId, !extended),
    };
  }
  if (key === hookOutput.schedulePlain || key === hookOutput.scheduleExpanded) {
    const group = { name: "Example group", slug: "example" };
    const baseRun = {
      id: 84,
      status: "confirmed",
      display_name: "Aether practice",
      starts_at: exampleDate,
      group,
      urls: {
        overview: "/groups/example/runs/84",
        application: "/groups/example/runs/84/applications",
      },
      counts: { assigned_slots: 3, total_applicants: 2 },
      host: {
        name: "Example host",
        character: { name: "Lyra Example", world: "Omega" },
        ...(extended
          ? { discord_user_id: userId, avatar_url: "/images/host-profile.webp" }
          : {}),
      },
    };
    const response = {
      meta: { group, discord_guild_id: guildId },
      data: minimal
        ? []
        : boundary
          ? Array.from({ length: 25 }, (_, index) => ({
              ...baseRun,
              id: 100 + index,
              display_name: `Run ${String(index + 1)}: ${"Long practice group ".repeat(13)}`,
            }))
          : extended
            ? [
                baseRun,
                {
                  ...baseRun,
                  id: 85,
                  display_name: "Practice and review",
                  starts_at: "2026-12-11T19:00:00Z",
                },
              ]
            : [baseRun],
    };
    const { message: original, display } = createGuildSchedulePresentation(
      response,
      baseUrl,
      key === hookOutput.scheduleExpanded ? "expanded" : "plain",
    );
    return {
      original,
      variables: scheduleVariables(response, guildId, baseUrl, display),
    };
  }

  const common = {
    discord_guild_id: guildId,
    run_id: 84,
    ...(!minimal
      ? {
          group_slug: "example",
          activity_title: "Aether practice",
          run_url: new URL("/groups/example/runs/84", baseUrl).href,
        }
      : {}),
  };
  const failures = boundary
    ? Array.from({ length: 6 }, (_, index) => ({
        discordUserId: String(234567890123456780n + BigInt(index)),
        error: "Missing Permissions. ".repeat(10),
      }))
    : extended
      ? [{ discordUserId: userId, error: "Missing Permissions" }]
      : [];
  if (key === hookOutput.completed || key === hookOutput.cancelled) {
    const data: GuildRunCompletedData = {
      ...common,
      type: key === hookOutput.completed ? "runs.completed" : "runs.cancelled",
    };
    const result = {
      discordGuildId: guildId,
      runId: data.run_id,
      type: data.type,
      deletedRoleCount: extended || minimal ? 0 : 1,
      failedRoleCount: failures.length,
      failures,
      ...(minimal
        ? { skippedReason: "run_role_mapping_not_found" }
        : { roleId, roleName: "Aether run role" }),
    };
    return {
      original: buildRunRoleCleanupLogMessage(data, result),
      variables: guildRunVariables(data, result),
    };
  }
  const data: GuildRunReminderData = {
    ...common,
    type: extended ? "runs.starting_now" : "runs.starting_soon",
    reminder_type: extended ? "starting_now" : "starting_soon",
    discord_user_ids: [],
    participants: [],
    unlinked_participants: [],
    ...(!minimal
      ? {
          starts_at: exampleDate,
          run: {
            starts_at: exampleDate,
            joining_instructions: {
              discord_required: true,
              voice: "listen",
              gather_minutes: 15,
              ...(boundary
                ? {
                    extra_steps:
                      "Synthetic private instructions that may not be rendered in guilds.",
                    channel: "Private practice channel",
                    invite_url: "https://discord.gg/example-private",
                  }
                : {}),
            },
          },
        }
      : {}),
  };
  if (key === hookOutput.reminderStart)
    return {
      original: buildGuildRunAutomationStartedMessage(data),
      variables: guildRunVariables(data),
    };
  if (key === hookOutput.reminderRoles) {
    const result = {
      discordGuildId: guildId,
      runId: data.run_id,
      reminderType: data.reminder_type,
      type: data.type,
      templateRoleSource: "default" as const,
      roleId,
      roleName: "Aether run role",
      requestedUserCount: 6,
      assignedUserCount: boundary ? 0 : extended ? 5 : 6,
      failedUserCount: failures.length,
      roleProcessingTimeMs: 120,
      failures,
      ...(minimal
        ? { skippedReason: "upcoming_raider_role_not_configured" }
        : { templateRoleId: roleId }),
    };
    return {
      original: buildRunReminderRoleSyncLogMessage(data, result),
      variables: guildRunVariables(data, result),
    };
  }
  if (key === hookOutput.reminderNicknames) {
    const result = {
      nicknameRequestedUserCount: 6,
      nicknameSyncEnabled: !minimal,
      nicknameFailedUserCount: failures.length,
      nicknameSkippedUserCount: 0,
      nicknameSyncedUserCount: boundary ? 0 : extended ? 5 : 6,
      nicknameFailures: failures,
      ...(minimal ? { nicknameSkippedReason: "nickname_sync_disabled" } : {}),
    };
    return {
      original: buildRunReminderNicknameSyncLogMessage(data, result),
      variables: guildRunVariables(data, result),
    };
  }
  throw new Error("Missing message template fixture");
}
