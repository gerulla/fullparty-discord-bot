import {
  ComponentType,
  MessageFlags,
  escapeMarkdown,
  type APIEmbed,
  type APIMessageTopLevelComponent,
  type MessageCreateOptions,
} from "discord.js";
import type {
  MessageTemplate,
  TemplateLine,
  TemplateField,
  TemplateLeaf,
  TemplateLink,
} from "@fullparty/admin/contracts";
import { parseAnnouncementMessage } from "../admin/announcementMessage.js";
import { fitComponentCopy } from "../discord/componentTextBudget.js";
import { dmDeliveryJobSchema } from "../dm/deliveryTypes.js";
import { formatDiscordDateTime } from "../lib/discordTimestamps.js";
import { isRecord } from "../lib/valueReaders.js";
import { truncateForDiscord } from "../notifications/notificationText.js";

type Scalar = string | number | boolean;
type Row = Record<string, Scalar | undefined>;
type RowScope = { row: Row; collection?: TemplateField | undefined };
export type TemplateValue = Scalar | readonly Record<string, Scalar | undefined>[];
export type TemplateVariables = Readonly<Record<string, TemplateValue | undefined>>;
type RawNode = Record<string, unknown>;

const variable = /\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)\s*\}\}/gu;
const singleVariable = /^\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)\s*\}\}$/u;
const allowedMentions = {
  parse: [],
  repliedUser: false,
} satisfies MessageCreateOptions["allowedMentions"];

export class TemplateRenderError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "TemplateRenderError";
  }
}

export function originalMessageTemplate(): MessageTemplate {
  return { version: 1, mode: "original", replacements: [] };
}

export function validateTemplateFields(
  definition: MessageTemplate,
  fields: readonly TemplateField[],
): void {
  const fieldMap = new Map(fields.map((field) => [field.key, field]));
  function checkText(expression: string, extra?: ReadonlySet<string>): void {
    for (const match of expression.matchAll(variable)) {
      const key = match[1] ?? "";
      const field = fieldMap.get(key);
      if ((!field && !extra?.has(key)) || field?.kind === "list") {
        throw new TemplateRenderError(`Unknown or non-text variable: ${key}.`);
      }
    }
    if (
      expression.replace(variable, "").includes("{{") ||
      expression.replace(variable, "").includes("}}")
    ) {
      throw new TemplateRenderError(
        "A variable expression is malformed. Use {{ field.name }}.",
      );
    }
  }
  function checkUrl(expression: string, collection?: TemplateField): void {
    if (!expression) return;
    const key = singleVariable.exec(expression.trim())?.[1];
    if (key) {
      const kind =
        key.startsWith("entry.") && collection
          ? collection.items?.find((item) => item.key === key.slice(6))?.kind
          : fieldMap.get(key)?.kind;
      if (kind !== "url") throw new TemplateRenderError(`${key} is not a URL field.`);
    } else {
      if (expression.includes("{{") || expression.includes("}}")) {
        throw new TemplateRenderError(
          "Use a complete URL field, not a variable inside a link.",
        );
      }
      safeUrl(expression);
    }
  }
  function condition(key?: string): void {
    if (key && !fieldMap.has(key))
      throw new TemplateRenderError(`Unknown condition: ${key}.`);
  }
  function checkLinks(links: TemplateLink[], row?: TemplateField): void {
    for (const link of links) {
      condition(link.when);
      checkText(link.label, row ? entryKeys(row) : undefined);
      checkUrl(link.url, row);
    }
  }
  function checkLines(lines: TemplateLine[] | undefined, row?: TemplateField): void {
    for (const line of lines ?? []) {
      condition(line.when);
      checkText(line.text, row ? entryKeys(row) : undefined);
    }
  }
  function checkKind(key: string | undefined, kind: TemplateField["kind"]): void {
    if (key && fieldMap.get(key)?.kind !== kind)
      throw new TemplateRenderError(`${key} is not a ${kind} field.`);
  }
  function list(key: string): TemplateField {
    const collection = fieldMap.get(key);
    if (collection?.kind !== "list")
      throw new TemplateRenderError(`${key} is not a list field.`);
    return collection;
  }
  function entryKeys(collection: TemplateField): Set<string> {
    return new Set(collection.items?.map((field) => `entry.${field.key}`) ?? []);
  }
  function checkBlock(block: TemplateLeaf, row?: TemplateField): void {
    condition(block.when);
    const keys = row ? entryKeys(row) : undefined;
    switch (block.type) {
      case "text":
        checkText(block.text, keys);
        checkLines(block.lines, row);
        break;
      case "section":
        checkText(block.text, keys);
        checkLines(block.lines, row);
        checkText(block.alt, keys);
        checkUrl(block.thumbnail, row);
        if (block.button) {
          if (block.thumbnail)
            throw new TemplateRenderError(
              "A section can have a thumbnail or a button, not both.",
            );
          checkLinks([block.button], row);
        }
        break;
      case "image":
        checkText(block.alt, keys);
        checkUrl(block.url, row);
        break;
      case "links":
        checkLinks(block.links, row);
        break;
      case "separator":
        break;
      case "list": {
        const collection = list(block.field);
        checkText(block.line, entryKeys(collection));
        if (block.sections) checkUrl(block.sections.thumbnail, collection);
        break;
      }
    }
  }
  if (definition.mode === "original") {
    definition.replacements.forEach((replacement) => {
      checkText(replacement.text);
    });
  } else if (definition.mode === "classic") {
    checkText(definition.content);
    checkLines(definition.lines);
    checkLines(definition.closingLines);
    if (definition.repeatedContent)
      checkText(
        definition.repeatedContent.text,
        entryKeys(list(definition.repeatedContent.field)),
      );
    checkLinks(definition.links);
    const embed = definition.embed;
    if (embed) {
      [embed.title, embed.description, embed.footer].forEach((value) => {
        checkText(value);
      });
      [embed.url, embed.image, embed.thumbnail].forEach((value) => {
        checkUrl(value);
      });
      checkKind(embed.colorFrom, "number");
      checkKind(embed.timestamp, "timestamp");
      for (const field of embed.fields) {
        condition(field.when);
        checkText(field.label);
        checkText(field.value);
      }
      if (embed.repeatedFields) {
        const repeated = embed.repeatedFields;
        const collection = list(repeated.field);
        if (
          repeated.inlineFrom &&
          collection.items?.find((entry) => entry.key === repeated.inlineFrom)?.kind !==
            "boolean"
        )
          throw new TemplateRenderError(
            "Use a boolean from the chosen list for inline fields.",
          );
        checkText(repeated.label, entryKeys(collection));
        checkText(repeated.value, entryKeys(collection));
      }
    }
  } else {
    let controlCount = 0;
    for (const block of definition.blocks) {
      if (block.type === "card") {
        condition(block.when);
        checkKind(block.colorFrom, "number");
        const row = block.repeat ? list(block.repeat.field) : undefined;
        block.blocks.forEach((child) => {
          checkBlock(child, row);
        });
      } else if (block.type === "controls") {
        if (++controlCount > 1)
          throw new TemplateRenderError("A layout can place the bot controls once.");
        checkLinks(block.links);
      } else {
        checkBlock(block);
      }
    }
  }
}

export function renderMessageTemplate(
  definition: MessageTemplate,
  fields: readonly TemplateField[],
  values: TemplateVariables,
  original: MessageCreateOptions,
): MessageCreateOptions {
  if (definition.mode === "original" && definition.replacements.length === 0)
    return original;
  validateTemplateFields(definition, fields);
  const kinds = new Map(fields.map((field) => [field.key, field]));
  const resolve = (key: string) =>
    kinds.has(key) && Object.hasOwn(values, key) ? values[key] : undefined;
  const show = (when?: string): boolean => {
    if (!when) return true;
    const value = resolve(when);
    return typeof value === "boolean" ? value : exists(value);
  };
  const render = (
    expression: string,
    row?: Record<string, Scalar | undefined>,
    collection?: TemplateField,
  ) =>
    expression
      .replace(variable, (_match: string, key: string) => {
        const itemKey = key.startsWith("entry.") ? key.slice(6) : undefined;
        if (itemKey && row) {
          const kind = collection?.items?.find((field) => field.key === itemKey)?.kind;
          return display(Object.hasOwn(row, itemKey) ? row[itemKey] : undefined, kind);
        }
        return display(resolve(key), kinds.get(key)?.kind);
      })
      .trim();
  const renderUrl = (
    expression: string,
    row?: Record<string, Scalar | undefined>,
  ): string | undefined => {
    const key = singleVariable.exec(expression.trim())?.[1];
    const itemKey = key?.startsWith("entry.") && row ? key.slice(6) : undefined;
    const value =
      itemKey && row
        ? Object.hasOwn(row, itemKey)
          ? row[itemKey]
          : undefined
        : key
          ? resolve(key)
          : expression.trim();
    return typeof value === "string" && value ? safeUrl(value) : undefined;
  };
  const renderColor = (
    color: number | undefined,
    field: string | undefined,
  ): number | undefined => {
    const value = field ? resolve(field) : undefined;
    return typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 0xffffff
      ? value
      : color;
  };
  const renderLines = (
    expression: string,
    lines: TemplateLine[] | undefined,
    scope?: RowScope,
  ): string =>
    appendLines(render(expression, scope?.row, scope?.collection), lines, scope);
  function appendLines(
    initial: string,
    lines: TemplateLine[] | undefined,
    scope?: RowScope,
  ): string {
    let copy = initial;
    for (const line of lines ?? []) {
      if (!show(line.when)) continue;
      const next = render(line.text, scope?.row, scope?.collection);
      if (next) copy += (copy ? (line.blankBefore ? "\n\n" : "\n") : "") + next;
    }
    return copy;
  }
  function renderButton(link: TemplateLink, scope?: RowScope): RawNode | undefined {
    if (!show(link.when)) return;
    const url = renderUrl(link.url, scope?.row);
    const label = render(link.label, scope?.row, scope?.collection);
    if (!url || !label) return;
    return {
      type: ComponentType.Button,
      style: 5,
      label,
      url,
      ...(link.emoji ? { emoji: { name: link.emoji } } : {}),
    };
  }
  function renderLinks(links: TemplateLink[], scope?: RowScope): RawNode[] {
    const components = links.flatMap((link) => {
      const button = renderButton(link, scope);
      return button ? [button] : [];
    });
    return components.length ? [{ type: ComponentType.ActionRow, components }] : [];
  }
  function renderList(block: Extract<TemplateLeaf, { type: "list" }>): RawNode[] {
    const rows = collectionRows(resolve(block.field)).slice(0, block.limit);
    const field = kinds.get(block.field);
    const literals = rows.flatMap((row) => {
      const content = render(block.line, row, field);
      return content ? [{ row, content }] : [];
    });
    if (!block.sections)
      return textNode(literals.map(({ content }) => content).join("\n"));
    const { between, thumbnail } = block.sections;
    return literals.flatMap(({ row, content }, index) => {
      const url = renderUrl(thumbnail, row);
      return [
        ...(index && between !== "none"
          ? [separatorNode(false, between === "divider")]
          : []),
        ...sectionNode(content, thumbnailNode(url, "")),
      ];
    });
  }
  function renderEmbedRows(
    embed: NonNullable<Extract<MessageTemplate, { mode: "classic" }>["embed"]>,
  ) {
    const fields = embed.fields
      .filter((field) => show(field.when))
      .flatMap((field) => {
        const name = render(field.label);
        const value = render(field.value);
        return name && value ? [{ name, value, inline: field.inline }] : [];
      });
    const repeat = embed.repeatedFields;
    if (repeat) {
      const collection = kinds.get(repeat.field);
      for (const row of collectionRows(resolve(repeat.field)).slice(0, 25)) {
        const name = render(repeat.label, row, collection);
        const value = render(repeat.value, row, collection);
        if (name && value)
          fields.push({
            name,
            value,
            inline:
              !!repeat.inlineFrom &&
              Object.hasOwn(row, repeat.inlineFrom) &&
              row[repeat.inlineFrom] === true,
          });
      }
    }
    return fields;
  }
  function renderBlock(block: TemplateLeaf, scope?: RowScope): RawNode[] {
    if (!show(block.when)) return [];
    switch (block.type) {
      case "text":
        return textNode(renderLines(block.text, block.lines, scope));
      case "separator":
        return [separatorNode(block.large, block.divider ?? true)];
      case "links":
        return renderLinks(block.links, scope);
      case "section": {
        const accessory = block.button
          ? renderButton(block.button, scope)
          : thumbnailNode(
              renderUrl(block.thumbnail, scope?.row),
              render(block.alt, scope?.row, scope?.collection),
            );
        return sectionNode(renderLines(block.text, block.lines, scope), accessory);
      }
      case "image": {
        const url = renderUrl(block.url, scope?.row);
        return url
          ? [
              {
                type: ComponentType.MediaGallery,
                items: [
                  {
                    media: { url },
                    ...altDescription(render(block.alt, scope?.row, scope?.collection)),
                  },
                ],
              },
            ]
          : [];
      }
      case "list":
        return renderList(block);
    }
  }
  if (definition.mode === "original") {
    const rules = definition.replacements.map(({ find, text }) => ({
      find,
      text: render(text),
    }));
    const candidate = replacePresentation(original, rules);
    validateStatic(withoutInteractiveComponents(candidate));
    return candidate;
  }
  let raw: RawNode;
  let controlSlot: { index: number; hasLinks: boolean } | undefined;
  if (definition.mode === "classic") {
    const { embed } = definition;
    const title = embed && render(embed.title);
    const description = embed && render(embed.description);
    const footer = embed && render(embed.footer);
    const image = embed && renderUrl(embed.image);
    const thumbnail = embed && renderUrl(embed.thumbnail);
    const link = embed && renderUrl(embed.url);
    const embedFields = embed && renderEmbedRows(embed);
    const timestamp = embed?.timestamp ? resolve(embed.timestamp) : undefined;
    const color = renderColor(embed?.color, embed?.colorFrom);
    const repeat = definition.repeatedContent;
    const contentRows = repeat
      ? collectionRows(resolve(repeat.field))
          .slice(0, repeat.limit)
          .map((row) => render(repeat.text, row, kinds.get(repeat.field)))
          .filter(Boolean)
      : [];
    const content = appendLines(
      [renderLines(definition.content, definition.lines), ...contentRows]
        .filter(Boolean)
        .join("\n\n"),
      definition.closingLines,
    );
    raw = {
      ...(content
        ? { content: definition.fitContent ? truncateForDiscord(content, 2000) : content }
        : {}),
      ...(title || description || footer || image || thumbnail || embedFields?.length
        ? {
            embeds: [
              {
                ...(title ? { title } : {}),
                ...(description ? { description } : {}),
                ...(footer ? { footer: { text: footer } } : {}),
                ...(image ? { image: { url: image } } : {}),
                ...(thumbnail ? { thumbnail: { url: thumbnail } } : {}),
                ...(link ? { url: link } : {}),
                ...(color !== undefined ? { color } : {}),
                ...(typeof timestamp === "string" &&
                Number.isFinite(Date.parse(timestamp))
                  ? { timestamp }
                  : {}),
                ...(embedFields?.length ? { fields: embedFields } : {}),
              },
            ],
          }
        : {}),
      components: renderLinks(definition.links),
    };
  } else {
    const components: RawNode[] = [];
    for (const block of definition.blocks) {
      if (block.type === "controls") {
        const links = renderLinks(block.links);
        controlSlot = { index: components.length, hasLinks: links.length > 0 };
        components.push(...links);
        continue;
      }
      if (block.type !== "card") {
        components.push(...renderBlock(block));
        continue;
      }
      if (!show(block.when)) continue;
      const repeat = block.repeat;
      const scopes = repeat
        ? collectionRows(resolve(repeat.field))
            .slice(0, repeat.limit)
            .map((row) => ({ row, collection: kinds.get(repeat.field) }))
        : [undefined];
      for (const scope of scopes) {
        const children = block.blocks.flatMap((child) => renderBlock(child, scope));
        if (children.length)
          components.push({
            type: ComponentType.Container,
            accent_color: renderColor(block.color, block.colorFrom),
            components: children,
          });
      }
    }
    if (definition.fitText) fitComponentCopy(components);
    raw = { flags: MessageFlags.IsComponentsV2, components };
  }
  const rendered = validateStatic(raw);
  const rows = trustedInteractiveRows(original.components);
  if (rows.length === 0) return rendered;
  const components: unknown[] = [...(rendered.components ?? [])];
  if (controlSlot) {
    const at = controlSlot.index;
    const links = components[at];
    const first = rows[0];
    if (
      controlSlot.hasLinks &&
      isRecord(links) &&
      Array.isArray(links.components) &&
      isRecord(first) &&
      Array.isArray(first.components)
    ) {
      const buttons = [
        ...(first.components as unknown[]),
        ...(links.components as unknown[]),
      ];
      if (buttons.length > 5)
        throw new TemplateRenderError(
          "The row leaves no room for required bot controls.",
        );
      components.splice(at, 1, { ...links, components: buttons }, ...rows.slice(1));
    } else components.splice(at, 0, ...rows);
  } else components.push(...rows);
  if (
    (definition.mode === "classic" && components.length > 5) ||
    countComponents(components) > 40
  ) {
    throw new TemplateRenderError("The layout leaves no room for required bot controls.");
  }
  return {
    ...rendered,
    components: components as NonNullable<MessageCreateOptions["components"]>,
  };
}

function replacePresentation(
  original: MessageCreateOptions,
  rules: { find: string; text: string }[],
): MessageCreateOptions {
  const keys = new Set([
    "content",
    "description",
    "title",
    "text",
    "label",
    "name",
    "value",
  ]);
  function walk(value: unknown, key?: string): unknown {
    if (Array.isArray(value)) return (value as unknown[]).map((child) => walk(child));
    if (isRecord(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([field, entry]) => [
          field,
          field === "emoji" ? entry : walk(entry, field),
        ]),
      );
    }
    if (typeof value !== "string" || !key || !keys.has(key)) return value;
    let result = value;
    for (const rule of rules) {
      const matches = result.split(rule.find).length - 1;
      if (result.length + matches * (rule.text.length - rule.find.length) > 6000) {
        throw new TemplateRenderError(
          "A wording replacement exceeds Discord text limits.",
        );
      }
      result = result.replaceAll(rule.find, () => rule.text);
    }
    return result;
  }
  // Only presentation strings are changed; the original payload retains any trusted controls.
  return { ...(walk(original) as MessageCreateOptions), allowedMentions };
}

export function withoutInteractiveComponents(
  message: MessageCreateOptions,
): MessageCreateOptions {
  function prune(nodes: readonly unknown[]): unknown[] {
    return nodes.flatMap((node) => {
      if (!isRecord(node) || "custom_id" in node) return [];
      if (Array.isArray(node.components)) {
        const components = prune(node.components);
        return components.length ? [{ ...node, components }] : [];
      }
      return [node];
    });
  }
  return {
    ...message,
    ...(message.components
      ? {
          components: prune(message.components) as NonNullable<
            MessageCreateOptions["components"]
          >,
        }
      : {}),
  };
}

export function validatePreviousPresentation(message: MessageCreateOptions): void {
  validateStatic(withoutInteractiveComponents(message));
}

function trustedInteractiveRows(
  components: MessageCreateOptions["components"],
): NonNullable<MessageCreateOptions["components"]> {
  if (!components) return [];
  // Existing interactive controls are attached by code, not editable template data.
  return components.flatMap((node) => {
    if (
      !isRecord(node) ||
      node.type !== ComponentType.ActionRow ||
      !Array.isArray(node.components)
    )
      return [];
    const controls = (node.components as unknown[]).filter(
      (child) => isRecord(child) && "custom_id" in child,
    );
    return controls.length ? [{ ...node, components: controls }] : [];
  });
}

function countComponents(nodes: readonly unknown[]): number {
  return nodes.reduce<number>((total, node) => {
    if (!isRecord(node)) return total;
    return (
      total +
      1 +
      (Array.isArray(node.components) ? countComponents(node.components) : 0) +
      (node.accessory ? countComponents([node.accessory]) : 0)
    );
  }, 0);
}

function validateStatic(raw: object): MessageCreateOptions {
  try {
    const checked = parseAnnouncementMessage(JSON.stringify(raw));
    const parsed = dmDeliveryJobSchema.shape.message.parse({
      content: checked.content,
      embeds: checked.embeds,
      components: checked.components,
      ...(checked.flags === MessageFlags.IsComponentsV2
        ? { flags: MessageFlags.IsComponentsV2 }
        : {}),
      allowedMentions,
    });
    return {
      ...(parsed.content === undefined ? {} : { content: parsed.content }),
      ...(parsed.embeds?.length ? { embeds: parsed.embeds as APIEmbed[] } : {}),
      ...(parsed.components?.length
        ? { components: parsed.components as APIMessageTopLevelComponent[] }
        : {}),
      ...(parsed.flags === undefined ? {} : { flags: parsed.flags }),
      allowedMentions,
    };
  } catch (error) {
    throw new TemplateRenderError(
      error instanceof Error
        ? error.message.replace(/announcement/giu, "message")
        : "Invalid Discord message layout.",
    );
  }
}

function exists(value: TemplateValue | undefined): boolean {
  if (typeof value === "string") return Boolean(value.trim());
  if (Array.isArray(value)) return value.length !== 0;
  return value !== undefined;
}

function textNode(content: string): RawNode[] {
  return content ? [{ type: ComponentType.TextDisplay, content }] : [];
}

function collectionRows(
  value: TemplateValue | undefined,
): readonly Record<string, Scalar | undefined>[] {
  return Array.isArray(value)
    ? (value as readonly Record<string, Scalar | undefined>[])
    : [];
}

function separatorNode(large: boolean, divider: boolean): RawNode {
  return { type: ComponentType.Separator, divider, spacing: large ? 2 : 1 };
}

function thumbnailNode(url: string | undefined, alt: string): RawNode | undefined {
  return url
    ? { type: ComponentType.Thumbnail, media: { url }, ...altDescription(alt) }
    : undefined;
}

function sectionNode(content: string, accessory: RawNode | undefined): RawNode[] {
  const components = textNode(content);
  return components.length && accessory
    ? [{ type: ComponentType.Section, components, accessory }]
    : components;
}

function altDescription(description: string): { description?: string } {
  return description ? { description } : {};
}

function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Error descriptions deliberately do not include a payload URL.
  }
  throw new TemplateRenderError(
    "Links and images need a valid HTTP(S) URL without credentials.",
  );
}

function display(value: TemplateValue | undefined, kind?: TemplateField["kind"]): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value !== "string") return "";
  if (kind === "formatted") return value;
  if (kind === "timestamp") return formatDiscordDateTime(value)?.split(" (")[0] ?? "";
  return escapeMarkdown(
    value
      .slice(0, 3_000)
      .replace(/@/gu, "@\u200b")
      .replace(/<(?=[#:@])/gu, "<\u200b"),
    {
      maskedLink: true,
      heading: true,
      bulletedList: true,
      numberedList: true,
    },
  );
}
