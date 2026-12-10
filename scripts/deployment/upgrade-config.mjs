import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const adminRoutes = `
    # FullParty dashboard (managed by scripts/upgrade.sh)
    location = /admin { return 308 /admin/; }
    location ^~ /admin/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache off;
        client_max_body_size 256k;
    }
    location = /ready { return 404; }
    location = /rpc { return 404; }
`;

function nginxDirectives(source) {
  const lexer =
    /\s+|#[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[{};]|(?:\\[\s\S]|\$\{[^}]+\}|[^\s{};#"'\\])+/guy;
  const root = [];
  const stack = [root];
  let words = [];
  let offset = 0;
  while (offset < source.length) {
    const token = lexer.exec(source);
    if (!token) throw new Error("Unsupported nginx syntax; the site was not modified.");
    offset = lexer.lastIndex;
    const [value] = token;
    if (/^[#\s]/u.test(value)) continue;
    if (value === "}") {
      if (words.length || stack.length === 1) throw new Error("Unbalanced nginx block.");
      stack.pop();
      stack.at(-1).at(-1).end = token.index;
    } else if (value === ";" || value === "{") {
      if (!words.length) throw new Error("Incomplete nginx directive.");
      const directive = { words, ...(value === "{" ? { children: [] } : {}) };
      stack.at(-1).push(directive);
      if (directive.children) stack.push(directive.children);
      words = [];
    } else words.push(/^["']/u.test(value) ? value.slice(1, -1) : value);
  }
  if (stack.length !== 1 || words.length)
    throw new Error("Incomplete nginx configuration.");
  return root;
}

function httpsServers(directives, host) {
  return directives.flatMap(({ words, children, end }) => {
    if (words[0] === "http" && children) return httpsServers(children, host);
    if (words[0] !== "server" || !children) return [];
    const named = children.some(
      ({ words: [key, ...args] }) => key === "server_name" && args.includes(host),
    );
    const tls = children.some(
      ({ words: [key, address, ...args] }) =>
        key === "listen" && /^(?:.*:)?443$/u.test(address ?? "") && args.includes("ssl"),
    );
    return named && tls ? [{ children, end }] : [];
  });
}

export function planNginxUpgrade(sites, host) {
  const matches = sites
    .filter(({ source }) => source.includes(host))
    .flatMap(({ path, source }) =>
      httpsServers(nginxDirectives(source), host).map((server) => ({
        path,
        source,
        server,
      })),
    );
  if (matches.length !== 1) {
    throw new Error(
      `Expected one HTTPS server for ${host}; found ${String(matches.length)}. Use --nginx-site to identify the matching file.`,
    );
  }
  const [{ path, source, server }] = matches;
  if (
    server.children.some(
      ({ words: [key, ...args] }) =>
        key === "return" ||
        (key === "location" &&
          args.some((arg) => /^\/(?:admin|ready|rpc)(?:\/|$)/u.test(arg))),
    )
  ) {
    throw new Error(
      "The HTTPS server already has an admin/readiness route or a server-level redirect. Use the manual runbook for this nginx configuration.",
    );
  }
  return {
    path,
    candidate: `${source.slice(0, server.end)}${adminRoutes}${source.slice(server.end)}`,
  };
}

export function activeNginxFiles(configDump, chosenPath, resolvePath = realpathSync) {
  const paths = [
    ...new Set(
      [...configDump.matchAll(/^# configuration file (\/[^\n]+):\r?$/gmu)].map((match) =>
        resolvePath(match[1]),
      ),
    ),
  ].filter((path) => path.startsWith("/etc/nginx/"));
  if (!chosenPath) return paths;
  const selected = resolvePath(chosenPath);
  if (!paths.includes(selected)) {
    throw new Error("The nginx site must be active and live under /etc/nginx.");
  }
  return [selected];
}

export function systemdEnvironment(values) {
  return Object.entries(values)
    .map(([key, value]) => {
      if (
        !/^[A-Z_][A-Z_0-9]*$/u.test(key) ||
        typeof value !== "string" ||
        /[\0\r\n]/u.test(value)
      ) {
        throw new Error(
          `Unsupported environment value for ${key}; use the manual runbook.`,
        );
      }
      return `${key}="${value.replaceAll(/(["\\$`])/gu, "\\$1")}"\n`;
    })
    .join("");
}

export function buildUpgradeEnvironments(
  legacy,
  acceptedKeys,
  owner,
  bridgeSecret,
  mfaKey,
) {
  const bot = Object.fromEntries(
    acceptedKeys
      .filter((key) => Object.hasOwn(legacy, key))
      .map((key) => [key, legacy[key]]),
  );
  for (const key of [
    "ADMIN_API_TOKEN",
    "ADMIN_BOT_BRIDGE_SECRET",
    "ADMIN_BOT_BRIDGE_PORT",
    "DATABASE_PATH",
    "RUNTIME_LOG_DIRECTORY",
    "RUNTIME_LOG_RETENTION_DAYS",
  ])
    delete bot[key];
  Object.assign(bot, {
    NODE_ENV: "production",
    HTTP_HOST: "127.0.0.1",
    HTTP_PORT: "3000",
    DEV_JSON_ENABLED: "false",
    BOT_FAILURE_LOG_PATH: "/var/lib/fullparty/bot/fullparty-discord-bot-failures.jsonl",
    ADMIN_ROOT_DISCORD_USER_ID: owner,
  });
  return {
    bot,
    shared: {
      DATABASE_PATH: "/var/lib/fullparty/shared/fullparty-discord-bot.sqlite",
      RUNTIME_LOG_DIRECTORY: "/var/lib/fullparty/shared/runtime-logs",
      RUNTIME_LOG_RETENTION_DAYS: legacy.RUNTIME_LOG_RETENTION_DAYS || "30",
      ADMIN_BOT_BRIDGE_PORT: "3002",
      ADMIN_BOT_BRIDGE_SECRET: bridgeSecret,
    },
    admin: {
      ADMIN_ACCESS_DATABASE_PATH: "/var/lib/fullparty/admin/access.sqlite",
      ADMIN_ORIGIN: "https://bot.fullparty.gg",
      ADMIN_HTTP_PORT: "3001",
      ADMIN_MFA_KEY: mfaKey,
      ADMIN_SYSTEMD_RESTART_ENABLED: "true",
    },
  };
}

function prepareEnvironments(workDir, oldEnv, backupDir, enteredOwner) {
  const legacy = parseEnv(readFileSync(oldEnv, "utf8"));
  const owner =
    enteredOwner ||
    legacy.ADMIN_ROOT_DISCORD_USER_ID ||
    legacy.PAYLOAD_COMMAND_ALLOWED_USER_ID;
  if (!owner || !/^[1-9][0-9]{16,19}$/u.test(owner))
    throw new Error("A valid owner Discord user ID is required.");
  if (Number(legacy.HTTP_PORT ?? "3000") !== 3000)
    throw new Error(
      "The upgrade expects the existing bot to use port 3000. Use the manual runbook for other ports.",
    );
  for (const key of [
    "DISCORD_TOKEN",
    "DISCORD_CLIENT_ID",
    "FULLPARTY_API_BASE_URL",
    "FULLPARTY_WEBHOOK_SIGNING_SECRET",
  ]) {
    if (!legacy[key]?.trim()) throw new Error(`Missing ${key} in the existing .env.`);
  }
  const database = resolve(
    workDir,
    legacy.DATABASE_PATH?.trim() || "data/fullparty-discord-bot.sqlite",
  );
  const dbStat = statSync(database, { throwIfNoEntry: false });
  if (!dbStat?.isFile() || dbStat.size === 0)
    throw new Error(`The existing SQLite database could not be verified at ${database}.`);
  const acceptedKeys = Object.keys(legacy).filter((key) =>
    /^(?:DISCORD_|FULLPARTY_|USER_DM_RATE_LIMIT_|GUILD_AUTOMATION_QUEUE_|GUILD_MEMBER_CACHE_)[A-Z0-9_]+$|^(?:ADMIN_TEMPLATE_TEST_CHANNEL_IDS|PAYLOAD_COMMAND_ALLOWED_USER_ID|LOG_LEVEL)$/u.test(
      key,
    ),
  );
  const env = buildUpgradeEnvironments(
    legacy,
    acceptedKeys,
    owner,
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  );
  for (const [file, values] of Object.entries(env)) {
    writeFileSync(join(backupDir, `${file}.env`), systemdEnvironment(values), {
      mode: 0o600,
      flag: "wx",
    });
  }
  for (const value of [
    database,
    resolve(workDir, legacy.RUNTIME_LOG_DIRECTORY?.trim() || "data/runtime-logs"),
    resolve(
      workDir,
      legacy.BOT_FAILURE_LOG_PATH?.trim() || "data/fullparty-discord-bot-failures.jsonl",
    ),
    owner,
  ]) {
    if (/[\r\n]/u.test(value)) throw new Error("Paths must be single lines.");
    console.log(value);
  }
}

export async function backupSqlite(source, destination) {
  const { backup, DatabaseSync } = await import("node:sqlite");
  if (typeof backup !== "function")
    throw new Error(
      "This upgrade needs a Node version with node:sqlite backup (22.16 or later in Node 22).",
    );
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, destination);
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(destination, { readOnly: true });
  try {
    const [check] = copy.prepare("PRAGMA quick_check").all();
    if (check?.quick_check !== "ok")
      throw new Error("The SQLite backup did not pass quick_check.");
  } finally {
    copy.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [mode, ...args] = process.argv.slice(2);
    if (mode === "nginx") {
      const [dump, output, chosen] = args;
      const sites = activeNginxFiles(readFileSync(dump, "utf8"), chosen).map((path) => ({
        path,
        source: readFileSync(path, "utf8"),
      }));
      const { path, candidate } = planNginxUpgrade(sites, "bot.fullparty.gg");
      writeFileSync(output, candidate, { flag: "wx", mode: 0o600 });
      console.log(path);
    } else if (mode === "config") prepareEnvironments(...args);
    else if (mode === "backup") await backupSqlite(...args);
    else throw new Error("Unknown upgrade helper operation.");
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Unable to prepare the upgrade.",
    );
    process.exitCode = 1;
  }
}
