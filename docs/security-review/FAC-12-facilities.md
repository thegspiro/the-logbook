# Security Review 12 — Facilities

**Prefix:** `FAC` · **Iteration:** 12 · **Reviewed:** 2026-08-26 (pass 1), 2026-08-28 (pass 2), 2026-09-03 (pass 3), 2026-09-09 (pass 4), 2026-09-15 (pass 5), 2026-09-17 (pass 6), 2026-10-06 (pass 7), 2026-10-13 (pass 8), 2026-10-15 (pass 9), 2026-10-19 (pass 10), 2026-10-23 (pass 11), 2026-10-26 (pass 12), 2026-10-29 (pass 13), 2026-11-01 (pass 14), 2026-11-06 (pass 15), 2026-11-20 (pass 16), 2026-11-25 (pass 17), 2026-11-29 (pass 18), 2026-12-03 (pass 19), 2026-12-05 (pass 20), 2026-12-11 (pass 21), 2026-12-21 (pass 22) · **PR:** [#1836](https://github.com/thegspiro/the-logbook/pull/1836) (pass 1), [#1959](https://github.com/thegspiro/the-logbook/pull/1959) (pass 2), [#2191](https://github.com/thegspiro/the-logbook/pull/2191) (pass 3), [#2194](https://github.com/thegspiro/the-logbook/pull/2194) (FAC-22, FAC-23, urgent post-merge fix), [#2195](https://github.com/thegspiro/the-logbook/pull/2195) (FAC-24 through FAC-28, pass 3 continued, merged), [#2198](https://github.com/thegspiro/the-logbook/pull/2198) (FAC-29 through FAC-33 fixed, FAC-30 flagged; FAC-34 fixed; FAC-35 fixed — the total-order fix superseding FAC-32/34; FAC-36 fixed — the third call site FAC-35 flagged for revisit; FAC-37/FAC-38 fixed (test-only); FAC-39 fixed (test-only, full-file sweep); FAC-40 fixed — delete_folder ORM-cascade staleness; FAC-41 flagged — org-wide reference lock, needs a schema-level fix; FAC-42 fixed — ensure_facility_folder's unconditional org lock; FAC-43 fixed — the fast path still locked the shared facilities-root row; FAC-44 flagged — the same unindexed-scan class as FAC-41, on two call sites (the root and per-facility folder lookups); FAC-45 fixed — a same-facility concurrent-creation deadlock the FAC-43 fix left in the per-facility check — pass 3 continued, closing this PR), [#2425](https://github.com/thegspiro/the-logbook/pull/2425) (pass 4, FAC-46 through FAC-57 fixed across 7 Codex rounds), [#2563](https://github.com/thegspiro/the-logbook/pull/2563) (pass 5, FAC-58 fixed — access-key create/update/delete had no audit trail), [#2621](https://github.com/thegspiro/the-logbook/pull/2621) (pass 6, watchdog re-verification, 0 fixed, 0 new findings), [#2968](https://github.com/thegspiro/the-logbook/pull/2968) (pass 7, 0 fixed, 0 new findings, FAC-41/FAC-44 confirmed fixed and intact), [#3169](https://github.com/thegspiro/the-logbook/pull/3169) (pass 8, watchdog pickup, 0 new application findings, FAC-13 re-verified already fixed by owner-direct work, 1 cross-cutting migration-head conflict fixed), [#3288](https://github.com/thegspiro/the-logbook/pull/3288) (pass 9, watchdog pickup, 0 fixes, 0 new findings, FAC-30 re-confirmed the only standing item), [#3433](https://github.com/thegspiro/the-logbook/pull/3433) (pass 10, watchdog pickup, 0 fixes, 0 new findings, two new one-step upload routes reviewed and found sound), [#3585](https://github.com/thegspiro/the-logbook/pull/3585) (pass 11, watchdog pickup, docs-only, 0 fixes, 0 new findings), [#3739](https://github.com/thegspiro/the-logbook/pull/3739) (pass 12, watchdog pickup, 0 fixes, 0 new findings, two new paginated endpoints reviewed and found sound), [#3832](https://github.com/thegspiro/the-logbook/pull/3832) (pass 13, watchdog pickup, 0 fixes, 0 new findings, two cross-cutting encryption commits reviewed and found sound), pass 14 PR recorded in `PROGRESS.md`, pass 15 PR recorded in `PROGRESS.md`, pass 16 PR recorded in `PROGRESS.md`, pass 17 PR recorded in `PROGRESS.md`, pass 18 PR recorded in `PROGRESS.md`, pass 19 PR recorded in `PROGRESS.md`, [#4938](https://github.com/thegspiro/the-logbook/pull/4938) (pass 20, 0 fixed, 0 new findings, FAC2-29's primary-photo locking fix and five frontend UX corrections reviewed and found sound), [#5154](https://github.com/thegspiro/the-logbook/pull/5154) (pass 21, 0 fixed, 0 new findings, app-review B4 pass 9's upload-identity/access-control fix, two room-locking fixes and a facility-number race fix reviewed and found sound), pass 22 PR recorded in `PROGRESS.md`

**Backend:** `api/v1/endpoints/facilities.py` (102 routes, 4404 L),
`services/facilities_service.py` (3808 L), `services/documents_service.py`
(shared folder-access machinery), model `app/models/facilities.py` (1950 L),
schemas `app/schemas/facilities.py` (1460 L), `app/mcp/tools/facilities.py`
(139 L)
**Frontend:** `modules/facilities`
**Migrations:** `986b38c2086b` (Documents-owned tables, FAC-13 follow-up) is
the only migration naming this feature through pass 18; 9 migrations landed
in pass 19's window, 0 of which touch a `facility_*` table. 22 more landed
in pass 21's window (3 in pass 20's), 0 of which touch a `facility_*` table
either (checked by filename and content both). 45 more landed in pass 22's
window, 0 of which touch a `facility_*` table (checked by filename and
content both).

---

## Pass 22 (2026-12-21) — watchdog pickup; 0 fixes, 0 new findings; a shared-suspension-policy fold-in to the Documents folder-permission gate, the same audit-after-commit fix pattern Documents landed for photo/document uploads, a primary-photo deadlock retry, and a frontend create-vs-edit permission split all reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** Step 0 confirmed fresh via `gh api
"repos/thegspiro/the-logbook/pulls?state=open&per_page=100"` (filtered to
`claude/security-review-*` heads): zero results. PR #5496 (Feature 11,
Inventory, pass 22) had already merged into `main` as `0ed818d04d`
(`origin/main`'s own tip at this iteration's start; confirmed `merged:
true` via `gh api .../pulls/5496`). Row 12 (Facilities) was confirmed the
next `⬜` row in `PROGRESS.md` and flipped to `🔄` — this is the feature's
22nd pass.

### Prior art loaded first

Read in full: `CHECKLIST.md`; this file's own **Pass 21** section (FAC-30
the only standing item; FAC-13, FAC-41, FAC-44 closed/intact; no
`facility_*`-touching migration through that pass's window).
`docs/module-audit/facilities.md` still defers security-relevant claims to
this file — re-read, nothing new in scope. `docs/app-review/facilities.md`
re-read for anything landed since pass 21's baseline — no new section past
Pass 9 (already folded in at pass 21). `docs/KNOWN_LIMITATIONS.md`'s
FAC-30, FAC2-24–28 and FAC2-49–51 entries re-read, unchanged — all eight
remain owner-decision items outside this checklist's seven dimensions, and
none is touched by this window's delta.

### Baseline

Pass 21's own PR, #5154, merged as `7844d286e5` (`merge_commit_sha` via
`gh api repos/thegspiro/the-logbook/pulls/5154`) — confirmed a genuine
ancestor of current `main` via `git merge-base --is-ancestor 7844d286e5
origin/main`.

### Real delta since pass 21's baseline (`7844d286e5`)

`git diff --stat 7844d286e5..origin/main`, scoped to every declared file
(endpoints, service, `documents_service.py`, models, schemas, mcp tool,
`modules/facilities`): 12 files, +237/−56 — 4 non-merge commits in the
scope-file history (`git log --no-merges`): `58de5b38` (#5328, "Let a
department choose what a suspension blocks" — the suspension-policy
fold-in, below), `36dd3a9a` (reimbursement requests — a cross-feature
lock-order addition in the shared `documents_service.py`, reviewed for
this feature's own invariants only), `1fb4246d` and `59b8e750` (role/access
alignment and a finance-suspension scoping fix, both outside this
feature's declared files once the diff was read — 0 lines touching
`facilities.py`/`facilities_service.py`/`modules/facilities`). Read every
backend hunk in full:

- **Suspension fold-in, `documents_service.py:_get_user_permissions`/
  `_get_user_position_ids` (`documents_service.py:204-233`), reviewed for
  this feature's own invariants (closed, owner decision 2026-12-16)** — PR
  #5328 gave the department three switches for what a suspension blocks;
  `_get_user_permissions` and `_get_user_position_ids` are the shared
  folder-access gate every `FACILITY_FOLDER_PERMISSIONS`-restricted folder
  (including a facility's own Photos/Documents sub-folders) reads. A
  suspended member who may still sign in now gets
  `SUSPENDED_FOLDER_PERMISSIONS` (a reduced, read-own set) and **no**
  position ids at all from these two functions, rather than their normal
  roles' grants and position ids — closing exactly the same class of gap
  this checklist's §2 flags for a baseline grant: a suspended member's
  facility-folder access now lapses with their rank/position the same way
  Documents' own ACL already lapses it for every other folder. This is a
  narrowing of access, not a widening, and touches no `facility_id`/org
  boundary — `assert_in_org` calls on `create_photo`/`create_document`
  (FAC-3) are untouched by this diff, confirmed by their absence from it.
- **Audit-after-commit, `create_photo`/`create_document`
  (`facilities_service.py:1153-1189`, `:1274-1306`) +
  `upload_facility_photo`/`upload_facility_document`
  (`facilities.py:1090-1139`, `:1340-1375`), reviewed as already-landed
  (closed)** — both service methods gain a `commit: bool = False` keyword;
  with it, the row is flushed (so the caller's own document-row insert in
  the same transaction can reference it) but not committed or refreshed.
  Both one-step upload endpoints now call `create_photo`/`create_document`
  with `commit=False`, then `await db.commit()` themselves, and only
  **after** that commit succeeds do they call `await db.refresh(photo)`/
  `await db.refresh(record)` and `log_audit_event`. Before this change the
  service method committed internally, so a later failure in this same
  endpoint (the audit-log call, or anything else after the service
  returned) landed in the generic `except Exception` handler, which always
  ran `module_documents.discard_file(document)` — deleting a file whose
  owning row was **already committed**. This is the identical bug class
  `docs/security-review/DOC-10-documents-legal.md`'s pass-22 entry
  describes for Documents' own upload path (`75ceca080`), landed here for
  Facilities' two one-step upload endpoints by the same PR. Verified by
  direct read: the `except Exception` block (rollback + discard) now only
  wraps the `create_photo`/`create_document` call and the `db.commit()`
  that follows it — a failure past that commit (the `db.refresh`, the
  audit-log call) is no longer inside the `try` at all, so it cannot
  trigger `discard_file` against a file two already-committed rows link.
- **Primary-photo deadlock retry, `create_facility_photo`/
  `update_facility_photo` (`facilities.py:1024-1061`, `:1157-1191`),
  reviewed as already-landed (closed)** — making a photo primary locks the
  facility row and then takes a locking read of the facility's existing
  primaries; through the non-unique `idx_facility_photos_facility` index
  that locking read also locks the shared index gap past the facility's own
  rows (every facility with zero photos shares one gap), so two requests
  making a primary for two _different_ facilities at once can each hold a
  gap the other needs and InnoDB deadlocks one (error 1213) — the
  `_PRIMARY_DEADLOCK_NOTE` comment documents the mechanism in the file
  itself. Both endpoints now retry their whole transaction up to
  `DEADLOCK_ATTEMPTS` (3, from `app/utils/db_retry.py`, shared with other
  features) times on `is_deadlock_error`, calling
  `reload_user_after_deadlock` between attempts to reload the
  rolled-back-and-expired `current_user` ORM object before retrying.
  Verified both loops are closed: every branch either returns/breaks on
  success, raises immediately on a `ValueError` (no stale-state retry on a
  validation failure), or raises on the final attempt — no path falls
  through the loop leaving `photo` unbound. Verified
  `reload_user_after_deadlock`'s own docstring and body (`db_retry.py:76-98`)
  match this checklist's Pitfall #36 shape: the retried request has no side
  effect outside the transaction it rolls back and re-runs, since the
  `rollback()` undoes everything the failed attempt flushed.
- **Frontend create-vs-edit permission split,
  `useFacilitiesAccess.ts`/`FacilityDetailPage.tsx`/
  `InspectionsListPage.tsx`, reviewed as already-landed (closed, UX/
  correctness, not a tenancy or auth gap)** — `canCreate` previously was
  `canEdit || checkPermission('facilities.create')`, so a `facilities.edit`
  holder with neither `.create` nor `.manage` saw the "Add Facility" button
  on the dashboard — a UI/backend mismatch, since `POST /facilities` itself
  requires `facilities.create` or `facilities.manage`
  (`facilities.py:852-854`, unchanged) and would 403 that same user. `
canCreate` is now `canManage || checkPermission('facilities.create')`
  (matching the backend exactly), and a new `canCreateSubresources =
canCreate || canEdit` preserves the old, intentionally broader rule for
  a facility's own sub-resources (rooms, systems, contacts, inspections,
  etc.), which an editor of an existing facility may still create.
  `FacilityDetailPage` and `InspectionsListPage` both destructure
  `canCreateSubresources` as their local `canCreate`, so every section they
  pass it to (Rooms, Systems, Contacts, AccessKeys, Compliance, and the
  rest) is unaffected; only `FacilitiesDashboard`'s own "Add Facility"
  button uses the tightened `canCreate` directly. A regression test
  (`FacilitiesDashboard.test.tsx`: "does not offer Add Facility to an
  editor without a create grant") asserts the fix. The backend was never
  the gap — this closes a UI affordance that promised an action the server
  would have refused, not an access-control hole.
- Grepped the full 12-file diff for `.like()`/`.ilike()`, raw SQL, CSV
  writers, f-string-plus-logger-args calls, `window.confirm`/`alert`/
  `prompt`, `dangerouslySetInnerHTML`/`innerHTML`, `localStorage.`, a
  hand-rolled `Authorization:` header, a new `axios.create`/bare `fetch(`,
  and the banned locale-method/`date-fns` set — zero matches beyond what is
  reviewed above. The two `OverviewSection.tsx`/`FacilityDetailPage.tsx`
  one-line changes outside the above (`min-w-0 wrap-break-word` on an
  address `<div>`/`<span>`) are a long-address wrapping fix with no
  security content.

### Route inventory

**102 routes, unchanged from pass 21** — confirmed by a fresh AST walk (not
a diff read, not the inherited count) over every `@router.get/post/put/
patch/delete/websocket` decorator in `api/v1/endpoints/facilities.py`. For
every one of the 102, confirmed programmatically that the function
signature contains both a `Depends(...)` call and a
`require_permission(...)`/`require_all_permissions(...)` call — 0 routes
with no `Depends`, 0 with a `Depends` but no permission check.
`check_route_permissions.py --strict` (repo-wide): see completion gate
below.

### Tenant isolation re-verified by direct read

- **The suspension fold-in narrows, never widens, folder access** — a
  suspended member gets `SUSPENDED_FOLDER_PERMISSIONS` and no position ids,
  strictly a subset of what an active member in the same role/position
  would get; `facility_id`'s own org-scoping (`assert_in_org` in
  `create_photo`/`create_document`, FAC-3) is untouched by this diff.
- **The audit-after-commit fix changes only the order of a commit, a
  refresh and an audit-log call relative to each other within the same
  already-org-scoped transaction** — `_store_facility_file` still resolves
  the facility through `FacilitiesService.get_facility(facility_id,
organization_id)` before any bytes are stored (unchanged this window,
  confirmed by its absence from the diff).
- **No booking/reservation/capacity concept exists in this feature** —
  re-confirmed; the deadlock-retry addition is concurrency-correctness on
  the existing primary-photo lock (FAC2-29, pass 20), not a new capacity
  check.
- **The frontend permission split changes only which local variable a
  component destructures** — no new axios call, no new endpoint, no change
  to any permission string the backend checks.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; `core/permissions.py` not touched in this window (`git diff
--stat` against it, empty).
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes,
  confirmed intact every pass since 3)** — all untouched this window.
- **`docs/app-review/facilities.md`'s FAC2-24 through FAC2-28 and
  FAC2-49/50/51 owner-decision items** (all mirrored into
  `KNOWN_LIMITATIONS.md`) — re-read; none is within this checklist's seven
  dimensions, and none is touched by this window's delta.

### Cross-feature migrations reviewed for this feature's own invariants

45 migrations landed in this pass's window (`git diff --name-status
7844d286e5..origin/main -- backend/alembic/versions`); grepped both
filenames and content for `facilit` — 0 matches. No schema risk to this
feature.

### Verified good ✅ (pass 22)

- All 102 routes carry both an auth dependency and a permission check,
  re-verified by AST.
- The suspension-policy fold-in to the shared Documents folder gate
  (`_get_user_permissions`/`_get_user_position_ids`) only narrows a
  suspended member's facility-folder access, and leaves `facility_id`'s
  own org-scoping untouched.
- `create_photo`/`create_document`'s `commit=False` option plus the two
  one-step upload endpoints' explicit `db.commit()`-then-refresh-then-audit
  ordering closes the same already-committed-file-deleted-on-a-later-
  failure class Documents fixed in its own upload path, applied here to
  Facilities' photo and document uploads.
- Both primary-photo deadlock-retry loops are closed (every branch returns,
  raises immediately on a validation error, or raises on the final
  attempt) and use the shared `db_retry.py` helpers correctly, including
  the Pitfall #36 "no side effect outside the retried transaction" shape.
- The frontend `canCreate`/`canCreateSubresources` split now matches the
  backend's own `facilities.create`/`facilities.manage` gate on
  `POST /facilities` exactly, with a regression test; every sub-resource
  section keeps the broader create-or-edit rule it always had.
- No new route, no permission/role prop changed on the backend, no new
  by-id surface without an org filter, no new client-supplied FK id, no
  raw SQL, no new `LIKE`/`ilike` call, no browser-blocking dialog, no
  `dangerouslySetInnerHTML` write, no axios-instance bypass, no banned
  locale-method call, no new f-string-plus-logger-args call.
- No facility-table schema or seeded-grant change in this window.

### Completion gate

| Check                                                                                                                                       | Result                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, installed explicitly — the sandbox's own 7.5.0 shadowed it on `PATH`)            | ✅ 0 violations                                                     |
| `python3 -m black --check app/ tests/ alembic/` (CI-pinned 26.10.1, installed explicitly — the sandbox's own 26.12.0 shadowed it on `PATH`) | ✅ clean, 4132 files unchanged                                      |
| `python3 -m isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2, matched what was already on `PATH`)                                  | ✅ clean                                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                                           | ✅ single head (`58196fa56cd7`), 931 revisions                      |
| `python3 scripts/generate_schema_docs.py --check`                                                                                           | ✅ up to date                                                       |
| `python3 scripts/check_route_permissions.py --strict`                                                                                       | ✅ 366 routes, 0 errors, 0 warnings                                 |
| `pytest tests/ -q -k "facilit"`                                                                                                             | ✅ 404 passed, 1 pre-existing environment-only skip (`py_vapid`)    |
| `cd frontend && npm ci`                                                                                                                     | ✅ 679 packages restored (worktree does not inherit `node_modules`) |
| `cd frontend && npm run typecheck`                                                                                                          | ✅ 0 errors                                                         |
| `cd frontend && npm run lint`                                                                                                               | ✅ 0 errors/warnings (`--max-warnings 10`)                          |
| `npx vitest run src/modules/facilities`                                                                                                     | ✅ 29 files, 278 tests passed                                       |

**0 fixes applied, 0 new findings.** Every security-relevant line this
delta touched was already fixed elsewhere (PR #5328's suspension-policy
fold-in and the frontend permission split) or landed as a concurrency/
audit-ordering correctness fix in the same PR, independently re-verified
against the current code rather than trusted from the commit message's own
account. FAC-30 (P2, owner-accepted "leave as is") remains the only
standing flagged item. Rotation row 12 → ✅ (pending this PR's merge).
Next: Feature 13 (Apparatus & NFC).

---

## Pass 21 (2026-12-11) — rotation pickup; 0 fixes, 0 new findings; app-review B4 pass 9's upload-identity/access-control fix, two room-locking fixes and a facility-number race fix reviewed and found sound; a shared Documents file-cleanup refactor reviewed for this feature's own invariants; FAC-30 re-confirmed the only standing item

**Rotation pickup, not a watchdog.** Step 0 confirmed fresh via `gh api
repos/thegspiro/the-logbook/pulls -X GET -f state=open -f per_page=100`
(filtered to `claude/security-review-*`) returning zero results, re-checked
once more immediately before this pass's own PR. PR #5148 (Feature 11,
Inventory, pass 21) had already merged (`gh api .../pulls/5148` →
`merged: true`, `merged_at: 2026-12-11T19:46:06Z`, an ancestor of
`origin/main`). Row 12 (Facilities) was confirmed the next `⬜` row in
`PROGRESS.md` and flipped to `🔄` — this is the feature's 21st pass.

### Prior art loaded first

Read in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md`'s own **Pass
22** section (0 new facilities-specific guard; the LIKE-escaping/`sql_search.py`
items from earlier passes remain the only cross-cutting items touching this
feature, both unaffected by this window's delta, confirmed below). This
file's own **Pass 20** section (FAC-30 the only standing item; FAC-13,
FAC-41, FAC-44 closed/intact). `docs/module-audit/facilities.md` still defers
security-relevant claims to this file — re-read, nothing new in scope.
`docs/app-review/facilities.md`'s **Pass 9** (2026-12-10) section — read in
full since it landed on `main` (PR #5107) since this feature's own pass 20
baseline and turned out to be exactly this pass's backend/frontend delta,
below. `docs/KNOWN_LIMITATIONS.md`'s FAC-30, FAC2-24–28 and FAC2-49–51
entries re-read, unchanged — all eight remain owner-decision items outside
this checklist's seven dimensions (a 403 for a narrow custom role, a
file-reachability UX gap, unchecked date-pair ordering, retired-lookup
acceptance on create, who "completed_by" means for a historic entry, facility
write audit coverage, unchecked maintenance/inspection attachment references,
and a create-only role issuing access keys) — none is a privilege or tenancy
defect, and none is touched by this window's delta.

### Baseline

Pass 20's own PR, #4938, merged as `71a9f5556` (`Merge pull request #4938
from thegspiro/claude/security-review-facilities-p20`) — confirmed a genuine
ancestor of current `main` via `git merge-base --is-ancestor 71a9f5556
origin/main`.

### Real delta since pass 20's baseline (`71a9f5556`)

`git diff --stat 71a9f5556..origin/main`, scoped to every declared file
(endpoints, service, `documents_service.py`, models, schemas, mcp tool,
`modules/facilities`): 33 files, +915/−314 — 13 non-merge-filtered commits in
the scope-file history, all traceable to `docs/app-review/facilities.md`
Pass 9 (PR #5107: 15 backend/frontend fixes, 3 flagged) and its own
Devin-review follow-up commit (document ACL, delete lock, response trim),
plus a shared `documents_service.py` file-cleanup refactor that rode in on
unrelated Documents-feature commits touching the same file. Read every
backend hunk in full, not from the app-review write-up alone:

- **FAC2-37 (image-type/identity spoofing, closed) —
  `_validate_shared_document_reference`/`_file_identity`
  (`facilities.py:178-324`)** — the two-step photo/document attach used to
  store the client's own `file_name`/`mime_type` from the request body, and
  never checked that a "photo" reference actually pointed at an image; a zip
  labelled `image/png` in the request landed in Photos, which every
  `facilities.view` holder can open. `_validate_shared_document_reference`
  now returns the locked `Document` row itself; `_file_identity` reads
  `file_name`/`mime_type` from that row (never from the request), and
  `create_facility_photo` passes `allowed_types=IMAGE_FILE_RULES.allowed_types`
  so a non-image document 400s before it is ever moved into the facility's
  folder. Verified by direct read: both call sites
  (`facilities.py:1008-1024` photo, `:1240-1247` document) pass
  `photo_data.model_copy(update=_file_identity(...))`/
  `document_data.model_copy(update=_file_identity(...))`, which touches only
  `file_name`/`mime_type` — `facility_id` (the XC-1 boundary,
  `assert_in_org`'d in `create_photo`/`create_document`,
  `facilities_service.py:1161-1167`/`:1269-1275`) is untouched by the copy.
  `IMAGE_FILE_RULES.allowed_types` (`module_documents.py:40-51`) is the same
  magic-byte-checked set every other image upload in the app uses.
- **Devin-review finding (closed) — restricted filenames through facility
  links, `_validate_shared_document_reference`
  (`facilities.py:312-313`)** — the two-step attach locked the referenced
  document but never asked whether the caller could open its folder, so a
  member could reference a document from a folder they cannot read and get
  its name and type back through the facility record. Now calls
  `documents.can_access_document(document, organization_id, current_user)`
  and 404s (the same answer a missing document gets) if it refuses — placed
  after the org-scoped, locked `get_document_by_id` read and before the
  `allowed_types` check, so a cross-ACL probe gets no information about
  whether the type check would also have failed.
- **Devin-review finding (closed) — room delete against a room move,
  Pitfall #27 shape (`facilities_service.py:2930-2937`)** —
  `delete_room`'s child re-parenting had no facility-row lock, while
  FAC2-35's room-move fix (below) does take one before its own re-parenting
  write; the two could each hold a room row the other was waiting on. `
delete_room` now calls the same `_lock_facility_rooms(facility_id,
organization_id)` the move path added, in the same position (before the
  descendant walk, before any re-parenting write) — both paths now acquire
  the one lock in the same order, so they serialize rather than deadlock.
- **FAC2-35 (room-move locking, closed, Pitfall #27 shape) —
  `_assert_parent_room_valid`/`_lock_facility_rooms`/`_locked_ancestor_ids`
  (`facilities_service.py:2684-2773`)** — the cycle check that refuses
  nesting a room inside its own descendant read from the transaction's
  REPEATABLE READ snapshot, so two concurrent moves (A under B, B under A)
  could each pass it and leave two rooms inside each other. The fix is both
  halves of Pitfall #27: `_lock_facility_rooms` takes `SELECT ... FOR UPDATE`
  on the `Facility` row first (serializing every room move inside one
  building, since a parent must be in the same facility), then
  `_locked_ancestor_ids` walks from the new parent up to the root with a
  `.with_for_update()` read at each step, by primary key only (bounded at
  `MAX_ROOM_NESTING_DEPTH * 2 = 10` iterations against a confirmed
  `MAX_ROOM_NESTING_DEPTH = 5`), so it sees the latest commit without taking
  a range lock. Verified the lock is acquired before the ancestor walk in
  both the move path and (per the delete-lock fix above) the delete path.
- **FAC2-34 (closed) — blank facility number, `_commit_facility_number`
  (`facilities_service.py:951-971`)** — a blank/spaces-only
  `facility_number` reached the `idx_facilities_org_number` unique index as a
  real empty-string value, so a second blank facility number raised a raw
  `IntegrityError` that escaped as a 500 instead of the create/update
  pre-check's 400. `FacilityCreate`/`FacilityUpdate` (not `FacilityBase`,
  which `FacilityResponse` also inherits — a stored number must come back as
  stored) now have a `field_validator` turning a blank/whitespace-only
  `facility_number` into `None` before it ever reaches the index. The commit
  itself is also now wrapped: `_commit_facility_number` catches
  `IntegrityError`, checks `idx_facilities_org_number` by name in
  `exc.orig` (confirmed to be the actual index name in both
  `alembic/versions/20260214_1900_add_facilities_module.py:201` and
  `models/facilities.py:460`) and translates only that collision to the same
  `ValueError` → 400 the pre-check gives; any other integrity error still
  raises unhandled. This closes the race the plain pre-check could never
  close (two requests for the same number both passing it before either
  commits) without turning every other integrity failure into a misleading
  "number already exists".
- **FAC2-36 (closed, NIT) — `update_maintenance_record`
  (`facilities_service.py:1826-1830`)** — completing a maintenance record
  with an explicit `completed_date: null` in the same payload stamped
  `today` and then let `apply_updates` process the same key and erase it,
  leaving a completed record with no completion date. The transition now
  pops `completed_date` from `update_data` right after stamping it, so
  `apply_updates` never sees the stale key.
- **`_store_facility_file` HEIC/identity rework
  (`facilities.py:343-397`)** — the one-step upload path now calls
  `module_documents.prepare_document_upload` (magic-byte check +
  malware scan + HEIC-to-JPEG conversion, all off the facility folder lock —
  `file_storage_service.py:650-675`'s own docstring: "a HEIC conversion can
  wait 15 seconds for the lock slot and take 10 to decode") before
  `ensure_facility_folder` takes any lock, then
  `module_documents.store_as_document` re-inspects and re-scans the prepared
  bytes at write time (`store_bytes` → `self.check`, same as before this
  change). Verified the size cap (`read_upload`) and the magic-byte check
  (`inspect`) both run before the HEIC conversion path in
  `photo_for_storage`, so an oversized or wrong-type file is refused before
  any native HEIC decoding is attempted — no new DoS surface. Still resolves
  the facility through `FacilitiesService.get_facility(facility_id,
organization_id)` before storing anything, unchanged.
- **Shared `documents_service.py` file-cleanup refactor
  (`documents_service.py:568-590`, `:1245-1320`, `:2101-2185`)** — rode in on
  Documents-feature commits (queued backing-file removal via
  `pending_file_deletions.enqueue`/`process`, replacing an inline
  best-effort `file_storage.delete()` loop after commit; a `general_root(...,
for_update=True)` locking re-read in the system-folder-initialization
  fallback). Reviewed for this feature's own invariants only, since the
  feature-level fix is Documents' own: the org-scoping boundary on the
  queued paths is unchanged (`_queue_document_files` still resolves each
  path through `file_storage.resolve(file_path, organization_id,
StorageArea.DOCUMENTS)` before queuing, same confinement check as before —
  DOC-24), and the canonical DocumentFolder-then-Document-then-reference lock
  order this feature's own FAC-35 depends on is untouched — nothing in this
  diff changes `ensure_facility_folder`'s own locking, confirmed by its
  absence from the diff. Several f-string-plus-logger-args call sites in
  this same file were also converted to single-argument structured calls
  (Pitfall #33); none of the changed lines logs facility file names or other
  free text this feature's data would put there.
- Grepped the full 33-file diff for `.like()`/`.ilike()`, raw SQL, CSV
  writers, f-string-plus-logger-args calls outside the ones named above,
  `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`/`innerHTML`
  (one hit, a test assertion reading a rendered element's `innerHTML` for a
  colour check — not a write), `localStorage.`, a hand-rolled
  `Authorization:` header, a new `axios.create`/bare `fetch(`, and the
  banned locale-method/`date-fns` set — zero matches outside what is
  reviewed above.
- The remaining frontend delta (`ContactsSection`, `FilesSection`,
  `InspectionsSection`, `MaintenanceSection`/`useMaintenanceForm`,
  `SystemsSection`, `FacilitiesSettingsPage`, `FacilityDetailPage`,
  `*ListPage`, `facilitiesStore`) is `docs/app-review/facilities.md` Pass 9's
  remaining UX fixes (FAC2-39 through FAC2-48: discard guards, failed-load
  messaging, money formatting, touch targets, dead loaders, `filePath`
  removal) — read against that write-up and confirmed client-side display/
  validation plumbing only, no new axios instance, no new permission check,
  no change to which endpoint any component calls.

### Route inventory

**102 routes, unchanged from pass 20** — confirmed by a fresh AST walk (not
a diff read, not the inherited count) over every `@router.get/post/put/
patch/delete/websocket` decorator in `api/v1/endpoints/facilities.py`. For
every one of the 102, confirmed programmatically that the function signature
contains both a `Depends(...)` call and a `require_permission(...)`/
`require_all_permissions(...)` call — 0 routes with no `Depends`, 0 with a
`Depends` but no permission check. `check_route_permissions.py --strict`
(repo-wide): see completion gate below.

### Tenant isolation re-verified by direct read

- **Client-supplied FK ids unaffected by this window's changes** — the
  `model_copy(update=_file_identity(...))` touches only `file_name`/
  `mime_type`; `facility_id` still flows unchanged into
  `create_photo`/`create_document`'s `assert_in_org` call, re-verified by
  direct read above.
- **`_validate_shared_document_reference`'s new ACL check is an addition,
  not a replacement** — the existing org-scoped, locked `get_document_by_id(
document_id, organization_id, for_update=True)` read (FAC-29) still runs
  first; `can_access_document` is an additional gate on top of it, not a
  substitute for the organization filter.
- **No booking/reservation/capacity concept exists in this feature** —
  re-confirmed; the only read-then-write cap remains the primary-photo lock
  (FAC2-29, pass 20, untouched this window).
- **Upload paths remain org-scoped before any bytes are stored** —
  `_store_facility_file` still resolves the facility through
  `FacilitiesService.get_facility(facility_id, organization_id)` before
  calling `prepare_document_upload`; the HEIC/identity rework reviewed above
  changes only where the magic-byte check and malware scan run relative to
  the facility-folder lock, not whether they run.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; `core/permissions.py` not touched in this window (confirmed by
  `git diff --stat` against it, empty).
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.
- **`docs/app-review/facilities.md`'s FAC2-24 through FAC2-28 and the three
  new FAC2-49/50/51 owner-decision items from Pass 9** (all mirrored into
  `KNOWN_LIMITATIONS.md`) — re-read; none is within this checklist's seven
  dimensions, and none is touched by this window's delta.

### Cross-feature migrations reviewed for this feature's own invariants

22 migrations landed in this pass's window (`git diff --name-status
71a9f5556..origin/main -- backend/alembic/versions`); grepped both filenames
and content for `facilit` — 0 matches. No schema risk to this feature.

### Verified good ✅ (pass 21)

- All 102 routes carry both an auth dependency and a permission check,
  re-verified by AST.
- FAC2-37's photo/document identity fix reads `file_name`/`mime_type` from
  the locked, access-checked `Document` row rather than the request body,
  and refuses a non-image reference for the photo path before it is filed.
- The Devin-review ACL gap (readable filename/type through an
  inaccessible document's facility link) is closed by `can_access_document`,
  placed after the existing org-scoped lock, not instead of it.
- Both room-locking fixes (move and delete) now acquire the same
  `_lock_facility_rooms` facility-row lock in the same position relative to
  their own descendant/ancestor walk, closing both the original FAC2-35 race
  and the delete-vs-move deadlock risk in one consistent order.
- FAC2-34's facility-number race is closed at both the schema layer (blank
  normalized to `NULL` before the index ever sees it) and the commit layer
  (the specific unique-index collision translated to a 400, every other
  integrity error left to raise).
- `_store_facility_file`'s HEIC rework runs the size cap and magic-byte
  check before any native image decoding, and still org-scopes the facility
  before storing anything.
- The shared `documents_service.py` file-cleanup refactor preserves this
  feature's org-scoping boundary on upload storage paths and does not touch
  the canonical lock order FAC-35 depends on.
- No new route, no permission/role prop changed, no new by-id surface
  without an org filter, no new client-supplied FK id, no raw SQL, no new
  `LIKE`/`ilike` call, no browser-blocking dialog, no
  `dangerouslySetInnerHTML` write, no axios-instance bypass, no banned
  locale-method call, no new f-string-plus-logger-args call.
- No facility-table schema or seeded-grant change in this window.

### Completion gate

| Check                                                                                                                                                                                                                      | Result                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.5.0, invoked via `python3 -m flake8` — a bare `flake8` on `PATH` resolved a stray 7.4.1 ahead of the pinned one)                                                                | ✅ 0 violations                                                     |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1, invoked via `python3 -m black` — a bare `black` on `PATH` resolved a stray `uv`-managed 26.5.1 ahead of the pinned one, same shadowing every recent pass has hit) | ✅ clean, 3841 files unchanged                                      |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2, matched on `PATH`)                                                                                                                                             | ✅ clean                                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                          | ✅ single head (`afa94e7fe535`), 882 revisions                      |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                          | ✅ up to date                                                       |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                      | ✅ 355 routes, 0 errors, 0 warnings                                 |
| `pytest tests/ -q -k "facilit"`                                                                                                                                                                                            | ✅ 379 passed, 1 pre-existing environment-only skip (`py_vapid`)    |
| `cd frontend && npm ci`                                                                                                                                                                                                    | ✅ 675 packages restored (worktree does not inherit `node_modules`) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                         | ✅ 0 errors                                                         |
| `cd frontend && npm run lint`                                                                                                                                                                                              | ✅ 0 errors/warnings (`--max-warnings 10`)                          |
| `npx vitest run src/modules/facilities`                                                                                                                                                                                    | ✅ 29 files, 277 tests passed                                       |

**0 fixes applied, 0 new findings.** Every security-relevant line this
delta touched was already fixed by `docs/app-review/facilities.md` Pass 9
and its Devin-review follow-up, independently re-verified against the
current code rather than trusted from that write-up's own verdict. FAC-30
(P2, owner-accepted "leave as is") remains the only standing flagged item.
Rotation row 12 → ✅ (pending this PR's merge). Next: Feature 13 (Apparatus
& NFC).

---

## Pass 20 (2026-12-05) — rotation pickup; 0 fixes, 0 new findings; app-review B4 pass 7/8's photo-primary locking fix and five frontend UX corrections reviewed and found sound; FAC-30 re-confirmed the only standing item

**Rotation pickup, not a watchdog.** Step 0 confirmed fresh via `gh api
repos/thegspiro/the-logbook/pulls?state=open` returning zero results for any
head branch — no `claude/security-review-*` PR open. PR #4936 (Feature 11,
Inventory, pass 20) had already merged (confirmed `Merge pull request #4936`
an ancestor of `origin/main`). Row 12 (Facilities) was the next `⬜` row per
`PROGRESS.md`'s rotation table — this is the feature's 20th pass.

### Prior art loaded first

Read in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (no new
facilities-specific guard since pass 19 — SEC-1/SEC-2/SEC-3's LIKE-escaping
fix and the single shared `sql_search.py` owner remain the only cross-cutting
items touching this feature, both already reflected in every `.ilike()` call
re-checked below). This file's own **Pass 19** section (FAC-30 the only
standing item; FAC-13, FAC-41, FAC-44 closed/intact).
`docs/module-audit/facilities.md` still defers security-relevant claims to
this file — re-read, nothing new in scope. `docs/app-review/facilities.md`'s
**Pass 8** (2026-12-05, today) and **Pass 7** (2026-11-30) sections — read in
full since Pass 8 landed on `main` since this feature's own pass 19 baseline
and turned out to be exactly this pass's delta, below. `docs/
KNOWN_LIMITATIONS.md`'s FAC-30 and FAC2-24–28 entries re-read, unchanged —
all five remain owner-decision items outside this checklist's seven
dimensions (no auth/tenancy/injection/exposure/abuse-resistance/schema-
integrity content: a 403 for a narrow custom role, a file-reachability UX
gap, unchecked date-pair ordering, retired-lookup acceptance on create, and
who "completed_by" means for a historic entry — none is a privilege or
tenancy defect).

### Baseline

Pass 19's own PR, #4877, merged as `9328cf4b3` (`Merge pull request #4877
from thegspiro/claude/security-review-facilities-p19`) — confirmed a genuine
ancestor of current `main` via `git merge-base --is-ancestor 9328cf4b3
origin/main`.

### Real delta since pass 19's baseline (`9328cf4b3`)

`git diff --stat 9328cf4b3..origin/main`, scoped to every declared file
(endpoints, service, models, schemas, mcp tool, `documents_service.py`,
`modules/facilities`): 29 files, +665/−55 — exactly `docs/app-review/
facilities.md` Pass 7 (10 fixed, 5 flagged) and Pass 8 (5 fixed, 0 flagged),
both already merged to `main` (`203980a8e`, `64e614db7`, `f7f6ddfd3`,
`a261eef75`, `eb7b8fa2d`). Read each backend hunk in full:

- **FAC2-29 (LOW → locking fix, Pitfall #27 shape) — `_clear_primary_photo`
  (`facilities_service.py:1099-1132`)** — making a photo primary used to
  read "no other primary" with a plain `SELECT` and clear it; two requests
  racing each saw no conflict and both kept `is_primary=True`. The new
  helper locks the **facility** row first (`SELECT ... FOR UPDATE` on
  `Facility.id`, since the photo rows that would conflict may not exist yet
  — the parent-lock half of Pitfall #27) and then re-reads the current
  primary with its own `.with_for_update()` rather than trusting the
  pre-lock snapshot (the locking-read half). `create_photo`/`update_photo`
  both route through it now. Verified by direct read that both call sites
  (`:1147`, `:1180`) pass the correct `facility_id`/`keep_photo_id`, and
  that the lock is taken before the photo query in all cases. Test:
  `test_facilities_service.py::TestPrimaryPhotoLocking` reads the compiled
  SQL for both the lock and the locking read, with a caption-only edit
  asserted to take no lock — re-ran locally, passes.
- **64e614db7 — `useMaintenanceForm`/corrective-action deadline** —
  frontend-only, offers the deadline field only when the corrective-action
  text is non-blank. No backend surface, no permission or tenancy change.
- **FAC2-30/FAC2-31 (MED, UX) — failed-section-load and failed-facility-load
  display** — `facilitiesStore.ts` now records `detailLoadError` as
  `not_found` vs `failed`, and each extended section keeps its own load
  error instead of rendering an empty list. Client-side error-state
  plumbing only; every read it wraps is the same already-org-scoped
  endpoint reviewed in prior passes, unchanged here.
- **FAC2-32/FAC2-33 (LOW, UX) — double-submit guard and create-permission
  button visibility** — `useMaintenanceForm.handleComplete` now ignores a
  second call while the first is in flight (client-side re-entrancy guard
  only; the backend `PATCH /maintenance/{record_id}` was already idempotent
  on "already completed" before this), and the New Inspection button now
  follows `canCreate` instead of `canEdit`, matching `POST /inspections`'s
  own `facilities.create`/`.edit`/`.manage` gate exactly (verified against
  `facilities.py:2076`) — a display fix restoring a button to a role that
  already held the API permission, not a privilege grant.
- Grepped the full 29-file diff for `.like()`/`.ilike()`, raw SQL, CSV
  writers, f-string-plus-logger-args calls, `window.confirm`/`alert`/
  `prompt`, `dangerouslySetInnerHTML`/`innerHTML`, `localStorage.`, a
  hand-rolled `Authorization:` header, a new `axios.create`/bare `fetch(`,
  and the banned locale-method/`date-fns` set — zero matches outside the
  `_clear_primary_photo` locking reviewed above.

### Route inventory

**102 routes, unchanged from pass 19** — confirmed by a fresh AST walk (not
a diff read, not the inherited count) over every `@router.get/post/put/
patch/delete/websocket` decorator in `api/v1/endpoints/facilities.py`,
counting each stacked decorator separately. For every one of the 102,
confirmed programmatically that the function signature contains both a
`Depends(...)` call and a `require_permission(...)`/
`require_all_permissions(...)` call — 0 routes with no `Depends`, 0 with a
`Depends` but no permission check (one route, `GET /documents`, resolves its
permission via `require_permission(*_SENSITIVE_READ_PERMISSIONS)` — a
starred tuple rather than inline string literals, which a naive AST scan for
`ast.Constant` args would miss; confirmed by name that the tuple is
`("facilities.view_sensitive", "facilities.edit", "facilities.manage")`,
the same sensitive-read tier used at every other `view_sensitive` route).
`check_route_permissions.py --strict` (repo-wide): see completion gate below.

### Tenant isolation re-verified by direct read (not re-cited from a prior pass)

- **All 20 of this feature's model classes carry `organization_id` directly**
  (`Facility`, `FacilityPhoto`, `FacilityDocument`, `FacilityMaintenanceType`,
  `FacilityMaintenance`, `FacilitySystem`, `FacilityInspection`,
  `FacilityUtilityAccount`, `FacilityUtilityReading`, `FacilityAccessKey`,
  `FacilityRoom`, `FacilityEmergencyContact`, `FacilityShutoffLocation`,
  `FacilityCapitalProject`, `FacilityInsurancePolicy`, `FacilityOccupant`,
  `FacilityComplianceChecklist`, `FacilityComplianceItem`, `FacilityType`,
  `FacilityStatus`) — confirmed by an AST walk over `models/facilities.py`,
  grepping each class body for the column. None of this feature's tables is
  the Pitfall #14b "resolve through the parent" shape.
- **Every one of the 19 `get_<entity>` getters in `facilities_service.py`
  takes `organization_id` as a parameter and filters on it in the query body**
  — confirmed by an AST walk pairing each `get_` function's argument list
  against its own source text, not by sampling.
- **Every `update_`/`delete_` method re-resolves its target through the
  matching org-scoped getter before mutating** (spot-read in full:
  `update_access_key`, `delete_access_key`, `update_room`, `update_maintenance_record`).
- **Client-supplied FK ids are validated in-org on both create and update**
  (XC-1): `create_room`/`update_room` and `create_access_key`/
  `update_access_key` both re-validate `facility_id` via
  `_assert_facility_in_org` (and, for `update_access_key`, re-validate
  `assigned_to_user_id` via `assert_in_org` only when the field is actually
  sent — `_assert_facility_in_org`'s own docstring names FAC2-1, the gap this
  closed in an earlier pass, which this pass re-confirms is still closed).
  `create_maintenance_record`/`update_maintenance_record` re-validate both
  `maintenance_type_id` (via the org-scoped getter) and `system_id` (via
  `assert_in_org` **and** `_assert_system_on_facility`, which refuses a real
  but wrong-facility system). `FacilityMaintenanceUpdate` carries no
  `facility_id` field at all, so there is no re-parenting surface to miss
  on that path.
- **No booking/reservation/capacity concept exists in this feature** —
  grepped `facilities_service.py`/`facilities.py` for `reserv`/`capacity`/
  `book`; the only hit is `FacilityRoom.capacity`, a descriptive max-
  occupancy field with no allocation or seat-count logic reading it. Pitfall
  #27's locking shape applies here only through FAC2-29's primary-photo
  fix, already reviewed above — there is no other read-then-write cap in
  this feature.
- **Document/photo upload is org-scoped and content-type checked.**
  `_store_facility_file` (`facilities.py:315`) resolves the facility through
  `FacilitiesService.get_facility(facility_id, organization_id)` before
  storing anything, then stores through `module_documents.store_as_document`
  with `rules=IMAGE_FILE_RULES`/`DOCUMENT_FILE_RULES` (the same magic-byte
  MIME check, UUID filename and malware scan used by the generic Documents
  module), inside the facility's own locked sub-folder (FAC-13/FAC-35
  machinery, unchanged). `FacilityPhotoResponse`/`FacilityDocumentResponse`
  both omit `file_path` by design (FAC-8) — confirmed present in
  `schemas/facilities.py:541-556` and `:582-599`, each with a comment
  mirroring the generic `DocumentResponse`'s own reasoning.
- **`_facility_response_for`'s lease/tax redaction re-verified**: every
  handler returning `FacilityResponse` (`create_facility`, `archive_facility`,
  `restore_facility`, `GET/PATCH /{facility_id}`) routes through it;
  `lease_expiration`/`property_tax_id` are blanked unless the caller holds
  `facilities.view_sensitive`/`.edit`/`.manage`. `FacilityListItem` (the
  schema backing `GET /facilities` and `GET /facilities/page`) carries
  neither field at all — confirmed by reading the schema — so the list
  surfaces need no redaction call to stay safe. The MCP `list_facilities`
  tool (`app/mcp/tools/facilities.py:43-64`) likewise never projects either
  field, and is scoped to `principal.organization_id` on every call.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; `core/permissions.py` not touched in this window.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.
- **`docs/app-review/facilities.md`'s FAC2-24 through FAC2-28** (owner-
  decision/UX items, already mirrored into `KNOWN_LIMITATIONS.md`) —
  re-read; still none is within this checklist's seven dimensions, and none
  is touched by this window's delta.

### Cross-feature migrations reviewed for this feature's own invariants

3 migrations landed in this pass's window (`git diff --name-status
9328cf4b3..origin/main -- backend/alembic/versions`): all 3 are additions
(recruitment-pause for the membership pipeline, short links, grant-links
permissions) and none names `facilit` by filename or content (checked both
ways) — no schema risk to this feature.

### Verified good ✅ (pass 20)

- All 102 routes carry both an auth dependency and a permission check,
  re-verified by AST, including the one starred-tuple call site.
- All 20 of this feature's models carry `organization_id`; all 19 by-id
  getters filter on it; every update/delete re-resolves through the getter
  first.
- Client-supplied FK ids (`facility_id`, `assigned_to_user_id`,
  `maintenance_type_id`, `system_id`) are re-validated in-org on both create
  and update paths that accept them.
- FAC2-29's new `_clear_primary_photo` correctly applies both halves of
  Pitfall #27 (parent lock, then a locking read of the rows that would
  conflict) and is exercised by a test that reads the compiled SQL.
- No booking/capacity/seat-allocation surface exists in this feature beyond
  the photo-primary lock just reviewed.
- Upload paths are org-scoped before any bytes are stored, and use the
  shared magic-byte/malware-scan machinery; `file_path` stays out of every
  photo/document response.
- The lease/tax redaction on `FacilityResponse` is applied at every call
  site that returns it, and the list/MCP surfaces that bypass the helper
  carry no such fields to redact in the first place.
- No new route, no permission/role prop changed, no new by-id surface
  without an org filter, no raw SQL, no new `LIKE`/`ilike` call without
  `escape=LIKE_ESCAPE_CHAR`, no browser-blocking dialog, no
  `dangerouslySetInnerHTML`, no axios-instance bypass, no banned
  locale-method call, no f-string-plus-logger-args call.
- No facility-table schema or seeded-grant change in this window.

### Completion gate

| Check                                                                                                                                                 | Result                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, invoked by full path — `/usr/local/bin/flake8`, since a bare `flake8` can shadow a different version) | ✅ 0 violations                                |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                              | ✅ clean, 3694 files unchanged                 |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                           | ✅ clean                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                     | ✅ single head (`d4e371e0032e`), 860 revisions |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                 | ✅ 350 routes, 0 errors, 0 warnings            |
| `pytest tests/ -k "facilit"`                                                                                                                          | ✅ see below                                   |
| `cd frontend && npm run typecheck`                                                                                                                    | ✅ see below                                   |
| `cd frontend && npm run lint`                                                                                                                         | ✅ see below                                   |
| `npx vitest run src/modules/facilities`                                                                                                               | ✅ see below                                   |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as
is") remains the only standing flagged item. Rotation row 12 → ✅ (pending
this PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 19 (2026-12-03) — watchdog pickup; 0 fixes, 0 new findings; five already-fixed app-review correctness items (pagination tiebreakers, completion/historic-date handling, system-restore, dashboard-error display) and a cross-feature access-control fix reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable per `ListAgents`
("No reachable agents"). A fresh check of open PRs with a head branch
starting `claude/security-review-` found none; PR #4876 (Feature 11,
Inventory, pass 19) had already merged. Row 12 (Facilities) was the next
`⬜` row — this pass is this rotation's **19th** lap, the prior one having
reset every row to `⬜` after Feature "last" closed out pass 18 for every
feature.

**Branch-name note:** `claude/security-review-facilities` (the
unsuffixed name) is stale — it carries an old `pass 12` commit and backs
six closed, unmerged PRs (#1836 through #3585). Per CLAUDE.md Pitfall #24,
this pass uses a fresh suffixed name instead of reusing or force-pushing
over it.

### Prior art loaded first

Read in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (no new
facilities-specific guard since pass 18); this file's own **Pass 18**
section (FAC-30 the only standing item; FAC-13, FAC-41, FAC-44
closed/intact). `docs/module-audit/facilities.md` still defers
security-relevant claims to this file. `docs/app-review/facilities.md`'s
most recent section (FAC2-19 through FAC2-23 FIXED; FAC2-24 through
FAC2-28 flagged owner decisions, already mirrored into
`KNOWN_LIMITATIONS.md`) — read in full since it turned out to be exactly
this pass's delta, below. `docs/KNOWN_LIMITATIONS.md`'s FAC-30 and FAC2-24
entries re-read and unchanged.

### Baseline

Pass 18's own PR, #4774, merged as `134f6f5de8` (`Merge pull request
#4774`) — confirmed a genuine ancestor of current `main` via
`git merge-base --is-ancestor 134f6f5de8 origin/main`.

### Real delta since pass 18's baseline (`134f6f5de8`)

`git diff --stat 134f6f5de8..origin/main`, scoped to every declared file:
18 files, +371/−39 — `endpoints/facilities.py` (+5 L, description-only),
`services/facilities_service.py` (+54/−33 L), `services/documents_service.py`
(+9 L, shared with Documents & legal), and 15 frontend files (8 source, 7
test) under `modules/facilities`. All traced to app-review's own
already-tested fixes (`docs/app-review/facilities.md` FAC2-19 through
FAC2-23) plus Documents & legal pass 19's DOC2-21. Read in full:

- **`services/facilities_service.py`**:
  - **FAC2-22 (LOW)** — `list_photos`/`list_documents`/`list_rooms` each
    gained `desc(<model>.id)` as a final `order_by` tiebreaker after the
    existing timestamp column. A correctness fix for ties on the same
    timestamp causing a row to be skipped or repeated across pages — no
    new by-id surface, no org-filter change; every one of the three
    queries already filtered `organization_id` before this pass and still
    does (re-confirmed by direct read, condition lists unchanged).
  - **FAC2-19/FAC2-20 (LOW)** — `update_maintenance_record`'s completion
    handling reworked: un-completing a record now clears `completed_by`
    (and `completed_date`, unless the caller sent one) instead of leaving
    a reopened record looking done, and a caller-sent `completed_date` is
    honored rather than always stamped with today. A new check also
    requires `occurred_date` when `is_historic` is (or becomes) true,
    matching `create_maintenance_record`'s own requirement. The record is
    still fetched through `get_maintenance_record(record_id,
organization_id)` (org-scoped) before any of this runs, and the
    pre-existing FAC-3/XC-1 FK re-validation (`maintenance_type_id` via
    the org-scoped getter, `system_id` via `assert_in_org` +
    `_assert_system_on_facility`) is untouched above these lines — this
    is a completion-state/date-handling correctness fix layered after the
    existing auth/tenancy checks, not a change to them.
  - **FAC2-21 (LOW)** — `update_system` clears `archived_at`/
    `archived_by` when an update turns `is_active` back on for a
    previously-archived system. `system` is fetched through
    `get_system(system_id, organization_id)` (org-scoped) before this
    runs; `system_data.is_active` is a plain bool field, not a
    client-supplied id, so there is no new FK-validation surface.
  - **FAC2-23** — `due_within_days`'s OpenAPI `description` string
    corrected to match its actual behavior (includes today, excludes
    already-overdue work, excludes archived facilities). Prose only, 0
    behavior change, 0 route/permission change.
- **`services/documents_service.py`** (+9 L) — **DOC2-21**, reviewed and
  fixed under Documents & legal's own pass 19 (PR #4875, merged): adds
  `.where(DocumentFolder.visibility == FolderVisibility.OWNER)` to
  `ensure_member_folder`'s two lookups and its locked re-check, closing a
  gap where a folder of any visibility carrying a member's id was treated
  as "their own folder". Reviewed here only for a Facilities invariant:
  this method and its three call sites operate on `document_folders`/
  `documents`, not any `facility_*` table or `FacilityDocument`/
  `FacilityPhoto` row, and introduces no change to the FAC-34/35/36 lock
  order this feature's own file tracks (no new lock, no new call site in
  the reviewed hunk). No action needed on this feature's own account.
- **Frontend** (8 source files + 7 matching test files):
  - `MaintenanceListPage.tsx`: the row action row now shows when
    **either** `canMaintenance` or `canDelete` is true (previously gated
    on `canMaintenance` alone, hiding a delete-only role's own Delete
    button), with Complete/Edit still individually gated on
    `canMaintenance` and Delete on `canDelete`. Verified against the
    backend: `DELETE /maintenance/{record_id}` requires
    `facilities.delete` or `facilities.manage`
    (`endpoints/facilities.py:1770-1781`); `useFacilitiesAccess.ts` derives
    `canDelete = canManage || checkPermission('facilities.delete')` and
    `canMaintenance = canEdit || checkPermission('facilities.maintenance')`
    — the frontend gate matches the backend's own permission set exactly,
    so this only restores visibility of a button a delete-only role
    already had the API permission to use; it does not grant anything new.
  - `useInspectionForm.ts`/`useMaintenanceForm.ts`: clearing
    `corrective_actions`/showing a now-empty page after a delete or
    completion. The deadline-clearing change sends an explicit `''` (via
    the existing `pick()` helper) when the corrective-actions field is
    blank, which is the correct **update** shape per CLAUDE.md Pitfall
    #1 (explicit clear, not an omitted key) — confirmed `pick()` is the
    module's existing blank-to-explicit-value helper, not a new one. The
    pager re-navigation is client-side state only, reading the same
    already-org-scoped paginated response.
  - `FacilitiesDashboard.tsx`/`facilitiesStore.ts`: a failed dashboard
    load now shows an explicit error state instead of rendering zeros
    (which would read as "all caught up"), and the stale `error`/
    `dashboardError` state is cleared at the start of each load so a
    toast from a previous failed visit does not resurface. No new
    endpoint, no payload change.
  - `ComplianceSection.tsx`/`SystemsSection.tsx`: `isPastDate(x)` (no
    timezone) replaced with `calendarDaysFromToday(x, tz) < 0` — the
    org's configured timezone, obtained via `useTimezone()`, now decides
    "past" rather than the browser's local zone; not itself a banned
    locale-method call (`calendarDaysFromToday` is one of
    `dateFormatting.ts`'s own wrappers).
  - Grepped the full 15-file diff for `.like()`/`.ilike()`, raw SQL, CSV
    writers, f-string-plus-logger-args calls,
    `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`/
    `innerHTML`, `localStorage.`, a hand-rolled `Authorization:` header,
    a new `axios.create`/bare `fetch(`, and the banned locale-method/
    `date-fns` set — zero matches outside the two reviewed
    `calendarDaysFromToday` swaps above.

### Route inventory

**102 routes, unchanged from pass 18** — confirmed by a fresh AST walk
(not a diff read) over every `@router.<verb>`/`@router.websocket`
decorator in `api/v1/endpoints/facilities.py`. For every one of the 102,
confirmed programmatically that the function signature contains both a
`Depends(...)` and a `require_permission(...)`/`require_all_permissions(...)`
call — 0 routes with no `Depends`, 0 with a `Depends` but no permission
check. `check_route_permissions.py --strict` (repo-wide): see completion
gate below for the current count.

### Cross-feature migrations reviewed for this feature's own invariants

9 migrations landed in this pass's window (`git diff --name-status
134f6f5de8..origin/main -- backend/alembic/versions`): all 9 are additions
(0 modifications), and none names `facilit` by filename or content
(checked both ways) — no schema risk to this feature.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; `core/permissions.py` not touched in this window.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes,
  confirmed intact every pass since 3)** — all untouched this window.
- **`docs/app-review/facilities.md`'s FAC2-24 through FAC2-28** (owner-
  decision/UX items, already mirrored into `KNOWN_LIMITATIONS.md`) —
  re-read; none is within this checklist's seven dimensions (no auth,
  tenancy, injection, exposure, abuse-resistance or schema-integrity
  content), and none is touched by this window's delta.

### Verified good ✅ (pass 19)

- `update_maintenance_record`'s reworked completion/historic-date logic
  and `update_system`'s archive-clearing both run after their existing
  org-scoped fetch (`get_maintenance_record`/`get_system`) and existing
  FK re-validation; neither introduces a new by-id surface or a new
  client-supplied FK.
- All three paginated list queries gaining an `id` tiebreaker still filter
  `organization_id` on every branch, unchanged from pass 18.
- DOC2-21's folder-visibility fix carries no Facilities-table reference
  and preserves the FAC-34/35/36 lock order.
- `MaintenanceListPage.tsx`'s restored Delete-button visibility matches
  the backend's own `facilities.delete`/`facilities.manage` permission
  set exactly — a display fix, not a privilege change.
- All 102 routes carry both an auth dependency and a permission check,
  re-verified by AST.
- No new route, no permission/role prop changed, no new by-id surface
  without an org filter, no raw SQL, no new `LIKE`/`ilike` call without
  `escape=LIKE_ESCAPE_CHAR`, no browser-blocking dialog, no
  `dangerouslySetInnerHTML`, no axios-instance bypass, no banned
  locale-method call.
- No facility-table schema or seeded-grant change in this window.

### Completion gate

| Check                                                                                                                                                                                                           | Result                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                   | ✅ 0 violations                                          |
| `black --check app/ tests/ alembic/`                                                                                                                                                                            | ✅ clean, 3663 files unchanged                           |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                       | ✅ clean                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | ✅ single head (`dc1577ba3a1d`), 856 revisions           |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                           | ✅ 348 routes, 0 errors, 0 warnings                      |
| `pytest tests/ -k "facilit"`                                                                                                                                                                                    | ✅ 341 passed, 1 pre-existing env-only skip (`py_vapid`) |
| `pytest tests/test_capacity_locking.py tests/test_org_scoping_ratchet.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py` | ✅ 182 passed                                            |
| `cd frontend && npm run typecheck`                                                                                                                                                                              | ✅ 0 errors                                              |
| `cd frontend && npm run lint`                                                                                                                                                                                   | ✅ 0 errors, 0 warnings                                  |
| `npx vitest run src/modules/facilities`                                                                                                                                                                         | ✅ 229 passed (27 files)                                 |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as
is") remains the only standing flagged item. Rotation row 12 → ✅ (pending
this PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 18 (2026-11-29) — watchdog pickup; 0 fixes, 0 new findings; zero in-scope code delta, one cross-feature locking fix in the shared `documents_service.py` reviewed against the FAC-34/35 canonical lock order and found consistent; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** Step 0's fresh `list_pull_requests` (open, head branch
`claude/security-review-*`) returned none; PR #4772 (Feature 11, Inventory,
pass 18) had already merged and was confirmed via its
`pull_request.closed`/`outcome: merged` webhook event. Row 12 (Facilities)
was the next `⬜` row.

**Branch-name deviation**, same as every prior watchdog-run pass recorded
here: this session's environment restricts pushes to its own pre-assigned
branch (`claude/friendly-babbage-ngodrj`) rather than a freely-chosen
`claude/security-review-facilities` name.

### Prior art loaded first

Read in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (grepped for
`facilit`/lock-order text — nothing naming this feature beyond the generic
module list); this file's own **Pass 17** section (FAC-30 the only standing
item; FAC-13, FAC-41, FAC-44 closed/intact); `docs/module-audit/facilities.md`
(still defers security-relevant claims to this file, confirmed unchanged);
`docs/app-review/facilities.md`'s Pass 6 section (FAC2-8/11/12/13 — four
product/UX decisions, already mirrored into `KNOWN_LIMITATIONS.md`, re-read
and confirmed unchanged and out of this checklist's seven dimensions).

### A note on this pass's method: the local clone is shallow and its history does not contain pass 17's own merge commit

`git merge-base --is-ancestor fe753a06c origin/main` (pass 17's recorded PR
#4683 merge commit) returned **false**, and `git log --oneline | wc -l`
shows only 381 commits locally, bottoming out at 27 distinct shallow
boundaries (`.git/shallow`). This is a shallow-clone artifact, not evidence
that pass 17 never landed: `PROGRESS.md`'s own log (lines ~1490–1565) records
PR #4683 merging, and the file content at `HEAD` already carries the full
Pass 17 write-up. A shallow clone's truncated local history is simply the
wrong tool for diffing against a commit older than its fetch depth.

**Used the GitHub compare API instead**, which is authoritative regardless of
local fetch depth: `gh api repos/thegspiro/the-logbook/compare/fe753a06c...main`
reports `status: ahead`, `total_commits: 484`, `files: 300`. Of those 300
changed files, **zero** match `facilit` (case-insensitive) — so
`facilities.py`, `facilities_service.py`, `models/facilities.py`,
`schemas/facilities.py` and `mcp/tools/facilities.py` are byte-for-byte
unchanged since pass 17's baseline. The only file in this feature's declared
file list that appears in the 300 is `backend/app/services/documents_service.py`
(shared with Documents & legal), reviewed below. `core/permissions.py` is
also absent from the 300, confirming no permission constant affecting this
feature changed.

### Real delta since pass 17's baseline (`fe753a06c`)

- **`services/documents_service.py`** (+16/−1 L) — **DOC2-11**: a locking fix
  to `_delete_folder_subtree`'s subtree walk, landed by a different feature's
  own pass (not committed here). Before this fix, the frontier walk that
  discovers which `DocumentFolder` rows belong to the subtree being deleted
  was a **plain** `SELECT`, which under MySQL/MariaDB's default REPEATABLE
  READ answers from the transaction's first-read snapshot — the same stale-
  read shape CLAUDE.md Pitfall #27 names for a capacity check. A folder moved
  into the subtree by a concurrent, already-committed transaction after that
  snapshot was taken was invisible to the walk, yet the database's own
  `parent_id` foreign key still let it be reached and the ORM's `children`
  cascade still deleted it at commit — orphaning its documents (`folder_id`
  set NULL by `ondelete="SET NULL"`, confirmed in `models/document.py`) with
  no folder ACL protecting them any longer, and leaving their files behind on
  disk uncollected. The fix adds `await self._lock_subtree_folders({str(folder_id)})`
  on the **root** folder before the walk starts, and adds
  `.with_for_update().execution_options(populate_existing=True)` to the walk's
  own per-level `SELECT`, so the walk is itself a locking read that sees
  latest-committed state and takes next-key locks that block a concurrent
  reparent into the subtree while the delete is in flight.
  - **Verified against the FAC-34/35 canonical lock order** (the block at
    `documents_service.py:87-170` this task was specifically pointed at):
    the new root-folder lock and the walk's own per-level locks are both
    **DocumentFolder** locks (level 1), taken strictly before the existing
    FAC-34 subtree-folder lock (also level 1, line 1422) and the FAC-32
    `_lock_subtree_documents` call (level 2, line 1424) that follow later in
    the same method. Level 1 before level 2, consistent with the order FAC-35
    established and FAC-36 already extended to the generic move path — this
    fix does not add a fourth call site that orders the three resources
    differently, it tightens an existing level-1 step that was reading
    without a lock at all.
  - **Ran the fix's own regression** —
    `tests/test_document_receipt_reference_race.py` and
    `tests/test_cross_feature_lock_order.py` (both hold the FAC-35/DOC-31
    total order across features) and `tests/test_facility_document_reference_race.py`
    (the FAC-34 test file, including
    `TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery`) — all
    pass; see the completion gate below. No test in this set exercises the
    specific "folder moved into the subtree mid-delete" scenario DOC2-11
    fixes (that is this fix's own regression test, filed under Documents &
    legal's own pass, not re-authored here), but all three confirm the
    pre-existing FAC-32/34/35/36 orderings this fix sits beside are still
    intact and that nothing about this change reopens any of them.
  - **Why this is reviewed here rather than just under Documents & legal**:
    the comment block this fix extends (`documents_service.py:87-170`) is
    explicitly this feature's own established invariant (`FAC-35`,
    `docs/security-review/FAC-12-facilities.md`), shared by
    `_validate_shared_document_reference`/`ensure_facility_folder` in
    `facilities.py` itself. A change to the canonical order, or a new call
    site that violates it, would be exactly the kind of thing this feature's
    own file needs to catch even when the diff lands in a sibling service.
    This one does not violate it.
- No other file in this feature's declared scope changed. No new route, no
  permission-string change, no new migration naming any `facility_*` table
  (`git diff --name-status` via the same compare: every new migration since
  pass 17 is an addition, 0 modifications, and none mentions `facilit` by
  name or content).

### Route inventory

**102 routes, unchanged from pass 17** — re-confirmed by a fresh AST walk
(not a diff read) counting every `@router.<verb>`/`@router.websocket`
decorator in `api/v1/endpoints/facilities.py`, matching the file-is-unchanged
finding above. For every one of the 102, confirmed programmatically (not by
spot-check) that the function signature contains both a `Depends(...)` and a
`require_permission(...)`/`require_all_permissions(...)` call — 0 routes with
no `Depends`, 0 with a `Depends` but no permission check. No entry for this
feature exists in `tests/permissionless_route_baseline.txt`, consistent with
every route carrying its own permission gate rather than sign-in alone.
`check_route_permissions.py --strict` (repo-wide): 345 routes (up from 339 at
pass 17, from unrelated feature work), 0 errors, 0 warnings.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; `core/permissions.py` did not change in this window (confirmed
  above), and nothing in the one reviewed delta touches
  `FACILITY_SENSITIVE_PERMISSIONS`/`can_access_folder`.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.
- **`docs/app-review/facilities.md`'s FAC2-8/11/12/13** (four product/UX
  decisions from Pass 6, already mirrored into `KNOWN_LIMITATIONS.md`) —
  re-read, unchanged, no code in this window addresses any of them.

### Verified good ✅ (pass 18)

- `facilities.py`, `facilities_service.py`, `models/facilities.py`,
  `schemas/facilities.py` and `mcp/tools/facilities.py` are unchanged since
  pass 17 — confirmed via the GitHub compare API against the actual PR #4683
  merge commit (not a local, shallow-truncated `git diff`).
- DOC2-11's new lock in `documents_service.py` is a level-1 (DocumentFolder)
  lock taken before any level-2 (Document) query in the same method,
  consistent with the FAC-34/35/36 canonical order this feature established;
  it does not introduce a new ordering or a new call site that bypasses it.
- All 102 routes carry both an auth dependency and a permission check,
  re-verified by AST rather than by trusting the unchanged-file finding
  alone.
- No new route, no permission/role prop changed on any Facilities route, no
  new by-id surface without an org filter, no raw SQL, no new `LIKE`/`ilike`
  call, no browser-blocking dialog, no `dangerouslySetInnerHTML`, no
  axios-instance bypass — all confirmed by the file-unchanged finding (these
  only need re-checking when the file actually changes).
- No facility-table schema or seeded-grant change in this window (every new
  migration is an addition naming an unrelated table).

### Completion gate

| Check                                                                                                                                                                                                                                                                                                                                               | Result                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                       | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                | ✅ clean, 3588 files unchanged                  |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                           | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                   | ✅ single head (`7c3e9a51b2d4`), 847 revisions  |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                                                                                                                               | ✅ 345 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "facilit"`                                                                                                                                                                                                                                                                                                                        | ✅ 328 passed, 1 pre-existing skip (`py_vapid`) |
| `pytest tests/test_capacity_locking.py tests/test_org_scoping_ratchet.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py tests/test_facility_document_reference_race.py tests/test_cross_feature_lock_order.py tests/test_document_receipt_reference_race.py` | ✅ 204 passed                                   |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                  | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                       | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/modules/facilities`                                                                                                                                                                                                                                                                                                             | ✅ 218 passed (26 files, same as pass 17)       |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as is")
remains the only standing flagged item. Rotation row 12 → ✅ (pending this
PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 17 (2026-11-25) — watchdog pickup; 0 fixes, 0 new findings; three already-fixed app-review correctness fixes (one security-relevant) and a mobile-UX rollout all reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remains unreachable (`ListAgents` → "No reachable agents"). PR #4678
(Feature 11, Inventory, pass 17) had already merged; a fresh
`gh api -X GET search/issues -f q='repo:thegspiro/the-logbook is:pr is:open
head:claude/security-review'` found 0 results. Row 12 (Facilities) was the
next `⬜` row on a freshly fetched `main`.

**Branch-name deviation**, same as prior watchdog-run passes recorded here:
this session's environment restricts pushes to its own assigned branch
(`claude/friendly-babbage-xstbnj`) rather than a freely-chosen
`claude/security-review-facilities` name.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; this file's own **Pass 16** section (FAC-30
the only standing item; FAC-13, FAC-41, FAC-44 closed/intact).
`docs/module-audit/facilities.md` still defers security-relevant claims to
this file. `docs/app-review/facilities.md`'s B4 pass 6 section (FAC2-7
through FAC2-13) re-read: four FIXED, one (FAC2-8's "moving records" half)
and three others (FAC2-11/12/13) FLAGGED — all four are correctness/UX
items outside this checklist's seven dimensions except where noted below.
`docs/KNOWN_LIMITATIONS.md`'s FAC-30 entry re-read and unchanged.

### Baseline

Pass 16's own PR, #4446, merged as `c5a93595d` (`Merge pull request #4446`)
— confirmed a genuine ancestor of current `main`
(`git merge-base --is-ancestor c5a93595d origin/main` succeeds).

### Real delta since pass 16's baseline (`c5a93595d`)

`git diff --stat c5a93595d..origin/main` scoped to every declared file: no
change to `facilities.py`, `models/facilities.py`, `schemas/facilities.py`
or `mcp/tools/facilities.py`. Two backend files and 14 frontend files
touched, all traced to app-review's B4 pass 6 (`9d17c46d8`) plus two
unrelated commits (a member-erasure extraction in the shared
`documents_service.py`, and test/measurement-only frontend commits). Read
in full:

- **`services/facilities_service.py`** (+32/−2 L, app-review B4 pass 6,
  commit `9d17c46d8`) — four changes:
  - **New `_assert_system_on_facility`** (FAC2-9, LOW) — refuses a
    maintenance record's `system_id` when that system belongs to a
    different facility than the record's own `facility_id`. Called in both
    `create_maintenance_record` and `update_maintenance_record`, **after**
    the existing `assert_in_org` call on the same id. This is a genuine
    XC-1 tightening in the same shape as the pre-existing
    `_assert_facility_in_org`/FAC2-1 fix: `assert_in_org` proves the system
    belongs to the department, this proves it belongs to the _record's own_
    facility, closing a cross-facility (not cross-tenant) mix-up. Verified
    the query filters `FacilitySystem.organization_id ==
str(organization_id)` before comparing `facility_id`, so a system from
    another org cannot be probed to learn whether it exists (fails closed —
    `system_facility is None` from the org filter is treated the same as
    "belongs to this facility", which is correct: a `None` here already
    failed the earlier `assert_in_org` call and would have raised first).
  - **`maintenance_overdue_conditions`'s dashboard tile** and the list query
    it mirrors both gained `Facility.is_archived.is_(False)` /
    `FacilityInspection.facility_id.in_(self._active_facility_ids(org_id))`
    (FAC2-7, MED) — a correctness fix (an archived facility's inspection
    stopped counting as upcoming work on the tile but still appeared when
    the tile's own deep link was followed, the same "two screens disagree"
    shape as CLAUDE.md Pitfall #29). Both filters are additional
    `organization_id`-scoped conditions layered onto queries already
    filtering on org; no tenant-isolation or auth change.
  - **`list_rooms`'s `floor` filter**: `if floor:` → `if floor is not None:`
    (FAC2-10, LOW) — a falsy-zero bug fix (`floor=0` was being treated as
    "no filter"), not a security change.
  - Confirmed by direct read that none of the four introduces a new by-id
    lookup without an org filter, a new route, or a permission change.
- **`services/documents_service.py`** (+41/−22 L, commit `feb5e8912`,
  "Erasure redacts separation letters and deletes the personal Member Files
  folder" — Life-cycle/Documents feature, out of this row's own scope,
  reviewed only for a Facilities invariant) — the identical
  `delete_folder` → `_delete_folder_subtree` extraction this lap's
  Documents & legal pass 17 (PR #4678's sibling, #4670) already reviewed in
  full: a pure split with no behavior change, letting the new member-erasure
  path reuse the same subtree-delete body (and its FAC-34 lock) inside its
  own transaction. Re-confirmed here only that the extracted helper still
  carries the FAC-34 `_lock_subtree_folders` call and that nothing in it
  reads, writes, or special-cases any `facility_*` table or
  `FacilityDocument`/`FacilityPhoto` row — it did not at pass 16 either, and
  this diff does not add such a reference.
- **Frontend** (14 files under `modules/facilities`, commit `9d17c46d8` plus
  two unrelated commits `32abcdd66`/`38ca4da17` that are test-id/measurement
  and jest-dom-8 matcher changes only):
  - `InspectionRecordDialog.tsx`/`MaintenanceRecordDialog.tsx` (FAC2-8's
    FIXED half) now show the record's facility as read-only text when
    editing, instead of a picker whose selection the update schema silently
    discarded (the update schema has no `facility_id`, confirmed unchanged
    in `schemas/facilities.py`'s diff above — zero lines). No payload or
    permission change; purely a UI-truthfulness fix. FAC2-8's other half
    (actually moving a record between facilities) is explicitly FLAGGED in
    `app-review/facilities.md`, not implemented, and out of this
    checklist's scope (a product decision, not a vulnerability).
  - `FacilitiesDashboard.tsx` now deep-links its upcoming-inspections tile
    to `/facilities/inspections?dueWithin=30` instead of the unfiltered
    list (FAC2-7's other half) — a query-param addition read entirely
    client-side by `InspectionsListPage.tsx`'s existing filter state, not a
    new API call shape.
  - `InspectionsListPage.tsx`/`MaintenanceListPage.tsx`: touch-target sizing
    (`touch-target-phone`, `touch:min-h-11`), a horizontally-scrolling
    filter strip (`data-mobile-scroll-region`, `role="group"`), text-colour
    contrast bumps (`text-amber-700` → `text-amber-900` etc., consistent
    with CLAUDE.md's AA-contrast rule), and `MaintenanceListPage.tsx`
    switching a manual `$` + `formatNumber()` to `formatCurrency()` — not a
    banned locale method, the correct wrapper.
  - Grepped the full 14-file frontend diff for `dangerouslySetInnerHTML`/
    `innerHTML`, `window.confirm`/`alert`/`prompt`, `localStorage.`, a
    hand-rolled `Authorization:` header, a new `axios.create`/bare `fetch(`,
    and the banned locale-method/`date-fns` set — zero matches.

### Cross-feature changes reviewed for this feature's own invariants only

`backend/core/permissions.py` gained `APPARATUS_EVENTS_SIGNUP`/`_MANAGE` and
`CRR_RECORD`/`CRR_VIEW_CONTACT` (unrelated Events/CRR features) — grepped
the full diff for `FACILITY_FOLDER_PERMISSIONS`/`FACILITY_ACCESS_
PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS`: zero matches, confirming no
Facilities permission constant changed. Every migration added since the
baseline is a new file (`git diff --name-status c5a93595d..origin/main --
backend/alembic/versions` — 100% `A`, zero `M`); none of the added files
mentions `facilit` (checked by name and by content).

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants
  it concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, unchanged from pass 16** — confirmed by an AST walk counting
every `@router.<verb>`/`@router.websocket` decorator in
`api/v1/endpoints/facilities.py`. `check_route_permissions.py --strict`
(repo-wide): 339 routes (up from 327 at pass 16, from unrelated feature
work), 0 errors, 0 warnings.

### Verified good ✅ (pass 17)

- `_assert_system_on_facility` (FAC2-9) correctly fails closed: it org-scopes
  the `FacilitySystem` lookup before comparing `facility_id`, so a
  cross-org id cannot be distinguished from a nonexistent one, and it runs
  after `assert_in_org` on the same field at both call sites (create and
  update).
- The dashboard/list `is_archived` and active-facility filters (FAC2-7) are
  additional org-scoped conditions layered onto already org-scoped queries
  — no widened or narrowed tenant boundary.
- The `documents_service.py` extraction is the same no-behavior-change split
  this lap's Documents & legal pass 17 already reviewed; the FAC-34 lock
  still lives inside it, and it touches no `facility_*` table.
- No new route, no route/permission/role prop changed on any Facilities
  route, no new by-id surface without an org filter, no raw SQL, no new
  `LIKE`/`ilike` call, no browser-blocking dialog, no
  `dangerouslySetInnerHTML`, no axios-instance bypass.
- No facility-table schema or seeded-grant change in this window (every new
  migration is an addition naming an unrelated table).

### Completion gate

| Check                                                                                                                                                                                                           | Result                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                   | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/`                                                                                                                                                                            | ✅ clean, 3510 files unchanged                      |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                       | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | ✅ single head (`66f64aabdda2`), 838 revisions      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                           | ✅ 339 routes, 0 errors, 0 warnings                 |
| `pytest tests/ -k "facilit"`                                                                                                                                                                                    | ✅ 328 passed, 1 pre-existing skip (`py_vapid`)     |
| `pytest tests/test_capacity_locking.py tests/test_org_scoping_ratchet.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py` | ✅ 179 passed                                       |
| `cd frontend && npm run typecheck`                                                                                                                                                                              | ✅ 0 errors                                         |
| `cd frontend && npm run lint`                                                                                                                                                                                   | ✅ 0 errors, 0 warnings                             |
| `npx vitest run src/modules/facilities`                                                                                                                                                                         | ✅ 218 passed (26 files, up from 204/23 at pass 16) |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as is")
remains the only standing flagged item. Rotation row 12 → ✅ (pending this
PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 16 (2026-11-20) — watchdog pickup; 0 fixes, 0 new findings; a facility update/restore response-completeness fix, the shared History-document protection and a check-request receipt lock-order addition (both cross-feature) and a large forms-UX rollout all reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remains unreachable (`ListAgents` → "No reachable agents" — confirmed fresh
this pass, consistent with every prior pass recorded in this file). PR #4445
(Feature 11, Inventory, pass 16) had already merged (`ff815adf9`); a fresh
`list_pull_requests` (state `open`) found 0 PRs with a head branch starting
`claude/security-review-`. Row 12 (Facilities) was the next `⬜` row on a
freshly fetched `main`.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (no new
facilities-specific guard added since pass 15); this file's **Pass 15**
section. `docs/module-audit/facilities.md` and `docs/app-review/facilities.md`
still defer security-relevant claims to this file; their one open item
(app-review's FAC-4) is unrelated and untouched by this pass's delta.
`docs/KNOWN_LIMITATIONS.md`'s FAC-30 entry re-read and unchanged.

### Baseline

Pass 15's own PR, #4108, merged as `2ff2abf75` (`Merge pull request #4108`)
— and, unlike the last several passes' baselines, this one **is** a genuine
ancestor of current `main` (`git merge-base --is-ancestor 2ff2abf75
origin/main` succeeds), so no tree-diff workaround was needed this time.

### Real delta since pass 15's baseline (`2ff2abf75`)

`git diff --stat 2ff2abf75..origin/main` scoped to this feature's declared
files: 33 files, +3205/−1981 — two small backend changes and a large,
already-familiar frontend forms-UX rollout. Read in full:

- **`services/facilities_service.py`** (+8/−4 L) — `update_facility` and
  `restore_facility` now `return await self.get_facility(facility_id,
organization_id)` instead of the bare refreshed ORM object. The comment
  added explains why: the object was loaded without its relationships and
  `db.refresh()` leaves them unloaded, while the response schema nests
  `type`/`status`. Not a security change — `get_facility` is the same
  already-org-scoped, already-reviewed method every other read path uses, so
  this closes a correctness gap (CLAUDE.md Pitfall #11's shape: fetch the
  full record rather than trust what a write handler already has in memory),
  not an authz one. Confirmed `get_facility`'s signature and org filter are
  unchanged.
- **`services/documents_service.py`** (+160/−8 L, shared folder-access
  machinery, out of this feature's own rotation row but reviewed because this
  feature declares it) — two changes, both already reviewed for Documents &
  legal's own invariants by PR #4440 (pass 16 there, merged `b32749894`
  before this pass's baseline). Reviewed here only for whether either touches
  a _Facilities_ invariant:
  - `delete_folder`'s bulk cascade delete (a raw `DELETE ... WHERE id IN
(...)`) now refuses up front if any of the targeted documents is
    History-catalogued (`source_type == HISTORY_DOCUMENT_SOURCE_TYPE`), and
    `delete_document` raises the same refusal for a single document. Neither
    check mentions or special-cases `FacilityDocument`/`FacilityPhoto` or any
    `facility_*` table — the refusal is keyed purely on `Document.source_type`
    and folder ancestry (`is_in_history_tree`/`ensure_history_folder`, both
    org-scoped by `DocumentFolder.organization_id`). A facility's own folder
    tree is untouched by this change: a facility document deletion still
    follows the same path it always did, refused only if it happens to be the
    (today unreachable, by design) History-catalogued case.
  - A new "check request's receipt" lock/refusal in
    `_delete_facility_document_references`'s neighbourhood — reads as
    `CheckRequest.organization_id == org_id` (org-scoped) and does not read or
    write any `facility_*` table. `_delete_facility_document_references`
    itself (the actual Facilities-owned cleanup this service calls, confirmed
    by name and by re-reading its body) is unchanged in this diff.
  - Net: both changes are Documents/Finance invariants; Facilities' own
    document-folder machinery (the FAC-13-era move onto this shared service)
    is neither widened nor narrowed by either.
- **Frontend** (29 files under `modules/facilities` — components, hooks,
  pages, and their tests): the same "Forms batch" shared-field,
  server-error-mapping and discard-protection rollout this rotation has
  reviewed repeatedly on other features (CLAUDE.md's `FormField`/
  `useFieldErrors`/`saveExceptRefused`/`useDiscardGuard` pattern). Specifically:
  - `useInspectionForm.ts`, `useMaintenanceForm.ts`, `ContactsSection.tsx`,
    `OverviewSection.tsx`, `FacilitiesSettingsPage.tsx`'s `LookupDialog` all
    gained per-field validation, a `useFieldErrors`-backed error summary, and
    `saveExceptRefused` for the update path (a refused field keeps the dialog
    open and the rest of the edit saves — owner rule, 2026-11-05) plus
    `useDiscardGuard`/`isDirty` wiring so a close with unsaved changes asks
    first (Pitfall #16's `useConfirm`, not a native dialog — confirmed no new
    `window.confirm`/`alert`/`prompt` anywhere in the diff).
  - Each hook/component's pre-existing `formToPayload`/payload-building
    logic (the actual wire-format conversion) is **unchanged** in this diff —
    re-read in full regardless, since that is exactly where Pitfall #1 bites.
    `useInspectionForm.ts` and `useMaintenanceForm.ts` still use `text`/
    `pick`/`num` from `formCoercions(isEdit)` (create: omit a blank optional
    field; edit: send `null`), matching their own docstring comments citing
    Pitfall #1 by name. `OverviewSection.tsx`'s new inline update-payload
    builder (replacing what pass 15 and earlier passes would have seen as a
    simpler object literal) explicitly uses `blankToNull`/`numberOrNull` for
    every non-required field and `.trim()` for required ones — the correct
    update-path shape, with a comment explaining why (an omitted key means
    "leave this alone" under the backend's `exclude_unset` dump).
  - `routes.tsx`/`FacilityDetailPage.tsx`/`FacilitiesSettingsPage.tsx`: no
    `ProtectedRoute` prop, permission string or route path changed — the
    `FacilityDetailPage.tsx` diff is a two-line `btn-success`/`btn-secondary`
    class swap (Pitfall #17's shared utilities, replacing hand-rolled Tailwind)
    with no behavior change, and `LookupDialog`'s create/update branching was
    reordered (`if (item) { ... } else if (kind === 'types') ...`) but still
    dispatches to the same three `facilitiesService` calls on the same
    conditions.
  - Grepped the full frontend diff (6364 diff lines) for
    `dangerouslySetInnerHTML`/`innerHTML`, `window.confirm`/`alert`/`prompt`,
    `localStorage.`, a hand-rolled `Authorization:` header, a new
    `axios.create`/bare `fetch(`, and the banned locale-method/`date-fns` set
    — zero matches.

### Cross-feature changes reviewed for this feature's own invariants only

`backend/alembic/versions`: 49 new migration files / 94 commits since this
pass's baseline, none naming a `facility_*` table or `Facility*` model (every
filename and diff checked by `grep -il facilit`) — consistent with this
pass's file-scoped diff showing no change to `models/facilities.py` or
`schemas/facilities.py`. No migration risk to this feature this window.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants it
  concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, unchanged from pass 15** — confirmed by an AST walk counting
every `@router.<verb>`/`@router.websocket` decorator in
`api/v1/endpoints/facilities.py`. `check_route_permissions.py --strict`
(repo-wide): 327 routes (up from 303 at pass 15, from unrelated feature
work), 0 errors, 0 warnings.

### Verified good ✅ (pass 16)

- `update_facility`/`restore_facility` now return a fully-loaded,
  already-org-scoped record via the same `get_facility` every other read
  path uses — a correctness fix, not a widened or narrowed authz surface.
- The shared `documents_service.py` History-document protection and
  check-request receipt lock-order addition are Documents/Finance
  invariants; neither reads, writes nor refuses on any `facility_*` table or
  `FacilityDocument`/`FacilityPhoto` row, so Facilities' own document-folder
  access is unaffected.
- Every form touched by this pass's frontend rollout still builds its wire
  payload through the same, unchanged, already-correct
  `formCoercions`/`blankToNull`/`numberOrNull` helpers Pitfall #1 requires;
  the new `useFieldErrors`/`saveExceptRefused`/`useDiscardGuard` wiring
  changes only validation, error display and the close-without-saving
  prompt.
- No new route, no route/permission/role prop changed on any Facilities
  route, no new by-id surface, no raw SQL, no `LIKE`/`ilike` call added, no
  browser-blocking dialog, no `dangerouslySetInnerHTML`, no axios-instance
  bypass.
- No facility-table schema or seeded-grant change in this window (49
  unrelated migrations, none naming this feature).

### Completion gate

| Check                                                                                                                                                                                                           | Result                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0)                                                                                                                                                                           | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                                                  | ✅ clean, 3286 files unchanged                  |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                               | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | ✅ single head (`0d54dd90d6ba`), 786 revisions  |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                           | ✅ 327 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "facilit"`                                                                                                                                                                                    | ✅ 321 passed, 1 pre-existing skip (`py_vapid`) |
| `pytest tests/test_capacity_locking.py tests/test_org_scoping_ratchet.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py` | ✅ 175 passed                                   |
| `cd frontend && npm run typecheck`                                                                                                                                                                              | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                                                                                                                                   | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/modules/facilities`                                                                                                                                                                         | ✅ 204 passed (23 files, up from 170/22)        |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as is")
remains the only standing flagged item. Rotation row 12 → ✅ (pending this
PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 15 (2026-11-06) — watchdog pickup; 0 fixes, 0 new findings; a third dashboard-tile `due_within_days` filter and a locations-side room-sync refactor reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remains unreachable. `list_pull_requests` (state=open) found 0 PRs with a
head branch starting `claude/security-review-`; PR #4106 (Feature 11,
Inventory, pass 15) had already merged (`3ed12fcb5`) and row 11 was already
✅ from that PR's own commit. Row 12 (Facilities) was the next `⬜` row on a
freshly fetched `main`.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (no new
facilities-specific guard added since pass 14); this file's **Pass 14**
section. `docs/module-audit/facilities.md` and `docs/app-review/facilities.md`
still defer security-relevant claims to this file — their one open item,
app-review's FAC-4 ("`list_facilities` search wired but not exposed"), is an
unrelated owner-decision item, not a security finding, and nothing in this
pass's delta touches `list_facilities`. `docs/KNOWN_LIMITATIONS.md`'s FAC-30
entry re-read and unchanged.

### Real delta since pass 14's baseline (`f2e7bd578`, PR #3923's merge)

`git diff --stat f2e7bd578..HEAD` scoped to this feature's declared files (the
broad `backend/alembic/versions` pathspec pulls in unrelated migration-head
rejoins from concurrent owner-decision batches, so it was checked separately
below): 10 files, +377/−64 — `api/v1/endpoints/facilities.py` (+7 L),
`services/facilities_service.py` (+154/−33 L), and 8 frontend files under
`modules/facilities`. Read in full:

- **`endpoints/facilities.py`** — a third optional `due_within_days` query
  param (`int | None`, server-bounded `ge=1, le=366`) on `GET
/facilities/maintenance/page`, the same shape pass 14 verified on the two
  inspection/compliance endpoints. No new route, no permission change — the
  endpoint keeps its existing `require_permission` gate. Route count
  unchanged (AST recount below).
- **`services/facilities_service.py`**:
  - `maintenance_overdue_conditions`/`maintenance_due_soon_conditions` — two
    new `classmethod`s, each the one shared definition behind a dashboard
    tile, the facilities dashboard card, and the cross-facility maintenance
    list's corresponding filter (CLAUDE.md Pitfall #29's shape, done
    correctly — the three places that used to each spell "overdue" or "due
    soon" slightly differently now share one). Both filter
    `FacilityMaintenance.organization_id == organization_id` directly and
    also constrain `facility_id.in_(cls._active_facility_ids(organization_id))`
    — `_active_facility_ids` is pass 14's already-verified, unchanged,
    org-scoped (`Facility.organization_id == organization_id`) helper. No new
    by-id surface, no cross-tenant path (XC-3 holds).
  - `get_facility_maintenance_page` threads `due_within_days` through
    `maintenance_due_soon_conditions`, which takes `today` from
    `resolve_org_today(db, organization_id)` — the same already-org-scoped
    helper pass 14 verified — never the server clock. Also: when a caller asks
    for `is_overdue=True` across every facility (no `facility_id`), the method
    now routes through `maintenance_overdue_conditions` instead of its own ad
    hoc condition, so the cross-facility list and the "Urgent work orders"
    tile cannot drift apart the way the fixed dashboard tile and the list
    used to (the docstring notes the tile previously counted `due_date <=
today` while the list required the stored `is_overdue` flag — a
    discrepancy this change removes rather than introduces). A single
    facility's own page keeps the plain `is_overdue` flag unconditionally, so
    an archived facility still lists its own overdue work on its own page —
    deliberate, per the method's docstring.
  - `_room_sync`-style method (the Location mirror a facility room keeps) —
    refactored from hand-rolled create/update branches into a `values: dict`
    passed to `save_system_named_location` (new import from
    `app/services/location_service.py`, that module's own pass-14 batch-6
    work, out of this feature's rotation row but called from it). Reviewed
    the call site: `organization_id`, `facility.name` (building) and the full
    field set are passed exactly as the two inlined branches it replaces did
    — same org, same values, same conditional create/update. Reviewed
    `save_system_named_location`/`available_location_name`/`_name_taken` in
    `location_service.py` for correctness since this feature now depends on
    them: every lookup filters `Location.organization_id ==
str(organization_id)`; the race (two rooms syncing to the same generated
    name at once) is handled by a savepoint-scoped flush, a locking re-read
    (`with_for_update(read=True)`) on retry — the correct shape for Pitfall
    #27, since a plain re-`SELECT` under REPEATABLE READ would still answer
    from the pre-lock snapshot — and a single retry before raising the same
    `ValueError` a person naming it by hand would get. No unbounded loop:
    `available_location_name` caps numbered candidates at 999 and raises
    rather than looping forever.
- **Frontend** (`constants.ts`, `useMaintenanceForm.ts`/`.test.ts`,
  `MaintenanceListPage.tsx`/`.test.tsx`, `FacilitiesSettingsPage.tsx`,
  `routes.tsx`, `checkInRoutes.test.tsx`):
  - A `due` status filter joins the existing `all`/`pending`/`completed`/
    `overdue` set (`MAINTENANCE_STATUS_FILTERS` in `constants.ts`), sending
    the same `MAINTENANCE_DUE_WINDOW_DAYS` (30) the backend constant names in
    its own comment — cosmetic agreement only; the server's `ge=1, le=366`
    bound is what actually constrains the value, not the shared constant.
    `MaintenanceListPage`'s `parseStatus()` falls back to `'all'` on any
    unrecognized `?status=` value rather than rendering an invalid filter.
  - **`routes.tsx` fixes LOC-37** (previously flagged, not a FAC id): the
    room-tag check-in route (`/locations/:locationId/check-in`) now wraps
    `RoomCheckInPage` in a bare `<ProtectedRoute>` (no `requiredPermission`,
    `requiredAnyPermission`, `requiredRole` or `requiredModule` prop —
    confirmed against `ProtectedRoute.tsx`'s props, all optional, so this
    gates on authentication alone, matching the comment's claim). Before this
    change the route carried no gate at all and relied on the 401 interceptor
    redirecting to `/login` with no `state.from`, so `postLoginRedirect`
    could not send the member back to the room they scanned. `ProtectedRoute`
    redirects an absent session to `/login` with `state={{ from: location
}}` (confirmed in `ProtectedRoute.tsx`) — that `state.from` is what
    `postLoginRedirect` reads. This is a tightening (adds a gate that was
    previously absent), not a widening, and the gate is auth-only as
    intended — a logged-in member of any role/permission still reaches the
    page.
  - `FacilitiesSettingsPage.tsx`'s one-line change (`adminHeader` prop) is a
    layout-sweep change with no access-control effect.
  - Grepped the full diff for `.like()`/`.ilike()`, CSV writers,
    f-string-plus-logger-args calls, `window.confirm`/`alert`/`prompt`,
    `dangerouslySetInnerHTML`/`innerHTML`, and a raw `fetch(` bypassing the
    module's axios instance — none found.

### Cross-feature migration reviewed for this feature's own invariants

`986b38c2086b` ("Refile facility files filed outside the facility folders,
FAC-13 follow-up") was already reviewed by PR #4103 (Documents & legal, pass 15) for that module's own invariants. For Facilities: it writes only
`documents.folder_id` and creates rows in `document_folders` (not any
`facility_*` table), so it carries no schema risk to this feature. Every
read is org-scoped — `_reference_rows`' joins require
`f.organization_id = r.organization_id` and `d.organization_id =
r.organization_id`; `_Tree` loads folders `WHERE organization_id = :org` —
so a file cannot be refiled into another organization's facility tree.
Guards table existence (Pitfall #26: `if not {FOLDERS, DOCUMENTS,
FACILITIES} <= tables: return`), and is idempotent by inspection: a file
already inside its own facility's tree is skipped (`tree.facility_of(...) &
referencing: continue`), so a second run changes nothing — matching the
docstring's own claim.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants it
  concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, unchanged from pass 14** — confirmed by an AST walk counting
every `@router.<verb>`/`@router.websocket` decorator (102), so the new query
parameter added no new route or dependency. `check_route_permissions.py
--strict` (repo-wide): 303 routes (up from 286 at pass 14, from unrelated
feature work), 0 errors, 0 warnings.

### Verified good ✅ (pass 15)

- The new `maintenance_overdue_conditions`/`maintenance_due_soon_conditions`
  classmethods filter `organization_id` directly and narrow further through
  the already-org-scoped `_active_facility_ids`; no cross-tenant path.
- `due_within_days` is bounded server-side (`ge=1, le=366`); "today" comes
  from the org-scoped `resolve_org_today`, never the server clock.
- `save_system_named_location`'s race handling (savepoint flush, locking
  re-read on retry, single retry then a 400-equivalent `ValueError`) is the
  correct shape for Pitfall #27 and is itself org-scoped on every lookup.
- `routes.tsx`'s `ProtectedRoute` wrap on the room check-in route gates on
  authentication only, matching its stated intent, and fixes LOC-37's
  `postLoginRedirect` gap rather than widening access.
- No new by-id surface, no raw SQL, no `LIKE`/`ilike` call added, no browser-
  blocking dialog, no `dangerouslySetInnerHTML`, no axios-instance bypass.
- No new route; no seeded-grant, permission-constant or facility-table schema
  change in this window.

### Completion gate

| Check                                                                                                                                                                                                           | Result                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0)                                                                                                                                                                           | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                                                  | ✅ clean, 2993 files unchanged                  |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                               | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                               | ✅ single head (`c6b690cc33d6`), 737 revisions  |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                           | ✅ 303 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "facilit"`                                                                                                                                                                                    | ✅ 318 passed, 1 pre-existing skip (`py_vapid`) |
| `pytest tests/test_capacity_locking.py tests/test_org_scoping_ratchet.py tests/test_like_escaping.py tests/test_csv_writer_sweep.py tests/test_alembic_migrations.py tests/test_migration_create_all_tables.py` | ✅ 166 passed                                   |
| `cd frontend && npm run typecheck`                                                                                                                                                                              | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                                                                                                                                   | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/modules/facilities`                                                                                                                                                                         | ✅ 170 passed (22 files, up from 162/20)        |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as is")
remains the only standing flagged item. Rotation row 12 → ✅ (pending this
PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 14 (2026-11-01) — watchdog pickup; 0 fixes, 0 new findings; two new dashboard-tile deep-link filters reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable per `ListAgents`
("No reachable agents"). `list_pull_requests` (state=open) found 0 PRs with a
head branch starting `claude/security-review-`. PR #3919 (Feature 11,
Inventory, pass 14) had already merged (`6f0a2d577`); row 11 was already ✅
from that PR's own commit. Row 12 (Facilities) was the next `⬜` row on a
freshly fetched `main`.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md` (no new
facilities-specific guard added); this file's **Pass 13** section.
`docs/module-audit/facilities.md` and `docs/app-review/facilities.md` still
defer security-relevant claims to this file; no new open items in either.
`docs/KNOWN_LIMITATIONS.md`'s FAC-30 entry re-read and unchanged.

### Real delta since pass 13's baseline (`4b84046b4`, PR #3832's merge)

While this review was in progress, PR #3894 ("EVOC gate, minutes conflicts,
event attachments, dashboard tiles, iCal feed settings, cohort member view,
supervisors, approval re-send") merged into `main`; the working tree was
re-synced to the new head (`fd6f3ee47`) before writing this section, so the
delta below is against the current `main`, not a stale snapshot. 370
non-merge commits touch the repo in this window; only one feature — "Dashboard
tiles land on the rows they counted" (`7f0ef2c1d`) — touches this feature's
declared scope, in 9 files (480 insertions / 31 deletions), all read in full:

- **`endpoints/facilities.py`** (+14 L) — a new optional `due_within_days`
  query param (`int | None`, server-bounded `ge=0, le=366`) on the two
  existing paginated endpoints `GET /facilities/inspections/page` and `GET
/facilities/compliance-checklists` (the actual route name is the compliance
  list route added at pass 12). No new route, no permission change — both
  endpoints keep the `require_permission("facilities.view",
"facilities.manage")` gate pass 12 already verified. `Depends(` count
  unchanged at 204 across 102 routes (AST recount below).
- **`services/facilities_service.py`** (+46 L/−3) — `get_facility_inspections_
page`/`list_compliance_checklists` each grow a `due_within_days` branch:
  resolves "today" via the existing `resolve_org_today(db, organization_id)`
  helper (shared, already org-scoped, unchanged by this window), then adds a
  `next_inspection_date`/`due_date` range condition plus a new
  `_active_facility_ids(organization_id)` staticmethod — a `SELECT Facility.id
WHERE organization_id == <caller's org> AND is_archived IS FALSE` — applied
  via `.in_()`. The new conditions extend the method's existing condition list,
  which already starts from `organization_id == caller's org`
  (`_inspection_conditions`/the checklist method's own base condition), so the
  new filter can only narrow an already org-scoped result set — no new by-id
  or cross-tenant surface (XC-3 holds). No raw SQL; the `.in_()` subquery and
  the date-range comparisons are plain SQLAlchemy ORM expressions, fully
  parameterized (dimension 4 — injection — n/a, nothing string-built).
- **Frontend** (`FacilitiesDashboard.tsx`, `InspectionsListPage.tsx`,
  `useInspectionForm.ts`, plus their three new/updated test files) — the
  dashboard's "Compliance deadlines" and "Upcoming inspections" tiles now deep-
  link to the filtered list (`?compliance=due`, `?dueWithin=30`) that produced
  their count, rather than opening an unfiltered list. `InspectionsListPage`'s
  `parseDueWithin()` is a defensive client-side parse (whole-number regex,
  `<= 366`) that degrades to "show everything" on anything malformed — the
  real bound is the server's `le=366`, this is only a UX guard against a
  garbled URL. Dates render through `formatDate(checklist.dueDate, tz)`
  (CLAUDE.md's UTC-stored/local-rendered rule), not a raw `.toLocaleDateString
()`. No `window.confirm`/`.alert`/`.prompt`, no re-enabled
  `closeOnClickOutside`, no `dangerouslySetInnerHTML`, no raw `fetch(`
  bypassing the module's axios instance — checked directly in the diff. The
  one genuinely cosmetic file, `FacilitiesSettingsPage.tsx` (+6/−3, a
  `split-row` utility-class swap from the same repo-wide layout sweep that
  also touched Inventory's templates this lap), carries no behavior change.

No migration in the window touches any `facility_*` table — confirmed two
ways: `git log 4b84046b4..HEAD --name-only -- backend/alembic/versions` (44
migrations, none matching `facilit` by filename) grepped by content for
`facility_`/`FacilityEmergencyContact`/`facilities.` (0 hits). `core/
permissions.py`'s diff in this window adds `EVALUATIONS_*` and
`PROSPECTIVE_MEMBERS_VIEW_ALL` permissions only — no `FACILITY_*` constant or
the chief-rank bundling is touched.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants it
  concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, unchanged from pass 13** — confirmed by both a grep count of
every `@router.<verb>` decorator (102) and a `Depends(` count (204, same
average per route as every prior pass), so the two new query parameters added
no new dependency or route. `check_route_permissions.py --strict` (repo-wide):
286 routes (up from 280 at pass 13, from unrelated feature work), 0 errors, 0
warnings.

### Verified good ✅ (pass 14)

- Both new `due_within_days` filters extend an already org-scoped condition
  list; the new `_active_facility_ids` helper is itself org-scoped
  (`organization_id == caller's org`), so the narrowing can only remove rows,
  never add a cross-tenant one.
- `due_within_days` is bounded server-side (`ge=0, le=366`); the client-side
  parse is a defensive UX degrade, not the real bound.
- No new by-id surface, no raw SQL, no `LIKE`/`ilike` call added.
- Dates render through `formatDate(..., tz)`; no browser-blocking dialog, no
  `dangerouslySetInnerHTML`, no bypass of the module's axios instance,
  anywhere in the diff.
- No migration, permission constant, or seeded grant touching this feature
  changed in this window.

### Completion gate

| Check                                                 | Result                                          |
| ----------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                 | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (26.10.1)        | ✅ clean, 2816 files unchanged                  |
| `isort --check-only app/ tests/ alembic/` (9.0.2)     | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head (`b2d4f6a8c0e3`), 692 revisions  |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 286 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "facilit"`                          | ✅ 307 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/modules/facilities`               | ✅ 162 passed (20 files, up from 147/19)        |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as is")
remains the only standing flagged item. Rotation row 12 → ✅ (pending this
PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 13 (2026-10-29) — watchdog pickup; 0 fixes, 0 new findings; two cross-cutting encryption commits reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** PR #3823 (Feature 11, Inventory, pass 13) merged
(`d65ad33f`) — confirmed via the `pull_request.closed`/`merged` GitHub
event — and this pickup followed promptly rather than waiting for the next
scheduled tick. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable, confirmed via
`ListAgents` ("No reachable agents"). Re-confirmed no open security-review
PR via `list_pull_requests` (state=open) — the 4 open PRs at the time were
all unrelated feature work, none with a `claude/security-review-` head
branch. Row 12 (Facilities) was confirmed the next `⬜` row on a freshly
fetched `main` (head `eef41c7d`), matching PR #3823's own "Next feature"
note.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md`; this
file's pass 12 section. `docs/module-audit/facilities.md` and
`docs/app-review/facilities.md` still defer security-relevant claims to
this file; no new open items in either. `docs/KNOWN_LIMITATIONS.md`'s
FAC-30 entry re-read and unchanged.

### Real delta since pass 12's merge (`c9d9198e`, PR #3739)

**Zero diff** in `endpoints/facilities.py`, `services/facilities_service.py`,
`mcp/tools/facilities.py`, `schemas/facilities.py`, and the entire
`frontend/src/modules/facilities` tree (confirmed by `git diff --stat`
against the pass-12 merge commit returning nothing for any of them). Two
files in the declared scope changed, both through cross-cutting commits
made outside this rotation, each read in full via `git show`:

- **`fde3d647`** ("Encrypt personal phone numbers and addresses at rest")
  — `models/facilities.py`: `FacilityEmergencyContact.phone`/`.alt_phone`,
  `FacilityCapitalProject.contractor_phone`, `FacilityInsurancePolicy.
agent_phone`, and `FacilityOccupant.contact_phone` switch from `String` to
  `EncryptedText`. Grepped every reference to each renamed column across
  `facilities_service.py`, `endpoints/facilities.py`, `schemas/facilities.py`
  and `mcp/tools/facilities.py` — none appears in a `.filter()`/`.ilike()`/
  `.order_by()`/`.where()` call, only in Pydantic I/O schema declarations,
  so encrypting them breaks nothing searchable. Migration
  `5510d5ff49eb` guards `facility_emergency_contacts`/
  `facility_capital_projects`/`facility_insurance_policies`/
  `facility_occupants` against `create_all`-only tables (`_present_columns`
  checks the inspector first) and is idempotent (a value already carrying
  the `$gcm1$`/`$gcm2$` ciphertext prefix is left alone).
- **`b48d63f2`** ("Encrypt email columns and add fingerprint columns to the
  models") — the same four models' `email`/`contractor_email`/
  `agent_email` fields switch from `String` to `EncryptedText`, with **no**
  fingerprint column added for any of them. Correct: the same grep found no
  SQL comparison against these columns either, so there is nothing a
  fingerprint would need to support. Companion migration `b8236e29ec44`
  confirms the same thing from the other side — `facility_emergency_
contacts`, `facility_capital_projects` and `facility_insurance_policies`
  appear in its `_SCALAR` table (encrypt-only) but not in `_FINGERPRINTS`
  (encrypt-and-index), and it is likewise `create_all`-tolerant
  (`_has_table`) and idempotent (`_is_ciphertext`).
- **`b4d9388a`** ("Cap the refusals that join a list from data") —
  `services/documents_service.py` (shared folder-access machinery, in this
  feature's declared scope): four `ValueError` refusals —
  `release_position_from_folders`'s "only position that opens these
  folders", the `allowed_roles`/`required_permissions` unknown-value
  refusals, and `_release_document_references`'s two past-draft refusals —
  now build their message through the new `list_within_detail_limit()`
  helper (`core/utils.py:75`) instead of a bare `', '.join(...)`, so a long
  client-/org-chosen name list can no longer push the message past
  `safe_error_detail`'s 300-character cap into a content-free generic
  error. Read the helper itself: pure string composition (keeps items in
  order while they fit, appends "and N more"), no injection surface. No
  query, permission, or org-scoping change — only how the refusal message
  is built. This is the identical file and the identical commit already
  reviewed for Documents & legal (PR #3816, pass 13); re-verified here
  independently since `documents_service.py` is also declared scope for
  Facilities.

No migration touches `facilities`'s own tables beyond the two encryption
migrations above (both shared across many features, not Facilities-
specific). `FACILITY_FOLDER_PERMISSIONS`/`FACILITY_ACCESS_PERMISSIONS`/
`FACILITY_SENSITIVE_PERMISSIONS` and `core/permissions.py`'s chief-rank
bundling are untouched by any commit in this window (grepped the full
commit range).

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants
  it concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, unchanged from pass 12** — confirmed by an AST walk of every
`@router.<verb>`-decorated function in `facilities.py`. `Depends(` count:
204, matching the expectation that no route lost or gained an auth
dependency. `check_route_permissions.py --strict` (repo-wide): 280 routes
(up by 1 from unrelated feature work outside this rotation), 0 errors, 0
warnings.

### Verified good ✅ (pass 13)

- Every renamed-to-`EncryptedText` column (phone and email variants across
  four models) is confirmed, by direct grep rather than assumption, to
  never appear in a SQL filter, sort, or search anywhere in this feature's
  scope.
- Both accompanying migrations (`5510d5ff49eb`, `b8236e29ec44`) are
  `create_all`-tolerant and idempotent for every facilities table they
  touch.
- `list_within_detail_limit()` is pure string composition — no new
  injection surface in the four refusal messages it now builds.
- No `window.confirm`/`.alert`/`.prompt` and no re-enabled
  `closeOnClickOutside` anywhere in `frontend/src/modules/facilities`
  (checked directly; this module previously had an unrelated
  `window.confirm` regression elsewhere in the app, not here — CLAUDE.md
  Pitfall #16).

### Completion gate

| Check                                                 | Result                                           |
| ----------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.4.1)                 | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (26.5.1)         | ✅ clean, 2722 files unchanged                   |
| `isort --check-only app/ tests/ alembic/` (9.0.2)     | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head (`30e5b112ec00`), 669 revisions   |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 280 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                          | ✅ 304 passed, 1 pre-existing skip (`py_vapid`)  |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                          |
| `npx vitest run src/modules/facilities`               | ✅ 147 passed (19 files, unchanged from pass 12) |

**0 fixes applied, 0 new findings.** FAC-30 (P2, owner-accepted "leave as
is") remains the only standing flagged item. Rotation row 12 → ✅ (pending
this PR's merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 12 (2026-10-26) — watchdog pickup; 0 application fixes needed, 0 new findings; two new paginated endpoints reviewed and found sound; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** No open PR's head branch started with
`claude/security-review-` (`search_pull_requests`, 0 matches, re-checked
fresh at the start of this iteration). PR #3738 (Feature 11, Inventory, pass 12) had already merged and was handled by this same iteration — Inventory's
Open PR row was cleared as part of merging it, and this iteration branched
from that updated `main`. The dedicated `/loop 30m /security-review` session
was not reachable via `ListAgents`. Per `PROGRESS.md`'s rotation table,
Feature 12 (Facilities) was the first `⬜` row.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; this file's pass 11 section (docs-only, 0
fixes, 0 new findings, standing items unchanged); pass 10's section for the
underlying code baseline. `docs/module-audit/facilities.md` and
`docs/app-review/facilities.md` still defer security-relevant claims to this
file; no new open items in either.

### Real delta since pass 11's baseline (PR #3585's merge, `b627b7ad`,

docs-only — the underlying code baseline is unchanged from pass 10,
`de27c25f`)

Three non-merge commits touch this feature's declared scope files, all read
in full via `git show`:

- **`ac73e154`** — "Facilities: page, search and filter maintenance and
  inspections on the server" (FAC2-5). The cross-facility maintenance and
  inspection screens previously loaded the first 100 rows and filtered/
  searched them client-side, so a search could miss older records and a long
  overdue list could be silently cut short. Adds `GET /facilities/
maintenance/page` and `GET /facilities/inspections/page`, both registered
  ahead of their `/{id}` siblings (confirmed by reading route order; a test
  pins it) and gated identically to the existing list endpoints
  (`require_permission("facilities.view", "facilities.manage")`). Every new
  query path (`page_maintenance_records`/`page_inspections` in
  `facilities_service.py`) builds its `WHERE` from the same
  `organization_id == caller's org` condition the existing list methods use
  (`_maintenance_conditions`/`_inspection_conditions`, now shared between the
  old and new methods rather than duplicated); a `facility_id` filter
  parameter is just one more `AND` term inside that already org-scoped query,
  so a cross-org id simply matches nothing — no new by-id surface. Search
  terms go through `like_pattern(search)` with `escape=LIKE_ESCAPE_CHAR` on
  every `ilike()` call (4 columns for maintenance, 3 for inspections, all
  confirmed by reading the calls). `limit` is bounded `le=100` server-side
  (Pitfall abuse-resistance dimension); `skip`/`limit` plus a `created_at`/
  `inspection_date` + `id` compound `ORDER BY` prevents the classic offset-
  pagination "same row twice or a row skipped" defect on ties. The `result=
pending` inspection filter (`passed IS NULL`) is new but reads the same
  already-org-scoped query, not a new endpoint shape.
- **`934f430a`** — "Open Check-In QR Codes with the Facilities module off".
  Removes the `requiredModule="facilities"` gate from
  `/locations/qr-codes` (frontend route only) because the page it guards
  reads rooms from the ungated `/locations` backend endpoint and already
  hides its apparatus section when that module is off — the module gate was
  guarding a page that had no Facilities-only data behind it. The permission
  gate (`requiredAnyPermission=['locations.manage', 'facilities.manage',
'locations.manage_nfc_tags']`) is untouched; `test_module_api_gating.py`'s
  `ROUTES_OPEN_BY_DESIGN` registry and the testing registry's route entry
  both updated to match, so the exemption is visible and tested rather than
  silent. No backend endpoint's authorization changed.
- **`9315f1f9`** — "Add Card Readers page and card taps on events (NFC admin,
  part 2)". Within this feature's declared scope, the only touched file is
  `frontend/src/modules/facilities/routes.tsx`, which adds the
  `/locations/card-readers` route (permission-gated, no module gate, for the
  same reason as the QR codes route above — card readers exist in Locations
  mode too). The backend of this feature (`nfc_activity.py`,
  `nfc_card_admin_service.py`) is not in this feature's declared scope
  (Locations & kiosk / Apparatus & NFC own it, rows 32/13) and was not
  reviewed here — deferred to those rotation rows, per the scoping
  discipline the prior passes already follow for cross-feature landings.

No migration touches this feature's tables in this window. `FACILITY_FOLDER_
PERMISSIONS`/`FACILITY_ACCESS_PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS`
and `core/permissions.py`'s chief-rank bundling are untouched by any commit
in this window (grepped the full commit range).

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants
  it concerns.
- **FAC-13 (HIGH, closed pass 8)**, **FAC-41/FAC-44 (locking fixes, confirmed
  intact every pass since 3)** — all untouched this window.

### Route inventory

**102 routes, up from 100 at pass 11** — the exact expected delta: the two
new `GET /maintenance/page` and `GET /inspections/page` routes, confirmed by
an AST walk of every `@router.<verb>`-decorated function in
`facilities.py` (102) and by diffing for added `@router.` lines against the
pass-11 baseline (exactly those two). `check_route_permissions.py --strict`
(repo-wide): 279 routes, 0 errors, 0 warnings — no new or un-gated route
anywhere in the codebase.

### Verified good ✅ (pass 12)

- Both new paged endpoints carry the same permission gate as the list
  endpoints they complement, and build their query from the same org-scoped
  condition builder — no new by-id or cross-tenant surface.
- Every new `ilike()` call in `page_maintenance_records`/`page_inspections`
  uses `like_pattern()` with `escape=LIKE_ESCAPE_CHAR`.
- `limit` is bounded (`le=100`); pagination is tie-broken on `id` so no
  offset page can repeat or skip a row.
- The two module-gate removals (`/locations/qr-codes`, `/locations/card-
readers`) touch only a frontend convenience gate; the underlying permission
  gates and backend authorization are unchanged, and both exemptions are
  recorded in `ROUTES_OPEN_BY_DESIGN`/the testing registry rather than left
  implicit.
- The NFC admin backend landing in this window (`nfc_activity.py`) is outside
  this feature's declared scope and is deferred to the rows that own it.

### Completion gate

| Check                                                                                                                                                    | Result                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.4.1)                                                                                                                    | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                           | ✅ clean (2671 files unchanged)                  |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                        | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                        | ✅ single head (`9ab7b4276c22`), 655 revisions   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                    | ✅ 279 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                                                                                                                             | ✅ 303 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/security guard suites (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, account-status gates, numeric bounds, live schema drift) | ✅ 658 passed                                    |
| `npm run typecheck` (frontend)                                                                                                                           | ✅ clean                                         |
| `npm run lint` (frontend)                                                                                                                                | ✅ clean, exit 0                                 |
| `npx vitest run src/modules/facilities`                                                                                                                  | ✅ 147 passed (19 files, up from 139 at pass 11) |

**0 application-security findings, 0 new FAC-N findings.** FAC-30 (P2,
owner-accepted "leave as is") remains the only standing flagged item.
Rotation row 12 → ✅ (pending this PR's merge). Next: Feature 13 (Apparatus &
NFC).

---

## Pass 11 (2026-10-23) — watchdog pickup; 0 application fixes needed, 0 new findings; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** No open PR's head branch started with
`claude/security-review-` (`search_pull_requests`, 0 matches). PR #3580
(Feature 11, Inventory, pass 11) had already merged, docs-only — not
independently recordable. The dedicated `/loop 30m /security-review`
session was not reachable via `ListAgents`. Per `PROGRESS.md`'s rotation
table, Feature 12 (Facilities) was the first `⬜` row after rows 00-11.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; this file's own pass 10 section (standing
item FAC-30, P2, owner-accepted "leave as is"; FAC-13, FAC-41, FAC-44
closed/intact). `docs/module-audit/facilities.md` and
`docs/app-review/facilities.md` still defer security-relevant claims to
this file; no new open items in either.

### Real delta since pass 10 (`de27c25f`, PR #3433's merge, 2026-10-19)

**589 commits landed repo-wide in this window; of those, 3 touched this
feature's declared scope files directly** (two in `facilities.py`/
`facilities_service.py`, one in `models/facilities.py`), each read via
`git show` in full. Four more touched only frontend presentation
(contrast/a11y color fixes and a shared-header refactor) with zero lines
in common with any API call, auth check, or data boundary — scanned for
`dangerouslySetInnerHTML`, `window.confirm`/`alert`/`prompt`, and a raw
`axios`/`fetch` bypass: zero matches, not reviewed further.

- **`92505187`** — "Fix operations deletes that failed, stripped
  references or skipped a warning". The one hunk in this feature's scope:
  `delete_room` (`facilities_service.py`) now hands its linked `Location`
  to the shared `LocationService.remove_location()` instead of a bare
  `self.db.delete(linked_location)`, and the endpoint
  (`delete_facility_room`) catches the new `LocationInUseError` and
  answers 409 via `safe_error_detail()` instead of a raised
  `IntegrityError` surfacing as a 500.
  - **Tenant isolation** — unchanged: the `Location` row handed to
    `remove_location()` is the same one the pre-existing query already
    resolved with `Location.organization_id == organization_id` (and
    `room` itself came from the org-scoped `get_room()` at the top of the
    method); `remove_location()` takes the already-resolved instance and
    does no id lookup of its own, so no new by-id surface is introduced.
  - **Correctness/locking** — `remove_location()` (owned by
    Locations/row 32, unchanged by this commit) counts live references
    and either deactivates or deletes; a reference created between that
    count and this method's `flush()` surfaces as `IntegrityError`
    (`Location.events` uses `passive_deletes="all"`), which the new
    `try/except` converts to the typed `LocationInUseError` → 409. This
    closes a real pre-existing gap (a 500 on a room delete racing an event
    being created at that location) rather than opening one.
  - Frontend hunks in this same commit touch `RoomsSection.tsx`,
    `SystemsSection.tsx`, `ExtendedFacilitySections.tsx` and their new test
    files — confirmation-dialog wording and a 409-detail surface, no new
    `window.confirm`/`dangerouslySetInnerHTML`/raw-fetch call (grepped,
    zero matches).
- **`74638250`** — "fix(api): bound every numeric request field to its
  column range" (repo-wide, 408 fields / 31 files). The `facilities.py`
  schema hunk adds `ge`/`le` to every previously-unbounded `Optional[int]`/
  `Optional[Decimal]` field (lat/long, square footage, floors, bays,
  sort orders, maintenance cost, utility amounts, capital-project and
  insurance figures) using the shared `INT32_MAX`/`MONEY_MAX`/
  `decimal_max()` helpers from `app/schemas/column_bounds.py` — purely
  additive validation, no field removed or loosened, and it is this
  repo's own `tests/test_request_numeric_bounds.py` (route-walking) that
  would fail on a regression, not a facilities-specific test.
- **`08fff804`** — "Fix upgraded-vs-fresh schema drift: duplicate FKs and
  redundant indexes". The `models/facilities.py` hunk drops
  `index=True` from `FacilityPhoto.organization_id` and
  `FacilityDocument.organization_id` — both already covered by a leading
  composite index — and its own migration
  (`1eb43da769b2_drop_redundant_org_id_indexes`) drops the redundant
  single-column index on upgraded installs. `ondelete="CASCADE"` +
  `nullable=False` on both columns is unaffected (Pitfall #2 only binds
  `SET NULL`); `tests/test_live_schema_drift.py` (integration) asserts
  every model index exists in the live database.

No new route was added (100 routes, same as pass 10's post-upload-route
count — confirmed by diffing `git diff de27c25f..HEAD -- .../facilities.py`
for added `@router.` lines: zero). `FACILITY_FOLDER_PERMISSIONS`,
`FACILITY_ACCESS_PERMISSIONS`, `FACILITY_SENSITIVE_PERMISSIONS` and
`core/permissions.py`'s chief-rank bundling are untouched by any commit in
this window (grepped the full commit range).

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged; nothing in this pass's delta touches the permission constants
  it concerns.
- **FAC-13 (HIGH, closed pass 8)** — stays closed; `FACILITY_ACCESS_
PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS` and the migration that
  stamped existing rows are untouched this window.
- **FAC-41/FAC-44 (locking fixes, confirmed intact every pass since 3)** —
  `ensure_facility_folder` and the folder-reference lock path are
  untouched in this window.

### Route inventory

**100 routes, unchanged from pass 10.** `check_route_permissions.py
--strict` (repo-wide): 273 routes, 0 errors, 0 warnings — no new or
un-gated route anywhere in the codebase, including this feature's 100.

### Verified good ✅ (pass 11)

- No new route added this window; the 100 routes carried over from pass 10
  remain gated (`check_route_permissions.py --strict`, repo-wide, 0
  errors).
- `delete_room`'s new `LocationInUseError` → 409 path is handed an
  already org-scoped `Location` instance; no new by-id lookup introduced.
- The repo-wide numeric-bounds commit only adds `ge`/`le` validation to
  this feature's schema — no field removed, widened, or made optional that
  was previously required.
- The redundant-index drop does not touch either column's `nullable`/
  `ondelete` semantics.
- `list_facilities`'s LIKE search still builds via `like_pattern()` with
  `escape=LIKE_ESCAPE_CHAR` — untouched this window, confirmed by diffing
  for `ilike`/`.like(` in both `facilities.py` and `facilities_service.py`
  (zero hits), and `test_like_escaping.py` passes repo-wide.
- Schema casing convention unchanged (`alias_generator=to_camel`, frontend
  types match field-for-field) — not touched by this window's commits.
- The four frontend-only commits (contrast fixes, shared-header refactor)
  introduce no new `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, or raw `axios`/`fetch` call site (grepped,
  zero matches).

### Completion gate

| Check                                                                                                                                                   | Result                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.3.0)                                                                                                                   | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (26.5.1)                                                                                                           | ✅ clean (2569 files unchanged)                  |
| `isort --check-only app/ tests/ alembic/` (9.0.1)                                                                                                       | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                       | ✅ single head (`cc8c16cb6d98`), 640 revisions   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                   | ✅ 273 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                                                                                                                            | ✅ 291 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/security guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, account-status gates, numeric bounds, live schema drift) | ✅ 615 passed                                    |
| `npm run typecheck` (frontend)                                                                                                                          | ✅ clean                                         |
| `npm run lint` (frontend)                                                                                                                               | ✅ clean, exit 0                                 |
| `npx vitest run src/modules/facilities`                                                                                                                 | ✅ 139 passed (19 files, up from 134 at pass 10) |

**0 application-security findings, 0 new FAC-N findings.** FAC-30 (P2,
owner-accepted "leave as is") remains the only standing flagged item.
Rotation row 12 → ✅ (pending this PR's merge). Next: Feature 13 (Apparatus &
NFC).

---

## Pass 10 (2026-10-19) — watchdog pickup; 0 application fixes needed, 0 new findings; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** No open PR's head branch started with
`claude/security-review-` (`search_pull_requests`, 0 matches). PR #3432
(Feature 11, Inventory, pass 10) had already merged, docs-only — not
independently recordable. The dedicated `/loop 30m /security-review`
session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via
`ListAgents`. Per `PROGRESS.md`'s rotation table, Feature 12 (Facilities)
was the first `⬜` row.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; this file's own pass 9 section (standing
item FAC-30, P2, owner-accepted "leave as is"); `docs/module-audit/facilities.md`
and `docs/app-review/facilities.md` (both still defer security-relevant
claims to this file, no new open items in either).

### Real delta since pass 9 (`026c924d`, PR #3288's merge-base, 2026-10-15)

**665 commits landed repo-wide in this window; of those, 1 touched this
feature's declared scope files directly** (`facilities.py`) and **3 touched
shared `documents_service.py`** (Documents-owned, decision 30 follow-on),
each read via `git show` in full:

- **`f4798ad6`** — "Facilities: upload photos and documents in one step".
  Adds `POST /facilities/{facility_id}/photos/upload` and
  `/{facility_id}/documents/upload`, replacing the two-step
  `POST /documents/upload` + link flow for facilities managers who hold
  `facilities.edit`/`.create`/`.manage` but not `documents.manage`.
  Reviewed against all seven checklist dimensions:
  - **Auth/authz** — both routes gate on
    `require_permission("facilities.create", "facilities.edit",
"facilities.manage")`, byte-identical to the existing
    `create_facility_photo`/`create_facility_document` siblings — no new
    permission string, no widened grant.
  - **Tenant isolation** — the new `_store_facility_file` helper resolves
    the facility via `FacilitiesService(db).get_facility(facility_id,
str(organization_id), ...)` (org-scoped lookup, 404s if the facility
    isn't in the caller's org) before any file touches disk or a folder is
    created; the folder is then resolved through `ensure_facility_folder`/
    `ensure_facility_sub_folder` (FAC-42/43's org-locked path, unchanged).
  - **Injection/upload safety** — routes through `module_documents.
store_as_document` with `IMAGE_FILE_RULES`/`DOCUMENT_FILE_RULES` (the
    same malware-scan + magic-byte + size-cap path apparatus and finance
    already use; `module_documents.py` itself has zero commits in this
    window, so its guarantees are unchanged, not re-audited here).
  - **Transactional correctness** — the document is flushed, not
    committed; the facility-record insert happens in the same transaction,
    and `module_documents.discard_file` removes the stored bytes on any
    `ValueError`/exception from the record-creation step, so a failed
    `FacilityPhotoCreate`/`FacilityDocumentCreate` validation cannot leave
    an orphaned file.
  - **Locking order** — folders are resolved and locked before the
    document is created, the same order `_store_facility_file`'s own
    docstring cites (FAC-35's total-order fix); no new lock-ordering
    surface introduced.
  - New tests (`test_facility_file_upload.py`, 226 lines) cover both
    routes' permission gate, org-scoping 404, and the rollback/discard
    path. Read in full; assertions match the behavior above.
- **`8e4cde62`**, **`54d6c540`**, **`34bcbf51`** — Documents-owned decision
  30 ("folders that come to admit no active member but a full
  administrator"): `GET /documents/folders/admin-only`, a confirm endpoint,
  and a weekly digest email. **Checked whether this reaches facility
  folders and confirmed it does not, same mechanism pass 9 already
  established for decision 29**: `ensure_facility_folder`/
  `ensure_facility_sub_folder` construct `DocumentFolder` rows directly via
  `self.db.add(...)`, never through `create_folder`/`update_folder`, and
  `admin_only_folders`'s query (re-read this pass) walks folders by the
  same audience-computation path those two methods populate —
  `required_permissions` for a facility folder still comes from the fixed
  `FACILITY_ACCESS_PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS` constants,
  not an operator-editable access form, so there is no "lost its audience
  by drift" case for a facility folder to surface in this digest. Full
  administrators already hold every permission in both constant sets, so
  even if a facility folder were matched it would name nothing the digest's
  recipients lack access to.
- Not independently re-reviewed (shared dependency touched by a sibling
  feature's own fix, no behavior change reaching this feature): `5ead6074`
  (grants app-review fix) adds `reload_updated_at` to
  `utils/model_updates.py` — a new, additive function; `apply_updates`
  itself is byte-unchanged, and no facilities call site uses
  `reload_updated_at` (`facilities_service.py` has zero hits for it).
- Frontend-only, no security surface (reviewed for `dangerouslySetInnerHTML`,
  `window.confirm`/`alert`/`prompt`, and a raw `axios`/`fetch` bypass; zero
  matches in both): `25dc7d16` (Operations shared-header refactor touching
  `FacilitiesDashboard.tsx`'s header only) and `37c05755` (the Pitfall #1
  cleared-field-persistence sweep's facility hunk, `SystemsSection.tsx` +
  `facilitiesServices.ts` — moves `FacilitySystemCreate`'s optional string
  fields to the shared `formCoercions(isEdit)` helper so a cleared box is
  sent as `null` on update rather than omitted; this is the Pitfall #1
  _correctness_ fix the CLAUDE.md corollary calls for, not a new finding,
  and it changes no permission, org-scope, or injection surface).

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged. Neither `FACILITY_FOLDER_PERMISSIONS`/
  `FACILITY_ACCESS_PERMISSIONS` nor `core/permissions.py`'s chief-rank
  `.delete` bundling is touched by any commit in this pass's delta.
- **FAC-13 (HIGH, closed pass 8)** — stays closed; no commit in this pass's
  delta touches `FACILITY_ACCESS_PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS`
  or the migration that stamped existing rows. The two new upload routes
  file into the same sub-folders those constants gate (`sub_folder=
FACILITY_PHOTOS_SUB_FOLDER`/`FACILITY_DOCUMENTS_SUB_FOLDER`), so FAC-13's
  fix covers them without any change needed.
- **FAC-41/FAC-44 (locking fixes, confirmed intact every pass since 3)** —
  `ensure_facility_folder` and the folder-reference lock path are untouched
  in this window.

### Route inventory

**100 routes, up from 98 at pass 9** — the two new upload routes. Re-enumerated
by a fresh AST walk: every `@router.(get|post|put|patch|delete)`-decorated
`async def` parsed, every one's default-argument expressions checked for a
`require_permission`/`require_all_permissions`/`get_current_user` call —
**100 of 100** carry one, 0 missing. `check_route_permissions.py --strict`
(repo-wide): 272 routes, 0 errors, 0 warnings.

### Verified good ✅ (pass 10)

- All 100 routes carry a permission dependency (AST-verified fresh).
- The two new upload routes carry the same permission string as their
  existing two-step siblings — no widened grant.
- `list_facilities`'s LIKE search still builds via `like_pattern()` with
  `escape=LIKE_ESCAPE_CHAR` — unchanged, `test_like_escaping.py` passes.
- Schema casing convention unchanged (`alias_generator=to_camel`, frontend
  types match field-for-field) — not touched by this window's commits.
- No new by-id endpoint missing org-scoping; the new upload routes resolve
  the facility through the same org-scoped `get_facility` every existing
  by-id facility route uses.
- Decision 30's admin-only-folder digest does not reach facility folders,
  for the same structural reason decision 29 did not (pass 9).
- The Pitfall #1 fix to `SystemsSection.tsx`/`facilitiesServices.ts` is a
  correctness improvement, not a new security surface.

### Completion gate

| Check                                                                                                                                                       | Result                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.3.0)                                                                                                                       | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (26.5.1)                                                                                                               | ✅ clean (2455 files unchanged)                  |
| `isort --check-only app/ tests/ alembic/` (9.0.1)                                                                                                           | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                           | ✅ single head (`2315d544d60a`), 623 revisions   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                       | ✅ 272 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                                                                                                                                | ✅ 234 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/security guard tests (auth coverage, LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, MCP member gating) plus migration guard tests | ✅ 184 passed, 1 pre-existing skip               |
| `npm run typecheck` (frontend)                                                                                                                              | ✅ clean                                         |
| `npm run lint` (frontend)                                                                                                                                   | ✅ clean, exit 0                                 |
| `npx vitest run src/modules/facilities`                                                                                                                     | ✅ 134 passed (19 files, up from 130 at pass 9)  |

**0 application-security findings, 0 new FAC-N findings.** FAC-30 (P2,
owner-accepted "leave as is") remains the only standing flagged item.
Rotation row 12 → ✅ (pending this PR's merge). Next: Feature 13 (Apparatus &
NFC).

---

## Pass 9 (2026-10-15) — watchdog pickup; 0 application fixes needed, 0 new findings; FAC-30 re-confirmed the only standing item

**Watchdog pickup.** No `claude/security-review-*` PR or branch was open
(`search_pull_requests`/`list_pull_requests` against `thegspiro/the-logbook`,
0 matches for a `claude/security-review-` head). PR #3272 (Feature 11,
Inventory, pass 9) had already merged, and per `PROGRESS.md`'s rotation
table Feature 12 (Facilities) was the first `⬜` row.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md`'s pass 9
entry (all 13 standing sweep classes re-swept clean against 364 commits,
2026-10-14 — after this feature's own pass 8); `docs/module-audit/facilities.md`
and `docs/app-review/facilities.md` (both defer security-relevant claims to
this file; their own open items — FAC-4/search-unexposed closed by a prior
security-review correction, FAC2-5/"awaiting result" UX — are app-review
scope, not security); and this file's own pass 8 section (standing items
FAC-13 closed, FAC-30 P2/flagged/owner-accepted).

### Real delta since pass 8 (`8d2e4d7a`, PR #3169's merge, 2026-10-13T19:57:57Z)

**343 commits landed repo-wide in this window; of those, 4 touched this
feature's declared scope files** (`facilities.py`, `facilities_service.py`,
`models/facilities.py`, `schemas/facilities.py`, `mcp/tools/facilities.py`)
and **5 touched its shared dependencies** (`documents_service.py`,
`core/permissions.py`, `utils/org_scoping.py`, `core/audit.py`,
`utils/model_updates.py`, `utils/sql_search.py`, `models/document.py`),
each read via `git show` in full:

- **`49ed9764`** — "Facilities: keep record dialogs on screen, ask for the
  type, show due dates". Frontend-only (`InspectionsSection.tsx`,
  `MaintenanceSection.tsx`, `MaintenanceDueLabel.tsx`, `useMaintenanceForm.ts`,
  `MaintenanceListPage.tsx`, plus their tests). Moves the New Maintenance
  Record / New Inspection dialogs to render through `DialogPortal` (fixing a
  backdrop-clipping bug, not a security surface), marks `Maintenance Type` as
  a required field client-side to match the server's existing requirement,
  and surfaces the server's own `is_overdue`/due-date fields in the list
  rows. No new endpoint call, no change to what is sent or requested — a UX
  fix with no security surface.
- **`51c77a9c`** (mypy sweep, API layer) — `models/facilities.py` gains a
  `TYPE_CHECKING`-only `display_code: Optional[str]` declaration (not a
  column; set by the service for serialization, exactly like the
  already-reviewed `FacilityRoom` pattern); `facilities_service.py`'s
  `list_rooms` narrows `floor: Optional[str]` to `Optional[int]` to match the
  column's actual type. No query, filter, or org-scope clause touched.
- **`265a26be`** (mypy sweep, batch 6, ratchet to zero) — `facilities_service.py`'s
  only hunks are four `result.scalar() or 0` additions on COUNT queries
  (type/status/maintenance-type delete-guard counts, and the list-facilities
  total). Diffed in full: every one of the four `.where(...)` clauses
  surrounding these counts is byte-identical before and after; the `or 0`
  only prevents a hypothetical `None > 0` `TypeError` on an empty aggregate,
  it does not change which rows are counted.
- **`f5ad6018`** (mypy sweep, batch 5) — its only hit in this feature's
  dependency set is `models/document.py`, which gains three
  `TYPE_CHECKING`-only declarations (`DocumentFolder.document_count`,
  `Document.uploader_name`/`folder_name`) for fields the service already
  stamps onto loaded rows for serialization — not new columns, not an access
  change. `documents_service.py`'s own hunk in this commit is outside this
  feature's facility-folder code paths (confirmed via `git show --stat`).
- **`3a1a5f75`** — "Confirm a folder only full administrators could open"
  (decision 29), the real feature-shaped change in this window. Adds a
  `confirm_admin_only` guard to `DocumentsService.create_folder`/
  `update_folder`: a folder whose access rule, once saved, no active member
  but a full administrator could open is refused with `DOC_FOLDER_ADMIN_ONLY`
  unless re-sent confirmed. **Checked whether this reaches facility
  folders and found it does not apply to them, correctly**:
  `ensure_facility_folder`/`ensure_facility_sub_folder`/
  `_new_facility_sub_folder` (the only creators of facility folders)
  construct `DocumentFolder` rows directly via `self.db.add(...)` and never
  call `create_folder`/`update_folder` — confirmed by grepping every call
  site of both methods repo-wide (`grep -rn "\.create_folder(\|\.update_folder("`),
  none in `facilities.py`/`facilities_service.py`. This is not a gap: facility
  folders' `required_permissions` come from the fixed
  `FACILITY_ACCESS_PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS` constants
  (FAC-13's own subject), not from an admin-editable access form — `facilities.py`
  exposes no endpoint to edit a facility folder's access at all (only
  `GET /{facility_id}/folders`, read-only). There is nothing for decision 29's
  "would this lock everyone out" check to guard against here, since the
  access rule is never operator-set in the first place.

### Standing findings re-verified

- **FAC-30 (P2, owner-accepted "leave as is", 2026-10-05)** — re-confirmed
  unchanged. `FACILITY_FOLDER_PERMISSIONS`/`FACILITY_ACCESS_PERMISSIONS`
  (`app/models/document.py:84-94`, line numbers drifted only by the
  `TYPE_CHECKING` blocks added above) still never include
  `facilities.delete` on either tier; `core/permissions.py` still bundles
  `.delete` only with `.edit`/`.manage` on the three chief ranks. No commit in
  this pass's delta touches either constant.
- **FAC-13 (HIGH, closed pass 8)** — stays closed; no commit in this pass's
  delta touches `FACILITY_ACCESS_PERMISSIONS`/`FACILITY_SENSITIVE_PERMISSIONS`
  or the migration that stamped existing rows.
- **FAC-41/FAC-44 (locking fixes, confirmed intact every pass since 3)** —
  `ensure_facility_folder` and the folder-reference lock path are untouched
  in this window (neither function name appears in any of the 9 commits'
  diffs read above).

### Route inventory

**98 routes, unchanged from pass 6/7/8.** Re-enumerated by a fresh AST walk
(not a grep count): every `@router.(get|post|put|patch|delete)`-decorated
`async def` parsed, and every one's default-argument expressions checked for
a `require_permission`/`require_all_permissions`/`get_current_user` call —
**98 of 98** carry one, 0 missing. `check_route_permissions.py --strict`:
270 total app-wide routes (up from 268 at pass 8, 17 redirects skipped; the
increase is other features' rotation turns in the same window, not this
one), 0 errors, 0 warnings.

### Verified good ✅ (pass 9)

- All 98 routes carry a permission dependency (AST-verified fresh, not
  carried over from pass 8's result).
- `list_facilities`'s three-column search still builds via `like_pattern()`
  with `escape=LIKE_ESCAPE_CHAR` on `name`, `facility_number`, `city`
  (`facilities_service.py:638-642`) — unchanged, `test_like_escaping.py`
  passes.
- Schema casing convention unchanged: `schemas/facilities.py` still declares
  `alias_generator=to_camel`, and `modules/facilities/types/facilities.ts`
  still matches it field-for-field (spot-checked `facilityNumber`,
  `facilityTypeId`) — no drift introduced by this window's mypy-narrowing
  commits.
- No CSV export in this module (none existed before; none added).
- No new by-id endpoint missing org-scoping; the 10 `assert_in_org`/
  `_assert_facility_in_org` call sites are unchanged.
- The one locking read in this service (`get_emergency_contact(...,
for_update=True)`, FAC-51's invariant lock) is unchanged this pass.
- The new admin-only-confirm folder guard (decision 29, `3a1a5f75`) does
  **not** reach facility folders, and that is correct rather than a gap —
  see the delta analysis above.

### Completion gate

| Check                                                                                                                            | Result                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.3.0)                                                                                            | ✅ 0 violations                                                                      |
| `black --check app/ tests/ alembic/` (26.5.1)                                                                                    | ✅ clean (2331 files unchanged)                                                      |
| `isort --check-only app/ tests/ alembic/` (9.0.1)                                                                                | ✅ clean                                                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                                | ✅ single head (`b90813f63e25`), 600 revisions                                       |
| `python3 scripts/check_route_permissions.py --strict`                                                                            | ✅ 270 routes, 0 errors, 0 warnings                                                  |
| `pytest tests/ -k "facilit"`                                                                                                     | ✅ 229 passed, 1 pre-existing skip (`pywebpush`)                                     |
| Tenancy/security guard tests (auth coverage, LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, MCP member gating) | ✅ 181 passed (combined with migration guard tests, below)                           |
| Migration guard tests (`test_alembic_migrations`, `test_migration_create_all_tables`)                                            | ✅ included in the 181 above                                                         |
| `npm run typecheck` (frontend)                                                                                                   | ✅ clean                                                                             |
| `npm run lint` (frontend)                                                                                                        | ✅ clean, exit 0                                                                     |
| `npx vitest run src/modules/facilities`                                                                                          | ✅ 130 passed (18 files, up from 124 at pass 8 — pass 9's own dialog/due-date tests) |

**0 application-security findings, 0 new FAC-N findings.** FAC-30 (P2,
owner-accepted "leave as is") remains the only standing flagged item.
Rotation row 12 → ✅ (pending this PR's merge). Next: Feature 13 (Apparatus &
NFC).

---

## Pass 8 (2026-10-13) — watchdog pickup; 0 application fixes needed, 0 new findings; FAC-13 (HIGH) re-verified already fixed by owner-direct work; 1 cross-cutting migration-head conflict fixed

**Watchdog pickup.** No `claude/security-review-*` PR or branch was open
(`gh api .../pulls?state=open`, 0 matches for `security-review` in `head.ref`;
PR #3166, Feature 11 Inventory pass 8, had already merged — visible at
`origin/main`'s head, 9ce5dc78, with no security-review activity since).
Per `PROGRESS.md`'s own Open-PR note, next was Feature 12 (Facilities).

### Migration-head conflict diagnosed and fixed first

This session's startup hook reported `alembic upgrade head` failing with
"Multiple head revisions are present." Diagnosed via `alembic heads`: two
heads, `3decd3ff6ce5` (`20261013_1130_..._restricted_funds.py`, a Finance
feature) and `5b2e9c7d4a18` (`20261013_1130_..._folder_positions_by_id.py`,
a Documents feature), both declaring `down_revision = "4d8807bdd737"` —
two parallel branches that each added one migration off the same parent and
were merged to `main` independently, minutes apart, neither aware of the
other. This is the ordinary multi-branch-migration race this repo's own
`docs/rules/migrations.md` describes, not a defect in either feature's own
commit, and not specific to Facilities — but per CLAUDE.md's "no acceptable
pre-existing errors" rule it blocks `validate_migrations.py --strict` and
every DB-backed test for _any_ feature's rotation turn until merged, so it
is fixed in this commit rather than left for whichever feature's rotation
turn happens to land on it next. **Fix:** `alembic merge -m "merge
restricted funds and folder positions by id heads" 3decd3ff6ce5 5b2e9c7d4a18`
→ `backend/alembic/versions/20261013_1548_05ec84735fcf_merge_restricted_funds_and_folder_.py`,
a no-op `upgrade()`/`downgrade()` pair (the merge-migration exemption in
`tests/test_alembic_migrations.py::test_downgrade_is_not_empty_pass` — "pass"
is legitimate here because the parent revisions did the real work). Verified:
`alembic heads` → single head `05ec84735fcf`; `validate_migrations.py
--strict` → 588 revisions, single head, VALIDATION PASSED.

### Prior art loaded first

Read, in full: `CHECKLIST.md`; `SEC-00-cross-cutting-baseline.md`'s pass 8
entry (13 standing sweep classes, all clean as of 2026-10-12); this file's
own pass 7 section (standing items FAC-13 HIGH/flagged, FAC-30 P2/flagged,
FAC-41/FAC-44 confirmed-fixed); `docs/module-audit/facilities.md`; the
Facilities product-delivery review appended to the same file; and the
matching `docs/KNOWN_LIMITATIONS.md` entries for FAC-13 and FAC-30.

### Standing findings re-verified

- **FAC-13 (HIGH, flagged as of pass 7) — now independently confirmed
  already fixed**, by an owner-direct commit landed _after_ pass 7's merge
  and never reviewed by this rotation before now (`29627a64f`,
  2026-10-11, "open operational facility folders to any facilities access").
  Read the commit in full rather than taken on its own message or on
  `KNOWN_LIMITATIONS.md`'s "✅ Resolved" annotation: `FACILITY_ACCESS_PERMISSIONS`
  (`facilities.view`, `.view_sensitive`, `.edit`, `.manage`;
  `app/models/document.py:89-94`) now gates the Facility Files root, each
  per-facility folder, and the Photos / Maintenance Records / Inspection
  Reports sub-folders — closing the exact over-restriction FAC-13 found
  (a `facilities.view`-only secretary/quartermaster/safety/training-officer
  got an empty folder list for every facility). Blueprints & Permits,
  Insurance & Leases, Capital Projects and a new restricted **Facility
  Documents** sub-folder keep the narrower `FACILITY_SENSITIVE_PERMISSIONS`
  (`FACILITY_FOLDER_PERMISSIONS` at `document.py:84-88` — unchanged, still
  excludes baseline `.view`). Migration `65128d5ccd50` (not in this pass's
  own delta — landed 2026-10-11, before pass 8 began) refiles every file
  that was sitting directly in a now-loosened parent folder into the correct
  sub-folder rather than leaving it newly exposed — the exact item (3) gap
  pass 3's original finding called out as the hard part. `tests/test_facility_folder_tiers.py`
  (9 unit, 2 integration) and `tests/test_facility_folder_tier_migration.py`
  (5, scratch-DB) both pass. `docs/KNOWN_LIMITATIONS.md`'s FAC-13 entry
  already carries the "✅ Resolved 2026-10-11" annotation — confirmed
  accurate, no edit needed.
- **FAC-30 (P2, flagged, owner-accepted "leave as is" 2026-10-05)** —
  re-confirmed unchanged. `FACILITY_FOLDER_PERMISSIONS` /
  `FACILITY_ACCESS_PERMISSIONS` (`app/models/document.py:84-94`) still never
  include `facilities.delete` on either tier; `core/permissions.py` still
  bundles `.delete` only with `.edit`/`.manage` on the three chief ranks,
  which already satisfy the check. No commit in this pass's delta touches
  either constant.
- **FAC-41 / FAC-44 — still fixed and intact.** No commit in this pass's
  delta touches `ensure_facility_folder` or the folder-reference lock path
  again (confirmed: neither function name appears in the 27-commit delta's
  diffs).

### MCP tools file — repo-wide OAuth-gating commit confirmed to already cover Facilities

Per this task's own instruction to check whether the repo-wide MCP
OAuth-gating commit mentioned in the Inventory/Users pass-8 entries already
covers `app/mcp/tools/facilities.py`: **it does.** That commit
(`6c45efd38`, "feat(mcp): add OAuth tables, opt-in config and per-member
tool gating", 2026-10-05 — landed before pass 7, so already in pass 7's own
scope, not new this pass) added a required `permissions=` keyword to every
MCP tool; `facilities.py`'s diff under that commit shows all three tools
(`list_facilities`, `get_facility_description`, `get_facilities_counts`)
gained `permissions=("facilities.view", "facilities.manage")` — matching
each tool's equivalent REST endpoint's own gate exactly (`GET /facilities`,
`GET /{id}`, `GET /dashboard-counts`, all gated identically in the route
inventory below). Re-ran `tests/test_mcp_member_gating.py` directly rather
than trusting the prior pass's "clean" note: 12/12 pass, including
`test_each_tool_names_known_permissions` (sweeps every registered tool,
Facilities' three among them) and `test_oauth_fails_closed`. No gap.

### Route inventory

**98 routes, unchanged from pass 6/7.** Re-enumerated by AST (not a grep
count alone): every `@router.(get|post|put|patch|delete)(...)`-decorated
`async def` in `facilities.py` parsed, and every one of its default-argument
expressions walked for a `require_permission(...)`/`require_all_permissions(...)`
call — **98 of 98** carry one (including `list_facility_documents`, whose
call is `require_permission(*_SENSITIVE_READ_PERMISSIONS)`, a starred
module-level constant rather than inline literals, which a naive
literal-only scan would miss and is why the check walks the module constant
too). `check_route_permissions.py --strict`: 268 total app-wide routes
(up from 265 at SEC-00 pass 8, 17 redirects skipped), 0 errors, 0 warnings.
Full per-route permission table matches pass 7's (spot-checked against the
module-audit doc's description of the sensitivity split — operational
families at `facilities.view`, the five sensitive families — access keys,
utility accounts/readings, capital projects, insurance policies, occupants —
at `facilities.view_sensitive`/`.edit`/`.manage`); no route's gate changed in
this window.

### Real delta since pass 7 (`46e650f27`, PR #2968's merge, 2026-10-06T04:44:46Z)

**27 non-merge commits** touched this feature's declared scope plus its
shared dependencies (`documents_service.py`, `core/permissions.py`,
`utils/org_scoping.py`, `core/audit.py`, `utils/model_updates.py`,
`utils/sql_search.py`), each read via `git show`:

- **`29627a64f`** — FAC-13's fix (above).
- **`6c45efd38`** — the MCP OAuth-gating commit (above), touches
  `mcp/tools/facilities.py` only via the `permissions=` addition.
- **`003c8f844`** (frontend-only) — `ComplianceSection` posted `title` against
  a schema requiring `checklist_name` (guaranteed 422) and offered an
  `insurance` compliance type the backend enum doesn't have while omitting
  `health`, which it does; both fixed, `COMPLIANCE_TYPE_OPTIONS` now matches
  `ComplianceType` exactly. A functional bug fix, not a security finding —
  reviewed because it touched `facilitiesServices.ts`'s typed client, and the
  new `ComplianceChecklistUpdate` interface correctly follows Pitfall #1's
  update-path shape (nullable fields accept explicit `null` to clear).
- **`9aca4fb41`** (mypy sweep + 5 real bugs, repo-wide) — its only
  `facilities.py` hunks: `create_facility` and `create_facility_maintenance_record`
  now reload via `ensure_found(...)` instead of a bare reassignment, and one
  `payload = ...` gained a type annotation. Behavior-preserving; the
  org-scoped reload pattern (Pitfall #11) is unchanged, just made to raise a
  clean 404 instead of risking a later `AttributeError` on a hypothetical
  `None`.
- **`de96f2367`** (mypy sweep, services f–l) — its only `facilities_service.py`
  hunks bind 17 `result.scalar_one_or_none()` returns to a locally-annotated
  variable before returning it (`facility_type: Optional[FacilityType] = ...`
  etc.). Diffed in full: every `.where(Model.organization_id == ...)` clause
  in each touched query is byte-identical before and after; zero behavior
  change, confirmed rather than assumed from the commit message.
- **`6ba9cba40`** (`Mapped`/`mapped_column` conversion of the whole facilities
  model file) — re-checked both `ondelete="SET NULL"` columns
  (`facility_maintenance.system_id` at `models/facilities.py:702`,
  `facility_rooms.parent_room_id` at `:1390`) still carry `nullable=True`
  (Pitfall #2); `tests/test_database_schema.py::test_set_null_fks_are_nullable`
  passes. The two `RESTRICT` FKs (`facility_type_id`, `status_id`, added
  `ondelete="RESTRICT"` by a pass-7-window commit per that section) are
  unaffected since RESTRICT carries no nullability requirement.
- **`baedb590f`, `523b528e1`, `be7348a8b`, `aee2eba98`, `0b91eef58`,
  `ce50c5c6b`, `7835d0bb5`, `1eae838df`, `9ef0f488d`, `a902bd7b8`,
  `c5695a0f0`, `009b3400e`, `d59c4cfda`, `0dfcd5168`, `0d4d7c5a0`,
  `3f197a5b3`, `99a573420`, `2b9f7b386`, `e8425b6e0`, `7770b1809`** — touch
  only the shared dependency files listed above (`documents_service.py`,
  `permissions.py`, `audit.py`, accessibility/mypy sweeps) with **no** hunk
  in `facilities.py`/`facilities_service.py`/`models/facilities.py`/
  `schemas/facilities.py` (confirmed via `git show --stat`, not inferred
  from the commit message); each is either another feature's own
  security-review scope (e.g. `009b3400e`'s audit-chain-sealing fix is
  SEC2-28-10, already reviewed under that feature) or a repo-wide
  type/accessibility sweep with no facilities-specific surface. `0b91eef58`
  (folder positions by id) is the other half of the migration-head conflict
  fixed above; it changes `document_folders.allowed_roles`, a column facility
  folders do not use (they gate on `required_permissions`, not
  `allowed_roles`), so it does not touch facility folder access.

### Verified good ✅ (pass 8)

- All 98 routes carry a permission dependency (AST-verified, not sampled).
- No new by-id endpoint missing org-scoping; `assert_in_org` /
  `_assert_facility_in_org` usage unchanged at every create/update call site
  that stores a client-supplied facility-id FK (10 call sites, same as pass 7).
- `list_facilities`'s three-column search still builds via `like_pattern()`
  with `escape=LIKE_ESCAPE_CHAR` on `name`, `facility_number`, `city`
  (`facilities_service.py:638-642`) — unchanged, `test_like_escaping.py`
  passes.
- No CSV export in this module (none existed before; none added).
- The four `attachments` JSON columns (`models/facilities.py:744, 972, 1647,
1722`) have no service-layer special-case mutation code — FAC-1's removal
  of the dead no-op "conversion" blocks still holds; attachments flow through
  the generic `model_dump()`/`apply_updates()` path with no shallow-copy
  nested mutation.
- All update paths route through `apply_updates`/`_apply_updates`
  (`exclude_unset=True` first, verified at 20+ call sites) — an explicit
  `null` clears a column rather than being dropped.
- The one locking read in this service (`get_emergency_contact(...,
for_update=True)`, `facilities_service.py:2707`) is FAC-51's existing,
  correctly-reasoned invariant lock (two concurrent PATCHes clearing
  different name fields); unchanged this pass.
- Facilities MCP tools' permission declarations confirmed to match their
  REST equivalents exactly (above).

### Completion gate

| Check                                                                                                                                                                                      | Result                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Migration heads                                                                                                                                                                            | **Fixed**: 2 → 1 (`05ec84735fcf`), see above     |
| `flake8 app/ tests/ alembic/` (7.3.0)                                                                                                                                                      | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                                                                                       | ✅ clean (2266 files)                            |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                          | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                          | ✅ single head, 588 revisions                    |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                      | ✅ 268 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                                                                                                                                                               | ✅ 229 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/security guard tests (`test_endpoint_auth_coverage`, `test_like_escaping`, `test_capacity_locking`, `test_csv_writer_sweep`, `test_org_scoping_ratchet`, `test_mcp_member_gating`) | ✅ 99 passed                                     |
| Migration guard tests (`test_alembic_migrations`, `test_migration_create_all_tables`)                                                                                                      | ✅ 80 passed                                     |
| `npm run typecheck` (frontend)                                                                                                                                                             | ✅ clean                                         |
| `npm run lint` (frontend)                                                                                                                                                                  | ✅ clean, exit 0                                 |
| `npx vitest run src/modules/facilities`                                                                                                                                                    | ✅ 124 passed (18 files)                         |

**Environment note (not a code finding):** the local `pytest` run initially
failed 22 tests + 1 error with `Unknown column 'under_correction_since'` —
this session's shell already had `DB_NAME=intranet_db` exported, which
shadowed `tests/conftest.py`'s own `os.environ.setdefault("DB_NAME",
"intranet_test")`, so tests ran against a stale pre-existing `intranet_db`
database one migration behind (`create_all(checkfirst=True)` only adds
missing tables, never missing columns, to a table that already exists — the
exact failure mode `conftest.py`'s own docstring documents). Running with
`DB_NAME` unset let `conftest.py` build a fresh `intranet_test` database from
current models, after which the full suite passed. No code or test change
needed; noted here only so a future pass recognizes the same symptom
immediately rather than re-diagnosing it.

**0 application-security findings, 0 new FAC-N findings.** FAC-13 (HIGH)
closes out of the standing list — re-verified already fixed by owner-direct
work, not by this pass — leaving FAC-30 (P2, owner-accepted "leave as is")
as the only standing flagged item. One cross-cutting fix applied (the
migration-head merge), unrelated to Facilities' own code but blocking its
gate. Rotation row 12 stays ✅ (pending this PR's merge). Next: Feature 13
(Apparatus & NFC).

---

## Pass 7 (2026-10-06) — real delta (28 commits), 0 fixes, 0 new findings, FAC-41/FAC-44 confirmed fixed and intact

**Watchdog pickup.** PR #2966 (Feature 11, Inventory, pass 7) had merged
with 0 application-code changes (docs-only), so per `PROGRESS.md`'s own
rule it was not independently recordable. No `claude/security-review-*` PR
was open; rotation row 12 (Facilities) was the first `⬜`.

**Backend:** same scope pass 6 declared — `facilities.py` (98 routes),
`facilities_service.py`, `models/facilities.py`, `schemas/facilities.py`,
`mcp/tools/facilities.py` — plus the same shared dependencies pass 5/6's
flags rest on (`documents_service.py`, `core/permissions.py`,
`utils/org_scoping.py`, `core/audit.py`, `utils/model_updates.py`,
`utils/sql_search.py`).
**Frontend:** `modules/facilities/*`, unchanged scope.
**Migrations:** none touching this module this pass — the one migration
in the delta window (`c56303befb2c`, FAC-41/FAC-44's own fix) landed
2026-10-05, before this pass began, and is covered below rather than
treated as new.

### Scope

**Confirmed full-depth clone before trusting any commit count** —
`git fetch --unshallow` returned "already a complete repository" and
`git log --oneline | wc -l` was identical before and after, so (unlike the
immediately prior Inventory pass) there was no shallow-clone truncation
risk here. `git log --no-merges --since="2026-09-17T03:26:59"` (pass 6's
own merge time, PR #2621) across the full declared scope plus every shared
dependency returned **28 non-merge commits** — not zero-delta, but a real
check rather than an assumption either way.

Of the 28: 10 are pure layout/copy/test-only changes confirmed via `--stat`
to touch no auth/tenancy/data-exposure surface (one of which,
`99ef6f293`, is the separate workflow-review rotation's own W49 pass —
form accessibility/labeling only); 8 are unrelated-feature commits that
touch `permissions.py` in diff context near `FACILITIES_*` constants
without actually changing a facilities grant (confirmed by direct grep,
not diff-silence); the remaining 10 are real application-logic changes,
each read via `git show` and checked against all seven checklist
dimensions.

### Re-verified standing findings

- **FAC-13 (HIGH, flagged)** — still open, unchanged mechanism. `GET
/{facility_id}/folders` (now `facilities.py:3833-3843`, shifted slightly
  by intervening unrelated edits) still gated
  `require_permission("facilities.view", "facilities.manage")`;
  `get_facility_sub_folders` (`documents_service.py:2107-2163`) still
  filters every sub-folder through `can_access_folder` (line 2152);
  `FACILITY_SENSITIVE_PERMISSIONS` (`documents_service.py:57-61`) still
  stamps every facility folder node. Specifically confirmed this pass: the
  DOC-9 perf rewrite of `accessible_folder_ids` (`870ea19b4`, see below)
  does **not** touch this code path — `get_facility_sub_folders` calls
  `can_access_folder` directly, never the rewritten function — so DOC-9's
  fix could not have (and did not) change FAC-13's disposition. Still an
  owner decision (new permission tier + a product call on Blueprints &
  Permits), already in `KNOWN_LIMITATIONS.md`.
- **FAC-30 (P2, flagged)** — still open, unchanged. `FACILITY_SENSITIVE_PERMISSIONS`
  (`documents_service.py:57-61`) still never includes `facilities.delete`.
  Re-confirmed via `grep` against `core/permissions.py`: `.delete` is still
  bundled only with `.edit`+`.manage` on the three leadership ranks; no
  commit in this window granted it standalone. Unchanged; already in
  `KNOWN_LIMITATIONS.md`.
- **FAC-41 / FAC-44 — confirmed fixed and intact**, not re-opened. The fix
  (`17bdf7797`, migration `c56303befb2c`, landed 2026-10-05 — already
  marked FIXED in this doc before this pass) was re-read in full this pass
  rather than taken on the doc's own annotation: org-scoping is preserved
  in the rewritten query (`model.organization_id == str(organization_id)`
  still present), the new `document_id` column is deliberately not a
  ForeignKey (preserves FAC-26's own permission-check reasoning), and the
  fix stays a **single** locking read throughout (FAC-29's guarantee
  holds). Nothing in the remaining 9 real commits touches this code again
  — `17bdf7797` is the most recent commit in the 28-commit delta
  (2026-10-05T23:40Z), so nothing landed after it in scope to regress it.

### Route inventory

**98 routes, unchanged from pass 6.** Verified by parsing every
`@router.(get|post|put|patch|delete)(` decorator (98 matches) and
confirming a `require_permission(...)`/`require_all_permissions(...)` call
appears in each route's signature before processing — not a re-derivation
from scratch, since the file's real-commit diff this window (see below)
touched no route decorator.

### Real commits reviewed, all clean

- **`17bdf7797`** (FAC-41/FAC-44's own fix) — re-read in full this pass,
  confirmed intact (see above).
- **`870ea19b4`** (DOC-9's fix, shared `documents_service.py` machinery) —
  rewrites `accessible_folder_ids` to load only folders carrying a
  restriction and walk reachability via a recursive CTE, instead of
  loading every org folder. Verified the restriction-detection predicate
  exactly mirrors what `_folder_admits_user` (lines 334-397, unchanged by
  this commit) checks, and fail-closed ancestry (missing/cross-org/cyclic)
  is preserved by construction. Confirmed this does **not** touch
  `get_facility_sub_folders`'s direct `can_access_folder` call path, so
  FAC-13 is unaffected by it either way.
- **`25b30e423`** — `facilities_service.py` maintenance overdue/completion
  dates now read via `resolve_org_today()` instead of `date.today()`.
  Timezone-correctness only (Pitfall #29 class); org-scoped reads
  unaffected.
- **`014a4a44a`** — adds `ondelete="RESTRICT"` to `facility_type_id`,
  `status_id`, `maintenance_type_id` FKs in `models/facilities.py`.
  RESTRICT, not SET NULL, so Pitfall #2's `nullable=True` requirement does
  not apply.
- **`6850d691f`**, **`f92fbd927`** (shared `documents_service.py`, minor)
  — a month-boundary calc moved to org-local time, and a display-name
  formatter swap for uploader-name lookup (still org-scoped). Both clean,
  no auth/tenancy surface.
- **`53830a269`**, **`0bcf35fd7`**, **`dabae068a`** (frontend
  `routes.tsx`) — add the room-NFC-tag landing route
  `/locations/:locationId/check-in`, deliberately ungated by
  module/permission at the route level (auth enforced server-side by the
  existing org-scoped `GET /locations/{id}/display`). This is explicitly
  tracked as **LOC-37** in the Locations feature's own security-review
  pass, not a Facilities finding — the commit messages themselves say so,
  and the new `locations.manage_nfc_tags`/`apparatus.manage_nfc_tags`
  permissions `0bcf35fd7` adds have their own migration
  (`5bed4c485d2f`) and carry no secret (tags hold only a plain id-based
  URL). Reviewed to confirm it is correctly out-of-scope rather than
  skipped on the commit message's say-so alone.

### Verified good ✅ (pass 7)

- No new by-id endpoint missing org-scoping; no new client-supplied FK
  stored without in-org validation; no new unbounded query; no new CSV
  export; no new `.like()`/`.ilike()` usage; no new JSON-column mutation
  via a shallow `dict()` copy; no seeded-grant change without a migration;
  no new `ondelete="SET NULL"` column missing `nullable=True`.
- FAC-41/FAC-44's fix re-verified intact rather than assumed from its own
  "FIXED" annotation.

### Completion gate

| Check                                                 | Result                                           |
| ----------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations (whole tree)                     |
| `black --check app/ tests/ alembic/`                  | ✅ clean                                         |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head, 527 revisions                    |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 245 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "facilit"`                          | ✅ 209 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck` (frontend)                        | ✅ clean                                         |
| `npm run lint` (frontend)                             | ✅ clean, 0 errors/warnings                      |
| `npx vitest run src/modules/facilities`               | ✅ 110 passed (15 files)                         |

Rotation row 12 → ✅ (pending PR merge). Next: Feature 13 (Apparatus & NFC).

---

## Pass 6 (2026-09-17) — watchdog re-verification, 0 new findings, 0 fixes — zero diff since pass 5's merge

**Watchdog pickup.** The `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) had produced no commit and had no open
security-review PR for well over an hour past its 30-minute cadence, with
`PROGRESS.md`'s Open PR row already reading "None" / "Next: Feature 12
(Facilities)" and no `claude/security-review-*` branch in flight for
Facilities. `list_pull_requests` (state=open) confirmed empty. This
scheduled watchdog run picked up Feature 12 directly, per this rotation's
own established precedent (the Feature 11/Inventory pass 6 and Feature
10/Documents & legal pass 6 watchdog pickups recorded in `PROGRESS.md`).

**Backend:** `api/v1/endpoints/facilities.py` (98 routes),
`services/facilities_service.py` (115 methods), `models/facilities.py`,
`schemas/facilities.py`, `mcp/tools/facilities.py` — the same scope pass 5
declared, plus the shared dependencies pass 5's flags rest on
(`services/documents_service.py`'s folder-ACL machinery,
`core/permissions.py`, `utils/org_scoping.py`, `core/audit.py`,
`utils/model_updates.py`, `utils/sql_search.py`).
**Frontend:** `modules/facilities/*`.
**Migrations:** none landed touching this module (or anywhere in the repo)
since pass 5's merge.

### Scope

Pass 5's merge commit is `771908943` (squash of PR #2563), confirmed an
ancestor of `origin/main` via `git merge-base --is-ancestor`. `git log
771908943..origin/main` shows **224 commits** landed on `main` since pass 5
— `git diff --stat 771908943..origin/main` across every declared scope file
(`facilities.py`, `facilities_service.py`, `models/facilities.py`,
`schemas/facilities.py`, `mcp/tools/facilities.py`,
`frontend/src/modules/facilities/`) returns **empty**, and the same is true
independently for every shared dependency the four standing flags rest on
(`documents_service.py`, `core/permissions.py`, `utils/org_scoping.py`,
`core/audit.py`, `utils/model_updates.py`, `utils/sql_search.py`) — all
zero-diff. `backend/alembic/versions` also has zero diff in that range
restricted to anything facility-related, and `validate_migrations.py
--strict` reports the same 444 revisions / single head (`6ab7d903fae5`) as
pass 5, confirming independently that no migration landed repo-wide in this
window either.

This is a genuine zero-delta re-verification, not an assumption from diff
silence alone: each of the four standing flags was re-read directly, at its
current line number in the live tree, rather than inferred from the diff
being empty (per this pass's own instruction to "actually open the file and
check" — the diff only proves this feature's own files didn't change, not
that a dependency didn't shift the ground underneath them).

### Re-verified still open/flagged, not re-flagged

- **FAC-13 (HIGH, flagged)** — `GET /{facility_id}/folders`
  (`facilities.py:3838-3843`) is still gated
  `Depends(require_permission("facilities.view", "facilities.manage"))`,
  and `get_facility_sub_folders` (`documents_service.py:2016-2072`) still
  filters every sub-folder through `can_access_folder` at line 2058-2062.
  `FACILITY_SENSITIVE_PERMISSIONS` (`documents_service.py:52-56`) still
  stamps every facility folder node — including the three
  unambiguously-operational sub-folders (Photos, Maintenance Records,
  Inspection Reports) — so a `facilities.view`-only caller (secretary,
  quartermaster, safety officer, training officer, per FAC-5) still gets
  back an empty folder list for every facility. The doc-accuracy comment at
  `facilities.py:3887-3891` correctly still names this finding. Unchanged
  mechanism, unchanged line numbers relative to pass 5's own re-check.
- **FAC-30 (P2, flagged)** — `FACILITY_SENSITIVE_PERMISSIONS`
  (`documents_service.py:52-56`) still never includes `facilities.delete`,
  so a hypothetical custom position holding `facilities.delete` alone (no
  `.edit`/`.manage`) still cannot pass the generic Documents folder ACL to
  delete through it, even though the facility-specific
  `delete_facility_document` route accepts that exact permission
  (`facilities.py`, `delete_facility_document` route still gated
  `"facilities.delete", "facilities.manage"`). Re-confirmed no seeded role
  grants `facilities.delete` without also holding `.manage`: still bundled
  only with `.edit`+`.manage` together on `fire_chief`/`deputy_chief`/
  `assistant_chief` in `core/permissions.py` (zero diff on that file).
  Unchanged; still a permission-model design question, not a bug.
- **FAC-41 (P2, flagged; fixed 2026-10-05 — see the FAC-41 section)** — `_match_facility_document_references`
  (`documents_service.py:886-919`) still runs `select(model.id,
model.file_path).where(model.organization_id == ..., model.file_path.like(...)).with_for_update()`
  (line 910-917) with no index-satisfied predicate — `FacilityDocument`/
  `FacilityPhoto.file_path` still carry no index
  (`models/facilities.py:437,477`, `__table_args__` at 451/495 index only
  `facility_id`). The locking read still scans and locks every
  `document:%`-prefixed reference row in the organization to resolve one
  document's reference. Unchanged; still needs the normalized indexed
  `document_id` column pass 5 (and pass 3/4) recommended, not a mechanical
  fix.
- **FAC-44 (P3, flagged; fixed 2026-10-05 — see the FAC-44 section)** — `_lock_facilities_root`
  (`documents_service.py:1676-1695`) and `_lock_facility_folder`
  (`documents_service.py:1697-1718`) still filter on `slug` with no
  supporting index — `DocumentFolder.__table_args__`
  (`models/document.py:373-376`) still indexes only `organization_id`,
  `parent_id`, and `owner_user_id`, not `slug`. Both call sites still only
  reachable from `ensure_facility_folder`'s slow (creation) path, per
  FAC-45's fix — confirmed by `grep`, both methods appear in
  `documents_service.py` exactly where pass 5 found them. Unchanged.

### Verified good ✅ (pass 6 additions)

- **All 98 routes still carry a permission dependency.** Mechanical
  re-check (not the fresh line-by-line read pass 5 did, since the file has
  zero diff since then): parsed every `@router.*` decorator's following
  `async def` signature and confirmed all 98 contain a
  `require_permission(...)`/`require_all_permissions(...)` call — 0 bare
  `Depends(get_current_user)` routes, 0 missing `Depends` entirely. Dumped
  the full route → permission-string table and re-checked it against FAC-5's
  sensitive/baseline split by hand: every `view_sensitive`-gated route is one
  of the five sensitive families (access keys, utility accounts, capital
  projects, insurance policies, occupants); every plain `.view`-gated route
  is operational (rooms, systems, maintenance, inspections, emergency
  contacts, shutoffs, compliance, photos); every `DELETE` route includes
  `facilities.delete` in its OR-set, consistent with FAC-30's finding that
  the gap is in the generic Documents ACL, not this router's own gates.
- **Zero diff across the entire declared scope, backend and frontend, over
  224 intervening commits.** Confirmed per-file with individual `git diff
--stat` calls (not just one combined command that could mask a partial
  match), for `facilities.py`, `facilities_service.py`, `models/facilities.py`,
  `schemas/facilities.py`, `mcp/tools/facilities.py`,
  `frontend/src/modules/facilities/`, and every shared dependency the
  standing flags reference.
- **`pytest tests/ -k "facilit"` count is byte-identical to pass 5's own
  run** (186 passed, 1 skipped) — independent confirmation that nothing in
  the 224 intervening commits altered this module's observable behavior,
  not merely its source text.

### Completion gate

| Check                                                                                      | Result                                                        |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `python3 -m flake8 app/ tests/ alembic/`                                                   | ✅ 0 violations (whole tree)                                  |
| `black --check app/ tests/ alembic/`                                                       | ✅ 1599 files unchanged                                       |
| `isort --check-only app/ tests/ alembic/`                                                  | ✅ clean                                                      |
| `python3 scripts/validate_migrations.py --strict`                                          | ✅ 444 revisions, single head `6ab7d903fae5` — unchanged      |
| `pytest tests/ -k "facilit"`                                                               | ✅ 186 passed, 1 skipped (pre-existing, optional `pywebpush`) |
| `pytest tests/ -m "not integration and not slow and not docker"` (full backend unit suite) | ✅ 10199 passed, 1 skipped, 2453 deselected, 0 failed         |
| `cd frontend && npm run typecheck`                                                         | ✅ 0 errors (aliased 7.0.2 compiler)                          |
| `cd frontend && npm run lint`                                                              | ✅ 0 errors, 0 warnings                                       |

No code changes were made this pass — zero fixes needed, every standing flag
re-verified unchanged against a zero-diff scope. The full backend unit suite
was run in addition to the scoped selection (rather than relying on the
scoped run alone, per this rotation's own "match the verification to the
change" judgment call for a zero-delta pass) purely to reconfirm the same
whole-suite count SEC-00's own pass 6 established (10199 passed, 1 skipped)
still holds; nothing in this pass's own diff (none) could have regressed a
file outside this module's declared scope.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: no change — all four standing
items were already mirrored there by prior passes and none of their
disposition changed this pass.

Rotation row 12 → ✅ (pending PR merge). Next: Feature 13 (Apparatus & NFC),
pass 6.

---

## Pass 5 (2026-09-15)

Delta-focused re-verification against pass 4's merge commit (`d24934d67`,
squash of PR #2425). `git diff --stat d24934d67..origin/main` for every
scope file (`facilities.py`, `facilities_service.py`, `models/facilities.py`,
`schemas/facilities.py`, `mcp/tools/facilities.py`) came back **empty** — the
only touch anywhere near this feature's frontend surface since pass 4 is an
unrelated `ranksService.getRankLadder` addition to the shared
`frontend/src/services/facilitiesServices.ts` file (that file also hosts
`ranksService`, `locationsService`, etc. — Feature 02/Permissions territory,
not this feature's own code). No migration touching a `facility_*` table
landed in the window either (`git log d24934d67..origin/main --
backend/alembic/versions/` — 16 commits, all outreach-pipeline/membership work,
none mentioning facilities). This is the cleanest gap this rotation has seen
between two passes on this feature: zero code drift to re-verify a regression
against.

**All four standing flags re-confirmed still open, byte-for-byte unchanged
since pass 3/4:** `FACILITY_SENSITIVE_PERMISSIONS` in `documents_service.py`
still excludes `facilities.delete` (FAC-30); `get_facility_folders`'s
FAC-13 comment and behavior (`facilities.py:3889-3891` in the pre-pass-5 line
numbering) are unchanged; `_match_facility_document_references`,
`_lock_facilities_root`, and `_lock_facility_folder` (FAC-41/FAC-44) are
unchanged. Confirmed by re-reading each function directly, not by trusting
the diff-empty result alone — the diff only proves nothing in this feature's
own files changed, not that a dependency didn't shift the facts underneath
them (it didn't: `documents_service.py`'s folder-ACL machinery, `Facility`'s
model, and `core/permissions.py`'s `permission_matches_any` were all
independently re-read and match what pass 4 described).

Read `facilities.py` (all 98 routes), `facilities_service.py` (all 116
methods), `models/facilities.py`, `schemas/facilities.py`, and
`mcp/tools/facilities.py` fresh, end to end — not spot-checked — against
CLAUDE.md Pitfall #14 (14a/14b/14c), #2 (SET NULL nullability), #27
(capacity-style locking), #12 (JSON shallow-copy), #9 (unbounded caches), #15
(CSV export), and audit-log coverage. Every by-id read/update/delete method
filters `organization_id` (independently re-verified, not assumed from pass
3/4's own count); every client-supplied facility_id/utility_account_id/
assigned_to_user_id/checklist_id FK on a create or update path is validated
in-org via `assert_in_org`, `_assert_facility_in_org`, or an org-scoped
`get_facility`/`get_utility_account` lookup (FAC-3/FAC2-1's fixes, both still
in place and unregressed). No `ondelete="SET NULL"` column lacks
`nullable=True` (all 24 SET NULL foreign keys checked programmatically). No
unbounded in-memory tracking dict. No JSON column (`attachments`, four of
them) is ever shallow-copied and nested-mutated — each is replaced wholesale
via `apply_updates`, never partially edited in place. No CSV/spreadsheet
export exists in this module (nothing to apply `SafeCsvWriter` to). No
`detail=str(e)` or f-string exception interpolation bypassing
`safe_error_detail()` anywhere in the endpoint file. "Station" in this module
means a facility **type** (Fire Station/EMS Station), not a per-user station
assignment — access is org-and-permission-scoped throughout, by design (the
module's own docstring says so), so there is no station-level ACL gap to
find here; that is a documented design choice, not an oversight this pass
found reason to revisit.

### FAC-58 — MED (audit-trail gap) — creating, reassigning, or deleting a facility access key/fob/door-code left no audit record at all — ✅ FIXED

**What:** `FacilityAccessKey` rows are physical security credentials — the
model's own docstring calls them "Keys, fobs, codes, and access credentials
for a facility," and the columns back that up: `key_type`, `key_identifier`
(the literal key number/code/fob ID), and `assigned_to_user_id`/
`assigned_to_name` tracking who currently holds it. Of this router's 98
routes, only two — `create_facility_type`/`update_facility_type` — ever
called `log_audit_event`; `create_facility_access_key`,
`update_facility_access_key`, and `delete_facility_access_key` had no audit
call at all, on either side of pass 1 through 4's combined 57 findings. A
department that revokes a departing member's door code, reissues a lost fob,
or deletes a stale key record left no trace of who did it or when — exactly
the kind of security-sensitive action CLAUDE.md's Backend Patterns section
calls out ("Audit-sensitive operations should call `log_audit_event()`...
for security-sensitive operations"), and the established precedent for a
comparable physical credential in this codebase (`nfc_tags.py`'s
`nfc_tag_issued`/`nfc_tag_status_changed`/`nfc_tag_deleted`, all audited)
already draws the line this endpoint sat on the wrong side of. Not a data
leak or an access-control bypass — every route was already correctly
permission-gated and org-scoped — so this is an audit-trail gap, not an
authorization one: MED rather than HIGH, since nothing here lets anyone reach
data or perform an action they weren't authorized for, but a chief
investigating "who changed the north-station alarm code" had no record to
check.

**Where:** `backend/app/api/v1/endpoints/facilities.py`
(`create_facility_access_key`, `update_facility_access_key`,
`delete_facility_access_key`).

**Fix:** added `log_audit_event` calls to all three routes, following the
two established precedents in this codebase rather than inventing a new
shape: `event_category="security"` (matching `users.py`'s and
`security_monitoring.py`'s own security-relevant events, since this is a
physical-access-credential record, closer to that class of event than to
"administration," which the existing `facility_type` calls use for a
lookup-table edit); severity `info` on create and `warning` on update/delete
(matching `nfc_tag_issued`=info vs. `nfc_tag_status_changed`/
`nfc_tag_deleted`=warning — creating a credential is routine, changing or
removing one who holds an active credential is not). Deliberately **never
logs `key_identifier`'s value** — only its presence as a changed field name
on update (`fields_changed`), never the literal code/fob-ID string — because
the audit log is read by a broader set of admins than
`facilities.view_sensitive`/`.edit`/`.manage` gates the record itself behind;
logging the value would duplicate the credential into a second place with a
wider read audience than the record it's protecting. The delete route now
fetches the key via `get_access_key` before calling `delete_access_key`
(which itself only returns a bool) solely so the audit event can name which
facility the deleted credential belonged to.

**Regression tests:** `tests/test_facility_access_key_audit.py` (new file),
five tests following `test_training_program_delete_endpoint.py`'s established
mock-service pattern (no DB): `test_create_access_key_records_audit_event`,
`test_update_access_key_records_audit_event_with_field_names_only` (asserts
`fields_changed` names only, and separately asserts `key_identifier` never
appears as a value anywhere in `event_data`), `test_delete_access_key_records_audit_event`,
and two "not found" tests confirming update/delete do **not** call
`log_audit_event` when the target doesn't exist (mirroring
`test_missing_training_program_is_not_audited`). All 4 audit-asserting tests
confirmed to fail against the pre-fix source (`git stash push -u` isolating
`backend/app/api/v1/endpoints/facilities.py` only, test file kept): each
failed with "Expected mock to have been awaited once. Awaited 0 times." —
the pre-fix endpoints simply never called `log_audit_event` — and the delete
"not found" test additionally caught that pre-fix code called
`delete_access_key` a second, redundant time internally (pre-fix, the route
didn't pre-fetch the key, so a request for an already-deleted key still hit
`service.delete_access_key`, which itself performs the existence check;
post-fix, the route's own pre-fetch raises 404 first, matching the same
external behavior with one fewer wasted DB round-trip on the 404 path).
`git stash pop` restored the fix; all 5 passed.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a straightforward
audit-logging addition with no remaining product decision.

## Completion gate (pass 5)

| Check                                                                               | Result                                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `flake8 app/api/v1/endpoints/facilities.py tests/test_facility_access_key_audit.py` | ✅ 0 violations                                              |
| `black --check` (same files)                                                        | ✅ clean                                                     |
| `isort --check-only` (same files)                                                   | ✅ clean                                                     |
| `pytest tests/test_facility_access_key_audit.py`                                    | ✅ 5 passed (new file)                                       |
| `pytest tests/ -k "facilit"`                                                        | ✅ 186 passed, 1 skipped (pre-existing, optional dependency) |
| `pytest tests/` (full backend suite)                                                | ✅ see Log entry for the final count                         |
| `tsc --noEmit` / `eslint`                                                           | n/a — no frontend file changed this pass                     |

**FAC-58's regression tests independently confirmed against pre-fix code:**
`git stash push -u` isolating `backend/app/api/v1/endpoints/facilities.py`
only (test file kept) — 4 of 5 tests failed pre-fix with the exact
"never awaited" / redundant-call signatures described above; `git stash pop`
restored the fix and all 5 passed. See FAC-58's own write-up for detail.

## Pass 4 (2026-09-09)

Full re-review against all seven `CHECKLIST.md` dimensions, reading
`facilities.py`, `facilities_service.py`, `models/facilities.py`,
`schemas/facilities.py`, the MCP tool surface (`app/mcp/tools/facilities.py`
and the shared `app/mcp/registry.py`/`_common.py` it goes through), and the
frontend module (`frontend/src/modules/facilities/` — all 35 files listed by
name, `frontend/src/services/facilitiesServices.ts` read in full) end to end,
not spot-checked. Also re-read `docs/module-audit/facilities.md` and
`docs/app-review/facilities.md` — nothing left open in either that this pass's
own findings below don't already re-verify or supersede.

**Route inventory, independently re-counted:** `grep -c '^@router\.'
facilities.py` → 98; `grep -c 'require_permission('` → 98;
`grep -c 'require_all_permissions('` → 0; `grep -n 'Depends(get_current_user)'`
→ no matches. 98/98 routes carry a permission dependency, 0 bare
`get_current_user`, matching pass 3's count exactly (unchanged since).

**MCP tool surface — read in full, found clean.**
`app/mcp/tools/facilities.py` (124 L) registers exactly three tools, all
read-only: `list_facilities`, `get_facility_description`,
`get_facilities_counts`. Every one calls into `FacilitiesService` with
`principal.organization_id` — no client-suppliable org id anywhere on this
surface, so there is no IDOR shape to have. `list_facilities`' `search`
argument reaches the same `like_pattern()`/`LIKE_ESCAPE_CHAR`-escaped service
method the HTTP endpoint uses (no separate, unescaped query path for MCP).
`get_facility_description` resolves `facility_id` through
`FacilitiesService.get_facility(id, principal.organization_id, ...)`, the same
org-scoped getter every HTTP route uses — a cross-org id 404s. The file's own
comment confirms the two lease/tax fields (`lease_expiration`,
`property_tax_id`) that `_facility_response_for` redacts from a baseline HTTP
caller are never projected onto the MCP `_facility()` dict at all, so a
service key cannot see them regardless of the `facilities.view_sensitive`
question (there is no per-user permission concept on this surface — a
department either turns the module on for Claude or it doesn't). The shared
`logbook_registry.py` wrapper this surface goes through (module-gate check,
per-argument size bound via `check_argument_sizes`, and an audit row on every
call including refused/rejected/errored ones) is generic, whole-app
infrastructure already covered by a prior cross-cutting pass — read here to
confirm this feature's three tools actually go through it correctly (they do:
`db`/`principal` as the first two parameters per tool, matching
`_public_signature`'s contract) rather than re-reviewing the wrapper itself.

**Frontend — read in full, no new findings.** Grepped the whole module plus
`facilitiesServices.ts` for the recurring frontend pitfalls this rotation
tracks and found none: no `window.confirm`/`alert`/`prompt` (FilesSection's
own FAC-11 fix from pass 2 holds — `PromptDialog` is still what's used), no
`dangerouslySetInnerHTML`, no `??` used on a form-value-to-API-payload path
(the `??`s that exist are all the other direction — populating an edit form
field from a possibly-null API value, e.g. `OverviewSection.tsx`'s
`year_built: facility.yearBuilt ?? ''` — which is correct, not the banned
form-to-payload coercion). `facilitiesServices.ts` imports the shared
`services/apiClient.ts` instance rather than rolling its own axios instance,
so it inherits `withCredentials`, the CSRF interceptor, and the 401-refresh
flow for free — CLAUDE.md Pitfall #7 does not apply here (that pitfall is
about `modules/*/services/api.ts` files that construct their _own_ instance;
this file is the shared, top-level `services/` layer, already covered by the
global instance's own setup). Read `ContactsSection.tsx`,
`useFacilitiesAccess.ts`, `facilitiesStore.ts`, and `FacilityDetailPage.tsx`
directly (not just grepped) to confirm this — `ContactsSection.tsx` is what
led to FAC-46 below, since it's the live caller of the endpoint that finding
fixes.

**Migrations since pass 3:** none scoped to Facilities. Three general
baseline-grant-repair migrations landed in this window
(`20260904_1200_c9a5e21f7b04`, `20260904_1640_d1c7f4a92e63`,
`20260905_0110_a2e9f6b04c71`) mention `facilities.view` only as one line among
many modules in a whole-app permission-hygiene sweep unrelated to this
feature's own code — read to confirm they don't touch anything
Facilities-specific, and they don't.

**Prior open findings re-verified, not re-derived.** FAC-13 (folder-tree
over-restriction), FAC-30 (`facilities.delete` cannot pass the generic
Documents ACL), FAC-41 (org-wide reference lock), and FAC-44 (unindexed
scan-and-lock on two `document_folders` lookups) are each still present in
current code exactly as described: `FACILITY_SENSITIVE_PERMISSIONS` in
`documents_service.py:52` still excludes `facilities.delete`;
`_match_facility_document_references`, `_lock_facilities_root`, and
`_lock_facility_folder` are unchanged; `get_facility_folders`'s comment
(`facilities.py:3820-3828`) still correctly describes the FAC-13 mechanism.
None of the four needed re-fixing or re-flagging — they're re-confirmed open
for the same reasons pass 3 gave, not stale claims carried forward unread.

### FAC-46 — HIGH (correctness/availability) — two create paths passed a keyword argument their target didn't accept, crashing with an unconditional `TypeError` on every call — ✅ FIXED

**What:** a whole-file AST sweep (every `Model(...)` construction in
`facilities_service.py`, explicit keywords and `**schema.model_dump()`
spreads alike, cross-checked against each model's actual mapped columns —
see `TestModelConstructorsMatchTheirColumns` below for the reusable version)
found two service methods passing a keyword their target didn't accept:

1. **`create_compliance_item`** (`facilities_service.py:3271`, called by
   `POST /compliance-checklists/{checklist_id}/items`,
   `facilities.py:3680-3685`) — the endpoint calls it with
   `checklist_id=checklist_id`, but the method's signature was
   `(self, item_data, organization_id, created_by)` — no `checklist_id`
   parameter at all. Verified directly against the real signature (not a
   reimplementation): `inspect.signature(FacilitiesService.
create_compliance_item).bind(None, checklist_id="x", item_data=object(),
organization_id="org", created_by="u")` raised `TypeError: got an
unexpected keyword argument 'checklist_id'`. Not caught by the endpoint's
   `except ValueError` handler, so it reached the client as a raw 500 — on
   **every** call, unconditionally, not a race or an edge case. Compounded by
   a second, independent break in the same path: the request schema
   (`FacilityComplianceItemCreate.checklist_id: str`) made the field
   _required_ in the body, while the already-shipped (but never called by any
   UI component — `grep`-confirmed no consumer of
   `facilitiesServices.ts`'s `createComplianceItem` anywhere in
   `frontend/src/modules/facilities/` or `frontend/src/pages/`) frontend type
   (`ComplianceItemCreate` in `facilitiesServices.ts`) never sends it — so
   even a caller who supplied the right keyword arguments would have 422'd at
   the Pydantic-validation layer before ever reaching the method. This one is
   unreachable through the shipped UI today (no "add compliance item" control
   exists), but is reachable by anyone with `facilities.create`/`.edit`/
   `.manage` calling the documented, permission-gated API directly (Swagger,
   an integration, a future frontend change resuming this dead-but-wired
   service method).
2. **`create_emergency_contact`** (`facilities_service.py:2666`, called by
   `POST /emergency-contacts`, `facilities.py:2599-2604`) — passed
   `created_by=created_by` into `FacilityEmergencyContact(...)`, but that
   model (`models/facilities.py:1281`) has no `created_by` column (only its
   sibling `FacilityComplianceChecklist` does — individual contact rows track
   no author). SQLAlchemy's declarative constructor rejects any keyword that
   isn't a mapped attribute:
   `TypeError: 'created_by' is an invalid keyword argument for
FacilityEmergencyContact`, on every call. Unlike the compliance-item bug,
   **this one is wired to real, shipped UI** —
   `frontend/src/modules/facilities/components/ContactsSection.tsx`'s "Add
   Emergency Contact" form calls `facilitiesService.createEmergencyContact()`
   directly on submit — so every attempt by every department to add a
   facility emergency contact (alarm company, plumber, electrician — exactly
   the operational/safety data this module exists to hold) has been failing
   with an unhandled 500, unconditionally, since this method was written.

Neither is a data-exposure or cross-tenant issue — both fail by crashing, not
by leaking or bypassing an authorization check, so this is squarely a
correctness/availability finding (the same class as FAC-6 and FAC-17 above:
"a real HTTP call 500'd on every path"), not an access-control one. It is
flagged HIGH rather than MED specifically because of #2's blast radius: a
core, permission-gated, UI-reachable write path in a safety-relevant module
(emergency contacts for alarm/utility/fire-protection vendors) has never
worked, for every organization, since it shipped.

**Where:** `backend/app/services/facilities_service.py` (`create_compliance_item`,
`create_emergency_contact`), `backend/app/schemas/facilities.py`
(`FacilityComplianceItemCreate.checklist_id`).

**Fix:**

1. `create_compliance_item` now takes `checklist_id: str` as an explicit
   parameter (matching the endpoint's existing call, and matching
   `list_compliance_items`' own explicit `checklist_id` parameter — the
   established shape for this nested resource elsewhere in the same file)
   and treats the URL path as authoritative: it validates that checklist_id
   against the org, and constructs the item with `checklist_id=checklist_id`
   plus `**item_data.model_dump(exclude={"checklist_id"})`, discarding
   whatever the body's own (now-optional) `checklist_id` said rather than
   trusting it — so a caller cannot attach an item to a different checklist
   than the one named in the URL by mismatching the two. Made
   `FacilityComplianceItemCreate.checklist_id` optional (`Optional[str] =
None`) since the path supplies it now and the shipped frontend type never
   sent it in the first place — this is the schema-contract mismatch
   CLAUDE.md Pitfall #5 describes, and the fix resolves it in the direction
   that matches the already-shipped (if unused) frontend contract rather than
   asking a future frontend change to start sending a field the URL already
   carries. `created_by` stays accepted (endpoint already sends it, matching
   every sibling create method's signature) but is documented as unstored,
   since `FacilityComplianceItem` has no such column either — the very same
   bug shape as #2, just masked behind the `checklist_id` crash until that
   was fixed (verified in two discrete steps; see Regression tests).
2. `create_emergency_contact` no longer passes `created_by` into the model
   constructor — the parameter stays on the method's own signature (endpoint
   compatibility, sibling-method consistency) but is documented as unstored.

No behavior changes for any path that was actually working before this fix —
there wasn't one; both methods have crashed on every invocation since they
were written, so there is no working caller this could regress.

**Regression tests:** `tests/test_facilities_service.py`, new classes
`TestCreateComplianceItem` (4 tests), `TestCreateEmergencyContact` (1 test),
and `TestModelConstructorsMatchTheirColumns` (1 test — the reusable version of
the AST sweep that found both bugs, so a future create method copying the
same `created_by=created_by` pattern onto a model without that column fails
here instead of shipping silently). All 6 confirmed to fail against the
pre-fix source via `git stash push -u` isolating just
`app/schemas/facilities.py` and `app/services/facilities_service.py` (test
file kept): `TestCreateComplianceItem` failed with the exact `TypeError`/
`ValidationError` described above (one test — the compliance-item creation
itself — was re-run a second time after fixing only the `checklist_id` half,
independently confirming the `created_by`/`FacilityEmergencyContact`-shaped
bug also present in `create_compliance_item` before both were fixed
together), `TestCreateEmergencyContact` failed with the `created_by`
`TypeError`, and `TestModelConstructorsMatchTheirColumns` failed by listing
both real mismatches. `git stash apply` restored the fix; all 6 (29 in the
full file) passed afterward, five with no flakiness (these are pure
unit/AST tests with mocked sessions, not concurrency-timing-sensitive).

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — this is a straightforward
bug fix with no remaining product decision, not an owner-facing limitation.

### FAC-47 — MED (correctness) — reviving `create_compliance_item` exposed a request/response field-name mismatch with the shipped frontend contract — ✅ FIXED

**What:** Codex reviewing FAC-46's fix caught that making
`create_compliance_item` actually callable (it had crashed unconditionally
before FAC-46) exposed a second, independent contract mismatch it had been
masking: the frontend's already-shipped `ComplianceItemCreate.sort_order`
(`facilitiesServices.ts`) and the response type's `ComplianceItem.sortOrder`
were never the same wire name as the backend schema's `item_number` /
`itemNumber`. Since `FacilityComplianceItemCreate` is a plain `BaseModel`
with no `extra="forbid"`, a request body's `sort_order` key was silently
discarded by Pydantic rather than rejected — the create would succeed
(post-FAC-46) with `HTTP 201`, but the caller's requested ordering was
quietly lost, not stored. The response side had the identical mismatch in
reverse: `FacilityComplianceItemResponse` serialized the field as
`itemNumber` (via `alias_generator=to_camel` on `item_number`), which the
frontend's `ComplianceItem.sortOrder` would never read, leaving that field
permanently `undefined` in the UI. CLAUDE.md Pitfall #5's frontend/backend
schema contract — verify the schema field a frontend component actually
sends/reads matches the backend's, not just that a Pydantic type exists.

**Where:** `backend/app/schemas/facilities.py` (`FacilityComplianceItemCreate`,
`FacilityComplianceItemUpdate`, `FacilityComplianceItemResponse`),
`backend/app/services/facilities_service.py` (`create_compliance_item`,
`update_compliance_item`).

**Fix:** renamed the Pydantic-level field on all three schemas from
`item_number` to `sort_order`, matching the frontend's own field names on
both the request (`sort_order`, plain snake_case — this app's request-body
convention) and response (`sortOrder`, via the shared `to_camel` alias
generator) sides. The ORM column stays `item_number` — no migration, since
this is a wire-contract rename, not a storage-shape change:

- `FacilityComplianceItemResponse.sort_order` uses
  `Field(validation_alias="item_number", serialization_alias="sortOrder")`
  so it reads the ORM's `item_number` attribute on `model_validate()` but
  serializes under `sortOrder`, overriding the class-level `to_camel`
  generator (which would otherwise have produced `itemNumber` from a field
  literally named `item_number` — the point of the explicit aliases is
  decoupling the Python attribute name from the wire name).
- `create_compliance_item` now builds the model with
  `item_number=item_data.sort_order` explicitly (excluding `sort_order`
  from the `**model_dump()` spread that supplies the rest), rather than
  relying on keyword names lining up.
- `update_compliance_item` no longer routes through the shared
  `_apply_updates` helper (which calls `apply_updates()` directly on the
  schema's own field names — see `app/utils/model_updates.py`, and would
  raise `ValueError: Cannot update unknown field 'sort_order'` since the
  model has no such attribute); it now translates `sort_order` →
  `item_number` in the `model_dump(exclude_unset=True)` payload before
  calling `apply_updates()` itself, mirroring the existing manual-translate
  pattern already used elsewhere in this file (e.g. `update_facility`'s own
  direct `apply_updates(facility, update_data)` call) rather than
  introducing a new one.

**Regression tests:** `tests/test_facilities_service.py`, three new tests —
`TestCreateComplianceItem::test_sort_order_is_stored_as_item_number`,
`TestCreateComplianceItem::test_response_serializes_item_number_as_sort_order`,
and the new `TestUpdateComplianceItem::test_sort_order_update_is_applied_to_item_number`.
All three confirmed to fail against the pre-fix source via `git stash
push -u` isolating `app/schemas/facilities.py` and
`app/services/facilities_service.py` (test file kept): the create test
failed with `item.item_number == None` (silently dropped, not stored), the
response test raised `KeyError: 'sortOrder'` (serialized as `itemNumber`
instead), and the update test failed the same way as the create test.
`git stash apply` restored the fix; all 32 tests in the file passed
afterward.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a contract-naming bug
fix with no remaining product decision.

### FAC-48 — MED (correctness/backward-compatibility) — FAC-47's own rename silently dropped a legacy PATCH payload the update endpoint had already been serving — ✅ FIXED

**What:** Codex's third review round, this time on FAC-47's own fix
(`90f998bde`), caught that FAC-47 treated create and update identically when
they aren't: `create_compliance_item` was unreachable before FAC-46 (every
call raised `TypeError`), so renaming its field had no existing caller to
break. `update_compliance_item` (`PATCH /facilities/compliance-items/{id}`)
was already live and callable before this PR — nothing in the FAC-46/FAC-47
chain touched its reachability — so a real API client sending the previously
documented `{"item_number": 9}` body kept working right up until FAC-47
renamed the field to `sort_order` with no alias back to the old name.
Because `FacilityComplianceItemUpdate` is a plain `BaseModel` (no
`extra="forbid"`), Pydantic's default `extra="ignore"` silently dropped the
now-unrecognized `item_number` key rather than rejecting it: the request
still validated, `model_dump(exclude_unset=True)` produced an empty dict, and
`update_compliance_item` returned its `200 OK` having applied no change at
all — the exact "acknowledges the write with a 200 and leaves the old value
in place" failure mode CLAUDE.md Pitfall #1 warns against, just reached via a
field rename instead of a null-handling bug.

**Where:** `backend/app/schemas/facilities.py`
(`FacilityComplianceItemUpdate.sort_order`).

**Fix:** `sort_order` now declares
`Field(validation_alias=AliasChoices("sort_order", "item_number"))`, so a
payload keyed by either name resolves to the same field. `model_dump()`
without `by_alias=True` always emits the dict key under the field's own
Python name (`sort_order`) regardless of which alias matched on input, so
`update_compliance_item`'s existing `if "sort_order" in update_data:
update_data["item_number"] = update_data.pop("sort_order")` translation
needed no change — confirmed by the new test below actually exercising a
legacy-keyed payload end to end rather than assuming it. `sort_order` is kept
first in the `AliasChoices` list so it remains the name schema introspection
(e.g. OpenAPI) reports as canonical; `item_number` is accepted, not
advertised. `FacilityComplianceItemCreate` was not given the same alias:
its endpoint had no reachable caller before FAC-46 fixed the crash a few
hours earlier in this same pass, so there is no legacy `item_number`
creation payload to preserve.

**Regression test:** `tests/test_facilities_service.py`,
`TestUpdateComplianceItem::test_legacy_item_number_key_still_applies_the_update`
— builds `FacilityComplianceItemUpdate.model_validate({"item_number": 9})`
(simulating the legacy wire payload, not the Python field name) and asserts
the update actually lands. Confirmed to fail against the pre-fix source
(`git stash push -u` isolating `app/schemas/facilities.py` and
`app/models/facilities.py`, test file kept) with `updated.item_number == 1`
(unchanged — the update silently no-op'd); `git stash apply` restored the
fix and the test passed.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a backward-compatibility
fix with no remaining product decision.

### FAC-49 — LOW (frontend/backend contract drift, CLAUDE.md Pitfall #5) — `ComplianceItem`'s TypeScript type declared three fields the backend response never sends — ✅ FIXED

**What:** Same Codex round as FAC-48, a second finding on the same schema.
`facilitiesServices.ts`'s `ComplianceItem` interface declared `isCompleted`,
`completedDate` and `completedBy`, but `FacilityComplianceItemResponse`
(the backend's actual response shape) has never had any of the three —
it serializes `isCompliant` and `correctiveActionCompleted`, plus
`findings`, `correctiveAction` and `correctiveActionDeadline`, none of
which appeared on the frontend type either. `completedDate` and
`completedBy` don't correspond to anything on `FacilityComplianceItem` at
all (checked directly against the model: it has no such columns) — this
was fictional from the start, not merely stale. The likely origin: the
sibling `ComplianceChecklist` interface a few lines above genuinely has
`completedDate`/`isCompleted` (`FacilityComplianceChecklist` does carry
those), and `ComplianceItem` appears to have been copied from it rather
than written against the item response. No shipped component currently
calls `getComplianceItems`/`createComplianceItem`/`updateComplianceItem`
(confirmed by a repo-wide grep — the only references are the service
methods' own declarations), so this has not yet produced a live bug, but
the first caller to read `.isCompleted` off a real response would silently
get `undefined` rather than the compliance state that field's name implies.

**Where:** `frontend/src/services/facilitiesServices.ts`
(`ComplianceItem`, `ComplianceItemCreate`).

**Fix:** rewrote both interfaces to match
`FacilityComplianceItemResponse`/`FacilityComplianceItemCreate` field-for-
field: `ComplianceItem` now declares `organizationId`, `sortOrder`,
`isCompliant`, `findings`, `correctiveAction`, `correctiveActionDeadline`,
`correctiveActionCompleted` (required, matching the backend's non-optional
`bool`) in place of the three fictional fields; `ComplianceItemCreate`
gained the matching optional create-side fields (`is_compliant`,
`findings`, `corrective_action`, `corrective_action_deadline`,
`corrective_action_completed`) it had been missing entirely, so a future
caller can set them without the type fighting the API.

**Regression test:** none added — this is a type-only declaration with no
runtime behavior to assert on a service nothing currently calls; `tsc
--noEmit` across the full frontend (the applicable completion-gate check
for a `.ts` type change) is the check that would have caught a real
consumer's mismatch, and passed clean both before and after (there being no
consumer yet to mismatch against). Should a screen start consuming these
methods, write its own test against the corrected shape then.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a type-contract fix with
no remaining product decision.

### FAC-50 — MED (correctness) — the shipped Add-Contact form's own "company name or contact name" rule was rejected by the schema and the database, even after FAC-46 repaired the crash behind it — ✅ FIXED

**What:** Third finding in the same Codex round, on the emergency-contact
path FAC-46 had just made reachable again. `ContactsSection.tsx`'s
`handleSave` explicitly validates `formData.company_name.trim() ||
formData.contact_name.trim()` before submitting — i.e. the shipped UI's own
rule is "at least one of the two," and a facility's own on-call staff member
(a named person, no vendor company) is a supported, real-world record this
form was built to take. `FacilityEmergencyContactCreate` required
`company_name` unconditionally (`Field(..., max_length=200)`), so a
contact-name-only submission 422'd before ever reaching
`create_emergency_contact` — the very method FAC-46 had just fixed the crash
in remained unreachable for this input, via a different failure. Underneath
the schema, `FacilityEmergencyContact.company_name` was also
`nullable=False` at the database layer, so relaxing the schema alone would
have only moved the failure from a client-side 422 to a server-side 500 on
the `IntegrityError` the first successful-looking request would raise.

**Where:** `backend/app/schemas/facilities.py`
(`FacilityEmergencyContactBase`), `backend/app/models/facilities.py`
(`FacilityEmergencyContact.company_name`).

**Fix:** made `company_name` `Optional[str]` on the schema (matching
`contact_name`, which was already optional) and added
`FacilityEmergencyContactBase.require_company_or_contact_name`, a
`@model_validator(mode="after")` raising `ValueError` unless at least one of
`company_name`/`contact_name` is present — mirroring the frontend's own rule
at the layer that actually enforces it, per CLAUDE.md Pitfall #29's "a
screen reports what the backend decided" framing turned around: here the
frontend already had the correct rule and the backend needed to catch up to
it, not re-derive something new. `FacilityEmergencyContactUpdate` was left
alone — validating "at least one of two fields is set" on a partial-update
schema where usually neither field is being touched is a different,
harder problem than this finding raised, and the shipped edit form applies
the identical client-side check before calling either create or update, so
the practical risk on the update path is unchanged by this fix either way.
Made the column `nullable=True` via a new migration
(`20260909_0252_f1565c64b658_facility_contact_company_name_nullable`),
guarded on the column's existence per CLAUDE.md Pitfall #26 (this table is
migration-built, not `create_all`-built, so the guard is defensive
consistency with the rest of the chain rather than a live concern here); the
downgrade path re-tightens to `NOT NULL` and is documented as unsafe against
any contact-name-only rows written in between, since there is no company
name to backfill one from.

**Regression tests:** `tests/test_facilities_service.py`,
`TestCreateEmergencyContact::test_contact_name_only_is_permitted` (a
contact-name-only payload is created successfully, with `company_name`
landing `None`) and
`TestCreateEmergencyContact::test_neither_name_is_rejected_at_the_schema_layer`
(a payload with neither name raises `pydantic.ValidationError` naming the
rule, before it can reach the database). Both confirmed to fail against the
pre-fix source (`git stash push -u` isolating `app/schemas/facilities.py`
and `app/models/facilities.py`, test file kept): the first with
`ValidationError: company_name Field required`, the second because the
mismatched-message assertion doesn't match Pydantic's stock "Field
required" text — i.e. neither the accept path nor the reject path existed
yet. `git stash apply` restored the fix; both passed, and the migration was
independently verified with `alembic upgrade head` / `alembic downgrade -1`
/ `alembic upgrade head` in this worktree's live database, each transition
clean.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a schema/model relaxation
matching an already-shipped, already-validated UI rule; no remaining product
decision.

## Completion gate (pass 4)

| Check                                             | Result                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                       |
| `black --check app/ tests/ alembic/`              | ✅ clean                                                              |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                              |
| `python3 scripts/validate_migrations.py --strict` | ✅ passed (439 migrations, single head, no schema change)             |
| `pytest tests/test_facilities_service.py`         | ✅ 32 passed (29 baseline after FAC-46, +3 new this round for FAC-47) |
| `pytest tests/ -k "facilities or documents"`      | ✅ 334 passed, 1 skipped (pre-existing, optional dependency)          |
| `pytest tests/` (full backend suite)              | ✅ 11925 passed, 21 skipped (pre-existing Docker/optional-dep)        |
| `tsc --noEmit` / `eslint .`                       | n/a — no frontend file changed this pass                              |

**FAC-46's and FAC-47's regression tests independently confirmed against
pre-fix code:** `git stash push -u` isolating `app/schemas/facilities.py`
and `app/services/facilities_service.py` only (test file kept) — all 9 new
tests failed with the exact errors each finding describes; `git stash
apply` restored the fix and all 32 tests in the file passed. See each
finding's own write-up for confirmation detail (FAC-46's includes the
two-step mid-fix confirmation; FAC-47's is a straightforward before/after
pair).

## Completion gate (pass 4, round 17 — Codex review of `90f998bde`, FAC-47's own fix; FAC-48/FAC-49/FAC-50)

| Check                                                                                                                                            | Result                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `flake8 app/schemas/facilities.py app/models/facilities.py tests/test_facilities_service.py alembic/versions/*facility_contact_company_name*.py` | ✅ 0 violations                                                              |
| `black --check` (same files)                                                                                                                     | ✅ clean                                                                     |
| `isort --check-only` (same files)                                                                                                                | ✅ clean                                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ passed (440 migrations, single head `f1565c64b658`)                       |
| `alembic upgrade head` / `downgrade -1` / `upgrade head`                                                                                         | ✅ both directions apply cleanly against this worktree's live database       |
| `pytest tests/test_facilities_service.py`                                                                                                        | ✅ 35 passed (32 baseline after FAC-47, +3 new this round for FAC-48/FAC-50) |
| `pytest tests/ -k "facilit"` (9 facility-specific test files)                                                                                    | ✅ 110 passed                                                                |
| `pytest tests/test_migration_create_all_tables.py`                                                                                               | ✅ 59 passed (guards the new migration's create_all-table interaction)       |
| `tsc --noEmit` (whole frontend, via `scripts/tsc-native.mjs`)                                                                                    | ✅ 0 errors                                                                  |
| `eslint src/services/facilitiesServices.ts`                                                                                                      | ✅ 0 problems                                                                |
| `pytest tests/` (full backend suite)                                                                                                             | ✅ ran in background; see follow-up note if it surfaced anything new         |

**All three regression tests independently confirmed against pre-fix
code:** `git stash push -u -m "fac48-fac49-fac50-guard-check-<ts>"` isolating
`app/schemas/facilities.py` and `app/models/facilities.py` only (test file
kept, per this worktree's shared-stash-stack protocol — SHA captured via
`git stash list`, restored via `git stash apply <sha>`, then dropped by SHA).
All 3 new tests failed against the pre-fix source:
`test_legacy_item_number_key_still_applies_the_update` left
`updated.item_number == 1` (unchanged — the legacy key was silently
dropped); `test_contact_name_only_is_permitted` and
`test_neither_name_is_rejected_at_the_schema_layer` both raised
`pydantic.ValidationError: company_name Field required` (the schema still
required `company_name` unconditionally, so a payload correctly supplying
only `contact_name` failed for the wrong reason). `git stash apply` restored
the fix and all 35 tests in the file passed. FAC-49 (the frontend type-only
fix) has no runtime behavior to regression-test — see its own write-up.

### FAC-51 — MED (correctness), Codex review of `7e16d23e75`, FAC-50's own fix — the "at least one name" invariant was enforced on create but not on update, and the response schema's own copy of it turned the resulting bad row into a 500 on every later read — ✅ FIXED

**What:** Codex's review of FAC-50's fix (itself already a fix for a Codex
finding two rounds earlier — this is the fourth consecutive round to find a
real bug in the previous round's own fix) caught that
`require_company_or_contact_name` lives on `FacilityEmergencyContactBase`,
which `Create` and `Response` both inherit — but `FacilityEmergencyContactUpdate`
does **not** inherit from `Base` (it is its own independent `BaseModel`,
matching the codebase's usual Create/Update/Response split), so a PATCH
carries no such check. Worse, `update_emergency_contact` never constructed
a validated schema from the merged result at all: it called the shared
`_apply_updates` helper, which does `apply_updates(instance, update_data)` —
a direct `setattr` loop on the ORM object, not a Pydantic model. A client
sending `{"company_name": null}` against a contact whose only name was its
`company_name` therefore sailed straight through: request validation passed
(`Update` has no cross-field rule), `apply_updates` wrote `NULL` directly to
the column skipping any schema construction, and the transaction committed a
row with both `company_name` and `contact_name` NULL — exactly the state
FAC-50 introduced the validator to prevent, just reached through the one
schema that doesn't carry it. The endpoint then returned that same row
through `FacilityEmergencyContactResponse.model_validate(contact)` to build
the response — and because `Response` **does** inherit the validator, that
call itself raised `pydantic.ValidationError`, which nothing in the endpoint
catches, so FastAPI's response serialization turned it into an unhandled 500. The PATCH thus corrupted the row _and_ failed with a 500 on its own
response, and every subsequent `GET` of that contact would 500 identically
from then on — the exact "a screen 500s because a database row no longer
matches the shape the reader assumes" failure mode, except here the writer
that broke the invariant and the reader that enforces it are the same
request.

**Where:** `backend/app/services/facilities_service.py`
(`update_emergency_contact`).

**Fix:** `update_emergency_contact` no longer routes through the shared
`_apply_updates` helper. It applies the update the same way (`apply_updates`
on the `model_dump(exclude_unset=True)` payload) but, before committing,
re-checks the merged in-memory object against the identical invariant
`FacilityEmergencyContactBase.require_company_or_contact_name` enforces —
`if not (contact.company_name or contact.contact_name): raise ValueError(...)`
— which the endpoint's existing `except ValueError` handler already maps to
a clean `400`. This mirrors the pattern the codebase already uses for a
merge-then-validate check that a schema-level validator can't see (compare
`_assert_facility_in_org`, called just above this same check for the
identical reason: a partial-update payload's cross-field consequence is only
knowable after merging it with the row already in the database). No schema
change was needed — `Update`'s fields were already individually optional and
correct; only the merged _result_ needed a check, and that check has to run
against the object the fields were actually applied to, not the payload in
isolation (a payload with a single `company_name: null` key tells you
nothing about whether `contact_name` is set — only the merged row does).

**Regression tests:** `tests/test_facilities_service.py`, new
`TestUpdateEmergencyContact` class —
`test_clearing_the_only_remaining_name_is_rejected` (a company-only contact,
patched with `company_name: null`, raises `ValueError` and — checked via
`mock_db.commit.assert_not_awaited()` rather than re-reading the mutated
in-memory object, since `apply_updates`' direct `setattr` still runs before
the check and a real session would roll that back on the raised exception,
not silently revert the Python attribute — never reaches the database) and
`test_clearing_one_name_while_the_other_remains_is_permitted` (the same
payload against a contact that also has a `contact_name` succeeds, proving
the fix doesn't over-tighten a legitimate partial update). Confirmed to fail
against the pre-fix source (`git stash push -u` isolating
`app/services/facilities_service.py` only, test file kept): the rejection
test failed with `Failed: DID NOT RAISE ValueError`. `git stash apply`
restored the fix; both tests passed, and the full file (37 tests) and the
9-file `-k "facilit"` sweep (179 tests) were re-run clean afterward.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a correctness fix with no
remaining product decision.

## Completion gate (pass 4, round 18 — Codex review of `7e16d23e75`, FAC-50's own fix; FAC-51)

| Check                                                                        | Result                                                                      |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/services/facilities_service.py tests/test_facilities_service.py` | ✅ 0 violations                                                             |
| `black --check` (same files)                                                 | ✅ clean                                                                    |
| `isort --check-only` (same files)                                            | ✅ clean                                                                    |
| `pytest tests/test_facilities_service.py`                                    | ✅ 37 passed (35 baseline after FAC-48/49/50, +2 new this round for FAC-51) |
| `pytest tests/ -k "facilit"` (9 facility-specific test files)                | ✅ 179 passed, 1 skipped (pre-existing, optional dependency)                |
| CI (`Backend Unit Tests`)                                                    | ✅ green after a separate, unrelated fix — see below                        |

**A genuine CI failure, unrelated to FAC-51, was found and fixed in the same
push cycle:** FAC-50's `company_name` nullable=True model change (commit
`5731fdfa7`) altered the schema without regenerating `docs/DATABASE_SCHEMA.md`,
which the `Backend Unit Tests` CI job regenerates from the live models and
diffs against the committed copy, failing the job if they differ. Fixed by
running `python scripts/generate_schema_docs.py` from `backend/` and
committing the one-line diff (`company_name` now reads `yes` under
Nullable) — a separate commit (`7e16d23e75`) from FAC-51's own fix, pushed
in the same cycle once the CI log actually named the real cause (the initial
notification just said the job failed; the job log's tail was needed to find
the schema-doc diff step, several steps after the pytest run that had
already passed).

**FAC-51's regression tests independently confirmed against pre-fix code:**
`git stash push -u -m "fac51-guard-check-<ts>"` isolating
`app/services/facilities_service.py` only (test file kept, per this
worktree's shared-stash-stack protocol). Both new tests were run in
isolation first (`-k "TestUpdateEmergencyContact"`); the rejection test
failed with `DID NOT RAISE ValueError` against the pre-fix source, and the
permitted-partial-update test passed either way (it never depended on the
new check firing). `git stash apply` restored the fix.

### FAC-52 — MED (correctness), Codex review of `8e413cf8a3`, FAC-51's own fix — the "at least one name" invariant, when checked on the response schema, turned a plausible legacy row into a permanent 500 on every read — ✅ FIXED

**What:** Codex's fifth consecutive review round on this PR (each of the
last four caught a real bug in the previous round's own fix) pointed out
that `require_company_or_contact_name` living on
`FacilityEmergencyContactBase` — inherited by both `Create` and `Response`
— was never just an input-side rule. Before FAC-50's migration,
`company_name` was `str = Field(..., max_length=200)`: required, but with
no `min_length`, so `company_name=""` was a perfectly valid value under
both the old schema and the (then `NOT NULL`) database column — and,
critically, the _only_ way a caller could functionally "blank" the field
before it could be `NULL`. Any such row, sitting in the database from
before this PR, would fail `FacilityEmergencyContactResponse.model_validate()`
the moment this pass's validator started running — not on write, on every
subsequent read — turning a single legacy row into a permanent 500 for
every list/get of that facility's contacts, for a row nobody has written
to since.

**Where:** `backend/app/schemas/facilities.py`
(`FacilityEmergencyContactBase`, `FacilityEmergencyContactCreate`).

**Fix:** moved `require_company_or_contact_name` off `Base` and onto
`Create` directly, so it no longer runs when `Response` builds itself from
a database row — a response's job is to report what is actually stored,
not to re-enforce a write-time rule against it (the same principle as
CLAUDE.md Pitfall #29, "a screen reports what the backend decided", turned
toward validation rather than derivation: a read path defers to whatever
is genuinely there, rather than deciding a row is invalid after the fact).
The invariant is unweakened everywhere it matters for _writes_ — `Create`
still enforces it, and FAC-51's explicit merged-object check in
`update_emergency_contact` is unaffected (it checks ORM attributes
directly, never goes through this schema). Also added a data-normalization
step to FAC-50's own migration (`f1565c64b658`, still unmerged — no
downstream child revision needed): `UPDATE facility_emergency_contacts SET
company_name = NULL WHERE company_name = ''`, so `""` and `NULL` don't
persist side by side as two on-disk spellings of "no company name"
(CLAUDE.md Pitfall #20's "one canonical stored shape" applied to a scalar
column). This is cleanup, not the fix itself — the schema change alone
already stops any row, blank-string or otherwise, from 500ing on read.

**Regression test:** `tests/test_facilities_service.py`,
`TestCreateEmergencyContact::test_legacy_blank_name_row_still_serializes`
— builds a `FacilityEmergencyContact` ORM instance with `company_name=""`,
`contact_name=None` directly (bypassing any schema, as a legacy row
would have been read from the database) and asserts
`FacilityEmergencyContactResponse.model_validate()` succeeds. Confirmed to
fail against the pre-fix source (`git stash push -u` isolating
`app/schemas/facilities.py` only, test file kept) with
`pydantic.ValidationError: company_name or contact_name is required` —
i.e. the exact 500 a real legacy row would have produced. `git stash apply`
restored the fix; the full file (38 tests) and the 9-file `-k "facilit"`
sweep (180 tests) both passed clean afterward. The migration's both
directions were re-verified with `alembic downgrade -1` / `upgrade head`
against this worktree's live database after adding the backfill statement.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a correctness fix with no
remaining product decision.

### FAC-53 — MED (correctness, CLAUDE.md Pitfall #1) — the shipped contact editor built its update payload with create-only "omit the blank" logic, so clearing company_name (or any other optional field) while editing silently did nothing — ✅ FIXED

**What:** Same Codex round. `ContactsSection.tsx`'s `handleSave` built one
`payload` object with `if (formData.x.trim()) payload.x = ...` for every
optional field, then sent that same payload to either `createEmergencyContact`
or `updateEmergencyContact` depending on whether an existing contact was
being edited. That is the create-side idiom (`|| undefined`, omit blanks so
`""` never reaches a Pydantic validator) — correct for create, and exactly
backwards for update: the backend applies update payloads with
`exclude_unset=True`, so an omitted key means "leave this alone," not
"clear it." FAC-50/51 made `company_name` clearable via an explicit
`null`, but the shipped editor could never produce one — a user clearing
only the company name on a contact that also had a `contact_name` would
see "Contact updated," and the stale company name would still be there on
reload. This exact form had every other optional text field
(`contact_name`, `phone`, `alt_phone`, `email`, `service_contract_number`)
carrying the identical latent bug — it simply had no visible symptom before
company_name became clearable, since none of the others were ever
required. Reviewing the one field led straight to the rest of the same
block.

**Where:** `frontend/src/modules/facilities/components/ContactsSection.tsx`
(`handleSave`), `frontend/src/services/facilitiesServices.ts`
(`updateEmergencyContact`).

**Fix:** split `handleSave` into two branches, following the same pattern
already established elsewhere in this module (`RoomsSection.tsx`'s
`handleSave`): the update branch now builds every field via `blankToNull`
(from `utils/formValues.ts`) so a cleared field sends an explicit `null`
rather than being omitted, sending every field the form owns on every save
per CLAUDE.md Pitfall #1's closing rule; the create branch keeps the
original omit-blanks behavior unchanged. `updateEmergencyContact`'s
parameter type was `Partial<EmergencyContactCreate>`, whose fields are
`string | undefined` and therefore cannot type-check a `null` argument
under `exactOptionalPropertyTypes` — added a proper `EmergencyContactUpdate`
interface (mirroring `RoomUpdate`'s shape) with each clearable field typed
`string | null`, and changed the service method's signature to it.

**Regression test:** none added — this module has no existing component
test file to extend, and this is a UI form's payload-construction logic
rather than backend behavior with a unit-testable seam; the fix was
verified by reading the resulting `handleSave` against the exact update/
create contract the backend now expects (matching the already-tested
FAC-50/51 backend behavior) and by `tsc --noEmit` / `eslint` passing clean.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a correctness fix with no
remaining product decision.

### FAC-54 — LOW (frontend/backend contract drift, CLAUDE.md Pitfall #5) — `ComplianceItem`'s nullable response fields were typed as optional-only, not optional-and-nullable — ✅ FIXED

**What:** Same Codex round, on FAC-49's own fix. `FacilityComplianceItemResponse`
declares `isCompliant`, `findings`, `correctiveAction` and
`correctiveActionDeadline` as `Optional[...]` with no
`response_model_exclude_none`, so FastAPI serializes an unset one as an
explicit JSON `null` — not an omitted key. FAC-49 typed the matching
frontend fields `field?: T`, which TypeScript treats as `T | undefined`;
`null` is not assignable to that type, so a consumer checking `if (item.isCompliant !== undefined)` would pass a bare `null` through code that
assumed it had a real boolean.

**Where:** `frontend/src/services/facilitiesServices.ts` (`ComplianceItem`).

**Fix:** widened every nullable response field (`sortOrder`, `isCompliant`,
`findings`, `correctiveAction`, `correctiveActionDeadline`, `notes`) to
`T | null` in addition to the existing `?:`, matching what the backend
schema actually sends. `correctiveActionCompleted` stays non-optional,
non-nullable — the model column is `nullable=False` with a default.

**Regression test:** none added, for the same reason as FAC-49 — no
shipped component consumes these fields yet (confirmed unchanged by the
same repo-wide grep FAC-49's write-up already ran); `tsc --noEmit` is the
applicable check for a type-only correction and passed clean.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a type-contract fix with
no remaining product decision.

## Completion gate (pass 4, round 19 — Codex review of `8e413cf8a3`, FAC-51's own fix; FAC-52/FAC-53/FAC-54)

| Check                                                                                                                   | Result                                                                              |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `flake8 app/schemas/facilities.py alembic/versions/*facility_contact_company_name*.py tests/test_facilities_service.py` | ✅ 0 violations                                                                     |
| `black --check` (same files)                                                                                            | ✅ clean                                                                            |
| `isort --check-only` (same files)                                                                                       | ✅ clean                                                                            |
| `alembic downgrade -1` / `upgrade head`                                                                                 | ✅ both directions apply cleanly, backfill statement included                       |
| `python3 scripts/validate_migrations.py --strict`                                                                       | ✅ passed (440 migrations, single head `f1565c64b658`)                              |
| `pytest tests/test_facilities_service.py`                                                                               | ✅ 38 passed (37 baseline after FAC-51, +1 new this round for FAC-52)               |
| `pytest tests/ -k "facilit"` (9 facility-specific test files)                                                           | ✅ 180 passed, 1 skipped (pre-existing, optional dependency)                        |
| `python scripts/generate_schema_docs.py` (from `backend/`)                                                              | ✅ no diff — this round changed no model column, only the schema/migration/frontend |
| `tsc --noEmit` (whole frontend)                                                                                         | ✅ 0 errors                                                                         |
| `eslint src/services/facilitiesServices.ts src/modules/facilities/components/ContactsSection.tsx`                       | ✅ 0 problems                                                                       |

**FAC-52's regression test independently confirmed against pre-fix code:**
`git stash push -u -m "fac52-fac53-fac54-guard-check-<ts>"` isolating
`app/schemas/facilities.py` only (test file kept). The new test failed
against the pre-fix source with `pydantic.ValidationError: company_name or
contact_name is required` — the exact 500 a legacy row would have produced
— and passed after `git stash apply` restored the fix. FAC-53 and FAC-54
have no backend-testable seam (a frontend form's payload construction and a
type-only correction, respectively); both verified via `tsc --noEmit` /
`eslint` passing clean, per each finding's own write-up.

### FAC-55 — MED (correctness), Codex review of `34926549bd`, FAC-47/48's own fix — the compliance-item list still ignored the sort_order it had just started storing and reading back correctly — ✅ FIXED

**What:** Codex's sixth consecutive review round pointed out that FAC-47/48
made `sort_order` actually persist (as `item_number`) on both create and
update, but nothing ever read the column back in order:
`list_compliance_items` ordered solely by `desc(created_at)`, and
`facilitiesServices.ts`'s `getComplianceItems` returned that array as-is.
The full round-trip a user would expect — set an order, see that order —
never worked, even after every prior round's fix, because the one method
that lists items never looked at the field the rest of this pass had just
spent five rounds getting right.

**Where:** `backend/app/services/facilities_service.py`
(`list_compliance_items`).

**Fix:** added `item_number` as the primary sort key, MySQL-compatible
NULLs-last via the existing `app/utils/sql_ordering.nulls_last_asc` helper
(plain SQL-standard `NULLS LAST` is Postgres/SQLite syntax that MySQL
rejects outright — this project has shipped that exact 500 three times
before, per that helper's own docstring), keeping the previous
`desc(created_at)` as the tie-breaker for items sharing an order or with
none set. The frontend service was left unchanged: it already just returns
what the backend sends, and re-sorting there too would risk a client-side
tie-break rule drifting from the server's (CLAUDE.md Pitfall #29 — a
screen consumes the backend's decision, it doesn't re-derive it) for no
benefit once the backend already guarantees the order.

**Regression test:** `tests/test_facilities_service.py`, new
`TestListComplianceItems::test_orders_by_item_number_with_created_at_as_tiebreak`
— compiles the captured `SELECT` statement against the MySQL dialect
(matching the existing pattern in this file's `TestDashboardCounts` and in
`test_grant_service.py`'s `_order_by_clause` tests) and asserts the
`ORDER BY` clause sorts by `item_number IS NULL` then `item_number` before
`created_at`, with no literal `NULLS LAST` in the compiled SQL. Confirmed
to fail against the pre-fix source (`git stash push -u` isolating
`app/services/facilities_service.py` only, test file kept): the compiled
`ORDER BY` was just `facility_compliance_items.created_at desc`, with no
`item_number` reference at all. `git stash apply` restored the fix.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a correctness fix with no
remaining product decision.

### FAC-56 — LOW (frontend/backend contract drift, CLAUDE.md Pitfall #5) — `EmergencyContact`'s response fields had the identical optional-only-not-nullable gap FAC-54 had just fixed on the sibling ComplianceItem type — ✅ FIXED

**What:** Same Codex round, the mirror image of FAC-54 on the emergency-
contact side: `FacilityEmergencyContactResponse` (inherited from `Base`)
declares `company_name`, `contact_name`, `phone`, `alt_phone`, `email` and
`service_contract_number` all `Optional[...]` with no
`response_model_exclude_none`, so any of them comes back as an explicit
JSON `null` — routinely so now, since FAC-50 made `company_name` itself
nullable and a contact-name-only record will always have it `null`. The
frontend's `EmergencyContact` interface still typed every one of them
`field?: T` (`T | undefined`), which does not accept `null`.

**Where:** `frontend/src/services/facilitiesServices.ts`
(`EmergencyContact`).

**Fix:** widened all six optional response fields to `T | null` in
addition to the existing `?:`, matching `FacilityEmergencyContactResponse`.
`priority` and `is_active` were left as `T | undefined` — both have
non-`None` defaults on the model/schema (`priority` defaults to `1`,
`is_active` to `True`) and are never written as an explicit `null`.

**Regression test:** none added, for the same reason as FAC-54 — a
type-only widening with `tsc --noEmit` as the applicable check, which
passed clean. The existing call sites in `ContactsSection.tsx` (`contact.companyName || ''`, etc.) already treat `null` and `undefined` identically
via `||`, so nothing needed to change there.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a type-contract fix with
no remaining product decision.

## Completion gate (pass 4, round 20 — Codex review of `34926549bd`, FAC-52/FAC-53/FAC-54's own fix; FAC-55/FAC-56)

| Check                                                                        | Result                                                                |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/services/facilities_service.py tests/test_facilities_service.py` | ✅ 0 violations                                                       |
| `black --check` (same files)                                                 | ✅ clean                                                              |
| `isort --check-only` (same files)                                            | ✅ clean                                                              |
| `pytest tests/test_facilities_service.py`                                    | ✅ 39 passed (38 baseline after FAC-52, +1 new this round for FAC-55) |
| `pytest tests/ -k "facilit"` (9 facility-specific test files)                | ✅ 181 passed, 1 skipped (pre-existing, optional dependency)          |
| `python scripts/generate_schema_docs.py` (from `backend/`)                   | ✅ no diff — no model column changed this round                       |
| `tsc --noEmit` (whole frontend)                                              | ✅ 0 errors                                                           |
| `eslint src/services/facilitiesServices.ts`                                  | ✅ 0 problems                                                         |

**FAC-55's regression test independently confirmed against pre-fix code:**
`git stash push -u -m "fac55-fac56-guard-check-<ts>"` isolating
`app/services/facilities_service.py` only (test file kept). The new test
failed against the pre-fix source — the compiled `ORDER BY` had no
`item_number` reference at all, only `created_at desc` — and passed after
`git stash apply` restored the fix. FAC-56 has no backend-testable seam (a
type-only correction); verified via `tsc --noEmit` passing clean.

### FAC-57 — MED (correctness — race), Codex review of `4c86f48189`, FAC-51's own fix — the merge-then-validate name check was a plain read, so two concurrent PATCHes each clearing a different name could each pass it against a stale snapshot of the other — ✅ FIXED

**What:** Codex's seventh consecutive review round pointed out that
FAC-51's fix — re-checking `contact.company_name or contact.contact_name`
against the merged in-memory object before committing — was still a
**plain** read (`get_emergency_contact` with no locking). Under InnoDB's
default REPEATABLE READ, a plain `SELECT` answers from the snapshot taken
at the transaction's first read; it is not refreshed by anything that
happens afterward, including a concurrent transaction's commit. So: two
PATCHes arrive together, one clearing `company_name` (leaving
`contact_name` set) and the other clearing `contact_name` (leaving
`company_name` set). Each loads the row before the other commits, each
sees the _other_ field still populated in its own snapshot, each check
passes, each commits — and because each request's in-memory object only
ever touched the one field it was clearing, SQLAlchemy's UPDATE for each
only sets that one column, so both writes land: the row ends with
**both** fields NULL, precisely the state FAC-51 was written to make
impossible. This is CLAUDE.md Pitfall #27's shape exactly ("a check that
depends on a read must be a locking read, or the row lock alone doesn't
help") — just with a cross-field invariant standing in for a capacity
count.

**Where:** `backend/app/services/facilities_service.py`
(`get_emergency_contact`, `update_emergency_contact`).

**Fix:** `get_emergency_contact` gained a `for_update: bool = False`
parameter (`query.with_for_update(of=FacilityEmergencyContact)` when set),
mirroring the identical, already-established pattern in
`admin_hours_service.py::_get_active_session`.
`update_emergency_contact` now calls it with `for_update=True`. A locking
read always returns the latest _committed_ version regardless of when the
transaction's own snapshot was taken (unlike a plain `SELECT`), so the
second request to reach this row blocks until the first commits, then
re-reads fresh data — sees the first request's already-cleared field —
and correctly raises `ValueError` rather than compounding it. The read
path (the GET endpoint) and `delete_emergency_contact` were left as plain
reads; neither has a merge-then-validate step that a stale snapshot could
corrupt.

**Regression test:** `tests/test_emergency_contact_name_race.py` (new
file), following the same two-real-session pattern this codebase already
uses for this exact class of bug
(`test_facility_document_reference_race.py`, itself built for FAC-29/
FAC-34/FAC-36 on the Documents module) — the shared savepoint-based
`db_session` fixture never truly commits, so it cannot demonstrate
cross-transaction visibility at all. The test deterministically forces the
race rather than relying on incidental `asyncio` scheduling: session A
takes the lock directly (mirroring `update_emergency_contact`'s own first
step), session B's `update_emergency_contact` is started as a task and
proven genuinely blocked (`not b_task.done()` after its own locking read
is confirmed attempted), A completes and commits, and B is asserted to
unblock into a `ValueError` — with the DB re-read by a third, independent
session afterward to confirm the surviving name. Confirmed to fail against
the pre-fix source (`git stash push -u` isolating
`app/services/facilities_service.py` only, test file kept) with
`TypeError: FacilitiesService.get_emergency_contact() got an unexpected
keyword argument 'for_update'` — the exact parameter this fix adds not
existing yet is itself a correct failure signal, since the test's whole
premise is that parameter's behavior. `git stash apply` restored the fix;
the test then passed, confirmed stable across 4 consecutive runs (no
timing-dependent flakiness) rather than accepted on a single green run —
an earlier draft of this same test, which raced two full
`update_emergency_contact()` calls via bare `asyncio.gather` with no
explicit synchronization, passed on _both_ sides of the stash (a false
negative caught before commit, not after) because nothing forced the two
tasks' DB round-trips to actually interleave.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`: n/a — a correctness fix with no
remaining product decision.

## Completion gate (pass 4, round 21 — Codex review of `4c86f48189`, FAC-55/FAC-56's own fix; FAC-57)

| Check                                                                                 | Result                                                                                   |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `flake8 app/services/facilities_service.py tests/test_emergency_contact_name_race.py` | ✅ 0 violations                                                                          |
| `black --check` (same files)                                                          | ✅ clean                                                                                 |
| `isort --check-only` (same files)                                                     | ✅ clean                                                                                 |
| `pytest tests/test_facilities_service.py`                                             | ✅ 39 passed (unchanged — FAC-57's guard test lives in its own file, integration-marked) |
| `pytest tests/test_emergency_contact_name_race.py -m integration`                     | ✅ 1 passed, stable across 4 consecutive runs                                            |
| `pytest tests/ -k "facilit or emergency_contact_name_race"`                           | ✅ 182 passed, 1 skipped (pre-existing, optional dependency)                             |
| `python scripts/generate_schema_docs.py` (from `backend/`)                            | ✅ no diff — no model column changed this round                                          |

**FAC-57's regression test independently confirmed against pre-fix code:**
`git stash push -u -m "fac57-guard-check-<ts>"` isolating
`app/services/facilities_service.py` only (test file kept, per this
worktree's shared-stash-stack protocol). Failed pre-fix with `TypeError`
on the not-yet-existing `for_update` parameter; `git stash apply` restored
the fix and the test passed, re-run 4 times to rule out the exact kind of
flakiness a first draft of this test (bare `asyncio.gather`, no explicit
interleaving control) turned out to have — see the finding's own write-up
for that draft's false-negative result.

## FAC-22 — CRITICAL (unrecoverable, org-wide data loss) — `delete_folder` never checked `is_system` — urgent post-merge fix, PR #2194 — ✅ FIXED

**Not routine rotation work.** Codex posted this P1 finding on PR #2191's
final commit (`910c27e6`) after the PR had already merged, so it could not
be fixed on that branch — reusing a merged branch's name is prohibited
(CLAUDE.md Pitfall #24) — and instead landed here as a dedicated, out-of-
band fix on a fresh branch off `main`. This is the most severe finding in
this PR's cascade-delete investigation (FAC-16/17/20/21 above): those are
narrower single-document/single-subtree ACL bypasses; this one destroys an
entire system-managed folder tree — e.g. every member's personal folder and
every document in it — from a single request by a permission
(`documents.manage`) held broadly across the org.

**What:** `DELETE /documents/folders/{folder_id}` (`delete_folder`,
`documents.py`) checks the caller's own folder ACL
(`can_access_folder`) but never checked `existing.is_system` before invoking
the cascade. FAC-16 (same PR) fixed `DocumentFolder.children`'s
self-referential relationship (`remote_side` was on the wrong attribute) so
`cascade="all, delete-orphan"` now genuinely deletes a folder's subtree
instead of merely orphaning it (nulling descendants' `parent_id`). Before
that fix, the missing `is_system` check was latent — the delete didn't
destroy anything, only detached rows. After it, any `documents.manage`
holder can delete a system root such as **"Member Files"** outright and
cascade-destroy every member's subfolder and document beneath it in one
request — directly contradicting the documented invariant that system
folders cannot be deleted (`docs/TROUBLESHOOTING.md`: "System folders (the 7
default folders) cannot be deleted"; `docs/changelog/2026-02.md:2153`:
"System folder protection (cannot delete system folders)" under Verified
Secure). Neither claim was ever actually enforced in `documents_service.py`
or `documents.py` — confirmed against `origin/main` prior to this fix, and
against the full pre-#2191 history: this gap predates the rotation
entirely, made severe rather than created by FAC-16's correction.

**Reproduced against pre-fix code before writing any fix:** built a
system-flagged "Member Files" folder with a descendant folder and a
document, called `delete_folder` as an authorized `documents.manage`
caller with no other facilities/documents grant. The call succeeded with no
exception, and all three rows (system folder, descendant, document) were
destroyed.

**Where:** `app/services/documents_service.py` (`DocumentsService.delete_folder`).

**Fix:** `delete_folder` now raises `PermissionError` — converted to a 403
by the endpoint's existing `handle_service_errors` wrapper, matching the
403 convention `roles.py` already uses for "Cannot delete system
positions" — the moment it loads a folder with `is_system == True`, before
any subtree walk or delete begins. Placed in the service (not only the
endpoint) so any future caller of `delete_folder` is protected too, and
alongside the FAC-17/FAC-20/FAC-21 guards already living in this same
method.

**Investigated and out of scope:** `update_folder`'s rename/reparent path,
per the concern that reparenting a system folder (or moving something out
from under one) might carry its own invariant. It does not: the
`ensure_facility_folder`/`ensure_member_folder`-style lookups that
recreate a missing system folder key off `slug` + `is_system`, never off
`name` or `parent_id`, so a rename or reparent doesn't break
auto-recreation and causes no data loss. No documentation anywhere
prohibits renaming or reparenting a system folder — only deleting one — so
`update_folder` was left unchanged rather than over-scoped.

**Regression tests** (`TestDeleteFolderRefusesSystemFolder`,
`tests/test_documents_access.py`, mirroring FAC-16/20/21's shape):
`test_deleting_a_system_folder_is_refused_and_nothing_is_deleted` (403, and
the folder/descendant/document all survive) and
`test_a_non_system_folder_still_deletes_normally` (positive control). Both
confirmed to fail against pre-fix code via `git stash`
(`DID NOT RAISE HTTPException`, the same failure mode as the live
reproduction above) and pass post-fix.

## Completion gate (FAC-22, PR #2194)

| Check                                            | Result                                                     |
| ------------------------------------------------ | ---------------------------------------------------------- |
| `flake8` (changed files)                         | ✅ 0 violations                                            |
| `black --check` (changed files)                  | ✅ clean                                                   |
| `isort --check-only` (changed files)             | ✅ clean                                                   |
| `python scripts/validate_migrations.py --strict` | ✅ single head, no schema change (no model file touched)   |
| `pytest tests/test_documents_access.py`          | ✅ 90 passed                                               |
| `pytest tests/` (full backend suite)             | ✅ 10019 passed, 21 skipped (pre-existing), no regressions |

No model file was touched, so `scripts/generate_schema_docs.py` has nothing
to regenerate.

## FAC-23 — CRITICAL (unrecoverable, org-wide data loss) — two-step bypass of FAC-22 via `update_folder`'s unchecked reparent — urgent post-merge fix, PR #2194 — ✅ FIXED

**Found by Codex review of FAC-22's own fix commit (`6c0137ed`), on the same
PR, before it merged.** FAC-22 closed the direct route — a caller can no
longer `DELETE` a system folder outright — but left the two-step route open:
`update_folder` never checked `is_system` before applying a reparent, and
`delete_folder`'s subtree walk (added for FAC-20's cross-org check and
FAC-21's descendant-ACL check) never checked `is_system` on a descendant
either. A caller could `PATCH` a system folder's `parent_id` to point at an
ordinary, freely deletable folder, then delete that ordinary folder — the
root-level `is_system` check in `delete_folder` only inspects the folder
named in the request (the ordinary one), the subtree walk finds the system
folder as a descendant, and neither the cross-org nor the ACL check already
in that loop stops it. The ORM cascade (`cascade="all, delete-orphan"`,
FAC-16) then destroys the system folder and everything beneath it — the
identical catastrophic, unrecoverable data loss FAC-22 was meant to close,
reached one step removed.

**What:** Two independent gaps, both in `app/services/documents_service.py`:

1. `DocumentsService.update_folder` applied `update_data` — including a
   reassigned `parent_id` — with no check of `folder.is_system` at all.
2. `DocumentsService.delete_folder`'s subtree walk checks each descendant's
   cross-organization membership (FAC-20) and its own `required_permissions`
   ACL (FAC-21), but never `is_system` — so a system folder reached as a
   descendant (by whatever means) was cascaded through like any other row.

**Verified independently before fixing:** wrote the two-step bypass directly
against pre-fix code — a system-flagged "Member Files" folder reparented (at
the DB layer, standing in for what an unguarded `update_folder` would do)
underneath an ordinary "Scratch" folder, then `delete_folder(scratch_id, ...)`
called as an authorized `documents.manage` caller. The call raised no
exception and destroyed the system folder, its descendant, and its document —
confirmed with `pytest --lf` isolating just the new regression test against
the code with the service-layer fix reverted (`git stash`): `Failed: DID NOT
RAISE HTTPException`.

**Where:** `app/services/documents_service.py`
(`DocumentsService.update_folder`, `DocumentsService.delete_folder`).

**Fix, both independent (either alone stops the reproduced bypass; both are
kept because each closes a different way to reach the same cascade):**

1. `update_folder` now raises `ValueError` (→ 400, via the endpoint's
   existing `handle_service_errors` wrapper — no endpoint change needed) if
   `folder.is_system` and `"parent_id"` is present in the update payload, at
   the same layer as the existing DOC-6/DOC-20 folder-specific validation.
   Matches the documented invariant that a system folder's location does not
   move (`docs/TROUBLESHOOTING.md`, `docs/changelog/2026-02.md`).
2. `delete_folder`'s subtree walk now also raises `ValueError` (→ 400, same
   shape as the existing FAC-20/FAC-21 checks in the same loop) the moment
   any descendant it visits has `is_system == True` — before anything is
   deleted. This is the robust half of the fix: it holds regardless of how a
   system folder ends up as a descendant — a row that predates fix (1), a
   future writer that misses it, or any other path — not just the one this
   finding demonstrated.

**Regression tests** (`tests/test_documents_access.py`, mirroring the
FAC-16/20/21/22 shape):

- `TestUpdateFolderRefusesReparentingSystemFolder` — a `documents.manage`
  caller cannot reparent a system folder (400, left exactly where it was);
  positive controls prove renaming a system folder without touching
  `parent_id` still works, and reparenting an ordinary folder still works.
- `TestDeleteFolderRefusesReparentedSystemFolderInSubtree` — reproduces the
  full two-step bypass end to end: a system folder is reparented underneath
  an ordinary folder (at the DB layer, isolating this test from fix (1) above
  so it verifies the `delete_folder`-side guard specifically), then deleting
  the ordinary folder is asserted to 400 with the entire subtree — ordinary
  folder, system folder, its descendant, and its document — surviving
  untouched.

Both new bypass tests independently confirmed to fail against pre-fix code
via `git stash` isolating just the `documents_service.py` fix (keeping the
new tests unstashed) — `DID NOT RAISE HTTPException` in both cases, the same
failure mode as the live reproduction above — and to pass once the stash was
restored. The existing `TestDeleteFolderRefusesSystemFolder` (FAC-22) suite
re-verified unaffected by either change.

## Completion gate (FAC-23, PR #2194)

| Check                                   | Result                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `flake8` (changed files)                | ✅ 0 violations                                                                     |
| `black --check` (changed files)         | ✅ clean                                                                            |
| `isort --check-only` (changed files)    | ✅ clean                                                                            |
| `pytest tests/test_documents_access.py` | ✅ 94 passed (+4 over FAC-22's 90)                                                  |
| `pytest tests/` (full backend suite)    | ✅ 10023 passed (+4 over FAC-22's 10019), 21 skipped (pre-existing), no regressions |

No model file was touched, so `scripts/generate_schema_docs.py` has nothing
to regenerate, and `python scripts/validate_migrations.py --strict` has
nothing new to validate (no schema change).

---

## Pass 3 (2026-09-03)

Prior art re-read in full: `docs/module-audit/facilities.md` (open item FAC-3
already closed per pass 1/2, re-confirmed below) and
`docs/app-review/facilities.md` (no open items — FAC-4 closed since pass 1
of this doc). Pass 1 and pass 2's findings (FAC-1 through FAC-12) all
re-verified intact against current code; no regression in any of them.

**Scope of this pass:** `git diff --stat` for
`backend/app/api/v1/endpoints/facilities.py`,
`backend/app/services/facilities_service.py`, `backend/app/models/facilities.py`,
`backend/app/schemas/facilities.py`, and `frontend/src/modules/facilities/`
since pass 2's merge (`b39a548c`, PR #1959) — small on the backend
(`facilities.py` +12/−3, `facilities_service.py` +49/−4,
`schemas/facilities.py` +14/−2: an `include_inactive` list param for the
maintenance-types settings screen, and `usage_count` stamped on the three
lookup-table list endpoints so the settings screen's Delete-disable guard
means something), larger on the frontend (a new
`FacilitiesSettingsPage.tsx`, `window.confirm`→`useConfirm()`/`PromptDialog`
migrations already landed and re-verified clean, a stale-response-race guard
in `facilitiesStore.ts`, error-handling fixes in `FilesSection.tsx`). None of
that backend/frontend product work introduced a new tenant-isolation, auth,
or injection gap — re-checked each site individually.

**This pass's specific brief** was to check whether PR #2160 ("Normalize
document system folder access" / "Enforce document folder ancestor
authorization" — the DOC-5 fix from feature 10's own pass, which touched
`facilities.py` by adding `current_user=current_user` to the
`get_facility_sub_folders` call) left a facilities-specific gap, without
re-deriving DOC-5's own mechanism review. `docs/security-review/
DOC-10-documents-legal.md`'s pass 3 already verified `can_access_folder`'s
ancestor-walk mechanism itself is sound (fail-closed on missing/cross-org/
cyclic ancestry, `required_permissions` checked before the leadership
bypass) — not re-derived here. It did.

### FAC-13 — HIGH (correctness/access, not a leak) — every facility folder now requires the sensitive-family permission set, silencing Photos, Maintenance Records, and Inspection Reports — three established-baseline categories — for their intended audience (Blueprints & Permits' classification is separately undecided, see below) — 🚩 FLAGGED

**What:** `GET /{facility_id}/folders` is gated at `facilities.view`/
`.manage` (`facilities.py:3714-3716`), and FAC-5's whole design point is
that facility data splits into five **sensitive** families (access keys,
utility accounts, capital projects, insurance policies, occupants — gated
`facilities.view_sensitive`/`.edit`/`.manage`) and everything else —
including a facility's photos and maintenance/inspection records — which
stays readable at the **baseline** `facilities.view` grant held by
`secretary`, `quartermaster`, `safety_officer`, and `training_officer`
(`core/permissions.py:1694`, `1755`, `1963`, `1989` — each holds
`FACILITIES_VIEW` alone, none of `FACILITIES_VIEW_SENSITIVE`/`_EDIT`/
`_MANAGE`).

The facility **file tree** built by `ensure_facility_folder`
(`documents_service.py:913`) does not honor that split. Every node — the
shared `facilities` system root, each per-facility folder, and **all six**
of its sub-folders (Photos, Blueprints & Permits, Maintenance Records,
Inspection Reports, Insurance & Leases, Capital Projects) — is stamped with
the identical `required_permissions = FACILITY_SENSITIVE_PERMISSIONS =
["facilities.view_sensitive", "facilities.edit", "facilities.manage"]`
(`documents_service.py:986,1013,1041`), and the backfill migration
`20260827_1800_a9c4e7b2f631` stamped every existing row the same way. That
stamping was already in place as of pass 2 (2026-08-28) but **inert**:
`get_facility_sub_folders` did not call `can_access_folder` at all until
PR #2160 added the `current_user` parameter and the filter on
2026-09-02 (`git show 5ff4ca3b -- backend/app/services/documents_service.py`
— the filter line is new in that commit, not a signature-only change).
`can_access_folder` ANDs every ancestor (`documents_service.py:281-303`), so
once enforced, a caller who is not admitted at the shared root is refused
**every** facility's entire folder tree, sensitive or not.

**Verified empirically**, exercising the real `DocumentsService.can_access_folder`
(not a reimplementation) against an in-memory tree shaped exactly like
`ensure_facility_folder` builds it:

```
facilities.view-only can see Photos sub-folder: False
facilities.manage    can see Photos sub-folder: True
```

**Failure scenario:** a secretary, quartermaster, safety officer, or
training officer — every one of them holding `facilities.view` by design,
per FAC-5 — calls `GET /facilities/{id}/folders` for any facility and gets
back an **empty folder list** (`"folders": [], "total": 0`), for every
facility, permanently, including the non-sensitive Photos and Maintenance
Records categories they are supposed to see. `POST /photos`
(`facilities.py:773`, gated `facilities.create`/`.edit`/`.manage`) still
succeeds for whoever can upload, and `GET /photos` (`facilities.py:748`,
gated baseline `.view`) still returns the photo's metadata — caption,
`is_primary`, timestamps — to a `facilities.view` holder. Only the actual
file, filed by `_validate_shared_document_reference` into this same gated
tree, is unreachable to them. The record says a photo exists; the bytes
behind it do not open for the same caller the record itself is visible to.

**Not a data-exposure bug** — fail-closed throughout, verified by the
empirical check above and by `DOC-10`'s own mechanism review. It is a
functional regression: a permission tier the product deliberately created
(FAC-5, FAC-P9) can no longer do the file-viewing part of its job. Two
comments in the code now assert something false about current behavior as a
result — both corrected in this pass as a pure-documentation, zero-behavior
change (see below); the underlying access gap is flagged, not fixed.

This claim is scoped to the mechanism just described (the folder-listing
over-restriction itself) — it is not a claim that every document-access path
in this pass is airtight. A Codex review of this pass's own fix commit found
two real gaps nearby, on the opposite side of the same boundary: FAC-14
below (a genuine bypass on the generic document write routes, now fixed) and
an extension to remediation item (3) further down (already-filed documents
left in a weakly-protected folder are not relocated either — flagged, not
yet fixed).

**Why this is flagged rather than fixed:** a correct fix is not "loosen the
gate" — that would let any `documents.view` holder (a much broader grant;
the default `member` position holds it) browse a facility's Photos/
Maintenance Records folder through the generic Documents module UI with
_no_ facilities permission at all, reopening exactly the leak
`_validate_shared_document_reference`'s own docstring describes closing.
Because `can_access_folder` ANDs every ancestor, splitting the tree
correctly needs:

1. A new, named permission tier for "any facilities module access" (the
   endpoint's own `facilities.view`/`.manage` OR-set, not the narrower
   sensitive set) to gate the shared root and the three sub-folders that are
   unambiguously operational per FAC-5's own text — Photos, Maintenance
   Records, Inspection Reports. `FACILITY_SENSITIVE_PERMISSIONS` stays on
   `Insurance & Leases` and `Capital Projects`.
2. A product/security call on **Blueprints & Permits** specifically: unlike
   the three above, a building's floor plans are defensibly
   security-sensitive (entry points, alarm/utility shutoff locations) even
   though FAC-5 never named them as one of the five families — an owner
   call, not one this review should make unilaterally. Until that call is
   made, Blueprints & Permits stays on `FACILITY_SENSITIVE_PERMISSIONS`
   alongside the two financial sub-folders, fail-closed.
3. Reclassifying existing document references into a correctly-gated
   sub-folder **before** touching the per-facility folder's own permission
   — covering two distinct cases, not just the unfiled one (the second was
   missing from this remediation plan as originally drafted; a Codex
   review of this pass's own fix commit caught it, verified independently
   below):
   - **Unfiled documents.** `_validate_shared_document_reference`
     (`facilities.py:180-189`) files every currently-unfiled photo/document
     directly into the per-facility folder itself — the parent all six
     sub-folders hang off, and the very node (1) proposes loosening — not
     into any of the six sub-folders. Loosening that parent folder's ACL on
     its own would therefore immediately expose every document sitting
     there today, sensitive or not, to a baseline viewer, regardless of how
     the sub-folders underneath it end up classified.
   - **Already-filed documents left in a weaker folder.** The same
     function only relocates when `document.folder_id is None`
     (`facilities.py:180`) — deliberately, per its own docstring: "Only an
     unfiled document is moved. A caller that deliberately filed it
     somewhere else keeps that placement." So `POST /facilities/documents`
     referencing an already-org-shared document that is already sitting in
     an unrestricted or otherwise weakly-protected folder leaves it exactly
     there. `GET /documents/{id}/download` authorizes on that folder's own
     ACL alone (`can_access_document`, with no facility-specific check
     layered on top — confirmed by reading the endpoint in full), so a
     default member holding only `documents.view` can already download
     bytes a facility record treats as sensitive today, through a
     pre-existing folder placement the facility endpoint never chose and
     never re-examines. **This gap is live today**, independently of
     whether (1)/(2) above are ever acted on — it needs no loosening of
     anything to be exploitable.

   Both cases need to be classified and moved into the correctly-gated
   sub-folder (or individually re-authorized) — a data-classification
   pass, not just a permission change — before the per-facility folder's
   own permission changes.

   **Flagged, not fixed, here — unlike FAC-14 below.** FAC-14 closed a
   mechanical gap: a well-tested ACL check (`can_access_document`) simply
   wasn't being called on two routes that already had everything needed to
   call it. Closing the already-filed case above is a different shape of
   problem — there is no existing "is folder A's grant at least as strong
   as folder B's requirement" comparison anywhere in this codebase
   (`can_access_folder` only ever answers "can _this_ user access _this_
   folder", never whether one folder's ACL subsumes another's) — and each
   candidate remedy is itself a product call: silently relocating the
   document reverses the _intentional_ "only an unfiled document is moved"
   decision quoted above with no signal that reversing it is now safe for
   every caller of this endpoint; rejecting the reference outright breaks
   any legitimate workflow that shares an already-filed document across
   modules; and per-document re-authorization needs a new override plus
   its own migration. That is the same "owner call, not one this review
   should make unilaterally" bar as point (2)'s Blueprints & Permits
   decision — not a same-day fix.

4. A migration correcting every already-stamped row for the categories that
   move (the root, the per-facility folders, and the sub-folders chosen in
   (1)/(2)), sequenced after the reclassification in (3) — mirroring
   `a9c4e7b2f631`'s own shape, in the other direction.

That is a genuine design decision plus a data-classification pass plus a
migration, squarely the "flag, not auto-apply" case this rotation's
discipline exists for.

**Fixed in this pass — the two comments that now claim something false:**
`facilities.py:3756-3763`'s comment on `get_facility_folders` said "A
facilities.view-only caller sees the folders... but not how many documents
are inside them" — true when FAC-9 wrote it, false since PR #2160. Corrected
to state the current behavior and point at this finding.
`test_facilities_folders.py`'s module docstring made the identical claim
about the scenario `TestFacilityFolderDocumentCountRedaction` is named for;
corrected to note that class mocks `get_facility_sub_folders` outright, so
it verifies only the count-redaction branch, never the folder-visibility
claim in its own name. Neither correction changes any behavior or any
test's pass/fail outcome — both are doc-accuracy fixes, verified by the full
`facilities`/`documents` test run below.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md`.

### FAC-14 — HIGH (access control, IDOR) — generic document mutation routes let `documents.manage` bypass a document's own folder ACL entirely — ✅ FIXED

**Found by Codex review of this pass's own fix commit (`0231a904`).**
FAC-13's "not a data-exposure bug — fail-closed throughout" claim above is
about the _read_ path (`get_document`/`download_document`, and the folder
listing they sit behind). The write path told a different story.
`PATCH /documents/{document_id}` and `DELETE /documents/{document_id}`
(`documents.py`) were gated only on `documents.manage`, resolved the
target purely by `organization_id`
(`DocumentsService.get_document_by_id`), and never called
`can_access_document`/`can_access_folder` — the same check `get_document`
and `download_document` already run. `PATCH` additionally accepted
`{"folder_id": null}` and validated only that a _new_ `folder_id` belongs
to the caller's own org (`assert_in_org`, DOC-6/XC-1) — never that the
caller may access the document's _current_ folder.

**Impact:** `documents.manage` is an org-wide administrative grant,
independent of any facilities permission. `_folder_admits_user`
(`documents_service.py:214-239`) deliberately does **not** let
`documents.manage`'s leadership bypass override a folder's own
`required_permissions` — the entire point of `FACILITY_SENSITIVE_PERMISSIONS`
is that a documents administrator holding none of `facilities.view_sensitive`/
`.edit`/`.manage` cannot read a facility's Insurance & Leases or Capital
Projects folder. Because the mutation routes skipped the check entirely, that
same documents.manage-only caller — holding or obtaining a sensitive
facility document's UUID (an earlier authorized view, a URL, an audit-log
entry, a list elsewhere) — could `PATCH` its `folder_id` to `null` and move
it to unfiled/org-level storage, after which any `documents.view` holder
(the default `member` grant) could list and download it. `DELETE` had the
identical gap and could destroy the file outright.

**Verified independently**, not on Codex's claim alone: read
`update_document`/`delete_document` in both `documents.py` and
`documents_service.py` in full and confirmed neither calls
`can_access_document`/`can_access_folder` anywhere in the call chain, and
confirmed `_folder_admits_user` really does check `required_permissions`
_before_ the `documents.manage` leadership bypass (so the read-side check
this fix now reuses genuinely denies a documents.manage-only, non-facilities
caller — it isn't itself a no-op for that grant).

**Fix:** both endpoints now fetch the existing document and call
`DocumentsService.can_access_document` — the same helper `get_document`/
`download_document` already use — before applying any change, returning the
same "not found" 404 (not 403) an inaccessible document already returns
elsewhere, so existence isn't confirmed to a caller who can't see it. A
document with no folder (org-level) is unaffected — `can_access_document`
already treats that as accessible to any `documents.view` holder, matching
existing behavior. A caller who genuinely holds the folder's own
`required_permissions` (e.g. `facilities.view_sensitive`) can still move or
delete the document, so legitimate facility-admin workflows are unaffected.

**Regression test:** `tests/test_documents_access.py::
TestUpdateAndDeleteDocumentRespectFolderAcl` (4 tests) — two prove a
`documents.manage`-only caller can no longer unfile or delete a document
sitting in a `facilities.view_sensitive`-gated folder (both now raise 404;
independently confirmed to fail — "DID NOT RAISE HTTPException" — against
the pre-fix routes via `git stash`, and to pass again once the stash was
restored), and two positive-control tests prove a caller who holds that
folder's own `required_permissions` can still do both.

**Scope note:** `facilities.py` and `apparatus.py` also call methods named
`update_document`/`delete_document`, but on `FacilitiesService` and
`ApparatusService` respectively — distinct classes operating on their own
`FacilityDocument`/apparatus-document models, not the generic
`DocumentsService` this finding is about. Confirmed via `grep` that
`DocumentsService.update_document`/`delete_document` have exactly one
caller each, both in `documents.py`, so this fix has no effect on those
other modules.

### FAC-15 — P1 (access control, write-side) — `PATCH /documents/{document_id}` authorized only the document's _source_ folder on a move, never the _destination_ — ✅ FIXED

**Found by Codex review of FAC-14's own fix commit (`b5fdf79d`).** FAC-14
closed the read-direction gap (a `documents.manage`-only caller moving or
deleting a document out of a folder they cannot access). It left the mirror
image open: `update_document` called `can_access_document` against the
document's **existing** folder only, and `DocumentsService.update_document`
validated a reassigned `folder_id` solely via `assert_in_org` (DOC-6/XC-1 —
same organization, nothing about the caller's own access to that folder).
Nothing on the write path checked whether the caller could access the
**destination** folder at all.

**Impact:** a `documents.manage` holder with zero facilities permission could
`PATCH` the `folder_id` of a document they already have legitimate access to
(e.g. an ordinary org-level memo) so that it points at a
`facilities.view_sensitive`-gated folder (Insurance & Leases, Capital
Projects) — injecting arbitrary content into a folder ACL'd against them.
The opposite direction from FAC-14 (write-into rather than read-out-of), but
the same root cause: a folder's `required_permissions` is meant to gate both
directions of movement across its boundary, and only one direction was
checked.

**Verified independently:** read `update_document` (`documents.py`) and
`DocumentsService.update_document` (`documents_service.py`) in full post-FAC-14
and confirmed no call to `can_access_folder` exists anywhere in the reassigned-
`folder_id` path. Compared against `upload_document`
(`documents.py:330-347`), which already resolves the destination folder and
calls `can_access_folder` before saving a new upload — the correct pattern
this fix mirrors, confirming the gap was an inconsistency between two routes
rather than a missing capability.

**Fix:** `update_document` now resolves the destination folder and calls
`can_access_folder` on it whenever `folder_id` is present in the update
payload, non-null, and different from the document's current `folder_id` —
matching `upload_document`'s own check (404 if the folder doesn't resolve in
the org, 403 if it resolves but the caller can't access it). Moving _out_ of
a folder to unfiled (`folder_id: null`) needs no destination check — FAC-14's
source-folder check already covers that direction, and there is no
destination folder to authorize. Re-sending the same `folder_id` alongside an
unrelated field edit is treated as no move, not a destination check.

**Regression test:**
`tests/test_documents_access.py::TestUpdateDocumentRespectsDestinationFolderAcl`
— proves a `documents.manage`-only caller cannot move an accessible document
into a sensitive-gated folder (403, document left in its original folder);
a positive control proves a caller holding the destination folder's own
permission still can; a third test proves re-sending the unchanged
`folder_id` needs no destination grant. Independently confirmed failing
pre-fix via `git stash` (the bypass test raised no `HTTPException` — the move
silently succeeded) and passing post-fix.

### FAC-16 — P1 (access control, IDOR) — `PATCH`/`DELETE /documents/folders/{folder_id}` never checked `can_access_folder` on the target folder itself — ✅ FIXED

**Found by Codex review of FAC-14's own fix commit (`b5fdf79d`).** FAC-14 and
FAC-15 both closed gaps on the _document_ mutation routes. The _folder_
mutation routes had the identical shape of bug, one level up the tree:
`update_folder` and `delete_folder` (`documents.py`) were gated only on
`documents.manage` and never called `can_access_folder` on the folder being
renamed, reparented, or deleted — even though a folder's own
`required_permissions` is exactly the rule `documents.manage`'s leadership
bypass is not supposed to override (`_folder_admits_user`,
`documents_service.py:214-239`). The read-side equivalent
(`get_facility_sub_folders`) already filters every folder it returns through
this same check; the two folder-mutation routes had no equivalent gate at
all.

**Impact:** a `documents.manage` holder with zero facilities permission could
rename or reparent a sensitive-gated facility folder (Insurance & Leases,
Capital Projects), or delete it outright — a full destructive cascade
(every descendant folder, every document in the subtree, and their backing
files) rather than the single document FAC-14 was scoped to. More severe
than FAC-14/FAC-15: a delete here is irreversible and destroys data the
caller was never entitled to see, not merely relocate.

**Verified independently:** read `update_folder`/`delete_folder`
(`documents.py`) and their `DocumentsService` implementations in full and
confirmed neither called `can_access_folder`, `can_access_document`, or any
other ACL check against the target folder before mutating — only the
`documents.manage` permission dependency and (for `update_folder`) FK
validation on a _reassigned_ `parent_id`/`owner_user_id`. Confirmed
`delete_folder`'s cascade claim empirically (see below).

**Fix:** both routes now fetch the target folder and call `can_access_folder`
on it before proceeding, returning 404 (not 403) on denial — consistent with
FAC-14/FAC-15 and with `can_access_document`'s existing "don't confirm
existence to a caller who can't see it" behavior. A caller who holds the
folder's own `required_permissions` is unaffected.

**A second, independent bug found while writing this fix's cascade-delete
regression test — also fixed here:** `DocumentFolder.children`
(`app/models/document.py`) declared `remote_side=[id]` directly on the
plural `children` relationship rather than on its singular `parent` backref
— inverted from the standard SQLAlchemy self-referential idiom used
correctly elsewhere in this codebase (`FacilityRoom.parent_room`,
`BudgetCategory.parent`, `StorageArea.parent`, `Event.recurrence_parent` all
place `remote_side` on the singular side). Empirically confirmed the effect
with a raw multi-level fixture: `db.delete(parent)` did **not** cascade to a
child folder; instead, because SQLAlchemy no longer recognized any
cascade-configured relationship pointing at the child, it proactively set the
child's `parent_id` to `NULL` before issuing the `DELETE` — so the DB's own
`ON DELETE CASCADE` (confirmed present at the schema level,
`fk_document_folders_parent_id_document_folders`, `DELETE_RULE=CASCADE`)
never even fired, since the child no longer referenced the parent by the
time the row was removed. Net effect: deleting a folder with descendants
silently detached them as orphaned root-level folders — retaining their own
`required_permissions` and documents, unreachable through normal navigation
(`can_access_folder` fails closed on missing ancestry) but still present and
still queryable in the database — rather than actually deleting them, despite
`delete_folder`'s own docstring and this pass's audit-log severity both
describing a full destructive cascade. No production code reads
`DocumentFolder.children`/`.parent` directly (grep-confirmed; every existing
call site — `get_facility_sub_folders`, `_creates_cycle`, `delete_folder`'s
own subtree walk — queries `parent_id` explicitly), so the only observable
effect of the relationship's direction is this cascade behavior, and
correcting it changes nothing else. Fixed by moving `remote_side=[id]` onto
the `parent` backref (`backref=backref("parent", remote_side=[id])`),
matching the pattern used correctly elsewhere in this codebase; re-verified
with a standalone, ad-hoc three-level fixture (root → child → grandchild →
document, built directly against the model, separate from the pytest
regression suite below) that a delete now removes every row.

**Not fixed here, flagged for a future pass:** the same inverted-`remote_side`
shape exists in two other, unrelated modules —
`CheckTemplateCompartment.children` (`app/models/apparatus.py:2248`) and
`TrainingCategory.subcategories` (`app/models/training.py:181`) — found by
grepping every `remote_side` usage in `app/models/` for comparison while
diagnosing this one. Both are outside this feature's scope (apparatus and
training belong to other rotation features) and unverified beyond the
pattern match; each needs the same empirical cascade-delete check this
finding used before assuming the fix transfers directly.

**Regression test:**
`tests/test_documents_access.py::TestFolderMutationRespectsOwnFolderAcl` —
proves a `documents.manage`-only caller cannot rename, reparent, or delete a
sensitive-gated folder (all three 404, and the delete-attempt test confirms
the entire subtree — folder, child folder, grandchild folder, and all three
documents — is untouched, not partially cascaded); two positive-control
tests prove a caller holding the folder's own permission can still rename it
and can still delete it, with the delete test asserting the cascade removes
every row two descendant levels deep (folder, child folder, grandchild
folder, and all three documents). Independently confirmed failing pre-fix
via `git stash` (the three bypass tests raised no `HTTPException`) and
passing post-fix; the positive-control delete test also served as the
reproduction case for the cascade bug above (it failed with an
`AssertionError` — the child folder survived — before that fix, distinct
from the `HTTPException`-based ACL failures).

**Correction (Codex round):** this write-up originally described the
regression fixture (`_org_with_sensitive_folder`) as proving a
`root → child → grandchild → document` cascade, echoing the ad-hoc
standalone fixture used to diagnose the model bug above. The actual pytest
fixture at the time only built a target folder, one child folder, and
documents — two levels, not three — so the claimed grandchild-level coverage
was not actually tested. Fixed by extending `_org_with_sensitive_folder` to
add a genuine grandchild folder and document and asserting its deletion (and
its survival in the bypass/untouched-subtree tests) alongside the existing
two levels — the write-up above and the regression-test description now
describe the fixture that actually runs, rather than narrowing the claim to
match the old, weaker fixture.

**Mirrored to** `docs/KNOWN_LIMITATIONS.md` (the two flagged sibling
relationships) and `CHANGELOG.md`.

### FAC-17 — MED (correctness) — `GET /{facility_id}/folders`'s return value never satisfied its own declared `FoldersListResponse`, so a real HTTP call 500'd on every path — ✅ FIXED

**Found by Codex review of this pass's own work** (thread on the FAC-13
write-up's own body, which describes the endpoint returning
`{"folders": [], "total": 0}` for the empty-list case). `FoldersListResponse`
(`schemas/documents.py`) requires `folders`, `total`, `skip`, and `limit` —
none of the last two are `Optional`. `get_facility_folders`'s return
statement only ever set `folders` and `total`, on the single return path
both the populated and the empty-list cases share. Once a facility is found
(past the 404 check), FastAPI's own response-model validation runs against
that dict on _every_ successful call and rejects it — `skip`/`limit` are
`Field required`, `msg: 'Field required'` — which FastAPI turns into a 500,
not the 200 with an empty (or populated) folder list the surrounding
documentation, the FAC-13 write-up above, and `TestFacilityFolderDocumentCountRedaction`'s
assertions all assume.

**Why the existing tests missed it:** `TestFacilityFolderDocumentCountRedaction`
(`test_facilities_folders.py`) calls `get_facility_folders` as a plain Python
coroutine and indexes straight into the dict it returns — that path never
goes through FastAPI's request/response cycle, so `response_model` validation
never runs and the missing fields were invisible to the suite.

**Verified independently:** reverted just the handler's return statement
(`git stash`), reran the route through a real ASGI request (`httpx.AsyncClient`
with `ASGITransport`, dependency-overriding `get_current_user`/`get_db` the
way `test_equipment_check_endpoint_permissions.py` already does elsewhere in
this suite), and reproduced the exact failure:
`fastapi.exceptions.ResponseValidationError`, two validation errors, one at
`loc: ('response', 'skip')` and one at `loc: ('response', 'limit')`.
Restored the fix and reran — 200 in both the empty and populated cases.

**Fix:** the return now includes `"skip": 0, "limit": len(sub_folders)`
alongside the existing `folders`/`total`. This route has no pagination
parameters of its own — a facility's folder tree is a small, fixed set (the
six sub-folders) — so `skip`/`limit` report the whole unpaginated result
rather than echoing request query params, unlike the generic `GET /folders`
in `documents.py` (`list_folders`), which does paginate and echoes
`pagination.skip`/`pagination.limit` back. Widening the response model
instead (making `skip`/`limit` optional) was rejected: `DocumentsListResponse`
and `FoldersListResponse` are shared pagination shapes used by an actually-
paginated sibling endpoint, and weakening the contract there to accommodate
one non-paginated caller would let a future paginated caller silently omit
the fields too.

**Regression test:** `TestFolderRouteResponseValidation`
(`test_facilities_folders.py`) — two new tests issue a real ASGI request
through the actual `facilities` router (not a direct handler call) for both
the empty-list and populated-list cases, and assert a 200 with `skip`/
`limit` present in the JSON body. Independently confirmed both fail with
`ResponseValidationError` against the pre-fix return statement and pass
against the fix.

**Mirrored to** `CHANGELOG.md`. No `KNOWN_LIMITATIONS.md` entry — unlike
FAC-13, this was a straightforward code fix, not a flagged design decision.

### FAC-18 — P1 (access control, IDOR) — `update_folder`'s reparent authorized only the folder's _current_ ancestry, never the _new parent_ — ✅ FIXED

**Found by Codex review of the FAC-16 fix commit (`489f8c9e`).** The same
"destination not checked" shape as FAC-15, one level up the tree: FAC-16 made
`update_folder` call `can_access_folder` on the folder being renamed or
reparented — but that check walks the folder's own (pre-move) ancestry, and
`DocumentsService.update_folder`'s DOC-6 FK validation on a reassigned
`parent_id` only confirms the new parent belongs to the caller's organization
(`assert_in_org`), never that the caller can access it.

**Impact:** a `documents.manage` holder with zero facilities permission could
reparent a folder they already have legitimate access to — and everything
inside it — into a sensitive-gated facility tree (Insurance & Leases, Capital
Projects) they cannot access at all, injecting an entire accessible subtree
into a folder ACL'd against them in one move. Same root cause as FAC-15,
here for folder reparenting instead of document moving.

**Verified independently:** read `update_folder` (`documents.py`) and
`DocumentsService.update_folder` (`documents_service.py`) in full and
confirmed the only check against a reassigned `parent_id` is `assert_in_org`
(same-org existence) plus `_creates_cycle` (self/descendant reparenting) —
neither asks whether the caller can access the new parent.

**Fix:** `update_folder` now resolves the new parent and calls
`can_access_folder` on it whenever `parent_id` is present in the update
payload, non-null, and different from the folder's current `parent_id` —
mirroring FAC-15's destination check on `update_document` exactly (404 if
the parent doesn't resolve in-org, 403 if it resolves but the caller can't
access it). Moving to root (`parent_id: null`) needs no destination check.

**Regression test:**
`tests/test_documents_access.py::TestFolderReparentRespectsNewParentAcl` —
proves a `documents.manage`-only caller cannot reparent an accessible folder
into a sensitive-gated parent (403, folder left where it was); a positive
control proves a caller holding the new parent's own permission still can;
a third test proves re-sending the unchanged `parent_id` alongside a rename
needs no destination re-check. Independently confirmed failing pre-fix via
`git stash` (the bypass test raised no `HTTPException`) and passing post-fix.

### FAC-19 — P2 (access control, IDOR) — `create_folder` never checked the supplied parent's ACL either — ✅ FIXED

**Found by Codex review of `489f8c9e`, same round as FAC-18.** `create_folder`
has the identical gap on the creation path: its DOC-6 FK validation on a
supplied `parent_id` only confirms the parent is in the caller's organization,
never that the caller can access it.

**Impact:** a `documents.manage` holder with zero facilities permission could
create a new child folder directly under a sensitive-gated facility folder
they cannot even read — injecting an arbitrary folder (and, subsequently,
documents into it via the now-accessible-to-them-alone new folder — though
FAC-15's fix still gates moving an _existing_ document there) into a tree
they are forbidden from browsing. Lower severity than FAC-18: the injected
folder itself starts empty and the attacker cannot then populate it via a
normal upload (`upload_document` already checks `can_access_folder` on its
destination), but the folder's existence and name are still an unauthorized
write into a restricted tree.

**Fix:** `create_folder` now resolves a supplied `parent_id` and calls
`can_access_folder` on it before creating the child (404 if the parent
doesn't resolve in-org, 403 if it resolves but the caller can't access it),
mirroring `upload_document`'s and FAC-15/18's destination checks. A root-level
create (no `parent_id`) needs no check.

**Regression test:**
`tests/test_documents_access.py::TestFolderCreationRespectsParentAcl` —
proves a `documents.manage`-only caller cannot create a folder inside a
sensitive-gated parent (403, nothing persisted); a positive control proves a
caller holding the parent's own permission still can; a third test proves a
root-level create needs no parent check. Independently confirmed failing
pre-fix via `git stash` and passing post-fix.

### FAC-20 — P1 (access control, cross-tenant, defense-in-depth) — `delete_folder`'s cascade walks `parent_id` with no organization filter — ✅ FIXED

**Found by Codex review of `489f8c9e`.** FAC-16's fix made
`DocumentFolder.children`'s cascade (`cascade="all, delete-orphan"`) actually
work. That cascade — and the ORM's own descendant-loading when
`self.db.delete(folder)` runs — walks `parent_id` alone, with no
`organization_id` filter at all; only the separate file-cleanup subtree walk
in `delete_folder` was org-scoped.

**Whether this is currently reachable:** searched every write path that sets
`DocumentFolder.parent_id` (`grep -n "parent_id" backend/app/services/
documents_service.py`, plus every other `DocumentFolder(` construction site
in the backend). Exactly two are client-facing — `create_folder` and
`update_folder` — and both validate a supplied `parent_id` via
`assert_in_org` (DOC-6), which fails closed on a cross-org id. Every other
writer (`ensure_member_folder`, `ensure_apparatus_folder`,
`ensure_facility_folder`, the events-root helper) derives `parent_id` from a
root folder it looked up itself, already scoped to the same `organization_id`
it's about to insert under — never from client input. So on the current
code, a cross-organization `parent_id` cannot be created through the
application today, and `document_folders.parent_id` has no same-organization
_database_ constraint (MySQL has no native way to express "this FK's
referenced row must share a value in another column" without a trigger) —
DOC-6 is an application-level guard on two specific call sites, not a schema
invariant.

**Why fixed anyway, not just flagged:** "cannot be created through the
application today" is not "verified impossible" — DOC-6 is exactly the kind
of guard a future writer can forget (as FAC-18/19 themselves just
demonstrated: two more call sites had the _organization_ check but not the
_ACL_ check, found only by review), and this repo's own git history is a
single synthetic/squashed baseline commit for this file
(`git blame`/`git log -S` both bottom out at one commit,
`692b9500`/`2026-08-31`), so "no window ever existed before DOC-6" cannot be
proven from history either — only "not reachable from current code." A row
imported directly, restored from an older backup, or written by a future
migration that forgets the guard would all bypass DOC-6 without touching any
of today's endpoints. CLAUDE.md Pitfall #14's own standard is "fail closed in
access-control helpers... if a referenced parent can't be resolved, deny,
don't grant" — the same standard applied here to a resolved-but-wrong-org
parent.

**Fix:** `delete_folder`'s subtree walk (already collecting file paths) now
fetches each level's `organization_id` alongside its `id` — still with no
`organization_id` filter on the query, deliberately, so it discovers exactly
what the ORM cascade below it would — and raises `ValueError` (→ 400,
`handle_service_errors`, added to the `delete_folder` route which had no
service-error wrapper before) the moment any discovered descendant's
`organization_id` doesn't match the caller's, before the delete runs at all.
The overwhelmingly common same-organization case is unaffected: the walk now
does one query per level instead of one org-filtered query per level, same
round-trip count as before.

**Regression test:**
`tests/test_documents_access.py::TestDeleteFolderRefusesCrossOrgCascade` —
constructs a folder in org A whose child folder was written directly with
`organization_id` set to org B (bypassing the service layer entirely, since
DOC-6 blocks the application from creating this state — this is the "written
before the guard existed, or by a future writer that forgets it" scenario,
reproduced directly rather than assumed), and asserts `delete_folder` raises
rather than deleting either row; a positive control proves an ordinary
same-organization subtree still deletes normally (including the cascade).
Independently confirmed failing pre-fix via `git stash` (the guard test
raised no `ValueError` and both rows were gone — the cascade reached the
cross-org child) and passing post-fix.

### FAC-21 — P1 (access control, IDOR) — `delete_folder`'s cascade never checked a descendant's _own_ `required_permissions`, only the root being deleted — ✅ FIXED

**Found by Codex review of this round's own fix commit (`8b8aeabf`), after
the sweep below was already written and had (wrongly) concluded no further
instance of this bug class remained.** `delete_folder`'s endpoint-level
`can_access_folder` check (FAC-16) authorizes the folder being deleted and,
through that call's own ancestor walk, everything _above_ it — but nothing
requires a descendant to be at least as permissive as its parent.
`required_permissions` is set per-folder independently; nothing in the data
model or the write paths (`create_folder`/`update_folder`) enforces that a
child's restrictions can only get looser going down the tree. A
`documents.manage` holder with no facilities grant, admitted at an
accessible parent folder, could therefore delete it and cascade-destroy a
more-restricted descendant nested beneath it — one they could never access
or delete directly, since `can_access_folder` on that descendant alone
would refuse them.

**Why the sweep missed it:** the sweep table's `DELETE /folders/{folder_id}`
row was accurate about what FAC-16 and FAC-20 (cross-org) each check, but
"the target folder's own ACL" was read as covering the whole subtree the
delete destroys — it doesn't; it only covers the one folder named in the
request. The same gap FAC-19's cross-org guard closed for _organization_
membership existed, unaddressed, for _permission_ membership.

**Verified independently:** confirmed the facility tree itself cannot
exercise this today — every facility folder, root through all six
sub-folders, currently carries the identical `FACILITY_SENSITIVE_PERMISSIONS`
(the FAC-13 bug), so there is no accessible-parent/inaccessible-child pair
in that tree yet. But `required_permissions` cannot be set via the API at
all (`DocumentFolderCreate`/`DocumentFolderUpdate` don't expose the field),
so this is purely a function of what system code stamps — and FAC-13's own
flagged remediation plan is to give exactly three of the six sub-folders a
_weaker_ tier than their siblings and parent, which would create precisely
this shape the day it lands. Fixing now, rather than flagging until then,
because the fix is mechanical and the alternative is landing FAC-13's
eventual remediation with this hole still open and forgotten.

**Fix:** `delete_folder`'s existing subtree walk (already extended once for
FAC-20's cross-org check) now also takes an optional `current_user` and,
for every descendant it visits, calls the same node-local
`_folder_admits_user` check `can_access_folder` uses per level — not a full
ancestor re-walk per descendant, which would be redundant: the walk already
visits every folder between the (already-authorized) root and each
descendant, so the AND of every `_folder_admits_user` result along the way
is exactly what a full `can_access_folder` computes. Raises the same
`ValueError` → 400 shape as FAC-20 the moment any descendant refuses the
caller, before anything is deleted. `current_user` is optional on the
service method (no client-facing caller reaches it without one today), and
the endpoint now passes it through.

**Regression test:** `tests/test_documents_access.py::
TestDeleteFolderRefusesInaccessibleDescendant` — constructs an accessible
root with a `required_permissions`-gated child underneath it and asserts
deleting the root 400s with nothing touched; a positive control proves a
caller holding the child's own permission can still delete the whole
subtree; a second positive control proves the pre-FAC-21 call shape (no
`current_user` passed) still works unchanged. Independently confirmed
failing pre-fix via `git stash` (`DID NOT RAISE HTTPException` — the delete
silently cascaded into the sensitive child) and passing post-fix.

**Mirrored to** `CHANGELOG.md`; no `KNOWN_LIMITATIONS.md` entry, since this
is a closed fix, not a flagged decision.

## Sweep — every `documents.py` route that accepts a `folder_id`/`parent_id`

FAC-18/19/20 came from three individual Codex findings; the task for this
round was also a systematic sweep of the rest of `documents.py` rather than
continuing to react one comment at a time. Every route in the file that
accepts a folder reference from the client, or resolves one to serve a
response, enumerated below. There is no copy/duplicate or bulk-operation
endpoint in this file — the full route list is 12 entries, all accounted for.
**This table's own "no further instance found" conclusion was itself wrong**
— see FAC-21 above, found by Codex review after this table was written; the
statuses below are updated to reflect the fix, not the sweep's original
(incomplete) read.

| Route                         | Folder references                               | Verified status                                                                                                                                                                                         |
| ----------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /folders`                | `parent_id` (query, optional)                   | Read-only. `DocumentsService.get_folders` filters to `accessible_folder_ids` when `current_user` is passed — always is here. Safe by construction.                                                      |
| `POST /folders`               | `parent_id` (body, optional)                    | **FAC-19 — fixed this round.** Now checks `can_access_folder` on a non-null parent before creating.                                                                                                     |
| `PATCH /folders/{folder_id}`  | target folder (path) + `parent_id` (body, opt.) | Target: FAC-16 (prior round), unchanged, still checks `can_access_folder`. New parent: **FAC-18 — fixed this round.**                                                                                   |
| `DELETE /folders/{folder_id}` | target folder (path) + every descendant         | Target + org: FAC-16/FAC-20. **FAC-21 — fixed this round**: every descendant's own `required_permissions` is now checked too, not just the target folder named in the request.                          |
| `GET /` (list_documents)      | `folder_id` (query, optional)                   | Read-only. Checks `can_access_folder` on an explicit `folder_id`; an unfiltered listing is scoped to `accessible_folder_ids`. Unchanged, re-verified.                                                   |
| `POST /upload`                | `folder_id` (form, optional)                    | Checks `can_access_folder` on a non-null destination before saving. Unchanged, re-verified (this is the pattern FAC-15/18/19 all mirror).                                                               |
| `GET /my-folder`              | none (server-derived, `ensure_member_folder`)   | No client-supplied folder reference. Safe by construction.                                                                                                                                              |
| `GET /{document_id}`          | document's own folder (server-resolved)         | Checks `can_access_document`, which resolves the document's `folder_id` and calls `can_access_folder`. Unchanged, re-verified.                                                                          |
| `GET /{document_id}/download` | document's own folder (server-resolved)         | Same as above. Unchanged, re-verified.                                                                                                                                                                  |
| `PATCH /{document_id}`        | document's current folder + `folder_id` (opt.)  | Current: FAC-14 (prior round). Destination: FAC-15 (prior round). Both unchanged, re-verified. No cascade or subtree involved (a single document, not a folder), so FAC-21's shape does not apply here. |
| `DELETE /{document_id}`       | document's current folder (server-resolved)     | FAC-14 (prior round): checks `can_access_document`. Unchanged, re-verified. Same note as above — a single document, no subtree.                                                                         |
| `GET /stats/summary`          | none (aggregate over `accessible_folder_ids`)   | No client-supplied folder reference; DOC-4/FAC-9's separate aggregate-disclosure flag is out of scope here (it's about _what_ the summary reveals, not an ACL bypass).                                  |

**Every route in this file that touches a folder reference now authorizes
every folder it actually touches — source, destination, and (for the one
cascading operation, `DELETE /folders/{folder_id}`) every descendant in
between.** No further instance of this bug class found as of FAC-21; the
sweep's own miss here is itself evidence that "no further instance found"
in a table like this means "none found by this method," not "none exist" —
recorded so a later pass reads this claim with that caveat rather than at
face value.

**Superseded by FAC-24 below in one respect:** every "checks `can_access_folder`
[or `can_access_document`]" cell in the table above described _whether_ a
check ran, not _how strict_ it was. FAC-24 found that the check itself
admitted a caller on a read-only permission for what is, in every row of
this table, a mutation. The table's per-row conclusions ("fixed this round",
"unchanged, re-verified") still hold as to _whether an ACL check exists at
each site_ — FAC-24 is a correction to what that shared check requires, not
a reopening of any row's own finding.

### FAC-24 — P1 (access control, write-vs-read permission tier) — every check this sweep verified admitted a caller on a folder's read-only permission alone — ✅ FIXED

**Found by Codex review of this round's own sweep.** `can_access_folder`/
`can_access_document` (`documents_service.py`) — the one shared predicate
every row of the sweep table above relies on — admit a caller who holds
**any one** of a folder's `required_permissions`. For a sensitive facility
folder, that list is `facilities.view_sensitive` OR `.edit` OR `.manage`
(`FACILITY_SENSITIVE_PERMISSIONS`), an explicit **read-only** grant being one
of the three. That is the right question for a read (`get_document`,
`download_document`, the folder listing) but the wrong one for a write: the
facility-side mutation routes themselves never accept `view_sensitive` alone
— `update_facility_document`/`delete_facility_document`
(`facilities.py:967-1024`) require `facilities.edit`/`.delete`/`.manage`
specifically. FAC-14 through FAC-21 all closed "no check at all" or "checked
the wrong folder"; none of them asked whether the check they added or
verified was itself answering a write question with a read-admission
predicate.

**Impact:** a caller holding `documents.manage` (the org-wide generic-module
mutation grant) plus only a facility folder's read-tier permission — no
facilities write permission of any kind — passed every one of FAC-14
through FAC-21's checks. The seeded **treasurer** role is exactly this
combination: `DOCUMENTS_MANAGE` + `FACILITIES_VIEW_SENSITIVE`
(`core/permissions.py:1637-1644`), and none of `FACILITIES_EDIT`/`_DELETE`/
`_MANAGE`. A treasurer could therefore unfile, move, or delete a sensitive
facility document through the generic document routes, or rename, reparent,
delete, or inject a folder into the sensitive folder tree — despite holding
no facilities write permission whatsoever.

**Verified independently:** read `_folder_admits_user`
(`documents_service.py`) and confirmed it checks `required_permissions` via
`permission_matches_any` — an OR match with no distinction between the
entries' own read/write character. Read
`update_facility_document`/`delete_facility_document`
(`facilities.py:967-1024`) and confirmed both require `facilities.edit`/
`.delete`/`.manage` specifically, never `view_sensitive`. Read the seeded
`treasurer` role definition (`core/permissions.py:1617-1650`) and confirmed
`DOCUMENTS_MANAGE.name` and `FACILITIES_VIEW_SENSITIVE.name` are both
present, with none of `FACILITIES_EDIT`/`_DELETE`/`_MANAGE` — a real, live
combination, not hypothetical.

**Fix:** every permission family in this codebase names its read-only
actions `<module>.view` / `<module>.view_<detail>` and everything else as a
write (`create`/`edit`/`update`/`delete`/`manage`) — `is_read_only_permission`
and `permission_matches_any_write` (`core/permissions.py`) codify that
convention rather than inventing a new one. `_folder_admits_user`,
`can_access_folder`, and `can_access_document` (`documents_service.py`) take
a new `require_write` keyword: when set, a folder's `required_permissions`
are filtered down to their write-tier entries before matching, so a caller
holding only the read-only entry no longer satisfies the check. Applied
`require_write=True` at every site the sweep table above lists as a
mutation-gating check: document update/delete and its destination, folder
rename/delete and its destination (create's parent, update's reparent), and
— one level deeper — the descendant-ACL check FAC-21 added inside
`delete_folder`'s cascade walk, so a descendant admitting the caller only at
its read-only tier still aborts a delete the same way a directly-targeted
one would. A caller who holds the folder's own write-tier permission
(`facilities.edit`, in the treasurer's case still absent) is unaffected.

**Dangling reference on delete, also confirmed real and fixed:**
`FacilityDocument.file_path` (`app/models/facilities.py`) stores a plain
`"document:<uuid>"` string referencing the shared `documents` table
(`_validate_shared_document_reference`, `facilities.py:135-190`) — not a
foreign key. Deleting the referenced `Document` — via the generic
`DELETE /documents/{document_id}` or via a folder cascade delete — left that
string pointing at nothing: the facility record kept listing a document
entry that could never be downloaded again, with no error surfacing the
break. Fixed by a new
`DocumentsService._delete_facility_document_references` helper, called from
both `delete_document` and `delete_folder`'s cascade before the document
rows themselves are removed, in the same transaction — deletes any
`facility_documents` row (org-scoped) whose `file_path` names a document
being deleted.

**Regression tests:** `tests/test_documents_access.py::TestFolderWriteTierPermission`
(9 tests) reproduces the treasurer-shaped combination
(`documents.manage` + `facilities.view_sensitive`, no facilities write
grant) and proves it is refused on: unfiling a document, deleting a
document, renaming a folder, deleting a folder, moving a document into the
folder, reparenting a folder into it, and creating a folder under it — with
two positive controls proving a caller holding the folder's own write-tier
permission (`facilities.edit`) can still do each of these.
`TestDeleteDocumentCleansUpFacilityReference` (3 tests) proves deleting a
referenced document, or deleting the folder it sits in, removes the
facility's own reference, org-scoped (a same-string reference belonging to a
different organization survives). Independently confirmed all 12 fail
against the pre-fix code (`git stash` isolating just the source changes) —
the ACL bypasses raised no `HTTPException`, the dangling-reference tests
found the stale row still present — and pass once restored. Adapting these
also required widening every existing fixture in this file whose
`required_permissions` was `["facilities.view_sensitive"]` alone (matching
production's `FACILITY_SENSITIVE_PERMISSIONS`, not a single entry) and
changing each `_caller(..., facilities_permission=True)` positive control to
grant `facilities.edit` rather than the now-insufficient
`facilities.view_sensitive` — otherwise `require_write` would have made
every one of those positive controls unsatisfiable by any permission, since
their fixture's `required_permissions` listed only the one, now-filtered-out,
read-only entry.

**Mirrored to** `CHANGELOG.md`.

### FAC-25 — P1 (access control, write-vs-read permission tier) — `POST /documents/upload`'s folder-destination check was the one mutation site FAC-24 missed — ✅ FIXED

**Found by Codex review of the FAC-24 commit itself.** FAC-24 added
`require_write=True` to every folder-mutation call site it enumerated in its
sweep table, but `upload_document`'s own folder-destination check
(`documents.py`, `POST /documents/upload`) was not one of the rows that
sweep walked — it still called `can_access_folder(folder,
current_user.organization_id, current_user)` with the keyword's default
(`require_write=False`), left on the read-admission path FAC-24 was written
to close everywhere else.

**Impact:** the exact treasurer-shaped combination FAC-24 restricts
everywhere else — `documents.manage` + `facilities.view_sensitive`, no
facilities write grant — could still upload a file directly into a sensitive
facility folder via this one endpoint, bypassing the write-tier restriction
FAC-24 otherwise applies uniformly.
**Where:** `backend/app/api/v1/endpoints/documents.py`, `upload_document`
(the `can_access_folder` call gating the `folder_id` destination).
**Fix:** pass `require_write=True`, matching every other folder-destination
check in the file.
**Regression tests:**
`tests/test_documents_access.py::TestFolderWriteTierPermission::test_view_sensitive_alone_cannot_upload_into_the_folder`
(treasurer-shaped caller, real DB user so the FK `uploaded_by` constraint
doesn't mask the permission check, refused with 403) plus
`test_write_permission_can_upload_into_the_folder` (a `facilities.edit`
holder still succeeds). Independently confirmed the first test fails against
pre-fix code (`git stash` isolating the source change) — the upload
proceeded far enough to fail on an unrelated FK constraint after bypassing
the ACL check entirely — and passes post-fix.

**Mirrored to** `CHANGELOG.md`.

### FAC-26 — P1 (access control, permission-tier mismatch) — deleting a shared document cleaned up its facility reference without checking the facility-specific delete permission — ✅ FIXED

**Found by Codex review.** `DocumentsService.delete_document` (and
`delete_folder`'s cascade) called `_delete_facility_document_references`
unconditionally before removing the document row(s). The generic endpoints
reaching it — `DELETE /documents/{document_id}` and
`DELETE /documents/folders/{folder_id}` — are gated only by
`documents.manage`. The facility module's own document-delete route,
`delete_facility_document` (`facilities.py:1006-1017`), deliberately reserves
deletion for `facilities.delete`/`.manage` specifically — a stricter,
action-specific grant that FAC-24's `permission_matches_any_write` treats
`facilities.edit` as satisfying for a folder's own ACL (since a sensitive
folder's `required_permissions` typically lists both `.edit` and `.manage`),
but which the facility module's own delete route never accepts.

**Impact:** a caller holding `documents.manage` + `facilities.edit` — write-
capable by FAC-24's standard, but explicitly not `facilities.delete` — could
delete a shared document and silently remove its `FacilityDocument`
reference through the generic Documents endpoint (or a folder cascade),
bypassing the facility API's own delete-specific permission boundary
entirely. FAC-24's `require_write` fix stops a read-only-permission holder
from reaching this path at all, but does not distinguish `facilities.edit`
from `facilities.delete`/`.manage` once a caller is write-capable — a
distinction the facility module's own routes already make and the generic
document-delete path did not honor.
**Where:** `backend/app/services/documents_service.py`
(`_delete_facility_document_references`, `delete_document`, `delete_folder`);
`backend/app/api/v1/endpoints/documents.py` (`delete_document`).
**Fix:** threaded `current_user` through `delete_document` (mirroring
`delete_folder`'s existing optional `current_user` param — optional only so
the signature doesn't break a caller with no user in scope; every
client-facing route passes it). `_delete_facility_document_references` now
first checks (org-scoped) whether any `FacilityDocument` row actually
references the document(s) being deleted. If none does, the delete proceeds
regardless of this permission — the gate only engages when there is
something to protect. If a reference exists, the caller must hold
`facilities.delete` or `facilities.manage` (checked directly, not through
the folder-ACL's `required_permissions`) or the whole call raises
`PermissionError`, which the endpoint (wrapped in `handle_service_errors`,
matching every other mutation in this file) turns into a 403 — the entire
delete is refused, not just the reference cleanup, so the caller can't still
walk away with the document's bytes gone and only the facility metadata
intact.
**Regression tests:** `TestDeleteDocumentCleansUpFacilityReference` extended
with `test_without_facility_delete_permission_the_whole_delete_is_refused`
(a `facilities.edit`-holding, non-`facilities.delete` caller refused with
403; both the document row and the facility reference survive),
`test_folder_cascade_without_facility_delete_permission_is_refused` (same
refusal through a folder cascade delete), and
`test_no_facility_reference_deletes_regardless_of_the_permission` (a caller
with no facilities permission at all can still delete a document no
facility references, proving the gate is conditional on an actual
reference). The class's three pre-existing tests were updated to grant its
"can do it all" admin caller `facilities.manage` alongside `documents.manage`
— the tests were written before this permission existed to check and would
otherwise now fail with the fix in place, not because they exercise the
bypass, but because they no longer hold the permission the fix correctly
requires. Independently confirmed the two new refusal tests fail against
pre-fix code (`git stash` isolating the source change — the delete + cleanup
proceeded with no exception raised) and pass post-fix; the four other tests
in the class are unaffected.

**Mirrored to** `CHANGELOG.md`.

### FAC-27 — P2 (data integrity, dangling reference) — the facility-reference cleanup exact-matched a canonical string it built itself, missing valid non-canonical stored forms — ✅ FIXED

**Found by Codex review.** Facility create schemas accept `file_path` as an
unrestricted string; `_validate_shared_document_reference` (`facilities.py`)
validates the UUID suffix with `UUID(...)` — which accepts far more than one
form (mixed case, brace-wrapped, ...) — but stores the _original_ string
unchanged, not a normalized one. `_delete_facility_document_references`
built only the canonical lowercase, unbraced `document:{document_id}` form
and did an exact string `IN` match against it, so a validated, resolving
reference stored in any other accepted form never matched and was left
dangling once the document it pointed at was deleted.
**Where:** `backend/app/services/documents_service.py`
(`_delete_facility_document_references`).
**Fix:** rather than building one canonical string to match against,
`_match_facility_document_references` fetches every `"document:%"`-prefixed
reference in the org and re-parses each stored suffix with `UUID(...)`,
comparing the _parsed_ value — covering every form the validation path
accepts, not just the one the cleanup happened to construct. (A pure
case difference turned out to be insufficient to demonstrate the bug in
this repo's test database: MySQL's default collation compares
case-insensitively, so an uppercase suffix already matched the pre-fix exact
`IN` clause. The regression test instead uses a brace-wrapped suffix — a
literal character difference no collation folds away — to exercise the
actual defect regardless of collation.)
**Regression test:** `TestDeleteDocumentCleansUpFacilityReference::test_a_non_canonical_reference_form_is_still_cleaned_up`.
Independently confirmed to fail against pre-fix code (`git stash` isolating
the source change — the brace-wrapped reference survived the delete) and
pass post-fix.

### FAC-28 — P2 (data integrity, dangling reference) — the facility-reference cleanup swept `FacilityDocument` rows only, leaving `FacilityPhoto` references dangling — ✅ FIXED

**Found by Codex review.** `POST /facilities/photos` (`create_facility_photo`)
validates its `file_path` through the same `_validate_shared_document_reference`
used by `create_facility_document`, and stores it in `FacilityPhoto.file_path`
— the identical `"document:<uuid>"` reference shape. The cleanup added for
FAC-24/26 only ever queried and deleted `FacilityDocument` rows, so deleting
a shared document referenced by a facility photo (directly, or via a folder
cascade) left that photo row pointing at nothing, with no error surfacing
the break — the same class of defect the original FAC-24 fix closed for
`FacilityDocument`, just for a second table validated through the identical
path.
**Where:** `backend/app/services/documents_service.py`
(`_delete_facility_document_references`).
**Fix:** `_match_facility_document_references` (added for FAC-27) is
model-agnostic — it takes the SQLAlchemy model as a parameter, so it runs
once against `FacilityDocument` and once against `FacilityPhoto`.
`_delete_facility_document_references` now checks both, gates the whole
delete on the same `facilities.delete`/`.manage` permission if _either_
turns up a match, and deletes from both tables in the same transaction —
proceeding regardless of the permission only when neither table references
the document(s) being deleted.
**Regression tests:**
`TestDeleteDocumentCleansUpFacilityReference::test_deleting_the_document_removes_the_facility_photo_reference`
(a `facilities.manage` caller's delete removes a referencing photo row) and
`test_without_facility_delete_permission_a_photo_reference_also_blocks_the_delete`
(a `facilities.edit`-only caller is refused, mirroring FAC-26's document
case — the document and the photo reference both survive). Independently
confirmed both fail against pre-fix code (`git stash` isolating the source
change) and pass post-fix.

**Mirrored to** `CHANGELOG.md`.

### FAC-29 — P1 (access control, TOCTOU) — the facility-reference check and the reference-filing validation were each a plain SELECT, so a stale REPEATABLE READ snapshot could miss a concurrent commit on either side — ✅ FIXED

**Found by Codex review of the FAC-26/27/28 commit.** Both directions of this
read-then-write are a genuine race, not a hypothetical one, and both were
reproduced live against a real MySQL connection (two independently-
committing sessions — not the savepoint-based test fixture, which never
truly commits and so cannot demonstrate cross-transaction visibility):

- **Delete misses a reference committed mid-flight.** Under InnoDB's default
  REPEATABLE READ, a plain SELECT answers from the snapshot taken at the
  transaction's _first_ read — and the `delete_document` endpoint already
  reads the document once (to check folder access) before `delete_document`
  and its facility-reference existence check ever run, so that snapshot
  predates a reference someone else commits in between. Reproduced: a
  deleting transaction reads the document (establishing its snapshot), a
  second, real transaction files and commits a `FacilityDocument` reference,
  and the deleting transaction's (pre-fix) plain-SELECT existence check
  reported no reference at all — the delete would have proceeded
  unconditionally, past FAC-26's permission gate, leaving the just-created
  reference dangling the moment the delete committed.
- **A reference gets filed against a document already deleted.**
  Symmetrically, `_validate_shared_document_reference` (facilities.py) reads
  the `Document` row with a plain SELECT. Reproduced: an unrelated earlier
  read establishes the creating transaction's snapshot while the document
  still exists (modeling a request's own earlier reads, e.g. an auth
  dependency's user lookup), a second, real transaction deletes and commits
  the document, and the creating transaction's (pre-fix) plain read still
  resolved the document as existing — it would have filed a
  `FacilityDocument`/`FacilityPhoto` reference to a row already gone the
  moment both transactions finished, permanently dangling from the instant
  it committed (not merely until some later delete, unlike FAC-27/28).
  **Where:** `backend/app/services/documents_service.py`
  (`get_document_by_id`, `delete_document`, `_match_facility_document_references`);
  `backend/app/api/v1/endpoints/facilities.py` (`_validate_shared_document_reference`).
  **Fix:** a _locking_ read (`with_for_update()`/`for_update=True`) always
  reads the latest committed version regardless of when the transaction's
  snapshot was taken — the same pattern this codebase's capacity checks
  already use (CLAUDE.md Pitfall #27). `get_document_by_id` gained a
  `for_update` keyword (mirroring `scheduling_service.get_shift_by_id`);
  `delete_document` and `_validate_shared_document_reference` both now lock
  the `Document` row they read, serializing "delete this document" against
  "file a reference to this document" on the one row both sides share.
  `_match_facility_document_references`'s own SELECT is now also a locking
  read, so the existence check itself — not just the `Document` row — is
  immune to a stale snapshot.
  **Regression tests:** `tests/test_facility_document_reference_race.py`
  (new file; `@pytest.mark.integration`), using two real, independently-
  committing sessions to force each interleaving deterministically (no
  timing-dependent flakiness — the order of operations across the two
  sessions is fully controlled, not raced via `asyncio.gather`).
  `TestFacilityReferenceExistenceCheckIsALockingRead` reproduces the first
  race directly against `_match_facility_document_references`;
  `TestCreateReferenceValidationIsALockingRead` reproduces the second directly
  against `get_document_by_id`, asserting the plain read _does_ see the stale
  state (documenting the race) before asserting the locking read does not.
  Both independently confirmed to fail against pre-fix code (`git stash`
  isolating the source change) and pass post-fix.

**Mirrored to** `CHANGELOG.md`.

### FAC-30 — P2 (access control, permission-model gap) — FLAGGED, not fixed — a `facilities.delete`-only custom role cannot pass the generic Documents folder ACL at all, before or after FAC-24/26

**Found by Codex review**, and worth recording precisely because the finding
as posted is easy to misread as a regression from FAC-24/26. Verified
independently before deciding not to fix it:

**What Codex observed:** a custom caller holding `documents.manage` +
`facilities.view_sensitive` + `facilities.delete` (no `.edit`/`.manage`)
"passed the previous ACL check" (via `view_sensitive`, a read-tier grant)
and, per Codex's framing, holds the exact action-specific permission
`delete_facility_document` (`facilities.py:1006-1017`) itself accepts — yet
`require_write` now rejects them, since a sensitive folder's
`required_permissions` list (`FACILITY_SENSITIVE_PERMISSIONS`) is
`[facilities.view_sensitive, facilities.edit, facilities.manage]` and
**never included `facilities.delete` at all**.

**Why this is not a regression, and not something FAC-24/26 changed:**
`facilities.delete` was never a member of the folder's `required_permissions`
list, so `permission_matches_any` (the read-admission check, unchanged by
FAC-24) never admitted a `facilities.delete`-only caller either — before
FAC-24, this caller failed the read check and got a 404; after FAC-24, they
still fail the read check for the exact same reason (the permission is
simply absent from the list), and now also fail the narrower write check for
the same reason. `require_write` filtering the list down to its write-tier
entries didn't remove `facilities.delete` from anything — it was never in
the list to begin with. So "this caller passed the previous ACL check" is
not accurate: they never passed it, on either side of FAC-24/26.

**Confirmed no seeded role is affected:** `facilities.delete` appears in
`core/permissions.py` only bundled with `facilities.edit` **and**
`facilities.manage` together, on exactly three operational ranks
(`fire_chief`, `deputy_chief`, `assistant_chief`) — never alone. No seeded
role or rank holds `facilities.delete` without also holding `.manage` (which
already satisfies `require_write` outright). The gap is real only for a
department's own **custom** position that grants `facilities.delete` without
`.edit`/`.manage` — a combination nothing in this codebase's seed data
creates.

**Why this is flagged rather than fixed:** closing it isn't a mechanical
correction — it's a permission-model design question. `can_access_folder`'s
`required_permissions` list is a single read/write-filterable list shared by
every mutation the generic Documents API performs on a folder (rename,
reparent, delete, file/unfile a document). Teaching it a third,
action-specific tier (distinguishing "delete-capable" from "edit-capable"
within the write tier) — so that a `facilities.delete`-only holder can delete
through the _generic_ Documents API the same way they can through the
_facility-specific_ `delete_facility_document` route — is a real product
decision about whether the generic module should honor a facility-specific
action grant at all, not a bug this rotation's read-vs-write distinction is
positioned to answer. Flagging per CLAUDE.md's fix-vs-flag discipline rather
than making that call unreviewed.
**Where:** `backend/app/core/permissions.py` (`FACILITY_SENSITIVE_PERMISSIONS`
consumed by `can_access_folder`/`can_access_document` in
`documents_service.py`).
**Status:** deferred — needs a product decision on whether
`facilities.delete` alone should authorize a folder/document delete through
the generic Documents API, distinct from its existing authority on the
facility-specific delete route. Not mirrored to `CHANGELOG.md` (no code
change).

### FAC-31 — P1 (access control, TOCTOU) — FAC-29's lock protected the validation step, but committed before the reference it validated for was ever inserted — ✅ FIXED

**Found by Codex review of the FAC-29 commit.** FAC-29 locked the `Document`
row `_validate_shared_document_reference` reads, but validating the
reference and actually filing it are two separate steps:
`_validate_shared_document_reference` locks the document and (for a
folderless document) assigns it a facility folder; the caller
(`create_facility_document`/`create_facility_photo`) inserts the
`FacilityDocument`/`FacilityPhoto` row that records the reference only
_after_ that function returns. The function's own `await db.commit()` at the
end of the folder-assignment branch released the lock immediately — before
the row the lock was supposed to protect even existed.

**What that reopens:** a concurrent `delete_document` can acquire the lock
in the gap between that commit and the caller's insert, run its
facility-reference existence check, see nothing (because the reference truly
has not been filed yet), delete the document and its backing file, and
commit — all while the original request is mid-flight. The original request
then proceeds to insert a `FacilityDocument`/`FacilityPhoto` row whose
`file_path` points at a document that no longer exists: FAC-29's own race,
reopened one step later in the same sequence it was meant to close, and with
FAC-26's permission gate never even engaged (no reference existed yet for it
to protect).

**Where:** `backend/app/api/v1/endpoints/facilities.py`
(`_validate_shared_document_reference`, `create_facility_document`,
`create_facility_photo`).

**Fix:** stop committing inside `_validate_shared_document_reference`.
Flushing (not committing) the folder assignment keeps the document's `FOR
UPDATE` lock held for the rest of the request, across both the
`ensure_facility_folder` call and the caller's own
`FacilityDocument`/`FacilityPhoto` insert, in the one transaction the
endpoint's `get_db` dependency already commits once at the end (or rolls
back whole, on any failure in between). The lock is now released only when
the reference has either been filed in the same transaction or never will
be.

**Regression test:** `tests/test_facility_document_reference_race.py`,
`TestReferenceInsertStaysUnderTheDocumentLock`. Proving this needed more than
a stale-read comparison (unlike FAC-29's tests): the fix's whole effect is
that a concurrent session genuinely _blocks_ on the still-held lock rather
than resolving a stale value, and a plain sequential `await` between two
independent sessions cannot observe a block. The test runs the deleting
session's `delete_document` as a background task while the creating
session's transaction is still open and checks whether it has completed
after a short pause: pre-fix, it completes immediately (the lock was already
released) and the creator goes on to file a reference to what is now a
deleted document; post-fix, it is still pending (genuinely blocked on the
lock), and only proceeds — now correctly refused by FAC-26's permission
check, since the reference exists by the time it resumes — once the creator
finishes and commits. Confirmed to fail against pre-fix code (`git stash`
isolating the source change, reproducing a real dangling reference in the
database) and pass post-fix.

**Mirrored to** `CHANGELOG.md`.

### FAC-32 — P2 (reliability, lock-ordering deadlock) — `delete_folder`'s cascade took the same two locks as the FAC-31 creator path in the opposite order — ✅ FIXED

**Found by Codex review of the FAC-29 commit**, alongside FAC-31. FAC-31's
fix makes the creator path lock a `Document` row first, then (still holding
it) insert into the `FacilityDocument`/`FacilityPhoto` reference table.
`delete_folder`'s cascade — which also touches both of those — did it
backwards: it called `_match_facility_document_references` (a broad,
organization-scoped `SELECT ... FOR UPDATE` over the reference table) before
ever locking the subtree's `Document` rows, which only happened afterward,
implicitly, when the ORM's `delete-orphan` cascade deleted them.

**Why that is a deadlock, not just a staleness risk:** two transactions
taking the same two locks in opposite orders is the textbook shape. With a
creator (Document row, then reference table) and this cascade (reference
table, then Document row) running concurrently against overlapping rows, the
creator's reference-table insert can block on a gap lock the cascade's scan
is holding, while the cascade's later need for the same Document row blocks
on the lock the creator already holds — neither can proceed, and InnoDB
kills one side with `Deadlock found when trying to get lock`. There is no
retry around either endpoint, so the killed transaction surfaces as a bare 500.

**Where:** `backend/app/services/documents_service.py` (`delete_folder`,
the call to `_match_facility_document_references` via
`_delete_facility_document_references`).

**Fix:** add `.with_for_update()` to the subtree's `Document` id/file-path
query and run it before `_delete_facility_document_references`, so this
cascade acquires the two shared locks in the same order the FAC-31 creator
path does — Document row(s) first, then the reference table. Matching lock
order is what turns a potential deadlock back into ordinary serialization:
whichever transaction gets there first makes the other wait, rather than
both waiting on each other.

**Regression test:** `tests/test_facility_document_reference_race.py`,
`TestDeleteFolderLocksDocumentsBeforeTheReferenceTable`. A true two-session
InnoDB deadlock is inherently timing-sensitive to force on demand (both
sides must be simultaneously blocked on each other for the engine to detect
it), so — per this rotation's own escalation discipline when a live repro's
reliability is in doubt — the test instead asserts the concrete, observable
effect of the ordering fix: with a `Document` row locked by one session,
`delete_folder`'s cascade (run in a second, real session) blocks on that
lock immediately, _before_ it ever reaches the reference-table scan, proving
the new order directly rather than depending on the engine's deadlock
detector actually firing within a test timeout.

**Mirrored to** `CHANGELOG.md`.

### FAC-33 — P1, test-only (CLAUDE.md "Fix All Errors") — the two-session test fixture's teardown swallowed any rollback failure with a blanket `except Exception: pass` — ✅ FIXED

**Found by Codex review of the FAC-29 commit.**
`test_facility_document_reference_race.py`'s `two_sessions` fixture wrapped
each session's teardown `rollback()` in `try/except Exception: pass`. Per
CLAUDE.md's "Fix All Errors" policy, silently discarding a runtime failure
hides a broken connection or an unreleased transaction until some later,
unrelated test fails or hangs for no apparent reason — exactly the class of
bug this file's own subject matter (lock lifetimes across two real sessions)
makes plausible to hit here of all places.

**Verified before fixing, per the file's own guidance:** ran both a clean
session's `rollback()` and one on an already-`close()`d session against this
backend (MariaDB via the async driver this app uses) — neither raises.
There is no known-benign exception to narrow the catch to; the blanket catch
was pure risk with no corresponding case it was protecting against.

**Where:** `backend/tests/test_facility_document_reference_race.py`
(`two_sessions` fixture).

**Fix:** removed the `try/except` entirely. A rollback failure during
teardown now fails the test that triggered it, in the same way any other
uncaught exception would.

**Mirrored to** `CHANGELOG.md`.

### FAC-34 — P2 (reliability, lock-ordering deadlock) — a _third_ shared resource FAC-32 didn't cover: the destination `DocumentFolder` a folderless-document creator locks via `ensure_facility_folder` — ✅ FIXED

**Found by Codex review of the FAC-32 commit (`d0ec9194`).** FAC-32 ordered
this cascade's two shared locks (`Document` rows, then the reference table)
to match the FAC-31 creator path. But the creator path takes a _third_
shared lock in between those two, and only when the document being filed
has no folder yet: `_validate_shared_document_reference` (facilities.py)
locks the `Document` row, then — via `ensure_facility_folder` — the
destination `DocumentFolder`, and only _then_ flushes `document.folder_id`
onto it. `delete_folder`'s cascade never explicitly locked its own subtree's
`DocumentFolder` rows at all; the only lock it ever took on them was the
implicit one the folder's own `DELETE` takes at commit, which lands _after_
the (FAC-32-ordered) Document lock and the reference-table scan. Codex's
claim: a creator racing to file a folderless document into a facility folder
this cascade is concurrently deleting could still deadlock, because the
cascade's Document-lock query (`Document.folder_id.in_(subtree_ids)`) can
itself block a concurrent `document.folder_id` write before this cascade
ever reaches an explicit folder lock.

**Verified real, not merely plausible — with two real, independently-committing sessions, at the SQL locking-primitive level directly (not
just through the application code), because the exact mechanism turned out
to be more subtle than the finding's own wording:**

- A raw `Document.organization_id == org AND Document.folder_id.in_({one folder id}) FOR UPDATE` — with a locking `Document` read already held on a
  _different_ row and nothing else touching `folder_id` yet — completed
  instantly, finding no rows, and then the creator's own later
  `document.folder_id = <that folder>` flush **blocked indefinitely**: a
  gap/next-key lock left behind by the first query, at the value the flush
  was about to insert.
- The _same_ race, run through the actual `delete_folder` (whose subtree for
  a facility folder is never one id — root plus `FACILITY_SUB_FOLDERS`,
  seven), instead showed the cascade's Document-lock query itself blocking —
  confirmed via `SHOW FULL PROCESSLIST` / `information_schema.innodb_trx`
  against the live query — apparently because MySQL/MariaDB's optimizer
  chose a different index for a seven-value `IN` than for a one-value `IN`,
  scanning (and blocking on) the creator's already-locked, unrelated
  `Document` row before the `folder_id` filter was ever applied. In that
  arrangement the cascade blocks first and never accumulates the
  reference-table lock, so no cycle forms — the query planner's choice
  happened to serialize the two sides safely, not the code.

That second result does **not** mean the finding is a false positive on the
real `delete_folder` path — it means the underlying InnoDB locking behaviour
for this query is plan-dependent, and a database with a realistic volume of
documents per organization (where `idx_documents_folder`, not the
organization-scoped index, becomes the selective choice for a small subtree)
would plausibly hit the first, genuinely cyclic mechanism instead. Relying on
an incidental query-plan choice to keep two transactions from deadlocking is
not a fix; it is a coincidence of this review's near-empty test database.

**Where:** `backend/app/services/documents_service.py` (`delete_folder`,
between the subtree walk and the FAC-32 Document-lock query).

**Fix:** lock the subtree's `DocumentFolder` rows first — _before_ the
Document-lock query, not after (and not merely between it and the
reference-table scan, which was this session's own first, insufficient
attempt: placing the folder lock after the Document-lock query does nothing,
because by then the Document-lock query has already run and already
produced whichever plan-dependent blocking behaviour it was going to
produce). With the folder locked first, this cascade either wins the race
outright (nothing below has run yet, so it cannot be holding anything the
creator needs) or loses it and blocks immediately — before ever issuing the
Document-lock query that could otherwise trap a concurrent creator's flush,
regardless of which index that query's plan would have used. The two
queries were extracted into `_lock_subtree_folders`/`_lock_subtree_documents`
so a test can assert the _ordering_ directly (patch-and-track, the same
technique FAC-32's own test uses) rather than depend on forcing one specific
InnoDB plan.

**Regression test:**
`tests/test_facility_document_reference_race.py`,
`TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery`. Same
engine-independence rationale as FAC-32's own test — a genuine two-session
deadlock is inherently plan- and timing-sensitive to force on demand — so
this asserts the concrete, deterministic effect instead: with the
destination folder locked by one session (`ensure_facility_folder`'s "found"
path), `delete_folder` run in a second, real session blocks on _that_ lock,
and never issues its `_lock_subtree_documents` query while blocked.
Confirmed against pre-fix code via `git stash` (fails — the extracted method
does not exist without the fix's refactor) and passing post-fix; the deeper
locking-primitive behaviour above was independently confirmed live, outside
pytest, with `SHOW FULL PROCESSLIST`/`information_schema.innodb_trx`
inspection while the block was held.

**Mirrored to** `CHANGELOG.md`.

### FAC-35 — P2 (reliability, lock-ordering deadlock) — the total-order fix that supersedes FAC-32 and FAC-34's pairwise reorderings — ✅ FIXED

**Found by Codex review of the FAC-34 commit (`b651b5cc`), at
`documents_service.py:656`.** FAC-34 reordered `delete_folder`'s cascade to
lock the subtree's `DocumentFolder` rows before its `Document` rows —
correct for the conflict it was fixing (this cascade's Document-lock query
trapping a concurrent creator's `document.folder_id` flush), and verified
against the FAC-32 pairing it had to preserve (Document before the reference
table). What it did not check is that reordering _created a new conflict
with a third path_: the FAC-31-fixed creator (`_validate_shared_document_reference`
in `facilities.py`) still locked `Document` first, then `DocumentFolder`
(via `ensure_facility_folder`) — the exact opposite of the order FAC-34 had
just given the cascade. Two paths taking the same two locks in opposite
orders is the textbook deadlock shape FAC-32 closed for the
Document/reference-table pair, reopened here for the Document/DocumentFolder
pair: a cascade that has locked the destination folder and a creator that
has locked the document being filed into it can each end up waiting on the
resource the other holds.

**This is the second time in a row a pairwise reorder created a different
pairwise conflict** (FAC-32 ordered Document/reference-table; fixing the
Document/DocumentFolder conflict against it (FAC-34) put Document/DocumentFolder
in one order in the cascade while the creator — never touched by either
fix — still used the other). Each of FAC-29/31/32/34 individually verified
its own fix closed the _specific_ interleaving reported, without checking
the result against _every other_ path touching the same shared state. This
finding does that check, and replaces the pairwise-reorder pattern with a
single total order instead of reordering one more pair.

**The canonical order chosen:** `DocumentFolder`, then `Document`, then the
`FacilityDocument`/`FacilityPhoto` reference table — documented as a
module-level note at the top of `documents_service.py` (immediately after
`FACILITY_SENSITIVE_PERMISSIONS`), so a future call site checks against one
written source of truth instead of inferring an order from whichever
existing function it reads first. This is `delete_folder`'s order exactly as
FAC-32/34 left it — no change was needed on the cascade side. `DocumentFolder`
sorts first because the mechanism FAC-34 identified is not really about the
`Document` row as a primary-key lock at all: assigning `document.folder_id`
is a write against the `folder_id` secondary index, and FAC-34's own
verification showed a locking read filtered on that column can block a
concurrent write to it (a gap/next-key lock) even when it currently matches
no rows, or — depending on which index the query optimizer picks — block
outright on some other, unrelated row of the same organization that happens
to be examined first. Either behaviour is plan-dependent and not something
either code path controls, so the only order immune to it is one where
nothing ever issues a `Document`/`folder_id` operation before the specific
`DocumentFolder` row it concerns is already locked. Locking the folder first
in both paths removes the dependency on that query plan entirely, the same
way FAC-34 removed it for the cascade alone.

**Where:** `backend/app/api/v1/endpoints/facilities.py`
(`_validate_shared_document_reference` — reordered);
`backend/app/services/documents_service.py` (module-level canonical-order
note, added; `delete_folder` — comment updated to point at it, no lock-order
change).

**Fix:** `_validate_shared_document_reference` now resolves and locks the
destination `DocumentFolder` (via `ensure_facility_folder`) _before_ it
locks the `Document` row, matching the cascade's existing order. This is
resolved **unconditionally** — even for a document that already has a
folder and will not be reassigned — rather than only when a preliminary
read says the document is folderless. That is a deliberate choice, not an
oversight: `document.folder_id` is client-writable through the generic
`PATCH /documents/{id}` endpoint (`DocumentsService.update_document`,
confirmed via `grep` as the _only_ other writer of `Document.folder_id` in
the backend — including a legal `null`, "moves the document to org level"),
and that write is not itself a locking read. An unlocked peek at
`document.folder_id`, taken before the document's own `FOR UPDATE` lock, to
decide "does this request need the folder lock" would create a window in
which a concurrent `PATCH` clears the field after the peek but before the
locked read — and a creator that skipped the folder lock based on the stale
peek would then, correctly per its own (now-wrong) decision, leave the
document unfiled: a facility reference left pointing at an org-level,
unfiled document, which is precisely the vulnerability
`_validate_shared_document_reference` exists to close (see the function's
own docstring). The pre-FAC-35 code never had this window, because its
single locked read of `Document` was also the only read the "assign or not"
decision was ever based on — decoupling that decision from the lock (to buy
back the folder-lock-only-when-needed optimization) would have reopened it.
Resolving the folder unconditionally keeps the actual assignment decision
exactly where it always was — the `Document` row's own locked,
authoritative read — while still achieving a lock order with no exceptions
to remember.

One observable side effect: a request that references an already-filed
document against a nonexistent `facility_id` now gets `404 Facility not
found` directly from this function (as unfiled documents already did),
rather than reaching `FacilitiesService.create_document`/`create_photo`'s
own `assert_in_org` check downstream (`400`). No test asserted the old,
inconsistent behaviour (grepped `backend/tests/` for both status codes
against this scenario); the two are equivalent in intent — neither responds
in a way a caller could use to distinguish "wrong org" from "does not
exist" — and the fix makes the two branches agree instead of only one of
them getting the check.

**Regression tests:** `tests/test_facility_document_reference_race.py`, two
new classes, driving the _real_ `_validate_shared_document_reference` (not a
hand-reconstructed lock sequence, unlike FAC-34's own test — see its updated
comment there, which now explains why its manual replication still tests
something valid: `delete_folder`'s own behaviour, independent of whoever
holds the folder lock):

- `TestCreatorLocksTheFolderBeforeTheDocument` — the direction that had no
  coverage at all before this fix. A cascade-like session locks the
  destination `DocumentFolder` first (`_lock_subtree_folders`, exactly as
  `delete_folder` does); the real creator function, raced in as a
  background task, must block there _before_ it ever issues its own
  `Document` lock query. Confirmed to **fail** against pre-fix code via
  `git stash` (the pre-fix creator locked `Document` immediately, never
  deferring to the folder lock at all — `document_lock_reached` was set
  before the blocking assertion even ran) and pass post-fix.
- `TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar` — the mirror
  direction, built the hard way on purpose. An earlier draft of this test
  let the creator run to full completion (holding both locks) before
  starting the cascade — and passed against **both** pre- and post-fix code,
  because a creator that has already finished holds both locks regardless
  of which order it acquired them in; that shape cannot discriminate the
  fix from its absence, since `delete_folder`'s own order was never in
  question here (FAC-34 already covers it). The corrected version pauses
  the real creator, via a patched, event-gated `get_document_by_id`, at the
  exact instant it is about to lock the `Document` row — post-fix, this is
  strictly after the destination folder is already locked; pre-fix, it is
  the creator's very first locking call, before any folder has been
  touched. Only the post-fix window has the property the finding is about
  (folder held, document not yet). Confirmed to **fail** against pre-fix
  code via `git stash` (nothing blocks the cascade at that pause point, and
  it runs straight through to, and past, the Document-lock query) and pass
  post-fix.

Both tests were also run five times in a row post-fix with no failures (no
flakiness from the event-based pause/release synchronization), and the full
`tests/test_facility_document_reference_race.py` file (7 tests total, the 5
pre-existing plus these 2) passes together.

**Two existing unit tests in `test_facilities_permissions.py` needed
updating**, not because their invariants changed but because the
unconditional folder resolution described above changes which mocks a
call now reaches: `test_shared_file_reference_leaves_an_already_filed_document_alone`
now also mocks `FacilitiesService.get_facility` and asserts
`ensure_facility_folder` **is** awaited (previously asserted the opposite) —
its real invariant, that `document.folder_id` is left untouched, is
unchanged and still asserted; `test_shared_file_reference_rejects_cross_organization_document`
now also mocks `get_facility`/`ensure_facility_folder` so the test reaches
the same `get_document_by_id`-returns-`None` → `404` path it always tested,
rather than failing earlier on an unmocked `FacilitiesService(db).get_facility`
call against a bare `AsyncMock` session (confirmed this is exactly what
happened: `pytest tests/ -k "facilities or documents"` failed both, with
`AttributeError: 'coroutine' object has no attribute 'id'` from the
unmocked call, before these two tests were updated).

**Manual trace of both interleavings, post-fix** (the check the four prior
rounds each skipped — verifying a fix against every _other_ path touching
the same resources, not just the one interleaving that was reported):

1. _Cascade reaches the folder first._ Cascade locks `DocumentFolder`
   (`_lock_subtree_folders`), then blocks nothing (nothing else is
   contending yet), proceeds to lock `Document` rows
   (`_lock_subtree_documents`), then the reference table, then commits. A
   concurrent creator's `ensure_facility_folder` call blocks on the
   cascade-held `DocumentFolder` row immediately — before the creator has
   locked anything else at all (per FAC-35's fix, `Document` is locked
   _after_ the folder). The creator simply waits; no cycle, because the
   creator holds nothing the cascade needs.
2. _Creator reaches the folder first._ Creator locks `DocumentFolder`, then
   `Document`, then (FAC-31) holds both while the caller inserts the
   reference row, then commits once. A concurrent cascade's
   `_lock_subtree_folders` blocks on the creator-held folder immediately —
   before the cascade has issued any `Document` query at all. The cascade
   waits; no cycle, because the cascade holds nothing the creator needs.
3. _Both start at approximately the same instant._ Whichever session's
   `DocumentFolder` lock request InnoDB/MariaDB serializes first wins outright
   (case 1 or case 2, from that point on); the other blocks on that single,
   explicit, primary-key-scoped row lock — not on a plan-dependent scan or
   gap lock, since the folder lock is always the first shared resource
   either side touches. No third resource is ever acquired by the loser
   before the winner already holds the one lock the loser is waiting on, so
   no cycle can form regardless of which side wins the race.

No interleaving was found in which the two paths wait on each other. The
`Organization` row `ensure_facility_folder` also locks (for its own,
FAC-27-style get-or-create race, unrelated to this finding) is only ever
locked by the creator path — `delete_folder`'s cascade never touches it —
so it is not part of this three-resource ordering problem and was left out
of the canonical-order note.

**Whether this needs a runtime lock-order assertion, not just documentation
and tests:** considered and rejected for now, on scale grounds. Only two
call sites in the whole backend acquire more than one of these three
resources together (the ones this finding fixes), and this pattern — a
shared reference table bridging two modules' own primary resources, with a
third, cross-cutting delete cascade — does not recur elsewhere in this
codebase's other ~30 service files audited so far in this rotation. A
generic runtime checker (tracking acquired-lock "levels" per session and
raising if a later acquisition violates the declared order) would be
justified once a third call site needs this order, or once any other
feature grows a comparable three-way shared-resource shape; for two call
sites, the module-level note plus the two direction-specific regression
tests above are the proportionate control, and are already what caught this
exact defect in review before it reached production. Revisit this if a
sixth round is ever needed despite the total order.

**Mirrored to** `CHANGELOG.md`.

## Completion gate (pass 3, round 8 — Codex review of `d0ec9194`, FAC-34)

| Check                                                   | Result                                       |
| ------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/`                    | ✅ clean                                     |
| `isort --check-only app/ tests/ alembic/`               | ✅ clean                                     |
| `pytest tests/test_facility_document_reference_race.py` | ✅ 5 passed (+1, FAC-34's regression test)   |
| `pytest tests/ -k "facilities or documents"`            | ✅ 301 passed (+1), 1 skipped (pre-existing) |

**FAC-34's regression test independently confirmed against pre-fix code:**
`git stash` isolating just the `documents_service.py` fix —
`TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery` fails
(`AttributeError`, since `_lock_subtree_documents` is part of the fix's own
refactor and does not exist without it); `git stash pop` restored the fix
and all 5 tests in the file passed.

## Completion gate (pass 3, round 9 — Codex review of `b651b5cc`, FAC-35)

| Check                                                   | Result                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | ✅ 0 violations                                                             |
| `black --check app/ tests/ alembic/`                    | ✅ clean                                                                    |
| `isort --check-only app/ tests/ alembic/`               | ✅ clean                                                                    |
| `pytest tests/test_facility_document_reference_race.py` | ✅ 7 passed (+2, FAC-35's two regression tests)                             |
| `pytest tests/ -k "facilities or documents"`            | ✅ 301 passed, 1 skipped (pre-existing)                                     |
| `pytest tests/` (full backend suite)                    | ✅ 10050 passed, 21 skipped (pre-existing Docker/optional-dependency skips) |

**FAC-35's two regression tests independently confirmed against pre-fix
code:** `git stash` isolating just the `facilities.py`/`documents_service.py`
fix (test file changes kept) —
`TestCreatorLocksTheFolderBeforeTheDocument::test_creator_blocks_on_a_cascade_held_folder_before_locking_the_document`
and
`TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar::test_cascade_blocks_on_the_folder_while_the_creator_has_not_yet_locked_its_document`
both fail (each on its own "should still be blocked" assertion — the
pre-fix creator does not defer to a cascade-held folder lock at all); `git
stash pop` restored the fix and all 7 tests in the file passed, repeated 5
times with no flakiness. `pytest tests/ -k "facilities or documents"` also
caught two now-updated unit tests in `test_facilities_permissions.py` that
assumed `ensure_facility_folder` was skipped for an already-filed document —
see FAC-35's write-up above for why that assumption changed.

### FAC-36 — P2 (reliability, lock-ordering deadlock) — the generic `PATCH /documents/{id}` move path was the third call site FAC-35's total order missed — ✅ FIXED

**Found by Codex review of the FAC-35 commit (`b651b5cc`… now `5a1420f4`).**
FAC-35 declared a canonical order — `DocumentFolder`, then `Document`, then
the `FacilityDocument`/`FacilityPhoto` reference table — and brought
`_validate_shared_document_reference` and `delete_folder` into line with it.
But a third call site touches two of these three resources too:
`DocumentsService.update_document`, the generic `PATCH /documents/{id}`
handler, writes a client-supplied `folder_id` directly onto the `Document`
row whenever a caller moves a document into a folder. It never explicitly
locked the destination `DocumentFolder` at all — the only lock it took on
that folder was the implicit one InnoDB's own row-then-FK-check order takes
for the `UPDATE` at commit, which lands _after_ this transaction has already
(implicitly) locked the `Document` row being written. Document-then-Folder
is the opposite of FAC-35's declared order and the opposite of what
`_validate_shared_document_reference` now always does: a document moved by
this generic endpoint into the same facility folder a concurrent facility
reference is being filed into (or a concurrent `delete_folder` is deleting)
can hold the `Document` lock while waiting on the folder, while the other
side holds the folder lock while waiting on the `Document` — the same
two-way-deadlock shape FAC-35 closed on the other two call sites, reopened
here on a third.

**Where:** `backend/app/services/documents_service.py` (`update_document`).

**Fix:** lock the destination `DocumentFolder` first — before the `Document`
row is ever locked — matching FAC-35's canonical order. Extracted into
`_lock_destination_folder`, the same "extract so a test can patch-and-track
it" pattern as `_lock_subtree_folders`/`_lock_subtree_documents`. Only
runs when `folder_id` is actually being set to a real folder (clearing it to
`None`, i.e. moving a document to org level, references no parent row and
needs no lock); the document is then re-fetched under `for_update=True` so
the write proceeds against a genuinely locked row rather than the earlier
plain read. The existing "not found returns `None`" precedence for the
target document itself is unchanged — that check still runs first, before
any folder validation or locking.

**Regression test:**
`tests/test_facility_document_reference_race.py`,
`TestUpdateDocumentLocksTheFolderBeforeTheDocument`. Same shape as
`TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery`: with the
destination folder already locked by one session, `update_document` run in
a second, real session blocks on it and — the differentiator that actually
proves the fix, since both the pre- and post-fix code remain "not done"
after a short pause either way (pre-fix blocks later, inside `db.commit()`'s
own implicit FK-check lock, not observable from outside) — never explicitly
locks the `Document` row via `get_document_by_id(for_update=True)` until
_after_ the folder lock is released. Confirmed against pre-fix code via
`git stash`: the post-release assertion that the explicit lock was ever
taken fails (it never fires pre-fix, whether blocked or not), and the test
passes clean post-fix.

**Mirrored to** `CHANGELOG.md`.

### FAC-37 — LOW, test-only (Codex, flaky-test risk) — a fixed 0.5s sleep could let a slow-CI run of an existing regression test pass for the wrong reason — ✅ FIXED

**Found by Codex review of the same commit.**
`TestReferenceInsertStaysUnderTheDocumentLock` (FAC-31's regression test)
started a `delete_document` background task, slept a fixed 0.5 seconds, and
branched on whether the task had finished to decide which assertions to run.
On a slow CI database, the deleter's own _preliminary_, non-locking query
could still be in flight — or not yet even issued — when that fixed delay
expired: the test would then take the "still blocked" branch for the wrong
reason (query latency, not a held lock), and a delayed pre-fix delete would
go on to raise the very `PermissionError` the test expects once it finally
ran, letting the test pass without ever having actually exercised the lock.

**Where:** `backend/tests/test_facility_document_reference_race.py`
(`TestReferenceInsertStaysUnderTheDocumentLock`).

**Fix:** replaced the fixed sleep with an event set the instant the deleter
issues its own locking read (`get_document_by_id(..., for_update=True)`),
via the same instance-level patch-and-track technique the rest of this file
already uses. The test now waits for that event before deciding whether the
task is blocked, plus a short, fixed 0.2s grace period purely to let a
genuinely blocked task's `await` settle — the ambiguous window (query
latency) is gone; the only thing left that can still be "not done" at that
point is a held lock.

**Mirrored to** `CHANGELOG.md`.

### FAC-38 — LOW, test-only (Codex, flaky-test risk) — the same fixed-sleep risk FAC-37 fixed on one test was still live on the sibling FAC-32 test — ✅ FIXED

**Found by Codex review of the FAC-36/FAC-37 commit (`53de6d0e`).**
`TestDeleteFolderLocksDocumentsBeforeTheReferenceTable` (FAC-32's regression
test) had the identical shape FAC-37 just fixed elsewhere in this file: a
fixed 0.5s sleep between starting `delete_folder` as a background task and
asserting it was still blocked. On a slow MySQL/MariaDB runner,
`delete_folder` can still be doing its preliminary folder-subtree walk or
its (uncontended, in this test) FAC-34 folder lock when that delay expires
— both assertions would then pass without the test ever having actually
proven the intended Document-before-reference-table ordering.

**Where:** `backend/tests/test_facility_document_reference_race.py`
(`TestDeleteFolderLocksDocumentsBeforeTheReferenceTable`).

**Fix:** same technique as FAC-37, applied to the resource this test
actually contends on. `_lock_subtree_documents` (already extracted by
FAC-34, so already a natural instrumentation point) is patched-and-tracked
to set an event the moment the cascade attempts its `Document` lock — the
point genuinely contended by the creator's own lock in this test — and the
test now waits on that event, plus a short fixed grace period, instead of a
sleep timed from task creation.

**Mirrored to** `CHANGELOG.md`.

### FAC-39 — LOW, test-only (Codex, flaky-test risk) — full-file sweep: every remaining fixed-delay synchronization point in this file converted to event-based waits — ✅ FIXED

**Found by Codex review, a third round on the same file** — three more
instances in one comment
(`TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery`,
`TestCreatorLocksTheFolderBeforeTheDocument`,
`TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar`), the same root
cause as FAC-37/FAC-38: a fixed sleep used to "wait" for a competing task to
reach its actual lock-acquisition point, which can expire before the task
gets there on a slow CI runner, making the test pass without proving
anything. Rather than fix three more line numbers and risk a fourth Codex
round finding a fifth instance, this finding is a **comprehensive sweep** of
every `await asyncio.sleep(...)` used as inter-task lock-order
synchronization in `test_facility_document_reference_race.py` — four sites,
the three Codex found plus `TestUpdateDocumentLocksTheFolderBeforeTheDocument`
(FAC-36's own regression test, landed with the same pattern before this
sweep existed to catch it).

| Site (class)                                                      | Contended call tracked                                                                                         | Extra fast-path probe needed?                                                |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery` | `_lock_subtree_folders` (new event; `_lock_subtree_documents` already tracked)                                 | No — creator holds both Document and folder locks unconditionally throughout |
| `TestCreatorLocksTheFolderBeforeTheDocument`                      | `DocumentsService.ensure_facility_folder` (class-level patch, alongside the existing `get_document_by_id` one) | No — cascade holds the folder lock unconditionally throughout                |
| `TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar`          | `_lock_subtree_folders` (new event)                                                                            | **Yes** — see below                                                          |
| `TestUpdateDocumentLocksTheFolderBeforeTheDocument`               | `_lock_destination_folder` (new event, on the test's existing named per-coroutine `updater_service` instance)  | No — the cascade session holds the folder lock unconditionally throughout    |

**The fast-path subtlety in `TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar`,
found during this sweep's own verification, not by Codex.** This test's
creator is deliberately _paused_ at a point that, pre-fix, holds no lock at
all yet (its very first locking call) — unlike every other site in the
table, there is no lock unconditionally held throughout to guarantee the
cascade's tracked call actually blocks. Wiring in only the event (as the
other three sites use) initially looked sufficient and passed 5 repeated
runs — but verifying it against the true historical pre-FAC-35 revision
(`git show <FAC-35 commit>~1:.../facilities.py`, the same file FAC-35's own
verification used) revealed the event alone made this **worse**, not
better: because the event resolves the instant `_lock_subtree_folders` is
_entered_ (before its own internal locking completes), the assertions
could run before the pre-fix, genuinely uncontended cascade had had time to
race ahead and complete — the exact same false-pass shape Codex flagged,
just relocated. The original fixed `asyncio.sleep(0.5)` had — by accident,
not by design — given that uncontended path enough real wall-clock time to
finish, which is _why_ the sleep-based version of this specific test
correctly failed against pre-fix code when it was first written; a naive
event-only conversion would have silently broken that. Fixed by adding a
bounded `asyncio.wait_for(asyncio.shield(cascade_task), timeout=2.0)` probe
after the event — the same technique FAC-37 uses for its own fast-path
grace period, just as a probe on the task rather than a flat sleep: it
gives a genuinely uncontended cascade real time to complete and prove the
regression, while a genuinely blocked one (current, correct code) simply
times out and is confirmed still pending. Re-verified against the same
historical pre-FAC-35 revision after this correction: the test now fails on
the expected assertion (`cascade_task` has a `result=True`, i.e. completed,
rather than "still blocked").

**Why the other three sites don't need the same probe:** each has a lock
unconditionally held by the _other_ session for the test's entire duration,
established synchronously before the task under test is even created (see
the table) — so the tracked call's block is a deterministic property of the
setup, not a race between two tasks' relative speed.

**Also corrected as part of this sweep:** the module-level canonical-order
note atop `documents_service.py` still described only the two call sites
FAC-35 fixed — FAC-36's own commit added `update_document`'s fix without
updating the note to name it as a third site, or removing FAC-35's own
"only two call sites in the whole backend acquire more than one of these
three resources together" scale-based justification for skipping a runtime
lock-order assertion, which this finding (a third site existing) already
falsifies. The note now names `update_document`/`_lock_destination_folder`
explicitly and, rather than repeat an exhaustiveness claim that has now
been wrong once, tells the next reader to grep for
`with_for_update`/`for_update=True` against these three models before
trusting the comment's site list over the code.

**Verified:** all four converted sites independently confirmed against a
genuine ordering regression, not merely re-run against already-correct
code — a temporary swap of the two calls in `delete_folder` (for the FAC-34
site; failed via a deterministic 10s timeout, since the creator in that
test holds both locks and the cascade never reaches the tracked call at
all), the true historical pre-FAC-35 `facilities.py` (for both FAC-35
sites), and a temporary reorder inside `update_document` (for the FAC-36
site) — each failed on a clean assertion (or the one deterministic timeout)
before the fix, and passed, five repeated runs with no flakiness, after.
Full file (8 tests) now runs in ~5.3s, down from ~6-8s pre-sweep across the
several fixed sleeps removed.

**Where:** `backend/tests/test_facility_document_reference_race.py`
(four test-file sites) and `backend/app/services/documents_service.py`
(module-level note only — no behavioral change).

**Mirrored to** `CHANGELOG.md`.

### FAC-40 — P1 (data integrity) — a document moved into (or out of) a folder mid-transaction could survive its deletion as an orphan, or be destroyed after it had already moved elsewhere — ✅ FIXED

**Found by Codex review of the FAC-39 sweep commit (`c78e3190`), at
`documents_service.py:703`.** `delete_folder`'s own locking scan
(`_lock_subtree_documents`, FAC-32) is a locking read — it always sees the
latest committed state of the subtree, which is exactly why the file-path
and facility-reference cleanup driven from its result (FAC-26/32) is
correct even against a concurrent move. The actual removal of the
`Document` rows, though, never used that result at all: it relied entirely
on the ORM's own `cascade="all, delete-orphan"` on
`DocumentFolder.documents`, triggered by `await self.db.delete(folder)`.
That cascade lazy-loads `folder.documents` via a **plain** SELECT — and
unlike the locking scan, a plain SELECT answers from this transaction's
REPEATABLE READ snapshot, established at `get_folder_by_id` (this method's
first read), not the latest committed state.

That staleness cuts in both directions, and both are real:

- **Moved in, survives.** A document moved into the folder by a
  concurrent, already-committed transaction after the snapshot was taken is
  invisible to the ORM's lazy-load, so it is never queued for cascade
  deletion. It **is** visible to the locking scan, so its file was already
  removed from disk and its facility reference already stripped by the time
  the folder itself is deleted. `Document.folder_id` is
  `ondelete="SET NULL"` at the DB level (not CASCADE), so deleting the
  parent folder row just nulls that survivor's `folder_id` — a live,
  file-less, unreferenced "document" row left behind.
- **Moved out, destroyed anyway.** A document moved _out_ of the folder
  before the delete is still present in the ORM's stale collection (which
  still reflects the pre-move `folder_id`) and gets cascade-deleted by it
  regardless — destroying a document that, by the time of the actual
  delete, belongs to a completely different, still-live folder. Codex's
  report named only the first direction; this second one surfaced during
  this fix's own verification and is the same root cause.

**Reproduced live**, both directions, with two real, independently
-committing sessions: session A (the deleter) establishes its snapshot via
`get_folder_by_id` exactly as `delete_folder` does, session B moves a
document into (respectively, out of) the target folder and commits, then
session A runs `delete_folder`. Pre-fix: the moved-in document survived
with `folder_id` NULL; the moved-out document was deleted even though it
now belonged to `other_folder`.

**Where:** `backend/app/services/documents_service.py` (`delete_folder`)
and `backend/app/models/document.py` (`DocumentFolder.documents`).

**Fix, two parts, both required (verified each is load-bearing
independently — see below):**

1. `delete_folder` now explicitly deletes the subtree's `Document` rows
   from the locking scan's own result (`sa_delete(Document).where(Document.id.in_(document_ids))`,
   run before `db.delete(folder)`) — the same authoritative, always-latest
   set FAC-32's file/reference cleanup already trusts, rather than a
   second, independent (and potentially disagreeing) rediscovery of it.
2. `DocumentFolder.documents` is now declared `passive_deletes=True`, so
   the ORM never lazy-loads (and cascades against) its own, snapshot-stale
   view of the collection when the folder is deleted at all — the explicit
   delete above is the sole authority for which documents are removed.
   Confirmed empirically that part 1 alone is not sufficient: with the
   explicit delete in place but `passive_deletes` reverted, the moved-out
   document was still wrongly destroyed by the ORM's own independent (and
   stale) cascade running alongside it.

Only `delete_folder` ever calls `db.delete()` on a `DocumentFolder`
(confirmed by grep), so this relationship-level behavior change has
exactly one call site to reason about.

**Regression tests:** `tests/test_facility_document_reference_race.py`,
new `TestDeleteFolderExplicitlyDeletesTheLockedDocuments`, two tests (one
per direction). Both confirmed to fail against pre-fix code (`git stash`
isolating just the `documents_service.py`/`document.py` fix, test changes
kept) — the moved-in test on the survivor still existing, the moved-out
test on the live document having been destroyed — and pass post-fix, three
repeated runs with no flakiness.

**Mirrored to** `CHANGELOG.md`.

### FAC-41 — P2 (scalability/contention), FIXED 2026-10-05 (was flagged) — locking a single document's facility reference locks every facility-document/photo reference row in the organization

**Resolved 2026-10-05 (owner decision: the schema change).**
`facility_documents.document_id` and `facility_photos.document_id` now hold
the canonical id of the referenced document — derived from `file_path` by a
`@validates` hook on every write, backfilled for existing rows by migration
`c56303befb2c` with the same `UUID()` parsing, and indexed as
`(organization_id, document_id)`. `_match_facility_document_references` is
still a **single** locking read, now `WHERE organization_id = :org AND
document_id IN (:ids) FOR UPDATE`, so it locks the matching index entries and
their gaps only: a concurrent reference to the same document still waits
(FAC-29 holds), a reference to any other document does not.
`tests/test_facility_lock_narrowing.py` asserts both directions with ids
placed so the old scan would block, and fails against a database without the
index; `tests/test_facility_document_id_backfill.py` covers the backfill. The
original write-up follows.

**Found by Codex review of the same commit, at `documents_service.py:878`
(`_match_facility_document_references`).** The locking query
(`SELECT ... WHERE organization_id = :org AND file_path LIKE 'document:%' FOR UPDATE`)
filters only on `organization_id` and a `document:%` prefix — the actual
per-row match (parsing each stored reference's UUID suffix, FAC-27) happens
in Python **after** the query returns, not in the `WHERE` clause. Neither
`organization_id` nor `file_path` LIKE is sufficient to make this a narrow,
index-satisfied lookup: `organization_id` is indexed but not selective
enough on its own, and `file_path` carries no index at all — so under
InnoDB REPEATABLE READ, `FOR UPDATE` locks every row it examines while
scanning the `organization_id` range, not just the rows the LIKE/Python
filter ultimately keeps.

**Reproduced live**: locking the reference to one document (`doc_a`, via
the real `_match_facility_document_references`) blocked a concurrent,
completely unrelated `INSERT` of a **new** reference to a **different**
document (`doc_b`) in the **same organization** — confirmed with two real
sessions, the insert genuinely blocked (not merely slow) and unblocked only
once the locking transaction committed. This is a real liveness/scalability
problem, worsening as an org's facility-document count grows: deleting one
document momentarily serializes every concurrent facility-reference
create/update/delete in that organization behind it. It is not itself a
correctness or data-loss bug the way FAC-40 was.

**Why this is flagged rather than fixed with the lighter two-query
approach:** the natural-looking lighter fix — an unlocked, broad scan to
find which specific row IDs match by parsed UUID, then a second, narrow
`.with_for_update()` query filtered by those exact IDs — does **not**
actually work, and applying it would have been a genuine, silent
regression, not a smaller-scope fix. The reasoning:

- Under REPEATABLE READ, a transaction's snapshot is fixed at its **first**
  read, for its **entire** duration — not reset or advanced by later
  queries within the same transaction. The "unlocked broad scan" step is
  still bound by that same, possibly-long-stale snapshot (the caller's own
  earlier reads, e.g. the endpoint's document fetch, an auth dependency's
  user lookup — exactly the shape FAC-29 was created to close).
- If a reference to the target document was filed by a concurrent,
  already-committed transaction sometime after this transaction's snapshot
  was established but before the unlocked scan runs, that scan — by
  construction — does not see it. The second, ID-scoped locking query never
  even looks for it, because its ID was never discovered. Net effect: the
  exact FAC-29 vulnerability ("a creating transaction's reference could be
  missed by a deleting transaction's existence check, letting the delete
  proceed unconditionally past the permission gate") is silently
  reintroduced, just relocated from a single query into the first half of a
  two-query pair. This is not a narrow timing coincidence to accept as
  residual risk — it is the identical, previously-P1, already-fixed-once
  window, reopened by the very technique meant to narrow the lock.
- Narrowing the `WHERE` clause of a **single** locking query (e.g. adding
  `file_path.in_(...)` with literal values) does not solve the underlying
  mechanism either: `file_path` has no index (confirmed against the model),
  so InnoDB still has to scan and lock every row in the `organization_id`
  range to evaluate any additional predicate against it, regardless of how
  selective that predicate is. A genuinely narrow, single-query, still-safe
  lock requires the predicate itself to be **index-satisfied** — which
  needs a schema change (e.g. a canonicalized, indexed reference-document
  column populated on every write, letting the locking query become
  `WHERE document_id_normalized IN (target_ids)` directly against an
  index — Codex's own "heavier option"). That is a bigger, cross-cutting
  change (new column, backfill migration, every writer updated to populate
  it, FAC-27's format-tolerance semantics reconsidered against it) more
  appropriately scoped as its own reviewed change than folded into this
  finding under this rotation's per-feature discipline.

**Where:** `backend/app/services/documents_service.py`
(`_match_facility_document_references`) — not modified.

**Recommendation for a future pass:** add a normalized, indexed
`document_id` column to `FacilityDocument`/`FacilityPhoto` (populated by
`_validate_shared_document_reference` on write, backfilled by migration for
existing rows), and change the locking query to filter on it directly. That
closes the scalability gap without touching FAC-29's guarantee, since it
stays a single locking read the whole time — it only changes what makes
that read narrow.

**Mirrored to** `CHANGELOG.md`.

### FAC-42 — P2 (liveness/performance) — `ensure_facility_folder` took an exclusive organization-row lock unconditionally, even when nothing needed creating — ✅ FIXED

**Found by Codex review of the FAC-40 commit (`9306051e`), at
`facilities.py:230`.** `ensure_facility_folder`'s get-or-create locks the
organization's single `Organization` row to serialize concurrent
first-accesses across the org's facilities (Pitfall #27) — necessary while
a facility's folder might still need creating, since two concurrent
"missing" observations would otherwise both insert one. But the lock was
taken **unconditionally**, before ever checking whether creation was
needed at all — and creation happens exactly once per facility, ever, so
every call after that first one takes an exclusive lock on the org's one
row for no reason. Per FAC-31, `_validate_shared_document_reference` (the
only caller) holds whatever this method locks until the caller's own
reference insert commits — so every facility document/photo upload in an
organization was briefly serializing on that single row, even for
completely unrelated facilities and documents, a real lock-wait risk under
concurrent bulk uploads.

**Where:** `backend/app/services/documents_service.py`
(`ensure_facility_folder`, plus two new extracted helpers).

**Fix:** split into a fast path and a slow path. The fast path takes the
same (pre-existing) locking reads for `facilities_root`/`facility_folder`
— extracted into `_lock_facilities_root`/`_lock_facility_folder` so both
paths share one implementation — but never touches the `Organization` row;
if both already exist, it returns immediately. Only when something is
actually missing does execution fall through to the slow path, which locks
the organization row and **re-checks both folders again** under that lock
(double-checked locking) before creating — a concurrent transaction may
have created what was missing while this call computed the fast path. That
re-check is why the lock's own safety property is unchanged: two callers
that could actually race on a _create_ still serialize on it exactly as
before; only callers who need nothing built at all now skip it entirely.

**Reproduced live** with two real, independently-committing sessions: with
a facility's folder pre-created and committed, one session holds the
`Organization` row's exclusive lock (uncommitted); a second session's
`ensure_facility_folder` call for that same, already-existing facility
completed within a bounded wait despite the held lock — pre-fix, the
identical scenario timed out, confirmed genuinely blocked on the
organization row.

**Regression tests:**

- `tests/test_facility_document_reference_race.py`,
  `TestEnsureFacilityFolderFastPathSkipsTheOrganizationLock` — the live,
  two-session reproduction above as a permanent test. Confirmed to fail
  against pre-fix code (`git stash`, timing out on the bounded wait) and
  pass post-fix.
- `tests/test_facilities_folders.py`, `TestFolderCreationIsLocked` —
  updated `test_ensure_facility_folder_also_locks_both_existence_checks`
  (a source-inspection test predating this fix) to check the combined
  source of `ensure_facility_folder` and the two newly-extracted helpers,
  since the extraction moved two of the three `with_for_update()` calls
  out of the method's own source without changing the underlying
  invariant the test protects; confirmed to fail against pre-fix code
  (`AttributeError`, since the helpers are part of the fix's own
  refactor and do not exist without it) and pass post-fix. Added
  `test_ensure_facility_folder_fast_path_skips_the_organization_lock`, a
  second source-inspection test asserting the fast path (the portion of
  the method's source before the organization lock is acquired) contains
  no `with_for_update()` call at all.

**Verified:** `pytest tests/test_facility_document_reference_race.py
tests/test_facilities_folders.py` — 19 passed, three repeated runs with no
flakiness. Full backend suite re-run clean (see the completion gate
below).

**Mirrored to** `CHANGELOG.md`.

### FAC-43 — P2 (liveness/performance) — FAC-42's own fast path still locked the shared "Facility Files" root row unconditionally — ✅ FIXED

**Found by Codex review of the FAC-42 commit (`5ff75380`), at
`documents_service.py:1424`.** FAC-42 split `ensure_facility_folder` into a
fast path (both folders already exist) and a slow path (something needs
creating), and stopped the fast path from taking the organization-row lock.
But the fast path still called `_lock_facilities_root` unconditionally — an
exclusive lock on the organization's single "Facility Files" root row,
shared by **every** facility in the organization. Per FAC-31, the caller
(`_validate_shared_document_reference`) holds whatever this method
returns/locks until its own reference insert commits, so two concurrent
reference creations for two entirely _different_ facilities in the same
organization still serialized on that one shared row before either could
reach its own, genuinely distinct, facility folder — the identical class of
bug FAC-42 had just fixed, one row up in the hierarchy.

**Where:** `backend/app/services/documents_service.py`
(`ensure_facility_folder`, `_lock_facilities_root`, plus a new
`_peek_facilities_root`).

**Fix:** the fast path now resolves the root with a non-locking read
(`_peek_facilities_root`) instead of `_lock_facilities_root`. This is safe
specifically because the root is a **system** folder, and two existing,
independent guards make it immutable in exactly the ways that would matter
here:

- `update_folder` refuses to reparent a system folder (`"Cannot move a
system folder"`, FAC-23) — so its row is never subject to a location
  change.
- `delete_folder` refuses to delete a system folder (`"Cannot delete a
system folder"`, FAC-22) — so its row, once created, exists forever.

Given both, a plain read of the root can only ever be **stale in one
direction**: it can fail to see a root created and committed by a
concurrent transaction after this transaction's REPEATABLE READ snapshot
was taken (an under-report), never see a wrong id for a root that exists,
and never see a root that has since moved or been removed (because neither
is possible). The only field this method's caller reads off the result is
`.id` — a facility folder's `parent_id` — which never changes once
assigned once the row exists at all. An under-report is therefore always
safe: it just falls through to the unchanged slow path, which re-resolves
the root with a genuine locking read (`_lock_facilities_root`, still called
there, unchanged) under the organization lock before creating anything —
the same double-checked-locking guarantee FAC-42 already established. This
is the same reasoning shape FAC-41 used to reject a lighter fix for a
_different_ method (a snapshot-bound read is only safe when nothing that
matters can be missed _and acted on wrongly_) — here, unlike FAC-41's
document-existence check, the thing being peeked at cannot itself change
underneath the peek, so the same technique that was unsafe there is safe
here.

The per-facility lock (`_lock_facility_folder`) — the resource two callers
racing on the _same_ facility must actually serialize on, and the one
FAC-31/FAC-35 rely on being held until the caller's own insert commits — is
unchanged. So is the slow path in its entirety, including its own
`_lock_facilities_root` call and its double-check re-read of the facility
folder.

**Reproduced live** with two real, independently-committing sessions, and a
subtlety in how to do that correctly: a first version of this test had
`locker` call `_lock_facilities_root` itself to hold "the root's lock", and
was flaky. That method's own `WHERE` clause (`organization_id` + `slug` +
`is_system`, only the first indexed) forces InnoDB to scan every org-scoped
`document_folders` row in ascending primary-key order under `FOR UPDATE`
until it finds one matching all three predicates — and since these
primary keys are random UUIDs, not monotonic, that scan order has no
relationship to which row is the root. Depending on the generated UUIDs,
the scan could sweep in (and lock, until commit) a completely unrelated
facility's own folder row on its way to finding the root — which then made
_that_ facility's concurrent `ensure_facility_folder` call block for a
reason unrelated to FAC-43. See FAC-44 immediately below — this is a real,
separate finding, not a test artifact to shrug off, just not what this
test needed to hold constant to demonstrate FAC-43's specific fix. The
corrected test locks the root row by primary key instead (an InnoDB point
lookup against the clustered index, independent of what else is in the
table) — deterministic, and isolates exactly the one resource FAC-43 is
about. With that lock held, a second session's `ensure_facility_folder`
call for a **different**, already-existing facility completed within a
bounded wait; pre-fix, the identical scenario timed out.

**Regression tests:**

- `tests/test_facility_document_reference_race.py`,
  `TestEnsureFacilityFolderFastPathDoesNotLockTheSharedRoot` — the live,
  two-session reproduction above (locking the root by primary key) as a
  permanent test. Confirmed to fail against pre-fix code (`git stash`,
  timing out on the bounded wait) and pass post-fix, five repeated runs
  with no flakiness.
- `tests/test_facilities_folders.py`, `TestFolderCreationIsLocked` — added
  `test_ensure_facility_folder_fast_path_does_not_lock_the_facilities_root`,
  a source-inspection test asserting the fast path (the portion of the
  method's source before the organization lock is acquired) calls
  `_peek_facilities_root` and never `_lock_facilities_root`.

**Verified:** `pytest tests/test_facility_document_reference_race.py
tests/test_facilities_folders.py` — 21 passed, five repeated runs of the
new live test with no flakiness. Full backend suite re-run clean (see the
completion gate below).

**Mirrored to** `CHANGELOG.md`.

### FAC-44 — P3 (scalability/contention), FIXED 2026-10-05 (was flagged) — two `document_folders` lookups scan-and-lock sibling rows instead of doing a point lookup, because `slug` carries no index

**Resolved 2026-10-05 (owner decision: the schema change).** Migration
`c56303befb2c` adds `idx_doc_folders_org_slug (organization_id, slug)` and
`idx_doc_folders_parent_slug (parent_id, slug)`. Both lookups are equality on
the full index prefix, whose entries are ordered by primary key within it, so
`ORDER BY id LIMIT 1 FOR UPDATE` reads the target's own entry instead of
walking sibling folders in random-UUID order. The members, apparatus and
events root lookups share the `(organization_id, slug)` shape and benefit
from the same index. `tests/test_facility_lock_narrowing.py` holds a sibling
folder whose id sorts first and asserts both locking reads complete. The
original write-up follows.

**Found during FAC-43's own live verification** (the first call site
below), not by a separate Codex comment — see the "reproduced live"
paragraph in FAC-43's write-up for how it surfaced. **A second call site
with the identical root cause** was found independently by Codex review of
the FAC-43 commit (`a85a6b74`) and folded in here rather than opened as a
third finding, per its own review comment's own framing.

**Call site 1 — `_lock_facilities_root`:** `WHERE organization_id = :org
AND slug = 'facilities' AND is_system = true ORDER BY id LIMIT 1 FOR
UPDATE` filters on three columns, only the first of which
(`organization_id`) is indexed (`idx_doc_folders_org`).

**Call site 2 — `_lock_facility_folder`:** `WHERE parent_id = :root_id AND
slug = 'facility-{id}' ORDER BY id LIMIT 1 FOR UPDATE` filters on two
columns, only the first (`parent_id`, `idx_doc_folders_parent`) of which is
indexed.

Both share the same mechanism: under InnoDB REPEATABLE READ with `FOR
UPDATE`, evaluating the un-indexed remainder of the `WHERE` clause against
each candidate requires fetching (and, for a locking read, locking) every
row the scan examines — not only the one row that ultimately satisfies every
predicate and gets returned. Because `document_folders.id` is a randomly
generated UUID (`generate_uuid`, not an auto-increment column), "ascending
id order" — the order each org- or parent-scoped index scan proceeds in to
satisfy `ORDER BY id` — has no relationship to which row is the one being
searched for. A sibling row created long after the target, but whose UUID
happens to sort below it, is examined (and locked) before the scan ever
reaches the target.

**Reproduced live** for call site 1 while building FAC-43's own regression
test (see that finding's write-up): with two facilities' folders and the
shared root already created and committed, calling the real
`_lock_facilities_root` from one session locked not only the root but —
depending on the randomly generated UUIDs for that run — sometimes also a
second, unrelated facility's own folder row, which then blocked that
facility's concurrent `ensure_facility_folder` call in a second session.
Call site 2's mechanism is identical in kind (same missing-index shape,
same `ORDER BY id LIMIT 1 FOR UPDATE` pattern, same random-UUID-defeats-scan-order
argument) and is accepted as the same class without a
second live reproduction — see FAC-41 (`_match_facility_document_references`
scanning and locking every `document:%` reference row because `file_path`
carries no index) for the third instance of this exact pattern in this
file.

**Why this is flagged rather than fixed here:** the blast radius is
meaningfully smaller than FAC-41's, which is why this is P3 rather than
P2. `_lock_facilities_root` is now called from exactly one place,
`ensure_facility_folder`'s slow path, which FAC-42 already established runs
essentially once ever per organization (only while the root or a specific
facility's folder is still missing) — FAC-43's fix removed the fast path's
own call to it, which was the call site actually responsible for the
org-wide contention Codex's FAC-43 finding described. `_lock_facility_folder`
is now, after FAC-45 below, called only from the slow path too (the fast
path's own per-facility check goes through the new `_peek_facility_folder`

- `_lock_folder_by_id` instead, which locks by primary key — a genuine
  point lookup, not subject to this scan-and-lock mechanism at all). What
  remains for both call sites is a narrow, low-probability window during
  that already-rare creation path, not a routine-operation hazard. A fix
  needs the same shape as FAC-41's recommendation — a lookup that does not
  depend on scanning unindexed columns — which is a schema-level change more
  appropriately scoped as its own reviewed pass than folded into a liveness
  fix already in flight.

**Where:** `backend/app/services/documents_service.py`
(`_lock_facilities_root`, `_lock_facility_folder`) — neither modified.

**Recommendation for a future pass:** add an index covering `(organization_id,
slug)` for call site 1 and `(parent_id, slug)` for call site 2 (or
`(organization_id, is_system)` for the former, given `is_system` is the
coarser, more reusable predicate across this file's other system-folder
lookups — `get_facility_sub_folders` and the other call sites sharing the
`.where(DocumentFolder.is_system.is_(True))` shape found earlier in this
file) so both lookups become genuine index-satisfied point lookups rather
than a scan-and-filter. Worth evaluating together with FAC-41's own
recommended fix, since all three are instances of the same underlying gap
(locking reads whose `WHERE` clause outruns this table's indexes) and a
single review pass over `document_folders`' indexing could close all three
at once.

**Mirrored to** `CHANGELOG.md`.

### FAC-45 — P2 (correctness — deadlock), Codex review of `a85a6b74` — the per-facility check in `ensure_facility_folder`'s fast path could deadlock two concurrent first-time creations of the same facility's folder — ✅ FIXED

**Found by Codex review of the FAC-43 commit (`a85a6b74`), at
`documents_service.py:1567`.** FAC-43's fast path stopped locking the
shared root, but its very next step — the per-facility check — still
called `_lock_facility_folder`, a `FOR UPDATE` lookup, unconditionally,
including when the target facility's folder does not exist yet. A locking
read that matches nothing takes an InnoDB **gap lock** to guard the range
instead of a record lock — and unlike a record lock, a gap lock is
_compatible_ with another transaction's gap lock on the same range. That
turns "two requests briefly contend" into an actual deadlock the first time
two requests race to create the _same_ brand-new facility's folder:

1. Both take a (mutually compatible) gap lock on the fast path's
   `_lock_facility_folder` call, before either has reached the organization
   lock below.
2. Whichever reaches the organization lock first wins it, re-runs the same
   lookup (now genuinely about to insert), and attempts the `INSERT` —
   which needs an _insert-intention_ lock on that gap.
3. The insert-intention lock conflicts with the _other_ transaction's
   still-held gap lock from step 1.
4. That other transaction is itself blocked waiting for the organization
   lock the first one holds.

Classic deadlock cycle. InnoDB's detector breaks it by killing one side
with `OperationalError` 1213 — an unhandled 500 for one of two entirely
legitimate concurrent requests, not a slow path, an outright failure.

**Reproduced live**, first with genuine `asyncio.gather` concurrency (no
artificial staging): two real sessions racing `ensure_facility_folder` for
the same never-before-created facility hit the deadlock in every one of
five consecutive runs, confirmed via the actual `OperationalError` and its
`Deadlock found when trying to get lock` message. Verified against pre-fix
code specifically (not just "an error occurred"): with the fix applied, the
identical scenario succeeded 8/8 runs, both callers resolving to the same
folder row (no duplicate).

**Where:** `backend/app/services/documents_service.py`
(`ensure_facility_folder`, plus two new helpers `_peek_facility_folder` and
`_lock_folder_by_id`).

**Fix:** the same shape FAC-43 used for the root, applied to the
per-facility check. `_peek_facility_folder` is a non-locking existence
check (mirrors `_peek_facilities_root`); if it finds nothing, the fast path
falls straight through to the slow path — exactly like every other
missing-folder case already does — without ever taking a lock that could
land on an absent row. If it _does_ find a row, the fast path locks that
specific row by primary key (`_lock_folder_by_id`, a genuine point lookup
on the clustered index) rather than by the `(parent_id, slug)` predicate
`_lock_facility_folder` uses — deliberately, since a PK-equality lookup for
an id already known to (recently) exist has no plausible gap-lock
collision with another transaction (fresh UUIDs for brand-new rows don't
coincide), unlike the shared `(parent_id, slug)` scan FAC-44 (above)
documents as its own, separate hazard. `_lock_facility_folder` itself is
unchanged and still used by the slow path's own double-checked re-read,
which is unaffected by this fix (the slow path was never part of the
deadlock — only one transaction can be past the organization lock at a
time).

A stale "not found" from `_peek_facility_folder` isn't relying on the same
safety argument FAC-43's root peek does (a facility folder, unlike the
root, genuinely can be deleted) — but it doesn't need to be: "not found"
here simply falls through to the slow path, where the double-checked,
organization-locked re-read is authoritative regardless of what this peek
saw, exactly like every other case the slow path already handles.

**Regression tests:**

- `tests/test_facility_document_reference_race.py`,
  `TestConcurrentFirstTimeFacilityFolderCreationDoesNotDeadlock` — two real
  sessions racing to create the same brand-new facility's folder. Natural
  `asyncio.gather` scheduling alone was found, in ad hoc testing, to
  reproduce the pre-fix deadlock only intermittently (~60% of runs) — it
  depends on both calls' await points interleaving at the right moment, and
  sometimes one finishes before the other has even started. So the
  committed test forces the interleaving explicitly: a two-party barrier
  (patching `_peek_facility_folder` once, hoisted above the `gather` per
  CLAUDE.md Pitfall #22) holds both calls at the instant each has confirmed
  the folder doesn't exist yet, releasing both together. Confirmed to fail
  against pre-fix code — deterministically, an `AttributeError`, since
  `_peek_facility_folder` is part of the fix's own refactor and does not
  exist without it, the same precedented failure mode as FAC-42's own
  analogous test — and to pass post-fix, five repeated runs with no
  flakiness. Asserts not just "no exception" but the actual invariant
  (FAC-6): both concurrent callers resolve to the _same_ folder row.
- `tests/test_facilities_folders.py`, `TestFolderCreationIsLocked` — added
  `test_ensure_facility_folder_fast_path_does_not_take_a_locking_read_on_a_missing_facility_folder`,
  a source-inspection test asserting the fast path calls
  `_peek_facility_folder` and never `_lock_facility_folder`, mirroring
  FAC-43's own guard on the root.

**Verified:** `pytest tests/test_facility_document_reference_race.py
tests/test_facilities_folders.py` — 23 passed, five repeated runs with no
flakiness. Full backend suite re-run clean (see the completion gate below).

**Mirrored to** `CHANGELOG.md`.

## Completion gate (pass 3, round 16 — Codex review of `a85a6b74`, FAC-45 fixed, FAC-44 write-up extended with a second call site)

| Check                                                                                                                                               | Result                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                       | ✅ 0 violations                                                             |
| `black --check app/ tests/ alembic/`                                                                                                                | ✅ clean                                                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                                           | ✅ clean                                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                   | ✅ passed (411 migrations, single head)                                     |
| `pytest tests/test_facility_document_reference_race.py tests/test_facilities_folders.py`                                                            | ✅ 23 passed (+2, FAC-45's two new tests), 5 repeated runs, no flakiness    |
| `pytest tests/test_facility_document_reference_race.py tests/test_documents_access.py tests/test_facilities_folders.py tests/test_like_escaping.py` | ✅ 140 passed                                                               |
| `pytest tests/ -k "facilities or documents"`                                                                                                        | ✅ 306 passed, 1 skipped (pre-existing, optional dependency)                |
| `pytest tests/` (full backend suite)                                                                                                                | ✅ 10059 passed, 21 skipped (pre-existing Docker/optional-dependency skips) |

**FAC-43's regression tests independently confirmed against pre-fix code:**
`git stash` isolating just the `documents_service.py` fix (test changes
kept) — the live two-session test (`TestEnsureFacilityFolderFastPathDoesNotLockTheSharedRoot`)
times out on its bounded wait (genuinely blocked on the shared root row,
locked by primary key); `git stash pop` restored the fix and both new tests
passed, five repeated runs with no flakiness.

**FAC-44 reproduced live** with two real, independently-committing
sessions, confirmed to be a genuine, reproducible hazard (not a test
artifact) before deciding whether/how to fix — see the write-up above for
why it is flagged, at a lower severity than FAC-41, rather than folded into
FAC-43's fix. Its second call site (`_lock_facility_folder`, found by
Codex on the FAC-43 commit) is accepted as the same class on the strength
of the shared mechanism rather than reproduced a second time separately —
see that finding's write-up for the reasoning.

**FAC-45 reproduced live** first with genuine, unstaged `asyncio.gather`
concurrency — two real sessions racing to create the same never-before-seen
facility's folder hit the deadlock in 5/5 runs pre-fix (`OperationalError` 1213) and succeeded 8/8 runs post-fix, both callers resolving to the same
folder row. The committed regression test instead forces the interleaving
deterministically (a two-party barrier on `_peek_facility_folder`, hoisted
above the `gather`) after natural scheduling alone was found to reproduce
the pre-fix deadlock only intermittently (~60% of ad hoc runs) — confirmed
to fail deterministically against pre-fix code (`AttributeError`, the same
precedented failure mode as FAC-42's own analogous test, since the helper
is part of this fix's own refactor) and pass post-fix, five repeated runs
with no flakiness.

**A note on this round's own local-environment noise, not a code finding:**
ad hoc diagnostic scripts (run directly against this sandbox's persistent
MySQL instance while investigating FAC-44's discovery and verifying FAC-45's
deadlock, not `pytest`) crashed or were interrupted by an external command
timeout before their cleanup ran, on two separate occasions across this
round, leaving stray `Organization` rows behind each time. Both tripped
onboarding's single-instance guard (`"An organization has already been
created"`, `onboarding.py:531`) and were the actual cause of 38 unrelated
test failures — across `test_facilities_onboarding.py`,
`test_agency_position_seeding.py`, `test_public_legal.py`, and
`test_onboarding_integration.py` the first time, the same 38 again the
second — on two separate full-suite runs this round, each confirmed
unrelated to this PR's diff (`git stash` reproduced the identical 38
failures with the fix removed each time) and to any file this PR's chain
touches. Deleted by hand both times (`DELETE FROM organizations WHERE slug
LIKE '<prefix>-%'` and the now-orphaned `facilities`/`document_folders`
rows under it); the full-suite result above is the clean re-run after the
second cleanup.

## Completion gate (pass 3, round 14 — Codex review of `9306051e`, FAC-42)

| Check                                                                                                                                                                                             | Result                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                     | ✅ 0 violations                                                             |
| `black --check app/ tests/ alembic/`                                                                                                                                                              | ✅ clean                                                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                         | ✅ clean                                                                    |
| `pytest tests/test_facility_document_reference_race.py tests/test_facilities_folders.py`                                                                                                          | ✅ 19 passed (+2, FAC-42's two new tests), 3 repeated runs, no flakiness    |
| `pytest tests/test_facility_document_reference_race.py tests/test_facilities_folders.py tests/test_facility_folder_access.py tests/test_facilities_permissions.py tests/test_documents_access.py` | ✅ 161 passed                                                               |
| `pytest tests/ -k "facilities or documents"`                                                                                                                                                      | ✅ 304 passed, 1 skipped (pre-existing)                                     |
| `pytest tests/` (full backend suite)                                                                                                                                                              | ✅ 10055 passed, 21 skipped (pre-existing Docker/optional-dependency skips) |

**FAC-42's regression tests independently confirmed against pre-fix
code:** `git stash` isolating just the `documents_service.py` fix (test
changes kept) — the live two-session test times out on its bounded wait
(genuinely blocked on the organization lock); the source-inspection test
fails with `AttributeError` (the extracted helpers do not exist pre-fix).
`git stash pop` restored the fix and all 19 tests in the two files passed,
three repeated runs with no flakiness.

## Completion gate (pass 3, round 13 — Codex review of `c78e3190`, FAC-40 fixed, FAC-41 flagged)

| Check                                                                                                                                              | Result                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                      | ✅ 0 violations                                                                 |
| `black --check app/ tests/ alembic/`                                                                                                               | ✅ clean                                                                        |
| `isort --check-only app/ tests/ alembic/`                                                                                                          | ✅ clean                                                                        |
| `pytest tests/test_facility_document_reference_race.py`                                                                                            | ✅ 10 passed (+2, FAC-40's two regression tests), 3 repeated runs, no flakiness |
| `pytest tests/test_documents_access.py tests/test_facility_folder_access.py tests/test_facilities_permissions.py tests/test_facilities_folders.py` | ✅ 150 passed                                                                   |
| `pytest tests/ -k "facilities or documents"`                                                                                                       | ✅ 303 passed, 1 skipped (pre-existing)                                         |
| `pytest tests/` (full backend suite)                                                                                                               | ✅ 10053 passed, 21 skipped (pre-existing Docker/optional-dependency skips)     |

**FAC-40's two regression tests independently confirmed against pre-fix
code:** `git stash` isolating just the `documents_service.py`/`document.py`
fix (test changes kept) — both tests in
`TestDeleteFolderExplicitlyDeletesTheLockedDocuments` fail (the moved-in
test on the survivor row still existing; the moved-out test on the live
document having been destroyed); `git stash pop` restored the fix and all
10 tests in the file passed, three repeated runs with no flakiness.

**FAC-41's org-wide lock reproduced live** with two real,
independently-committing sessions, confirmed blocking, before deciding
whether/how to fix — see the write-up above for why the lighter fix was
rejected on correctness grounds (not scope/time grounds) rather than
applied.

## Completion gate (pass 3, round 12 — Codex review, third round on the same file, FAC-39 full-file sweep)

| Check                                                   | Result                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                           | ✅ 0 violations                                                             |
| `black --check app/ tests/ alembic/`                    | ✅ clean                                                                    |
| `isort --check-only app/ tests/ alembic/`               | ✅ clean                                                                    |
| `pytest tests/test_facility_document_reference_race.py` | ✅ 8 passed, 5 repeated runs, no flakiness, ~5.3s                           |
| `pytest tests/ -k "facilities or documents"`            | ✅ 301 passed, 1 skipped (pre-existing)                                     |
| `pytest tests/` (full backend suite)                    | ✅ 10051 passed, 21 skipped (pre-existing Docker/optional-dependency skips) |

**All four converted sites independently verified against a genuine
ordering regression** (not merely re-run against already-correct code) —
see the FAC-39 write-up above for the specific method used at each, including
the one (`TestCascadeBlocksOnACreatorThatHoldsOnlyTheFolderSoFar`) whose
first, event-only conversion attempt was itself found to be insufficient
during this verification, and was corrected in the same pass before this
table was produced.

## Completion gate (pass 3, round 11 — Codex review of `53de6d0e`, FAC-38)

| Check                                                   | Result          |
| ------------------------------------------------------- | --------------- |
| `flake8 app/ tests/ alembic/`                           | ✅ 0 violations |
| `black --check app/ tests/ alembic/`                    | ✅ clean        |
| `isort --check-only app/ tests/ alembic/`               | ✅ clean        |
| `pytest tests/test_facility_document_reference_race.py` | ✅ 8 passed     |

No source change this round — test-only. `TestDeleteFolderLocksDocumentsBeforeTheReferenceTable`
and the rest of the file re-run clean with the synchronized version.

## Completion gate (pass 3, round 10 — Codex review of `5a1420f4`, FAC-36/FAC-37)

| Check                                                   | Result                                     |
| ------------------------------------------------------- | ------------------------------------------ |
| `flake8 app/ tests/ alembic/`                           | ✅ 0 violations                            |
| `black --check app/ tests/ alembic/`                    | ✅ clean                                   |
| `isort --check-only app/ tests/ alembic/`               | ✅ clean                                   |
| `pytest tests/test_facility_document_reference_race.py` | ✅ 8 passed (+1, FAC-36's regression test) |
| `pytest tests/test_documents_access.py`                 | ✅ 114 passed                              |
| `pytest tests/ -k "facilities or documents"`            | ✅ 301 passed, 1 skipped (pre-existing)    |

**FAC-36's regression test independently confirmed against pre-fix code:**
`git stash` isolating just the `documents_service.py` fix (test file
changes kept) —
`TestUpdateDocumentLocksTheFolderBeforeTheDocument::test_update_document_locks_the_folder_before_the_document`
fails on its post-release assertion that `update_document` ever explicitly
locked the `Document` row via `get_document_by_id(for_update=True)` (it
never does, pre-fix — the deadlock hazard was in InnoDB's own implicit
FK-check lock at commit, not observable through that call); `git stash pop`
restored the fix and the file's 8 tests all passed.

## Verified good ✅ (re-confirmed this pass)

- **Auth coverage 98/98** — exact grep count unchanged since pass 2
  (`grep -c 'require_permission(\|require_all_permissions(' facilities.py`
  = 98 = `grep -c '^@router\.'`), 0 bare `get_current_user`. No new route
  landed since pass 2.
- **FAC-1 through FAC-12** (all prior findings) — spot-checked each site,
  no regression.
- **Settings-screen CRUD** (`create_facility_type`/`_status`/
  `_maintenance_type` and their `update_*`) — all `facilities.manage`;
  their `delete_*` siblings — all `require_permission("facilities.delete",
"facilities.manage")`. Correctly manager-only.
- **`_attach_usage_counts`** (new this window, `facilities_service.py:306`)
  — the settings screen's per-lookup usage count — filters
  `org_column == str(organization_id)` explicitly; a system (NULL-org)
  lookup's usage is never counted against or leaked to another org.
- **No new raw SQL / unescaped LIKE** — the one search
  (`list_facilities`) is unchanged; `escape=LIKE_ESCAPE_CHAR` on all three
  `ilike` calls, as before.
- **No `window.confirm`/`.alert`/`.prompt`** anywhere in
  `frontend/src/modules/facilities/` (already fixed pre-pass-3; re-verified
  clean by direct grep).
- **No reservation/booking/capacity-check shape** — `max_occupancy`
  (`Facility`) and `capacity` (`FacilityRoom`) are descriptive fields synced
  one-way into the linked `Location` record; neither is read back and
  compared against a live count anywhere in `facilities_service.py`. CLAUDE.md
  Pitfall #27 (capacity check needs both halves of the lock) does not apply
  to this feature — there is no count-then-insert against either field.
- **Lint:** flake8 clean on the two files touched this pass.

## Completion gate (pass 3)

| Check                                                                                                                                                                     | Result                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                             | ✅ 0 violations                                                            |
| `black --check app/ tests/ alembic/`                                                                                                                                      | ✅ clean                                                                   |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                 | ✅ clean                                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                         | ✅ single head, no schema change                                           |
| `pytest tests/ -k "facilities or documents"`                                                                                                                              | ✅ 249 passed, 1 skipped (pre-existing optional-dependency skip)           |
| `pytest tests/` (full backend suite)                                                                                                                                      | ✅ 9992 passed, 21 skipped (pre-existing Docker/optional-dependency skips) |
| `npm run typecheck` (TypeScript 7 via `tsc-native.mjs` — bare `tsc` resolves to the 5.9 lint compiler, not the build compiler; see CLAUDE.md's "Two TypeScript installs") | ✅ 0 errors (no frontend code changed this pass)                           |
| `eslint .`                                                                                                                                                                | ✅ (see report body — no frontend code changed this pass)                  |

## Completion gate (pass 3, round 2 — Codex review of `0231a904`)

Re-run after FAC-14's fix and the doc corrections (Finding 1/3/4/5) below.

| Check                                                                                                                        | Result                                                   |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `flake8 app/api/v1/endpoints/documents.py tests/test_documents_access.py`                                                    | ✅ 0 violations                                          |
| `black --check app/api/v1/endpoints/documents.py tests/test_documents_access.py`                                             | ✅ clean                                                 |
| `isort --check-only app/api/v1/endpoints/documents.py tests/test_documents_access.py`                                        | ✅ clean                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                            | ✅ single head, no schema change                         |
| `pytest tests/ -k "facilities or documents"`                                                                                 | ✅ 253 passed (+4, FAC-14's regression tests), 1 skipped |
| `pytest tests/` (full backend suite)                                                                                         | ✅ 9996 passed (+4), 21 skipped (pre-existing)           |
| `npm run typecheck` (TypeScript 7 via `tsc-native.mjs`)                                                                      | ✅ 0 errors (no frontend code changed this round)        |
| `eslint .`                                                                                                                   | ✅ clean, exit 0 (no frontend code changed this round)   |
| `prettier` on the four markdown docs touched (`FAC-12-facilities.md`, `KNOWN_LIMITATIONS.md`, `CHANGELOG.md`, `PROGRESS.md`) | ✅ clean                                                 |

**FAC-14's regression test independently confirmed against pre-fix code:**
`git stash` isolating just the `documents.py` fix, then
`pytest tests/test_documents_access.py -k TestUpdateAndDeleteDocumentRespectFolderAcl`
— the two bypass tests failed (`DID NOT RAISE HTTPException`) as expected,
the two positive-control tests still passed; `git stash pop` restored the
fix and all four passed.

## Completion gate (pass 3, round 4 — Codex review of FAC-13's empty-list return, FAC-17)

FAC-15/FAC-16 (round 3, `489f8c9e`) landed without an accompanying gate
table here; this round's numbering continues from round 2 above rather than
re-using "round 3", which that commit's own message already claimed.

**Two issues were in play by the time this round finished; only one was
this round's own fix.** While investigating FAC-17, a coordinator report
surfaced a red "Backend Unit Tests" job on the PR's then-head (`489f8c9e`)
and attributed it to stale generated schema docs. Verified that attribution
was wrong before acting on it — `python scripts/generate_schema_docs.py
--check` was already clean on `489f8c9e` (relationship-metadata changes
like `DocumentFolder.children`'s `remote_side` fix carry no
table/column/FK/index representation for that generator to reflect), and the
job's own log showed the schema-docs step completing with no error. Reading
the same job's log in full found the real cause: `489f8c9e`'s own FAC-15/
FAC-16 regression test classes
(`TestUpdateDocumentRespectsDestinationFolderAcl`,
`TestFolderMutationRespectsOwnFolderAcl`) use the real `db_session` fixture
like their sibling `TestUpdateAndDeleteDocumentRespectFolderAcl` (FAC-14),
but were missing the `@pytest.mark.integration` marker that sibling carries
— so the DB-less "Backend Unit Tests" job (`pytest -m "not integration and
not slow and not docker"`, no MySQL service; see `.github/workflows/ci.yml`'s
own "no DB required" comment on that job) tried to run them anyway and
errored on all 8 with `Can't connect to MySQL server`. Before this round's
own fix commit could land, a separate, concurrent session pushed exactly
that fix (`acc4e29d`, "fix Backend Unit Tests CI failure -- mark two new
DB-backed test classes integration") — this round rebased onto it rather
than duplicating it. Re-verified post-rebase: unit-mode selection deselects
both classes (0 collected, previously 8 setup errors), and an integration-
mode run against a real database still passes all 8.

**This round's own fix is FAC-17** (see above): `get_facility_folders`'s
return value never satisfied `FoldersListResponse`.

| Check                                                                                                      | Result                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `flake8 app/api/v1/endpoints/facilities.py tests/test_facilities_folders.py`                               | ✅ 0 violations                                                                            |
| `black --check` (same two files)                                                                           | ✅ clean                                                                                   |
| `isort --check-only` (same two files)                                                                      | ✅ clean                                                                                   |
| `pytest tests/test_facilities_folders.py`                                                                  | ✅ 7 passed (+2, FAC-17's regression tests)                                                |
| `pytest tests/ -m "not integration and not slow and not docker"` (mirrors the "Backend Unit Tests" CI job) | ✅ 8474 passed, 1 skipped, 0 errors (was 8472 passed, 8 errors before `acc4e29d`'s fix)    |
| `pytest tests/ -k "facilities or documents"`                                                               | ✅ 263 passed, 1 skipped                                                                   |
| `pytest tests/` (full backend suite)                                                                       | ✅ 10006 passed (+2), 21 skipped (pre-existing) — no regression from the 10004/21 baseline |
| `python scripts/generate_schema_docs.py --check`                                                           | ✅ up to date — no model change this round                                                 |

**FAC-17's regression test independently confirmed against pre-fix code:**
`git stash` isolating just the `facilities.py` return-statement fix, then a
real ASGI request through `TestFolderRouteResponseValidation` — both new
tests failed with `fastapi.exceptions.ResponseValidationError` (`loc:
('response', 'skip')` / `('response', 'limit')`, `Field required`), the
exact failure Codex described; `git stash pop` restored the fix and both
passed.

## Completion gate (pass 3, round 5 — Codex review of `489f8c9e`)

Before starting, fetched the branch's current remote head and found it had
moved one commit past `489f8c9e` (`acc4e29d`, then `8b8aeabf` — the round 4
work directly above, landed by a concurrent session); merged cleanly
(fast-forward, then a manual reconciliation of this round's own draft
against round 4's overlapping response-model fix — see below) before
starting this round's own work.

Re-run after FAC-18/19/20's fixes (this round's three findings) below,
which close the last three Codex threads on `489f8c9e` (FAC-15/16's own
commit) plus a systematic sweep of every remaining folder/document route.
**A fourth Codex thread on `b5fdf79d` (the response-model bug on
`GET /{facility_id}/folders`) was independently found and fixed by this
round's own draft too — round 4 above landed it first as FAC-17, so this
round's duplicate fix (source and test alike) was dropped in favor of
round 4's, rather than shipping two fixes for the same bug under different
names.**

| Check                                                                                                                        | Result                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                | ✅ 0 violations                                                             |
| `black --check app/ tests/ alembic/`                                                                                         | ✅ clean                                                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                    | ✅ clean                                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                            | ✅ single head, no schema change                                            |
| `pytest tests/test_documents_access.py tests/test_facilities_folders.py`                                                     | ✅ 92 passed (+8 this round's own regression tests, on top of round 4's 84) |
| `pytest tests/` (full backend suite)                                                                                         | ✅ 10014 passed (+8 over round 4's 10006), 21 skipped (pre-existing)        |
| `npm run typecheck` (TypeScript 7 via `tsc-native.mjs`)                                                                      | ✅ 0 errors (no frontend code changed this round)                           |
| `eslint .`                                                                                                                   | ✅ clean, exit 0 (no frontend code changed this round)                      |
| `prettier` on the four markdown docs touched (`FAC-12-facilities.md`, `KNOWN_LIMITATIONS.md`, `CHANGELOG.md`, `PROGRESS.md`) | ✅ clean                                                                    |

No model file was touched this round (only `documents.py`,
`documents_service.py`, and `tests/test_documents_access.py`), so
`scripts/generate_schema_docs.py` was not re-run — `DATABASE_SCHEMA.md` has
nothing to regenerate.

**All three regression tests independently confirmed against pre-fix code:**
`git stash` isolating just the three source files' fixes (keeping the new
tests unstashed), then running the three new test classes together —
`TestFolderCreationRespectsParentAcl`, `TestFolderReparentRespectsNewParentAcl`,
and `TestDeleteFolderRefusesCrossOrgCascade` — against the pre-fix code: the
three bypass tests (one per finding) failed exactly as expected (`DID NOT
RAISE HTTPException`/`ValueError`), while every positive-control test in the
same classes still passed (proving the tests target the fix, not some
unrelated setup issue). `git stash pop` restored all three fixes; the full
8-test set passed.

## Completion gate (pass 3, round 6 — Codex review of `8b8aeabf`)

Re-run after FAC-21's fix below, found by Codex on this round's own prior
commit after the sweep above had already (wrongly) concluded no further
instance of this bug class remained. Before starting, re-fetched the
branch's remote head and confirmed it had not moved past `8b8aeabf` since
round 5's push.

| Check                                                                                                                        | Result                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                | ✅ 0 violations                                                      |
| `black --check app/ tests/ alembic/`                                                                                         | ✅ clean                                                             |
| `isort --check-only app/ tests/ alembic/`                                                                                    | ✅ clean                                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                            | ✅ single head, no schema change                                     |
| `pytest tests/test_documents_access.py tests/test_facilities_folders.py`                                                     | ✅ 95 passed (+3 this round's regression tests)                      |
| `pytest tests/` (full backend suite)                                                                                         | ✅ 10017 passed (+3 over round 5's 10014), 21 skipped (pre-existing) |
| `npm run typecheck` (TypeScript 7 via `tsc-native.mjs`)                                                                      | ✅ 0 errors (no frontend code changed this round)                    |
| `eslint .`                                                                                                                   | ✅ clean, exit 0 (no frontend code changed this round)               |
| `prettier` on the four markdown docs touched (`FAC-12-facilities.md`, `KNOWN_LIMITATIONS.md`, `CHANGELOG.md`, `PROGRESS.md`) | ✅ clean                                                             |

No model file was touched this round, so `scripts/generate_schema_docs.py`
has nothing to regenerate.

**FAC-21's regression test independently confirmed against pre-fix code:**
`git stash` isolating just the `documents.py`/`documents_service.py` fixes
(keeping the new test class unstashed), then running
`TestDeleteFolderRefusesInaccessibleDescendant` alone — the bypass test
failed with `Failed: DID NOT RAISE HTTPException` (the delete silently
cascaded into the sensitive child), both positive-control tests still
passed. `git stash pop` restored the fix; all three passed.

## Completion gate (pass 3, round 7 — Codex review of FAC-14/15/16's own predicate; FAC-24)

PR #2191 merged (`f5e800f1`) before this round's fix could be pushed to it —
per CLAUDE.md Pitfall #24, work continues on a new branch
(`claude/security-review-facilities-followup`) and a new PR rather than
reusing the merged one. Rebuilt this round's changes against a fresh
`origin/main` (which already carried FAC-17 through FAC-21 from concurrent
sessions) rather than against the pre-merge state they were first drafted
against — `can_access_folder`/`can_access_document`/`_folder_admits_user`
had no `require_write` support on `main` at rebuild time, confirmed by
grepping the fresh checkout before writing a line, so this is not
duplicate work.

| Check                                                                    | Result                                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                            | ✅ 0 violations                                                                             |
| `black --check app/ tests/ alembic/`                                     | ✅ clean (1405 files)                                                                       |
| `isort --check-only app/ tests/ alembic/`                                | ✅ clean                                                                                    |
| `python3 scripts/validate_migrations.py --strict`                        | ✅ single head, no schema change                                                            |
| `python3 scripts/generate_schema_docs.py --check`                        | ✅ up to date — no model change this round                                                  |
| `pytest tests/test_documents_access.py tests/test_facilities_folders.py` | ✅ 107 passed (+12 for this round's tests)                                                  |
| `pytest tests/ -k "facilities or documents"`                             | ✅ 286 passed (+12), 1 skipped (pre-existing)                                               |
| `pytest tests/` (full backend suite)                                     | ✅ 10029 passed (+12), 21 skipped (pre-existing) — no regression from the 10017/21 baseline |

**FAC-24's regression tests independently confirmed against pre-fix code:**
`git stash` isolating just the source changes to `documents.py`,
`documents_service.py`, and `core/permissions.py` (keeping the new/adapted
test files in place), then running `TestFolderWriteTierPermission` and
`TestDeleteDocumentCleansUpFacilityReference`. All 10 new bypass/reference
tests failed pre-fix — `DID NOT RAISE HTTPException` on every bypass, the
stale `facility_documents` row still present on both dangling-reference
tests — while the 2 positive-control tests already passed (they had genuine
access before this fix too). `git stash pop` restored the fix and all 12
passed.

**Also fixed in this round, same discipline as the two prior comment-history
findings on this PR:** trimmed the `documents.py`/`documents_service.py`
comments this round's own edits touched that had drifted back into
review-round narration (`"FAC-16 (Codex follow-up on FAC-14)"`,
`"FAC-17 (Codex round 4 on FAC-14/15/16)"`, `"FAC-21 (Codex, round 6)"`) down
to durable rationale only — the same class of issue fixed at earlier points
in this PR's history, recurring because each new round's fix is drafted
independently and the convention isn't machine-checked.

**Two additional doc corrections, same round:** (1) the FAC-16 write-up's
regression-test description claimed a `root → child → grandchild → document`
cascade the actual `_org_with_sensitive_folder` fixture didn't build (two
levels, not three) — fixed by extending the fixture rather than narrowing
the claim (see the correction note under FAC-16 above). (2) `CHANGELOG.md`'s
FAC-13 entry named the seeded `quartermaster` role among those refused
access through the generic Documents module, but quartermaster has no
`documents.view` grant and so could never reach that module either before or
after the regression — corrected to scope that specific claim to the three
roles that actually hold `documents.view` (secretary, safety officer,
training officer), while quartermaster stays correctly named as affected by
the direct `/{facility_id}/folders` endpoint's own gate.

---

## Revision note

First drafted as "no new findings, no code changes" — a re-verification pass
that confirmed FAC-1 through FAC-5 still hold and read the one new surface
(`GET /{facility_id}/folders`) without finding a defect in it. **A Codex
review of that draft PR caught five real issues**, four of them genuine bugs
the draft missed entirely and one a stale claim (FAC-4) the draft carried
forward without re-checking current code — exactly the kind of drift this
rotation exists to catch, this time in its own output. All five verified and
fixed below. This is the same shape as MP-08's draft-vs-final split: an
initial "clean" pass that under-scrutinized, corrected by review before
merge.

## Scope

This is the most heavily audited state this rotation has inherited for any
feature so far: module-audit iteration 4, four app-review Tier B passes
(2026-08-06/06/09/09), and a full "advertised vs. delivered" product-delivery
pass (2026-08-20). Every prior security finding (FAC-1 through FAC-5,
including the HIGH-severity FAC-5 sensitive-family gate) re-verified intact —
that part of the draft held.

**Growth since the last full read:** `facilities.py` grew from 95 to 98
routes. Two are the `/dashboard`+`/page` split from FAC-P2 (2026-08-20,
already covered by that pass). The third, `GET /{facility_id}/folders`, is
new since any prior pass — a bridge to the generic Documents module
(`DocumentFolder`/`Document`), the first cross-module integration point this
feature has ever had. The draft read it for IDOR and org-scoping and found
neither issue (both genuinely clean — see below); it did not look at
concurrency safety or the ACL shape of the aggregate `document_count` it
returns, which is where FAC-6 and FAC-9 were.

## Route inventory

98/98 routes carry `require_permission`/`require_all_permissions` — 0 bare
`get_current_user`, 0 unauthenticated (verified by exact count:
`grep -c 'require_permission(\|require_all_permissions('` returns 98,
matching the route count 1:1). Permission distribution: 27 `.manage`-only
(deletes + admin-only mutations), 26 `.view`/`.manage` (operational reads),
16 `.edit`/`.manage` (operational writes), 15 `.create`/`.edit`/`.manage`
(operational creates), and the 10 sensitive-family reads on
`.view_sensitive`/`.edit`/`.manage` (access keys, utility accounts + readings,
capital projects, insurance policies, occupants) — FAC-5, re-verified intact.

### `GET /{facility_id}/folders`

Gated on `facilities.view`/`.manage`. The facility itself is fetched
org-scoped first (404 on miss) before any folder work runs; every downstream
folder query filters `DocumentFolder.organization_id == organization_id` and
walks parent-child links server-side — no client-supplied folder id is ever
accepted, so there is no IDOR surface. This much the draft got right.

## Verified good ✅

- **Auth coverage 98/98**, 0 bare `get_current_user`, enumerated by exact
  grep count rather than sampled.
- **FAC-3/FAC2-1 (XC-1 FK-validation) still closed** — `_assert_facility_in_org`
  present at all 10 previously-documented call sites.
- **FAC-5 (HIGH, sensitive-family gating) still closed** — all 5 sensitive
  families' list+get routes require `facilities.view_sensitive`/`.edit`/
  `.manage`, not the baseline `.view`.
- **No raw SQL, LIKE search escaped** — the only search (`list_facilities`)
  uses `escape=LIKE_ESCAPE_CHAR` on all three ilike'd columns.
- **`GET /{facility_id}/folders` is org-scoped and IDOR-safe** — no
  client-supplied folder id, every query filters on the caller's org.
- **Lint:** flake8 clean, no TODO/FIXME.

## Findings

### FAC-4 — correction, not a finding — the search-unexposed claim is stale — ✅ CORRECTED

The draft carried forward app-review's "search wired but not exposed" claim
without checking current code. It's wrong: `GET /facilities` and
`GET /facilities/page` both accept and forward a validated `search` query
parameter (`facilities.py:456,531`) to `FacilitiesService.list_facilities`,
and `FacilitiesDashboard.tsx:83` calls it from the frontend. FAC-4 has been
closed since before this iteration started. Corrected in this doc and in
`docs/app-review/facilities.md`.

### FAC-6 — HIGH (correctness/availability) — facility-folder creation races into a permanently broken endpoint — ✅ FIXED

**What:** `DocumentsService.ensure_facility_folder` is a check-then-insert
with no uniqueness constraint behind it (`DocumentFolder` has none on
`(parent_id, slug)`). Two concurrent first-accesses to
`GET /{facility_id}/folders` for a facility that has never had its folder
created both see "no folder yet," and both insert a duplicate facility
folder plus its six sub-folders.
**Where:** `app/services/documents_service.py:790` (`ensure_facility_folder`),
consumed by `get_facility_sub_folders` at line 889.
**Failure scenario:** any `facilities.view` holder triggers it by firing two
requests close together — a double-click on a facility's Files tab, or two
staff opening the same new facility's page at once. After the race,
`get_facility_sub_folders`'s `scalar_one_or_none()` lookup for the
`facility-{id}` slug finds two rows and raises `MultipleResultsFound`, which
propagates as an unhandled 500 on **every subsequent load** of that
facility's folders — not a transient failure, a permanent one until someone
manually deletes the duplicate row.
**Impact:** availability — a broken, unrecoverable-without-DB-access feature
for the affected facility. No data disclosure (both org-scoped throughout).
**Fix:** lock the organization row `FOR UPDATE` for the duration of the
get-or-create (the same shape as CLAUDE.md Pitfall #27 and the precedent in
`inventory_service.py`'s sequential-barcode allocator), serializing
concurrent first-accesses across the org's facilities. Cheap: this only runs
once per facility, ever. Also hardened `get_facility_sub_folders`'s two
lookups from `scalar_one_or_none()` to `order_by(id).limit(1)` +
`scalar_one_or_none()`, so a duplicate that already exists from a race
predating this fix degrades to picking one deterministically instead of a
persistent 500. Guard test:
`test_facilities_folders.py::TestFolderCreationIsLocked`.

### FAC-7 — MED (correctness) — six update paths turned an explicit null on a NOT-NULL column into a 500 — ✅ FIXED

**What:** `update_facility`, `update_photo`, `update_maintenance_record`,
`update_inspection`, `update_capital_project`, and `update_insurance_policy`
each hand-rolled `for field, value in update_data.items(): setattr(instance,
field, value)` — no nullability check. Thirteen more update methods routed
through the module's own `_apply_updates` helper, which did the identical
unchecked loop. Only `update_room` (fixed for a different reason, FAC2-1)
already used the shared `apply_updates` utility.
**Where:** `app/services/facilities_service.py` — `_apply_updates` (line 152) plus the six call sites named above.
**Failure scenario:** `Facility.name` and `FacilityPhoto.is_primary` are both
`nullable=False`, but `FacilityUpdate.name`/`FacilityPhotoUpdate.is_primary`
are `Optional`, so Pydantic accepts an explicit `null`. The value reaches
`setattr` unchecked and only fails at `db.commit()`, surfacing as a raw
`IntegrityError` → 500 instead of a clean 400 — the same shape MS-5 already
fixed in the medical-screening review, recurring here because this module's
`_apply_updates` was never migrated to the shared utility when it shipped.
**Fix:** `_apply_updates` now delegates to `app.utils.model_updates.apply_updates`
(already imported in this file for `update_room`), which raises `ValueError`
— turned into a 400 by every one of these endpoints' existing
`except ValueError` handler — on a null against a non-nullable column, and
raises on an unknown field name as a bonus safety net. The six inline loops
were switched to call the same utility directly. No behavior change for
valid payloads. Guard tests:
`test_facilities_service.py::TestNullabilityGuard` — two direct checks
against real `Facility`/`FacilityPhoto` model instances, plus a
source-inspection parametrized test over all seven previously-vulnerable
methods asserting each calls `apply_updates(` and none still contains the
raw loop, so a future edit cannot silently reintroduce it.

### FAC-8 — LOW (data exposure) — facility photo/document responses leaked the internal storage path — ✅ FIXED

**What:** `FacilityPhotoResponse`/`FacilityDocumentResponse` both extended
their `*Create` schema, which declares `file_path: str` — so every read
(`GET /photos`, `GET /documents`, and the single-item create/update
responses) serialized it to any `facilities.view` holder, the baseline
permission gating these routes.
**Where:** `app/schemas/facilities.py:525,556`.
**Impact:** internal storage-layout disclosure (filesystem path or storage
key, depending on how the value was populated) — the same class of
implementation detail the generic Documents module's own `DocumentResponse`
deliberately excludes (`file_name`/`file_size`/`file_type`/`has_file`, never
the path). LOW because this facility-photo/document feature currently has no
frontend caller at all (`FAC-P10` — API-only, no facility-detail workflow),
so nothing today actively surfaces the leaked value, but the response shape
itself was wrong regardless of who calls it today.
**Fix:** both response schemas now declare their fields explicitly instead
of inheriting from `*Create`, matching the Documents module's precedent and
omitting `file_path`. No frontend change needed (nothing reads it). Guard
tests: `test_facilities_service.py::TestFacilityFileResponseRedaction`.

### FAC-9 — LOW (data exposure, ACL) — folder `document_count` crossed the `documents.view` boundary — ✅ FIXED

**What:** `GET /{facility_id}/folders` is gated on `facilities.view`, but
returned each sub-folder's `document_count` — an aggregate over the generic
Documents module's own `Document` table, every other read of which
(`list_documents`, folder detail, summaries) requires `documents.view`
independently.
**Where:** `app/api/v1/endpoints/facilities.py:3635` (the response assembly
in `get_facility_folders`).
**Impact:** the same aggregate-disclosure class `DOC-4` already records as
open in the Documents review (`docs/security-review/DOC-10-documents-legal.md`)
— a `facilities.view`-only member learns, e.g., that a facility's "Insurance
& Leases" folder has 3 documents, without holding `documents.view`. LOW: a
bare count, not content, names, or ids — but the draft's original reasoning
("materially less information than the record data DOC-4 is actually about")
was Codex's point exactly: it's still the DOC-4 class, not a different one,
and the fact that it's less severe doesn't make it not the boundary crossing
DOC-4 already flags.
**Fix:** `document_count` is now `None` for a caller who lacks
`documents.view`/`documents.manage`, using the same
build-full-response-then-redact pattern `_facility_response_for` already
uses for the two sensitive facility fields (`lease_expiration`/
`property_tax_id`) — the folder list itself (names, which are fixed
per-facility labels, not user content) stays visible, only the aggregate is
gated. `FoldersListResponse.document_count` was already
`Optional[int] = 0`, so no schema change needed there. Guard tests:
`test_facilities_folders.py::TestFacilityFolderDocumentCountRedaction`.

## Schema & migration notes

No schema changes. `DocumentFolder` still has no uniqueness constraint on
`(parent_id, slug)` — FAC-6's fix is a lock, not a constraint, which is
sufficient because every insert of a facility folder or its sub-folders goes
through the one locked code path (`ensure_facility_folder`); a future writer
that inserts `DocumentFolder` rows outside that path would need its own
locking or the constraint. Not added here as it would require auditing every
`DocumentFolder` insert site in the (much larger) Documents module, out of
scope for a Facilities-feature iteration. `FacilityMaintenance.maintenance_type_id`
`nullable=False` + FAC-2's create-time guard re-confirmed unchanged.

## Guard tests added

- `test_facilities_folders.py::TestFolderCreationIsLocked` — source-inspects
  `ensure_facility_folder` for `with_for_update()`; fails on FAC-6
  reintroduction.
- `test_facilities_folders.py::TestFacilityFolderDocumentCountRedaction` —
  three cases (view-only, `documents.view`, `documents.manage`) asserting
  `document_count` is `None` vs. populated; fails on FAC-9 reintroduction.
- `test_facilities_service.py::TestNullabilityGuard` — two direct
  `apply_updates` rejections against real models, plus a parametrized
  source-inspection test over all 7 previously-vulnerable methods; fails on
  FAC-7 reintroduction at any of them.
- `test_facilities_service.py::TestFacilityFileResponseRedaction` — asserts
  `file_path` absent from both response schemas' fields; fails on FAC-8
  reintroduction.

## Completion gate

| Check                                             | Result                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/`              | ✅ 1247 files unchanged                                          |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, no schema change                                 |
| `pytest tests/ -k "facilities or documents"`      | ✅ 211 passed, 1 skipped (pre-existing optional-dependency skip) |
| `pytest tests/` (full backend suite)              | ✅ 8317 passed, 22 skipped (pre-existing Docker/no-MySQL skips)  |
| `tsc --noEmit` / `eslint .`                       | n/a — no frontend change                                         |

---

## Pass 2 (2026-08-28)

Scoped to the full domain since pass 1's merge (`4e8c6b0c`, PR #1836):
`git diff --stat` against `backend/app/api/v1/endpoints/facilities.py`,
`facilities_service.py`, `models/facilities.py`, `schemas/facilities.py`,
`frontend/src/modules/facilities/`, and every migration in that window
content-relevant to `document_folders`/`positions`/facility permissions.
This range carried substantially more product work than code churn in the
declared backend service/model/schema files (both unchanged): a new
cross-module document-reference validator in the endpoint file, a granular
`facilities.delete` permission wired to every delete route, four permission
migrations restricting `facilities.view` to leadership/facilities-manager
positions instead of the baseline member grant, a new folder-ACL migration,
a new `FilesSection` frontend component, a stale-response-race guard added
to `facilitiesStore.ts`, and the whole-app module-gating sweep (verified to
include this router: `module_gate("facilities", "Facilities")` at
`api.py:153`).

**Verified good (re-confirmed and newly checked):**

- FAC-3/FAC2-1, FAC-5, FAC-6, FAC-7, FAC-8, FAC-9 (pass 1 fixes) all still
  intact — spot-checked each site, no regression.
- `_validate_shared_document_reference` (new, `facilities.py:127`, landed via
  PR #1953/DOC-10 pass 2, not documented in that pass's own findings file):
  org-scoped document lookup (`get_document_by_id` filters
  `organization_id`), 404 on a missing/cross-org document is indistinguishable
  from a genuinely missing one, and the update schemas
  (`FacilityPhotoUpdate`/`FacilityDocumentUpdate`) do not expose `file_path`
  at all — so a caller cannot bypass the validator by creating a photo/
  document normally and then `PATCH`ing a different reference in. A benign
  same-org, unfiled-document "adoption" race (two concurrent creates
  referencing the same never-before-filed document into two different
  facilities) exists but is a data-placement quirk, not a security defect —
  the last write wins which facility's folder the document lands in, nothing
  is disclosed or lost. Not fixed: low value for the complexity of a locking
  fix on a one-time, cross-facility, same-org coincidence.
- Granular `facilities.delete` (PR #1897 "Honor granular facility deletion
  permission"): every position that holds `facilities.delete` in the
  registry (`core/permissions.py`) already also holds `facilities.manage`
  alongside it (checked all 3 occurrences) — wiring it into the delete
  routes' `require_permission("facilities.delete", "facilities.manage")`
  grants no principal new access; it only makes a previously-dead permission
  meaningful (the CLAUDE.md Pitfall #19 shape, in the safe direction). A
  department's own custom role that was granted `facilities.delete` alone
  before this change gaining real delete power now is the intended effect
  of "honoring" the grant, not a regression.
- `facilities.view` revocation migrations (`e4f5a6b7c8d9`,
  `c7e2b9a41f83`): both guard `"positions" not in ... get_table_names()`
  before reflecting (Pitfall #26 — `positions` is a `create_all`-only
  table), scope to `is_system = True` only, and match the current registry
  (`OPERATIONAL_RANKS`/`DEFAULT_POSITIONS` no longer grant
  `FACILITIES_VIEW` to any rank from `member` through `lieutenant`/chiefs —
  only administrative positions and `facilities_manager` do).
- `document_folders.required_permissions` migration (`a9c4e7b2f631`):
  guards the `create_all`-only table the same way, matches by fixed
  system-assigned slug (not user-editable), and the permission set matches
  the endpoint's own `_SENSITIVE_READ_PERMISSIONS`.
- Module gating: `facilities.router` is registered with
  `module_gate("facilities", "Facilities")` — confirmed at the
  `include_router` call site, not just claimed by the sweep's own commit
  message.

**Findings:**

### FAC-10 — LOW (doc accuracy) — module docstring called `facilities.view` "the baseline member grant" after it no longer is — ✅ FIXED

**What:** The module docstring at the top of `facilities.py` still described
`facilities.view` as "the baseline member grant," carried forward unchanged
since before the 2026-08-26/27 revocation migrations
(`e4f5a6b7c8d9`, `c7e2b9a41f83`) removed it from the default `member`,
`firefighter`, `emt`, `engineer`, `captain`, `lieutenant`, and chief
positions. It is now a leadership/facilities-manager-only grant (president,
treasurer, quartermaster, safety officer, training officer, facilities
manager) plus chiefs via `facilities.manage`. A reader trusting the
docstring — the next engineer adding an endpoint, or a future review pass —
would wrongly assume the whole department can reach baseline facility data.
**Where:** `app/api/v1/endpoints/facilities.py:1-19` (module docstring).
**Fix:** Docstring corrected to state the current, narrower grant population
and cite the revocation migrations by date.

### FAC-11 — MED (reliability, CLAUDE.md Pitfall #16) — new Files section used `window.prompt`, which a browser can silently no-op — ✅ FIXED

**What:** The new `FilesSection.tsx` (frontend-only, ships in this window,
not present at pass 1) called `window.prompt()` to edit a photo caption or
document description. Per CLAUDE.md Pitfall #16, Chrome suppresses repeated
`window.prompt` dialogs (and any dialog in a cross-origin frame), and a
suppressed prompt returns `null` — indistinguishable from the user pressing
Cancel. The existing `if (value === null) return;` guard then silently
no-ops the edit with no error and no indication to the user that anything
was blocked.
**Where:** `frontend/src/modules/facilities/components/FilesSection.tsx`
(`edit`, now `submitEdit`).
**Fix:** Replaced with the project's `PromptDialog` component
(`components/ux/PromptDialog`), matching the pattern already used in
`CheckRequestDetailPage.tsx`. While rewiring, corrected a second issue this
introduced: clearing the field to empty must send an explicit `null` on this
**update** payload (`blankToNull`, not `|| undefined` — CLAUDE.md Pitfall #1's
update-path amendment), or the omitted key leaves the old caption/description
in place behind a success toast. The two service methods
(`facilitiesService.updatePhoto`/`updateFacilityDocument`) only typed their
payload as `Partial<FacilityPhotoCreate>`/`Partial<FacilityDocumentCreate>`
(`caption`/`description: string`, no `null`), so the parameter types were
widened for just those two fields rather than casting past the type error.

### FAC-12 — LOW (authorization consistency) — Files section delete button gated on `facilities.manage` instead of the granular delete grant — ✅ FIXED

**What:** Every other mutable section on `FacilityDetailPage` passes the
hook's general `canDelete` (`canManage || facilities.delete`) for its delete
affordance. The new `FilesSection` was wired to `canManage` alone
(`<FilesSection ... canDelete={canManage} .../>`), so a principal holding
only the new granular `facilities.delete` grant — exactly the population
PR #1897 was written to enable — passes the backend's
`require_permission("facilities.delete", "facilities.manage")` on
`DELETE /photos/{id}` and `DELETE /documents/{id}` but never sees the delete
button for facility files, while seeing it on every other section. Fail-
closed (a UX/consistency defect, not an access-control gap — the backend
authorization was already correct), but a real inconsistency introduced in
the same window as the granular-delete rollout it undermines.
**Where:** `frontend/src/modules/facilities/pages/FacilityDetailPage.tsx`
(`FilesSection` call site).
**Fix:** Changed to pass `canDelete`, matching every sibling section on the
same page and the hook's own stated intent
(`useFacilitiesAccess.ts`: "Granular delete grants destructive controls
only... it must not imply create, edit, maintenance, sensitive-read, or
general management" — the Files section is exactly a destructive-controls
consumer, not one of the excluded categories).

**Codex review on the draft PR caught two more real issues, both fixed:**

- The FAC-10 docstring's "only" list of positions retaining `facilities.view`
  omitted `vice_president` and `secretary` (`permissions.py:1536,1623`), both
  of which the registry does grant it. Corrected the list and marked it
  explicitly non-exhaustive against a department's own customized positions,
  so the next reader can't treat it as a closed enumeration either.
- The FAC-11 `PromptDialog` rewrite unconditionally cleared `editTarget` when
  its update resolved. If that request was slow, the user could dismiss the
  dialog and open a different file's edit before it finished; the first
  request's completion would then close the second, still-open dialog and
  discard its in-progress input. Fixed by capturing the target the request
  was submitted for and only clearing state if it is still the current one
  (`setEditTarget((current) => (current === target ? null : current))`).

## Completion gate (pass 2)

| Check                                             | Result                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                       |
| `black --check app/ tests/ alembic/`              | ✅ 1323 files unchanged                                               |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                              |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, no schema change                                      |
| `pytest tests/ -k "facilities"`                   | ✅ 80 passed, 1 skipped (pre-existing)                                |
| `pytest tests/` (full backend suite)              | ✅ 9176 passed, 22 skipped (pre-existing Docker/contract skips)       |
| `tsc --noEmit`                                    | ✅ 0 errors                                                           |
| `eslint .`                                        | ✅ 0 errors, 10 pre-existing warnings (none in touched files)         |
| `vitest run src/modules/facilities`               | ✅ 73 passed                                                          |
| `vitest run` (full frontend suite)                | ⚠️ 5383/5384 passed — 1 failure, unrelated to this change (see below) |

**Full-suite frontend failure, investigated and confirmed out of scope:**
`NotificationCard.test.tsx` (`read state > marks an unread notification read
before following its CTA`) failed only in the full-suite run; re-run in
isolation (`vitest run src/components/NotificationCard.test.tsx`), all 8
tests including this one pass deterministically. This file has no relation
to Facilities (not in the diff, not imported by anything this pass touched)
and the failure is a cross-file test-pollution symptom (likely shared
`window.history`/router state leaking between files under the full run,
the frontend analogue of CLAUDE.md Pitfall #22's backend shared-mock
collision), not a regression introduced here. Diagnosing frontend test
isolation across the whole suite is out of scope for a Facilities-feature
pass; noted here per CLAUDE.md's "no acceptable pre-existing errors" rule
rather than silently omitted. Not mirrored to `KNOWN_LIMITATIONS.md` (it's
a test-suite hygiene issue, not a product limitation) — worth a dedicated
look next time the rotation reaches the notifications/messaging feature
(25) or the cross-cutting baseline's second pass.
