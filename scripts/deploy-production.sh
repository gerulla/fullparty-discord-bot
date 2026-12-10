#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/fullparty-discord-bot}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-master}"
RUNTIME_DIR="${FULLPARTY_RUNTIME_DIR:-/opt/fullparty-bot-runtime}"
SPLIT_MARKER="${FULLPARTY_SPLIT_MARKER:-/etc/fullparty/split-deploy}"
SYSTEMCTL=/usr/bin/systemctl
BOT_READY="${FULLPARTY_BOT_READY_URL:-http://127.0.0.1:3000/ready}"
DASHBOARD_READY="${FULLPARTY_DASHBOARD_READY_URL:-http://127.0.0.1:3001/ready}"
READY_TIMEOUT="${FULLPARTY_READY_TIMEOUT_SECONDS:-90}"

fail() { printf '%s\n' "$*" >&2; exit 1; }
valid_revision() { [[ "$1" =~ ^[a-f0-9]{40}$ ]]; }

mode="auto"
case "${1:-}" in
  --prepare|--activate|--rollback) mode="${1#--}"; shift ;;
esac
[[ "$#" -le 1 ]] || fail "Usage: deploy-production.sh [--prepare|--activate|--rollback] [verified revision]"
[[ "$READY_TIMEOUT" =~ ^[1-9][0-9]{0,2}$ ]] || fail "Invalid readiness timeout."
for endpoint in "$BOT_READY" "$DASHBOARD_READY"; do
  [[ "$endpoint" =~ ^http://127\.0\.0\.1:[0-9]{1,5}/ready$ ]] || fail "Readiness URL must be a loopback /ready endpoint."
done
if [[ "$mode" == rollback && "$#" -ne 0 ]]; then
  fail "Rollback uses the previous healthy release and does not accept a revision."
fi

cd "$APP_DIR"
if [[ "$mode" != prepare && ! -f "$SPLIT_MARKER" ]]; then
  fail "Split deployment is not enabled. The existing installation is unchanged. Follow the first-cutover runbook."
fi
[[ -d "$RUNTIME_DIR/releases" && -f "$RUNTIME_DIR/deployment.lock" ]] || fail "Prepare the runtime directories and lock first."
exec 9<>"$RUNTIME_DIR/deployment.lock"
flock --nonblock 9 || fail "Another deployment or dashboard reboot is in progress."

current_release() {
  local pointer="$1" path hash
  path="$RUNTIME_DIR/$pointer"
  [[ -f "$path" && ! -L "$path" ]] || return 1
  hash="$(cat -- "$path")" || return 1
  valid_revision "$hash" && built_release "$hash" || return 1
  printf '%s\n' "$hash"
}

built_release() {
  local folder="$RUNTIME_DIR/releases/$1"
  [[ -d "$folder" && ! -L "$folder" && -f "$folder/.release-revision" &&
    -f "$folder/dist/index.js" && -f "$folder/dist/application/dashboard.js" &&
    -f "$folder/admin/ui/dist/index.html" &&
    "$(cat "$folder/.release-revision")" == "$1" ]]
}

prepare() (
  local hash="$1" folder="$RUNTIME_DIR/releases/$1" staging
  if built_release "$hash"; then return; fi
  [[ ! -e "$folder" && ! -L "$folder" ]] || fail "Release path already exists and is not a valid build."
  # The installer uses a private umask for backups; service accounts must read release files.
  umask 022
  staging="$(mktemp -d "$RUNTIME_DIR/releases/.build.XXXXXXXX")"
  printf 'Building %s in %s\n' "$hash" "$staging"
  # No state, host environment files, or credentials are copied from the checkout.
  git archive "$hash" | tar -xf - -C "$staging"
  if ! (cd "$staging" && npm ci --include=dev && npm run build); then
    fail "Build failed; live services are unchanged. Inspect the incomplete staging directory."
  fi
  [[ -f "$staging/dist/index.js" && -f "$staging/dist/application/dashboard.js" &&
    -f "$staging/admin/ui/dist/index.html" ]] || fail "Required release assets were not built."
  printf '%s\n' "$hash" >"$staging/.release-revision"
  chmod 755 "$staging"
  mv -T -- "$staging" "$folder"
)

switch_pointer() {
  local name="$1" hash="$2" next="$RUNTIME_DIR/.$1.$$"
  (umask 022; set -o noclobber; printf '%s\n' "$hash" >"$next") || return 1
  mv -Tf -- "$next" "$RUNTIME_DIR/$name"
}

readiness() {
  local address="$1" hash="$2" until="$((SECONDS + READY_TIMEOUT))" answer
  while (( SECONDS < until )); do
    if answer="$(curl --noproxy '*' --silent --fail --max-time 2 "$address")" &&
        node -e 'try {
          const value = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
          if (value.ready !== true || value.revision !== process.argv[1]) process.exitCode = 1;
        } catch { process.exitCode = 1; }' "$hash" <<<"$answer"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

restart_release() {
  sudo -n "$SYSTEMCTL" restart fullparty-dashboard.service &&
    readiness "$DASHBOARD_READY" "$1" &&
    sudo -n "$SYSTEMCTL" restart fullparty-discord-bot.service &&
    readiness "$BOT_READY" "$1" &&
    readiness "$DASHBOARD_READY" "$1"
}

reset_restart_limits() {
  sudo -n "$SYSTEMCTL" reset-failed fullparty-dashboard.service &&
    sudo -n "$SYSTEMCTL" reset-failed fullparty-discord-bot.service
}

previous="$(current_release current || true)"
if [[ "$mode" == rollback ]]; then
  target="$(current_release previous)" || fail "No verified previous release is available."
else
  git fetch --prune origin
  target="${1:-$(git rev-parse "origin/$DEPLOY_BRANCH")}"
  valid_revision "$target" || fail "Invalid release revision."
  git merge-base --is-ancestor "$target" "origin/$DEPLOY_BRANCH"
  if [[ "$mode" == auto && -z "$previous" ]]; then fail "Perform the first activation manually."; fi
  if [[ "$mode" == activate ]]; then
    built_release "$target" || fail "Prepare this exact revision before activating it."
  else
    prepare "$target"
  fi
fi
if [[ "$mode" == prepare ]]; then
  printf 'Prepared release %s without touching the live services.\n' "$target"
  exit
fi

if [[ "$mode" == rollback ]]; then
  reset_restart_limits || fail "Unable to clear service restart limits; release unchanged."
fi
switch_pointer current "$target" || fail "Unable to switch the release pointer."
if ! restart_release "$target"; then
  printf 'Release %s failed readiness.\n' "$target" >&2
  if [[ "$previous" == "$target" ]]; then
    previous="$(current_release previous || true)"
  fi
  if [[ -z "$previous" || "$previous" == "$target" ]]; then
    fail "No earlier healthy split release to restore. Follow the first-cutover recovery runbook."
  fi
  switch_pointer current "$previous" || fail "Cannot restore the older release pointer; recover manually."
  if reset_restart_limits && restart_release "$previous"; then
    fail "Restored verified release $previous. No database restore was attempted."
  fi
  fail "The previous release is selected but failed readiness; recover manually."
fi
if [[ -n "$previous" && "$previous" != "$target" ]]; then
  switch_pointer previous "$previous" || fail "New release is live, but the rollback pointer could not be updated."
fi
printf 'Bot and dashboard are ready on release %s.\n' "$target"
