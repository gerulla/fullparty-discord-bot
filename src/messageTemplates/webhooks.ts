import type {
  TemplateField,
  TemplateTarget,
  TemplateTrigger,
} from "@fullparty/admin/contracts";
import type { AdminReportData } from "../dm/adminReport.js";
import type { GuildSchedulePresentation } from "../fullparty/discordGuildRunPosts.js";
import type {
  RoleAssignmentResult,
  RoleCleanupResult,
  NicknameSyncResult,
} from "../guildAutomation/results.js";
import type {
  GuildRunReminderData,
  GuildRunCompletedData,
} from "../guildAutomation/runReminderTypes.js";
import type { RunParticipantSyncResult } from "../guildAutomation/runParticipantSyncTypes.js";
import { roleCleanupCopy } from "../guildAutomation/presentation/cleanup.js";
import { nicknameSyncCopy } from "../guildAutomation/presentation/nickname.js";
import { roleAssignmentCopy } from "../guildAutomation/presentation/role.js";
import {
  accountDisplayValues,
  connectionFields,
  disconnectionFields,
  loginFields,
} from "./defaults/account.js";
import {
  automationResultFields,
  automationResultValues,
  participantDisplayFields,
  participantDisplayValues,
  reminderStartFields,
  reminderStartValues,
} from "./defaults/guildAutomation.js";
import { reportDisplayFields, reportDisplayValues } from "./defaults/report.js";
import {
  scheduleDisplayFields,
  scheduleDisplayValues,
  scheduleWarningFields,
} from "./defaults/schedule.js";
import {
  firstText,
  notificationEventName,
  record,
  templateField,
  templateUrl,
} from "./notifications.js";
import type { TemplateVariables } from "./renderer.js";
import { hookOutput } from "./webhookKeys.js";
export { hookOutput } from "./webhookKeys.js";

const f = templateField;
const guildFields = [
  f("guild.id", "Guild ID", "text", "Discord identifier for the server.", false),
];
const runFields = [
  ...guildFields,
  f("run.id", "Run ID", "number", "The FullParty run number.", false),
  f("run.title", "Run title", "text", "The title included for the activity."),
  f("run.url", "View run", "url", "The FullParty run link."),
  f("run.starts_at", "Scheduled start", "timestamp", "The run start time."),
  f(
    "run.status",
    "Run status",
    "text",
    "Which reminder or cleanup event triggered this output.",
    false,
  ),
  f("group.slug", "Group", "text", "The FullParty group identifier."),
];
const reminderFields = [
  ...runFields,
  f(
    "joining.discord_required",
    "Discord required",
    "boolean",
    "Public Discord participation requirement.",
  ),
  f("joining.voice", "Voice", "text", "Public voice requirement."),
  f(
    "joining.gather_minutes",
    "Gather minutes",
    "number",
    "Public minutes to gather before the start.",
  ),
];
const roleFields = [
  f("role.name", "Run role name", "text", "Name of the run's tracked role."),
  f("role.id", "Run role ID", "text", "ID of the run's tracked role."),
];
const outcomeField = f(
  "result.status",
  "Outcome",
  "text",
  "The final result for this operation.",
);
const resultFields = [
  outcomeField,
  f("result.requested", "Requested", "number", "Participants the automation considered."),
  f("result.updated", "Updated", "number", "Number of participants updated."),
  f(
    "result.failed",
    "Failed",
    "number",
    "Number of participants not updated due to failures.",
  ),
  f("result.skipped", "Skipped", "number", "Number of participants skipped."),
  f(
    "result.reason",
    "Skip reason",
    "text",
    "Why the operation was skipped, when supplied.",
  ),
];
const scheduleFields: TemplateField[] = [
  ...guildFields,
  f("group.name", "Group name", "text", "The FullParty group attached to this schedule."),
  f("group.slug", "Group slug", "text", "The linked FullParty group identifier."),
  f(
    "schedule.count",
    "Upcoming runs",
    "number",
    "Public upcoming runs returned by FullParty.",
    false,
  ),
  {
    ...f(
      "schedule.runs",
      "Upcoming run list",
      "list",
      "Public run details; the list is bounded.",
    ),
    items: [
      { key: "title", label: "Run title", kind: "text" },
      { key: "starts_at", label: "Scheduled start", kind: "timestamp" },
      { key: "url", label: "Run URL", kind: "url" },
      { key: "apply_url", label: "Application URL", kind: "url" },
      { key: "host", label: "Host name", kind: "text" },
      { key: "participants", label: "Participants", kind: "number" },
      { key: "applications", label: "Applications", kind: "number" },
    ],
  },
];

export const webhookTemplateTargets: TemplateTarget[] = [
  target(
    hookOutput.connect,
    "Account connected",
    "Welcome and account settings links for an installed user app.",
    "recipient",
    [
      f(
        "account.welcome",
        "Welcome copy",
        "text",
        "Optional welcome text supplied by FullParty.",
      ),
      f(
        "account.settings_url",
        "Account settings",
        "url",
        "Link to account preferences.",
      ),
      ...connectionFields,
    ],
  ),
  target(
    hookOutput.disconnect,
    "Account disconnected",
    "Account disconnection and uninstall guidance.",
    "recipient",
    [
      f("account.feedback_url", "Feedback link", "url", "Optional feedback destination."),
      f(
        "account.guide_image",
        "Uninstall guide",
        "url",
        "Optional image provided for the uninstall guide.",
      ),
      ...disconnectionFields,
    ],
  ),
  target(
    hookOutput.login,
    "Finish Discord setup",
    "Connection instructions for a user whose Discord app is not installed.",
    "recipient",
    [
      f(
        "account.install_url",
        "Install URL",
        "url",
        "FullParty Discord app installation link.",
      ),
      f(
        "account.settings_url",
        "Account settings",
        "url",
        "Link to FullParty account settings.",
      ),
      ...loginFields,
    ],
  ),
  target(
    hookOutput.report,
    "Admin report",
    "A private operational report to the bot's configured recipient.",
    "owner",
    [
      f("report.title", "Report title", "text", "Title supplied by FullParty.", false),
      f("report.message", "Report message", "text", "Body supplied by FullParty.", false),
      f("report.severity", "Severity", "text", "Reported severity.", false),
      f("report.url", "Report link", "url", "Optional report destination."),
      ...reportDisplayFields,
    ],
  ),
  target(
    hookOutput.reminderStart,
    "Run automation started",
    "First-attempt notice for both run reminder types.",
    "guild",
    [...reminderFields, ...reminderStartFields],
  ),
  target(
    hookOutput.reminderRoles,
    "Run role assignment",
    "Completed, partial, skipped or failed role assignment.",
    "guild",
    [...reminderFields, ...roleFields, ...resultFields, ...automationResultFields],
  ),
  target(
    hookOutput.reminderNicknames,
    "Run nickname sync",
    "Completed, partial, skipped or failed nickname sync.",
    "guild",
    [...reminderFields, ...resultFields, ...automationResultFields],
  ),
  target(
    hookOutput.participant,
    "Participant sync",
    "Existing run-role and nickname sync for one participant.",
    "guild",
    [
      ...guildFields,
      f("run.id", "Run ID", "number", "The FullParty run number.", false),
      ...roleFields,
      outcomeField,
      f("result.role", "Role result", "text", "The result of the run-role update."),
      f(
        "result.nickname",
        "Nickname result",
        "text",
        "The result of the nickname update.",
      ),
      ...participantDisplayFields,
    ],
  ),
  target(
    hookOutput.completed,
    "Completed run cleanup",
    "Results of cleaning up a completed run's role.",
    "guild",
    [...runFields, ...roleFields, ...resultFields, ...automationResultFields],
  ),
  target(
    hookOutput.cancelled,
    "Cancelled run cleanup",
    "Results of cleaning up a cancelled run's role.",
    "guild",
    [...runFields, ...roleFields, ...resultFields, ...automationResultFields],
  ),
  target(
    hookOutput.schedulePlain,
    "Compact schedule post",
    "A scheduled or webhook-triggered post in the configured schedule channel.",
    "guild",
    [...scheduleFields, ...scheduleDisplayFields],
  ),
  target(
    hookOutput.scheduleExpanded,
    "Expanded schedule post",
    "An expanded post in the configured schedule channel.",
    "guild",
    [...scheduleFields, ...scheduleDisplayFields],
  ),
  target(
    hookOutput.scheduleWarning,
    "Schedule refresh warning",
    "The bot log notice when a schedule cannot be refreshed.",
    "guild",
    [
      ...guildFields,
      f(
        "schedule.channel_id",
        "Schedule channel ID",
        "text",
        "The configured destination's Discord channel ID.",
      ),
      f(
        "schedule.expected_error",
        "Configuration issue",
        "boolean",
        "Whether checkable access or configuration caused the failure.",
      ),
      ...scheduleWarningFields,
    ],
  ),
];

export function webhookTriggerCatalogue(notificationKeys: string[]): TemplateTrigger[] {
  const descriptions = [
    [
      notificationEventName,
      "Private notifications. Each notification type has its own output definition.",
    ],
    [
      "discord.user_app.installed",
      "Sends an account-connected message to the supplied Discord user.",
    ],
    [
      "discord.user_app.disconnected",
      "Sends account-uninstall guidance to the supplied Discord user.",
    ],
    [
      "user.discord_login",
      "Sends installation instructions only if the user has not already installed the app.",
    ],
    ["discord.admin.report", "Queues a report to the configured bot operator."],
    [
      "discord.guild.run_reminder",
      "Queues run automation; public log messages never get private joining details.",
    ],
    [
      "discord.guild.run_participant_sync",
      "Synchronizes an existing run role and nickname for one participant.",
    ],
    ["discord.guild.run_completed", "Queues cleanup of a completed run's role."],
    ["discord.guild.run_cancelled", "Queues cleanup of a cancelled run's role."],
    [
      "discord.guild.runs_changed",
      "Requests a refresh when run detection is enabled for the server.",
    ],
    [
      "discord.guild.snapshot_requested",
      "Returns the requested settings and Discord snapshot; no Discord message.",
    ],
    [
      "discord.guild.membership_snapshot_requested",
      "Returns a cache-backed membership snapshot; no Discord message.",
    ],
    [
      "discord.guild.settings_updated",
      "Updates webhook-managed server settings; no Discord message.",
    ],
    [
      "discord.guild.disconnected",
      "Disconnects the linked group and its configuration; no Discord message.",
    ],
    ["integration.healthcheck", "Checks signed webhook readiness; no Discord message."],
  ] as const;
  return descriptions.map(([event, description]) => ({
    event,
    description,
    outputs:
      event === notificationEventName
        ? notificationKeys
        : webhookTemplateTargets
            .filter((entry) => entry.event === event)
            .map((entry) => entry.key),
  }));
}

function target(
  key: string,
  title: string,
  description: string,
  audience: TemplateTarget["audience"],
  fields: TemplateField[],
): TemplateTarget {
  const [, event = "", variant = "default"] = key.split(":");
  return {
    key,
    section: "webhooks",
    event,
    variant,
    title,
    description,
    audience,
    destination:
      audience === "recipient"
        ? "Private DM to the supplied recipient"
        : audience === "owner"
          ? "Private DM to the configured bot operator"
          : key === hookOutput.schedulePlain || key === hookOutput.scheduleExpanded
            ? "Server's configured schedule channel"
            : "Server's configured bot log channel",
    fields,
  };
}

export function accountWebhookVariables(
  data: unknown,
  baseUrl: string,
): TemplateVariables {
  const input = record(data);
  return {
    "account.welcome": firstText(input.welcome_message),
    "account.settings_url": templateUrl(input.account_settings_url, baseUrl),
    "account.feedback_url": templateUrl(input.feedback_url, baseUrl),
    "account.guide_image": templateUrl(input.disconnect_guide_image_url, baseUrl),
    "account.install_url": templateUrl(input.discord_app_install_url, baseUrl),
    ...accountDisplayValues(input, baseUrl),
  };
}

export function reportVariables(
  data: AdminReportData,
  now = new Date(),
): TemplateVariables {
  return {
    "report.title": data.title,
    "report.message": data.message,
    "report.severity": data.severity,
    "report.url": data.url,
    ...reportDisplayValues(data, now),
  };
}

export function guildRunVariables(
  data: GuildRunReminderData | GuildRunCompletedData,
  result?: RoleAssignmentResult | NicknameSyncResult | RoleCleanupResult,
): TemplateVariables {
  const run = record("run" in data ? data.run : undefined);
  const joining = record(run.joining_instructions);
  const values: Record<string, TemplateVariables[string]> = {
    "guild.id": data.discord_guild_id,
    "run.id": data.run_id,
    "run.title": firstText(data.activity_title, run.display_name, data.activity),
    "run.url": firstText(data.run_url),
    "run.starts_at": firstText(
      "starts_at" in data ? data.starts_at : undefined,
      run.starts_at,
    ),
    "run.status": data.type,
    "group.slug": data.group_slug,
    // Private joining fields are deliberately never projected to a guild template.
    "joining.discord_required":
      typeof joining.discord_required === "boolean"
        ? joining.discord_required
        : undefined,
    "joining.gather_minutes": finite(joining.gather_minutes),
    "joining.voice": firstText(joining.voice),
  };
  if (!result)
    return "reminder_type" in data ? { ...values, ...reminderStartValues(data) } : values;
  if ("roleId" in result) values["role.id"] = result.roleId;
  if ("roleName" in result) values["role.name"] = result.roleName;
  if ("nicknameRequestedUserCount" in result) {
    values["result.requested"] = result.nicknameRequestedUserCount;
    values["result.updated"] = result.nicknameSyncedUserCount;
    values["result.failed"] = result.nicknameFailedUserCount;
    values["result.skipped"] = result.nicknameSkippedUserCount;
    values["result.reason"] = result.nicknameSkippedReason;
    if ("reminder_type" in data)
      Object.assign(values, automationResultValues(nicknameSyncCopy(data, result)));
  } else if ("assignedUserCount" in result) {
    values["result.requested"] = result.requestedUserCount;
    values["result.updated"] = result.assignedUserCount;
    values["result.failed"] = result.failedUserCount;
    values["result.reason"] = result.skippedReason;
    if ("reminder_type" in data)
      Object.assign(values, automationResultValues(roleAssignmentCopy(data, result)));
  } else {
    values["result.updated"] = result.deletedRoleCount;
    values["result.failed"] = result.failedRoleCount;
    values["result.reason"] = result.skippedReason;
    if (!("reminder_type" in data))
      Object.assign(values, automationResultValues(roleCleanupCopy(data, result)));
  }
  values["result.status"] = values["result.reason"]
    ? "Skipped"
    : values["result.failed"]
      ? values["result.updated"]
        ? "Partial"
        : "Failed"
      : "Completed";
  return values;
}

export function participantVariables(
  result: RunParticipantSyncResult,
): TemplateVariables {
  return {
    "guild.id": result.discordGuildId,
    "run.id": result.runId,
    "role.id": result.roleId,
    "result.status": result.status,
    "result.role": result.role.status,
    "result.nickname": result.nickname.status,
    ...participantDisplayValues(result),
  };
}

export function scheduleVariables(
  input: unknown,
  guildId: string,
  baseUrl: string,
  display: GuildSchedulePresentation["display"],
): TemplateVariables {
  const response = record(input);
  const runs = Array.isArray(response.data)
    ? (response.data as unknown[]).map(record)
    : [];
  const group = record(record(response.meta).group ?? runs[0]?.group);
  return {
    "guild.id": guildId,
    ...scheduleDisplayValues(display),
    "group.name": firstText(group.name),
    "group.slug": firstText(group.slug),
    "schedule.count": runs.length,
    "schedule.runs": runs.slice(0, 12).map((run) => ({
      title: firstText(run.display_name, run.title, run.activity_title),
      starts_at: firstText(run.starts_at),
      url: templateUrl(record(run.urls).overview, baseUrl),
      apply_url: templateUrl(record(run.urls).application, baseUrl),
      host: firstText(record(run.host).name, record(run.organizer).name),
      participants: finite(
        record(run.counts).participants ?? record(run.counts).assigned_slots,
      ),
      applications: finite(record(run.counts).total_applicants),
    })),
  };
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
