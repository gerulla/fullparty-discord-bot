import { MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";
import { NotificationMessageService } from "../src/notifications/notificationMessageService.js";
import { notificationDeliveryDataSchema } from "../src/notifications/types.js";
import { dmDeliveryJobSchema } from "../src/dm/deliveryTypes.js";
import { messageComponents, messageText } from "./helpers/messages.js";

const service = new NotificationMessageService({
  fullpartyWebBaseUrl: "https://fullparty.gg",
});
const approved = [
  ["applications.cancelled", 10991030],
  ["applications.declined", 16731983],
  ["applications.submitted", 8453888],
  ["applications.updated", 2325220],
  ["applications.withdrawn", 10991030],
  ["applications.new_for_review", 33023],
  ["applications.withdrawn_for_review", 10991030],
  ["assignments.assigned", 6539064],
  ["assignments.designation_assigned", 15378965],
  ["assignments.designation_removed", 15378965],
  ["assignments.marked_missing", 15378965],
  ["assignments.missing_restored", 15378965],
  ["assignments.on_bench", 15378965],
  ["assignments.returned_to_queue", 15378965],
  ["assignments.roster_published_assigned", 6539064],
  ["assignments.roster_published_bench", 14453347],
  ["runs.cancelled", 9917105],
  ["runs.completed", 9917105],
  ["runs.party_finder_published", 9917105],
  ["runs.starting_now", 9917105],
  ["runs.starting_soon", 9917105],
] as const;

function payload(): Record<string, unknown> {
  return {
    run_title: "Our weekly raid",
    activity_title: "Original activity",
    group_name: "Our group",
    group_icon_url: "/images/group.webp",
    banner_image_url: "/images/banner.webp",
    starts_at: "2026-11-12T19:00:00Z",
    run_url: "/en/runs/456",
    application_url: "/applications/789",
    discord_url: "https://discord.gg/our-group",
    character_name: "Ari Vale",
    character_world: "Alpha",
    character_avatar_url: "/images/character.webp",
    applicant_name: "Applicant Ari",
    applicant_profile_url: "/users/ari",
    review_reason: "Our roster is full.",
    designation_label: "Run Leader",
    slot_label: "Party B",
    slot_group: "Party",
    roster: {
      selected_position: { label: { en: "Healer 1" } },
      fields: [
        {
          key: "character_class",
          label: { en: "Class" },
          display_value: "White Mage",
          meta: { icon_url: "/icons/whm.webp" },
        },
        {
          key: "phantom_job",
          label: "Phantom job",
          display_value: "Phantom Bard",
          icon_url: "/icons/bard.webp",
        },
      ],
    },
    completion: {
      completed_at: "2026-11-12T21:00:00Z",
      furthest_progress_label: "Final phase",
      furthest_progress_percent: 72,
      progress_entry_mode: "manual",
      progress_notes: "Reached enrage",
      progress_link_url: "/reports/42",
      milestones: [
        { milestone_label: { en: "First boss" }, best_progress_percent: 100, kills: 2 },
        { milestone_label: "Second boss", best_progress_percent: 0, kills: 0 },
      ],
    },
    party_finder: {
      character_name: "PF Host",
      character_world: "Beta",
      world: "Alpha",
      datacenter: "Light",
      region: "EU",
      password: "0042",
    },
  };
}

function delivery(
  type: string,
  data: unknown = payload(),
  params: Record<string, unknown> = {},
) {
  return notificationDeliveryDataSchema.parse({
    category: type.split(".")[0],
    type,
    discord_user: { id: "123456789012345678" },
    notification_delivery_id: 123,
    notification_event_id: 456,
    user: { id: 42, name: "Recipient Reviewer" },
    notification: {
      type,
      category: type.split(".")[0],
      params,
      payload: data,
      action_url: "/en/runs/456",
    },
  });
}

describe("approved notification V2 designs", () => {
  it.each(approved)("renders and persists %s with its saved accent", (type, color) => {
    const message = service.createDmMessage(delivery(type));
    expect(message.flags).toBe(MessageFlags.IsComponentsV2);
    expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
    expect(message.embeds).toBeUndefined();
    expect(message.content).toBeUndefined();
    expect(messageComponents(message)[0]?.accent_color).toBe(color);
    expect(messageText(message)).toContain("Our weekly raid");
    expect(messageText(message)).toContain("Hosted By: Our group");
    expect(messageText(message)).toContain("<t:1794510000:F>");
    expect(JSON.stringify(message)).not.toMatch(
      /Cloud [Oo]f Darkness|Giki|Forked Tower Enjoyers|design_jhjm4jv6/,
    );
    expect(
      messageComponents(message)
        .filter((c) => c.type === 2)
        .every((c) => c.style === 5 && c.custom_id === undefined),
    ).toBe(true);
    expect(messageComponents(message).length).toBeLessThanOrEqual(40);
    expect(messageText(message).replaceAll("\n", "").length).toBeLessThanOrEqual(4000);
    expect(
      dmDeliveryJobSchema.parse({ discordUserId: "123", message, metadata: {} }).message,
    ).toEqual(message);
  });

  it.each(approved)(
    "handles older sparse %s payloads without fictional data or invalid sections",
    (type) => {
      const message = service.createDmMessage(delivery(type, null));
      expect(message.flags).toBe(32768);
      expect(messageText(message)).not.toMatch(
        /undefined|null|Giki|Cloud Of Darkness|1 Hour/,
      );
      expect(messageComponents(message).some((c) => c.type === 9 || c.type === 12)).toBe(
        false,
      );
      expect(
        dmDeliveryJobSchema.safeParse({ discordUserId: "123", message, metadata: {} })
          .success,
      ).toBe(true);
    },
  );

  it("keeps legacy rendering for every account/system type without a template", () => {
    for (const type of [
      "characters.added",
      "characters.primary_changed",
      "characters.unclaimed",
      "user.social_account.linked",
      "user.social_account.unlinked",
      "system.announcement",
      "system.maintenance.upcoming",
      "custom.changed",
    ]) {
      const message = service.createDmMessage(delivery(type));
      expect(message.flags).toBeUndefined();
      expect(message.embeds).toHaveLength(1);
      expect(messageComponents(message).every((c) => [1, 2].includes(c.type))).toBe(true);
    }
  });

  it("uses distinct application, run and Discord destinations and shows the host note", () => {
    const message = service.createDmMessage(delivery("applications.declined"));
    expect(messageText(message)).toContain("Note from the Host\nOur roster is full.");
    expect(messageComponents(message).filter((c) => c.type === 2)).toEqual([
      {
        type: 2,
        style: 5,
        label: "View Application",
        url: "https://fullparty.gg/applications/789",
      },
      { type: 2, style: 5, label: "View Run", url: "https://fullparty.gg/en/runs/456" },
      { type: 2, style: 5, label: "Discord Server", url: "https://discord.gg/our-group" },
    ]);
    const data = delivery("applications.submitted", {});
    data.notification.action_url = "/account/applications";
    expect(
      messageComponents(service.createDmMessage(data)).filter((c) => c.type === 2),
    ).toEqual([
      {
        type: 2,
        style: 5,
        label: "View Application",
        url: "https://fullparty.gg/account/applications",
      },
    ]);
  });

  it.each([
    "applications.new_for_review",
    "applications.updated",
    "applications.withdrawn_for_review",
  ])(
    "uses the applicant's identity and explicit images for %s, never the recipient",
    (type) => {
      const message = service.createDmMessage(delivery(type, payload(), { count: 3 }));
      expect(messageText(message)).toContain("Ari Vale [Alpha]");
      expect(messageText(message)).toContain("Applicant Ari");
      if (type === "applications.new_for_review") {
        expect(messageText(message)).toContain("Applications waiting:** 3");
      } else {
        expect(messageText(message)).not.toContain("Applications waiting:");
      }
      expect(messageText(message)).not.toContain("Your application");
      expect(messageText(message)).not.toContain("Recipient Reviewer");
      expect(
        messageComponents(message)
          .filter((c) => c.type === 11)
          .map((c) => c.media?.url),
      ).toEqual([
        "https://fullparty.gg/images/group.webp",
        "https://fullparty.gg/images/character.webp",
      ]);
      const missingApplicant = payload();
      delete missingApplicant.applicant_name;
      delete missingApplicant.applicant_profile_url;
      const fallback = service.createDmMessage(delivery(type, missingApplicant));
      expect(messageText(fallback)).not.toContain("Recipient Reviewer");
      expect(
        messageComponents(fallback).some((c) => c.label === "View User Profile"),
      ).toBe(false);
    },
  );

  it.each([
    [
      "applications.updated",
      "Application updated",
      "An applicant updated their application for this run.",
    ],
    [
      "applications.withdrawn_for_review",
      "Application withdrawn",
      "An applicant withdrew their application from this run.",
    ],
  ])(
    "renders %s as a detailed host notification instead of an applicant confirmation or fallback",
    (type, title, summary) => {
      const message = service.createDmMessage(delivery(type));
      expect(messageText(message)).toContain(`## ${title}`);
      expect(messageText(message)).toContain(summary);
      expect(messageText(message)).toContain("Our weekly raid");
      expect(messageText(message)).toContain("Scheduled Start:** <t:1794510000:F>");
      expect(messageText(message)).toContain("Ari Vale [Alpha]");
      expect(messageText(message)).not.toContain("Your application");
      expect(messageText(message)).not.toContain("You have a new FullParty notification");
      const links = messageComponents(message).filter(
        (component) => component.type === 2,
      );
      expect(links).toEqual([
        ...(type === "applications.updated"
          ? [
              {
                type: 2,
                style: 5,
                label: "View Application",
                url: "https://fullparty.gg/applications/789",
              },
            ]
          : []),
        { type: 2, style: 5, label: "View Run", url: "https://fullparty.gg/en/runs/456" },
        {
          type: 2,
          style: 5,
          label: "View User Profile",
          url: "https://fullparty.gg/users/ari",
        },
      ]);
    },
  );

  it.each(["applications.updated", "applications.withdrawn_for_review"])(
    "keeps sparse %s truthful and uses supplied params without identifying the recipient as the applicant",
    (type) => {
      const data = delivery(type, null, {
        activity: "Custom run",
        group: "Hosting group",
        character: "Applicant Character",
      });
      const message = service.createDmMessage(data);
      expect(messageText(message)).toContain("Custom run");
      expect(messageText(message)).toContain("Applicant Character");
      expect(messageText(message)).not.toMatch(
        /Your application|Recipient Reviewer|undefined|null/,
      );
      expect(
        messageComponents(message).filter((component) => component.type === 2),
      ).toEqual([
        { type: 2, style: 5, label: "View Run", url: "https://fullparty.gg/en/runs/456" },
      ]);
      delete data.notification.params.character;
      expect(messageText(service.createDmMessage(data))).not.toContain("## Character");
    },
  );

  it.each([
    ["applications.updated", "pending", "Application updated"],
    ["applications.withdrawn_for_review", "withdrawn", "Application withdrawn"],
  ])(
    "renders the supplied %s host payload with its run, applicant and nullable URLs",
    (type, status, title) => {
      const applicationUrl =
        "https://fullparty.example/groups/forked-tower-enjoyers/dashboard/activities/420";
      const runUrl =
        "https://fullparty.example/groups/forked-tower-enjoyers/activities/420";
      const groupIcon =
        "https://fullparty.example/images/transform?path=groups%2Flogo.webp&width=256&height=256&fit=contain";
      const banner =
        "https://fullparty.example/images/transform?path=activity-types%2Ftower.webp&width=1200&height=400&fit=crop&position=center&upscale=1";
      const characterAvatar = "https://images.example/characters/ari.jpg";
      const startsAt = "2026-12-04T20:00:00+00:00";
      const data = notificationDeliveryDataSchema.parse({
        notification_delivery_id: type === "applications.updated" ? 810 : 811,
        notification_event_id: type === "applications.updated" ? 710 : 711,
        type,
        category: "applications",
        user: { id: 42, name: "Example Host" },
        discord_user: { id: "234567890123456789" },
        notification: {
          type,
          category: "applications",
          params: {
            activity: "Magitaur practice",
            group: "Forked Tower Enjoyers",
            character: "Ari Vale",
            reason: null,
          },
          action_url: applicationUrl,
          payload: {
            run_title: "Magitaur practice",
            group_name: "Forked Tower Enjoyers",
            group_icon_url: groupIcon,
            banner_image_url: banner,
            run_url: runUrl,
            discord_url: null,
            starts_at: startsAt,
            character_world: "Twintania",
            character_avatar_url: characterAvatar,
            application_id: 912,
            activity_id: 420,
            group_id: 17,
            group_slug: "forked-tower-enjoyers",
            activity_title: "Magitaur practice",
            character_name: "Ari Vale",
            character_image_url: characterAvatar,
            status,
            review_reason: null,
            group_profile_image_url: groupIcon,
            activity_banner_image_url: banner,
            application_url: applicationUrl,
            applicant_name: "Example Applicant",
            applicant_profile_url: null,
          },
        },
      });
      const message = service.createDmMessage(data);
      const rendered = messageText(message);
      expect(rendered).toContain(`## ${title}`);
      expect(rendered).toContain("## Magitaur practice");
      expect(rendered).toContain("Hosted By: Forked Tower Enjoyers");
      expect(rendered).toContain(
        `**Scheduled Start:** <t:${String(Date.parse(startsAt) / 1000)}:F>`,
      );
      expect(rendered).toContain("**Ari Vale [Twintania]**");
      expect(rendered).toContain("Example Applicant");
      expect(rendered).not.toMatch(
        /Your application|Example Host|Note from the Host|undefined|null/,
      );
      expect(
        messageComponents(message).filter((component) => component.type === 2),
      ).toEqual([
        ...(type === "applications.updated"
          ? [
              {
                type: 2,
                style: 5,
                label: "View Application",
                url: `${applicationUrl}?application=912`,
              },
            ]
          : []),
        { type: 2, style: 5, label: "View Run", url: runUrl },
      ]);
      expect(
        messageComponents(message)
          .filter((component) => component.type === 11)
          .map((component) => component.media?.url),
      ).toEqual([groupIcon, characterAvatar]);
      expect(JSON.stringify(message)).toContain(banner);
      expect(message.flags).toBe(MessageFlags.IsComponentsV2);
      expect(
        dmDeliveryJobSchema.parse({
          discordUserId: data.discord_user.id,
          message,
          metadata: {},
        }).message,
      ).toEqual(message);
    },
  );

  it.each([
    [
      "/groups/example/dashboard/activities/420",
      "https://fullparty.gg/groups/example/dashboard/activities/420?application=912",
    ],
    [
      "/groups/example/dashboard/activities/420?tab=applications#roster",
      "https://fullparty.gg/groups/example/dashboard/activities/420?tab=applications&application=912#roster",
    ],
    [
      "https://fullparty.example/groups/example/dashboard/activities/420?application=123&tab=applications&application=456#roster",
      "https://fullparty.example/groups/example/dashboard/activities/420?application=912&tab=applications#roster",
    ],
  ])(
    "adds the application ID to the host's application link without changing other URL parts: %s",
    (url, expected) => {
      for (const source of ["application_url", "action_url"]) {
        const data = delivery("applications.updated", {
          application_id: 912,
          ...(source === "application_url" ? { application_url: url } : {}),
          run_url: url,
        });
        if (source === "action_url") data.notification.action_url = url;
        const links = messageComponents(service.createDmMessage(data)).filter(
          (component) => component.type === 2,
        );
        expect(links).toEqual([
          { type: 2, style: 5, label: "View Application", url: expected },
          {
            type: 2,
            style: 5,
            label: "View Run",
            url: new URL(url, "https://fullparty.gg").href,
          },
        ]);
      }
    },
  );

  it.each([undefined, null, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "not-an-id"])(
    "does not invent an application query for an unusable ID: %j",
    (applicationId) => {
      const data = delivery("applications.updated", { application_id: applicationId });
      data.notification.action_url = "/applications?tab=pending#list";
      expect(
        messageComponents(service.createDmMessage(data)).find(
          (component) => component.label === "View Application",
        )?.url,
      ).toBe("https://fullparty.gg/applications?tab=pending#list");
    },
  );

  it("does not add the host deep link to applicant confirmations", () => {
    const data = delivery("applications.submitted", {
      application_id: 912,
      application_url: "/account/applications",
    });
    expect(
      messageComponents(service.createDmMessage(data)).find(
        (component) => component.label === "View Application",
      )?.url,
    ).toBe("https://fullparty.gg/account/applications");
  });

  it("does not label an application-only link as a run destination for host updates", () => {
    const data = delivery("applications.updated", null);
    data.notification.action_url = "/applications/789";
    const message = service.createDmMessage(data);
    expect(
      messageComponents(message).filter((component) => component.type === 2),
    ).toEqual([
      {
        type: 2,
        style: 5,
        label: "View Application",
        url: "https://fullparty.gg/applications/789",
      },
    ]);
  });

  it.each([
    "applications.submitted",
    "applications.cancelled",
    "applications.declined",
    "applications.withdrawn",
  ])("keeps %s as an applicant confirmation", (type) => {
    const message = service.createDmMessage(delivery(type));
    expect(messageText(message)).toContain("Your application to this run");
    expect(messageText(message)).not.toContain("Applicant Ari");
    expect(
      messageComponents(message).some(
        (component) => component.label === "Discord Server",
      ),
    ).toBe(true);
  });

  it("keeps roster position/party separate from character and dynamic field images", () => {
    const message = service.createDmMessage(
      delivery("assignments.roster_published_assigned"),
    );
    expect(messageText(message)).toContain("Position**: Healer 1 - Party B");
    expect(messageText(message)).toContain("### Class\nWhite Mage");
    expect(messageText(message)).toContain("### Phantom job\nPhantom Bard");
    expect(
      messageComponents(message)
        .filter((c) => c.type === 11)
        .map((c) => c.media?.url),
    ).toEqual([
      "https://fullparty.gg/images/group.webp",
      "https://fullparty.gg/images/character.webp",
      "https://fullparty.gg/icons/whm.webp",
      "https://fullparty.gg/icons/bard.webp",
    ]);
    const bench = service.createDmMessage(delivery("assignments.roster_published_bench"));
    expect(messageText(bench)).toContain("Position**: Bench");
    expect(messageText(bench)).not.toContain("Party B");
    expect(messageComponents(bench).some((c) => c.label === "View Roster")).toBe(true);
  });

  it.each(["assignments.assigned", "assignments.roster_published_assigned"])(
    "shows the filled party separately from the slot in %s",
    (type) => {
      const data = delivery(
        type,
        {
          character_name: "Ari Vale",
          slot_label: "Fill in 1 (Party B)",
          slot_group: "Fill-ins",
          roster: {
            group_key: "fill-ins",
            group_label: "Fill-ins",
            slot_label: "Fill in 1 (Party B)",
            is_fill_in: true,
            filled_group_key: "party-b",
            filled_group_label: "Party B",
          },
        },
        { slot: "Fill in 1 (Party B)", slot_group: "Fill-ins" },
      );
      const rendered = messageText(service.createDmMessage(data));
      expect(rendered).toContain("Position**: Fill in 1 (Party B)");
      expect(rendered).toContain("-# Filling in for Party B");
      expect(rendered).not.toContain("Filling in for Fill-ins");

      data.notification.type = "assignments.roster_published_bench";
      data.type = "assignments.roster_published_bench";
      const bench = messageText(service.createDmMessage(data));
      expect(bench).toContain("Position**: Bench");
      expect(bench).not.toContain("Filling in for");
    },
  );

  it.each([
    { is_fill_in: false, filled_group_label: "Party B" },
    { is_fill_in: true },
    { is_fill_in: true, filled_group_label: null },
    { is_fill_in: true, filled_group_label: "  " },
  ])("omits the filled-party line without a current fill-in target: %j", (roster) => {
    const message = service.createDmMessage(
      delivery("assignments.assigned", { slot_label: "Fill in 1", roster }),
    );
    expect(messageText(message)).toContain("Position**: Fill in 1");
    expect(messageText(message)).not.toContain("Filling in for");
  });

  it("escapes filled-party display labels", () => {
    const message = service.createDmMessage(
      delivery("assignments.assigned", {
        roster: { is_fill_in: true, filled_group_label: "Party **B**" },
      }),
    );
    expect(messageText(message)).toContain("Filling in for Party \\*\\*B\\*\\*");
  });

  it.each([
    ["assignments.designation_assigned", "Run Leader assigned"],
    ["assignments.designation_removed", "Run Leader removed"],
    ["assignments.marked_missing", "Marked missing"],
    ["assignments.missing_restored", "Missing status cleared"],
    ["assignments.on_bench", "Moved to bench"],
    ["assignments.returned_to_queue", "Returned to queue"],
  ])("uses the compact status layout for %s", (type, title) => {
    const message = service.createDmMessage(delivery(type));
    expect(messageText(message)).toContain("## " + title);
    expect(messageText(message)).not.toContain("### Character");
    expect(messageComponents(message).filter((c) => c.type === 11)).toHaveLength(1);
  });

  it.each([
    ["trapper", "Trapper"],
    ["darter", "Darter"],
    ["duelist", "Duelist"],
    ["raid_leader", "Raid Leader"],
    ["future_designation", "Future Designation"],
  ])("uses the designation key as a display fallback for %s", (key, label) => {
    const message = service.createDmMessage(
      delivery("assignments.designation_assigned", {
        designation_key: key,
        designation_assigned: true,
      }),
    );
    expect(messageText(message)).toContain(`## ${label} assigned`);
    expect(messageComponents(message).find((c) => c.label === "View run")?.url).toBe(
      "https://fullparty.gg/en/runs/456",
    );
  });

  it("uses the supplied designation label without interpreting it as a key or status", () => {
    const message = service.createDmMessage(
      delivery(
        "assignments.designation_removed",
        {
          designation_key: "trapper",
          designation_label: "Trappeur",
          designation_assigned: false,
        },
        { designation: "Raid Leader" },
      ),
    );
    expect(messageText(message)).toContain("## Trappeur removed");
    expect(messageText(message)).not.toContain("Raid Leader");
    expect(messageText(message)).not.toContain("Trapper");
  });

  it("omits the designation run button when action_url is absent", () => {
    const data = delivery("assignments.designation_assigned");
    delete data.notification.action_url;
    const message = service.createDmMessage(data);
    expect(messageComponents(message).some((c) => c.label === "View run")).toBe(false);
    expect(messageComponents(message).some((c) => c.label === "View Assignment")).toBe(
      false,
    );
  });

  it("shows data.cancellation_reason in the same host-note container as application declines", () => {
    const reason = "Not enough participants.";
    const data = notificationDeliveryDataSchema.parse({
      ...delivery(
        "runs.cancelled",
        { ...payload(), cancellation_reason: "Payload fallback" },
        { reason: "Parameter fallback" },
      ),
      cancellation_reason: reason,
    });
    const message = service.createDmMessage(data);
    const application = service.createDmMessage(
      delivery("applications.declined", payload(), { reason }),
    );
    const note = messageComponents(application).find(
      (component) =>
        component.type === 17 &&
        component.components?.some((child) =>
          child.content?.startsWith("## Note from the Host"),
        ),
    );
    expect(note).toBeDefined();
    const roots = (message.components ?? []) as unknown[];
    expect(roots[2]).toEqual(note);
    expect(messageText(message)).toContain(`Note from the Host\n${reason}`);
    expect(messageText(message)).not.toContain("fallback");
    expect(
      messageComponents(message)
        .filter((c) => c.type === 2)
        .map((c) => c.label),
    ).toEqual(["View Run", "Discord Server"]);
    expect(message.flags).toBe(MessageFlags.IsComponentsV2);
    expect(
      dmDeliveryJobSchema.parse({
        discordUserId: data.discord_user.id,
        message,
        metadata: {},
      }).message,
    ).toEqual(message);
  });

  it.each([{ cancellation_reason: "Payload reason" }, {}])(
    "uses the available cancellation reason fallback: %j",
    (details) => {
      const message = service.createDmMessage(
        delivery("runs.cancelled", details, { reason: "Parameter reason" }),
      );
      expect(messageText(message)).toContain(
        `Note from the Host\n${details.cancellation_reason ?? "Parameter reason"}`,
      );
    },
  );

  it.each([undefined, null, "", "  \n ", 123, {}])(
    "omits the cancellation note for unusable reason %j",
    (reason) => {
      const data = notificationDeliveryDataSchema.parse({
        ...delivery("runs.cancelled"),
        cancellation_reason: reason,
      });
      const message = service.createDmMessage(data);
      expect(messageText(message)).toContain("Run Cancelled");
      expect(messageText(message)).not.toContain("Note from the Host");
    },
  );

  it("escapes and bounds cancellation notes without enabling mentions", () => {
    const data = notificationDeliveryDataSchema.parse({
      ...delivery("runs.cancelled"),
      cancellation_reason: `  **Roster** incomplete.\n@everyone ${"*".repeat(6000)}  `,
    });
    const message = service.createDmMessage(data);
    expect(messageText(message)).toContain(
      "Note from the Host\n\\*\\*Roster\\*\\* incomplete.\n@everyone",
    );
    expect(messageText(message).length).toBeLessThanOrEqual(4000);
    expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
    expect(messageComponents(message).length).toBeLessThanOrEqual(40);
    data.notification.type = "runs.starting_now";
    data.type = "runs.starting_now";
    expect(messageText(service.createDmMessage(data))).not.toContain(
      "Note from the Host",
    );
  });

  it("uses real progress, zero values and completion time", () => {
    const message = service.createDmMessage(delivery("runs.completed"));
    expect(messageText(message)).toContain("Final phase (72%)");
    expect(messageText(message)).toContain("First boss: 100% best, 2 kills");
    expect(messageText(message)).toContain("Second boss: 0% best, 0 kills");
    expect(messageText(message)).toContain("Run Complete - <t:1794517200:F>");
    expect(messageText(message)).toContain("Reached enrage");
  });

  it("renders PF location, character world, password and relative reminder time", () => {
    const pf = service.createDmMessage(delivery("runs.party_finder_published"));
    expect(messageText(pf)).toContain("Alpha - Light - EU");
    expect(messageText(pf)).toContain("PF Host @ Beta");
    expect(messageText(pf)).toContain("`0042`");
    const reminder = service.createDmMessage(delivery("runs.starting_soon"));
    expect(messageText(reminder)).toContain("<t:1794510000:R>");
    expect(messageText(reminder)).not.toContain("1 Hour");
  });

  describe("starting-soon contacts", () => {
    const leadHeading =
      "### You can reach out to your Party Leads for any questions ahead of the run";
    const hostHeading = "### Or you can reach out to the host directly";
    const lead = {
      user_id: 42,
      discord_user_id: "234567890123456789",
      character_id: 105,
      character_name: "Alice Example",
      character_world: "Twintania",
    };
    const host = {
      user_id: 17,
      discord_user_id: "345678901234567890",
      character_id: 88,
      character_name: "Bob Example",
      character_world: "Ragnarok",
    };

    it("renders multiple linked party leads and the host in the saved reminder layout", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          ...payload(),
          party_leads: [
            lead,
            {
              ...lead,
              discord_user_id: "456789012345678901",
              character_name: "Charlie Example",
              character_world: "Alpha",
            },
          ],
          run_host: host,
        }),
      );
      const reminder = messageComponents(message).find(
        (component) =>
          component.type === 17 &&
          component.components?.some((child) => child.content?.includes(leadHeading)),
      );
      expect(reminder?.components?.slice(-4)).toEqual([
        { type: 14, spacing: 1, divider: true },
        {
          type: 10,
          content:
            `${leadHeading}\n<@234567890123456789> - Alice Example [Twintania]\n` +
            "<@456789012345678901> - Charlie Example [Alpha]",
        },
        { type: 14, spacing: 1, divider: true },
        {
          type: 10,
          content: `${hostHeading}\n<@345678901234567890> - Bob Example [Ragnarok]`,
        },
      ]);
      expect(messageText(message)).toContain("<t:1794510000:R>");
      expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
      expect(
        messageComponents(message).filter((component) => component.type === 2),
      ).toEqual([
        { type: 2, style: 5, label: "View Run", url: "https://fullparty.gg/en/runs/456" },
        {
          type: 2,
          style: 5,
          label: "Discord Server",
          url: "https://discord.gg/our-group",
        },
      ]);
      expect(
        dmDeliveryJobSchema.parse({ discordUserId: "123", message, metadata: {} })
          .message,
      ).toEqual(message);
    });

    it("accepts direct data fields and falls back for each missing payload field independently", () => {
      for (const contactPayload of [{}, { party_leads: [lead] }, { run_host: host }]) {
        const data = notificationDeliveryDataSchema.parse({
          ...delivery("runs.starting_soon", contactPayload),
          party_leads: [lead],
          run_host: host,
        });
        const message = service.createDmMessage(data);
        expect(messageText(message)).toContain(
          "<@234567890123456789> - Alice Example [Twintania]",
        );
        expect(messageText(message)).toContain(
          "<@345678901234567890> - Bob Example [Ragnarok]",
        );
        expect(
          messageComponents(message).some(
            (component) => component.label === "Discord Server",
          ),
        ).toBe(false);
      }
    });

    it("prefers explicitly supplied payload contacts over stale root values, including empty contacts", () => {
      const data = notificationDeliveryDataSchema.parse({
        ...delivery("runs.starting_soon", { party_leads: [lead], run_host: host }),
        party_leads: [{ ...lead, character_name: "Stale lead" }],
        run_host: { ...host, character_name: "Stale host" },
      });
      expect(messageText(service.createDmMessage(data))).not.toContain("Stale");
      data.notification.payload = { party_leads: [], run_host: null };
      const message = service.createDmMessage(data);
      expect(messageText(message)).not.toContain(leadHeading);
      expect(messageText(message)).not.toContain(hostHeading);
      expect(
        messageComponents(message).filter((component) => component.type === 14),
      ).toEqual(
        messageComponents(
          service.createDmMessage(delivery("runs.starting_soon", {})),
        ).filter((component) => component.type === 14),
      );
    });

    it.each([
      {},
      { party_leads: null, run_host: null },
      { party_leads: "Alice", run_host: [] },
      {
        party_leads: [null, 42, "Alice", {}, { character_world: "Alpha" }],
        run_host: {},
      },
    ])(
      "omits unusable contact sections without changing the older reminder: %j",
      (contacts) => {
        const message = service.createDmMessage(delivery("runs.starting_soon", contacts));
        expect(message).toEqual(
          service.createDmMessage(delivery("runs.starting_soon", {})),
        );
      },
    );

    it("keeps available character details when there is no linked Discord account and skips malformed entries", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          party_leads: [
            null,
            { ...lead, discord_user_id: null },
            { character_name: "Charlie Example" },
            { discord_user_id: "456789012345678901" },
          ],
          run_host: { ...host, discord_user_id: undefined, character_world: undefined },
        }),
      );
      expect(messageText(message)).toContain(
        `${leadHeading}\nAlice Example [Twintania]\nCharlie Example\n<@456789012345678901>`,
      );
      expect(messageText(message)).toContain(`${hostHeading}\nBob Example`);
      expect(messageText(message)).not.toMatch(/undefined|null|\[\]/);
    });

    it.each([
      "123",
      "@everyone",
      "<@234567890123456789>",
      "234567890123456789>\n@everyone",
      Number("234567890123456789"),
    ])("never treats an invalid Discord ID as mention markup: %j", (discordId) => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          party_leads: [{ ...lead, discord_user_id: discordId }],
          run_host: { ...host, discord_user_id: discordId },
        }),
      );
      expect(messageText(message)).toContain(`${leadHeading}\nAlice Example [Twintania]`);
      expect(messageText(message)).toContain(`${hostHeading}\nBob Example [Ragnarok]`);
      expect(messageText(message)).not.toContain("<@");
      expect(messageText(message)).not.toContain("@everyone");
    });

    it("deduplicates repeated party leads", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", { party_leads: [lead, lead] }),
      );
      expect(messageText(message).match(/<@234567890123456789>/g)).toHaveLength(1);
      expect(messageText(message)).not.toContain(hostHeading);
    });

    it("shows the host alone without an empty lead section or a dangling conjunction", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", { run_host: host }),
      );
      expect(messageText(message)).not.toContain(leadHeading);
      expect(messageText(message)).not.toContain(hostHeading);
      expect(messageText(message)).toContain(
        "### You can reach out to the host directly\n<@345678901234567890> - Bob Example [Ragnarok]",
      );
    });

    it("does not interpret character display text as user or everyone mentions", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          run_host: {
            ...host,
            character_name: "**Bob** <@456789012345678901>\n@everyone",
            character_world: "@here",
          },
        }),
      );
      const rendered = messageText(message);
      expect(rendered).toContain("<@345678901234567890> - \\*\\*Bob\\*\\*");
      expect(rendered).not.toContain("<@456789012345678901>");
      expect(rendered).not.toContain("@everyone");
      expect(rendered).not.toContain("@here");
      expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
    });

    it("escapes masked links, headings and lists in character-only contacts and strips embedded controls", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          party_leads: [
            {
              character_name: "[Alice](https://example.org)",
              character_world: "## World",
            },
            { character_name: "## Ali\u0000ce" },
            { character_name: "- Alice" },
            { character_name: "1. Alice" },
          ],
        }),
      );
      expect(
        messageComponents(message).find((component) =>
          component.content?.startsWith(leadHeading),
        )?.content,
      ).toBe(
        `${leadHeading}\n\\[Alice](https://example.org) [\\## World]\n` +
          "\\## Ali ce\n\\- Alice\n1\\. Alice",
      );
      expect(messageText(message)).not.toContain("\u0000");
    });

    it("preserves contact mentions even when the run and group titles expand when escaped", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          ...payload(),
          run_title: "\\".repeat(800),
          group_name: "\\".repeat(800),
          party_leads: [lead],
          run_host: host,
        }),
      );
      const rendered = messageText(message);
      expect(rendered).toContain("<@234567890123456789> - Alice Example [Twintania]");
      expect(rendered).toContain("<@345678901234567890> - Bob Example [Ragnarok]");
      expect(rendered.length).toBeLessThanOrEqual(3500);
    });

    it("escapes display text, removes line controls and keeps a large lead list within Discord limits", () => {
      const message = service.createDmMessage(
        delivery("runs.starting_soon", {
          ...payload(),
          party_leads: Array.from({ length: 100 }, (_, index) => ({
            ...lead,
            character_name: `**Lead ${String(index)}**\n${"x".repeat(3000)}\u0000`,
            character_world: "**World**\r\n",
          })),
          run_host: host,
        }),
      );
      const rendered = messageText(message);
      expect(rendered).toContain("\\*\\*Lead 0\\*\\*");
      expect(rendered).not.toContain("\u0000");
      expect(rendered).not.toContain("\r");
      expect(rendered).toContain(
        `${hostHeading}\n<@345678901234567890> - Bob Example [Ragnarok]`,
      );
      expect(rendered.length).toBeLessThanOrEqual(4000);
      expect(messageComponents(message).length).toBeLessThanOrEqual(40);
      expect(message.allowedMentions).toEqual({ parse: [], repliedUser: false });
      expect(
        dmDeliveryJobSchema.safeParse({ discordUserId: "123", message, metadata: {} })
          .success,
      ).toBe(true);
    });

    it.each(["runs.starting_now", "runs.cancelled", "assignments.assigned"])(
      "does not add reminder contact blocks to %s",
      (type) => {
        const message = service.createDmMessage(
          delivery(type, { ...payload(), party_leads: [lead], run_host: host }),
        );
        expect(messageText(message)).not.toContain(leadHeading);
        expect(messageText(message)).not.toContain(hostHeading);
        expect(messageText(message)).not.toContain("<@234567890123456789>");
      },
    );
  });

  it("bounds large dynamic fields and omits invalid or oversized button URLs", () => {
    const large = payload();
    large.run_title = "a".repeat(5000);
    large.group_name = "b".repeat(5000);
    large.roster = {
      fields: Array.from({ length: 50 }, (_, i) => ({
        key: "field" + String(i),
        label: "Field " + String(i),
        display_value: "c".repeat(5000),
        icon_url: "/icons/field.webp",
      })),
    };
    large.group_icon_url = "javascript:alert(1)";
    large.discord_url = "https://discord.gg/" + "d".repeat(600);
    const message = service.createDmMessage(delivery("assignments.assigned", large));
    expect(messageComponents(message).length).toBeLessThanOrEqual(40);
    expect(messageText(message).length).toBeLessThanOrEqual(4000);
    expect(messageComponents(message).some((c) => c.label === "Discord Server")).toBe(
      false,
    );
    expect(JSON.stringify(message)).not.toContain("javascript:");
    expect(
      dmDeliveryJobSchema.safeParse({ discordUserId: "123", message, metadata: {} })
        .success,
    ).toBe(true);
  });
});
