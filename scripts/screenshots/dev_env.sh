#!/usr/bin/env bash
# Bring up everything the screenshot pipeline needs, and wait until it answers.
#
# The pipeline drives the real application, so it needs the database, cache,
# API and dev server all running. Starting them by hand is four commands and a
# guess at when each is ready; this is one command that blocks until the stack
# actually responds. Safe to re-run — each service is skipped if already up.
#
# Usage:
#   scripts/screenshots/dev_env.sh          # start and wait
#   scripts/screenshots/dev_env.sh --status # report what is up, start nothing

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_URL="http://127.0.0.1:3001"
FRONTEND_URL="http://localhost:3000"

# Keep service logs private and out of predictable paths. An explicitly chosen
# directory remains stable across runs, but must belong to the current user so
# another local user cannot populate it with symlinks before redirection.
umask 077
if [[ -n "${SCREENSHOT_LOG_DIR:-}" ]]; then
  LOG_DIR="$SCREENSHOT_LOG_DIR"
  mkdir -p -- "$LOG_DIR"
  if [[ -L "$LOG_DIR" || ! -d "$LOG_DIR" || "$(stat -c %u -- "$LOG_DIR")" != "$(id -u)" ]]; then
    echo "refusing unsafe screenshot log directory: $LOG_DIR" >&2
    exit 1
  fi
  chmod 700 -- "$LOG_DIR"
else
  LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/logbook-screenshots.XXXXXX")" || exit 1
fi

backend_up() { curl -sf -m 2 -o /dev/null "$BACKEND_URL/health"; }
frontend_up() { curl -sf -m 2 -o /dev/null "$FRONTEND_URL/"; }
db_up() { mariadb -e "SELECT 1" >/dev/null 2>&1 || mysql -e "SELECT 1" >/dev/null 2>&1; }
redis_up() { redis-cli ping >/dev/null 2>&1; }

if [[ "${1:-}" == "--status" ]]; then
  for check in db_up redis_up backend_up frontend_up; do
    if $check; then printf '%-12s up\n' "${check%_up}"; else printf '%-12s DOWN\n' "${check%_up}"; fi
  done
  exit 0
fi

# MariaDB needs its socket directory to exist and be owned by mysql; a container
# restart wipes /run.
if ! db_up; then
  echo "starting mariadb..."
  mkdir -p /run/mysqld && chown mysql:mysql /run/mysqld 2>/dev/null
  setsid mariadbd --user=mysql >"$LOG_DIR/mariadb.log" 2>&1 &
fi

if ! redis_up; then
  echo "starting redis..."
  setsid redis-server >"$LOG_DIR/redis.log" 2>&1 &
fi

until db_up; do sleep 2; done
until redis_up; do sleep 1; done
echo "database and cache ready"

# The backend runs from a virtualenv where one exists, and from the system
# interpreter where the dependencies were installed globally instead. Hardcoding
# `.venv/bin/python` fails exactly when this script is most needed: a container
# reclaim wipes the virtualenv along with everything else, and the failure
# surfaces as one line in a log file seven minutes later, after the readiness
# loop gives up, rather than as an error here.
backend_python() {
  if [[ -x "$REPO_ROOT/backend/.venv/bin/python" ]]; then
    echo "$REPO_ROOT/backend/.venv/bin/python"
  else
    command -v python3
  fi
}

# Onboarding records encryption-key custody and refuses without a key, so a
# backend started with none fails bootstrap_demo.py at that step — after the
# organization and administrator already exist, which leaves a half-onboarded
# database that cannot be resumed. When nothing configures the keys, a pair is
# generated once and kept outside the repository, and reused on every later
# run: data encrypted under one key is unreadable under the next, so a fresh
# pair per run would break the database the previous run seeded.
#
# SECRET_KEY is supplied the same way and for the same reason. A development
# backend starts without one, but it cannot sign a session, so onboarding fails
# at the administrator step with the organization already made.
KEY_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/logbook-screenshots"
KEY_FILE="$KEY_DIR/demo-keys.env"

load_demo_keys() {
  mkdir -p -- "$KEY_DIR" || return 1
  if [[ -L "$KEY_DIR" || "$(stat -c %u -- "$KEY_DIR")" != "$(id -u)" ]]; then
    echo "refusing unsafe key directory: $KEY_DIR" >&2
    return 1
  fi
  chmod 700 -- "$KEY_DIR"
  if [[ ! -e "$KEY_FILE" ]]; then
    "$PYTHON" -c 'import secrets
print("ENCRYPTION_KEY=" + secrets.token_hex(32))
print("ENCRYPTION_SALT=" + secrets.token_hex(16))' >"$KEY_FILE" || return 1
    chmod 600 -- "$KEY_FILE"
    echo "generated demo keys in $KEY_FILE" >&2
  fi
  if [[ -L "$KEY_FILE" || "$(stat -c %u -- "$KEY_FILE")" != "$(id -u)" ]]; then
    echo "refusing unsafe key file: $KEY_FILE" >&2
    return 1
  fi
  # A file written before this script supplied SECRET_KEY holds only the pair,
  # which has to stay: the database it seeded is unreadable without it.
  if ! grep -q '^SECRET_KEY=' "$KEY_FILE"; then
    "$PYTHON" -c 'import secrets
print("SECRET_KEY=" + secrets.token_hex(32))' >>"$KEY_FILE" || return 1
  fi
  # Parsed, never sourced, and checked against the exact shape written above.
  local key salt secret
  key="$(sed -n 's/^ENCRYPTION_KEY=//p' "$KEY_FILE")"
  salt="$(sed -n 's/^ENCRYPTION_SALT=//p' "$KEY_FILE")"
  secret="$(sed -n 's/^SECRET_KEY=//p' "$KEY_FILE")"
  if [[ ! "$key" =~ ^[0-9a-f]{64}$ || ! "$salt" =~ ^[0-9a-f]{32}$ ||
    ! "$secret" =~ ^[0-9a-f]{64}$ ]]; then
    echo "malformed key file: $KEY_FILE (delete it to regenerate)" >&2
    return 1
  fi
  # Only what is missing, so a key somebody configured is never replaced.
  [[ "${HAS_KEYS:-0}" == "1" ]] || export ENCRYPTION_KEY="$key" ENCRYPTION_SALT="$salt"
  [[ "${HAS_SECRET:-0}" == "1" ]] || export SECRET_KEY="$secret"
}

clamd_reachable() {
  "$PYTHON" -c 'import socket, sys
socket.create_connection((sys.argv[1], int(sys.argv[2])), timeout=2).close()' \
    "$1" "$2" >/dev/null 2>&1
}

# A locally installed ClamAV is started on loopback rather than falling back
# to scanning off: with scanning off the backend shows administrators a
# critical banner on every page, and it ends up in every screenshot taken as
# one. Needs the clamav-daemon package and its signatures (run `freshclam`
# once); clamd refuses to start without them. Runs as the invoking user, so no
# root is needed as long as the signature directory is readable.
CLAMD_DB_DIR="${CLAMD_DB_DIR:-/var/lib/clamav}"

start_local_clamd() {
  local clamd
  clamd="$(command -v clamd || ([[ -x /usr/sbin/clamd ]] && echo /usr/sbin/clamd))"
  [[ -n "$clamd" ]] || return 1
  compgen -G "$CLAMD_DB_DIR/*.c[lv]d" >/dev/null || return 1
  if ! clamd_reachable 127.0.0.1 3310; then
    echo "starting clamd (loading signatures takes a minute)..."
    printf '%s\n' "TCPSocket 3310" "TCPAddr 127.0.0.1" \
      "DatabaseDirectory $CLAMD_DB_DIR" "Foreground yes" >"$LOG_DIR/clamd.conf"
    setsid nohup "$clamd" --config-file="$LOG_DIR/clamd.conf" \
      >"$LOG_DIR/clamd.log" 2>&1 </dev/null &
    local deadline=$((SECONDS + 180))
    until clamd_reachable 127.0.0.1 3310; do
      if ((SECONDS > deadline)); then
        echo "clamd did not come up; see $LOG_DIR/clamd.log" >&2
        return 1
      fi
      sleep 3
    done
  fi
  export CLAMAV_HOST=127.0.0.1 CLAMAV_PORT=3310
}

# setsid detaches these from the calling shell so they survive it exiting.
if ! backend_up; then
  echo "starting backend..."
  cd "$REPO_ROOT/backend" || exit 1
  PYTHON="$(backend_python)"
  if [[ -z "$PYTHON" ]]; then
    echo "no python interpreter found for the backend" >&2
    exit 1
  fi
  # Import the app before backgrounding it. uvicorn exits on an import error,
  # which otherwise looks identical to a slow start until the deadline passes.
  if ! "$PYTHON" -c "import uvicorn, main" >"$LOG_DIR/backend-import.log" 2>&1; then
    echo "backend dependencies are not installed for $PYTHON:" >&2
    tail -5 "$LOG_DIR/backend-import.log" >&2
    echo "run: pip install -r backend/requirements.txt" >&2
    exit 1
  fi
  # Read what the backend will actually see, .env included, rather than
  # guessing from this shell's environment.
  if ! read -r HAS_KEYS HAS_SECRET SCAN_ON SCAN_HOST SCAN_PORT < <(
    "$PYTHON" -c 'from app.core.config import settings as s
print(int(bool(s.ENCRYPTION_KEY and s.ENCRYPTION_SALT)), int(bool(s.SECRET_KEY)), int(s.CLAMAV_ENABLED), s.CLAMAV_HOST, s.CLAMAV_PORT)' \
      2>>"$LOG_DIR/backend-import.log"
  ); then
    echo "could not read the backend configuration; see $LOG_DIR/backend-import.log" >&2
    exit 1
  fi
  if [[ "$HAS_KEYS" != "1" || "$HAS_SECRET" != "1" ]]; then
    load_demo_keys || exit 1
  fi
  # Uploads fail closed without a reachable clamd, so on a host that does not
  # run one every seeded document and attachment is refused with a 503. A
  # local ClamAV is started if one is installed; failing that, this stack —
  # loopback-only, storing only the seeder's own fixture files — runs with
  # scanning off. Only when nobody chose otherwise: an explicit CLAMAV_ENABLED
  # or CLAMAV_HOST in the environment is always respected.
  if [[ "$SCAN_ON" == "1" && -z "${CLAMAV_ENABLED+x}" ]] &&
    ! clamd_reachable "$SCAN_HOST" "$SCAN_PORT" &&
    ! { [[ -z "${CLAMAV_HOST+x}" ]] && start_local_clamd; }; then
    echo "WARNING: no ClamAV daemon at $SCAN_HOST:$SCAN_PORT; starting the demo backend with" \
      "CLAMAV_ENABLED=false, so uploads are accepted unscanned." >&2
    echo "         Every page then shows administrators a malware-scanning banner, so admin" \
      "screenshots from this stack are not fit to commit." >&2
    echo "         Install clamav-daemon and run freshclam, or export CLAMAV_ENABLED=true." >&2
    export CLAMAV_ENABLED=false
  fi
  setsid nohup "$PYTHON" -m uvicorn main:app --host 127.0.0.1 --port 3001 \
    >"$LOG_DIR/backend.log" 2>&1 </dev/null &
fi

if ! frontend_up; then
  # npm writes node_modules/.package-lock.json on every install. A lockfile
  # newer than it means main has added or moved a dependency since: Vite then
  # fails only the pages that import it, and only in the browser, as an error
  # overlay the capture photographs and every later click lands on.
  installed="$REPO_ROOT/node_modules/.package-lock.json"
  if [[ ! -e "$installed" || "$REPO_ROOT/package-lock.json" -nt "$installed" ]]; then
    echo "frontend dependencies are older than package-lock.json" >&2
    echo "run: npm ci   (from $REPO_ROOT)" >&2
    exit 1
  fi
  echo "starting frontend..."
  cd "$REPO_ROOT/frontend" || exit 1
  VITE_BACKEND_URL="$BACKEND_URL" setsid nohup npm run dev \
    >"$LOG_DIR/frontend.log" 2>&1 </dev/null &
fi

# The backend rebuilds its schema on a cold database, which is slow but bounded.
deadline=$((SECONDS + 420))
until backend_up && frontend_up; do
  if (( SECONDS > deadline )); then
    echo "timed out waiting for the stack; see $LOG_DIR/backend.log" >&2
    exit 1
  fi
  sleep 3
done

echo "stack ready — backend $BACKEND_URL, frontend $FRONTEND_URL"
