# Backup & Disaster Recovery

How to back up The Logbook, verify that backups actually restore, and recover
from a total loss. Business-continuity alignment context (ISO 22301) lives in
[COMPLIANCE.md](./COMPLIANCE.md).

## What the backup script covers

`scripts/backup.sh` produces a single timestamped archive containing:

| Component         | Contents                                                                   | Notes                                                          |
| ----------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `database.sql.gz` | Application database and schema, excluding browser session rows            | `--single-transaction --quick`, safe against a running server  |
| `uploads.tar.gz`  | Every uploaded file on the uploads volume (documents, photos, attachments) | Not files in a department's own bucket or Shared Drive — below |
| `config/`         | `.env.example`, `docker-compose.yml`, and a **sanitized** `.env` template  | Values are stripped — see the warning below                    |

Uploads are read from `/app/uploads` inside the running backend container
(`intranet-backend`, or `logbook-backend` on Unraid; an install with
`LOGBOOK_CONTAINER_PREFIX` in `.env` uses only its own `<prefix>-backend` and
`<prefix>-mysql`; set `BACKEND_CONTAINER` for any other name), which reaches the `uploads` volume or the
Unraid appdata bind mount. On a traditional install with no backend container
they are read from `/app/uploads` on the host, where the backend keeps them
there too, or else from `uploads/` in the install directory. If none exists the
backup still completes, but prints a warning that uploaded files were **not**
backed up — so run the script while the stack is up. A restore writes the
files back to the same place.

Destinations: local disk (default `./backups`), S3, Azure Blob, or Google
Cloud Storage via `--destination`. Old local backups are pruned; see
[How long backups are kept](#how-long-backups-are-kept).

```bash
./scripts/backup.sh                    # local backup
./scripts/backup.sh --destination s3   # push to S3 (uses AWS_* env vars)
./scripts/backup.sh --list             # list available backups
./scripts/backup.sh --restore FILE     # restore a backup
```

Schedule it (02:00 daily shown; align frequency with your RPO, below):

```cron
0 2 * * * /path/to/the-logbook/scripts/backup.sh
```

## How long backups are kept

`scripts/backup.sh` and the nightly backup service prune their directory by the
same rule, after each successful backup:

- **Every backup from the last 30 days** (`BACKUP_RETENTION_DAYS`).
- **The first backup of each month, for the twelve months before this one**
  (`BACKUP_RETENTION_MONTHS`, default 12; `0` turns it off). These are for
  damage that goes unnoticed for longer than 30 days.

The first backup of a month is the earliest one still in the directory, so in
the month you upgrade it is the oldest backup you have left. Monthly backups
build up from then on; the ones already pruned do not come back.

Plan for it:

- **Disk space.** Each archive is a full copy of the database and every
  uploaded file, so allow for up to 12 more of them.
- **Keys.** Keep any `ENCRYPTION_KEY`, drill key or private key you replace for
  at least 13 months. An old backup opens only with the keys it was made with.
- **Member data.** Something deleted from the application stays in the monthly
  backups for up to 13 months. Lower the number if your records policy is
  shorter.
- **Offsite copies** are not pruned by these settings. If your storage has a
  rule that deletes old files, set it to at least 13 months to keep the monthly
  backups there too.

Before a month's other backups are deleted, its first one is checked against its
checksum. A damaged one is passed over for the next, and if none can be confirmed
all of that month's backups stay and the log says so.

If either setting is not a whole number, nothing is pruned and the log says so.

## Encrypted backups

Every backup holds every member's records and uploaded files. Since
2026-10-23 they are encrypted before they reach the backups directory, once a
key exists. Until you create one, backups keep running **unencrypted**, every
run logs a warning, and administrators see a "Backups are not encrypted"
notice.

### Set it up (once)

On the host, in the install directory:

```bash
./scripts/backup-keygen.sh
```

It writes two things to `backup-keys/` (on Unraid,
`/mnt/user/appdata/the-logbook/backup-keys`) and mounts them read-only into the
backup container:

| File                   | Where it lives                                | What it does                                                                                                                                                                                |
| ---------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup-drill.key`     | The server, and a copy you store elsewhere    | Lets the nightly restore drill open the archive it just wrote. Anyone who controls the server can read backups with it.                                                                     |
| `backup-recipient.pem` | The server (it is the **public** certificate) | Every archive is also encrypted to this. Its **private key** is printed once and never stored on the server: put it in a password manager or a safe, apart from the server and its backups. |

The private key is what protects backups taken **before** a server
compromise, and the only way back if the drill key is lost. **If both are
lost, every encrypted backup is unrecoverable.** The script asks you to type
`SAVED` before it keeps anything.

If it stops with **"belongs to another user"** (or, before this check existed,
`chmod: ... Operation not permitted`), the containers were started before the
keys existed and Docker created `backup-keys/` as root. Nothing was changed.
Take ownership of the folder and run the script again:

```bash
sudo chown "$(id -u):$(id -g)" backup-keys
./scripts/backup-keygen.sh
```

The backup container runs as root, so it can still read the keys.

Once the keys are in place the script runs an encrypted backup, which can take
several minutes. Reload the page when it finishes and the notice is gone
(`--no-backup` skips this and waits for the nightly run). If the script says it
could not run one, or you set the keys up before the script did this, run it
yourself:

```bash
docker compose exec -e RUN_ONCE=1 backup bash /scripts/backup-sidecar.sh
```

The notice describes the last backup, so it stays up until one runs with the
key. If it is still there after that, check that the backup service can see the
keys:

```bash
docker compose exec backup ls -l /keys
```

It should list `backup-drill.key` and `backup-recipient.pem`. If it does not:

- **`backup-keys/` in the install directory is empty too:** the script was not
  confirmed with `SAVED`, so it kept nothing. Run it again.
- **The files are in `backup-keys/`:** the service started without that folder.
  Run `docker compose up -d --force-recreate backup` and check again.
- **On Unraid,** the service reads only
  `/mnt/user/appdata/the-logbook/backup-keys`. If you ran the script from a copy
  of the project in another folder, the keys are in that copy's `backup-keys/`.
  Copy both files into the folder above and check again.

Options: `--import-certificate FILE` to use a certificate whose private key
you made elsewhere (recommended if you have an offline machine);
`--private-key-out FILE` to write the private key to a path outside
`backup-keys/` instead of printing it; `--drill-key-only` for no certificate
(not recommended); `--force` to replace keys. Archives made with the old keys
need the old keys, so those are kept beside the new ones as `*.old.<date>`.

### What a backup looks like

Each backup is three files that must stay together:

```
logbook_backup_YYYYmmdd_HHMMSS.tar.gz.enc         the archive, AES-256
logbook_backup_YYYYmmdd_HHMMSS.tar.gz.enc.key     the wrapped archive key
logbook_backup_YYYYmmdd_HHMMSS.tar.gz.enc.sha256  checksum of the .enc
```

The `.enc.key` file is a small envelope holding that archive's random key and
the SHA-256 of the `.enc`, encrypted to the certificate and the drill key.
Either opens it. A corrupted, truncated or swapped `.enc` is refused before
anything is decrypted. This detects damage; it does not prove who wrote the
archive, because anyone holding the public certificate can build a valid pair.

The plaintext archive is assembled in a temporary directory and never written
to the backups directory once a key exists.

### Existing plaintext backups

The first backup after you create a key also converts the plaintext archives
already in the backups directory. Each is encrypted, decrypted again with the
drill key, compared byte for byte with the original, and only then removed
(with its old checksum). Without a drill key nothing is deleted. Turn the
conversion off with `BACKUP_ENCRYPT_EXISTING=false`, or run it by hand with
`./scripts/backup.sh --encrypt-existing`.

### Restoring and verifying an encrypted backup

```bash
# With the drill key still in backup-keys/ (the usual case):
./scripts/backup.sh --restore backups/logbook_backup_X.tar.gz.enc

# After losing the server: restore the certificate into backup-keys/, then
./scripts/backup.sh --restore X.tar.gz.enc --private-key /path/to/private.pem
./scripts/backup.sh --restore X.tar.gz.enc --drill-key /path/to/backup-drill.key

# Prove an archive in ./backups restores without touching production. This
# runs in the backup service's image, with a private MySQL server of its own:
docker compose run --rm --no-deps --entrypoint bash \
  -v "$PWD/backups:/check:ro" -v /path/to/private.pem:/private.pem:ro \
  backup /scripts/verify_backup.sh /check/X.tar.gz.enc --private-key /private.pem
```

`scripts/verify_backup.sh` can also be run on the host, but there it needs the
`mysql` client, a MySQL server it can reach (`DB_HOST`, `DB_PORT`) and
`MYSQL_ROOT_PASSWORD`. A Docker install does not publish its MySQL port, so use
the command above.

**Uploaded files go to the backend container's volume**, so that container has
to exist, running or not. If it does not, as after `docker compose down`, the
restore stops before changing anything. Create it without starting it with
`docker compose create backend`, then restore again.

Plaintext archives restore as before. A restore first drops every table now in
the database, including any that a newer release added after the backup.

### Offsite copies

`./scripts/backup.sh --destination s3|azure|gcs` uploads the `.enc`, `.enc.key`
and `.sha256` files and **refuses to upload an unencrypted archive**. If you
sync the backups directory with your own tooling, sync all three files.
The [Azure guide](deployment/azure.md#backups) and the
[Google Cloud guide](deployment/gcp.md#backups) show both for Azure Blob
Storage and Cloud Storage, with the VM's own identity in place of a storage
key; the [DigitalOcean guide](deployment/digitalocean.md#backups) shows the
second for Spaces.

## Files in a department's own bucket or Shared Drive

A department that switched its storage to its own S3 or MinIO bucket
(Organization Settings > Storage, "Test and switch to S3") keeps its files
**there, not on the uploads volume**, so `uploads.tar.gz` does not contain
them. The backup does not download buckets (owner decision, 2026-10-22): that
would put every department's bucket credentials on the backup host and make
each backup as large as every bucket. Back a bucket up with its provider's own
tooling instead:

- **AWS S3:** turn on bucket versioning, so an overwritten or deleted object
  can be recovered, and Cross-Region (or Same-Region) Replication, so a copy
  survives losing the bucket or its account access. AWS Backup can also take
  scheduled S3 backups.
- **MinIO:** `mc mirror --overwrite <alias>/<bucket> <destination>` on a
  schedule, or site replication to a second MinIO.
- **Other S3-compatible stores:** their own versioning and replication, or
  `rclone sync` to a second store.

Objects are encrypted before upload with the installation's file key (see the
secrets section below), so a bucket copy is as unreadable without
`ENCRYPTION_KEY` / `ENCRYPTION_SALT` as the uploads archive, and a restored
copy needs the keys that were current when it was written.

### A Google Shared Drive

A department that switched to its own Google Shared Drive ("Test and switch
to Google Drive") keeps its files there instead. The same decision applies:
the backup does not download the drive. Two things make a drive different
from a bucket, and both matter on the day something is lost.

**The Logbook finds a file by its Drive file id, not by its name.** Every
stored reference names the file's id, and the files sit in one folder (the
one chosen in the settings, or the drive's top level), each named after its
storage path with `/` written as `_`. A copy taken with ordinary tools and
uploaded back later is a **new file with a new id**, so the references still
point at the old id and the Logbook cannot find it until
`scripts/relink_restored_drive_files.py` repoints them (2026-11-24): upload
the copies back into the department's Shared Drive without renaming them,
run it as a dry run, then with `--apply`. It matches each file to its records
by name and is safe to run again after each batch — see
[backend/scripts/README.md](../backend/scripts/README.md#relink_restored_drive_filespy).
A copy elsewhere is worth keeping: it is the only copy left if the drive or
the Workspace account itself is lost.

**The drive's own trash keeps the id.** A file the Logbook deletes, or a
person deletes in Drive, goes to the Shared Drive's trash for 30 days. A
drive Manager can restore it from there with its id intact, and the record
that pointed at it works again. That is the quick recovery, and the reason
not to empty a drive's trash by hand.

To keep a copy outside the drive, rclone reads a Shared Drive with the same
kind of service account. Give a **separate** service account the Viewer role
on the drive, rather than reusing the Logbook's key, so the backup cannot
change or delete anything:

```bash
rclone copy :drive: /backups/shared-drive \
  --drive-service-account-file /secure/backup-reader.json \
  --drive-team-drive <shared_drive_id>
```

The files are encrypted before upload, so this copy is as unreadable without
`ENCRYPTION_KEY` / `ENCRYPTION_SALT` as the uploads archive.

### Which departments are not in the archive

When the backend container is running, `scripts/backup.sh` checks which
departments keep files in which bucket or Shared Drive and prints them under
a warning, so a backup run says what it left out. The inventory runs in a
separate, memory-limited container and is best-effort. To check by hand:

```bash
docker exec -it intranet-backend python scripts/migrate_uploads_to_remote.py --stores
```

(`migrate_uploads_to_s3.py --buckets`, the name before 2026-10-25, still
works.) A restore drill for such a department also opens a recently uploaded
file from its bucket or drive. That checks the store is reachable and the
keys are right.

## On AWS (ECS on EC2)

An installation built by `infrastructure/aws/` does not run the backup sidecar
below. It relies on RDS automated backups and snapshots, AWS Backup for EFS and
S3 versioning instead, and has no automatic restore drill: see
[Backups and restore](deployment/aws-ecs.md#backups-and-restore) in that guide.

## Automated: the backup sidecar (production compose)

Production deployments don't need the host cron: `docker-compose.prod.yml`
includes a `backup` service (`scripts/backup-sidecar.sh`) that runs nightly
at `BACKUP_TIME` (default 02:00 UTC), writing restore-compatible archives of
the database, uploads, and audit archives to the `backups` volume, pruning
old ones as described in [How long backups are kept](#how-long-backups-are-kept).

**It also drills itself:** every `VERIFY_EVERY_N_BACKUPS` runs (default 7),
`scripts/verify_backup.sh` decrypts the archive with the drill key, loads the
fresh dump into a private, temporary MySQL server inside the 1 GiB backup
container, and checks that the core tables and full schema came back. The
drill doesn't import data into the live MySQL server. (The Unraid templates'
sidecar does not set `BACKUP_VERIFY_LOCAL` and still carries
`MYSQL_ROOT_PASSWORD`, so its drill still uses a throwaway schema on the live
`db` container.) An on-demand run
with `RUN_ONCE=1` exits nonzero if the drill fails. A failed drill is
retried on every subsequent nightly run until fixed — watch
`docker compose logs backup`. A failed run or
drill also records the run as failed, and the application then shows its
administrators a "The last backup failed" notice until a run succeeds; a
sidecar that has not finished a run for 48 hours raises "No backup has run for
two days" instead.

The `backups` volume is still on the same host. **Sync it offsite** (S3,
rsync target, NAS) — that step, plus offline key custody, is what makes it
a recovery plan. You can also run a drill by hand against any archive:

```bash
docker compose exec backup bash /scripts/verify_backup.sh \
  /backups/logbook_backup_YYYYmmdd_HHMMSS.tar.gz.enc
```

## ⚠️ Secrets are NOT in the backup — store them separately

The backup deliberately excludes the real `.env` (only a values-stripped
template is included), so a leaked backup archive does not leak your
credentials. The flip side: **a backup alone cannot bring the system back.**
You must keep an offline, secure copy (password manager, sealed envelope in a
safe, vault) of at minimum:

- `SECRET_KEY` — without it everyone is signed out (tolerable), and any audit
  rows and ballots signed with it, because no dedicated signing key was set,
  read as tampered
- `AUDIT_LOG_SIGNING_KEY` and `VOTE_SIGNING_KEY`, if set — without them the
  audit rows and ballots they signed can no longer be verified
- `ENCRYPTION_KEY` + `ENCRYPTION_SALT` — **without these, every encrypted
  field in the database backup (MFA secrets, medical evaluation narratives,
  integration credentials) is permanently unrecoverable.** There is no reset.
  Restoring with a different `ENCRYPTION_SALT` also leaves every registered
  NFC tag and ID card unmatched — their UIDs are stored only as salted
  hashes — so each would have to be registered again.
- `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`

Treat the key copy with the same care as the backups themselves — either one
without the other is incomplete. The same goes for the backup keys above
(`backup-drill.key` and the certificate's private key).

**Since 2026-10-09 the uploads are encrypted too.** Every file under
`uploads/` is encrypted with a key derived from `ENCRYPTION_KEY` and
`ENCRYPTION_SALT`, so an `uploads.tar.gz` without them is noise, and an
`uploads.tar.gz` stored with them is as readable as if it were plaintext.
**Never keep the key copy in the same place as the backups.** Setup asks an
administrator to confirm this, and an existing installation shows a notice
until somebody does (`docs/FILE_STORAGE_HARDENING.md`, decision 25).
Archives made before `scripts/encrypt_uploads.py` was run still hold the
files in plaintext (see `docs/KNOWN_LIMITATIONS.md`).

## Audit-log archives

The weekly audit job (`audit_log_archival`) enforces
`HIPAA_AUDIT_RETENTION_DAYS` (default 7 years) by exporting expired audit
rows to gzipped JSONL files in `AUDIT_ARCHIVE_DIR` (default
`./audit_archives`) before purging them from the database. **After a purge,
those files are the only copy of the oldest audit history** — include the
directory in your backup destination alongside `uploads/`.

## What is intentionally not backed up

- **Browser sessions** — both the manual backup and the scheduled sidecar
  include the `sessions` table schema but no rows. Restore clears all browser
  sessions, including any in older archives; users must sign in again. Keep
  application traffic disabled during recovery so nobody can use a session
  while a legacy dump is being imported. Older archives can contain raw
  credentials that remain usable while their sessions are live; restrict
  access and dispose of those archives according to your retention policy.
  When upgrading to hashed session storage, stop old backend instances before
  migrating so they cannot write raw credentials after the backfill.
- **Redis** — rate-limit counters and cache are ephemeral.
- **TLS certificates** — reissue via Let's Encrypt (`scripts/setup-ssl.sh`).
- **Container images** — rebuilt from the compose files in the backup.

## Verify your backups (restore drill)

A backup that has never been restored is a hope, not a recovery plan. Run a
restore drill **at least quarterly**:

1. Provision a scratch host (or a VM) with Docker.
2. Copy the latest backup archive and your securely stored `.env` secrets.
3. Bring up a fresh stack: `docker compose up -d` with the restored `.env`.
4. Restore: `./scripts/backup.sh --restore <archive>`.
5. Verify, at minimum:
   - Log in with an admin account (proves the database).
   - Open a page that renders encrypted data — e.g. an MFA-enabled user's
     security settings or a medical-screening record (proves
     `ENCRYPTION_KEY`/`ENCRYPTION_SALT` are the right ones).
   - Open a recently uploaded document (proves the uploads archive).
   - Check audit-log integrity: `GET /api/v1/security/audit-log/integrity`
     (proves the hash chain survived the dump/restore).
6. Record the drill date, archive tested, and time-to-restore in your
   department's records. That duration is your measured RTO.

## Recovery objectives (RTO / RPO)

Set these deliberately and write them down; auditors and insurers ask.

- **Commit durability and binary logging (`docker-compose.prod.yml`)**: The
  production Compose overlay overrides the development MySQL flags with
  `innodb_flush_log_at_trx_commit=1`, `sync_binlog=1`, and binary logging
  enabled (retaining local binlogs for 7 days by default via
  `MYSQL_BINLOG_EXPIRE_SECONDS=604800`). Committed transactions are flushed to
  disk before acknowledgment, and local binlogs allow point-in-time recovery
  after a logical error when the MySQL data volume is intact.
  `docker-compose.minimal.yml`, the ARM override (`docker-compose.arm.yml`,
  MariaDB) and the Unraid stacks (`unraid/*.yml`) carry the same settings
  (the last two since #5573). The binary logs use disk on the database volume
  in proportion to how much is written.
- **RPO (max acceptable data loss)** = your offsite backup interval for total
  host or volume loss (unless you also ship binary logs offsite). The default
  nightly cron gives RPO ≈ 24h. If a day of lost check-ins, training records,
  or form submissions is unacceptable, run the script more often or ship
  binlogs offsite.
- **RTO (max acceptable downtime)** = your measured restore-drill time plus
  host-provisioning time. For a single-node Docker deployment, a practiced
  restore is typically under an hour once hardware is available.

Suggested starting targets for a volunteer department: **RPO 24h, RTO 4h.**
Tighten them if the platform is used during activations.

## Recover from a failed upgrade

1. Stop the application from writing to the database. Keep the database and
   upload storage in place and save the backend logs for diagnosis.
2. Preserve a copy of the current database and uploads before attempting a
   repair or restore. Keep the pre-upgrade backup separately; a copy of the
   failed state is useful for diagnosis but does not replace that backup.
3. Check the backend logs, compare the database's Alembic revision to the
   target revision, and inspect any schema differences. If you cannot safely
   repair the upgrade, restore the verified pre-upgrade backup into a separate
   environment running the previous release.
   Follow the [restore drill](#verify-your-backups-restore-drill) before
   redirecting users there.

Deleting Compose volumes is destructive, not a repair. Consider a reset only
as a last resort on a verified disposable installation, and only after backing
up and verifying every volume you intend to remove. If the installation has
data you need and no usable backup, leave the volumes in place and seek help
recovering them.

## Disaster-recovery runbook (total host loss)

1. Provision a replacement host (see `docs/deployment/` for per-platform
   guides) and install Docker.
2. Clone the repository at the version you were running (the backup's
   `config/` folder records your compose files).
3. Recreate `.env` from your securely stored secrets copy.
4. Fetch the newest backup archive from your offsite destination
   (S3/Azure/GCS — this is why a cloud destination matters; a backup on the
   dead host's disk is gone with it).
5. `docker compose up -d`, wait for healthchecks, then
   `./scripts/backup.sh --restore <archive>`.
6. Run the verification steps from the restore drill above.
7. Re-point DNS / reverse proxy at the new host; reissue TLS certificates.

## Operational checklist

<!-- video: 03-admin-08-maintenance.mp4 -->

> **Video:** [Maintenance & Operations](https://www.youtube.com/watch?v=Sn5hFZhq9Ho)

<!-- /video -->

- [ ] Nightly cron installed and writing to an **offsite** destination
- [ ] `BACKUP_RETENTION_DAYS` set to your retention policy (≥30 recommended),
      and `BACKUP_RETENTION_MONTHS` (default 12) for the monthly backups
- [ ] Backup keys created (`scripts/backup-keygen.sh`), the private key and a
      copy of `backup-drill.key` stored away from the server
- [ ] Secrets (`ENCRYPTION_KEY`, `ENCRYPTION_SALT`, `SECRET_KEY`, DB/Redis
      passwords) stored offline in at least two locations
- [ ] Every department's own bucket or Shared Drive
      (`migrate_uploads_to_remote.py --stores`) protected with its provider's
      tooling: a bucket versioned and replicated or mirrored, a drive copied
      out with a read-only account
- [ ] Quarterly restore drill scheduled, with results recorded
- [ ] RTO/RPO targets written into department SOPs

## Audit archive filesystem permissions (August 14, 2026)

New audit archive directories are created as owner-only (`0700`) and archive
files as owner read/write (`0600`). Creation uses an exclusive descriptor, so
there is no interval in which a newly written archive is world-readable. This
protects exported audit payloads independently of the surrounding deployment's
umask.

Existing archive files are not changed: the application never chmods an
archive it did not just write. The archive directory is the exception — every
purge run sets it back to `0700`, including a directory that existed before
this release, because the purge re-applies the mode rather than only creating
with it. During upgrade, inspect the configured archive path and repair older
files according to department ownership and retention policy. Do not broaden
permissions merely to make a backup sidecar work; grant that process access
through the owning account/group and test restore separately.
