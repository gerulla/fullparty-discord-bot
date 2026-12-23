import { z } from "zod";
import { readResourceAsset, ResourceAssetError } from "./resources/assetDownload.js";
import type { ResourceAsset } from "./resources/schemas.js";

const botIntegrationPath = "integrations/v1/bot";

export type FullpartyApiClientOptions = {
  apiToken?: string;
  baseUrl: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  capture?: (
    source: "fullparty_request" | "fullparty_response",
    label: string,
    value: unknown,
  ) => void;
};

const healthResponseSchema = z.looseObject({
  checkedAt: z.string().optional(),
  status: z.string().optional(),
  version: z.string().optional(),
});
export type FullpartyHealthResponse = z.infer<typeof healthResponseSchema>;

export type FullpartyDiscordUserApplicationsResponse = unknown;
export type FullpartyDiscordGuildLinkRequest = {
  discordGuildId: string;
  iconUrl?: string | null;
  name: string;
  permissions: string;
  token: string;
};
export type FullpartyDiscordGuildLinkResponse = unknown;
export type FullpartyDiscordGuildRunRoleAssignmentResponse = unknown;
export type FullpartyDiscordGuildUpcomingRunsOptions = {
  limit?: number | undefined;
};
export type FullpartyDiscordGuildUpcomingRunsResponse = unknown;
export type FullpartyDiscordUserLinkRequest = {
  avatarUrl?: string;
  discordUserId: string;
  globalName?: string;
  token: string;
  username?: string;
};
export type FullpartyDiscordUserLinkResponse = unknown;
export type FullpartyDiscordUserUpcomingRunsResponse = unknown;

export class FullpartyApiError extends Error {
  public constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(message);
    this.name = "FullpartyApiError";
  }
}

export class FullpartyApiClient {
  private readonly apiToken: string | undefined;
  private readonly baseUrl: URL;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;
  private readonly capture: FullpartyApiClientOptions["capture"];

  public constructor(options: FullpartyApiClientOptions) {
    this.apiToken = options.apiToken;
    this.baseUrl = new URL(ensureTrailingSlash(options.baseUrl));
    this.fetcher = options.fetcher ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.capture = options.capture;
  }

  public async health(
    signal?: AbortSignal,
  ): Promise<FullpartyHealthResponse | undefined> {
    const response = await this.request("health", signal ? { signal } : {});
    return response === undefined ? undefined : healthResponseSchema.parse(response);
  }

  public async getDiscordUserApplications(
    discordId: string,
  ): Promise<FullpartyDiscordUserApplicationsResponse> {
    return this.request(
      `${botIntegrationPath}/discord-users/${encodeURIComponent(discordId)}/applications`,
    );
  }

  public async getDiscordUserUpcomingRuns(
    discordId: string,
  ): Promise<FullpartyDiscordUserUpcomingRunsResponse> {
    return this.request(
      `${botIntegrationPath}/discord-users/${encodeURIComponent(discordId)}/upcoming-runs`,
    );
  }

  public async getDiscordGuildUpcomingRuns(
    discordGuildId: string,
    options: FullpartyDiscordGuildUpcomingRunsOptions = {},
  ): Promise<FullpartyDiscordGuildUpcomingRunsResponse> {
    const path = `${botIntegrationPath}/discord-guilds/${encodeURIComponent(discordGuildId)}/upcoming-runs`;
    const searchParams = new URLSearchParams();

    if (typeof options.limit === "number") {
      searchParams.set("limit", String(options.limit));
    }

    return this.request(
      searchParams.size > 0 ? `${path}?${searchParams.toString()}` : path,
    );
  }

  public async getDiscordGuildRunRoleAssignment(
    discordGuildId: string,
    runId: number,
  ): Promise<FullpartyDiscordGuildRunRoleAssignmentResponse> {
    return this.request(
      `${botIntegrationPath}/discord-guilds/${encodeURIComponent(discordGuildId)}/runs/${encodeURIComponent(String(runId))}/role-assignment`,
    );
  }

  public async linkDiscordUser(
    request: FullpartyDiscordUserLinkRequest,
  ): Promise<FullpartyDiscordUserLinkResponse> {
    return this.request(`${botIntegrationPath}/discord-users/link`, {
      body: JSON.stringify({
        ...(request.avatarUrl ? { avatar_url: request.avatarUrl } : {}),
        discord_user_id: request.discordUserId,
        ...(request.globalName ? { global_name: request.globalName } : {}),
        token: request.token,
        ...(request.username ? { username: request.username } : {}),
      }),
      headers: {
        "content-type": "application/json",
      },
      method: "POST",
    });
  }

  public listDiscordGuildResources(
    discordGuildId: string,
    page = 1,
    perPage = 25,
  ): Promise<unknown> {
    return this.request(`${botIntegrationPath}/resources/list`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ discord_guild_id: discordGuildId, page, per_page: perPage }),
    });
  }

  public getDiscordGuildResource(
    discordGuildId: string,
    commandName: string,
    page = 1,
    perPage = 25,
    options: { signal?: AbortSignal } = {},
  ): Promise<unknown> {
    if (!commandName.trim() || commandName === "." || commandName === "..") {
      throw new Error("Invalid resource command name.");
    }
    return this.request(
      `${botIntegrationPath}/resources/${encodeURIComponent(commandName)}`,
      {
        method: "POST",
        ...options,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          discord_guild_id: discordGuildId,
          page,
          per_page: perPage,
        }),
      },
    );
  }

  public getDiscordGuildResourceAsset(
    discordGuildId: string,
    commandName: string,
    asset: ResourceAsset,
    maxBytes: number,
  ): Promise<Buffer> {
    const url = new URL(asset.url);
    const expected = new URL(
      `${botIntegrationPath}/discord-guilds/${encodeURIComponent(discordGuildId)}/resource-commands/${encodeURIComponent(commandName)}/assets/${encodeURIComponent(asset.id)}`,
      this.baseUrl,
    );
    if (
      url.origin !== expected.origin ||
      url.pathname !== expected.pathname ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new ResourceAssetError(
        "Resource asset URL is not the matching FullParty API endpoint.",
        "unsafe_resource_asset",
      );
    }
    return this.requestUrl(
      url,
      { method: "GET", headers: { accept: asset.mime_type } },
      (response) => readResourceAsset(response, maxBytes),
    );
  }

  public async linkDiscordGuild(
    request: FullpartyDiscordGuildLinkRequest,
  ): Promise<FullpartyDiscordGuildLinkResponse> {
    return this.request(`${botIntegrationPath}/discord-guilds/link`, {
      body: JSON.stringify({
        discord_guild_id: request.discordGuildId,
        icon_url: request.iconUrl ?? null,
        name: request.name,
        permissions: request.permissions,
        token: request.token,
      }),
      headers: {
        "content-type": "application/json",
      },
      method: "POST",
    });
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const url = new URL(stripLeadingSlash(path), this.baseUrl);
    const label = `${init.method ?? "GET"} ${url.pathname}`;
    const request = {
      method: init.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      ...(typeof init.body === "string"
        ? { body: JSON.parse(init.body) as unknown }
        : {}),
    };
    this.capture?.("fullparty_request", label, request);
    let status: number | undefined;
    try {
      const body = await this.requestUrl(url, init, async (response) => {
        status = response.status;
        if (response.status === 204) return undefined;
        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          throw new FullpartyTransportError(
            `Expected JSON from Fullparty API, received ${contentType}`,
            "invalid_response",
          );
        }
        return await response.json();
      });
      this.capture?.("fullparty_response", label, { status, body });
      return body;
    } catch (error) {
      this.capture?.(
        "fullparty_response",
        label,
        error instanceof FullpartyApiError
          ? {
              status: error.status,
              ...(typeof error.body === "object"
                ? { body: error.body }
                : { body_omitted: true }),
            }
          : {
              status,
              error_code:
                error instanceof FullpartyTransportError ? error.code : "request_failed",
            },
      );
      throw error;
    }
  }

  private async requestUrl<T>(
    url: URL,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const headers = new Headers(init.headers);

    if (!headers.has("accept")) headers.set("accept", "application/json");

    if (this.apiToken) {
      headers.set("authorization", `Bearer ${this.apiToken}`);
    }

    const controller = new AbortController();
    const signal = init.signal
      ? AbortSignal.any([controller.signal, init.signal])
      : controller.signal;
    const timeout = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);
    try {
      const response = await this.fetcher(url, {
        ...init,
        headers,
        redirect: "error",
        signal,
      });

      if (!response.ok) {
        throw new FullpartyApiError(
          `Fullparty API request failed with status ${String(response.status)}`,
          response.status,
          await readResponseBody(response),
        );
      }

      return await read(response);
    } catch (error) {
      if (
        error instanceof FullpartyApiError ||
        error instanceof FullpartyTransportError ||
        error instanceof ResourceAssetError
      )
        throw error;
      throw new FullpartyTransportError(
        signal.aborted
          ? "FullParty API request timed out."
          : error instanceof SyntaxError
            ? "FullParty API returned malformed JSON."
            : "Unable to reach the FullParty API.",
        signal.aborted
          ? "timeout"
          : error instanceof SyntaxError
            ? "invalid_response"
            : "network_error",
        { cause: error },
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class FullpartyTransportError extends Error {
  public constructor(
    message: string,
    public readonly code: "timeout" | "network_error" | "invalid_response",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "FullpartyTransportError";
  }
}

export type FullpartyApi = Pick<
  FullpartyApiClient,
  | "health"
  | "getDiscordUserApplications"
  | "getDiscordUserUpcomingRuns"
  | "getDiscordGuildUpcomingRuns"
  | "getDiscordGuildRunRoleAssignment"
  | "linkDiscordUser"
  | "linkDiscordGuild"
  | "listDiscordGuildResources"
  | "getDiscordGuildResource"
  | "getDiscordGuildResourceAsset"
>;

async function readResponseBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }

  return response.text();
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function stripLeadingSlash(value: string): string {
  return value.startsWith("/") ? value.slice(1) : value;
}
