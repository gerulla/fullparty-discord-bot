import { MessageFlags } from "discord.js";

import { parseJsonPreview, PreviewInputError } from "../dev/jsonPreview.js";
import { dmDeliveryJobSchema } from "../dm/deliveryTypes.js";
import { HttpError } from "../http/httpError.js";
import { isRecord } from "../lib/valueReaders.js";

const maximumJsonBytes = 100_000;

/** Build a static Discord REST payload, never a discord.js file/download request. */
export function parseAnnouncementMessage(input: string): Record<string, unknown> {
  if (Buffer.byteLength(input, "utf8") > maximumJsonBytes) {
    invalid("Announcement JSON must be no larger than 100 KB.");
  }

  let preview: Record<string, unknown>;
  try {
    preview = parseJsonPreview(input);
  } catch (error) {
    if (error instanceof PreviewInputError) invalid(error.message);
    throw error;
  }
  if (preview.poll !== undefined) {
    invalid("Announcements support text, embeds and static components, not polls.");
  }
  rejectInteractiveControls(preview.components);

  const v2 =
    preview.flags === MessageFlags.IsComponentsV2 ||
    (typeof preview.flags === "number" &&
      (preview.flags & MessageFlags.IsComponentsV2) !== 0);
  // Select known fields before schema validation: destinations, nonces, TTS and
  // user-supplied mention permissions must never reach Discord.
  const result = dmDeliveryJobSchema.shape.message.safeParse({
    ...(preview.content !== undefined ? { content: preview.content } : {}),
    ...(preview.embeds !== undefined ? { embeds: preview.embeds } : {}),
    ...(preview.components !== undefined ? { components: preview.components } : {}),
    ...(v2 ? { flags: MessageFlags.IsComponentsV2 } : {}),
  });
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.length ? issue.path.join(".") : "message";
    invalid(
      `Invalid announcement at ${path}: ${issue?.message ?? "invalid layout"}. Use static text, embeds, media, separators and link buttons; containers cannot be nested.`,
    );
  }

  const message = result.data;
  if (
    !message.content?.trim() &&
    !message.embeds?.length &&
    !message.components?.length
  ) {
    invalid("The announcement is empty. Include text, an embed or components.");
  }
  validateEmbeds(message.embeds ?? []);
  const totals = { components: 0, text: 0 };
  for (const component of message.components ?? []) {
    validateComponent(component, totals);
  }
  if (totals.components > 40)
    invalid("A message can contain at most 40 components, including nested components.");
  if (totals.text > 4000)
    invalid("Components V2 text must total no more than 4,000 characters.");
  if (!v2 && (message.components?.length ?? 0) > 5) {
    invalid("A classic message can contain at most 5 button rows.");
  }

  return {
    ...message,
    flags: v2 ? MessageFlags.IsComponentsV2 : 0,
    allowed_mentions: { parse: [], replied_user: false },
  };
}

function invalid(message: string): never {
  throw new HttpError(400, "invalid_announcement", message);
}

function rejectInteractiveControls(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(rejectInteractiveControls);
  } else if (isRecord(value)) {
    if (value.custom_id !== undefined) {
      invalid(
        "Announcement buttons must be links. Interactive buttons and menus are not supported.",
      );
    }
    rejectInteractiveControls(value.components);
    rejectInteractiveControls(value.accessory);
  }
}

function validateUrl(value: unknown, label: string, maximumLength = 2048): void {
  if (typeof value !== "string" || value.length > maximumLength) {
    invalid(
      `${label} must be an HTTP or HTTPS URL of at most ${maximumLength.toLocaleString("en-US")} characters.`,
    );
  }
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      invalid(`${label} must use HTTP or HTTPS without embedded credentials.`);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    invalid(`${label} must be a valid HTTP or HTTPS URL.`);
  }
}

function validateComponent(
  component: Record<string, unknown>,
  totals: { components: number; text: number },
): void {
  totals.components += 1;
  if (component.type === 10 && typeof component.content === "string") {
    totals.text += component.content.length;
  }
  if (component.type === 2) {
    validateUrl(component.url, "Button URL", 512);
    if (
      typeof component.label === "string" &&
      (component.label.length < 1 || component.label.length > 80)
    ) {
      invalid("Button labels must contain between 1 and 80 characters.");
    }
    const emoji = isRecord(component.emoji) ? component.emoji : undefined;
    if (!component.label && !emoji?.id && !emoji?.name) {
      invalid("Link buttons need a label or an emoji.");
    }
    if (
      emoji?.id !== undefined &&
      (typeof emoji.id !== "string" || !/^\d{17,20}$/u.test(emoji.id))
    ) {
      invalid("Custom emoji IDs must be Discord snowflake IDs.");
    }
  }
  if (isRecord(component.media)) validateUrl(component.media.url, "Media URL");
  if (Array.isArray(component.items)) {
    for (const item of component.items) {
      if (isRecord(item) && isRecord(item.media))
        validateUrl(item.media.url, "Media URL");
    }
  }
  if (Array.isArray(component.components)) {
    for (const child of component.components) {
      if (isRecord(child)) validateComponent(child, totals);
    }
  }
  if (isRecord(component.accessory)) validateComponent(component.accessory, totals);
}

type Embed = NonNullable<
  ReturnType<typeof dmDeliveryJobSchema.shape.message.parse>["embeds"]
>[number];

function validateEmbeds(embeds: Embed[]): void {
  let totalText = 0;
  function text(value: string | undefined, limit: number, label: string): void {
    if (value === undefined) return;
    if (value.length > limit)
      invalid(
        `${label} must be no longer than ${limit.toLocaleString("en-US")} characters.`,
      );
    totalText += value.length;
  }
  for (const embed of embeds) {
    if (
      !embed.title?.trim() &&
      !embed.description?.trim() &&
      !embed.author?.name.trim() &&
      !embed.footer?.text.trim() &&
      !embed.fields?.length &&
      !embed.image &&
      !embed.thumbnail
    ) {
      invalid("Each embed needs visible text or an image.");
    }
    text(embed.title, 256, "Embed title");
    text(embed.description, 4096, "Embed description");
    text(embed.footer?.text, 2048, "Embed footer");
    text(embed.author?.name, 256, "Embed author");
    if ((embed.fields?.length ?? 0) > 25)
      invalid("Each embed can contain at most 25 fields.");
    for (const field of embed.fields ?? []) {
      if (!field.name.trim() || !field.value.trim()) {
        invalid("Embed field names and values cannot be empty.");
      }
      text(field.name, 256, "Embed field name");
      text(field.value, 1024, "Embed field value");
    }
    if (embed.color !== undefined && (embed.color < 0 || embed.color > 0xffffff)) {
      invalid("Embed colors must be between 0 and 16777215.");
    }
    if (embed.timestamp !== undefined && !Number.isFinite(Date.parse(embed.timestamp))) {
      invalid("Embed timestamps must be valid dates.");
    }
    for (const url of [
      embed.url,
      embed.image?.url,
      embed.thumbnail?.url,
      embed.footer?.icon_url,
      embed.author?.url,
      embed.author?.icon_url,
    ]) {
      if (url !== undefined) validateUrl(url, "Embed URL");
    }
  }
  if (totalText > 6000)
    invalid("Text across all embeds must total no more than 6,000 characters.");
}
