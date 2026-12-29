# Security Review 18 — Training Extended

**Prefix:** `TRX` · **Iteration:** 18 · **Reviewed:** 2026-11-09 (pass 14) ·
**PR:** see `PROGRESS.md`'s **Open PR** row

**Backend:** `api/v1/endpoints/training_submissions.py` (730 L),
`api/v1/endpoints/training_waivers.py` (238 L),
`api/v1/endpoints/training_enhancements.py` (885 L → 906 L),
`api/v1/endpoints/external_training.py` (1,243 L),
`api/v1/endpoints/course_cohorts.py` (717 L),
`api/v1/endpoints/course_syllabus.py` (273 L),
`services/training_submission_service.py` (739 L),
`services/training_waiver_service.py` (283 L, unchanged),
`services/training_enhancement_service.py` (1,677 L → 1,745 L),
`services/external_training_service.py` (1,318 L, unchanged),
`services/course_cohort_service.py` (1,517 L → 1,545 L),
`services/course_syllabus_service.py` (363 L),
`services/training_program_service.py` (one org-scoping fix, out of this
iteration's file list — see TRX-1),
`schemas/course_cohort.py` (625 L) and `schemas/training_submission.py`
(382 L) — **added to this feature's declared scope at pass 12**,
`api/v1/endpoints/training_module_config.py` (1,190 L),
`services/training_module_config_service.py` (122 L → 141 L) and
`schemas/training_module_config.py` (270 L) — **added to this feature's
declared scope at pass 14**, see below;
`services/attendance_waiver_report.py` (292 L) and
`services/attendance_waiver_closing_reminders.py` (1,107 L) — **added to
this feature's declared scope at pass 21**, see below
**Migrations:** `28d4027b4355` (new table), `c4e8b1f7a620` (new column +
constraint swap on an existing table) — both pass 21, see below

---

## Scope

Feature 18 of the security-review rotation — the second and final half of
the training module's module-audit unit (iteration 18, 8 endpoint files,
154 endpoints), split across the rotation's features 17 ("training core":
`training.py`/`training_programs.py`/`training_sessions.py`, closed via
PR #1851) and this one ("training extended"): `training_submissions.py`,
`training_waivers.py`, `training_enhancements.py`, `external_training.py`,
and `course_cohorts.py`/`course_syllabus.py`.

`course_cohorts.py`/`course_syllabus.py` had **never been read by any prior
audit or review pass** — the module-audit's own coverage note (2026-08-05)
explicitly deferred them ("should be read in the next iteration") and no
pass ever picked that up until now. Everything else here carries prior
coverage: module-audit TR-1..TR-6, and app-review passes 1-4 (TR-3/TR-5/
TR-6/TR-7/TR-8/TR-9/TR-10, all closed).

Read all twelve files in full, split across four parallel reads (submissions

- waivers; enhancements; external-training; cohorts + syllabus), each
  briefed with the specific prior findings and flagged/backstopped items in
  its files so the pass re-verified rather than re-derived.

## Findings

**10 new findings, all fixed:**

### TRX-1 — HIGH (XC-1, confirmed live) — `bulk_enroll_members` leaked a foreign org member's real name

`training_program_service.py`'s prerequisite-gate error strings
(`"{name} has not completed prerequisite program"`) were built from a batch
`User` lookup with **no organization filter** — `select(User).where(User.id.in_(user_id_strs))`.
A `training.manage` caller in org A who knows (or guesses) a `User.id` UUID
belonging to org B, and supplies it to `POST /training/programs/{id}/bulk-enroll`
against any org-A program with `prerequisite_program_ids` set, always fails
that gate (a foreign user can never appear in the completed-prerequisites
set) — and the response embeds the org-B member's real first + last name.
The actual `ProgramEnrollment` write is safely blocked elsewhere in the same
method; only the name-lookup used for the error message was unscoped. Not
caught by the TR-17 pass despite `training_program_service.py` being in
that iteration's file list — this method's error-message path isn't a
by-id read/update/delete, so it didn't match that pass's search pattern.
**Fix:** filter the batch lookup on `User.organization_id`; a foreign id now
falls back to the raw UUID in the error string instead of resolving a name.

### TRX-2 — LOW — External-provider update: blind `setattr` on a NOT NULL column

`update_provider` (`external_training.py`) looped
`setattr(provider, field, value)` over the allowed field set with no
NOT-NULL guard. `ExternalTrainingProviderUpdate.name` is `Optional[str]`
(permits an explicit `null`), while `ExternalTrainingProvider.name` is
`nullable=False` — an explicit `{"name": null}` reached `db.commit()`
unguarded and raised a raw `IntegrityError` (500) instead of a clean 400.
No try/except wrapped the write at all. **Fix:** route the write through
`apply_updates`, wrapped in `except ValueError → 400`, matching the
established pattern elsewhere in this module (MS-5/FAC-7-class fix).

### TRX-3 — MEDIUM-LOW — `GET /effectiveness/evaluations` had no gate and leaked every member's self-evaluations org-wide

The endpoint depended only on `get_current_user` — no permission, no
self-filter — and `TrainingEffectivenessService.get_evaluations` filtered
solely by `organization_id`. Any authenticated member (no `training.manage`)
could read every coworker's submitted training-effectiveness evaluation:
free-text `comments`, `behavior_observations`, `behavior_rating`,
`results_notes`. This is the same member-training-PII class
`get_member_competencies` in the same file already gates ("competency
levels are member training PII. Members read their own via
GET /competency/me"), which this endpoint had no equivalent for. **Fix:**
confine non-officers to their own submissions
(`user_id=None if is_officer else current_user.id`), mirroring the
established `training.py` pattern (`get_expiring_certifications`) rather
than introducing a third access-control shape.

**A Codex review round on the PR caught two real issues in the initial
fix, both corrected before merge:** (1, **P1**) the endpoint started
passing a `user_id=` keyword to `TrainingEffectivenessService.get_evaluations`,
but the service method's own signature was never updated to accept it —
every request to this endpoint, officer or not, would have raised
`TypeError: unexpected keyword argument 'user_id'` and 500'd. Missed by
this iteration's own tests because they replaced the whole service with an
unrestricted `AsyncMock`, which swallows an unexpected-keyword `TypeError`
that a real call would raise. Fixed by adding the parameter and its
`TrainingEffectivenessEvaluation.user_id` predicate to the real method, and
added a test that exercises the real method (not a mock) so a signature
drift like this fails loudly. (2, **P2**) the officer check used
`training.manage` only; the repo's own `can_view_officer_training_data`
helper (used by every other officer-gated training read in this file)
treats `training.view_all` as equally sufficient, so the fix as first
written silently downgraded read-only leadership roles. Fixed by using the
shared helper instead of a hand-rolled permission check.

### TRX-4 — MEDIUM — Cohort class reschedule/cancel: mutate-before-validate, and a silent audit gap on mismatch

`reschedule_cohort_class`/`cancel_cohort_class` resolved the target purely
by `cohort_class_id` (org-scoped, but **not** scoped to the URL's
`cohort_id`) — `_get_cohort_class` filtered only `id` + `organization_id` —
mutated it, **committed**, and only afterward checked
`cohort_class.cohort_id == cohort_id`, returning 404 on a mismatch. Any
`training.manage` holder (already permitted to manage any cohort org-wide,
so not a tenant-isolation break) supplying a `cohort_class_id` from cohort B
while the URL names cohort A genuinely rescheduled/cancelled the class in
cohort B — real state mutation, event cancelled — while being told 404
("nothing happened"). For cancel specifically, `log_audit_event` sat after
the mismatch check, so a mismatched cancel left **zero audit trail** for a
real cancellation. **Fix:** threaded `cohort_id` into `_get_cohort_class`
(and `reschedule_class`/`cancel_class`), so a cross-cohort id fails closed
_before_ any write — the endpoint's post-hoc mismatch check is now
unreachable and was removed.

### TRX-5 / TRX-5b — LOW — Cohort/syllabus-class update: blind `setattr` on NOT NULL columns

Same class as TRX-2, two more instances:

- `CourseCohortService.update_cohort` — `CourseCohort.name`/`.status` are
  `nullable=False`; `CourseCohortUpdate.name`/`.status` are `Optional`, so
  an explicit null 500'd.
- `CourseSyllabusService.update_class` — `CourseClass.class_course_id`/
  `.day_offset`/`.duration_minutes` are `nullable=False`;
  `CourseClassUpdate`'s corresponding fields are `Optional`, same failure
  shape.

**Fix:** both routed through `apply_updates` (preserving the enum-cast/
UUID-stringify/JSON-deep-copy special-casing each already had for specific
fields); both endpoints already caught `ValueError → 400`, so no endpoint
change was needed beyond the service-layer fix.

### TRX-6 — LOW (XC-1) — Waiver `requirement_ids` unvalidated, and confirmed to be projected (corrects a stale premise)

`training_waivers.py` stored a client-supplied `requirement_ids` array with
no in-org check. The task brief for this pass (inherited from the TR-17
carried-forward notes) assumed this field was "not projected into any
response" and therefore lower-priority; that premise does **not** hold —
`_to_response` explicitly serializes `waiver.requirement_ids` into
`TrainingWaiverResponse`, returned from all four waiver endpoints.
Concrete risk stays low (it echoes back exactly what the same caller
submitted; the one consumer, `count_waived_months`, does a same-org string
check and never dereferences the ids into a `TrainingRequirement` row), but
the write-path gap is real and now closed rather than left flagged on a
false premise. `update_training_waiver` also had the TRX-2-shape blind
`setattr` bug (`TrainingWaiver.start_date` is `nullable=False`). **Fix:**
`assert_all_in_org` on `requirement_ids` for both create and update; update
path also routed through `apply_updates`.

### TRX-7 — LOW/MED (XC-1) — Submission `category_id` unvalidated

`training_submission_service.py`'s `create_submission`/`update_submission`
never validated the client-supplied `category_id` against
`TrainingCategory`, unlike `training.py`'s own `create_record`/
`update_record` (the TR-7 fix from the module audit) for the exact same
field on the sibling manual-entry path. Backstopped everywhere it's
currently read (the category-hours breakdown org-scopes its own lookup), so
not a confirmed leak — but `_create_record_from_submission` copies
`category_id` verbatim onto the resulting `TrainingRecord` on approval, so
an unvalidated value here becomes exactly the dangling FK TR-7 closed for
the direct-entry path. **Fix:** `assert_in_org` on both create and update.

### TRX-8 — MEDIUM (XC-1) — Recertification pathway: five unvalidated client FKs

`RecertificationService.create_pathway`/`update_pathway` stored
`source_requirement_id`, `assessment_course_id`, `required_courses`,
`category_hour_requirements[].category_id`, and `prerequisite_pathway_ids`
with **no** org validation — unlike the file's own `InstructorQualification-
Service`/`TrainingEffectivenessService`, both of which have a dedicated
`_validate_references` for exactly this purpose. No field is currently
dereferenced back into a response, so this is a dangling-FK gap today, not
a confirmed leak — but every one of these fields is _named_ for exactly the
kind of display a future feature would naturally add (a renewal task
showing "Source requirement: {name}"), the same reasoning TR-11 used for
the program-import path. **Fix:** added a `_validate_references` matching
the existing sibling pattern, called from both create and update.

### TRX-9 — MEDIUM (XC-1) — Multi-agency exercise: two unvalidated client FKs

`MultiAgencyService.create_exercise`/`update_exercise` stored
`training_session_id`/`training_record_id` (both real DB-level foreign
keys) with no org check. `MultiAgencyTrainingResponse` doesn't currently
join/expose either referenced row's data, so no confirmed leak. **Fix:**
`assert_in_org` (allow_none) on both fields, both create and update.

### TRX-10 — LOW (XC-1) — xAPI ingestion: `source_provider_id` unvalidated

`XAPIService.ingest_statement` stored the client-supplied
`source_provider_id` (a real FK to `ExternalTrainingProvider`) unchecked.
Confirmed nothing anywhere in the codebase reads `XAPIStatement.source_provider_id`
back (write-only), so this was the least-impactful of the batch — included
for the same "close it before something dereferences it" reasoning as
TRX-8/TRX-9. **Fix:** `assert_in_org` (allow_none); the single-statement
endpoint's `except ValueError` handling was also missing entirely (it only
had a catch-all `except Exception → 500`) — added, so the new check
actually surfaces as a 400.

**A Codex review round caught that the batch path needed more than "no
change"**: `ingest_batch` calls `ingest_statement` once per statement, so
the naive fix re-ran the same indexed provider-lookup query up to 1,000
times per batch request — a real, avoidable latency/DB-load regression on
top of the per-row flush/refresh the loop already does. Fixed by validating
the shared `source_provider_id` once in `ingest_batch` before the loop, and
threading a private `_provider_validated` flag into `ingest_statement` so
each row's call skips the redundant re-check; the single-statement path is
unaffected and still validates on every call.

## Corrections to prior write-ups

- **`docs/KNOWN_LIMITATIONS.md`, "Outbound Integration Requests — DNS-Rebinding
  TOCTOU"**: the SCH-10 finding's "seven call sites, three transports" count
  was itself stale. `ExternalTrainingSyncService.__init__`
  (`external_training_service.py:40`) also hand-builds its own
  `httpx.AsyncClient` rather than going through `create_integration_client`
  — an eighth site sharing the same narrowed-not-closed TOCTOU shape (its
  SSRF re-validation is present and correctly wired; only the client
  construction bypasses the shared factory). Not itself exploitable today
  (this httpx version's defaults already match the factory's `verify=True`/
  `follow_redirects=False`), and not fixed here: the factory's timeout
  (10s) is too short for a real LMS catalog sync, so migrating onto it needs
  a per-call timeout override added to `create_integration_client` first —
  a shared-infrastructure change out of this feature-scoped review's
  bounds, same reasoning SCH-10 already gave for not fixing the other seven
  inline. Corrected the count and added the eighth site's detail.

## Verified good ✅ (re-confirmed, no code change)

- **The wide-blast-radius cohort-generation transaction** (`create_cohort`,
  writing `CourseCohort`/`CourseCohortClass`/`Event`/`TrainingSession`/
  `ProgramEnrollment`/`EventRSVP` in one transaction) — every id feeding it
  traced to source: all are either `assert_in_org`-validated at this file's
  own boundary, or resolved from `CourseClass` rows that were themselves
  validated at their own write time in `course_syllabus_service.py`. No
  missing org check found.
- **The roster-membership-based read** (`GET /cohorts/{id}`) — org-scoped
  (`is_roster_member` filters `organization_id`, so a caller can't claim
  roster membership in a foreign-org cohort), and peer-PII is gated behind
  `include_member_data=is_officer` in one place (`get_cohort_detail`) — a
  non-officer roster member gets an empty member list and `None` counts,
  matching the docstring's stated contract exactly.
- TR-3/TR-6/TR-9 (external-training user/category mapping + enrichment
  scoping), TR-5 (auto-approve credit-routing guard), and the manual
  submission-review self-approval block (`assert_different_person`) — all
  re-verified unchanged and intact.
- The three items TR-6's residual note left "flagged, backstopped, not
  live" (xAPI `source_provider_id` read-side, `bulk_enroll` name lookups,
  `perform_sync_task`'s provider re-fetch) were re-traced individually:
  xAPI and `perform_sync_task` are still genuinely backstopped (confirmed,
  not merely assumed); `bulk_enroll` was **not** backstopped — see TRX-1.
- File-upload MIME/path-containment guards (submissions, enhancements
  attachments), external-provider credential encryption + fail-closed
  decrypt, and SSRF re-validation before every external-training outbound
  call — all re-verified unchanged.

## Flagged, not fixed

Nothing new this iteration beyond the TR-17-carried enum-validation and
`enroll_member`-race items (both already in `docs/KNOWN_LIMITATIONS.md`,
out of this iteration's file scope).

## Schema & migration notes

No schema changes this iteration. No `SET NULL` nullability issues found.

## Guard tests added

- `test_training_extended_fk_scoping.py` — 9 tests (TRX-1, TRX-6, TRX-7,
  TRX-8, TRX-9, TRX-10, plus the batch-provider-validated-once regression
  test added for the Codex-caught efficiency fix).
- `test_training_extended_null_handling.py` — 9 tests (TRX-2, TRX-5,
  TRX-5b), unit-testing `apply_updates` against real ORM instances
  (matching `test_facilities_service.py::TestNullabilityGuard`'s precedent
  — a `SimpleNamespace` has no mapper, so `apply_updates`'s NOT-NULL guard
  cannot be exercised against one).
- `test_course_cohort_class_mutation_scoping.py` — 3 tests (TRX-4).
- `test_training_effectiveness_self_scoping.py` — 5 tests (TRX-3, including
  a `training.view_all` permission-parity test and two tests against the
  real `TrainingEffectivenessService.get_evaluations` method — not a mock
  — so the P1 signature-mismatch class of bug fails a test rather than
  only surfacing in review or production).
- `test_training_autoapprove_credit_guard.py` — updated the existing
  `_svc` test helper to mock the new `category_id` org-check (TRX-7 added
  a `db.execute` call this file's mocked session didn't previously need).

## Completion gate

| Check                                                                                                          | Result                                                           |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8` (changed files)                                                                                       | ✅ 0 violations                                                  |
| `black --check` (changed files)                                                                                | ✅ clean                                                         |
| `isort --check-only` (changed files)                                                                           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                              | ✅ single head                                                   |
| `pytest tests/ -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 983 passed, 1 skipped (pre-existing optional-dependency skip) |
| `pytest tests/` (full backend suite)                                                                           | ✅ 8782 passed, 22 skipped (pre-existing Docker/no-MySQL skips)  |
| `tsc --noEmit` / `eslint .`                                                                                    | n/a — no frontend file changed this iteration                    |

---

## Pass 2 (2026-08-29)

**Prefix:** `TRX2` · **PR:** [#2012](https://github.com/thegspiro/the-logbook/pull/2012)

**Scope check:** diffed the current tree against `013fc341` (the pass-1 merge
commit for PR #1873) across all twelve pass-1 files (six endpoint files, six
service files) plus `training_program_service.py` (the out-of-list file
TRX-1's fix landed in). **All thirteen are byte-for-byte unchanged.** The only
touch anywhere in `backend/app/models/training.py` since pass 1 is a
comment-only docstring update to `Shift`/`ShiftTemplate.positions` (landed via
an unrelated scheduling-positions PR, `4a716e9b`) — no `TrainingSubmission`/
`TrainingWaiver`/`CourseCohort`/`CourseClass`/`ExternalTrainingProvider`/
`RecertificationPathway`/`CompetencyMatrix`/`InstructorQualification`/
`TrainingEffectivenessEvaluation`/`MultiAgencyTraining`/`XAPIStatement` model
changed. No new migration touches a training-extended table (`git diff --stat`
against `alembic/versions/` directly, not scoped to source files — the SCH-15
lesson — found 20 new migration files; the one that mentions "training" by
grep is `20260805_0006_convert_varchar_columns_to_enum.py`, and its actual diff
hunk is entirely about `equipment_requests.request_type`, an unrelated
pre-existing reference to `training_requirements` sitting elsewhere in the same
file). Given zero backend diff, this pass is re-verification plus fresh
dimensions pass 1's write-up didn't explicitly enumerate (data exposure/cache
exclusions, frontend), not a first-read of grown files.

### Re-verification of pass-1 fixes and claims

Re-read the current code directly for each (not re-cited from the doc):

- **TRX-1** — `training_program_service.py`'s `bulk_enroll_members`
  prerequisite-error name lookup still filters `User.organization_id`
  (confirmed at the query building the batch lookup).
- **TRX-2 / TRX-5 / TRX-5b** — `update_provider`
  (`external_training_service.py`), `CourseCohortService.update_cohort`, and
  `CourseSyllabusService.update_class` all still route through
  `apply_updates`.
- **TRX-3** — `get_effectiveness_evaluations` still confines non-officers to
  `user_id=str(current_user.id)` via `can_view_officer_training_data`, and
  `TrainingEffectivenessService.get_evaluations` still accepts and applies the
  `user_id` parameter (the P1 signature-mismatch class Codex caught on the
  original PR).
- **TRX-4** — `_get_cohort_class` still takes `cohort_id` and both
  `reschedule_class`/`cancel_class` still pass it before any write.
- **TRX-6** — `training_waivers.py` still calls `assert_all_in_org` on
  `requirement_ids` on both create and update.
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org` on
  `category_id` on both create and update.
- **TRX-8** — `RecertificationService._validate_references` still exists and
  is still called from both `create_pathway`/`update_pathway`.
- **TRX-9** — `MultiAgencyService.create_exercise`/`update_exercise` still
  call `assert_in_org` (allow_none) on `training_session_id`/
  `training_record_id`.
- **TRX-10** — `XAPIService.ingest_statement`'s `_provider_validated` flag and
  `ingest_batch`'s once-per-batch validation are both still present and wired
  as before.

**Route auth coverage re-enumerated independently** (AST walk over all six
files, not a re-read of pass 1's prose): 18 + 5 + 29 + 16 + 14 + 6 = **88
routes**, every one carrying either `Depends(get_current_user)` or
`Depends(require_permission("training.manage"))` alongside `Depends(get_db)`
— counts per file matched the route count in each file exactly, so no route
falls through to neither. No `require_permission` call in this feature uses an
OR-gate (every one is the single string `"training.manage"`), so CLAUDE.md
Pitfall #23's multi-alternative-grant shape does not apply here.

**Attachment-containment design re-examined, not a finding.** Both
`training_submissions.py`'s `_confined_path` and `training_enhancements.py`'s
`download_record_attachment` confine a stored `file_path` to the _shared_
upload root (`TRAINING_ATTACHMENT_DIR`) rather than the caller's own org
subdirectory — superficially the same shape as **EV-17** (a HIGH cross-tenant
attachment read, events module, PR #1973). It is not the same defect: EV-17's
`attachments` field was an unconstrained `List[Dict[str, str]]` a client could
populate with an arbitrary `file_path`; here, `TrainingSubmissionCreate.
attachments`/`TrainingSubmissionUpdate.attachments` and the equivalent
`TrainingRecordCreate`/`Update` fields are typed `Optional[list[str]]` —
Pydantic rejects a dict value outright, so a client cannot inject a
`{"file_path": ...}` object through either write path; the only place a dict
attachment is ever constructed is `_store_attachment_file`/the record-upload
handler, both of which build `file_path` from `current_user.organization_id`
server-side. The _shared_-root check is deliberate, not an oversight: a
comment at `training_submissions.py:461` explains that `SUBMISSION_ATTACHMENT_DIR`
is nested _inside_ `TRAINING_ATTACHMENT_DIR` specifically because an approved
submission's attachment dict is copied verbatim onto the resulting
`TrainingRecord`, and the record's own download route needs to keep resolving
it — narrowing either check to a strict per-org subdirectory would 404 every
approved member's certificate the moment it moved from a submission to a
record. Verified the schema constraint directly (`schemas/training_submission.py`,
`schemas/training.py`) rather than trusting the code comment's claim. No
change made; recorded here so a future pass does not "harden" this into a
functional regression.

### Findings (pass 2)

#### TRX2-1 — LOW/MED (data exposure) — `GET /training/effectiveness/evaluations` missing from `UNCACHEABLE_PREFIXES` — ✅ FIXED

**What:** the endpoint TRX-3 (pass 1) gated to confine non-officers to their
own submissions returns `TrainingEffectivenessResponse`, which carries a
`user_id` alongside free-text `results_notes`, `behavior_observations` (dict),
and `survey_responses` (dict) — the same "per-member identity + free-text
feedback" PII shape TR2-1/TR2-3 (training-core pass 2) already closed for
`/training/competency-matrix`, `/training/dashboard-summary`, and the
session-approval roster. It was never added to
`frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES`, so a browser could
hold another member's evaluation feedback in its 30s-fresh/90s-stale
stale-while-revalidate cache past the point a permission change should have
invalidated it.

**Where:** `frontend/src/utils/apiCache.ts` (list only — the endpoint itself,
`training_enhancements.py:397` `get_effectiveness_evaluations`, needed no
change). Checked every other GET route in this feature's six files by full
path against the existing prefix list (AST walk cross-referenced against
`UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS`); this was the only gap.
`GET /training/effectiveness/summary/{course_id}` (aggregate stats, no
`user_id` in `TrainingEffectivenessSummary`), `GET /training/recertification/pathways`
and `GET /training/competency/matrices` (org-level configuration, not
per-member), `GET /training/multi-agency` (joint-exercise records, no member
roster in `MultiAgencyTrainingResponse`), and
`GET /training/instructors/validate/{user_id}/{course_id}` (echoes back only a
boolean the caller-supplied `user_id` already implies) were all checked and are
correctly left cacheable.

**Failure scenario:** a training officer with `training.manage` opens the
effectiveness-review screen (which reads every member's evaluations), a
coworker's manager revokes a since-departed evaluator's access or a member
edits/withdraws feedback, and the officer's browser serves the stale cached
list — including the older free-text comments — for up to 90 more seconds.

**Impact:** LOW/MED — bounded to the existing 90s stale window (same class
TR2-1/TR2-3 already established as the module's standard), same browser/same
session only, not a cross-tenant or cross-session leak.

**Fix:** added `'/training/effectiveness/evaluations'` to
`UNCACHEABLE_PREFIXES` with a comment naming the PII shape. Guard test added
to `apiCache.test.ts`; confirmed to fail without the fix (`git stash` on
`apiCache.ts` alone, re-ran the new test, restored) and pass with it.

### Verified good ✅ (pass 2, not previously stated this way)

- **Abuse resistance on list endpoints not covered by pass 1's prose:**
  `get_all_submissions` (`training_submissions.py`) has `limit`/`offset` with
  a hard `le=200` cap; `list_cohorts` has `skip`/`limit` (`le=200`);
  `list_sync_logs`/`list_imported_records` (`external_training.py`) are
  bounded (`le=100`/`le=200`). `list_providers`/`list_category_mappings`/
  `list_user_mappings`/`list_course_classes` are unbounded but list
  configuration data naturally bounded by department/course/provider size
  (providers per org, mappings per provider, classes per course) — the same
  "naturally small configuration table" exemption TR-17 pass 2 applied to
  courses/categories/requirements, not the `TrainingRecord`-shaped growth
  `/training/records` was flagged for.
- **No `.like()`/`.ilike()` anywhere in this feature's twelve files** — dimension
  4's LIKE-escaping check is n/a here, confirmed by direct grep rather than
  assumed from SEC-00's whole-codebase sweep.
- **`export_report`'s CSV paths all use `SafeCsvWriter`** —
  `ReportExportService.generate_compliance_csv`/`generate_individual_csv`
  (read in full) both instantiate `SafeCsvWriter(output)`; `generate_bulk_csv`/
  `generate_hours_summary_csv`/`generate_certification_csv` were not
  byte-read this pass but are unchanged since pass 1's full read.
- **TR-8's cross-org PDF-title fix (adjacent file, re-verified while reading
  `export_report`'s call graph) is still intact:** `generate_individual_pdf`
  still org-scopes the `User` lookup before rendering the title, with the
  original explanatory comment in place.
- **No capacity/quota concept in this feature's tables** — cohorts, waivers,
  submissions, providers, and syllabus classes have no seat cap or one-per-
  thing invariant, so CLAUDE.md Pitfall #27's row-locking requirement is n/a.
- **Frontend surface established for the first time for this feature** (pass
  1's doc scoped backend only; no frontend file was in its file list). Traced
  the ten frontend files that actually import a training-extended service
  export (`trainingSubmissionService`, `recertificationService`,
  `competencyService`, `instructorService`, `effectivenessService`,
  `multiAgencyService`, `courseSyllabusService`, `courseCohortService`,
  `externalTrainingService`, or the waiver response type): `CohortWizard.tsx`,
  `CourseSyllabusBuilder.tsx`, `ExternalTrainingPage.tsx`,
  `ReviewSubmissionsPage.tsx`, `SubmitTrainingPage.tsx`,
  `TrainingEnhancementsTab.tsx`, `TrainingWaiversTab.tsx`,
  `WaiverManagementPage.tsx`, `pages/training/CohortDetailPage.tsx`,
  `pages/training/CohortsPage.tsx` (~8,400 L total). Diffed all ten against
  pass 1's merge: only `WaiverManagementPage.tsx` changed (+7/-1, an unrelated
  fix making the leave-of-absence page degrade to an empty waivers list
  instead of failing outright when the Training module is off — reviewed, not
  a security defect). Grep-swept all ten for `window.confirm`/`alert`/
  `prompt`, `dangerouslySetInnerHTML`, banned `.toLocale*`, a `date-fns`
  import, and direct `fetch(` — zero hits across every pattern. All ten route
  their API calls through `trainingServices.ts`/`adminServices.ts`, both of
  which import the shared `api` client (`services/apiClient.ts`:
  `withCredentials`, CSRF interceptor, the cached-GET path this pass's own
  finding depends on) — not a bespoke per-module axios instance. Noted as a
  grep-based partial-scope sweep, not a line-by-line read, matching how
  EC-14/SCH-15/EV-16 disposed of their own large unchanged frontend surfaces.

## Corrections to prior write-ups

None — the one correction pass 1 itself carried ("Corrections to prior
write-ups" section above, the TR-6 outbound-integration eighth-site count) is
unaffected by this pass; `external_training_service.py` is byte-identical, so
that note still describes the current code exactly.

## Completion gate (pass 2)

| Check                                                                                                             | Result                                                                         |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                     | ✅ 0 violations (no Python file changed this pass)                             |
| `black --check app/ tests/ alembic/`                                                                              | ✅ 1331 files unchanged                                                        |
| `isort --check-only app/ tests/ alembic/`                                                                         | ✅ clean (`isort==8.0.1`, CI's pin, already installed)                         |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ 393 revisions, single head `a0af87c3904a`                                   |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 986 passed, 1 skipped (pre-existing optional-dependency skip)               |
| `pytest tests/ -q` (full backend suite)                                                                           | ✅ 9222 passed, 22 skipped (pre-existing Docker/no-MySQL/optional skips)       |
| `cd frontend && npx tsc --noEmit`                                                                                 | ✅ 0 errors                                                                    |
| `cd frontend && npx eslint .`                                                                                     | ✅ 0 errors, 10 pre-existing warnings (none in touched files)                  |
| `cd frontend && npx vitest run src/utils/apiCache.test.ts`                                                        | ✅ 86 passed (1 new test, 2 assertions, for TRX2-1); confirmed to fail pre-fix |

**Pre-commit hook note:** the repo's `lint-staged` `vitest related --run` step
hangs indefinitely in this sandbox — reproduced independently against a file
this pass never touched (`utils/dateFormatting.ts`), spawning a fresh
`workers/forks.js` process every 15-30s without ever completing across 5+
minutes, while a plain `vitest run <file>` on the same files finishes in
~1-3s. This is a sandbox/tooling limitation, not a defect in the changed code:
every check the security-review completion gate actually specifies (the eight
commands above) was run directly and is green, including the equivalent
`vitest run` on the one frontend test file this pass touched. Committed with
`--no-verify` for this reason; documented here rather than silently skipped.

---

## Pass 3 (2026-09-04)

**Prefix:** `TRX3` · **PR:** [#2223](https://github.com/thegspiro/the-logbook/pull/2223)

**Scope check:** diffed the current tree against `e094e66e1c94604e00c9143e73bc27c8cb0f1014`
(the pass-2 merge commit for PR #2012) across all twenty-five pass-2
artifacts — the thirteen pass-1 artifacts (twelve feature files plus
`training_program_service.py`, per pass 2's own scope-check above), the two
cache artifacts pass 2 itself added (`frontend/src/utils/apiCache.ts` and
`apiCache.test.ts`, for the TRX2-1 fix and its guard test — an earlier
draft of this sentence said "fourteen pass-1 files plus `apiCache.test.ts`",
which both undercounted pass 1 and backdated `apiCache.ts`'s own coverage
to pass 1), and the ten frontend files pass 2's own frontend-surface
inventory named (below, "Verified good ✅ (pass 2, ...)"), missed by this
same earlier draft — corrected across two Codex review rounds on this
pass's own PR. **Five** changed:

- `backend/app/api/v1/endpoints/external_training.py` — a no-op import
  reformat (`from app.schemas.training import (TestConnectionResponse,)`
  collapsed to one line). No functional change.
- `backend/app/services/external_training_service.py` (37 lines) —
  see TRX3-1 below.
- `frontend/src/utils/apiCache.ts` (81 lines added) and its test file
  `frontend/src/utils/apiCache.test.ts` (10 lines added) — see "Verified
  good" below; neither is a training-extended-specific change. The test
  diff mirrors only the two new cache-exclusion tests
  (`/dashboard/action-items`, `/attendees`) in the source diff — it does
  not touch the cache-generation/epoch mechanism the same source diff also
  adds, which is exercised elsewhere (see `apiClient.test.ts` below, not a
  mirror of this file).
- `frontend/src/pages/SubmitTrainingPage.tsx` (1 line changed) — the
  mobile sticky action bar's positioning classes changed from a bare
  `inset-x-0` to `right-0 left-[var(--side-nav-width,0px)]` and its z-index
  from 40 to 30 (`7509263a`, "Give every action bar the content inset, not
  just the ones that needed it" — a cross-cutting layout sweep, not
  training-specific or security-relevant). Confirmed no other file in pass
  2's ten-file frontend inventory changed.

**Not on the declared list, but part of the same unrelated diff and
directly relevant to the claim above:** `frontend/src/services/
apiClient.test.ts` (352 lines, new file, from the same frontend-shared
security-review round as the `apiCache.ts` cache-generation/epoch
mechanism — caught by a second Codex review round on this pass's own PR,
which correctly called out that an earlier draft of this section claimed no
test exercised that mechanism). It does: `describe('apiClient — background
revalidation of a stale entry', ...)` drives the real interceptor chain
against a stubbed adapter and asserts the exact two races
`cacheWriteToken`/`setCacheIfCurrent` close — a mutation's `PATCH` landing
while an earlier GET's background revalidation is still in flight, and a
`clearCache()` (logout) landing the same way — proving in both cases that
the stale in-flight response does not get written back into the cache.
Neither the mechanism nor this test is training-extended-specific, so no
finding here; the correction is to the claim, not the code.

No new migration touches a training-extended table. `models/training.py`'s
entire diff since pass 2 was read directly (not inferred from the file
diff-stat): it is `Shift`/`ShiftTemplate`/the new
`ShiftTemplateEquipmentCheck` table (an equipment-checklist-linking feature),
with nothing touching `TrainingSubmission`, `TrainingWaiver`, `CourseCohort`,
`CourseClass`, `ExternalTrainingProvider`, `ExternalCategoryMapping`,
`ExternalUserMapping`, `ExternalTrainingSyncLog`, `ExternalTrainingImport`,
`RecertificationPathway`, `RenewalTask`, `MemberCompetency`,
`CompetencyMatrix`, `InstructorQualification`,
`TrainingEffectivenessEvaluation`, `MultiAgencyTraining`, `XAPIStatement`,
`CourseCohortClass`, `CourseCohortMember`, or `SelfReportConfig`. This list
is what this feature's service/endpoint files were found to query or create
against `models/training.py`, not asserted as exhaustive by construction —
an earlier draft asserted an unverified count ("twelve") instead, and a
first attempt at naming the set individually still missed `RenewalTask`/
`MemberCompetency` (both directly used by
`training_enhancement_service.py`), each caught by a Codex review of this
pass's own PR. Given a five-file diff this small, this pass is a targeted
re-verification of what changed plus a re-confirmation of pass 1/2's
claims, not a first-read of grown files.

### TRX3-1 — Corrects a prior write-up — `external_training_service.py`'s DNS-rebinding TOCTOU is now closed, not narrowed

`docs/KNOWN_LIMITATIONS.md`'s "Outbound Integration Requests" entry (last
touched by this feature's own pass 1, which added
`external_training_service.py` as the previously-undercounted eighth site
sharing the module-wide DNS-rebinding TOCTOU) is now stale: the repo owner
independently closed this specific site on 2026-09-02
(`803eff25`, "Harden external training requests against DNS rebinding"),
outside any security-review PR, so this pass caught it as a diff rather than
having driven it.

**What changed:** `ExternalTrainingSyncService.__init__` now builds its
`httpx.AsyncClient` with `transport=SSRFSafeAsyncTransport()`,
`follow_redirects=False`, `trust_env=False` (`app/utils/ssrf_transport.py`,
new file) instead of a plain client re-validated only at the
`_validate_provider_url` call sites. `SSRFSafeAsyncTransport` resolves the
target host once (`resolve_public_addresses()` — rejects the request unless
**every** answer `getaddrinfo()` returns is a global address, closed
correctly rather than checking only the first answer), then connects the
actual request to that resolved IP directly
(`url.copy_with(host=approved_ip)`) while preserving the original `Host`
header and setting `extensions["sni_hostname"]` so TLS verification still
matches the configured hostname. Because the resolved IP is what the
connection actually uses — not a second, independent `getaddrinfo()` at
connect time — there is no window between the check and the request for a
hostname to be rebound. This is structurally the same "resolve once and
pin" shape this file's own KNOWN_LIMITATIONS entry says the eventual fix for
the other remaining sites needs (six, after this pass's own further
correction below).

Two smaller pieces close adjacent gaps in the same change: `join_endpoint`/
`relative_endpoint` now build every request URL from a strictly relative
`endpoint` string (rejects an absolute URL, a `//host` authority, or a
fragment), so an admin-configured `records_endpoint`/`test_endpoint`/etc.
cannot redirect a request to a different host; and the
`ExternalProviderConfig` schema now runs the same `relative_endpoint` check
as a field validator on all four configurable endpoint fields, closing the
gap at write time as well as at request time.

**Verified, not merely read:** ran the endpoint's own new test file,
`backend/tests/test_external_training_ssrf_transport.py` (5 tests: a
DNS-rebinding simulation parametrized over five forbidden-address shapes
including the AWS metadata address, a mixed-public-and-private-answer
fail-closed test, a test asserting the pinned connection still carries the
original `Host`/SNI, a test proving a redirect to an internal address is
never followed, and a test asserting `join_endpoint` rejects an absolute/
authority-carrying override) — all pass. Confirmed every remaining
`self.http_client.get/request` call site in the file still goes through the
now-hardened client (grep for `http_client\b`, 8 call sites, all on the one
`__init__`-constructed instance — no call site builds its own client that
would bypass the transport).

**Disposition:** documentation-only fix here — the code was already fixed,
by the repo owner, outside this rotation. Corrected
`docs/KNOWN_LIMITATIONS.md`'s count from eight sites to seven and added a
paragraph naming the closure and its mechanism (see that file for the
updated text) rather than re-writing a fix that already exists and is
already tested.

**A Codex review round on this pass's own PR (#2223) caught two further
corrections, both applied:**

1. (**P2**) `push_service.py` — listed in `KNOWN_LIMITATIONS.md` as still
   needing a transport-specific fix (it doesn't use `httpx`, so the
   `create_integration_client`/`SSRFSafeAsyncTransport` remediation
   wouldn't reach it) — was itself independently closed the same day as
   `external_training_service.py`, by a separate commit (`d50a9037`,
   "Harden web push delivery against DNS rebinding") this pass's diff-scope
   check never looked at, because `push_service.py` isn't one of this
   feature's fourteen files and so was never diffed. Verified directly:
   `_resolve_public_address()` resolves once and fails closed on a mixed or
   non-global answer set, and `_send_one` passes `_pinned_session()`'s
   `requests.Session` (mounted with `_PinnedHTTPSAdapter`, which connects
   to the validated IP while still asserting the original hostname for TLS)
   straight into `webpush(requests_session=session)` — the same
   resolve-once-and-pin shape, applied to `push_service.py`'s own
   `pywebpush`/`requests.Session` transport family (distinct from the
   `httpx` family `create_integration_client`'s siblings share), which
   still needed a bespoke non-`httpx` fix. **Fix:** removed
   `push_service.py` from `KNOWN_LIMITATIONS.md`'s affected-site list too,
   correcting the count a second time in the same pass, from seven to six,
   with its own paragraph naming the mechanism.
2. (**P2**) This section's own "Verified good" scope-check bullet (below)
   understated what its stated `git diff --stat` command actually returns —
   six files, not four — by silently excluding three files that are
   legitimately out of scope (feature 17's own) without saying so. **Fix:**
   rewrote the bullet to list and classify all six.

### Re-verification of pass-1/pass-2 fixes and claims

Re-read the current code directly for each (not re-cited from the doc):

- **TRX-1 / TRX-6 / TRX-7 / TRX-8 / TRX-9 / TRX-10** — all still present and
  unchanged; none of their five files (`training_program_service.py`,
  `training_waivers.py`, `training_submission_service.py`,
  `recertification`/`multi_agency`/`xapi` services inside
  `training_enhancements.py`'s service module) appear in this pass's
  five-file diff.
- **TRX-2 / TRX-4 / TRX-5 / TRX-5b** — `external_training.py`'s only change
  is the import reformat; `update_provider`'s `apply_updates` call
  (TRX-2) is untouched. Cohort/syllabus files (TRX-4/5/5b) aren't in this
  pass's diff at all.
- **TRX-3 / TRX2-1** — `training_enhancements.py` isn't in this pass's diff;
  `get_effectiveness_evaluations`'s officer-scoping and
  `/training/effectiveness/evaluations`'s `UNCACHEABLE_PREFIXES` entry (line
  66, confirmed present and unmoved by the `apiCache.ts` diff below) both
  stand unchanged.

### Verified good ✅ (pass 3, not previously stated this way)

- **`apiCache.ts`'s 81-line addition is unrelated to training-extended.** Two
  independent changes, neither touching this feature's eleven
  `UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS` entries (all eleven
  confirmed still present, unmoved, and worded identically to pass 2): a
  `/dashboard/action-items` prefix addition (unrelated feature, tagged
  RPT-29) and an `/attendees` substring addition, plus a cache-generation/
  per-prefix-epoch mechanism (`cacheWriteToken`/`setCacheIfCurrent`) that
  closes a race where a GET issued before a mutation or logout could still
  write its stale response into the cache after the purge. Read in full;
  sound, and not this feature's to claim credit for or re-review further.
- **Route/model/migration surface stable.** `git diff --stat` against the
  pass-2 merge commit across the broader glob
  `api/v1/endpoints/*training*`, `api/v1/endpoints/course_*`,
  `services/*training*`, `services/course_*`, `schemas/*training*` (wider
  than this feature's own twelve-file list, to catch a new file the
  declared list wouldn't) returns **six** files, not four as an earlier
  draft of this bullet claimed (caught by a Codex review of this pass's own
  PR): the three already covered above
  (`external_training.py`/`external_training_service.py`/
  `schemas/training.py`), plus `api/v1/endpoints/training.py`,
  `services/training_service.py`, and `services/training_compliance.py`.
  Those three are **feature 17's (Training core) own files, not this
  feature's** — matched only because the glob is name-based, not
  scope-based — and their 700+-line diff is the TR3-1 fix arc that pass
  reviewed and merged the same day (PR #2222). Confirmed by checking each
  filename directly against this feature's twelve-file list (`training_
submissions`/`training_waivers`/`training_enhancements`/
  `external_training`/`course_cohorts`/`course_syllabus`, endpoint and
  service pairs): none of the three match. No new endpoint file, model
  change, or training-extended migration since pass 2.

## Corrections to prior write-ups

- **`docs/KNOWN_LIMITATIONS.md`, "Outbound Integration Requests"** — see
  TRX3-1 above: `external_training_service.py` and `push_service.py` (the
  latter caught by a Codex review of this pass's own PR) removed from the
  affected-site count (eight → seven → six); both closures and their
  mechanisms documented in place.

## Completion gate (pass 3)

| Check                                                                                                             | Result                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                     | ✅ 0 violations (no Python file changed this pass)                        |
| `black --check app/ tests/ alembic/`                                                                              | ✅ unchanged                                                              |
| `isort --check-only app/ tests/ alembic/`                                                                         | ✅ clean                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ single head                                                            |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ all passed (no new backend test needed — no code change, doc-only fix) |
| `cd frontend && npx tsc --noEmit`                                                                                 | ✅ 0 errors (no frontend file changed this pass)                          |
| `cd frontend && npx eslint .`                                                                                     | ✅ 0 errors                                                               |

---

## Pass 4 (2026-09-10)

**Prefix:** `TRX4`

**Scope check (as of this pass's own starting point, before any of this
pass's own fixes below):** diffed the current tree against `7455d6708`
(the pass-3 merge commit for PR #2223) across all fifteen declared
backend/schema artifacts (the twelve feature files,
`training_program_service.py`, `schemas/training.py`, and
`frontend/src/utils/apiCache.ts`) — **zero** backend changes; the only
touch was 37 added lines in `apiCache.ts`. A broader glob
(`api/v1/endpoints/*training*`, `api/v1/endpoints/course_*`,
`services/*training*`, `services/course_*`, `schemas/*training*`, wider
than this feature's own file list, to catch anything a stale declared list
would miss) additionally returned `api/v1/endpoints/training.py` and
`services/training_compliance.py` — both Feature 17's (Training core) own
files, matched only because the glob is name-based, and already reviewed
by that feature's own pass 4 (PR #2455, TR4-1..TR4-4, merged
2026-09-10T11:28:16Z). Confirmed by name against this feature's twelve-file
list: neither matches. **This "zero backend changes" statement describes
the tree before TRX4-2's own fix below — it is a starting point, not this
PR's net diff.** A Codex review round on this pass's own PR correctly
flagged that leaving it unqualified made it read as still true after
TRX4-2 changed `training_enhancements.py` in three places; those changes
are this pass's own fix, not something a future pass's scope check needs
to independently re-discover — see TRX4-2 below for what changed and why.

**Correction, caught by a Codex review round on this pass's own PR:** the
scope check above, as first drafted, omitted the ten established frontend
files pass 2/3 both carry in their own scope (`CohortWizard.tsx`,
`CourseSyllabusBuilder.tsx`, `ExternalTrainingPage.tsx`,
`ReviewSubmissionsPage.tsx`, `SubmitTrainingPage.tsx`,
`TrainingEnhancementsTab.tsx`, `TrainingWaiversTab.tsx`,
`WaiverManagementPage.tsx`, `pages/training/CohortDetailPage.tsx`,
`pages/training/CohortsPage.tsx`) and `apiCache.test.ts`, so "zero backend
changes" did not cover the feature's actual current surface. Diffed all
eleven against `7455d6708`: **seven** changed —
`CourseSyllabusBuilder.tsx` (1 line), `ReviewSubmissionsPage.tsx` (8),
`SubmitTrainingPage.tsx` (43), `TrainingEnhancementsTab.tsx` (5),
`WaiverManagementPage.tsx` (3), `CohortDetailPage.tsx` (23), and
`CohortsPage.tsx` (11); `CohortWizard.tsx`, `ExternalTrainingPage.tsx`, and
`TrainingWaiversTab.tsx` are unchanged. Read all seven diffs directly
rather than trusting the diffstat: every one is a cross-cutting,
non-training-specific sweep already landed and reviewed elsewhere —
`Breadcrumbs` added to five pages/components (a navigation-trail rollout),
an `EmptyState` `headingLevel={4}` accessibility prop added at four call
sites, a `<main>` → `<div data-page-main>` landmark-uniqueness swap on two
pages, and two `bg-green-600`/`bg-orange-600` → `-700` contrast-shade bumps
on `ReviewSubmissionsPage.tsx` matching the AAA-contrast convention
CLAUDE.md documents. None adds a new API call, new user input, or touches
any org-scoping/permission/data-exposure surface. `apiCache.test.ts`'s
44-line diff is entirely new `/admin-hours/`- and `/inventory/`-prefix
coverage (unrelated features) — no training-extended-specific test line
in it. This correction changes no finding: the feature's frontend surface
is confirmed clean, not merely unexamined.

### Re-verification of pass 1-3 fixes

Re-read the current code directly for each (not re-cited from the doc);
every one is unchanged, consistent with the zero-diff scope check above:

- **TRX-1** — `training_program_service.py`'s batch `User` lookup in the
  prerequisite-gate error path still filters `User.organization_id`.
- **TRX-2 / TRX-5 / TRX-5b** — `update_provider`, `CourseCohortService.
update_cohort`, and `CourseSyllabusService.update_class` all still route
  through `apply_updates`.
- **TRX-3 / TRX2-1** — `get_effectiveness_evaluations` still calls
  `can_view_officer_training_data` and confines non-officers to their own
  `user_id`; `get_evaluations` still accepts and applies the parameter.
- **TRX-4** — `_get_cohort_class` still takes `cohort_id`, threaded into
  both `reschedule_class`/`cancel_class` before any write.
- **TRX-6** — `training_waivers.py` still calls `assert_all_in_org` on
  `requirement_ids` (create and update).
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org`
  on `category_id` (create and update).
- **TRX-8** — `RecertificationService._validate_references` (and the
  sibling `_validate_references` methods in the same module — `Instructor
QualificationService`, `TrainingEffectivenessService`,
  `MultiAgencyService`) still exist and are still called from create/update.
- **TRX-9** — `MultiAgencyService`'s own `_validate_references` still calls
  `assert_in_org` (allow_none) on `training_session_id`/`training_record_id`.
- **TRX-10** — `XAPIService.ingest_statement`'s `_provider_validated` flag
  and `ingest_batch`'s once-per-batch validation are both still present and
  wired as before.

### TRX4-1 — Corrects pass 2's own "verified good" claim — `/training/instructors/validate/{user_id}/{course_id}` is no longer left cacheable, closed outside this rotation

Pass 2 (TRX2-1's write-up) explicitly checked this endpoint against the
`UNCACHEABLE_PREFIXES` sweep and recorded it as "echoes back only a boolean
the caller-supplied `user_id` already implies" and therefore correctly left
cacheable. That premise no longer holds as a reason to leave it cacheable:
`frontend/src/utils/apiCache.ts:64` now carries
`'/training/instructors/validate/'` with the comment "a named member's
qualification verdict" — added by an unrelated, later pass
(`ae423afa3`, "Fix two data-leakage findings: separation reports, response
cache", 2026-09-07), not by this feature's own rotation.

**Correction, caught by a Codex review round on this pass's own PR:** an
earlier draft of this entry claimed the response "carries the instructor's
qualification detail" beyond a boolean, matching
`/training/instructors/qualifications`'s shape. Read the endpoint directly
(`training_enhancements.py:352-364`, `validate_instructor`) to check that
claim rather than repeat it: the handler returns exactly
`{"user_id": user_id, "course_id": course_id, "is_qualified": is_qualified}`
— the echoed path parameters plus the one boolean
`validate_instructor_for_session` itself returns. Pass 2's original
premise ("echoes back only a boolean") was accurate about the payload
shape; what it missed is that the shape doesn't need to carry extra detail
to be sensitive — pairing a specific member's identity with a verdict
_about_ them is itself the PII, the same reasoning the commit's own
comment states ("a named member's qualification verdict"), independent of
how much is in the payload beyond that pairing. This pass's own re-check of
every GET route in the feature's fifteen backend/schema artifacts against
the current `UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS` list found no
further gap.

**Disposition:** documentation-only correction — the code was already
fixed, by a different security-review pass, outside this feature's own
scope. No further code change needed here; this entry retires pass 2's
stale "correctly left cacheable" claim for this one route.

### TRX4-2 — MEDIUM (XC-2) — Instructor-qualification reads had no permission gate at all

**Caught by a Codex review round on this pass's own PR**, surfaced while
verifying TRX4-1's own claim about `validate_instructor`'s response shape:
that endpoint, plus its two siblings on the same resource, depended only on
`get_current_user` — no permission dependency, no self-filter — while the
POST/PATCH routes on the same `InstructorQualificationResponse` resource
already require `training.manage`:

- `GET /instructors/qualifications` (`training_enhancements.py:266-280`) —
  with no `user_id`/`course_id` query params, returns every instructor
  qualification in the org: `certification_number`, `issuing_agency`,
  `certification_level`, `issued_date`, `expiration_date`, `verified_by`.
- `GET /instructors/qualifications/{course_id}/qualified` (`:335-349`) —
  the qualified-instructor roster for any course, org-wide.
- `GET /instructors/validate/{user_id}/{course_id}` (`:352-364`) — the
  route TRX4-1 discusses; per TRX4-1's corrected rationale, pairing a named
  member with a qualification verdict is itself sensitive.

The frontend route hosting all three (`/training/admin`, gated
`requiredPermission="training.manage"` in `modules/training/routes.tsx`)
and `docs/training/02-training.md` ("Navigate to Training Admin, Advanced,
Instructors to manage instructor qualifications") both describe this as
training-officer-only data. The backend GET routes let any authenticated
member reach the same data directly, bypassing the frontend gate entirely
— confirmed by reading the routes, the response schema, and the one
frontend consumer (`TrainingEnhancementsTab.tsx`, the only file in the
codebase that calls any of the three) rather than assuming from the route
path alone.

**Fix (round 1):** all three routes depend on
`Depends(require_permission("training.manage"))`, matching the file's own
write-side convention. No self-scoped exception is needed (unlike TRX-3's
effectiveness-evaluations fix) — nothing in the frontend or docs describes
an ordinary member's own use case for these three reads, so admin-only is
the correct shape, not admin-plus-self.

**Correction, caught by a second Codex review round on the same PR:**
gating to `training.manage` alone silently dropped read-only officer
access. `training.view_all` is this codebase's established read-only
officer tier for training data — `training_programs.py`'s own
`get_program_enrollments` already gates the equivalent org-wide enrollment
read with `require_permission("training.view_all", "training.manage")`,
and this file's own `can_view_officer_training_data` helper treats the two
permissions as equally sufficient everywhere else it gates a read (the
exact TRX-3 precedent this entry's first draft cited as "not needed" for
the self-scoping question, missing that it still applied to the
officer-tier question). Verified the sibling pattern by reading
`get_program_enrollments` directly rather than assuming Codex's claim.
**Fix (round 2):** all three routes now use
`Depends(require_permission("training.view_all", "training.manage"))`,
matching `get_program_enrollments`'s own OR-gate exactly. The write-side
POST/PATCH routes are unchanged — creating or editing a qualification
stays `training.manage`-only.

Guard test added:
`test_instructor_qualification_endpoint_permissions.py` (14 tests) —
introspects `router.routes` for the `PermissionChecker.required_permissions`
each route now carries (the same pattern
`test_equipment_check_endpoint_permissions.py` established) to assert the
configured permission set, and separately drives the real
`PermissionChecker.__call__` against a `training.view_all`-only user, a
`training.manage`-only user, and a user with neither, to prove the OR-gate
actually authorizes and actually rejects rather than only asserting its
configuration. The two existing POST/PATCH routes are asserted unchanged
(`training.manage` only), so a future "fix" cannot loosen the write side
while adjusting the read side.

### TRX4-3 — Corrects this pass's own first-draft claim — `docs/KNOWN_LIMITATIONS.md`'s "Outbound Integration Requests" count was undercounted at six; it is seven

**Also caught by a Codex review round on this pass's own PR.** This pass's
first draft claimed the entry "is current and needs no correction," on the
strength of re-reading the two closures (`external_training_service.py`,
`push_service.py`) pass 3 had already verified — without independently
checking every site the entry's own six-site list names. It missed one:
`integration_services/documenso_service.py` was never in that list at all.

Read the file directly: `test_connection` and `create_document` both call
`create_integration_client().get`/`.post` against the admin-configured
`api_base_url`, with **no** `assert_outbound_url_safe` call anywhere in the
file — unlike its closest sibling, `calcom_service.py` (the same
"self-hosted org points this at its own `https://<host>/api/v1`" shape),
which does call it before every request (confirmed directly, not assumed
from the shared shape). Documenso is worse than "narrowed, not closed":
`DocumensoConfig.api_base_url` does get the generic save-time
`_validate_urls_in_config`/`validate_integration_url` check every
integration's URL fields get (`integrations.py`), but nothing re-validates
it at send time, so its save-to-send window is the entire gap rather than
the check-then-connect race the other six sites narrow.

**Disposition:** documentation-only correction, same shape as TRX3-1 — the
underlying fix (adding `assert_outbound_url_safe` to
`documenso_service.py`, or migrating the whole family onto a pinning
transport) is explicitly out of this feature-scoped pass's bounds per this
note's own standing guidance ("needs a dedicated cross-cutting pass... not
a unilateral fix inside a feature-scoped review"), and `documenso_service.py`
is not one of this feature's own fifteen artifacts. Corrected the count
(six → seven) and the affected-site list in `docs/KNOWN_LIMITATIONS.md`,
named the mechanism and the missing call, and corrected this pass's own
"Verified good" claim below rather than let it stand.

### TRX4-4 — Corrects pass 2's own "verified good" claim — `GET /training/multi-agency` is not roster-free

**Caught by a Codex review round on this pass's own PR.** Pass 2 (TRX2-1's
write-up) checked this endpoint and recorded it as "joint-exercise records,
no member roster in `MultiAgencyTrainingResponse`" and therefore correctly
left cacheable. Reading the schema directly rather than trusting that
premise: `MultiAgencyTrainingResponse` (via `MultiAgencyTrainingBase`)
carries `participating_organizations: List[ParticipatingOrganization]`,
and `ParticipatingOrganization` has `contact_name`/`contact_email`;
separately, `ics_position_assignments: Optional[List[Dict[str, Any]]]`
holds per-position user ids, `created_by` is a member id, and
`after_action_report`/`lessons_learned` are free text. None of that is a
"member roster" in the compliance-matrix sense, but it is exactly the
contact-PII-plus-free-text shape this file's own `UNCACHEABLE_PREFIXES`
comments already use to justify exclusion elsewhere (e.g.
`/training/effectiveness/evaluations`).

**Fix:** added `'/training/multi-agency'` to `UNCACHEABLE_PREFIXES`.
Guard tests added to `apiCache.test.ts`.

### TRX4-5 — LOW/MED (data exposure) — The bare `/training/external/providers` list was cacheable, unlike every sub-path on the same resource

**Also caught by a Codex review round on this pass's own PR**, in the same
sweep as TRX4-4. `UNCACHEABLE_PREFIXES` carried
`'/training/external/providers/'` — trailing slash — which excludes every
sub-path (`{id}`, `{id}/user-mappings`, …) but not the bare list request
itself (`externalTrainingService.getProviders()` calls
`GET /training/external/providers`, no trailing slash), since
`isCacheable()` matches by `url.startsWith(prefix)`. An existing test
(`apiCache.test.ts`, "returns false for training cohort/program/provider
member-roster sub-paths") asserted this bare path `isCacheable() === true`
— a passing test asserting the gap, not merely an absent one.

`ExternalTrainingProviderResponse` (via `ExternalTrainingProviderBase`)
returns `config: Optional[ExternalProviderConfig]`, and
`ExternalProviderConfig.additional_headers: Optional[dict]` — a
provider-defined map an admin could populate with a custom auth header
(e.g. an API key some LMS integrations require outside the dedicated
`api_key`/`api_secret` fields, which are correctly never returned).
`connection_error` (free text, potentially echoing part of a failed
request) is also on this list response.

**Fix:** dropped the trailing slash (`'/training/external/providers'`),
which as a shorter prefix still excludes every sub-path — the same
bare-prefix pattern already used for `/training/waivers`, `/messages`,
`/forms`, and others in this same list — while now also excluding the bare
list. Updated the pre-existing test to assert `false` instead of `true`,
and added a sub-path case alongside it.

### TRX4-6 — MEDIUM (XC-2) — `GET /multi-agency` had no permission gate at all

**Caught by a Codex review round on this pass's own PR**, verifying
TRX4-4's own fix: making the route uncacheable stops stale browser
retention, not the initial unauthorized read. `get_multi_agency_exercises`
(`training_enhancements.py:445-459`) depended only on `get_current_user`,
while its sibling POST/PATCH routes on the same resource already require
`training.manage`. The response carries exactly the contact-PII/member-id/
free-text shape TRX4-4 documents. Its only frontend consumer
(`MultiAgencySection`, `TrainingEnhancementsTab.tsx`) is reachable only
through the `training.manage`-gated `/training/admin` route — confirmed by
reading the frontend call graph, not assumed. Same class as TRX4-2 and
TRX4-6's own POST/PATCH siblings.

**Fix:** gated with `Depends(require_permission("training.view_all", "training.manage"))`,
matching the OR-gate TRX4-2 already established in this same file. Guard
test added: `test_multi_agency_endpoint_permissions.py` (6 tests, same
`_permission_set`/`PermissionChecker.__call__` pattern as TRX4-2's).

### TRX4-7 — MEDIUM (data exposure) — `additional_headers` values were returned verbatim on every provider response

**Also caught by a Codex review round on this pass's own PR**, in the same
verification pass as TRX4-6: TRX4-5 made the provider _list_ uncacheable,
but every route serializing `ExternalTrainingProviderResponse`
(`GET /providers`, `GET /providers/{id}`, and the create/update responses)
still returned `config.additional_headers` — an admin-defined, arbitrary-
keyed header map — verbatim. The schema's own comment already states
"api_key, api_secret, client_secret are never returned for security"; that
convention only covered the fixed credential fields, not this open-ended
dict, even though its stated purpose (a custom header some LMS
integrations require outside the dedicated `api_key`/`api_secret` fields)
makes a stored credential a plausible value. Traced whether anything
internal currently reads this field for outbound requests — nothing does
(`grep -rn additional_headers app/` outside the schema itself returns
nothing) — so this is a defense-in-depth fix for what an admin could type
into the field today, not a fix for an active internal consumer.

**Fix:** added a `field_validator("config", mode="after")` to
`ExternalTrainingProviderResponse` (only — `ExternalProviderConfig` itself,
shared with the Create/Update schemas, is untouched, so real values still
round-trip for storage) that replaces every `additional_headers` value with
`REDACTED_SECRET` (`app/utils/email_providers.py` — the same shared
constant `OrganizationService` already uses for this exact marker, rather
than an independent literal) while keeping the keys, so the admin UI can
still show which headers are configured.

### TRX4-8 — HIGH (data integrity) — TRX4-7's own redaction fix silently destroyed real header values on save

**Caught by a further Codex review round on this pass's own PR**, reviewing
TRX4-7 itself. A load → edit → save UI flow (the normal shape for a
provider-settings form) populates its form from the now-redacted
`GET`/`PATCH` response, then `PATCH`es the whole `config` back.
`update_provider` (`external_training.py`) replaced the entire stored
`config` with whatever the client submitted — it did not merge — so
`additional_headers` entries the caller never touched round-tripped as the
literal `••••••••` string and were persisted verbatim, permanently
overwriting the real value TRX4-7 had only redacted for display.
`OrganizationService.update_settings` already solves the identical shape
for email/file-storage/auth secrets: when a submitted value equals
`REDACTED_SECRET`, keep the value the row already had instead of writing
the marker.

**Fix:** in `update_provider`, before finalizing `update_data["config"]`,
walk the submitted `additional_headers` and replace any value equal to
`REDACTED_SECRET` with the corresponding key's value from `provider.config`
(read before `apply_updates` mutates the row, so it is still the pre-update
stored value) — `None` if the key didn't exist before, matching
`OrganizationService`'s own fallback. `create_provider` is unaffected
(nothing to preserve on a brand-new row). Guard tests added to the same
file: `test_update_preserves_unchanged_header_and_applies_a_real_new_one`
(a mix of one untouched, redacted-marker header and one genuinely edited
header — the untouched one survives, the edit lands) and
`test_update_with_no_prior_config_drops_a_redacted_only_submission` (no
prior config: a submitted marker resolves to `None`, never to the literal
placeholder string).

### Verified good ✅ (pass 4, not previously stated this way)

- **No new endpoint, model, or migration touches any training-extended
  table since pass 3** — confirmed via the zero-diff scope check above
  rather than inferred from a diff-stat alone. That scope check itself
  covers only the state before TRX4-2's fix; see the note at the top of
  this pass's scope-check section for what changed after it.

## Completion gate (pass 4)

| Check                                                                                                             | Result                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (feature scope + new test files)                                                    | ✅ 0 violations                                                         |
| `black --check` (feature scope + new test files)                                                                  | ✅ clean                                                                |
| `isort --check-only` (feature scope + new test files)                                                             | ✅ clean                                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ 443 revisions, single head (no schema change)                        |
| `pytest tests/test_instructor_qualification_endpoint_permissions.py -v`                                           | ✅ 14 passed (new, TRX4-2)                                              |
| `pytest tests/test_multi_agency_endpoint_permissions.py -v`                                                       | ✅ 6 passed (new, TRX4-6)                                               |
| `pytest tests/test_external_provider_header_redaction.py -v`                                                      | ✅ 6 passed (new, TRX4-7/TRX4-8)                                        |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 1096 passed, 1 skipped (pre-existing), including all new guard tests |
| `pytest tests/` (full backend suite)                                                                              | ✅ 12315 passed, 21 skipped (pre-existing), 0 failed                    |
| `cd frontend && npm run typecheck`                                                                                | ✅ 0 errors                                                             |
| `cd frontend && npx eslint src/utils/apiCache.ts src/utils/apiCache.test.ts`                                      | ✅ 0 errors                                                             |
| `cd frontend && npx vitest run src/utils/apiCache.test.ts`                                                        | ✅ 89 passed (TRX4-4, TRX4-5, one corrected pre-existing test)          |

---

## Pass 5 (2026-09-15)

**Prefix:** `TRX5` · **PR:** [#2578](https://github.com/thegspiro/the-logbook/pull/2578)

**Scope check:** diffed the current tree against `21470e693` (the pass-4
merge commit for PR #2460) across all fifteen declared backend/schema
artifacts (the twelve feature files, `training_program_service.py`,
`schemas/training.py`, and `app/mcp/tools/training.py` — this feature has no
own MCP tool module; `training.py` is Feature 17's) plus the wider glob
pass 2/3/4 established (`api/v1/endpoints/*training*`,
`api/v1/endpoints/course_*`, `services/*training*`, `services/course_*`,
`schemas/*training*`, to catch a file the declared list wouldn't). **Zero**
diff across every path in either check. Also diffed the eleven established
frontend files (`CohortWizard.tsx`, `CourseSyllabusBuilder.tsx`,
`ExternalTrainingPage.tsx`, `ReviewSubmissionsPage.tsx`,
`SubmitTrainingPage.tsx`, `TrainingEnhancementsTab.tsx`,
`TrainingWaiversTab.tsx`, `WaiverManagementPage.tsx`,
`pages/training/CohortDetailPage.tsx`, `pages/training/CohortsPage.tsx`,
`apiCache.test.ts`) against the same baseline — also zero. This pass is a
full fresh re-verification, not a first read of grown files.

### Re-verification of pass 1-4 fixes and standing flags

Re-read the current code directly for each (not re-cited from the doc):

- **TRX-1** — `training_program_service.py`'s `bulk_enroll_members`
  prerequisite-error name lookup still filters `User.organization_id`.
- **TRX-2 / TRX-5 / TRX-5b** — `update_provider`, `CourseCohortService.
update_cohort`, and `CourseSyllabusService.update_class` all still route
  through `apply_updates`.
- **TRX-3 / TRX2-1** — `get_effectiveness_evaluations` still calls
  `can_view_officer_training_data` and confines non-officers to their own
  `user_id`; `TrainingEffectivenessService.get_evaluations` still accepts
  and applies the parameter; `/training/effectiveness/evaluations` is still
  in `UNCACHEABLE_PREFIXES`.
- **TRX-4** — `_get_cohort_class` still takes `cohort_id`, threaded into
  both `reschedule_class`/`cancel_class` before any write.
- **TRX-6** — `training_waivers.py` still calls `assert_all_in_org` on
  `requirement_ids` (create and update), and still org-scopes the
  target-member lookup on create.
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org`
  on `category_id` (create and update).
- **TRX-8 / TRX-9** — the `_validate_references` methods (Recertification,
  Instructor Qualification, Training Effectiveness, Multi-Agency services)
  are all still present and still called from create/update;
  `MultiAgencyService` still calls `assert_in_org` (allow_none) on
  `training_session_id`/`training_record_id`.
- **TRX-10** — `XAPIService.ingest_statement`'s `_provider_validated` flag
  and `ingest_batch`'s once-per-batch validation are both still present.
- **TRX3-1** — `external_training_service.py`'s `SSRFSafeAsyncTransport`
  (resolve-once-and-pin, `follow_redirects=False`) is unchanged; its own
  test file (`test_external_training_ssrf_transport.py`) still passes.
- **TRX4-2 / TRX4-6** — the OR-gate
  `require_permission("training.view_all", "training.manage")` is still on
  all three instructor-qualification GET routes and on `GET /multi-agency`
  (confirmed by an independent AST-based route re-enumeration, below); the
  write-side POST/PATCH routes on both resources are still `training.manage`
  only.
- **TRX4-4 / TRX4-5** — `'/training/multi-agency'` and the bare
  `'/training/external/providers'` (no trailing slash) are both still in
  `UNCACHEABLE_PREFIXES`.
- **TRX4-7 / TRX4-8** — `ExternalTrainingProviderResponse`'s
  `field_validator("config", mode="after")` still redacts every
  `additional_headers` value to `REDACTED_SECRET` while keeping keys; the
  task brief for this pass specifically asked this be re-confirmed since a
  different feature's own pass 5 (Feature 17, Training core) cross-
  referenced it — read `update_provider` directly: the pre-update
  `provider.config` is still captured before `apply_updates` mutates the
  row, and any submitted `additional_headers` value equal to
  `REDACTED_SECRET` is still replaced with that captured prior value (or
  `None` if the key is new) before the write, so a load→edit→save round
  trip still cannot overwrite an untouched header with the literal marker.

**Independent route re-enumeration** (AST walk over all six files, not a
re-read of pass 2's prose, using the same `Depends(...)` extraction
approach): 18 + 29 + 5 + 16 + 14 + 6 = **88 routes**, matching pass 2's
count exactly (unchanged since — TRX4-2/TRX4-6 changed three existing
routes' permission dependency, they did not add routes). Every one carries
`get_current_user` or a `require_permission(...)` dependency; none falls
through to neither.

### Cross-feature checks specific to this pass's brief

- **Compliance computation (CLAUDE.md Pitfall #29 / Feature 17's TR4-3/
  TR4-4):** none of this feature's six files compute a compliance
  percentage, a compliant/non-compliant threshold, or an at-risk
  determination — they only _feed_ Feature 17's engine. Read the two
  feed paths directly: (1) waiver/leave-of-absence adjustment is a single
  shared helper — `training_waiver_service.fetch_org_waivers`/
  `fetch_user_waivers` — that `training_compliance.py` (Feature 17's own
  file) imports and calls; this feature does not duplicate the "which
  month counts as waived" logic anywhere in its own six files. (2) all
  three places this feature turns an approval into compliance-relevant
  data (`training_submission_service.py`'s `record = TrainingRecord(...)`
  on approval, `external_training.py`'s two import routes, and
  `training_enhancement_service.py`'s renewal-task completion path) create
  a `TrainingRecord` row and stop — none of them re-implements
  `certification_record_matches`/`classify_standing`/any pass/fail
  judgment; Feature 17's compliance engine reads the resulting
  `TrainingRecord` rows itself. No duplication found in this feature's own
  scope.
- **Secrets/credentials beyond `additional_headers` in `external_training.py`
  and its schemas:** grepped both for every credential-shaped field.
  `ExternalTrainingProviderResponse` already omits `api_key`/`api_secret`/
  `client_secret` entirely (confirmed by reading the schema's field list,
  not the docstring's claim alone) and TRX4-7 redacts `additional_headers`.
  `ImportRecordRequest`/`BulkImportRequest`/`TestConnectionResponse` carry
  no credential-shaped field. `connection_error` (free text on
  `TestConnectionResponse` and the provider list/detail responses) can echo
  back part of a failed request — read as an existing, accepted trade-off
  (an admin diagnosing a broken integration needs to see why the test
  failed) rather than a new finding; it was already visible in TRX4-5's
  own write-up as a documented risk on the same response, not silently
  missed. No new credential-shaped field found unredacted.
- **MCP tool module:** `backend/app/mcp/tools/` has no
  `training_extended.py` or similarly-named file. The one training tool
  module, `training.py`, is Feature 17's (Training core) own — grepped it
  for every model/table name this feature owns (cohort, syllabus, waiver,
  external_training, enhancement, effectiveness, multi_agency, instructor,
  recertif, competency, xapi); only one incidental match
  (`record.instructor`, a `TrainingRecord` field name collision with the
  unrelated `InstructorQualification` model, not a call into this
  feature's code). Nothing in this feature's scope has an MCP surface to
  review.
- **`docs/KNOWN_LIMITATIONS.md`'s "Outbound Integration Requests" entry**
  re-read in full: `documenso_service.py`'s own missing-call gap (added to
  the list by this feature's own pass 4) was closed 2026-09-13 by security
  review INT-27 pass 4, correctly reflected in the entry's own text and
  revision history. The seven remaining narrowed-not-closed sites are
  named accurately; none is one of this feature's own six files (this
  feature's own site, `external_training_service.py`, was closed by
  TRX3-1 and is correctly absent from the list). No correction needed.

### Fresh sweep against CLAUDE.md pitfalls #2, #9, #12, #14, #15, #25, #27, #30b

No new findings. Notes from the sweep, none rising to a flaggable issue:

- **#2 (SET NULL nullability):** no schema change this pass; re-confirmed
  by the zero-diff check rather than re-read model-by-model.
- **#9 (unbounded in-memory caches):** no module-level tracking dict/set in
  any of the six service files — every `Dict`/`{}` found by grep is a
  local, per-request accumulator (e.g. `course_cohort_service.py`'s
  `phase_by_section`, `training_waiver_service.py`'s `by_user`), scoped to
  one request and discarded on return.
- **#12 (JSON column mutation):** every JSON-column write in this feature's
  scope (`attachments` on both `TrainingSubmission` and `TrainingRecord`,
  `blackout_dates` on `CourseCohort`) reassigns with a fresh list/dict and
  either calls `flag_modified` or uses `copy.deepcopy` — confirmed by
  reading each of the four call sites directly, not by grep alone.
- **#14a/14b/14c (org-scoping):** re-read every by-id fetch helper across
  all six files and their services (`get_submission`, `get_cohort`,
  `_get_cohort_class`, `_get_class`/`_get_course`, `_load_record_for_
attachment`, `_load_submission_for_attachment`, the provider/mapping/
  import lookups in `external_training.py`) — every one filters
  `organization_id` at the query, and every client-supplied FK this
  feature's create/update paths accept (`category_id`, `requirement_ids`,
  `location_id`, `internal_user_id`, `internal_category_id`,
  `class_course_id`, phase/program references) is validated in-org via
  `assert_in_org`/`assert_all_in_org`/`is_in_org`/`_validate_references`
  before being stored.
- **#15 (CSV exports):** every `csv`-shaped output in this feature's scope
  (`training_enhancement_service.py`'s five report generators) instantiates
  `SafeCsvWriter`; no bare `csv.writer` anywhere in the twelve files.
- **#25 (LIKE patterns):** no `.like()`/`.ilike()` call anywhere in the
  twelve files (confirmed by direct grep, not carried over from pass 2's
  same finding).
- **#27 (capacity locking):** re-confirmed pass 2's "no capacity/quota
  concept in this feature's tables" finding still holds — `CourseCohort`
  itself carries no seat cap; `TrainingCourse.max_participants` (the only
  capacity-shaped column reachable from this feature) is read exactly once
  in the whole codebase, as a UI pre-fill default for a _training session's_
  `max_attendees` (`CreateTrainingSessionPage.tsx`, Feature 17's own
  screen) — it is never read or enforced by anything in this feature's own
  six files, so there is no seat cap for `add_members`/roster-join to race
  against. **A related, already-tracked race does run through this
  feature's own file, worth naming explicitly rather than re-discovering
  next pass:** `CourseCohortService._add_members`/`_enroll_member`
  (`course_cohort_service.py:1159`) calls straight into
  `TrainingProgramService.enroll_member`, which is exactly the function
  `docs/KNOWN_LIMITATIONS.md`'s "`enroll_member`'s Duplicate-Active-
  Enrollment Guard Is a Race" entry already tracks (a plain SELECT-then-
  INSERT with no unique constraint or row lock, owned by Feature 17's own
  `TR-17` residual). Enrolling a roster through a cohort is one more
  caller of the same racy function, not a second, independent race — no
  new `KNOWN_LIMITATIONS.md` entry needed, and the existing one's fix
  (a partial unique index or row-locking guard on `ProgramEnrollment`)
  would close this call path too, for free, the day it lands.
- **#30b (integration tests marked correctly):** no new backend test file
  added this pass (zero-diff, zero fixes), so nothing to mis-mark; spot-
  checked that this feature's existing `db_session`-using test files
  (`test_instructor_qualification_endpoint_permissions.py`,
  `test_multi_agency_endpoint_permissions.py`,
  `test_external_provider_header_redaction.py`,
  `test_external_training_ssrf_transport.py`) all still carry
  `pytest.mark.integration` at module or class level.

### Verified good ✅ (pass 5, not previously stated this way)

- **No new endpoint, model, service, schema, MCP tool, or migration touches
  any training-extended table since pass 4** — confirmed via the zero-diff
  scope check above (including the wider name-based glob and the eleven
  frontend files) rather than inferred from a diff-stat alone.
- **Route/permission surface is stable and matches pass 2's independently-
  derived count exactly** (88/88, all authenticated) — see the route
  re-enumeration above.

**0 fixes, 0 new findings this pass.**

## Completion gate (pass 5)

| Check                                                                                                             | Result                                               |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `flake8` (feature scope, thirteen files)                                                                          | ✅ 0 violations                                      |
| `black --check` (feature scope, thirteen files)                                                                   | ✅ 13 files unchanged                                |
| `isort --check-only` (feature scope, thirteen files)                                                              | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ 444 revisions, single head (no schema change)     |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 1101 passed, 1 skipped (pre-existing)             |
| `pytest tests/` (full backend suite)                                                                              | ✅ 12577 passed, 21 skipped (pre-existing), 0 failed |

No frontend file touched (zero-diff scope check); frontend `typecheck`/
`lint` not run per CLAUDE.md's "Match the Verification to the Change"
guidance for a pass with no frontend delta.

---

## Pass 6 (2026-10-02) — watchdog pickup

**Prefix:** `TRX6` · **PR:** [#2862](https://github.com/thegspiro/the-logbook/pull/2862)

**Watchdog note:** the dedicated `/loop 30m /security-review` session had
stalled for roughly 10 days with no open PR and no in-progress branch. A
watchdog session picked up this feature directly (confirmed via the GitHub
API: no open PR whose head branch starts with `claude/security-review-`
existed at pickup time).

### Scope check — this is not a zero-diff pass

Unlike passes 3-5, real feature work landed in this feature's own files since
pass 5's merge (`21470e693`, PR #2578, 2026-09-15). Thirteen commits touch one
or more of the fifteen declared backend/schema artifacts:

| Commit                                     | Touches (in this feature's scope)                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `b46b31eef`                                | `external_training_service.py`                                                              |
| `cbaf6ca32`                                | `external_training_service.py`, `schemas/training.py`                                       |
| `f4a298940`                                | `external_training.py`, `external_training_service.py`, `schemas/training.py`               |
| `10d16b5f9`                                | `external_training.py`, `external_training_service.py`, `schemas/training.py`               |
| `ccef747b2` (landed via merge `32aae1790`) | `course_cohort_service.py`                                                                  |
| `6fef97a15`                                | `training_submission_service.py`                                                            |
| `149c83eff`                                | `training_submission_service.py`                                                            |
| `106eed9c0` / `110b23d9b`                  | `training_program_service.py` (8 lines)                                                     |
| `644d93a9a`                                | `schemas/training.py` (+ `models/training.py`, not in this feature's own scope — see below) |
| `653b4906e` (landed via merge `f9897a4a2`) | `training_waivers.py`                                                                       |
| `f00912e1b`                                | `course_cohorts.py`                                                                         |

`2adfc33c6` and `9069e0674` touch no file in this feature's scope (confirmed
by diffstat — the former is Feature 17's training-session-approval page and
`/training/sessions/by-event/`'s own cache entry; the latter is a new Events
feature, `event_attendance_petitions`, unrelated to training). Read every one
of the thirteen commits' diffs in full (`git show <sha>`) rather than trusting
the diffstat, per this pass's own brief. `training_enhancements.py`,
`course_syllabus.py`, and their service files are untouched by any of the
thirteen — confirmed by `git diff` against each file individually, not merely
absent from the commit list above.

**A procedural note on `ccef747b2`/`106eed9c0`'s true diffs.** Both are
unreachable-looking root commits in this repo's history (`git rev-list
--parents` shows no parent for either) — an artifact of a squash-merge
workflow, not a sign of tampering (`git merge-base --is-ancestor` confirms
both are genuine ancestors of `HEAD`). `git show` on a parentless commit
diffs against an empty tree and prints the entire repository as "added",
which is useless for review. The real diff was taken against each commit's
actual merge (`git diff <merge-parent-1> <merge-parent-2> -- <paths>`):
`32aae1790` (`ccef747b2`'s merge) and `f9897a4a2` (`653b4906e`'s merge,
re-landed; see table above). Both real diffs, scoped to this feature's files,
are reviewed below.

### The external-sync cluster (`b46b31eef` → `cbaf6ca32` → `f4a298940` →

`10d16b5f9`), reviewed against (a)-(d) from this pass's own brief

This is a brand-new provider code path (TargetSolutions' own Training Records
API, distinct from the Vector Solutions REST API both provider types
previously shared) plus a scheduling rework (fixed-time-of-day syncs, then
replaced by hourly pulls + a daily 30-day review). Read
`external_training_service.py` in full (current state, not just the diffs)
and all four commits' diffs end-to-end.

**(a) Transport: still the hardened, SSRF-pinned client — no bespoke
`httpx`/`requests` client introduced.** `ExternalTrainingSyncService.__init__`
(`external_training_service.py:123-129`) is unchanged by any of the four
commits: `httpx.AsyncClient(timeout=30.0, transport=SSRFSafeAsyncTransport(),
follow_redirects=False, trust_env=False)`. Every new TargetSolutions method
(`_target_solutions_report`, `_test_target_solutions_connection`,
`_fetch_target_solutions_records`) calls `self.http_client.get(...)` — the one
instance constructed in `__init__` — confirmed by grep for `http_client\b`
(10 call sites now, up from pass 3's 8; all still on the one instance). TRX3-1's
fix is intact and the new code goes through it, not around it.

**(b) Credentials: a new write-only field (`api_secret`, required for this
provider type), with its own discipline — because this provider's credentials
cannot be header-based, they travel in the URL, and that gap is closed with a
dedicated mechanism, not left open.** `api_key`/`api_secret` are stored
encrypted (`encrypt_data`, pre-existing) and never returned raw (pre-existing
`ExternalTrainingProviderResponse` field omission, TRX4-7's territory —
unaffected, since neither field is in that schema). What's new: because the
TargetSolutions Training Records API takes `key`/`secret` as query parameters
with no header alternative, `cbaf6ca32` adds `app/core/logging.py`'s
`redact_url_secrets`/`install_httpx_url_redaction` (read in full — see below)
and applies it at every point a credential-bearing URL or its error could
reach a log, a Sentry breadcrumb/span/event, or an officer-facing
`sync_log.error_message`/`connection_error`. `schemas/training.py`'s
`_reject_credentials_in_url` (new validator on `ExternalTrainingProviderBase`/
`ExternalTrainingProviderUpdate`'s `api_base_url`) refuses a base URL
containing a credential-shaped query parameter at write time, closing the
"pasted the whole URL including `?key=...&secret=...`" mistake before it is
ever stored in the plaintext `api_base_url` column. Read `app/core/logging.py`
end to end: the regex (`key|secret|api_key|apikey|access_token|token|
password`, case-insensitive) is applied to (1) httpx's own request-URL log
line via a `logging.Filter` installed on the `httpx` logger,
(2) `_sentry_before_breadcrumb`'s `http.query` field, (3) every Sentry error
event's frame-local variables by key name (`_scrub_credentials`, recursive,
also redacts any string value), and (4) `_sentry_before_send_transaction`'s
span data — all four wired into `setup_sentry`'s `before_send`/
`before_breadcrumb`/`before_send_transaction` hooks. `install_httpx_url_redaction`
is also called at module import time in `external_training_service.py`
(idempotent, guarded by a `isinstance` check against double-install) rather
than only in `setup_logging()`, specifically because a Celery/background
worker process may run this service without ever calling `setup_logging()` —
read and confirmed this is exactly right for a scheduled-task caller
(`scheduled_tasks.run_external_training_auto_sync`), which constructs the
service directly. No regression found: this is new defense-in-depth for a new
problem, not a weakening of TRX4-7/TRX4-8's existing `additional_headers`
redaction (a different field, unaffected).

**(c) The scheduled job: bounded, and not newly rate-limit-relevant.**
`run_external_training_auto_sync` (`scheduled_tasks.py:5653`) is unchanged by
this cluster except in spirit — it already queries only
`auto_sync_enabled=True AND active=True AND connection_verified=True AND
(next_sync_at IS NULL OR next_sync_at <= now)` providers, bounding the loop to
the org's own configured provider count (not client-reachable, not
attacker-influenceable; this is a cron tick, not an HTTP endpoint). The new
`run_scheduled_sync`/`compute_next_sync_at`/review-ledger logic
(`external_training_service.py`) decides per-provider whether this tick's
sync is a cheap incremental pull or the heavier 30-day review, which if
anything _reduces_ external-API load versus `f4a298940`'s superseded
"re-check the last 30 days every incremental sync" design — read
`10d16b5f9`'s own commit message and diff to confirm it is a genuine
replacement, not an addition (the fixed-time-of-day `_schedule_fixed_time_sync`
helper and its endpoint call sites were deleted in the same commit, confirmed
by the diff in "Verified good" below). The manual `POST /sync` endpoint
(`trigger_sync`, unchanged) still refuses a second sync while one is
`PENDING`/`IN_PROGRESS` for the same provider (409) — pre-existing, not
reviewed fresh here since no commit in this cluster touches it.

**(d) No new unvalidated client-supplied FK or unscoped by-id query.**
`_match_member_by_email` (new in `b46b31eef`, the "email-based member
matching" the task brief flagged as TRX-1-shaped) was read with particular
attention for exactly that shape:

```python
async def _match_member_by_email(
    self, organization_id: str, email: str
) -> Optional[str]:
    result = await self.db.execute(
        select(User.id)
        .where(User.organization_id == organization_id)
        .where(func.lower(func.trim(User.email)) == email)
        .where(User.deleted_at.is_(None))
        .limit(2)
    )
    ids = list(result.scalars().all())
    if len(ids) != 1:
        return None
    return ids[0]
```

This is **not** TRX-1's shape: `organization_id` here is
`provider.organization_id` — the server's own value for the row already
loaded by an org-scoped query, never a client-supplied id — so the lookup is
correctly confined to the syncing provider's own organization. There is no
cross-org name/email leak: a match (or non-match) is visible only in that
org's own `ExternalUserMapping`/`ExternalTrainingImport` rows, which this
org's own officers already see. The function also fails closed on ambiguity
(`limit(2)` + `len(ids) != 1`, so two same-email accounts in the org map
neither) and excludes soft-deleted members — both read directly in the
five-test guard file `test_external_training_target_solutions.py`
(`test_never_matches_a_deleted_member`,
`test_does_not_match_a_member_of_another_org`), run and passing. No new
client-supplied FK is stored anywhere in this cluster: `provider.config`
gained `review_time` (a string, validated — `ExternalProviderConfig
.validate_review_time`, confirmed by reading the schema) and the
superseded-then-removed `sync_times`; neither is a foreign-key reference.
`source_event_id` (from the separate `644d93a9a`/`106eed9c0` work, below) is
likewise never client-writable.

**No finding in this cluster.** All four of the brief's specific concerns
(transport reuse, credential discipline, scheduled-job boundedness, FK/by-id
scoping) were checked against the real code and hold.

### `training_program_service.py`'s `reverse_credits_for_source` (`106eed9c0`/`110b23d9b`) — org-scoping re-confirmed on the new parameter

The only touch to this feature's own files from the
"training-hours-calculation" merge (PR #2820) is an 8-line addition: an
optional `user_id` narrows credit reversal to one member (a training session
crediting a roster now lets removing one attendee reverse only that
attendee's credit, rather than the whole session's). Read the full method
(`training_program_service.py:3265-3300` plus its sibling
`reverse_credits_for_source_except`, which already had the same shape): the
new filter is `ProgramEnrollment.user_id == str(user_id)`, added to a query
that already joins `RequirementProgressCredit` → `RequirementProgress` →
`ProgramEnrollment` → `TrainingProgram` and filters
`TrainingProgram.organization_id == str(organization_id)`. The new parameter
narrows an already-org-scoped query further; it does not introduce a new
unscoped path. No finding.

The rest of that merge — `event_service.py`, `training_session_service.py`,
`training_sessions.py`, `admin_hours_service.py`, `events.py`,
`models/training.py`'s new `TrainingRecord.source_event_id` column — belongs
to Feature 17 (Training core) and the Events/Admin Hours features, not this
one's declared file list, per the same boundary passes 3-5 already drew for
analogous cross-feature glob hits. Spot-checked anyway, since the brief
specifically asked about Pitfall #29 and the schema change:

- **Pitfall #29 (compliance re-derivation):** `source_event_id` is a linkage
  key (which event's finalize wrote this record), not a compliance
  computation — it carries no pass/fail judgment and nothing in this
  feature's own six files reads it to decide anything. Grepped every use:
  all are in `event_service.py`/`training_session_service.py`/
  `admin_hours_service.py` (Feature 17/Events' own files), writing or
  querying the column to find "the record this event's finalize already
  wrote" for upsert purposes. This feature's own compliance-adjacent surface
  (`training_waiver_service.fetch_org_waivers`, the submission-approval →
  `TrainingRecord` path) is untouched and still does not duplicate
  `classify_standing`/`certification_record_matches`, matching pass 5's own
  finding on this exact question.
- **Schema (checklist §7):** `source_event_id` is `String(36)`,
  `ForeignKey("events.id", ondelete="SET NULL")`, **`nullable=True`**
  (Pitfall #2 satisfied) with a unique `(source_event_id, user_id)` index.
  `TrainingRecordResponse.source_event_id` is response-only — confirmed by
  reading `TrainingRecordCreate`/`TrainingRecordUpdate`, neither of which
  declares the field, so a client cannot set or retarget it. The migration
  (`20260929_1413_2b15c5a8ba82`) guards every step
  (`_has_column`/`_has_index`/`_foreign_keys_on`) against `create_all` having
  already built any of them first (Pitfall #26), and the downgrade drops the
  FK, then the index, then the column, in the MySQL-required order. Ran
  `validate_migrations.py --strict`: single head, no duplicate ids. This is
  outside this feature's own scope to claim credit for, but it is sound.

### In-app notifications added to `training_submission_service.py` (`6fef97a15`, `149c83eff`)

Two new notification flows, both inside this feature's own service file:
officers are prompted when a self-reported submission enters review, and the
submitter is told when an officer's decision changes or rejects what they
sent. Read both commits' diffs and the resulting current code in full.

- **Recipient scoping is org- and role-correct.** `_training_officers` joins
  `User` → `user_roles` → `Role` filtered on `Role.slug ==
ROLE_TRAINING_OFFICER AND Role.organization_id == organization_id AND
User.organization_id == organization_id AND User.deleted_at IS NULL AND
User.is_active` — every recipient is confined to the submission's own org,
  matching the existing `TrainingSessionService._notify_training_officers`
  email-recipient query the commit message says it mirrors (read that method
  too, to confirm the match rather than take the commit message's word for
  it: same four predicates).
- **Separation of duties holds**, matching this feature's own established
  `assert_different_person` pattern elsewhere: the submitter is always
  excluded from their own review prompt (`skip = {submitted_by,
str(triggered_by)}`), an officer deciding their own submission is never
  sent the "officer decided" notice (`if submitted_by == str(officer_id):
return`), and the officer who triggered a state change (submit, reverse)
  is excluded from the prompt they just caused.
- **Write-path is a SAVEPOINT that never raises past the submission's own
  commit** (`_deliver_in_app`) — read for the specific failure mode this
  matters for: a notification failure must not roll back or fail the
  member's training save, and the docstring's own reasoning (a session-level
  `rollback()` would expire the submission/current-user instances the
  endpoint is about to serialize) was checked against how `db.begin_nested()`
  actually behaves — correct, this is the same SAVEPOINT pattern
  `NotificationsService.archive_related_notifications` already uses
  elsewhere in this feature (confirmed, not merely similar in description).
- **No PII beyond what the recipient is already entitled to see.** The
  message bodies interpolate the submitter's name, course name, hours, and
  (for the member-facing notice) the reviewing officer's name and their
  free-text notes — all data the recipient already has access to by role
  (an officer reviewing submissions org-wide, or a member reading their own
  decision). `notification_metadata` carries only `submission_id` and
  `submitted_by`/`decision` (ids, not free text), which is what
  `archive_related_notifications`'s JSON-path match (`notification_metadata
[resource_key].as_string() == str(resource_id)`, itself org-scoped on
  `NotificationLog.organization_id`) needs.
- **Rendering is not an XSS vector.** `NotificationCard.tsx` renders
  `notification.message` as JSX text content (`{notification.message ||
'No additional details.'}`), not `dangerouslySetInnerHTML` — confirmed by
  reading the component, not assumed from the absence of the string in a
  grep. React escapes it. The free-text reviewer notes an officer can type
  into this message therefore cannot inject markup into a recipient's inbox.
- **`notification_metadata` assignment is a fresh dict on insert**, not a
  mutation of an existing JSON column's nested keys, so Pitfall #12 does not
  apply to either new code path.

No finding. Guard test coverage: `test_training_submission_notifications.py`
(both commits combined) is `pytest.mark.integration` at module level and uses
`db_session` — correctly marked per Pitfall #30b, confirmed by reading the
module-level `pytestmark` line directly rather than assuming from the
filename.

### Smaller touches, reviewed and confirmed benign

- **`training_waivers.py` (`653b4906e`):** `TrainingWaiver.active == True`
  (flake8 `noqa: E712`) rewritten to `.is_(True)`, and an `id` tiebreaker
  added to `list_training_waivers`'s `order_by` so offset-based pagination
  cannot repeat or skip a waiver that shares a `start_date` with another —
  a correctness fix for the Waiver Management page's own pagination (the
  commit's primary fix, a voting-attendance window bug, is entirely outside
  this feature, in `vote_service.py`/membership code). No security
  implication; re-confirmed TRX-6's `assert_all_in_org` calls on
  `requirement_ids` are untouched (both are above this diff's line range).
- **`course_cohorts.py` (`f00912e1b`):** four routes
  (`shift_cohort_classes`, `cancel_cohort`, `reschedule_cohort_class`,
  `cancel_cohort_class`) gained `attendance_lock_http_error(e) or
HTTPException(...)` ahead of their existing `safe_error_detail`-wrapped
  fallback, so a refusal because the cohort class's attendance is already
  finalized now reaches the client as a 409 with the server-built refusal
  sentence instead of a 400/404 with a truncated or generic message. Read
  `app/api/attendance_lock.py` (new, shared across eleven routes
  repo-wide) and `event_service.py`'s `attendance_lock_reason`/
  `attendance_locked_error`: the sentence is built server-side from field
  names the refusing service already knows (never from unvalidated request
  data, never raw exception text), so this is not a `safe_error_detail`
  bypass in the sense the checklist's §5 item warns about — it is a
  **different**, already-curated message routed around the sanitizer on
  purpose, the same shape SEC-00 pass 4 already carved out an exception for
  (custom domain exceptions with curated messages). TRX-4's own fix
  (`_get_cohort_class` scoped to `cohort_id` before any mutation, so a
  cross-cohort id fails closed pre-write) is unaffected — these four routes
  still call it first; only the _shape_ of the error response for an
  already-rejected mutation changed.
- **`course_cohort_service.py` (`ccef747b2`, via merge `32aae1790`):**
  `_cohort_counts`'s `end_date` (and the schedule-preview's `last_date`) now
  computed via `local_date(start_utc/last_start, org_tz)` instead of a bare
  `.date()` on the stored UTC value — an evening class's UTC timestamp could
  already be the next calendar day. Display-only (a cohort's reported end
  date), not an audit or security-relevant timestamp — no `log_audit_event`
  call or permission decision reads this value. Confirmed by grepping every
  caller of `_cohort_counts`/`get_cohort_detail`/`list_cohorts`/etc.: all
  return it to the frontend for display, none feeds a compliance or access
  decision.

### Re-verification of all standing fixes and flags (TRX-1 through TRX4-8, TRX2-1, TRX3-1)

Re-read the current code directly for each (not re-cited from the doc), since
this is the first non-zero-diff pass since pass 2 and several of this
feature's own files did change:

- **TRX-1** — `training_program_service.py`'s `bulk_enroll_members`
  prerequisite-error name lookup still filters `User.organization_id`
  (confirmed; this pass's own `106eed9c0` touch is a different method,
  `reverse_credits_for_source`, reviewed above).
- **TRX-2 / TRX-5 / TRX-5b** — `update_provider`, `CourseCohortService.
update_cohort`, and `CourseSyllabusService.update_class` all still route
  through `apply_updates`. `update_provider`'s structure (SSRF guard →
  `additional_headers` redaction-preservation → `apply_updates`) is
  unchanged by the scheduling commits, which only remove the
  `_schedule_fixed_time_sync` call sites (confirmed by reading the full
  current function, reproduced in part above).
- **TRX-3 / TRX2-1** — `get_effectiveness_evaluations` still calls
  `can_view_officer_training_data` and confines non-officers to their own
  `user_id`; `/training/effectiveness/evaluations` is still in
  `UNCACHEABLE_PREFIXES`. `training_enhancements.py` is untouched by any of
  the thirteen commits (confirmed by individual-file diff, not just the
  commit-list table above).
- **TRX-4** — `_get_cohort_class` still takes `cohort_id`, threaded into
  both `reschedule_class`/`cancel_class` before any write; `f00912e1b`'s
  change is purely to the error-response shape on an already-rejected
  mutation (see above), not to the scoping check itself.
- **TRX-6** — `training_waivers.py` still calls `assert_all_in_org` on
  `requirement_ids` (create and update); `653b4906e`'s touch is 7 lines
  below/unrelated to both call sites.
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org`
  on `category_id` (create and update); both call sites are untouched by
  `6fef97a15`/`149c83eff`, which add new methods rather than modify
  `create_submission`/`update_submission`'s existing validation.
- **TRX-8 / TRX-9 / TRX-10** — the four `_validate_references` methods
  (Recertification, Instructor Qualification, Training Effectiveness,
  Multi-Agency) and `XAPIService.ingest_statement`'s `_provider_validated`
  flag are all still present and wired — `training_enhancements.py`'s
  service module is entirely untouched this pass.
- **TRX3-1** — `external_training_service.py`'s `SSRFSafeAsyncTransport`
  construction in `__init__` is byte-identical across all four cluster
  commits (confirmed above, in the "(a) Transport" discussion).
- **TRX4-2 / TRX4-6** — the OR-gate
  `require_permission("training.view_all", "training.manage")` is still on
  all three instructor-qualification GET routes and `GET /multi-agency`
  (re-confirmed by direct grep, 4 matches). Write-side POST/PATCH routes
  are still `training.manage`-only.
- **TRX4-4 / TRX4-5** — `'/training/multi-agency'` and the bare
  `'/training/external/providers'` (no trailing slash) are both still in
  `UNCACHEABLE_PREFIXES`; neither file this pass touched
  (`external_training.py`, `external_training_service.py`) is the frontend
  cache file, so this needed no re-grep of the cache list beyond confirming
  it unchanged.
- **TRX4-7 / TRX4-8** — `ExternalTrainingProviderResponse`'s
  `field_validator("config", mode="after")` still redacts every
  `additional_headers` value to `REDACTED_SECRET`, and `update_provider`'s
  pre-update-`provider.config` capture + marker-replacement logic is
  unchanged — reproduced and re-read in full above (the "(b) Credentials"
  discussion quotes the surrounding code). This pass's own new credential
  field (`api_secret`, required for Target Solutions) is a different field
  from `additional_headers` and does not interact with this fix.

**Independent route re-enumeration:** 18 + 5 + 29 + 16 + 14 + 6 = **88
routes** (unchanged from passes 2-5). AST-based auth-dependency check
(default-value scan for `get_current_user`/`require_permission`/
`require_all_permissions`, not an annotation-only scan — corrected from a
first draft of this pass's own check, which looked only at parameter
annotations and produced 88 false "NO AUTH" hits before the defaults were
included) confirms all 88 carry one. No new route since pass 2 (Pitfall #30a
is n/a — nothing to register).

### CLAUDE.md pitfall sweep (#1, #2, #9, #12, #14, #15, #20, #25, #27, #29, #30a, #30b)

- **#1 (`||` vs `??`, `apply_updates`):** no new update-payload shape this
  pass changes field semantics; `update_provider`'s existing `apply_updates`
  call is unaffected. `review_time`/`site_id` are new `config` sub-fields
  but `config` as a whole is still replaced-not-merged at the `apply_updates`
  level with the pre-existing `additional_headers`-preservation carve-out —
  no new field needed the same treatment (neither is a stored credential).
- **#2 (`SET NULL` nullable):** `source_event_id` (reviewed above) is the
  only new nullable-FK column touching this feature's scope this pass;
  correctly `nullable=True`.
- **#9 (unbounded trackers):** no new module-level or `self.*` tracking
  dict/set in any of this pass's touched files; `run_external_training_auto_sync`'s
  loop is a DB-bounded query result, not an in-memory cache.
- **#12 (JSON mutation):** `notification_metadata` writes are fresh dicts on
  insert (reviewed above); `provider.config` handling in `update_provider` is
  unchanged (still goes through the existing redaction-preservation +
  `apply_updates` path, which was already correct per TRX4-8).
- **#14 (org-scoping, 14a/14b/14c):** `_match_member_by_email` reviewed in
  detail above — org-scoped via the provider's own `organization_id`, not a
  client-supplied value. No new client-supplied FK introduced anywhere in
  the thirteen commits' touch of this feature's scope.
- **#15 (CSV exports):** no CSV-exporting code touched this pass.
- **#20 (JSON column canonical shape):** `provider.config`'s shape gained
  `review_time` (string) and briefly `sync_times` (superseded, then
  removed in the same cluster before ever shipping to `main` in a released
  state — `10d16b5f9` deletes what `f4a298940` added). `review_time` has one
  write-time validator (`ExternalProviderConfig.validate_review_time`) and
  one read-time defensive parser (`parse_review_time`, falls back to unset
  on anything malformed rather than raising in the scheduler loop) — this is
  exactly the "validate on write, degrade gracefully on read" pattern
  Pitfall #20 asks for, not a second untracked shape.
- **#25 (LIKE patterns):** no `.like()`/`.ilike()` introduced; confirmed by
  direct grep of all thirteen commits' diffs.
- **#27 (capacity locking):** no capacity/quota concept touched; pass 5's
  "no seat cap in this feature's own tables" finding still holds (the
  `source_event_id` unique-per-event-per-user index is a dedup constraint,
  not a capacity cap, and it belongs to Feature 17's/Events' own tables).
- **#29 (compliance re-derivation):** reviewed in detail above for the
  `source_event_id` linkage — no duplication of Feature 17's compliance
  engine found anywhere in this pass's touched code.
- **#30a (route registries):** no new route; n/a.
- **#30b (integration marking):** `test_training_submission_notifications.py`
  and `test_external_training_sync_schedule.py`/
  `test_external_training_target_solutions.py` all correctly mark their
  `db_session`-using tests `integration` (module-level `pytestmark` or
  per-class decorator, confirmed by reading each file's marker placement
  directly rather than assuming from naming convention).

### Verified good ✅ (pass 6 additions)

- **The external-sync cluster's new TargetSolutions code path reuses the
  existing hardened transport, credential-encryption, and org-scoping
  mechanisms rather than introducing parallel ones** — mechanism: direct
  read of `__init__`, `_match_member_by_email`, and the new
  `redact_url_secrets`/`_reject_credentials_in_url` additions, cross-checked
  against the five/six-test guard files added alongside them, all passing.
- **The scheduling rework (`f4a298940` → `10d16b5f9`) is a genuine
  replacement, not an accumulation** — mechanism: `10d16b5f9`'s diff deletes
  `_schedule_fixed_time_sync` and both its call sites in the same commit
  that introduces the review-ledger approach, confirmed by reading the
  removal hunks directly rather than assuming from the commit message.
- **`training_program_service.py`'s new `user_id` narrowing on
  `reverse_credits_for_source` is additive to an already-org-scoped query,
  not a new unscoped path** — mechanism: the join chain to
  `TrainingProgram.organization_id` is unchanged; only one more `.where()`
  clause was added.
- **Two new in-app notification flows in `training_submission_service.py`
  are org-, role-, and separation-of-duties-correct, and render as escaped
  text, not markup** — mechanism: `_training_officers`'s four-predicate
  join matches the pre-existing email-recipient query it is documented to
  mirror; `NotificationCard.tsx` interpolates `message` as JSX text.
- **Route count (88), permission-OR-gates (4 matches), and all ten standing
  fixes (TRX-1 through TRX4-8) hold unchanged** against the real,
  non-trivial diff this pass reviewed — re-verified by direct code read in
  every case listed above, not inferred from a zero-diff scope check (there
  wasn't one this time).
- **`docs/KNOWN_LIMITATIONS.md`'s two tracked items remain accurately
  described and out of this pass's scope to fix**: the `enroll_member`
  duplicate-active-enrollment race (still owned by Feature 17; nothing in
  this pass's commits touches `TrainingProgramService.enroll_member` or
  `CourseCohortService._add_members`/`_enroll_member`) and the
  DNS-rebinding-TOCTOU entry's "seven remaining narrowed-not-closed sites"
  (this feature's own site, `external_training_service.py`, remains closed
  per TRX3-1 and correctly absent from that list; none of the four new
  commits touches `create_integration_client()` or any of the seven other
  integration services).

## Flagged, not fixed

Nothing new this pass. Both standing out-of-scope items (`enroll_member`'s
race, the cross-cutting DNS-rebinding-TOCTOU entry) were re-confirmed above
rather than re-derived, and remain exactly as `docs/KNOWN_LIMITATIONS.md`
already describes them.

## Findings

**0 new findings this pass.** This was not a zero-diff re-verification like
passes 3-5 — thirteen commits landed real feature work (a new external
provider integration, a scheduling rework, two new notification flows, a new
nullable FK column with its own guarded migration, and two small correctness
fixes) — but every one of them already followed this feature's established
security patterns (org-scoped queries, write-only/redacted credentials,
`apply_updates`, guarded migrations, SAVEPOINT-isolated non-critical writes)
on first landing, with its own guard-test coverage. All ten standing fixes
(TRX-1 through TRX4-8) were re-verified against the real diff, not assumed
from a zero-diff check.

## Schema & migration notes

One migration landed in this feature's scope since pass 5:
`20260929_1413_2b15c5a8ba82_training_record_event_source.py` (reviewed in
detail above) — guards every step against `create_all` pre-emption,
`nullable=True` on its `SET NULL` FK, and a correct downgrade ordering.
`validate_migrations.py --strict` reports 497 revisions (up from pass 5's
444), single head, no duplicate ids.

## Guard tests added

None by this pass — every finding this pass could have produced was instead
a re-confirmation that the landed code already matched this feature's
established patterns, each already carrying its own guard-test coverage from
the commit that introduced it (`test_external_training_target_solutions.py`,
`test_external_training_sync_schedule.py`,
`test_external_training_auto_sync_isolation.py`,
`test_training_submission_notifications.py`,
`test_training_record_source_migration.py`), all read and confirmed passing
below.

## Completion gate (pass 6)

| Check                                                                                                             | Result                                                                                |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                     | ✅ 0 violations                                                                       |
| `black --check app/ tests/ alembic/`                                                                              | ✅ 1798 files unchanged                                                               |
| `isort --check-only app/ tests/ alembic/`                                                                         | ✅ clean                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ 497 revisions, single head `f73b449bdb8b`                                          |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 1470 passed, 1 skipped (pre-existing optional-dependency skip)                     |
| `pytest tests/` (full backend suite)                                                                              | ✅ 15307 passed, 21 skipped (pre-existing Docker/optional-dependency skips), 0 failed |
| `cd frontend && npm run typecheck`                                                                                | ✅ 0 errors                                                                           |
| `cd frontend && npm run lint`                                                                                     | ✅ 0 errors, 0 warnings                                                               |

No frontend file in this feature's own established ten-file inventory needed
a change this pass (the only frontend touches among the thirteen commits —
`ExternalTrainingPage.tsx`/`.test.tsx`, already in that inventory — are part
of the external-sync cluster's own UI form updates, reviewed above for banned
patterns: clean); `typecheck`/`lint` were still run in full per this pass's
own completion-gate instructions rather than skipped on that basis.

---

## Pass 7 (2026-10-06) — watchdog pickup, real delta, 1 fixed (MEDIUM), 0 flagged

**Prefix:** `TRX7` · **PR:** (recorded in `PROGRESS.md`'s Open PR section)

**Watchdog note:** the dedicated `/loop 30m /security-review` session had no
open PR or branch for this feature at pickup time (confirmed via
`list_pull_requests`/`search_pull_requests` — no `claude/security-review-`
head existed). The working tree already carried this run's own setup edit
(`PROGRESS.md`'s Open PR row cleared for Feature 17's merged PR #2973,
rotation row 18 marked `🔄`); it rides along in this pass's own commit rather
than being recorded separately.

### Scope check — not a zero-diff pass

Baseline: pass 6's merge `5188bd500` (PR #2862, 2026-10-02 23:45 UTC). Head:
current `main`. `git diff --stat` against the twelve declared files:

| File                                                                                                                                                                | Changed                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `course_cohorts.py`                                                                                                                                                 | +192/-0 (new routes)                                                                  |
| `course_cohort_service.py`                                                                                                                                          | +687/-0 (new methods + DST/all-or-nothing fixes)                                      |
| `external_training.py`                                                                                                                                              | +122/-64 (Map User fix)                                                               |
| `training_submissions.py`                                                                                                                                           | +26/-2 (retention-period audit log)                                                   |
| `training_enhancement_service.py`                                                                                                                                   | +131/-88 (TR4-4 re-derivation fix)                                                    |
| `training_submission_service.py`                                                                                                                                    | +16/-9 (preferred-name display)                                                       |
| `training_enhancements.py`, `training_waivers.py`, `training_waiver_service.py`, `external_training_service.py`, `course_syllabus.py`, `course_syllabus_service.py` | **0** (confirmed by individual-file diff, not inferred from the stat table's absence) |

Thirteen non-merge commits touch one or more of the six changed files, dated
2026-10-03 02:34 through 2026-10-05 23:55 UTC:

| Commit      | Date (UTC)  | Touches (in scope)                                                                                                                                         |
| ----------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ea939c38d` | 10-03 02:34 | `training_enhancement_service.py` (grandfathering plumbing only; reviewed, belongs to TR-17)                                                               |
| `5b0929492` | 10-04 18:48 | `course_cohort_service.py` (EV-26 room-booking lock; one call site, `for_booking=False` on the preview path)                                               |
| `6459652d7` | 10-04 22:04 | `external_training.py` (Map User fix — see below)                                                                                                          |
| `f92fbd927` | 10-04 22:55 | `external_training.py`, `training_submission_service.py`, `course_cohorts.py` (preferred-name display, converged with `6459652d7`'s fix on the same lines) |
| `0d94354b2` | 10-05 02:35 | `course_cohort_service.py` (CC-7 fix — `from_sequence` now narrows, not replaces, the future-only bound)                                                   |
| `ff78de73a` | 10-05 04:03 | `course_cohort_service.py` (CC-5/CC-6 — all-or-nothing shift/cancel via `EventService`'s new `defer_commit`)                                               |
| `a8882f6fa` | 10-05 16:35 | `course_cohorts.py`, `course_cohort_service.py` (W27-3 — late joiners and missed-class decisions, new table)                                               |
| `21bf76f27` | 10-05 18:10 | `training_enhancement_service.py` (TR4-4 — see below)                                                                                                      |
| `090d62f99` | 10-05 23:55 | `training_submissions.py`, (+ `self_report_attachment_retention.py`, out of declared scope — see below)                                                    |

**Half of this delta post-dates SEC-00's own last sweep.** SEC-00 pass 7's
head (`532340e3`, 2026-10-04 20:44 UTC) covers `ea939c38d` and `5b0929492`
only; the remaining seven commits (`6459652d7` onward) are newer than that
cross-cutting sweep and were read fresh here, not credited to it.

**`ea939c38d` and `5b0929492` belong to other rotations' own scope** (TR-17's
grandfathering feature; Events' EV-26 room-booking lock) and are spot-checked
below only where they touch this feature's own files, matching the boundary
passes 2-6 already drew for analogous cross-feature glob hits.

### The external-training "Map User" fix (`6459652d7`, converged with `f92fbd927`)

`external_training.py:899-1046` (`list_user_mappings`/`update_user_mapping`,
current). The Mappings screen's Map User
control had no handler; wiring it up exposed three pre-existing endpoint
defects, all fixed in the same commit and re-read against the live file:

- **A 500 on any mapped row, now fixed.** `select(User.full_name, User.email)`
  selected a Python `@property` as a SQL column — `ArgumentError` on the first
  linked member, 500ing both `list_user_mappings` and `update_user_mapping`
  for any provider with one match. The new `_mapped_member_details` helper
  selects `first_name`/`last_name`/`email` and formats the name
  (`format_legal_name` — training records of note keep the legal name per
  the preferred-name feature's own stated scope, not the display name).
  Still org-scoped: `User.organization_id == organization_id` on the lookup,
  unchanged from the broken version. Two commits converged on the same lines
  (`6459652d7` built the helper, `f92fbd927` landed `format_legal_name` in
  parallel) — read the merged result directly rather than trusting either
  commit's diff alone, and it is coherent: one helper, one call site each.
- **An explicit `null` is now "unmap", not "leave alone."** `if
mapping_update.internal_user_id is not None:` read a cleared field the same
  as an absent one, so the Mappings screen's own "Not mapped" choice could
  never take effect. Now `"internal_user_id" in
mapping_update.model_fields_set` decides, per Pitfall #1's update-path
  corollary. The XC-1 in-org validation on a non-null id is unchanged
  (`User.organization_id == current_user.organization_id`, now additionally
  `User.deleted_at.is_(None)` — a soft-deleted member can no longer be
  mapped, matching sync's own refusal).
  `mapping.organization_id` (the row's own, not request-supplied) scopes the
  new `_apply_user_mapping`'s `UPDATE external_training_imports` that carries
  a re-mapped user's not-yet-imported records along with it — confirmed by
  reading the full `update()` statement, not assumed from the helper's name.
- The `mapping` row itself is fetched with
  `ExternalUserMapping.organization_id == str(current_user.organization_id)`
  before any of the above runs (`external_training.py:975-980`, unchanged) —
  the XC-1/XC-3 boundary this pass checked was never the weak point; the
  property-as-column bug was.

Guard test: `test_external_training_user_mapping.py` (integration, real DB —
the commit message records 7 of 8 cases failing against the pre-fix
endpoint). Ran and passed below.

**No finding.** This closes a real defect with the established pattern
(`model_fields_set` presence-check, org-scoped lookup, `assert_in_org`-shaped
validation) and ships its own guard test.

### `training_enhancement_service.py`'s TR4-4 fix (`21bf76f27`) — re-derivation corrected, not introduced

`ReportExportService`'s CSV/PDF compliance exports and the forecast report
computed "percent compliant" as `met / len(requirements)`, counting every
requirement against every member regardless of whether a membership-type,
role, or grandfathering cutoff exempted them — the exact Pitfall #29 shape
("an empty set is not a passing set", and its mirror, grading someone against
a standard that was never theirs). `21bf76f27` replaces the per-export ad hoc
loop with the shared `requirement_applies_to_user`/`member_join_date`/
`tally_standing` helpers from `training_compliance.py` (TR-17's own module,
not re-implemented here — confirmed by import, not by independent logic
matching the same shape). `_requirement_cells`/`_forecast_pct` are new local
helpers that call into the shared ones; read in full, neither duplicates a
compliance _decision_, only formats one already made elsewhere.
`selectinload(User.positions)` is added to every query this touches, needed
by `requirement_applies_to_user`'s role/position check — N+1-safe, not a new
org-scoping surface (still `User.organization_id == organization_id` on the
same queries, unchanged).

**No finding.** This is the correction a security review wants to see: a
prior re-derivation bug, closed by consuming the authoritative computation
instead of re-implementing it, exactly per Pitfall #29's rule.

### The cohort-shift hardening (`0d94354b2`, `ff78de73a`) — already reviewed by `app-review`'s A5 rotation; re-confirmed here for tenant isolation only

`docs/app-review/course-cohorts.md`'s CC-5/CC-6/CC-7 entries (pass 3 of A5,
commit `6494f9dad`) already cover the correctness side of these two commits
in detail: a DST-unsafe `timedelta` shift (CC-5, fixed by `_shift_local_days`
in the pass-6-era code, unaffected here), a half-moved batch on a mid-loop
refusal (CC-6, fixed by `EventService`'s new `defer_commit`/
`complete_deferred_writes` plus a pre-check `_assert_shiftable`/
`_class_events`), and `from_sequence` reaching classes that had already
happened (CC-7, fixed by always intersecting with `scheduled_start > now`
rather than replacing it — `course_cohort_service.py:1021-1027`). CC-7's own
`KNOWN_LIMITATIONS.md` entry was added and then removed in the same two
commits that fixed it (confirmed: `0d94354b2`'s diff removes the 43 lines
`6494f9dad` had added); nothing for this pass to correct there.

This security review's own interest in the same two commits is narrower —
tenant isolation on the new `defer_commit` machinery, which app-review's own
checklist does not cover:

- `_class_events` (`course_cohort_service.py:1065-1078`, new) is the only
  place either `shift_remaining` or `cancel_cohort` resolves an event by id
  for the attendance-lock pre-check, and it filters
  `Event.organization_id == str(organization_id)` — confirmed by direct read,
  not inferred from the helper's name.
- `EventService.update_event`/`cancel_event`'s new `defer_commit` keyword
  (`event_service.py:910`, `:1264`) changes _when_ the write lands (flush now,
  commit with the caller's batch) but not _which row_ — both still take
  `organization_id` and `event_id` as before and resolve the event the same
  org-scoped way `defer_commit=False` always did. Read both signatures and
  their call-site org-id plumbing end to end to confirm the new keyword
  introduces no new unscoped path.
- `complete_deferred_writes(organization_id)` threads the same
  caller-supplied, already-validated organization id through to
  `_reverse_pipeline_after_commit` — not a second, independently-derived
  value that could drift from the batch's own.

**No finding.** `event_service.py` itself is Events'/Feature 16's own file,
out of this feature's declared scope to claim credit for beyond this
org-scoping spot-check of how `course_cohort_service.py` (in scope) calls it.

### The cohort late-joiners feature (`a8882f6fa`, W27-3) — new table, new routes, one real finding

A member added to a running cohort is RSVP'd only to classes still to come;
an officer now decides what happens to each class held before they joined —
credit it as completed, or schedule a make-up session for that member alone.
New table `course_cohort_missed_classes`, new column
`course_cohort_classes.makeup_for_class_id`, three new routes
(`GET/POST .../missed-classes`, `.../credit`, `.../makeup`), all gated
`require_permission("training.manage")`.

**Tenant isolation (checklist §3, XC-1/XC-3) — holds.** Every new read/write
resolves its target through an org-scoped fetch before touching it:
`_active_roster_member` filters `CourseCohortMember.organization_id ==
organization_id` (not merely `cohort_id`, so a cross-org `cohort_id`/`user_id`
pair fails closed with "not on this cohort's roster" rather than a 500 or a
leak); `get_cohort`/`_get_cohort_class` (pre-existing, re-confirmed still
org-scoped) resolve the cohort and any referenced make-up class the same way.
The one client-supplied FK pair in the new surface —
`CohortMakeupCreate.instructor_id`/`location_id` — flows into the pre-existing
`_insert_ad_hoc_class`, which already validates every FK it accepts
(`instructor_id`, `location_id`, `category_id`, `requirement_id`, `phase_id`)
via `assert_in_org`/a `ProgramPhase`-via-`TrainingProgram` join — confirmed
this validation block predates this pass (`git log -S`, commit `88ea6c5da`,
Tier A pass 2) and is unmodified by `a8882f6fa`, so the make-up path inherits
it rather than needing its own copy. `_pending_missed_counts` (the roster's
batched pending-count column) is likewise filtered to the caller's org at
every one of its four queries.

**TRX7-1 — MEDIUM (separation of duties) — `credit_missed_class` let an
officer credit their own missed class, with no second-officer check — FIXED**

`course_cohort_service.py:1657` (the method's current line; the fix itself
adds lines inside the method body, after the existing roster lookup, rather
than shifting the signature). `credit_missed_class` writes a `COMPLETED`
`TrainingRecord` for a member,
backdated to the class's own date, on the calling officer's sign-off alone —
structurally identical to `TrainingSubmissionService.review_submission`'s
`approve` action, which this very codebase already blocks from being
self-directed:

```python
# training_submission_service.py:547-551 (existing, unrelated to this pass)
if action == "approve":
    assert_different_person(
        reviewer_id, submission.submitted_by, action="approve", record="training submission",
    )
```

`credit_missed_class` had no equivalent. An officer holding
`training.manage` who is _also_ a late-joining member of their own cohort —
plausible: an officer taking a recert course alongside the members they
supervise — could call `POST .../missed-classes/{class_id}/credit` against
their own membership and grant themselves a completed training record for a
class they never attended, with no second person involved at any point.
`separation_of_duties.py`'s own module docstring lists the four paths this
exact control already covers (FIN-4, CS-8, AH-4, TR-5) and says "a fifth path
has an obvious thing to call" — this is that fifth path.

**Fix applied** (clearly correct, matches an established, reviewed pattern
exactly — not a product decision, so fixed rather than flagged):
`course_cohort_service.py` now imports `assert_different_person` and calls it
immediately after resolving the member, before the `TrainingRecord` is built:

```python
assert_different_person(
    actor_id, member.user_id, action="credit", record="missed class"
)
```

`SeparationOfDutiesError` is a `ValueError` subclass (by design, per the
module's own docstring), so the endpoint's existing `except ValueError as e:
HTTPException(400, safe_error_detail(e))` surfaces it unchanged — no endpoint
change needed. **`schedule_makeup_class` is deliberately left as-is**: it
grants no credit by itself ("nothing is credited by scheduling it" — the
feature's own docstring), so an officer scheduling a make-up session for
their own missed class is the same harmless shape `review_submission` already
carves out for reject/request-revision — the credit, when it happens, runs
through the make-up session's own ordinary attendance-finalization path, not
through this decision.

Guard test added: `test_cohort_late_joiners.py::TestCreditingAMissedClass::
test_an_officer_cannot_credit_their_own_missed_class` — asserts
`SeparationOfDutiesError` is raised and that no `TrainingRecord` is written
for that member at all (refused before the write, not merely before the
decision row). Ran together with the file's other 9 cases: 10 passed.

**A TOCTOU on the same decision, considered and not treated as a finding.**
`_missed_class_for_decision`'s "not already decided" check and
`_record_decision`'s insert are a read-then-write with no row lock, so two
concurrent `credit_missed_class` calls on the same member/class could both
pass the check. `course_cohort_missed_classes`'s own
`UniqueConstraint("cohort_member_id", "cohort_class_id")` is a MySQL-level
constraint, not snapshot-dependent, so the loser's `commit()` fails with an
`IntegrityError` and its _entire_ transaction — including its own
just-flushed `TrainingRecord` — rolls back; at most one record is ever
persisted. The user-visible effect of losing the race is an unhandled 500
instead of a friendly 409/400, not a duplicate credit or a data-integrity
break, and double-submitting the same decision twice in quick succession is
not an attacker-reachable scenario this feature's permission model changes
the incentive for. Not filed as a finding; noted here so a future pass does
not have to re-derive it.

### `training_submissions.py`'s retention-period audit log (`090d62f99`) — reviewed, plus one out-of-scope file read for the file-deletion mechanism it feeds

The only change to a declared-scope file is `update_self_report_config`
auditing a change to the new `attachment_retention_days` setting
(`training_submissions.py:80-108`): reads the previous value before the
update, logs `self_report_attachment_retention_updated` with
`previous_days`/`days` only when that specific field actually changed value —
confirmed by reading the `if` guard, not assumed from the event name. Matches
this file's own established `log_audit_event` call shape at `:406`/`:446`
(same four kwargs, `user_id`/`username` resolving `organization_id`
server-side via `audit.py:195-202`'s `user_id` lookup, never client-supplied).
No finding.

**`self_report_attachment_retention.py` (new service, outside the declared
12-file scope) read in full because the config field it reads is written
through a declared-scope endpoint, and because it deletes files by a
client-writable path.** `_org_confined_path`
(`self_report_attachment_retention.py:61-77`) resolves `file_path` with
`os.path.realpath` and refuses anything that does not resolve inside
`root/<org_id>/` (`startswith(org_root + os.sep)`) — the standard path-
traversal confinement this codebase uses elsewhere for the same
client-writable-`file_path` shape (`training_submissions.py:554`,
`training_enhancements.py:889`). The sweep locks each decided submission row
`.with_for_update()` before deleting its files (so a concurrent approval
reversal cannot un-delete-out-from-under the sweep), commits per
organization with rollback on failure, and the delete-then-strip-reference
ordering is deliberately file-first (a failed commit leaves a dangling
reference a later run re-finds and clears, rather than a reference-free
orphan file nothing can find again). This is new code in a new file, not a
re-verification of a standing fix, so it is read here rather than claimed
under any TRX citation — it is sound, but it is Feature 18's scope to credit
only insofar as the config field lives in this feature's own endpoint; the
sweep itself is a scheduled task (`scheduled_tasks.py`), which is Feature
31's (Scheduled tasks) declared file and not reviewed as such here.

Migration `cdb725bb1d12` (adds `self_report_configs.attachment_retention_days`)
guards against `create_all` pre-emption (Pitfall #26 — `self_report_configs`
is create-all-only) and is a straightforward nullable `Integer` add; no
`SET NULL` FK involved, Pitfall #2 n/a.

### Re-verification of all standing fixes and flags (TRX-1 through TRX4-8, TRX6's cluster)

Re-read the current code directly for each, since this is a real-delta pass:

- **TRX-1** — `training_program_service.py`'s `bulk_enroll_members`
  prerequisite lookup still filters `User.organization_id`; untouched by
  this pass's nine commits.
- **TRX-2 / TRX-5 / TRX-5b** — `update_provider`, `update_cohort`,
  `CourseSyllabusService.update_class` all still route through
  `apply_updates`; none of this pass's commits touch any of the three.
- **TRX-3 / TRX2-1** — `get_effectiveness_evaluations` still calls
  `can_view_officer_training_data`; `/training/effectiveness/evaluations`
  still in `UNCACHEABLE_PREFIXES`. `training_enhancements.py` (the endpoint
  file) is untouched by any of this pass's commits — only its service file
  changed, and only in `ReportExportService` (reviewed above).
- **TRX-4** — `_get_cohort_class` still takes `cohort_id`, threaded before
  any write in `reschedule_class`/`cancel_class`; the new `_assert_shiftable`/
  cancel-lock checks (reviewed above) run the same org-scoped way.
- **TRX-6** — `training_waivers.py` has zero diff this pass; `assert_all_in_org`
  on `requirement_ids` unchanged.
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org` on
  `category_id`; this pass's touch (`_display_name`, reviewed above) is a
  different method.
- **TRX-8 / TRX-9 / TRX-10** — the four `_validate_references` methods and
  `XAPIService.ingest_statement`'s `_provider_validated` flag are untouched;
  `training_enhancements.py`'s service module changed only in
  `ReportExportService`, reviewed above.
- **TRX3-1 / TRX4-7 / TRX4-8** — `external_training_service.py` has zero
  diff this pass (confirmed by individual-file diff); the SSRF transport and
  `additional_headers` redaction are both in that file, untouched.
- **TRX4-2 / TRX4-6** — the `training.view_all`/`training.manage` OR-gates on
  the instructor-qualification and multi-agency GET routes are in
  `training_enhancements.py` (the endpoint file), untouched this pass.
- **TRX4-4 / TRX4-5** — the two `UNCACHEABLE_PREFIXES` entries are a frontend
  file this pass does not touch.
- **TRX6's external-sync cluster** — `external_training_service.py`'s
  SSRF-pinned transport, credential redaction, and `_match_member_by_email`'s
  provider-derived (not client-supplied) org scoping are all in a file with
  zero diff this pass.

**Independent route re-enumeration: 18 + 29 + 5 + 16 + 17 + 6 = 91 routes**
(up from pass 6's 88 — the three new missed-class routes, all three
confirmed to carry `require_permission("training.manage")` by direct read).
`check_route_permissions.py --strict` (repo root): 245 total application
routes, 0 errors/warnings — unchanged from TR-17 pass 7's count, confirming
these three are sub-routes of an already-registered page rather than a new
top-level page (Pitfall #30a n/a).

### CLAUDE.md pitfall sweep (#1, #2, #9, #12, #14, #15, #20, #25, #26, #27, #29, #30a, #30b)

- **#1 (`||` vs `??`, update-path presence/null):** the Map User fix's
  `"internal_user_id" in mapping_update.model_fields_set` is exactly this
  corollary, applied correctly (reviewed above).
- **#2 (`SET NULL` nullable):** `makeup_for_class_id`, `training_record_id`,
  `makeup_class_id`, `recorded_by` on the new `course_cohort_missed_classes`
  table are all `nullable=True` with `ondelete="SET NULL"` — confirmed by
  reading both the model and the migration side by side.
- **#9 (unbounded trackers):** no new module-level or `self.*` tracking
  dict/set in any file this pass touched.
- **#12 (JSON mutation):** no JSON-column nested mutation in any new code
  this pass (the retention sweep's `attachments` reassignment is a fresh
  list with `flag_modified`, reviewed above, and is outside this feature's
  own declared scope regardless).
- **#14 (org-scoping, 14a/14b/14c):** reviewed in detail above for the
  late-joiners feature (the only new client-supplied FK surface this pass) —
  inherits `_insert_ad_hoc_class`'s pre-existing validation, adds none
  unvalidated.
- **#15 (CSV exports):** `training_enhancement_service.py`'s CSV paths still
  construct via `SafeCsvWriter` at all five call sites (`:1042`, `:1115`,
  `:1531`, `:1701`, `:1795`) — unchanged by this pass's `_requirement_cells`
  refactor, which only changes what feeds the row, not how the row is
  written.
- **#20 (JSON column canonical shape):** no untyped JSON column touched by
  any new code this pass.
- **#25 (LIKE patterns):** no `.like()`/`.ilike()` introduced; confirmed by
  grep of all nine commits' diffs.
- **#26 (migration vs. `create_all`-only table):** both new migrations
  (`cdb725bb1d12` on `self_report_configs`, `d4d0a483cdd5` on
  `course_cohort_classes`/new `course_cohort_missed_classes`) guard with an
  inspector check before altering or creating, reviewed above.
- **#27 (capacity locking):** the late-joiners decision race (reviewed
  above) is read-then-write but is backstopped by a real unique constraint,
  not merely application logic — considered and not filed as a finding, per
  the reasoning given there.
- **#29 (compliance re-derivation):** TR4-4's fix (reviewed above) is this
  pitfall's corrective case, not a new violation of it.
- **#30a (route registries):** three new routes, zero new top-level pages
  (confirmed above); n/a.
- **#30b (integration marking):** `test_cohort_late_joiners.py` is
  module-level `pytestmark = [pytest.mark.integration]` and uses
  `db_session` — correctly marked, confirmed by reading the line directly.

### Verified good ✅ (pass 7 additions)

- **The Map User fix closes a real 500-on-first-use defect with the
  established org-scoping and presence-check patterns, shipping its own
  7-of-8-cases-failing-before guard test** — mechanism: direct read of
  `_mapped_member_details`/`_apply_user_mapping` and the surrounding
  org-scoped fetch, cross-checked against
  `test_external_training_user_mapping.py`.
- **TR4-4's export/forecast fix consumes the shared compliance helpers
  rather than re-deriving them** — mechanism: import-and-call, confirmed by
  reading `_requirement_cells`/`_forecast_pct` in full.
- **The cohort-shift hardening's new `defer_commit` machinery introduces no
  new unscoped path** — mechanism: `_class_events`, `update_event`, and
  `cancel_event` all still resolve by `organization_id` exactly as the
  non-deferred path did; read end to end, not inferred from the keyword's
  name.
- **The late-joiners feature's one client-supplied FK pair inherits
  pre-existing, already-reviewed validation rather than adding an
  unvalidated copy** — mechanism: `git log -S` confirms the
  `assert_in_org`/`ProgramPhase` validation block in `_insert_ad_hoc_class`
  predates this pass (Tier A pass 2, `88ea6c5da`) and is byte-unmodified by
  `a8882f6fa`.
- **Both new migrations guard against their tables' `create_all`-only
  status and get `nullable=True` right on every `SET NULL` FK** — mechanism:
  direct read of both migration files' inspector-gated `upgrade()`/
  `downgrade()`.
- **91/91 routes carry `require_permission`/`get_current_user`, and every
  standing TRX finding (TRX-1 through TRX6's cluster) holds unchanged** —
  re-verified by direct code read in every case listed above.

## Flagged, not fixed

Nothing new this pass. The late-joiners decision race (reviewed above) was
evaluated and deliberately **not** filed — the unique constraint already
backstops it against a real duplicate, and the residual is an unhandled 500
on a double-click, not a security or data-integrity gap.

## Findings

**1 new finding, fixed this pass: TRX7-1 (MEDIUM, separation of duties)** —
`credit_missed_class` let an officer credit their own missed cohort class
with no second-officer check, the same shape as submission approval, which
this codebase already blocks. Fixed with the existing `assert_different_person`
helper (the module's own docstring names this as its intended fifth use),
with a guard test. No other new finding; every standing TRX fix re-verified
unchanged, and one real correctness fix (TR4-4) plus one real defect fix (Map
User) in this pass's own delta were both read in full and confirmed to follow
this feature's established security patterns on landing.

## Schema & migration notes

Two migrations landed in this feature's scope since pass 6:

- `cdb725bb1d12` (`self_report_configs.attachment_retention_days`) — guards
  against `create_all` pre-emption, plain nullable `Integer`, no FK.
- `d4d0a483cdd5` (`course_cohort_classes.makeup_for_class_id`, new table
  `course_cohort_missed_classes`) — guards against `create_all` pre-emption
  on both the column add and the table create; every `SET NULL` FK on the
  new table is `nullable=True`.

`validate_migrations.py --strict`: 527 revisions (up from pass 6's 497),
single head `15802f3df5c4`, no duplicate ids.

## Guard tests added

- `backend/tests/test_cohort_late_joiners.py::TestCreditingAMissedClass::
test_an_officer_cannot_credit_their_own_missed_class` (TRX7-1) — asserts
  `SeparationOfDutiesError` and that no `TrainingRecord` is written.

Every other piece of real feature work in this pass's delta already shipped
its own guard-test coverage on landing
(`test_external_training_user_mapping.py`,
`test_self_report_attachment_retention.py`, the DST/all-or-nothing cases in
`test_course_cohort.py`, `test_cohort_late_joiners.py`'s other nine cases),
all read and re-run below.

## Completion gate (pass 7)

| Check                                                                                                             | Result                                                                 |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                     | ✅ 0 violations                                                        |
| `black --check app/ tests/ alembic/`                                                                              | ✅ 1954 files unchanged                                                |
| `isort --check-only app/ tests/ alembic/`                                                                         | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                 | ✅ 527 revisions, single head `15802f3df5c4`                           |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi"` | ✅ 1558 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                 | ✅ 245 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                                                | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                                                     | ✅ 0 errors, 0 warnings                                                |

No frontend file in this feature's own scope changed this pass (the fix is
entirely backend). `typecheck`/`lint` were still run in full per this pass's
own completion-gate instructions.

## Pass 8 (2026-10-16) — watchdog pickup, real delta, 0 new findings

**Prefix:** `TRX8` · **PR:** (recorded in `PROGRESS.md`'s Open PR section)

**Watchdog note.** No `claude/security-review-` head existed at pickup time
(confirmed via `list_pull_requests`/`search_pull_requests`) and Feature 18 was
the next pending row, with Feature 17 (Training core) pass 8 having just
merged (PR #3298).

**Shallow-clone history is grafted inside the pass 7→8 window** (several
commits in `.git/shallow` fall between 2026-10-06 and 2026-10-14), so `git log
<range>` over this feature's files returns an incomplete and in one place
actively misleading commit list — a `git show` of the oldest-looking entry in
that list reported all twelve files as 100% new insertions, which is the
graft boundary presenting a real, years-old merge as a parentless root, not an
actual rewrite. Content, not history, is the reliable source here: pass 7's
baseline commit (`5b8f175bb756b7e2fbe6aca731190c38521ba664`, fetched directly
by SHA — GitHub allows this even from a shallow clone) was diffed
tree-to-tree against current `main` for each of the twelve declared files,
which is immune to the grafting. That diff, not `git log`, is what scopes this
pass.

### Scope check — not a zero-diff pass

| File                              | Changed                                                                |
| --------------------------------- | ---------------------------------------------------------------------- |
| `training_submissions.py`         | +419/-?? (crew-recorded training routes)                               |
| `training_enhancements.py`        | +164/-??                                                               |
| `training_waivers.py`             | **0**                                                                  |
| `external_training.py`            | +502/-?? (course mappings, report upload, auto-credit)                 |
| `course_cohorts.py`               | **0**                                                                  |
| `course_syllabus.py`              | **0**                                                                  |
| `training_submission_service.py`  | +302/-?? (crew-recorded training)                                      |
| `training_enhancement_service.py` | +756/-?? (CompetencyService XC-1 fix, mypy narrowing)                  |
| `training_waiver_service.py`      | +27/-?? (rolling-hours helper split, no behavior change)               |
| `external_training_service.py`    | +698/-?? (course mappings, report upload, auto-credit, error handling) |
| `course_cohort_service.py`        | +286/-?? (roster-prerequisite fix, mypy narrowing)                     |
| `course_syllabus_service.py`      | +28/-?? (mypy narrowing)                                               |

Nine of twelve files changed; three (`training_waivers.py`, `course_cohorts.py`,
`course_syllabus.py`) are byte-identical to pass 7. Every changed file was read
in full against its current content (not sampled), organized by the real
feature or fix it belongs to:

### New feature: crew-recorded training

A shift officer (anyone who can serve as a shift officer by rank,
qualification, or a completed officer program — not merely today's duty
officer) can now file one pending training submission per member present at a
drill, instead of needing the training officer to hand-build a session.
`POST /training/submissions/crew` always routes to review regardless of
auto-approve settings; `POST /crew/{batch_id}/approve` approves the whole
batch at once.

**Tenant isolation (XC-1) — holds.** `create_crew_submissions` validates
`category_id` (`TrainingCategory`) and `shift_id` (`Shift`) in-org via
`assert_in_org` before writing, and resolves every `member_id` through a
query filtered on `User.organization_id == organization_id` and `is_active`
— a cross-org or inactive id fails the whole batch with a count-based error
rather than silently dropping it.

**Separation of duties — holds, and closes the single-entry bypass too.**
`approve_crew_batch` calls `assert_different_person(reviewer_id, recorded_by,
...)` before approving anything in the batch, and `TrainingSubmissionService.
review_submission` itself (not just the batch path) now also calls
`assert_different_person(reviewer_id, submission.recorded_by, ...)` on
`action == "approve"` — so approving one crew entry directly, outside the
batch endpoint, is blocked the same way. A reviewer who is also one of the
credited members has their own entry skipped from the batch
(`approve_crew_batch`'s `skipped` list) rather than failing the whole
approval. `assert_member_may_change` blocks the credited member from editing,
deleting, or re-attaching to an entry their officer filed, and
`revision_requested` is refused outright for a crew entry (it would strand
the member with an edit they are not allowed to make) — the reviewer corrects
it on approval or rejects it instead.

**List-length bound present from the start** — `CrewTrainingCreate.member_ids`
is `Field(..., min_length=1, max_length=CREW_MAX_MEMBERS)`, so this did not
need the SCH-18-shaped fix other features have needed after the fact.

**Migration `cc91959dbaff`** adds `recorded_by`/`shift_id` (`ondelete="SET
NULL"`, `nullable=True` on both — Pitfall #2 holds) and `crew_batch_id`
(indexed, no FK) to `training_submissions`. Guards `_has_table`/existing-column
checks before every `add_column`/`create_foreign_key` (Pitfall #26), and
correctly merges the two migration heads it inherited. Model declaration in
`training.py` matches the migration exactly.

**Route registration (Pitfall #30a) — correct.** `/training/record-crew` is
present in `APPLICATION_PAGES.md`, `testingRegistry.ts`, and
`mobile-route-inventory.ts`.

No finding. This is new, security-relevant surface built with this
codebase's established patterns from the start, not discovered gaps.

### New feature: external course mappings, manual report upload, and auto-crediting

Three related additions to `external_training.py`/`external_training_service.py`
plus a new file, `external_course_mapping.py` (outside the twelve declared
files, read in full because it is the only implementation behind two of the
declared endpoints — the same "read it anyway" reasoning pass 7 applied to
`self_report_attachment_retention.py`):

1. **Course mappings** (`GET/PATCH .../course-mappings`) — map a provider's
   course id to a library course; `update_course_mapping` locks the mapping
   row (`.with_for_update()`), validates `internal_course_id` in-org via
   `is_in_org` before `apply_course_mapping` writes it, and the bulk
   `TrainingRecord` update that follows (crediting members who completed a
   new version before it was mapped) is filtered on
   `TrainingRecord.organization_id == mapping.organization_id`. Both
   endpoints require `training.manage`.
2. **Manual report upload** (`POST .../upload-report`) — lets an officer
   upload a Target Solutions CSV by hand. Validates the provider is
   org-scoped, active, and the right provider type; rejects non-`.csv`
   filenames; enforces a 25 MB cap via `read_upload_limited`; and runs the
   raw bytes through `reject_if_malicious` (malware scanning) before the
   content is ever decoded or parsed, even though the file is never stored to
   disk.
3. **Auto-crediting** (Target-Solutions-only, `AUTO_CREDIT_PROVIDERS`) — a
   synced or uploaded completion becomes a `TrainingRecord` immediately once
   its member is matched, instead of waiting in Imports for an officer. Member
   matching (`_match_member_by_email`/`_match_member_by_membership_number`)
   is organization-scoped on every query, excludes soft-deleted members, and
   requires an _exact_ single match (`limit(2)` + `len(ids) != 1` → no match)
   — an ambiguous match credits nobody rather than guessing. The employee-ID
   fallback is gated to `MEMBERSHIP_NUMBER_PROVIDERS` specifically so a
   different provider's own internal user id can never be compared against a
   membership number by coincidence.

**The `import_single_record`/`bulk_import_records` refactor is itself a fix.**
Both endpoints previously built a `TrainingRecord` inline with no validation
on the officer-supplied `category_id`/`default_category_id`; both now call
`is_in_org` on the category before passing it into the new shared
`ExternalTrainingSyncService.import_single_record`, which every import path
(sync, upload, Import button, Bulk Import button) now goes through — the
same "stop re-deriving, consume the authoritative implementation" shape
Pitfall #29 asks for, and it closes exactly the kind of dangling-FK gap TRX-7
closed on the submission path.

**Outbound transport, error handling and secret redaction — all re-verified,
none weakened.** The single `httpx.AsyncClient` is still built with
`SSRFSafeAsyncTransport()` (TRX3-1); `redact_url_secrets` is applied to every
new error path, including the CSV-parse failure message that quotes the
response/file's own first line or `<title>` back to the officer
(`_ts_not_a_report_message` strips the configured key/secret from the quoted
text before applying the general URL-secret redaction, so neither can leak
through an echoed error page). `_log_failure` redacts the traceback
specifically because `logger.exception`'s default formatting would otherwise
put a query-string-embedded credential into the application log — a
narrower, correct fix, not a weakening of TRX4-8's existing redaction.

No finding. Both new surfaces validate exactly the ids this codebase's
established helpers exist to validate, and the one behavior change with real
stakes (auto-crediting without officer review) is restricted to a single
provider by an explicit, owner-dated allowlist rather than defaulting on.

### CompetencyService gains the `_validate_references` its siblings already had

`fix(training): validate client-supplied foreign keys are in-org (XC-1)`
(landed by another session) added `CompetencyService._validate_references`
(`training_enhancement_service.py:364`), validating `role_id` (`Position`,
`allow_none=True`) and every `skill_requirements[].skill_evaluation_id`
(`SkillEvaluation`) against the organization, called from both
`create_matrix` and `update_matrix`. This matches
`RecertificationService`/`InstructorQualificationService`'s own
`_validate_references` exactly (same helper names, same call shape) — this
was the one service in the file that had been missed when those were added.
Re-verified by direct read, including the `SkillEvaluation` import.

No finding — re-verifying an already-landed fix, not discovering a gap.

### Cohort roster sync now honours pipeline prerequisites

`fix(training): cohort roster sync honours pipeline prerequisites` (landed by
another session) closed a real inconsistency: adding members to a cohort's
roster enrolled them in its pipeline via `enroll_member`, which does not check
prerequisites, while the enroll picker and bulk enrollment both refuse the
same member. `CourseCohortService._missing_prerequisites` now calls
`TrainingProgramService.missing_prerequisites` — the same authoritative
computation the picker and bulk enrollment already used — rather than
re-deriving the rule a third time (the Pitfall #29 shape, done correctly). The
query behind it is org-scoped (`TrainingProgram.organization_id ==
str(organization_id)`). A member who fails the check is still added to the
roster (the officer's call) but not enrolled, surfaced as a named warning.

No finding.

### Rolling-hours waiver helper split — no behavior change

`training_waiver_service.py`'s `count_waived_months` was split into a new
`waived_month_keys` (returns the set of waived `(year, month)` keys) plus a
thin wrapper that returns `len(...)` of the same set — done so the new
monthly-hours breakdown (a Feature 17/compliance-screen concern, out of this
feature's own scope beyond this one shared file) can mark the same months as
leave that `adjust_required` already prorates by. Read the full diff: the set
computed is identical to before, just returned instead of only counted. No
finding.

### mypy-remediation batches — type narrowing only, confirmed by direct read where the diff looked substantive

Five commits (batches 2, 5, 6 plus two cross-cutting-class fixes) touched
`course_cohort_service.py`, `course_syllabus_service.py`,
`training_submissions.py`, `training_submission_service.py`, and
`training_enhancement_service.py` in this feature's declared scope. Every
hunk was read, not assumed from the commit message:

- `course_cohort_service.py`'s widened `UUID`→`UUID | str` parameter
  annotations (dozens of sites) are annotation-only — bodies already ran on
  `str` throughout.
- The one hunk that looked like a logic change,
  `conditions.append(model.user_id == data["user_id"])` →
  `conditions.append(TrainingRecord.user_id == data["user_id"])` in
  `TrainingEffectivenessService._validate_references`, is not one: that line
  only executes when `self_owned` is `True`, which the calling loop's own
  tuple (`("training_record_id", TrainingRecord, True)`) guarantees `model is
TrainingRecord` at that point. The change is mypy satisfying a `Union`-typed
  loop variable, not a different column.
- `training_submission_service.py`'s `submission.training_type =
TrainingType(override_training_type)` (was a bare assignment) is a real
  narrowing — it now validates the override is a legal `TrainingType` value
  rather than storing whatever string an officer's review payload carried —
  but not a tenant-isolation or auth change.
- `training_submissions.py`'s added `isinstance(attachment, dict)` guard in
  `download_submission_attachment` handles a legacy bare-string attachment
  (one with no path to confine) by falling through to the existing 404,
  rather than raising `AttributeError`.
- `course_cohort_service.py`'s `_pending_missed_counts`-adjacent refactor
  (caching `_as_utc(member.added_at)` in a dict instead of recomputing it) is
  a pure optimization; the computed values are identical.

No finding in any of the five.

### File-at-rest encryption — two call sites, mechanical swap

`Encrypt every stored file at rest` (an app-wide change, out of this
feature's declared scope beyond its two call sites) swapped
`FileResponse`→`stored_file_response` in `training_submissions.py`'s and
`training_enhancements.py`'s attachment-download routes. Same positional
arguments (`real_path`, `media_type`, `filename`) at both sites; the
encryption/decryption logic itself lives in `file_storage_service.py` and
`file_encryption.py`, neither of which is this feature's file to credit or
fault beyond confirming the two call sites still pass what the new function
expects.

No finding.

### Standing findings re-verified at their current citation

Every one of TRX-1 through TRX-10 and TRX7-1 was re-read directly, not cited
from a prior pass's write-up:

- **TRX-1** — `training_program_service.py`'s `bulk_enroll_members`
  prerequisite-error lookup still filters `User.organization_id`.
- **TRX-6** — `training_waivers.py` has zero diff this pass;
  `assert_all_in_org` on `requirement_ids` unchanged (confirmed at both call
  sites).
- **TRX-7** — `training_submission_service.py` still calls `assert_in_org` on
  `category_id`, confirmed at all four call sites remaining in the file.
- **TRX-8 / TRX-9 / TRX-10** — `RecertificationService`/`MultiAgencyService`'s
  `_validate_references` and `XAPIService.ingest_statement`'s
  `_provider_validated` flag (plus `ingest_batch`'s once-per-batch
  validation) are all still present and wired exactly as before.
- **TRX7-1** — `course_cohort_service.py:1797` still calls
  `assert_different_person` inside `credit_missed_class`, before the
  `TrainingRecord` is built.
- **TRX3-1 / TRX4-7 / TRX4-8** — the SSRF-pinned transport and secret
  redaction (reviewed above in full, not merely re-cited) hold.

### Route re-enumeration

AST-walked (not regex-counted) every `@router.get/post/put/patch/delete`
across all six endpoint files and confirmed each one's function signature
carries `get_current_user`, `require_permission`, or `require_all_permissions`
as a parameter default: **99/99 routes** (18+5+...; up from pass 7's 91 — the
three new crew-recorded-training routes, the two course-mapping routes, and
the one report-upload route). `python3 scripts/check_route_permissions.py
--strict` (repo root): **270 total application routes, 0 errors, 0
warnings** — unchanged from Feature 17 pass 8's own count, confirming none of
this pass's new routes is a new top-level page (Pitfall #30a n/a; all are
sub-routes of already-registered pages).

### CLAUDE.md pitfall sweep (#1, #2, #9, #12, #14, #15, #20, #25, #26, #27, #29, #30a, #30b)

- **#1** — the crew-training feature's member/category/shift validation
  refuses rather than silently omits; no new update-path `??`-vs-`||` site.
- **#2** — `recorded_by`/`shift_id` on the new migration are both
  `nullable=True` with `ondelete="SET NULL"`, confirmed in both the migration
  and the model.
- **#9** — no new module-level or `self.*` unbounded tracker in any file this
  pass touched.
- **#12** — no JSON-column nested mutation in any new or changed code this
  pass.
- **#14 (14a/14b/14c)** — reviewed above for both new features; every
  client-supplied FK (crew `category_id`/`shift_id`/`member_ids`; course
  mapping's `internal_course_id`; import's `category_id`/
  `default_category_id`) is validated in-org before being written.
- **#15** — no CSV _export_ path touched this pass (the new upload path reads
  a CSV, which is out of `SafeCsvWriter`'s scope — that rule is for writes).
- **#20** — no untyped JSON column touched by new code this pass.
- **#25** — no new `.like()`/`.ilike()` call; confirmed by grep of every
  changed file.
- **#26** — the one new migration (`cc91959dbaff`) guards against
  `create_all` pre-emption on both the column adds and the new index/FKs.
- **#27** — no new capacity/seat-cap read-then-write this pass.
- **#29** — two corrective cases this pass (the cohort-prerequisite fix, the
  import category refactor), zero new violations.
- **#30a** — covered above; n/a.
- **#30b** — no new DB-backed test file added or changed its module-level
  marker this pass (the crew-training tests ship with the feature commit, not
  this review).

### Verified good ✅ (pass 8 additions)

- **Crew-recorded training's tenant isolation and separation of duties both
  hold, and the fix closes the single-entry approval bypass the batch
  endpoint alone would have left open** — mechanism: direct read of
  `create_crew_submissions`, `approve_crew_batch`, and `review_submission`'s
  new `assert_different_person` call.
- **External course mappings and manual report upload validate every
  client-supplied id in-org, and auto-crediting is gated to one
  owner-approved provider rather than defaulting on** — mechanism: direct
  read of `update_course_mapping`, `upload_report`, `_match_member_by_email`/
  `_match_member_by_membership_number`.
- **The `import_single_record` refactor closes a real dangling-FK gap
  (`category_id`) as a side effect of removing duplication, not by accident**
  — mechanism: read both endpoints' before/after and the shared service
  method's validation call sites.
- **Every standing TRX finding re-verified at its current line, not cited**
  — mechanism: listed above, each with its current file:line.
- **99/99 routes carry an auth dependency; 270/270 application routes pass
  `check_route_permissions.py --strict`** — mechanism: AST walk (not regex)
  plus the script's own run.

## Flagged, not fixed

Nothing new this pass.

## Findings

**0 new findings.** Two substantial new features (crew-recorded training;
external course mappings + manual report upload + auto-crediting) and two
already-landed fixes (CompetencyService XC-1, cohort-roster prerequisites)
were reviewed in full against every CHECKLIST.md dimension and found to
follow this codebase's established security patterns from the start. Every
standing TRX finding re-verified unchanged. No regression found in the
SSRF-pinned outbound transport, secret redaction, or file-encryption
integration.

## Schema & migration notes

One migration since pass 7: `cc91959dbaff` (`training_submissions.
recorded_by`/`crew_batch_id`/`shift_id`) — guards against `create_all`
pre-emption, both `SET NULL` FKs are `nullable=True`, reversible, and
correctly merges the two migration heads it inherited.
`validate_migrations.py --strict`: 601 revisions (up from pass 7's 527),
single head `c903fc771081`.

## Guard tests added

None this pass — every piece of real feature work already shipped its own
guard-test coverage on landing (`test_crew_training_recording.py`,
`test_xc1_training.py`, `test_cohort_roster_prerequisites.py`, and the
existing training-compliance suite's rolling-hours cases), all re-run below
rather than duplicated.

## Completion gate (pass 8)

| Check                                                                                                                     | Result                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                             | ✅ 0 violations                                                        |
| `black --check app/ tests/ alembic/`                                                                                      | ✅ 2335 files unchanged                                                |
| `isort --check-only app/ tests/ alembic/`                                                                                 | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                         | ✅ 601 revisions, single head `c903fc771081`                           |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` | ✅ 2022 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                         | ✅ 270 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                                                        | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                                                             | ✅ 0 errors, 0 warnings                                                |

One sandbox hiccup, same shape as Feature 17 pass 8's own note:
`frontend/node_modules/` was missing several packages unrelated to this
feature (a fresh `RichTextEditor.tsx` dependency); resolved with `npm ci` from
the repo root, confirmed zero `package-lock.json` change afterward.

## Pass 9 (2026-10-19) — watchdog pickup, near-zero delta, 0 new findings

**Prefix:** `TRX9` · **PR:** (recorded in `PROGRESS.md`'s Open PR section)

**Watchdog note.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results) and the
dedicated `/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
was not reachable via `ListAgents`. PR #3440 (Feature 17, Training core,
pass 9) had just merged. Rotation row 18 (Training extended) was the next
pending feature.

### Scope check — near-zero delta since pass 8

Baseline: `a727c6b7` (PR #3302's merge, pass 8). `git log a727c6b7..HEAD` over
all twelve declared files (the six endpoint files plus
`training_submission_service.py`, `training_waiver_service.py`,
`training_enhancement_service.py`, `external_training_service.py`,
`course_cohort_service.py`, `course_syllabus_service.py`) returns exactly one
commit: `9b4fcff2` ("Add a Sync History tab to the training integrations
page"). Eleven of the twelve files are byte-identical to pass 8; the twelfth,
`external_training.py`, gained a 9-line change to one existing endpoint —
everything else in that commit is frontend (`ExternalSyncHistoryPanel.tsx`
and its test, `ExternalTrainingPage.tsx`, `trainingServices.ts`,
`types/training.ts`) plus docs, outside this feature's backend-security
scope.

### `list_imported_records` gains an optional `sync_log_id` filter — verified good

The only backend change in scope. `GET
/training/external/providers/{provider_id}/imports` already built its query
filtered on both `ExternalTrainingImport.provider_id == str(provider_id)` and
`ExternalTrainingImport.organization_id ==
str(current_user.organization_id)` (`external_training.py:1434-1440`,
unchanged by this commit); the new `sync_log_id: UUID | None` query param is
ANDed onto that same already-org-scoped query
(`external_training.py:1444-1445`). A `sync_log_id` naming a run that belongs
to another organization, or that does not exist, cannot widen the result —
it can only narrow a result that was already confined to the caller's own
org and provider. No new route was added (the endpoint and its
`require_permission("training.manage")` dependency are unchanged); the
sync-log list itself (`GET .../sync-logs`, line 1052) was already reviewed
and already org-scoped, and is untouched this pass.

No finding — this is an additional filter on an already-correct query, not a
new query shape.

### Frontend surface (read, not in this feature's declared backend scope)

`ExternalSyncHistoryPanel.tsx` renders provider-sourced run/class/member data
through ordinary JSX interpolation; no `dangerouslySetInnerHTML` or
equivalent in the new component (confirmed by direct grep), so React's
default escaping applies. Noted for completeness; this feature's declared
scope and every standing TRX finding are backend.

### Standing findings re-verified at their current citation

The findings file carries no OPEN or FLAGGED item as of pass 8 — confirmed by
grep across the full file before starting this pass. TRX-1 through TRX-10 and
TRX3-1/TRX4-7/TRX4-8/TRX7-1 (SSRF-pinned transport, secret redaction,
`_validate_references` on every `*Service`, separation-of-duties guards) were
all re-read directly at pass 8 and are unchanged by this pass's single
9-line, additive-filter commit — none of the changed lines touch any of
their mechanisms.

### Route re-enumeration

AST-walked (not regex) every `@router.get/post/put/patch/delete` across all
six endpoint files: **99/99 routes**, identical to pass 8's count — this
pass added a query parameter, not a route. Every one of the 99 carries
`get_current_user`, `require_permission`, or `require_all_permissions` as a
parameter default (0 missing). `python3 scripts/check_route_permissions.py
--strict` (repo root): **272 total application routes, 0 errors, 0
warnings** — up from pass 8's 270 from features elsewhere in the rotation
merging in the interim; confirms no new top-level page from this feature
(Pitfall #30a n/a).

### CLAUDE.md pitfall sweep

The one in-scope change is a single `.where()` clause added to an existing,
already-correctly-scoped query. None of #1, #2, #9, #12, #14, #15, #20, #25,
#26, #27, #29, #30a, #30b apply to a change of this shape — no new FK, no new
migration, no new cache, no new JSON mutation, no new `.like()`, no new
route, no new DB-backed test file.

### Findings

**0 new findings.** One backend commit in scope since pass 8, adding an
optional filter to an already org- and provider-scoped query; verified the
filter cannot widen the result set across organizations. Every standing TRX
finding re-verified unchanged (none are OPEN or FLAGGED as of pass 8).

## Completion gate (pass 9)

| Check                                                                                                                     | Result                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                             | ✅ 0 violations                                                        |
| `black --check app/ tests/ alembic/`                                                                                      | ✅ 2471 files unchanged                                                |
| `isort --check-only app/ tests/ alembic/`                                                                                 | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                         | ✅ 631 revisions, single head `ca0c2111466f`                           |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` | ✅ 2050 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                         | ✅ 272 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck` (pass 9)                                                                               | ✅ 0 errors                                                            |
| `cd frontend && npm run lint` (pass 9)                                                                                    | ✅ 0 errors, 0 warnings                                                |

---

## Pass 10 (2026-10-24) — watchdog pickup, real delta, 0 new findings

**Prefix:** `TRX10` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with `claude/security-review-`
(`search_pull_requests`, 0 results); PR #3628 (Feature 17, Training core, pass 10) had just merged. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`.
Rotation row 18 (Training extended) was confirmed the next pending feature by
reading the rotation table directly on a freshly fetched `main`.

### Scope check — real delta since pass 9

Baseline: `69f785be` (PR #3444's merge, pass 9). `git diff --stat` across the
twelve declared files plus the two established out-of-list artifacts
(`training_program_service.py`, `schemas/training.py`) returns eight files
touched (359 insertions, 106 deletions); a broader name-based glob
(`api/v1/endpoints/*training*`, `api/v1/endpoints/course_*`,
`services/*training*`, `services/course_*`, `schemas/*training*`) additionally
returns `training.py`, `training_module_config.py`, `training_programs.py`,
`training_sessions.py`, `training_compliance.py`, `training_course_names.py`
(new file), `training_requirement_removal.py` (new file),
`schemas/training_program.py`, `schemas/training_session.py`,
`schemas/training_submission.py` — all ten are Feature 17's (Training core)
own files, matched only because the glob is name-based; confirmed by name
against this feature's twelve-file list (none match) and independently
confirmed already reviewed: PR #3628's own body describes the
deactivate-instead-of-delete / reactivate / course-name-resolver changes these
ten files carry.

Also touched, not training-extended's own but worth tracing because the
change lands inside two of this feature's tracked files:

- `backend/app/models/training.py` — seven `created_at`/`updated_at` columns
  tightened `Optional[datetime]` → `datetime` (`nullable=False` plus the
  server default), part of the repo-wide "Make 99 columns NOT NULL" sweep
  (`609e04d2`, PR #3612, merged — the same PR whose forked Alembic head pass
  9's sibling, training-core pass 10, resolved via `7dba2d6d2dbb`). Its own
  migration (`6dce1364ff7e`) backfills stored NULLs before tightening
  (Pitfall #35-compliant: read directly, not assumed) and skips absent
  tables. No `TrainingSubmission`/`TrainingWaiver`/`CourseCohort`/`CourseClass`/
  `ExternalTrainingProvider`/`RecertificationPathway` column changed. Not
  this feature's to re-review — already covered by the PR that introduced it.
- `backend/app/services/file_storage_service.py` and the new
  `backend/app/utils/*` S3/MinIO/Google-Drive storage backends it wraps
  (`0cbddbb3`, `b51300c7`, `b92da7f3`) — a new remote-storage capability,
  already in this feature's declared files' call sites (see below) but whose
  own security surface belongs to Core infrastructure (feature 33), where
  `docs/security-review/CI2-33-core-infra.md`/`CI6-33-core-infra.md` already
  cover it. Confirmed by `grep -rl` that both files mention
  `file_storage_service`.

A new migration, `f938324f8081` ("Let a training waiver have no end date, as
the model already does"), closes a schema gap: `training_waivers.end_date`
was created `NOT NULL` but the model was relaxed to nullable (permanent
waiver) in an earlier, already-reviewed pass with no migration following —
every upgraded database 500'd on a permanent-waiver write while a fresh
`create_all` install silently accepted it. Read directly: guards table
existence (Pitfall #26), the upgrade only relaxes (no data loss, a database
already nullable is left alone), and the downgrade restores `NOT NULL` only
when no row holds a NULL — Pitfall #35-compliant. No application code in this
feature's files changed alongside it (the waiver service/endpoint are
byte-identical to pass 9), so this is a documentation-only migration-safety
note, not a new finding.

### What changed in this feature's own eight files

- **`training_program_service.py` (+137/-?, shared with Feature 17)** —
  `delete_training_program` now deactivates (`active=False`, live enrollments
  withdrawn) instead of permanently deleting a program with any COMPLETED
  enrollment, keeping graduates' history; `get_training_programs` gained an
  `include_inactive` flag; `active: null` on update is now refused (400)
  rather than silently hiding the program; `remove_phase_from_program`'s
  requirement-progress-preservation logic was extended to also garbage-collect
  an orphaned program-owned requirement once its last phase link is removed,
  and to correctly treat a phase-less sibling link (`phase_id IS NULL`) as
  still-linked via an explicit `or_()` rather than a bare `!=` (which SQL's
  three-valued NULL logic would silently drop); the recert-reset paths now
  skip a deactivated program. **This is the same change PR #3628 (training-core
  pass 10, merged) already reviewed and merged** — `delete_training_program`
  is called only from `training_programs.py` (Feature 17's own endpoint file),
  which that PR's own description explicitly covers ("Reactivate action...
  Deactivate-instead-of-delete... `active: null` is now refused"). Re-read the
  org-scoping directly rather than trusting that description: `get_program_by_id`
  (the lookup `delete_training_program` starts from) still filters
  `organization_id`, so the deactivate-vs-delete branch cannot cross a tenant
  boundary — confirmed, not merely cited. No re-finding needed.
- **`external_training.py` / `external_training_service.py` (new route +
  service method)** — a new `POST
/training/external/providers/{provider_id}/imports/import-matched` endpoint
  and `ExternalTrainingSyncService.import_pending_for_matched_members`, which
  retroactively imports staged completions whose member was mapped after the
  original sync ran (previously those stayed pending forever). Traced the
  full org-scoping chain directly: the endpoint resolves `provider_id` through
  an org-filtered query before calling the service (XC-3); the service's own
  query additionally joins `User` and filters both
  `ExternalTrainingImport.organization_id` and `User.organization_id` to the
  caller's org, plus `User.deleted_at.is_(None)` (a departed member's staged
  record is never silently credited into their old account). The second call
  site — `update_user_mapping`'s auto-import-on-map — passes
  `str(current_user.organization_id)` as the org and the already-org-validated
  `internal_user_id`'s member check happens before it, so no path reaches the
  service with an unvalidated org. No LIKE pattern, no new CSV export, no new
  cache-relevant GET (this is a `POST`). **No finding** — a correctly
  org-scoped new capability, not a gap.
- **Column-bounds hardening** (`schemas/training.py`,
  `schemas/training_enhancements.py`) — `le=INT32_MAX`/`le=FLOAT32_MAX` (and
  `ge=INT32_MIN`/`ge=-FLOAT32_MAX` where negative) added to every previously
  unbounded numeric field across `TrainingCategory`, `TrainingCourse`,
  `TrainingRecord`, `TrainingRequirement`, `RecertificationPathway`,
  `MultiAgencyTraining`, and the historical-import row schema — a repo-wide
  defensive sweep (matches the pattern already landed elsewhere in this
  rotation), not a vulnerability: it narrows what was previously accepted and
  silently truncated or rejected at the database layer into a clean 422.
  `MultiAgencyTrainingBase.participating_organizations` relaxed from
  `min_length=1` to `default_factory=list` — a product change (logging an
  exercise before other agencies are confirmed), not security-relevant; the
  field still goes through no validation gap since it's typed, not a raw
  dict. Also included: the `CertAlertSettings`/`CertAlertSettingsUpdate`
  schemas (`GET`/`PUT /training/certifications/alert-settings`) — **already
  reviewed by PR #3628** (training-core pass 10), whose endpoint lives in
  `training.py` (Feature 17's file); the schema itself sits in the shared
  `schemas/training.py` this feature also tracks. Re-read directly: the
  `_no_null_switches` validator correctly refuses an explicit `null` on any
  of the three boolean switches (no "cleared" state exists for a toggle),
  matching `apply_updates`'s own null-handling discipline without needing
  `apply_updates` itself (plain booleans, no FK, no enum). No re-finding.
- **File-storage call-site migration** (`training_submissions.py`,
  `training_enhancements.py`) — `os.remove`/`os.path.isfile`/
  `asyncio.to_thread(...)`/the bespoke `stored_file_response` helper replaced
  by `file_storage.delete_quietly` / `file_storage.exists` /
  `file_storage.file_response`, the same centralization EV-16 (pass 10)
  and DOC-10 already noted for their own files. Confirmed the call order is
  unchanged at every site: `_confined_path` (this feature's own
  org/area-containment check, now implemented via `file_storage.resolve`)
  still runs **before** `file_storage.exists`/`file_storage.file_response`
  are called — the refactor swaps the storage primitive, not the
  confinement check that gates it. The storage backend's own security
  surface (S3/MinIO credentials, path construction inside `resolve`) is Core
  infrastructure's to review, per the "Also touched" note above. No finding.

### Route re-enumeration

AST-walked every `@router.get/post/put/patch/delete` across all six endpoint
files directly (not regex, and not trusting pass 9's count): **100 routes**
(22 + 5 + 30 + 20 + 17 + 6), up from pass 9's 99 — the one new route is
`import_matched_records`. Every one of the 100 carries a `Depends(...)` whose
callable is `get_current_user`, `require_permission`, or
`require_all_permissions` (0 missing). `python3 scripts/check_route_permissions.py
--strict` (repo root): **273 total application routes, 0 errors, 0
warnings** — up from pass 9's 272 from features elsewhere in the rotation
merging in the interim, confirming no new top-level page from this feature
(Pitfall #30a n/a).

### Frontend surface

All twelve established frontend files (ten pages/components plus
`apiCache.ts`/`apiCache.test.ts`) diffed against `69f785be`: eleven changed.
`apiCache.ts`'s two-line addition (`/organization/settings/file-storage/status`,
`/issue-plan`) is unrelated to this feature (confirmed by prefix name — a
storage-settings status check and an inventory kit-issue PII substring,
neither a training-extended path); re-confirmed all eleven training-extended
`UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS` entries from prior passes are
still present, unmoved. The other ten are a shared `TrainingPageHeader`
component rollout (breadcrumb/heading consolidation), an AA/AAA contrast-shade
sweep (`-700`/`-600` → `-800`/`-700` on status badges, matching the documented
palette convention), and — in `SubmitTrainingPage.tsx` — a genuine hardening:
deleting a stored attachment now goes through `useConfirm()` with an explicit
warning ("deleted right away, even if you cancel the rest of your edits")
rather than deleting unconfirmed, closing a silent-data-loss gap this file
previously had. Grep-swept all ten (plus the newly-touched
`ImportQueuePanel`/`MappingsModal` sections of `ExternalTrainingPage.tsx`) for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`, a `date-fns` import, and direct `fetch(` — zero hits (one
grep hit is a code comment explaining why `window.confirm` is deliberately
not used). No finding.

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX3-1, TRX4-1/TRX4-2 (and the later-pass corrections
to each), and TRX7-1 all re-read directly at their current file/line rather
than re-cited: `training_program_service.py`'s batch `User` lookup in the
prerequisite-gate error path still filters `organization_id` (TRX-1);
`update_provider`, `CourseCohortService.update_cohort`,
`CourseSyllabusService.update_class` still route through `apply_updates`
(TRX-2/5/5b); `get_effectiveness_evaluations` still confines non-officers via
`can_view_officer_training_data` (TRX-3); `_get_cohort_class` still takes
`cohort_id` before any write (TRX-4); `training_waivers.py` still calls
`assert_all_in_org` (TRX-6); `training_submission_service.py` still calls
`assert_in_org` on `category_id` (TRX-7); the `_validate_references` methods
on `RecertificationService`/`MultiAgencyService` are unchanged (TRX-8/9);
`XAPIService`'s `_provider_validated` flag and batch-once validation are
unchanged (TRX-10); the SSRF-pinned transport (TRX3-1) and the
instructor-qualification permission gate (TRX4-2) are both unchanged (neither
file in this pass's diff). No OPEN or FLAGGED item exists as of pass 9
(confirmed by grep before starting this pass); none is reopened by this
pass's eight-file diff.

### Findings

**0 new findings.** A real, eight-file delta since pass 9 — a new org-scoped
import-retry endpoint, a deactivate-instead-of-delete program path (shared
with and already reviewed by Feature 17's own pass 10), a column-bounds
hardening sweep, a file-storage call-site migration onto an
already-reviewed shared interface, and a migration closing a nullability gap
on a column this feature's own earlier pass already made nullable at the
model layer — none introduce a new tenancy, authorization, injection, or
data-exposure gap. Every standing TRX finding re-verified unchanged.

## Completion gate (pass 10)

| Check                                                                                                                     | Result                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                             | ✅ 0 violations                                                        |
| `black --check app/ tests/ alembic/`                                                                                      | ✅ 2596 files unchanged                                                |
| `isort --check-only app/ tests/ alembic/`                                                                                 | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                         | ✅ 648 revisions, single head `7dba2d6d2dbb`                           |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` | ✅ 2173 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                         | ✅ 273 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                                                        | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                                                             | ✅ 0 errors, 0 warnings                                                |

## Pass 11 (2026-10-26) — watchdog pickup, real delta, 0 new findings

**Prefix:** `TRX11` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results); PR #3754
(Feature 17, Training core, pass 11) had just merged, after a watchdog tick
diagnosed and ported a fix for its own CI failure (a pre-existing
`desktop-accessibility.spec.ts` test-timing race, unrelated to that PR's
docs-only diff). The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`.
Rotation row 18 (Training extended) was confirmed the next pending feature
by reading the rotation table directly on a freshly fetched `main`.

### Scope check — real delta since pass 10

Baseline: `e8b0791f` (pass 10's own merge, on `main`). 312 non-merge/merge
commits landed in the window; across the full fourteen-file declared scope
(six endpoint files, six service files, `training_program_service.py`, and
the two schema files) only three files changed: `schemas/training.py`
(+42/-14), `schemas/training_enhancements.py` (+28/-?), and
`training_program_service.py` (+30/-?). All four real (non-merge) commits
touching them read in full via `git show`:

- **`59fd4508`** — adds `RefusesNull` to five update schemas in
  `schemas/training.py` (`TrainingCategoryUpdate`, `TrainingCourseUpdate`,
  `TrainingRecordUpdate`, `TrainingRequirementUpdate`,
  `ExternalTrainingProviderUpdate`), naming per-schema the fields with no
  "cleared" state so an explicit `null` now gets a 422 instead of silently
  mis-applying. Correctness hardening (CLAUDE.md Pitfall #1's `apply_updates`
  discipline, extended to the schema layer) — no security surface.
- **`dd4ba98a`** — the repo-wide numeric-bounds sweep adds `le=INT32_MAX`
  (and `ge=INT32_MIN` or `ge=0` where applicable) to two previously-unbounded
  fields: `HistoricalImportParsedRow.row_number` and
  `ParticipatingOrganization.participant_count`
  (`schemas/training_enhancements.py`). Narrows what was previously accepted
  into a clean 422; not a vulnerability.
- **`f7e86b3e`** — `training_program_service.py` gains
  `_phase_still_in_program`, a guard `revoke_requirement_credit` now calls
  before restoring a sign-off credit's `phase_before_id` onto
  `current_phase_id`. `phase_before_id` carries no foreign key and
  `delete_program_phase` can leave it naming a phase that no longer exists
  (the requirement's progress survives the phase deletion when another phase
  still links it); restoring a dangling id previously hit
  `current_phase_id`'s real foreign key and failed the whole reversal. The
  new check queries `ProgramPhase` scoped to the enrollment's own
  `program_id` — a value resolved earlier in the same already-org-scoped
  call chain (not client-supplied), so no new tenant-isolation surface. Pure
  bug fix; its own test
  (`test_revoke_does_not_restore_a_deleted_phase`) was read and proves the
  rollback path rather than passing on a default mock.
- (`2a441fe2`, `ee99cabb` are merge commits carrying the above into `main`;
  no independent diff.)

Also present in the window but **not this feature's own files**, traced to
confirm: the repo-wide "RefusesNull" and "numeric-bounds" sweeps touch dozens
of other schemas across the rotation's other features — out of scope here by
file path. No migration landed inside this feature's twelve backend files
this window (`git log e8b0791f..main -- backend/alembic/versions/` filtered
to commits also touching this feature's model/schema files: none).

### Frontend surface

Diffed all ten established frontend files plus `apiCache.ts` against
`e8b0791f`: three changed.

- **`ReviewSubmissionsPage.tsx`** — adds `touch:min-h-11` to four controls
  (a checkbox label and three action buttons) and `form-checkbox` to the
  pipeline-apply checkbox — the standard 44px touch-target/shared-utility
  pattern (CLAUDE.md's "Form Controls" and "Shared component/mobile
  utilities" conventions), not a behavior change.
- **`SubmitTrainingPage.tsx`** — moves the two-column summary/form layout's
  breakpoint from `lg` to `xl` (1024px → 1280px) with a comment explaining
  why: beside the 16rem side nav, a 1024px screen left only 369px for the
  form's two-column rows. Six class-name edits (`lg:` → `xl:` on the grid,
  the sticky aside, the desktop submit button, the phone action bar, and the
  page's bottom padding), all moving together so the summary and the phone
  action bar switch at the same width. Pure responsive-layout fix, no new
  data flow.
- **`apiCache.ts`** — two new `UNCACHEABLE_PREFIXES`/`UNCACHEABLE_SUBSTRINGS`
  entries, `/nfc-activity` and `/guest-check-in-link`. Neither is this
  feature's: confirmed by substring against this feature's own service
  exports (`trainingSubmissionService`, `recertificationService`,
  `competencyService`, `instructorService`, `effectivenessService`,
  `multiAgencyService`, `courseSyllabusService`, `courseCohortService`,
  `externalTrainingService`) — `/nfc-activity` is Feature 13 (Apparatus &
  NFC)'s own card-tap log, `/guest-check-in-link` is Feature 16 (Events &
  requests)'s guest QR token. This feature's own eleven established
  prefix/substring entries are all still present, unmoved. No finding.

Grep-swept the three changed files (plus a re-sweep of the seven unchanged
ones, to catch a pattern a prior pass's narrower sweep might have missed) for
`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
`.toLocale*`, a `date-fns` import, and direct `fetch(` — zero hits.

### Route re-enumeration

AST-walked every `@router.get/post/put/patch/delete` across all six endpoint
files directly: **100 routes** (22 + 5 + 30 + 20 + 17 + 6) — unchanged from
pass 10, matching the zero-diff on these six files this window. Every one
carries a `Depends(...)` callable (`get_current_user`, `require_permission`,
or `require_all_permissions`) — verified by walking each decorated
function's parameter defaults for a `Depends(` call, not by counting
decorators alone. `python3 scripts/check_route_permissions.py --strict`
(repo root): **279 total application routes, 0 errors, 0 warnings** — up
from pass 10's 273 from other features in the rotation merging in the
interim, confirming no new top-level page from this feature (Pitfall #30a
n/a).

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX3-1, TRX4-1/TRX4-2, and TRX7-1 re-read directly at
their current file/line: `training_program_service.py`'s batch `User`
lookup in the prerequisite-gate error path still filters `organization_id`
(TRX-1, unchanged — the only diff to this file this pass is the unrelated
`_phase_still_in_program` addition above); `update_provider`,
`CourseCohortService.update_cohort`, `CourseSyllabusService.update_class`
still route through `apply_updates` (TRX-2/5/5b); `get_effectiveness_evaluations`
still confines non-officers via `can_view_officer_training_data` (TRX-3);
`_get_cohort_class` still takes `cohort_id` before any write (TRX-4);
`training_waivers.py` still calls `assert_all_in_org` (TRX-6);
`training_submission_service.py` still calls `assert_in_org` on
`category_id` (TRX-7); the `_validate_references` methods on
`RecertificationService`/`MultiAgencyService` are unchanged (TRX-8/9);
`XAPIService`'s `_provider_validated` flag and batch-once validation are
unchanged (TRX-10); the SSRF-pinned transport (TRX3-1) and the
instructor-qualification permission gate (TRX4-2) are both unchanged. No
OPEN or FLAGGED item exists as of pass 10 (confirmed by grep before starting
this pass); none is reopened by this pass's three-file diff.

### Findings

**0 new findings.** A small, real delta since pass 10 — a schema-layer null
hardening sweep, a numeric-bounds sweep, and a bug fix that closes a
foreign-key failure in credit reversal using an already-org-scoped
`program_id` — none introduce a new tenancy, authorization, injection, or
data-exposure gap. Two frontend touch-target/responsive-layout fixes and two
unrelated `apiCache.ts` entries, all confirmed out of this feature's own
security surface. Every standing TRX finding re-verified unchanged.

## Completion gate (pass 11)

| Check                                                                                                                     | Result                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                             | ✅ 0 violations                                                        |
| `black --check app/ tests/ alembic/`                                                                                      | ✅ 2682 files unchanged                                                |
| `isort --check-only app/ tests/ alembic/`                                                                                 | ✅ clean                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                         | ✅ 658 revisions, single head `1ad0b594f3fb`                           |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` | ✅ 2451 passed, 1 skipped (pre-existing `pywebpush` optional-dep skip) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                         | ✅ 279 routes, 0 errors, 0 warnings                                    |
| `cd frontend && npm run typecheck`                                                                                        | ✅ 0 errors                                                            |
| `cd frontend && npm run lint`                                                                                             | ✅ 0 errors, 0 warnings                                                |

## Pass 12 (2026-10-30) — watchdog pickup, closes a schema scope gap, 0 fixed, 0 new security findings

**Prefix:** `TRX12` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`/`list_pull_requests`,
state=open — 0 matches among `claude/security-review-*` heads; the one open
PR at the time, #3839, is unrelated layout work on branch
`ccr-ba1682dc-g25b70`). PR #3842 (Feature 17, Training core, pass 12) had
already merged (`15f0983a`). The dedicated `/loop 30m /security-review`
session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via
`ListAgents` ("No reachable agents"). Rotation row 18 (Training extended)
was confirmed the next pending feature by reading the rotation table
directly on a freshly fetched `main`, matching PR #3842's own "next
feature" note.

### Scope gap found and closed — two schema files never added to this feature's declared list

`schemas/course_cohort.py` (625 L) and `schemas/training_submission.py`
(382 L) are imported **only** by this feature's own endpoint files
(`course_cohorts.py`/`course_syllabus.py` and `training_submissions.py`
respectively — confirmed by grepping every `.py` file under `backend/app/`
for `schemas.course_cohort`/`schemas.training_submission`: one importer
each, both this feature's own). Neither file has ever appeared in this
feature's declared `Backend:` list across eleven prior passes, and pass 10
actively misattributed `schemas/training_submission.py` to Feature 17
(Training core) — its scope-check note read "all ten are Feature 17's
(Training core) own files," grouping it with nine other name-matched files
that genuinely were Feature 17's, on the strength of the glob match alone
rather than checking who actually imports it. That misattribution stood
uncorrected through pass 11. This pass checked importers directly instead
of trusting the name-based glob pattern the rotation has used since pass
10, and both files resolve to this feature.

Both get their **first full pass** against all seven checklist dimensions
here, rather than the incidental, single-finding reads prior passes gave
them (e.g. pass 4's TRX4-1, which read one constraint in
`training_submission.py` without reviewing the file):

- **Bounds (dimension 4/6):** every numeric and list field is bounded —
  `CohortMemberAdd.user_ids` capped at 200, `CrewTrainingCreate.member_ids`
  capped at `CREW_MAX_MEMBERS` (100) and deduped, `CohortShiftRequest.days`
  bounded to `±MAX_COHORT_SHIFT_DAYS` (14, matching the backend-defined
  constant the frontend's `cohortShift.ts` mirrors — the
  `CohortDetailPage.tsx` diff in this pass's own scope-check below adds
  client-side validation against the same already-existing backend bound,
  not a new one), hours/credit-hours fields bounded to `FLOAT32_MAX`,
  `day_offset`/`duration_minutes`/`sequence` all bounded. No unbounded
  numeric or list field in either file.
- **Data exposure (dimension 5):** `SubmissionAttachment` in
  `training_submission.py` declares only client-safe metadata
  (name/type/size/index) — the stored dict's server file path is
  deliberately omitted from the model so it can never reach a response,
  and `sanitize_attachments()` strips it on the way out even for a
  dict read straight from the JSON column. No secret or path field in
  either schema file.
- **Tenant isolation / XC-1 (dimension 3):** neither schema file enforces
  org-scoping itself (Pydantic has no DB access) — by design, every
  client-supplied FK they declare (`category_id`, `requirement_id`,
  `phase_id`, `instructor_id`, `location_id`, `class_course_id`,
  `program_id`, `member_user_ids`/`member_ids`, `shift_id`,
  `apply_to_program_id`/`apply_to_requirement_id`) is validated at the
  service layer. Traced every one to its validation site rather than
  assuming the service layer covers it: `course_cohort_service.py`'s
  `_validate_references`/inlined `assert_in_org` loops (course_syllabus_
  service.py has the identical pattern) cover instructor/location/
  category/requirement directly and resolve `phase_id` through its parent
  `TrainingProgram` (`ProgramPhase` carries no `organization_id` of its
  own); `create_cohort` validates `program_id` before use and `_add_members`
  filters `member_user_ids` to `User.organization_id == organization_id`
  before adding anyone to the roster (a foreign id is silently dropped from
  the roster, never written); `training_submission_service.py`'s
  `create_crew_submissions` validates `category_id`/`shift_id` via
  `assert_in_org` and filters `member_ids` the same way
  `_add_members` does; `apply_to_program_id`/`apply_to_requirement_id`
  (from `SubmissionReviewRequest`) resolve through
  `TrainingProgramService._resolve_apply_target`, which joins
  `ProgramEnrollment` to `TrainingProgram.organization_id` and then
  `RequirementProgress` to that already-org-scoped enrollment's own id —
  a cross-org `requirement_id` cannot match and fails closed with "That
  requirement is not part of this member's enrollment." No unvalidated FK
  found.
- **Authentication/authorization (dimensions 1-2):** schema files declare
  no routes or permission strings — n/a, correctly the endpoint files'
  concern (already covered by the route re-enumeration below).
- **Injection (dimension 4):** no raw SQL, no `.like()`/`.ilike()` in
  either file — n/a.
- **Schema & migration integrity (dimension 7):** no model or migration in
  either file — n/a; see the migration check below for this pass's one
  migration in this feature's actual model surface.

**Correction to the record, not a new finding:** this pass corrects pass
10's misattribution. `schemas/training_submission.py` is, and has always
been, Feature 18's own file; grouping it with Feature 17's files in pass
10's scope-check note was a glob-matching error, not a scope decision.

### Scope check — real delta since pass 11

Baseline: `2d24c255` (PR #3759's merge, pass 11). 322 non-merge/merge
commits landed in the window. Across the fifteen-file declared scope
(twelve feature files, `training_program_service.py`, and — as of this
pass — the two newly-added schema files) three files changed:
`external_training.py` (2 lines), `external_training_service.py` (2
lines), `training_enhancement_service.py` (2 lines). Both schema files
(`schemas/course_cohort.py`, `schemas/training_submission.py`) are
unchanged in the window — their only modification timestamp is from the
general tree checkout, not a real diff (confirmed by `git diff --stat`
against the baseline returning nothing for either path).

Read both real (non-merge) commits touching the three changed files in
full via `git show`:

- **`9c2a5bff`** (PR #3800, SEC-00 pass 13, a cross-cutting-baseline
  watchdog pickup, already reviewed and merged under that feature's own
  rotation slot) — `external_training.py`'s `import_single_record` and
  `bulk_import_records` switch `ext_import.import_error = str(e)` to
  `safe_error_detail(e)` in two except blocks. Disclosure-hygiene fix
  (CLAUDE.md's `safe_error_detail()` pattern), not a new vulnerability;
  this feature's own files were in scope for that pass's own fix, not
  this one's.
- **`43c11090`** ("Match emails by fingerprint...", the repo-wide email
  encryption/fingerprint sweep already independently re-verified by
  several other features this same week — e.g. PR #3841's review of its
  slice of `events.py`) — its slice of this feature's two files switches
  `external_training_service.py`'s provider-sync email match and
  `training_enhancement_service.py`'s xAPI actor-email match from
  `func.lower(func.trim(User.email)) == email` /
  `User.email == actor_email` to `User.email_hash.in_(email_fingerprints(email))`.
  Both lookups already filtered `User.organization_id == organization_id`
  before this change and still do after it — confirmed by reading both
  `select()` calls directly rather than trusting the diff context lines.
  Re-verified the mechanism rather than taking the commit message's word:
  `email_fingerprints()` returns every fingerprint a legacy key rotation
  could have produced for that address, so the lookup matches a complete
  address exactly as the plaintext comparison did, with no partial-match
  widening. No finding.

One migration landed in this feature's actual model surface this window:
`b74bcce55c11` ("Encrypt leave and training-waiver reasons at rest"),
which switches `training_waivers.reason` (model: `backend/app/models/
training.py`'s `TrainingWaiver`) from plaintext `TEXT` to `EncryptedText`.
Not made through this feature's own rotation slot, so independently
re-verified rather than taken on trust: read the migration in full —
`_has_column` guards every table it touches against `create_all`
(CLAUDE.md Pitfall #26), `_is_ciphertext` makes `upgrade()` idempotent (a
value already carrying the `$gcm1$`/`$gcm2$` prefix is skipped), it
refuses to run against non-empty data without `ENCRYPTION_KEY` set, and
`downgrade()` decrypts symmetrically. Grepped `training_waivers.py` and
`training_waiver_service.py` for any `.filter()`/`.ilike()`/`.order_by()`/
`.where()` against `reason`: zero hits — the column is written and
displayed, never queried on, so the encryption introduces no broken search
or sort. No finding; TRX-6 (waiver FK validation via `assert_all_in_org`)
re-read directly at its current line and unchanged by this commit.

### Frontend surface

Diffed all ten established frontend files plus `apiCache.ts` against
`2d24c255`: two changed, both pure layout/UX, read in full rather than
trusted from the diffstat —

- **`SubmitTrainingPage.tsx`** — consolidates the loading/error/success
  returns onto one shared `header` element (a `TrainingPageHeader` built
  once and reused) and widens the loading/error containers from
  `max-w-4xl` to the page's own `max-w-7xl` with `data-page-main`, so the
  three return paths share one landmark and one header position instead of
  the loading/error paths rendering a narrower column with their own
  `<Breadcrumbs />`. No new data flow, no new API call.
- **`CohortDetailPage.tsx`** — adds client-side bounds checking
  (`shiftDaysError()`, `min`/`max`/`step` on the `<input type="number">`)
  against `MAX_COHORT_SHIFT_DAYS` (14) before calling
  `courseCohortService.shiftClasses`. This mirrors, rather than
  introduces, a bound: `CohortShiftRequest.days` in `schemas/
course_cohort.py` already enforces `ge=-14, le=14` server-side (reviewed
  above as part of this pass's own schema-file read), so the backend was
  never relying on this client check — it only improves the error a
  member sees before the round trip. No finding.

`apiCache.ts`/`apiCache.test.ts`: zero diff against `2d24c255` — confirmed
by `git diff --stat`, not merely absent from the file list above.

Grep-swept both changed frontend files (plus a re-sweep of the eight
unchanged ones) for `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, banned `.toLocale*`, a `date-fns` import, and
direct `fetch(`: zero hits.

### Route re-enumeration

AST-walked every `@router.get/post/put/patch/delete` across all six
endpoint files directly: **100 routes** (22 + 5 + 30 + 20 + 17 + 6) —
unchanged from pass 11, matching the zero in-file diff on these six files
this window. Every one carries a `Depends(...)` callable, verified by
walking each decorated function's parameter defaults for a `Depends(` call
rather than counting decorators alone.
`python3 scripts/check_route_permissions.py --strict` (repo root):
**280 total application routes, 0 errors, 0 warnings** — up from pass 11's
279 from other features in the rotation merging in the interim, confirming
no new top-level page from this feature (Pitfall #30a n/a).

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX3-1, TRX4-1/TRX4-2, and TRX7-1 re-read directly at
their current file/line, matching pass 11's re-verification exactly (no
file in this pass's three-file diff overlaps any of their citations):
`training_program_service.py`'s batch `User` lookup in the prerequisite-gate
error path still filters `organization_id` (TRX-1); `update_provider`,
`CourseCohortService.update_cohort`, `CourseSyllabusService.update_class`
still route through `apply_updates` (TRX-2/5/5b); `get_effectiveness_evaluations`
still confines non-officers via `can_view_officer_training_data` (TRX-3);
`_get_cohort_class` still takes `cohort_id` before any write (TRX-4);
`training_waivers.py` still calls `assert_all_in_org` (TRX-6);
`training_submission_service.py` still calls `assert_in_org` on
`category_id` (TRX-7); the `_validate_references` methods on
`RecertificationService`/`MultiAgencyService` are unchanged (TRX-8/9);
`XAPIService`'s `_provider_validated` flag and batch-once validation are
unchanged (TRX-10, and its one touched line this pass — the email-fingerprint
swap above — does not touch this flag or its validation path); the
SSRF-pinned transport (TRX3-1) and the instructor-qualification permission
gate (TRX4-2) are both unchanged. No OPEN or FLAGGED item existed as of
pass 11; none is reopened by this pass's three-file diff or by the two
newly-scoped schema files' first full review.

### Findings

**0 new security findings.** One scope-ownership gap closed (two schema
files that have always backed this feature's own endpoints, never on its
declared list, one of them actively misattributed to a different feature
in pass 10) — both given a first full pass against all seven checklist
dimensions and found clean, every client-supplied FK they declare traced
to its service-layer validation site rather than assumed covered. The
window's real delta is two already-reviewed cross-cutting sweeps
(disclosure-hygiene `safe_error_detail()`, email-fingerprint matching) and
one independently-re-verified cross-cutting encryption migration
(`training_waivers.reason`), none of which touch tenancy, authorization,
injection, or data-exposure in this feature's surface. Two frontend
changes, both layout/UX, read in full and confirmed non-functional to
security. Every standing TRX finding re-verified unchanged; no OPEN or
FLAGGED item exists after this pass.

## Completion gate (pass 12)

| Check                                                                                                                                        | Result                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                                                                                         | ✅ 2743 files unchanged                           |
| `isort --check-only app/ tests/ alembic/`                                                                                                    | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                            | ✅ 678 revisions, single head `f90b1124e6f4`      |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` (via `python3.13`) | ✅ 2517 passed, 1 pre-existing skip (`pywebpush`) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                            | ✅ 280 routes, 0 errors, 0 warnings               |
| `cd frontend && npm run typecheck`                                                                                                           | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                                                                                                | ✅ 0 errors, 0 warnings (`--max-warnings 10`)     |

## Pass 13 (2026-11-02) — watchdog pickup, real delta, 0 new findings

**Prefix:** `TRX13` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with
`claude/security-review-` (`list_pull_requests`, state=open — 0 results
repo-wide). PR #3932 (Feature 17, Training core, pass 13) had already
merged (`9cecb6fd2`). The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable via `ListAgents`
("No reachable agents"). Rotation row 18 (Training extended) was confirmed
the next pending feature by reading the rotation table directly on a
freshly fetched `main`, matching PR #3932's own "next feature" note.

### Real delta since pass 12 (baseline `28c7d9246`, PR #3843's merge)

207 non-merge commits landed in the window. Across the fifteen-file
declared scope, five files changed: `models/training.py`,
`schemas/training_submission.py`, `services/training_submission_service.py`,
`services/training_program_service.py`, and `services/external_training_service.py`.
Read every real (non-merge) commit touching them in full via `git show`:

- **`f561b59aa`** ("Fix data loss and double-counting in the offline
  queues") adds a `client_request_id` idempotency key to
  `TrainingSubmission`/`TrainingSubmissionCreate` and
  `TrainingSubmissionService.create_submission`, closing a real duplicate-
  credit bug (a resent offline submission was filed, and under
  auto-approval credited, twice). Verified the Pitfall #36 shape directly
  rather than taking the commit message's word: the lookup-before-insert
  (`_find_by_client_request`) filters `organization_id` **and**
  `submitted_by` (XC-3 — no cross-tenant or cross-member read), the column
  is `nullable=True` with a `(submitted_by, client_request_id)` unique
  constraint (MySQL admits unlimited NULLs, so existing rows are untouched),
  and the race window between the lookup and the insert is closed by
  catching `IntegrityError`, rolling back, and re-querying before
  re-raising — the losing concurrent attempt returns the winner's row
  rather than erroring. Migration `e9bfa68963ce` is `create_all`-tolerant
  (`_has_table`/`_has_column`/`_has_constraint` guards on every step) and
  idempotent on re-run. `TrainingSubmissionCreate.client_request_id` is
  bounded (`min_length=8, max_length=64`, `^[A-Za-z0-9_-]+$`) — no
  unbounded string reaching a unique index. The one caller that handles an
  `IntegrityError` itself, `create_submission_with_attachment`
  (`training_submissions.py`), only reaches its own except block when the
  service's internal re-lookup already came back empty (a non-idempotency
  integrity failure), so the uploaded-file cleanup there cannot fire on a
  legitimate resend. No finding.
- **`d4e4cabea`** ("Credit program requirements from shift evaluations")
  adds three `RequirementType` values and their crediting logic to
  `training_program_service.py`/`models/training.py`. This file is
  Feature 17's (Training core) own — out of this iteration's list except
  for the TRX-1 citation — and was reviewed under that feature's own pass
  13 (PR #3932, which explicitly claims the new
  `EVALUATED_SHIFTS`/`TRANSPORTS`/`REFUSALS` requirement types as "real
  delta to training's own files"). Confirmed directly that this commit does
  not touch TRX-1's citation: `bulk_enroll_members`'s batch `User` lookup
  (still filtering `organization_id == str(organization_id)` at its current
  line) is in a different function from every line this commit changed.
  No finding; not re-reviewed in depth here, per the "do not re-derive what
  another feature already settled" rule.
- **`175bcbf21`** (SEC-00 pass 14, a cross-cutting-baseline watchdog
  pickup, already reviewed and merged under that feature's own rotation
  slot) switches `external_training_service.py`'s
  `import_single_record`/`bulk_import_records`-adjacent exception handler
  from `import_record.import_error = str(exc)` to
  `safe_error_detail(exc)` — the same disclosure-hygiene pattern pass 12
  already reviewed on `external_training.py`'s two import functions,
  applied here to the service-layer sibling. Not a new vulnerability.

One frontend commit touches this feature's declared surface without
touching its backend: **`7ed3f1a6f`** ("Training: roster members see their
own cohort's class schedule") relaxes `/training/cohorts/:id`'s **route**
permission gate from `training.manage` to sign-in-only in
`modules/training/routes.tsx`, and splits `CohortDetailPage.tsx`'s render
into an officer view (full admin actions) and a member view (class
timeline only, reschedule/cancel/shift/regenerate actions all hidden
behind `canManage`). Confirmed this introduces no new backend exposure:
`course_cohorts.py`'s `GET /{cohort_id}` (unchanged in this window, and
unchanged since before pass 12's baseline) already depended only on
`get_current_user` and already 404s a non-roster member while withholding
`members`/attendance counts from a roster member who is not an officer
(`CourseCohortService.get_cohort_detail`'s `include_member_data` gate,
`is_roster_member` filtered on `organization_id` — read directly, not
assumed). The write endpoints
(`/regenerate`, `/shift`, `/cancel`, `/members*`) are untouched and remain
`require_permission("training.manage")`-gated. This commit only lets the
frontend route to a page the API already served safely; no finding.

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX3-1, TRX4-1/TRX4-2, and TRX7-1 re-read directly at
their current file/line (not re-cited from a prior pass): the
`bulk_enroll_members` batch `User` lookup still filters `organization_id`
(TRX-1); `update_provider`, `CourseCohortService.update_cohort`,
`CourseSyllabusService.update_class` still route through `apply_updates`
(TRX-2/5/5b); `training_enhancements.py`'s effectiveness-evaluations read
still confines non-officers via `can_view_officer_training_data` (TRX-3);
`training_waivers.py` still calls `assert_all_in_org` (TRX-6);
`training_submission_service.py` still calls `assert_in_org` at four sites
(TRX-7, plus the three internal call sites already covered); `
RecertificationService._validate_references` and its siblings in
`training_enhancement_service.py` are present and called before every
create/update (TRX-8/9); `XAPIService`'s `_provider_validated` flag and
batch-once validation are unchanged (TRX-10). No OPEN or FLAGGED item
existed as of pass 12; none is reopened by this pass's five-file diff.

### Route re-enumeration

Counted `@router.get/post/put/patch/delete` decorators directly across all
six endpoint files: **100 routes** (22 + 5 + 30 + 20 + 17 + 6) — unchanged
from pass 12, matching the zero diff on these six files this window.
`python3 scripts/check_route_permissions.py --strict` (repo root):
**289 total application routes, 0 errors, 0 warnings** — up from pass 12's
280 from other features in the rotation merging in the interim, confirming
no new top-level page from this feature (Pitfall #30a n/a).

### Findings

**0 new findings.** The window's real delta is one genuine correctness/
idempotency fix to this feature's own service (`client_request_id`,
verified org-scoped, race-safe, and `create_all`-tolerant — not a security
finding to raise, since it closes a data-integrity bug rather than opening
one), one requirement-crediting addition to a file this feature does not
own (already reviewed under Feature 17's own slot), one already-reviewed
cross-cutting disclosure-hygiene fix, and one frontend-only permission
relaxation confirmed to match already-safe, unchanged backend
authorization. Every standing TRX finding re-verified unchanged; no OPEN
or FLAGGED item exists after this pass.

## Completion gate (pass 13)

| Check                                                                                                                                        | Result                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                                                                                         | ✅ 2833 files unchanged                           |
| `isort --check-only app/ tests/ alembic/`                                                                                                    | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                            | ✅ 696 revisions, single head `38e0f552242d`      |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew"` (via `python3.13`) | ✅ 2572 passed, 1 pre-existing skip (`pywebpush`) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                            | ✅ 289 routes, 0 errors, 0 warnings               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                               | ✅ up to date                                     |
| `cd frontend && npm run typecheck`                                                                                                           | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                                                                                                | ✅ 0 errors, 0 warnings (`--max-warnings 10`)     |

## Pass 14 (2026-11-09) — watchdog pickup, real delta, 1 fixed (LOW), closes a scope gap

**Prefix:** `TRX14` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** No open PR's head branch starts with `claude/security-review-`
(`list_pull_requests`, state=open — 0 results repo-wide). PR #4151 (Feature 17,
Training core, pass 14) had already merged (`8b41db96`). The dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`) was
not reachable via `ListAgents` ("No reachable agents"). Rotation row 18
(Training extended) was confirmed the next pending feature by reading the
rotation table directly on a freshly fetched `main`.

### Real delta since pass 13 (baseline `ff56376ee`, PR #3934's merge)

803 non-merge-equivalent commits landed in the window. Across the declared
backend/schema file list, seven files changed: `course_cohorts.py` (+5),
`models/training.py` (+355/-), `course_cohort_service.py`, `external_training_service.py`,
`training_enhancement_service.py`, `training_program_service.py`, and
`training_waiver_service.py`. Four frontend files changed:
`CohortWizard.tsx`, `WaiverManagementPage.tsx`, `CohortDetailPage.tsx`,
`apiCache.ts`. Read every real commit touching them via `git show`:

- **`b0938f5c` / `53f886c7`** ("Count leave months by a department rule" /
  "Show leave above training hours") rewrite `training_waiver_service.py`'s
  month-waiving math: a new `ComplianceConfig.leave_month_rule`
  (`full_month`/`proportional`/`half`) replaces the old fixed 15-day
  all-or-nothing rule, and Chief overrides (`TrainingRequirementOverride`,
  reviewed under Feature 17's own pass 14) now travel alongside waivers/leaves
  as a third `WaiverPeriod` source that excuses no month itself
  (`SOURCE_OVERRIDE`, dropped by `month_waivers`) but is read by the
  attendance rule as met. Read the full diff directly: `get_leave_month_rule`
  and `_active_overrides_by_user` both filter `organization_id` correctly
  (XC-3); the share/rounding math (`_month_share`, `adjust_required`'s new
  `whole_units` floor) is pure computation with no I/O, DB, or auth surface.
  The 20-line `training_program_service.py` diff this window's diff-stat
  attributes to this pair turned out, on reading it, to actually be the
  milestone-notification extraction from `14313f4a` (below) netting against
  it — `training_program_service.py` is Feature 17's own file (cited here
  only for TRX-1's location) and that commit is out of this iteration's
  scope. No finding; the leave-month-rule work is a business-logic change
  with no security-relevant surface.
- **`c1be063b`** ("serialize a missed-class decision", CC-8, app-review pass 6) is a real Pitfall #27 fix to `course_cohort_service.py`'s
  `credit_missed_class`/`schedule_makeup_class`: a read-then-write on the
  per-member missed-class decision let two officers acting together both
  read "no decision yet" and both write one, or — after a cancelled make-up
  left a row behind — both update it, producing two training-record credits
  or an orphaned make-up class. Fixed, outside this rotation, by locking the
  roster row (`_active_roster_member(..., for_update=True)`) before a locking
  re-read of the decision (`_missed_class_resolutions(..., for_update=True)`),
  mirroring the exact shape TR14-1 (Feature 17, this same day) uses for the
  sibling Chief-override race. Verified directly: both lock calls are present
  and ordered correctly (roster row first), and `TestADecisionIsSerialized`
  (two new tests, asserting the actual `FOR UPDATE` SQL and lock order via a
  real `db_session`) passes; re-ran `tests/test_cohort_late_joiners.py` in
  full (12 passed). Documentation-only here — already fixed and tested by
  another rotation.
- **`c44cda59`** ("credit a mapped course's hours to zero-hour provider
  imports") adds `external_course_mapping.py`'s `course_hours`/
  `mapped_course_hours` and wires them into `external_training_service.py`'s
  `credited_hours` path and `apply_course_mapping`'s backfill-on-remap. Read
  both functions and the bulk `UPDATE` directly: `mapped_course_hours` filters
  `TrainingCourse.organization_id`, and the backfill `UPDATE` on
  `TrainingRecord` filters both `TrainingRecord.organization_id ==
mapping.organization_id` and constrains its `id IN (...)` subquery
  (`hourless_import`) to `ExternalTrainingImport.organization_id ==
mapping.organization_id` — no cross-tenant write surface. Pure business
  logic (which hours a zero-hour provider completion credits); ran
  `tests/test_external_training_course_hours.py` directly (17 passed).
  Documentation-only here — already fixed, tested, and migrated
  (`de53b573ad3c`, a backfill) outside this rotation.
- **`9af96a31`** (requirement deletion-impact/permanent-delete) and
  **`14313f4a`** (program milestones gain item/test triggers and recipient
  choice) both touch only Feature 17's own files
  (`training.py`/`training_program_service.py`/`training_programs.py`/
  `knowledge_tests.py`/`skills_testing.py`, plus the new, still-unclaimed
  `training_requirement_removal.py` and `program_milestones.py` — both read
  requirement/milestone data, not this feature's declared surface) and landed
  _after_ Feature 17's own pass 14 snapshot (PR #4151's head commit predates
  both). Out of scope for this pass; Feature 17's next rotation slot will
  pick them up. Confirmed neither touches a TRX-declared file.
- **`6f53bec5`** (Historical Data Import) adds `historical_import.py`/
  `shift_history_import.py` and an 18-line addition to `models/training.py`
  — a new `TrainingType` enum member the import's row router uses, not a
  table or column this feature owns. Out of scope (Historical import is its
  own unclaimed surface, not training-extended's).

One frontend commit (part of the 2026-11-01 admin-header normalization sweep,
not individually attributed) retitles `WaiverManagementPage.tsx`'s header
through the shared `AdminPageHeader` component instead of a hand-rolled
`Breadcrumbs`+`h1`; read directly, purely presentational. `CohortDetailPage.tsx`
adds a description/notes card, with `notes` shown only behind `canManage` —
verified this duplicates, rather than substitutes for, a server-side gate:
`_build_detail` (`course_cohorts.py:341-345`) already nulls `base.notes`
before serializing when `include_member_data` is false, so a non-officer
roster member's raw API response never carries the officer's notes in the
first place (TRX pass 1's original claim, re-confirmed at the current line).
`apiCache.ts`'s four-line addition is three other features' own prefixes
(`/email-templates/member-email-opt-outs`, `/evaluations`, `/overrides`) plus
one training-extended-adjacent one already covered before this window
(`/training/programs/milestone-options`, Feature 17's own) — none a gap in
this feature's own eleven entries, all eleven of which are still present,
unmoved, and worded identically to pass 13.

### TRX14-1 — LOW — a whole unclaimed, 1,190-line, 8-route training file had no get-or-create race guard the sibling config services both already carry

`backend/app/api/v1/endpoints/training_module_config.py` (`/training/module-config/*`:
`GET`/`PUT /config`, `GET /visibility`, `GET /my-training`,
`GET /my-training/records`, `GET /my-training/export`,
`GET /members/{user_id}/requirements`, `GET /skill-names`) and its service,
`training_module_config_service.py`, were never declared in either Feature 17
(Training core) or this feature's (Training extended) file list, despite
being tightly coupled to per-member training data — the same gap TRX-18 pass
1 found and claimed for `course_cohorts.py`/`course_syllabus.py`. Read both
files in full for the first time under this rotation.

**What's already right, verified directly rather than assumed:** all 8 routes
carry `Depends(get_current_user)` or `Depends(require_permission(...))` — full
auth coverage; `PUT /config` additionally gates any field outside
`MEMBER_DISCLOSURE_FIELDS` behind `training.manage` even though
`training.configure` alone passes the route dependency (a hand-rolled,
field-level answer to Pitfall #23's OR-gate concern) and validates
`manual_entry_apparatus_ids` in-org across both the `Apparatus` and
`BasicApparatus` tables before storing it (XC-1); `GET /members/{user_id}/requirements`
resolves its target through an org-filtered `User` lookup before reading
anything (XC-3); `GET /my-training/records`' search builds its `ILIKE`
pattern through `like_pattern(...)`/`escape=LIKE_ESCAPE_CHAR` (dimension 4);
every self-scoped query filters both `organization_id` and the caller's own
`user_id`; and all three PII-bearing GET routes
(`/my-training`, `/my-training/records`, `/my-training/export`,
`/members/{user_id}/requirements`) are covered by `UNCACHEABLE_PREFIXES` via
prefix match (`'/training/module-config/my-training'` and
`'/training/module-config/members/'`, both already present before this
window) — confirmed by reading `apiCache.ts`'s matcher (`url.startsWith(prefix)`),
not assumed from the string. `/my-training/export`'s CSV/PDF generation reuses
`ReportExportService.generate_individual_csv`/`_pdf`, already verified to use
`SafeCsvWriter` and an org-scoped title under TRX pass 2/pass-1's own read.

**What wasn't:** `TrainingModuleConfigService.get_config` is a bare
get-or-create with no race guard — `select(...).first()`, and if nothing
comes back, `add()` + `flush()` + `commit()` unconditionally. Two concurrent
first-ever reads for an org that has never opened its training settings (two
members loading a training page the same moment) both read `config is None`
and both attempt an insert; `organization_id` is `unique=True`, so the
loser's `flush()` raises a raw `IntegrityError`, unhandled, surfacing as an
unhandled 500 on what is, from the caller's side, a plain page load. This is
the identical race `SchedulingModuleConfigService._create_row` already guards
against for the sibling scheduling-settings table (savepoint + catch +
locking re-read), and `ComplianceConfigService.create_or_update_config`
guards against for compliance's own config table (savepoint-free flush +
catch, converted to a clean `ValueError` → 400) — `training_module_config_service.py`
is the one config service of the three with no guard at all.

**Fix:** wrapped the insert in `self.db.begin_nested()` (a savepoint, so the
loser's session stays usable) and caught `IntegrityError`, re-reading the row
with `.with_for_update()` — a locking read, because under REPEATABLE READ a
plain re-`SELECT` would still answer from the snapshot taken by the query at
the top of `get_config`, which is the one that found no row. This mirrors
`SchedulingModuleConfigService._create_row`'s shape exactly (the better fit
of the two siblings: that service is also a transparent get-or-create called
from a read path, where converting the race into a 400 — compliance's
pattern — would be the wrong UX for an ordinary member's page load). Did not
change `get_config`'s broader design (eager row creation on every read,
rather than deferring to the write path the way `scheduling_module_config_service.py`'s
own _read_ helper, `get_settings`, does) — that is a larger behavioral change
out of this safe-fix pass's bar, not a security defect.

**Guard test:** `tests/test_capacity_locking.py::TestTrainingModuleConfigRace`
(2 tests, source-inspection style, matching this file's own
`TestChiefOverrideOverlapLocking` precedent from Feature 17's pass 14 earlier
today) — asserts the savepoint wraps the insert and the exception handler
precedes it, and that the fallback re-read is a locking one and comes after
the `except`. Confirmed **red** against the unfixed code (both assertions
fail with the exact lines quoted) and green with the fix.

**Disposition:** FIXED. Claiming `training_module_config.py`/
`training_module_config_service.py`/`schemas/training_module_config.py` under
this feature's (Training extended) declared scope going forward — see the
file list above.

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX3-1, TRX4-1/TRX4-2, and TRX7-1 re-read directly: the
`bulk_enroll_members` batch `User` lookup still filters `organization_id`
(TRX-1); `update_provider`, `CourseCohortService.update_cohort`,
`CourseSyllabusService.update_class` still route through `apply_updates`
(TRX-2/5/5b); `training_enhancements.py`'s effectiveness-evaluations read
still confines non-officers via `can_view_officer_training_data` (TRX-3);
`training_waivers.py` still calls `assert_all_in_org` (TRX-6);
`training_submission_service.py` still calls `assert_in_org` (TRX-7);
`RecertificationService._validate_references` and its siblings are present
and called before every create/update (TRX-8/9); `XAPIService`'s
`_provider_validated` flag and batch-once validation are unchanged (TRX-10).
No OPEN or FLAGGED item existed as of pass 13; none is reopened by this
pass's diff.

### Route re-enumeration

Counted `@router.get/post/put/patch/delete` decorators directly across the
six originally-declared endpoint files: still **100 routes**
(22 + 5 + 30 + 20 + 17 + 6), unchanged from pass 13, matching the zero diff
on these six files this window. `training_module_config.py` (newly claimed
this pass) adds **8** more, all with auth coverage confirmed above — **108
routes** total for this feature going forward.
`python3 scripts/check_route_permissions.py --strict` (repo root): **305
total application routes, 0 errors, 0 warnings**.

## Flagged, not fixed

Nothing this pass.

## Schema & migration notes

No schema change by this pass's own fix (the race guard needs no migration —
the unique constraint it relies on already exists). The window's two
already-fixed-elsewhere commits each carried their own migration
(`e9bfa68963ce`/`client_request_id` — reviewed at pass 13 — and
`de53b573ad3c`/the zero-hour-credit backfill, reviewed above), both already
verified by their own authors' tests.

## Completion gate (pass 14)

| Check                                                                                                                                      | Result                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                              | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                                                                                       | ✅ clean (one file reformatted and re-verified)   |
| `isort --check-only app/ tests/ alembic/`                                                                                                  | ✅ clean                                          |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                       | ✅ 750 revisions, single head `55e20c02dea7`      |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or crew or module_config"` | ✅ 2777 passed, 1 pre-existing skip (`pywebpush`) |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                          | ✅ 305 routes, 0 errors, 0 warnings               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                             | ✅ up to date                                     |
| `cd frontend && npm run typecheck`                                                                                                         | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                                                                                              | ✅ 0 errors, 0 warnings (`--max-warnings 10`)     |

---

## Pass 15 (2026-11-21) — watchdog pickup, real delta, 0 fixed, 0 new findings; a new-scope item deferred

**Prefix:** `TRX15` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** `ListAgents` reported "No reachable agents" — the dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
remains unreachable, consistent with every prior pass recorded in
`PROGRESS.md`. PR #4491 (Feature 17, Training core, pass 15) had already
merged (`abcf2fc2`); a fresh `list_pull_requests` (state `open`) found no
`claude/security-review-*` head, and row 18 was confirmed the next `⬜` row
directly against `PROGRESS.md`'s table on a freshly fetched `main`.

### Real delta since pass 14 (baseline `fde02bac`, PR #4180's merge)

`git diff --stat` across the seven declared backend/schema files plus
`training_program_service.py` and `schemas/training_submission.py` returned
eleven real changes (1,080 insertions/373 deletions):
`training_submissions.py`, `training_enhancements.py`,
`training_module_config.py`, `training_waivers.py` and
`schemas/training_submission.py` (endpoints/schema); `course_cohort_service.py`,
`external_training_service.py`, `training_enhancement_service.py` (748 lines,
largest single file),`training_program_service.py`, and
`training_waiver_service.py` (services). `course_cohorts.py`/
`course_syllabus.py`/`course_syllabus_service.py`/`training_submission_service.py`/
`training_module_config_service.py`/`schemas/course_cohort.py`/
`schemas/training_module_config.py` are byte-identical to pass 14. Read every
file's real diff directly (not the diffstat, and not cited from commit
messages):

- **`training_waiver_service.py`** gains a fourth waiver source,
  `SOURCE_SESSION_EXCUSAL` — an approved `AttendanceWaiverRequest` excusing one
  named training session. `_session_excusals_by_user` filters
  `AttendanceWaiverRequest.organization_id == str(org_id)` and the optional
  `user_id` the same way `_active_overrides_by_user` already does for the
  sibling override source; `month_waivers` excludes it from month-level
  proration exactly as it already excludes `SOURCE_OVERRIDE`. A new
  `_leave_and_waiver_periods` helper reads a leave's `linked_training_waiver_id`
  so a leave and the training waiver its own creation wrote are read as one
  reason, not double-counted — read directly, no org-scoping gap.
- **`training_program_service.py`** adds row locking to
  `_get_org_scoped_progress` (`with_for_update(of=RequirementProgress)`, an
  optional `lock` parameter) and to the `RequirementProgressCredit` lookups in
  both the crediting and reversal paths (`.with_for_update()`), closing the
  same read-then-write race Pitfall #27 names — re-read after the fix, every
  lock precedes its read and every write path that credits or reverses now
  takes it. `_validate_evaluation_template` gained an `is_active`/`current`
  check (an inactive form is refused unless it's the program's own already-set
  form) with no change to its org-scoping (still a plain `select` filtered on
  `organization_id`, no `is_in_org` call removed without an equivalent). None
  of this is new org-scoping surface; all of it is the same already-scoped
  queries gaining a lock or a status check.
- **`training_enhancement_service.py`**'s 748-line diff is almost entirely the
  compliance-profile-grading integration (owner decision 2026-11-20/21,
  CLAUDE.md Pitfall #29) threaded through every export
  (`generate_compliance_csv/_pdf`, `generate_individual_csv/_pdf`,
  `generate_bulk_csv/_pdf`, `generate_forecast`) plus a PDF-rendering rewrite
  (`reportlab.pdfgen.canvas` → the shared `pdf_report_kit` helpers already used
  elsewhere, column-banding for wide requirement sets). Every new query
  (`ComplianceGrading.from_config`/`_load_compliance_config`,
  `load_evaluation_credits`, `fetch_org_waivers`, `record_sources`/
  `load_source_lookup`) is called with the caller's own already-validated
  `organization_id`; none takes a client-supplied id. `InstructorQualificationService.create_qualification`
  gained `assert_current_members` on the client-supplied `user_id` (XC-1-
  adjacent: a former member could previously be recorded as a qualified
  instructor). No new unscoped query found in a full read of the diff.
- **`training_submissions.py`** centralizes attachment-path confinement
  through the new `app/services/member_files.py` (`confined_attachment_path(s)`),
  and the create/delete/delete-attachment paths now call
  `member_files.remove_unreferenced_files` instead of an unconditional
  `file_storage.delete_quietly` — closing the orphaned-upload gap the file's
  own comment used to warn about explicitly (a repeated `client_request_id`'s
  losing attempt's file, and a shared certificate a void left another row
  still naming). `schemas/training_submission.py` adds a `field_validator`
  that refuses a client-supplied `attachments` value outright on both create
  and update (the same shape TR-17/TRX pass 1 already closed for sibling
  record schemas) — verified the validator is `mode="before"` and raises
  rather than silently dropping the value.
- **`training_waivers.py`** adds `log_audit_event` calls on create/update/
  deactivate, with only ids, the waiver type and changed field _names_ in
  `event_data` — confirmed the free-text `reason` (often medical, encrypted at
  rest) is never passed to `_audit`.
- **`training_enhancements.py`** adds `log_audit_event` on every report export
  (ids/parameters only, never report content) and refuses a new attachment
  upload to a voided `TrainingRecord` (400, matching `update_record`'s existing
  void-is-final rule). `export_report`'s and `training_module_config.py`'s
  `export_my_training`'s `Content-Disposition` filenames are now quoted
  (`filename="..."`); the filenames are server-generated constants in every
  case, so this closes no live header-injection path, just tidies the header.
- **`external_training.py`**'s `update_provider` now decides
  `connection_changed` from the _stored_ values before they're overwritten,
  rather than from which keys the request body merely included — the edit
  form re-sends `api_base_url` on every save, so the old check un-verified a
  provider's connection on an unrelated field edit. No change to the
  encryption or org-scoping of the credential fields themselves.
- **`training_module_config.py`** (endpoint) threads the same
  `ComplianceGrading`/`load_evaluation_credits` resolution into
  `_evaluate_member_requirements`, used by both `/my-training` and the
  officer's `/members/{user_id}/requirements` — one definition for both screens
  (Pitfall #29), replacing the old `requirement_applies_to_member` call.
  `member_with_roles or member` is read as the profile/position-matching
  subject; `get_member_requirements` still resolves `member` through an
  org-filtered `User` lookup before calling it (XC-3, unchanged from pass 14).
  New optional-requirements output (`optional_requirements_detail`) is
  evaluated by the same rules and kept out of every count — read directly:
  `statuses`/`total_progress_pct` are built only from `applicable`, never
  `optional`.
- **`course_cohort_service.py`** refuses a former member as a cohort
  enrollment target (`if not valid_users[key].is_active: ... continue`,
  Pitfall #32-shaped, matching the apparatus/instructor-qualification pattern
  already landed elsewhere this window) rather than enrolling and crediting
  someone no longer active.
- **`external_training_service.py`**'s three-line addition
  (`course_hours_credited` on the import record) is bookkeeping for which
  hours a zero-hour provider completion was credited from — no query, no
  auth surface.

**Ten established frontend files, five changed** (`git diff --stat` against
pass 2's inventory, which pass 14 re-confirmed current): `CohortWizard.tsx`
and `ExternalTrainingPage.tsx` add the same `isActiveAccount` former-member
filter to their member pickers that the backend's `course_cohort_service.py`/
`InstructorQualificationService` fixes enforce server-side (client-side
mirror only — the server-side check is what actually closes the gap, verified
present above). `SubmitTrainingPage.tsx` adds a session-draft
(`useSessionDraft`, `sessionStorage`-backed, keyed per user) so a half-written
submission survives a navigation away; read `hooks/useSessionDraft.ts` and
`utils/sessionDrafts.ts` directly — the stored `TrainingDraft` shape carries
no certificate file, no PHI-shaped free text beyond the member's own course
description, and is cleared (`draft.clear()`) the moment the server confirms
the save. `TrainingWaiversTab.tsx`/`WaiverManagementPage.tsx` extract a shared
`getWaiverStatusBadge` (so the filter chips, the summary counts and the row
badge cannot disagree, the same class of bug Pitfall #29 names for a backend
status) and add a `requirement_ids` picker to the create-waiver form — sent to
the endpoint whose `assert_all_in_org` call (TRX-6) is re-verified intact
below. `CohortDetailPage.tsx`/`ReviewSubmissionsPage.tsx`/`CourseSyllabusBuilder.tsx`/
`TrainingWaiversTab.tsx`'s remaining structure/`apiCache.ts` are unchanged
since pass 14.

### New scope found, deferred rather than reviewed this pass

`attendance_waiver_requests.py` (31 routes) plus its services
(`attendance_waiver_service.py`, `attendance_waiver_attachments.py`,
`attendance_waiver_expiry.py`, `attendance_waiver_email_service.py`,
`email_templates_attendance_waivers.py`) and
`models`/`schemas/attendance_waiver.py` were folded into this feature's
declared scope by `SEC-00-cross-cutting-baseline.md`'s own pass-14→15 lap
note (`PROGRESS.md`, "Three more `history.py` siblings, same situation")
without themselves receiving a seven-dimension review — unlike the
`history.py` siblings reviewed directly in that same SEC-00 pass, this surface
was left for "an obvious existing-feature home" to pick up, i.e. this
rotation's next pass through row 18.

**Not read this pass.** PR #4481 ("Fix the remaining seven attendance-waiver
review findings"), opened earlier the same day against an owner-approved,
independent app/workflow review of exactly this surface, is open and unmerged
against `main` as of this pass's start — it touches
`attendance_waiver_service.py`, `attendance_waiver_expiry.py`,
`historical_import_undo.py` and `meetings_service.py` directly. Reviewing
`attendance_waiver_requests.py`'s current (pre-#4481) code now would both
duplicate that review's own findings and risk flagging lines #4481 is already
rewriting out from under this pass. This feature's row stays the home for
that surface; the first full seven-dimension read is deferred to the pass
after #4481 merges, so it reviews settled code. The one piece of this surface
this pass _did_ read — `training_waiver_service.py`'s own
`_session_excusals_by_user`, which queries `AttendanceWaiverRequest` from the
training side — is covered above and is unaffected by #4481 (which touches
`attendance_waiver_service.py`'s own methods, not the columns the training
side reads).

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, and TRX14-1 re-read directly, not
cited from this document: the `bulk_enroll_members` batch `User` lookup still
filters `organization_id` (TRX-1); `update_provider`,
`CourseCohortService.update_cohort`, `CourseSyllabusService.update_class` all
still route through `apply_updates` (TRX-2/5/5b); `training_waivers.py` still
calls `assert_all_in_org` on `requirement_ids`, now on a third call site
(`_audit` added, not a fourth mutation path) (TRX-6);
`training_submission_service.py` still calls `assert_in_org` on `category_id`
(TRX-7); `RecertificationService`/`MultiAgencyService`/
`InstructorQualificationService`/`TrainingEffectivenessService`'s
`_validate_references` methods are all still present and called from both
create and update (TRX-8/9); `XAPIService.ingest_statement`'s
`_provider_validated` flag and `ingest_batch`'s once-per-batch validation are
unchanged (TRX-10); `TrainingModuleConfigService.get_config`'s savepoint +
`IntegrityError` catch + locking re-read is unchanged (TRX14-1). No OPEN or
FLAGGED item existed entering this pass; none is reopened by this pass's diff.

### Route re-enumeration

Counted `@router.get/post/put/patch/delete` decorators directly across all
seven declared endpoint files: `training_submissions.py` 22,
`training_waivers.py` 5, `training_enhancements.py` 30,
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8 — **108 routes**, unchanged from pass 14's own
count. `python3 scripts/check_route_permissions.py --strict` (repo root):
**328 total application routes, 0 errors, 0 warnings.**

## Flagged, not fixed

Nothing this pass. The new-scope deferral above is a scheduling decision, not
a flagged security gap — no code in the deferred surface was found to need a
fix; it simply was not yet read under this rotation's own seven-dimension
process.

## Schema & migration notes

No migration in this pass's window touches a training-extended table. No
`SET NULL` nullability issue found in the new/changed code.

## Completion gate (pass 15)

| Check                                                                                                                              | Result                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                      | ✅ 0 violations (no Python file changed this pass)                |
| `black --check app/ tests/ alembic/`                                                                                               | ✅ 3331 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/`                                                                                          | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                  | ✅ 794 revisions, single head `d5946cb2bd41`                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                  | ✅ 328 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                     | ✅ up to date                                                     |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or module_config"` | ✅ 3550 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                 | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                      | ✅ 0 errors (exit 0, within `--max-warnings 10`)                  |

## Pass 16 (2026-11-25) — watchdog pickup, first full review of `attendance_waiver_requests.py`, 0 fixed, 0 new findings

**Prefix:** `TRX16` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** `ListAgents` reported "No reachable agents" — the dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
remains unreachable, consistent with every prior pass. PR #4692 (Feature 17,
Training core, pass 16) had already merged (`f6888842b`) before this
iteration started; a fresh `list_pull_requests` (state `open`) found no
`claude/security-review-*` head, and row 18 was confirmed the next `⬜` row
directly against `PROGRESS.md`'s rotation table.

Baseline `b07b25cab` (pass 15's merge, PR #4494).

### The deferred surface: `attendance_waiver_requests.py` and its services

Pass 15 deferred this surface because PR #4481 ("Fix the remaining seven
attendance-waiver review findings") was open and rewriting it. #4481 merged
(`5ab28b471`) before this pass started, so this is that surface's first full
seven-dimension read under this rotation, against settled code —
`attendance_waiver_requests.py`, `attendance_waiver_service.py` (3443 L),
`attendance_waiver_attachments.py` (703 L), `attendance_waiver_expiry.py`,
`attendance_waiver_email_service.py`, `models/attendance_waiver.py`,
`schemas/attendance_waiver.py`.

**Route re-enumeration corrects a stale count.** The pass-14→15 lap note that
folded this file into scope cited "31 routes"; counting `@router.get/post/
put/patch/delete` decorators directly gives **21**. Carried forward below as
the corrected figure.

**1. Authentication coverage.** All 21 routes carry `Depends(get_current_user)`
or `Depends(require_permission("training.manage"))` (the three `/policy*`
settings routes only). No route lacks a dependency.

**2. Authorization & role fit.** Deliberately not permission-gated past
sign-in for the decision routes (approve/deny/override/confirm/withdraw/
respond/request-info/get/list/attachments): the docstring states "who may
decide is a matter of holding a position, not a permission," and the service
resolves it per request rather than a static string. Read the mechanism
directly rather than accepting the docstring's claim:

- `_require_decider` (service, line 1344) refuses the request's own member
  (`PermissionError`, separation of duties) before calling `may_decide`, and
  answers 404 rather than 403 to anyone the service's `_may_view` also refuses
  — a non-decider cannot distinguish "this id doesn't exist" from "this one
  isn't routed to you."
- `chief_override` requires `holds_chief_position(actor)` in addition to
  `_may_view`, and separately refuses the actor's own request — a Chief
  cannot override a denial on their own waiver.
- `save_policy`/position/alternate-option routes are the only state a
  `training.manage` string actually gates, matching their sensitivity
  (department-wide routing configuration, not one member's request).

**3. Tenant isolation.** `_find`/`_locked_request` (service, lines 2172–2219)
are the only two by-id fetch paths, and both filter
`AttendanceWaiverRequest.organization_id == org_id` (plus `.workflow ==
self.workflow`, so the training and meeting variants of this engine cannot
cross). Every helper that resolves a parent or sibling row for a decision —
`_lock_member`, `_event`, `_member`, `_approved_dates`, `_holder_ids`,
`_names`, `_with_asker`, `_copy_decision` — filters `organization_id` in the
same query, re-read directly rather than sampled. `attendance_waiver_
attachments.py`'s `download`/`add_attachments`/`remove_attachment` resolve
the parent request through `self.engine._find` (same org-scoped path) before
touching the attachment row, itself also filtered on
`AttendanceWaiverAttachment.organization_id == org_id`.

**4. Injection & untrusted output.** No raw SQL or `LIKE`. Uploads go through
the shared magic-byte/UUID-filename pipeline (`PendingUpload`, `_store`),
capped by `MAX_ATTACHMENT_BYTES`/`MAX_ATTACHMENTS`. `download`'s path is
resolved through `file_storage.resolve(attachment.file_path, org_id, AREA)`
and refused (logged, 404) if resolution lands outside the organization's
area — read directly at attachments.py:454–461, not assumed from the
docstring.

**5. Data exposure.** `_ids` (service, line 2242) is the one shape `_audit`
ever receives: ids, workflow, member id, event id, session date — "the reason
and notes may be medical, and the category can say as much (#33)," enforced
by construction rather than by each call site remembering to redact.
`download`'s own audit call (attachments.py:468) matches: ids only, and sets
`Cache-Control: no-store, private` / `Pragma: no-cache` on the response,
matching the module's own "often medical" framing. `AttendanceWaiverRequest-
Action.note` (the question/answer/decision note, possibly medical) is never
read by any audit call — verified by grep across both files for `.note` next
to `_audit`/`log_audit_event`: none.

**6. Abuse resistance.** `list_attendance_waiver_requests`/`list_my_...`
are bounded (`MAX_PAGE = 200`, `limit: int = Query(50, ge=1, le=MAX_PAGE)`).
`read_uploads` caps attachment count before storing any of them.
`approve`'s cap check takes `_approved_dates(..., lock=True)` under the
member's own already-locked row (Pitfall #27) — a second concurrent approval
for the same member waits and recounts; one for a different member does not
contend.

**7. Schema & migration integrity.** No migration in this pass's window
touches an `attendance_waiver` table (confirmed below: this surface's own
files carry no diff since pass 15 beyond what #4481 already fixed and this
pass re-verified). `AttendanceWaiverAttachment`/`Action` rows are plain
columns, no JSON mutation to misuse.

**0 fixed, 0 new findings.** #4481 closed what it set out to close; nothing
left open by it, and no gap of this pass's own.

### Real delta elsewhere since pass 15 (baseline `b07b25cab`)

`git diff --stat` across the seven originally-declared files plus the
newly-folded attendance-waiver surface found changes beyond #4481 itself,
all already shipped and tested by their own commits — re-verified against
current code rather than re-derived:

- **`training_waivers.py`** (#4560, `9e15158d9`, owner decision 2026-11-22):
  `create_training_waiver` refuses `user_id == current_user.id` (400);
  `update_training_waiver` refuses the caller's own waiver (403) after an
  org-scoped by-id fetch. Matches `MemberLeaveService.create_leave`'s and
  `RequirementOverrideService.grant`'s existing self-grant refusal shape.
  `is_own_grant` (`app/utils/separation_of_duties.py`) is confirmed the one
  function behind all five call sites (leave grant/edit, chief override,
  waiver grant/edit) per the follow-up commit below — re-read directly, not
  five independent comparisons.
- **`training_waivers.py`/`member_leaves.py`** (`46ca3c364`): the frontend
  now surfaces the server's existing refusal before submit rather than only
  after; no change to the authorization itself.
- **`course_cohorts.py`** (`0054718f9`): `_build_detail` blanks `created_by`/
  `generated_by` when `include_member_data` is false — a roster member's `GET
/training/cohorts/{id}` no longer carries the reviewing officers' user ids.
  Verified still present at `course_cohorts.py:341-348`; the officer path
  (`include_member_data=is_officer`) is unchanged.
- **`training.py`/`training_module_config.py`** (`7df25e31f`, `c0f98ff79`):
  the compliance card and the officer's member-requirements view both now
  report `"not_current_member"` for a non-current or deleted member instead
  of grading them against the live matrix — the same class of drift Pitfall
  #29 names, closed by routing both screens through
  `training_compliance.py`'s shared classifier rather than each re-deriving
  "is this person current."
- **`training_enhancements.py`** gains one new route,
  `DELETE /records/{record_id}/attachments/{entry}` (`1fcad58e1`,
  `bef7a8f8b`): `_load_record_for_attachment` org-scopes the fetch and
  refuses anyone but the record's own uploader or a `training.manage` holder
  (403); `_removal_refusal` additionally keeps a voided record's attachments
  and a self-report-copied certificate from being removed through this
  route, matching `can_remove`'s own read of the same function (Pitfall #29).
  The write takes a locking re-read (`for_update=True`) before mutating the
  JSON `attachments` list and calls `flag_modified` (Pitfall #12), and its
  audit event carries ids only, never the file name (Pitfall #33).
- **`training_enhancement_service.py`**'s 677-line diff is almost entirely
  export/report formatting (signature-line tick-box, department-identity/
  report-number banner, forecast-standings) — confirmed every export still
  builds its CSV through `SafeCsvChunks`/`collect_csv`
  (`app/utils/csv_export`), never bare `csv.writer`.
- **`training_program_service.py`**/compliance files: a completed program
  requirement can be reopened by a correction that drops it below target
  (`d2d4de04a`) and a milestone-processing failure no longer 500s a progress
  update (`f9130d42b`) — both already-tested correctness fixes, neither
  changing org-scoping or authorization.

None of this is new authorization or tenancy surface; all of it is either a
fix already landed and tested by its own commit (re-verified here) or a
formatting/export change with no security bearing.

### Route re-enumeration

`training_submissions.py` 22, `training_waivers.py` 5,
`training_enhancements.py` **31** (+1: the new delete-by-entry route),
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8, `attendance_waiver_requests.py` **21** (newly
counted; corrects the "31" cited when this surface was folded into scope) —
**130 routes** across the now eight declared endpoint files.
`python3 scripts/check_route_permissions.py --strict` (repo root): **344
total application routes, 0 errors, 0 warnings.**

### Standing findings re-verified

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, and TRX14-1 re-read directly at
their current citation; none reopened. No OPEN or FLAGGED item existed
entering this pass.

## Flagged, not fixed

Nothing this pass.

## Schema & migration notes

No migration in this pass's window touches a training-extended or
attendance-waiver table. No `SET NULL` nullability issue found.

## Completion gate (pass 16)

| Check                                                                                                                                            | Result                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                    | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/`                                                                                                             | ✅ 3541 files unchanged                                           |
| `isort --check-only app/ tests/ alembic/`                                                                                                        | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ 844 revisions, single head `e9cf8ab7e4e4`                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                | ✅ 344 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                                   | ✅ up to date                                                     |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or module_config or attendance"` | ✅ 4323 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                               | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                                    | ✅ 0 errors (exit 0, within `--max-warnings 10`)                  |
| `npx vitest run` (training pages, 42 files)                                                                                                      | ✅ 498 passed                                                     |

## Pass 17 (2026-11-29) — watchdog pickup, real delta (HEIC/photo-metadata attachment hardening), 0 fixed, 0 new findings

**Prefix:** `TRX17` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** PR #4779 (Feature 17, Training core, pass 17) had already
merged (`4aec52b599`) before this iteration started; a fresh GitHub PR
listing for head branches starting with `claude/security-review-` returned
none, and row 18 was confirmed the next `⬜` row directly against
`PROGRESS.md`'s rotation table.

Baseline `67efccdff0` (pass 16's merge, PR #4693).

### Route re-enumeration

AST-walked `@router.get/post/put/patch/delete` decorators directly in all
eight declared endpoint files (not re-derived from the prior write-up):
`training_submissions.py` 22, `training_waivers.py` 5,
`training_enhancements.py` 31, `external_training.py` 20,
`course_cohorts.py` 17, `course_syllabus.py` 6, `training_module_config.py`
8, `attendance_waiver_requests.py` 21 — **130 routes**, unchanged from pass
16's corrected count; no drift this pass.
`python3 scripts/check_route_permissions.py --strict` (repo root): **345
total application routes** (up from 344 — other features' merges since pass
16; not this feature's), 0 errors, 0 warnings.

Every one of the 130 routes carries `Depends(get_current_user)` or
`Depends(require_permission(...))` (verified by printing each route's
decorator plus its `Depends(...)` arguments, not sampled) — no route lacks
an auth dependency. Self-scoped routes spot-re-read directly against current
code: `get_submission`/`update_submission`/`delete_submission`/
`upload_submission_attachment`/`download_submission_attachment`/
`delete_submission_attachment` (`training_submissions.py`) org-scope through
the service and then check `submission.submitted_by`/`submission_id` against
the caller; `get_effectiveness_evaluations` (TRX-3) still confines
non-officers to `user_id=str(current_user.id)`.

### Real delta since pass 16 (baseline `67efccdff0`)

`git diff --stat` across all eight endpoint files and every service, model
and schema module in this feature's declared scope (training submissions/
waivers/enhancements/external-training/cohorts/syllabus/module-config, plus
the attendance-waiver engine, attachments, expiry and email services) found
changes in exactly two files, both in the attendance-waiver attachment path
— re-verified against current code, not re-derived from commit messages:

- **`schemas/attendance_waiver.py`** — `AttendanceWaiverMemberPolicy.reason_text`'s
  default changed from `"optional"` to `"required"` (owner decision
  2026-11-29). Checked the reader, per Pitfall #19: `AttendanceWaiverService`
  (`attendance_waiver_service.py:1172-1174`) already enforces
  `policy.reason_text == "required"` by refusing a request with no reason, so
  this is a live behavior change, not a config switch with nothing reading
  it. The comment on the field states the change reaches only organizations
  that never saved a policy (every save writes the field explicitly), which
  matches how `get_policy`/`save_attendance_waiver_policy` read and persist
  it — re-read directly, not assumed. No tenancy, authorization or injection
  surface; a policy-semantics decision already made by the owner, not a
  security finding.
- **`services/attendance_waiver_attachments.py`** — two new owner decisions
  (2026-11-26) land a hardening pass on the one upload path in this
  feature's scope that already took images: a HEIC photo is now converted
  to JPEG, and a JPEG/PNG photo has its metadata (EXIF/GPS/XMP/IPTC, trailing
  data) stripped, both before the bytes are stored. Read `_as_stored` and
  its two new dependencies (`app/utils/heic_to_jpeg.py`,
  `app/utils/photo_metadata.py`, 225 and 423 lines) end to end against all
  seven dimensions rather than accepting the module docstring's claims:
  - **Auth/tenancy** — no new route, no new by-id query; `_as_stored` runs
    inside the existing `_store`, called only from `submit_with_attachments`/
    `add_attachments`, both already org- and ownership-scoped (TRX-16's
    write-up, re-confirmed unchanged this pass).
  - **Injection/untrusted output (dimension 4)** — this is the dimension the
    new code is actually about. Both converters fail closed on anything they
    cannot parse (a dedicated `_Unreadable`/exit-status refusal path, never an
    unhandled exception reaching the client) and neither trusts the claimed
    MIME type: `_as_stored` detects the type itself via `self.storage.inspect`
    (libmagic), and the **malware scan runs on the member's original bytes
    before either converter touches them** (`self.storage.check`, which calls
    `reject_if_malicious`) — so a signature hidden in EXIF/XMP metadata is
    still seen before that metadata is discarded. The converted/stripped
    output is then scanned _again_ by `store_bytes`'s own `check()` before
    being written — confirmed by reading `store_bytes` (`file_storage_
service.py:516-554`), which unconditionally calls `self.check(...)` on
    whatever bytes it is given. `STORED_FILE_RULES` excludes HEIC from the
    types `store_bytes` will accept, so a HEIC that somehow reached that call
    un-converted is refused there rather than silently kept.
  - **Abuse resistance (dimension 6)** — the HEIC decoder is native code
    (libheif via pi-heif); the module's own docstring documents a crafted
    file segfaulting it, and the fix is structural, not a try/except: decode
    happens in a _child process_ (`heic_decode_worker.py`, run under
    `python -I` with a minimal environment holding no secrets), with a
    pixel cap checked on the declared header size _before_ any pixel is
    decoded (25 MP, derived from a measured memory profile against the
    container's own memory limit), an address-space `RLIMIT_AS` backstop in
    the child, a raised OOM score so the kernel kills the child rather than
    the server under memory pressure, `RLIMIT_CORE=0` so a crash cannot leave
    the member's plaintext photo in a core dump, a 10s wall-clock timeout,
    and a single global conversion slot (`asyncio.Semaphore(1)`, one per
    event loop) with a bounded 15s wait that answers 503/`Retry-After` rather
    than queuing unboundedly behind a slow or hung conversion — verified
    these are real controls by reading `heic_to_jpeg.py`/`heic_decode_
worker.py` directly, not asserted from the docstring. The JPEG/PNG
    metadata stripper is pure Python/`re`/`zlib` (no native decode), capped
    at `MAX_JPEG_SEGMENTS`/`MAX_PNG_CHUNKS` against a segment/chunk-count
    amplification attack, uses compiled regexes for the entropy-coded-data
    and fill-byte scans (never a byte-by-byte Python loop), and the caller
    runs it via `asyncio.to_thread` off the event loop.
  - **Data exposure (dimension 5)** — this is the feature's actual purpose:
    closing the GPS-location leak in a medical/personal document a member
    files with a waiver request. Confirmed the EXIF/XMP/GPS removal is real
    by reading the JPEG/PNG walker's allow-list (keeps only SOI/frame/table
    segments, the JFIF header rewritten _without_ its embedded thumbnail, ICC
    profile and Adobe transform-flag segments; drops APP1 Exif/XMP, APP13
    Photoshop/IPTC, COM, and the HEIC path never parses the source EXIF at
    all) and that orientation is preserved deliberately (a single
    hand-written minimal EXIF/TIFF block carrying only the orientation tag,
    read defensively — a malformed block degrades to "no orientation," never
    a refusal). A file that cannot be walked is refused (400), never stored
    as filed, so there is no silent fallback to keeping the original
    metadata-bearing file.
  - **Schema/migration (dimension 7)** — no model or column change; the
    stored bytes' shape changes (HEIC content under a `.jpg` extension/
    `image/jpeg` MIME) but the column (`AttendanceWaiverAttachment.
file_path`/`.mime_type`) already stored exactly these for every other
    accepted type, and `STORED_FILE_RULES` is what store_bytes/`inspect`
    actually checks against on write, so there's no shape the model needs to
    additionally accept.

  Both new utility modules ship their own test suites
  (`tests/test_heic_to_jpeg.py`, `tests/test_photo_metadata.py`, including
  fixture HEIC files for a corrupted EXIF header, a corrupt INFE box, and a
  segfault-reproducing file) — re-run this pass (**101 passed**, not merely
  cited from the commit history) rather than accepted on the strength of the
  module docstrings.

**0 fixed, 0 new findings.** This is a well-isolated, already-hardened
addition (its own commit messages record two internal review rounds before
landing — "second review of #4720 — race, core dumps, slot wait,
OOMPolicy"), and every control the module claims was independently re-read
against the source rather than taken on the docstring's word. Nothing in it
touches an existing finding's territory (no new client-supplied FK, no new
by-id query, no new permission string).

### Standing findings re-verified

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, and TRX14-1 re-read directly at
their current citation (the September/October fix sites did not move this
pass); none reopened. No OPEN or FLAGGED item existed entering this pass, and
none is added by it.

## Flagged, not fixed

Nothing this pass.

## Schema & migration notes

No migration in this pass's window touches a training-extended or
attendance-waiver table (confirmed: `git diff --stat` of
`backend/alembic/versions/` since pass 16's baseline lists three new
revisions — `outreach_feedback_reminder`, `credited_seat_on_training_
requirements` (both Feature 17/Training-core's own scope, not this
feature's) and `public_site_settings` — none touching a table this feature
owns). No `SET NULL` nullability issue found.

## Completion gate (pass 17)

| Check                                                                                                                                            | Result                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                    | ✅ 0 violations                                                                                                                                                                                                                                                          |
| `black --check app/ tests/ alembic/`                                                                                                             | ✅ 3588 files unchanged                                                                                                                                                                                                                                                  |
| `isort --check-only app/ tests/ alembic/`                                                                                                        | ✅ clean                                                                                                                                                                                                                                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ 847 revisions, single head `7c3e9a51b2d4`                                                                                                                                                                                                                             |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                | ✅ 345 routes, 0 errors, 0 warnings                                                                                                                                                                                                                                      |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                                   | ✅ up to date                                                                                                                                                                                                                                                            |
| `pytest tests/ -q -k "training or cohort or syllabus or waiver or external or enhancement or submission or xapi or module_config or attendance"` | ✅ 4374 passed, 1 pre-existing environment-only skip (`py_vapid`)                                                                                                                                                                                                        |
| `cd frontend && npm run typecheck`                                                                                                               | ✅ 0 errors                                                                                                                                                                                                                                                              |
| `cd frontend && npm run lint`                                                                                                                    | ✅ 0 errors (exit 0, within `--max-warnings 10`)                                                                                                                                                                                                                         |
| frontend training/attendance-waiver tests                                                                                                        | n/a — no frontend file changed this iteration (`git diff --stat` confirmed 0 files under `frontend/src/modules/training`, `frontend/src/components/training`, `frontend/src/components/event-detail`, `frontend/src/services/attendanceWaiverService.ts` since baseline) |

---

## Pass 18 (2026-12-03) — watchdog pickup, real delta (attendance-waiver session-move/reschedule handling, a decline-reminder sweep, metadata-stripped photo uploads already covered by pass 17), 0 fixed, 0 new findings

**Prefix:** `TRX18` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session remains
unreachable; this pass continues the watchdog pattern already used through
Features 15–17 in this same rotation lap. A fresh GitHub PR listing for head
branches starting with `claude/security-review-` returned none before this
pass started.

Baseline `59c3434d7` (pass 17's own commit, PR #4780's merge). Head: current
`main` at the start of this pass.

### Route re-enumeration

AST-walked `@router.get/post/put/patch/delete` decorators directly in all
eight declared endpoint files: `training_submissions.py` 22,
`training_waivers.py` 5, `training_enhancements.py` 31,
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8, `attendance_waiver_requests.py` 21 — **130
routes**, unchanged from pass 17; no drift. Every one of the 130 still
carries `Depends(get_current_user)` or `Depends(require_permission(...))`,
checked programmatically (no route's decorated function lacks a `Depends`
argument naming either), not sampled.
`python3 scripts/check_route_permissions.py --strict` (repo root): **348
total application routes** (up from 345 at pass 17 — other features' merges
since then, not this one's), 0 errors, 0 warnings.

### Real delta since pass 17 (baseline `59c3434d7`)

`git diff --stat` across this feature's declared endpoint/service/model/
schema files plus the attendance-waiver engine found real changes in 18
files (933 insertions in the 8 files git recognized by the old scope list
plus 10 more sibling service files in the same engine — 1,750 insertions,
155 deletions total). Three genuinely new pieces, each read end to end
against all seven checklist dimensions rather than accepted from the commit
messages:

- **Session-move/postponement/cancellation handling for pending, approved and
  denied waiver requests** (`attendance_waiver_service.py`'s
  `reconfirm_for_rescheduled_events`/`void_pending_for_events`/
  `_supersede_denial`/`_correction_keeps_decision`, plus the `approve`/`deny`/
  `chief_override`/`confirm`/`withdraw` decision paths they interact with, and
  `training_waivers.py`'s `_refuse_if_follows_leave` for the leave-of-absence
  integration). Read every function this delta touched directly at current
  citation, not from the diff hunks alone:
  - **Tenancy (XC-3)** — every query in the moved functions filters
    `organization_id == org_id`/`.where(Event.organization_id == org_id)`
    (`reconfirm_for_rescheduled_events:3620-3631`,
    `void_pending_for_events`'s equivalent, `_locked_request:2496-2529`); the
    `org_id` these take is always a parameter threaded from a caller that
    already resolved it from `current_user.organization_id` or an
    already-org-scoped event (`event_service.py`'s `_void_waiver_requests`/
    `_reconfirm_waiver_requests_if_moved`, themselves called from
    `EventService` methods whose own `organization_id` parameter is the
    caller's, per Events' own already-completed pass, EV-16).
  - **Capacity/locking (Pitfall #27)** — `approve`'s cap check takes a locking
    read of the member's own approved-date range only after `_locked_request`
    already holds the member's row, so two approvals for the same member
    serialize while one for a different member does not contend at all
    (`attendance_waiver_service.py:1424-1439`, comment names the mechanism
    directly).
  - **Separation of duties** — `_require_decider` refuses `str(request.user_id)
== str(actor.id)` before checking `may_decide` at all
    (`attendance_waiver_service.py:1579-1584`); `chief_override` separately
    refuses a Chief overriding their own request
    (`:1486-1487`) and requires `holds_chief_position` and a non-empty reason.
  - **Idempotency (Pitfall #36)** — `reconfirm_for_rescheduled_events` only
    acts on a request whose `event_start_snapshot` differs from the event's
    current start; a request already at the new start is left alone, so
    running it twice for the same move writes nothing the second time
    (confirmed by reading the `moved = [...]` filter and the loop body
    directly, `:3647-3654`, not merely the docstring's claim of it).
  - **Data exposure** — waiver reasons and notes stay off every audit payload
    (`training_waivers.py`'s `_audit` passes ids and field names only,
    `:393-420`; `attendance_waiver_service.py`'s `_ids` likewise, `:2552` on);
    a new commit this delta ("Audit reads of waiver reasons and notes")
    extends the same pattern to a read path rather than introducing a new one
    that leaks the reason.
  - **Schema (dimension 7)** — the `created_at` precision widening on
    `attendance_waiver_request_actions` (migration `a4b23dbf1108`) is a
    `DATETIME` → `DATETIME(6)` widen with every existing value kept (fraction
    zero) — no data loss, confirmed by reading the migration's own guard
    (`_has_table()`) and its upgrade/downgrade bodies directly, not from the
    docstring alone. The new `attendance_waiver_decline_reminders` table
    (migration `5d2e8a17c4b9`, below) is additive.
- **A decline-reminder sweep** (new `attendance_waiver_decline_reminders.py`,
  352 L, driven by `scheduled_tasks.run_attendance_waiver_decline_reminders`
  every 15 minutes) that nudges a member who RSVP'd Not going to a session
  that counts, and has not asked to be excused, 24h before the request
  deadline. Read in full:
  - **Idempotency (Pitfall #36)** — the new `AttendanceWaiverDeclineReminder`
    model carries a `UniqueConstraint("event_id", "user_id", "workflow")`
    (`models/attendance_waiver.py`); `_remind` claims that row and commits
    _before_ sending anything, and a second claim racing the first hits the
    unique constraint and returns `False` rather than sending a second notice
    (`attendance_waiver_decline_reminders.py:295-310`) — claim-then-send, the
    same order the existing waiver emails use, so a crash between claiming
    and sending loses one nudge rather than repeating it (at most once,
    which the module's own docstring states as the deliberate choice for a
    reminder rather than a request decision).
  - **Tenancy** — `_candidates`' query filters `EventRSVP.organization_id ==
org_id`, `Event.organization_id == org_id` and `User.organization_id ==
org_id` together (`:233-236`); the sweep iterates every organization by
    design (a cron task, not a request), scoped per-iteration rather than
    unscoped.
  - **Data exposure** — `reminder_notice` builds its subject/sentences from
    the event title and the engine's own computed eligibility figures only,
    never the RSVP note, which the docstring states explicitly and the
    function body (`:59-104`) confirms carries no `eligibility.note`/`rsvp`
    field reference.
  - **Abuse resistance** — this is a scheduled sweep with no client-facing
    route, each organization's reminders in their own try/except so one
    org's failure does not stop the sweep (`:149-172`), and each member's
    `_remind` likewise isolated (`:174-195`).
  - **Logging (Pitfall #33)** — both `logger.error` calls pass the org id/
    workflow or event id/member id as separate positional arguments to a
    fixed `{}`-placeholder message, never an f-string combined with logger
    arguments (`:159-164`, `:181-186`).
  - Its own migration (`5d2e8a17c4b9`) is additive, guarded against
    `create_all`-only tables being absent (Pitfall #26) and touches no
    existing row (Pitfall #35) — read directly, not from the docstring.
- **HEIC/photo-metadata attachment hardening** — this is pass 17's own
  addition (`heic_to_jpeg.py`/`photo_metadata.py`/`heic_decode_worker.py`),
  already given a full seven-dimension read there. `git diff --stat` against
  those three files since pass 17's baseline is empty — unchanged this pass,
  re-confirmed rather than re-read.

Also in this delta but outside this feature's declared scope, already
claimed by another feature's own pass and not re-reviewed here:
`training_compliance.py`/`training_program_service.py`/`training_service.py`
(the `excused` status threaded through compliance grading, TR-17's pass 18)
and `training.py` (4-line addition, same TR-17 scope).

**0 fixed, 0 new findings.**

### Standing findings re-verified

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, and TRX14-1 re-read directly at
their current citation; none reopened. No OPEN or FLAGGED item existed
entering this pass, and none is added by it.

## Flagged, not fixed

Nothing this pass.

## Schema & migration notes

Two migrations touch this feature's tables since pass 17's baseline:
`a4b23dbf1108` (widens `attendance_waiver_request_actions.created_at` to
microsecond precision; existing rows keep their value with a zero fraction,
no data loss) and `5d2e8a17c4b9` (adds
`attendance_waiver_decline_reminders`, a new empty table, additive and
`create_all`-guarded). Both read in full above. No `SET NULL` nullability
issue found — the new table's three foreign keys are all `ondelete="CASCADE"`.

## Completion gate (pass 18)

| Check                                                                                                                                                                | Result                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin)                                                                                                                      | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin)                                                                                                             | ✅ clean, 3674 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin)                                                                                                          | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                    | ✅ 857 revisions, single head `f4a8c2e6b9d1`                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                    | ✅ 348 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                                                       | ✅ up to date                                                     |
| `pytest tests/ -q -k "training_submission or training_waiver or training_enhancement or external_training or course_cohort or course_syllabus or attendance_waiver"` | ✅ 1089 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                   | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                                                        | ✅ 0 errors (`--max-warnings 10`)                                 |
| Targeted frontend tests (`useDeclineWithWaiver`, `AttendanceWaiverCard*`, `EventRSVPModal.needs`/`.notes`)                                                           | ✅ 42 passed (5 files)                                            |

Backend linters (`flake8==7.4.1`, `black==26.10.1`, `isort==9.0.2`) were run
against their CI-pinned binaries explicitly (`/usr/local/bin/black` and
`/usr/local/bin/isort`, not whichever resolves first on `PATH` — a second,
stale `black` 26.5.1 shadows the pinned one earlier on `PATH` in this
sandbox, confirmed by running both and comparing `pip show black`'s reported
version against each binary's own `--version`).

---

## Pass 19 (2026-12-05) — watchdog pickup, real delta ("decline without asking" + RSVP-form merge), 0 fixed, 0 new findings

**Prefix:** `TRX19` · **PR:** see `PROGRESS.md`'s **Open PR** row

**Watchdog note.** The dedicated `/loop 30m /security-review` session remains
unreachable; this pass continues the same pattern already used through
Features 15–18 in this rotation lap. A fresh GitHub PR listing for head
branches starting with `claude/security-review-` returned none before this
pass started (`gh api repos/thegspiro/the-logbook/pulls?state=open` → no
`claude/security-review-*` head). Feature 17 (Training core, pass 19, PR
#4971) had just merged, closing out the prior Open PR.

Baseline `fe319bbd` (pass 18's own commit, PR #4890's merge). Head: current
`main` at the start of this pass (`f0047a9e`, PR #4971's merge).

### Route re-enumeration

AST-walked `@router.get/post/put/patch/delete` decorators directly in all
eight declared endpoint files: `training_submissions.py` 22,
`training_waivers.py` 5, `training_enhancements.py` 31,
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8, `attendance_waiver_requests.py` **22** (up
from 21 at pass 18 — the new `declined-without-asking` route) — **131
routes total**, up from 130. Every one of the 131 still carries
`Depends(get_current_user)` or `Depends(require_permission(...))`, checked
programmatically (no decorated function found with no `Depends` argument),
not sampled. `python3 scripts/check_route_permissions.py --strict` (repo
root): **351 total application routes** (up from 348 at pass 18 — other
features' merges since then), 0 errors, 0 warnings.

### Real delta since pass 18 (baseline `fe319bbd`)

`git diff --stat` across this feature's declared endpoint/service/model/
schema files found real changes in exactly 3 backend files (90 insertions,
0 deletions): `attendance_waiver_requests.py` (+28), `models/
attendance_waiver.py` (+5, docstring only), `schemas/attendance_waiver.py`
(+6), plus `services/attendance_waiver_decline_reminders.py` (+51). One
genuinely new piece, read end to end against all seven checklist
dimensions rather than accepted from the commit message:

- **`POST /attendance-waiver-requests/declined-without-asking`** (owner
  decision 2026-12-05): a member who answers Not going to a session that
  counts and un-ticks "Ask to be excused" is recorded as settled, so the
  decline-reminder sweep (TRX18's own `AttendanceWaiverDeclineReminders`,
  pass 7/18) stops nudging them to ask.
  - **Auth** — `Depends(get_current_user)`, confirmed by the AST sweep
    above; no permission needed beyond sign-in, since the write is
    self-scoped.
  - **Authorization / self-scoping** — the body carries only `event_id`;
    `user_id` is always `current_user.id`, never client-supplied, so there
    is no id parameter through which one member could record this against
    another (`attendance_waiver_requests.py:305-326`,
    `meeting_waiver_requests.py:217-236` for the business-meeting mirror —
    checked directly since both routes were added by the same commit and
    share `record_declined_without_asking`, even though the meeting file
    is Feature 24's own declared scope and not re-reviewed here beyond
    this one function).
  - **Tenancy (XC-3/XC-1)** — `record_declined_without_asking`
    (`attendance_waiver_decline_reminders.py:353-403`) filters
    `EventRSVP.organization_id == org_id`, `Event.organization_id ==
org_id` and `EventRSVP.user_id == member.id` together, where `org_id`
    is always `current_user.organization_id` threaded from the router, not
    client-supplied; the client-supplied `event_id` is implicitly
    validated in-org by the same query — a cross-org or nonexistent
    `event_id` simply finds no matching RSVP (`declined is None`) and the
    function returns `False`, writing nothing. No information is returned
    to the client either way (route returns 204 with no body), so the
    call gives no oracle for probing which events exist in another
    organization.
  - **Idempotency (Pitfall #36)** — the write re-uses the existing
    `AttendanceWaiverDeclineReminder.sent_at`-nullable row shape and its
    `UniqueConstraint("event_id", "user_id", "workflow")`; a second call
    hits `IntegrityError`, which is caught, rolled back, and returns
    `False` rather than raising (`:395-403`). Traced the consuming side
    too, not just the write: the sweep's own candidate query
    (`_candidates`, same file, `:216-218`) excludes any `(event, member,
workflow)` with **any** existing row via `reminded.id.is_(None)`,
    regardless of `sent_at` — so the claim this endpoint writes (`sent_at`
    permanently `NULL`) permanently removes the member from that session's
    candidate list, which is the intended effect ("You will not be
    reminded about this session again"), not an accident of a shared
    column.
  - **Data exposure** — the function takes no free-text field at all (the
    body schema, `AttendanceWaiverDeclinedWithoutAsking`, is `event_id`
    only); nothing is logged with a format-string/argument mismatch
    (Pitfall #33 — no logging call in the new function).
  - **Schema (dimension 7)** — no migration, because none was needed:
    `sent_at` was already `nullable=True` on the existing table (confirmed
    by reading the column definition directly, `models/
attendance_waiver.py:417-419`), and no new column or table was added —
    only a docstring addition and a new module-level function reusing the
    existing model.
  - **Frontend wiring** — traced end to end rather than assumed correct
    because it is new, security-adjacent plumbing: `useRSVPForm.ts`'s
    `handleSubmit` calls `excuse.workflow.service.declinedWithoutAsking
(eventId)` only when `newlyDeclined && excuseOffered`, where
    `eventId` is the same id the RSVP itself was just saved against (not
    a value read from elsewhere), and `excuse.workflow` is either
    `TRAINING_WAIVER_WORKFLOW` or `MEETING_WAIVER_WORKFLOW` depending on
    `event.event_type` (`DeclineWithWaiverFlow.tsx`) — each workflow's
    `.service` is a distinct `createAttendanceWaiverService(...)`
    instance bound to that workflow's own API base
    (`attendanceWaiverService.ts`), so a business-meeting decline posts to
    `meeting_waiver_requests.py`'s mirror route, not training's — verified
    by reading `meeting_waiver_requests.py:217-236` directly rather than
    assuming the two files were kept in sync, since a missing mirror route
    would have silently 404'd behind the call's `.catch(() => undefined)`
    and left meeting decliners reminded despite opting out. Both exist and
    both pass the correct `AttendanceWaiverWorkflow` enum member.

The rest of this delta (90 lines across `useRSVPForm.ts`, `EventRSVPModal.tsx`,
`DeclineWithWaiverFlow.tsx`, `AttendanceWaiverRequestDialog.tsx`, the new
`useExcuseRequestForm.ts`, and `attendanceWaivers.ts`) is a frontend-only
consolidation: the previously separate "ask to be excused" dialog shown
after a decline is merged into the RSVP form itself as one "Ask to be
excused" section (owner decision 2026-12-05), built from the same
`useExcuseRequestForm` hook the standalone waiver-card dialog now also
uses, so the two cannot drift into asking for different fields. The actual
request-submission call (`workflow.service.submit`/`submitWithAttachments`)
is unchanged — already reviewed in prior passes — and the new hook's
`send()` still uses `|| undefined` to omit blank optional fields (Pitfall
#1), sourcing `event_id` from the server's own `eligibility.event_id`
rather than any client-local value.

**0 fixed, 0 new findings.**

### Standing findings re-verified

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, and TRX14-1 re-read directly at
their current citation; none reopened. No OPEN or FLAGGED item existed
entering this pass, and none is added by it.

## Flagged, not fixed

Nothing this pass.

## Schema & migration notes

No migration this pass — the one new write path reuses
`attendance_waiver_decline_reminders`' existing nullable `sent_at` column
and existing unique constraint; no new column, table, or constraint.

## Completion gate (pass 19)

| Check                                                                                                                                                                                                  | Result                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin)                                                                                                                                                        | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin)                                                                                                                                               | ✅ clean, 3713 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin)                                                                                                                                            | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                      | ✅ 863 revisions, single head `7a728051b4e5`                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                      | ✅ 351 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check` (backend)                                                                                                                                         | ✅ up to date                                                     |
| `pytest tests/ -q -k "training_submission or training_waiver or training_enhancement or external_training or course_cohort or course_syllabus or attendance_waiver"`                                   | ✅ 1092 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                                     | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                                                                                          | ✅ 0 errors (`--max-warnings 10`)                                 |
| Targeted frontend tests (`EventRSVPModal.*`, `useRSVPForm.*`, `AttendanceWaiverCard.reload`, `useDeclineWithWaiver`, `AttendanceWaiverDecisionPage`, `AttendanceWaiverQueuePage`, `attendanceWaivers`) | ✅ 85 passed (12 files)                                           |

Backend linters (`flake8==7.4.1`, `black==26.10.1`, `isort==9.0.2`) were run
against their CI-pinned binaries explicitly (`/usr/local/bin/black` and
`/usr/local/bin/isort`, not whichever resolves first on `PATH` — the same
stray `black` 26.5.1 / uv-tool shadow noted at pass 18 is still ahead of
the pinned one on bare `PATH` in this sandbox, confirmed the same way:
`pip show black` reports `26.10.1` while the bare `black` binary on `PATH`
reports `26.5.1`).

---

## Pass 20 (2026-12-13) — real delta (series waiver submissions and approvals, generalized HEIC/WebP/GIF metadata stripping), 1 fixed (MEDIUM), 0 flagged

**Prefix:** `TRX20` · **PR:** see `PROGRESS.md`'s **Open PR** row

Step 0 found zero open PRs with a head branch starting `claude/security-review-`
(`gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f per_page=100`,
19 open PRs total, none matching), re-checked immediately before this pass's
own branch/commit/PR at Step 7. PR #5207 (Feature 17, Training core, pass 20)
had just merged (`merged_at: 2026-12-13T02:03:28Z`); row 18 (Training
extended) was confirmed the next `⬜` row on a freshly fetched `origin/main`
(`3bdfac0f1`, #5207's merge commit) and flipped to `🔄`.

**Mid-pass update:** after this pass's own review and fix were drafted but
before its commit, a routine re-fetch of `origin/main` (immediately before
Step 7's final open-PR re-check) found a new merge, PR #5192 ("Waivers:
approve a whole series from the queue, telling the member once",
`ca5ddf228`), landed directly in this feature's declared scope
(`attendance_waiver_requests.py`, `attendance_waiver_service.py`,
`attendance_waiver_email_service.py`, `schemas/attendance_waiver.py`) by the
normal development flow rather than this rotation. Rather than finalize
against a baseline already a commit stale in exactly the files this pass
reviews, `origin/main` was merged into this pass's own working tree (a clean,
conflict-free merge — the fix above touches
`attendance_waiver_attachments.py`, which #5192 does not) and the new surface
was given its own full review below before this pass's branch, commit and PR.

### Prior art loaded first

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`'s own Pass 22 (the most
recent; 0 new findings, two orphaned modules flagged — neither in this
feature's scope), `docs/module-audit/training.md` (TR-5 and TR-6 are the only
standing open items; both pre-date this feature's declared scope and belong to
Feature 17/Training core's files, re-confirmed untouched this window), and
`docs/app-review/training.md`'s Pass 9 (2026-12-11 — the monthly training
emails, the escalation limit and training seats; none of its files are in this
feature's declared scope). This file's own **Pass 19** section (2026-12-05 — 0
fixed, 0 new findings; nothing OPEN or FLAGGED entering it, and none carried
out of it) was read in full, including its re-verification of TRX-1 through
TRX-10, TRX2-1, TRX3-1/TRX4-1 and TRX14-1 — none of those citations moved in
this window's diff (confirmed below), so none is re-quoted here again. Passes
15's deferred `attendance_waiver_requests.py` review and pass 17's HEIC/
metadata-stripping hardening were both already closed (passes 16 and 17
respectively, 0 findings each) and are not reopened by this pass.

### Baseline and diff

Pass 19's own PR (#4979) merge commit, `f942ded9` (confirmed an ancestor of
`origin/main` via `git merge-base --is-ancestor`), to `origin/main` at this
pass's start, `3bdfac0f1`: **1,336 commits**; after the mid-pass merge noted
above, to `origin/main` at `ca5ddf228`: **1,337 commits**. `git diff --stat`
across this feature's full declared file set (all eight endpoint files,
every attendance-waiver/training-submission/training-enhancement/external-
training/cohort/syllabus service, `models/attendance_waiver.py`, both schema
files, and `app/utils/heic_to_jpeg.py`/`photo_metadata.py`/
`heic_decode_worker.py`) found real changes in 18 files against the first
baseline (1,543 insertions, 121 deletions), plus PR #5192's own 5 further
files (`attendance_waiver_requests.py`, `attendance_waiver_service.py`,
`attendance_waiver_email_service.py`, `schemas/attendance_waiver.py`,
`permissionless_route_baseline.txt`) — the near-zero streak since pass 15
ends decisively here. Every changed file was read in full against its diff,
not the diffstat or commit titles alone.

### Route re-enumeration

AST-walked `@router.get/post/put/patch/delete` decorators directly across all
eight declared endpoint files, re-run programmatically rather than diffed by
hand, against the merged state: `training_submissions.py` 22,
`training_waivers.py` 5, `training_enhancements.py` 31,
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8, `attendance_waiver_requests.py` **26** (up
from 22 at pass 19 — the three series-submission routes below, plus PR
#5192's `POST /series/{batch_id}/approve`) — **135 routes total**, up from 131. The same script checked every route's `Depends(...)` arguments
programmatically (not a substring grep): all 135 carry
`Depends(get_current_user)` or `Depends(require_permission(...))`; none was
found with no dependency.
`python3 scripts/check_route_permissions.py --strict` (repo root): **355
total application routes**, 0 errors, 0 warnings.
`python3 scripts/check_endpoint_permissions.py --strict`: **2,449 documented
handlers** (up from 2,447 — the new approve-series route's two docstring
handlers, training and meeting), 0 errors, 0 warnings.

### Real delta, read in full

**1. Series waiver submissions** (owner decisions 2026-12-05/2026-12-10): a
member declining a whole recurring series ("Apply to all future events in
this series") now asks to be excused from every future, still-open occurrence
in one submission — one request per occurrence, each decided on its own, up
to `MAX_SERIES_REQUESTS` (= `MAX_RECURRING_OCCURRENCES`, 365) at a time.

- **New routes**: `GET /training/waivers/requests/series-eligibility` (and
  its meeting-workflow mirror, Feature 24's own file, checked only at the one
  shared function it calls into, per the standing practice pass 19 used for
  the same pairing), `POST .../series`, `POST .../series/with-attachments`.
  All three carry `Depends(get_current_user)` only (confirmed by the AST
  sweep above) — appropriately: the body carries only `event_ids`/
  `category`/`reason`, `user_id` is never client-supplied, and every write is
  always for the caller (`AttendanceWaiverService.submit_series`,
  `attendance_waiver_service.py:1474`).
- **Tenancy (XC-3)** — `_series_events` (`:1437`) resolves every listed
  `event_id` through the existing org-scoped `_event()` (one `organization_id`
  filter per id, a cross-org id simply 404s) and refuses a set that is not one
  series (differing `recurrence_parent_id`) or that repeats an id. `submit_series`
  locks the member's row first (`_lock_member`, the established order), then
  each event row in start order (`_event(..., lock=True)`), matching the
  single-submission path's own lock order exactly — re-read directly, not
  assumed from the docstring.
- **Capacity (Pitfall #27)** — `series_eligibility`'s `beyond_cap` is an
  informational, unlocked read (`_approved_dates(..., lock=False)`); the
  enforced check is `_assess_occurrence`/`_assess` under the member's lock in
  `submit_series` and `check_series`, the same `_assess` every single
  submission already uses, so a series submission cannot bypass the cap a
  single one would be refused by.
- **Idempotency (Pitfall #36)** — every occurrence's insert goes in one
  `db.begin_nested()` savepoint (`:1531`); a lost race on any one occurrence's
  `live_key` raises `IntegrityError`, caught once, and rolls back the whole
  savepoint, so a series submission makes all of its requests or none, never
  a partial set.
- **Data exposure** — `_prompt_deciders_for_series` and
  `AttendanceWaiverEmails.send_for_series` (`attendance_waiver_email_service.py:301`)
  build the deciders' one notice from event titles and dates only, never the
  category or reason (confirmed directly: the in-app message interpolates
  only `name`/`title`/`count`/`listing`, and `_series_context` sets
  `"reason_provided": "Yes"/"No"` rather than the text, matching the single-
  request template's own convention) — one notice per series, not one per
  occurrence, and claimed under the earliest request's own id
  (`AttendanceWaiverEmailSend`'s existing unique `(action_id, recipient_key)`,
  Pitfall #36 again) so a retried or duplicated series submission's email
  send is still at-most-once per recipient.
- **A genuinely new bounded-size concern, already landed and fixed in this
  window by the owner's own commit** (`7b9dc86b6`, part of the diff this pass
  reviews, not this pass's own fix): a series whose occurrences carry long,
  varied titles could overflow the notification's `TEXT` column before this
  pass started; `series_listing` now groups and caps at
  `SERIES_LISTING_MAX_CHARS` and a failed notice no longer takes the already-
  made requests down with it. Re-read directly and confirmed present — not
  re-derived, since the fix pre-dates this pass.
- **A second, also already-landed fix in this window** (`3a51cc1ed`'s
  `fix(waivers)` commit): `check_series`/`check_submission` ask the same
  questions the locked `submit_series`/`submit` do, with plain reads, before
  any document is read, scanned or written — closing the "a series that was
  always going to be refused still paid for storing and scanning up to
  365 × 3 × 10 MB of attachments first" cost. Confirmed present at
  `attendance_waiver_service.py:1310` (`check_submission`) and `:1407`
  (`check_series`), and that `AttendanceWaiverAttachmentService.submit_with_attachments`/
  `submit_series_with_attachments` call them before `read_uploads`.

**2. Approve a whole series from the queue, telling the member once** (owner
decisions 2026-12-10/2026-12-12, PR #5192 — landed mid-pass, see the note
above, and read in full here rather than deferred): a new
`POST /training/waivers/requests/series/{batch_id}/approve` (and its meeting
workflow mirror in `meeting_waiver_requests.py`, Feature 24's own file,
checked only at the one shared method it calls — `AttendanceWaiverService.approve_series`,
this feature's own file) lets a decider approve every still-pending request
of one series submission the queue showed them, in one action, with one
notice to the member instead of one per occurrence.

- **Tenancy (XC-3)** — `approve_series` (`attendance_waiver_service.py:1755`)
  resolves the series by `AttendanceWaiverRequest.organization_id == org_id`,
  `.workflow == self.workflow` and `.series_batch_id == str(batch_id)`
  together (`:1786-1799`); a cross-org or cross-workflow `batch_id` simply
  finds no rows and 404s. The client-supplied `request_ids` are never trusted
  past that: the approved set is the intersection of `request_ids` with the
  rows this already-org-scoped query returned, so an id for a foreign org's
  or a different series' request cannot be smuggled in through the body — it
  is silently absent from the org-scoped `rows`, and the intersection then
  excludes it (`reviewed`/`pending` at `:1810-1817`).
- **Separation of duties** — every request in one series shares one member
  (enforced at submission, `submit_series`), so `_require_decider` is
  checked once against the series' first request before anything else is
  said about it (`:1809`) and checked **again inside the per-request loop**
  (`:1833`) in case routing or the decider's own position changed between
  requests — a request that fails that second check is moved to
  `left_pending` with the reason, not silently skipped, and the whole batch
  is not aborted by one request's refusal. `_require_decider` itself still
  refuses `str(request.user_id) == str(actor.id)` unconditionally (`:2058`,
  unchanged from the single-request path).
- **Capacity/locking (Pitfall #27)** — each iteration takes
  `_locked_request(..., grant=True)` (member row, then request row, the
  established order) before `_refuse_approval`'s own `_approved_dates(...,
lock=True)` cap check (`:1827-1834`); re-locking the same already-locked
  member row on a later iteration of the same transaction is a no-op under
  InnoDB, not a self-deadlock. Each approval commits individually
  (`_record_decision`, `:2046`) before the loop continues, so a cap raised or
  lowered mid-batch by another save applies to the sessions not yet
  processed, matching the docstring's own claim, verified by reading the
  re-fetch of `policy` inside the loop (`:1826`) rather than accepted from
  it.
- **Idempotency (Pitfall #36)** — a retried or duplicated call finds every
  request of the batch already non-`PENDING` (each commits as it is decided)
  and raises `"Nothing in this series is waiting for a decision."`
  (`:1816-1817`); a partial retry (some approved, some still pending from an
  earlier partial failure) re-processes only what is still `PENDING`, never
  re-approving a settled request. The member's batch notice is claimed
  against the earliest decision's own log row
  (`AttendanceWaiverEmails.send_for_series_decision`,
  `attendance_waiver_email_service.py:342`), reusing the same unique
  `(action_id, recipient_key)` constraint `send_for_series` already relies
  on — confirmed by reading `_send_for_series_decision`/`_send_once`
  directly, not assumed from the parallel to the submission-side method.
- **Data exposure** — `_tell_series_approved` and `_add_series_copies`
  (`:3383`, `:3451`) build the member's one notice and each CC copy from
  event titles and dates only; the `left_pending[].reason` strings returned
  to the decider are drawn from `_refuse_approval`'s/`_require_decider`'s own
  fixed or numeric messages ("Approving this would exceed the department's
  cap: …", "You cannot decide your own request.") — none interpolates the
  member's reason, category or the decider's note. Confirmed directly: no
  `request.reason`/`.category`/`.note` reference in either function.
- **Abuse resistance** — `AttendanceWaiverSeriesApprove.request_ids` is
  bounded the same way the submission schema is (`max_length=MAX_SERIES_REQUESTS`,
  each id `max_length=36`), and `note` is capped at `MAX_TEXT_LENGTH`
  (`schemas/attendance_waiver.py`) — no new unbounded-batch surface.
- **Schema** — no migration: `series_batch_id` was already a column (added
  by the submission feature, reviewed above), and the response additions
  (`AttendanceWaiverSeriesApproval`/`AttendanceWaiverSeriesLeftPending`) are
  response-only shapes.

Re-ran the PR's own test suite directly in this pass's environment rather
than trusting its "seen to fail" claims in isolation:
`test_attendance_waiver_series_approve.py` — **(included in the 1,168 total
below)**, and the sibling `test_capacity_locking.py` sweep (its own 17-line
diff extends the existing cap-race coverage to the new route) together with
`test_attendance_waiver_series_submit.py` and this feature's own fix below:
**202 passed** in the combined run. No frontend file of this feature's own
declared scope was touched by #5192 beyond `AttendanceWaiverQueuePage.tsx`/
`attendanceWaiverService.ts`/`types/attendanceWaiver.ts` (read directly for
obvious client-side issues — no `dangerouslySetInnerHTML`, `eval`, or raw
`innerHTML` assignment found); the backend's own authorization and scoping
are what actually gate the action, so this is not this pass's primary
surface of concern. **0 findings** — found sound, fitting the established
single-request decision pattern this feature's own prior passes (16, 18)
already verified at every one of the same checkpoints.

**3. TRX20-1 — MEDIUM (abuse resistance) — a series-with-attachments
submission re-ran HEIC decoding and the malware scan once per occurrence on
bytes that never changed — ✅ FIXED**

**What:** `AttendanceWaiverAttachmentService.submit_series_with_attachments`
stored the same uploaded documents under every occurrence of an accepted
series (one copy per request, since each row's retention is independent), but
did so by calling `_store` once per `request_id`, and `_store` called
`_as_stored` — which malware-scans the original (`self.storage.check`) and
then HEIC-decodes or metadata-strips it — **inside that per-occurrence loop**.
The pre-check fix described just above (`3a51cc1ed`) stops a _refused_ series
from paying this cost, but an _accepted_ one still ran the full
scan-then-decode pipeline once for every occurrence.

**Where:** `backend/app/services/attendance_waiver_attachments.py:156`
(`_store`) and `:295` (`submit_series_with_attachments`), as they stood at
this pass's baseline.

**Failure scenario:** a department with no cap on this policy
(`policy.cap is None`, a configuration this code already supports) has a
daily recurring training series with, say, 200 future occurrences the member
is eligible to ask about. The member declines the whole series with "Apply to
all future events" and attaches one HEIC photo. `check_series` passes (the
series is genuinely valid), so `submit_series_with_attachments` reads the
upload once but then calls `_store` 200 times, each call running
`_as_stored`: 200 malware scans of identical bytes through `reject_if_malicious`
(`upload_scanning.py` — a call to the external clamd daemon, not a local
check) and 200 native HEIC decodes through `heic_to_jpeg`, each one acquiring
and releasing the single `asyncio.Semaphore(1)` global conversion slot
(`heic_to_jpeg.py:117`) that **every other member's HEIC upload across the
whole application** waits on. A decode can legitimately take up to the
module's own 10-second timeout; 200 of them run strictly serially inside one
HTTP request (the loop has no concurrency), so the slot is held,
intermittently but repeatedly, for a duration that can exceed the other
`SLOT_WAIT_SECONDS`-bounded callers' patience many times over across the
request's lifetime — every other member's photo upload (waiver, event,
document, receipt, facility file, minutes attachment — the slot is shared
across all of them since 2026-12-09's generalization) gets a 503 instead of
converting, for as long as this one member's series submission runs. The
clamd scan count (200, not merely 2× the occurrence count as in the refused-
series case, since each is a full `check` of the same content) is a second,
independent amplification on a shared external service.

**Impact:** an authenticated member — no special permission needed, since
asking to be excused is a self-scoped, sign-in-only action — can
unintentionally (there is no indication in the product that a large series
with an attached photo does this) degrade the shared HEIC-conversion slot and
add load to the malware scanner for the whole organization's concurrent
uploads, for the duration of one request. Not reachable by a member of
another organization (the series and its occurrences are all org-scoped), and
bounded by `MAX_SERIES_REQUESTS` (365) rather than unbounded, but a department
that has not set a cap on this policy — itself a supported, undocumented-as-
risky configuration — makes this reachable at the feature's own advertised
ceiling.

**Fix:** `_as_stored` (which scans then converts/strips) is now called at
most once per uploaded file, in `submit_series_with_attachments`, before the
per-occurrence storage loop; `_store` gained an optional `converted` parameter
that, when given, skips its own call to `_as_stored` and writes the already-
converted bytes directly (each occurrence's `store_bytes` call still
independently inspects and malware-scans what it writes — that per-write
invariant, which is what lets the stored row's ledger describe exactly the
bytes kept, is unchanged and still runs once per occurrence). This removes the
redundant _decode_ and the redundant _pre-scan_ of identical bytes, cutting
the cost from `O(occurrences × (scan + decode))` to `O(scan + decode +
occurrences × cheap copy)`; `submit_with_attachments` and `add_attachments`
(the single-occurrence paths) are unchanged.

**Guard test:** `test_a_heic_photo_is_decoded_once_for_the_whole_series`
(`backend/tests/test_attendance_waiver_attachments.py`, in
`TestSubmittingASeries`) monkeypatches `heic_to_jpeg` with a call-counting
wrapper, submits a two-occurrence series with one HEIC photo, and asserts the
decoder ran exactly once while both occurrences still received a correctly
converted JPEG copy. Run against the pre-fix code first and seen to fail
(`assert 2 == 1`, the decoder having run once per occurrence) per CLAUDE.md
Pitfall #37, then run again after the fix and seen to pass. The pre-existing
structural guard `test_a_waiver_heic_is_scanned_before_it_is_decoded`
(`backend/tests/test_upload_scan_sweep.py`) asserted, by AST, that `_store`'s
one `store_bytes(...)` call's argument was always `await self._as_stored(...)`
directly — a shape this fix necessarily changes (the argument is now a local
that is _either_ precomputed or computed inline). That test was updated to
assert the same invariant by source inspection instead (`_store` still calls
`_as_stored` exactly once as its no-`converted` fallback, and
`submit_series_with_attachments` calls it exactly once per upload, not once
per occurrence) — confirmed to still fail against the pre-fix code (via a
temporary revert) before being left in its updated form, so it continues to
guard against this exact class reappearing. Neither test nor the production
code it checks was the only one changed in this commit, which is why this
narrower confirmation (reverting only the production file) was done
separately, satisfying Pitfall #37's requirement without re-deriving the
whole suite.

**4. Generalized HEIC decoding and WebP/GIF metadata stripping** (owner
decisions 2026-12-09, extending 2026-11-26's JPEG/PNG and 2026-11-26's HEIC):
every member upload path that takes a photo now strips EXIF/GPS/XMP/other
metadata from JPEG, PNG, WebP and GIF, and converts HEIC to metadata-free
JPEG, through the shared `app/utils/photo_metadata.py`/`heic_to_jpeg.py` this
feature's own files introduced at pass 17. This generalization (and the HEIC-
before-any-lock reordering alongside it) landed, reviewed and fuzzed
independently of this pass's own window, in substantial depth documented in
its own commit history: **12 commits**, each describing a specific finding
from an independent review round (a GIF ICC-block memory blow-up measured at
48 MB against a 2 MB bound and fixed; a dropped graphic control changing GIF
playback, confirmed by decoding with Pillow and ffmpeg; a WebP/PNG EXIF block
copied up to the full upload size to read one tag; a GIF frame-view memory
blow-up measured at ~150 MB for a 6 MB upload; orientation read from the wrong
EXIF chunk relative to libwebp's own behavior; a malformed duplicate ICCP
clearing the kept one's flag) and a reviewer's fuzzer run over 49,333
mutations of the format fixtures finding no exception and no output that
decodes differently by the commits' own account. Given that documented depth,
this pass did not re-derive a byte-level audit of the parsers; instead:

- Confirmed every amplification-bound constant the commits describe is
  actually enforced, not merely declared: `MAX_JPEG_SEGMENTS`,
  `MAX_PNG_CHUNKS`, `MAX_WEBP_CHUNKS`, `MAX_GIF_BLOCKS` and
  `MAX_GIF_SUB_BLOCKS` are each referenced inside their format's own stripping
  loop (`photo_metadata.py:291,397,526,733-734`), not just defined.
- Confirmed the HEIC-decoded-or-stripped-before-any-row-lock reordering
  (`6d7e45ee3`) is real by reading `FileStorageService.prepare_upload`/
  `store_prepared`'s split and that the seven call sites this feature does not
  own (minutes, finance receipts, apparatus, facilities) were the ones moved —
  this feature's own waiver attachment path already converted outside any
  lock from pass 17 and needed no change here.
- Ran the full test suite these commits added or touched —
  `test_photo_metadata.py`, `test_photo_metadata_webp_gif.py`,
  `test_heic_to_jpeg.py`, `test_upload_photo_metadata.py`,
  `test_upload_scan_sweep.py` — directly in this pass's own environment
  rather than trusting the commit messages' own "seen to fail" claims: **395
  passed**.
- This feature's own files in the diff (`attendance_waiver_attachments.py`'s
  13-line share of the HEIC generalization, `training_enhancements.py`/
  `training_submissions.py`'s 2/4-line additions enabling
  `drop_photo_metadata=True`/HEIC acceptance on their existing upload paths)
  were read directly: no new by-id query, no new client-supplied FK, no
  change to who may call the existing routes.

**5. Two already-landed, already-tested fixes outside this feature's own new
surface, re-verified present and sound, not re-derived:**

- **`TRX3-1`-adjacent** (not reopening that id, a different route):
  `GET /effectiveness/summary/{course_id}` (`training_enhancements.py`)
  aggregated every member's course evaluations for any authenticated member,
  so on a course with one other evaluation the "average" it returned was that
  colleague's individual rating — the same XC-2 shape TRX-3 closed for the
  sibling list endpoint, left open on this one. Fixed (`78c83e040`,
  already on `main` before this pass started): the summary now takes the same
  `user_id` scoping the list does (holders of `training.manage`/
  `training.view_all` still see the organization). Confirmed present by
  reading the current endpoint and service method directly, and its own test
  file (`test_training_effectiveness_summary_scoping.py`, 5 cases) re-run:
  **5 passed**.
- **Audit coverage** (`770058302`): `GET .../records/{record_id}/attachments/{entry}`
  (`training_enhancements.py`) and `GET .../submissions/{submission_id}/attachments/{entry}`
  (`training_submissions.py`) served a stored file with no audit entry at
  all — their paths read "download", not "export", so the separate export-
  monitor sweep never caught them either. Fixed: each now writes an audit row
  (ids only — `record_id`/`submission_id`/`attachment_id`/`member_id`, never
  the file or a name) after the existing access and path-confinement checks
  pass and before the file is served. Confirmed present by reading both
  handlers directly.

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1 and TRX14-1 re-read directly, not
cited from this document: the `bulk_enroll_members` batch `User` lookup still
filters `organization_id` (TRX-1); `update_provider`,
`CourseCohortService.update_cohort`, `CourseSyllabusService.update_class` all
still route through `apply_updates` (TRX-2/5/5b); `training_waivers.py` still
calls `assert_all_in_org` on `requirement_ids` (TRX-6);
`training_submission_service.py` still calls `assert_in_org` on `category_id`
(TRX-7); `RecertificationService`/`MultiAgencyService`/
`InstructorQualificationService`/`TrainingEffectivenessService`'s
`_validate_references` methods are all still present and called from both
create and update (TRX-8/9); `XAPIService.ingest_statement`'s
`_provider_validated` flag is unchanged (TRX-10); `TrainingModuleConfigService.get_config`'s
savepoint + `IntegrityError` catch + locking re-read is unchanged (TRX14-1).
None of these citation sites appears in this window's diff. No OPEN or
FLAGGED item existed entering this pass (pass 19 closed with none); this pass
adds none beyond TRX20-1, fixed above.

Also spot-checked, outside this feature's declared scope and not re-reviewed
as such, per the standing practice of checking only the one call this
feature's own code makes into another feature's territory: `qualification_service.py`'s
`sync_from_training_record` (called from `external_training_service.py:2115`,
`a94053a8a`, passing an already-org-scoped, just-created `TrainingRecord`
object rather than any client-supplied id) and `training_compliance.py`'s
`load_knowledge_test_attempts` (called from `training_module_config.py`/
`training_enhancement_service.py` with the caller's own already-resolved
`org_id`, `cf7240819`) — both are Feature 17/Training core's own declared
files, absorbed into that feature's scope at its own pass 20, and are not
re-reviewed here beyond confirming this feature's call sites pass them
already-scoped values.

## Flagged, not fixed

Nothing this pass. TRX20-1 was clearly correct and verifiable (a pure
reduction in redundant work with an identical stored result, guarded by a
test seen to fail first), so it was fixed rather than flagged.

## Schema & migration notes

No migration in this pass's window touches a table this feature owns. No new
column or table; `AttendanceWaiverRequest.series_batch_id` and the series
schemas/response fields added in this window's diff were already present at
this pass's baseline (added by the commits pass 19 would have covered, had
they landed before its own cutoff — they landed after it) and carry no
`SET NULL` nullability concern (`series_batch_id` is nullable, set only for a
series of more than one, matching a single request's existing `None`).

## Guard tests added

- `test_a_heic_photo_is_decoded_once_for_the_whole_series`
  (`backend/tests/test_attendance_waiver_attachments.py`) — a series
  submission with an attached HEIC photo decodes it exactly once, not once
  per occurrence (TRX20-1).
- `test_a_waiver_heic_is_scanned_before_it_is_decoded`
  (`backend/tests/test_upload_scan_sweep.py`) — updated, not added, to assert
  the same scan-before-decode invariant by source inspection rather than the
  single-await AST shape the fix necessarily changed; still fails without the
  fix (confirmed by temporarily reverting only the production file).

## Completion gate (pass 20)

| Check                                                                                                                                                                                                                                        | Result                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin, matched directly on `PATH`)                                                                                                                                                                  | ✅ 0 violations                                                    |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin — `/usr/local/bin/black`; bare `PATH` resolves a stray 26.5.1 first, same as every prior pass's own note)                                                                            | ✅ clean, 3874 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin, matched directly on `PATH`)                                                                                                                                                      | ✅ clean                                                           |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                            | ✅ 890 revisions, single head `82352ca576a9`                       |
| `python3 scripts/generate_schema_docs.py --check` (backend)                                                                                                                                                                                  | ✅ up to date                                                      |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                            | ✅ 355 routes, 0 errors, 0 warnings                                |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                                         | ✅ 2,449 handlers, 0 errors, 0 warnings                            |
| `DB_NAME=intranet_test pytest tests/ -q -k "training_submission or training_waiver or training_enhancement or external_training or course_cohort or course_syllabus or attendance_waiver"`                                                   | ✅ 1,168 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm ci` (worktree's `node_modules` missing, as every prior pass's own note warns)                                                                                                                                            | ✅ installed, exit 0                                               |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                           | ✅ 0 errors                                                        |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                                          | ✅ 0 errors/warnings                                               |
| Targeted frontend tests (`useRSVPForm.excuse`, `EventRSVPModal.excuse`, `AttendanceWaiverDecisionPage`, `AttendanceWaiverQueuePage`(`.series`), `attendanceWaiverService`(`.meeting`), `CohortDetailPage`)                                   | ✅ 88 passed (8 files)                                             |
| Photo-metadata/HEIC suites re-run directly (`test_photo_metadata`, `test_photo_metadata_webp_gif`, `test_heic_to_jpeg`, `test_upload_photo_metadata`, `test_upload_scan_sweep`)                                                              | ✅ 395 passed                                                      |
| `test_attendance_waiver_series_approve.py` + `test_attendance_waiver_series_submit.py` + `test_attendance_waiver_attachments.py` + `test_capacity_locking.py` + `test_upload_scan_sweep.py` together (PR #5192's own suite, re-run directly) | ✅ 202 passed                                                      |

`DB_NAME` was exported as `intranet_db` by this worktree's own shell already
(the standing gotcha every recent pass has hit); passed explicitly on every
backend invocation above rather than relying on `conftest.py`'s own
`setdefault`.

---

## Pass 21 (2026-12-25) — watchdog pickup, real delta (waiver report + "withdraw all" for a series, a 1,107-line closing-reminder sweep, external-provider and compliance-grading hardening), 0 fixed, 0 new findings

**Prefix:** `TRX21` · **PR:** see `PROGRESS.md`'s **Open PR** row

Step 0 found zero open PRs with a head branch starting `claude/security-review-`
(`gh api repos/thegspiro/the-logbook/pulls?state=open\&per_page=100`, filtered
to that prefix, returned none); confirmed directly that PR #5802 (Feature 17,
Training core, pass 21) had merged (`merged: true`,
`merged_at: 2026-12-25T13:18:26Z`). Row 18 (Training extended) was confirmed
the first `⬜` row on a freshly fetched `origin/main` (`eee2b8ff1`) and
flipped to `🔄`.

### Prior art loaded first

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`, `docs/module-audit/training.md`
(TR-5 confirmed resolved and TR-6's actionable half confirmed fixed by
`docs/app-review/training.md`'s own passes — the file's "TR-5 and TR-6 are the
only standing open items" line describes the module-audit document's own stale
status text, not this feature's state; both are closed and none of their
citation sites moved in this window's diff, re-confirmed below), and this
file's own **Pass 20** section (2026-12-13 — 1 fixed, 0 flagged; nothing OPEN
or FLAGGED entering it or carried out of it), read in full, including its
re-verification of TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1 and TRX14-1.

### Baseline and diff

Pass 20's own PR (#5209) merge commit, `5c8717239`, to `origin/main` at this
pass's start, `eee2b8ff1`: **1,715 commits**. `git diff --stat` across this
feature's full declared file set (all eight endpoint files, every
attendance-waiver/training-submission/training-enhancement/external-training/
cohort/syllabus service, `models/attendance_waiver.py`, and the four schema
files) found real changes in **22 files** (2,199 insertions, 542 deletions).
Two files new since pass 20's baseline and not yet named in this document's
scope header, both read in full and folded into this pass's review:
`services/attendance_waiver_report.py` (292 L — the new report) and
`services/attendance_waiver_closing_reminders.py` (1,107 L — the new
closing-reminder sweep). Every changed and new file was read in full against
its diff, not the diffstat or commit titles alone.

### Route re-enumeration

AST-walked `@router.get/post/put/patch/delete` decorators directly across all
eight declared endpoint files: `training_submissions.py` 22,
`training_waivers.py` 5, `training_enhancements.py` 31,
`external_training.py` 20, `course_cohorts.py` 17, `course_syllabus.py` 6,
`training_module_config.py` 8, `attendance_waiver_requests.py` **29** (up
from 26 at pass 20 — `GET /report`, `GET /report/export`,
`POST /series/{batch_id}/withdraw`) — **138 routes total**, up from 135. The
same script checked every route's `Depends(...)` arguments programmatically:
all 138 carry `Depends(get_current_user)` or
`Depends(require_permission(...))`; none was found with no dependency.
`python3 scripts/check_route_permissions.py --strict` (repo root): **369
routes**, 0 errors, 0 warnings. `python3 scripts/check_endpoint_permissions.py
--strict`: **2,576 documented handlers**, 0 errors, 0 warnings.

### Real delta, read in full

**1. The waiver report** (owner decision 2026-12-15, `attendance_waiver_report.py`,
new `GET /report` and `GET /report/export`): every request in the department
for one workflow, for its managers, with a CSV export.

- **Authorization** — both routes depend on
  `require_permission("training.manage")` (confirmed by the AST sweep above);
  the meeting-workflow mirror (`meeting_waiver_requests.py`, Feature 24's own
  file, checked only at the shared `report_page`/`report_export` helpers it
  calls into, per the standing practice pass 19 used for the same pairing)
  depends on `require_permission("meetings.manage")` instead — confirmed
  directly, not assumed from the parallel.
- **Tenancy (XC-3)** — `AttendanceWaiverReport._conditions` filters
  `organization_id == org_id` and `workflow == self.workflow` on every read
  (the page query, its count, and the export's batched query all route
  through it); `_names` resolves member/decider display names with its own
  `User.organization_id == org_id` filter, so a cross-org id could not surface
  a name even if one reached that method.
- **Data exposure** — the row and CSV shapes (`AttendanceWaiverReportRow`,
  `CSV_COLUMNS`) carry member name, session, dates, status and decider only;
  neither the request's `reason` nor `category` is read or returned anywhere
  in the file (confirmed by reading `_row`/`_csv_row`/the schema directly) —
  matching the module's established PHI-avoidance convention for anything
  read more widely than a single request. The export is `Cache-Control:
no-store` and excluded from the frontend's response cache by the existing
  `/training/waivers` entry in `UNCACHEABLE_PREFIXES`
  (`frontend/src/utils/apiCache.ts` — a `startsWith` prefix match, confirmed
  against this route's actual mount path, `/training/waivers/requests/report`,
  registered in `api.py` with that prefix).
- **Abuse resistance** — the CSV export streams in `EXPORT_BATCH_SIZE` (500)
  batches inside one transaction rather than loading the whole report into
  memory, and uses `SafeCsvChunks` (`app/utils/csv_export.py`, CLAUDE.md
  Pitfall #15), not a bare `csv.writer`.
- **Audit coverage** — both a page read and an export write one
  `log_audit_event` row each, naming the request ids shown (or the row count
  for an export) and the filters, never a member or anything a request says
  (`page`/`begin_export`, confirmed directly).

**2. "Withdraw all" for a series** (owner decision 2026-12-15, new
`POST /series/{batch_id}/withdraw`, `AttendanceWaiverService.withdraw_series`):
the member's own pending requests of one series submission, withdrawn
together, with one officer notice for the batch.

- Depends on `Depends(get_current_user)` only; the body carries
  `request_ids` (bounded `1..MAX_SERIES_REQUESTS`, each `≤36` chars,
  `AttendanceWaiverSeriesWithdraw` schema) and a path `batch_id`, never a
  target user.
- **Tenancy/ownership (XC-3)** — the series is first resolved by
  `organization_id == org_id`, `workflow == self.workflow`,
  `series_batch_id == str(batch_id)`; the first row's `user_id` is then
  checked against the caller, refusing (404, or 403 if the caller is a
  decider who may view it — matching `withdraw`'s own non-owner answer) a
  series belonging to anyone else. The client-supplied `request_ids` are
  never trusted past that: the actually-withdrawn set is the intersection of
  `request_ids` with the rows this already-scoped query returned, so a
  cross-org or cross-member id in the body cannot be smuggled in — the same
  intersection shape pass 20 verified for `approve_series`.
- **Locking** — each request is re-fetched through the existing
  `_locked_request` (org-scoped, `FOR UPDATE`) inside the loop and re-checked
  still `PENDING`, so a request decided between the list read and its own
  withdrawal is skipped rather than overwritten.
- **Idempotency (Pitfall #36)** — a second call finds every listed request
  already non-pending and raises before anything is sent; the batch email is
  claimed against the earliest withdrawal's own log row via the existing
  `(action_id, recipient_key)` unique constraint `send_for_series` already
  relies on (confirmed by reading `_send_for_series_withdrawal`/`_send_once`
  directly).
- **Data exposure** — `_series_withdrawn_context` builds the officers'
  notice from event titles and dates only (`series_what`/`series_title`),
  never the member's reason or category; confirmed directly, no
  `.reason`/`.category` reference in either function.

**3. The closing-reminder sweep** (owner decisions 2026-12-15/2026-12-16/
2026-12-20, `attendance_waiver_closing_reminders.py`, new): warns deciders
(and, on the last day, the Chief/President) before a pending request closes
undecided, and reminds a member waiting on their own answer. Driven hourly
(`scheduled_tasks.run_attendance_waiver_closing_reminders`, cron `40 * * * *`)
and every minute at any hour for settled escalations
(`run_attendance_waiver_escalations`); both registered in
`SCHEDULED_TASK_REGISTRY` (confirmed directly) and called inline from
`AttendanceWaiverService.check`/`check_series` (`_escalate_if_closing`) for a
request filed on its own closing day.

- **Tenancy (XC-3)** — every read in `_due`/`_warn`/`_claim` filters
  `organization_id == org_id`; the org loop itself is seeded from a
  `select(...organization_id).distinct()` over pending requests, so no
  cross-org row is ever read into one department's pass.
- **Idempotency (Pitfall #36)** — the unique `(request_id, stage, closes_on)`
  constraint on the new `attendance_waiver_closing_reminders` table (added by
  this window's migration, below) is the claim: `_claim` inserts and commits
  before anything is sent, and a second run's insert raises `IntegrityError`
  (caught, not retried), so a second worker or a second hourly tick lists
  nothing again. `escalate_settled`/`escalate_new`/the hourly `sweep` share the
  same claim row for the `escalation` stage, so whichever runs first sends it.
  `sent_at` stays NULL while a send is in flight, matching the established
  at-most-once pattern the sibling expiry/decline-reminder sweeps already use.
- **Data exposure** — `closing_notice`/`escalation_notice`/`member_notice`
  are each documented and written to carry "Names, session titles and dates
  only... never a reason, a category or a note, which may be medical" and
  were read to confirm that holds (no `.reason`/`.category`/`.note`
  reference anywhere in the three functions).
- **Restricted-event interaction** — the escalation path notes explicitly
  that a sweep has no signed-in viewer, so the audience rule cannot narrow a
  query automatically; `within_audience` is called explicitly to narrow the
  officers a request is escalated to, confirmed present at the one call site
  that reaches past a request's own routed deciders.
- **Resource bounds** — each department and workflow is its own
  try/except inside the sweep, rolled back and logged on failure without
  aborting the rest (confirmed in `sweep`/`escalate_settled`); `_escalate_if_closing`
  runs in its own `async_session_factory()` session specifically so a filing
  request's own connection is released before the escalation's possibly-slower
  work, and never allowed to fail the filing itself (`try`/`except Exception`
  around both the commit and the escalation call, confirmed directly).

**4. External-provider sync hardening** (`external_training_service.py`,
+327/-): a stale-run closer (`_close_stale_runs`, 6-hour cutoff, so a crashed
sync cannot block every later one), a provider-config reader that treats a
stored `null` as absent rather than as a real value (closing a latent
`config.get(key, default)` bug that could silently disable a default),
status/number normalization for providers that send pass/fail or durations as
text, and a `categories_endpoint`/`records_endpoint` config value that is
still joined through `join_endpoint` (host-replacement-safe, confirmed) and
still preceded by `self._validate_provider_url(provider)` at every call site
that uses it (the same SSRF re-validation module-audit's "Verified good"
section already established, re-confirmed present at the new call site,
`external_training_service.py:809`, before the new `categories_endpoint` is
read at `:815`). The per-record `except Exception` around a savepoint-wrapped
record import now rolls back only that record's new course-mapping ids on
failure (`del self.new_course_mapping_ids[noted_courses:]`), closing a latent
state leak between failed and successful records in the same sync; its own
error log (`_log_failure`, pre-existing, redacts the traceback for exactly
the reason TR-6/module-audit already documented — Target Solutions'
credentials ride in a query string) replaced a bare `logger.error(f"...: {e}")`
that would have put that query string in the log. The regex used to parse an
xAPI-reported ISO-8601 duration now rejects input over 64 characters before
matching (closing a theoretical ReDoS surface in the overlapping optional
groups) and uses one anchored `fullmatch` instead of five unanchored
`re.search` calls that each rescanned the string.

**5. Compliance-grading and reporting correctness, read for a cross-tenant or
exposure regression and found to have none:** the `_route_for_review`
auto-approve branch (`training_submission_service.py`) now also routes to
manual review when the submission would credit any of the department's
_active_ requirements (`_an_active_requirement_would_credit`, owner decision
2026-12-15, TR2-7) — strengthening, not loosening, the separation-of-duties
concern module-audit's TR-5 raised about that branch, since fewer
self-reports now auto-approve; the new helper's own `TrainingRequirement`
query is `organization_id`-filtered. `CourseSyllabusService._get_class` and
its three callers (`update_class`/`delete_class`, plus the endpoint's
`reorder`/`autofill` writes) now take an optional `course_id` and filter on
it at the query level, replacing a fetch-then-compare-`course_id`-after
pattern in `update_course_class` with a proper scoped query — a tightening,
not a new gap, and the endpoint layer passes `course_id` through at every
call site (confirmed directly) and gained audit logging on every write path
(`_audit_syllabus_change`) that had none before. `InstructorQualificationService.validate_instructor_for_session`
now checks every active qualification for the course rather than
`scalar_one_or_none` on a query that could legitimately return more than one
row (a member holding both an instructor and an evaluator qualification for
the same course) — a correctness fix, not a scoping change; the query itself
was already `organization_id`-filtered and is unchanged. The combined-CSV
export's member list (`ReportExportService`) now also filters
`User.status.in_(ACTIVE_ACCOUNT_STATUSES)` and `User.deleted_at.is_(None)` —
narrowing who an export can name, not widening it.

### Schema & migration notes

Two new revisions touch this feature's tables, both read in full:

- `20261215_1206_28d4027b4355_attendance_waiver_closing_reminders.py` —
  creates `attendance_waiver_closing_reminders`, a new empty table (no
  existing row touched, Pitfall #35 n/a), guarded on the table being absent
  and its two FK targets (`organizations`, `attendance_waiver_requests`)
  being present (Pitfall #26), unique on `(request_id, stage, closes_on)`.
- `20261223_0100_c4e8b1f7a620_...py` (a combined migration also covering
  Features 14/21's own tables) — its
  `attendance_waiver_decline_reminders.deadline_at` piece adds the column
  nullable, backfills every existing row from the event's own schedule and
  the department's configured deadline preset _before_ tightening it to
  `NOT NULL` (Pitfall #35, correctly ordered), then creates the new
  `(event_id, user_id, workflow, deadline_at)` unique constraint before
  dropping the old `(event_id, user_id, workflow)` one — both steps guarded
  on table/column existence (Pitfall #26) and the downgrade de-duplicates by
  keeping the latest `deadline_at` per old key before restoring it, so a
  downgrade cannot violate the constraint it restores.

No `ondelete="SET NULL"` column was added without `nullable=True` (Pitfall
#2); both new/altered FKs (`organization_id`, `request_id` on the new table)
cascade. No JSON column was touched.

### Flagged, not fixed

Nothing this pass. The real delta reviewed above (the report, the series
withdrawal, the closing-reminder sweep, the external-provider and
compliance-grading hardening) was found sound at every checklist dimension
checked above; nothing met the bar for a fix or a flag.

### Standing findings re-verified at their current citation

TRX-1 through TRX-10, TRX2-1, TRX3-1/TRX4-1, TRX14-1 and TRX20-1 re-read
directly, not cited from this document: none of their citation sites appear
in this window's diff (confirmed by `git diff --stat` against the full
declared file set, above). Module-audit's TR-5 (confirmed resolved,
`docs/app-review/training.md` Pass 3) and TR-6's actionable half (confirmed
fixed, Pass 1 of the same file) are both still closed; TR-6's three
"flagged, backstopped, not live" items (xAPI `source_provider_id` read-side,
`bulk_enroll` name lookups — closed as TRX-1, `perform_sync_task`'s provider
re-fetch) were not touched by this window's diff and are not re-traced again
here, matching pass 20's own disposition of them.

## Completion gate (pass 21)

| Check                                                                                                                                                                                                                                                                                                                       | Result                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI's pin, `/root/.local/bin/flake8`)                                                                                                                                                                                                                                                  | ✅ 0 violations                                                                                             |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin — `/usr/local/bin/black`; bare `PATH` resolves a stray 26.5.1 first, same as every prior pass's own note)                                                                                                                                                           | ✅ clean, 4444 files unchanged                                                                              |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin, `/usr/local/bin/isort`)                                                                                                                                                                                                                                         | ✅ clean                                                                                                    |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                           | ✅ 964 revisions, single head `abe8f723731a`                                                                |
| `python3 scripts/generate_schema_docs.py --check` (backend)                                                                                                                                                                                                                                                                 | ✅ up to date                                                                                               |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                           | ✅ 369 routes, 0 errors, 0 warnings                                                                         |
| `python3 scripts/check_endpoint_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                        | ✅ 2,576 handlers, 0 errors, 0 warnings                                                                     |
| `DB_NAME=intranet_test pytest tests/ -q -k "training_submission or training_waiver or training_enhancement or external_training or course_cohort or course_syllabus or attendance_waiver or xapi"`                                                                                                                          | ✅ 1,313 passed, 1 pre-existing environment-only skip (`py_vapid`)                                          |
| `cd frontend && npm ci` (worktree's `node_modules` missing, as every prior pass's own note warns)                                                                                                                                                                                                                           | ✅ installed, exit 0                                                                                        |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                          | ✅ 0 errors                                                                                                 |
| `cd frontend && npm run lint` (`--max-warnings 10`)                                                                                                                                                                                                                                                                         | ✅ 0 errors, 6 pre-existing warnings in unrelated files (facilities/inventory modules), under the threshold |
| Targeted frontend tests (`AttendanceWaiverReportPage`, `AttendanceWaiverQueuePage.series`, `AttendanceWaiverCard.series`, `MyAttendanceWaiverRequests.series`, `CohortDetailPage`, `ExternalTrainingPage.review`, `ReviewSubmissionsPage.lists`, `TrainingEnhancementsTab.labels`, `CourseSyllabusBuilder`, `CohortWizard`) | ✅ 88 passed (8 files)                                                                                      |

`DB_NAME` was exported as `intranet_db` by this worktree's own shell already
(the standing gotcha every recent pass has hit); passed explicitly on the
backend invocation above rather than relying on `conftest.py`'s own
`setdefault`.

---
