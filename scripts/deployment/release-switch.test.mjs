import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../deploy-production.sh", import.meta.url));
const bash = process.env.FULLPARTY_TEST_BASH || "bash";
const posix = (path) =>
  path
    .replaceAll("\\", "/")
    .replace(/^([A-Z]):\//iu, (_, drive) => `/${drive.toLowerCase()}/`);

function fixtureCommand(folder, name, scriptText) {
  const path = join(folder, name);
  writeFileSync(path, `#!/usr/bin/env bash\nset -euo pipefail\n${scriptText}\n`);
  chmodSync(path, 0o755);
}

test("release deployment pins verified revisions and rolls back a failed readiness check", () => {
  const root = mkdtempSync(join(tmpdir(), "fullparty-release-rehearsal-"));
  const upstream = join(root, "origin");
  const checkout = join(root, "deployment");
  const runtime = join(root, "runtime");
  const marker = join(root, "enable-split");
  const commands = join(root, "commands");
  const calls = join(root, "calls");
  try {
    for (const dir of [upstream, join(runtime, "releases"), commands, calls])
      mkdirSync(dir, { recursive: true });
    writeFileSync(join(runtime, "deployment.lock"), "");
    writeFileSync(join(root, "state.sqlite"), "unchanged-state");
    const git = (...args) =>
      execFileSync("git", ["-C", upstream, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    git("init", "--initial-branch=master");
    const commit = (name) => {
      writeFileSync(join(upstream, "fixture.txt"), name);
      git("add", "fixture.txt");
      git(
        "-c",
        "user.name=Local Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-m",
        name,
      );
      return git("rev-parse", "HEAD");
    };
    const first = commit("first");
    const healthy = commit("healthy");
    const broken = commit("broken");
    const invalidBuild = commit("invalid-build");
    execFileSync("git", ["clone", "--local", upstream, checkout], { stdio: "pipe" });
    writeFileSync(join(checkout, ".env"), "SECRET=fixture-do-not-copy");

    fixtureCommand(
      commands,
      "tar",
      `printf '%s\\n' "$(umask)" >>"$FP_CALLS/archive-umask"
      command -p tar "$@"`,
    );
    fixtureCommand(
      commands,
      "npm",
      `
      printf '%s\n' "$*" >>"$FP_CALLS/npm"
      if [[ "$*" == "run build" ]]; then
        [[ ! -f .env ]]
        [[ "$(cat fixture.txt)" != "invalid-build" ]]
        mkdir -p dist/application admin/ui/dist
        touch dist/index.js dist/application/dashboard.js admin/ui/dist/index.html
      fi`,
    );
    fixtureCommand(
      commands,
      "sudo",
      `
      [[ "$1" == "-n" && "$2" == "/usr/bin/systemctl" ]]
      printf '%s\n' "$*" >>"$FP_CALLS/systemctl"
      if [[ "$3" == "restart" && -f "$FULLPARTY_RUNTIME_DIR/current" ]]; then
        cat "$FULLPARTY_RUNTIME_DIR/current" >"$FP_CALLS/$4"
      fi`,
    );
    fixtureCommand(
      commands,
      "curl",
      `
      for address; do :; done
      case "$address" in
        http://127.0.0.1:3000/ready) unit=fullparty-discord-bot.service ;;
        http://127.0.0.1:3001/ready) unit=fullparty-dashboard.service ;;
        *) exit 99 ;;
      esac
      revision="$(cat "$FP_CALLS/$unit")"
      if [[ "$unit" == "fullparty-discord-bot.service" && "$revision" == "$FP_BROKEN" ]]; then
        revision=0000000000000000000000000000000000000000
      fi
      printf '{"ready":true,"revision":"%s"}\n' "$revision"`,
    );
    fixtureCommand(
      commands,
      "flock",
      `
      [[ "$FP_LOCK_BLOCKED" != 1 ]] || exit 75
      if [[ -x /usr/bin/flock ]]; then exec /usr/bin/flock "$@"; fi`,
    );
    const invoke = (args, extra = {}) => {
      const result = spawnSync(
        bash,
        [
          "-c",
          'umask 077; export PATH="$FP_BIN:$PATH"; exec bash "$@"',
          "bash",
          posix(script),
          ...args,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            APP_DIR: posix(checkout),
            FULLPARTY_RUNTIME_DIR: posix(runtime),
            FULLPARTY_SPLIT_MARKER: posix(marker),
            FULLPARTY_READY_TIMEOUT_SECONDS: "3",
            FULLPARTY_DASHBOARD_READY_URL: "http://127.0.0.1:3001/ready",
            FULLPARTY_BOT_READY_URL: "http://127.0.0.1:3000/ready",
            FP_BIN: posix(commands),
            FP_CALLS: posix(calls),
            FP_BROKEN: broken,
            FP_LOCK_BLOCKED: "0",
            ...extra,
          },
          timeout: 35_000,
        },
      );
      if (result.error) throw result.error;
      return { status: result.status, output: result.stdout + result.stderr };
    };
    function success(args) {
      const result = invoke(args);
      assert.equal(result.status, 0, result.output);
      return result.output;
    }
    const pointer = (name) => readFileSync(join(runtime, name), "utf8").trim();
    assert.match(invoke([first]).output, /existing installation is unchanged/u);
    assert.match(success(["--prepare", first]), /without touching the live services/u);
    assert.equal(existsSync(join(calls, "systemctl")), false);
    assert.equal(existsSync(join(runtime, "releases", first, ".env")), false);
    assert.match(readFileSync(join(calls, "archive-umask"), "utf8").trim(), /^0*22$/u);
    if (process.platform !== "win32") {
      for (const file of [".release-revision", "fixture.txt", "dist/index.js"]) {
        assert.equal(
          statSync(join(runtime, "releases", first, file)).mode & 0o777,
          0o644,
        );
      }
    }
    writeFileSync(marker, "");
    assert.match(invoke([first]).output, /first activation manually/u);
    success(["--activate", first]);
    assert.equal(pointer("current"), first);
    assert.match(invoke([healthy], { FP_LOCK_BLOCKED: "1" }).output, /in progress/u);
    success([healthy]);
    assert.equal(pointer("current"), healthy);
    assert.equal(pointer("previous"), first);
    const restartHistory = readFileSync(join(calls, "systemctl"), "utf8");
    assert.match(
      invoke([invalidBuild]).output,
      /Build failed; live services are unchanged/u,
    );
    assert.equal(pointer("current"), healthy);
    assert.equal(readFileSync(join(calls, "systemctl"), "utf8"), restartHistory);
    const failed = invoke([broken]);
    assert.equal(failed.status, 1, failed.output);
    assert.match(failed.output, new RegExp(`Restored verified release ${healthy}`, "u"));
    assert.equal(pointer("current"), healthy);
    assert.equal(pointer("previous"), first);
    success(["--rollback"]);
    assert.equal(pointer("current"), first);
    assert.equal(pointer("previous"), healthy);
    assert.equal(readFileSync(join(root, "state.sqlite"), "utf8"), "unchanged-state");
    const restarts = readFileSync(join(calls, "systemctl"), "utf8");
    assert.match(
      restarts,
      /restart fullparty-dashboard\.service\n.*restart fullparty-discord-bot\.service/u,
    );
  } finally {
    const underTmp = relative(resolve(tmpdir()), resolve(root));
    if (/^fullparty-release-rehearsal-[\w-]+$/u.test(underTmp))
      rmSync(root, { recursive: true, force: true });
  }
});
