# Application Review — Reports & Analytics (Tier B)

**Prefix:** `RPT2` · **Iteration:** B16 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-20 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

**Backend:** `endpoints/reports.py` (7), `analytics.py` (3), `platform_analytics.py`
(1), `services/reports_service.py` (1,952 L)
**Frontend:** `modules/reports`
**Prior audit:** `docs/module-audit/reports-analytics.md` (iteration 16) — RPT-1
(HIGH cross-org leak) and RPT-2 (500 on bad filter) fixed; RPT-3 (PII at
`reports.view`), RPT-4 (org-id typing), RPT-5 (aggregate correctness) left open.

---

## Pass 9 (2026-12-10) — the Excel download, evaluation drafts and handover, every route's gate: 2 fixed, 0 new flags

### Scope

The delta since pass 8 (`acbe52e32`), on the reports, analytics and
evaluations paths:

- `10fb797ea` and `7378eeaf9`: a report downloads as an Excel workbook.
- `85b7e3924`: the PDF's headline figures now carry every tile the page shows.
- `bd15c0afc` and `e99d88e31`: a member can discard their draft response.
- `e1d3c8969`: the form and the preview PDF print the scoring range behind a
  suggested rating.
- `fbac5f951` and `028df3e32`: work left by a hard-deleted evaluator can be
  handed over.
- `d6ee68955`: a grade the evaluator picks by name is kept.
- `cf7240819`: the evaluation data counts linked knowledge-test credit.

Pass 8's follow-up commits (`2b51bb8ac`, `ede2e3472`) are recorded under
RPT2-71. `reports_service.py`, `saved_report_schedule.py`, `analytics.py` and
`platform_analytics.py` did not change.

The pass then re-checked pass 8's open list and every route in `reports.py`,
`analytics.py` and `platform_analytics.py`. For each route it checked the
gate, the PII permission, org scoping, `LIKE` escaping, CSV writing, log call
shape, status gates, reporting-timezone ranges and the frontend cache.

Each fix has a test that was red on the unfixed code.

### Fixed

#### RPT2-75 — LOW-MED — The analytics dashboard's ten-second refresh read from the cache — ✅ FIXED

`frontend/src/utils/apiCache.ts`. The dashboard polls `GET /analytics/metrics`
every ten seconds. The global client keeps a GET fresh for 30 seconds and
answers from memory without a request, so two polls in three showed the
figures the first one fetched. The page calls those figures live. RPT2-53's
"may be out of date" notice could not fire on those polls either. The figures
are aggregates, not PII, but they are now uncacheable, with that reason
beside the entry. The export was already excluded (FE2-34).

Test: `apiCache.test.ts` → "returns false for the polled analytics figures
(RPT2-75)". Red before the fix.

**Existing test changed.** FE2-34's test asserted that `/analytics/metrics`
_is_ cacheable, as an aggregate, not per-user. That reasoning still holds for
PII. The entry is excluded for freshness, not for PII, so that one assertion
was dropped and its export assertion kept.

#### RPT2-76 — LOW — The Excel download could fail on a typed name — ✅ FIXED

`backend/app/services/report_export.py` (`render_report_xlsx`). Two kinds of
typed text reach the workbook without the control-character filter its cells
get:

- A saved report's name (any text up to 255 characters) becomes the
  workbook's title and sheet name.
- Call Volume's column headers are the department's own call-type labels.

openpyxl refuses the whole file on one control character in either place, so
the download answered 500 where CSV and PDF worked. A NaN or infinite figure
was also written as an empty numeric cell, which Excel reports as a damaged
file.

Now titles and headers go through the same filter as cells (`_xml_text`), and
a non-finite number is a blank cell.

Tests: `test_report_xlsx.py` → `test_a_control_character_in_the_title_…`,
`test_a_control_character_in_a_header_…` and
`test_a_non_finite_number_is_a_blank_cell_…` (3 cases). All 5 were red before
the fix.

### Flagged — owner decisions

No new flags. RPT2-59 to RPT2-62 and RPT2-30 to RPT2-36 are unchanged.

### Open (LOW, recorded here only)

- **RPT2-65 is still present.** `POST /analytics/track` accepts any
  `event_id` and event type from a signed-in member.
- **The new-template dialog still discards typed fields** on Escape or the
  close button without asking (`EvaluationsPage.tsx`).
- **RPT2-77 — the PDF's headline figures print counts as plain integers**
  (`str()` in `report_tables._kpis`), so a department with 1,234 check-ins
  reads `1234` on paper. The page's `StatCard` prints `1,234`. The values
  agree; only the spelling differs. This includes the new "Total Attended"
  and "Members Tracked".

### Verified good ✅ (this pass)

- **Excel download (`/reports/export`, `format: "xlsx"`).**
  - It takes the same path as CSV and PDF: the report is re-run under
    `reports.view` plus the PII permission (`_enforce_report_pii_permission`).
  - It is audited with the format and ids only. The file is named by the
    department's date.
  - A formula-shaped string is a text cell with a quote prefix, the
    workbook's form of `SafeCsvWriter`.
  - Only the contract's calendar-date columns become date cells.
  - The schema accepts only `pdf`, `csv` and `xlsx`.
  - A refused download's JSON message reaches the toast (FE2-15).
  - `openpyxl==3.1.5` was already pinned.
- **PDF headline figures (`85b7e3924`).**
  - Annual Training's Total Hours sums the displayed rows' quarter-rounded
    hours, as the page does (`sumHoursToQuarter`).
  - Admin Hours' `summary.total_hours` is already summed from the rounded
    entries, so it matches the page's tile. The frontend comment saying the
    backend uses raw minutes is out of date, but harmless.
  - Compliance Status shows Not Applicable only when it is above zero, as
    the page does.
- **Evaluation draft discard (`DELETE /evaluations/{id}/response`).**
  - It goes through `_respondable`, so it is locked and org-scoped, open only
    to the member and only inside the window, and refused once submitted.
  - With no draft it changes nothing.
  - The panel follows the server's copy, so unsaved edits clear too, as the
    confirmation says (`useConfirm`).
- **Hard-deleted evaluator handover.**
  - `no-evaluator` is not a UUID, so it cannot match a user.
  - Only an open evaluator step with a NULL `evaluator_id` moves.
  - The same `_reassignment_problem` checks apply.
  - It stays behind `evaluations.manage` and `require_stepup`, and is audited
    at `warning`.
- **Suggested ranges.**
  - The detail view reads `suggested_ranges` with `.get`, so a snapshot from
    before this change shows none.
  - The preview builds a fresh snapshot.
  - Ranges are hidden wherever the data is.
- **Routes.**
  - All 8 in `reports.py` are gated (`reports.view`, or `reports.manage` for
    the saved-report writes), with the PII map applied on generate, export,
    run, save and the scheduled send.
  - The three analytics routes are gated (`/track` takes any signed-in
    member, as RPT2-65 records).
  - Platform analytics takes `settings.manage`.
  - `check_endpoint_permissions.py --strict`: 0 errors, 0 warnings.
- **Sweeps.**
  - No `== UserStatus.ACTIVE` in the report paths; the `== "active"` hits
    are prospect statuses.
  - No `LIKE`, no raw `csv.writer`, and no f-string log calls in them.
  - The log-shape, LIKE, CSV, status-gate, org-scoping and import-clock
    sweeps pass.
- **Frontend cache.**
  - The reports and evaluations modules use `createApiClient`, which never
    caches.
  - `/evaluations` and `/analytics/export` are excluded anyway.

### Not read

The PDF layout itself, and `training_compliance.load_knowledge_test_attempts`
beyond its call site (training's B18).

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `check_endpoint_permissions.py --strict`: 0 errors, 0 warnings.
  - `-k "report or analytic or evaluation"` against `intranet_test`: 2,754
    passed, 1 skipped (py_vapid).
  - The log-shape, LIKE, CSV, status-gate, org-scoping and import-clock
    sweeps, and `test_api_cache_pii_exclusions.py`: passed.
  - `test_report_xlsx.py` stays `unit`; it needs no database.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0`: exit 0.
  - `npm run build`: clean. Initial-bundle check: 404.7 KB of a 407.0 KB
    budget.
  - `vitest`: `apiCache`, `apiClient`, `analytics` and the analytics
    dashboard passed (141 tests); `modules/reports` plus the dashboard
    passed (40 files, 360 tests).
- `prettier --check` on the changed TypeScript and Markdown: clean.

## Pass 8 (2026-12-05) — amend re-verification, pass 7's open list, Compare and stale reports: 11 fixed, 0 new flags

### Scope

New since pass 7: `ac6c73f6d` (amending an evaluation asks the manager to
confirm their identity), `dfd7d4946` (training summary Total Hours counts
completed records only — correct), `dab7c7b66` (page gutters) and `f2d7be475`
(a comment). This pass reviewed the re-verification first, then pass 7's open
list. Both reads were delegated, and every finding was re-checked against the
code before it was recorded. Each fix has a test that was red on the unfixed
code. `check_endpoint_permissions.py --strict` reports 0 errors.

**Amend re-verification holds.** `POST /evaluations/{id}/amend` depends on
`require_stepup` after `require_permission("evaluations.manage")`, reading the
re-verification time from the caller's server-side session, so the screen
cannot skip it; no other route amends. `/auth/step-up` is rate limited per
address and per account before the secret is checked; passwords, TOTP and
passkeys are compared in constant time; the audit row records the method only.
The shared prompt clears what was typed on close and ignores a second submit.

### Fixed — backend

#### RPT2-63 — LOW — Platform analytics counted check-ins on cancelled events — ✅ FIXED

The event totals left cancelled events out; the check-in count beside them did
not. It now joins `Event` and excludes `is_cancelled`.

#### RPT2-64 — MED — A scheduled report could be emailed twice — ✅ FIXED

A manual `/scheduled/run-task` overlapping the background loop saw a report as
due in both runs (pitfall #36). `_send_if_due` reads the report under a lock
held until its commit (pitfall #27); the second run waits, sees the moved
`next_run_date` and skips, and the loop commits after each report. A run that
waits past InnoDB's lock-wait timeout records an error and leaves the report
due for the next run — never sent twice. Test:
`test_saved_report_delivery_race.py`, two real connections.

### Fixed — frontend

#### RPT2-66 — LOW-MED — The builder's number boxes snapped back while typing — ✅ FIXED

Emptying a weight or "From" put a 0 back, and emptying a day box put the old
value back, so "14" after "7" became 714. `DraftNumberInput` keeps the typed
text and passes on only a parsed, clamped number; due days are held to 0–365,
the server's limit.

#### RPT2-67 — LOW — Removing an item did not ask — ✅ FIXED

It asks through `useConfirm`, as removing a section does.

#### RPT2-68 — LOW — A starter overwrote a typed name — ✅ FIXED

Typed text is kept; a blank field, or one still holding a starter's text,
follows the starter chosen.

#### RPT2-69 — LOW-MED — The evaluation list had no stale-response guard — ✅ FIXED

Only the newest request updates the list, a failed reload clears the previous
filter's rows, and its errors carry `role="alert"`.

#### RPT2-70 — LOW — Evaluation load errors were not announced, or hid each other — ✅ FIXED

My Evaluations and the detail page announce their errors; a failed
deleted-evaluations load no longer hides a failed figures load; the detail
error links back to the list.

#### RPT2-71 — MED — Compare chose the wrong previous period east of UTC — ✅ FIXED

The arithmetic ran on timestamps read in the department's zone, so in Berlin
January was compared with 2 December – 1 January. It uses `addCalendarDays`
and `calendarDaysBetween`.

Follow-up (PR review): a report run with either date left blank runs
open-ended, so there is no previous period of the same length, and Compare
stayed offered and ignored the click. Compare now reads the period the open
report was run for (`activeReportExport`), not the picker's current dates; when
either end is missing it is disabled and a line beneath it, linked by
`aria-describedby`, says a start and an end date are needed.
`ReportsPage.comparison.test.tsx` covers it.

#### RPT2-72 — LOW-MED — A failed comparison was invisible — ✅ FIXED

Its error went to the page banner, hidden while a report is open. It shows in
the open report with `role="alert"`.

#### RPT2-73 — LOW — Compare could run twice or land on the wrong report — ✅ FIXED

It is disabled while running, one comparison runs at a time, and closing the
report discards a pending answer.

#### RPT2-74 — LOW-MED — The report asked for last was not always the one shown — ✅ FIXED

An earlier answer could replace a later report and clear its spinner.
`generateReport` and `runSavedReport` share a request counter; only the newest
updates the screen.

### Flagged — owner decisions

No new flags. RPT2-59 to RPT2-62 are unchanged.

### Open (LOW)

- **RPT2-65 —** `POST /analytics/track` accepts any `event_id` and event type
  from a signed-in member. Rows carry the member's own department, so nothing
  crosses departments, but a member can inflate their department's QR and
  check-in figures.
- The new-template dialog drops typed fields on Escape or the close button
  without asking.

### Completion gate

- Backend: `flake8`, `black`, `isort` clean on changed files; `mypy_ratchet.py`
  0 errors; `-k "report or analytic or evaluation"` 2604 passed, 1 skipped
  (py_vapid). Both new test files are marked `integration`.
- Frontend: `typecheck`, `typecheck:tests`, `eslint src --max-warnings 0`
  (exit 0), build and the initial-bundle check (406.7 KB) clean; 41 files, 354
  tests passed.

## Pass 7 (2026-12-01) — platform analytics, the remaining report builders, the evaluation builder and the analytics dashboard: 9 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the call-volume helpers in `CallTrackingService`;
- `platform_analytics.py`;
- the report builders pass 6 checked only for dates and derived numbers;
- the evaluation services and endpoints (gates, org scoping, client-supplied
  ids);
- the evaluation template builder's editors (sections, items, workflow), the
  rest of `EvaluationsPage.tsx`, the preview panel and the analytics
  dashboard.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed — backend

#### RPT2-50 — MED — Training Summary graded members Compliance Status leaves out — ✅ FIXED

The requirement breakdown's population was every enrolled member not
soft-deleted. A dropped, retired or compliance-exempt member with a completed
enrollment therefore raised the completion figure, while Compliance Status,
which grades current non-exempt members, did not count them. The two reports
disagreed about the same requirement (pitfall #29). The population is now the
enrolled members among the current, non-exempt ones the report already loads.
Test: `test_training_summary_program_progress.py` → "a member who is not
current is not graded".

#### RPT2-51 — LOW — Training Progress counted deleted members' enrollments — ✅ FIXED

The report's member list left soft-deleted members out, but their enrollments
were still counted. Each was listed as "Unknown" and counted in the total, the
status counts and the average progress. This is the class of defect RPT2-37
fixed in the Annual Training report. Such enrollments are now left out with
the member. Test: `test_training_progress_report_members.py`.

#### RPT2-52 — MED — Platform analytics counted former members as members — ✅ FIXED

Adoption divided by every account not soft-deleted. Retired, dropped and
archived members were counted as "inactive users" and pulled the rate down,
and one who signed in counted as active. The four user counts (total, active,
new, and the sign-in trend) now count current members only (pitfall #32).
Test: `test_platform_analytics_w78.py` → "adoption counts current members".

### Fixed — frontend

#### RPT2-53 — LOW-MED — One failed analytics refresh replaced the figures with the error page — ✅ FIXED

The dashboard refreshes every ten seconds. One failed refresh set the page's
error, and the page then swapped figures already on screen for "Could not
load analytics" and Retry. A slow request could also overlap the next poll and
land after it. A failed refresh now keeps the figures and says they may be out
of date. Only one request runs at a time, and only the newest may land. A
failed first load shows the server's message. Tests:
`AnalyticsDashboardPage.test.tsx` → "when a refresh fails or answers late".

#### RPT2-54 — LOW-MED — The template preview could show the wrong member's figures — ✅ FIXED

Switching the preview from one member to another quickly let the first
member's slower answer land last. The panel then showed that member's figures
under the second member's name in the picker, and the PDF warning named the
wrong member. Only the newest preview now lands. Test:
`TemplatePreviewPanel.test.tsx` → "an earlier choice answers late".

#### RPT2-55 — MED — The template builder could not save after a rank or position it used was deleted — ✅ FIXED

A rank deleted after the form named it had no checkbox, so it could not be
unticked. Every save and publish was then refused with "These ranks are not
defined in your department". An approval step naming a deleted position
showed the first position as chosen, and picking it changed nothing. The rank
is now listed as "(no longer defined)" so it can be removed, and the step
shows "Choose a position…" until one is picked. Tests:
`SectionsEditor.grading.test.tsx` → "officer ranks" and
`WorkflowEditor.test.tsx`.

#### RPT2-56 — MED — A change on the builder's Details tab was lost on a refresh without a prompt — ✅ FIXED

The Details tab saves on its own and was not counted as an unsaved change, so
a typed name or description was lost on a refresh or a closed tab without a
word. It is now compared with what the server last returned. Test:
`EvaluationTemplateBuilderPage.unsaved.test.tsx`.

#### RPT2-57 — LOW — A failed ranks load blocked template creation until a reload — ✅ FIXED

The new-template dialog loaded the department's ranks once and never retried.
After a failure, Create stayed disabled for every starter with officer
sections. The error now offers Try again. Test: `EvaluationsPage.test.tsx` →
"try the ranks again".

#### RPT2-58 — LOW — Error messages were not announced — ✅ FIXED

Six error boxes in the reports and evaluations screens had no `role="alert"`:
the bulk draft and reassign dialogs, the evaluations page, the template
builder, the preview panel and the reports page. The analytics error page had
none either. They now carry it.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **RPT2-59 (MED) —** The Certification Expiration report lists every completed
  record, so a renewed certificate's old record still counts as expired.
- **RPT2-60 (LOW) —** The department overview's average training hours divides
  all members' hours, departed ones included, by the current members.
- **RPT2-61 (LOW-MED) —** The template builder does not ask before an in-app
  link discards unsaved edits; only a refresh or a closed tab is guarded.
- **RPT2-62 (LOW) —** A scheduled report whose email failed for some
  recipients still moves on, and those recipients are not retried; its
  `last_30_days` period is 31 days.

### Open (recorded here only)

- The builder's number boxes (due days, item weight, band "From") snap back
  while a value is being typed.
- Picking a starter overwrites a name already typed, and removing an item
  does not ask, though removing a section does.
- The evaluation list still has no stale-response guard (pass 6's item).
- Platform analytics counts check-ins on cancelled events beside an event
  total that leaves them out.
- A manual `/scheduled/run-task` overlapping the background loop can send a
  scheduled report twice (a scheduler-wide question).

### Verified good ✅

- **Endpoints:** every route in `reports.py`, `analytics.py`,
  `platform_analytics.py` and `evaluations.py` is gated. Platform analytics
  takes no client input, is scoped to the caller's department, and returns
  aggregates only.
- **Call tracking:** the call-volume helpers are org-scoped, and per-unit runs
  are counted apart from department calls on purpose.
- **Evaluations:**
  - every by-id read is org-scoped (#14);
  - client-supplied member, evaluator, template, period and assignee ids are
    checked in-org and current;
  - writes use locking reads (#27);
  - a caller with no role on an evaluation gets a 404;
  - holders of `manage` without `view_all` do not receive grades.
- **Saved reports:** the PII gate covers save, update, run, export and the
  scheduled send; CSV goes through `SafeCsvWriter` (#15).
- **Frontend:**
  - wire casing matches the snake_case schemas;
  - create payloads use `|| undefined` and the Details update uses
    `blankToNull` (#1);
  - publish errors come from the server (#29);
  - the bulk draft retry relies on the unique constraint;
  - every confirmation uses `useConfirm` (#16).

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The report, analytics, training summary and progress, and evaluation test
    files: 1,277 passed serially. Under `-n 3`, 12 tests failed (the workers
    share one local database); all pass serially.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the reports module and the analytics pages: 331 passed in
    40 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — the report builders, the reports screens and analytics (13 fixed, 7 flagged)

Pass 5 left the report builders, the export and schedule services, and the
`modules/reports` frontend unread. This pass read them. Backend candidates were
reproduced against the real test database first; every fix has a test that
failed on the unfixed code.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Reports & Analytics — Decisions From App Review B16 Pass 6")

| Id      | Severity | Finding                                                                                                                                             |
| ------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| RPT2-30 | MEDIUM   | Event Attendance counts cancelled, draft and future events and divides by every RSVP; the events dashboard follows W21-6 (reproduced: 25% vs 100%). |
| RPT2-31 | MEDIUM   | The Inventory report's low-stock count and value use their own rules, not the inventory module's.                                                   |
| RPT2-32 | LOW      | Call Volume counts calls on unapproved shift reports.                                                                                               |
| RPT2-33 | LOW      | `/analytics/track` lets any member post the check-in metrics the server now records itself.                                                         |
| RPT2-34 | LOW      | A certificate on its expiry day is "expiring soon" in the report and expired in member stats.                                                       |
| RPT2-35 | LOW-MED  | The Events hub's QR analytics tab is offered to officers without `analytics.view`.                                                                  |
| RPT2-36 | LOW      | Whether Compare should be offered on a saved report's run (hidden by RPT2-45).                                                                      |

### Fixed — backend

- **RPT2-37 (MED): the Annual Training report listed deleted members.** A soft
  delete leaves the status alone and this was the one builder without the
  `deleted_at` filter, so a departed member was listed and lowered the average.
- **RPT2-38 (MED): Annual Training and Training Summary counted hours from
  failed, cancelled and scheduled records.** Reproduced: 4 completed hours read
  as 14. Both now count completed records only, as the department overview and
  member stats do (Pitfall 29).
- **RPT2-39 (MED): Annual Training counted draft and flagged shift reports.**
  Training credit is released with an approved report; the report now counts
  approved ones only.
- **RPT2-40 (MED): the Inventory report subtracted issued units twice.**
  `quantity` is the on-hand count (issuing lowers it), so 6 on hand with 4
  issued read as 2 available and an empty shelf as one unit (`or 1`); retired
  items were listed too. Available is now `quantity`, total adds the issued
  units, and retired items are left out. (The low-stock rule and value: RPT2-31.)
- **RPT2-41 (LOW): the roster's "Joined" was the account's creation date.** An
  imported roster showed the import day for everyone. It is now the hire date,
  falling back to creation, as compliance reads it.
- **RPT2-42 (LOW): a filter of the wrong shape answered 500.** A list
  `item_type` or an object `pipeline_id` is now ignored.

### Fixed — frontend

- **RPT2-43 (MED): the analytics dashboard showed zeros when its request
  failed or was refused.** The service answered empty metrics on any error, so a
  403 read as "no scans, no errors" and the page's own error and Retry never
  showed. Failures now reach the page.
- **RPT2-44 (MED): a failed analytics export saved a stand-in file.** It now
  says the export failed and saves nothing; a good export is named by the
  department's date.
- **RPT2-45 (MED): Compare on a saved report's run compared the wrong period.**
  It used the page's date picker, not the saved report's period. It is hidden
  there (RPT2-36).
- **RPT2-46 (LOW-MED): the date presets used the browser's calendar.** A laptop
  in another zone, or a tab open across New Year, asked for the wrong year or a
  quarter shifted by a day. They are now built from the department's date.
- **RPT2-47 (MED): Saved Reports hid a failed load as "No saved reports yet".**
  It now says it could not load them, with Retry.
- **RPT2-48 (MED): the evaluation template builder had no unsaved-changes
  guard.** It shows "Unsaved changes" and now asks before a refresh or a closed
  tab discards them.
- **RPT2-49 (LOW): "Days Left" was coloured by a fixed 30 days.** The badge
  beside it uses the department's expiring-soon window; both now follow the
  server's status.

### Open (recorded here only)

- A failed Compare is silent, Compare has no busy state, and a late comparison
  can land on the next report; previous-period dates overlap the current period
  in a department east of UTC; a blank custom date sends `start_date: ''`.
- Saved Reports shows every card as "a report you do not have access to run"
  when `/reports/available` fails.
- The member's typed evaluation response, and typing during "Update figures",
  can be lost without warning; the evaluation list has no stale-response guard;
  the draft dialog can submit an evaluator the select no longer shows; the goal
  review fallback prints raw ISO dates.
- Scheduled report emails show almost no figures for reports that nest them
  under `summary`, and print the year with a thousands separator; editing a
  schedule on its send day after the run can send it again the next day.
- The Pipeline report's cohort year uses the UTC year, and `days_in_pipeline`
  keeps growing for prospects already transferred or rejected; the Training
  Summary's course breakdown counts records the per-member rows leave out.
- Some member-level PDFs (Event Attendance) carry no confidentiality banner;
  worth an owner look.

### Verified good ✅ (this pass)

- `ACTIVE_ACCOUNT_STATUSES` throughout, no `== ACTIVE`; timestamp ranges are
  bounded at the department's midnights with the end day included; every
  division guards zero.
- The CSV goes through `SafeCsvWriter`; the export re-runs the report under the
  PII gate; every by-id read is org-scoped.
- The scheduler re-checks the owner and PII recipients, uses the department's
  date, is email-only, and rolls back one report's failure alone.
- Frontend: wire casing matches; a second Generate is refused; exports use the
  snapshot that produced the report; tables carry the reflow tiers and labels;
  no `window.confirm`; dialogs do not close on an outside click; the evaluation
  page guards edits across saves.

### Not read (scope, stated plainly)

The call-volume helpers inside `CallTrackingService`; the PDF layout;
`platform_analytics.py`; several report renderers checked only for dates and
derived numbers; the evaluation editors (sections, items, workflow) and the
rest of `EvaluationsPage.tsx` from line 330; the co-located tests.

### Completion gate (pass 6)

| Check                                                   | Result                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                   |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                         |
| new backend tests                                       | ✅ 6, each failed on the unfixed code                      |
| report, analytics, roster and inventory backend tests   | ✅ 1,970 passed, 1 skipped                                 |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                   |
| reports and analytics frontend tests                    | ✅ 319 passed in 39 files; 16 new tests, each failed first |

---

## Pass 5 (2026-10-20) — one member could take the analytics dashboard down for the whole organization (2 fixed, 1 flagged)

Lens for this pass: the update-payload discipline of B4–B15 driven through the real
handlers, then — because the null probe came back clean — the other direction: what a
client-supplied value does when it is _read back_. The module has one update route
(`PATCH /reports/saved/{id}`) and three analytics routes; the 2,439-line report service
and the schedule helper were scanned for dead names and read at the saved-report paths.

**Saved-report `PATCH` (clean).** A real change saves and answers 200 (a rename; a schedule
switched on and then off, which sets and clears `next_run_date`), and `null` for every field
of `SavedReportUpdate` behaves: the two NOT NULL columns (`name`, `is_scheduled`) answer 400
and keep their value, and the nullable ones are accepted. The handler commits and refreshes
before it responds, so the GF2-1 shape (a flushed row returned with an expired `updated_at`)
is not present. No code change; the nine cases are kept as a regression file.

### RPT2-1 — MEDIUM — a non-string `error_reason` in one stored event broke `/analytics/metrics` for everyone — ✅ FIXED

`POST /analytics/track` is open to any authenticated member and stores a client-supplied
`metadata` dict. `GET /analytics/metrics` builds its failure breakdown by using
`metadata["error_reason"]` (or `["reason"]`) as a dictionary key. A dict or list is
unhashable, so the line raised `TypeError`; the bad row is stored, so **every later
`/metrics` call for the organization answered 500** — for every holder of `analytics.view`,
on every event filter, until someone deleted the row by hand. Reproduced over HTTP: a
`check_in_failure` event with `{"error_reason": {"a": 1}}` (and again with a list), then
`GET /analytics/metrics` → 500. A very long string was not an error but was echoed into the
response as a key, up to 500 times.

**Fixed** with `_failure_reason(metadata)`: the reason is used only if it is a non-empty
string, is cut to 100 characters, and is otherwise counted as `unknown`. Strings behave as
before (`error_reason`, then `reason`).

### RPT2-2 — LOW/MED — `/analytics/track` stored metadata of any size — ✅ FIXED

The request body limit is 60 MB (`MAX_REQUEST_BODY_SIZE`), and the route had no bound of its
own, so one member could store a row that size, repeatedly, and `/analytics/export` returns up
to 1,000 rows including their metadata. **Fixed** with a validator on `AnalyticsEventCreate`
that answers 422 for metadata over 4,096 bytes serialized; the client posts a handful of short
keys (device, timestamp, an error type and message). There is still no per-caller rate limit
on the route: one is not added because members check in from a shared station network, where a
per-IP limit would drop legitimate events silently (the client discards failures), and a
per-user one is a design call. Noted, not built.

Tests: `tests/test_analytics_endpoints_integration.py` (8) and
`tests/test_saved_report_update_endpoints_integration.py` (9). With the endpoint change
stashed, 4 of the 8 analytics cases fail (dict, list, long reason, oversized metadata); the
other 13 pass either way. 0 of the 17 are selected under the unit job's marker expression.

### RPT2-3 — MEDIUM — nothing in the application writes an analytics event, so the dashboard reads zeros — ✅ FIXED 2026-10-25

Owner chose option 1, recorded server-side (`app/services/qr_check_in_analytics.py`): the
self-check-in page's first load records one `qr_scan` per member per event, and
`POST /events/{id}/self-check-in` records `check_in_success`, or `check_in_failure` with one
of four fixed reasons. Manual officer check-ins are not counted. The uncalled client
trackers named below, and `analyticsApiService.trackEvent`, were deleted on 2026-12-12
(#5170); `POST /analytics/track` stays on the server. Original finding below.

`/analytics/metrics` and `/analytics/export` read the `analytics_events` table, and the
`AnalyticsDashboardPage` (per-event at `/events/:id/analytics`, and the admin route) renders
them. The only writer in the repository is `POST /analytics/track`, whose only client is
`analyticsService.trackEvent`, which is reached through `trackQRScan`, `trackCheckInSuccess`,
`trackCheckInFailure`, `trackQRView` and `trackQRPrint` — **and none of those five is called
by any page or component** (searched `frontend/src` excluding tests). The server never
creates an `AnalyticsEvent` itself either: `self_check_in` and `check_in_attendee` do not
write one. So on an installation where nobody has called the API by hand, the screen reports
zero scans, zero check-ins and an empty error breakdown, which is indistinguishable from a
department that simply has not used QR check-in.

This is the CLAUDE.md #19 shape in reverse: a reader with no writer. Mirrored to
`docs/KNOWN_LIMITATIONS.md` (RPT2-3) with the options (emit server-side from the check-in
handlers, wire the five client calls, or retire the page), and a correction is added under
the existing accepted entry _"Events — There Is No Per-Event Analytics Panel"_, which says
the per-event QR check-in analytics "cover the need" on the assumption that they are fed.
Not fixed here: which events to count, and where, is a metric definition.

### Observation, not changed

A failed check-in whose metadata is empty or missing is skipped by the breakdown rather than
counted as `unknown`, and the sample is the latest 500 failures, so the breakdown need not sum
to `failed_check_ins`. Harmless today, since no failure events exist (RPT2-3).

### Verified good ✅ (this pass)

- **Nothing unreferenced.** The AST scan (counting `tests/`, `scripts/`, `alembic/`) over the
  three endpoint files, the report and schedule services, the model and the schema found no
  unused name or method, and no `noqa` / `TODO`.
- **Gating.** `reports.manage` on saved-report create / update / delete, `reports.view` on
  list / run / generate, the PII gate (`_enforce_report_pii_permission`) on save, update, run
  and generate; `analytics.view` on metrics and export; `settings.manage` on platform
  analytics. `/track` is open to any member by design.
- **Org scoping.** Every by-id read of a saved report filters `organization_id`; every
  analytics query filters it, including the time-to-check-in self-join.

### Not read (scope, stated plainly)

The report generators inside `reports_service.py` (the roster, training, attendance, compliance
and department-overview builders) were left to their dedicated suites, which pass; the
scheduled-delivery task was covered by `test_saved_report_delivery.py`; `platform_analytics.py`
was read for its gate only; the `modules/reports` frontend was not read.

### Completion gate (pass 5)

| Check                                                           | Result                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8 app/ tests/`                                            | ✅ exit 0, no output                                               |
| `black --check app/ tests/`                                     | ✅ 1857 files unchanged                                            |
| `isort --check` (changed files)                                 | ✅                                                                 |
| `mypy app/api/v1/endpoints/analytics.py`                        | ✅ no issues                                                       |
| Related backend suites (14 files incl. the org-scoping ratchet) | ✅ 180 passed                                                      |
| New files                                                       | ✅ 17 pass; 4 fail without the fix; 0 under the unit job's markers |
| `check_route_permissions.py --strict`                           | ✅ 0 errors, 0 warnings                                            |
| Frontend                                                        | n/a — no frontend change                                           |

---

## Pass 4 (2026-08-09) — invariants re-verified; RPT-7 reconfirmed defensive-only

Re-verified: RPT-1 (cross-org aggregate leak) and RPT-2 (`_safe_int` filter
guards) hold; RPT-3 PII gate (`_enforce_report_pii_permission`) intact on
`/generate` and `/saved/{id}/run`; `SavedReport` has no enum columns (latent-500
lens N/A); both files E712-free.

**RPT-7 re-examined and deliberately left flagged.** The candidate was adding the
`except ValueError → 400` wrapper to `/generate` and `/run`. Traced both paths:
`generate_report` returns a dict and the endpoint already maps `"error"` → 400
(reports.py 106); dates/filters are Pydantic-validated (422, not a handler
`ValueError`); the generators return `{"error": …}` rather than raising. So there
is **no `ValueError` path today** — the wrapper would be dead code, which
CLAUDE.md's anti-speculation guidance argues against. It stays a
defensive-consistency item for a future robustness sweep (best paired with a
generator that actually raises), not a rotation-tick addition.

**Still flagged (unchanged):** RPT-6 (completion % can exceed 100% in the
shared-requirement double-enrollment case — the numerator fix risks skewing the
common case), RPT-5c (inventory float→Decimal, with FIN-7).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a.

---

## Pass 3 (2026-08-09) — RPT-3 confirmed resolved; 4 E712 swept

Re-verified the module: RPT-1 (cross-org aggregate leak) and RPT-2 (`_safe_int`
filter guards) hold; **RPT-3 confirmed RESOLVED** — the PII-report gate landed
earlier this session via the owner read-permission decision
(`PII_REPORT_PERMISSIONS` + `_enforce_report_pii_permission` on `/generate` and
`/saved/{id}/run`, `/available` filters the catalog). Update-bypass stays clean
(`SavedReportUpdate` exposes no org/`created_by`/`report_type`).

**Latent-500 lens clean:** `SavedReport` (the analytics model) has **no** enum
columns — `report_type`/`schedule_frequency` are `String`, so no free-string→ENUM
path; the report generators return `{"error": …}` handled explicitly at the endpoint.

### RPT2-1 — NIT — 4 boolean-column E712 swept — ✅ FIXED

`reports.py` (`SavedReport.is_active`) and `platform_analytics.py`
(`Event.is_cancelled` ×2, `EventRSVP.checked_in`) carried `== True/False  # noqa: E712`
comparisons; converted to `.is_(...)`. Both files are now E712-free.

### Still flagged (unchanged)

- **RPT-6** — `requirement_breakdown` completion % can exceed 100% in the
  shared-requirement + double-enrollment case; the numerator fix risks skewing the
  common-case metric, so it stays flagged rather than auto-applied.
- **RPT-7** — `/generate` and `/run` lack the `except ValueError→400` wrapper; no
  generator raises `ValueError` deterministically today (they return `{"error"}`), so
  it's a defensive-consistency item for a robustness sweep, not a live fault.
- **RPT-5c** — inventory float→Decimal (with FIN-7), other polish.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · report/analytics tests **108 passed** (DB-free; the
`db_session` errors are unrelated files matched by the `-k` substring).

---

## Pass 2 (2026-08-08) — six-lens sweep — no code change

Re-verified all four pass-1 fixes hold: RPT-1 (every query in
`platform_analytics.py`/`analytics.py` filters `organization_id ==
current_user.organization_id`; platform analytics is per-org, not global; no raw
SQL beyond a literal `timestampdiff` unit), RPT-4 (`str()`-consistent org compare),
RPT-5a (completion divides by `counted_records`), RPT-5b (`total_checkins`
period-bounded). The six-lens sweep confirmed the module is **clean of any
cross-tenant leak, IDOR, update-bypass, or cross-org write** — the dominant risk in
a reporting module:

- **Read-leak lens (the big one):** every by-id / `IN (...)` read resolves through
  an org-scoped anchor — event-attendance aggregates use org-scoped `event_ids`,
  apparatus maintenance uses org-scoped `apparatus_ids`, admin-hours/user/category
  joins hang off org-filtered entries, pipeline steps/progress hang off org-scoped
  pipeline/prospect ids, and a client-supplied `pipeline_id` is itself org-filtered.
  No client-supplied member/category id is read without an org anchor.
- **Update-bypass:** `SavedReportUpdate` exposes no org/`created_by`/`report_type`
  field, so the mass `setattr` on the org-scoped fetch can't reassign tenancy.
- **`*_name`:** all have fallbacks (member→username, course→id, type/station→
  "unknown"); none are unpopulated.

### Flagged (no drive-by fix)

- **RPT-3 — ✅ RESOLVED (owner decision, 2026-08-09)** — `member_roster` returns
  email + membership_number and `pipeline_overview` returns applicant name/email/PII,
  so a `reports.view` holder without `members.view`/`prospective_members.view` could
  read PII they couldn't fetch directly. `reports.py` now maps those two report types
  to their source-record read permission (`PII_REPORT_PERMISSIONS`) and enforces it
  in `/generate` and `/saved/{id}/run` via `_enforce_report_pii_permission` (403 if
  missing); `/available` hides PII reports the caller can't run. Aggregate reports
  stay at `reports.view`. Covered by `tests/test_read_permission_gates.py`.
- **RPT-6 (new, LOW) — `requirement_breakdown` completion % can exceed 100%.** The
  numerator counts `RequirementProgress` rows while the denominator counts
  `distinct(ProgramEnrollment.user_id)`; with no unique `(user_id, program_id)`
  enrollment constraint, a member double-enrolled in two programs that share a
  requirement contributes 2 to the numerator but 1 to the denominator. The
  mechanical fix (`count(distinct(user_id))` in the numerator) only matters in that
  shared-requirement + double-enrollment case; **flagged rather than auto-applied**
  because changing a multi-join aggregate's numerator risks skewing the common-case
  metric and the misfire is a cosmetic >100% display, not an integrity bug.
- **RPT-7 (new, LOW) — `POST /generate` and `/run` lack the `except ValueError→400`
  wrapper.** No generator raises `ValueError` deterministically today, so there's no
  single-line mechanical fix; the endpoints should adopt the standard try/except
  pattern in a robustness sweep. Also noted: `department_overview.total_checkins`
  counts check-ins on cancelled events (the paired `total_events` filters
  `is_cancelled`) — a defensible metric choice, left as-is.

**No code changed.** The reporting surface is tenant-safe; the verifications and the
three recorded flags are the deliverable.

---

## Scope

Tier B: the open findings. The #1 risk for a reporting module — cross-org
aggregate leakage — was already closed (RPT-1) and re-confirmed, along with the
"platform analytics is actually per-org" finding and the no-injection posture.
This pass fixed the typing and correctness items and re-flagged the PII policy
call.

## Findings

### RPT-4 — LOW — Inconsistent org-id typing in `_generate_annual_training` — ✅ FIXED

Two comparisons used the raw `UUID` object (`User.organization_id ==
organization_id`, same for `TrainingRecord`) while every other method compares
against `str(organization_id)` — the column is `String(36)`. It works today
because `str(uuid)` equals the stored form, but it's dialect-fragile. **Fix:**
normalized both to `str(organization_id)`.

### RPT-5a — LOW — `completion_rate` skewed low (numerator/denominator mismatch) — ✅ FIXED

`_generate_training_summary` computed `completion_rate = completed_count /
len(records)`, but `completed_count` only counts records belonging to a **tracked**
(active, non-exempt, non-deleted) member — while `len(records)` includes records
for departed/exempt members. So the rate was diluted by records the numerator
could never count. **Fix:** count `counted_records` (records attributed to a
tracked member) and divide by that, aligning numerator and denominator.
**1 regression test added** proving an untracked member's record no longer inflates
the denominator (1 completed / 2 tracked = 50%, not 1/3 = 33%).

### RPT-5b — LOW — `department_overview.total_checkins` counted all-time — ✅ FIXED

Every other metric in the department-overview report is period-bounded
(`total_events` filters `Event.start_datetime` to the period), but `total_checkins`
counted every checked-in RSVP for the org **all-time**, with no period filter — so
a period report showed a lifetime check-in number next to period-scoped events.
**Fix:** join `EventRSVP → Event` and apply the same period bounds, so check-ins are
counted over events in the report period.

### RPT-3 — LOW/MED — Member/applicant PII at `reports.view` — 🚩 FLAGGED (permission-granularity policy)

`member_roster` (email + membership_number), `certification_expiration`
(certification_number/issuing_agency), and `pipeline_overview` (applicant email +
full name) all gate on the relatively low `reports.view`. Org-scoped, so not a
leak — but if member/applicant PII warrants a stronger grant, `reports.view` is
too weak. A permission-granularity decision (a `reports.view.pii` sub-grant, or
redaction for plain `reports.view`), not a drive-by. Recorded in
`KNOWN_LIMITATIONS.md`.

### RPT-5c — LOW — Remaining polish — 🚩 FLAGGED

`_generate_inventory_status` sums `float(current_value)` (belongs with the
codebase-wide FIN-7 float→Decimal refactor); `apparatus_status.last_inspection_date`
is hardcoded `None` (needs a maintenance-record lookup to populate — an
incomplete-feature gap, not a correctness bug). Unchanged.

## Cleanup applied

Swept all **14** `== True`/`== False  # noqa: E712` suppressions in
`reports_service.py` to `.is_(True)`/`.is_(False)` (including one inside a
`case()` expression) — the AP-2 pattern, honoring Pitfall #10.

## Verified good ✅ (re-confirmed)

- RPT-1 (`department_overview` open-minutes-items joins `MeetingMinutes` for the
  org filter) and RPT-2 (`_safe_int` guards `year`/`expiring_soon_days`) hold.
- `platform_analytics.py` fully org-scoped despite the name; all 11 endpoints
  authed; no client-supplied group-by/column selectors; the only export is JSON
  (no CSV-injection surface).

## Documentation

`docs/module-audit/reports-analytics.md` updated: RPT-4/RPT-5a/RPT-5b resolved;
RPT-3 and the RPT-5 polish items stand.

## Future development

1. **RPT-3** — a PII-tier permission or redaction for plain `reports.view`.
2. **RPT-5c** — inventory float→Decimal (with FIN-7); populate
   `apparatus_status.last_inspection_date` from maintenance records.

## Completion gate

| Check                     | Result                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `flake8` (service + test) | ✅ 0 violations                                                                                                   |
| `black --check`           | ✅ formatted                                                                                                      |
| `tsc --noEmit`            | ✅ n/a — no frontend change                                                                                       |
| backend tests             | ✅ `test_reports_service` **11 passed** (+1 new `TestTrainingSummaryCompletionRate`). No DB needed for this file. |
