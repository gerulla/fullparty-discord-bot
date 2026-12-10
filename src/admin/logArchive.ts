import { open, readdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { consoleLevelSchema } from "@fullparty/admin/schemas";
import type {
  ConsoleEntry,
  ConsolePage,
  OperationalConfiguration,
} from "@fullparty/admin/contracts";
import { z } from "zod";

const filePattern = /^fullparty-discord-bot-console-(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const maxScanBytes = 2 * 1024 * 1024;
const maxLineBytes = 32 * 1024;
const positionSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}:[0-9]{1,14}$/u);

export const logQuerySchema = z
  .object({
    level: consoleLevelSchema.optional(),
    q: z.string().trim().max(120).optional(),
    guild: z
      .string()
      .regex(/^[1-9][0-9]{16,19}$/u)
      .optional(),
    from: z.iso.date().optional(),
    through: z.iso.date().optional(),
    before: positionSchema.optional(),
    after: positionSchema.optional(),
    limit: z.coerce.number().int().min(1).max(250).default(100),
  })
  .refine(
    (value) =>
      !(value.before && value.after) &&
      (!value.from || !value.through || value.from <= value.through),
  );

type LogQuery = z.infer<typeof logQuerySchema>;

const rowSchema = z.object({
  timestamp: z.iso.datetime({ offset: true }),
  level: consoleLevelSchema,
  message: z.string(),
});

const eventSchema = z.object({
  level: consoleLevelSchema,
  message: z.string(),
  meta: z.record(z.string(), z.unknown()).optional(),
  traceId: z.uuid().optional(),
});

export class RuntimeLogArchive {
  private storageReport:
    | { until: number; value: Promise<OperationalConfiguration["storage"]> }
    | undefined;
  public constructor(
    private readonly directory: string,
    private readonly retentionDays: number,
    private readonly now: () => number = Date.now,
  ) {}

  public storage(): Promise<OperationalConfiguration["storage"]> {
    if (!this.storageReport || this.storageReport.until <= this.now()) {
      this.storageReport = {
        until: this.now() + 30_000,
        value: this.readStorage(),
      };
    }
    return this.storageReport.value;
  }

  private async readStorage(): Promise<OperationalConfiguration["storage"]> {
    const [archive, space] = await Promise.all([
      this.files({ limit: 1 })
        .then(async (files) => {
          const sizes = await Promise.all(
            files.map(async ({ name }) => {
              const record = await stat(join(this.directory, name)).catch(
                (error: unknown) => {
                  if (missing(error)) return undefined;
                  throw error;
                },
              );
              return record?.size ?? 0;
            }),
          );
          return {
            archiveFiles: files.length,
            archiveBytes: sizes.reduce((a, b) => a + b, 0),
          };
        })
        .catch(() => ({ archiveFiles: null, archiveBytes: null })),
      statfs(this.directory)
        .then(({ bavail, bsize }) => Math.max(0, bavail * bsize))
        .catch(() => null),
    ]);
    return { retentionDays: this.retentionDays, ...archive, volumeFreeBytes: space };
  }

  public async read(query: LogQuery): Promise<ConsolePage> {
    const files = await this.files(query);
    const entries: ConsoleEntry[] = [];
    const before = query.before?.split(":");
    const after = query.after?.split(":");
    let remaining = maxScanBytes;
    let older: string | null = null;
    let head: string | null = null;
    let missed = false;
    for (const [fileIndex, file] of files.entries()) {
      if (before?.[0] && file.day > before[0]) continue;
      if (after?.[0] && file.day < after[0]) break;
      const handle = await open(join(this.directory, file.name), "r").catch(
        (error: unknown) => {
          if (missing(error)) return undefined;
          throw error;
        },
      );
      if (!handle) continue;
      try {
        const { size } = await handle.stat();
        const end = before?.[0] === file.day ? Math.min(Number(before[1]), size) : size;
        const floor = after?.[0] === file.day ? Math.min(Number(after[1]), end) : 0;
        if (end <= floor) {
          if (after?.[0] === file.day) head ??= `${file.day}:${String(end)}`;
          continue;
        }
        const start = Math.max(floor, end - remaining);
        const bytes = Buffer.alloc(end - start);
        const read = await handle.read(bytes, 0, bytes.length, start);
        const data = bytes.subarray(0, read.bytesRead);
        remaining -= read.bytesRead;
        // A concurrent append may end in a partial row. Advance only through complete lines.
        const newline = data.lastIndexOf(10);
        if (newline >= 0) head ??= `${file.day}:${String(start + newline + 1)}`;
        let boundary = newline;
        while (boundary >= 0) {
          const previous = boundary > 0 ? data.lastIndexOf(10, boundary - 1) : -1;
          if (previous < 0 && start > floor) break;
          const lineStart = previous + 1;
          const id = `${file.day}:${String(start + lineStart)}`;
          if (boundary - lineStart <= maxLineBytes) {
            const entry = parseEntry(data.toString("utf8", lineStart, boundary), id);
            if (entry && matches(entry, query)) entries.push(entry);
          }
          boundary = previous;
          if (entries.length >= query.limit) {
            if (start + lineStart > floor || fileIndex < files.length - 1) older = id;
            if (after && older) missed = true;
            break;
          }
        }
        if (entries.length >= query.limit) break;
        if (start > floor) {
          // Resume at the unscanned row boundary if this scan reached its byte budget.
          older = `${file.day}:${String(start + Math.max(0, boundary + 1))}`;
          missed = Boolean(after);
          break;
        }
        if (remaining <= 0) {
          const following = files[fileIndex + 1];
          if (following) {
            older = `${following.day}:99999999999999`;
            missed = Boolean(after);
          }
          break;
        }
      } finally {
        await handle.close();
      }
    }
    return {
      entries,
      older: !query.after || missed ? older : null,
      head: head ?? query.after ?? null,
      missed,
      retentionDays: this.retentionDays,
    };
  }

  private async files(query: LogQuery) {
    const cutoff = new Date(this.now());
    cutoff.setUTCDate(cutoff.getUTCDate() - this.retentionDays + 1);
    const earliest = cutoff.toISOString().slice(0, 10);
    const names = await readdir(this.directory, { withFileTypes: true }).catch(
      (error: unknown) => {
        if (missing(error)) return [];
        throw error;
      },
    );
    return names
      .flatMap((entry) => {
        const day = entry.isFile() ? filePattern.exec(entry.name)?.[1] : undefined;
        return day &&
          day >= earliest &&
          (!query.from || day >= query.from) &&
          (!query.through || day <= query.through)
          ? [{ day, name: entry.name }]
          : [];
      })
      .sort((a, b) => b.day.localeCompare(a.day));
  }
}

function parseEntry(raw: string, id: string): ConsoleEntry | undefined {
  const row = rowSchema.safeParse(parseJson(raw));
  if (!row.success) return;
  const event = eventSchema.safeParse(parseJson(row.data.message));
  const context: ConsoleEntry["context"] = {};
  const extra = event.success ? event.data.meta : undefined;
  if (event.success && event.data.traceId) context.traceId = event.data.traceId;
  for (const key of [
    "guildId",
    "discordGuildId",
    "requestId",
    "eventType",
    "commandName",
    "errorCode",
    "source",
    "action",
    "runId",
  ]) {
    const value = extra?.[key];
    if (typeof value === "string" || typeof value === "number")
      context[key] = redact(String(value), 160);
  }
  const message = event.success ? event.data.message : row.data.message;
  return {
    id,
    timestamp: row.data.timestamp,
    level: event.success ? event.data.level : row.data.level,
    source: "bot",
    message: redact(message, 4_000),
    context,
  };
}

function redact(value: string, limit: number): string {
  if (
    /\b(?:requestBody|rawBody|webhook payload|message payload|verification code|joining_instructions|party_finder)\b/iu.test(
      value,
    )
  ) {
    return "[Sensitive message detail omitted]";
  }
  return value
    .replace(
      /\b(?:https?:\/\/)?(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/[^\s"']+\/webhooks\/[^\s"']+/giu,
      "[Discord webhook URL omitted]",
    )
    .replace(
      /https?:\/\/(?:discord\.gg\/|discord\.com\/invite\/)[^\s"';,<>]+/giu,
      "[Discord invite omitted]",
    )
    .replace(/\b(?:Bearer|Bot)\s+[A-Za-z0-9._~+/-]{16,}/gu, "[Authorization omitted]")
    .replace(
      /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{24,}\b/gu,
      "[Credential omitted]",
    )
    .replace(
      /(["']?(?:[a-z0-9_.-]*token|[a-z0-9_.-]*secret|password|authorization|set-cookie|cookie|signature)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/giu,
      "$1[Redacted]",
    )
    .slice(0, limit);
}

function matches(entry: ConsoleEntry, query: LogQuery): boolean {
  if (query.level && entry.level !== query.level) return false;
  if (
    query.guild &&
    ![entry.context.discordGuildId, entry.context.guildId].includes(query.guild)
  )
    return false;
  if (!query.q) return true;
  const needle = query.q.toLowerCase();
  return [entry.message, ...Object.values(entry.context)].some((value) =>
    value.toLowerCase().includes(needle),
  );
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
