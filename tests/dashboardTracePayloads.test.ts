import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import {
  ActivityQueries,
  AdminAccessRoutes,
  AdminAccessService,
  AdminAccessStore,
  createAdminServer,
} from "@fullparty/admin";
import {
  activityPayloadDetailSchema,
  activityPayloadListSchema,
} from "@fullparty/admin/schemas";
import { expect, it, vi } from "vitest";
import { handleActivityRoutes } from "../src/admin/activityRoutes.js";
import { captureTracePayload } from "../src/admin/captureTracePayload.js";
import { TracePayloadStore } from "../src/admin/tracePayloadStore.js";
import { migrateBotDatabase } from "../src/database/migrations.js";
import { FullpartyApiClient } from "../src/fullparty/client.js";
import { traceActivity } from "../src/lib/activityTrace.js";

function openArchive(now = Date.now, capacity?: number) {
  const db = new DatabaseSync(":memory:");
  migrateBotDatabase(db);
  return { db, archive: new TracePayloadStore(db, now, capacity) };
}

it("keeps the original JSON structure but never writes known secrets to SQLite", () => {
  const { db, archive } = openArchive();
  const trace = randomUUID();
  try {
    archive.capture(trace, "webhook", "Roster event", {
      data: {
        participants: [
          { discord_user_id: "123", character: { name: "Example", world: "Excalibur" } },
        ],
        joining_instructions: {
          gather_minutes: 15,
          channel: "Private voice",
          extra_steps: "Private instructions",
          invite_url: "https://discord.gg/example-private-code",
        },
        party_finder: { password: "0042" },
        action_url: "/settings?code=private-query-secret",
        permission_message:
          "See https://discord.com/api/v10/webhooks/55/discord-private-token",
      },
      headers: { authorization: "Bearer do-not-store" },
    });
    archive.capture(trace, "discord_dm", "Reminder", {
      message: { embeds: [{ description: "Private announcement text" }], flags: 32768 },
    });
    const records = db
      .prepare("SELECT payload_json FROM trace_payloads ORDER BY id")
      .all();
    const stored = JSON.stringify(records);
    expect(stored).toContain("Excalibur");
    expect(stored).toContain("gather_minutes");
    expect(stored).toContain("32768");
    expect(stored).not.toMatch(
      /Private voice|Private instructions|example-private|0042|private-query-secret|discord-private-token|do-not-store|Private announcement text/u,
    );
  } finally {
    db.close();
  }
});

it("captures a FullParty API request and response under its trace without the link or API tokens", async () => {
  const { db, archive } = openArchive();
  const trace = randomUUID();
  try {
    const noop = () => undefined;
    const context = {
      tracePayloads: archive,
      logger: { debug: noop, info: noop, warn: noop, error: noop },
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ data: { linked: true, session_token: "do-not-store-session" } }),
      );
    const client = new FullpartyApiClient({
      baseUrl: "https://fullparty.example/api/",
      apiToken: "do-not-store-api",
      fetcher,
      capture: (source, label, value) => {
        captureTracePayload(context, source, label, value);
      },
    });
    await traceActivity(trace, () =>
      client.linkDiscordUser({
        discordUserId: "123456789012345678",
        token: "fake-private-link-code",
      }),
    );
    const rows = archive.list(trace).captures;
    expect(rows.map((row) => row.source)).toEqual([
      "fullparty_request",
      "fullparty_response",
    ]);
    expect(archive.detail(trace, rows[1]?.id ?? 0)?.json).toContain('"linked":true');
    expect(
      JSON.stringify(db.prepare("SELECT payload_json FROM trace_payloads").all()),
    ).not.toMatch(/fake-private-link-code|do-not-store-api|do-not-store-session/u);
  } finally {
    db.close();
  }
});

it("keeps oversized payloads bounded and expires captures independently of activity metadata", () => {
  let now = Date.now();
  const { db, archive } = openArchive(() => now);
  const trace = randomUUID();
  try {
    archive.capture(trace, "webhook", "Large event", { content: "x".repeat(2_100_000) });
    const first = archive.list(trace).captures[0];
    expect(first).toMatchObject({ truncated: true });
    expect(archive.detail(trace, first?.id ?? 0)?.json.length).toBeLessThan(35_000);
    now += 30 * 24 * 60 * 60_000 + 1;
    expect(archive.list(trace).captures).toEqual([]);
    expect(archive.detail(trace, first?.id ?? 0)).toBeNull();
    archive.prune();
    expect(db.prepare("SELECT COUNT(*) AS n FROM trace_payloads").get()?.n).toBe(0);
  } finally {
    db.close();
  }
});

it("reclaims the oldest captures if the archive exceeds its byte budget", () => {
  const { db, archive } = openArchive(Date.now, 140);
  const trace = randomUUID();
  try {
    for (let i = 1; i <= 3; i++)
      archive.capture(trace, "webhook", String(i), { value: "x".repeat(50) });
    expect(archive.list(trace).captures.map(({ label }) => label)).toEqual(["3"]);
  } finally {
    db.close();
  }
});

it("paginates trace capture metadata and serves only audited, authenticated, trace-specific details", async () => {
  const { db, archive } = openArchive();
  const trace = randomUUID();
  const other = randomUUID();
  for (let i = 0; i < 30; i++)
    archive.capture(trace, "webhook", "Roster", { roster_count: i });
  archive.capture(other, "webhook", "Other trace", { secret: "example" });
  const now = Date.now();
  const access = new AdminAccessStore(db);
  const invite = access.inviteStaff("fixture", "operator", now);
  access.activateStaff(invite.enrollment, "unused", now);
  const session = access.issueSession(invite.id, null, now);
  const queries = new ActivityQueries(db);
  const server = createAdminServer({
    access: new AdminAccessRoutes(
      new AdminAccessService({
        store: access,
        mfaKey: "fixture-local-mfa-key-123456789012",
        deliverCode: () => Promise.resolve(),
      }),
      "http://127.0.0.1:3001",
    ),
    telemetry: {
      createHealth: () => Promise.reject(new Error("not used")),
      refreshGuildRuntime: () => Promise.resolve(),
      getUserDmQueues: () => [],
    },
    operations: (request, response, url, principal) =>
      Promise.resolve(
        handleActivityRoutes(request, response, url, queries, archive, (id) => {
          access.audit(
            principal.account.id,
            "trace.payload_read",
            String(id),
            "success",
            now,
          );
        }),
      ),
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test address");
    const base = `http://127.0.0.1:${String(address.port)}/admin/api/activity/trace/${trace}/payloads`;
    const headers = { cookie: `fullparty-admin=${session}` };
    expect((await fetch(base)).status).toBe(401);
    expect((await fetch(`${base}/1`)).status).toBe(401);
    const listResponse = await fetch(base, { headers });
    expect(listResponse.headers.get("cache-control")).toBe("no-store");
    const list = ((await listResponse.json()) as { data: unknown }).data;
    expect(JSON.stringify(list)).not.toContain("roster_count");
    const first = activityPayloadListSchema.parse(list);
    expect(first.captures).toHaveLength(25);
    const second = await fetch(`${base}?after=${String(first.next)}`, { headers });
    expect(
      activityPayloadListSchema.parse(((await second.json()) as { data: unknown }).data)
        .captures,
    ).toHaveLength(5);
    const detail = await fetch(`${base}/1`, { headers });
    const saved = activityPayloadDetailSchema.parse(
      ((await detail.json()) as { data: unknown }).data,
    );
    expect(saved.json).toBe('{"roster_count":0}');
    expect((await fetch(`${base}/31`, { headers })).status).toBe(404);
    expect(access.getAudit(5)).toContainEqual(
      expect.objectContaining({ action: "trace.payload_read", outcome: "success" }),
    );
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    db.close();
  }
});
