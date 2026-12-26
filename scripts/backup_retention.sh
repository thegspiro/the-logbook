#!/bin/bash
# ============================================
# THE LOGBOOK - BACKUP RETENTION LIBRARY
# ============================================
# Sourced by backup.sh and backup-sidecar.sh, so both prune a backups directory
# by the same rule:
#
#   * every archive from the last RETENTION_DAYS days is kept; and
#   * the first archive of each calendar month is kept for MONTHS more months,
#     so damage nobody noticed for weeks can still be undone.
#
# The month comes from the archive's name, not its modification time: encrypting
# an existing archive, or copying the directory to a new disk, resets the time.
#
# "First of the month" rather than "last" because it never changes once written,
# so an offsite copy receives each monthly archive once.
# ============================================

# br_month_index YYYYMM: a count of months, so months can be subtracted.
br_month_index() {
    # 10# because "08" and "09" are otherwise invalid octal numbers.
    printf '%s' $((10#${1:0:4} * 12 + 10#${1:4:2}))
}

# br_monthly_archives DIR MONTHS
# Prints the name (logbook_backup_YYYYMMDD_HHMMSS) of each archive kept as a
# monthly copy: this month's and those of the MONTHS months before it.
br_monthly_archives() {
    local dir="$1" months="$2" oldest f name month last=""
    [[ "$months" -gt 0 ]] || return 0
    oldest=$(($(br_month_index "$(date +%Y%m)") - months))
    # The glob sorts by name, which is by time.
    for f in "$dir"/logbook_backup_[0-9]*.tar.gz "$dir"/logbook_backup_[0-9]*.tar.gz.enc; do
        [[ -s "$f" ]] || continue
        # An encrypted archive cannot be opened without its key file.
        [[ "$f" != *.enc || -s "$f.key" ]] || continue
        name="${f##*/}"
        name="${name%%.*}"
        [[ "$name" =~ ^logbook_backup_[0-9]{8}_[0-9]{6}$ ]] || continue
        printf '%s\n' "$name"
    done | sort -u | while IFS= read -r name; do
        month="${name:15:6}"
        [[ "$month" != "$last" ]] || continue
        last="$month"
        [[ "$(br_month_index "$month")" -ge "$oldest" ]] || continue
        printf '%s\n' "$name"
    done
}

# br_prune DIR RETENTION_DAYS MONTHS
# Deletes the archives past both rules, each with its .key and .sha256. When a
# setting is not a number it deletes nothing: a typo must not cost backups.
br_prune() {
    local dir="$1" days="$2" months="$3" monthly old f name failed=0
    if [[ ! "$days" =~ ^[0-9]+$ || ! "$months" =~ ^[0-9]+$ ]]; then
        echo "[backup] ERROR: BACKUP_RETENTION_DAYS ($days) and BACKUP_RETENTION_MONTHS ($months) must be whole numbers; no old backup was removed" >&2
        return 1
    fi
    months=$((10#$months))
    monthly="$(br_monthly_archives "$dir" "$months")" || return 1
    # Top level only: an archive being encrypted by an overlapping run sits in a
    # subfolder, where the monthly rule above cannot see it to protect it.
    old="$(find "$dir" -maxdepth 1 -name 'logbook_backup_*.tar.gz*' -type f -mtime +"$days")" || return 1
    while IFS= read -r f; do
        [[ -n "$f" ]] || continue
        name="${f##*/}"
        if grep -qxF -- "${name%%.*}" <<<"$monthly"; then
            continue
        fi
        rm -f -- "$f" || failed=1
    done <<<"$old"
    return "$failed"
}
