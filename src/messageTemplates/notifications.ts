import type {
  TemplateField,
  TemplateFixture,
  TemplateTarget,
} from "@fullparty/admin/contracts";
import {
  getNotificationCopy,
  getSupportedNotificationTypes,
} from "../notifications/notificationCopyCatalog.js";
import { getNotificationStartTime } from "../notifications/formatters/values.js";
import { NotificationMessageService } from "../notifications/notificationMessageService.js";
import type { NotificationDeliveryData } from "../notifications/types.js";
import type { MessageCreateOptions } from "discord.js";
import { templateField } from "./defaults/field.js";
import {
  notificationDisplayFields,
  notificationDisplayValues,
} from "./defaults/notificationFacts.js";
import type { TemplateVariables } from "./renderer.js";

export { templateField } from "./defaults/field.js";
const supportedTypes = new Set(getSupportedNotificationTypes());

const commonFields = [
  templateField(
    "notification.title",
    "Notification title",
    "text",
    "The default title for this notification.",
    false,
  ),
  templateField(
    "notification.type",
    "Notification type",
    "text",
    "The FullParty notification identifier.",
    false,
  ),
  templateField(
    "notification.category",
    "Category",
    "text",
    "The FullParty notification category.",
    false,
  ),
  templateField(
    "notification.action_url",
    "Action URL",
    "url",
    "The destination provided for this notification.",
  ),
];
const runFields = [
  templateField("run.title", "Run title", "text", "The run or activity name."),
  templateField("run.id", "Run ID", "number", "The FullParty activity identifier."),
  templateField(
    "run.starts_at",
    "Scheduled start",
    "timestamp",
    "A Discord timestamp in the viewer's time zone.",
  ),
  templateField(
    "run.status",
    "Run status",
    "text",
    "The activity status supplied by FullParty.",
  ),
  templateField("run.url", "Run URL", "url", "The FullParty link to view the run."),
  templateField("run.banner", "Run banner", "url", "The run's banner image."),
  templateField("group.name", "Group", "text", "The run's host group."),
  templateField("group.logo", "Group logo", "url", "The host group's icon."),
  templateField(
    "group.discord_url",
    "Group Discord",
    "url",
    "A Discord link supplied for the host group.",
  ),
];
const characterFields = [
  templateField(
    "character.name",
    "Character",
    "text",
    "The character associated with this notification.",
  ),
  templateField("character.world", "World", "text", "The character's FFXIV world."),
  templateField(
    "character.datacenter",
    "Data center",
    "text",
    "The character's FFXIV data center.",
  ),
  templateField(
    "character.avatar",
    "Character avatar",
    "url",
    "The character's portrait.",
  ),
];
const assignmentFields = [
  templateField("assignment.slot", "Slot", "text", "The roster assignment's slot label."),
  templateField(
    "assignment.party",
    "Party",
    "text",
    "The group or party within the roster.",
  ),
  templateField(
    "assignment.position",
    "Position",
    "text",
    "The player position on the roster.",
  ),
  templateField(
    "assignment.role",
    "Designation",
    "text",
    "The assignment's role or designation.",
  ),
  templateField("assignment.job", "Character job", "text", "The assigned class or job."),
  templateField(
    "assignment.attendance",
    "Attendance status",
    "text",
    "The roster attendance status.",
  ),
  listField(
    "assignment.fields",
    "Roster details",
    "Additional roster fields, such as a class or raid position.",
    [
      { key: "label", label: "Label", kind: "text" },
      { key: "value", label: "Value", kind: "text" },
    ],
  ),
];
const applicationFields = [
  templateField(
    "application.id",
    "Application ID",
    "number",
    "The FullParty application identifier.",
  ),
  templateField(
    "application.applicant",
    "Applicant",
    "text",
    "The applicant's FullParty display name.",
  ),
  templateField(
    "application.url",
    "Application URL",
    "url",
    "The link to review or view the application.",
  ),
  templateField(
    "application.profile",
    "Applicant profile",
    "url",
    "The applicant's FullParty profile link.",
  ),
  templateField(
    "application.reason",
    "Review reason",
    "text",
    "The host's note about the application.",
  ),
  templateField(
    "application.pending",
    "Waiting applications",
    "number",
    "The number of applications waiting for review.",
  ),
];
const privateJoiningFields = [
  templateField(
    "joining.discord_required",
    "Discord required",
    "boolean",
    "Whether Discord is required for this run.",
  ),
  templateField(
    "joining.voice",
    "Voice requirement",
    "text",
    "The voice requirements supplied for this run.",
  ),
  templateField(
    "joining.gather_minutes",
    "Gather minutes",
    "number",
    "How many minutes before the start to gather.",
  ),
  templateField(
    "joining.channel",
    "Private channel",
    "text",
    "Only included when FullParty sent this detail to the recipient.",
  ),
  templateField(
    "joining.instructions",
    "Extra instructions",
    "text",
    "Private directions provided to the recipient.",
  ),
  templateField(
    "joining.invite",
    "Private invite",
    "url",
    "The personal run invite, when provided.",
  ),
  templateField("run.host", "Run host", "text", "The host's character name."),
  listField(
    "run.leads",
    "Party leads",
    "Known party leads supplied with the notification.",
    [
      { key: "name", label: "Character", kind: "text" },
      { key: "world", label: "World", kind: "text" },
    ],
  ),
];
const partyFinderFields = [
  templateField(
    "finder.character",
    "Party Finder host",
    "text",
    "The character who opened Party Finder.",
  ),
  templateField(
    "finder.world",
    "Party Finder world",
    "text",
    "The world supplied for the listing.",
  ),
  templateField(
    "finder.datacenter",
    "Party Finder data center",
    "text",
    "The listing's data center.",
  ),
  templateField(
    "finder.region",
    "Party Finder region",
    "text",
    "The region supplied for the listing.",
  ),
  templateField(
    "finder.password",
    "Party Finder password",
    "text",
    "Private listing password, when FullParty sent it to this recipient.",
  ),
  templateField(
    "finder.published_at",
    "Party Finder posted at",
    "timestamp",
    "When the listing was published.",
  ),
];
const completionFields = [
  templateField(
    "completion.finished_at",
    "Completed at",
    "timestamp",
    "The recorded completion time.",
  ),
  templateField(
    "completion.progress",
    "Progress",
    "text",
    "The furthest progress recorded.",
  ),
  templateField(
    "completion.notes",
    "Completion notes",
    "text",
    "Additional notes on the run.",
  ),
  templateField(
    "completion.report",
    "Progress report",
    "url",
    "An optional report link.",
  ),
  listField(
    "completion.milestones",
    "Milestones",
    "Progress or kills listed in the completion notification.",
    [
      { key: "label", label: "Milestone", kind: "text" },
      { key: "kills", label: "Kills", kind: "number" },
      { key: "progress", label: "Best progress", kind: "number" },
      { key: "notes", label: "Notes", kind: "text" },
    ],
  ),
];

export const notificationFallback = "notification:fallback";
export const notificationEventName = "discord.notification.delivery";

function listField(
  key: string,
  label: string,
  description: string,
  items: NonNullable<TemplateField["items"]>,
): TemplateField {
  return { ...templateField(key, label, "list", description), items };
}

export function notificationTemplateTargets(): TemplateTarget[] {
  return [...getSupportedNotificationTypes(), "fallback"].map((type) => ({
    key: `notification:${type}`,
    section: "notifications",
    event: notificationEventName,
    variant: type,
    title:
      type === "fallback"
        ? "Unknown notification fallback"
        : getNotificationCopy(type).title,
    description:
      type === "fallback"
        ? "The default presentation for unrecognized notifications."
        : getNotificationCopy(type).description,
    audience: "recipient",
    destination: "Private DM to the recipient supplied by FullParty",
    fields: fieldsFor(type),
  }));
}

function fieldsFor(type: string): TemplateField[] {
  const category = type.split(".")[0];
  return [
    ...commonFields,
    ...notificationDisplayFields(type),
    ...(category && ["applications", "assignments", "runs"].includes(category)
      ? runFields
      : []),
    ...(category && ["applications", "assignments", "characters"].includes(category)
      ? characterFields
      : []),
    ...(category === "applications" ? applicationFields : []),
    ...(category === "assignments" ? assignmentFields : []),
    ...(category === "characters"
      ? [
          templateField(
            "character.method",
            "Account method",
            "text",
            "How the character was linked.",
          ),
        ]
      : []),
    ...(type.startsWith("user.social_account.")
      ? [
          templateField(
            "account.provider",
            "Account provider",
            "text",
            "The social account provider.",
          ),
        ]
      : []),
    ...(type === "user.discord_login"
      ? [
          templateField(
            "account.settings_url",
            "Account settings URL",
            "url",
            "The FullParty account settings link.",
          ),
        ]
      : []),
    ...(type === "runs.cancelled"
      ? [
          templateField(
            "run.reason",
            "Cancellation reason",
            "text",
            "The run host's cancellation note.",
          ),
        ]
      : []),
    ...(type === "runs.starting_soon" || type === "runs.starting_now"
      ? privateJoiningFields
      : []),
    ...(type === "runs.completed" ? completionFields : []),
    ...(type === "runs.party_finder_published" ? partyFinderFields : []),
  ];
}

export function notificationVariables(
  data: NotificationDeliveryData,
  baseUrl: string,
  original?: MessageCreateOptions,
): TemplateVariables {
  const { notification } = data;
  const type = supportedTypes.has(notification.type) ? notification.type : "fallback";
  const p = record(notification.payload);
  const params = notification.params;
  const joining = record(p.joining_instructions);
  const completion = record(p.completion);
  const finder = record(p.party_finder);
  const roster = record(p.roster);
  const allowed = new Set(fieldsFor(type).map((field) => field.key));
  const variables: TemplateVariables = {
    "notification.type": notification.type,
    "notification.title": getNotificationCopy(notification.type).title,
    "notification.category": notification.category,
    "notification.action_url": templateUrl(notification.action_url, baseUrl),
    "run.title": firstText(p.run_title, params.activity, p.activity_title),
    "run.id": number(p.activity_id),
    "run.starts_at": getNotificationStartTime(data),
    "run.status": firstText(p.status),
    "run.url": templateUrl(p.run_url, baseUrl),
    "run.banner": templateUrl(p.banner_image_url ?? p.activity_banner_image_url, baseUrl),
    "run.reason": firstText(
      data.cancellation_reason,
      p.cancellation_reason,
      params.reason,
    ),
    "run.host": firstText(record(p.run_host ?? data.run_host).character_name),
    "run.leads": records(p.party_leads ?? data.party_leads).map((entry) => ({
      name: firstText(entry.character_name),
      world: firstText(entry.character_world),
    })),
    "group.name": firstText(p.group_name, params.group, p.group_slug),
    "group.logo": templateUrl(p.group_icon_url ?? p.group_profile_image_url, baseUrl),
    "group.discord_url": templateUrl(p.discord_url, baseUrl),
    "character.name": firstText(params.character, p.character_name),
    "character.world": firstText(params.world, p.character_world, p.world),
    "character.datacenter": firstText(
      params.datacenter,
      p.character_datacenter,
      p.datacenter,
    ),
    "character.avatar": templateUrl(
      p.character_avatar_url ?? p.character_image_url,
      baseUrl,
    ),
    "character.method": firstText(params.method, p.method),
    "application.id": number(p.application_id),
    "application.applicant": firstText(p.applicant_name),
    "application.url": templateUrl(p.application_url, baseUrl),
    "application.profile": templateUrl(p.applicant_profile_url, baseUrl),
    "application.reason": firstText(params.reason, p.review_reason),
    "application.pending": number(params.count),
    "assignment.slot": firstText(params.slot, p.slot_label),
    "assignment.party": firstText(params.slot_group, p.slot_group, roster.group_label),
    "assignment.position": firstText(
      params.position,
      record(roster.selected_position).label,
    ),
    "assignment.role": firstText(
      params.designation,
      p.designation_label,
      p.designation_key,
    ),
    "assignment.job": firstText(params.class, params.class_shorthand, p.class_name),
    "assignment.attendance": firstText(p.attendance_status),
    "assignment.fields": records(roster.fields).map((entry) => ({
      label: firstText(entry.label, entry.key),
      value: firstText(entry.display_value),
    })),
    "account.provider": firstText(params.provider, p.provider),
    "account.settings_url": templateUrl(p.account_settings_url, baseUrl),
    "joining.discord_required":
      typeof joining.discord_required === "boolean"
        ? joining.discord_required
        : undefined,
    "joining.voice": firstText(joining.voice),
    "joining.gather_minutes": number(joining.gather_minutes),
    "joining.channel": firstText(joining.channel),
    "joining.instructions": firstText(joining.extra_steps),
    "joining.invite": templateUrl(joining.invite_url, baseUrl),
    "finder.character": firstText(finder.character_name, params.character),
    "finder.world": firstText(finder.world, params.world),
    "finder.datacenter": firstText(finder.datacenter),
    "finder.region": firstText(finder.region),
    "finder.password": firstText(finder.password, params.password),
    "finder.published_at": firstText(finder.published_at),
    "completion.finished_at": firstText(completion.completed_at),
    "completion.progress": firstText(
      completion.furthest_progress_label,
      completion.furthest_progress,
    ),
    "completion.notes": firstText(completion.progress_notes),
    "completion.report": templateUrl(completion.progress_link_url, baseUrl),
    "completion.milestones": records(completion.milestones).map((entry) => ({
      label: firstText(entry.milestone_label, entry.milestone_key),
      kills: number(entry.kills),
      progress: number(entry.best_progress_percent),
      notes: firstText(entry.notes),
    })),
    ...notificationDisplayValues(type, data, baseUrl, original),
  };
  return Object.fromEntries(
    Object.entries(variables).filter(([key]) => allowed.has(key)),
  );
}

export function notificationFixture(
  variant: string,
  fixture: TemplateFixture,
  baseUrl: string,
) {
  const type = variant === "fallback" ? "event.example" : variant;
  const boundary = fixture === "boundary";
  const extended = fixture === "extended" || boundary;
  const richer =
    fixture === "minimal"
      ? {}
      : {
          action_url: "/groups/example/runs/84",
          params: {
            count: extended ? 0 : 3,
            provider: "Discord",
            method: "Manual verification",
          },
          payload: {
            run_title: boundary
              ? "Aether practice ".repeat(60).trim()
              : "Aether practice",
            activity_id: 84,
            run_url: "/groups/example/runs/84",
            group_name: "Example group",
            starts_at: "2026-12-10T18:00:00Z",
            banner_image_url: extended ? "/images/example-banner.webp" : undefined,
            group_icon_url: extended ? "/images/example-group.webp" : undefined,
            character_name: "Lyra Example",
            character_world: "Omega",
            character_avatar_url: extended ? "/images/example-character.webp" : undefined,
            status: "confirmed",
            slot_label: "Position 2",
            slot_group: "Party A",
            designation_label: "Party lead",
            applicant_name: "Example applicant",
            application_id: 17,
            application_url: "/groups/example/runs/84/applications",
            applicant_profile_url: extended ? "/users/example-applicant" : undefined,
            cancellation_reason: extended ? "The host is unavailable." : undefined,
            review_reason: boundary
              ? "We're using a different roster for this run. ".repeat(46).trim()
              : extended
                ? "We're using a different roster for this run."
                : undefined,
            joining_instructions: {
              discord_required: true,
              voice: "listen",
              gather_minutes: 15,
              channel: "Raid 2",
              extra_steps: boundary
                ? "Meet at the main entrance. ".repeat(75).trim()
                : "Meet at the main entrance.",
              invite_url: "https://discord.gg/example",
            },
            party_leads: [{ character_name: "Sera Sample", character_world: "Spriggan" }],
            run_host: { character_name: "Alex Sample", character_world: "Moogle" },
            roster: {
              is_fill_in: extended,
              filled_group_label: extended ? "Party B" : undefined,
              fields: [
                { label: "Raid Position", display_value: "Healer" },
                ...(extended
                  ? [
                      {
                        label: "Character Class",
                        display_value: "Astrologian",
                        icon_url: "/images/example-job.webp",
                      },
                      { label: "Check in", display_value: "Ready" },
                    ]
                  : []),
              ],
            },
            party_finder: {
              character_name: "Lyra Example",
              world: "Omega",
              datacenter: "Chaos",
              password: "0042",
              published_at: "2026-12-10T17:55:00Z",
            },
            completion: {
              completed_at: "2026-12-10T19:00:00Z",
              progress_recorded_at: extended ? "2026-12-10T19:01:00Z" : undefined,
              progress_entry_mode: extended ? "manual" : undefined,
              progress_link_url: extended ? "/runs/84/results" : undefined,
              furthest_progress_label: "Final phase",
              progress_notes: boundary
                ? "Reached enrage. ".repeat(100).trim()
                : extended
                  ? "Reached enrage."
                  : undefined,
              milestones: [
                { milestone_label: "First boss", kills: 1, best_progress_percent: 100 },
              ],
            },
          },
        };
  const category = type.startsWith("runs.")
    ? "runs_and_reminders"
    : (type.split(".")[0] ?? "system");
  const data: NotificationDeliveryData = {
    category,
    type,
    discord_user: { id: "234567890123456789" },
    notification_delivery_id: 123,
    notification_event_id: 456,
    notification: { type, category, params: {}, ...richer },
  };
  const original = new NotificationMessageService({
    fullpartyWebBaseUrl: baseUrl,
  }).createDmMessage(data);
  return { variables: notificationVariables(data, baseUrl, original), original };
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as unknown[]).slice(0, 12).map(record) : [];
}

export function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    const english = record(value).en;
    if (typeof english === "string" && english.trim()) return english.trim();
  }
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function templateUrl(value: unknown, baseUrl: string): string | undefined {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value, baseUrl);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    return undefined;
  }
}
