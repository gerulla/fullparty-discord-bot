import type { DatabaseSync } from "node:sqlite";
import { AdminHttpError } from "@fullparty/admin";
import type {
  MessageTemplate,
  TemplateEditor,
  TemplateHistory,
  TemplateTarget,
} from "@fullparty/admin/contracts";
import { messageTemplateSchema } from "@fullparty/admin/schemas";
import { defaultTemplate } from "./defaults/index.js";

type Head = {
  version: number;
  draft: string | null;
  published_revision: number | null;
};
type Revision = {
  id: number;
  definition: string;
  action: TemplateHistory["action"];
  actor: string;
  created_at: string;
  restored_from: number | null;
};

export class MessageTemplateStore {
  public constructor(
    private readonly database: DatabaseSync,
    private readonly now = () => new Date(),
  ) {}

  public read(target: TemplateTarget): TemplateEditor {
    const head = this.head(target.key);
    const revisions = this.database
      .prepare(
        `
      SELECT id, definition, action, actor, created_at, restored_from FROM dashboard_template_revisions
      WHERE target = ? ORDER BY id DESC LIMIT 50
    `,
      )
      .all(target.key) as Revision[];
    const published = head?.published_revision
      ? this.revision(target.key, head.published_revision)
      : undefined;
    const definition = published
      ? decode(published.definition)
      : defaultTemplate(target.key);
    return {
      target,
      version: head?.version ?? 0,
      draft: head?.draft ? decode(head.draft) : definition,
      hasDraft: Boolean(head?.draft),
      published: definition,
      publishedRevision: published?.id ?? null,
      history: revisions.map((revision) => ({
        id: revision.id,
        action: revision.action,
        author: revision.actor,
        createdAt: revision.created_at,
        restoredFrom: revision.restored_from,
      })),
    };
  }

  public readPublished(
    target: string,
  ): { definition: MessageTemplate; revision: number } | undefined {
    const row = this.database
      .prepare(
        `
      SELECT r.id, r.definition
      FROM dashboard_templates h INNER JOIN dashboard_template_revisions r ON r.id = h.published_revision
      WHERE h.target = ? AND r.target = h.target
    `,
      )
      .get(target);
    if (typeof row?.id === "number" && typeof row.definition === "string")
      return { definition: decode(row.definition), revision: row.id };
  }

  public captureRevisions(keys: readonly string[]): Record<string, number> {
    if (keys.length === 0) return {};
    const rows = this.database
      .prepare(
        `SELECT target, published_revision FROM dashboard_templates
          WHERE published_revision IS NOT NULL AND target IN (${keys.map(() => "?").join(",")})`,
      )
      .all(...keys) as { target: string; published_revision: number }[];
    return Object.fromEntries(rows.map((row) => [row.target, row.published_revision]));
  }

  public saveDraft(target: string, version: number, draft: MessageTemplate): void {
    this.transaction(target, version, () => {
      this.database
        .prepare(
          `
        UPDATE dashboard_templates SET draft = ?, version = version + 1 WHERE target = ?
      `,
        )
        .run(encode(draft), target);
    });
  }

  public discardDraft(target: string, version: number): void {
    this.transaction(target, version, () => {
      this.database
        .prepare(
          `
        UPDATE dashboard_templates SET draft = NULL, version = version + 1 WHERE target = ?
      `,
        )
        .run(target);
    });
  }

  public publish(target: string, version: number, actor: string): void {
    this.transaction(target, version, (head) => {
      if (!head.draft)
        throw new AdminHttpError(
          409,
          "no_template_draft",
          "Save a draft before publishing.",
        );
      const revision = this.record(target, decode(head.draft), actor, "publish", null);
      this.database
        .prepare(
          `
        UPDATE dashboard_templates SET published_revision = ?, draft = NULL, version = version + 1 WHERE target = ?
      `,
        )
        .run(revision, target);
    });
  }

  public restore(
    target: string,
    version: number,
    actor: string,
    from: number | null,
  ): void {
    this.transaction(target, version, () => {
      const definition =
        from === null ? defaultTemplate(target) : this.readRevision(target, from);
      const revision = this.record(
        target,
        definition,
        actor,
        from === null ? "restore_default" : "rollback",
        from,
      );
      this.database
        .prepare(
          `
        UPDATE dashboard_templates SET published_revision = ?, version = version + 1 WHERE target = ?
      `,
        )
        .run(revision, target);
    });
  }

  public readRevision(target: string, id: number): MessageTemplate {
    const row = this.revision(target, id);
    if (!row)
      throw new AdminHttpError(
        404,
        "template_revision_not_found",
        "This template revision was not found.",
      );
    return decode(row.definition);
  }

  private head(target: string): Head | undefined {
    return this.database
      .prepare(
        `
      SELECT version, draft, published_revision FROM dashboard_templates WHERE target = ?
    `,
      )
      .get(target) as Head | undefined;
  }

  private revision(target: string, id: number): Revision | undefined {
    return this.database
      .prepare(
        `
      SELECT id, definition, action, actor, created_at, restored_from FROM dashboard_template_revisions WHERE target = ? AND id = ?
    `,
      )
      .get(target, id) as Revision | undefined;
  }

  private record(
    target: string,
    definition: MessageTemplate,
    actor: string,
    action: TemplateHistory["action"],
    restoredFrom: number | null,
  ): number {
    return Number(
      this.database
        .prepare(
          `
      INSERT INTO dashboard_template_revisions (target, definition, action, actor, created_at, restored_from)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
        )
        .run(
          target,
          encode(definition),
          action,
          actor,
          this.now().toISOString(),
          restoredFrom,
        ).lastInsertRowid,
    );
  }

  private transaction(target: string, version: number, run: (head: Head) => void): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database
        .prepare(`INSERT OR IGNORE INTO dashboard_templates (target) VALUES (?)`)
        .run(target);
      const head = this.head(target);
      if (head?.version !== version) {
        throw new AdminHttpError(
          409,
          "template_conflict",
          "This template changed. Reload before saving or publishing.",
        );
      }
      run(head);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function decode(input: string): MessageTemplate {
  return messageTemplateSchema.parse(JSON.parse(input) as unknown);
}

function encode(definition: MessageTemplate): string {
  return JSON.stringify(messageTemplateSchema.parse(definition));
}
