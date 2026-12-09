# Security Review — Feature 29: Reports & Analytics (pass 20)

**Prefix:** `RPT7` · **Iteration:** 20 · **Reviewed:** 2026-12-07 · **PR:** (this pass)

**Backend:** `reports.py` (8 routes), `analytics.py` (3), `platform_analytics.py`
(1), `dashboard.py` (14), `labels.py` (12), `crr.py` (18), `outreach_goals.py`
(4), `youth_firesetter.py` (10), `evaluations.py` (50, newly folded into this
feature's own rotation scope this pass — see below) — **120 routes total**;
`reports_service.py`, `report_export.py`, `label_service.py`,
`crr_catalogue_defaults.py`, `crr_impact_service.py`, `outreach_goal_service.py`,
`youth_firesetter_service.py`, `zip_lookup.py`, `evaluation_service.py` (3,741
L), `evaluation_data_service.py` (1,595 L), `evaluation_document_service.py`
(1,022 L), `evaluation_template_service.py` (760 L), `evaluation_notice_service.py`
(898 L), `evaluation_starters.py` (574 L), `evaluation_data_sources.py` (253 L),
`evaluation_grading.py` (211 L); `models/evaluation.py`, `schemas/evaluation.py`.
**Frontend:** `frontend/src/modules/reports/` (including every
`Evaluation*`/`evaluationsApi.ts` file), `frontend/src/pages/{Dashboard,
AnalyticsDashboardPage,PlatformAnalyticsPage}.tsx`, `frontend/src/pages/{crr,
youth-firesetter}/`, `frontend/src/components/labels/`.
**Migrations:** none this pass (no new model/column).

---

## Scope — this pass formally folds `evaluations.py` into Feature 29

Pass 17 (2026-11-25) and pass 19 flagged, in `PROGRESS.md`'s own prose above
the rotation table, that `backend/app/api/v1/endpoints/evaluations.py` had
grown from the 34 routes SEC-00 reviewed at its introduction (pass 13/14) to
49, with only 6 of the ~15 new routes given even a light check, and recorded
that the module "needs the fold-in... or its own SEC-00 pass, before it goes
another lap without a seven-dimension read." The module's entire frontend is
routed under `/reports/evaluations/*` inside
`frontend/src/modules/reports/routes.tsx:44-99` — this feature's own module —
so this pass folds it into Feature 29's declared scope rather than leaving it
for a future absorbing pass, closing the gap rather than re-deferring it again
(the `PROGRESS.md` rotation table's row 29 is updated to name it explicitly).

**Read in full this pass:** `evaluations.py` (1,421 L, all 50 handlers),
`evaluation_service.py` (3,741 L — every public method: `_evaluation`/
`detail`/`_roles` (the access-control core), `review_history`, `list_evaluations`/
`list_mine`/`list_crew`/`attention_counts`/`live_data`, `create`, `sign`,
`complete_calibration`, `assignee_candidates`/`assign_step`,
`reassignment_options`/`reassignment_plan`, `bulk_preview`/`bulk_create`,
`delete`, `amend`), `evaluation_document_service.py` (`ensure_document`,
`period_bundle` zip export, `response`, `_bundle_name`'s zip-entry
sanitization), `evaluation_template_service.py` (every public method, for its
org-scoping and `_assert_references_in_org` FK validation),
`member_supervisor_service.py`'s `is_current_supervisor`/`current_crew_ids`
(the delegated-access mechanism `detail()` and `list_crew()` both call).
Also read in full: every file this pass's own `git diff` against the pass-19
baseline touched (below).

**Sampled, not read line-by-line:** `evaluation_data_service.py` (1,595 L —
read the two entry points `coverage_for`/`compute` and the ~20 private
`_source` helpers' signatures; grepped `organization_id ==` (17 hits across
~20 helpers) rather than reading every helper's full body — each takes an
already org-validated `User` object, not a raw client id, so a missing filter
here would under-count a figure, not leak another org's data), the full body
of `evaluation_notice_service.py` past its logging call sites (read the
`logger.error`/f-string call sites for Pitfall #33, not every email-body
branch), `evaluation_starters.py` (fixed, hardcoded starter content, no
database access, confirmed by its own docstring and a grep for `self.db`/
`select(` — zero hits), `evaluation_data_sources.py` (static catalog
metadata, same confirmation).

**Not re-read this pass, cited instead:** the eight non-evaluations endpoint
files and their services — byte-identical to pass 19's baseline (`git diff
f64f1e416..HEAD` against each is empty; see "Real delta" below) — so pass 19's
own seven-dimension conclusions for them stand unchanged and are not
re-derived here.

## Route inventory

**120 routes total** (70 unchanged across the eight original files + 50 in
`evaluations.py`, up from the 70 pass 18/19 counted because `evaluations.py`
is now counted as part of this feature). Re-enumerated by a standalone
`ast.walk` script resolving every `@router.<verb>(...)`-decorated handler,
not sampled.

| Method                          | Path                                    | Auth dependency                       | Permission                                       | Org-scoped                                     | Notes                                                          |
| ------------------------------- | --------------------------------------- | ------------------------------------- | ------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------- |
| GET                             | `/available`                            | `require_permission`                  | `reports.view`                                   | yes                                            |                                                                |
| POST                            | `/generate`                             | `require_permission`                  | `reports.view`                                   | yes                                            |                                                                |
| POST                            | `/export`                               | `require_permission`                  | `reports.view`                                   | yes                                            |                                                                |
| GET                             | `/saved`                                | `require_permission`                  | `reports.view`                                   | yes                                            |                                                                |
| POST                            | `/saved`                                | `require_permission`                  | `reports.manage`                                 | yes                                            |                                                                |
| PATCH                           | `/saved/{id}`                           | `require_permission`                  | `reports.manage`                                 | yes                                            |                                                                |
| DELETE                          | `/saved/{id}`                           | `require_permission`                  | `reports.manage`                                 | yes                                            |                                                                |
| POST                            | `/saved/{id}/run`                       | `require_permission`                  | `reports.view`                                   | yes                                            |                                                                |
| POST                            | `/track`                                | `get_current_user`                    | auth only                                        | yes                                            | self-scoped analytics ping                                     |
| GET                             | `/metrics`                              | `require_permission`                  | `analytics.view`                                 | yes                                            |                                                                |
| GET                             | `/export` (analytics)                   | `require_permission`                  | `analytics.view`                                 | yes                                            |                                                                |
| GET                             | `` (platform-analytics)                 | `require_permission`                  | `settings.manage`                                | yes                                            | single-org, re-verified this pass (Pitfall #32 fix, see below) |
| GET                             | `/asset-widgets`                        | `get_current_active_user`             | auth only                                        | yes                                            |                                                                |
| GET                             | `/operations`                           | `get_current_active_user`             | auth only                                        | yes                                            |                                                                |
| GET                             | `/widgets`                              | `get_current_active_user`             | auth only                                        | yes                                            |                                                                |
| GET                             | `/pulse-layout`                         | `get_current_active_user`             | auth only                                        | self                                           | own layout                                                     |
| PUT                             | `/pulse-layout`                         | `get_current_active_user`             | auth only                                        | self                                           | own layout                                                     |
| DELETE                          | `/pulse-layout`                         | `get_current_active_user`             | auth only                                        | self                                           | own layout                                                     |
| PUT                             | `/pulse-layout/default`                 | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| DELETE                          | `/pulse-layout/default`                 | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| GET                             | `/stats`                                | `get_current_active_user`             | auth only                                        | yes                                            | **DASH-2**, unused (see below)                                 |
| GET                             | `/admin-summary`                        | `require_permission`                  | `settings.manage`                                | yes                                            |                                                                |
| GET                             | `/action-items`                         | `get_current_active_user`             | auth only                                        | self                                           |                                                                |
| GET                             | `/action-items/page`                    | `get_current_active_user`             | auth only                                        | self                                           |                                                                |
| GET                             | `/community-engagement/events`          | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| GET                             | `/community-engagement`                 | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| POST                            | `/labels/preview`                       | `get_current_user`                    | auth only                                        | yes                                            |                                                                |
| GET                             | `/label-preset/{module}`                | `get_current_user`                    | auth only                                        | self                                           | per-user preset                                                |
| PUT                             | `/label-preset/{module}`                | `get_current_user`                    | auth only                                        | self                                           | per-user preset                                                |
| POST                            | `/labels/generate`                      | `get_current_user`                    | auth only                                        | yes                                            | **LBL-29-4**, no count cap (open)                              |
| GET                             | `/label-printers`                       | `get_current_user`                    | auth only                                        | yes                                            | **LBL-29-2**, deliberate (open)                                |
| POST                            | `/label-printers`                       | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| PUT                             | `/label-printers/{id}`                  | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| DELETE                          | `/label-printers/{id}`                  | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| POST                            | `/label-printers/{id}/test`             | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| GET                             | `/label-printers/{id}/status`           | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| POST                            | `/label-printers/probe`                 | `require_permission`                  | `settings.manage`/`organization.update_settings` | yes                                            |                                                                |
| POST                            | `/labels/print`                         | `get_current_user`                    | auth only                                        | yes                                            | capped `MAX_LABELS_PER_JOB=500`                                |
| GET                             | `/catalogue` (crr)                      | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| POST                            | `/activity-types`                       | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| PATCH                           | `/activity-types/{id}`                  | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| DELETE                          | `/activity-types/{id}`                  | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| PUT                             | `/activity-types/{id}/tags`             | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| POST                            | `/activity-types/{id}/measures`         | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| PATCH                           | `/measures/{id}`                        | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| POST                            | `/tags`                                 | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| PATCH                           | `/tags/{id}`                            | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| GET                             | `/zip-lookup/{zip}`                     | `require_permission`                  | `crr.record`/`events.manage`                     | n/a                                            | static ZIP catalog                                             |
| PUT                             | `/settings` (crr)                       | `require_permission`                  | `events.manage`                                  | yes                                            |                                                                |
| GET                             | `/form-options` (crr)                   | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| GET                             | `/activities`                           | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| GET                             | `/activities/{id}`                      | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| POST                            | `/repeat-visits`                        | `require_permission`                  | `crr.view_contact`                               | yes                                            |                                                                |
| POST                            | `/activities`                           | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| PATCH                           | `/activities/{id}`                      | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| DELETE                          | `/activities/{id}`                      | `require_permission`                  | `crr.record`/`events.manage`                     | yes                                            |                                                                |
| GET/POST/PATCH/DELETE           | `/outreach-goals...`                    | `require_permission`                  | `events.manage`                                  | yes                                            | 4 routes                                                       |
| GET/POST/PATCH/DELETE/PUT (×10) | `/youth-firesetter/...`                 | `require_permission`                  | `youth_firesetter.manage`                        | yes                                            | 10 routes                                                      |
| GET                             | `/templates` (evaluations)              | `require_permission`                  | `evaluations.configure`/`.manage`                | yes                                            |                                                                |
| GET                             | `/templates/starters`                   | `require_permission`                  | `evaluations.configure`                          | n/a                                            | fixed content, no DB                                           |
| GET                             | `/templates/preview-options`            | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| POST                            | `/templates/preview`                    | `require_permission`                  | `evaluations.configure`                          | yes                                            | +`view_all` gate for real member data                          |
| POST                            | `/templates/preview-pdf`                | `require_permission`                  | `evaluations.configure`                          | yes                                            | +`view_all` gate for real member data                          |
| POST                            | `/templates`                            | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| GET                             | `/templates/{id}`                       | `require_permission`                  | `evaluations.configure`/`.manage`                | yes                                            |                                                                |
| PATCH                           | `/templates/{id}`                       | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| DELETE                          | `/templates/{id}`                       | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| PUT                             | `/templates/{id}/draft`                 | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| DELETE                          | `/templates/{id}/draft`                 | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| POST                            | `/templates/{id}/publish`               | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| POST                            | `/grades`                               | `require_permission`                  | `.conduct`/`.manage`/`.configure`                | n/a                                            | pure arithmetic, no DB                                         |
| GET                             | `/data-sources`                         | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| GET                             | `/builder-options`                      | `require_permission`                  | `evaluations.configure`                          | yes                                            |                                                                |
| GET                             | `/periods`                              | `require_permission`                  | `evaluations.manage`/`.configure`                | yes                                            |                                                                |
| POST                            | `/periods`                              | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| PATCH                           | `/periods/{id}`                         | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| DELETE                          | `/periods/{id}`                         | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| GET                             | `/periods/{id}/reassign-options`        | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| GET                             | `/periods/{id}/reassign-preview`        | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| POST                            | `/periods/{id}/reassign`                | `require_permission`+`require_stepup` | `evaluations.manage`                             | yes                                            |                                                                |
| GET                             | `` (list evaluations)                   | `require_permission`                  | `.conduct`/`.view_all`/`.manage`                 | yes                                            | excludes caller's own row                                      |
| GET                             | `/export` (evaluations)                 | `require_permission`                  | `evaluations.view_all`                           | yes                                            | `SafeCsvWriter`                                                |
| GET                             | `/grade-spread`                         | `require_permission`                  | `evaluations.view_all`                           | yes                                            |                                                                |
| GET                             | `/export-pdfs`                          | `require_permission`+`require_stepup` | `evaluations.view_all`                           | yes                                            |                                                                |
| GET                             | `/draft-options`                        | `require_permission`                  | `.conduct`/`.manage`                             | yes                                            |                                                                |
| GET                             | `/bulk-preview`                         | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| POST                            | `/bulk`                                 | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| GET                             | `/removed`                              | `require_permission`                  | `.view_all`/`.manage`/`.delete`                  | yes                                            |                                                                |
| POST                            | `` (create)                             | `require_permission`                  | `.conduct`/`.manage`                             | yes                                            | FK validation on member/evaluator/period/template              |
| GET                             | `/mine`                                 | `get_current_user`                    | auth only                                        | self                                           |                                                                |
| GET                             | `/crew`                                 | `get_current_user`                    | auth only                                        | self (delegated via `MemberSupervisorService`) |                                                                |
| GET                             | `/mine/removed`                         | `get_current_user`                    | auth only                                        | self                                           |                                                                |
| GET                             | `/attention`                            | `get_current_user`                    | auth only                                        | self                                           |                                                                |
| GET                             | `/mine/live-data`                       | `get_current_user`                    | auth only                                        | self                                           |                                                                |
| GET                             | `/{id}` (evaluation detail)             | `get_current_user`                    | object-level, via `_roles`/`detail()`            | yes                                            | 404 (not 403) when `roles.any` is false                        |
| GET                             | `/{id}/history`                         | `require_permission`                  | `evaluations.view_all`                           | yes                                            | each entry re-read through `detail()` as viewer                |
| PUT                             | `/{id}/parts/{kind}`                    | `get_current_user`                    | object-level                                     | yes                                            |                                                                |
| POST                            | `/{id}/parts/{kind}/submit`             | `get_current_user`                    | object-level                                     | yes                                            |                                                                |
| POST                            | `/{id}/refresh-data`                    | `get_current_user`                    | object-level                                     | yes                                            |                                                                |
| POST                            | `/{id}/calibration/complete`            | `get_current_user`                    | object-level, `_may_calibrate`                   | yes                                            | bars member + evaluator                                        |
| GET                             | `/{id}/steps/{key}/assignee-candidates` | `require_permission`                  | `evaluations.manage`                             | yes                                            |                                                                |
| PUT                             | `/{id}/steps/{key}/assignee`            | `require_permission`+`require_stepup` | `evaluations.manage`                             | yes                                            | bars member/evaluator/dup-approver                             |
| POST                            | `/{id}/sign`                            | `get_current_user`+`require_stepup`   | object-level, `_signable`                        | yes                                            | own-name-typed check                                           |
| GET                             | `/{id}/document`                        | `get_current_user`                    | object-level, via `detail()`                     | yes                                            | org-scoped file resolve                                        |
| POST                            | `/{id}/delete`                          | `require_permission`+`require_stepup` | `evaluations.delete`                             | yes                                            | bars self-delete                                               |
| POST                            | `/{id}/amend`                           | `require_permission`+`require_stepup` | `evaluations.manage`                             | yes                                            | step-up added this pass's delta (see below); bars self-amend   |
| PUT                             | `/{id}/response`                        | `get_current_user`                    | object-level, `_respondable`                     | yes                                            |                                                                |
| POST                            | `/{id}/response/submit`                 | `get_current_user`                    | object-level, `_respondable`                     | yes                                            |                                                                |

All 120 routes carry a recognized auth dependency; none is bare. Every
by-id/by-path route either filters `organization_id` directly or resolves
through `_evaluation()`/`_period_in_org()`/`get_template`, which do.

## Verified good ✅

- **`evaluations.py`'s 50 routes are now fully enumerated and traced** (up
  from 6 of ~15 new routes lightly checked at the 49-route mark, per
  `PROGRESS.md`'s own gap note). Every object-level route (`/{id}` and its
  actions, `/mine*`, `/crew`, `/attention`) delegates to `EvaluationService`
  methods that re-derive the caller's `Roles` from the evaluation's own rows
  on every call — `detail()`/`_roles()` (`evaluation_service.py:631-768`) is
  the one access-control core every read and write path shares, confirmed by
  reading each of the 24 `get_current_user`-only handlers' backing service
  method and finding each one either calls `_evaluation()`/`detail()`
  (object-level 404-on-deny) or filters `Evaluation.member_id ==
viewer.id`/the supervisor-delegated `current_crew_ids()` (self-scoped).
- **Separation of duties is enforced in code, not just by convention**:
  `_acts_on`/`_approved_another`/`_may_calibrate`/`_signable`
  (`evaluation_service.py:919-1027`) and `_excluded_from`/`_reassignment_problem`
  (`:2775-2964`) all independently bar the evaluation's own member and
  evaluator from approving or calibrating it, and bar one person from signing
  two approvals on the same revision (owner decision 2026-11-16, ADV2-4) —
  checked by reading every caller of each helper, not merely their existence.
- **Every client-supplied FK on `create()` is validated in-org before being
  stored** (XC-1): `member_id`, `evaluator_id`, `period_id` and `template_id`
  are each re-selected with `organization_id == organization_id` and checked
  for active status / `is_active` / closure before the `Evaluation` row is
  built (`evaluation_service.py:2142-2292`). The same pattern repeats in
  `assign_step` (assignee), `_reassignment_inputs` (to_user), and
  `evaluation_template_service.py`'s `_assert_references_in_org` (position/
  rank ids on a template).
- **The zip export (`/export-pdfs`) cannot leak another organization's PDF
  or write a path-traversing zip entry**: `period_bundle()`
  (`evaluation_document_service.py:468-532`) resolves every row through
  `list_evaluations()` (org-scoped) and every file path through
  `file_storage.resolve(..., organization_id, StorageArea.EVALUATIONS)`;
  `_bundle_name()` (`:957-969`) strips every character but letters, digits,
  spaces and `.()-_` from the member/template-derived zip entry name,
  preventing a crafted full name from writing outside the zip's own folder on
  extraction.
- **`amend_evaluation` now requires `require_stepup`** (landed in this pass's
  own real delta, below) — matching `/delete`'s and `/sign`'s re-verification
  requirement, since amending discards the signed PDF and every earlier part
  (owner decision 2026-12-05).
- **No bare `csv.writer`** anywhere in this feature's scope, evaluations
  included: `period_results_csv` uses `SafeCsvWriter`
  (`evaluation_service.py:1378`, confirmed by reading the import and the one
  call site) alongside the already-verified `report_export.py`/`labels.py`
  usage.
- **Logging in `evaluation_notice_service.py` is argument-passed, never
  f-string-combined with a logger call** (Pitfall #33) — every `logger.error`
  site reviewed passes `evaluation.id`/`evaluation_id`/`user.id` as positional
  arguments, never free text.
- **`ACTIVE_ACCOUNT_STATUSES`, not a literal `== ACTIVE`, gates every
  "current member" check this pass read** (Pitfall #32):
  `member_supervisor_service.py`'s `_is_current_member`/`current_crew`,
  `evaluation_service.py`'s `assignee_candidates`/`assign_step`/
  `_reassignment_inputs`/`bulk_preview`/`create`.
- **`platform_analytics.py` re-confirmed single-organization, gated
  `settings.manage`, with no superadmin cross-tenant view** — this pass's own
  real delta (below) added an `ACTIVE_ACCOUNT_STATUSES` filter to its
  adoption counts; the gate and `org_id` sourcing are unchanged and were
  re-read directly, not assumed from pass 17-19's prior conclusion.
- **`check_route_permissions.py --strict`**: 351 routes (up from 348 at pass
  19 — the three evaluations routes landed as part of this pass's own real
  delta did not change route count; the +3 is independently accounted for by
  Feature 28's own pass-18 PR, confirmed unrelated to this feature by its own
  write-up), 0 errors, 0 warnings.

## Findings

No new findings this pass. `evaluations.py`'s full enumeration (above) closes
the gap `PROGRESS.md` had carried open since pass 17 without surfacing a new
defect — the module's access-control core (`_roles`/`detail`) and its
FK-validation/separation-of-duties helpers are consistently applied across
every one of its 50 handlers.

### Real delta since pass 19's baseline (`f64f1e416`), all independently-landed, reviewed in full

- **`evaluations.py`/`evaluation_service.py`/`evaluation_document_service.py`/
  `schemas/evaluation.py` (+16/+107/+31/+20 lines) — two features**: (1) a
  goal-review item in the template builder's preview/preview-PDF now shows
  the real member's goals from their last review on the same `template_id`
  (`_goals_set_before`, shared by `preview_template` and the drafted
  evaluation's own `_goals_to_review`, per the module's own Pitfall #29
  discipline — one definition, not two); still gated behind
  `evaluations.view_all` for a real member, unchanged. (2) reassigning a
  hard-deleted evaluator's orphaned work (`NO_EVALUATOR_HOLDER`
  sentinel, never a real UUID, so it can never collide with a user id) and
  **`amend_evaluation` now requires `require_stepup`**, closing the one gap
  between it and its sibling `/delete`/`/sign` (both already step-up gated).
  Both are correctness/hardening fixes, not new exposure. No finding.
- **`evaluation_grading.py` (+4 lines, comment only)** — documents existing
  behavior; no code change. No finding.
- **`reports_service.py` (+6/-4 lines)** — `_generate_training_summary`'s
  course-level `total_hours` now accumulates only for `COMPLETED` records,
  matching the member-level table on the same report (a correctness fix, not
  a security one; `RPT-5c`'s `float()`-on-Decimal pattern is unchanged at
  this same site). No finding.
- **`frontend/src/pages/Dashboard.tsx` (+56/-30 lines)** — gates several
  dashboard tiles (training quick-action, "All Shifts", standby-hours tile,
  training-progress section, older-notifications link) behind
  `isModuleOn('training'|'scheduling'|'notifications')`, matching the owner's
  per-organization module-enablement model; no new backend call, no gating
  change on any existing one. No finding.
- **Evaluations frontend (`EvaluationForm.tsx`/`GradePanel.tsx`/
  `TemplatePreviewPanel.tsx`/`evaluationsApi.ts`/`types/evaluations.ts`)** —
  thread the new `template_id`/`goals_under_review` fields through; the
  optional field is typed `GoalsUnderReview | null | undefined` (Pitfall #1's
  `exactOptionalPropertyTypes` gotcha, satisfied) and `evaluationsApi.ts`'s
  new params use `|| undefined`, not `??`, for the create payload. No
  finding.

### Still flagged, re-confirmed unchanged (no new information)

The same four items pass 19 confirmed open, re-checked directly against
current source (byte-identical to pass 19 for all four files):

- **LBL-29-2 (LOW/policy)** — `GET /label-printers` (`labels.py:316-330`)
  still carries only `get_current_user`; deliberate, documented (LAN host/
  port/location only, no credentials), still org-scoped.
- **LBL-29-4 (Informational)** — `LabelService.generate()`'s PDF path still
  has no per-request count cap analogous to `print_labels`'s
  `MAX_LABELS_PER_JOB = 500`.
- **RPT-5c / RPT-6 / RPT-7** — `_generate_inventory_status`'s
  `float(item.current_value)`, `apparatus_status.last_inspection_date`
  hardcoded `None`, and `training_summary.requirement_breakdown`'s
  completion percentage able to exceed 100% in the shared-requirement
  double-enrollment case. None of this pass's own diff touches any of the
  three call sites.
- **DASH-2 (LOW)** — `GET /dashboard/stats` / `dashboardService.getStats()`
  still has zero frontend callers (re-checked, zero hits). Delete-or-
  implement, unchanged since 2026-08-08.

## Schema & migration notes

No new model, column or migration this pass. `models/evaluation.py` re-read
in full for Pitfall #2: every `ondelete="SET NULL"` column (`evaluator_id`,
`created_by`, `completed_by`, `author_id`, `assignee_id`, `signer_id`,
`amended_by`, `deleted_by`) is `nullable=True`; `member_id` is `RESTRICT` +
`nullable=False` (a member's account cannot be hard-deleted while they hold
evaluations — matches the model's own docstring); `evaluator_id` is `SET
NULL` + `nullable=True` (an evaluator's departure must not block their own
account's removal — also matches the docstring, and is the mechanism behind
this pass's own `NO_EVALUATOR_HOLDER` reassignment feature).

## Guard tests added

None — no defect found to guard against. The existing
`tests/test_api_cache_pii_exclusions.py` (`/evaluations` prefix exclusion,
SEC16-2) and `tests/test_account_status_gates.py` (Pitfall #32) continue to
cover this module's standing invariants; nothing new needed one this pass.

## Completion gate

| Check                                                                                                                                                                                                                                                                                    | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                                                                                                                                                                | ✅ 0 violations                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin)                                                                                                                                                                                                                        | ✅ clean, 3754 files unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin)                                                                                                                                                                                                                     | ✅ clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                        | ✅ 870 revisions, single head `3aa46a733fcb`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                                                                    | ✅ 351 routes, 0 errors/warnings                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `python3 -m pytest tests/ -q -k "evaluation or reports or label or analytics or dashboard or crr or outreach_goal or youth_firesetter or member_supervisor"`                                                                                                                             | ✅ 2202 passed, 1 pre-existing skip (`py_vapid`) — one unrelated transient failure (`test_screening_self_service.py`, matched by `-k reports` through "...reports_the_claim") traced to this sandbox's long-lived dev database predating the just-merged `3aa46a733fcb` migration (`admin_hours_category_id` column); fixed by running `alembic upgrade head` (not a code defect, not this feature's own code — see note below), then 28/28 passed and the full scoped run above is clean |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                       | ✅ 0 errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                            | ✅ 0 errors, 5 pre-existing warnings in an unrelated file (`ShiftBoard.test.tsx`, `testing-library/no-node-access`), within the `--max-warnings 10` budget                                                                                                                                                                                                                                                                                                                                |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/{LabelPrintPage.test.tsx,barcodeGeometry.test.ts,printerDpi.test.ts} src/pages/PlatformAnalyticsPage.test.tsx src/pages/crr src/pages/youth-firesetter` | ✅ 565 passed (46 files)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Note on the one transient failure:** this sandbox's own MySQL instance
(`DB_NAME=intranet_db`, exported in the shell environment, so
`tests/conftest.py`'s `os.environ.setdefault("DB_NAME", "intranet_test")` is a
no-op and tests ran against the persistent dev database rather than a
disposable one) was last migrated before PR #5046 (Feature 28's own pass,
merged just before this pass started) landed `3aa46a733fcb`, which adds
`screening_info_pages.admin_hours_category_id`. `test_screening_self_service.py`
is Pitfall #37-worthy evidence this is environment staleness, not a code
defect: it is PR #5046's own test, already passing on `main`'s CI (that PR's
own completion gate recorded it green), unrelated to anything this pass
touched, and it went green immediately once the pending migration was
applied — no application or test code was changed to fix it.
