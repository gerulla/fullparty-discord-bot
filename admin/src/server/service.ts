import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AdminAccessRoutes } from "./access/routes.js";
import type { AdminPrincipal } from "./access/store.js";
import { handleAuthorizedAdminApiRequest } from "./adminApi.js";
import { handleAdminUiRequest, type AdminUiOptions } from "./adminUi.js";
import { writeAdminError, writeAdminJson } from "./http.js";
import type { AdminApiOptions } from "./ports.js";

type AdminServerOptions = AdminUiOptions & {
  access: AdminAccessRoutes;
  readiness?: (() => { ready: boolean; revision: string | null }) | undefined;
  telemetry: Omit<AdminApiOptions, "adminApiToken">;
  operations?: (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    principal: AdminPrincipal,
  ) => Promise<boolean>;
  onError?: (error: unknown) => void;
};

export function createAdminServer(options: AdminServerOptions) {
  const server = createServer((request, response) => {
    void handle(request, response, options).catch((error: unknown) => {
      if (!(error instanceof Error && error.name === "AdminHttpError"))
        options.onError?.(error);
      writeAdminError(response, error);
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  options: AdminServerOptions,
): Promise<void> {
  response.setHeader("cache-control", "no-store");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("x-frame-options", "DENY");
  response.setHeader("x-content-type-options", "nosniff");
  const url = new URL(request.url ?? "/", "http://localhost");
  if (request.method === "GET" && url.pathname === "/ready" && options.readiness) {
    const readiness = options.readiness();
    writeAdminJson(response, readiness.ready ? 200 : 503, readiness);
    return;
  }
  if (url.pathname === "/admin/api" || url.pathname.startsWith("/admin/api/")) {
    options.access.verifyOrigin(request);
    if (await options.access.handle(request, response, url)) return;
    const principal = options.access.principal(request);
    if (await options.operations?.(request, response, url, principal)) return;
    await handleAuthorizedAdminApiRequest(request, response, url, options.telemetry);
    return;
  }
  if (await handleAdminUiRequest(request, response, url, options)) return;
  writeAdminJson(response, 404, { error: "not_found", message: "Route not found." });
}
