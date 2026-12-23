import type { ActivityPayloadSource } from "@fullparty/admin/contracts";
import type { BotContext } from "../bot/context.js";
import { activityTrace } from "../lib/activityTrace.js";

export function captureTracePayload(
  context: Pick<BotContext, "tracePayloads" | "logger">,
  source: ActivityPayloadSource,
  label: string,
  data: unknown,
): void {
  const trace = activityTrace();
  if (!trace || !context.tracePayloads) return;
  try {
    context.tracePayloads.capture(trace, source, label, data);
  } catch {
    // An archive failure must not change delivery or dump the payload into the console.
    context.logger.warn("Unable to save trace payload.", { source });
  }
}
