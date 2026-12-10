import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  HealthIssue as AdminHealthIssue,
  DashboardResponse,
  UserDmQueueSummary,
} from "../shared/contracts.js";
import type { AdminApiOptions } from "./ports.js";
import { handleAnnouncementsRequest } from "./announcementsApi.js";
import { sanitizeOperationalText } from "./operationalRedaction.js";
export type { AdminApiOptions } from "./ports.js";

export async function handleAdminApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  options: AdminApiOptions,
): Promise<boolean> {
  if (url.pathname !== "/admin/api" && !url.pathname.startsWith("/admin/api/")) {
    return false;
  }

  if (request.method !== "GET" && request.method !== "POST") {
    sendJson(response, 405, {
      error: "method_not_allowed",
      message: "Admin API only supports GET and selected POST requests right now.",
    });
    return true;
  }

  if (!options.store || !options.adminApiToken) {
    sendJson(response, 503, {
      error: "admin_api_disabled",
      message: "Admin API is not configured.",
    });
    return true;
  }

  if (!isAuthorized(request, options.adminApiToken)) {
    sendJson(response, 401, {
      error: "unauthorized",
      message: "Admin API token is required.",
    });
    return true;
  }

  return handleAuthorizedAdminApiRequest(request, response, url, options);
}

export async function handleAuthorizedAdminApiRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  options: Omit<AdminApiOptions, "adminApiToken">,
): Promise<boolean> {
  const store = options.store;
  if (!store) {
    sendJson(response, 503, {
      error: "telemetry_unavailable",
      message: "Dashboard telemetry is not available.",
    });
    return true;
  }
  if (request.method !== "GET" && request.method !== "POST") {
    sendJson(response, 405, {
      error: "method_not_allowed",
      message: "Method not allowed.",
    });
    return true;
  }
  if (await handleAnnouncementsRequest(request, response, url, options.announcements))
    return true;

  if (
    request.method === "GET" &&
    ["/admin/api/summary", "/admin/api/metrics", "/admin/api/guilds"].includes(
      url.pathname,
    )
  ) {
    await options.refreshGuildRuntime();
  }

  if (request.method === "POST") {
    if (url.pathname === "/admin/api/guild-member-cache/refresh") {
      if (!options.refreshMemberCache) {
        sendJson(response, 503, {
          error: "guild_member_cache_scheduler_unavailable",
          message: "Guild member cache scheduler is not configured.",
        });
        return true;
      }

      const result = await options.refreshMemberCache();

      sendJson(response, 202, {
        data: result,
      });
      return true;
    }

    sendJson(response, 404, {
      error: "not_found",
      message: "Admin API route not found.",
    });
    return true;
  }

  const limit = getLimit(url);

  if (url.pathname === "/admin/api/summary") {
    const [health, telemetry, guildAutomationQueue] = await Promise.all([
      options.createHealth(),
      store.getSummary(),
      store.getQueueSummary(),
    ]);

    sendJson(response, 200, {
      health,
      queue: {
        guildAutomation: guildAutomationQueue,
        userDms: createUserDmQueueSummary(options),
      },
      telemetry,
    });
    return true;
  }

  if (url.pathname === "/admin/api/events") {
    const records = await store.getEvents(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({ ...row, discordUserId: null }))
        : records,
    });
    return true;
  }

  if (url.pathname === "/admin/api/dms") {
    const records = await store.getDmDeliveries(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({
            ...row,
            discordUserId: "redacted",
            errorMessage: safeText(row.errorMessage),
          }))
        : records,
      queues: options.redactDiagnostics ? [] : options.getUserDmQueues(),
    });
    return true;
  }

  if (url.pathname === "/admin/api/commands") {
    const records = await store.getCommandUsages(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({ ...row, discordUserId: null }))
        : records,
    });
    return true;
  }

  if (url.pathname === "/admin/api/guild-messages") {
    const records = await store.getGuildMessages(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({ ...row, errorMessage: safeText(row.errorMessage) }))
        : records,
    });
    return true;
  }

  if (url.pathname === "/admin/api/guilds") {
    sendJson(response, 200, {
      data: await store.getGuilds(),
    });
    return true;
  }

  if (url.pathname === "/admin/api/automation") {
    const records = await store.getAutomationRuns(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({ ...row, result: null }))
        : records,
    });
    return true;
  }

  if (url.pathname === "/admin/api/failures") {
    const records = await store.getFailures(limit);
    sendJson(response, 200, {
      data: options.redactDiagnostics
        ? records.map((row) => ({
            ...row,
            discordUserId: null,
            details: null,
            message: sanitizeOperationalText(row.message),
          }))
        : records,
    });
    return true;
  }

  if (url.pathname === "/admin/api/logs") {
    const logLimit = getLogLimit(url);

    sendJson(response, 200, {
      data: options.runtimeLogs?.getEntries(logLimit) ?? [],
      meta: {
        ...options.runtimeLogs?.getPersistenceInfo(),
        limit: logLimit,
        maxLines: options.runtimeLogs?.getMaxLines() ?? 10_000,
        totalBuffered: options.runtimeLogs?.getTotalBuffered() ?? 0,
      },
    });
    return true;
  }

  if (url.pathname === "/admin/api/metrics") {
    const [health, metrics, guildDashboards, guildAutomationQueue, recentFailures] =
      await Promise.all([
        options.createHealth(),
        store.getDashboardMetrics(),
        options.guildOverview ? Promise.resolve([]) : store.getGuildDashboards(),
        store.getQueueSummary(),
        options.redactDiagnostics ? Promise.resolve([]) : store.getFailures(50),
      ]);
    const guilds = guildDashboards.map((guildDashboard) => guildDashboard.guild);

    sendJson(response, 200, {
      data: {
        diagnostics: {
          healthIssues: createHealthIssues(health),
          recentFailures,
        },
        guilds: {
          details: guildDashboards,
          records: guilds,
          ...(options.guildOverview?.() ?? {
            linked: guilds.filter((guild) => guild.linked).length,
            total: guilds.length,
            unavailable: guilds.filter((guild) => guild.unavailable).length,
          }),
        },
        health,
        metrics,
        queue: {
          guildAutomation: guildAutomationQueue,
          userDms: createUserDmQueueSummary(options),
        },
      },
    } satisfies DashboardResponse);
    return true;
  }

  if (url.pathname === "/admin/api/queues") {
    const guildAutomationQueue = await store.getQueueSummary();

    sendJson(response, 200, {
      data: {
        guildAutomation: guildAutomationQueue,
        userDms: createUserDmQueueSummary(options),
      },
    });
    return true;
  }

  sendJson(response, 404, {
    error: "not_found",
    message: "Admin API route not found.",
  });
  return true;
}

function createHealthIssues(health: Record<string, unknown>): AdminHealthIssue[] {
  const checks = isRecord(health.checks) ? health.checks : {};

  return Object.entries(checks).flatMap(([checkName, checkValue]) => {
    if (!isRecord(checkValue)) {
      return [];
    }

    const status = getStringProperty(checkValue, "status") ?? "unknown";

    if (status === "healthy" || status === "not_configured") {
      return [];
    }

    return [
      {
        check: checkName,
        details: checkValue,
        occurredAt: getIssueOccurredAt(checkName, checkValue),
        reason: getHealthIssueReason(checkName, checkValue, status),
        severity: status === "unhealthy" ? "error" : "warn",
        status,
      },
    ];
  });
}

function getIssueOccurredAt(
  checkName: string,
  check: Record<string, unknown>,
): string | null {
  if (checkName === "recent_failures") {
    return getStringProperty(check, "lastFailureAt") ?? null;
  }

  return (
    getStringProperty(check, "last_failure_at") ??
    getStringProperty(check, "updatedAt") ??
    getStringProperty(check, "updated_at") ??
    null
  );
}

function getHealthIssueReason(
  checkName: string,
  check: Record<string, unknown>,
  status: string,
): string {
  if (checkName === "bot_runtime") {
    return getStringProperty(check, "reason") ?? "The Discord bot is not ready.";
  }
  if (checkName === "discord") {
    const pingMs = getNumberProperty(check, "ping_ms");

    return pingMs === null
      ? "Discord client is not ready, so gateway actions may fail."
      : `Discord client is reporting ${status} with ${String(pingMs)}ms gateway ping.`;
  }

  if (checkName === "recent_failures") {
    const errorCount = getNumberProperty(check, "errorCount") ?? 0;
    const warnCount = getNumberProperty(check, "warnCount") ?? 0;
    const windowSeconds = getNumberProperty(check, "windowSeconds") ?? 0;
    const unhealthyErrorThreshold =
      getNumberProperty(check, "unhealthyErrorThreshold") ?? 0;
    const summary =
      errorCount > 0 && warnCount > 0
        ? `${String(errorCount)} error(s) and ${String(warnCount)} warning(s)`
        : errorCount > 0
          ? `${String(errorCount)} error(s)`
          : `${String(warnCount)} warning(s)`;
    const threshold =
      unhealthyErrorThreshold > 0
        ? ` The unhealthy threshold is ${String(unhealthyErrorThreshold)} recent error(s).`
        : "";

    return `${summary} affected health in the last ${formatSeconds(windowSeconds)}.${threshold}`;
  }

  if (checkName === "guild_automation_queue") {
    const failedLastWindow = getNumberProperty(check, "failedLastWindow") ?? 0;
    const oldestQueuedSeconds = getNumberProperty(check, "oldestQueuedSeconds");
    const stuckProcessing = getNumberProperty(check, "stuckProcessing") ?? 0;
    const queued = getNumberProperty(check, "queued") ?? 0;

    if (stuckProcessing > 0) {
      return `${String(stuckProcessing)} guild automation job(s) are stuck processing.`;
    }

    if (failedLastWindow > 0) {
      return `${String(failedLastWindow)} guild automation job(s) failed in the recent health window.`;
    }

    if (oldestQueuedSeconds !== null) {
      return `The oldest queued guild automation job has waited ${formatSeconds(oldestQueuedSeconds)}.`;
    }

    return `${String(queued)} guild automation job(s) are queued.`;
  }

  if (checkName === "guild_member_cache") {
    const failedGuildCount = getNumberProperty(check, "failedGuildCount") ?? 0;
    const staleGuildCount = getNumberProperty(check, "staleGuildCount") ?? 0;
    const oldestCacheAgeSeconds = getNumberProperty(check, "oldestCacheAgeSeconds");
    const running = check.running;

    if (running === false) {
      return "Guild member cache scheduler is not running.";
    }

    if (failedGuildCount > 0) {
      return `${String(failedGuildCount)} linked guild member cache refresh(es) failed.`;
    }

    if (staleGuildCount > 0) {
      const age =
        oldestCacheAgeSeconds === null
          ? ""
          : ` Oldest cache age is ${formatSeconds(oldestCacheAgeSeconds)}.`;

      return `${String(staleGuildCount)} linked guild member cache(s) are stale.${age}`;
    }
  }

  return `${humanizeKey(checkName)} is ${status}.`;
}

function createUserDmQueueSummary(options: AdminApiOptions): UserDmQueueSummary {
  const queues = options.getUserDmQueues();

  return {
    cooldownUsers: queues.filter(
      (queue) => queue.sentInWindow > 0 || queue.nextAttemptAt !== null,
    ).length,
    queuedMessages: queues.reduce((total, queue) => total + queue.queueLength, 0),
    queuedUsers: queues.filter((queue) => queue.queueLength > 0).length,
    queues: options.redactDiagnostics ? [] : queues,
  };
}

function safeText(value: string | null): string | null {
  return value === null ? null : sanitizeOperationalText(value);
}

function getLimit(url: URL): number {
  const value = Number(url.searchParams.get("limit") ?? "100");

  return Number.isFinite(value) ? Math.max(1, Math.min(500, Math.floor(value))) : 100;
}

function getLogLimit(url: URL): number {
  const value = Number(url.searchParams.get("limit") ?? "10000");

  return Number.isFinite(value)
    ? Math.max(1, Math.min(10_000, Math.floor(value)))
    : 10_000;
}

function isAuthorized(request: IncomingMessage, expectedToken: string): boolean {
  const authorization = request.headers.authorization;
  const bearerToken = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
  const adminToken = getSingleHeader(request, "x-admin-token");
  const providedToken = bearerToken ?? adminToken;

  return providedToken ? timingSafeStringEqual(providedToken, expectedToken) : false;
}

function timingSafeStringEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return (
    leftBuffer.byteLength === rightBuffer.byteLength &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function getSingleHeader(request: IncomingMessage, header: string): string | undefined {
  const value = request.headers[header];

  if (Array.isArray(value)) {
    return value.at(0);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getStringProperty(
  record: Record<string, unknown>,
  property: string,
): string | undefined {
  const value = record[property];

  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function getNumberProperty(
  record: Record<string, unknown>,
  property: string,
): number | null {
  const value = record[property];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatSeconds(value: number): string {
  if (value < 60) {
    return `${String(value)}s`;
  }

  if (value < 3600) {
    return `${String(Math.round(value / 60))}m`;
  }

  return `${String(Math.round(value / 3600))}h`;
}

function humanizeKey(value: string): string {
  return value
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);

  response.writeHead(statusCode, {
    "content-length": Buffer.byteLength(payload),
    "content-type": "application/json; charset=utf-8",
  });
  response.end(payload);
}
