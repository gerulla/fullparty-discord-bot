import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AdminHttpError } from "@fullparty/admin";
import type { TemplateTestOutcome } from "@fullparty/admin/contracts";

type TestRow = {
  actor_id: string;
  fingerprint: string;
  started_at: number;
  status: TemplateTestOutcome["status"];
  message_id: string | null;
  detail: string | null;
};

const unknown: TemplateTestOutcome = {
  status: "unknown",
  messageId: null,
  detail: "Delivery could not be confirmed. Check the destination before trying again.",
};

export class TemplateTestStore {
  public constructor(private readonly db: DatabaseSync) {}

  public reserve(
    requestId: string,
    actorId: string,
    target: string,
    requestFingerprint: string,
    now: number,
  ): TemplateTestOutcome | undefined {
    const fingerprint = createHash("sha256").update(requestFingerprint).digest("hex");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.db
        .prepare(
          `
        SELECT actor_id, fingerprint, started_at, status, message_id, detail
        FROM dashboard_template_tests WHERE request_id = ?
      `,
        )
        .get(requestId) as TestRow | undefined;
      if (current) {
        if (actorId !== current.actor_id || fingerprint !== current.fingerprint)
          throw new AdminHttpError(
            409,
            "test_request_conflict",
            "This test request cannot be reused.",
          );
        this.db.exec("COMMIT");
        return current.status === "sending" && current.started_at < now - 30_000
          ? unknown
          : {
              status: current.status,
              messageId: current.message_id,
              detail: current.detail,
            };
      }
      const global = this.db
        .prepare(
          `
        SELECT COUNT(*) AS count,
          COUNT(CASE WHEN status = 'sending' AND started_at > ? THEN 1 END) AS active
        FROM dashboard_template_tests WHERE started_at > ?
      `,
        )
        .get(now - 30_000, now - 60_000);
      const personal = this.db
        .prepare(
          `
        SELECT COUNT(*) AS count FROM dashboard_template_tests
        WHERE started_at > ? AND actor_id = ?
      `,
        )
        .get(now - 60_000, actorId);
      if (
        Number(global?.count) >= 8 ||
        Number(global?.active) >= 3 ||
        Number(personal?.count) >= 3
      )
        throw new AdminHttpError(
          429,
          "test_rate_limited",
          "Too many test messages. Wait before sending another.",
        );
      this.db
        .prepare(
          `
        INSERT INTO dashboard_template_tests (request_id, actor_id, template_key, fingerprint, started_at, status)
        VALUES (?, ?, ?, ?, ?, 'sending')
      `,
        )
        .run(requestId, actorId, target, fingerprint, now);
      this.db.exec("COMMIT");
      return undefined;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  public finish(id: string, outcome: TemplateTestOutcome, now: number): void {
    this.db
      .prepare(
        `
      UPDATE dashboard_template_tests SET finished_at = ?, status = ?, message_id = ?, detail = ?
      WHERE request_id = ? AND status = 'sending'
    `,
      )
      .run(now, outcome.status, outcome.messageId, outcome.detail, id);
    this.db
      .prepare("DELETE FROM dashboard_template_tests WHERE started_at < ?")
      .run(now - 30 * 24 * 60 * 60_000);
  }
}
