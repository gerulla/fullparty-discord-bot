import { createHash } from "node:crypto";
import {
  ChannelType,
  PermissionFlagsBits,
  REST,
  Routes,
  type Client,
  type Guild,
  type GuildBasedChannel,
} from "discord.js";
import type { AnnouncementBatch, AnnouncementTarget } from "@fullparty/admin/contracts";
import type { BotContext } from "../../bot/context.js";
import { HttpError } from "../../http/httpError.js";
import { getDiscordApiErrorCode } from "../../lib/errors.js";
import { isRecord } from "../../lib/valueReaders.js";
import { recordAdminDmDelivery, recordAdminGuildMessage } from "../telemetryRecorder.js";
import type { SqliteAnnouncementStore } from "./store.js";
import type { PendingAnnouncement, StoredPreview } from "./types.js";

type AnnouncementServiceOptions = {
  client: Client;
  context: BotContext;
  store: SqliteAnnouncementStore;
  rest?: Pick<REST, "post">;
};

export class AnnouncementService {
  private running = false;
  private queueFailed = false;
  private timer: NodeJS.Timeout | undefined;
  private work: Promise<void> | undefined;
  private previewWork: Promise<{ discordUserId: string; messageId: string }> | undefined;
  private rest: Pick<REST, "post"> | undefined;

  public constructor(private readonly options: AnnouncementServiceOptions) {
    this.rest = options.rest;
  }

  public start(): void {
    if (this.running) return;
    this.options.store.recoverInterrupted();
    this.queueFailed = false;
    this.running = true;
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref();
    void this.tick();
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await Promise.allSettled([this.work, this.previewWork]);
  }

  public async inspectTargets(): Promise<AnnouncementTarget[]> {
    const { client, context } = this.options;
    if (!client.isReady()) throw notReady();
    const targets: AnnouncementTarget[] = [];
    for (const guild of client.guilds.cache.values()) {
      const settings = await context.guildSettings.get(guild.id);
      const channelId = settings.botLogChannelId ?? null;
      const detail = !guild.available
        ? "The server is currently unavailable."
        : !channelId
          ? "No Bot Log Channel is configured."
          : channelProblem(guild, guild.channels.cache.get(channelId));
      targets.push({
        guildId: guild.id,
        guildName: guild.name,
        channelId,
        status: detail ? "skipped" : "ready",
        detail,
      });
    }
    return targets.sort((left, right) => left.guildId.localeCompare(right.guildId));
  }

  public listBatches(): AnnouncementBatch[] {
    return this.options.store.list();
  }

  public getBatch(id: string): AnnouncementBatch | undefined {
    return this.options.store.get(id);
  }

  public async createBroadcast(
    payload: Record<string, unknown>,
    requestId: string,
    targetsRevision: string,
  ): Promise<AnnouncementBatch> {
    const { store } = this.options;
    // A retry must recover its original result even if server settings changed afterwards.
    const existing = store.findRequest(requestId, payload);
    if (existing) return existing;
    if (this.queueFailed) {
      throw new HttpError(
        503,
        "announcement_queue_unavailable",
        "Announcement delivery stopped after a storage error. Resolve the storage problem and restart the bot before sending again.",
      );
    }
    const targets = await this.inspectTargets();
    if (getTargetsRevision(targets) !== targetsRevision) {
      throw new HttpError(
        409,
        "announcement_targets_changed",
        "The server destinations have changed. Review the refreshed server list and confirm again.",
      );
    }
    if (!targets.some((target) => target.status === "ready")) {
      throw new HttpError(
        409,
        "announcement_no_targets",
        "No servers have an available Bot Log Channel.",
      );
    }
    const batch = store.create(payload, requestId, targets);
    void this.tick();
    return batch;
  }

  public preview(
    payload: Record<string, unknown>,
    requestId: string,
  ): Promise<{ discordUserId: string; messageId: string }> {
    const { context, store } = this.options;
    const discordUserId = context.payloadCommandAllowedUserId;
    if (!isSnowflake(discordUserId)) {
      throw new HttpError(
        503,
        "announcement_preview_unavailable",
        "Configure PAYLOAD_COMMAND_ALLOWED_USER_ID to receive announcement previews.",
      );
    }
    const existing = store.getPreview(requestId);
    if (existing) {
      if (
        existing.discord_user_id !== discordUserId ||
        existing.payload_json !== JSON.stringify(payload)
      ) {
        throw new HttpError(
          409,
          "announcement_request_conflict",
          "This request ID already belongs to a different preview.",
        );
      }
      if (existing.status === "sent" && existing.message_id) {
        return Promise.resolve({ discordUserId, messageId: existing.message_id });
      }
      throw previewStateError(existing.status);
    }
    if (!this.running || !this.options.client.isReady()) throw notReady();
    if (this.previewWork) {
      throw new HttpError(
        429,
        "announcement_preview_busy",
        "Another preview is still sending. Wait for it to finish.",
      );
    }
    const preview = store.beginPreview(requestId, discordUserId, payload);
    this.previewWork = this.deliverPreview(preview, payload).finally(() => {
      this.previewWork = undefined;
    });
    return this.previewWork;
  }

  public tick(): Promise<void> {
    if (!this.running || !this.options.client.isReady()) return Promise.resolve();
    if (this.work) return this.work;
    this.work = this.drain()
      .catch((error: unknown) => {
        // A persistence failure must stop sends, rather than risk untracked delivery.
        this.running = false;
        this.queueFailed = true;
        this.options.context.logger.error(
          "Announcement delivery stopped because its durable queue could not be updated.",
          {
            errorName: error instanceof Error ? error.name : "UnknownError",
            errorCode: getDiscordApiErrorCode(error),
          },
        );
      })
      .finally(() => {
        this.work = undefined;
      });
    return this.work;
  }

  private async drain(): Promise<void> {
    const { store, client } = this.options;
    while (this.running && client.isReady()) {
      const job = store.next();
      if (!job) return;
      await this.deliver(job);
    }
  }

  private async deliver(job: PendingAnnouncement): Promise<void> {
    const { client, context, store } = this.options;
    let attemptedSend = false;
    try {
      const guild = client.guilds.cache.get(job.guildId);
      let problem = !guild?.available
        ? "The bot is no longer in an available server."
        : null;
      if (!problem && guild) {
        const settings = await context.guildSettings.get(guild.id);
        if (settings.botLogChannelId !== job.channelId) {
          problem = "The Bot Log Channel changed after this announcement was confirmed.";
        } else {
          const channel = await guild.channels.fetch(job.channelId, { force: true });
          problem = channelProblem(guild, channel);
        }
      }
      if (problem) {
        store.finish(job, "skipped", problem);
        this.recordDelivery(job, "skipped", problem);
        return;
      }
      // Shutdown or a lost gateway connection leaves untouched queued jobs for the next start.
      if (!this.running || !client.isReady() || !store.begin(job)) return;
      attemptedSend = true;
      const message = await this.sender().post(Routes.channelMessages(job.channelId), {
        body: sendBody(job.payload, job.nonce),
        signal: AbortSignal.timeout(20_000),
      });
      if (!isRecord(message) || !isSnowflake(message.id)) {
        throw new Error("Discord did not confirm the message ID.");
      }
      store.finish(job, "sent", null, message.id);
      this.recordDelivery(job, "sent", null, message.id);
    } catch (error) {
      const status = attemptedSend && !isDefiniteRejection(error) ? "unknown" : "failed";
      const detail =
        status === "unknown"
          ? "Discord delivery could not be confirmed. Check this channel before sending another announcement."
          : "The announcement could not be sent. Check the Bot Log Channel and the bot's permissions.";
      store.finish(job, status, detail);
      this.recordDelivery(job, status, detail, undefined, getDiscordApiErrorCode(error));
    }
  }

  private async deliverPreview(
    preview: StoredPreview,
    payload: Record<string, unknown>,
  ): Promise<{ discordUserId: string; messageId: string }> {
    const { store, context } = this.options;
    let attemptedSend = false;
    try {
      const channel = await this.sender().post(Routes.userChannels(), {
        body: { recipient_id: preview.discord_user_id },
        signal: AbortSignal.timeout(20_000),
      });
      if (!isRecord(channel) || !isSnowflake(channel.id))
        throw new Error("Invalid DM channel.");
      if (!this.running) throw new Error("The bot is stopping.");
      attemptedSend = true;
      const message = await this.sender().post(Routes.channelMessages(channel.id), {
        body: sendBody(payload, preview.nonce),
        signal: AbortSignal.timeout(20_000),
      });
      if (!isRecord(message) || !isSnowflake(message.id))
        throw new Error("Missing message ID.");
      store.finishPreview(preview.request_id, "sent", message.id);
      recordAdminDmDelivery(context.adminStore, context.logger, {
        discordUserId: preview.discord_user_id,
        messageId: message.id,
        notificationType: "admin_announcement_preview",
        status: "sent",
      });
      return { discordUserId: preview.discord_user_id, messageId: message.id };
    } catch (error) {
      const status = attemptedSend && !isDefiniteRejection(error) ? "unknown" : "failed";
      store.finishPreview(preview.request_id, status);
      const safeError = previewStateError(status);
      recordAdminDmDelivery(context.adminStore, context.logger, {
        discordUserId: preview.discord_user_id,
        notificationType: "admin_announcement_preview",
        status: "failed",
        errorCode: safeError.code,
        errorMessage: safeError.message,
      });
      throw safeError;
    }
  }

  private sender(): Pick<REST, "post"> {
    if (!this.rest) {
      const token = this.options.client.token;
      if (!token) throw notReady();
      this.rest = new REST({ version: "10", timeout: 15_000, retries: 0 }).setToken(
        token,
      );
    }
    return this.rest;
  }

  private recordDelivery(
    job: PendingAnnouncement,
    status: "sent" | "failed" | "unknown" | "skipped",
    detail: string | null,
    messageId?: string,
    errorCode?: string,
  ): void {
    const { context } = this.options;
    context.logger[status === "sent" ? "info" : "warn"](
      "Admin announcement delivery finished.",
      {
        batchId: job.batchId,
        discordGuildId: job.guildId,
        channelId: job.channelId,
        status,
        messageId,
        errorCode,
      },
    );
    recordAdminGuildMessage(context.adminStore, context.logger, {
      discordGuildId: job.guildId,
      channelId: job.channelId,
      messageId,
      messageType: "admin_announcement",
      status: status === "unknown" ? "failed" : status,
      errorCode: status === "unknown" ? "delivery_unknown" : errorCode,
      errorMessage: detail ?? undefined,
    });
  }
}

export function getTargetsRevision(targets: readonly AnnouncementTarget[]): string {
  const destinations = targets
    .map(({ guildId, channelId, status }) => ({ guildId, channelId, status }))
    .sort((left, right) => left.guildId.localeCompare(right.guildId));
  return createHash("sha256").update(JSON.stringify(destinations)).digest("hex");
}

function channelProblem(
  guild: Guild,
  channel: GuildBasedChannel | null | undefined,
): string | null {
  if (channel?.guild.id !== guild.id)
    return "The configured Bot Log Channel is unavailable in this server.";
  if (
    channel.type !== ChannelType.GuildText &&
    channel.type !== ChannelType.GuildAnnouncement
  ) {
    return "The Bot Log Channel must be a server text or announcement channel.";
  }
  const member = guild.members.me;
  if (
    !member ||
    !channel
      .permissionsFor(member)
      .has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
  ) {
    return "The bot needs View Channel, Send Messages, and Embed Links permissions in its Bot Log Channel.";
  }
  return null;
}

function sendBody(
  payload: Record<string, unknown>,
  nonce: string,
): Record<string, unknown> {
  return {
    ...payload,
    allowed_mentions: { parse: [], replied_user: false },
    nonce,
    enforce_nonce: true,
  };
}

function isSnowflake(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9]\d{16,19}$/u.test(value) &&
    BigInt(value) <= 18446744073709551615n
  );
}

function isDefiniteRejection(error: unknown): boolean {
  return (
    isRecord(error) &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 500
  );
}

function notReady(): HttpError {
  return new HttpError(
    503,
    "announcement_not_ready",
    "Wait for the bot to connect to Discord before sending announcements.",
  );
}

function previewStateError(status: StoredPreview["status"]): HttpError {
  if (status === "sending") {
    return new HttpError(
      409,
      "announcement_preview_pending",
      "This preview is still sending. Wait for its result before trying again.",
    );
  }
  if (status === "failed") {
    return new HttpError(
      502,
      "announcement_preview_failed",
      "The preview could not be sent. Check the message and your DM privacy settings, then explicitly send a new preview.",
    );
  }
  return new HttpError(
    502,
    "announcement_preview_unknown",
    "Preview delivery could not be confirmed. Check your DMs before explicitly sending a new preview.",
  );
}
