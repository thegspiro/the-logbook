# Security Review — Feature 32: Locations & Kiosk (pass 19)

**Prefix:** `LOC19` · **Iteration:** 32 (pass 19) · **Reviewed:** 2026-12-17

**Backend:** `app/api/v1/endpoints/locations.py` (8 routes), `app/services/location_service.py`, `app/services/location_display.py`, `app/api/public/display.py` (6 routes), `app/api/v1/endpoints/admin_hub.py` (3 routes), `app/services/admin_hub_service.py`, `app/models/location.py`, `app/models/admin_hub.py`, `app/schemas/location.py`, `app/schemas/admin_hub.py`, `app/services/guest_check_in_service.py`.
**Frontend:** `pages/LocationsPage.tsx`, `pages/RoomQRCodesPage.tsx`, `pages/LocationKioskPage.tsx`, `pages/RoomCheckInPage.tsx`, `components/admin/AdminHubFrame.tsx`, `pages/GuestCheckInPage.tsx`, `components/GuestEmailSignIn.tsx`.
**Migrations:** none touching this feature's tables since the baseline.

---

## Step 0

Confirmed fresh against live GitHub: `gh api repos/thegspiro/the-logbook/pulls?state=open&per_page=100` returned zero PRs with a `claude/security-review-*` head branch (7 open PRs total, unrelated), both at dispatch time and again immediately before opening this pass's own PR. PR #5406 (Feature 31, Scheduled tasks, pass 19) had merged into `main` as `d19c9f513`. Row 32 (Locations & kiosk) confirmed as the next `⬜` row in `PROGRESS.md`'s rotation table on a freshly fetched `origin/main` (head `d19c9f513`, already checked out in this worktree).

This iteration is a **watchdog pickup**: the dedicated loop session for this rotation (`session_011T1ZyyLrD5HagusgK9uDw2`) remained unreachable, consistent with every prior pickup recorded in this log.

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`, `docs/security-review/SEC-00-cross-cutting-baseline.md`, and `LOC18-32-locations-kiosk.md` (pass 18) in full, plus the sibling `docs/app-review/locations-kiosk.md` (app-review track, pass 4). Every item either track left open was re-verified at its current location, not re-derived.

**Baseline and delta, confirmed by diff.** Pass 18's own merge commit is `fc51d5648` (PR #5066, "security(locations-kiosk): 0 fixes, 0 flagged (pass 18)"). `git diff fc51d5648..origin/main` restricted to every file in this feature's full declared scope (all 11 backend files and all 7 frontend files listed above) found a real diff this pass in two files:

- `backend/app/services/admin_hub_service.py` (+43/−32): two of its metric resolvers changed, independently of this rotation. `_training_avg_hours` now excludes exempt members from both the numerator and denominator of the average-hours percentage and joins `TrainingRecord` to `User` rather than summing every record in the org (owner decision 2026-12-15 — a correctness fix to what the metric counts, not an authorization or scoping change: the join still carries `TrainingRecord.organization_id == ctx.organization_id` alongside the `User.organization_id == ctx.organization_id` criterion already in `graded`). `_training_attention`'s expired-certification count gained two filters, `not_renewed()` and `held_by_current_member(ctx.organization_id)` — both pre-existing, already-org-scoped helpers from `app/utils/certification_currency.py` (`held_by_current_member` takes `organization_id` as an explicit parameter and subqueries `User` filtered on it plus `ACTIVE_ACCOUNT_STATUSES`, the CLAUDE.md Pitfall #32 helper). `_below_par_criteria` (a plain `InventoryItem` query) was replaced by `_below_par_on_hand`, which calls the existing, already-reviewed `InventoryService.get_low_stock_items_for_alerts(ctx.organization_id, exclude_item_types=MEDICAL_ITEM_TYPES)` — org-scoped via its own `organization_id` parameter, unchanged by this diff. No query in the diff drops an org filter; two gain one via a helper that already carried it. Read in full; no finding.
- `frontend/src/components/admin/AdminHubFrame.tsx` (+1/−1): removed a duplicate top padding (`pt-6 sm:pt-8`) from the hub's body wrapper, per the comment already in the file describing the double-padding bug. Pure layout, no data or authorization surface. No finding.

Everything else in scope — `locations.py`, `admin_hub.py`, `display.py`, `location_service.py`, `location_display.py`, both model files, both schema files, `guest_check_in_service.py`, and the remaining 6 frontend files — is byte-identical to the pass-18 baseline (`git diff --stat` empty for each, checked individually).

**Route re-enumeration, independent of pass 18's count.** Fresh `ast.walk` over each endpoint file's decorators: `locations.py` 8, `admin_hub.py` 3, `display.py` 6 — **17/17, unchanged**.

## Route inventory

Reproduced from pass 18 and independently re-confirmed by reading `locations.py`, `display.py` and `admin_hub.py` in full this pass — unchanged, so the table is accurate without needing to be restated row-by-row here. See `LOC17-32-locations-kiosk.md`'s own table (itself reproduced from `LOC16`) for the full 17-row inventory; every auth dependency, permission string and org-scoping note there matches the current, still-byte-identical source.

## Verified good ✅

- **Only two files in scope carry any diff since the pass-18 baseline**, confirmed by pathspec-scoped diff per file; both reviewed in full above and neither touches auth, permissions, tenant scoping or data exposure.
- **17/17 routes, re-derived by fresh AST walk**, not trusted from pass 18's number.
- **All seven checklist dimensions re-read directly against current source** (not merely diffed), this pass reading `locations.py`, `display.py`, `location_service.py`, `location_display.py`, `guest_check_in_service.py`, `models/location.py`, `models/admin_hub.py`, `schemas/location.py` and `schemas/admin_hub.py` in full rather than trusting the prior write-up's summary:
  - `display.py`'s five rate limiters (`_rate_limit_display`, `_rate_limit_guest_check_in`, `_rate_limit_guest_lookup`, `_rate_limit_badge_tap_ip`, `_rate_limit_badge_tap_room`) all run as a route `dependencies=[Depends(...)]`, before the handler body.
  - Every guest-lookup/guest-confirm failure path (unknown email, a member's own address, expired/mismatched token) answers an identical 404/400 shape — no enumeration oracle.
  - `_resolve_guest_event` resolves the organization from the location's own display code, never from the request, and checks `Event.location_id == location.id` so a leaked display code cannot be replayed against a different room's event.
  - `locations.py`'s five mutating routes each filter `organization_id == current_user.organization_id` through `LocationService`; `create_location` and `update_location`'s `facility_id` FK both go through `assert_in_org` (XC-1); `locations.manage_nfc_tags` remains its own grant distinct from `.edit`/`.manage`.
  - `admin_hub.py`'s `_require_module_access` answers an identical 404 for an unknown module and a forbidden one; the three routes are intentionally gated only on sign-in at the route level (listed in `tests/permissionless_route_baseline.txt`), with the module's own manage permission enforced inside the handler body, matching the file's own documented design.
  - `get_location_by_display_code` requires both `Location.is_active.is_(True)` and `Organization.active.is_(True)` — a deactivated department's kiosk URL stops serving.
  - `can_view_kiosk_display_codes` still gates `display_code` exposure in list/detail responses to `locations.manage`/`facilities.manage`/`locations.edit` only.
  - `location_service.py`'s `_name_taken`/`available_location_name`/`save_system_named_location` race-handling (LOC-34/LOC-41's fix), `location_reference_count`'s deliberately-unscoped FK count (CLAUDE.md #14a parent-resolution shape), and the `for_booking` locking read in `check_overlapping_events` (Pitfall #27) are all unchanged.
  - `guest_check_in_service.py`'s locking reads (`_lock_event`, the `with_for_update()` on `_find_existing_attendee` and `link_prospect_to_event`'s savepoint recheck), the confirm-token's bound claims (`evt`, `loc`, `org`), and the member/not-found collapse in `lookup_guest` are all unchanged; the two `RecruitmentPausedError` call sites added since pass 18 (`_link_prospect`, `open_prospect_for_staff_entry`) both receive `organization_id` as an explicit parameter from an already-org-scoped caller.
- **LOC-40/LOC-41/LOC8-2 (pass-13 fixes) remain in place** — `location_display.py` is still the single display builder for both the public and authenticated endpoints, `uq_locations_org_name_building` still backs `building_key`, and the `_RESTRICTING_LOCATION_REFERENCES` set and its six `ondelete="RESTRICT"` FKs are unchanged. `ondelete="SET NULL"` FKs (`facility_id`, `facility_room_id`) remain `nullable=True`.
- **`admin_hub_service.py`'s own `_members_active` account-status exception remains the sole entry in `tests/test_account_status_gates.py`'s `ALLOWED` list**, unchanged by this pass's diff (which touched different functions in the same file) — re-confirmed by grep rather than assumed.

## Findings

No new findings this pass. One carried-forward item re-verified at its current location (shifted line numbers only); one re-confirmed closed.

### LOC10-2 — LOW — Test fixture bypasses the encrypted-column bind path with a raw `text()` INSERT — OPEN (carried forward, unchanged)

**What:** `tests/test_guest_email_first_sign_in.py`'s `_member()` fixture (and its sibling `_other_org()`) still build a `users`/`organizations` row with a raw `INSERT ... text()` statement rather than through the ORM, so the `EncryptedText`/`EncryptedEnum` bind-param path those columns use in production is never exercised by this test file.
**Where:** `backend/tests/test_guest_email_first_sign_in.py` (same lines as pass 18 — file untouched this pass).
**Failure scenario:** unchanged — a regression in the encryption bind path itself would not be caught by this file's own fixtures, though it would still be caught by the dedicated encryption test suite elsewhere in the repo.
**Impact:** low — a test-suite blind spot, not a runtime defect.
**Why still open:** unchanged assessment from passes 15–18 — a test-fixture-convention decision, not a one-line fix this iteration should make unilaterally.

### LOC10-4 — LOW — Duplicate-application log line named the raw applicant email — ✅ FIXED (elsewhere, re-confirmed still fixed)

Re-confirmed this pass: `membership_pipeline_service.py`'s `create_prospect` duplicate-detection branch still logs only `organization_id` and `existing.id`, never the applicant's email. Fixed by commit `156a4430` before pass 17; no regression since. No further action.

## Note on a stale app-review finding (not corrected here — different track)

Unchanged from passes 14–18: `docs/app-review/locations-kiosk.md`'s `LOC-41` entry predates pass 13's fix and remains stale, and its `LOC-3` entry ("`GET /locations/{id}/display` has no consumer") is unchanged and out of this track's scope to edit. Left for the app-review rotation to close on its own cadence.

## Schema & migration notes

- `scripts/validate_migrations.py --strict` — 919 revisions, single head `7ae174f4c2a9`.
- No migration since pass 18 touches a `locations`/`admin_hub` table or column.
- `ondelete="SET NULL"` columns pointing at `locations.id` remain `nullable=True` — unchanged (no diff touches `models/location.py` or the referencing models).

## Guard tests added

None this pass — neither of the two files with real diff needed a security fix; both are already covered by existing suites (`test_admin_hub_db.py`, `test_admin_hub_metrics.py`) that ran clean against the change. The existing guard suites from prior passes (`test_location_display_builder.py`, `test_location_name_uniqueness.py`, `test_location_name_unique_migration.py`, `test_delete_reference_guards.py::TestTrainingMeetingsAndRequestsKeepTheirLocation`, `test_location_restrict_references.py`) all re-ran and passed as part of this pass's scoped suite below.

## Completion gate

| Check                                                                                                                             | Result                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/` (7.5.0)                                                                                  | ✅ 0 violations                                                  |
| `python3 -m black --check app/ tests/ alembic/` (26.12.0)                                                                         | ✅ clean, 4066 files unchanged                                   |
| `python3 -m isort --check-only app/ tests/ alembic/` (9.0.2)                                                                      | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                 | ✅ single head (`7ae174f4c2a9`), 919 revisions                   |
| Route re-enumeration (fresh `ast.walk` over all 3 endpoint files)                                                                 | ✅ 17/17, unchanged from pass 18                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                 | ✅ 365 routes, 0 errors/warnings                                 |
| Scoped `pytest tests/ -q -k "location or kiosk or display or admin_hub"`                                                          | ✅ 771 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                                                     | ✅ 0 errors/warnings                                             |
| Relevant vitest (`LocationsPage`, `RoomQRCodesPage`, `LocationKioskPage`, `RoomCheckInPage`, `AdminHubFrame`, `GuestCheckInPage`) | ✅ 107 passed (6 files)                                          |

The worktree's sandbox database was behind the migration head (`5999bec5c672` against `7ae174f4c2a9`) and was upgraded with `alembic upgrade head` before the scoped pytest run above; the `node_modules` tree was missing entirely and restored with `npm ci` (never `npm install`, per CLAUDE.md) before the frontend checks.

**Summary: 0 fixed (in this feature's own scope), 0 new findings, 1 item re-confirmed still correctly fixed** (LOC10-4). Only two files in this feature's declared scope carry any diff since the pass-18 baseline, both independently landed by other work (an owner-decided compliance-metric correctness fix and a layout de-duplication) and both reviewed to carry no security regression; this pass's own contribution is independent re-verification of the unchanged files plus confirmation that the two changed files are safe.
