import type { DatabaseSync } from "node:sqlite";
import { activityPayloadSummarySchema } from "@fullparty/admin/schemas";
import type {
  ActivityPayloadDetail,
  ActivityPayloadSource,
} from "@fullparty/admin/contracts";
import { sanitizeTraceText, serializeTracePayload } from "./tracePayloadRedaction.js";

const retentionMs = 30 * 24 * 60 * 60_000;
const archiveLimit = 128 * 1024 * 1024;
const captureLimit = 2 * 1024 * 1024;
const pageSize = 25;

export class TracePayloadStore {
  private bytes: number | undefined;

  public constructor(
    private readonly db: DatabaseSync,
    private readonly now = Date.now,
    private readonly maximumBytes = archiveLimit,
  ) {}

  public capture(
    trace: string,
    source: ActivityPayloadSource,
    label: string,
    value: unknown,
  ): void {
    const original = serializeTracePayload(source, value);
    const originalBytes = Buffer.byteLength(original);
    const truncate = originalBytes > captureLimit;
    const json = truncate
      ? JSON.stringify({
          truncated: true,
          originalBytes,
          jsonPrefix: original.slice(0, 32_000),
        })
      : original;
    const bytes = Buffer.byteLength(json);
    this.bytes ??= this.countBytes();
    this.db
      .prepare(
        `
      INSERT INTO trace_payloads (trace_id, captured_at, source, label, payload_json, byte_count, truncated)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        trace,
        this.now(),
        source,
        sanitizeTraceText(label).slice(0, 160),
        json,
        bytes,
        Number(truncate),
      );
    this.bytes += bytes;
    if (this.bytes > this.maximumBytes) this.prune();
  }

  public prune(): void {
    this.db
      .prepare("DELETE FROM trace_payloads WHERE captured_at < ?")
      .run(this.now() - retentionMs);
    this.bytes = this.countBytes();
    if (this.bytes > this.maximumBytes) {
      // Trim below the cap so a burst doesn't require a full scan on every insert.
      this.db
        .prepare(
          `
        DELETE FROM trace_payloads WHERE id IN (
          SELECT id FROM (
            SELECT id, SUM(byte_count) OVER (ORDER BY id DESC) AS bytes FROM trace_payloads
          ) WHERE bytes > ?
        )
      `,
        )
        .run(Math.floor(this.maximumBytes * 0.8));
      this.bytes = this.countBytes();
    }
  }

  public list(trace: string, after = 0) {
    const rows = this.db
      .prepare(
        `
      SELECT id, captured_at, source, label, byte_count, truncated FROM trace_payloads
      WHERE trace_id = ? AND captured_at >= ? AND id > ? ORDER BY id LIMIT ?
    `,
      )
      .all(trace, this.now() - retentionMs, after, pageSize + 1);
    const captures = rows.slice(0, pageSize).map(project);
    return {
      captures,
      next: rows.length > pageSize ? (captures.at(-1)?.id ?? null) : null,
    };
  }

  public detail(trace: string, id: number): ActivityPayloadDetail | null {
    const row = this.db
      .prepare(
        `
      SELECT id, captured_at, source, label, byte_count, truncated, payload_json
      FROM trace_payloads WHERE trace_id = ? AND id = ? AND captured_at >= ?
    `,
      )
      .get(trace, id, this.now() - retentionMs);
    return typeof row?.payload_json === "string"
      ? { ...project(row), json: row.payload_json }
      : null;
  }

  private countBytes(): number {
    return Number(
      this.db
        .prepare("SELECT COALESCE(SUM(byte_count), 0) AS bytes FROM trace_payloads")
        .get()?.bytes ?? 0,
    );
  }
}

function project(row: Record<string, unknown>) {
  return activityPayloadSummarySchema.parse({
    id: row.id,
    capturedAt: new Date(Number(row.captured_at)).toISOString(),
    source: row.source,
    label: row.label,
    bytes: row.byte_count,
    truncated: row.truncated === 1,
  });
}
