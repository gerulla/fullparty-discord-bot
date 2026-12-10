import { randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { adminAccountSchema, type AdminAccount } from "../../shared/accounts.js";
import { digestAdminCode, digestAdminSecret, newAdminSecret } from "./secrets.js";

const sessionLifetime = 12 * 60 * 60 * 1000;
const enrollmentLifetime = 48 * 60 * 60 * 1000;
const mfaLifetime = 5 * 60 * 1000;
const mfaAttempts = 5;

const accountColumns = "id, username, role, state, discord_id, created_at";

export type AdminPrincipal = {
  account: AdminAccount;
  mfaAt: number | null;
  sessionDigest: string;
};

export class AdminAccessStore {
  public constructor(private readonly db: DatabaseSync) {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS dashboard_accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('root', 'staff')),
        state TEXT NOT NULL CHECK (state IN ('active', 'disabled', 'pending')),
        password_hash TEXT,
        discord_id TEXT,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS dashboard_single_root
        ON dashboard_accounts(role) WHERE role = 'root';
      CREATE UNIQUE INDEX IF NOT EXISTS dashboard_verified_discord
        ON dashboard_accounts(discord_id) WHERE discord_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS dashboard_sessions (
        digest TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES dashboard_accounts(id),
        mfa_at INTEGER,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS dashboard_sessions_account ON dashboard_sessions(account_id);
      CREATE TABLE IF NOT EXISTS dashboard_enrollments (
        digest TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES dashboard_accounts(id) UNIQUE,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS dashboard_mfa (
        digest TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES dashboard_accounts(id) UNIQUE,
        code_digest BLOB NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS dashboard_audit (
        id INTEGER PRIMARY KEY,
        occurred_at INTEGER NOT NULL,
        actor_id TEXT,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        outcome TEXT NOT NULL
      ) STRICT;
    `);
  }

  public provisionRoot(
    username: string,
    passwordHash: string,
    discordId: string,
    now: number,
  ): void {
    this.transaction(() => {
      const id = randomUUID();
      this.db
        .prepare(
          `
        INSERT INTO dashboard_accounts (id, username, role, state, password_hash, discord_id, created_at)
        VALUES (?, ?, 'root', 'active', ?, ?, ?)
      `,
        )
        .run(id, username, passwordHash, discordId, now);
      this.audit(null, "root.provision", id, "success", now);
    });
  }

  public recoverRoot(passwordHash: string, discordId: string, now: number): boolean {
    return this.transaction(() => {
      const root = this.db
        .prepare("SELECT id FROM dashboard_accounts WHERE role = 'root'")
        .get();
      if (typeof root?.id !== "string") return false;
      this.db
        .prepare(
          `
        UPDATE dashboard_accounts SET password_hash = ?, discord_id = ? WHERE id = ?
      `,
        )
        .run(passwordHash, discordId, root.id);
      this.revokeAccountSessions(root.id);
      this.audit(null, "root.recover", root.id, "success", now);
      return true;
    });
  }

  public findCredentials(
    username: string,
  ): { account: AdminAccount; passwordHash: string | null } | undefined {
    const row = this.db
      .prepare(
        `
      SELECT ${accountColumns}, password_hash FROM dashboard_accounts WHERE username = ?
    `,
      )
      .get(username);
    return (
      row && {
        account: toAccount(row),
        passwordHash: typeof row.password_hash === "string" ? row.password_hash : null,
      }
    );
  }

  public listAccounts(): AdminAccount[] {
    return this.db
      .prepare(
        `
      SELECT ${accountColumns} FROM dashboard_accounts ORDER BY role, username
    `,
      )
      .all()
      .map(toAccount);
  }

  public inviteStaff(
    actor: string,
    username: string,
    now: number,
  ): { id: string; enrollment: string } {
    return this.transaction(() => {
      const id = randomUUID();
      this.db
        .prepare(
          `
        INSERT INTO dashboard_accounts (id, username, role, state, created_at)
        VALUES (?, ?, 'staff', 'pending', ?)
      `,
        )
        .run(id, username, now);
      this.audit(actor, "account.invite", id, "success", now);
      return { id, enrollment: this.insertEnrollment(id, now) };
    });
  }

  public resetStaff(actor: string, id: string, now: number): string | undefined {
    return this.transaction(() => {
      const updated = this.db
        .prepare(
          `
        UPDATE dashboard_accounts SET state = 'pending', password_hash = NULL, discord_id = NULL
        WHERE id = ? AND role = 'staff'
      `,
        )
        .run(id);
      if (!updated.changes) return;
      this.revokeAccountSessions(id);
      this.audit(actor, "account.reset", id, "success", now);
      return this.insertEnrollment(id, now);
    });
  }

  public disableStaff(actor: string, id: string, now: number): boolean {
    return this.transaction(() => {
      const updated = this.db
        .prepare(
          `
        UPDATE dashboard_accounts SET state = 'disabled', password_hash = NULL, discord_id = NULL
        WHERE id = ? AND role = 'staff'
      `,
        )
        .run(id);
      if (!updated.changes) return false;
      this.revokeAccountSessions(id);
      this.db.prepare("DELETE FROM dashboard_enrollments WHERE account_id = ?").run(id);
      this.audit(actor, "account.disable", id, "success", now);
      return true;
    });
  }

  public hasEnrollment(enrollment: string, now: number): boolean {
    return Boolean(
      this.db
        .prepare(
          `
      SELECT 1 FROM dashboard_enrollments WHERE digest = ? AND expires_at > ?
    `,
        )
        .get(digestAdminSecret(enrollment), now),
    );
  }

  public activateStaff(enrollment: string, passwordHash: string, now: number): boolean {
    return this.transaction(() => {
      const row = this.db
        .prepare(
          `
        DELETE FROM dashboard_enrollments WHERE digest = ? AND expires_at > ?
        RETURNING account_id
      `,
        )
        .get(digestAdminSecret(enrollment), now);
      if (typeof row?.account_id !== "string") return false;
      const updated = this.db
        .prepare(
          `
        UPDATE dashboard_accounts SET state = 'active', password_hash = ?
        WHERE id = ? AND role = 'staff' AND state = 'pending'
      `,
        )
        .run(passwordHash, row.account_id);
      if (!updated.changes) return false;
      this.audit(row.account_id, "account.activate", row.account_id, "success", now);
      return true;
    });
  }

  public beginMfa(accountId: string, code: string, hmacKey: string, now: number): string {
    const challenge = newAdminSecret();
    const digest = digestAdminSecret(challenge);
    this.db
      .prepare(
        `
      INSERT INTO dashboard_mfa (digest, account_id, code_digest, expires_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET digest = excluded.digest, code_digest = excluded.code_digest,
        expires_at = excluded.expires_at, attempts = 0
    `,
      )
      .run(digest, accountId, digestAdminCode(hmacKey, digest, code), now + mfaLifetime);
    return challenge;
  }

  public discardMfa(challenge: string): void {
    this.db
      .prepare("DELETE FROM dashboard_mfa WHERE digest = ?")
      .run(digestAdminSecret(challenge));
  }

  public completeMfa(
    challenge: string,
    hmacKey: string,
    code: string,
    now: number,
  ): { secret: string; account: AdminAccount } | undefined {
    return this.transaction(() => {
      const digest = digestAdminSecret(challenge);
      const row = this.db
        .prepare(
          `
        UPDATE dashboard_mfa SET attempts = attempts + 1
        WHERE digest = ? AND expires_at > ? AND attempts < ?
        RETURNING account_id, code_digest
      `,
        )
        .get(digest, now, mfaAttempts);
      if (typeof row?.account_id !== "string" || !(row.code_digest instanceof Uint8Array))
        return;
      if (!timingSafeEqual(digestAdminCode(hmacKey, digest, code), row.code_digest))
        return;
      this.discardMfa(challenge);
      const account = this.db
        .prepare(
          `
        SELECT ${accountColumns} FROM dashboard_accounts
        WHERE id = ? AND state = 'active' AND role = 'root'
      `,
        )
        .get(row.account_id);
      if (!account) return;
      this.audit(row.account_id, "session.sign_in", row.account_id, "success", now);
      return {
        secret: this.issueSession(row.account_id, now, now),
        account: toAccount(account),
      };
    });
  }

  public issueSession(accountId: string, mfaAt: number | null, now: number): string {
    const secret = newAdminSecret();
    this.db.prepare("DELETE FROM dashboard_sessions WHERE expires_at <= ?").run(now);
    this.db
      .prepare(
        `
      INSERT INTO dashboard_sessions (digest, account_id, mfa_at, expires_at) VALUES (?, ?, ?, ?)
    `,
      )
      .run(digestAdminSecret(secret), accountId, mfaAt, now + sessionLifetime);
    return secret;
  }

  public readSession(secret: string, now: number): AdminPrincipal | undefined {
    const sessionDigest = digestAdminSecret(secret);
    const row = this.db
      .prepare(
        `
      SELECT a.*, s.mfa_at FROM dashboard_sessions s JOIN dashboard_accounts a ON a.id = s.account_id
      WHERE s.digest = ? AND s.expires_at > ? AND a.state = 'active'
    `,
      )
      .get(sessionDigest, now);
    return (
      row && {
        account: toAccount(row),
        mfaAt: typeof row.mfa_at === "number" ? row.mfa_at : null,
        sessionDigest,
      }
    );
  }

  public revokeSession(secret: string): void {
    this.db
      .prepare("DELETE FROM dashboard_sessions WHERE digest = ?")
      .run(digestAdminSecret(secret));
  }

  public isCurrentPrincipal(principal: AdminPrincipal, now: number): boolean {
    return Boolean(
      this.db
        .prepare(
          `
      SELECT 1 FROM dashboard_sessions s
      JOIN dashboard_accounts a ON a.id = s.account_id
      WHERE s.digest = ? AND s.expires_at > ?
        AND a.id = ? AND a.state = 'active' AND a.discord_id IS ?
    `,
        )
        .get(
          principal.sessionDigest,
          now,
          principal.account.id,
          principal.account.discordId,
        ),
    );
  }

  public setStaffDiscord(
    principal: AdminPrincipal,
    discordId: string | null,
    now: number,
  ): "updated" | "inactive" | "already_linked" {
    return this.transaction(() => {
      if (
        discordId !== null &&
        this.db
          .prepare("SELECT 1 FROM dashboard_accounts WHERE discord_id = ? AND id <> ?")
          .get(discordId, principal.account.id)
      )
        return "already_linked";

      const { changes } = this.db
        .prepare(
          `
        UPDATE dashboard_accounts SET discord_id = ?
        WHERE id = ? AND role = 'staff' AND state = 'active'
          AND EXISTS (SELECT 1 FROM dashboard_sessions s
            WHERE s.account_id = dashboard_accounts.id AND s.digest = ? AND s.expires_at > ?)
      `,
        )
        .run(discordId, principal.account.id, principal.sessionDigest, now);
      if (!changes) return "inactive";
      this.audit(
        principal.account.id,
        discordId === null ? "account.discord_unlink" : "account.discord_verify",
        principal.account.id,
        "success",
        now,
      );
      return "updated";
    });
  }

  public audit(
    actor: string | null,
    action: string,
    target: string,
    outcome: string,
    now: number,
  ): void {
    this.db
      .prepare(
        `
      INSERT INTO dashboard_audit (occurred_at, actor_id, action, target, outcome) VALUES (?, ?, ?, ?, ?)
    `,
      )
      .run(now, actor, action, target, outcome);
  }

  public getAudit(limit: number) {
    return this.db
      .prepare(
        `
      SELECT id, occurred_at AS occurredAt, actor_id AS actorId, action, target, outcome
      FROM dashboard_audit ORDER BY id DESC LIMIT ?
    `,
      )
      .all(limit);
  }

  private insertEnrollment(id: string, now: number): string {
    const enrollment = newAdminSecret();
    this.db
      .prepare(
        `
      INSERT INTO dashboard_enrollments (digest, account_id, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET digest = excluded.digest, expires_at = excluded.expires_at
    `,
      )
      .run(digestAdminSecret(enrollment), id, now + enrollmentLifetime);
    return enrollment;
  }

  private revokeAccountSessions(id: string): void {
    this.db.prepare("DELETE FROM dashboard_sessions WHERE account_id = ?").run(id);
    this.db.prepare("DELETE FROM dashboard_mfa WHERE account_id = ?").run(id);
  }

  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function toAccount(row: Record<string, unknown>): AdminAccount {
  return adminAccountSchema.parse({
    id: row.id,
    username: row.username,
    role: row.role,
    state: row.state,
    discordId: row.discord_id,
    createdAt: new Date(Number(row.created_at)).toISOString(),
  });
}
