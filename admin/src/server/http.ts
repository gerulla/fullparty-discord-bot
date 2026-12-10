import type { IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";

export class AdminHttpError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminHttpError";
  }
}

export function writeAdminJson(
  response: ServerResponse,
  status: number,
  value: unknown,
): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

export async function readAdminJson<T>(
  request: IncomingMessage,
  schema: z.ZodType<T>,
  limit = 16_384,
): Promise<T> {
  if (
    request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    throw new AdminHttpError(
      415,
      "expected_json",
      "Expected an application/json request.",
    );
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    bytes += data.length;
    if (bytes > limit) {
      throw new AdminHttpError(
        413,
        "body_too_large",
        "Request exceeds the allowed size.",
      );
    }
    chunks.push(data);
  }
  let input: unknown;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new AdminHttpError(400, "invalid_json", "Request body is not valid JSON.");
  }
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AdminHttpError(400, "invalid_input", "Check the fields and try again.");
  }
  return result.data;
}

export function writeAdminError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  if (error instanceof AdminHttpError) {
    writeAdminJson(response, error.status, { error: error.code, message: error.message });
  } else {
    writeAdminJson(response, 500, {
      error: "internal_error",
      message: "The dashboard could not complete this request.",
    });
  }
}
