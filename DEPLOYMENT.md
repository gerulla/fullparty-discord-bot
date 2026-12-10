# FullParty Bot Production Runbook

The split release runs the Discord bot and the dashboard as **independent systemd services**. The public origin and the FullParty webhook URL do not change. Run the one-time upgrader for the standard VPS setup. The `master` workflow leaves the legacy installation alone until the upgrade succeeds.

## One-time upgrade

After the commit containing the upgrader passes **Verify** on `master`, update the existing checkout as its usual owner, then run:

```bash
cd /opt/fullparty-discord-bot
git pull --ff-only origin master
sudo bash scripts/upgrade.sh
```

The script uses the existing `.env` and HTTPS site for `bot.fullparty.gg`, asks for the dashboard root password, and builds before stopping the old bot. It backs up and checks SQLite, carries over existing settings and logs, installs the services and nginx routes, and only enables automatic deploys after both processes report ready. It keeps the original database and webhook URL in place for recovery; the new services use the migrated copy. No Discord command registration is performed.

- Use `--deploy-user VPS_USER` when the account used by GitHub Actions differs from the checkout owner, or `--nginx-site /etc/nginx/sites-available/SITE` when more than one active nginx file matches. The standard upgrade expects the existing bot on port 3000, nginx on the VPS, a system Node supporting [SQLite backup](https://nodejs.org/api/sqlite.html#sqlitebackupsource-db-path-options), and no prior split installation. For a custom or partly migrated install, use the manual steps below.
- Pause FullParty deliveries or choose a maintenance window before confirming the cutover. Verify the signed FullParty healthcheck and sign in at `https://bot.fullparty.gg/admin/` as `root` with the new password and Discord MFA. After that, push to `master` as usual.
- Backups are stored under `/var/backups/fullparty/upgrade-*`. If the new bot never started, the upgrader attempts to restore the previous service and nginx configuration automatically. If it might have processed jobs, the script preserves the migrated data, restores configuration where possible, and does not restart the old bot against stale state. Check both databases and the service logs before retrying. Do not remove the backup until the cutover is confirmed.

## Manual setup reference

| Route                             | Owner                           | Origin listener                                      |
| --------------------------------- | ------------------------------- | ---------------------------------------------------- |
| `/events`, `/health`              | `fullparty-discord-bot.service` | `127.0.0.1:3000`                                     |
| `/admin/`, `/admin/api/*`         | `fullparty-dashboard.service`   | `127.0.0.1:3001`                                     |
| Bot bridge and internal readiness | Neither is public               | Bridge on `127.0.0.1:3002`; `/ready` on each service |

Keep the existing HTTPS/Cloudflare setup, nginx and firewall. Never allow public incoming traffic to ports 3000–3002. The dashboard's **Restart bot** action does not restart nginx or the dashboard. Deploying a new build is different: deployment changes both services together and can briefly interrupt the dashboard. Existing sign-ins are stored in SQLite and survive process restarts.

## 1. Prepare the host

Use the existing Ubuntu/Debian VPS, its verified nginx HTTPS virtual host, a current Node 22 LTS (at least 22.12; see `package.json`), Git, curl, sqlite3, OpenSSL and util-linux (`flock`). The units use `/usr/bin/node`; confirm it is the intended Node binary. An installation under a user's home directory is not available to these services.

Use a dedicated non-root SSH deploy account (called `deploy` below). The repository checkout stays at `/opt/fullparty-discord-bot`, with access to `origin/master`. Files in the separate runtime directory are built from the **verified commit**, not copied from the worktree. Only the deploy account should be able to modify those files; deploy access is trusted code execution under both service identities.

As the host administrator, create service accounts and directories once. Confirm existing identities before running account-creation commands.

```bash
sudo groupadd --system fullparty-state
sudo useradd --system --user-group --home-dir /var/lib/fullparty/bot --shell /usr/sbin/nologin fullparty-bot
sudo useradd --system --user-group --home-dir /var/lib/fullparty/admin --shell /usr/sbin/nologin fullparty-dashboard
sudo install -d -m 0755 /var/lib/fullparty
sudo install -d -m 0700 -o fullparty-bot -g fullparty-bot /var/lib/fullparty/bot
sudo install -d -m 0700 -o fullparty-dashboard -g fullparty-dashboard /var/lib/fullparty/admin
sudo install -d -m 2770 -g fullparty-state /var/lib/fullparty/shared
sudo install -d -m 2770 -o fullparty-bot -g fullparty-state /var/lib/fullparty/shared/runtime-logs
sudo install -d -m 0700 /etc/fullparty
sudo install -d -m 0755 -o deploy /opt/fullparty-bot-runtime /opt/fullparty-bot-runtime/releases
sudo install -m 0660 -o deploy -g fullparty-dashboard /dev/null /opt/fullparty-bot-runtime/deployment.lock
```

Do not delete or replace the lock file during operations; the deployment script and dashboard reboot action lock the same file. The two services share the bot database and log archive through the `fullparty-state` group configured on their units. The bot account has no access to the dashboard's account database. The bot's failure JSONL and `history/` snapshots live in its private working directory.

Create root-only (mode `0600`) files in `/etc/fullparty` from the [environment examples](deploy/env): `shared.env`, `bot.env` and `admin.env`. Use the existing Discord and FullParty integration credentials in **bot.env** only. Put `ADMIN_BOT_BRIDGE_SECRET` in **shared.env** and a separate `ADMIN_MFA_KEY` in **admin.env**; generate each on the VPS with `openssl rand -hex 32`. Put your owner Discord ID in `bot.env` as `ADMIN_ROOT_DISCORD_USER_ID`. Carry over existing queues, cache, pinned settings and pacing by using the existing database and copying any non-default environment settings. Do not copy `ADMIN_API_TOKEN` into the split configuration.

## 2. Stage and back up

Get the new revision from a successful GitHub Actions **Verify** job on `master`. As `deploy`, build it without touching the old services or moving the checkout:

```bash
cd /opt/fullparty-discord-bot
git fetch --prune origin
read -r -p 'Verified 40-character commit SHA: ' REVISION
git merge-base --is-ancestor "$REVISION" origin/master
run_release() { bash -c "$(git show "$REVISION:scripts/deploy-production.sh")" bash "$@"; }
run_release --prepare "$REVISION"
```

Do not start a second Discord gateway with the production credential. For the first cutover, pause outbound FullParty delivery or schedule an integration maintenance window so events arriving during the switch can be retried or reconciled. Save copies of the old unit, nginx virtual host, app environment, existing build/checkout, logs and `history/` in a root-only backup. **Do not copy an open SQLite main file by itself** (WAL may contain committed data). Stop the old bot to take a final consistent copy, and use SQLite's backup command:

```bash
sudo systemctl stop fullparty-discord-bot
BACKUP="/var/backups/fullparty/$(date -u +%Y%m%dT%H%M%SZ)"
OLD_DB=/opt/fullparty-discord-bot/data/fullparty-discord-bot.sqlite  # Confirm the existing DATABASE_PATH.
sudo test -f "$OLD_DB" || { echo 'The expected legacy database does not exist.' >&2; exit 1; }
sudo install -d -m 0700 "$BACKUP"
sudo sqlite3 "$OLD_DB" ".backup '$BACKUP/bot.sqlite'"
sudo sqlite3 "$BACKUP/bot.sqlite" 'PRAGMA quick_check;'
sudo install -m 0660 -o fullparty-bot -g fullparty-state "$BACKUP/bot.sqlite" \
  /var/lib/fullparty/shared/fullparty-discord-bot.sqlite
```

Abort unless the source database is the expected existing file and the check says `ok`. Copy the existing console archives to `/var/lib/fullparty/shared/runtime-logs` with the bot owner and shared group; keep existing `history/` and failure logs under `/var/lib/fullparty/bot` with the bot owner. Do not import an old database over already active split state. On later maintenance backups, include `/var/lib/fullparty/admin/access.sqlite`; use `.backup` plus `quick_check` for each database, and stop both services when a same-point-in-time snapshot of all state is needed. Store configuration and backups off the host, access-controlled.

## 3. Install and activate once

Install the files from the staged revision; set `RELEASE` to `/opt/fullparty-bot-runtime/releases/$REVISION`. Copy the two [systemd units](deploy/systemd) to `/etc/systemd/system/` (root-owned mode `0644`) and `fullparty-start` to `/usr/local/libexec/fullparty-start` (root-owned mode `0755`). Run `sudo systemd-analyze verify /etc/systemd/system/fullparty-{discord-bot,dashboard}.service`. Use `sudo visudo -f /etc/sudoers.d/fullparty-operations` with the [exact command allowlist](deploy/sudoers/fullparty-operations), substituting the dedicated deploy user if needed. No wildcard service names and no general sudo for the dashboard. If enabling the UI reboot action, set `ADMIN_SYSTEMD_RESTART_ENABLED=true` before starting the dashboard. The dashboard unit intentionally permits privilege elevation only via the narrow sudo rule; do not copy the bot unit's `NoNewPrivileges=true` into it when enabling restart.

Provision the root account once, as the dashboard service identity. Use the same ID as `bot.env`; the password is read through stdin and never pasted into a command argument or into Git. `OWNER_DISCORD_ID` is the account's Discord user ID, not an API token.

```bash
RELEASE="/opt/fullparty-bot-runtime/releases/$REVISION"
read -r -p 'Owner Discord user ID (same as bot.env): ' OWNER_DISCORD_ID
sudo -v
read -rs -p 'Root dashboard password (14+ characters): ' ROOT_PASSWORD
printf '\n'
printf '%s\n' "$ROOT_PASSWORD" | sudo -u fullparty-dashboard env \
  ADMIN_ROOT_DISCORD_USER_ID="$OWNER_DISCORD_ID" \
  ADMIN_ACCESS_DATABASE_PATH=/var/lib/fullparty/admin/access.sqlite \
  /usr/bin/node "$RELEASE/dist/application/dashboardRoot.js" provision
unset ROOT_PASSWORD
```

After confirming the bot is stopped and the account was created, run `sudo systemctl daemon-reload` and `sudo install -m 0644 /dev/null /etc/fullparty/split-deploy`. As `deploy`, run `run_release --activate "$REVISION"` from the staged release procedure above. It must report both services ready on the same revision. Then enable both units on boot.

Install the [nginx route snippet](deploy/nginx/fullparty-routes.conf) inside the existing **HTTPS** virtual host. Replace any conflicting `location` blocks for these paths. Keep unrelated certificate and ACME configuration. Run `sudo nginx -t` before reloading nginx. Exclude `/admin`, `/admin/*`, `/events` and `/health` from edge caching; never proxy the bridge. See the [nginx proxy documentation](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) for the URI forwarding behavior. If these units are adapted, use [systemd's execution settings](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) to preserve the writable directory allowlist.

## 4. Cutover checks

- On the host, verify `curl --fail http://127.0.0.1:3000/ready` and `curl --fail http://127.0.0.1:3001/ready` return `ready: true` and the selected revision. `/ready` and `/rpc` must not be public.
- Verify public signed health from FullParty without changing its `/events` URL; `/health` should still show the bot's real health status.
- Open [Bot Operations](https://bot.fullparty.gg/admin/). Signed-out metrics must return `401`; the retired Discord bearer token must not grant access. Sign in as root with the separate password and Discord-delivered code. Check builds, one server's history, console retention, account enrollment and a fixture preview. Resume outbound events only after check results are understood.
- Test the operator's recovery path before relying on it. During a scheduled root UI reboot, keep a separate authenticated staff window open. The dashboard service start time and staff session must not change; the bot should go through Starting Up to Online with a different process instance. Queued work should not be replayed as duplicate deliveries.

## 5. Routine auto-deploy and rollback

GitHub still triggers on `master`. It verifies the commit, invokes that exact commit's deploy script, and never registers Discord commands. The separate manual command-registration workflow is unchanged. Set `VPS_SSH_KNOWN_HOSTS` to the origin SSH host key verified out of band before this cutover; keep the existing deploy secrets. The key-scan compatibility fallback in the workflow is not verification of the server identity.

Deployments take a host lock, stage an isolated build, and atomically change the current revision. On a failed readiness check, they restore the last selected healthy split release if one exists, return a failure to CI, and do **not** rewind databases. Keep the current and previous release directories; do not prune either while a deployment or rollback is active. Failed build directories are named `.build.*` and are safe to remove once verified inactive. Review disk usage and prune unused release builds manually.

For a manual split rollback to the retained healthy release, run `run_release --rollback` as the deploy user using the approved release script. Inspect both local readiness URLs and confirm the intended target with `cat /opt/fullparty-bot-runtime/current`. This rollback applies only to schema-compatible releases. For a future incompatible migration, schedule a manual deployment with a coordinated backup and restore plan.

For a **failed first cutover** with no earlier split release, stop both split services, restore the saved legacy unit/configuration and nginx routes, remove the opt-in marker, reload systemd/nginx, and start only the old bot. Keep the split database and logs for investigation. If the split bot accepted events or processed jobs after the backup, do not blindly rewind or replay; reconcile queued, sent and accepted work before choosing which state to reopen.

To restore a database after corruption, stop both services first. Preserve the current databases and any `-wal`/`-shm` files separately, verify `quick_check` on the backup, and restore the chosen copies with their original owners and modes. A data restore can rewind queue, deduplication, settings, template and account history; treat it as a separate incident recovery decision. For a bad message edit, roll back the template revision from the dashboard instead.

## VPS-only root recovery

If the bot is offline, a **new root login remains unavailable** because the Discord factor cannot be delivered. A previously signed-in staff session can still inspect the dashboard. Use VPS access to repair or restart the bot. To reset root's password or update the MFA recipient, repeat the root command in step 3 with `recover` instead of `provision`, using the currently selected built release. If the Discord ID changes, update `ADMIN_ROOT_DISCORD_USER_ID` in `bot.env` and restart the bot so it can issue codes only for the new ID. Recovery revokes existing root sessions and pending MFA challenges. There is no browser-only bypass and no need to change the database by hand.

Use `journalctl -u fullparty-discord-bot -u fullparty-dashboard -n 100 --no-pager` for startup failures. Existing pre-split steps are retained as a [historical reference](docs/legacy-vps.md).
