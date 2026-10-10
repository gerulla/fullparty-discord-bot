import type { z } from "zod";
import {
  announcementBatchResponseSchema,
  announcementOverviewResponseSchema,
  announcementPreviewResponseSchema,
  dashboardResponseSchema,
  memberCacheRefreshResponseSchema,
  runtimeLogsResponseSchema,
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

  public getDashboard(token: string, signal?: AbortSignal) {
    return this.request("metrics", token, dashboardResponseSchema, "GET", signal);
  }

  public getLogs(token: string, signal?: AbortSignal) {
    return this.request(
      "logs?limit=10000",
      token,
      runtimeLogsResponseSchema,
      "GET",
      signal,
    );
  }

  public refreshMemberCache(token: string, signal?: AbortSignal) {
    return this.request(
      "guild-member-cache/refresh",
      token,
      memberCacheRefreshResponseSchema,
      "POST",
      signal,
    );
  }

  public getAnnouncements(token: string, signal?: AbortSignal) {
    return this.request(
      "announcements",
      token,
      announcementOverviewResponseSchema,
      "GET",
      signal,
    );
  }

  public previewAnnouncement(
    token: string,
    body: { messageJson: string; requestId: string },
    signal?: AbortSignal,
  ) {
    return this.request(
      "announcements/preview",
      token,
      announcementPreviewResponseSchema,
      "POST",
      signal,
      body,
    );
  }

  public broadcastAnnouncement(
    token: string,
    body: { messageJson: string; requestId: string; targetsRevision: string },
    signal?: AbortSignal,
  ) {
    return this.request(
      "announcements/broadcast",
      token,
      announcementBatchResponseSchema,
      "POST",
      signal,
      body,
    );
  }

  private async request<T>(
    path: string,
    token: string,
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
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        method,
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
          response.status === 401
            ? "Invalid or expired token. Please log in again."
            : typeof apiError?.message === "string"
              ? apiError.message.slice(0, 1_000)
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
