# Application Review — Compliance / Skills (Tier B)

**Prefix:** `CS2` · **Iteration:** B22 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-26 (pass 5), 2026-11-30 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-11 (pass 9)

---

## Pass 9 (2026-12-11) — online knowledge-test credit, the read-only template view, and three pass-8 leftovers: 4 fixed, 1 flagged

### Scope

New since pass 8 (`e708cb159..origin/main`), in this module's paths:

- **Online knowledge-test credit in the grader** (`cf7240819`, #5016):
  `load_knowledge_test_attempts` and the `knowledge_test` branch of
  `_grade_member_requirement` in `training_compliance.py`, and its wiring into
  every grader that loads evaluation credits. The compliance side read here is
  the annual report (`AnnualComplianceReportService`, including its as-of
  cap), `compute_org_compliance_tally` and `grade_members`. The knowledge-test
  routes and the attempt cap are B18's.
- **The read-only template view** (`cf7240819`): `SkillTemplateReadOnlyView`
  in `SkillTemplateBuilderPage.tsx` and the `/training/skills-testing/templates/:id`
  route, which now renders it.
- **The Training header** (`9c37f69a4`) on Active Skill Test, My Skill Test
  Result, Skills Testing and the compliance configuration page. CS8-F2 and
  CS8-F4's retry notices survived the merge.
- **The compliance-module side of the monthly emails** (`6f69815a1` to
  `82e86622f`): the `monthly_emails` column and send table, the config
  schemas, `_settled_monthly_emails`, the preview route's gate, and
  `compliance_member_notices` now grading every day for the lapse dates. The
  emails themselves, the preview and the threshold-profile inversion
  (`091e419ee`, `77ffe61f6`) were reviewed under B18 (training.md → Pass 9)
  and are not repeated.
- **Scheduled task timing** (`b4fbfe8fb`): the three compliance tasks are
  daily, so running at the set time changes nothing for them except that a
  restart past 06:30 now catches the auto reports up once.

Then pass 8's open list and flags. Each fix has a test that was red on the
unfixed code.

### Fixed — backend

#### CS9-1 — LOW — The attestation history wrote into the audit row's own data — ✅ FIXED

**Where:** `backend/app/services/compliance_officer_service.py`
(`get_attestation_history`; pass 8's unnumbered open item).

**Before:** it added `audit_log_id` and `timestamp` to the `event_data` dict it
had loaded, which is the audit row's own value. The column is plain `JSON`, so
nothing was written back, but a read was changing an audit record in memory.

**Now:** it builds the response from a copy. Only top-level keys are added, so
a shallow copy is enough.

**Test:** `test_compliance_skills_pass9.py` (unit).

### Fixed — frontend

#### CS9-F1 — LOW — The read-only template view printed "null" — ✅ FIXED

**Where:** `frontend/src/pages/SkillTemplateBuilderPage.tsx`
(`SkillTemplateReadOnlyView`).

**Before:** the API stores each criterion with `model_dump()`, so a passing
score, maximum score or time limit left empty arrives as `null`. The view
tested `!== undefined`, so a scored step with no pass mark read
"Pass: null/10", and a time-limit step with no limit read "nulls".

**Now:** each is tested with `!= null`; the scored step reads "Max: 10".

**Test:** `SkillTemplateBuilderPage.test.tsx` → "shows nothing for a score or
time limit stored as null".

#### CS8-F7 — LOW — The builder's checkboxes were hand-styled — ✅ FIXED

All five checkboxes in the builder (the two template-wide settings, a step's
"Critical", a statement's "Read inside the time limit" and the viewer
positions) carried a re-typed
class string; they now use `form-checkbox` (Pitfall #17), keeping their own
top margins. **Test:** `SkillTemplateBuilderPage.test.tsx` → "draws every
checkbox with the form-checkbox utility".

#### CS8-F6 — LOW — Start Skill Test's "Change" and "Remove" links had no touch target — ✅ FIXED

Both underlined text buttons now carry `touch-target-phone`, so they are 44px
on a phone or touch screen and unchanged under a mouse. **Test:**
`StartSkillTestPage.test.tsx` → "carry the touch-target utility".

### Flagged (`KNOWN_LIMITATIONS.md`)

- **CS9-2 (LOW) — A failed online knowledge test reads "In progress".** In the
  new `knowledge_test` branch, any attempt in the window that is not a
  submitted pass grades the requirement `in_progress`, a submitted failure
  included, until the window closes, even with no attempts left. Reproduced
  with one failed attempt. The member counts as not compliant either way; the
  label is the decision.

### Still hold

Re-read and still present: CS6-3 (`skills_testing_service.py:457`, a pass
mark is ignored on a sheet with no points), CS6-4 (`skill_evaluations.py` reads
`allowed_evaluators` only to list the evaluators' names, not on a shift
sign-off), CS6-8 (the auto
report is due only when `today.day == effective_day`; `b4fbfe8fb` covers a
restart, not a day the backend was down), CS6-9 (`revert_test_pass_from_pipeline`
still resets to not started), CS6-F4 (`useAutoSave` has no flush on leaving),
CS6-F9 (local 80/50 colours on the officer dashboard, seven sites), CS6-F14 (the
config route still admits `settings.manage` or `compliance.manage`), CS7-10
(`_email_report` still adds the standing recipients), CS7-11 (`POST /tests`
checks the candidate's org, not their status) and CS8-5 (quarterly reports are
monthly). CS6-F3 and CS7-4 were not re-run.

### Open (LOW, recorded here only)

- CS8-F8: `ComplianceOfficerDashboard.test.tsx`'s main `beforeEach` still
  installs defaults without `mockReset` (Pitfall #28). No failure seen.
- CS9-F2: the read-only template view omits "Count Pass/Fail steps toward the
  overall percentage", the result disclosure and release settings and the
  extra viewers. The passing percentage it shows means different things
  depending on the first.
- CS9-3: an online knowledge-test pass is graded completed with no expiry
  date, so it never appears on an expiring list; its renewal comes only from
  the requirement's window. That is B18's design to confirm.

### Verified good ✅

- **Pitfall #29:** every grader that loads evaluation credits now also loads
  knowledge-test attempts, one for one (12 call sites), so the matrix, the
  dashboard, the member's own page, the annual report, the forecast export and
  the monthly emails grade a linked requirement the same way. The annual
  report trims attempts to its as-of cap as it does evaluations.
- **Pitfall #14:** `load_knowledge_test_attempts` filters
  `organization_id`, the member ids and the requirement ids. The attestation
  history still checks the org on the row and in its data.
- **Gates:** `check_endpoint_permissions.py --strict` reports 0 errors and
  0 warnings over 2,439 handlers. The preview route needs `settings.manage`
  or `compliance.manage`, plus `training.manage` for the two named reports.
  The read-only template route keeps `training.manage`.
- **Cache:** `/compliance/` and `/training/skills-testing/tests` are in
  `UNCACHEABLE_PREFIXES`; the preview is a POST.
- **Update payloads (Pitfall #1):** `monthly_emails` replaces the stored
  settings whole and is normalized on write; positions added on save are
  checked in-org (#14c).
- **Rules:** the org-scoping, log-call-shape, CSV-writer, LIKE-escaping,
  account-status and import-time-clock sweeps pass. No new LIKE, CSV export
  or log call with arguments in the delta.

### Not read

- The knowledge-test routes and attempt cap in `cf7240819`
  (`knowledge_tests.py`, `training_program_service.py`) beyond the grader
  wiring; they are B18's.
- The monthly email services (`monthly_training_*.py`) beyond the config
  write path; B18 read them.
- No skills-testing backend route or service changed, so none was re-read
  line by line; pass 7 and 8 stand.

### Completion gate

- **Backend**, from `backend/`: `flake8`, `black --check` and
  `isort --check-only` clean on the two changed files;
  `scripts/mypy_ratchet.py` 0 errors, matching the baseline;
  `check_endpoint_permissions.py --strict` 0 errors, 0 warnings.
  `pytest -k "compliance or skill or attestation"` with
  `DB_NAME=intranet_test`: 1,452 passed, 1 skipped (pywebpush not installed).
  The six rule sweeps: 48 passed. The new file collects under the unit job's
  marker expression.
- **Frontend**, from `frontend/`: `npm run typecheck`,
  `npm run typecheck:tests` and `eslint src --max-warnings 0` clean; prettier
  clean on the changed files. The skills-testing and compliance pages, the
  skills-testing store and the touch-target sweep: 29 files, 369 passed. Each
  new test passes alone with `-t`. `npm run build` is clean;
  `check-initial-bundle.mjs` reports 404.7 KB gzipped, inside the 407.0 KB
  budget.

## Pass 8 (2026-12-05) — a second release notice, failed loads read as missing, and a double-tapped viewer grant (9 fixed, 1 flagged)

### Scope

No skills-testing or compliance file changed on the backend since pass 7. Of
the 40 backend commits since 2026-12-01, eight touched `scheduled_tasks.py`,
all for other tasks. On the frontend, four in-scope commits landed: the
skills-testing store's session reset and load sequencing, "Exc" on the
compliance print page, and the officer dashboard's narrow-screen layout. None
has a defect.

The pass then took pass 6 and 7's open items: CS6-6's second half (release
notifying again), a real race test for one of the release/save/cancel locks,
and the routes and screens pass 7 did not reach. Both reads were delegated,
and every fix was checked against the code before it was recorded. Each fix
has a test committed before it and seen red on the unfixed code. No grading
rule and no permission check changed.

### Fixed — backend

#### CS8-1 — MED — Release told the candidate a second time — ✅ FIXED

**Cause.** Release is accepted under every release mode. Under the default
`on_completion` mode the officer's Complete or Validate already made the result
readable and told the candidate; pressing Release then sent the same notice
again (CS6-6's open half).

**Fix.** `release_test_results` reads the candidate's view before setting
`released_at`, and notifies only when the result goes from hidden to readable
(Pitfall #36). Release → return → validate → release, and release before
validation, each notify once; an offline replay of Complete is refused by the
CS6-6 lock and sends nothing. A control test confirms `on_release` still
notifies once.

#### CS7-3 — race test added

`test_skill_test_release_race.py` (integration) releases one test from two
real connections, holding the first between its locking read and its commit.
Exactly one notice is sent. With the locking read swapped for a plain `SELECT`
the test sent two, so it does detect the race. CS7-2 and CS7-5 are still proven
by the statement each route issues.

#### CS8-2 — LOW — The summary's "tests this month" counted the UTC month — ✅ FIXED

`get_testing_summary` counted from the first of the UTC month, so a 22:00 test
on a New York department's last day of a month counted toward the next month.
It now counts from the department's midnight on the 1st.

#### CS8-3 — LOW — Two grants of the same viewer at once answered 500 — ✅ FIXED

Both requests missed the existing-grant lookup and the second insert hit
`uq_skill_test_viewer`. The insert now runs in a savepoint; on the collision
the second request re-reads the first one's grant under a lock and answers with
it, with no second audit entry (the CS7-8 shape). `test_skill_test_viewers.py`'s
session stub gained no-op `begin_nested` and `flush`; no assertion changed.

#### CS8-4 — LOW — Two `# type: ignore` comments removed — ✅ FIXED

`create_or_update_config` now raises if the row it just saved cannot be read
back, rather than silencing the `Optional`; `_csv_points` narrows its value
before `float()`. Output is unchanged.

### Fixed — frontend

#### CS8-F1 — MED — Start Skill Test read a failed template load as "none published" — ✅ FIXED

Online, with no sheets saved on the device, a failed load said "No published
templates found", and a `?template=` hand-off was toasted as "That test is no
longer available". The picker now shows the error with Try again, and the
hand-off waits for a list that loaded.

Follow-up (Devin review on #4981): Try again itself undid two parts of that.
The store clears the error the moment a reload starts but leaves the list
empty until the server answers, so the hand-off was settled, and refused,
while the retry was still in flight; it now also waits while a load is
running. And the one flag that guarded the offline preparation was spent by
the cache lookup after the failed load, so sheets recovered by Try again were
never kept on the device; the cache lookup and the download of the published
sheets are now tracked separately, and the download runs the first time a
published list arrives. `StartSkillTestPage.retry.test.tsx` covers both
against the real store.

#### CS8-F2 — MED — A failed load of the member's own result said it wasn't theirs — ✅ FIXED

Any failure, a dropped connection included, read "This skills test either
doesn't exist or isn't one of yours", with no retry. The page now shows the
error with Try again and a way back to My Training.

#### CS8-F3 — MED — Report History read a failed load as "No reports generated yet" — ✅ FIXED

The list now shows the error with Try again, and overlapping reloads (Refresh,
generate, delete) show only the latest.

#### CS8-F4 — LOW — A failed open of a test was plain text — ✅ FIXED

It is now an alert with Try again, beside "Back to skills testing".

#### CS8-F5 — LOW — Four dashboard sections had no Try again — ✅ FIXED

ISO readiness, record quality, attestations and the forecast showed their error
with no way to reload, and never cleared it before a new load. Each now clears
it and offers Try again, as the annual report already did.

### Flagged (owner decision, in `docs/KNOWN_LIMITATIONS.md`)

- **CS8-5 — LOW/MED — "Quarterly" auto reports are monthly reports.** With the
  frequency set to quarterly, `run_compliance_auto_reports` generates a monthly
  report on the report day in Jan, Apr, Jul and Oct, covering the month just
  ended, not the quarter. The settings screen says "on day N of each quarter".

### Still hold

CS6-8 (a missed monthly run is never regenerated), CS7-10 (a manual re-send also
goes to the standing list) and CS7-11 (a test can be opened for a member who has
left) were re-read and still hold. CS6-3, CS6-4, CS6-9, CS6-F3, CS6-F4, CS6-F9
and CS6-F14 were not re-run.

### Open (LOW, recorded here only)

- CS8-F6: Start Skill Test's "Change template" and candidate "Change" buttons
  are text links with no 44px touch target on a phone.
- CS8-F7: the builder's "Require all critical criteria to pass" checkbox uses a
  hand-written class string rather than `form-checkbox` (Pitfall #17).
- CS8-F8: `ComplianceOfficerDashboard.test.tsx`'s main `beforeEach` installs
  defaults without `mockReset` (Pitfall #28). No failure seen.
- `get_attestation_history` writes two keys into the loaded `event_data` dict
  in memory. Nothing is written back, but it should build a new dict.

### Verified good ✅

- Every compliance-officer route scopes to the caller's organization; the
  attestation history checks the org on the audit row and in its event data.
- Gates: officer routes need `training.manage` (contributed hours also
  `reports.view` / `compliance.view`); config writes need `settings.manage` or
  `compliance.manage`; profile foreign keys are checked in-org (#14c).
- Skills-test viewers, delete, discard and update are org-scoped; viewers refuse
  the candidate and the examiner; update locks the row and validates
  `requirement_id` in-org.
- Both CSV exports use `SafeCsvWriter`; every LIKE goes through `like_pattern`
  with `ESCAPE`; no double-formatted log calls; member queries use
  `ACTIVE_ACCOUNT_STATUSES`.
- The template builder round-trips `require_all_critical` as an explicit
  boolean on create and update, and the scorecard reads the grader's value
  (CS7-9).
- Builder, Start Skill Test, the attestation form and the config page's email
  dialog guard against a double submit; profile and config updates send `null`
  to clear.

### Completion gate

- Backend, from `backend/`: `flake8`, `black`, `isort` clean on the changed
  files; `mypy_ratchet.py` 0 errors; `check_endpoint_permissions.py --strict` 0
  errors, 0 warnings. `pytest -k "skill or compliance"`: 1421 passed, 1 skipped
  (pywebpush not installed). The sweep tests (org scoping, log shape, import-time
  clock, CSV writer, LIKE escaping, capacity locking) plus the new files: 118
  passed. The unit job's marker expression collects the 3 unit tests and none of
  the integration ones.
- Frontend, from `frontend/`: `npm run typecheck`, `npm run typecheck:tests`,
  `eslint src --max-warnings 0` clean; prettier clean on changed files; 31
  files, 376 tests passed; each new test passes alone with `-t`; the build is
  clean and the initial bundle is 407.0 KB, the same as main.

## Pass 7 (2026-12-01) — the routes and screens pass 6 left unread (20 fixed, 2 flagged)

Lens for this pass: what pass 6 did not read line by line. On the backend that was
the remaining skills-test routes (save, release, cancel, return, email, duplicate,
offline create, the response) and the compliance officer's reports. On the frontend
it was the templates and records tabs, starting and retaking a test, the member's
Skills Testing page, the officer dashboard, the requirements config page, Member
Training Status, skill evaluations and the practical-skills setting. Each fix has a
test that went red on the unfixed code first.

### Fixed

- **CS7-1 — MED — the emailed scorecard still matched results the way CS6-1 did.**
  `email_test_results` matched each section and step by id _or_ name, so a failed
  critical step behind a passed namesake was mailed as PASS under a FAIL result. It
  now uses the service's `_find_section_result` / `_find_criterion_result`
  (`test_compliance_skills_pass7.py`).
- **CS7-2 — MED — a save read the test without a lock.** `PUT /tests/{id}` read the
  row plainly, so a save running beside Complete, Validate or Void passed the
  completed-test mark lock (CS6-2), `expected_version` and the not-yet-validated
  check, then wrote its marks over the result just filed. It now reads through
  `_lock_test_for_transition`, row only, so it cannot invert complete's order.
  `_lock_test_for_transition` also re-reads with `populate_existing`, so a row the
  session already held is not judged from its stale copy.
- **CS7-3 — MED — Release read the test without a lock** (CS6-6's open half). Two
  releases at once both saw `released_at` empty and both notified the candidate. It
  now locks the row.
- **CS7-4 — MED — returning a test kept its earlier release.** Release is allowed
  before validation and return checked only `validated_at`, so under the "on
  release" setting a returned test stayed visible to the candidate as pending, and
  the re-scored result became visible the moment it was validated, with no officer
  releasing it. Return now clears `released_at` / `released_by`. Recorded in
  `docs/KNOWN_LIMITATIONS.md` for the owner to confirm.
- **CS7-5 — LOW/MED — Cancel read the test without a lock.** A cancel racing an
  officer's Complete could leave a test cancelled, passed, validated and credited. It
  now locks the row. The cancel and save docstrings now say what
  `_authorize_test_write` allows: a member examiner drives a practice or official
  test until an officer validates it.
- **CS7-6 — MED — the compliance officer's reports filed admin hours by UTC year and
  month.** Contributed hours, the annual and monthly reports' admin-hours summary and
  the effectiveness summary used UTC bounds with an inclusive `23:59:59` end, so an
  evening shift on 31 December counted toward the next year, while the member's own
  compliance (`admin_hours_service`) used the department's day. They now use the
  department's midnight with a half-open end (`_department_period_bounds`;
  `test_compliance_skills_pass7_integration.py`).
- **CS7-7 — LOW — duplicating a template with a long name was a 500.**
  `"<name> (Copy)"` overflowed `String(255)`. The base name is now trimmed to fit.
- **CS7-8 — LOW — two deliveries of the same offline create at once gave one a 500.**
  The loser's insert hit the primary key. The insert now runs in a savepoint, and on
  a collision the loser re-reads the winner under a lock and answers as a replay,
  through the same ownership check (409 for anything else).
- **CS7-9 — LOW — the scorecard read a missing `require_all_critical` as true; the
  grader read it as false.** The response now sends the value the grader uses,
  `bool(...)` of the snapshot's field (Pitfall #29).
- **CS7-F1 — MED/HIGH — a failed review-queue load read as "Nothing waiting on you".**
  `loadTests` kept the previous rows and set only a global error no screen read, and
  answered in arrival order. The Needs Validation deep link then told an officer the
  queue was clear, and the shared store could show the department's tests on a
  member's My Results. Loads are now sequenced, a failure clears the rows and sets
  `testsError`, and both screens show the error with Try again
  (`components/training/LoadFailedNotice.tsx`).
- **CS7-F2 — MED — a failed templates load read as "No templates found"** and offered
  the library import; a slow Draft list could land under Published. Same fix, for
  the officer tab and the member's Available Tests.
- **CS7-F3 — MED — Release on the records tab could be sent twice.** The row's
  button is now disabled while its release is in flight.
- **CS7-F4 — MED/LOW — the records tab offered Release on a result awaiting
  acceptance**, which the scorecard refuses. It is now hidden there too.
- **CS7-F5 — MED — two taps on Duplicate made two copies.** Guarded.
- **CS7-F6 — MED/LOW — two taps on Retake started two practice tests.** Guarded.
- **CS7-F7 — MED — Member Training Status could export one month under another's
  name.** Loads are sequenced, a failure clears the rows and offers Try again, and
  the export is named after the period the rows were loaded for.
- **CS7-F8 — MED — a failed config load showed the built-in thresholds as the
  department's.** The Thresholds, Profiles and Auto Reports tabs now show the error
  and Try again in place of the form. The existing malformed-config test asserted
  the defaults were shown; it now asserts the error, the change this fix makes.
- **CS7-F9 — LOW/MED — the report Email dialog could send twice.** Send is disabled
  while sending, and the dialog is now a labelled modal with a named close button.
- **CS7-F10 — LOW/MED — a failed annual report took the year picker with it.** The
  header and the labelled year picker stay, the error has `role="alert"` and a Try
  again button, and year loads are sequenced.
- **CS7-F11 — LOW — two more failed loads read as empty or editable.** Skill
  evaluations said "No skills defined yet"; the practical-skills setting offered a
  Save against an unknown current method. Both now show the error with Try again.

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **CS7-10 — LOW — "Email this report to…" also sends to every configured
  recipient.** `_email_report` always adds `report_email_recipients`; the reply
  counts only the typed addresses and `emailed_to` is overwritten.
- **CS7-11 — LOW — `POST /tests` accepts a candidate of any account status.** The
  picker filters to current members; a direct request can open an official test for
  a separated member, which credits their pipeline once validated (Pitfall #32).

### Not done

- CS7-2, CS7-3 and CS7-5 are proven by the statement each route issues (as
  `test_capacity_locking.py` does), not by two connections racing.
- The attestation history colours on the officer dashboard use local 80/50 cut-offs,
  the same pattern CS6-F9 records; left with that entry.

### Completion gate

- Backend, from `backend/`: flake8, black and isort clean on every changed file; the
  new files (14 tests) and every test file covering skills testing, the compliance
  officer, capacity locking, request bounds, the permission registry, org scoping,
  log shape and import-time clocks: 1708 passed, serially, random order;
  `scripts/check_endpoint_permissions.py --strict` 0 errors.
- Frontend, from `frontend/`: `npm run typecheck`, `npm run typecheck:tests` and
  `eslint src --max-warnings 0` clean; prettier clean on changed files; every
  changed or added test file plus the integrity sweeps, 95 files / 930 tests passed;
  each new test also passes alone with `-t`.

## Pass 6 (2026-11-30) — grading, locking and dates, read end to end (9 fixed, 8 flagged)

Lens for this pass: the business logic passes 1–5 did not read line by line. On the
backend that was grading (`skills_testing_service`), the test lifecycle
(complete, update after completion), the records filter, threshold writes and the daily
member notices. On the frontend it was the member's results list, the template builder
and the two scorecard views. Each fix has a test that went red on the unfixed code first.

### Fixed

- **CS6-1 — HIGH — two steps sharing a label, or two sections sharing a name, were graded
  from the first one's mark.** `_find_criterion_result` / `_find_section_result` matched
  by id _or_ text and returned the first hit, so a failed critical step behind a passed
  namesake read as passed and the test passed. They now match by id, and fall back to
  the text only for a stored result that has no id (`test_compliance_skills_pass6.py`).
- **CS6-2 — MED — a completed test's marks could be rewritten.** `PUT /tests/{id}` on a
  completed test accepted new `section_results` under the stored result, validation and
  release, so the scorecard and the filed outcome disagreed. Marks are now locked once a
  test is completed (400 with "return the test to the examiner to re-score it");
  notes still save.
- **CS6-5 — LOW/MED — the records tab's From/To dates were UTC days.** An evening test in
  a US department fell under the next day. `_apply_test_filters` now uses the
  department's day bounds (`local_range_utc`), for the list and for its CSV export.
- **CS6-6 — MED — `complete_test` read the row without a lock.** Two taps on Complete, or
  an offline replay beside a live tap, both saw the test in progress. It now takes the
  attempt-capacity lock and the row lock in validate's order before reading.
- **CS6-7 — MED — an inverted threshold pair could be stored.** The schemas checked the
  pair only when both halves were in one payload. A partial config update, or a profile
  override of one half against the org's other half, stored at-risk above compliant,
  which leaves the at-risk band empty. The service now checks the pair as the grader will
  read it (400).
- **CS6-10 — LOW — one failed member notice re-sent the department's earlier ones.** The
  sent-log was committed once at the end, so a failure rolled back every earlier
  member's row and they were emailed again next run. It now commits after each member
  who was sent something (`test_compliance_skills_pass6_integration.py`).
- **CS6-F1 — MED — My Results opened the examiner's scorecard.** A filed result opened
  `/training/skills-testing/test/:id`, which shows every mark and note before release.
  It now opens `/training/my-skill-tests/:id`, which applies the template's disclosure
  and release settings; a test still running opens as before.
- **CS6-F5 — MED — a template that failed to load drew an empty edit form.** Save Draft
  would then have written that empty form over the stored template. The page now shows
  the error and a Try again button in place of the form.
- **CS6-F11 — MED — the scorecard views matched results the way CS6-1 did.** Both pages now
  use `utils/skillResultMatch.ts`, which matches by id the way the backend does.

### Flagged (owner decisions, in `docs/KNOWN_LIMITATIONS.md`)

- **CS6-3 — MED.** A pass mark is ignored on a sheet with no points. Pass/fail steps with
  `score_pass_fail_criteria` off and `passing_percentage=80` give `(None, 'pass')` with
  all five steps failed. That was reproduced at `skills_testing_service.py:445`.
- **CS6-4 — MED.** A skill's `allowed_evaluators` is not enforced on shift sign-offs. A
  shift officer outside the list filed a passed check-off (reproduced). This is the
  setting-without-a-reader shape of Pitfall #19.
- **CS6-8 — LOW.** A scheduled monthly report is due only when `today.day ==
effective_day`, so a failed or missed run is never regenerated
  (`scheduled_tasks.py`).
- **CS6-9 — LOW.** Voiding one of two validated passes resets the requirement to not
  started, although another skills test still credits it
  (`revert_test_pass_from_pipeline`).
- **CS6-F3 — MED.** Opening a live test and doing nothing marks it resumed, and autosaves
  it after 30 seconds, whoever opened it (`useAutoSave.ts:64`,
  `ActiveSkillTestPage.tsx`).
- **CS6-F4 — MED.** Up to 30 seconds of scoring is lost on leaving or refreshing the
  scoring screen, because nothing flushes the autosave on the way out.
- **CS6-F9 — MED.** The annual report colours its percentages from local 80/50
  cut-offs, not from the department's thresholds or `requirements_at_risk`
  (Pitfall #29; `ComplianceOfficerDashboard.tsx`).
- **CS6-F14 — LOW-MED.** The requirements-config page admits `settings.manage` or
  `compliance.manage`, but its endpoints require other permissions
  (`training.manage`, `reports.view`, `reports.manage`). So an officer can open
  screens whose data or actions are refused.

### Not done

- CS6-6's second half: releasing results can notify the candidate again. It was not
  reproduced this pass.
- The other frontend items from the read (load errors shown as empty states, the
  builder's `template_require_all_critical`, double-tap guards on Retake and Duplicate)
  are left for the next pass.

**Completion gate (pass 6):**

- Backend: `flake8`, `black --check` and `isort` clean on every changed file. The mypy
  ratchet is at 0, matching the baseline, and `check_endpoint_permissions.py --strict`
  reports 0 warnings.
- 1,398 backend tests selected by `skill or compliance` pass. The new unit file
  collects under the unit job's marker expression and the integration file does not.
- Frontend: `typecheck` and `typecheck:tests` clean, and eslint and prettier clean on
  the changed files. 4,372 Vitest tests in `src/pages` and `src/utils/skill*` pass.
- One existing test changed: `test_update_profile_threshold_override_can_be_reset_to_default`
  feeds the extra config read the threshold check makes.
- Environment note: the sandbox database was behind main (`credited_seat`). I ran
  `alembic upgrade head` and `repair_schema.py` before the run.

## Pass 5 (2026-10-26) — a null on two template fields was stored and unreadable (1 fixed)

Lens for this pass: the update-payload contract (omit = keep, `null` = clear, a value =
set) driven through the real handlers, the method of B18–B21, on the three update routes
this module owns that write a model row: `PUT /training/skills-testing/templates/{id}`,
`PUT /training/skills-testing/tests/{id}` and `PUT /compliance/config/profiles/{id}`.
(`PATCH /training/skill-evaluations/{id}` was covered with training in B18; the
nfpa, facilities and grants compliance routes belong to their own features.) A test
reads each route's schemas from the application's OpenAPI document, builds a row from
the model, and sends `null` for every field. A field must be refused (exactly 400 or 422,
value unchanged) when its column is NOT NULL or its response cannot hold `None`; anything
else must be accepted, and a column that was given a value first must be empty afterwards.
39 derived cases plus one real-change test; compliance profiles came back clean.

### CS2-2 — LOW/MED — a null `visibility` or `require_all_critical` on a skill template was stored and the template became unreadable — ✅ FIXED

Both are nullable columns with a default, behind response fields that are plain `str` and
`bool`. `PUT /templates/{id}` with either as `null` committed it, and every later read of
the template failed response validation (500) until the row was repaired by hand. **Fixed**
with `RefusesNull` on `SkillTemplateUpdate`: a null is now a 422, an omitted key still
keeps the stored value, and the template builder never sends one (its update type excludes
null for both). Unrelated to who may edit a template; only what a null does.

### Checked and left alone

- `overall_score`, `result` and `status` on a **skill test** are refused with a 400 for any
  value, null included: a test's outcome is computed by completing it, never set by saving
  it (owner decision SKT4-7). The derived test names `overall_score` in
  `_REFUSED_BY_DESIGN` with that reason. `result` and `status` are NOT NULL and already
  refused.
- All 55 endpoints in `skills_testing.py`, `compliance_config.py`, `compliance_officer.py`
  and `skill_evaluations.py` (29, 12, 8 and 6) carry an auth dependency (an AST scan).

### Not done

- `PUT /compliance/config` (the department-wide config, not a row) and the
  `compliance-exempt` action are not in the derived test.
- The harness is a fifth copy and should move to a shared helper; it now also builds its
  own candidate user (a skill test is refused to its own candidate) and reads columns
  through Core.
- The other five checklist dimensions were not re-run beyond the scan above; passes 1–4
  stand, including the full client-FK audit.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
`isort` clean on the changed files · `mypy` on `schemas/skills_testing.py` clean · no
frontend change · new `test_skills_compliance_update_endpoints_integration.py` 40 pass, 0
selected under the unit job's marker expression; 2 cases failed before the schema change
(`SkillTemplate.visibility`, `SkillTemplate.require_all_critical`) · 1,079 tests selected
by `skill|complian|model_updates` pass. **Environment note:** the first run of that group
showed 4 failures (`Unknown column 'events.guest_check_in_token'`); they reproduce on a
clean `main` and were the sandbox database sitting behind the migrations. `main` currently
has **two Alembic heads**, so `alembic upgrade head` refuses and `alembic upgrade heads` was
needed; see the PR.

---

## Pass 4 (2026-08-09) — full FK re-audit: zero gaps; no code change

Ran a fresh, exhaustive client-FK audit across every `create_*`/`update_*` writer
in all four services plus the three endpoint files (a sub-agent traced each against
its request schema and model). **No missed client-FK write** — every FK that
reaches a persisted column is validated in-org before the write:

- **Skill tests** — `create_test`/`update_test` validate `template_id` and
  `candidate_id` via org-scoped selects (404 if not in org), `requirement_id` via
  `_validate_requirement_link`, and `examiner_id` is server-set; `SkillTestUpdate`
  exposes no `candidate_id`/`examiner_id`/`template_id`, so the `setattr` loop can't
  rebind tenancy. `add_test_viewer` proves its `user_id` in-org before storing
  (Pitfall #14c, quoted in-code). CS-10 (examiner≠candidate) and CS-8
  (`assert_different_person`) both hold.
- **Compliance config/profiles** — `create_profile`/`update_profile` route every
  client FK (`required/optional_requirement_ids`→`TrainingRequirement`,
  `role_ids`→`Position`, `admin_hours_requirements[].category_id`→
  `AdminHoursCategory`) through `_validate_profile_fks` (org-scoped, raises on any
  `wanted − found`); `config_id` is server-derived and `ComplianceProfileUpdate` has
  no `config_id`, so the parent can't be rebound. This is the "config/profile FK
  re-validation on update" the prior pass added — re-confirmed covering both paths.
- Attestation/report writers persist only server-derived actor/org ids;
  `training_compliance.py` is read/evaluate-only.

**Latent-500 lens N/A** (no strict enum columns — statuses are validated strings /
config-driven); **E712-free** (CS2-1 swept both in pass 3).

Open items unchanged, both product/feature: **CS-8 attestation** (server-side
recompute / dual-control — a workflow change) and **CS-9 monthly windowing** (a
data-layer feature).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a · `test_skill_test_update_guard.py` **2 passed** (DB-free).

---

**Backend:** `endpoints/skills_testing.py` + `skills_testing_service.py`,
`endpoints/compliance_officer.py` + `compliance_officer_service.py` +
`training_compliance.py`, `endpoints/compliance_config.py` +
`compliance_config_service.py`
**Prior audit:** `docs/module-audit/compliance-skills.md` (iteration 22) — CS-1–7
fixed; CS-8 (skills self-cert fixed; attestation SoD open); CS-9 (injection +
input-validation fixed; monthly-window + recipient allow-list + officer #6 open).

---

## Pass 3 (2026-08-09) — verified clean; CS-9 recipient audit confirmed; 2 E712 swept

Re-verified: **CS-10** — `_authorize_test_write` (`skills_testing.py:111`) still
refuses `examiner == candidate` ("You cannot score or complete your own evaluation",
wired at 1234/1376); `test_skill_test_update_guard.py` 2/2 pass. **CS-9 recipient
audit CONFIRMED** — the recipient allow-list was resolved earlier this session
(Decision 2): `_email_report` now calls `audit_external_recipients`
(`compliance_config_service.py:354`), logging every send to a non-member address.
CS-1..CS-7, CS-11 hold.

**Latent-500 lens N/A:** the compliance-config and skills-testing models have **no**
strict enum columns (statuses are stored as validated strings / driven by config),
so there's no free-string→ENUM path.

### CS2-1 — NIT — 2 boolean-column E712 swept — ✅ FIXED

`compliance_config_service.py:196` (`TrainingRequirement.active`) and
`skills_testing_service.py:366` (`SkillTest.is_practice`, in the attempt-limit
count) carried `== True/False  # noqa: E712`; converted to `.is_(...)`. Both files
now E712-free.

### Still flagged (unchanged)

- **CS-8 attestation** — self-attestation has no server-side recompute / dual-control
  (a workflow change). **CS-9 monthly windowing** — monthly reports still return the
  annual dataset relabeled (data-layer feature).

> **Update 2026-10-05:** both are now closed — CS-9 with the monthly window, and
> CS-8's attestation with a server-computed percentage (see
> `docs/module-audit/compliance-skills.md` → CS-8).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_skill_test_update_guard.py` **2 passed** (DB-free).

---

## Pass 2 (2026-08-08) — six-lens sweep

Re-verified pass-1 (CS-9 officer #6 UUID normalization; CS-8 skills self-cert
`assert_different_person` on `create_test`; config/profile FK re-validation on
update). **2 fixes.**

### CS-10 — MED — A candidate could score & complete their OWN official skills test — ✅ FIXED

`create_test` enforces `assert_different_person(examiner, candidate)` — an
instructor can't create a test where they're the candidate. But the **scoring**
mutations (`PUT /tests/{id}` = `update_test`, `POST /tests/{id}/complete` =
`complete_test`) authorize only through `_authorize_test_write`, which returns
early for anyone with `training.manage` and **never checked actor ≠ candidate**.
Officers routinely hold `training.manage` _and_ get tested for higher certs — so
officer B, named candidate on a test officer A created, could enter their own
`section_results` and complete it, self-crediting the linked pipeline/cert
requirement. The guard's own docstring already states "a candidate gets no write
access," so this was a bypass, not a design choice. **Fix:** `_authorize_test_write`
now blocks a non-practice test whose `candidate_id == actor` **before** the officer
short-circuit (practice stays exempt — uncredited peer drills). The two callers are
exactly the credit-granting mutations, so nothing else is over-blocked. 3 DB-free
regression tests.

### CS-11 — LOW — Compliance report always reported 0 at-risk / 0 non-compliant — ✅ FIXED

`generate_annual_report` computes each member's `status`
(`compliant`/`at_risk`/`non_compliant`) but its `executive_summary` emitted only
`fully_compliant_members`. The consumer (`compliance_config_service`) reads
`exec_summary.get("at_risk_members", 0)` / `("non_compliant_members", 0)` — so the
stored report **and its email** always showed **0** at-risk and **0** non-compliant,
silently understating risk (the `.get(..., 0)` prevented a crash, so it went
unnoticed). **Fix:** aggregate the per-member statuses and emit both keys in
`executive_summary`. Verified by inspection against the already-tested consumer
path; the aggregation is a straight `sum(... == "at_risk")` over `member_compliance`.

**Flagged (unchanged, deferred):** CS-8 attestation SoD / dual-control
(`create_attestation` writes a client `compliance_percentage`, bound-only, no
recompute/second-approver), CS-9 recipient allow-list (report email accepts
arbitrary external addresses — PHI-adjacent), CS-9 monthly windowing (monthly
report reuses the full-year dataset, mislabeled). Lenses 1/3/4 clean:
`SkillTestUpdate` exposes no `candidate_id`/`examiner_id`/`template_id` (blind
setattr can't reassign FKs); the one updatable FK (`requirement_id`) is re-validated
on update; every read/write org-scoped; endpoints wrap service calls in
`handle_service_errors` (ValueError→400).

---

## Scope

Tier B: the open items on this PHI-adjacent surface. The cross-member PHI leaks
(CS-1), XC-1 (CS-3), CSV injection (CS-4), email HTML injection (CS-6), and the
skills self-certification SoD (CS-8 skills half) were re-confirmed fixed. This pass
fixed the one latent correctness item and verified the rest are genuinely deferred
product decisions.

## Findings

### CS-9 (officer #6) — LOW — ISO-readiness hour aggregation fragile to a UUID `user_id` — ✅ FIXED

`get_iso_readiness` builds `member_ids` as a set of `str(id)` and `member_hours`
keyed by those strings, then compared each training record with
`if record.user_id not in member_ids` and incremented `member_hours[record.user_id]`.
`TrainingRecord.user_id` is a `String(36)` column, so at runtime `record.user_id`
is already a `str` and it works — but if it ever arrived as a `UUID` (a refactor,
a different load path), the membership test would silently miss and the member's
hours would be **dropped from the whole ISO/FSRS readiness computation**. **Fix:**
normalize `uid = str(record.user_id)` once and use it for both the membership test
and the dict key — behavior-neutral today, robust against the type drift. **1
regression test added** (a UUID-typed `user_id` still counts toward its category).

### CS-8 (attestation) — MED/LOW — Self-attestation has no server-side recompute / dual-control — 🚩 FLAGGED (behavior change)

Re-confirmed and re-scoped: `create_attestation` stores a client-supplied
`compliance_percentage`. The value is **already range-bounded** at the schema
(`AttestationCreate.compliance_percentage: Field(ge=0, le=100)`), so an absurd
number can't be stored — but there is still no server-side recompute against the
actual compliance data and no second approver, so a compliance officer can attest
a figure they chose within [0,100]. Closing it needs a computed value or
dual-control — a workflow change. Already in `KNOWN_LIMITATIONS.md` (CS-8).

### CS-9 residual — 🚩 FLAGGED (feature / policy, unchanged)

- **Monthly windowing** — monthly reports still return the annual dataset
  relabeled; a real monthly view needs `generate_annual_report` to accept a month
  window (data-layer feature). Deferred.
- **Recipient allow-list** — ✅ RESOLVED (owner decision, 2026-08-09). Restricting
  recipients to org-member emails would break legitimate external auditors, so the
  owner chose _allow any recipient, but audit-log each external send._
  `_email_report` now calls the shared `audit_external_recipients`
  (`app/utils/external_recipients.py`), which classifies recipients against org
  membership (work + personal email, case-insensitive) and writes one
  `external_recipient_send` audit event listing every out-of-org address, with the
  acting user threaded through `generate_report`/`email_existing_report`. Covered by
  `tests/test_external_recipient_audit.py` (7 tests). (The saved-report
  `email_recipients` on the reports module is stored schedule config with no live
  send path yet; when that path is built it should call the same helper.)
- `records_with_certification` mislabel (ambiguous-intent) left as-is.

## Cleanup applied

Swept all 4 `== True`/`== False  # noqa: E712` suppressions in
`compliance_officer_service.py` to `.is_(...)`.

## Verified good ✅ (re-confirmed)

- CS-1 (non-officer confined to own skills tests), CS-2 (template by-id visibility),
  CS-3 (`_validate_profile_fks`), CS-4 (`_csv_safe`), CS-5 (zero-requirement
  compliant), CS-6 (email escape), CS-7 (threshold ordering), CS-8 skills
  (`assert_different_person` on the examiner≠candidate path) all hold.
- No cross-tenant IDOR; officer reads take no target member id; XC-3 clean; no SQL
  injection; division-by-zero guarded.

## Documentation

`docs/module-audit/compliance-skills.md` updated: CS-9 officer #6 fixed; CS-8
attestation clarified (schema already bounds the value); monthly/recipient stand.

## Future development

1. **CS-8 attestation** — server-side recompute or a second approver.
2. **CS-9** — monthly report windowing; recipient allow-list decision.

## Completion gate

| Check                     | Result                                                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (service + test) | ✅ 0 violations                                                                                                                                                             |
| `black --check`           | ✅ unchanged                                                                                                                                                                |
| `tsc --noEmit`            | ✅ n/a — no frontend change                                                                                                                                                 |
| backend tests             | ✅ `test_training_compliance` + `test_iso_readiness_framing` + `test_compliance_officer` **95 passed**; `test_iso_readiness_user_scoping` **1 passed** (new). No DB needed. |
