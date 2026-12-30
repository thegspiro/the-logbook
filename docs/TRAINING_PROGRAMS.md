# Training Programs Module

## Overview

The Training Programs module provides a comprehensive system for managing member training requirements, programs, and progress tracking. It supports multiple requirement types, phase-based progression, and integration with national/state training registries.

## Table of Contents

1. [Core Concepts](#core-concepts)
2. [User Roles](#user-roles)
3. [Features](#features)
4. [Multi-Class Courses & Cohorts](#multi-class-courses--cohorts)
5. [External Training Integration](#external-training-integration)
6. [Training Categories](#training-categories)
7. [Training Requirements](#training-requirements)
8. [Due Date Types](#due-date-types)
9. [Training Programs](#training-programs)
10. [Enrollment & Progress](#enrollment--progress)
11. [Member Experience](#member-experience)
12. [Training Officer Workflow](#training-officer-workflow)
13. [API Reference](#api-reference)
14. [Database Schema](#database-schema)
15. [Self-Reported Training](#self-reported-training)
16. [Shift Completion Reports](#shift-completion-reports)
17. [Member Training Page](#member-training-page-my-training)
18. [Member Visibility Configuration](#member-visibility-configuration)
19. [Training Reports](#training-reports)
20. [Cross-Module Integration Points](#cross-module-integration-points)
21. [Edge Cases & Special Handling](#edge-cases--special-handling)
22. [Recently Implemented Features](#recently-implemented-features)

---

## Core Concepts

### Training Requirements

Training requirements are individual training items that members must complete. They can be:

- **Hours-based**: Require a certain number of training hours
- **Course-based**: Require completion of specific courses
- **Certification-based**: Require obtaining certifications
- **Shift-based**: Require completing a number of shifts
- **Call-based**: Require responding to a number of calls
- **Skills evaluation**: Require demonstrating specific skills
- **Checklist**: Require completing a checklist of tasks
- **Session attendance**: Require attending sessions linked to the requirement
- **Shift evaluations**: Require evaluated shifts, evaluated calls, transports or refusals (see [Shift-Evaluation Requirements](#9-shift-evaluation-requirements))
- **Knowledge test**: Require a passing score on a knowledge test (taken online, or a paper exam's score entered by an officer)

**Existing members can be grandfathered** _(2026-10-03)_. A requirement may set
`new_member_cutoff_date`: members whose join date (hire date, else account
creation date) is before it are "existing members". With no
`existing_member_deadline` they are exempt outright; with one, an unmet
requirement reads `catch_up` until that date and counts neither for nor against
their standing. Saving an edit with `apply_to: "new_members_only"` keeps the
original for members who joined before the effective date
(`applies_to_joined_before`) and creates a copy carrying the change for everyone
after. All three columns are `NULL` on existing rows, which keeps the old
behaviour. Field-level detail is in `backend/app/docs/TRAINING_MODULE.md`
(TrainingRequirement → Grandfathering Fields); the officer's view is in
[Training & Certification › Existing Members](training/02-training.md#existing-members-exempting-or-giving-a-catch-up-deadline).

**Three requirement rules changed on 2026-10-05.**

- **Certification name matching is legacy-only.** A completed record whose
  course name merely contained a certification requirement's name used to credit
  it ("CPR Refresher" crediting "CPR"). That match survives only for records
  completed on or before the requirement's `name_match_until` date, which the
  upgrade set to the day it ran on every requirement that existed; a requirement
  created afterwards needs a linked course, the training type or the registry
  code. Since 2026-11-04 the legacy name match compares stored match keys (the
  name with case, spacing and punctuation removed), so a course name that only
  contains the requirement's no longer counts; a registry code must begin the
  certification number; and skills-evaluation, checklist and knowledge-test
  requirements follow the same legacy-only rule (see `docs/UPGRADING.md`).
- **`required_roles` holds rank slugs and is matched against the member's rank.**
  It previously never matched anybody. It is not the compliance profile's
  `role_ids` (position ids).
- **Shift Credit.** HOURS requirements have a **Shift Credit** checkbox
  (`shift_credited`). Scheduling's Shift Compliance report grades only
  shift-credited requirements: SHIFTS requirements by default, HOURS only when
  ticked, so an existing HOURS requirement is off that report until an officer
  ticks it.
- **One seat only** _(2026-11-26)_. A shift-credited HOURS or SHIFTS
  requirement may set `credited_seat` (**Only time in this seat** on the
  form): only shifts the member held that seat on count. Null counts every
  shift. See `docs/training-compliance-calculations.md`.

See [Compliance configuration](COMPLIANCE_CONFIG.md#how-profiles-are-applied-2026-10-05)
for how the figures are graded.

### Training Programs

Training programs are structured pathways that group requirements together. Programs can be:

- **Phase-based** ("Phases — stages, in order"): Requirements are organized into phases with prerequisites
- **Flexible** ("One list — any order"): Requirements can be completed in any order

A third stored value, `sequential`, is no longer offered. Nothing ever enforced
an order between requirements, so it behaved exactly like flexible. Programs
already saved with it keep it. To make one requirement wait for another, use
[Requirement Prerequisites](#requirement-prerequisites-do-this-first).

### Enrollment

Members are enrolled in training programs to track their progress toward completion. Enrollments track:

- Current phase (for phase-based programs)
- Overall progress percentage
- Completion status
- Target completion date
- Deadline warnings

---

## User Roles

### Training Officer

- Create and manage training programs
- Set up requirements from registries or custom
- Enroll members in programs
- Monitor member progress
- Approve manual phase advancements
- Verify completed requirements

### Member

- View assigned training programs
- Track progress on requirements
- See next steps and upcoming deadlines
- View completed vs. pending requirements
- Receive notifications for milestones and deadlines

---

## Features

### ✅ Implemented Features

#### Registry Integration

- **NFPA Standards**: Firefighter I/II (1001), Driver/Operator (1002), Fire Officer (1021),
  Instructor (1041), Live Fire (1403), Occupational Safety (1500), Medical Fitness (1582),
  Hazmat/WMD Responder (1072), Technical Rescuer (1006), Fire Investigator (1033),
  Fire Inspector (1031), Fire & Life Safety Educator/PIO (1035), Wildland Fire Fighter (1051),
  and Fire Department Safety Officer (1521)
- **Pro Board**: Firefighter I/II, Driver/Operator, Fire Officer I/II, HazMat Ops, Instructor
- **NREMT by provider level** — separate, individually-importable registries so a
  department imports only the level(s) it staffs, each with the level's
  National Registry recertification hours (half of them set by topic area, the
  NCCR) plus the appropriate life-support certifications:
  - **EMR** — 16 recertification hours + CPR/BLS
  - **EMT** — 40 recertification hours + CPR/BLS + PHTLS
  - **Advanced EMT (AEMT / EMT-A)** — 50 recertification hours + BLS/ACLS/PALS/PHTLS
  - **Paramedic** — 60 recertification hours + BLS/ACLS/PALS/PHTLS
- One-click import of registry requirements
- Department can customize imported requirements

#### Template System

- Save programs as reusable templates
- Duplicate templates with version tracking
- Independent copies for customization
- Version numbering (e.g., "Probationary Program v2")

#### Built-in Sample Templates

The **Templates** tab shows a _"Start from a sample template"_ gallery with three
real-world-aligned starting points a training officer can add with one click:

| Template                       | Aligned to                                                                                                                                                                | Structure                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Firefighter Recruit School** | NFPA 1001 Firefighter I & II, Hazmat Awareness/Operations (NFPA 1072), IFSAC/Pro Board certification                                                                      | 4 phases (Orientation & Safety → Fireground Skills → Fire Attack & Live-Fire → Certification), officer-approved advancement on the safety and certification phases |
| **EMT Recruit School**         | National EMS Education Standards / NREMT (Preparatory, Airway, Medical, Trauma, Operations), clinical/field internship, cognitive & psychomotor exams                     | 5 phases, officer-approved advancement on the certification phase                                                                                                  |
| **New Member Orientation**     | Department familiarization + mandatory annual compliance (HIPAA, OSHA Bloodborne Pathogens, Hazard Communication, harassment prevention) + department-specific onboarding | 3 phases                                                                                                                                                           |

These are curated in code (`backend/app/services/sample_program_templates.py`) and are
deliberately generic — requirements are _named_ but do not hard-wire a department's own
course, category, or skills-test IDs. Adding a template replays the atomic program build
into your organization as an **editable, department-owned template** (it lands in the
Templates tab with `is_template=true`). Afterward the officer links its requirements to
their real sessions/categories/tests, adjusts hours, and enrolls members.

- `GET /training/programs/sample-templates` — gallery metadata
- `POST /training/programs/sample-templates/{key}/instantiate` — add to the org
  (optional body `{ "name": "…", "is_template": true }`)

#### Editing a Pipeline After Creation

A pipeline is fully editable from the program detail page (Overview tab), gated by
`training.manage`:

- **Program details** — name, description, code, structure, time limits, target
  position, template/active, prerequisite programs and concurrent enrollment
  (`PATCH /training/programs/programs/{id}`).
- **Phases** — add, edit (name/description/time limit/manual-advance), reorder, and
  delete (`…/phases`, `…/phases/reorder`, `…/phases/{phase_id}`).
- **Requirements** — add, edit content/target, reorder within a phase, move between
  phases, and remove (`…/requirements`, `…/requirements/reorder`,
  `…/requirements/{prog_req_id}`). The **Required ↔ Optional** toggle is also inline.
  _(2026-08-08)_ A phase can **link an existing department requirement** instead of
  creating a new one inline — the `RequirementLibraryPicker` appears in the
  create-pipeline wizard and the phase edit modals. Provenance is tracked in
  `program_requirements.owns_requirement`, and it decides deletion semantics:
  unlinking a requirement deletes the underlying department requirement **only when
  this link created it**. Removing a linked-in shared requirement (e.g. the
  department's CPR requirement) from a phase leaves the requirement itself — and
  every other program using it — untouched. Conversely, editing a linked-in
  requirement changes it **everywhere it is used**, which is why the editor
  surfaces the shared/owned distinction.
- **Milestones** — add, edit, and delete (`…/milestones/{milestone_id}`).

**Destructive edits auto-clean enrolled members.** Deleting a phase or removing a
requirement clears only this program's enrolled members' progress for the affected
items, moves anyone parked on a deleted phase to the next phase (the previous one when
it was the last), and
recomputes/re-advances their progress. Editing a requirement's numeric target
re-derives enrolled members' progress-row percentages against the new target.

- **Delete the whole pipeline** — a guarded "Delete" action in the program header
  (`DELETE /training/programs/programs/{id}`) permanently removes the program and all
  its phases, requirements, milestones, and enrollments. The UI shows a warning
  dialog (naming the pipeline and its enrolled-member count) first. This is
  irreversible — to retire a pipeline without losing history, set it **inactive** via
  the edit modal instead.

#### Program Prerequisites

_(2026-10-12)_ Set on the program itself — **Prerequisite programs** in the
create wizard's first step and in **Edit pipeline details** — and stored in
`training_programs.prerequisite_program_ids`. Example: a member must complete
"Recruit School" before they can be enrolled in "Driver Operator".

- **API.** `prerequisite_program_ids` (a list of program ids) is accepted by
  `POST /training/programs/programs`, `POST …/programs/build` (inside `program`)
  and `PATCH …/programs/{id}`. On `PATCH`, omitting the key leaves the list
  alone; `[]` or `null` clears it. Every program response carries
  `prerequisite_program_ids` and `prerequisite_programs` (`[{id, name}]`, one
  query for the whole page; an id whose program no longer exists is left out).
- **Validation** (400 on failure): every id must be a program in the caller's
  department (`Invalid prerequisite program` — the same message whether the id
  is unknown or another department's); a program cannot be its own
  prerequisite; duplicates are dropped; and on an edit the whole department's
  prerequisite graph is walked, so a choice that would make the prerequisites
  circular — directly (A requires B requires A) or through a chain — is refused
  by naming the program that already requires this one. A cycle would make
  every program on it impossible to enroll in.
- **Enforcement.** A member who has not **completed** every prerequisite
  program is a hard stop in the enroll picker (status **Prerequisite**, "Must
  first complete: …") and is skipped by bulk enrollment with an error. Cohort
  roster sync still adds such a member to the roster but does not enroll them in
  the pipeline, and reports the reason as a warning (see the cohort table
  below). The single-member `POST /training/programs/enrollments` endpoint
  refuses with 400 and the same "Must first complete: …" reason. All of them read
  one rule, `TrainingProgramService.missing_prerequisites`, and the gate also sits
  inside `enroll_member` itself, which every enrollment path goes through.
- **Templates are not offered** as prerequisites in the UI: nobody is enrolled
  in a template, so nobody could complete one. The API does not refuse one.
- **Deleting a program** removes it from every other program's prerequisite
  list in the same transaction, so a deleted program cannot leave behind a gate
  nobody can pass.

#### Enrollment Controls

- **Allow members to be enrolled in other programs at the same time**
  (`allows_concurrent_enrollment`, default **on**) — set in the wizard and the
  edit dialog, accepted by the same three endpoints as above (`PATCH` refuses an
  explicit `null`). Turning it **off** does not block anyone: the enroll picker
  flags a member who is active in another program "Also enrolled in another
  program" and still lets the officer enroll them. The detail page states the
  setting under the program name.
- Bulk member enrollment with validation
- Custom target completion dates
- Enrollment notes
- **Eligibility-aware enroll picker** — the picker prechecks eligibility
  (`GET /training/programs/programs/{program_id}/eligibility`) and defaults to
  "Show eligible only". Members are marked **Eligible / Enrolled / Prerequisite /
  In another program** with the specific reason, so officers see who can be enrolled
  up front instead of hitting per-member errors on submit. The **hard gates** are
  already-enrolled (in this program) and unmet prerequisite programs. Being **active
  in another program** is a _soft advisory_ only — the member stays eligible and
  selectable (a new member may be in several onboarding courses at once), just flagged
  "Also enrolled in another program". The program's target position/roles are advisory
  and never block.

#### Phase Management

- Multi-phase program structures
- Manual vs. automatic advancement (auto-advance stops at any phase flagged `requires_manual_advancement`)
- Manual advance endpoint with optional `force` override
- Phase-specific time limits
- **Phase prerequisites (`prerequisite_phase_ids`).** Phase _order_ and phase
  _prerequisites_ answer different questions: `phase_number` is the order phases
  are shown and walked in, while `prerequisite_phase_ids` says which phases must
  be **finished** first. They matter when a program isn't a straight line — e.g.
  Ride-Along (phase 3) requires Skills (phase 2), but Classroom (phase 4) doesn't,
  so a member force-advanced past Skills is caught before reaching Ride-Along.
  - Both advancement paths honor them: the manual advance endpoint refuses with
    the names of the unfinished phases, and auto-advance simply stops. `force`
    overrides both — an officer can always make the call.
  - Prerequisites are validated when set: an id must belong to the same program,
    a phase can't require itself, and a cycle ("2 needs 3, 3 needs 2") is refused
    rather than stranding every enrolled member.
  - Deleting a phase strips it from every other phase's prerequisite list, and a
    prerequisite pointing at a phase that no longer exists is ignored — nothing
    can complete a phase that isn't there.
  - Export/import carries them by **phase number**, not id, so they survive the
    trip into another department.

#### Requirement Prerequisites ("Do this first")

A program↔requirement link flagged `is_prerequisite` gates the _other_
requirements sharing its scope — its phase, or the program-level pool for links
with no phase. Until every gate in a scope is satisfied, the rest of that scope
is locked.

- The member's progress page lists a locked step greyed out with the reason
  ("Locked until you finish Orientation") rather than hiding it — a step that
  vanishes reads as a bug, and a step offered without explanation gets attempted
  and refused.
- Officer sign-off on a locked requirement is refused with the same wording.
- A requirement linked into more than one scope is locked only when _every_ one
  of its links is locked, so an unrelated phase's gate can't block work the
  member is cleared for.
- **Credit that flows in automatically from logged training is not blocked.** The
  hours happened; dropping them would be worse than crediting them early. The
  gate governs sign-off and what the member is told to work on.
- Toggle it per requirement on the pipeline detail page ("Do this first" /
  "Any order").

#### Progress Tracking

- Real-time progress calculation
- Completion percentage tracking (any completed/verified/waived requirement counts as 100%, including non-numeric types)
- Requirement-level progress with officer verification
- Enrollment rollup = average of required requirements' percentages, auto-completing at 100% (and re-opening if it later drops below 100%, except after a correction to credit already given — see below)
- Knowledge-test scores with pass/fail and attempt limits, recorded by the online test or entered by an officer for a paper exam
- Automatic feeds from shift reports, approved training sessions, and skills tests
- Progress notes and history
- **Officer-gated completion:** members can mark a requirement in-progress, but
  only a training officer can set a numeric progress value, record a test score,
  or mark a requirement complete/verified/waived. Members log training through the
  self-report submission flow instead of writing their own requirement to 100%.
- **No double-crediting:** every automatic feed records each accrual in a per-source
  credit ledger keyed on (requirement, source type, source id). Replaying the same
  shift report, re-syncing the same external course, re-finalizing a session, or
  re-approving a submission is a no-op — one real training is never counted twice.

#### Recertification Cycle (Progress Reset)

<!-- video: 09-pipelines-officer-03-recert.mp4 -->
<!-- /video -->

Certifications that expire — NREMT, for example, requires resubmission every two
years — need a member's accumulated progress cleared so a fresh cycle can begin.
The pipeline supports both a manual and an automatic reset:

- **Manual reset (officer):** In a member's progress modal, **Reset** on a single
  requirement clears just that item; **Start new cycle** resets every requirement
  and returns the member to the first phase. Both are confirmed before running and
  require `training.manage`. Use this when a coordinator needs to reset a
  certificate that is close to or past expiry.
- **Automatic reset (stored deadline):** Enable **Recertification cycle** in the
  pipeline's Edit dialog and set a cycle length in months (e.g. 24 for NREMT's
  biennial recert). Optionally pin a fixed calendar anchor — a reset month and day
  (e.g. March 30) — so every cycle lands on that date; leave the anchor blank to
  roll forward from each member's enrollment date. A cycle with a fixed date must be
  whole years (12, 24, 36 months); any other length is refused _(2026-12-23)_. Each enrollment then stores its
  next reset date. When that date passes, the enrollment is reset for a new cycle
  and the deadline advances to the following one. Resets apply lazily when a
  coordinator opens the member's progress, and a daily 5 AM scheduled sweep
  (`recert_resets`, or `POST /training/programs/recert/run-due` on demand) resets every
  past-due enrollment across the organization so members no one is actively watching still
  reset on time.

Either reset also renews the enrollment's target date _(2026-12-23)_: the next reset
date when the cycle is enabled, otherwise the program's full time limit from that day.
Work credited before the reset stays with the old cycle: voiding or correcting it later
takes nothing off the new one.

#### Leaving a Program (Self-Service Withdrawal)

A member can remove themselves from a program from their progression view via
**Leave program** — useful when they step down from a level they no longer need to
maintain (e.g. Paramedic → EMT), so the program stops cluttering their dashboard and
raising warnings that no longer apply. The withdrawal is soft: the enrollment moves to
`WITHDRAWN` (kept for history) and drops off the member's active dashboard. Officers
with `training.manage` can withdraw any member; a withdrawn member can be re-enrolled
later (`POST /training/programs/enrollments/{id}/withdraw`).

#### Certification-Eligible vs. Credit-Only Sessions

Training sessions carry a **"Counts toward certification requirements"** toggle (on by
default). Leave it on for sessions delivered in a way a certifying body (NFPA/NREMT)
accepts. Turn it off when a session should give members credit but isn't
certification-grade — for example, an informal recruit-school drill: attendance still
creates the training record and hours (counting toward general compliance), but the
session no longer feeds the linked pipeline/certificate requirements, keeping ineligible
hours off the member's certificate progress.

#### Multi-Class Courses & Cohorts

A recruit school is one _course_ made of many _classes_. Rather than creating
fifteen training sessions by hand for every intake, describe the course once and
generate each run from it.

**1. Build the syllabus** (Training → Setup → Course Library → **Manage
classes**). Each class links to a catalog course — that is what carries its
credit hours, certification settings, and category tagging — and is timed
_relative to the course start_ rather than on a calendar date:

| Field              | Meaning                                                            |
| ------------------ | ------------------------------------------------------------------ |
| `day_offset`       | Days after the course start. 0 is the first day.                   |
| `start_time`       | Local wall clock, e.g. `19:00`.                                    |
| `duration_minutes` | How long the class runs.                                           |
| `section_name`     | Optional grouping; becomes a pipeline phase when one is generated. |

The builder shows the gap between consecutive classes the way officers describe
them — "next day", "2 days later" — and **Fill from pattern** derives every
offset from a weekly cadence ("fifteen classes, Tuesdays and Thursdays" →
offsets 1, 3, 8, 10, …). Offsets stay editable afterwards. A course can create a
missing catalog course inline, so building a syllabus from scratch never means
leaving the page.

**2. Generate a cohort** (Training → Records → **Course Cohorts** → New cohort).
The wizard runs Course → Schedule → **Preview** → Roster → Generate:

- **Schedule** sets the start date, the meeting days, and what happens when a
  class lands on a day the department does not train: keep the date, move
  weekends to the next weekday, or move to the next meeting day. Blackout dates
  (holidays, department closures) are skipped the same way — US federal holidays
  falling inside the course span are offered as one-click suggestions.
- **Preview** is the safety step. It lists every computed date with any warning
  attached — a date that had to move, an archived catalog course, a room already
  booked — and lets the officer edit any individual date/time or skip a class,
  all before a single event is created.
- **Roster** picks the members. They are enrolled in the pipeline and RSVP'd to
  every class, so it lands on their calendar immediately.

Generating creates **one Event + one linked TrainingSession per class**, all in a
single transaction. Attendance then flows through the machinery that already
exists: QR check-in → `TrainingRecord` → session approval → requirement
progress. Optionally the wizard also **builds the matching pipeline** (phases
from the syllabus sections, one `courses` requirement per class), so credit
tracking works with no extra setup.

**3. Run the cohort.** The cohort detail page is the management surface —
class timeline with live sign-up and attendance counts, plus the roster with
each member's progress:

| Action                        | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reschedule** a class        | Moves the class _and_ its calendar event; RSVPs are preserved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Cancel** a class            | Cancels the event rather than deleting it, so anyone signed up sees the cancellation. The class stays on the cohort for the record.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Add class**                 | An ad-hoc class (make-up session, add-on) that was never on the syllabus; the roster is invited automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Shift remaining**           | Slides every upcoming class by N days. Classes that already happened keep their dates — their attendance records are anchored to them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Create missing events**     | Repairs a class whose event failed to create or was deleted. Idempotent: a class that already has an event is skipped, so this can never duplicate a class.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Add member** _(2026-10-05)_ | Adds a late joiner (member picker). Classes already held before they joined are listed as "N classes held before they joined — decide": each is either **credited** (a completed training record, built from the class's course and credit hours and dated by the class's local day, applied to the pipeline requirement the class feeds) or given a **make-up** session that copies the class to a chosen time and invites that member alone. A make-up is credited the usual way when its attendance is finalized; cancelling it reopens the decision. A class counts as missed when it started before the member was added, is not cancelled, is not a make-up, and the member holds no RSVP for it. |

> **Shift and Cancel are all-or-nothing** _(2026-10-05)_. A finalized class or a
> room already taken on the new date refuses the whole operation and nothing is
> moved or cancelled (it used to move or cancel the earlier classes and then
> report the refusal). Cancelling the cohort leaves alone a class already
> cancelled from the calendar. A cohort cancel does not send notices for the
> classes it cancels.

> **Timezone note.** Class times are stored as local wall clock and resolved
> against the organization timezone at generation. A cohort spanning a DST
> change therefore still meets at 19:00 on both sides of it.

Endpoints: `/training/courses/{course_id}/classes` (syllabus CRUD, reorder,
autofill) and `/training/cohorts` (preview, create, regenerate, shift, cancel,
per-class reschedule/cancel, roster add/remove). All gated on `training.manage`
except the syllabus read and a roster member's view of their own cohort.

##### Edge Cases & Things That Surprise People

The syllabus is a **template**; a cohort is a **materialized copy**. Almost
every confusion below comes from that one distinction.

| Scenario                                                           | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **You reorder the classes but the dates don't change**             | Order (`sequence`) and timing (`day_offset`) are independent. Moving class 3 to the top does not move it to day 1 — it still happens on whatever day its offset says. The builder makes this visible: a class scheduled before the one above it reads _"2 days earlier"_ instead of _"2 days later"_. To re-space after reordering, edit the day offsets or run **Fill from pattern**.                                                                                                                                                                                                               |
| **You fix the syllabus and a running cohort doesn't change**       | Correct and deliberate. A cohort is materialized at generation, so an in-flight recruit school is never silently re-scheduled underneath the students. The fix reaches the _next_ cohort; to change the current one, edit its classes on the cohort detail page.                                                                                                                                                                                                                                                                                                                                     |
| **You delete a class from the syllabus**                           | Running cohorts keep their copy of it (`course_class_id` becomes NULL) — it simply becomes a class that belongs only to that cohort. Nothing is unscheduled, and nobody loses credit.                                                                                                                                                                                                                                                                                                                                                                                                                |
| **You skip a class in the preview**                                | The cohort renumbers contiguously. Skip syllabus class 4 and the cohort's class 4 is syllabus class 5. Cohort sequence numbers are per-cohort; they are not syllabus positions.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **One class fails to schedule (room double-booked)**               | Only that class fails. Generation continues, the cohort class row is created with no event, and the failure comes back as a warning. Resolve the conflict, then **Create missing events** — which only fills gaps and can never duplicate a class.                                                                                                                                                                                                                                                                                                                                                   |
| **You click "Create missing events" twice**                        | Nothing happens the second time. It only touches classes whose `event_id` is NULL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Someone deletes a generated event in the Events UI**             | The cohort still lists the class, now marked **No event**. **Create missing events** rebuilds it. The link is `SET NULL`, not `CASCADE`, precisely so this is recoverable rather than silent data loss.                                                                                                                                                                                                                                                                                                                                                                                              |
| **The course spans a DST change**                                  | A 19:00 class stays at 19:00 local on both sides. Times are stored as local wall clock and resolved against the organization timezone at generation, not as a fixed UTC offset.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Two classes roll onto the same day**                             | Weekend and blackout rolling moves each class forward independently, so two can land on the same date. The preview shows the collision — adjust an offset before generating.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **A blackout date is skipped even with the roll policy off**       | Yes. "Keep the computed date" governs weekends; a blackout date is an explicit _not this day_ and always applies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **You generate a second cohort of the same course**                | It reuses the pipeline the first cohort built (recorded on `training_courses.program_id`) rather than creating a duplicate. A member already enrolled keeps that enrollment **and their existing progress** — right for someone repeating a course, surprising if you expected a clean slate. Use **Start new cycle** on their enrollment to reset.                                                                                                                                                                                                                                                  |
| **A member can't be enrolled (unmet prerequisite)**                | They are still added to the roster, but not enrolled in the pipeline, and the reason ("must first complete: …") comes back as a warning. The officer knows their department better than the eligibility rules do; losing an entire generation over one member would be worse. A member already enrolled in the pipeline keeps that enrollment.                                                                                                                                                                                                                                                       |
| **You add a member half-way through the course**                   | Open the cohort and choose **Roster → Add member**. They are RSVP'd only to classes that have not started. For classes already held, review the missed-class options that open after you add them.                                                                                                                                                                                                                                                                                                                                                                                                   |
| **You withdraw a member**                                          | Their enrollment, training records, and any class they already checked into are kept. Their RSVPs on classes still to come are removed, so the course drops off their calendar and they stop counting as an expected attendee.                                                                                                                                                                                                                                                                                                                                                                       |
| **"Shift remaining" doesn't move everything**                      | By default it moves only classes that haven't started — past classes are anchored to their attendance records. Cancelled classes never move. Set a starting position explicitly to shift from a specific class onward.                                                                                                                                                                                                                                                                                                                                                                               |
| **"Shift remaining" across a DST change** _(fixed 2026-10-04)_     | The class keeps its local wall-clock time. `_shift_local_days` converts to the organization's zone (via `resolve_scheduling_timezone`), adds the days there, and converts back. Before, the shift added days to the stored UTC instant, so a 19:00 class on 29 October (America/New_York) moved to 18:00 on 5 November and `_sync_event` pushed that onto the linked event's RSVP and check-in window (app-review A5, CC-5).                                                                                                                                                                         |
| **"Shift remaining" refused: attendance finalized** _(2026-10-04)_ | `_assert_shiftable` resolves the batch's events in one org-scoped query and refuses with an attendance-lock 409 — "moving N class(es) whose attendance is already finalized" — **before anything moves**. Previously classes were moved and committed one at a time, so the first locked class aborted the run with the earlier ones already moved (CC-6). Note that an explicit starting position (`from_sequence`) replaces the future-only bound rather than narrowing it, so it can reach classes that already happened but were never finalized — API-only today; see KNOWN_LIMITATIONS "CC-7". |
| **A cancelled class is still listed**                              | Cancelling cancels the _event_ rather than deleting it, so anyone who signed up sees a cancellation rather than a class silently vanishing. The class stays on the cohort for the record.                                                                                                                                                                                                                                                                                                                                                                                                            |
| **A class's catalog course was archived**                          | The preview warns, but generation still proceeds — archiving is a soft delete and the officer may well intend it. Reactivate the course or point the class at a different one.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Some classes shouldn't count toward a certificate**              | Set **Counts toward certification requirements** off on that syllabus class. Attendance still creates the training record and hours (counting toward general compliance), but the class won't advance the linked certificate requirements — the standard use for an informal in-house drill inside an otherwise certification-grade school.                                                                                                                                                                                                                                                          |
| **The syllabus is very long**                                      | A course is capped at 200 classes, and a cohort at 200 generated classes. Past that it's a data-entry mistake, not a course.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **A student wants to see their own schedule**                      | Open the cohort under **My classes** on **My Training**. The member sees the class timeline and description, not the roster or other members' progress.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Generating a cohort for a course with no classes**               | Rejected with a clear error before anything is written. Build the syllabus first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

> **Cohort vs. recurring session — which do I want?** A _recurring training
> session_ repeats **the same class** on a fixed cadence (monthly CPR refresher).
> A _cohort_ runs **an ordered series of different classes** exactly once
> (recruit school: orientation, then SCBA, then ladders). If each meeting covers
> a different subject, you want a cohort.

#### Atomic Program Build

- Create-pipeline wizard builds a program with all phases, requirements, and milestones in one transaction — a failure can't leave a half-built program behind

#### Milestone System

A milestone is reached when **every trigger it has** is met — the two kinds are
always joined by AND:

- **A percentage** of the program complete (e.g., 25%, 50%, 75%), read from the
  enrollment's overall progress. Optional.
- **Courses, skills tests and knowledge tests** from the library, combined by the
  milestone's choice of _all of these_ (the default) or _any one of these_.
  Optional. A department wanting "A or B" as two separate notices adds two
  milestones.

A milestone needs at least one of the two. What counts as complete:

| Item           | Counts when                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Course         | A training record for that course is completed, not voided and not failed. A self-report counts once an officer approves it. |
| Skills test    | An official (non-practice) test of that skill passed and was validated by an officer — the rule that credits a requirement.  |
| Knowledge test | An attempt is submitted, graded and passed. One with an answer an officer grades waits until the officer finalizes it.       |

By default only completions **since the member's current enrollment or cycle**
count, so a re-enrolled or reset member earns the milestone again. A milestone
can opt in to counting earlier completions instead.

**Once per enrollment.** Each enrollment reaches a milestone at most once
(`program_milestone_achievements`, unique per milestone and enrollment). A
cycle reset clears the enrollment's record so the new cycle earns its
milestones again; a new enrollment starts with none.

**Not news is not announced.** When a milestone is created, or an edit changes
its percentage, items, all/any choice or the earlier-completions setting,
members who already meet it are recorded as reached and **nobody is told**.
The editor warns about this before an edit is saved.

**Who is told**, chosen per milestone:

- **The member** (on by default) — a congratulatory message: the milestone's
  own message, or a default. Emailed under _Training and certification
  reminders_, and always put in the bell (and pushed), as milestones always were.
- **Everyone holding chosen positions** (Chief, Training Officer,
  Quartermaster, …), resolved when the milestone is reached, and **chosen
  members**. They get an informative notice — "[member] has reached
  [milestone] in [program]" followed by the milestone's optional note for
  officers — by email under _Training officer duties_, or in the bell
  instead when they have turned that email off. Never SMS.

**When it is checked**: right after any change to the member's program
progress, right after a skills test is validated or a knowledge test graded,
and every 30 minutes by the `program_milestones` scheduled task, which picks
up course records however they arrived (officer entry, approved self-report,
event attendance, provider import).

Members see every milestone on their progress page: which they have reached
and when, and for the rest which courses and tests are done.

#### Deadline Reminders

Each program sets its own reminder policy — a 12-week recruit academy and a
two-year recert cycle do not want the same ramp. The daily
`enrollment_deadline_warnings` sweep reads it per enrollment
and sends each step once, on the first run at or inside that many days.

- `warning_days_before` (int, default 30) — the first warning.
- `reminder_conditions.days_before_deadline` (int or list of ints) — the full
  schedule. Leave it unset and the sweep uses `warning_days_before` plus
  follow-ups at 14 and 7 days.
- `reminder_conditions.send_if_below_percentage` (0–100) — only warn members
  below this completion mark. Leave it unset to warn everybody; set it to stop
  pestering recruits who are already on track.

Set both on the pipeline's "Edit pipeline details" modal, under **Deadline
reminders**.

#### Per-Requirement Due Dates, Wording and Completion Messages

Three settings belong to a requirement's place in one program rather than to
the requirement itself. An officer sets them per requirement in the
create-pipeline wizard and in the program's **Edit requirement** modal, under
**In this program** — on a linked-in department requirement too, since they
never change the department's copy.

- **Due after enrollment (days)** (`custom_deadline_days`, 1–3650). The
  requirement is due that many days after the member enrolled — the start of
  their current cycle, so a recertification reset gives a fresh window. The
  due date is **derived on every read** from the current setting, never stored
  per member: changing it moves the date for everyone already enrolled. A
  completed, verified or waived requirement is never due. The member's progress
  page and the officer's progress modal show the date and, once it has passed,
  **Overdue**; both are decided on the server against the department's
  calendar.
- **Reminders.** The daily `program_requirement_deadlines` sweep reminds the
  member on the program's own **Deadline reminders** ramp (above) — each step
  once, the closest step that has begun if a day was missed — and then sends
  exactly **one** overdue notice. The requirement row records which due date
  each notice was for, so moving the date starts the reminders again for the
  new one. Email first (with the in-app bell entry), under the member's
  **Training and certification reminders** email choice; never SMS. A member
  with several requirements due hears about them in one email per run.
- **Description members see** (`program_specific_description`). Shown on the
  member's progress page in place of the requirement's own description.
- **Message when completed** (`notification_message`). Emailed to the member
  (and put in their bell) when they complete the requirement — once per
  completion, not on every later edit; a reset followed by a fresh completion
  sends it again. Members do not see it on the program before then.

The create, build and update endpoints accept all three; on an update an
omitted field is left alone and an explicit `null` clears it.

> `milestone_threshold` appeared in an early sketch of `reminder_conditions` and
> is **not** honored. `ProgramMilestone` rows already fire progress-based
> notifications, and two mechanisms for one job is how the two drift apart. Old
> values stay in the column and are ignored; new writes drop the key.

#### Member Dashboard Widget

- Shows top 3 active programs on dashboard
- Visual progress bars
- Next steps displayed
- Upcoming deadline warnings
- Click-through to detailed progress page

#### Self-Reported Training

- Members submit external training for officer review
- Configurable approval workflow (auto-approve, manual, by hours threshold)
- Customizable form fields (visible, required, label per field)
- Status tracking: draft, pending review, approved, rejected, revision requested
- Approved submissions automatically create TrainingRecords
- **In-app notifications** _(2026-09-28)_: each submission awaiting review
  prompts every active Training Officer (archived for all of them once anyone
  decides it), and the member is told in-app when their submission is rejected,
  approved with changes, sent back for revision, or has its approval reversed —
  not on a plain approval. See
  [Reviewing Submissions › Who Is Told, In-App](training/02-training.md#who-is-told-in-app)
- **Separation of duties:** an officer cannot approve their own self-reported
  training — a second officer must review it, so hours/credit can't be granted
  unchecked. (Rejecting or requesting revision on one's own submission is allowed.)
- **Apply to a pipeline requirement (make-up sessions):** when approving a submission —
  or later, from an already-approved submission's card — the officer can credit the
  training toward a specific requirement in one of the member's active enrollments. This
  covers make-up sessions that never had a scheduled training date. Hours requirements gain
  the approved hours, a course counts as one completion, and status-based requirements
  (certification / skills / checklist / knowledge test) are marked complete. It runs through
  the normal progress updater (so rollup and phase advancement fire) and, being an explicit
  officer sign-off, is **not** subject to the requirement's `allows_external_credit` opt-in
  (that flag only governs _automatic_ crediting from provider syncs).

#### Correcting Mistakes (Void & Reverse)

Entries made in error can be undone without hand-editing progress:

- **Void a training record**
  (`DELETE /training/records/{id}?reason=…`, `training.manage`) marks the record
  cancelled — kept for audit, never hard-deleted — and un-applies any pipeline
  credit it produced. The compliance engine only counts completed records, so a
  voided one stops counting immediately. Since 2026-10-07 the `reason` is
  **required** (a call without one gets 422) and is stored on the record as
  `void_reason`, shown to the member, and sent to them by bell and email. A
  voided record can't be edited (`PATCH` returns 400), and a re-import of the same
  provider completion links to it rather than crediting it again.
- **Reverse an approval**
  (`POST /training/submissions/{id}/reverse-approval`, `training.manage`) voids the
  record the approval spawned, un-applies the credit keyed on both the submission
  and the record, and returns the submission to **pending review** so it can be
  re-decided (rejected, or re-approved with corrected values).

Both build on the credit ledger, so requirement percentages, the enrollment
rollup, and phase state unwind automatically. Both are audit-logged.

#### Shift Completion Reports

- Shift officers file reports on trainee experiences
- Auto-updates pipeline requirement progress (shifts, calls, hours)
- Performance ratings, skill observations, officer narratives
- Trainee acknowledgment with comments
- Aggregate statistics per trainee

#### Member Training Page

- Personal training page (`/training/my-training`) for each member
- Shows training history, certifications, pipeline progress, shift reports, submissions
- Configurable visibility per department (14 toggle settings)
- Officers see all data; member view is controlled by TrainingModuleConfig
- Settings tab for officers to customize what members see

#### Training Reports

- Training Summary report with date range filtering
- Training Progress report showing pipeline enrollment status
- Annual Training Report with comprehensive member breakdown
- Customizable reporting period (This Year, Last Year, Last 90 Days, Custom)

#### External Training Integration

- Connect to external training platforms (Vector Solutions, Target Solutions, Lexipol, I Am Responding)
- Automatic sync of completed training records
- Category and user mapping between systems
- Import external records as TrainingRecords
- Sync history and audit logging
- Configurable sync schedules

---

## External Training Integration

External training integrations pull completions from connected providers.
Only Target Solutions automatically credits completions when the member is
matched; other providers' completions wait for officer review.

### Supported Providers

| Provider             | Description                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Vector Solutions** | Fire and EMS online training platform with comprehensive course library                                             |
| **Target Solutions** | Course and activity completions from its Training Records API (CSV report), members matched by email _(2026-09-29)_ |
| **Lexipol**          | Policy acknowledgment, training bulletins, and compliance training                                                  |
| **I Am Responding**  | Response tracking with integrated training documentation                                                            |
| **Custom API**       | Connect to any training platform with a compatible REST API                                                         |

### Setting Up an Integration

1. Navigate to **Training Administration → Settings & Data → Integrations**
2. Click **Add Provider**
3. Select the provider type
4. Enter connection details:
   - **Display Name**: Friendly name for this integration
   - **API Base URL**: The API endpoint URL. It must not contain a key, secret
     or token — this field is stored in plain text, and such a URL is refused
   - **API Key**: Your API credentials (**AccessToken** for Vector Solutions)
   - **API Secret**: required for Target Solutions and for Basic Auth
   - **Site ID** (Vector Solutions): records can't sync without it. It can be
     added later with **Edit provider**; **Test** lists the sites you can use
   - **Authentication Type**: API Key, Basic Auth, or OAuth 2.0
5. Configure sync settings under **Sync Settings**:
   - **Enable Auto-Sync**: turn automatic synchronization on or off
   - **Sync Interval**: how often to sync — every hour, 6 hours, 12 hours, daily,
     every 2 days, or weekly
   - For **Target Solutions** the interval is labelled **Pull new completions**
     (default every hour), and a second field, **Daily 30-day review at**
     (default 02:00, department time), schedules a daily re-check of the last 30
     days. Target Solutions lets a completion be recorded for a past date, which
     a pull that only looks forward from the last sync would never ask for. See
     [Integrations › Setting up Target Solutions](training/16-integrations.md#setting-up-target-solutions)
6. Save the provider, then press **Test** on its card. Auto-sync runs only for an
   active provider whose last connection test passed

### Sync Workflow

| Step                                             | What to check                                                                                                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Test** the connection                          | Scheduled pulls need an active, verified provider with auto-sync enabled.                                                                                                              |
| Select **Sync Now** or wait for a scheduled pull | **Sync Now** requests an incremental pull. **Sync History** shows what was fetched, updated or skipped. An Inactive provider's card offers neither **Sync Now** nor **Upload Report**. |
| Check **Mappings**                               | Review matches for members, categories and library courses. Target Solutions matches by email first, then by Employee ID against the Logbook membership number.                        |
| Check **Import Queue**                           | Target Solutions automatically credits matched members. Other providers stage completions; use **Import matching pending records** to credit records whose member is already mapped.   |
| Verify the member's history                      | Check what was credited, then check any applicable requirements.                                                                                                                       |

> **Imported courses can feed training pipelines — when you opt a requirement in.**
> Each requirement has an **"Accept external / imported training credit"** toggle
> (off by default). Leave it off for competencies the department wants delivered
> in-house (e.g. a hands-on radios drill), and a matching Vector Solutions course
> will _not_ check it off — only an in-house session, a skills test, or manual
> sign-off will. Turn it on for requirements where online/third-party delivery is
> acceptable (e.g. HIPAA CE): then, when a record is imported, for each of the
> member's **active** enrollments a matching HOURS requirement is advanced by the
> record's hours and a COURSES requirement by one completion — through the same
> machinery as an in-app session (percentage, auto-completion, rollup, and phase
> advancement all run). The toggle is offered for hours- and course-type
> requirements; types that need human sign-off (skills evaluations, certifications,
> checklists, knowledge tests) are always left for an officer. Correct **category
> mapping** is what routes an imported course to the right requirement, so map
> external categories to the internal categories your requirements use.

### Managing Mappings

After syncing, you may need to map external users and categories to your internal records.

#### User Mapping

- External users are auto-mapped by email when possible
- Unmapped users appear in the **Users** tab under the provider's **Mappings**
- Once mapped, all training for that external user will apply to the member
- For **Target Solutions**, users are matched on the completions report's
  **Email** column, then by **Employee ID** against the member's Logbook
  membership number. An unmatched user is retried on later syncs unless an
  officer has set or cleared that mapping by hand.
- **Map a user by hand** _(2026-10-04)_ from the **Users** tab under Mappings:
  each external user has a dropdown of your members, and picking one saves
  immediately. The user's completions still waiting under Imports move to that
  member at once; **Not mapped** unmaps them and detaches those waiting
  completions. Imported completions are never moved. (Until 2026-10-04 this was
  a **Map User** button with nothing behind it, and the Users tab came back empty
  once any user was mapped.)

#### Category Mapping

- External categories are auto-mapped by name when possible
- Unmapped categories appear in the **Categories** tab under Mappings
- Pick the internal category from the card's dropdown; it saves immediately,
  and **Not mapped** unmaps it (the old **Map Category** button was replaced on
  2026-08-11)
- Categories determine how imported training counts toward requirements

### Import Queue

**Import Queue** shows each provider's pending and failed imports. Use
**Open mappings** to resolve unmatched users, or select **Import matching
pending records** to credit the provider's pending completions whose member
is already mapped. Use **Sync History** to see records that were added,
skipped, or already on file.

### Sync History

View sync history for each provider:

- Sync type (full, incremental, manual, and `review` — the daily 30-day
  re-check a Target Solutions provider runs)
- Records fetched, imported, updated, skipped, failed
- Start and end times
- Error messages if sync failed

---

## Training Categories

Training categories provide a hierarchical way to organize training courses and requirements. Categories help training officers group related training topics and allow requirements to be satisfied by any training within specified categories.

### Category Features

- **Hierarchical Structure**: Categories can have parent-child relationships for nested organization
- **Visual Customization**: Each category can have a color and icon for easy identification in the UI
- **Flexible Assignment**: Courses and requirements can belong to multiple categories
- **Category-Based Requirements**: Requirements can accept training from any course in specified categories

### Example Category Structure

```
🔥 Firefighting
   ├── Structural Firefighting
   ├── Wildland Firefighting
   └── Fire Prevention/Investigation

🏥 Emergency Medical Services
   ├── Basic Life Support (BLS)
   ├── Advanced Life Support (ALS)
   └── Pediatric/Specialty Care

☢️ Hazardous Materials
   ├── Awareness Level
   ├── Operations Level
   └── Technician Level

🚒 Apparatus Operations
   ├── Pumper Operations
   ├── Aerial Operations
   └── Specialized Vehicles
```

### Creating Categories

Categories are created in three ways:

- **On the Categories screen**, under **Training Administration → Settings &
  Data → Categories** (`training.manage`), where they can also be renamed,
  moved and retired.
- **By a registry import.** Importing a requirement whose hours are split into
  topic areas (the NREMT provider levels) creates one category per area.
- **Through the API**, with `POST /api/v1/training/categories`
  (`training.manage`): `name`, `code`, `description`, `color`, `icon`,
  `parent_category_id` and `sort_order`.

Once they exist, categories are chosen on the course and requirement forms.

### Using Categories with Requirements

When creating a requirement, you can specify which categories satisfy the requirement:

```
Requirement: Annual Fire Training (24 hours)
Categories: Firefighting, Apparatus Operations

→ Any training hours logged in courses belonging to "Firefighting"
  or "Apparatus Operations" categories count toward this requirement
```

This allows flexible tracking where members can complete various courses that all contribute to meeting a single requirement.

---

## Due Date Types

Training requirements support flexible due date calculations to match different organizational needs. The system supports four due date types:

### 1. Calendar Period (Default)

Training is due by the end of a specified calendar period. This is ideal for annual requirements that align with calendar or fiscal years.

**Configuration:**

- `period_start_month`: Month when the period starts (1-12)
- `period_start_day`: Day when the period starts (1-31)

**Examples:**

| Use Case                 | Start Month   | Start Day | Due Date    |
| ------------------------ | ------------- | --------- | ----------- |
| Calendar Year            | January (1)   | 1         | December 31 |
| Fiscal Year (July-June)  | July (7)      | 1         | June 30     |
| Academic Year (Sept-Aug) | September (9) | 1         | August 31   |
| Q1 Deadline              | January (1)   | 1         | March 31    |

**How it works:**

- If current date is before the period start, due date is end of current period
- If current date is after period start, due date is end of next period
- Completion resets the cycle for the next period

### 2. Rolling

Training is due X months from the date of last completion. This is ideal for certifications that must be renewed at regular intervals regardless of when they were obtained.

**Configuration:**

- `rolling_period_months`: Number of months between required completions

**Examples:**

| Certification   | Rolling Period | If Completed Jan 15, 2026 |
| --------------- | -------------- | ------------------------- |
| CPR/BLS         | 24 months      | Due: Jan 15, 2028         |
| ACLS            | 24 months      | Due: Jan 15, 2028         |
| Annual Physical | 12 months      | Due: Jan 15, 2027         |
| Quarterly Drill | 3 months       | Due: Apr 15, 2026         |

**How it works:**

- Due date = Last completion date + Rolling period months
- If never completed, due date is immediate (or based on enrollment date)
- Each completion resets the countdown from the new completion date

### 3. Certification Period

Training is due when the associated certification expires. This ties the requirement directly to an external certification's validity period.

**Use Cases:**

- EMT certification renewal
- Paramedic license renewal
- State firefighter certification
- CDL medical card renewal

**How it works:**

- Due date matches the expiration date of the linked certification
- When certification is renewed, due date automatically updates
- Useful for requirements that must match external regulatory timelines

### 4. Fixed Date

Training is due by a specific, unchanging date. This is ideal for one-time requirements or requirements with hard external deadlines.

**Use Cases:**

- Grant-mandated training deadlines
- New regulation compliance dates
- Probationary period milestones
- Specific event preparation

**How it works:**

- Due date is set once and does not change
- Typically used for non-recurring requirements

### Choosing the Right Due Date Type

| Scenario                         | Recommended Type     | Why                                  |
| -------------------------------- | -------------------- | ------------------------------------ |
| "Complete 24 hours by year end"  | Calendar Period      | Aligns with reporting cycles         |
| "Recertify CPR every 2 years"    | Rolling              | Based on individual completion dates |
| "Keep EMT cert current"          | Certification Period | Matches external cert expiration     |
| "Complete by grant deadline"     | Fixed Date           | Hard external deadline               |
| "Quarterly training drills"      | Calendar Period      | Recurring calendar-based             |
| "Physical fitness test annually" | Rolling              | Individual anniversary dates         |

---

## Training Requirements

### Requirement Types

#### 1. Hours-Based Requirements

Track cumulative training hours.

```json
{
  "requirement_type": "hours",
  "required_hours": 100,
  "due_date_type": "calendar_period",
  "period_start_month": 1,
  "period_start_day": 1,
  "category_ids": ["firefighting-uuid", "ems-uuid"]
}
```

**With Rolling Due Date:**

```json
{
  "requirement_type": "hours",
  "required_hours": 24,
  "due_date_type": "rolling",
  "rolling_period_months": 12
}
```

#### 2. Course-Based Requirements

Require completion of specific courses.

```json
{
  "requirement_type": "courses",
  "required_courses": [
    "firefighter-i-course-uuid",
    "firefighter-ii-course-uuid"
  ]
}
```

> `required_courses` is a flat array of course-ID strings (not objects). The
> compliance evaluator matches a member's completed `course_id` against these
> values directly.

**Pick from the course library, don't type names** _(2026-08-07)_. All three
places a requirement is defined — the create-pipeline wizard, the pipeline
requirement modal, and the department requirements page — now offer a
`CourseLibraryPicker` over the department's course catalog, so a real course id
is stored rather than an id list nobody could supply by hand.

> **This fixed a requirement that could never be completed.** The department
> requirements page used to collect `required_courses` as **free-text course
> names**, one per line, while every evaluator compares that column against a
> record's `course_id`. A typed-in name matched nothing, so the requirement read
> as permanently incomplete for everyone. If you have department requirements
> created before 2026-08-07 that never show anyone compliant, re-open them and
> pick the courses from the library.
>
> The NIMS/ICS starter template seeded four such names. It now names them in its
> description for the officer to link, since course-library ids are per-department
> and a template cannot know them in advance.

`required_courses` is a client-supplied array of foreign keys, so every write
path (program build, requirement create/update, and the department requirement
endpoints) validates the ids against the caller's organization. An invalid id is
reported only as invalid — it cannot be used to probe another tenant for the
existence of a course (XC-1).

**Switching a requirement away from `courses`/`certification` clears its
links**, since a leftover course id silently narrows the hours evaluator to only
that course's records.

#### 2a. Freshness Window — `recency_days` _(2026-08-07)_

Course and certification requirements can demand that the completion itself be
**recent**:

```json
{
  "requirement_type": "courses",
  "required_courses": ["cpr-course-uuid"],
  "recency_days": 180
}
```

Off by default (`null`), so nothing changes for existing requirements.

**This is the case a `one_time` requirement could not express.** Its frequency
window is unbounded, so a member who took CPR three years ago read as satisfied
forever — exactly what a recruit school needs to reject.

> **`recency_days` is not `rolling_period_months`.** They are easy to confuse and
> they answer different questions:
>
> |                         | Question it answers              | Scope                                         |
> | ----------------------- | -------------------------------- | --------------------------------------------- |
> | `rolling_period_months` | "How often must this be redone?" | A recurring **obligation** on the member      |
> | `recency_days`          | "How old may the completion be?" | A validity **window on an individual record** |
>
> Because they are independent, a department's one-time CPR requirement and a
> recruit pipeline's 180-day one can point at **the same course** and disagree
> about **the same record**. That is intended.

**Evaluation order.** The window narrows the record pool _before_ the frequency
window in every evaluator (compliance matrix, member compliance summary,
competency matrix), so it can only ever _remove_ records — the narrower of the
two always wins.

**It also gates the officer apply-training-record path.** That path is an
explicit sign-off and bypasses the external-credit flag by design, but it must
not bypass this: crediting a three-year-old record to a "within 180 days"
requirement would quietly defeat the rule the officer set. Both callers (record
apply, submission approval) pass the completion date and are rejected pre-flight,
before anything is committed.

> **Edge case — a record with no completion date fails the check** rather than
> slipping through, because the window cannot be verified against it.
>
> _(Fixed 2026-08-12.)_ The apply path did not actually enforce this until now:
> its recency check was wrapped in `if completed_on is not None`, so an undated
> record **failed open** and credited against a windowed requirement with no
> freshness ever verified — contradicting the read-path evaluator
> (`is_recent_enough`), which already treated a dateless record as not fresh.
> The officer now gets a 400 at the approve/apply step: _"That training has no
> completion date, so it can't be credited toward this requirement's N-day
> window."_ Nothing is mutated — the submission is not approved-but-unapplied.
> Scope to keep in mind: the rejection happens at the **officer apply step**,
> only against requirements that set `recency_days`; member submission itself
> is unaffected, requirements without a window still accept undated records,
> and undated records credited before the fix are not backed out.

> **The window can be lifted again.** `recency_days` is in the update path's
> clearable set; without that the shared update loop would read "unset" as "leave
> alone" and make the setting one-way.

#### 3. Certification Requirements

Require obtaining certifications.

```json
{
  "requirement_type": "certification",
  "required_certifications": ["CPR", "EMT"],
  "due_date_type": "certification_period"
}
```

**With Rolling Recertification:**

```json
{
  "requirement_type": "certification",
  "required_certifications": ["CPR"],
  "due_date_type": "rolling",
  "rolling_period_months": 24,
  "category_ids": ["bls-uuid"]
}
```

**Linking to a library course** _(2026-08-07)_. A certification requirement may
also carry `required_courses`, which matches a record **exactly** by course id.
This is an _additional_ match on top of the existing name / `training_type` /
registry-code heuristics — those must keep working for requirements created
before the link existed. The predicate was duplicated across three evaluators and
is now a single shared `certification_record_matches`.

`recency_days` (see above) applies to certification requirements too.

#### 4. Shift Requirements

Require completing a number of shifts.

```json
{
  "requirement_type": "shifts",
  "required_shifts": 24,
  "time_limit_days": 180
}
```

#### 5. Call Requirements

Require responding to calls/incidents.

```json
{
  "requirement_type": "calls",
  "required_calls": 50,
  "required_call_types": ["structure_fire", "ems", "mva"]
}
```

#### 6. Skills Evaluation

Require demonstrating skills with officer evaluation.

```json
{
  "requirement_type": "skills_evaluation",
  "required_skills": ["scba-donning-skill-uuid", "ladder-throw-skill-uuid"]
}
```

> `required_skills` (like `required_courses` and `required_roles`) is a flat
> array of ID/slug strings, not objects.

#### 7. Checklist Requirements

Require completing a checklist of tasks. Steps are **signed off one at a time**,
and the requirement's completion is `ticked / total` — so a member six steps into
eight reads 75%, not 0%.

```json
{
  "requirement_type": "checklist",
  "checklist_items": [
    { "id": "…", "text": "Complete station tour", "member_visible": true },
    { "id": "…", "text": "Review SOPs", "member_visible": true },
    { "id": "…", "text": "References called", "member_visible": false }
  ]
}
```

| Field            | Meaning                                                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | Assigned server-side when a step is created. Send it back on edit so the step keeps its identity — and the ticks recorded against it — through a rename or a reorder         |
| `text`           | 1–500 chars, trimmed                                                                                                                                                         |
| `member_visible` | `true` by default. `false` keeps the step off the member's view — background check returned, references called. **Hiding a step is the deliberate choice, not the fallback** |

**Both shapes are accepted on input.** A bare string, an object, or a mix
normalizes to the object form (`app/utils/checklist.py` → `app/schemas/checklist.py`),
which is why the built-in sample templates still declare their steps as plain
strings. **Legacy string rows normalize on read** rather than through a
migration: it costs no lock on a JSON column, and every write goes through the
one helper, so the rest of the codebase sees a single shape.

Progress is recorded by `PATCH /progress/{progress_id}` with
`checklist_done: [step_id, …]`.

> **Hidden steps still count toward the denominator.** Excluding them would let a
> requirement read 100% while the background check was outstanding. The member is
> shown `+N more steps your officer records` instead of a total that does not
> match what is on their screen.

> **Before 2026-08-09 none of this was visible to anyone.** The requirement stored
> the list, and nothing rendered it: the member saw the requirement's title and had
> to guess, the officer signing it off saw "8 items" and not the items, and the
> whole thing was one all-or-nothing tick.

#### 8. Knowledge Test Requirements

Require a passing score on a knowledge test. The score arrives one of two ways,
and both share the requirement's `max_attempts`:

- **Online.** A test built under Training Administration > Evaluations >
  Knowledge Tests and linked to the requirement (**Counts toward
  requirements**) records its score here on its own once grading is final.
  Nobody types it.
- **On paper.** An officer records a `test_score` (0-100) via the progress
  endpoint; pass/fail comes from `passing_score` (default 70).

```json
{
  "requirement_type": "knowledge_test",
  "passing_score": 80,
  "max_attempts": 3
}
```

> Building, taking and grading online tests is covered in the
> [Online Knowledge Tests guide](./training/02-knowledge-tests.md). Its
> endpoints are in the wiki's
> [Training (Developer)](../wiki/Module-Training-Developer.md#knowledge-tests)
> page.

> **`max_attempts` is enforced by skills testing too** _(2026-08-08)_. It used to
> be honoured only on the officer-entered knowledge-test path, so a candidate
> capped at two attempts could be given a third **skills** evaluation and have the
> pass credited to the pipeline. Both creating and completing an official skills
> test now check the cap — creation, so an examiner is refused before running an
> evaluation that could not count; completion, because several tests can be
> started before any is submitted.
>
> An attempt is a **completed, official, non-voided** test against that
> requirement, **pass or fail**. Voided results do not consume a chance (the
> department withdrew them) and practice attempts never do. A requirement already
> **completed, verified or waived** is exempt, matching the knowledge-test path
> and keeping recertification testing possible. See
> [SKILLS_TESTING_FEATURE.md §14.5](./SKILLS_TESTING_FEATURE.md).

#### 9. Shift-Evaluation Requirements

Four types are credited only by submitted shift evaluations the member can
see, never by a training record (owner decision 2026-11-14): whether the
requirement is a program's own (the credit ledger) or a department requirement
linked into the program, graded by `training_compliance`. The per-type rule is
`shift_evaluation_rules.credit_units`.

| Type               | Target field          | One evaluation credits                                                                |
| ------------------ | --------------------- | ------------------------------------------------------------------------------------- |
| `evaluated_shifts` | `required_shifts`     | 1, or 0 when `evaluation_excludes_lowest_rating` and any item is at the lowest rating |
| `transports`       | `required_transports` | the evaluation's `transports` statistic                                               |
| `refusals`         | `required_refusals`   | the evaluation's `refusals` statistic                                                 |
| `evaluated_calls`  | `required_calls`      | the evaluation's `calls` statistic _(2026-11-15)_                                     |

`evaluated_calls` shares `required_calls` with the `calls` type; every reader
that grades `calls` checks the type first, and `calls` stays credited by shift
reports, so no call counts toward both. Migration `9d044fc1d81b` widens the
`requirement_type` ENUM; its downgrade turns `evaluated_calls` requirements into
`checklist`.

```json
{
  "requirement_type": "evaluated_calls",
  "required_calls": 25
}
```

**Credit is re-stated** _(2026-11-16)_ when a requirement's type or
`evaluation_excludes_lowest_rating` changes (every evaluation's credit is
re-counted, or removed where evaluations no longer count), and when a member is
taken off a shift or marked No-show (that shift's evaluation credit is taken
back). An outside entry moved to an agency that does not evaluate shifts, and a
program dropped from a combined evaluation's scope, keep earlier credit until
the evaluation is saved again (`docs/KNOWN_LIMITATIONS.md`).

**Which evaluations a shift needs is frozen at its end** _(2026-11-15)_. The
first read after a department shift's `end_time` stores each crew member's
evaluations in `shifts.evaluation_requirements` (migration `611204dcf8d1`), and
later reads use it; the crew itself stays live. Outside-shift entries are
always worked out live. A form a program or the general-form setting names
cannot be deactivated, and an inactive form cannot be newly chosen for either.

### Requirement Sources

- **Department**: Custom requirements created by the training officer
- **State**: State-mandated requirements
- **National**: National registry requirements (NFPA, NREMT, Pro Board)

### Customizing Registry Requirements

Registry requirements are editable by default. Training officers can:

- Modify time limits
- Add program-specific descriptions
- Set custom deadlines
- Add prerequisite flags
- Change sort order

---

## Training Programs

### Program Structure Types

#### Flexible Programs

Members can complete requirements in any order.

**Use case**: Annual continuing education requirements

#### Phase-Based Programs

Requirements organized into phases with prerequisites.

**Use case**: Probationary firefighter program (Orientation → Skills → Certification)

### Creating a Program

```typescript
const program = {
  name: "Probationary Firefighter Program",
  description: "Complete training path for probationary members",
  target_position: "probationary",
  structure_type: "phases",
  time_limit_days: 365,
  warning_days_before: 30,
  prerequisite_program_ids: [], // No prerequisites for entry-level
  allows_concurrent_enrollment: false, // Flag members active in another program
  reminder_conditions: {
    days_before_deadline: [90, 30, 7],
    send_if_below_percentage: 40, // leave the on-track recruits alone
  },
};
```

### Adding Phases

```typescript
const phase1 = {
  program_id: programId,
  phase_number: 1,
  name: "Orientation",
  description: "Initial orientation and safety training",
  prerequisite_phase_ids: [],
  requires_manual_advancement: false, // Auto-advance when complete
  time_limit_days: 30,
};

const phase2 = {
  program_id: programId,
  phase_number: 2,
  name: "Skills Development",
  description: "Hands-on skills training and evaluation",
  prerequisite_phase_ids: [phase1.id], // can't start until Orientation is finished
  requires_manual_advancement: true, // Officer must approve
  time_limit_days: 180,
};
```

### Adding Requirements to Program

When a requirement is added to a program that already has members enrolled, the
request carries `apply_to_current_enrollments` _(2026-10-03)_. `true` (the
default, and the previous behaviour) adds it to every current enrollment's
progress. `false` records it as **waived** for every active or on-hold
enrollment — a missing progress row would block their phase advancement — so
only members who enroll later must complete it; audited as
`program_requirement_waived_for_current_enrollees`. The UI asks this under
**Members already enrolled** when adding, never when editing a link.

```typescript
const programRequirement = {
  program_id: programId,
  phase_id: phase1Id, // Or null for program-level
  requirement_id: requirementId,
  is_required: true,
  is_prerequisite: false, // true = the rest of this phase stays locked until it's done
  sort_order: 1,
  // Shown to members in place of the requirement's own description.
  program_specific_description: "Complete within your first 30 days",
  // Due 30 days after each member enrolls (1–3650; omit for no due date).
  custom_deadline_days: 30,
  // Emailed to the member once, when they complete the requirement.
  notification_message: "Orientation done — welcome aboard!",
};
```

### Adding Milestones

```typescript
const milestone = {
  program_id: programId,
  phase_id: null, // Program-level milestone
  name: "Engine Company Ready",
  description: "Halfway through, with pump operations done",
  completion_percentage_threshold: 50, // optional; AND-ed with the items
  items: [
    { item_type: "course", item_id: pumpOpsCourseId },
    { item_type: "skill_test", item_id: pumpSkillTemplateId },
  ],
  item_match_mode: "all", // or "any"
  counts_prior_completions: false,
  notify_member: true,
  notification_message: "Great progress! You're ready for engine company work.",
  notify_position_ids: [quartermasterPositionId],
  notify_user_ids: [],
  officer_message: "Uniform and gear issue may be due.",
};
```

The editor's choices come from `GET /api/v1/training/programs/milestone-options`
(active courses, skills tests and knowledge tests, positions and current
members; `training.manage`). On an update, `items` and each recipient list
replace the stored set when sent.

A duplicated program keeps every milestone's items and recipients. An export
carries the recertification cycle and each requirement's targets, but not its required
courses, which are chosen again after an import. It carries milestone items by type and name and positions by slug, never chosen members; an
import matches them by name and slug in the importing department and lists any
item it could not match in `unmatched_milestone_items`.

---

## Enrollment & Progress

### Enrolling Members

#### Single Enrollment

```typescript
const enrollment = {
  user_id: memberId,
  program_id: programId,
  target_completion_date: "2026-12-31",
  notes: "Started as probationary member on Jan 22, 2026",
};
```

> The program detail page's **Enrollments tab** lists enrolled members **by name**
> (via `GET /programs/{program_id}/enrollments`) with their progress, and the
> single-enroll flow uses a **searchable member picker** rather than raw UUIDs.

#### Bulk Enrollment

```typescript
const bulkEnrollment = {
  user_ids: [memberId1, memberId2, memberId3],
  target_completion_date: "2026-12-31",
};

const response = await api.post(
  `/training/programs/programs/${programId}/bulk-enroll`,
  bulkEnrollment,
);

// Response includes success count and any errors
console.log(`Enrolled ${response.success_count} members`);
console.log(`Errors: ${response.errors}`);
```

> Bulk enrollment skips members who have not finished a prerequisite program, or
> who are already enrolled in this one, and names them in the `errors` list. A
> member active in another program is enrolled: `allows_concurrent_enrollment`
> only marks them in the picker.

### Tracking Progress

Officers open an enrollment and update each requirement via
`PATCH /progress/{progress_id}` (`RequirementProgressUpdate`). A single call can:
set the status, log a numeric `progress_value`, record a `test_score`, and/or
apply officer verification.

```typescript
const progress = {
  enrollment_id: enrollmentId,
  requirement_id: requirementId,
  status: "in_progress", // not_started, in_progress, completed, waived
  progress_value: 45, // e.g., 45 hours, 45 shifts, etc.
  progress_percentage: 45, // Calculated automatically
  progress_notes: {
    "2026-01-22": "Completed 8 hours of training",
    "2026-01-29": "Completed additional 12 hours",
  },
};
```

**How percentages are computed:**

- **Numeric types** (hours, shifts, calls): `progress_value / required × 100`
  (waiver-adjusted where applicable), auto-completing at 100%.
- **Courses**: `completed course count / len(required_courses) × 100`,
  auto-completing at 100%. (Course-count requirements are not waiver-adjusted.)
- **Non-numeric types** (checklist, skills_evaluation, certification,
  knowledge_test): marking the requirement `completed`, `verified`, or `waived`
  sets its `progress_percentage` to 100 directly — so these advance the rollup
  even though they carry no numeric value. Previously only numeric types could
  move progress off 0%.
- **Enrollment rollup**: the enrollment's overall percentage is the **average of
  its _required_ requirements' percentages**. It auto-completes at 100% and, if a
  completed enrollment later drops below 100% (e.g. a new required requirement is
  added), it **re-opens to `active`**.
- **A correction reopens the requirement, not the enrollment** _(owner decision
  2026-11-23)_. When a correction to credit already given — an edited shift
  report or a re-finalized session (the restate path of
  `apply_requirement_credit`) or a voided credited record
  (`revoke_requirement_credit`) — takes a `COMPLETED` requirement below its
  target, `_reopen_if_below_target` sets it back to `IN_PROGRESS` and clears
  `completed_at`; a later restore completes it again. `VERIFIED` and `WAIVED`
  rows and requirements with no numeric target are left alone. On these paths
  the enrollment's completion, any phase advancement and issued certificates
  stand (`keep_enrollment_completion` / `keep_completed`); every other progress
  write keeps the re-open rule above. The training officers get a bell notice
  and the `program_requirement_reopened` email (`program_requirement_reopen.py`;
  migration `bfb747c095c3`).

#### Knowledge-Test Scoring

A linked online test records its final score through this same path. For a
paper exam, an officer submits a `test_score` (0-100):

- Pass/fail is derived from the requirement's `passing_score` (default **70**).
- The raw score plus attempt history are recorded in `progress_notes`
  (`test_attempts`, `latest_score`, `passing_score`, `passed`).
- A **pass** completes the requirement (which then rolls up and can advance the
  phase); a **fail** is recorded and leaves the requirement `in_progress`.
- `max_attempts` is enforced: once attempts are exhausted and the requirement is
  not yet satisfied, further scores are rejected.

```http
PATCH /api/v1/training/programs/progress/{progressId}
Content-Type: application/json

{ "test_score": 82 }
```

### Phase Advancement

After **every** progress update the enrollment auto-advances through any
**consecutive complete phases** (`_is_phase_complete` = all _required_
requirements in the phase at 100%), **stopping** at any phase flagged
`requires_manual_advancement`. This runs as a no-op for non-phased programs and
enrollments without a current phase. When a phase is advanced, the (previously
unused) phase-advancement notification is sent to the member.

#### Manual Phase Advancement

For phases with `requires_manual_advancement: true`, a training officer must
advance the member explicitly:

```http
POST /api/v1/training/programs/enrollments/{enrollmentId}/advance-phase?force=false
```

- By default the current phase's required requirements must be complete;
  `force=true` overrides that gate.
- Errors if the enrollment is already at the final phase, or the program is not
  phase-based.

### Automatic Feeds into Pipeline Progress

Every automatic source routes through the same `update_requirement_progress`
path, so the percentage math, auto-completion, enrollment rollup, and
phase-advancement all run consistently:

- **Shift completion reports** → shifts / calls / hours / skills_evaluation
  requirements (see [Shift Completion Reports](#shift-completion-reports)).
- **Training session approval** → the session's linked requirement (when the
  session carries `program_id` + `requirement_id`), **or**, when the session is
  linked to a program and a **category** (`category_id`, no `requirement_id`),
  it **fans out** to that program's requirements tagged with the category. This
  is applied **after** the approval + records commit. (This fixes the prior bug
  where session attendance bumped a raw value but never computed a percentage, so
  the pipeline still read 0%.)
- **Skills test pass** → marks the linked `skills_evaluation` requirement
  complete (see [Skills Testing Module](#skills-testing-module)).

---

## Member Experience

### Dashboard Widget

Members see a training progress widget on their dashboard showing:

- The first two active programs, with a link to the rest on My Training
- Progress percentage with color-coded bars
- Next 1-2 steps/requirements
- Upcoming deadline warnings
- Click-through to detailed view

### Detailed Progress View

The full progress page shows:

- All enrolled programs
- Overall progress percentage
- Time remaining to deadline
- Current phase (for phase-based programs)
- All requirements grouped by phase
- Individual requirement progress bars
- Completed vs. pending status
- Next milestones
- Behind schedule warnings

### Student Progression View

Members have a read-only progression view at `/training/my-progress/:enrollmentId`
(linked from the **My Training** page). It reuses `GET /enrollments/{id}` (members
may read their own enrollment) and shows:

- Current phase and overall progress percentage
- Time remaining / behind-schedule status
- Next milestones
- Requirements grouped by phase, with a **"You are here"** marker on the current phase

### Next Steps Logic

**One-list (flexible) programs**: Shows any incomplete required requirements

**Phase-Based Programs**: Shows incomplete requirements in current phase

### Deadline Warnings

The member's progress page shows the days left, or the days overdue once the
date has passed. The `enrollment_deadline_warnings` sweep messages members on
the program's own schedule (see [Deadline Reminders](#deadline-reminders)).

A requirement with its own due date (see "Per-Requirement Due Dates" above) is
reminded separately, daily, by `program_requirement_deadlines`.

### Past the Deadline

An enrollment that passes its completion date without finishing moves to
**Expired**. The member and the training officers are both notified. Expiry
happens when a coordinator opens the member's progress, and a daily 5:15 AM
sweep (`enrollment_expiry`) catches the enrollments nobody is watching — daily
rather than weekly, since an expired member reading "active, 6 days overdue" is
the state this is meant to eliminate.

Nothing is lost: every completed requirement stays completed. From the member's
progress dialog an officer can **Reopen enrollment**, optionally on a new
deadline, which returns it to Active and re-runs the completion check (so a
member who finished the work while expired is marked complete rather than
waiting for the next edit). Reopening requires `training.manage`.

---

## Training Officer Workflow

### 1. Set Up Categories (Optional but Recommended)

Categories help organize your training and allow flexible requirement satisfaction.

Import a registry that is split into topic areas, or create them through the API
(see [Creating Categories](#creating-categories)). Then assign them to courses
and requirements.

### 2. Set Up Requirements

#### Option A: Import from Registry

1. Open **Training Administration → Curriculum → Programs → Requirements**
2. Under **Import from Registry**, click a registry — "Import NFPA", "Import Pro
   Board", or an NREMT provider level ("Import NREMT — EMR / EMT / Advanced EMT
   (AEMT) / Paramedic")
3. A picker opens listing that registry's requirements. **Tick exactly the ones you
   want** (everything not already in your library is pre-selected; requirements you've
   already imported are shown as "Imported" and locked out). Use "Select all / Clear
   all" to bulk-toggle.
4. Click "Import N" to add just the selected requirements
5. Customize as needed (including due date types)

**Connecting courses to section-based requirements.** Some registry requirements
(e.g. the NREMT provider levels) distribute their hours across **topic-area sections**
— Airway, Cardiology, Trauma, Medical, Operations. Importing one of these:

1. Auto-creates a **training category per section** (deduped by registry code) if the
   org doesn't already have it, and links the requirement to those categories. The
   import picker shows each requirement's sections, and the result reports how many
   categories were created.
2. To make a course count toward a section, edit the course (Course Library) and tag it
   with the matching section category. Sessions and training records tagged with that
   category count too.

The compliance engine sums only the hours whose category matches the requirement's
linked categories, so tagging your Airway course with the "Airway…" category makes its
hours count toward that requirement's Airway section.

#### Option B: Create Custom Requirement

> **Editing from this tab** _(2026-08-08)_: every requirement card on the
> Training Programs → Requirements tab has an **Edit** button (plus a **New
> Requirement** button on the tab) using the shared
> `components/training/RequirementModal` — you no longer have to detour to the
> Training Administration requirements page to change a requirement you created or
> imported here. Registry-imported requirements (`is_editable = false`) show a
> read-only marker because the backend refuses to update them — customize by
> creating a department copy instead.

1. On **Training Administration → Curriculum → Requirements**, click **Create
   Requirement** (**New Requirement** on the Programs → Requirements tab)
2. Fill in details:
   - Name and description
   - Requirement type (hours, shifts, etc.)
   - Source (department)
   - **Due Date Type** (Calendar Period, Rolling, Certification Period, or Fixed Date)
   - **Due Date Configuration**:
     - For Calendar Period: Set period start month and day
     - For Rolling: Set rolling period in months
   - **Categories** (optional): Select categories that satisfy this requirement
   - Applicability (positions/roles)

#### Option C: Use Requirement Templates

1. Click **Use Template** on **Training Administration → Curriculum → Requirements**
2. Choose from the built-in templates for common standards:
   - **NFPA 1001 Firefighter Annual Training** (36 hrs, annual, calendar period)
   - **NFPA 1500 Occupational Safety Training** (8 hrs, annual, calendar period)
   - **NREMT EMT Recertification** (40 hrs, 24-month rolling period)
   - **CPR/BLS Certification** (certification, 24-month rolling period)
   - **Hazmat Operations Refresher** (course you link, annual — OSHA 29 CFR 1910.120)
   - **Bloodborne Pathogens Annual Refresher** (course you link, annual — OSHA 29 CFR 1910.1030)
   - **HIPAA Privacy & Security Awareness** (course you link, annual — 45 CFR 164.530(b))
   - **SCBA Fit Test & Respiratory Protection** (checklist, annual — OSHA 29 CFR 1910.134)
   - **NIMS/ICS Initial Certification** (ICS-100/200, IS-700/800 courses, one-time)
   - **New Member Orientation Checklist** (checklist, one-time, probationary members)
3. Selecting a template opens the create form pre-filled — review and adjust
   the hours, due date configuration, and assignment before saving. The
   Hazmat, Bloodborne Pathogens and HIPAA templates are Courses requirements:
   pick the department's course for that topic from the library. Templates
   based on national standards carry NFPA/NREMT/OSHA/HIPAA/FEMA source
   attribution automatically.

> **Warning:** never model a topic-specific mandate (HIPAA, bloodborne
> pathogens, a policy acknowledgment) as an **Hours** requirement filtered only
> by training type — any course of that type will satisfy it. A department's
> HIPAA refresher, built that way, was shown as met by two medical CE courses
> and no HIPAA training. Link the requirement to the course instead. See
> [Never Use an Hours Requirement for a Required Topic](./training/02-training.md#never-use-an-hours-requirement-for-a-required-topic).

### 3. Create Training Program

#### Option A: Create from Scratch

1. Open **Training Administration → Curriculum → Programs**
2. Click **New Pipeline**
3. Fill in program details:
   - Name and description
   - Target position
   - Structure type
   - Time limits
   - Prerequisite programs
   - Concurrent enrollment settings

#### Option B: Duplicate from Template

1. Open the template or program
2. Click **Duplicate**
3. The system creates an independent copy with its version increased
4. Rename the copy under **Edit pipeline details**

### 4. Configure Program Structure

#### For Phase-Based Programs:

1. Add phases in order
2. Set prerequisites for each phase
3. Configure manual advancement if needed
4. Add requirements to each phase
5. Set phase-specific time limits

#### For All Programs:

1. Add requirements to program
2. Set requirement order/priority
3. Add custom descriptions
4. Configure deadlines
5. Set up milestones

### 5. Enroll Members

1. Open the program
2. Click **Enroll Members**
3. Tick one or more members. The picker shows who is eligible; a member with an
   unfinished prerequisite program cannot be chosen, and one who is active in
   another program is marked but can be
4. Set a target completion date and add notes, if wanted
5. Read the result, which names anyone who could not be enrolled

### 6. Monitor Progress

#### Program-Level View:

- Number of enrolled members
- Average completion percentage
- Members behind schedule
- Upcoming deadlines

#### Member-Level View:

- Individual progress percentage
- Completed requirements
- Pending requirements
- Time remaining
- Next steps

### 7. Verify & Approve

#### Verify Completions:

1. Review submitted requirement completions
2. Check supporting documentation
3. Verify or request corrections
4. Add verification notes

#### Approve Phase Advancements:

1. Review phase completion
2. Evaluate readiness for next phase
3. Approve or request additional training
4. Member automatically advances

---

## API Reference

### Programs

#### Create Program

```http
POST /api/v1/training/programs/programs
Content-Type: application/json

{
  "name": "Program Name",
  "description": "Description",
  "structure_type": "phases",
  "time_limit_days": 365,
  "prerequisite_program_ids": ["uuid"],
  "allows_concurrent_enrollment": false
}
```

#### Build Program (atomic)

Create a program together with all of its phases, requirements, and milestones in
a single transaction (backs the create-pipeline wizard). Program `code` and
`version`, and each phase's `requires_manual_advancement`, are persisted and
returned (these were previously silently dropped). Requires `training.manage`.

```http
POST /api/v1/training/programs/programs/build
Content-Type: application/json

{
  "program": {
    "name": "Probationary Firefighter Program",
    "code": "PROBIE",
    "version": 2,
    "structure_type": "phases"
  },
  "phases": [
    { "phase_number": 1, "name": "Orientation", "requires_manual_advancement": false, "requirements": [], "milestones": [] }
  ]
}
```

#### Get Program Details

```http
GET /api/v1/training/programs/programs/{programId}
```

#### Duplicate Program

```http
POST /api/v1/training/programs/programs/{programId}/duplicate?new_name=Program%20v2&increment_version=true
```

### Requirements

#### Create Requirement

```http
POST /api/v1/training/programs/requirements
Content-Type: application/json

{
  "name": "Requirement Name",
  "requirement_type": "hours",
  "required_hours": 100,
  "source": "department"
}
```

#### Import Registry

```http
POST /api/v1/training/programs/requirements/import/nfpa?skip_existing=true
```

### Enrollment

#### Enroll Member

```http
POST /api/v1/training/programs/enrollments
Content-Type: application/json

{
  "user_id": "uuid",
  "program_id": "uuid",
  "target_completion_date": "2026-12-31"
}
```

#### Bulk Enroll

```http
POST /api/v1/training/programs/programs/{programId}/bulk-enroll
Content-Type: application/json

{
  "user_ids": ["uuid1", "uuid2"],
  "target_completion_date": "2026-12-31"
}
```

#### List Program Enrollments

Returns each enrollment with the member's name and progress. Requires
`training.view_all` OR `training.manage`.

```http
GET /api/v1/training/programs/programs/{programId}/enrollments?status=active
```

#### Get Member Progress

```http
GET /api/v1/training/programs/enrollments/{enrollmentId}
```

#### Advance Phase (manual)

Advances the enrollment to the next phase. Requires the current phase to be
complete unless `force=true`. Requires `training.manage`.

```http
POST /api/v1/training/programs/enrollments/{enrollmentId}/advance-phase?force=false
```

### Progress

#### Update Requirement Progress

Set status, log a numeric `progress_value`, record a knowledge-test `test_score`
(0-100), and/or apply officer verification. Officers (`training.manage`) may
update any member's progress; other users may only update their own.

```http
PATCH /api/v1/training/programs/progress/{progressId}
Content-Type: application/json

{
  "status": "in_progress",
  "progress_value": 45,
  "test_score": 82,
  "progress_notes": {"2026-01-22": "Completed training"}
}
```

---

## Database Schema

### Key Tables

#### `training_categories`

- id, organization_id, name, code
- description, color, icon
- parent_category_id (self-referential for hierarchy)
- sort_order, active
- created_at, updated_at, created_by

#### `training_programs`

- id, organization_id, name, description
- version, code
- target_position, target_roles
- structure_type (flexible, phases; `sequential` on older programs only)
- prerequisite_program_ids
- allows_concurrent_enrollment
- time_limit_days, warning_days_before
- reminder_conditions (JSON)
- is_template, active

#### `program_phases`

- id, program_id, phase_number, name
- prerequisite_phase_ids
- requires_manual_advancement
- time_limit_days

#### `training_requirements`

- id, organization_id, name, description
- requirement_type (hours, courses, shifts, calls, etc.)
- source (department, state, national)
- registry_name, registry_code
- required_hours, required_shifts, required_calls, etc.
- **passing_score** (for knowledge_test — default 70 when unset)
- **max_attempts** (for knowledge_test — attempt cap)
- frequency, time_limit_days
- applies_to_all, required_positions, required_roles
- **due_date_type** (calendar_period, rolling, certification_period, fixed_date)
- **rolling_period_months** (for rolling due dates)
- **period_start_month** (1-12, for calendar period)
- **period_start_day** (1-31, for calendar period)
- **category_ids** (JSON array of category UUIDs)

#### `training_courses`

- id, organization_id, name, code
- training_type, duration_hours, credit_hours
- prerequisites, expiration_months
- **category_ids** (JSON array of category UUIDs)
- **program_id** (pipeline this course's cohorts enrol members in; set when a
  cohort generates one)

#### `course_classes`

One row of a multi-class course's syllabus (see [Multi-Class Courses](#multi-class-courses--cohorts)).

- id, organization_id, course_id (the container course)
- **class_course_id** (the catalog course taught — required)
- sequence, section_name, title, description
- **day_offset** (days from the cohort start), **start_time** (local `HH:MM`),
  duration_minutes
- credit_hours, instructor_id, instructor, location_id, location
- category_id, requirement_id, phase_id (pipeline linkage copied onto sessions)
- is_required, counts_toward_certification, active
- Unique on (course_id, sequence)

#### `course_cohorts`

- id, organization_id, course_id, name, code, description
- start_date, status (draft, scheduled, in_progress, completed, cancelled)
- program_id
- meeting_days (JSON), default_start_time, default_duration_minutes
- **date_roll_policy** (none, next_business_day, next_meeting_day),
  **blackout_dates** (JSON array of ISO dates)
- location_id, location, requires_rsvp, auto_create_records
- generated_at, generated_by

#### `course_cohort_classes`

A syllabus row materialized onto real dates. This row is the stable identity of
"class 7 of the fall recruit school"; the Event and TrainingSession are its
current realization, which is what makes rescheduling and idempotent
regeneration possible.

- id, organization_id, cohort_id, course_class_id (null for ad-hoc classes)
- sequence, title, description
- scheduled_start, scheduled_end (**UTC**)
- event_id (unique, SET NULL), training_session_id
- status (scheduled, completed, cancelled), cancellation_reason
- class_course_id, credit_hours, instructor_id, location_id, category_id,
  requirement_id, phase_id
- Unique on (cohort_id, sequence) and **(cohort_id, course_class_id)** — the
  latter is the idempotency key that makes regeneration safe

#### `course_cohort_members`

- id, organization_id, cohort_id, user_id
- enrollment_id (the ProgramEnrollment tracking their pipeline progress)
- status (active, withdrawn, completed), withdrawn_at, added_at, added_by
- Unique on (cohort_id, user_id)

#### `program_requirements`

- id, program_id, phase_id, requirement_id
- is_required, is_prerequisite
- sort_order
- program_specific_description (shown to members instead of the requirement's)
- custom_deadline_days (due N days after enrollment; derived, never stored per member)
- notification_message (emailed once on completion)

#### `program_milestones`

- id, program_id, phase_id
- name, description
- completion_percentage_threshold (nullable — a milestone may wait on items only)
- item_match_mode (all, any), counts_prior_completions
- notification_message (to the member), notify_member
- notify_position_ids, notify_user_ids, officer_message
- requires_verification

#### `program_milestone_items`

- id, milestone_id, item_type (course, skill_test, knowledge_test)
- course_id / skill_template_id / knowledge_test_id — exactly one, by type
- sort_order

#### `program_milestone_achievements`

- id, milestone_id, enrollment_id (unique together)
- outcome (notified, skipped), reached_at

#### `program_enrollments`

- id, user_id, program_id
- enrolled_at, target_completion_date
- current_phase_id
- progress_percentage
- status (active, completed, expired, on_hold, withdrawn, failed)
- completed_at, deadline_warning_sent

#### `requirement_progress`

- id, enrollment_id, requirement_id
- status (not_started, in_progress, completed, verified, waived)
- progress_value, progress_percentage
- progress_notes (JSON)
- started_at, completed_at
- verified_by, verified_at

---

## Best Practices

### For Training Officers

1. **Start with Templates**: Use existing templates and customize rather than starting from scratch
2. **Set Realistic Deadlines**: Give members adequate time to complete requirements
3. **Use Milestones**: Break long programs into milestones for motivation
4. **Monitor Regularly**: Check member progress weekly
5. **Provide Feedback**: Use progress notes to give constructive feedback
6. **Verify Thoroughly**: Don't just check boxes - ensure competency

### For Department Administrators

1. **Import Registries First**: Get standard requirements from national registries
2. **Customize Thoughtfully**: Only modify registry requirements when necessary
3. **Set Prerequisites**: Ensure proper progression through training levels
4. **Bulk Enroll**: Use bulk enrollment for cohorts starting together
5. **Review Reports**: Regularly review program effectiveness
6. **Update Templates**: Keep templates current with changing requirements

### For Members

1. **Check Dashboard Daily**: Stay aware of upcoming deadlines
2. **Complete Prerequisites First**: Focus on prerequisite requirements
3. **Track Progress**: Update your progress regularly
4. **Ask Questions**: Reach out to training officer if unclear
5. **Plan Ahead**: Don't wait until the last minute
6. **Document Everything**: Keep records of completed training

---

## Troubleshooting

### Common Issues

**Q: Member can't enroll in program**

- Check prerequisite program completion
- Check whether they are already enrolled in it
- Ensure program is active

**Q: Progress not updating**

- Verify requirement is linked to program
- Check that progress value matches requirement type
- Ensure officer has verified completion

**Q: Reminder not sent**

- Reminders fire only on an exact day in the schedule — `days_before_deadline`,
  or `warning_days_before` plus 14 and 7 when it isn't set. 29 days out is not
  30 days out.
- If `send_if_below_percentage` is set, a member at or above that mark is
  skipped on purpose.
- A member warned in the last 5 days is not warned again.
- Only ACTIVE enrollments with a `target_completion_date` are considered.

**Q: Can't advance to next phase**

- Check if the phase requires manual advancement
- Ensure the current phase's required requirements are all satisfied
- Check the _next_ phase's `prerequisite_phase_ids` — the error names the
  unfinished phases. `force` overrides it.

**Q: A requirement says it's locked**

- Something in the same phase (or the program-level pool) is flagged
  `is_prerequisite` and isn't finished. The message names it. Clear it, or turn
  the flag off on the pipeline detail page.

### Category Issues

**Q: Category not appearing in dropdown**

- Verify category is marked as active
- Check that category belongs to your organization
- Refresh the page to load latest categories

**Q: Training not counting toward category-based requirement**

- Verify the course is assigned to one of the requirement's categories
- Check that the training record status is "completed"
- Ensure the training date is within the current requirement period

**Q: Can't delete a category**

- Deleting deactivates the category rather than removing it
- Courses, requirements and child categories that point at it keep their link

### Due Date Issues

**Q: Due date showing wrong date for calendar period**

- Verify `period_start_month` and `period_start_day` are set correctly
- Remember: period start defines when the NEW period begins, not when it ends
- Example: January 1 start means due December 31

**Q: Rolling due date not updating after completion**

- Ensure the training record has a `completion_date` set
- Verify the record status is "completed"
- Check that `rolling_period_months` is configured on the requirement

**Q: Member shows compliant but due date is past**

- For rolling requirements, the due date is calculated from last completion
- If never completed, member is immediately non-compliant
- Check whether the requirement gives existing members a catch-up deadline

**Q: Calendar period requirement due date is in the past**

- If current date is past the period end, member is non-compliant for the current period
- They need to complete training to become compliant for the next period
- Due date will update to next period after completion

**Q: Certification period requirement has no due date**

- Ensure the member has an associated certification record
- The certification must have an expiration date
- Link the training record to the certification if not auto-linked

---

## Self-Reported Training

Members can submit their own training records for officer review and approval.

### How It Works

1. Member navigates to **Training** → **Submit Training** (or **My Training** → **Submit Training**)
2. Fills out the training form (fields are configurable per department)
3. Submission enters **Pending Review** status
4. Training officer reviews on the **Review Submissions** page
5. Officer can **Approve**, **Reject**, or **Request Revision**
6. On approval, a `TrainingRecord` is automatically created
7. Member is notified of the decision

### Configuration

Each department can customize:

- **Approval Settings**: Require approval, auto-approve under X hours, review deadline
- **Notification Settings**: Notify officer on submit, notify member on decision
- **Field Visibility**: Toggle which fields are visible, required, or optional
- **Allowed Training Types**: Restrict which types members can self-report
- **Maximum Hours**: Cap hours per submission
- **Member Instructions**: Custom instructions displayed on the form

Navigate to **Training** → **Review Submissions** → **Settings** tab to configure.

### API Endpoints

```http
POST   /api/v1/training/submissions                  Submit training (member)
GET    /api/v1/training/submissions/my               Member's own submissions
POST   /api/v1/training/submissions/{id}/review       Approve/reject (officer)
GET    /api/v1/training/submissions/config             Get config
PUT    /api/v1/training/submissions/config             Update config (officer)
```

---

## Shift Completion Reports

Shift officers submit reports on trainee experiences after each shift. These reports feed into pipeline requirement progress for shift, call, and hour-based requirements. Reports can be auto-created as drafts during shift finalization or manually filed by officers. _(Updated 2026-03-28)_

### Report Contents

- **Shift Details**: Date, hours on shift, calls responded, call types — auto-populated from shift attendance and ShiftCall records when a shift is linked
- **Performance Observations**: 1-5 rating (configurable label and scale), areas of strength, areas for improvement, officer narrative — all evaluation fields encrypted at rest (AES-256)
- **Skills Observed**: Structured list of `{skill_name, demonstrated, notes, comment}` entries for detailed performance tracking
- **Tasks Performed**: Structured list of `{task, description, comment}` entries for shift activity documentation
- **Pipeline Linkage**: Optionally link to a trainee's program enrollment to auto-update requirement progress
- **Audit Trail**: `data_sources` JSON field tracks which fields were auto-populated from shift data vs manually entered (e.g., `{"hours_on_shift": "shift_attendance", "calls_responded": "shift_calls"}`)

### Auto-Population from Shift Data _(2026-03-28)_

When a shift and trainee are selected in the report form, the system auto-populates:

- **Hours on shift** from ShiftAttendance duration
- **Calls responded** from ShiftCall records where the trainee is in `responding_members`
- **Call types** from the incident types of matching calls

Auto-populated fields display an **(auto)** badge. Officers can edit values before submitting.

### Auto-Progress Updates

When a shift report is created (or a draft transitions to `approved`/`pending_review`), the system automatically updates requirement progress:

- **SHIFTS** requirements: Incremented by 1
- **SKILLS_EVALUATION** requirements: Incremented by the observed skills that match
- **CALLS** requirements: If `required_call_types` specified on the requirement, only calls of those types count — matched by type via `app/utils/call_type_matching.py` (slug, label or folded legacy text), not by exact spelling _(2026-10-04)_. Otherwise all calls counted. Call type breakdown tracked in `progress_notes`
- **HOURS** requirements: Incremented by hours on shift

Re-approving or editing an approved report replaces what it credited before; it never adds the same shift twice.

Progress percentages and enrollment completion are automatically recalculated. **Draft reports do not trigger progress updates** — progress is deferred until the draft is completed.

### Review Workflow _(2026-03-28)_

Reports support a multi-stage review workflow:

| Status           | Description                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| `draft`          | Auto-created on shift finalization; awaiting officer completion             |
| `pending_review` | Submitted for training officer review (if `report_review_required` enabled) |
| `approved`       | Finalized and visible to trainee (subject to visibility config)             |
| `flagged`        | Flagged by reviewer for correction or concern                               |

Reviewers can optionally **redact fields** (clearing sensitive content) and add **reviewer notes** (encrypted, never visible to trainees).

### Trainee Acknowledgment

Trainees can acknowledge shift reports and add their own comments via `POST /{report_id}/acknowledge`. Acknowledgment timestamp and comments are recorded for compliance tracking.

### Analytics Dashboards _(2026-03-29)_

**Officer Analytics** (`GET /training/shift-reports/officer-analytics`):

- `?scope=mine` (default): the caller's own reports only — the **Written by me** summary
- `?scope=department`: every officer's reports — the **Department** view; 403 without `training.view_analytics` _(2026-10-04)_
- Totals: reports, hours, calls, average rating
- Per-trainee breakdown table
- Status counts (draft/pending/approved/flagged)
- Monthly trend data

**Trainee Statistics** (`GET /training/shift-reports/my-stats`):

- Personal totals: reports, hours, calls, average rating
- Monthly breakdown

### Pages

| Page                       | Path                              | Access            |
| -------------------------- | --------------------------------- | ----------------- |
| Shift Reports (multi-view) | ShiftReportsTab in SchedulingPage | All members       |
| Shift Report Form          | ShiftReportPage                   | `training.manage` |

### API Endpoints

```http
POST   /api/v1/training/shift-reports/                                  Create report (officer)
GET    /api/v1/training/shift-reports/my-reports                        Trainee's received reports
GET    /api/v1/training/shift-reports/my-stats                          Trainee's aggregate stats
GET    /api/v1/training/shift-reports/officer-analytics                 Own analytics; ?scope=department needs training.view_analytics
GET    /api/v1/training/shift-reports/by-officer                        Officer's filed reports
GET    /api/v1/training/shift-reports/pending-review                    Reports awaiting review
GET    /api/v1/training/shift-reports/drafts                            Auto-created drafts
GET    /api/v1/training/shift-reports/all                               All org reports (filtered)
GET    /api/v1/training/shift-reports/trainee/{id}                      Trainee reports (officer)
GET    /api/v1/training/shift-reports/trainee/{id}/stats                Trainee stats (officer)
GET    /api/v1/training/shift-reports/shift-preview/{shift_id}/{trainee_id}  Auto-populate preview
GET    /api/v1/training/shift-reports/{id}                              Single report
PUT    /api/v1/training/shift-reports/{id}                              Update draft
POST   /api/v1/training/shift-reports/{id}/acknowledge                  Trainee acknowledges
POST   /api/v1/training/shift-reports/{id}/review                       Officer reviews (approve/flag/redact)
```

---

## Member Training Page ("My Training")

Every member has access to a personal training page at `/training/my-training` that aggregates all their training data in one place.

### What Members See

Depending on the department's visibility configuration:

- **Training Hours Summary**: Total records and hours completed
- **Requirements Compliance**: Percentage of all active requirements met (supports annual, biannual, quarterly, monthly, and one-time frequencies)
- **Certifications**: Status, expiration dates, days until expiry
- **Pipeline Progress**: Enrollment status, progress bars, requirement completion
- **Shift Reports**: Shift completion reports filed by officers
- **Self-Reported Submissions**: Status of submitted training
- **Training History**: Full table of training records

### What Members DON'T See (by default)

- **Officer Narrative**: Detailed written narratives from shift officers (hidden by default)
- **Report Export**: Members cannot download their data unless enabled

### Officer/Admin View

Officers and administrators always see the full dataset regardless of visibility settings. They choose which categories members see under **Training Administration → Settings & Data → Member Visibility**.

---

## Member Visibility Configuration

Each department can control exactly what training data individual members see on their personal training page. This is managed through the **Training Module Configuration**.

### Visibility Settings

| Setting               | Default | Description                                 |
| --------------------- | ------- | ------------------------------------------- |
| Training History      | On      | Members see their training record list      |
| Training Hours        | On      | Members see total hours summary             |
| Certification Status  | On      | Members see certification expiration dates  |
| Pipeline Progress     | On      | Members see program enrollment progress     |
| Requirement Details   | On      | Members see individual requirement progress |
| Shift Reports         | On      | Members see shift completion reports        |
| Shift Statistics      | On      | Members see aggregate shift stats           |
| Performance Rating    | On      | Members see 1-5 performance ratings         |
| Areas of Strength     | On      | Members see officer-noted strengths         |
| Areas for Improvement | On      | Members see improvement notes               |
| Skills Observed       | On      | Members see skill evaluations               |
| Officer Narrative     | **Off** | Members see officer written narratives      |
| Submission History    | On      | Members see self-reported submission status |
| Report Export         | **Off** | Members can download their own data         |

### Changing Visibility Settings

1. Open **Training Administration → Settings & Data → Member Visibility**. An officer who
   may change these settings but cannot open Training Administration uses
   **Administration → Training Visibility** instead.
2. Toggle settings on/off
3. Click **Save N Changes** in the bar at the bottom
4. Changes take effect immediately for all members

### API Endpoints

```http
GET    /api/v1/training/module-config/config             Get full config (officer)
PUT    /api/v1/training/module-config/config             Update config (officer)
GET    /api/v1/training/module-config/visibility         Get visibility flags (member)
GET    /api/v1/training/module-config/my-training         Get member's training data
GET    /api/v1/training/module-config/my-training/export  Member self-export (CSV/PDF)
```

`GET /my-training/export` lets a member download **their own** training history
as `csv` or `pdf`, with optional `start_date` / `end_date` (omitting `start_date`
returns lifetime history). It is gated by the org's `allow_member_report_export`
setting (the "Report Export" visibility toggle, **off** by default) — when off it
returns **403**. (2026-04 — `app/api/v1/endpoints/training_module_config.py`)

---

## Training Reports

The Reports module includes training-specific reports that aggregate data from training records, shift completion reports, and pipeline enrollments.

### Available Training Reports

#### Training Summary

Overview of training completion rates, hours, and per-member statistics.

- Supports date range filtering (This Year, Last Year, custom)
- Shows completion rate, per-member hours, and course counts

#### Training Progress

Pipeline enrollment progress across all members.

- Shows enrollment status summary (active, completed, withdrawn)
- Per-member progress bars with requirement completion ratios
- Average progress percentage

#### Annual Training Report

Comprehensive annual breakdown of all training activity.

- Defaults to current year; customizable with date range picker
- Summary statistics: total hours, completions, calls responded
- Training by type breakdown
- Per-member table: training hours, shift hours, courses, shifts, calls, performance rating

### Date Range Picker

Training reports support customizable reporting periods:

- **This Year**: January 1 - December 31 of current year
- **Last Year**: Full previous calendar year
- **Last 90 Days**: Rolling 90-day window
- **Custom**: Pick any start and end date

The selected period is passed to the API and displayed in the report results modal.

Navigate to **Reports** page and use the **Reporting Period** section above the report cards.

---

## Database Schema (New Tables)

### `shift_completion_reports` _(updated 2026-03-28)_

- id, organization_id
- shift_id (nullable — null for ad hoc reports), shift_date
- trainee_id, officer_id
- hours_on_shift, calls_responded, call_types (JSON)
- performance_rating (1-5), areas_of_strength (EncryptedText), areas_for_improvement (EncryptedText), officer_narrative (EncryptedText)
- skills_observed (JSON: `[{skill_name, demonstrated, notes, comment}]`), tasks_performed (JSON: `[{task, description, comment}]`)
- enrollment_id, requirements_progressed (JSON: `[{requirement_progress_id, value_added}]`)
- data_sources (JSON — audit trail tracking auto-populated vs manual fields)
- review_status (`draft`, `pending_review`, `approved`, `flagged`)
- reviewed_by, reviewed_at, reviewer_notes (EncryptedText — never exposed to trainee)
- trainee_acknowledged, trainee_acknowledged_at, trainee_comments
- created_at, updated_at
- Unique constraint: `(shift_id, trainee_id)`

### `training_module_configs`

- id, organization_id (unique)
- show_training_history, show_training_hours, show_certification_status
- show_pipeline_progress, show_requirement_details
- show_shift_reports, show_shift_stats
- show_officer_narrative, show_performance_rating
- show_areas_of_strength, show_areas_for_improvement, show_skills_observed
- show_submission_history, allow_member_report_export
- created_at, updated_at, updated_by

### `self_report_configs`

- id, organization_id (unique)
- require_approval, auto_approve_under_hours, approval_deadline_days
- notify_officer_on_submit, notify_member_on_decision
- field_config (JSON), allowed_training_types (JSON)
- max_hours_per_submission, member_instructions
- created_at, updated_at, updated_by

### `training_submissions`

- id, organization_id, submitted_by
- course_name, course_code, training_type, description
- completion_date, hours_completed, credit_hours
- instructor, location, certification_number, issuing_agency, expiration_date
- category_id, attachments (JSON)
- status (draft, pending_review, approved, rejected, revision_requested)
- reviewed_by, reviewed_at, reviewer_notes
- training_record_id, submitted_at, updated_at

---

## Cross-Module Integration Points

The Training Programs module connects with several other modules:

### Events Module

**Cohort generation is the bulk path into this module.** Generating a cohort of
a multi-class course creates one Event + one linked TrainingSession per class in
a single transaction (see [Multi-Class Courses & Cohorts](#multi-class-courses--cohorts)).
Rescheduling a class updates its event; cancelling one cancels the event rather
than deleting it. The cohort class row — not the event — is the stable identity,
so an event deleted through the events UI leaves a repairable gap rather than
erasing the cohort's record of the class.

A training session belongs to one Training event, through
`training_sessions.event_id` (unique). The event carries everything a session
shares with any event — schedule, location, RSVP, QR check-in, reminders — and
the session carries what is training-specific: the course (or none), training
type, credit hours, instructor, certification, the requirement and program
links, the completion flags and the **Counts toward attendance** links.

_(2026-11-11)_ **One form creates and edits both.** Training Administration's **Create
Session**, Events → **Create Event** with the type set to Training, and **Edit**
on a Training event all open the same step-by-step training-event form, which
saves through the events endpoints with the session as `training_details`
(`POST /events`, `/events/recurring`, `PATCH /events/{id}`,
`/events/{id}/update-future`). Every Training event it creates has a session;
with no course, records are filed under the event's title. A rolling series
and a duplicated event carry the session and its links on to the new events.
`POST /training/sessions` remains for cohort generation and API callers. The
guide is [Finalizing a Training Session](./training/02-training.md#finalizing-a-training-session);
the API is in `wiki/Module-Training-Developer.md` under Training Sessions.

#### Training Session Approval → Pipeline Progress

When a training session is **approved**, its attendance feeds the pipeline via
`update_requirement_progress` (applied **after** the approval + records commit):

- If the session carries `program_id` + `requirement_id`, the linked requirement
  is progressed directly.
- If the session is linked to a program and a **category** (`category_id`, no
  `requirement_id`), it **fans out** to the program's requirements tagged with
  that category.

This fixes the prior bug where session attendance bumped a raw value but never
computed a percentage, leaving the pipeline showing 0%.

#### Soft Phase Gate on Attendance

RSVP (`POST /events/{event_id}/rsvp?override=`) and self check-in
(`POST /events/{event_id}/self-check-in?override=`) return **HTTP 409** with
`detail: {warning_type: "phase_gate", message}` when a member RSVPs to or checks
into a **program-linked training session whose phase is AHEAD of their current
enrollment phase**. This is a **soft, overridable** warning — the client confirms
and retries with `override=true`.

- Non-enrolled members and non-program sessions are **never** gated.
- **Officer check-in is not gated** (it is itself the override).

### Scheduling Module

Shift completion reports (`POST /training/shift-reports`) auto-progress program requirements when linked to an enrollment:

- **SHIFTS** requirements: Incremented by 1 per report
- **CALLS** requirements: If `required_call_types` specified on the requirement, only calls of those types count — matched by type (slug, label or folded legacy text) since 2026-10-04, case-insensitive string matching before that. Otherwise all calls counted. Call type breakdown tracked in `progress_notes` _(2026-03-28)_
- **HOURS** requirements: Incremented by hours on shift

**Shift Finalization Integration** _(2026-03-28)_: When a shift is finalized via `POST /scheduling/shifts/{id}/finalize`, the system auto-creates draft ShiftCompletionReports for attendees with active program enrollments and for members in a training slot. When the department has reports filed by the Shift Officer, a shift with no officer assigned gets no drafts. Draft reports do NOT trigger pipeline progress — progress is deferred until the officer completes the draft (transitions to `approved` or `pending_review`). This prevents double-counting and ensures officer review before data impacts training pipeline.

**Auto-Population** _(2026-03-28)_: The report form auto-populates hours, calls, and call types from shift records via `GET /training/shift-reports/shift-preview/{shift_id}/{trainee_id}`. The `data_sources` audit trail tracks which fields were auto-populated.

> **Edge Case:** If a shift report is filed for a member who is enrolled in multiple programs with overlapping requirements, the system credits all matching requirements across all active enrollments. This means a single shift can progress multiple program requirements simultaneously.

### Member Leaves & Waivers

When a member has an active Leave of Absence with an auto-linked training waiver:

- Proportional requirements (hours, shifts, calls) within programs are adjusted using the waiver formula: `adjusted = base × (active_months / total_months)`
- Course completion and certification requirements are NOT adjusted (they are binary)
- The member's program enrollment remains in `active` status during the leave
- Progress percentages reflect the adjusted targets

> **Edge Case:** How a partly covered month counts is the department's **Months on leave** setting. Under the default, any day of leave excuses the whole month; the two 15-day rules excuse it proportionally or by half. See [Training Compliance Calculations](./training-compliance-calculations.md#edge-case-a-partly-covered-month) for a worked example.

### Skills Testing Module

Skills test results can be linked to program requirements of type `skills_evaluation`:

- When a candidate passes a skills test for a template referenced by a program requirement, progress is automatically updated
- Failed tests do not regress progress but are logged for the officer's review
- Practice mode tests do NOT count toward program requirement progress

### Compliance Officer Dashboard

The compliance officer dashboard at `/compliance` aggregates program data for:

- ISO readiness assessments using program completion data
- Annual compliance reports incorporating program enrollment statistics
- Compliance forecasting based on program progress trajectories

### Multi-Agency Training

Multi-agency training sessions can count toward program requirements when:

- The session is properly linked to the organization's training records
- The participating member is enrolled in a program with matching requirements
- The hours, shifts, or calls from the joint session match the requirement type

### Instructor Qualification Validation

When creating a training session linked to a program:

- The system can validate that the assigned instructor holds a valid qualification for the course being taught
- If the instructor's qualification expires before the session date, a warning is displayed
- Use `GET /training/instructors/validate/{userId}/{courseId}` to programmatically check

---

## Edge Cases & Special Handling

### Enrollment Edge Cases

| Scenario                                                         | Behavior                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Member already enrolled in same program                          | Duplicate enrollment is prevented; system returns a clear error                                          |
| Member withdrawn from program, re-enrollment attempted           | Re-enrollment is allowed; a new enrollment record is created with fresh progress                         |
| Program deactivated while members are enrolled                   | Active and on-hold enrollments are withdrawn, with the record kept; no new enrollments are accepted      |
| All requirements completed but phase requires manual advancement | Enrollment stays at current phase; officer must manually advance to next phase                           |
| Shift report filed for member not enrolled in any program        | Report is saved but no auto-progression occurs; report is available for manual review                    |
| Concurrent enrollment in programs with overlapping requirements  | A single training record or shift report credits all matching requirements across all active enrollments |

### Requirement Progress Edge Cases

| Scenario                                              | Behavior                                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required hours set to 0                               | No percentage is worked out, and a linked department requirement with no target is never met; set the real target                                 |
| Rolling period spans calendar year boundary           | The rolling window is calculated from today minus N months, crossing year boundaries correctly                                                    |
| Biannual requirement with expired certification       | The lapsed certificate fails the requirement whatever hours are recorded — it must be renewed                                                     |
| Requirement changed from annual to quarterly mid-year | Existing progress is recalculated against the new frequency; members may see progress reset                                                       |
| Category-based requirement with deleted category      | Records already tagged with the category still count; new records cannot be tagged with the deleted category                                      |
| Requirement marked completed/verified/waived          | Progress percentage is set to 100 directly, so non-numeric types (checklist, skills, certification, knowledge test) advance the enrollment rollup |
| Completed enrollment drops below 100%                 | Enrollment re-opens to `active` (e.g. a new required requirement is added); a credit correction reopens only the requirement                      |
| Knowledge test with `max_attempts` exhausted          | Further scores are rejected once attempts are used up and the requirement is not yet satisfied                                                    |

### Waiver Interaction Edge Cases

| Scenario                                                     | Behavior                                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Overlapping waivers (e.g., maternity leave + medical waiver) | Merged by day, so no day counts twice                                                                 |
| Targeted waiver (specific requirements only)                 | Only listed requirements are adjusted; other program requirements retain full targets                 |
| Permanent waiver (no end date)                               | Uses far-future sentinel (9999-12-31); only months within the evaluation period are counted as waived |
| Waiver end date changed retroactively                        | Compliance recalculates with the new dates; previously-compliant members may become non-compliant     |

### Duplicate Detection Edge Cases

| Scenario                                                                 | Behavior                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Same member + same course name + completion date within ±1 day           | System flags as potential duplicate with a warning                                    |
| Same member + same course name but different case (e.g., "EMT" vs "emt") | Detected as duplicate (case-insensitive comparison)                                   |
| Bulk import with duplicates in the batch                                 | Each record checked independently; duplicates within the same batch are also detected |
| Override duplicate warning                                               | User can proceed with the duplicate if it's intentional (e.g., retake)                |

---

## Recently Implemented Features

The following features, previously listed as planned, are now available:

- **Training Session Integration** — Sessions auto-populate hours from events and training sessions
- **Automated Reporting** — Compliance forecast and annual compliance reports
- **Email Notifications** — Automated emails for certification expiry (90/60/30/7 day tiers), recertification reminders, and submission decisions
- **Mobile & PWA** — Full training module access via PWA with responsive layouts; QR code check-in for training events
- **Analytics Dashboard** — Competency matrix, compliance officer dashboard, effectiveness scoring
- **Instructor Management** — Track qualifications, validate assignments, manage availability
- **Multi-Agency Training** — Coordinate joint sessions across departments with shared records
- **xAPI Integration** — Receives xAPI statements from outside learning systems and turns them into training records

### Recently Implemented (March 15, 2026)

- **Recurring Training Sessions** — Training sessions can now recur using the same infrastructure as events (daily, weekly, biweekly, monthly, monthly_weekday, annually, annually_weekday, custom patterns). Backend creates recurring events via `EventService` and links a `TrainingSession` to each occurrence. Selecting an existing course auto-populates training type, credit hours, instructor, expiration months, and max participants
- **Quarter-Hour Time Picker (`DateTimeQuarterHour`)** — New UX component replacing browser `datetime-local` inputs (which ignore `step="900"`). Splits date/time into a native date picker and a select dropdown restricted to `:00`, `:15`, `:30`, `:45`. Located at `components/ux/DateTimeQuarterHour.tsx`
- **Quick Duration Buttons** — 1-hour, 2-hour, 4-hour, and 8-hour buttons on the session creation form. Appear once a start date is set and auto-populate end date/time
- **Course Auto-Populate** — Selecting an existing course fills training type, credit hours, instructor, expiration months, and max participants with a details preview card
- **Training Pipeline Save Fix** — Added missing `program_requirements` relationship on `TrainingProgram` model. Fixed route ordering for `/requirements/registries` and `/requirements/import/{name}` (were being matched as UUID parameters)
- **UUID Comparison Fix** — Fixed 12 instances where UUID objects from Pydantic schemas were compared against `String(36)` database columns without `str()` conversion in `training_program_service.py`

#### Recurring Training Session Edge Cases

| Scenario                               | Behavior                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| Deleting parent event                  | Deletes its training session too; the training records already written are kept |
| Quarter-hour picker with imported data | Arbitrary minute values are rounded to the nearest quarter-hour                 |
| Course auto-populate                   | Fills all fields but does not lock them — user can override                     |
| Quick duration buttons                 | Disabled until a start date is selected                                         |
| Recurrence past series end             | Events beyond the series end date are not created                               |

### Recently Implemented (May 2026)

#### Member & Officer Training Exports

- **Member self-export** — `GET /api/v1/training/module-config/my-training/export`
  returns a member's **own** training history as `csv` or `pdf` with optional
  `start_date`/`end_date` (no `start_date` = lifetime). Gated by the org
  `allow_member_report_export` setting; **403** when disabled. The
  `MyTrainingPage` adds export buttons and a `DateRangePicker` defaulting to the
  last 12 months.
- **Officer per-member & bulk exports** — `POST /api/v1/training/reports/export`
  (`training.manage`) gained report types:
  - `member_records` — bulk export of **members'** completed records in the period
    (`MemberTrainingHistoryPage` per-member export + the
    `TrainingEnhancementsTab` "Member Records (All Members)" export both use it),
  - `hours_summary` (CSV) and `certification` (CSV).
  - PDF is supported only for `individual`, `member_records`, and `compliance`.
    Bulk PDFs are merged with **pypdf**; an empty result emits a valid
    placeholder page ("No training records found for this period.").
  - **Unknown report types now raise 400** — the previous silent fall-through to
    a compliance report was removed.
- **Period helper** — `frontend/src/utils/trainingPeriods.ts` provides
  `month` / `quarter` / `year` / `lifetime` calendar-period-to-date windows.

#### Real Training-Record Attachments

Training records now support real file attachments (previously metadata-only):

| Endpoint                                                         | Notes                                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/training/records/{id}/attachments`                 | Multipart upload, ≤ **25 MB**, magic-byte MIME detection (PDF/JPEG/PNG/GIF/WEBP/HEIC/DOC/DOCX; HEIC stored as JPEG) |
| `GET /api/v1/training/records/{id}/attachments`                  | Lists **sanitized metadata only** (no server file paths)                                                            |
| `GET /api/v1/training/records/{id}/attachments/{entry}/download` | Streams a stored attachment by id (or a legacy index)                                                               |

- **Access:** the record owner manages their own attachments; everyone else
  needs `training.manage`.
- **Storage:** `/app/uploads/training_attachments/{org_id}/{uuid}{ext}` with a
  server-generated UUID filename + MIME-derived extension (anti double-extension).
  Metadata is stored in the `TrainingRecord.attachments` JSON column and saved
  with `flag_modified` (CLAUDE.md pitfall #12).
- `MemberTrainingHistoryPage` adds an attachments modal.

#### Finalize Gated by `require_completion_confirmation`

`finalize_training_session` now respects the session's
`require_completion_confirmation` flag instead of always requiring approval:

- **`false` (default)** — the session is auto-approved, training records are
  completed immediately, and **no** officer email is sent.
- **`true`** — the approval stays `PENDING` and training officers are notified to
  confirm.

`_finalize_training_records` now **promotes the existing in-progress check-in
record** (matched by `course_name` and `scheduled_date == event_date` OR
`completion_date == event_date`, preferring the record with a NULL
`completion_date`) to `completed`, instead of creating a duplicate. The unused
`TrainingSession.approval_required` column/schema/type was **removed**
(migration `20260502_0004`); sign-off is governed solely by
`require_completion_confirmation`.

#### Config Robustness

- New `training_requirements.include_current_month` (Boolean, nullable —
  migration `20260503_0002`) per-requirement evaluation-period override; see
  `COMPLIANCE_CONFIG.md` and `training-compliance-calculations.md`.
- `training_module_configs` boolean columns gained DB `server_default`s
  (migration `20260502_0003`), and `manual_entry_enabled` /
  `manual_entry_require_apparatus` were added to the `_BOOL_FIELD_DEFAULTS`
  coercion, so NULL legacy rows no longer 500 on the config response.

### Recently Implemented (July 2026)

#### Training Pipeline: Build, Enrollment, Progress & Phases

- **Atomic program build** — `POST /training/programs/programs/build` creates a
  program with all phases, requirements, and milestones in one transaction (backs
  the create-pipeline wizard; no orphaned half-built program on failure). Program
  `code`/`version` and phase `requires_manual_advancement` are now persisted and
  returned (previously silently dropped).
- **Enrollment management** — `GET /programs/{program_id}/enrollments`
  (`training.view_all` OR `training.manage`) lists members **by name** with
  progress for the detail page's Enrollments tab; single-enroll uses a searchable
  member picker; **bulk-enroll now blocks** members failing the prerequisite
  check (previously bypassed).
- **Progress management** — `PATCH /progress/{progress_id}` sets status, logs
  numeric `progress_value`, records `test_score`, and applies verification. Any
  completed/verified/waived requirement counts as 100%, so **non-numeric types
  advance the rollup**. Enrollment % = average of required requirements'
  percentages; auto-completes at 100% and **re-opens** if it later drops below.
- **Courses percentage** — `courses` requirements now compute
  `completed / len(required_courses) × 100`, auto-completing at 100%.
- **Knowledge-test scoring (lightweight)** — officer-entered `test_score` (0-100)
  with pass/fail from `passing_score` (default 70), attempt history in
  `progress_notes`, and `max_attempts` enforcement. Online tests were added
  later (2026-10, expanded 2026-12) and record through the same path.
- **Phase advancement** — auto-advance through consecutive complete phases,
  stopping at `requires_manual_advancement`; manual
  `POST /enrollments/{enrollment_id}/advance-phase?force=<bool>`; the
  phase-advancement notification is now sent.
- **Automatic feeds** — approved training sessions (linked requirement, or
  category fan-out) and skills-test passes now route through
  `update_requirement_progress` so percentages/rollup/phase-advance run
  (fixing the "session attendance never computed %" bug).
- **Student progression view** — read-only `/training/my-progress/:enrollmentId`
  with current phase, overall %, time remaining, next milestones, and a
  "You are here" marker, linked from My Training.
- **Soft phase gate on attendance** — RSVP / self check-in return **409**
  `{warning_type: "phase_gate"}` when a member attends a program session whose
  phase is ahead of their enrollment phase; overridable with `override=true`.
  Non-enrolled members, non-program sessions, and officer check-in are never gated.

### Remaining Planned Features

- **Skill Videos**: Embed training videos for skill requirements
- **Digital Signatures**: Sign off on checklist items digitally
- **Offline Test Administration**: Full offline support for skills testing via PWA IndexedDB

---

## Support

For questions or issues with the Training Programs module:

- Submit an issue on GitHub: https://github.com/thegspiro/the-logbook/issues
- Check the FAQ in the main README
- Contact your department administrator

## August 12–14, 2026 session and requirement connections

Training sessions can be retrieved by event and patched with requirement,
course, and program linkage. Approval feeds progress only when those records
belong to the organization and form a valid program relationship. Requirement
ownership is preserved when deleting programs. Official skill-test policy,
resume count, and result visibility are server enforced; undated training does
not satisfy recency, and member responses exclude officer-only checklist and
sign-off state. A failed skill step may deduct points without independently
forcing the entire evaluation to fail. See
[Linking a Session to What It Counts Toward](./training/02-training.md#linking-a-session-to-what-it-counts-toward) and the skills-testing guide's [point deductions](./training/09-skills-testing.md#a-failed-step-that-costs-points-without-ending-the-test).
