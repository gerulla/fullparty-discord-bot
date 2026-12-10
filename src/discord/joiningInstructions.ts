import { escapeMarkdown } from "discord.js";
import {
  joiningInstructionsSchema,
  type JoiningInstructions,
} from "../fullparty/joiningInstructions.js";
import { formatDiscordDateTime } from "../lib/discordTimestamps.js";
import { truncateForDiscord } from "../notifications/notificationText.js";

const voiceLabels = {
  none: "Optional",
  listen: "Listening required",
  mic: "Microphone required",
} satisfies Record<NonNullable<JoiningInstructions["voice"]>, string>;

export function formatPublicJoiningInstructions(
  value: unknown,
  startsAt: string | undefined,
): string | undefined {
  const instructions = joiningInstructionsSchema.parse(value);
  return instructions
    ? requirements(instructions, startsAt).join("\n") || undefined
    : undefined;
}

export function formatPersonalJoiningInstructions(
  value: unknown,
  startsAt: string | undefined,
): { text: string | undefined; inviteUrl: string | undefined } {
  const instructions = joiningInstructionsSchema.parse(value);
  if (!instructions) return { text: undefined, inviteUrl: undefined };

  const lines = requirements(instructions, startsAt);
  const channel = instructions.channel && plainInstruction(instructions.channel, 160);
  const extraSteps =
    instructions.extra_steps && plainInstruction(instructions.extra_steps, 1000);
  if (channel) lines.push(`**Channel:** ${channel}`);
  if (extraSteps) lines.push(`**Extra steps:**\n${extraSteps}`);
  return {
    text: lines.join("\n") || undefined,
    inviteUrl: instructions.invite_url ?? undefined,
  };
}

function requirements(
  instructions: JoiningInstructions,
  startsAt: string | undefined,
): string[] {
  // Deliberately whitelist the public fields; private details never enter this list.
  const lines: string[] = [];
  if (typeof instructions.discord_required === "boolean") {
    lines.push(`**Discord:** ${instructions.discord_required ? "Required" : "Optional"}`);
  }
  if (instructions.voice) lines.push(`**Voice:** ${voiceLabels[instructions.voice]}`);
  if (typeof instructions.gather_minutes === "number") {
    const minutes = instructions.gather_minutes;
    const label =
      minutes === 0
        ? "At the run start"
        : `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} before the run`;
    const gatherAt = new Date(Date.parse(startsAt ?? "") - minutes * 60_000);
    const timestamp = Number.isNaN(gatherAt.getTime())
      ? undefined
      : formatDiscordDateTime(gatherAt.toISOString());
    lines.push(`**Gather:** ${label}${timestamp ? ` - ${timestamp}` : ""}`);
  }
  return lines;
}

function plainInstruction(value: string, limit: number): string {
  const normalized = value
    .replace(/\r\n?/gu, "\n")
    .replace(/[^\S\n]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) => (character === "\n" ? character : ""))
    .trim();
  const escaped = escapeMarkdown(normalized, {
    maskedLink: true,
    heading: true,
    bulletedList: true,
    numberedList: true,
  })
    .replace(/@/gu, "@\u200b")
    .replace(/</gu, "<\u200b")
    .replace(/^(\s*)(>|-#)/gmu, "$1\\$2");
  return truncateForDiscord(escaped, limit);
}
