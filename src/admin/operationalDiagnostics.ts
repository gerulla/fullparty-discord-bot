import { performance } from "node:perf_hooks";
import type { HealthSnapshot, OperationalDiagnostics } from "@fullparty/admin/contracts";
import { operationalDiagnosticsSchema } from "@fullparty/admin/schemas";
import {
  FullpartyApiError,
  FullpartyTransportError,
  type FullpartyApi,
} from "../fullparty/client.js";
import type { BotBridgeClient } from "./botBridgeClient.js";
import type { BotLifecycle } from "./botLifecycle.js";

type Check = OperationalDiagnostics["checks"][number];
const checkSchema = operationalDiagnosticsSchema.shape.checks.element;

export async function probeFullParty(
  fullparty: Pick<FullpartyApi, "health">,
): Promise<Check> {
  const started = performance.now();
  const result = (status: Check["status"], detail: string): Check => ({
    key: "fullparty",
    status,
    detail,
    latencyMs: Math.round(performance.now() - started),
  });
  try {
    const body = await fullparty.health(AbortSignal.timeout(4_000));
    const status = body?.status?.toLowerCase();
    if (status === "unhealthy" || status === "down" || status === "error")
      return result("failed", "The FullParty health endpoint reports an outage.");
    if (status === "degraded")
      return result("warning", "The FullParty health endpoint reports degraded service.");
    return result(
      "ok",
      "The configured FullParty health endpoint responded successfully.",
    );
  } catch (error) {
    if (error instanceof FullpartyApiError)
      return result(
        "failed",
        `The configured health endpoint returned HTTP ${String(error.status)}.`,
      );
    if (error instanceof FullpartyTransportError && error.code === "timeout")
      return result(
        "failed",
        "The FullParty health endpoint did not respond within four seconds.",
      );
    return result("failed", "Unable to verify the configured FullParty health endpoint.");
  }
}

export class OperationalDiagnosticsService {
  private cached: { result: OperationalDiagnostics; until: number } | undefined;
  private active: Promise<OperationalDiagnostics> | undefined;

  public constructor(
    private readonly lifecycle: Pick<BotLifecycle, "getHealth">,
    private readonly bridge: Pick<BotBridgeClient, "call">,
    private readonly now: () => number = Date.now,
  ) {}

  public run(): Promise<OperationalDiagnostics> {
    if (this.cached && this.now() < this.cached.until)
      return Promise.resolve(this.cached.result);
    this.active ??= this.inspect()
      .then((result) => {
        this.cached = { result, until: this.now() + 30_000 };
        return result;
      })
      .finally(() => {
        this.active = undefined;
      });
    return this.active;
  }

  private async inspect(): Promise<OperationalDiagnostics> {
    const health = await this.lifecycle.getHealth();
    const discord = health.checks.discord;
    const ping = metric(discord?.ping_ms);
    const fullparty = await (discord?.ready
      ? this.bridge
          .call({ action: "configuration-fullparty-check" }, checkSchema, 5_000)
          .then((result) =>
            result.key === "fullparty" ? result : unavailable("fullparty"),
          )
          .catch(() => unavailable("fullparty"))
      : Promise.resolve(unavailable("fullparty")));
    return {
      checkedAt: new Date(this.now()).toISOString(),
      checks: [
        !discord
          ? unavailable("discord")
          : {
              key: "discord",
              status: discord.ready ? "ok" : "failed",
              detail: discord.ready
                ? "The Discord gateway is ready."
                : "The Discord gateway is not ready.",
              latencyMs: ping,
            },
        fullparty,
        fromHealth("guild_cache", health.checks.guild_member_cache, [
          ["cachedGuildCount", "cached"],
          ["staleGuildCount", "stale"],
          ["failedGuildCount", "failed"],
        ]),
        fromHealth("automation_queue", health.checks.guild_automation_queue, [
          ["queued", "queued"],
          ["processing", "processing"],
          ["stuckProcessing", "stuck"],
          ["failedLastWindow", "recent failures"],
        ]),
      ],
    };
  }
}

function unavailable(
  key: Check["key"],
  detail = "No current result is available from the bot.",
): Check {
  return { key, status: "unavailable", detail, latencyMs: null };
}

function metric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function fromHealth(
  key: Check["key"],
  record: HealthSnapshot["checks"][string] | undefined,
  fields: readonly (readonly [string, string])[],
): Check {
  if (!record) return unavailable(key);
  if (record.status === "not_configured")
    return unavailable(key, "This worker is not configured.");
  const metrics = fields.flatMap(([field, label]) => {
    const count = metric(record[field]);
    return count === null ? [] : [`${String(count)} ${label}`];
  });
  return {
    key,
    status:
      record.status === "healthy"
        ? "ok"
        : record.status === "degraded"
          ? "warning"
          : "failed",
    detail: metrics.length
      ? `${metrics.join(", ")}.`
      : "The worker reported its current status.",
    latencyMs: null,
  };
}
