import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { AdminAccessStore } from "@fullparty/admin";
import type { TemplateTestRequest } from "@fullparty/admin/contracts";
import { templateTestRequestSchema } from "@fullparty/admin/schemas";
import { ChannelType, MessageFlags, type Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { BotBridgeClient } from "../src/admin/botBridgeClient.js";
import { markTemplateTest, sendTemplateTest } from "../src/admin/templateTestDiscord.js";
import { TemplateTestService } from "../src/admin/templateTestService.js";
import { TemplateTestStore } from "../src/admin/templateTestStore.js";
import { migrateBotDatabase } from "../src/database/migrations.js";

const requester = "234567890123456789";
const channelId = "234567890123456790";
const messageId = "234567890123456791";
const build = () => ({ content: "Fixture content" });
const createRequest = (): TemplateTestRequest => ({
  requestId: randomUUID(),
  version: 1,
  fixture: "example",
  destination: { kind: "dm" },
  source: "draft",
  confirm: true,
});

function createOperator(db: DatabaseSync) {
  const accountStore = new AdminAccessStore(db);
  const now = Date.now();
  const staff = accountStore.inviteStaff("fixture", "editor", now);
  accountStore.activateStaff(staff.enrollment, "unused", now);
  const session = accountStore.issueSession(staff.id, null, now);
  const principal = accountStore.readSession(session, now);
  if (!principal) throw new Error("Missing session fixture");
  return { accountStore, principal, session, now };
}

describe("isolated template tests", () => {
  it("uses only the operator's verified identity, with idempotent and bounded delivery", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      migrateBotDatabase(db);
      const { accountStore, principal, session, now } = createOperator(db);
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ data: { status: "sent", messageId, detail: null } }),
          ),
        );
      const bridge = new BotBridgeClient(3002, "fixture-secret", fetcher);
      const service = new TemplateTestService(
        bridge,
        new TemplateTestStore(db),
        accountStore,
      );
      const first = createRequest();
      await expect(
        service.send(principal, "fixture", first, build),
      ).rejects.toMatchObject({
        code: "discord_identity_required",
      });
      expect(
        templateTestRequestSchema.safeParse({
          ...first,
          destination: { kind: "dm", discordId: requester },
        }).success,
      ).toBe(false);
      accountStore.setStaffDiscord(principal, requester, now);
      const verified = accountStore.readSession(session, now);
      if (!verified) throw new Error("Missing verified operator");
      const initial = await service.send(verified, "fixture", first, build);
      expect(await service.send(verified, "fixture", first, build)).toEqual(initial);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(fetcher.mock.calls[0]?.[1]?.body).toContain(
        `"destination":{"kind":"dm","id":"${requester}"}`,
      );
      await expect(
        service.send(verified, "fixture", { ...first, fixture: "minimal" }, build),
      ).rejects.toMatchObject({ code: "test_request_conflict" });
      fetcher.mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ data: { status: "sent", messageId, detail: null } }),
          ),
        ),
      );
      await service.send(verified, "fixture", createRequest(), build);
      await service.send(verified, "fixture", createRequest(), build);
      await expect(
        service.send(verified, "fixture", createRequest(), build),
      ).rejects.toMatchObject({ code: "test_rate_limited" });
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      db.close();
    }
  });

  it("does not replay a test whose bridge result was lost", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      migrateBotDatabase(db);
      const { accountStore, principal } = createOperator(db);
      const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("Timed out"));
      const bridge = new BotBridgeClient(3002, "fixture-secret", fetcher);
      const service = new TemplateTestService(
        bridge,
        new TemplateTestStore(db),
        accountStore,
      );
      const request: TemplateTestRequest = {
        ...createRequest(),
        destination: { kind: "channel", channelId },
      };
      expect(await service.send(principal, "fixture", request, build)).toMatchObject({
        status: "unknown",
      });
      expect(await service.send(principal, "fixture", request, build)).toMatchObject({
        status: "unknown",
      });
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      db.close();
    }
  });

  it("allows only configured guild channels with permission and sends explicitly as a non-pinging test", async () => {
    const has = vi.fn(() => true);
    const fetch = vi.fn(() =>
      Promise.resolve({
        id: channelId,
        type: ChannelType.GuildText,
        permissionsFor: () => ({ has }),
      }),
    );
    const post = vi.fn(() => Promise.resolve({ id: messageId }));
    const client = {
      channels: { fetch },
      user: {},
      rest: { post },
    } as unknown as Client;
    const nonce = "1".repeat(24);
    const raw = JSON.stringify({
      flags: MessageFlags.IsComponentsV2,
      components: [{ type: 10, content: "Example @everyone" }],
    });
    const destination = { kind: "channel" as const, id: channelId };
    await expect(
      sendTemplateTest(client, [], destination, nonce, raw),
    ).rejects.toMatchObject({ code: "test_channel_not_allowed" });
    expect(fetch).not.toHaveBeenCalled();
    has.mockReturnValueOnce(false);
    await expect(
      sendTemplateTest(client, [channelId], destination, nonce, raw),
    ).rejects.toMatchObject({ code: "test_channel_unavailable" });
    expect(post).not.toHaveBeenCalled();
    expect(
      await sendTemplateTest(client, [channelId], destination, nonce, raw),
    ).toMatchObject({ status: "sent", messageId });
    expect(post).toHaveBeenCalledExactlyOnceWith(`/channels/${channelId}/messages`, {
      body: {
        flags: MessageFlags.IsComponentsV2,
        allowed_mentions: { parse: [], replied_user: false },
        nonce,
        enforce_nonce: true,
        components: [
          { type: 10, content: "**TEST**" },
          { type: 10, content: "Example @everyone" },
        ],
      },
    });
    expect(() =>
      markTemplateTest(
        JSON.stringify({
          components: [
            {
              type: 1,
              components: [{ type: 2, style: 1, label: "Action", custom_id: "live" }],
            },
          ],
        }),
      ),
    ).toThrow(/interactive/iu);
  });
});
