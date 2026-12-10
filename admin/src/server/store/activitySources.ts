import type { ActivityKind } from "../../shared/activity.js";

type ActivitySource = {
  table: string;
  time: "occurred_at" | "created_at" | "queued_at";
  guild: boolean;
  title: string;
  status: string;
  subtitle: string;
  code: string;
  extra: string;
};

const rowStatus = "r.status";
const absent = "NULL";
const occurred = "occurred_at";

export const activitySources: Record<ActivityKind, ActivitySource> = {
  events: {
    table: "bot_events",
    time: occurred,
    guild: true,
    title: "r.event_type",
    status: rowStatus,
    subtitle: "r.data_type",
    code: "r.error_code",
    extra: ", r.request_id, r.request_host, r.automation_job_id",
  },
  commands: {
    table: "command_usages",
    time: occurred,
    guild: true,
    title: "r.command_name",
    status: rowStatus,
    subtitle: absent,
    code: "r.error_code",
    extra: ", r.duration_ms",
  },
  dms: {
    table: "dm_deliveries",
    time: occurred,
    guild: false,
    title: "COALESCE(r.notification_type, r.event_type, 'Direct message')",
    status: rowStatus,
    subtitle: "r.event_type",
    code: "r.error_code",
    extra:
      ", r.error_message AS message, r.notification_delivery_id, r.queued_at, r.sent_at, r.message_id, r.template_key, r.template_revision, r.template_fallback",
  },
  "guild-messages": {
    table: "guild_messages",
    time: occurred,
    guild: true,
    title: "r.message_type",
    status: rowStatus,
    subtitle: absent,
    code: "r.error_code",
    extra: ", r.error_message AS message, r.channel_id, r.message_id",
  },
  "dm-queue": {
    table: "user_dm_jobs",
    time: "queued_at",
    guild: false,
    title: "COALESCE(r.notification_type, 'Direct message')",
    status:
      "CASE WHEN r.outcome_uncertain = 1 THEN 'unknown' WHEN r.status = 'queued' AND r.attempts > 0 AND r.available_at > r.first_attempt_at THEN 'retrying' ELSE r.status END",
    subtitle: absent,
    code: absent,
    extra:
      ", r.attempts, r.error AS message, r.available_at, r.completed_at, r.first_attempt_at, r.notification_delivery_id",
  },
  automation: {
    table: "automation_runs",
    time: occurred,
    guild: true,
    title: "r.automation_type",
    status: rowStatus,
    subtitle: "r.event_type",
    code: absent,
    extra: ", r.run_id, r.success_count, r.failure_count, r.skipped_count, r.duration_ms",
  },
  jobs: {
    table: "guild_run_reminder_jobs",
    time: "created_at",
    guild: true,
    title: "r.job_kind",
    status:
      "CASE WHEN r.status = 'queued' AND r.attempts > 0 THEN 'retrying' ELSE r.status END",
    subtitle: "r.type",
    code: absent,
    extra:
      ", r.run_id, r.attempts, r.last_error AS message, r.available_at, r.completed_at, r.locked_at",
  },
  failures: {
    table: "bot_failures",
    time: occurred,
    guild: true,
    title: "r.action",
    status: "r.severity",
    subtitle: "r.source",
    code: "r.error_code",
    extra: `,
      r.message, r.event_type, r.affects_health, r.run_id,
      CASE WHEN json_valid(r.details_json) THEN
        COALESCE(json_extract(r.details_json, '$.error.status'), json_extract(r.details_json, '$.serializedError.status'))
      END AS http_status`,
  },
};

export function activitySelection(kind: ActivityKind, detail = false): string {
  const source = activitySources[kind];
  const at =
    source.time === "queued_at"
      ? "STRFTIME('%Y-%m-%dT%H:%M:%fZ', r.queued_at / 1000.0, 'unixepoch')"
      : `r.${source.time}`;
  return `SELECT r.id, ${at} AS at, ${source.title} AS title,
      ${source.guild ? "r.discord_guild_id" : absent} AS guildId,
      ${source.guild ? "g.name" : absent} AS guildName,
      ${source.status} AS status, ${source.subtitle} AS subtitle,
      ${source.code} AS code, r.trace_id AS trace
      ${detail ? source.extra : ""}
    FROM ${source.table} r
    ${source.guild ? "LEFT JOIN guild_runtime g ON g.discord_guild_id = r.discord_guild_id" : ""}`;
}
