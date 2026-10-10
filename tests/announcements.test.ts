import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChannelType,
  Collection,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type REST,
} from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnnouncementService,
  getTargetsRevision,
} from "../src/admin/announcements/service.js";
import { SqliteAnnouncementStore } from "../src/admin/announcements/store.js";
import type { BotContext } from "../src/bot/context.js";

const ownerId = "202589875034128384";
const guildId = "123456789012345678";
const channelId = "234567890123456789";
const messageId = "345678901234567890";
const dmChannelId = "456789012345678901";
const payload = { content: "FullParty update" };
const services: AnnouncementService[] = [];
const stores: SqliteAnnouncementStore[] = [];
const directories: string[] = [];

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected test fixture value.");
  return value;
}

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.stop()));
  stores.splice(0).forEach((store) => {
    store.close();
  });
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function fixture(
  options: {
    databasePath?: string;
    store?: SqliteAnnouncementStore;
    guilds?: Guild[];
  } = {},
) {
  const guilds = options.guilds ?? [createGuild()];
  const channels = new Map(
    guilds.map((guild) => [guild.id, guild.channels.cache.first()?.id]),
  );
  const getSettings = vi.fn((id: string) =>
    Promise.resolve({
      guildId: id,
      botLogChannelId: channels.get(id),
      syncDiscordNamesToFf14: false,
    }),
  );
  const context = {
    guildSettings: { get: getSettings },
    payloadCommandAllowedUserId: ownerId,
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as BotContext;
  const ready = vi.fn(() => true);
  const client = {
    guilds: { cache: new Collection(guilds.map((guild) => [guild.id, guild])) },
    isReady: ready,
  } as unknown as Client;
  const rest = {
    post: vi
      .fn<REST["post"]>()
      .mockImplementation((route) =>
        Promise.resolve(
          route === "/users/@me/channels" ? { id: dmChannelId } : { id: messageId },
        ),
      ),
  };
  const store =
    options.store ?? new SqliteAnnouncementStore(options.databasePath ?? ":memory:");
  if (!options.store) stores.push(store);
  const service = new AnnouncementService({ client, context, store, rest });
  services.push(service);
  return { service, store, client, context, rest, getSettings, channels, ready, guilds };
}

function createGuild(id = guildId, logChannelId = channelId): Guild {
  const guild = {
    id,
    name: `Server ${id}`,
    available: true,
    members: { me: { id: ownerId } },
  } as unknown as Guild;
  const channel = {
    id: logChannelId,
    guild,
    type: ChannelType.GuildText,
    permissionsFor: vi.fn(() => ({ has: vi.fn(() => true) })),
  } as unknown as GuildBasedChannel;
  Object.assign(guild, {
    channels: {
      cache: new Collection([[logChannelId, channel]]),
      fetch: vi.fn(() => Promise.resolve(channel)),
    },
  });
  return guild;
}

async function createBatch(
  test: ReturnType<typeof fixture>,
  requestId = randomUUID(),
  message = payload,
) {
  return test.service.createBroadcast(
    message,
    requestId,
    getTargetsRevision(await test.service.inspectTargets()),
  );
}

async function drain(test: ReturnType<typeof fixture>): Promise<void> {
  test.service.start();
  await test.service.tick();
}

describe("announcement destinations", () => {
  it("lists every current guild, skips missing logs, and does not fetch Discord during inspection", async () => {
    const second = createGuild("223456789012345678", "334567890123456789");
    const test = fixture({ guilds: [createGuild(), second] });
    test.channels.delete(second.id);
    const targets = await test.service.inspectTargets();
    expect(targets).toEqual([
      expect.objectContaining({ guildId, channelId, status: "ready", detail: null }),
      expect.objectContaining({
        guildId: second.id,
        channelId: null,
        status: "skipped",
        detail: "No Bot Log Channel is configured.",
      }),
    ]);
    for (const guild of test.guilds)
      expect(vi.spyOn(guild.channels, "fetch")).not.toHaveBeenCalled();
    expect(test.rest.post).not.toHaveBeenCalled();
  });

  it.each([
    ChannelType.DM,
    ChannelType.GuildVoice,
    ChannelType.PublicThread,
    ChannelType.GuildForum,
  ])("rejects a configured channel of type %s", async (type) => {
    const test = fixture();
    Object.assign(required(required(test.guilds[0]).channels.cache.get(channelId)), {
      type,
    });
    expect(await test.service.inspectTargets()).toEqual([
      expect.objectContaining({ status: "skipped" }),
    ]);
  });

  it("requires view/send/embed permissions and accepts server announcement channels", async () => {
    const test = fixture();
    const channel = required(required(test.guilds[0]).channels.cache.get(channelId));
    const has = vi.fn(() => false);
    Object.assign(channel, {
      type: ChannelType.GuildAnnouncement,
      permissionsFor: vi.fn(() => ({ has })),
    });
    expect((await test.service.inspectTargets())[0]?.status).toBe("skipped");
    expect(has).toHaveBeenCalledWith([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ]);
    has.mockReturnValue(true);
    expect((await test.service.inspectTargets())[0]?.status).toBe("ready");
  });

  it("rejects stale confirmation if a destination changes", async () => {
    const test = fixture();
    const revision = getTargetsRevision(await test.service.inspectTargets());
    test.channels.set(guildId, "534567890123456789");
    await expect(
      test.service.createBroadcast(payload, randomUUID(), revision),
    ).rejects.toMatchObject({ statusCode: 409, code: "announcement_targets_changed" });
    expect(test.store.list()).toEqual([]);
  });

  it("refuses an empty broadcast and fails closed while Discord is not ready", async () => {
    const test = fixture();
    test.channels.clear();
    await expect(createBatch(test)).rejects.toMatchObject({
      code: "announcement_no_targets",
    });
    test.ready.mockReturnValue(false);
    await expect(test.service.inspectTargets()).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(test.rest.post).not.toHaveBeenCalled();
  });

  it("hashes destinations independently of ordering and display names", async () => {
    const test = fixture({
      guilds: [createGuild(), createGuild("223456789012345678", "334567890123456789")],
    });
    const targets = await test.service.inspectTargets();
    expect(getTargetsRevision(targets)).toBe(
      getTargetsRevision(
        [...targets].reverse().map((target) => ({ ...target, guildName: "Renamed" })),
      ),
    );
    expect(getTargetsRevision(targets)).not.toBe(
      getTargetsRevision(targets.map((target) => ({ ...target, status: "skipped" }))),
    );
  });
});

describe("announcement queue", () => {
  it("acknowledges before Discord delivery and only sends to configured server channels", async () => {
    const second = createGuild("223456789012345678", "334567890123456789");
    const test = fixture({ guilds: [createGuild(), second] });
    test.channels.delete(second.id);
    const batch = await createBatch(test);
    expect(batch.status).toBe("queued");
    expect(test.rest.post).not.toHaveBeenCalled();
    await drain(test);
    expect(test.service.getBatch(batch.id)).toMatchObject({
      status: "completed",
      deliveries: [
        { guildId, status: "sent", messageId },
        { guildId: second.id, status: "skipped", messageId: null },
      ],
    });
    expect(test.rest.post).toHaveBeenCalledTimes(1);
    expect(test.rest.post).toHaveBeenCalledWith(
      `/channels/${channelId}/messages`,
      expect.objectContaining({
        body: {
          content: payload.content,
          allowed_mentions: { parse: [], replied_user: false },
          nonce: expect.any(String) as unknown,
          enforce_nonce: true,
        },
      }),
    );
    expect(vi.spyOn(required(test.guilds[0]).channels, "fetch").mock.calls).toEqual([
      [channelId, { force: true }],
    ]);
  });

  it("reuses an accepted request even after settings change and rejects different content with the same ID", async () => {
    const test = fixture();
    const requestId = randomUUID();
    const first = await createBatch(test, requestId);
    test.channels.clear();
    expect(await test.service.createBroadcast(payload, requestId, "stale")).toEqual(
      first,
    );
    await expect(
      test.service.createBroadcast({ content: "Different" }, requestId, "stale"),
    ).rejects.toMatchObject({ code: "announcement_request_conflict" });
    expect(test.store.list()).toHaveLength(1);
  });

  it("keeps delivery serial even when multiple ticks and broadcasts arrive", async () => {
    const test = fixture({
      guilds: [createGuild(), createGuild("223456789012345678", "334567890123456789")],
    });
    let release!: (value: unknown) => void;
    const firstSend = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    test.rest.post.mockImplementationOnce(() => firstSend);
    const first = await createBatch(test);
    test.service.start();
    await vi.waitFor(() => {
      expect(test.rest.post).toHaveBeenCalledTimes(1);
    });
    const second = await createBatch(test);
    const running = test.service.tick();
    expect(test.rest.post).toHaveBeenCalledTimes(1);
    release({ id: messageId });
    await running;
    expect(test.rest.post).toHaveBeenCalledTimes(4);
    expect(test.service.getBatch(first.id)?.status).toBe("completed");
    expect(test.service.getBatch(second.id)?.status).toBe("completed");
  });

  it.each(["channel changed", "bot left", "wrong guild", "permission removed"])(
    "rechecks before sending: %s",
    async (reason) => {
      const test = fixture();
      const batch = await createBatch(test);
      const guild = required(test.guilds[0]);
      if (reason === "channel changed") test.channels.set(guildId, "534567890123456789");
      if (reason === "bot left") test.client.guilds.cache.clear();
      if (reason === "wrong guild")
        Object.assign(required(guild.channels.cache.get(channelId)), {
          guild: { id: "different" },
        });
      if (reason === "permission removed")
        Object.assign(required(guild.channels.cache.get(channelId)), {
          permissionsFor: () => ({ has: () => false }),
        });
      await drain(test);
      expect(test.service.getBatch(batch.id)?.deliveries[0]?.status).toBe("skipped");
      expect(test.rest.post).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ status: 403, code: 50013 }, "failed"],
    [{ status: 400, code: 50035 }, "failed"],
    [{ status: 500 }, "unknown"],
    [new Error("network timeout"), "unknown"],
  ])(
    "records rejected or uncertain sends without automatic replay",
    async (error, status) => {
      const test = fixture();
      const batch = await createBatch(test);
      test.rest.post.mockRejectedValue(error);
      await drain(test);
      await test.service.tick();
      expect(test.service.getBatch(batch.id)?.deliveries[0]?.status).toBe(status);
      expect(test.rest.post).toHaveBeenCalledTimes(1);
      expect(
        JSON.stringify(vi.spyOn(test.context.logger, "warn").mock.calls),
      ).not.toContain("FullParty update");
    },
  );

  it("treats a missing Discord message ID as unknown", async () => {
    const test = fixture();
    const batch = await createBatch(test);
    test.rest.post.mockResolvedValue({});
    await drain(test);
    expect(test.service.getBatch(batch.id)?.deliveries[0]?.status).toBe("unknown");
  });

  it("does not replay after Discord accepted the message but persisting success failed", async () => {
    const test = fixture();
    const batch = await createBatch(test);
    const original = test.store.finish.bind(test.store);
    vi.spyOn(test.store, "finish").mockImplementation((job, status, error, id) => {
      if (status === "sent") throw new Error("disk full");
      original(job, status, error, id);
    });
    await drain(test);
    await test.service.tick();
    expect(test.rest.post).toHaveBeenCalledTimes(1);
    expect(test.service.getBatch(batch.id)?.deliveries[0]?.status).toBe("unknown");
  });

  it("stops delivery and rejects new broadcasts if no delivery result can be persisted", async () => {
    const test = fixture();
    const requestId = randomUUID();
    const batch = await createBatch(test, requestId);
    vi.spyOn(test.store, "finish").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    await drain(test);
    expect(test.rest.post).toHaveBeenCalledTimes(1);
    expect(test.service.getBatch(batch.id)?.deliveries[0]?.status).toBe("sending");
    await expect(createBatch(test)).rejects.toMatchObject({
      statusCode: 503,
      code: "announcement_queue_unavailable",
    });
    expect((await test.service.createBroadcast(payload, requestId, "stale")).id).toBe(
      batch.id,
    );
    await test.service.tick();
    expect(test.rest.post).toHaveBeenCalledTimes(1);
  });

  it("waits for the in-flight send on shutdown and leaves later jobs queued", async () => {
    const test = fixture({
      guilds: [createGuild(), createGuild("223456789012345678", "334567890123456789")],
    });
    let release!: (value: unknown) => void;
    test.rest.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const batch = await createBatch(test);
    test.service.start();
    await vi.waitFor(() => {
      expect(test.rest.post).toHaveBeenCalledTimes(1);
    });
    const stop = test.service.stop();
    release({ id: messageId });
    await stop;
    expect(
      test.service.getBatch(batch.id)?.deliveries.map((delivery) => delivery.status),
    ).toEqual(["sent", "queued"]);
    expect(test.rest.post).toHaveBeenCalledTimes(1);
  });
});

describe("owner announcement previews", () => {
  it("DMs only the configured owner, disables mentions, and reuses completed requests", async () => {
    const test = fixture();
    await drain(test);
    const requestId = randomUUID();
    const content = { ...payload, allowed_mentions: { parse: ["everyone", "users"] } };
    const result = await test.service.preview(content, requestId);
    expect(result).toEqual({ discordUserId: ownerId, messageId });
    expect(test.rest.post).toHaveBeenNthCalledWith(
      1,
      "/users/@me/channels",
      expect.objectContaining({ body: { recipient_id: ownerId } }),
    );
    expect(test.rest.post).toHaveBeenNthCalledWith(
      2,
      `/channels/${dmChannelId}/messages`,
      expect.objectContaining({
        body: expect.objectContaining({
          allowed_mentions: { parse: [], replied_user: false },
          enforce_nonce: true,
        }) as unknown,
      }),
    );
    expect(await test.service.preview(content, requestId)).toEqual(result);
    expect(test.rest.post).toHaveBeenCalledTimes(2);
    expect(() => test.service.preview(payload, requestId)).toThrow("different preview");
  });

  it("cannot preview without a valid configured owner or a ready bot", () => {
    const test = fixture();
    test.context.payloadCommandAllowedUserId = undefined;
    expect(() => test.service.preview(payload, randomUUID())).toThrow(
      "PAYLOAD_COMMAND_ALLOWED_USER_ID",
    );
    test.context.payloadCommandAllowedUserId = ownerId;
    expect(() => test.service.preview(payload, randomUUID())).toThrow(
      "connect to Discord",
    );
    expect(test.rest.post).not.toHaveBeenCalled();
  });

  it("prevents parallel previews and distinguishes retries of an in-flight request", async () => {
    const test = fixture();
    await drain(test);
    let release!: (value: unknown) => void;
    test.rest.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const requestId = randomUUID();
    const preview = test.service.preview(payload, requestId);
    expect(() => test.service.preview(payload, requestId)).toThrow("still sending");
    expect(() => test.service.preview(payload, randomUUID())).toThrow("Another preview");
    release({ id: dmChannelId });
    await preview;
  });

  it.each([
    [new Error("timeout"), "unknown"],
    [{ status: 403 }, "failed"],
  ])(
    "does not resend an uncertain or failed preview with the same request",
    async (error, status) => {
      const test = fixture();
      await drain(test);
      test.rest.post
        .mockResolvedValueOnce({ id: dmChannelId })
        .mockRejectedValueOnce(error);
      const requestId = randomUUID();
      await expect(test.service.preview(payload, requestId)).rejects.toMatchObject({
        code: `announcement_preview_${status}`,
      });
      expect(() => test.service.preview(payload, requestId)).toThrow();
      expect(test.store.getPreview(requestId)?.status).toBe(status);
      expect(test.rest.post).toHaveBeenCalledTimes(2);
    },
  );

  it("a failed channel-open request never sends a message and is a definite preview failure", async () => {
    const test = fixture();
    await drain(test);
    test.rest.post.mockRejectedValueOnce(new Error("timeout"));
    await expect(test.service.preview(payload, randomUUID())).rejects.toMatchObject({
      code: "announcement_preview_failed",
    });
    expect(test.rest.post).toHaveBeenCalledTimes(1);
  });
});

describe("durable announcement recovery", () => {
  it("survives restart, resumes only queued deliveries, and retains completed idempotency records", async () => {
    const directory = await mkdtemp(join(tmpdir(), "fp-announcements-"));
    directories.push(directory);
    const databasePath = join(directory, "bot.sqlite");
    const test = fixture({
      databasePath,
      guilds: [createGuild(), createGuild("223456789012345678", "334567890123456789")],
    });
    const requestId = randomUUID();
    const batch = await createBatch(test, requestId);
    const interrupted = required(test.store.next());
    const nonce = interrupted.nonce;
    expect(test.store.begin(interrupted)).toBe(true);
    const previewId = randomUUID();
    test.store.beginPreview(previewId, ownerId, payload);
    test.store.close();
    stores.splice(stores.indexOf(test.store), 1);
    const resumed = fixture({ databasePath, guilds: test.guilds });
    await drain(resumed);
    expect(
      resumed.service.getBatch(batch.id)?.deliveries.map((delivery) => delivery.status),
    ).toEqual(["unknown", "sent"]);
    expect(resumed.store.getPreview(previewId)?.status).toBe("unknown");
    expect(() => resumed.service.preview(payload, previewId)).toThrow(
      "could not be confirmed",
    );
    expect(resumed.rest.post).toHaveBeenCalledTimes(1);
    expect(resumed.rest.post.mock.calls[0]?.[0]).not.toBe(
      `/channels/${channelId}/messages`,
    );
    expect(resumed.rest.post.mock.calls[0]?.[1]?.body).not.toMatchObject({ nonce });
    expect((await resumed.service.createBroadcast(payload, requestId, "old")).id).toBe(
      batch.id,
    );
  });

  it("keeps a queued job's persisted nonce across restart", async () => {
    const directory = await mkdtemp(join(tmpdir(), "fp-announcement-nonce-"));
    directories.push(directory);
    const databasePath = join(directory, "bot.sqlite");
    const first = fixture({ databasePath });
    await createBatch(first);
    const nonce = required(first.store.next()).nonce;
    first.store.close();
    stores.splice(stores.indexOf(first.store), 1);
    const second = fixture({ databasePath });
    await drain(second);
    expect(second.rest.post.mock.calls[0]?.[1]?.body).toMatchObject({
      nonce,
      enforce_nonce: true,
    });
  });

  it("limits history to the most recent twenty batches", async () => {
    const test = fixture();
    for (let index = 0; index < 22; index++) await createBatch(test);
    expect(test.service.listBatches()).toHaveLength(20);
  });
});
