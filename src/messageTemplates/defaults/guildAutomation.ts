import type { MessageTemplate } from "@fullparty/admin/contracts";
import { formatPublicJoiningInstructions } from "../../discord/joiningInstructions.js";
import {
  formatRunStartsLine,
  getRunAutomationActivityTitle,
  truncateText,
} from "../../guildAutomation/presentation/common.js";
import { createFailuresField } from "../../guildAutomation/presentation/failures.js";
import type { AutomationV2Copy } from "../../guildAutomation/presentation/v2.js";
import type { GuildRunReminderData } from "../../guildAutomation/runReminderTypes.js";
import type { RunParticipantSyncResult } from "../../guildAutomation/runParticipantSyncTypes.js";
import type { TemplateVariables } from "../renderer.js";
import { presentationField as field } from "./field.js";
import { botControls, card, components, divider, line, link, text } from "./layout.js";

export const reminderStartFields = [
  field(
    "run_label",
    "Upcoming or starting run label",
    "formatted",
    "The run number with its reminder stage.",
  ),
  field(
    "run_title_suffix",
    "Optional run title suffix",
    "formatted",
    "The run name, prefixed with a colon when available.",
  ),
  field(
    "starts_line",
    "Full Discord start time",
    "formatted",
    "The absolute and relative Discord timestamps.",
  ),
  field(
    "public_joining",
    "Public joining requirements",
    "formatted",
    "Discord requirement, voice requirement, and gathering time only.",
  ),
];
export const automationResultFields = [
  field(
    "outcome_title",
    "Automation outcome heading",
    "formatted",
    "The assignment, nickname, or cleanup title with its outcome.",
  ),
  field(
    "result_description",
    "Run and processed roster summary",
    "formatted",
    "The run context and number of participants checked.",
  ),
  field(
    "statistics",
    "Formatted results",
    "formatted",
    "The computed role, nickname, or cleanup stats, including any skipped outcomes.",
  ),
  field(
    "result_note",
    "Outcome note",
    "formatted",
    "The reason or next step for the current automation result.",
  ),
  field(
    "failure_preview",
    "Failure summary",
    "formatted",
    "The existing short failure preview shown in the server's bot log.",
  ),
  field(
    "failure_color",
    "Failure accent color",
    "number",
    "The accent color for the result.",
  ),
  field(
    "view_run",
    "View Run button URL",
    "url",
    "The validated public link to the run.",
  ),
];
export const participantDisplayFields = [
  field(
    "participant",
    "Discord participant",
    "formatted",
    "The participant displayed as a non-pinging Discord mention.",
  ),
  field(
    "run_role",
    "Discord run role",
    "formatted",
    "The affected role displayed as a non-pinging Discord mention.",
  ),
];

export function reminderStartLayout(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    links: [],
    content:
      "⚙️ Automation started for {{ display.run_label }}{{ display.run_title_suffix }}.",
    lines: [
      line("{{ display.starts_line }}"),
      line(
        "**Joining Requirements**\n{{ display.public_joining }}",
        "display.public_joining",
      ),
      line("Role assignment and nickname sync status will follow here."),
    ],
  };
}

export function automationResultLayout(): MessageTemplate {
  return components(
    [
      text("## {{ display.outcome_title }}\n{{ display.result_description }}"),
      divider(),
      text("{{ display.statistics }}"),
      divider(),
      card(11974326, [text("### :fpnote: Note\n{{ display.result_note }}")]),
      {
        ...card(
          0xef4444,
          [text("## Failure Details\n{{ display.failure_preview }}")],
          "display.failure_preview",
        ),
        colorFrom: "display.failure_color",
      },
      botControls(link("View Run", "display.view_run")),
      text("-# FullParty • Discord Automation"),
    ],
    false,
  );
}

export function participantLayout(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    content:
      "FullParty Run #{{ run.id }} participant sync for {{ display.participant }}: {{ result.status }}.\nRun role {{ display.run_role }}: {{ result.role }}.\nNickname: {{ result.nickname }}.",
    links: [],
  };
}

export function reminderStartValues(data: GuildRunReminderData): TemplateVariables {
  const runName = getRunAutomationActivityTitle(data);
  const startsAt = data.run?.starts_at ?? data.starts_at;
  return {
    "display.run_label":
      data.reminder_type === "starting_now"
        ? `Run #${String(data.run_id)} Starting Now`
        : `Upcoming Run #${String(data.run_id)}`,
    "display.run_title_suffix": runName ? `: ${runName}` : undefined,
    "display.starts_line": formatRunStartsLine(startsAt),
    "display.public_joining": formatPublicJoiningInstructions(
      data.run?.joining_instructions,
      startsAt,
    ),
  };
}

export function automationResultValues(copy: AutomationV2Copy): TemplateVariables {
  const failure = createFailuresField(copy.failures);
  return {
    "display.outcome_title": copy.title,
    "display.result_description": copy.description,
    "display.statistics": copy.statistics,
    "display.result_note": truncateText(copy.note, 1000),
    "display.failure_preview": failure ? truncateText(failure.value, 1000) : undefined,
    "display.failure_color": copy.failureColor,
    "display.view_run": validatedRunLink(copy.runUrl),
  };
}

export function participantDisplayValues(
  result: RunParticipantSyncResult,
): TemplateVariables {
  return {
    "display.participant": `<@${result.discordUserId}>`,
    "display.run_role": `<@&${result.roleId}>`,
  };
}

function validatedRunLink(value: string | undefined): string | undefined {
  if (!value || value.length > 512) return;
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    // Missing or malformed optional links are not rendered.
  }
}
