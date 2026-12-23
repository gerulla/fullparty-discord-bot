import { z } from "zod";
import type {
  ActivityKind,
  AnnouncementRenderRequest,
  GuildSettingsChange,
  MessageTemplate,
  OperationalChange,
  TemplateFixture,
  TemplateTestRequest,
} from "../../../src/shared/contracts.js";
import {
  activityDetailSchema,
  activityPageSchema,
  activityPayloadDetailSchema,
  activityPayloadListSchema,
  adminAccountSchema,
  adminDiscordIdSchema,
  adminLoginResultSchema,
  adminSystemSnapshotSchema,
  consolePageSchema,
  announcementBatchResponseSchema,
  announcementOverviewResponseSchema,
  announcementPreviewResponseSchema,
  announcementRenderResponseSchema,
  dashboardResponseSchema,
  dmQueueOverviewSchema,
  guildCacheQueueSchema,
  guildDirectorySchema,
  guildInventoryRefreshSchema,
  guildMemberDirectorySchema,
  guildResourceResponseSchema,
  guildWorkspaceSchema,
  discordPairingChallengeSchema,
  memberCacheRefreshResponseSchema,
  operationalConfigurationSchema,
  operationalDiagnosticsSchema,
  operationalPreviewSchema,
  runtimeLogsResponseSchema,
  templateEditorSchema,
  templatePreviewSchema,
  templateTestOutcomeSchema,
  templateTestTargetsSchema,
  templateTargetSchema,
  templateTriggerSchema,
} from "../../../src/shared/schemas.js";

export class AdminApiError extends Error {
  public constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AdminApiError";
  }
}

export class AdminApiClient {
  public constructor(
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly timeoutMs = 15_000,
  ) {}

  public getDashboard(signal?: AbortSignal) {
    return this.request("metrics", dashboardResponseSchema, "GET", signal);
  }

  public getActivity(kind: ActivityKind, params: URLSearchParams, signal?: AbortSignal) {
    return this.request(
      `activity/${kind}?${params.toString()}`,
      z.object({ data: activityPageSchema }),
      "GET",
      signal,
    );
  }

  public getActivityDetail(kind: ActivityKind, id: number, signal?: AbortSignal) {
    return this.request(
      `activity/${kind}/${String(id)}`,
      z.object({ data: activityDetailSchema }),
      "GET",
      signal,
    );
  }

  public getActivityPayloads(trace: string, after: number | null, signal?: AbortSignal) {
    return this.request(
      `activity/trace/${trace}/payloads${after === null ? "" : `?after=${String(after)}`}`,
      z.object({ data: activityPayloadListSchema }),
      "GET",
      signal,
    );
  }

  public getActivityPayload(trace: string, capture: number, signal?: AbortSignal) {
    return this.request(
      `activity/trace/${trace}/payloads/${String(capture)}`,
      z.object({ data: activityPayloadDetailSchema }),
      "GET",
      signal,
    );
  }
  public getDmQueueOverview(signal?: AbortSignal) {
    return this.request(
      "activity/dm-queue-overview",
      z.object({ data: dmQueueOverviewSchema }),
      "GET",
      signal,
    );
  }

  public getGuildDirectory(params: URLSearchParams, signal?: AbortSignal) {
    return this.request(
      `guild-workspace?${params.toString()}`,
      z.object({ data: guildDirectorySchema }),
      "GET",
      signal,
    );
  }

  public refreshGuildInventory(signal?: AbortSignal) {
    return this.request(
      "guild-workspace/inventory-refresh",
      z.object({ data: guildInventoryRefreshSchema }),
      "POST",
      signal,
    );
  }

  public getGuildWorkspace(id: string, signal?: AbortSignal) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}`,
      z.object({ data: guildWorkspaceSchema }),
      "GET",
      signal,
    );
  }

  public getGuildResources(id: string, signal?: AbortSignal, refresh = false) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}/resources`,
      z.object({ data: guildResourceResponseSchema }),
      refresh ? "POST" : "GET",
      signal,
    );
  }

  public saveGuildSettings(
    id: string,
    change: GuildSettingsChange,
    signal?: AbortSignal,
  ) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}/settings`,
      z.object({ data: guildResourceResponseSchema }),
      "POST",
      signal,
      change,
    );
  }

  public refreshGuildCache(id: string, signal?: AbortSignal) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}/cache-refresh`,
      z.object({ data: guildCacheQueueSchema }),
      "POST",
      signal,
    );
  }

  public startGuildLookup(id: string, signal?: AbortSignal, refresh = false) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}/members${refresh ? "?refresh=true" : ""}`,
      z.object({ data: guildMemberDirectorySchema }),
      "POST",
      signal,
    );
  }

  public getGuildMembers(id: string, params: URLSearchParams, signal?: AbortSignal) {
    return this.request(
      `guild-workspace/${encodeURIComponent(id)}/members?${params.toString()}`,
      z.object({ data: guildMemberDirectorySchema }),
      "GET",
      signal,
    );
  }

  public getLogs(signal?: AbortSignal) {
    return this.request("logs?limit=10000", runtimeLogsResponseSchema, "GET", signal);
  }

  public getConsole(params: URLSearchParams, signal?: AbortSignal) {
    return this.request(
      `console?${params.toString()}`,
      z.object({ data: consolePageSchema }),
      "GET",
      signal,
    );
  }

  public refreshMemberCache(signal?: AbortSignal) {
    return this.request(
      "guild-member-cache/refresh",
      memberCacheRefreshResponseSchema,
      "POST",
      signal,
    );
  }

  public getAnnouncements(signal?: AbortSignal) {
    return this.request(
      "announcements",
      announcementOverviewResponseSchema,
      "GET",
      signal,
    );
  }

  public previewAnnouncement(
    body: { messageJson: string; requestId: string },
    signal?: AbortSignal,
  ) {
    return this.request(
      "announcements/preview",
      announcementPreviewResponseSchema,
      "POST",
      signal,
      body,
    );
  }

  public renderAnnouncement(body: AnnouncementRenderRequest, signal?: AbortSignal) {
    return this.request(
      "announcements/render",
      announcementRenderResponseSchema,
      "POST",
      signal,
      body,
    );
  }

  public broadcastAnnouncement(
    body: { messageJson: string; requestId: string; targetsRevision: string },
    signal?: AbortSignal,
  ) {
    return this.request(
      "announcements/broadcast",
      announcementBatchResponseSchema,
      "POST",
      signal,
      body,
    );
  }

  public getSession(signal?: AbortSignal) {
    return this.request(
      "auth/session",
      z.object({ data: adminAccountSchema }),
      "GET",
      signal,
    );
  }

  public getTemplateTestTargets(signal?: AbortSignal) {
    return this.request(
      "templates/test-targets",
      z.object({ data: templateTestTargetsSchema }),
      "GET",
      signal,
    );
  }

  public sendTemplateTest(
    key: string,
    command: TemplateTestRequest,
    signal?: AbortSignal,
  ) {
    return this.request(
      `templates/${encodeURIComponent(key)}/test`,
      z.object({ data: templateTestOutcomeSchema }),
      "POST",
      signal,
      command,
    );
  }

  public beginDiscordPairing(signal?: AbortSignal) {
    return this.request(
      "discord-identity/begin",
      z.object({ data: discordPairingChallengeSchema }),
      "POST",
      signal,
    );
  }

  public confirmDiscordPairing(code: string, signal?: AbortSignal) {
    return this.request(
      "discord-identity/confirm",
      z.object({ data: z.object({ discordId: adminDiscordIdSchema }) }),
      "POST",
      signal,
      { code },
    );
  }

  public disconnectDiscord(signal?: AbortSignal) {
    return this.request(
      "discord-identity/disconnect",
      z.object({ data: z.object({ discordId: z.null() }) }),
      "POST",
      signal,
    );
  }

  public signIn(body: { username: string; password: string }, signal?: AbortSignal) {
    return this.request(
      "auth/sign-in",
      z.object({ data: adminLoginResultSchema }),
      "POST",
      signal,
      body,
    );
  }

  public verifyCode(code: string, signal?: AbortSignal) {
    return this.request(
      "auth/verify",
      z.object({ data: adminLoginResultSchema }),
      "POST",
      signal,
      { code },
    );
  }

  public enroll(body: { enrollment: string; password: string }, signal?: AbortSignal) {
    return this.request(
      "auth/enroll",
      z.object({ data: z.object({ enrolled: z.literal(true) }) }),
      "POST",
      signal,
      body,
    );
  }

  public signOut() {
    return this.request(
      "auth/sign-out",
      z.object({ data: z.object({ signedOut: z.literal(true) }) }),
      "POST",
    );
  }

  public getSystem(signal?: AbortSignal) {
    return this.request(
      "system",
      z.object({ data: adminSystemSnapshotSchema }),
      "GET",
      signal,
    );
  }

  public getConfiguration(signal?: AbortSignal) {
    return this.request(
      "configuration",
      z.object({ data: operationalConfigurationSchema }),
      "GET",
      signal,
    );
  }

  public previewConfiguration(change: OperationalChange) {
    return this.request(
      "configuration/preview",
      z.object({ data: operationalPreviewSchema }),
      "POST",
      undefined,
      change,
    );
  }

  public applyConfiguration(change: OperationalChange) {
    return this.request(
      "configuration/apply",
      z.object({ data: operationalConfigurationSchema }),
      "POST",
      undefined,
      { ...change, confirm: true },
    );
  }

  public updateDebug(
    change: { action: "start"; minutes: 5 | 15 | 30 } | { action: "stop" },
  ) {
    return this.request(
      "configuration/debug",
      z.object({ data: operationalConfigurationSchema }),
      "POST",
      undefined,
      change,
    );
  }

  public runConfigurationDiagnostics() {
    return this.request(
      "configuration/diagnostics",
      z.object({ data: operationalDiagnosticsSchema }),
      "POST",
    );
  }

  public restartBot(requestId: string) {
    return this.request(
      "system/restart",
      z.object({ data: adminSystemSnapshotSchema }),
      "POST",
      undefined,
      {
        requestId,
        confirm: true,
      },
    );
  }

  public listAccounts(signal?: AbortSignal) {
    return this.request(
      "accounts",
      z.object({ data: z.array(adminAccountSchema) }),
      "GET",
      signal,
    );
  }

  public inviteStaff(username: string) {
    return this.request(
      "accounts",
      z.object({ data: z.object({ enrollment: z.string() }) }),
      "POST",
      undefined,
      { username },
    );
  }

  public resetStaff(id: string) {
    return this.request(
      `accounts/${encodeURIComponent(id)}/reset`,
      z.object({ data: z.object({ enrollment: z.string() }) }),
      "POST",
    );
  }

  public disableStaff(id: string) {
    return this.request(
      `accounts/${encodeURIComponent(id)}/disable`,
      z.object({ data: z.object({ disabled: z.literal(true) }) }),
      "POST",
    );
  }

  public getTemplateCatalogue(signal?: AbortSignal) {
    return this.request(
      "templates",
      z.object({
        data: z.object({
          targets: z.array(templateTargetSchema),
          triggers: z.array(templateTriggerSchema),
        }),
      }),
      "GET",
      signal,
    );
  }

  public getTemplate(key: string, signal?: AbortSignal) {
    return this.request(
      `templates/${encodeURIComponent(key)}`,
      z.object({ data: templateEditorSchema }),
      "GET",
      signal,
    );
  }

  public previewTemplate(
    key: string,
    definition: MessageTemplate,
    fixture: TemplateFixture,
    signal?: AbortSignal,
  ) {
    return this.request(
      `templates/${encodeURIComponent(key)}/preview`,
      z.object({ data: templatePreviewSchema }),
      "POST",
      signal,
      {
        definition,
        fixture,
      },
    );
  }

  public mutateTemplate(
    key: string,
    action: "draft" | "discard" | "publish" | "restore",
    body: { version: number; definition?: MessageTemplate; revision?: number | null },
    signal?: AbortSignal,
  ) {
    return this.request(
      `templates/${encodeURIComponent(key)}/${action}`,
      z.object({ data: templateEditorSchema }),
      "POST",
      signal,
      body,
    );
  }

  public async request<T>(
    path: string,
    schema: z.ZodType<T>,
    method: "GET" | "POST",
    signal?: AbortSignal,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const abort = () => {
      controller.abort();
    };
    const timeout = setTimeout(abort, this.timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const response = await this.fetcher(`/admin/api/${path}`, {
        headers: {
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        method,
        credentials: "same-origin",
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) {
        const details: unknown = await response.json().catch(() => undefined);
        const apiError =
          typeof details === "object" && details !== null
            ? (details as Record<string, unknown>)
            : undefined;
        throw new AdminApiError(
          typeof apiError?.message === "string"
            ? apiError.message.slice(0, 1_000)
            : response.status === 401
              ? "Sign in to continue."
              : `Admin API request failed (${String(response.status)}).`,
          response.status,
          typeof apiError?.error === "string"
            ? apiError.error.slice(0, 100)
            : "request_failed",
        );
      }
      const responseBody: unknown = await response.json();
      const result = schema.safeParse(responseBody);
      if (!result.success)
        throw new AdminApiError(
          "The admin API returned an invalid response.",
          response.status,
          "invalid_response",
          { cause: result.error },
        );
      return result.data;
    } catch (error) {
      if (error instanceof AdminApiError) throw error;
      throw new AdminApiError(
        controller.signal.aborted
          ? "The admin request timed out or was cancelled."
          : "Unable to reach the admin API.",
        0,
        controller.signal.aborted ? "request_aborted" : "network_error",
        { cause: error },
      );
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }
}
