import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  activeNginxFiles,
  backupSqlite,
  buildUpgradeEnvironments,
  planNginxUpgrade,
  systemdEnvironment,
} from "./upgrade-config.mjs";

const host = "bot.fullparty.gg";
const site = {
  path: "/etc/nginx/sites-available/fullparty",
  source: `# A closing brace in a comment must not end the HTTPS block. }
server { listen 80; server_name ${host}; return 301 https://$host$request_uri; }
server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name ${host};
  ssl_certificate /etc/certificates/fullparty.pem;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header X-Example "quoted }; # value";
  }
}
server { listen 443 ssl; server_name other.example.test; }
`,
};

test("detects enabled sites without rejecting Certbot's external include files", () => {
  const dump = `# configuration file /etc/nginx/nginx.conf:\n# configuration file /etc/nginx/sites-enabled/fullparty:\n# configuration file /etc/letsencrypt/options-ssl-nginx.conf:\n`;
  const resolve = (path) => path.replace("/sites-enabled/", "/sites-available/");
  assert.deepEqual(activeNginxFiles(dump, "", resolve), [
    "/etc/nginx/nginx.conf",
    site.path,
  ]);
  assert.deepEqual(activeNginxFiles(dump, site.path, resolve), [site.path]);
  assert.throws(
    () => activeNginxFiles(dump, "/etc/nginx/unused", resolve),
    /must be active/u,
  );
});

test("adds only the admin and private endpoint routes to the exact HTTPS host", () => {
  const { path, candidate } = planNginxUpgrade([site], host);
  assert.equal(path, site.path);
  assert.match(candidate, /listen 80;.*return 301 https:\/\/\$host\$request_uri;/u);
  assert.match(candidate, /ssl_certificate \/etc\/certificates\/fullparty\.pem;/u);
  assert.match(candidate, /proxy_pass http:\/\/127\.0\.0\.1:3000;/u);
  assert.match(
    candidate,
    /location \^~ \/admin\/ \{\s+proxy_pass http:\/\/127\.0\.0\.1:3001;/u,
  );
  assert.match(candidate, /location = \/ready \{ return 404; \}/u);
  assert.match(candidate, /location = \/rpc \{ return 404; \}/u);
  assert.match(
    candidate,
    /\n\}\nserver \{ listen 443 ssl; server_name other\.example\.test; \}\n$/u,
  );
});

test("fails closed on absent, conflicting or ambiguous nginx routing", () => {
  assert.throws(() => planNginxUpgrade([site], "not-here.example.test"), /found 0/u);
  assert.throws(
    () => planNginxUpgrade([site, { ...site, path: "/etc/nginx/duplicate" }], host),
    /found 2/u,
  );
  const once = planNginxUpgrade([site], host).candidate;
  assert.throws(
    () => planNginxUpgrade([{ ...site, source: once }], host),
    /already has an admin/u,
  );
  assert.throws(
    () =>
      planNginxUpgrade(
        [{ ...site, source: `server { listen 443 ssl; server_name ${host};` }],
        host,
      ),
    /Incomplete/u,
  );
});

test("isolates migrated credentials and preserves existing pacing and retention", () => {
  const legacy = {
    DISCORD_TOKEN: '"fixture\\token$with`characters',
    FULLPARTY_API_TOKEN: "fixture-api-token",
    USER_DM_RATE_LIMIT_COUNT: "2",
    USER_DM_RATE_LIMIT_WINDOW_MS: "300000",
    RUNTIME_LOG_RETENTION_DAYS: "45",
    DATABASE_PATH: "/opt/legacy/data/db.sqlite",
    ADMIN_API_TOKEN: "retired-token",
    ADMIN_BOT_BRIDGE_SECRET: "retired-bridge-secret",
  };
  const result = buildUpgradeEnvironments(
    legacy,
    Object.keys(legacy),
    "123456789012345678",
    "new-bridge",
    "new-mfa",
  );
  assert.equal(result.bot.DISCORD_TOKEN, legacy.DISCORD_TOKEN);
  assert.equal(result.bot.USER_DM_RATE_LIMIT_COUNT, "2");
  assert.equal(result.bot.USER_DM_RATE_LIMIT_WINDOW_MS, "300000");
  assert.equal(result.bot.DEV_JSON_ENABLED, "false");
  assert.equal(result.shared.RUNTIME_LOG_RETENTION_DAYS, "45");
  assert.equal(
    result.shared.DATABASE_PATH,
    "/var/lib/fullparty/shared/fullparty-discord-bot.sqlite",
  );
  assert.equal(result.shared.ADMIN_BOT_BRIDGE_SECRET, "new-bridge");
  assert.equal(result.admin.ADMIN_MFA_KEY, "new-mfa");
  assert.doesNotMatch(JSON.stringify(result), /retired-|\/opt\/legacy/u);
  assert.doesNotMatch(
    systemdEnvironment(result.admin) + systemdEnvironment(result.shared),
    /DISCORD_TOKEN|FULLPARTY_API_TOKEN/u,
  );
  assert.equal(
    systemdEnvironment({ DISCORD_TOKEN: legacy.DISCORD_TOKEN }),
    'DISCORD_TOKEN="\\"fixture\\\\token\\$with\\`characters"\n',
  );
  assert.throws(
    () => systemdEnvironment({ DISCORD_TOKEN: "unexpected\nsecond=line" }),
    /Unsupported environment value for DISCORD_TOKEN/u,
  );
});

test("backs up committed WAL state without modifying the original database", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fullparty-upgrade-test-"));
  const source = join(directory, "legacy.sqlite");
  const destination = join(directory, "backup.sqlite");
  const writer = new DatabaseSync(source);
  try {
    writer.exec(
      "PRAGMA journal_mode = WAL; CREATE TABLE pending (id INTEGER PRIMARY KEY); INSERT INTO pending VALUES (42)",
    );
    await backupSqlite(source, destination);
    const snapshot = new DatabaseSync(destination, { readOnly: true });
    try {
      assert.equal(snapshot.prepare("SELECT id FROM pending").get().id, 42);
    } finally {
      snapshot.close();
    }
    assert.equal(writer.prepare("SELECT id FROM pending").get().id, 42);
  } finally {
    writer.close();
    rmSync(directory, { force: true, recursive: true });
  }
});
