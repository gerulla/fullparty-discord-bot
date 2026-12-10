import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import {
  AdminAccessRoutes,
  AdminAccessService,
  AdminAccessStore,
  SqliteAdminStore,
  createAdminServer,
} from "@fullparty/admin";
import {
  guildDirectoryQuerySchema,
  guildResourceSnapshotSchema,
} from "@fullparty/admin/schemas";
import {
  ChannelType,
  Client,
  Collection,
  PermissionsBitField,
  Routes,
  type Guild,
  type GuildMember,
} from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { BotBridgeClient } from "../src/admin/botBridgeClient.js";
import { GuildInventoryService } from "../src/admin/guildInventory.js";
import { GuildProfileStore } from "../src/admin/guildProfileStore.js";
import {
  inspectGuildResources,
  refreshGuildResources,
  updateDashboardGuildSettings,
} from "../src/admin/guildResources.js";
import { handleGuildWorkspaceRoutes } from "../src/admin/guildWorkspaceRoutes.js";
import { GuildMemberDirectoryService } from "../src/admin/memberDirectory.js";
import { migrateBotDatabase } from "../src/database/migrations.js";
import { SqliteGuildSettingsStore } from "../src/guildSettings/store.js";

const alpha = "234567890123456789";
const beta = "234567890123456790";
const channelId = "234567890123456791";
const roleId = "234567890123456792";
const sampleQuery = { q: "", population: "all" as const, page: 1 };

function openWorkspace() {
  const db = new DatabaseSync(":memory:");
  migrateBotDatabase(db);
  return { db, telemetry: new SqliteAdminStore(db), profiles: new GuildProfileStore(db) };
}

describe("server workspace", () => {
  it("reports active, unavailable, departed and legacy unknown records independently of linkage", async () => {
    const { db, telemetry, profiles } = openWorkspace();
    try {
      const observedAt = new Date().toISOString();
      await telemetry.recordGuildRuntime({
        discordGuildId: alpha,
        name: "Aether Raiders",
        memberCount: 48,
      });
      await telemetry.recordGuildRuntime({
        discordGuildId: beta,
        name: "Cerberus",
        unavailable: true,
      });
      const first = {
        id: alpha,
        description: "Raid practice",
        iconUrl: null,
        channelCount: 6,
        roleCount: 5,
        observedAt,
      };
      profiles.recordBatch([first]);
      expect(profiles.get(beta)?.presence).toBe("unknown");
      profiles.recordBatch([
        { ...first, id: beta, description: null, channelCount: null, roleCount: null },
      ]);
      db.prepare(
        "INSERT INTO guild_settings (guild_id, group_slug, linked_at) VALUES (?, ?, ?)",
      ).run(alpha, "aether", observedAt);
      expect(profiles.get(beta)?.presence).toBe("unavailable");
      expect(profiles.counts()).toEqual({ total: 2, linked: 1, unavailable: 1 });
      const found = profiles.list(
        guildDirectoryQuerySchema.parse({ q: "aet", linked: "linked", page: 2 }),
      );
      expect(found.page).toBe(1);
      expect(found.guilds).toMatchObject([
        {
          id: alpha,
          description: "Raid practice",
          groupSlug: "aether",
          health: "degraded",
        },
      ]);
      profiles.recordBatch([{ ...first, id: beta }], true);
      expect(profiles.get(alpha)).toMatchObject({
        presence: "departed",
        health: "unknown",
        linkedAt: observedAt,
      });
      expect(profiles.counts()).toEqual({ total: 1, linked: 0, unavailable: 1 });
      expect(
        profiles
          .list(guildDirectoryQuerySchema.parse({ presence: "departed" }))
          .guilds.map(({ id }) => id),
      ).toEqual([alpha]);
    } finally {
      db.close();
    }
  });

  it("authenticates requests and opens one guild without calling the bot or loading members", async () => {
    const { db, telemetry, profiles } = openWorkspace();
    const audit = new AdminAccessStore(db);
    const now = Date.now();
    const invited = audit.inviteStaff("fixture", "operator", now);
    audit.activateStaff(invited.enrollment, "unused", now);
    const session = audit.issueSession(invited.id, null, now);
    const mock = vi.fn<typeof fetch>();
    const bridge = new BotBridgeClient(3002, "mock-secret", mock);
    await telemetry.recordGuildRuntime({ discordGuildId: alpha, name: "Aether" });
    await telemetry.recordGuildRuntime({ discordGuildId: beta, name: "Cerberus" });
    await telemetry.recordCommandUsage({
      discordGuildId: alpha,
      commandName: "guildruns",
      status: "succeeded",
    });
    await telemetry.recordCommandUsage({
      discordGuildId: beta,
      commandName: "ping",
      status: "succeeded",
    });
    const origin = "http://127.0.0.1:3001";
    const server = createAdminServer({
      access: new AdminAccessRoutes(
        new AdminAccessService({
          store: audit,
          mfaKey: "fixture-local-mfa-key-123456789012",
          deliverCode: () => Promise.resolve(),
        }),
        origin,
      ),
      telemetry: {
        createHealth: () => Promise.reject(new Error("not used")),
        refreshGuildRuntime: () => Promise.resolve(),
        getUserDmQueues: () => [],
      },
      operations: (request, response, url, principal) =>
        handleGuildWorkspaceRoutes(request, response, url, principal, {
          audit,
          profiles,
          telemetry,
          bridge,
        }),
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test address");
      const url = `http://127.0.0.1:${String(address.port)}/admin/api/guild-workspace/${alpha}`;
      expect((await fetch(url)).status).toBe(401);
      const headers = { origin, cookie: `fullparty-admin=${session}` };
      const response = await fetch(url, { headers });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: {
          profile: { id: alpha, presence: "unknown" },
          dashboard: { recent: { commandUsages: [{ commandName: "guildruns" }] } },
        },
      });
      expect(mock).not.toHaveBeenCalled();
      const observedAt = new Date().toISOString();
      mock.mockResolvedValueOnce(Response.json({ data: { total: 2, observedAt } }));
      const inventory = url.replace(`/${alpha}`, "/inventory-refresh");
      expect(
        (await fetch(inventory, { method: "POST", headers: { origin } })).status,
      ).toBe(401);
      expect(
        (
          await fetch(inventory, {
            method: "POST",
            headers: { ...headers, origin: "https://unrelated.example" },
          })
        ).status,
      ).toBe(403);
      const refreshed = await fetch(inventory, { method: "POST", headers });
      expect(refreshed.status).toBe(200);
      expect(await refreshed.json()).toEqual({ data: { total: 2, observedAt } });
      expect(mock.mock.calls[0]?.[1]?.body).toBe(
        JSON.stringify({ action: "guild-inventory-refresh" }),
      );
      expect(audit.getAudit(5)).toContainEqual(
        expect.objectContaining({
          action: "guild.inventory_refresh",
          outcome: "success",
        }),
      );
      expect(
        (
          await fetch(`${url}/members`, {
            method: "POST",
            headers: { ...headers, origin: "https://unrelated.example" },
          })
        ).status,
      ).toBe(403);
      expect(mock).toHaveBeenCalledOnce();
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

  it("rebuilds missing servers from a complete, paginated REST inventory without loading members", async () => {
    const { db, telemetry, profiles } = openWorkspace();
    const client = new Client({ intents: [] });
    vi.spyOn(client, "isReady").mockReturnValue(true);
    const observed = vi.fn<(ids: ReadonlySet<string>) => void>();
    const inventory = new GuildInventoryService(client, profiles, observed);
    const get = vi.spyOn(client.rest, "get");
    const rows = Array.from({ length: 201 }, (_, index) => {
      const id = (340000000000000000n + BigInt(index)).toString();
      return {
        id,
        name: `Fixture ${String(index)}`,
        icon: null,
        approximate_member_count: 63,
        permissions: "8",
      };
    });
    await telemetry.recordGuildRuntime({ discordGuildId: alpha, name: "Former member" });
    profiles.recordBatch([
      {
        id: alpha,
        channelCount: 6,
        roleCount: 5,
        description: "Historical",
        iconUrl: null,
        observedAt: new Date(Date.now() - 3_000).toISOString(),
      },
    ]);
    get.mockResolvedValueOnce(rows.slice(0, 200)).mockResolvedValueOnce(rows.slice(200));
    try {
      const pending = inventory.refresh();
      expect(inventory.refresh()).toBe(pending);
      expect(await pending).toMatchObject({ total: 201 });
      expect(await inventory.refresh()).toMatchObject({ total: 201 });
      expect(get).toHaveBeenCalledTimes(2);
      expect(
        get.mock.calls.map(([route, options]) => [route, options?.query?.toString()]),
      ).toEqual([
        [Routes.userGuilds(), "limit=200&with_counts=true"],
        [Routes.userGuilds(), `limit=200&with_counts=true&after=${rows[199]?.id ?? ""}`],
      ]);
      expect(profiles.counts().total).toBe(201);
      expect(profiles.get(rows[200]?.id ?? "")).toMatchObject({
        presence: "active",
        discordMemberCount: 63,
      });
      expect(profiles.get(alpha)?.presence).toBe("departed");
      expect(observed.mock.calls[0]?.[0].has(alpha)).toBe(false);
      profiles.recordBatch([
        {
          id: alpha,
          channelCount: 6,
          roleCount: 5,
          description: null,
          iconUrl: null,
          observedAt: new Date().toISOString(),
        },
      ]);
      expect(profiles.get(alpha)?.presence).toBe("departed");
    } finally {
      await inventory.stop();
      await client.destroy();
      db.close();
    }
  });

  it("does not replace the saved inventory on a partial Discord response", async () => {
    const { db, telemetry, profiles } = openWorkspace();
    const client = new Client({ intents: [] });
    vi.spyOn(client, "isReady").mockReturnValue(true);
    const observed = vi.fn<(ids: ReadonlySet<string>) => void>();
    const inventory = new GuildInventoryService(client, profiles, observed);
    const rows = Array.from({ length: 200 }, (_, index) => ({
      id: (340000000000000000n + BigInt(index)).toString(),
      icon: null,
      name: "Unconfirmed",
    }));
    vi.spyOn(client.rest, "get")
      .mockResolvedValueOnce(rows)
      .mockRejectedValueOnce(new Error("unavailable"));
    await telemetry.recordGuildRuntime({ discordGuildId: alpha, name: "Saved" });
    profiles.recordBatch([
      {
        id: alpha,
        channelCount: 1,
        roleCount: 1,
        description: null,
        iconUrl: null,
        observedAt: new Date().toISOString(),
      },
    ]);
    try {
      await expect(inventory.refresh()).rejects.toMatchObject({
        code: "discord_inventory_unavailable",
      });
      expect(profiles.get(alpha)?.presence).toBe("active");
      expect(profiles.counts().total).toBe(1);
      expect(observed).not.toHaveBeenCalled();
      await expect(inventory.refresh()).rejects.toMatchObject({
        code: "guild_inventory_cooldown",
      });
    } finally {
      await inventory.stop();
      await client.destroy();
      db.close();
    }
  });

  it("uses explicit member lookup, captures partial results, and filters without another Discord query", async () => {
    const list = vi.fn<Guild["members"]["list"]>();
    const guild = {
      id: alpha,
      available: true,
      memberCount: 4,
      members: { list },
    } as unknown as Guild;
    const client = {
      isReady: () => true,
      guilds: { cache: new Map([[alpha, guild]]) },
    } as unknown as Pick<Client, "isReady" | "guilds">;
    let now = Date.now();
    const service = new GuildMemberDirectoryService(client, () => now);
    const member = (id: string, name: string, bot: boolean) =>
      ({
        id,
        guild,
        displayName: name,
        user: { username: name.toLowerCase(), bot },
        roles: { cache: new Map() },
        displayAvatarURL: () => null,
      }) as unknown as GuildMember;
    list.mockResolvedValueOnce(
      new Collection([
        [beta, member(beta, "Nova", false)],
        [roleId, member(roleId, "Raid Bot", true)],
      ]),
    );
    try {
      expect(service.read(alpha, sampleQuery).state).toBe("idle");
      expect(list).not.toHaveBeenCalled();
      expect(service.request(alpha).state).toBe("loading");
      service.request(alpha);
      await vi.waitFor(() => {
        expect(service.read(alpha, sampleQuery).state).toBe("partial");
      });
      expect(
        service.read(alpha, { q: "nova", population: "people", page: 1 }),
      ).toMatchObject({
        expected: 4,
        indexed: 2,
        matched: 1,
        rows: [{ id: beta, displayName: "Nova" }],
      });
      expect(list).toHaveBeenCalledExactlyOnceWith({ limit: 1_000, cache: false });
      now += 60_001;
      list.mockRejectedValueOnce({ code: 50001 });
      service.request(alpha);
      await vi.waitFor(() => {
        expect(service.read(alpha, sampleQuery).state).toBe("failed");
      });
      expect(service.read(alpha, sampleQuery)).toMatchObject({ matched: 2 });
      now += 10 * 60_000 + 1;
      expect(service.read(alpha, sampleQuery)).toMatchObject({
        state: "idle",
        matched: 0,
      });
    } finally {
      service.stop();
    }
  });

  it("refreshes a ready member list on demand after the cooldown", async () => {
    const list = vi.fn<Guild["members"]["list"]>().mockResolvedValue(new Collection());
    const guild = {
      id: alpha,
      available: false,
      approximateMemberCount: 0,
      members: { list },
    } as unknown as Guild;
    const client = {
      isReady: () => true,
      guilds: { cache: new Map() },
    } as unknown as Pick<Client, "isReady" | "guilds">;
    let now = Date.now();
    const service = new GuildMemberDirectoryService(client, () => now);
    try {
      service.request(alpha, false, guild);
      await vi.waitFor(() => {
        expect(service.read(alpha, sampleQuery).state).toBe("ready");
      });
      expect(service.request(alpha, true).state).toBe("ready");
      now += 60_001;
      expect(service.request(alpha).state).toBe("ready");
      expect(list).toHaveBeenCalledOnce();
      expect(service.request(alpha, true).state).toBe("loading");
      await vi.waitFor(() => {
        expect(service.read(alpha, sampleQuery).state).toBe("ready");
      });
      expect(list).toHaveBeenCalledTimes(2);
      service.forgetAbsent(new Set());
      expect(() => service.read(alpha, sampleQuery)).toThrow(
        "The bot is no longer in this server.",
      );
    } finally {
      service.stop();
    }
  });

  it("preflights resources, applies validated updates and rejects stale previews", async () => {
    const store = new SqliteGuildSettingsStore(":memory:");
    const permissions = new PermissionsBitField(PermissionsBitField.All);
    const roles = new Collection([
      [
        roleId,
        {
          id: roleId,
          name: "Raid",
          position: 2,
          managed: false,
          editable: true,
          colors: { secondaryColor: null },
          hexColor: "#613abc",
        },
      ],
    ]);
    const channels = new Collection([
      [
        channelId,
        {
          id: channelId,
          name: "raid-log",
          type: ChannelType.GuildText,
          isTextBased: () => true,
          permissionsFor: () => permissions,
        },
      ],
    ]);
    const me = { permissions } as GuildMember;
    const fetchMe = vi.fn<Guild["members"]["fetchMe"]>().mockResolvedValue(me);
    const fetchChannels = vi.fn().mockResolvedValue(new Collection());
    const guild = {
      id: alpha,
      available: false,
      members: {
        me,
        fetchMe,
      },
      channels: { cache: channels, fetch: fetchChannels },
      roles: { cache: roles, fetch: vi.fn().mockResolvedValue(roles) },
    } as unknown as Guild;
    const context = { guildSettings: store };
    try {
      const baseline = guildResourceSnapshotSchema.parse(
        await inspectGuildResources(guild, context),
      );
      const command = {
        revision: baseline.revision,
        patch: {
          runAnnouncementChannelId: channelId,
          upcomingRaiderRoleId: roleId,
          scheduleMode: "timed_refresh" as const,
          scheduleRefreshIntervalDays: 3,
        },
        confirm: true as const,
      };
      const saved = await updateDashboardGuildSettings(guild, context, command);
      expect(saved.settings).toMatchObject(command.patch);
      const fresh = await refreshGuildResources(guild, context);
      expect(fresh.channels).toEqual([]);
      expect(fresh.roles.map(({ id }) => id)).toEqual([roleId]);
      expect(fetchMe).toHaveBeenCalledWith({ force: true });
      expect(fetchChannels).toHaveBeenCalledWith(undefined, { cache: false });
      expect(fresh.checks).toContainEqual({
        name: "Member-facing posts",
        status: "blocked",
        detail: "The configured channel no longer exists or is inaccessible.",
      });
      expect(saved.checks).toMatchObject(
        expect.arrayContaining([
          {
            name: "Run roles",
            status: "ready",
            detail:
              "Can create roles using Raid. Channel overwrites also require per-channel access.",
          },
        ]),
      );
      await expect(
        updateDashboardGuildSettings(guild, context, command),
      ).rejects.toMatchObject({ code: "guild_settings_conflict" });
      await expect(
        updateDashboardGuildSettings(guild, context, {
          revision: saved.revision,
          patch: { botLogChannelId: beta },
          confirm: true,
        }),
      ).rejects.toMatchObject({ code: "guild_channel_unusable" });
      await expect(
        store.updateIfUnchanged(alpha, { botLogChannelId: channelId }, baseline.revision),
      ).rejects.toThrow(/changed/u);
    } finally {
      store.close();
    }
  });
});
