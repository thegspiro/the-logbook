# Security Review — Feature 32: Locations & Kiosk (pass 16)

**Prefix:** `LOC16` · **Iteration:** 32 · **Reviewed:** 2026-11-30 · **PR:** (this PR)

**Backend:** `app/api/v1/endpoints/locations.py` (8 routes), `app/services/location_service.py`, `app/services/location_display.py`, `app/api/public/display.py` (6 routes), `app/api/v1/endpoints/admin_hub.py` (3 routes), `app/services/admin_hub_service.py`, `app/models/location.py`, `app/models/admin_hub.py`, `app/schemas/location.py`, `app/schemas/admin_hub.py`, `app/services/guest_check_in_service.py`.
**Frontend:** `pages/LocationsPage.tsx`, `pages/RoomQRCodesPage.tsx`, `pages/LocationKioskPage.tsx`, `pages/RoomCheckInPage.tsx`, `components/admin/AdminHubFrame.tsx`, `pages/GuestCheckInPage.tsx`, `components/GuestEmailSignIn.tsx`.
**Migrations:** none touching this feature's tables in this window.

This cloud session picked up the rotation per its own task instructions: Step
0 (no open security-review PR — confirmed, and already recorded by this
branch's own prior commit) and Step 1 (Feature 32, Locations & kiosk, already
flipped to `🔄` in `PROGRESS.md` by a prior commit on this branch,
`fcea0fd392`) were both done before this review began.

---

## Scope

Pass 15's baseline is PR #4709, merge commit `8b8febfbf2`. `git diff
8b8febfbf2..HEAD` on every file in this feature's declared scope:

```
frontend/src/components/admin/AdminHubFrame.tsx | 5 +++++
1 file changed, 5 insertions(+)
```

Every backend file in scope (`locations.py`, `display.py`, `admin_hub.py`,
`location_service.py`, `location_display.py`, `guest_check_in_service.py`,
`models/location.py`, `models/admin_hub.py`, `schemas/location.py`,
`schemas/admin_hub.py`) is byte-identical to pass 15 — confirmed both by an
empty `git diff` and by reading `locations.py`, `display.py` and
`admin_hub.py` directly end-to-end rather than trusting the diff alone.
Every other declared frontend file (`LocationsPage.tsx`,
`RoomQRCodesPage.tsx`, `LocationKioskPage.tsx`, `RoomCheckInPage.tsx`,
`GuestCheckInPage.tsx`, `GuestEmailSignIn.tsx`) is also byte-identical.

Every route re-enumerated directly from each endpoint file's `@router.<verb>`
decorators (not trusted from pass 15's table): **17/17, unchanged** — 8 in
`locations.py`, 6 in `display.py`, 3 in `admin_hub.py`, same handler names,
same auth dependencies, same permission strings as pass 15.

## Real delta

1. **`AdminHubFrame.tsx`** — gained one new optional prop, `sectionNav?:
React.ReactNode`, forwarded into the page header's `belowTrail` slot. This
   is a presentational layout hook added for other modules (confirmed by
   `grep -rln "sectionNav" frontend/src`: consumed by
   `EventsAdminHub.tsx`/`EventRequestPage.tsx`/`SchedulingPageHeader.tsx`, none
   of which belong to this feature). No page in this feature's scope passes
   `sectionNav` (`grep -rln "AdminHubFrame" frontend/src/pages
frontend/src/modules` lists `SchedulingAdminLayout.tsx`,
   `TrainingAdminPage.tsx`, `MembersAdminHub.tsx`, `EventsAdminHub.tsx`,
   `ProspectiveMembersPage.tsx`, `InventoryAdminLayout.tsx`,
   `StoreAdminPage.tsx` — none are Locations pages, and Locations' own pages
   do not render through `AdminHubFrame` at all). The prop is optional and
   additive, so existing callers are unaffected; it carries no data of its
   own, fetches nothing, and does not touch the `admin_hub.py`/
   `admin_hub_service.py` backend surface this feature also reviews. No
   security-relevant behavior change for this feature.

That is the entire delta since pass 15. No backend file in this feature's
scope changed at all.

## Route inventory

No route gained, lost, or changed its auth dependency or permission string
since pass 15 — table reproduced from pass 15 and independently
re-confirmed by reading `locations.py`, `display.py` and `admin_hub.py` in
full (not by diff alone, since a diff cannot show "nothing changed" is
actually true without reading the file).

| Method | Path                                                   | Auth dependency           | Permission                                    | Org-scoped                       |
| ------ | ------------------------------------------------------ | ------------------------- | --------------------------------------------- | -------------------------------- |
| GET    | `/locations`                                           | `get_current_user`        | none                                          | yes                              |
| POST   | `/locations`                                           | `require_permission`      | `locations.create` OR `locations.manage`      | yes                              |
| GET    | `/locations/{id}`                                      | `get_current_user`        | none                                          | yes                              |
| PATCH  | `/locations/{id}`                                      | `require_permission`      | `locations.edit` OR `locations.manage`        | yes                              |
| DELETE | `/locations/{id}`                                      | `require_permission`      | `locations.delete` OR `locations.manage`      | yes                              |
| POST   | `/locations/{id}/regenerate-display-code`              | `require_permission`      | `locations.edit` OR `locations.manage`        | yes                              |
| PUT    | `/locations/{id}/badge-check-in`                       | `require_permission`      | `locations.manage_nfc_tags`                   | yes                              |
| GET    | `/locations/{id}/display`                              | `get_current_user`        | none                                          | yes                              |
| GET    | `/public/v1/display/{code}`                            | none (public)             | n/a                                           | by display code → org            |
| POST   | `/public/v1/display/{code}/badge-tap`                  | none (public)             | n/a                                           | by display code                  |
| GET    | `/public/v1/display/{code}/events/{id}/guest`          | none (public)             | n/a                                           | via display-code-owning location |
| POST   | `/public/v1/display/{code}/events/{id}/guest-check-in` | none (public)             | n/a                                           | same                             |
| POST   | `/public/v1/display/{code}/events/{id}/guest-lookup`   | none (public)             | n/a                                           | same                             |
| POST   | `/public/v1/display/{code}/events/{id}/guest-confirm`  | none (public)             | n/a                                           | same; token-scoped               |
| GET    | `/admin-hub/{module_key}/summary`                      | `get_current_active_user` | module's own `.manage`, via `MODULE_REGISTRY` | n/a                              |
| GET    | `/admin-hub/{module_key}/metrics`                      | `get_current_active_user` | same                                          | n/a                              |
| PUT    | `/admin-hub/{module_key}/metrics`                      | `get_current_active_user` | same                                          | n/a                              |

## Re-verified against all seven checklist dimensions

With no behavioral delta in any backend file, this pass re-confirms each
dimension by reading the source directly rather than re-deriving it:

1. **Auth coverage** — all 17 routes carry an explicit auth dependency; the 8
   public `display.py` routes are each rate-limited before any database work
   (`_rate_limit_display`/`_rate_limit_guest_check_in`/
   `_rate_limit_guest_lookup`/`_rate_limit_badge_tap_ip`, each a `Depends(...)`
   evaluated ahead of the handler body) and are individually listed as
   intentionally public with their compensating control (rate limit + display
   code as the credential; `guest-confirm` additionally requires a
   short-lived HMAC-style token minted by `guest-lookup`).
2. **Authorization & role fit** — `locations.manage_nfc_tags` remains its own
   distinct grant from `locations.edit`/`locations.manage` for the one
   action (enabling card-tap kiosk mode) that turns on an unattended write
   path; `admin_hub.py`'s three routes are gated by each module's own
   `.manage` permission via `MODULE_REGISTRY`, never a blanket admin flag.
3. **Tenant isolation** — every by-id location query in `locations.py` passes
   `organization_id=current_user.organization_id` into the service; the
   public kiosk paths resolve the organization from the display code itself
   (`_resolve_guest_event`, `get_location_by_display_code`) rather than from
   anything client-supplied, closing the obvious cross-tenant vector for an
   unauthenticated surface.
4. **Injection & untrusted output** — `DISPLAY_CODE_PATTERN` validates the
   path parameter before any lookup; no raw SQL or unescaped `LIKE` in this
   feature's files.
5. **Data exposure** — the guest-facing responses withhold the event
   description and answer every failure (unknown code, wrong room, disabled
   feature, non-pipeline event, member email) with the same 404/400, so the
   public surface cannot be used to enumerate which events, rooms or member
   addresses exist (`_resolve_guest_event`'s `not_found`, `guest_lookup`'s
   member-vs-unknown parity).
6. **Abuse resistance** — every public route under `display.py` has a
   `Depends(_rate_limit_*)` evaluated before the handler runs; `badge-tap`
   additionally layers a per-room cap (`_rate_limit_badge_tap_room`) on top
   of the per-IP one, and every guest-write path checks `daily_cap_exceeded`
   strictly after every rejection gate (comment in `guest_check_in`/
   `guest_lookup` explains why: a rejection must never spend the day's
   allowance).
7. **Schema & migration integrity** — `scripts/validate_migrations.py
--strict` reports a single head (852 revisions, `d2f6a8c4e1b7`); no
   migration in this window touches a `locations`/`admin_hub` table; the
   `_RESTRICTING_LOCATION_REFERENCES` set and its `ondelete="RESTRICT"` FKs
   are unchanged (no diff touches `models/location.py` or any referencing
   model).

## Verified good ✅

- **Route count and gating unchanged**, re-derived by reading all three
  endpoint files in full (not diff alone): 17/17.
- **The one real change this window — `AdminHubFrame.tsx`'s new
  `sectionNav` prop — is unused by this feature and behaviorally inert for
  it.** Confirmed by listing every consumer of the prop and every consumer
  of the component; neither set intersects this feature's pages.
- **LOC-40/LOC-41/LOC8-2 (pass-13 fixes) remain in place** — `location_display.py`
  is still the single display builder for both endpoints;
  `uq_locations_org_name_building` still backs the `building_key` column;
  the `_RESTRICTING_LOCATION_REFERENCES` set and its six
  `ondelete="RESTRICT"` FKs are unchanged.
- **No new or changed migration in this window touches this feature's
  tables.**

## LOC10-2, LOC10-4 status — unchanged, re-confirmed OPEN/FLAGGED

| ID      | Severity | Disposition | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------- | -------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LOC10-2 | LOW      | 🚩 FLAGGED  | `tests/test_guest_email_first_sign_in.py` is byte-identical to pass 15 — the `_member()` fixture still bypasses the `EncryptedText`/`EncryptedEnum` bind-param path with a raw `text()` INSERT (confirmed at lines 353/383). Unchanged assessment: a test-fixture-convention decision, not a one-line fix.                                                                                                                                                          |
| LOC10-4 | LOW      | 🚩 FLAGGED  | `MembershipPipelineService.create_prospect`'s duplicate-detection branch still logs the raw applicant email by f-string (`membership_pipeline_service.py:1937`, confirmed unchanged at this location). Still unreachable from this feature's own kiosk/guest-lookup path (the guest-lookup audit row deliberately omits the email, per pass-15's own dimension-5 note); still out of scope for Locations & kiosk — flagged for Membership pipeline's own next pass. |

**0 fixed, 0 new findings.** No code in this feature's scope changed in this
window; the one real diff (`AdminHubFrame.tsx`'s new prop) was traced to a
dead end for this feature and introduces no new risk.

## Note on a stale app-review finding (not corrected here — different track)

Unchanged from passes 14–15: `docs/app-review/locations-kiosk.md`'s `LOC-41`
entry predates pass 13's fix and remains stale. Left for the app-review
rotation to close on its own cadence.

## Schema & migration notes

- `scripts/validate_migrations.py --strict` — 852 revisions, single head
  `d2f6a8c4e1b7`.
- No migration since pass 15 touches a `locations`/`admin_hub` table or
  column.
- `ondelete="SET NULL"` columns pointing at `locations.id` remain
  `nullable=True` — unchanged (no diff touches `models/location.py` or the
  three referencing models).

## Guard tests added

None new this pass — no code behavior changed that a missing guard would
leave unprotected. The existing guard suites from prior passes
(`test_location_display_builder.py`, `test_location_name_uniqueness.py`,
`test_location_name_unique_migration.py`,
`test_delete_reference_guards.py::TestTrainingMeetingsAndRequestsKeepTheirLocation`,
`test_location_restrict_references.py`) all re-ran and passed as part of
this pass's scoped suite below.

## Completion gate

| Check                                                                                                                                                        | Result                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `python3.13 -m flake8 app/ tests/ alembic/` (7.4.1)                                                                                                          | ✅ 0 violations                                  |
| `python3.13 -m black --check app/ tests/ alembic/` (26.10.1)                                                                                                 | ✅ 3615 files unchanged                          |
| `python3.13 -m isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                              | ✅ clean                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                         | ✅ 852 revisions, single head `d2f6a8c4e1b7`     |
| Route re-enumeration (direct read of all 3 files' decorators)                                                                                                | ✅ 17/17, unchanged from pass 15                 |
| Scoped `pytest -k "location or admin_hub or guest_check_in or public_display or guest_email_first or display or double_credit or training_credit_duplicate"` | ✅ 781 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                                                                                                                          | ✅ 0 errors                                      |
| `npm run lint`                                                                                                                                               | ✅ 0 errors/warnings                             |
| Relevant vitest (`LocationsPage`, `RoomQRCodesPage`, `LocationKioskPage`, `RoomCheckInPage`, `AdminHubFrame`, `GuestCheckInPage`, `GuestEmailSignIn`)        | ✅ 106 passed (6 files)                          |
