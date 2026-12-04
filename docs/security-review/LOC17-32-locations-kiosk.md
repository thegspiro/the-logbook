# Security Review — Feature 32: Locations & Kiosk (pass 17)

**Prefix:** `LOC17` · **Iteration:** 32 (pass 17) · **Reviewed:** 2026-12-04

**Backend:** `app/api/v1/endpoints/locations.py` (8 routes), `app/services/location_service.py`, `app/services/location_display.py`, `app/api/public/display.py` (6 routes), `app/api/v1/endpoints/admin_hub.py` (3 routes), `app/services/admin_hub_service.py`, `app/models/location.py`, `app/models/admin_hub.py`, `app/schemas/location.py`, `app/schemas/admin_hub.py`, `app/services/guest_check_in_service.py`.
**Frontend:** `pages/LocationsPage.tsx`, `pages/RoomQRCodesPage.tsx`, `pages/LocationKioskPage.tsx`, `pages/RoomCheckInPage.tsx`, `components/admin/AdminHubFrame.tsx`, `pages/GuestCheckInPage.tsx`, `components/GuestEmailSignIn.tsx`.
**Migrations:** none touching this feature's tables since the baseline.

---

## Step 0

Confirmed fresh: no open `claude/security-review-*` PR
(`gh api repos/thegspiro/the-logbook/pulls?state=open` returns none with
that head-branch pattern — PR #4909, Feature 31/Scheduled tasks pass 17,
merged). `PROGRESS.md` row 32 is the first `⬜` in the corrected table.

## Scope and method

Loaded, in order: `docs/security-review/CHECKLIST.md`,
`docs/security-review/SEC-00-cross-cutting-baseline.md`, and
`LOC16-32-locations-kiosk.md` (pass 16) in full, plus the sibling
`docs/app-review/locations-kiosk.md` (app-review track). Every item either
track left open was re-verified at its current location, not re-derived.

**Baseline and delta, confirmed by diff.** Pass 16's own merge commit is
`fcb6839c` (PR #4831, "security(locations-kiosk): pass 16 — 0 fixed, 0 new
findings"). `git diff fcb6839c..origin/main` restricted to every file in
this feature's full declared scope (all 11 backend files and all 7
frontend files listed above) returns **zero diff** — confirmed both by a
pathspec-scoped `git diff --stat` and by a repo-wide `git diff --stat`
grepped for every in-scope filename/basename, which also matched nothing.
563 commits landed on `main` since this baseline (the rotation's farthest-
behind feature, consistent with row 32 having sat at `⬜` throughout this
lap while 27–31 advanced), none touching this feature's files.

**Route re-enumeration, independent of pass 16's count.** Fresh `ast.walk`
over each endpoint file's decorators: `locations.py` 8, `admin_hub.py` 3,
`display.py` 6 — **17/17, unchanged**.

## Route inventory

Reproduced from pass 16 and independently re-confirmed by reading
`locations.py`, `display.py` and `admin_hub.py` in full — unchanged, so the
table is accurate without needing to be restated row-by-row here. See
`LOC16-32-locations-kiosk.md`'s own table for the full 17-row inventory;
every auth dependency, permission string and org-scoping note there matches
the current, byte-identical source.

## Verified good ✅

- **Zero diff across all 18 declared scope files** since the pass-16
  baseline, confirmed by pathspec-scoped diff and by a repo-wide grep for
  every in-scope name — the farthest-behind feature in the rotation, so
  this re-verification covers more elapsed commits (563) than any other
  recent pass without finding a touch.
- **17/17 routes, re-derived by fresh AST walk**, not trusted from pass
  16's number.
- **All seven checklist dimensions hold unchanged** — re-read directly
  rather than re-derived, since a diff showing "nothing changed" still
  needs the source read to confirm the previous pass's claims are still
  true of it: public `display.py` routes rate-limited before any DB work
  and uniformly 404/400 on every guest-lookup failure mode (no enumeration
  oracle); `locations.manage_nfc_tags` kept distinct from
  `locations.edit`/`.manage` for the one unattended-write action
  (badge-check-in); every by-id location query org-scoped via
  `current_user.organization_id`, the public kiosk paths resolving org
  from the display code itself rather than anything client-supplied.
- **LOC-40/LOC-41/LOC8-2 (pass-13 fixes) remain in place** — `location_display.py`
  is still the single display builder for both endpoints,
  `uq_locations_org_name_building` still backs `building_key`, and the
  `_RESTRICTING_LOCATION_REFERENCES` set and its six
  `ondelete="RESTRICT"` FKs are unchanged.

## Findings

No new findings this pass. Two carried-forward items re-verified at their
current location:

### LOC10-2 — LOW — Test fixture bypasses the encrypted-column bind path with a raw `text()` INSERT — OPEN (carried forward, unchanged)

**What:** `tests/test_guest_email_first_sign_in.py`'s `_member()` fixture
(and its sibling `_other_org()`) still build a `users`/`organizations` row
with a raw `INSERT ... text()` statement rather than through the ORM, so
the `EncryptedText`/`EncryptedEnum` bind-param path those columns use in
production is never exercised by this test file.
**Where:** `backend/tests/test_guest_email_first_sign_in.py:353-383`
(re-read this pass; line numbers and statement text unchanged from LOC10-2's
original recording).
**Failure scenario:** unchanged — a regression in the encryption bind path
itself would not be caught by this file's own fixtures, though it would
still be caught by the dedicated encryption test suite elsewhere in the
repo.
**Impact:** low — a test-suite blind spot, not a runtime defect.
**Why still open:** unchanged assessment from passes 15/16 — this is a
test-fixture-convention decision (whether every fixture in the repo must
route through the ORM's encrypted-column path, or whether a raw insert is
acceptable for fixtures that don't exercise encryption themselves), not a
one-line fix this iteration should make unilaterally.

### LOC10-4 — LOW — Duplicate-application log line named the raw applicant email — ✅ FIXED (elsewhere, since pass 16; re-verified)

**What:** pass 16 (and 15, 14) recorded this as open at
`membership_pipeline_service.py:1937`, logging the raw applicant email by
f-string in `MembershipPipelineService.create_prospect`'s duplicate-
detection branch.
**Where:** `backend/app/services/membership_pipeline_service.py:1930-1942`.
**Re-verification, not re-derivation:** read the current function body
directly. It no longer logs the email at all — the log call is now
`logger.info("Duplicate application in org {} — returning existing
prospect {}", organization_id, existing.id)`, with a comment ("The
prospect's id, not the applicant's address (pitfall #33)") stating the
intent. Traced to the commit that fixed it: `156a4430` ("fix(app-review):
B13 forms pass 7 — 9 fixes, 4 flagged", finding `FORM2-30`, merged
2026-12-01) — a different track's pass, landed after LOC16's baseline and
before this one, fixing a finding this feature's own rotation had flagged
but correctly left to the owning area.
**Disposition:** FIXED, by a different review track, outside this
iteration's own commit. Recorded here so the next Locations & Kiosk pass
does not keep re-flagging a closed item — this feature's own files never
owned the defect, only the (now-stale) cross-reference to it.

## Note on a stale app-review finding (not corrected here — different track)

Unchanged from passes 14–16: `docs/app-review/locations-kiosk.md`'s `LOC-41`
entry predates pass 13's fix and remains stale. Left for the app-review
rotation to close on its own cadence — outside this track's scope to edit
another track's findings file.

## Schema & migration notes

- `scripts/validate_migrations.py --strict` — 857 revisions, single head
  `f4a8c2e6b9d1`.
- No migration since pass 16 touches a `locations`/`admin_hub` table or
  column.
- `ondelete="SET NULL"` columns pointing at `locations.id` remain
  `nullable=True` — unchanged (no diff touches `models/location.py` or the
  referencing models).

## Guard tests added

None this pass — no code behavior in this feature's own scope changed.
LOC10-4's guard (`FORM2-30`'s own test, added by the commit that fixed it)
belongs to that commit's own track, not here. The existing guard suites
from prior passes (`test_location_display_builder.py`,
`test_location_name_uniqueness.py`, `test_location_name_unique_migration.py`,
`test_delete_reference_guards.py::TestTrainingMeetingsAndRequestsKeepTheirLocation`,
`test_location_restrict_references.py`) all re-ran and passed as part of
this pass's scoped suite below.

## Completion gate

| Check                                                                                                                                                        | Result                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                               | ✅ 0 violations                                     |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1, CI-pinned)                                                                                      | ✅ clean, 3678 files unchanged                      |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2, CI-pinned)                                                                                   | ✅ clean                                            |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                         | ✅ single head (`f4a8c2e6b9d1`), 857 revisions      |
| Route re-enumeration (fresh `ast.walk` over all 3 endpoint files)                                                                                            | ✅ 17/17, unchanged from pass 16                    |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                         | ✅ 348 routes, 0 errors/warnings                    |
| Scoped `pytest -k "location or admin_hub or guest_check_in or public_display or guest_email_first or display or double_credit or training_credit_duplicate"` | ✅ 781 passed, 1 pre-existing environment-only skip |
| `cd frontend && npm run typecheck`                                                                                                                           | ✅ 0 errors                                         |
| `cd frontend && npm run lint`                                                                                                                                | ✅ 0 errors/warnings (exit code 0)                  |
| Relevant vitest (`LocationsPage`, `RoomQRCodesPage`, `LocationKioskPage`, `RoomCheckInPage`, `AdminHubFrame`, `GuestCheckInPage`, `GuestEmailSignIn`)        | ✅ 106 passed (6 files)                             |

**Summary: 0 fixed (in this feature's own scope), 0 new findings, 1 item
reclassified from OPEN to FIXED on re-verification** (LOC10-4, closed by a
different track's commit). Every file in this feature's declared scope is
byte-identical to the pass-16 baseline across 563 intervening commits;
this pass's contribution is independent re-verification plus the LOC10-4
status correction.
