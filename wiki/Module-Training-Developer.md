# Training Module — Developer Reference

Routes, API endpoints, data model and frontend architecture for the
training module. What the module does and how departments use it is on
[Training Module](Module-Training).

## Pages

| URL                                             | Page                                         | Permission                                                                                     |
| ----------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/training`                                     | My Training                                  | Authenticated                                                                                  |
| `/training/my-training`                         | My Training (alias)                          | Authenticated                                                                                  |
| `/training/submit`                              | Submit Training                              | Authenticated                                                                                  |
| `/training/record-crew`                         | Record Crew Training                         | Authenticated; recording requires `training.manage` or eligibility to serve as a shift officer |
| `/training/courses`                             | Course Library                               | Authenticated                                                                                  |
| `/training/member-visibility`                   | Training Visibility                          | `training.configure` or `training.manage`                                                      |
| `/training/programs`                            | Training Programs                            | Authenticated                                                                                  |
| `/training/programs/:programId`                 | Program Detail                               | Authenticated                                                                                  |
| `/training/my-progress/:enrollmentId`           | My Program Progress (read-only student view) | Authenticated                                                                                  |
| `/training/my-skill-tests/:testId`              | My Skill Test result (read-only)             | Authenticated                                                                                  |
| `/training/knowledge-tests`                     | My Knowledge Tests                           | Authenticated                                                                                  |
| `/training/knowledge-tests/attempts/:attemptId` | Knowledge Test attempt                       | Authenticated                                                                                  |
| `/training/cohorts`                             | Course Cohorts                               | `training.manage`                                                                              |
| `/training/cohorts/:cohortId`                   | Cohort Detail                                | Authenticated; the API checks roster membership or officer access                              |
| `/training/admin`                               | Training Administration Hub                  | `training.manage`                                                                              |
| `/attendance-waivers`                           | Session Waiver Request Queue                 | Authenticated; API limits the queue to requests the caller may decide                          |
| `/attendance-waivers/:id`                       | Session Waiver Request                       | Authenticated; API checks requester or decider access                                          |
| `/training/skills-testing`                      | Skills Testing Hub                           | Authenticated                                                                                  |
| `/training/skills-testing/templates/new`        | Template Builder (new)                       | `training.manage`                                                                              |
| `/training/skills-testing/templates/:id`        | Template view, read-only (`readOnly` prop)   | `training.manage`                                                                              |
| `/training/skills-testing/templates/:id/edit`   | Template Builder (edit)                      | `training.manage`                                                                              |
| `/training/skills-testing/test/new`             | Start Skill Test                             | Authenticated                                                                                  |
| `/training/skills-testing/test/:testId`         | Active Skill Test                            | Authenticated                                                                                  |
| `/training/skills-testing/test/:testId/active`  | Active Skill Test (alias)                    | Authenticated                                                                                  |
| `/training/skills-testing/print/template`       | Skill sheet print                            | Authenticated                                                                                  |
| `/training/skills-testing/print/scorecard`      | Skill test scorecard print                   | Authenticated                                                                                  |
| `/training/log-shift`                           | Manual Shift Report                          | `training.manage`                                                                              |
| `/training/approve/:token`                      | Approve training credit (emailed link)       | `training.manage`                                                                              |
| `/training/compliance-config`                   | Compliance Requirements Config               | `compliance.manage`                                                                            |
| `/training/print/member`                        | Member Training History print                | Authenticated                                                                                  |
| `/training/print/program`                       | Training Program print                       | Authenticated                                                                                  |
| `/training/print/compliance`                    | Compliance Matrix print                      | `training.manage`                                                                              |
| `/members/:userId/training`                     | Member Training History                      | Authenticated                                                                                  |

All routes also require the Training module to be enabled for the
organization.

### Training Administration Hub

The hub shows seven areas as cards. `?page=` selects the area and `&tab=` the
destination; the areas are declared in
`frontend/src/components/training/trainingAdminAreas.ts`.

| Area (`?page=`)                         | Destinations (`&tab=`)                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview** (`dashboard`)              | Dashboard (`overview`), Compliance Matrix, Expiring Certs, Training Waivers                                                                                                                               |
| **Records** (`records`)                 | Submissions to Review, Waiver Requests, Waiver Report (`waiver-report`), Sessions, Possible Double Credit (`double-credit`), Course Cohorts, Shift Reports, Monthly Status                                |
| **Curriculum** (`curriculum`)           | Requirements, Course Library, Course Links, Programs (`pipelines`), Qualifications (`qualifications`, 2026-12-11)                                                                                         |
| **Evaluations** (`evaluations`)         | Skill Evaluations, Knowledge Tests, Skills Test Templates (`templates`), Skills Test Records (`tests`)                                                                                                    |
| **Program Management** (`enhancements`) | Recertification, Competency, Instructors, Effectiveness, Multi-Agency, Reports                                                                                                                            |
| **Compliance Reporting** (`compliance`) | Annual Report, ISO Readiness, Record Quality, Attestations, Forecast                                                                                                                                      |
| **Settings & Data** (`settings`)        | Manual Entry, Practical Skills, Session Waivers, Shift Evaluations, Categories (`categories`), Requirements (`requirements-link`), Compliance, Integrations, Import History, Headline Metrics (`metrics`) |

Destination ids are unique across the hub, so a link is resolved by its
`&tab=` first. Links that name the `setup` and `skills-testing` section ids, or
carry only a flat `?tab=`, open the area that holds that destination. A bare
`?page=setup` opens Curriculum and `?page=skills-testing` opens Evaluations. A
red count on an area tab or destination is the number of open items in the
hub's Needs Attention queue that link to it.

### Legacy Redirects

| Old URL                   | Redirects To                                     |
| ------------------------- | ------------------------------------------------ |
| `/training/officer`       | `/training/admin?page=dashboard&tab=overview`    |
| `/training/submissions`   | `/training/admin?page=records&tab=submissions`   |
| `/training/requirements`  | `/training/admin?page=setup&tab=requirements`    |
| `/training/sessions/new`  | `/training/admin?page=records&tab=sessions`      |
| `/training/programs/new`  | `/training/admin?page=setup&tab=pipelines`       |
| `/training/shift-reports` | `/training/admin?page=records&tab=shift-reports` |
| `/training/integrations`  | `/training/admin?page=setup&tab=integrations`    |

The `page=setup` targets resolve through the `&tab=` rule above.

### Write controls on member-facing screens

The Course Library and Training Programs pages are readable by every member;
their write affordances render only for `training.manage` holders, matching
the server, where every write behind them requires that permission.

- **Course Library** — Add, Edit, Delete (Deactivate) and Manage classes are
  gated on `training.manage`. The gate is on the component, not the route,
  because the same page is mounted inside the admin hub where the officer holds
  the grant.
- **Training Programs** — Creating, importing and exporting a pipeline, adding
  a sample template, and creating, importing or editing a requirement render
  only for training managers. Members do not request the manager-only registry
  list, and the Requirements and Templates tabs are hidden for them, so a member
  sees the Programs list on its own. With no programs to show, a member sees an
  empty panel; a search that matches nothing reports "No programs found" to
  everyone.

---

## API Endpoints

All paths below are under `/api/v1`. Every `/training/*` router is behind the
Training module gate.

### Core Training

```
GET    /api/v1/training/records                            # List records (filterable); paged: skip/limit (max 500), X-Total-Count header
POST   /api/v1/training/records                            # Create a training record
POST   /api/v1/training/records/bulk                       # Bulk create (up to 500, with duplicate detection)
POST   /api/v1/training/records/import-csv                 # One-step CSV upload; returns success/skipped/failed counts with errors and notices per row (training.manage)
GET    /api/v1/training/records/member-status              # Monthly Status roster: each active member's activity in a period (training.manage)
PATCH  /api/v1/training/records/{id}                       # Update a record (member is told what changed; optional ?reason=)
DELETE /api/v1/training/records/{id}?reason=…              # Void a record, reason required (cancels, un-applies pipeline credit, tells the member) (training.manage)
POST   /api/v1/training/import/parse                       # Historical import: parse CSV and preview; over 5,000 rows is 413 (training.manage)
POST   /api/v1/training/import/recheck                     # Historical import: re-check rows after course mapping, saves nothing; at most 5,000 rows (training.manage)
POST   /api/v1/training/import/confirm                     # Historical import: execute; at most 5,000 rows (training.manage)
GET    /api/v1/training/dashboard-summary                  # Officer dashboard widget data
GET    /api/v1/training/compliance-summary/{user_id}       # Member compliance card (green/yellow/red)
GET    /api/v1/training/compliance-matrix                  # Members x requirements standing
GET    /api/v1/training/category-hours/{user_id}           # Per-category hour breakdown for a member
GET    /api/v1/training/requirements                       # List requirements (filterable by source, type)
POST   /api/v1/training/requirements                       # Create requirement
PATCH  /api/v1/training/requirements/{id}                  # Update requirement
GET    /api/v1/training/requirements/{id}/deletion-impact  # What references a requirement, per kind
DELETE /api/v1/training/requirements/{id}                  # Delete; deactivates if in use (?permanent=true deletes anyway)
GET    /api/v1/training/requirements/{id}/overrides              # A requirement's Chief overrides
POST   /api/v1/training/requirements/{id}/overrides              # Record one (Chief position holders only)
POST   /api/v1/training/requirements/{id}/overrides/{override_id}/revoke  # Revoke one (Chief position holders only)
GET    /api/v1/training/categories                         # List training categories
GET    /api/v1/training/categories/{id}                    # Get single category
POST   /api/v1/training/categories                         # Create category (one level of nesting; 400 on a name in use)
PATCH  /api/v1/training/categories/{id}                    # Update, retire or restore (active) a category
DELETE /api/v1/training/categories/{id}                    # Retire category (400 while it has active subcategories)
GET    /api/v1/training/courses                            # List courses
GET    /api/v1/training/courses/{id}                       # Get single course
POST   /api/v1/training/courses                            # Create course
PATCH  /api/v1/training/courses/{id}                       # Update course (also how a course is deactivated)
GET    /api/v1/training/courses/{id}/classes               # List a course's syllabus, in order (authenticated)
POST   /api/v1/training/courses/{id}/classes               # Add a class to the syllabus (training.manage)
PATCH  /api/v1/training/courses/{id}/classes/{class_id}    # Update one syllabus class (training.manage)
DELETE /api/v1/training/courses/{id}/classes/{class_id}    # Remove a class; generated cohorts keep their copy (training.manage)
GET    /api/v1/training/course-links                       # Unlinked record names, with suggested courses (training.manage)
POST   /api/v1/training/course-links                       # Link one name's records to a course; recorded for undo (training.manage)
POST   /api/v1/training/course-links/link-suggested        # Link every name that has a suggestion (training.manage)
GET    /api/v1/training/course-links/history               # Recorded links, newest first (training.manage, 2026-11-19)
POST   /api/v1/training/course-links/{link_id}/undo        # Undo a link once; records edited since are kept (training.manage, 2026-11-19)
GET    /api/v1/training/double-credit                      # Possible double credit awaiting a decision, oldest first (training.manage, 2026-11-23)
POST   /api/v1/training/double-credit/{flag_id}/keep-both  # Both records stand; a re-finalize does not raise the pair again (training.manage, 2026-11-23)
POST   /api/v1/training/courses/{id}/classes/reorder       # Set the syllabus order (order only, not the dates) (training.manage)
POST   /api/v1/training/courses/{id}/classes/autofill      # Recompute every day offset from a meeting pattern (training.manage)
GET    /api/v1/training/stats/user/{user_id}               # User training stats
GET    /api/v1/training/reports/user/{user_id}             # User training report
GET    /api/v1/training/requirements/progress/{user_id}    # User requirement progress
GET    /api/v1/training/certifications/expiring            # Expiring certifications list
GET    /api/v1/training/expiring-certifications            # Expiring certifications (alias)
POST   /api/v1/training/certifications/process-alerts      # Run cert alerts for this organization
POST   /api/v1/training/certifications/process-alerts/all-orgs  # Run cert alerts for every organization
GET    /api/v1/training/certifications/alert-settings            # Which expiry alerts are emailed
PUT    /api/v1/training/certifications/alert-settings            # Change them
```

**Compliance figures exclude members nothing grades.** A member with no
applicable requirement is `not_applicable` and is left out of every
percentage. `GET /training/dashboard-summary` reports `graded_members` and
`not_applicable_members` beside `compliant_members`, and its
`compliance_percentage` is `null` when nobody is graded — an empty
population is not 100%. `GET /training/compliance-matrix` rows carry
`standing` (`compliant` / `at_risk` / `non_compliant` / `not_applicable`)
and `completion_pct`, which is `null` for a `not_applicable` member.

**Fields added 2026-11-20 – 21.** An HOURS cell on the matrix and an hours
requirement on My Training's detail carry `monthly_average` and
`monthly_needed` (`training_compliance.monthly_pace`, display only — the
status is graded on the total). A `certification` requirement's detail
carries `expiry_date`, the graded certificate's expiry. The member
requirement responses (My Training and the officer's member view) add
`optional_requirements_detail`, the profile's optional requirements, which are
never graded. `POST /training/course-links` and `/link-suggested` answer 409
when two links collide on the same records ("…Nothing was linked; try
again.").

**Changed 2026-11-21.** `GET /training/reports/compliance-forecast` returns
`{members, averages}` instead of a bare list. Each member adds
`forecast_30_standing`, `forecast_60_standing` and `forecast_90_standing`
(the member's own grading, as `current_standing`), and each projection is the
shared grader run as of today + 30, 60 and 90 days on the records already
logged. `averages.current` / `days_30` / `days_60` / `days_90` each carry
`pct` (null when nobody is graded) and a `standing` classified by the
department's thresholds (`ComplianceGrading.classify_average`; under
`all_required`, compliant only when every graded member is). `GET
/training/competency-matrix` is retired and answers 404; use
`/training/compliance-matrix`. A training-record attachment entry carries
`can_remove`, computed server-side for the caller.

### Training Programs

The router is mounted at `/training/programs`, and program resources sit at
`/programs/...` inside it, so program paths read `/training/programs/programs/`.

```
GET    /api/v1/training/programs/requirements              # List program requirements
GET    /api/v1/training/programs/requirements/{id}         # Get single requirement
POST   /api/v1/training/programs/requirements              # Create requirement
PATCH  /api/v1/training/programs/requirements/{id}         # Update requirement
GET    /api/v1/training/programs/requirements/registries   # List available registries (training.manage)
GET    /api/v1/training/programs/requirements/registries/{name}/preview  # Preview a registry import (training.manage)
POST   /api/v1/training/programs/requirements/import/{name} # Import from registry (training.manage)
GET    /api/v1/training/programs/sample-templates          # Sample program templates (training.manage)
GET    /api/v1/training/programs/milestone-options               # Courses and tests a milestone can wait for
POST   /api/v1/training/programs/sample-templates/{key}/instantiate  # Create a program from a sample (training.manage)
GET    /api/v1/training/programs/programs                  # List programs
GET    /api/v1/training/programs/programs/{id}             # Program with phases, requirements, milestones
POST   /api/v1/training/programs/programs                  # Create program
PATCH  /api/v1/training/programs/programs/{id}             # Update program
DELETE /api/v1/training/programs/programs/{id}             # Delete program
POST   /api/v1/training/programs/programs/build            # Build program + phases + requirements + milestones atomically (wizard)
POST   /api/v1/training/programs/programs/{id}/duplicate   # Duplicate program
GET    /api/v1/training/programs/programs/{id}/export      # Export program as shareable JSON (training.manage)
POST   /api/v1/training/programs/programs/import           # Import program from JSON package (training.manage)
GET    /api/v1/training/programs/programs/{id}/enrollments # Enrolled members with name + progress (training.view_all or training.manage)
POST   /api/v1/training/programs/programs/{id}/bulk-enroll # Bulk enroll members
GET    /api/v1/training/programs/programs/{id}/eligibility # Enrollment eligibility check (training.manage)
GET    /api/v1/training/programs/programs/{id}/phases      # Program phases
POST   /api/v1/training/programs/programs/{id}/phases      # Create phase
POST   /api/v1/training/programs/programs/{id}/phases/reorder  # Reorder phases
PATCH  /api/v1/training/programs/programs/{id}/phases/{phase_id}   # Update phase
DELETE /api/v1/training/programs/programs/{id}/phases/{phase_id}   # Delete phase
GET    /api/v1/training/programs/programs/{id}/requirements # Program requirements
POST   /api/v1/training/programs/programs/{id}/requirements # Add requirement to program (apply_to_current_enrollments)
PATCH  /api/v1/training/programs/programs/{id}/requirements/{pr_id} # Update program requirement
DELETE /api/v1/training/programs/programs/{id}/requirements/{pr_id} # Remove program requirement
POST   /api/v1/training/programs/programs/{id}/requirements/reorder # Reorder program requirements
POST   /api/v1/training/programs/programs/{id}/milestones  # Create milestone
PATCH  /api/v1/training/programs/programs/{id}/milestones/{milestone_id}  # Update milestone
DELETE /api/v1/training/programs/programs/{id}/milestones/{milestone_id}  # Delete milestone
POST   /api/v1/training/programs/enrollments               # Enroll member; body {user_id, program_id, target_completion_date?, notes?} (training.manage). The older POST /training/enrollments was removed 2026-11-04
GET    /api/v1/training/programs/enrollments/me            # My enrollments
GET    /api/v1/training/programs/enrollments/user/{user_id} # User enrollments (training.view_all)
GET    /api/v1/training/programs/enrollments/{id}          # Enrollment detail (own; others need view_all/manage)
POST   /api/v1/training/programs/enrollments/{id}/advance-phase  # Officer advances member to next phase (force= override)
POST   /api/v1/training/programs/enrollments/{id}/reset    # Reset a whole enrollment for a new recert cycle
POST   /api/v1/training/programs/enrollments/{id}/withdraw # Withdraw (self or officer; soft)
POST   /api/v1/training/programs/enrollments/{id}/reopen   # Put an EXPIRED enrollment back to active, optionally on a new deadline (training.manage)
POST   /api/v1/training/programs/enrollments/{id}/complete # Mark an ACTIVE/ON_HOLD enrollment complete by hand; body {reason}, audited with the unmet count (training.manage)
PATCH  /api/v1/training/programs/progress/{id}             # Update progress (log value, mark complete/in-progress/reopen, verify, record test score)
POST   /api/v1/training/programs/progress/{id}/reset       # Reset one requirement's progress for a new recert cycle
POST   /api/v1/training/programs/recert/run-due            # Auto-reset every enrollment past its stored recert deadline
POST   /api/v1/training/programs/apply-training-record     # Apply an approved training record toward a pipeline requirement (training.manage)
```

**Progress updates.** `PATCH /progress/{id}` is open to any authenticated
member for their **own** progress; `training.manage` may update and verify
anyone's. `RequirementProgressUpdate` accepts `status`, `progress_value`,
`progress_notes`, `verified_by`, plus:

- `test_score` (0–100) — an officer-entered knowledge/skills score; pass/fail
  is derived from the requirement's `passing_score`, a pass completes the
  requirement, and `max_attempts` is enforced.
- `checklist_done: [step_id, …]` — the **full set** of ticked steps of a
  `checklist` requirement (sending the whole set keeps the write idempotent).
  Completion is `ticked / total`.
- `checklist_claimed: [step_id, …]` — member-reported steps awaiting officer
  validation; accepted only for steps configured with
  `member_can_complete: true`.

A gated requirement (see prerequisites below) is refused.

**Checklist steps.** `checklist_items` holds objects —
`{ "id", "text", "member_visible", "member_can_complete" }` (`text` 1–500
chars, `member_visible` default `true`, `member_can_complete` default
`false`). A bare string, an object, or a mix is accepted on input and
normalized to the object form (`app/schemas/checklist.py`,
`app/utils/checklist.py`); the `id` is assigned server-side when a step is
created, and editors send it back so a step keeps its ticks through a rename
or reorder. String rows normalize on read. A `member_visible: false` step is
kept off the member's view but **still counts toward the denominator**, so
the member is told "+N more steps your officer records" rather than seeing
100% while a background check is outstanding.

**Program and phase fields.** Program create/update accept `code` (≤ 50
chars), `is_template` and `reminder_conditions`; responses carry `version`.
Phases carry `requires_manual_advancement` and `prerequisite_phase_ids` —
phases in the same program that must be **finished** before this one opens
(distinct from `phase_number`, which is only the order). A prerequisite id
from another program, a phase listing itself, or a cycle is refused with
`400`. Both `advance-phase` and automatic advancement honour them;
`force=true` overrides.

**Requirement links.** `PATCH /programs/{id}/requirements/{pr_id}` accepts
`is_required`, `is_prerequisite`, `sort_order` (none may be sent as null),
`phase_id` (move to another phase, or null for program level),
`program_specific_description`, `custom_deadline_days` and
`notification_message`. Flipping `is_required` recomputes affected members'
progress and re-checks phase advancement. A link with
`is_prerequisite: true` gates the other requirements in its scope (its phase,
or the program-level pool); `GET /enrollments/{id}` returns
`locked_requirements: { requirement_id: [blocking requirement names] }` so
the member's page can grey a step out with the reason. `DELETE` on a phase or
requirement clears only this program's enrolled members' progress for the
affected items and recomputes them; the reorder endpoints take an ordered id
list and renumber in one transaction.

**Deadline reminders.** `reminder_conditions` takes `days_before_deadline`
(an int or a list of non-negative ints) and `send_if_below_percentage`
(0–100; members at or above it are not warned). Unset, the schedule is
`warning_days_before` (default 30) plus 14- and 7-day follow-ups. The daily
`enrollment_deadline_warnings` task (07:30) reads it per program.
`milestone_threshold` is accepted and ignored — `ProgramMilestone` rows
already fire progress-based notifications.

**Enrollment expiry and reopen.** An enrollment past
`target_completion_date` becomes `expired` **on read** (opening its progress
transitions it) and in the daily `enrollment_expiry` task (05:15).
`POST /enrollments/{id}/reopen` takes an optional
`{ "target_completion_date": "YYYY-MM-DD" }` (omitted keeps the old
deadline), leaves progress rows untouched and re-runs the rollup, so a member
who completed the work while expired is marked complete. `404` when the
enrollment is not in the caller's organization, `400` when it is not in a
reopenable state.

**Eligibility.** `GET /programs/{id}/eligibility` returns every member with
`eligible`, `status` and `reason`, eligible first. `enrolled` (already active
in this program) and `prerequisite` (a prerequisite program not completed)
set `eligible: false`. `concurrent` — active in another program when this
program has `allows_concurrent_enrollment: false` — is advisory only
(`eligible: true` with a reason). Target position/roles are not gated.

**Sample templates.** `GET /sample-templates` lists three built-ins —
`firefighter-recruit-school`, `emt-recruit-school`,
`new-member-orientation` — with phase and requirement counts.
`POST /sample-templates/{key}/instantiate` replays the atomic build into the
organization; optional body `{ "name": "…", "is_template": true }`.

**Registry import.** `GET /requirements/registries/{name}/preview` lists a
registry's requirements, each with `registry_code`, `already_imported` and
its topic-area `sections`. `POST /requirements/import/{name}` accepts
`{ registry_codes: [...], skip_existing: true }` to import only those codes
(omit the body, or `registry_codes`, to import everything). Importing a
requirement that distributes hours across sections creates a training
category per section and links them; the result reports
`categories_created`.

### Training Sessions

```
GET    /api/v1/training/sessions/calendar                  # Session calendar
POST   /api/v1/training/sessions                           # Create session (events.manage; cohorts and API callers)
POST   /api/v1/training/sessions/recurring                 # Create a recurring series (events.manage; API callers)
GET    /api/v1/training/sessions/by-event/{event_id}       # The session behind a Training event (200 with null when it has none)
POST   /api/v1/training/sessions/by-event/{event_id}       # Attach training details to a Training event (events.manage)
GET    /api/v1/training/sessions/by-event/{event_id}/approval  # Where the event's approval stands (events.manage or training.manage; 200 with null when it has none)
POST   /api/v1/training/sessions/mandatory-tiers           # {requirement_ids} -> {everyone, tier_ids, unmapped, source_ids} (events.manage or training.manage)
PATCH  /api/v1/training/sessions/{id}                      # Relink course/program/requirement (events.manage; locked while attendance is finalized)
PUT    /api/v1/training/sessions/{id}/attendance-requirements  # Replace the Counts toward attendance set (events.manage; allowed after finalize)
POST   /api/v1/training/sessions/{id}/finalize             # Runs the event's Finalize Attendance (events.manage)
POST   /api/v1/training/sessions/{id}/reopen               # Runs the event's Reopen Attendance (events.reopen_attendance)
GET    /api/v1/training/sessions/approve/{token}           # Approval roster (training.manage)
POST   /api/v1/training/sessions/approve/{token}           # Submit approval (training.manage)
```

**The app creates and edits sessions through the events endpoints**
_(2026-11-11)_. The training-event form (`components/training-event/`) sends the
session as `training_details` on `POST /events` and `/events/recurring`
(`TrainingSessionAttach`: `course_id` or a one-off `course_name`/`course_code`,
linkage ids, `training_type`, `credit_hours`, instructor, certification fields,
the completion flags and `attendance_requirement_ids`; unknown keys are refused)
and on `PATCH /events/{id}` and `/events/{id}/update-future`
(`TrainingSessionDetailsUpdate`). An update is three-state: a key left out is
untouched and `null` clears it, except that a null `credit_hours`, instructor or
`expiration_months` falls back to the library course's value (hours to the
scheduled length with no course); `training_type` and the completion flags
cannot be null, and `attendance_requirement_ids` replaces the whole set. On a
finalized event only `attendance_requirement_ids` may change (anything else is
a 409), and a caller admitted only as a training manager is refused
`training_details` (403). Both schema modules are snake_case. The frontend
model is `trainingDetailsModel.ts` (`toAttachPayload` omits blanks,
`toUpdatePayload` sends them as `null`, `strippedForFinalized`), and
`hooks/useMandatoryTierPrefill.ts` calls `mandatory-tiers` when the **Counts
toward attendance** ticks change. `trainingSessionService` no longer has
`createSession` / `createRecurringSessions`.

### Course Cohorts

One scheduled run of a multi-class course. Every route is `training.manage`
except `GET /{cohort_id}` and `/mine`, which a roster member may read for their
own cohort (see [Roster privacy](Module-Training#roster-privacy)).

```
POST   /api/v1/training/cohorts/preview                    # Compute the dates a cohort would get — creates nothing
GET    /api/v1/training/cohorts                            # List cohorts (filter by course_id, status)
GET    /api/v1/training/cohorts/mine                       # Cohorts the signed-in member is on the roster for
POST   /api/v1/training/cohorts                            # Generate: N events + N sessions + roster enrollment + RSVPs, in one transaction
GET    /api/v1/training/cohorts/{id}                       # Cohort with its class timeline and roster
PATCH  /api/v1/training/cohorts/{id}                       # Update cohort details (not the schedule)
POST   /api/v1/training/cohorts/{id}/regenerate            # Create events for classes that have none; idempotent
POST   /api/v1/training/cohorts/{id}/shift                 # Shift upcoming classes by N local days; all-or-nothing
POST   /api/v1/training/cohorts/{id}/cancel                # Cancel the cohort and its remaining classes; all-or-nothing
POST   /api/v1/training/cohorts/{id}/classes               # Add an ad-hoc class (make-up session)
PATCH  /api/v1/training/cohorts/{id}/classes/{class_id}    # Reschedule one class; the linked event moves with it
POST   /api/v1/training/cohorts/{id}/classes/{class_id}/cancel  # Cancel one class (cancels the event, never deletes it)
POST   /api/v1/training/cohorts/{id}/members               # Add roster members (enrolled + invited to remaining classes)
GET    /api/v1/training/cohorts/{id}/members/{user_id}/missed-classes   # Classes held before the member joined, and what was decided
POST   /api/v1/training/cohorts/{id}/members/{user_id}/missed-classes/{class_id}/credit   # Credit it: writes a completed record
POST   /api/v1/training/cohorts/{id}/members/{user_id}/missed-classes/{class_id}/makeup   # Schedule a make-up session for that member alone
DELETE /api/v1/training/cohorts/{id}/members/{user_id}     # Withdraw a member; clears their upcoming RSVPs
```

**Cohort detail access.** A caller with `training.manage` or
`training.view_all` can read the roster and attendance data for their
organization's cohorts. Other callers can read only the class schedule of a
cohort they are on; non-roster members get a 404. The frontend shows officer
controls only with `training.manage`.

**Syllabus classes.** `class_course_id` is **required** — every class teaches
a real catalog course, which supplies its credit hours, certification
settings and categories; title, credit hours and instructor default from it.
Timing is relative: `day_offset` (days from the cohort start, 0-based), a
local `start_time` (`"HH:MM"`) and `duration_minutes` (1–1440). A course
cannot list itself, and a syllabus is capped at 200 classes.
`POST .../classes/reorder` takes `{ class_ids: [...] }` listing every class
exactly once and changes `sequence` only, never `day_offset`.
`POST .../classes/autofill` takes `{ meeting_days: [0–6], start_weekday,
default_start_time?, default_duration_minutes? }` (0 = Monday) and rewrites
every `day_offset` in sequence order — `meeting_days: [1, 3]`,
`start_weekday: 0` gives 1, 3, 8, 10, … Times and durations change only when
defaults are supplied.

**Preview and generation.** `POST /cohorts/preview` is read-only: every class
with its resolved UTC `scheduled_start`/`scheduled_end`, per-class `warnings`
(moved off a weekend or blackout day, archived catalog course, room already
booked) and `suggested_blackout_dates` (US federal holidays inside the span).
Times resolve as local wall clock in the organization timezone, so a course
spanning a DST change keeps its clock time. `POST /cohorts` creates one
`Event` + one `TrainingSession` per class in one transaction, optionally
builds a pipeline (`generate_program`), enrolls `member_user_ids` and RSVPs
them to every class; `classes` carries the preview edits
(`scheduled_start`/`scheduled_end` overrides, `skip`). A class whose session
fails (room conflict) is created without an event and reported in
`warnings`, to be repaired with `/regenerate`, which only fills classes whose
`event_id` is NULL and can never duplicate one (unique
`(cohort_id, course_class_id)`).

**Changing a running cohort.** `PATCH /cohorts/{id}/classes/{class_id}` moves
the class and its event, keeping RSVPs; refused for a cancelled class.
Cancelling a class **cancels** its event rather than deleting it.
`POST /cohorts/{id}/shift` takes `{ days, from_sequence? }` — `days` may be
negative, zero is refused — and moves only classes that have not started;
cancelled and already-held classes keep their dates. A member added mid-run
(`POST /cohorts/{id}/members`, `user_ids` 1–200) is RSVP'd only to classes
still to come; classes already held come back from `missed-classes` for an
officer to credit (writes a completed record, audited as
`course_cohort_missed_class_credited`) or to schedule a make-up for that
member alone. A member who fails the pipeline's eligibility rules is still
added, with the reason in `warnings`. Withdrawal is soft: the enrollment,
records and attended classes are kept; upcoming RSVPs are removed.

### Self-Reported Training (Submissions)

```
GET    /api/v1/training/submissions/config                 # Get submission config
PUT    /api/v1/training/submissions/config                 # Update submission config, including attachment_retention_days (training.manage); field_config entries are typed (FieldConfig: booleans, label ≤255) since 2026-12-12, so "required": "maybe" is a 422
POST   /api/v1/training/submissions                        # Submit training
POST   /api/v1/training/submissions/with-attachment        # Submit training with its certificate (multipart)
GET    /api/v1/training/submissions/my                     # My submissions
GET    /api/v1/training/submissions/{id}                   # Get submission detail
PATCH  /api/v1/training/submissions/{id}                   # Update submission
DELETE /api/v1/training/submissions/{id}                   # Delete submission (draft, pending_review, revision_requested only)
POST   /api/v1/training/submissions/{id}/submit            # Hand a saved draft to the department (submitter only)
POST   /api/v1/training/submissions/{id}/attachments       # Add a certificate to a submission
GET    /api/v1/training/submissions/{id}/attachments       # List a submission's attachments
GET    /api/v1/training/submissions/{id}/attachments/{entry}/download  # Download one attachment ({entry}: its id, or a legacy index)
DELETE /api/v1/training/submissions/{id}/attachments/{entry}  # Remove one attachment by id (a repeat is a 204 no-op); a legacy index takes ?expected_id=
GET    /api/v1/training/submissions/pending                # Pending submissions (training.manage)
GET    /api/v1/training/submissions/pending/count          # Pending count (training.manage)
GET    /api/v1/training/submissions/all                    # All submissions (training.manage); an approved one carries its training record's current course, type, dates, hours, credit hours and certificate fields
POST   /api/v1/training/submissions/{id}/review            # Review submission (approve/reject/request revision) (training.manage)
POST   /api/v1/training/submissions/{id}/reverse-approval  # Undo an approval (voids record, un-applies credit, reopens) (training.manage)
```

**Crew submissions.** These use the same submissions router and module gate:

```
GET    /api/v1/training/submissions/crew/context             # Recording eligibility and member picker
GET    /api/v1/training/submissions/crew/shifts              # Shifts and crew suggestions (eligible recorders)
POST   /api/v1/training/submissions/crew                     # One pending_review submission per attendee (eligible recorders)
POST   /api/v1/training/submissions/crew/{batch_id}/approve  # Approve pending entries as recorded (training.manage)
```

The recorder cannot approve the batch or any entry they recorded. A
reviewer who attended can approve their crewmates in the batch, but the
service skips their own submission.

**Attachments.** PDF, JPG, PNG or HEIC (converted to a JPEG named `.jpg`,
since 2026-12-09), at most 10 MB, type checked by content,
stored under a server-generated name in the organization's self-reports
storage area. `with-attachment` sends the certificate with the submission so
it cannot be skipped. Approval copies the submission's attachment entries onto
the `TrainingRecord` verbatim, and the record download route accepts the
self-reports area as well as its own. Only the submitter or a
`training.manage` holder can read a submission's attachments (`403`
otherwise); paths are confined to the submission's own organization.
**Deleting a submission, or removing one attachment, unlinks a file only when
no other row names it** _(2026-11-20)_: both commit, then call
`member_files.remove_unreferenced_files`, because `reverse_approval` reopens a
submission while its voided record keeps naming the same certificates.

Since 2026-11-20 every request body (`TrainingRecordCreate` / `Update`,
`TrainingSubmissionCreate` / `Update`) answers **422 at `body.attachments`**
for any value, `null` and `[]` included; files reach a row only through the
upload routes and the approval copy (`refuse_attachment_writes` in
`app/schemas/base.py`). Each stored entry carries a stable `id` (a uuid4
string, `app/utils/training_attachments.py`) beside its `index` in responses;
`{entry}` in the routes above takes either, a repeat removal of an id is a 204
no-op, and a legacy index takes `?expected_id=` and answers 409 if the list
has moved. Review, submit, update, delete, reverse-approval and attachment
removal lock the submission row (`get_submission(for_update=True)`), after a
`FOR SHARE` lock on the member for review and submit. A voided record refuses
an upload with 400.

`attachment_retention_days` on the config is `null` (keep — the default) or
90–36500; changing it is audited as
`self_report_attachment_retention_updated`. `start_time` is stored on the
submission and the approved record; a row with none reads as blank.

_(2026-12-07)_ `GET /submissions/all` overlays an **approved** submission's
response with its `TrainingRecord` (org-scoped, one query for the page):
`course_name`, `course_code`, `training_type`, `completion_date`,
`hours_completed`, `credit_hours`, `certification_number`, `issuing_agency`,
`expiration_date`, `instructor`, `location`. The stored submission is not
changed. The officer queue's **Edit Training Record** panel seeds from these
values, so an edit at approval or afterwards no longer reads back as the
member's original figures. Other endpoints still return the submission as
submitted.

### Training Waivers

```
GET    /api/v1/training/waivers                            # List training waivers (training.manage)
GET    /api/v1/training/waivers/me                         # My waivers
POST   /api/v1/training/waivers                            # Create training waiver (training.manage)
PATCH  /api/v1/training/waivers/{id}                       # Update waiver (training.manage)
DELETE /api/v1/training/waivers/{id}                       # Deactivate waiver (training.manage)
```

_(2026-11-30, #4850)_ Create, PATCH and DELETE queue
`training_waiver_notices.send_training_waiver_notice` (in-app + required
`TRAINING_RECORD_CHANGES` email; no reason or type) when `notice_kind` finds a
change to start, end, requirements or active. PATCH and DELETE answer **409**
for a waiver named by `member_leaves_of_absence.linked_training_waiver_id`.
`GET` writes a `training_waivers_listed` audit event (waiver ids) when it
returns another member's waiver.

#### Session waiver requests

A member's request to be excused from one session. The same routes exist for
business meetings under `/api/v1/meetings/waiver-requests`.

```
GET    /api/v1/training/waivers/requests                         # The decider queue (state=pending|decided)
GET    /api/v1/training/waivers/requests/mine                    # The caller's own requests
GET    /api/v1/training/waivers/requests/attention               # Count for the navigation badge
GET    /api/v1/training/waivers/requests/eligibility             # May the caller ask about this session?
GET    /api/v1/training/waivers/requests/series-eligibility      # The same for a whole series
GET    /api/v1/training/waivers/requests/{id}                    # One request (requester or decider)
POST   /api/v1/training/waivers/requests                         # Ask
POST   /api/v1/training/waivers/requests/with-attachments        # Ask, with documents
POST   /api/v1/training/waivers/requests/declined-without-asking # The member said no to asking, so no reminder follows
POST   /api/v1/training/waivers/requests/{id}/approve            # Decide
POST   /api/v1/training/waivers/requests/{id}/deny               # Decide; a note is required
POST   /api/v1/training/waivers/requests/{id}/override           # The Chief overturns a denial
POST   /api/v1/training/waivers/requests/series/{batch_id}/approve  # Approve a series' pending requests together
POST   /api/v1/training/waivers/requests/{id}/request-info       # Ask the member a question
POST   /api/v1/training/waivers/requests/{id}/respond            # The member answers
POST   /api/v1/training/waivers/requests/{id}/confirm            # The member confirms after the session moved
POST   /api/v1/training/waivers/requests/{id}/withdraw           # The member withdraws
POST   /api/v1/training/waivers/requests/{id}/attachments        # Add a document
GET    /api/v1/training/waivers/requests/{id}/attachments/{attachment_id}
DELETE /api/v1/training/waivers/requests/{id}/attachments/{attachment_id}
GET    /api/v1/training/waivers/requests/policy                  # The policy; routing fields for training.manage only
GET    /api/v1/training/waivers/requests/policy/positions        # Positions that can be named as deciders
GET    /api/v1/training/waivers/requests/policy/alternate        # Members who can be the Chief's alternate
PUT    /api/v1/training/waivers/requests/policy                  # Change the policy
```

Attendance waiver requests for a recurring series _(2026-12-11, #5146)_:

```
POST   /api/v1/training/waivers/requests/series                     # Every session's request, all or none
POST   /api/v1/training/waivers/requests/series/with-attachments    # Same, documents copied onto each request
POST   /api/v1/meetings/waiver-requests/series                      # Business-meeting series
```

`AttendanceWaiverService.submit_series` takes up to 365 events
(`MAX_RECURRING_OCCURRENCES`) of one series, all in the caller's org, locks the
member then each event in start order, and inserts every request in one
savepoint, so a refusal (naming the session's title and date) leaves none.
The requests share `attendance_waiver_requests.series_batch_id`. Each decider
gets one prompt (metadata `waiver_series_batch_id`) and one email
(`AttendanceWaiverEmails.send_for_series`) with a single **Review requests**
link; the prompt is archived once nothing in the batch is pending. A second
submission of the same series is refused by the per-session assessment or the
unique `live_key`.

Added 2026-12-15 (each for both workflows; the meeting routes are under
`/api/v1/meetings/waiver-requests`):

```
POST   /api/v1/training/waivers/requests/series/{batch_id}/withdraw   # The member's own: withdraws the listed pending requests of a series; one email per decider for the batch (#5279)
GET    /api/v1/training/waivers/requests?series={batch_id}             # The decider queue narrowed to one series, for "Show all sessions" (#5277)
GET    /api/v1/training/waivers/requests/report                        # Every request, filtered by date_from, date_to, status; paged (training.manage; meetings.manage for meetings) (#5289)
GET    /api/v1/training/waivers/requests/report/export                 # The same rows as CSV, department clock; no reason or category (#5289)
```

Each report page and export writes an audit event. Closing warnings
(#5283, #5296): `services/attendance_waiver_closing_reminders.py`, driven
hourly by `scheduled_tasks.run_attendance_waiver_closing_reminders`, sends
from 08:00 on the department's clock (`SEND_FROM_HOUR`) a list to each
decider two days before a pending request's last open day and on that day,
escalates the last day to the Chief (and the President for meetings), and
reminds a member whose request waits on their answer or confirmation. Each
send is claimed in `attendance_waiver_closing_reminders`, unique on
`(request_id, stage, closes_on)` (migration `28d4027b4355`). _(2026-12-17,
#5392)_ Filing also escalates: `submit` and `submit_series` call
`AttendanceWaiverClosingReminders.escalate_new` after the commit and the
deciders' notices, at any hour, for a request filed on or after its warning
day. It claims the same `escalation` row, so whichever of filing and sweep
runs first sends it and the other sends nothing; a failure is logged and
never fails the filing, and the sweep remains the fallback. _(2026-12-20)_
Such a request is now escalated only after five minutes pending (`SETTLE`,
`settled`), by `run_attendance_waiver_escalations` every minute
(`escalate_settled`, at any hour); the sweep applies the same wait, and
filing sends it only for a request that closes sooner, or within
`SETTLE_MARGIN` (two minutes) of settling. Withdrawing and asking
again files a new request, which restarts the wait.

### Department Qualifications _(2026-12-11, #5150)_

```
GET    /api/v1/qualifications                               # Built-in + department catalogue with holders, seats, courses (training.manage, members.manage or scheduling.manage)
POST   /api/v1/qualifications/department                    # Define one (training.manage)
PUT    /api/v1/qualifications/department/{id}               # Rename / describe; description required, null clears (training.manage)
DELETE /api/v1/qualifications/department/{id}               # 409 while held, listed by a seat, certified by a course or a seat's trainer card
GET    /api/v1/users/{user_id}/qualifications               # members.manage or training.manage; rows carry department_defined, source, training_supported
PUT    /api/v1/users/{user_id}/qualifications/{code}        # members.manage any code; training.manage only a dept_ code
DELETE /api/v1/users/{user_id}/qualifications/{code}        # same gate; ?source=manual|training_record names the card, a stale repeat is a 409
```

- Table `organization_qualifications`; code `dept_<slug>` derived once and
  never changed; `name_key` (`utf8mb4_bin`) unique per org; at most 100 per
  department. A name may not be a built-in code or label or look like a
  `dept_` code.
- A department code clears only a custom seat whose `qualifications` names
  it, never a built-in seat. `CustomPositionSchema` refuses a custom seat
  named after a built-in seat, alias or training seat.
- `POST`/`PATCH /training/courses`: moving `grants_qualification` to or from a
  built-in code also needs `members.manage` (403).
- `training_records.granted_qualification`, `granted_by_course_id`,
  `granted_expiration_months` stamp what a completion conferred, so changing
  a course's **Certifies** is prospective and voiding, unmapping, unlinking or
  undoing an import settles the card from the stamps.
- `member_qualifications.training_supported`, `training_granted_on`,
  `training_expires_on` keep training's window beside an officer-entered card
  (qualified while either is in force).

### External Training Integration

All of these endpoints require `training.manage`. A manual sync request
queues background work; poll sync logs for the result. Filter the imports
list by `sync_log_id` to see the completions whose latest sync was that run.

```
GET    /api/v1/training/external/providers                 # List providers
GET    /api/v1/training/external/providers/{id}            # Get provider detail
POST   /api/v1/training/external/providers                 # Create provider
PATCH  /api/v1/training/external/providers/{id}            # Update provider
DELETE /api/v1/training/external/providers/{id}            # Delete provider
POST   /api/v1/training/external/providers/{id}/test       # Test connection
POST   /api/v1/training/external/providers/{id}/sync       # Trigger sync
POST   /api/v1/training/external/providers/{id}/sync-categories  # Fetch the provider's category catalog
POST   /api/v1/training/external/providers/{id}/upload-report    # Import a provider report file
GET    /api/v1/training/external/providers/{id}/sync-logs  # Sync logs
GET    /api/v1/training/external/providers/{id}/category-mappings  # Category mappings
PATCH  /api/v1/training/external/providers/{id}/category-mappings/{mappingId}  # Update mapping
GET    /api/v1/training/external/providers/{id}/course-mappings    # Course mappings
PATCH  /api/v1/training/external/providers/{id}/course-mappings/{mappingId}    # Update course mapping
GET    /api/v1/training/external/providers/{id}/user-mappings  # User mappings
PATCH  /api/v1/training/external/providers/{id}/user-mappings/{mappingId}  # Update mapping
GET    /api/v1/training/external/providers/{id}/imports    # Import records list
POST   /api/v1/training/external/providers/{id}/imports/{importId}/import  # Import single
POST   /api/v1/training/external/providers/{id}/imports/bulk  # Bulk import (up to 500 ids)
POST   /api/v1/training/external/providers/{id}/imports/import-matched  # Import all pending records whose member is mapped
```

### Shift Completion Reports

```
POST   /api/v1/training/shift-reports                      # File a shift report (training.manage, or the shift's own Shift Officer)
POST   /api/v1/training/shift-reports/batch                # Create reports for every crew member on a shift
GET    /api/v1/training/shift-reports/shift-crew/{shift_id}  # Crew on a shift with enrollment and report status
GET    /api/v1/training/shift-reports/shift-preview/{shift_id}/{trainee_id}  # Preview auto-populated shift data (training.manage)
GET    /api/v1/training/shift-reports/my-reports            # My reports (trainee)
GET    /api/v1/training/shift-reports/my-stats              # My aggregate stats (trainee)
GET    /api/v1/training/shift-reports/by-officer            # Reports filed by current officer (training.manage)
GET    /api/v1/training/shift-reports/all                   # All reports (filterable, training.manage)
GET    /api/v1/training/shift-reports/by-status             # Reports by review status (training.manage)
GET    /api/v1/training/shift-reports/officer-analytics     # Analytics; scope=mine (default) or scope=department (+training.view_analytics)
GET    /api/v1/training/shift-reports/trainee/{user_id}     # Reports for specific trainee (training.manage)
GET    /api/v1/training/shift-reports/trainee/{user_id}/stats  # Trainee aggregate stats (training.manage)
GET    /api/v1/training/shift-reports/pending-review        # Reports awaiting review (training.manage)
GET    /api/v1/training/shift-reports/review-access              # What the caller may review
GET    /api/v1/training/shift-reports/flagged               # Flagged reports for follow-up (training.manage)
GET    /api/v1/training/shift-reports/drafts                # Auto-created drafts (all with training.manage; otherwise the caller's own)
POST   /api/v1/training/shift-reports/drafts/submit-all    # Submit all drafts at once
GET    /api/v1/training/shift-reports/{id}                  # Report detail (trainee, filing officer, or training.manage)
PUT    /api/v1/training/shift-reports/{id}                  # Update a draft (filing officer)
POST   /api/v1/training/shift-reports/{id}/acknowledge     # Trainee acknowledges report
POST   /api/v1/training/shift-reports/{id}/review          # Review/approve/flag report (training.manage)
POST   /api/v1/training/shift-reports/batch-review         # Batch approve/flag up to 100 reports (training.manage)
```

### Shift Evaluations

```
GET    /api/v1/training/shift-evaluation-templates               # Evaluation forms
POST   /api/v1/training/shift-evaluation-templates               # Create a form
GET    /api/v1/training/shift-evaluation-templates/example       # The example form
GET    /api/v1/training/shift-evaluation-templates/settings      # Department settings
PATCH  /api/v1/training/shift-evaluation-templates/settings      # Change them
GET|PUT|DELETE /api/v1/training/shift-evaluation-templates/{id}  # One form
GET    /api/v1/training/shift-evaluations/mine                   # The caller's own evaluations
GET    /api/v1/training/shift-evaluations/members/{user_id}      # One member's evaluations
GET    /api/v1/training/shift-evaluations/{id}                   # One evaluation
GET    /api/v1/training/shift-evaluations/shifts/{shift_id}      # A department shift's evaluations
GET|PUT /api/v1/training/shift-evaluations/shifts/{shift_id}/members/{user_id}/{scope_key}
GET    /api/v1/training/shift-evaluations/external/outstanding   # Outside shifts still to evaluate
GET    /api/v1/training/shift-evaluations/external/{external_shift_id}
GET|PUT /api/v1/training/shift-evaluations/external/{external_shift_id}/{scope_key}
GET|POST|DELETE /api/v1/training/shift-evaluations/preceptor-links/{id}  # The no-login link for an outside preceptor
POST   /api/v1/training/shift-evaluations/preceptor-links/{id}/send      # Email it
```

### Module Configuration

```
GET    /api/v1/training/module-config/config               # Get module config
PUT    /api/v1/training/module-config/config               # Update module config (training.configure or training.manage)
GET    /api/v1/training/module-config/visibility           # Get member visibility settings
GET    /api/v1/training/module-config/my-training          # Get my training summary
GET    /api/v1/training/module-config/my-training/export   # Export my own training history (CSV/PDF)
GET    /api/v1/training/module-config/my-training/records        # My training records
GET    /api/v1/training/module-config/members/{user_id}/requirements  # One member's requirements, for officers
GET    /api/v1/training/module-config/skill-names          # Active SkillEvaluation names for skill linkage (training.configure or training.manage)
```

### Skills Testing

```
GET    /api/v1/training/skills-testing/templates              # List templates — limit (max 500)/offset
POST   /api/v1/training/skills-testing/templates              # Create template
GET    /api/v1/training/skills-testing/templates/{id}         # Get template detail
PUT    /api/v1/training/skills-testing/templates/{id}         # Update template
DELETE /api/v1/training/skills-testing/templates/{id}         # Archive template
POST   /api/v1/training/skills-testing/templates/{id}/publish # Publish template
POST   /api/v1/training/skills-testing/templates/{id}/duplicate # Duplicate template
GET    /api/v1/training/skills-testing/library                # Built-in skill sheet library (training.manage)
POST   /api/v1/training/skills-testing/library/{slug}/import  # Import a library sheet as a template (training.manage)
GET    /api/v1/training/skills-testing/candidates?q=          # Candidate lookup by name (training.view or training.manage)
GET    /api/v1/training/skills-testing/tests                  # List tests — paged {items, total}; limit (50, max 200)/offset, search, date_from/date_to, pending_validation
GET    /api/v1/training/skills-testing/tests/export/csv       # CSV export — date_from + date_to required, at most 366 days apart (training.manage)
POST   /api/v1/training/skills-testing/tests                  # Create test
GET    /api/v1/training/skills-testing/tests/{id}             # Get test detail
PUT    /api/v1/training/skills-testing/tests/{id}             # Update test (save progress; accepts expected_version)
POST   /api/v1/training/skills-testing/tests/{id}/complete    # Complete test & calculate results
POST   /api/v1/training/skills-testing/tests/{id}/validate    # Validate a member-run official result (training.manage)
POST   /api/v1/training/skills-testing/tests/bulk-validate    # Validate up to 50 results in one action (training.manage)
POST   /api/v1/training/skills-testing/tests/{id}/return      # Send an unvalidated result back to its examiner (training.manage)
DELETE /api/v1/training/skills-testing/tests/{id}             # Delete — PRACTICE ONLY (refuses official tests) (training.manage)
DELETE /api/v1/training/skills-testing/tests/{id}/discard     # Discard practice test (candidate, examiner or officer)
POST   /api/v1/training/skills-testing/tests/{id}/release     # Release a withheld result (idempotent) (training.manage)
POST   /api/v1/training/skills-testing/tests/{id}/cancel      # Close out an UNSCORED evaluation
POST   /api/v1/training/skills-testing/tests/{id}/void        # Withdraw a SCORED official result; reason required (training.manage)
GET    /api/v1/training/skills-testing/tests/{id}/viewers     # Named viewers (training.manage)
POST   /api/v1/training/skills-testing/tests/{id}/viewers     # Add a named viewer (training.manage)
DELETE /api/v1/training/skills-testing/tests/{id}/viewers/{user_id}  # Remove a named viewer (training.manage)
POST   /api/v1/training/skills-testing/tests/{id}/email-results  # Email test results; disclosure resolved for the RECIPIENT (training.manage)
GET    /api/v1/training/skills-testing/summary                # Department-wide statistics (excludes voided)
```

> **`PUT /tests/{id}` accepts `expected_version`.** A stale value is refused
> with **`409`**; clients that omit it are not version-checked. **A refusal to
> read a withheld or out-of-scope test is always `404`, never `403`** — a 403
> would announce that a result exists and is being withheld. **Creating a test
> needs no `training.manage`** — practice or official. What an official test
> needs is an officer's **validation** before it counts, and that is where the
> requirement's `max_attempts` is spent; creation still checks the cap so an
> examiner is refused before running an evaluation that could not count.

**Candidate lookup.** `GET /candidates?q=` exists because examining is open
to every member while `GET /users` needs `users.view`. It returns
`[{ id, name }]`. Officers with `training.manage` also receive a
`member_reference` containing the membership number when one is assigned,
so they can distinguish people with the same display name. The lookup does
not return usernames or email addresses. `q` is required, at least 2 characters;
whitespace-only is `422`; `LIKE` wildcards are escaped; results are capped at
**15**; scope is the caller's organization, active, not deleted, matched on
first + last name or preferred + last name.

**Validation.** Until `validated_at` is set, an official test is a
submission: it credits no pipeline requirement, spends no attempt and is out
of the summary's pass rate and average score; the candidate sees it as
awaiting validation with the outcome withheld. A member cannot examine
themselves on an official test (`400`). `SkillTestResponse` carries
`validated_at`, `validated_by`, `validated_by_name` and `pending_validation`;
`SkillTestListResponse` carries `validated_at` and `pending_validation`;
`SkillTestingSummaryResponse.pending_validation` is `0` for readers who
cannot validate. Columns: `skill_tests.validated_at`,
`skill_tests.validated_by` (`users.id`, `ON DELETE SET NULL`), index
`idx_skill_test_org_validation` (`organization_id`, `is_practice`,
`validated_at`).

**Pipeline link.** Templates and tests carry a nullable `requirement_id`,
validated as a requirement in the caller's organization on template
create/update and test create/update. A test takes the body's
`requirement_id`, else inherits the template's. A validated **pass** on a
non-practice test runs the program progress updater (percentage, completion,
rollup, phase advancement); a fail, a practice test or a test with no link
does nothing to the pipeline.

**Listing.** `GET /tests` returns `{ items, total }`, newest first
(`created_at DESC, id DESC`); `total` counts what the caller may see. The
list's date filter and the CSV export share one date,
`COALESCE(completed_at, created_at)`. `GET /templates` is a bare list
ordered by name (limit default and cap 500).

### Knowledge Tests

```
GET    /api/v1/training/knowledge-tests                    # List tests
POST   /api/v1/training/knowledge-tests                    # Create test: settings, requirement_ids, bank_ids, draw_rules (training.manage)
GET    /api/v1/training/knowledge-tests/{id}               # Test detail (questions and keys only for authors)
PATCH  /api/v1/training/knowledge-tests/{id}               # Update / publish / archive; requirement_ids, bank_ids, draw_rules replace the set (training.manage)
DELETE /api/v1/training/knowledge-tests/{id}               # Delete a test with no attempts (training.manage)
GET    /api/v1/training/knowledge-tests/{id}/usage         # Linked requirements and pipelines, incl. milestones (training.manage)
POST   /api/v1/training/knowledge-tests/{id}/questions     # Add a question (training.manage)
PUT    /api/v1/training/knowledge-tests/{id}/questions/{question_id}  # Update a question (training.manage)
DELETE /api/v1/training/knowledge-tests/{id}/questions/{question_id}  # Remove a question (training.manage)
POST   /api/v1/training/knowledge-tests/{id}/scenarios     # Add a scenario block (training.manage)
PUT    /api/v1/training/knowledge-tests/{id}/scenarios/{scenario_id}  # Update a scenario (training.manage)
DELETE /api/v1/training/knowledge-tests/{id}/scenarios/{scenario_id}  # Remove a scenario (training.manage)
GET    /api/v1/training/knowledge-tests/{id}/retake-unlocks           # Retake unlocks granted, newest first (training.manage)
POST   /api/v1/training/knowledge-tests/{id}/retake-unlocks           # Unlock one retake for a member (training.manage)
DELETE /api/v1/training/knowledge-tests/{id}/retake-unlocks/{unlock_id}  # Withdraw an unused unlock (training.manage)
POST   /api/v1/training/knowledge-tests/{id}/attempts      # Start, or resume the open attempt (server draws the paper)
GET    /api/v1/training/knowledge-tests/{id}/attempts      # Attempts on a test
GET    /api/v1/training/knowledge-tests/attempts/{attempt_id}          # One attempt
PUT    /api/v1/training/knowledge-tests/attempts/{attempt_id}/answers  # Save answers (locked answers are final)
POST   /api/v1/training/knowledge-tests/attempts/{attempt_id}/evidence/{question_id}  # Upload a file/video answer
DELETE /api/v1/training/knowledge-tests/attempts/{attempt_id}/evidence/{evidence_id}  # Remove an uploaded file
GET    /api/v1/training/knowledge-tests/attempts/{attempt_id}/evidence/{evidence_id}/download  # Ranged download
POST   /api/v1/training/knowledge-tests/attempts/{attempt_id}/leave    # Member left an open test: leave_id, seconds_ago, unsaved answers; submits it at the limit
POST   /api/v1/training/knowledge-tests/attempts/{attempt_id}/return   # Member came back: ends that leave
POST   /api/v1/training/knowledge-tests/attempts/{attempt_id}/submit   # Submit for grading
POST   /api/v1/training/knowledge-tests/attempts/{attempt_id}/review   # Grade, override, finalize; not one's own attempt (training.manage)
GET    /api/v1/training/knowledge-tests/review-queue                   # Attempts awaiting review, oldest first (training.manage)

GET|POST          /api/v1/training/knowledge-test-library/categories                 # Topic categories (training.manage)
PUT|DELETE        /api/v1/training/knowledge-test-library/categories/{category_id}
GET|POST          /api/v1/training/knowledge-test-library/banks                      # Reusable question banks (training.manage)
GET|PATCH|DELETE  /api/v1/training/knowledge-test-library/banks/{bank_id}            # A bank in use by a published test is protected
POST              /api/v1/training/knowledge-test-library/banks/{bank_id}/questions
PUT|DELETE        /api/v1/training/knowledge-test-library/banks/{bank_id}/questions/{question_id}
POST              /api/v1/training/knowledge-test-library/banks/{bank_id}/scenarios
PUT|DELETE        /api/v1/training/knowledge-test-library/banks/{bank_id}/scenarios/{scenario_id}
```

_(2026-12-17, #5347)_ Grading is server-side in
`services/knowledge_test_grading.py` (19 question types; partial or
all-or-nothing per question; open-ended and file/video answers, and short
text, fill-in-the-blank or numeric answers set for officer review, wait as
`pending`). Draws are `services/knowledge_test_draw.py` (a scenario is one
unit; topic and type quotas); calculated-numeric formulas go through the AST
whitelist in `utils/safe_formula.py`, never `eval`. Evidence is stored in the
`TRAINING_RECORDS` storage area: 50 MiB a file, 250 MiB an attempt, 50 GiB a
department, reserved in `knowledge_test_evidence_reservations` before the
upload is written. Each linked requirement freezes its own pass mark on the
attempt (`knowledge_test_attempt_requirements.passing_score`) when the attempt
starts, and compliance reads that mark. `/training/knowledge-test-library` is
in `UNCACHEABLE_PREFIXES` because it returns answer keys.
_(2026-12-27, #5832)_ `knowledge_tests.leave_limit` (null means record only) is
copied to each attempt when it starts, beside `leaves` and `ended_by_leaving`
(migration `e7a42c91d5b6`). Both leave routes serve only the member sitting the
test and need no permission; `leave` is safe to repeat, because the browser
sends the same `leave_id` again. The engine's own migration is
`7523f55d879b`; see [UPGRADING](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).

### Skill Evaluations

```
GET    /api/v1/training/skill-evaluations                  # List skill evaluation definitions
POST   /api/v1/training/skill-evaluations                  # Create
GET    /api/v1/training/skill-evaluations/{id}             # Get one
PATCH  /api/v1/training/skill-evaluations/{id}             # Update
DELETE /api/v1/training/skill-evaluations/{id}             # Delete
POST   /api/v1/training/skill-evaluations/{id}/check-evaluator  # Can the caller evaluate this skill?
```

### Recertification Tracking

```
GET    /api/v1/training/recertification/pathways           # List recertification pathways
POST   /api/v1/training/recertification/pathways           # Create pathway (training.manage)
PATCH  /api/v1/training/recertification/pathways/{id}      # Update pathway (training.manage)
GET    /api/v1/training/recertification/tasks/me           # My renewal tasks
POST   /api/v1/training/recertification/generate-tasks     # Generate tasks for members (training.manage)
```

### Instructor Management

```
GET    /api/v1/training/instructors/qualifications         # List instructor qualifications (training.view_all or training.manage)
POST   /api/v1/training/instructors/qualifications         # Create qualification (training.manage)
PATCH  /api/v1/training/instructors/qualifications/{id}    # Update qualification (training.manage)
GET    /api/v1/training/instructors/qualifications/{courseId}/qualified  # Find qualified instructors
GET    /api/v1/training/instructors/validate/{userId}/{courseId}  # Validate instructor
```

### Training Effectiveness

```
POST   /api/v1/training/effectiveness/evaluations          # Submit evaluation
GET    /api/v1/training/effectiveness/evaluations          # List evaluations
GET    /api/v1/training/effectiveness/summary/{courseId}    # Course effectiveness summary
```

_(2026-12-12, #5164)_ The summary is scoped like the list (TRX-3): an officer
(`can_view_officer_training_data`) gets the whole course, anyone else only
their own evaluations. It declares `response_model=TrainingEffectivenessSummary`
and `courseId` is a UUID, so a malformed id is a 422. No screen calls it today.

### Multi-Agency Training

```
GET    /api/v1/training/multi-agency                       # List multi-agency sessions (training.view_all or training.manage)
POST   /api/v1/training/multi-agency                       # Create multi-agency session (training.manage)
PATCH  /api/v1/training/multi-agency/{id}                  # Update session (training.manage)
```

### xAPI Integration

```
POST   /api/v1/training/xapi/statements                    # Take in one xAPI statement (training.manage)
POST   /api/v1/training/xapi/statements/batch              # Take in a batch of statements (training.manage)
POST   /api/v1/training/xapi/process                       # Turn unprocessed statements into training records (training.manage)
```

### Competency Management

```
GET    /api/v1/training/competency/matrices                # List competency matrices
POST   /api/v1/training/competency/matrices                # Create competency matrix (training.manage)
PATCH  /api/v1/training/competency/matrices/{id}           # Update matrix (training.manage)
GET    /api/v1/training/competency/department              # Department competency heat-map (training.manage)
GET    /api/v1/training/competency/members/{userId}        # Member competencies (training.manage)
GET    /api/v1/training/competency/me                      # My competencies
```

### Training Reports

```
POST   /api/v1/training/reports/export                     # Export report (returns file) (training.manage)
GET    /api/v1/training/reports/compliance-forecast         # Compliance forecast (training.manage)
```

### Training Record Attachments

```
GET    /api/v1/training/records/{id}/attachments                       # List attachments (metadata only, no file paths)
POST   /api/v1/training/records/{id}/attachments                       # Upload attachment (multipart, ≤25MB, magic-byte type check, malware scan)
GET    /api/v1/training/records/{id}/attachments/{entry}/download       # Download a stored attachment by id (or a legacy index)
DELETE /api/v1/training/records/{id}/attachments/{entry}                # Remove a file uploaded to the record (training.manage: any; member: own uploads; never an approved certificate or a voided record)
```

Access is the record owner or `training.manage`.

### Compliance Officer

```
GET    /api/v1/compliance/iso-readiness                    # ISO readiness assessment
POST   /api/v1/compliance/attestations                     # Submit attestation
GET    /api/v1/compliance/attestations                     # List attestations
GET    /api/v1/compliance/annual-report                    # Generate annual report
POST   /api/v1/compliance/annual-report/export             # Export annual report (returns file)
GET    /api/v1/compliance/contributed-hours                # Contributed hours (training.manage, reports.view or compliance.view)
GET    /api/v1/compliance/record-completeness              # Check record completeness
GET    /api/v1/compliance/incomplete-records                # List incomplete records
```

Every route here other than `contributed-hours` requires `training.manage`.

**Attestations carry the server's figure.** `POST /compliance/attestations`
takes `period_type` (`annual` / `quarterly`), `period_year`,
`period_quarter` (1–4 for quarterly), `notes`, `areas_reviewed` and
`exceptions` — no percentage; one sent by a client is ignored. The server
records the department compliance percentage as of the period's last day (or
today for a running period) with `compliance_as_of`, refuses a period that
has not started (`400`), and records no figure when nobody is graded.

---

## Data Model

### Database Tables

| Table                                                                                  | Model                                                         | Description                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `training_categories`                                                                  | TrainingCategory                                              | Course categories (EMS, Fire, Hazmat, etc.) with custom colors and optional `registry_code` for NREMT NCCR linkage                                                                                          |
| `training_courses`                                                                     | TrainingCourse                                                | Course definitions with hours, certification flag, expiration months. `program_id` (nullable) records the pipeline this course's cohorts enrol into                                                         |
| `course_classes`                                                                       | CourseClass                                                   | Syllabus of a multi-class course: ordered classes, each linked to a catalog course (`class_course_id`, NOT NULL) and timed by `day_offset` + local `start_time`. Unique on (`course_id`, `sequence`)        |
| `course_cohorts`                                                                       | CourseCohort                                                  | One scheduled run of a multi-class course: start date, meeting days, date-roll policy, blackout dates, linked pipeline                                                                                      |
| `course_cohort_classes`                                                                | CourseCohortClass                                             | A syllabus row materialized onto real UTC dates, linked to its `event_id` (`SET NULL`, unique) and `training_session_id`; `makeup_for_class_id` marks a make-up. Unique on (`cohort_id`, `course_class_id`) |
| `course_cohort_members`                                                                | CourseCohortMember                                            | Cohort roster; `enrollment_id` ties each member to the ProgramEnrollment tracking their progress. Unique on (`cohort_id`, `user_id`)                                                                        |
| `course_cohort_missed_classes`                                                         | CohortMissedClass                                             | The decision (credit or make-up) for each class held before a late joiner was added                                                                                                                         |
| `training_records`                                                                     | TrainingRecord                                                | Individual completions with rank/station snapshots, `category_id`, `start_time`, `source_event_id`, `attachments` JSON and `alert_{90,60,30,7}_sent_at` / `escalation_sent_at` expiry-alert stamps          |
| `training_requirements`                                                                | TrainingRequirement                                           | Requirement definitions with type, frequency, targeting, `recency_days`, `include_current_month`, `shift_credited`, `credited_seat`, `name_match_until`, grandfathering dates, `allows_external_credit`     |
| `training_sessions`                                                                    | TrainingSession                                               | Scheduled training events with instructor assignment, location, `counts_toward_certification`                                                                                                               |
| `training_approvals`                                                                   | TrainingApproval                                              | Session approval workflow with token-based email approval; `reminder_sent_at` stamps the 7- and 14-day sign-off reminders                                                                                   |
| `training_credit_duplicate_flags`                                                      | TrainingCreditDuplicateFlag                                   | A finalize's record paired with a self-report or hand-entered record of the same class and day; `match_reason`, `resolution` (`kept_both`)                                                                  |
| `training_programs`                                                                    | TrainingProgram                                               | Structured curricula (phases, flexible; sequential as a legacy stored value)                                                                                                                                |
| `program_phases`                                                                       | ProgramPhase                                                  | Ordered phases within programs; `requires_manual_advancement`                                                                                                                                               |
| `program_requirements`                                                                 | ProgramRequirement                                            | Requirements linked to program phases                                                                                                                                                                       |
| `program_milestones`                                                                   | ProgramMilestone                                              | Key checkpoints in program progression                                                                                                                                                                      |
| `program_enrollments`                                                                  | ProgramEnrollment                                             | Member enrollment in programs with status tracking and `target_completion_date`                                                                                                                             |
| `requirement_progress`                                                                 | RequirementProgress                                           | Per-member progress toward program requirements; `started_at` stamps the move to in progress                                                                                                                |
| `requirement_progress_credits`                                                         | RequirementProgressCredit                                     | Idempotency ledger — one row per automated accrual, unique on (progress, source type, source id)                                                                                                            |
| `skill_evaluations`                                                                    | SkillEvaluation                                               | Skill evaluation definitions (also the target of shift-report skill linkage)                                                                                                                                |
| `skill_checkoffs`                                                                      | SkillCheckoff                                                 | Individual skill check-off completions                                                                                                                                                                      |
| `skill_templates`                                                                      | SkillTemplate                                                 | Skills testing template definitions (sections, criteria, scoring, disclosure overrides)                                                                                                                     |
| `skill_tests`                                                                          | SkillTest                                                     | Skills test sessions with scores, results, template snapshot, `version`, validation stamps                                                                                                                  |
| `skill_test_viewers`                                                                   | SkillTestViewer                                               | Named viewers granted sight of one test's result                                                                                                                                                            |
| `knowledge_tests`                                                                      | KnowledgeTest                                                 | Online written tests                                                                                                                                                                                        |
| `knowledge_test_questions`                                                             | KnowledgeTestQuestion                                         | A question owned by one test or one bank (check constraint), with type-specific `config`, topic and scenario position                                                                                       |
| `knowledge_test_attempts`                                                              | KnowledgeTestAttempt                                          | One member's sitting of a test: frozen paper, answers, per-question results, `attempt_number`                                                                                                               |
| `knowledge_topic_categories`                                                           | KnowledgeTopicCategory                                        | Topic labels for questions and scenarios, used by draw quotas                                                                                                                                               |
| `knowledge_question_banks`                                                             | KnowledgeQuestionBank                                         | Reusable question banks                                                                                                                                                                                     |
| `knowledge_test_bank_links`                                                            | KnowledgeTestBankLink                                         | Banks a test draws from                                                                                                                                                                                     |
| `knowledge_test_requirement_links`                                                     | KnowledgeTestRequirementLink                                  | Requirements a test counts toward (up to 25)                                                                                                                                                                |
| `knowledge_test_scenarios`                                                             | KnowledgeTestScenario                                         | Scenario blocks on a test or bank, with optional locked progression                                                                                                                                         |
| `knowledge_test_draw_rules`                                                            | KnowledgeTestDrawRule                                         | Draw quotas by bank, topic and/or question type                                                                                                                                                             |
| `knowledge_test_attempt_requirements`                                                  | KnowledgeTestAttemptRequirement                               | Requirements an attempt counts toward, each with the pass mark frozen at start                                                                                                                              |
| `knowledge_test_retake_unlocks`                                                        | KnowledgeTestRetakeUnlock                                     | One-use officer retake unlocks                                                                                                                                                                              |
| `knowledge_test_evidence`                                                              | KnowledgeTestEvidence                                         | Files uploaded as file/video answers                                                                                                                                                                        |
| `knowledge_test_evidence_reservations`                                                 | KnowledgeTestEvidenceReservation                              | Bytes held against the attempt and department budgets while an upload is written                                                                                                                            |
| `training_module_configs`                                                              | TrainingModuleConfig                                          | Member visibility (`show_*`), report form toggles (`form_show_*`), apparatus-type skills/tasks, rating scale, `report_review_required`, `allow_member_report_export`                                        |
| `self_report_configs`                                                                  | SelfReportConfig                                              | Self-report form configuration, including `attachment_retention_days`                                                                                                                                       |
| `training_submissions`                                                                 | TrainingSubmission                                            | Self-reported training awaiting review, with `start_time` and attachments                                                                                                                                   |
| `shift_completion_reports`                                                             | ShiftCompletionReport                                         | Post-shift trainee reports                                                                                                                                                                                  |
| `training_waivers`                                                                     | TrainingWaiver                                                | Waivers (type, period — `end_date` NULL = permanent, `requirement_ids` NULL = all)                                                                                                                          |
| `external_training_providers`                                                          | ExternalTrainingProvider                                      | External provider configurations                                                                                                                                                                            |
| `external_category_mappings`                                                           | ExternalCategoryMapping                                       | Map external categories to internal                                                                                                                                                                         |
| `external_course_mappings`                                                             | ExternalCourseMapping                                         | Map external courses to internal                                                                                                                                                                            |
| `external_user_mappings`                                                               | ExternalUserMapping                                           | Map external users to internal members                                                                                                                                                                      |
| `external_training_sync_logs`                                                          | ExternalTrainingSyncLog                                       | Sync history and status (including Target Solutions `review` runs)                                                                                                                                          |
| `external_training_imports`                                                            | ExternalTrainingImport                                        | Individual import records with status and `credit_hours` for CE credit preservation                                                                                                                         |
| `recertification_pathways`                                                             | RecertificationPathway                                        | Recertification pathway definitions                                                                                                                                                                         |
| `renewal_tasks`                                                                        | RenewalTask                                                   | Per-member renewal tasks                                                                                                                                                                                    |
| `competency_matrices`                                                                  | CompetencyMatrix                                              | Competency matrix definitions                                                                                                                                                                               |
| `member_competencies`                                                                  | MemberCompetency                                              | Per-member competency levels                                                                                                                                                                                |
| `instructor_qualifications`                                                            | InstructorQualification                                       | Instructor qualifications                                                                                                                                                                                   |
| `training_effectiveness_evaluations`                                                   | TrainingEffectivenessEvaluation                               | Kirkpatrick-level evaluations                                                                                                                                                                               |
| `multi_agency_trainings`                                                               | MultiAgencyTraining                                           | Joint training exercises                                                                                                                                                                                    |
| `training_session_requirements`                                                        | TrainingSessionRequirement                                    | Session-attendance requirements a session counts toward                                                                                                                                                     |
| `training_requirement_overrides`                                                       | TrainingRequirementOverride                                   | A Chief's override of one member's requirement: who, when, dates and encrypted reason; revoked, never deleted                                                                                               |
| `rolling_requirement_last_met`                                                         | RollingRequirementLastMet                                     | Last date a member met a rolling requirement, so each lapse is notified once                                                                                                                                |
| `training_unmet_since`                                                                 | TrainingUnmetSince                                            | The month-end a member was first seen short of a requirement nothing else dates; used by the monthly training emails                                                                                        |
| `training_course_links`, `training_course_link_records`                                | TrainingCourseLink, TrainingCourseLinkRecord                  | Course Links history and the values each record held before, for undo                                                                                                                                       |
| `program_milestone_items`, `program_milestone_achievements`                            | ProgramMilestoneItem, ProgramMilestoneAchievement             | The courses, skills tests or knowledge tests a milestone waits for, and one row per enrollment that reached it                                                                                              |
| `shift_evaluation_templates`, `shift_evaluations`, `shift_evaluation_links`            | ShiftEvaluationTemplate, ShiftEvaluation, ShiftEvaluationLink | Shift evaluation forms, the evaluations and preceptor links                                                                                                                                                 |
| `attendance_waiver_requests` and its `_actions`, `_attachments`, `_email_sends` tables | AttendanceWaiverRequest and related                           | Requests to be excused from one session or meeting, their history, documents and emails                                                                                                                     |
| `xapi_statements`                                                                      | XAPIStatement                                                 | xAPI statements received, and whether each has been processed                                                                                                                                               |
| `shifts`                                                                               | Shift                                                         | Shift definitions (used by shift completion reports)                                                                                                                                                        |
| `shift_attendance`                                                                     | ShiftAttendance                                               | Shift attendance records                                                                                                                                                                                    |
| `shift_calls`                                                                          | ShiftCall                                                     | Calls responded during shifts                                                                                                                                                                               |

`include_current_month` is also an organization default on
`compliance_configs` (NOT NULL, default true); the per-requirement column
overrides it. EVOC levels are defined in the Apparatus module (`evoc_levels`,
each optionally linked to the training program that certifies it).

### Key Relationships

```
Organization (1) ─┬─< TrainingCategory (many)
                   ├─< TrainingCourse (many) ─┬─< TrainingRecord (many)
                   │                           └─< CourseClass (many, the syllabus)
                   ├─< CourseCohort (many) ─┬─< CourseCohortClass (many)
                   │                        └─< CourseCohortMember (many)
                   ├─< TrainingRequirement (many)
                   ├─< TrainingProgram (many) ─< ProgramPhase ─< ProgramRequirement
                   │                           └─< ProgramEnrollment ─< RequirementProgress
                   ├─< TrainingSession (many) ─< TrainingApproval
                   ├─< SkillTemplate (many) ─< SkillTest (many)
                   ├─< KnowledgeTest (many) ─┬─< KnowledgeTestQuestion (many)
                   │                         └─< KnowledgeTestAttempt (many)
                   └─< ExternalTrainingProvider (many) ─< ExternalTrainingSyncLog

User (1) ─┬─< TrainingRecord (many)
           ├─< CourseCohortMember (many)
           ├─< ProgramEnrollment (many)
           ├─< SkillTest (as candidate or examiner)
           └─< RequirementProgress (many)

TrainingSession ─── Event (via event_id FK)
TrainingSession ─── Location (via location)
TrainingRecord ─── TrainingCourse (via course_id FK)
TrainingRecord ─── TrainingCategory (via category_id FK)
TrainingRecord ─── Event (via source_event_id; unique with user_id)
CourseClass ─── TrainingCourse (via class_course_id FK — the course this class teaches)
CourseCohortClass ─── Event + TrainingSession (SET NULL: the cohort class is the
                      stable identity, the event is its current realization)
CourseCohortMember ─── ProgramEnrollment (via enrollment_id FK)
MemberLeaveOfAbsence ──auto-link──> TrainingWaiver (unless exempt_from_training_waiver)
```

### Key Enums

| Enum                        | Values                                                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TrainingType`              | certification, continuing_education, skills_practice, orientation, refresher, specialty, policy_acknowledgment                                                          |
| `TrainingStatus`            | scheduled, in_progress, completed, cancelled, failed                                                                                                                    |
| `RequirementType`           | hours, courses, certification, shifts, calls, skills_evaluation, checklist, knowledge_test, evaluated_shifts, evaluated_calls, transports, refusals, session_attendance |
| `RequirementFrequency`      | annual, biannual, quarterly, monthly, one_time                                                                                                                          |
| `DueDateType`               | calendar_period, rolling, certification_period, fixed_date                                                                                                              |
| `ProgramStructureType`      | sequential (legacy; not offered in the pickers), phases, flexible                                                                                                       |
| `EnrollmentStatus`          | active, completed, expired, on_hold, withdrawn, failed                                                                                                                  |
| `RequirementProgressStatus` | not_started, in_progress, completed, verified, waived                                                                                                                   |
| `ProgressCreditSource`      | training_session, shift_report, external_import, officer_apply, shift_evaluation                                                                                        |
| `SubmissionStatus`          | draft, pending_review, approved, rejected, revision_requested                                                                                                           |
| `ExternalProviderType`      | vector_solutions, target_solutions, lexipol, i_am_responding, custom_api                                                                                                |
| `SyncStatus`                | pending, in_progress, completed, failed, partial                                                                                                                        |
| `TrainingWaiverType`        | leave_of_absence, medical, military, personal, administrative, new_member, other                                                                                        |
| `SkillTemplateStatus`       | draft, published, archived                                                                                                                                              |
| `SkillTestStatus`           | draft, in_progress, completed, cancelled, voided                                                                                                                        |

Two status fields are plain strings rather than enums:
`external_training_imports.import_status` (pending, imported, failed, skipped,
duplicate) and `instructor_qualifications.qualification_type` (instructor,
evaluator, lead_instructor, mentor).

---

## Data Flows

### Self-Reported Training Flow

```
Member submits training → POST /training/submissions/with-attachment
  → Status: pending_review
  → In-app notification to every active Training Officer
Officer reviews → POST /training/submissions/{id}/review
  → If approved: TrainingRecord created (attachments copied), counts toward compliance
      → optional: apply toward a pipeline requirement
  → If rejected: member notified with reason
  → If revision_requested: member can update and resubmit
Officer reverses → POST /training/submissions/{id}/reverse-approval
  → record voided, credit un-applied, submission reopened
```

### Program Enrollment Flow

```
Officer enrolls member → POST /training/programs/enrollments (searchable picker)
  → RequirementProgress records created for each program requirement
  → Status: active
Member progresses (any of):
  → Officer logs hours/shifts/calls/courses, or marks a requirement
    complete / in progress / reopened / verified (PATCH .../progress/{id})
  → Shift report approved (shifts/calls/hours/skills)
  → Training session approved (advances linked requirement, or the program's
    requirements in the session's category)
  → Skills test passed and validated against a linked requirement
  → Knowledge-test score recorded (online attempt or officer entry)
  → External import, where the requirement allows external credit
Each update recalculates overall % (average of required items) and
  auto-advances any completed phases (unless phase requires officer approval)
All required items met → Status: completed
  (falls back to active if progress later drops below 100%)
Past target_completion_date → Status: expired (on read, or daily 05:15 task)
  → POST .../enrollments/{id}/reopen returns it to active
```

### Skills Testing Flow

```
Admin creates template → POST /training/skills-testing/templates
  → Status: draft (cannot be used for testing yet)
Admin publishes → POST /training/skills-testing/templates/{id}/publish
  → Status: published (available for testing)
Examiner starts test → POST /training/skills-testing/tests
  → Any member may examine (auth-only)
  → Candidate chosen via GET /training/skills-testing/candidates?q=<name>
  → Timer starts, criteria loaded for scoring
Examiner scores criteria → PUT /training/skills-testing/tests/{id}
  → Real-time section scores and running total
  → Autosaves; a stale expected_version is refused with 409
  → Offline: queued on the device and sent on reconnect
Examiner completes → POST /training/skills-testing/tests/{id}/complete
  → Score calculated, pass/fail determined
  → Post-completion review screen with notes
  → If the examiner holds training.manage: validated in the same step
  → Otherwise: validated_at stays NULL — a submission, not a record
```

**Validation step (member-run tests only)**

```
Officer opens the review queue → GET /training/skills-testing/tests?pending_validation=true
  → Badge count comes from GET /summary → pending_validation

Officer accepts → POST /training/skills-testing/tests/{id}/validate
               (or POST /tests/bulk-validate, up to 50)
  → Requires training.manage; idempotent
  → Refused (400) if the officer is the candidate — separation of duties
  → Refused (400) for practice, voided, or not-yet-completed tests
  → Spends one attempt against the requirement's max_attempts
  → Credits the linked pipeline requirement if the test passed
  → Result becomes visible to the candidate under the template's
    disclosure rules, and enters the pass rate / average score

Officer returns → POST /training/skills-testing/tests/{id}/return
  → Back to the examiner at in_progress, marks intact; candidate not notified

Officer rejects → POST /training/skills-testing/tests/{id}/void
  → Keeps the submission and the reason it was refused
```

### Certification Expiry Alert Flow

```
Daily scheduled task (06:00) → cert_expiration_alerts
  → Runs CertAlertService.process_alerts for each organization
    (gated by the org's TRAINING_EXPIRY notification rule)
  → For each certification approaching expiration:
    90 days → alert to member (in-app + email)
    60 days → alert to member (in-app + email)
    30 days → alert to member + training officer (in-app + email CC)
    7 days  → alert to member + training + compliance (in-app + email CC)
    Expired → escalation to all officers (in-app + email CC)
  → Each tier sent only once (tracked by alert_{90,60,30,7}_sent_at, escalation_sent_at)
```

### Session Sign-Off Reminder Flow _(2026-11-23, #4623)_

```
Daily scheduled task (07:50) → training_approval_reminders
  → send_approval_reminders (app/services/training_approval_reminders.py) per organization
  → Picks each session's newest TrainingApproval still PENDING, token unexpired,
    event not cancelled, created 7+ days ago
    (a superseded approval — its link killed by a re-finalize — is never chased)
  → Day 7: first reminder while reminder_sent_at is NULL
    Day 14: second reminder while reminder_sent_at predates created_at + 14 days
    Then stops; an approval first seen past day 14 gets one email, not two
  → Claim = conditional UPDATE of reminder_sent_at, committed BEFORE the send
    (at most once: a re-run or second worker sends nothing; a crash loses one)
  → Email (training_approval_reminder template, switchable) to current
    training_officer role holders who take EmailKind.TRAINING_DUTIES; no SMS
```

### Waiver Adjustment Flow

```
Leave of Absence created → auto-creates linked training waiver
  (unless exempt_from_training_waiver = true)
Waiver active during evaluation period →
  → Count months the department's leave_month_rule excuses (any day under full_month)
  → Every month excused (fully_excused)? → completed, excused=True: counts
    as met, every screen reads "Excused" (2026-12-01)
  → active_months = MAX(total_months - waived_months, 0)  (no one-month floor, 2026-12-22)
  → adjusted_required = base_required × (active_months / total_months)
  → Applies to hours, shifts, calls requirements
  → Does NOT apply to certification or course completion requirements
```

---

## Frontend Services

The training module's service objects live in
`frontend/src/services/trainingServices.ts` (20 exported services), plus
`shiftCompletionService` and the waiver calls in
`frontend/src/services/adminServices.ts`:

| Service                          | API Prefix                             | Key Operations                                                                         |
| -------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------- |
| `trainingService`                | `/training`                            | CRUD for records, courses, categories, requirements; compliance summary/matrix; stats  |
| `externalTrainingService`        | `/training/external`                   | Provider CRUD, connection testing, sync, mappings, imports                             |
| `trainingProgramService`         | `/training/programs`                   | Programs, phases, milestones, enrollments, progress, registry import, export/import    |
| `trainingSessionService`         | `/training/sessions`                   | Session calendar, by-event lookup, mandatory tiers, finalization, token-based approval |
| `trainingSubmissionService`      | `/training/submissions`                | Self-reported submissions, attachments, config, review workflow                        |
| `shiftEvaluationTemplateService` | `/training/shift-evaluation-templates` | Shift evaluation forms and their settings                                              |
| `shiftEvaluationService`         | `/training/shift-evaluations`          | Filling in evaluations, outside shifts, preceptor links                                |
| `trainingModuleConfigService`    | `/training/module-config`              | Module visibility and configuration                                                    |
| `skillsTestingService`           | `/training/skills-testing`             | Templates, tests, completion, validation, viewers, practice mode                       |
| `recertificationService`         | `/training/recertification`            | Pathways, renewal tasks                                                                |
| `competencyService`              | `/training/competency`                 | Competency matrices, member competencies                                               |
| `instructorService`              | `/training/instructors`                | Qualifications, validation, qualified instructor lookup                                |
| `effectivenessService`           | `/training/effectiveness`              | Evaluations, course summaries                                                          |
| `multiAgencyService`             | `/training/multi-agency`               | Joint session CRUD                                                                     |
| `reportExportService`            | `/training/reports`                    | Report export, compliance forecast                                                     |
| `documentService`                | `/training/records/{id}`               | Record attachments                                                                     |
| `complianceOfficerService`       | `/compliance`                          | ISO readiness, attestations, annual report, record completeness                        |
| `complianceConfigService`        | `/compliance/config`                   | Compliance thresholds and profiles                                                     |
| `courseSyllabusService`          | `/training/courses/{id}/classes`       | Syllabus classes, reorder, autofill                                                    |
| `courseCohortService`            | `/training/cohorts`                    | Cohort preview, generation, schedule changes, roster, missed classes                   |
| `shiftCompletionService`         | `/training/shift-reports`              | Shift report filing, review, drafts, preview (in `adminServices.ts`)                   |

---

## Frontend State Management

### Zustand Store: `useSkillsTestingStore`

**File:** `frontend/src/stores/skillsTestingStore.ts`

| State                | Type                          | Description                                         |
| -------------------- | ----------------------------- | --------------------------------------------------- |
| `templates`          | `SkillTemplateListItem[]`     | All templates for the org                           |
| `currentTemplate`    | `SkillTemplate \| null`       | Currently viewed/edited template                    |
| `tests`              | `SkillTestListItem[]`         | The current page of tests                           |
| `testsTotal`         | `number`                      | Total matching tests (for paging)                   |
| `currentTest`        | `SkillTest \| null`           | Currently active test session                       |
| `activeTestTimer`    | `number`                      | Timer seconds for active test                       |
| `activeTestRunning`  | `boolean`                     | Whether timer is running                            |
| `activeSectionIndex` | `number`                      | Current section in active test                      |
| `summary`            | `SkillTestingSummary \| null` | Department statistics                               |
| `offlineState`       | `SkillsOfflineState \| null`  | Whether the test on screen has work waiting to sync |

**31 actions** covering template/test CRUD, scoring, validation (single and
bulk), return, void, release, timer management, summary loading and offline
sync (`handleSynced`).

`loadTests` accepts a `pending_validation` filter (the officer review queue).
`validateTest(id)` patches the matching list row in place — clearing
`pending_validation`, stamping `validated_at`, and writing through `result` and
`overall_score`, because the row carried a **withheld** outcome while the test
was pending and the validated response is the first time this reader sees the
real one.

---
