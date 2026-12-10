export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as unknown[]).map(object) : [];
}

export function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function accent(value: unknown): string | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 0xffffff
    ? `#${value.toString(16).padStart(6, "0")}`
    : undefined;
}
