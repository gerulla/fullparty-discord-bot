import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import {
  AdminAccessRoutes,
  AdminAccessService,
  AdminAccessStore,
  createAdminServer,
} from "@fullparty/admin";
import type { MessageTemplate, TemplateTarget } from "@fullparty/admin/contracts";
import {
  messageTemplateSchema,
  templateEditorSchema,
  templateFixtureSchema,
} from "@fullparty/admin/schemas";
import { MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { handleTemplateRoutes, preview } from "../src/admin/templateRoutes.js";
import { migrateBotDatabase } from "../src/database/migrations.js";
import { dmDeliveryJobSchema } from "../src/dm/deliveryTypes.js";
import {
  getTemplateCatalogue,
  getTemplateTarget,
} from "../src/messageTemplates/catalogue.js";
import { getTemplateFixture } from "../src/messageTemplates/fixtures.js";
import { getTemplateDeliveryReference } from "../src/messageTemplates/deliveryReference.js";
import { defaultTemplate } from "../src/messageTemplates/defaults/index.js";
import { notificationVariables } from "../src/messageTemplates/notifications.js";
import { TemplatePresentation } from "../src/messageTemplates/presentation.js";
import {
  originalMessageTemplate,
  renderMessageTemplate,
  validateTemplateFields,
} from "../src/messageTemplates/renderer.js";
import { MessageTemplateStore } from "../src/messageTemplates/store.js";
import { guildRunVariables, hookOutput } from "../src/messageTemplates/webhooks.js";
import { getSupportedNotificationTypes } from "../src/notifications/notificationCopyCatalog.js";
import { NotificationMessageService } from "../src/notifications/notificationMessageService.js";
import type { NotificationDeliveryData } from "../src/notifications/types.js";

const baseUrl = "https://fullparty.example.test";
function requireTarget(key: string): TemplateTarget {
  const entry = getTemplateTarget(key);
  if (!entry) throw new Error(`Missing template target: ${key}`);
  return entry;
}

const target = requireTarget("notification:runs.starting_soon");
const custom = (text: string): MessageTemplate => ({
  version: 1,
  mode: "components",
  blocks: [{ type: "text", text }],
});

describe("message template catalogue and renderer", () => {
  const { targets, triggers } = getTemplateCatalogue();
  it("catalogues supported notifications, the unknown fallback and matching webhook outputs", () => {
    const notification = triggers.find(
      (entry) => entry.event === "discord.notification.delivery",
    );
    expect(notification?.outputs).toEqual([
      ...getSupportedNotificationTypes().map((entry) => `notification:${entry}`),
      "notification:fallback",
    ]);
    expect(
      triggers.find((entry) => entry.event === "discord.guild.snapshot_requested")
        ?.outputs,
    ).toEqual([]);
    expect(new Set(triggers.flatMap((entry) => entry.outputs))).toEqual(
      new Set(targets.map((entry) => entry.key)),
    );
  });

  it.each(
    targets.flatMap((entry) =>
      templateFixtureSchema.options.map((fixture) => ({
        entry,
        fixture,
        key: entry.key,
      })),
    ),
  )("keeps the built-in output intact for $key ($fixture)", ({ entry, fixture }) => {
    const { original, variables } = getTemplateFixture(entry, fixture, baseUrl);
    expect(
      renderMessageTemplate(originalMessageTemplate(), entry.fields, variables, original),
    ).toBe(original);
    expect(preview(entry, fixture, originalMessageTemplate()).message).not.toBeNull();
    const definition = messageTemplateSchema.parse(defaultTemplate(entry.key));
    expect(definition.mode).not.toBe("original");
    const actual = renderMessageTemplate(definition, entry.fields, variables, original);
    expect(actual).toEqual({
      ...original,
      allowedMentions: { parse: [], repliedUser: false },
    });
    expect(preview(entry, fixture, definition).message).not.toBeNull();
  });

  it("renders typed fields, collections and optional blocks into queue-compatible V2 data", () => {
    const { original } = getTemplateFixture(target, "example", baseUrl);
    const definition: MessageTemplate = {
      version: 1,
      mode: "components",
      blocks: [
        { type: "text", text: "### {{ run.title }}\n{{ run.starts_at }}" },
        { type: "text", when: "joining.discord_required", text: "Discord is required." },
        {
          type: "list",
          field: "run.leads",
          line: "{{ entry.name }} on {{ entry.world }}",
          limit: 1,
        },
        { type: "links", links: [{ label: "View run", url: "{{ run.url }}" }] },
      ],
    };
    const result = renderMessageTemplate(
      definition,
      target.fields,
      {
        "run.title": "Aether @everyone",
        "run.starts_at": "2026-12-10T18:00:00Z",
        "joining.discord_required": false,
        "run.leads": [
          { name: "Lyra", world: "Omega" },
          { name: "Not repeated", world: "Omega" },
        ],
        "run.url": `${baseUrl}/runs/84`,
      },
      original,
    );
    expect(result).toMatchObject({
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
      components: [
        { type: 10, content: "### Aether @\u200beveryone\n<t:1796925600:F>" },
        { type: 10, content: "Lyra on Omega" },
        {
          type: 1,
          components: [
            { type: 2, style: 5, label: "View run", url: `${baseUrl}/runs/84` },
          ],
        },
      ],
    });
    expect(dmDeliveryJobSchema.shape.message.safeParse(result).success).toBe(true);
  });

  it("keeps private joining details outside both guild manifests and projections", () => {
    const guild = requireTarget(hookOutput.reminderStart);
    expect(() => {
      validateTemplateFields(custom("{{ joining.invite }}"), guild.fields);
    }).toThrow(/unknown/iu);
    expect(() => {
      validateTemplateFields(custom("{{ joining.instructions }}"), guild.fields);
    }).toThrow(/unknown/iu);
    expect(() => {
      validateTemplateFields(custom("{{ display.join }}"), guild.fields);
    }).toThrow(/unknown/iu);
    const projected = guildRunVariables({
      discord_guild_id: "234567890123456789",
      discord_user_ids: [],
      participants: [],
      unlinked_participants: [],
      run_id: 84,
      reminder_type: "starting_soon",
      type: "runs.starting_soon",
      run: {
        joining_instructions: {
          discord_required: true,
          voice: "listen",
          gather_minutes: 0,
          invite_url: "https://discord.gg/example-private",
          channel: "Secret channel",
          extra_steps: "Private instructions",
        },
      },
    });
    expect(projected["joining.gather_minutes"]).toBe(0);
    expect(JSON.stringify(projected)).not.toMatch(
      /example-private|Secret channel|Private instructions/u,
    );
    for (const key of [
      hookOutput.reminderStart,
      hookOutput.reminderRoles,
      hookOutput.reminderNicknames,
    ]) {
      const target = requireTarget(key);
      const output = preview(target, "boundary", defaultTemplate(key));
      expect(output.message).not.toBeNull();
      expect(JSON.stringify(output)).not.toMatch(
        /Synthetic private instructions|Private practice channel|example-private/u,
      );
    }
  });

  it("only positions trusted bot controls, and strips them from preview and test delivery", () => {
    const target = requireTarget(hookOutput.reminderRoles);
    const { original, variables } = getTemplateFixture(target, "boundary", baseUrl);
    const definition = defaultTemplate(target.key);
    if (definition.mode !== "components") throw new Error("Missing automation layout");
    const control = definition.blocks.find((block) => block.type === "controls");
    if (!control) throw new Error("Missing control position");
    const customId = /"custom_id":"([^"]+)"/u.exec(JSON.stringify(original))?.[1];
    expect(customId).toBeDefined();
    control.links[0] = { label: "Open run details", url: "{{ display.view_run }}" };
    const result = JSON.stringify(
      renderMessageTemplate(definition, target.fields, variables, original),
    );
    expect(result).toContain("Open run details");
    expect(result).toContain(customId ?? "");
    expect(preview(target, "boundary", definition).message).not.toBeNull();
    expect(JSON.stringify(preview(target, "boundary", definition))).not.toContain(
      "custom_id",
    );
    expect(
      messageTemplateSchema.safeParse({
        version: 1,
        mode: "components",
        blocks: [{ type: "controls", links: [], custom_id: "impostor" }],
      }).success,
    ).toBe(false);
    definition.blocks.push({ ...control });
    expect(() => {
      validateTemplateFields(definition, target.fields);
    }).toThrow(/controls once/u);
  });

  it("uses editable application blocks and synthetic field values without revealing a recipient", () => {
    const application = requireTarget("notification:applications.updated");
    const definition = defaultTemplate(application.key);
    if (definition.mode !== "components") throw new Error("Missing application layout");
    const header = definition.blocks[0];
    if (header?.type !== "card" || header.blocks[0]?.type !== "text")
      throw new Error("Missing application heading");
    header.blocks[0].text = "## Application revised";
    const outcome = preview(application, "extended", definition);
    expect(JSON.stringify(outcome.message)).toContain("Application revised");
    expect(JSON.stringify(outcome.message)).toContain("application=17");
    expect(JSON.stringify(outcome.message)).toContain("Lyra Example");
    expect(outcome.examples).toMatchObject({
      "application.id": "17",
      "display.run": "Aether practice",
    });
    expect(outcome.examples).not.toHaveProperty("joining.invite");
    expect(JSON.stringify(outcome)).not.toContain("234567890123456789");
  });

  it("matches the built-in layout under long reminders, escaped payloads and private links", () => {
    const type = "runs.starting_soon";
    const data: NotificationDeliveryData = {
      type,
      category: "runs_and_reminders",
      discord_user: { id: "234567890123456789" },
      notification_delivery_id: 123,
      notification_event_id: 456,
      notification: {
        type,
        category: "runs_and_reminders",
        params: {
          activity: "`Practice` with <@123> " + "x".repeat(1000),
          group: "Guild _example_",
        },
        action_url: "/groups/example/runs/84",
        payload: {
          starts_at: "2026-12-10T18:00:00Z",
          joining_instructions: {
            discord_required: true,
            voice: "mic",
            gather_minutes: 0,
            channel: "[Raid voice]",
            extra_steps: "@everyone check in at the door. ".repeat(120),
            invite_url: "https://discord.gg/example",
          },
          party_leads: Array.from({ length: 10 }, (_, index) => ({
            character_name: `Lead ${String(index)}`,
            character_world: "Omega",
          })),
          run_host: { character_name: "Synthetic Host", character_world: "Lich" },
        },
      },
    };
    const service = new NotificationMessageService({ fullpartyWebBaseUrl: baseUrl });
    const original = service.createDmMessage(data);
    const actual = renderMessageTemplate(
      defaultTemplate(target.key),
      target.fields,
      notificationVariables(data, baseUrl, original),
      original,
    );
    expect(actual).toEqual(original);
  });

  it("allows targeted wording changes without dropping existing trusted controls", () => {
    const guild = requireTarget(hookOutput.reminderRoles);
    const { original, variables } = getTemplateFixture(guild, "extended", baseUrl);
    const id = /"custom_id":"([^"]+)"/u.exec(JSON.stringify(original))?.[1];
    expect(id).toBeDefined();
    const replaced = renderMessageTemplate(
      {
        version: 1,
        mode: "original",
        replacements: [{ find: "Assignment Completion", text: "Assignments summary" }],
      },
      guild.fields,
      variables,
      original,
    );
    expect(JSON.stringify(replaced)).toContain("Assignments summary");
    expect(JSON.stringify(replaced)).toContain(id ?? "");
    const designed = renderMessageTemplate(
      custom("Custom guild message"),
      guild.fields,
      variables,
      original,
    );
    expect(JSON.stringify(designed)).toContain(id ?? "");
    expect(
      JSON.stringify(preview(guild, "extended", custom("Custom guild message"))),
    ).not.toContain("custom_id");
  });

  it("validates field types, executable controls, unsafe URLs and Discord budgets", () => {
    expect(() => {
      validateTemplateFields(custom("{{ process.env }}"), target.fields);
    }).toThrow(/unknown/iu);
    const invalidUrl = (url: string): MessageTemplate => ({
      version: 1,
      mode: "components",
      blocks: [{ type: "links", links: [{ label: "Open", url }] }],
    });
    expect(() => {
      validateTemplateFields(invalidUrl("javascript:alert(1)"), target.fields);
    }).toThrow(/valid HTTP/iu);
    expect(() => {
      validateTemplateFields(invalidUrl("{{ run.title }}"), target.fields);
    }).toThrow(/not a URL/iu);
    expect(
      messageTemplateSchema.safeParse({ ...custom("Hello"), recipient: "other-user" })
        .success,
    ).toBe(false);
    expect(
      messageTemplateSchema.safeParse({
        version: 1,
        mode: "components",
        blocks: [{ type: "raw", custom_id: "action" }],
      }).success,
    ).toBe(false);
    expect(preview(target, "minimal", custom("")).message).toBeNull();
    expect(
      preview(target, "example", {
        version: 1,
        mode: "components",
        blocks: [
          { type: "text", text: "a".repeat(2200) },
          { type: "text", text: "b".repeat(2200) },
        ],
      }).warnings.join(" "),
    ).toMatch(/4,000/u);
  });
});

describe("template publication", () => {
  it("keeps drafts private from delivery, rejects stale edits and rolls back by target", () => {
    const database = new DatabaseSync(":memory:");
    try {
      migrateBotDatabase(database);
      const store = new MessageTemplateStore(database);
      const warn = vi.fn();
      const presenter = new TemplatePresentation(store, {
        warn,
        debug: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
      });
      const { original, variables } = getTemplateFixture(target, "example", baseUrl);
      store.saveDraft(target.key, 0, custom("New message"));
      expect(() => {
        store.saveDraft(target.key, 0, custom("Stale change"));
      }).toThrow(/changed/iu);
      expect(presenter.render(target.key, original, variables)).toEqual(original);
      const builtInPlan = presenter.capture([target.key]);
      store.publish(target.key, 1, "operator");
      const revision = store.read(target).publishedRevision;
      if (revision === null) throw new Error("Missing published revision");
      const firstPlan = presenter.capture([target.key]);
      expect(JSON.stringify(presenter.render(target.key, original, variables))).toContain(
        "New message",
      );
      store.saveDraft(target.key, 2, custom("Second message"));
      store.publish(target.key, 3, "operator");
      expect(
        presenter.pinned(builtInPlan).render(target.key, original, variables),
      ).toEqual(original);
      expect(
        JSON.stringify(
          presenter.pinned(firstPlan).render(target.key, original, variables),
        ),
      ).toContain("New message");
      expect(() => store.readRevision(hookOutput.reminderStart, revision)).toThrow(
        /not found/iu,
      );
      store.restore(target.key, 4, "operator", revision);
      expect(store.read(target).history.map((entry) => entry.action)).toEqual([
        "rollback",
        "publish",
        "publish",
      ]);
      expect(JSON.stringify(presenter.render(target.key, original, variables))).toContain(
        "New message",
      );
      store.saveDraft(target.key, 5, custom("{{ missing.placeholder }}"));
      store.publish(target.key, 6, "operator");
      const fallback = presenter.render(target.key, original, variables);
      expect(fallback).toEqual(original);
      expect(getTemplateDeliveryReference(fallback)).toMatchObject({ fallback: true });
      expect(warn).toHaveBeenCalledOnce();
      const empty = requireTarget("notification:fallback");
      store.saveDraft(empty.key, 0, custom("{{ missing.placeholder }}"));
      store.publish(empty.key, 1, "operator");
      expect(() => presenter.render(empty.key, {}, {})).toThrow(/no safe message/iu);
    } finally {
      database.close();
    }
  });

  it("authenticates catalogue access and validates all publish fixtures before activating a saved draft", async () => {
    const database = new DatabaseSync(":memory:");
    migrateBotDatabase(database);
    const audit = new AdminAccessStore(database);
    const now = Date.now();
    const invited = audit.inviteStaff("fixture", "editor", now);
    audit.activateStaff(invited.enrollment, "unused", now);
    const session = audit.issueSession(invited.id, null, now);
    const store = new MessageTemplateStore(database);
    const origin = "http://127.0.0.1:3001";
    const server = createAdminServer({
      access: new AdminAccessRoutes(
        new AdminAccessService({
          store: audit,
          mfaKey: "fixture-local-mfa-key-123456789012",
          deliverCode: () => Promise.resolve(),
        }),
        origin,
      ),
      telemetry: {
        createHealth: () => Promise.reject(new Error("not used")),
        refreshGuildRuntime: () => Promise.resolve(),
        getUserDmQueues: () => [],
      },
      operations: (request, response, url, principal) =>
        handleTemplateRoutes(request, response, url, principal, { audit, store }),
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Missing test address");
      const prefix = `http://127.0.0.1:${String(address.port)}/admin/api/templates`;
      expect((await fetch(prefix)).status).toBe(401);
      const post = (action: string, body: unknown) =>
        fetch(`${prefix}/${encodeURIComponent(target.key)}/${action}`, {
          method: "POST",
          headers: {
            origin,
            cookie: `fullparty-admin=${session}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      expect(
        (await post("draft", { version: 0, definition: custom("{{ joining.channel }}") }))
          .status,
      ).toBe(200);
      expect((await post("publish", { version: 1 })).status).toBe(400);
      expect(store.readPublished(target.key)).toBeUndefined();
      expect(
        (await post("draft", { version: 1, definition: custom("Ready for your run") }))
          .status,
      ).toBe(200);
      const published = await post("publish", { version: 2 });
      expect(published.status).toBe(200);
      const reply = z
        .object({ data: templateEditorSchema })
        .parse(await published.json());
      expect(reply.data).toMatchObject({
        published: custom("Ready for your run"),
        hasDraft: false,
      });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      database.close();
    }
  });
});
