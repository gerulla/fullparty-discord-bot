import { AdminHttpError } from "@fullparty/admin";
import type {
  GuildMemberDirectory,
  GuildMemberDirectoryQuery,
} from "@fullparty/admin/contracts";
import type { Client, Guild, GuildMember } from "discord.js";
import { getDiscordApiErrorCode } from "../lib/errors.js";

type Member = GuildMemberDirectory["rows"][number];
type Job = {
  guild: Guild;
  state: GuildMemberDirectory["state"];
  expected: number | null;
  indexed: number;
  expiresAt: number;
  retryAt: number;
  capturedAt?: number;
  detail?: string;
  rows: (Member & { search: string })[];
};
const pageSize = 25;
const batchSize = 1_000;
const limit = 20_000;
const duration = 45_000;
const ttl = 10 * 60_000;
const debounce = 60_000;
const maximumGuilds = 5;

const emptyQuery: GuildMemberDirectoryQuery = { q: "", population: "all", page: 1 };

export function unavailableDirectory(detail: string): GuildMemberDirectory {
  return {
    state: "offline",
    detail,
    indexed: 0,
    matched: 0,
    expected: null,
    capturedAt: null,
    retryAt: null,
    page: 1,
    pageSize,
    rows: [],
  };
}

export class GuildMemberDirectoryService {
  private readonly jobs = new Map<string, Job>();
  private running = false;
  private stopped = false;
  private expiration: ReturnType<typeof setInterval> | undefined;

  public constructor(
    private readonly client: Pick<Client, "isReady" | "guilds">,
    private readonly now = Date.now,
  ) {
    this.expiration = setInterval(() => {
      this.sweep();
    }, 30_000);
    this.expiration.unref();
  }

  public request(
    id: string,
    refresh = false,
    verifiedGuild?: Guild,
  ): GuildMemberDirectory {
    this.sweep();
    const existing = this.jobs.get(id);
    const guild = this.guild(id, verifiedGuild ?? existing?.guild);
    if (
      existing &&
      (existing.state === "queued" ||
        existing.state === "loading" ||
        (!refresh && existing.state === "ready" && existing.expiresAt > this.now()) ||
        existing.retryAt > this.now())
    )
      return this.read(id, emptyQuery);

    const jobsInProgress = [...this.jobs.values()].filter(
      (job) => job.state === "queued" || job.state === "loading",
    ).length;
    if (jobsInProgress >= 3)
      throw new AdminHttpError(
        429,
        "member_directory_busy",
        "Member lookups are busy. Try again shortly.",
      );
    if (!existing && this.jobs.size >= maximumGuilds) {
      const entries = [...this.jobs.entries()]
        .filter(([, job]) => job.state !== "queued" && job.state !== "loading")
        .sort(([, a], [, b]) => a.expiresAt - b.expiresAt);
      if (entries[0]) this.jobs.delete(entries[0][0]);
    }
    this.jobs.set(id, {
      guild,
      expected: expectedMembers(guild),
      indexed: 0,
      expiresAt: this.now() + ttl,
      retryAt: this.now() + debounce,
      state: "queued",
      rows: existing?.rows ?? [],
      ...(existing?.capturedAt === undefined ? {} : { capturedAt: existing.capturedAt }),
    });
    void this.drain();
    return this.read(id, emptyQuery);
  }

  public read(id: string, query: GuildMemberDirectoryQuery): GuildMemberDirectory {
    this.sweep();
    const job = this.jobs.get(id);
    const guild = this.guild(id, job?.guild);
    const needle = query.q.toLocaleLowerCase("en");
    const matches =
      job?.rows.filter(
        (row) =>
          (query.population === "all" || row.bot === (query.population === "bots")) &&
          (!needle || row.search.includes(needle)),
      ) ?? [];
    const page = Math.min(query.page, Math.max(1, Math.ceil(matches.length / pageSize)));
    return {
      state: job?.state ?? "idle",
      detail: job?.detail ?? null,
      capturedAt: job?.capturedAt ? new Date(job.capturedAt).toISOString() : null,
      retryAt:
        job && job.retryAt > this.now() ? new Date(job.retryAt).toISOString() : null,
      indexed: job?.indexed ?? 0,
      expected: job?.expected ?? expectedMembers(guild),
      matched: matches.length,
      page,
      pageSize,
      rows: matches.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
        id: row.id,
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        bot: row.bot,
        roles: row.roles,
        additionalRoles: row.additionalRoles,
      })),
    };
  }

  public forget(id: string): void {
    this.jobs.delete(id);
  }

  public forgetAbsent(ids: ReadonlySet<string>): void {
    for (const id of this.jobs.keys()) {
      if (!ids.has(id)) this.forget(id);
    }
  }

  public stop(): void {
    this.stopped = true;
    if (this.expiration) clearInterval(this.expiration);
    this.expiration = undefined;
    this.jobs.clear();
  }

  private guild(id: string, verifiedGuild?: Guild): Guild {
    if (!this.client.isReady() || this.stopped)
      throw new AdminHttpError(503, "bot_not_ready", "The Discord bot is not ready.");
    const guild = this.client.guilds.cache.get(id);
    if (!guild && verifiedGuild?.id === id) return verifiedGuild;
    if (!guild)
      throw new AdminHttpError(
        404,
        "guild_not_present",
        "The bot is no longer in this server.",
      );
    if (!guild.available)
      throw new AdminHttpError(
        409,
        "guild_unavailable",
        "Discord reports that this server is unavailable.",
      );
    return guild;
  }

  private sweep(): void {
    for (const [id, job] of this.jobs) {
      if (
        job.state !== "queued" &&
        job.state !== "loading" &&
        job.expiresAt <= this.now()
      )
        this.jobs.delete(id);
    }
  }

  private async drain(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      for (const [id, job] of this.jobs) {
        if (job.state === "queued") await this.load(id, job);
      }
    } finally {
      this.running = false;
    }
  }

  private async load(id: string, job: Job): Promise<void> {
    job.state = "loading";
    const rows = new Map<string, Job["rows"][number]>();
    let after: string | undefined;
    let detail: string | undefined;
    const deadline = this.now() + duration;
    try {
      while (!this.stopped && this.jobs.get(id) === job) {
        if (this.now() >= deadline) {
          detail =
            "The lookup reached its time limit. Search covers only the members loaded.";
          break;
        }
        const guild = this.guild(id, job.guild);
        const batch = await guild.members.list({
          limit: batchSize,
          cache: false,
          ...(after ? { after } : {}),
        });
        if (this.jobs.get(id) !== job) return;
        for (const member of batch.values()) rows.set(member.id, projectMember(member));
        job.indexed = rows.size;
        if (batch.size < batchSize) {
          if (job.expected !== null && job.expected > rows.size)
            detail =
              "Discord returned fewer members than the server count. Search may be incomplete.";
          break;
        }
        if (rows.size >= limit) {
          detail =
            "The lookup reached its 20,000-member limit. Search covers only the members loaded.";
          break;
        }
        const last = batch.lastKey();
        if (!last || last === after) {
          detail = "Discord did not provide another member page.";
          break;
        }
        after = last;
      }
    } catch (error) {
      const code = getDiscordApiErrorCode(error);
      detail =
        error instanceof AdminHttpError
          ? error.message
          : code === "50001" || code === "50013"
            ? "Discord denied access. Check the Server Members intent and the bot installation."
            : code === "429"
              ? "Discord rate limited the lookup. Wait before trying again."
              : "Discord could not finish the member lookup. Try again later.";
    }
    if (this.stopped || this.jobs.get(id) !== job) return;
    if (rows.size || !detail) {
      job.rows = [...rows.values()].sort(
        (a, b) =>
          a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" }) ||
          a.id.localeCompare(b.id),
      );
    }
    job.state = detail ? (rows.size > 0 ? "partial" : "failed") : "ready";
    if (detail)
      job.detail =
        job.state === "failed" && job.capturedAt
          ? `${detail} Showing the previous lookup.`
          : detail;
    if (rows.size || !detail) job.capturedAt = this.now();
    job.expiresAt = this.now() + ttl;
    job.retryAt = this.now() + debounce;
  }
}

function expectedMembers(guild: Guild): number | null {
  return guild.available ? guild.memberCount : guild.approximateMemberCount;
}

function projectMember(member: GuildMember): Job["rows"][number] {
  const roles = [...member.roles.cache.values()]
    .filter((role) => role.id !== member.guild.id)
    .sort((a, b) => b.position - a.position)
    .map((role) => role.name);
  return {
    id: member.id,
    username: member.user.username,
    displayName: member.displayName,
    avatarUrl: member.displayAvatarURL({ size: 32 }),
    bot: member.user.bot,
    roles: roles.slice(0, 4),
    additionalRoles: Math.max(0, roles.length - 4),
    search: [member.displayName, member.user.username, member.id, ...roles]
      .join(" ")
      .toLocaleLowerCase("en"),
  };
}
