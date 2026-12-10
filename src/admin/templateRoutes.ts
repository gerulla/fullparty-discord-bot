import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AdminHttpError,
  readAdminJson,
  writeAdminJson,
  type AdminAccessStore,
  type AdminPrincipal,
} from "@fullparty/admin";
import type {
  MessageTemplate,
  TemplateFixture,
  TemplatePreview,
  TemplateTarget,
} from "@fullparty/admin/contracts";
import {
  messageTemplateSchema,
  templateFixtureSchema,
  templateKeySchema,
  templateTestRequestSchema,
} from "@fullparty/admin/schemas";
import { z } from "zod";
import {
  getTemplateCatalogue,
  getTemplateTarget,
} from "../messageTemplates/catalogue.js";
import { defaultTemplate } from "../messageTemplates/defaults/index.js";
import { getTemplateFixture } from "../messageTemplates/fixtures.js";
import {
  renderMessageTemplate,
  type TemplateVariables,
  TemplateRenderError,
  validateTemplateFields,
  withoutInteractiveComponents,
} from "../messageTemplates/renderer.js";
import type { MessageTemplateStore } from "../messageTemplates/store.js";
import type { TemplateTestService } from "./templateTestService.js";

const prefix = "/admin/api/templates";
const version = z.number().int().nonnegative();
const editRequest = z.object({ version, definition: messageTemplateSchema });
const previewRequest = z.object({
  fixture: templateFixtureSchema,
  definition: messageTemplateSchema,
});
const stateRequest = z.object({ version });
const restoreRequest = stateRequest.extend({
  revision: z.number().int().positive().nullable(),
});

type Options = {
  store: MessageTemplateStore;
  audit: AdminAccessStore;
  tests?: TemplateTestService;
};
// Synthetic fixture links are intentionally not resolved against production.
const fixtureOrigin = "https://fullparty.example.test";

export async function handleTemplateRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  principal: AdminPrincipal,
  options: Options,
): Promise<boolean> {
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return false;
  if (request.method === "GET" && url.pathname === prefix) {
    writeAdminJson(response, 200, { data: getTemplateCatalogue() });
    return true;
  }
  if (
    request.method === "GET" &&
    url.pathname === `${prefix}/test-targets` &&
    options.tests
  ) {
    writeAdminJson(response, 200, { data: await options.tests.targets(principal) });
    return true;
  }
  const parts = url.pathname.slice(prefix.length + 1).split("/");
  const [encodedKey, action = ""] = parts;
  const key = templateKeySchema.safeParse(decodeKey(encodedKey));
  const target = key.success ? getTemplateTarget(key.data) : undefined;
  if (!target || parts.length > 2)
    throw new AdminHttpError(404, "template_not_found", "Message output not found.");
  if (request.method === "GET" && !action) {
    writeAdminJson(response, 200, { data: options.store.read(target) });
    return true;
  }
  if (request.method !== "POST")
    throw new AdminHttpError(405, "method_not_allowed", "Method not allowed.");
  const { store, audit } = options;
  const actor = principal.account;
  const readMutation = async <T>(schema: z.ZodType<T>, maxBytes?: number): Promise<T> => {
    const body = await readAdminJson(request, schema, maxBytes);
    if (!audit.isCurrentPrincipal(principal, Date.now()))
      throw new AdminHttpError(
        401,
        "session_expired",
        "Sign in again before changing a template.",
      );
    return body;
  };
  try {
    switch (action) {
      case "test": {
        if (!options.tests)
          throw new AdminHttpError(
            503,
            "test_unavailable",
            "Test delivery is not available.",
          );
        const command = await readAdminJson(request, templateTestRequestSchema);
        const result = await options.tests.send(principal, target.key, command, () => {
          const editor = store.read(target);
          if (editor.version !== command.version)
            throw new AdminHttpError(
              409,
              "template_conflict",
              "Reload the template before sending this test.",
            );
          const rendered = preview(target, command.fixture, editor[command.source]);
          if (!rendered.message)
            throw new TemplateRenderError(
              rendered.warnings[0] ?? "The preview is invalid.",
            );
          return rendered.message;
        });
        writeAdminJson(response, 200, { data: result });
        return true;
      }
      case "preview": {
        const { fixture, definition } = await readAdminJson(
          request,
          previewRequest,
          100_000,
        );
        writeAdminJson(response, 200, { data: preview(target, fixture, definition) });
        return true;
      }
      case "draft": {
        const { version, definition } = await readMutation(editRequest, 100_000);
        validateTemplateFields(definition, target.fields);
        store.saveDraft(target.key, version, definition);
        break;
      }
      case "discard": {
        const { version } = await readMutation(stateRequest);
        store.discardDraft(target.key, version);
        break;
      }
      case "publish": {
        const { version } = await readMutation(stateRequest);
        const editor = store.read(target);
        if (editor.version !== version)
          throw new AdminHttpError(
            409,
            "template_conflict",
            "Reload the template before publishing.",
          );
        requireValidPreview(target, editor.draft);
        store.publish(target.key, version, actor.username);
        audit.audit(actor.id, "template.publish", target.key, "success", Date.now());
        break;
      }
      case "restore": {
        const { version, revision } = await readMutation(restoreRequest);
        requireValidPreview(
          target,
          revision === null
            ? defaultTemplate(target.key)
            : store.readRevision(target.key, revision),
        );
        store.restore(target.key, version, actor.username, revision);
        audit.audit(
          actor.id,
          revision === null ? "template.restore_default" : "template.rollback",
          target.key,
          "success",
          Date.now(),
        );
        break;
      }
      default:
        throw new AdminHttpError(
          404,
          "template_action_not_found",
          "Message output action not found.",
        );
    }
  } catch (error) {
    if (error instanceof TemplateRenderError)
      throw new AdminHttpError(400, "invalid_message_template", error.message);
    throw error;
  }
  writeAdminJson(response, 200, { data: store.read(target) });
  return true;
}

function requireValidPreview(target: TemplateTarget, definition: MessageTemplate): void {
  for (const fixture of templateFixtureSchema.options) {
    const outcome = preview(target, fixture, definition);
    if (!outcome.message)
      throw new TemplateRenderError(
        `${fixture}: ${outcome.warnings[0] ?? "Discord message is invalid."}`,
      );
  }
}

export function preview(
  target: TemplateTarget,
  fixture: TemplateFixture,
  definition: MessageTemplate,
): TemplatePreview {
  try {
    const input = getTemplateFixture(target, fixture, fixtureOrigin);
    const message = withoutInteractiveComponents(
      renderMessageTemplate(definition, target.fields, input.variables, input.original),
    );
    const safe: Record<string, unknown> = {
      ...(message.content !== undefined ? { content: message.content } : {}),
      ...(message.embeds !== undefined ? { embeds: message.embeds } : {}),
      ...(message.components !== undefined ? { components: message.components } : {}),
      ...(message.flags !== undefined ? { flags: message.flags } : {}),
    };
    return {
      message: safe,
      warnings: [],
      examples: fieldExamples(target, input.variables),
    };
  } catch (error) {
    if (!(error instanceof TemplateRenderError)) throw error;
    return { message: null, warnings: [error.message] };
  }
}

function fieldExamples(
  target: TemplateTarget,
  variables: TemplateVariables,
): Record<string, string | null> {
  const examples: Record<string, string | null> = {};
  const short = (value: string | number | boolean | undefined): string | null => {
    if (value === undefined) return null;
    const text = String(value).replace(/\s+/gu, " ").trim();
    return text.length > 128 ? text.slice(0, 125) + "..." : text;
  };
  for (const field of target.fields) {
    const value = variables[field.key];
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      examples[field.key] = short(value);
    } else if (value && field.kind === "list") {
      examples[field.key] = value.length
        ? `${String(value.length)} example ${value.length === 1 ? "row" : "rows"}`
        : null;
      for (const item of field.items ?? []) {
        examples[`${field.key}.${item.key}`] = short(value[0]?.[item.key]);
      }
    } else examples[field.key] = null;
  }
  return examples;
}

function decodeKey(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
