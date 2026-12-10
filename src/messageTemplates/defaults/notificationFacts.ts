import type { TemplateField } from "@fullparty/admin/contracts";
import type { MessageCreateOptions } from "discord.js";
import { formatPersonalJoiningInstructions } from "../../discord/joiningInstructions.js";
import { isRecord } from "../../lib/valueReaders.js";
import { getDesignationDisplayName } from "../../notifications/formatters/assignments.js";
import { getRunCompletionDetails } from "../../notifications/formatters/completion.js";
import { getPartyFinderDetails } from "../../notifications/formatters/partyFinder.js";
import { getAssignmentExtraFields } from "../../notifications/formatters/roster.js";
import { getRunContacts } from "../../notifications/formatters/runContacts.js";
import {
  getNotificationStartTime,
  getRecordValue,
} from "../../notifications/formatters/values.js";
import type { NotificationDeliveryData } from "../../notifications/types.js";
import { notificationPresentationFacts as facts } from "../../notifications/v2NotificationMessage.js";
import type { TemplateVariables } from "../renderer.js";
import { loginFields, loginVariables } from "./account.js";
import { presentationField as field } from "./field.js";

type RunContext = ReturnType<typeof facts.context>;
const runHeaderFields = [
  field(
    "run",
    "Run title with fallback",
    "formatted",
    "The display title as styled in the built-in message.",
  ),
  field("group", "Host group", "formatted", "The display name of the host group."),
  field(
    "start",
    "Scheduled start (Discord)",
    "formatted",
    "The localized full Discord time when one was supplied.",
  ),
  field(
    "banner",
    "Run banner used in the layout",
    "url",
    "The banner used by this message.",
  ),
  field(
    "group_icon",
    "Group icon used in the layout",
    "url",
    "The icon used beside the run header.",
  ),
  field(
    "run_link",
    "View Run button URL",
    "url",
    "The validated run destination; never the applicant's account page.",
  ),
  field(
    "discord_link",
    "Group Discord button URL",
    "url",
    "The validated server link, when configured.",
  ),
  field(
    "note",
    "Host note",
    "formatted",
    "A formatted, length-limited cancellation or application reason.",
  ),
];
const applicationFields = [
  field(
    "application_link",
    "View Application button URL",
    "url",
    "The application route with the selected application on updates.",
  ),
  field(
    "applicant",
    "Applicant display name",
    "formatted",
    "Name of the applicant, when provided.",
  ),
  field(
    "character",
    "Character display name",
    "formatted",
    "Character and displayed world.",
  ),
  field(
    "character_avatar",
    "Character portrait used in the layout",
    "url",
    "An optional avatar next to the character.",
  ),
  field(
    "has_applicant",
    "Applicant details available",
    "boolean",
    "True when an applicant name or character was supplied.",
  ),
  field(
    "applicant_profile",
    "Applicant profile button URL",
    "url",
    "A validated optional link to the applicant's profile.",
  ),
  field(
    "pending",
    "Applications waiting",
    "number",
    "The pending count supplied for a review notification.",
  ),
];
const assignmentFields = [
  field(
    "position",
    "Roster position",
    "formatted",
    "The position, party, or bench label selected by the roster formatter.",
  ),
  field(
    "designation",
    "Designation (with fallback)",
    "formatted",
    "The roster designation used in the default title.",
  ),
  field(
    "filled_group",
    "Filling in for party",
    "formatted",
    "The party name for a fill-in assignment.",
  ),
  field(
    "show_schedule",
    "Start or position available",
    "boolean",
    "True when any line in the roster schedule section can be shown.",
  ),
  field(
    "has_roster",
    "Roster details available",
    "boolean",
    "True when an assigned character or additional rows can be shown.",
  ),
  field(
    "gap_before_rows",
    "Roster rows follow a character",
    "boolean",
    "True if the character and extra detail rows are both present.",
  ),
  field(
    "character",
    "Character display name",
    "formatted",
    "Character and displayed world.",
  ),
  field(
    "character_avatar",
    "Character portrait used in the layout",
    "url",
    "An optional avatar next to the character.",
  ),
  field(
    "assignment_link",
    "Assignment button URL",
    "url",
    "The action or run link selected for this notification.",
  ),
  {
    ...field(
      "roster_rows",
      "Formatted roster details",
      "list",
      "Up to six additional roster fields with optional icons.",
    ),
    items: [
      { key: "label", label: "Label", kind: "formatted" },
      { key: "value", label: "Value", kind: "formatted" },
      { key: "icon", label: "Thumbnail URL", kind: "url" },
    ],
  } satisfies TemplateField,
];
const reminderFields = [
  field(
    "relative_start",
    "Relative start time",
    "formatted",
    "A Discord relative timestamp, or “soon” if missing.",
  ),
  field(
    "join",
    "Joining directions",
    "formatted",
    "The placed recipient's formatted joining directions; only in personal reminders.",
  ),
  field(
    "join_link",
    "Join Run Discord button URL",
    "url",
    "The private invite selected for the run, if provided.",
  ),
  field("leads", "Party leads", "formatted", "Formatted lead contacts, when supplied."),
  field(
    "host",
    "Run host contact",
    "formatted",
    "The formatted host contact, when supplied.",
  ),
  field(
    "host_intro",
    "Run host heading prefix",
    "formatted",
    "“Or you” when a lead was listed, otherwise “You”.",
  ),
];
const completionFields = [
  field(
    "completed_suffix",
    "Completion time suffix",
    "formatted",
    "The full timestamp prefixed by a dash when a completion time is known.",
  ),
  field(
    "progress",
    "Furthest progress",
    "formatted",
    "The label and/or percentage that was recorded.",
  ),
  field(
    "milestone_lines",
    "Milestone results",
    "formatted",
    "The formatted list of progress and kills for recorded milestones.",
  ),
  field(
    "entry_mode",
    "Progress entry mode",
    "formatted",
    "How the run progress was entered.",
  ),
  field(
    "recorded_at",
    "Separate progress recording time",
    "formatted",
    "Only shown when different from the completion time.",
  ),
  field(
    "completion_notes",
    "Completion notes",
    "formatted",
    "Any notes included with the completion report.",
  ),
  field(
    "progress_url",
    "Progress report URL",
    "url",
    "The validated external progress report link.",
  ),
];
const finderFields = [
  field(
    "finder_location",
    "Party Finder location",
    "formatted",
    "The world, data center, and region as supplied.",
  ),
  field(
    "finder_character",
    "Party Finder character",
    "formatted",
    "The host character and world when available.",
  ),
  field(
    "finder_code",
    "Party Finder password",
    "formatted",
    "The password as supplied, with leading zeros preserved.",
  ),
  field(
    "finder_posted_at",
    "Party Finder posting time",
    "formatted",
    "The Discord timestamp of the posting.",
  ),
  field(
    "finder_status",
    "Party Finder status",
    "formatted",
    "The supplied Party Finder status.",
  ),
];
const classicFields = [
  field(
    "title",
    "Formatted embed title",
    "formatted",
    "The existing title with its notification icon.",
  ),
  field(
    "summary",
    "Formatted description",
    "formatted",
    "The notification copy with details filled in.",
  ),
  field("footer", "Category footer", "formatted", "The local category label and icon."),
  field(
    "color",
    "Category accent color",
    "number",
    "The existing accent color as a Discord RGB integer.",
  ),
  field("thumbnail", "Embed thumbnail", "url", "The validated image, if present."),
  field(
    "action",
    "Embed action URL",
    "url",
    "The existing notification link, if present.",
  ),
  field(
    "action_label",
    "Action button label",
    "formatted",
    "The existing caption for the notification link.",
  ),
  {
    ...field(
      "details",
      "Formatted detail rows",
      "list",
      "Any inline or full-width fields produced by the notification formatter.",
    ),
    items: [
      { key: "label", label: "Field label", kind: "formatted" },
      { key: "value", label: "Field value", kind: "formatted" },
      { key: "inline", label: "Inline", kind: "boolean" },
    ],
  } satisfies TemplateField,
];

export function notificationDisplayFields(type: string): TemplateField[] {
  if (type === "user.discord_login") return loginFields;
  if (facts.applicationStyle(type)) return [...runHeaderFields, ...applicationFields];
  if (type.startsWith("assignments.")) return [...runHeaderFields, ...assignmentFields];
  if (type === "runs.completed") return [...runHeaderFields, ...completionFields];
  if (type === "runs.party_finder_published")
    return [...runHeaderFields, ...finderFields];
  if (type === "runs.starting_now" || type === "runs.starting_soon")
    return [...runHeaderFields, ...reminderFields];
  return type === "runs.cancelled" ? runHeaderFields : classicFields;
}

export function notificationDisplayValues(
  type: string,
  data: NotificationDeliveryData,
  baseUrl: string,
  original?: MessageCreateOptions,
): TemplateVariables {
  if (type === "user.discord_login")
    return loginVariables(
      data.notification.action_url,
      getRecordValue({ payload: data.notification.payload }, "payload")
        ?.account_settings_url,
      baseUrl,
    );
  const application = facts.applicationStyle(type);
  if (!application && !type.startsWith("assignments.") && !type.startsWith("runs."))
    return classicVariables(original);
  const c = facts.context(data, { fullpartyWebBaseUrl: baseUrl });
  const { payload, startsAt } = c;
  const reminder = type === "runs.starting_now" || type === "runs.starting_soon";
  const labelLimit = reminder ? 240 : 800;
  const note =
    type === "runs.cancelled"
      ? facts.first(
          data.cancellation_reason,
          payload.cancellation_reason,
          data.notification.params.reason,
        )
      : facts.first(data.notification.params.reason, payload.review_reason);
  const values: TemplateVariables = {
    "display.run": facts.plain(c.title, labelLimit),
    "display.group": formatted(c.host, labelLimit),
    "display.start": startsAt,
    "display.banner": c.banner,
    "display.group_icon": c.groupIcon,
    "display.run_link": buttonUrl(c.runUrl),
    "display.discord_link": buttonUrl(c.discordUrl),
    "display.note": formatted(note, 1800),
  };
  if (application)
    return { ...values, ...applicationValues(c, application.reviewer === true) };
  if (type.startsWith("assignments.")) return { ...values, ...assignmentValues(c) };
  if (type === "runs.completed") return { ...values, ...completionValues(c) };
  if (type === "runs.party_finder_published") return { ...values, ...finderValues(c) };
  if (!reminder) return values;
  const joining = formatPersonalJoiningInstructions(
    payload.joining_instructions,
    getNotificationStartTime(data),
  );
  const contacts = getRunContacts(data, payload);
  return {
    ...values,
    "display.relative_start": startsAt?.replace(/:F>$/u, ":R>") ?? "soon",
    "display.join": joining.text,
    "display.join_link": buttonUrl(joining.inviteUrl),
    // Taking an invite disables the original server-link fallback, even if Discord rejected its length.
    "display.discord_link": joining.inviteUrl
      ? undefined
      : values["display.discord_link"],
    "display.leads": contacts.partyLeads,
    "display.host": contacts.runHost,
    "display.host_intro": contacts.partyLeads ? "Or you" : "You",
  };
}

function applicationValues(c: RunContext, reviewer: boolean): TemplateVariables {
  const { payload, data, options } = c;
  const applicationUrl = facts.applicationLink(c);
  const character = facts.characterName(c);
  const applicant = facts.first(payload.applicant_name);
  const count = data.notification.params.count;
  return {
    "display.application_link": buttonUrl(
      !reviewer ||
        (data.notification.type === "applications.updated" && applicationUrl !== c.runUrl)
        ? applicationUrl
        : undefined,
    ),
    "display.applicant": formatted(applicant),
    "display.character": formatted(character),
    "display.character_avatar": facts.safeUrl(payload.character_avatar_url, options),
    "display.has_applicant": Boolean(character ?? applicant),
    "display.applicant_profile": buttonUrl(
      facts.safeUrl(payload.applicant_profile_url, options),
    ),
    "display.pending":
      typeof count === "number" && Number.isFinite(count) ? count : undefined,
  };
}

function assignmentValues(c: RunContext): TemplateVariables {
  const { payload, data, options } = c;
  const type = data.notification.type;
  const bench = type === "assignments.roster_published_bench";
  const roster = getRecordValue(payload, "roster");
  const position = bench ? "Bench" : facts.assignmentPosition(c);
  const filled =
    !bench && roster?.is_fill_in === true
      ? facts.first(roster.filled_group_label)
      : undefined;
  const character = facts.characterName(c);
  const rows = getAssignmentExtraFields(data)
    .filter((entry) => !facts.isPositionLabel(entry.label))
    .slice(0, 6)
    .map(({ label, value }) => ({
      label: facts.plain(label, 100),
      value: facts.plain(value),
      icon: facts.rosterFieldIcon(c, label),
    }));
  return {
    "display.position": formatted(position),
    "display.designation": facts.plain(getDesignationDisplayName(data) ?? "Designation"),
    "display.filled_group": formatted(filled),
    "display.show_schedule": Boolean(c.startsAt ?? position ?? filled),
    "display.has_roster": character !== undefined || rows.length > 0,
    "display.gap_before_rows": character !== undefined && rows.length > 0,
    "display.character": formatted(character),
    "display.character_avatar": facts.safeUrl(payload.character_avatar_url, options),
    "display.assignment_link": buttonUrl(
      type.startsWith("assignments.designation_")
        ? c.actionUrl
        : (c.actionUrl ?? c.runUrl),
    ),
    "display.roster_rows": rows,
  };
}

function completionValues(c: RunContext): TemplateVariables {
  const details = getRunCompletionDetails(c.payload);
  const completed = details?.completedAt?.split(" (")[0];
  return {
    "display.completed_suffix": completed ? ` - ${completed}` : undefined,
    "display.progress": formatted(details?.furthestProgress),
    "display.milestone_lines": details?.milestones
      .map(
        ({ label, details: progress }) =>
          `> • ${facts.plain(label)}${progress.length ? `: ${facts.plain(progress.join(", "))}` : ""}`,
      )
      .join("\n"),
    "display.entry_mode": formatted(details?.entryMode),
    "display.recorded_at":
      details?.progressRecordedAt === details?.completedAt
        ? undefined
        : details?.progressRecordedAt,
    "display.completion_notes": formatted(details?.progressNotes, 1200),
    "display.progress_url": facts.safeUrl(details?.progressLinkUrl, c.options),
  };
}

function finderValues(c: RunContext): TemplateVariables {
  const details = getPartyFinderDetails(c.data);
  const lookup = getRecordValue(c.payload, "party_finder");
  const world = facts.first(lookup?.character_world);
  const location = [
    details.world,
    facts.first(lookup?.datacenter),
    facts.first(lookup?.region),
  ]
    .filter(Boolean)
    .join(" - ");
  return {
    "display.finder_location": location ? facts.plain(location) : undefined,
    "display.finder_character": details.character
      ? `${facts.plain(details.character)}${world ? ` @ ${facts.plain(world)}` : ""}`
      : undefined,
    "display.finder_code": details.password?.replaceAll("`", "'").replaceAll("\n", " "),
    "display.finder_posted_at": details.publishedAt,
    "display.finder_status": formatted(details.status),
  };
}

function classicVariables(message?: MessageCreateOptions): TemplateVariables {
  const embed = message?.embeds?.[0];
  const row = message?.components?.[0];
  const action: unknown =
    isRecord(row) && Array.isArray(row.components) ? row.components[0] : undefined;
  if (!isRecord(embed)) return {};
  const footer = getRecordValue(embed, "footer");
  const thumbnail = getRecordValue(embed, "thumbnail");
  const rows = Array.isArray(embed.fields)
    ? (embed.fields as unknown[]).filter(isRecord)
    : [];
  return {
    "display.title": string(embed.title),
    "display.summary": string(embed.description),
    "display.footer": string(footer?.text),
    "display.color": typeof embed.color === "number" ? embed.color : undefined,
    "display.thumbnail": string(thumbnail?.url),
    "display.action": string(embed.url),
    "display.action_label": isRecord(action) ? string(action.label) : undefined,
    "display.details": rows.map((row) => ({
      label: string(row.name),
      value: string(row.value),
      inline: row.inline === true,
    })),
  };
}

function formatted(value: string | undefined, limit?: number): string | undefined {
  return value === undefined ? undefined : facts.plain(value, limit);
}

function buttonUrl(value: string | undefined): string | undefined {
  return value && value.length <= 512 ? value : undefined;
}

function string(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
