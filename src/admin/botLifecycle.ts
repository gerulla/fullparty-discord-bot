import type { DatabaseSync } from "node:sqlite";
import { AdminHttpError, type AdminAccessStore } from "@fullparty/admin";
import type {
  AdminSystemSnapshot,
  HealthSnapshot,
  UserDmQueueSnapshot,
} from "@fullparty/admin/contracts";
import { botRestartSchema } from "@fullparty/admin/schemas";
import { BotBridgeUnavailable, type BotBridgeClient } from "./botBridgeClient.js";
import { botBridgeStatusSchema, type BotBridgeStatus } from "./botBridgeContracts.js";
import { BotDeploymentInProgress, type BotSupervisor } from "./botSupervisor.js";

type RestartRow = {
  id: string;
  actor_id: string;
  previous_instance_id: string | null;
  state: "pending" | "failed" | "completed";
  requested_at: number;
  finished_at: number | null;
  reason: string | null;
};

type BotLifecycleOptions = {
  database: DatabaseSync;
  audit: Pick<AdminAccessStore, "audit">;
  bridge: Pick<BotBridgeClient, "call">;
  dashboard: AdminSystemSnapshot["dashboard"];
  supervisor?: BotSupervisor | undefined;
  now?: () => number;
};

export class BotLifecycle {
  private readonly now: () => number;
  private lastStatus: BotBridgeStatus | undefined;
  private lastSeenAt: number | undefined;
  private lastCheckAt = -Infinity;
  private observation: Promise<AdminSystemSnapshot["bot"]> | undefined;

  public constructor(private readonly options: BotLifecycleOptions) {
    this.now = options.now ?? Date.now;
    options.database.exec(`
      CREATE TABLE IF NOT EXISTS dashboard_restarts (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        previous_instance_id TEXT,
        state TEXT NOT NULL CHECK (state IN ('pending', 'completed', 'failed')),
        requested_at INTEGER NOT NULL,
        finished_at INTEGER,
        reason TEXT
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS dashboard_one_active_restart
        ON dashboard_restarts(state) WHERE state = 'pending';
    `);
  }

  public async getSystem(): Promise<AdminSystemSnapshot> {
    const bot = await this.observe();
    const restart = this.latestRestart();
    return {
      bot,
      dashboard: this.options.dashboard,
      restart: restart
        ? botRestartSchema.parse({
            id: restart.id,
            state: restart.state,
            requestedAt: new Date(restart.requested_at).toISOString(),
            finishedAt:
              restart.finished_at === null
                ? null
                : new Date(restart.finished_at).toISOString(),
            reason: restart.reason,
          })
        : null,
      restartEnabled: Boolean(this.options.supervisor),
    };
  }

  public async getHealth(): Promise<HealthSnapshot> {
    const bot = await this.observe();
    if (bot.state === "online" && this.lastStatus) return this.lastStatus.health;
    const ok = bot.state === "starting" || bot.state === "unknown";
    return {
      checks: {
        bot_runtime: {
          ok,
          status: ok ? "degraded" : "unhealthy",
          reason:
            bot.detail ??
            (bot.state === "starting"
              ? "The bot is starting and has not passed readiness."
              : "The dashboard is running, but the bot is offline."),
        },
      },
      ok,
      status: ok ? "degraded" : "unhealthy",
      timestamp: new Date(this.now()).toISOString(),
      uptime_seconds: 0,
    };
  }

  public queues(): UserDmQueueSnapshot[] {
    return this.lastSeenAt !== undefined && this.now() - this.lastSeenAt <= 5_000
      ? (this.lastStatus?.dmQueues ?? [])
      : [];
  }

  public async restart(actor: string, id: string): Promise<AdminSystemSnapshot> {
    const supervisor = this.options.supervisor;
    if (!supervisor)
      throw new AdminHttpError(
        503,
        "restart_disabled",
        "Bot restart is not configured on this host.",
      );
    await this.observe();
    const now = this.now();
    const existing = this.options.database
      .prepare("SELECT id FROM dashboard_restarts WHERE id = ?")
      .get(id);
    if (existing) return this.getSystem();
    const latest = this.latestRestart();
    if (latest?.state === "pending" || (latest && now - latest.requested_at < 30_000)) {
      throw new AdminHttpError(
        409,
        "restart_busy",
        "A recent restart is still in progress or cooling down.",
      );
    }
    this.options.database.exec("BEGIN IMMEDIATE");
    try {
      this.options.database
        .prepare(
          `
        INSERT INTO dashboard_restarts (id, actor_id, previous_instance_id, state, requested_at)
        VALUES (?, ?, ?, 'pending', ?)
      `,
        )
        .run(id, actor, this.lastStatus?.instanceId ?? null, now);
      this.options.audit.audit(actor, "bot.restart", id, "requested", now);
      this.options.database.exec("COMMIT");
    } catch (error) {
      this.options.database.exec("ROLLBACK");
      throw error;
    }
    try {
      await supervisor.restart();
    } catch (error) {
      const active = this.latestRestart();
      if (active?.id === id)
        this.finish(
          active,
          "failed",
          error instanceof BotDeploymentInProgress
            ? "A release is being deployed. Try again after deployment finishes."
            : "The supervisor did not accept the restart.",
        );
    }
    this.lastCheckAt = -Infinity;
    return this.getSystem();
  }

  private observe(): Promise<AdminSystemSnapshot["bot"]> {
    if (this.observation && this.now() - this.lastCheckAt < 1_500)
      return this.observation;
    this.lastCheckAt = this.now();
    this.observation = this.check();
    return this.observation;
  }

  private async check(): Promise<AdminSystemSnapshot["bot"]> {
    let status: BotBridgeStatus | undefined;
    let refused = false;
    try {
      status = await this.options.bridge.call(
        { action: "status" },
        botBridgeStatusSchema,
        1_500,
      );
      this.lastStatus = status;
      this.lastSeenAt = this.now();
    } catch (error) {
      refused = error instanceof BotBridgeUnavailable && error.connectionRefused;
    }
    const supervisorState = status?.ready
      ? undefined
      : await this.options.supervisor?.state();
    const now = this.now();
    let restart = this.latestRestart();
    if (restart?.state === "pending") {
      if (
        status?.ready &&
        status.instanceId !== restart.previous_instance_id &&
        Date.parse(status.startedAt) >= restart.requested_at - 1_000
      ) {
        this.finish(restart, "completed", null);
      } else if (supervisorState === "failed" || now - restart.requested_at > 90_000) {
        this.finish(restart, "failed", "The new bot process did not become ready.");
      }
      restart = this.latestRestart();
    }
    const state =
      restart?.state === "pending" ||
      (status && !status.ready) ||
      supervisorState === "starting"
        ? "starting"
        : status?.ready
          ? "online"
          : supervisorState === "failed" ||
              supervisorState === "stopped" ||
              (refused && !this.options.supervisor)
            ? "offline"
            : "unknown";
    return {
      state,
      version: this.lastStatus?.version ?? null,
      revision: this.lastStatus?.revision ?? null,
      instanceId: this.lastStatus?.instanceId ?? null,
      startedAt: this.lastStatus?.startedAt ?? null,
      lastSeenAt:
        this.lastSeenAt === undefined ? null : new Date(this.lastSeenAt).toISOString(),
      detail:
        state === "unknown"
          ? "The dashboard could not verify the bot's current state."
          : (restart?.reason ?? null),
    };
  }

  private latestRestart(): RestartRow | undefined {
    return this.options.database
      .prepare("SELECT * FROM dashboard_restarts ORDER BY rowid DESC LIMIT 1")
      .get() as RestartRow | undefined;
  }

  private finish(
    row: RestartRow,
    state: "completed" | "failed",
    reason: string | null,
  ): void {
    const now = this.now();
    const updated = this.options.database
      .prepare(
        `
      UPDATE dashboard_restarts SET state = ?, finished_at = ?, reason = ?
      WHERE id = ? AND state = 'pending'
    `,
      )
      .run(state, now, reason, row.id);
    if (updated.changes)
      this.options.audit.audit(row.actor_id, "bot.restart", row.id, state, now);
  }
}
