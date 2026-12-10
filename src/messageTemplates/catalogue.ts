import type { TemplateTarget, TemplateTrigger } from "@fullparty/admin/contracts";
import { notificationFallback, notificationTemplateTargets } from "./notifications.js";
import { webhookTemplateTargets, webhookTriggerCatalogue } from "./webhooks.js";

const notifications = notificationTemplateTargets();
const targets = [...notifications, ...webhookTemplateTargets];
const targetByKey = new Map(targets.map((target) => [target.key, target]));

export function getTemplateTarget(key: string): TemplateTarget | undefined {
  return targetByKey.get(key);
}

export function getNotificationTemplateKey(type: string): string {
  const key = `notification:${type}`;
  return targetByKey.has(key) ? key : notificationFallback;
}

export function getTemplateCatalogue(): {
  targets: TemplateTarget[];
  triggers: TemplateTrigger[];
} {
  return {
    targets,
    triggers: webhookTriggerCatalogue(notifications.map((target) => target.key)),
  };
}
