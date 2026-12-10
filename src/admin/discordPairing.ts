import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { ChannelType, type Message } from "discord.js";
import type { Logger } from "../lib/logger.js";

const lifetime = 10 * 60_000;
const cooldown = 30_000;
const newCode = () => randomBytes(18).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export class DiscordPairing {
  public constructor(private readonly db: DatabaseSync) {}

  public begin(accountId: string, sessionDigest: string, now: number) {
    const code = newCode();
    this.db
      .prepare("DELETE FROM dashboard_discord_pairing WHERE expires_at <= ?")
      .run(now);
    const result = this.db
      .prepare(
        `
      INSERT INTO dashboard_discord_pairing (
        account_id, session_scope, request_digest, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        session_scope = excluded.session_scope,
        request_digest = excluded.request_digest,
        created_at = excluded.created_at,
        expires_at = excluded.expires_at,
        response_digest = NULL,
        discord_id = NULL
      WHERE dashboard_discord_pairing.created_at <= ?
    `,
      )
      .run(
        accountId,
        digest(sessionDigest),
        digest(code),
        now,
        now + lifetime,
        now - cooldown,
      );
    if (!result.changes) return undefined;
    return { code, expiresAt: new Date(now + lifetime).toISOString() };
  }

  public claim(code: string, discordId: string, now: number): string | undefined {
    const confirmation = newCode();
    const result = this.db
      .prepare(
        `
      UPDATE dashboard_discord_pairing SET discord_id = ?, response_digest = ?
      WHERE request_digest = ? AND response_digest IS NULL AND expires_at > ?
    `,
      )
      .run(discordId, digest(confirmation), digest(code), now);
    return result.changes ? confirmation : undefined;
  }

  public confirm(
    accountId: string,
    sessionDigest: string,
    code: string,
    now: number,
  ): string | undefined {
    const row = this.db
      .prepare(
        `
      DELETE FROM dashboard_discord_pairing
      WHERE account_id = ? AND session_scope = ? AND response_digest = ? AND expires_at > ?
      RETURNING discord_id
    `,
      )
      .get(accountId, digest(sessionDigest), digest(code), now);
    return typeof row?.discord_id === "string" ? row.discord_id : undefined;
  }

  public cancel(accountId: string): void {
    this.db
      .prepare("DELETE FROM dashboard_discord_pairing WHERE account_id = ?")
      .run(accountId);
  }
}

export async function handleDashboardPairingMessage(
  message: Message,
  pairing: DiscordPairing | undefined,
  logger: Logger,
): Promise<boolean> {
  if (!pairing || message.author.bot || message.channel.type !== ChannelType.DM)
    return false;
  const command = /^!dashboard link ([A-Za-z0-9_-]{24})$/u.exec(message.content.trim());
  if (!command?.[1]) return false;
  try {
    const code = pairing.claim(command[1], message.author.id, Date.now());
    if (code) {
      await message.channel.send({
        content: `Confirm your FullParty dashboard Discord connection with this code: \`${code}\`\nEnter it only in the dashboard where you requested the connection. Ignore this DM if you did not request it.`,
        allowedMentions: { parse: [] },
      });
    }
  } catch {
    // Do not surface Discord request bodies or either pairing code in logs.
    logger.warn("Dashboard Discord pairing response could not be delivered.");
  }
  return true;
}
