import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { AdminAccessStore } from "@fullparty/admin";
import type { Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z, type ZodType } from "zod";
import { BotBridgeClient, BotBridgeUnavailable } from "../src/admin/botBridgeClient.js";
import {
  botBridgeStatusSchema,
  type BotBridgeStatus,
} from "../src/admin/botBridgeContracts.js";
import { createBotBridgeServer } from "../src/admin/botBridgeServer.js";
import { BotLifecycle } from "../src/admin/botLifecycle.js";
import {
  BotDeploymentInProgress,
  type BotSupervisor,
} from "../src/admin/botSupervisor.js";
import type { BotContext } from "../src/bot/context.js";

describe("dashboard bot lifecycle", () => {
  const disposers: (() => void | Promise<void>)[] = [];

  afterEach(async () => {
    for (const dispose of disposers.splice(0).reverse()) await dispose();
  });

  function fixture() {
    const database = new DatabaseSync(":memory:");
    disposers.push(() => {
      database.close();
    });
    const audit = new AdminAccessStore(database);
    let time = Date.UTC(2026, 11, 10, 4);
    let raw: BotBridgeStatus | undefined = status(time - 20_000);
    const restart = vi.fn<BotSupervisor["restart"]>().mockResolvedValue();
    const supervisorState = vi.fn<BotSupervisor["state"]>().mockResolvedValue("stopped");
    const lifecycle = new BotLifecycle({
      database,
      audit,
      bridge: {
        call: <T>(_request: unknown, schema: ZodType<T>) =>
          raw
            ? Promise.resolve(schema.parse(raw))
            : Promise.reject(new BotBridgeUnavailable(true)),
      },
      dashboard: {
        version: "2.0.0",
        revision: "fixture",
        startedAt: new Date(time).toISOString(),
      },
      supervisor: { restart, state: supervisorState },
      now: () => time,
    });
    return {
      audit,
      lifecycle,
      restart,
      supervisorState,
      advance: (ms: number, next: "offline" | "ready" | "connecting") => {
        time += ms;
        raw = next === "offline" ? undefined : status(time);
        if (raw && next === "connecting") raw.ready = false;
      },
    };
  }

  it("tracks a bot reboot without restarting dashboard state or repeating an existing request", async () => {
    const { lifecycle, audit, restart, advance } = fixture();
    const before = await lifecycle.getSystem();
    expect(before.bot.state).toBe("online");
    const id = randomUUID();
    expect(await lifecycle.restart("owner", id)).toMatchObject({
      bot: { state: "starting" },
      restart: { id, state: "pending" },
    });
    await lifecycle.restart("owner", id);
    expect(restart).toHaveBeenCalledOnce();
    await expect(lifecycle.restart("owner", randomUUID())).rejects.toMatchObject({
      status: 409,
    });
    advance(2_000, "offline");
    expect((await lifecycle.getSystem()).bot.state).toBe("starting");
    advance(2_000, "connecting");
    expect((await lifecycle.getSystem()).bot.state).toBe("starting");
    advance(2_000, "ready");
    const after = await lifecycle.getSystem();
    expect(after).toMatchObject({
      bot: { state: "online" },
      restart: { id, state: "completed" },
      dashboard: before.dashboard,
    });
    expect(after.bot.instanceId).not.toBe(before.bot.instanceId);
    expect(audit.getAudit(10).map((entry) => entry.outcome)).toEqual([
      "completed",
      "requested",
    ]);
  });

  it("surfaces supervisor failures without losing the dashboard", async () => {
    const { lifecycle, restart, supervisorState, advance } = fixture();
    restart.mockRejectedValueOnce(new Error("Supervisor rejected the operation"));
    expect(await lifecycle.restart("owner", randomUUID())).toMatchObject({
      restart: { state: "failed", reason: "The supervisor did not accept the restart." },
    });
    advance(40_000, "offline");
    expect((await lifecycle.getSystem()).bot.state).toBe("offline");
    await lifecycle.restart("owner", randomUUID());
    advance(91_000, "offline");
    supervisorState.mockResolvedValue("failed");
    expect(await lifecycle.getSystem()).toMatchObject({
      dashboard: { version: "2.0.0" },
      restart: { state: "failed", reason: "The new bot process did not become ready." },
      bot: { state: "offline" },
    });
  });

  it("explains a deploy lock conflict without restarting or marking the bot offline", async () => {
    const { lifecycle, restart, audit } = fixture();
    restart.mockRejectedValueOnce(new BotDeploymentInProgress());
    expect(await lifecycle.restart("owner", randomUUID())).toMatchObject({
      bot: { state: "online" },
      restart: {
        state: "failed",
        reason: "A release is being deployed. Try again after deployment finishes.",
      },
    });
    expect(audit.getAudit(10).map(({ outcome }) => outcome)).toEqual([
      "failed",
      "requested",
    ]);
  });

  it("uses a private authenticated bridge and does not send root codes to alternative recipients", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const fetchUser = vi.fn(() => Promise.resolve({ send }));
    const secret = "loopback-secret-not-for-production";
    const rootDiscordId = "234567890123456789";
    const server = createBotBridgeServer({
      secret,
      rootDiscordId,
      version: "1.0.0",
      workersReady: () => true,
      client: { isReady: () => true, users: { fetch: fetchUser } } as unknown as Client,
      context: {} as BotContext,
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    disposers.push(
      () =>
        new Promise<void>((resolve, reject) =>
          server.close((error) => {
            if (error) reject(error);
            else resolve();
          }),
        ),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test server address");
    const bridge = new BotBridgeClient(address.port, secret);
    await expect(
      new BotBridgeClient(address.port, "wrong").call(
        { action: "status" },
        botBridgeStatusSchema,
      ),
    ).rejects.toBeInstanceOf(BotBridgeUnavailable);
    await expect(
      bridge.call({ action: "status" }, botBridgeStatusSchema),
    ).resolves.toMatchObject({ ready: true, version: "1.0.0" });
    const codeSchema = z.object({ delivered: z.literal(true) });
    await expect(
      bridge.call(
        { action: "root-code", discordId: "234567890123456780", code: "12345678" },
        codeSchema,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(fetchUser).not.toHaveBeenCalled();
    await expect(
      bridge.call(
        { action: "root-code", discordId: rootDiscordId, code: "12345678" },
        codeSchema,
      ),
    ).resolves.toEqual({ delivered: true });
    expect(fetchUser).toHaveBeenCalledExactlyOnceWith(rootDiscordId);
    expect(send).toHaveBeenCalledOnce();
  });
});

function status(time: number): BotBridgeStatus {
  return {
    instanceId: randomUUID(),
    version: "1.0.0",
    ready: true,
    startedAt: new Date(time).toISOString(),
    health: {
      checks: {},
      ok: true,
      status: "healthy",
      timestamp: new Date(time).toISOString(),
      uptime_seconds: 0,
    },
    dmQueues: [],
  };
}
