import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { logQuerySchema, RuntimeLogArchive } from "../src/admin/logArchive.js";

const now = Date.UTC(2026, 11, 10, 15);
const stamp = "2026-12-10T12:00:00.000Z";
const date = "2026-12-10";
const row = (message: string, level = "info", timestamp = stamp) =>
  JSON.stringify({ message, level, timestamp }) + "\n";

describe("dashboard log archive", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { force: true, recursive: true });
  });

  async function fixture() {
    const dir = await mkdtemp(join(tmpdir(), "fullparty-dashboard-console-"));
    dirs.push(dir);
    const file = (day: string) => join(dir, `fullparty-discord-bot-console-${day}.jsonl`);
    const archive = new RuntimeLogArchive(dir, 30, () => now);
    return {
      dir,
      file,
      read: (query: Record<string, unknown> = {}) =>
        archive.read(logQuerySchema.parse(query)),
    };
  }

  it("follows appended lines and paginates history across dates without duplication", async () => {
    const { file, read } = await fixture();
    await writeFile(
      file("2026-12-09"),
      row("yesterday", "info", "2026-12-09T12:00:00.000Z"),
    );
    await writeFile(file(date), row("older") + row("newest"));
    const first = await read({ limit: 1 });
    expect(first.entries.map((entry) => entry.message)).toEqual(["newest"]);
    const second = await read({ before: first.older, limit: 2 });
    expect(second.entries.map((entry) => entry.message)).toEqual(["older", "yesterday"]);
    expect(second.older).toBeNull();
    await appendFile(file(date), row("appended"));
    const recent = await read({ after: first.head });
    expect(recent.entries.map((entry) => entry.message)).toEqual(["appended"]);
    expect(recent.head).not.toBe(first.head);
    expect((await read({ after: recent.head })).entries).toEqual([]);
  });

  it("shows filtered structured details without retaining raw or secret log fields", async () => {
    const { file, read } = await fixture();
    const event = JSON.stringify({
      level: "warn",
      message:
        "Failed to send to https://discord.gg/example-private-code; authorization=private-value",
      meta: {
        discordGuildId: "234567890123456789",
        eventType: "discord.guild.run_reminder",
        requestBody: "do not show this",
      },
    });
    await writeFile(
      file(date),
      row(event, "log") + row("Body contained a verification code"),
    );
    const result = await read({
      level: "warn",
      q: "run_reminder",
      guild: "234567890123456789",
    });
    expect(result.entries).toMatchObject([
      {
        level: "warn",
        message: "Failed to send to [Discord invite omitted]; authorization=[Redacted]",
        context: {
          discordGuildId: "234567890123456789",
          eventType: "discord.guild.run_reminder",
        },
      },
    ]);
    expect(JSON.stringify(await read())).not.toMatch(
      /do not show|private-code|private-value|verification code/u,
    );
  });

  it("ignores incomplete writes without advancing past them, and excludes expired files", async () => {
    const { file, read } = await fixture();
    await writeFile(file("2026-11-01"), row("expired"));
    await writeFile(file(date), row("complete") + row("partial").slice(0, -1));
    const first = await read();
    expect(first.entries.map((entry) => entry.message)).toEqual(["complete"]);
    await appendFile(file(date), "\n");
    const latest = await read({ after: first.head });
    expect(latest.entries.map((entry) => entry.message)).toEqual(["partial"]);
    expect(await read({ through: "2026-12-09" })).toMatchObject({ entries: [] });
  });

  it("reports a gap when more entries arrive than the live page can carry", async () => {
    const { file, read } = await fixture();
    await writeFile(file(date), row("anchor"));
    const first = await read();
    await appendFile(file(date), row("first new") + row("second new"));
    const delta = await read({ after: first.head, limit: 1 });
    expect(delta.missed).toBe(true);
    expect(delta.entries.map((entry) => entry.message)).toEqual(["second new"]);
    expect(logQuerySchema.safeParse({ before: "../outside" }).success).toBe(false);
  });
});
