import { once } from "node:events";
import {
  AdminAccessRoutes,
  AdminAccessService,
  AdminAccessStore,
  ActivityQueries,
  AdminHttpError,
  SqliteAdminStore,
  assertAdminRoot,
  createAdminServer,
  readAdminJson,
  writeAdminJson,
} from "@fullparty/admin";
import { memberCacheRefreshResultSchema } from "@fullparty/admin/schemas";
import { z } from "zod";
import { SqliteAnnouncementStore } from "../admin/announcements/store.js";
import { handleActivityRoutes } from "../admin/activityRoutes.js";
import { TracePayloadStore } from "../admin/tracePayloadStore.js";
import { BotBridgeClient } from "../admin/botBridgeClient.js";
import { BotLifecycle } from "../admin/botLifecycle.js";
import { SystemdBotSupervisor } from "../admin/botSupervisor.js";
import {
  openAdminAccessDatabase,
  parseDashboardConfig,
} from "../admin/dashboardConfig.js";
import { DiscordPairing } from "../admin/discordPairing.js";
import { handleDiscordPairingRoutes } from "../admin/discordPairingRoutes.js";
import { GuildProfileStore } from "../admin/guildProfileStore.js";
import { handleGuildWorkspaceRoutes } from "../admin/guildWorkspaceRoutes.js";
import { handleOperationalConfigurationRoutes } from "../admin/operationalConfigurationRoutes.js";
import { OperationalConfigurationStore } from "../admin/operationalConfigurationStore.js";
import { OperationalDiagnosticsService } from "../admin/operationalDiagnostics.js";
import { standaloneAnnouncements } from "../admin/standaloneAnnouncements.js";
import { handleTemplateRoutes } from "../admin/templateRoutes.js";
import { TemplateTestService } from "../admin/templateTestService.js";
import { TemplateTestStore } from "../admin/templateTestStore.js";
import { logQuerySchema, RuntimeLogArchive } from "../admin/logArchive.js";
import { openSqliteDatabase } from "../database/sqlite.js";
import { createLogger } from "../lib/logger.js";
import { MessageTemplateStore } from "../messageTemplates/store.js";
import { ApplicationResources } from "./resources.js";
import { readApplicationVersion, readReleaseRevision } from "./version.js";

const logger = createLogger();
const resources = new ApplicationResources(logger);

async function main(): Promise<void> {
  const config = parseDashboardConfig();
  const data = openSqliteDatabase(config.DATABASE_PATH);
  resources.add("dashboard telemetry", () => {
    data.close();
  });
  const telemetry = new SqliteAdminStore(data);
  const activity = new ActivityQueries(data);
  const tracePayloads = new TracePayloadStore(data);
  const profiles = new GuildProfileStore(data);
  const templates = new MessageTemplateStore(data);
  const pairing = new DiscordPairing(data);
  const accessDatabase = openAdminAccessDatabase(config.ADMIN_ACCESS_DATABASE_PATH);
  resources.add("dashboard accounts", () => {
    accessDatabase.close();
  });
  const accessStore = new AdminAccessStore(accessDatabase);
  const announcementStore = new SqliteAnnouncementStore(config.DATABASE_PATH);
  resources.add("announcement history", () => {
    announcementStore.close();
  });
  const bridge = new BotBridgeClient(
    config.ADMIN_BOT_BRIDGE_PORT,
    config.ADMIN_BOT_BRIDGE_SECRET,
  );
  const revision =
    (await readReleaseRevision(new URL("../../.release-revision", import.meta.url))) ??
    config.ADMIN_BUILD_REVISION ??
    null;
  const tests = new TemplateTestService(bridge, new TemplateTestStore(data), accessStore);
  const lifecycle = new BotLifecycle({
    database: accessDatabase,
    audit: accessStore,
    bridge,
    dashboard: {
      version: await readApplicationVersion(
        new URL("../../admin/package.json", import.meta.url),
      ),
      revision,
      startedAt: new Date().toISOString(),
    },
    supervisor:
      config.ADMIN_SYSTEMD_RESTART_ENABLED && process.platform === "linux"
        ? new SystemdBotSupervisor()
        : undefined,
  });
  const access = new AdminAccessService({
    store: accessStore,
    mfaKey: config.ADMIN_MFA_KEY,
    async deliverCode(discordId, code) {
      await bridge.call(
        { action: "root-code", discordId, code },
        z.object({ delivered: z.literal(true) }),
      );
    },
  });
  const logs = new RuntimeLogArchive(
    config.RUNTIME_LOG_DIRECTORY,
    config.RUNTIME_LOG_RETENTION_DAYS,
  );
  const operationalConfiguration = {
    store: new OperationalConfigurationStore(data),
    access: accessStore,
    lifecycle,
    logs,
    diagnostics: new OperationalDiagnosticsService(lifecycle, bridge),
  };
  const server = createAdminServer({
    access: new AdminAccessRoutes(access, config.ADMIN_ORIGIN),
    readiness: () => ({ ready: true, revision }),
    telemetry: {
      store: telemetry,
      createHealth: () => lifecycle.getHealth(),
      getUserDmQueues: () => lifecycle.queues(),
      refreshGuildRuntime: () => Promise.resolve(),
      guildOverview: () => profiles.counts(),
      redactDiagnostics: true,
      refreshMemberCache: () =>
        bridge.call({ action: "cache-refresh" }, memberCacheRefreshResultSchema),
      announcements: standaloneAnnouncements(bridge, announcementStore),
    },
    async operations(request, response, url, principal) {
      if (
        await handleOperationalConfigurationRoutes(
          request,
          response,
          url,
          principal,
          operationalConfiguration,
        )
      )
        return true;
      if (
        handleActivityRoutes(request, response, url, activity, tracePayloads, (id) => {
          accessStore.audit(
            principal.account.id,
            "trace.payload_read",
            String(id),
            "success",
            Date.now(),
          );
        })
      )
        return true;
      if (
        await handleGuildWorkspaceRoutes(request, response, url, principal, {
          profiles,
          telemetry,
          bridge,
          audit: accessStore,
        })
      )
        return true;
      if (
        await handleDiscordPairingRoutes(
          request,
          response,
          url,
          principal,
          pairing,
          accessStore,
        )
      )
        return true;
      if (
        await handleTemplateRoutes(request, response, url, principal, {
          store: templates,
          audit: accessStore,
          tests,
        })
      )
        return true;
      if (request.method === "GET" && url.pathname === "/admin/api/console") {
        const query = logQuerySchema.safeParse(Object.fromEntries(url.searchParams));
        if (!query.success)
          throw new AdminHttpError(
            400,
            "invalid_console_query",
            "Check the console filters.",
          );
        writeAdminJson(response, 200, { data: await logs.read(query.data) });
        return true;
      }
      if (request.method === "GET" && url.pathname === "/admin/api/system") {
        writeAdminJson(response, 200, { data: await lifecycle.getSystem() });
        return true;
      }
      if (request.method === "POST" && url.pathname === "/admin/api/system/restart") {
        const deny = () => {
          accessStore.audit(
            principal.account.id,
            "bot.restart",
            "bot",
            "denied",
            Date.now(),
          );
        };
        assertAdminRoot(principal, deny);
        if (principal.mfaAt === null || Date.now() - principal.mfaAt > 10 * 60_000) {
          deny();
          throw new AdminHttpError(
            403,
            "recent_mfa_required",
            "Sign in again before restarting the bot.",
          );
        }
        const { requestId } = await readAdminJson(
          request,
          z.object({
            requestId: z.uuid(),
            confirm: z.literal(true),
          }),
        );
        if (!accessStore.isCurrentPrincipal(principal, Date.now()))
          throw new AdminHttpError(
            401,
            "session_expired",
            "Sign in again before restarting the bot.",
          );
        writeAdminJson(response, 202, {
          data: await lifecycle.restart(principal.account.id, requestId),
        });
        return true;
      }
      return false;
    },
    onError: () => {
      logger.error("An unexpected dashboard request failed.");
    },
  });
  server.listen(config.ADMIN_HTTP_PORT, "127.0.0.1");
  await once(server, "listening");
  resources.add(
    "dashboard HTTP server",
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        }),
      ),
  );
  logger.info("FullParty dashboard is listening.", { port: config.ADMIN_HTTP_PORT });
}

try {
  await main();
  const close = () => {
    void resources.close().catch(() => {
      logger.error("Dashboard shutdown failed.");
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", close);
  process.once("SIGINT", close);
} catch (error) {
  logger.error("Dashboard startup failed.", {
    ...(error instanceof z.ZodError
      ? { invalidFields: error.issues.map((issue) => issue.path.join(".")) }
      : { errorName: error instanceof Error ? error.name : "unknown" }),
  });
  await resources.close().catch(() => undefined);
  process.exitCode = 1;
}
