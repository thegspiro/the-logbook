# Security Review — Feature 29: Reports & Analytics (pass 21)

**Prefix:** `RPT8` · **Iteration:** 21 · **Reviewed:** 2026-12-16 · **PR:** (this pass)

**Backend:** `reports.py` (10 routes, up from 8), `analytics.py` (3),
`platform_analytics.py` (1), `dashboard.py` (14), `labels.py` (12), `crr.py`
(18), `outreach_goals.py` (4), `youth_firesetter.py` (10), `evaluations.py`
(51, up from 50) — **123 routes total**; `reports_service.py`,
`report_export.py`, `label_service.py`, `crr_catalogue_defaults.py`,
`crr_impact_service.py`, `outreach_goal_service.py`,
`youth_firesetter_service.py`, `zip_lookup.py`, `evaluation_service.py`,
`evaluation_data_service.py`, `evaluation_document_service.py`,
`evaluation_template_service.py`, `evaluation_notice_service.py`,
`evaluation_starters.py`, `evaluation_data_sources.py`,
`evaluation_grading.py`, `models/evaluation.py`, `schemas/evaluation.py`.
**Frontend:** `frontend/src/modules/reports/`, `frontend/src/pages/{Dashboard,
AnalyticsDashboardPage,PlatformAnalyticsPage}.tsx`, `frontend/src/pages/{crr,
youth-firesetter}/`, `frontend/src/components/labels/`.
**Migrations:** none this pass (no new model/column in this feature's scope).

---

## Watchdog pickup

The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents") at this iteration's start — this task is a scheduled
check-in on that dedicated session, running every 30 minutes, and this
iteration picked the rotation up from there, per `PROGRESS.md`'s standing
watchdog precedent.

Step 0's race check (`gh api repos/thegspiro/the-logbook/pulls -f state=open -f
per_page=100`, run fresh both before starting and immediately before this
pass's own push) returned zero `claude/security-review-` heads both times.
PR #5374 (Feature 28, Security/audit & IP, pass 19) was confirmed merged via
`gh api .../pulls/5374` → `merged: true` (merge commit `d521e066c`); nothing in
its diff touches this feature's declared scope files.

## Scope

Row 29 (Reports & analytics) was confirmed the next `⬜` row on a freshly
fetched `origin/main` (`d842fb635`) and flipped to `🔄`, now `✅ (pending this
PR's merge)`.

**Baseline:** pass 20's own merge commit, `54059598a4007684` (PR #5052,
written up in [`RPT7-29-reports-analytics.md`](./RPT7-29-reports-analytics.md)).
`git diff <baseline> origin/main -- <declared scope paths>` → **46 files
changed, 1595 insertions(+), 329 deletions(-)**. This is real delta, not a
repeat pass, and is read in full below rather than spot-checked against the
diff:

- `reports.py`/`report_export.py`/`schemas/reports.py`: two new routes
  (`GET /google-sheets/status`, `POST /export/google-sheets`) and a new
  export format (`xlsx`), refactoring the existing `/export` handler's
  re-run logic into a shared `_run_for_export`/`_ExportRun` so a download and
  a Google Sheet are gated identically.
- `google_sheets_export.py`/`directory_account_service.py` (not declared
  scope — Integrations' own files; their own rotation row reviews them
  independently) — read in full anyway, because the new routes in _this_
  feature's file call into them end to end, and this feature's own route
  cannot be certified sound without following the call.
- `evaluations.py`/`evaluation_service.py`: one new self-scoped route
  (`DELETE /{evaluation_id}/response`, discard a draft), reusing the
  existing `_respondable` access-control core unchanged.
- `reports_service.py`/`period_roster.py` (not declared scope, new this
  window)/`event_attendance_rate.py` (not declared scope, new this window):
  a large correctness rework — reports covering a period now list members
  who left during it, through their last day (owner decision 2026-12-15),
  via a new shared `members_during` roster helper; event attendance now
  shares its one rule (checked-in-over-Going, only for an ended event with
  anyone Going) with the events dashboard (`event_attendance_rate.py`,
  Pitfall #29's single-definition discipline, W21-6 owner decision).
- `crr.py`/`CrrActivityEditDialog.tsx`/new `CrrRepeatVisits.tsx`: the edit
  form now runs the same repeat-visit check the create form does, excluding
  the activity being edited from its own match.
- `dashboard.py`: two correctness fixes (an always-zero "age" stat dropped
  from two always-current counts; a 30-day training-hours window now cut on
  the department's calendar date instead of a UTC instant).
- Frontend-only: `ExportControls.tsx` adds the Excel and Google Sheets
  buttons; `ReportsPage.tsx` drops a dead `available` flag every card already
  set `true`; various reflow/wording fixes.

**Read in full:** every file the diff above touched, plus `period_roster.py`
(163 L), `event_attendance_rate.py` (73 L), `google_sheets_export.py` (237 L),
and the relevant slice of `directory_account_service.py`
(`active_integration`/`_active_integration`).

**Not re-read line-by-line:** the ~3,700 L of `evaluation_service.py` outside
the new route's own call path (`discard_response`/`_respondable`) and the
other evaluation services untouched by this delta — pass 20 read them in full
and nothing in this diff touches them; re-verifying a byte-identical file
would not change its verdict. Likewise `labels.py`, `analytics.py`,
`platform_analytics.py`, `outreach_goals.py`, `youth_firesetter.py` (backend)
carry **zero diff** against the baseline (confirmed by `git diff --stat`
scoped to each file individually) and are not re-read.

## Route inventory

**123 routes total** (120 at pass 20 + 3 new: `GET /google-sheets/status`,
`POST /export/google-sheets` in `reports.py`; `DELETE /{id}/response` in
`evaluations.py`). Re-enumerated by a standalone `ast.walk` script resolving
every `@router.<verb>(...)`-decorated handler and its `Depends(...)`
parameters across all nine files, not sampled:

```
reports.py: 10   analytics.py: 3   platform_analytics.py: 1
dashboard.py: 14   labels.py: 12   crr.py: 18   outreach_goals.py: 4
youth_firesetter.py: 10   evaluations.py: 51   TOTAL: 123
```

**Every one of the 123 carries a recognized auth dependency** — the script's
output has zero rows with no `Depends(...)` at all, and zero rows whose
`Depends(...)` set excludes all of `require_permission`,
`require_all_permissions`, `get_current_user`, `get_current_active_user`.
Full script output retained in this pass's working notes; not reproduced
row-by-row here because 120 of the 123 are byte-identical in gate to pass
20's own table (linked above) — re-pasting them would duplicate, not verify,
that table. Instead, a direct diff of every `Depends(...)`/`require_permission`
call site across the four changed files
(`reports.py`/`crr.py`/`dashboard.py`/`evaluations.py`) confirms **no existing
route's gate was loosened or changed**: every `-`/`+` pair on a permission
string is either byte-identical (the refactored `/export` handler, still
`reports.view`) or belongs to one of the three new routes below.

| Method | Path                        | Auth dependency      | Permission     | Org-scoped | Notes                                                                                                             |
| ------ | --------------------------- | -------------------- | -------------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| GET    | `/google-sheets/status`     | `require_permission` | `reports.view` | yes        | Answers only a boolean; no folder/account detail leaked (RPT8-verified below).                                    |
| POST   | `/export/google-sheets`     | `require_permission` | `reports.view` | yes        | Same gates as `/export` via shared `_run_for_export`; rate-limited 10/60s per user (RPT8-verified below).         |
| DELETE | `/{evaluation_id}/response` | `get_current_user`   | (self-scoped)  | yes        | Reuses `_respondable`: admits only the evaluation's own member, inside the response window, never once submitted. |

## Verified good ✅

- **All 123 routes carry an auth dependency**, enumerated by AST walk, not
  sampled (see Route inventory). Zero new unauthenticated routes.
- **The two new report-export routes are org-scoped and PII-gated identically
  to the existing download.** `_run_for_export` (shared by `/export` and
  `/export/google-sheets`) calls `_enforce_report_pii_permission` and
  `export_spec()` validation before either path builds a table — a caller
  who cannot download a PII report cannot sheet it either.
  `backend/app/api/v1/endpoints/reports.py:206-308`.
- **The Google Sheets integration lookup is org-scoped.**
  `DirectoryAccountService.active_integration`/`_active_integration` queries
  `Integration.organization_id == str(organization_id)` and
  `integration_type == info.integration_type`, so one department's
  connected Workspace key can never be used for another's export.
  `backend/app/services/directory_account_service.py:288-303`.
- **The Shared Drive target is bounded to what an administrator explicitly
  added the service account to**, not reachable more broadly: no domain-wide
  delegation (`_session` builds credentials with no `subject`), and
  `check_folder`/`upload` both verify `driveId`/`canAddChildren` before any
  write. `backend/app/services/google_sheets_export.py:36-45,112-179`
  (comment at file head explains the delegation choice explicitly).
- **The new Google Sheets export route is rate-limited** (10 requests/60s,
  60s lockout, keyed on the caller's own id) — it spends Drive quota and
  creates a file per call, so a double-click or stuck key cannot multiply
  into dozens of sheets. `reports.py:409-417`.
- **XLSX export cannot carry a live formula.** `_xlsx_value` forces
  `cell.data_type = "s"` on every string cell (not merely formula-prefixed
  ones) after assignment, overriding openpyxl's own auto-detection of a
  leading `=` as a formula (`openpyxl/cell/cell.py:198-199`, confirmed by
  reading the installed package); `quotePrefix` is set in addition, for
  values a user later edits by hand. `report_export.py:154-200`.
- **No Google error body is ever shown to the user.**
  `GoogleSheetsExportError` messages are all hand-written in
  `google_sheets_export.py`; every `_log_status`/`_request` failure path logs
  only the exception type or the HTTP status, never the response body, which
  "can echo the request" per the module's own comment.
- **The new evaluation route reuses the existing access-control core
  unchanged.** `discard_response` calls `_respondable`, the same helper
  `save_response`/`submit_response` already use — org-scoped evaluation
  fetch, `roles.is_member` check, response-window and already-submitted
  checks all apply identically. No new access-control code was written for
  this route. `backend/app/services/evaluation_service.py:3748-3763,3689-3719`.
- **The new `members_during` roster helper is org-scoped on every query it
  runs**, including the batch service-history lookup it calls
  (`MemberServiceHistoryService.periods_by_user`, filtered on
  `organization_id` and only the ids of members the same org-scoped query
  already returned — never a client-supplied id).
  `backend/app/services/period_roster.py:94-143`,
  `backend/app/services/member_service_history_service.py:394-415`.
- **`event_attendance_rate.py` is the one definition both the events
  dashboard and this report's attendance figure now consume** (Pitfall #29) —
  confirmed by grep: its three call sites are `event_service.py`,
  `reports_service.py`, and the module itself. No duplicated threshold logic
  to drift.
- **No schema/migration change in this feature's scope this pass** — the
  broader window's new migrations (confirmed via `git log <baseline>..main --
backend/alembic/versions/`) all belong to an unrelated outreach/grants
  branch, none touching `evaluation.py`'s or reports' own tables.
- **The CRR `exclude_activity_id` addition cannot leak or widen access.** It
  only removes one already-org-scoped match from a result list
  (`v[0] != exclude_activity_id`) — a cross-org or bogus id simply fails to
  match anything, the same as before the field existed.
  `backend/app/services/crr_activity_service.py:235-260`.
- **New frontend code renders no attacker-controlled HTML/href unguarded.**
  The one new externally-sourced link (the Google Sheet URL returned from the
  server) is validated against a strict `^https://docs\.google\.com/...` regex
  before it is ever used as an `<a href>`; every other change in this diff is
  plain JSX text. `ExportControls.tsx:34-36,91-94`.

## Findings

None. 0 fixed, 0 new findings this pass.

### Still flagged, re-confirmed unchanged (no new information)

Carried from pass 20 (`RPT7-29-reports-analytics.md`); none of this pass's own
diff touches any of these call sites, so they are not re-verified again here
beyond confirming that:

- **LBL-29-2 (LOW/policy)** — `GET /label-printers` still carries only
  `get_current_user`, deliberate and documented (LAN host/port/location
  only, no credentials), still org-scoped.
- **LBL-29-4 (Informational)** — `LabelService.generate()`'s PDF path still
  has no per-request count cap analogous to `print_labels`'s
  `MAX_LABELS_PER_JOB = 500`.
- **RPT-5c / RPT-6 / RPT-7** — `float()`-on-Decimal in inventory-status,
  `apparatus_status.last_inspection_date` hardcoded `None`, and the
  shared-requirement double-enrollment percentage-over-100% case.
- **DASH-2 (LOW)** — `GET /dashboard/stats` still has zero frontend callers.

## Schema & migration notes

n/a — no model, column or migration in this feature's scope this pass. (The
Google Sheets integration's `sheets_folder_id`/`service_account_key` live on
the pre-existing `Integration.config`/secret store, owned by the Integrations
feature's own rotation row, not altered here.)

## Guard tests added

None — no defect found to guard against. Standing coverage
(`tests/test_api_cache_pii_exclusions.py`, `tests/test_account_status_gates.py`)
continues to apply unchanged; nothing new needed this pass.

## Completion gate

| Check                                                                                                                                                                                           | Result                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                   | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                                                                                            | ✅ clean, 4030 files unchanged                   |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                       | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                               | ✅ 915 revisions, single head `952e0f6eb47e`     |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                           | ✅ 358 routes, 0 errors/warnings                 |
| `pytest tests/ -q -k "evaluation or reports or label or analytics or dashboard or crr or outreach_goal or youth_firesetter"`                                                                    | ✅ 2268 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                              | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                                                                                                                                                   | ✅ 0 errors/warnings                             |
| `npx vitest run src/modules/reports src/pages/{AnalyticsDashboardPage,Dashboard,PlatformAnalyticsPage}.test.tsx src/components/labels/LabelPrintPage.test.tsx src/pages/{crr,youth-firesetter}` | ✅ 599 passed (49 files)                         |
