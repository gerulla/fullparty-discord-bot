import { getLooseNumber } from "../lib/valueReaders.js";
import type { GuildRunReminderData } from "./runReminderTypes.js";
import type { RunReminderFailure } from "./types.js";

type Participant = GuildRunReminderData["participants"][number];

export function getRunReminderGuestCount(data: GuildRunReminderData): number {
  return Math.max(data.guest_count ?? 0, data.guest_participants?.length ?? 0);
}

// Guests count towards the roster, but have no account to process for roles or nicknames.
export function getRunReminderPlacedUserCount(data: GuildRunReminderData): number {
  const totalPlacedCount =
    getLooseNumber(data, "total_placed_count") - getRunReminderGuestCount(data);
  const discordUserCount = getRunReminderDiscordUserIds(data).length;
  const unlinkedCount = getRunReminderUnlinkedPlacedUserCount(data);

  return Math.max(totalPlacedCount, discordUserCount + unlinkedCount);
}

export function getRunReminderUnlinkedParticipants(
  data: GuildRunReminderData,
): Participant[] {
  const participants: Participant[] = [];
  for (const candidate of [
    ...data.unlinked_participants,
    ...data.participants.filter((participant) => !participant.discord_user_id),
  ]) {
    const character = formatParticipantCharacterLabel(candidate);
    const duplicateIndex = participants.findIndex((participant) => {
      if (participant.user_id !== undefined && candidate.user_id !== undefined) {
        return participant.user_id === candidate.user_id;
      }

      return (
        character !== undefined &&
        formatParticipantCharacterLabel(participant) === character
      );
    });
    const previous = participants[duplicateIndex];
    if (previous) {
      participants[duplicateIndex] = {
        ...candidate,
        ...previous,
        character: previous.character ?? candidate.character,
        primary_character: previous.primary_character ?? candidate.primary_character,
      };
    } else {
      participants.push(candidate);
    }
  }
  return participants;
}

export function getRunReminderUnlinkedPlacedUserCount(
  data: GuildRunReminderData,
): number {
  return Math.max(
    getLooseNumber(data, "unlinked_count"),
    getRunReminderUnlinkedParticipants(data).length,
  );
}

export function createUnlinkedPlacedUserFailures(
  data: GuildRunReminderData,
): RunReminderFailure[] {
  const unlinkedCount = getRunReminderUnlinkedPlacedUserCount(data);
  const participants = getRunReminderUnlinkedParticipants(data);
  const known = participants.map((participant, index) => ({
    discordUserId:
      formatParticipantCharacterLabel(participant) ??
      `Unlinked user ${String(index + 1)}`,
    error: "No Discord Account Linked",
  }));
  const unnamed = Array.from({ length: unlinkedCount - known.length }, (_, index) => ({
    discordUserId: `Unlinked user ${String(known.length + index + 1)}`,
    error: "No Discord Account Linked",
  }));

  return [...known, ...unnamed];
}

export function getRunReminderDiscordUserIds(data: GuildRunReminderData): string[] {
  return Array.from(
    new Set([
      ...data.discord_user_ids,
      ...data.participants.flatMap((participant) =>
        participant.discord_user_id ? [participant.discord_user_id] : [],
      ),
    ]),
  );
}

export function formatParticipantCharacterLabel(participant: {
  character?: { name: string; world: string } | undefined;
  primary_character?: { name: string; world: string } | undefined;
}): string | undefined {
  const character = participant.character ?? participant.primary_character;

  if (!character) {
    return undefined;
  }

  return `${character.name} [${character.world}]`;
}

export function getParticipantCharacter(participant: {
  character?: { name: string; world: string } | undefined;
  primary_character?: { name: string; world: string } | undefined;
}): { name: string; world: string } | undefined {
  return participant.primary_character ?? participant.character;
}
