import { randomBytes, randomUUID } from "node:crypto";
import { openSqliteDatabase } from "../../database/sqlite.js";
import { HttpError } from "../../http/httpError.js";
import type {
  AnnouncementBatch,
  AnnouncementDelivery,
  AnnouncementTarget,
} from "@fullparty/admin/contracts";
import type { PendingAnnouncement, StoredPreview } from "./types.js";

type BatchRow = {
  id: string;
  request_id: string;
  payload_json: string;
  created_at: string;
  completed_at: string | null;
};
type DeliveryRow = {
  guild_id: string;
  guild_name: string;
  channel_id: string | null;
  eligible: number;
  reason: string | null;
  status: AnnouncementDelivery["status"];
  message_id: string | null;
  error: string | null;
  updated_at: string;
};

export class SqliteAnnouncementStore {
  private readonly database;

  public constructor(databasePath: string) {
    this.database = openSqliteDatabase(databasePath);
  }

  public findRequest(
    requestId: string,
    payload: Record<string, unknown>,
  ): AnnouncementBatch | undefined {
    const row = this.database
      .prepare("SELECT * FROM admin_announcement_batches WHERE request_id = ?")
      .get(requestId) as BatchRow | undefined;
    if (!row) return undefined;
    if (row.payload_json !== JSON.stringify(payload)) {
      throw new HttpError(
        409,
        "announcement_request_conflict",
        "This request ID already belongs to a different announcement.",
      );
    }
    return this.readBatch(row);
  }

  public create(
    payload: Record<string, unknown>,
    requestId: string,
    targets: readonly AnnouncementTarget[],
  ): AnnouncementBatch {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findRequest(requestId, payload);
      if (existing) {
        this.database.exec("COMMIT");
        return existing;
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      this.database
        .prepare(
          `INSERT INTO admin_announcement_batches
          (id, request_id, payload_json, created_at) VALUES (?, ?, ?, ?)`,
        )
        .run(id, requestId, JSON.stringify(payload), now);
      const insert = this.database.prepare(`INSERT INTO admin_announcement_deliveries
        (batch_id, guild_id, guild_name, channel_id, eligible, reason,
          status, nonce, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const target of targets) {
        insert.run(
          id,
          target.guildId,
          target.guildName,
          target.channelId,
          target.status === "ready" ? 1 : 0,
          target.detail,
          target.status === "ready" ? "queued" : "skipped",
          randomBytes(12).toString("hex"),
          now,
        );
      }
      this.completeFinishedBatches();
      const batch = this.get(id);
      if (!batch)
        throw new Error("The announcement batch could not be read after saving.");
      this.database.exec("COMMIT");
      return batch;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  public get(id: string): AnnouncementBatch | undefined {
    const row = this.database
      .prepare("SELECT * FROM admin_announcement_batches WHERE id = ?")
      .get(id) as BatchRow | undefined;
    return row ? this.readBatch(row) : undefined;
  }

  public list(): AnnouncementBatch[] {
    const rows = this.database
      .prepare(
        "SELECT * FROM admin_announcement_batches ORDER BY created_at DESC, rowid DESC LIMIT 20",
      )
      .all() as BatchRow[];
    return rows.map((row) => this.readBatch(row));
  }

  public recoverInterrupted(): void {
    this.database.exec(
      "UPDATE admin_announcement_previews SET status = 'unknown' WHERE status = 'sending'",
    );
    this.database
      .prepare(
        `UPDATE admin_announcement_deliveries SET status = 'unknown', error = ?,
        updated_at = ? WHERE status = 'sending'`,
      )
      .run(
        "Delivery was interrupted. It may have reached Discord; inspect the channel before sending again.",
        new Date().toISOString(),
      );
    this.completeFinishedBatches();
  }

  public next(): PendingAnnouncement | undefined {
    const row = this.database
      .prepare(
        `SELECT d.batch_id, d.guild_id, d.channel_id, d.nonce, b.payload_json
        FROM admin_announcement_deliveries d
        JOIN admin_announcement_batches b ON b.id = d.batch_id
        WHERE d.status = 'queued' ORDER BY b.created_at, b.rowid, d.guild_id LIMIT 1`,
      )
      .get() as
      | {
          batch_id: string;
          guild_id: string;
          channel_id: string;
          nonce: string;
          payload_json: string;
        }
      | undefined;
    if (!row) return undefined;
    return {
      batchId: row.batch_id,
      guildId: row.guild_id,
      channelId: row.channel_id,
      nonce: row.nonce,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    };
  }

  public begin(job: PendingAnnouncement): boolean {
    return (
      this.database
        .prepare(
          `UPDATE admin_announcement_deliveries SET status = 'sending', updated_at = ?
        WHERE batch_id = ? AND guild_id = ? AND status = 'queued'`,
        )
        .run(new Date().toISOString(), job.batchId, job.guildId).changes === 1
    );
  }

  public finish(
    job: PendingAnnouncement,
    status: "sent" | "failed" | "unknown" | "skipped",
    error: string | null = null,
    messageId: string | null = null,
  ): void {
    this.database
      .prepare(
        `UPDATE admin_announcement_deliveries SET status = ?, error = ?,
        message_id = ?, updated_at = ? WHERE batch_id = ? AND guild_id = ?
        AND status IN ('queued', 'sending')`,
      )
      .run(status, error, messageId, new Date().toISOString(), job.batchId, job.guildId);
    this.completeFinishedBatches();
  }

  public close(): void {
    this.database.close();
  }

  public getPreview(requestId: string): StoredPreview | undefined {
    return this.database
      .prepare("SELECT * FROM admin_announcement_previews WHERE request_id = ?")
      .get(requestId) as StoredPreview | undefined;
  }

  public beginPreview(
    requestId: string,
    discordUserId: string,
    payload: Record<string, unknown>,
  ): StoredPreview {
    this.database
      .prepare(
        `INSERT INTO admin_announcement_previews
      (request_id, discord_user_id, payload_json, nonce, status, created_at)
      VALUES (?, ?, ?, ?, 'sending', ?)`,
      )
      .run(
        requestId,
        discordUserId,
        JSON.stringify(payload),
        randomBytes(12).toString("hex"),
        new Date().toISOString(),
      );
    const preview = this.getPreview(requestId);
    if (!preview)
      throw new Error("The announcement preview could not be read after saving.");
    return preview;
  }

  public finishPreview(
    requestId: string,
    status: StoredPreview["status"],
    messageId: string | null = null,
  ): void {
    this.database
      .prepare(
        "UPDATE admin_announcement_previews SET status = ?, message_id = ? WHERE request_id = ?",
      )
      .run(status, messageId, requestId);
  }

  private completeFinishedBatches(): void {
    this.database
      .prepare(
        `UPDATE admin_announcement_batches SET completed_at = ?
        WHERE completed_at IS NULL AND NOT EXISTS (
          SELECT 1 FROM admin_announcement_deliveries d
          WHERE d.batch_id = admin_announcement_batches.id AND status IN ('queued', 'sending'))`,
      )
      .run(new Date().toISOString());
  }

  private readBatch(row: BatchRow): AnnouncementBatch {
    const deliveries = this.database
      .prepare(
        "SELECT * FROM admin_announcement_deliveries WHERE batch_id = ? ORDER BY guild_name, guild_id",
      )
      .all(row.id) as DeliveryRow[];
    const results = deliveries.map((delivery): AnnouncementDelivery => {
      return {
        guildId: delivery.guild_id,
        guildName: delivery.guild_name,
        channelId: delivery.channel_id,
        detail: delivery.error ?? delivery.reason,
        status: delivery.status,
        messageId: delivery.message_id,
      };
    });
    return {
      id: row.id,
      createdAt: row.created_at,
      status: row.completed_at
        ? "completed"
        : results.some((result) => result.status === "sending")
          ? "sending"
          : "queued",
      deliveries: results,
    };
  }
}
