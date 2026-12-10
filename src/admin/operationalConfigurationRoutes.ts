import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AdminHttpError,
  readAdminJson,
  writeAdminJson,
  type AdminAccessStore,
  type AdminPrincipal,
} from "@fullparty/admin";
import type { OperationalConfiguration } from "@fullparty/admin/contracts";
import {
  operationalChangeRequestSchema,
  operationalDebugRequestSchema,
  operationalPreviewRequestSchema,
} from "@fullparty/admin/schemas";
import type { BotLifecycle } from "./botLifecycle.js";
import type { RuntimeLogArchive } from "./logArchive.js";
import {
  type OperationalConfigurationStore,
  operationalFields,
  resolveOperationalValues,
} from "./operationalConfigurationStore.js";
import type { OperationalDiagnosticsService } from "./operationalDiagnostics.js";

type Options = {
  store: OperationalConfigurationStore;
  access: AdminAccessStore;
  lifecycle: Pick<BotLifecycle, "getSystem">;
  logs: Pick<RuntimeLogArchive, "storage">;
  diagnostics: OperationalDiagnosticsService;
};

const route = "/admin/api/configuration";

export async function handleOperationalConfigurationRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  principal: AdminPrincipal,
  options: Options,
): Promise<boolean> {
  const { pathname } = url;
  if (request.method === "GET" && pathname === route) {
    writeAdminJson(response, 200, { data: await snapshot(options) });
    return true;
  }
  if (request.method !== "POST" || !pathname.startsWith(`${route}/`)) return false;
  const { store, access } = options;
  const actor = principal.account.id;
  if (pathname === `${route}/preview`) {
    const body = await readAdminJson(request, operationalPreviewRequestSchema);
    checkSession(access, principal, Date.now());
    writeAdminJson(response, 200, { data: store.preview(body) });
    return true;
  }
  if (pathname === `${route}/apply`) {
    const body = await readAdminJson(request, operationalChangeRequestSchema);
    const now = Date.now();
    checkSession(access, principal, now);
    const revision = store.apply(body, principal.account.username, now);
    access.audit(
      actor,
      `configuration.${body.change.action}`,
      String(revision),
      "success",
      now,
    );
    writeAdminJson(response, 200, { data: await snapshot(options) });
    return true;
  }
  if (pathname === `${route}/debug`) {
    const body = await readAdminJson(request, operationalDebugRequestSchema);
    if (
      body.action === "start" &&
      (await options.lifecycle.getSystem()).bot.state !== "online"
    )
      throw new AdminHttpError(
        503,
        "bot_not_ready",
        "Start the bot before enabling temporary debug logging.",
      );
    const now = Date.now();
    checkSession(access, principal, now);
    if (body.action === "start") store.startDebug(body.minutes, now);
    else store.stopDebug();
    access.audit(actor, `configuration.debug_${body.action}`, "bot", "success", now);
    writeAdminJson(response, 200, { data: await snapshot(options) });
    return true;
  }
  if (pathname === `${route}/diagnostics`) {
    checkSession(access, principal, Date.now());
    writeAdminJson(response, 200, { data: await options.diagnostics.run() });
    return true;
  }
  return false;
}

function checkSession(
  access: AdminAccessStore,
  principal: AdminPrincipal,
  now: number,
): void {
  if (!access.isCurrentPrincipal(principal, now))
    throw new AdminHttpError(401, "session_expired", "Sign in again to continue.");
}

async function snapshot({
  store,
  lifecycle,
  logs,
}: Options): Promise<OperationalConfiguration> {
  const [system, storage] = await Promise.all([lifecycle.getSystem(), logs.storage()]);
  const head = store.head();
  const runtime = store.readRuntime();
  const planned = runtime ? resolveOperationalValues(runtime.host, head.values) : null;
  const debugUntil = store.debugUntil(Date.now());
  return {
    ...head,
    runtime,
    planned: planned?.values ?? null,
    ignoredOverrides: planned?.ignored ?? [],
    pending:
      planned && runtime
        ? operationalFields.filter(
            (key) =>
              (key !== "logLevel" || runtime.debugUntil === null) &&
              planned.values[key] !== runtime.active[key],
          )
        : [],
    botOnline: system.bot.state === "online",
    requestedDebugUntil:
      debugUntil === undefined ? null : new Date(debugUntil).toISOString(),
    history: store.history(),
    storage,
  };
}
