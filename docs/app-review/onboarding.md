# Application Review — Onboarding (Tier B)

## Pass 9 (2026-12-11) — a reset racing a Finish, choice cards during a save, and field help (5 fixed, 0 flagged)

**Delta since pass 8: none in the module.** `git log 5fc37e712..origin/main`
touches no onboarding route, service, model, schema or wizard file. The shared
changes around it were read for reach: the scheduler's set-time timetable reads
the organization's timezone the wizard writes (no change to how it is written),
`utils/positions.py` gained training-seat tokens that the wizard's apparatus
step never produces, `encrypted_types.py` gained `EncryptedInteger`, which no
onboarding model uses, and `api.py`'s new public-site preview router is
module-gated and outside onboarding. So the pass worked from pass 8's open list
and its flags, and the same defect classes in neighbouring code. Each fix has a
test seen red on the unfixed code first. No route guard changed, and no
existing test changed.

### All 26 routes and their gates

Re-enumerated from the route file by AST, not by grep:

| Route                                                                                                                                                                                                                                                          | Gate                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /status`                                                                                                                                                                                                                                                  | none by design; rate-limited; discloses nothing after completion (ONB-8)                                                                               |
| `POST /start`                                                                                                                                                                                                                                                  | rate-limited; refused after completion; System Owner only once one exists (`_require_owner_authority`)                                                 |
| `GET /system-info`, `/database-check`, `GET /session/key-custody`, `GET /session/data`                                                                                                                                                                         | `validate_session` (the three probes without CSRF); still answer after completion (ONB2-9, flagged)                                                    |
| `GET /security-check`                                                                                                                                                                                                                                          | `validate_session` without CSRF; same as ONB2-9                                                                                                        |
| `POST /organization`, `/system-owner`, `/modules`, `/notifications`, `/test/email`, `/session/department`, `/session/email`, `/session/file-storage`, `/session/auth`, `/session/it-team`, `/session/key-custody`, `/session/modules`, `/session/organization` | `validate_session` with CSRF, refused after completion                                                                                                 |
| `POST /session/stations`, `/session/apparatus`                                                                                                                                                                                                                 | as above, plus the status and session row locks before the completion check                                                                            |
| `POST /session/roles` (via `/session/positions`), `/complete`                                                                                                                                                                                                  | as above, plus the status row lock before the completion check                                                                                         |
| `POST /reset`                                                                                                                                                                                                                                                  | rate-limited; refused after completion, now also under the status lock (ONB2-13); `validate_session`; System Owner only once one exists; durable audit |

`check_endpoint_permissions.py --strict` is clean.

### Fixed — backend

#### ONB2-13 — LOW — A reset could erase an install completed in another tab — ✅ FIXED

**Where:** `backend/app/api/v1/onboarding.py`, `reset_onboarding`.

**What:** the reset checked `is_completed` once, on arrival, then looked up the
owner and wrote its durable audit record before the first delete. A Finish
committing in that window was not seen, and the reset emptied the installation
that had just been completed: the case the opening check exists to forbid. Only
the System Owner reaches it, with Reset and Finish pressed in two tabs together.

**Fix:** before the first delete, the reset ends its transaction and reads
`is_completed` again with the statement that takes the onboarding status row's
lock (the lock completion takes before its own check). If setup is complete it
rolls back, records `onboarding.reset_failed` ("refused - setup was completed
meanwhile; nothing was deleted") and answers the same 400 as the opening check.
The lock order is now status row, then session rows, as completion's is;
before, the reset deleted the session rows first.

The flag is selected as a column by the locking statement, not reloaded through
the status object from arrival (the session has `expire_on_commit` off, so that
object would come back stale) and not through `get_onboarding_status()`, which
answers a database error with a rollback and `None`. Devin's review of the
first version of this fix found that path: a connection lost on the re-read
read as "not completed", the rollback released the lock, and the deletes ran on
a reconnected session. A database error on the re-read now propagates to the
existing rollback-and-audit handler. The commit ends the REPEATABLE READ
snapshot the owner lookup opened, so the re-read cannot answer from a snapshot
that predates the lock.

**Test:** `tests/test_onboarding_reset_completion_race.py`. A unit test
(arrival reads not completed, the locking re-read completed) asserts a 400, no `DELETE`, and the order read,
commit, lock. A second unit test fails the re-read with `OperationalError` and
asserts no `DELETE` runs; it went red on the first version of the fix. An
integration test runs the real handler on its own connection, commits `is_completed = 1` from a second connection inside the audit
step, and asserts a 400. Neither outcome can commit a reset on the shared test
database: the location release that precedes the first tenant delete is patched
to raise, so the unfixed handler rolls back (it answered 500 there). Both were
red on the unfixed handler (`DID NOT RAISE`; `500 == 400`). The `db.execute` mocks in
`test_onboarding_reset_cookies.py` now return a result whose
`scalar_one_or_none()` is `None` (setup not completed), since the re-read now
comes from the locking statement rather than the `get_onboarding_status` they
patch; their assertions are unchanged.

### Fixed — frontend

#### ONB2-26 — LOW — The sign-in cards stayed clickable while the choice was saving — ✅ FIXED

**Where:** `AuthenticationChoice.tsx`. A card clicked after Continue changed the
draft while the request carried the earlier choice, so the summary could name a
platform the server never received. The cards are now disabled while saving.

#### ONB2-28 — LOW — The same on Email Platform, File Storage and Navigation — ✅ FIXED

**Where:** `EmailPlatformChoice.tsx`, `FileStorageChoice.tsx`,
`NavigationChoice.tsx`. Email and File Storage save "configure later" from their
choice page, and a card clicked during that save left the draft naming a
platform that was not saved (the sign-in step then pre-selects from the email
platform). Navigation's cards could change the layout during Finish. All are
disabled while saving.

**Test for both:** `choiceCards.saving.test.tsx`, four pages red on the unfixed
code (`toBeDisabled`), plus a control that a card still selects when nothing is
saving.

#### ONB2-27 — LOW — File Storage's field help was not tied to its field — ✅ FIXED

**Where:** `FileStorageConfiguration.tsx`. The help (the S3 endpoint allowlist,
the Shared Drive membership) was a bare paragraph, so a screen reader announced
the field without it. Each help paragraph now has an id and its field
`aria-describedby` names it; a field without help carries none.

#### ONB2-29 — LOW — The same on Organization Setup and Email Configuration — ✅ FIXED

**Where:** `OrganizationSetup.tsx` (`InputField` and `SelectField`, which tied
only an error) and `EmailConfiguration.tsx` (the From address and From name
hints). The fields are now described by their hint, and by hint and error when
both show.

**Tests for both:** three new cases in `FileStorageConfiguration.copy.test.tsx`,
`OrganizationSetup.help.test.tsx`, and one in `EmailConfiguration.labels.test.tsx`;
each failed on the unfixed code with an empty accessible description. The
existing Organization Setup validation tests, which assert an error-only
description exactly, are on fields without help and pass unchanged.

#### Cleanup — the IT contact prefill's suppression is gone

Pass 8 left `ITTeamBackupAccess.tsx`'s mount-only prefill behind an
`eslint-disable react-hooks/exhaustive-deps`. The effect now reads the owner and
the contact list from the store when it runs, so its dependencies are complete
without re-running the prefill as the list is edited. No behaviour change:
`ITTeamBackupAccess.prefill.test.tsx` pins the prefill (fills a blank first
contact, leaves a typed one and the rest of the list, fills nothing before the
owner exists) and passed before and after the change. The onboarding module now
carries no lint suppression.

### Flagged (unchanged, in `docs/KNOWN_LIMITATIONS.md`)

Re-read against the code; each still holds as written:

- **ONB2-11 (MED)**: a lapsed session carries over only the organization,
  stations and apparatus, and both expiry messages in `validate_session` still
  say saved progress is retained.
- **ONB2-14 (LOW)**: `POST /organization`, `/modules` and `/notifications` have no
  wizard caller (`apiClient.createOrganization` exists but no page calls it), and
  `/session/roles` is reached only through `/session/positions`.
- **ONB2-15 (LOW)**: the persist, organization, owner and reset failure paths
  still log the exception text.
- **ONB2-25 (LOW)**, **ONB2-9** and **ONB2-10**: unchanged.

### Open (LOW, recorded here only)

None carried. ONB2-13, ONB2-26, ONB2-27 and the IT contact suppression were
pass 8's open list.

### Verified good ✅

- Every write route refuses after completion; the four that read their own
  earlier output or seed rows take the status lock first, and reset now does too.
- No new `== UserStatus.ACTIVE`, f-string-with-arguments log call, unescaped
  `LIKE` or raw `csv.writer` in the onboarding files (the sweeps pass).
- The new log line in the reset's refusal path names the exception type only
  (Pitfall #33, and ONB2-15's class).

### Completion gate

- Backend, from `backend/`: `python -m flake8`, `black --check` and
  `isort --check-only` clean on the changed files; `scripts/mypy_ratchet.py` 0
  errors; `check_endpoint_permissions.py --strict` 0 errors. Every onboarding test, key
  custody, and the log-shape, org-scoping, import-time-clock, LIKE, CSV and
  capacity sweeps: 450 passed serially; the onboarding files again in random
  order, 340 passed. The new integration test is excluded by the unit job's
  marker expression (collected 1 of 2).
- Frontend, from `frontend/`: `npm run typecheck` and `npm run typecheck:tests`
  clean; `eslint src --max-warnings 0` clean; Prettier clean on every changed file;
  `src/modules/onboarding`, 62 files / 562 tests passed; each new test passes
  alone with `-t`; `npm run build` clean. Every changed
  file is a lazy wizard page or its test.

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

**The rule for carried rows** (settled over four rounds of PR #4984 review). The
new session's form never loaded the carried rows, and it may be a second tab
with a stale or empty draft. So the carried ids are recorded as `carried_ids`,
and:

- **Only a record id may change a carried row.** The stations and apparatus
  saves return `record_ids`; the wizard keeps each on its draft row (`recordId`)
  and sends it back as `record_id`. A row naming a carried id may rename,
  renumber or edit that station or unit. A client id that is not one of the
  session's carried ids in the organization is ignored (Pitfall #14c), and the
  row is new.
- **A row without an id may only replay.** If it shares a name or station
  number (stations) or a unit number (apparatus) with a carried row and every
  field it saves is equal, it is that row, left exactly as it is and handed its
  id. If it differs in anything, the draft is out of date: the save is refused
  with a 409 and nothing is changed. A stale "North #2, 40 Oak St" can no
  longer overwrite the saved "North #2, 20 Main St". The message tells the
  owner to remove the row (the saved station or unit is kept) and change it
  under Facilities or Scheduling after setup. It does not suggest a reload: the
  browser's draft may be the stale tab's own, so a reload need not recover.
- **Nothing the draft does not identify is deleted.** An empty or stale draft
  keeps every carried row, on this save and later ones in the session. Rows the
  session wrote itself are still replaced, so Skip still clears them.
- **Numbers are not taken by deletion.** A row whose station or unit number a
  kept carried row holds is refused, and stations also refuse two rows with one
  number or a number held by any station the save does not replace (the
  headquarters, one added under Facilities): a 409 the wizard shows in its error
  banner, keeping the draft, instead of the unique index's 500.

Before ONB2-12, the same resave after a lapse failed on the station number index
or saved the rows twice. What remains: a station saved before a lapse cannot be
removed or edited from a draft that has no record id for it (one written before
this change, or on another device); it is changed under Facilities.

The session renewal itself no longer deletes the draft. On a 401 the client
restarted the session through `clearSession`, which also removed the persisted
draft (every step's, not only this one's); only a later store write put it back,
so a renewal followed by a reload lost setup progress. It now clears only the
session id and CSRF token. Reset and completion still clear the draft. The wipe
protected nothing: the tab's in-memory draft was rewritten on its next change
whatever the renewal did, and the server, not the draft, decides what a new
session carries over. The endpoint
tests in `test_onboarding_session_step_carryover.py` cover each case against
real saved rows, and the page tests check the id is kept and sent back.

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
2026-12-05 (pass 8), 2026-12-11 (pass 9)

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
