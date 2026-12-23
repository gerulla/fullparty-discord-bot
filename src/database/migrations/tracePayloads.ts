import type { DatabaseSync } from "node:sqlite";

export function tracePayloads(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE trace_payloads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id TEXT NOT NULL,
      captured_at INTEGER NOT NULL,
      source TEXT NOT NULL,
      label TEXT NOT NULL,
      payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
      byte_count INTEGER NOT NULL,
      truncated INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX trace_payloads_trace ON trace_payloads (trace_id, id);
    CREATE INDEX trace_payloads_expiry ON trace_payloads (captured_at);
  `);
}
