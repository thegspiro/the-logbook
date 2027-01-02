# Training Module

The Training module tracks courses, certifications, training requirements,
program enrollments, external training integrations, and compliance reporting.

---

> **Developers:** routes, API endpoints, the data model and the frontend
> architecture are on [Training Module: Developer Reference](Module-Training-Developer).

For step-by-step instructions, start with the [Training & Certification
guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md#find-the-right-training-workflow).

## Key Features

<!-- video: 16-training-05-workflow.mp4 -->
<!-- /video -->

<!-- video: 8ci-waiver-report-vertical.mp4 -->

> **Short:** [Every Waiver Request in One Report](https://www.youtube.com/shorts/6DKLLF8wSGI)

<!-- /video -->

<!-- video: 8en-asking-to-be-excused-vertical.mp4 -->

> **Short:** [Can't Make Training? Ask to Be Excused](https://www.youtube.com/shorts/VWYB68NIpVY)

<!-- /video -->

<!-- video: 8ep-asking-for-more-information-vertical.mp4 -->

> **Short:** [Ask Before You Decide a Waiver](https://www.youtube.com/shorts/PMF0QtBfJ6Y)

<!-- /video -->

<!-- video: 8er-undecided-requests-close-vertical.mp4 -->

> **Short:** [When Nobody Decides a Waiver](https://www.youtube.com/shorts/zBs2JdZglG8)

<!-- /video -->

<!-- video: 8et-requests-from-the-chief-vertical.mp4 -->

> **Short:** [When the President Asks to Be Excused](https://www.youtube.com/shorts/yrHIzAR3GN0)

<!-- /video -->

<!-- video: 8fb-declined-and-not-asked-vertical.mp4 -->

> **Short:** [Declined, but Not Excused](https://www.youtube.com/shorts/Aych_9qLQ4k)

<!-- /video -->

- **Training Requirements**: Hours, courses, certifications, shifts, calls,
  skills evaluations, checklists, and knowledge tests with annual, biannual,
  quarterly, monthly or one-time frequencies (plus rolling, certification-period
  and fixed-date due dates). Requirements target member categories (Active,
  Administrative, Probationary, Life, Retired, Honorary), ranks or positions, or
  apply to all members. See [Training Requirements](#training-requirements).
  The editor's **Operational members** shortcut ticks Active, Probationary and
  Life, plus **Senior** where the department's tier list has a `senior` tier
  _(2026-11-17, #4370; Retired stays out per the 2026-11-06 owner decision)_
- **Requirement Templates**: Ten built-in templates for common standards that
  pre-fill the create form for review
- **Course-Library Requirement Links**: Course and certification requirements
  pick from the department's course catalog rather than taking free text
- **Requirement Freshness Window**: `recency_days` demands that the completion
  itself be recent ("CPR taken within the last 180 days")
- **Requirement Grandfathering**: Exempt members who joined before a cutoff, or
  give them a catch-up deadline
- **Department-Date Grading**: The compliance engine, program deadlines, recert
  windows and qualification/EVOC expiry judge "today" as the department's date,
  not the UTC server date
- **Department Qualifications** _(2026-12-11, #5150)_: **Training Administration →
  Curriculum → Qualifications** lets anyone with `training.manage` define the
  department's own qualifications (Rescue Swimmer, Tiller Operator) beside the
  nine built-in ones, put them on members, have a course **Certifies** them,
  and require them for a seat the department created. They never clear a
  built-in seat. Pointing a course at a built-in qualification also needs
  `members.manage`. A completion now records what it conferred, so changing a
  course's **Certifies** is prospective, and a card an officer entered keeps
  its own dates with training's kept beside them. Developer detail in
  [Module-Training-Developer](Module-Training-Developer#department-qualifications-2026-12-11-5150)
- **Withdrawing an earned qualification** _(2026-12-12, #5186)_: on a
  member's **Qualifications** card, removing an entry **From a training
  record** now withdraws it (`DELETE /users/{id}/qualifications/{code}`, with
  an optional `reason` body): the card stays, marked **Withdrawn** with who,
  when and why, and clears no seat. Saving the training record again, a new
  completion, or a qualification import does not bring it back; only
  **Restore** (`POST …/{code}/restore`) or an officer's edit (which makes it a
  direct entry) does. An officer's own entry is still deleted. Same
  permissions as the other card writes; audited as
  `member_qualification_withdrawn` / `_restored`
- **Training Programs (Pipelines)**: Structured multi-phase curricula with
  phase gating, milestone tracking, recert cycles, expiry and self-service
  withdrawal. See [Training Programs (Pipelines)](#training-programs-pipelines)
- **Multi-Class Courses & Cohorts**: A syllabus of classes per course, and a
  cohort generator that creates every class's event, session and RSVPs at once
- **Event-Driven Session Credit**: Finalizing a Training event's attendance
  writes each attendee's training record
- **Self-Reported Training**: Members submit training for officer review; the
  department decides whether evidence is required. Members who can serve as a
  shift officer and training managers can record a drill for the whole crew;
  a different training manager approves the entries before they count.
- **Shift Completion Reports**: Officers file post-shift reports that
  auto-credit hours/shifts/calls/skills toward program requirements
- **Skills Testing**: NREMT-style psychomotor skill sheets with result
  disclosure rules, officer validation and offline scoring
- **Knowledge Tests**: Online written tests with reusable question banks,
  automatic and officer grading, plus officer-entered scores
- **Compliance Matrix**: A triage rail with members grouped by standing
  (non-compliant, at risk, compliant), each requirement's figure on opening a
  member, and a By requirement view. Existing members inside a catch-up period
  show a neutral **Catching up** mark. Since 2026-11-23 (#4585) a
  certification requirement reads **On file** "(Expires …)", **Expired**
  "(date)" or **Not recorded**, the words of My Training's card, and the CSV
  and printout carry each certificate's expiry; see
  [Certification expiry](#certification-expiry-on-the-matrix-its-csv-and-printout-2026-11-23)
- **First-Run Guidance**: The Training Officer Dashboard shows a dismissible
  **Set up training for your department** checklist (courses, requirements,
  first session, optional program); compliance with no active requirements reads
  **Not set up** instead of 100%; My Training, Programs and Course Library
  explain themselves to a member with nothing in them
- **Competency Matrix**: Department readiness heat-map with color-coded
  proficiency levels. Since 2026-11-20 (#4413) it scrolls both ways inside a
  bounded, keyboard-focusable box, with the member column pinned left and the
  skill row pinned on top; member names wrap within a 7rem column instead of
  truncating
- **Expiring Certifications**: Tiered alerts at 90/60/30/7 days with
  escalation for expired certs. The in-app half of an escalation goes out once;
  if its email fails it is tried again on each of the next three days, then
  given up _(2026-12-22, #5578, NOTIF2-12)_. Before, everyone was alerted
  again every day while mail was down
- **Monthly Training Emails** _(2026-12-09, #5095)_: a member summary to
  every graded member, an out-of-compliance report to the training officer's
  positions, and a chief's escalation of members past a requirement's limit.
  Off until switched on under **Compliance Settings → Thresholds → Monthly
  training emails**. See
  [Compliance Configuration](Compliance-Configuration#monthly-training-emails)
- **Compliance Summary**: Per-member green/yellow/red compliance card on
  profiles. Since 2026-11-18 (D10, #4403) the card, **My Training**, the
  officer's per-member requirements view and requirement progress list only
  the requirements of the member's matching compliance profile, through
  `ComplianceGrading.for_member`; since 2026-11-20 (#4456) the card's colour is
  the member's Compliance Matrix standing, and the remaining officer views
  grade through profiles too. See [Compliance](Module-Compliance) and
  [Compliance, member files and templates](#compliance-member-files-and-templates-2026-11-20--21)
- **Training Waivers**: Leave of Absence auto-linking, waiver management,
  proportional requirement adjustment. Supports permanent waivers (no end date),
  a New Member waiver type, and multi-select "Applies To" (Training + Meetings +
  Shifts can be combined). Nobody grants or extends their own: see
  [No self-granted training waiver](#no-self-granted-training-waiver-2026-11-22-4560)
- **Session Waiver Requests** _(2026-11-11)_: a member asks to be excused from
  one training session that counts toward their attendance requirement
  (**Request to be excused** on the event page; **My Training > My Waiver
  Requests**). Policy at **Training Administration > Settings & Data > Session
  Waivers**; deciders use **Training > Waiver Requests** (`/attendance-waivers`,
  shown only to members who decide), **Training Administration > Records >
  Waiver Requests**, or `/attendance-waivers/{id}`, which never decides on load. A decider can
  **Ask for more information** instead (`POST /training/waivers/requests/{id}/request-info`,
  one open question at a time); the request stays pending with a **Waiting on
  member** badge, the member answers under My Waiver Requests
  (`.../respond`), and deciding closes an open question _(2026-11-13)_.
  Training officers
  (`training.manage`) see every request, its status and who decided it,
  latest session first, at **Training Administration > Records > Waiver
  Report**, filtered by session dates and status, with **Export CSV**; neither
  the page nor the file carries the reason or category, and each page viewed
  and each export is audited _(2026-12-15)_. Optional supporting
  documents, emails at each step, a seven-day expiry. Answering Not going to
  a session the member could ask about adds an **Ask to be excused** section
  to the RSVP form, ticked by default, so one **Submit RSVP** saves the
  answer and sends the request; the reason goes only into the request, never
  the RSVP note. The same form opens from the event page, the dashboard's
  **Can't** or the events list _(2026-12-05, #4958, replacing the required
  note and follow-up dialog of 2026-11-29)_. Unticking it records the decline
  as answered, so no reminder follows; answering Going or joining the
  waitlist withdraws a pending request (an approved one is left for the
  deciders). Declining a whole series with **Ask to be excused from each
  session in this series** sends one request per future session the member
  can ask about, each decided on its own; the form says how many it sends,
  which it leaves out and why, and warns when they would pass the member's
  limit _(2026-12-05, #4973)_. The event's **Attendance** tab shows
  **Excuse pending**, **Excused**, **Excuse denied** or **Excuse expired**
  beside a decliner, never the reason. A decliner who has not asked is reminded once for each deadline
  (a moved session is reminded about again, MM7-10, 2026-12-22), 24 hours before it, in the app and by email (Training and certification
  reminders). With the policy off, the event page says the department does
  not take requests instead of showing nothing; a request's history names the
  officer whose move or cancellation reopened or voided it _(2026-12-02,
  #4869)_. Deciders get a list of their pending requests two days before a
  request's last open day and on that day, from 08:00 department time, and
  on the last day the Chief (and, for a meeting, the President) is told of
  any still undecided (`attendance_waiver_closing_reminders`, hourly;
  2026-12-15). _(2026-12-16, #5379, #5389)_ A request made on its last open
  day gets no list but is still escalated, once, under the claim stage
  `escalation`; so is one closing by 09:00 and made that morning, whose
  `warning_day` was the day before. _(2026-12-17, #5392)_ That escalation is
  sent as soon as the request is filed, at any hour, so a request made in its
  last hour, after the last hourly sweep, is not missed; the sweep then finds
  it claimed and sends nothing more. _(2026-12-20)_ It now goes out five
  minutes after the request is filed (`attendance_waiver_escalations`, every
  minute), so a member who withdraws and asks again restarts the wait instead
  of alerting the Chief each time; a request closing too soon for the wait is still
  told at filing. See `backend/app/docs/TRAINING_WAIVERS.md`, "Session Waiver
  Requests"
- **Bulk Record Creation**: Up to 500 records per request with duplicate
  detection (same member + course name + completion date within ±1 day)
- **Rank & Station Snapshots**: `rank_at_completion` and
  `station_at_completion` captured on every record
- **External Integrations**: Vector Solutions, Target Solutions, Lexipol,
  I Am Responding and Custom API providers with category and user mapping. See
  [External Training Integration](Module-Training-Developer#external-training-integration)
- **Historical Import**: CSV import with preview and per-row validation.
  A row's hours come from `start_time` and `end_time` when it has both, and
  from its `hours` or `duration` column otherwise (`2`, `1:30`, `90 min` and
  `2 hrs` all read; anything else is refused with the reason). A row matching
  a record already accepted (same member, course and completion date) is
  skipped as already recorded; one whose hours differ is held for review and
  imported only when the officer ticks **Import anyway**. Repeats within the
  same file are caught the same way, and the confirm step checks again, so a
  re-uploaded file imports nothing twice. A file holds at most 5,000 rows
  (blank lines do not count); a longer one is refused when it is uploaded, so
  split a larger history into several files. The same limit applies to the
  API-only record upload, `POST /training/records/import-csv`. That upload
  follows the same repeat rule _(2026-12-23)_: a row already on file, or on file
  with different hours, is left out and listed under `notices`. A row with an
  unreadable value (hours, status, expiration date, credit hours or score) is
  listed under `errors` and does not stop the others.
- **Failed classes** _(2026-12-23)_: a row whose **passed** or **result** column
  says the member failed is recorded as failed, so no hours are credited.
- **Registry Integration**: NFPA Standards, NREMT Certifications and Pro Board
  one-click import with source URL citations and last-updated timestamps
- **National Registry Standard Linkage**: Training categories link to NREMT
  NCCR codes via `registry_code`, enabling compliance tracking against national
  continued competency requirements
- **Registry Generator Tool**: Standalone CLI tool (`generate_registry.py` at
  the repository root) for generating registries from standards bodies, with a
  `--list` flag to show available registries
- **Source Tracking on Imports**: Imported requirements carry `source`,
  `source_url`, and `last_updated` for traceability
- **Training Record Attachments**: Certificates, transcripts, and completion
  letters stored against a record
- **Member Self-Export & Officer Exports**: CSV/PDF exports of a member's own
  history and of department reports. See
  [Member & Officer Exports](#member--officer-exports)
- **Print Pages**: Paper-formatted member history, program and compliance
  matrix. See [Print Pages](#print-pages)
- **Recertification Tracking**: Recertification pathways and renewal tasks
  generated for members
- **Instructor Management**: Instructor qualifications (instructor, evaluator,
  lead_instructor, mentor), availability, and assignment to sessions with
  validation. Qualification create/update validate that the referenced
  `user_id`, `course_id`, `skill_evaluation_id` and `category_id` belong to the
  caller's organization, and list joins are org-scoped
- **Effectiveness Scoring**: Training effectiveness measured on the Kirkpatrick
  model (reaction, learning, behavior, results)
- **Multi-Agency Training**: Joint training coordination across departments
  with shared records and mutual aid tracking
- **xAPI (Tin Can) Integration**: Takes in statements from outside learning
  systems and turns the completions into training records
  (`POST /training/xapi/process`). _(2026-12-15)_ A
  completion is credited at most `XAPI_MAX_CREDITED_HOURS` (48); a longer
  reported duration is capped and the record's notes say so. ISO-8601
  durations read weeks and days as well as the time part; a year or month
  reads as the cap.
- **Compliance Officer Tools**: ISO readiness, compliance attestations, annual
  compliance reports, compliance forecasting, and record completeness checks
- **Recurring Training Sessions**: Sessions recur using the events
  infrastructure (daily, weekly, biweekly, monthly, monthly_weekday, annually,
  annually_weekday, custom)
- **Manual Shift Report Page**: `/training/log-shift`, for departments without
  the Scheduling module
- **Manual Entry Admin Config**: `ManualEntrySettingsPanel` (Training Administration →
  Settings & Data → Manual Entry) controls manual entry availability,
  allowed apparatus types, default start times, and default shift duration

---

## Training Requirements

<!-- video: 05-officer-04-programs.mp4 -->

> **Video:** [Training Programs and Requirements](https://www.youtube.com/watch?v=Q-E-K_oSiG0)

<!-- /video -->

### Session attendance and the Chief's override

<!-- video: 04-chief-20-override.mp4 -->
<!-- /video -->

`session_attendance` (2026-11-04) is met by attending `required_attendance_pct`
of the sessions linked to it that were held in its window. Sessions link through
`training_session_requirements`, so one drill can count toward several
requirements; a session linked to none charges nobody. The rule is written once
(`training_compliance.tally_session_attendance`) and every grader reads it, with
`load_held_sessions` passed through each caller. `PUT
/training/sessions/{id}/attendance-requirements` replaces a session's links and
is allowed after attendance is finalized. The **Counts toward attendance**
badge (event cards, calendar, event page) shows only when a linked requirement
is **active** _(2026-11-18, #4378)_: `events_counting_toward_attendance` joins
the requirement, and `TrainingSessionResponse.counts_toward_attendance`
carries the same answer to the event page, which no longer counts
`attendance_requirement_ids` (that list still includes stale links so the
editor can remove them).

A requirement with `allows_chief_override` accepts rows in
`training_requirement_overrides` (who, when, dates, encrypted reason; revoked,
never deleted). Only a holder of a Chief position (`CHIEF_POSITION_SLUGS`)
records or revokes one, so the three routes are in the permissionless-route
baseline. Overrides reach the graders as waiver periods tagged
`SOURCE_OVERRIDE`; `month_waivers` and the per-session excusal ignore them, and
only the attendance rule reads one, as met, for a member who would otherwise
fall short. Certification-style requirements now match records by the stored
`match_key` / `certification_key` rather than by name.

### Types, frequency and targeting

<!-- video: 8ft-attend-a-share-of-drills-vertical.mp4 -->

> **Short:** [Attend 60% of the Drills](https://www.youtube.com/shorts/IUFhklLhEL4)

<!-- /video -->

A requirement has a `requirement_type` (hours, courses, certification, shifts,
calls, skills_evaluation, checklist, knowledge_test, evaluated_shifts,
transports, refusals, evaluated_calls, session_attendance), a `frequency` (annual,
biannual, quarterly, monthly, one_time) and a `due_date_type`
(calendar_period, rolling, certification_period, fixed_date). `due_date` only
means anything for `fixed_date`: create and update clear it for every other
type, and compliance ignores it there, so a deadline comes entirely from the
period/anchor calculation.

Targeting is `applies_to_all`, membership types, ranks (`required_roles`
holds rank slugs) and positions (`required_positions` holds position slugs).
`include_current_month` on the requirement overrides the organization's
default (`compliance_configs.include_current_month`) for whether the
in-progress month counts; `NULL` inherits. With the month excluded,
`compliance_configs.count_excluded_month` _(2026-12-15)_ decides whether
credit dated in it counts through today or waits for month-end
(`training_compliance.counted_through`); see
[Compliance Configuration](Compliance-Configuration).

_(2026-11-14)_ The editor's membership-type list appends the department's
own tiers (from `GET /events/visible-event-types`) to the built-in types, so a
custom tier such as `senior` can be ticked; a type the requirement already
carries is always shown. Shift and call requirements return `monthly_counts`
from `evaluate_requirement_detail` (null for other types), the counterpart of
`monthly_hours`, with the same leave fields; a target that leave reduces to
zero reads "Nothing owed (on leave)" ("(waived)" when a training waiver did
it, "(on leave and waived)" when both did, since 2026-12-20). Evaluated shifts, transports,
refusals and _(2026-11-15)_ evaluated calls requirements linked into a program
with **Link existing** are graded
from shift evaluations (`load_evaluation_credits`, rules in
`shift_evaluation_rules.py`), not from training records. `PUT
/compliance/config` writes a `compliance_config_updated` audit entry naming
each changed setting.

### Create/edit form

- **Per-type quantity fields**: the form collects `required_hours`,
  `required_courses`, `required_shifts`, `required_calls`, `checklist_items`,
  and `passing_score`/`max_attempts` for the matching requirement types, with
  client-side validation mirroring the backend `TrainingRequirementCreate`
  validator.
- **Applies-to-nobody guard**: saving is blocked when "Applies to all
  members" is unchecked and no member category is selected (unless the record
  targets by rank/position set elsewhere).
- **Duplicate copies all fields**, including shifts/calls/skills/checklist,
  passing score and registry fields.
- **Shift Credit** checkbox (`shift_credited`). Scheduling's Shift Compliance
  report grades only shift-credited requirements. A SHIFTS requirement is
  shift-credited by default; an HOURS requirement only when an officer ticks
  the box, so a training-hours requirement does not read compliant from
  ordinary duty shifts.
- **Only time in this seat** (`credited_seat`) _(2026-11-26, #4735)_. Shown
  once a requirement is shift-credited (Hours or Shifts). It limits the
  requirement to shifts the member held one seat on, such as Driver/Operator;
  **Any seat** (null) counts every shift. A shift with no seat recorded and a
  counted external shift carry no seat and never count toward one. The API
  refuses a seat on any other requirement with 400 ("Only a shift-credited
  Hours or Shifts requirement can count time in one seat") and clears a
  stored seat when an edit makes the requirement ineligible. Seats are stored
  through `canonical_position`. Migration `103bffdb9528` adds the nullable
  column; existing requirements count what they counted before.
  _(2026-12-12, #5200)_ The seat is named where progress is read:
  `credited_seat_label` (the department's Position Names label) on each
  requirement from `/my-training`, `/members/{id}/requirements` and the
  compliance matrix, null where any seat counts and on an Hours requirement
  (graded there from training records). The member card reads "Only time as
  Driver/Operator counts", the matrix adds "as Driver/Operator", and the
  Training Requirements details list **Counts Time As**.

### Requirement templates

Selecting a template pre-fills the create form, so officers confirm hours, due
dates and assignment before a requirement starts counting against members. The
ten built-in templates:

| Template                               | Target                           |
| -------------------------------------- | -------------------------------- |
| NFPA 1001 Firefighter Annual Training  | 36 hrs, annual                   |
| NFPA 1500 Occupational Safety Training | 8 hrs, annual                    |
| NREMT EMT Recertification              | 40 hrs, 24-month rolling         |
| CPR/BLS Certification                  | 24-month rolling                 |
| Hazmat Operations Refresher            | OSHA 29 CFR 1910.120             |
| Bloodborne Pathogens Annual Refresher  | OSHA 29 CFR 1910.1030            |
| HIPAA Privacy & Security Awareness     | 45 CFR 164.530(b)                |
| SCBA Fit Test & Respiratory Protection | Checklist, OSHA 29 CFR 1910.134  |
| NIMS/ICS Initial Certification         | Courses: ICS-100/200, IS-700/800 |
| New Member Orientation Checklist       | Checklist, probationary members  |

Standards-based templates carry `source: national` with the registry name
(NFPA, NREMT, OSHA, HIPAA, FEMA) and the standard or CFR citation as
`registry_code`, so requirement cards show a source badge and (for loaded
registries) a citation link.

### Course-library links

<!-- video: 8z-course-ids-vertical.mp4 -->

> **Short:** [Your Course Requirement Shows Everyone Incomplete](https://www.youtube.com/shorts/EwEfSF8ofSk)

<!-- /video -->

Course and certification requirements pick from the department's course catalog
(`CourseLibraryPicker`, shared by the create-pipeline wizard, the pipeline
requirement modal, and the department requirements page); every evaluator
compares against a record's `course_id`. Certification requirements use the
link as an _additional_ exact match on top of the name/`training_type`/
registry-code heuristics. Every write path validates the ids against the
caller's organization via `assert_all_in_org`, reporting only "invalid" so it
cannot be used to probe another tenant. Changing a requirement's type away from
courses/certification clears the links.

**Name matching** (certifications, and since 2026-11-04 skills evaluation,
checklist and knowledge test) is limited to legacy records
(`name_match_until`) and compares stored match keys, not text; see
[Compliance](Module-Compliance#one-definition-of-who-is-graded-and-how-2026-10-05).

### Course Links: records that name no course _(2026-11-16, #4345)_

<!-- video: 8ff-course-links-vertical.mp4 -->

> **Short:** [Training Records That Name No Course](https://www.youtube.com/shorts/t-kSaiWNL4Q)

<!-- /video -->

Compliance credits a course or certification requirement only through a
record's `course_id`. Records with a free-text name, and imported records whose
name matched no library course, have none, and name matching is switched off
for requirements created since 2026-10 (`name_match_until`). **Training Administration →
Curriculum → Course Links** (`CourseLinksPanel`, a tab inside `/training/admin`)
lists those names and lets an officer link each to a library course.

- **Suggestions only** (owner decision, 2026-11-15). Compliance grading does
  not fuzzy-match; nothing is linked until an officer confirms.
- **Grouping.** `name_key` (in `app/services/training_course_links.py`) is the
  provider-course normalizer followed by `training_match_key`, the key
  certification grading uses, so case, punctuation, a trailing provider id and
  a "CAPCE" prefix fold into one name. The suggestion comes from
  `SuggestionCandidates` (0.85 similarity), the provider-course mapping's
  matcher.
- **Writes.** A link sets `course_id`, the course's category
  (`course_category_id`) and training type on every record carrying the name
  with `course_id IS NULL`, so a second link is a no-op and a hand-picked course
  is kept. The spellings are read from the database, not the client; the course
  must be active and in the caller's org (XC-1). A qualification-granting course
  syncs through `QualificationService`. Both link endpoints are audited.
- **Endpoints** (all `training.manage`): `GET /training/course-links`
  (`search`, `offset`, `limit`), `POST /training/course-links` `{key,
course_id}`, `POST /training/course-links/link-suggested`. Snake_case like the
  rest of the module.

**Undo and the attention badge** _(2026-11-19, #4389, migration
`0d54dd90d6ba`)_:

- **Recorded links.** Every link (single or link-all) writes a
  `training_course_links` row (course, label, `name_key`, `record_count`,
  `linked_by` / `linked_at`, `undone_by` / `undone_at`) and one
  `training_course_link_records` row per record it changed, holding the
  record's `previous_category_id` and `previous_training_type`. Both tables are
  new; no existing row changes, so **links made before this revision have no
  row and cannot be undone**. The `label` is `_label_of` in
  `training_course_links.py` (the spelling most unlinked records use, the
  same one the row shows) on both paths _(2026-12-20)_; a single link used to
  record the alphabetically first spelling, so **Recent links** could name a
  row "Vehicle Extrication" as "Capce Vehicle Extrication (3088740)".
- **Undo** (`POST /training/course-links/{link_id}/undo`, `training.manage`,
  audited as `training_course_link_undone`) locks the link row, then puts back
  `course_id = NULL` and the previous category and type on each record still
  on that course and not updated since the link. "Not updated since" is
  `app/utils/edit_window.changed_since` with a two-minute `EDIT_TOLERANCE`
  (the helper the historical import undo uses), so the link's own write does
  not count as an edit. Records edited since are kept and counted (`kept` in
  the response). Members' qualifications are recomputed from the records still
  on the course, so a qualification only the link supported is removed
  (since 2026-12-11 from the stamp each record carries of what it conferred;
  officer-entered cards keep their own dates). A link
  can be undone once; a second attempt is a 400 ("That link has already been
  undone.").
- **History**: `GET /training/course-links/history` (`offset`, `limit`),
  newest first; the panel shows it as **Recent links**, ten a page.
- **Badge.** The training attention queue gains an `unlinked_course_names` row
  ("N training names can be linked to a course", **Review links**) counting
  only names with a suggested course; **Link all suggested** clears every
  one, while an unmatchable name would hold the row open for good (owner
  decision 2026-11-17). The hub maps it onto **Curriculum → Course Links**.
  It is read live on each hub load, and the panel tells the hub to re-read
  after a link, link-all or undo. A failure building this row is contained
  and logged so it cannot drop the queue's other rows, and the suggestion
  matcher skips pairs whose quick-ratio bound cannot reach 0.85 (2,000 names
  against 200 courses: 12.3 s to 0.63 s).

### Freshness window

<!-- video: 8y-freshness-vertical.mp4 -->

> **Short:** [Taken Within the Last 180 Days](https://www.youtube.com/shorts/b77qUUnLYHE)

<!-- /video -->

`recency_days` demands that the completion itself be recent ("CPR taken within
the last 180 days"), off by default. It is distinct from
`rolling_period_months`: that sets a recurring **obligation**, this is a
validity window on an **individual record**, so a department's one-time
requirement and a recruit pipeline's 180-day one can point at the same course
and disagree about the same record. It narrows the record pool _before_ the
frequency window in every evaluator, so it can only remove records.

It also gates the officer apply-training-record path (an explicit sign-off that
bypasses `allows_external_credit` by design, but not this). A record with no
completion date fails closed there with "That training has no completion date,
so it can't be credited toward this requirement's N-day window", matching the
read-path evaluator. `recency_days` is in the update path's clearable set.

### Rolling evaluation-credited requirements fall due from the latest evaluation _(2026-11-17, #4379)_

A rolling **Evaluated shifts**, **Evaluated calls**, **Transports** or
**Refusals** requirement takes its My Training due date from the latest counted
shift evaluation plus `rolling_period_months`
(`training_compliance.latest_evaluation_credit`, which respects
`recency_days` but not the rolling window, so an old evaluation reads as
overdue). Training records never count toward these types, so the old
record-based date was blank or unrelated. `load_evaluation_credits(...,
full_history=True)` supplies the history; the four callers that already load
full shift history load evaluation credit the same way. Owner decision recorded
in `docs/KNOWN_LIMITATIONS.md`.

### Existing-member exemption and catch-up

A requirement can separate members who joined before a cutoff from those who
joined after. Join date is `hire_date`, else account creation. All three
columns are nullable; `NULL` means no split.

| Field                      | Meaning                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new_member_cutoff_date`   | Members who joined before it are "existing"                                                                                                              |
| `existing_member_deadline` | With a cutoff: existing members have until this date; an unmet requirement is `catch_up` and counts neither way. Without it: existing members are exempt |
| `applies_to_joined_before` | Set on the preserved original when a change is saved **for new members only**; a copy carries the change                                                 |

Saving an edit "for new members only" keeps the original for existing members
and creates a copy for new ones. Adding a requirement to a program can **waive**
it for members already enrolled (`apply_to_current_enrollments: false`). Every
screen that decides which requirements grade a member goes through the shared
helper with the join date and rank; a sweep test fails on a call that omits the
join date. Splits and grandfathering changes are audited. Exports and the
forecast print N/A where a requirement does not apply.

---

## Training Records

<!-- video: 05-officer-02-recording.mp4 -->

> **Video:** [Recording Training](https://www.youtube.com/watch?v=1wBzEUPT1u0)

<!-- /video -->

- **Paging.** `GET /training/records` pages with `skip`/`limit` (at most 500)
  and returns `X-Total-Count`. Officers may list any member's records; others
  see only their own. **My Training** keeps records awaiting approval visible
  (undated records pass the date range and sort first).
- **Editing and voiding.** A `PATCH` tells the member what changed (optional
  `?reason=`). A `DELETE` requires a `reason`, marks the record `cancelled`
  rather than removing it, un-applies any pipeline credit and tells the member,
  so the correction stays auditable and its evidence stays with it.
- **Import validates per row.** A bad `training_type` or `status` fails that
  row with "Row N: Invalid <field> 'x'. Valid values: …" instead of failing the
  batch; case and spacing are forgiven. A bad `default_training_type` or
  `default_status` on the historical-import request fails the whole import.
  _(2026-12-14, #5268)_ Hours and credit hours must be finite and 0 or more:
  a negative, `nan` or `inf` value is an error on that row (the parsed-row
  schema is `ge=0` too). Confirm skips any row carrying parse errors, so a
  row the preview listed under Errors is never imported ("abc" in the hours
  column used to become a 0-hour record). A course mapped to `create_new` is
  created inside the savepoint of the first record imported under it, so a
  course whose rows are all refused is not left in the catalog.
- **Credit hours of 0 are kept** _(2026-12-14, #5268)_. A submission approved
  with `override_credit_hours = 0` makes a record with 0 credit hours; only an
  unset value falls back to `hours_completed`. (The review screen sends no
  separate credit-hours override, so this is reached through the API.)
- **Categories.** A record's `category_id` links it to a `training_categories`
  row (Fire, EMS, Hazmat, Rescue, …); categories carry an optional
  `registry_code` for NREMT NCCR areas, and category-based compliance (NCCR
  hours, the compliance matrix) reads it.
  Officers add, rename, retire and restore categories under **Settings & Data →
  Categories** _(2026-12-23)_; a retired one keeps the training filed under it.
- **Source.** `record_sources` labels a record by its provider, "Imported", or
  The Logbook, reading the `imported_source_records` ledger. Since 2026-11-15
  (#4344) both Training CSV importers (`POST /training/import/confirm` and
  `POST /training/records/import-csv`) ledger each record under source system
  `logbook.training-csv-import`, with the record's own id as `source_id`, in the
  same transaction. Records they wrote earlier have no ledger row and read The
  Logbook (see `docs/KNOWN_LIMITATIONS.md`).
- **Start time.** `start_time` is stored on self-reported submissions and on
  the record an approval creates. A record without one reads blank rather than
  a guessed time.

### Attachments

<!-- video: 8es-removing-an-attachment-vertical.mp4 -->

> **Short:** [Remove a File From a Training Record](https://www.youtube.com/shorts/UVmzgd45_WI)

<!-- /video -->

`POST /training/records/{id}/attachments` stores the uploaded file (≤25MB; PDF,
JPEG, PNG, GIF, WEBP, HEIC converted to JPEG, DOC or DOCX, detected by magic
bytes and malware-scanned)
through `FileStorageService` under
`/app/uploads/<org_id>/training-records/<record_id>/<uuid><ext>`, with metadata
in the `TrainingRecord.attachments` JSON column. `GET .../attachments/{entry}/download`
streams a stored file, named by the entry's id (or, for older clients, its index). Access is the record owner or `training.manage`; server
file paths are never returned. The record download route also accepts the
self-reports storage area, because approving a submission copies its
attachment entries onto the record verbatim (keeping each entry's `id`). A
voided record refuses an upload (400), and the record create/update bodies
refuse an `attachments` field (422). _(2026-11-21, #4502)_ `DELETE
.../attachments/{entry}` removes a file uploaded to the record: `training.manage`
any, the member only an entry whose `uploaded_by` is theirs; never an entry an
approval copied, and nothing on a voided record. The list carries a
server-computed `can_remove`; see
[Member files](#compliance-member-files-and-templates-2026-11-20--21).

---

## Training Sessions & Attendance Credit

<!-- video: 05-officer-06-sign-off.mp4 -->

> **Video:** [Finalizing a Session with Sign-off](https://www.youtube.com/watch?v=BIiHcqpMZCo)

<!-- /video -->

<!-- video: 16-training-01-events.mp4 -->
<!-- /video -->

<!-- video: 16-training-03-links.mp4 -->
<!-- /video -->

<!-- video: 8fv-choosing-the-course-vertical.mp4 -->

> **Short:** [Let the Course Fill In the Session](https://www.youtube.com/shorts/JF1MflaynwA)

<!-- /video -->

**Event attendance is the source of training credit.** A Training event's
Finalize Attendance writes each attendee's training record itself, crediting
the times set with Edit Times, else the measured check-out, else check-in to the
event's end. The record carries `source_event_id` (unique with `user_id`), so
reopening, correcting and re-finalizing updates that row in place. `/finalize`
and `/reopen` on a session run the event's own finalize/reopen under the event
lock. A member's check-in record is promoted to their completed record rather
than duplicated. Training events do not credit admin hours.
_(2026-12-14, #5271)_ `TrainingSessionCreate` (and the recurring form that
extends it) requires `check_in_minutes_before` and `check_in_minutes_after` to
be 0 or more, as the event schemas already did; a negative value opened
check-in after the session began or closed it before the end. Officer guide:
[Finalizing a Training Session](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md#finalizing-a-training-session).

**Sign-off is governed by `require_completion_confirmation`.** When `false`
(the default), finalizing completes the records immediately with no officer
email. When `true`, members read **In Progress** until a `training.manage`
holder approves at `/training/approve/:token`, which can set each member's
approved minutes (0 = no credit). The submit must cover the roster exactly once
and is refused once the event is reopened, cancelled or re-typed.

**A waiting sign-off is reminded at 7 and 14 days** _(2026-11-23, #4623)_. The
daily `training_approval_reminders` task (07:50) emails the training officers
about each session whose newest approval is still `PENDING` with a live link
seven days after finalize, and once more at fourteen days, then stops. A
superseded approval (killed by a re-finalize) and a cancelled event are never
chased. Recipients are current `training_officer` role holders who take
**Training officer duties** email; the wording is the **Training Approval
Reminder** template (`training_approval_reminder`, subject "Still waiting for
sign-off: {{course_name}}"), which a department can switch off. Each reminder
is claimed through `training_approvals.reminder_sent_at` and committed before
the send, so a re-run sends nothing new and a crash loses a reminder rather
than repeating it; an approval first seen past day 14 (the first run after the
upgrade) gets one email, not two. Email only, no SMS. Code:
`app/services/training_approval_reminders.py`.

**Finalize flags double credit; it never merges** _(2026-11-23, #4617)_.
Finalize (or, under sign-off, the approval) no longer adopts a completed
unsourced record that happens to share the course name and the event's day,
and never adopts a self-report's record at all; only the member's own check-in
placeholder, or a record an earlier approved finalize of the same session
wrote, is still taken over. The event writes its own record, and
`flag_duplicate_credit` (`app/services/training_credit_duplicates.py`) pairs it
with each completed record of the member's, outside a provider sync, dated
the event's day (department calendar or UTC) that names the same library course
or has the same match key as the event's course name or title (case, spacing
and punctuation ignored, nothing looser). Pairs are listed under **Records →
Possible Double Credit** (`GET /training/double-credit`, `training.manage`) and
counted in the hub's **Needs attention** as a warning. **Keep both** resolves
the pair for good (a re-finalize does not raise it again; the pair is unique);
voiding either record, there or anywhere, closes it. Until then the member's
hours count twice.

**Certification eligibility.** A session has a "Counts toward certification
requirements" toggle (on by default). When off, attendance still records the
member's hours (general credit) but does not feed the linked
pipeline/certificate requirements, so hours a certifying body (NFPA/NREMT)
would not accept do not inflate a member's certificate.

**Recurring sessions** use the events recurrence patterns; the backend creates
the recurring events via `EventService` and links a `TrainingSession` to each
occurrence.

**One form creates and edits a Training event** _(2026-11-16, #4347)_. Training
Administration's **Create Session**, Events → **Create Event** with the type
**Training**, and **Edit** on a Training event open the same four-step
training-event form (`TrainingEventWizard`). The course is optional; with none,
records are filed under the event's title. Developer detail is in
[Module-Training-Developer](Module-Training-Developer).

**Session form helpers:**

- **Course auto-populate**: choosing **From the Course Library** and a course
  fills training type, credit hours, instructor, expiry, category, program and
  maximum attendees, with a details card.
- **Quarter-hour time picker**: the `DateTimeQuarterHour` UX component splits
  date/time into a native date picker and a select restricted to `:00`, `:15`,
  `:30`, `:45` (browser `datetime-local` inputs ignore `step="900"`).
- **Quick duration buttons**: 1, 2, 4 and 8 hours, matching EventForm. They
  fill the end date/time; with no start date a button reads "Set a start date
  first".

---

## Self-Reported Training

<!-- video: 05-officer-03-submissions.mp4 -->

> **Video:** [Member Submissions and Fixing Mistakes](https://www.youtube.com/watch?v=wfmKAo4qhHQ)

<!-- /video -->

`/training/submit` asks for the training, a start time and a length (a
`DurationStepper`; hours are derived from the pair), and the certificate. A
revision request, a submission checklist and a receipt are distinct surfaces.

### The certificate travels with the submission

The form sends the file with the submission as multipart
(`POST /training/submissions/with-attachment`). PDF, JPG, PNG or HEIC (stored as
a JPEG), up to 10 MB,
validated by magic bytes and stored under a server-generated name, so a double
extension cannot survive the trip and nothing is executed server-side. Files
are stored by `FileStorageService` in the organization's self-reports area
(`/app/uploads/<org_id>/self-reports/...`).

**Deleting or withdrawing a submission unlinks its file only if nothing else
names it** _(2026-11-20, #4458)_. A submission is deletable in `draft`,
`pending_review` and `revision_requested`, but `reverse_approval` reopens an
approved one while the voided record it created keeps naming the same
certificates. So the delete, and the single-attachment removal, commit first
and then call `member_files.remove_unreferenced_files` (scoped to the
self-reports area), which keeps any file another collected row still names
and deletes nothing if that check fails. A voided record keeps its file by
design.

### Malware scanning

Every upload path, both certificate routes included, streams the file to a
ClamAV daemon (`app/services/malware_scan_service.py`, clamd `INSTREAM` over
TCP) after the magic-byte check and **before anything is written to disk**.
`CLAMAV_ENABLED` defaults to `true`, and the bundled daemon is the `clamav`
service every compose file starts.

| Outcome                    | Response                                 | Stored? | Audit                                                     |
| -------------------------- | ---------------------------------------- | ------- | --------------------------------------------------------- |
| Clean                      | normal response                          | yes     | —                                                         |
| Infected                   | `400`, `LB-UPLD-004`                     | no      | `upload_malware_detected`: signature, type, size, SHA-256 |
| clamd unreachable/slow/err | `503` + `Retry-After: 60`, `LB-UPLD-005` | no      | — (logged at ERROR)                                       |
| Scanning disabled          | normal response; clamd never called      | yes     | —                                                         |

The outage row **fails closed**: accepting unscanned files whenever the scanner
is down is the state an attacker wants (the same reasoning as CAPTCHA). Files
stored before scanning, or while it was disabled, are scanned once afterwards
by the hourly `stored_file_malware_scan` task; an infected one is deleted and
audited the same way. See
[Security Configuration](Configuration-Security#malware-scanning-of-uploads).

### Certificate retention

**Review Submissions → Settings → Certificate Files** sets how many days after
a decision (90 minimum) an approved or rejected submission's files are deleted
(`attachment_retention_days`). Unset (the default) keeps them indefinitely. The
daily `self_report_attachment_retention` task unlinks the files and replaces
each reference on the submission and the member's training records with a
marker (`removed_at`, `removed_reason: "retention"`; owner decision
2026-11-23), so My Training, the training history and the record view read
"Certificate file removed under the department's retention policy on <date>"
instead of losing the line, and a download answers `410`. A certificate the
stored-file malware scan deletes is marked the same way with reason
`malware`. The submission and record rows stay. Audited per organization as
`self_report_attachment_retention`; changes to the period as
`self_report_attachment_retention_updated`. The decision date is
`coalesce(reviewed_at, submitted_at)` _(2026-11-20, #4476)_: a submission
auto-approved at creation has no `reviewed_at`, and before this its files
were never deleted. The task walks submissions only, so a certificate kept
for a voided record after the submission stopped naming it is not reached.

### Review, notifications and integrity

A submission entering review notifies every active Training Officer (category
`training_submission`, **Review Submission**), archived for all of them once
anyone decides it. The member gets `training_submission_update` (**View My
Submissions**) when the outcome differs from what they sent (rejected,
approved with changes, revision requested, approval reversed), never on a plain
approval or a self-decision.

An officer cannot approve their own submission (a second officer must sign it
off). On approval (or retroactively from an approved submission) the officer
can apply the training toward a specific pipeline requirement in one of the
member's active enrollments, useful for make-up sessions with no scheduled
date. Hours accrue, a course counts as one completion, and status-based
requirements are marked complete; it is an explicit sign-off, so it bypasses
the `allows_external_credit` opt-in. Credit is recorded in an idempotency
ledger keyed on the submission, so a re-approval cannot double-credit, and
reversing an approval un-applies that credit and voids the spawned record.

---

## Training Programs (Pipelines)

<!-- video: 09-pipelines-officer-06-journey.mp4 -->
<!-- /video -->

Training programs run as **pipelines**: a program is broken into ordered
**phases**, each phase holds **requirements** (hours, courses, shifts, calls,
skills evaluation, certification, checklist, or knowledge test) and optional
**milestones**. Members are **enrolled**, and their progress is tracked from
enrollment through completion.

**Structure.** New programs choose between **phases** and a single flat list
(`flexible`); choosing the flat list skips the Phases step of the wizard.
`sequential` remains a valid stored value so existing programs load, but it is
not offered in the pickers: nothing enforces an order, so it behaves exactly
like `flexible`.

### Building & enrolling

<!-- video: 09-pipelines-officer-01-enrolling.mp4 -->
<!-- /video -->

<!-- video: 11-build-01-program.mp4 -->
<!-- /video -->

- **Atomic wizard build**: the create-pipeline wizard saves the whole program
  (phases, requirements, milestones, program code, version and each phase's
  "require officer approval to advance" flag) in one request via
  `POST /training/programs/programs/build`. A failure part-way rolls back.
- **Enrollments tab**: the program detail page lists enrolled members by name
  with their progress percentage
  (`GET /training/programs/programs/{id}/enrollments`, `training.view_all` or
  `training.manage`).
- **Searchable member picker**: enroll a member by searching by name.
- **Guarded bulk enroll**: bulk enrollment checks prerequisite and
  concurrent-enrollment rules and blocks members who fail them, returning a
  per-member error list alongside the successful enrollments.
- **Export/import**: a program (phases, requirements, milestones) exports as a
  shareable JSON package; import validates the structure and auto-creates
  missing courses/requirements.

### Tracking progress

An officer opens an enrolled member and works one requirement at a time
(`PATCH /training/programs/progress/{id}`):

- **Log numeric progress**: hours, shifts, calls, or courses accrue toward the
  requirement's target (waiver-adjusted where applicable).
- **Set status**: mark a requirement **complete**, **in progress**, **reopen**
  it, or **verify** it. `requirement_progress.started_at` records when it went
  in progress.
- **Completing any requirement counts fully.** Marking a requirement
  completed/verified/waived sets it to 100%, including non-numeric types
  (checklist, skills evaluation, certification, knowledge test).
- **Overall %** is the **average of the required items** in the program.

### Phases that gate

<!-- video: 09-pipelines-officer-02-progress.mp4 -->
<!-- /video -->

- A **phase is complete** when all of its _required_ requirements are at 100%
  (a phase with no required items is trivially complete).
- **Auto-advance**: after any progress update, the member automatically moves
  through each consecutive completed phase.
- **Officer-approval phases stop auto-advance.** A phase flagged
  `requires_manual_advancement` halts the auto-advance and surfaces an
  **"Advance to next phase"** button for officers
  (`POST /training/programs/enrollments/{id}/advance-phase`; `force=true`
  overrides an incomplete phase).
- **Notifications**: on advancement, the member is notified, and so is their
  **mentor** if the enrollment has one.
- **Reopen on regression**: a completed enrollment that drops below 100% (for
  example a new required requirement is added) is set back to **active** and
  its completion cleared. Since 2026-11-23 a correction to credit already given
  (an edited shift report, a re-finalized session, a voided credited record)
  reopens only the requirement it took below target, and the enrollment stays
  completed (#4621; see
  [Training, compliance and waivers, 2026-11-23](#training-compliance-and-waivers-2026-11-23)).

### What updates pipeline progress automatically

<!-- video: 10-pipelines-02-automatic.mp4 -->
<!-- /video -->

- **Shift completion reports**: an approved (non-draft) report credits shifts
  / calls / hours / observed skills to matching requirements.
- **Approved training sessions**: approving a session linked to a program
  advances the session's **linked requirement**; if the session is linked to a
  program **and a category** (with no explicit requirement), it advances all of
  that program's requirements in that category.
- **Passing a linked skills test**: once validated, completes the linked
  requirement (see [Skills Testing](Module-Training-Developer#skills-testing)).
- **Knowledge tests**: an online attempt or an officer-entered score.
- **External imports**: only for requirements an officer has opted in via the
  per-requirement `allows_external_credit` toggle (off by default). A synced
  course then advances a matching active-enrollment requirement (HOURS accrues
  hours, COURSES accrues one completion); in-house-only requirements are never
  checked off by an import.
- **Officer apply**: `POST /training/programs/apply-training-record` (see
  [Self-Reported Training](#review-notifications-and-integrity)).

Every automated accrual writes one `requirement_progress_credits` row, unique on
(progress, source type, source id), so a training is never double-credited and
a credit can be cleanly reversed.

### Knowledge-test scores

For a `knowledge_test` requirement, a score arrives either from an online
attempt (see [Knowledge Tests](Module-Training-Developer#knowledge-tests)) or from an officer recording a
**pass/fail** or a **score percentage** on the progress record. Both take the
same path:

- Pass/fail is derived from the requirement's **passing score** (default
  **70%**).
- A **pass** completes the requirement (which then rolls up and can advance the
  phase); a fail is recorded and leaves the requirement **in progress**.
- The requirement's **max attempts** are enforced: once all attempts are used
  and the requirement is not already satisfied, further scores are rejected.
- **Attempt history** (each score, pass/fail, timestamp, and recording officer)
  and the latest score are kept in the progress record's notes.

### Student progress view

<!-- video: 10-pipelines-01-progress.mp4 -->
<!-- /video -->

From **My Training**, a member opens **"View full progress"** for an enrollment
to reach a read-only progression page (`/training/my-progress/:enrollmentId`).
It shows:

- **Current phase**, badged **"You are here"**
- **Overall %** and completed / total required items
- **Time remaining** (or days overdue) and a **behind-schedule** indicator
- **Next milestones** with their completion thresholds
- **Every requirement grouped by phase** with its status (not started, in
  progress, completed, verified, waived) and latest test score where relevant

Members may read their own enrollment; officers need `training.view_all` or
`training.manage` to view another member's.

### Attendance phase warning

<!-- video: 10-pipelines-03-pace.mp4 -->
<!-- /video -->

When a member **RSVPs to** or **self-checks-into** a training session that
belongs to a phase **ahead** of their current phase, they get a **soft warning**
and can **proceed anyway**: the check-in retries with the override flag after
confirmation. The quick **Going** on the events list asks the same question
(**RSVP anyway?**) since 2026-12-13; before, it reported a failed RSVP. An RSVP
queued offline after the member agreed keeps the override when it is sent. Officers checking members in are **not** warned; the gate is a
nudge for self-service actions, not a hard block.

### Recert cycle

<!-- video: 09-pipelines-officer-03-recert.mp4 -->
<!-- /video -->

<!-- video: 11-build-04-rules.mp4 -->
<!-- /video -->

Pipelines can reset an enrolled member's accumulated progress for a new
certification cycle. Officers reset a single requirement or a whole enrollment
manually. A pipeline can also carry a stored recurring deadline (cycle length in
months plus an optional fixed anchor date, e.g. NREMT's March 30) that
auto-resets each enrollment when it passes (a cycle with a fixed date must be
whole years), applied lazily on progress load
and by the daily 05:00 `recert_resets` scheduled task (also exposed as
`POST /training/programs/recert/run-due`). A reset also renews the target date:
the next reset date, or the program's time limit again _(2026-12-23)_.

### Withdrawal

A member can leave a program from their progression view (e.g. after
downgrading from Paramedic to EMT); officers can withdraw anyone. Withdrawal is
soft: the record is kept but removed from the active dashboard and its warnings,
and the member can be re-enrolled later.

### Enrollment expiry and reopen

<!-- video: 09-pipelines-officer-04-alerts.mp4 -->
<!-- /video -->

An enrollment past its `target_completion_date` moves to `expired`.

| Transition           | Trigger                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `active` → `expired` | **On read**: the progress endpoint transitions an overdue enrollment the moment anyone opens it (as `auto_reset_if_due` does), and in the daily `enrollment_expiry` task (05:15), which covers records nobody opens |
| `expired` → `active` | `POST /enrollments/{id}/reopen` (`training.manage`), with a new `target_completion_date`; without one it is a 400 when the old date has passed _(2026-12-23)_                                                       |

- Both the member and the training officers are notified on expiry.
- Recertification treats `expired` as a renewable state.
- **Reopen leaves progress rows untouched**: the member keeps everything they
  finished, and re-runs the rollup, so someone who completed the work while
  expired is marked complete rather than waiting for the next edit.
- Expiry is **its own daily task**, separate from the
  `enrollment_deadline_warnings` reminder sweep, which is also daily.

**See also:** [Compliance Module](Module-Compliance) |
[Scheduling Module](Module-Scheduling)

---

## Multi-Class Courses & Cohorts

A recruit school is one _course_ made of many _classes_: different subjects on
an irregular cadence, not the same class repeating (which is what recurring
sessions cover). A course carries a syllabus; a cohort is one scheduled run of
it.

### Building a syllabus

<!-- video: 14-cohorts-01-syllabus.mp4 -->
<!-- /video -->

**Course Library → Manage classes.** A class links to a catalog course (that
link supplies its credit hours, certification settings and category tagging)
and is timed _relative to the course start_ rather than on a calendar date:

| Field                         | Meaning                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `day_offset`                  | Days after the course start; 0 is the first day                               |
| `start_time`                  | Local wall clock, e.g. `19:00`                                                |
| `duration_minutes`            | Length of the class                                                           |
| `section_name`                | Optional grouping; becomes a pipeline phase when one is generated             |
| `counts_toward_certification` | Off for an informal drill: hours still count, the certificate doesn't advance |

The builder shows the gap between consecutive classes the way officers describe
them ("next day", "2 days later"), and **Fill from pattern** derives every offset
from a weekly cadence: fifteen classes on Tue/Thu becomes offsets 1, 3, 8,
10, … Because a class _must_ link to a catalog course, the builder can create
one inline.

### Generating a cohort

<!-- video: 14-cohorts-02-generate.mp4 -->
<!-- /video -->

**Training → Records → Course Cohorts → New cohort.** The wizard runs Course →
Schedule → **Preview** → Roster → Generate.

The Course step lists only courses with at least one syllabus class
(`GET /training/courses?with_classes=true`, an org-scoped `EXISTS`; without the
parameter the endpoint is unchanged) _(2026-11-17, W27-4, #4385)_.

Always read the preview. Generating drops N events onto the
department calendar and RSVPs the roster to each, so the officer first sees
every computed date, every date that had to move around a weekend or blackout
day, any archived catalog course, and any room already booked, and can edit or
skip any individual class before anything is created. US federal holidays inside
the course span are offered as one-click blackout dates.

Generation creates **one Event + one linked TrainingSession per class**, all
under one transaction. Attendance then rides the existing chain: QR check-in →
`TrainingRecord` → session approval → requirement progress. Optionally the
wizard also builds the matching pipeline (phases from the syllabus sections, one
`courses` requirement per class), recording it on `training_courses.program_id`
so later cohorts of the same course reuse it.

### Running a cohort

<!-- video: 14-cohorts-03-changes.mp4 -->
<!-- /video -->

<!-- video: 8bs-late-recruit-vertical.mp4 -->

> **Short:** [Added a Recruit Late? Decide the Classes They Missed](https://www.youtube.com/shorts/sgCSzcRwc4Y)

<!-- /video -->

| Action                  | Effect                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Reschedule a class      | Moves the class _and_ its event; RSVPs are preserved                                                                         |
| Cancel a class          | Cancels the event rather than deleting it, so anyone signed up sees the change; the class stays on the cohort for the record |
| Add class               | An ad-hoc make-up session that was never on the syllabus; the roster is invited automatically                                |
| Shift remaining         | Slides upcoming classes by N local days; past and cancelled classes are left alone                                           |
| Cancel cohort           | Cancels the cohort and its remaining classes; a class already cancelled from the calendar is left alone                      |
| Create N missing events | Shown only when classes lack an event. Repairs a class whose event failed to create or was deleted; idempotent               |
| Add member (Roster tab) | Enrols the member and invites them to the classes still to come. Picked by name search (2 characters or more)                |

**Shift** and **Cancel** on a cohort are all-or-nothing: a finalized class or a
taken room refuses the whole operation and nothing moves.

**Late joiners.** A member added with classes already held gets "N classes
held before they joined — decide". Each missed class is either **credited** (a
completed record) or given a **make-up** session for that member alone
(recorded in `course_cohort_missed_classes`; the make-up class carries
`makeup_for_class_id`).

### Roster privacy

A roster member's read of `GET /training/cohorts/{id}` is peer-safe. A
non-officer (no `training.manage` / `training.view_all`) receives the cohort
metadata and class timeline only: `members` is empty, `member_count` reads
`0`, and per-class `rsvp_count` / `checked_in_count` are `null` (withheld,
distinguishable from a genuine zero). The withheld roster data is never
_queried_, not filtered after the fact. The cohort's own officer-only fields
are blanked in the response: `notes`, and since 2026-11-23 (#4610)
`created_by` and `generated_by`, the officers' user ids, which the class page
never showed. `/mine` does not disclose roster sizes either.
Officers see everything, org-scoped; a non-member gets a 404 rather than
confirmation the cohort exists. Every query in the detail path (classes, roster
joins, RSVP aggregates) is org-scoped.

### Design points

**The cohort class row is the stable identity, not the event.** The Event and
TrainingSession are its current realization. That separation lets a class be
rescheduled or cancelled without losing the cohort's record of it, and makes
regeneration idempotent: `uq_cohort_class_source` on (`cohort_id`,
`course_class_id`) means re-running generation can never duplicate a class, and
`event_id` is `SET NULL` rather than `CASCADE` so an event deleted through the
Events UI leaves a repairable gap rather than erasing the class.

**Class times are local wall clock**, resolved against the organization timezone
at generation, not a stored UTC offset. A recruit school running from September
into December crosses a DST boundary; storing an offset would move the last
third of the course by an hour.

### Edge cases

<!-- video: 14-cohorts-04-gotchas.mp4 -->
<!-- /video -->

The syllabus is a **template**; a cohort is a **materialized copy**. Nearly every
surprise comes from that distinction. The full table lives in
[docs/TRAINING_PROGRAMS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/TRAINING_PROGRAMS.md#edge-cases--things-that-surprise-people);
the ones that come up most:

- **Reordering changes the order, not the dates.** `sequence` and `day_offset`
  are independent. Re-space with Fill from pattern or by editing offsets.
- **Editing the syllabus does not change a running cohort**, so an in-flight
  school is never re-scheduled underneath its students.
- **A second cohort of the same course reuses the pipeline**, and a member
  already enrolled keeps their existing progress.
- **Adding a member mid-course invites them only to classes still to come**;
  withdrawing one clears their upcoming RSVPs but keeps their records.

---

## Knowledge Tests

<!-- video: 8hh-retake-unlock-vertical.mp4 -->
<!-- /video -->

<!-- video: 16-training-07-knowledge-tests.mp4 -->
<!-- /video -->

For authoring, screenshots of all 19 question types, and the member and grading
workflows, see the [Online Knowledge Tests guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-knowledge-tests.md).

Officers (`training.manage`) write a test, link optional reusable banks and
publish the test in the admin hub (Evaluations → Knowledge Tests). Any member
may then sit a published test from `/training/knowledge-tests`. The server draws the paper,
keeps the answers to itself until the attempt is submitted, grades it, and
records the final score on eligible linked `knowledge_test` requirements through
the same progress-recording path as an officer's typed-in score. Only the
member who sat an attempt or an officer can open that attempt.

_(2026-12-08, #5016)_ A **department** requirement (one a program links in
with **Link existing**, or one no program holds) stores no
`progress_notes["test_attempts"]`, so before this a passed online attempt
credited nothing there and `max_attempts` was never checked. Now
`load_knowledge_test_attempts()` feeds online attempts into the grader, so a
passed attempt completes the requirement on the matrix, dashboards, reports,
My Training and the linked program row, and an unpassed or open one reads
`in_progress`. The cap counts submitted online attempts plus officer-only
typed scores, without counting one attempt twice; on every requirement an
**open attempt on a published test** now counts too. A program-owned
requirement still keeps its ledger on `progress_notes`, which an officer reset
clears.

_(2026-12-17, #5347, #5352)_ A test can count toward up to 25 requirements and
draw from reusable question banks, with draw quotas by topic and question type
and scenario blocks whose questions can be revealed one at a time. Open-ended
and file/video answers, and any short text, fill-in-the-blank or numeric
question set for officer review, leave the attempt **Awaiting officer review**
until an officer finalizes it in **Grading Queue**; until then it counts like
an attempt still being sat, and no requirement is credited. Each linked
requirement is graded against a pass mark fixed when the attempt started: the
test's own passing score if it has one, otherwise the requirement's.
Retakes can draw a fresh paper, wait out a cooldown, or need an officer's
one-use unlock. An officer cannot grade their own attempt.

_(2026-12-27, #5832)_ **Members stay in an open test.** Starting shows the rules
and asks for agreement, then hides the app's menus (full screen on a computer).
Switching tab, app or window, locking the phone, reloading or going back counts
as leaving. The server records each one, and at the test's **Leaving the test**
limit (3 by default, 1 to 20, or blank to record only) it submits the attempt
with the answers so far. Officers see the count and the time away. Existing
tests were given the limit of 3; an attempt already open is recorded but never
submitted for it. This cannot see a second device, so a closed-book test still
needs an officer in the room.

---

## Skills Testing

The Training module includes a **Skills Testing** sub-module for conducting
structured psychomotor evaluations (NREMT-style skill sheets).

### Key Capabilities

- **Skill Sheet Templates**: Reusable evaluation definitions with sections,
  criteria, scoring configuration, versioning, and lifecycle (draft → published
  → archived). A built-in library of sheets can be imported as templates
- **Statement Criteria**: Open-ended text-box criterion type for descriptive
  responses (e.g., "Describe the patient's chief complaint")
- **Critical Criteria**: Required criteria that trigger automatic failure,
  mirroring NREMT auto-fail rules
- **Point-Based Scoring**: Criteria with configurable point values for weighted
  scoring. Section point subtotals and overall percentage calculated from total
  points
- **Test Administration**: Examiner selects template + candidate, scores
  criteria in real time, system calculates pass/fail
- **Practice Mode**: Non-graded practice tests with discard and retake flow.
  Any member may run one on a peer; the candidate can see and discard their
  own; retained one year
- **Result Disclosure**: Three axes resolved test → template → organization:
  **what** (`full` / `scores` / `none`), **when** (`on_completion` /
  `on_release`), and **who** (candidate, named viewers, position holders).
  Defaults are `full` / `on_completion`
- **Post-Completion Review**: Section-by-section review screen with notes
  before finalizing, auto-stop clock
- **Result Lifecycle**: **Delete** (practice only), **Void** (withdraw a scored
  official result with a required reason, reverting the pipeline requirement it
  credited), **Cancel** (close out an unscored, abandoned evaluation), **Return**
  (send an unvalidated submission back to its examiner)
- **Template Snapshots**: Each test freezes the template structure and scoring
  rules it was created against, so editing a published template cannot shift,
  drop or re-grade a completed scorecard
- **Autosave & Optimistic Concurrency**: Scoring saves itself while a test is
  live; a save against a stale version is refused with `409` and autosave
  suspends rather than silently losing one examiner's work
- **Offline Scoring**: An examiner can run an evaluation with no network; see
  [Offline administration](#offline-administration)
- **Measured Elapsed Time**: The examiner's stopwatch is recorded; wall clock
  is only a fallback. Time limits are pass/fail criteria, and `started_at` is
  stamped once, so wall clock would over-report
- **Attempt Limits**: A linked requirement's `max_attempts` is checked on
  create and spent at **validation**. Voided results, practice attempts and
  unvalidated submissions do not consume an attempt
- **Member-Facing Results**: **My Training → Skills Tests** plus a read-only
  detail page at `/training/my-skill-tests/:testId`
- **Member Examining & Officer Validation**: **Any member may examine**,
  because departments routinely use senior members as evaluators. The officer's
  authority is at `POST /tests/{id}/validate` (or `bulk-validate`, up to 50 per
  request): until a result is validated it is a **submission, not a record**,
  with no pipeline credit, no attempt spent, excluded from the pass rate and average
  score, and shown to the candidate as _awaiting validation_ with the outcome
  withheld. An officer's own completion validates in the same step. Rejection is
  the **void** path; a result that was simply not finished properly is
  **returned** instead (see below). An officer cannot validate a test they are
  the candidate in
- **Return for Correction**: `POST /tests/{id}/return` reopens an unvalidated
  submission to its examiner at `in_progress` with every mark intact, spending
  no void. Only an unvalidated submission can be returned. The candidate is not
  notified
- **Candidate Lookup**: `GET /skills-testing/candidates?q=` returns
  `{ id, name }`; _(2026-12-07)_ a `training.manage` holder also gets
  `member_reference` (`#` and the membership number, when one is assigned) to
  tell same-name members apart, and `name` is the display name only, never the
  username. A **lookup, not a listing**: `q` is required (min 2
  chars), `LIKE` wildcards are escaped, results cap at 15, and it is gated on
  `training.view` or `training.manage`. It exists because `GET /users` needs
  `users.view`, which the baseline member position does not carry. The
  cohort roster's **Add member** picker uses it too (2026-12-07), in place of
  the inventory member summary a training officer without inventory access
  could not load
- **Per-Template Disclosure Editor**: The template builder exposes the
  disclosure override. Fields default to **Inherit**, and the option names what
  it resolves to, read from the department's training configuration. Inherit
  sends `null` (not an omitted field) so an override can actually be cleared
- **Named-Viewer Panel**: `TestViewersPanel` grants one person sight of a
  **single** test's result: a preceptor, an FTO, a mentor. Per test, not per
  template: the relationship is to the person tested, not the skill. A grantee
  never sees more than the candidate does
- **Scoring Engine**: Automatic section scores, overall percentage, critical
  criteria compliance, elapsed time (`skills_testing_service.calculate_test_result`,
  a pure function)
- **Summary Dashboard**: Department-wide statistics (pass rate, average score,
  tests this month, `pending_validation` count)

### Pass/Fail Determination

A candidate **passes** if ALL of the following are true:

1. Their percentage score meets or exceeds the template's **passing percentage**
2. If "Require All Critical" is enabled, ALL required criteria were scored as
   passed

A candidate **fails** if ANY of the following are true:

1. Their percentage score is below the passing percentage
2. Any required criterion was not passed (when "Require All Critical" is
   enabled)

### Offline administration

Autosave covers a locked phone or killed tab while the device has signal; the
offline queue covers an evaluation run with **no connectivity at all** (see
[SKILLS_TESTING_OFFLINE_PLAN.md](https://github.com/thegspiro/the-logbook/blob/main/docs/SKILLS_TESTING_OFFLINE_PLAN.md)):

- **Queue**: `frontend/src/utils/skillsTestOffline.ts`, its own IndexedDB
  database `logbook-offline-skills`, one entry per test. On reconnect each
  entry drains in order: create, the merged `PUT` against the version it was
  made from, then `POST /complete`. A 4xx (including a `409` from a concurrent
  edit, or the attempt cap) marks the entry failed with the server's reason and
  keeps it; nothing is discarded.
- **Cold start**: every create carries a client-minted id; a replay by the same
  examiner returns the existing test, and anyone else using that id gets `409`.
  A create queued offline sends `expected_template_version`, so a sheet edited
  before the device reconnects is refused.
- **Read path**: the store caches a live test its examiner opens and reads that
  copy, with queued scoring laid over it, when the network is unavailable.
- **UX**: a banner on the scoring and review screens, "Saved on this device" as
  the save state, a "Submitted on this device" screen for a queued submission
  (no provisional score), a named toast when the server refuses one, and the
  pending count in the nav pill.
- **Sign-out**: **Logout** sends what it can, then warns before the local purge
  deletes unsent evaluations. The idle timeout, an expired session and
  another member signing in keep them on the device for that examiner alone,
  for seven days; only they see or send them when they sign back in.

### Edge Cases

- Even if a candidate scores above the passing percentage, a single missed
  critical criterion results in automatic FAIL when "Require All Critical" is
  enabled
- Practice tests do not count toward training compliance or certification
  requirements
- Archived templates cannot be used for new tests, but historical test results
  always reference the template version they were administered under
- Non-critical criteria that are unchecked display as "Not Completed" (not
  "FAIL")
- Score is calculated from points, not simple criterion count: criteria with
  higher point values carry more weight
- **Passing Points renders only on critical criteria.** A non-critical criterion
  cannot fail the test on its own, so the scorer never reads its threshold.
  Un-marking Critical **keeps** the stored value rather than clearing it; the
  threshold falls back to `0` when absent, so clearing would leave an
  accidentally-toggled criterion passing at any score
- **A named viewer never sees more of a result than the candidate does**:
  sharing resolves to the candidate's tier, not the officer's
- **A withheld result is dropped from the member's list entirely** and reads as
  `404`, not `403`; "no results" therefore does not reliably mean "none taken",
  and the member's empty state says so
- **Emailing results resolves disclosure for the recipient**, so it cannot be
  used as a one-click bypass of a department's decision to withhold or redact
- **Practice attempts are exempt from the release gate**: they are the
  candidate's own drill notes, not the department's record to hold back

---

## Shift Evaluations: credit and the frozen requirement list

<!-- video: 8gm-shift-evaluation-vertical.mp4 -->
<!-- /video -->

A submitted shift evaluation credits program requirements of type
`evaluated_shifts` (one per evaluation), `transports`, `refusals` and, since
2026-11-15 (#4314, migration `9d044fc1d81b`), `evaluated_calls`, which reads
`statistics["calls"]`. `evaluated_calls` reuses the `required_calls` target
column; every reader of that column for the `calls` type checks the type first,
and `calls` stays fed by shift reports only, so nothing is counted twice. The
shared table is `EVALUATION_REQUIREMENT_TARGETS` in
`app/services/shift_evaluation_rules.py`.

- **Every change to a submitted evaluation is kept** (2026-12-22, SCH2-42,
  migration `f3a8d15c7e42`). `ShiftEvaluationService._save` locks the row and
  writes the replaced answers to `shift_evaluation_versions` (encrypted) with
  the person and time; `evaluation_changes` turns them into the before-and-after
  list on the detail response.
- **Frozen at shift end** (#4312, migration `611204dcf8d1`). After a department
  shift ends, `ShiftEvaluationService._requirements` stores each crew member's
  requirements in `shifts.evaluation_requirements` (nullable JSON, NULL = not
  stored yet) on the first read; before it ends the list is computed live
  (`_live_requirements`). Crew is always read live; forms are reloaded by id,
  org-scoped. Close-out passes `store=False` so it does not commit inside its
  shift lock; its own commit saves the value.
- **Credit re-sync** (#4305). `sync_credit` credits a department-shift
  evaluation only while its member holds a worked seat
  (`WORKING_ASSIGNMENT_STATUSES`); `SchedulingService.update_assignment` and
  `delete_assignment` re-sync. `update_training_requirement` calls
  `sync_credit_for_requirement` when `requirement_type` or
  `evaluation_excludes_lowest_rating` changes, revoking credit when the new
  type takes none. A combined evaluation whose scope shrinks (#4376,
  2026-11-16) has the credit it gave a dropped program revoked on its next
  save: the credit pass reads from the ledger every row the evaluation
  credited outside its current scope, so no record of the earlier scope is
  needed (`tests/test_combined_scope_shrink.py`). An outside entry moved to a
  non-evaluating agency keeps its credit by owner decision
  (`docs/KNOWN_LIMITATIONS.md`).
- **Forms in use** (#4302). `update_template` refuses `is_active: false` while
  a program or the general-form setting names the form; an inactive form is
  refused as a new general form or on program create/update (a program already
  holding one keeps it). Existing 400s; no API shape change.
- **Linked department requirements** (#4311, 2026-11-14). A department-level
  `evaluated_shifts`, `transports` or `refusals` requirement linked into a
  program is graded in `training_compliance.py` from
  `load_evaluation_credits`, not from training records. An evaluation counted
  for several programs counts once; general-form evaluations count.
- **Worked crew only** (#4300). `WORKING_ASSIGNMENT_STATUSES` (Assigned,
  Confirmed) decides who close-out asks for a trainee report or an evaluation;
  no-show and pending crew are not asked and get no draft report.
- **Review fixes** (#4275, 2026-11-13). A department shift counts only toward
  enrollments begun by its date (`_Scope.as_of`); under required report review
  a member with no report sees the evaluation once the shift is finalized; a
  COMPLETED requirement keeps taking credit and reopens to In progress when
  credit falls below target (a manual completion stays); waiver proration
  rounds evaluation targets to whole units; an edit to a submitted evaluation
  is held to the submission rules.
- **Preceptor links** (#4264, migration `533f8aba187e`). For an outside shift,
  the member or a training manager makes a single-use, no-login link
  (`/shift-evaluation/:token`), shown as a QR code, copied or emailed (10
  emails per member per hour). It stays open
  `training_module_configs.shift_evaluation_link_days` (default 7, 1–60) after
  the shift; one open link per evaluation; rejecting the shift or the member
  leaving closes it. Outside shifts awaiting approval are now evaluated too;
  credit and visibility wait for approval. _(2026-11-23, #4640)_ When the
  preceptor's submit collides with an officer creating the same evaluation,
  `ShiftEvaluationService._save`'s retry rolls back and expires the link;
  `ShiftEvaluationLinkService.submit` now keeps the link id before the save,
  reloads the link by id and re-sets `used_at`, `submitted_ip` and
  `submitted_user_agent`. Before, `submit()` failed reading the expired link
  after the evaluation was saved, leaving the link open and unattached.

## Shift Completion Reports

<!-- video: 16-reports-00-completion.mp4 -->
<!-- /video -->

Officers file a report per trainee after a shift; an approved report credits
hours, shifts, calls and observed skills to the trainee's pipeline
requirements. Filing needs `training.manage`, or being the linked shift's own
Shift Officer.

### Report lifecycle

- **Drafts.** `save_as_draft` on `ShiftCompletionReportCreate` saves an
  incomplete report; drafts are also auto-created when a shift is finalized for
  trainees with active program enrollments. Drafts do not trigger pipeline
  progress and appear in the officer's **Drafts** view in `ShiftReportsTab`.
  Validation is deferred until final submission.
- **Submission.** A report (or **submit all drafts**) goes to `pending_review`
  when the org's `report_review_required` is on, else straight to `approved`.
  Pipeline progress is applied only on approval.
- **Review.** Reviewers see full report content in the review modal (hours,
  calls, rating, strengths, areas for improvement, narrative, skills with
  scores, tasks). A **Flagged** view surfaces flagged reports, which can be
  re-reviewed and approved (applying deferred pipeline progress).
- **Batch review.** `training.manage` holders select multiple reports in the
  pending-review or flagged views and approve or flag them in one action via
  `POST /training/shift-reports/batch-review`, up to 100 per batch, returning
  `{reviewed, failed}` counts. Valid reports in a mixed batch are still
  reviewed.
- **Names.** `ShiftCompletionReport` has `trainee` and `officer` relationships;
  the response includes `trainee_name` and `officer_name`. Report cards show
  "Trainee Name — Date" in headers and the officer name in footers.

### Access

`GET /training/shift-reports/{id}` is open to the trainee, the filing officer,
or a `training.manage` holder; anyone else gets `404`. A trainee without
`training.manage` sees only an **approved** report, with visibility-filtered
fields (the module's `show_*` settings) and `reviewer_notes` always stripped.
Department-wide analytics (`officer-analytics?scope=department`) additionally
need `training.view_analytics`.

### Audit events

`shift_report_created`, `shift_report_batch_created`, `shift_report_updated`,
`shift_report_reviewed`, `shift_report_acknowledged`,
`shift_reports_bulk_submitted`; each captures the acting user, report ID, and
relevant metadata.

### Form section toggles

Seven `form_show_*` booleans on `training_module_configs` control which
optional sections appear on the report **creation form**. They are separate
from the `show_*` columns, which control what **trainees** see after approval.

| Toggle                            | Default | Controls                       |
| --------------------------------- | ------- | ------------------------------ |
| `form_show_performance_rating`    | `true`  | Performance rating stars/scale |
| `form_show_areas_of_strength`     | `true`  | Strengths text field           |
| `form_show_areas_for_improvement` | `true`  | Improvement areas text field   |
| `form_show_officer_narrative`     | `true`  | Free-form officer assessment   |
| `form_show_skills_observed`       | `true`  | Structured skills checklist    |
| `form_show_tasks_performed`       | `true`  | Structured tasks list          |
| `form_show_call_types`            | `true`  | Call type selection            |

With every section off, the core fields (trainee, date, hours, calls) remain and
the form is still submittable.

### Per-apparatus-type skills and tasks

- **`apparatus_type_skills`**: maps apparatus types to skill lists (e.g.,
  `{"engine": ["Pump operations", "Hose deployment"]}`)
- **`apparatus_type_tasks`**: maps apparatus types to task lists (e.g.,
  `{"engine": ["Pump test", "Hose load inventory"]}`)

When filing a report linked to a shift with an assigned apparatus, the form
fills the skills and tasks checklist from the apparatus type mapping, falling
back to the org-wide defaults (`shift_review_default_skills` /
`shift_review_default_tasks`) and to an empty list if none are configured.
Managed via **ShiftReportsSettingsPanel** in Scheduling Settings, with a
per-type accordion editor. New organizations are seeded with sample skills,
tasks and apparatus-type mappings (engine, ladder, rescue, ambulance, tanker,
brush, hazmat, tower).

**Skill linkage status.** The settings panel shows a colour-coded tag per
apparatus-type skill, powered by `GET /training/module-config/skill-names`:

- **Green**: matches a `SkillEvaluation` record, so it tracks competency, creates
  checkoffs, progresses pipeline requirements
- **Amber**: no matching `SkillEvaluation`: observed on reports but not
  formally tracked (every skill is amber in an org with no skill evaluations)

### Skill scoring

Officers assign a 1–5 score to each observed skill (`SkillObservation.score`,
`Field(ge=1, le=5)`; out-of-range values are a 422). Scores flow through to
`SkillCheckoff` records, feeding the competency score history.

| Score | Label          |
| ----- | -------------- |
| 1     | Unsatisfactory |
| 2     | Developing     |
| 3     | Competent      |
| 4     | Proficient     |
| 5     | Exemplary      |

A department that set its own names in the Shift Reports rating scale sees
those instead. Labels appear as tooltips on score buttons and inline text in display views,
in `ShiftReportPage` and `ShiftReportsTab`.

### Rating scale

| Setting               | Default              | Description                                                                  |
| --------------------- | -------------------- | ---------------------------------------------------------------------------- |
| `rating_label`        | "Performance Rating" | Custom label for the rating input                                            |
| `rating_scale_type`   | "stars"              | "stars" (star icons) or "descriptive" (labeled buttons)                      |
| `rating_scale_labels` | `null`               | Custom labels per level (e.g., `{1: "Needs Improvement", 5: "Exceptional"}`) |

A descriptive scale with no labels falls back to numeric display (1–5).

### Other behaviour

| Scenario                                        | Behavior                                                    |
| ----------------------------------------------- | ----------------------------------------------------------- |
| Trainee list when linked to a shift             | Filters to shift members; ad-hoc reports show the full list |
| Report `shift_date` vs linked shift date        | Mismatch is a validation error                              |
| Trainee with shift assignment but no attendance | Manual hour entry allowed; auto-populate returns zeros      |

### Manual shift report page

`/training/log-shift` (`training.manage`) serves departments without the
Scheduling module. Officers enter shift date, start/end times, apparatus, crew
members, and trainee evaluations, with apparatus-specific skill/task
auto-population. Availability, allowed apparatus types, default start times and
default duration come from **Manual Entry** in the admin hub.

---

## External Training Integration

<!-- video: 16-training-02-external.mp4 -->
<!-- /video -->

Providers: Vector Solutions, Target Solutions, Lexipol, I Am Responding and
Custom API, each with category, course and user mappings. Imports preserve CE
credit hours (`external_training_imports.credit_hours`), and
`external_training_imports.course_hours_credited` records the hours a record
took from its mapped course, so a re-map or unmap compares against what the
import actually gave rather than the course's current settings _(2026-11-18,
#4423, migration `bbeb4867d393`)_; the provider's
category catalog can be fetched up front (`sync-categories`, Vector Solutions
only). Imports feed
pipeline progress only where a requirement allows external credit (see
[What updates pipeline progress automatically](#what-updates-pipeline-progress-automatically)).

Only **Target Solutions** credits matched members automatically during sync.
Other providers stage completions in **Import Queue** for officer review.

**Target Solutions** reads its Training Records API
(`reportType=completionsall`, key and secret as query parameters, CSV).
Members are matched on the report's Email column, with Employee ID to
membership number as a fallback. Transcript ID is the record key, and the
credentials are redacted from logs, Sentry and officer-facing
errors. Its scheduled sync is an hourly pull plus a daily 30-day **review** at
`config.review_time` (default 02:00, department time); the review ledger is the
sync log (`sync_type = "review"`). Detail:
[16-integrations › Setting up Target Solutions](https://github.com/thegspiro/the-logbook/blob/main/docs/training/16-integrations.md#setting-up-target-solutions).

**Verification and the scheduler** _(2026-11-18, #4419)_. Auto-sync runs only
for a provider with `connection_verified`. A save now resets it only when the
connection changes (`api_base_url`, `client_id` or `auth_type` differs from the
stored value, a new secret arrives, or a stored secret is cleared). Before,
the edit form's every save sent `api_base_url` and un-verified the provider,
so editing the sync interval silently stopped its scheduled pulls. Sync
History labels a run with `initiated_by` set as **Manual pull**; the scheduler
never sets it.

---

## Member & Officer Exports

- **Member self-export** of own training history (CSV/PDF) via
  `GET /training/module-config/my-training/export`. Gated by the org
  `allow_member_report_export` setting and by `show_training_history` (403 when
  either is off). Omitting `start_date` returns the member's entire history.
- **Officer exports** (`POST /training/reports/export`, `training.manage`):
  `compliance`, `individual`, `member_records` (bulk, all active members),
  `hours_summary`, and `certification` as CSV. `member_records` and
  `certification` end with a **Source** column (provider name, **Imported** or
  **The Logbook**) _(2026-11-19, #4355)_, labelled from
  `training_record_source.load_source_lookup`, which loads every label before
  the server-side cursor opens. PDF is available only for
  `individual`, `member_records`, and `compliance`; bulk PDFs are merged with
  `pypdf` (an empty result gets a placeholder page). An unknown `report_type`
  returns 400. The `compliance` export's status cells come from
  `training_compliance.grade_members`, the matrix's grader, as of the
  department's today; `start_date` / `end_date` scope only the hours and
  completed-record columns, whose CSV headers carry the dates _(2026-11-21)_.
- **Personal-data exports** apply the module's result-visibility setting to
  `ShiftCompletionReport` fields: officer-only evaluation data hidden from the
  trainee in the application is also omitted from a newly generated export;
  completion history remains available. Exports already downloaded are not
  recalled when the setting changes.

---

## Print Pages

Three print-formatted pages give officers and administrators paper copies of
training data for audits, regulatory filings, reviews, and member records. Each
opens the browser print dialog automatically; if the browser blocks it, the page
stays visible for a manual Ctrl+P.

| Source Page                 | Print Button Location    | Target Print Page            |
| --------------------------- | ------------------------ | ---------------------------- |
| `ComplianceMatrixTab`       | Toolbar above the matrix | `/training/print/compliance` |
| `MemberTrainingHistoryPage` | Page header actions      | `/training/print/member`     |
| `PipelineDetailPage`        | Page header actions      | `/training/print/program`    |

### Member Training History Print Page

**Route:** `/training/print/member?id=<user_id>&name=<name>`

- The member's name and one overall compliance label. The name comes from the
  `?name=` query parameter rather than the record, and reads "Member" when the
  caller omits it; rank, station and membership dates are not on the sheet.
  The label is coloured by standing: green for `green`, red for `red`, amber
  for `yellow`, grey for `not_applicable`, `exempt` and
  `not_current_member`
- Four counts: Total Hours, Hours This Year, Active Certifications, Completed
  Courses
- One aggregate compliance row: Requirements Met (`met / total`), Expiring
  Soon, Expired. There is no per-requirement breakdown on this page; the
  [Compliance Matrix](#compliance-matrix-print-page) is where a
  requirement-by-requirement view lives
- Program Enrollments, with each program's status, progress percentage,
  enrolment date and target completion
- Certifications, with number, issuing agency, completion date, expiry and
  status
- Training History in reverse-chronological order, with course, type, date,
  hours, instructor and status

The last three sections are each omitted when they have no rows. A member with
no training records still prints the header, the four stat tiles (all zero) and
the compliance row, which come from their own endpoints.

> **A record can appear in both tables.** The two lists are split from one set of
> training records, and the two filters are not complements. Certifications takes
> a record carrying a certification number **or** typed `certification`; Training
> History takes one that is **not** typed `certification` **or** carries no
> number. Two combinations satisfy both and print twice: a certification
> recorded without a number, and a non-certification record that carries one.

![A printable member Training Record with summary counts, program enrollments, certifications, and training history](./images/training-member-print.png)

### Training Program Print Page

**Route:** `/training/print/program?id=<program_id>`

- Program name and description, with the program's code and version beside the
  generated date
- A four-cell strip: Structure (the stored `structure_type`, `sequential`,
  `phases` or `flexible`, in words), Target Position, Time Limit and the
  number of active and on-hold enrolments. The
  program's own status is not on the sheet
- **Program Phases**: number, name, description, time limit and a count of the
  requirements in each phase
- **Program Requirements**: requirement, the phase it belongs to, whether it is
  required or optional, and its description. This is a **flat table with a
  Phase column**, not requirements nested under the phase rows above
- **Enrolled Members**: member, status, progress percentage, enrolment date,
  target date and current phase

The roster comes from a separate call
(`GET /training/programs/programs/{id}/enrollments`) that needs
`training.view_all` or `training.manage`, while the page itself is gated on the
module alone. A member without those permissions still gets the rest of the
sheet; the strip reads `Enrolled: —` and no Enrolled Members table prints. The
Phases, Requirements and Enrolled Members tables are each omitted when empty,
and Milestones are not printed.

![The printable EMT Field Internship showing its phase, requirements, and enrolled members](./images/training-program-print.png)

### Compliance Matrix Print Page

**Route:** `/training/print/compliance`
**Permission:** `training.manage`

Renders the department-wide compliance matrix (all members × all requirements)
as a printable grid:

- Four counts across the top: **Compliant**, **At Risk**, **Non-Compliant** and
  the number of **Requirements**. They are counted from the API's `standing`
  per member, the department's thresholds, exactly as the on-screen matrix
- Members as rows (sorted by completion, least complete first) and
  requirements as columns. Headings **wrap** to the full requirement name
- A **Completion** column carrying each member's percentage, coloured by value:
  green at 100%, amber above zero, red at zero
- Per-requirement cells carrying one mark each (**glyphs, not colour and not
  percentages**), with a legend printed under the table:

  | Cell        | Means                                                         |
  | ----------- | ------------------------------------------------------------- |
  | `✓`         | `completed`                                                   |
  | `Exc`       | `completed` with `excused`: excused for the whole period      |
  | `◐`         | `in_progress`                                                 |
  | `✗`         | `not_started` (or any other unmet status)                     |
  | `Exp`       | `expired`                                                     |
  | `Due`       | `catch_up`: an existing member before their catch-up deadline |
  | `None held` | `not_applicable`: a session requirement, none held yet        |
  | `—`         | **only** "does not apply to this member"; no cell was sent    |

  _(2026-11-23, #4585)_ In a certification column the member's `expiry_date`
  prints under the mark in short form (`3/14/27`, via `formatCalendarDate`, so
  never shifted by the viewer's timezone), and the legend adds "a date under a
  certification is when it expires"

  A dash means the member is not graded on that requirement (a compliance
  profile, membership type, role or join-date rule excluded it)

- A signature block for the Training Officer and the Chief / Department Head
- Letter landscape. Column headings repeat on each printed page because the
  grid uses a real `<thead>`, so 100+ members paginate cleanly, but nothing
  constrains the width: past roughly twenty requirements the columns run off
  the right edge of the sheet
- Designed for annual reviews, regulatory audits, and compliance filing

![The landscape Training Compliance Report with summary counts, member-by-requirement grids, a legend, and signature lines](./images/training-compliance-print.png)

### Members on leave

<!-- video: 8fi-months-on-leave-vertical.mp4 -->

> **Short:** [How Months on Leave Count](https://www.youtube.com/shorts/r71nkmccwEc)

<!-- /video -->

Only the **quantitative** requirements bend for leave: a waiver lowers that
requirement's own numeric target for hours, shifts and calls, and for
evaluated shifts, calls, transports and refusals. A course,
certification or knowledge test is unchanged by leave, and the member's
requirement _count_ never moves. No print page shows the leave period, the
waived months or the adjusted target: the sheet reports the outcome, not the
allowance behind it.

_(2026-11-13, #4272)_ A recorded leave and the training waiver it writes are
read as one leave, not as months both on leave and waived. A leave marked
`exempt_from_training_waiver` (Applies To without **Training Requirements**)
now excuses no training month; before, it still did.

---

## Training, compliance and skills testing, 2026-12-08

Officer guides: [Training & Certification](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md), [Skills Testing](https://github.com/thegspiro/the-logbook/blob/main/docs/training/09-skills-testing.md).

**Read-only template view** (#5016). `/training/skills-testing/templates/:id`
(the **View** eye icon on a template row) renders `SkillTemplateBuilderPage`
with `readOnly`: the settings, sections and steps as text, with **Print** and
**Edit Template** (to `/edit`). Before, it opened the editable builder.

**Online knowledge tests credit department requirements, and the cap holds
there** (#5016). See [Knowledge Tests](#knowledge-tests).

**One Training header** (#5062, owner decisions 2026-12-07). The Training
sections strip that #5062 put above the admin header on Training Administration
and Compliance Settings was removed on 2026-12-27 (#5856). Programs, a program's page, Skills Testing and
Course Library drop the officer-only crumb through Training Administration; the
officer-only pages (Cohorts, Log Shift Report, Skills Templates, Approval,
Compliance Settings) keep it. The waiver pages sit in the page column. A
missing cohort, knowledge-test attempt, skill-test result or skills test keeps
the Training header instead of a bare message. The skills test runner stays
full-screen, with an `sr-only` heading on each screen.

**App review B18 pass 8** (#4976; `docs/app-review/training.md`):

- **Certification alerts** take a per-department `cert_alert_run` lock, so a
  manual run during the daily one no longer sends every notice twice (TR2-28).
  A progress page opened during the weekly sweep no longer expires or resets
  an enrollment twice (TR2-29).
- **Editing a pending self-report** re-checks **Max hours per submission** and
  the allowed types (TR2-30). Drafts are still unchecked until submitted.
- **The per-member training report** grades as the profile card does: no
  catch-up or no-session-held requirement listed as pending (TR2-31).
  _(2026-12-15, #5290)_ An exempt member is graded there and a former member
  is graded through their last day of service, as on the card (below).
- **A period day the month lacks** (June 31) is refused on requirement create
  and update, on **Period start** / **Period end** (TR2-32).
- **Review queue:** **Edit Training Record** fills from the stored record; an
  emptied **Hours Completed** is refused, not saved as 0; override **Hours** of
  0 are refused, and overrides go with approvals only (TR2-38 to TR2-42).
- **Load failures:** `useLoadData` reports errors and drops stale responses;
  Training Programs, External Training (and its mappings dialog), the record
  **Files** dialog, the member's programs on a submission, and the Program
  Management tabs show _"…could not be loaded"_ with **Try again**. **Upload
  certificate** is not offered on a voided record (TR2-43 to TR2-50).
- **Flagged for the owner** (`docs/KNOWN_LIMITATIONS.md`): TR2-33 (Shift
  Compliance and training rolling windows start on different days), TR2-34
  (reversing an approval commits partway), TR2-35 (a broken tier setting is
  now logged and named on the report, 2026-12-22).

**App review B22 pass 8** (#4981; `docs/app-review/compliance-skills.md`):

- **Release** under the default "as soon as the examiner submits" no longer
  re-sends the result notice that Complete or Validate already sent; it
  notifies only when it makes a hidden result readable (CS8-1).
- **Tests This Month** counts from the department's midnight on the 1st, not
  the UTC month (CS8-2).
- Two simultaneous grants of the same named viewer answer with the one grant
  instead of a 500 (CS8-3).
- **Start Skill Test**, the member's own result, opening a test and **Report
  History** show a failed load with **Try again** instead of "No published
  templates found", "isn't one of yours" or "No reports generated yet"; four
  compliance officer dashboard sections gain **Try again** (CS8-F1 to F5).
- **Built 2026-12-22** (CS8-5): a **Quarterly** auto report covers the whole
  quarter, and a missed report is caught up later that month (CS6-8).

---

## Compliance and skills testing, 2026-12-01

**Excused for the whole period** (#4856, owner decision 2026-12-01). When
waivers and leave excuse every month of an hours, shifts, calls or evaluation
requirement's period, or every held session of a session-attendance
requirement (`tally.charged == 0`), the grader returns `completed` with
`RequirementEvaluation.excused = True`. It counts as met in the percentage
and standing, but no screen shows it as met:

| Where              | Reads                                                                                |
| ------------------ | ------------------------------------------------------------------------------------ |
| My Training's card | "Excused for the whole period", footer **Excused**, grey clock, no progress bar      |
| Compliance Matrix  | `CellTone.EXCUSED`, neutral pill, "Excused for the whole period", legend **Excused** |
| Printed matrix     | `Exc`, listed in the key under the table                                             |

On 2026-11-30 the same case was `not_applicable` ("Not applicable: excused for
the whole period", "Nothing owed for this period", legend **Not graded**); a
session requirement with every session excused read **Complete**. A session
requirement with nothing held is still `not_applicable`, and its legend entry
is now **No sessions yet**. The API adds `excused` to the matrix cell
(`RequirementStatusItem`) and to the requirement detail.

**App review B22 pass 7** (#4852; `docs/app-review/compliance-skills.md`):

- **Load failures are no longer empty lists.** Skills Test Records (and its
  Needs Validation queue), Skills Test Templates, the member's Available Tests
  and My Results, Skill Evaluations, the Practical Skills setting and Monthly
  Status show the error with **Try again** (`LoadFailedNotice`). The skills
  store sequences its list loads and clears the rows on failure
  (`templatesError`, `testsError`). The compliance configuration page withholds
  the Thresholds, Profiles and Auto Reports tabs behind _"Failed to load
  compliance configuration"_; the annual report keeps its year picker above
  _"Failed to load annual compliance report"_.
- **Double taps guarded:** Release on a records row, Duplicate, Retake, and
  Send in the stored-report Email dialog. Release is hidden on a result still
  awaiting acceptance.
- **Skills-test routes lock the row** for save, release and cancel. Return
  clears `released_at` / `released_by` (CS7-4). The
  emailed scorecard matches results as the scorecard does; a duplicate's name
  is trimmed to fit "(Copy)"; a racing offline create answers as a replay.
- **Admin hours in the compliance officer's reports** use the department's
  day with a half-open end, as `admin_hours_service` does, not UTC.
- "Email this report to…" sends only to the addresses typed _(2026-12-22,
  CS7-10)_; it used to add `report_email_recipients`.

---

## Training, compliance and waivers, 2026-11-23

<!-- video: 8cg-excuse-whole-series-vertical.mp4 -->

> **Short:** [One Tap Excuses the Whole Series](https://www.youtube.com/shorts/BHq1I30h2U4)

<!-- /video -->

<!-- video: 8ex-copying-decisions-to-positions-vertical.mp4 -->

> **Short:** [Copy Waiver Decisions to Your Captains](https://www.youtube.com/shorts/kMttsIsCe4s)

<!-- /video -->

<!-- video: 19-events-15-waivers.mp4 -->
<!-- /video -->

Officer guide: [Training & Certification](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md).

**Training setup forms follow "save with an error"** (#4609, #4604, #4605;
owner rule 2026-11-05, `docs/FORMS_REVIEW_2026-11-05.md`). `FormField` +
`ErrorSummary` + `useFieldErrors`, schema `maxLength` with counters,
`<form noValidate>` and `useDiscardGuard` on: the requirement editor
(`RequirementModal`, also Programs' Requirements tab), the skill template
builder, Add/Edit Course, Add/Edit Provider, Record Crew Training and the four
Enhancements create dialogs (one `createUnlessFlagged` helper). Creates save
nothing until every field is fixed; edits go through `saveExceptRefused` and
stay open with "… saved, except _field_". Specifics:

- `RequirementModal`: a refused target leaves out the type **and** every
  type-dependent key together; grandfathering cutoff and catch-up deadline
  travel as a pair; a **new members only** save makes a copy, so it is whole or
  nothing. Callers' `onSave` gains an optional fourth argument,
  `{ keepOpen: true }`, for a partial save; a failed save now rejects to the
  editor instead of being toasted by the page.
  `EvaluationRequirementFields` and `CourseLibraryPicker` take an optional
  `error`.
- Skill template builder: the sheet is replaced whole on update, so it is left
  out while any section or criterion is flagged; client-only sheet rules still
  hold it back on Save as well as Publish (making them Publish-only is an open
  owner question). A 422 on `sections.N.criteria.M.*` lands on the sheet, not
  the name.
- Add Provider keeps client-side requirements the schema does not have (API
  address, key, Target Solutions secret, a full http(s) URL). **Bug fixed:** an
  edited provider's cleared description is sent as `null` (`blankToNull`); it
  used to be omitted and kept.
- Record Crew Training flags every problem at once and asks on reload
  (`useUnsavedChanges`). Enhancements keep `Number(x) || undefined` for the
  renewal window and grace period, so a blank box still takes the server
  default.
- Not converted: the training-waiver create form on Members › Waivers
  (`WaiverManagementPage.tsx`); the Training Waivers tab is a read-only list.

**Training dashboard cards** (#4595). The officer dashboard's Upcoming
Expirations rows show `formatCalendarDate(expiration_date) · Nd`; Recent
Completions and Requirements Status format their dates the same way
(`Ongoing` with no due date). `/training/dashboard-summary`'s
`compliance_percentage` is now `OrgComplianceTally(...).pct` (one decimal, the
Admin hub's figure) (#4606).

**Screens report what the shared grader decided** (#4606, pitfall 29; defaults
in `docs/KNOWN_LIMITATIONS.md`, "Compliance Consistency — Defaults Taken"):

- **Former members are graded through their last day of service**
  _(2026-12-15, #5290; before, not graded at all)_.
  `training_compliance.is_current_member` (`ACTIVE_ACCOUNT_STATUSES`, not
  deleted) runs before the exemption. For a member who is not current,
  `MemberServiceHistoryService.last_day_of_service_for` (the last service
  period's end, else the status change) is the grading date, and
  `credit_through` drops records, shifts, evaluations and tests after it. The
  profile card returns `compliance_status: "not_current_member"`, label "Not a
  Current Member", with real met/total and `ComplianceSummary.graded_as_of`;
  the officer member view adds `standing` / `standing_label` (null for a
  current member) and lists the requirements as of that date (`as_of`).
  `suspended` counts as not current (a member on a leave is still active, since
  2026-12-29), as on the matrix, which with
  the dashboard still lists current members only. Period reports list a
  member who left during the period, "(former member)", counted through that
  day (`period_roster.members_during`); department figures count the members
  serving at the period's end, or today for a running period.
- **Exempt members are graded and labelled** _(2026-12-15, #5290)_.
  `compliance_exempt` no longer blanks the card: it returns real met/total
  with `compliance_status: "exempt"`, label "Exempt", `is_exempt: true`. The
  matrix reports standing `exempt` and lists them in an **Exempt** group;
  they are left out of the tracked count, the requirement rollups, the
  behind-only filter, the print summary's **Total Members**, and every
  department figure (averages, percentages, at-risk counts).
- **A matrix cell counts as met only on `completed`** _(2026-12-15)_:
  `MET_STATUSES` in `complianceMatrixModel.ts` dropped `verified`, a
  training-program status the grader never sends, so a cell is met only when
  its value reaches the target.
- **Shift Compliance HOURS rows** go through the shared grader with a new
  optional `credited_hours` (`CreditedHours`) input in place of training
  records: finalized attendance, counted external shifts
  (`ExternalShiftHoursService.counted_minutes_by_user_and_date`) and approved
  pre-shift work on finalized shifts, loaded by
  `SchedulingService._credited_shift_hours`. Window, freshness, waiver
  proration, cut-off and catch-up are the grader's. The report's own
  rolling-only, leave-only proration is gone.
- **`monthly_pace`** weights each month by `1 - waived_share`;
  `RequirementMonthlyHours` uses the same weighting for its shift and call
  fallback and its "N months not excused" text (now one decimal).
- **API rename:** the annual and monthly compliance reports'
  `record_completeness.records_with_certification` is now
  `records_with_course_name` (what it always counted). No screen reads it; a
  JSON/API reader must switch. Reports stored before the change keep the old
  key.

**Admin-hours targets follow the grading profile** (#4612, owner decision
2026-11-23). `matching_profiles` returns every active matching profile in
resolution order; `_find_matching_profile` is its first entry, and
`admin_hours_profile` returns that profile when it sets admin hours, otherwise
the first matching profile that does. `admin_hours_service.get_user_hours_compliance`
uses it instead of its own matching loop, which ignored grading's "junior"
option. See [Compliance Configuration](Compliance-Configuration).

**A rolling requirement's second lapse is notified** (#4614, owner decision
2026-11-23; migration `07abf8e6553b`). New table
`rolling_requirement_last_met` (`RollingRequirementLastMet`: one row per member
and requirement, `last_met_on` as the department's local date, unique on
`(user_id, requirement_id)`, CASCADE FKs). `_record_rolling_met` advances it
daily for every graded member meeting a rolling requirement; `_unmet_key` keys
a rolling requirement `id|met:<date>`, so each lapse is one key. A member with
no recorded date keeps the bare-id key, so nobody already told is re-emailed by
the upgrade. Rolling requirements still get no deadline reminder.

**Corrections reopen a completed program requirement** (#4621, owner decision
2026-11-23; migration `bfb747c095c3` adds the `program_requirement_reopened`
email type). `TrainingProgramService._reopen_if_below_target` moves a
COMPLETED row whose figure a correction (shift report edit, session
re-finalize, voided credit) took below target back to IN_PROGRESS and clears
`completed_at`; VERIFIED/WAIVED rows and targetless types are untouched, and
the restate path keeps the original `completed_at` when the corrected figure
stays at or above target. `keep_enrollment_completion` / `keep_completed`
stop those correction paths reopening a completed enrollment. The officers are
told by `program_requirement_reopen.py` (bell always; email per template
switch and the officer's duty-email setting).

**Training waivers** (#4598, #4608, #4619, #4645; owner decisions 2026-11-23):

- **A series goes in one submission** _(2026-12-11, #5146)_. Declining a
  recurring session's whole series sends every request together through
  `POST /training/waivers/requests/series` (or `/meetings/waiver-requests/series`):
  every request is made or none is, and the form says none was sent. Each
  decider gets one notice and one email for the series, listing the dates,
  with one **Review requests** button; each request is still decided on its
  own, and the notice clears when none is pending.

- **One self-grant check.** `is_own_grant` in `app/utils/separation_of_duties.py`
  is used by waiver create and edit, leave create and edit, and the Chief's
  override. The Waivers page warns as soon as the officer picks themselves,
  links to Leave Requests and disables **Create Waiver**, and offers no Edit
  on the officer's own leave. No exception for a lone Chief.
- **`GET …/waivers/requests/policy`** returns the routing fields (approver and
  CC position ids, `chief_alternate_user_id`) only to the manage permission's
  holder; everyone else gets `AttendanceWaiverMemberPolicy`.
- **Reconfirm** a moved session runs the same `_not_counted_refusal` as a new
  request (training exemption, requirement link, meeting on-leave).
- **Queue paging.** Both list routes take `state=pending|decided`, applied in
  `list_for_decider`, with `total` for that list only; the queue page loads
  and pages each list 50 at a time (`status=` is unchanged).
- **Cancel or delete gives an approval back.** `void_pending_for_events` voids
  pending **and approved** requests (denied too since 2026-11-30, #4833), clears
  `reconfirm_requested_at`, takes a meeting waiver off the minutes, adds a
  sentence to the member's notice and records `previous_status` on the void
  audit entry. A second run finds nothing to void.
- **Held corrections keep an approval.** `_correction_keeps_decision`: when the
  session had started before the edit, or the new start keeps the local date,
  an approved request only updates its title, start and date snapshots. A
  pending request still reopens on any move. _(2026-11-30, #4833)_ A denial
  is kept the same way; otherwise it is voided (`_supersede_denial`). A
  postponement (`postponed=True` from `postpone_event`) is never a correction.
- **Removing a document.** `DELETE /training/waivers/requests/{id}/attachments/{attachment_id}`:
  submitter only, pending only, never the last document under a required
  policy, 200 with the current request for an id already gone; the file is
  deleted after commit through `member_files.remove_unreferenced_files`. The
  request response gains a server-decided `can_remove_attachment`.
- **Viewing a document.** `waiverAttachmentService.fetchAttachment` fetches
  through the audited download route; JPEG/PNG open in a `Modal` from a
  `blob:` URL revoked on close, a PDF in a tab opened inside the click
  (`opener` cleared, closed again on failure), because the CSP has no
  `frame-src blob:`. A HEIC stored before 2026-11-26 gets no View.
- **HEIC stored as JPEG** _(owner decision 2026-11-26)_. `_as_stored` in
  `attendance_waiver_attachments.py` malware-scans the member's
  `image/heic` / `image/heif` original, then `heic_to_jpeg` decodes it with
  `pillow-heif` (the maintainer's PyPI wheels, GPLv2 as a whole because they
  bundle the x265 encoder; owner decision 2026-12-02, replacing `pi-heif`)
  in a child process, `heic_decode_worker.py` under `python -I`: a crafted
  file was shown to segfault the earlier decoder, and libheif and libde265
  still parse hostile bytes. `store_bytes` then checks, scans and
  records the JPEG under `STORED_FILE_RULES`, which do not admit HEIC. No
  EXIF or XMP is written; every failure in the child is a 400 (a missing
  decoder a 503); a 25 MP cap applies before decode, on the larger of the
  size libheif reports and the coded size any `clap` crop is taken from (a
  file with no `ispe`, so no declared size, is refused as unreadable); one conversion at a time per
  uvicorn worker, not per container (KNOWN_LIMITATIONS CI2-5), a 15-second
  wait for the slot (then a 503 with `Retry-After`), a
  10-second timeout, no core dumps, and the child runs in the temp
  directory. Native installs need `OOMPolicy=continue` on the backend unit.
  Files stored earlier would stay as filed; none exist, since no installation
  predates the conversion (owner decision 2026-11-30). The bundled libheif
  must be 1.23.2 or later (CVE-2026-84383), which a test asserts; libheif
  and libde265 fixes arrive with each `pillow-heif` release, offered by
  Dependabot (KNOWN_LIMITATIONS, the HEIC entry).
- **JPEG and PNG stored without metadata** _(owner decision 2026-11-26)_.
  `_as_stored` malware-scans the member's original JPEG or PNG, then
  `strip_photo_metadata` (`app/utils/photo_metadata.py`) rewrites it from its
  own segments or chunks: EXIF, XMP, IPTC, COM, thumbnails, MPF data and
  anything after EOI or IEND go; ICC, APP14 Adobe and the PNG display chunks
  stay, and an orientation other than 1 is written back as a minimal EXIF.
  The scan data is copied byte for byte, so nothing is re-compressed.
  `store_bytes` then checks and scans the stripped bytes. A file that cannot
  be walked is a 400, and so is JPEG-LS, a JPEG of more than 4,096 markers
  or a PNG of more than 16,384 chunks. The strip runs through
  `asyncio.to_thread`, crosses scans and fill bytes with compiled regular
  expressions, and joins its output once from views of the upload. Pure
  Python, no dependency. Files stored earlier, and
  PDFs, stay as filed. The waiver path refuses WebP and GIF as types not
  allowed. Every other member upload path, the self-report and record
  attachments included, strips JPEG and PNG the same way since 2026-12-02,
  WebP and GIF since 2026-12-09 where its allowlist takes them, and converts
  HEIC to a metadata-free `.jpg` since 2026-12-09
  ([Security & Privacy](Security-Privacy), "Photo Location Metadata").

**Waiver requests, 2026-11-30** (#4829 defect fixes; #4833 owner decisions):

- **Denials.** `deny()` requires a note in the service (400 without one,
  through the API or an email link). The member's decision email puts
  "Shown on the request page after you sign in" (or "None") in the note's
  place; a meeting decision email is `TRAINING_RECORD_CHANGES`, like
  training's.
- **The cap counts an approval only while it excuses something**
  (`_still_excuses`): not once its event is gone or cancelled, the member is
  exempt, or the session no longer counts for them.
- **Reversal copies.** `_ReversalCopies` sends the CC holders an in-app notice
  when an approval is voided by a cancel or delete, or reopened by a move;
  only the member is left out. Pending and denied requests are not copied.
- **Training on leave.** Eligibility returns `on_leave` and `leave_notice`
  (leave, or a training waiver covering every counting requirement; names
  the cap when there is one). The member may still ask; no decline reminder
  is sent.
- **Overdue requests.** `_refuse_if_overdue` refuses approve, deny, ask,
  answer and confirm once `expires_at_for` passes, before the hourly sweep
  marks the request expired.
- **Eligibility follows grading.** `session_counts_for`
  (`training_compliance.py`) drops sessions before the member joined and
  outside the requirement's window, for both.
- **Officer-granted waivers** (`training_waivers.py`): `waiver_type` is an
  enum read in any case (anything else 422, no longer stored as "other"); an
  empty `requirement_ids` is refused (omit it for all); an edit that leaves
  the end before the start is a 400. Leave-linked waivers now write the
  `training_waiver_*` audit entries, and void and reschedule audit entries
  carry the department.
- **Settings.** The Session Waivers panel shows "Loading positions…" until
  the positions arrive, so a save in that moment cannot clear **Who decides**
  or **Copy decisions to**.

**Officer-granted waivers, 2026-11-30** (#4850; owner decisions 2026-11-30):

- **The member is told.** Create, PATCH and DELETE on `/training/waivers`
  queue `training_waiver_notices.send_training_waiver_notice` after the
  commit: an in-app notice (category `training_waiver_update`) titled
  "Training waiver granted / changed / ended" and an email headed "Training
  Waiver" with a **View My Training** button, under the required
  `TRAINING_RECORD_CHANGES` kind. It names the officer, the dates and the
  requirements ("all of your training requirements" when none were picked;
  "training requirements that have since been removed" when every named one
  was deleted), never the reason or the waiver type. `notice_kind` compares
  start, end, requirements and active before and after, so a repeat or a
  reason-only edit sends nothing; an officer's own waiver is not notified.
- **A leave's waiver is read-only.** PATCH and DELETE answer **409** "This
  waiver follows a leave of absence. Change or end the leave instead." for a
  waiver a leave's `linked_training_waiver_id` names. The Waivers page shows
  it under its leave and offers no separate control.
- **Waivers page without training access.** Without `training.manage` the
  page says "Training waivers are not listed: viewing them needs the Manage
  training permission. Leaves of absence are shown."; any other failure
  except the module being off (`LB-ORG-002`) reads "Training waivers could
  not be loaded. Refresh the page to try again." Leaves still load.
- **Reads are audited.** `GET /training/waivers` writes
  `training_waivers_listed` (waiver ids) when any listed waiver is another
  member's; the decider list and detail of both waiver-request workflows
  write `attendance_waiver_requests_read` (request ids). A member's own
  request, and a decision's response, are not logged.
- The whole-period excusal this PR added as `not_applicable` was replaced by
  **Excused** on 2026-12-01 (#4856; see
  [Compliance and skills testing, 2026-12-01](#compliance-and-skills-testing-2026-12-01)).

## Former members in pickers _(2026-11-19, #4380, #4432)_

`GET /users` returns every account, including the archived, deceased and dropped
members a roster import brings in. The training pickers that
listed them all now offer current members only (`isActiveAccount`: active or
probationary): cohort roster, add instructor qualification, manual shift
report crew, training session lead instructor (a course's named instructor
pre-fills only when it matches a current member) and the external-provider
user mapping. A value already saved that names someone who has left stays in
the select, marked "(former member)" (the mapping shows the stored name), so
saving does not swap it out.

The write paths behind them refuse a **newly chosen** former member with a 400
"Only current members can be chosen as …" (`assert_current_members` in
`app/utils/org_scoping.py`, which lets the record's stored ids through via
`keep` and gives the same message for a former, deleted or other-org id):
instructor qualification create, `POST /training/shift-reports/batch` with no
linked shift, and the lead instructor on training-event create/edit and
`POST /training/sessions` / `/recurring`. Cohort generation skips a former
member with a warning that names them ("Pat Smith is no longer a current member, so they were not added.")
A batch linked to a scheduled shift and cohorts generated from class templates
are not checked, because a member who worked the shift or was named on the
template may have left since.

## Phones and fixes, 2026-11-19 – 20

- **Tables reflow to cards** (#4413): My Training's recent, self-reported and
  History tables, the historical import preview and Member Training Status
  use `rwd-table-wide` (cards on a tablet with the side navigation open too);
  Expiring Certifications and the annual report's requirement analysis use
  `rwd-table-narrow`. Held by `e2e/table-fit-training-phone.spec.ts`.
- **Reordering a program's requirements** (#4390) answered 500 after the new
  order had committed (the response lazy-loaded each link's requirement on the
  async session). The service now eager-loads it.
- **Headline Metrics settings** (#4426) no longer jump on a slow load: the
  placeholder and loaded screen are keyed separately, so React replaces one
  with the other instead of morphing it (a 0.35 layout shift on a phone).

## Grading, stats and the training screens, 2026-11-27 (#4748)

- **An impossible period day no longer fails every grade.** A requirement
  with a period of "March 1 to June 31", or an unset end day on a
  November–February window in a leap year, raised in
  `_get_custom_annual_window`, and the matrix, the dashboard tally, My
  Training, the profile card and the notices answered 500 for the whole
  department. `_clamped_date` now holds each day to its month's length in its
  own year. Since 2026-12-08 the schemas also refuse a day the month never has
  (TR2-32).
- **Member stats read a certificate as in force on its expiration day**
  (`TrainingService` user stats: active `>= today`, expired `< today`), as the
  grader does.
- **Requirements page.** A failed load shows the error with **Retry** instead
  of **No Requirements Found**. **Duplicate** now copies
  `required_attendance_pct` and `allows_chief_override`, so a
  session-attendance requirement can be duplicated, and runs the overlap
  warning for the copy.
- **Member Training History.** The **Expired** and **Expiring Soon** tiles
  and filters count only completed, unvoided records.
- **Submit Training.** Saving a draft again after editing it re-seeds the
  form from the server's saved copy, so the edit is not put back; leaving an
  edit (Update, Cancel, or deleting that submission) empties the form, so the
  next Submit does not file a second copy.
- **Member Visibility Settings.** A refused save now says why.
- **Leave proration has no one-month floor** _(2026-12-22, TR2-5)_: a period
  excused for all but part of a month owes only that part, and a fully
  excused period counts as met.
- **Built 2026-12-22** (TR2-6, TR2-7, TR2-9; owner decisions 2026-12-15): the
  tier's "Exempt from training requirements" applies everywhere members are
  graded (`TierExemptions` in `training_compliance.py`); a self-report any
  active requirement would credit goes to review even under auto-approve; My
  Training shows the newest certificate per course and the server leaves voided
  records out.
- **An officer's own records need a second officer** _(2026-12-22, TR2-8)_:
  creating, importing or editing one's own training record is refused,
  qualifications included. In a group entry or an import, the officer's own rows
  are left out and named. Voiding one's own record is still allowed.

## Certification expiry on the matrix, its CSV and printout _(2026-11-23)_

Since #4585, a certification requirement (`requirement_type ==
'certification'`, `isCertificationRequirement` in
`pages/training/complianceMatrixModel.ts`) is read by state and expiry date, in the words My Training's requirement card
already uses:

| Tone              | Progress label | Date label                                           |
| ----------------- | -------------- | ---------------------------------------------------- |
| met / due soon    | `On file`      | `(Expires Mar 14, 2027)`, or `Completed …` with none |
| lapsed            | `Expired`      | `(Mar 14, 2026)`                                     |
| missing           | `Not recorded` | none; the frequency window is no longer printed      |
| catch-up, not yet | unchanged      | unchanged (`Due by …`, `No sessions held yet`)       |

Every other requirement type keeps its labels (an untyped missing requirement
still reads "Nothing recorded"). The CSV export adds one `<requirement name>
expiry` column per certification requirement in view, holding the expiry as
`YYYY-MM-DD`, `No expiry`, `Not recorded`, or blank where the requirement does
not apply (`certificationExpiryText`); the columns follow the class switch. The
print page adds the short expiry under the mark (see
[Compliance Matrix Print Page](#compliance-matrix-print-page)). Frontend only:
the API already sent `expiry_date`. Held by
`e2e/training-matrix-certification.spec.ts` at 390px and 1280px.

## No self-granted training waiver _(2026-11-22, #4560)_

Owner decision 2026-11-22, closing what ADV2-9 left open (a leave for oneself
was already refused). `POST /training/waivers` answers **400** when `user_id`
is the caller, and `PATCH /training/waivers/{id}` answers **403** on the
caller's own waiver, so it cannot be extended, widened or re-enabled by its
member. Both carry "You cannot grant or change your own training waiver. Ask
another training officer, or submit a leave request.", which the Waivers page
shows as it is. `DELETE` (deactivate) on one's own waiver stays open: it excuses
nothing. This mirrors `MemberLeaveService.create_leave` and
`RequirementOverrideService.grant`. A Chief who is the department's only
`training.manage` holder can no longer excuse their own training; see
`docs/KNOWN_LIMITATIONS.md`, "Separation of Duties". Tests:
`tests/test_training_waiver_self_grant.py`. The same PR added the no-op merge
revision `561a3e9f4165`, joining two heads that both landed that day.

## Compliance, member files and templates, 2026-11-20 – 21

<!-- video: 8fm-reading-a-requirement-card-vertical.mp4 -->

> **Short:** [Reading a Requirement Card](https://www.youtube.com/shorts/KQLBxYvdZ_o)

<!-- /video -->

**Monthly average on hours requirements** (#4454, owner decision 2026-11-20).
`training_compliance.monthly_pace` is the one definition: `average` is the
hours in the months nothing excused over the number of those months (hours
earned on leave stay in the total but not in the average; `None` when every
month so far was excused), and `needed` is the unadjusted `required_hours`
over `total_months_in_period` of the whole window (72 over 12 is 6). Both
evaluators report it, `monthly_average` / `monthly_needed` on My Training's
requirement detail (`TrainingService.evaluate_requirement_detail`) and on each
`GET /training/compliance-matrix` cell (measured through
`min(window_end, today)`), so the two screens print one figure (pitfall 29).
`RequirementDetailCard` and the matrix detail lead with "6.9/6 hrs/mo avg"
(`utils/requirementPace.ts`, which only formats, with an `sr-only` spoken
form) and put the total beneath it. **The status is still graded on the
total.** `RequirementMonthlyHours` prints the server's figure for hours; shifts
and calls still average client-side.

**The officer views grade through profiles** (#4460 via #4456, owner decision
2026-11-20). The member period-status roster, competency matrix (retired
2026-11-21, #4540), compliance CSV/PDF cells, compliance forecast and Scheduling's Shift Compliance report
resolve each member through `ComplianceGrading.for_member`, with one config
load per request. The roster classifies with the profile's thresholds; the
others have no member standing, so the profile only narrows cells (a
requirement outside it reads `not_applicable` / N/A, or the member is not
listed). The forecast gains `current_standing`; its 30/60/90 projections
stayed plain percentages until #4485 gave them standings too (below). The exports and forecast take the department's
`include_current_month` instead of a hard-coded `True`. The profile card's
colour is the matrix standing too (see [Compliance](Module-Compliance)).

**Profile ties and optional requirements** (#4480, owner decisions
2026-11-21). `app/utils/compliance_profiles.py` defines the one order: higher
`priority`, then older `created_at`, then smaller id. `_find_matching_profile`,
`ComplianceGrading.from_config`, the admin-hours lookup and
`ComplianceConfigResponse.profiles` use it; a tie used to go to whichever row
MySQL returned first. `MemberGrading` gains `optional_requirements` beside
`requirements`, so nothing that reads `.requirements` can count one. My
Training and the officer's member view return them as
`optional_requirements_detail`, drawn by `OptionalRequirementsGroup` with an
**Optional** badge and no overdue state. A profile whose
`required_requirement_ids` is null grades everything except its optional ids;
create and update store an id sent in both lists as required only. The editor
makes the two lists exclusive, keeps a null required list null across an
unrelated save (it used to send `[]`, switching the profile to grading
nothing) and warns, without refusing, when another active profile shares the
priority.

**Every-2-years certificate lapse** (#4488).
`training_compliance.lapsed_biannual_certificate(req, counted, as_of)` is the
one rule for a BIANNUAL hours or courses requirement: the certificate expiring
last among the records the requirement's own branch counts in its window, if
it expired before `as_of`, makes the requirement `expired`. The grader,
`evaluate_requirement_detail` and `check_requirement_progress` all call it.
My Training used to read every completed record of the training type, in or
out of the window, for hours, and had no check for courses.

**Certification card states** (#4488). A `certification` requirement's detail
gains `expiry_date` (the graded certificate's expiration date, null when none
is on file or it never expires). The card reads **On file** (Expires …),
**Expired** (…) or **Not recorded** instead of 1/1 or 0/1, and a missing
certificate's warning says no certification is on file rather than calling it
expired.

**Compliance exports grade like the matrix** (#4477); see
[Member & Officer Exports](#member--officer-exports).

**Rolling requirements in the member compliance emails** (#4482).
`compliance_member_notices` read a rolling requirement's `window_end` (the
grading day) as its deadline and as part of the notice key, so both emails
went out daily. A rolling requirement (`get_rolling_period_months`) now has no
deadline (a catch-up deadline still counts) and its notice key is the
requirement id alone. `_already_noticed` treats a pre-upgrade
`id|window_end` log key for the same id as sent, so the first run after the
upgrade does not re-notify. The known cost this left (a member who met it and
later fell short again was never told again) was closed on 2026-11-23 (#4614):
see [Training, compliance and waivers, 2026-11-23](#training-compliance-and-waivers-2026-11-23).

**Course Links under concurrency** (#4479). `_apply` reads the unlinked
records with a locking read and re-reads and locks them just before each
UPDATE, so only the records it changed are updated, counted and given undo
rows; a link that changed nothing is not recorded. A deadlock or lock-wait
timeout between two overlapping links (`CourseLinkBusy`) answers 409
"Another course link was changing these records at the same time. Nothing was
linked; try again." The undo's revert UPDATE re-checks, in its WHERE, that the
record is still on the link's course and untouched since the link
(`EDIT_TOLERANCE`); every record it skips is counted as kept.

**Training templates keep the session's training details** (#4459, migration
`56377b666eb3`). A Training event template carries
`event_templates.training_details`: course (library, one-off name and code,
or none), training type, credit hours and their source, lead instructor and
certification settings, and since 2026-11-23 the category, program and phase,
requirement link, Counts toward attendance and completion settings (ids
checked in-org on save). Picking the template on Training Administration's
**Create Session** or Events' **Create Event** fills **Training Info**;
`reconcileTemplateTraining` falls back to No course yet for a course no longer
in the library, clears an instructor who is no longer a current member, and
drops a link no longer active, each with a note. Editing is in **Events → Event Templates** (the editor's
**Training Details** section); **Save as Template** on a Training event saves
its session's details. See [Events](Module-Events).

**Member files** (#4458, #4483, #4476):

- **Request bodies refuse `attachments`.** `TrainingRecordCreate`,
  `TrainingRecordUpdate`, `TrainingSubmissionCreate` and
  `TrainingSubmissionUpdate` answer 422 at `body.attachments` for any value,
  `null` and `[]` included ("attachments cannot be set here; add a file by
  uploading it to …"). The upload routes and the approval copy are the only
  writers. A stored entry carries a `file_path` no client sees, so a body
  could only replace it with bare names, orphaning the files and letting a
  fake name satisfy the required-evidence setting. Migration `0c22a95b94b8`
  settled the bare strings already stored as `{"file_name": s}`.
- **Stable entry ids.** Every entry carries `id = str(uuid4())`
  (`app/utils/training_attachments.py` is the write-side authority; the
  approval copy keeps the submission entry's id). The submission removal and
  both download routes take an id or a legacy index; a removal naming an
  absent id is a 204 no-op, and a legacy index takes `?expected_id=` and
  answers 409 when the list has moved. Migration `7d6769fca85c` stamps the
  stored entries.
- **Shared certificates are kept.** Removing a submission attachment or
  deleting a submission goes through `member_files.remove_unreferenced_files`
  after the commit, so a file a voided record (left by `reverse_approval`) or
  any other collected row still names is kept.
  `tests/test_file_reference_coverage_ratchet.py` ties every file-path column
  to `upload_relocation.collect_references` or a commented allowlist.
- **Locks.** `get_submission(for_update=True)` is taken by review, submit,
  update, delete, reverse-approval and attachment removal; review and submit
  lock the member's `users` row `FOR SHARE` first (member, submission,
  records: the order anonymisation and the permanent delete take). The
  approval commits once, with its record. Uploads store outside the lock,
  then re-read the row locked and check again; a refused upload deletes its
  stored file. Retention locks the records it rewrites.
- **An upload to a voided record** is a 400 ("A voided training record can't
  take new attachments").
- **Retention counts auto-approved submissions from `submitted_at`**
  (`coalesce(reviewed_at, submitted_at)`); `reviewed_at` is written only by an
  officer's review, so an auto-approved submission's files were never deleted.
- Still open (`docs/KNOWN_LIMITATIONS.md`): a certificate kept for a voided
  record is outside the retention sweep, and file names on path-less entries
  survive anonymisation. (A record's own file gained a removal route in
  #4502, below.)

**My Training, requirement progress and the matrix screen take the grader's
answer** (#4493). `TrainingService.evaluate_requirement_detail` (My Training,
the officer's member view, and through it the exports and forecast) takes met
and expired from `training_compliance`'s shared grader;
`check_requirement_progress` (requirement progress, the user training report,
the MCP progress tool) is projected from that detail, follows
`include_current_month`, and its batch preload now carries the columns
certification and category matching read. Visible: a certification never held
reads not met (not "Expired — Renew ASAP"); an hours requirement with a zero
target is not met by one logged hour; a BIANNUAL courses requirement whose
newest counted certificate lapsed reads expired; with the current month
excluded, `days_until_due` counts from the real day, so a due date already
passed this month reads overdue. `complianceMatrixModel.toneOf` no longer
demotes a cell the backend graded met because its `expiry` has passed: on an
hours or courses cell that date is the latest counted record's and never
lapses the requirement; a lapse arrives as `expired`. Tests:
`test_requirement_detail_agrees_with_grader.py`,
`test_my_training_agrees_with_matrix.py`.

**Forecast standings and averages** (#4485, #4517, #4525). `GET
/training/reports/compliance-forecast` now returns `{members, averages}` (was a
bare list). Each member carries `forecast_30_standing` / `_60_` / `_90_`,
classified by the member's own grading as `current_standing` is. The four
averages are `ComplianceGrading.classify_average`: the mean over graded members,
rounded to one decimal, classified by the **department's** thresholds; under
`all_required` an average is compliant only when every graded member is
compliant at that horizon (owner decision 2026-11-21, #4517). Both screens
colour with `STANDING_TEXT_COLORS`; the 80/50 and 80/60 bands are gone. Since
#4525 each projection is `training_compliance.grade_members` run as of
today plus 30, 60 and 90 days on the records already logged, so an ungraded or
superseded certificate costs nothing, while a rolling window shedding hours,
a catch-up period ending and a calendar period rolling over are charged. The
expiring-certifications list stays informational. The member training print
page gained an `--exempt` modifier, so an exempt member prints muted rather
than in the at-risk amber. Tests: `test_compliance_forecast_horizons.py`,
`TestClassifyAverage` / `TestProjectedStanding`.

**`GET /training/competency-matrix` retired** (#4540, owner decision
2026-11-21). No screen or MCP tool called it. The route and
`CompetencyMatrixService` are deleted and the path answers 404
(`test_competency_matrix_endpoint_retired.py`). Use
`GET /training/compliance-matrix` for who meets what. The Competency tab's
heat map (`GET /training/competency/department`) and the per-position
`competency_matrices` are a different feature and unchanged.

**Member files: removal, orphan sweep, delete audit** (#4502, owner decisions
2026-11-21):

- `DELETE /training/records/{id}/attachments/{entry}` (see
  [Attachments](#attachments)): by entry id, a repeat is a 204 no-op, audited
  as `training_record_attachment_removed` with ids only; the file goes through
  `remove_unreferenced_files` after the commit. The record's **Files** dialog
  shows a bin icon where `can_remove` is true.
- `scripts/sweep_orphaned_member_files.py` (`app/services/orphaned_member_files.py`)
  finds files in the self-report, training-record and attendance-waiver areas
  that no row names; dry run by default, counts only, files at least
  `--min-age-days` (30) old, refused while a relocation or remote migration is
  unfinalized, uploads volume only. Usage in
  [`backend/scripts/README.md`](https://github.com/thegspiro/the-logbook/blob/main/backend/scripts/README.md#sweep_orphaned_member_filespy).
- The permanent delete writes `user_hard_deleted` inside its own transaction
  (with `files_queued`) and refuses with a 500 when that row cannot be
  written. The file counts move to a following
  `pending_file_deletions_completed` event linked by
  `user_hard_deleted_audit_id`. See `docs/UPGRADING.md`.

## Cross-Module Connections

| Source                    | Target             | Connection                                                                                                                                         | Mechanism                                                            |
| ------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Events                    | Training           | Finalizing a Training event's attendance writes each attendee's training record                                                                    | `training_session.event_id`, `training_records.source_event_id`      |
| Course Cohorts            | Events             | Generating a cohort creates one Event per syllabus class, in one transaction                                                                       | `course_cohort_classes.event_id` (`SET NULL`)                        |
| Course Cohorts            | Training Sessions  | Each generated event carries a linked session with the class's credit hours and pipeline linkage                                                   | `course_cohort_classes.training_session_id`                          |
| Course Cohorts            | Training Pipelines | The roster is enrolled in the cohort's program; a generated pipeline mirrors the syllabus (phases = sections, one `courses` requirement per class) | `course_cohort_members.enrollment_id`, `training_courses.program_id` |
| Course Cohorts            | Events (RSVP)      | Roster members are RSVP'd to every class so it lands on their calendar; a late joiner gets only the classes still to come                          | `event_rsvps` written at generation / add-member                     |
| Events                    | Training           | RSVP / self-check-in to a session in a phase ahead of the member's current phase → soft override warning                                           | Pipeline phase gate                                                  |
| Training Sessions         | Training Pipelines | Approved session advances its linked requirement (or the program's requirements in the session's category)                                         | `training_session.program_id` / `requirement_id` / `category_id`     |
| Skills Testing            | Training Pipelines | A validated pass on a skills test linked to a requirement completes that pipeline requirement                                                      | Requirement linkage                                                  |
| Knowledge Tests           | Training Pipelines | A finalized attempt records its score on eligible linked `knowledge_test` requirements and a pass can satisfy a milestone                          | `update_requirement_progress`                                        |
| Training                  | Users              | Compliance per member                                                                                                                              | `GET /training/compliance-summary/{user_id}`                         |
| Training                  | Scheduling         | Shift completion reports → Training credit; Shift Compliance grades shift-credited requirements                                                    | `POST /training/shift-reports`, `shift_credited`                     |
| Training                  | Apparatus          | EVOC levels link to the training program that certifies them                                                                                       | `evoc_levels.training_program_id`                                    |
| Locations                 | Training           | Training session location                                                                                                                          | `training_session.location` FK                                       |
| Member Leaves             | Training Waivers   | Auto-create waiver from LOA                                                                                                                        | `leave.exempt_from_training_waiver` → auto-link                      |
| Training                  | Dashboard          | Training compliance metrics, expiring certs                                                                                                        | `GET /dashboard/stats` includes training data                        |
| Training                  | Reports            | Cross-module report generation                                                                                                                     | `POST /reports/generate` with training report types                  |
| Training                  | Notifications      | Submission, approval, cert expiry alerts                                                                                                           | In-app + email notifications                                         |
| Training                  | Multi-Agency       | Joint sessions across organizations                                                                                                                | `POST /training/multi-agency`                                        |
| External learning systems | Training           | xAPI completions become training records                                                                                                           | `POST /training/xapi/statements`, then `POST /training/xapi/process` |
| Training                  | Compliance         | ISO readiness, attestations, annual reports                                                                                                        | `GET /compliance/iso-readiness`                                      |

---

## Permissions

<!-- video: 8ev-finding-the-requests-you-decide-vertical.mp4 -->

> **Short:** [Find the Requests You Decide](https://www.youtube.com/shorts/jLr-pxvZeZs)

<!-- /video -->

| Permission                | Scope                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `training.view`           | View training records, courses, programs (own data); skills-test candidate lookup                                              |
| `training.manage`         | Full training admin: requirements, sessions approval, submissions review, compliance, skills templates and validation, exports |
| `training.view_all`       | View all members' training data (enrollments, cohort rosters, instructor qualifications, multi-agency)                         |
| `training.configure`      | Configure module settings (chiefly member visibility); `PUT /module-config/config` accepts it or `training.manage`             |
| `training.view_analytics` | Department-wide shift report analytics (`officer-analytics?scope=department`)                                                  |

Session creation, finalize and relinking use `events.manage`; reopening uses
`events.reopen_attendance`.

### Skills testing gates

| Action                                                            | Gate                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------- |
| Create / edit / publish / duplicate / delete a template           | `training.manage`                                     |
| Browse / import the skill sheet library                           | `training.manage`                                     |
| Start, score, complete or cancel a test, **practice or official** | Authenticated member                                  |
| Discard a practice attempt                                        | Authenticated member (candidate, examiner or officer) |
| **Validate** an official result (single or bulk)                  | `training.manage`                                     |
| **Return** a submission to its examiner                           | `training.manage`                                     |
| **Void** an official result (the rejection path)                  | `training.manage`                                     |
| **Release** a withheld result                                     | `training.manage`                                     |
| Grant / list / revoke a **named viewer**                          | `training.manage`                                     |
| **Delete** a test record (practice only)                          | `training.manage`                                     |
| Email results                                                     | `training.manage`                                     |
| CSV export                                                        | `training.manage`                                     |
| Look up a candidate by name (`GET /candidates`)                   | `training.view` **or** `training.manage`              |

The React routes match: `/training/skills-testing`, `.../test/new`,
`.../test/:testId` and `.../test/:testId/active` are `<ProtectedRoute>` with no
`requiredPermission`. Per-record read access is enforced by the API, so a member
reaching a test they are not party to gets a **`404`** rather than a route they
should not have been able to open.

---

## Related Documentation

<!-- video: 16-training-06-wrap-up.mp4 -->
<!-- /video -->

- **[Skills Testing Training Guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/09-skills-testing.md)**: Skills testing user guide with realistic NREMT example
- **[Skills Testing Feature Spec](https://github.com/thegspiro/the-logbook/blob/main/docs/SKILLS_TESTING_FEATURE.md)**: Full requirements and data model
- **[Skills Testing Offline Support](https://github.com/thegspiro/the-logbook/blob/main/docs/SKILLS_TESTING_OFFLINE_PLAN.md)**: Design and build record for offline scoring
- **[Training User Guide](https://github.com/thegspiro/the-logbook/blob/main/docs/training/02-training.md)**: End-user training guide
- **[Training Compliance Calculations](https://github.com/thegspiro/the-logbook/blob/main/docs/training-compliance-calculations.md)**: Formula details and edge cases
- **[Training Waivers & LOA](https://github.com/thegspiro/the-logbook/blob/main/backend/app/docs/TRAINING_WAIVERS.md)**: Waiver system documentation
- **[Training Programs](https://github.com/thegspiro/the-logbook/blob/main/docs/TRAINING_PROGRAMS.md)**: Comprehensive training programs guide
- **[Training Integrations](https://github.com/thegspiro/the-logbook/blob/main/docs/training/16-integrations.md)**: External provider setup
