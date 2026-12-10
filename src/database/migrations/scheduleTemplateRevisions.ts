import type { DatabaseSync } from "node:sqlite";
import { addColumnIfMissing } from "../migrationHelpers.js";

export function scheduleTemplateRevisions(database: DatabaseSync): void {
  addColumnIfMissing(
    database,
    "guild_schedule_refresh",
    "template_revisions_json",
    "TEXT",
  );
}
