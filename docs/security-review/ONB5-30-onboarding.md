# Security Review — Feature 30: Onboarding (passes 7–19)

**Prefix:** `ONB5` · **Rotation pass:** 19 (prior: module-audit iteration 25,
app-review B25 (now 9 passes — pass 6 landed real fixes in this feature's own
files between passes 15 and 16, pass 9 landed the fixes this pass re-verifies,
see below), security-review pass 1 — PR #1913

- follow-up (`docs/security-review/ONB2-30-onboarding.md`), pass 2 — PR #2093
  (`docs/security-review/ONB-30-onboarding.md`), passes 3–5 — PRs #2358, #2521,
  #2898 (`docs/security-review/ONB3-30-onboarding.md`), pass 6 — PR #2996,
  pass 7 — PR #3381, pass 8 — PR #3517 (both `docs/security-review/ONB4-30-onboarding.md`
  and this file), pass 9 — PR #3658 + recovery PR #3686 (ONB6-30-1/2/3, both this
  file), pass 10 — PR #3785, pass 11 — PR #3856, pass 12 — PR #4003, pass 13 —
  PR #4240, pass 14 — PR #4558, pass 15 — PR #4707, pass 16 — PR #4825,
  pass 17 — PR #4908, pass 18 — PR #5064, pass 19 — see below) ·
  **Reviewed:** 2026-10-17 (pass 7), 2026-10-21 (pass 8), 2026-10-24 (pass 9,
  watchdog pickup), 2026-10-25 (pass 9 recovery), 2026-10-27 (pass 10, watchdog
  pickup), 2026-10-30 (pass 11, watchdog pickup), 2026-11-04 (pass 12, watchdog
  pickup), 2026-11-11 (pass 13), 2026-11-22 (pass 14, watchdog pickup), 2026-11-25
  (pass 15, watchdog pickup), 2026-11-30 (pass 16), 2026-12-04 (pass 17),
  2026-12-07 (pass 18, watchdog pickup), 2026-12-17 (pass 19, watchdog pickup,
  background fork)

**Backend (pass 13):** `backend/app/api/v1/onboarding.py` (3,295 L, **26**
unauthenticated bootstrap routes — unchanged count and auth posture from
passes 7–12, re-enumerated by AST this pass, not carried forward),
`backend/app/services/onboarding.py`, `backend/app/models/onboarding.py`,
`backend/app/utils/onboarding_security.py`,
`backend/app/api/v1/email_test_helper.py`. Touched this pass, in scope only
because the diff passes through onboarding's own route/service code: the new
`app.services.s3_storage` import and its `endpoint_allowed`/
`ENDPOINT_NOT_ALLOWED` symbols (read in full), `app.models.member_position_term`'s
`close_terms_for_positions` (read in full),
`app.services.location_service`'s `release_location_references` and
`save_system_named_location` (read in full), `app.services.grant_federal_programs`'s
`seed_federal_program_opportunities` (read in full),
`backend/app/schemas/organization.py` (diffed in full against pass 12's
baseline; the only onboarding-relevant symbol, `FileStorageStatusResponse`,
gained a field — `allowed_s3_endpoints` — that is read only by the
authenticated settings endpoint, never by onboarding's own persist function;
every other change in that file's diff is Finance/Minutes/Membership-tier
schema work from unrelated features that merely shares the file).
**Frontend (pass 13):** `frontend/src/modules/onboarding/` — new this pass:
`components/ExpiredSessionBanner.tsx` (read in full); diffed and read at each
changed line: `components/OnboardingGate.tsx`, `config/moduleRegistry.ts`,
`config/seededPositionGrants.ts`, `pages/FileStorageConfiguration.tsx`.
**Migrations:** none owned by this feature in this pass's window (last
onboarding-owned migration remains
`20261009_1045_7e1a3c94d2b6_add_encryption_key_custody.py`, pass 7); the
`public_info`-defaults backfill (`20261103_2316_289504a34d3c`, noted as
pending at pass 12) is confirmed merged and unchanged.

**Backend (pass 14):** same declared file list as pass 13, re-diffed in full
against pass 13's merge (`deb9601f3`, PR #4240) rather than carried forward.
`onboarding.py`, `services/onboarding.py`, `models/onboarding.py`,
`utils/onboarding_security.py`, `email_test_helper.py`, and the other
declared-but-usually-untouched files (`email_providers.py`,
`microsoft_oauth.py`, `template_service.py`, `org_template_service.py`,
`key_custody_service.py`, `system_notices.py` + its endpoint/schema,
`upload_scanning.py`, `google_drive_storage.py`) are all byte-identical. The
one real backend change is `org_template_registry.py` (+7/−1), read in full
with its `TableSpec`/`null_columns` mechanism. **Frontend (pass 14):**
`frontend/src/modules/onboarding/pages/positionTemplates.ts` (+4/−4, read in
full) is the only frontend change under the feature's declared tree.

**Backend (pass 16):** `onboarding.py` (+37/−12 since pass 15's merge, in two
hunks — a shared `_slug_from_name` helper plus a status-row lock ahead of
`/complete` and `/session/roles`), `services/onboarding.py` (one line —
`user.phone = phone or None`). **Frontend (pass 16):** new file
`pages/ITTeamBackupAccess.skip.test.tsx` (test only, +19, no app code),
`pages/ITTeamBackupAccess.tsx` (+4), `services/api-client.ts` (+6),
`services/api-client.test.ts` (new tests, +49), `config/seededPositionGrants.ts`
(+15, one new entry), `pages/positionTemplates.ts` (+11, one new template). All
landed by **app-review B25 pass 6** (`67fc3af5c0`, merged to `main` between
this feature's pass 15 and pass 16 pickup, not by this rotation) — reviewed in
full below because they sit inside this feature's declared scope.

**Backend (pass 18):** same declared file list as pass 17, re-diffed in full
against pass 17's merge (`6e83bf816`, PR #4908) rather than carried forward.
Real deltas: `onboarding.py` (+1/−1, a single comparison swapped to a
repo-wide shared helper), `schemas/organization.py` (+7, a new module flag
unrelated to onboarding's own logic), `services/onboarding.py` (+1, that
flag added to the settings-only module list). **Frontend (pass 18):**
`routes.tsx` (+1/−1, lazy-loads `OnboardingGate`), `services/api-client.ts`
(+16/−6, a public `/health` response handled more precisely) and
`pages/OnboardingCheck.tsx` (+54/−33, the pre-session startup-health splash
screen reflecting that richer response) plus three new test files, all
read in full below.

**Backend (pass 19):** same declared file list as pass 18, re-diffed in full
against pass 18's merge (`a1a29abcd`, PR #5064) rather than carried forward.
Real deltas, both landed by **app-review B25 pass 9** (2026-12-11, merged to
`main` between this feature's pass 18 and this pickup, not by this
rotation): `onboarding.py` (+399/−17 across `save_session_stations`,
`save_session_apparatus`, `get_or_create_session`, `reset_onboarding`, and
four new module-level helpers — `_carry_row_step_ids`, `_plan_row_step`,
`_refuse_taken_station_numbers`, `_saved_record_ids` — plus the
`_RowConflict`/`_ResetRefusedAfterCompletion` exception types and the
`_RowPlan` NamedTuple) and `services/onboarding.py` (+39/−42: two new shared
column-mapping functions, `onboarding_station_columns` and
`onboarding_apparatus_columns`, extracted so the create path and the new
replay-comparison path agree on what a row is stored as; and the removal of
an unused `create_admin_user` backward-compat alias, confirmed by `grep -rn
create_admin_user app/ tests/` returning nothing). **Frontend (pass 19):**
`StationSetup.tsx`, `ApparatusSetup.tsx` (both carrying a resave's record id
back to the draft via a new `withRecordIds` util, and a `lastAction` ref so
the error banner's Retry repeats Skip rather than always re-running
Continue), plus `README.md` and `SECURITY_BEST_PRACTICES.md` (doc-only
corrections — the logo allowlist text now matches what
`utils/validation.ts` and the server's `image_validator.py` already both
enforced; `image/webp` was never actually accepted, confirmed by
`validation.test.ts`'s own existing webp-rejection case). **Migrations:**
none.

---

## Pass 19 (2026-12-17) — watchdog pickup (background fork), 0 fixed, 0 new findings; two independently-landed fixes (app-review B25 pass 9) re-verified sound

**Step 0.** PR #5390 (Feature 29, Reports & analytics) had merged
(`baaf7da3109106a`); a fresh `gh api repos/thegspiro/the-logbook/pulls -f
state=open -f per_page=100` returned zero `claude/security-review-*` heads
(7 open PRs total). Row 30 (Onboarding) was the next `⬜` row.

**Route inventory (26/26, unchanged from pass 18).** Re-enumerated by AST
walk over `onboarding.py`'s decorators (not carried forward from the
app-review table, though it agrees): 26 unauthenticated-by-default
bootstrap routes. No route added or removed; the full per-route gate table
in `docs/app-review/onboarding.md` pass 9 was independently spot-checked
against the route file and found accurate, so it is not reproduced again
here.

### Re-verification of the two fixes landed since pass 18

**ONB2-13 (reset-vs-Finish race) — re-confirmed FIXED, mechanism checked
independently.** `reset_onboarding` now ends its transaction
(`await db.commit()`) and re-reads `OnboardingStatus.is_completed` with
`.with_for_update()` immediately before the first delete, raising
`_ResetRefusedAfterCompletion` (→ 400, durable audit
`onboarding.reset_failed`) if a Finish committed in the window between the
handler's opening check and this one. Checked against checklist dimension 6
(abuse resistance / fail-closed vs fail-open) specifically: the re-read is a
locking `SELECT ... FOR UPDATE` against the status table's own row, ordered
before the session-row deletes (lock order now matches completion's own:
status row, then session rows — previously reset deleted session rows
first, which is what let the race exist at all). The flag is read off the
locking statement's own result column, not through the stale
`expire_on_commit=False` object from arrival and not through
`get_onboarding_status()` (which answers a DB error with `None`, which
would have reopened Devin's originally-caught failure mode of a dropped
connection reading as "not completed"). Confirmed by reading
`tests/test_onboarding_reset_completion_race.py` end to end: a unit test
pins the 400/no-`DELETE`/commit-then-lock ordering, a second unit test fails
the re-read with `OperationalError` and asserts no `DELETE` runs, and an
integration test runs the real handler against a second connection
committing `is_completed = 1` mid-handler and asserts a 400 — none of the
three can be satisfied by the pre-fix code (confirmed FIXED, not merely
present).

**ONB2-12 (lapsed-session resave duplicating rows) — re-confirmed FIXED,
tenant isolation checked independently (checklist dimension 3).**
`_carry_row_step_ids` matches a candidate earlier session's `organization_id`
(read out of that session's own JSON `data` column) against the current
session's before adopting its `stations`/`apparatus` ids — never a bare id
lookup across organizations. `_plan_row_step`'s `carried` dict is itself
built from `select(model.id, ...).where(model.organization_id ==
organization_id, model.id.in_(carried_ids))` — an id from another
organization's session cannot appear in it, so a `record_id` naming such a
row fails the `str(record_id) in carried` check and the row is treated as
new (Pitfall #14c: an unresolved client-supplied FK id is ignored rather
than trusted, not silently accepted). `_refuse_taken_station_numbers`'
uniqueness query is likewise `Facility.organization_id == organization_id`.
No cross-tenant read, write, or 409-message disclosure is possible through
either path. The station-number and unit-number conflict messages
(`_RowConflict`) are composed from the caller's own organization's saved
row names — not run through `safe_error_detail()` on purpose, per the
in-code comment, since that would log them at ERROR for data the caller
already owns and already sent — which is correct, not a new finding.

### Verified good ✅ (independently-landed, re-confirmed against current code)

- **Injection/abuse sweeps, scoped to the two changed files:** no raw SQL, no
  `.ilike()`/`.like()`, no `csv.writer` in either file (`grep -n` returned
  nothing for all three in `onboarding.py` and `services/onboarding.py`).
- **Log call shape (Pitfall #33):** the new code's own exception handler
  (`_ResetRefusedAfterCompletion`'s `except Exception as audit_error`) logs
  `type(audit_error).__name__` through a two-argument Loguru call, not raw
  text — an improvement over the adjacent pre-existing generic handler a few
  lines below it (`logger.error(f"Could not record the failed onboarding
reset: {audit_error}")`), which is unchanged, pre-existing, and already
  the subject of ONB2-15 (flagged, owner decision) rather than a new defect
  introduced by this pass's diff.
- **No new `== UserStatus.ACTIVE` literal** introduced by the diff; the one
  pre-existing instance (`onboarding.py:1888`,
  `(user.status or UserStatus.ACTIVE).value`) is a default-value expression
  for a brand-new user, not a roster-membership gate, and is untouched by
  this delta.
- **Schema & migration integrity:** no new model, column, or migration; the
  refactored column-mapping helpers (`onboarding_station_columns`/
  `onboarding_apparatus_columns`) write the same `Facility`/`BasicApparatus`
  columns the pre-pass-19 code wrote, confirmed by diffing the field lists
  the two helpers produce against the pre-refactor inline dict literals —
  identical.
- **Frontend record-id plumbing:** `withRecordIds` returns every row with
  `recordId: undefined` (not a stale or mismatched id) whenever the server's
  `record_ids` count disagrees with the rows sent — the one case that would
  make a later resave edit the wrong station or unit is the one case the
  util explicitly refuses to pair. `record_id`/`station_number`/etc. use
  `|| undefined`, not `??`, matching Pitfall #1's create-path rule.

### Re-verification of prior findings (all hold, no regressions)

ONB2-14 (four onboarding routes with no caller), ONB2-15 (failure paths log
raw exception text — see above, not widened by this pass), ONB2-25 (Retry
after a failed owner creation cannot succeed), ONB2-9 (five read routes
still answer after completion), ONB2-10 (Going Back to File Storage shows an
empty form), and ONB-7 (role editor accepts client-supplied
permissions/priority/system-flag, product decision) are all re-confirmed
open/flagged exactly as `docs/app-review/onboarding.md` pass 9 left them —
none of this pass's diff touches `/status`, the role editor, or the File
Storage back-navigation path these describe.

### Findings

None. This pass found no new defect; its contribution is independent
re-verification of two already-fixed races against the full checklist
(dimensions 3 and 6 specifically), not a fix of its own.

### Schema & migration notes

n/a — no model, column, or migration change in this pass's window.

### Guard tests added

None by this pass — `test_onboarding_reset_completion_race.py` and
`test_onboarding_session_step_carryover.py` (both added by app-review B25
pass 9) already cover the invariants this pass verified, read end to end
above rather than re-derived.

### Completion gate

| Check                                                                          | Result                                         |
| ------------------------------------------------------------------------------ | ---------------------------------------------- |
| `cd backend && flake8 app/ tests/ alembic/`                                    | clean                                          |
| `cd backend && black --check app/ tests/ alembic/`                             | clean (4043 files unchanged)                   |
| `cd backend && isort --check-only app/ tests/ alembic/`                        | clean                                          |
| `cd backend && python3 scripts/validate_migrations.py --strict`                | PASSED — single head, 916 migrations           |
| `pytest tests/ -k onboarding -m "not integration and not slow and not docker"` | 268 passed, 1 skipped (unrelated optional dep) |
| `pytest tests/ -k onboarding -m integration`                                   | 102 passed, 1 skipped (unrelated optional dep) |
| `cd frontend && npm run typecheck`                                             | clean                                          |
| `cd frontend && npm run lint`                                                  | clean                                          |

**Step 0.** `gh api repos/thegspiro/the-logbook/pulls?state=open&per_page=100`
returned zero PRs with a `claude/security-review-` head branch, re-checked
immediately before this pass started (and again just before opening this
pass's own PR, to guard against a race with the dedicated loop session,
`session_011T1ZyyLrD5HagusgK9uDw2`, which `ListAgents` again reported
unreachable). PR #4908 (this feature's own pass 17) merged clean as
`6e83bf816`. The rotation table on a freshly fast-forwarded `origin/main`
(`507f7730d`) showed rows 00–29 ✅ and row 30 (Onboarding) as the first `⬜`
row — confirmed directly against the table, not taken from `PROGRESS.md`'s
narrative "Open PR" section, which still named Feature 29's own pass-20 PR
(stale for the reason the skill documents: that note is committed to a
feature branch, not to `main`, until the PR merges).

**Scope check.** `git diff --stat 6e83bf816..HEAD`, restricted to this
feature's full declared file list (backend + frontend, as passes 7–17
defined it), found a real diff in six files — three backend, three
frontend-plus-three-new-test-files. `git log 6e83bf816..HEAD -- <that file
list>` attributes every line to six independent commits, none from this
rotation: `288a7476a` ("fix(security): compare secrets as bytes so
non-ASCII input is refused, not a 500"), `a6692e5b4` ("Show schema recovery
guidance for health checks returning 503"), `37786287d` ("Guide failed
upgrades toward backup-first recovery"), `2b6a3cda3` ("Keep the onboarding
gate out of the first-load bundle"), `8ce9921fa` ("Report degraded service
health during onboarding"), `96395c8df` ("Add a link shortener with click
tracking (Short Links module)"). Reviewed end to end below rather than
taken on the commit message, per this rotation's own standing rule that a
file in scope is read regardless of which rotation touched it.

- **`onboarding.py:969` — the CSRF double-submit comparison in
  `validate_session` now goes through the repo-wide `text_equals` helper
  instead of a bare `secrets.compare_digest`.** Read
  `app/utils/constant_time.py` in full: `text_equals` encodes both operands
  to UTF-8 bytes (`surrogatepass`, so a lone surrogate a `str` can carry
  does not raise) before calling `hmac.compare_digest` on the bytes — the
  same constant-time comparison as before, now defined to return `False` on
  a non-ASCII operand instead of raising `TypeError` and turning a would-be
  403 into a 500. This is an existing, already-adopted-everywhere helper
  (confirmed 20+ call sites across `core/security.py`, `core/audit.py`,
  `core/file_encryption.py`, `mfa_service.py`, `passkey_service.py`,
  `election_service.py`, every webhook-signature check, and `auth.py`'s
  OAuth state check) landing at the one remaining bare
  `secrets.compare_digest` site in this feature's own file, not a new or
  bespoke mechanism. No timing-safety regression (still `hmac.compare_digest`
  under the hood) and no new failure mode this feature didn't already
  guard against better. **Verified good, no finding.**
- **`schemas/organization.py` / `services/onboarding.py` — a new `links`
  (Link Shortener) module flag, added to `ModuleSettings`/
  `ModuleSettingsUpdate` and to `ONBOARDING_SETTINGS_ONLY_MODULES`.**
  Checked the onboarding-specific property this list exists to enforce:
  `ONBOARDING_SETTINGS_ONLY_MODULES` is read by
  `ONBOARDING_POSITION_EDITOR_MODULE_IDS`'s exclusion set and by the wizard's
  Modules step (confirmed both read sites unchanged, `services/onboarding.py:141-143`
  and the modules-step handler) to keep a settings-only module **off** the
  wizard's ask-list and the position editor's checkbox set — the same shape
  `hr_payroll`/`incidents`/`history`/`medical_screening`/`testing` already
  use. `links` was added to that same list in the same commit that added
  the flag, so the new module is correctly never offered during setup and
  defaults to `False` for every organization (new or existing) until an
  administrator turns it on under Settings, matching the field's own
  comment. No onboarding route, service method, or template reads or writes
  this flag. **Verified good, no finding** — unrelated feature work that
  merely shares a file this feature declares in scope.
- **`routes.tsx` — `OnboardingGate` is now lazy-loaded like every other
  module page, rather than imported eagerly into the entry chunk.** Pure
  bundle-size change (the file's own comment explains the pattern,
  unchanged); `lazyWithRetry` is the same retry-on-chunk-failure wrapper
  every other module route already uses. No change to what the gate does
  or when it runs. **Verified good, no finding.**
- **`api-client.ts`'s `checkHealth()` and `OnboardingCheck.tsx` — the
  pre-session startup splash screen now distinguishes a `503` "unhealthy"
  backend-authored response from a `503` an intermediate proxy could emit,
  and renders a `degraded` state distinctly from `waiting`/`unhealthy`.**
  This is the one substantive diff this pass read in full rather than
  summarized. Traced the new branch in `checkHealth()`: a non-2xx response
  is now accepted only when `status === 503` **and** the parsed body is a
  well-formed `HealthStatus` object (`ready` is literally `boolean`,
  `status` is one of the three known enum values) **and** that body's own
  `status` is `'unhealthy'` — any proxy-emitted 503 with a body that fails
  this shape check still falls through to the pre-existing `failedCheck`
  path, so this does not loosen what counts as a successful response, only
  what counts as a _recognized_ unhealthy one. `OnboardingCheck.tsx`'s
  `checkServices()` was re-read end to end against this: every branch that
  used to `return false` on a redacted (`!health.checks`) response now
  returns one of `'waiting'`/`'unhealthy'`/`'degraded'`/`'ready'` consistent
  with `health.ready`/`health.status`, and the UI's Skip option
  (`showSkipOption && requiredConnected >= 1`) is now additionally gated on
  `checkResult === 'waiting'` — strictly narrower than before, since
  `'unhealthy'` can no longer show the button that used to appear whenever
  `requiredConnected === requiredServices.length` regardless of overall
  status. This whole page runs **before** any onboarding session exists —
  it only ever calls the public `GET /health` endpoint (not declared in
  this feature's own backend scope; it belongs to core infra, unchanged by
  this diff) and never sends or reads a credential — so there is no
  authentication, tenant-isolation, or session-handling surface here to
  weaken; the change is readiness-signal fidelity, not access control.
  **Verified good, no finding.**
- **`OnboardingCheck.tsx`'s schema-error guidance text — replaced
  `docker compose down -v` instructions (justified by "onboarding hasn't
  completed, no data will be lost") with backup-first recovery guidance.**
  Worth flagging as a positive correctness fix even though it is not this
  rotation's own catch: the old copy's premise — that a schema-inconsistent
  database is necessarily a fresh, dataless install — does not hold for an
  in-place upgrade whose migration failed partway with existing data
  already in the tables, which is exactly when this screen can appear.
  Telling an operator to run `docker compose down -v` (which deletes
  volumes) on that database would be a real, if accidental, path to data
  loss; the new copy says to preserve the database/uploads, verify a
  backup, and treat volume deletion as a last resort for a verified
  disposable install. Purely client-side copy — no new network call, no
  new data read or written. **Verified good, no finding** (and a correction
  of a prior pass's own un-flagged assumption, not a new vulnerability).
- **Three new test files** (`OnboardingCheck.test.tsx`,
  `onboardingWording.test.tsx`, `api-client.transport.test.ts`) — test-only,
  no application code; cover the branches above.

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly via a standalone AST script — **26 routes**,
identical method/path/function set to passes 7–17 (expected: the file's
only change this pass is the `text_equals` import/swap inside an existing
handler body, not a decorator). `check_route_permissions.py --strict`: 351
routes repo-wide (unchanged from pass 20's count in the Reports & analytics
write-up — no other feature added a route in this narrow window either), 0
errors/warnings.

**Still OPEN (by design), unchanged — re-confirmed by direct read, not
cited:** the "`/session/roles` rate-cap note" (no numeric request-rate
limiter on `/session/roles` beyond its 200-item/50-key size caps, accepted
because the route is reachable only via a rate-limited `/start`-minted
session); `ITTeamMemberRequest.email` (`onboarding.py:512`) still `str`,
not `EmailStr` (intentionally loose, matching `create_it_team_users`'s
skip-if-invalid behavior); `/test/email`'s self-hosted-SMTP path still
makes no private-address distinction (`ONB-30-3`, a uniform-error-message
mitigation only, by design so on-premises relays keep working).

**Still OPEN, cross-rotation (app-review's owner-decision items, re-verified
unchanged by direct read — neither touched by this pass's own diff):**
**ONB2-9** (`docs/KNOWN_LIMITATIONS.md` → "Onboarding — Decisions From App
Review B25 Pass 6") — five read routes (`/system-info`, `/security-check`,
`/database-check`, `GET /session/key-custody`, `GET /session/data`) still
answer a valid setup session for up to 24h after completion, and
`/security-check` discloses whether `SECRET_KEY`/`ENCRYPTION_KEY`/the
database password are still at their default values; re-confirmed present
by reading all five handlers directly — none gained a `needs_onboarding()`
check this pass or any pass since 2026-11-30. This is a real, if narrow,
post-completion information-disclosure window (a captured or guessed stale
session id can learn the installation's secret-rotation state), explicitly
left as an owner decision ("refuse these after completion as the writes
do, or end the setup session on completion") rather than unilaterally
fixed, because ending the session outright could affect a legitimate
post-completion consumer this pass did not re-derive from scratch (the
app-review write-up frames it as a product choice between two valid
designs, not an obviously-safe one-line fix) — flagging again rather than
guessing, per this rotation's own rule. **ONB2-10** (going Back to File
Storage after credentials are saved reopens an empty form, and "I'll add
these later" there overwrites the stored config with `{}`) — re-confirmed
present by reading `FileStorageConfiguration.tsx`'s Back/Continue handlers
directly; unchanged since 2026-11-30, still an owner decision in the same
`KNOWN_LIMITATIONS.md` section.

**0 new findings.**

### Completion gate (pass 18)

| Check                                                                                                                                                                                                                            | Result                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                                                                                                      | ✅ 0 violations                                |
| `python3 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                                                                                             | ✅ clean, 3,755 files unchanged                |
| `python3 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                                                                                          | ✅ clean                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                | ✅ 870 revisions, single head `3aa46a733fcb`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                            | ✅ 351 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding or drive_restore or relink"` | ✅ 644 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                               | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                              | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                                                          | ✅ 527 passed (47 files)                       |

No code fix needed this pass — every real change in this pass's window was
landed, and verified correct, by five independent non-rotation commits
(plus one test-only commit). No `KNOWN_LIMITATIONS.md` change needed: ONB2-9
and ONB2-10 are already recorded there accurately and remain open by owner
decision, unchanged. Rotation row 30 → ✅ (pending this PR's merge). Next:
Feature 31 (Scheduled tasks) — check fresh via `gh api` rather than trusting
this note, since a later watchdog pass may advance further first.

---

## Pass 16 (2026-11-30) — 0 fixed by this rotation, 0 new findings; six independently-landed fixes (app-review B25 pass 6) reviewed in full and verified good; one documentation correction (mislabeled `ONB-7` carried since pass 11)

**Step 0.** No open PR with a `claude/security-review-` head (this session's
own branch assignment, `claude/friendly-babbage-ngodrj`, already carries the
confirmed-merged state of PR #4822 and the advance to row 30, per this
session's own prior turn). PR #4707 (pass 15) merged clean
(`2aa03ecdc`), confirming row 30 (Onboarding) as the next `⬜` row.

**Scope check.** `git diff --stat 2aa03ecdc..HEAD`, restricted to this
feature's full declared file list (backend + frontend, as passes 7–15 defined
it), found a real diff in six files — listed above — rather than the
near-zero deltas of passes 14–15. `git log 2aa03ecdc..HEAD -- <that file
list>` attributes every line to exactly one commit, `67fc3af5c0`
("docs(app-review): B25 onboarding pass 6 — 5 fixes, 2 flagged"), landed by
the **application-review** rotation, not this one. Reviewed end to end below
rather than taken on the commit message, per this rotation's own rule that a
file in scope is read regardless of which rotation touched it.

- **`_slug_from_name` (`onboarding.py:1403-1413`) — extracted from the two
  duplicated inline slugifiers in `create_organization` and
  `save_session_organization`, now capped to the `slug` column's 100
  characters and falling back to `"department"` for a name with no ASCII
  letter or digit.** Before: `slug = re.sub(r"[^a-z0-9-]", "", name.lower()...)`
  with no length bound, so a `name` up to its own 255-character cap could
  derive a slug past the column's 100 and fail the whole step-1 submission at
  flush with a generic 500 (`create_organization`'s `except Exception`
  branch, confirmed present at `:1513-1518` — this is itself a correctness fix
  of a self-inflicted DoS-on-legitimate-input, not a new exposure: the longer
  slug was never attacker-chosen beyond what the org name already was, and
  `except Exception` already kept the failure from leaking a traceback).
  Confirmed both call sites (`:1445` and `:2512`) now share the one helper,
  so a future change to the slugification rule cannot drift between the two
  routes the way the two inline copies could have. No injection surface: the
  regex is an allow-list (`[a-z0-9-]` only) applied after lower-casing, so the
  output is still safe for a URL path segment and a unique-slug column
  either way. **Verified good, no finding.**
- **`_lock_onboarding_status` applied to `/complete` (`:1725`) and
  `/session/roles` (`:2824`), closing the same class of race `ONBOARD-7` and
  `ONB3-30-3` already closed elsewhere in this file.** Before this commit,
  `complete_onboarding` and `save_session_roles` each read
  `needs_onboarding()` and then wrote, with the only lock taken by the final
  `UPDATE` — exactly the read-then-write shape Pitfall #27 and this feature's
  own `ONB3-30-3`/`ONB4-30-1` findings (System-Owner and Organization
  singletons) already fixed for their own tables. Two concurrent retries of a
  slow `/complete` POST (a real client behavior: a double-tap, or a browser
  retrying a request it believes timed out) both pass the stale
  `needs_onboarding()` read before either commits; the second then re-seeds
  default rows and overwrites `Organization.settings` from its own session
  snapshot, silently discarding whatever the first request's snapshot held.
  `_lock_onboarding_status` (`:2200-2210`, unchanged helper, now called from
  three sites instead of one) takes `SELECT ... FOR UPDATE` on the singleton
  `OnboardingStatus` row **before** the completion/need check runs in each of
  the three callers (`_lock_session_for_step`, `/complete`, `/session/roles`),
  so the second concurrent caller blocks until the first's transaction
  commits and then reads post-commit state — the same ordering this file's
  own docstring on `_lock_session_for_step` already explains for the
  positions/stations/apparatus steps. Traced the full call order in both
  modified handlers: the lock acquisition precedes every subsequent read in
  both (`complete_onboarding:1719-1729`, `save_session_roles:2820-2836`).
  This closes a genuine, reproducible double-submission data-integrity bug;
  it is a strict hardening of dimension 6 (idempotency of a client-retriable
  write, Pitfall #36's shape) with no new attack surface — the lock is taken
  on a row every other step in this file already locks the same way, and
  acquiring it earlier cannot make a legitimate single caller behave
  differently. **Verified good, no finding.**
- **`services/onboarding.py:1416` — `user.phone = phone or None` in place of
  `user.phone = phone`, for the IT-team-contact's optional phone field.**
  Before: an IT contact submitted with no phone stored an **encrypted empty
  string** rather than `NULL` (the column is one of this feature's
  `EncryptedType` fields). Cosmetic/data-hygiene, not a security exposure —
  an encrypted `""` discloses nothing an encrypted `NULL` wouldn't already
  leak (ciphertext length on a fixed-size cipher is not a meaningful oracle
  here, and this column is never compared or searched), but it is the
  correct instance of Pitfall #1's `|| undefined` rule applied on the backend
  side to an optional contact field. **Verified good, no finding.**
- **`ITTeamBackupAccess.tsx:248-254` — Skip now clears the owner-prefilled
  primary-IT-contact row from the onboarding store.** Before: the step
  prefills the signed-in owner as a convenience default; clicking "Skip for
  now" saved `{ it_team: [], backup_access: {} }` to the backend (correct)
  but left the prefilled row sitting in client-side Zustand state, so the
  final send-off summary (a different step, reading the same store) reported
  "IT contacts: 1" for a department that saved zero. Purely a client-side
  display miscount — the backend-persisted `it_team` was always `[]`,
  confirmed unaffected by this change (the fix touches only
  `setItTeam(...)`, never the save call) — not a data-exposure or
  tenant-isolation issue; no server round-trip is involved. **Verified good,
  no finding.**
- **`api-client.ts:337-349` — the 401-triggered session-restart retry now
  preserves the `has_session` localStorage hint when the restart succeeds,
  verified against the server-side authority check that makes this safe.**
  Traced end to end per the frontend's own code comment's claim rather than
  taking it on faith: once a System Owner exists, `POST /onboarding/start`
  calls `_require_owner_authority` (`onboarding.py:785-816`), which 403s any
  caller whose `current_user` (from the auth cookie, via
  `get_optional_current_user`) is not the owner — confirmed by direct read,
  unchanged since this pass's scope-check. So a successful `startSession()`
  after the owner exists is proof the browser still carries the owner's
  valid auth cookie, and restoring the **hint** (not a credential — per
  CLAUDE.md, `has_session` only tells `loadUser()` whether to attempt an
  API call on refresh; it grants nothing by itself) under that proof cannot
  let an unauthenticated browser appear signed in. Before the fix, every
  automatic session-restart (triggered by the IT-team step's own 401 — a
  stale `onboarding_session_id` surviving a server-side session wipe) wiped
  the hint unconditionally, which signed the real owner out of the app
  proper at the very end of a successful setup. The failure path was also
  checked: when the restart itself fails (`startResp.data` absent — e.g. the
  403 from `_require_owner_authority` once an owner exists and the caller
  isn't them), the hint is left cleared by the preceding `clearSession()`
  call, confirmed at `:339` — so an unauthenticated caller who cannot pass
  `_require_owner_authority` never gets the hint restored. Covered by two new
  tests (`api-client.test.ts`) exercising both branches. **Verified good, no
  finding.**
- **`seededPositionGrants.ts` + `positionTemplates.ts` — a new
  `youth_firesetter_interventionist` wizard template, offering the position
  the Events/Community-Engagement feature's own migration
  (`20261129_1500_7e4b1c9d2a63_youth_firesetter_cases.py`, not owned by this
  rotation) already seeds into every existing organization.** This is a new
  _option_ in the onboarding wizard's position picker, not a new write path:
  checked that a fresh organization offered this template and ticking it
  reaches the same `save_session_roles` merge logic every other registry
  slug already goes through (confirmed `DEFAULT_ROLES is DEFAULT_POSITIONS`,
  `permissions.py:3170`, so `DEFAULT_ROLES.get('youth_firesetter_interventionist')`
  resolves to the registry entry carrying `youth_firesetter.manage`). That
  means the UI checkbox editor — which can only express `{module}.view` /
  `{module}.manage` for the modules in
  `ONBOARDING_POSITION_EDITOR_MODULE_IDS` (`services/onboarding.py:141-143`,
  built from `ONBOARDING_CORE_MODULES` + `ONBOARDING_OFFERED_MODULES` +
  `positions` + `settings`), confirmed that set excludes `youth_firesetter`
  — cannot strip the
  `manage` grant: `save_session_roles`'s case-2 branch (`onboarding.py:2954-2966`, new-role
  creation) takes `registry_defaults` from `DEFAULT_ROLES` whenever
  `role_data.is_custom` is false and merges it with
  `_merge_default_permissions`, the same mechanism `ONB-7`'s original fix
  (role/position editor allowlisting, resolved 2026-10-11) already put in
  place for `it_manager`'s wildcard and every other registry grant the
  checkboxes cannot represent. No Pitfall #23 gap: the already-existing
  organizations' seeded grant is the separate migration's job (confirmed
  that migration exists, is registered, and is outside this feature's
  scope); onboarding's own job is only to not let a _new_ organization's
  wizard submission strip a grant the registry says the position should
  carry, and it doesn't. **Verified good, no finding.**

**Documentation correction — a mislabeled `ONB-7`, carried since pass 11
(2026-10-30), is corrected here rather than carried forward again.** The
original `ONB-7` (this file's own pass-9 "Verified good" section above,
`:1380-1407`) is the role/position-editor privilege-escalation finding —
client-controlled `permissions`/`priority`/`is_system` on a new role — marked
**✅ Resolved** in `KNOWN_LIMITATIONS.md` (owner decision 2026-10-11: clamp and
allowlist) and re-confirmed fixed by this file's own pass 9 text. Starting at
pass 11 (`:709-711` above) and repeated at every pass since (12 through 15),
this file's "Still OPEN" summaries re-used the same `ONB-7` label for a
_different_, minor, by-design observation — "no documented numeric rate cap
specifically on `/session/roles` beyond the [200-item] count cap" — which is
not the privilege-escalation finding at all and was never actually open as a
vulnerability: pass 11's own paragraph (`:700-711`) explains why in the same
breath, namely that every `/session/*` route is reachable only through a
session minted by the heavily-rate-limited `/start`, and per-field size caps
(not a request-rate limiter) bound the cost of each step — a shape re-verified
unchanged by this pass (see Route inventory below) and never flagged as a
defect on its own terms by any pass. Re-using a closed finding's id for an
unrelated, already-explained-as-acceptable observation risks a future reader
skipping past the real `ONB-7` resolution on the assumption it reopened. No
code changed by this correction; it is a label fix only, made because
CLAUDE.md's error-handling rule applies to a documentation drift once found,
not only to code. Going forward this observation is referred to as the
**"`/session/roles` rate-cap note"** rather than `ONB-7`.

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
and auth-dependency shape to passes 7–15 (the two new call sites inside
`complete_onboarding` and `save_session_roles` are additional statements
inside existing handler bodies, not new routes or a changed decorator).
`check_route_permissions.py --strict`: 347 routes repo-wide, 0
errors/warnings (grew from 344 at pass 15 — other features' new routes).

**Still OPEN (by design), unchanged:** the "`/session/roles` rate-cap note"
(above, formerly mislabeled `ONB-7`) — no numeric request-rate limiter on
`/session/roles` beyond the 200-item/50-key size caps, accepted because the
route is reachable only via a rate-limited `/start`-minted session.
`ITTeamMemberRequest.email` (`onboarding.py:511`) is still `str`, not
`EmailStr` (intentionally loose, matching `create_it_team_users`'s
skip-if-invalid behavior). `/test/email`'s self-hosted-SMTP path still makes
no private-address distinction (`ONB-30-3`, resolved 2026-10-11 to a
uniform-error-message mitigation only — on-premises relays must keep
working; re-confirmed unchanged by direct read of `email_test_helper.py`,
byte-identical since pass 3). `POST /organization`'s exception handling is
now confirmed to carry the same `except Exception` fallback its twin
`/session/organization` has (`:1513-1518`) — the gap this file's passes 4–9
tracked as open is resolved as of the current code; dropped from the open
list rather than re-flagged, since no prior pass's text claimed credit for
fixing it and a reader should not be left thinking it is still missing.

**0 new findings.**

### Completion gate (pass 16)

| Check                                                                                                                                                                                                                            | Result                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (CI-pinned)                                                                                                                                                                          | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (CI-pinned)                                                                                                                                                                   | ✅ clean, 3,614 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (CI-pinned)                                                                                                                                                              | ✅ clean                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                | ✅ 852 revisions, single head `d2f6a8c4e1b7`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                            | ✅ 347 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding or drive_restore or relink"` | ✅ 759 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                               | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                              | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                                                          | ✅ 512 passed (44 files)                       |

No code fix needed this pass — every real change in this pass's window was
landed, and already verified correct, by app-review B25 pass 6; this pass's
own contribution is the full independent re-verification above plus the
`ONB-7` label correction. No `KNOWN_LIMITATIONS.md` change needed (nothing
here reopens or changes the status of any resolved item there). Rotation row
30 → ✅ (pending this PR's merge). Next: Feature 31 (Scheduled tasks) — unless
a later watchdog pass already advanced further; check fresh via `gh api`
rather than trusting this note.

---

## Pass 17 (2026-12-04) — watchdog pickup, 0 fixed, 0 new findings; four independently-landed fixes (app-review B25 pass 7) reviewed in full and verified good

**Step 0/1.** `gh api repos/thegspiro/the-logbook/pulls?state=open` returned
zero PRs with a `claude/security-review-` head branch. PR #4825 (this
feature's own pass 16) merged clean as `dc184c765`. The rotation has since
completed a full further lap (Features 00–29 re-reviewed at higher pass
numbers, "close lap, start new lap at Feature 00" per `d495049b0`) and
`docs/security-review/PROGRESS.md`'s rotation table shows row 30 (Onboarding)
as the next `⬜` row in that new lap — confirmed directly against the table
(`grep -n "^| 30" docs/security-review/PROGRESS.md`), not taken on the
orchestrating message alone.

**Scope check.** `git diff --stat dc184c765..HEAD`, restricted to this
feature's full declared file list (backend + frontend), found a real diff in
exactly five files:

```
backend/app/services/onboarding.py                                    |  49 ++++--
frontend/.../pages/NavigationChoice.errorToast.test.tsx (new)          | 116 +++++
frontend/.../pages/NavigationChoice.tsx                                |  22 ++--
frontend/.../pages/RoleSetup.customName.test.tsx (new)                 | 133 +++++
frontend/.../pages/RoleSetup.tsx                                       |  15 ++-
```

`backend/app/api/v1/onboarding.py` (the 26-route endpoint file),
`backend/app/models/onboarding.py`, `backend/app/utils/onboarding_security.py`
and `backend/app/api/v1/email_test_helper.py` are **byte-identical** to pass
16's state — confirmed directly (`git diff dc184c765..HEAD -- <each file>`
returns nothing). `git log dc184c765..HEAD -- <the five changed files>`
attributes every line to one commit, `6a761e56d` ("fix(app-review): B25
onboarding pass 7 — 4 fixed, 0 flagged"), landed by the **application-review**
rotation, plus two identical-diff commits (`1ef1c94a2`, `5cf086ab0` — a
duplicate CI-timeout fix to `RoleSetup.customName.test.tsx` only, test-only,
no application code). None of these three commits came from this rotation.
Reviewed end to end below rather than taken on the commit message, per this
rotation's own standing rule that a file in scope is read regardless of which
rotation touched it.

- **`services/onboarding.py:1798-1843` (`_seed_default_data`) — the seeded
  admin-hours categories are now credited to the System Owner the wizard
  recorded, not to whichever user the database happened to return first
  (ONB7-1).** Before: `user_result = await self.db.execute(select(User).limit(1))`
  — no `organization_id` filter, no ordering — so on an install with more
  than one row in `users` at the moment `/complete` runs (an IT-team contact
  created moments earlier in the same completion is exactly this feature's
  own shape), the seed's `created_by` could land on an arbitrary account in
  an arbitrary organization. This is Pitfall #14's shape (a by-id-adjacent
  read with no tenant scope) applied to attribution metadata rather than to
  data the caller can read back through an authenticated endpoint — not an
  IDOR, since nothing is disclosed across tenants, but a real
  misattribution bug. Traced the fix's scoping in full: `org` is "the
  earliest organization" (`select(Organization).order_by(created_at.asc()).limit(1)`,
  **unchanged by this commit**, and correct under this repo's one-
  department-per-installation policy, where "the earliest org" and "the
  org" are the same row in practice); `user` is first looked up
  `.where(User.organization_id == org.id, User.username == owner_username)`
  — org-scoped — and only falls back to
  `.where(User.organization_id == org.id).order_by(created_at.asc()).limit(1)`
  (still org-scoped) when the owner lookup misses. Confirmed the call site
  (`complete_onboarding:1716`) passes `owner_username=status.admin_username`,
  and that `admin_username` is written by `create_system_owner`
  (`services/onboarding.py:1572`) at the step that mints the real owner
  account — well before `/complete` can run — so the value is never stale
  or attacker-influenceable (it is server-derived from the account the
  wizard itself created, not client input). **Verified good, no finding.**
- **`services/onboarding.py:1248-1289` (`_deferred_rank`) and its two call
  sites in `create_it_team_users` — a dropped IT-contact rank's warning log
  now names the contact's 1-based position in the submitted list instead of
  their email address (ONB7-2, Pitfall #33's "log an id, not user-supplied
  text" half).** Before:
  `logger.warning("... IT contact {email} ...", email=email)` put a
  (self-reported, unverified) email address into the log for every rank the
  organization's own ladder no longer recognizes — not attacker-controlled
  severity (it is the _same_ contact's own email, not injected by a third
  party), but still free text in a log line where this repo's own Pitfall
  #33 says an id answers the question. Confirmed both call sites
  (`:1366-1369` existing-user branch, `:1428-1430` new-user branch) now pass
  `contact` (the loop's own `enumerate(it_team_members, start=1)` index,
  added at `:1327`) instead of `email`, and that the log call's formatting
  is still one pass — no f-string combined with positional/keyword
  arguments, so a rank value containing `{` cannot raise. **Verified good,
  no finding.**
- **`NavigationChoice.tsx` — the last onboarding step's save/complete
  failure path now toasts what `execute()` returns for _that_ call, not the
  hook's render-captured `error` state (ONB7-3).** Before: `if (error) {
toast.error(error) }` read `useApiRequest()`'s `error` state variable,
  which `setError()` only updates on the _next_ render — so the render that
  is still inside the failed `onClick` handler sees the state from before
  this call (`null` on a first-ever failure, the _previous_ failure's
  message on a second one). Read `useApiRequest.ts` in full
  (`frontend/src/modules/onboarding/hooks/useApiRequest.ts`) to confirm the
  fix's premise independently rather than take the commit message's claim on
  faith: `execute()`'s `catch` block returns `{ data: null, error:
errorMessage }` directly from the same synchronous call that also invokes
  `setError(errorMessage)` (`:93-132`), so destructuring `{ data, error:
saveError }` from `execute()`'s own return value (now done at both call
  sites, `:52` and `:89`) is the authoritative per-call result rather than a
  value that only becomes correct one render later. The new `toastFailure`
  helper (`:32-38`) also filters the two sentinel strings `execute()` can
  return for a non-failure (`'Request cancelled'` from an aborted request,
  `'Request already in progress'` from the double-click guard at
  `useApiRequest.ts:62`) — confirmed those are the exact literal strings the
  hook returns, so the filter cannot accidentally swallow a real backend
  error message that happens to contain either phrase as a substring (it is
  an equality check, not `includes()`). No security property changes here —
  this is a user-facing error-display correctness fix with no new network
  call, no new data read or written. **Verified good, no finding.**
- **`RoleSetup.tsx:641-673` (`createCustomPosition`) — a custom position's
  name is trimmed before it becomes both the stored `name` and the derived
  `id`, and the name/description inputs gained `maxLength={100}` /
  `maxLength={500}` (ONB7-4).** Before: `customPositionName.toLowerCase().replace(/\s+/g, '_')`
  derived the id from the untrimmed value, so `" Safety Officer "` produced
  id `_safety_officer_` — a distinct id from the trimmed `"Safety Officer"`
  a different submission would produce, and the stored `name` kept its
  leading/trailing spaces. Checked the backend side independently rather
  than trust the commit message's "100 and 500" figures: `RoleSetupItem`
  (`backend/app/api/v1/onboarding.py:607-608`) already declares `name: str =
Field(..., min_length=1, max_length=100)` and `description: str | None =
Field(None, max_length=500)` — unchanged by this commit — so the new
  frontend `maxLength` attributes match an existing server-side cap rather
  than introducing one; a client that bypasses the HTML attribute (any
  non-browser caller of this unauthenticated API, which is the normal
  threat model for this whole feature) was already rejected by Pydantic
  before and after this change. The only behavior change here is
  client-side UX (trim-before-derive, matching length limits shown instead
  of discovered at submit) — no new or removed server-side validation, so
  nothing in this fix weakens the backend's own enforcement. **Verified
  good, no finding.**
- **`RoleSetup.customName.test.tsx` — `1ef1c94a2` / `5cf086ab0` (identical
  diff landed twice via two separately-merged branches), test-only, no
  application code.** Replaces per-keystroke typing of a long padded name
  with a single paste event in two test cases that were timing out on a
  loaded CI runner (Pitfall #38's territory, but for a _new_ test rather
  than a flaky existing one — the test had not yet been seen to pass on CI
  at all). Confirmed the assertions are unchanged — only how the value
  reaches the input changed — so this is not a weakened test under Pitfall
  #37. No security relevance; noted only because the file sits inside this
  feature's declared scope.

**Re-enumerated the route surface by AST from source** (not carried
forward): walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
to passes 7–16 (expected: the file is byte-identical to pass 16's state).
`check_route_permissions.py --strict`: 348 routes repo-wide (grew from 347 at
pass 16 — other features' new routes this lap), 0 errors/warnings.

**Risk areas (a)–(e) from this iteration's brief, re-confirmed rather than
re-derived** since `onboarding.py` and `onboarding_security.py` are both
unchanged since pass 16's exhaustive pass over them:

- **(a) Rate limiting ahead of expensive work** — unchanged. `/start` and
  `/system-owner` still rate-limit before any bcrypt/DB-write work runs
  (ONB-4, re-confirmed by byte-identical diff); every `/session/*` route is
  reachable only through a session minted by that same rate-limited `/start`.
- **(b) Re-triggering onboarding against an already-onboarded install** —
  unchanged. The completion guard (ONB-3) still blocks `/organization`,
  `/modules`, `/notifications`, `/complete`, `/session/organization`,
  `/session/roles`, `/session/positions` once `needs_onboarding()` is false,
  and `_lock_onboarding_status`'s `SELECT ... FOR UPDATE` (extended to
  `/complete` and `/session/roles` at pass 16, re-confirmed unchanged here)
  still closes the concurrent-double-submission race for those same routes.
- **(c) Token/secret predictability or disclosure** — unchanged. The
  onboarding session id is still the 256-bit value from prior passes; no
  session id, password or encryption key appears in a log call anywhere in
  the diff this pass reviewed (the one log-content change, ONB7-2 above,
  _removes_ a logged email rather than adding a secret).
- **(d) Bypassing the owner/invite flow to mint a second System Owner** —
  unchanged. `_require_owner_authority` (`onboarding.py:785-818`,
  byte-identical) still 403s `/start` and `/reset` once a System Owner
  exists and the caller is not that owner, identified by the wildcard
  position `find_system_owner` looks for
  (`utils/onboarding_security.py:9-21`, byte-identical) — re-read both
  functions in full this pass rather than citing pass 16's reading of them.
- **(e) `utils/onboarding_security.py` wiring** — unchanged, and re-checked
  directly: the module exports exactly one symbol, `find_system_owner`, with
  exactly one call site (`onboarding.py:807`, inside
  `_require_owner_authority`), which itself has exactly two call sites
  (`:1276` inside `create_system_owner`'s `/start`-side guard path and
  `:3183` inside `reset_onboarding`). No third destructive or
  session-minting route exists that should carry this guard and doesn't —
  confirmed by the same 26-route AST enumeration above; every route other
  than `/start`, `/system-owner` and `/reset` is a `/session/*` step gated
  instead by the completion guard in (b), which is the correct, already-
  documented split (owner-authority bounds _new-session minting and
  destruction_; the completion guard bounds _use of an existing session
  after setup finishes_).

**Still OPEN (by design), unchanged from pass 16:** the "`/session/roles`
rate-cap note", `ITTeamMemberRequest.email` as `str`, and `/test/email`'s
self-hosted-SMTP uniform-error mitigation (ONB-30-3) — all re-confirmed via
the byte-identical-file checks above rather than re-argued from scratch.

**0 new findings.**

### Completion gate (pass 17)

| Check                                                                                                                                                                                                                            | Result                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/`                                                                                                                                                                                      | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/`                                                                                                                                                                               | ✅ clean, 3,678 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/`                                                                                                                                                                          | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                             | ✅ 857 revisions, single head `f4a8c2e6b9d1`   |
| `python3.13 scripts/check_route_permissions.py --strict`                                                                                                                                                                         | ✅ 348 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding or drive_restore or relink"` | ✅ 762 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                               | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                              | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                                                          | ✅ 517 passed (46 files)                       |

No code fix needed this pass — every real change in this pass's window was
landed, and already verified correct, by app-review B25 pass 7. No
`KNOWN_LIMITATIONS.md` change needed (the one owner-decision item this
feature carries there, ONB-7's clamp/allowlist, is unchanged and still
accurately marked Resolved). Rotation row 30 → ✅ (pending this PR's merge).
Next: Feature 31 (Scheduled tasks) — check fresh via `gh api` rather than
trusting this note, since a later watchdog pass may advance further first.

---

## Pass 15 (2026-11-25) — watchdog pickup, 0 fixed, 0 new findings; one cross-feature recovery-script addition verified good

**Step 0.** The dedicated loop session for this rotation
(`session_011T1ZyyLrD5HagusgK9uDw2`) is unreachable (confirmed via
`ListAgents` → "No reachable agents"). `list_pull_requests` (state=open)
returned zero results repo-wide — no PR at all, let alone one with a
`claude/security-review-` head. The rotation table on a freshly-pulled
`origin/main` already showed rows 00–29 ✅ and row 30 (Onboarding) as the
first `⬜` row; the "Open PR" narrative at the top of `PROGRESS.md` still
described PR #4706 (Feature 29, Reports & analytics, pass 17) as open, but
its merge commit (`fd57d95fb`) is the current tip of `main` — a stale note
left behind because the iteration that writes it commits the update to its
own feature branch, not to `main`. Cleared in this pass's own commit per the
rotation's documented "no PR for a tracker-only edit" rule.

**Scope check.** Pass 14 landed as PR #4558, merge commit `2248da3bf`.
`git diff --stat 2248da3bf..HEAD`, restricted to this feature's full declared
file list (backend + frontend, as passes 7–14 defined it), found a real diff
in exactly one file: `backend/app/services/google_drive_storage.py` (+41/−1).
Every other declared file (`onboarding.py`, `services/onboarding.py`,
`models/onboarding.py`, `utils/onboarding_security.py`,
`email_test_helper.py`, `email_providers.py`, `microsoft_oauth.py`,
`template_service.py`, `org_template_service.py`, `org_template_registry.py`,
`key_custody_service.py`, `system_notices.py` and its endpoint/schema,
`upload_scanning.py`, `schemas/organization.py`, and the full frontend
`modules/onboarding/` tree) is byte-identical since pass 14.

- **`google_drive_storage.py:89-95,407-437` — a new `file_name_for` helper and
  `GoogleDriveBackend.list_files()`, added to support a new offline recovery
  path, not reachable from onboarding's own bootstrap routes.** `grep -rn
"list_files\|drive_restore_relink\|file_name_for" backend/app/api/v1/onboarding.py
backend/app/services/onboarding.py` — zero hits; neither function is called
  from this feature's own code. They exist only because `google_drive_storage.py`
  sits in Onboarding's declared scope (the wizard's file-storage step can
  configure this backend), the same reason `upload_scanning.py` and
  `key_custody_service.py` are declared but usually untouched. The actual
  caller is a new sibling file, `backend/app/services/drive_restore_relink.py`
  (242 L, read in full) plus the CLI entry point
  `backend/scripts/relink_restored_drive_files.py` (93 L, read in full): an
  operator-run, `docker exec`-only script (no HTTP route, no decorator, not
  reachable from the web surface this rotation otherwise reviews) that
  repoints a department's stored Drive references onto files a person put
  back from a copy after the original fell out of Drive's 30-day trash.
  Traced for the properties that would matter if it _were_ reachable: every
  candidate file is verified by reading it back and decrypting with this
  installation's file key before any row is repointed
  (`drive_restore_relink._verified`, refuses a file with no file-encryption
  header outright — the Logbook never writes a Drive file unencrypted, so an
  unencrypted same-named upload cannot be accepted as a match); a candidate
  path is additionally checked against `file_storage.resolve(...,
organization_id, ...)` before being eligible for relinking, so a reference
  cannot be repointed outside its own organization's storage area
  (`report.outside_storage`, XC-3's shape, satisfied here even though no
  by-id query is involved); ambiguous (more than one same-named file) or
  unverifiable matches are reported and left untouched rather than guessed at
  (the module's own stated design); a dry run is the default and the apply
  path is idempotent (`report.rows_updated` skips rows already pointing at a
  live file, so a second run changes nothing — Pitfall #36). **Verified good,
  no finding** — a correctness/recoverability tool with no security
  dimension specific to Onboarding, and no new reachable surface.

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
and auth-dependency shape to passes 7–14. `check_route_permissions.py
--strict`: 344 routes repo-wide, 0 errors/warnings (grew from 338 at pass
14 — other features' new routes, not this one's).

**Still OPEN (by design), unchanged, re-confirmed via the byte-identical
diff:** **ONB-7** (no numeric rate cap specifically on `/session/roles`
beyond the 200-item size cap). `ITTeamMemberRequest.email`
(`onboarding.py:507`) is still `str`, not `EmailStr` (intentionally loose,
matching `create_it_team_users`'s skip-if-invalid behavior).

**0 new findings.**

### Completion gate (pass 15)

| Check                                                                                                                                                                                                                            | Result                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (CI-pinned)                                                                                                                                                                          | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (CI-pinned)                                                                                                                                                                   | ✅ clean, 3,541 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (CI-pinned)                                                                                                                                                              | ✅ clean                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                | ✅ 844 revisions, single head `e9cf8ab7e4e4`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                            | ✅ 344 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding or drive_restore or relink"` | ✅ 750 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                               | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                              | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                                                          | ✅ 509 passed (44 files)                       |

No `KNOWN_LIMITATIONS.md` change needed. Rotation row 30 → ✅ (pending this
PR's merge). Next: Feature 31 (Scheduled tasks) — unless a later watchdog
pass already advanced further; check `list_pull_requests` fresh rather than
trusting this note.

---

## Pass 14 (2026-11-22) — watchdog pickup, 0 fixed, 0 new findings; one independent export-scrub fix verified good

**Step 0.** `list_pull_requests` (state=open) returned no PR whose head
branch starts with `claude/security-review-`. PR #4553 (Feature 29, Reports &
analytics, pass 16) had already merged (`89bdc2bff`), confirming row 30
(Onboarding) as the next `⬜` row.

**Scope check.** Pass 13 landed as PR #4240, merge commit `deb9601f3`.
`git diff --stat deb9601f3..HEAD`, restricted to this feature's full declared
file list (backend + frontend, as passes 7–13 defined it), found a real diff
in exactly two files: `backend/app/services/org_template_registry.py` (+7/−1)
and `frontend/src/modules/onboarding/pages/positionTemplates.ts` (+4/−4).
Every other declared file is byte-identical since pass 13.

- **`org_template_registry.py:328-334` — a new Training template field is
  scrubbed on org-template export, closing a leak before it could open.**
  `EventTemplate.training_details` (`models/event.py:663-671`) is a new JSON
  column (owner decision 2026-11-20, landed by the Events feature, not this
  rotation) holding an `instructor_id`/instructor name and a course id when a
  Training event template is saved. The org-template export path
  (`org_template_service.py`'s `_serialize_row`) walks every column of every
  `INCLUDE`d table and writes it into a shareable template unless the column
  is named in that table's `null_columns` — the same mechanism already used
  for `settings` (device ids), `report_email_recipients` (email PII),
  `apparatus_id`/`equipment_id`/`item_id` (physical-asset ids) elsewhere in
  this same registry. Before this commit, `EventTemplate`'s `TableSpec` had
  no `null_columns` entry, so exporting an org's templates (to share with
  another department, per this feature's stated purpose) would have carried
  the instructor's name and id and an org-local course id into the exported
  file. The commit adds `null_columns=("training_details",)`, verified by
  reading `_serialize_row` (`org_template_service.py:271-284`) directly: any
  column in `null_columns_for(spec)` is forced to `out[name] = None` before
  the generic `_scrub_json` pass runs, so the whole blob is nulled rather than
  key-matched — correctly broader than `_scrub_json`'s key-based scrub, which
  the accompanying code comment notes would not have caught
  `instructor_id`/`name`. Traced end to end: `_select_rows` always fetches the
  column (no column-level SQL projection), `_serialize_row` is the only
  serialization path into the export file, and the null is applied
  unconditionally, not behind any feature flag. **Verified good, no
  finding** — this closes a real PII/cross-tenant exposure in the export
  path, landed by the Events feature as part of shipping the new column
  rather than by this rotation.
- **`positionTemplates.ts` — cosmetic rename only.** `public_outreach`'s and
  `community_outreach_team`'s `name`/`description` strings changed; their
  `permissions` (`generateRolePermissions(modules, 'specialist', ['events',
'documents'])` and `generateRolePermissions(modules, 'member')`
  respectively) are unchanged, confirmed by diff. No security dimension.

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
to pass 13 (`onboarding.py` is byte-identical, so the auth-dependency shape
per route is unchanged by construction, not merely assumed).
`check_route_permissions.py --strict`: 338 routes repo-wide, 0
errors/warnings (grew from 305 at pass 13 — other features' new routes, not
this one's).

**Still OPEN (by design), unchanged — re-confirmed via the byte-identical
diff rather than re-read line by line:** **ONB-7** (no numeric rate cap
specifically on `/session/roles` beyond the 200-item size cap).
`ITTeamMemberRequest.email` (`onboarding.py:511`) is still `str`, not
`EmailStr` (intentionally loose, matching `create_it_team_users`'s
skip-if-invalid behavior).

**0 new findings.**

### Completion gate (pass 14)

| Check                                                                                                                                                                                                 | Result                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (CI pins 7.4.1; sandbox has 7.5.0)                                                                                                                        | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                                                               | ✅ clean, 3,415 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                                                            | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ 818 revisions, single head `dd939b45d6c0`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                 | ✅ 338 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding"` | ✅ 725 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                    | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                   | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                               | ✅ 509 passed (44 files)                       |

No `KNOWN_LIMITATIONS.md` change needed. Rotation row 30 → ✅ (pending this
PR's merge). Next: Feature 31 (Scheduled tasks) — unless a later watchdog
pass already advanced further; check `list_pull_requests` fresh rather than
trusting this note.

---

## Pass 13 (2026-11-11) — dedicated rotation session, 0 fixed, 0 new findings; five independent cross-feature touches verified good

**Step 0.** `list_pull_requests` (state=open) returned no PR whose head
branch starts with `claude/security-review-`. PR #4238 (Feature 29, Reports &
analytics, pass 15) had already merged (`413ab36e6`). Row 30 (Onboarding) was
the first `⬜` in the rotation table on a freshly-pulled `main`.

**Scope check.** Pass 12 landed as PR #4003, merge commit `4c52bfee2`.
`git diff --stat 4c52bfee2..HEAD`, restricted to this feature's full declared
file list (backend + frontend, as pass 7–12 defined it), found a real diff in
exactly two backend files (`onboarding.py`: 32 lines; `services/onboarding.py`:
129 lines) plus a 114-line diff in the shared `schemas/organization.py`, and a
7-file frontend diff under `modules/onboarding/`. Every other declared file
(`models/onboarding.py`, `utils/onboarding_security.py`,
`email_test_helper.py`, `email_providers.py`, `microsoft_oauth.py`,
`template_service.py`, `org_template_service.py`, `org_template_registry.py`,
`key_custody_service.py`, `system_notices.py` and its endpoint/schema,
`upload_scanning.py`, `google_drive_storage.py`) is byte-identical since pass 12.

All of the real deltas trace to five already-merged, independent engineering
commits (none from this security-review rotation), each re-verified against
its security properties:

- **S3 endpoint allowlisted at onboarding save time
  (`onboarding.py:2051-2063`, `save_file_storage_config`).** A new check
  rejects a submitted `s3EndpointUrl` that is not exactly one of the
  operator's `S3_ALLOWED_ENDPOINTS` entries (`s3_storage.endpoint_allowed`),
  mirroring `organization_service.py`'s `_refuse_unlisted_s3_endpoint` for
  the authenticated Settings screen — same function, same error message
  (`s3_storage.ENDPOINT_NOT_ALLOWED`), same owner decision (2026-11-01).
  Read `s3_storage.py` in full: the allowlist check alone (not the full
  `check_endpoint` SSRF/private-address guard) is deliberate at save time —
  by design the stricter check runs again, every time, wherever a client is
  actually built (`file_storage_service`'s short-lived config cache), which
  is what the module's own docstring states and is unchanged by this diff.
  Onboarding's check is therefore consistent with the one place this control
  already existed, not a new or weaker mechanism. The route still refuses
  once onboarding is complete (`needs_onboarding()`, ONB-3's guard,
  unaffected). **Verified good, no finding.**
- **A bulk role delete now closes open position terms first
  (`onboarding.py:2844,2861-2869`, `save_session_roles`).** Landed by the
  "Members: keep a dated history of positions held" feature. A bulk
  `DELETE` bypasses the ORM's before-flush hook that normally closes a
  deleted position's open `MemberPositionTerm` rows, which would otherwise
  leave a dangling-but-FK'd term; `close_terms_for_positions` is now called,
  scoped to the same `Role.organization_id == organization_id,
Role.is_system.is_(False)` predicate as the delete it precedes. Read
  `close_terms_for_positions` in full (`models/member_position_term.py:235-248`):
  a plain `UPDATE ... SET ended_at = now()` filtered to the given position
  ids and `ended_at IS NULL` — no new by-id query, no new write path, and
  the ids come from a `select(Role.id)` already filtered to this
  organization. **Verified good, no finding** — a correctness/data-integrity
  fix with no security dimension specific to this feature.
- **Reset now releases the wider set of location references before
  deleting `Location`, not just `Facility`/`users`
  (`onboarding.py:3204-3209`, `reset_onboarding`).** Other features since
  pass 12 added `ON DELETE RESTRICT` foreign keys from events, training
  history, meetings, requests and apparatus to `locations`; without this,
  `/reset` would FK-fail on any install where one of those rows existed,
  reproducing the exact un-resettable-instance shape ONB-1 fixed in 2026 for
  `Location.created_by`. `release_location_references` (read in full,
  `location_service.py:196-220`) clears nullable FK columns and deletes rows
  on NOT NULL ones, is called with no organization filter, which is correct
  here and not a tenant-isolation gap: reset is a whole-database wipe
  (single-department model), and the call sits immediately before an
  equally unfiltered `delete(Location)` that has had no org filter since
  this route was first written. **Verified good, no finding** — closes a
  latent robustness gap the same way ONB-1 did, before it could be hit.
- **`public_info` moved into the wizard's asked-about module set
  (`services/onboarding.py:85-88,106,152-200`, `ONBOARDING_OFFERED_MODULES`
  and `modules_from_setup_answers`).** Completes the W01-24 owner decision
  pass 12 described as already landed for the _write_ side
  (the backfill migration and the shared-helper dedup); this commit is the
  _ask_ side — the Modules step now actually offers Public Information, so
  an explicit "no" during setup is a real no rather than the
  "never asked → silently stored off" bug the backfill migration exists to
  undo for pre-existing installs. Re-read `modules_from_setup_answers`'s new
  three-way logic (named → on; asked-about-and-not-named → off;
  never-asked → the schema default) against its own docstring: internally
  consistent, and the one shared helper every writer
  (`configure_modules`, the completion-time persist, and
  `OrganizationService`'s legacy-record builder) still goes through.
  **Verified good, not a security finding** — correctness completion of an
  already-reviewed decision.
- **New-org creation now seeds the department's own Federal Programs grant
  opportunities (`services/onboarding.py:766-768`,
  `seed_federal_program_opportunities`).** Read in full
  (`grant_federal_programs.py:79-104`): writes `GrantOpportunity` rows
  stamped with the caller's `organization_id` (the newly-created org, not
  client input), is idempotent (checks what the org already holds before
  inserting — "a second call adds none", satisfying Pitfall #36 even though
  the single-org-creation guard (ONB-2) already makes a second call
  unreachable in practice), and introduces no new query shape or by-id
  lookup. **Verified good, no finding.** Same pass, the HQ facility's
  station `Location` and `_update_station`'s facility/location replacement
  now route through `save_system_named_location`/`LocationService.remove_location`
  instead of a bare insert/delete (LOC-41, de-duplicate-by-name and
  deactivate-instead-of-RESTRICT-violating-delete) — both read in full,
  both take `organization_id` from the already-established org context, no
  client-supplied id reaches either. **Verified good, no finding.**

**Frontend.** The 7-file diff is almost entirely the same W01-24 module-ask
work (`moduleRegistry.ts`'s new `public_info` entry, `seededPositionGrants.ts`'s
`mobile` → `public_info` rename, `FileStorageConfiguration.tsx`'s help-text
update for the new endpoint allowlist) plus one new component,
`ExpiredSessionBanner.tsx` (76 L, read in full): a presentational banner that
reads `apiClient.hasSession()` (itself backed by tab-scoped `sessionStorage`,
unchanged) and the onboarding Zustand store's already-local `departmentName`
— no network call, no new storage write, no secret or session-identifying
value rendered. `OnboardingGate.tsx`'s only change is mounting this banner
alongside its existing children. **Verified good, no finding.**

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
and auth-dependency shape (`validate_session`/`needs_onboarding`/
`_require_owner_authority`/rate-limit dependency, checked per route) to
passes 7–12. No route gained, lost, or changed its auth posture.
`check_route_permissions.py --strict`: 305 routes repo-wide, 0
errors/warnings (grew from 298 at pass 12 — other features' new routes, not
this one's).

**Re-verified directly against current code (no diff in these mechanisms
this pass), not re-cited from pass 12:**

- `GET /session/key-custody` (no `needs_onboarding()` guard) and
  `GET /session/data` (same) — re-read in full. Both remain read-only and
  return only non-sensitive derived data (an HMAC key fingerprint and a
  confirmation boolean/timestamp; department info the caller itself
  submitted, plus `platform`/`configured`/count fields for the sensitive
  sections — never a password, API key, or OAuth secret), the same
  established, explicitly-reviewed shape as pass 7's table. Unchanged.
- Session tokens, CSRF comparison (`secrets.compare_digest`), and the
  30-minute sliding / 24-hour hard expiry — unchanged, re-read.
- `_require_owner_authority` and the completed/half-provisioned guards on
  `/start` and `/reset` — unchanged, re-read.
- The `/session/*` routes' per-field size caps (roles/positions 200,
  stations 50, apparatus 100) rather than a per-route rate limiter remain
  the documented, accepted design.

**Still OPEN (by design), unchanged:** **ONB-7** (no numeric rate cap
specifically on `/session/roles` beyond the 200-item size cap — the
session-minting rate limit on `/start` remains the accepted mitigation,
re-stood at passes 2–12). `ITTeamMemberRequest.email` (`onboarding.py:511`)
is still `str`, not `EmailStr` (intentionally loose, to match
`create_it_team_users`'s skip-if-invalid behavior).

**0 new findings.**

**Minor documentation correction, not a finding:** pass 12's own scope note
listed `backend/app/utils/upload_scanning.py`; the module actually lives at
`backend/app/services/upload_scanning.py`. Corrected in this pass's header
above.

### Completion gate (pass 13)

| Check                                                                                                                                                                                                 | Result                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                                                                        | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                                                               | ✅ clean, 3,115 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                                                            | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ 757 revisions, single head `09f0171ccf5e`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                 | ✅ 305 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding"` | ✅ 724 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                    | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                   | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                               | ✅ 509 passed (44 files)                       |

No `KNOWN_LIMITATIONS.md` change needed — nothing this pass contradicts an
existing entry. Rotation row 30 → ✅ (pending this PR's merge). Next: Feature
31 (Scheduled tasks) — unless a later watchdog pass already advanced further;
check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 12 (2026-11-04) — watchdog pickup, 0 fixed, 0 new findings; three independent correctness fixes re-verified against their security properties

**Step 0.** The dedicated loop session for this rotation
(`session_011T1ZyyLrD5HagusgK9uDw2`) has been unreachable across many
consecutive cycles (confirmed via `ListAgents`, "No reachable agents").
A GitHub search for `is:pr is:open head:claude/security-review` returned
zero results. PR #4001 (Feature 29, Reports & analytics, pass 14) had
already merged. Row 30 (Onboarding) was the first `⬜` in the rotation
table on a freshly-pulled `main`.

**Scope check.** Pass 11's own review landed as PR #3856, merged `6bf6ba32`.
`git diff --stat 6bf6ba32..HEAD`, restricted to this feature's full declared
file list (backend + frontend), found a real diff in three backend files
(`onboarding.py`, `services/onboarding.py`, `schemas/organization.py`) and a
large frontend diff (37 files, mostly new tests and wording/accessibility
copy) under `modules/onboarding/`. Every other declared file
(`models/onboarding.py`, `utils/onboarding_security.py`,
`email_test_helper.py`, `email_providers.py`, `microsoft_oauth.py`,
`template_service.py`, `org_template_service.py`,
`org_template_registry.py`, `key_custody_service.py`, `system_notices.py`
and its endpoint/schema, `upload_scanning.py`, `google_drive_storage.py`) is
byte-identical.

All three real backend deltas trace to already-merged, independent
engineering commits (a workflow-review pass, W01, and a direct fix), not to
this security-review rotation — each re-verified against its security
properties rather than re-derived from scratch:

- **`_lock_session_for_step` (`onboarding.py:2150-2168`), landed by
  `f4634e2fe` ("serialize a resubmitted stations/apparatus step", ONB2-3).**
  Closes a TOCTOU-shaped race this rotation flagged at pass 2 (`ONB2-3`,
  carried OPEN through passes 3–11 without being re-stated as a fresh
  finding each time — a gap in this document's own bookkeeping, corrected
  now by closing it below): `save_session_stations` and
  `save_session_apparatus` each read the session's previously-created
  row ids, delete them, and insert new ones to represent "replace what this
  step created last time." Two concurrent submissions of the same step
  (a double-tap, or a client retry of a POST that timed out after the
  server had already processed it) both read the same stale id list before
  either writes, so the first writer's rows become orphaned and
  unreachable by any later step. The fix takes `FOR UPDATE` locks, in the
  documented order (the `OnboardingStatus` row first, matching every other
  step's lock order, then a locking refresh of the session row), before
  the id read — serializing the two submissions rather than letting them
  interleave. Read in full; matches the Pitfall #27-shaped "read-then-write
  needs the row locked, and the read itself needs to be a locking read"
  pattern this CLAUDE.md documents elsewhere. **Verified good — closes
  ONB2-3 (below), not a new finding.**
- **`modules_from_setup_answers` (`services/onboarding.py:153-174`), landed
  by `510058d31` ("leave Public Information on by default when setup
  completes", W01-24) and consumed identically by both of this function's
  former duplicate implementations (`configure_modules` and
  `_persist_session_data_to_org`).** Not a security defect — a correctness
  bug with a privacy-adjacent consequence worth tracing: the wizard's
  Modules step only asks about `ONBOARDING_CORE_MODULES ∪
ONBOARDING_OFFERED_MODULES`; every other `ModuleSettings` key (Public
  Information, Finance, Medical Screening, …) is settings-only and has its
  own declared default. The old code mapped the _submitted_ enabled-list
  into every configurable key, writing `False` for a key nobody was asked
  about — turning "the wizard never asked" into "the department said no",
  which silently turned Public Information off on every fresh install
  despite its schema default being `True`. A migration
  (`20261103_2316_289504a34d3c_backfill_public_info_on_where_setup_...py`)
  backfills existing installs that already ran setup before the fix,
  settling rows already affected rather than only fixing new ones
  (CLAUDE.md Pitfall #35) — confirmed present and the sole migration in
  this window via `validate_migrations.py --strict` (single head). The new
  shared helper is called from both of the two places that used to
  duplicate this logic by hand, closing the drift between them. **Verified
  good, not a security finding — correctness fix with its own backfill,
  re-confirmed from both call sites.**
- **Mobile App Access retirement (`services/onboarding.py`'s
  `ONBOARDING_RETIRED_MODULES`, `schemas/organization.py`,
  `moduleRegistry.ts`), landed by `b70115e00` (W01-23).** The module toggle
  gated nothing — the PWA installs and works on a phone whether the switch
  is on or off — so setup and Settings → Modules both offered a control
  with no effect. The id stays in `ONBOARDING_ACCEPTED_MODULE_IDS` (so a
  setup session saved before this change still validates) and the
  `ModuleSettings.mobile` field is untouched (so stored settings and the
  `/organization/settings` API response shape are unchanged) — only the
  wizard's offered-module list and the Settings UI card are removed.
  **Verified good, not a security finding — no access-control surface
  removed, since none existed.**

**Re-verified directly against current code (no diff in these mechanisms
this pass), not re-cited from pass 11:**

- **Session tokens, CSRF comparison, and expiry — unchanged, re-read.**
  `secrets.token_urlsafe(32)` mints the session id and CSRF token;
  `secrets.compare_digest` compares the CSRF token; 30-minute sliding / 24-hour
  hard expiry on `validate_session`.
- **`_require_owner_authority` and the completed/half-provisioned guards on
  `/start` and `/reset` — unchanged, re-read.** `/start` refuses outright if
  `needs_onboarding()` is already false; `_require_owner_authority` refuses
  any caller not authenticated as the exact System-Owner-graded user, so a
  still-valid onboarding session alone cannot replay into an already-claimed
  install.
- **`/session/*` routes' reliance on `validate_session` plus per-field size
  caps, rather than a per-route rate limiter, remains the documented design**
  (re-confirmed at passes 2–11; the session id itself can only be minted by
  the rate-limited `/start`).

**Route inventory re-enumerated by AST from source** (not carried forward):
walked every `@router.{get,post,put,patch,delete}` decorator in
`onboarding.py` directly — **26 routes**, identical method/path/function set
to passes 7–11. No route gained, lost, or changed its auth posture.
`check_route_permissions.py --strict`: 298 routes, 0 errors/warnings
(repo-wide, unchanged in shape).

**Frontend.** The 37-file frontend diff is almost entirely new tests plus
wording/accessibility copy from the same W01 workflow-review pass (Entra ID
naming, Public Information/Custom Forms/Mobile wording, touch-target sizing,
`aria-describedby` additions). Swept the full diff for
`localStorage`/`sessionStorage`, `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, `eval(`, and raw `Authorization` header usage:
zero hits (one false-positive match on the pre-existing
"NOT sessionStorage!" code comment, and one on a form field literally named
`localStoragePath`, a server-config string, not a browser API call). Two
files read in full for being the most security-adjacent:

- **`AdminUserCreation.tsx`** — diff is accessibility-only
  (`aria-describedby`, touch-target classes, a help string for the
  member-number field). The password submission path itself (still posts
  directly to the server, never to any client-side storage) is untouched.
- **`SetupComplete.tsx`** — adds a `GET /api/v1/auth/oauth-config` call via a
  bare `axios.get`, to report whether the chosen SSO provider's server-side
  credentials are actually configured (so the summary screen doesn't claim
  "Google" when the server has no Google OAuth client set up and members are
  still on passwords). Confirmed this is the same pre-existing **public**,
  unauthenticated endpoint (`auth.py:382`, `get_oauth_config`) the sign-in
  page itself already calls before any session exists — a read-only boolean
  flag lookup, no cookie/CSRF needed, no new backend surface. Using a bare
  `axios.get` instead of a configured instance is fine here specifically
  because the endpoint is intentionally public and side-effect-free; this is
  not the module-axios-needs-auth-interceptor case (CLAUDE.md Pitfall #7),
  which applies to authenticated calls. **Verified good, not a finding.**

## Findings — bookkeeping correction

**ONB2-3 is now ✅ FIXED, not OPEN.** It was opened at pass 2
(`docs/security-review/ONB-30-onboarding.md`) as a flagged race on the
stations/apparatus replace-on-resubmit path, and `f4634e2fe` fixed it
(independently of this rotation, dated before pass 10) with the
`_lock_session_for_step` locking described above. Passes 10 and 11's
"re-verify every prior finding" language did not explicitly call this one
out by id, so this document is the first to state its disposition plainly:
**FIXED**, verified by re-reading the lock order and confirming the fix is
still present and unchanged in the current diff.

**Still OPEN (by design), unchanged:** **ONB-7** (no documented numeric rate
cap specifically on `/session/roles` beyond the existing count cap — the
session-minting rate limit on `/start` is the accepted mitigation, re-stood
at passes 2–11). `ITTeamMemberRequest.email` (`onboarding.py:509`) is still
`str`, not `EmailStr` (intentionally loose, to match
`create_it_team_users`'s skip-if-invalid behavior).

**0 new findings.**

### Completion gate (pass 12)

| Check                                                                                                                                                                                                 | Result                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                                                                        | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                                                               | ✅ clean, 2,872 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                                                            | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ 711 revisions, single head `289504a34d3c`   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                 | ✅ 298 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding"` | ✅ 711 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                    | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                   | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                               | ✅ 504 passed (43 files)                       |

Rotation row 30 → ✅ (pending this PR's merge). Next: Feature 31 (Scheduled
tasks) — unless a later watchdog pass already advanced further; check
`gh api search/issues`/`list_pull_requests` fresh rather than trusting this
note.

---

## Pass 11 (2026-10-30) — watchdog pickup, 0 fixed, 0 new findings

**Step 0.** The dedicated loop session for this rotation
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (confirmed via
`ListAgents`, "No reachable agents"). `search_pull_requests` for
`head:claude/security-review-` returned zero open results, both before
starting and again right before this push. PR #3855 (Feature 29, Reports &
analytics, pass 13) had already merged (`37270a94`). Row 30 (Onboarding) was
the first `⬜` in the rotation table on a freshly-pulled `main`.

**Scope check.** Pass 10's own review landed as PR #3785, merged `eb3e1a50`.
`git log eb3e1a50..HEAD`, restricted to this feature's full declared file
list (backend + frontend, as pass 7–10 defined it), found exactly two
commits with any touch on an in-scope file:

- **`4bff9d6d`** ("a position is an office, a committee or the platform's
  own") — a different rotation feature's (Permissions & roles) change, whose
  diff passes through two of this feature's own files because the onboarding
  wizard mints positions through the same code the authenticated app does.
  `onboarding.py:save_session_roles` now tags each newly-created role with
  `kind=position_kind_for(role_data.id)`; `services/onboarding.py`'s seed
  path mirrors it with `role_data.get("kind", "office")`. Read
  `position_kind_for` (`core/permissions.py:2859-2868`) in full: it is a pure
  lookup against the fixed `DEFAULT_POSITIONS` dict and the fixed
  `SYSTEM_POSITION_SLUGS` set, gated by `definition.get("kind") in
POSITION_KINDS`, and falls back to the literal `"office"` for any slug it
  doesn't recognize — so a client-supplied `role_data.id` from the onboarding
  wizard's unauthenticated payload cannot make this function return anything
  outside the fixed three-value enum, whatever string is submitted. No
  injection, escalation, or new by-id query. The matching frontend file
  (`modules/onboarding/pages/positionTemplates.ts`) only adds the four new
  committee template entries' own `kind: 'committee'` literal — no new logic.
  **Verified good, no finding.**
- **`b4d9388a`** ("Cap the refusals that join a list from data") — the same
  repo-wide error-message-length sweep already reviewed as "already
  correct" by three other features this rotation (Meetings & minutes,
  Messaging & notifications, Forms). This feature's slice is
  `configure_modules`'s `invalid_modules` `ValueError` in
  `services/onboarding.py:1510-1514`, now built with
  `list_within_detail_limit` instead of a bare `', '.join(...)`. The message
  still passes through `safe_error_detail()` unchanged on its way to the
  client; no new user-controlled input reaches it (`invalid_modules` is
  computed from the client's own submitted `enabled_modules` list against a
  fixed `available_modules` set, same as before). **Verified good, no
  finding.**

A third commit (`90925caa`) touches only
`modules/onboarding/config/seededPositionGrants.ts`, a generated
test-fixture-adjacent config file regenerated to include the four new
committee slugs — no runtime code, confirmed by reading the diff (60 lines,
all data entries matching the shape of the existing ones).

**Everything else in the window** (`61576727`, the bundle-splitting/
lazy-loading sweep) touches `frontend/src/modules/onboarding/routes.tsx`
only to convert eager page imports to `lazyWithRetry(() => import(...))` —
read the diff in full: the same eighteen pages, the same `gated()` wrapper
applied below (unchanged by this diff), no route added, removed, or
re-ordered, and no auth/guard logic touched. Purely a performance change
(first-load bundle size), consistent with the identical pattern CLAUDE.md
documents for every other module's `routes.tsx`.

**Onboarding's own three files most central to the bootstrap-security
model — `onboarding.py`, `services/onboarding.py`'s `validate_session`/
`_require_owner_authority`/session-minting code, and the frontend
`OnboardingGate` — carry no diff beyond the two lines above**, so this
pass's independent re-verification (rather than re-citing pass 10) focused
on re-reading those mechanisms directly against current code:

- **Session tokens are cryptographically random and not vulnerable to
  replay forgery — verified good.** `secrets.token_urlsafe(32)` (256 bits)
  mints both the session id (`onboarding.py:881`) and the CSRF token
  (`onboarding.py:984`); CSRF comparison uses `secrets.compare_digest`
  (`onboarding.py:967`), not `==`. `validate_session` (`onboarding.py:897`)
  looks the session up by exact `session_id` equality, checks a 30-minute
  sliding expiry and a 24-hour hard expiry, and 401s on missing/invalid/
  expired — unchanged from pass 2's original review.
- **A half-provisioned or completed install cannot be hijacked or replayed
  into by an unauthenticated caller — verified good, re-read in full.**
  `_require_owner_authority` (`onboarding.py:784-817`) is called from both
  `/start` (the resume path) and `/reset` (the destructive path): once a
  System Owner exists (identified by the wildcard-grant position, not
  creation-timestamp ordering), any caller who is not authenticated _as that
  exact user_ is refused with 403 — mere possession of a still-valid
  onboarding session cookie/id is not enough. `/start` additionally refuses
  outright with 400 if `needs_onboarding()` is already false (fully
  completed), before `_require_owner_authority` is even reached. Fails
  closed if users exist but none carries the owner grant (a damaged-row
  case), rather than promoting an arbitrary first user. This directly
  answers this pass's own "can `/complete` or `/start` be replayed to
  re-claim an already-provisioned org" question: no — re-running `/start`
  past completion is refused by the first check, and re-running it on a
  half-finished install requires the real owner's authenticated session,
  not the onboarding session alone.
- **`/reset` remains bounded correctly — verified good, re-read in full.**
  Refuses if `onboarding_status.is_completed`; requires a valid
  `validate_session`; requires owner authority per above; writes a durable
  audit record in its own committed transaction _before_ any row is
  deleted (and refuses the reset outright if that audit write fails) —
  unchanged from pass 4/5's fix, still rate-limited via
  `_rate_limit_onboarding_reset`.
- **The `/session/*` data-entry routes' lack of a per-route rate limiter is
  a long-settled, documented design, not an oversight — re-confirmed, not a
  new finding.** Every `/session/*` route requires `validate_session`,
  which requires a session id that can only be minted by the heavily
  rate-limited `/start`; within a session, per-field caps bound payload size
  (`it-team` 50, `stations` 50, `apparatus` 100, `roles` outer 200/
  per-role-permissions 50) rather than request _rate_. This shape has stood
  unchanged and been independently re-reviewed at passes 2–10; re-verified
  here against current code rather than re-deriving from scratch. The one
  still-open item in this family, **ONB-7** (no documented numeric rate cap
  specifically on `/session/roles` beyond the count cap), remains OPEN,
  unchanged.

**Route inventory re-enumerated by AST from source** (not carried forward
from pass 10's count): walked every `@router.{get,post,put,patch,delete}`
decorator in `onboarding.py` directly — **26 routes**, identical method/
path/function set to passes 7–10. No route gained, lost, or changed its auth
posture. `check_route_permissions.py --strict`: 280 routes, 0 errors/
warnings (repo-wide, unchanged).

**Still OPEN (by design), unchanged:** `ITTeamMemberRequest.email`
(`onboarding.py:509`) is still `str`, not `EmailStr` (ONB-7's sibling note,
intentionally loose to match `create_it_team_users`'s skip-if-invalid
behavior). **ONB-7** (above) also unchanged.

**Schema & migration:** no onboarding-owned migration in this pass's
window. `validate_migrations.py --strict`: 678 revisions, single head
`f90b1124e6f4`, clean.

**Guard tests:** none added — nothing here is a new defect to close.
`tests/test_agency_position_seeding.py` (the other feature's own guard for
the `kind` column, run directly: 37 passed) exercised as part of this pass's
verification that `position_kind_for`'s fixed-enum behavior holds.

### Completion gate (pass 11)

| Check                                                                                                                                                                                                 | Result                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                                                                        | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                                                               | ✅ clean, 2,743 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                                                            | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                  | ✅ 678 revisions, single head `f90b1124e6f4`   |
| `python3.13 scripts/check_route_permissions.py --strict`                                                                                                                                              | ✅ 280 routes, 0 errors/warnings               |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email or position_kind or position_seeding"` | ✅ 695 passed, 1 skipped (pywebpush, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                    | ✅ 0 errors                                    |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                   | ✅ 0 errors/warnings                           |
| `npx vitest run src/modules/onboarding`                                                                                                                                                               | ✅ 457 passed (34 files)                       |

Rotation row 30 → ✅ (pending this PR's merge). Next: Feature 31 (Scheduled
tasks) — unless a later watchdog pass already advanced further; check
`search_pull_requests`/`list_pull_requests` fresh rather than trusting this
note.

---

## Pass 10 (2026-10-27) — watchdog pickup, 0 fixed, 0 new findings; two pass-9 OPEN items re-confirmed FIXED

**Step 0.** The dedicated loop session for this rotation
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable, so this is a watchdog
pickup. `list_pull_requests` (`state=open`) returned only two unrelated docs
PRs (#3774, #3772); no PR with a `claude/security-review-` head branch is
open. PR #3784 (Feature 29, Reports & analytics, pass 12) had already merged.
Row 30 (Onboarding) was the first `⬜` in the rotation table on a
freshly-pulled `main` (`65b566ee`).

**Scope check.** Pass 9's own review landed as `6636cee6` (PR #3658), and a
separate recovery PR (#3686, `e6da6486`) applied three fixes
(ONB6-30-1/2/3, see the **Pass 9 addendum** section above) immediately after.
`e6da6486` is this pass's baseline. `git log e6da6486..HEAD`, restricted to
this feature's full file list (as pass 7–9 defined it) plus the new
`backend/app/utils/google_oauth.py` (new this pass's window, pulled in the
same way Core Infrastructure's `system_notices.py`/`key_custody_service.py`
were in pass 7 — reviewed now because it sits in `email_test_helper.py`'s own
call graph, not because this feature owns Gmail sending generally), found
real changes in:

- `backend/app/api/v1/email_test_helper.py` — Gmail service-account
  connection testing added alongside the existing App Password path.
- `backend/app/utils/email_providers.py` — `google_auth_method`/
  `uses_google_service_account` helpers, wired into `missing_for_enabled`/
  `invalid_for_enabled`/`resolve_smtp_settings`/`connection_identity`.
- `backend/app/utils/google_oauth.py` — new file, delegated Gmail API token
  acquisition.
- `backend/app/api/v1/onboarding.py` — one line, `NotificationsConfig.smtp_port`
  gained `Field(None, ge=1, le=65535)`.
- `backend/app/models/onboarding.py` / `backend/app/services/onboarding.py` —
  `OnboardingStatus.admin_email` moved to `EncryptedText`; the IT-team-member
  existence check now matches by `User.email_hash` fingerprint instead of
  plaintext `User.email`; the `user_created` audit event no longer carries
  the raw email in `event_data`.
- `frontend/src/modules/onboarding/pages/EmailConfiguration.tsx` — a Gmail
  sending-guidance note block (shared copy, `GMAIL_SENDING_NOTES`).
- `frontend/src/modules/onboarding/pages/OrganizationSetup.tsx` — a WCAG
  contrast token rename (`border-theme-surface-border` →
  `border-theme-input-border`), no behavior change.

Everything else in the window belongs to other, already-reviewed rotation
features (the app-wide email-at-rest encryption migration, Gmail API sending
for the authenticated Settings screen, the numeric-bounds hardening sweep)
and only passes through a file this feature owns, or through a shared helper
this feature's own pre-auth test endpoint calls.

**Gmail service-account testing is correctly unreachable from the onboarding
wizard, by design — verified good, no finding.** `_email_settings_from_onboarding`
(`onboarding.py:219-254`), the one function that maps the onboarding wizard's
submitted config into org settings for both `/session/email`'s save-time
validation and `_persist_session_data_to_org`'s completion-time persist, maps
only `googleAppPassword` for `platform == "gmail"` — it has no
`googleAuthMethod`/`googleServiceAccountKey` mapping. Read `KNOWN_LIMITATIONS.md`
before treating this as a gap: "**Onboarding offers App Password only.** A
department chooses the service account after setup, in **Settings → Email**,
where the `admin.access` check applies" (the "Gmail — Sending Through a
Service Account" entry, owner decision 2026-10-25) states this is deliberate,
and `tests/test_gmail_service_account_settings.py::TestOnlyAnAdministratorConfiguresTheServiceAccount`
confirms the authenticated save path itself refuses the switch to
non-administrators with a `PermissionError`. Onboarding runs before any user
or permission exists, so it cannot evaluate `admin.access` at all; omitting
the mapping is the only way the onboarding save/completion path could enforce
that gate, and it does — a hand-built API call that submits
`googleServiceAccountKey` during onboarding falls through to the ordinary
App Password check in `missing_for_enabled` (`email_providers.py:246-264`:
`uses_google_service_account` reads `google_auth_method`, which is absent
from the mapped dict and defaults to `"app_password"`) and is refused with
"a Google App Password is required," not silently accepted. Confirmed the
frontend wizard (`EmailConfiguration.tsx`) never renders or submits a service-
account field (`grep` for `googleServiceAccountKey`/`googleAuthMethod`/
`serviceAccount` in that file: no hits) — only the App Password input exists,
matching the documented decision exactly.

**The pre-auth `/test/email` connection test _can_ exercise the service-
account path directly (`email_test_helper.py:426-462`'s new
`_test_google_service_account_connection`, reachable from `verify_email_configuration`
since `test_gmail_connection` → `_test_provider_connection` checks
`uses_google_service_account` against the raw, unmapped request config) — but
this grants no new capability.** The function only calls
`acquire_gmail_send_token` (`google_oauth.py:203-233`) to obtain an OAuth
token for the caller-supplied key; it never calls anything that sends mail
(confirmed: `gmail_api_sender.py`'s send functions are not imported by
`email_test_helper.py`). A caller already needs the private key to reach this
path at all, and anyone holding that key can already ask Google's own token
endpoint the same question directly (`google_oauth.py:40`'s
`_GOOGLE_TOKEN_URI` is Google's fixed endpoint, and `parse_service_account_key`
refuses any `token_uri` that isn't it — closing the SSRF/credential-redirect
shape the module's own docstring names). So the pre-auth route is an oracle
for a secret the caller must already possess, gated the same way the existing,
owner-accepted SMTP connection-test oracle is (ONB-30-3/`_rate_limit_onboarding_test_email`
still applies, unchanged) — not a new abuse surface. Error messages
(`_refresh_error_message`, `google_oauth.py:176-200`) name only Google's OAuth
error _code_, never the exception text or key material, so a probing caller
learns "delegation not authorized" / "key or sending account rejected," the
same tier of information the owner already accepted for the SMTP equivalent.
The process-wide credential cache (`google_oauth.py:48-50,70-71`) is capped
at 32 entries with LRU eviction (Pitfall #9 compliant) and keyed by a SHA-256
hash of the key material plus sending address, not by organization — a bogus
submission cannot poison another caller's entry.

**Email-at-rest encryption reaching `onboarding_status.admin_email` and the
IT-team user lookup — verified good, no finding (reviewed as this feature's
piece of a cross-cutting change; the migration and `User.email_hash` design
belong to a different rotation feature and are not re-derived here).**
`OnboardingStatus.admin_email` is now `EncryptedText`
(`models/onboarding.py:75`); the generic, table-driven migration
(`20261026_1211_b8236e29ec44_encrypt_email_addresses_at_rest.py:87`) lists
`onboarding_status`/`admin_email` with `nullable=True` preserved, and the
migration refuses outright (leaving the database untouched) if
`ENCRYPTION_KEY` is unset while rows exist — satisfying Pitfall #35 for a
tightened/retyped column without a bespoke per-table test, since the
backfill logic itself is generic and already exercised by
`tests/test_encrypt_email_migration.py` against other tables in the same
dict. Confirmed `admin_email` is write-only in code (`services/onboarding.py:1468`,
`status.admin_email = email`; no other read-by-value site exists anywhere in
`backend/app/` — `grep -rn "admin_email" backend/app/` returns only this write
and unrelated Google-Workspace-integration fields of the same name on a
different model), so no fingerprint/hash column is needed for it, unlike
`users.email_hash`. The IT-team-member existence check
(`services/onboarding.py:1246-1250`) now matches
`User.email_hash.in_(email_fingerprints(email))` scoped to
`organization_id` rather than a plaintext `User.email ==` comparison — this
is the identical fingerprint-lookup pattern already used by `keep_email_fingerprint`
elsewhere (confirmed no residual `User.email ==` comparison remains anywhere
in `onboarding.py`/`services/onboarding.py`: `grep -n "User\.email\b"` on
both files returns nothing), and `email_fingerprints` checks every live and
legacy `ENCRYPTION_KEY` so a lookup keeps working across a key rotation
(`core/security.py:707-719`). The `user_created` audit event
(`services/onboarding.py:1479` area) dropped the raw `"email": email` key
from `event_data` — tightens checklist dimension 5 (PII absent from audit
payloads) for a feature this review has not previously flagged on this exact
point.

**`smtp_port` bound — verified good, no finding.**
`NotificationsConfig.smtp_port` (`onboarding.py:358`) gained
`Field(None, ge=1, le=65535)`, part of a wider, already-engineered and
already-tested numeric-bounds sweep (`dd4ba98a`) that is a correctness/input-
validation hardening with no security dimension specific to this feature.

**Two pass-9 "OPEN" standing findings are now FIXED, by the recovery PR that
merged after pass 9's own analysis was written — re-confirmed against current
code:**

- **Duplicate `role.id`/position id within one payload (previously: unhandled
  `IntegrityError` → 500).** `RolesSetupRequest`/`PositionsSetupRequest`
  (`onboarding.py:636-684`) now run `_reject_duplicate_ids`
  (`onboarding.py:622-633`) as a Pydantic `field_validator`, so a payload
  with a repeated id is refused with 422 before `save_session_roles`'s body
  ever runs. This is `ONB6-30-3`, landed in PR #3686 (addendum above) after
  pass 9's text was written; pass 9 correctly reported it OPEN against the
  code as it stood at the time. **FIXED, re-confirmed.**
- **`POST /organization` missing `except Exception` (previously: an uncaught
  non-`ValueError` failure fell through to Starlette's default 500 instead of
  the service's own message).** `create_organization`
  (`onboarding.py:1504-1511`) now has `except HTTPException: raise` (so the
  logo-scan's own 400 is not buried) followed by a generic `except Exception`
  that logs and returns a 500 with a safe, fixed message — the same shape
  `/session/organization` already had. This is `ONB6-30-2`, same PR.
  **FIXED, re-confirmed.**

**Still OPEN (by design), unchanged:** `ITTeamMemberRequest.email`
(`onboarding.py:509`) is still `str`, not `EmailStr` — confirmed unchanged,
intentionally loose to match `create_it_team_users`'s skip-if-invalid
behavior.

**Route inventory re-enumerated by AST this pass** (walked every
`@router.{get,post,put,patch,delete}` decorator in `onboarding.py`, not
carried forward from pass 9's count): **26 routes**, identical method/path/
function set to pass 7–9. No route gained, lost, or changed its auth
posture. The three that call no `validate_session` directly
(`get_onboarding_status`, `start_onboarding`, `save_session_positions`) are
unchanged from every prior pass's review: the first two are the public
bootstrap entry points (ONB-8's established reasoning), and the third
delegates to `save_session_roles`, which validates the session on its behalf.

**Schema & migration:** no onboarding-owned migration in this pass's window
(the email-encryption migration above belongs to a different feature's file
set; onboarding's own last migration remains
`20261009_1045_7e1a3c94d2b6_add_encryption_key_custody.py`, pass 7).
`validate_migrations.py --strict`: 666 revisions, single head `0d9897752425`,
clean.

**Guard tests:** none added by this pass — nothing here is a new defect to
close. `tests/test_onboarding_organization_error_handling.py`,
`tests/test_onboarding_request_caps.py` (ONB6-30-2/3's guards) and
`tests/test_gmail_service_account_settings.py` (the cross-feature work's own
guard) re-run and still passing in the scoped run below.

### Completion gate (pass 10)

| Check                                                                                                                                                            | Result                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned, installed this pass)                                                                              | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned, installed this pass)                                                                     | ✅ clean, 2,706 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned, installed this pass)                                                                  | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                             | ✅ 666 revisions, single head `0d9897752425`   |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices or gmail_service_account or email_provider or encrypt_email"` | ✅ 603 passed, 1 skipped (pywebpush, env-only) |
| `npm run typecheck` (frontend)                                                                                                                                   | ✅ 0 errors                                    |
| `npm run lint` (frontend, `--max-warnings 10`)                                                                                                                   | ✅ 0 errors, 0 warnings                        |

Findings doc for this pass is this section; no `KNOWN_LIMITATIONS.md` change
needed — the one entry a reader might expect to update ("Gmail — Sending
Through a Service Account") is already accurate against current code, as
verified above. Rotation row 30 → ✅ (pending this PR's merge). Next: Feature
31 (Scheduled tasks) — unless a later watchdog pass already advanced further;
check `search_pull_requests`/`list_pull_requests` fresh rather than trusting
this note.

---

## Pass 9 (2026-10-24) — watchdog pickup, 0 fixed, 0 new findings

**Step 0.** The dedicated loop session for this rotation
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable, so this is a watchdog
pickup. `search_pull_requests` (`is:pr is:open head:claude/security-review-`)
and `list_pull_requests` (`state=open`) both returned 0 rotation PRs,
re-checked fresh immediately before starting. PR #3647 (Feature 29, Reports &
analytics, pass 11) had already merged, docs-only (findings file +
`PROGRESS.md`), nothing to record per the "docs-only PR is not a recordable
event" rule. Row 30 (Onboarding) was the first `⬜` in the rotation table on a
freshly-pulled `main` (`1bce6940`).

**Scope check.** Pass 8 landed as PR #3517, merge commit containing
`dbe57bf6` ("security(onboarding): refuse /test/email once onboarding is
complete") as its tip on this feature's files. `git log dbe57bf6..HEAD`
restricted to this feature's full file list (as pass 7/8 defined it, plus
`schemas/organization.py` since the diff touches it) found real changes in
exactly two of this feature's own files:

- `backend/app/api/v1/onboarding.py` — 8 lines, in `_persist_session_data_to_org`
  (`onboarding.py:1081-1089`): the Google Drive mapping switched from
  `googleDriveClientId`/`googleDriveClientSecret` to
  `googleDriveServiceAccountKey`/`googleDriveSharedDriveId`.
- `backend/app/services/system_notices.py` — 51 new lines, a
  `BACKUPS_NOT_ENCRYPTED` system notice.

Everything else in the diff since pass 8 is frontend (`OnboardingGate.tsx` and
its routing, copy/a11y edits) or belongs to a different rotation feature
(Google Drive/S3 storage backends, backup encryption) and only passes through
a file this feature owns.

**Google Drive field rename — verified good, no finding.** Read end-to-end:
`onboarding.py:1081-1089` now maps `googleDriveServiceAccountKey` →
`google_drive_service_account_key` and `googleDriveSharedDriveId` →
`google_drive_shared_drive_id`, matching `FileStorageSettings`
(`schemas/organization.py:415-424`, docstring: "encrypted at rest and never
returned"). Confirmed `google_drive_service_account_key` is a member of
`_FILE_STORAGE_SECRET_FIELDS` (`schemas/organization.py:117-123`), and that the
same `encrypt_settings_secrets(org_settings)` call onboarding's email-config
branch already used (reviewed in prior passes) runs again, unconditionally,
right after this storage block is built
(`onboarding.py:1125` area) — so the service-account key is encrypted
(`enc:` + `encrypt_data`) before `organization.settings = org_settings` is
assigned, the same mechanism, not a new one. The raw value itself never
touches the wire from the browser as plaintext either: it arrives inside
`storage_data["config_encrypted"]`, which `/session/file-storage`
(`onboarding.py:1953`, unchanged) already encrypts with `encrypt_data` at
submit time — the field rename changes only which key the decrypted dict is
read from, not when or whether encryption happens. **No security
consequence; a correctness/naming change following a different feature's new
storage backend.**

**Frontend `OnboardingGate` — verified good, no finding.** `OnboardingGate.tsx`
(new, 76 L) wraps every setup-step route except `/onboarding/complete` (which
must render immediately after the backend just flipped
`needs_onboarding()` to false) and calls `GET /onboarding/status` once per
browser session (cached in `onboardingGateState.ts`'s module-level variable,
not `localStorage`/`sessionStorage`), redirecting to `/login` when the backend
says setup is finished. Confirmed by direct read that this is advisory UX
only, not a new security boundary: the component's own docstring states it
"deliberately fails open" on an errored or rate-limited status call, and every
mutating `/session/*`/top-level route it fronts already enforces
`needs_onboarding()` or `_require_owner_authority` server-side (established in
passes 1-8, re-confirmed unchanged below). A visitor who bypasses the gate
(disabled JS state, direct navigation, a stale cached `'open'`) reaches
exactly the same backend refusal the gate exists to pre-empt, not a weaker
one. `routes.tsx`'s restructuring wraps existing routes only (no new route
added — confirmed against the AST enumeration below, still 26/26), so
CLAUDE.md Pitfall #30a's three registries are unaffected.

**Backup-encryption system notice — verified good, no finding.**
`backups_are_unencrypted()` (`system_notices.py`, new) reads a fixed path
(`/backups/.backup_status`, not client- or session-influenced), fails closed
to "no notice" on `FileNotFoundError` or a JSON decode error (logged, not
raised), and is surfaced only through the existing `GET /system-notices`
endpoint already gated on `require_permission("settings.manage")` — unchanged
by this diff. Not reachable from any of onboarding's 26 unauthenticated
routes. Read `scripts/backup-sidecar.sh`'s write side only far enough to
confirm the path and shape match (`{"encrypted": bool, ...}`); the backup
tooling itself belongs to a different rotation feature (Core infrastructure /
scheduled tasks) and is not re-reviewed line-by-line here.

**Route inventory re-enumerated by AST this pass** (not carried forward from
pass 7/8's table): 26 routes, identical method/path/function set to pass 7's
table — see that table in this same file, still accurate. No route gained,
lost, or changed its auth dependency.

**Standing findings re-verified unchanged, by direct read at current line
numbers:**

- Duplicate `role.id` within one `/session/roles` payload still raises an
  unhandled `IntegrityError` → 500 — `save_session_roles`'s creation loop
  (`onboarding.py:2770-2846` at current line numbers) still has no dedup of
  `data.roles`' own `id` values against each other; `_check_submitted_positions`
  only checks a submitted id against the organization's _existing_ system
  roles. `await db.commit()` at the end of the function
  (`onboarding.py:2901`) is not wrapped in try/except, so the `IntegrityError`
  propagates uncaught. Confirmed the app is constructed with no explicit
  `debug=` flag (`main.py:2031`, defaults to `False`) and no global
  `add_exception_handler` exists for unhandled exceptions
  (`grep -rn "exception_handler(" app/` — no hits), so Starlette's default
  `ServerErrorMiddleware` returns a generic 500 with no traceback either way —
  confirmed this is a robustness/availability gap (one onboarding session can
  500 itself with a malformed payload), not a data-exposure one. OPEN,
  unchanged across 6 passes (first flagged in `ONB3-30-onboarding.md`); not
  attempted as a "safe, low-risk" fix this pass either, consistent with every
  prior pass's judgment that resolving it means deciding what a duplicate
  submission _should_ do (reject the whole payload? keep first-seen? merge
  permissions?) — a product decision, not a one-line guard.
- `POST /organization` (`onboarding.py:1363-1409` at current line numbers)
  still has only `except ValueError` around `service.create_organization(...)`,
  not the `except Exception` its twin `/session/organization` carries.
  Confirmed by reading the full try/except block. Cosmetic robustness gap, not
  a security finding for the same reason as above (no handler difference in
  what reaches the client). OPEN, unchanged.
- `ITTeamMemberRequest.email` (`onboarding.py:488`) is still `str`, not
  `EmailStr` — confirmed unchanged, intentionally loose to match
  `create_it_team_users`'s skip-if-invalid behavior. OPEN (by design),
  unchanged.

**Minor documentation correction, not a finding:** the rotation table's row
30 in `docs/security-review/PROGRESS.md` described this feature's principal
code as "24 unauth bootstrap routes," unchanged since before pass 7 added the
two key-custody routes. Corrected to 26 in this PR (see `PROGRESS.md`'s own
diff). `SEC-00-cross-cutting-baseline.md` carries the same stale "24" in
several whole-codebase counts from its own most recent pass (predates pass 7) — left alone here; that file is Feature 00's own territory and will be
refreshed the next time the rotation wraps to it, per the skill's "re-verify,
don't re-derive another feature's settled count" guidance.

**Minor note, not a finding:** `FileStorageConfiguration.tsx`'s new
`multiline` field (the pasted Google service-account-key JSON) renders as a
plain `<textarea>` with no masking — HTML has no `type="password"` equivalent
for a multi-line control, so this is the same accepted tradeoff every
paste-a-key-file UI (GitHub's deploy-key box included) makes, not a regression
from the single-line `secret: true` `<input type="password">` the OAuth
client-secret field used before this feature's Google Drive redesign replaced
it. No action.

**Schema & migration:** no migration in this pass's window; `validate_migrations.py --strict`
clean, single head, 651 revisions (see completion gate below).

**Guard tests:** none added by this pass — nothing here is a new defect to
close; `dbe57bf61`'s structural test from pass 8 (`tests/test_onboarding_test_email_completion_guard.py`)
re-run and still passing in the scoped run below.

### Completion gate (pass 9)

| Check                                                                                                       | Result                                         |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.3.0, CI-pinned)                                              | ✅ 0 violations                                |
| `python3 -m flake8 app/ tests/ alembic/` (system interpreter, 7.3.0 after installing `flake8-pytest-style`) | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/` (26.5.1, CI-pinned)                                      | ✅ clean, 2,624 files unchanged                |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                                  | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                        | ✅ 651 revisions, single head `3d67883cd461`   |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices"`        | ✅ 323 passed, 1 skipped (pywebpush, env-only) |
| `npm run typecheck` (frontend)                                                                              | ✅ 0 errors                                    |
| `npm run lint` (frontend, `--max-warnings 10`)                                                              | ✅ 0 errors, 0 warnings                        |

Findings doc for this pass is this section; no `KNOWN_LIMITATIONS.md` change
needed — the one onboarding-adjacent entry a reader might expect to update
(file storage) was already corrected 2026-10-22/23 by the engineering work
itself, independent of this pass, and is accurate as read. Rotation row 30 →
✅ (pending this PR's merge). Next: Feature 31 (Scheduled tasks) — unless a
later watchdog pass already advanced further; check `search_pull_requests`
fresh rather than trusting this note.

---

## Pass 9 addendum (2026-10-25) — 3 fixes recovered from an orphaned pre-merge branch (ONB6-30-1/2/3)

**Not a new rotation pass.** A separate session had already written and
committed these three fixes (single commit `2e48054e`, dated 2026-10-24) on
branch `claude/security-review-onboarding-p12`, cut from `main` before this
feature's pass 9 above (PR #3658) merged. That branch was never turned into a
pull request, so pass 9 ran against `main` without it, independently
re-confirmed two of these three as still-open gaps (see pass 9's "Standing
findings" above — the duplicate `role.id`/position-id 500 and `POST
/organization`'s missing `except Exception`), and merged with 0 fixes. This PR
(`claude/security-review-onboarding-p12-recovered`) reapplies the orphaned
branch's three fixes on top of current `main`; it is a recovery of
already-written work, not a fresh review. `onboarding.py` had not changed
between the orphaned branch's cut point and this recovery, so the fixes
applied with no adaptation needed.

### ONB6-30-1 — LOW — FIXED — Free-form config dicts had only the 60 MB request ceiling

`EmailTestRequest.config`, `EmailConfigRequest.config`,
`FileStorageConfigRequest.config` and `ITTeamRequest.backup_access`
(`onboarding.py`) were bare `dict[str, Any]`. `/session/email`,
`/session/file-storage` and `/session/it-team` encrypt and store them in the
session's JSON `data` column for a caller holding only a session cookie, so
one request could park up to `MAX_REQUEST_BODY_SIZE` (60 MB) in the row and
spend CPU encrypting it. **Fix:** a `BoundedConfig` type caps the serialized
value at 64 KiB (`ONBOARDING_CONFIG_MAX_BYTES`; the largest honest value is a
~2.5 KB service-account key). Over the cap is a 422. **Guard:**
`tests/test_onboarding_request_caps.py::TestFreeFormConfigCap`, including an
AST check that no `*Request` model in `onboarding.py` declares a bare
`dict[str, Any]`.

### ONB6-30-2 — LOW — FIXED — A rejected logo was reported as "Failed to create organization" (500)

`/session/organization` runs `scan_and_validate_logo` inside its `try`; a bad
or malicious image makes it raise `HTTPException(400, "Invalid image: …")`,
which the route's `except Exception` caught and turned into a generic 500
whose text sends the administrator to the server logs instead of telling them
what was wrong. The same blanket handler was missing entirely from `POST
/organization` (pass 9's "missing `except Exception`" standing item), and
adding one naively would have copied the same bug. **Fix:** both routes now
re-raise `HTTPException` before the generic handler, and `POST /organization`
has a generic handler for the first time. **Guard:**
`tests/test_onboarding_organization_error_handling.py` (6 tests across both
routes: a rejected logo keeps its 400, an unexpected error is a generic 500
that does not echo the exception text, a `ValueError` is a 400). Verified
against the pre-fix code as part of this recovery: `test_a_rejected_logo_keeps_its_own_400[session]`
and `test_an_unexpected_failure_is_a_generic_500[organization]` fail without
the fix (the latter with an unhandled `RuntimeError`, confirming `POST
/organization` truly had no blanket handler) and pass with it.

### ONB6-30-3 — LOW — FIXED — A repeated position id in one payload was a 500

The id is the stored slug, unique per organization, so two new entries
sharing one id fail at flush with an `IntegrityError` — this is exactly the
duplicate-`role.id` gap pass 9 re-confirmed as OPEN above. **Fix:**
`RolesSetupRequest` and `PositionsSetupRequest` now refuse a repeated id with
a 422 via a shared `_reject_duplicate_ids` validator. The wizard cannot
produce one (`positionsConfig` is a record keyed by id), so this changes only
what a hand-built request sees. **Guard:**
`tests/test_onboarding_request_caps.py::TestDuplicatePositionIds`.

### Completion gate (this recovery)

| Check                                                                                                  | Result                                                        |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/`                                                            | ✅ 0 violations                                               |
| `python3.13 -m black --check app/ tests/ alembic/`                                                     | ✅ clean, 2,638 files unchanged                               |
| `python3.13 -m isort --check-only app/ tests/ alembic/`                                                | ✅ clean                                                      |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices"`   | ✅ 336 passed, 1 skipped (pywebpush, env-only)                |
| `pytest tests/test_onboarding_organization_error_handling.py tests/test_onboarding_request_caps.py -v` | ✅ 21/21 passed                                               |
| Pre-fix regression check (fix reverted, tests re-run)                                                  | ✅ 2 of 21 fail exactly as expected, pass again once restored |

No frontend files are touched by this recovery, so no frontend verification
is needed. `docs/security-review/PROGRESS.md`'s rotation table is left
untouched by this PR — row 30 already reflects the normal rotation's own
state, and this recovery does not advance or re-run the rotation.

---

## Pass 8 (2026-10-21) — watchdog pickup, 1 independently-landed fix re-confirmed, 0 new findings

**Step 0.** `search_pull_requests` (`is:pr is:open head:claude/security-review-`)
returned 0 results, checked fresh immediately before starting and again
immediately before branching — no open security-review PR either time. PR
#3479 (Feature 29, Reports & analytics, pass 10) had merged
(`e9a9baef0`, 2026-10-21T04:46:27Z) with nothing started for the next
feature since; row 30 (Onboarding) was the first `⬜` in the rotation table.

**Scope check.** Pass 7 landed as `8f308088c` (PR #3381, merged
2026-10-17). `git log 8f308088c..HEAD` restricted to this feature's full
pass-7 file list (`onboarding.py`, `services/onboarding.py`,
`models/onboarding.py`, `utils/onboarding_security.py`,
`email_test_helper.py`, `email_providers.py`, `microsoft_oauth.py`,
`template_service.py`, `org_template_service.py`,
`org_template_registry.py`, `key_custody_service.py`, `system_notices.py`
(service + endpoint + schema), `upload_scanning.py`, and
`frontend/src/modules/onboarding/`) found exactly one real commit:
`dbe57bf61` ("security(onboarding): refuse /test/email once onboarding is
complete", 2026-10-20). No migration, no other feature-owned file changed
in this window.

**`dbe57bf61` re-verified by direct read, not taken on its own commit
message.** `POST /onboarding/test/email` (`verify_email_configuration`,
`onboarding.py:1713-1752`) opens an outbound SMTP connection to a
caller-chosen host/port and previously only called `validate_session` —
proof a session exists and has not idled out, not proof onboarding is
still in progress. Every sibling state-changing `/session/*` route (ONB-3,
ONB-9, ONB2-30-3) already refuses once `needs_onboarding()` is false;
this route did not, so a session minted before completion stayed usable as
an authenticated-adjacent SSRF/internal-port probe for up to
`SESSION_MAX_LIFETIME_HOURS` (24h) after setup actually finished. The fix
adds the identical `needs_onboarding()` check (`onboarding.py:1736-1747`)
**before** `test_smtp_connection_uniform` is called, confirmed by reading
the function body end-to-end: the check sits between `validate_session`
and the first line that touches `request.platform`/`request.config`, so no
network I/O happens on a completed install. The new structural test
(`tests/test_onboarding_test_email_completion_guard.py`) walks the AST of
`onboarding.py` and fails if any future mutating session route reaches
`validate_session` without also reaching `needs_onboarding()`/
`is_completed` through its own call graph — read in full, confirmed it
actually exercises `verify_email_configuration` (both the refused-after-
completion and still-runs-while-in-progress branches) and would have
caught this gap before it shipped. Not a security-review-flagged item in
any prior pass's findings file — it was found and fixed by regular
engineering work; this pass's job is confirming the fix is complete and
correct, which it is. **No new finding.**

**Standing findings re-verified unchanged, by direct read at current line
numbers (not re-cited from pass 7):**

- Duplicate `role.id` within one `/session/roles` payload still raises an
  unhandled `IntegrityError` → 500 — `save_session_roles`'s creation loop
  (`onboarding.py:2774-2850`) still has no dedup of `data.roles`' own `id`
  values against each other; `_check_submitted_positions` only checks a
  submitted id against the organization's _existing_ system roles. OPEN,
  unchanged.
- `POST /organization` (`onboarding.py:1370-1409`) still has only
  `except ValueError` around `service.create_organization(...)`, not the
  `except Exception` its twin `/session/organization` carries. Confirmed by
  reading the full try/except block. Cosmetic robustness gap, not a
  security finding — `safe_error_detail()`/production `DEBUG=false` still
  govern an uncaught exception's response either way. OPEN, unchanged.
- `ITTeamMemberRequest.email` (`onboarding.py:484`) is still `str`, not
  `EmailStr` — confirmed unchanged, intentionally loose to match
  `create_it_team_users`'s skip-if-invalid behavior. OPEN (by design),
  unchanged.

**Schema & migration:** no migration in this pass's window.
`validate_migrations.py --strict` — see gate below.

**Guard tests:** none added by this pass — `dbe57bf61`'s own structural
test (above) already closes the class for the next route; re-run and
confirmed passing in the scoped run below.

### Completion gate (pass 8)

| Check                                                                                                | Result                |
| ---------------------------------------------------------------------------------------------------- | --------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/`                                                          | ✅ 0 violations       |
| `python3.13 -m black --check app/ tests/ alembic/`                                                   | ✅ clean              |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                           | ✅ clean              |
| `python3.13 scripts/validate_migrations.py --strict`                                                 | ✅ single head, clean |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices"` | ✅ see Step 9 report  |
| `npm run typecheck` (frontend)                                                                       | ✅ 0 errors           |
| `npm run lint` (frontend, `--max-warnings 10`)                                                       | ✅ 0 errors           |

Findings doc for this pass is this section; no `KNOWN_LIMITATIONS.md` change
needed — nothing here is an owner-decision item, and the one existing
onboarding row that mentions `/test/email` (ONB-30-3, the SMTP-uniform-error
decision) is unrelated to this pass's finding and unchanged. Rotation row 30
→ ✅ (pending this PR's merge). Next: Feature 31 (Scheduled tasks) — unless a
later watchdog pass already advanced further; check `search_pull_requests`
fresh rather than trusting this note.

---

## Pass 7 (2026-10-17) — watchdog pickup, 0 fixed, 0 new findings

## Scope

Pass 6's baseline is PR #2996's head commit `16766f61`. This pass:

1. Read `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
   `docs/KNOWN_LIMITATIONS.md`'s onboarding rows, and all four prior findings
   files in full before reading any code. Every item those left open or
   flagged is re-verified below against current code.
2. `git diff --stat 16766f61..HEAD`, scoped to this feature's file list
   (20 files changed, +919/-160). The delta is substantive, not
   drive-by: a new required onboarding step (encryption-key custody
   confirmation), a malware-scan gate added to all three logo-upload call
   sites, a narrowed allowlist + priority clamp on the role/position editor
   (ONB-7), an absolute session-lifetime ceiling (ONB2-30-8), and uniform
   SMTP failure messages (ONB-30-3) — the last three already recorded in
   `KNOWN_LIMITATIONS.md` as owner decisions resolved 2026-10-11, independent
   engineering work, re-verified here against current code rather than taken
   on the doc's own say-so.
3. Read `onboarding.py`'s full diff hunks end-to-end (not a line-count
   sample) plus the two new routes in context; read `models/onboarding.py`'s
   new `EncryptionKeyCustody` class, `key_custody_service.py`,
   `system_notices.py` (service + endpoint + schema) in full, since none of
   that surface appears in any other feature's file list and Core
   Infrastructure (Feature 33) has not yet reached this rotation — the same
   "review it now, from whichever feature's diff surfaces it" rule the
   Integrations pass applied to Google Workspace.
4. `email_test_helper.py`, `template_service.py`, `org_template_registry.py`,
   `org_template_service.py`, `microsoft_oauth.py` diffed in full; the
   non-onboarding changes in the latter two (mypy annotation cleanup, a
   `resolve_outline` helper for the meetings/minutes module, a Microsoft
   Graph scope for the Workspace-provisioning integration) belong to other
   features already reviewed or in scope there, and are noted but not
   re-derived.
5. Frontend: `KeyCustody.tsx` read in full (new file, 178 L) since it is the
   UI for a new required step handling a security-sensitive confirmation.
   Every other changed frontend file in the diff was read at the changed
   lines; none introduces `window.confirm`/`dangerouslySetInnerHTML`/a
   client-side secret store, the four risk classes passes 3–6 established.

## Route inventory (26/26, 24 carried forward + 2 new)

All 24 routes pass 6 enumerated are unchanged in gate (re-confirmed by
reading `onboarding.py` end to end at each row; table not reproduced here —
see `ONB4-30-onboarding.md`'s table, still accurate). Two new:

| Method | Path                   | Auth dependency                        | Compensating control                                                                                                           |
| ------ | ---------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/session/key-custody` | `validate_session(require_csrf=False)` | read-only; returns only a fingerprint (HMAC, never the key) and a confirmation boolean/timestamp                               |
| POST   | `/session/key-custody` | `validate_session`                     | `needs_onboarding()`; requires the system owner to already exist; fingerprint must match the live key (409 otherwise); audited |

Both resolve `organization_id` the same way every other `/session/*` route
does — from `session.data["department"]["organization_id"]`, set only by
that same session's own earlier `/session/organization` (or `/organization`)
call, never a client-supplied parameter (XC-1/XC-3 n/a, same reasoning ONB-2
already established).

The authenticated counterpart (`GET`/`POST /system-notices/encryption-key-custody`,
plus `GET /system-notices`) is a separate router, gated on
`require_permission("settings.manage")` — the correct sensitivity tier for a
security confirmation (checklist dimension 2), not org-scoped because the
encryption key and its confirmation are installation-wide, not per-tenant (by
design: one server, one key, one row per key fingerprint).

28/28 routes across both surfaces accounted for; no route lost a
compensating control.

## Verified good ✅ (independently-landed fixes, re-confirmed against current code)

- **ONB-7 — role/position editor now allowlists `permissions` keys and
  clamps priority/`is_system`.** `_check_submitted_positions`
  (`onboarding.py:2614-2651`) rejects any `permissions` key outside
  `ONBOARDING_POSITION_EDITOR_MODULE_IDS` — confirmed that set excludes
  `users`, `audit`, and any wildcard module (`onboarding.py:108-110`:
  `ONBOARDING_CORE_MODULES` + `ONBOARDING_OFFERED_MODULES` + `positions` +
  `settings`; `services/onboarding.py:46-68` lists the members: training,
  inventory, medical_supplies, scheduling, apparatus, facilities,
  storefront, elections, minutes, reports, notifications, mobile,
  integrations, prospective_members — no admin-only or global-wildcard
  module), closing the "arbitrary string key → arbitrary `{key}.*` grant"
  shape the original finding described. `_stored_priority`
  (`onboarding.py:2680-2694`) ignores the client's priority for any
  registry-known slug and clamps anything client-defined to
  `_custom_priority_ceiling()` (one below `it_manager`'s own priority,
  `onboarding.py:2659-2666`). `is_system` is now `bool(registry_defaults)`
  (`onboarding.py:2863`) rather than the client's `is_custom` flag, so an
  invented slug can no longer be stored as an undeletable system row. The
  reserved-name check (`_check_submitted_positions`'s second half) also now
  runs **before** the existing non-system roles are deleted
  (`onboarding.py:2730-2749`: the read-and-check precedes the `delete`),
  closing a sequencing gap none of passes 1–6 flagged on its own: before
  this reordering, a submission that failed the (not-yet-existing) reserved-
  name check would still have already deleted the organization's prior
  custom roles. **What remains, matching the owner decision in
  `KNOWN_LIMITATIONS.md`:** a custom position still cannot be given its own
  priority or reuse of a built-in name — an intentional narrowing of what
  the editor can express, not a residual bug.
- **ONB2-30-8 — session TTL now has an absolute 24-hour ceiling.**
  `SESSION_MAX_LIFETIME_HOURS = 24` (`onboarding.py:670-679`);
  `_session_hard_expiry`/`_slid_expiry` (`onboarding.py:681-696`) cap both
  places that slide the expiry — `get_or_create_session`
  (`onboarding.py:816-824`) and `validate_session`
  (`onboarding.py:898-934`). `validate_session` now checks the hard ceiling
  **before** the sliding one and returns a distinct 401 message ("reached
  its 24-hour limit") so the two causes are distinguishable to the
  administrator, not just internally. A session past the ceiling is not an
  outage: `get_or_create_session` falls through to minting a fresh one, and
  `_rehydrate_department_org_id` (unchanged since ONB-9, pass 1) restores the
  one piece of state every later step depends on — `organization_id` — from
  the row the earlier session's `/organization` call already created in the
  database, not from the dead session's own JSON blob. The three read-only
  routes that still slide the expiry with `require_csrf=False`
  (`/system-info`, `/security-check`, `/database-check`) are bounded by the
  same ceiling now, closing the "poll forever on the session id alone" tail
  the original finding described. **Verified by direct read; this pass adds
  no code.**
- **ONB-30-3 — self-hosted SMTP test no longer differentiates
  connection-stage failures.** `test_smtp_connection_uniform`
  (`email_test_helper.py:88-125`) is now what `verify_email_configuration`
  calls for `platform in ("selfhosted", "other")`
  (`onboarding.py:1776-1779`), including on the endpoint's own `TimeoutError`
  branch (`onboarding.py:1790-1801`, not just the inner one
  `test_smtp_connection` itself raises). Traced every exception branch in
  `test_smtp_connection` (`email_test_helper.py:220-306`) against the
  wrapper's gate (`success or details.get("connected") or "host" not in
details`): `SMTPConnectError`, the generic `SMTPException` branch (refused /
  timed out / DNS failure, the three cases the original finding named by
  name), `ssl.SSLError` raised while establishing the implicit-TLS
  connection, and the outer `TimeoutError`/generic `Exception` handlers all
  return before `details["connected"]` is ever set, so all of them fall
  through to the one uniform message and detail shape. A response is only
  ever specific (auth failure, a TLS error during `STARTTLS`) once
  `details["connected"] = True` has been set, which in the `STARTTLS` branch
  requires a completed `server.ehlo()` round-trip — i.e., the target has
  already behaved like a real SMTP server, which is the condition the
  finding's own "Verified good" note on the three OAuth-based test paths
  used for the same distinction. **One residual, not a regression and not
  new:** in the implicit-SSL branch (`encryption: "ssl"`), `connected = True`
  is set immediately once the TLS handshake completes, before any SMTP
  command is sent — unchanged by this fix, present identically before it.
  With no credentials supplied, the function can therefore return
  `success=True, "SMTP connection successful"` for _any_ TLS-terminating
  service on the probed host:port, SMTP or not. This is weaker than the
  original finding (a single boolean — "a TLS service answered here" — not
  the four-way failure fingerprint the fix closes) and is inherent to a test
  whose entire purpose is confirming reachability, the same tradeoff the
  owner's 2026-10-11 decision already accepted for the SMTP-greeting case.
  Not re-flagged as a new, separate finding: same mechanism, same accepted
  tradeoff, no new attacker capability beyond what "the test can succeed"
  already implies. `KNOWN_LIMITATIONS.md`'s existing entry already names
  "a target that greets as SMTP is distinguishable from one that does not"
  as accepted; this is the same shape one layer earlier for the SSL
  variant and needs no separate row.
- **New: onboarding's three logo-upload call sites now pass through malware
  scanning before validation.** `/organization`, `/session/department`,
  `/session/organization` (`onboarding.py:1437-1438, 1844-1848, 2437-2440`)
  all call `scan_and_validate_logo` (`upload_scanning.py:102-121`) in place
  of the bare `validate_logo_image` prior passes reviewed. It decodes the
  base64 payload, runs it through `reject_if_malicious` (fails closed per
  `is_malware_scan_enabled()`/`MalwareScanUnavailable`, the same gate every
  other upload path in the app uses — `upload_scanning.py:30-67`) before
  falling through to the existing `validate_logo_image` re-encode, and
  silently defers to that function's own 400 on genuinely undecodable input
  rather than treating a decode failure as a bypass. `user=None` is correct
  here (no account exists yet pre-System-Owner); the audit row this records
  on a detection carries no user, matching every other pre-auth path in this
  feature. **Closes a gap no prior pass named**: onboarding was previously
  the one place in the app accepting a file (even a small base64 image) with
  no malware scan at all. **Verified good, no finding** — this is additive
  hardening already landed, not something this pass needed to fix.
- **New: the authenticated key-custody surface
  (`GET /system-notices`, `GET`/`POST /system-notices/encryption-key-custody`)**
  is permission-gated at `settings.manage` (`system_notices.py` endpoints,
  all three), the correct tier for a security confirmation (checklist
  dimension 2 — not a `.view` grant on sensitive state). Not org-scoped,
  correctly: the encryption key and `encryption_key_custody` are
  installation-wide (one key, one row per fingerprint), not per-tenant.
  `KeyCustodyConfirm.key_fingerprint` is pattern-constrained to
  `^[0-9a-f]{16}$` (`schemas/system_notices.py:31`), so the confirm endpoint
  cannot be used to store or reflect arbitrary text. `key_custody_service.confirm`
  re-reads the live fingerprint and raises `ValueError` → 409 if it no longer
  matches what the caller was shown (`key_custody_service.py:62-68`), so a
  key rotated between page-load and submit is never silently confirmed
  against the new key. The race between two concurrent confirmations is
  handled correctly: `db.begin_nested()` plus the table's own
  `uq_encryption_key_custody_key` unique constraint
  (`models/onboarding.py:178-180`), with the loser's `IntegrityError` caught
  and resolved by re-reading the winner's row rather than raising
  (`key_custody_service.py:80-88`) — the same read-after-conflict shape
  CLAUDE.md pitfall #27 asks for, applied correctly to a uniqueness
  conflict rather than a counting one. `current_key_fingerprint()`
  (`core/file_encryption.py:153-155`) returns a derived `key_id`, never the
  key itself — confirmed by reading `_current_kek()`'s key-derivation path.
  No password, key material, or `ENCRYPTION_KEY` value is ever present in
  any request or response this surface sends. **Verified good, no finding.**
- **Schema/migration for the above:** `20261009_1045_7e1a3c94d2b6` creates
  `encryption_key_custody` with `confirmed_by` as `ondelete="SET NULL"` +
  `nullable=True` (Pitfall #2 compliant), guards table existence before
  creating (Pitfall #26), and is a genuine migration, not `create_all`-only.
  `validate_migrations.py --strict`: 618 revisions, single head, clean (the
  head is from this watchdog session's own, unrelated merge-conflict fix on
  a different in-flight PR earlier today — `backend_onboarding` tables
  themselves are unaffected).
- **`DepartmentInfoRequest.name`'s bound widened from 3–100 to 2–255,
  matching `OrganizationSetupCreate.name`/the `organizations.name` column**
  (`onboarding.py:432-442`) — a correctness fix (the navigation step resends
  step 1's name, so the narrower range could refuse a name step 1 already
  accepted), not a security change; the new `strip_name` validator measures
  the length after trimming, so a padded 1-character name is still refused.
  `save_department_info` now deep-copies `session.data`
  (`onboarding.py:1845-1862`) before merging the department dict rather than
  replacing it outright, preserving `organization_id` other steps depend on
  and complying with Pitfall #12's deep-copy-before-nested-mutate rule.
  Both are in scope only because they sit in files this feature owns;
  neither is itself a finding.
- **Reset's raw `Table.delete()` calls became ORM-level `delete(Model)`
  with `execution_options(synchronize_session=False)`**
  (`onboarding.py:3065-3108`) — a SQLAlchemy 2.0-style modernization with the
  identical DDL/ordering/exception handling pass 1's ONB-1 established;
  re-confirmed the delete order (sessions → status → Location/Facility →
  user_positions → users → roles → organizations) and the
  `ProgrammingError`/`OperationalError`-only catch on the raw
  `user_positions` delete are both unchanged. No behavior difference.
- **`_merge_default_permissions`'s dedup rewrite** (`onboarding.py:2547-2551`,
  `dict.fromkeys` in place of a hand-rolled `seen` set) — same output, same
  order-preserving semantics; read side-by-side with the prior version to
  confirm no behavior change.
- **No LIKE/ILIKE, no CSV export, no new nested-JSON mutation without
  `copy.deepcopy`/`flag_modified`** in this pass's diff, beyond the
  `save_department_info` deep-copy already noted above. N/A / no violation.

## Findings

None. Every real change in this pass's diff is either already-landed,
independently-engineered hardening (verified above) or a correctness fix
with no security dimension. No new finding to fix or flag.

## Re-verification of prior findings (all hold, no regressions)

- **ONB-1 through ONB-6, ONB-9, ONB2-30-1 through ONB2-30-8 (now resolved,
  see above), ONB3-30-1 through ONB3-30-3, ONB4-30-1, ONB4-30-2** — all
  re-confirmed present and unregressed by direct read of every call site
  cited in `ONB4-30-onboarding.md`, each still at an equivalent or
  renumbered line after this pass's diff.
- **Duplicate `role.id` within one `/session/roles` payload still raises an
  unhandled `IntegrityError` → 500** — re-confirmed OPEN. No dedup of the
  submitted list's own `id` values anywhere in `save_session_roles`
  (`onboarding.py:2730-` through the creation loop); `_check_submitted_positions`
  only checks a custom position's id against _existing_ system roles, not
  against sibling entries in the same payload. Pre-existing, larger fix
  than a cap, unchanged from pass 6's assessment.
- **`POST /organization` still missing the `except Exception` its twin
  `/session/organization` has** — re-confirmed OPEN (`onboarding.py:1394`
  area: only `except ValueError`). Cosmetic robustness gap, not security —
  `safe_error_detail`/production `DEBUG=false` still govern an uncaught
  exception's response either way.
- **`ITTeamMemberRequest.email` is `str`, not `EmailStr`**
  (`onboarding.py:488`) — re-confirmed unchanged, intentionally loose to
  match `create_it_team_users`'s skip-if-invalid behavior.

## Schema & migration notes

One new migration this pass's window: `20261009_1045_7e1a3c94d2b6` (see
Verified good above). `onboarding_status`/`onboarding_sessions` unchanged
since pass 2. `validate_migrations.py --strict`: 618 revisions, single head
`1117b642643b`, clean.

## Guard tests added

None by this pass — every behavior change this pass reviewed already shipped
with its own guard test from the engineering work that made it (per
`KNOWN_LIMITATIONS.md`: `tests/test_onboarding_role_clamps.py`,
`tests/test_onboarding_session_lifetime_cap.py`,
`tests/test_onboarding_smtp_uniform_errors.py`), each spot-checked to exist
and pass in the scoped run below.

## Completion gate

| Check                                                                                                | Result                                         |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/`                                                          | ✅ 0 violations                                |
| `python3.13 -m black --check app/ tests/ alembic/`                                                   | ✅ clean (2,423 files unchanged)               |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                           | ✅ clean                                       |
| `python3.13 scripts/validate_migrations.py --strict`                                                 | ✅ 618 revisions, single head `1117b642643b`   |
| `pytest tests/ -q -k "onboard or org_template or template_service or key_custody or system_notices"` | ✅ 320 passed, 1 skipped (pywebpush, env-only) |
| `npm run typecheck` (frontend)                                                                       | ✅ 0 errors                                    |
| `npm run lint` (frontend, `--max-warnings 10`)                                                       | ✅ 0 errors, 0 warnings                        |
