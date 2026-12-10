import {
  AdminAnnouncementError,
  handleAdminApiRequest,
  SqliteAdminStore,
  type AdminAnnouncements,
} from "@fullparty/admin";
import { announcementOverviewResponseSchema } from "@fullparty/admin/schemas";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderAnnouncement } from "../src/admin/announcementRender.js";
import { parseAnnouncementMessage } from "../src/admin/announcementMessage.js";
import { createAnnouncementsAdapter } from "../src/admin/integration.js";
import type { BotContext } from "../src/bot/context.js";
import { openSqliteDatabase } from "../src/database/sqlite.js";
import { HttpError } from "../src/http/httpError.js";

describe("announcement admin API", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of cleanup.splice(0)) await close();
  });
  const batch = {
    id: "batch-1",
    createdAt: "2026-10-10T12:00:00.000Z",
    status: "queued" as const,
    deliveries: [],
  };
  const overview = {
    previewRecipientId: "owner",
    targetsRevision: "revision",
    targets: [],
    batches: [batch],
  };
  const body = {
    messageJson: '{"content":"Hello"}',
    requestId: randomUUID(),
    targetsRevision: "revision",
  };

  async function setup(enabled = true) {
    const store = new SqliteAdminStore(openSqliteDatabase(":memory:"));
    const announcements = {
      overview: vi.fn(() => Promise.resolve(overview)),
      getBatch: vi.fn((id: string) => (id === batch.id ? batch : undefined)),
      render: vi.fn(renderAnnouncement),
      preview: vi.fn<AdminAnnouncements["preview"]>(() =>
        Promise.resolve({ messageId: "preview-message", discordUserId: "owner" }),
      ),
      broadcast: vi.fn<AdminAnnouncements["broadcast"]>(() => Promise.resolve(batch)),
    };
    const server = createServer((request, response) => {
      void handleAdminApiRequest(
        request,
        response,
        new URL(request.url ?? "/", "http://localhost"),
        {
          store,
          adminApiToken: "test-admin-token",
          announcements: enabled ? announcements : undefined,
          refreshGuildRuntime: () => Promise.resolve(),
          createHealth: () =>
            Promise.resolve({
              ok: true,
              status: "healthy",
              checks: {},
              timestamp: "now",
              uptime_seconds: 0,
            }),
          getUserDmQueues: () => [],
        },
      ).catch(() => {
        response.writeHead(500);
        response.end();
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing HTTP port.");
    cleanup.push(async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      store.close();
    });
    const base = `http://127.0.0.1:${String(address.port)}/admin/api/announcements`;
    const headers = {
      authorization: "Bearer test-admin-token",
      "content-type": "application/json",
    };
    return { base, headers, announcements };
  }

  it("authenticates before reading JSON or attempting delivery", async () => {
    const { base, announcements } = await setup();
    const response = await fetch(`${base}/broadcast`, {
      method: "POST",
      body: "not JSON",
    });
    expect(response.status).toBe(401);
    expect(announcements.broadcast).not.toHaveBeenCalled();
    expect(announcements.preview).not.toHaveBeenCalled();
  });

  it("returns contract-valid targets/history and individual batches without caching", async () => {
    const { base, headers } = await setup();
    const response = await fetch(base, { headers });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(announcementOverviewResponseSchema.parse(await response.json()).data).toEqual(
      overview,
    );
    expect(await (await fetch(`${base}/${batch.id}`, { headers })).json()).toEqual({
      data: batch,
    });
    expect((await fetch(`${base}/missing`, { headers })).status).toBe(404);
  });

  it("renders static browser previews without touching the send queue", async () => {
    const { base, headers, announcements } = await setup();
    const input = {
      mode: "visual",
      definition: {
        version: 1,
        mode: "components",
        blocks: [
          { type: "text", text: "## Scheduled maintenance\n@everyone" },
          {
            type: "links",
            links: [{ label: "Status", url: "https://example.test/status" }],
          },
        ],
      },
    };
    const reply = (auth: Record<string, string>) =>
      fetch(`${base}/render`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify(input),
      });
    expect((await reply({ "content-type": "application/json" })).status).toBe(401);
    expect((await reply({ ...headers, "sec-fetch-site": "cross-site" })).status).toBe(
      403,
    );
    expect(announcements.render).not.toHaveBeenCalled();
    const response = await reply(headers);
    expect(response.status).toBe(200);
    const { data } = (await response.json()) as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      flags: 32768,
      allowed_mentions: { parse: [], replied_user: false },
      components: [
        { type: 10, content: "## Scheduled maintenance\n@everyone" },
        { type: 1, components: [{ type: 2, style: 5, label: "Status" }] },
      ],
    });
    expect(parseAnnouncementMessage(JSON.stringify(data))).toEqual(data);
    expect(announcements.preview).not.toHaveBeenCalled();
    expect(announcements.broadcast).not.toHaveBeenCalled();
  });

  it("validates classic drafts and rejects dynamic fields and routing controls", () => {
    expect(
      renderAnnouncement({
        mode: "visual",
        definition: {
          version: 1,
          mode: "classic",
          content: "Release notes",
          links: [],
          embed: {
            title: "v1.2",
            description: "Details",
            footer: "FullParty",
            thumbnail: "",
            image: "",
            url: "",
            fields: [],
          },
        },
      }),
    ).toMatchObject({
      content: "Release notes",
      embeds: [{ title: "v1.2", footer: { text: "FullParty" } }],
    });
    expect(() =>
      renderAnnouncement({
        mode: "visual",
        definition: {
          version: 1,
          mode: "classic",
          links: [],
          content: "{{ recipient.name }}",
        },
      }),
    ).toThrow(/unknown|unavailable/iu);
    expect(() =>
      renderAnnouncement({
        mode: "visual",
        definition: {
          version: 1,
          mode: "components",
          blocks: [{ type: "controls", links: [] }],
        },
      }),
    ).toThrow(/not bot controls/iu);
    expect(
      renderAnnouncement({
        mode: "source",
        messageJson:
          '```json\n{"content":"Update","guildId":"other","allowed_mentions":{"parse":["everyone"]}}\n```',
      }),
    ).toMatchObject({ content: "Update", allowed_mentions: { parse: [] } });
  });

  it("passes reviewed revision and request ID and returns a queued broadcast", async () => {
    const { base, headers, announcements } = await setup();
    const response = await fetch(`${base}/broadcast`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ data: batch });
    expect(announcements.broadcast).toHaveBeenCalledExactlyOnceWith(
      body.messageJson,
      body.requestId,
      body.targetsRevision,
    );
    expect(announcements.preview).not.toHaveBeenCalled();
  });

  it("does not let a preview request choose another recipient", async () => {
    const { base, headers, announcements } = await setup();
    const response = await fetch(`${base}/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, discordUserId: "other-user" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { messageId: "preview-message", discordUserId: "owner" },
    });
    expect(announcements.preview).toHaveBeenCalledExactlyOnceWith(
      body.messageJson,
      body.requestId,
    );
  });

  it.each([
    { label: "invalid JSON", body: "{", type: "application/json", status: 400 },
    { label: "missing fields", body: "{}", type: "application/json", status: 400 },
    {
      label: "invalid request ID",
      body: JSON.stringify({ ...body, requestId: "same" }),
      type: "application/json",
      status: 400,
    },
    {
      label: "missing revision",
      body: JSON.stringify({ messageJson: body.messageJson, requestId: body.requestId }),
      type: "application/json",
      status: 400,
    },
    {
      label: "wrong content type",
      body: JSON.stringify(body),
      type: "text/plain",
      status: 415,
    },
    {
      label: "oversized message",
      body: JSON.stringify({ ...body, messageJson: "x".repeat(65 * 1024) }),
      type: "application/json",
      status: 400,
    },
    {
      label: "oversized request",
      body: "x".repeat(97 * 1024),
      type: "application/json",
      status: 413,
    },
  ])("rejects $label without invoking the sender", async (test) => {
    const { base, headers, announcements } = await setup();
    const response = await fetch(`${base}/broadcast`, {
      method: "POST",
      headers: { ...headers, "content-type": test.type },
      body: test.body,
    });
    expect(response.status).toBe(test.status);
    expect(announcements.broadcast).not.toHaveBeenCalled();
  });

  it("limits chunked bodies as well as Content-Length", async () => {
    const { base, headers, announcements } = await setup();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(
        `${base}/broadcast`,
        { method: "POST", headers },
        (response) => {
          response.resume();
          response.on("end", () => {
            resolve(response.statusCode);
          });
        },
      );
      request.on("error", reject);
      request.write("x".repeat(100 * 1024));
      request.end();
    });
    expect(status).toBe(413);
    expect(announcements.broadcast).not.toHaveBeenCalled();
  });

  it("rejects cross-site browser posts even with a token", async () => {
    const { base, headers, announcements } = await setup();
    const response = await fetch(`${base}/broadcast`, {
      method: "POST",
      headers: { ...headers, "sec-fetch-site": "cross-site" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(403);
    expect(announcements.broadcast).not.toHaveBeenCalled();
  });

  it("surfaces safe service errors and handles disabled delivery", async () => {
    const { base, headers, announcements } = await setup();
    announcements.broadcast.mockRejectedValue(
      new AdminAnnouncementError(
        409,
        "targets_changed",
        "Review the updated destinations.",
      ),
    );
    const response = await fetch(`${base}/broadcast`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "targets_changed",
      message: "Review the updated destinations.",
    });
    const disabled = await setup(false);
    expect((await fetch(disabled.base, { headers })).status).toBe(503);
  });

  it("validates and sanitizes messages before either delivery path", async () => {
    const service = {
      preview: vi.fn(() =>
        Promise.resolve({ messageId: "message", discordUserId: "owner" }),
      ),
      createBroadcast: vi.fn(() => Promise.resolve(batch)),
    };
    const adapter = createAnnouncementsAdapter({
      announcements: service,
    } as unknown as BotContext);
    if (!adapter) throw new Error("Missing announcement adapter.");
    const json = JSON.stringify({
      content: "@everyone",
      channel_id: "unapproved-channel",
      allowed_mentions: { parse: ["everyone"] },
    });
    await adapter.preview(json, body.requestId);
    expect(service.preview).toHaveBeenCalledWith(
      {
        content: "@everyone",
        flags: 0,
        allowed_mentions: { parse: [], replied_user: false },
      },
      body.requestId,
    );
    await expect(
      adapter.broadcast('{"files":["secret.txt"]}', body.requestId, body.targetsRevision),
    ).rejects.toBeInstanceOf(AdminAnnouncementError);
    expect(service.createBroadcast).not.toHaveBeenCalled();
  });

  it("maps bot service errors into safe admin API errors", async () => {
    const service = {
      createBroadcast: vi.fn(() =>
        Promise.reject(
          new HttpError(409, "announcement_targets_changed", "Review destinations."),
        ),
      ),
    };
    const adapter = createAnnouncementsAdapter({
      announcements: service,
    } as unknown as BotContext);
    if (!adapter) throw new Error("Missing announcement adapter.");
    await expect(
      adapter.broadcast(body.messageJson, body.requestId, body.targetsRevision),
    ).rejects.toMatchObject({
      status: 409,
      code: "announcement_targets_changed",
      message: "Review destinations.",
    });
  });
});
