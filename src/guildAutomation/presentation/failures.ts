import type { APIEmbedField } from "discord.js";
import type { AutomationFailureDetailsSection } from "../automationFailureDetails.js";
import {
  createAutomationFailureDetailsCustomId,
  storeAutomationFailureDetails,
} from "../automationFailureDetails.js";
import {
  formatParticipantCharacterLabel,
  getRunReminderDiscordUserIds,
  getRunReminderGuestCount,
  getRunReminderPlacedUserCount,
  getRunReminderUnlinkedParticipants,
  getRunReminderUnlinkedPlacedUserCount,
} from "../participants.js";
import type { GuildRunCompletedData, GuildRunReminderData } from "../runReminderTypes.js";
import type { RunReminderFailure } from "../types.js";
import {
  formatPlural,
  formatReminderType,
  formatRunStartsLine,
  getRunAutomationActivityTitle,
  truncateText,
} from "./common.js";

export function createAutomationFailureDetailsId(input: {
  context?: string | undefined;
  sections: (AutomationFailureDetailsSection | undefined)[];
  title: string;
}): string | undefined {
  const sections = input.sections.filter(
    (section): section is AutomationFailureDetailsSection =>
      section !== undefined && section.details.length > 0,
  );

  if (sections.length === 0) {
    return undefined;
  }

  return storeAutomationFailureDetails({
    context: input.context,
    sections,
    title: input.title,
  });
}

export function createAutomationFailureSection(
  title: string,
  failures: RunReminderFailure[],
): AutomationFailureDetailsSection | undefined {
  if (failures.length === 0) {
    return undefined;
  }

  return {
    details: failures.map((failure) => ({
      reason: failure.error,
      subject:
        failure.discordUserId === "*"
          ? "General automation failure"
          : failure.discordUserId,
    })),
    title,
  };
}

export function createGuestSection(
  data: GuildRunReminderData,
): AutomationFailureDetailsSection | undefined {
  const count = getRunReminderGuestCount(data);
  if (!count) {
    return undefined;
  }

  const details = (data.guest_participants ?? []).map(({ character }) => {
    const name = character.name?.length ? character.name : "Unnamed character";
    return {
      subject: character.world ? `${name} [${character.world}]` : name,
      reason: "Applied as a guest.",
    };
  });
  const missing = count - details.length;
  if (missing > 0) {
    details.push({
      subject: `${String(missing)} unnamed ${formatPlural(missing, "guest")}`,
      reason: "FullParty did not include character details.",
    });
  }

  return { title: `Guest Applications (${String(count)})`, details };
}

export function formatGuestNames(section: AutomationFailureDetailsSection): string {
  const names = section.details
    .slice(0, 5)
    .map(({ subject }) => `> \`${truncateText(subject, 80)}\``);
  if (section.details.length > names.length) {
    names.push("> See Roster Details for the full list.");
  }

  return names.join("\n");
}

export function createRosterFailureSections(
  data: GuildRunReminderData,
): AutomationFailureDetailsSection[] {
  const participants = getRunReminderUnlinkedParticipants(data);
  const unlinkedCount = getRunReminderUnlinkedPlacedUserCount(data);
  const unnamedCount = unlinkedCount - participants.length;
  const missingCount =
    getRunReminderPlacedUserCount(data) -
    getRunReminderDiscordUserIds(data).length -
    unlinkedCount;
  const details = participants.map((participant) => {
    const subject =
      formatParticipantCharacterLabel(participant) ?? "Unlinked placed user";
    const context = [
      typeof participant.is_group_member === "boolean"
        ? `Group Member: ${participant.is_group_member ? "yes" : "no"}`
        : undefined,
      participant.group_role ? `Group Role: ${participant.group_role}` : undefined,
    ]
      .filter(Boolean)
      .join(", ");

    return {
      reason: `No Discord Account Linked.${context ? ` ${context}.` : ""}`,
      subject,
    };
  });
  if (unnamedCount > 0) {
    details.push({
      reason:
        "FullParty reported these users as unlinked but did not include their details.",
      subject: `${String(unnamedCount)} unnamed unlinked ${formatPlural(unnamedCount, "user")}`,
    });
  }
  const sections: AutomationFailureDetailsSection[] = [];
  if (details.length > 0) {
    sections.push({ details, title: "Users Not Linked On FullParty" });
  }
  if (missingCount > 0) {
    sections.push({
      details: [
        {
          reason:
            "FullParty included these users in the roster total but did not send their details or Discord link status.",
          subject: `${String(missingCount)} unresolved roster ${formatPlural(missingCount, "user")}`,
        },
      ],
      title: "Roster Details Not Provided",
    });
  }
  return sections;
}

export function createAutomationFailureDetailsContext(
  data: GuildRunReminderData,
): string {
  const runTitle = getRunAutomationActivityTitle(data);
  const runLabel = runTitle
    ? `Run #${String(data.run_id)} - ${runTitle}`
    : `Run #${String(data.run_id)}`;

  return [
    runLabel,
    formatReminderType(data.reminder_type).replaceAll("*", ""),
    formatRunStartsLine(data.starts_at)?.replace("**Starts:** ", "Starts: "),
  ]
    .filter((value): value is string => Boolean(value))
    .join("\n");
}

export function createRunCompletedFailureDetailsContext(
  data: GuildRunCompletedData,
): string {
  const runTitle = getRunAutomationActivityTitle(data);
  const runLabel = runTitle
    ? `Run #${String(data.run_id)} - ${runTitle}`
    : `Run #${String(data.run_id)}`;

  return [
    runLabel,
    data.type === "runs.cancelled" ? "Cancelled" : "Completed",
    data.group_slug ? `Group: ${data.group_slug}` : undefined,
  ]
    .filter((value): value is string => Boolean(value))
    .join("\n");
}

export function createFailureDetailsButtonRow(
  detailsId: string,
  label = "Failure Details",
) {
  return {
    components: [
      {
        custom_id: createAutomationFailureDetailsCustomId(detailsId),
        emoji: {
          name: "🔎",
        },
        label,
        style: 2,
        type: 2,
      },
    ],
    type: 1,
  } as const;
}

export function createFailuresField(
  failures: RunReminderFailure[],
): APIEmbedField | undefined {
  if (failures.length === 0) {
    return undefined;
  }

  const visibleFailures = failures.slice(0, 5);
  const hiddenFailureCount = failures.length - visibleFailures.length;
  const lines = visibleFailures.map(
    (failure) => `\`${failure.discordUserId}\`: ${truncateText(failure.error, 120)}`,
  );

  if (hiddenFailureCount > 0) {
    lines.push(`...and ${String(hiddenFailureCount)} more failure(s).`);
  }

  return {
    inline: false,
    name: "Failure Details",
    value: lines.join("\n"),
  };
}
