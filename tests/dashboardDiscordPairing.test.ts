import { DatabaseSync } from "node:sqlite";
import { AdminAccessStore } from "@fullparty/admin";
import { ChannelType, type Message } from "discord.js";
import { expect, it, vi } from "vitest";
import {
  DiscordPairing,
  handleDashboardPairingMessage,
} from "../src/admin/discordPairing.js";
import { migrateBotDatabase } from "../src/database/migrations.js";

const discordId = "234567890123456789";

it("pairs once, requires the issuing session and records the verified Discord identity", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateBotDatabase(db);
    const accounts = new AdminAccessStore(db);
    const now = Date.now();
    const staff = accounts.inviteStaff("fixture", "editor", now);
    accounts.activateStaff(staff.enrollment, "unused", now);
    const session = accounts.issueSession(staff.id, null, now);
    const principal = accounts.readSession(session, now);
    if (!principal) throw new Error("Missing session fixture");
    const pairing = new DiscordPairing(db);
    const request = pairing.begin(staff.id, principal.sessionDigest, now);
    if (!request) throw new Error("Missing pairing fixture");
    expect(pairing.begin(staff.id, principal.sessionDigest, now)).toBeUndefined();
    const code = pairing.claim(request.code, discordId, now);
    if (!code) throw new Error("Expected pairing confirmation");
    expect(pairing.claim(request.code, discordId, now)).toBeUndefined();
    expect(pairing.confirm(staff.id, "different-session", code, now)).toBeUndefined();
    expect(
      pairing.confirm("different-account", principal.sessionDigest, code, now),
    ).toBeUndefined();
    expect(pairing.confirm(staff.id, principal.sessionDigest, code, now)).toBe(discordId);
    expect(pairing.confirm(staff.id, principal.sessionDigest, code, now)).toBeUndefined();

    expect(accounts.setStaffDiscord(principal, discordId, now)).toBe("updated");
    expect(accounts.readSession(session, now)?.account.discordId).toBe(discordId);
    const other = accounts.inviteStaff("fixture", "another-editor", now);
    accounts.activateStaff(other.enrollment, "unused", now);
    const otherPrincipal = accounts.readSession(
      accounts.issueSession(other.id, null, now),
      now,
    );
    if (!otherPrincipal) throw new Error("Missing second operator");
    expect(accounts.setStaffDiscord(otherPrincipal, discordId, now)).toBe(
      "already_linked",
    );
    accounts.revokeSession(session);
    expect(accounts.setStaffDiscord(principal, null, now)).toBe("inactive");
    accounts.resetStaff("fixture", staff.id, now);
    expect(
      accounts.listAccounts().find((account) => account.id === staff.id)?.discordId,
    ).toBeNull();
  } finally {
    db.close();
  }
});

it("only responds to an unused, valid challenge in the Discord user's own DM", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateBotDatabase(db);
    const pairing = new DiscordPairing(db);
    const now = Date.now();
    const challenge = pairing.begin("staff", "session", now);
    const expired = pairing.begin("other", "expired-session", now - 11 * 60_000);
    if (!challenge || !expired) throw new Error("Missing challenge fixture");
    const send = vi
      .fn<
        (options: { content: string; allowedMentions: { parse: [] } }) => Promise<void>
      >()
      .mockResolvedValue(undefined);
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const message = (type: ChannelType, code: string, bot = false) =>
      ({
        author: { id: discordId, bot },
        channel: { type, send },
        content: `!dashboard link ${code}`,
      }) as unknown as Message;
    expect(
      await handleDashboardPairingMessage(
        message(ChannelType.GuildText, challenge.code),
        pairing,
        logger,
      ),
    ).toBe(false);
    expect(
      await handleDashboardPairingMessage(
        message(ChannelType.DM, challenge.code, true),
        pairing,
        logger,
      ),
    ).toBe(false);
    await handleDashboardPairingMessage(
      message(ChannelType.DM, expired.code),
      pairing,
      logger,
    );
    expect(send).not.toHaveBeenCalled();
    await handleDashboardPairingMessage(
      message(ChannelType.DM, challenge.code),
      pairing,
      logger,
    );
    await handleDashboardPairingMessage(
      message(ChannelType.DM, challenge.code),
      pairing,
      logger,
    );
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].content).toContain(
      "Confirm your FullParty dashboard Discord connection",
    );
    expect(send.mock.calls[0]?.[0].allowedMentions).toEqual({ parse: [] });
  } finally {
    db.close();
  }
});
