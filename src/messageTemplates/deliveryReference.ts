import type { MessageCreateOptions } from "discord.js";

type Reference = { key: string; revision?: number; fallback: boolean };
const references = new WeakMap<MessageCreateOptions, Reference>();

export function trackTemplateDelivery(
  message: MessageCreateOptions,
  key: string,
  revision: number | undefined,
  fallback = false,
): MessageCreateOptions {
  references.set(message, {
    key,
    fallback,
    ...(revision === undefined ? {} : { revision }),
  });
  return message;
}

export function getTemplateDeliveryReference(
  message: MessageCreateOptions,
): Reference | undefined {
  return references.get(message);
}
