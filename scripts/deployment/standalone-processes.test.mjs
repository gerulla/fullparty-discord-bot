import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { AdminAccessStore, hashAdminPassword } from "@fullparty/admin";
import { verifyAdminPassword } from "../../admin/dist/server/access/secrets.js";

const rootId = "234567890123456789";
const rootPassword = "fixture-initial-password";
const nextPassword = "fixture-recovery-password";
const staffPassword = "fixture-staff-password";
const script = (name) => fileURLToPath(new URL(`../../dist/${name}`, import.meta.url));

async function listen(server, port = 0) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function close(server) {
  if (!server?.listening) return;
  const stopped = once(server, "close");
  server.close();
  server.closeAllConnections();
  await stopped;
}

async function waitFor(description, run, ready, limit = 12_000) {
  const deadline = Date.now() + limit;
  let observed;
  do {
    try {
      observed = await run();
      if (ready(observed)) return observed;
    } catch (error) {
      observed = error instanceof Error ? error.message : "request failed";
    }
    await delay(120);
  } while (Date.now() < deadline);
  assert.fail(`${description} wasn't reached: ${JSON.stringify(observed)}`);
}

async function legacyDatabase(path) {
  const db = new DatabaseSync(path);
  try {
    // Frozen order from the last single-service release.
    const migrations = [
      ["guildSettings", "guildSettings"],
      ["runRoles", "runRoles"],
      ["automationQueue", "automationQueue"],
      ["memberCache", "memberCache"],
      ["failures", "failures"],
      ["dmQueue", "dmQueue"],
      ["guildSchedule", "guildSchedule"],
      ["notificationDeliveryDedup", "notificationDeliveryDedup"],
      ["dmRetries", "dmRetries"],
      ["guildGroupSlug", "guildGroupSlug"],
      ["guildScheduleModes", "guildScheduleModes"],
      ["guildScheduleFormat", "guildScheduleFormat"],
      ["dmDeliveryNonce", "dmDeliveryNonce"],
      ["announcements", "announcements"],
    ];
    db.exec(
      "PRAGMA journal_mode = WAL; CREATE TABLE bot_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
    );
    for (const [index, [file, name]] of migrations.entries()) {
      const { [name]: apply } = await import(
        new URL(`../../dist/database/migrations/${file}.js`, import.meta.url)
      );
      apply(db);
      db.prepare("INSERT INTO bot_schema_migrations VALUES (?, ?)").run(
        index + 1,
        new Date().toISOString(),
      );
    }
    db.prepare(
      "INSERT INTO guild_settings (guild_id, group_slug, linked_at) VALUES (?, ?, ?)",
    ).run("345678901234567890", "rehearsal-guild", new Date().toISOString());
    db.prepare(
      "INSERT INTO user_dm_jobs (discord_user_id, queued_at, payload_json) VALUES (?, ?, ?)",
    ).run(
      rootId,
      Date.now(),
      JSON.stringify({ fixture: "preserve accepted job on upgrade" }),
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function cookie(response, name) {
  return response.headers
    .getSetCookie()
    .find((item) => item.startsWith(`${name}=`))
    ?.split(";")[0];
}

async function rehearseBusyDashboard(dataPath, logs, get) {
  const writer = new DatabaseSync(dataPath);
  const now = new Date();
  const guildId = "234567890123456789";
  const archive = join(
    logs,
    `fullparty-discord-bot-console-${now.toISOString().slice(0, 10)}.jsonl`,
  );
  const line = (message) =>
    JSON.stringify({ timestamp: now.toISOString(), level: "info", message }) + "\n";
  const timing = [];
  try {
    writer.exec("PRAGMA busy_timeout = 1000");
    assert.equal(writer.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    writer
      .prepare(
        `WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM seq WHERE n < 99999)
      INSERT INTO bot_events (occurred_at, event_type, request_id, discord_guild_id, status)
      SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?, '-' || (n * 25) || ' seconds'),
        CASE WHEN n % 17 = 0 THEN 'discord.guild.run_completed' ELSE 'discord.guild.run_reminder' END,
        'sample-' || n, CAST(234567890123456789 + n % 100 AS TEXT), 'accepted' FROM seq`,
      )
      .run(now.toISOString());
    appendFileSync(archive, line("background telemetry entry").repeat(15_000));
    async function read(path) {
      const start = performance.now();
      const reply = await get(`/admin/api/${path}`);
      assert.equal(reply.status, 200);
      const { data } = await reply.json();
      timing.push(performance.now() - start);
      return data;
    }
    const anchor = (await read("console?limit=1")).head;
    const record =
      writer.prepare(`INSERT INTO bot_events (occurred_at, event_type, request_id, discord_guild_id, status)
      VALUES (?, 'discord.guild.run_reminder', ?, ?, 'accepted')`);
    for (let i = 0; i < 6; i++) {
      writer.exec("BEGIN IMMEDIATE");
      try {
        for (let row = 0; row < 25; row++)
          record.run(now.toISOString(), `overlap-${i}-${row}`, guildId);
        const [metrics, events, delta] = await Promise.all([
          read("metrics"),
          read(`activity/events?guild=${guildId}&window=30d`),
          read(`console?after=${encodeURIComponent(anchor)}`),
        ]);
        // The dashboard sees a consistent committed snapshot without waiting for the writer.
        assert.ok(metrics.metrics.totals.events24h >= 3_400);
        assert.equal(metrics.metrics.trends.daily7d.length, 7);
        assert.equal(events.rows.length, 25);
        assert.equal(events.total, 1000 + i * 25);
        assert.equal(delta.entries.length, i);
        writer.exec("COMMIT");
      } catch (error) {
        writer.exec("ROLLBACK");
        throw error;
      }
      appendFileSync(archive, line(`fixture writer committed batch ${i + 1}`));
    }
    const final = await read(`activity/events?guild=${guildId}&q=overlap-&window=30d`);
    assert.equal(final.total, 150);
    assert.equal(
      (await read(`console?after=${encodeURIComponent(anchor)}`)).entries.length,
      6,
    );
    timing.sort((a, b) => a - b);
    const p95 = timing[Math.floor((timing.length - 1) * 0.95)];
    assert.ok(p95 < 2000, `Dashboard HTTP p95 exceeded 2 seconds (${p95.toFixed(1)} ms)`);
    console.log(
      `Dashboard HTTP p95: ${p95.toFixed(1)} ms (100,000 events, 15,000 log lines, active SQLite writer)`,
    );
  } finally {
    writer.close();
  }
}

test(
  "migrates a legacy SQLite backup and keeps the built dashboard online through bot failure and root recovery",
  { timeout: 40_000 },
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "fullparty-split-rehearsal-"));
    const logs = join(folder, "logs");
    mkdirSync(logs);
    const timestamp = new Date().toISOString();
    writeFileSync(
      join(logs, `fullparty-discord-bot-console-${timestamp.slice(0, 10)}.jsonl`),
      JSON.stringify({
        timestamp,
        level: "info",
        message: "Retained pre-upgrade bot log.",
      }) + "\n",
    );
    let mockBridge;
    let admin;
    let adminExit;
    try {
      const old = await legacyDatabase(join(folder, "legacy.sqlite"));
      const dataPath = join(folder, "split.sqlite");
      try {
        await backup(old, dataPath);
        assert.equal(
          old.prepare("SELECT COUNT(*) AS count FROM bot_schema_migrations").get().count,
          14,
        );
      } finally {
        old.close();
      }
      const accessPath = join(folder, "access.sqlite");
      const portHolder = createServer();
      const adminPort = await listen(portHolder);
      await close(portHolder);
      const inherited = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
          ["path", "systemroot", "windir", "temp", "tmp"].includes(key.toLowerCase()),
        ),
      );
      const env = {
        ...inherited,
        NODE_ENV: "production",
        DATABASE_PATH: dataPath,
        ADMIN_ACCESS_DATABASE_PATH: accessPath,
        ADMIN_ROOT_DISCORD_USER_ID: rootId,
        ADMIN_ORIGIN: `http://127.0.0.1:${adminPort}`,
        ADMIN_HTTP_PORT: String(adminPort),
        ADMIN_BOT_BRIDGE_SECRET: "fixture-bridge-only-recovery-secret-0000",
        ADMIN_MFA_KEY: "fixture-dashboard-mfa-only-secret-000000",
        ADMIN_SYSTEMD_RESTART_ENABLED: "false",
        RUNTIME_LOG_DIRECTORY: logs,
        RUNTIME_LOG_RETENTION_DAYS: "30",
        ADMIN_BUILD_REVISION: "local-mock-rehearsal",
      };
      const provision = (action, password) =>
        spawnSync(process.execPath, [script("application/dashboardRoot.js"), action], {
          cwd: folder,
          env,
          input: `${password}\n`,
          encoding: "utf8",
          timeout: 5_000,
        });
      const setup = provision("provision", rootPassword);
      assert.equal(setup.status, 0, setup.stderr);
      assert.equal(provision("provision", nextPassword).status, 1);
      const access = new DatabaseSync(accessPath);
      const accounts = new AdminAccessStore(access);
      try {
        const root = accounts.findCredentials("root").account;
        const created = accounts.inviteStaff(root.id, "fixture-staff", Date.now());
        accounts.activateStaff(
          created.enrollment,
          await hashAdminPassword(staffPassword),
          Date.now(),
        );
      } finally {
        access.close();
      }

      let mfa;
      let currentInstance = randomUUID();
      let workerReady = true;
      const startBridge = (port) => {
        mockBridge = createServer((request, response) => {
          void (async () => {
            assert.equal(request.url, "/rpc");
            assert.equal(
              request.headers.authorization,
              `Bearer ${env.ADMIN_BOT_BRIDGE_SECRET}`,
            );
            const parts = [];
            for await (const chunk of request) parts.push(chunk);
            const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
            let data;
            if (body.action === "status") {
              data = {
                instanceId: currentInstance,
                startedAt: new Date().toISOString(),
                version: "fixture-bot",
                revision: env.ADMIN_BUILD_REVISION,
                ready: workerReady,
                dmQueues: [],
                health: {
                  checks: {},
                  timestamp,
                  status: "healthy",
                  ok: true,
                  uptime_seconds: 14,
                },
              };
            } else {
              assert.equal(body.action, "root-code");
              assert.equal(body.discordId, rootId);
              assert.match(body.code, /^\d{8}$/u);
              mfa = body.code;
              data = { delivered: true };
            }
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ data }));
          })().catch((error) => {
            response.destroy(error);
          });
        });
        return listen(mockBridge, port);
      };
      const bridgePort = await startBridge();
      env.ADMIN_BOT_BRIDGE_PORT = String(bridgePort);
      admin = spawn(process.execPath, [script("application/dashboard.js")], {
        cwd: folder,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      adminExit = once(admin, "exit");
      let output = "";
      admin.stdout.on("data", (chunk) => {
        output += chunk;
      });
      admin.stderr.on("data", (chunk) => {
        output += chunk;
      });
      const get = (path, session) =>
        fetch(env.ADMIN_ORIGIN + path, {
          headers: session ? { cookie: session } : undefined,
        });
      const post = (path, data, session) =>
        fetch(env.ADMIN_ORIGIN + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: env.ADMIN_ORIGIN,
            ...(session ? { cookie: session } : {}),
          },
          body: JSON.stringify(data),
        });
      const ready = await waitFor(
        "dashboard readiness",
        async () => {
          if (admin.exitCode !== null) assert.fail(output);
          return (await get("/ready")).json();
        },
        (response) => response.ready === true,
      );
      assert.equal(ready.revision, env.ADMIN_BUILD_REVISION);
      assert.equal((await get("/admin/")).status, 200);
      assert.equal((await get("/admin/api/metrics")).status, 401);
      assert.equal(
        (
          await fetch(env.ADMIN_ORIGIN + "/admin/api/metrics", {
            headers: { authorization: "Bearer retired-fixture-token-not-a-session" },
          })
        ).status,
        401,
      );

      const staff = await post("/admin/api/auth/sign-in", {
        username: "fixture-staff",
        password: staffPassword,
      });
      const staffSession = cookie(staff, "fullparty-admin");
      assert.ok(staffSession);
      assert.equal((await get("/admin/api/accounts", staffSession)).status, 403);
      await rehearseBusyDashboard(dataPath, logs, (path) => get(path, staffSession));
      assert.equal(
        (
          await post(
            "/admin/api/system/restart",
            { requestId: randomUUID(), confirm: true },
            staffSession,
          )
        ).status,
        403,
      );
      const root = await post("/admin/api/auth/sign-in", {
        username: "root",
        password: rootPassword,
      });
      assert.equal((await root.json()).data.status, "mfa_required");
      const challenge = cookie(root, "fullparty-challenge");
      assert.ok(challenge);
      assert.equal(cookie(root, "fullparty-admin"), undefined);
      assert.equal((await get("/admin/api/system", challenge)).status, 401);
      const verified = await post("/admin/api/auth/verify", { code: mfa }, challenge);
      const rootSession = cookie(verified, "fullparty-admin");
      assert.ok(rootSession);

      const system = async () =>
        (await (await get("/admin/api/system", staffSession)).json()).data;
      const before = await system();
      assert.equal(before.bot.state, "online");
      const audit = (await (await get("/admin/api/audit", rootSession)).json()).data;
      assert.ok(
        audit.some(
          ({ action, outcome }) => action === "account.list" && outcome === "denied",
        ),
      );
      assert.ok(
        audit.some(
          ({ action, outcome }) => action === "bot.restart" && outcome === "denied",
        ),
      );

      await close(mockBridge);
      // Missing credentials cause the genuine bot entry point to fail before any Discord login.
      const broken = spawnSync(process.execPath, [script("index.js")], {
        cwd: folder,
        env,
        encoding: "utf8",
        timeout: 5_000,
      });
      assert.equal(broken.status, 1, broken.stdout + broken.stderr);
      const offline = await waitFor(
        "bot offline",
        system,
        (snapshot) => snapshot.bot.state === "offline",
      );
      assert.deepEqual(offline.dashboard, before.dashboard);
      assert.equal((await get("/admin/api/auth/session", rootSession)).status, 200);
      const consolePage = await get("/admin/api/console?q=pre-upgrade", staffSession);
      assert.equal(
        (await consolePage.json()).data.entries[0].message,
        "Retained pre-upgrade bot log.",
      );
      const recovered = provision("recover", nextPassword);
      assert.equal(recovered.status, 0, recovered.stderr);
      assert.equal((await get("/admin/api/auth/session", rootSession)).status, 401);
      assert.equal((await get("/admin/api/auth/session", staffSession)).status, 200);
      const afterRecovery = new DatabaseSync(accessPath, { readOnly: true });
      try {
        const hash = afterRecovery
          .prepare("SELECT password_hash FROM dashboard_accounts WHERE role = 'root'")
          .get().password_hash;
        assert.equal(await verifyAdminPassword(nextPassword, hash), true);
        assert.equal(await verifyAdminPassword(rootPassword, hash), false);
      } finally {
        afterRecovery.close();
      }
      const migrated = new DatabaseSync(dataPath, { readOnly: true });
      try {
        assert.ok(
          migrated.prepare("SELECT COUNT(*) AS count FROM bot_schema_migrations").get()
            .count > 14,
        );
        assert.equal(
          migrated.prepare("SELECT group_slug FROM guild_settings").get().group_slug,
          "rehearsal-guild",
        );
        assert.equal(
          migrated.prepare("SELECT status FROM user_dm_jobs").get().status,
          "queued",
        );
      } finally {
        migrated.close();
      }

      workerReady = false;
      currentInstance = randomUUID();
      await startBridge(bridgePort);
      await waitFor(
        "bot starting",
        system,
        (snapshot) => snapshot.bot.state === "starting",
      );
      workerReady = true;
      const after = await waitFor(
        "new bot online",
        system,
        (snapshot) => snapshot.bot.state === "online",
      );
      assert.notEqual(after.bot.instanceId, before.bot.instanceId);
      assert.deepEqual(after.dashboard, before.dashboard);
    } finally {
      await close(mockBridge);
      if (admin && admin.exitCode === null && admin.signalCode === null) admin.kill();
      if (adminExit) await adminExit;
      const underTmp = relative(resolve(tmpdir()), resolve(folder));
      if (/^fullparty-split-rehearsal-[\w-]+$/u.test(underTmp))
        rmSync(folder, { recursive: true, force: true });
    }
  },
);
