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

# br_monthly_candidates DIR MONTHS
# Prints, oldest first, the name (logbook_backup_YYYYMMDD_HHMMSS) of each
# archive from this month or the MONTHS months before it that has all its files.
br_monthly_candidates() {
    local dir="$1" months="$2" oldest f name month last="" last_index=0
    [[ "$months" -gt 0 ]] || return 0
    oldest=$(($(br_month_index "$(date +%Y%m)") - months))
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
        if [[ "$month" != "$last" ]]; then
            last="$month"
            last_index="$(br_month_index "$month")"
        fi
        [[ "$last_index" -lt "$oldest" ]] || printf '%s\n' "$name"
    done
}

# br_check_archive DIR NAME
# 0: matches its published checksum, or has none (a restore accepts that too).
# 1: damaged. 2: could not be read, so nothing is known about it.
br_check_archive() {
    local f expected actual rc=2
    for f in "$1/$2.tar.gz" "$1/$2.tar.gz.enc"; do
        [[ -s "$f" ]] || continue
        [[ -s "$f.sha256" ]] || return 0
        expected="$(cut -d' ' -f1 "$f.sha256")" || continue
        actual="$(sha256sum < "$f")" || continue
        [[ "${actual%% *}" != "$expected" ]] || return 0
        rc=1
    done
    return "$rc"
}

# br_monthly_archive DIR NAME...
# Prints which of one month's archives (oldest first) is its monthly copy: the
# first that is not damaged. Prints nothing when that cannot be established,
# and the caller then deletes none of them.
br_monthly_archive() {
    local dir="$1" name rc
    shift
    # The only one left is kept whatever its state. This is also what spares a
    # settled month from being read in full every night.
    if [[ $# -eq 1 ]]; then
        printf '%s' "$1"
        return 0
    fi
    for name in "$@"; do
        rc=0
        br_check_archive "$dir" "$name" || rc=$?
        case "$rc" in
            0)
                printf '%s' "$name"
                return 0
                ;;
            1) echo "[backup] WARNING: $name does not match its checksum and is not kept as a monthly backup" >&2 ;;
            *) break ;;
        esac
    done
    echo "[backup] WARNING: no intact backup could be confirmed for ${1:15:6}; all of that month's are kept" >&2
}

# br_prune DIR RETENTION_DAYS MONTHS
# Deletes the archives past both rules, each with its .key and .sha256. When a
# setting is not a number it deletes nothing: a typo must not cost backups.
br_prune() {
    local dir="$1" days="$2" months="$3" candidates old f name month failed=0
    local -a in_month
    local -A monthly=()
    if [[ ! "$days" =~ ^[0-9]+$ || ! "$months" =~ ^[0-9]+$ ]]; then
        echo "[backup] ERROR: BACKUP_RETENTION_DAYS ($days) and BACKUP_RETENTION_MONTHS ($months) must be whole numbers; no old backup was removed" >&2
        return 1
    fi
    months=$((10#$months))
    candidates="$(br_monthly_candidates "$dir" "$months")" || return 1
    # Top level only: an archive being encrypted by an overlapping run sits in a
    # subfolder, where the monthly rule above cannot see it to protect it.
    old="$(find "$dir" -maxdepth 1 -name 'logbook_backup_*.tar.gz*' -type f -mtime +"$days")" || return 1
    while IFS= read -r f; do
        [[ -n "$f" ]] || continue
        name="${f##*/}"
        name="${name%%.*}"
        if grep -qxF -- "$name" <<<"$candidates"; then
            month="${name:15:6}"
            if [[ -z "${monthly[$month]+set}" ]]; then
                mapfile -t in_month < <(grep "^logbook_backup_$month" <<<"$candidates")
                monthly[$month]="$(br_monthly_archive "$dir" "${in_month[@]}")"
            fi
            [[ -n "${monthly[$month]}" && "${monthly[$month]}" != "$name" ]] || continue
        fi
        rm -f -- "$f" || failed=1
    done <<<"$old"
    return "$failed"
}
