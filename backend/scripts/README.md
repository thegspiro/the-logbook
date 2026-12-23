# Backend Utility Scripts

This directory contains utility scripts for database verification, maintenance, and development tasks.

---

## Enum Verification

### `verify_database_enums.py`

Verifies that enum values in the database match the expected values defined in Python models.

**Purpose**: Prevent case mismatch bugs like the critical `organization_type` enum issue where the database had UPPERCASE values but the application expected lowercase.

**Usage:**

```bash
cd backend
python scripts/verify_database_enums.py
```

**Expected Output (Success):**

```
======================================================================
DATABASE ENUM VERIFICATION
======================================================================

✅ OrganizationType (organizations.organization_type): Database matches model

✅ IdentifierType (organizations.identifier_type): Database matches model

======================================================================
✅ ALL ENUMS VERIFIED - Database matches models
======================================================================
```

**Output on Mismatch:**

```
======================================================================
DATABASE ENUM VERIFICATION
======================================================================

❌ OrganizationType (organizations.organization_type): MISMATCH DETECTED
   Expected (from model): ['fire_department', 'ems_only', 'fire_ems_combined']
   Actual (from database): ['FIRE_DEPARTMENT', 'EMS_ONLY', 'FIRE_EMS_COMBINED']
   Missing in database: ['fire_department', 'ems_only', 'fire_ems_combined']
   Extra in database: ['FIRE_DEPARTMENT', 'EMS_ONLY', 'FIRE_EMS_COMBINED']

======================================================================
❌ VERIFICATION FAILED - Mismatches detected

RECOMMENDED ACTIONS:
1. Check if a migration needs to be run: alembic upgrade head
2. If migration is current, create a new migration to fix enum values
3. Review migration files for case mismatches
======================================================================
```

**When to Run:**

- After running database migrations
- Before deploying to production
- When debugging enum-related errors

**Exit Codes:**

- `0`: All enums verified successfully
- `1`: Mismatch detected
- `2`: Connection error or exception

**Requirements:**

- Database must be running
- `DB_HOST`, `DB_NAME`, `DB_USER` and `DB_PASSWORD` must be set (the backend
  container already has them)
- SQLAlchemy models must be importable

---

## Type Checking

### `mypy_ratchet.py`

Runs `python -m mypy app` and compares the error count with
`backend/mypy-baseline.txt`. The **Backend Type Check** CI job runs it on every
pull request.

The baseline is **0**, so any type error fails the check. It started higher,
from before mypy was enforced, and each fix lowered it.

**Usage:**

```bash
cd backend
python scripts/mypy_ratchet.py            # check against the baseline
python scripts/mypy_ratchet.py --update   # after fixing errors: record the lower count
```

**Exit Codes:**

- `0`: At or below the baseline (below also says to run `--update`)
- `1`: Above the baseline; mypy's full output is printed
- `2`: mypy did not finish a check (crash, bad config); its output is printed

Never raise the baseline to get a change through. Fix the new errors instead.

---

## Schema Documentation

### `generate_schema_docs.py`

Renders `docs/DATABASE_SCHEMA.md` from `Base.metadata` — every table, column,
type, key, index and constraint, plus a full foreign key map and the list of
tables that are not directly org-scoped.

The models are the right source rather than a live database: `main.py`'s
`_fast_path_init()` builds a fresh install with `Base.metadata.create_all()`,
so the models _are_ the schema a new deployment gets.

**Usage:**

```bash
cd backend
python scripts/generate_schema_docs.py            # regenerate the doc
python scripts/generate_schema_docs.py --check    # CI: fail if stale
```

**Exit Codes:**

- `0`: Doc written, or (with `--check`) doc matches the models
- `1`: With `--check`, the committed doc is out of date

**Requirements:**

- No database needed — reads model metadata only
- SQLAlchemy models must be importable

Run `--check` in CI so a change under `app/models/` cannot land without the
schema reference being regenerated. That makes every schema change visible in
review, which is where "does this need a migration too?" is cheapest to ask.
See [DATABASE_SCHEMA_DRIFT.md](../../docs/DATABASE_SCHEMA_DRIFT.md) for what
happens when that question goes unasked.

---

## Data Integrity

### `find_unlinked_course_requirements.py`

Finds training requirements whose `required_courses` entries do not resolve to a
course in that organization's library.

**Purpose**: `required_courses` holds **course ids** — every compliance
evaluator asks "is this member's record for one of these course ids?". Until the
course picker landed, the department Requirements page collected the field as
free text, one course _name_ per line. A name never matches a record, so those
requirements can never be completed. The picker stops new ones; this finds the
existing ones so they can be re-linked.

Read-only. Which library course a given name meant is an officer's call, so the
script suggests and does not edit.

**Usage:**

```bash
docker exec -it intranet-backend python scripts/find_unlinked_course_requirements.py
docker exec -it intranet-backend python scripts/find_unlinked_course_requirements.py --org "Falls Church"
docker exec -it intranet-backend python scripts/find_unlinked_course_requirements.py --active-only
docker exec -it intranet-backend python scripts/find_unlinked_course_requirements.py --json
```

**Example Output:**

```
Falls Church  (0f9c…)
------------------------------------------------------------------------------

  [BLOCKING] NIMS/ICS Initial Certification
      id=4b2a…  type=courses  4/4 unresolved
      - typed-in name: 'ICS-100: Introduction to the Incident Command System'
          -> likely ICS-100 [ICS100]  id=22222222-…  (partial)
      - typed-in name: 'IS-800: National Response Framework, An Introduction'
          -> no confident match in the course library

  [degraded] CPR Certification
      id=7e11…  type=certification  1/1 unresolved
      - typed-in name: 'CPR'
          -> likely CPR / BLS [CPR]  id=11111111-…  (exact)
```

`BLOCKING` marks a `courses` requirement, which needs _every_ linked course —
one unresolved entry means it can never reach 100%. `degraded` marks a
`certification` requirement, which still falls back to matching records by name,
training type and registry code.

Entries are classified as a **typed-in name** (not a UUID — the old free-text
field) or a **dangling id** (a well-formed UUID absent from this org's library:
either removed, or belonging to another organization). Courses are soft-deleted,
so a resolvable-but-archived course is reported as a note rather than a fault.

**Exit Codes:**

- `0`: Every entry resolves, or there were none to check
- `1`: At least one unresolved entry found
- `2`: Connection error or exception

**Requirements:**

- Database must be running
- SQLAlchemy models must be importable

### `apply_course_link_suggestions.py`

Relinks the requirements the script above finds, where the intended course is
unambiguous. **Writes to compliance data** — dry run by default.

**Purpose**: clear the mechanical majority of the typed-in-name backlog so the
only entries left for a human are the ones that genuinely need a decision.

**"High confidence" means the _only_ match, not the best one.** The reporting
script returns its top-ranked candidate, which hides ambiguity — a stored `CPR`
ranks `CPR / BLS` first even when `CPR Instructor` and `CPR Renewal` are equally
plausible. An entry is relinked only when exactly one library course matches at:

| Tier            | Meaning                                                                                                | Auto-applied |
| --------------- | ------------------------------------------------------------------------------------------------------ | ------------ |
| `exact`         | stored text equals a course name or code                                                               | yes          |
| `contains-name` | a course's full name appears inside the stored text (`"ICS-100: Introduction to…"` carrying `ICS-100`) | yes          |
| `fragment`      | stored text is a piece of a longer course name (`CPR` inside `CPR Instructor`)                         | **no**       |
| `fuzzy`         | similarity scoring                                                                                     | **no**       |

The direction matters: a verbose stored value naming a short course is evidence;
a short stored value sitting inside a long course name is a coincidence waiting
to happen. Dangling UUIDs are never touched — there is no name to match on, and
the right answer may be to delete rather than remap.

**Usage:**

```bash
# Dry run — writes nothing:
docker exec -it intranet-backend python scripts/apply_course_link_suggestions.py

# Apply, recording a rollback file:
docker exec -it intranet-backend python scripts/apply_course_link_suggestions.py \
    --apply --rollback-file /tmp/relink-rollback.json

# One organization at a time:
docker exec -it intranet-backend python scripts/apply_course_link_suggestions.py \
    --org "Falls Church" --apply

# Undo:
docker exec -it intranet-backend python scripts/apply_course_link_suggestions.py \
    --restore /tmp/relink-rollback.json
```

**Example Output:**

```
RELINK TYPED-IN COURSE NAMES  (DRY RUN — no changes written)

Falls Church / NIMS/ICS Initial Certification
  id=4b2a…
  RELINK  'ICS-100: Introduction to the Incident Command System'
          -> ICS-100 [ICS100]  id=c-ics100  (contains-name)
  SKIP    'IS-800: National Response Framework, An Introduction'
          no match in the library

Falls Church / CPR Certification
  id=7e11…
  SKIP    'CPR'
          ambiguous — 2 candidates (CPR Instructor, CPR Renewal)

1 entr(ies) relinked, 2 left for a human.
```

**Safety:** dry run by default; matching is per-organization so a cross-tenant
course can never be selected; `--apply` records before/after state for
`--restore`; every change goes through the normal audit logger, so it lands in
the same tamper-evident chain as an officer's edit. `--restore` refuses to
overwrite a requirement that has been edited since the relink.

A requirement with three resolvable names and one ambiguous one gets the three —
a partial fix is still a fix, and the leftover is reported.

**Exit Codes:**

- `0`: Nothing left ambiguous (nothing to do, or everything relinked)
- `1`: Entries remain that need a human decision
- `2`: Connection error or exception

**Requirements:**

- Database must be running
- SQLAlchemy models must be importable

### `backfill_minutes_meeting_dates.py`

Re-dates minutes created from a meeting before 3 October 2026 (W51-8), when the
meeting's local date and start time were stored as if they were UTC — a meeting
with no start time showed the evening before, a 7:00 PM meeting 2:00 PM. Dry run
by default; `--apply` writes.

**A row changes only while its date still equals the old UTC-read value** of
its linked meeting (same organization). A date corrected by hand, or minutes
whose meeting has since been rescheduled, are left alone; a department on UTC
has nothing to correct. Each change is audit-logged
(`minutes_meeting_date_backfilled`) with its old and new value, and a second
run finds nothing.

```bash
# Dry run — writes nothing:
docker exec -it intranet-backend python scripts/backfill_minutes_meeting_dates.py

# One organization:
docker exec -it intranet-backend python scripts/backfill_minutes_meeting_dates.py --org "Falls Church"

# Apply:
docker exec -it intranet-backend python scripts/backfill_minutes_meeting_dates.py --apply
```

### `report_recurring_series_drift.py`

**Report only — writes nothing** (W18-3, the owner's decision: officers fix
affected series by hand, because a repair moves events members RSVP'd to).
Lists recurring series that the two pre-W18 defects may have left wrong:
occurrences **1 hour off** (stepped in UTC across a daylight-saving change) or
**1 day off** (a custom-weekday, Nth-weekday or skip-date pattern matched on
the UTC day) the date the series' own stored pattern gives under the fixed
generator, and series **collapsed** onto one start by "This and all future
events", with the pattern dates no occurrence holds. Each occurrence shows its
RSVP count. Upcoming occurrences only unless `--include-past`; moves no defect
explains are left out unless `--all-differences`.

```bash
docker exec -it intranet-backend python scripts/report_recurring_series_drift.py
docker exec -it intranet-backend python scripts/report_recurring_series_drift.py --org "Falls Church" --include-past
```

### `rotate_applicant_status_tokens.py`

Revokes the applicant status tokens printed on applicant badges before W17-3
(2026-09-28), for **one department, on request** — the owner's decision. Every
applicant in the department who holds a token gets a fresh one, so **every
status link already emailed to them stops working** too; nothing is re-sent.
Dry run by default; `--apply` writes. `--org` is required and must match one
organization by id or exact name. One `applicant_status_tokens_rotated` audit
event records the count and applicant ids, never a token.

```bash
# Dry run — counts the applicants, writes nothing:
docker exec -it intranet-backend python scripts/rotate_applicant_status_tokens.py --org "Falls Church Volunteer Fire Department"

# Rotate:
docker exec -it intranet-backend python scripts/rotate_applicant_status_tokens.py --org "Falls Church Volunteer Fire Department" --apply
```

### `sweep_orphaned_member_files.py`

Finds, and with `--apply` removes, files in the three member-owned storage
areas (self-report certificates, training-record uploads, attendance-waiver
documents) that no record names any more — **owner decision 2026-11-21**.
They come from permanent deletes before 2026-11-16, and still accrue from a
historical-import undo, the onboarding reset or a process killed mid-delete,
so run it whenever you like; a second run finds nothing new to do.

- **Dry run by default**: prints counts per department and area, never a
  path. `--apply` deletes and writes one `orphaned_member_files_removed`
  audit event per department, counts only.
- **Skips files younger than `--min-age-days`** (default 30, at least 1),
  measured from the later of the file's modification and change times.
- **Refuses to run** while an upload relocation or remote migration is not
  finalized (a manifest under `/app/uploads/.relocation/` or
  `/app/uploads/.s3-migration/`). Finalize it first. A relocation that was
  rolled back keeps its manifest unfinalized for good: once you are sure the
  rollback is complete, move that manifest file off the uploads volume.
- **Local volume only.** Files a department keeps on a remote store are not
  reached; the output counts the remote references it saw.
- `--org <organization id>` limits it to one department.
- Deleting a file does not remove it from backups taken before.

Exit codes: `0` success; `1` some files could not be deleted, or a
department's references could not be re-read (nothing was deleted for it);
`2` refused, database error or bad arguments.

**Docker Compose** (the standard install, and AWS EC2, which the AWS guide
deploys with Docker Compose — connect to the instance first):

```bash
# Dry run — counts only, changes nothing:
docker exec -it intranet-backend python scripts/sweep_orphaned_member_files.py

# Delete them:
docker exec -it intranet-backend python scripts/sweep_orphaned_member_files.py --apply
```

**Unraid**: the backend container is `logbook-backend` in the Unraid compose
stack (`TheLogbook` on a Community Applications install). From the Unraid
terminal:

```bash
docker exec -it logbook-backend python scripts/sweep_orphaned_member_files.py
docker exec -it logbook-backend python scripts/sweep_orphaned_member_files.py --apply
```

### `relink_restored_drive_files.py`

Points records back at Google Shared Drive files that were put back from a
copy — **owner decision 2026-11-23**. The Logbook finds a Drive file by its
id; a file restored from the drive's own trash keeps it and needs nothing,
but a file uploaded again from a copy kept elsewhere (an `rclone copy`
backup, say) is a new file with a new id. Each stored file is named after its
storage path, so the command matches restored files to their records by that
name and rewrites the references to the new ids.

- **Put the files back first**, into the department's configured Shared
  Drive, in any folder, **without renaming them**. They must be the encrypted
  files as the Logbook wrote them: each match is read back and decrypted with
  this installation's file key before anything is changed, so the backup
  must come from this installation and its `ENCRYPTION_KEY` /
  `ENCRYPTION_SALT`.
- **Dry run by default**: lists what it would repoint, and every reference it
  cannot settle. `--apply` rewrites the records, each re-read under a row
  lock, so a record changed since the scan keeps that change.
- **Safe to run twice**: a record whose file is there is left alone, so a
  second run finds nothing to do. Restore in batches and re-run after each.
- **Left alone and reported**: a record with no file of its name in the
  drive, one with more than one (delete the extra copy and re-run), one
  whose match does not read back as this installation's file, and one whose
  stored path lies outside its own department's storage area.
- Covers every department with Google Drive settings saved, including one
  that has since moved to another store. `--org <organization id>` limits it
  to one department.

Exit codes: `0` success; `1` some references were reported and left alone;
`2` database error, a department named by `--org` without usable Drive
settings, or bad arguments.

**Docker Compose** (the standard install, and AWS EC2, which the AWS guide
deploys with Docker Compose — connect to the instance first):

```bash
# Dry run — writes nothing:
docker exec -it intranet-backend python scripts/relink_restored_drive_files.py

# Repoint the records:
docker exec -it intranet-backend python scripts/relink_restored_drive_files.py --apply
```

**Unraid**: the backend container is `logbook-backend` in the Unraid compose
stack (`TheLogbook` on a Community Applications install). From the Unraid
terminal:

```bash
docker exec -it logbook-backend python scripts/relink_restored_drive_files.py
docker exec -it logbook-backend python scripts/relink_restored_drive_files.py --apply
```

**Without Docker** (a Linux host or a cloud VM running the backend directly),
from `backend/`, with the same environment the backend runs with:

```bash
python scripts/relink_restored_drive_files.py
python scripts/relink_restored_drive_files.py --apply
```

### `clear_hidden_form_answers.py`

Removes stale answers to conditional form questions from stored submissions.
**Deletes applicant data** — dry run by default, and `--apply` requires a
backup file.

**Purpose**: before submissions were cleaned at the write, someone who answered
a conditional question ("Previous EMT experience", shown only when Membership
Type is EMT) and then changed the controlling answer still sent the hidden
answer, and it was stored. Submissions saved since then never hold one; this
clears the older ones.

**An answer is removed only when both hold:**

| Check                                                                                     | Why                                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| the question's rule, applied to the submission's own answers, says it was hidden          | the same check submission uses now (`FormsService._is_field_visible`)           |
| neither the question nor its controlling question was edited after the submission came in | no history of rule changes is kept, so a newer rule may not be the one they saw |

Anything that fails the second check — or whose controlling question was
deleted, or that has no edit time — is **skipped and listed** for a person to
review. `updated_at` moves on any edit to a field, so relabelling a question is
enough to skip it; this errs toward keeping data.

**Usage:**

```bash
# Dry run — writes nothing:
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py

# One organization or one form:
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py \
    --org "Falls Church" --form "Membership Interest"

# Apply (the backup file is required and must not already exist):
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py \
    --apply --backup-file /tmp/hidden-answers-backup.json

# Undo:
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py \
    --restore /tmp/hidden-answers-backup.json
```

**Example Output:**

```
CLEAR STALE ANSWERS TO HIDDEN FORM QUESTIONS  (DRY RUN — no changes written)

Falls Church / Membership Interest
  submission=5d0c…  submitted_at=2026-03-14 18:02:11
  REMOVE  'Previous EMT experience'

Falls Church / Membership Interest
  submission=91af…  submitted_at=2025-11-02 09:40:57
  SKIP    'Previous EMT experience' — question edited after this submission

1 answer(s) to remove, 1 left for a person to review.
```

**Safety:** the backup is written before anything in the database changes,
is never overwritten, and is created readable by its owner only — it holds
applicants' answers, so delete it once you no longer need the undo. Fields
are reached only through an org-scoped form, and `--restore` matches each
submission by id and organization. Every change is audited; the audit entry
names the removed questions but not the answers. The report prints question
labels only, never answer values. `--restore` will not overwrite an answer
that has been re-added since.

The script does not touch records other features already built from these
submissions — for example a prospective member created from an interest form
keeps whatever mapped fields it copied at the time.

**Exit Codes:**

- `0`: Nothing left for a person to review
- `1`: Answers were skipped and need review, or a restore was incomplete
- `2`: Connection error or exception

**Requirements:**

- Database must be running
- SQLAlchemy models must be importable

---

## Security Review Tooling

### `json_column_ast_sweep.py`

Enumerates every model attribute declared as `Column(JSON, ...)` /
`mapped_column(JSON, ...)`, `Column(MutableDict.as_mutable(JSON), ...)` /
`mapped_column(MutableDict.as_mutable(JSON), ...)`, or the `EncryptedJSON`
equivalent of either, across `app/models/*.py`, by parsing each file with
the `ast` module rather than scanning source lines. Matched call names live
in `COLUMN_CALL_NAMES` (`Column`, `mapped_column`); matched type names live
in `JSON_LIKE_TYPE_NAMES` — `EncryptedJSON` (`app/core/encrypted_types.py`)
is a `TypeDecorator` around `Text` that transparently encrypts a
`json.dumps`'d value; it is not `MutableDict`-wrapped, so it carries the
same shallow-copy-then-reassign risk (pitfall #12) as bare `Column(JSON)`.

**Purpose**: a line-anchored regex (`^\s*(\w+)\s*=\s*Column\(.*JSON`) cannot
see a multiline declaration such as `report_email_recipients = Column(\n
JSON, ...\n)` — the assignment target and the `JSON` reference land on
different source lines. Five rounds of `docs/security-review/SEC-00-cross-
cutting-baseline.md`'s sweep 9 were corrected because the JSON-column count
behind it was produced by hand-derived, ad hoc methods, or — round 8 —
because the script matched only the literal `JSON` identifier and missed a
custom-named type wrapping it (`EncryptedJSON`, on the medical-screening PHI
column), or — security-review Feature 00, pass 8 — because the script
matched only `Column(...)` calls after every model in the tree had already
moved to SQLAlchemy 2.0's `mapped_column(...)` declarative style, which
silently zeroed out the count (0 names, 0 declarations) rather than erroring.
This script is the authoritative, structural method, checked into the repo
so it can be re-run rather than re-derived.

**Usage:**

```bash
cd backend
python3 scripts/json_column_ast_sweep.py            # summary counts only
python3 scripts/json_column_ast_sweep.py --list      # every attribute name + location
python3 scripts/json_column_ast_sweep.py --by-file   # every declaration grouped by model file
```

**Expected Output:**

```
270 distinct attribute names, 354 Column(...)/mapped_column(...) declarations
referencing JSON, across 73 files in .../backend/app/models.
```

**Exit Codes:**

- `0`: always — this is a reporting tool, not a gate. Pipe `--list` into a
  diff against a recorded baseline if a future change wants CI to fail on
  drift in the JSON-column set.

**Requirements:**

- No database needed — reads `app/models/*.py` source only

---

## Deployment Setup

### `generate_vapid_keys.py`

Generates the VAPID keypair that identifies this server to the browser push
services (Apple, Google, Mozilla), enabling Web Push for the installed PWA.

**Purpose**: The two keys are base64url but encode different things, and neither
consumer tolerates the wrong form — `pywebpush` reads any private key whose
decoded length is not 32 bytes as DER, and `pushManager.subscribe()` rejects any
`applicationServerKey` that is not the 65-octet uncompressed point. Getting
either wrong fails at the worst moment: the browser accepts the subscription and
the push service silently answers 401.

**Usage:**

```bash
cd backend
python scripts/generate_vapid_keys.py
```

**Expected Output** (key values are shown as placeholders — real ones are
indistinguishable from live secrets, so they are deliberately not printed in
documentation):

```
# Add to your .env — the private key must never leave the server.
VAPID_PUBLIC_KEY=<87 base64url chars, always starting with B>
VAPID_PRIVATE_KEY=<43 base64url chars>
VAPID_SUBJECT=mailto:admin@yourdepartment.org
```

Paste the lines into `.env` and set `PUSH_ENABLED=true`. **Run this once per
deployment and keep the pair stable** — rotating it invalidates every existing
device subscription, and browsers offer no way to notify members, so each of
them has to re-enable push by hand.

**Requirements:**

- No database or running services; `cryptography` only

---

## Scripts Documented Elsewhere

Each script's own docstring (`--help`, or the top of the file) is the full
reference. **Dry run** means it writes nothing until told to.

| Script                                    | What it does                                                                                                                                                               | Guide                                                        |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `reset_login_lockout.py`                  | Shows why a member cannot sign in; can unlock the account or set a password                                                                                                | [Troubleshooting](../../docs/TROUBLESHOOTING.md)             |
| `rotate_encryption_key.py`                | Re-encrypts stored fields under the current `ENCRYPTION_KEY`. Dry run by default                                                                                           | [Key rotation](../../docs/KEY_ROTATION.md)                   |
| `reencrypt_to_aesgcm.py`                  | Re-encrypts fields still in the older Fernet format as AES-256-GCM. Dry run by default                                                                                     | [AES-256 runbook](../../docs/AES256_GCM_BACKFILL_RUNBOOK.md) |
| `encrypt_uploads.py`                      | Encrypts files stored before encryption at rest. Dry run by default                                                                                                        | [File storage](../../docs/FILE_STORAGE_HARDENING.md)         |
| `relocate_uploads.py`                     | Moves files into the organization-first folder layout. Dry run by default                                                                                                  | [File storage](../../docs/FILE_STORAGE_HARDENING.md)         |
| `migrate_uploads_to_remote.py`            | Moves files from the uploads volume to the department's S3, MinIO or Google Drive store. Dry run by default. `migrate_uploads_to_s3.py` is its former name and still works | [File storage](../../docs/FILE_STORAGE_HARDENING.md)         |
| `verify_audit_integrity.py`               | Checks the audit log's hash chain; changes nothing                                                                                                                         | [Troubleshooting](../../docs/TROUBLESHOOTING.md)             |
| `rehash_audit_chain.py`                   | Repairs hashes written before the timestamp fix. Read its warning first: it can hide real tampering                                                                        | [Troubleshooting](../../docs/TROUBLESHOOTING.md)             |
| `backfill_category_requirement_credit.py` | Credits pipeline requirements an older category match missed                                                                                                               | [Upgrading](../../docs/UPGRADING.md)                         |
| `report_supervision_loops.py`             | Lists members who report to someone they supervise; changes nothing                                                                                                        | [Known limitations](../../docs/KNOWN_LIMITATIONS.md)         |
| `validate_migrations.py`                  | Checks the migration chain; CI runs it with `--strict`                                                                                                                     | [Alembic migrations](../../docs/ALEMBIC_MIGRATIONS.md)       |
| `repair_schema.py`                        | CI only: brings a migrated test database to the shape startup produces                                                                                                     | [Migration rules](../../docs/rules/migrations.md)            |
| `verify_all_enums.py`                     | Checks every enum column in the database against the models; changes nothing                                                                                               | [Enum conventions](../../docs/ENUM_CONVENTIONS.md)           |
| `generate_seeded_position_grants.py`      | Regenerates the setup wizard's default position checkboxes from the registry                                                                                               | None                                                         |
| `build_us_zip_codes.py`                   | Rebuilds the ZIP code lookup from GeoNames                                                                                                                                 | None                                                         |
| `seed_test_users.py`                      | Development only: adds 50 test users with a shared password. Removed from the production image                                                                             | None                                                         |

---

## Adding New Scripts

When adding new utility scripts to this directory:

1. Add execute permissions: `chmod +x scripts/your_script.py`
2. Include shebang: `#!/usr/bin/env python3`
3. Add documentation to this README
4. Include usage examples and exit codes
5. Handle errors gracefully with clear messages

---

## Related Documentation

- [Enum Conventions Guide](../../docs/ENUM_CONVENTIONS.md)
- [Enum Consistency Tests](../tests/test_enum_consistency.py)
