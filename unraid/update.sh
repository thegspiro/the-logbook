#!/usr/bin/env bash
#
# ============================================
# THE LOGBOOK - SAFE UPDATE SCRIPT (Unraid, build-from-source)
# ============================================
# Pulls the latest code, rebuilds the images, and recreates the containers
# WITHOUT putting the database at risk. Designed for the build-from-source
# Unraid deployment (docker-compose-build-from-source.yml).
#
# What it does, in order:
#   1. Pre-flight checks (git repo, compose available, clean tree)
#   2. Takes a CONSISTENT database dump via mysqldump and verifies it
#   3. Fast-forwards the git checkout to the latest code
#   4. Reconciles the compose build contexts with the pulled Dockerfiles
#   5. Rebuilds images and recreates containers (never with `-v`)
#   6. Waits for the backend to report healthy (migrations run on startup)
#
# On any failure after the backup is taken, it prints exact rollback
# instructions (restore the dump + check out the previous commit).
#
# Usage:
#   ./unraid/update.sh                 # normal safe update from main
#   ./unraid/update.sh --branch main   # explicit branch
#   ./unraid/update.sh --no-cache      # force a clean rebuild
#   ./unraid/update.sh -y              # skip the confirmation prompt
#   ./unraid/update.sh --skip-backup   # NOT recommended; skips the dump
# ============================================

set -euo pipefail

# ---- Configuration -------------------------------------------------------

# INSTALL_DIR is the repo root: this script lives in <root>/unraid/.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="$(dirname "$SCRIPT_DIR")"

# Where pre-update dumps are written. Matches the backups bind-mount used by
# the compose file so dumps land on the array, not inside the container.
BACKUP_DIR="/mnt/user/backups/the-logbook"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"

BRANCH="main"
NO_CACHE=""
ASSUME_YES=""
SKIP_BACKUP=""

# ---- Output helpers ------------------------------------------------------

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}ℹ${NC} $1"; }
success() { echo -e "${GREEN}✓${NC} $1"; }
warn()    { echo -e "${YELLOW}⚠${NC} $1"; }
err()     { echo -e "${RED}✗${NC} $1" >&2; }

# ---- Argument parsing ----------------------------------------------------

while [ $# -gt 0 ]; do
    case "$1" in
        --branch)      BRANCH="${2:?--branch needs a value}"; shift 2 ;;
        --no-cache)    NO_CACHE="--no-cache"; shift ;;
        -y|--yes)      ASSUME_YES="1"; shift ;;
        --skip-backup) SKIP_BACKUP="1"; shift ;;
        -h|--help)
            # The comment block at the top of this file.
            awk 'NR > 1 { if (!/^#/) exit; print }' "$0"; exit 0 ;;
        *)
            err "Unknown option: $1"; exit 2 ;;
    esac
done

# ---- Detect the compose command -----------------------------------------
# Unraid's Compose Manager plugin provides Docker Compose v2 as the
# `docker compose` subcommand. Older installs used the standalone
# `docker-compose` binary. Support whichever is present.

if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
else
    err "Neither 'docker compose' nor 'docker-compose' is available."
    err "Install the Docker Compose Manager plugin from Unraid Community Applications."
    exit 1
fi

cd "$INSTALL_DIR"

# ---- Pre-flight checks ---------------------------------------------------

info "Install directory: $INSTALL_DIR"
info "Compose command:   $COMPOSE"
info "Update branch:     $BRANCH"

if [ ! -d "$INSTALL_DIR/.git" ]; then
    err "$INSTALL_DIR is not a git checkout — cannot pull updates here."
    exit 1
fi

if [ ! -f "$INSTALL_DIR/docker-compose.yml" ]; then
    err "No docker-compose.yml in $INSTALL_DIR."
    err "Copy it first: cp unraid/docker-compose-build-from-source.yml docker-compose.yml"
    exit 1
fi

# ---- Reconcile the docker-compose.yml deploy artifact --------------------
# The build-from-source install copies the (git-tracked) build-from-source
# compose file over the (also git-tracked) root docker-compose.yml. That
# leaves the working tree permanently "dirty" on docker-compose.yml and would
# block `git pull`. Handle that expected artifact explicitly:
#   - identical to the template  -> restore the tracked file for a clean pull,
#     then re-apply the (possibly updated) template afterwards.
#   - customized by the user     -> stop, preserve their file, and point them
#     at docker-compose.override.yml so future updates stay clean.
COMPOSE_TEMPLATE="unraid/docker-compose-build-from-source.yml"
REAPPLY_COMPOSE=""
if [ -f "$COMPOSE_TEMPLATE" ] && ! git diff --quiet -- docker-compose.yml 2>/dev/null; then
    if diff -q docker-compose.yml "$COMPOSE_TEMPLATE" >/dev/null 2>&1; then
        REAPPLY_COMPOSE="1"
        info "docker-compose.yml matches the build-from-source template; will refresh it after pull."
    else
        BAK="docker-compose.yml.bak.$(date +%Y%m%d_%H%M%S)"
        cp docker-compose.yml "$BAK"
        err "docker-compose.yml differs from the standard build-from-source template."
        err "A copy was saved to: $BAK"
        err "  • If you customized it: move your changes into docker-compose.override.yml"
        err "    (git-ignored) so updates don't conflict, then re-run."
        err "  • If you did NOT customize it (just a stale copy), reset it and re-run:"
        err "        cp $COMPOSE_TEMPLATE docker-compose.yml"
        err "Aborting to protect your changes."
        exit 1
    fi
fi

reapply_compose() {
    # Re-apply the build-from-source template over docker-compose.yml. Safe to
    # call repeatedly. Used after a successful pull (refresh) and by the
    # rollback trap (restore the working deploy file after a failed pull).
    [ -n "$REAPPLY_COMPOSE" ] || return 0
    if [ -f "$COMPOSE_TEMPLATE" ]; then
        cp "$COMPOSE_TEMPLATE" docker-compose.yml
    else
        warn "Template $COMPOSE_TEMPLATE missing — leaving docker-compose.yml as-is."
    fi
}

# A dirty working tree (other than the expected docker-compose.yml artifact)
# means real local edits that could tangle with the pull. Refuse those.
# --untracked-files=no ignores gitignored/created files (.env, *.old, backups).
DIRTY="$(git status --porcelain --untracked-files=no | grep -vE '[ /]docker-compose\.yml$' || true)"
if [ -n "$DIRTY" ]; then
    err "Working tree has uncommitted changes. Commit, stash, or revert them first:"
    printf '%s\n' "$DIRTY" >&2
    exit 1
fi

PREV_COMMIT="$(git rev-parse HEAD)"
info "Current commit:    ${PREV_COMMIT:0:12}"

# ---- Rollback guidance (printed by the error trap) -----------------------

BACKUP_FILE=""
print_rollback() {
    # Restore the working deploy compose file first (a failed pull may have
    # left the git-tracked version in place), then print recovery steps.
    reapply_compose
    echo
    err "Update failed. Your data is intact. To roll back the code:"
    echo -e "    ${YELLOW}cd $INSTALL_DIR && git checkout $PREV_COMMIT${NC}" >&2
    echo -e "    ${YELLOW}$COMPOSE up -d --build${NC}" >&2
    if [ -n "$BACKUP_FILE" ] && [ -f "$BACKUP_FILE" ]; then
        echo >&2
        err "To restore the database from the pre-update dump:"
        echo -e "    ${YELLOW}gunzip -c '$BACKUP_FILE' | $COMPOSE exec -T db \\
      sh -c 'mysql -uroot -p\"\$MYSQL_ROOT_PASSWORD\" \"\$MYSQL_DATABASE\"'${NC}" >&2
    fi
}
trap 'print_rollback' ERR

# ---- Confirmation --------------------------------------------------------

if [ -z "$ASSUME_YES" ]; then
    echo
    warn "This will back up the DB, pull '$BRANCH', rebuild, and recreate containers."
    printf "Proceed? [y/N] "
    read -r reply
    case "$reply" in
        [yY]|[yY][eE][sS]) ;;
        *) info "Aborted."; trap - ERR; exit 0 ;;
    esac
fi

# ---- Step 1: Consistent database backup ----------------------------------
# mysqldump --single-transaction takes a point-in-time consistent snapshot of
# InnoDB tables WITHOUT locking writes — unlike cp -r of a live data dir, which
# yields a torn, unrecoverable copy. Credentials are read from the db
# container's own environment so no secrets touch the host process list.

if [ -n "$SKIP_BACKUP" ]; then
    warn "Skipping database backup (--skip-backup). No rollback dump will exist."
else
    info "Backing up the database (consistent mysqldump)..."
    # Database dumps contain sensitive application data. Do not inherit the
    # invoking user's commonly permissive umask, and also correct an existing
    # backup directory that may have been created by an older script version.
    # Put back afterwards: the pull below creates files the images copy, and a
    # web server inside one cannot read what only root may read.
    PREV_UMASK="$(umask)"
    umask 077
    mkdir -p "$BACKUP_DIR"
    chmod 700 "$BACKUP_DIR"

    # Resolve the db container and confirm it is actually running. `ps -q`
    # prints the container id (empty if the service has no container); inspect
    # confirms Running=true. Grepping `ps` text is unreliable — Compose v2
    # prints a header row even when nothing is up.
    DB_CID="$($COMPOSE ps -q db 2>/dev/null || true)"
    if [ -z "$DB_CID" ] || \
       [ "$(docker inspect -f '{{.State.Running}}' "$DB_CID" 2>/dev/null)" != "true" ]; then
        err "The 'db' service isn't running — cannot take a backup."
        err "Start it first ($COMPOSE up -d db) or re-run with --skip-backup."
        exit 1
    fi

    BACKUP_FILE="$BACKUP_DIR/preupdate_$(date +%Y%m%d_%H%M%S).sql.gz"

    # Dump inside the container using its own MYSQL_* env vars, gzip on the host.
    # `set -o pipefail` (already on) makes a mysqldump failure fail the pipe.
    if $COMPOSE exec -T db sh -c \
        'exec mysqldump --single-transaction --routines --triggers \
            -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' \
        2>/dev/null | gzip > "$BACKUP_FILE"; then
        chmod 600 "$BACKUP_FILE"
    else
        err "mysqldump failed. Aborting before any code changes."
        rm -f "$BACKUP_FILE"
        BACKUP_FILE=""
        exit 1
    fi

    # Verify the archive is non-trivial and not corrupt before trusting it.
    if [ ! -s "$BACKUP_FILE" ] || ! gzip -t "$BACKUP_FILE" 2>/dev/null; then
        err "Backup file is empty or corrupt: $BACKUP_FILE"
        rm -f "$BACKUP_FILE"
        BACKUP_FILE=""
        exit 1
    fi

    BACKUP_SIZE="$(du -h "$BACKUP_FILE" | cut -f1)"
    success "Database backed up: $BACKUP_FILE ($BACKUP_SIZE)"

    umask "$PREV_UMASK"

    # Prune old pre-update dumps so /mnt/user/backups doesn't grow forever.
    find "$BACKUP_DIR" -name 'preupdate_*.sql.gz' -type f \
        -mtime +"$RETENTION_DAYS" -delete 2>/dev/null || true
fi

# ---- Step 2: Pull the latest code (fast-forward only) --------------------
# --ff-only refuses to create a merge commit: if the branch has diverged the
# pull fails loudly instead of silently merging unexpected history.

info "Fetching origin/$BRANCH..."
git fetch origin "$BRANCH"

if git merge-base --is-ancestor "origin/$BRANCH" HEAD 2>/dev/null; then
    info "Already up to date with origin/$BRANCH."
    if [ -z "$NO_CACHE" ]; then
        info "Nothing new to build. Re-run with --no-cache to force a rebuild."
        trap - ERR
        exit 0
    fi
    warn "Rebuilding anyway (--no-cache requested)."
else
    # Restore the tracked docker-compose.yml so checkout/pull can't fail on the
    # locally-modified deploy artifact; we re-apply the template right after.
    [ -n "$REAPPLY_COMPOSE" ] && git checkout -- docker-compose.yml
    git checkout "$BRANCH"
    git pull --ff-only origin "$BRANCH"
    reapply_compose
    success "Code updated to $(git rev-parse --short HEAD)."
fi

# ---- Step 2b: Reconcile build contexts with the pulled Dockerfiles -------
# A pull can change what a Dockerfile copies out of its build context — 2c93c7c
# moved the frontend context to the repository root so `npm ci` could reach the
# workspace lockfile. A compose file still naming the old context passes
# `docker compose config` and then fails the build minutes later. Catch it here,
# before the rebuild, and repair the context in place.

SYNC_CONTEXTS="$INSTALL_DIR/scripts/sync-compose-build-context.sh"
if [ -x "$SYNC_CONTEXTS" ]; then
    info "Checking build contexts against the pulled Dockerfiles..."
    "$SYNC_CONTEXTS" --fix -f docker-compose.yml
else
    warn "$SYNC_CONTEXTS not found — skipping the build-context check."
fi

# ---- Step 2c: Give the backend its folders -------------------------------
# The backend runs as uid 1000. Installs set up before 2026-12-12 handed these
# folders to Unraid's 99:100, read-only to it, and the default audit archive
# folder now lives inside data/. Mirrors create_directories in
# unraid-setup.sh, which does the same on a fresh install.

APPDATA_DIR="${APPDATA_DIR:-/mnt/user/appdata/the-logbook}"

give_backend_folders() {
    local dir archive data_real
    # data/ is the backend's, so it could have put a symlink where the
    # archive folder goes; refuse one rather than chown its target. data/,
    # uploads/ and logs/ themselves are in the install folder, which only
    # root writes, so a symlink there is the operator's and is followed
    # (the trailing slash), as unraid-setup.sh does.
    archive="$APPDATA_DIR/data/audit_archives"
    if [ -L "$archive" ]; then
        err "$archive is a symbolic link; remove it and re-run."
        return 1
    fi
    if [ "$(id -u)" -ne 0 ]; then
        warn "Not running as root, so the backend's folders were left as they are."
        warn "If uploads or the audit archive fail, run as root:"
        warn "    chown -hR 1000:1000 '$APPDATA_DIR/data/' '$APPDATA_DIR/uploads/' '$APPDATA_DIR/logs/'"
        return 0
    fi
    for dir in data uploads logs; do
        if [ -d "$APPDATA_DIR/$dir" ]; then
            chown -hR 1000:1000 "$APPDATA_DIR/$dir/" || return 1
        fi
    done
    # A custom AUDIT_ARCHIVE_DIR in .env is the operator's to provision.
    if [ -d "$APPDATA_DIR/data" ] && ! grep -q '^AUDIT_ARCHIVE_DIR=' .env 2>/dev/null; then
        mkdir -p "$archive" || return 1
        # Resolved here, before entering the archive: APPDATA_DIR may be
        # relative to the checkout, and would name nothing from inside it.
        # CDPATH is cleared so a relative path cannot be found somewhere else.
        data_real="$(CDPATH='' cd -P -- "$APPDATA_DIR/data" && pwd -P)" || return 1
        # The backend can still write data/ while this runs, so the check
        # above can be raced, and chmod follows links. Change the folder from
        # inside instead, as unraid-setup.sh does: cd -P lands in the real
        # folder, which must resolve to data/audit_archives, and "." stays
        # that folder whatever the path points to afterwards.
        if ! (CDPATH='' cd -P -- "$archive" \
            && [ "$(pwd -P)" = "$data_real/audit_archives" ] \
            && chown -hR 1000:1000 . && chmod 700 .); then
            err "Could not secure $archive; check that it is a folder and re-run."
            return 1
        fi
    fi
    return 0
}

# Called as an if condition, which suspends set -e inside the function, so each
# step above returns its own failure.
if ! give_backend_folders; then
    err "Could not give the backend its folders; nothing was rebuilt."
    exit 1
fi

# ---- Step 3: Rebuild images ---------------------------------------------

info "Building images${NO_CACHE:+ (no cache)}... this can take 15-20 minutes."
# shellcheck disable=SC2086
$COMPOSE build $NO_CACHE

# ---- Step 4: Recreate containers (volumes preserved) --------------------
# Plain `up -d` recreates only what changed and NEVER touches the mysql/redis
# bind mounts. The destructive `-v` flag is intentionally absent.

info "Recreating containers..."
$COMPOSE up -d

# The database-affecting steps are done. From here a non-zero exit means
# "watch the logs", not "roll back" — so drop the rollback trap to avoid
# printing a misleading banner when the backend is merely still migrating.
trap - ERR

# ---- Step 5: Wait for the backend to report READY ------------------------
# The backend runs Alembic migrations synchronously during startup (main.py
# lifespan), and only sets ready=true AFTER migrations + service init finish
# (main.py:1766). It also serves /health with HTTP 200 while still starting
# (ready=false), so we must wait for the ready flag, not just a 2xx response.
# The normal migration path is incremental `alembic upgrade` — it never drops
# data. The destructive fast-path only runs on an empty/uninitialised DB.

BACKEND_PORT="7881"
if [ -f "$INSTALL_DIR/.env" ]; then
    _port_line="$(grep -E '^BACKEND_PORT=' "$INSTALL_DIR/.env" 2>/dev/null | tail -n1 || true)"
    [ -n "$_port_line" ] && BACKEND_PORT="${_port_line#BACKEND_PORT=}"
fi
# Strip anything that isn't a digit (quotes, spaces, or a stray CR from a
# .env saved with Windows line endings) so the URL is well-formed.
BACKEND_PORT="$(printf '%s' "$BACKEND_PORT" | tr -cd '0-9')"
[ -n "$BACKEND_PORT" ] || BACKEND_PORT="7881"

info "Waiting for the backend to report ready (http://localhost:$BACKEND_PORT/health)..."
READY=""
for _ in $(seq 1 120); do   # up to ~10 minutes (a large migration can be slow)
    if grep -Eq '"ready"[[:space:]]*:[[:space:]]*true' \
        <<<"$(curl -fsS "http://localhost:$BACKEND_PORT/health" 2>/dev/null)"; then
        READY="1"
        break
    fi
    sleep 5
done

if [ -z "$READY" ]; then
    echo
    warn "Backend is not 'ready' yet after ~10 minutes."
    warn "Migrations may still be running, or startup may have errored. Watch the logs:"
    echo -e "    ${YELLOW}$COMPOSE logs -f backend${NC}"
    warn "If startup failed, roll back with:"
    echo -e "    ${YELLOW}git checkout $PREV_COMMIT && $COMPOSE up -d --build${NC}"
    [ -n "$BACKUP_FILE" ] && \
        echo -e "    ${YELLOW}# DB dump for restore: $BACKUP_FILE${NC}"
    exit 1
fi

echo
success "Update complete — backend reports ready."
$COMPOSE ps
echo
info "Previous commit was ${PREV_COMMIT:0:12} (use it to roll back if needed)."
if [ -n "$BACKUP_FILE" ]; then
    info "Pre-update DB dump: $BACKUP_FILE"
fi
