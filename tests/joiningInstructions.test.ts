import { describe, expect, it } from "vitest";
import {
  formatPersonalJoiningInstructions,
  formatPublicJoiningInstructions,
} from "../src/discord/joiningInstructions.js";
import { dmDeliveryJobSchema } from "../src/dm/deliveryTypes.js";
import { buildGuildRunAutomationStartedMessage } from "../src/guildAutomation/presentation/common.js";
import { guildRunReminderDataSchema } from "../src/guildAutomation/runReminderTypes.js";
import { NotificationMessageService } from "../src/notifications/notificationMessageService.js";
import { notificationDeliveryDataSchema } from "../src/notifications/types.js";
import { messageComponents, messageText } from "./helpers/messages.js";

const startsAt = "2026-11-12T19:00:00Z";
const instructions = {
  discord_required: true,
  voice: "listen",
  gather_minutes: 15,
  invite_url: "https://discord.gg/example",
  channel: "Tower Voice 1",
  extra_steps: "Meet at the entrance.\nAsk the host for the <raid> role.",
};
const service = new NotificationMessageService({
  fullpartyWebBaseUrl: "https://fullparty.gg",
});

function reminder(type: string, joining: unknown, payload: Record<string, unknown> = {}) {
  return notificationDeliveryDataSchema.parse({
    type,
    category: "runs_and_reminders",
    discord_user: { id: "234567890123456785" },
    notification_delivery_id: 123,
    notification_event_id: 456,
    notification: {
      type,
      category: "runs_and_reminders",
      action_url: "/groups/example/activities/123",
      params: {},
      payload: {
        run_title: "Our weekly run",
        group_name: "Example group",
        starts_at: startsAt,
        discord_url: "https://discord.gg/group",
        ...(joining === undefined ? {} : { joining_instructions: joining }),
        ...payload,
      },
    },
  });
}

describe("joining instruction formatting", () => {
  it("renders only the public requirements in shared messages", () => {
    expect(formatPublicJoiningInstructions(instructions, startsAt)).toBe(
      "**Discord:** Required\n**Voice:** Listening required\n" +
        "**Gather:** 15 minutes before the run - <t:1794509100:F> (<t:1794509100:R>)",
    );
    expect(
      formatPublicJoiningInstructions(
        {
          invite_url: instructions.invite_url,
          channel: instructions.channel,
          extra_steps: instructions.extra_steps,
        },
        startsAt,
      ),
    ).toBeUndefined();
  });

  it.each([
    ["none", "Optional"],
    ["listen", "Listening required"],
    ["mic", "Microphone required"],
  ])("describes voice=%s without inventing requirements", (voice, label) => {
    expect(
      formatPublicJoiningInstructions({ discord_required: false, voice }, startsAt),
    ).toBe(`**Discord:** Optional\n**Voice:** ${label}`);
  });

  it("preserves zero gathering time and localizes the run start", () => {
    expect(formatPublicJoiningInstructions({ gather_minutes: 0 }, startsAt)).toBe(
      "**Gather:** At the run start - <t:1794510000:F> (<t:1794510000:R>)",
    );
  });

  it("calculates gathering time from the supplied timezone, not the bot's timezone", () => {
    expect(
      formatPublicJoiningInstructions({ gather_minutes: 1 }, "2026-11-12T21:00:00+02:00"),
    ).toBe("**Gather:** 1 minute before the run - <t:1794509940:F> (<t:1794509940:R>)");
  });

  it.each([undefined, "not-a-date"])(
    "keeps a relative instruction when the start is %s",
    (start) => {
      expect(formatPublicJoiningInstructions({ gather_minutes: 15 }, start)).toBe(
        "**Gather:** 15 minutes before the run",
      );
      expect(formatPublicJoiningInstructions({ gather_minutes: 0 }, start)).toBe(
        "**Gather:** At the run start",
      );
    },
  );

  it.each(
    [
      undefined,
      null,
      {},
      [],
      "instructions",
      { gather_minutes: null },
      {
        discord_required: "yes",
        voice: "unknown",
        gather_minutes: -1,
        channel: 123,
        extra_steps: [],
        invite_url: "bad-url",
      },
    ].map((value) => ({ value })),
  )("ignores missing or malformed optional data: $value", ({ value }) => {
    expect(formatPublicJoiningInstructions(value, startsAt)).toBeUndefined();
    expect(formatPersonalJoiningInstructions(value, startsAt)).toEqual({
      text: undefined,
      inviteUrl: undefined,
    });
  });

  it.each([-1, 0.5, "15", NaN, Infinity, Number.MAX_VALUE])(
    "omits invalid gathering minutes %s",
    (gather_minutes) => {
      expect(
        formatPublicJoiningInstructions({ voice: "listen", gather_minutes }, startsAt),
      ).toBe("**Voice:** Listening required");
    },
  );

  it("does not throw on gathering times outside the supported date range", () => {
    expect(
      formatPublicJoiningInstructions(
        { gather_minutes: Number.MAX_SAFE_INTEGER },
        startsAt,
      ),
    ).toBe(`**Gather:** ${String(Number.MAX_SAFE_INTEGER)} minutes before the run`);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "/relative",
    "https://user:pass@example.com",
    "https://discord.gg/" + "x".repeat(512),
  ])("omits an unsafe or unusable invite: %s", (invite_url) => {
    expect(
      formatPersonalJoiningInstructions({ ...instructions, invite_url }, startsAt)
        .inviteUrl,
    ).toBeUndefined();
  });

  it("treats channel names and multiline steps as plain text, not mentions or formatting", () => {
    const result = formatPersonalJoiningInstructions(
      {
        channel: "<#123456789012345678>",
        extra_steps:
          "**Meet here**\r\n@everyone @here <@123456789012345678> <@&123456789012345678>\n" +
          "## Heading\n> quote\n-# small\n- list\n1. list\n[link](https://example.com)\n```code```\n<raid>\u0000\u202e",
      },
      startsAt,
    ).text;
    expect(result).toContain("\\*\\*Meet here\\*\\*\n");
    expect(result).toContain("\\## Heading\n\\> quote\n\\-# small\n\\- list\n1\\. list");
    expect(result).toContain("\\[link](https://example.com)");
    expect(result).toContain("\\`\\`\\`code\\`\\`\\`");
    expect(result?.replaceAll("\u200b", "")).toContain("<raid>");
    expect(result).not.toMatch(/@everyone|@here|<@|<#/u);
    for (const control of ["\r", "\u0000", "\u202e"]) {
      expect(result).not.toContain(control);
    }
  });

  it("omits fields made entirely of invisible controls", () => {
    expect(
      formatPersonalJoiningInstructions(
        { channel: "\u0000", extra_steps: "\u202e" },
        startsAt,
      ).text,
    ).toBeUndefined();
  });
});

describe.each(["starting_soon", "starting_now"] as const)(
  "%s reminders",
  (reminderType) => {
    const type = `runs.${reminderType}`;

    it("adds all supplied personal instructions and a run-specific invite to the queued DM", () => {
      const message = service.createDmMessage(reminder(type, instructions));
      expect(messageText(message)).toContain("### Joining Instructions");
      expect(messageText(message)).toContain("**Discord:** Required");
      expect(messageText(message)).toContain("**Voice:** Listening required");
      expect(messageText(message)).toContain("<t:1794509100:F>");
      expect(messageText(message)).toContain("**Channel:** Tower Voice 1");
      expect(messageText(message).replaceAll("\u200b", "")).toContain(
        instructions.extra_steps,
      );
      expect(messageComponents(message)).toContainEqual({
        type: 2,
        style: 5,
        label: "Join Run Discord",
        url: instructions.invite_url,
      });
      expect(JSON.stringify(message)).not.toContain("https://discord.gg/group");
      expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
      expect(
        dmDeliveryJobSchema.parse({ discordUserId: "123", message, metadata: {} })
          .message,
      ).toEqual(message);
    });

    it("does not invent private details omitted for an unplaced recipient", () => {
      const message = service.createDmMessage(
        reminder(
          type,
          {
            discord_required: true,
            voice: "listen",
            gather_minutes: null,
          },
          { discord_url: null },
        ),
      );
      expect(messageText(message)).toContain("**Voice:** Listening required");
      expect(messageText(message)).not.toMatch(/Gather:|Channel:|Extra steps:/u);
      expect(
        messageComponents(message).filter((component) => component.type === 2),
      ).toEqual([
        {
          type: 2,
          style: 5,
          label: "View Run",
          url: "https://fullparty.gg/groups/example/activities/123",
        },
      ]);
    });

    it("does not add an empty section when the run has no instructions", () => {
      const message = service.createDmMessage(reminder(type, undefined));
      expect(messageText(message)).not.toContain("Joining Instructions");
      expect(messageComponents(message)).toContainEqual({
        type: 2,
        style: 5,
        label: "Discord Server",
        url: "https://discord.gg/group",
      });
    });

    it("shows only public requirements in the guild automation-start notice", () => {
      const data = guildRunReminderDataSchema.parse({
        type,
        reminder_type: reminderType,
        discord_guild_id: "123456789012345678",
        run_id: 123,
        run: { starts_at: startsAt, joining_instructions: instructions },
      });
      const message = buildGuildRunAutomationStartedMessage(data);
      expect(message.content).toContain("**Joining Requirements**");
      expect(message.content).toContain("**Discord:** Required");
      expect(message.content).toContain("**Voice:** Listening required");
      expect(message.content).toContain("<t:1794509100:F>");
      expect(message.content).toContain("**Starts:** <t:1794510000:F>");
      expect(JSON.stringify(message)).not.toMatch(
        /Tower Voice|entrance|<raid>|discord\.gg/u,
      );
      expect(message.allowedMentions).toEqual({ parse: [] });
    });

    it("bounds escaped private instructions without losing the public requirements", () => {
      const message = service.createDmMessage(
        reminder(
          type,
          {
            ...instructions,
            channel: "**X**".repeat(1000),
            extra_steps: "**Step**\n@everyone\n".repeat(500),
          },
          {
            run_title: "\\".repeat(800),
            group_name: "\\".repeat(800),
            party_leads: Array.from({ length: 20 }, () => ({
              character_name: "Lead".repeat(100),
            })),
            run_host: { character_name: "Run host" },
          },
        ),
      );
      expect(messageText(message)).toContain("**Discord:** Required");
      expect(messageText(message)).toContain("**Voice:** Listening required");
      expect(messageText(message)).toContain("<t:1794509100:F>");
      expect(messageText(message)).toContain("**Extra steps:**");
      expect(messageText(message)).not.toContain("@everyone");
      expect(messageText(message).length).toBeLessThanOrEqual(3600);
      expect(messageComponents(message).length).toBeLessThanOrEqual(40);
      expect(
        dmDeliveryJobSchema.safeParse({ discordUserId: "123", message, metadata: {} })
          .success,
      ).toBe(true);
    });
  },
);
