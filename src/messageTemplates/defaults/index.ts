import type { MessageTemplate } from "@fullparty/admin/contracts";
import { originalMessageTemplate } from "../renderer.js";
import { hookOutput } from "../webhookKeys.js";
import { connectionLayout, disconnectionLayout, loginLayout } from "./account.js";
import {
  automationResultLayout,
  participantLayout,
  reminderStartLayout,
} from "./guildAutomation.js";
import { notificationLayout } from "./notificationLayouts.js";
import { reportLayout } from "./report.js";
import {
  compactScheduleLayout,
  expandedScheduleLayout,
  scheduleWarningLayout,
} from "./schedule.js";

const notificationPrefix = "notification:";

export function defaultTemplate(key: string): MessageTemplate {
  if (key.startsWith(notificationPrefix))
    return notificationLayout(key.slice(notificationPrefix.length));
  switch (key) {
    case hookOutput.connect:
      return connectionLayout();
    case hookOutput.disconnect:
      return disconnectionLayout();
    case hookOutput.login:
      return loginLayout();
    case hookOutput.report:
      return reportLayout();
    case hookOutput.reminderStart:
      return reminderStartLayout();
    case hookOutput.reminderRoles:
    case hookOutput.reminderNicknames:
    case hookOutput.completed:
    case hookOutput.cancelled:
      return automationResultLayout();
    case hookOutput.participant:
      return participantLayout();
    case hookOutput.schedulePlain:
      return compactScheduleLayout();
    case hookOutput.scheduleExpanded:
      return expandedScheduleLayout();
    case hookOutput.scheduleWarning:
      return scheduleWarningLayout();
    default:
      return originalMessageTemplate();
  }
}
