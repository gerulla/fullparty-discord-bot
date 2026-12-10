import type { MessageTemplate, TemplateLeaf } from "@fullparty/admin/contracts";
import { getNotificationCopy } from "../../notifications/notificationCopyCatalog.js";
import { notificationPresentationFacts as facts } from "../../notifications/v2NotificationMessage.js";
import { loginLayout } from "./account.js";
import {
  card,
  components,
  divider,
  image,
  line,
  link,
  links,
  section,
  text,
  variable,
} from "./layout.js";

type ApplicationStyle = NonNullable<ReturnType<typeof facts.applicationStyle>>;
type AssignmentCopy = { title: string; description: string; action: string };
const assignmentCopy: Record<string, AssignmentCopy> = {
  "assignments.assigned": {
    title: ":fpupdate: Roster assignment updated",
    description: "You were assigned on the roster for **{{ display.run }}**.",
    action: "View Assignment",
  },
  "assignments.roster_published_assigned": {
    title: ":fpupdate: Roster published",
    description: "Your roster assignment for **{{ display.run }}** has been published.",
    action: "View Roster",
  },
  "assignments.roster_published_bench": {
    title: ":fpupdate: Roster published",
    description: "Your bench assignment for **{{ display.run }}** has been published.",
    action: "View Roster",
  },
  "assignments.designation_assigned": {
    title: "{{ display.designation }} assigned",
    description:
      "You were assigned as {{ display.designation }} on the roster for **{{ display.run }}**.",
    action: "View run",
  },
  "assignments.designation_removed": {
    title: "{{ display.designation }} removed",
    description:
      "You are no longer assigned as {{ display.designation }} for **{{ display.run }}**.",
    action: "View run",
  },
  "assignments.marked_missing": {
    title: "Marked missing",
    description: "You were marked as missing for **{{ display.run }}**.",
    action: "View Assignment",
  },
  "assignments.missing_restored": {
    title: "Missing status cleared",
    description: "You are no longer marked as missing for **{{ display.run }}**.",
    action: "View Assignment",
  },
  "assignments.on_bench": {
    title: "Moved to bench",
    description: "You were moved to the bench for **{{ display.run }}**.",
    action: "View Assignment",
  },
  "assignments.returned_to_queue": {
    title: "Returned to queue",
    description: "You were returned to the queue for **{{ display.run }}**.",
    action: "View Queue",
  },
};

export function notificationLayout(type: string): MessageTemplate {
  if (type === "user.discord_login") return loginLayout();
  const application = facts.applicationStyle(type);
  if (application) return applications(type, application);
  const assignment = Object.hasOwn(assignmentCopy, type)
    ? assignmentCopy[type]
    : undefined;
  if (assignment) return assignments(type, assignment);
  switch (type) {
    case "runs.cancelled":
      return components([
        card(9917105, header(true)),
        card(14171198, [
          text(
            "### Run Cancelled\nThe Host has cancelled this run, reach out to their discord if you have any questions.",
          ),
        ]),
        hostNote(),
        runButtons(),
      ]);
    case "runs.completed":
      return components([card(9917105, header(false)), completion(), runButtons()]);
    case "runs.party_finder_published":
      return components([card(9917105, header(true)), partyFinder(), runButtons()]);
    case "runs.starting_soon":
    case "runs.starting_now":
      return reminder(type === "runs.starting_soon");
    default:
      return legacyEmbed();
  }
}

function header(clock: boolean, application = false): TemplateLeaf[] {
  return [
    image("display.banner"),
    section("## {{ display.run }}", "display.group_icon", [
      line("-# Hosted By: {{ display.group }}", "display.group"),
      line(
        `${clock ? ":fpclock: " : ""}**Scheduled Start:** {{ display.start }}`,
        "display.start",
        application,
      ),
    ]),
  ];
}

function hostNote() {
  return card(
    9917105,
    [text("## Note from the Host\n{{ display.note }}")],
    "display.note",
  );
}

function runButtons(join = false): TemplateLeaf {
  return links(
    link("View Run", "display.run_link"),
    ...(join ? [link("Join Run Discord", "display.join_link")] : []),
    link("Discord Server", "display.discord_link"),
  );
}

function applications(type: string, style: ApplicationStyle): MessageTemplate {
  const body: TemplateLeaf[] = [text(`## ${style.title}`)];
  if (style.reviewer) body.push(text(getNotificationCopy(type).description));
  body.push(...header(false, true));
  if (style.reviewer) {
    body.push(
      divider(true, "display.has_applicant"),
      section(
        "## Character",
        "display.character_avatar",
        [
          line("**{{ display.character }}**", "display.character"),
          line("-# {{ display.applicant }}", "display.applicant"),
        ],
        "display.has_applicant",
      ),
    );
    if (type === "applications.new_for_review")
      body.push(
        text(
          "**Applications waiting:** {{ display.pending }}",
          undefined,
          "display.pending",
        ),
      );
  }
  return components([
    card(style.color, body),
    hostNote(),
    links(
      ...(style.reviewer && type !== "applications.updated"
        ? []
        : [link("View Application", "display.application_link")]),
      link("View Run", "display.run_link"),
      style.reviewer
        ? link("View User Profile", "display.applicant_profile")
        : link("Discord Server", "display.discord_link"),
    ),
  ]);
}

function assignments(type: string, copy: AssignmentCopy): MessageTemplate {
  const detailed =
    type === "assignments.assigned" || type.startsWith("assignments.roster_published_");
  const start = line(
    ":fpclock: **Scheduled Start:** {{ display.start }}",
    "display.start",
  );
  const body: TemplateLeaf[] = [
    section(`## ${copy.title}\n${copy.description}`, "display.group_icon", [
      line("-# Hosted By: {{ display.group }}", "display.group"),
    ]),
  ];
  if (detailed) {
    body.push(
      divider(true, "display.show_schedule"),
      text("", [
        start,
        line(":fppin: **Position**: {{ display.position }}", "display.position"),
        line("-# Filling in for {{ display.filled_group }}", "display.filled_group"),
      ]),
      divider(true, "display.has_roster"),
      section(
        "### Character\n{{ display.character }}",
        "display.character_avatar",
        undefined,
        "display.character",
      ),
      divider(false, "display.gap_before_rows", false),
      {
        type: "list",
        field: "display.roster_rows",
        line: "### {{ entry.label }}\n{{ entry.value }}",
        limit: 6,
        sections: { thumbnail: variable("entry.icon"), between: "space" },
      },
    );
  } else body.push(text("", [start]));
  return components([
    card(detailed ? (type.endsWith("_bench") ? 14453347 : 6539064) : 15378965, body),
    links(
      link(copy.action, "display.assignment_link"),
      link("Discord Server", "display.discord_link"),
    ),
  ]);
}

function reminder(soon: boolean): MessageTemplate {
  const body: TemplateLeaf[] = [
    text(
      soon
        ? "### Run Starting soon\nThe Run is starting {{ display.relative_start }}, make sure to prepare and join the group on time."
        : "### Run Starting now\nYour run is starting. Get ready to join your group.",
    ),
    divider(true, "display.join"),
    text("### Joining Instructions\n{{ display.join }}", undefined, "display.join"),
  ];
  if (soon)
    body.push(
      divider(false, "display.leads"),
      text(
        "### You can reach out to your Party Leads for any questions ahead of the run\n{{ display.leads }}",
        undefined,
        "display.leads",
      ),
      divider(false, "display.host"),
      text(
        "### {{ display.host_intro }} can reach out to the host directly\n{{ display.host }}",
        undefined,
        "display.host",
      ),
    );
  return components([
    card(9917105, header(true)),
    card(16096779, body),
    runButtons(true),
  ]);
}

function completion() {
  return card(5431915, [
    text("## Run Complete{{ display.completed_suffix }}", [
      line("- ** :fppercent: Progress:**\n> {{ display.progress }}", "display.progress"),
      line(
        "- ** :fpflag: Milestones:**\n{{ display.milestone_lines }}",
        "display.milestone_lines",
      ),
      line("- **Entry mode:** {{ display.entry_mode }}", "display.entry_mode"),
      line("- **Progress recorded:** {{ display.recorded_at }}", "display.recorded_at"),
      line("- **Notes:** {{ display.completion_notes }}", "display.completion_notes"),
      line("- **Progress link:** {{ display.progress_url }}", "display.progress_url"),
    ]),
  ]);
}

function partyFinder() {
  return card(2987775, [
    text("### Party Finder posted", [
      line("- **World**: {{ display.finder_location }}", "display.finder_location"),
      line("- **Character**: {{ display.finder_character }}", "display.finder_character"),
      line("- **Password**: `{{ display.finder_code }}`", "display.finder_code"),
      line("- **Posted at**: {{ display.finder_posted_at }}", "display.finder_posted_at"),
      line("- **Status**: {{ display.finder_status }}", "display.finder_status"),
    ]),
  ]);
}

function legacyEmbed(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    content: "",
    embed: {
      title: variable("display.title"),
      description: variable("display.summary"),
      footer: variable("display.footer"),
      colorFrom: "display.color",
      image: "",
      thumbnail: variable("display.thumbnail"),
      url: variable("display.action"),
      fields: [],
      repeatedFields: {
        field: "display.details",
        label: variable("entry.label"),
        value: variable("entry.value"),
        inlineFrom: "inline",
      },
    },
    links: [{ ...link(variable("display.action_label"), "display.action"), emoji: "🔗" }],
  };
}
