# Training Module - Backend Documentation

## Overview

The Training Module backend provides a comprehensive RESTful API for managing training programs, requirements, enrollments, and progress tracking. It follows a layered architecture with clear separation of concerns.

## Architecture

```
├── models/          # SQLAlchemy ORM models
│   └── training.py  # All training-related models
├── schemas/         # Pydantic request/response schemas
│   ├── training.py
│   └── training_program.py
├── services/        # Business logic layer
│   ├── training_session_service.py
│   ├── training_program_service.py
│   └── training_waiver_service.py
├── api/v1/endpoints/  # API route handlers
│   ├── training.py
│   ├── training_sessions.py
│   └── training_programs.py
└── data/registries/   # Registry seed data
    ├── nfpa_requirements.json
    ├── proboard_requirements.json
    ├── emr_requirements.json
    ├── emt_requirements.json
    ├── aemt_requirements.json
    └── paramedic_requirements.json
```

## Models

The field lists below cover the fields that need explaining, not every column.
The complete, generated list of tables and columns is
[`docs/DATABASE_SCHEMA.md`](../../../docs/DATABASE_SCHEMA.md).

### DueDateType Enum

Defines how training requirement due dates are calculated.

**Values:**

- `calendar_period`: Due by end of a calendar period (e.g., December 31st of each year). Uses `period_start_month` and `period_start_day` to define when the period starts.
- `rolling`: Due X months from last completion. Uses `rolling_period_months` to define the interval.
- `certification_period`: Due when the associated certification expires. Tied to the certification's expiration date.
- `fixed_date`: Due by a specific fixed date. Used for one-time requirements with hard deadlines.

**Example Usage:**

```python
# Annual training due by calendar year end
requirement.due_date_type = DueDateType.CALENDAR_PERIOD
requirement.period_start_month = 1   # January
requirement.period_start_day = 1     # 1st

# CPR recertification every 2 years from last completion
requirement.due_date_type = DueDateType.ROLLING
requirement.rolling_period_months = 24

# Certification-based (expires with cert)
requirement.due_date_type = DueDateType.CERTIFICATION_PERIOD
```

### TrainingCategory

Hierarchical categories for organizing training courses and requirements. Categories allow grouping of related training topics and can be nested for sub-categories.

**Fields:**

- `id`: UUID primary key
- `organization_id`: Organization this category belongs to (FK to organizations)
- `name`: Category name (required, max 255 chars)
- `code`: Short code for the category (optional, max 50 chars, e.g., "FF", "EMS", "HAZ")
- `description`: Detailed description of the category (optional, text)
- `color`: Hex color code for UI display (optional, max 7 chars, e.g., "#FF5733")
- `parent_category_id`: Parent category for hierarchical structure (FK to training_categories, nullable)
- `sort_order`: Display order within parent (integer, default 0)
- `icon`: Icon identifier for UI (optional, max 50 chars, e.g., "fire", "medical", "hazmat")
- `active`: Whether category is currently active (boolean, default true)
- `created_at`: Creation timestamp
- `updated_at`: Last update timestamp
- `registry_code`: The certifying body's code for this topic (optional)
- `created_by`: User who created the category (FK to users)

**Relationships:**

- `parent`: Self-referential relationship to parent category
- `children`: Self-referential relationship to child categories

Courses and requirements point at categories through their own `category_ids`
JSON lists. There is no ORM relationship between them.

**Example Category Hierarchy:**

```
Firefighting (parent)
├── Structural Firefighting
├── Wildland Firefighting
└── Fire Prevention

EMS (parent)
├── Basic Life Support
├── Advanced Cardiac Life Support
└── Pediatric Care

Hazardous Materials (parent)
├── Awareness Level
├── Operations Level
└── Technician Level
```

### TrainingCourse

Basic training course catalog.

**Fields:**

- `name`: Course name
- `code`: Course code (optional)
- `training_type`: Type of training
- `duration_hours`: Expected duration
- `credit_hours`: Credit hours awarded
- `prerequisites`: Array of prerequisite course IDs
- `expiration_months`: Certification expiration period
- `category_ids`: Array of category UUIDs this course belongs to (JSON)

### TrainingRecord

Individual member training history.

**Fields:**

- `user_id`: Member who completed training
- `course_id`: Reference to course (optional)
- `course_name`: Course name
- `completion_date`: When completed
- `expiration_date`: When certification expires
- `hours_completed`: Hours completed
- `status`: scheduled | in_progress | completed | cancelled | failed
- `score`: Test score (optional). May be a **percentage or a raw point total** (e.g. 145/150) — the schema enforces `ge=0` only, no upper bound (2026-07-02). `passing_score` follows the same unit
- `passed`: Pass/fail status
- `location_id`: FK to `locations` table (optional) — references a wizard-created location. When set, provides consistent location data across the app. The existing `location` text field is preserved as a fallback for "Other Location" or legacy records.
- `location`: Free-text location string (fallback for non-standard locations)
- `apparatus_id`: FK to apparatus used for this training (optional)
- `rank_at_completion`: Member's rank at the time the record was created (auto-populated, VARCHAR 100)
- `station_at_completion`: Member's station at the time the record was created (auto-populated, VARCHAR 100)
- `attachments`: JSON array of attached document/certificate metadata (`file_name`, `file_path`, `file_type`, `file_size`, `uploaded_at`, `uploaded_by`). Files are stored on disk; see "Training-Record Attachments (2026-05)" under API Endpoints. Mutated via `flag_modified` (CLAUDE.md pitfall #12)
- `source_event_id` _(2026-09-29, migration `2b15c5a8ba82`)_: FK to `events.id`, `ondelete="SET NULL"`, nullable. The event whose Finalize Attendance wrote (or adopted) this record. Server-set only, never read from a request body. A unique index `uq_training_record_event_user` on `(source_event_id, user_id)` makes it the record's identity for that credit, so reopening and re-finalizing an event updates the row in place however the event's title or date was edited in between. `NULL` for manual, self-reported and imported records, and for every record that predates the revision — nothing is backfilled; a department corrects a past event by reopening and re-finalizing it. The downgrade drops the links: after a re-upgrade a session-less Training event writes a second row on its next finalize.

### TrainingRequirement

Requirements that members must complete.

**Fields:**

- `name`: Requirement name
- `requirement_type`: hours | courses | certification | shifts | calls | skills_evaluation | checklist | knowledge_test | evaluated_shifts | evaluated_calls | transports | refusals | session_attendance
- `source`: department | state | national
- `registry_name`: e.g., "NFPA", "NREMT"
- `registry_code`: e.g., "NFPA 1001"
- `is_editable`: Can training officer modify?
- `required_hours`: For hours-based requirements
- `required_shifts`: For shift-based requirements
- `required_calls`: For call-based requirements
- `required_skills`: For skills evaluations (JSON)
- `checklist_items`: For checklist requirements (JSON)
- `frequency`: annual | biannual | quarterly | monthly | one_time
- `time_limit_days`: Days to complete from enrollment
- `required_positions`: Array of positions this applies to

**Grandfathering Fields** (migration `d058b5e7c1f4`):

A department that changes its standard should not turn its existing roster non-compliant overnight. A member's _join date_ is their `hire_date`, or the date their account was created when no hire date is recorded (`training_compliance.member_join_date`).

- `new_member_cutoff_date`: Members who joined before this date are "existing members" for the requirement. `NULL` (every pre-existing row) applies it to everyone, as before.
- `existing_member_deadline`: With a cutoff set, `NULL` exempts existing members outright — the requirement does not appear for them anywhere. A date holds them to it, but an unmet requirement reads `catch_up` (with the deadline as its due date) and is left out of both sides of their standing (`tally_standing`) until the deadline passes.
- `applies_to_joined_before`: Read-only. Set on the original when an edit is saved with `apply_to: "new_members_only"` (`PATCH /training/requirements/{id}`): the original keeps its standard for members who joined before `effective_date`, and a copy carrying the edit grades everyone who joined on or after it. The response is the copy. A second split of the earlier standard is refused — edit the newer copy instead. Program links stay on the original.

Every screen that decides who a requirement grades goes through `requirement_applies_to_member` / `requirement_applies_to_user` with the member's join date; `tests/test_requirement_grandfathering.py` sweeps `app/` for a call that omits it. Setting or changing these dates, and every split, writes an audit event (`training_requirement_grandfathering_set`, `training_requirement_grandfathering_changed`, `training_requirement_split_for_new_members`).

When a requirement is added to a training program, `apply_to_current_enrollments: false` records it as **waived** for every member already enrolled (active or on hold) instead of adding it to their progress — a missing progress row would block their phase advancement — so only later enrollees must complete it. Audited as `program_requirement_waived_for_current_enrollees`.

**Due Date Configuration Fields:**

- `due_date_type`: How the due date is calculated (see DueDateType enum above)
  - `calendar_period`: Due by end of calendar period (default)
  - `rolling`: Due X months from last completion
  - `certification_period`: Due when certification expires
  - `fixed_date`: Due by specific date
- `rolling_period_months`: Number of months for rolling due dates (e.g., 12 for annual, 24 for biennial)
- `period_start_month`: Month when calendar period starts (1-12, default 1 for January)
- `period_start_day`: Day when calendar period starts (1-31, default 1)
- `category_ids`: Array of category UUIDs that can satisfy this requirement (JSON)
- `include_current_month`: Nullable Boolean (migration `20260503_0002`) — per-requirement override of the compliance evaluation period. `NULL` inherits the org-wide `compliance_configs.include_current_month` default; `true`/`false` explicitly include/exclude the in-progress current month. See `docs/COMPLIANCE_CONFIG.md` and `docs/training-compliance-calculations.md`

**Due Date Calculation Examples:**

1. **Calendar Period (Annual by Calendar Year)**

   ```python
   due_date_type = "calendar_period"
   period_start_month = 1  # January
   period_start_day = 1    # 1st
   # Training is due December 31st each year
   ```

2. **Calendar Period (Fiscal Year - July to June)**

   ```python
   due_date_type = "calendar_period"
   period_start_month = 7  # July
   period_start_day = 1    # 1st
   # Training is due June 30th each fiscal year
   ```

3. **Rolling (Every 12 months from completion)**

   ```python
   due_date_type = "rolling"
   rolling_period_months = 12
   # If completed Jan 15, 2026, due Jan 15, 2027
   ```

4. **Certification Period**
   ```python
   due_date_type = "certification_period"
   # Due date matches the associated certification's expiration
   ```

### TrainingProgram

Structured training pathways.

**Fields:**

- `name`: Program name
- `version`: Version number for tracking duplicates
- `target_position`: probationary | firefighter | driver_candidate | officer | aic
- `structure_type`: flexible | sequential | phases
- `prerequisite_program_ids`: Programs that must be completed first (JSON)
- `allows_concurrent_enrollment`: Can member be in multiple programs?
- `time_limit_days`: Overall deadline
- `warning_days_before`: Send the first deadline warning X days before the due date
- `reminder_conditions`: Deadline-reminder policy (JSON). Honored keys:
  `days_before_deadline` (int or list of ints — the full warning schedule;
  defaults to `warning_days_before` plus 14 and 7) and
  `send_if_below_percentage` (0–100 — skip members already at or above this
  completion mark). `milestone_threshold` is from an early sketch and is
  ignored; `ProgramMilestone` rows cover progress-triggered notifications.
- `is_template`: Can be used as template

### ProgramPhase

Phases within a program.

**Fields:**

- `program_id`: Parent program
- `phase_number`: Order in program
- `name`: Phase name
- `prerequisite_phase_ids`: Phases that must be **finished** before this one
  opens (JSON array of phase-id strings — not UUID objects; the column is
  serialized with `json.dumps`). Distinct from `phase_number`, which is only the
  display/walk order. Enforced on manual and automatic advancement (`force`
  overrides). Validated same-program, non-self, acyclic on write; stripped from
  siblings when a phase is deleted.
- `requires_manual_advancement`: Officer must approve advancement
- `time_limit_days`: Phase-specific deadline

### ProgramRequirement

Links requirements to programs/phases.

**Fields:**

- `program_id`: Parent program
- `phase_id`: Parent phase (null if program-level)
- `requirement_id`: The requirement
- `is_required`: Required vs. optional
- `is_prerequisite`: Gates the other requirements in the same scope (its phase,
  or the program-level pool). Officer sign-off on a gated requirement is refused
  and the member's page shows it locked with the reason. Automatic credit from
  logged training is deliberately not blocked.
- `sort_order`: Display order
- `program_specific_description`: Shown to members in place of the requirement's description
- `custom_deadline_days`: Due this many days after enrollment (derived on read; daily `program_requirement_deadlines` reminders)
- `notification_message`: Emailed to the member once, when they complete the requirement

### ProgramMilestone

Checkpoints within programs.

**Fields:**

- `program_id`: Parent program
- `phase_id`: Parent phase (null if program-level)
- `name`: Milestone name
- `completion_percentage_threshold`: Trigger at X% (e.g., 50.0)
- `notification_message`: Message to display when reached
- `requires_verification`: Officer must verify

### ProgramEnrollment

Tracks member participation in programs.

**Fields:**

- `user_id`: Enrolled member
- `program_id`: The program
- `enrolled_at`: Enrollment timestamp
- `target_completion_date`: Expected completion
- `current_phase_id`: Current phase (for phase-based programs)
- `progress_percentage`: Overall completion percentage
- `status`: active | completed | on_hold | withdrawn | failed
- `completed_at`: Completion timestamp
- `deadline_warning_sent`: Has warning been sent?
- `deadline_warning_sent_at`: When the last deadline warning was sent
- `cycle_started_at`: Start of the current (recert) cycle — pace/behind-schedule
  heuristics measure from here, not `enrolled_at`, so a member fresh off a recert
  reset isn't flagged overdue on day one
- `struggling_alert_sent_at`: Throttles the weekly "falling behind" alert so it
  isn't re-sent every run

### RequirementProgress

Tracks progress on individual requirements.

**Fields:**

- `enrollment_id`: Parent enrollment
- `requirement_id`: The requirement
- `status`: not_started | in_progress | completed | verified | waived
- `progress_value`: Hours, shifts, calls, etc. completed
- `progress_percentage`: Calculated percentage
- `progress_notes`: Historical notes (JSON)
- `started_at`: When work began
- `completed_at`: When finished
- `verified_by`: Officer who verified
- `verified_at`: Verification timestamp

### RequirementProgressCredit

Idempotency ledger for automated requirement-progress credit — one row per
`(requirement progress, source record)` accrual. The unique constraint is the
safeguard that stops a single real training from being counted twice across the
pipeline feeds (a retried shift report, a re-synced course, a re-finalized
session, or a re-approved submission is a no-op). Each row records the units it
contributed, which is what makes a credit cleanly reversible.

**Fields:**

- `progress_id`: The requirement-progress row credited
- `source_type`: `ProgressCreditSource` — training_session | shift_report |
  external_import | officer_apply
- `source_id`: Id of the originating record (session, shift report, imported
  record, submission)
- `units`: How much progress this source contributed
- `applied_by`: Officer who applied it (nullable)
- **Unique:** `(progress_id, source_type, source_id)`

### SkillEvaluation & SkillCheckoff

Skills assessment framework.

**SkillEvaluation:**

- `name`: Skill name
- `category`: Firefighting, EMS, Driver, Officer
- `evaluation_criteria`: Criteria definition (JSON)
- `passing_requirements`: Pass/fail criteria
- `required_for_programs`: Programs requiring this skill (JSON)

**SkillCheckoff:**

- `user_id`: Member being evaluated
- `skill_evaluation_id`: The skill
- `evaluator_id`: Officer doing evaluation
- `status`: pending | passed | failed | needs_retest
- `evaluation_results`: Results data (JSON)
- `evaluated_at`: Evaluation timestamp

### Shift Models

The shift models are shared with the Scheduling module. For full documentation of all shift-related models (Shift, ShiftAssignment, ShiftTemplate, ShiftPattern, SwapRequest, TimeOffRequest, BasicApparatus), see **[Scheduling Module — Developer Reference](../../../wiki/Module-Scheduling-Developer.md#data-model)**.

**Key models used by Training:**

**Shift:**

- `shift_date`, `start_time`, `end_time`
- `apparatus_id`, `station_id`
- `shift_officer_id`
- `activities`: What happened during shift (JSON)

**ShiftAttendance:**

- `shift_id`, `user_id`
- `checked_in_at`, `checked_out_at`
- `duration_minutes`

**ShiftCall:**

- `shift_id`, `incident_number`, `incident_type`
- `cancelled_en_route`, `medical_refusal`
- `responding_members`: Who responded (JSON)

**BasicApparatus** (new):

- `unit_number`, `name`, `apparatus_type`
- `min_staffing`, `positions` (JSON)
- Lightweight vehicle definitions for departments without the full Apparatus module

## Services

### TrainingProgramService

Main business logic for training programs.

#### Requirement Methods

```python
async def create_training_requirement(
    requirement_data: TrainingRequirementEnhancedCreate,
    organization_id: UUID,
    created_by: UUID
) -> Tuple[Optional[TrainingRequirement], Optional[str]]
```

```python
async def get_requirements(
    organization_id: UUID,
    source: Optional[str] = None,
    registry_name: Optional[str] = None,
    requirement_type: Optional[str] = None,
    position: Optional[str] = None
) -> List[TrainingRequirement]
```

```python
async def update_training_requirement(
    requirement_id: UUID,
    organization_id: UUID,
    updates: Dict[str, Any]
) -> Tuple[Optional[TrainingRequirement], Optional[str]]
```

#### Program Methods

```python
async def create_training_program(
    program_data: TrainingProgramCreate,
    organization_id: UUID,
    created_by: UUID
) -> Tuple[Optional[TrainingProgram], Optional[str]]
```

```python
async def get_program_by_id(
    program_id: UUID,
    organization_id: UUID,
    include_phases: bool = False,
    include_requirements: bool = False
) -> Optional[TrainingProgram]
```

```python
async def duplicate_program(
    source_program_id: UUID,
    new_name: str,
    organization_id: UUID,
    created_by: UUID,
    increment_version: bool = True
) -> Tuple[Optional[TrainingProgram], Optional[str]]
```

**Duplication Logic:**

1. Copies program with all fields
2. Increments version number
3. Creates new phases with mapped IDs
4. Copies all phase requirements
5. Copies all milestones
6. Updates prerequisite_phase_ids to new IDs
7. Returns independent copy

#### Enrollment Methods

```python
async def enroll_member(
    enrollment_data: ProgramEnrollmentCreate,
    organization_id: UUID,
    enrolled_by: Optional[UUID] = None
) -> Tuple[Optional[ProgramEnrollment], Optional[str]]
```

**Enrollment Logic:**

1. Checks the program exists and is active
2. Checks the member is in the caller's organization and has not left the department
3. Checks prerequisite programs completed
4. Takes the organization's enrollment lock and refuses a second open (active or on hold) enrollment in the same program
5. Calculates target completion date from the program's time limit when none is given
6. Determines initial phase (for phase-based) and the first recertification reset date
7. Creates enrollment
8. Creates RequirementProgress for all requirements

`allows_concurrent_enrollment` blocks nobody. When it is off, the eligibility
picker marks a member who is active in another program so the officer can decide.

```python
async def bulk_enroll_members(
    program_id: UUID,
    user_ids: List[UUID],
    organization_id: UUID,
    target_completion_date: Optional[date] = None,
    enrolled_by: Optional[UUID] = None
) -> Tuple[List[ProgramEnrollment], List[str]]
```

**Bulk Enrollment Logic:**

1. Validates program exists
2. Checks prerequisites for each member
3. Enrolls the rest through `enroll_member`, which applies its own checks
4. Returns success list and error list

#### Progress Methods

```python
async def update_requirement_progress(
    progress_id: UUID,
    organization_id: UUID,
    updates: RequirementProgressUpdate,
    verified_by: Optional[UUID] = None,
    acting_user_id: Optional[UUID] = None,
    can_manage: bool = False,
) -> Tuple[Optional[RequirementProgress], Optional[str]]
```

**Progress Calculation:**

1. Updates status and progress_value
2. Fetches active waivers/leaves for the user
3. Calculates progress_percentage based on requirement type (using waiver-adjusted required values):
   - Hours: `(completed_hours / adjusted_required_hours) * 100`
   - Shifts: `(completed_shifts / adjusted_required_shifts) * 100`
   - Calls: `(completed_calls / adjusted_required_calls) * 100`
4. Auto-completes at 100%
5. Triggers `_recalculate_enrollment_progress()`

**Authorization guard:** when `acting_user_id` is supplied (a member-initiated
request) and `can_manage` is False, the member may mark a requirement
_in-progress_ but may **not** set a numeric progress value, record a test score,
or mark it complete/verified/waived — those are officer-only. System callers
(the feeds) omit `acting_user_id` and are always permitted.

**Idempotent credit — the safe way for feeds to accrue progress:**

```python
async def apply_requirement_credit(
    progress_id, organization_id,
    source_type: ProgressCreditSource, source_id: str, units: float,
    verified_by=None, applied_by=None,
    progress_notes=None, mark_in_progress=False,
) -> Tuple[Optional[RequirementProgress], Optional[str]]
```

Records the accrual in the `requirement_progress_credits` ledger keyed on
`(progress, source_type, source_id)` and applies `units` through
`update_requirement_progress` exactly once. A duplicate source is a no-op caught
by the unique constraint, so all four numeric feeds are safe to replay. Its
inverses:

```python
async def revoke_requirement_credit(progress_id, organization_id, source_type, source_id, ...)
async def reverse_credits_for_source(organization_id, source_id, source_type=None, ...) -> int
```

`revoke_*` reverses one credit (drops the ledger row, subtracts its units,
floored at 0). `reverse_credits_for_source` reverses _every_ credit a given
record/submission produced — the primitive behind voiding a record and reversing
an approval.

```python
async def _recalculate_enrollment_progress(
    enrollment_id: UUID
) -> None
```

**Enrollment Progress Calculation:**

1. Gets all required requirement progress
2. Calculates average percentage
3. Updates enrollment.progress_percentage
4. Auto-completes enrollment at 100% — **only if the enrollment is still active**
   (a withdrawn/failed member reaching 100% is never resurrected to completed)

#### Registry Methods

```python
async def import_registry_requirements(
    registry_file_path: str,
    organization_id: UUID,
    created_by: UUID,
    skip_existing: bool = True
) -> Tuple[int, List[str]]
```

**Import Logic:**

1. Loads JSON file
2. Checks for existing requirements (if skip_existing)
3. Creates new requirements
4. Returns count and errors

### TrainingWaiverService

Shared calculation service (`training_waiver_service.py`) for adjusting training requirements based on active waivers and leaves of absence. All compliance views in the system use this service to ensure consistent waiver adjustments.

**Data Sources:**

- `training_waivers` table — training-specific waivers, may target specific requirement IDs via `requirement_ids` JSON column
- `member_leaves_of_absence` table — department-wide leaves from the Member Lifecycle UI, apply to all requirements

Both are merged into a uniform `WaiverPeriod` dataclass and deduplicated by calendar month.

#### Fetch Helpers

```python
async def fetch_user_waivers(
    db: AsyncSession, org_id: str, user_id: str
) -> List[WaiverPeriod]
```

Fetches all active waiver/leave periods for a single user from both tables.

```python
async def fetch_org_waivers(
    db: AsyncSession, org_id: str
) -> Dict[str, List[WaiverPeriod]]
```

Batch-fetches all active waivers/leaves for an entire organization, indexed by `user_id`. Used by the compliance matrix and other batch evaluators to avoid N+1 queries.

#### Calculation Helpers (Pure, No I/O)

```python
def count_waived_months(
    waivers: List[WaiverPeriod],
    period_start: date, period_end: date,
    req_id: Optional[str] = None
) -> int
```

Counts calendar months within the evaluation window that a waiver excuses any part of, by the department's `leave_month_rule` (`full_month` default, `proportional`, `half`; see `month_waivers`). Overlapping waivers are merged by day, so no day counts twice.

```python
def adjust_required(
    base_required: float,
    period_start: date, period_end: date,
    waivers: List[WaiverPeriod],
    req_id: Optional[str] = None,
    period_months: Optional[int] = None,
    whole_units: bool = False,
) -> Tuple[float, int, float]
```

Returns `(adjusted_required, waived_months_count, active_months_count)` using the formula: `adjusted = base_required × (active_months / total_months)`. `active_months` is never below 1 and is fractional when only part of a month is excused. `period_months` overrides the calendar-month count for rolling windows. `whole_units` rounds shift and call targets down.

**Where Used:**

- `training_module_config.py` — My Training self-view
- `training.py` — Compliance Matrix (`_evaluate_member_requirement`)
- `training_service.py` — Training Reports, Requirement Progress
- `training_program_service.py` — Program Enrollment Progress

## API Endpoints

### Records

```
POST   /api/v1/training/records              # Create a training record
GET    /api/v1/training/records              # List training records
POST   /api/v1/training/records/bulk         # Bulk create up to 500 records (with duplicate detection)
PATCH  /api/v1/training/records/{id}         # Update a training record
DELETE /api/v1/training/records/{id}         # Void a record (cancels it, kept for audit; un-applies any pipeline credit)
GET    /api/v1/training/compliance-summary/{user_id}  # Get member compliance summary (green/yellow/red)
```

**Voiding a record.** `DELETE /records/{id}` (training.manage) marks the record
`cancelled` rather than hard-deleting it, so the correction stays auditable, and
un-applies any pipeline-requirement credit the record produced via
`reverse_credits_for_source`. The compliance engine only counts `completed`
records, so a voided one stops counting immediately.

**Bulk Create Request:**

```json
{
  "records": [
    {
      "user_id": "uuid",
      "course_name": "Hose Operations",
      "completion_date": "2026-02-15",
      "hours_completed": 4.0
    }
  ],
  "skip_duplicates": true
}
```

**Duplicate Detection:**
A record is flagged as a potential duplicate when another record exists with:

- Same `user_id`
- Same `course_name` (case-insensitive)
- `completion_date` within ±1 day

The response includes `duplicate_warnings` listing each potential conflict.

### Training-Record Attachments (2026-05)

Training records support real document/certificate attachments (previously
metadata-only). Implemented in
`app/api/v1/endpoints/training_enhancements.py`.

```
POST   /api/v1/training/records/{id}/attachments                  # Upload (multipart)
GET    /api/v1/training/records/{id}/attachments                  # List metadata (no file paths)
GET    /api/v1/training/records/{id}/attachments/{index}/download # Stream by index
```

- **Limit:** ≤ 25 MB. **MIME** is detected from the file's magic bytes (not the
  client `Content-Type`): PDF, JPEG, PNG, GIF, WEBP, HEIC (converted to a JPEG
  named `.jpg`), DOC, DOCX.
- **Storage:** `/app/uploads/{org_id}/training-records/{record_id}/{uuid}{ext}` —
  server-generated UUID filename with a MIME-derived extension (defeats
  double-extension attacks). Metadata is appended to `TrainingRecord.attachments`
  (JSON) and persisted with `flag_modified`.
- **Access control:** the record **owner** may manage their own attachments;
  everyone else needs `training.manage`. List/download responses are sanitized
  (file paths stripped; index + safe metadata only).

### Reports & Exports (2026-04 / 2026-05)

```
GET    /api/v1/training/module-config/my-training/records  # Full history, paginated, grouped by year
GET    /api/v1/training/module-config/my-training/export   # Member self-export (CSV/PDF)
POST   /api/v1/training/reports/export                      # Officer export (training.manage)
```

- **Full history** (`GET .../my-training/records`): query `year` (four digits, or
  `undated` for records awaiting approval), `search`, `training_type`, `page`,
  `page_size` (max 100). Returns `items` for the requested page plus `years`, the
  record count and hours per year for the same filters. `/my-training` caps its
  own `training_records` at the newest 100; this is the uncapped view. Answers to
  `show_training_history` (403 when off) and drops hours when `show_training_hours`
  is off.
- **Landing-page figures** (`GET .../my-training`): `hours_summary` also carries
  `year_to_date_courses`, `year_to_date_hours` and `year` (calendar year in the
  department's timezone), and each `requirements_detail` entry carries
  `next_window_opens` — the date the next completion window opens for a
  requirement whose window crosses the year (start month after end month), else null.
- **Rolling windows** (`due_date_type = rolling`): the window is the whole calendar
  months ending with the current one (`rolling_window` in `training_compliance.py`),
  so 12 months on 2026-10-13 starts 2025-11-01. A rolling **hours** requirement has no
  due date: it is a continuous count, met or short on any day. Rolling requirements of
  other types keep their anchored due date (last completion plus the interval).
- **Monthly hours** (`GET .../my-training`, each hours entry in `requirements_detail`):
  `monthly_hours` lists every month of the window (zeros included) with the hours of the
  records counted toward the requirement, so the months sum to `completed_hours`;
  `waived` marks months covered by leave (the same months the target is prorated by).
  `window_start`, `window_end` and `window_months` describe the window. Null for
  requirement types other than hours.
- **Skills-test expirations** (`GET .../my-training`, `skill_test_expirations`):
  one entry per skill template carrying `valid_for_months`, from the member's
  newest official, validated, passing, non-voided test; `expiration_date` is the
  pass date plus that many months (month end clamped). Entries honour the same
  result-disclosure gate as the test screen. `valid_for_months` is nullable on
  `skill_templates` (1–120); NULL never lapses.
- **Member self-export** (`GET .../my-training/export`): `format=csv|pdf`,
  optional `start_date`/`end_date` (no `start_date` = lifetime). Gated by the org
  `allow_member_report_export` setting → **403** when disabled.
- **Officer export** (`POST /reports/export`, `training.manage`): `report_type`
  is one of `individual`, `member_records` (bulk, **every member's** completed records),
  `compliance`, `hours_summary` (CSV), `certification` (CSV). PDF is available
  only for `individual`, `member_records`, and `compliance`; bulk PDFs are merged
  with **pypdf** and an empty result emits a valid placeholder page. **Unknown
  `report_type` values now raise 400** (the prior silent fall-through to a
  compliance report was removed).

**Compliance Summary Response:**

```json
{
  "user_id": "uuid",
  "requirements_met": 6,
  "requirements_total": 7,
  "certs_expiring_soon": 1,
  "expiring_certificates": [
    { "id": "uuid", "course_name": "CPR/BLS", "expiration_date": "2027-01-31" }
  ],
  "certs_expired": 0,
  "compliance_status": "yellow",
  "compliance_label": "At Risk",
  "hours_this_year": 42.5,
  "active_certifications": 3
}
```

`compliance_status` is the member's Compliance Matrix standing (here 6 of 7,
85.7%, under the default 100% / 75% thresholds: at risk). The certificate
counts are informational and do not set it.

### Certification Alert Processing

```
POST   /api/v1/training/certifications/process-alerts/all-orgs  # Run daily cert alert cron
```

Processes certification expiration alerts for all organizations:

- 90/60/30/7-day tiered notifications (in-app + email)
- Expired certification escalation to training, compliance, and chief officers
- Each tier sent only once per certification (tracked by `alert_*_sent_at` timestamps); changing the record's `expiration_date` clears them
- A failed reminder email is retried on the next three daily runs without a second in-app notice
- Officers are emailed at the 30- and 7-day tiers even when the member has certification emails turned off

### Categories

Training categories for organizing courses and requirements.

```
GET    /api/v1/training/categories              # List all categories
POST   /api/v1/training/categories              # Create new category
GET    /api/v1/training/categories/{id}         # Get category by ID
PATCH  /api/v1/training/categories/{id}         # Update, retire or restore (active) a category
DELETE /api/v1/training/categories/{id}         # Retire category (400 while it has active subcategories)
```

**List Categories Query Parameters:**

- `active_only`: Boolean, filter to active categories only (default: true)

**Create/Update Category Request:**

```json
{
  "name": "Firefighting",
  "code": "FF",
  "description": "All firefighting-related training",
  "color": "#FF5733",
  "parent_category_id": null,
  "sort_order": 1,
  "icon": "fire"
}
```

**Category Response:**

```json
{
  "id": "uuid",
  "organization_id": "uuid",
  "name": "Firefighting",
  "code": "FF",
  "description": "All firefighting-related training",
  "color": "#FF5733",
  "parent_category_id": null,
  "sort_order": 1,
  "icon": "fire",
  "active": true,
  "created_at": "2026-02-05T00:00:00Z",
  "updated_at": "2026-02-05T00:00:00Z",
  "created_by": "uuid"
}
```

### Requirements

```
GET    /api/v1/training/programs/requirements
POST   /api/v1/training/programs/requirements
GET    /api/v1/training/programs/requirements/{id}
PATCH  /api/v1/training/programs/requirements/{id}
POST   /api/v1/training/programs/requirements/import/{registry_name}
DELETE /api/v1/training/requirements/{id}             # Soft delete (sets active=false) — served by the base training router, not the /programs prefix
```

**Create Requirement with Due Date Type:**

```json
{
  "name": "Annual Fire Training",
  "requirement_type": "hours",
  "required_hours": 24,
  "source": "department",
  "due_date_type": "calendar_period",
  "period_start_month": 1,
  "period_start_day": 1,
  "category_ids": ["uuid1", "uuid2"]
}
```

```json
{
  "name": "CPR Recertification",
  "requirement_type": "certification",
  "source": "national",
  "registry_name": "AHA",
  "due_date_type": "rolling",
  "rolling_period_months": 24,
  "category_ids": ["ems-category-uuid"]
}
```

### Programs

```
GET    /api/v1/training/programs/programs
POST   /api/v1/training/programs/programs
GET    /api/v1/training/programs/programs/{id}
POST   /api/v1/training/programs/programs/{id}/duplicate
```

### Phases

```
GET    /api/v1/training/programs/programs/{id}/phases
POST   /api/v1/training/programs/programs/{id}/phases
```

### Program Requirements

```
GET    /api/v1/training/programs/programs/{id}/requirements
POST   /api/v1/training/programs/programs/{id}/requirements
```

### Milestones

```
POST   /api/v1/training/programs/programs/{id}/milestones
```

### Enrollments

```
POST   /api/v1/training/programs/enrollments
GET    /api/v1/training/programs/enrollments/me
GET    /api/v1/training/programs/enrollments/user/{userId}
GET    /api/v1/training/programs/enrollments/{id}
POST   /api/v1/training/programs/programs/{id}/bulk-enroll
```

### Progress

```
PATCH  /api/v1/training/programs/progress/{id}
```

### Shift Completion Reports _(2026-03-28)_

```
POST   /api/v1/training/shift-reports                                  # Create report
GET    /api/v1/training/shift-reports/my-reports                       # Trainee's approved reports
GET    /api/v1/training/shift-reports/my-stats                         # Trainee's aggregate stats
GET    /api/v1/training/shift-reports/officer-analytics                # Own analytics; ?scope=department needs training.view_analytics
GET    /api/v1/training/shift-reports/by-officer                       # Reports filed by current officer
GET    /api/v1/training/shift-reports/pending-review                   # Reports awaiting review
GET    /api/v1/training/shift-reports/drafts                           # Auto-created drafts
GET    /api/v1/training/shift-reports/all                              # All org reports (filtered)
GET    /api/v1/training/shift-reports/trainee/{trainee_id}             # Reports for trainee
GET    /api/v1/training/shift-reports/trainee/{trainee_id}/stats       # Stats for trainee
GET    /api/v1/training/shift-reports/shift-preview/{shift_id}/{trainee_id}  # Auto-populate preview
GET    /api/v1/training/shift-reports/{report_id}                      # Get single report
PUT    /api/v1/training/shift-reports/{report_id}                      # Update draft
POST   /api/v1/training/shift-reports/{report_id}/acknowledge          # Trainee acknowledge
POST   /api/v1/training/shift-reports/{report_id}/review               # Officer review (approve/flag/redact)
POST   /api/v1/training/shift-reports/batch-review                    # Batch approve/flag up to 100 reports (2026-04-07)
GET    /api/v1/training/shift-reports/flagged                         # Get flagged reports for follow-up (2026-04-07)
```

**ShiftCompletionReport Model:**

| Field                     | Type                               | Description                                                 |
| ------------------------- | ---------------------------------- | ----------------------------------------------------------- |
| `id`                      | UUID, PK                           | Report identifier                                           |
| `organization_id`         | FK → organizations                 | Org scoping                                                 |
| `shift_id`                | FK → shifts, nullable              | Optional link to source shift                               |
| `shift_date`              | Date, indexed                      | When the shift occurred                                     |
| `trainee_id`              | FK → users, indexed                | Trainee being evaluated                                     |
| `officer_id`              | FK → users, indexed                | Officer filing the report                                   |
| `hours_on_shift`          | Float                              | Shift duration in hours                                     |
| `calls_responded`         | Integer, default=0                 | Number of calls                                             |
| `call_types`              | JSON                               | Array of incident type strings                              |
| `performance_rating`      | Integer, 1-5                       | Rating scale (optional)                                     |
| `areas_of_strength`       | EncryptedText                      | AES-256 encrypted                                           |
| `areas_for_improvement`   | EncryptedText                      | AES-256 encrypted                                           |
| `officer_narrative`       | EncryptedText                      | Free-form assessment                                        |
| `skills_observed`         | JSON                               | `[{skill_name, demonstrated, score (1-5), notes, comment}]` |
| `tasks_performed`         | JSON                               | `[{task, description, comment}]`                            |
| `enrollment_id`           | FK → program_enrollments, nullable | Linked enrollment                                           |
| `requirements_progressed` | JSON                               | `[{requirement_progress_id, value_added}]`                  |
| `data_sources`            | JSON                               | Audit: `{"hours_on_shift": "shift_attendance", ...}`        |
| `review_status`           | String                             | `draft`, `pending_review`, `approved`, `flagged`            |
| `reviewed_by`             | FK → users, nullable               | Reviewer                                                    |
| `reviewed_at`             | DateTime, nullable                 | Review timestamp                                            |
| `reviewer_notes`          | EncryptedText                      | Never exposed to trainee                                    |
| `trainee_acknowledged`    | Boolean, default=False             | Acknowledgment flag                                         |
| `trainee_acknowledged_at` | DateTime, nullable                 | Acknowledgment timestamp                                    |
| `trainee_comments`        | Text, nullable                     | Trainee feedback                                            |

**Relationships** _(2026-04-07):_

| Relationship | Target | Description                                                                                     |
| ------------ | ------ | ----------------------------------------------------------------------------------------------- |
| `trainee`    | User   | Eager-loaded relationship to the trainee user, provides `trainee_name` on the response schema   |
| `officer`    | User   | Eager-loaded relationship to the filing officer, provides `officer_name` on the response schema |

**BatchReviewRequest Schema** _(2026-04-07):_

| Field            | Type          | Constraints             | Description                    |
| ---------------- | ------------- | ----------------------- | ------------------------------ |
| `report_ids`     | `list[str]`   | min=1, max=100          | Report IDs to review           |
| `review_status`  | `str`         | `approved` or `flagged` | Status to apply to all reports |
| `reviewer_notes` | `str \| None` | Optional                | Notes applied to all reports   |

**Authorization on `GET /shift-reports/{report_id}`** _(2026-04-07):_

The endpoint now enforces that the requester is one of:

1. The **trainee** — sees visibility-filtered data, and only once the report is `approved`; `reviewer_notes` always stripped
2. The **filing officer** — sees full report data, unless suspended
3. A user with **`training.manage`** permission — sees full report data
4. A member holding the configured **review role** — sees a report about somebody else while it is `pending_review` or `flagged`

Anyone else gets a 404 "Report not found", so the response does not confirm that the report exists. This addresses a HIPAA minimum-necessary violation where any org member could previously read any report by ID.

**Audit Logging** _(2026-04-07):_

All shift report operations now call `log_audit_event()`:

| Event                          | Trigger                                            | Metadata                                                                      |
| ------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `shift_report_created`         | Officer files a new report                         | `report_id`, `trainee_id`, `shift_date`                                       |
| `shift_report_updated`         | Officer updates a draft                            | `report_id`, updated fields                                                   |
| `shift_report_reviewed`        | Reviewer approves/flags/redacts                    | `report_id`, `review_status`, `reviewer_id`                                   |
| `shift_report_acknowledged`    | Trainee acknowledges                               | `report_id`, `trainee_id`                                                     |
| `shift_report_batch_created`   | Officer files for a whole crew                     | `shift_id`, `shift_date`, `crew_count`, `created`, `skipped`, `review_status` |
| `shift_report_credit_restated` | An edit changes the credit an approved report gave | `report_id`, `trainee_id`, credit before and after                            |
| `shift_reports_bulk_submitted` | Officer submits all drafts                         | `submitted_count`, `total_drafts`, `target_status`                            |

**Save as Draft:**

The `save_as_draft: true` flag on `ShiftCompletionReportCreate` saves the report with `review_status: "draft"` without triggering pipeline progress. Progress is deferred until the draft is completed and transitions to `approved` or `pending_review`.

**Pipeline Progress Logic:**

When a report is created (non-draft) or transitions from `draft` to `approved`/`pending_review`, the service calls `_update_requirement_progress()`:

1. Finds active enrollments for the trainee
2. For each active requirement (`NOT_STARTED` or `IN_PROGRESS`):
   - `SHIFTS` type: adds 1.0
   - `CALLS` type: if `required_call_types` specified, counts matching calls (case-insensitive); otherwise counts all
   - `HOURS` type: adds `hours_on_shift`
   - `SKILLS_EVALUATION` type: adds the number of observed skills that match the requirement's
3. Sets `started_at` on `RequirementProgress` when transitioning from `NOT_STARTED` to `IN_PROGRESS`
4. Updates `RequirementProgress.progress_value`
5. Tracks call type breakdown in `progress_notes`

Credit is **restated**, not added again: each report has one ledger row per
requirement, so re-approving or editing an approved report replaces what it
credited before.

**Edge Cases:**

| Scenario                                            | Behavior                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| Report `shift_date` doesn't match linked shift date | Validation error returned                                                 |
| Trainee has assignment but no attendance            | Auto-populate returns zeros; manual entry allowed                         |
| Duplicate report for same shift + trainee           | Blocked by unique constraint; descriptive error                           |
| Draft saved with missing required fields            | Accepted; validation deferred to final submission                         |
| Equipment check `shift_id` is NULL                  | Standalone ad-hoc check; not linked to shift finalization                 |
| Skill score outside 1-5 range                       | Rejected by `Field(ge=1, le=5)` with 422 _(2026-04-07)_                   |
| Batch review >100 report IDs                        | Rejected by `max_length=100` on `BatchReviewRequest` _(2026-04-07)_       |
| Batch review with invalid IDs                       | Valid reports processed; `failed` count returned _(2026-04-07)_           |
| Flagged report re-approved                          | Triggers deferred pipeline progress _(2026-04-07)_                        |
| Non-authorized user reads report by ID              | Returns 404 "Report not found"                                            |
| MySQL SUM() returns Decimal                         | Wrapped in `float()` before division in calendar endpoints _(2026-04-07)_ |

### Module Configuration

```
GET    /api/v1/training/module-config/config               # Get module config
PUT    /api/v1/training/module-config/config               # Update module config
GET    /api/v1/training/module-config/visibility           # Get member visibility settings
GET    /api/v1/training/module-config/my-training          # Get my training summary config
GET    /api/v1/training/module-config/my-training/export   # Member self-export (CSV/PDF, 2026-04)
GET    /api/v1/training/module-config/skill-names          # Get active SkillEvaluation names (2026-04-07)
```

**TrainingModuleConfig Model (key fields):**

| Field                             | Type    | Description                                                                      |
| --------------------------------- | ------- | -------------------------------------------------------------------------------- |
| `show_*` columns                  | Boolean | Trainee visibility controls (what trainees see after report submission)          |
| `form_show_performance_rating`    | Boolean | Toggle performance rating on report creation form _(2026-04-04)_                 |
| `form_show_areas_of_strength`     | Boolean | Toggle strengths section on report creation form _(2026-04-04)_                  |
| `form_show_areas_for_improvement` | Boolean | Toggle improvement section on report creation form _(2026-04-04)_                |
| `form_show_officer_narrative`     | Boolean | Toggle narrative on report creation form _(2026-04-04)_                          |
| `form_show_skills_observed`       | Boolean | Toggle skills checklist on report creation form _(2026-04-04)_                   |
| `form_show_tasks_performed`       | Boolean | Toggle tasks list on report creation form _(2026-04-04)_                         |
| `form_show_call_types`            | Boolean | Toggle call type selection on report creation form _(2026-04-04)_                |
| `apparatus_type_skills`           | JSON    | Per-apparatus-type skill lists (e.g., `{"engine": ["Pump ops"]}`) _(2026-04-04)_ |
| `apparatus_type_tasks`            | JSON    | Per-apparatus-type task lists _(2026-04-04)_                                     |
| `rating_label`                    | String  | Custom label for performance rating _(2026-04-04)_                               |
| `rating_scale_type`               | String  | "stars" or "descriptive" _(2026-04-04)_                                          |
| `rating_scale_labels`             | JSON    | Custom labels per level _(2026-04-04)_                                           |
| `shift_review_call_types`         | JSON    | Default call types list                                                          |
| `shift_review_default_skills`     | JSON    | Default skills list                                                              |
| `shift_review_default_tasks`      | JSON    | Default tasks list                                                               |
| `report_review_required`          | Boolean | Whether reports need reviewer approval                                           |
| `report_review_role`              | String  | Role required for review (default: training_officer)                             |
| `allow_member_report_export`      | Boolean | Gates the member self-export endpoint (default `False`; **403** when off)        |
| `manual_entry_enabled`            | Boolean | Whether members may manually enter training (default `False`)                    |
| `manual_entry_require_apparatus`  | Boolean | Require apparatus on manual entries (default `True`)                             |

> **Boolean column robustness (2026-05):** all `training_module_configs` boolean
> columns gained DB-level `server_default`s (migration `20260502_0003`), and
> `manual_entry_enabled` / `manual_entry_require_apparatus` were added to the
> `_BOOL_FIELD_DEFAULTS` coercion in `app/schemas/training_module_config.py`, so
> legacy rows with NULL booleans no longer 500 when the config is read.

### Grading Date: the Department's, Not the Server's _(2026-09-26)_

The compliance engine evaluates "as of today" against the date in the
organization's timezone (`org_today` / `resolve_org_today` / `today_in` /
`local_date` in `app/utils/org_timezone.py`), not `date.today()`. The server
runs in UTC, so the old reading was a day ahead for a US department every
evening. The whole engine moved in one change so that no two screens grade the
same member against different days (CLAUDE.md pitfall 29):
`TrainingService.evaluate_requirement_detail` and its callers, the compliance
matrix and its `as_of`, `compute_org_compliance_pct`, member status, the
compliance summary, requirement progress (resolved once per page in
`get_requirements_progress_for`), expiring certifications, the competency
matrix, the annual compliance report, the compliance CSV/PDF and forecast, My
Training and the MCP training tools. Program enrollments (default deadline,
recert schedule and resets, expiry sweep, reopen, a requirement's evaluation
window, days-left), the struggling-member and deadline warnings,
recertification renewal tasks, instructor and member qualification expiry and
EVOC operator certificates moved with it. Enrollment timestamps
(`enrolled_at`, `cycle_started_at`) are read as the department's calendar day
via `local_date`. Pinned by `tests/test_compliance_engine_org_today.py` and
`tests/test_org_local_today.py`. What still reads the
UTC date is listed in `docs/KNOWN_LIMITATIONS.md` ("'Today' Is the Department's
Date — What Still Reads UTC").

### "Not Set Up" Instead of 100% _(2026-09-29)_

`compute_org_compliance_pct` returns 100 for an organization with no active
requirement — arithmetically true, and read as "everyone is current". Its
contract is unchanged; callers check `count_active_requirements(db, org_id)`
(`training_compliance.py`) first and show "not set up" instead (the admin hub
metric, the dashboard widget, the admin summary). `GET
/training/dashboard-summary` gains additive `stats` counts —
`active_requirements`, `active_courses` (active), `training_sessions` (all) and
`active_programs` (active, non-template) — which the Training Officer
Dashboard's setup guide ticks its steps off. The frontend now validates that
response's shape (`stats`, `pending_validation` and its six lists) before any
widget reads it; a malformed body takes the page's load-error path rather than
rendering zeros (#2867).

### Self-Reported Submission Notifications _(2026-09-28)_

`TrainingSubmissionService` writes in-app `NotificationLog` rows in two
categories, so neither stacks with the other in the inbox:

- `training_submission` (`REVIEW_PROMPT_CATEGORY`) — one per submission to every
  active member holding the Training Officer position (the session-approval
  email's recipients), `action_url` `/training/admin?page=records&tab=submissions`.
  Sent on entry to `pending_review` (submit, draft hand-off, resubmission after a
  revision request, approval reversal), never for an auto-approved submission,
  never to the submitter or to the officer who reversed. Archived for every
  officer on approve, reject, revision request or withdrawal.
- `training_submission_update` (`MEMBER_NOTICE_CATEGORY`) — to the submitter,
  `action_url` `/training/submit`, only when the outcome differs from what they
  sent: rejected (with reason), approved with changes (each overridden hours,
  credit hours or training type as before → after), revision requested (with
  notes; archived on resubmit), approval reversed (with reason). A plain
  approval and an officer deciding their own submission send nothing.

Both are built and inserted by `_deliver_in_app` inside a SAVEPOINT after the
decision commits, and never raise: a failure is logged and the decision stands.
A session-level rollback there would expire the submission and current user just
before the endpoint serializes them. `archive_related_notifications` now writes a
whole-second `expires_at`, because MySQL 8 rounds a fractional `DATETIME(0)` up
and left an archived row visible for up to half a second. No schema change.

## Database Migrations

### Initial Training System

**File:** `20260122_0015_add_training_programs_and_requirements.py`

Creates:

- Enums for requirement types, sources, program structures
- training_requirements table (enhanced)
- training_programs table
- program_phases table
- program_requirements table
- program_milestones table
- program_enrollments table
- requirement_progress table
- skill_evaluations table
- skill_checkoffs table
- shifts table (framework)
- shift_attendance table (framework)
- shift_calls table (framework)

### Enhanced Features

**File:** `20260122_0030_add_enhanced_training_program_features.py`

Adds:

- `version` to training_programs
- `prerequisite_program_ids` to training_programs
- `allows_concurrent_enrollment` to training_programs
- `reminder_conditions` to training_programs
- `requires_manual_advancement` to program_phases
- `program_specific_description` to program_requirements
- `custom_deadline_days` to program_requirements
- `notification_message` to program_requirements
- `notification_message` to program_milestones
- Renames `is_mandatory` to `is_required`
- Renames `order` to `sort_order`
- Adds `is_prerequisite` to program_requirements

### Training Categories and Due Date Types

**File:** `20260205_0100_add_training_categories_and_due_date_type.py`

Creates:

- `training_categories` table with hierarchical structure support
  - `parent_category_id` for nested categories
  - `color`, `icon`, `sort_order` for UI display
  - Indexes on `organization_id`, `code`, and `parent_category_id`

Adds to `training_courses`:

- `category_ids` (JSON): Array of category UUIDs the course belongs to

Adds to `training_requirements`:

- `due_date_type` (String): How due date is calculated (calendar_period, rolling, certification_period, fixed_date)
- `rolling_period_months` (Integer): Months between completions for rolling requirements
- `period_start_month` (Integer): Start month for calendar period (1-12)
- `period_start_day` (Integer): Start day for calendar period (1-31)
- `category_ids` (JSON): Array of category UUIDs that satisfy this requirement

### Report Form & Apparatus Mappings (2026-04-04)

**Files:**

- `20260404_0100_fix_shift_equipment_checks_shift_id_nullable.py` — Makes `shift_id` nullable on `shift_equipment_checks` for standalone ad-hoc checks
- `20260404_0200_add_report_form_section_toggles.py` — Adds 7 `form_show_*` boolean columns to `training_module_configs`
- `20260404_0300_add_apparatus_type_skills_tasks.py` — Adds `apparatus_type_skills` and `apparatus_type_tasks` JSON columns
- `20260404_0400_add_equipment_check_composite_indexes.py` — Adds composite indexes for query performance
- `20260404_0500_add_requirement_progress_started_at.py` — Adds `started_at` DateTime column to `requirement_progress`

### Training Config & Evaluation Period (2026-05)

**Files:**

- `20260502_0001_backfill_training_config_null_booleans.py` — Backfills NULL boolean columns in `training_module_configs` so legacy rows have concrete values
- `20260502_0003_add_server_defaults_to_training_module_config_booleans.py` — Adds DB-level `server_default`s to every `training_module_configs` boolean flag
- `20260502_0004_drop_training_session_approval_required.py` — **Drops** the unused `approval_required` column from `training_sessions`. Finalize/sign-off is governed solely by `require_completion_confirmation` (false → auto-approve + complete records + no email; true → pending + notify officers)
- `20260503_0001_add_include_current_month_to_compliance_config.py` — Adds `include_current_month` (Bool NOT NULL, default `true`) to `compliance_configs`
- `20260503_0002_add_include_current_month_to_training_requirements.py` — Adds nullable `include_current_month` override to `training_requirements` (NULL inherits the org default)

### Actor FK On-Delete Hardening (2026-07-02)

- `20260702_0001_training_actor_fks_set_null.py` — Switches all 28 audit/actor FKs across the training tables (`created_by`, `updated_by`, `approved_by`, `reviewed_by`, `verified_by`, `granted_by`, `evaluated_by`, `evaluator_id`, `last_evaluator_id`, etc.) from bare `ForeignKey("users.id")` (MySQL default RESTRICT, which blocked user deletion) to `ON DELETE SET NULL`, and relaxes `skill_checkoffs.evaluator_id` from NOT NULL. Existing MySQL auto-named constraints are discovered via the inspector at run time and recreated under deterministic names

### Event Attendance Source & Grandfathering (2026-09 / 2026-10)

- `20260929_1413_2b15c5a8ba82_training_record_event_source.py` — Adds
  `training_records.source_event_id` and the unique
  `(source_event_id, user_id)` index (see TrainingRecord above). No backfill.
- `20261003_0144_d058b5e7c1f4_add_grandfathering_dates_to_training_.py` —
  Adds `new_member_cutoff_date`, `existing_member_deadline` and
  `applies_to_joined_before` (all nullable `DATE`) to `training_requirements`.
  `NULL` keeps the previous behaviour, so existing rows are unaffected.

### Module Review — Cycle Tracking & Credit Ledger (2026-07)

- `20260718_0001_add_enrollment_cycle_and_struggling_tracking.py` — Adds
  `cycle_started_at` and `struggling_alert_sent_at` to `program_enrollments` so
  pace/behind-schedule heuristics anchor to the current recert cycle and the
  weekly struggling-member alert can be throttled.
- `20260719_0001_add_requirement_progress_credit_ledger.py` — Creates
  `requirement_progress_credits` (the idempotency ledger) with a unique
  constraint on `(progress_id, source_type, source_id)`, so a single training
  can't be double-credited and a credit can be cleanly reversed.

See `docs/ALEMBIC_MIGRATIONS.md` for the full revision chain (these branch off
`20260411_0200`).

## Registry Data Files

### NFPA Requirements

**File:** `backend/app/data/registries/nfpa_requirements.json`

Contains 14 requirements, one per NFPA standard:

- NFPA 1001: Firefighter I & II
- NFPA 1002: Driver/Operator
- NFPA 1006: Technical Rescuer
- NFPA 1021: Fire Officer
- NFPA 1031: Fire Inspector
- NFPA 1033: Fire Investigator
- NFPA 1035: Fire & Life Safety Educator / PIO
- NFPA 1041: Fire Service Instructor
- NFPA 1051: Wildland Fire Fighter
- NFPA 1072: Hazmat Responder
- NFPA 1403: Live Fire Training
- NFPA 1500: Occupational Safety
- NFPA 1521: Fire Department Safety Officer
- NFPA 1582: Medical Fitness Evaluation

### EMS Requirements (NREMT)

One file per provider level, so a department imports only the levels it staffs.
Each holds the level's two-year recertification hours and its life-support certifications:

| File                          | Requirements                         |
| ----------------------------- | ------------------------------------ |
| `emr_requirements.json`       | 16 hours, CPR/BLS                    |
| `emt_requirements.json`       | 40 hours, CPR/BLS, PHTLS             |
| `aemt_requirements.json`      | 50 hours, CPR/BLS, ACLS, PALS, PHTLS |
| `paramedic_requirements.json` | 60 hours, CPR/BLS, ACLS, PALS, PHTLS |

### Pro Board Requirements

**File:** `backend/app/data/registries/proboard_requirements.json`

Contains 8 Pro Board certifications:

- Firefighter I & II
- Driver/Operator Pumper & Aerial
- Fire Officer I & II
- HazMat Operations
- Instructor I

## Testing

### Unit Tests

Test individual service methods:

```python
async def test_create_program():
    service = TrainingProgramService(db)
    program, error = await service.create_training_program(
        program_data=mock_program_data,
        organization_id=org_id,
        created_by=user_id
    )
    assert error is None
    assert program is not None
    assert program.version == 1
```

### Integration Tests

Test full workflows:

```python
async def test_enroll_with_prerequisites():
    # Create prereq program
    prereq_program = await create_program()

    # Create main program with prerequisite
    main_program = await create_program_with_prereq(prereq_program.id)

    # Try to enroll without completing prereq - should fail
    enrollment, error = await service.enroll_member(...)
    assert error is not None

    # Complete prereq
    await complete_program(prereq_program.id, user_id)

    # Try again - should succeed
    enrollment, error = await service.enroll_member(...)
    assert error is None
```

## Error Handling

### Common Error Cases

**Prerequisite Not Met:**

```json
{
  "detail": "Must first complete: Recruit School"
}
```

**Already Enrolled:**

```json
{
  "detail": "User is already enrolled in this program"
}
```

**Program No Longer Active:**

```json
{
  "detail": "This training program is no longer active."
}
```

**Member Has Left:**

```json
{
  "detail": "This member is no longer with the department."
}
```

**Non-Editable Requirement:**

```json
{
  "detail": "This requirement cannot be edited"
}
```

**Invalid Phase Progression:**

```json
{
  "detail": "Phase 2 already exists for this program"
}
```

## Performance Considerations

### Query Optimization

**Use selectinload for relationships:**

```python
query = select(TrainingProgram).options(
    selectinload(TrainingProgram.phases)
    .selectinload(ProgramPhase.requirements)
)
```

**Batch operations:**

```python
# Good: Single query for all enrollments
enrollments = await bulk_enroll_members(program_id, user_ids)

# Bad: Loop with individual queries
for user_id in user_ids:
    await enroll_member(user_id, program_id)
```

### Caching

Consider caching for:

- Registry requirements (rarely change)
- Program details (moderate change frequency)
- Enrollment lists (frequent updates)

### Background Jobs

Recommended for:

- Deadline reminder emails
- Progress recalculation for large programs
- Batch imports from registries
- External training sync operations

## External Training Integration

### Overview

Training managers connect providers in **Training Admin → Settings & Data →
Integrations**. A sync stages completions; only Target Solutions automatically
credits completions with a matched member. Other providers' completions wait
in **Import Queue** for an officer to import.

### Supported Providers

| Provider         | Type               | Description                              |
| ---------------- | ------------------ | ---------------------------------------- |
| Vector Solutions | `vector_solutions` | Fire and EMS online training platform    |
| Target Solutions | `target_solutions` | Public safety training and compliance    |
| Lexipol          | `lexipol`          | Policy acknowledgment and training       |
| I Am Responding  | `i_am_responding`  | Response tracking with training features |
| Custom API       | `custom_api`       | Pulls from a compatible REST endpoint    |

#### Target Solutions _(2026-09-29)_

Until #2815 a `target_solutions` provider was sent to the Vector Solutions REST
API, which takes a different credential and returns certifications rather than
completions. It now requests Target Solutions' **Training Records API**: one
`GET {api_base_url}?action=reports.buildReport&reportType=completionsall`
authenticated by `key` and `secret` query parameters, returning a CSV.

- **Mapping.** `Transcript ID` is the external record id (a re-sync updates the
  same import in place); `Duration (hours)` fills both `credit_hours` and
  `duration_minutes`. A completion reported with no hours (a policy
  acknowledgment arrives as 0) is credited its mapped library course's Credit
  Hours, or the course's duration when Credit Hours is blank; hours the report
  does carry always win. Mapping or re-mapping a course applies the same rule
  to records already imported from it, leaving alone any record whose hours or
  credit hours an officer changed — including when both courses credit the
  same, so a record imported while its course credited nothing still catches
  up. The staged import records the hours it took from the course
  (`course_hours_credited`), and re-mapping compares a record against that
  rather than the course's current settings, so editing a course's hours
  after crediting does not strand the hours it gave. Members are matched on
  the `Email` column first, then by `Employee ID` against the member's
  membership number, skipping deleted members. An
  unmatched member stays in the user mappings and is auto-matched on a later
  sync unless an officer has set or cleared that mapping by hand.
- **Credentials.** `api_secret` is required for this provider. Because key and
  secret must travel in the URL they are redacted from httpx's request log line,
  Sentry breadcrumbs, spans and error-event frame variables, and from error
  messages returned to officers. An `api_base_url` containing a key, secret or
  token is rejected, since that column is plain text while
  `api_key`/`api_secret` are encrypted.
- **Scheduled syncs come in two sizes** (#2822). `run_scheduled_sync` runs a
  **review** (`sync_type = "review"`, the last `REVIEW_LOOKBACK_DAYS` = 30 days)
  when no successful (completed or partial) review sync log exists since the
  most recent `config.review_time` (default `02:00`, department timezone via
  `resolve_scheduling_timezone`); otherwise an incremental **pull** since the
  last sync, at least since yesterday. A newly enabled provider therefore starts
  with the 30-day backfill, and a failed review is retried on the next run.
  `next_sync_at` is the earlier of the next pull (`sync_interval_hours`, which
  the form defaults to 1 for this provider) and the next review. The review
  ledger is the existing sync log, so there was no migration. A malformed
  stored `review_time` falls back to the default rather than raising in the
  scheduler loop. Other providers are unchanged: one sync every
  `sync_interval_hours` after the previous one.
- The interim "sync at set times of day" (`config.sync_times`, #2818) never
  shipped in a release; #2822 replaced it.

### Models

#### ExternalTrainingProvider

Configuration for connecting to external training platforms.

**Fields:**

- `id`: UUID primary key
- `organization_id`: Organization this provider belongs to
- `name`: Display name (e.g., "Vector Solutions - Main Account")
- `provider_type`: One of the supported provider types
- `api_base_url`: Base URL for API calls
- `api_key`: API key (encrypted)
- `api_secret`: API secret for basic auth (encrypted)
- `client_id`: OAuth client ID (if applicable)
- `client_secret`: OAuth client secret (encrypted)
- `auth_type`: `api_key`, `basic`, or `oauth2`
- `config`: JSON configuration for provider-specific settings
- `auto_sync_enabled`: Enable automatic sync on schedule
- `sync_interval_hours`: Hours between auto-syncs (default: 24)
- `last_sync_at`: Timestamp of last sync
- `next_sync_at`: Scheduled time for next auto-sync
- `default_category_id`: Default category for unmapped imports
- `connection_verified`: Whether connection has been tested successfully
- `connection_error`: Last connection error message

#### ExternalCategoryMapping

Maps external training categories to internal TrainingCategories.

**Fields:**

- `provider_id`: Reference to ExternalTrainingProvider
- `external_category_id`: Category ID in external system
- `external_category_name`: Category name from external system
- `external_category_code`: Optional category code
- `internal_category_id`: Mapped TrainingCategory (nullable)
- `is_mapped`: Whether mapping has been established
- `auto_mapped`: Whether mapping was automatic (by name match)

#### ExternalUserMapping

Maps external users to internal Users.

**Fields:**

- `provider_id`: Reference to ExternalTrainingProvider
- `external_user_id`: User ID in external system
- `external_username`: Username from external system
- `external_email`: Email from external system
- `external_name`: Full name from external system
- `internal_user_id`: Mapped User (nullable)
- `is_mapped`: Whether mapping has been established
- `auto_mapped`: Whether mapping was automatic (by email match)

#### ExternalTrainingSyncLog

Tracks sync operations for auditing and debugging.

**Fields:**

- `provider_id`: Reference to ExternalTrainingProvider
- `sync_type`: `full`, `incremental`, or `manual`
- `status`: `pending`, `in_progress`, `completed`, `failed`, `partial`
- `started_at`, `completed_at`: Timing information
- `records_fetched`: Number of records retrieved
- `records_imported`: New records created
- `records_updated`: Existing records updated
- `records_skipped`: Duplicates or unmappable records
- `records_failed`: Records that couldn't be imported
- `error_message`: Error details if sync failed
- `sync_from_date`, `sync_to_date`: Date range that was synced

#### ExternalTrainingImport

Stores imported training records before they become TrainingRecords.

**Fields:**

- `provider_id`: Reference to ExternalTrainingProvider
- `sync_log_id`: Reference to the sync operation
- `external_record_id`: Unique ID from external system
- `external_user_id`: User ID from external system
- `external_course_id`: Course ID from external system
- `external_category_id`: Category ID from external system
- `course_title`: Title of the training
- `course_code`: Course code (if available)
- `description`: Course description
- `duration_minutes`: Length of training in minutes
- `completion_date`: When training was completed
- `score`: Test score (if applicable)
- `passed`: Pass/fail status
- `raw_data`: Complete JSON response from external API
- `training_record_id`: Created TrainingRecord (after import)
- `user_id`: Mapped internal user
- `import_status`: `pending`, `imported`, `failed`, `skipped`, `duplicate`
- `import_error`: Error message if import failed

### Services

#### ExternalTrainingSyncService

Main service for sync operations.

**Methods:**

```python
async def test_connection(
    provider: ExternalTrainingProvider
) -> Tuple[bool, str]
```

Tests connection to an external provider. Returns success flag and message.

```python
async def sync_training_records(
    provider: ExternalTrainingProvider,
    sync_type: str = "incremental",
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    user_id: Optional[str] = None
) -> ExternalTrainingSyncLog
```

Synchronizes training records from an external provider. Returns sync log with results.

```python
async def import_single_record(
    import_record: ExternalTrainingImport,
    user_id: Optional[str] = None,
    category_id: Optional[str] = None
) -> TrainingRecord
```

Creates a TrainingRecord from an imported external record.

```python
async def bulk_import_records(
    provider_id: str,
    import_ids: Optional[List[str]] = None,
    import_all_pending: bool = False
) -> Dict[str, int]
```

Bulk imports multiple external training records. Returns counts of imported, failed, and skipped.

### API Endpoints

All endpoints below require `training.manage`. A sync request queues
background work; read sync logs to see the result.

#### Providers

```
GET    /api/v1/training/external/providers              # List providers
POST   /api/v1/training/external/providers              # Create provider
GET    /api/v1/training/external/providers/{id}         # Get provider
PATCH  /api/v1/training/external/providers/{id}         # Update provider
DELETE /api/v1/training/external/providers/{id}         # Delete provider
POST   /api/v1/training/external/providers/{id}/test    # Test connection
POST   /api/v1/training/external/providers/{id}/sync    # Trigger sync
POST   /api/v1/training/external/providers/{id}/sync-categories  # Fetch provider categories
POST   /api/v1/training/external/providers/{id}/upload-report   # Upload a Target Solutions completions CSV
GET    /api/v1/training/external/providers/{id}/sync-logs  # Sync history
```

#### Mappings

```
GET    /api/v1/training/external/providers/{id}/category-mappings
PATCH  /api/v1/training/external/providers/{id}/category-mappings/{mapping_id}
GET    /api/v1/training/external/providers/{id}/course-mappings
PATCH  /api/v1/training/external/providers/{id}/course-mappings/{mapping_id}
GET    /api/v1/training/external/providers/{id}/user-mappings
PATCH  /api/v1/training/external/providers/{id}/user-mappings/{mapping_id}
```

#### Imports

```
GET    /api/v1/training/external/providers/{id}/imports  # Optional sync_log_id filters by latest sync
POST   /api/v1/training/external/providers/{id}/imports/{import_id}/import
POST   /api/v1/training/external/providers/{id}/imports/bulk
POST   /api/v1/training/external/providers/{id}/imports/import-matched
```

### Security (SSRF & Import Tenancy) _(2026-07-02)_

- **`api_base_url` is SSRF-validated.** Because the sync service issues server-side requests to the provider URL, `create_provider`/`update_provider` validate it with `validate_integration_url()` (`app/utils/url_validator.py`) — HTTPS-only, and it rejects hosts resolving to private/loopback/link-local ranges or cloud-metadata endpoints (e.g. `169.254.169.254`). `ExternalTrainingSyncService` re-validates before every network call (`test_connection`, record fetch, category fetch) so DNS re-binding between save and fetch can't bypass the check.
- **Import target users are org-validated.** `import_single_record` and `bulk_import_records` verify the resolved `user_id` (from the request body or a stored user mapping) belongs to the caller's organization before creating a `TrainingRecord` — a forged or cross-org user ID cannot receive a forged completion record.
- **Upstream errors are sanitized.** Connection-test and category-sync failures pass through `safe_error_detail()` rather than returning raw exception/response text to the client.

### Sync Workflow

1. **Configure Provider**: Admin creates provider with API credentials (URL validated for SSRF)
2. **Test Connection**: System verifies API connectivity
3. **Trigger Sync**: Manual or automatic sync fetches records
4. **Process Records**: Each record is normalized and stored as ExternalTrainingImport
5. **Auto-Map Users**: System attempts to match external users by email
6. **Auto-Map Categories**: System attempts to match categories by name
7. **Review Mappings**: Admin reviews and fixes unmapped users/categories from
   each card's dropdown. Mapping a user by hand (`PATCH …/user-mappings/{id}`)
   also moves that user's not-yet-imported records to the chosen member, or
   detaches them on an explicit `internal_user_id: null`; imported records keep
   their member _(2026-10-04)_
8. **Import Records**: Records are imported as TrainingRecords

### Provider Configuration

#### Vector Solutions Example

```json
{
  "name": "Vector Solutions",
  "provider_type": "vector_solutions",
  "api_base_url": "https://api.vectorsolutions.com",
  "api_key": "your-api-key",
  "auth_type": "api_key",
  "auto_sync_enabled": true,
  "sync_interval_hours": 24,
  "config": {
    "site_id": "4821",
    "additional_headers": {
      "X-Client-ID": "your-client-id"
    }
  }
}
```

#### Custom API Example

```json
{
  "name": "Custom Training System",
  "provider_type": "custom_api",
  "api_base_url": "https://training.example.com",
  "api_key": "your-api-key",
  "auth_type": "api_key",
  "config": {
    "records_endpoint": "/api/training/completions",
    "test_endpoint": "/api/health",
    "records_path": "data.records",
    "param_mapping": {
      "start_date": "from",
      "end_date": "to"
    },
    "field_mapping": {
      "external_record_id": "id",
      "course_title": "training_name",
      "duration_minutes": "time_spent",
      "completion_date": "completed_at",
      "external_user_id": "employee_id"
    }
  }
}
```

### Database Migration

**File:** `20260205_0200_add_external_training_integration.py`

Creates:

- `external_training_providers` table
- `external_category_mappings` table
- `external_user_mappings` table
- `external_training_sync_logs` table
- `external_training_imports` table

Indexes for performance:

- `idx_ext_provider_org`: Provider lookup by organization
- `idx_ext_provider_type`: Filter by provider type
- `idx_ext_mapping_external`: Quick category mapping lookup
- `idx_ext_user_internal`: Find user mappings by internal user
- `idx_sync_log_provider`: Sync history by provider
- `idx_ext_import_provider`: Import queue by provider

## Security

### Permissions Required

**Training Officer:**

- `training.manage`: Create/edit programs and requirements
- `training.view_all`: See every member's records, qualifications and certification alerts
- `training.view_analytics`: See department-wide shift-report analytics

**Member:**

- `training.view`: View own progress

### Multi-Tenant Isolation _(reviewed 2026-07-02)_

Every training record is scoped to an `organization_id`, and that scope is the
tenant boundary. The 2026-07-02 review enforced it at the **service layer** for
all by-ID mutations so it can't be forgotten in an endpoint:

- `TrainingSubmissionService.get_submission(submission_id, organization_id)` filters by org; every mutation path (review/update/delete) funnels through it. Do not add an unscoped variant.
- Training approval requires an org-matched token lookup — the token is not a
  standalone authorization boundary. `GET /training/sessions/approve/{token}`
  and `POST /training/sessions/approve/{token}` both require `training.manage`:
  the roster carries attendee PII, and approving writes members' training
  credit, which is the training officer's call rather than part of the
  `events.manage` grant that finalized the event (2026-09-29). The submit must
  cover the approval's whole roster exactly once, and is refused once the
  event has been reopened, cancelled or re-typed.
- A Training event's credit is written by Finalize Attendance on the event,
  under the event's row lock. `POST /training/sessions/{id}/finalize` and
  `/reopen` finalize and reopen that event's attendance rather than the
  session alone.
- External-import and enrollment paths validate the target `user_id` against the caller's organization before writing (`_verify_user_in_org`, `enroll_member`).
- xAPI actor-email lookup is org-scoped.

When adding a training endpoint that fetches or mutates a record by ID, scope
the query by `organization_id` in the **service method**, not just the handler.

### Data Validation

All inputs validated with Pydantic schemas:

- Required fields enforced
- Type checking automatic
- Range validation (e.g., `ge=0` for hours; `score` has no upper cap — percentage or points)
- Custom validators for business rules
- **Enum string fields** (`training_type`, `status`, `frequency`) are validated and lowercased against the model enums via `validate_enum_value` (`app/schemas/enum_validation.py`) — an invalid value returns `422`, not a `500` at flush (2026-07-02)

### Injection Prevention

- **SQL**: SQLAlchemy ORM with parameterized queries only; no raw SQL execution.
- **CSV formula injection**: report exports write through `SafeCsvWriter` (`app/utils/csv_export.py`), which prefixes cells beginning with `= + - @` (or tab/CR) so attacker-influenceable free-text can't execute when the export is opened in a spreadsheet (2026-07-02).
- **SSRF**: external-provider URLs are validated with `validate_integration_url()` — see "External Training Integration → Security".

### Actor / Audit Foreign Keys

Audit references (`created_by`, `updated_by`, `approved_by`, `reviewed_by`,
`verified_by`, `evaluated_by`, `evaluator_id`, etc.) use
`ForeignKey("users.id", ondelete="SET NULL")` so a user can be deleted without
being blocked by RESTRICT (MySQL error 1451); the historical record is kept and
the actor link is cleared. Every such column is `nullable=True` (CLAUDE.md
pitfall #2). See migration `20260702_0001`.
