import type { IncomingMessage, ServerResponse } from "node:http";
import {
  announcementBroadcastRequestSchema,
  announcementRenderRequestSchema,
  announcementRequestSchema,
  type AnnouncementBatch,
  type AnnouncementOverview,
  type AnnouncementRenderRequest,
} from "../shared/announcements.js";

export type AdminAnnouncements = {
  overview(): Promise<AnnouncementOverview>;
  getBatch(id: string): AnnouncementBatch | undefined;
  render?(input: AnnouncementRenderRequest): Record<string, unknown>;
  preview(
    messageJson: string,
    requestId: string,
  ): Promise<{ messageId: string; discordUserId: string }>;
  broadcast(
    messageJson: string,
    requestId: string,
    targetsRevision: string,
  ): Promise<AnnouncementBatch>;
};

export class AdminAnnouncementError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminAnnouncementError";
  }
}

// The enclosing admin API authenticates the operator before entering these routes.
export async function handleAnnouncementsRequest(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  announcements: AdminAnnouncements | undefined,
): Promise<boolean> {
  const base = "/admin/api/announcements";
  if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return false;
  if (!announcements) {
    send(response, 503, {
      error: "announcements_unavailable",
      message: "Announcement delivery is not configured.",
    });
    return true;
  }
  try {
    if (request.method === "GET" && url.pathname === base) {
      send(response, 200, { data: await announcements.overview() });
      return true;
    }
    if (
      request.method === "GET" &&
      /^\/admin\/api\/announcements\/[a-zA-Z0-9-]+$/u.test(url.pathname)
    ) {
      const batch = announcements.getBatch(url.pathname.slice(base.length + 1));
      if (!batch)
        throw new AdminAnnouncementError(
          404,
          "announcement_not_found",
          "That announcement was not found.",
        );
      send(response, 200, { data: batch });
      return true;
    }
    if (
      request.method === "POST" &&
      ["render", "preview", "broadcast"].some(
        (action) => url.pathname === `${base}/${action}`,
      )
    ) {
      // The standalone dashboard checks the configured origin before dispatch.
      // Keep the cross-site check for requests through the legacy integration.
      if (request.headers["sec-fetch-site"] === "cross-site")
        throw new AdminAnnouncementError(
          403,
          "cross_site_request",
          "Open the admin panel directly to send announcements.",
        );
      const input = await readInput(request);
      if (url.pathname === `${base}/render` && announcements.render) {
        const command = announcementRenderRequestSchema.safeParse(input);
        if (!command.success) {
          const issue = command.error.issues[0];
          const path = issue?.path.length ? issue.path.join(".") : "message";
          throw new AdminAnnouncementError(
            400,
            "invalid_announcement_layout",
            `Invalid announcement at ${path}: ${issue?.message ?? "check the draft"}.`,
          );
        }
        send(response, 200, { data: announcements.render(command.data) });
      } else if (url.pathname === `${base}/render`) {
        send(response, 503, {
          error: "announcement_render_unavailable",
          message: "Announcement preview is not configured.",
        });
      } else if (url.pathname === `${base}/preview`) {
        const result = announcementRequestSchema.safeParse(input);
        if (!result.success) throw invalidInput();
        send(response, 200, {
          data: await announcements.preview(
            result.data.messageJson,
            result.data.requestId,
          ),
        });
      } else {
        const result = announcementBroadcastRequestSchema.safeParse(input);
        if (!result.success) throw invalidInput();
        send(response, 202, {
          data: await announcements.broadcast(
            result.data.messageJson,
            result.data.requestId,
            result.data.targetsRevision,
          ),
        });
      }
      return true;
    }
    send(response, 404, { error: "not_found", message: "Announcement route not found." });
  } catch (error) {
    if (!(error instanceof AdminAnnouncementError)) throw error;
    send(response, error.status, { error: error.code, message: error.message });
  }
  return true;
}

function invalidInput(): AdminAnnouncementError {
  return new AdminAnnouncementError(
    400,
    "invalid_announcement_request",
    "Provide messageJson and a valid requestId; server sends also need the reviewed targetsRevision.",
  );
}

async function readInput(request: IncomingMessage): Promise<unknown> {
  if (
    request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new AdminAnnouncementError(
      415,
      "unsupported_media_type",
      "Expected application/json.",
    );
  const limit = 96 * 1024;
  if (Number(request.headers["content-length"]) > limit)
    throw new AdminAnnouncementError(
      413,
      "payload_too_large",
      "Announcement request must be 96 KiB or smaller.",
    );
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    bytes += buffer.length;
    if (bytes > limit)
      throw new AdminAnnouncementError(
        413,
        "payload_too_large",
        "Announcement request must be 96 KiB or smaller.",
      );
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new AdminAnnouncementError(
      400,
      "invalid_json",
      "Request body must be valid JSON.",
    );
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  response.end(payload);
}
