import { readFile } from "node:fs/promises";
import { z } from "zod";

export async function readApplicationVersion(file: URL): Promise<string> {
  const raw: unknown = JSON.parse(await readFile(file, "utf8")) as unknown;
  return z.object({ version: z.string().min(1) }).parse(raw).version;
}

export async function readReleaseRevision(file: URL): Promise<string | null> {
  const content = await readFile(file, "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  return content === null
    ? null
    : z
        .string()
        .regex(/^[a-f0-9]{40}$/u)
        .parse(content.trim());
}
