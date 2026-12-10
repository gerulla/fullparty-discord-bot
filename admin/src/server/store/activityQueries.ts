import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import {
  activityKinds,
  activityRowSchema,
  type ActivityDetail,
  type ActivityKind,
  type ActivityPage,
  type ActivityQuery,
  type ActivityRow,
} from "../../shared/activity.js";
import { sanitizeOperationalText } from "../operationalRedaction.js";
import { activitySelection, activitySources } from "./activitySources.js";

type RawRow = Record<string, SQLOutputValue>;
const windowMs = { "24h": 86_400_000, "7d": 604_800_000, "30d": 2_592_000_000 } as const;
const pageSize = 25;

export class ActivityQueries {
  public constructor(
    private readonly database: DatabaseSync,
    private readonly now = Date.now,
  ) {}

  public list(kind: ActivityKind, query: ActivityQuery): ActivityPage {
    const source = activitySources[kind];
    const timestamp = `r.${source.time}`;
    const start = this.now() - windowMs[query.window];
    const filters = [`${timestamp} >= ?`];
    const args: (string | number)[] = [
      source.time === "queued_at" ? start : new Date(start).toISOString(),
    ];
    if (query.status) {
      filters.push(`${source.status} = ?`);
      args.push(query.status);
    }
    if (query.guild) {
      filters.push(source.guild ? "r.discord_guild_id = ?" : "0 = 1");
      if (source.guild) args.push(query.guild);
    }
    if (query.trace) {
      filters.push("r.trace_id = ?");
      args.push(query.trace);
    }
    if (query.impact && kind === "failures") {
      filters.push("r.affects_health = ?");
      args.push(query.impact === "health" ? 1 : 0);
    }
    if (query.q) {
      const guild = source.guild ? " || ' ' || COALESCE(g.name, '')" : "";
      const request = kind === "events" ? " || ' ' || COALESCE(r.request_id, '')" : "";
      filters.push(
        `INSTR(LOWER(${source.title} || ' ' || COALESCE(${source.subtitle}, '') || ' ' || COALESCE(${source.code}, '')${guild}${request}), LOWER(?)) > 0`,
      );
      args.push(query.q);
    }
    const where = () => filters.join(" AND ");
    const selection = activitySelection(kind);
    const types = this.database
      .prepare(
        `
      SELECT title FROM (${selection} WHERE ${where()})
      GROUP BY title ORDER BY COUNT(*) DESC, title COLLATE NOCASE LIMIT 45
    `,
      )
      .all(...args)
      .flatMap(({ title }) =>
        typeof title === "string" ? [sanitizeOperationalText(title, 100)] : [],
      );
    if (query.type) {
      filters.push(`${source.title} = ?`);
      args.push(query.type);
    }
    const count = this.database
      .prepare(`SELECT COUNT(*) AS count FROM (${selection} WHERE ${where()})`)
      .get(...args);
    const position = query.after ?? query.before;
    if (position) {
      const [at = "", id = ""] = position.split("|");
      const pivot = source.time === "queued_at" ? Date.parse(at) : at;
      const comparison = query.after ? ">" : "<";
      if (typeof pivot === "number" && !Number.isFinite(pivot)) {
        filters.push("0 = 1");
      } else {
        filters.push(`(${timestamp}, r.id) ${comparison} (?, ?)`);
        args.push(pivot, Number(id));
      }
    }
    const order = query.after ? "ASC" : "DESC";
    const raw = this.database
      .prepare(
        `
      ${selection} WHERE ${where()}
      ORDER BY ${timestamp} ${order}, r.id ${order} LIMIT ?
    `,
      )
      .all(...args, pageSize + 1);
    const hasMore = raw.length > pageSize;
    const rows = raw.slice(0, pageSize).map((row) => projectRow(kind, row));
    if (query.after) rows.reverse();
    return {
      rows,
      types,
      total: Number(count?.count ?? 0),
      before: (query.after ? true : hasMore) ? cursor(rows.at(-1)) : null,
      after: (query.after ? hasMore : Boolean(query.before)) ? cursor(rows[0]) : null,
    };
  }

  public detail(kind: ActivityKind, id: number): ActivityDetail | null {
    const raw = this.database
      .prepare(`${activitySelection(kind, true)} WHERE r.id = ?`)
      .get(id);
    if (!raw) return null;
    const record = projectRow(kind, raw);
    const result = describeRecord(record, raw);
    if (kind === "failures") {
      const recent = this.database
        .prepare(
          `
        SELECT COUNT(*) AS count, MIN(occurred_at) AS first_at, MAX(occurred_at) AS last_at
        FROM bot_failures WHERE source = ? AND action = ? AND error_code IS ?
          AND discord_guild_id IS ? AND affects_health = ? AND occurred_at >= ?
      `,
        )
        .get(
          raw.subtitle ?? null,
          raw.title ?? null,
          raw.code ?? null,
          raw.guildId ?? null,
          raw.affects_health ?? null,
          new Date(this.now() - windowMs["7d"]).toISOString(),
        );
      if (typeof recent?.count === "number" && recent.count > 0) {
        result.facts.push({
          label: "Matching failures in last 7 days",
          value: String(recent.count),
        });
        if (typeof recent.first_at === "string")
          result.facts.push({ label: "First in this window", value: recent.first_at });
        if (typeof recent.last_at === "string")
          result.facts.push({ label: "Latest in this window", value: recent.last_at });
      }
    }
    const related = new Map<string, ActivityRow>();
    const addRelated = (row: ActivityRow) => {
      if (row.id !== id || row.kind !== kind)
        related.set(`${row.kind}:${String(row.id)}`, row);
    };
    if (record.trace) {
      for (const relatedKind of activityKinds) {
        const source = activitySources[relatedKind];
        const rows = this.database
          .prepare(
            `
          ${activitySelection(relatedKind)} WHERE r.trace_id = ? ORDER BY r.${source.time} DESC, r.id DESC LIMIT 10
        `,
          )
          .all(record.trace);
        for (const row of rows) addRelated(projectRow(relatedKind, row));
      }
    }
    if (kind === "events" && typeof raw.automation_job_id === "number") {
      const job = this.database
        .prepare(`${activitySelection("jobs")} WHERE r.id = ?`)
        .get(raw.automation_job_id);
      if (job) addRelated(projectRow("jobs", job));
    }
    if (kind === "jobs") {
      const events = this.database
        .prepare(
          `${activitySelection("events")} WHERE r.automation_job_id = ? ORDER BY r.id DESC LIMIT 10`,
        )
        .all(id);
      for (const event of events) addRelated(projectRow("events", event));
    }
    return {
      record,
      ...result,
      related: [...related.values()].sort(
        (a, b) => a.at.localeCompare(b.at) || a.id - b.id,
      ),
    };
  }

  public getDmQueueOverview() {
    const oldest = this.database
      .prepare("SELECT MIN(queued_at) AS time FROM user_dm_jobs WHERE status = 'queued'")
      .get();
    const counts = this.database
      .prepare(
        `
      SELECT COUNT(*) AS awaiting, COUNT(CASE WHEN attempts > 0 AND available_at > first_attempt_at THEN 1 END) AS retrying
      FROM user_dm_jobs WHERE status = 'queued'
    `,
      )
      .get();
    const uncertain = this.database
      .prepare(
        "SELECT COUNT(*) AS count FROM user_dm_jobs WHERE outcome_uncertain = 1 AND completed_at >= ?",
      )
      .get(this.now() - windowMs["24h"]);
    return {
      awaiting: Number(counts?.awaiting ?? 0),
      retrying: Number(counts?.retrying ?? 0),
      unknown24h: Number(uncertain?.count ?? 0),
      oldestAt:
        typeof oldest?.time === "number" ? new Date(oldest.time).toISOString() : null,
    };
  }
}

function cursor(row: ActivityRow | undefined): string | null {
  if (!row || !Number.isFinite(Date.parse(row.at))) return null;
  return `${new Date(row.at).toISOString()}|${String(row.id)}`;
}

function projectRow(kind: ActivityKind, row: RawRow): ActivityRow {
  return activityRowSchema.parse({
    id: row.id,
    kind,
    at: row.at,
    title: text(row.title, 130) ?? "Unknown",
    guildId: text(row.guildId, 20),
    guildName: text(row.guildName, 130),
    subtitle: text(row.subtitle, 130),
    status: row.status,
    trace: row.trace,
    code: text(row.code, 70),
  });
}

function text(value: SQLOutputValue | undefined, limit?: number): string | null {
  return typeof value === "string" ? sanitizeOperationalText(value, limit) : null;
}

function describeRecord(
  record: ActivityRow,
  row: RawRow,
): Omit<ActivityDetail, "record" | "related"> {
  const facts: ActivityDetail["facts"] = [];
  function add(label: string, value: SQLOutputValue | undefined, suffix = "") {
    const rendered = typeof value === "number" ? String(value) + suffix : text(value);
    if (rendered) facts.push({ label, value: rendered });
  }
  function time(label: string, value: SQLOutputValue | undefined) {
    if (typeof value === "number" && value > 0) add(label, new Date(value).toISOString());
    else if (typeof value === "string" && Number.isFinite(Date.parse(value)))
      add(label, value);
  }
  add("Error code", record.code);
  add("Request ID", row.request_id);
  add("Request host", row.request_host);
  add("Notification delivery", row.notification_delivery_id);
  add("Message definition", row.template_key);
  if (typeof row.template_key === "string")
    add(
      "Presentation",
      row.template_fallback === 1
        ? "Built-in fallback"
        : (row.template_revision ?? "Built-in"),
      " (published revision)",
    );
  add("Discord message", row.message_id);
  add("Discord channel", row.channel_id);
  add("Run ID", row.run_id);
  add("Attempts", row.attempts);
  add("Elapsed", row.duration_ms, " ms");
  add("HTTP status", row.http_status);
  add("Related event", row.event_type);
  add("Succeeded", row.success_count);
  add("Failed", row.failure_count);
  add("Skipped", row.skipped_count);
  time("Queued", row.queued_at);
  time("Sent", row.sent_at);
  time("First attempt", row.first_attempt_at);
  time("Locked", row.locked_at);
  time("Completed", row.completed_at);
  if (record.status === "queued" || record.status === "retrying")
    time("Eligible after", row.available_at);
  if (record.kind === "failures")
    add(
      "Health impact",
      row.affects_health === 1 ? "Counts toward health" : "Does not count toward health",
    );
  const notes: string[] = [];
  if (record.trace === null && typeof row.automation_job_id !== "number")
    notes.push("No persisted trace is available for this record.");
  if (record.kind === "dms")
    notes.push(
      "This is an observed delivery attempt. See the queue record for retry or final outcome.",
    );
  if (record.kind === "events" && record.status === "accepted")
    notes.push(
      "Webhook acceptance does not confirm that downstream Discord work succeeded.",
    );
  if (record.kind === "jobs" && record.status === "completed")
    notes.push(
      "The worker completed. Check linked automation results for partial or skipped work.",
    );
  return {
    facts,
    summary: text(row.message) ?? fallbackSummary(record),
    hints: hints(record),
    opsNotes: notes,
  };
}

function fallbackSummary(record: ActivityRow): string {
  if (record.status === "accepted")
    return "The integration endpoint accepted this request.";
  if (record.status === "succeeded")
    return "The command handler finished without reporting an error.";
  if (record.status === "sent") return "Discord confirmed that the message was sent.";
  if (record.status === "completed") return "The worker or recorded operation finished.";
  if (record.status === "unknown") return "Discord delivery could not be confirmed.";
  if (record.status === "retrying")
    return "A previous attempt did not finish and a retry is scheduled.";
  if (record.status === "failed")
    return "This action failed. Check its error code and related activity.";
  if (record.status === "partial") return "Some work succeeded and some failed.";
  if (record.status === "skipped") return "The bot skipped this action.";
  if (record.status === "queued") return "Waiting for a worker or for a delivery window.";
  if (record.status === "processing") return "A worker is processing this record.";
  return "The recorded action reached this state.";
}

function hints(record: ActivityRow): string[] {
  if (record.status === "unknown")
    return [
      "Check the destination before trying again. Do not assume the previous message was lost.",
    ];
  if (record.code === "50007")
    return [
      "Discord would not allow a DM to this recipient. Check recipient privacy settings and whether they still share access with the bot.",
    ];
  if (["50001", "50013", "10003", "10011"].includes(record.code ?? ""))
    return [
      "Review the server permission checks, configured channels and role hierarchy.",
    ];
  if (record.code === "invalid_payload")
    return [
      "Compare the FullParty payload shape against the webhook contract. The original request body is not displayed.",
    ];
  if (record.code === "missing_signature" || record.code === "invalid_signature")
    return [
      "Check the webhook signer configuration and timestamp on both sides. Do not share the signing secret.",
    ];
  return [];
}
