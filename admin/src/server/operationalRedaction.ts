const privateField =
  /\b(?:requestBody|rawBody|(?:webhook|message)\s+payload|verification code|joining_instructions|party_finder|extra_steps|invite_url)\b/iu;
const secretAssignment =
  /(["']?(?:[a-z0-9_.-]*token|[a-z0-9_.-]*secret|password|authorization|set-cookie|cookie|signature|signed_url)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/giu;

export function sanitizeOperationalText(value: string, limit = 2_500): string {
  if (privateField.test(value)) return "[Private message detail omitted]";
  return value
    .replace(/https?:\/\/[^\s"'<>]+/giu, "[URL omitted]")
    .replace(/\b(?:Bearer|Bot)\s+[A-Za-z0-9._~+/-]{12,}/gu, "[Authorization omitted]")
    .replace(
      /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{24,}\b/gu,
      "[Credential omitted]",
    )
    .replace(secretAssignment, "$1[Redacted]")
    .slice(0, limit);
}
