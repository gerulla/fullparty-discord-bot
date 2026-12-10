import { ComponentType } from "discord.js";
import { isRecord } from "../lib/valueReaders.js";
import { truncateForDiscord } from "../notifications/notificationText.js";

export function fitComponentCopy(nodes: readonly unknown[]): void {
  const sections: Record<string, unknown>[] = [];
  function collect(component: unknown): void {
    if (!isRecord(component)) return;
    if (
      component.type === ComponentType.TextDisplay &&
      typeof component.content === "string"
    )
      sections.push(component);
    if (Array.isArray(component.components)) component.components.forEach(collect);
  }
  nodes.forEach(collect);
  // Keep the headings of later sections and reserve space for delivery-time emoji expansion.
  let remaining = 3500;
  sections.forEach((section, index) => {
    if (typeof section.content !== "string") return;
    const allowance = Math.max(1, remaining - (sections.length - index - 1) * 60);
    const copy = truncateForDiscord(section.content, allowance);
    section.content = copy;
    remaining -= copy.length;
  });
}
