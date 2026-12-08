# Security Review — Feature 32: Locations & Kiosk (pass 18)

**Prefix:** `LOC18` · **Iteration:** 32 (pass 18) · **Reviewed:** 2026-12-08

**Backend:** `app/api/v1/endpoints/locations.py` (8 routes), `app/services/location_service.py`, `app/services/location_display.py`, `app/api/public/display.py` (6 routes), `app/api/v1/endpoints/admin_hub.py` (3 routes), `app/services/admin_hub_service.py`, `app/models/location.py`, `app/models/admin_hub.py`, `app/schemas/location.py`, `app/schemas/admin_hub.py`, `app/services/guest_check_in_service.py`.
**Frontend:** `pages/LocationsPage.tsx`, `pages/RoomQRCodesPage.tsx`, `pages/LocationKioskPage.tsx`, `pages/RoomCheckInPage.tsx`, `components/admin/AdminHubFrame.tsx`, `pages/GuestCheckInPage.tsx`, `components/GuestEmailSignIn.tsx`.
**Migrations:** none touching this feature's tables since the baseline.

---

## Step 0

Confirmed fresh, twice: no open `claude/security-review-*` PR
(`gh api repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100`
returns none with that head-branch pattern) — once before starting this
pass, and again immediately before opening this pass's own PR. PR #5065
(Feature 31, Scheduled tasks, pass 18) had merged into `main` roughly 40
minutes before this pass started. Row 32 (Locations & kiosk) confirmed as
the next `⬜` row in `PROGRESS.md`'s rotation table on a freshly
fast-forwarded `origin/main` (head `2fe9f9f83d8`).

This iteration is a **watchdog pickup**: the dedicated loop session for this
rotation (`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable via
`ListAgents` ("No reachable agents").

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and
`LOC17-32-locations-kiosk.md` (pass 17) in full, plus the sibling
`docs/app-review/locations-kiosk.md` (app-review track). Every item either
track left open was re-verified at its current location, not re-derived.

**Baseline and delta, confirmed by diff.** Pass 17's own merge commit is
`e89c36e82` (PR #4910, "security(locations-kiosk): pass 17 — 0 fixed, 0 new
findings"). `git diff e89c36e82..origin/main` restricted to every file in
this feature's full declared scope (all 11 backend files and all 7 frontend
files listed above) found a real diff this pass — unlike pass 17's own
zero-diff baseline — in two files:

- `backend/app/services/guest_check_in_service.py` (+17 lines): `check_in_guest`
  and `lookup_guest` now catch/check `RecruitmentPausedError` /
  `RecruitmentPauseService(self.db).closed_to_new_applicants(organization_id)`
  and return `(None, False)` instead of letting the pipeline raise when
  recruitment is paused. Independently landed by the recruitment-pause
  feature (Feature 08, Membership pipeline), not by this rotation.
  `closed_to_new_applicants` takes `organization_id` as a parameter and the
  call site passes `organization_id` (the location's own org, resolved from
  the display code) — org-scoped, no new finding.
- `frontend/src/pages/LocationsPage.tsx` (+17/−7 lines, plus 24 new lines in
  `LocationsPage.test.tsx`): the "Other Locations" bucket is now grouped per
  building name instead of a single flat `__other__` list. Pure display
  grouping logic over data the page already had authorization to show
  (locations already scoped to `current_user.organization_id` by the
  `GET /locations` the page calls); no new data exposed, no new endpoint
  call. No finding.

Everything else in scope — `locations.py`, `admin_hub.py`, `display.py`,
`location_service.py`, `location_display.py`, `admin_hub_service.py`, both
model files, both schema files, and the remaining 6 frontend files — is
byte-identical to the pass-17 baseline.

**Route re-enumeration, independent of pass 17's count.** Fresh `ast.walk`
over each endpoint file's decorators: `locations.py` 8, `admin_hub.py` 3,
`display.py` 6 — **17/17, unchanged**.

## Route inventory

Reproduced from pass 17 and independently re-confirmed by reading
`locations.py`, `display.py` and `admin_hub.py` in full this pass — unchanged,
so the table is accurate without needing to be restated row-by-row here. See
`LOC17-32-locations-kiosk.md`'s own table (itself reproduced from `LOC16`) for
the full 17-row inventory; every auth dependency, permission string and
org-scoping note there matches the current, still-byte-identical source.

## Verified good ✅

- **Only two files in scope carry any diff since the pass-17 baseline**,
  confirmed by pathspec-scoped diff and by a repo-wide grep for every in-scope
  name; both reviewed in full above and neither touches auth, permissions,
  tenant scoping or data exposure.
- **17/17 routes, re-derived by fresh AST walk**, not trusted from pass 17's
  number.
- **All seven checklist dimensions re-read directly against current source**
  (not merely diffed): `display.py`'s five rate limiters (`_rate_limit_display`,
  `_rate_limit_guest_check_in`, `_rate_limit_guest_lookup`,
  `_rate_limit_badge_tap_ip`, `_rate_limit_badge_tap_room`) all run as a route
  `dependencies=[Depends(...)]` — i.e. before the handler body, not inside it
  — and every guest-lookup/guest-confirm failure path (unknown email, a
  member's own address, expired/mismatched token) answers the identical
  404/400 shape, so there is still no enumeration oracle; `_resolve_guest_event`
  still resolves the organization from the location's own display code rather
  than anything client-supplied, and still checks `Event.location_id ==
location.id` so one leaked display code cannot be replayed against a
  different room's event; `locations.py`'s five mutating routes each filter
  `organization_id == current_user.organization_id` through
  `LocationService`, `locations.manage_nfc_tags` remains its own grant
  distinct from `.edit`/`.manage` for the one unattended-write action
  (badge-check-in), and `admin_hub.py`'s `_require_module_access` answers an
  identical 404 for an unknown module and a forbidden one.
- **LOC-40/LOC-41/LOC8-2 (pass-13 fixes) remain in place** — `location_display.py`
  is still the single display builder for both the public and authenticated
  endpoints, `uq_locations_org_name_building` still backs `building_key`, and
  the `_RESTRICTING_LOCATION_REFERENCES` set and its six
  `ondelete="RESTRICT"` FKs are unchanged.

## Findings

No new findings this pass. One carried-forward item re-verified at its
current location (shifted line numbers only); one re-confirmed closed.

### LOC10-2 — LOW — Test fixture bypasses the encrypted-column bind path with a raw `text()` INSERT — OPEN (carried forward, unchanged)

**What:** `tests/test_guest_email_first_sign_in.py`'s `_member()` fixture
(and its sibling `_other_org()`) still build a `users`/`organizations` row
with a raw `INSERT ... text()` statement rather than through the ORM, so the
`EncryptedText`/`EncryptedEnum` bind-param path those columns use in
production is never exercised by this test file.
**Where:** `backend/tests/test_guest_email_first_sign_in.py:425-474` (shifted
from pass 17's 353-383 by unrelated additions earlier in the file; statement
text itself unchanged).
**Failure scenario:** unchanged — a regression in the encryption bind path
itself would not be caught by this file's own fixtures, though it would still
be caught by the dedicated encryption test suite elsewhere in the repo.
**Impact:** low — a test-suite blind spot, not a runtime defect.
**Why still open:** unchanged assessment from passes 15–17 — a
test-fixture-convention decision, not a one-line fix this iteration should
make unilaterally.

### LOC10-4 — LOW — Duplicate-application log line named the raw applicant email — ✅ FIXED (elsewhere, re-confirmed still fixed)

Re-confirmed this pass: `membership_pipeline_service.py`'s
`create_prospect` duplicate-detection branch still logs only
`organization_id` and `existing.id`, never the applicant's email. Fixed by
commit `156a4430` before pass 17; no regression since. No further action.

## Note on a stale app-review finding (not corrected here — different track)

Unchanged from passes 14–17: `docs/app-review/locations-kiosk.md`'s `LOC-41`
entry predates pass 13's fix and remains stale, and its `LOC-3` entry ("`GET
/locations/{id}/display` has no consumer") is unchanged and out of this
track's scope to edit. Left for the app-review rotation to close on its own
cadence.

## Schema & migration notes

- `scripts/validate_migrations.py --strict` — 871 revisions, single head
  `face10790cf7`.
- No migration since pass 17 touches a `locations`/`admin_hub` table or
  column.
- `ondelete="SET NULL"` columns pointing at `locations.id` remain
  `nullable=True` — unchanged (no diff touches `models/location.py` or the
  referencing models).

## Guard tests added

None this pass — neither of the two files with real diff needed a security
fix. `LocationsPage.test.tsx`'s own 24 new lines are that feature's own
guard, added by the commit that changed the grouping logic, not by this
pass. The existing guard suites from prior passes
(`test_location_display_builder.py`, `test_location_name_uniqueness.py`,
`test_location_name_unique_migration.py`,
`test_delete_reference_guards.py::TestTrainingMeetingsAndRequestsKeepTheirLocation`,
`test_location_restrict_references.py`) all re-ran and passed as part of
this pass's scoped suite below.

## Completion gate

| Check                                                                                                                             | Result                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1)                                                                               | ✅ 0 violations                                                  |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1)                                                                      | ✅ clean, 3767 files unchanged                                   |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2)                                                                   | ✅ clean                                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                              | ✅ single head (`face10790cf7`), 871 revisions                   |
| Route re-enumeration (fresh `ast.walk` over all 3 endpoint files)                                                                 | ✅ 17/17, unchanged from pass 17                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                 | ✅ 355 routes, 0 errors/warnings                                 |
| Scoped `pytest -k "location or kiosk or display or admin_hub"`                                                                    | ✅ 763 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                                                     | ✅ 0 errors/warnings                                             |
| Relevant vitest (`LocationsPage`, `RoomQRCodesPage`, `LocationKioskPage`, `RoomCheckInPage`, `AdminHubFrame`, `GuestCheckInPage`) | ✅ 107 passed (6 files)                                          |

**Summary: 0 fixed (in this feature's own scope), 0 new findings, 1 item
re-confirmed still correctly fixed** (LOC10-4). Only two files in this
feature's declared scope carry any diff since the pass-17 baseline, both
independently landed by other work and both reviewed to carry no security
regression; this pass's own contribution is independent re-verification of
the unchanged files plus confirmation that the two changed files are safe.
