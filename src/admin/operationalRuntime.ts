import type {
  OperationalHost,
  OperationalRuntime,
  OperationalValues,
} from "@fullparty/admin/contracts";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../lib/logger.js";
import {
  OperationalConfigurationStore,
  resolveOperationalValues,
} from "./operationalConfigurationStore.js";

export function operationalHost(config: AppConfig): OperationalHost {
  return {
    defaults: {
      logLevel: config.LOG_LEVEL,
      dmLimit: config.USER_DM_RATE_LIMIT_COUNT,
      dmWindowMs: config.USER_DM_RATE_LIMIT_WINDOW_MS,
      automationConcurrency: config.GUILD_AUTOMATION_QUEUE_CONCURRENCY,
      memberCacheRefreshMs: config.GUILD_MEMBER_CACHE_REFRESH_INTERVAL_MS,
    },
    memberCachePurgeAfterMs: config.GUILD_MEMBER_CACHE_PURGE_AFTER_MS,
    credentials: {
      discord: Boolean(config.DISCORD_TOKEN),
      fullPartyApi: Boolean(config.FULLPARTY_API_TOKEN),
      webhookSignature: Boolean(config.FULLPARTY_WEBHOOK_SIGNING_SECRET),
      rootMfa: Boolean(config.ADMIN_ROOT_DISCORD_USER_ID),
    },
  };
}

export class OperationalRuntimeControl {
  public readonly startup: OperationalValues;
  private readonly version: number;
  private debugUntil: number | undefined;
  private steadyLevel: OperationalValues["logLevel"];
  private readyAt: string | undefined;
  private lastLogState: string | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readFailed = false;

  public constructor(
    private readonly store: OperationalConfigurationStore,
    private readonly host: OperationalHost,
    private readonly logger: Logger,
    private readonly now = Date.now,
  ) {
    const head = this.readHead() ?? { values: {}, version: 0 };
    const resolved = resolveOperationalValues(host, head.values);
    this.startup = resolved.values;
    this.version = head.version;
    this.steadyLevel = this.startup.logLevel;
    if (resolved.ignored.length)
      logger.warn(
        "Some dashboard settings exceed the current host limits and were not applied.",
        {
          fields: resolved.ignored,
        },
      );
  }

  public logLevel(): OperationalValues["logLevel"] {
    return this.debugUntil !== undefined && this.debugUntil > this.now()
      ? "debug"
      : this.steadyLevel;
  }

  public start(): void {
    this.readyAt = new Date(this.now()).toISOString();
    this.refresh();
    this.timer = setInterval(() => {
      this.refresh();
    }, 2_500);
    this.timer.unref();
  }

  public stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  public refresh(): void {
    const head = this.readHead();
    if (head) this.steadyLevel = head.values.logLevel ?? this.host.defaults.logLevel;
    const now = this.now();
    try {
      this.debugUntil = this.store.debugUntil(now);
    } catch {
      // The previously observed debug expiry is still enforced in logLevel().
    }
    if (!this.readyAt) return;
    const activeLogLevel = this.logLevel();
    const debugUntil =
      this.debugUntil === undefined || this.debugUntil <= now
        ? null
        : new Date(this.debugUntil).toISOString();
    const key = JSON.stringify([activeLogLevel, debugUntil]);
    if (key === this.lastLogState) return;
    const snapshot: OperationalRuntime = {
      host: this.host,
      active: { ...this.startup, logLevel: activeLogLevel },
      startupRevision: this.version,
      observedAt: this.readyAt,
      logObservedAt: new Date(now).toISOString(),
      debugUntil,
    };
    try {
      this.store.writeRuntime(snapshot);
      this.lastLogState = key;
    } catch {
      // Configuration reporting must not stop Discord or its queues.
    }
  }

  private readHead() {
    try {
      const head = this.store.head();
      this.readFailed = false;
      return head;
    } catch {
      if (!this.readFailed)
        this.logger.warn(
          "Operational settings could not be read; retaining the last safe configuration.",
        );
      this.readFailed = true;
      return undefined;
    }
  }
}
