# Application Review — Training (Tier B)

**Prefix:** `TR2` · **Iteration:** B18 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-23 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8)

---

## Pass 8 (2026-12-05) — double-sent notices, the review queue, and failed loads read as empty: 18 fixed, 3 flagged

### Scope

New since pass 7:

- `1f2a4773a`: a requirement excused for the whole period reads "Excused" and
  counts as met;
- `5ee7caf9e`: members on leave, and the compliance export;
- `dfd7d4946`: its training parts;
- `70c581875`: photo metadata stripped from uploads.

The pass then worked through the open lists of passes 6 and 7. Both reads
were delegated, and every finding was re-checked against the code before it
was recorded. Each fix has a test that was red on the unfixed code. TR2-36
and TR2-37 are unused.

### Fixed — backend

#### TR2-28 — MED — Pressing "process alerts" during the daily run sent every notice twice — ✅ FIXED

`process_alerts` stamps each tier after sending it and commits at the end. A
second run that read the records before the first one committed found every
tier unstamped and sent each notice again (pitfall #36). A run now takes the
department's `cert_alert_run` lock before loading the organization, and its
record reads are locking reads. The second run waits, then sees the first
run's stamps.

**Test:** `test_cert_alert_concurrent_runs.py`.

#### TR2-29 — MED — A progress page opened during the weekly sweep expired or reset an enrollment twice — ✅ FIXED

The page decided on an enrollment it had loaded earlier. Its snapshot did not
show that the sweep had already acted, so it acted again and sent the notices
again. Each expiry and reset now re-reads the enrollment under its lock and
checks the condition again before acting. The sweep counts only the expiries
it actually made.

**Test:** `test_program_sweep_page_race.py`.

#### TR2-30 — MED — An edit to a pending self-report skipped the department's limits — ✅ FIXED

A member could file 3 hours of an allowed type, then edit it to 40 hours of a
type the department does not accept, and the edit could be approved. An edit
that touches the hours or the type is now held to the same limits as a new
self-report.

**Follow-up (review comment 4817788611):** the check
also caught drafts, so a draft whose type the department later stopped
accepting could not be saved even for a notes-only change. It now applies
only to a submission in review (pending or revision requested). A draft
saves as it stands, and `submit_draft` still refuses one outside the limits
when it is filed. Tests: `test_training_submission_edit_limits.py`.

#### TR2-31 — MED — The per-member report graded differently from the profile card — ✅ FIXED

`/training/reports/user/{id}` listed two kinds of requirement as pending: one
still in its catch-up period, and a session requirement with no session held
yet. It also graded former and compliance-exempt members. The report now
follows the card's rules (pitfall #29). The tier exemption is unchanged
pending TR2-6.

#### TR2-32 — LOW — A requirement period could name a day its month does not have — ✅ FIXED

The create and update schemas now refuse days such as June 31 and February 30. February 29 is still allowed. The base schema does not check, so a
requirement already stored with such a day still lists.

**Follow-up (review comment 4817788526):** the update schema's check refused
an edit that only resent a stored legacy boundary, and the editor resends
every period value, so a requirement stored as ending June 31 could not be
renamed. The update path now checks the edit against the stored requirement:
a boundary the edit leaves alone is kept, and one moved onto a missing day
is refused with a 422 naming the half that moved. The requirement editor
flags that boundary, resends the edit without it and saves the rest. Tests:
`test_requirement_period_day_edit.py`, `test_requirement_period_day_exists.py`
and `RequirementModal.save.test.tsx`.

#### Lint suppressions removed

Seventeen `# noqa: E711/E712` filters in the training files were rewritten
with `.is_()`. The results are unchanged.

### Fixed — frontend

#### TR2-38 — MED — The review queue's record editor showed the submission, not the record — ✅ FIXED

A record corrected on the member's history page reopened with its old values.
Saving any other field then sent the stale values over the correction. The
editor now loads the record and fills from it.

#### TR2-39 — MED — An emptied hours box saved 0 hours — ✅ FIXED

An empty box is now refused, with a message on the field (pitfall #1).

**Follow-up (review comment 4817788459):** the refusal held back the whole
edit, so a new instructor did not save while the hours box was blank. Under
the single-save rule, unusable hours are now left out of the update along
with the credit hours derived from them. The other corrections save, the
editor stays open with the hours flagged, and the queue reload waits until
the editor closes. Test: `ReviewSubmissionsPage.review.test.tsx`.

**Follow-up (review comment 4818802470):** after that partial save the
editor still compared against the record as it was before the save, so a
field put back to its earlier value on the next save was not sent, and the
first save's value stayed. The record returned by the partial save is now
the baseline for the next one.

**Follow-up (review comment 4818820815):** taking up the response only as
the baseline left a box showing its old value when the response carried
another officer's correction, and the next save sent the old value back.
Each box other than the hours that the officer has not changed since the
request now takes the stored value too. A box typed in since keeps the
typing, and the refused hours keep their text and flag.

#### TR2-40 — MED — The pipeline picker had no stale-response guard — ✅ FIXED

Switching program could show the first program's requirements under the
second. Approving then sent one program's requirement against the other. The
picker now uses only the newest load.

#### TR2-41 — LOW-MED — Twelve labels on the review page were not tied to their fields — ✅ FIXED

#### TR2-42 — MED — Override hours of 0 failed the approval — ✅ FIXED

The server refuses 0 override hours, so an approval carrying them failed.
Zero is now refused in the form. Overrides are sent with approvals only, so a
value left in the box no longer fails a rejection.

#### TR2-43 — MED — `useLoadData` showed a failed load as "nothing configured" — ✅ FIXED

**Where:** five Training Enhancements sections and the competency heat-map.

**Before:** the hook swallowed load errors. These screens showed an empty
state, and the effectiveness tallies showed zeros.

**Now:** the hook returns the error and uses only the newest response. All
six callers show a failure notice with Try again.

#### TR2-44 and TR2-45 — MED — Training Programs and External Training showed a failed load as empty — ✅ FIXED

Both offered "create your first" on a load that had failed. They now show the
failure with Try again.

#### TR2-46 — MED — The External Training mappings dialog kept the previous provider's rows — ✅ FIXED

Opened on a second provider, the dialog still showed the first provider's
rows, and kept them if the load failed. Saving could then send a mapping from
one provider against the other.

Each load now starts empty, only the newest answer is used, and a failure is
shown.

#### TR2-47 — MED — The member history page had no guard between members — ✅ FIXED

An earlier member's records could land under the next member's name. The page
now uses only the newest load, and the `eslint-disable` on that effect is
gone.

#### TR2-48 and TR2-49 — LOW to LOW-MED — The Files dialog — ✅ FIXED

The dialog no longer offers an upload on a voided record, which the server
refuses. A failed file load now shows the failure, not "No attachments yet."

#### TR2-50 — LOW-MED — A failed enrollment load read "not enrolled in any program" — ✅ FIXED

### Flagged (`KNOWN_LIMITATIONS.md`)

- **TR2-33 (LOW-MED) —** Shift Compliance and the training grader start a
  rolling window on different days. An existing scheduling test pins the Shift
  Compliance start, so this goes to the scheduling review (B19).
- **TR2-34 (MED) —** Reversing an approval commits partway through. A
  double-click can void the record twice and send "approval reversed" twice.
  The fix is a restructure of the reversal.
- **TR2-35 (LOW) —** The per-member report ignores an error reading the
  department's tier settings, which drops every tier exemption without a log.
- TR2-24 to TR2-27 are unchanged.

### Open (recorded here only)

- **TR2-51 (LOW) —** The Files dialog's upload is a `<label>` around a hidden
  input, so a keyboard user cannot reach it.

### Verified good ✅

- **Excused for the whole period:**
  - The flag is set on all five grader branches, and the met counts are
    unchanged.
  - It reaches the matrix, the card, the legend and the CSV/PDF export.
- **`dfd7d4946`:** the bulk-create announcement counts completed records and
  is sent after commit. Course totals count completed hours.
- **Photo metadata:** both training upload paths strip it.
- **Already fixed:**
  - The waiver PATCH already checks end after start; that item was fixed on
    main.
  - Monthly Status was fixed by B22 pass 7.
- **Rules:**
  - The pitfall sweep tests pass.
  - The updated record editor sends cleared fields as `null`.

### Completion gate

- **Backend:**
  - `flake8`, `black` and `isort` are clean on the changed files.
  - `mypy_ratchet.py` reports 0 errors.
  - `check_endpoint_permissions.py --strict` reports 0 errors.
  - The training, program, cert-alert, requirement, compliance-export and
    related files: 1,979 passed. Three tests fail only when parallel workers
    share the local database; each passes when run on its own.
  - The sweep tests and new tests: 131 passed.
- **Frontend:**
  - `typecheck`, `typecheck:tests` and `eslint src --max-warnings 0` are
    clean.
  - 103 files, 1,189 tests passed.
  - The build is clean. The initial bundle is 406.9 KB.

## Pass 7 (2026-12-01) — programs and enrollment, cert alerts, the review queue and the requirement editor: 6 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the backend:
  - `training_program_service.py` (programs, enrollments, progress, import);
  - `training_session_service.py`;
  - the rest of the training endpoints (programs, sessions, enhancements,
    module config, cert routes) with their permission gates;
- the frontend:
  - the submission review queue;
  - the requirement and record modals;
  - External Training, Training Enhancements, Training Programs;
  - the training-event wizard.

`cert_alert_service` was already reviewed in Notifications pass 6, so its open
items there (NOTIF2-12, NOTIF2-13) are not repeated. Both reads were
delegated, and every finding was re-checked against the code before it was
recorded. Each fix has a test that was red on the unfixed code.

### Fixed — backend

#### TR2-18 — MED — A member who had left could be enrolled — ✅ FIXED

`enroll_member` checked only the organization, and the enroll picker's
eligibility filtered only `deleted_at`. A retired, dropped or archived member
was offered as "eligible", then enrolled, and sent a notice. Both now refuse
departed members (`DEPARTED_STATUSES`). Members on leave or suspended are
still allowed, which is TR2-24. Test: `test_training_pipeline_deactivation_rules.py`
→ "a departed member is not enrolled or offered".

#### TR2-19 — MED-LOW — A deactivated program still took new enrollments — ✅ FIXED

Deactivating a program withdraws its members, because "nobody can finish a
pipeline that has left every list". Enrolling in it by id was still accepted
and created an active enrollment. `enroll_member`, which every enrollment
path goes through, now refuses an inactive program. Test: as TR2-18 → "a
deactivated program takes no new enrollments".

#### TR2-20 — LOW-MED — Importing a program failed with a 500 when two requirements shared a name — ✅ FIXED

The import matches each requirement to the department's own by name and
source with `scalar_one_or_none()`, but requirement names are not unique. Two
named "Annual SCBA Fit Test" raised `MultipleResultsFound`, which the route
does not catch, so the preview and the import both answered a bare 500. The
match now prefers an active requirement, then the oldest. The registry
import's existence check takes one row the same way. Test:
`test_training_program_import_duplicate_names.py`.

#### TR2-21 — LOW — An officer in both roles got two notices for one certificate — ✅ FIXED

At the 7-day tier, cert alerts appended the training-officer and
compliance-officer lists without removing duplicates. Someone holding both
roles got two bell entries and two CCs. The escalation path already removed
duplicates; the 7-day tier now does too. Test: `test_cert_alert_service.py`
→ "an officer in both roles is notified once".

### Fixed — frontend

#### TR2-22 — MED — Editing a requirement with no year pinned it to this year — ✅ FIXED

An annual requirement stored without a year means "the current year", and
the grader reads it that way. The requirement editor filled the year box with
this year when the stored year was empty, and sent it on every save. Fixing a
typo in such a requirement pinned it to 2026, so from January 2027 it would
still grade against 2026. An edit now keeps the stored year, empty included;
a new requirement still starts on this year. Test:
`RequirementModal.save.test.tsx` → "keeps an annual requirement without a
year yearless".

#### TR2-23 — MED — The review queue read "All caught up!" when its load failed — ✅ FIXED

The settings, the pending count and the list loaded in one `try`, and a
failure left the list empty. The officer saw "All caught up! No submissions
waiting for review" while entries were waiting. The list now has its own
error and Try again, and the settings load on their own. Only the newest
request may set the list, so switching view or filter cannot let an older
answer land last. Test: `ReviewSubmissionsPage.test.tsx` → "says the queue
could not be loaded".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **TR2-24 (LOW-MED) —** Whether a member on leave or suspended can be enrolled
  in a program.
- **TR2-25 (MED) —** Program notices (enrolled, phase advanced, completed,
  deadline passed, recertification reset) are in-app only, against the
  email-first rule (pitfall #18).
- **TR2-26 (MED-LOW) —** A member can set their own officer-verified or waived
  requirement back to not started, which reopens a completed enrollment.
- **TR2-27 (LOW) —** A new requirement defaults its year to the browser's
  current year rather than leaving it empty ("the current year").

### Open (recorded here only)

- The review queue's record editor fills from the submission rather than the
  record, so a record corrected elsewhere shows its old values. An emptied
  hours box saves 0.
- External Training's mappings dialog keeps the previous provider's data.
  Training Enhancements, Training Programs and the provider list show a failed
  load as empty (the shared `useLoadData` swallows errors).
- The queue's pipeline picker has no stale-response guard. Several labels on
  the review page are not tied to their controls. The override hours field
  allows 0, which the server refuses.
- `process-alerts` pressed during the daily run can double-send (no claim on
  the manual route).
- Opening a progress page during the weekly sweep can expire or reset an
  enrollment twice, sending its notices twice.
- Pass 6's open items were not re-checked.

### Verified good ✅

- **Routes:**
  - program, session, enhancement and module-config writes need
    `training.manage` or `events.manage`;
  - member routes are confined to the caller;
  - approve-by-token is org-scoped and refuses self-approval.
- **Org scoping:** every by-id read in programs, enrollments, approvals and
  attachments is org-scoped through its parent (#14), and client-supplied
  category and effectiveness ids are checked in-org (#14c).
- **Locking and idempotency:**
  - enrolling serializes on an org lock and a locking read (#27);
  - progress updates lock their row;
  - pipeline credit is idempotent on its ledger key (#36).
- **Cert alerts:** use the department's date, current members and officers,
  the email policy, and escaped HTML.
- **Frontend:**
  - the record editor and the requirement editor send cleared fields as null
    (#1), have in-flight guards, and pair their labels;
  - Training Programs guards stale loads;
  - the wizard locks submit before any request.

### Completion gate

- Backend:
  - `flake8`, `black --check` (all of `app/` and `tests/`) and
    `isort --check-only` on the changed files: clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - The training, program, enrollment, waiver, submission, compliance and
    cert-alert test files: 3,195 passed under `-n 3`. The 21 that failed or
    errored there (the workers share one local database) pass serially (277
    passed in their files).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the training pages, components and module: 911 passed in
    88 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — compliance grading, member stats, self-reports and the training screens (8 fixed, 5 flagged)

Earlier passes read schemas and update paths. This pass read the grader
(`training_compliance.py`), member stats (`training_service.py`), waivers and
self-reported training, and the member and officer training screens.
Backend candidates were reproduced against the real test database first; every
fix has a test that failed on the unfixed code.

### Flagged (in `docs/KNOWN_LIMITATIONS.md` → "Training — Decisions From App Review B18 Pass 6")

| Id    | Severity | Finding                                                                                                                     |
| ----- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| TR2-5 | MEDIUM   | A month entirely on leave still owes a month's share (the active-month floor), against the documented promise (reproduced). |
| TR2-6 | MEDIUM   | A tier's "Exempt from training requirements" is honoured by the per-member report only (reproduced).                        |
| TR2-7 | MEDIUM   | Auto-approved self-reports can satisfy requirements that credit by training type, with no reviewer (reproduced).            |
| TR2-8 | MEDIUM   | An officer can create or edit their own completed records; every other grant refuses the self case (reproduced).            |
| TR2-9 | LOW      | My Training's Certifications section and Upcoming disagree on renewed certificates; `/my-training` lists voided ones.       |

### Fixed — backend

- **TR2-10 (HIGH): an impossible period day took every grade in the
  department down.** A period of "March 1 to June 31", or an unset end day on a
  November–February window in a leap year, raised `ValueError` in the window
  helper every grade goes through: the matrix, the dashboard tally, My
  Training, the profile card and the notices answered 500 (reproduced). Each
  date is now built with its day held to that month's length in its own year.
  The schemas still accept the impossible pair (see Open).
- **TR2-11 (LOW): a certificate read expired on its expiration day on the
  member's stats card** while the grader and the evaluation data treat it as in
  force that day. The card now agrees. (This also settles the stats half of
  RPT2-34.)

### Fixed — frontend

- **TR2-12 (HIGH): re-editing a draft with a new attachment put the edit
  back.** After Save Draft the form re-seeded from the copy it had before the
  save, so "Course B" became "Course A" again and the next save sent A. It now
  re-seeds from the saved copy the server returns.
- **TR2-13 (MED): leaving an edit kept the old values as a new submission.**
  After Update, Cancel or deleting the submission being edited, the form became
  a fresh submission still filled in, so the next Submit filed a second copy of
  the same class. It is now emptied.
- **TR2-14 (MED): a refused save of the member-visibility settings said
  nothing.** It now says why.
- **TR2-15 (MED): duplicating a session-attendance requirement always failed**,
  and Duplicate dropped the chief-override setting. Both fields are now copied,
  and the overlap warning runs for the copy.
- **TR2-16 (MED): a failed load of the requirements page looked like an empty
  department**, inviting the officer to re-create requirements that exist. It
  now shows the error with Retry.
- **TR2-17 (LOW-MED): voided and cancelled certificates counted as Expired** on
  the history page (tile and filter) while their own rows hid the badge; the
  server counts completed records only. Only held certificates count now.

### Open (recorded here only)

- The requirement schemas and form accept a month/day pair that does not
  exist; the grader now copes, but the stored value still reads oddly.
  `scheduling_service`'s Shift Compliance copy of the period logic was not
  checked for the same crash.
- Monthly Status has no stale guard between months and keeps the previous
  month's rows (and exports them under the new month's name) after a failed
  load; the history page has no stale guard between members; the Files dialog
  on a voided record offers an upload the server refuses.
- The per-member training report lists catch-up and not-yet-held attendance
  requirements as pending, unlike the card's tally, and grades non-current and
  exempt members.
- Editing a pending self-report does not re-check the department's hour limit
  and allowed types; editing a waiver does not re-check end after start;
  reversing an approval skips the submitter lock the documented order takes.

### Verified good ✅ (this pass)

- Approving a submission runs once (row lock and status check); auto-approval
  resends are idempotent by `client_request_id`; the submitter and the crew
  recorder cannot approve their own entry.
- Every by-id read in the submission and waiver routes is org-scoped; waiver
  members and requirements are checked against the organization and self-grant
  is refused.
- Org graders use current account statuses; the detail and progress views take
  met and expired from the shared grader; waiver arithmetic and rolling windows
  use whole calendar months.
- Frontend: snake_case throughout; date-only values are pinned to UTC; My
  Training's percentages and hours come from the server; the approval page
  guards stale loads and double submits.

### Not read (scope, stated plainly)

`training_program_service.py` and `training_session_service.py`; most of
`endpoints/training.py` beyond record CRUD, stats, reports and progress;
`cert_alert_service`; ReviewSubmissionsPage and the record and requirement
modals' internals; ExternalTrainingPage, TrainingEnhancementsTab,
TrainingProgramsPage and the training-event wizard.

### Completion gate (pass 6)

| Check                                                   | Result                                                    |
| ------------------------------------------------------- | --------------------------------------------------------- |
| `flake8` / `black` / `isort` (changed files)            | ✅ clean                                                  |
| mypy ratchet                                            | ✅ 0 errors, matching the baseline                        |
| new backend tests                                       | ✅ 5, each failed on the unfixed code; 2 in the unit job  |
| training, compliance, waiver and submission tests       | ✅ 5,249 passed, 1 skipped                                |
| `npm run typecheck` / ESLint (changed files) / Prettier | ✅ clean                                                  |
| training page tests                                     | ✅ 506 passed in 44 files; 6 new tests, each failed first |

---

## Pass 5 (2026-10-23) — a null on a required training field was accepted by 13 update schemas (45 cases fixed)

Lens for this pass: the update-payload contract of B4–B17 (omit = keep, `null` = clear,
a value = set), driven through the real handlers rather than read off the code. The test
derives its cases instead of listing them: for each of 15 `PATCH` routes it takes the
fields the request schema accepts, finds the model column behind each, and sends a
`null` for every one. A field is expected to be **refused** when its column is NOT NULL
or its response field cannot hold `None` (a stored NULL there makes every later read of
the row a 500), and expected to **clear** otherwise. Passes 1–4 were not re-read; the
other five checklist dimensions were not re-run this pass.

**Result before the fix:** 46 of the 212 derived cases failed, all of them in the
"refused" group: the update schemas typed every field `Optional`, so `null` validated,
and what happened next depended on the handler. Where the column is NOT NULL the write
failed at the flush (500, the session rolled back). Where the column is nullable behind
a non-Optional response field it was **stored**, and the row then failed to serialize.
The "may be cleared" group (every nullable, response-safe field) passed in full.

### TR2-2 — LOW/MED — `null` on a required field accepted by 13 update schemas — ✅ FIXED

`RefusesNull` (new, `schemas/base.py`) is a base class whose `null_refused` set names the
fields that cannot be emptied; an explicit `null` for one is a 422 on that field, an
omitted key is untouched. Applied to `TrainingCategoryUpdate`, `TrainingCourseUpdate`,
`TrainingRecordUpdate`, `TrainingRequirementUpdate`, `ExternalTrainingProviderUpdate`,
`TrainingProgramUpdate`, `ProgramPhaseUpdate`, `ProgramMilestoneUpdate`,
`SkillEvaluationUpdate`, `InstructorQualificationUpdate`, `CompetencyMatrixUpdate`,
`RecertificationPathwayUpdate` and `MultiAgencyTrainingUpdate`, 45 field names in all
(`active`, `name`, `training_type`, `status`, `frequency`, `structure_type`,
`grace_period_days`, `sync_interval_hours` and so on). It is a class rather than a
`field_validator` assigned in each schema because mypy's pydantic plugin rejects an
untyped class attribute, and the version that did that failed the gate on 13 lines.

Deliberately **not** refused: `TrainingProgramUpdate.prerequisite_program_ids`. Its column
is nullable, the service stores an emptied list as NULL, and the response model turns NULL
back into `[]`, so `null` clears it by design and an existing test pins that. The derived
test lists it in `_CLEARS_BY_DESIGN` with the reason rather than special-casing the
schema. `allows_concurrent_enrollment` and `active` on a program were already answered
with a 400 by the service and are unchanged.

### TR2-3 — MED — the program edit modal could corrupt a program from the UI — ✅ FIXED

`PipelineEditModals.tsx` sent `warning_days_before: warnDays ? Number(warnDays) : null`,
so blanking "First warning (days before the due date)" and pressing Save sent a null for
a NOT NULL column. The existing component test `clears the program’s text, limits and
recert schedule` asserted `warning_days_before: null`, so the bug was pinned as the
expected behaviour.
The modal now refuses a blank first warning with a toast, sends the number, and the
`TrainingProgramUpdate` type no longer admits `null` for the field. The old test now
keeps the field and a new one asserts the update is not sent.

### TR2-4 — INFO — update routes the derived test does not cover — OPEN

Fifteen routes are covered. Not covered, and not reviewed under this lens:
`CertAlertSettingsUpdate`, the three `External*MappingUpdate` schemas,
`MemberCompetencyUpdate`, `TrainingModuleConfigUpdate`, `ProgramEnrollmentUpdate`,
`RequirementProgressUpdate`, `SkillCheckoffUpdate`, `TrainingSessionLinkageUpdate`,
`SelfReportConfigUpdate`, `SkillTemplateUpdate`, `SkillTestUpdate`,
`TrainingRequirementEnhancedUpdate` and `ProgramRequirementUpdate` (whose `PATCH` answers
422 on nullable fields and was left for a separate look). The harness takes a route as one
line in `_ROUTES`; adding these is mechanical and is the next training pass.

**Completion gate (pass 5):** `flake8 app/ tests/` 0 · `black --check app/ tests/` clean ·
`isort` clean · `mypy` on the four changed schema modules clean · `npm run typecheck` 0 ·
`npm run lint` 0 · `prettier --check` clean on the three changed frontend files · new file
`test_training_update_endpoints_integration.py` 212 pass (46 failed before the fix; one of those, `prerequisite_program_ids`, was
reclassified as a clear-by-design case rather than fixed, leaving the 45 above) with the 1,401 other tests selected by
`train|program|recert|competen|instructor|multi_agency|model_updates|external_train`:
**1,613 passed** · `PipelineEditModals.test.tsx` 26 pass · collected under the unit job's
marker expression: 0 (all marked `integration`). `npm ci` was needed first: the sandbox
`node_modules` lacked `@tiptap/*`, which `package.json` declares.

---

## Pass 4 (2026-08-09) — TR-6: external-credential decrypt now fails closed

The actionable half of the TR-6 residual — making the external-provider credential
decrypt **fail closed** — is a clean, contained security fix, and pass 4 lands it.

### TR-6 (decrypt) — LOW/MED — `_decrypt_field` swallowed a tamper/wrong-key failure — ✅ FIXED

**What:** `ExternalTrainingSyncService._decrypt_field`
(`external_training_service.py`) decrypts a provider's stored `api_key`/`api_secret`
right before `_get_auth_headers` sends them to the external LMS. It caught
`except Exception: return value` — the broadest possible catch — so a **genuine**
GCM authentication failure (`InvalidTag` — tampered ciphertext or the wrong
key) fell through and the **raw stored value was handed to the provider as a live
credential**. That's the opposite of fail-closed: a corrupted/tampered secret
should stop the call, not be sent unverified.

**Fix:** narrow the catch to `except InvalidToken` — the one case that legitimately
means "legacy pre-encryption plaintext, return as-is" per `decrypt_data`'s
documented contract. `InvalidTag` now propagates, so a tamper/wrong-key failure
aborts the sync/auth rather than emitting an unverified credential. This is exactly
the posture the MS-1 `EncryptedText` column type uses (catch `InvalidToken`, let
`InvalidTag` fail closed). **4 DB-free tests added** (`test_external_training_
decrypt_failclosed.py`): valid ciphertext round-trips, legacy plaintext passes
through, None/empty → None, and a tampered value (`InvalidTag`) propagates.

### Still flagged (unchanged)

- **TR-4** (`year` default in requirements-progress — compliance-semantics decision).
- **TR-6 residual (dangling-FK batch)** — the LOW, **not-projected** client-FK stores
  (recert `source_requirement_id`, waiver `requirement_ids`, and the
  bulk_enroll/sync re-fetch backstops) remain a deliberate future FK-hardening batch:
  none is read back into a response, so each is a dangling-reference correctness item
  rather than a cross-org leak, and the doc has consistently batched them for their
  own focused pass rather than a rotation tick. **Update (security review TR-17,
  2026-08-26): the session-create category/program/phase/requirement/instructor
  ids and the recurring `template_id` are resolved — both now validated in-org
  (`TrainingSessionService._validate_linkage_ids`,
  `event_service.create_recurring_event`'s `template_id` check). Removed from this
  batch.**

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_external_training_decrypt_failclosed.py`
**5 passed** + training tests unchanged (DB-free).

---

## Pass 3 (2026-08-09) — TR-5 confirmed resolved; latent-500 clears; 26 E712 swept

Re-verified: **TR-5 confirmed RESOLVED** — the auto-approve self-credit guard landed
earlier this session (Decision 4): `create_submission` calls
`_credits_certification_or_requirement(...)` and routes any certification/requirement-
crediting submission to manual review regardless of auto-approve config (service
120/167). TR-6/TR-7 (category-name leak fixes) and TR-1/2/3 hold.

**Latent-500 lens clears — the module already validates its enums.** The lens flagged
10 `training_type`/`status`/`frequency` fields across `TrainingCourse`/`Record`/
`Requirement` Create/Update as free-`str`, but `schemas/training.py` already carries
**11 `@field_validator`s** covering exactly those fields (verified: all three creates
reject a bogus value with 422). A false positive the automated check produces because
it doesn't see `field_validator`s — no fix needed.

### TR2-1 — NIT — 26 `== True/False  # noqa: E712` swept across 6 services — ✅ FIXED

The training services carried 26 boolean-column E712 suppressions
(`training_enhancement_service.py` 13, `training_program_service.py`/
`training_waiver_service.py` 4 each, `training_compliance.py`/`training_service.py` 2
each, `external_training_service.py` 1) — passes 1–2 were security-focused and never
swept them. All 26 are boolean-column comparisons (no JSON-value compares); converted
to `.is_(...)`, removing every E712 noqa from the module. 95 training tests pass
unchanged.

### Still flagged (unchanged)

- **TR-4** (`year` default in requirements-progress — compliance-semantics decision),
  **TR-6 residual** (org-filter the backstopped enhancement/sync lookups; make
  `_decrypt_field` fail closed) — both in the future-development list below.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · training tests **95 passed** (DB-free).

**Backend:** the largest module — 8 endpoint files (~8,100 L, 154 endpoints) + ~13
services (~9,300 L). Focus this pass: `external_training.py` +
`external_training_service.py` (the TR-6 open items) and
`training_submission_service.py` (TR-5).
**Prior audit:** `docs/module-audit/training.md` (iteration 18) — TR-1 (PHI leak),
TR-2 (record `user_id`), TR-3 (external user-mapping leak) fixed; TR-4 (year
default), TR-5 (auto-approve SoD), TR-6 (external/enhancement FKs) left open.

---

## Pass 2 (2026-08-08) — six-lens sweep across all 13 services

Re-verified the pass-1 TR-6 fixes hold (`update_category_mapping` in-org validation

- org-scoped enrichment; `provider.default_category_id` validated; enhancement
  by-id methods org-scoped) and TR-5 stays correctly flagged. Sweeping the
  projection-read-leak lens across the whole module — its proven weak spot — surfaced
  **two more live cross-org read-leaks the pass-1 external-training focus didn't
  reach**, plus two consistency gaps. **4 fixes.**

### TR-7 — MED — Category-hours breakdown leaked another org's category name/code — ✅ FIXED

`GET .../category-hours` (self-or-training-officer) sums a member's records by
`category_id`, then looked up the categories with
`select(TrainingCategory).where(id.in_(cat_ids))` — **no org filter** — and
projected `name`/`code`/`registry_code`. The `category_id` on a record is
client-supplied and was **never validated in-org** (neither `create_record` nor
`update_record` checked it; the update path blind-`setattr`s it), so an org-A
training officer could set one of their own records' `category_id` to an org-B
category UUID and read that category's name/code/registry_code back — the live TR-3
shape, for categories. **Fix (both the leak and its root cause):** org-scope the
breakdown lookup, **and** validate a client `category_id` in-org on `create_record`
and `update_record` (404 if foreign). 2 regression tests (create + update reject a
foreign category).

### TR-8 — MED-LOW — Individual training PDF leaked an arbitrary user's name across orgs — ✅ FIXED

`generate_individual_pdf` (`training.manage`, `user_id` from the request body)
fetched the member with `select(User).where(User.id == user_id)` — no org filter —
and rendered `first_name last_name` into the PDF title. The records below it are
org-scoped (a foreign user yields an empty report), but the **title still projected
the foreign member's name**. **Fix:** org-scope the User lookup
(`User.organization_id == organization_id`), matching the records query.

### TR-9 / TR-10 — LOW — Two enrichment/lookup reads not org-scoped (consistency) — ✅ FIXED

- `list_user_mappings` enriched `internal_user_name`/`_email` via
  `select(User.full_name, User.email).where(User.id == …)` with no org filter — the
  lone TR-3-shape read whose two sibling paths already carry the org filter. Not
  currently exploitable (`internal_user_id` is in-org-guaranteed by the write
  paths), but tightened to match.
- The **bulk** record-create's expiration lookup fetched `TrainingCourse` by id
  with no org filter, while the single-create at the top of the same file scopes it.
  Influence-only (`expiration_months` isn't projected), fixed for consistency.

**Flagged (unchanged):** TR-5 (auto-approve branch spawns a COMPLETED self-credit
with no reviewer — SoD product decision, KNOWN_LIMITATIONS), TR-4 (year default),
TR-6 residual (bulk_enroll / sync re-fetch backstops). LOW dangling-FK stores that
are **not** projected (recert `source_requirement_id`, waiver `requirement_ids`)
are noted for a future FK-hardening batch, not fixed here — no read-back leak.
(Session-create category/program/phase/requirement/instructor and recurring
`template_id` were also in this batch at the time of this pass; both are now
validated in-org — see security review TR-17, 2026-08-26.)
**Lens 6 (latent-500) clean:** submission endpoints route service `ValueError`/
`PermissionError` through `handle_service_errors`; enhancement endpoints each have
`except ValueError→400`.

---

## Scope

Tier B: the open findings. The security invariants (154 endpoints authed, per-member
PHI self-or-officer gated, programs-service isolation, external SSRF + encrypted
credentials) were re-confirmed. This pass closed the actionable half of TR-6 —
including a **live** cross-org category-name leak the audit had under-rated — and
re-flagged the two product/config decisions (TR-4, TR-5).

## Findings

### TR-6 — MEDIUM (upgraded) — External category FKs: a live cross-org name leak + unvalidated provider FK — ✅ FIXED

Two client-supplied training-category FKs were stored with no in-org check:

- **Category mapping `internal_category_id` (the live leak).**
  `update_category_mapping` stored the client's `internal_category_id` unchecked,
  and both the list and update-response **enrichment lookups** read
  `TrainingCategory.name WHERE id == internal_category_id` with **no org filter** —
  so an `training.manage` user could map an external category to a **foreign org's**
  category id and read that category's name back. This is the exact TR-3 shape
  (which was rated MEDIUM), for categories — a real cross-org read, not merely a
  dangling FK. **Fix:** validate `internal_category_id` in-org on write (reject
  400), and org-scope **both** enrichment lookups so a pre-existing foreign id
  returns `None` instead of a name.
- **Provider `default_category_id`.** `create_provider` / `update_provider` stored
  it unchecked; it's read at sync time to attribute imported records, so a foreign
  id would mis-attribute imports to another org's category. **Fix:** validate
  in-org on both paths (reject 400) via the shared `is_in_org`.

**2 endpoint-level regression tests added** (foreign `default_category_id` and
foreign `internal_category_id` both 400 and don't persist).

**Remaining TR-6 items (still flagged, backstopped — not live):** xAPI
`source_provider_id`, `bulk_enroll` name lookups, and `perform_sync_task`'s
provider re-fetch look up ids without an org filter but are backstopped by
downstream org-scoped writes; `_decrypt_field` returns the raw stored value on
decrypt failure (a migration shim that should fail closed once the field-encryption
backfill — CI-5 — completes). These stay flagged.

**Spot-check resolved:** the audit asked for independent confirmation of
`training_enhancement_service` by-id org-scoping — verified: `get_pathway`,
`get_matrix`, `update_qualification`, and the other by-id methods all filter
`organization_id` alongside `id`.

### TR-5 — LOW/MED — Auto-approved submissions bypass separation-of-duties — ✅ RESOLVED (owner decision, 2026-08-09)

The _manual_ review path already used the shared `assert_different_person` guard,
but the **auto-approve** branch in `create_submission` (`require_approval=False` or
`hours_completed <= auto_approve_under_hours`) spawned a COMPLETED record crediting
the member's self-reported hours **with no reviewer at all**. Owner decision:
_disable auto-approve when separation of duties applies._ `create_submission` now
calls `_credits_certification_or_requirement(training_type, kwargs)` and routes any
submission that would credit a certification/requirement — training_type
`certification`, any certification credential field
(`certification_number`/`issuing_agency`/`expiration_date`), or a linked
`category_id` (the mechanism by which training counts toward a requirement) — to
`PENDING_REVIEW` regardless of the org's auto-approve config. Only non-crediting
submissions (plain logged hours, skills practice) still auto-approve, so no member
can self-credit a credential. Covered by
`tests/test_training_autoapprove_credit_guard.py` (7 tests).

### TR-4 — LOW — `year` default in requirements-progress — 🚩 FLAGGED (compliance-semantics)

The dead no-op was already removed. Whether `year` should default to the current
year (vs the current "all years" when omitted) remains a compliance-semantics
decision — it changes which year's requirements members are measured against — and
isn't changed unverified. Unchanged.

## Verified good ✅ (re-confirmed)

- TR-1 (`certifications/expiring` confines non-officers to their own id), TR-2
  (`POST /records` validates `user_id` in-org unconditionally), TR-3 (external
  user-mapping validates `internal_user_id` + org-scoped enrichment) all hold.
- External SSRF re-validated before every outbound call; API keys/secrets
  encrypted + write-only; programs-service XC-3 clean; credit accrual idempotent.

## Cleanup applied

Swept all 5 `== True`/`== False  # noqa: E712` suppressions in
`external_training.py` to `.is_(...)`.

## Documentation

`docs/module-audit/training.md` updated: TR-6 category half resolved (and its
severity note corrected — the mapping case was a live leak); TR-4/TR-5 stand.

## Future development

1. **TR-6 residual** — org-filter the backstopped lookups; make `_decrypt_field`
   fail closed after the CI-5 backfill.
2. **TR-4** — decide the `year` default semantics.

## Completion gate

| Check                      | Result                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (endpoint + test) | ✅ 0 violations                                                                                                               |
| `black --check`            | ✅ formatted                                                                                                                  |
| `tsc --noEmit`             | ✅ n/a — no frontend change                                                                                                   |
| backend tests              | ✅ `test_training` **84 passed**; `test_external_training_org_scoping` **2 passed** (new, endpoint-level TR-6). No DB needed. |
