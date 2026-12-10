import { performance } from "node:perf_hooks";
import type { HealthSnapshot, OperationalDiagnostics } from "@fullparty/admin/contracts";
import { operationalDiagnosticsSchema } from "@fullparty/admin/schemas";
import type { BotBridgeClient } from "./botBridgeClient.js";
import type { BotLifecycle } from "./botLifecycle.js";

type Check = OperationalDiagnostics["checks"][number];
const checkSchema = operationalDiagnosticsSchema.shape.checks.element;

export async function probeFullParty(
  websiteBaseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<Check> {
  const started = performance.now();
  const signal = AbortSignal.timeout(4_000);
  const result = (status: Check["status"], detail: string): Check => ({
    key: "fullparty",
    status,
    detail,
    latencyMs: Math.round(performance.now() - started),
  });
  try {
    // Laravel's public health route is at the web origin, not under the bot API prefix.
    const url = new URL("/up", new URL(websiteBaseUrl).origin);
    const response = await fetcher(url, { method: "GET", redirect: "manual", signal });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok)
      return result(
        "failed",
        `The FullParty website health check returned HTTP ${String(response.status)}.`,
      );
    return result(
      "ok",
      "The FullParty website is reachable. This check does not verify API credentials.",
    );
  } catch {
    if (signal.aborted)
      return result(
        "failed",
        "The FullParty website did not respond within four seconds.",
      );
    return result("failed", "Unable to reach the FullParty website health endpoint.");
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
