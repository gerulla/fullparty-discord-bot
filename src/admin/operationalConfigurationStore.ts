import type { DatabaseSync } from "node:sqlite";
import { AdminHttpError } from "@fullparty/admin";
import type {
  OperationalChange,
  OperationalField,
  OperationalHost,
  OperationalOverrides,
  OperationalPreview,
  OperationalRuntime,
  OperationalValues,
} from "@fullparty/admin/contracts";
import {
  operationalFieldSchema,
  operationalOverridesSchema,
  operationalRevisionSchema,
  operationalRuntimeSchema,
} from "@fullparty/admin/schemas";

type Head = { version: number; values: OperationalOverrides };
export const operationalFields = operationalFieldSchema.options;
export const restartFields = operationalFields.filter((key) => key !== "logLevel");

export class OperationalConfigurationStore {
  public constructor(private readonly db: DatabaseSync) {}

  public head(): Head {
    const row = this.db
      .prepare(
        "SELECT id, config_json FROM dashboard_config_revisions ORDER BY id DESC LIMIT 1",
      )
      .get();
    return typeof row?.id === "number" && typeof row.config_json === "string"
      ? { version: row.id, values: decode(row.config_json) }
      : { version: 0, values: {} };
  }

  public readRuntime(): OperationalRuntime | null {
    const row = this.db
      .prepare("SELECT report_json FROM dashboard_config_runtime WHERE id = 1")
      .get();
    return typeof row?.report_json === "string"
      ? operationalRuntimeSchema.parse(JSON.parse(row.report_json) as unknown)
      : null;
  }

  public writeRuntime(runtime: OperationalRuntime): void {
    const safe = operationalRuntimeSchema.parse(runtime);
    this.db
      .prepare(
        `
      INSERT INTO dashboard_config_runtime (id, report_json) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET report_json = excluded.report_json
    `,
      )
      .run(JSON.stringify(safe));
  }

  public history() {
    return this.db
      .prepare(
        `
      SELECT id, actor AS author, created_at AS at, action, restored_from AS restoredFrom
      FROM dashboard_config_revisions ORDER BY id DESC LIMIT 50
    `,
      )
      .all()
      .map((row) => operationalRevisionSchema.parse(row));
  }

  public debugUntil(now: number): number | undefined {
    const row = this.db
      .prepare(
        "SELECT expires_at FROM dashboard_config_debug WHERE id = 1 AND expires_at > ?",
      )
      .get(now);
    return typeof row?.expires_at === "number" ? row.expires_at : undefined;
  }

  public startDebug(minutes: 5 | 15 | 30, now: number): void {
    const result = this.db
      .prepare(
        `
      INSERT INTO dashboard_config_debug (id, expires_at) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at
      WHERE dashboard_config_debug.expires_at <= ?
    `,
      )
      .run(now + minutes * 60_000, now);
    if (!result.changes)
      throw new AdminHttpError(
        409,
        "debug_already_enabled",
        "Temporary debug logging is already enabled. Stop it or wait for it to expire.",
      );
  }

  public stopDebug(): void {
    this.db.prepare("DELETE FROM dashboard_config_debug WHERE id = 1").run();
  }

  public preview(request: OperationalChange): OperationalPreview {
    const head = this.head();
    if (head.version !== request.expectedVersion)
      throw new AdminHttpError(
        409,
        "configuration_changed",
        "Configuration changed. Reload and review it before saving.",
      );
    const values = this.candidate(request.change);
    const runtime = this.readRuntime();
    const gate = runtime?.host;
    if (!gate && Object.keys(values).length)
      throw new AdminHttpError(
        409,
        "configuration_host_unknown",
        "Start the bot once to establish the host limits before editing.",
      );
    const current = gate
      ? resolveOperationalValues(gate, head.values).values
      : head.values;
    const next = gate ? resolveOperationalValues(gate, values) : { values, ignored: [] };
    if (next.ignored.length) {
      const field = next.ignored[0];
      throw new AdminHttpError(
        400,
        "unsafe_operational_override",
        field === "dmLimit" || field === "dmWindowMs"
          ? "DM pacing overrides may slow delivery, but cannot exceed the host limit or shorten the host cooldown."
          : field === "automationConcurrency"
            ? "Automation concurrency cannot exceed the host limit."
            : "Cache refresh cadence must respect the host's minimum interval and be shorter than its purge window.",
      );
    }
    return {
      expectedVersion: head.version,
      values,
      comparison: operationalFields
        .filter((key) => values[key] !== head.values[key])
        .map((key) => ({
          key,
          previous: current[key] ?? null,
          next: next.values[key] ?? null,
          mode: key === "logLevel" ? "live" : "restart",
        })),
    };
  }

  public apply(request: OperationalChange, author: string, now: number): number {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const preview = this.preview(request);
      if (!preview.comparison.length)
        throw new AdminHttpError(
          409,
          "configuration_unchanged",
          "No operational settings would change.",
        );
      const { lastInsertRowid } = this.db
        .prepare(
          `
        INSERT INTO dashboard_config_revisions (actor, created_at, action, restored_from, config_json)
        VALUES (?, ?, ?, ?, ?)
      `,
        )
        .run(
          author,
          new Date(now).toISOString(),
          request.change.action,
          request.change.action === "restore" ? request.change.revision : null,
          JSON.stringify(preview.values),
        );
      this.db.exec("COMMIT");
      return Number(lastInsertRowid);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private candidate(change: OperationalChange["change"]): OperationalOverrides {
    if (change.action === "reset") return {};
    if (change.action === "save") return operationalOverridesSchema.parse(change.values);
    const row = this.db
      .prepare("SELECT config_json FROM dashboard_config_revisions WHERE id = ?")
      .get(change.revision);
    if (typeof row?.config_json !== "string")
      throw new AdminHttpError(
        404,
        "configuration_revision_not_found",
        "This configuration revision no longer exists.",
      );
    return decode(row.config_json);
  }
}

export function resolveOperationalValues(
  host: OperationalHost,
  overrides: OperationalOverrides,
) {
  const { defaults } = host;
  const ignored: OperationalField[] = [];
  function bounded(
    key: Exclude<OperationalField, "logLevel">,
    valid: (candidate: number) => boolean,
  ): number {
    const value = overrides[key];
    if (value === undefined) return defaults[key];
    if (valid(value)) return value;
    ignored.push(key);
    return defaults[key];
  }
  const values: OperationalValues = {
    logLevel: overrides.logLevel ?? defaults.logLevel,
    dmLimit: bounded("dmLimit", (value) => value <= defaults.dmLimit),
    dmWindowMs: bounded("dmWindowMs", (value) => value >= defaults.dmWindowMs),
    automationConcurrency: bounded(
      "automationConcurrency",
      (value) => value <= defaults.automationConcurrency,
    ),
    memberCacheRefreshMs: bounded(
      "memberCacheRefreshMs",
      (value) =>
        value >= defaults.memberCacheRefreshMs && value < host.memberCachePurgeAfterMs,
    ),
  };
  return { values, ignored };
}

function decode(input: string): OperationalOverrides {
  return operationalOverridesSchema.parse(JSON.parse(input) as unknown);
}
