import type { IncomingMessage, ServerResponse } from "node:http";
import { AdminHttpError, writeAdminJson, type ActivityQueries } from "@fullparty/admin";
import { activityKindSchema, activityQuerySchema } from "@fullparty/admin/schemas";
import { z } from "zod";

const prefix = "/admin/api/activity/";
const positiveInt = z.coerce.number().int().positive();

export function handleActivityRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  activity: ActivityQueries,
): boolean {
  if (!url.pathname.startsWith(prefix)) return false;
  if (request.method !== "GET")
    throw new AdminHttpError(405, "method_not_allowed", "Method not allowed.");
  const [kind, id, ...extra] = url.pathname.slice(prefix.length).split("/");
  if (kind === "dm-queue-overview" && !id && !extra.length) {
    writeAdminJson(response, 200, { data: activity.getDmQueueOverview() });
    return true;
  }
  const source = activityKindSchema.safeParse(kind);
  if (!source.success || extra.length) throw notFound();
  if (id) {
    if (!/^[1-9]\d{0,14}$/u.test(id)) throw notFound();
    const record = activity.detail(source.data, positiveInt.parse(id));
    if (!record) throw notFound();
    writeAdminJson(response, 200, { data: record });
    return true;
  }
  const query = activityQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success)
    throw new AdminHttpError(
      400,
      "invalid_activity_filters",
      "Check the activity filters.",
    );
  writeAdminJson(response, 200, { data: activity.list(source.data, query.data) });
  return true;
}

function notFound(): AdminHttpError {
  return new AdminHttpError(
    404,
    "activity_not_found",
    "This activity record could not be found.",
  );
}
