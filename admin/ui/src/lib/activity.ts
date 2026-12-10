import type { ActivityKind, ActivityRow } from "../../../src/shared/contracts.js";
import { capitalize, humanizeKey } from "./formatters.js";

export const activitySections = {
  events: ["events", "commands"],
  messaging: ["dms", "guild-messages", "dm-queue"],
  automation: ["automation", "jobs"],
  failures: ["failures"],
} as const satisfies Record<string, readonly ActivityKind[]>;
export type ActivitySection = keyof typeof activitySections;

export const activityLabels: Record<ActivityKind, string> = {
  events: "Webhook events",
  commands: "Commands",
  dms: "DM attempts",
  "guild-messages": "Server messages",
  "dm-queue": "DM queue",
  automation: "Automation results",
  jobs: "Worker jobs",
  failures: "Failures",
};

export const activityStatuses: Record<ActivityKind, readonly ActivityRow["status"][]> = {
  events: ["accepted", "failed"],
  commands: ["succeeded", "failed"],
  dms: ["sent", "queued", "failed"],
  "guild-messages": ["sent", "failed", "skipped"],
  "dm-queue": ["queued", "retrying", "sent", "failed", "unknown"],
  automation: ["completed", "partial", "failed", "skipped"],
  jobs: ["queued", "retrying", "processing", "completed", "failed"],
  failures: ["warn", "error"],
};

export function activitySection(kind: ActivityKind): ActivitySection {
  if (kind === "commands") return "events";
  if (kind === "dms" || kind === "guild-messages" || kind === "dm-queue")
    return "messaging";
  if (kind === "jobs") return "automation";
  return kind;
}

export function activityQuery(
  kind: ActivityKind,
  filters: Record<string, string> = {},
): URLSearchParams {
  return new URLSearchParams({ kind, ...filters });
}

export function activityHref(
  kind: ActivityKind,
  id?: number,
  query = activityQuery(kind),
): string {
  return `/admin/${activitySection(kind)}${id ? `/${String(id)}` : ""}?${query.toString()}`;
}

export function activityTitle(row: Pick<ActivityRow, "kind" | "title">): string {
  if (row.kind === "commands") return `/${row.title}`;
  if (["events", "dms", "dm-queue"].includes(row.kind)) return row.title;
  return humanizeKey(row.title);
}

export function activityStatus(value: ActivityRow["status"]): string {
  return value === "warn" ? "Warning" : capitalize(value);
}

export function activityTone(value: ActivityRow["status"]): string {
  if (value === "failed" || value === "error") return "unhealthy";
  if (
    value === "warn" ||
    value === "retrying" ||
    value === "partial" ||
    value === "unknown"
  )
    return "degraded";
  if (value === "sent" || value === "completed" || value === "succeeded")
    return "healthy";
  return "";
}
