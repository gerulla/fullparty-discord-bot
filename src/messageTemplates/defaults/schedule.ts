import type { MessageTemplate, TemplateField } from "@fullparty/admin/contracts";
import type { GuildSchedulePresentation } from "../../fullparty/discordGuildRunPosts.js";
import type { TemplateVariables } from "../renderer.js";
import { presentationField as field } from "./field.js";
import { card, components, line, link, links, section, text } from "./layout.js";

export const scheduleDisplayFields = [
  field(
    "schedule_intro",
    "Schedule introduction or empty state",
    "formatted",
    "The introduction or no-upcoming-runs status.",
  ),
  field(
    "schedule_overflow",
    "Omitted runs summary",
    "formatted",
    "The count of additional runs which do not fit.",
  ),
  field(
    "schedule_footer",
    "Full schedule footer",
    "formatted",
    "The public schedule link with link previews suppressed.",
  ),
  {
    ...field(
      "visible_runs",
      "Runs that fit the post",
      "list",
      "Public run cards or text rows within the schedule's delivery budget.",
    ),
    items: [
      { key: "title", label: "Run heading", kind: "formatted" },
      { key: "start", label: "Full Discord start time", kind: "formatted" },
      { key: "participants", label: "Participant counts", kind: "formatted" },
      { key: "applications", label: "Application counts", kind: "formatted" },
      { key: "host", label: "Host", kind: "formatted" },
      {
        key: "application_line",
        label: "Host and application link (compact)",
        kind: "formatted",
      },
      { key: "avatar", label: "Host thumbnail URL", kind: "url" },
      { key: "run_url", label: "Run button URL", kind: "url" },
      { key: "apply_url", label: "Apply button URL", kind: "url" },
    ],
  } satisfies TemplateField,
];

export const scheduleWarningFields = [
  field(
    "schedule_help",
    "Refresh failure guidance",
    "formatted",
    "Advice for the configured channel or a pointer to the bot logs.",
  ),
];

export function compactScheduleLayout(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    content: "{{ display.schedule_intro }}",
    fitContent: true,
    repeatedContent: {
      field: "display.visible_runs",
      text: "**{{ entry.title }}**\n{{ entry.participants }} - {{ entry.applications }} - {{ entry.start }}\n{{ entry.application_line }}",
      limit: 25,
    },
    closingLines: [
      line("{{ display.schedule_overflow }}", "display.schedule_overflow", true),
      line("{{ display.schedule_footer }}", "display.schedule_footer", true),
    ],
    links: [],
  };
}

export function expandedScheduleLayout(): MessageTemplate {
  const details = section(
    ":fpclock: **Scheduled Start:** {{ entry.start }}\n:fpnametag: {{ entry.participants }} - {{ entry.applications }}\n:fpatsymbol: Hosted By {{ entry.host }}",
    "entry.avatar",
  );
  return components(
    [
      {
        ...card(9917105, [
          text("## {{ entry.title }}"),
          { ...details, alt: "Host profile picture" },
          links(link("View Run", "entry.run_url"), link("Apply Now", "entry.apply_url")),
        ]),
        repeat: { field: "display.visible_runs", limit: 25 },
      },
      text("", [
        line("{{ display.schedule_intro }}"),
        line("{{ display.schedule_overflow }}"),
        line("{{ display.schedule_footer }}", undefined, true),
      ]),
    ],
    false,
  );
}

export function scheduleWarningLayout(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    content:
      "Automatic schedule refresh failed for <#{{ schedule.channel_id }}>. {{ display.schedule_help }} The bot will retry in one hour.",
    links: [],
  };
}

export function scheduleDisplayValues(
  display: GuildSchedulePresentation["display"],
): TemplateVariables {
  return {
    "display.schedule_intro": display.intro,
    "display.schedule_overflow": display.overflow,
    "display.schedule_footer": display.footer,
    "display.visible_runs": display.rows,
  };
}

export function scheduleWarningValues(
  guildId: string,
  channelId: string,
  expected: boolean,
): TemplateVariables {
  return {
    "guild.id": guildId,
    "schedule.channel_id": channelId,
    "schedule.expected_error": expected,
    "display.schedule_help": expected
      ? "Check channel access and the FullParty server link in /setup."
      : "The failure has been recorded in the bot logs.",
  };
}
