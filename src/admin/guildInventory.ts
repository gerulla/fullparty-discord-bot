import { AdminHttpError } from "@fullparty/admin";
import type { GuildInventoryRefresh } from "@fullparty/admin/contracts";
import { adminDiscordIdSchema } from "@fullparty/admin/schemas";
import { Routes, type Client } from "discord.js";
import { z } from "zod";
import type { GuildInventoryEntry, GuildProfileStore } from "./guildProfileStore.js";

const pageSize = 200;
const maxPages = 25;
const retryIntervalMs = 20_000;
const guildPage = z
  .array(
    z.object({
      id: adminDiscordIdSchema,
      name: z.string(),
      icon: z
        .string()
        .regex(/^[a-z0-9_]+$/iu)
        .nullable(),
      permissions: z.string().regex(/^\d+$/u).optional(),
      approximate_member_count: z.number().int().nonnegative().optional(),
    }),
  )
  .max(pageSize);

export class GuildInventoryService {
  private active: Promise<GuildInventoryRefresh> | undefined;
  private previous: GuildInventoryRefresh | undefined;
  private nextAttemptAt = 0;
  private readonly stopped = new AbortController();

  public constructor(
    private readonly client: Pick<Client, "rest" | "guilds" | "isReady">,
    private readonly profiles: Pick<GuildProfileStore, "recordInventory">,
    private readonly onObserved: (ids: ReadonlySet<string>) => void,
    private readonly now = Date.now,
  ) {}

  public refresh(): Promise<GuildInventoryRefresh> {
    if (this.stopped.signal.aborted || !this.client.isReady())
      return Promise.reject(
        new AdminHttpError(503, "bot_not_ready", "The Discord bot is not ready."),
      );
    if (this.active) return this.active;
    if (this.now() < this.nextAttemptAt) {
      if (this.previous) return Promise.resolve(this.previous);
      return Promise.reject(
        new AdminHttpError(
          429,
          "guild_inventory_cooldown",
          "Wait a moment before retrying the Discord server refresh.",
        ),
      );
    }
    this.previous = undefined;
    this.active = this.load()
      .then((result) => (this.previous = result))
      .finally(() => {
        this.active = undefined;
        this.nextAttemptAt = this.now() + retryIntervalMs;
      });
    return this.active;
  }

  public async stop(): Promise<void> {
    this.stopped.abort();
    await this.active?.catch(() => undefined);
  }

  private async load(): Promise<GuildInventoryRefresh> {
    const startedAt = new Date(this.now()).toISOString();
    const discordGuilds = await this.fetchMemberships();
    if (this.stopped.signal.aborted || !this.client.isReady())
      throw new AdminHttpError(
        503,
        "bot_not_ready",
        "The Discord bot disconnected during the server refresh. The saved list was not changed.",
      );
    const observedAt = new Date(this.now()).toISOString();
    const entries: GuildInventoryEntry[] = discordGuilds.map((row) => {
      const current = this.client.guilds.cache.get(row.id);
      const gateway = current?.available ? current : undefined;
      return {
        id: row.id,
        name: row.name,
        description: gateway?.description ?? null,
        iconUrl: row.icon
          ? this.client.rest.cdn.icon(row.id, row.icon, { size: 128 })
          : null,
        channelCount: gateway?.channels.cache.size ?? null,
        roleCount: gateway?.roles.cache.size ?? null,
        memberCount: gateway?.memberCount ?? row.approximate_member_count ?? null,
        botPermissions:
          row.permissions ?? gateway?.members.me?.permissions.bitfield.toString() ?? null,
        unavailable: current?.available === false,
        observedAt,
      };
    });
    this.profiles.recordInventory(entries, startedAt);
    this.onObserved(new Set(entries.map(({ id }) => id)));
    return { total: entries.length, observedAt };
  }

  private async fetchMemberships(): Promise<z.infer<typeof guildPage>> {
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(8_000)]);
    const all: z.infer<typeof guildPage> = [];
    let after: string | undefined;
    try {
      for (let i = 0; i < maxPages; i++) {
        signal.throwIfAborted();
        const query = new URLSearchParams({
          limit: String(pageSize),
          with_counts: "true",
        });
        if (after) query.set("after", after);
        const page = guildPage.parse(
          await this.client.rest.get(Routes.userGuilds(), { query, signal }),
        );
        signal.throwIfAborted();
        const cursor = after ? BigInt(after) : 0n;
        const ids = new Set(page.map(({ id }) => BigInt(id)));
        if (ids.size !== page.length || [...ids].some((id) => id <= cursor)) break;
        all.push(...page);
        if (page.length < pageSize) return all;
        after = [...ids].reduce((max, id) => (id > max ? id : max), cursor).toString();
      }
    } catch {
      throw new AdminHttpError(
        424,
        "discord_inventory_unavailable",
        signal.aborted
          ? "Discord did not finish loading the server list in time. The saved list was not changed."
          : "Could not reload the server list from Discord. The saved list was not changed.",
      );
    }
    throw new AdminHttpError(
      424,
      "discord_inventory_incomplete",
      "Discord did not return a complete server list. The saved list was not changed.",
    );
  }
}
