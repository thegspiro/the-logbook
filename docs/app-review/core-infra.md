# Application Review — Core Infrastructure (Tier B)

**Prefix:** `CI2` · **Iteration:** B24 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-29 (pass 5), 2026-11-30 (pass 6), 2026-12-03 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9)

## Pass 9 (2026-12-11) — the scheduler's set times, and the WebP and GIF metadata walk: 1 fixed (docs), 1 flagged

### Scope

New since pass 8 (`c92207a5e..origin/main` under `backend/app/core/`,
`backend/app/utils/`, `backend/main.py` and `backend/alembic/env.py`), all
read:

- **The scheduler's set times** (`b4fbfe8fb`, `7d2fe76ef`): the new
  `services/scheduled_task_timetable.py` in full, the task loop in `main.py`,
  `timezone_named` in `utils/org_timezone.py`, and `result_activity_total` in
  `scheduled_tasks.py`.
- **WebP and GIF metadata removal** (`d9679f6fc` to `f8f7839b4`):
  `utils/photo_metadata.py` in full, JPEG and PNG included.
- **HEIC on every upload path** (`74dbb5fe3`, `6d7e45ee3`, `9f687c4fa`): the
  HEIC types in `utils/mime_validation.py`, the measured peaks in
  `utils/heic_to_jpeg.py`, and `FileStorageService.photo_for_storage`, which
  calls both.
- `EncryptedInteger` (`e4510d977`, `01eb2aeb6`), the ballot routes left out
  of the access logs (`41119ac6e`), `is_deadlock_error` (`7f6e91251`), the
  exported `FORMULA_PREFIXES` (`10fb797ea`) and the new org lock name
  (`6dabeda84`).

The audit-chain commits (`8401e57f3`, `d3cc3cbc7`, `edfca0364`) are B23's
fixes and were left to it. `utils/positions.py` (training seats) and
`utils/motion_votes.py` were reviewed by B19 and B6. `alembic/env.py`,
`core/config.py` and `core/database.py` did not change. The shared frontend
is B27's.

### Fixed

#### CI2-10 — LOW — UPGRADING did not say the monthly task can be skipped, or that a restart re-runs today's tasks — ✅ FIXED (docs)

**Where:** `docs/UPGRADING.md`, "The built-in scheduler runs daily jobs at
their set times".

**Before:** the entry said a weekly task restarted on another day waits for
its next weekday. The one monthly task, `membership_tier_advance` (08:00 on
the 1st), does the same: a backend booted on the 2nd counts the 1st's run as
done and waits for the next 1st. It also said a task whose time has passed
"runs once, in case the backend was down", which does not tell an operator
that a restart re-runs tasks that did run that morning (CI2-11).

**Now:** both are stated. Checked against `build_timetable`: booted at 09:00
on 2 January, the monthly task is not due on 31 January and is due at 08:01 on
1 February; booted at 09:00 on any day, the 07:00 low-stock alert is due. This
is prose only, so there is no test to see fail.

### Flagged (`KNOWN_LIMITATIONS.md`)

- **CI2-11 (LOW-MED) — the scheduler does not record that today's run of a
  daily task happened.** The day of each task's last run lives only in the
  memory of the worker that ran it (`TimetableEntry.last_slot_day`). A
  restart, or a worker taking the claim, runs every task whose time has
  passed today, including those that already ran. A restart at 15:00 sends
  `run_inventory_low_stock_alerts`'s 07:00 email again. The claim lasts 180
  seconds and is renewed between tasks, so one task longer than that also
  lets a standby worker in. Less than before 2026-12-09, when a restart ran
  every task. Whether to record each task's last run day where every worker
  can read it is a decision about the scheduler, so it was not changed.

### Checked and left alone

- **Set times.** Cron weekdays map correctly (0 and 7 are Sunday). A time in
  the spring-forward gap stays on its day, and one repeated in autumn is one
  slot. A changed department timezone neither re-runs yesterday's slot nor
  delays today's, and an unreachable database keeps the last zone. Every
  task of a day or longer in `SCHEDULE` parses. The timetable and cold-boot
  tests pass with the clock moved to 00:30, 05:30 and 23:55 (Pitfall #40). A
  task that raises is still marked run, as under the interval scheduler.
- **The metadata walk.** Each WebP and GIF read is bounds-checked before it
  is made, the chunk and block budgets bound the work, and nothing grows
  without bound (Pitfall #9). A mutation run of 20,000 damaged JPEG, PNG,
  WebP and GIF files raised nothing but the 400 refusal. The refusal logs a
  fixed label only (Pitfall #33).
- **`EncryptedInteger`.** Values are padded to 20 characters before
  encryption, so the stored length does not reveal the number of digits; a
  legacy row of plain digits reads back as its number; the column cannot be
  compared in SQL.
- **Ballot routes.** The pattern matches the member and token ballot routes
  (`/{id}/ballot`, `/{id}/vote`, `/{id}/vote/bulk`, `/{id}/proxy-vote`,
  `/ballot/vote`, `/ballot/vote/bulk`) and not `/ballot/lookup`; error
  reporting still sees them, as the comment says.
- **`is_deadlock_error`.** PyMySQL raises 1213 as `OperationalError`, which
  this checks; the apparatus retry it serves has its own tests.
- No `BaseHTTPMiddleware` anywhere (Pitfall #4).
- Pass 8's open items still hold: CI2-9 (`bot\b` in the click heuristic),
  CI2-5 (one HEIC conversion per worker), CI2-6 (the fallback limiter's
  per-account key with Redis down). The `db_retry` write helpers still have no
  caller in `app/` and stay OPEN for the owner; the new `is_deadlock_error` is
  a classifier and changes nothing about them.

### Not done

- `scheduled_tasks.py` was read only for `result_activity_total`, the
  `SCHEDULE` entries and two runners (low-stock alerts, the open-ended leave
  digest). Whether each daily task is safe to run twice was not checked task
  by task; CI2-11 asks the owner instead.
- The deadlock retry in `endpoints/apparatus.py` belongs to B2.

**Completion gate (pass 9):** only `docs/` changed; no Python, TypeScript or
test file.

- `mypy_ratchet.py` 0 errors, matching the baseline;
  `check_endpoint_permissions.py --strict` 0 errors, 0 warnings on 2,439
  handlers.
- The timetable and cold-boot tests (52), and the photo metadata, HEIC,
  encrypted types, `db_retry`, unlogged paths, log call shape, clock sweep
  and CSV sweep tests (278) pass; the 18 backend test files that name a
  changed document pass under the unit job's marker expression (491).
- Frontend: `npm run typecheck` and `npm run typecheck:tests` clean;
  `npx eslint src --max-warnings 0` clean; the two Vitest files that read
  docs from disk pass (7).
- `npx prettier --check` clean on the four changed documents.

## Pass 8 (2026-12-05) — the delta since pass 7, and Short Links' shared parts (1 fixed, 1 flagged)

Lens for this pass: the `backend/app/core/`, `utils/`, `main.py` and `alembic/`
commits since 2026-12-03, read hunk by hunk: the physicals token redaction
(`49ecf8772`), the outreach naming helpers (`328ac7526`, `dfd7d4946`), the
preview PDF's section breaking (`4b24d8fec`) and the shared parts of Short
Links (`96395c8df`). Pass 7's header sweep (a request header stored in a bounded
column) was repeated over every model changed since. The review was delegated
and its fix checked against the code before it was recorded.

### Fixed

- **CI2-8 — LOW/MED — previewing a form with a new, empty section failed.** The
  evaluation template builder's preview PDF lays out unsaved edits, so a section
  just added, with no items and no description, reached `padded([])`, and
  reportlab refuses a table with no rows. The builder got a 400 whose detail
  named a reportlab `Table` object. Publishing already refuses an empty section;
  previewing a draft did not. Such a section now prints its heading alone, on the
  preview and record paths (`utils/evaluation_pdf.py`, `_layout`). The defect
  predates `4b24d8fec`, which moved the call. The test in
  `test_evaluation_pdf.py` was committed alone and went red on the unfixed code.

### Flagged

- **CI2-9 — LOW (owner decision).** The Short Links bot heuristic
  (`utils/user_agent.py`, `_BOT`) matches `bot\b`, which also matches phone
  models whose name ends in "bot": a CUBOT phone sends `Android 10; CUBOT X30`,
  so its clicks are filed as a bot's and left out of the link's totals. It only
  miscounts statistics; how strict the heuristic should be is a judgement about
  the click report.

### Checked and left alone

- **Physicals token redaction**: `/physicals/` in `TOKEN_PATH_PATTERNS` covers the
  page and the public API, and no authenticated route under that prefix loses its
  ids. The public router is mounted `TOKEN_ADDRESSED`.
- **Short Links**:
  - `links.view` / `links.manage` are in the registry, and the six system
    positions that hold them match the grant migration's frozen slug set. The
    migration adds only, touches only `is_system` rows, can run twice and is
    guarded on the table (Pitfalls #23, #26).
  - The redirect's destination comes only from the stored row, which accepts
    http/https with no embedded credentials, so there is no open redirect. The
    public route is rate limited and falls back to the capped in-memory limiter.
  - Clicks store the referrer's host cut to 255, device, browser and OS from
    fixed short lists, and a 64-character visitor hash. No address or raw
    `User-Agent` is stored. The prune is batched and a second run is a no-op
    (Pitfall #36). nginx's `/go/` location forwards `X-Forwarded-For`.
- **Preview section breaking**: apart from CI2-8, the grouping keeps a
  description with its first item.
- **Header sweep**: no new header-to-bounded-column write since pass 7;
  `Vote.user_agent` (CI2-7) is in place. No `BaseHTTPMiddleware` anywhere.
  `alembic/env.py` is unchanged.

### Not done

- The `db_retry` write helpers stay OPEN for the owner; they still have no
  callers in `app/`.
- CI2-5 (one HEIC conversion per worker) and CI2-6 (the fallback limiter's
  per-account key with Redis down) were re-read and still hold.

**Completion gate (pass 8):**

- `flake8`, `black --check` and `isort --check-only` clean on the changed files;
  `mypy_ratchet.py` 0 errors, matching the baseline;
  `check_endpoint_permissions.py --strict` 0 errors, 0 warnings.
- Serially: the short-link, error-reporting, evaluation PDF and bundle-name tests,
  152 passed; the evaluation starters and preview, certified-results PDF and PDF
  provenance tests, 62 passed. No existing test changed; no frontend change and no
  migration.

## Pass 7 (2026-12-03) — the delta since pass 6, and what pass 6 left unread (1 fixed)

Lens for this pass: the `backend/app/core/` and shared `utils/` commits since 2026-11-30
(the pillow-heif decoder and its coded-size cap, the audit-chain bounds and checkpoint
ids, the GeoIP verdict cache, the youth firesetter permission, the portal access-log
widths, and the shared PDF running header), plus the two items pass 6 recorded as not
read. The portal access-log fix (B26) cut two caller-controlled headers to their
columns, so the pass looked for the same defect at every other place a request header
is stored in a bounded column.

### Fixed

- **CI2-7 — MED — a long browser header refused a member's ballot.** `Vote.user_agent`
  is `String(500)`, and all six ballot paths (`cast_vote_with_token`,
  `submit_ballot_with_token`, `submit_member_ballot`, both `cast_vote` routes and
  `cast_proxy_vote`, from `api/v1/endpoints/elections.py`) stored the `User-Agent`
  header as sent. Under the default strict `sql_mode` a longer header fails the insert
  with `1406 Data too long` (reproduced on the dev MariaDB), so the member saw a 500 and
  the vote was not recorded. The model now keeps the first 500 characters through a
  `@validates` hook, which covers every writer, present and future, in one place; the
  header is audit context, not the ballot (`test_vote_user_agent_bound.py`, red on the
  unfixed model for both construction and later assignment).

### Checked and left alone

- **Every other stored request header fits its column.** Push subscriptions
  (`notifications.py`), public forms, follow-up forms and the outreach feedback form
  cut the header to 500; shift and member evaluations cut it to 512 in
  `evaluation_service`; the audit log, sign-in sessions, IP-exception attempts,
  onboarding and the portal access log store it as `Text`. The client IP beside it comes
  from `get_client_ip`, whose forwarded value is the hop the trusted proxy appended, not
  one the client wrote.
- **HEIC coded-size cap** (`heic_decode_worker._pixels`): the cap is taken on the larger
  of the displayed size and every `clap` entry's coded size, a declared size of zero is
  refused before decoding, and a missing private attribute refuses every photo rather
  than falling back to the crop. Rotation keeps the pixel count, so `irot` cannot slip
  past it.
- **Audit chain** (`verify_integrity`, `create_checkpoint`, the checkpoint walk): a 0
  bound is now treated as a bound everywhere, checkpoints attest the ids found rather
  than those asked for, and a gap of ids nobody holds no longer ends the walk. All three
  are B23 pass 7 fixes with their own tests; nothing further found.
- **GeoIP**: only the country is cached and the blocked verdict is read from the list in
  force, so a change to the blocked list takes effect for cached addresses at once.
- **`burn_password_verification`** (pass 6 "not done"): one Argon2 verification against
  a dummy hash built once with the live parameters, called on each sign-in refusal that
  comes before the real verify (no such user, no password, locked).
- **The `aclose()` changes** (pass 6 "not done"): the Redis client and the three pub/sub
  listeners close with `aclose()`, which the pinned `redis==8.1.0` provides.
- **`pdf_running_header`**: `page_mark` centres on a letter page, and both of its users
  (draft minutes, evaluation previews) are letter; the header text is drawn on the
  canvas, so no markup is parsed.

### Not done

- The `db_retry` write helpers stay OPEN for the owner, as in passes 5 and 6.
- CI2-5 and CI2-6 stay flagged as recorded in pass 6.

**Completion gate (pass 7):**

- `flake8`, `black --check` and `isort --check-only` clean on the changed files.
- The new test passes (5), and the election, vote and ballot test files pass with it
  (see the PR); no frontend change.
- No existing test changed.

## Pass 6 (2026-11-30) — the delta since pass 5 (3 fixed, 2 flagged)

Lens for this pass: what changed in `backend/app/core/` and the shared `utils/` since
2026-10-29 (about 35 core commits), read with the code each change touches, plus the
unchanged upload helpers those utilities call. The PDF renderers belong to their
features' reviews and were not read. Each fix has a test that went red on the unfixed
code first.

### Fixed

- **CI2-2 — MED — a migration that existing rows break was marked as applied.**
  `migration_recovery.is_duplicate_error` counted any message containing "duplicate",
  and that includes `1062 Duplicate entry`. That error means the rows already there
  break the unique index or key the migration adds, not that the change exists. So
  since 2026-11-23 such a migration (for example `20260812_0003` with duplicate
  applicant emails) was written into `alembic_version` as applied, and the backend
  booted without the index and never tried it again. 1062 now stops the upgrade, as
  `docs/UPGRADING.md` already told operators to expect, and UPGRADING has a new
  section for installs that started through such a skip
  (`test_migration_recovery.py`, new 1062 case).
- **CI2-3 — LOW — every `EncryptedEnum` shared one statement-cache key.** The enum
  was stored as `python_enum` but the `__init__` parameter was `enum_class`, and
  SQLAlchemy keys a `cache_ok` type on attributes named like its parameters. So the
  key was `(EncryptedEnum,)` for every enum. It is latent today (the two uses are on
  different columns), and is fixed by renaming the parameter
  (`test_encrypted_types.py`).
- **CI2-4 — MED — phone photos were stored on their side.** `optimize_image` drops
  EXIF and never applied EXIF Orientation, so a portrait phone photo stored with its
  pixels sideways (Orientation 6) came out turned 90°. This covered profile photos,
  equipment-check failure photos, storefront product images and suggestion
  screenshots. It now applies `ImageOps.exif_transpose` first; photos already stored
  are unchanged (`test_image_processing.py`).

### Flagged

- **CI2-5 — LOW.** The HEIC conversion slot is one per uvicorn worker, so the
  four-worker images run four conversions at once against the memory figure the
  25 MP cap was sized for. This is recorded with the HEIC entries in
  `docs/KNOWN_LIMITATIONS.md`, and the docstring now says it.
- **CI2-6 — LOW (owner decision).** With Redis down, the per-account sign-in key lets
  about 67 addresses fill the fallback limiter's lockout table and trip its
  30-minute scope-wide refusal (`security_middleware.py`, `rate_limit_login`).

### Also corrected

- `PROGRESS.md`'s B21 pass-6 log entry said B21 ended the sixth pass; B22–B27 remain.

### Checked and left alone

- Every permission granted by default since pass 5 has the migration that applies it
  to stored positions (Pitfall #23). The reviewer checked each frozen slug set against
  the live registry: CRR, youth firesetter, apparatus events, medical-screening
  details, history, evaluations, prospective members and the outreach renames.
- The new rate-limit, step-up throttle and config validators: capped caches
  (Pitfall #9), and no boot refusal without an UPGRADING entry.
- The HEIC child process (pixel cap before decode, no core dumps, reaped on timeout
  and cancel, no shell), the JPEG/PNG metadata stripper, `org_locks` (Pitfall #27),
  `org_scoping` (fails closed, probationary counts as current), `enum_normalization`,
  `item_dates` (the department's day), `csv_export` (Pitfall #15), and Pitfall #33
  across both directories.

### Not done

- `core/security.py` (the Argon2 timing-equalization commit) and the one-line
  `aclose()` changes were not re-read.
- The `db_retry` write helpers stay OPEN for the owner, as in pass 5.

**Completion gate (pass 6):**

- `flake8`, `black --check` and `isort` clean on the changed files. The mypy ratchet
  is at 0, matching the baseline, and `check_endpoint_permissions.py --strict` reports
  0 warnings.
- The covering tests pass (see the PR); no frontend change.
- One existing test file gained a case (`test_migration_recovery.py`'s parametrized
  list); no existing assertion changed.

## Pass 5 (2026-10-29) — the shared null-refusal base class had no test of its own (1 gap closed)

This module is foundation code with no endpoints and no update routes, so the
update-payload method of B18–B22 and the state-machine lens of B23 had nothing to drive.
The pass looked instead at what the earlier passes of this rotation added to the
foundation, and at the new pitfalls (#9, #33, #34, #36).

### CI2-1 — LOW — `RefusesNull` was covered only by other modules' integration tests — ✅ FIXED

`RefusesNull` (`schemas/base.py`) is the one place an explicit `null` that a handler
would acknowledge and ignore, or store and then fail to serialize, becomes a 422. It now
has 17 subclasses across training, scheduling, roles, users and skills. Nothing under
`tests/` named it: its behaviour was exercised only through those modules' integration
files, which do not run in the unit job, and nothing checked that a subclass's
`null_refused` list names real fields. A typo there refuses nothing and reads as
protection.

**Closed** with `tests/test_refuses_null.py` (42 tests, marked `unit`, DB-free): the four
behaviours (a listed field refuses `null` and the error names it, an unlisted field still
takes `null`, an omitted key is untouched, a value is kept) and a sweep over every
subclass asserting each listed name is a field and each subclass lists something. The
sweep found no existing typo. It has teeth: with one name misspelled in `RoleUpdate` it
fails with "RoleUpdate lists non-fields: ['nmae']", and passes again once restored.

### Checked and left alone

- **`utils/db_retry.py`**: `with_db_retry` and `retry_on_db_error` are used by no
  application code; only `is_transient_db_error` is (`dependencies.py`, `auth_service.py`).
  Pitfall #36 names them as an existing mechanism for reads, so they were kept, and their
  docstring now says what the pitfall does: a `2013 Lost connection` can arrive after the
  statement committed, so wrapping a write can apply it twice. **OPEN** for the owner:
  keep them as a documented read helper, or delete them with their 16 tests and the
  pitfall's table row.
- **In-memory caches (pitfall #9)**: the six module-level dicts found
  (`branding_service`, `upload_encryption`, `file_storage_service`, the two OAuth caches)
  are keyed by a fixed set or an `OrderedDict` with a cap; none grows without bound.
- **Dependency pins (pitfall #34)**: `requirements.txt` pins every package with `==`
  except `tzdata>=`, which is deliberate for a data package; `package.json` follows its
  own caret convention.

### Not done

- The six checklist dimensions other than the above were not re-run; passes 1–4 stand,
  including **CI-9**, **CI-4**'s full fail-closed decrypt, **CI-11** and the **CI-10**
  residual, all still gated on ops, config or migration work.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
no frontend change · new `test_refuses_null.py` 42 pass, all collected under the unit
job's marker expression · 1,007 tests selected by
`core_|_core|model_updates|refuses|db_retry|encrypt|csv|middleware|config|log_call|logging`
pass.

---

## Pass 4 (2026-08-09) — invariants re-verified, no code change

Re-verified the crypto/CSV/middleware foundation: **CI-1** `SafeCsvWriter` present
and used by the exporters; **CI-4** the field decrypt path narrows its catch to
`except InvalidToken` so a genuine `InvalidTag` propagates (2 refs in
`encrypted_types.py`) — the same fail-closed posture this session applied to the
external-training `_decrypt_field` (B18) and the MS-1 medical-screening columns (B1);
**CI-5** AES-256-GCM (600k PBKDF2); **Pitfall #4** middleware is pure ASGI (no
`BaseHTTPMiddleware`); `app/core/*.py` E712-free; latent-500 lens N/A (foundational
code, no enum-bearing request schemas).

Open items unchanged, all ops/config/migration-gated: **CI-9** (TLS posture,
`optimize_image` fail-closed, Redis cert), **CI-4 full fail-closed decrypt** (remove
the legacy-plaintext `InvalidToken` fallback entirely — gated on the app-wide
encryption backfill completing; not flippable now while legacy plaintext still
exists across columns), **CI-11** (the unreachable in-memory rate-limit fallback —
a behavior change), **CI-10 residual** (design/migration).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — verified clean, no code change

Re-verified the crypto/CSV/middleware foundation:

- **CI-1** — `SafeCsvWriter` (`utils/csv_export.py`) present; the five exporters use
  it (Pitfall #15).
- **CI-4** — the field decrypt path narrows its catch to `except InvalidToken` (legacy
  plaintext only); a genuine AES-256-GCM `InvalidTag` propagates
  (`encrypted_types.py:49`).
- **CI-5** — field encryption is AES-256-GCM (600k PBKDF2), per the corrected docs.
- **Pitfall #4 (pure ASGI middleware)** — `security_middleware.py` explicitly does
  **not** import `BaseHTTPMiddleware` (module note, line 18); every middleware there
  is pure ASGI (`__call__(scope, receive, send)`), so the Set-Cookie-stripping hazard
  the pitfall warns about doesn't apply.

**E712-free** across `app/core/*.py` and `app/main.py`. **Latent-500 lens N/A** —
this is foundational code (config/crypto/middleware/database), not a resource module
with enum-bearing request schemas.

### Still flagged (unchanged)

- **CI-9** (TLS-CRITICAL posture, `optimize_image` fail-closed, Redis cert — ops/
  config decisions), **CI-4 full fail-closed decrypt** (flip once the AES-256-GCM
  backfill completes — migration-gated), **CI-11** (defense-in-depth), **CI-10
  residual** (design/migration).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · no code changed.

---

## Pass 2 (2026-08-08) — six-lens sweep — no code change

Re-verified this hardened foundation against the infra lenses. **All clean, no
code change:**

- **Middleware** — all five classes are pure ASGI (`__call__(scope, receive,
send)`); `BaseHTTPMiddleware` is not imported (Pitfall #4); wrapped `receive`
  callables (`limited_receive`, `_replay_receive`) are `async`; header extension on
  `http.response.start` preserves `Set-Cookie`.
- **Bounded caches (Pitfall #9)** — `RateLimiter` (`_MAX_KEYS` + eviction),
  public-portal caches, GeoIP `_ip_cache`, and the IP allowlist TTL cache all have a
  size cap + eviction. Crypto cipher caches are keyed on operator-set legacy keys
  (not attacker-controllable).
- **Crypto fail-closed** — field encryption is AES-256-GCM AEAD (`$gcm2$`, 600k
  PBKDF2; `$gcm1$` 100k read-only); `decrypt_data` re-raises `InvalidTag`/
  `InvalidToken` when no key verifies; `EncryptedText` lets `InvalidTag` propagate
  (only legacy-plaintext `InvalidToken` is swallowed). The CI-10 `clear_pattern`
  wildcard-delete footgun is confirmed **removed**.
- **JWT / secrets** — HS256 allowlist + `require:["exp"]`; secrets masked in
  `Settings.__repr__`; DB password scrubbed from connect-error logs;
  `safe_error_detail` blocks SQL/paths/tracebacks/mem-addrs and caps length.

### Flagged (LOW, defense-in-depth) — CI-11 — ✅ FIXED 2026-08-17

**Resolved.** `check_rate_limit` now passes `raise_on_error=True`, which is what makes
the in-memory fallback below reachable; the helper's error path was already
distinguishable from "not limited" via that flag, so honoring the comment's
intent needed no new behavior in `is_rate_limited` itself — only the caller
opting into it, exactly as `public_rate_limit` already did. Covered by
`test_auth_limiter_falls_back_when_redis_command_fails`, confirmed to fail
without the fix. Original finding follows.

The auth rate-limit's "fall back to in-memory on Redis error" path
(`check_rate_limit` → `redis_rate_limited(fail_closed=False)`) is effectively
**unreachable**: the redis helper catches its own exceptions and returns `False`
(not-limited) rather than raising, so the outer `except → in-memory` fallback never
runs. Net effect: in the narrow window where Redis is _connected_ but a command
transiently errors, that one auth request is limited by neither backend (fail-open).
A full Redis outage is unaffected (in-memory applies). Not attacker-triggerable and
one of several brute-force controls, so **flagged, not fixed** — honoring the
comment's intent is a behavior change (have the helper distinguish "error" from
"not limited" for callers wanting the fallback). CI-9 and the other pass-1 residuals
stand unchanged.

**No code changed.** The verifications and the one new DiD flag are the deliverable.

**Backend:** `core/config.py`, `core/database.py`, `core/cache.py`,
`core/websocket_manager.py`, `core/security.py` (crypto), `core/encrypted_types.py`,
shared `utils/`
**Prior audit:** `docs/module-audit/core-infra.md` (iteration 24) — CI-1 (CSV
injection ×5), CI-2 (DSN leak), CI-3 (WS DoS), CI-4 (decrypt fail-open), CI-5
(AES-256 doc), CI-6/7/8 fixed; CI-9, CI-10 flagged.

---

## Scope

Tier B: the open CI-9/CI-10 items. The crypto/auth/config foundation is strong and
was re-confirmed. Two of the flagged crypto items turned out **already resolved**
since the audit (doc drift), one dead footgun was removed, and the genuine
ops/migration decisions stay flagged.

## Findings

### CI-5 / CI-10 crypto#3 — field encryption is now AES-256-GCM at 600k PBKDF2 — ✅ ALREADY FIXED (doc drift corrected)

The audit flagged (CI-5) that switching from Fernet (AES-128-CBC) to real AES-256
would need re-encryption, and (CI-10 crypto#3) that the KDF used 100k PBKDF2
iterations vs OWASP's ~600k. **Both are done:**

- `core/security.py` now encrypts new values with **AES-256-GCM** (AEAD), tagged
  `$gcm2$`; legacy Fernet values remain readable, and `scripts/reencrypt_to_aesgcm.py`
  backfills existing rows (see `docs/AES256_GCM_BACKFILL_RUNBOOK.md`).
- The current KDF work factor is **600k** iterations (`_KDF_ITERATIONS_V2`,
  `$gcm2$`); the 100k `$gcm1$` path is retained **read-only** for values written
  during the migration.

`docs/module-audit/core-infra.md` (CI-5, CI-10) and `KNOWN_LIMITATIONS.md` are
corrected to reflect this.

### CI-10 (cache) — `clear_pattern` wildcard-delete footgun — ✅ FIXED (removed)

`CacheManager.clear_pattern(pattern)` did a `scan_iter` + bulk `delete` over a
caller-supplied Redis pattern. It had **no callers** anywhere (source or tests) and
was a footgun — a future caller passing an unsanitized/over-broad pattern could wipe
swaths of keys with no layer catching it. **Removed** (with a comment pointing to a
namespaced replacement if bulk invalidation is ever needed). No behavior change —
nothing used it.

### CI-9 — 🚩 FLAGGED (ops / behavior decisions, unchanged)

- **DB/Redis TLS only WARNS in prod** (not CRITICAL) — promoting to boot-blocking is
  the correct HIPAA posture but would refuse boot for any prod currently running
  without TLS (ops decision).
- **`optimize_image` fails open** — a valid-header decompression bomb (or any
  processing error) returns the original bytes unprocessed, storing the bomb and
  bypassing EXIF/GPS stripping. The global `MAX_IMAGE_PIXELS` still bounds decode,
  but making `optimize_image` reject/re-raise changes the avatar/equipment-photo
  upload contract (behavior change).
- **Redis TLS uses `CERT_NONE`** when no CA is configured — failing closed could
  break deployments relying on this path.

### CI-10 (residual) — 🚩 FLAGGED (design / migration, unchanged)

- Redis cache manager has **no tenant namespacing** — all current callers use
  intentionally-global keys (no PHI/PII cached), so no live issue; a namespacing
  guardrail is a design addition.
- WebSocket `accept()` before auth (deliberate, so close codes reach the browser).
- MFA **recovery codes are 40-bit unsalted SHA-256** (well-mitigated: Fernet-encrypted
  at rest, single-use, lockout-throttled; migration-shaped).
- **CI-4 full fail-closed decrypt** — the decrypt path still passes legacy plaintext
  through on `InvalidToken`; a full fail-closed switch is now _enabled_ by the
  AES-256-GCM backfill script but remains a per-deployment completeness decision
  (must confirm no legacy rows remain first).

## Verified good ✅ (re-confirmed)

- CI-1 (`SafeCsvWriter` on all five exporters), CI-2 (scrubbed DSN logging), CI-3
  (`MAX_CONNECTIONS_PER_ORG`), CI-4 (`except InvalidToken` narrowing), CI-6
  (`require: ["exp"]`), CI-7 (`html.escape` in security email), CI-8 (comment) all
  hold. Argon2id hashing, HS256-pinned JWT, CSPRNG tokens, fail-closed secrets,
  org-partitioned WebSocket broadcasts all intact.

## Documentation

`docs/module-audit/core-infra.md` corrected (CI-5 + CI-10 crypto#3 already fixed);
`KNOWN_LIMITATIONS.md` crypto row updated.

## Future development

1. **CI-9** — TLS-CRITICAL posture, `optimize_image` fail-closed, Redis cert
   verification — each an ops/contract decision.
2. **CI-4** — flip the decrypt path fully fail-closed once the AES-256-GCM backfill
   is confirmed complete in a deployment.

## Completion gate

| Check            | Result                                                                               |
| ---------------- | ------------------------------------------------------------------------------------ |
| `flake8` (cache) | ✅ 0 violations                                                                      |
| `black --check`  | ✅ unchanged                                                                         |
| `tsc --noEmit`   | ✅ n/a — no frontend change                                                          |
| backend tests    | ✅ cache-related tests **8 passed**; no test referenced the removed `clear_pattern`. |
