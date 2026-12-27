#!/bin/bash
# ============================================
# THE LOGBOOK - BACKUP SIDECAR
# ============================================
# Runs inside the `backup` service (docker-compose.prod.yml): a nightly
# mysqldump + uploads archive written to the backups volume, pruned after
# BACKUP_RETENTION_DAYS except for one archive a month, which is kept for
# BACKUP_RETENTION_MONTHS (scripts/backup_retention.sh), with an automated restore-verification drill
# (verify_backup.sh) every VERIFY_EVERY_N_BACKUPS runs.
#
# Archive layout matches scripts/backup.sh (database.sql.gz [+ uploads.tar.gz]
# inside logbook_backup_TIMESTAMP.tar.gz + .sha256), so `backup.sh --restore`
# and verify_backup.sh work on sidecar archives interchangeably.
#
# ENCRYPTION: when /keys holds a certificate (backup-recipient.pem) and/or a
# drill key (backup-drill.key), the archive is encrypted before it reaches the
# backups volume and only logbook_backup_T.tar.gz.enc + .enc.key + .sha256 are
# written (scripts/backup_crypto.sh describes the format). The plaintext archive
# is built in a temporary directory and never lands on the volume. With no key,
# backups stay plaintext and every run says so; see docs/BACKUP.md.
#
# The backups volume is LOCAL to the host: sync it offsite (see
# docs/BACKUP.md) — a backup on the host that died with the host is gone.
#
# Environment:
#   DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD   dump credentials
#   BACKUP_VERIFY_LOCAL  1 uses a private MySQL instance for the drill
#   DB_TLS_DIR           directory with ca.pem client.pem client.key; when present
#                        the dump connects over verified TLS (scripts/db_tls.sh)
#   BACKUP_KEYS_DIR      default /keys: backup-recipient.pem / backup-drill.key
#   BACKUP_ENCRYPT_EXISTING default true: encrypt plaintext archives once keys exist
#   BACKUP_TIME          HH:MM, default 02:00 (container timezone, UTC)
#   BACKUP_RETENTION_DAYS default 30
#   BACKUP_RETENTION_MONTHS default 12: also keep the first archive of each month
#                        this many months back (0 keeps no monthly archives)
#   VERIFY_EVERY_N_BACKUPS default 7 (0 disables the drill)
#   RUN_ONCE=1           single backup+verify cycle, then exit (testing)

set -euo pipefail

DB_HOST="${DB_HOST:-mysql}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-intranet_db}"
DB_USER="${DB_USER:-intranet_user}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_TIME="${BACKUP_TIME:-02:00}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
RETENTION_MONTHS="${BACKUP_RETENTION_MONTHS:-12}"
VERIFY_EVERY="${VERIFY_EVERY_N_BACKUPS:-7}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_COUNTER_FILE="$BACKUP_DIR/.verify_counter"
BACKUP_KEYS_DIR="${BACKUP_KEYS_DIR:-/keys}"
export BACKUP_KEYS_DIR

# shellcheck source=backup_crypto.sh
source "$SCRIPT_DIR/backup_crypto.sh"
# shellcheck source=backup_retention.sh
source "$SCRIPT_DIR/backup_retention.sh"
# shellcheck source=db_tls.sh
source "$SCRIPT_DIR/db_tls.sh"

# NOTE on error handling: run_backup is invoked as `run_backup || ...`, and
# POSIX errexit is IGNORED inside any function called in a || list — so `set -e`
# provides no protection here. Without the explicit per-step guards below, a
# failed mysqldump would still gzip/tar/checksum an EMPTY dump, publish it as a
# good backup, and then prune older (genuinely good) archives. Every step must
# therefore abort the run itself, and prune must only ever run after a
# successful publish.
run_backup() {
    local timestamp name workroot work archive plain
    timestamp="$(date +%Y%m%d_%H%M%S)"
    name="logbook_backup_${timestamp}"
    if ! workroot="$(mktemp -d)"; then
        echo "[backup] ERROR: mktemp failed — aborting run" >&2
        return 1
    fi
    work="$workroot/$name"
    if ! mkdir -p "$work" "$BACKUP_DIR"; then
        echo "[backup] ERROR: could not create $work / $BACKUP_DIR — aborting run" >&2
        rm -rf "$workroot"
        return 1
    fi

    if ! db_tls_args; then
        echo "[backup] ERROR: the database TLS files are incomplete — aborting run" >&2
        rm -rf "$workroot"
        return 1
    fi

    echo "[backup] $(date -Is) starting $name"
    # MYSQL_PWD keeps the password out of the process list;
    # --no-tablespaces avoids needing the PROCESS privilege (app user).
    # --column-statistics=0: a MariaDB server (docker-compose.arm.yml) does not
    # have the table this image's client otherwise reads, and the dump fails.
    if ! MYSQL_PWD="$DB_PASSWORD" mysqldump \
        -h"$DB_HOST" -P"$DB_PORT" -u"$DB_USER" \
        ${DB_TLS_ARGS[@]+"${DB_TLS_ARGS[@]}"} \
        --ignore-table="${DB_NAME}.sessions" "$DB_NAME" \
        --single-transaction --quick --lock-tables=false \
        --routines --triggers --no-tablespaces --column-statistics=0 \
        > "$work/database.sql"; then
        echo "[backup] ERROR: mysqldump failed — nothing published, nothing pruned" >&2
        rm -rf "$workroot"
        return 1
    fi
    if [[ ! -s "$work/database.sql" ]]; then
        echo "[backup] ERROR: mysqldump produced an empty dump — nothing published, nothing pruned" >&2
        rm -rf "$workroot"
        return 1
    fi
    if ! MYSQL_PWD="$DB_PASSWORD" mysqldump \
        -h"$DB_HOST" -P"$DB_PORT" -u"$DB_USER" \
        ${DB_TLS_ARGS[@]+"${DB_TLS_ARGS[@]}"} \
        --single-transaction --quick --lock-tables=false --no-tablespaces \
        --no-data --set-gtid-purged=OFF --column-statistics=0 "$DB_NAME" sessions >> "$work/database.sql"; then
        echo "[backup] ERROR: dumping the sessions schema failed — nothing published, nothing pruned" >&2
        rm -rf "$workroot"
        return 1
    fi
    if ! gzip "$work/database.sql"; then
        echo "[backup] ERROR: gzip of database dump failed — aborting run" >&2
        rm -rf "$workroot"
        return 1
    fi

    if [[ -d /uploads ]]; then
        if ! bk_archive_folder / uploads "$work/uploads.tar.gz"; then
            echo "[backup] ERROR: archiving /uploads failed — aborting run" >&2
            rm -rf "$workroot"
            return 1
        fi
    fi
    if [[ -d /audit_archives ]]; then
        if ! bk_archive_folder / audit_archives "$work/audit_archives.tar.gz"; then
            echo "[backup] ERROR: archiving /audit_archives failed — aborting run" >&2
            rm -rf "$workroot"
            return 1
        fi
    fi

    # The plaintext archive is built beside the work files, not in $BACKUP_DIR,
    # so an encrypted install never has it on the backups volume.
    plain="$workroot/$name.tar.gz"
    if ! tar -czf "$plain" -C "$workroot" "$name"; then
        echo "[backup] ERROR: writing the archive failed — aborting run" >&2
        rm -rf "$workroot"
        return 1
    fi
    if bk_encryption_configured; then
        archive="$BACKUP_DIR/$name.tar.gz.enc"
        if ! bk_encrypt_file "$plain" "$archive"; then
            echo "[backup] ERROR: encrypting the archive failed — nothing published, nothing pruned" >&2
            rm -f "$archive" "$archive.key"
            rm -rf "$workroot"
            return 1
        fi
    else
        echo "[backup] WARNING: no backup key in $BACKUP_KEYS_DIR — this archive is NOT encrypted. Run scripts/backup-keygen.sh (docs/BACKUP.md)." >&2
        archive="$BACKUP_DIR/$name.tar.gz"
        if ! mv "$plain" "$archive"; then
            echo "[backup] ERROR: writing $archive failed — removing partial archive" >&2
            rm -f "$archive"
            rm -rf "$workroot"
            return 1
        fi
    fi
    if ! (cd "$BACKUP_DIR" && sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256"); then
        echo "[backup] ERROR: checksumming $archive failed — removing archive" >&2
        rm -f "$archive" "$archive.key" "$archive.sha256"
        rm -rf "$workroot"
        return 1
    fi
    rm -rf "$workroot"
    echo "[backup] wrote $archive ($(du -h "$archive" | cut -f1))"

    # Archives taken before a key existed. A failure here must not fail the
    # nightly run: the new archive is already safely published.
    bk_encrypt_existing "$BACKUP_DIR" || echo "[backup] WARNING: some existing archives could not be encrypted" >&2

    # Prune ONLY after a verified-successful publish: pruning on a failed run
    # would delete good backups while adding a broken one.
    if br_prune "$BACKUP_DIR" "$RETENTION_DAYS" "$RETENTION_MONTHS"; then
        echo "[backup] pruned archives older than $RETENTION_DAYS days, except one a month for $RETENTION_MONTHS months"
    else
        echo "[backup] WARNING: old archives were not all pruned" >&2
    fi

    maybe_verify "$archive"
}

maybe_verify() {
    local archive="$1" counter=0 drill_rc=0
    [[ "$VERIFY_EVERY" -le 0 ]] && return 0
    [[ -f "$RUN_COUNTER_FILE" ]] && counter="$(cat "$RUN_COUNTER_FILE")"
    if [[ "$counter" != "failed" ]]; then
        counter=$((counter + 1))
    fi
    if [[ "$counter" == "failed" || "$counter" -ge "$VERIFY_EVERY" ]]; then
        echo "[backup] running restore-verification drill"
        if DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" \
            bash "$SCRIPT_DIR/verify_backup.sh" "$archive"; then
            counter=0
        else
            # A one-shot run may use a lower threshold than the nightly run.
            # Persist the failure independently of either run's threshold.
            echo "[backup] !!! RESTORE VERIFICATION FAILED — investigate now" >&2
            counter="failed"
            drill_rc=1
        fi
    fi
    echo "$counter" > "$RUN_COUNTER_FILE" || return 1
    # A backup that cannot be restored has failed, so the run is recorded as
    # failed and the application raises its notice until a drill passes.
    return "$drill_rc"
}

# Runs a backup and records the outcome where the application can read it, so
# an administrator sees an unencrypted install without reading container logs.
run_backup_recorded() {
    local rc=0 ok=true encrypted=false
    run_backup || rc=$?
    [[ "$rc" -eq 0 ]] || ok=false
    bk_encryption_configured && encrypted=true
    bk_write_status "$BACKUP_DIR" "$ok" "$encrypted" || true
    return "$rc"
}

seconds_until() {
    local target="$1" now target_epoch
    now="$(date +%s)"
    target_epoch="$(date -d "today $target" +%s)"
    if [[ "$target_epoch" -le "$now" ]]; then
        target_epoch="$(date -d "tomorrow $target" +%s)"
    fi
    echo $((target_epoch - now))
}

if [[ "${RUN_ONCE:-0}" == "1" ]]; then
    run_backup_recorded
    exit "$?"
fi

echo "[backup] sidecar started; daily at $BACKUP_TIME, retention ${RETENTION_DAYS}d plus one a month for $RETENTION_MONTHS months, verify every $VERIFY_EVERY run(s)"
while true; do
    sleep "$(seconds_until "$BACKUP_TIME")"
    # Run asynchronously so the function itself is not evaluated as part of
    # the conditional below (which would disable errexit inside the function).
    run_backup_recorded &
    backup_pid=$!
    if ! wait "$backup_pid"; then
        echo "[backup] !!! BACKUP RUN FAILED — investigate now" >&2
    fi
done
