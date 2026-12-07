# Security Review — Feature 29: Reports & Analytics (pass 8; see later `## Pass N` sections for subsequent passes, most recently pass 18)

**Prefix:** `RPT6` · **Rotation pass:** 18 (this file also carries passes 8–17) · **Reviewed:** 2026-11-30 · **PR:** (this PR)

**Backend:** `api/v1/endpoints/reports.py` (8 routes), `analytics.py` (3),
`platform_analytics.py` (1), `dashboard.py` (14), `labels.py` (12),
`crr.py` (18), `outreach_goals.py` (4), `youth_firesetter.py` (10, new as of
pass 18) — 70 routes total; services `reports_service.py`,
`dashboard_widget_service.py`, `attendance_dashboard_service.py`,
`label_service.py`, `label_printer_service.py`,
`community_engagement_service.py`, `crr_activity_service.py`,
`crr_catalogue_service.py`, `crr_impact_service.py`,
`outreach_goal_service.py`, `youth_firesetter_service.py` (new as of pass 18);
`schemas/reports.py`, `schemas/crr.py`, `schemas/youth_firesetter.py` (new).
**Frontend:** `modules/reports` (Evaluations growth, real delta this pass),
`pages/Dashboard.tsx`, `pages/AnalyticsDashboardPage.tsx`,
`pages/PlatformAnalyticsPage.tsx`, `components/labels` (unchanged since pass
15), `pages/crr/` (repeat-visit lookup UI, real delta), `pages/events-settings`
CRR/goals sections. No frontend yet for Youth Firesetter.
**Migrations:** `20261129_1500_7e4b1c9d2a63` (youth_firesetter_cases/
_sessions, a seeded position, a seeded grant) — reviewed in full this pass.

---

## Scope and provenance

Prior coverage: module-audit iteration 16, four app-review passes (A7/B16,
plus app-review's dashboard pass 3 on 2026-10-04 — a different rotation,
noted below but not duplicated), and security-review passes 2 through 7
(`RPT2-29-reports-analytics.md`, `RPT-29-reports-analytics-pass3.md`,
`RPT4-29-reports-analytics.md`, `RPT5-29-reports-analytics.md` — which itself
contains three rounds, labelled "Pass 5", "Pass 6" and "Pass 7" inside that
one file).

**Step 0:** confirmed via `list_pull_requests` (implied by the task's own
pre-check) that no `claude/security-review-*` PR was open before starting;
row 28 (Security, audit & IP) was already ✅ from PR #2990's merge
(`724791a1`), and row 29 was the first `⬜`.

**Real delta since the last pass is zero.** `git log --oneline -- <all ten
files>` since `RPT5-29-reports-analytics.md`'s "Pass 7" (merged as PR #2897,
`6c422896`, 2026-10-04) shows exactly one commit touching any of the ten
files, `c9dceac5` ("feat(members): hide archived members..."). Read directly:
it has **no recorded parent** (`git log --format="%H %P" -1 c9dceac5` prints
no parent hash) and its diff is a full-tree "every file added" diff — the
same shallow-clone squash/rebase history-boundary artifact prior passes
already documented (`f8fdd1a`, `0430faa0`, `bad9fff0`, `703c5123`), not a
real code change. So this pass's code is byte-identical to what pass 7
(2026-10-04) last reviewed.

Given that, this pass did a **full fresh read** of all five endpoint files
and all five services end to end (not a diff review, since there is no real
diff) against all seven checklist dimensions, re-enumerating every route from
source rather than trusting the prior table, specifically to catch anything
a diff-only pass would miss. It also cross-checked the **separate**
app-review rotation's dashboard pass 3 (`docs/app-review/dashboard.md`,
2026-10-04, DASH-30 through DASH-40, 7 fixes/4 flagged) and module-audit's
`reports-analytics.md`, since both share this feature's files — those are a
different rotation's findings and are not re-litigated here, but were read to
confirm none of them left a security-relevant regression (all were frontend
routing/UX/contrast fixes or flagged UX gaps; none touches auth, org-scoping,
or data exposure).

## Route inventory

All 30 routes re-enumerated from source this pass. Unchanged in count and
gate from pass 4 onward.

| File                    | Route                             | Gate                                                                     |
| ----------------------- | --------------------------------- | ------------------------------------------------------------------------ |
| `reports.py`            | `GET /available`                  | `reports.view`                                                           |
| `reports.py`            | `POST /generate`                  | `reports.view` + `_enforce_report_pii_permission`                        |
| `reports.py`            | `GET /saved`                      | `reports.view`                                                           |
| `reports.py`            | `POST /saved`                     | `reports.manage`                                                         |
| `reports.py`            | `PATCH /saved/{id}`               | `reports.manage`                                                         |
| `reports.py`            | `DELETE /saved/{id}`              | `reports.manage`                                                         |
| `reports.py`            | `POST /saved/{id}/run`            | `reports.view` + `_enforce_report_pii_permission`                        |
| `analytics.py`          | `POST /track`                     | `get_current_user`                                                       |
| `analytics.py`          | `GET /metrics`                    | `analytics.view`                                                         |
| `analytics.py`          | `GET /export`                     | `analytics.view`                                                         |
| `platform_analytics.py` | `GET /`                           | `settings.manage`                                                        |
| `dashboard.py`          | `GET /asset-widgets`              | `get_current_active_user` + per-block permission + module checks         |
| `dashboard.py`          | `GET /operations`                 | `get_current_active_user` + `OPERATIONS_SECTION_PERMISSIONS` per section |
| `dashboard.py`          | `GET /widgets`                    | `get_current_active_user` + per-card permission + module checks          |
| `dashboard.py`          | `GET /stats`                      | `get_current_active_user`                                                |
| `dashboard.py`          | `GET /admin-summary`              | `settings.manage`                                                        |
| `dashboard.py`          | `GET /action-items`               | `get_current_active_user` + `meetings.view`/`minutes.view` per half      |
| `dashboard.py`          | `GET /community-engagement`       | `events.manage`                                                          |
| `labels.py`             | `POST /labels/preview`            | `get_current_user` + `_authorize_module` + `get_hidden_prospect_ids`     |
| `labels.py`             | `GET /label-preset/{module}`      | `get_current_user` + `_authorize_module`                                 |
| `labels.py`             | `PUT /label-preset/{module}`      | `get_current_user` + `_authorize_module`                                 |
| `labels.py`             | `POST /labels/generate`           | `get_current_user` + `_authorize_module` + `get_hidden_prospect_ids`     |
| `labels.py`             | `GET /label-printers`             | `get_current_user` only — LBL-29-2, deliberate, still org-scoped         |
| `labels.py`             | `POST /label-printers`            | `settings.manage` OR `organization.update_settings`                      |
| `labels.py`             | `PUT /label-printers/{id}`        | same                                                                     |
| `labels.py`             | `DELETE /label-printers/{id}`     | same                                                                     |
| `labels.py`             | `POST /label-printers/{id}/test`  | same                                                                     |
| `labels.py`             | `GET /label-printers/{id}/status` | same                                                                     |
| `labels.py`             | `POST /label-printers/probe`      | same                                                                     |
| `labels.py`             | `POST /labels/print`              | `get_current_user` + `_authorize_module` + `get_hidden_prospect_ids`     |

Every route carries a recognized auth dependency. No ungated route. Matches
the SEC-00 baseline's route-auth sweep (this feature is not among the ones
with intentionally-public routes).

Not in `labels.py` itself, but reached through its service from
`inventory.py`: `GET/POST /inventory/label-setups`, `DELETE
/inventory/label-setups/{id}` — all gated `inventory.manage`, re-verified
unchanged (see "Verified good" below).

## Verified good ✅

1. **Org-scoping holds across all 13 report generators**, re-checked by
   bounding each `_generate_*` function to its next `def` and confirming
   every query either filters `organization_id` directly or resolves through
   an already-org-scoped parent id list. No regression since pass 6's
   line-by-line sweep.
2. **`platform_analytics.py`'s all 16 aggregate queries** still filter
   `<model>.organization_id == current_user.organization_id`; the endpoint's
   "platform" naming remains per-org, not a cross-tenant superadmin surface.
3. **Zero injection surface, re-confirmed by grep.** No `.like()`/`.ilike()`,
   no `csv.writer`/`csv.DictWriter`, no raw SQL interpolation across any of
   the ten files. The one `sa.text("SECOND")` in `analytics.py` is a
   hardcoded `TIMESTAMPDIFF` unit, not interpolated input.
4. **Label-printer transport SSRF hardening unchanged**: port allowlist
   (9100–9109, 6101), blocked address classes (loopback/link-local/
   multicast/reserved), operator-network allowlist (fails closed on an
   invalid entry), and resolve-once-connect-to-IP-literal to close the
   DNS-rebinding TOCTOU — all re-read in `printer_transport.py` this pass.
5. **`storage_areas` module and the inventory label-setups endpoints**
   (added since pass 6, reviewed in pass 7) still org-scope their queries and
   validate the client-supplied `printer_id` FK in-org
   (`LabelPrinterService.get_printer`) before storing it in the
   organization's JSON settings — re-confirmed at
   `inventory.py:7219-7224`.
6. **`SavedReport` update path's `apply_updates` fix (RPT5-29-2) holds** —
   an explicit `null` on `name` (NOT NULL) still raises 400, not a 500.
7. **`MAX_LABELS_PER_JOB = 500`, `MAX_ACTIVE_SAVED_REPORTS_PER_ORG = 200`,
   `ExtraLine`'s `max_length=100`, `/analytics/export`'s `.limit(1000)`** are
   all still present and enforced.
8. **`PII_REPORT_PERMISSIONS` still covers exactly the 8 PII-bearing report
   types** (`member_roster`, `pipeline_overview`, `training_summary`,
   `training_progress`, `annual_training`, `certification_expiration`,
   `compliance_status`, `admin_hours`); the 5 ungated generators
   (`event_attendance`, `department_overview`, `call_volume`,
   `apparatus_status`, `inventory_status`) were re-read end to end this pass
   and confirmed to carry no member-identifying field beyond asset/unit
   names, matching pass 4's original enumeration.
9. **`SavedReport.created_by` and `LabelPrinter.created_by_id`**
   (`ondelete="SET NULL"`) are both `nullable=True`. Migration chain: 543
   revisions, single head `7db20aa49329`, `validate_migrations.py --strict`
   passes.

## Findings

### RPT6-29-1 — MEDIUM — `pipeline_overview` report did not hide the caller's own prospective-membership record — ✅ FIXED

**What:** every list/aggregate route under `membership_pipeline.py`
(`/widget-summary`, the kanban board, `/stats`, `/source-events`,
`/prospects`, both bulk routes, `/election-packages`, `/my-sign-offs` —
8+ routes) excludes the caller's own prospective-membership record via
`get_hidden_prospect_ids` (`app/api/prospect_privacy.py`), and
`labels.py`'s three label routes (`preview`/`generate`/`print`) do the same
for the `prospective_members` module. `app/api/prospect_privacy.py`'s own
module docstring states the invariant in absolute terms: "A member must
never be able to read ... the prospective-membership record that describes
_them_", specifically because it stays sensitive "after they are elected and
hold `prospective_members.view` in their own right" — interview notes,
reference checks and membership-vote commentary are confidential even from
the person it concerns.

`reports_service._generate_pipeline_overview` — the "Pipeline Overview"
report, gated behind `reports.view` + `prospective_members.view` via
`PII_REPORT_PERMISSIONS` — builds `prospects_query` from
`ProspectiveMember.organization_id`/`pipeline_id`/date filters only. It never
applied the exclusion every sibling lister in this same org carries, and it
is exactly the shape the privacy guard exists for: it returns each
prospect's name, email, current pipeline stage, days in pipeline and applied
date in `prospects`, and feeds the viewer's own record into every aggregate
(`total_applicants`, `active_applicants`, `yearly_trends`, stage/group
counts) the report computes.

This is not a new defect — the gap is as old as `pipeline_overview` itself —
but it was never caught by a prior pass of any of the three review layers
(module-audit, app-review, or security-review passes 2–7), none of which
cross-referenced this report against `prospect_privacy.py`'s router-wide
guarantee. The closest precedent, `MP-32` (`docs/security-review/
MP-08-membership-pipeline.md`), found and fixed the identical shape on
`GET /my-sign-offs` for the same reason (no `{prospect_id}` path parameter
means the router-level `block_self_prospect_access` dependency never fires,
so a list/aggregate route must apply `get_hidden_prospect_ids` itself) —
`pipeline_overview` is reached through `reports.py`, a different router with
no such dependency at all, so it was never in that fix's blast radius either.

**Where:** `app/services/reports_service.py`, `_generate_pipeline_overview`
(the `prospects_query` construction, pre-fix at roughly line 2080); dispatched
from `app/api/v1/endpoints/reports.py`'s `generate_report` and
`run_saved_report`.

**Failure scenario:** a department elects a former applicant into a role
holding `prospective_members.view` or `.manage` (a coordinator, a
membership-committee officer) — not unusual once years pass and the pipeline
keeps every historical application. That officer (or anyone who runs this
report and was once in this same org's pipeline — including someone whose
application was withdrawn or rejected before eventually being re-admitted by
a different path) opens Reports → Pipeline Overview, or any saved report of
this type, and sees their own name, email, current/historical pipeline
stage, days-in-pipeline and applied date listed among the prospect rows —
exactly the fact `prospect_privacy.py` says a member must never read about
themselves through any surface. The per-row fields here (name/email/stage)
are less sensitive than the interview notes `ProspectInterview` guards, but
the design intent is unconditional ("never"), and the established remedy
(exclude from the query entirely, which also removes the self-record from
every derived count) is cheap and exactly matches the pattern already proven
safe at 9+ other call sites in this codebase.

**Impact:** self-privacy bypass (own-record exposure through an aggregate
report rather than a by-id leak), not a cross-tenant or cross-member leak —
every other prospect's data stays correctly org-scoped and permission-gated
as before. Severity MEDIUM, matching `MP-32`'s LOW/MEDIUM precedent for the
identical shape, raised slightly here because the leaked fields (stage,
applied date) are visible alongside the viewer's own identity in a report a
chief may distribute or export, where the sign-offs list `MP-32` fixed was a
narrower, session-only view.

**Fix:** `ReportsService.generate_report` gained an optional
`hidden_prospect_ids: Optional[Set[str]] = None` parameter, forwarded only to
`_generate_pipeline_overview` (the one report type that needs it — every
other of the 13 generators keeps its unchanged 4-argument signature, so this
asymmetry lives in one place, the dispatcher, rather than being threaded
through all of them). `_generate_pipeline_overview` adds
`ProspectiveMember.id.notin_(hidden_prospect_ids)` to `prospect_conditions`
when supplied — the same query-level exclusion `pipeline_widget_summary` and
every other sibling lister already use, so the self-record is removed from
the list **and** from every count/percentage/trend derived from `prospects`,
not merely hidden from the rendered rows. `reports.py`'s `generate_report`
and `run_saved_report` endpoints both now declare
`hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids)` (the same
dependency `labels.py` already uses for its three prospect-label routes) and
pass it through unconditionally; every report type other than
`pipeline_overview` silently ignores the extra kwarg via the dispatcher's own
conditional, so there is no behavior change for the other 12 report types
and no extra query cost for them beyond the one `get_hidden_prospect_ids`
lookup FastAPI now runs per `/generate` or `/saved/{id}/run` call (cheap:
it is already paid on every one of `labels.py`'s three routes today).

## Still flagged, re-confirmed unchanged (no new information, not re-applied)

- **RPT2-29-2 (MEDIUM/policy)** — `SavedReport` scheduling
  (`is_scheduled`, `schedule_frequency`, `email_recipients`) remains stored
  and API-writable with no reader: re-grepped `scheduled_tasks.py`'s
  `TASK_RUNNERS` (line 6741) — still no entry for saved/scheduled reports.
  `SavedReportResponse.enforced` still hardcodes `False`
  (`schemas/reports.py:100`). Mirrored in `docs/KNOWN_LIMITATIONS.md`.
- **LBL-29-2 (LOW/policy)** — `GET /label-printers` still gated on
  authentication only (`labels.py:316-331`), a deliberate documented design
  choice, still org-scoped. Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()` (the PDF path)
  still has no per-request count cap analogous to `print_labels`'s
  `MAX_LABELS_PER_JOB = 500`. Unchanged, flagged asymmetry.
- **RPT-5c / RPT-6 / RPT-7** — `_generate_inventory_status`'s
  `float(item.current_value)` (belongs with the codebase-wide FIN-7 Decimal
  refactor), `apparatus_status.last_inspection_date` hardcoded `None`
  (incomplete feature), `training_summary.requirement_breakdown`'s
  completion % able to exceed 100% in the shared-requirement
  double-enrollment case, and no generator raises `ValueError` (so the
  `/generate`/`/run` `ValueError→400` shape some sibling endpoints use is
  unreachable dead code here) — all re-confirmed unchanged by direct read
  this pass, same reasoning as every prior pass.
- **DASH-2 (LOW)** — `GET /dashboard/stats` / `dashboardService.getStats()`
  still has zero frontend callers (`grep -rn "dashboardService.getStats"
frontend/src/` — zero hits; re-checked this pass). Delete-or-implement,
  unchanged since 2026-08-08. (App-review's own dashboard pass 3 on
  2026-10-04 re-confirmed the same thing independently, as `DASH-2` in
  `docs/app-review/dashboard.md`; not duplicated as a separate finding here.)
- **RPT5-29-1 (MEDIUM, Pitfall #29 shape) / RPT5-29-5** —
  `compliance_status`/`training_summary.requirement_breakdown` still
  re-derive training compliance by two different rules rather than
  consuming `training_compliance.py`'s shared evaluator; re-read both
  generators in full this pass (`reports_service.py:1151-1310` for
  `compliance_status`, now calling `requirement_applies_to_user`/
  `catch_up_deadline`/`member_join_date` correctly; `:258-457` for
  `training_summary`, whose `requirement_breakdown` section still calls
  none of those three helpers and still grades a grandfathered-exempt
  member as unmet). No new evidence beyond pass 7's; disposition unchanged
  — a product/architecture decision between rewriting
  `requirement_breakdown` as a per-member loop or re-scoping what it claims
  to measure, not a security-review drive-by. Mirrored in
  `docs/KNOWN_LIMITATIONS.md`.

## Additional checks this pass

- **Dashboard app-review pass 3 cross-check (different rotation, same
  files):** read `docs/app-review/dashboard.md`'s pass 3 (DASH-30 through
  DASH-40, 2026-10-04) end to end to confirm none of its 7 fixes or 4 flagged
  items touches auth, permission gating, org-scoping or data exposure — they
  are dead/broken navigation links (`href` targets with no matching route),
  a duplicate facility-maintenance tile, two destination-reachability
  tightenings (`inventory`/`facilities` asset-widget blocks now also require
  the destination route's own permission, narrowing access, never widening
  it), a stale wiki permission name, and a DST-boundary date-window bug.
  Confirmed by reading the current `dashboard.py` (above) that the two
  permission-tightening fixes (DASH-32) are present and correct: the
  `inventory`/`facilities` asset-widget blocks require both the aggregate
  permission and the destination route's own gate, matching the `apparatus`
  block's pre-existing pattern. No security finding of this pass's own
  arises from that file; not duplicated here.
- **`storage_areas` label module (added pass 7) re-verified**: barcode
  assignment (`_build_storage_area_specs`) commits only within the same
  request that reads it, is org-scoped (`StorageArea.organization_id ==
org_id`), and the parent-trail walk bounds a cycle with a `seen` set so a
  corrupted `parent_id` chain cannot hang the request.
- **Label setups (`list_setups`/`save_setup`/`delete_setup`)**: `save_setup`/
  `delete_setup` both lock the organization row (`.with_for_update()`) before
  the read-modify-write and `copy.deepcopy()` the JSON before mutating
  (Pitfall #12 satisfied), capped at `MAX_LABEL_SETUPS = 20`.

## Schema & migration notes

No model or migration change this pass (the fix is pure query logic, no new
column). Alembic chain: 543 revisions, single head `7db20aa49329`,
`validate_migrations.py --strict` passes. The one `ondelete="SET NULL"` FK
each on `SavedReport` (`created_by`) and `LabelPrinter` (`created_by_id`)
remain `nullable=True`.

## Guard tests added

`tests/test_pipeline_overview_report_privacy.py` (4 tests, `integration`
marked — uses `db_session`):

- `test_without_hidden_ids_both_applicants_are_listed` — baseline: without
  the new parameter, both applicants (including the "self" one) are listed,
  for contrast with the fix.
- `test_hidden_prospect_id_is_excluded_from_the_list_and_totals` — with
  `hidden_prospect_ids={self_prospect.id}`, the self-record is absent from
  `prospects` **and** `total_applicants` drops accordingly (proving the
  exclusion is query-level, not a post-hoc filter on the rendered rows).
- `test_generate_report_dispatch_threads_hidden_ids_through` — asserts the
  public `generate_report()` dispatcher (what the endpoints actually call),
  not just the private generator, carries the exclusion through.
- `test_other_report_types_ignore_hidden_ids_without_error` — asserts a
  non-`pipeline_overview` report type does not raise when
  `hidden_prospect_ids` is passed, protecting the dispatcher's
  conditional-forwarding shape against a future refactor that tries to
  thread the parameter into every generator uniformly and breaks the other
  12's signatures.

## Completion gate

| Check                                                                                                                                             | Result                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.3.0`, pinned)                                                                                           | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (`black==26.5.1`, pinned)                                                                                    | ✅ 2042 files unchanged (after formatting the 2 touched files) |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.1`, pinned, matches CI)                                                                    | ✅ clean                                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                 | ✅ 543 revisions, single head                                  |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline"` | ✅ **1141 passed**, 1 skipped (pywebpush, env-only)            |
| `pytest tests/test_pipeline_overview_report_privacy.py` (new file)                                                                                | ✅ **4 passed**                                                |
| `pytest tests/` (full unit suite, `-m "not integration and not slow and not docker"`)                                                             | ✅ **13446 passed, 1 skipped**, 3955 deselected                |
| `cd frontend && npm run typecheck`                                                                                                                | ✅ 0 errors (aliased 7.0.2 compiler)                           |
| `cd frontend && npm run lint`                                                                                                                     | ✅ 0 errors, 0 warnings                                        |
| `cd frontend && npx vitest run src/modules/reports`                                                                                               | ✅ **51 passed** (5 files)                                     |

**One pre-existing, out-of-scope environment issue found and corrected
(not a code defect):** the sandbox database had been brought to the Alembic
head via `alembic upgrade head` alone, without the app's own startup-time
`_add_missing_model_columns` repair step (`main.py`) ever running once. Six
unrelated tables (`events`, `event_rsvps`, `shift_completion_reports`,
`training_module_configs`) were missing 12 columns their models declare —
this is normal for a model updated after the table's initial `create_all`,
and is exactly the gap `_add_missing_model_columns` exists to close on every
real boot. It produced 25 failures in `test_shift_completion.py`,
`test_call_tracking.py` and three other files — none in this feature's own
files, and confirmed pre-existing by reproducing one failure on an
unmodified `git stash` of this branch before touching anything. Invoked
`_add_missing_model_columns(engine)` directly (the same function `main.py`
calls on a normal boot when already at head) against the sandbox's sync
engine, which added the 12 missing columns; all 25 then passed. This is an
environment-setup action, not an application or migration fix, and is not
part of this PR's diff — recorded here per CLAUDE.md's "no silent pass-over"
rule rather than quietly working around it.

---

## Pass 9 (2026-10-17)

**Prefix:** `RPT6` (unchanged) · **Rotation pass:** 9 · **Reviewed:** 2026-10-17 · **PR:** (this PR)

PR #2994 (pass 8, `b40475bd`) merged with nothing started for the next
feature since; this pass picked up Feature 29. Real delta since pass 8
diffed directly against `b40475bd` across all ten scope files plus
`frontend/src/modules/reports`:

- **`feat(reports): send scheduled saved reports and add the saved-reports
screen` (RPT2-29-2, resolved).** `RPT2-29-2` — `SavedReport` scheduling
  fields stored and API-writable with no reader — is now fixed: a new daily
  task `saved_report_delivery` (`app/services/saved_report_schedule.py`,
  registered in `SCHEDULE`/`TASK_RUNNERS`/`TASK_INTERVALS_SECONDS`) sends
  each organization's due reports via the existing `_for_each_org` helper.
  Read the new module in full: the PII gate
  (`PII_REPORT_PERMISSIONS`) is enforced at both save time
  (`_settle_schedule` in `reports.py`, calling `disallowed_pii_recipients`)
  and send time (`_owner_may_run` re-checks the schedule's owner still holds
  the report type's permission; `disallowed_pii_recipients` re-checks every
  recipient is an active, non-deleted member of the _same organization_
  holding that permission — both queries filter `organization_id`). Only a
  numeric top-level summary (`_numeric_summary`) and a link ever reach the
  email body; every interpolated value is `html.escape`d; no per-member row
  is emailed. `email_recipients` is now `List[EmailStr]` on both
  create/update schemas. `POST/PATCH /saved/{id}` and `DELETE /saved/{id}`
  remain org-scoped by-id (checklist 14a, re-verified at
  `reports.py:282-325`). External recipients are run through the existing
  `audit_external_recipients` helper before sending. No new finding — this
  closes RPT2-29-2 rather than opening anything.
- **`Let members and departments customize the Department pulse cards`
  (new surface, reviewed clean).** New `GET/PUT/DELETE
/dashboard/pulse-layout` (self-scoped: no id in the path, reads/writes
  only `current_user`'s own row) and `PUT/DELETE
/dashboard/pulse-layout/default` (`settings.manage` OR
  `organization.update_settings`, writing
  `Organization.settings["dashboard_pulse"]` through the existing
  `OrganizationService.update_organization_settings`, which already
  `copy.deepcopy()`s before mutating — pitfall #12 satisfied). Verified the
  commit message's central claim by reading `get_main_dashboard_widgets`
  (unchanged by this commit): the pulse layout is read-order preference
  only, and `GET /dashboard/widgets` is the sole gate on which cards a
  caller's data can populate — a layout cannot make a card appear whose
  block that endpoint did not return. `schemas/dashboard_pulse.py`'s
  `PulseCardPreference`/`DashboardPulseLayout` use `extra="forbid"`, a
  `Literal` allowlist of 8 card ids (unknown ids are dropped, not stored),
  a 40-character title cap with a control-character rejection, and a
  duplicate-card-id rejection; `normalize_pulse_layout` degrades any
  malformed stored value to "not set" rather than raising (read on every
  dashboard load). New `users.dashboard_pulse` column
  (`a51a4e1d2443_add_user_dashboard_pulse.py`): nullable JSON, no FK
  (pitfall #2 n/a), guards `_has_table`/`_has_column` (pitfall #26). Both
  write handlers assign a fresh dict from `stored_layout()` rather than
  mutating an existing one in place, so the plain JSON column change is
  seen by SQLAlchemy without needing `flag_modified`. Department-level
  writes are audit-logged (`log_audit_event`,
  `organization_settings_updated`). No finding.
- **Four smaller real changes, each reviewed and clean:** `fix(reports):
read report date ranges on the department's calendar` (GF-24a) —
  timezone-correctness only, org id already resolved by the caller before
  reaching the changed date-math helpers, no query org-filter touched;
  `feat(reports): warn on a range predating the tracking mode` (SCHED-14,
  SCHED-15) — two additive, non-sensitive keys on the call-volume report
  payload and a JSON-setting timestamp stamped from the existing
  `update_scheduling_settings` write path, already org-scoped; `fix(inventory):
low stock sums lots...` (W47-6) — the dashboard's low-stock widget gained
  one additive `exclude_item_types` keyword on an already org-scoped call,
  no new query; `fix(reports): keep the available-reports list an array on
a malformed response` (RPT2-29-2, frontend) — a defensive `asArray()` on
  the store, no backend change.
- **mypy-cleanup commits** (`51c77a9c`, `c926b687`, `0d4d7c5a`, `0dfcd516`,
  `f5ad6018`, `265a26be`) touching `dashboard.py`, `platform_analytics.py`,
  `reports_service.py`, `attendance_dashboard_service.py`,
  `dashboard_widget_service.py`: type annotations and `hasattr(...,
"value") else str(...)` → `str(getattr(..., "value", ...))` rewrites,
  each mechanically equivalent; spot-checked several for a dropped
  `organization_id` filter or changed query shape — none found.
- **Accessibility-only commits** (`fb70c06a`, `7770b180`, `b5c5f90e`,
  `e8425b6e`) touching `ReportsPage.tsx`/`SavedReportsPage.tsx`: dialog
  `aria-modal`/role/name, `aria-disabled` on busy buttons, heading levels —
  no security relevance, confirmed by reading each diff.
- **`f460cd48` (FORM-10) is the squash/rebase history-boundary artifact**
  prior passes have already documented (its diff is "every file in this
  feature added at once," 11226 insertions across 40 files, with no
  resolvable parent) — not a real touch to this feature's scope, and its
  actual subject (one-submission-per-person on forms) belongs to Feature 26
  (Forms), already reviewed there.

**Re-verification, not re-citation.** `RPT6-29-1` (pipeline_overview
self-exposure) re-confirmed fixed by direct read of
`_generate_pipeline_overview` and both `reports.py` endpoints that pass
`hidden_prospect_ids` through. `RPT2-29-2` is now RESOLVED (above), so it
moves out of "still flagged." Every other still-flagged item from pass 8
(`LBL-29-2`, `LBL-29-4`, `RPT-5c`/`RPT-6`/`RPT-7`, `DASH-2`,
`RPT5-29-1`/`RPT5-29-5`) re-confirmed unchanged by direct read — none
re-litigated here. Route surface re-enumerated: 30 → 34 (+4:
`/dashboard/pulse-layout` × 2 verbs self-scoped, `/dashboard/pulse-layout/default`
× 2 verbs `settings.manage`-OR-gated); every route carries a recognized
auth dependency.

**Also discovered and fixed (unrelated to this feature's own code, but
blocking the completion gate):** the Alembic chain had forked into two
heads — `244b0fd07205` (ballot send jobs, a different pull request) and
`d3bb8f81ed07` (directory account license flags, another). Neither
revision's branch had seen the other when it merged, which is the same
shape CLAUDE.md's migration-fork precedents describe. Resolved with a merge
revision (`fccdac60063f`, `20261017_1330_fccdac60063f_merge_heads.py`),
clean per `validate_migrations.py --strict`. The sandbox database was then
behind both branches' new columns (`ballot_send_jobs.kind`, two
`directory_account_provisions` flags); `alembic upgrade head` plus
`scripts/repair_schema.py` brought it current, after which the four tests
that had failed only on the missing `ballot_send_jobs.kind` column
(`test_ballot_send_jobs.py` ×3, `test_w50_roster_frozen_roll.py` ×1 — none
in this feature's own files) passed with no code change. This is an
environment/migration-graph fix, not part of this feature's own diff, and
is recorded per CLAUDE.md's "no silent pass-over" rule.

## Completion gate (pass 9)

| Check                                                                                                                                             | Result                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.3.0`, pinned)                                                                                           | ✅ 0 violations                                                                   |
| `black --check app/ tests/ alembic/` (`black==26.5.1`, pinned)                                                                                    | ✅ 2416 files unchanged                                                           |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.1`, pinned, matches CI)                                                                    | ✅ clean                                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                 | ✅ 616 revisions, single head `fccdac60063f` (after the merge-revision fix above) |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline"` | ✅ **1291 passed**, 1 skipped (`pywebpush`, env-only)                             |
| `pytest tests/` (full unit suite, `-m "not integration and not slow and not docker"`)                                                             | ✅ **15472 passed**, 4 skipped (env-only), 0 failed                               |
| `cd frontend && npm run typecheck`                                                                                                                | ✅ 0 errors                                                                       |
| `cd frontend && npm run lint`                                                                                                                     | ✅ 0 errors, 0 warnings                                                           |
| `cd frontend && npx vitest run src/modules/reports`                                                                                               | ✅ **73 passed** (8 files)                                                        |

Findings: 0 fixed in this feature's own code, 0 new, 1 standing finding
(RPT2-29-2) resolved by regular engineering work and verified. No
`KNOWN_LIMITATIONS.md` change needed — its RPT2-29-2 entry already carries
a "✅ Resolved 2026-10-11" note matching the fix described above, checked
against current code rather than taken on its own say-so, and needed no
correction. Rotation row 29 → ✅. Next: Feature 30 (Onboarding).

## Pass 10 (2026-10-20)

**Prefix:** `RPT6` (unchanged) · **Rotation pass:** 10 · **Reviewed:**
2026-10-20 · **PR:** (this PR)

Baseline: pass 9's merge, PR #3379 (`11807edf`). `git log 11807edf..HEAD`
restricted to this feature's backend scope files (`reports.py`,
`analytics.py`, `platform_analytics.py`, `dashboard.py`, `labels.py` and
their schemas/models, plus `reports_service.py`,
`dashboard_widget_service.py`, `attendance_dashboard_service.py`,
`label_service.py`, `label_printer_service.py`, `saved_report_schedule.py`)
and `frontend/src/modules/reports` found exactly two real (non-merge)
commits:

- **`86882208` ("Count dashboard overdue dues by the dues screen's
  rule").** `dashboard_widget_service.py`'s finance tile now counts
  `MemberDues` rows via the shared `dues_overdue_clause(now)` (the same
  predicate the Dues list, its filter and `mark_overdue_dues` already use)
  instead of a hand-rolled `status IN (...) AND due_date < ...` that
  double-counted part-paid records. Read in full: the query still filters
  `MemberDues.organization_id == organization_id`; the change is a
  predicate substitution for correctness, nothing touches scoping or
  authorization. No finding.
- **`5ef9c11e` (workflow-review W72, "reports — 3 fixed, 0 flagged").**
  Adds an `admin_hours` entry to `get_available_reports()`'s catalog
  (`reports_service.py`), fixes the Admin Hours report's per-row date to
  use the org's local day instead of UTC
  (`resolve_reporting_timezone`/`local_date`), and makes `ReportsPage.tsx`
  actually call `/reports/available` to filter its fixed card list rather
  than always offering every card. Re-verified from this feature's own
  angle, not taken on the commit message's word: `admin_hours` was already
  present in `PII_REPORT_PERMISSIONS`
  (`saved_report_schedule.py:81` → `"admin_hours": "admin_hours.manage"`)
  and `generate_report` already calls
  `_enforce_report_pii_permission(current_user, request.report_type)`
  (`reports.py:118`) before generating — so listing the catalog entry does
  not open a new report type, it only lets `/available` (which already
  filters `PII_REPORT_PERMISSIONS` entries by the caller's permission,
  `reports.py:95-109`) and the frontend correctly show/hide a report that
  was already gated server-side. The date fix and the frontend diffs
  (`ExportControls.tsx`, `AdminHoursRenderer.tsx`, `SavedReportsPage.tsx`)
  are touch-target/accessibility/label-formatting only — no
  `dangerouslySetInnerHTML`, no new API call. No finding.

**Re-verification, not re-citation.** Every standing item from pass 9
(`LBL-29-2`, `LBL-29-4`, `RPT-5c`/`RPT-6`/`RPT-7`, `DASH-2`, `RPT5-29-1`/
`RPT5-29-5`) re-confirmed unchanged by direct read this pass — none of this
pass's two commits touch the files those findings cite
(`labels.py`, `platform_analytics.py`, `dashboard.py`'s non-pulse routes,
or `reports_service.py`'s `compliance_status`/`training_summary`/
`_generate_inventory_status`/`apparatus_status` generators), so there is no
new evidence to weigh and no re-litigation below. Route surface
re-enumerated: unchanged at 7 + 3 + 1 + 12 + 12 = 35 routes across the five
endpoint files; every route carries a recognized auth dependency
(`require_permission`, `get_current_user`, or `get_current_active_user`).

## Completion gate (pass 10)

| Check                                                                                                                                                                                                                              | Result                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.3.0`, pinned)                                                                                                                                                                            | ✅ 0 violations                                      |
| `black --check app/ tests/ alembic/` (`black==26.5.1`, pinned)                                                                                                                                                                     | ✅ clean                                             |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.1`, pinned, matches CI)                                                                                                                                                     | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                  | ✅ 631 revisions, single head `ca0c2111466f`         |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report" -m "not integration and not slow and not docker"` | ✅ **898 passed**, 1 skipped (`pywebpush`, env-only) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                 | ✅ 0 errors                                          |
| `cd frontend && npm run lint`                                                                                                                                                                                                      | ✅ 0 errors, 0 warnings                              |
| `cd frontend && npx vitest run src/modules/reports`                                                                                                                                                                                | ✅ **77 passed** (9 files)                           |

Findings: 0 fixed, 0 new, 0 standing findings changed. No
`KNOWN_LIMITATIONS.md` change needed — nothing this pass found is an
owner-decision item and RPT2-29-2's existing resolved note still matches
current code. Rotation row 29 → ✅ (pending this PR's merge). Next: Feature
30 (Onboarding).

## Pass 11 (2026-10-24) — rotation lap 2; RPT5-29-1/RPT5-29-5 were already

resolved and this file's own pass 9/10 sections had missed it

**Prefix:** `RPT6` (unchanged) · **Rotation pass:** 11 · **Reviewed:**
2026-10-24 · **PR:** (this PR)

**Step 0:** `search_pull_requests` (`head:claude/security-review-`,
state=open) → 0 results immediately before starting. `PROGRESS.md`'s table
had every row ✅ as of the pass-11 watchdog note in
`SEC-00-cross-cutting-baseline.md` and was reset to ⬜ for this lap; row 29
was the first ⬜ row, confirmed by reading the table directly on a freshly
fetched, unshallowed `main` (`597ad4f5`).

**Baseline:** pass 10's merge, `886e21faf`. **Real delta since then**,
diffed directly against all ten scope files plus `frontend/src/modules/reports`
(`git log --oneline 886e21fa..HEAD -- <scope>`, excluding merge commits):

- **`5b7ee3ca1` (app-review B16, `RPT2-1`/`RPT2-2`).** `analytics.py`'s
  `/track` now bounds `metadata` to 4 KB and `/metrics`'s failure breakdown
  keys on a plain, length-capped string (`_failure_reason`) instead of
  whatever a client posted — a non-string or oversized `error_reason` could
  previously 500 every later `/metrics` call for the organization. Read in
  full: org-scoping untouched, no new query shape. Already fixed and
  covered by `tests/test_analytics_endpoints_integration.py`
  (re-run above, passing).
- **`8a57d0699` (Pitfall #32 sweep).** `dashboard.py` (3 sites),
  `attendance_dashboard_service.py` (1) and `reports_service.py` (5) moved
  `User.status == UserStatus.ACTIVE` to
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`, so a probationary member now
  counts in the dashboard's active-member tiles, the attendance roster, and
  every `ReportsService` population this file's own `active_result`
  queries build. Every changed query still filters
  `organization_id`/`org_id` on the same line — this is a predicate
  widening, not a new tenancy surface. Covered by the repo-wide
  `tests/test_account_status_gates.py` (re-run above, passing).
- **`94c8d82d7`.** `update_saved_report`/`run_saved_report` added
  `SavedReport.is_active.is_(True)` to their by-id, org-scoped lookup, so a
  soft-deleted saved report can no longer be edited or re-run by id — a real
  bug fix, still org-scoped, no new finding.
- **`746382501`.** `labels.py`'s `LabelPrinterBody.dpi` and
  `schemas/reports.py`'s `SavedReportCreate`/`Update.schedule_day` gained
  `ge=INT32_MIN, le=INT32_MAX` — mechanical, part of the repo-wide numeric-
  bounds sweep.
- **`755011342`.** One line in `ReportsPage.tsx`, a contrast-only shade
  change — no security relevance.
- Three merge commits (`659acd468`, `b29ba6ee2`, `489f3f646`) carry no
  content beyond the five commits above — confirmed by reading each one's
  diff against its first parent.

Route surface re-enumerated **by AST** this pass (not by re-reading the prior
table): a small script walked every `@router.<verb>(...)`-decorated function
across the five endpoint files and printed path, handler and every
`Depends(...)` default. **35 routes** (7 + 3 + 1 + 12 + 12), unchanged from
pass 10. Every route carries `get_db` plus one of
`get_current_user`/`get_current_active_user`/`require_permission(...)`; the
three with no permission beyond authentication
(`track_event`, `get_label_preset`/`set_label_preset`,
`list_label_printers`, `preview_labels`/`generate_labels`/`print_labels`) are
exactly the ones already named in LBL-29-2 and the `_authorize_module`
dynamic-permission design — re-confirmed by reading `_authorize_module`
(`labels.py:65-75`) and its four call sites directly, not taken from the
prior pass's table.

### RPT6-29-2 — LOW (documentation/process) — RPT5-29-1 and RPT5-29-5 were fixed on 2026-10-11 but this file's pass 9 and pass 10 sections both recorded them as "still flagged, unchanged" — ✅ CORRECTED

**What:** `28b65fb26` ("label the program-progress reports as such and grade
grandfathered members (RPT5-29-1)"), merged 2026-10-11 — six days _before_
pass 9 (2026-10-17) and _inside_ pass 9's own diffed window
(`b40475bd2..11807edf2`, pass 8's merge to pass 9's merge) — rewrote
exactly the two things RPT5-29-1/RPT5-29-5 were about:

1. **Relabeled, per RPT5-29-1's own option (2).** `compliance_status` is now
   titled "Program Requirement Progress" and `training_summary` "Training &
   Program Progress Summary" (`reports_service.py:1610,1665`; ids, routes
   and response shapes unchanged), with both descriptions and their
   renderers saying plainly they measure program-enrollment progress, not
   org-wide annual compliance.
2. **Fixed the grandfathering gap RPT5-29-5 described.**
   `_generate_training_summary`'s `requirement_breakdown` section
   (`reports_service.py:396-465` at current line numbers) now calls
   `requirement_applies_to_user`/`catch_up_deadline` per member/requirement
   — read directly this pass — exactly as `_generate_compliance_status`
   already did, so a grandfathered-exempt or still-catching-up member is no
   longer counted as unmet. `tests/test_training_summary_program_progress.py`
   (4 tests) and `frontend/.../programProgressLabels.test.tsx` (3 tests)
   both re-run this pass, passing.

`docs/KNOWN_LIMITATIONS.md`'s RPT5-29-1 entry already carries an accurate
"✅ Resolved 2026-10-11" note dated the same day as the fix — so the
_product_ record was never wrong. The miss is confined to this rotation's
own findings file: pass 9's "real delta" enumeration listed the mypy-cleanup
commits that touch nearby lines
(`0d4d7c5a0`/`0dfcd5168`/`f5ad6018a`) but never surfaced `28b65fb26` itself,
despite it being a direct, non-merge commit to `reports_service.py` inside
the exact window pass 9 diffed — and then stated "RPT5-29-1/RPT5-29-5
re-confirmed unchanged by direct read," which this pass's own re-read of the
same lines shows was not true at the time it was written. Pass 10 then
explicitly declined to re-open the question ("none of this pass's two
commits touch the files those findings cite... so there is no
re-litigation below"), carrying pass 9's miss forward unverified for a
second pass.

**Where:** `docs/security-review/RPT6-29-reports-analytics.md` — pass 9's
and pass 10's "Still flagged" sections (unchanged, left as the historical
record of what each pass believed); `backend/app/services/reports_service.py:1610,1665,396-465`
(the fix itself); `28b65fb26` (the fix commit);
`docs/KNOWN_LIMITATIONS.md`'s RPT5-29-1 entry (already correct).

**Impact:** no security exposure of any kind — this was always a
correctness/trust finding (two screens disagreeing), not a leak or an
authorization gap, and it was already fixed in the code the whole time this
rotation's own paperwork said otherwise. The impact is confined to this
rotation's bookkeeping: a reader trusting pass 9/10's "still flagged" list
over the actual source would believe an open item remained open for two
passes after it closed.

**Why re-verification (not re-citation) matters here:** this is the second
time one of this rotation's intermediate passes has carried a stale claim
forward without re-reading the cited lines (RPT6-29-1's own writeup
contrasts with every prior pass having missed that defect too) — both are
instances of the same root cause the skill's Step 3 already names ("A
repeat pass re-enumerates too... reviewing only the files the diff lists").
Pass 9's delta enumeration here was not wrong about which commits existed
in its window; it simply did not read `reports_service.py`'s two relevant
sections end to end against the _current_ text of its own open findings
before writing "re-confirmed unchanged."

**Fix:** none needed in application code. **Disposition: CORRECTED** — this
pass's own "Still flagged" list below drops RPT5-29-1/RPT5-29-5. No
`KNOWN_LIMITATIONS.md` change needed (already accurate).

## Still flagged, re-confirmed unchanged (pass 11)

Re-read directly against current source, not taken from pass 10's table:

- **RPT2-29-2 (MEDIUM/policy) — RESOLVED, not re-opened.** Already fixed by
  pass 9 (`saved_report_delivery` scheduled task); `enforced` on
  `SavedReportResponse` is now `bool(r.is_scheduled)`
  (`reports.py:156`), confirmed by direct read. Listed here only to record
  that it was checked, not because it is open.
- **LBL-29-2 (LOW/policy)** — `GET /label-printers` (`list_label_printers`)
  still carries no permission dependency beyond `get_current_user`
  (`labels.py`'s AST-enumerated dependency list this pass), a deliberate
  documented design choice (LAN host/port/location only, no credentials).
  Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()`
  (`label_service.py:562`) still has no count cap of its own, unlike
  `LabelPrinterService`'s `MAX_LABELS_PER_JOB = 500`
  (`label_printer_service.py:56,372`) on the print path; bounded only by
  `LabelGenerateBody.ids`'s `max_length=2000`. Unchanged, flagged asymmetry.
- **RPT-5c / RPT-6 / RPT-7** — `_generate_inventory_status`'s
  `float(item.current_value)` (`reports_service.py:1114`, the codebase-wide
  FIN-7 Decimal refactor), `apparatus_status.last_inspection_date`
  hardcoded `None` (`reports_service.py:1044`, incomplete feature — the
  field is populated correctly two report types over, at
  `reports_service.py:1142-1143`, confirming this one is simply not wired
  rather than broken), and the shared-requirement double-enrollment
  completion-percentage-over-100% case — all re-confirmed unchanged by
  direct read this pass.
- **DASH-2 (LOW)** — `GET /dashboard/stats` / `dashboardService.getStats()`
  still has zero frontend callers (`grep -rn "\.getStats()" frontend/src/`,
  filtered to the dashboard service's own export — zero hits, re-checked
  this pass). Delete-or-implement, unchanged since 2026-08-08.

## Addendum to pass 11 — a second, independent watchdog session raced this same pass concurrently

A second watchdog session worked this same rotation slot at the same time
(both ran Step 0's `search_pull_requests`/`list_pull_requests` check before
either had pushed, so neither saw the other's in-flight branch). Rather than
open a duplicate, competing PR, that session's one genuinely new finding is
folded into this PR as a follow-up commit, per this rotation's own
"Medical supplies pass 16" precedent for exactly this situation.

### RPT6-29-3 — LOW — Member Roster report's own Active/Inactive tally counted a probationary member as inactive — ✅ FIXED

**What:** the repo-wide probationary-account-status sweep (`8a57d069`,
CLAUDE.md Pitfall #32) moved every `User.status == UserStatus.ACTIVE`
**query filter** in this feature's files to
`User.status.in_(ACTIVE_ACCOUNT_STATUSES)`, but `_generate_member_roster`
(`reports_service.py`) has no status filter at all — it lists every member
and classifies each into the report's own `active_members`/
`inactive_members` tallies with a **local-variable** comparison,
`is_active = status_val == UserStatus.ACTIVE.value`. The sweep's own
detector (`tests/test_account_status_gates.py`'s `_LITERAL_ACTIVE` regex,
which matches `User.status`/`user.status` directly) cannot pattern-match a
local variable holding the status string, so this site was never on the
sweep's list and survived it untouched.

**Where:** `app/services/reports_service.py`, `_generate_member_roster`
(pre-fix at line 233).

**Failure scenario:** any `reports.view` holder runs the Member Roster
report. Every probationary member is listed correctly in `members[]` with
`status: "probationary"`, but the report's own "Active"/"Inactive" stat
cards (`frontend/src/modules/reports/components/renderers/
MemberRosterRenderer.tsx:44-45`) count that same member under **Inactive**
— understating current headcount on the one screen built to answer that
question. No row is hidden (unlike the query-filter shape Pitfall #32
usually describes); only the summary tally is wrong.

**Impact:** data-integrity/correctness, not an access-control bypass or a
cross-tenant leak. Severity LOW. `grep -rn "== UserStatus.ACTIVE.value"
app/` finds only this one site in the whole backend.

**Fix:** `is_active` now checks membership in `{s.value for s in
ACTIVE_ACCOUNT_STATUSES}` rather than equality with the single `ACTIVE`
value — the same rule the rest of this file already applies, extended to
the one call shape the existing sweep's regex can't see.
`test_account_status_gates.py`'s `_LITERAL_ACTIVE` regex itself is left
untouched: it is a shared, repo-wide test outside this feature's files, and
generalizing it to also catch an arbitrarily-named local variable risks
false positives across the 300+ files it already sweeps clean —
flagging the gap here rather than widening someone else's detector for a
one-site fix.

**Guard test:** `backend/tests/test_reports_service.py::
TestMemberRosterActiveTally::test_probationary_member_counts_as_active_not_inactive`
— three mock users (active, probationary, suspended); asserts
`active_members == 2`, `inactive_members == 1`, and that each member's own
`status` field is still reported verbatim (proving the fix changes only the
tally, not the per-row data). Confirmed red against the pre-fix code
(`active_members == 1`) before the fix, green after (CLAUDE.md Pitfall #37).

**Completion gate for this addendum:**

| Check                                                                                                                                                                                                                              | Result                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.3.0`, pip-installed to match CI)                                                                                                                                                         | ✅ 0 violations                              |
| `black --check app/ tests/ alembic/` (`black==26.5.1`, pip-installed to match CI)                                                                                                                                                  | ✅ 2612 files unchanged                      |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.1`, pip-installed to match CI)                                                                                                                                              | ✅ clean                                     |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                  | ✅ 650 revisions, single head `a8c3b50b6d9b` |
| `pytest tests/test_reports_service.py -k MemberRosterActiveTally` against the pre-fix code                                                                                                                                         | ✅ fails red (`active_members == 1`, not 2)  |
| `pytest tests/test_reports_service.py -k MemberRosterActiveTally` after the fix                                                                                                                                                    | ✅ 1 passed                                  |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report" -m "not integration and not slow and not docker"` | ✅ 922 passed, 1 skipped (env-only)          |
| `pytest tests/test_account_status_gates.py`                                                                                                                                                                                        | ✅ 12 passed                                 |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                 | ✅ 0 errors                                  |
| `cd frontend && npm run lint`                                                                                                                                                                                                      | ✅ 0 errors, 0 warnings (exit 0)             |

Findings for the addendum: 1 fixed (RPT6-29-3, LOW). Combined with the rest
of pass 11 above: 1 fixed, 1 documentation correction, 0 new unfixed
findings.

## Completion gate (pass 11)

| Check                                                                                                                                                                                                                              | Result                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, pinned)                                                                                                                                                                            | ✅ 0 violations                                                    |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, pinned)                                                                                                                                                                    | ✅ 2612 files unchanged                                            |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, pinned, matches CI)                                                                                                                                                     | ✅ clean                                                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                  | ✅ 650 revisions, single head `a8c3b50b6d9b`                       |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report" -m "not integration and not slow and not docker"` | ✅ **921 passed**, 1 skipped (`pywebpush`, env-only)               |
| `pytest tests/` (full unit suite, `-m "not integration and not slow and not docker"`)                                                                                                                                              | ✅ **17281 passed**, 4 skipped (env-only: `pywebpush`, `nginx` ×3) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                 | ✅ 0 errors                                                        |
| `cd frontend && npm run lint`                                                                                                                                                                                                      | ✅ 0 errors, 0 warnings (exit 0)                                   |
| `cd frontend && npx vitest run src/modules/reports`                                                                                                                                                                                | ✅ **77 passed** (9 files)                                         |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                  | ✅ 275 routes, 0 errors, 0 warnings                                |

Findings: 0 fixes to application code, 0 new security findings, 1
documentation correction (RPT6-29-2, dropping a two-pass-old stale "still
flagged" status for an item that was already fixed). No
`KNOWN_LIMITATIONS.md` change needed. Rotation row 29 → ✅ (pending this
PR's merge). Next: Feature 30 (Onboarding).

## Pass 12 (2026-10-27) — watchdog pickup, real delta (timezone/UX correctness fixes), 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable, confirmed via `ListAgents`).
No open security-review PR — confirmed via `search_pull_requests`, 0
results, after Feature 28 (Security, audit & IP) pass 10's own PR (#3783)
merged. Row 29 confirmed the next `⬜` row by reading the rotation table on
a freshly fetched `main` (head `115bd921`).

**Baseline:** pass 11's merge, `14e95ce1` (PR #3647). **Real delta since
then**, each of this doc's ten backend files plus `frontend/src/modules/reports`
diffed by content (`git diff --stat 14e95ce1..HEAD -- <file>`) rather than
trusted from `git log`: two files carry a real diff, `reports.py`,
`dashboard.py`, `labels.py`, `reports_service.py`,
`dashboard_widget_service.py`, `attendance_dashboard_service.py`,
`label_service.py`, `label_printer_service.py`, `schemas/reports.py` and
the frontend module are all byte-identical to pass 11's merged state.

- **`analytics.py`'s `/metrics` hourly-activity breakdown now buckets by the
  organization's local hour instead of UTC (W75).** Rows are grouped by UTC
  date+hour in SQL (`func.date(...)`/`extract("hour", ...)`, at most 24
  buckets per day), then each bucket is converted with
  `resolve_reporting_timezone` (pre-existing, Scheduling's own utility,
  already reviewed under Feature 15) and re-bucketed by local hour. Read in
  full: the underlying `base_filter` (org-scoping) is untouched, no new
  query shape, no client-supplied timezone — the org id passed to
  `resolve_reporting_timezone` is always `current_user.organization_id`.
  Pure correctness fix (an evening check-in no longer appears after
  midnight on the chart); **verified good, no new finding.**
- **`platform_analytics.py`'s login/error trend charts now bucket by local
  calendar day instead of UTC day, and the charted window now matches the
  headline total printed above it (W78-1), and the Module Usage section now
  reads the organization's actual `enabled_modules` instead of a hardcoded
  `True` for every module (W78-2).** Read the full diff: every query
  changed still filters `User.organization_id == org_id` /
  `ErrorLog.organization_id == org_id` on the same line — this is a
  bucketing/label change, not a new tenancy surface (Pitfall #14
  unaffected). `OrganizationService(db).get_enabled_modules(org_id)` is
  called with the caller's own org id, not a client-supplied one. The
  endpoint's auth dependency is unchanged
  (`require_permission("settings.manage")`, confirmed by direct read).
  Both fixes are covered by dedicated integration tests
  (`tests/test_platform_analytics_w78.py`,
  `tests/test_admin_monitoring_w75.py` for the sibling `/metrics` fix) —
  both files are module-level `pytest.mark.integration` (Pitfall #30b,
  correctly scoped: they use `db_session`) and were re-run directly against
  a freshly migrated database (the session's sandbox DB had drifted one
  migration behind `main`'s new head during this rotation; `alembic upgrade
head` resolved it — an environment gap, not a code defect): **4 passed.**
  **Verified good, no new finding.**

No other commit touches `reports.py`, `dashboard.py`, `labels.py`,
`reports_service.py`, `dashboard_widget_service.py`,
`attendance_dashboard_service.py`, `label_service.py`,
`label_printer_service.py`, `schemas/reports.py`, or
`frontend/src/modules/reports` since pass 11 — confirmed by `git diff
--stat 14e95ce1..HEAD -- <each file>` individually, each empty.

### Route inventory — re-enumerated by AST, 35 routes, unchanged from pass 11

Counted every `@router.<method>` decorator in the five endpoint files
directly: 7 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`)

- 12 (`dashboard.py`) + 12 (`labels.py`) = **35**, identical to pass 11. No
  route added, removed, or re-gated; `get_platform_analytics`'s
  `require_permission("settings.manage")` dependency is unchanged.

### Still flagged — every open item re-checked against current code, not the doc

- **LBL-29-2 (LOW/policy)** — `list_label_printers` (`labels.py:318`) still
  carries only `get_current_user`, no permission string; re-read in full,
  unchanged (deliberate: LAN host/port/location only, no credentials).
- **LBL-29-4 (Informational)** — `LabelService.generate()`
  (`label_service.py:562`) still has no count cap of its own, unlike
  `LabelPrinterService.MAX_LABELS_PER_JOB = 500`
  (`label_printer_service.py:56,372`); re-grepped, unchanged.
- **RPT-5c / RPT-6 / RPT-7** — `_generate_inventory_status`'s
  `float(item.current_value)`, `apparatus_status.last_inspection_date`
  hardcoded `None`, and the shared-requirement double-enrollment
  completion-percentage case — `reports_service.py` has zero commits since
  pass 11, so all three are unchanged by definition; not independently
  re-executed beyond that diff check.
- **DASH-2 (LOW)** — `grep -rn "dashboardService\.getStats" frontend/src/`
  — 0 hits, re-checked this pass. Still zero callers, unchanged since
  2026-08-08.

### No new findings this pass

**0 fixes applied, 0 new findings.** Both real changes found were already
fixed and shipped by other work (the W75/W78 workflow-review passes); this
pass's job was re-verifying each against current code, which is what the
"Verified good" entries above record. No `KNOWN_LIMITATIONS.md` change
needed — none of the four open items' status changed this pass.

### Completion gate (Pass 12)

| Check                                                                                                                                                                                                                              | Result                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                      | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                               | ✅ 2702 files unchanged                          |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                          | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                  | ✅ PASSED, single head `b8236e29ec44`            |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                  | ✅ 279 routes, 0 errors, 0 warnings              |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report" -m "not integration and not slow and not docker"` | ✅ 948 passed, 1 pre-existing skip (`pywebpush`) |
| `pytest tests/test_platform_analytics_w78.py tests/test_admin_monitoring_w75.py` (integration, run directly after migrating the sandbox DB to head)                                                                                | ✅ 4 passed                                      |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                 | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                                                                                                                                                                                      | ✅ clean, exit 0                                 |
| `cd frontend && npx vitest run src/modules/reports`                                                                                                                                                                                | ✅ 77 passed (9 files)                           |

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Addendum to pass 12 — a second, independent watchdog session raced this same pass concurrently

A second watchdog session worked this same rotation slot at the same time
(both ran Step 0's `search_pull_requests` check before either had pushed, so
neither saw the other's in-flight branch; the second session's push was
rejected with "fetch first" against this already-pushed branch name). Rather
than open a duplicate, competing PR, that session's findings are folded in
here as this follow-up commit, per this rotation's own "Medical supplies
pass 16" and "pass 11 addendum" precedent for exactly this situation.

**Gap found: this pass's own file enumeration never checked
`saved_report_schedule.py` or `app/utils/external_recipients.py`, both in
this feature's declared scope** (the pass 11 PR's own "Backend" line lists
`saved_report_schedule.py` among this feature's services). The passage above
lists nine backend files plus the frontend module as "byte-identical to pass
11's merged state" — `saved_report_schedule.py` is not among them, and
`external_recipients.py` isn't named at all. A direct `git diff --stat
14e95ce1..HEAD` confirms both have substantial real changes (248 and 23
lines) since pass 11's merge, left entirely unreviewed by this pass.

(One apparent second gap was checked and ruled out rather than reported: a
`git log --oneline 14e95ce1..HEAD -- backend/app/services/reports_service.py`
run during the race lists `5ef9c11e` — Oct 16, predating pass 11's own Oct
24 merge — as if it were new. `git merge-base --is-ancestor 5ef9c11e
14e95ce1` returns false, so it is topologically not an ancestor, yet `git
diff --stat 14e95ce1..HEAD -- reports_service.py` shows **zero** difference.
This is the repo's own documented shallow-clone/rebase history-boundary
artifact — `git log`'s path-filtered traversal surfacing a commit whose
content independently already matches the target, not a real unreviewed
change. Confirmed by content diff, not by trusting `git log`, precisely
because this rotation has been burned by trusting a log enumeration before
(RPT6-29-2). `reports_service.py` is correctly byte-identical to pass 11, as
this pass's own text says.)

### RPT6-29-4 — review completeness gap (no code change) — `saved_report_schedule.py` / `external_recipients.py`'s real delta since pass 11 was never reviewed by this pass — ✅ CORRECTED

**What:** two commits, `016d389e` ("Make scheduled report delivery
retry-safe and idempotent") and `deb1d3e0` ("Report delivery follow-ups:
compliance email outcome, failed-attempt record, recipient de-dupe,
weekly-report retry"), together rewrite `send_due_saved_reports`/`_send_one`
in `saved_report_schedule.py` and add `dedupe_addresses` to
`external_recipients.py`. Read in full this pass:

- **`next_run_date` now advances only after the email is accepted** (was:
  advanced before sending), so a failed or crashed send retries on the next
  daily run instead of silently skipping that occurrence until the next
  scheduled one — the exact shape CLAUDE.md Pitfall #36 asks for on a
  reminder-type send (at-least-once is the right choice here; a duplicate
  summary email is the lesser harm than one that never arrives, and the
  function's own docstring says so).
- **Each saved report now runs in its own `try`/`except`**, re-fetching the
  row by id per iteration rather than holding a loaded instance across a
  `rollback()` (which would raise `MissingGreenlet` on next access) — one
  report's exception is logged via `persist_task_error_log` and no longer
  blocks the reports after it in the same department.
- **An occurrence that can never succeed** (owner lost `_owner_may_run`,
  every recipient refused by the PII gate, an unknown schedule frequency, or
  `ReportsService.generate_report` returning an `"error"` key) is still
  settled via `_settle_without_sending` so it isn't retried forever — the
  other half of Pitfall #36 ("name the id that makes the second run a
  no-op").
- **`dedupe_addresses`** (new) replaces a bare `list(set(saved.email_recipients))`-style
  filter with a case-insensitive, trimmed, stable-order dedupe, preserving
  the pre-existing `isinstance(address, str)` filter — `A@x.org` and
  `a@x.org` no longer both receive a copy.
- **Every query in the touched functions stays scoped** to
  `organization_id`/`saved.organization_id`/`org_id` — no tenancy surface
  changed, only send timing, error isolation and recipient normalization.
  Logger calls throughout use the `logger.warning("...{}", arg)`
  positional-argument form, never an f-string combined with positional
  arguments (Pitfall #33).
- A companion fix in the same two commits, to `compliance_config_service.py`
  (`auto_report_exists`) and `scheduled_tasks.py`, correctly applies the
  Pitfall #27 lock-then-locking-read pattern to make the compliance
  auto-report task idempotent too — that file is Feature 20's own scope, not
  re-litigated here, but read in full to confirm it introduces nothing this
  feature's own `saved_report_schedule.py` depends on incorrectly.

**Where:** `backend/app/services/saved_report_schedule.py` (the whole
`_send_one`/`send_due_saved_reports` rewrite), `backend/app/utils/
external_recipients.py` (`dedupe_addresses`, new); commits `016d389e`,
`deb1d3e0`.

**Impact:** no security exposure — every change is already fixed, tested
(`tests/test_saved_report_delivery.py` gained 124 lines across the two
commits covering retry-on-failure, per-report isolation, and the
unsendable-occurrence settle path) and shipped. The impact is confined to
this rotation's own completeness: this pass's file enumeration omitted two
in-scope files entirely rather than reviewing and clearing them, which is
the same root cause this rotation's own Step 3 rule already names ("a
repeat pass re-enumerates too... reviewing only the files the diff lists")
and the same category of miss as RPT6-29-2 (pass 9/10 carrying a stale claim
forward without re-reading the cited file).

**Fix:** none needed in application code. **Disposition: CORRECTED** — this
addendum records that `saved_report_schedule.py` and
`external_recipients.py` were in fact reviewed (by this follow-up) and found
clean, so the next pass's baseline diff starts from a state where every
in-scope file has actually been read, not assumed byte-identical.

**Completion gate for this addendum:**

| Check                                                                                                                                                                                   | Result                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                           | ✅ 0 violations                    |
| `black --check app/ tests/ alembic/`                                                                                                                                                    | ✅ clean                           |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                               | ✅ clean                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                       | ✅ single head `b8236e29ec44`      |
| `pytest tests/test_saved_report_delivery.py tests/test_compliance_auto_report_idempotency.py tests/test_external_recipient_audit.py tests/test_security_weekly_report.py -v`            | ✅ all passed                      |
| Scoped backend tests (`-k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report"`) | ✅ 948 passed, 1 pre-existing skip |
| `cd frontend && npm run typecheck`                                                                                                                                                      | ✅ 0 errors                        |
| `cd frontend && npm run lint`                                                                                                                                                           | ✅ 0 errors, 0 warnings            |

Findings for the addendum: 0 fixes (nothing needed), 1 documentation
completeness correction (RPT6-29-4). Combined with the rest of pass 12
above: 0 fixes, 0 new unfixed findings, 1 completeness correction.

## Pass 13 (2026-10-30) — watchdog pickup, zero-delta on all declared backend/frontend files; closes a frontend scope gap, 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable, confirmed via `ListAgents`,
"No reachable agents"). PR #3854 (Feature 28, Security, audit & IP, pass 11)
had already merged (`6e5ba65f`); `search_pull_requests` for
`head:claude/security-review-` returned zero open results both before
starting and again right before this push.

**Baseline:** pass 12 + its addendum's merge, `65b566ee` (PR #3784).

**Zero delta on every backend file and declared service.** Each of the
thirteen backend files this rotation has carried since pass 12's addendum
(`reports.py`, `analytics.py`, `platform_analytics.py`, `dashboard.py`,
`labels.py`, `reports_service.py`, `dashboard_widget_service.py`,
`attendance_dashboard_service.py`, `label_service.py`,
`label_printer_service.py`, `schemas/reports.py`, `saved_report_schedule.py`,
`external_recipients.py`) diffed individually against `65b566ee` with `git
diff --stat` — all thirteen empty, despite 219 non-merge commits landing on
`main` in that window. `frontend/src/modules/reports` is likewise empty.

**The declared frontend scope was itself incomplete, and this pass closes
that gap rather than carrying it forward unread.** Every prior pass's header
line reads "Frontend: `modules/reports`" — but `dashboard.py` and
`dashboard_widget_service.py` render through `frontend/src/pages/Dashboard.tsx`,
`analytics.py`/`platform_analytics.py` render through
`frontend/src/pages/AnalyticsDashboardPage.tsx` and
`frontend/src/pages/PlatformAnalyticsPage.tsx`, and `labels.py` renders
through the shared `frontend/src/components/labels/` tree (used by
Apparatus/Facilities/Inventory/Prospective-members' own label-print pages,
which wrap it) — none of which is under `modules/reports`. This is the same
root cause as RPT6-29-4 (pass 12's own addendum): a declared scope line that
undercounts the feature's real surface, left unnoticed because nothing in it
had changed across the passes that would have caught it. Checked this pass,
not deferred:

- **`frontend/src/pages/Dashboard.tsx`** (+2/-0 since `65b566ee`) — adds one
  `<WeatherAlertBanner />` render inside the page body. That component and
  its backing route are Feature 27's (Integrations) own pass-11 scope,
  already reviewed there (org-scoped NWS data, HTML-escaped free text); this
  is a one-line inclusion, not a new finding here.
- **`frontend/src/pages/AnalyticsDashboardPage.tsx`** (+90/-54) — a
  loading-skeleton restructure (the repo-wide layout-shift sweep's shape:
  `loading && !metrics` replaces a bare `loading` guard so the 10-second
  auto-refresh no longer blanks the whole page each cycle; header and
  export-button JSX hoisted into a `const` reused by both the loading and
  loaded branches). No new request, no new field read, no change to
  `analyticsService` calls. Cosmetic. **Verified good, no new finding.**
- **`frontend/src/components/labels/LabelPrintPage.tsx`** (+30/-24 net) and
  new **`frontend/src/components/labels/barcodeGeometry.ts`** (122 lines) —
  replaces a direct `JsBarcode(svgRef.current, value, {...})` call with
  `drawCode128ForPrinter(svg, value, style, availableWidthIn, dpi)`, a
  wrapper that still calls the same `JsBarcode(svg, value, {...})`
  internally (read in full: `barcodeGeometry.ts:87-99`) but renders twice to
  snap the module width to a whole number of printer dots before fixing the
  SVG's physical `width`/`height` attributes in inches. `value` (the encoded
  label text) reaches `JsBarcode` exactly as it did before this refactor —
  same library, same call shape, no new escaping surface introduced or
  removed. Purely a print-fidelity fix (bar width was rounding differently at
  203 dpi than at 96 CSS px, a scanner-readability bug, not a security one).
  **Verified good, no new finding.**
- **`frontend/src/pages/PlatformAnalyticsPage.tsx`** — confirmed unchanged
  (`git diff --stat` empty).

**For future passes, the frontend scope line above now reads correctly** (see
the updated header); this does not change what any future pass must
re-review, since all four files were read here, but it means the next pass's
"byte-identical to pass N" claim can legitimately include them instead of
silently omitting them the way "Frontend: `modules/reports`" did for twelve
passes running.

### Route inventory — re-enumerated by AST from source, 35 routes, unchanged from pass 12

Counted every `@router.<method>(...)` decorator directly, not trusted from
the prior table: 7 (`reports.py`) + 3 (`analytics.py`) + 1
(`platform_analytics.py`) + 12 (`dashboard.py`) + 12 (`labels.py`) = **35**,
identical to pass 12. Every route's auth dependency grepped individually
(`require_permission(...)`, `get_current_user`, or `get_current_active_user`)
— none bare. `list_label_printers` (`labels.py`) is the one route on
`get_current_user` alone among the label-printer CRUD set — this is LBL-29-2
below, unchanged. `print_labels`/`preview_labels`/`generate_labels` on
`get_current_user` alone is the feature's established self-serve pattern
(any authenticated member may render/print a label from data already visible
to them), consistent with every prior pass's gate table, which this pass's
route list reproduces exactly.

### Still flagged — every open item re-checked against current code, not the doc

- **LBL-29-2 (LOW/policy)** — `list_label_printers` still carries only
  `get_current_user`, no permission string; re-grepped this pass, unchanged
  (deliberate: LAN host/port/location only, no credentials).
- **LBL-29-4 (Informational)** — `LabelService.generate()` still has no
  count cap of its own, unlike `LabelPrinterService.MAX_LABELS_PER_JOB = 500`;
  `label_service.py` has zero diff since pass 12, so unchanged by definition.
- **RPT-5c / RPT-6 / RPT-7** — `reports_service.py` has zero diff since pass
  12; all three unchanged by definition, not independently re-executed
  beyond that diff check.
- **DASH-2 (LOW)** — `grep -rn "dashboardService\.getStats" frontend/src/`
  — 0 hits, re-checked this pass. Still zero callers.

### No new findings this pass

**0 fixes applied, 0 new security findings.** The only correction is the
scope-line fix described above, which has no behavior change. No
`KNOWN_LIMITATIONS.md` change needed — none of the four open items' status
changed this pass.

### Completion gate (Pass 13)

| Check                                                                                                                                                                                                   | Result                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                                                                               | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, via `python3.13 -m`, CI's pin)                                                                                                                  | ✅ 2743 files unchanged                           |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, via `python3.13 -m`, CI's pin)                                                                                                               | ✅ clean                                          |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 678 revisions, single head `f90b1124e6f4`      |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                    | ✅ 280 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report"`                       | ✅ 1513 passed, 1 pre-existing skip (`pywebpush`) |
| `pytest tests/test_platform_analytics_w78.py tests/test_admin_monitoring_w75.py tests/test_saved_report_delivery.py tests/test_external_recipient_audit.py`                                             | ✅ 48 passed                                      |
| `cd frontend && npm run typecheck`                                                                                                                                                                      | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                                                                                                                                                           | ✅ 0 errors/warnings                              |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts` | ✅ 236 passed (13 files)                          |

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Pass 14 (2026-11-04) — watchdog pickup, real delta (dashboard overdue-count refactor, prospect-permission tightening carried over from Membership pipeline), 0 new findings

Watchdog pickup (dedicated `/loop 30m /security-review` session
`session_011T1ZyyLrD5HagusgK9uDw2` unreachable across many consecutive
cycles, confirmed via `ListAgents`, "No reachable agents"). PR #3998
(Feature 28, Security, audit & IP, pass 12) had already merged
(`a6e04e49`); a GitHub search for `is:pr is:open head:claude/security-review`
returned zero results both before starting and again just before this push.
Row 29 confirmed the next `⬜` row on a freshly fetched `main`.

**Baseline:** pass 13's merge, `37270a948` (PR #3855).

**Four files carry a real diff**, each diffed individually against the
baseline rather than trusted from `git log`: `dashboard.py` (+121/-89),
`attendance_dashboard_service.py` (+9/-3), `label_service.py` (+4/-1),
`saved_report_schedule.py` (+3/-1). Every other declared backend file
(`reports.py`, `analytics.py`, `platform_analytics.py`, `labels.py`,
`reports_service.py`, `dashboard_widget_service.py`,
`label_printer_service.py`, `schemas/reports.py`,
`utils/external_recipients.py`) is byte-identical to pass 13. On the
frontend, `modules/reports` carries a large new surface (below);
`frontend/src/pages/Dashboard.tsx` picked up the same cosmetic
`split-row` layout sweep seen on other features' recent passes;
`AnalyticsDashboardPage.tsx` and `PlatformAnalyticsPage.tsx` are
byte-identical.

### `dashboard.py` — overdue-count predicate extracted and reused, no gate weakened (DASH-37)

Two module-level helpers, `meeting_action_item_overdue(local_today)` and
`minutes_action_item_overdue(local_today)`, are extracted from inline
`where()` clauses that were previously duplicated (with one copy using
`now` — a UTC instant — instead of a UTC-midnight cutoff, undercounting
overdue items for any department west of UTC). Read every call site in
full:

- `get_asset_widgets`'s overdue-checkout count now calls
  `overdue_checkout_clause(datetime.now(timezone.utc))`, a same-module
  import from `inventory_service.py` (Feature 11's own scope, already
  reviewed) rather than a new predicate — same `is_overdue`/
  `expected_return_at` logic, no behavior change.
- `get_operations_dashboard` and `get_admin_summary` both now call the two
  new helpers instead of their old inline clauses. `organization_id ==
org_id` filtering is untouched in both; the helpers take only a `date`
  argument, never anything client-supplied.
- `get_unified_action_items` gains two new query parameters, `overdue:
bool = False` and `source: Literal["meeting", "minutes"] | None = None`,
  so the dashboard's overdue tiles can deep-link to the exact rows they
  counted (previously `href="/action-items?status=overdue"` opened the
  _unfiltered_ feed, which is not what the tile counted — the motivating
  bug, not a security defect). Both parameters are read-side filters only:
  `source` narrows which of the two already-permission-gated halves runs
  (`can_view_meetings`/`can_view_minutes`/`assigned_to_caller` — all three
  unchanged, still the same per-row gate the route's own comment
  describes), and `overdue` adds the same date predicate the dashboard
  tiles already use to the `WHERE` clause. Neither parameter can see a row
  the un-parameterized call could not already return; both only remove
  rows. **Verified good — real correctness fix (DASH-37), the permission
  split this route's own comment describes is reproduced unchanged.**

### Prospect-visibility tightening carried into this feature's files by other work, re-verified correctly enforced

`label_service.py` and `saved_report_schedule.py` both narrow
`prospective_members.view` (or `.view`/`.manage`) to
`prospective_members.view_all` for, respectively, the prospect label
module and the `pipeline_overview` saved-report type. This landed via
`92ec254c3` ("Add case managers, interviewers and
prospective_members.view_all") — Membership pipeline's (Feature 08,
already ✅) own commit, which happens to touch these two Reports-owned
files because both tables consult a Membership-pipeline permission
constant. Re-verified this pass, from the call site, that each dict is
actually enforced rather than decorative:

- `label_service.py`'s `MODULE_LABELS["prospective_members"]` permission
  tuple is read by `labels.py`'s `_authorize_module()`
  (`backend/app/api/v1/endpoints/labels.py:63-74`), which 403s unless the
  caller holds one of the tuple's permissions — confirmed by reading the
  function, not assumed.
- `saved_report_schedule.py`'s `PII_REPORT_PERMISSIONS["pipeline_overview"]`
  is read by `reports.py`'s `_enforce_report_pii_permission` (generate) and
  `disallowed_pii_recipients` (schedule-email validation) —
  `backend/app/api/v1/endpoints/reports.py:105,201` — both call sites
  confirmed live, not just declared.

Before this tightening, a member holding only `prospective_members.view`
(assigned-applicants-only visibility, per `prospect_access.py` — Feature
08's own scope) could print a label sheet or run/schedule the
`pipeline_overview` report naming every applicant in the organization,
not just their own assigned ones — an over-exposure the `view`/`view_all`
split exists to close. The fix is already live and already correctly
wired on both of this feature's call sites. **Verified good, not a new
finding — the fix belongs to Feature 08's commit, not this one, and
nothing here weakens or duplicates it.**

### Frontend — a large new Evaluations surface under `modules/reports`, reviewed in full

`modules/reports` gained a full Evaluations UI (`EvaluationsPage`,
`EvaluationTemplateBuilderPage`, `EvaluationListPage`,
`EvaluationDetailPage`, `MyEvaluationsPage`, the `evaluations/` component
tree, `evaluationsApi.ts`, `types/evaluations.ts`) — ~7,360 new lines.
The backend it calls (`shift_evaluations.py`/`shift_evaluation_templates.py`)
is Feature 17's (Training core) own declared scope, added at that
feature's pass 13 and already reviewed there; this pass reviews only the
new frontend surface, not re-deriving Feature 17's backend review (per
the Pitfall #29 rule against re-deriving another feature's settled work).

- **Routing (`routes.tsx`):** every route carries `ProtectedRoute` with a
  permission appropriate to its action —
  `/reports/evaluations` (setup) requires `evaluations.configure` or
  `.manage`; `/reports/evaluations/templates/:templateId` requires
  `evaluations.configure`; `/reports/evaluations/conduct` requires
  `evaluations.conduct`, `.view_all` or `.manage`. `/reports/evaluations/mine`
  and `/reports/evaluations/:evaluationId` carry no permission requirement
  by design, each with an inline comment explaining why: the server scopes
  `mine` to the caller and 404s a detail page the caller has no part in.
  This matches the server-trusts-itself pattern already established
  elsewhere in this feature (`/evaluations/mine`, `/evaluations/:id`) and
  is consistent with how Feature 17 already reviewed the backend's own
  authorization.
- **Three-registry check (Pitfall #30a):** all five new routes are present
  in `APPLICATION_PAGES.md` (lines 1301-1305), `testingRegistry.ts`
  (lines 1269-1287) and `e2e/mobile-route-inventory.ts` (lines 1325-1349),
  with matching permission strings in all three. No gap.
- **Transport (`evaluationsApi.ts`):** uses the shared
  `createApiClient()` factory (`utils/createApiClient.ts`) — httpOnly
  cookie auth (`withCredentials: true`), CSRF double-submit header on
  state-changing methods, no `Authorization` header, shared refresh-promise
  on 401. This is the same already-reviewed mechanism every other module's
  local axios instance uses (Pitfall #7); no new interceptor code was
  added.
- **No new client-side risk surface found:** grepped the entire new tree
  for `dangerouslySetInnerHTML`, `localStorage`/`sessionStorage`,
  `window.confirm`/`alert`/`prompt`, `eval(`, raw `innerHTML` — zero hits
  outside a test file's `localStorage.clear()` in `beforeEach`. The
  `sign()`/`remove()` methods route through the existing step-up
  re-verification flow (`utils/stepUp.ts`, already reviewed elsewhere);
  `document()` fetches a PDF as a `responseType: 'blob'` over the
  cookie-authenticated client, never a bare URL with an embedded token.
  **Verified good.**
- **`frontend/src/components/labels/`** gained `PrinterDpiSelect.tsx` and
  `printerDpi.ts` (a per-browser label-printer DPI override). The stored
  value is validated against a fixed `[203, 300, 600]` allowlist on every
  read (`printerDpi.ts:20`) before use, and `localStorage` here holds only
  a print-density preference — no PII, no credential, no token.
  **Verified good, not a finding** (distinct from CLAUDE.md's auth-token
  localStorage ban, which this is not).

### Route inventory — re-enumerated by AST, 35 routes, unchanged from pass 13

7 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`) + 12
(`dashboard.py`) + 12 (`labels.py`) = **35**. `dashboard.py`'s two new
query parameters sit on an existing route (`get_unified_action_items`),
not a new one, so the count is unchanged from pass 13.

### Still flagged — every open item re-checked against current code, not the doc

- **LBL-29-2 (LOW/policy)** — `list_label_printers` still carries only
  `get_current_user`; `labels.py` has zero diff this pass (confirmed
  byte-identical), so unchanged by definition.
- **LBL-29-4 (Informational)** — `LabelService.generate()` still has no
  count cap of its own; `label_service.py`'s diff this pass is the
  permission-tuple change above only, which does not touch `generate()`.
  Unchanged.
- **RPT-5c / RPT-6 / RPT-7** — `reports_service.py` has zero diff since
  pass 13; unchanged by definition.
- **DASH-2 (LOW)** — `grep -rn "dashboardService\.getStats" frontend/src/`
  — 0 hits, re-checked this pass. Still zero callers.

### No new findings this pass

**0 fixes applied, 0 new security findings.** The dashboard refactor and
the prospect-permission tightening are both real deltas, both verified
correct, neither introduced by or requiring a fix from this pass. No
`KNOWN_LIMITATIONS.md` change needed.

### Completion gate (Pass 14)

| Check                                                                                                                                                                                                                                                                                        | Result                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                               | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                       | ✅ 2869 files unchanged                           |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                    | ✅ clean                                          |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                         | ✅ 710 revisions, single head `6b81e95d4157`      |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                         | ✅ 298 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation"`                                                                                              | ✅ 2033 passed, 1 pre-existing skip (`pywebpush`) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                           | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                | ✅ 0 errors/warnings                              |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/modules/testing/testingRegistry.test.ts` | ✅ 338 passed (25 files)                          |

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Pass 15 (2026-11-11) — real delta carried over from Meetings & minutes pass 13, a sibling gap found by re-enumeration, 2 fixed (RPT6-29-5 MEDIUM, RPT6-29-6 MEDIUM), 0 new findings beyond those two

**Step 0/1.** `list_pull_requests` (state `open`) returned zero PRs with a
`claude/security-review-*` head, both before starting and again before this
push — PR #4236 (Feature 28, Security, audit & IP, pass 13) had already
merged (`7fb61d324`). Row 29 (Reports & analytics) was confirmed the next `⬜`
row on a freshly fetched `main`.

**Baseline:** pass 14's merge, `1cfde730f` (PR #4001).

**Real delta, diffed file by file against that baseline:** `dashboard.py`
(+480/-100 before this pass's own edits — the large diff is almost entirely
DASH-37/38/39/40 UX/correctness fixes and the MM-21 meetings-visibility fix,
all landed by other rotation/owner-decision work, not this pass);
`platform_analytics.py` (timezone-correctness only, +14/-14); `reports.py`
(a cosmetic `AdminPageHeader`-era header swap on the already-reviewed
frontend, no backend change before this pass's own two added lines);
`dashboard_widget_service.py` (a new `outreach_event_clause` shared helper,
+27/-0); `saved_report_schedule.py` and `attendance_dashboard_service.py`,
`label_service.py`, `label_printer_service.py`, `schemas/reports.py`,
`analytics.py`, `labels.py` — all byte-identical to pass 14 before this
pass's own edit to the first.

### RPT6-29-5 — MEDIUM — `department_overview`'s open-action-item counts read every meeting/minutes action item in the org, with no meetings/minutes visibility restriction — ✅ FIXED

**What:** `ReportsService._generate_department_overview`'s two counts
(`action_items.open_from_meetings`/`open_from_minutes`) counted every
`MeetingActionItem`/minutes `ActionItem` in the organization filtered only by
status — never by the owning meeting's or minutes' approval/executive state.
MM-21 (Meetings & minutes, pass 13, merged 2026-11-08) closed the identical
gap on the dashboard's unified action-items feed (`dashboard.py`'s
`meeting_visibility_filter`/`minutes_visibility_filter`, confining a
non-`meetings.manage`/`minutes.manage` holder to approved, non-executive
items plus their own assignments) but did not reach this report, which lives
in this feature's own declared scope (`reports_service.py`). That pass's own
PROGRESS.md entry flagged the gap here by name rather than fixing it, since
it is outside Meetings & minutes' file scope.

**Where:** `backend/app/services/reports_service.py` — the `open_meeting_items`/
`open_minutes_items` queries inside `_generate_department_overview` (around
what was line 1813 before this fix).

**Failure scenario:** a member holding only `reports.view` — the department
overview report's own gate, well below `meetings.manage`/`minutes.manage` —
runs `POST /reports/generate` with `report_type=department_overview`, or
opens a saved report of that type, and the response's `action_items` block
counts every open/overdue action item from draft and executive-session
meetings and minutes in the department, not only the ones the Meetings and
Minutes APIs themselves would show that caller. Only a count, never a
description, reaches them — the same lesser severity MM-21's own writeup
gave its sibling instance.

**Impact:** a department-overview reader who should not know an executive
session even has open action items learns, at minimum, that it does and how
many — a confidentiality leak scoped to a number, not the content MM-3/MM-24
protect.

**Fix:** `_generate_department_overview` now takes an optional `current_user`
and applies `meeting_visibility_filter`/`minutes_visibility_filter` — the
same functions MM-21 already added and unit-tested in `dashboard.py` —
reused rather than re-derived (Pitfall #29). `generate_report` threads it
through for exactly this one generator, mirroring the existing
`hidden_prospect_ids`-for-`pipeline_overview` asymmetry. All three real
callers now pass an acting user: the two `reports.py` endpoints pass
`current_user`, and the scheduled sender (`saved_report_schedule.py`, which
has no live request) now has `_owner_may_run` return the verified schedule
owner instead of a bare bool, and passes that owner through as the acting
user. A `current_user=None` call (none exists in production; the pre-existing
`test_report_range_timezone.py` test is the only caller that omits it) fails
closed to the same restricted view a non-manage holder with nothing assigned
to them would get, never to the unrestricted count — matching CLAUDE.md's
"Attack Protection" fail-closed principle for access-control helpers.

### RPT6-29-6 — MEDIUM — `GET /dashboard/admin-summary`'s same two counts have the identical gap, found by re-enumerating the route's own query shape rather than trusting "unchanged" — ✅ FIXED

**What:** while implementing RPT6-29-5, re-reading `dashboard.py` end to end
(not just its diff) for every place the two action-item models are counted
turned up a second, sibling instance in this feature's **own** file:
`get_admin_summary`'s `overdue_meeting`/`open_meeting`/`overdue_minutes`/
`open_minutes` counts had the same unrestricted shape MM-21 fixed on the
unified feed and RPT6-29-5 just fixed on the department-overview report.
`get_admin_summary` is gated at `require_permission("settings.manage")` —
a permission that does not imply `meetings.manage` or `minutes.manage` — so
a chief or officer holding `settings.manage` without either sees the
unrestricted department-wide total on this tile, the same count class
RPT6-29-5 describes, in this feature's own route.

**Where:** `backend/app/api/v1/endpoints/dashboard.py`, `get_admin_summary`'s
action-items block (around what was line 1408 before this fix).

**Failure scenario:** identical in shape to RPT6-29-5 — `GET
/dashboard/admin-summary` for a `settings.manage`-only caller returns
`open_action_items`/`overdue_action_items` inclusive of draft and
executive-session items, where the tile's own linked drill-down
(`GET /dashboard/action-items/page`) already withholds those same rows from
that caller — so the tile and the list it is supposed to agree with
(DASH-37/40's own invariant) silently disagreed, and the number itself
disclosed what the drill-down correctly hid.

**Fix:** built `meeting_restriction`/`minutes_restriction` once per request
from `meeting_visibility_filter(current_user)`/
`minutes_visibility_filter(current_user)` — already defined in this same
file for MM-21 — and added them (plus the `Meeting` join the meeting-side
restriction needs, matching the unified feed's own join shape) to both the
overdue and the open query on each side. `current_user` is always a real,
request-scoped user here (no scheduled-job caller exists for this route), so
no fail-closed default was needed. Two pre-existing tests
(`test_dashboard_module_gating.py`'s `_summary()` helper,
`test_dashboard_action_items_paging.py`'s
`test_the_dashboard_tile_counts_what_the_open_filter_lists`) called
`get_admin_summary` with a fake caller that had no `.positions` and relied on
`get_admin_summary` never calling `user_has_permission`; both now also patch
it (the first by activating the `permission_patch` its own `_patches()`
helper already built and had been discarding, the second by adding the same
patch inline), which was necessary to keep them passing against the fix
rather than to make them pass superficially.

### Route inventory — re-enumerated by AST from source, 36 routes, up from pass 14's 35

7 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`) + 13
(`dashboard.py`) + 12 (`labels.py`) = **36**. The one new route,
`GET /dashboard/action-items/page` (`get_action_items_page`), landed between
pass 14 and this pass as part of DASH-40 ("page or cap," owner decision
2026-11-01) — the bare-list route it sits beside is now capped at 200 instead
of answering every matching row, and this route pages the same merged feed
with totals. It carries no bare `Depends` of its own: like its sibling, it is
gated only at `get_current_active_user` and self-gates per module/permission
inside the shared `_read_action_items` helper, exactly as the already-reviewed
bare-list route does — re-read in full and confirmed the same
`can_view_meetings`/`can_view_minutes` + `meeting_visibility_filter`/
`minutes_visibility_filter` shape applies to both routes identically, since
they are now one function with two thin wrappers. Every other route's gate
re-checked individually by grep against source: unchanged from the pass 13/14
table.

### Verified good ✅ (this pass's own checks, beyond the two findings above)

- **`outreach_event_clause`** (`dashboard_widget_service.py`, new this pass)
  org-scopes both halves of its `or_()` — the public-event-type branch and the
  `EventRequest`-linked-event subquery both filter `organization_id ==
organization_id` — and is consumed identically by the dashboard pulse card
  and `community_engagement_service`, closing a Pitfall #29 risk before it
  could open (one definition, not two independently drifting ones).
- **`platform_analytics.py`'s timezone fix** (`month_since` replacing a mixed
  `thirty_days_ago - timedelta`/local-midnight pair) touches no org filter;
  every query it feeds still anchors on `organization_id == org_id`.
- **The four facilities/apparatus asset-widget tile changes** (DASH-38,
  DASH-39) reuse `FacilitiesService.maintenance_overdue_conditions`/
  `maintenance_due_soon_conditions` (Feature 12's own org-scoped helpers,
  called with this feature's `org_id`) rather than hand-rolling a new query —
  verified both helpers filter `organization_id` directly.
- **No new injection, CSV, upload, or secrets-exposure surface** anywhere in
  the real delta: every new/changed query above is parameterized SQLAlchemy
  construction: no `.like()`/`.ilike()`, no `csv.writer`, no raw SQL.
- **Frontend:** `modules/reports`' large Evaluations surface and the labels
  tree's DPI/geometry changes are unchanged since pass 14's own full read of
  them; the new diff since then (`Dashboard.tsx`'s layout/notification-preview
  tweaks, `AnalyticsDashboardPage.tsx`/`PlatformAnalyticsPage.tsx`'s
  `AdminPageHeader` adoption, `LabelPrintPage.tsx`'s Avery-5160 geometry
  constants) is cosmetic/correctness-only — read in full, no new
  `dangerouslySetInnerHTML`, `localStorage`/`sessionStorage` of anything
  sensitive, `window.confirm`/`alert`/`prompt`, or raw `innerHTML` beyond the
  pre-existing print-iframe clone of already-React-escaped DOM content
  (`LabelPrintPage.tsx`'s `printViaBrowser`, unchanged in shape this pass).

### Still flagged — every open item re-checked against current code, not the doc

- **LBL-29-2 (LOW/policy)** — `list_label_printers` still carries only
  `get_current_user`; `labels.py` has zero diff since pass 14. Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()` still has no
  count cap of its own. Unchanged.
- **RPT-5c / RPT-6 / RPT-7** — re-grepped directly rather than trusted from
  the doc: `_generate_inventory_status`'s `float(item.current_value)` and
  `_generate_apparatus_status`'s hardcoded `"last_inspection_date": None` are
  both still present verbatim. Unchanged.
- **DASH-2 (LOW)** — `grep -rn "dashboardService\.getStats" frontend/src/` —
  0 hits, re-checked this pass. Still zero callers.

### Guard tests added

- `backend/tests/test_department_overview_action_item_visibility.py` (new) —
  asserts a baseline `reports.view`-only caller's counts exclude draft/
  executive items except their own assignments, a `meetings.manage`+
  `minutes.manage` holder sees every item, and a `current_user=None` call
  fails closed to the restricted view, never the unrestricted one. Verified
  to fail against the pre-fix code (two `TypeError`s for the missing
  parameter, and `4 == 1` on the no-caller case) before the fix, and pass
  after (Pitfall #37).
- `backend/tests/test_dashboard_action_items_paging.py::TestAdminSummaryRespectsVisibility`
  (new) — asserts a `settings.manage`-only caller's `/admin-summary` counts
  match only the visible items (restricted) while a `meetings.manage`+
  `minutes.manage` holder still gets the full count. Verified to fail against
  the pre-fix code (`4 == 2`) before the fix, and pass after.

### Completion gate (Pass 15)

| Check                                                                                                                                                                                                                                                                                     | Result                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                            | ✅ 0 violations                                         |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                    | ✅ clean (one test file auto-formatted and re-verified) |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, via `python3.13 -m`, CI's pin)                                                                                                                                                                                                 | ✅ clean                                                |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                      | ✅ 756 revisions, single head `8b1cf6f55425`            |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                      | ✅ up to date                                           |
| `python3.13 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                      | ✅ 305 routes, 0 errors, 0 warnings                     |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation or meeting or minutes"`                                                                     | ✅ 3313 passed, 1 pre-existing skip (`pywebpush`)       |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                        | ✅ 0 errors                                             |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                             | ✅ 0 errors/warnings                                    |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx` | ✅ 359 passed (27 files)                                |

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Pass 16 (2026-11-22) — watchdog pickup, real delta (server-side report export, Outreach Impact closeout/materials, voting-eligibility reuse), 0 fixed, 0 new findings

**Step 0/1.** `list_pull_requests` (state `open`) returned zero PRs with a
`claude/security-review-*` head. PR #4547 (Feature 28, Security, audit & IP,
pass 14) had already merged (`78809b873`), and row 29 (Reports & analytics)
was confirmed the next `⬜` row on a freshly fetched `main`.

**Also found, unrelated to this feature, not fixed here:** `main` has two
forked Alembic heads (`67f75ff116ae`, `6a94645761c1`), both introduced by
other work since pass 15. PR #4549 (`fix(migrations): merge the two Alembic
heads on main into one`) was already open and addressing exactly this when
this pass started; duplicating its empty merge revision here would only add a
third fork. `validate_migrations.py --strict` is therefore recorded as
FAILED below with a cross-reference to #4549, not fixed in this PR — the same
"say so once and stop pushing for it" rule the tend path uses for a
base-branch-red check applies to a check another open PR already owns. The
local database used to run this pass's own test gate borrowed #4549's single
merge revision file temporarily (for `alembic upgrade head` only) and it was
removed before this commit; nothing in this PR's diff touches `alembic/`.

**Baseline:** pass 15's merge, `413ab36e6` (PR #4238).

**Real delta, diffed file by file against that baseline:** `analytics.py`,
`platform_analytics.py`, `labels.py`, `label_service.py`,
`label_printer_service.py` — byte-identical to pass 15. `reports.py`
(+167/-17: a new `POST /reports/export` route), `dashboard.py` (+42/-3: a new
`GET /dashboard/community-engagement/events` route and outreach-closeout
response fields), `reports_service.py` (+121/-6: leave periods surfaced
beside Annual Training and Program Requirement Progress, RPT5-29-1's
follow-through; a `source` label on certification-expiration and admin-hours
rows), `dashboard_widget_service.py` (+17/-1: a new `is_outreach_event`
helper), `saved_report_schedule.py` (+15/-1: a saved report's stored fixed
dates now parse defensively instead of raising), `attendance_dashboard_service.py`
(+50/-32: voting eligibility now reuses the election gate's own
`voting_reason_under_rules` instead of re-deriving it from the tier ladder,
plus row locking on the waiver-grant path), `schemas/reports.py` (+25/-2: the
new `ReportExportRequest`). `community_engagement_service.py`
(not a file this feature's row names, but consumed by `dashboard.py`'s
community-engagement routes the same way `reports_service.py` is consumed by
`reports.py` — read in full as in prior passes) carries the new outreach
closeout/materials/headcount read path behind the new export route;
+285/-56.

### Route inventory — re-enumerated by AST from source, 38 routes, up from pass 15's 36

8 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`) + 14
(`dashboard.py`) + 12 (`labels.py`) = **38**. Both new routes carry their own
`Depends`-bearing auth dependency, matching their file's existing shape:

- `POST /reports/export` — `require_permission("reports.view")`, the same
  gate `POST /reports/generate` and `POST /reports/saved/{id}/run` already
  carry, plus `_enforce_report_pii_permission` for PII report types (same
  helper, same call shape as the other two routes).
- `GET /dashboard/community-engagement/events` — `require_permission
("events.manage")`, identical to its sibling `GET /dashboard/community
-engagement`.

### Verified good ✅ (no findings; this pass's own checks)

- **CSV export uses `SafeCsvWriter`** (`report_export.py`'s
  `render_report_csv`) — Pitfall #15. Numeric cells are passed as numbers
  rather than strings specifically so a leading `-` (e.g. "-5 days until
  expiry") is not mistaken for a formula lead-in by the writer's own
  neutralisation.
- **PDF export escapes every value before building reportlab `Paragraph`
  markup** (`pdf_report_kit.py`'s `cell`/`num`/`kpi_strip`/header helpers all
  call `esc()` first) — a member-supplied saved-report name or report cell
  cannot inject reportlab mini-XML markup. The one unescaped text (the
  footer, drawn with `canvas.drawString`, which parses no markup) is
  correctly unescaped by design, not by omission.
- **`Content-Disposition` filename cannot be used for header injection.**
  `export_report` builds the filename from a user-controlled saved-report
  name, then branches on `quote(filename) != filename`: any character that
  would make the raw string unsafe inside a bare `filename="..."` header (a
  quote, backslash, CR/LF, non-ASCII) is exactly the set `urllib.parse.quote`
  percent-encodes, so that branch is taken and the value is sent RFC-5987
  encoded (`filename*=utf-8''...`) instead. The literal-quoted branch is only
  reachable when the filename contains nothing but `quote()`'s own safe
  characters, which cannot include a `"` or a newline. Traced by hand rather
  than assumed.
- **`export_report` threads `current_user` through to `generate_report`**
  exactly as `generate_report`/`run_saved_report` already do, so the
  meeting/minutes visibility restriction RPT6-29-5/6 (pass 15) fixed on
  `department_overview` and `get_admin_summary` is not bypassed by this new
  third caller.
- **The audit row for an export carries ids and counts, never report
  content** (`filter_keys` logs the filters' _keys_, not their values;
  `row_count`, not the rows) — Pitfall #33.
- **`is_outreach_event`'s by-id check repeats the organization filter**
  explicitly inside `outreach_event_clause`'s own call, rather than trusting
  that clause alone to be visibly org-scoped at the call site — Pitfall #14's
  own stated reason for doing this.
- **`CommunityEngagementService.set_outreach_closeout` validates every
  client-supplied apparatus id in-org** via `resolve_apparatus_ref` before
  storing it (XC-1), and **locks the event row** (`with_for_update()`) before
  reading or writing it, matching the sibling `set_guest_headcount`.
- **The meeting-attendance waiver grant now locks the parent `Meeting` row
  before its own find-or-create on `MeetingAttendee`** (Pitfall #27) — closing
  a race between this path and the member's own approved-waiver-request path
  landing on the same `(meeting, member)` pair, both of which write through
  this function's unique index.
- **Voting eligibility is no longer re-derived** on this screen: it now calls
  the same `ElectionService.voting_reason_under_rules` the ballot-send gate
  uses, closing a Pitfall #29 risk (the tier-ladder re-derivation this
  replaces could disagree with the gate that actually decides who receives a
  ballot) before it had a chance to drift.
- **A client-side HTML-injection surface was removed, not merely left
  unused.** `modules/reports/utils/export.ts` previously built a Report's
  printable HTML as a string and wrote it into a new window with
  `printWindow.document.write(html)` — unescaped, though every value it
  carried was already escaped upstream (so not itself a live finding against
  the committed code). This pass's server-side PDF/CSV export replaces that
  path entirely; the file is now 19 lines and contains no `document.write`,
  `window.open`, or `innerHTML`. Confirmed via `grep` across the full diff:
  zero hits for `dangerouslySetInnerHTML`, `innerHTML`, `window.confirm` /
  `alert` / `prompt`, `localStorage.`/`sessionStorage.`, or `eval(` anywhere
  in this pass's frontend delta.
- **`ReportExportRequest` enforces exactly one source** (`report_type` xor
  `saved_report_id`) via `model_validator`, matching the docstring's own
  stated contract rather than leaving it to caller discipline.
- **Cross-feature, read for risk only, not re-reviewed in full:**
  `set_guest_headcount`/`set_outreach_closeout` are exposed via
  `events.py` (Feature 16, Events & requests, already ✅), gated at
  `events.manage` and org-scoped through `CommunityEngagementService` — the
  same file this feature's own `dashboard.py` routes consume for reads. The
  new `Event.guest_headcount`/`outreach_outcome_note`/`outreach_apparatus_ids`/
  `outreach_materials`/`outreach_photos` columns and their migration belong to
  that feature's own scope.

### Still flagged — every open item re-checked against current code, not the doc

- **LBL-29-2 (LOW/policy)** — `list_label_printers` still carries only
  `get_current_user`; `labels.py` is byte-identical to pass 15. Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()` still has no
  count cap of its own. Unchanged.
- **RPT-5c / RPT-6 / RPT-7** — `reports_service.py` carries a real diff this
  pass (see above), but neither touches `_generate_inventory_status` or
  `_generate_apparatus_status`; both re-grepped directly and are still
  present verbatim. Unchanged.
- **DASH-2 (LOW)** — `grep -rn "dashboardService\.getStats" frontend/src/` —
  0 hits, re-checked this pass. Still zero callers.

### Completion gate (Pass 16)

| Check                                                                                                                                                                                                                                                                                                                                                                                      | Result                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, both the sandbox's `python3.13` and bare `python3` interpreters — CLAUDE.md's "two Python interpreters" trap)                                                                                                                                                                                                                              | ✅ 0 violations, both interpreters                                                                                            |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, both interpreters)                                                                                                                                                                                                                                                                                                                 | ✅ clean, both interpreters                                                                                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, both interpreters)                                                                                                                                                                                                                                                                                                              | ✅ clean, both interpreters                                                                                                   |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                       | ❌ FAILED — two forked heads, pre-existing on `main`, already owned by open PR #4549 (not fixed here; see "Also found" above) |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                                                                                                       | ✅ up to date                                                                                                                 |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                          | ✅ 329 routes, 0 errors, 0 warnings                                                                                           |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation or meeting or minutes or outreach or community_engagement or leave"` (after locally borrowing #4549's single merge revision to build the test database, then removing it before this commit) | ✅ 4863 passed, 1 pre-existing skip (`pywebpush`)                                                                             |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                         | ✅ 0 errors                                                                                                                   |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                              | ✅ 0 errors/warnings                                                                                                          |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx`                                                                                                  | ✅ 438 passed (33 files)                                                                                                      |

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Pass 17 (2026-11-25) — watchdog pickup, real delta (Hours by Position report, Outreach Impact CRR/feedback/goals additions), 0 fixed, 0 new findings; `evaluations.py` growth (34→49 routes) recorded for the next absorbing pass

**Step 0/1.** `list_pull_requests` (state `open`) returned zero PRs with a
`claude/security-review-*` head. PR #4705 (Feature 28, Security, audit & IP,
pass 15) had already merged (`264bf154c`), and row 29 (Reports & analytics)
was confirmed the next `⬜` row on a freshly fetched `main`.

**Baseline:** pass 16's own commit, `cd811e934`. `analytics.py`,
`platform_analytics.py`, `labels.py`, `label_service.py`,
`label_printer_service.py`, `dashboard_widget_service.py`,
`attendance_dashboard_service.py`'s own voting-eligibility change, `report_export.py`'s
provenance plumbing and `schemas/reports.py`'s `signature_lines` flag are all
pass-16 work, already reviewed — confirmed byte-identical to pass 16's own
head where named, not re-read.

**Real delta, diffed file by file against that baseline:**

- **`reports_service.py` (+147, new `position_hours` report).** A new
  "Hours by Position" report (owner decisions, 2026-11-24) showing each
  member's credited shift hours/shifts/calls by seat, sourced from
  `SchedulingService.get_department_position_totals` (the same query the
  member's own My Hours screen uses, Pitfall #29) plus
  `ExternalShiftHoursService.counted_totals_by_user` for time credited on
  another department's apparatus. Both are called with the route's own
  `organization_id` (never client-supplied) and both underlying queries
  filter `Shift.organization_id`/`ExternalShiftHours.organization_id`
  directly — read in full, not assumed. The member-name query is scoped
  `User.organization_id == str(organization_id)`. Registered in
  `saved_report_schedule.py`'s `PII_REPORT_PERMISSIONS` map as
  `"position_hours": "scheduling.report"`, the same shape `admin_hours`
  already uses, with a comment stating why: it shows one member's hours to
  another. `_enforce_report_pii_permission` gates all five existing report
  call sites (`generate`, `export`, `saved` create/update, scheduled run),
  so this is wired the same way as every other PII report type, not a new
  pattern. **No finding.**
- **`dashboard.py`/`community_engagement_service.py` (+81/+79, Outreach
  Impact additions).** Three new pieces of the `GET /community-engagement`
  response (no new route; the schema and service both grew to feed the
  existing, already-gated `events.manage` route):
  - **CRR impact** (`CrrImpactService.breakdown`, new file, read in full):
    activity counts by type/tag/ZIP for the period, against the previous
    one. Every query (`_activities`, `_catalogue`'s types/measures/tags)
    filters `organization_id` directly — four separate queries, four
    separate filters, confirmed by grep per query, not assumed from the
    first one.
  - **Feedback ratings** (`OutreachFeedbackService.rating_totals`/
    `configured`): `rating_totals` filters
    `EventRequestFeedback.organization_id`; `configured` resolves the
    org's own feedback form via `_form(str(organization.id), ...)`, never a
    client-supplied form id.
  - **Outreach goals** (`OutreachGoalService.progress`/`window_totals`):
    every query (`_organization`, `_get`, `_measure`, `progress`'s own
    reads) filters `organization_id`; `window_totals` reuses
    `CommunityEngagementService._held_events`/`_totals` so a goal's
    "people reached" figure cannot drift from the report's own number
    beside it (Pitfall #29, by design per the method's own docstring).

  All three are called from `report()` with the `organization_id` already
  resolved at the top of that method from the route's `current_user` — none
  takes a client-supplied org id. **No finding.**

- **`reports.py`/`report_export.py`/`schemas/reports.py` (+12/+6/+3) —
  pure plumbing for the two service additions above** (the new report-type
  dispatch entry, the export schema's `signature_lines` already seen at
  pass 16 for a different purpose, nothing export-specific new here beyond
  what pass 16 already verified). No route count change: AST
  re-enumeration below is still 38.

### Route inventory — re-enumerated by AST from source, 38 routes, unchanged from pass 16

8 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`) + 14
(`dashboard.py`) + 12 (`labels.py`) = **38**. No new route this pass — the
new report type dispatches through the existing `POST /reports/generate`/
`/export`/saved-report routes, and the Outreach Impact additions extend the
existing `GET /dashboard/community-engagement` response.

### Verified good ✅ (no findings; this pass's own checks)

- **`position_hours`'s PII gate is wired identically to every other
  PII-bearing report type** — `PII_REPORT_PERMISSIONS["position_hours"] =
"scheduling.report"`, checked at all five call sites via the shared
  `_enforce_report_pii_permission`/scheduled-sender path, same mechanism
  pass 14 verified for `admin_hours`.
- **Every new aggregate this pass (CRR, feedback, goals, position hours)
  is reached only through a server-resolved `organization_id`** — traced
  each call chain from the route handler (`current_user.organization_id`)
  down to the SQL `WHERE`, not inferred from the function signature alone.
- **`window_totals`'s reuse of the report's own totals function (Pitfall
  #29)** closes the exact class of drift this file's own Pass 15 fixed
  (RPT6-29-5/6) for a different pair of screens — a goal's figure and the
  report's figure for the same window cannot disagree, because they are
  the same call.
- **No new banned pattern in this pass's frontend delta**
  (`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
  `document.write`, `eval(`, bare `toHaveBeenCalledWith()`) — grepped
  across the full frontend diff against the pass-16 baseline, zero hits.

### Cross-feature, found while tracing this pass's own frontend — not this feature's scope, recorded for the owning pass

- **`evaluations.py` (member performance evaluations) has grown from the
  34 routes SEC-00 counted at its pass-16 sweep to 49 today.** This
  feature's own Evaluations UI (routed under `/reports/evaluations/*`, so
  in scope for Reports & analytics' frontend) now calls six routes that
  did not exist at that count: `GET /periods/{id}/reassign-options`,
  `GET /periods/{id}/reassign-preview`, `POST /periods/{id}/reassign`
  (`evaluations.manage`, the mutating one also `require_stepup`),
  `GET /grade-spread`, `GET /export-pdfs` (`evaluations.view_all`, the PDF
  export also step-up) and `GET /{evaluation_id}/history`
  (`evaluations.view_all`). Checked these six specifically — correct
  permission decorator, `current_user.organization_id` passed into the
  service layer rather than a client-supplied id, matching the module's
  own docstring — but this is a light check of the six routes this
  feature's frontend reaches, not a seven-dimension pass over the other
  ~9 new routes or the module as a whole. Recorded in `PROGRESS.md`'s "New
  modules with no rotation row yet" paragraph so the Feature 17 fold-in
  (or a fresh SEC-00 sweep) picks up where this pass left off, rather than
  the module going another lap unreviewed.
- Standing flagged items (LBL-29-2, LBL-29-4, DASH-2, RPT-5c/6/7) all
  re-checked against this pass's byte-identical `labels.py`/`analytics.py`/
  `platform_analytics.py`/`reports_service.py`'s untouched report
  generators — unchanged.

### Completion gate (Pass 17)

| Check                                                                                                                                                                                                                                                                                     | Result                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                                                                                                           | ✅ 0 violations                                                          |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                                                                                   | ✅ clean                                                                 |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                                                                                                | ✅ clean                                                                 |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                      | ✅ 844 revisions, single head `e9cf8ab7e4e4`                             |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                      | ✅ up to date                                                            |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                         | ✅ 344 routes, 0 errors, 0 warnings                                      |
| `pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation or meeting or minutes or outreach or community_engagement or leave or crr"`                 | ✅ 5227 passed, 1 pre-existing skip (`py_vapid`), up from pass 16's 4863 |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                        | ✅ 0 errors                                                              |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                             | ✅ 0 errors/warnings                                                     |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx` | ✅ 470 passed (36 files), up from pass 16's 438/33                       |

### Addendum (same pass, tending commit) — `crr.py`/`outreach_goals.py`'s own 17+4 routes, not reviewed above

The section above reviewed only what `dashboard.py`/`community_engagement_service.py`
read from the CRR/Outreach Goals services (`CrrImpactService.breakdown`,
`OutreachGoalService.progress`/`window_totals`) — all org-scoped reads with
no new route. It did not review the two new standalone resource files these
services sit beside: `api/v1/endpoints/crr.py` (622 L, 17 routes) and
`api/v1/endpoints/outreach_goals.py` (172 L, 4 routes), both added after
pass 16's baseline (first commit `ac916ece5`, 2026-11-22), named in no
feature doc, and left as un-flagged as `evaluations.py` was flagged above.
Closed here rather than left for a future lap, since both feed this
feature's own `dashboard.py` directly and have an obvious home in row 29.

**Route inventory, this addendum: 59 routes total (38 above + 17 + 4).**
`crr.py`'s 17: catalogue/settings writes gated `events.manage`
(`GET /catalogue`, `POST`/`PATCH`/`DELETE /activity-types`,
`PUT /activity-types/{id}/tags`, `POST /activity-types/{id}/measures`,
`PATCH /measures/{id}`, `POST`/`PATCH /tags`, `PUT /settings`); activity
CRUD + form options + ZIP lookup gated `crr.record OR events.manage`
(`GET /form-options`, `GET`/`POST /activities`, `GET`/`PATCH`/
`DELETE /activities/{id}`, `GET /zip-lookup/{zip}`). `outreach_goals.py`'s
4 (`GET`/`POST /outreach-goals`, `PATCH`/`DELETE /outreach-goals/{id}`) are
all `events.manage`. Every one of the 21 carries a
`Depends(require_permission(...))` — zero unauthenticated routes; confirmed
by AST walk, not spot-checked.

**Resident-contact disclosure is a data-layer gate, not a route gate, and
it is correctly implemented.** All four activity routes that can surface
resident details require only `crr.record OR events.manage`; the actual
fields (`street_address`, `resident_name`, `resident_phone`,
`resident_email`, `notes`) are nulled out in `crr.py`'s `_row()` builder
unless the caller additionally holds `crr.view_contact` (checklist §5 —
nothing over-serializes past the route's own gate). `has_resident_details`/
`resident_details_cleared` booleans are visible to every holder of record
access, never the values. `update_activity` separately 403s a `notes`
change from a caller without `crr.view_contact`, and the service layer
(`CrrActivityService.update`) refuses re-adding resident details to an
activity whose details were already cleared by retention.

**XC-3 (every by-id query org-scoped), traced method by method, not
assumed:** `CrrCatalogueService._type`/`update_measure`/`update_tag` (the
three id-bearing mutations not already covered by the type-level `_type`
helper) and `CrrActivityService.get`/`update`/`delete` all filter
`organization_id` in the same `select()`/`scalar()` call as the id.
`_editable` (the endpoint-layer ownership check for update/delete) resolves
the activity through `CrrActivityService.get`, so it inherits that scoping
rather than re-querying.

**XC-1 (every client-supplied FK validated in-org before storage), per
call site:** `CrrCatalogueService.update_type`'s `admin_hours_category_id`
(must be an active category in-org), `set_type_tags`'s `tag_ids` (must all
resolve in-org, `found != wanted` raises); `CrrActivityService._tags`'s
`tag_ids`, `_members`'s member ids (filtered to
`ACTIVE_ACCOUNT_STATUSES`, in-org), `create`'s `event_id` (validated
through `is_outreach_event`, the same helper the already-reviewed outreach-
closeout path uses — Pitfall #29, not re-derived); `OutreachGoalService.create`'s
`measure_id` (`_measure`: must exist, in-org).

**Encryption, audit and retention (resident PII, Checklist §5 and HIPAA
patterns):** `street_address`/`resident_name`/`resident_phone`/
`resident_email`/`notes` on `CrrActivity` are all `EncryptedText`
(`models/crr.py:244-248`). Disclosure is audited by activity id only, never
by value, and only when `crr.view_contact` is held and something was
actually shown (`_audit_details_read`) — Pitfall #33. The retention promise
(`resident_details_retention_months`, default 24) is wired, not merely
stored (Pitfall #19): `CrrActivityService.clear_expired_resident_details`
is registered in `scheduled_tasks.py`'s `TASK_RUNNERS` dict under
`crr_resident_details_retention`, commits per organization so one
department's failure can't block another's sweep, and only clears rows
that still hold something and have not been cleared before — a second run
clears nothing further (Pitfall #36; `test_crr_activities.py` already
calls the runner directly as a guard). `retention_months()` degrades a
missing/malformed stored value to the 24-month default rather than "keep
forever" (Pitfall #19), and `set_retention_months` uses
`copy.deepcopy(org.settings)` before mutating (Pitfall #12). This task's own
registration/cadence as a _scheduled task_ is Feature 31's (Scheduled
tasks, still `⬜`) to review in full — only that this feature's own reader
exists and is reachable was in scope here.

**Schema & migration notes.** `20261122_1428_89c0b481fe55` (4 catalogue
tables) and `20261122_1613_5c2e8a417d90` (4 activity tables + the
`admin_hours_category_id`/`source_crr_activity_id` columns + the seeded
grants) both guard every `create_table`/`add_column` on `create_all`
(Pitfall #26, `_has_table`/equivalent checks). `20261124_0100_1735810be510`
(`outreach_goals` table) does the same. Every `ondelete="SET NULL"` column
is `nullable=True` (Pitfall #2): `CrrActivityType.admin_hours_category_id`,
`CrrActivity.event_id`, `CrrActivity.recorded_by`,
`OutreachGoal.created_by` — checked against both the models and the
migrations, not just one. The seeded-grant migration
(`5c2e8a417d90`) follows Pitfall #23 exactly: `crr.record`/
`crr.view_contact` are granted to specific frozen system-position slugs
plus one evidence-based grant (`crr.record` to any system position already
holding `events.manage`/`events.*`), frozen at this revision rather than
read from the live registry, and a department's own custom positions are
left untouched.

**`zip_lookup.py` is safe by construction**: the ZIP is regex-validated to
five digits before any lookup, the bundled GeoNames JSON is read once from
a fixed path via `lru_cache`, and no network call or user-controlled path
is involved — the module docstring's "no resident ZIP code leaves the
server" claim holds.

**Checklist §6 (abuse resistance):** `CrrImpactService._activities` and
`CrrCatalogueService`/`CrrActivityService`'s own list reads are all
org-scoped but otherwise unbounded over a date range the caller doesn't
control tightly (the dashboard period, or `list_activities`'s own
`limit`/`offset`, capped 1-200 at the route). Consistent with this
dashboard's existing aggregation pattern elsewhere in `reports_service.py`/
`community_engagement_service.py` (not a new class of risk this pass
introduces) — not a new finding.

**Frontend, this addendum's own files** (`pages/crr/`,
`pages/events-settings/CrrCatalogueSection.tsx`,
`pages/events-settings/OutreachGoalsSettings.tsx`, `services/crrServices.ts`,
`services/outreachGoalServices.ts`, `types/crr.ts`): swept for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, a bare
`toHaveBeenCalledWith()`, the banned locale-method/`date-fns` imports, and
`localStorage.setItem` — zero hits. `/events/crr-activities` (the
`CrrActivitiesPage` route) is registered in all three registries
(`APPLICATION_PAGES.md:333-339`, `testingRegistry.ts:385`,
`e2e/mobile-route-inventory.ts:299` — Pitfall #30a) and
`check_route_permissions.py --strict` passes at 344 routes, 0 errors/
warnings. `/crr/` is already in frontend's `UNCACHEABLE_PREFIXES`
(`apiCache.ts:111`) — the PII cache exclusion this feature's data needed
was added by the same change that added the data.

**Correctly out of scope, same rollout, owned elsewhere (read for risk
only, not re-reviewed):** `components/event-detail/EventCrrActivitiesCard.tsx`
and `events.py`'s `crr_recording_offered` helper (`events.py:3314`) are
Events & requests' (Feature 16, ✅) own surface — it reuses this feature's
own `crr.record`/`events.manage` gate and `is_outreach_event` rather than
re-deriving it (Pitfall #29).
`modules/scheduling/components/OutreachCreditCard.tsx`/`OutreachRoleSignup.tsx`/
`OutreachTag.tsx` and `pages/scheduling/board/OutreachDayCard.tsx` are
Scheduling's (Feature 15, ✅) own display of outreach credit; no new
backend calls.

**Nit, not a security finding:** `CrrActivityService._credit_hours` calls
`AdminHoursService._determine_post_clockout_status`, a leading-underscore
method on another service class. No org/permission boundary crossed —
pure encapsulation smell, worth a follow-up to make it a `@staticmethod`
export or give it a public name. Not fixed here.

**0 findings.** `crr.py`/`outreach_goals.py` and their four service/model
files are added to this feature's declared scope in `PROGRESS.md` going
forward, so the next pass on Reports & analytics re-diffs them rather than
rediscovering them as unclaimed.

**Completion gate, this addendum:** `flake8==7.4.1`/`black==26.10.1 --check`/
`isort==9.0.2 --check-only` on `app/ tests/ alembic/` — clean.
`python3.13 scripts/validate_migrations.py --strict` — 844 revisions,
single head `e9cf8ab7e4e4`. `python3.13 scripts/generate_schema_docs.py
--check` — up to date. `check_route_permissions.py --strict` — 344 routes,
0 errors/warnings. `python3.13 -m pytest tests/ -q -k "crr or
outreach_goal or community_engagement or reports or dashboard or label or
analytics or position_hours"` — 1259 passed, 1 pre-existing skip
(`py_vapid`). `cd frontend && npm run typecheck` — 0 errors.
`cd frontend && npm run lint` — 0 errors, 0 warnings. `npx vitest run`
(reports module, dashboard/analytics/platform-analytics/labels pages,
community-engagement, crr, events-settings CRR/goals sections,
outreach-overview, `EventCrrActivitiesCard`) — 595 passed (50 files).

## Pass 18 (2026-11-30) — watchdog pickup, real delta (CRR repeat-visit lookup, a new standalone Youth Firesetter module feeding this feature's own dashboard), 0 fixed, 0 new findings

**Step 0/1.** No `claude/security-review-*` PR was open. PR #4819 (Feature 28,
Security/audit/IP, pass 16) had already merged; row 29 (Reports & analytics)
was confirmed the next `⬜` row on a freshly fetched `main`.

**Baseline:** pass 17's own squash merge, `fd57d95fb`. Every file this pass
diffs against that commit, not against the working tree's starting point.

**Route inventory — re-enumerated by AST from source, not trusted from the
header:** 8 (`reports.py`) + 3 (`analytics.py`) + 1 (`platform_analytics.py`)

- 14 (`dashboard.py`) + 12 (`labels.py`) + 18 (`crr.py`, +1) + 4
  (`outreach_goals.py`) + 10 (`youth_firesetter.py`, new file) = **70**, up
  from pass 17's 59. The two deltas below account for all 11 new routes.

**Real delta, diffed file by file against that baseline:**

- **`crr.py`/`crr_activity_service.py` (+81/+195) — `POST /repeat-visits`.**
  A new route, gated `crr.view_contact` (not the weaker `crr.record OR
events.manage` the other activity routes carry), because the docstring's
  own reasoning holds: that an address is already in the records is itself
  resident information. Read `CrrActivityService.repeat_visits`/
  `_visits_at`/`earlier_visit_counts` in full: every address lookup filters
  `CrrActivity.organization_id == org_id` before any address comparison, and
  the comparison itself (`address_key`, `app/utils/address_match.py`) is
  pure Python matching on a ZIP+street tuple after the stored field is
  decrypted in-process — never pushed into SQL as a `LIKE`, so Pitfall #25
  does not apply here. A match is audited by activity id only
  (`crr.repeat_visit_lookup`), never the address, consistent with
  `_audit_details_read`'s existing shape. The query is sent as a POST body
  (`CrrRepeatVisitQuery`) specifically so the address stays out of URLs and
  access logs — stated in both the schema's and the frontend service's own
  comments. The existing `_row`/`_rows` builders were reworked so
  `earlier_visits` is attached only when `_can_view_contact(user)` is true,
  matching every other resident field's gating. The frontend
  (`CrrActivityDialog.tsx`) calls it on blur, not per keystroke, gates the
  call client-side on `can_view_contact` too (defense in depth, not the
  control), and uses a ticket counter to drop a stale response rather than
  letting a slow request overwrite a since-changed field. **No finding.**
- **A new standalone module, `youth_firesetter.py`/`youth_firesetter_service.py`/
  `models/youth_firesetter.py` (new files, 11 commits since the baseline,
  first `9eb3b7c66f`), not named in this feature's declared scope but feeding
  this feature's own dashboard directly** (`community_engagement_service.py`'s
  `_youth_firesetter` method, below) **— reviewed in full for the same reason
  pass 17 folded in `crr.py`/`outreach_goals.py`.** Owner decisions,
  2026-11-29: a minimal juvenile-firesetter-intervention case (child's first
  name and age only, never a surname or birth date, a guardian's contact,
  sessions, where referred on, and an outcome code), gated end-to-end on its
  own permission rather than reusing CRR's, because the records concern
  minors.
  - **All 10 routes** carry `Depends(require_permission("youth_firesetter.manage"))`
    with no OR-alternative — confirmed by reading every decorator, not by
    the route count alone. No route takes a client-supplied organization id;
    every one resolves `org_id = str(current_user.organization_id)` from the
    dependency.
  - **XC-3, by method:** `_base_query`, `get`, `list_cases`'s count and page
    query, `member_names`, `form_options`'s member list, `counts`'s three
    aggregate queries, and `add_session`'s `delivered_by` lookup all filter
    `organization_id` in the same query as the id or the aggregate. `update`/
    `delete`/`add_session`/`delete_session` all resolve the case through
    `self.get(org_id, case_id)` first, inheriting that scoping rather than a
    second unscoped query.
  - **XC-1:** the only client-supplied FK is `add_session`'s `delivered_by`,
    validated against `User.organization_id == org_id` and
    `ACTIVE_ACCOUNT_STATUSES`/`deleted_at.is_(None)` before being stored.
  - **Pitfall #1/retention correctness:** `update`/`add_session`/
    `delete_session` all refuse a write once `details_cleared_at` is set,
    so a case the retention sweep already cleared cannot have identifying
    text written back into it — the same shape `crr_activity_service.py`'s
    `update` enforces for the same reason, added in this same commit window.
  - **Encryption (Pitfall-adjacent):** `child_first_name`, `guardian_name`,
    `guardian_phone`, `guardian_email` and `notes` are all `EncryptedText`
    (`models/youth_firesetter.py:93-100`) — checked against the model, not
    assumed from the module docstring.
  - **Pitfall #2:** both `ondelete="SET NULL"` columns
    (`YouthFiresetterCase.created_by`, `YouthFiresetterSession.delivered_by`)
    are `nullable=True`, in both the model and the migration.
  - **Pitfall #26:** the migration guards both `create_table`s on
    `_has_table`.
  - **Pitfall #23 (seeded grant):** `20261129_1500_7e4b1c9d2a63` grants
    `youth_firesetter.manage` only to stored `fire_chief` positions (frozen
    slug set, not read from the live registry) and seeds a new
    `youth_firesetter_interventionist` office, unassigned, for every
    organization lacking the slug — a department's own custom positions are
    untouched either way. Downgrade revokes from every stored position
    (none could hold a permission that did not exist before this revision)
    and deletes the seeded position only where nobody holds it.
  - **Pitfall #19/#36 (the retention promise is wired, not merely stored):**
    `YouthFiresetterService.clear_expired_details` is registered in
    `scheduled_tasks.py`'s `TASK_RUNNERS`/`TASK_INTERVALS_SECONDS` as
    `youth_firesetter_retention` (daily), commits per organization, and
    clears only cases that still hold an identifying field and have not
    already been stamped — a second run clears nothing further.
    `retention_months()` degrades a missing/malformed stored value to the
    24-month default rather than "keep forever," and `set_retention_months`
    uses `copy.deepcopy(org.settings)` (Pitfall #12).
  - **Reporting is counts only, and reaches this feature's own dashboard
    without a second, narrower permission gate — confirmed as the stated
    design, not an oversight.** `community_engagement_service.py`'s
    `_youth_firesetter` (new method, feeding `CommunityEngagement.youth_firesetter`
    in the `GET /dashboard/community-engagement` response, gated only
    `events.manage`) calls `YouthFiresetterService.counts`, which returns
    three integers (referrals, sessions, closed) for a date window and
    touches none of the five encrypted/identifying columns — read in full to
    confirm no identifying field is selected. So a caller who holds
    `events.manage` but not `youth_firesetter.manage` can see that, say, two
    referrals happened this month, but nothing about which child. The
    commit message states this as the owner's own decision ("Outreach
    Impact gains youth_firesetter counts") and the module's own docstring
    repeats it ("Reporting is counts only"), so this is the documented
    design rather than a finding — recorded here, as `LBL-29-2`-style
    deliberate-exposure items are, so a later pass does not have to
    re-derive whether it was intentional.
  - **No frontend yet** ("The screen follows in a separate change," per the
    commit message) — no new route to check against Pitfall #30a, and
    nothing to sweep for banned frontend patterns this pass.
  - **0 findings.** `youth_firesetter.py`/`youth_firesetter_service.py`/
    `models/youth_firesetter.py`/`schemas/youth_firesetter.py` are added to
    this feature's declared scope in `PROGRESS.md` going forward, the same
    way pass 17 added `crr.py`/`outreach_goals.py`, so the next pass re-diffs
    them rather than rediscovering them as unclaimed.
- **`dashboard.py`/`community_engagement_service.py`, remainder of the
  +136/+91 (outreach-feedback-by-type, the export's per-row feedback columns,
  the outreach request-linking tie-break, the public-event query refactor
  through `outreach_event_clause`) and `reports_service.py` (+60, inventory
  available-quantity fix, status/soft-delete filters, filter-shape
  hardening), `crr_catalogue_service.py` (+38), `crr_impact_service.py`
  (+12, `load_only` so a resident field is never even decrypted for the
  impact report) and `outreach_goal_service.py` (+19) — all correctness
  fixes from a sibling review track (app-review B16 pass 6,
  `17e7f87d46`) and small CRR/outreach-goals refinements (retired-tag/
  -measure handling, a duplicate-goal race guarded with a savepoint). Read
  each diff in full against the checklist rather than assumed clean because
  another track touched it: every query already named above still filters
  `organization_id`, nothing weakens a permission gate, and
  `crr_impact_service.py`'s own change _narrows_ what a report decrypts.
  **No finding.**

### Verified good ✅ (no findings; this pass's own checks)

- **The dashboard's unconditional inclusion of youth-firesetter counts behind
  `events.manage` matches the owner's own stated decision** (see above) —
  not re-flagged as a gap, since the design is documented and the data
  disclosed is a count, never an identifying field.
- **`platform_analytics.py` re-confirmed, byte-identical to pass 17**: all 16
  aggregate queries still filter `organization_id` under `settings.manage`;
  despite its name, it is a single-organization report (consistent with
  CLAUDE.md's one-department-per-installation policy), not a cross-tenant
  superadmin view, so an org-level permission is the correct gate rather
  than a missing superadmin check.
- **CSV export still routes through `SafeCsvWriter`**
  (`report_export.py:28,69`) — re-grepped for a bare `csv.writer` across
  `reports.py`/`labels.py`/`reports_service.py`/`report_export.py`, zero hits.
- **No new banned frontend pattern** (`window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, `document.write`, `eval(`, the banned locale
  methods/`date-fns` imports, a bare `toHaveBeenCalledWith()`) across every
  file this pass's `git diff --name-only` against the baseline touched —
  grepped directly, zero hits.
- **`check_route_permissions.py --strict`**: 347 routes (up from 344 at pass
  17 — +1 CRR route, the frontend-less `youth_firesetter.py` routes do not
  register in `APPLICATION_PAGES.md` since there is no page yet), 0 errors,
  0 warnings.

### Still flagged, re-confirmed unchanged (no new information, not re-applied)

Same five standing items as pass 17 — `RPT2-29-2`, `LBL-29-2`, `LBL-29-4`,
`RPT-5c`/`RPT-6`/`RPT-7`, `DASH-2`, `RPT5-29-1`/`RPT5-29-5` — re-checked
against this pass's byte-identical (where not named in the real-delta list
above) `labels.py`/`analytics.py`/`reports_service.py`'s untouched
generators. Unchanged; not re-quoted here, see pass 17's own section above.

### Completion gate (Pass 18)

| Check                                                                                                                                                                                                                                                                                                       | Result                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                                                                                                                             | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                                                                                                     | ✅ clean (3614 files unchanged)                  |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                                                                                                                  | ✅ clean                                         |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                        | ✅ 852 revisions, single head `d2f6a8c4e1b7`     |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                        | ✅ up to date                                    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                           | ✅ 347 routes, 0 errors, 0 warnings              |
| `python3.13 -m pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation or meeting or minutes or outreach or community_engagement or leave or crr or youth_firesetter"` | ✅ 5403 passed, 1 pre-existing skip (`py_vapid`) |
| `python3.13 -m pytest tests/test_youth_firesetter.py tests/test_youth_firesetter_grants.py tests/test_crr_activities.py` (direct, new-module focus)                                                                                                                                                         | ✅ 73 passed                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                          | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                               | ✅ 0 errors/warnings                             |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx src/pages/crr`     | ✅ 534 passed (43 files)                         |

**0 fixed, 0 new findings.** The two real deltas (CRR repeat-visit lookup,
and the new Youth Firesetter module folded into scope) were both reviewed in
full and are clean. All six previously-standing flagged items remain open,
unchanged, carried into the next pass.

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26 unauth
bootstrap routes).

## Pass 19 (2026-12-04) — watchdog pickup, real delta (Pitfall #32 population fix; first review of the Youth Firesetter frontend screen, which landed before pass 18's own commit but after the code pass 18 actually read); corrects a two-pass documentation regression (RPT2-29-2 and RPT5-29-1/RPT5-29-5 were re-flagged as open at pass 18 with no new evidence — both remain fixed); 0 fixed in this feature's own code, 0 new security findings

**Step 0/1.** `gh api repos/thegspiro/the-logbook/pulls?state=open` returned
zero PRs with a `claude/security-review-` head branch. PR #4906 (Feature 28,
Security, audit & IP, pass 17) had already merged as `4dcf321e3`; row 29
(Reports & analytics) was confirmed the next `⬜` row in `PROGRESS.md`'s
rotation table on a freshly fetched `main`
(`grep -n "^| 2[0-9]" docs/security-review/PROGRESS.md`).

**Baseline:** pass 18's own security commit, `183ad53cb` (PR #4821's merge).
Every scope file this pass diffs against that commit specifically, not
against the working tree's starting point.

### Route inventory — re-enumerated by AST from source, 70 routes, unchanged from pass 18

A standalone script (`ast.walk` over each endpoint file, resolving every
`require_permission(...)`/`require_all_permissions`/`require_role`/
`require_stepup`/`get_current_user`/`get_current_active_user` call reachable
from each handler's `Depends(...)` defaults, including a starred tuple
constant such as `crr.py`'s `_RECORD = ("crr.record", "events.manage")`)
counted every `@router.<verb>(...)`-decorated function across all eight
declared endpoint files: 8 (`reports.py`) + 3 (`analytics.py`) + 1
(`platform_analytics.py`) + 14 (`dashboard.py`) + 12 (`labels.py`) + 18
(`crr.py`) + 4 (`outreach_goals.py`) + 10 (`youth_firesetter.py`) = **70**,
identical to pass 18. Every one of the 70 carries a recognized auth
dependency — the nine on `dashboard.py` and six on `labels.py` the script
first reported as "no auth dependency found" were a detector gap (it did not
recognize `get_current_active_user`, only `get_current_user`), not a real
gap; each was individually re-confirmed by direct read to carry
`get_current_active_user`/`get_current_user`. No route added, removed, or
re-gated.

### Real delta, diffed file by file against that baseline

- **`0a24301b6` ("grade current members in Training Summary, Training
  Progress and platform analytics", app-review B16 pass 7) —
  `platform_analytics.py` (+7/-1) and `reports_service.py` (+10/-12), the
  only two backend files in this feature's declared scope with any diff
  since `183ad53cb`.** Three sibling-track correctness fixes, each with a
  test that was red on the unfixed code (Pitfall #37, stated in the commit
  message):
  - **RPT2-52 — `platform_analytics.py`'s four user-adoption counts
    (`total_users`/`active_users`/`new_users_last_30`/the daily-trend query)
    now add `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`** alongside the
    existing `organization_id`/`deleted_at` filters (CLAUDE.md Pitfall #32:
    a retired, dropped or archived account is not a member who has yet to
    adopt the platform). Read the route in full
    (`platform_analytics.py:88-250`): the single route is still gated
    `Depends(require_permission("settings.manage"))`
    (`platform_analytics.py:91`), `org_id` is still read once from
    `current_user.organization_id` (`:99`) and never from client input, and
    every one of the four adoption queries plus all eight module-usage
    queries (`Event`/`TrainingRecord`/`Shift`/`InventoryItem`/`Meeting`/
    `Election`/`Document`/`FormSubmission`) still filters on that same
    `org_id` — re-confirmed directly, not assumed from pass 17/18's prior
    description. **This is the exact file the orchestrating session's own
    brief called out for this pass** ("confirm it's gated to a
    platform-admin-only permission... not a cross-tenant superadmin view");
    byte-for-byte the same conclusion pass 17 and pass 18 already reached
    still holds after this fix: despite its name, `platform_analytics.py`
    is a single-organization report, consistent with CLAUDE.md's
    one-department-per-installation policy, gated on an org-level
    permission rather than missing a superadmin check. **No finding.**
  - **RPT2-50 — `_generate_training_summary`'s `requirement_breakdown`
    population** (`reports_service.py:472`) **no
    longer re-queries the database for every enrolled member; it filters
    the already-loaded, already-scoped `users` list** (org-scoped,
    `ACTIVE_ACCOUNT_STATUSES`-filtered, `compliance_exempt=False`,
    `deleted_at IS NULL` — `reports_service.py:342-353`) **down to the ones
    who are also enrolled**, rather than loading `User` rows by the
    enrollment's own `user_id` set with only `organization_id`/
    `deleted_at` filters. Both the old and new queries were already
    org-scoped (no tenant-isolation regression either way); the bug this
    closed was a dropped or exempt member's completed enrollment inflating
    the percentage Compliance Status leaves that member out of — a
    correctness fix, not an access-control one. **No finding.**
  - **RPT2-51 — `_generate_training_progress`'s status tally**
    (`reports_service.py:658-659`) **now skips an enrollment whose
    `user_id` is not in `member_map`** (the org-scoped, non-deleted member
    list already loaded nearby), instead of counting a soft-deleted
    member's enrollment as "Unknown" in every figure. Pure correctness
    (a soft-deleted member's row was already excluded from the member list
    rendered; only the aggregate counts were double-counting it against
    a label nobody could open); the by-id read remains org-scoped
    (`ProgramEnrollment.organization_id == str(organization_id)` at
    `:625`). **No finding.**

  All three are covered by new or extended tests red-before/green-after
  per the commit message (`test_platform_analytics_w78.py`,
  `test_training_progress_report_members.py`,
  `test_training_summary_program_progress.py`) — re-run below.

- **The Youth Firesetter frontend screen (`44036721e`, "Add the Youth
  Firesetter Cases screen", plus its same-day flake fix `d300dda96`) —
  reviewed here in full for the first time, despite being a technical
  ancestor of this pass's own baseline commit.** `git merge-base
--is-ancestor 44036721e 183ad53cb` is true: the screen's own commit
  (2026-11-30T02:35) landed on `main` before pass 18's security commit
  (2026-11-30T17:11), hours earlier the same day. But pass 18's own
  write-up says plainly, twice, that it did not review this screen ("No
  frontend yet... The screen follows in a separate change" /
  "nothing to sweep for banned frontend patterns this pass") — pass 18's
  review work was carried out against an earlier state of `main` than the
  commit it ultimately recorded, the same class of baseline/commit-timing
  gap CLAUDE.md's Pitfall #24 section describes for CI triggers, here
  showing up in a security review's own diff instead. `git diff --stat
183ad53cb HEAD -- frontend/src/pages/youth-firesetter/` shows only the
  5-line flake fix as "new since baseline," which would have let this
  screen go unreviewed by both pass 18 (explicitly) and pass 19 (by a
  literal baseline diff) had it not been checked directly against
  `PROGRESS.md`'s now-updated declared scope and the commit log. Reviewed
  in full:
  - **Route and registries (Pitfall #30a).** `/events/youth-firesetter` is
    wrapped in `<ProtectedRoute requiredPermission="youth_firesetter.manage">`
    (`frontend/src/modules/events/routes.tsx:146-150`) and present in all
    three registries: `APPLICATION_PAGES.md:343`,
    `testingRegistry.ts:391-394` (`permission:
'youth_firesetter.manage'`), `mobile-route-inventory.ts:305`.
    `check_route_permissions.py --strict` passes at 348 routes (up from
    347 at pass 18 — the +1 is this one frontend route; the backend's 10
    routes registered no page-level entries at pass 18 either, since there
    was no page).
  - **Permission gating is threaded consistently, client-side, everywhere
    the screen is reachable from** — the Events nav item
    (`eventsNavigation.ts:28`), the command palette entry
    (`CommandPalette.tsx:354`), the Events Administration hub's own tab
    gate (`eventsAdminTabs.ts:176`, `youth_firesetter:
'youth_firesetter.manage'`), and the Outreach Impact section's "Cases"
    link (`YouthFiresetterImpactSection.tsx:27-28`,
    `checkPermission('youth_firesetter.manage')`) — all client-side
    defense in depth atop the real, server-side gate on all 10 backend
    routes (confirmed unchanged, pass 18).
  - **Pitfall #1, both directions.** `caseForm.ts`'s `buildCreate` sends
    every optional text field as `value.trim() || undefined` (create); its
    `buildUpdate` sends the same fields through `blankToNull()` (update) —
    read both functions in full, no `??`, and every field the form owns is
    present on the update payload.
  - **Pitfall #16.** `YouthFiresetterCaseDialog.tsx` deletes through
    `useConfirm()` (`:14,53`); no `window.confirm`/`alert`/`prompt`
    anywhere in the tree (grepped directly).
  - **Pitfall #31.** The dialog is `<Modal ...>` with no
    `closeOnClickOutside` prop, so the (false) default applies — confirmed
    by reading the `<Modal` call site directly, not inferred.
  - **Transport and caching.** `youthFiresetterServices.ts` imports the
    shared `apiClient` (`withCredentials`, CSRF interceptor already
    wired), not a bespoke axios instance, and `/youth-firesetter/` is in
    `apiCache.ts`'s `UNCACHEABLE_PREFIXES` (`:114`, with a comment stating
    why — a child's first name/age and a guardian's contact are minors'
    PII).
  - **No banned pattern anywhere in this screen's five files**
    (`dangerouslySetInnerHTML`, `document.write`, `eval(`, the banned
    locale/`date-fns` imports, a bare `toHaveBeenCalledWith()`) — grepped
    directly, zero hits.
  - **The disclosure shape matches pass 18's own documented design,
    re-confirmed from the frontend side rather than only the backend's.**
    `CommunityEngagementTab`'s Outreach Impact shows youth-firesetter
    counts to any `events.manage` holder (the existing, weaker backend
    gate on `GET /dashboard/community-engagement`), but the "Cases" link
    to the actual records renders only for a `youth_firesetter.manage`
    holder — the same counts-visible/records-gated split pass 18 verified
    server-side, now confirmed client-side too.
  - **The CRR catalogue's own "coming soon" placeholder link is gated the
    same way.** `CrrCatalogueSection.tsx:59,476` (`events-settings`, part
    of the same commit) replaced its old "coming soon" text with a link to
    `/events/youth-firesetter`, shown only when
    `checkPermission('youth_firesetter.manage')` — read directly,
    consistent with every other entry point above.
  - **`d300dda96`'s own fix** (a `useEffect` sync on the retention-months
    input could overwrite a value the user had just typed, flagged by the
    fix's own commit message as a flaky-test cause) is a correctness/
    stability fix, not a security one — reviewed, no finding.
  - **0 findings.** `frontend/src/pages/youth-firesetter/` and
    `frontend/src/pages/community-engagement/YouthFiresetterImpactSection.tsx`/
    `youthFiresetterImpact.ts` are added to this feature's declared
    frontend scope in `PROGRESS.md` going forward.

- **`frontend/src/pages/AnalyticsDashboardPage.tsx` (+51/-14,
  `71df8d5b0`).** A UX/correctness refactor: a failed 10-second
  auto-refresh now keeps the figures already on screen and shows a
  dismissable "could not be refreshed" notice, rather than replacing a
  working dashboard with the generic error page; a per-scope
  (`eventId`) request-sequencing guard (`inFlightFor`/`requestSeq`/
  `loadedScope` refs) drops an out-of-order response. No new endpoint, no
  new field read, no change to `analyticsService`'s calls or their
  permission gate. **No finding.**
- **`modules/reports/pages/EvaluationsPage.tsx`/`ReportsPage.tsx`
  (small diffs, same commit).** A `role="alert"` added to two existing
  error banners and a "Try again" retry affordance for a failed
  officer-ranks load (bumping a `ranksAttempt` counter already in the
  effect's dependency array) — accessibility/UX only, no new request
  shape or gate. **No finding.**
- **`frontend/src/pages/Dashboard.tsx` (+5, one `<OnLeaveBadge>` render).**
  Events & requests' (Feature 16, ✅) own surface — an RSVP row now shows
  "On leave" instead of an RSVP prompt for a member on leave that day
  (owner decision 2026-12-01); no new backend call, no gating change.
  Correctly out of scope, read for risk only. **No finding.**
- **`frontend/src/services/apiClient.ts` (+1 import, +1 call,
  `98360492a`, "frontend-shared" app-review track B27) and new
  `utils/decodeBlobErrorBody.ts`.** The global axios client's response
  interceptor now decodes a same-origin JSON error body that arrived
  typed as a `Blob` (because the _request_ was made with
  `responseType: 'blob'`, as every CSV/PDF report export is) before any
  downstream reader — `toAppError`, the step-up/503 checks — looks at
  `error.response.data`. Read `decodeBlobErrorBody` in full: it only acts
  when `data instanceof Blob && data.type.includes('json')`, decodes with
  `data.text()` then `JSON.parse`, and silently leaves the Blob alone on
  a parse failure (an HTML proxy error page). No new trust boundary — it
  restores detail the server already sent to responses that were
  previously losing it. Cross-feature (not this rotation's own track),
  read for risk only, directly relevant to this feature's own report/
  label export error paths. **No finding.**

### Correction — RPT2-29-2 and RPT5-29-1/RPT5-29-5 were re-flagged as "still open" at pass 18 with no new evidence; both remain fixed since 2026-10-11 ✅ CORRECTED (RPT6-29-7, LOW, documentation/process)

**What:** pass 18's "Still flagged" section (above, this file) lists six
items as standing: `RPT2-29-2`, `LBL-29-2`, `LBL-29-4`, `RPT-5c`/`RPT-6`/
`RPT-7`, `DASH-2`, `RPT5-29-1`/`RPT5-29-5` — captioned "Same five standing
items as pass 17." Pass 17's own "Still flagged" and addendum sections name
only **four**: `LBL-29-2`, `LBL-29-4`, `RPT-5c`/`RPT-6`/`RPT-7`, `DASH-2`
(confirmed by reading pass 17's text directly, lines 1747-1758 and
1895-1898 of this file). `RPT2-29-2` and `RPT5-29-1`/`RPT5-29-5` do not
appear anywhere in pass 17's write-up, because both were already resolved
and correctly dropped — `RPT2-29-2` at pass 9 (2026-10-17, re-confirmed
"RESOLVED, not re-opened" at pass 11 and omitted from the standing list at
every pass from 11 through 17) and `RPT5-29-1`/`RPT5-29-5` at pass 11
itself (2026-10-24, `RPT6-29-2`'s own correction, also omitted from 11
through 17). Pass 18 reintroduced both without citing any regression, new
commit, or re-read of the source that would justify it.

**Re-verified directly against current source, not taken from either
doc:**

- `backend/app/api/v1/endpoints/reports.py:328` —
  `enforced=bool(r.is_scheduled)`, not the schema's bare default.
  `backend/app/services/scheduled_tasks.py`'s `TASK_RUNNERS` dict carries
  `"saved_report_delivery": run_saved_report_delivery`
  (`scheduled_tasks.py:9117`, `:7046-7054`), wired to
  `app/services/saved_report_schedule.py`'s `send_due_saved_reports`. Both
  files are byte-identical to this pass's own baseline (zero diff since
  pass 18) — this was never touched by anything in this pass's own real
  delta; it was simply mis-stated.
- `backend/app/services/reports_service.py:1771,1834` still carry the
  titles `"Training & Program Progress Summary"` and `"Program Requirement
Progress"` (the pass-11 relabeling), and `requirement_breakdown`'s
  population loop (`:472`, inside this pass's own
  Pitfall #32 diff above) still calls `requirement_applies_to_user`/
  `catch_up_deadline` per member/requirement — the pass-11 grandfathering
  fix, intact and in the exact function this pass's own real delta
  touched without regressing it.
- `docs/KNOWN_LIMITATIONS.md` was never wrong: its `RPT2-29-2` entry
  (line 8581) carries "✅ Resolved 2026-10-11" with the sender's full
  description, and its `RPT5-29-1` entry (line 8650) carries "✅ Resolved
  2026-10-11," reaffirmed 2026-11-14 for the leave-of-absence question.
  Both already match the source exactly as re-read above.

**Where:** this file's own pass-18 section (left unchanged, as the
historical record of what that pass wrote, per this rotation's own
precedent for `RPT6-29-2`); `reports.py:328`, `scheduled_tasks.py:9117`,
`saved_report_schedule.py`, `reports_service.py:472,1771,1834` (the
code proving both remain fixed); `docs/KNOWN_LIMITATIONS.md:8581,8650`
(already correct).

**Impact:** no security exposure of any kind, in either direction — this
is bookkeeping, not a regression. The risk is identical in shape to
`RPT6-29-2`'s own write-up at pass 11: a reader trusting this file's
"still flagged" list over the actual source would believe two resolved
items were open for a second time, for no reason traceable to any commit.

**Why this is the same root cause the skill's Step 3 already names, a
third time in this file.** `RPT6-29-1` (pass 9) and `RPT6-29-2` (pass 11)
both describe a pass carrying forward a prior pass's "still flagged" claim
without re-reading the cited lines. This is the same mechanism working in
reverse: a pass (18) added two items _back_ to the list that seven
consecutive prior passes (11 through 17) had each independently,
correctly, left out — most likely by re-deriving the list from an older
template or an earlier version of this file's own history rather than
from pass 17's actual text. The fix for both directions is the same one
this skill's Step 2/3 already states: re-verify against current source,
never against what a previous pass's prose claims, including when the
claim is "still open."

**Fix:** none needed in application code — both were already correct.
**Disposition: CORRECTED.** This pass's own "Still flagged" list below
carries only the four items pass 17 actually left open. No
`docs/KNOWN_LIMITATIONS.md` change needed (already accurate on both).

### Verified good ✅ (no findings; this pass's own checks)

- **`platform_analytics.py` re-confirmed, single-organization, gated
  `settings.manage`** (see the Pitfall #32 writeup above) — the specific
  concern the orchestrating session's brief named for this pass, checked
  directly against the file's current text rather than assumed from pass
  17/18's prior conclusion.
- **Every aggregate and count query in this feature's eight endpoint
  files remains org-scoped on every branch, including every count query
  that runs beside a paginated list** — re-walked `youth_firesetter.py`'s
  `list_cases` (count + page query, both filtering `organization_id`,
  unchanged since pass 18), `crr.py`'s `list_activities`
  (`CrrActivityService.list_activities`, `total` and the page both
  org-scoped, unchanged since pass 17), and `reports_service.py`'s own
  population queries touched by this pass's real delta (above) — none
  introduces or had an unscoped branch.
- **CSV export still routes through `SafeCsvWriter`**
  (`app/services/report_export.py:28,69`) — re-grepped for a bare
  `csv.writer`/`import csv` across `reports.py`, `labels.py`,
  `reports_service.py`, `report_export.py`, `crr.py`, `outreach_goals.py`,
  `youth_firesetter.py`: zero hits.
- **No new banned frontend pattern** (`window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, `document.write`, `eval(`, the banned
  locale-method/`date-fns` imports, a bare `toHaveBeenCalledWith()`)
  across every file this pass's `git diff --name-only` against the
  baseline touched, plus the Youth Firesetter screen reviewed above —
  grepped directly, zero hits.
- **`check_route_permissions.py --strict`**: 348 routes (up from 347 at
  pass 18 — the +1 is the Youth Firesetter frontend route reviewed
  above, which registered no page at pass 18 since there was no page
  yet), 0 errors, 0 warnings.
- **Cross-reference, not re-derived:** `SEC-00-cross-cutting-baseline.md`'s
  own pass 20 (2026-12-01) already read `crr_catalogue_defaults.py`,
  `crr_impact_service.py`, `outreach_goal_service.py` and `zip_lookup.py`
  in full as backing files this feature's row had not named by file —
  all four verified good there (org-scoped, no resident-PII fields
  touched directly by the impact aggregator, a client-supplied
  `measure_id` validated in-org). Not re-reviewed here; cited rather than
  duplicated.

### Still flagged, re-confirmed unchanged (no new information, not re-applied)

The four items pass 17 actually left open (not the six pass 18 mistakenly
carried — see the correction above):

- **LBL-29-2 (LOW/policy)** — `GET /label-printers` (`labels.py:318-331`)
  still carries only `get_current_user`, no permission string beyond
  authentication — a deliberate, documented design choice (LAN host/port/
  location only, no credentials), still org-scoped. `labels.py` has zero
  diff since pass 18. Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()` (the PDF path)
  still has no per-request count cap analogous to `print_labels`'s
  `MAX_LABELS_PER_JOB = 500`. `label_service.py` has zero diff since pass 18. Unchanged, flagged asymmetry.
- **RPT-5c / RPT-6 / RPT-7** — `_generate_inventory_status`'s
  `float(item.current_value)` (the codebase-wide FIN-7 Decimal refactor),
  `apparatus_status.last_inspection_date` hardcoded `None` (incomplete
  feature), and `training_summary.requirement_breakdown`'s completion %
  able to exceed 100% in the shared-requirement double-enrollment case —
  re-grepped directly this pass; none of this pass's own `reports_service.py`
  diff (above) touches any of the three call sites. Unchanged.
- **DASH-2 (LOW)** — `GET /dashboard/stats` /
  `dashboardService.getStats()` still has zero frontend callers
  (`grep -rn "dashboardService\.getStats" frontend/src/` — zero hits,
  re-checked this pass). Delete-or-implement, unchanged since 2026-08-08.

### Completion gate (Pass 19)

| Check                                                                                                                                                                                                                                                                                                                              | Result                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                                                                                                                                                    | ✅ 0 violations                                                          |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                                                                                                                            | ✅ clean, 3678 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                                                                                                                                                         | ✅ clean                                                                 |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                               | ✅ 857 revisions, single head `f4a8c2e6b9d1`                             |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                                               | ✅ up to date                                                            |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                  | ✅ 348 routes, 0 errors, 0 warnings                                      |
| `python3.13 -m pytest tests/ -q -k "reports or label or analytics or dashboard or attendance_dashboard or pipeline or prospect_privacy or membership_pipeline or dues_overdue or saved_report or evaluation or meeting or minutes or outreach or community_engagement or leave or crr or youth_firesetter"`                        | ✅ 5512 passed, 1 pre-existing skip (`py_vapid`), up from pass 18's 5403 |
| `python3.13 -m pytest tests/test_youth_firesetter.py tests/test_youth_firesetter_grants.py tests/test_crr_activities.py` (direct, new-module focus)                                                                                                                                                                                | ✅ 73 passed                                                             |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                 | ✅ 0 errors                                                              |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                      | ✅ 0 errors/warnings                                                     |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx src/pages/crr src/pages/youth-firesetter` | ✅ 561 passed (46 files)                                                 |

**0 fixed in this feature's own code, 0 new findings.** The one real
backend delta (Pitfall #32's population-correctness fix) and the one real
frontend delta genuinely new to review (the Youth Firesetter screen) were
both read in full and are clean. One documentation correction
(`RPT6-29-7`) restores the standing-item list to the four pass 17 actually
left open. All four remain open, unchanged, carried into the next pass.

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26
unauth bootstrap routes).

## Pass 20 (2026-12-07) — real delta confined to one correctness fix and a cluster of Evaluations work; `evaluations.py`/`evaluation_service.py` formally folded into this feature's scope and read in full for the first time against all seven dimensions; 0 fixed, 0 new findings

**Step 0/1.** `gh api repos/thegspiro/the-logbook/pulls?state=open` returned
zero PRs with a `claude/security-review-` head branch. The merge commit
history confirms PR #5046 (Feature 28, Security, audit & IP, pass 18) had
already merged as `435f8e63b` (current `HEAD`); row 29 (Reports &
analytics) is the next `⬜` row in `PROGRESS.md`'s rotation table.

**Baseline:** pass 19's own commit, `0354004fa` (PR #4907's merge,
`f64f1e416`). Every scope file this pass diffs against that commit, not
against the working tree's starting point. 995 commits landed on `main`
between the two — the great majority touching other features entirely;
this section only narrates the ones touching this feature's files.

### Route inventory — re-enumerated by AST from source

All eight declared endpoint files, unchanged from pass 19: 8 (`reports.py`)

- 3 (`analytics.py`) + 1 (`platform_analytics.py`) + 14 (`dashboard.py`) +
  12 (`labels.py`) + 18 (`crr.py`) + 4 (`outreach_goals.py`) + 10
  (`youth_firesetter.py`) = **70**. `git log --oneline f64f1e416..HEAD --`
  against all eight files returns zero commits — confirmed empty, not merely
  assumed from an unchanged count. Every one of the 70 still carries a
  recognized auth dependency (re-read directly off the decorator, not
  inferred from the unchanged count).

**`evaluations.py`/`evaluation_service.py` folded into this feature's
declared scope this pass**, the same way `crr.py`/`outreach_goals.py` were
folded at pass 17 and `youth_firesetter.py` at pass 18: it is reachable only
through this feature's own frontend (`modules/reports`, routed under
`/reports/evaluations/*`), `PROGRESS.md` has flagged it since pass 17 as
"unreviewed by anyone" beyond a six-route light check, and it has kept
growing in the meantime (49 routes noted at that flag, **50** now, AST
count). All 50 enumerated and individually checked:

- **Permission gating.** 29 routes carry `require_permission` with a
  sensitivity-appropriate string (`evaluations.configure` for template
  authoring, `evaluations.manage` for periods/reassignment/bulk drafting/
  deletion, `evaluations.view_all` for grades/exports/history,
  `evaluations.conduct` only where conducting is the point); 7 of those also
  carry `require_stepup` (`reassign`, `export-pdfs`,
  `steps/{step_key}/assignee`, `sign`, `{evaluation_id}/delete`,
  `{evaluation_id}/amend`, plus the already-stepped-up PDF export) — every
  one of them an operation that discards signed content, moves work between
  people, or hands over a batch of personnel records, matching the
  pattern `require_stepup` already follows elsewhere in this codebase for
  bulk/destructive personnel actions. 14 routes carry only `get_current_user`
  (self-scoped: `/mine`, `/crew`, `/mine/removed`, `/attention`,
  `/mine/live-data`, `/{id}`, `/{id}/parts/{kind}`, `/{id}/parts/{kind}/submit`,
  `/{id}/refresh-data`, `/{id}/calibration/complete`, `/{id}/sign` (also
  step-up), `/{id}/document`, `/{id}/response`, `/{id}/response/submit`) —
  every one of these already has a dated, reasoned entry in
  `tests/permissionless_route_baseline.txt` explaining why sign-in alone is
  the gate (role/visibility is resolved inside the handler, per the next
  bullet), so none is a new gap this pass had to argue for from scratch.
  **No route lacks an auth dependency.**
- **XC-3 (self/role-scoped by-id access, not just org-scoped).**
  `EvaluationService._evaluation` (`evaluation_service.py:530`) filters
  `Evaluation.id == … , Evaluation.organization_id == …` on every by-id
  read and write, and `detail()` (`:684`) layers a **role check on top of
  that**, re-derived on every read rather than cached: `crew_supervisor` is
  recomputed from `MemberSupervisorService.is_current_supervisor` each call
  (so an ended supervisor assignment stops granting access the same day,
  CLAUDE.md pitfall #14b), and a caller whose `roles.any` is false gets a
  404 — existence is not disclosed to someone who may not see it at all.
  `_people` (`:1297`) — the batch user lookup behind every summary/detail
  view — filters `organization_id` on every call. `list_evaluations`
  (`:1310`, the conduct/manage list) always excludes the caller's own
  evaluation and additionally filters to `evaluator_id == viewer.id` for a
  caller who holds neither `view_all` nor `manage`. `save_response`/
  `submit_response`'s `_respondable` (`:3666`) raises `PermissionError`
  for anyone whose role is not `is_member`, so a conductor or manager
  cannot write the member-only response field through the self-scoped
  route. `delete` (`:3311`) refuses with `PermissionError` when
  `evaluation.member_id == actor.id` — nobody deletes their own evaluation,
  whatever they hold.
- **XC-1 (client-supplied FK ids validated in-org).** `create`
  (`:2142`) validates `member_id`/`evaluator_id` through `_member`
  (org-scoped, `deleted_at IS NULL`, and — pitfall #32 — rejects a
  non-`ACTIVE_ACCOUNT_STATUSES` member or evaluator), `period_id` and
  `template_id` through their own org-scoped lookups, and the evaluator
  through `user_has_permission(evaluator, "evaluations.conduct")`.
  `bulk_create` (`:3273`) drafts each listed member one at a time through
  `create`, inheriting all of the above per item, so one bad row in a
  batch cannot bypass validation for the rest. `_reassignment_inputs`
  (`:2966`) validates both `from_user_id` and `to_user_id` through
  org-scoped member lookups.
- **The `NO_EVALUATOR_HOLDER` sentinel (new this window, `fbac5f951`,
  "hand over work a hard-deleted evaluator left behind") read in full as
  the highest-risk-looking piece of new code in this fold-in.**
  `Evaluation.evaluator_id` is `ON DELETE SET NULL`, so a hard-deleted
  evaluator's in-progress evaluations were orphaned with no evaluator and
  no way to hand them over — only delete remained. `reassign-options` now
  lists a synthetic holder, `user_id: "no-evaluator"` (`NO_EVALUATOR_HOLDER`,
  `evaluation_service.py:107`), and `reassign-preview`/`reassign` accept it
  as `from_user_id`. Checked directly for the obvious risk a magic string
  standing in for a real id raises: `_reassignment_inputs` (`:2966`)
  branches on `str(from_user_id) != NO_EVALUATOR_HOLDER` _before_ doing any
  user lookup for that value, so `"no-evaluator"` never reaches the
  org-scoped `User` query as a value to match — and because user ids are
  UUIDs, the literal string `"no-evaluator"` could never collide with a
  real one even if it did. `to_user_id` is unconditionally resolved through
  the unchanged, org-scoped `_member` lookup regardless of what
  `from_user_id` was, so passing `"no-evaluator"` as `to_user_id` instead
  just fails "Name a current member of the department" like any other
  non-existent id — it cannot be used to receive work. The request schema
  (`ReassignmentRequest`) is unchanged (`from_user_id`/`to_user_id` stay
  plain `str`, `max_length=36`), so no new validation surface was added for
  this. **No finding.**
- **`GradeResult.override_level` (schema, `evaluation.py:1068`) has no
  `ge`/`le` bound — checked whether this is a client-writable gap and it is
  not.** `GradeResult` is a response-only schema: the value it carries is
  computed in `evaluation_grading._result` from the evaluator's _actual_
  input, which is `GradeOverride.level: int = Field(ge=1, le=5)` and
  `PartContent.overall_rating: Optional[int] = Field(ge=1, le=5)`
  (`evaluation.py:877,897`) — both already bounded at the point the client
  writes them. An initial read of `_result`'s unbounded parameter list
  suggested otherwise; tracing where its `override_level` argument actually
  originates closes that. **No finding.**
- **CSV export.** `period_results_csv` (`evaluation_service.py:1355`) uses
  `SafeCsvWriter` (pitfall #15), is reachable only for `evaluations.view_all`,
  org-scopes the period before building any row, and excludes the caller's
  own evaluation from the export the same way the list does.
  `export_period_pdfs`'s zip bundle is bounded to one review period (not an
  org-wide dump) and requires both `evaluations.view_all` and a fresh
  step-up, audited as a bulk export.
- **Step-up gating added this window:** `ac6c73f6d` ("amending asks the
  manager to confirm their identity") adds `Depends(require_stepup)` to
  `POST /{evaluation_id}/amend` (owner decision 2026-12-05) — amending
  discards the signed PDF, the earlier parts and any member response, so it
  now re-verifies the same way deleting does. Confirmed in
  `tests/test_mfa_policy.py`'s `STEPUP_HANDLERS` registry and a
  `real_stepup`-marked test that an unverified amend is refused (403,
  `x-stepup-required`) and leaves the evaluation finalized. A net
  **security improvement**, not a finding.
- **`1333429b7`/`c3c846219` ("goal review follows the chosen member") —
  `preview_template` (`evaluation_service.py:1772`) gained a `template_id`
  parameter so the builder's preview can show the goals a member's last
  review on that form set.** The member lookup (`:1843`) stays org-scoped
  and `deleted_at IS NULL`-filtered exactly as before; `_goals_set_before`
  (`:2344`) resolves the previous evaluation through `_previous_evaluation_id`
  and then re-reads it through `self._evaluation` (org-scoped) before
  reading its content, so a `template_id` naming another organization's
  template simply finds no matching evaluation for this org — it cannot
  pull another org's goals into the preview. `TemplatePreviewRequest.template_id`
  (schema) is `Optional[str] = Field(max_length=36)`, consistent with every
  other id field on this request. **No finding.**
- **`d6ee68955` ("keep a grade the evaluator picks by name") — `GradePanel.tsx`
  only.** Frontend-only UX fix to how a kept-by-name grade is distinguished
  from a changed one in the `<select>`; the value sent to the server is
  still routed through the same `GradeOverride`/`overall_rating`
  bounded-int fields above. No new request shape. **No finding.**
- **`dfd7d4946` ("six defects the November documentation pass recorded") —
  the one diff this pass found in the eight-file declared scope's own
  service layer, `reports_service.py:415-422` (+2/-0 inside this feature).**
  The per-course `total_hours` in `_generate_training_summary` summed
  `hours_completed` for every training record regardless of status; it is
  now added only inside the `if status_val2 == TrainingStatus.COMPLETED.value`
  branch, so the course breakdown's total agrees with the member table
  above it on the same report (pitfall #29). Pure correctness, no query
  shape or scoping changed, test-backed per the commit message (pitfall
  #37). **No finding.**
- **`028df3e32` (mypy typing only, `List[Dict[str, Any]]` annotation on
  `reassignment_options`'s return) — no behavior change.** **No finding.**

### Verified good ✅ (no findings; this pass's own checks)

- **Every aggregate/count query in the eight declared endpoint files
  remains org-scoped on every branch**, re-walked directly rather than
  assumed unchanged: `analytics.py`'s `/metrics` (every one of its six
  aggregate queries filters `AnalyticsEvent.organization_id`, bounds the
  error-breakdown read to 500 rows, and caps `device_type`/failure-reason
  strings before they can become unbounded dict keys) and `/export`
  (`.limit(1000)`, org-scoped) — read in full this pass since neither had
  been quoted in a prior pass's write-up by name.
- **`POST /analytics/track`** (`analytics.py:83`, `get_current_user` only,
  listed in `permissionless_route_baseline.txt:40`) still lets any
  authenticated member record a check-in event against their own
  `user_id`/org — this is app-review's own `RPT2-33` (LOW, 2026-11-26,
  `docs/app-review/reports-analytics.md`), re-confirmed present and
  unchanged, not re-opened as a new security-review finding: it is
  data-integrity/abuse-resistance on an org's own metrics (a member could
  post fabricated scan events), not a cross-tenant or data-exposure issue —
  `organization_id`/`user_id` are always the caller's own, and `/metrics`'s
  reader is already bounded and org-scoped as above.
- **LBL-29-2 (LOW/policy)** — `GET /label-printers` (`labels.py:318`) still
  carries only `get_current_user`; re-confirmed as the documented, unchanged
  design (LAN host/port/location only, no credentials, changing one still
  needs `settings.manage`). `labels.py` has zero diff since pass 18.
  Unchanged.
- **LBL-29-4 (Informational)** — `LabelService.generate()`
  (`label_service.py:565`) still has no per-request count cap; re-confirmed
  by grepping for `MAX_LABELS_PER_JOB`, which exists only in
  `label_printer_service.py:56` (the network-print path), not here.
  Unchanged asymmetry.
- **RPT-5c / RPT-6 / RPT-7** — `reports_service.py:1256` (`float(item.current_value)`,
  the codebase-wide FIN-7 Decimal refactor), `:1177`
  (`apparatus_status.last_inspection_date` hardcoded `None`), and
  `training_summary.requirement_breakdown`'s completion % able to exceed
  100% in the shared-requirement double-enrollment case — re-grepped
  directly; this pass's own `dfd7d4946` diff (above) touches a different
  function in the same file and does not reach any of the three call
  sites. Unchanged.
- **DASH-2 (LOW)** — `GET /dashboard/stats` / `dashboardService.getStats()`
  (`frontend/src/services/adminServices.ts:433`) still has zero frontend
  callers (`grep -rn "dashboardService\.getStats" frontend/src/` — zero
  hits, re-checked this pass). Delete-or-implement, unchanged since
  2026-08-08.
- **No banned frontend pattern** (`window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, `document.write`, `eval(`, the banned
  locale-method/`date-fns` imports, a bare `toHaveBeenCalledWith()`) across
  every file this pass's `git diff --name-only` against the baseline
  touched, including the newly-folded `modules/reports/components/evaluations/`
  — grepped directly, zero hits.
- **No new `CHANGELOG.md` entry; no new middleware; no new JSON column.**

### Still flagged, re-confirmed unchanged (carried into the next pass)

Same four items pass 19 (correctly) left open — `LBL-29-2`, `LBL-29-4`,
`RPT-5c`/`RPT-6`/`RPT-7`, `DASH-2` — re-verified against current source
this pass, not carried forward from prose. No sixth or seventh item is
reintroduced; see pass 19's own correction (`RPT6-29-7`) for why that
matters.

### Completion gate (Pass 20)

| Check                                                                                                                                                                                                                                                                                                                              | Result                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                                                                                                                                                    | ✅ 0 violations                                                                                                                    |
| `black --check app/ tests/ alembic/` (`black==26.10.1`)                                                                                                                                                                                                                                                                            | ✅ clean, 3754 files unchanged                                                                                                     |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, already present in this sandbox)                                                                                                                                                                                                                                        | ✅ clean                                                                                                                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                  | ✅ 870 revisions, single head `3aa46a733fcb`                                                                                       |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                                                  | ✅ up to date                                                                                                                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                  | ✅ 351 routes (whole app; up from 348 at pass 19 on other features' work), 17 redirects skipped, 0 errors, 0 warnings              |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                               | ✅ 2,421 documented handlers, 0 errors, 0 warnings                                                                                 |
| `python3 -m pytest tests/ -q -k "report or label or analytics or dashboard or crr or outreach_goal or youth_firesetter or evaluation"`                                                                                                                                                                                             | ✅ 3,289 passed, 1 pre-existing skip (`py_vapid`), 415.72s                                                                         |
| `python3 -m pytest tests/test_youth_firesetter.py tests/test_youth_firesetter_grants.py tests/test_crr_activities.py tests/test_evaluation_workflow.py tests/test_mfa_policy.py` (direct, new-scope focus)                                                                                                                         | ✅ 276 passed                                                                                                                      |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                 | ✅ 0 errors                                                                                                                        |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                      | ✅ 0 errors, 5 pre-existing warnings in an unrelated scheduling test file (`ShiftBoard.test.tsx`), within the max-warnings-10 gate |
| `npx vitest run src/modules/reports src/pages/AnalyticsDashboardPage.test.tsx src/pages/Dashboard.test.tsx src/components/labels/LabelPrintPage.test.tsx src/components/labels/barcodeGeometry.test.ts src/components/labels/printerDpi.test.ts src/pages/PlatformAnalyticsPage.test.tsx src/pages/crr src/pages/youth-firesetter` | ✅ 565 passed (46 files), up from 561 at pass 19                                                                                   |

**0 fixed, 0 new findings.** The one real correctness delta in the declared
eight-file scope (`dfd7d4946`'s training-summary hours fix) and the cluster
of Evaluations work (step-up on amend, the hard-deleted-evaluator handover
sentinel, the goal-review preview addition) were all read in full against
the checklist and are clean; the handover sentinel in particular was
checked line-by-line for the exact class of bug a magic non-UUID string
could introduce, and does not have it. `evaluations.py`/`evaluation_service.py`
are added to this feature's declared scope in `PROGRESS.md` going forward,
closing the gap pass 17 first flagged ("unreviewed by anyone... needs the
fold-in... before it goes another lap without a seven-dimension read") —
the next pass re-diffs them rather than re-discovering them. All four
standing items remain open, unchanged, carried into the next pass.

Next in rotation: Feature 30 (Onboarding — `api/v1/onboarding.py`, 26
unauth bootstrap routes).
