import { SqliteAdminStore, createAdminApiToken } from "@fullparty/admin";
import { AnnouncementService } from "../admin/announcements/service.js";
import { SqliteAnnouncementStore } from "../admin/announcements/store.js";
import { createBotBridgeServer } from "../admin/botBridgeServer.js";
import { captureTracePayload } from "../admin/captureTracePayload.js";
import { DiscordPairing } from "../admin/discordPairing.js";
import { GuildInventoryService } from "../admin/guildInventory.js";
import { GuildProfileStore } from "../admin/guildProfileStore.js";
import { captureGuildRuntime } from "../admin/integration.js";
import { GuildMemberDirectoryService } from "../admin/memberDirectory.js";
import { OperationalConfigurationStore } from "../admin/operationalConfigurationStore.js";
import { TracePayloadStore } from "../admin/tracePayloadStore.js";
import {
  operationalHost,
  OperationalRuntimeControl,
} from "../admin/operationalRuntime.js";
import type { BotContext } from "../bot/context.js";
import { createBotClient } from "../bot/createClient.js";
import type { parseConfig } from "../config/env.js";
import { openSqliteDatabase } from "../database/sqlite.js";
import { deliverStoredDm } from "../dm/deliveryService.js";
import { SqliteDmQueueStore } from "../dm/queueStore.js";
import { UserDmRateLimiter } from "../dm/userDmRateLimiter.js";
import { FullpartyApiClient } from "../fullparty/client.js";
import { GuildAutomationService } from "../guildAutomation/automationService.js";
import { SqliteGuildRunReminderQueue } from "../guildAutomation/runReminderQueue.js";
import { SqliteGuildRunRoleStore } from "../guildAutomation/runRoleStore.js";
import { GuildMemberCacheScheduler } from "../guildMembership/memberCacheScheduler.js";
import { SqliteGuildMemberCacheStore } from "../guildMembership/memberCacheStore.js";
import { SqliteGuildSettingsStore } from "../guildSettings/store.js";
import { SqliteGuildScheduleStore } from "../guildSchedule/store.js";
import { GuildSchedulePublisher } from "../guildSchedule/publisher.js";
import { GuildScheduleScheduler } from "../guildSchedule/scheduler.js";
import { SqliteFailureReporter } from "../health/failureReporter.js";
import { startWebhookServer, stopWebhookServer } from "../http/server.js";
import { createLogger, type Logger } from "../lib/logger.js";
import type { RuntimeLogBuffer } from "../lib/runtimeLogBuffer.js";
import { TemplatePresentation } from "../messageTemplates/presentation.js";
import type { TemplateRevisionPlan } from "../messageTemplates/revisions.js";
import { MessageTemplateStore } from "../messageTemplates/store.js";
import { hookOutput, scheduleTemplateKeys } from "../messageTemplates/webhookKeys.js";
import { LatestPayloadStore } from "../payloads/latestPayloadStore.js";
import { ApplicationResources } from "./resources.js";
import { readApplicationVersion, readReleaseRevision } from "./version.js";

export async function startApplication(
  config: ReturnType<typeof parseConfig>,
  startupLogger: Logger,
  runtimeLogs: RuntimeLogBuffer,
): Promise<{ context: BotContext; stop(): Promise<void> }> {
  let logger = startupLogger;
  const resources = new ApplicationResources(logger);
  try {
    const bridgeSecret = config.ADMIN_BOT_BRIDGE_SECRET;
    const adminToken = bridgeSecret
      ? undefined
      : createAdminApiToken(config.ADMIN_API_TOKEN);
    if (adminToken) {
      logger.info("Legacy admin API token is ready.", {
        source: adminToken.source,
        rotatesOnRestart: adminToken.source === "generated",
      });
    }
    const failureReporter = new SqliteFailureReporter({
      databasePath: config.DATABASE_PATH,
      logFilePath: config.BOT_FAILURE_LOG_PATH,
    });
    resources.add("failure reporter", () => {
      failureReporter.close();
    });
    const guildSettings = new SqliteGuildSettingsStore(config.DATABASE_PATH);
    resources.add("guild settings", () => {
      guildSettings.close();
    });
    const guildMemberCache = new SqliteGuildMemberCacheStore(config.DATABASE_PATH);
    resources.add("member cache", () => {
      guildMemberCache.close();
    });
    const adminDatabase = openSqliteDatabase(config.DATABASE_PATH);
    resources.add("admin database", () => {
      adminDatabase.close();
    });
    const adminStore = new SqliteAdminStore(adminDatabase);
    const tracePayloads = bridgeSecret ? new TracePayloadStore(adminDatabase) : undefined;
    if (tracePayloads) {
      const prune = () => {
        try {
          tracePayloads.prune();
        } catch {
          logger.warn("Unable to prune the trace payload archive.");
        }
      };
      prune();
      const timer = setInterval(prune, 60 * 60_000);
      timer.unref();
      resources.add("trace payload retention", () => {
        clearInterval(timer);
      });
    }
    const hostPolicy = operationalHost(config);
    const operational = bridgeSecret
      ? new OperationalRuntimeControl(
          new OperationalConfigurationStore(adminDatabase),
          hostPolicy,
          startupLogger,
        )
      : undefined;
    const activePolicy = operational?.startup ?? hostPolicy.defaults;
    if (operational) {
      logger = createLogger(() => operational.logLevel());
      resources.add("operational log policy", () => {
        operational.stop();
      });
    }
    const announcementStore = new SqliteAnnouncementStore(config.DATABASE_PATH);
    resources.add("announcement database", () => {
      announcementStore.close();
    });
    const guildRunRoles = new SqliteGuildRunRoleStore(config.DATABASE_PATH);
    resources.add("run roles", () => {
      guildRunRoles.close();
    });
    const dmStore = new SqliteDmQueueStore(config.DATABASE_PATH);
    resources.add("DM database", () => {
      dmStore.close();
    });
    const userDmRateLimiter = new UserDmRateLimiter({
      store: dmStore,
      startPaused: true,
      failureReporter,
      limit: activePolicy.dmLimit,
      logger,
      windowMs: activePolicy.dmWindowMs,
    });
    const messageTemplates = new TemplatePresentation(
      new MessageTemplateStore(adminDatabase),
      logger,
    );
    const guildScheduleStore = new SqliteGuildScheduleStore(config.DATABASE_PATH, () =>
      messageTemplates.capture(scheduleTemplateKeys),
    );
    resources.add("schedule store", () => {
      guildScheduleStore.close();
    });
    const context: BotContext = {
      discordPairing: bridgeSecret ? new DiscordPairing(adminDatabase) : undefined,
      adminApiToken: adminToken?.value,
      adminStore,
      developmentJsonEnabled: config.DEV_JSON_ENABLED,
      failureReporter,
      guildSettings,
      guildScheduleStore,
      guildMemberCache,
      guildRunRoles,
      userDmRateLimiter,
      fullparty: new FullpartyApiClient({
        baseUrl: config.FULLPARTY_API_BASE_URL,
        ...(config.FULLPARTY_API_TOKEN ? { apiToken: config.FULLPARTY_API_TOKEN } : {}),
        ...(tracePayloads
          ? {
              capture: (source, label, value) => {
                captureTracePayload({ tracePayloads, logger }, source, label, value);
              },
            }
          : {}),
      }),
      fullpartyWebBaseUrl: config.FULLPARTY_WEB_BASE_URL,
      logger,
      messageTemplates,
      payloadCommandAllowedUserId: config.PAYLOAD_COMMAND_ALLOWED_USER_ID,
      payloads: new LatestPayloadStore(),
      runtimeLogs,
      tracePayloads,
    };
    const client = createBotClient(context);
    resources.add("Discord client", () => client.destroy());
    const announcements = new AnnouncementService({
      client,
      context,
      store: announcementStore,
    });
    context.announcements = announcements;
    resources.add("announcements", () => announcements.stop());
    resources.add("DM queue", async () => {
      userDmRateLimiter.stop();
      await userDmRateLimiter.waitForIdle();
    });
    userDmRateLimiter.restore((job) => deliverStoredDm({ client, context }, job));
    const memberScheduler = new GuildMemberCacheScheduler({
      client,
      concurrency: config.GUILD_MEMBER_CACHE_CONCURRENCY,
      failureReporter,
      logger,
      purgeAfterMs: config.GUILD_MEMBER_CACHE_PURGE_AFTER_MS,
      refreshIntervalMs: activePolicy.memberCacheRefreshMs,
      retryAfterMs: config.GUILD_MEMBER_CACHE_RETRY_AFTER_MS,
      settingsStore: guildSettings,
      store: guildMemberCache,
      sweepIntervalMs: config.GUILD_MEMBER_CACHE_SWEEP_INTERVAL_MS,
    });
    resources.add("member scheduler", () => memberScheduler.stop());
    const automation = (plan: TemplateRevisionPlan) =>
      new GuildAutomationService({
        client,
        context: { ...context, messageTemplates: messageTemplates.pinned(plan) },
      });
    const automationQueue = new SqliteGuildRunReminderQueue({
      concurrency: activePolicy.automationConcurrency,
      databasePath: config.DATABASE_PATH,
      failureReporter,
      logger,
      captureTemplateRevisions: (job) =>
        messageTemplates.capture(
          job.kind === "run_reminder"
            ? [
                hookOutput.reminderStart,
                hookOutput.reminderRoles,
                hookOutput.reminderNicknames,
              ]
            : [hookOutput.completed, hookOutput.cancelled],
        ),
      onFirstAttempt: (job, plan) =>
        job.kind === "run_reminder"
          ? automation(plan).notifyStarted(job.data)
          : Promise.resolve(),
      pollIntervalMs: config.GUILD_AUTOMATION_QUEUE_POLL_INTERVAL_MS,
      processor: (job, plan) =>
        job.kind === "run_reminder"
          ? automation(plan).remind(job.data)
          : automation(plan).complete(job.data),
    });
    resources.add("automation queue", () => automationQueue.stop());
    context.guildMemberCacheScheduler = memberScheduler;
    context.guildRunReminderQueue = automationQueue;
    const scheduleScheduler = new GuildScheduleScheduler({
      client,
      context,
      store: guildScheduleStore,
      publisher: new GuildSchedulePublisher(client, context, guildScheduleStore),
      pinTemplates: (plan) => messageTemplates.pinned(plan),
    });
    resources.add("schedule scheduler", () => scheduleScheduler.stop());
    let workersReady = false;
    const revision = bridgeSecret
      ? await readReleaseRevision(new URL("../../.release-revision", import.meta.url))
      : null;
    if (bridgeSecret) {
      const profiles = new GuildProfileStore(adminDatabase);
      const directory = new GuildMemberDirectoryService(client);
      const inventory = new GuildInventoryService(client, profiles, (ids) => {
        directory.forgetAbsent(ids);
      });
      resources.add("dashboard guild inventory", () => inventory.stop());
      const onGuildDeparture = (guild: { id: string }) => {
        directory.forget(guild.id);
        try {
          profiles.markDeparted(guild.id, new Date().toISOString());
        } catch {
          logger.warn("Unable to record a dashboard guild departure.", {
            discordGuildId: guild.id,
          });
        }
      };
      client.on("guildDelete", onGuildDeparture);
      resources.add("dashboard guild directory", () => {
        client.off("guildDelete", onGuildDeparture);
        directory.stop();
      });
      const bridge = createBotBridgeServer({
        secret: bridgeSecret,
        testChannelIds: config.ADMIN_TEMPLATE_TEST_CHANNEL_IDS,
        memberDirectory: directory,
        inventory,
        rootDiscordId: config.ADMIN_ROOT_DISCORD_USER_ID,
        client,
        context,
        version: await readApplicationVersion(
          new URL("../../package.json", import.meta.url),
        ),
        revision,
        workersReady: () => workersReady,
      });
      await new Promise<void>((resolve, reject) => {
        bridge.once("error", reject);
        bridge.listen(config.ADMIN_BOT_BRIDGE_PORT, "127.0.0.1", () => {
          bridge.off("error", reject);
          resolve();
        });
      });
      resources.add("bot dashboard bridge", () => stopWebhookServer(bridge));
      let capture: Promise<void> | undefined;
      const refresh = () => {
        if (!client.isReady() || capture) return;
        capture = captureGuildRuntime(client, context, profiles)
          .catch(() => {
            logger.warn("Unable to refresh dashboard guild snapshots.");
          })
          .finally(() => {
            capture = undefined;
          });
      };
      const onReady = () => {
        refresh();
        void inventory.refresh().catch(() => {
          logger.warn(
            "Unable to load the Discord server inventory. Saved server records were retained.",
          );
        });
      };
      const onGuildJoin = (guild: { id: string }) => {
        try {
          profiles.markReturned(guild.id);
        } catch {
          logger.warn("Unable to record a dashboard guild join.", {
            discordGuildId: guild.id,
          });
        }
        refresh();
      };
      client.on("clientReady", onReady);
      client.on("guildCreate", onGuildJoin);
      const timer = setInterval(refresh, 60_000);
      timer.unref();
      resources.add("dashboard guild snapshots", async () => {
        client.off("clientReady", onReady);
        client.off("guildCreate", onGuildJoin);
        clearInterval(timer);
        await capture;
      });
    }
    logger.info("Starting webhook server.", {
      host: config.HTTP_HOST,
      port: config.HTTP_PORT,
    });
    const server = await startWebhookServer({
      client,
      context,
      fullpartyWebBaseUrl: config.FULLPARTY_WEB_BASE_URL,
      host: config.HTTP_HOST,
      adminApiToken: adminToken?.value,
      separateAdmin: Boolean(bridgeSecret),
      readiness: bridgeSecret
        ? () => ({ ready: workersReady && client.isReady(), revision })
        : undefined,
      port: config.HTTP_PORT,
      webhookSigningSecret: config.FULLPARTY_WEBHOOK_SIGNING_SECRET,
    });
    resources.add("HTTP server", () => stopWebhookServer(server));
    logger.info("Starting Discord client login.");
    await client.login(config.DISCORD_TOKEN);
    announcements.start();
    userDmRateLimiter.resume();
    memberScheduler.start();
    automationQueue.start();
    scheduleScheduler.start();
    workersReady = true;
    operational?.start();
    return {
      context,
      stop: () => {
        workersReady = false;
        return resources.close();
      },
    };
  } catch (error) {
    try {
      await resources.close();
    } catch (cleanupError) {
      logger.error("Startup cleanup failed.", { error: cleanupError });
    }
    throw error;
  }
}
