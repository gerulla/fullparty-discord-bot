#!/usr/bin/env bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

app=/opt/fullparty-discord-bot
runtime=/opt/fullparty-bot-runtime
config=/etc/fullparty
state=/var/lib/fullparty
units=/etc/systemd/system
starter=/usr/local/libexec/fullparty-start
sudoers=/etc/sudoers.d/fullparty-operations
bot=fullparty-discord-bot.service
dashboard=fullparty-dashboard.service
deploy_user=
nginx_site=

say() { printf '%s\n' "$*"; }
fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() { say 'Usage: sudo bash scripts/upgrade.sh [--deploy-user VPS_USER] [--nginx-site /etc/nginx/sites-available/SITE]'; }

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --deploy-user) [[ "$#" -gt 1 ]] || fail 'Missing deploy user.'; deploy_user="$2"; shift 2 ;;
    --nginx-site) [[ "$#" -gt 1 && "$2" == /* ]] || fail 'Use an absolute nginx site path.'; nginx_site="$2"; shift 2 ;;
    *) usage; fail "Unknown option: $1" ;;
  esac
done

[[ "$EUID" -eq 0 ]] || fail 'Run this once with sudo on the VPS.'
[[ -t 0 ]] || fail 'Run this in an interactive SSH terminal; the dashboard password is entered locally.'
for tool in systemctl systemd-analyze systemd-run nginx visudo sudo git npm runuser getent flock ss curl; do
  command -v "$tool" >/dev/null || fail "Required command not found: $tool"
done
node=/usr/bin/node
[[ -x "$node" ]] && "$node" --no-warnings --input-type=module -e \
  'import { backup } from "node:sqlite"; if (typeof backup !== "function") process.exit(1);' \
  || fail 'Install a system Node with SQLite backup support first (Node 22.16+ for Node 22).'
[[ -d "$app/.git" && -r "$app/.env" ]] || fail "Expected the existing Git checkout and .env in $app."

install -d -m 0700 /run/fullparty-upgrade
exec 8>/run/fullparty-upgrade/lock
flock --nonblock 8 || fail 'Another upgrade is already running.'
if [[ -f "$config/split-deploy" && -f "$runtime/current" ]]; then
  say 'The dashboard upgrade is already installed. Deploy subsequent changes by pushing to master.'
  exit 0
fi
for path in "$config" "$state" "$runtime/current" "$units/$dashboard" "$starter" "$sudoers"; do
  [[ ! -e "$path" && ! -L "$path" ]] || fail "Existing split-service state at $path. Refusing to overwrite it; see DEPLOYMENT.md."
done
[[ -f "$units/$bot" && ! -L "$units/$bot" ]] || fail "Expected an existing bot unit at $units/$bot."
[[ "$(systemctl show --property=FragmentPath --value "$bot")" == "$units/$bot" ]] || fail 'The active bot uses a different unit file.'
[[ "$(systemctl show --property=WorkingDirectory --value "$bot")" == "$app" ]] || fail 'The existing bot uses a different working directory.'
[[ -z "$(systemctl show --property=DropInPaths --value "$bot")" &&
   -z "$(systemctl show --property=EnvironmentFiles --value "$bot")" ]] || fail 'The existing bot has systemd overrides or an external environment file; use the manual runbook.'
legacy_unit_env="$(systemctl show --property=Environment --value "$bot")"
[[ -z "$legacy_unit_env" || "$legacy_unit_env" == 'NODE_ENV=production' ]] || fail 'The bot unit overrides .env values; use the manual runbook.'
systemctl is-active --quiet "$bot" || fail 'Start or repair the existing bot before running this upgrade.'
systemctl is-active --quiet nginx.service || fail 'The existing nginx service is not active.'
listeners="$(ss -H -ltn '( sport = :3001 or sport = :3002 )')" || fail 'Could not check the new loopback ports.'
[[ -z "$listeners" ]] || fail 'Ports 3001 and 3002 need to be free.'

deploy_user="${deploy_user:-$(stat -c '%U' "$app/.git")}"
[[ "$deploy_user" =~ ^[a-z_][a-z0-9_-]*$ ]] && id "$deploy_user" >/dev/null 2>&1 || fail 'Set --deploy-user to the existing GitHub SSH account.'
as_deployer() { runuser -u "$deploy_user" -- "$@"; }
as_deployer git -C "$app" fetch --prune origin
revision="$(as_deployer git -C "$app" rev-parse --verify HEAD)"
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Could not identify the checked-out release.'
as_deployer git -C "$app" merge-base --is-ancestor "$revision" origin/master || fail 'Check out a verified master commit before starting the upgrade.'
as_deployer git -C "$app" diff --quiet "$revision" -- deploy scripts/upgrade.sh scripts/deployment/upgrade-config.mjs \
  || fail 'The checked-out installer files have local changes. Use the verified master versions.'

install -d -m 0700 /var/backups/fullparty
backup="$(mktemp -d /var/backups/fullparty/upgrade-XXXXXXXX)"
helper="$app/scripts/deployment/upgrade-config.mjs"
install -m 0600 "$app/.env" "$backup/legacy.env"
cp --preserve=mode,ownership "$units/$bot" "$backup/legacy-bot.service"
nginx -T >"$backup/nginx-active.conf"
site="$("$node" "$helper" nginx "$backup/nginx-active.conf" "$backup/nginx-next.conf" "$nginx_site")"
[[ "$(stat -c '%u' "$site")" == 0 ]] || fail 'The selected nginx site must be root-owned.'
cp --preserve=mode,ownership "$site" "$backup/nginx-original.conf"
printf '%s\n' "$site" >"$backup/nginx-site-path"

say "Preparing release $revision (GitHub SSH account: $deploy_user)."
say "Original configuration and the SQLite backup will be kept in $backup."
read -r -p 'Owner Discord user ID (Enter to reuse the existing configured owner): ' owner
"$node" "$helper" config "$app" "$backup/legacy.env" "$backup" "$owner" >"$backup/legacy-paths"
mapfile -t legacy <"$backup/legacy-paths"
[[ "${#legacy[@]}" == 4 ]] || fail 'Could not determine the legacy database and log paths.'
read -r -s -p 'New dashboard root password (14 to 256 characters): ' password
printf '\n'
read -r -s -p 'Repeat password: ' confirmation
printf '\n'
[[ "$password" == "$confirmation" && "${#password}" -ge 14 && "${#password}" -le 256 ]] || fail 'Passwords must match and be 14 to 256 characters long.'
unset confirmation

getent group fullparty-state >/dev/null || groupadd --system fullparty-state
for user in fullparty-bot fullparty-dashboard; do
  if ! id "$user" >/dev/null 2>&1; then
    home=admin
    if [[ "$user" == fullparty-bot ]]; then home=bot; fi
    useradd --system --user-group --home-dir "$state/$home" --shell /usr/sbin/nologin "$user"
  fi
  [[ "$(id -u "$user")" != 0 && "$(id -gn "$user")" == "$user" ]] || fail "Unexpected identity configured for $user."
done
install -d -m 0755 -o "$deploy_user" "$runtime" "$runtime/releases"
[[ ! -L "$runtime/deployment.lock" ]] || fail 'The deployment lock must not be a symlink.'
if [[ ! -e "$runtime/deployment.lock" ]]; then
  install -m 0660 -o "$deploy_user" -g fullparty-dashboard /dev/null "$runtime/deployment.lock"
else
  [[ -f "$runtime/deployment.lock" ]] || fail 'The deployment lock is not a regular file.'
  chown "$deploy_user:fullparty-dashboard" "$runtime/deployment.lock"
  chmod 0660 "$runtime/deployment.lock"
fi
as_deployer git -C "$app" show "$revision:scripts/deploy-production.sh" >"$backup/deploy-production.sh"
as_deployer bash -s -- --prepare "$revision" <"$backup/deploy-production.sh"
release="$runtime/releases/$revision"
[[ "$(cat "$release/.release-revision")" == "$revision" ]] || fail 'The staged release does not match the checked-out revision.'
for identity in fullparty-bot fullparty-dashboard; do
  for file in .release-revision admin/package.json dist/index.js dist/application/dashboard.js admin/ui/dist/index.html; do
    runuser -u "$identity" -- test -r "$release/$file" || fail "The staged release is not readable by $identity ($file). Pull and stage the fixed release before retrying."
  done
done

# Perform all optional review and build work before taking the existing bot offline.
say 'The bot will be briefly offline. Pause FullParty outbound delivery first if it cannot retry.'
read -r -p 'Type upgrade to start the cutover: ' approve
[[ "$approve" == upgrade ]] || fail 'Cutover cancelled. The existing bot was not stopped.'

exec 9<>"$runtime/deployment.lock"
flock --nonblock 9 || fail 'Another deployment or dashboard reboot is running.'
[[ ! -e "$runtime/current" && ! -e "$config" && ! -e "$state" ]] || fail 'Split deployment state changed during preparation.'
cmp -s "$site" "$backup/nginx-original.conf" || fail 'The nginx site changed during preparation. Retry after reviewing the change.'
cmp -s "$app/.env" "$backup/legacy.env" || fail 'The existing .env changed during preparation. Retry with the updated configuration.'
cmp -s "$units/$bot" "$backup/legacy-bot.service" || fail 'The existing bot unit changed during preparation.'

replace_site() {
  local temp
  temp="$(mktemp --tmpdir="$(dirname "$site")" .fullparty-XXXXXXXX)" || return
  install -m "$(stat -c '%a' "$site")" -o "$(stat -c '%u' "$site")" \
    -g "$(stat -c '%g' "$site")" "$1" "$temp" && mv -fT -- "$temp" "$site" || {
      rm -f -- "$temp"
      return 1
    }
}

nginx_edited=0
units_installed=0
legacy_stopped=0
split_bot_attempted=0
cutover_finished=0

rollback_if_failed() {
  local result="$?" restored=1
  if [[ "$cutover_finished" == 1 ]]; then return; fi
  trap - EXIT INT TERM
  set +e
  unset password
  say "Upgrade interrupted. Backups and recovery details: $backup"
  if [[ "$units_installed" == 1 ]]; then
    systemctl stop "$dashboard" || restored=0
    if [[ "$split_bot_attempted" == 1 ]]; then systemctl stop "$bot" || restored=0; fi
    if systemctl is-enabled --quiet "$dashboard"; then systemctl disable "$dashboard" || restored=0; fi
    cp --preserve=mode,ownership "$backup/legacy-bot.service" "$units/$bot" || restored=0
    rm -f -- "$units/$dashboard" "$starter" "$sudoers" || restored=0
    systemctl daemon-reload || restored=0
    if [[ "$split_bot_attempted" == 1 ]]; then systemctl disable "$bot" || restored=0; fi
  fi
  if [[ "$nginx_edited" == 1 ]]; then
    replace_site "$backup/nginx-original.conf" && nginx -t && systemctl reload nginx.service || restored=0
  fi
  if [[ "$restored" == 1 ]]; then
    if [[ -d "$config" ]]; then mv -T -- "$config" "$backup/split-config" || restored=0; fi
    if [[ -f "$runtime/current" ]]; then mv -T -- "$runtime/current" "$backup/attempted-release" || restored=0; fi
  fi
  if [[ "$restored" == 1 && "$split_bot_attempted" == 0 ]]; then
    if [[ -d "$state" ]]; then mv -T -- "$state" "$backup/split-state" || restored=0; fi
    if [[ "$legacy_stopped" == 1 ]]; then
      systemctl reset-failed "$bot" >/dev/null 2>&1
      systemctl start "$bot" || restored=0
    fi
    if [[ "$restored" == 1 ]]; then say 'The previous installation was restored.'; fi
  elif [[ "$split_bot_attempted" == 1 ]]; then
    say "The new bot may already have processed jobs. The legacy bot was not restarted. Keep $state and reconcile before enabling or restarting either version."
  fi
  if [[ "$restored" == 0 ]]; then say 'Some rollback steps failed. Check systemd and nginx before starting either service.'; fi
  exit "$result"
}
trap rollback_if_failed EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

install -d -m 0700 "$config"
for name in shared bot admin; do install -m 0600 "$backup/$name.env" "$config/$name.env"; done
install -d -m 0755 "$state"
install -d -m 0700 -o fullparty-bot -g fullparty-bot "$state/bot"
install -d -m 0700 -o fullparty-dashboard -g fullparty-dashboard "$state/admin"
install -d -m 2770 -g fullparty-state "$state/shared"
install -d -m 2770 -o fullparty-bot -g fullparty-state "$state/shared/runtime-logs"

validate_config() {
  local identity="$1" scope="$2" module="$3" validator="$4"
  systemd-run --quiet --wait --collect --pipe -p "User=$identity" \
    -p "EnvironmentFile=$config/shared.env" -p "EnvironmentFile=$config/$scope.env" \
    "$node" --input-type=module -e '
      try {
        const { pathToFileURL } = await import("node:url");
        const module = await import(pathToFileURL(process.argv[1]));
        module[process.argv[2]]();
      } catch {
        console.error("The migrated environment did not pass startup validation.");
        process.exitCode = 1;
      }' "$release/dist/$module" "$validator"
}
validate_config fullparty-bot bot config/env.js parseConfig || fail 'Check the bot values in the existing .env.'
validate_config fullparty-dashboard admin admin/dashboardConfig.js parseDashboardConfig || fail 'Check the inherited dashboard storage settings.'

printf '%s\n' "$password" | runuser -u fullparty-dashboard -- env \
  "ADMIN_ROOT_DISCORD_USER_ID=${legacy[3]}" "ADMIN_ACCESS_DATABASE_PATH=$state/admin/access.sqlite" \
  "$node" "$release/dist/application/dashboardRoot.js" provision
unset password

replace_site "$backup/nginx-next.conf"
nginx_edited=1
nginx -t

legacy_stopped=1
systemctl stop "$bot"
"$node" "$helper" backup "${legacy[0]}" "$backup/bot.sqlite"
install -m 0660 -o fullparty-bot -g fullparty-state "$backup/bot.sqlite" "$state/shared/fullparty-discord-bot.sqlite"
if [[ -d "${legacy[1]}" ]]; then
  find "${legacy[1]}" -maxdepth 1 -type f -name 'fullparty-discord-bot-console-*.jsonl' \
    -exec install -m 0660 -o fullparty-bot -g fullparty-state -t "$state/shared/runtime-logs" -- {} +
fi
if [[ -f "${legacy[2]}" ]]; then
  install -m 0660 -o fullparty-bot -g fullparty-bot "${legacy[2]}" "$state/bot/fullparty-discord-bot-failures.jsonl"
fi
if [[ -d "$app/history" && ! -L "$app/history" ]]; then
  cp -a -- "$app/history" "$state/bot/history"
  chown -hR fullparty-bot:fullparty-bot "$state/bot/history"
fi

units_installed=1
install -D -m 0755 "$app/deploy/systemd/fullparty-start" "$starter"
install -m 0644 "$app/deploy/systemd/$bot" "$units/$bot"
install -m 0644 "$app/deploy/systemd/$dashboard" "$units/$dashboard"
if [[ "$deploy_user" == root ]]; then
  awk '!/^deploy ALL=/' "$app/deploy/sudoers/fullparty-operations" >"$backup/sudoers"
else
  sed "s/^deploy ALL=/$deploy_user ALL=/" "$app/deploy/sudoers/fullparty-operations" >"$backup/sudoers"
fi
visudo -c -f "$backup/sudoers"
install -m 0440 "$backup/sudoers" "$sudoers"
visudo -c -q
systemd-analyze verify "$units/$bot" "$units/$dashboard"
printf '%s\n' "$revision" >"$backup/current"
install -m 0644 "$backup/current" "$runtime/current"
systemctl daemon-reload

ready() {
  local port="$1" unit="$2" until="$((SECONDS + 90))" result
  while (( SECONDS < until )); do
    if result="$(curl --noproxy '*' -fsS --max-time 2 "http://127.0.0.1:$port/ready" 2>/dev/null)" &&
       "$node" -e 'try { const data = JSON.parse(require("node:fs").readFileSync(0,"utf8")); if (!data.ready || data.revision !== process.argv[1]) process.exitCode = 1; } catch { process.exitCode = 1; }' "$revision" <<<"$result"; then
      return 0
    fi
    if systemctl is-failed --quiet "$unit"; then break; fi
    sleep 1
  done
  printf '%s did not become ready on port %s. Run: sudo journalctl -u %s -n 50 --no-pager\n' "$unit" "$port" "$unit" >&2
  return 1
}

systemctl start "$dashboard"
ready 3001 "$dashboard"
[[ "$(curl --noproxy '*' --silent --max-time 2 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:3001/admin/api/metrics)" == 401 ]] || fail 'The dashboard did not reject an unauthenticated request.'
systemctl reload nginx.service
split_bot_attempted=1
systemctl start "$bot"
ready 3000 "$bot"
ready 3001 "$dashboard"
systemctl enable "$bot" "$dashboard"
install -m 0644 /dev/null "$config/split-deploy"
cutover_finished=1
say 'Upgrade complete. Dashboard: https://bot.fullparty.gg/admin/ (username: root).'
say 'Pushes to master now deploy both services. Confirm sign-in and the signed FullParty healthcheck, then resume outbound delivery.'
