#!/bin/bash
# ============================================
# THE LOGBOOK - BACKUP KEY SETUP
# ============================================
# Creates the keys that encrypt backups (see docs/BACKUP.md and
# scripts/backup_crypto.sh). Run once on the host, in the install directory:
#
#   ./scripts/backup-keygen.sh                 # drill key + new certificate
#   ./scripts/backup-keygen.sh --import-certificate my-backup-cert.pem
#   ./scripts/backup-keygen.sh --drill-key-only
#
# Two keys, two jobs:
#   backup-drill.key        lives on the server. Lets the nightly restore drill
#                           open the archive it just wrote. Anyone who controls
#                           the server can read backups with it.
#   backup-recipient.pem    the PUBLIC certificate, also on the server. Its
#                           private key is printed ONCE (or written where you
#                           say) and is never kept here: store it somewhere
#                           that does not share fate with this server. It is the
#                           only thing that protects backups taken before a
#                           server compromise, and the only way back if the
#                           drill key is lost.
#
# If both are lost, every encrypted backup is unrecoverable. That is the point.
#
# Once the keys are in place it runs a backup in the running backup service, so
# the first encrypted archive exists now and the application's "Backups are not
# encrypted" notice clears. The keys are kept whether or not that backup works.
#
# Options:
#   --keys-dir DIR            where to write the keys (default: BACKUP_KEYS_DIR,
#                             else ./backup-keys beside this script's parent)
#   --import-certificate F    use a certificate whose private key you hold
#                             elsewhere, instead of generating a pair
#   --drill-key-only          no certificate (backups are readable by anyone
#                             holding the server's drill key; not recommended)
#   --private-key-out FILE    write the generated private key here instead of
#                             printing it. Must be outside the keys directory.
#   --force                   replace existing keys. Backups made with the old
#                             keys stay readable only with the old keys, which
#                             are kept beside the new ones as *.old.<date>.
#   --yes                     skip the "have you saved it" confirmation
#   --no-backup               do not run a backup once the keys are in place
# ============================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
KEYS_DIR="${BACKUP_KEYS_DIR:-$PROJECT_DIR/backup-keys}"
IMPORT_CERT=""
DRILL_ONLY=false
PRIVATE_KEY_OUT=""
FORCE=false
ASSUME_YES=false
RUN_BACKUP=true

die() {
    echo "✗ $*" >&2
    exit 1
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --keys-dir) KEYS_DIR="${2:?--keys-dir needs a directory}"; shift 2 ;;
        --import-certificate) IMPORT_CERT="${2:?--import-certificate needs a file}"; shift 2 ;;
        --drill-key-only) DRILL_ONLY=true; shift ;;
        --private-key-out) PRIVATE_KEY_OUT="${2:?--private-key-out needs a file}"; shift 2 ;;
        --force) FORCE=true; shift ;;
        --yes) ASSUME_YES=true; shift ;;
        --no-backup) RUN_BACKUP=false; shift ;;
        -h|--help) sed -n '2,/^set -euo/{/^#/p;}' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "Unknown option: $1" ;;
    esac
done

command -v openssl >/dev/null 2>&1 || die "openssl is required"
[[ "$DRILL_ONLY" == "true" && -n "$IMPORT_CERT" ]] && die "--drill-key-only and --import-certificate are exclusive"

# Docker creates a missing bind-mount folder as root, so starting the stack
# before running this leaves a keys folder the login user cannot change. Checked
# before the search for existing keys, which an unreadable folder would hide.
# The chown is not recursive on purpose: the folder is all this script needs.
if [[ -d "$KEYS_DIR" && ! -O "$KEYS_DIR" && "$(id -u)" != "0" ]]; then
    keys_owner_fix="sudo chown $(id -u):$(id -g) $(printf '%q' "$KEYS_DIR")"
    die "$KEYS_DIR belongs to another user, so the keys cannot be written there.
  This happens when Docker is started before the keys exist: it creates the folder as root.
  Nothing was changed. Take ownership of the folder, then run this script again:

    $keys_owner_fix
"
fi

LIVE_DRILL_FILE="$KEYS_DIR/backup-drill.key"
LIVE_CERT_FILE="$KEYS_DIR/backup-recipient.pem"

if [[ "$FORCE" != "true" ]]; then
    for existing in "$LIVE_DRILL_FILE" "$LIVE_CERT_FILE"; do
        [[ -e "$existing" ]] && die "$existing already exists. Replacing keys makes backups made with them unreadable without them; pass --force if you mean it."
    done
fi

if [[ -n "$PRIVATE_KEY_OUT" ]]; then
    keys_abs="$(mkdir -p "$KEYS_DIR" && cd "$KEYS_DIR" && pwd)"
    out_dir="$(mkdir -p "$(dirname "$PRIVATE_KEY_OUT")" && cd "$(dirname "$PRIVATE_KEY_OUT")" && pwd)"
    case "$out_dir/" in
        "$keys_abs"/*) die "--private-key-out must be outside $keys_abs: a private key stored beside the backups protects nothing" ;;
    esac
    [[ -e "$PRIVATE_KEY_OUT" ]] && die "$PRIVATE_KEY_OUT already exists"
fi

if [[ -n "$IMPORT_CERT" ]]; then
    [[ -f "$IMPORT_CERT" ]] || die "$IMPORT_CERT not found"
    openssl x509 -in "$IMPORT_CERT" -noout 2>/dev/null || die "$IMPORT_CERT is not a PEM certificate"
    openssl x509 -in "$IMPORT_CERT" -noout -checkend 0 >/dev/null 2>&1 || die "$IMPORT_CERT has expired"
    if grep -q "PRIVATE KEY" "$IMPORT_CERT"; then
        die "$IMPORT_CERT contains a private key; give this script the certificate only"
    fi
fi

umask 077
mkdir -p "$KEYS_DIR"
chmod 700 "$KEYS_DIR"

# The new keys are made apart from the ones in use and moved into place at the
# end, so a replacement that is not confirmed leaves the current keys alone.
staging="$(mktemp -d "$KEYS_DIR/.new.XXXXXX")"
trap 'rm -rf "$staging"' EXIT
DRILL_FILE="$staging/backup-drill.key"
CERT_FILE="$staging/backup-recipient.pem"

NEW_PRIVATE_KEY=""
openssl rand -hex 32 > "$DRILL_FILE"
chmod 600 "$DRILL_FILE"

if [[ -n "$IMPORT_CERT" ]]; then
    cp "$IMPORT_CERT" "$CERT_FILE"
    chmod 644 "$CERT_FILE"
elif [[ "$DRILL_ONLY" != "true" ]]; then
    openssl req -x509 -newkey rsa:4096 -nodes -sha256 -days 3650 \
        -keyout "$staging/private.pem" -out "$CERT_FILE" \
        -subj "/CN=The Logbook backup recipient" 2>/dev/null
    chmod 644 "$CERT_FILE"
    NEW_PRIVATE_KEY="$(cat "$staging/private.pem")"
fi

fingerprint() { openssl dgst -sha256 -r "$1" | cut -c1-16; }

echo
echo "✓ Drill key made for $LIVE_DRILL_FILE (fingerprint $(fingerprint "$DRILL_FILE"))"
if [[ "$DRILL_ONLY" != "true" ]]; then
    echo "✓ Certificate made for $LIVE_CERT_FILE (SHA-256 $(openssl x509 -in "$CERT_FILE" -noout -fingerprint -sha256 | cut -d= -f2))"
fi

if [[ -n "$NEW_PRIVATE_KEY" ]]; then
    if [[ -n "$PRIVATE_KEY_OUT" ]]; then
        printf '%s\n' "$NEW_PRIVATE_KEY" > "$PRIVATE_KEY_OUT"
        chmod 600 "$PRIVATE_KEY_OUT"
        echo "✓ Private key written to $PRIVATE_KEY_OUT. Move it OFF this server now."
    else
        echo
        echo "================ PRIVATE KEY: SHOWN ONCE, NOT KEPT ================"
        printf '%s\n' "$NEW_PRIVATE_KEY"
        echo "==================================================================="
        echo "Copy everything between the lines into your password manager or safe."
    fi
fi

echo
echo "Also store a copy of the drill key somewhere other than this server."
[[ "$ASSUME_YES" == "true" ]] || echo "Drill key: $(cat "$DRILL_FILE")"
echo "Keep ENCRYPTION_KEY and ENCRYPTION_SALT stored separately too: a restored"
echo "database cannot decrypt its encrypted fields without them."

if [[ "$ASSUME_YES" != "true" ]]; then
    echo
    read -r -p "Type SAVED once the private key and drill key are stored safely: " answer
    if [[ "$answer" != "SAVED" ]]; then
        [[ -n "$PRIVATE_KEY_OUT" ]] && rm -f "$PRIVATE_KEY_OUT"
        die "Not confirmed: the new keys were removed and nothing else changed. Run this again when you are ready."
    fi
fi

stamp="$(date +%Y%m%d_%H%M%S)"
for existing in "$LIVE_DRILL_FILE" "$LIVE_CERT_FILE"; do
    [[ -e "$existing" ]] || continue
    mv "$existing" "$existing.old.$stamp"
    echo "✓ Kept the previous key as $existing.old.$stamp, for backups made with it"
done
mv "$DRILL_FILE" "$LIVE_DRILL_FILE"
[[ "$DRILL_ONLY" == "true" ]] || mv "$CERT_FILE" "$LIVE_CERT_FILE"

echo "✓ Keys are in place. Backups from the next run on are encrypted; plaintext archives already on disk are encrypted then."

# Prints the id of the running backup service that reads the key just made.
# Several installs can share a host, and a service started without the keys
# folder would write another plaintext archive, so the key itself is compared.
find_backup_service() {
    local id
    for id in $(docker ps -q --filter label=com.docker.compose.service=backup 2>/dev/null); do
        if docker exec "$id" cat /keys/backup-drill.key 2>/dev/null | cmp -s - "$LIVE_DRILL_FILE"; then
            printf '%s' "$id"
            return 0
        fi
    done
    return 1
}

if [[ "$RUN_BACKUP" == "true" ]]; then
    echo
    if ! command -v docker >/dev/null 2>&1; then
        echo "No backup was run: docker is not available here. The next scheduled backup will be encrypted."
    elif ! service="$(find_backup_service)"; then
        echo "No backup was run: no running backup service can read the new keys in $KEYS_DIR."
        echo "If you use the backup service, restart it and run a backup:"
        echo "  docker compose up -d --force-recreate backup"
        echo "  docker compose exec -e RUN_ONCE=1 backup bash /scripts/backup-sidecar.sh"
    else
        echo "Running an encrypted backup now. This can take several minutes; the keys are already saved."
        if docker exec -e RUN_ONCE=1 "$service" bash /scripts/backup-sidecar.sh; then
            echo "✓ Encrypted backup finished. Reload The Logbook and the \"Backups are not encrypted\" notice is gone."
        else
            echo "✗ The keys are in place, but this backup failed. Fix the error above, then run:" >&2
            echo "  docker compose exec -e RUN_ONCE=1 backup bash /scripts/backup-sidecar.sh" >&2
        fi
    fi
fi
