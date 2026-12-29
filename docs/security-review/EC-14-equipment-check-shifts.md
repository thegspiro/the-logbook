# Security Review 14 — Equipment Check & Shift Completion

**Prefix:** `EC` · **Iteration:** 14 · **Reviewed:** 2026-08-26 (pass 1),
2026-08-28 (pass 2), 2026-09-03 (pass 3), 2026-09-09 (pass 4), 2026-09-15
(pass 5), 2026-09-17 (pass 6), 2026-10-06 (pass 7), 2026-10-14 (pass 8),
2026-10-15 (pass 9), 2026-10-19 (pass 10), 2026-10-23 (pass 11), 2026-10-26
(pass 12), 2026-10-29 (pass 13), 2026-11-02 (pass 14), 2026-11-06
(pass 15), 2026-11-20 (pass 16), 2026-11-25 (pass 17), 2026-11-29
(pass 18), 2026-12-03 (pass 19), 2026-12-05 (pass 20), 2026-12-12
(pass 21), 2026-12-23 (pass 22) · **PR:**
[#1842](https://github.com/thegspiro/the-logbook/pull/1842) (pass 1),
[#2625](https://github.com/thegspiro/the-logbook/pull/2625) (pass 6, 0
fixed, 0 flagged, merged), [#2970](https://github.com/thegspiro/the-logbook/pull/2970)
(pass 7, 0 fixed, 0 new findings), [#3195](https://github.com/thegspiro/the-logbook/pull/3195) (pass 8, 1 fixed, 0 flagged),
[#3290](https://github.com/thegspiro/the-logbook/pull/3290) (pass 9, 0 fixed, 0 new findings), [#3435](https://github.com/thegspiro/the-logbook/pull/3435) (pass 10, 0 fixed, 0 new findings, merged), [#3602](https://github.com/thegspiro/the-logbook/pull/3602) (pass 11 — watchdog pickup, 0 fixed, 0 new findings), [#3741](https://github.com/thegspiro/the-logbook/pull/3741) (pass 12 — watchdog pickup, 0 fixed, 1 flagged, merged), [#3837](https://github.com/thegspiro/the-logbook/pull/3837) (pass 13 — watchdog pickup, 0 fixed, 0 new findings, merged), [#3927](https://github.com/thegspiro/the-logbook/pull/3927) (pass 14 — watchdog pickup, 0 fixed, 0 new findings, merged), [#4111](https://github.com/thegspiro/the-logbook/pull/4111) (pass 15 — watchdog pickup, 0 fixed, 0 new findings, merged), [#4464](https://github.com/thegspiro/the-logbook/pull/4464) (pass 16, 0 fixed, 0 new findings, merged), [#4685](https://github.com/thegspiro/the-logbook/pull/4685) (pass 17, 0 fixed, 0 new findings, merged), [#4776](https://github.com/thegspiro/the-logbook/pull/4776) (pass 18, 0 fixed, 0 new findings, merged), [#4880](https://github.com/thegspiro/the-logbook/pull/4880) (pass 19, 0 fixed, 0 new findings, merged), [#4941](https://github.com/thegspiro/the-logbook/pull/4941) (pass 20, 0 fixed, 0 new findings, merged), [#5168](https://github.com/thegspiro/the-logbook/pull/5168) (pass 21, 0 fixed, 0 new findings, merged), pass 22 PR recorded in `PROGRESS.md`

**Backend:** `api/v1/endpoints/equipment_check.py` (2,358 L, 55 routes, +1 —
`GET /templates/{template_id}/apparatus`), `api/v1/endpoints/shift_completion.py`
(972 L, 22 routes, unchanged), `services/equipment_check_service.py`
(8,626 L, +1895 L across pass 22's window), `services/shift_completion_service.py`
(2,927 L, +338 L across pass 22's window), `schemas/equipment_check.py`,
`schemas/shift_completion.py` (tracked alongside, per prior passes'
convention), `services/truck_stock_service.py` (514 L, newly declared pass 22
— existed before this pass but was never named here),
`services/equipment_occasion_service.py` (322 L, newly declared pass 22),
`services/published_checklists.py` (151 L, newly declared pass 22),
`models/equipment_check_occasion.py` (86 L, newly declared pass 22)
**Frontend:** in-app (no dedicated module directory)
**Migrations:** `20261222_1700_b63f0a9c4e17_equipment_check_occasions.py`
(new `equipment_check_occasions` table, plus `shifts.checks_recorded_for` and
`shift_equipment_checks.template_revision`)

---

## Pass 22 (2026-12-23) — watchdog pickup; the largest real delta since pass 3's move, four new service files declared, one new route; 0 fixed in this file's own scope, 0 new findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session is
unreachable. A fresh `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`
(paginated through all 148 open PRs) found zero `claude/security-review-*`
heads. `git fetch origin main` confirmed row 13 (Apparatus & NFC) was already
`✅` and row 14 (Equipment check & shifts) was the next row — marked `🔄`
in `PROGRESS.md`'s rotation table at the start of this iteration (that table
cell had stayed `🔄` through pass 21's own merge; corrected here, riding
along per the Step 0 rule, together with pass 21's own missing `## Log`
entry — see `PROGRESS.md`'s Open PR section for that correction's detail).

**Baseline** `c55642ff` (PR #5168's merge, pass 21's own head) to **head**
`dac064b8` (`origin/main` at the start of this iteration), confirmed an
ancestor via `git merge-base --is-ancestor`: 807 non-merge commits in
between — by far the largest window this file has reviewed; pass 21's own
was 1,645 commits but a true zero-delta in three of its four files.

```
$ git diff --stat c55642ff..origin/main -- backend/app/api/v1/endpoints/equipment_check.py \
    backend/app/api/v1/endpoints/shift_completion.py backend/app/services/equipment_check_service.py \
    backend/app/services/shift_completion_service.py
 backend/app/api/v1/endpoints/equipment_check.py  |  116 ++-
 backend/app/api/v1/endpoints/shift_completion.py |   18 +-
 backend/app/services/equipment_check_service.py  | 1895 +++++++++++++++-----
 backend/app/services/shift_completion_service.py |  338 ++++-
 4 files changed, 2025 insertions(+), 342 deletions(-)
```

(`schemas/equipment_check.py` +29/−0, `schemas/shift_completion.py` +9/−1,
tracked alongside per prior passes' convention.) 30 commits touch these four
files directly; the dominant ones are owner-decision work already landed and
tested elsewhere (EC2-22/EC2-41/EC2-49/SCH2-39/SCH2-43/CS6-4, all dated
2026-12-15 in `KNOWN_LIMITATIONS.md`, built 2026-12-16/22), re-derived here
against the current code rather than taken on a commit message or a prior
pass's summary.

### Four new service/model files, read whole and declared into this file's scope

`git diff --diff-filter=A` against the window turned up four files with no
rotation declaration anywhere, each used directly from this feature's own
declared endpoint/service files (not spot-checked — read in full):

- **`services/truck_stock_service.py`** (514 L) — per-truck running
  quantities, lots and dates for a checklist several trucks share (EC2-49).
  Every query filters `organization_id` explicitly
  (`truck_stock_service.py:148-150, 243-244, 309-310, 338-340, 463` and
  others); `for_update` (`:113-174`) takes the Pitfall #27 shape correctly —
  an upsert (`ON DUPLICATE KEY UPDATE id=id`) settles two first counts
  racing to create the same row, then a `.with_for_update()` read with
  `populate_existing=True` sees what the other committed rather than this
  transaction's older snapshot, sorted by `template_item_id` so two requests
  over the same items take their locks in the same order.
- **`services/equipment_occasion_service.py`** (322 L) — records which
  checklists each shift owed (EC2-22). `record()` (`:153-224`) is this
  pass's one scheduled-task write path (Pitfall #36): `with_for_update(skip_locked=True)`
  on the shift-selection query (`:192`) means two overlapping runs split the
  work rather than double-processing, the write (`_write`, `:258-298`) is a
  full upsert/delete reconciliation against `wanted` so a re-run converges
  rather than accumulating duplicate rows, and the model's own
  `uq_equipment_check_occasion_shift_template` unique constraint is the
  durable backstop if two runs' locking windows still overlapped. Every
  query carries `organization_id` (`:132, 178, 243, 266, 294, 317`).
  `run_equipment_occasion_recording` in `scheduled_tasks.py:4023-4036` calls
  it per-org through the existing `_for_each_org` helper and commits per org,
  matching the shape CLAUDE.md Pitfall #9/#36 and this file's own prior
  passes require of a scheduled task.
- **`services/published_checklists.py`** (151 L) — the version of a
  checklist last published, for the supply views (EC2-41). Read-only;
  `record()`/`as_published()` take already-resolved `template_id`s rather
  than taking their own `organization_id` parameter — traced every call site
  (`equipment_check_service.py:684, 1124, 4510, 4708, 5592, 5865, 6050`;
  `equipment_readiness_service.py:1218, 1291`) and confirmed each passes
  only items/template ids already produced by an org-filtered query, so the
  missing parameter is not an org-scoping gap.
- **`models/equipment_check_occasion.py`** (86 L) + its migration
  `20261222_1700_b63f0a9c4e17_equipment_check_occasions.py` — `check_id`'s
  `ondelete="SET NULL"` is `nullable=True` (Pitfall #2); the migration
  guards every `add_column`/`create_table` on `_has_table`/`_has_column`
  (Pitfall #26), and its downgrade is the mirror drop. `recorded_at` has no
  `organization_id`-free query path (every read above is already
  org-filtered), and the table carries its own
  `uq_equipment_check_occasion_shift_template` unique constraint.

### The new route

`GET /templates/{template_id}/apparatus` (`equipment_check.py:255-280`) —
the only route count change this window (55, up from 54; `shift_completion.py`
unchanged at 22; 77 total). Gated on the same `inventory.check_view` /
`_submit` / `_manage` OR-set as `get_template` itself, and tenant-scoped by
calling `get_template(template_id, db=db, current_user=current_user)`
directly before answering — a checklist the caller could not open 404s there
before `TruckStockService.trucks_to_check` is ever reached, and that call
itself takes `str(current_user.organization_id)` explicitly. The docstring
states the intended behavior ("Not found for a checklist the caller could
not open, which would otherwise name its trucks") and the code matches it.

### A cross-feature boundary: `services/skill_signoff_service.py` (CS6-4)

New (203 L), but its own endpoint (`GET`/`POST /pending-signoffs`) lives in
`api/v1/endpoints/skill_evaluations.py` — Skills testing's own scope (row 19,
still `⬜`), not this file's, so its endpoint is not reviewed here. It is
read in full only at the boundary it shares with this feature:
`shift_completion_service.py`'s `_skills_officer_may_sign` (`:1505-1540`)
calls `named_evaluator_decision`, which fails closed on an unrecognised
`allowed_evaluators` shape (`skill_signoff_service.py:49-50`), and
`SkillSignoffService.decide` (`:104-148`) locks the `SkillCheckoff` row
(`with_for_update`) before transitioning it and refuses a user deciding their
own (`:186-187`) — separation of duties holds. Every query in both files
filters `organization_id`. A sign-off from outside the named list is now
filed `pending` rather than immediately `passed`
(`shift_completion_service.py:1466-1495`), so it earns no competency or
requirement credit until a named evaluator (or `training.manage`) confirms
it — re-derived against the code, not taken from the commit message or
`KNOWN_LIMITATIONS.md`'s CS6-4 entry.

### `suspension_policy.is_suspended` folded into `shift_completion.py`

Continuing the Facilities-pass (row 12) suspension-policy fold-in: a
suspended user's review-by-role access (`_reviews_by_role`,
`shift_completion.py:91-97`), shift-officer standing
(`_is_officer_of_shift`, `:159-163`), draft-report visibility
(`get_draft_reports`, `:638-643`) and filing-officer standing on their own
past reports (`get_shift_report`, `:728-732`) all now check it. Not a new
mechanism — `is_suspended`/`suspension_policy.py` is already-reviewed shared
code; re-verified only that each new call site is reachable only through an
already-org-scoped report/shift lookup, which it is in all four.

### Fresh route re-enumeration (AST, not diff-based)

Full `ast.walk` over every `@router.{get,post,put,patch,delete}` decorator,
decorator-level `dependencies=[...]` kwargs included:
`equipment_check.py` **55** routes (up from 54 — the new
`GET /templates/{template_id}/apparatus`), `shift_completion.py` **22**
routes (unchanged); 77 total. Bare-auth count unchanged from pass 21's
figure — **4** in `equipment_check.py`, **11** in `shift_completion.py` —
byte-identical to `tests/permissionless_route_baseline.txt`; the one new
route carries the same `require_permission` OR-set as its sibling, not bare
auth, so the baseline file needed no addition.
`python3 scripts/check_route_permissions.py --strict` (repo root): **368**
routes repo-wide (up from pass 21's 355 — other features' work in the
807-commit window), 0 errors, 0 warnings.

### LIKE escaping and injection surface, re-checked against this window's new queries

Every `.ilike(`/`.like(` call added or touched this window
(`equipment_check_service.py:5811, 5817, 5825, 8324`) carries
`escape=LIKE_ESCAPE_CHAR` with a `like_pattern(...)`-built pattern. No raw
SQL, no `csv.writer` (the CSV export route, `export_csv`, is untouched this
window), no new f-string-plus-arguments logger call.

### Re-verified: every prior open item, unaffected by this window's delta

- **EC-17** (MED, OPEN/FLAGGED) — the `UPDATABLE_FIELDS` loop (now
  `shift_completion_service.py:2108-2140`, shifted by this pass's own
  insertions but the set and behavior unchanged) still lets a non-draft
  report's substantive fields be edited by the filing officer on a
  review-off department. Still a product decision, not re-decided here.
- **EC2-21** (lot-quantity locking gap) — `complete_incomplete_check` still
  has no `.with_for_update()` on the check itself and no unique constraint
  on (check, template item). Still an owner decision.
- **EC2-19, EC2-20, EC2-23, EC2-24, EC2-36 through EC2-41 minus EC2-41's own
  resolution above** — app-review's own open owner decisions, none of whose
  described code paths changed this window; not duplicated here.
- No `== UserStatus.ACTIVE` gate (Pitfall #32) appears anywhere in this
  window's changed lines, across either declared file or any of the four
  newly-declared ones (grepped directly, zero matches).

**0 fixed in this file's own declared scope** (the window's substantive
changes were already applied, tested and merged by other, already-reviewed
owner-decision work before this pass began; each mechanism was independently
re-derived against the current code), **0 new findings**. One scope-header
gap corrected: the four files above, added to this file's own declared file
list — each existed before this pass (`truck_stock_service.py` and
`equipment_occasion_service.py` since 2026-12-16/22 per their own git
history) but was never named here.

### Completion gate (pass 22)

| Check                                                                                                                                                                                                   | Result                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                                                                                         | ✅ 0 violations                                                              |
| `black --check app/ tests/ alembic/` (26.10.1 — a stray 26.5.1 shadowed it via a second install path until `python3 -m black` was used instead; `python -m pip show black` confirmed 26.10.1 installed) | ✅ clean, 4250 files unchanged                                               |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                       | ✅ clean                                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                       | ✅ single head `c6e80b4f1a97`, 952 revisions                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                       | ✅ 368 routes, 0 errors, 0 warnings                                          |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                       | ✅ up to date                                                                |
| Scoped backend pytest (`-k "equipment_check or shift_completion or shift_report or equipment or truck_stock or occasion or skill_signoff"`)                                                             | ✅ 1,143 passed, 1 pre-existing environment-only skip (`py_vapid`), 0 failed |
| `cd frontend && npm ci` then `npm run typecheck`                                                                                                                                                        | ✅ 0 errors                                                                  |
| `cd frontend && npm run lint`                                                                                                                                                                           | ✅ 0 errors, 6 pre-existing warnings (under the max-warnings-10 gate)        |

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `gh api .../pulls` fresh rather than trusting this note.

---

## Pass 21 (2026-12-12) — real delta in both declared service files, both already-fixed-and-tested elsewhere; a second service-row locking fix (SCH2-47) re-derived and found deadlock-safe; 0 fixed in this file's own scope, 0 new findings

Step 0: a fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f
state=open -f per_page=100` returned 10 open PRs, none with a head branch
starting `claude/security-review-`. `git fetch origin main` confirmed row
14 (Equipment check & shifts) was still the next `⬜` row in
`PROGRESS.md`'s feature table (rows 00–13 all `✅`), and it was flipped to
`🔄`.

**Baseline** `05d39129f` (PR #4941's merge, pass 20's own head) to **head**
`c4512d364` (`origin/main` at the start of this iteration), confirmed an
ancestor via `git merge-base --is-ancestor`: 1,645 non-merge commits in
between. `git diff --stat` against the four declared backend files (plus
the schema/PDF neighbours prior passes also tracked) is **not** empty this
window — the true zero-delta streak since pass 18 ends here:

```
$ git diff --stat 05d39129f..origin/main -- backend/app/services/equipment_check_service.py \
    backend/app/services/shift_completion_service.py
 backend/app/services/equipment_check_service.py  | 115 ++++++++++++++++++-----
 backend/app/services/shift_completion_service.py |  55 ++++++++++-
 2 files changed, 141 insertions(+), 29 deletions(-)
```

(`equipment_check.py` and `shift_completion.py`, the two endpoint files,
and `schemas/equipment_check.py` / `schemas/shift_completion.py` /
`equipment_check_pdf.py` are all byte-identical across the window — the
diff is confined to the two service files.)

### The window's four commits, read directly rather than trusted from their messages

```
$ git log --oneline 05d39129f..origin/main -- backend/app/services/equipment_check_service.py \
    backend/app/services/shift_completion_service.py backend/app/api/v1/endpoints/equipment_check.py \
    backend/app/api/v1/endpoints/shift_completion.py
aec39202e revert(equipment-check): withdraw EC2-49 and flag it (Devin review on B7)
d3fc29018 docs(app-review): B7 equipment-check pass 9 — 4 fixed, 0 flagged
78c8dbc58 fix(shift-reports): two approvals of one report run its progress once (SCH2-47)
617145507 fix(equipment-check): org-scoped apparatus names, a stamp per shift, the last finished check
```

- **`617145507` (app-review EC2-44/EC2-51)** — `get_last_check_results` and
  `get_last_check_seals` now share a new `_latest_finished_check` helper.
  Read in full at `equipment_check_service.py:3192-3298`: it still carries
  `ShiftEquipmentCheck.organization_id == organization_id` as a hard filter
  (unchanged tenant-isolation posture — the fix only changes _ordering_,
  from `checked_at` alone to `coalesce(updated_at, checked_at)` then
  `checked_at` then `id`, so a draft finished later outranks a check merely
  _started_ later, and _which_ check is eligible, by requiring a standalone
  check to have covered every checkable item before it counts as "the last
  check"). `_create_check_items` and `complete_incomplete_check`'s
  line-recount branch now both pass `checked_by` into
  `_reconcile_count_observation` (`equipment_check_service.py:1656-1659,
2811-2816`), so a restock report a completing-draft's recount raises now
  names the member who counted short (`restock_reported_by`), where it
  previously stored `None` — `checked_by` is the authenticated caller's own
  id in every call path (verified: `complete_incomplete_check`'s signature
  takes `checked_by: str` directly from the endpoint's `current_user.id`,
  never from the request body). Both are already-tested — app-review's
  pass 8 (EC2-44, `test_equipment_check_last_results_db.py`) and pass 9
  (EC2-51, `test_equipment_check_service.py::TestCompletingADraftNamesWhoCountedShort`)
  — not new fixes.
- **`78c8dbc58` (SCH2-47)** — attributed by app-review's own pass 9 to
  Scheduling ("`78c8dbc58` locks shift reports in
  `shift_completion_service.py`, which is B-scheduling's (SCH2-47) and was
  not re-reviewed here"), but `shift_completion_service.py` is one of this
  file's own four declared scope files, so it is reviewed here regardless
  of which rotation attributed it. Read in full: a new
  `_lock_report_for_release` (`shift_completion_service.py:1771-1801`)
  locks the `Organization` row (`for_update=True`) and then the
  `ShiftCompletionReport` row by primary key (`.with_for_update()` +
  `populate_existing=True`) before any status transition in
  `update_report` (only when `updates.get("review_status")` is set,
  line 1845) and unconditionally in `review_report`
  (line 2412) and `batch_review_reports`'s per-id loop. This closes a real
  double-credit race: two concurrent approvals of one report (a double
  click, two reviewers, or a double submit on a review-off department)
  previously both read the report unlocked, both saw `review_status !=
"approved"`, and both ran `_trigger_deferred_progress`, crediting a
  training competency twice for one shift.
  - **Deadlock check (per this pass's specific brief, and CLAUDE.md
    Pitfall #27):** the lock order is organization-then-report, matching
    `_reject_deleting_a_used_call_type`'s own order
    (`shift_completion_service.py:296-321`, a pre-existing lock this file
    already reviewed) and `scheduling.py`'s matching order at
    `scheduling.py:5008`. `update_report`'s own pre-existing comment block
    (lines 1899-1914, unchanged by this delta) already explains why
    `_edit_preserves_org_slugs`'s call-types branch is evaluated _before_
    the `setattr` loop dirties the report — so autoflush cannot
    report-then-lock the organization out of order — and the new
    `_lock_report_for_release` call sits even earlier in the function (line
    1845, before that branch), so it does not disturb that ordering. This
    is a single-row primary-key lock (`ShiftCompletionReport.id ==
report_id`), not a range/gap-lock `SUM`, which is the shape
    `KNOWN_LIMITATIONS.md`'s INV2-62 names as the deadlocking one withdrawn
    from app-review B3 pass 9 for a different feature (Inventory's
    per-category allowance). No gap lock is taken here, so that failure
    mode does not recur. `review_report` reads the report once (unlocked,
    for the role-reviewer separation-of-duties check in the endpoint) and
    the service re-reads it, locked, before mutating — the identity map
    returns the same Python object and `populate_existing=True` refreshes
    its attributes from the locked row, the same pattern `_get_org`'s own
    docstring already documents and this file has reviewed before. Tests:
    `test_shift_report_double_approval.py` (named red-at-the-previous-commit
    in `78c8dbc58`'s own message) and `test_call_type_deletion_race.py`
    (asserted alongside, 3 runs, per the same message) both exist and both
    pass in this pass's own run (below). Already-tested; not a new fix.
- **`aec39202e`** — a clean revert of EC2-49 (a type-level checklist's
  last-check prefill scoped to the shift's truck, withdrawn on Devin review
  because a shared template's running quantity is one value for every
  truck, so a truck-scoped seal could match this truck's bag while the
  displayed count was another truck's — exactly the EC2-49 entry already
  flagged in `KNOWN_LIMITATIONS.md`). Confirmed net-zero against this
  file's four scope files: the revert's diff stat lists
  `equipment_check.py` and `equipment_check_service.py` among the files it
  touches, but the window's _net_ diff (`05d39129f..origin/main`, shown
  above) carries no trace of per-truck scoping in either file — the add
  (not present in the four listed commits above, so it must have landed
  and been reverted entirely within commits this four-commit list already
  covers under `617145507`/the EC2-49 cycle) and the revert cancel out
  byte-for-byte in this feature's own files.
- **`d3fc29018`** — docs only (`docs/app-review/equipment-check.md`,
  `docs/app-review/PROGRESS.md`).

### Fresh route re-enumeration (AST, not diff-based)

Full `ast.walk` over every `@router.{get,post,put,patch,delete}` decorator
on every stacked `FunctionDef`/`AsyncFunctionDef`, including decorator-level
`dependencies=[...]` kwargs (not just function-parameter `Depends(...)`
defaults — missing this is what undercounted "bare-auth" routes by one on
a first pass of this file's own script, corrected before being recorded):
`equipment_check.py` **54** routes, `shift_completion.py` **22** routes —
both unchanged (76 total, matching every pass since pass 3's move to
Inventory). Every one of the 76 carries an auth dependency: either
`require_permission(...)`, the custom `require_report_reviewer` dependency,
or bare `get_current_user`. Bare-auth count re-confirmed at exactly
**4** in `equipment_check.py` (`get_my_checklists`,
`get_my_checklist_history`, `get_check_log`, `download_csv_sample`) and
**11** in `shift_completion.py` (`create_shift_report`,
`get_shift_crew_status`, `batch_create_shift_reports`, `get_review_access`,
`get_my_shift_reports`, `get_my_shift_stats`, `get_draft_reports`,
`submit_all_drafts`, `get_shift_report`, `update_shift_report`,
`acknowledge_report`) — byte-identical to
`tests/permissionless_route_baseline.txt`'s own listing, no addition or
removal. `python3 scripts/check_route_permissions.py --strict` (repo root):
**355** routes repo-wide (up from pass 20's 350 — other features' work in
the 1,645-commit window), 0 errors, 0 warnings.

### Separation of duties re-verified (unchanged by this delta, but exercised by the new lock)

`review_report` and `batch_review_reports` both still refuse a role
reviewer (one who holds the reviewer role but not `training.manage`) on a
report about themselves or one they filed, via `_not_about_reviewer`
(`shift_completion.py:115-124`) through `_role_review_refusal`
(`shift_completion.py:133-146`), called at lines 881 and 929 before
`service.review_report` is ever reached. Confirmed zero diff in
`shift_completion.py` this window, so this guard's logic is pre-existing;
it is re-exercised (not bypassed) by the new lock, since the role check
runs on the endpoint's own unlocked plain read and the lock is acquired
only inside the service call that follows a passing check.

### Re-verified: every prior open item, unaffected by this window's delta

- **EC-17** (MED, OPEN/FLAGGED) — the `UPDATABLE_FIELDS` loop
  (`shift_completion_service.py:1817-1829`, line numbers shifted by this
  pass's own insertion but the set and its behavior unchanged) still lets a
  non-draft report's substantive fields be edited by the filing officer on
  a review-off department, with no re-review forced beyond EC-17's existing
  `content_changed` → back-to-review behavior. Still a product decision,
  not re-decided here.
- **EC2-21** (lot-quantity locking gap) — re-read `complete_incomplete_check`
  (now `equipment_check_service.py:2708-2768`, shifted by the unrelated
  insertion above but otherwise unchanged): still no `.with_for_update()`
  on the check itself and still no unique constraint on (check, template
  item). Confirmed `with_for_update` appears nowhere in this function
  (grepped every `with_for_update` call site in the file: lines 838, 847,
  910, 1150, 1182, 1334, 1343, 1359, 4030, 4367, 5013, 5073, 5762, 5979 —
  none inside `complete_incomplete_check`'s line range). Still an owner
  decision, unaffected by this pass.
- **EC2-19, EC2-20, EC2-22 through EC2-24, EC2-36 through EC2-41** —
  app-review's own open owner decisions, none of whose described code
  paths changed this window; not duplicated here.

**0 fixed in this file's own declared scope** (the window's only in-scope
changes — EC2-44/EC2-51 and SCH2-47 — were already applied, tested and
merged by other work before this pass began, and each was independently
re-derived against the current code rather than trusted from a commit
message), **0 new findings**.

### Completion gate (pass 21)

| Check                                                                                            | Result                                                           |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1 — matched `PATH`'s version, no correction needed) | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/` (26.10.1)                                                   | ✅ clean, 3860 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                | ✅ single head `7c0e8d245cf9`, 887 revisions                     |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                | ✅ 355 routes, 0 errors, 0 warnings                              |
| `python3 scripts/generate_schema_docs.py --check`                                                | ✅ up to date                                                    |
| Scoped backend pytest (`-k "equipment_check or shift_completion or shift_report or equipment"`)  | ✅ 939 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck` (worktree's own `node_modules`, `npm ci` run first)           | ✅ 0 errors                                                      |
| `cd frontend && npm run lint`                                                                    | ✅ 0 errors, 0 warnings                                          |

**Stale-worktree missing-column gap closed**, the same way the Inventory,
Documents and Apparatus passes have each closed one: the scoped pytest run
first failed on `training_records.granted_qualification`, then
`event_templates.staffing_roles`, then `member_qualifications.training_supported`
— three recent, genuinely out-of-scope migrations (Training and Events
features, all dated 2026-12-11, none older than a day) whose columns this
worktree's long-lived local MySQL database was missing (conftest's
auto-setup adds missing _tables_, not missing _columns_ on existing ones).
Closed with additive `ALTER TABLE ... ADD COLUMN` statements matching each
migration's declared type and nullability exactly (`granted_qualification
VARCHAR(50) NULL`, `granted_by_course_id VARCHAR(36) NULL`,
`granted_expiration_months INT NULL` from
`20261211_1600_bd1d36c26e86_training_record_granted_qualification.py`;
`staffing_roles JSON NULL` from
`20261211_1845_097ac272f0b8_event_templates_staffing_roles.py`;
`training_supported BOOL NOT NULL DEFAULT FALSE`, `training_granted_on DATE
NULL`, `training_expires_on DATE NULL` from
`20261211_1800_f247602319bb_member_qualification_training_window.py`) —
none of the three touches this feature's own tables. All three gates after
closing them (above) are green.

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `gh api .../pulls` fresh rather than trusting this note.

---

## Pass 20 (2026-12-05) — true zero-delta in the four declared backend files; one already-fixed, already-tested cross-feature landing re-verified; 0 fixed in this file, 0 new findings

**Watchdog pickup, same shape as prior passes.** Fresh `gh api
repos/thegspiro/the-logbook/pulls?state=open` returned zero results for
`claude/security-review-` head branches. `git log` confirms PR #4940
(Feature 13, Apparatus & NFC, pass 27) is the most recent merge on `main`,
and row 14 (Equipment check & shifts) was confirmed the next `⬜` row in
`PROGRESS.md`'s feature table.

**Baseline** `723d3d9ce` (PR #4880's merge, pass 19's own review) to head
`a2cfcfa1c` (current `origin/main`, 273 non-merge commits in between).
`git diff --stat` against
this feature's four declared backend files, plus the schema/PDF files pass
18/19 also tracked, is **empty** — byte-identical across the entire window:

```
$ git diff --stat 723d3d9ce..HEAD -- backend/app/api/v1/endpoints/equipment_check.py \
    backend/app/api/v1/endpoints/shift_completion.py \
    backend/app/services/equipment_check_service.py \
    backend/app/services/shift_completion_service.py \
    backend/app/schemas/equipment_check.py backend/app/schemas/shift_completion.py \
    backend/app/services/equipment_check_pdf.py
(no output)
```

This is the true zero-delta case (pass 6's shape), not merely a "re-verified,
already-tested" one: nothing in the four declared files or their immediate
schema/PDF neighbours changed at all in this window.

### The window's real in-scope delta is one already-fixed, already-tested app-review landing, outside the four declared files

App-review's own Tier-B pass 7 (`docs/app-review/equipment-check.md`, PR
#4828, merged 2026-11-30 — after `723d3d9ce`, so genuinely new since the
last security-review pass) touched this feature's shared code in exactly
one place relevant to this file's scope:

- **`scheduled_tasks.py`'s `resolve_check_templates`** (EC2-35 in the
  app-review doc) — previously read an apparatus's type only through the
  full `Apparatus` table (`select(Apparatus.apparatus_type_id)...`), so a
  `BasicApparatus` id resolved to no type and fell through to the
  type-agnostic branch, naming every type-level checklist regardless of
  which truck's shift it was. Re-read the current code
  (`scheduled_tasks.py:1166-1245`): it now resolves the type through
  `resolve_apparatus_ref(db, apparatus_id, organization_id)` — the same
  helper `EquipmentCheckService._resolve_templates` already used — and
  returns `[]` outright when no type resolves, rather than falling back to
  an unfiltered query. The replacement query still carries
  `EquipmentCheckTemplate.organization_id == str(organization_id)` as its
  first filter, so no tenant-isolation regression: the fix only narrows
  _which_ in-org templates come back, never which org's rows are visible.
  Two new tests (`test_a_basic_apparatus_names_only_its_own_type`,
  `test_an_unknown_apparatus_names_nothing`) exercise it; both pass. Not a
  security finding — a correctness/data-accuracy fix (naming a checklist
  the crew was never offered) that happens to share code with this
  feature's reminder path, reviewed here for tenant isolation only, per the
  cross-feature-landing scoping prior passes (e.g. pass 18, pass 19's
  lot-recall review) use. `scheduled_tasks.py` is not one of this file's
  four declared files and is not otherwise in scope.
- App-review pass 7's other six fixes (EC2-29 through EC2-34, all
  MED/frontend) are "a failed load reads as an empty/all-clear state"
  defects — a crew told "Nothing to check right now" when the checklist
  load actually failed, a fleet board reading "No apparatus found" on a
  network blip, and so on — plus EC2-29, a replay-guard correctness fix
  (the standalone-check submission key is now kept across a retry of the
  _same_ answers, so a request that times out after the server already
  filed the check no longer gets filed a second time under a fresh key).
  All six already have tests that were red on the unfixed code, per the
  app-review doc's own completion-gate record. None touches an org filter,
  a permission string, or a by-id query; re-read as frontend-availability
  and replay-correctness fixes, not security findings, consistent with how
  pass 19 classified its own two cross-feature landings.

### Fresh route re-enumeration (not diff-based)

AST decorator walk (`ast.walk` over every `@router.{get,post,put,patch,delete}`
on every stacked `FunctionDef`/`AsyncFunctionDef`), run fresh rather than
trusted from pass 19's record: `equipment_check.py` **54** routes,
`shift_completion.py` **22** routes — both unchanged (76 total). Full method

- path + handler-name listing cross-checked against the route tables in this
  file's pass 1–19 history; no route added or removed.
  `tests/permissionless_route_baseline.txt` lists exactly the same 4
  equipment-check + 11 shift-completion bare-auth routes as pass 19, with no
  new or missing entry. `python3 scripts/check_route_permissions.py --strict`
  (run from the repo root, per Pitfall #30a): **350** routes repo-wide (up
  from pass 19's 348 — other features' work in the 19-pass window), 0 errors,
  0 warnings.

### Re-verified: the two prior-pass fixes CLAUDE.md names explicitly, both still intact

- **`equipment_check_service.py:1689`** (`_create_check_items`) —
  `photo_urls=None` is still unconditional; the comment at lines 1684-1688
  explaining why (photos only ever arrive through the scanning/re-encoding
  upload endpoint) is unchanged. A direct `POST /shifts/{shift_id}/checks`
  or `POST /checks` call that supplies a `photo_urls` list in an item's
  payload still has that value silently discarded server-side rather than
  stored as given.
- **`shift_completion_service.py:538-540`** (`create_shift_report`'s
  auto-attendance fallback) — the `ShiftAssignment.assignment_status.in_(
WORKING_ASSIGNMENT_STATUSES)` filter is still present and unchanged. A
  declined, cancelled or no-show assignment still cannot be turned into
  counted attendance merely by an officer filing a report for that shift.
  The surrounding `shift_id` resolution (lines 484-494) is still org-scoped
  before this fallback runs, so no new XC-3 gap was introduced around it.

### Re-verified: every prior open item, unaffected by this window's zero backend delta

- **EC-17** (MED, OPEN/FLAGGED) — a non-draft report's substantive fields
  (`performance_rating`, `officer_narrative`, `areas_of_strength`,
  `skills_observed`, `tasks_performed`, etc., the `UPDATABLE_FIELDS` loop at
  `shift_completion_service.py:1660-1662`, confirmed present and unchanged at
  those lines) stay editable by the filing officer after review/approval,
  on a review-off department, with no re-review forced. Confirmed
  unaffected: zero diff in `shift_completion_service.py` this window.
  Remains a product decision, not re-decided here.
- **EC2-21** (lot-quantity locking gap, app-review/`KNOWN_LIMITATIONS.md`) —
  re-read `complete_incomplete_check` (`equipment_check_service.py:2708
-2768`): still no `.with_for_update()` and still no unique constraint on
  (check, template item), so two concurrent completions of the same
  incomplete check can still each insert the missing items, doubling report
  counts. Confirmed still accurately described; still an owner decision
  pending a migration that settles any duplicates already stored
  (CLAUDE.md Pitfall #35 applies to that migration when it is written).
- **EC2-19, EC2-20, EC2-22 through EC2-24** — app-review's own open owner
  decisions, unaffected by this window (none of their described code paths
  changed); not duplicated here, per the scoping prior passes use.
- App-review pass 7's own newly-flagged items (EC2-36 through EC2-41, all
  MED/LOW, all frontend-permission-wording or data-display gaps — e.g.
  `scheduling.manage` holders seeing a card their endpoint's
  `inventory.check_view` gate then 403s) and its "Open (LOW)" list (the
  standalone-check submission key not surviving a lost draft, so a client
  that loses its draft after a successful-but-unconfirmed submit can bypass
  the replay guard on reopen) are app-review's own track; re-read, both
  consistent with the app-review doc's own text, not re-litigated here.

**0 fixed in this file's own declared scope** (the window's only in-scope
change was already applied, tested and merged by app-review's own process
before this pass began), **0 new findings**.

### Completion gate (pass 20)

| Check                                                                                           | Result                                                      |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1 — a stray 7.5.0 on `PATH` corrected first)       | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                        | ✅ clean, 3696 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                     | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                               | ✅ single head `d4e371e0032e`, 860 revisions                |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                               | ✅ 350 routes, 0 errors, 0 warnings                         |
| `python3.13 scripts/generate_schema_docs.py --check`                                            | ✅ up to date                                               |
| Scoped backend pytest (`-k "equipment_check or equipment or shift_completion or shift_report"`) | ✅ 925 passed, 1 pre-existing environment skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                              | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                   | ✅ 0 errors, 0 warnings                                     |

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `gh api .../pulls` fresh rather than trusting this note.

---

## Pass 19 (2026-12-03) — two already-fixed, already-tested security/correctness commits from other work re-verified sound; 0 fixed in this file, 0 new findings

**Watchdog pickup.** No other Claude session is running on this machine
(`ListAgents` → "No reachable agents"), consistent with the dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
remaining unreachable through every prior pass. PR #4879 (Feature 13,
Apparatus & NFC, pass 26) had just merged; a fresh `gh api .../pulls`
(state=open) check for `claude/security-review-` head branches returned zero
results, and row 14 (Equipment check & shifts) was confirmed the next `⬜`
row in `PROGRESS.md`.

**Baseline** `e8950ef21` (PR #4775's merge, pass 18) to head `e21eacf4f`
(current `origin/main`). `git diff --stat` restricted to this feature's four
declared backend files (plus the schema/PDF files pass 18 also tracked) shows
real change in exactly two: `equipment_check_service.py` (+7/−1,
net +5 lines) and `shift_completion_service.py` (+8/−0, net +8 lines).
`equipment_check.py`, `shift_completion.py`, `schemas/equipment_check.py`,
`schemas/shift_completion.py` and `equipment_check_pdf.py` are all
byte-identical to pass 18.

### The window's entire real delta is two already-merged, already-tested fixes from other work — re-verified, not re-applied

- **`equipment_check_service.py:1681` (`_create_check_items`)** — commit
  `554a4e332` ("Keep check-submission photos out; sweep every store-as-given
  call", outside this rotation) changed the new check-item row's
  `photo_urls` from `item_data.get("photo_urls")` to an unconditional `None`.
  Before this fix, a direct API call bypassing the normal photo-upload
  endpoint (which scans and re-encodes photos, stripping EXIF/GPS) could file
  a submission whose `photo_urls` list was stored exactly as sent —
  unscanned, GPS included. Re-read in full: the function still accepts the
  field (no 422 for existing callers), it is simply never persisted from this
  path, and the project's dedicated upload-sweep test
  (`tests/test_upload_photo_metadata.py`) was extended by the same commit to
  cover this call site by name, so a new call writing raw `photo_urls` here
  again would fail that test. No tenant-isolation surface: the change touches
  only which value is stored, not which rows are queried. Already mirrored
  into `docs/KNOWN_LIMITATIONS.md` by its own commit.
- **`shift_completion_service.py:525-540` (`create_shift_report`'s
  auto-attendance fallback)** — part of a Scheduling-feature commit
  (app-review B19, scheduling pass 7) that added a
  `ShiftAssignment.assignment_status.in_(WORKING_ASSIGNMENT_STATUSES)` filter
  to the fallback path that creates attendance from an assignment when no
  `ShiftAttendance` row exists yet. Before this fix, a declined, cancelled or
  no-show assignment could be turned into counted attendance by the mere act
  of an officer filing a shift report for that trainee, which then fed
  shift-count requirements and hours figures. Re-read the surrounding
  function in full (`create_shift_report`, lines 467-545): `shift_id` is
  resolved through an org-scoped `select(Shift).where(Shift.id == ...,
Shift.organization_id == ...)` at line ~484, well before this fallback
  runs, so the `ShiftAssignment`/`ShiftAttendance` queries that follow —
  filtered only by `shift_id`/`trainee_id` — inherit that org-scoping rather
  than introducing a new unscoped by-id read (no new XC-3 gap). Outside this
  feature's own declared scope (it is Scheduling's fix, landing in a shared
  service), so re-verified rather than claimed as this pass's own fix.

Both commits carry their own tests and are unrelated to either standing open
item below (EC-17's `update_report`/review-reopen path; the lot-quantity
locking gap, EC2-21) — confirmed by file/line, not by assumption.

### Fresh route re-enumeration (not diff-based)

By AST decorator walk (`ast.walk`): `equipment_check.py` **54** routes,
`shift_completion.py` **22** routes — both unchanged from pass 18 (76 total).
`tests/permissionless_route_baseline.txt` still lists exactly the same 4
equipment-check + 11 shift-completion bare-auth routes pass 18 found, with no
new or missing entry. `python3 scripts/check_route_permissions.py --strict`:
348 routes repo-wide (up from pass 18's 345 — other features' work in the
window), 0 errors, 0 warnings.

### Re-verified: every prior open item, unaffected by this window's delta

- **EC-17** (MED, FLAGGED — a non-draft report's substantive fields stay
  editable by its filing officer indefinitely on a review-off department) —
  re-confirmed OPEN/FLAGGED; neither of this window's two commits touches
  `update_report`/`_return_edited_report_to_review`.
- **EC-8 residual**, **EC-7 residual** — unchanged, still accurate.
- App-review's own open items (EC2-19 through EC2-24, including the
  lot-quantity locking gap EC2-21) — unaffected by this window, already
  mirrored into `docs/KNOWN_LIMITATIONS.md`'s "Equipment Checks — Decisions
  From App Review B7 Pass 6" section; not duplicated here.

**0 fixed in this file's own declared scope** (both real changes this window
were already applied, tested and merged by other work before this pass
began), **0 new findings**.

### Completion gate (pass 19)

| Check                                                                               | Result                                                      |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, via `python3.13 -m flake8`)         | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1, via `python3.13 -m black`) | ✅ clean, 3668 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                         | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                   | ✅ single head `f4a8c2e6b9d1`, 857 revisions                |
| `python3 scripts/check_route_permissions.py --strict`                               | ✅ 348 routes, 0 errors, 0 warnings                         |
| `python3.13 scripts/generate_schema_docs.py --check`                                | ✅ up to date                                               |
| Scoped backend pytest (`-k "equipment or shift_completion or shift_report"`)        | ✅ 923 passed, 1 pre-existing environment skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                  | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                       | ✅ 0 errors, 0 warnings                                     |

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `gh api .../pulls` fresh rather than trusting this note.

---

## Pass 18 (2026-11-29) — app-review B7 pass 6's 10 fixes re-verified from the security lens, a stale header line-count corrected, 0 fixed in this file, 0 new findings

**Watchdog pickup.** No other Claude session is running on this machine for
this rotation (the dedicated `/loop 30m /security-review` session has
remained unreachable through every prior pass in this file). PR #4775
(Feature 13, Apparatus & NFC, pass 25) had just merged (`e8950ef21`); a fresh
`list_pull_requests` (state=open) found 0 PRs with a `claude/security-review-`
head branch, and row 14 (Equipment check & shifts) was confirmed the next `🔄`
row (the caller had already marked it so).

**Baseline** `92b96ae07` (PR #4685's merge, pass 17 — resolved via
`pull_request_read` since this clone is shallow and the raw SHA is not
guaranteed an ancestor; `gh api .../compare` is the source of truth here, per
this rotation's own established workaround) to head `e8950ef21` (PR #4775's
merge, current `main`). `gh api .../compare` restricted to this feature's six
declared backend files plus `equipment_check_pdf.py` shows real change in
four: `equipment_check.py` (+2/−0), `schemas/equipment_check.py` (+3/−0),
`equipment_check_pdf.py` (+4/−1), `equipment_check_service.py` (+138/−35),
`shift_completion_service.py` (+4/−0); `shift_completion.py` and
`schemas/shift_completion.py` are byte-identical to pass 17.

### The window's real delta is `979706bc1` — app-review's own fixes (EC2-9…EC2-24), already correct; re-verified from the security checklist rather than re-applied

Commit `979706bc1` ("fix(equipment-check): app-review B7 pass 6 — 10 fixed, 6
flagged", outside this rotation, `docs/app-review/equipment-check.md`'s own
**Pass 6**) is the entire non-trivial diff in this window for this feature.
App-review's own write-up states every fix there carries a test that failed
on the unfixed code (this rotation's own Pitfall #37 discipline) — read that
pass's 10 fixes and 6 owner-flagged items (already mirrored into
`docs/KNOWN_LIMITATIONS.md`'s "Equipment Checks — Decisions From App Review B7
Pass 6" section) and re-checked the touches landing inside this feature's own
files against this rotation's seven dimensions, rather than re-deriving or
re-applying what that pass already did correctly:

- **EC2-17 (standalone-check retry) — dimension 6/Pitfall #36, idempotency
  verified.** `equipment_check.py`'s only change is a new `except
EquipmentCheckConflictError` branch (→ 409) around `submit_standalone_check`
  (previously only `ValueError` → 400 was caught, so a conflict raised there
  would have been an unhandled 500). `StandaloneEquipmentCheckCreate` gained
  `client_submission_id` (schema), and `submit_standalone_check` now looks up
  an existing row by `(organization_id, client_submission_id)` **before**
  consulting any template state, and again on `IntegrityError` from the
  insert (the race-loser path) — the same shape `submit_check` (the shift
  path) already used, confirmed by reading both in full. The uniqueness is a
  **pre-existing** DB constraint (`shift_equipment_checks` already carries a
  unique `(organization_id, client_submission_id)` index from migration
  `a17c4e9d2b61`, 2026-08-22) — no new migration needed, and the replay
  lookup (`_standalone_replay`) filters `organization_id` explicitly (no XC-3
  gap) and refuses (409, not silently returning someone else's record) when
  the matched row's `shift_id`/`template_id` don't match the current request
  — matching Pitfall #36's "name the id, constrain it, test the double
  delivery" shape exactly.
- **EC2-16 (finishing a draft check now alerts/flags like a first submit) —
  dimension 3, no new by-id surface.** The new `_failure_alert_items`
  classmethod is a pure extraction of `submit_check`'s existing per-item logic
  (byte-for-byte, confirmed by diff) so `complete_incomplete_check` can call
  it too; `complete_incomplete_check`'s own org-scoping and ownership check
  (`check.checked_by == checked_by` unless `allow_any`, read in full at
  `equipment_check_service.py:2703-2730`, with its own IDOR-prevention
  comment) is unchanged and runs before any of this new code executes — the
  alert/flag calls operate on a `check` object already proven in-org and
  owned by the caller (or a manager). `_send_check_failure_notification`'s own
  `checked_by`/`template_id` reads are both ids drawn from that same
  already-validated check, not client input.
- **EC2-15 (expiry reads the earliest lot, not the item's stale column) — no
  tenant-isolation surface**, since `_resolve_expiration` only reads fields
  already loaded off an org-scoped `tmpl_item`/`CheckItemDeployedLot`
  collection; confirmed no new query was added, only a different read path
  (`cls._soonest_expiration(tmpl_item)` in place of `tmpl_item.expiration_date`).
- **EC2-14 (check-detail PDF prints INCOMPLETE, not FAIL)** — a label-mapping
  change in `equipment_check_pdf.py`'s pure formatting function, no query, no
  new exposure.
- The other six fixes (EC2-9/10/11/12/13/18) are frontend-only or touch files
  outside this feature's declared scope (`EquipmentCheckForm.tsx`,
  `ChecklistsAdminPage.tsx`, the end-of-shift reminder task) and are
  app-review's own to carry, not re-reviewed here beyond the backend pieces
  above.

### `shift_completion_service.py`'s +4/−0 — unrelated, no security surface

The only change is `get_trainee_stats` gaining a `rated_reports` count
alongside the existing `avg_rating` aggregate (from `ace44e41b`, "Show what
each scored evaluation figure is made of" — a Training/Scheduling feature
giving every scored evaluation figure a breakdown, outside this rotation's
scope). It is a read-only `func.count()` added to an existing, already
org-scoped aggregate query (`base_filter`, unchanged) and returned alongside
the existing fields — no new by-id lookup, no new route, no change to who may
call `get_trainee_stats` (still `training.manage`, per the route inventory
below).

### A stale line count in this file's own header, corrected

This file's header had carried `equipment_check_service.py` at "6,934 L,
byte-identical this pass" and `shift_completion_service.py` at "2,134 L,
byte-identical this pass" since pass 17. Checked both against the actual
pass-17 baseline commit (`92b96ae07`, via `gh api .../contents`, not the
working tree) rather than taking the prior header's word for it: the real
counts at that commit were **7,106 L** and **2,622 L** — the header was wrong
by 172 and 488 lines respectively, pre-existing inaccuracies this pass did not
introduce. Corrected above to the current, re-measured counts (7,209 L and
2,626 L, both consistent with this window's own `+138/−35` and `+4/−0`
diffstats added to the corrected baselines). A line count is bookkeeping, not
a security finding, but a reader comparing "byte-identical" against a wrong
number has no way to know it is wrong without re-measuring, so it is recorded
here rather than silently re-typed.

### Fresh route re-enumeration (not diff-based)

By AST decorator walk (`ast.walk`, matching every prior pass's method, not
grep): `equipment_check.py` **54** routes, `shift_completion.py` **22**
routes — both unchanged from pass 17, and matching the file's own route-table
math (54 + 22 = 76) every pass since 14 has stated. Every route's
`Depends(...)`/`dependencies=[...]` gate was read directly (not inferred from
the function signature alone — `GET /templates/{id}/changelog` carries its
`inventory.check_manage` gate on the decorator's `dependencies=` kwarg, not a
parameter default, the same trap pass 5 already recorded) and cross-checked
against `tests/permissionless_route_baseline.txt`: the registry lists exactly
the same 4 equipment-check routes (`download_csv_sample`, `get_check_log`,
`get_my_checklist_history`, `get_my_checklists`) and 11 shift-completion
routes this pass independently found gated on bare `get_current_user`, with
no entry for a route that no longer exists and no bare-auth route missing
from it. `python3 scripts/check_route_permissions.py --strict` (345 routes
repo-wide now, up from pass 17's 339 — the +6 is other features' work in the
window, not this one) returned 0 errors/0 warnings, confirming the mechanical
check agrees.

### Tenant-isolation sweep of both services (dimension 3), beyond the window's diff

Per this pass's prompt to re-verify rather than only diff-read: swept both
service files (`equipment_check_service.py`, `shift_completion_service.py`)
for every `select(Model).where(...)` whose immediately-following filter
clause does not literally contain `organization_id` (a script, not a manual
skim, to avoid a truncated read passing as clean). It flagged 16 call sites;
each was read in full and is a parent-resolved child query or a filter built
through an unpacked `*filters`/`*base_filter` variable that does carry
`organization_id` a few lines earlier (a false positive of the literal-text
search, not a gap) — for example `get_last_check_results`/
`get_last_check_seals`/`get_item_check_history` resolve the organization-owned
parent (`ShiftEquipmentCheck`, itself filtered on `organization_id` via
`*filters`) before querying its items/seals/shift by the parent's own id;
`replace_compartments`/`add_items_bulk`/`delete_items_bulk` resolve
`template_id`/`compartment_id` org-scoped via `get_template`/
`_get_compartment` before any unqualified child query runs; `_get_user_name_map`
is only ever called with ids drawn from already org-scoped rows
(`checked_by` on an org-scoped check, `restock_reported_by` on an item
resolved through an org-filtered template join) at every one of its 8 call
sites, checked individually. No new or previously-unrecorded XC-3 gap found.
`.ilike()`/`.like()` (3 call sites, all in `equipment_check_service.py`) all
pass `escape=LIKE_ESCAPE_CHAR`, confirmed by reading each (the escape kwarg
sits on the next source line in all three, which a bare `grep -v "escape="`
on the same line would have missed — read directly instead of trusting the
one-line grep). The CSV export (`equipment_check.py:1620`) uses
`SafeCsvWriter`, confirmed by import and call site, not grep alone.

### Re-verified: every prior open item

- **EC-17** (MED, FLAGGED — a non-draft report's substantive fields stay
  editable by its filing officer indefinitely on a review-off department) —
  re-confirmed OPEN/FLAGGED. `shift_completion_service.py`'s only change this
  window (`rated_reports`) is nowhere near `update_report`/
  `_return_edited_report_to_review`; unaffected.
- **EC-8 residual** (two harmless read-before-validate-turned-org-scoped and
  read-after-validate by-id reads, used only for changelog text) — unchanged,
  still accurate per pass 1's original disposition.
- **EC-7 residual** (submit endpoints on `inventory.check_submit` OR
  `.check_manage` rather than a narrower grant — an intra-org permission
  granularity call, owner-accepted) — unchanged; this window's only
  endpoint-file change is the new `except EquipmentCheckConflictError` branch,
  which touches no permission dependency.
- **EC-11** (compliance metrics — resolved 2026-10-11, EC-11 "built") —
  unaffected.
- App-review's own open items (lot-quantity locking without `FOR UPDATE` on
  `set_item_quantity`/`update_deployed_lot`/the count reconcile; resuming an
  unscheduled check filing a new record instead of completing the draft; the
  overnight-shift/missed-check boundary cases; EC2-19 through EC2-24) are that
  rotation's own open items, already mirrored verbatim into
  `docs/KNOWN_LIMITATIONS.md`'s "Equipment Checks — Decisions From App Review
  B7 Pass 6 (2026-11-26)" section — re-read there and found current and
  correctly recorded; not duplicated into this file. None of them is a
  tenant-isolation, authz or injection finding under this rotation's seven
  dimensions — they are correctness/availability/product-decision items,
  which is why app-review (not this rotation) owns them. The locking item
  (EC2-21, "completing a check twice at once") is the one with a Pitfall #27
  flavor; it needs a migration (a unique key on `(check_id, template_item_id)`
  settling any duplicates already stored) and is correctly left FLAGGED there
  rather than fixed here, matching this rotation's own rule against
  implementing a migration-requiring fix without an owner decision.

**0 fixed in this file's own declared scope** (app-review's 10 fixes were
already applied, tested and merged by other work before this pass began;
this pass's job was re-verifying them against the security checklist, which
found nothing to add), **0 new findings**.

### Completion gate (pass 18)

| Check                                                                                                                                                                                                | Result                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, installed fresh this pass via `python3.13 -m pip install`)                                                                                           | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                                                                             | ✅ clean, 3588 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                                                                          | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ single head `7c3e9a51b2d4`, 847 revisions                |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 345 routes, 0 errors, 0 warnings                         |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                 | ✅ up to date                                               |
| Scoped backend pytest (`-k "equipment or shift_completion or shift_report"`)                                                                                                                         | ✅ 919 passed, 1 pre-existing environment skip (`py_vapid`) |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 209 passed                                               |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                                                                                                                        | ✅ 0 errors, 0 warnings                                     |

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 17 (2026-11-25) — small cross-cutting landing (document provenance), stale app-review doc corrected, 0 fixed in this file, 0 new findings

**Watchdog pickup.** No other Claude session is running on this machine
(`ListAgents` → "No reachable agents"), consistent with the dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
remaining unreachable through every prior pass. PR #4684 (Feature 13,
Apparatus & NFC, pass 24) had just merged (`4ad542a49`); a fresh
`list_pull_requests` (state=open) found 0 PRs with a `claude/security-review-`
head branch, and row 14 (Equipment check & shifts) was confirmed the next
`⬜` row by reading the rotation table directly.

**Baseline** `f0547e6ae` (PR #4452's merge, pass 23 of Apparatus & NFC — the
commit pass 16 itself was baselined from, since EC's own pass-16 PR #4464 sits
behind it on a side branch) to head `4ad542a49` (PR #4684's merge, current
`main`) — a genuine ancestor (`git merge-base --is-ancestor` succeeds).
`git diff --numstat` restricted to the six declared backend files shows real
change in exactly one: `equipment_check.py` (+15/−4). The other five —
`shift_completion.py` and both service and schema file pairs — are
byte-identical to pass 16.

### `equipment_check.py` — a new, already-landed, already-escaped feature: report numbers and a preparer line on exported PDFs

Commits `daeb28002` ("Give every document its department identity, a report
number and a handling banner") and `79e184c98` ("Offer signature lines on
report PDFs, by a tick-box at download") — both outside this rotation, an
owner decision dated 2026-11-21 — add a `report_number_for`/`preparer_label`
pair (`app/services/document_provenance.py`, new) and a `signature_lines`
query flag to `export_pdf`'s three report types (compliance, failure log,
check-detail).

- **`report_number_for`** calls `new_report_number(await
resolve_org_today(db, organization_id))` (`app/utils/report_number.py`) —
  `RPT-YYYYMMDD-` plus 4 characters from `secrets.choice` over a
  Crockford-base32-style alphabet (cryptographically random, not sequential,
  by the same owner decision — the module docstring states why no counter
  table or locked increment is needed: collision risk is ~1-in-a-million per
  same-day pair, and the audit row still disambiguates by time and member if
  it ever happens). No client input, no org-scoping question to ask.
- **`preparer_label`** takes only `current_user` — `full_name` (the caller's
  own, already-known name) plus their `OperationalRank.display_name`, looked
  up filtered on `OperationalRank.organization_id ==
str(user.organization_id)` **and** `rank_code` **and** `is_active` — org-
  scoped, no client-supplied id, degrades to the bare name on no match
  (never prints a raw rank code). No new by-id surface.
- **Injection/exposure (checklist item 4).** Read the full render path:
  `equipment_check_pdf.py`'s three generators pass `generated_by`/
  `report_number`/`signature_lines` straight through to
  `pdf_report_kit.ReportMeta`; the letterhead facts strip and the signature
  block both wrap every value in `esc(...)` before building a `Paragraph`
  (`pdf_report_kit.py:452`, `:542`, `:551` — markup-parsing sinks); the
  footer draws `generated_by` straight onto the canvas with
  `canvas.drawString`, which the module's own comment correctly notes is not
  a markup parser and needs no escaping. `report_number` carries no
  attacker-reachable content regardless (server-random). Not a new finding —
  the escaping discipline already in place for the pre-existing
  `generated_by=current_user.full_name` parameter (reviewed pass-over-pass
  since pass 1) is unchanged by this rename/addition.
- **Audit logging (Pitfall #33).** `_audit_equipment_export`'s
  `event_data` now also carries `report_number` via the existing
  `**parameters` splat at both PDF call sites — an id-shaped generated
  string, not free text, matching the pattern this rotation has checked at
  every prior pass.
- No new route (`export_pdf`'s route count is unchanged — this only adds one
  `Query(False)` parameter and two local variables); route re-enumeration
  below confirms no route was added or removed anywhere in the file.

`document_provenance.py` and `report_number.py` are new, shared,
cross-cutting files (used by other export endpoints across the app, by the
same owner decision) — reviewed here only for this feature's own call site,
per the scoping discipline prior passes use for cross-cutting landings (e.g.
`list_within_detail_limit` at EC pass 13, lot-recall at EC pass 12); their
other call sites belong to whichever feature's rotation row reaches them
next.

### Found while re-verifying prior app-review findings: EC2-3 was already fixed, but `docs/app-review/equipment-check.md` still read 🚩 OPEN

Per Step 2, re-checked `docs/app-review/equipment-check.md` for its two
`🚩`-marked items before reviewing new code. EC-11 (hardcoded compliance
metrics, a feature gap) is correctly still open — untouched this pass. **EC2-3**
("the other client FKs reachable through the item/compartment update loops —
`inventory_item_id`/`equipment_id` on items, `parent_compartment_id` on
compartments — are not validated") was not: `EquipmentCheckService.update_item`
(`equipment_check_service.py:1275`) calls `_validate_item_fks`, which rejects an
out-of-org `inventory_item_id`/`equipment_id` via `is_in_org` — the method's own
docstring cites "EC2-3 / EC2-4" by name — and `update_compartment` (`:706`)
calls `_validate_compartment_parent`, which resolves a reassigned
`parent_compartment_id` through the org-scoped `_get_compartment` and
additionally requires it share the compartment's own `template_id` (tighter
than the finding even asked for) plus a cycle check. Both read in full, both
call sites confirmed (`add_item` and `update_item` for the FK validator;
`update_compartment` for the parent validator). The fix landed in commit
`f37e67603` (merged 2026-11-11) — two weeks before this pass, and outside both
the app-review and security-review rotations, which is why neither caught the
doc going stale. Corrected `docs/app-review/equipment-check.md`'s EC2-3 entry
to ✅ FIXED, citing the commit and the two helpers, as this rotation's own
"a module doc that contradicts the code gets corrected" rule requires.

### Route re-enumeration

By AST (not grep, matching pass 14/16's method): `equipment_check.py` **54**
(unchanged), `shift_completion.py` **22** (unchanged). Matches pass 16
exactly.

### Re-verified: every prior open item

**EC-17 status correction: RESOLVED, not OPEN/FLAGGED as this pass's own text
above (and pass 16's before it) wrongly carried forward.** Pass 13
(2026-10-29) already moved EC-17 from FLAGGED to **FIXED** after reading
`_return_edited_report_to_review` in full and running its four tests
directly; `docs/KNOWN_LIMITATIONS.md`'s EC-17 entry has been headed
"resolved 2026-10-27" since that pass. Pass 16 then re-marked it
OPEN/FLAGGED with no cited regression, and this pass's own text above
repeated that unverified claim rather than checking it. Re-read
`ShiftCompletionService.update_report` directly this correction: a
review-required org still returns an edited approved/flagged report to
`pending_review` (pass 13's fix, unchanged); a review-off org leaves it
approved **and now restates its training credit in place**
(`_restate_credit`, `update_report` lines ~1922-1931) — the owner decision
of 2026-11-01, resolved 2026-11-04, that closed the one residual gap
(credit staying stale for a review-off department) `docs/
KNOWN_LIMITATIONS.md` documents in detail. No forced second check on a
review-off department's edit is the owner's deliberate design for that
setting, not an unresolved finding. **EC-8**'s residual (the two harmless read-after-validate cases in
`add_item`/`update_item`, left as-is by app-review's own pass 1) — same file,
untouched, still accurate. **EC-7 residual** (submit endpoints on bare auth,
an intra-org granularity decision, owner-accepted) — `equipment_check.py`'s
only change this pass is additive (one query param on `export_pdf`); the
submit endpoints' permission dependencies are untouched, confirmed by the
diff above showing no other hunk.

**0 fixed by this pass in `EC-14`'s own declared scope** (EC2-3's fix, like
EC-17's and EC-8's before it, had already landed by other work; this pass's
job was finding that the record hadn't caught up, and correcting it), **0 new
findings**.

### Completion gate (pass 17)

| Check                                                                                                                                                                                                | Result                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                                                                                      | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                                                                             | ✅ clean, 3520 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                                                                          | ✅ clean                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ single head `d41f7a2c9e58`, 840 revisions                |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 339 routes, 0 errors, 0 warnings                         |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                 | ✅ up to date                                               |
| Scoped backend pytest (`-k "equipment or shift_completion or shift_report"`)                                                                                                                         | ✅ 910 passed, 1 pre-existing environment skip (`py_vapid`) |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ all passed                                               |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                                                                                                                                                        | ✅ 0 errors, 0 warnings                                     |

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 16 (2026-11-20) — real delta (defense-in-depth already landed elsewhere), 0 fixed, 0 new findings

**Watchdog pickup.** No other Claude session is running on this machine
(`ListAgents` → "No reachable agents"), consistent with the dedicated
`/loop 30m /security-review` session remaining unreachable through every
prior pass. PR [#4452](https://github.com/thegspiro/the-logbook/pull/4452)
(Feature 13, Apparatus & NFC, pass 23) had just merged (`f0547e6ae`); a
fresh `list_pull_requests` (state=open) found 0 PRs with a
`claude/security-review-` head branch, and row 14 (Equipment check &
shifts) was confirmed the next `⬜` row.

**Baseline** `b26eb8b4f` (PR #4111's merge, pass 15) to head `f0547e6ae`
(PR #4452's merge, current `main`) — a genuine ancestor
(`git merge-base --is-ancestor` succeeds). `git diff --numstat` restricted
to the six declared backend files shows real changes in four:
`equipment_check.py` (+63/−7), `shift_completion.py` (+34/−11),
`equipment_check_service.py` (+15/−23), `shift_completion_service.py`
(+10/−1); both schema files are byte-identical to pass 15.

### `equipment_check.py` — org-scoped a prior unscoped lookup, added export audit logging — already landed, not this rotation

Commit `aee1fe14200` ("Fix escaped text in PDF table cells; audit
member-data PDF exports", outside this rotation) did three things inside
this feature's scope, all verified correct by reading the current code:

- **XC-3 fix:** `export_pdf`'s check-detail branch's `checked_by` lookup —
  previously a bare `select(UserModel).where(UserModel.id ==
str(check.checked_by))` with no org filter — now also filters
  `UserModel.organization_id == current_user.organization_id`. The id
  originates from `check.checked_by` on an already org-scoped check record,
  so this was defense-in-depth rather than a reachable cross-tenant read,
  but it closes the gap outright. No prior pass's findings file names this
  line, so it is recorded here as already-fixed rather than carried forward
  as newly found.
- **Audit logging (Pitfall #33):** a new `_audit_equipment_export` helper
  fires one `log_audit_event` per CSV/PDF export
  (`equipment_check_report_exported`), carrying `report_type`, `format`,
  and the query parameters used (`apparatus_id`, `template_item_id`,
  `check_id`, date range) — ids and enums only, no free text, matching the
  pattern this rotation's other passes have checked for. A rejected export
  (bad `report_type`) writes nothing, confirmed by the call sites sitting
  after the validation branches.
- **Defense in depth:** the CSV/PDF `Content-Disposition` filenames are now
  quoted (`filename="…"`); both are built from a validated `report_type`
  enum or an id slice, never free text, so this closes a theoretical gap
  rather than a reachable one.
- Unrelated to this feature's scope: the same commit also wrapped PDF
  generation in `asyncio.to_thread` (an event-loop-blocking fix, not
  security) and threads `generated_by=current_user.full_name` into the PDF
  footer (the caller's own name, already known to them — no disclosure).

No new route; `export_csv`/`export_pdf` are unchanged permission-wise
(still `inventory.check_view`, the officer-only-view decision re-confirmed
OPEN by pass 11 — see `docs/module-audit/equipment-check.md`'s EC-7
residual, closed as an owner-accepted intra-org granularity call, not
reopened here).

### `shift_completion.py` — separation of duties tightened: a role reviewer may no longer review a report they filed, or one not awaiting review

Commit `db7e4994566` ("Keep a role reviewer off shift reports they filed
and reports not awaiting review", outside this rotation) extends
`_not_about_reviewer` (previously: a role reviewer may not review a report
_about_ themselves) to also exclude a report they _filed_
(`report.officer_id`), and adds `_role_review_refusal`, which additionally
refuses review of a report not in `("pending_review", "flagged")` — a
training-manager-exempt role reviewer could previously reach
`review_report`/`batch_review_reports` against a draft (not yet released
by its officer) or an already-approved report. Both new checks run in
`review_report` and `batch_review_reports`, replacing the narrower inline
check; `training.manage` holders are unaffected ("as before," per the
docstring, and confirmed — `_manages_training(user)` short-circuits both
functions unchanged). This is checklist item 2's separation-of-duties rule
(the reviewer cannot be the subject) extended to cover "cannot be the
filer" too — a strict tightening, no new route, no permission string
changed.

### `equipment_check_service.py` — alert recipients now resolve through the shared, current-member-aware helper

Commits `226930a207d` and `2cb04769af5` (outside this rotation) replace
`_notify_on_failure`'s raw `org.settings.get("equipment_check_alerts",
{})` dict reads with the typed `EquipmentCheckAlertSettings.from_stored()`
(defaults on malformed JSON, Pitfall #19) and its direct
`Role`/`user_positions` role-lookup query with
`position_recipients.current_holder_ids()`. Read both helpers in full:
`current_holder_ids` filters `Position.organization_id`,
`User.organization_id`, `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` and
`User.deleted_at.is_(None)` — **tighter** than the code it replaced, which
joined on `Role.organization_id` alone and had no active-member filter at
all, so a departed member holding the alerted role would have kept
receiving equipment-check-failure notices naming other members' checks.
Not a new finding (the prior behavior over-notified rather than leaked
across tenants, and the fix already shipped), but recorded as the
Pitfall #32-class gap it closed.

### `shift_completion_service.py` — manual batch crew now validated in-org and current (XC-1 / Pitfall #32)

Commit `d7637cde0a7` ("Refuse former members on the member-picker write
paths", outside this rotation) adds `assert_current_members(self.db,
crew_member_ids, organization_id, label="crew members")` before a manual
batch report's crew is processed — but only `if not shift_id`, with a
comment explaining why: a shift-linked batch's crew comes from the shift's
own roster, where a member who has since left still correctly earns
credit for work already performed, so checking there would wrongly refuse
a legitimate credit. Read `assert_current_members` in full
(`app/utils/org_scoping.py:129`): it is org- and status-scoped, raises
`ValueError` (→ 400) rather than silently dropping, and takes a `keep` set
(unused at this call site) so an existing record naming a now-former
member is never retroactively broken. The matching frontend fix
(`ManualShiftReportPage.tsx` now filters `userService.getUsers()` through
`isActiveAccount()` before populating the crew picker) prevents the case
client-side too, so the 400 is a backstop, not the primary guard.

### Frontend — `useSessionDraft`/`sessionDrafts.ts` (new, 104 L) reviewed for PHI and storage discipline

`ManualShiftReportPage.tsx` is the first adopter of a new shared hook. Read
`frontend/src/utils/sessionDrafts.ts` and `hooks/useSessionDraft.ts` in
full: `sessionStorage` (not `localStorage`, so a shared station computer
keeps nothing past the tab), keys namespaced by signed-in user id (so a
draft is never restored to a different member), every storage call
wrapped in `try/catch` (a full or unavailable store degrades to "not
drafted," never breaks the form), and `clearAllSessionDrafts()` is wired
into `purgeLocalMemberData.ts`'s logout purge — confirmed by grep, not
re-derived. The module docstring states the rule this feature's draft
follows: no PHI is ever drafted, and `ManualShiftReportPage`'s own
`ShiftReportDraft` interface comment says why this form's fields qualify
(apparatus, times, call types, narrative, crew, evaluations — no medical
or emergency-contact fields). `ShiftReportsTab.tsx`'s pre-existing
`localStorage`-backed draft (`shiftReportDrafts.ts`, unchanged this pass)
is a separate, older mechanism this pass did not migrate — noted, not
flagged, since it predates this review and carries the same category of
data.

The rest of the frontend delta (`EquipmentCheckReportsPage.tsx`,
`EquipmentCheckTemplateBuilder.tsx`, `ShiftReportPage.tsx`,
`ShiftReportsTab.tsx`'s `StatGrid`/race-guard changes) is cosmetic
(contrast-tier color bumps, `rwd-table` reflow classes, a shared
`StatGrid` layout swap) or a stale-response race guard
(`rosterFor` ref) with no security surface; read in full, no
blocking-dialog/XSS/bare-`toHaveBeenCalledWith()` pattern found.

**EC-17 re-confirmed OPEN/FLAGGED, unaffected.** The underlying gap (no
forced re-review for a review-off department) is untouched by this
window's changes; the separation-of-duties tightening above narrows _who_
may review, not whether review is forced.

**0 fixed, 0 new findings.** `docs/module-audit/equipment-check.md` and
`docs/app-review/equipment-check.md` re-grepped for `🚩`/`OPEN`/`FLAGGED`
— both zero for this feature (app-review's pass 5 explicitly closed the
two items passes 3/4 had carried as still-flagged; module-audit carries no
open marker at all). Route count re-confirmed unchanged (54 + 22 = 76, by
AST decorator walk, matching pass 15). No migration in the window touches
`shift_completion_reports`, `shift_template_equipment_checks`, or any
`shift_equipment_check*` table (checked by content grep across every
migration file changed in the window, not just filename).

**Completion gate:** `flake8`/`black --check`/`isort --check-only` on
`app/ tests/ alembic/` all clean; `validate_migrations.py --strict` — 788
revisions, single head `790a86084359`; `check_route_permissions.py
--strict` (repo root) — 327 routes, 0 errors/0 warnings; scoped backend
pytest (`-k "equipment or shift_completion or shift_report"`, run under
`python3.13`) — 587 passed, 1 pre-existing environment-only skip
(`py_vapid`); standing guard suites (capacity locking, org-scoping
ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table
tolerance, account-status gates, log-call shape, baseline member grants)
— 203 passed; `npm run typecheck` — 0 errors; `npm run lint` — 0 errors,
0 warnings; scoped `npx vitest run` (inventory module + this feature's
own page/hook tests) — 2058 passed (132 files).

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 15 (2026-11-06) — real delta (credit restatement on an edited, already-approved report), 0 fixed, 0 new findings

**Watchdog pickup.** No other Claude session is running on this machine
(`ListAgents` → "No reachable agents"), consistent with the dedicated
`/loop 30m /security-review` session remaining unreachable through every
prior pass. PR [#4109](https://github.com/thegspiro/the-logbook/pull/4109)
(Feature 13, Apparatus & NFC, pass 22) had just merged; a fresh
`list_pull_requests` (state=open) found 0 PRs with a `claude/security-review-`
head branch. Row 14 (Equipment check & shifts) is confirmed the next
pending feature — row 13 is now ✅ and this is the next one in sequence.

**Baseline** `2a96a177d` (PR #3927's merge, pass 14) to head `0d2a8d2fa`
(PR #4109's merge, current `main`). `git log --no-merges` restricted to
this feature's declared backend files (`equipment_check.py`,
`shift_completion.py`, `equipment_check_service.py`,
`shift_completion_service.py`, `schemas/equipment_check.py`,
`schemas/shift_completion.py`) returns exactly **one** non-merge commit,
`71a6fd75c` ("scheduling+training: build batch 4 of the owner's 2026-11-01
decisions"), read in full. It touches only `shift_completion.py` (+17) and
`shift_completion_service.py` (+332/−30); `equipment_check.py`,
`equipment_check_service.py`, and both schema files are byte-identical to
pass 14's baseline (confirmed via `git diff --stat`). The rest of that
commit (external-shift-hours approval, open-swap notices, certification
match keys, the training-enrollment duplicate-route removal) is Scheduling
and Training's own declared scope, not reviewed here.

### `shift_completion.py` — one new audit event, no new route, no permission change

`update_shift_report` (`PUT /shift-reports/{id}`) gained a second,
conditional `log_audit_event` call (`shift_report_credit_restated`) fired
only when the service hands back a non-empty `credit_restatement`. The
event's `event_data` carries `report_id`, `trainee_id`, and the
restatement's `credits`/`skill_signoffs_added`/`skill_signoffs_removed`
lists — ids and counts only, no free text (Pitfall #33). No new route; the
existing permission gate (filing officer only, or a `training.manage`
holder for a draft whose officer's account was deleted — unchanged,
`_authorize_report_filing` and the org-scoped `get_report` existence check
both still run before the service call) is untouched. Route count
re-confirmed unchanged (54 + 22 = 76, by `grep -c` over both files' route
decorators, matching pass 14).

### `shift_completion_service.py` — EC-3's owner decision: an edit to an approved report now restates its credit instead of leaving it stale

**What changed.** Owner decision 2026-11-01: where a department has
disabled report review, editing an already-`approved` report's
credit-bearing fields (`hours_on_shift`, `calls_responded`, `call_types`,
`skills_observed`, `enrollment_id` — the new `CREDIT_INPUT_FIELDS`
constant) now re-runs the same credit calculation the original approval
ran, through `_restate_credit` → `_trigger_deferred_progress(...,
restate=True)`, instead of leaving the trainee's recorded progress stale
against the edited figures. Before this pass, `update_report` only ever
triggered credit on the _first_ transition into `approved`
(`not was_released and report.review_status == "approved"`); a later edit
to an approved report's hours or call types changed the stored report but
never touched `RequirementProgress` — a correctness gap, not previously
flagged as a security finding because nothing could be double-credited by
it (confirmed in pass 11's EC-17 writeup, reproduced below).

**Verified org-scoped and permission-gated, same as the pre-existing path.**
`update_report` resolves `report` via `get_report(report_id,
organization_id)` plus a redundant `report.organization_id !=
str(organization_id)` check, and only the filing officer (or a training
manager for an orphaned draft) may reach the update at all — the new branch
runs on that same already-validated `report` object; it introduces no new
by-id lookup and no new caller. (#14)

**Verified idempotent, matching Pitfall #36's shape.** The credit ledger
(`RequirementProgressCredit`, pre-existing — not introduced this pass) has
a unique constraint on `(progress_id, source_type, source_id)`, keyed on
the shift report's own id; `apply_requirement_credit(..., restate=True)`
and `reverse_credits_for_source_except(...)` (both pre-existing in
`training_program_service.py`, already used by the training-session reopen
flow) are the only mutation paths, and both resolve the target progress
row through `_get_org_scoped_progress`. `_update_requirement_progress`'s
new `credited_units` lookup filters `RequirementProgressCredit` by
`source_id == report_id` with no explicit org filter, but the enrollment
query it feeds into still filters `ProgramEnrollment.organization_id ==
organization_id` — a cross-org `source_id` collision would require two
reports in different organizations sharing the same UUID primary key,
which the id generator does not produce. A requirement a restated report
no longer feeds has its credit reversed by
`reverse_credits_for_source_except`, scoped the same way. Confirmed by
reading `apply_requirement_credit` and `reverse_credits_for_source_except`
in full (`training_program_service.py:4091`, `:4391`) — neither changed in
this window; only this pass's new caller is new.

**Not exposed to the frontend.** `credit_restatement` is a transient,
non-persisted attribute (`TYPE_CHECKING`-only annotation on
`ShiftCompletionReport`, `training.py:2626`) used solely to carry the
audit-log payload back to the endpoint; it is not a model column and does
not appear in `ShiftCompletionReportResponse` — confirmed by grep.

**EC-17 interaction — tightens the existing gap rather than worsening it.**
Pass 11's EC-17 finding (filing officer can edit a report's substantive
fields indefinitely once review is off; FLAGGED, re-confirmed OPEN every
pass since) explicitly noted that such an edit did **not** move training
credit, so "the integrity risk is to the record itself ... not to
double-counted credit." This pass changes exactly that clause: on a
review-off department, the edit now _does_ move credit — correctly,
through the idempotent ledger, with its own audit event. This raises what
an indefinite, unreviewed edit can do (it now also corrects — or could be
used to inflate — a trainee's certification/requirement progress, not just
the narrative) but does not change who can do it or widen any permission;
it replaces a silent staleness bug with an audited, idempotent
recalculation. EC-17 itself is unchanged and stays OPEN/FLAGGED: the
underlying gap (no forced re-review for a review-off department) is a
deliberate, owner-accepted tradeoff this pass did not touch. Mirrored note
added to EC-17's entry below rather than filed as a new finding, since
nothing here is newly reachable or newly unauthorized — see Pass 11's
EC-17 section for the full writeup and disposition.

**0 fixed, 0 new findings.** All findings from passes 1–14 re-confirmed:
grepped this file and `equipment_check_service.py` for every prior
finding's cited line range — none moved. `docs/module-audit/*.md` and
`docs/app-review/*` carry no open items for either endpoint file (grepped
for `🚩`/`OPEN`/`FLAGGED`, zero results for this feature). New test:
`tests/test_shift_report_credit_restatement.py` (422 L, landed with the
reviewed commit) exercises the restatement path directly, including the
reversal-of-a-no-longer-fed-requirement case; read in full, matches the
behavior described above.

**Completion gate:** `flake8 app/ tests/ alembic/` — 0 violations;
`black --check app/ tests/ alembic/` — 2,993 files unchanged; `isort
--check-only app/ tests/ alembic/` — clean; `python3
scripts/validate_migrations.py --strict` — 737 revisions, single head
`c6b690cc33d6`; `python3 scripts/check_route_permissions.py --strict` —
303 routes, 0 errors/warnings; scoped backend suite (`-k "equipment or
shift_completion or shift_report or skill_checkoff or credit_restatement or
requirement_progress_credit"`) — 884 passed, 1 pre-existing environment
skip (`py_vapid`); standing guard suites (org-scoping ratchet, capacity
locking, LIKE escaping, CSV sweep, `create_all`-table tolerance, migration
chain, baseline member grants, logging escaping, log-call-shape sweep) —
195 passed; `cd frontend && npm run typecheck` — 0 errors; `cd frontend &&
npm run lint` — 0 errors/warnings (`eslint --max-warnings 10`).

Row 14 → ✅ (pending this PR's merge); next is Feature 15 (Scheduling) —
re-check `list_pull_requests` fresh rather than trusting this note.

## Pass 14 (2026-11-02) — real delta (role-based report review, shift-evaluation credit hooks), 0 fixed, 0 new findings

**Watchdog pickup.** Dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) confirmed unreachable via `ListAgents`
("No reachable agents"). PR #3924 (Feature 13, Apparatus & NFC, pass 21) had
just merged; a fresh `list_pull_requests` (state=open) found 0 PRs with a
`claude/security-review-` head branch. Rotation row 14 confirmed the next
`⬜` by reading the table directly (rows 00–13 all `✅`).

**Baseline** `44cec856c` (PR #3837's merge, pass 13). Re-synced to current
`main` before writing up. `git log --no-merges 44cec856c..HEAD` restricted
to this feature's declared backend files (`equipment_check.py`,
`shift_completion.py`, `equipment_check_service.py`,
`shift_completion_service.py`, `schemas/equipment_check.py`,
`schemas/shift_completion.py`) returns exactly 3 commits, all read in full.

### `e36813ce6` — "Shift reports: the department's reviewer role may review reports"

`report_review_role` (an org setting, previously saved and read by nothing —
`docs/KNOWN_LIMITATIONS.md`'s Scheduling item 2) is now wired: while review
is required, a member holding the chosen position or operational rank
(`REVIEW_ROLE_SLUGS["chief"]` covers `fire_chief`/`deputy_chief`/
`assistant_chief`) may list, read and review pending/flagged reports,
alongside existing `training.manage` holders. New dependency
`require_report_reviewer` replaces `require_permission("training.manage")`
on `get_pending_review_reports`, `get_flagged_reports`, `review_report`, and
`batch_review_reports` — read as an **authorization widening**, not a
permission-string weakening (checklist item 2): it ORs in a second,
config-driven path rather than loosening the existing grant, and
`training.manage` holders keep exactly what they had.

**Separation of duties (checklist item: "the reviewer cannot be the
subject")** is the interesting part, and it is handled correctly:
`_not_about_reviewer(report, user)` exempts `training.manage` holders
(pre-existing behavior, unchanged — a training manager could already review
their own report before this commit; not introduced here) but blocks a role
reviewer from reviewing, or even seeing in the queue, a report about
themselves. Verified at all three sites:

- `get_pending_review_reports`/`get_flagged_reports`: the queue is
  post-filtered (`[r for r in reports if _not_about_reviewer(r, current_user)]`)
  after the existing org-scoped fetch.
- `review_report`: for a non-`training.manage` caller, the report is
  re-fetched org-scoped (`service.get_report(report_id,
current_user.organization_id)`) and refused (403) before the review write if
  it's about the caller.
- `batch_review_reports`: same per-item check inside the loop; a self-report
  in the batch is counted `failed`, not silently skipped or 500'd.

New route `GET /review-access` (lets the UI ask rather than guess) carries
only `get_current_user` — no permission dependency — and is correctly
registered in `tests/permissionless_route_baseline.txt`
(`shift_completion.py::get_review_access`), matching the commit's own claim
that it reveals no report. Dedicated tests
(`backend/tests/test_shift_report_reviewer_role.py`, 6 test methods)
exercise the grant, the chief-rank/position equivalence, a wrong role being
refused, the setting being inert when review is off, training managers
keeping access, and — directly — the self-review exclusion for the queue,
single review, and batch review. All ran green (see Completion gate).

No tenant-isolation change: every new check composes with, rather than
replaces, the org-scoped fetch each call site already had.
`docs/KNOWN_LIMITATIONS.md`'s Scheduling item 2 is already correctly updated
("Resolved (2026-10-31)") — no doc staleness to fix here, unlike AP2-4 at
pass 21.

### `96d2c47ee` / `d4e4cabea` — Shift Evaluations feature's hooks into this file

A new, separate "Shift Evaluations" feature (its own table
`shift_evaluations`, service `shift_evaluation_service.py`, endpoints under
`/training/shift-evaluations`, frontend pages under `pages/training/` and
`pages/scheduling/ShiftEvaluation*`) is not itself in this feature's declared
scope or in `PROGRESS.md`'s rotation table — the bulk of both commits lives
outside `equipment_check.py`/`shift_completion.py` and is left for whichever
rotation row eventually claims it (most of its surface is Training's/
Scheduling's own models and tables). Reviewed here only for the touches
landing inside this feature's own files, per the scoping discipline prior
passes use for cross-feature landings (e.g. Medical Supplies' lot-recall
work in `equipment_check_service.py`, pass 10):

- **`96d2c47ee`** — pure refactor of `shift_completion_service.py`'s
  `_attach_shift_labels`: the apparatus-label lookup is lifted into a new
  public `shift_unit_labels`/private `_shift_unit_labels` pair so Shift
  Evaluations can name a unit the same way. Read in full: the org-scoped
  `Shift`/`Apparatus` query shape is carried over unchanged (still "org-scoped
  even though the ids came from org-scoped reports," per the existing
  comment); no new query, no behavior change to the report path.
- **`d4e4cabea`** — adds `_sync_evaluation_credit(report, organization_id)`,
  called after every commit that changes a report's review state (create,
  review, batch-review, edit-returns-to-review). It re-syncs the shift's
  evaluation credit via `ShiftEvaluationService.sync_credit_for_shift_member`,
  which filters strictly on `organization_id` + `shift_id` + `member_id`
  (read in full, `shift_evaluation_service.py:888-910`) — no unscoped by-id
  read. `get_my_shift_stats`/`get_trainee_stats` gain `evaluation_averages`
  from `ShiftEvaluationService.averages_by_form`, whose underlying query
  (`list_for_member`, `shift_evaluation_service.py:964-983`) filters both
  `organization_id` and `member_id` together — not a bare by-id lookup, so a
  cross-org `trainee_id` on `get_trainee_stats` (officers-only,
  already-reviewed endpoint) returns zero rows rather than another org's
  averages. `batch_create_shift_reports`'s new evaluation-sync loop only
  calls `sync_credit_for_shift_member` with member ids already proven valid
  by that same call's own successful report creation — no new unvalidated
  client-supplied FK.

Frontend touches inside this feature's own pages are display-only
(`ShiftReportPage.tsx` renders `evaluation_averages`; `ShiftReportsTab.tsx`
asks the server via `getReviewAccess()` rather than deciding client-side,
consistent with the backend being the actual enforcement point). No
`window.confirm`/`.alert`/`.prompt`, no `dangerouslySetInnerHTML`, no raw
`fetch(` bypassing the module's axios instance, no `??` on a blank form
value.

### Route re-enumeration

By AST (not grep): `equipment_check.py` **54** (unchanged), `shift_completion.py`
**22** (up from 21 — `GET /review-access`, the one new route accounted for
above; correctly auth-gated and in the permissionless baseline for a stated
reason).

### Re-verified: every prior open item

EC-16 (SAVEPOINT duplicate-report guard), EC-6/EC-13 (in-org FK validation),
EC-7/EC-11 (resolved 2026-10-11) — none of their code paths appear in this
window's 3-commit diff; unchanged. **EC-8** (by-id reads for changelog text
only, no org filter, owner-accepted harmless) — still open/accepted,
untouched this window.

**0 fixed, 0 new findings.**

### Completion gate (pass 14)

| Check                                                                                        | Result                                          |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                                        | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (26.10.1, via `/usr/local/bin/black`)                   | ✅ clean, 2825 files unchanged                  |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                            | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                            | ✅ single head `e059227da2c0`, 694 revisions    |
| `python3 scripts/check_route_permissions.py --strict`                                        | ✅ 286 routes, 0 errors, 0 warnings             |
| `python3 scripts/generate_schema_docs.py --check`                                            | ✅ up to date                                   |
| `pytest tests/ -k "equipment_check or shift_completion or shift_report or shift_evaluation"` | ✅ 783 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                           | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                | ✅ 0 errors, 0 warnings                         |

(The pytest run initially failed on `Unknown column 'required_transports'`
— this worktree's database was one migration behind the concurrently-landed
`e059227da2c0`; `alembic upgrade head` resolved it before re-running. Not an
application defect.)

Rotation row 14 → ✅ (pending this PR's merge); next is Feature 15
(Scheduling) — re-check `list_pull_requests` fresh rather than trusting this
note.

---

## Pass 13 (2026-10-29) — watchdog pickup, EC-17's fix merged and re-verified, 0 fixed, 0 new findings

**Watchdog pickup.** Dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) confirmed unreachable via `ListAgents`
("No reachable agents"). No open security-review PR — confirmed via
`list_pull_requests` (state=open), 0 results among `claude/security-review-`
head branches (the 3 open PRs at the time were all unrelated feature work).
PR #3835 (Feature 13, Apparatus & NFC, pass 20) had already merged
(`1884c171`). Rotation row 14 (Equipment check & shifts) was confirmed the
next `⬜` by reading the rotation table and the prior Open PR note's own
"next feature" pointer.

**Baseline** `58525287` (PR #3741's merge, pass 12). `git diff --stat`
against it, across the full declared scope, found **2 files, +53/−4** —
both endpoint files (`equipment_check.py`, `shift_completion.py`) are
byte-identical; the delta is confined to the two service files.

### `shift_completion_service.py` — the EC-17 fix itself, read in full

The single non-trivial change is commit `f53f766a`, "Shift reports: an edit
to a reviewed report sends it back to review" — exactly pass 12's flagged
EC-17 (a non-draft report's substantive fields stayed editable by its filing
officer indefinitely, with no re-review). `update_report` now computes
`content_changed` by comparing every `UPDATABLE_FIELDS` value (excluding
`review_status` itself) against the row already loaded, **before** the
write loop applies `updates`, so the comparison is against the pre-edit
value rather than something already overwritten. When the report was not a
draft and something besides `review_status` actually changed,
`_return_edited_report_to_review` runs: a `flagged` report always returns to
`pending_review`; an `approved` one returns only when
`TrainingModuleConfigService.get_config(organization_id).report_review_required`
is true, otherwise it stays approved (matching how a freshly-submitted
report would be routed under the same setting). `reviewed_by`/`reviewed_at`
are cleared (they vouched for text that no longer exists); `reviewer_notes`
is left (a flag's reason is what the revision answers). The org-scoped fetch
this function relies on is unchanged — `update_report`'s `self.db.execute`
at the top of the method still filters `ShiftCompletionReport.organization_id
== str(organization_id)` before any of this runs, so no new XC-3 surface.
Training-credit timing is untouched: credit is still gated on
`not was_released and report.review_status == "approved"`, so a report sent
back to review and re-approved cannot double-credit (re-confirmed against
`TestReapprovalSignsOffOnce`, unaffected by this change).

**Owner decision, dated 2026-10-27**, recorded in the commit message and
mirrored to `docs/KNOWN_LIMITATIONS.md`'s `EC-17` entry (now headed
"resolved 2026-10-27"): any edit sends the report back; the app's own
screens edit only drafts, so this governs the API path specifically.

**Test coverage verified, not merely present.** Ran
`TestAnEditedReportGoesBackToReview` and the neighboring classes directly:
`test_an_approved_report_returns_where_review_is_required`,
`test_an_approved_report_stays_approved_where_review_is_off`,
`test_a_revised_flagged_report_returns_to_the_reviewer` (parametrized both
ways on `report_review_required`), and
`test_resaving_the_same_values_keeps_the_approval` (the no-op-resubmit case,
which is exactly what the `content_changed` pre-write comparison exists to
get right — a form that resubmits every field on every save must not trip
the demotion just because the fields were present in `updates`). All four
pass, and `test_resaving_the_same_values_keeps_the_approval` is the one that
would have caught a regression to comparing post-write state.

### `equipment_check_service.py` — cosmetic, cross-cutting, already reviewed

The only change is `_validate_item_fks`'s two `ValueError` messages switching
from a bare `', '.join(...)` to `list_within_detail_limit(...)` (`app/core/
utils.py`) — the same refusal-message-capping helper already independently
reviewed for Documents & legal (PR #3816), Facilities (PR #3832) and
Apparatus & NFC (PR #3835). Confirmed the import (`from app.core.utils
import generate_uuid, list_within_detail_limit`) and call shape match the
other three sites; no behavior change beyond capping an already-raised
`ValueError`'s message length.

**Routes re-enumerated by AST** (not grep, to match the earlier passes'
method): `equipment_check.py` 54, `shift_completion.py` 21 — both unchanged
from pass 12. **All prior-pass findings re-confirmed unchanged**: EC-16
(SAVEPOINT duplicate-report guard) intact; EC-6/EC-13 (in-org FK validation)
untouched; EC-8 (changelog-only by-id reads, no org filter) still
open/owner-accepted, not touched this pass; EC-7/EC-11 remain resolved per
the 2026-10-11 owner decision. EC-17 is the only status change this pass —
from FLAGGED to **FIXED**, verified above rather than taken on the commit
message's word.

**0 fixed by this pass** (the fix was already applied and merged by other
work before this watchdog pickup began; this pass's job was verifying it),
**0 new findings**.

Completion gate: `flake8`/`black --check`/`isort --check-only` on `app/
tests/ alembic/` all clean; `validate_migrations.py --strict` — 672
revisions, single head `43bebab8401c`; scoped backend tests (`-k "equipment
or shift"`, both the no-database and `integration`-marked halves) — 1283 +
780 passed, 1 pre-existing skip (`pywebpush`) in each half; frontend `npm
run typecheck`/`npm run lint` — 0 errors, 0 warnings (this feature has no
dedicated frontend module).

Rotation row 14 → ✅ (pending this PR's merge); next is Feature 15
(Scheduling) — re-check `search_pull_requests`/`list_pull_requests` fresh
rather than trusting this note.

## Pass 12 (2026-10-26) — real delta (trainee-visibility data-integrity fix, future-date rejection, submit-routing hardening on `update_report`), 0 fixed, 1 new finding flagged (EC-17, MED, pre-existing)

**Watchdog pickup.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results, re-checked
immediately before pushing — this rotation has hit genuine concurrent-
watchdog races on two of the last four features, neither recurred here).
PR #3740 (Feature 13, Apparatus & NFC, pass 19) had already merged. The
dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`.
Rotation row 14 (Equipment check & shifts) was confirmed the next `⬜`.

**Baseline** `8475c902` (PR #3602's merge, pass 11). `git diff --stat`
against it, across the full declared scope, found **3 files, +258/−32** —
`equipment_check.py` (the endpoint file) is byte-identical; all of the
delta is in the two services plus `shift_completion.py`'s handler bodies
(no route or permission-string change — route counts re-enumerated by grep,
unchanged at 54/21).

### `shift_completion_service.py` — three changes, all read in full

- **A genuine data-integrity bug, already fixed, re-verified end to end.**
  The old `_apply_trainee_visibility(report, visibility)` set fields
  directly on the SQLAlchemy-tracked `report` object
  (`report.officer_narrative = None`, and unconditionally
  `report.reviewer_notes = None`) to hide them from a trainee's own view.
  `get_db`'s session commits at the end of every request — including a
  GET — so the first time a trainee viewed their own report under a
  visibility config that hides a field, that field's real value was
  permanently erased from the database. The fix (`_trainee_view`) builds a
  `ShiftCompletionReportResponse.model_validate(report).model_copy(update=hidden)`
  — a detached serialized copy — and both call sites
  (`get_my_shift_reports`, `get_shift_report`) now return that instead of
  the mutated tracked row. **A dedicated regression test already exists**
  (`tests/test_shift_report_trainee_view.py`,
  `test_my_reports_hides_fields_without_erasing_them` and
  `test_single_report_hides_fields_without_erasing_them`): both assert the
  trainee-facing response hides the fields _and_ that a fresh fetch of the
  same row afterward still has the real values — exactly the shape that
  would have caught the original bug. No further test needed.
- **`reject_future_shift_date(db, organization_id, shift_date)`** — a new
  module-level helper, called from `create_shift_report` and
  `batch_create_shift_reports` before the service call. Resolves "today"
  via `resolve_org_today(db, organization_id)` (the organization's own
  configured timezone, not the server's UTC day — the docstring is
  explicit that a bare UTC check would reject today's report from an
  ahead-of-UTC department until midnight UTC while accepting a US
  department's tomorrow every evening) and raises when the submitted date
  is later. Org-scoped by construction (takes the id, not a client object).
  Not a finding — correct.
- **`update_report`'s submit-time hardening.** Once a report is no longer
  a draft, a status change is refused unless it goes through
  `review_report` (`"A submitted report's status is changed through
review, not by its filing officer"`) — closing a real hole: before this,
  the filing officer's own `review_status` value in the update payload
  would have been trusted, so an officer could have set their own report
  straight to `approved` (skipping review) or reset an `approved` report
  back through the approval path to re-run sign-offs. When a draft _is_
  being submitted, the destination (`pending_review` vs `approved`) is now
  read from `TrainingModuleConfigService.get_config(organization_id)`
  (`report_review_required`) and **overwrites** whatever the client sent —
  confirmed by reading the code: `updates = {**updates, "review_status":
...}` unconditionally replaces the client's value, so a crafted payload
  cannot choose its own destination. The new deleted-officer carve-out
  (`orphaned_for_manager = report.officer_id is None and manages_training`)
  only fires when `report.officer_id` is truly `None` — the `SET NULL`
  state left by a deleted account (`78a6a57eb`, reviewed pass 11) — not
  whenever the caller merely holds `training.manage`, so it cannot be used
  to edit a report whose officer still has an account. All three correct.

### EC-17 — MED — FLAGGED — a non-draft report's substantive fields stay editable by its filing officer indefinitely; pre-existing, not introduced by this delta

> **FIXED 2026-10-27 (owner decision: an edit sends the report back to review).**
> `update_report` returns a changed submitted report to `pending_review` (an
> approved one only where review is required), clearing its reviewer and review
> date. See `docs/KNOWN_LIMITATIONS.md` EC-17 and
> `tests/test_shift_completion.py::TestAnEditedReportGoesBackToReview`.

`update_report`'s hardening above only restricts the **`review_status`**
field itself. The `UPDATABLE_FIELDS` loop that writes `performance_rating`,
`officer_narrative`, `areas_of_strength`, `areas_for_improvement`,
`skills_observed`, `tasks_performed`, `hours_on_shift`, `calls_responded`,
`call_types`, and `enrollment_id` onto the row (`shift_completion_service.py:1660-1662`)
runs for **any** update, with no `was_draft` gate — confirmed unchanged
from pass 11's baseline (`git show 8475c902:...` shows the identical loop
with no status check). The filing officer can therefore edit a report's
narrative, rating, or recorded skills after it has been reviewed and
`approved`, through the same `PUT /shift-reports/{id}` endpoint, with no
re-review triggered.

This contradicts the endpoint's own docstring, which this pass's delta
just rewrote to say "The service allows only drafts" (`shift_completion.py`
pass-12 diff) — true for the `review_status` field as of this pass, not
true for every other field the loop writes. Consequence, concretely: an
officer could soften a negative narrative or inflate a trainee's
`skills_observed` on an already-approved, already-reviewed report, weeks
later, with nothing surfacing it to the training officer who approved the
original version beyond the generic `shift_report_updated` audit-log entry
(which does record which fields changed, but not that the report had
already cleared review). Confirmed this does **not** re-run training
credit: `_trigger_deferred_progress` only fires when
`not was_released and report.review_status == "approved"`, and
`was_released` is captured before the edit, so a plain field edit on an
already-approved report does not re-grant or re-run skill checkoffs — the
integrity risk is to the record itself (what the trainee's history shows),
not to double-counted credit.

**Not fixed this pass.** Closing it is a product decision this pass should
not make unilaterally: block all `UPDATABLE_FIELDS` writes once
`review_status != "draft"` entirely (narrowest, but removes the ability to
fix a typo after approval), or require passing back through review on any
edit to an approved/pending report (more correct, but is a workflow
change), or accept the status quo and rely on the audit log (current
behavior). Mirrored to `docs/KNOWN_LIMITATIONS.md`.

> **Update, pass 15 (2026-11-06):** the "Confirmed this does not re-run
> training credit" sentence above no longer holds universally. Owner
> decision 2026-11-01 made an edit to an approved report, on a review-off
> department, restate the trainee's credit through the same idempotent
> ledger the original approval used (see this file's **Pass 15** section).
> This does not reopen or widen EC-17 — the edit was always possible, for
> the same person, with the same audit trail; what changed is that the
> edited figures now reach `RequirementProgress` instead of leaving it
> stale. EC-17 stays OPEN/FLAGGED as written: a review-off department still
> has no forced second check on an indefinitely-editable report, and that
> is the owner-accepted tradeoff, not something pass 15 touched.

### `equipment_check_service.py` — lot-recall integration, reviewed for org-scoping

The larger share of this file's diff (+114) is Medical Supplies' own lot-
recall feature (Feature 23's rotation row) landing in this feature's shared
service — reviewed here only for the dimensions this feature's declared
scope covers, per the scoping discipline prior passes use for cross-feature
landings:

- `apparatus_expiring_stock`'s new `include_undated`/`include_recalled`
  parameters and the new `uncounted_supply_positions` method all thread
  `organization_id` through to every query (`InventoryItem.organization_id
== organization_id`, `InventoryService.recalled_lot_keys(organization_id,
...)`, `item_ids_with_uncounted_positions(organization_id, ...)`) — no
  by-id query bypasses the organization filter.
- `swap_item_lot`'s new recalled-lot refusal (`ValueError("This stock lot
is recalled and cannot be deployed")`) calls `recalled_lot_keys` with the
  same `organization_id` already governing the rest of the method.
- The unrelated `_create_lots` fix (an explicit `db.refresh(item)` per
  created row after commit, working around MySQL having no `INSERT ...
RETURNING` so server-default `created_at`/`updated_at` stay unloaded and
  raise `MissingGreenlet` if read before a refresh) is a correctness fix,
  not a security-relevant change — reviewed, not a finding.

No by-id query, client-supplied FK, or LIKE pattern in this file's diff
lacks the scoping the rest of the file already uses.

## Completion gate

| Check                                                                    | Result                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                          | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                 | ✅ clean, 2671 files unchanged                  |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)              | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                        | ✅ single head `9ab7b4276c22`, 655 revisions    |
| `python3 scripts/check_route_permissions.py --strict`                    | ✅ 279 routes, 0 errors, 0 warnings             |
| `python3 scripts/generate_schema_docs.py --check`                        | ✅ up to date                                   |
| `pytest tests/ -k "shift_completion or equipment_check or shift_report"` | ✅ 677 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                       | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                            | ✅ 0 errors, 0 warnings                         |

## Next

Feature 15 (Scheduling).

---

## Pass 11 (2026-10-23) — real delta (16 commits touching the primary files; a presence check type, crew-dated replacements, inline checklist items, a nullable officer FK), 0 fixed, 0 new findings

**Watchdog pickup.** Per Step 0, no open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results). PR #3589
(Feature 13, Apparatus & NFC, pass 18) had already merged, docs-only —
not independently recordable per the "docs-only PR is not a recordable
event" rule. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`.
Rotation row 14 (Equipment check & shifts) was confirmed the next `⬜` by
reading the rotation table directly.

**Shallow-clone check.** `git rev-parse --is-shallow-repository` → `false`
after an earlier unshallow in this same session; no truncation risk.

### Scope

Baseline: pass 10's merge, `8192af4eb` (PR #3435). 607 non-merge commits
landed repo-wide in the window; **16** touch this feature's declared
primary files directly (`git log --no-merges` against the six backend
files plus the four frontend pages), each read via `git show` in full.
The real ones, grouped:

- **`ddb189c1d`** (largest: 203 L service, 822 L builder, 31 L schema,
  17 L PDF) — three features at once: a new `presence` (Present/Absent)
  check type; a crew-entered replacement date/lot on a Date line with no
  inventory link (the only way to clear an expired unit used to be an
  admin editing the checklist); and `is_inline` headingless checklist
  groups. Every write operates on a `CheckTemplateItem`/
  `CheckTemplateCompartment` already resolved org-scoped via the
  existing `_get_compartment(id, organization_id)` helper — no new
  by-id or client-FK surface. The replacement-date path refuses a date
  already in the past (`ValueError`, reproduced against the
  unmodified service first, per CLAUDE.md's verification discipline for
  this kind of check) and is attributed to the submitting member in the
  checklist change log, never silent. `_accepts_replacement_date` gates
  the feature to Date lines with no inventory link and no lots aboard, so
  a linked line keeps using the existing stock-swap path untouched.
- **`78a6a57eb`** — `shift_completion_reports.officer_id` (and the
  unrelated `skill_tests.examiner_id`) move from `NOT NULL`/`CASCADE` to
  `nullable=True`/`ondelete="SET NULL"` (migration `cbe0de50f202`, correct
  Pitfall #2 pairing, confirmed on both the model and a fresh
  `information_schema` read; idempotent and `create_all`-table-tolerant
  per Pitfall #26). `shift_completion_service.py`'s `officer_id` threading
  (32 L) is the mechanical follow-through: every caller now accepts
  `Optional[str]` and a `None` evaluator is written through rather than
  crashing on `UUID(None)`. The bulk of this commit
  (`member_shift_release_service.py`, `user_deletion_service.py`) is
  Users & Organizations' own rotation surface, not this feature's; only
  the officer-FK nullability and its threading were reviewed here.
- **`746382501`**, **`8e43a68e7`** (repo-wide numeric-bounds sweep, split
  across two commits) — `schemas/shift_completion.py` (+4/−3) and
  `schemas/equipment_check.py` (+29/−26) both confirmed purely additive:
  every hunk adds `le=INT32_MAX`/`le=FLOAT32_MAX` to a field that had no
  upper bound, never removes or loosens an existing one.
- **`17bf89f76`**, **`3874f6a8a`** — `get_my_checklists` now reaches back
  `MY_CHECKLISTS_OVERDUE_DAYS` (7) instead of today-only, and marks a line
  overdue from the shift's actual end time rather than its date. Both
  queries stay filtered on `ShiftAssignment.user_id == user_id` (the
  caller's own shifts) and `Shift.organization_id == organization_id` —
  widening the date window doesn't touch either filter, so this stays
  self-scoped, not a new cross-tenant read.
- **`c75e0cea9`** — new recall lot-search surface
  (`apparatus_expiring_stock`'s `lot_number` parameter, called from
  Medical Supplies' `GET /medical-supplies/lots/search`). The `.ilike()`
  call goes through `like_pattern()` with `escape=LIKE_ESCAPE_CHAR`; the
  deployed-lot subquery filters `CheckItemDeployedLot.organization_id ==
organization_id` explicitly. The calling endpoint (reviewed as the
  direct caller of this feature's function, though the endpoint file
  itself is Medical Supplies' own scope) sources `org_id` from
  `current_user.organization_id`, gated
  `inventory.view_medical`/`inventory.view` — no client-supplied org.
- **`6b952406e`** — 4-line additive `apparatus_id` field on a Medical
  Supplies response row, read off an already-org-scoped join; no new
  query.
- **`098307238`** — frontend-only (`EquipmentCheckTemplateBuilder.tsx`,
  +88 L): a client-side cleanup of emptied inline groups and a bulk
  Present/Absent migration tool for legacy `present`-type lines. No API
  or schema change, confirmed by the commit's own diff touching no
  backend file.
- **`65eb0e1c2`** (Operations shared-header rollout) — `CheckLogPage.tsx`/
  `MyChecklistsPage.tsx` markup only; the existing permission-gated
  actions are carried into the new header unchanged.
- **`ef140b8e8`, `382758abc`, `755011342`, `e9212d588`, `381e6a5e0`** —
  five AA/AAA-contrast class-string fixes touching
  `EquipmentCheckTemplateBuilder.tsx`/`ShiftCheckInPage.tsx`/
  `MyChecklistsPage.tsx`; each diff is a Tailwind color-shade swap only
  (confirmed by reading every hunk), no markup or logic change.
- **`f75785376`** — docs/training screenshot capture, no code.

**Shared-dependency files** (`org_scoping.py`, `core/audit.py`,
`utils/sql_search.py`, `core/dependencies.py`, `utils/csv_export.py`) —
byte-identical to pass 10. Three did change: `core/permissions.py`
(+34, a new `security.kiosk_session` permission seeded to no position —
unrelated feature, no baseline-grant risk per Pitfall #23),
`utils/model_updates.py` (+22, a new standalone
`reject_null_for_required` helper alongside the unmodified `apply_updates`
this feature's own update paths call), and `frontend/src/utils/apiCache.ts`
(+2, two new cache-exclusion entries for unrelated endpoints). None
touches this feature's own permission grants, update paths, or cached
routes.

**`scheduled_tasks.py`/`scheduling_service.py`** — grepped every commit in
the window against the two functions this feature's lens covers
(`run_end_of_shift_checklist_reminders`, `run_post_shift_validation`):
zero matches. Every commit touching those files this window belongs to
another feature's own rotation turn.

### Re-verified: every prior fix and open item, read at its current location

- **EC-16** (SAVEPOINT duplicate-report guard), **EC-6, EC-13** — intact;
  `shift_completion_service.py`'s locking/guard code is untouched by
  `78a6a57eb`'s officer_id threading.
- **EC2-3/EC2-4** (dangling-FK-on-setattr-loop) — re-checked at
  `update_item`: still `_validate_item_fks(data, organization_id)` before
  `apply_updates`; not touched this window.
- **EC-8** (by-id reads for changelog text only, no org filter, owner-
  accepted harmless) and **`get_item_deployments` vs. its sibling
  permission-gate discrepancy** (owner-decision, `KNOWN_LIMITATIONS.md`)
  — both re-confirmed unchanged; neither route/function appears in this
  window's diff (`get_item_deployments`'s decorator re-read directly,
  still `require_permission("inventory.check_view", "inventory.view")`).
- **`.ilike()` escaping**, **`SafeCsvWriter`** — intact; the one new search
  path this window (`c75e0cea9`'s lot search) uses the same
  `like_pattern()`/`escape=LIKE_ESCAPE_CHAR` idiom.
- **Route inventory** — `equipment_check.py` **54**, `shift_completion.py`
  **21** — both unchanged from pass 10 (re-counted via `grep -c
"^@router\.(get|post|put|patch|delete)"`, not carried over). No new
  route this window despite the real delta above.
- **JSON mutation (Pitfall #12), SMS allowlist (Pitfall #18), unbounded
  in-memory caches (Pitfall #9)** — no new nested-JSON write, no new
  `SMSService` call, no new module-level tracker; grepped fresh against
  all 16 commits' diffs.

**No new finding.** Every real change either operates on an
already-org-scoped object through this feature's existing resolution
helpers, extends a correctly-scoped shared query (the Medical Supplies
lot search), or is the mechanical follow-through of a nullable-FK
migration whose own `ondelete`/`nullable` pairing was verified directly
against the model and the database.

### Completion gate (pass 11)

| Check                                                                                                                                                             | Result                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.3.0, CI-pinned)                                                                                                                  | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (26.5.1, CI-pinned)                                                                                                          | ✅ clean, 2573 files unchanged                   |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                                                                                                      | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                 | ✅ single head (`f7535f478280`), 641 revisions   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                             | ✅ 273 routes, 0 errors, 0 warnings              |
| `pytest tests/ -q -k "equipment_check or shift_completion"` (Python 3.13)                                                                                         | ✅ 635 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/security guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, account-status gates, numeric bounds, migration create-all tables) | ✅ 671 passed                                    |
| `cd frontend && npm run typecheck`                                                                                                                                | ✅ clean                                         |
| `cd frontend && npm run lint`                                                                                                                                     | ✅ clean, exit 0                                 |
| `npx vitest run src/modules/inventory src/pages/scheduling/ShiftCheckInPage.test.tsx`                                                                             | ✅ 1,829 passed (123 files)                      |

Rotation row 14 → ✅ (pending this PR's merge). Next: Feature 15
(Scheduling) — re-check `search_pull_requests` fresh rather than trusting
this note.

---

## Pass 10 (2026-10-19) — real delta (9 non-merge commits touching the primary files, mostly Medical Supplies extending this feature's shared service), 0 fixed, 0 new findings

**Watchdog pickup.** `search_pull_requests` for `repo:thegspiro/the-logbook
is:pr is:open head:claude/security-review` returned 0 results. The
dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`.
PR #3434 (Feature 13, Apparatus & NFC, pass 17) had already merged,
docs-only. Rotation row 14 (Equipment check & shifts) was the next `⬜`.

**Baseline.** Pass 9 merged as `3d10ff0c` (PR #3290's merge-base). 626
non-merge-adjacent commits landed repo-wide in the window
(`git log --oneline 3d10ff0c..origin/main | wc -l`); of those, **9** touch
this feature's declared primary files directly, each read via `git show`
in full:

| Commit                                         | What it changed                                                                                                                                                                                                                                                                                                 | Security reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `99258edb`                                     | New `POST /equipment-checks/inventory-links/auto` — auto-links checklist positions to the catalog on an exact/strong, non-tied match                                                                                                                                                                            | Gated `inventory.check_manage`, same as its manual sibling. Writes through the already-reviewed `link_inventory_items_across_templates`, which resolves every `CheckTemplateItem` id through an org-scoped join on `EquipmentCheckTemplate.organization_id` under `.with_for_update()` (XC-1, locked) before writing, and validates every target `inventory_item_id` is in-org before accepting it. Clean.                                                                                                                                                                                                                                                                                                                                                                                                |
| `d696fcf0`                                     | New `POST /equipment-checks/inventory-links/undo`                                                                                                                                                                                                                                                               | Same gate, same org-scoped/locked resolution shape (mirrors the link side: clears a link only while it still points at the expected item, org-scoped by the same join). Clean.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `a9e7ffae`, `6556baef`, `cb142452`, `dce89db1` | Medical Supplies' "where it's kept" / truck-stock / expiry work, landing mostly in `equipment_check_service.py` as new read helpers (`apparatus_counts_for_items`, `apparatus_places_for_items`, `_compartment_paths`, `apparatus_expiring_stock`) and a count-triggered reorder hook (`_reorder_after_counts`) | Every new query filters `EquipmentCheckTemplate.organization_id`/`InventoryItem.organization_id`/`Apparatus.organization_id` explicitly — none trusts an unscoped parent. `_compartment_paths` resolves compartments by `template_id` with no org filter of its own, but every caller passes only template ids already proven in-org by a preceding org-scoped query (the correct parent-resolution shape, Pitfall #14a(b)) — not a new by-id bypass. Its in-memory parent walk has an explicit `seen` cycle guard, so a corrupted `parent_compartment_id` loop can't hang the request. `_reorder_after_counts` runs after commit, in the request's existing org/user context; its lookup failure is caught and logged, never surfaced to the caller or allowed to roll back the check that triggered it. |
| `d6862d0a`                                     | "Critical means strictly below the minimum" — a pure comparison-operator fix (`<` vs `<=`) in the pass/fail verdict logic                                                                                                                                                                                       | No query, no auth, no scoping touched.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `4fb185d2`                                     | Count-unit/Min-to-Pass rework (migration `12e20092c1a8` adds three nullable columns, guarded/idempotent)                                                                                                                                                                                                        | `equipment_check.py`'s own +7 hunk is PDF-export response passthrough (`quantity_found`, `expected_quantity`, `count_unit`) — no new query. New columns are plain nullable strings/floats, no FK, so Pitfall #2 doesn't apply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `99555095`                                     | Inline checklist groups / Present-Absent check type / unlinked Date-line replacement tracking (migration `e99f068be43e` adds one nullable boolean column)                                                                                                                                                       | Read the full `+257` hunk in `equipment_check_service.py`: every new write path operates on an already-org-scoped `CheckTemplateItem`/`CheckTemplateCompartment` resolved the same way the rest of the file does; no new client-supplied FK accepted without validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

`equipment_check_pdf.py` (+17/−9, `4fb185d2`'s PDF-export passthrough and
`99555095`'s Present/Absent rendering), `schemas/equipment_check.py`
(+176/−0 across four commits, all new response/request fields), and
`models/apparatus.py` (+15/−0, two plain nullable columns) are accounted
for above. `shift_completion.py`/`shift_completion_service.py` are
byte-identical to pass 9.

**Shared-dependency and adjacent-surface files** (`org_scoping.py`,
`core/permissions.py`, `core/audit.py`, `utils/model_updates.py`,
`utils/sql_search.py`, `core/dependencies.py`, `utils/csv_export.py`,
`frontend/src/utils/apiCache.ts`) — all eight byte-identical to the pass-9
baseline.

**Frontend.** `git log --no-merges -- <this feature's own pages>`
(`EquipmentCheckTemplateBuilder.tsx`, `CheckLogPage.tsx`,
`MyChecklistsPage.tsx`, `ShiftCheckInPage.tsx`) returns zero commits in
this window — every frontend change in the window belongs to the Medical
Supplies module (out of this feature's scope) or the Operations
shared-header refactor (reviewed under Apparatus & NFC pass 17, no
equipment-check page in its diff).

**Re-verified: every prior fix and open item, read at its current location.**

- **EC-16** (SAVEPOINT duplicate-report guard) — intact,
  `shift_completion_service.py` byte-identical to pass 9.
- **EC-6, EC-13** — intact; neither touched file this window.
- **`.ilike()` escaping**, **`SafeCsvWriter`** — intact; `equipment_check_service.py`'s
  new hunks add no new search or export path.
- **EC-7 / EC-11** — resolved by owner decision 2026-10-11 (per
  `KNOWN_LIMITATIONS.md`), unchanged this window.
- **EC-8** — still open/accepted as harmless; not touched.
- **EC2-3/EC2-4** (app-review, dangling-FK-on-setattr-loop) — re-checked
  directly at `update_item` (`equipment_check_service.py:1246-1248`):
  already closed by `_validate_item_fks(data, organization_id)`, called
  before `apply_updates`; not touched by any commit in this window.
- **`get_item_deployments` vs. its sibling permission-gate discrepancy** —
  still present, still an owner-decision item per `KNOWN_LIMITATIONS.md`;
  neither route's decorator touched this window.
- **Route inventory** — `equipment_check.py` **54, up from 52** (the two
  new inventory-links routes), `shift_completion.py` 21, unchanged. Both
  new routes carry `require_permission("inventory.check_manage")`,
  byte-identical to their manual-link sibling's gate — not a widened
  grant. Re-counted via `grep -c "^@router\.(get|post|put|patch|delete)"`.
- **JSON mutation (Pitfall #12), SMS allowlist (Pitfall #18), unbounded
  in-memory caches (Pitfall #9)** — no new nested-JSON write, no new
  `SMSService` call, no new module-level dict/set tracker introduced by
  any of the nine commits; grepped fresh.

**No new finding.** The two new routes extend an already-reviewed,
org-scoped, lock-guarded write path with no change to its invariants; every
other real change is either Medical Supplies' own feature work consuming
this file's models through correctly org-scoped queries, or a mechanical
comparison/passthrough fix with no auth or tenancy surface.

### Completion gate (pass 10)

| Check                                                                                                                       | Result                                           |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                               | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                        | ✅ 2455 files unchanged                          |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI's pin)                                                                 | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                           | ✅ single head `2315d544d60a`, 623 revisions     |
| `python3 scripts/check_route_permissions.py --strict`                                                                       | ✅ 272 routes, 0 errors, 0 warnings              |
| `pytest tests/ -q -k "equipment_check or shift_completion"`                                                                 | ✅ 590 passed, 1 pre-existing skip (`pywebpush`) |
| Tenancy/migration guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, migration create-all/chain) | ✅ 166 passed, 1 pre-existing skip               |
| `cd frontend && npm run typecheck`                                                                                          | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                                                                               | ✅ 0 errors, 0 warnings                          |

No frontend file this feature owns changed this window, so the targeted
backend `-k` run plus the route/migration checks are the suite that could
actually observe a regression, per CLAUDE.md's "match the verification to
the change."

Rotation row 14 → ✅ (pending this PR's merge). Next: Feature 15
(Scheduling).

---

## Pass 9 (2026-10-15) — near-zero-delta re-verification: 4 non-merge commits touched the primary files, all already-reviewed/mechanical; 0 fixed, 0 new findings

**Step 0.** `search_pull_requests` for `repo:thegspiro/the-logbook is:pr
is:open head:claude/security-review` returned 0 results — confirmed
independently of the task's own context, not trusted from it. The previous
security-review PR (#3289, Feature 13 Apparatus & NFC, pass 16) had merged
2026-10-15 and `PROGRESS.md`'s rotation table already showed row 13 ✅ and
row 14 (Equipment check & shifts) as the first `⬜`, consistent with that
PR's own closure note — nothing to record from Step 0 before starting this
feature.

**Shallow-clone check.** `git rev-parse --is-shallow-repository` → `false`;
the working tree already held a full clone, so no `git fetch --unshallow`
was needed this pass (unlike pass 7 and the preceding Apparatus/NFC pass,
both of which hit a shallow clone).

**Baseline.** Pass 8 merged as `ed51d2ea9` (PR #3195, 2026-10-14). 329
non-merge commits landed on `main` repo-wide in the window — confirmed via
`git log --oneline ed51d2ea9..origin/main | wc -l` — of which exactly **4**
touch the six declared primary files directly
(`git log --no-merges -- <six files>`), each read via `git show`:

| Commit      | What it changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Security reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `9c906cb5a` | app-review B7: `update_template`/`update_compartment` switched from a bare `setattr` loop to `apply_updates`                                                                                                                                                                                                                                                                                                                                                                                                | Already this feature's own established idiom (Pitfall #1/#20). `apply_updates(template, data, skip=self.PROTECTED_FIELDS)` — `PROTECTED_FIELDS` still includes `id`/`organization_id`; the pre-existing XC-1 `apparatus_id` in-org check (`is_in_org`) still runs _before_ this call, unchanged. A null for a NOT NULL column now surfaces as the method's existing `ValueError` → 400, not an unhandled `IntegrityError` → 500. Pure correctness fix (app-review's own finding, already dispositioned there). Clean.                                      |
| `bbe287458` | Fuzzy catalog matching: `suggest_inventory_matches`/its sibling now also select `InventoryItem.also_called` and pass it through `best_matches`                                                                                                                                                                                                                                                                                                                                                              | The catalog query is unchanged in its `WHERE` clause — still `InventoryItem.organization_id == organization_id, InventoryItem.active.is_(True)` — so the added column is read inside the same already-org-scoped query, not a new one. `also_called` itself is Inventory's own column (migration `1d65720bce34`, additive/nullable, `_has_table`/`_has_column` guarded per Pitfall #26; canonicalized on write by `app/utils/item_aliases.normalize_aliases`, which this feature only consumes read-only). No new route, no new client-supplied id. Clean. |
| `922cb6aa0` | mypy batch 3: `models/apparatus.py` gains a `TYPE_CHECKING`-only block (no runtime/column change) documenting three attributes `EquipmentCheckService` stamps onto loaded rows; `equipment_check_service.py` gets `if c.template_id is not None` guards before keying dicts by `template_id` (an ad-hoc check has no template and must not be read as satisfying one — a correctness fix, not a security one) and three `result` → `check_result`/`shift_result`/`ares` variable renames to avoid shadowing | Read every hunk; no query's `WHERE` clause changed, no org filter removed or weakened. Clean.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `f5ad6018a` | mypy batch 5: `shift_completion_service.py`'s `calls_responded` read as `report.calls_responded or 0` instead of the bare (possibly `None`) attribute                                                                                                                                                                                                                                                                                                                                                       | One line, feeding a response field the schema already types as an int-like count; not an auth or scoping path. Clean.                                                                                                                                                                                                                                                                                                                                                                                                                                      |

`equipment_check.py`, `shift_completion.py` (both endpoint files),
`equipment_check_pdf.py` and `schemas/shift_completion.py` are byte-identical
to the pass-8 baseline (`git diff --numstat` returns no line for any of the
four). `schemas/equipment_check.py` (+3/−14) lost the unreferenced
`LastSealRecord` class (dead code, removed by `9c906cb5a`) and gained
`InventoryMatchSuggestion.matched_alias: Optional[str]` (`bbe287458`) — a
response field, not an input; no validation surface. `models/apparatus.py`
(+10/−0) and `shift_completion_service.py` (+1/−1) are accounted for above.

**Shared-dependency and adjacent-surface files** (this rotation's own
established scope: `org_scoping.py`, `core/permissions.py`, `core/audit.py`,
`utils/model_updates.py`, `utils/sql_search.py`, `core/dependencies.py`,
`utils/csv_export.py`, `frontend/src/utils/apiCache.ts`) — all eight
byte-identical to the pass-8 baseline, confirmed via `git diff --stat`
returning no output for any of them.

**`scheduled_tasks.py` (+102/−28) and `scheduling_service.py` (+29/−23)** —
re-checked despite the primary files mostly holding, since both carry the
two functions this feature's own lens covers
(`run_end_of_shift_checklist_reminders`, `run_post_shift_validation`). Both
functions are touched, each by the same `if tid is not None` /
`if check_sid, tid` guard as `922cb6aa0` applied to
`equipment_check_service.py` — an ad-hoc check (no `template_id`) no longer
satisfies a template's reminder/validation requirement, which is the correct
direction (it was previously possible for an ad-hoc check to silently mark a
required end-of-shift template as done). Every query in both functions is
still scoped by the `shift_ids`/`organization_id` already resolved upstream;
no new by-id read, no new client-supplied FK. The rest of `scheduled_tasks.py`'s
diff (`run_property_return_reminders`, `run_action_item_reminders`,
`run_series_end_reminders`, `run_event_request_reminders`, new
`SCHEDULE`/`TASK_RUNNERS`/`TASK_INTERVALS_SECONDS` entries) belongs to the new
Minutes action-item-reminder feature, out of this rotation's scope and not
re-reviewed here. `scheduling_service.py`'s remaining hunks are mypy-driven
null-safety additions (`total_result.scalar() or 0`, `list(result.scalars().all())`,
`if platoon_name is None: continue`, three `swap_request.target_user_id`/
`requesting_shift_id` guards added to existing `if`/`elif` branches so a
branch can no longer execute with the id it needs still `None`) — read in
full; none weakens or removes a scoping filter, none is Scheduling's own
rotation territory (SCH-15) revisited here beyond this feature's narrow
lens on the two named functions.

**Frontend.** `find frontend/src -iname "*Equipment*" -o -iname
"*ShiftDetail*" -o -iname "*ShiftCheckIn*" -o -iname "*CheckLog*" -o -iname
"*MyChecklist*"` re-run fresh rather than trusted from pass 6's path
correction; `git diff --stat ed51d2ea9..origin/main` against every file it
returned, plus `apiCache.ts`, shows real changes in three files, all from
commits whose own messages name a phone-layout restructure
(`6bf7d79fb` "Check log: phone layout", `0bb00a3c5` "Restack the apparatus
inventory screen on phones", `9a0c70b26` "Compact the fleet board for
phones") — `CheckLogPage.tsx` (+515/−159, plus `ScrollCueRow.tsx`/its test),
`ApparatusInventoryPage.tsx` and `FleetBoardPage.tsx`. Grepped each diff for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, raw `fetch(`,
`.toLocale*` — zero hits in all three. Grepped the added (`+`) lines of
`ApparatusInventoryPage.tsx`/`FleetBoardPage.tsx` specifically for
`equipmentCheckService.`/`api.`/`axios.` calls — zero hits: every service
call in both diffs is pre-existing context being moved around a restructured
layout, not a new one. `MyChecklistsPage.tsx`,
`EquipmentCheckTemplateBuilder.tsx` (+9/−4, `9c906cb5a`'s own frontend half —
drops `| null` from the batch-save update types to match the backend fix
above) and the rest of the enumerated set: either byte-identical or already
covered by the backend commit they belong to. `apiCache.ts` — byte-identical
(see shared-dependency check above).

**Re-verified: every prior fix and open item, read at its current location.**

- **EC-16** (SAVEPOINT duplicate-report guard) — intact,
  `shift_completion_service.py:616` (`begin_nested()`), `:635`
  (`.with_for_update()` on the post-failure existence check). Byte-identical
  region to pass 8 (the one changed line this pass, `calls_responded or 0`,
  is 1000+ lines away in `_create_training_record_from_report`, unrelated).
- **EC-6** (in-org `trainee_id` validation in `create_report`) — intact.
- **EC-13** (submitter-quantity-inflation guard in `update_deployed_lot`) —
  intact, `equipment_check_service.py:3525` (`.with_for_update()` still
  present at the guard's locking read).
- **`.ilike()` escaping** — intact, `equipment_check_service.py:5725`,
  `like_pattern(item_name)` + `escape=LIKE_ESCAPE_CHAR`.
- **`SafeCsvWriter`** — intact, `equipment_check.py:1534/1549`.
- **EC8-14-1** (concurrent photo-upload lock, pass 8's own fix) — file
  region unchanged; not re-diffed since `equipment_check.py` is
  byte-identical to the pass-8 baseline.
- **EC-7 / EC-11** — resolved by owner decision 2026-10-11, confirmed from
  `KNOWN_LIMITATIONS.md`'s own row (not re-derived): read gates now
  `inventory.check_view` OR `inventory.check_submit`; compliance metrics are
  built (`EquipmentReadinessService.expected_checks_between`), no longer
  hardcoded `0`.
- **EC-8** (a few by-id reads used only for changelog text, no org filter) —
  still open/accepted as harmless, per the same `KNOWN_LIMITATIONS.md` row;
  not touched this window.
- **`get_item_deployments` vs. its sibling permission-gate discrepancy** —
  still present, re-read directly at `equipment_check.py:2059-2076`:
  `inventory.check_view, inventory.view` vs. 20+ sibling manage-only
  endpoints on `inventory.check_manage`. Still an owner-decision item per
  `KNOWN_LIMITATIONS.md`'s dedicated entry; unchanged.
- **Route inventory** — `equipment_check.py` 52, `shift_completion.py` 21,
  both re-counted via `grep -c "^@router\.(get|post|put|patch|delete)"`
  rather than carried forward; unchanged from pass 8.
- **JSON mutation (Pitfall #12), SMS allowlist (Pitfall #18), unbounded
  in-memory caches (Pitfall #9)** — no new nested-JSON write, no new
  `SMSService` call, no new module-level dict/set tracker introduced by any
  of the four primary-file commits or the two adjacent-surface files; grepped
  fresh rather than assumed from prior-pass silence.

**No new finding.** Every real change in the window either already belongs
to another feature's own rotation entry (the fuzzy-matching/also-called
feature is Inventory's, the Minutes reminder additions are that module's
own), is a already-dispositioned correctness fix from app-review (`9c906cb5a`),
or is mechanical mypy-driven null-safety narrowing that this pass read in
full rather than inferred from its label.

### Completion gate (pass 9)

| Check                                                             | Result                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations                                      |
| `black --check app/ tests/ alembic/`                              | ✅ 2334 files unchanged                              |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.1, CI's pin) | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ single head `c903fc771081`, 601 revisions         |
| `python3 scripts/check_route_permissions.py --strict`             | ✅ 270 routes, 0 errors, 0 warnings                  |
| `pytest tests/ -q -k "equipment_check or shift_completion"`       | ✅ 514 passed, 1 skipped (pre-existing, `pywebpush`) |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors (aliased 7.0.2 compiler)                 |
| `cd frontend && npm run lint`                                     | ✅ 0 errors, 0 warnings                              |

Full backend/frontend whole-suite runs not repeated this pass — no source
file this feature owns changed behaviorally (three of the four primary-file
commits are mechanical/already-reviewed-elsewhere; the fourth is a 1-line
null-coalesce), so the targeted `-k` run plus the route/migration checks are
the suite that could actually observe a regression, per CLAUDE.md's "match
the verification to the change."

Rotation row 14 → ✅ (pending PR merge). Next: Feature 15 (Scheduling).

---

## Pass 8 (2026-10-14) — real delta (14 non-merge commits touching the primary files), 1 fixed (EC8-14-1, LOW), 0 flagged

**Pickup.** No `claude/security-review-*` PR was open (Step 0, read from
GitHub). PR #3185 (Feature 13, Apparatus & NFC, pass 15) had merged
2026-10-13 23:41 UTC with application code (`apparatus_service.py`), so it was
recorded in `PROGRESS.md`. Rotation row 14 was the next-pointer row.

**Baseline.** Pass 7 merged as `66b2f57f6` (PR #2970). The clone was shallow
(`git rev-parse --is-shallow-repository` → `true`); unshallowed before
counting commits. `git diff --stat 66b2f57f6 HEAD` over the four primary files
plus the module's schema and model: `equipment_check.py` +82/−1,
`schemas/equipment_check.py` +90/−0, `equipment_check_service.py` +595/−67,
`shift_completion_service.py` +79/−29; the models were unchanged. Fourteen non-merge commits, each read:

| Commit                                | What it changed                                                                                                   | Security reading                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `14d2231a5`, `7b9a15598`              | Catalog Links: `GET /inventory-link-report`, `POST /inventory-links`                                              | Both gated on `inventory.check_manage`. The report reads templates and catalog by `organization_id`. The write resolves every template item through an org-scoped template join `FOR UPDATE`, rejects any inventory item id not in the org (XC-1) before writing, never overwrites a position linked since the report loaded, and is capped at 2,000 links per request. Clean. |
| `029bf5fac`                           | W46-13: a Fail or Out of service needs a note on all three submit paths                                           | Validation only, before any write. Clean.                                                                                                                                                                                                                                                                                                                                      |
| `9bdd4d734`                           | Count shortfalls raise restock reports; a lot swap files an automatic reorder                                     | `AutoReorderService.raise_if_low` locks the org-scoped item and takes a locking read for the open-request check (pitfall #27), runs after the swap commits in its own session, and emails only the low-stock audiences, email-only (pitfall #18). The HTML body escapes the item name; the subject is CR/LF-stripped by `_sanitize_header`. Clean.                             |
| `fa82cdc77`, `3084b248b`, `618192637` | Compliance report counts expected/missed checks; attributes checks through the shift's unit; settles report races | Every new query filters `organization_id` (`_check_unit_keys`, the readiness helpers, the failure log). CSV columns added through the existing `SafeCsvWriter`. Clean.                                                                                                                                                                                                         |
| `ce50c5c6b`, `7835d0bb5`              | Photo uploads: malware scan, and only the member who did the check (or `check_manage`) may add photos             | Gate moved from `get_current_user` to `check_submit`/`check_manage` plus an ownership check; scan runs before re-encode. Clean, but see EC8-14-1.                                                                                                                                                                                                                              |
| `970adc6b5`                           | XC-1: a shift report task citing another org's equipment check is refused                                         | `assert_all_in_org` before any row is added, on create and update. Clean.                                                                                                                                                                                                                                                                                                      |
| `25cf1b8cb`                           | Shift-report skills recorded only when the department runs shift sign-offs                                        | Behavioural gate, no auth surface. Clean.                                                                                                                                                                                                                                                                                                                                      |
| `0d4d7c5a0`, `17e289411`, `99a573420` | mypy typing                                                                                                       | Read hunk by hunk: annotations and `UUID \| str` widenings only; `User.is_active.is_(True)` → `User.is_active` is the same predicate.                                                                                                                                                                                                                                          |

**Route inventory:** `equipment_check.py` 52 (+2, the Catalog Links pair),
`shift_completion.py` 21 (unchanged). Each new route's dependency was read,
not inferred.

### EC8-14-1 — LOW — FIXED — Concurrent photo uploads to one check item lose photos and overrun the cap

`api/v1/endpoints/equipment_check.py` `upload_check_item_photos`: the item's
`photo_urls` was read with a plain SELECT, the malware scan and image
re-encode ran, and then `existing + new` was written back. Two uploads to the
same item (a crew member retrying on a slow connection, or two tabs) both
read the same list, so the later commit replaced the earlier one's photos, and
the three-photo cap was checked against a count that was no longer true.
Evidence on a signed check could be lost without any error.

**Fix:** after the slow work and just before the merge, the endpoint re-reads
the item `FOR UPDATE` (org-scoped through its check, `populate_existing`),
drops any photo already present, and checks the cap against that locked list.
The lock is not held across the scan. Test:
`tests/test_equipment_check_photo_upload_lock.py` (fails without the fix:
the merge keeps a photo committed meanwhile; the cap uses the locked count;
the re-read is `FOR UPDATE`).

### Completion gate (pass 8)

| Check                                                                                     | Result                |
| ----------------------------------------------------------------------------------------- | --------------------- |
| `flake8 app/ tests/ alembic/`                                                             | clean                 |
| `black --check app/ tests/ alembic/`                                                      | clean                 |
| `isort --check-only app/ tests/ alembic/`                                                 | clean                 |
| `scripts/validate_migrations.py --strict`                                                 | passed, one head      |
| `pytest -k "equipment_check or shift_completion or file_access_hardening or org_scoping"` | 634 passed, 1 skipped |
| `frontend: npm run typecheck`                                                             | clean                 |
| `frontend: npm run lint`                                                                  | clean                 |

## Pass 7 (2026-10-06) — real delta (92 commits in scope, 20 touching the primary files), 0 fixes, 0 new findings; two XC-1/XC-2 gaps found and fixed by other work during the window

**Watchdog pickup.** PR #2969 (Feature 13, Apparatus & NFC, pass 14) had
merged with 0 application-code changes (docs-only), so per `PROGRESS.md`'s
own rule it was not independently recordable. No `claude/security-review-*`
PR was open; rotation row 14 (Equipment check & shifts) was the first `⬜`.

**Backend/Frontend/Migrations scope:** unchanged from pass 6's
declaration, including the same shared dependencies
(`org_scoping.py`, `core/permissions.py`, `core/audit.py`,
`utils/model_updates.py`, `utils/sql_search.py`, `core/dependencies.py`,
`utils/csv_export.py`, `frontend/src/utils/apiCache.ts`) and adjacent
surfaces (`scheduling_service.py` in full;
`scheduled_tasks.py`'s `run_end_of_shift_checklist_reminders` and
`run_post_shift_validation` specifically, not the whole file).

**Scope correction:** the frontend file list pass 3's own scope
declaration carried, `EquipmentChecksTab.tsx`, no longer exists — it was
removed in `cc1e20211` ("finish the move — no checklist code left in
Scheduling", 2026-08-31), _before_ pass 6's own baseline. Its
functionality now lives in `MyChecklistsPage.tsx`/`CheckLogPage.tsx`/
`modules/inventory/pages/ApparatusDetailPage.tsx`. Noted here so the next
pass doesn't look for a file that isn't there; not a finding.

### Scope

**Confirmed full-depth clone before trusting any commit count** —
`git fetch --unshallow` reported "already a complete repository". `git
log --no-merges` against the full declared scope plus shared
dependencies and adjacent surfaces, since pass 6's merge (PR #2625,
`1527d5057`, 2026-09-17), returned **92 non-merge commits** touching some
in-scope path; of those, **20** touch the six primary backend files
directly. `origin/main` is 1,241 commits ahead of the baseline overall
(many unrelated feature rotations), so the 92-of-1241 ratio is itself
evidence this is a correctly narrowed scope, not an under-filtered one.

Of the 92: 9 carry the workflow-review rotation's `docs(workflow-review)`
label, of which 7 are genuinely docs/test-only against this scope and **2
are not** — `bb0bda095` (drops an ORM default on `fuel_type`, reviewed,
benign) and `45c8bc63e` (adds an `is_in_org` check on `create_template`'s
client-supplied `apparatus_id` — a genuine XC-1 fix, already shipped by
that pass, not a new finding here); ~15 are pure layout/copy/touch-target
CSS changes confirmed via `--stat` to touch no logic (and confirmed via
grep across the full frontend diff for `window.confirm/alert/prompt`,
`dangerouslySetInnerHTML`, `.toLocale*`, raw `fetch(` — zero hits); the
remainder are real application-logic commits, each read via `git show`
against all seven checklist dimensions. `run_end_of_shift_checklist_reminders`
was touched by zero commits in the window (grepped every commit's hunk
headers for the function name); `run_post_shift_validation` was touched
by 4, all reviewed and clean.

### Re-verified load-bearing fixes

All five re-read at their current (shifted) locations, not inferred from
file-level diff silence, since every one of their files changed
materially this window:

- **EC-16** (SAVEPOINT duplicate-report guard) — intact,
  `shift_completion_service.py:567-607` (was 491-531). Same
  `begin_nested()`/`except IntegrityError`/`.with_for_update()`
  post-failure check, byte-identical logic.
- **EC-6** (in-org `trainee_id` validation) — intact,
  `shift_completion_service.py:446-462`.
- **EC-13** (submitter-quantity-inflation guard) — intact,
  `equipment_check_service.py:3518`.
- **`.ilike()` escaping** — intact, `equipment_check_service.py:5165-5167`,
  still `like_pattern(item_name)` + `escape=LIKE_ESCAPE_CHAR`.
- **`SafeCsvWriter`** — intact, `equipment_check.py:1433/1448`.

### Re-verified accepted/deferred items, unchanged

- **EC-7** (detail/read endpoints on bare `get_current_user`) — unchanged
  in shape, `KNOWN_LIMITATIONS.md` description still accurate.
- **EC-8** (by-id reads for changelog text only, no org filter) — unchanged,
  not touched by any reviewed commit.
- **EC-11** (`get_compliance_report` hardcoded `0`) — unchanged, not
  touched.
- **`get_item_deployments` vs. its sibling** — still gates on
  `require_permission("inventory.check_view", "inventory.view")`
  (`equipment_check.py:1950-1971`) while sibling manage-only endpoints
  still use `inventory.check_manage` (20+ occurrences, re-confirmed via
  grep). Gap unchanged; owner decision.

### Route inventory

**`equipment_check.py`: 50 routes, `shift_completion.py`: 21 routes —
both unchanged**, verified via `grep -c "^@router\.(get|post|put|patch|delete)"`
rather than trusted from the declared scope.

### Real commits reviewed, all clean — two genuine fixes landed by other work

- **`45c8bc63e`** (workflow-review W46) — adds in-org (`is_in_org`)
  validation to `create_template`'s client-supplied `apparatus_id`,
  closing an XC-1 gap. Already shipped; verified correct.
- **`2f08c5d6a`** — splits `training.view_analytics` out of the broader
  `training.manage` gate for department-wide report totals, narrowing an
  XC-2-shaped over-broad permission. Migration `84819ea78a79` is
  evidence-gated per Pitfall #23 (frozen, `is_system`-scoped,
  additive-only). A genuine security improvement, verified correct.
- **`6015d4517`** — replaces a `training.manage` gate with a custom
  org-scoped `_is_officer_of_shift`/`_authorize_report_filing` check
  across 5 endpoints; `update_report` independently re-enforces the
  `officer_id` match in the service layer (defense in depth).
- **`7df93344f`** — blocks a member from filing a shift report about
  themselves, enforced once in `create_report` covering every path.
- **`ab531b850`** — new "officer files their own shift's report"
  department setting; defensive JSON read degrades to prior behavior on a
  malformed value (Pitfall #19-compliant); the batch pre-check's shift
  lookup stays org-scoped.
- **`49f488282`** — fixes a cross-join bug in `get_failure_log`'s _count_
  query that inflated totals across orgs — the returned rows were already
  org-filtered, so this was a correctness bug, not a leak.
- **`6d2a24ec6`** — adds `html.escape` on an item name previously
  unescaped in a notification email body — closes a latent XSS-in-email
  gap.
- **`92803f32f`, `2f18127c7`, `c1e85e119`, `6cd56c5cc`, `109f553a8`** —
  department-local-date/timezone correctness series; `6cd56c5cc` adds an
  org-scoped timezone resolve before CSV export formatting, `109f553a8`
  adds an org lookup for PDF timestamps — both still scope by
  `current_user.organization_id`.
- **`014a4a44a`** — declares `ondelete="RESTRICT"` (not `SET NULL`) on 4
  apparatus FKs; Pitfall #2's `nullable=True` pairing doesn't apply.
- **`0eb353a2c`, `0b90e74c9`, `f30bfcaa5`, `f92fbd927`** — per-member call
  count derivation (override scoped to already-org-validated
  `crew_member_ids`), call-type matching correctness, checklist
  applicability by apparatus type, and preferred-name display (exports/PDFs
  explicitly kept on legal names by design). No security surface.
- **Adjacent `scheduling_service.py` commits** — `ff09e2660` (apparatus-tag
  shift resolver rewrite, org-scoping preserved on every branch),
  `377215211` (two-way shift exchange, new org-scoped
  `GET /scheduling/shifts/{id}/exchange-candidates`, override audited).
  Both clean; the new swap-approval flow layers a qualification check
  into the pre-existing, already-transactional `review_swap_request`
  rather than adding a new unlocked read-then-write path.
- **`apiCache.ts`** — 4 new `UNCACHEABLE_PREFIXES`/`SUBSTRINGS` entries for
  unrelated-feature PII endpoints, all additive, nothing removed.
- **8 unrelated-feature `permissions.py` commits** — confirmed by grep
  not to touch any equipment-check/shift-completion permission string.

### Verified good ✅ (pass 7)

- No new by-id endpoint missing org-scoping; no new unvalidated
  client-supplied FK; no new unescaped `.ilike()`; no new CSV export
  bypassing `SafeCsvWriter`; no new cache-exclusion gap; no new
  JSON-column shallow-copy mutation; no new seeded-grant change missing
  its migration; no new `ondelete="SET NULL"` column missing
  `nullable=True`; no new unlocked read-then-write capacity/
  duplicate-submission path.
- All five load-bearing fixes and all four accepted/deferred items
  re-confirmed intact by direct read, not inferred from diff silence.

### Schema & migration notes

`validate_migrations.py --strict`: single head `15802f3df5c4`, 527
revisions (up from 444 at baseline, consistent with 1,241 unrelated
commits landing in the window). This feature's own migrations in the
window (`f73b449bdb8b`, `84819ea78a79`) are both Pitfall-#23-compliant
seeded-grant migrations, reviewed above.

### Completion gate

| Check                                                 | Result                                            |
| ----------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                   |
| `black --check` (scope)                               | ✅ clean                                          |
| `isort --check-only` (scope)                          | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head `15802f3df5c4`, 527 revisions      |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 245 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "equipment or shift"`            | ✅ 1359 passed, 1 pre-existing skip (`pywebpush`) |
| `cd frontend && npm run typecheck`                    | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                         | ✅ 0 errors, 0 warnings                           |

Rotation row 14 → ✅ (pending PR merge). Next: Feature 15 (Scheduling).

---

## Pass 6 (2026-09-17) — true zero-delta re-verification: 0 changed bytes in any declared or adjacent file, 0 fixed, 0 new findings

**Watchdog iteration.** `docs/security-review/PROGRESS.md`'s Open PR section
read "None." with the Feature 13 (Apparatus & NFC) closure note (PR #2623,
merge commit `7ecac1cec`) beneath it and named "Next: Feature 14 (Equipment
check & shifts), pass 6" explicitly. `list_pull_requests` (state=open)
returned `[]` and `git branch -r` had no `claude/security-review-feature14-*`
branch in flight. No prior-pass row in `PROGRESS.md`'s rotation table needed
correcting for this feature (row 13, Apparatus, was stale at ⬜ despite its
PR having merged — fixed to ✅ as part of this pass's docs update, since it
belongs to the same table this pass otherwise leaves untouched).

**Diff since pass 5's merge (`dbf489af6`, PR #2568).** 182 commits landed on
`main` in the intervening window. `git diff --stat dbf489af6..origin/main`
across every file pass 5 declared in scope (`equipment_check.py`,
`shift_completion.py`, `equipment_check_service.py`,
`shift_completion_service.py`, `equipment_check_pdf.py`, `models/apparatus.py`)
**and** the shared dependency files this rotation's protocol calls out
(`app/utils/org_scoping.py`, `app/core/permissions.py`, `app/core/audit.py`,
`app/utils/model_updates.py`, `app/utils/sql_search.py`,
`app/core/dependencies.py`, `app/utils/csv_export.py`,
`frontend/src/utils/apiCache.ts`) returned **no output for every path** —
not a small diff, an empty one. Confirmed stronger than a diff (a rename or a
whitespace-only reformat can produce an empty unified diff on some tooling but
not on `git diff`, so this is belt-and-suspenders rather than redundant):
SHA-256 of each of the six primary backend files at `dbf489af6` vs.
`origin/main` — all six **IDENTICAL**.

**Adjacent surfaces (pass 2/4/5's own established scope) re-checked, not
skipped because the primary files didn't move.** `scheduling_service.py`:
empty diff. `scheduled_tasks.py`: **+118 lines**, one new function,
`run_prospect_attendance_advance` — read the diff hunks directly rather than
trusting the line count: the addition is entirely new (a new `SCHEDULE` entry,
the new async function itself, and its `TASK_RUNNERS`/
`TASK_INTERVALS_SECONDS` registrations) and does not touch
`run_end_of_shift_checklist_reminders` or `run_post_shift_validation` — the
two functions this feature's own lens covers in that file (grepped both names
against the diff: zero hits). Out of scope, the same disposition pass 4 gave
the unrelated `CRON3-31-1` hunk in the same file. The twelve frontend files
pass 3/4 enumerated by their real paths (`ShiftDetailPanel.tsx`,
`ShiftCheckInPage.tsx`, `EquipmentCheckForm.tsx`,
`EquipmentCheckReportsPage.tsx`, `EquipmentCheckTemplateBuilder.tsx`(+`.test.tsx`),
`EquipmentKitsPage.tsx`, `EquipmentRequestsPage.tsx`, `MyEquipmentPage.tsx`,
`ApparatusDetailPage.tsx`, `FleetBoardPage.tsx`, `MyChecklistsPage.tsx`,
`CheckLogPage.tsx`, `ApparatusInventoryPage.tsx`, `EquipmentChecksTab.tsx`)
plus `apiCache.ts` — all empty diffs, re-checked at their current paths (not
assumed from pass 3/4's own path-correction) via `find frontend/src -iname
"*Equipment*"` / `"*Shift*"` before diffing, to avoid repeating the exact
wrong-path mistake Codex caught in pass 4.

**Standing fixes re-read at their current (unchanged) line numbers, not just
inferred from the empty diff.** Per this rotation's own instruction that a
zero-delta pass still re-reads rather than rubber-stamps: EC-16's SAVEPOINT
duplicate-report guard (`shift_completion_service.py:491-531`, `async with
self.db.begin_nested()` / `except IntegrityError` / the `.with_for_update()`
post-failure existence check) read in full — unchanged, byte-for-byte, from
pass 5's fix. EC-6's in-org `trainee_id` validation on the `shift_id`-absent
branch of `create_report` (lines 370-386) — still present. EC-13's
submitter-quantity-inflation guard in `update_deployed_lot`
(`equipment_check_service.py:3479-3486`, `if not allow_metadata_change and
quantity > target.quantity: raise ...`) — still present. The module's one
`.ilike()` call (`equipment_check_service.py:5069`) and `export_csv`'s
`SafeCsvWriter` import (`equipment_check.py:1432-1437`) — both confirmed
present by direct grep, not carried forward from prior-pass line citations.
`backend/tests/test_shift_report_duplicate_race.py` (EC-16's regression test)
still exists and is included in this pass's own test run below.

**Every other prior-pass fix and open item** (EC-1, EC-2/EC2-3/EC2-4, EC-4,
EC-9, EC-10, EC-11, EC-12, EC-14, EC-15, the `get_item_deployments`
permission-gate discrepancy, the SMS-allowlist check) needs no re-statement
here: the files carrying every one of them are confirmed byte-identical to
pass 5's own already-reviewed baseline, so their disposition is unchanged by
construction, not by assumption.

**No new finding.** Nothing in the 182-commit window touches this feature's
principal or declared-adjacent code.

## Completion gate (pass 6)

| Check                                                             | Result                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations                                                       |
| `black --check app/ tests/ alembic/`                              | ✅ 1599 files unchanged                                               |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.1, CI's pin) | ✅ clean                                                              |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 444 revisions, single head `6ab7d903fae5` (no migration this pass) |
| `pytest tests/ -q -k "equipment or shift"`                        | ✅ 1133 passed, 1 skipped (pre-existing, `pywebpush` not installed)   |
| `cd frontend && npm run typecheck`                                | ✅ 0 errors (aliased 7.0.2 compiler)                                  |
| `cd frontend && npm run lint`                                     | ✅ 0 errors, 0 warnings                                               |

Full backend/frontend whole-suite runs not repeated this pass — no source
file in this feature's scope changed (confirmed by SHA-256, not just an empty
`git diff`), so the targeted `-k "equipment or shift"` run is the suite that
could actually observe a regression, per CLAUDE.md's "match the verification
to the change."

---

## Pass 5 (2026-09-15) — 1 fixed (MED, a genuine concurrency gap: pitfall #27 pattern in `create_report`'s duplicate guard), 0 flagged; delta since pass 4 limited to an already-reviewed SCH-13 locking fix in `shift_completion_service.py`

**Step 0.** `git fetch origin main` clean. `docs/security-review/PROGRESS.md`'s
Open PR section read "None." with the Feature 13 (Apparatus & NFC) pass 5
closure note beneath it and named "Next: Feature 14 (Equipment check &
shifts), pass 5" explicitly. `list_pull_requests` (open) returned only the
four known-unrelated PRs (#2547, #2495, dependabot #2552/#2567) — no
Feature 14/equipment-check branch or title.

**Delta since pass 4's merge (`89c399ccf`).** `git diff --stat 89c399ccf..HEAD`
on all six pass-4-declared files (`equipment_check.py`, `shift_completion.py`,
`equipment_check_service.py`, `shift_completion_service.py`,
`equipment_check_pdf.py`, `models/apparatus.py`) shows exactly **one** changed
file: `shift_completion_service.py` (+50/-10, two commits —
`d162dd908`/`90f5b1b90`). The other five are byte-identical to pass 4's own
baseline.

**The one change is already this rotation's own, already-reviewed
territory.** `git log 89c399ccf..HEAD -- .../shift_completion_service.py`
traces both commits to `SCH-13`
(`docs/security-review/SCH-15-scheduling.md`), Scheduling's own rotation —
a locking fix for a race between a call-type deletion and a report edit
naming that type (`_edit_preserves_org_slugs`'s organization lock gained
`populate_existing=True`, and the lock/setattr order in `update_report` was
reordered to close a genuine deadlock Codex review found). Read both
`_edit_preserves_org_slugs` and `update_report` in full anyway, from this
feature's own lens rather than trusting the other rotation's write-up on
the strength of its title: tenant isolation intact throughout —
`_edit_preserves_org_slugs` takes no id from the client, only
`report.organization_id` (already validated three lines above in
`update_report`) and reads `effective_call_type_slugs_for` scoped to that
same id; `update_report` itself still resolves the target report through
`get_report(report_id, organization_id)` before any of this runs. No new
route, no permission-string change. Correctly out of this pass's own
findings — reviewing it again here would duplicate `SCH-15`'s entry, not
add coverage — but confirmed rather than skipped.

### EC-16 — MED — `create_report`'s duplicate-report guard was a plain read-then-write; the loser of a race got a raw, unhandled `IntegrityError` instead of the intended, clean rejection — ✅ FIXED

**What:** Two officers filing a shift-completion report for the same
trainee on the same shift at the same moment both pass `create_report`'s own
"already exists" check (a plain, non-locking `SELECT` against
`ShiftCompletionReport`) before either has committed, and both attempt the
insert (CLAUDE.md pitfall #27's read-then-write shape, applied to a
duplicate-record guard rather than a capacity cap). This is the identical
shape `submit_check` (`equipment_check_service.py`) already guards against
for equipment checks, but `create_report` had never been given the same
treatment across four prior passes.

**Not a data-integrity gap — confirmed by writing the regression test
first.** The obvious hypothesis was that this let two reports land in the
database, double-crediting the trainee's hours/calls toward
training-pipeline progress. Reading the model settled it before any fix was
written: `ShiftCompletionReport.__table_args__` already carries
`UniqueConstraint("shift_id", "trainee_id", name="uq_shift_report_shift_trainee")`.
A duplicate row can never be stored, race or no race. What the race actually
produced, confirmed with a real two-session reproduction
(`backend/tests/test_shift_report_duplicate_race.py`, run against the
pre-fix code via `git stash push -u`): the loser's `flush()` raises a raw
`sqlalchemy.exc.IntegrityError` that `create_report` never catches, and the
endpoint (`shift_completion.py:83`) only catches `ValueError` — an unhandled
500 with a raw SQL exception logged as unexpected, in place of the method's
own clean, existing `ValueError("A report already exists for this trainee
on this shift")` that the endpoint already turns into an ordinary 400.

**Where:** `backend/app/services/shift_completion_service.py`,
`ShiftCompletionService.create_report`.

**Fix:** matched `submit_check`'s own established idiom for this exact class
of race instead of introducing a different one: the DB unique constraint is
the actual concurrency authority, and the pre-insert `SELECT` is only a
friendly fast path. `self.db.add(report)` / `flush()` now run inside a
SAVEPOINT (`async with self.db.begin_nested()`), and an `IntegrityError` out
of it is caught: if a report for this `shift_id` + `trainee_id` now exists,
the caller gets the same clean `ValueError` the fast path already raises;
otherwise the (unrelated) integrity failure is re-raised unchanged.

Two subtleties, both caught by the regression test rather than reasoned out
in advance:

1. **A plain `self.db.rollback()` on the `IntegrityError` — `submit_check`'s
   own choice — is wrong here specifically**, because
   `batch_create_reports` calls `create_report` in a loop with `commit=False`
   and issues one `commit()` after the loop. A full session rollback on one
   member's `IntegrityError` would discard every other crew member's
   already-flushed, not-yet-committed insert earlier in the same loop — a
   regression `submit_check` never risks, since it has no equivalent
   deferred-commit caller. `begin_nested()` (a SAVEPOINT) undoes only the one
   failed insert, matching the identical reasoning already documented at
   `operational_rank_service.py`'s own `IntegrityError`/`begin_nested()` site.
2. **The post-failure existence check must itself be a locking read.** A
   SAVEPOINT rollback does not give the transaction a fresh REPEATABLE READ
   snapshot the way `submit_check`'s full `rollback()` does — the snapshot
   is still the one pinned before the race began, so a plain `SELECT` here
   still sees zero rows and misreports the winner's now-committed row as "an
   unrelated integrity failure," re-raising the raw `IntegrityError` after
   all. Caught by the regression test still failing after the first draft
   of the fix (nested SAVEPOINT, plain re-check): the existence check now
   carries `.with_for_update()`.

**Regression test:** `backend/tests/test_shift_report_duplicate_race.py`
(new file, `pytest.mark.integration`). Uses two real, independently
committing sessions (`database_manager.session_factory()`, not the
savepoint-based `db_session` fixture, which can never demonstrate
cross-transaction visibility — same reasoning
`test_call_type_deletion_race.py` documents for the identical shape) and
pins both transactions' REPEATABLE READ snapshot before either coroutine's
real work begins. Confirmed failing against the pre-fix code
(`git stash push -u -- backend/app/services/shift_completion_service.py`,
run, `git stash pop`) with the loser's result carrying a raw
`IntegrityError` instead of the expected `ValueError`; passing after each of
the two fix iterations above, and still passing on the final version.
`test_shift_completion.py`'s existing 52 tests (including the pre-existing,
non-concurrent `test_duplicate_report_for_same_shift_trainee`) re-run clean
against the fix.

### Re-verified: every prior fix and open item, read at its current location

- **EC-1** (`_update_apparatus_deficiency`) — still org-scoped, file
  unchanged since pass 3.
- **EC-2/EC2-3/EC2-4** (`_validate_item_fks`) — still present, still called
  from `add_items_bulk`/`replace_compartments`.
- **EC-4** (`clone_template` apparatus XC-3) — still org-scoped.
- **EC-6** (`create_report`'s `shift_id`-absent branch) — still validates
  `trainee_id` in-org; read in full this pass alongside EC-16 above.
- **EC-9** (`get_report` org-scoping) — still filters `organization_id`.
- **EC-10** (auto-fail rule) — still applied consistently.
- **EC-12** (`report_item_used` locking) — still locks the item then the
  deployed lots before the read-modify-write.
- **EC-13** (`update_deployed_lot` submitter-inflation guard) — still raises
  `PermissionError` on a quantity increase from a submit-only caller.
- **EC-14** (`apiCache.ts` `/equipment-checks` prefix) — still present
  (frontend file unchanged since pass 4 — not re-diffed this pass, no
  frontend file touched).
- **EC-11** (compliance metrics) — still an unbuilt feature (hardcoded `0`
  for expected/overdue counts), not a regression, not a security finding;
  file unchanged since pass 3.
- **`get_item_deployments` vs. `update_deployed_lot`-adjacent permission-gate
  discrepancy** — still present, still the deliberately-unadjudicated call
  `docs/KNOWN_LIMITATIONS.md` and `test_permission_gate_composition.py`
  record; not re-flagged.
- **LIKE escaping** — the module's one `.ilike()` still passes
  `like_pattern(item_name)` with `escape=LIKE_ESCAPE_CHAR` (file unchanged).
- **CSV export** — `export_csv` still uses `SafeCsvWriter` (file unchanged).
- **JSON mutation (Pitfall #12)** — every nested-JSON write in
  `shift_completion_service.py` (`score_history`, `progress_notes`,
  `data_sources`, `review_history`) still uses `copy.deepcopy()` before
  reassignment; grepped for a bare `dict(<obj>.<attr>)` shallow-copy pattern
  across the file (including this pass's own new code) — zero hits.
- **SMS allowlist (Pitfall #18)** — still zero hits for `SMSService`/
  `SmsAlert`/`resolve_sms_recipients` in either service file.
- **Unbounded in-memory caches (Pitfall #9)** — grepped both service files
  and both endpoint files for a module-level dict/set tracker; every
  `Dict[...]`/`{}` found is a local, function-scoped accumulator (name
  lookups, per-request grouping), none module-level or persistent. No
  finding.
- **MCP tool module** — no feature-owned MCP tool module exists for
  equipment check or shift completion (`find backend/app/mcp -iname
"*equipment*" -o -iname "*shift*"` returns nothing); not in scope, as in
  every prior pass.

## Completion gate (pass 5)

| Check                                                                                              | Result                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8` (touched files: `shift_completion_service.py`, new `test_shift_report_duplicate_race.py`) | ✅ 0 violations (one `PT018` combined-assertion warning found and split, then clean)  |
| `black --check` (touched files)                                                                    | ✅ unchanged                                                                          |
| `isort --check-only` (touched files)                                                               | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                  | ✅ 444 revisions, single head `6ab7d903fae5` (no migration this pass)                 |
| `pytest tests/ -q -k "equipment_check or shift_completion or duplicate_race"`                      | ✅ 398 passed, 1 skipped (pre-existing, `pywebpush` not installed)                    |
| `pytest tests/` (full backend suite)                                                               | ✅ 12574 passed, 21 skipped (pre-existing Docker/optional-dependency skips), 0 failed |

No frontend file touched this pass — `npm run typecheck`/`npm run lint` not
run (per CLAUDE.md's "match the verification to the change").

**This section went through three rounds of Codex review, each finding a
real gap the previous round missed.** Round 1: the diff scope was too
narrow in five separate ways — two omitted routes in the route-count
correction itself, one omitted migration, and two categories of adjacent
frontend/backend files the draft's diff commands simply didn't name (some
at the wrong path, some genuinely not run at all). Round 2: the fix for one
of those five (the migration/service review) had itself skipped the
frontend half of the very commit it was reviewing, and underclaimed the
`apiCache.ts` diff by two entries. Round 3: the completion gate's own
"pre-existing, unrelated" dismissal of two ESLint warnings was wrong on
both counts — they hadn't actually been inspected as part of this feature
until round 2's frontend-half review, and CLAUDE.md's rule owns a
discovered warning regardless of who introduced it. All eight gaps
verified against real code and corrected below. The "no findings"
conclusion for the feature itself holds throughout; the one warning turned
out to be this pass's own to fix, once actually looked at.

**Diff scope.** Pass 3 merged as `b267ee1ca`. `git diff --stat b267ee1ca..HEAD`
for all six files pass 3 declared (`equipment_check.py`, `shift_completion.py`,
`equipment_check_service.py`, `shift_completion_service.py`,
`equipment_check_pdf.py`, `models/apparatus.py`) shows exactly **one** changed
file: `shift_completion_service.py` (+50/-8). The other five are byte-identical
to pass 3's baseline (`git diff` empty, line counts unchanged). Two new Alembic
revisions touch `shift_completion_reports` since pass 3, not one — both
reviewed below.

### The one backend change, read directly rather than assumed clean

`shift_completion_service.py`'s `update_report` (the only edit path an
officer has for a filed report's `call_types`) gained a new private helper,
`_edit_preserves_org_slugs` (commit `360306d42`, "fix(scheduling): edit a
draft's call types in the vocabulary it stores" — a correctness fix already
merged to `main` before this pass started, not written by this iteration).
Read in full against the checklist rather than trusted because it was
already merged:

- **Tenant isolation (§3).** The helper takes no id from the client — it is
  called with `report` (already resolved through this method's own
  `report.organization_id != str(organization_id)` check, three lines above
  the loop that applies `updates`) and reads
  `ShiftEligibilityService(self.db).effective_call_type_slugs_for(str(report.organization_id))`,
  which resolves the organization by that same already-validated id.
  `effective_call_type_slugs_for` (`shift_eligibility_service.py:1004`) fails
  closed — an org it cannot resolve returns the empty set, which the
  helper's `all(v in in_force for v in values)` then rejects for any
  non-empty `call_types` list, falling back to the pre-existing "clear the
  marker" behavior rather than trusting a value that could not be confirmed.
  No client-supplied id reaches a query anywhere in the new code.
- **Schema & migration integrity (§7, Pitfall #20 — canonical JSON shape).**
  The migration this helper's docstring cites
  (`20260905_2200_d7c1b95e2a40_narrow_call_type_provenance_to_slugs.py`) is
  the write-side settling pass for the same `data_sources["call_types"]`
  marker: read in full. It scopes its per-row comparison to
  `slugs_by_org.get(org_id, _DEFAULT_SLUGS)` — one organization's configured
  types never validate another's report (the exact Pitfall #14 shape a data
  migration can get wrong silently, since nothing routes a migration's own
  queries through `require_permission`). Guards table existence with
  `_has_table()` before querying (Pitfall #26 — this table is Alembic-created,
  not `create_all`, so this guard is defensive rather than load-bearing, but
  correct either way). Reads JSON defensively (`_load_json` degrades a
  malformed value to `None` rather than raising, Pitfall #19's "don't fail
  the whole upgrade over one org's hand-edited settings" rule). `downgrade()`
  is a deliberate, documented no-op with the reasoning stated in the module
  docstring — not an omission.
- **A second migration also rewrites this table, and the draft missed it.**
  `20260905_1900_c9f4a2b71d38_rename_reserved_call_type_slug.py` (the prior
  revision in the same chain, one revision before `d7c1b95e2a40`) rewrites
  `shift_completion_reports.call_types` too — a department that configured a
  call type using the reserved `unclassified` slug gets that type renamed
  everywhere it is persisted, including on `org_calls`-provenance reports.
  Read in full: its `_org_call_reports` helper filters `WHERE organization_id
= :org_id` and only ever writes back a report whose id came from that same
  per-org query, so — the same shape as `d7c1b95e2a40` — one organization's
  rename can never touch another's report. It replaces the reserved slug with
  one derived from the entry's own label, checked against every slug already
  in use (`_org_call_slugs`, also organization-id-scoped) so a rename cannot
  collide with or merge into an existing type's history. Guards
  `"organizations" not in ... get_table_names()` before querying (the same
  Pitfall #26 shape); does not additionally guard `shift_completion_reports`
  or `org_calls`, but both are core, migration-created tables present from
  the base schema, not a `create_all`-only one, so this is not the gap
  Pitfall #26 describes. `downgrade()` is the same deliberate,
  documented no-op, for the same reason (the reserved slug is a value the
  application refuses to accept and cannot display — restoring it would
  reintroduce exactly what the migration exists to remove).
- **No new route, no permission-string change.** `update_report`'s own gate
  (officer-self-check three lines above the new call, unchanged) still
  applies before any of this code runs.

**The frontend half of this same commit was missed entirely on the first
pass, and Codex caught it.** `git show --stat 360306d42` shows the commit
also touches four frontend files — `CallTypeChips.tsx` (new component),
`CallTypeChips.test.tsx` (new, 10 tests), `useCallTypeLabels.ts` (new
`useOrgCallTypes` hook), `schedulingStore.ts` (a new `callTypes` field), and
`ShiftReportsTab.tsx` (wires them in) — which the backend review above
never looked at, even though they are what decides the values sent to
`update_report`. Read all four:

- `CallTypeChips.tsx`'s `orgCallTypeChoices` builds its choice list from two
  sources only: the org's own configured types (`configured`, arriving via
  `schedulingStore`'s already-reviewed `loadSettings()`, session-scoped) and
  values already present on the report being edited (`stored`, i.e. this
  same report's own `call_types` — not client-injectable beyond what a prior,
  already-validated write put there). Neither source lets an officer put an
  arbitrary or another organization's slug into the picker.
- Even if a client bypassed this picker and sent an arbitrary string
  directly to `update_report` anyway, the backend's own
  `_edit_preserves_org_slugs` (reviewed above) is what actually enforces the
  invariant, independent of anything the frontend offers — this UI is a
  convenience for staying inside the rule, not the enforcement of it.
- `useOrgCallTypes`/`schedulingStore`'s new `callTypes` field only read an
  existing, already org-scoped settings response; no new endpoint, no new
  client-supplied id.
- Grepped all four files for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, raw `fetch(`, `.toLocale*` — zero hits.
  `npx vitest run src/modules/scheduling/components/CallTypeChips.test.tsx`
  — 10/10 passed.

### EC-15 — LOW (code health, caught by the completion gate rather than the checklist) — two `eslint` warnings on `CallTypeChips.tsx` were dismissed as "pre-existing, unrelated" without being inspected — ✅ FIXED

**What:** `npx eslint .` flags `CallTypeChips.tsx` twice for
`react-refresh/only-export-components` — the file exported
`orgCallTypeChoices`/`textCallTypeChoices`/`CallTypeChoice` alongside the
`CallTypeChips` component, and fast refresh cannot distinguish a component
export from a plain-value export in the same file, so an edit to either
remounts the whole tree.
**Where:** `frontend/src/modules/scheduling/components/CallTypeChips.tsx`.
**How this pass's own record was wrong:** round 1's completion gate (and
this section's own first draft) recorded the two warnings as
"pre-existing, unrelated" and moved on — wrong on both counts. They hadn't
actually been inspected as part of this feature at all until the round-2
frontend-half review just above (this file didn't exist before commit
`360306d42`, so "pre-existing" meant "pre-existing relative to this PR,"
not "already looked at and dispositioned"). CLAUDE.md's rule is that a
discovered warning is owned the moment it's discovered, in the same
commit, regardless of who introduced it or whether it's this feature's own
territory — "unrelated" is not one of the two sanctioned responses.
**Fix:** moved the two builders and the shared `CallTypeChoice` type into
a new sibling module, `callTypeChoices.ts` (no JSX, so fast refresh has
nothing to lose by editing it), and updated `CallTypeChips.tsx`'s two
consumers (`CallTypeChips.test.tsx`, `ShiftReportsTab.tsx`) to import the
builders from there instead. `npx eslint .` now reports 0 warnings
repository-wide;
`npm run typecheck` still 0 errors;
`vitest run CallTypeChips.test.tsx ShiftDetailPanel.test.tsx` 41/41 passed.

**No finding beyond the lint fix**, on either half of `360306d42` now. This is exactly the
shape pass 2's adjacent-file reviews established for this doc: a change
inside this feature's own service class,
already merged by a different (non-rotation) workflow, checked against the
seven dimensions from this feature's lens rather than re-trusted because it
shipped clean elsewhere.

### Route count correction

Pass 3's header and route-inventory prose stated `equipment_check.py` at
**57** routes. Since the file is byte-identical to pass 3's own baseline
commit (confirmed above — 0-line diff), this pass re-derived the count
directly rather than carrying the figure forward: an AST walk for every
`@router.<verb>`-decorated function (the same method pass 2/3 used) and an
independent plain-regex `grep` both return **50**, not 57. Every route name
pass 3's prose enumerates by name (all 18 `inventory.check_manage` writes,
all 6 `check_view`-or-`check_submit` reads, the 3 submit-gated endpoints, the
6 `check_view`-only reports, the router-level-gated changelog route, the 5
bare-`get_current_user` routes, and all 9 supply/swap endpoints) accounts for
only **48** of the 50 — the first draft of this correction repeated pass 3's
own omission rather than fixing it. The other two, caught on Codex review,
are `list_templates` and `get_template` (`equipment_check.py:130,175`), both
gated `inventory.check_view OR inventory.check_submit OR
inventory.check_manage` (the same EC-7 view-or-submit shape as
`get_shift_checklists`/`get_check`, for the same reason: the member-facing
"Start a Check" picker lists and opens templates, so gating either behind
the officer-only view permission alone would leave the picker empty for the
crew the feature is for). 48 + 2 = 50, and every route is now named. `shift_
completion.py`'s count (21) is unchanged and re-confirmed by the same two
methods. Corrected here rather than re-carried, in the manner of `SEC-00`'s
"22 vs 20" `public/*` count correction.

### Frontend diff since pass 3

**The first draft of this section ran `git diff --stat` against the wrong
path for two of the twelve pass-1/3-declared files, and so silently dropped
the largest frontend diff in this pass.** Pass 1's own enumeration names
`ShiftDetailPanel.tsx` and `ShiftCheckInPage.tsx` without a path; the draft
assumed `frontend/src/modules/inventory/pages/`, where nine of the twelve
files do live, and got a clean (empty) diff back for both because neither
file is there — `find frontend/src -iname` (below) shows they are at
`frontend/src/pages/scheduling/`. Codex review caught the omission; the diff
against the corrected paths is not empty.

`git diff --stat b267ee1ca..HEAD` on the twelve module files, at their
correct locations: `EquipmentCheckForm.tsx` (+21/-4),
`EquipmentCheckReportsPage.tsx` (+4/-2), `EquipmentCheckTemplateBuilder.tsx`
(+124/-76), `EquipmentCheckTemplateBuilder.test.tsx` (+134, tests only),
`EquipmentKitsPage.tsx` (+3), `EquipmentRequestsPage.tsx` (+128/-66),
`MyEquipmentPage.tsx` (+3/-3), `ApparatusDetailPage.tsx` (+13/-9,
`modules/inventory/pages/` — a different file from the same-named
`modules/apparatus/pages/ApparatusDetailPage.tsx`, not this feature's),
`FleetBoardPage.tsx` (+9/-5), `MyChecklistsPage.tsx` (+1/-1), plus 17 new
`apiCache.ts` `UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS` entries across
three commits (corrected below — the first draft counted 15, missing two
from separate commits) — and,
at the corrected paths, `pages/scheduling/ShiftDetailPanel.tsx` (**+1806/
-1553**) and `pages/scheduling/ShiftCheckInPage.tsx` (+1/-1). `CheckLogPage.
tsx`, `ApparatusInventoryPage.tsx` and `EquipmentChecksTab.tsx` — the
remaining three of the twelve — are confirmed byte-identical (empty diff).

- **`ShiftDetailPanel.tsx`** — read the diff in full rather than the file
  (3,633 diff lines against a 3,091-line file; largely a restructure, not a
  line-by-line edit, so the file itself is more useful than the hunks once
  the shape is understood). This panel is Scheduling's own component
  (`pages/scheduling/`) that pass 1 tracked from EC-14's angle because it
  surfaces equipment-check status and shift-completion actions inline. Two
  new calls into `schedulingService` (`declineAssignment`,
  `checkIn`/`checkOut` via a refreshed `getShift`) — traced both to their
  backend methods below; neither is a new endpoint this diff introduces.
  Grepped every added line for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, raw `fetch(`, `.toLocale*`, and any inline
  permission-equivalent string — zero hits. The bulk of the diff is a
  restructure around a single `closeButton` element rendered once instead of
  duplicated (an accessibility/focus-management fix — a second "Close panel"
  control is a screen-reader defect, not a security one) — read enough of it
  to be confident the restructure doesn't change what data reaches whom, not
  read line-by-line, which is this section's own explicit, stated scope
  limit rather than a silent skip.
- **`ShiftCheckInPage.tsx`** — one line, a contrast fix on the check-in
  button (`bg-green-600` → `bg-green-700`). Cosmetic.
- **`ApparatusDetailPage.tsx`/`FleetBoardPage.tsx`** (inventory module) — both
  add a `canOpenSupply` check
  (`checkPermission('inventory.check_view') || checkPermission('inventory.manage')`)
  before rendering a link to the supply worklist, which the linked page's own
  endpoint already gates on that same pair — a UI-honesty fix (don't offer a
  control the destination will 403) that reads the real gate rather than
  assuming, the same shape as this file's own pre-existing `canManage` check
  a few lines above. Not a new exposure either direction: the backend gate
  was already correct before this diff; only the frontend's decision to
  render the link changed.
- **`MyChecklistsPage.tsx`** — one class addition, a 44px touch-target
  minimum on a button already gated correctly. Cosmetic.

- **`EquipmentCheckForm.tsx`** — an unmount-race fix (a `cancelled` flag
  guards the draft-save `.then()`/`.catch()` callbacks the same way four
  existing effects in the file already do) and a dark-mode contrast fix on
  the "not applicable" toggle. Neither touches auth, tenant scoping, or data
  handling.
- **`EquipmentCheckTemplateBuilder.tsx`/`.test.tsx`** — confirmed, per pass
  3's own scope note, this file's autosave/subtree-delete concurrency is
  `AP-13-apparatus-nfc.md`'s territory, not this feature's (tenant isolation
  and auth are this feature's lens; none of the three previously-open Codex
  threads pass 3 recorded were about either). Re-read the diff anyway rather
  than skipping on the strength of that note: `git log --full-history
b267ee1ca..HEAD -- .../EquipmentCheckTemplateBuilder.tsx` traces to AP-13's
  own pass 10/11 commits (the `handleSave`-atomicity and lock-ordering
  findings that doc's write-up already covers) plus incidental UI additions
  (an "author's last-touched location" tracker for where a new item/
  compartment is added). No `Depends`/permission-equivalent string appears
  in a `.tsx` file — grepped the diff for `permission`/`require`/`auth`,
  zero hits — so there is nothing in this diff this feature's lens would
  catch that AP-13's own rotation entry (now ✅, pass 11 merged as `1005d5bac`)
  has not already reviewed.
- **`EquipmentRequestsPage.tsx`** — the fulfillment picker now calls a new
  backend endpoint, `GET /inventory/requests/{request_id}/fulfillment-options`
  (`inventory.py:4098`, `InventoryService.get_fulfillment_options`), instead
  of filtering a client-side `getItems()` list. Traced the endpoint's
  location rather than assuming: it lives in `inventory.py`/
  `InventoryService`, **feature 11's (Inventory) principal code, not this
  feature's** — `equipment_check.py`/`shift_completion.py` own the
  checklist and shift-report surface; equipment _requests_ (a member asking
  for gear, a quartermaster fulfilling it) is Inventory's own sub-feature.
  Out of this pass's scope for the same reason pass 3 left
  `EquipmentCheckTemplateBuilder.tsx`'s concurrency to AP-13: reviewing it
  here would duplicate feature 11's own rotation entry rather than add
  coverage. Grepped the diff for the same checklist red flags (`window.
confirm`/`alert`/`prompt`, raw `fetch(`, `.toLocale*`) — zero hits.
- **`EquipmentKitsPage.tsx`/`MyEquipmentPage.tsx`** — a `<Breadcrumbs />`
  addition and two touch-target-size class additions (`max-md:min-h-[44px]
max-md:min-w-[44px]`, CLAUDE.md's mobile-touch-target convention).
  Cosmetic only.
- **`apiCache.ts`** — **17 new entries, not 15** (the first draft counted
  only `SEC4-3`'s own additions and missed the other two, from two different
  commits — caught on Codex review). `git diff b267ee1ca..HEAD` on this file
  is 36 added lines across three commits:
  - 15 are `SEC4-3`'s pinned PII exclusions
    (`docs/security-review/SEC-00-cross-cutting-baseline.md` pass 4, commit
    `ae423afa`), already reviewed under feature 00's own lens; re-confirmed
    present rather than re-derived.
  - 1 is `/inventory/items/colors` (commit `9c3ff748`) — **not this
    feature's finding either**: `git show --stat 9c3ff748` traces it to
    `FE5-34-frontend-shared.md` (Feature 34, frontend-shared's own rotation
    entry), which found `GET /inventory/items/colors` wrongly cleared as
    "no free-text field" and left globally cacheable, when `color` is an
    unconstrained `Optional[str]` up to 50 characters. Already fixed there,
    with its own regression test; confirmed present at
    `apiCache.ts:98`, not re-reviewed here to avoid duplicating that entry.
  - 1 is `/fulfillment-options` (commit `c2b9818d`), explicitly documented
    in-file as _not_ a PII exclusion (a freshness concern for a live stock
    count, not member data) — read the comment and agree with the
    reasoning: nothing in the new endpoint's response (traced above,
    `get_fulfillment_options`) carries a name or other `PII_FIELDS`-shaped
    value, only item/quantity/compatibility facts about catalog stock.

**No findings** in the twelve declared frontend files, once the diff scope
covers all twelve at their real locations rather than nine of them.

### Adjacent backend surfaces (pass 2's own established scope, re-run)

**Omitted from the first draft entirely — not even checked for "still
adjacent, still clean."** Pass 2 established that `scheduled_tasks.py` and
`scheduling_service.py` are reviewed from EC-14's lens whenever
`ShiftCompletionService` (this feature's own class) reads something in them
that changed. Both files changed since pass 3 (`scheduled_tasks.py` +31/-1,
`scheduling_service.py` +330/-20) and the first draft never re-ran that
check — caught on Codex review.

- **`scheduled_tasks.py`.** The diff touches only `run_publish_scheduled_
messages` and `run_recover_stranded_message_deliveries` (both add an
  `Organization.active.isnot(False)` join/filter, a `DepartmentMessage`
  fix — `CRON3-31-1`, feature 25/31's own territory, org-scoped correctly
  and unrelated to equipment checks). Neither of the two functions pass 2
  actually reviewed from this feature's angle —
  `run_end_of_shift_checklist_reminders` and `run_post_shift_validation`, the
  ones that read equipment-check templates and shift-completion state — is
  in this diff at all (`grep` for both names against the diff: zero hits).
  So the file changed, but not in the region this feature has a stake in;
  correctly dispositioned as such rather than either re-reviewing the whole
  file or silently skipping it because the file "didn't matter."
- **`scheduling_service.py`.** Read every hunk rather than trusting the
  byte-count. Two shapes:
  1. **Already this rotation's own, already-reviewed territory.** The
     hunks touching `get_shift_by_id`'s `populate_existing=True` addition,
     `member_check_in`'s locking/`populate_existing` fix, and the
     `finalize_shift`/`save_closeout_calls`/`save_closeout_attendance`
     region are `AP-13-apparatus-nfc.md`'s findings 5 and 6–10 — confirmed
     by `git log -- ...scheduling_service.py` since `b267ee1ca`: the
     dominant commit is `1005d5bac`, this rotation's own PR #2428, merged
     earlier in this same pass. Reviewing them again here would duplicate
     that entry, not add coverage — already fully written up there, with
     its own guard tests.
  2. **Genuinely new, genuinely Scheduling-only.** `closeout_backlog_
halves`/`closeout_backlog_criteria`/`closeout_effective_end` and the new
     `get_closeout_backlog` method (an administration-hub "needs close-out"
     metric and queue) are new since pass 3 and are not AP-13's. Checked
     against this feature's own established bar for adjacency — does
     `ShiftCompletionService` or either of this feature's own endpoint files
     read any of it? — `grep` for `closeout_backlog`/`get_closeout_backlog`
     against `shift_completion_service.py`, `shift_completion.py`, `equipment_
check.py`, `equipment_check_service.py`: zero hits. Its one caller is
     `api/v1/endpoints/scheduling.py:712`, Scheduling's own file. Unlike
     `responding_members` (pass 2's example of genuine adjacency, because
     `ShiftCompletionService._get_trainee_call_data_from_shift` reads it),
     this is Scheduling's alone — correctly out of scope, not silently
     skipped. (Read it anyway, briefly: both the count and the list query
     filter through the same `closeout_backlog_criteria`, which scopes on
     `Shift.organization_id == organization_id` throughout — org-scoped, no
     finding, for the record.) The new `decline_assignment` method
     (self-scoped on `id` + `user_id` + `organization_id`, the mirror of the
     existing `confirm_assignment`) is the same shape — checked whether a
     declined assignment could defeat `create_report`'s existing trainee-tie
     check (EC-6's own fix, which matches on `ShiftAssignment.shift_id`/
     `user_id` without filtering `assignment_status`): it doesn't newly
     enable anything — `update_assignment` could already set a row to
     `DECLINED` before this method existed, so this diff does not change
     which rows satisfy EC-6's check. Not a tenant or auth finding either
     way; noted rather than raised, since it predates this diff.

**No findings** in either adjacent file, and the "no findings" is now
against the actual diff rather than a diff that skipped the two functions
this feature is supposed to be watching in each.

### Re-verified: every prior fix and open item, read at its current location

- **EC-1** (`_update_apparatus_deficiency`) — still org-scoped
  (`equipment_check_service.py:1631`, unmoved since pass 3 — file unchanged).
- **EC-2/EC2-3/EC2-4** (`_validate_item_fks`) — still present, still called
  from `add_items_bulk`/`replace_compartments`.
- **EC-4** (`clone_template` apparatus XC-3) — still org-scoped.
- **EC-6** (`create_report`'s `shift_id`-absent branch) — still validates
  `trainee_id` in-org.
- **EC-9** (`get_report` org-scoping) — still filters `organization_id`; all
  call sites (`get_shift_report`, `acknowledge_report`, `update_report`,
  `review_report`) still resolve through it — read `update_report` in full
  this pass anyway (above), since it's the one method that changed.
- **EC-10** (auto-fail rule) — still applied consistently.
- **EC-12** (`report_item_used` locking) — still locks the item then the
  deployed lots before the read-modify-write.
- **EC-13** (`update_deployed_lot` submitter-inflation guard) — still raises
  `PermissionError` on a quantity increase from a submit-only caller.
- **EC-14** (`apiCache.ts` `/equipment-checks` prefix) — still present.
- **EC-11** (compliance metrics) — `get_compliance_report`
  (`equipment_check_service.py:4901`) read in full this pass: still computes
  real per-apparatus/per-check stats from `ShiftEquipmentCheck` rows, still
  no expected-check-cadence model in the schema to grade compliance against
  — confirmed still an unbuilt feature, not a regression, not a security
  finding.
- **`get_item_deployments` vs. `update_deployed_lot`-adjacent permission-gate
  discrepancy** — still present, still the deliberately-unadjudicated call
  `docs/KNOWN_LIMITATIONS.md` and `test_permission_gate_composition.py`
  record; not re-flagged.
- **LIKE escaping** — the module's one `.ilike()`
  (`equipment_check_service.py:5069`) still passes `like_pattern(item_name)`
  with `escape=LIKE_ESCAPE_CHAR`.
- **CSV export** — `export_csv` (`equipment_check.py:1432-1437`) still uses
  `SafeCsvWriter`.
- **JSON mutation (Pitfall #12)** — every nested-JSON write in
  `shift_completion_service.py` (`score_history`, `progress_notes`,
  `data_sources`, `review_history`) still uses `copy.deepcopy()` before
  reassignment; grepped for a bare `dict(<obj>.<attr>)` shallow-copy pattern
  in both service files — zero hits.
- **SMS allowlist (Pitfall #18)** — still zero hits for `SMSService`/
  `SmsAlert`/`resolve_sms_recipients` in either service file.

## Completion gate (pass 4)

| Check                                                                                                                                                                                                                                                                              | Result                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                      | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                               | ✅ 1554 files unchanged                                                                 |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.1, CI's pin)                                                                                                                                                                                                                  | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                  | ✅ 440 revisions, single head `f1565c64b658`                                            |
| `pytest tests/ -q -k "equipment_check or shift_completion"`                                                                                                                                                                                                                        | ✅ 397 passed, 1 skipped (pre-existing, `pywebpush` not installed)                      |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                               | ✅ 11945 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `npm run typecheck` (the repo's own script — the aliased TS7 compiler via `tsc-native.mjs`, per CLAUDE.md's "Two TypeScript installs"; the draft ran plain `npx tsc --noEmit` instead, which resolves TS 5.9 — the linter's compiler, not the build's — corrected on Codex review) | ✅ 0 errors                                                                             |
| `npx eslint .` (round 1/2 wrongly recorded 2 "pre-existing, unrelated" warnings on `CallTypeChips.tsx` — fixed this round, see Findings)                                                                                                                                           | ✅ 0 errors, 0 warnings                                                                 |
| `npx vitest run src/utils/apiCache.test.ts src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx src/modules/scheduling/components/CallTypeChips.test.tsx src/pages/scheduling/ShiftDetailPanel.test.tsx`                                                             | ✅ 226 passed                                                                           |

---

## Pass 3 (2026-09-03) — module moved to Inventory, 65 new routes across five commits; re-audited, no new findings

**Baseline note.** Pass 2 merged as `d1f43285` (PR #1963), but that commit is
no longer reachable in this worktree's shallow history (`git cat-file -t
d1f43285` fails) — five more months of `main` sit between it and this pass,
including the 2026-08-31 move documented at the top of
`docs/module-audit/equipment-check.md`: equipment checklists are now owned by
the **Inventory** module, not Scheduling. The router's module gate is
`inventory`, every permission string that used to read `equipment_check.*`
now reads `inventory.check_view` / `.check_manage` / `.check_submit`, and the
frontend moved to `frontend/src/modules/inventory/`. The API paths
(`/equipment-checks/...`) and file names (`equipment_check.py`,
`equipment_check_service.py`) did not move. Because a clean diff against the
pass-2 baseline isn't available, this pass re-derives the route inventory
from current code (AST-equivalent read of every `@router.` decorator) and
reads every new service method in full, rather than trusting the "zero diff"
shortcut pass 2 used.

**Growth since pass 1's table:** `equipment_check.py` grew from 47 to **57**
routes (+10 new: `suggest_inventory_matches`, `link_inventory_items`,
`replace_compartments`, `clone_compartment`, `reorder_compartments`,
`add_items_bulk`, `delete_items_bulk`, `reorder_items`,
`get_last_check_seals`, plus the permission rename touching every existing
one); `shift_completion.py` is unchanged at 21 routes (same line count, 707,
as pass 1/2). `equipment_check_service.py` grew from ~3,200 L to 5,368 L;
`shift_completion_service.py` grew from ~1,477 L to 1,751 L (method list
unchanged from pass 2's — the growth is inside existing methods, principally
`_update_requirement_progress` and the call/hours auto-population helpers,
already covered by feature 15's `ShiftCall.responding_members` XC-1 fix
pass 2 reviewed from this feature's reader side).

### Route/permission enumeration (both files, full)

`equipment_check.py` — 57/57 authenticated. Every write route
(`create_template`, `update_template`, `delete_template`, `clone_template`,
`suggest_inventory_matches`, `link_inventory_items`, `add_compartment`,
`update_compartment`, `delete_compartment`, `replace_compartments`,
`clone_compartment`, `reorder_compartments`, `add_item`, `add_items_bulk`,
`update_item`, `delete_item`, `delete_items_bulk`, `reorder_items`) gates on
`inventory.check_manage` alone. `get_shift_checklists`, `get_shift_checks`,
`get_check`, `get_item_history`, `get_last_check_results`,
`get_last_check_seals` gate on `inventory.check_view OR
inventory.check_submit` (EC-7's fix, carried through the rename unchanged).
`submit_check`, `submit_standalone_check`, `complete_incomplete_check` gate
on `inventory.check_submit OR inventory.check_manage` (EC-7 residual,
unchanged — still the owner's intra-org call, not reopened). `get_fleet_
readiness`, `get_compliance_report`, `get_failure_log`, `get_item_trends`,
`export_csv`, `export_pdf` gate on `inventory.check_view` alone (officer-only
reporting surface). `get_template_changelog` gates via a router-level
`dependencies=[Depends(require_permission("inventory.check_manage"))]`
(unchanged from pass 1's noted exception to the inline-`Depends` scan
pattern). `get_my_checklists`, `get_my_checklist_history`, `get_check_log`,
`upload_check_item_photos`, `download_csv_sample` are bare
`get_current_user` (self-scoped or, for `get_check_log`, broadened in-service
for `inventory.check_view` holders — unchanged from pass 1). The nine
supply/swap endpoints (`get_supply_expiring_items` through `swap_item_lot`)
keep their pass-1 gates exactly, permission strings renamed only:
`inventory.check_view OR inventory.manage` (`get_supply_expiring_items`);
`inventory.check_view OR inventory.check_submit OR inventory.view`
(`get_apparatus_inventory`, `get_item_deployed_lots`); `inventory.check_
submit OR inventory.check_manage OR inventory.manage` (`report_item_used`,
`update_deployed_lot`, `set_item_quantity`, `swap_item_lot`); `inventory.
check_manage OR inventory.manage` (`clear_item_restock`); `inventory.check_
view OR inventory.view` (`get_item_deployments` — the deliberately-
unadjudicated discrepancy against `update_deployed_lot`'s tighter gate,
carried forward, see below).

`shift_completion.py` — 21/21 authenticated, unchanged from pass 1/2's
enumeration: `training.manage` on every officer-facing endpoint, bare
`get_current_user` on the four self-scoped ones (`my-reports`, `my-stats`,
`get_shift_report` — additionally scoped in-service to trainee/officer/
`training.manage` — and `acknowledge_report`, self-scoped to
`trainee_id=current_user.id`).

### New surface read in full (not previously audited)

- **Catalog linking** (`suggest_inventory_matches`, `link_inventory_items`,
  `get_link_coverage`, `_linkable_items`, `_get_template_row`,
  `equipment_check_service.py:4101-4308`) — both sides of the read (template)
  and write (link) path resolve through `_get_template_row`/`_linkable_items`,
  which join `CheckTemplateItem → CheckTemplateCompartment →
EquipmentCheckTemplate` filtered on `organization_id`; `link_inventory_
items` additionally validates every client-supplied `inventory_item_id` in
  the links payload against `InventoryItem.organization_id == organization_id`
  before writing (the XC-1 shape EC2-3/EC2-4 established, applied to a new
  write path). `suggest_inventory_matches` is read-only (fuzzy-matches
  against the caller's own `InventoryItem` rows, writes nothing).
- **Sealed-container support** (`_create_check_seals`, `_sealed_compartment_
ids`, `get_last_check_seals`, lines 1557-1629, 2690-2749) — `template_id`
  reaches `_sealed_compartment_ids` (which itself takes no
  `organization_id`) only after being validated against the caller's org at
  each of its three call sites: `submit_check` resolves it through
  `_resolve_templates`/`selected_template` before ever reaching the seal
  helpers (traced directly, `equipment_check_service.py:1915-1934`),
  `submit_standalone_check` and `complete_incomplete_check` resolve their
  template the same way earlier in each method. `get_last_check_seals`
  (the read endpoint) takes `organization_id` directly and passes it through.
  Migration `20260823_1100_d5b207e4f139` adds `is_sealed` (`NOT NULL`,
  server default `0`) to `check_template_compartments` and creates
  `shift_equipment_check_seals` with `template_compartment_id` as
  `ondelete="SET NULL"` **and** `nullable=True` — Pitfall #2 checked and
  clean.
- **Bulk item add/delete with idempotency** (`add_items_bulk`,
  `_replay_bulk_request`, `delete_items_bulk`, lines 999-1303) — both
  resolve `compartment_id` through the org-scoped `_get_compartment` before
  doing anything else; `add_items_bulk` runs `_validate_item_fks` (in-org
  `inventory_item_id`/`equipment_id`) on every item in the batch before the
  first write; both take a locking read on the parent compartment
  (`with_for_update()`) to serialize append-position allocation / retry
  detection against a concurrent batch on the same compartment, matching
  Pitfall #27's shape (the parent is locked, and the read that decides the
  outcome — the ledger lookup, the max-sort-order read — is itself a
  locking read, not a plain `SELECT` against a stale REPEATABLE READ
  snapshot). The idempotency ledgers (`EquipmentCheckBulkRequest`/
  `EquipmentCheckBulkDeleteRequest`) are keyed
  `(organization_id, compartment_id, idempotency_key)` unique, with a
  payload-hash check on replay so a reused key against a different payload
  is rejected rather than silently returning the wrong batch. Both new
  tables' migrations (`20260821_8a4f2d1c9b30`,
  `20260829_1200_d4e8f1a2b3c4`) match their models exactly:
  `organization_id`/`compartment_id` both `ondelete="CASCADE"` and
  `nullable=False` — no Pitfall #2 exposure (cascade, not SET NULL).
- **`replace_compartments`, `clone_compartment`, `reorder_compartments`,
  `reorder_items`** (lines 762-949, 1283-1303) — `replace_compartments`
  validates every nested item's FKs before deleting the existing tree (fail
  before destroy, not after) and locks the doomed rows
  (`with_for_update()`) before deleting them; rejects a replacement entry
  that names a parent (the endpoint always sends a flat list, so this also
  closes off a route to the cross-template dangling-parent shape AP-14/AP-16
  guard against on the create/delete paths). `clone_compartment` resolves
  its source through the org-scoped `_get_compartment` and reuses the
  source's own `template_id`/`parent_compartment_id` — it cannot manufacture
  a cross-org or cross-template link because every field it writes is copied
  from an already-org-validated row, not client-supplied. `reorder_
compartments`/`reorder_items` mutate only entries found in the org-scoped
  parent's already-loaded in-memory collection (`template.compartments` /
  `compartment.items`); an id in `ordered_ids` that doesn't belong to the
  parent is silently skipped rather than rejected — a correctness quirk
  (a bogus id in the list has no effect and the response gives no error),
  not a tenant-isolation gap, since nothing outside the org-scoped
  collection can be reached or written through this path.

### Re-verified: every pass-1/2 fix intact at its current location

Read each fix directly rather than re-citing the doc, since line numbers
moved with the file's growth:

- **EC-1** (`_update_apparatus_deficiency`, `equipment_check_service.py:
1631-1660`) — still filters `Apparatus.id == apparatus_id,
Apparatus.organization_id == organization_id`.
- **EC-2/EC2-3/EC2-4** (`_validate_item_fks`, line 955; `item_names` lookup
  inside `get_my_checklists`) — `_validate_item_fks` still checked via
  `is_in_org` and is now also called from `add_items_bulk` and
  `replace_compartments`'s nested items (new call sites since pass 1, both
  confirmed present above).
- **EC-4** (`clone_template`'s apparatus XC-3, line 448) — still org-scopes
  the target apparatus lookup and raises `ValueError` on a foreign id.
- **EC-6** (`create_report`'s `shift_id`-absent branch,
  `shift_completion_service.py:294-310`) — still validates `trainee_id` is a
  user in the caller's org before creating the report.
- **EC-9** (`get_report`, `shift_completion_service.py:1145`) — still takes
  an optional `organization_id` and filters on it; `review_report`/
  `acknowledge_report`/`update_report` all still resolve through it.
- **EC-10** (`complete_incomplete_check` auto-fail rule) — still present.
- **EC-12** (`report_item_used` locking, line 3302-3320) — `_get_item_with_
template(..., for_update=True)` still present, still followed by a locking
  read on the item's deployed lots before the consume.
- **EC-13** (`update_deployed_lot`'s submitter-quantity-inflation guard,
  lines 3428-3479) — `if not allow_metadata_change and quantity >
target.quantity: raise PermissionError(...)` still present verbatim;
  `swap_item_lot`'s `enforce_submitter_limits` still reads that
  now-protected value as its cap.
- **EC-14** (`apiCache.ts`'s `/equipment-checks` prefix) — present,
  unmodified, at line 103.
- **EC-11** (compliance metrics) — still hardcoded to 0 in
  `get_compliance_report`; confirmed still an unbuilt feature (an
  expected-check-cadence model does not exist in the schema), not a
  regression.
- **`get_item_deployments` vs. `update_deployed_lot` permission-gate
  discrepancy** — still present exactly as `docs/KNOWN_LIMITATIONS.md`
  records it (`inventory.check_view OR inventory.view` vs. the metadata-
  change guard inside the tighter-gated sibling); still deliberately
  unadjudicated, not re-flagged as new.

### Additional checks this pass

- **LIKE escaping** — the module's one `.ilike()` call
  (`equipment_check_service.py:5069`, the failed-item-search filter) still
  passes `like_pattern(item_name)` with `escape=LIKE_ESCAPE_CHAR`.
- **CSV export** — `export_csv` (`equipment_check.py:1432-1437`) still uses
  `SafeCsvWriter`.
- **SMS allowlist (Pitfall #18)** — `grep` for `SMSService`/`SmsAlert`/
  `resolve_sms_recipients` in both service files returns 0 hits; the only
  notification paths are in-app `NotificationLog` rows and optional email
  (`_send_check_failure_notification`, `_send_notification`), both
  email-first per the module's existing design, no new SMS surface added.
- **`_send_check_failure_notification`'s recipient-email lookup**
  (`equipment_check_service.py:4788-4794`) — `select(User.email).where(
User.id.in_(recipient_ids), ...)` carries no explicit `organization_id`
  filter, but `recipient_ids` is built exclusively from two already-org-
  scoped sources earlier in the same method: the shift's own
  `shift_officer_id` (the shift was already fetched org-scoped by the
  caller) and a `user_positions` join explicitly filtered
  `Role.organization_id == organization_id`. Not exploitable — the same
  read-after-validate shape EC-8 already established as harmless elsewhere
  in this file — noted rather than silently passed over, not raised as a
  new finding.
- **Frontend module location and auth wiring** — the feature's frontend now
  lives under `frontend/src/modules/inventory/` (12 files: `pages/
EquipmentCheck*.tsx`, `pages/MyEquipmentPage.tsx`, `pages/Equipment
RequestsPage.tsx`, `pages/EquipmentKitsPage.tsx`, `components/
EquipmentCheckTemplateList.tsx`, `services/equipmentCheckApi.ts`, plus
  three `.ts` helper files). `services/equipmentCheckApi.ts` uses the shared
  `createApiClient` factory (`withCredentials: true`, CSRF header
  interceptor confirmed present in the factory itself) rather than a
  hand-rolled axios instance — Pitfall #7 satisfied by construction.
  Grepped (not read line-by-line — partial scope, noted rather than
  assumed) all 12 files for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, the banned `.toLocale*` date methods, and raw
  `fetch(` — zero hits across all four in every file except one comment in
  `EquipmentCheckTemplateList.tsx` referencing a past `window.prompt` fix
  (not a live call).
- **`EquipmentCheckTemplateBuilder.tsx` is out of this pass's depth,
  deliberately.** This file is the same one `AP-13-apparatus-nfc.md` has
  been auditing across ten Codex-reviewed passes (autosave/subtree-delete
  concurrency, not tenant isolation or auth) — re-auditing it here would
  duplicate that rotation entry's own in-progress work rather than add
  coverage. As of this pass, PR #2200 (AP-13 pass 9, merged `05372cb9`)
  left **three unresolved Codex review threads** on this exact file — one
  P1 (`moveItemToCompartment` bypasses the new `registerInFlightSave`
  invariant), one P2 (a `handleSave` reentrancy gap), one P1 (a test mock
  not reset per Pitfall #28) — recorded in `PROGRESS.md`'s 2026-09-03 log
  entry for feature 13. None of the three are tenant-isolation, auth, or
  permission defects (this feature's lens); all three are carried forward
  under AP-13, not duplicated here.

**No new findings.** No code changes this pass — every fix from pass 1/2
verified intact, every new route/service method since pass 2 correctly
gated and org-scoped, three new tables' migrations correct.

## Completion gate (pass 3)

| Check                                                             | Result                                                                                  |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                              | ✅ 1449 files unchanged                                                                 |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.1, CI's pin) | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ 414 revisions, single head `e3a9c1d5b7f2`                                            |
| `pytest tests/ -q -k "equipment_check or shift_completion"`       | ✅ 386 passed, 1 skipped (pre-existing, `pywebpush` not installed)                      |
| `pytest tests/` (full backend suite)                              | ✅ 10439 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `npx tsc --noEmit`                                                | ✅ 0 errors                                                                             |
| `npx eslint .`                                                    | ✅ 0 errors                                                                             |

---

## Pass 2 (2026-08-28) — zero diff across the six declared files; two adjacent files reviewed on Codex follow-up, both clean

**Diff scope.** Pass 1 merged as `2a7e47ee` (PR #1842). `git diff --stat
2a7e47ee..origin/main` for all six declared backend files (`equipment_check.py`,
`shift_completion.py`, `equipment_check_service.py`,
`shift_completion_service.py`, `equipment_check_pdf.py`, `models/apparatus.py`)
returned **no output — byte-identical**. No migration since pass 1 touches an
equipment-check/shift-completion/deployed-lot table (`git log
2a7e47ee..origin/main -- backend/alembic/versions/` lists 19 new migration
files; none references `equipment_check`, `shift_completion`,
`check_template`, or `deployed_lot`). A broad `grep` across `frontend/src` for
every file mentioning `equipment-check`/`equipment_check`/`shift-completion`/
`shift_completion` found 41 hits; diffing those specific files since `2a7e47ee`
turned up ten with changes, all incidental substring matches from unrelated
rotation features landing in the same window — `NotificationCard.tsx` (a
generic CTA-label addition + an unrelated mark-read-await fix),
`SideNavigation.tsx`/`TopNavigation.tsx` (nav-only diffs not touching the
`equipment_check.*` permission strings they reference), `training.ts`/
`testingRegistry.ts` (a new `grants_qualification` field and a new testing
module, feature 19's territory), `eventServices.ts` (inventory type additions,
feature 11's territory), `mobile-route-inventory.ts` (route-list entries,
unchanged paths), and `apiCache.ts`/`apiCache.test.ts` (three new
`UNCACHEABLE_PREFIXES` entries for other features' endpoints — the
`/equipment-checks` entry EC-14 added in pass 1 is present, unmodified, at its
original line). `modules/scheduling/services/api.ts` changed (an unrelated
`getMyAttendance` 404-handling fix, FE2-34-8 from the frontend-shared pass),
but touches scheduling's shift-attendance polling, not this feature's
equipment-check/shift-completion surface. **Net: nothing in the six declared
files changed.**

**Scope correction (Codex review of this PR).** The zero-diff claim above
covered only the six files pass 1 declared; it did not check adjacent files
outside that list that also implement pieces of this feature.
[Codex flagged](https://github.com/thegspiro/the-logbook/pull/1963#discussion_r3880196422)
two: `app/services/scheduled_tasks.py` (end-of-shift equipment-check reminder
task) and `app/services/scheduling_service.py` (`ShiftCall.responding_members`,
which `ShiftCompletionService` reads for trainee call attribution). Both had
in fact changed since `2a7e47ee` — confirmed with `git log
2a7e47ee..origin/main -- backend/app/services/scheduled_tasks.py
backend/app/services/scheduling_service.py`, commits including `c19ecc0f`,
`f439cf07`, `27c78fcf`, `b10a8ca7`, and the message-delivery-idempotency
chain. Both are reviewed below. **Verdict: clean, no findings, no code
change required.**

### Adjacent files reviewed on follow-up

**`scheduled_tasks.py` — `run_end_of_shift_checklist_reminders`
(:2218-2410).** This is the end-of-shift equipment-check reminder task named
in the Codex comment. Read the full function plus its three changed hunks
since `2a7e47ee` (all from `c19ecc0f`, PR #1915 — a different rotation
feature's fix, CRON2-31):

- The `Shift` query at :2257 filters `Shift.organization_id == str(org.id)`,
  and the function itself only runs per-org via `_for_each_org` (:509),
  which itself filters `Organization.active.isnot(False)`. `shift_ids` (:2268)
  is built exclusively from that org-scoped result, so the two batched
  follow-up queries (`ShiftEquipmentCheck`/`ShiftAssignment` `.where(...
.in_(shift_ids))`, :2272 and :2280) cannot pull another org's rows — a
  foreign id could not appear in `shift_ids` to begin with. `NotificationLog`
  rows are created with `organization_id=str(org.id)` (:2381) and
  `recipient_id` drawn only from `assigned_map`, itself keyed from the same
  org-scoped `shift_ids` join. No cross-org read or notify path.
- The three-hunk change adds `.join(User, ...).where(User.is_active.is_(True))`
  to the assignment lookup (:2282-2290) and stops stamping the
  `eos_checklist_reminder_sent` dedup flag on three early-`continue` branches
  (no apparatus yet, no templates yet, every assignee filtered out) that
  previously stamped it. Both are correctness/availability fixes (a
  deactivated member no longer gets a reminder; a shift assigned or given an
  apparatus later in the window still gets its reminder instead of being
  silently and permanently skipped) — neither touches auth, tenant scoping,
  or what data reaches whom beyond narrowing the recipient set to active
  users, which is a tightening, not a loosening.
- `resolve_check_templates` (:548), which this function calls, is unchanged
  since `2a7e47ee` and out of this diff's scope; it filters
  `EquipmentCheckTemplate.organization_id == str(organization_id)`
  correctly. Its apparatus-type fallback (:577) resolves `Apparatus.id ==
str(apparatus_id)` without an org filter, but `apparatus_id` here is never
  client-supplied — it comes from `shift.apparatus_id` on an already
  org-scoped `Shift` row — so this is not reachable cross-tenant through this
  path. Pre-existing, unchanged, noted rather than silently passed over.
- `run_post_shift_validation` (:1359-1420ish) also references equipment
  checklists (folds "outstanding end-of-shift checklists" into its message)
  and gained a `Shift.status != ShiftStatus.CANCELLED` filter in the same
  window (CRON2-31-3) — a correctness fix for a different bug (a cancelled
  shift generating a bogus validation prompt forever), not a tenant or auth
  change. Same org-scoping shape as above (`Shift.organization_id ==
str(org.id)`, unchanged).

No finding. Checked against CHECKLIST.md's seven dimensions for what
changed: tenant isolation (§3) and abuse resistance (§6, the dedup-flag
fixes prevent both notification-storm and permanently-silenced-reminder
failure modes) are the only dimensions this diff touches, and both check out.

**`scheduling_service.py` — `ShiftCall.responding_members` validation
(:1183-1202, :2073-2087, :2137-2141).** This is a real, already-applied XC-1
fix, from `f439cf07` ("re-verify SCH-1..8, fix 1 XC-1 gap in shift calls"),
feature 15's own pass — reviewed here for the first time from EC-14's angle
since `ShiftCompletionService` (this feature's territory) is a reader.

- `_all_users_in_org` (:1183) is a batched `SELECT User.id WHERE id IN (...)
AND organization_id = :org` check; `create_shift_call` (:2057) and
  `update_shift_call` (:2128) both call it against `responding_members`
  before persisting, rejecting the write with `"One or more members are not
in your organization"` if any id doesn't resolve in-org. This closes
  exactly the XC-1 gap CLAUDE.md Pitfall #14c describes: a client-supplied FK
  id array stored into JSON with no prior existence/tenancy check.
- Both mutating methods re-verify the shift itself is in-org
  (`get_shift_by_id`/`get_shift_call_by_id`, both filtering
  `organization_id`) independent of the endpoint-level check.
- The endpoints (`api/v1/endpoints/scheduling.py:1418-1511`) gate
  create/update/delete behind `scheduling.manage` **or** being the shift's
  named officer, resolved through `_authorize_shift_management` (:180),
  which itself fetches the shift org-scoped first (404 if not in-org) before
  checking permission — XC-3 and the permission-sensitivity match (§2) both
  hold: this is officer-level write access to per-incident attribution data,
  not a member-self-service surface.
- **Traced the `ShiftCompletionService` consumer specifically** (the
  concern the Codex comment raised): `_get_trainee_call_data_from_shift`
  (`shift_completion_service.py:112`) searches `ShiftCall.responding_members`
  for `trainee_id` to auto-populate a report's call count. Its one caller,
  `create_report` (:238), only reaches it after `shift_id` is validated
  `Shift.organization_id == str(organization_id)` (:241) **and** `trainee_id`
  is confirmed to have a `ShiftAttendance` or `ShiftAssignment` row on that
  specific shift (:253-274) — so a caller cannot use this path to attribute
  a call to a trainee who was never tied to the shift in the first place;
  `responding_members` only ever narrows an already-validated trainee's
  count, it cannot manufacture one. The reverse reader,
  `compute_member_call_counts` (:677, unchanged, out of this diff), is only
  called from two sites that both resolve `shift_id` through an org-scoped
  `Shift` fetch first (`scheduling.py:590`, `scheduling_service.py:6416`
  inside `finalize_shift`) — checked because the code comment on the new
  validation cites it as a reader, not because it changed.
- The remaining two hunks in this file's diff (:6129, :6155 —
  `compliance_value` graded from raw stored minutes instead of the rounded
  hours figure) are a compliance-requirement grading fix, unrelated to
  `responding_members`/call attribution and outside what the Codex comment
  raised; not reviewed as part of this pass (scheduling's own requirements
  surface is feature 15's territory).

No finding. Checked against CHECKLIST.md: tenant isolation (§3, XC-1 — the
fix is sound and complete) and authorization (§2, permission matches
sensitivity) are the dimensions this diff touches; both check out.

**Given zero diff, re-verified every pass-1 fix by reading the current code
directly** (not by re-citing the doc), plus a fresh AST-based route/permission
enumeration, rather than treating "unchanged" as "still correct by
assumption":

- **Route/permission enumeration.** A Python AST walk of both endpoint files'
  `@router.<verb>` decorators (walking `Depends(...)` in each function
  signature, plus router-level `dependencies=` lists) reproduced **47/47** and
  **21/21** routes with the exact permission strings pass 1's route inventory
  table lists — no drift, no new route, no route that lost its dependency.
- **EC-1** (`_update_apparatus_deficiency`, `app/services/
equipment_check_service.py:1072`) — still filters
  `Apparatus.id == apparatus_id, Apparatus.organization_id ==
organization_id`; read the function body directly.
- **EC-2 / EC2-4** (`item_names` lookup, `equipment_check_service.py:2265`) —
  still filters `InventoryItem.organization_id == organization_id`, with the
  original EC2-4 explanatory comment intact.
- **EC-6** (`create_report`'s `shift_id`-absent branch,
  `shift_completion_service.py:294`) — still validates `trainee_id` is a user
  in the caller's org before creating the report.
- **EC-9** (`get_report`, `shift_completion_service.py:1145`) — still takes an
  optional `organization_id` and filters on it; all four call sites
  (`get_shift_report` endpoint at `shift_completion.py:513`,
  `acknowledge_report`/`update_report`/`review_report` in the service) still
  pass the caller's org. Traced `acknowledge_report`
  (`shift_completion_service.py:1439`) and `review_report`
  (`:1483`, reached from both the single and batch-review endpoints) end to
  end — both resolve their target exclusively through the org-scoped
  `get_report`, so `POST /shift-completion/batch-review`'s client-supplied
  `report_ids` list cannot touch a foreign-org report.
- **EC-10** (`complete_incomplete_check`,
  `equipment_check_service.py:1742`) — still re-applies the auto-fail rule
  before computing aggregate counts.
- **EC-12** (`report_item_used`,
  `equipment_check_service.py:2662`) — still locks the item
  (`for_update=True`) and takes a locking read on the item's
  `CheckItemDeployedLot` rows before the consume, in the same lock order
  `swap_item_lot` uses.
- **EC-13** (`update_deployed_lot`,
  `equipment_check_service.py:2839`) — still raises `PermissionError` when a
  submit-only caller (`allow_metadata_change=False`) requests a quantity
  above the lot's stored value; `swap_item_lot`'s `enforce_submitter_limits`
  (`:3203`–`3242`) still reads that now-protected `quantity` as its cap.
- **EC-14** (`apiCache.ts`'s `/equipment-checks` prefix) — present, unmodified.
- **EC-11** (compliance metrics) — still hardcoded
  (`equipment_check_service.py:4213,4280`); confirmed still an unbuilt
  feature, not a regression.
- **`get_item_deployments` vs. its sibling's permission gate** — still
  documented as the carried-forward, deliberately-unadjudicated discrepancy
  in `tests/test_permission_gate_composition.py:79-80` and
  `docs/KNOWN_LIMITATIONS.md`. Unchanged; not re-flagged as new.

**Additional checks this pass** (not previously written up as explicit
verified-good items):

- **LIKE escaping** — the module's one `.ilike()` call
  (`equipment_check_service.py:4330`, the failed-item-search filter) still
  passes `like_pattern(item_name)` with `escape=LIKE_ESCAPE_CHAR`. No raw SQL
  (`text(...)`) anywhere in either service file.
- **CSV export** — `export_csv` (`equipment_check.py:1286-1291`) uses
  `SafeCsvWriter`, not a bare `csv.writer`.
- **`SET NULL` nullability** — every `ondelete="SET NULL"` FK in
  `models/apparatus.py` is paired with `nullable=True` (spot-checked
  directly; also covered by the whole-app `test_set_null_fks_are_nullable`
  guard test).
- **JSON columns** (`crew_positions`, `custom_field_values`,
  `assigned_positions`, `item_ids`, `changes`) — no shallow-copy-then-reassign
  mutation pattern found; every write is either a fresh assignment or a
  read-only access, not an in-place nested mutation of a value already
  attached to a tracked instance.
- **Frontend equipment-check pages** (`EquipmentCheckForm.tsx`,
  `EquipmentCheckTemplateBuilder.tsx`, `MyChecklistsPage.tsx`,
  `CheckLogPage.tsx`, `ShiftCheckInPage.tsx`, `ShiftDetailPanel.tsx`,
  `ApparatusInventoryPage.tsx`, `FleetBoardPage.tsx`,
  `ApparatusDetailPage.tsx`, `EquipmentChecksTab.tsx` — ~12,400 L combined):
  grepped rather than read line-by-line (partial-scope, noted rather than
  silently assumed) for `window.confirm`/`alert`/`prompt`
  (CLAUDE.md Pitfall #16), `dangerouslySetInnerHTML`, banned
  `.toLocale*` date methods, and direct `fetch()` bypassing the API client —
  **zero hits for all four**. `EquipmentCheckForm.tsx`'s offline draft
  (`localStorage` key `equipment-check-draft-{shiftId}-{templateId}`, saving
  in-progress check results/notes/seals) is swept by
  `shiftReportDrafts.ts::clearAllDrafts()`'s `EQUIPMENT_CHECK_DRAFT_KEY_PREFIX`
  match on logout, which `purgeLocalMemberData()` runs from `authStore.ts` —
  this is the pre-existing FE-6/FE-7 mechanism (feature 34's pass 2), traced
  directly here rather than assumed, and it correctly covers this feature's
  draft key. Not a new fix; recorded because it was never previously verified
  as covering this specific key prefix.
- **Batch endpoints re-checked for tenant isolation on client-supplied ids**
  (`batch_create_shift_reports`'s `crew_member_ids`,
  `batch_review_reports`'s `report_ids`): the review-batch path resolves
  exclusively through the org-scoped `get_report` (above). The create-batch
  path's `shift_id`-present branch never validates `trainee_id` directly, but
  requires a pre-existing `ShiftAssignment`/`ShiftAttendance` row linking
  `trainee_id` to the already org-validated `shift_id` — those link rows are
  created only through the (separately-reviewed, feature 15's) scheduling
  module's own org-scoped assignment flow, so a foreign `trainee_id` cannot
  satisfy the check. This is the same reasoning EC-6's fix already recorded
  for this exact branch ("the `shift_id`-present path already tied the
  trainee via attendance/assignment") — re-verified by reading the branch
  directly rather than re-citing it, not a new finding.

**No findings.** No code changes this pass.

## Revision note

First drafted as "no defect found, no code changes" after a full read of the
nine new supply/swap endpoints. **A Codex review of that draft PR caught
three real issues** the draft missed — a capacity-check race, a submitter
permission bypass reachable through a second entry point, and a caching gap
against newly-added PII-carrying endpoints — plus confirmed one already-known,
deliberately-unadjudicated item (the `get_item_deployments` permission-gate
discrepancy) needed to be written down rather than silently re-verified as
fine. All three real findings verified and fixed below. Same shape as
FAC-12's draft-vs-final split: an initial "clean" pass that under-scrutinized
a genuinely large new surface, corrected by review before merge.

## Scope

This is the most heavily audited module by finding-count in the whole
rotation: module-audit iteration 7 found and fixed 11 issues including a
HIGH-severity cross-tenant apparatus write (EC-1), then 4 app-review Tier B
passes closed a MED read-leak (EC2-4) app-review itself found on
re-verification. Two items remain open, both non-security by design: EC-11
(compliance-cadence metrics hardcoded to 0 — an unbuilt feature) and the EC-7
residual (whether submit endpoints should require `equipment_check.submit`
— an owner permission-design call already answered once, not a defect).

Re-verified all 11 fixes from the module audit plus EC2-4/EC2-3/EC2-5 from
app-review — all intact.

**Growth since the last full read:** `equipment_check.py` grew from 34 to 47
routes (+13); `shift_completion.py` is unchanged at 21. The growth is a
whole feature area — supply-officer stock consumption/swap/recount against
deployed lots (`report_item_used`, `get_item_deployed_lots`,
`update_deployed_lot`, `set_item_quantity`, `clear_item_restock`,
`get_item_deployments`, `swap_item_lot`, plus the read-only
`get_supply_expiring_items`/`get_apparatus_inventory`) — added across
several commits that each carried their own Codex review round during
development. Read all nine new endpoints and their service methods in full
rather than sampling, since this is exactly the shape of surface
(client-supplied ids reaching inventory-quantity writes) this module's own
history (EC-1/EC-2/EC-4) shows is where its defects have lived. The draft
read every method for org-scoping and permission gating on the happy path
and found none of that broken (correct, see Verified good below); it did not
model concurrent callers against `report_item_used`, did not trace how
`update_deployed_lot`'s quantity field feeds `swap_item_lot`'s submitter cap,
and did not check the new endpoints against the frontend's response cache —
which is where all three real findings were.

## Route inventory

Auth coverage reconciled exactly: `equipment_check.py` is 47/47 authenticated
— 6 bare-`get_current_user` routes (`get_my_checklists`,
`get_my_checklist_history` self-scoped; `get_check_log` self-scoped for
non-privileged callers, broadened for `equipment_check.view` holders per its
own docstring; `upload_check_item_photos` crew-work, org-scoped in the
service; `get_template_changelog` — gated via a router-level
`dependencies=[Depends(require_permission("equipment_check.manage"))]`
rather than inline on `current_user`, which is why a naive grep for the
inline pattern undercounts by exactly this route; `download_csv_sample` — a
static sample file, auth-only, no data). `shift_completion.py` is 21/21 — 4
bare routes (`my-reports`/`my-stats` self-scoped; `get_shift_report` is
org-scoped via `get_report(id, organization_id)` — the EC-9 fix, confirmed
still in place — and additionally requires the caller be the trainee, the
filing officer, or hold `training.manage`; `acknowledge_report` is
self-scoped to `trainee_id=current_user.id`).

### New supply/swap surface — read in full

- **`report_item_used`, `set_item_quantity`, `clear_item_restock`,
  `get_item_deployed_lots`, `update_deployed_lot`** all resolve
  `template_item_id` through `_get_item_with_template`, a shared helper that
  joins `CheckTemplateItem → CheckTemplateCompartment → EquipmentCheckTemplate`
  and filters `EquipmentCheckTemplate.organization_id == organization_id` —
  a foreign id resolves to nothing, matching the fix pattern EC-2 already
  established for this exact join. `update_deployed_lot` additionally
  distinguishes "submitter changed only the count" from "submitter tried to
  rewrite the lot number/date," raising `PermissionError` only for the
  latter — read the logic and confirmed it checks against the row's stored
  values, not merely which keys were sent, so a quantity-only save by a
  submit-only crew member isn't wrongly blocked. **`report_item_used` had a
  read-modify-write race — see EC-12.** **A submit-only caller could use
  `update_deployed_lot`'s quantity field to bypass `swap_item_lot`'s
  submitter cap — see EC-13.**
- **`swap_item_lot`** (the highest-risk of the nine — decrements
  `InventoryLot.quantity`) locks `_get_item_with_template(...,
for_update=True)`, then separately locks the position's
  `CheckItemDeployedLot` rows, then locks the target `InventoryLot` row — in
  that specific order, with a code comment explaining why the order is fixed
  (both this swap's own read-modify-write on deployed lots and a second
  concurrent swap's would otherwise race, and a consistent lock order across
  callers avoids a deadlock between two swaps drawing on each other's lots).
  This is the Pitfall #27 shape applied correctly to three separate rows,
  not just the count. `enforce_submitter_limits` caps how much a
  submit-only caller may draw (only enough to cover an actual shortfall or
  replace actually-expired stock), computed from the row's live state, not
  client-supplied — but the figure it trusts as that cap was itself
  attacker-influenceable through a second endpoint (EC-13).
  `allow_first_link=False` for submit-only callers blocks the one operation
  that's a standing configuration decision (binding a checklist position to
  a catalog item for the first time) rather than a stock movement.
- **`get_supply_expiring_items`/`get_apparatus_inventory`** (read-only) both
  pass `organization_id` straight through to their service methods; spot-read
  both service bodies — org-scoped throughout, no client-supplied ids beyond
  the org-implicit apparatus id (`get_apparatus_inventory` 404s cleanly on a
  foreign/missing apparatus id rather than resolving it unscoped). Both
  responses carry reporter names, free-text notes and deployed-lot detail —
  see EC-14 (the frontend cache exclusion, not a backend defect).
- **`get_item_deployments`** — reverse lookup (inventory item → checklists
  carrying it) — org-scoped on the `inventory_item_id` input. Gated on
  `inventory.view`, while its sibling `update_deployed_lot`-adjacent surface
  gates on `inventory.manage` for the equivalent write. This is a **carried-
  forward, deliberately-unadjudicated** discrepancy, not a new finding —
  `tests/test_permission_gate_composition.py`'s `ALLOWED` dict already
  documents it as "unadjudicated: inventory.view here vs inventory.manage on
  its sibling," reasoning that tightening a permission gate is a behavior
  change and a product call, not a test's (or a security review's) to make
  unilaterally. Left as-is; mirrored into `docs/KNOWN_LIMITATIONS.md` so the
  next reviewer does not need to rediscover it either.

## Verified good ✅

- **Auth coverage 47/47 + 21/21**, enumerated and reconciled above (one
  route's gate lives in the decorator's `dependencies=` list rather than
  inline — accounted for, not a gap).
- **EC-1 (HIGH) still fixed** — `_update_apparatus_deficiency` still
  org-scoped; `submit_standalone_check`'s `apparatus_id` still validated
  in-org before use.
- **EC-2/EC2-3/EC2-4 (MED, the template-item/inventory-item read-leak +
  write-back class) still fixed** — `_load_template_items_map` and the
  `item_names` lookup both still filter on the organization-scoped join;
  `_validate_item_fks` still present at the write paths.
- **EC-3 (submit-permission gate on the lot swap) still intact**, and the
  new `swap_item_lot`/`update_deployed_lot` extend the same
  narrowed-not-excluded pattern rather than reopening it.
- **EC-4 (clone_template apparatus XC-3) still fixed.**
- **EC-9 (`get_report` org-scoping) still fixed**, confirmed at both
  remaining direct callers.
- **EC-10 (auto-fail rule applied consistently between initial submit and
  completion) still fixed.**
- **Org-scoping and permission gates on all nine new endpoints' happy
  paths** — the draft's read of this was correct; the gaps were in
  concurrency and in a cap computed from a value another endpoint could
  inflate, not in the gates themselves.
- **No SQL injection**, no PK-bypass patterns in either file.

## Findings

### EC-12 — MED (correctness/availability) — `report_item_used` was an unlocked read-modify-write on deployed-lot quantities — ✅ FIXED

**What:** `report_item_used` reads each deployed lot's `quantity`, decrements
it by the amount used, and writes it back — with no lock held across the
read and the write. Two crews reporting use of the same item at the same
time (a common shape: a Return-to-Service and a routine daily check both
touching the same rig) both read the same starting quantity and both
decrement it independently.
**Where:** `app/services/equipment_check_service.py:2662`
(`report_item_used`).
**Failure scenario:** an item has 4 units deployed. Two `POST
.../report-used` calls each reporting `quantity_used=1` arrive close
together. Both read `quantity=4`, both compute `4-1=3`, both write `3`. The
truck now shows 3 on hand and `restock_needed` set once, when two units were
actually used and the true count is 2 — an availability gap: the
next crew trusts a stock figure that overstates what is actually aboard.
**Impact:** correctness/availability, not data disclosure — same class as
CLAUDE.md Pitfall #27, applied here to a decrement instead of a capacity
cap.
**Fix:** lock the item row (`_get_item_with_template(...,
for_update=True)`, mirroring the parameter `swap_item_lot` already used) and
additionally take a locking read on the item's `CheckItemDeployedLot` rows
before the read-modify-write, in the same lock order `swap_item_lot`
already establishes for this item (position row, then its deployed lots) so
the two operations cannot deadlock against each other. Guard tests:
`test_equipment_check_lot_replacement.py::TestReportItemUsedIsLocked`
(source-inspection: both locks present, and the deployed-lots lock precedes
the consume call).

### EC-13 — MED (authorization bypass) — a submit-only caller could inflate a deployed lot's recorded quantity to raise `swap_item_lot`'s replacement cap — ✅ FIXED

**What:** `swap_item_lot`'s `enforce_submitter_limits` trusts the _target_
deployed lot's stored `quantity` as the ceiling on how much a submit-only
caller may draw when replacing it — by design, so a submitter can replace
exactly what has expired and no more. `update_deployed_lot`, called with
`allow_metadata_change=False` for a submit-only caller, blocked that caller
from rewriting the lot number or expiration date on a nonzero-quantity save,
but placed **no equivalent restriction on raising the quantity itself** — a
submitter could `PATCH` the deployed lot's `quantity` upward first, then
call `swap_item_lot` against the now-inflated figure.
**Where:** `app/services/equipment_check_service.py:2788`
(`update_deployed_lot`), consumed with `allow_metadata_change=False` by
`api/v1/endpoints/equipment_check.py`'s submit-only permission branch;
exploited via `swap_item_lot`'s `enforce_submitter_limits` at line ~3229.
**Failure scenario:** a deployed lot legitimately holds 1 expired unit. A
submit-only crew member calls `update_deployed_lot(quantity=6)` — no
metadata changed, so the existing check passed it — then calls
`swap_item_lot` naming that lot as the replacement target. The submitter cap
now reads 6 instead of 1, letting a submit-only caller draw five units of
fresh stock they were never entitled to authorize, self-escalating a
capacity a `.manage` holder was supposed to set.
**Impact:** authorization bypass — a submit-only permission effectively
grants the manage-level authority to set the submitter's own draw limit.
No data disclosure.
**Fix:** `update_deployed_lot` now raises `PermissionError` when
`allow_metadata_change=False` and the requested `quantity` exceeds the lot's
current stored quantity — a decrease (the ordinary "we used one" or "we
found fewer than the record said" correction) and zero-quantity removal
remain unrestricted, since neither can inflate a future cap. Manage-level
callers (`allow_metadata_change=True`) are unaffected. Guard tests:
`test_equipment_check_expiration_sync.py::TestUpdateDeployedLot::test_submitter_cannot_inflate_a_deployed_lots_quantity`,
`::test_submitter_can_still_decrease_a_deployed_lots_quantity`,
`::test_manager_can_still_increase_a_deployed_lots_quantity`.

### EC-14 — LOW (data exposure) — the new supply endpoints were never added to the frontend's cache exclusion list — ✅ FIXED

**What:** `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES` predates
this iteration's nine new endpoints. `report_item_used`'s restock note is
free text a crew member writes (PII-adjacent by content, not by field name);
`get_item_deployed_lots`/`get_apparatus_inventory`/`get_supply_expiring_items`
all return reporter names alongside deployed-lot detail. None of
`/equipment-checks/*` was covered by any existing prefix, so a response was
eligible for the same 30s-fresh/90s-stale in-memory cache as any ordinary
GET.
**Where:** `frontend/src/utils/apiCache.ts` (`UNCACHEABLE_PREFIXES`).
**Failure scenario:** matches the rationale already documented for every
other entry in this list — a caller whose `equipment_check`/`inventory`
permission is revoked mid-session (a role change, an account lockout) keeps
reading a cached reporter name or restock note out of the in-memory cache
for up to 90 seconds after the revocation, rather than the request being
re-authorized against current permissions.
**Impact:** data exposure, bounded to the existing 90s stale window and to a
caller who already held a valid session — same class and severity as the
`/facilities/occupants` and `/admin-hours/` entries already in this list.
**Fix:** added `/equipment-checks` to `UNCACHEABLE_PREFIXES`. Guard test:
`apiCache.test.ts` — `'returns false for equipment-check reporter/restock
PII (EC-14)'`, asserting `isCacheable()` is `false` for the inventory,
log, deployed-lots, and expiring-items sub-paths.

## Schema & migration notes

No schema changes this iteration. No `SET NULL` nullability issues found in
either file's models.

**Unrelated CI incident, not this PR's defect:** `main` forked into two
Alembic heads mid-review (PR #1840 and PR #1841 each merged independently
from the same prior head). Fixed by merging `origin/main` and adding a no-op
merge migration (`b272a5d5535c`) resolving the two heads — see the PR
comment and `PROGRESS.md`'s log for detail; not part of this module's
findings.

## Guard tests added

- `test_equipment_check_lot_replacement.py::TestReportItemUsedIsLocked` (2
  tests) — EC-12.
- `test_equipment_check_expiration_sync.py::TestUpdateDeployedLot` (3 new
  tests) — EC-13.
- `apiCache.test.ts` (1 new test, 4 assertions) — EC-14.

## Completion gate (pass 1)

| Check                                                                                                | Result                                                          |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (changed files)                                                        | ✅ 0 violations                                                 |
| `black --check app/ tests/ alembic/` (changed files)                                                 | ✅ clean                                                        |
| `isort --check-only app/ tests/ alembic/` (changed files)                                            | ✅ clean                                                        |
| `python3 scripts/validate_migrations.py --strict`                                                    | ✅ single head                                                  |
| `pytest tests/test_equipment_check_lot_replacement.py tests/test_equipment_check_expiration_sync.py` | ✅ 121 passed                                                   |
| `pytest tests/` (full backend suite)                                                                 | ✅ 8542 passed, 22 skipped (pre-existing Docker/no-MySQL skips) |
| `tsc --noEmit`                                                                                       | ✅ clean                                                        |
| `eslint .`                                                                                           | ✅ 0 errors, 5 pre-existing warnings (unrelated)                |
| `vitest run src/utils/apiCache.test.ts`                                                              | ✅ 81 passed                                                    |

## Completion gate (pass 2)

No code changes this pass, so the full gate was still run against current
`main` to confirm nothing regressed underneath this feature since pass 1.

| Check                                                                                | Result                                                                                                      |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                        | ✅ 0 violations                                                                                             |
| `black --check app/ tests/ alembic/`                                                 | ✅ 1323 files unchanged                                                                                     |
| `isort --check-only app/ tests/ alembic/` (isort 8.0.1, CI's pin, already installed) | ✅ clean                                                                                                    |
| `python3 scripts/validate_migrations.py --strict`                                    | ✅ 389 revisions, single head `e5f6a7b8c9d0`                                                                |
| `pytest tests/ -q -k "equipment_check or shift_completion"`                          | ✅ 296 passed, 1 skipped (pre-existing, `pywebpush` not installed)                                          |
| `pytest tests/` (full backend suite)                                                 | ✅ 9179 passed, 22 skipped (pre-existing Docker/no-MySQL skips), 0 failed                                   |
| `npx tsc --noEmit`                                                                   | ✅ 0 errors                                                                                                 |
| `npx eslint .`                                                                       | ✅ 0 errors, 10 pre-existing warnings (same set as SEC-00 pass 2 / AP-13 pass 2, unrelated to this feature) |

## EC-11 built (2026-10-11)

Owner decision: an expected check is one per shift per applicable checklist —
the fleet-readiness rule — with no cadence setting and no migration.
`get_compliance_report` now fills `checks_expected` and the new
`checks_missed` per apparatus, and `overdue_count`, from
`EquipmentReadinessService.expected_checks_between`, which shares
`_expected_pairs` / `_resolve_occasions` with the fleet board and check log.
Guard tests: `tests/test_equipment_check_shift_attribution.py::TestComplianceReportCadence`
(expected/missed over shifts x checklists, agreement with the check log, and a
unit no checklist reaches expecting nothing). EC-7 re-read: the remaining bare
`get_current_user` routes are self-scoped or router-gated, as listed above.
