# Application Review — Onboarding (Tier B)

## Pass 8 (2026-12-05) — the rest of the route file and wizard, and a session that lapsed mid-setup (5 fixed, 4 flagged)

Pass 7 left the rest of the onboarding route file and wizard unread. This pass
read both end to end, in sections. The only change since pass 7 that touches
onboarding is Short Links (`96395c8df`): `links` is a settings-only module that
defaults off, the wizard does not offer it, and its seeded grants are kept, so it is
consistent. Both reads were delegated, and every fix was checked against the code
before it was recorded. Each fix has a test committed before it and seen red on
the unfixed code. No route guard changed, and no existing test changed.

### Fixed — backend

#### ONB2-12 — LOW/MED — Re-saving stations or apparatus after a lapse created them twice — ✅ FIXED

**Cause.** A setup session that idles for 30 minutes is replaced by a new one that
carries only the organization id. `/session/stations` and `/session/apparatus`
delete the rows their own session recorded and insert the new set, so a re-save
in the new session deleted nothing and inserted the department's stations or
units again. The first copy was in no session's list, so it could never be removed
(Pitfalls #27, #36).

**Fix.** A freshly minted session adopts the `stations` and `apparatus` records from
the newest earlier session of the same organization (`_carry_row_step_ids`).
Nothing else crosses over; the configuration other steps saved is ONB2-11. The
test also proves another organization's session is not adopted
(`test_onboarding_session_step_carryover.py`).

**Follow-up (PR #4984 review).** Adopting the ids let a stale draft delete saved
rows: the new session's form never loads them, so a second tab opened before the
first saved North Station, then continued with its empty (or older) draft,
deleted North Station without the owner seeing it. Carried ids are now recorded
as `carried_ids` and replaced only when the submission names that station or
unit again (by name or unit number, ignoring case), which is the duplicate
ONB2-12 is about. Every other carried row is kept, and stays protected on later
saves in the same session; rows the session wrote itself are still replaced, so
Skip still clears them. No schema or frontend change. The limit: a station saved
before a lapse cannot be removed from the wizard afterwards, as before ONB2-12;
it is removed under Facilities. The endpoint tests in the same file save an
empty and a stale draft against real carried rows.

**Second follow-up (PR #4984 review).** Matching by name alone missed an edit
to that field: after a lapse the wizard's client starts a new session and resends
the draft, so a station renamed but keeping its number failed on the
per-organization number index, and a renamed unnumbered station or a renumbered
unit was saved twice. Before ONB2-12 the same resave failed or duplicated even
without the edit. The stations and apparatus saves now return the created
`record_ids`, the wizard keeps each one on its draft row (`recordId`) and sends it
back as `record_id`. A carried row is replaced when the draft names its id, its
name or unit number, or (stations) its station number, which the index makes
unique. A client id is honoured only if the session carries it in the
organization, and is otherwise ignored, so the row is saved as new. Both
additions are optional fields, so an older draft still saves. Endpoint tests
rename a numbered and an unnumbered station and renumber a unit across a
renewal, and the page tests check the id is kept and sent back.

**Third follow-up (PR #4984 review).** Matching on name _or_ number could
resolve one row to two saved stations: North saved as station 1, South added as
station 2 in another tab, then North resent as station 2 after a renewal matched
North by name and South by number, deleting South. Each submitted row now
resolves to at most one carried row before anything is deleted. A valid record
id is the identity and nothing else is matched. Without one, a name and number
that point at different stations are refused with a 409 naming both. A station
or unit number held by a carried row the save keeps is refused rather than
deleting that row. Stations also refuse two rows with one number, or a number
held by any station the save does not replace (the headquarters, one added under
Facilities), as a 409 instead of the index's 500. The wizard shows the server's
sentence in its error banner and keeps the draft.

**Fourth follow-up (PR #4984 review).** Station names need not be unique, so the
third follow-up refused an unchanged draft without ids holding North #1 and
North #2: each name matched both. A row now resolves to the station that every
matching key points at, so the number narrows the name. It is refused only when
the keys share no station, or still leave two different ones (a bare "North"
against North #1 and North #2). Rows identical in every key are duplicates and
are replaced together. Apparatus match on the unit number alone, so its rule is
unchanged.

### Fixed — frontend

#### ONB2-21 — LOW — Retry after a failed Skip ran Continue — ✅ FIXED

On Stations, Apparatus, File Storage and Email, the error banner's Retry always ran
Continue. An administrator who came back to drop stations and hit a network error
on Skip saved them again by pressing Retry; on File Storage and Email, Retry
demanded the credentials being skipped. Each page now repeats the last action, as
IT Team already did.

#### ONB2-22 — LOW — The owner's name and membership number were stored untrimmed — ✅ FIXED

A membership number of spaces was stored as is, so the owner did not get the
department's next number the help text promises for a blank field, and " Riley "
kept its spaces. The three fields are trimmed (blank number omitted) and carry the
backend's length limits.

#### ONB2-23 — LOW — Escape closed the reset dialog mid-reset — ✅ FIXED

`useDialog` listens on the whole document, so Escape bypassed the panel's own guard
and closed the dialog while the reset ran, and a failure was then reported in a
dialog no longer on screen. Escape is now off while resetting, and the failure
text is `role="alert"`.

#### ONB2-24 — LOW — The error banner's buttons were too small to tap — ✅ FIXED

Retry, Dismiss and the close cross were 32px and 16px on every wizard step. They
now carry `touch-target-phone`.

Two `eslint-disable` suppressions were also removed without a behaviour change:
`ErrorAlert`'s `onRetry` is typed, and `utils/validation.ts`'s regex lost its
useless escapes (checked to match the same characters across ASCII 32–126).

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **ONB2-11 — MED — a lapsed session drops most of what was saved.** After the
  30-minute lapse only the organization id (and, since ONB2-12, the stations and
  apparatus ids) reach the new session. Module choices, email and storage
  configuration, the sign-in platform and the IT and backup contacts saved only to
  the old session are not read at `/complete`, so the install finishes with default
  modules, no email and no IT accounts, and no error. The 401 says saved progress is
  retained.
- **ONB2-14 — LOW — four onboarding routes have no caller.** `POST
/onboarding/organization`, `/onboarding/modules` and `/onboarding/notifications`
  (which marks email complete for any body) are never called, and `/session/roles`
  is reached only through `/session/positions`. All four are guarded.
- **ONB2-15 — LOW — failure paths log raw exception text.** `create_system_owner`
  logs the full traceback, and the org, IT team, email and storage persist paths log
  the exception. The engine has no `hide_parameters`, so an `IntegrityError` there
  would log the owner's email and password hash. It does not appear reachable on a
  fresh install (duplicates are refused first).
- **ONB2-25 — LOW — Retry after a failed owner creation cannot succeed.** The page
  clears both password fields for security, so Retry can only say "Password is
  required".
- ONB2-9 and ONB2-10 were re-read and still hold; ONB-7's in-progress window
  remains accepted.

### Open (LOW, recorded here only)

- ONB2-13: `reset_onboarding` checks `is_completed` once without a lock, so a Reset
  and a Finish pressed in two tabs together can erase a just-completed install.
  Only the System Owner can reach it. The fix (lock the status row and re-check)
  needs `test_onboarding_reset_cookies.py`'s session mocks changed in their own
  commit.
- ONB2-26: the sign-in platform cards stay clickable while the save is in flight,
  so the summary can show a platform other than the one saved.
- ONB2-27: File Storage's field help is not tied to its input with
  `aria-describedby`.
- `ITTeamBackupAccess.tsx` keeps a `react-hooks/exhaustive-deps` suppression on its
  mount-only prefill effect; removing it means restructuring the prefill.

### Verified good ✅

- Every route's guard: `/start` and `/reset` require owner authority; every write
  refuses after completion; completion, positions, stations and apparatus take the
  status lock before the completion check; the GETs need a session.
- Double submits are covered: organization and owner locked and refused, positions
  and completion locked, stations and apparatus locked, key custody idempotent; on
  the frontend `useApiRequest`'s synchronous guard and `isSaving` flags.
- No response returns a secret. Session id and CSRF token live only in
  sessionStorage; credentials stay in page memory and are cleared after a save;
  KeyCustody shows only the fingerprint.
- `_persist_session_data_to_org` deep-copies (Pitfall #12); clearing the phone
  writes NULL (#1); stations, apparatus, roles and the custody owner lookup are
  org-scoped (#14); `_deferred_rank` logs an index, not an email (#33).
- SetupComplete reads the remaining items from the backend checklist (#29), and
  OnboardingCheck clears its polling timeout on unmount.

### Completion gate

- Backend, from `backend/`: `flake8`, `black`, `isort` clean on the changed files;
  `mypy_ratchet.py` 0 errors; `check_endpoint_permissions.py --strict` 0 errors.
  Every onboarding test plus the org-scoping, log-shape and import-time-clock
  sweeps: 325 passed, serially. The new tests are excluded from the unit job's
  marker expression.
- Frontend, from `frontend/`: `npm run typecheck`, `npm run typecheck:tests`,
  `eslint src --max-warnings 0` clean; `src/modules/onboarding`, 53 files / 527 tests
  passed; each new test passes alone with `-t`; the build is clean, and the first
  load is 416,704 bytes, under the 416,768 budget. Every changed file is a lazy
  wizard page or a component only those pages import.

## Pass 7 (2026-12-03) — the owner's credit, an email in the log, and two wizard pages (4 fixed)

Lens for this pass: the onboarding code barely moved after pass 6 (the youth
firesetter position template and grants were the only change), so the pass took
the four items pass 6 recorded as not done and read them against the code. Each fix
has a test that went red on the unfixed code first.

### Fixed

- **ONB7-1 — LOW — the seeded categories were credited to an arbitrary account.**
  `_seed_default_data` passed `select(User).limit(1)` to the admin-hours seed as
  `created_by`: whichever user the database returned first, from any organization,
  and possibly an IT contact created moments earlier at the same completion. It now
  credits the System Owner the wizard recorded (`admin_username`) in the
  organization being seeded, and falls back to that organization's earliest account
  (`test_onboarding_seed_credit.py`, database stubbed because the method picks the
  oldest organization, which the shared test database cannot make the test's own;
  the unfixed method credited the stub's unrelated user).
- **ONB7-2 — LOW — a dropped rank was logged with the IT contact's email**
  (Pitfall #33's second half). The warning now names the contact's place in the
  wizard's list ("IT contact 2"), which is what an administrator needs to find the
  row (`test_onboarding_it_team_ranks.py`, new class).
- **ONB7-3 — LOW — a failed save on the last step toasted nothing, then the wrong
  reason.** `NavigationChoice` toasted the hook's `error` state, which is the value
  the render that started the request captured: null on the first failure, and the
  previous failure's text on a later one. It now toasts what `execute` returns for
  this request, and skips a cancelled request or an ignored double click
  (`NavigationChoice.errorToast.test.tsx`). The inline alert was already right.
- **ONB7-4 — LOW — a custom position's name was used as typed.**
  `" Social Media Manager "` became a second position beside
  `"Social Media Manager"`, with the slug `_social_media_manager_` and the name
  stored with its spaces. The name is trimmed before it becomes the id, and the name
  and description fields now stop at the 100 and 500 characters the backend accepts,
  rather than the department learning of it at Continue
  (`RoleSetup.customName.test.tsx`).

### Checked and left alone

- The youth firesetter position added to `positionTemplates.ts` and
  `seededPositionGrants.ts` matches the backend's `DEFAULT_POSITIONS` entry; the
  template and grant parity tests cover it.
- `_require_owner_authority` guarding the minting of a session rather than its use
  remains ONB-7's accepted in-progress window.

### Not done

- The rest of the route file and wizard was not re-read; passes 1–6 stand. ONB2-9 and
  ONB2-10 stay flagged as recorded in pass 6.

**Completion gate (pass 7):** see the PR. One existing test file gained a class
(`test_onboarding_it_team_ranks.py`); no existing assertion changed.

## Pass 6 (2026-11-30) — completion and positions unlocked, and the owner signed out by a session restart (5 fixed, 2 flagged)

Lens for this pass: the delta since 2026-10-31 (15 commits), then the rest of the route
file in sections, the service methods it calls, and the wizard pages against the routes
they call. Each fix has a test that went red on the unfixed code first.

### Fixed

- **ONB2-4 — LOW — a long department name could not get past step 1.** The wizard
  sends no slug, and the one derived from the name had no length bound. A name of
  101–255 characters (legal, since the field allows 255) failed at flush as "Failed
  to create organization". A name with no ASCII letter or digit derived an empty
  slug, refused with a message about a field the administrator never sees. The
  derived slug is now capped at 100 and falls back to `department`
  (`test_onboarding_organization_error_handling.py`).
- **ONB2-5 — LOW — an IT contact with no phone was stored as an encrypted empty
  string** (Pitfall #1). It is now NULL (`test_onboarding_it_team_ranks.py`).
- **ONB2-6 — LOW/MED — completion and the positions step checked
  `needs_onboarding()` unlocked.** Pass 5 left the positions step for later.
  - Two completions at once, such as a retried slow POST, both passed the check. The
    second then seeded every admin-hours category and mapping again, with no unique
    index to stop it, and rewrote the settings from its own snapshot.
  - Two position saves at once both deleted and re-inserted, and the second failed
    with a 500 on the slug index.
  - Both now take the onboarding status-row lock before the check
    (`_lock_onboarding_status`, which `_lock_session_for_step` now also uses), so
    the second submission sees the first's commit.
- **ONB2-7 — MED — a setup session that timed out after the System Owner existed
  signed the owner out by the end of setup.** The 401 recovery cleared the sign-in
  hint along with the session and never put it back. `loadUser()` then skipped the
  call, and the send-off links sent the owner to the login page. A restart can only
  succeed for the owner's own cookie, so the hint is now restored when it does
  (`api-client.test.ts`).
- **ONB2-8 — LOW — the send-off summary counted an IT contact after Skip.** The form
  prefills the owner as the primary contact, and Skip saved nothing but left that
  contact in the store, so the summary read "IT contacts: 1". Skip now clears it
  (`ITTeamBackupAccess.skip.test.tsx`).

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **ONB2-9 — LOW.** Five read routes still answer a valid setup session after
  completion: `/system-info`, `/security-check`, `/database-check`,
  `GET /session/key-custody` and `GET /session/data`. The session row outlives
  completion by up to 24 hours. `/security-check` says whether the secrets are still
  defaults, and `/database-check` also writes to the completed status row.
- **ONB2-10 — LOW.** Going Back to File Storage shows an empty form, and "I'll add
  these later" there overwrites credentials already saved with `{}`.

### Not done

- `_seed_default_data` credits the seeded categories to an arbitrary user
  (`select(User).limit(1)`), possibly an IT contact. A test needs the install's only
  organization, which the shared test database does not have, so this was left open.
- `_deferred_rank` logs a contact's email where a row index would do (Pitfall #33's
  second half).
- The custom-position name is not trimmed before it becomes a slug, and has no
  `maxLength` (the backend allows 100). `NavigationChoice` toasts a stale `error`
  value; its inline alert still shows the message.
- `_require_owner_authority` guards minting a session, not using one minted before
  the owner existed. This is ONB-7's accepted in-progress window.

**Completion gate (pass 6):** see the PR. No existing test's assertions changed. The
`_lock_session_for_step` source guard in `test_onboarding_step_resubmit_race.py` now
reads the status-row lock from the new helper it calls.

## Pass 5 (2026-10-31) — a step submitted twice at once stacks its own rows (ONB2-3)

Lens: pitfalls #27 and #36 — the steps that "replace what the previous pass
created" and learn which rows those are from the session. Re-verified first that
the pass-1 LOW items are closed: duplicate role ids are refused at 422
(`_reject_duplicate_ids`), and the post-completion guard covers stations and
apparatus.

### ONB2-3 — MED — Double-submitting `/session/stations` or `/session/apparatus` stacked duplicate rows — ✅ FIXED

Both handlers promise (their docstrings) that re-submitting the step replaces its
own rows. They keep it by reading `previous_ids` out of `session.data` and
deleting those ids before inserting. That read is a check-then-write on the
session row: two submissions at once — a double-tap on "Next", or a client retry
of a POST that timed out after it was processed — both read the same
`previous_ids`, both insert, and the session records only the last writer's ids.
The first writer's rows sit beside the second's and are in nobody's list, so no
later pass can ever remove them: a department finishes setup with every
apparatus (or station and its location) listed twice. `validate_session` commits
before the handler body, so nothing was held across the read.

Reproduced against MariaDB before the fix: two concurrent `save_session_apparatus`
calls left **2** `basic_apparatus` rows, only one of them recorded in the session.

**Fix:** `_lock_session_for_step` takes the onboarding status row, then
re-reads the session row with `refresh(..., with_for_update=True)`, before the
completion check and the id read. The refresh is a locking read so the waiter
sees the ids the winner committed. Taking the lock before `needs_onboarding()`
also serialises the write against `complete_onboarding`, which locks the same
status row. Lock order (status, then session) matches the other steps.

**Test:** `tests/test_onboarding_step_resubmit_race.py` — a DB-backed race on two
independent connections (red before the fix: 2 rows; green after: 1) plus
source-level guards that both handlers lock before reading the ids.

### Still flagged (unchanged)

- **ONB-7** residual (role editor — product decision), **ONB-8 residual**
  (reset re-auth policy). `/session/roles` deletes and re-inserts custom rows
  under the same session, so a simultaneous double-submit could still collide on
  the unique slug (a 500, no stacked rows); it is not locked by this change —
  noted for a later pass.

**Completion gate (pass 5):** `flake8` / `black --check` on the touched files;
onboarding tests (`-k onboarding`) green; `tsc` / `npm run lint` n/a (no frontend
change).

**Prefix:** `ONB2` · **Iteration:** B25 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4), 2026-10-31
(pass 5), 2026-11-30 (pass 6), 2026-12-03 (pass 7),
2026-12-05 (pass 8)

---

## Pass 4 (2026-08-09) — 4 E712 the pass-3 sweep missed (ONB2-2)

Re-verified the completion/replay hardening holds (ONB-3/ONB-9 second-completion
and stale-session write guards; ONB-8 minimal `/status` post-completion).

### ONB2-2 — NIT — 4 `== True/False  # noqa: E712` the pass-3 sweep missed — ✅ FIXED

Pass 3's ONB2-1 swept the two `OnboardingStatus.is_completed` E712 comparisons and
declared the module "E712-free" — but **four** more survived in `api/v1/onboarding.py`
that the sweep didn't reach: `Organization.active == True` (lines 573, 1044, the
first-org/existing-org lookups) and `Role.is_system == True/False` (1889, 1897, the
system-role reconcile on org provisioning). All four are boolean columns
(`Organization.active`, `Role.is_system` — verified in `models/user.py`), so
`.is_(True)`/`.is_(False)` is behavior-neutral (Pitfall #10). Swept all four; the
module is now genuinely E712-free. (Same class as B5's ELEC2-2 — a pass-3
"E712-free" claim that had covered only part of the file.)

### Still flagged (unchanged)

- **ONB-7** (role editor accepts client permissions/priority/system-flag — product
  decision, `KNOWN_LIMITATIONS.md`), **ONB-8 residual** (reset re-auth policy +
  durable reset-audit commit).

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · onboarding DB-free tests unaffected (the sweep changes
only boolean-predicate SQL syntax, never which rows match).

## Pass 3 (2026-08-09) — verified clean; 2 E712 swept

Re-verified the completion/replay hardening: **ONB-3/ONB-9** — `complete_onboarding`
refuses a second completion (`if status.is_completed: raise "Onboarding is already
completed"`, service 1247); the replay guards on second-org / second-owner minting
(436/1027) hold; **ONB-8** — the unauthenticated `/status` still returns the minimal
post-completion body (no org-name leak).

**Latent-500 lens N/A/clean:** there's no dedicated `schemas/onboarding` module — the
flow reuses the user/role/org schemas (whose enum fields carry their own validators),
so there's no onboarding-specific free-string→ENUM path.

### ONB2-1 — NIT — 2 boolean-column E712 swept — ✅ FIXED

`onboarding.py` (138/149) compared `OnboardingStatus.is_completed == True/False` with
a `# noqa: E712`; converted to `.is_(...)`. Now E712-free.

### Still flagged (unchanged)

- **ONB-7** — the onboarding role editor accepts client-supplied
  permissions/priority/system-flag; ONB-3's completion guard bounds the window, but
  clamping/allowlisting them is the product decision (`KNOWN_LIMITATIONS.md`).
- **ONB-8 residual** — reset re-auth policy + durable reset-audit commit.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · onboarding tests **11 passed** (DB-free; the `db_session`
errors are the known no-MySQL fixture failures — the integration tests are DB-heavy).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified pass-1: post-completion `/reset` blocked; second owner/org blocked
(`create_system_owner`/`create_organization` latch on any existing user/org);
ONB-8 `/status` minimal-response-after-completion holds. Session token +
CSRF entropy (`token_urlsafe(32)` + `compare_digest`), secret-at-rest encryption,
and the fail-closed `get_or_create_session` all confirmed. **1 fix.**

### ONB-9 — MED — Two onboarding steps missed the post-completion replay guard — ✅ FIXED

Pass-1 added a `needs_onboarding()` gate to the mutating onboarding steps
(`/modules`, `/notifications`, `/complete`, `/session/roles`, `/session/organization`,
`/system-owner`) because **completion does not delete the `OnboardingSession`** — it
stays valid for up to 30 min, so a still-valid (or stolen) `X-Session-ID` + CSRF
could otherwise be replayed to mutate the provisioned org through the unauthenticated
onboarding channel. `/session/stations` and `/session/apparatus` were **missed** —
both `validate_session` then write **real `Facility`/`Location`/`BasicApparatus`
rows** (org id from the persisted `session.data["department"]`), with no
`needs_onboarding()` check. So a stale session could inject stations/apparatus into a
completed org, bypassing the authenticated `facilities.manage` path. **Fix:** the
same guard the siblings use (`if not await service.needs_onboarding(): 400`) on both
handlers, before the write. 2 DB-free regression tests.

**Flagged (unchanged / new LOW):** ONB-7 (role editor accepts client
permissions/priority/system-flag — product decision, KNOWN_LIMITATIONS). New LOW
items noted (not fixed — robustness, low reachability): `/complete` persists IT-team
users before `complete_onboarding` validates required steps (a caller with a
half-filled session gets member accounts created then a 400 — rollback likely
reverts); `save_session_roles` has no dedup on role slug (duplicate → IntegrityError
→ 500) and `/organization` lacks the `except Exception` its twin has; `/status` is
the one anonymous endpoint with no `check_rate_limit`.

---

**Backend:** `api/v1/onboarding.py` (1,961 L, 20 routes), `services/onboarding.py`
(1,319 L), org-template services
**Frontend:** `modules/onboarding`, `LoginPage`
**Prior audit:** `docs/module-audit/onboarding.md` (iteration 25) — ONB-1 (reset
FK), ONB-2 (multi-org/owner), ONB-3 (post-completion replay), ONB-4 (rate limit),
ONB-5 (DSN echo), ONB-6 (template deepcopy) fixed; ONB-7 (role editor), ONB-8
(reset trust + audit durability + `/status` leak) flagged.

---

## Scope

Tier B: the two flagged findings. The two catastrophic scenarios (post-completion
reset, second owner) are correctly blocked and were re-confirmed. One concrete
piece of ONB-8 (the `/status` info disclosure) was fixed; the rest of ONB-7/ONB-8
are product/robustness decisions.

## Findings

### ONB-8 (`/status` disclosure) — LOW — Unauthenticated `/status` leaked the org name post-completion — ✅ FIXED

`GET /onboarding/status` has no auth and returned `organization_name` plus the
setup progress (`current_step`, `steps_completed`) even when
`is_completed=True` — so any anonymous caller could read the department's name and
setup state off a fully-provisioned instance. The only consumer, `LoginPage`, reads
**just** `needs_onboarding` (to redirect an unconfigured install to `/onboarding`);
it never uses the org name or steps. **Fix:** once `is_completed` is True, `/status`
returns the minimal `needs_onboarding=False` response with `organization_name=None`
and empty progress. The in-progress branch is unchanged — the onboarding wizard
legitimately reads those back to resume before completion. **2 tests added**
(completed hides it; in-progress keeps it).

### ONB-8 (residual) — audit durability still open; reset re-auth and template mass-assignment now fixed

- **✅ Reset re-auth FIXED (2026-08-27 correction — landed 2026-08-21, commit
  `3d445eb2`, undocumented at the time).** `/reset` now requires that once a
  System Owner exists, the caller must be authenticated as that exact owner
  (via `find_system_owner`) or the request 403s. Verified against current
  code 2026-08-27 (security-review feature 30).
- **✅ Audit durability FIXED (landed between security-review passes 5 and 6
  of feature 30, confirmed 2026-10-08).** `reset_initiated` now commits via
  `_audit_reset_durably`, a session of its own, before any delete runs; a
  failed reset can no longer roll back the record of its own attempt. See
  `docs/security-review/ONB4-30-onboarding.md` for the full write-up and
  `tests/test_onboarding_reset_audit_db.py` for the guard test. That same
  fix's own narrow completion-logging gap (ONB4-30-2) is also fixed — see
  the same file.
- **✅ Template mass-assignment fragility FIXED (2026-08-27, security-review
  feature 30).** `template_service.create_template`/`update_template` now
  strip `organization_id`/`created_by` defensively and route updates through
  `apply_updates(..., skip={"organization_id", "id", "created_by"})` instead
  of a blind `setattr` loop.

### ONB-7 — MED/LOW — Onboarding role editor accepts client permissions/priority/system-flag — 🚩 FLAGGED (product decision)

`save_session_roles` accepts client-supplied `permissions`, `priority`, and
`is_custom` (→ `is_system`), keyed on the client slug — so a session holder can mint
a high-priority `is_system` role, rewrite a system role by slug, or emit
near-arbitrary `{module}.*` permissions (a literal top-level `*` is **not**
injectable, and ONB-3's completion guard blocks post-setup abuse, so the window is
the still-in-progress setup only). Clamping priority / rejecting system-role re-mint
/ allowlisting `module_id` would change what the legitimate onboarding role editor
can express — a product decision. Recorded in `KNOWN_LIMITATIONS.md`.

## Verified good ✅ (re-confirmed)

- ONB-1 (reset deletes Location/Facility before users), ONB-2 (single-org +
  single-owner guards), ONB-3 (completion guard on `/modules`, `/notifications`,
  `/complete`, `/session/roles`+`/positions`), ONB-4 (rate limit on
  `/start`+`/system-owner`), ONB-5 (generic DB-check error), ONB-6 (template
  `deepcopy`) all hold.
- No secrets in responses; 256-bit session id + 30-min DB expiry + CSRF; Argon2id
  owner password; `complete_onboarding` one-way latch.

## Documentation

`docs/module-audit/onboarding.md` updated (2026-08-27): ONB-8 `/status`, reset
re-auth, and template mass-assignment all now fixed; ONB-7 and ONB-8's audit
durability sub-point stand.

## Future development

1. **ONB-7** — clamp/allowlist the onboarding role editor's permission/priority/
   system-flag inputs.

## Completion gate

| Check                      | Result                                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (endpoint + test) | ✅ 0 violations                                                                                                                                     |
| `black --check`            | ✅ unchanged                                                                                                                                        |
| `tsc --noEmit`             | ✅ n/a — no frontend change (the login guard already reads only `needs_onboarding`)                                                                 |
| backend tests              | ✅ `test_onboarding_steps` **6 passed**; `test_onboarding_status_disclosure` **2 passed** (new). DB-backed onboarding integration tests need MySQL. |
