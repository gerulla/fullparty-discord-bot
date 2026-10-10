import { escapeMarkdown } from "discord.js";
import { truncateForDiscord } from "../notificationText.js";
import type { NotificationDeliveryData } from "../types.js";

export function getRunContacts(
  data: NotificationDeliveryData,
  payload: Record<string, unknown>,
): { partyLeads: string | undefined; runHost: string | undefined } {
  // Explicit null/empty payload fields must not revive older root-level data.
  const leads =
    payload.party_leads === undefined ? data.party_leads : payload.party_leads;
  const host = payload.run_host === undefined ? data.run_host : payload.run_host;
  const lines = new Set<string>();
  let length = 0;
  if (Array.isArray(leads)) {
    for (const lead of leads as unknown[]) {
      const line = formatContact(lead);
      if (!line || lines.has(line)) continue;
      if (length + line.length + 1 > 1000) {
        lines.add("-# More party leads are listed on the run page.");
        break;
      }
      lines.add(line);
      length += line.length + 1;
    }
  }
  return {
    partyLeads: lines.size ? [...lines].join("\n") : undefined,
    runHost: formatContact(host),
  };
}

function formatContact(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const contact = value as Record<string, unknown>;
  const id =
    typeof contact.discord_user_id === "string"
      ? contact.discord_user_id.trim()
      : undefined;
  const mention =
    id && /^[1-9]\d{16,19}$/u.test(id) && BigInt(id) <= 18446744073709551615n
      ? `<@${id}>`
      : undefined;
  const name = contactText(contact.character_name, 100);
  const world = contactText(contact.character_world, 50);
  const character = name ? `${name}${world ? ` [${world}]` : ""}` : undefined;
  return [mention, character].filter(Boolean).join(" - ") || undefined;
}

function contactText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return;
  const text = value.replace(/[\p{Cc}\s]+/gu, " ").trim();
  if (!text) return;
  return escapeMarkdown(truncateForDiscord(text, limit).replace(/@/gu, "@\u200b"), {
    maskedLink: true,
    heading: true,
    bulletedList: true,
    numberedList: true,
  });
}
