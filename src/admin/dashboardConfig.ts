import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { botBridgePortSchema, botBridgeSecretSchema } from "./botBridgeContracts.js";

const configSchema = z.object({
  DATABASE_PATH: z.string().min(1).default("data/fullparty-discord-bot.sqlite"),
  ADMIN_ACCESS_DATABASE_PATH: z.string().min(1).default("data/admin/access.sqlite"),
  ADMIN_ORIGIN: z.url().default("http://127.0.0.1:3001"),
  ADMIN_HTTP_PORT: botBridgePortSchema.default(3001),
  ADMIN_BOT_BRIDGE_PORT: botBridgePortSchema.default(3002),
  ADMIN_BOT_BRIDGE_SECRET: botBridgeSecretSchema,
  ADMIN_MFA_KEY: botBridgeSecretSchema,
  ADMIN_SYSTEMD_RESTART_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  ADMIN_BUILD_REVISION: z.string().max(80).optional(),
  RUNTIME_LOG_DIRECTORY: z.string().min(1).default("data/runtime-logs"),
  RUNTIME_LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
});

export function parseDashboardConfig(environment = process.env) {
  return configSchema.parse(environment);
}

export function openAdminAccessDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path);
  try {
    database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
