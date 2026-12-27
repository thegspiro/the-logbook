"""Conditions of the installation itself that administrators must see.

Each notice describes a deployment choice made outside the application —
an environment variable, a missing service — that weakens what the platform
guarantees. They are not dismissible: a notice disappears when its condition
does, which is what keeps a deliberate opt-out from becoming a forgotten one.
"""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from loguru import logger

from app.core.config import settings
from app.schemas.system_notices import SystemNotice
from app.services import upload_encryption

MALWARE_SCANNING_DISABLED = "malware_scanning_disabled"
FILES_NOT_ENCRYPTED = "files_not_encrypted"
BACKUPS_NOT_ENCRYPTED = "backups_not_encrypted"
BACKUP_FAILED = "backup_failed"
BACKUP_OVERDUE = "backup_overdue"
TLS_CERTIFICATES_EXPIRING = "tls_certificates_expiring"
# Needs the database, so the endpoint adds it (see endpoints/system_notices.py).
KEY_CUSTODY_UNCONFIRMED = "encryption_key_custody_unconfirmed"

#: The published wiki, where the in-app help links also point (HelpLink.tsx).
#: A video placed on the page shows there, so the notices need no video link.
BACKUP_HELP_URL = "https://github.com/thegspiro/the-logbook/wiki/Backup-Recovery"

#: Written by scripts/backup-sidecar.sh (and backup.sh) after every run; the
#: backups volume is mounted read-only into this container for it.
BACKUP_STATUS_PATH = Path("/backups/.backup_status")


def _backup_status() -> dict | None:
    """The last backup run as the sidecar recorded it, or None.

    No status file means no backup job reports here (backups handled outside
    the sidecar, or none yet), which this cannot judge, so it raises nothing.
    An unreadable file is logged and treated the same way: a notice that cannot
    be trusted would only teach administrators to ignore the banner.
    """
    try:
        raw = BACKUP_STATUS_PATH.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except OSError as exc:
        logger.warning("Cannot read the backup status file: {}", exc)
        return None
    try:
        status = json.loads(raw)
    except ValueError:
        logger.warning("The backup status file is not valid JSON")
        return None
    return status if isinstance(status, dict) else None


def backups_are_unencrypted() -> bool:
    """True when the last backup run says its archive was written as plaintext."""
    status = _backup_status()
    return status is not None and status.get("encrypted") is False


def last_backup_failed() -> bool:
    """True when the last backup run recorded a failure."""
    status = _backup_status()
    return status is not None and status.get("ok") is False


#: Backups run nightly, so two days without a run means at least one was
#: missed outright, while a single late run does not raise an alarm.
BACKUP_OVERDUE_AFTER = timedelta(hours=48)


def backup_is_overdue() -> bool:
    """True when the last recorded run is older than ``BACKUP_OVERDUE_AFTER``.

    A missing or malformed time cannot be judged, so it raises nothing.
    """
    status = _backup_status()
    last_run = status.get("last_run") if status else None
    if not isinstance(last_run, str):
        return False
    try:
        ran_at = datetime.strptime(last_run, "%Y-%m-%dT%H:%M:%SZ").replace(
            tzinfo=timezone.utc
        )
    except ValueError:
        return False
    return datetime.now(timezone.utc) - ran_at > BACKUP_OVERDUE_AFTER


#: The backend's mount from scripts/tls-setup.sh: its own CA and client
#: certificate plus public copies of the database and Redis server certificates
#: (never a server key), so one directory shows every certificate that expires.
TLS_CERTIFICATE_DIR = Path("/etc/ssl/logbook-tls")

#: Matches `scripts/tls-setup.sh --check`, so the banner and the script agree.
TLS_EXPIRY_WARNING_DAYS = 30


def expiring_tls_certificates() -> list[tuple[str, int]]:
    """(file name, whole days left) for each certificate near or past expiry.

    A negative number of days means it has already expired. A missing directory
    means TLS is not set up here, which is not this notice's business; a file
    that is not a certificate is skipped, because a notice that cried wolf over
    a stray file would only teach administrators to ignore the banner.
    """
    try:
        paths = sorted(TLS_CERTIFICATE_DIR.glob("*.pem"))
    except OSError as exc:
        logger.warning("Cannot list the TLS certificate directory: {}", exc)
        return []
    now = datetime.now(timezone.utc)
    found: list[tuple[str, int]] = []
    for path in paths:
        try:
            certs = x509.load_pem_x509_certificates(path.read_bytes())
        except (OSError, ValueError) as exc:
            logger.warning("Cannot read TLS certificate {}: {}", path.name, exc)
            continue
        for cert in certs:
            days_left = (cert.not_valid_after_utc - now).days
            if days_left <= TLS_EXPIRY_WARNING_DAYS:
                found.append((path.name, days_left))
    return found


def current_notices() -> list[SystemNotice]:
    notices: list[SystemNotice] = []
    if not settings.CLAMAV_ENABLED:
        notices.append(
            SystemNotice(
                key=MALWARE_SCANNING_DISABLED,
                severity="critical",
                title="Uploaded files are not being scanned for malware",
                detail=(
                    "Malware scanning is turned off on this server "
                    "(CLAMAV_ENABLED=false), so documents, certificates, "
                    "applicant files, attachments, images and imports are "
                    "accepted without a scan. Ask whoever runs the server to "
                    "turn it back on and start the clamav service."
                ),
            )
        )
    # Walks the uploads directory at most hourly (see plaintext_remains), so
    # callers on the event loop run this in a thread.
    if upload_encryption.plaintext_remains():
        notices.append(
            SystemNotice(
                key=FILES_NOT_ENCRYPTED,
                severity="warning",
                title="Some stored files are not yet encrypted",
                detail=(
                    "Files uploaded before encryption at rest was introduced "
                    "are still stored as readable plaintext on the server's "
                    "disk. New uploads are encrypted. Ask whoever runs the "
                    "server to run scripts/encrypt_uploads.py (see "
                    "docs/UPGRADING.md), then finalize the run."
                ),
            )
        )
    if backups_are_unencrypted():
        notices.append(
            SystemNotice(
                key=BACKUPS_NOT_ENCRYPTED,
                severity="critical",
                title="Backups are not encrypted",
                detail=(
                    "The nightly backup holds every member's records and "
                    "uploaded files as readable data, on the server's disk "
                    "and anywhere it is copied. Ask whoever runs the server "
                    "to run scripts/backup-keygen.sh and store the private "
                    "key it prints somewhere other than the server (see "
                    "docs/BACKUP.md). The script then runs an encrypted "
                    "backup, which clears this notice and converts the "
                    "existing ones."
                ),
                help_url=f"{BACKUP_HELP_URL}#turn-on-backup-encryption-once",
            )
        )
    if last_backup_failed():
        notices.append(
            SystemNotice(
                key=BACKUP_FAILED,
                severity="critical",
                title="The last backup failed",
                detail=(
                    "The nightly backup did not finish, or its restore drill "
                    "could not load it back, so the newest copy of the "
                    "department's records may not be usable. Ask "
                    "whoever runs the server to read docker compose logs backup "
                    "and fix the cause (see docs/BACKUP.md). This clears after "
                    "the next successful run."
                ),
                help_url=f"{BACKUP_HELP_URL}#how-backups-run",
            )
        )
    if backup_is_overdue():
        notices.append(
            SystemNotice(
                key=BACKUP_OVERDUE,
                severity="critical",
                title="No backup has run for two days",
                detail=(
                    "The nightly backup has not recorded a run in over 48 "
                    "hours, so the backup service may have stopped. Ask "
                    "whoever runs the server to check that it is running "
                    "(docker compose ps backup) and read its log (see "
                    "docs/BACKUP.md)."
                ),
                help_url=f"{BACKUP_HELP_URL}#how-backups-run",
            )
        )
    expiring = expiring_tls_certificates()
    if expiring:
        expired = [name for name, days in expiring if days < 0]
        listing = ", ".join(
            f"{name} ({'expired' if days < 0 else f'{days} days left'})"
            for name, days in expiring
        )
        notices.append(
            SystemNotice(
                key=TLS_CERTIFICATES_EXPIRING,
                severity="critical" if expired else "warning",
                title=(
                    "A database or cache TLS certificate has expired"
                    if expired
                    else "A database or cache TLS certificate expires soon"
                ),
                detail=(
                    f"{listing}. When one expires, connections between the "
                    "application, the database and Redis are refused. Ask "
                    "whoever runs the server to run scripts/tls-setup.sh "
                    "--renew and restart the stack (see docs/TLS.md)."
                ),
            )
        )
    return notices
