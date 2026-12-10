import type { MessageCreateOptions } from "discord.js";
import type { Logger } from "../lib/logger.js";
import { getTemplateTarget } from "./catalogue.js";
import { trackTemplateDelivery } from "./deliveryReference.js";
import { defaultTemplate } from "./defaults/index.js";
import {
  renderMessageTemplate,
  TemplateRenderError,
  validatePreviousPresentation,
  type TemplateVariables,
} from "./renderer.js";
import type { MessageTemplateStore } from "./store.js";
import type { TemplateRevisionPlan } from "./revisions.js";

export type TemplatePresentationPort = {
  render(
    key: string,
    original: MessageCreateOptions,
    values: TemplateVariables,
  ): MessageCreateOptions;
};

export class TemplatePresentation implements TemplatePresentationPort {
  public constructor(
    private readonly store: Pick<
      MessageTemplateStore,
      "readPublished" | "readRevision" | "captureRevisions"
    >,
    private readonly logger: Logger,
    private readonly plan?: TemplateRevisionPlan,
  ) {}

  public capture(keys: readonly string[]): TemplateRevisionPlan {
    try {
      return this.store.captureRevisions(keys);
    } catch {
      this.logger.warn(
        "Could not pin template revisions; queued work will use built-in layouts.",
      );
      return {};
    }
  }

  public pinned(plan: TemplateRevisionPlan): TemplatePresentation {
    return new TemplatePresentation(this.store, this.logger, plan);
  }

  public render(
    key: string,
    original: MessageCreateOptions,
    values: TemplateVariables,
  ): MessageCreateOptions {
    const target = getTemplateTarget(key);
    if (!target) return original;
    let revision: number | undefined;
    try {
      const published = this.plan ? undefined : this.store.readPublished(key);
      revision = this.plan?.[key] ?? published?.revision;
      const definition =
        this.plan && revision !== undefined
          ? this.store.readRevision(key, revision)
          : published?.definition;
      const message = renderMessageTemplate(
        definition ?? defaultTemplate(key),
        target.fields,
        values,
        original,
      );
      return trackTemplateDelivery(message, key, revision);
    } catch {
      // Private DMs may include passwords and invite links. Log only the affected definition.
      try {
        const definition = defaultTemplate(key);
        const fallback = renderMessageTemplate(
          definition,
          target.fields,
          values,
          original,
        );
        if (definition.mode === "original") validatePreviousPresentation(fallback);
        this.logger.warn(
          "Message template could not render; built-in presentation used.",
          { key, revision },
        );
        return trackTemplateDelivery(fallback, key, revision, true);
      } catch {
        this.logger.warn(
          "Message template and built-in presentation could not render; message not sent.",
          { key, revision },
        );
        throw new TemplateRenderError("No safe message presentation is available.");
      }
    }
  }
}

export function presentTemplate(
  context: { messageTemplates?: TemplatePresentationPort | undefined },
  key: string,
  original: MessageCreateOptions,
  values: TemplateVariables,
): MessageCreateOptions {
  return context.messageTemplates?.render(key, original, values) ?? original;
}
