import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import {
  AdminAccessRoutes,
  AdminAccessService,
  AdminAccessStore,
  createAdminServer,
} from "@fullparty/admin";
import type { OperationalHost } from "@fullparty/admin/contracts";
import { operationalConfigurationSchema } from "@fullparty/admin/schemas";
import { describe, expect, it, vi } from "vitest";
import { BotBridgeClient } from "../src/admin/botBridgeClient.js";
import { BotLifecycle } from "../src/admin/botLifecycle.js";
import { handleOperationalConfigurationRoutes } from "../src/admin/operationalConfigurationRoutes.js";
import { OperationalConfigurationStore } from "../src/admin/operationalConfigurationStore.js";
import {
  OperationalDiagnosticsService,
  probeFullParty,
} from "../src/admin/operationalDiagnostics.js";
import { OperationalRuntimeControl } from "../src/admin/operationalRuntime.js";
import { migrateBotDatabase } from "../src/database/migrations.js";
import type { Logger } from "../src/lib/logger.js";

const start = Date.parse("2026-10-10T12:00:00Z");
const host: OperationalHost = {
  defaults: {
    logLevel: "info",
    dmLimit: 2,
    dmWindowMs: 300_000,
    automationConcurrency: 2,
    memberCacheRefreshMs: 86_400_000,
  },
  memberCachePurgeAfterMs: 604_800_000,
  credentials: {
    discord: true,
    rootMfa: true,
    fullPartyApi: true,
    webhookSignature: true,
  },
};

function open() {
  const db = new DatabaseSync(":memory:");
  migrateBotDatabase(db);
  const store = new OperationalConfigurationStore(db);
  const warn = vi.fn<Logger["warn"]>();
  const logger: Logger = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() };
  return { db, store, logger, warn };
}

describe("dashboard operational configuration", () => {
  it("stages only conservative worker policies and requires an unchanged version", () => {
    const { db, store, logger, warn } = open();
    const control = new OperationalRuntimeControl(store, host, logger, () => start);
    control.start();
    try {
      for (const values of [
        { dmLimit: 3 },
        { dmWindowMs: 299_000 },
        { memberCacheRefreshMs: 43_200_000 },
        { automationConcurrency: 3 },
      ]) {
        expect(() =>
          store.preview({ expectedVersion: 0, change: { action: "save", values } }),
        ).toThrow(/host/u);
      }
      const request = {
        expectedVersion: 0,
        change: {
          action: "save" as const,
          values: { logLevel: "warn" as const, dmLimit: 1, dmWindowMs: 600_000 },
        },
      };
      expect(store.preview(request).comparison).toEqual([
        { key: "logLevel", previous: "info", next: "warn", mode: "live" },
        { key: "dmLimit", previous: 2, next: 1, mode: "restart" },
        { key: "dmWindowMs", previous: 300_000, next: 600_000, mode: "restart" },
      ]);
      const revision = store.apply(request, "staff", start);
      expect(() => store.apply(request, "other-staff", start)).toThrow(/changed/u);
      control.refresh();
      expect(store.readRuntime()?.active).toMatchObject({
        logLevel: "warn",
        dmLimit: 2,
        dmWindowMs: 300_000,
      });
      expect(new OperationalRuntimeControl(store, host, logger).startup).toMatchObject({
        logLevel: "warn",
        dmLimit: 1,
        dmWindowMs: 600_000,
      });
      const reset = store.apply(
        { expectedVersion: revision, change: { action: "reset" } },
        "staff",
        start,
      );
      expect(store.head().values).toEqual({});
      store.apply(
        { expectedVersion: reset, change: { action: "restore", revision } },
        "staff",
        start,
      );
      expect(store.head().values).toEqual(request.change.values);
      expect(store.history().map(({ action }) => action)).toEqual([
        "restore",
        "reset",
        "save",
      ]);
      const tightened = {
        ...host,
        defaults: { ...host.defaults, dmWindowMs: 1_200_000 },
      };
      expect(
        new OperationalRuntimeControl(store, tightened, logger).startup.dmWindowMs,
      ).toBe(1_200_000);
      expect(warn).toHaveBeenCalledWith(expect.any(String), {
        fields: ["dmWindowMs"],
      });
    } finally {
      control.stop();
      db.close();
    }
  });

  it("expires debug on time, even if a refresh or database read fails", () => {
    const { db, store, logger } = open();
    let now = start;
    const control = new OperationalRuntimeControl(store, host, logger, () => now);
    control.start();
    try {
      store.startDebug(5, now);
      expect(() => {
        store.startDebug(15, now);
      }).toThrow(/already enabled/u);
      control.refresh();
      expect(control.logLevel()).toBe("debug");
      expect(store.readRuntime()?.debugUntil).toBe(new Date(now + 300_000).toISOString());
      vi.spyOn(store, "debugUntil").mockImplementation(() => {
        throw new Error("locked");
      });
      now += 300_000;
      expect(control.logLevel()).toBe("info");
      control.refresh();
      expect(store.readRuntime()?.debugUntil).toBeNull();
    } finally {
      control.stop();
      db.close();
    }
  });

  it("checks Laravel's public health route without credentials or JSON parsing", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<h1>Application up</h1>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    const check = await probeFullParty(
      "https://user:secret@fixture.invalid/en?private=1",
      fetcher,
    );
    expect(check).toMatchObject({
      key: "fullparty",
      status: "ok",
    });
    expect(check.detail).toContain("does not verify API credentials");
    expect(fetcher).toHaveBeenCalledOnce();
    const input = fetcher.mock.calls[0]?.[0];
    expect(input instanceof URL ? input.href : input).toBe("https://fixture.invalid/up");
    const request = fetcher.mock.calls[0]?.[1];
    expect(request?.method).toBe("GET");
    expect(request?.redirect).toBe("manual");
    expect(new Headers(request?.headers).has("authorization")).toBe(false);
    expect(request?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([302, 404, 503])(
    "reports FullParty health HTTP %i without exposing response details",
    async (status) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
        new Response("private response detail", {
          status,
          headers: { location: "https://other.invalid/private" },
        }),
      );
      const check = await probeFullParty("https://fixture.invalid", fetcher);
      expect(check.status).toBe("failed");
      expect(check.detail).toContain(`HTTP ${String(status)}`);
      expect(check.detail).not.toContain("private");
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("does not expose raw website connection errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private message"));
    const check = await probeFullParty("https://fixture.invalid", fetcher);
    expect(check.status).toBe("failed");
    expect(check.detail).not.toContain("private");
  });

  it("protects configuration routes and allows staff to stage an audited offline change", async () => {
    const { db, store, logger } = open();
    const now = Date.now();
    const access = new AdminAccessStore(db);
    const invite = access.inviteStaff("fixture", "operator", now);
    access.activateStaff(invite.enrollment, "unused", now);
    const session = access.issueSession(invite.id, null, now);
    const control = new OperationalRuntimeControl(store, host, logger, () => now);
    control.start();
    control.stop();
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("Bot offline"));
    const bridge = new BotBridgeClient(3002, "fixture-secret", fetcher);
    const lifecycle = new BotLifecycle({
      database: db,
      audit: access,
      bridge,
      dashboard: {
        version: "fixture",
        revision: null,
        startedAt: new Date(now).toISOString(),
      },
    });
    const origin = "http://127.0.0.1:3001";
    const server = createAdminServer({
      access: new AdminAccessRoutes(
        new AdminAccessService({
          store: access,
          mfaKey: "fixture-local-mfa-key-123456789012",
          deliverCode: () => Promise.resolve(),
        }),
        origin,
      ),
      telemetry: {
        createHealth: () => lifecycle.getHealth(),
        getUserDmQueues: () => [],
        refreshGuildRuntime: () => Promise.resolve(),
      },
      operations: (request, response, url, principal) =>
        handleOperationalConfigurationRoutes(request, response, url, principal, {
          store,
          access,
          lifecycle,
          diagnostics: new OperationalDiagnosticsService(lifecycle, bridge),
          logs: {
            storage: () =>
              Promise.resolve({
                retentionDays: 30,
                archiveBytes: 44,
                archiveFiles: 1,
                volumeFreeBytes: 40_000,
              }),
          },
        }),
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing HTTP address");
      const url = `http://127.0.0.1:${String(address.port)}/admin/api/configuration`;
      const headers = {
        origin,
        cookie: `fullparty-admin=${session}`,
        "content-type": "application/json",
      };
      expect((await fetch(url)).status).toBe(401);
      const change = {
        expectedVersion: 0,
        change: { action: "save", values: { dmLimit: 1 } },
        confirm: true,
      };
      const post = (body: unknown, requestOrigin = origin) =>
        fetch(`${url}/apply`, {
          method: "POST",
          headers: { ...headers, origin: requestOrigin },
          body: JSON.stringify(body),
        });
      expect((await post(change, "https://malicious.invalid")).status).toBe(403);
      expect(
        (
          await post({
            ...change,
            change: { action: "save", values: { DISCORD_TOKEN: "bogus" } },
          })
        ).status,
      ).toBe(400);
      expect((await post({ ...change, confirm: false })).status).toBe(400);
      const response = await post(change);
      expect(response.status).toBe(200);
      const result = (await response.json()) as { data: unknown };
      expect(operationalConfigurationSchema.parse(result.data)).toMatchObject({
        botOnline: false,
        pending: ["dmLimit"],
        values: { dmLimit: 1 },
        runtime: { active: { dmLimit: 2 }, host: { credentials: host.credentials } },
        history: [{ author: "operator", action: "save" }],
      });
      expect((await post(change)).status).toBe(409);
      expect(
        (
          await fetch(`${url}/debug`, {
            method: "POST",
            headers,
            body: JSON.stringify({ action: "start", minutes: 5 }),
          })
        ).status,
      ).toBe(503);
      expect(
        fetcher.mock.calls.every(
          ([, options]) => options?.body === JSON.stringify({ action: "status" }),
        ),
      ).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        }),
      );
      db.close();
    }
  });
});
