import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ActivityQueries, SqliteAdminStore } from "@fullparty/admin";
import { activityPageSchema, activityQuerySchema } from "@fullparty/admin/schemas";
import { expect, it } from "vitest";
import { migrateBotDatabase } from "../src/database/migrations.js";
import { openSqliteDatabase } from "../src/database/sqlite.js";
import { traceActivity } from "../src/lib/activityTrace.js";
import { SqliteFailureReporter } from "../src/health/failureReporter.js";

const now = Date.parse("2026-12-10T12:50:00.000Z");
const at = new Date(now - 5_000).toISOString();
const guildId = "234567890123456789";
const otherGuild = "234567890123456790";

function openActivity() {
  const db = new DatabaseSync(":memory:");
  migrateBotDatabase(db);
  return {
    db,
    telemetry: new SqliteAdminStore(db),
    activity: new ActivityQueries(db, () => now),
  };
}

it("filters index-backed activity and paginates equal timestamps in either direction", async () => {
  const { db, telemetry, activity } = openActivity();
  try {
    for (let i = 0; i < 53; i++)
      await telemetry.recordBotEvent({
        eventType: "discord.guild.run_reminder",
        discordGuildId: guildId,
        occurredAt: at,
        status: "accepted",
      });
    await telemetry.recordBotEvent({
      eventType: "discord.guild.run_reminder",
      discordGuildId: otherGuild,
      occurredAt: at,
      status: "accepted",
    });
    const query = { guild: guildId, q: "run_reminder", status: "accepted" };
    const first = activityPageSchema.parse(
      activity.list("events", activityQuerySchema.parse(query)),
    );
    const second = activity.list(
      "events",
      activityQuerySchema.parse({ ...query, before: first.before }),
    );
    const third = activity.list(
      "events",
      activityQuerySchema.parse({ ...query, before: second.before }),
    );
    expect(first.total).toBe(53);
    expect(first.after).toBeNull();
    expect(first.rows.at(-1)?.id).toBe(29);
    expect(second.rows[0]?.id).toBe(28);
    expect(third.rows.map((row) => row.id)).toEqual([3, 2, 1]);
    expect(third.before).toBeNull();
    expect(
      activity.list("events", activityQuerySchema.parse({ ...query, after: third.after }))
        .rows,
    ).toEqual(second.rows);
  } finally {
    db.close();
  }
});

it("links exact traces and deduped queue references without exposing message contents", async () => {
  const { db, telemetry, activity } = openActivity();
  try {
    const trace = randomUUID();
    const duplicated = randomUUID();
    const payload = JSON.stringify({
      discord_user: { id: otherGuild },
      message: { content: "private raid instructions" },
    });
    const job = db
      .prepare(
        `INSERT INTO guild_run_reminder_jobs (
      discord_guild_id, dedupe_key, job_kind, run_id, type, status, payload_json,
      created_at, updated_at, available_at, trace_id
    ) VALUES (?, 'fixture-owner', 'run_reminder', 42, 'runs.starting_soon', 'queued', ?, ?, ?, ?, ?)`,
      )
      .run(guildId, payload, at, at, at, trace);
    const jobId = Number(job.lastInsertRowid);
    for (const traceId of [trace, duplicated])
      await telemetry.recordBotEvent({
        eventType: "discord.guild.run_reminder",
        discordGuildId: guildId,
        status: "accepted",
        requestId: "fixture-request",
        traceId,
        automationJobId: jobId,
        occurredAt: at,
      });
    const failureId = Number(
      db
        .prepare(
          `INSERT INTO bot_failures (
      action, occurred_at, severity, source, message, error_code, discord_guild_id,
      details_json, trace_id, affects_health
    ) VALUES ('role_assignment', ?, 'warn', 'guild_automation', 'Missing Permissions',
      '50013', ?, ?, ?, 0)`,
        )
        .run(
          at,
          guildId,
          JSON.stringify({
            error: {
              status: 403,
              requestBody: payload,
              header: "Bearer mock-private-token-value",
            },
          }),
          trace,
        ).lastInsertRowid,
    );
    const start = activity.list(
      "events",
      activityQuerySchema.parse({ q: "fixture-request" }),
    );
    expect(start.rows.map((row) => row.id)).toEqual([2, 1]);
    expect(activity.detail("events", 2)?.related.map((row) => row.kind)).toEqual([
      "jobs",
    ]);
    const details = activity.detail("failures", failureId);
    expect(details?.related.map((row) => row.kind)).toContain("events");
    expect(details?.related.map((row) => row.kind)).toContain("jobs");
    expect(details?.summary).toBe("Missing Permissions");
    expect(details?.facts).toContainEqual({ label: "HTTP status", value: "403" });
    expect(details?.facts).toContainEqual({
      label: "Health impact",
      value: "Does not count toward health",
    });
    expect(details?.hints[0]).toContain("permission");
    expect(details?.facts).toContainEqual({
      label: "Matching failures in last 7 days",
      value: "1",
    });
    expect(JSON.stringify(details)).not.toMatch(
      /private raid|requestBody|Bearer|mock-private-token/u,
    );
    expect(
      activity.list("failures", activityQuerySchema.parse({ impact: "health" })).total,
    ).toBe(0);
    expect(
      activity.list("failures", activityQuerySchema.parse({ impact: "non-health" }))
        .total,
    ).toBe(1);
  } finally {
    db.close();
  }
});

it("distinguishes scheduled DM retries from unconfirmed outcomes and masks recipient metadata", () => {
  const { db, activity } = openActivity();
  try {
    const insert = db.prepare(`INSERT INTO user_dm_jobs (
      discord_user_id, payload_json, queued_at, status, completed_at, error, attempts,
      available_at, first_attempt_at, outcome_uncertain, notification_type
    ) VALUES (?, '{}', ?, ?, ?, ?, 2, ?, ?, ?, 'runs.starting_soon')`);
    insert.run(
      guildId,
      now - 60_000,
      "queued",
      null,
      "Temporary Discord error",
      now + 5_000,
      now - 40_000,
      0,
    );
    insert.run(
      otherGuild,
      now - 120_000,
      "failed",
      now - 3_000,
      "Transport failed: https://discord.com/api/v10/webhooks/mock/private",
      0,
      now - 100_000,
      1,
    );
    const page = activity.list("dm-queue", activityQuerySchema.parse({}));
    expect(page.rows.map((row) => row.status)).toEqual(["retrying", "unknown"]);
    expect(activity.getDmQueueOverview()).toMatchObject({
      awaiting: 1,
      retrying: 1,
      unknown24h: 1,
    });
    const detail = activity.detail("dm-queue", 2);
    expect(detail?.summary).toBe("Transport failed: [URL omitted]");
    expect(JSON.stringify(detail)).not.toContain(otherGuild);
  } finally {
    db.close();
  }
});

it("retains a failure trace recorded by an async worker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fullparty-activity-trace-"));
  const databasePath = join(directory, "fixture.sqlite");
  const reporter = new SqliteFailureReporter({ databasePath });
  const db = openSqliteDatabase(databasePath);
  try {
    const scope = randomUUID();
    const result = await traceActivity(scope, () =>
      reporter.record({
        action: "delivery_failed",
        source: "queue",
        severity: "warn",
        message: "Expected fixture failure",
      }),
    );
    new SqliteAdminStore(db);
    expect(new ActivityQueries(db).detail("failures", result.id)?.record.trace).toBe(
      scope,
    );
  } finally {
    db.close();
    reporter.close();
    await rm(directory, { recursive: true, force: true });
  }
});
