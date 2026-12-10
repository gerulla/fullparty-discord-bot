import { AdminHttpError } from "@fullparty/admin";
import { z } from "zod";
import type { BotBridgeRequest } from "./botBridgeContracts.js";

const errorSchema = z.object({
  error: z.string().max(100),
  message: z.string().max(1_000),
});

export class BotBridgeClient {
  public constructor(
    private readonly port: number,
    private readonly secret: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  public async call<T>(
    request: BotBridgeRequest,
    schema: z.ZodType<T>,
    timeout = 8_000,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(`http://127.0.0.1:${String(this.port)}/rpc`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(timeout),
        redirect: "error",
      });
    } catch (error) {
      throw new BotBridgeUnavailable(isConnectionRefused(error));
    }

    const raw: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = errorSchema.safeParse(raw);
      if (
        error.success &&
        ((response.status >= 400 && response.status < 500 && response.status !== 401) ||
          (response.status === 503 && error.data.error === "bot_not_ready"))
      ) {
        throw new AdminHttpError(response.status, error.data.error, error.data.message);
      }
      throw new BotBridgeUnavailable(false);
    }
    const envelope = z.object({ data: schema }).safeParse(raw);
    if (!envelope.success) {
      throw new AdminHttpError(
        502,
        "invalid_bot_response",
        "The bot returned an invalid response.",
      );
    }
    return envelope.data.data;
  }
}

export class BotBridgeUnavailable extends AdminHttpError {
  public constructor(public readonly connectionRefused: boolean) {
    super(503, "bot_unavailable", "The bot is not available for this action.");
  }
}

function isConnectionRefused(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.cause instanceof Error &&
    "code" in error.cause &&
    error.cause.code === "ECONNREFUSED"
  );
}
