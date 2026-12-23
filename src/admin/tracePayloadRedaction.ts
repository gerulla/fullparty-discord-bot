import type { ActivityPayloadSource } from "@fullparty/admin/contracts";

const redacted = "[Redacted]";
const secretKeys =
  /(?:token|secret|password|passphrase|passcode|credential|authorization|cookie|signature|apikey|privatekey|enrollment|verificationcode|inviteurl|extrasteps|signedurl)/iu;
const exactPrivateKeys = new Set([
  "code",
  "pin",
  "otp",
  "mfa",
  "headers",
  "nonce",
  "files",
  "attachments",
]);
const messageTextKeys = new Set([
  "content",
  "description",
  "text",
  "title",
  "name",
  "label",
  "value",
  "url",
  "iconurl",
  "proxyurl",
  "placeholder",
  "customid",
]);
const inlineSecret =
  /(\b(?:token|secret|password|passcode|authorization|cookie|signature|api[_ -]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/giu;
const privatePath =
  /\/(?:webhooks|interactions|invite|reset-password|pair|activate)(?:\/|$)/iu;

export function sanitizeTraceText(value: string): string {
  return value
    .replace(/https?:\/\/[^\s"'<>]+/giu, (candidate) => {
      try {
        const url = new URL(candidate);
        if (
          url.username ||
          url.password ||
          url.hostname.toLowerCase() === "discord.gg" ||
          privatePath.test(url.pathname)
        )
          return "[Private URL omitted]";
        return url.origin + url.pathname;
      } catch {
        return "[URL omitted]";
      }
    })
    .replace(
      /\b(?:Bearer\s+[A-Za-z0-9._~+/-]+|Bot\s+[A-Za-z0-9._~+/-]{12,})/gu,
      "[Authorization omitted]",
    )
    .replace(
      /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{24,}\b/gu,
      "[Credential omitted]",
    )
    .replace(inlineSecret, "$1[Redacted]")
    .replace(/\b[A-Z0-9]{8}-[A-Z0-9]{8}\b/gu, "[Link code omitted]");
}

export function serializeTracePayload(
  source: ActivityPayloadSource,
  value: unknown,
): string {
  const maskMessageText = source === "discord_dm" || source === "discord_channel";
  const json: unknown = JSON.stringify(value, (key: string, field: unknown): unknown => {
    const canonical = key.toLowerCase().replace(/[^a-z0-9]/gu, "");
    if (
      secretKeys.test(canonical) ||
      exactPrivateKeys.has(canonical) ||
      (maskMessageText && messageTextKeys.has(canonical))
    )
      return redacted;
    if (
      canonical === "joininginstructions" &&
      typeof field === "object" &&
      field !== null &&
      !Array.isArray(field)
    ) {
      return Object.fromEntries(
        Object.entries(field as Record<string, unknown>).map(([fieldName, item]) => [
          fieldName,
          fieldName.toLowerCase() === "channel" ? redacted : item,
        ]),
      );
    }
    if (typeof field === "string") {
      if (canonical.endsWith("url") && field.startsWith("/")) {
        if (field.startsWith("//")) return sanitizeTraceText(`https:${field}`);
        const path = field.split(/[?#]/u, 1)[0] ?? "";
        return privatePath.test(path) ? "[Private URL omitted]" : path;
      }
      return sanitizeTraceText(field);
    }
    if (typeof field === "bigint") return field.toString();
    return field;
  });
  return typeof json === "string" ? json : "null";
}
