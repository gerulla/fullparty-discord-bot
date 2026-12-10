import type {
  AdminAutomationRunInput,
  AdminBotEventInput,
  AdminDmDeliveryInput,
  AdminGuildMessageInput,
  AdminStore,
} from "@fullparty/admin";
import type { BotContext } from "../bot/context.js";
import { bestEffort } from "../lib/bestEffort.js";
import { activityTrace } from "../lib/activityTrace.js";

function withTrace<T extends { traceId?: string | undefined }>(input: T): T {
  const traceId = input.traceId ?? activityTrace();
  return traceId ? { ...input, traceId } : input;
}

export function recordAdminBotEvent(
  store: AdminStore | undefined,
  logger: BotContext["logger"],
  input: AdminBotEventInput,
): void {
  bestEffort(logger, "Unable to record admin bot event telemetry.", () =>
    store?.recordBotEvent(withTrace(input)),
  );
}

export function recordAdminDmDelivery(
  store: AdminStore | undefined,
  logger: BotContext["logger"],
  input: AdminDmDeliveryInput,
): void {
  bestEffort(logger, "Unable to record admin DM telemetry.", () =>
    store?.recordDmDelivery(withTrace(input)),
  );
}

export function recordAdminAutomationRun(
  store: AdminStore | undefined,
  logger: BotContext["logger"],
  input: AdminAutomationRunInput,
): void {
  bestEffort(logger, "Unable to record admin automation telemetry.", () =>
    store?.recordAutomationRun(withTrace(input)),
  );
}

export function recordAdminGuildMessage(
  store: AdminStore | undefined,
  logger: BotContext["logger"],
  input: AdminGuildMessageInput,
): void {
  bestEffort(logger, "Unable to record admin guild message telemetry.", () =>
    store?.recordGuildMessage(withTrace(input)),
  );
}
