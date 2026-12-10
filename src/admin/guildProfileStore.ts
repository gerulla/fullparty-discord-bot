import type { DatabaseSync } from "node:sqlite";
import type {
  GuildDirectoryQuery,
  GuildProfile,
  GuildResourceSnapshot,
} from "@fullparty/admin/contracts";
import {
  guildProfileSchema,
  guildResourceSnapshotSchema,
} from "@fullparty/admin/schemas";

type Capture = {
  id: string;
  description: string | null;
  iconUrl: string | null;
  observedAt: string;
  channelCount: number | null;
  roleCount: number | null;
};

export type GuildInventoryEntry = Capture & {
  name: string;
  botPermissions: string | null;
  memberCount: number | null;
  unavailable: boolean;
};

const pageSize = 25;
const ordering = {
  name: "name COLLATE NOCASE ASC NULLS LAST, id",
  members: "discordMemberCount DESC NULLS LAST, name COLLATE NOCASE, id",
  health:
    "CASE health WHEN 'unhealthy' THEN 0 WHEN 'degraded' THEN 1 WHEN 'unknown' THEN 2 ELSE 3 END, name COLLATE NOCASE, id",
  recent: "observedAt DESC NULLS LAST, name COLLATE NOCASE, id",
} as const;

const profileRoot = `
  WITH profiles AS (
    SELECT r.discord_guild_id AS id, r.name, p.description, p.icon_url AS iconUrl,
      r.member_count AS discordMemberCount, p.channel_count AS channelCount,
      p.role_count AS roleCount, s.group_slug AS groupSlug, s.linked_at AS linkedAt,
      p.observed_at AS observedAt, p.departure_at AS departureAt,
      CASE
        WHEN p.departure_at IS NOT NULL THEN 'departed'
        WHEN p.observed_at IS NULL THEN 'unknown'
        WHEN r.unavailable = 1 THEN 'unavailable'
        ELSE 'active'
      END AS presence,
      CASE
        WHEN p.departure_at IS NOT NULL OR p.observed_at IS NULL THEN 'unknown'
        WHEN r.unavailable = 1 OR EXISTS (
          SELECT 1 FROM bot_failures f
          WHERE f.discord_guild_id = r.discord_guild_id AND f.occurred_at >= ?
            AND f.affects_health = 1 AND f.severity = 'error'
        ) THEN 'unhealthy'
        WHEN s.linked_at IS NULL OR s.bot_log_channel_id IS NULL
          OR s.run_announcement_channel_id IS NULL OR s.upcoming_raider_role_id IS NULL
          OR c.obsolete_at IS NOT NULL OR COALESCE(c.refresh_status, 'missing') <> 'fresh'
          OR EXISTS (
            SELECT 1 FROM bot_failures f
            WHERE f.discord_guild_id = r.discord_guild_id AND f.occurred_at >= ?
              AND f.affects_health = 1
          ) OR EXISTS (
            SELECT 1 FROM guild_messages m
            WHERE m.discord_guild_id = r.discord_guild_id AND m.occurred_at >= ?
              AND m.status = 'failed'
          ) OR EXISTS (
            SELECT 1 FROM automation_runs a
            WHERE a.discord_guild_id = r.discord_guild_id AND a.occurred_at >= ?
              AND (a.status IN ('failed', 'partial') OR a.failure_count > 0)
          ) THEN 'degraded'
        ELSE 'healthy'
      END AS health
    FROM guild_runtime r
    LEFT JOIN dashboard_guild_profiles p ON p.discord_guild_id = r.discord_guild_id
    LEFT JOIN guild_settings s ON s.guild_id = r.discord_guild_id
    LEFT JOIN guild_member_cache_status c ON c.discord_guild_id = r.discord_guild_id
  )
`;

export class GuildProfileStore {
  public constructor(private readonly db: DatabaseSync) {}

  public recordBatch(guilds: readonly Capture[], completeObservation = false): void {
    this.transaction(() => {
      this.writeProfiles(guilds, completeObservation);
      if (completeObservation) this.markMissing(guilds, new Date().toISOString());
    });
  }

  public recordInventory(
    guilds: readonly GuildInventoryEntry[],
    startedAt: string,
  ): void {
    this.transaction(() => {
      const upsert = this.db.prepare(`
        INSERT INTO guild_runtime (discord_guild_id, name, last_seen_at, unavailable, member_count, bot_permissions)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(discord_guild_id) DO UPDATE SET
          name = excluded.name, last_seen_at = excluded.last_seen_at,
          unavailable = excluded.unavailable,
          member_count = COALESCE(excluded.member_count, guild_runtime.member_count),
          bot_permissions = COALESCE(excluded.bot_permissions, guild_runtime.bot_permissions)
      `);
      const departure = this.db.prepare(
        `SELECT departure_at FROM dashboard_guild_profiles WHERE discord_guild_id = ?`,
      );
      const observed = guilds.filter(({ id }) => {
        const departedAt = departure.get(id)?.departure_at;
        return typeof departedAt !== "string" || departedAt <= startedAt;
      });
      for (const guild of observed) {
        upsert.run(
          guild.id,
          guild.name,
          guild.observedAt,
          Number(guild.unavailable),
          guild.memberCount,
          guild.botPermissions,
        );
      }
      this.writeProfiles(observed, true);
      this.markMissing(guilds, startedAt);
    });
  }

  private transaction(action: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      action();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private writeProfiles(guilds: readonly Capture[], clearDeparture: boolean): void {
    const upsert = this.db.prepare(`
        INSERT INTO dashboard_guild_profiles (
          discord_guild_id, description, icon_url, channel_count, role_count, observed_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(discord_guild_id) DO UPDATE SET
          description = COALESCE(excluded.description, CASE WHEN excluded.channel_count IS NULL THEN dashboard_guild_profiles.description END),
          icon_url = COALESCE(excluded.icon_url, CASE WHEN excluded.channel_count IS NULL THEN dashboard_guild_profiles.icon_url END),
          channel_count = COALESCE(excluded.channel_count, dashboard_guild_profiles.channel_count),
          role_count = COALESCE(excluded.role_count, dashboard_guild_profiles.role_count),
          observed_at = excluded.observed_at,
          departure_at = CASE WHEN ? THEN NULL ELSE dashboard_guild_profiles.departure_at END
        WHERE dashboard_guild_profiles.departure_at IS NULL OR ?
      `);
    for (const guild of guilds) {
      upsert.run(
        guild.id,
        guild.description,
        guild.iconUrl,
        guild.channelCount,
        guild.roleCount,
        guild.observedAt,
        Number(clearDeparture),
        Number(clearDeparture),
      );
    }
  }

  private markMissing(guilds: readonly Pick<Capture, "id">[], startedAt: string): void {
    this.db
      .prepare(
        `UPDATE dashboard_guild_profiles SET departure_at = ?
      WHERE departure_at IS NULL AND observed_at <= ?
        AND discord_guild_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(
        new Date().toISOString(),
        startedAt,
        JSON.stringify(guilds.map(({ id }) => id)),
      );
  }

  public markReturned(id: string): void {
    this.db
      .prepare(
        `UPDATE dashboard_guild_profiles SET departure_at = NULL, observed_at = ? WHERE discord_guild_id = ?`,
      )
      .run(new Date().toISOString(), id);
  }

  public markDeparted(id: string, now: string): void {
    this.db
      .prepare(
        `
      INSERT INTO dashboard_guild_profiles (discord_guild_id, observed_at, departure_at)
      VALUES (?, ?, ?)
      ON CONFLICT(discord_guild_id) DO UPDATE SET departure_at = excluded.departure_at
    `,
      )
      .run(id, now, now);
  }

  public readResources(
    id: string,
  ): { snapshot: GuildResourceSnapshot; observedAt: string } | null {
    const row = this.db
      .prepare(
        `
      SELECT resources_json, resources_observed_at FROM dashboard_guild_profiles WHERE discord_guild_id = ?
    `,
      )
      .get(id);
    if (
      typeof row?.resources_json !== "string" ||
      typeof row.resources_observed_at !== "string"
    )
      return null;
    return {
      snapshot: guildResourceSnapshotSchema.parse(
        JSON.parse(row.resources_json) as unknown,
      ),
      observedAt: row.resources_observed_at,
    };
  }

  public recordResources(
    id: string,
    snapshot: GuildResourceSnapshot,
    now: string,
    refreshed = false,
  ): void {
    this.db
      .prepare(
        `
      UPDATE dashboard_guild_profiles SET resources_json = ?, resources_observed_at = ?,
        channel_count = COALESCE(?, channel_count), role_count = COALESCE(?, role_count)
      WHERE discord_guild_id = ?
    `,
      )
      .run(
        JSON.stringify(snapshot),
        now,
        refreshed ? snapshot.channels.length : null,
        refreshed ? snapshot.roles.length : null,
        id,
      );
  }

  public counts(): { total: number; linked: number; unavailable: number } {
    return this.db
      .prepare(
        `
      SELECT COUNT(*) AS total,
        COUNT(CASE WHEN s.linked_at IS NOT NULL THEN 1 END) AS linked,
        COUNT(CASE WHEN r.unavailable = 1 THEN 1 END) AS unavailable
      FROM dashboard_guild_profiles p
      JOIN guild_runtime r ON r.discord_guild_id = p.discord_guild_id
      LEFT JOIN guild_settings s ON s.guild_id = p.discord_guild_id
      WHERE p.departure_at IS NULL
    `,
      )
      .get() as { total: number; linked: number; unavailable: number };
  }

  public get(id: string): GuildProfile | null {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const row = this.db
      .prepare(`${profileRoot} SELECT * FROM profiles WHERE id = ?`)
      .get(since, since, since, since, id);
    return row ? guildProfileSchema.parse(row) : null;
  }

  public list(query: GuildDirectoryQuery) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const where = ["1=1"];
    const args = [since, since, since, since];
    if (query.presence === "current") where.push("presence IN ('active', 'unavailable')");
    else if (query.presence === "departed") where.push("presence = 'departed'");
    if (query.linked === "linked") where.push("linkedAt IS NOT NULL");
    else if (query.linked === "unlinked") where.push("linkedAt IS NULL");
    if (query.health !== "all") {
      where.push("health = ?");
      args.push(query.health);
    }
    if (query.q) {
      where.push(
        "(INSTR(LOWER(COALESCE(name, '')), LOWER(?)) > 0 OR INSTR(id, ?) > 0 OR INSTR(LOWER(COALESCE(groupSlug, '')), LOWER(?)) > 0)",
      );
      args.push(query.q, query.q, query.q);
    }
    const rows = `${profileRoot} SELECT * FROM profiles WHERE ${where.join(" AND ")}`;
    const result = this.db
      .prepare(`SELECT COUNT(*) AS count FROM (${rows})`)
      .get(...args);
    const total = Number(result?.count ?? 0);
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
    const guilds = this.db
      .prepare(`${rows} ORDER BY ${ordering[query.sort]} LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (page - 1) * pageSize)
      .map((row) => guildProfileSchema.parse(row));
    return { guilds, total, page, pageSize };
  }
}
