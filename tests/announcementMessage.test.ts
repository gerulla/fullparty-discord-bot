import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { parseAnnouncementMessage } from "../src/admin/announcementMessage.js";
import { HttpError } from "../src/http/httpError.js";

const text = (content: string) => ({ type: 10, content });
const row = () => ({
  type: 1,
  components: [
    { type: 2, style: 5, label: "Visit FullParty", url: "https://fullparty.gg" },
  ],
});
const parse = (value: unknown) => parseAnnouncementMessage(JSON.stringify(value));

describe("announcement message validation", () => {
  it("accepts the complete update draft shipped in the admin panel", () => {
    const source = readFileSync(
      new URL("../admin/ui/src/templates/bot-update.json", import.meta.url),
      "utf8",
    );
    const result = parseAnnouncementMessage(source);
    expect(result.flags).toBe(32768);
    expect(result.components).toHaveLength(2);
    expect(result.allowed_mentions).toEqual({ parse: [], replied_user: false });
    expect(JSON.stringify(result)).toContain("A fresh look for FullParty");
  });

  it("accepts the two-container announcement with Unicode and infers V2", () => {
    const components = [
      {
        type: 17,
        accent_color: 9912567,
        components: [
          text("## A fresh look for FullParty\nWe’ve updated your run reminders."),
          { type: 14, divider: true, spacing: 2 },
        ],
      },
      {
        type: 17,
        accent_color: 9912567,
        components: [
          text("## For server organisers\nBot Settings · Role Templates · Nickname Sync"),
          row(),
        ],
      },
    ];
    expect(parse({ components })).toEqual({
      components,
      flags: 32768,
      allowed_mentions: { parse: [], replied_user: false },
    });
  });

  it("accepts fenced workshop exports and omits blank media descriptions", () => {
    const message = {
      components: [
        {
          type: 12,
          items: [{ media: { url: "https://fullparty.gg/banner.png" }, description: "" }],
        },
        {
          type: 9,
          components: [text("A new run")],
          accessory: {
            type: 11,
            media: { url: "https://fullparty.gg/avatar.png" },
            description: " ",
          },
        },
      ],
    };
    const result = parseAnnouncementMessage(
      "```json\n" + JSON.stringify({ name: "Update", message }) + "\n```",
    );
    expect(JSON.stringify(result)).not.toContain("description");
    expect(result.flags).toBe(32768);
  });

  it("allows classic embeds and links while dropping destinations, TTS, nonces and unsafe flags", () => {
    const result = parse({
      content: "@everyone <@123> News!",
      embeds: [{ title: "Update", color: 0, author: { name: "FullParty" } }],
      components: [row()],
      flags: 64 | 4096,
      tts: true,
      channel_id: "wrong-channel",
      webhook_url: "https://example.com/hook",
      nonce: "attacker",
      enforce_nonce: false,
      allowedMentions: { parse: ["everyone"] },
      allowed_mentions: {
        parse: ["users", "roles", "everyone"],
        users: ["123"],
        replied_user: true,
      },
    });
    expect(result).toEqual({
      content: "@everyone <@123> News!",
      embeds: [{ title: "Update", color: 0, author: { name: "FullParty" } }],
      components: [row()],
      flags: 0,
      allowed_mentions: { parse: [], replied_user: false },
    });
  });

  it.each([
    ["files", ["C:/private/secrets.txt"]],
    ["attachments", [{ url: "https://example.com/file" }]],
  ])("rejects %s before it can upload or download anything", (key, value) => {
    expect(() => parse({ content: "Update", [key]: value })).toThrow(
      "cannot upload attachments",
    );
  });

  it.each([
    "attachment://secret.png",
    "file:///C:/secret.png",
    "data:image/png;base64,aA==",
    "https://user:secret@example.com/a.png",
    "javascript:alert(1)",
  ])("rejects unsafe media URLs: %s", (url) => {
    expect(() =>
      parse({ components: [{ type: 12, items: [{ media: { url } }] }] }),
    ).toThrow(HttpError);
    expect(() => parse({ embeds: [{ image: { url } }] })).toThrow(HttpError);
    expect(() =>
      parse({
        components: [
          { type: 1, components: [{ type: 2, style: 5, label: "Open", url }] },
        ],
      }),
    ).toThrow(HttpError);
  });

  it("rejects interactive controls even when disguised as link buttons", () => {
    for (const type of [2, 3]) {
      expect(() =>
        parse({
          components: [
            {
              type: 1,
              components: [
                {
                  type,
                  style: 5,
                  label: "Danger",
                  url: "https://fullparty.gg",
                  custom_id: "setup:save",
                },
              ],
            },
          ],
        }),
      ).toThrow("must be links");
    }
  });

  it("rejects unsupported and incorrectly nested components", () => {
    for (const components of [
      [{ type: 17, components: [{ type: 17, components: [text("Nested")] }] }],
      [{ type: 1, components: [text("Wrong child")] }],
      [
        {
          type: 9,
          components: [row()],
          accessory: { type: 11, media: { url: "https://fullparty.gg/a.png" } },
        },
      ],
      [{ type: 13, file: { url: "https://fullparty.gg/file" } }],
      [{ type: 3, options: [], custom_id: "select" }],
    ]) {
      expect(() => parse({ components })).toThrow(HttpError);
    }
  });

  it("enforces aggregate component count and text limits", () => {
    expect(() =>
      parse({
        components: [
          { type: 17, components: Array.from({ length: 40 }, () => text("x")) },
        ],
      }),
    ).toThrow("40 components");
    expect(() =>
      parse({ components: [text("x".repeat(2000)), text("y".repeat(2001))] }),
    ).toThrow("4,000");
    expect(() =>
      parse({ components: [text("x".repeat(2000)), text("y".repeat(2000))] }),
    ).not.toThrow();
    expect(() => parse({ components: Array.from({ length: 6 }, row) })).toThrow(
      "5 button rows",
    );
  });

  it("enforces embed sizes and aggregate limits", () => {
    for (const embeds of [
      [{ title: "x".repeat(257) }],
      [{ fields: Array.from({ length: 26 }, () => ({ name: "A", value: "B" })) }],
      [{ description: "x".repeat(3001) }, { description: "y".repeat(3000) }],
      [{ color: -1 }],
      [{ timestamp: "not a date" }],
    ])
      expect(() => parse({ embeds })).toThrow(HttpError);
  });

  it("validates link button labels and emoji identifiers", () => {
    for (const button of [{ label: "x".repeat(81) }, {}, { emoji: { id: "bad" } }])
      expect(() =>
        parse({
          components: [
            {
              type: 1,
              components: [{ type: 2, style: 5, url: "https://fullparty.gg", ...button }],
            },
          ],
        }),
      ).toThrow(HttpError);
  });

  it("enforces Discord's 512-character link button URL limit", () => {
    const url = "https://fullparty.gg/".padEnd(513, "a");
    expect(() =>
      parse({
        components: [
          {
            type: 1,
            components: [{ type: 2, style: 5, label: "Open", url }],
          },
        ],
      }),
    ).toThrow("512 characters");
  });

  it.each([
    { content: "   " },
    { embeds: [{}] },
    { embeds: [{ color: 9912567 }] },
    { embeds: [{ fields: [{ name: "", value: "Update" }] }] },
    { embeds: [{ fields: [{ name: "News", value: " " }] }] },
  ])("rejects empty rendered messages and embed fields", (message) => {
    expect(() => parse(message)).toThrow(HttpError);
  });

  it.each([
    "{}",
    "[]",
    "{",
    JSON.stringify({ content: "x".repeat(2001) }),
    JSON.stringify({ poll: { question: { text: "Poll?" } } }),
    JSON.stringify({ components: [text("V2")], content: "V1" }),
  ])("returns readable HTTP 400 failures for invalid input", (input) => {
    try {
      parseAnnouncementMessage(input);
      expect.fail("Expected invalid announcement");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ statusCode: 400, code: "invalid_announcement" });
    }
  });

  it("rejects oversized JSON before parsing it", () => {
    expect(() => parseAnnouncementMessage(" ".repeat(100_001))).toThrow("100 KB");
  });
});
