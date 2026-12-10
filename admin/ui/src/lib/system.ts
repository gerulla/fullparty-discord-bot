import type { BotRuntimeState } from "../../../src/shared/contracts.js";

export function botStateLabel(state: BotRuntimeState): string {
  switch (state) {
    case "online":
      return "Online";
    case "offline":
      return "Offline";
    case "starting":
      return "Starting Up...";
    case "unknown":
      return "Status unavailable";
  }
}
