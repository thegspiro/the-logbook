/**
 * Training type definitions
 */

import type {
  LeaveMonthRule,
  PracticalSkillsMethod,
  RequirementChangeScope,
  TrainingRecordSource,
} from '../constants/enums';
import type { Event } from './event';

export type TrainingType =
  | 'certification'
  | 'continuing_education'
  | 'skills_practice'
  | 'orientation'
  | 'refresher'
  | 'specialty'
  | 'policy_acknowledgment';

export type TrainingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'failed';

export type RequirementFrequency = 'annual' | 'biannual' | 'quarterly' | 'monthly' | 'one_time';

export type DueDateType =
  | 'calendar_period' // Due by end of calendar period (e.g., Dec 31st)
  | 'rolling' // Due X months from last completion
  | 'certification_period' // Due when certification expires
  | 'fixed_date'; // Due by a specific fixed date

/**
 * Training Session
 *
 * Links a training event with a training course.
 * When created, generates both an Event (for scheduling/RSVP/QR codes)
 * and a TrainingCourse record.
 */
export interface TrainingSession {
  id: string;
  organization_id?: string;
  event_id: string;
  course_id?: string;

  // Category and program linkage
  category_id?: string;
  program_id?: string;
  phase_id?: string;
  requirement_id?: string;

  // Training-specific details
  course_name: string;
  course_code?: string;
  training_type: TrainingType;
  credit_hours: number;
  instructor?: string;
  instructor_id?: string;
  co_instructors?: string[];
  apparatus_id?: string;
  max_participants?: number;

  // Certification details
  issues_certification?: boolean;
  certification_number_prefix?: string;
  issuing_agency?: string;
  expiration_months?: number;

  // Auto-completion & approval settings
  counts_toward_certification?: boolean;
  auto_create_records?: boolean;
  require_completion_confirmation?: boolean;
  approval_deadline_days?: number;

  // Finalization status
  is_finalized?: boolean;
  finalized_at?: string;
  finalized_by?: string;

  // Requirements
  prerequisites?: string[];
  materials_required?: string[];

  // Populated from Event
  event?: Event;

  // Stats
  registered_count?: number;
  checked_in_count?: number;
  completed_count?: number;

  created_at: string;
  updated_at: string;
  created_by?: string;
}

/**
 * Who a set of session-attendance requirements grades, as an event's
 * "Mandatory for": `everyone` is All members, otherwise `tier_ids` are
 * membership tier ids in ladder order. A requirement (or a membership word in
 * one) that no tier stands for is named in `unmapped`, with why, for the form
 * to say so rather than guess. From `POST /training/sessions/mandatory-tiers`.
 */
export interface MandatoryTiersUnmapped {
  requirement_id: string;
  name: string;
  reason: string;
  /**
   * It grades no member at all (it names no one, or is no longer active), so
   * it adds no one to Mandatory for. The others grade members no member type
   * stands for, and the note offers All members for them.
   */
  applies_to_no_one: boolean;
}

export interface MandatoryTiersResponse {
  everyone: boolean;
  tier_ids: string[];
  unmapped: MandatoryTiersUnmapped[];
  /**
   * The requirements the suggestion comes from: those that gave a tier, or
   * with `everyone` each that grades someone. One that maps only partly is
   * here and in `unmapped` both.
   */
  source_ids: string[];
}

// Training Category Types
export interface TrainingCategory {
  id: string;
  organization_id: string;
  name: string;
  code?: string;
  description?: string;
  color?: string; // Hex color like #FF5733
  parent_category_id?: string;
  sort_order: number;
  icon?: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface TrainingCategoryCreate {
  name: string;
  code?: string;
  description?: string;
  color?: string;
  parent_category_id?: string;
  sort_order?: number;
  icon?: string;
}

export interface TrainingCategoryUpdate {
  name?: string;
  code?: string;
  description?: string;
  color?: string;
  parent_category_id?: string;
  sort_order?: number;
  icon?: string;
  active?: boolean;
}

export interface TrainingCourse {
  id: string;
  organization_id: string;
  name: string;
  code?: string;
  description?: string;
  training_type: TrainingType;
  duration_hours?: number;
  credit_hours?: number;
  prerequisites?: string[];
  expiration_months?: number;
  /** Qualification code completing this course grants its holder. */
  grants_qualification?: string | null;
  instructor?: string;
  max_participants?: number;
  materials_required?: string[];
  category_ids?: string[]; // Categories this course belongs to
  program_id?: string; // Pipeline this course's cohorts enroll members in
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

// ==================== Multi-Class Courses (Syllabus & Cohorts) ====================

// Status enums come from the canonical source in constants/enums.ts
import type { CohortClassStatus, CohortMemberStatus, CohortStatus, DateRollPolicy } from '../constants/enums';
export type { CohortClassStatus, CohortMemberStatus, CohortStatus, DateRollPolicy };

/**
 * One class on a multi-class course's syllabus — e.g. one of the fifteen
 * subjects that make up a recruit school.
 *
 * A class is described *relative* to the course start (`day_offset` plus a local
 * wall-clock `start_time`); it becomes a real dated event only when a cohort is
 * generated from the course.
 */
export interface CourseClass {
  id: string;
  organization_id: string;
  course_id: string;
  class_course_id: string; // Catalog course taught in this class (required)
  sequence: number;
  section_name?: string; // Groups classes into pipeline phases
  title?: string; // Display override; defaults to the course name
  description?: string;
  day_offset: number; // Days from the cohort start date
  start_time?: string; // Local wall clock, "HH:MM"
  duration_minutes: number;
  credit_hours?: number;
  instructor_id?: string;
  instructor?: string;
  location_id?: string;
  location?: string;
  category_id?: string;
  requirement_id?: string;
  phase_id?: string;
  is_required: boolean;
  counts_toward_certification: boolean;
  active: boolean;
  created_at: string;
  updated_at?: string;
  created_by?: string;
  // Resolved from the linked catalog course for display
  class_course_name?: string;
  class_course_code?: string;
  class_course_active?: boolean;
}

export interface CourseClassCreate {
  class_course_id: string;
  sequence?: number | undefined;
  section_name?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  day_offset?: number | undefined;
  start_time?: string | undefined;
  duration_minutes?: number | undefined;
  credit_hours?: number | undefined;
  instructor_id?: string | undefined;
  instructor?: string | undefined;
  location_id?: string | undefined;
  location?: string | undefined;
  category_id?: string | undefined;
  requirement_id?: string | undefined;
  phase_id?: string | undefined;
  is_required?: boolean | undefined;
  counts_toward_certification?: boolean | undefined;
}

/** Fields an edit can empty: sent as null so the clear persists (pitfall #1). */
type ClearableCourseClassField = 'section_name' | 'title' | 'start_time' | 'credit_hours' | 'location_id';

export type CourseClassUpdate = Omit<Partial<CourseClassCreate>, ClearableCourseClassField> & {
  [K in ClearableCourseClassField]?: CourseClassCreate[K] | null;
} & { active?: boolean };

export interface CourseClassAutofill {
  meeting_days: number[]; // Weekday numbers, 0 = Monday
  start_weekday?: number | undefined;
  default_start_time?: string | undefined;
  default_duration_minutes?: number | undefined;
}

export interface CohortScheduleConfig {
  meeting_days?: number[] | undefined;
  default_start_time?: string | undefined;
  default_duration_minutes?: number | undefined;
  date_roll_policy?: DateRollPolicy | undefined;
  blackout_dates?: string[] | undefined; // ISO dates the schedule must skip
}

export interface CohortSchedulePreviewRequest extends CohortScheduleConfig {
  course_id: string;
  start_date: string;
  /** The cohort's room: every class without one of its own books it. */
  location_id?: string | undefined;
  /** Per-class edits so far, so the preview checks the room each class will book. */
  classes?: CohortClassOverride[] | undefined;
}

/** One computed class in a schedule preview — nothing is created yet. */
export interface PreviewClass {
  course_class_id: string;
  sequence: number;
  title: string;
  class_course_name?: string;
  section_name?: string;
  scheduled_start: string;
  scheduled_end: string;
  credit_hours?: number;
  instructor?: string;
  /** The room this class would book, already resolved by the backend. */
  location_id?: string | null;
  location_name?: string | null;
  /** Where the room came from: a per-class pick, the syllabus row, or the cohort. */
  location_source?: 'class' | 'syllabus' | 'cohort' | null;
  warnings: string[];
}

export interface CohortSchedulePreviewResponse {
  course_id: string;
  course_name: string;
  start_date: string;
  timezone: string;
  classes: PreviewClass[];
  suggested_blackout_dates: string[];
  warnings: string[];
}

/** An officer's edit to one previewed class, applied at generation. */
export interface CohortClassOverride {
  course_class_id: string;
  scheduled_start?: string | undefined;
  scheduled_end?: string | undefined;
  instructor_id?: string | undefined;
  location_id?: string | undefined;
  skip?: boolean | undefined;
}

/** One scheduled run of a multi-class course. */
export interface CourseCohort {
  id: string;
  organization_id: string;
  course_id: string;
  name: string;
  code?: string;
  description?: string;
  start_date: string;
  status: CohortStatus;
  program_id?: string;
  meeting_days?: number[];
  default_start_time?: string;
  default_duration_minutes?: number;
  date_roll_policy: DateRollPolicy;
  blackout_dates?: string[];
  location_id?: string;
  location?: string;
  requires_rsvp: boolean;
  auto_create_records: boolean;
  generated_at?: string;
  generated_by?: string;
  notes?: string;
  created_at: string;
  updated_at?: string;
  created_by?: string;
  course_name?: string;
  program_name?: string;
  class_count: number;
  member_count: number;
  end_date?: string;
}

/** A syllabus row materialized onto real dates, backed by an event. */
export interface CourseCohortClass {
  id: string;
  organization_id: string;
  cohort_id: string;
  course_class_id?: string; // Absent for ad-hoc classes
  sequence: number;
  title: string;
  description?: string;
  scheduled_start: string;
  scheduled_end: string;
  event_id?: string;
  training_session_id?: string;
  status: CohortClassStatus;
  class_course_id?: string;
  credit_hours?: number;
  instructor_id?: string;
  instructor?: string;
  location_id?: string;
  location?: string;
  category_id?: string;
  requirement_id?: string;
  phase_id?: string;
  counts_toward_certification: boolean;
  cancellation_reason?: string;
  created_at: string;
  updated_at?: string;
  class_course_name?: string;
  rsvp_count?: number;
  checked_in_count?: number;
}

export interface CourseCohortMember {
  id: string;
  organization_id: string;
  cohort_id: string;
  user_id: string;
  enrollment_id?: string;
  status: CohortMemberStatus;
  notes?: string;
  withdrawn_at?: string;
  added_at?: string;
  /** Legal name (first + last). */
  full_name?: string;
  /** Preferred (else first) + last name. */
  display_name?: string;
  email?: string;
  progress_percentage?: number;
  /** Classes held before this member joined that still need a decision. */
  missed_classes_pending?: number;
}

/** A class held before a late joiner was added, and what was decided for it. */
export interface CohortMissedClass {
  cohort_class_id: string;
  sequence: number;
  title: string;
  scheduled_start: string;
  scheduled_end: string;
  credit_hours?: number | null;
  resolution?: 'credited' | 'makeup_scheduled' | null;
  /** No decision yet, or the make-up session was cancelled. */
  pending: boolean;
  training_record_id?: string | null;
  makeup_class_id?: string | null;
  makeup_scheduled_start?: string | null;
  makeup_status?: string | null;
  recorded_at?: string | null;
}

export interface CohortMakeupCreate {
  scheduled_start: string;
  scheduled_end: string;
}

export interface CohortMissedClassDecisionResult {
  missed_class: CohortMissedClass;
  warnings: string[];
}

export interface CourseCohortDetail extends CourseCohort {
  classes: CourseCohortClass[];
  members: CourseCohortMember[];
}

export interface CourseCohortCreate extends CohortScheduleConfig {
  course_id: string;
  name: string;
  code?: string | undefined;
  description?: string | undefined;
  start_date: string;
  program_id?: string | undefined;
  generate_program?: boolean | undefined;
  classes?: CohortClassOverride[] | undefined;
  member_user_ids?: string[] | undefined;
  location_id?: string | undefined;
  location?: string | undefined;
  requires_rsvp?: boolean | undefined;
  auto_create_records?: boolean | undefined;
  notes?: string | undefined;
}

export interface CourseCohortUpdate {
  name?: string | undefined;
  code?: string | undefined;
  description?: string | undefined;
  status?: CohortStatus | undefined;
  location_id?: string | undefined;
  location?: string | undefined;
  notes?: string | undefined;
  blackout_dates?: string[] | undefined;
}

export interface CohortClassReschedule {
  scheduled_start: string;
  scheduled_end: string;
  instructor_id?: string | undefined;
  location_id?: string | undefined;
}

export interface CohortAdHocClassCreate {
  title: string;
  description?: string | undefined;
  class_course_id: string;
  scheduled_start: string;
  scheduled_end: string;
  credit_hours?: number | undefined;
  instructor_id?: string | undefined;
  instructor?: string | undefined;
  location_id?: string | undefined;
  location?: string | undefined;
  category_id?: string | undefined;
  requirement_id?: string | undefined;
  phase_id?: string | undefined;
  counts_toward_certification?: boolean | undefined;
  invite_roster?: boolean | undefined;
}

export interface CohortShiftRequest {
  days: number;
  from_sequence?: number | undefined;
}

export interface CohortMemberAdd {
  user_ids: string[];
  enroll_in_program?: boolean | undefined;
  invite_to_events?: boolean | undefined;
}

export interface CohortOperationResult {
  success_count: number;
  errors: string[];
  warnings: string[];
}

export interface TrainingCourseCreate {
  name: string;
  code?: string;
  description?: string;
  training_type: TrainingType;
  duration_hours?: number;
  credit_hours?: number;
  prerequisites?: string[];
  expiration_months?: number;
  /** Qualification code completing this course grants its holder. */
  grants_qualification?: string | null;
  instructor?: string;
  max_participants?: number;
  materials_required?: string[];
  category_ids?: string[];
}

export interface TrainingCourseUpdate {
  name?: string;
  code?: string | null;
  description?: string | null;
  training_type?: TrainingType;
  duration_hours?: number | null;
  credit_hours?: number | null;
  prerequisites?: string[];
  expiration_months?: number | null;
  /** Qualification code completing this course grants its holder. */
  grants_qualification?: string | null;
  instructor?: string | null;
  max_participants?: number | null;
  materials_required?: string[];
  category_ids?: string[];
  active?: boolean;
}

export interface TrainingRecord {
  id: string;
  organization_id: string;
  user_id: string;
  course_id?: string;
  category_id?: string;
  course_name: string;
  course_code?: string;
  training_type: TrainingType;
  scheduled_date?: string;
  completion_date?: string;
  expiration_date?: string;
  hours_completed: number;
  credit_hours?: number;
  certification_number?: string;
  issuing_agency?: string;
  status: TrainingStatus;
  score?: number;
  passing_score?: number;
  passed?: boolean;
  instructor?: string;
  location?: string;
  location_id?: string;
  apparatus_id?: string;
  external_provider_id?: string;
  external_record_id?: string;
  /** Set by the server when attendance finalize wrote this record. */
  source_event_id?: string | null;
  /** Set when an officer voided the record; the reason is the member's to read. */
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  /**
   * Where the record came from, worked out by the server for record lists:
   * a provider sync ("Target Solutions"), the Historical Data Import
   * ("Imported") or The Logbook itself. Absent on a create or edit reply.
   */
  source?: TrainingRecordSource | null;
  source_label?: string | null;
  notes?: string;
  attachments?: string[];
  rank_at_completion?: string;
  station_at_completion?: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface TrainingRecordCreate {
  user_id: string;
  course_id?: string;
  category_id?: string;
  course_name: string;
  course_code?: string;
  training_type: TrainingType;
  scheduled_date?: string;
  completion_date?: string;
  expiration_date?: string;
  hours_completed: number;
  credit_hours?: number;
  certification_number?: string;
  issuing_agency?: string;
  status?: TrainingStatus;
  score?: number;
  passing_score?: number;
  passed?: boolean;
  instructor?: string;
  location?: string;
  notes?: string;
  rank_at_completion?: string;
  station_at_completion?: string;
}

export interface TrainingRecordUpdate {
  course_name?: string;
  course_code?: string;
  training_type?: TrainingType;
  category_id?: string | undefined;
  scheduled_date?: string;
  completion_date?: string;
  /** `null` clears it: an update omits a key to leave the value alone. */
  expiration_date?: string | null | undefined;
  hours_completed?: number;
  credit_hours?: number | null;
  certification_number?: string | null | undefined;
  issuing_agency?: string | null | undefined;
  status?: TrainingStatus;
  score?: number;
  passing_score?: number;
  passed?: boolean;
  instructor?: string | null | undefined;
  location?: string | null | undefined;
  notes?: string;
  rank_at_completion?: string | undefined;
  station_at_completion?: string | undefined;
}

// Bulk Training Record Creation
export interface BulkTrainingRecordEntry {
  user_id: string;
  course_name: string;
  course_code?: string;
  course_id?: string;
  category_id?: string;
  training_type?: string;
  completion_date?: string;
  expiration_date?: string;
  hours_completed: number;
  credit_hours?: number;
  certification_number?: string;
  issuing_agency?: string;
  status?: string;
  score?: number;
  passing_score?: number;
  passed?: boolean;
  instructor?: string;
  location?: string;
  notes?: string;
}

export interface BulkTrainingRecordCreate {
  records: BulkTrainingRecordEntry[];
  skip_duplicates?: boolean;
  override_duplicates?: boolean;
}

export interface DuplicateWarning {
  user_id: string;
  course_name: string;
  completion_date?: string;
  existing_record_id: string;
  existing_completion_date?: string;
  message: string;
}

export interface BulkTrainingRecordResult {
  total: number;
  created: number;
  skipped: number;
  failed: number;
  duplicate_warnings: DuplicateWarning[];
  errors: string[];
  created_record_ids: string[];
}

// Compliance Summary
export interface ComplianceSummary {
  user_id: string;
  requirements_met: number;
  requirements_total: number;
  certs_expiring_soon: number;
  certs_expired: number;
  /**
   * The member's compliance matrix standing: green compliant, yellow at risk,
   * red non-compliant. `not_applicable`: no requirement grades the member,
   * whatever their certificates say. `not_current_member`: the member has
   * left (their account status is not a current one), so they are not graded
   * and the compliance matrix has no row for them. The certificate counts
   * above are informational and do not set it.
   */
  compliance_status: 'green' | 'yellow' | 'red' | 'exempt' | 'not_applicable' | 'not_current_member';
  compliance_label: string;
  hours_this_year: number;
  active_certifications: number;
  is_exempt?: boolean | undefined;
}

/**
 * One step of a CHECKLIST requirement.
 *
 * Steps used to be bare strings. They carry an id so ticking one survives the
 * list being reordered or a neighbour reworded, and `member_visible` so a
 * department can keep some steps officer-only — a background check coming back,
 * references being called — without hiding the whole requirement from the
 * member it applies to.
 */
export interface ChecklistItem {
  id: string;
  text: string;
  member_visible: boolean;
  /** Member may report completion; an officer must still validate it. */
  member_can_complete?: boolean;
}

/** One kind of record that names a requirement, as the delete dialog lists it. */
export interface TrainingRequirementReference {
  kind: string;
  label: string;
  count: number;
  /** What a permanent delete does: deletes these rows, or keeps them without the link. */
  on_delete: 'removed' | 'unlinked';
}

/** What uses a requirement — GET /training/requirements/{id}/deletion-impact. */
export interface TrainingRequirementDeletionImpact {
  requirement_id: string;
  name: string;
  active: boolean;
  /** Zero means an ordinary delete removes it; otherwise an ordinary delete deactivates it. */
  total: number;
  references: TrainingRequirementReference[];
}

export interface TrainingRequirement {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  requirement_type: RequirementType;
  source: RequirementSource;
  registry_name?: string;
  registry_code?: string;
  is_editable?: boolean;
  // Opt-in: may imported/external training (e.g. Vector Solutions) auto-credit
  // this requirement by category? Off by default — in-house delivery only.
  allows_external_credit?: boolean;
  shift_credited?: boolean;
  /** The one seat a shift-credited Hours or Shifts requirement counts; null counts every shift. */
  credited_seat?: string | null;
  training_type?: TrainingType;
  // Requirement quantities (field used depends on requirement_type)
  required_hours?: number;
  required_courses?: string[];
  required_shifts?: number;
  required_calls?: number;
  required_transports?: number | null;
  required_refusals?: number | null;
  /** Session attendance: the share (1-100) of linked sessions to attend. */
  required_attendance_pct?: number | null;
  /** Session attendance: may the Chief override it for a member? */
  allows_chief_override?: boolean;
  /** Evaluated shifts: count only evaluations with no item at the form's lowest rating. */
  evaluation_excludes_lowest_rating?: boolean;
  required_call_types?: string[];
  required_skills?: string[];
  checklist_items?: ChecklistItem[];
  passing_score?: number;
  max_attempts?: number;
  frequency: RequirementFrequency;
  year?: number;
  applies_to_all: boolean;
  required_roles?: string[];
  required_positions?: string[];
  required_membership_types?: string[];
  // Grandfathering. No cutoff: applies to everyone. Cutoff without a deadline:
  // members who joined before it are exempt. Cutoff with a deadline: they have
  // until the deadline, and an unmet one does not count against them before it.
  new_member_cutoff_date?: string | null;
  existing_member_deadline?: string | null;
  // Read-only, set by a "new members only" edit on the original: it grades
  // only members who joined before this date.
  applies_to_joined_before?: string | null;
  start_date?: string;
  due_date?: string;
  time_limit_days?: number;
  // Due date calculation fields
  due_date_type: DueDateType;
  rolling_period_months?: number;
  period_start_month?: number;
  period_start_day?: number;
  period_end_month?: number;
  period_end_day?: number;
  // Evaluation period: null = inherit org default, true = count current month,
  // false = stop at end of previous month
  include_current_month?: boolean | null;
  // Freshness window: a completion older than this many days doesn't count
  recency_days?: number;
  // Days out of compliance before the chief's monthly email names a member;
  // null never escalates, 0 escalates at the next month-end
  escalate_after_days?: number | null;
  category_ids?: string[];
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
  // Non-blocking backend warning when the requirement has no target for its
  // type (e.g. a Course requirement with no course linked), so it can never be
  // completed. Present only when misconfigured; otherwise null/undefined.
  config_warning?: string | null;
}

export interface TrainingRequirementCreate {
  name: string;
  description?: string | null | undefined;
  requirement_type: RequirementType;
  source?: RequirementSource | undefined;
  registry_name?: string | undefined;
  registry_code?: string | undefined;
  is_editable?: boolean | undefined;
  allows_external_credit?: boolean | undefined;
  /** May shift attendance satisfy it on the Shift Compliance report? Omitted on create, the type decides. */
  shift_credited?: boolean | undefined;
  /** Count only shifts held in this seat; `null` counts every shift. */
  credited_seat?: string | null | undefined;
  /** `null` means every training type counts. */
  training_type?: TrainingType | null | undefined;
  required_hours?: number | null | undefined;
  required_courses?: string[] | undefined;
  required_shifts?: number | null | undefined;
  required_calls?: number | null | undefined;
  required_transports?: number | null | undefined;
  required_refusals?: number | null | undefined;
  required_attendance_pct?: number | null | undefined;
  allows_chief_override?: boolean | undefined;
  evaluation_excludes_lowest_rating?: boolean | undefined;
  required_call_types?: string[] | undefined;
  required_skills?: string[] | undefined;
  checklist_items?: ChecklistItem[] | null | undefined;
  passing_score?: number | null | undefined;
  max_attempts?: number | null | undefined;
  frequency: RequirementFrequency;
  year?: number | null | undefined;
  applies_to_all?: boolean | undefined;
  required_roles?: string[] | undefined;
  required_positions?: string[] | undefined;
  required_membership_types?: string[] | undefined;
  new_member_cutoff_date?: string | null | undefined;
  existing_member_deadline?: string | null | undefined;
  start_date?: string | null | undefined;
  due_date?: string | null | undefined;
  time_limit_days?: number | undefined;
  // Due date calculation fields
  due_date_type?: DueDateType | undefined;
  rolling_period_months?: number | undefined;
  period_start_month?: number | undefined;
  period_start_day?: number | undefined;
  period_end_month?: number | null | undefined;
  period_end_day?: number | null | undefined;
  include_current_month?: boolean | null | undefined;
  // Freshness window: a completion older than this many days doesn't count
  recency_days?: number | null | undefined;
  escalate_after_days?: number | null | undefined;
  category_ids?: string[] | undefined;
}

export interface TrainingRequirementUpdate {
  // Not stored. `new_members_only` keeps the requirement as it is for members
  // who joined before `effective_date` and creates a copy carrying the edit for
  // everyone after; the response is that copy.
  apply_to?: RequirementChangeScope | undefined;
  effective_date?: string | undefined;
  name?: string;
  description?: string | null | undefined;
  requirement_type?: RequirementType;
  source?: RequirementSource | undefined;
  registry_name?: string | undefined;
  registry_code?: string | undefined;
  is_editable?: boolean | undefined;
  allows_external_credit?: boolean | undefined;
  /** May shift attendance satisfy it on the Shift Compliance report? Omitted on create, the type decides. */
  shift_credited?: boolean | undefined;
  /** Count only shifts held in this seat; `null` counts every shift. */
  credited_seat?: string | null | undefined;
  /** `null` means every training type counts. */
  training_type?: TrainingType | null | undefined;
  required_hours?: number | null | undefined;
  required_courses?: string[] | undefined;
  required_shifts?: number | null | undefined;
  required_calls?: number | null | undefined;
  required_transports?: number | null | undefined;
  required_refusals?: number | null | undefined;
  required_attendance_pct?: number | null | undefined;
  allows_chief_override?: boolean | undefined;
  evaluation_excludes_lowest_rating?: boolean | undefined;
  required_call_types?: string[] | undefined;
  required_skills?: string[] | undefined;
  checklist_items?: ChecklistItem[] | null | undefined;
  passing_score?: number | null | undefined;
  max_attempts?: number | null | undefined;
  frequency?: RequirementFrequency;
  year?: number | null | undefined;
  applies_to_all?: boolean | undefined;
  required_roles?: string[] | undefined;
  required_positions?: string[] | undefined;
  required_membership_types?: string[] | undefined;
  new_member_cutoff_date?: string | null | undefined;
  existing_member_deadline?: string | null | undefined;
  start_date?: string | null | undefined;
  due_date?: string | null | undefined;
  time_limit_days?: number | undefined;
  // Due date calculation fields
  due_date_type?: DueDateType | undefined;
  rolling_period_months?: number | undefined;
  period_start_month?: number | undefined;
  period_start_day?: number | undefined;
  period_end_month?: number | null | undefined;
  period_end_day?: number | null | undefined;
  include_current_month?: boolean | null | undefined;
  // Freshness window: a completion older than this many days doesn't count
  recency_days?: number | null | undefined;
  escalate_after_days?: number | null | undefined;
  category_ids?: string[] | undefined;
  active?: boolean;
}

export interface UserTrainingStats {
  user_id: string;
  total_hours: number;
  hours_this_year: number;
  total_certifications: number;
  active_certifications: number;
  expiring_soon: number;
  expired: number;
  completed_courses: number;
}

export interface TrainingHoursSummary {
  training_type: TrainingType;
  total_hours: number;
  record_count: number;
}

export interface TrainingReport {
  user_id?: string;
  start_date: string;
  end_date: string;
  total_hours: number;
  hours_by_type: TrainingHoursSummary[];
  records: TrainingRecord[];
  requirements_met: string[];
  requirements_pending: string[];
}

export interface RequirementProgress {
  requirement_id: string;
  requirement_name: string;
  required_hours?: number;
  completed_hours: number;
  percentage_complete: number;
  is_complete: boolean;
  due_date?: string;
  due_date_type?: DueDateType;
  days_until_due?: number; // Negative if overdue
  /** Set while an existing member's catch-up period runs; due_date matches it. */
  catch_up_deadline?: string | null;
  /** No session of a session-attendance requirement held yet: neither complete nor not. */
  not_applicable?: boolean;
}

// ==================== Training Program Types ====================

export type RequirementType =
  | 'hours'
  | 'courses'
  | 'certification'
  | 'shifts'
  | 'calls'
  | 'skills_evaluation'
  | 'checklist'
  | 'knowledge_test'
  // Credited by submitted shift evaluations.
  | 'evaluated_shifts'
  | 'transports'
  | 'refusals'
  // Attend a share of the sessions linked to the requirement.
  | 'session_attendance'
  // Calls recorded on submitted shift evaluations, against required_calls.
  // 'calls' stays credited by shift reports, so neither counts the other's.
  | 'evaluated_calls';

export type RequirementSource = 'department' | 'state' | 'national';

export type ProgramStructureType = 'sequential' | 'phases' | 'flexible';

export type EnrollmentStatus = 'active' | 'completed' | 'expired' | 'on_hold' | 'withdrawn' | 'failed';

/** Every enrollment status, in the order a status filter should offer them. */
export const ENROLLMENT_STATUSES: readonly EnrollmentStatus[] = [
  'active',
  'completed',
  'expired',
  'on_hold',
  'withdrawn',
  'failed',
];

export type RequirementProgressStatus = 'not_started' | 'in_progress' | 'completed' | 'verified' | 'waived';

/**
 * TrainingRequirementEnhanced is now unified with TrainingRequirement,
 * which includes all requirement type fields (shifts, calls, skills, etc.).
 */
export type TrainingRequirementEnhanced = TrainingRequirement;

export type TrainingRequirementEnhancedCreate = TrainingRequirementCreate;

/**
 * When a program warns an enrolled member about their completion deadline.
 * `days_before_deadline` defaults to the program's own `warning_days_before`
 * plus 14- and 7-day follow-ups; `send_if_below_percentage` suppresses the
 * warning for members already at or above that completion mark.
 */
export interface ReminderConditions {
  days_before_deadline?: number[] | undefined;
  send_if_below_percentage?: number | undefined;
}

export interface PrerequisiteProgramSummary {
  id: string;
  name: string;
  /**
   * False while the prerequisite pipeline is deactivated: still stored, but not
   * enforced until it is reactivated. Absent on summaries built client-side
   * from the active program list.
   */
  active?: boolean | undefined;
}

// Training Program
export interface TrainingProgram {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  code?: string;
  version: number;
  target_position?: string;
  target_roles?: string[];
  structure_type: ProgramStructureType;
  /** Members currently on this pipeline, withdrawn enrollments excluded. */
  enrolled_count: number;
  /** Programs a member must have completed before enrolling in this one. */
  prerequisite_program_ids?: string[];
  /** Names for the ids above; a since-deleted program is left out. */
  prerequisite_programs?: PrerequisiteProgramSummary[];
  allows_concurrent_enrollment: boolean;
  time_limit_days?: number;
  warning_days_before: number;
  reminder_conditions?: ReminderConditions;
  is_template: boolean;
  active: boolean;
  recert_enabled: boolean;
  recert_interval_months?: number;
  recert_anchor_month?: number;
  recert_anchor_day?: number;
  /** The shift evaluation form members enrolled in this program are evaluated on. */
  shift_evaluation_template_id?: string | null;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface TrainingProgramCreate {
  name: string;
  description?: string | undefined;
  code?: string | undefined;
  target_position?: string | undefined;
  target_roles?: string[] | undefined;
  structure_type?: ProgramStructureType | undefined;
  prerequisite_program_ids?: string[] | undefined;
  allows_concurrent_enrollment?: boolean | undefined;
  time_limit_days?: number | undefined;
  warning_days_before?: number | undefined;
  reminder_conditions?: ReminderConditions | undefined;
  is_template?: boolean | undefined;
  recert_enabled?: boolean | undefined;
  recert_interval_months?: number | undefined;
  recert_anchor_month?: number | undefined;
  recert_anchor_day?: number | undefined;
  shift_evaluation_template_id?: string | undefined;
}

export interface ProgramPhase {
  id: string;
  program_id: string;
  phase_number: number;
  name: string;
  description?: string;
  prerequisite_phase_ids?: string[];
  requires_manual_advancement: boolean;
  time_limit_days?: number;
  created_at: string;
  updated_at: string;
}

export interface ProgramPhaseCreate {
  program_id: string;
  phase_number: number;
  name: string;
  description?: string | undefined;
  prerequisite_phase_ids?: string[] | undefined;
  requires_manual_advancement?: boolean | undefined;
  time_limit_days?: number | undefined;
}

export interface ProgramRequirement {
  id: string;
  program_id: string;
  phase_id?: string;
  requirement_id: string;
  is_required: boolean;
  is_prerequisite: boolean;
  sort_order: number;
  // False when an existing department requirement was linked in rather than
  // created for this program: editing it changes the department's copy, and
  // unlinking leaves that copy in place.
  owns_requirement?: boolean;
  /** Shown to members in place of the requirement's own description. */
  program_specific_description?: string | null;
  /** Due this many days after a member enrolls; null for no due date. */
  custom_deadline_days?: number | null;
  /** Emailed to the member once, when they complete the requirement. */
  notification_message?: string | null;
  created_at: string;
  requirement?: TrainingRequirementEnhanced;
}

export interface ProgramRequirementCreate {
  program_id: string;
  phase_id?: string | undefined;
  requirement_id: string;
  is_required?: boolean;
  is_prerequisite?: boolean;
  // Send true only when this caller just created `requirement_id` for the
  // program — it lets unlinking delete the requirement as well.
  owns_requirement?: boolean;
  // Not stored. False waives the requirement for every member already enrolled
  // (active or on hold), so only later enrollees must complete it. Omitted
  // means true, which is what adding a requirement always did.
  apply_to_current_enrollments?: boolean;
  sort_order?: number;
  program_specific_description?: string | undefined;
  custom_deadline_days?: number | undefined;
  notification_message?: string | undefined;
}

export interface ProgramRequirementUpdate {
  is_required?: boolean;
  is_prerequisite?: boolean;
  sort_order?: number;
  phase_id?: string | null;
  // Omitted leaves the stored value alone; null clears it.
  program_specific_description?: string | null;
  custom_deadline_days?: number | null;
  notification_message?: string | null;
}

export interface TrainingProgramUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  code?: string | null | undefined;
  target_position?: string | null | undefined;
  structure_type?: ProgramStructureType | undefined;
  time_limit_days?: number | null | undefined;
  // NOT NULL on the server: it can be changed but not cleared.
  warning_days_before?: number | undefined;
  reminder_conditions?: ReminderConditions | undefined;
  is_template?: boolean | undefined;
  active?: boolean | undefined;
  recert_enabled?: boolean | undefined;
  recert_interval_months?: number | null | undefined;
  recert_anchor_month?: number | null | undefined;
  recert_anchor_day?: number | null | undefined;
  /** Omit to leave alone; `[]` or `null` clears every prerequisite. */
  prerequisite_program_ids?: string[] | null | undefined;
  allows_concurrent_enrollment?: boolean | undefined;
  /** Omit to leave alone; `null` removes the program's evaluation form. */
  shift_evaluation_template_id?: string | null | undefined;
}

export interface ProgramPhaseUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  time_limit_days?: number | null | undefined;
  requires_manual_advancement?: boolean | undefined;
  /** Phases in the same program that must be finished before this one opens. */
  prerequisite_phase_ids?: string[] | undefined;
}

export type MilestoneItemType = 'course' | 'skill_test' | 'knowledge_test';
export type MilestoneMatchMode = 'all' | 'any';

/** A course, skills test (skill template) or knowledge test a milestone waits for. */
export interface MilestoneItemInput {
  item_type: MilestoneItemType;
  item_id: string;
}

export interface MilestoneItem extends MilestoneItemInput {
  id: string;
  /** Null when the course or test can no longer be read. */
  name?: string | null;
}

export interface MilestoneRecipientLabel {
  id: string;
  name?: string | null;
}

export interface ProgramMilestoneUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  /** null removes the percentage, leaving the milestone to its items. */
  completion_percentage_threshold?: number | null | undefined;
  notification_message?: string | null | undefined;
  /** Replaces the whole set when sent. */
  items?: MilestoneItemInput[] | undefined;
  item_match_mode?: MilestoneMatchMode | undefined;
  counts_prior_completions?: boolean | undefined;
  notify_member?: boolean | undefined;
  notify_position_ids?: string[] | undefined;
  notify_user_ids?: string[] | undefined;
  officer_message?: string | null | undefined;
}

export interface MilestoneOption {
  id: string;
  name: string;
  detail?: string | null;
}

/** Everything the milestone editor offers to pick from. */
export interface MilestoneOptions {
  courses: MilestoneOption[];
  skill_tests: MilestoneOption[];
  knowledge_tests: MilestoneOption[];
  positions: MilestoneOption[];
  members: MilestoneOption[];
}

export interface MilestoneItemStatus {
  item_type: MilestoneItemType;
  item_id: string;
  name?: string | null;
  completed: boolean;
}

/** Where a member stands on one milestone of their enrollment. */
export interface MemberMilestoneStatus {
  id: string;
  name: string;
  description?: string | null;
  phase_id?: string | null;
  completion_percentage_threshold?: number | null;
  percentage_met: boolean;
  item_match_mode: MilestoneMatchMode;
  items: MilestoneItemStatus[];
  /** Reached this cycle, whether or not anyone was told. */
  reached: boolean;
  reached_at?: string | null;
}

export type EligibilityStatus = 'eligible' | 'enrolled' | 'prerequisite' | 'concurrent';

export interface MemberEligibility {
  user_id: string;
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
  membership_number?: string | null;
  eligible: boolean;
  status: EligibilityStatus;
  reason?: string | null;
}

export interface SampleTemplateSummary {
  key: string;
  name: string;
  description?: string | null;
  code?: string | null;
  target_position?: string | null;
  structure_type: string;
  phase_count: number;
  requirement_count: number;
  time_limit_days?: number | null;
}

export interface ProgramMilestone {
  id: string;
  program_id: string;
  phase_id?: string | null;
  name: string;
  description?: string | null;
  /** Null for a milestone that waits only on its items. */
  completion_percentage_threshold?: number | null;
  notification_message?: string | null;
  created_at: string;
  items?: MilestoneItem[];
  item_match_mode?: MilestoneMatchMode;
  counts_prior_completions?: boolean;
  notify_member?: boolean;
  /** Officer data: empty when a member views the program. */
  notify_positions?: MilestoneRecipientLabel[];
  notify_users?: MilestoneRecipientLabel[];
  officer_message?: string | null;
}

export interface ProgramMilestoneCreate {
  program_id: string;
  phase_id?: string | undefined;
  name: string;
  description?: string | undefined;
  completion_percentage_threshold?: number | undefined;
  notification_message?: string | undefined;
  items?: MilestoneItemInput[] | undefined;
  item_match_mode?: MilestoneMatchMode | undefined;
  counts_prior_completions?: boolean | undefined;
  notify_member?: boolean | undefined;
  notify_position_ids?: string[] | undefined;
  notify_user_ids?: string[] | undefined;
  officer_message?: string | undefined;
}

export interface ProgramEnrollment {
  id: string;
  user_id: string;
  program_id: string;
  enrolled_at: string;
  target_completion_date?: string;
  current_phase_id?: string;
  progress_percentage: number;
  status: EnrollmentStatus;
  completed_at?: string;
  /**
   * An officer's reason for completing the enrollment by hand; null for an
   * automatic completion. The API blanks it for a member reading their own
   * enrollment, and the UI shows it only to training.manage holders.
   */
  completion_reason?: string | null;
  deadline_warning_sent: boolean;
  next_recert_reset_at?: string;
  last_recert_reset_at?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
  program?: TrainingProgram;
  current_phase?: ProgramPhase;
}

export interface ProgramEnrollmentCreate {
  user_id: string;
  program_id: string;
  target_completion_date?: string;
  notes?: string;
}

/** Structured notes on a requirement progress row (JSON in the API). */
export interface RequirementProgressNotes {
  /** Most recent knowledge/skills test score (0-100) */
  latest_score?: number;
  /** Whether the latest recorded score passed */
  passed?: boolean;
  /** Passing threshold used for the latest score */
  passing_score?: number;
  test_attempts?: Array<{
    score: number;
    passed: boolean;
    recorded_at: string;
    recorded_by?: string | null;
  }>;
  /** Ids of the checklist steps an officer has ticked off */
  checklist_done?: string[];
  /** Member-reported checklist steps awaiting officer validation. */
  checklist_claimed?: string[];
  [key: string]: unknown;
}

export interface RequirementProgressRecord {
  id: string;
  enrollment_id: string;
  requirement_id: string;
  status: RequirementProgressStatus;
  progress_value: number;
  progress_percentage: number;
  progress_notes?: RequirementProgressNotes | null;
  started_at?: string;
  completed_at?: string;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
  updated_at: string;
  requirement?: TrainingRequirementEnhanced;
  /**
   * A linked department requirement: the row is the member's compliance
   * result, read live, and the program cannot mark it off (it can only waive
   * it). Sent by the enrollment progress read.
   */
  reads_compliance?: boolean;
  /**
   * The program's settings for this requirement, from the enrollment progress
   * read. `due_date` is a calendar date ("YYYY-MM-DD") — the member's
   * enrollment plus the program's due-after days, on the department's
   * calendar — and `is_overdue` is the server's verdict against the
   * department's today. Never re-derived here (CLAUDE.md pitfall #29).
   */
  program_specific_description?: string | null;
  due_date?: string | null;
  is_overdue?: boolean;
}

export interface RequirementProgressUpdate {
  status?: RequirementProgressStatus;
  progress_value?: number;
  progress_notes?: RequirementProgressNotes | null;
  verified_by?: string;
  /** Officer-entered knowledge/skills test score (0-100); pass/fail derived */
  test_score?: number;
  /**
   * The full set of ticked checklist step ids. Sent whole rather than as a
   * single toggle so a retry cannot leave a step half-applied.
   */
  checklist_done?: string[];
  checklist_claimed?: string[];
}

export interface ProgramWithDetails extends TrainingProgram {
  phases: ProgramPhase[];
  requirements: TrainingRequirementEnhanced[];
  milestones: ProgramMilestone[];
  total_requirements: number;
  total_required: number;
}

export interface MemberProgramProgress {
  enrollment: ProgramEnrollment;
  program: TrainingProgram;
  current_phase?: ProgramPhase;
  requirement_progress: RequirementProgressRecord[];
  completed_requirements: number;
  total_requirements: number;
  next_milestones: ProgramMilestone[];
  /** Every milestone with the member's standing on it. */
  milestones?: MemberMilestoneStatus[];
  time_remaining_days?: number;
  is_behind_schedule: boolean;
  /**
   * Requirement id -> names of the prerequisites still blocking it. Present so
   * a gated step can be greyed out with the reason instead of being offered and
   * then refused by the API.
   */
  locked_requirements?: Record<string, string[]>;
  /**
   * Nothing counts toward completing this pipeline (every required item is
   * inactive, or none is required). The server completes nobody then, so the
   * enrollment's percentage and "N of M" mean nothing: show this instead.
   */
  no_active_requirements?: boolean;
  /** Phases whose required items are all inactive: none of them completes. */
  phases_without_active_requirements?: string[];
}

export interface RegistryImportResult {
  registry_name: string;
  imported_count: number;
  categories_created?: number;
  skipped_count: number;
  errors: string[];
  last_updated?: string;
  source_url?: string;
}

/** What a program import creates — the same shape on a dry run and a real one. */
export interface ProgramImportSummary {
  program_name: string;
  structure_type: string;
  phase_count: number;
  phases: Array<{
    phase_number: number;
    name: string;
    requirement_count: number;
    milestone_count: number;
  }>;
  program_requirement_count: number;
  milestone_count: number;
  /** Requirements the department does not have yet; the import creates them. */
  requirements_created: string[];
  /** Existing department requirements the program will link to. */
  requirements_reused: string[];
  /** Milestone items ("Milestone: item") with no match here; left off. */
  unmatched_milestone_items?: string[];
}

export interface ProgramImportPreview {
  success: boolean;
  dry_run: true;
  summary: ProgramImportSummary;
}

export interface ProgramImportResult {
  success: boolean;
  dry_run: false;
  program_id: string;
  program_name: string;
  summary: ProgramImportSummary;
  message: string;
}

export interface RegistryInfo {
  key: string;
  name: string;
  description: string;
  last_updated?: string;
  source_url?: string;
  requirement_count: number;
}

export interface RegistryRequirementPreview {
  registry_code?: string | null;
  name: string;
  description?: string | null;
  requirement_type: string;
  required_hours?: number | null;
  frequency?: string | null;
  already_imported: boolean;
  sections?: string[];
}

// Bulk Enrollment
export interface BulkEnrollmentRequest {
  user_ids: string[];
  target_completion_date?: string | undefined;
}

export interface BulkEnrollmentResponse {
  success_count: number;
  enrolled_users: string[];
  errors: string[];
}

// Enrollment enriched with the member's display info (program detail view).
export interface ProgramEnrollmentWithUser extends ProgramEnrollment {
  user_name: string;
  user_email?: string;
}

// Atomic program build (create-pipeline wizard) — one nested payload persisted
// in a single backend transaction.
/** Links an existing department requirement into a phase during program build. */
export interface ProgramBuildRequirementLink {
  requirement_id: string;
  is_required: boolean;
  sort_order: number;
  program_specific_description?: string | undefined;
  custom_deadline_days?: number | undefined;
  notification_message?: string | undefined;
}

/** Defines a new program-specific requirement during program build. */
export interface ProgramBuildRequirementInput {
  name: string;
  description?: string | undefined;
  requirement_type: RequirementType;
  frequency: RequirementFrequency;
  required_hours?: number | undefined;
  required_shifts?: number | undefined;
  required_calls?: number | undefined;
  required_transports?: number | undefined;
  required_refusals?: number | undefined;
  evaluation_excludes_lowest_rating?: boolean | undefined;
  passing_score?: number | undefined;
  max_attempts?: number | undefined;
  checklist_items?: ChecklistItem[] | undefined;
  // Course-library ids satisfying a `courses` or `certification` requirement.
  required_courses?: string[] | undefined;
  // Freshness window: a completion older than this many days doesn't count.
  recency_days?: number | undefined;
  allows_external_credit?: boolean | undefined;
  is_required: boolean;
  sort_order: number;
  program_specific_description?: string | undefined;
  custom_deadline_days?: number | undefined;
  notification_message?: string | undefined;
}

export interface ProgramBuildMilestoneInput {
  name: string;
  description?: string | undefined;
  completion_percentage_threshold: number;
  notification_message?: string | undefined;
}

export interface ProgramBuildPhaseInput {
  phase_number: number;
  name: string;
  description?: string | undefined;
  time_limit_days?: number | undefined;
  requires_manual_advancement: boolean;
  // Each entry either links an existing requirement or defines a new one —
  // never both; the backend rejects a payload carrying an id and a name.
  requirements: (ProgramBuildRequirementInput | ProgramBuildRequirementLink)[];
  milestones: ProgramBuildMilestoneInput[];
}

export interface ProgramBuildRequest {
  program: TrainingProgramCreate;
  phases: ProgramBuildPhaseInput[];
  // Requirements and milestones that belong to the program itself rather than
  // to a phase — what a flexible (no-phase) program is made of.
  requirements?: (ProgramBuildRequirementInput | ProgramBuildRequirementLink)[];
  milestones?: ProgramBuildMilestoneInput[];
}

// ==================== External Training Integration Types ====================

export type ExternalProviderType =
  'vector_solutions' | 'target_solutions' | 'lexipol' | 'i_am_responding' | 'custom_api';

export type SyncStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'partial';

export type ImportStatus = 'pending' | 'imported' | 'failed' | 'skipped' | 'duplicate';

export interface ExternalProviderConfig {
  // Vector Solutions / TargetSolutions specific
  site_id?: string | undefined; // Required for Vector Solutions - the TS site identifier
  page_size?: number; // Max records per page (Vector Solutions max: 1000)
  date_filter_param?: string; // Custom date filter parameter name

  // General endpoint overrides
  records_endpoint?: string; // Override the default records endpoint path
  users_endpoint?: string; // Override the default users endpoint path
  categories_endpoint?: string; // Override the default categories endpoint path
  test_endpoint?: string; // Override the default connection test endpoint

  // Custom API support
  param_mapping?: Record<string, string>; // Map standard param names to provider-specific names
  field_mapping?: Record<string, string>; // Map standard field names to provider-specific names
  records_path?: string; // JSON path to records array in response (e.g. "data.records")
  additional_headers?: Record<string, string>;
  date_format?: string;

  // Daily 30-day review time ("HH:MM", department timezone); Target Solutions
  review_time?: string | null | undefined;
}

export interface ExternalTrainingProvider {
  id: string;
  organization_id: string;
  name: string;
  provider_type: ExternalProviderType;
  description?: string;
  api_base_url?: string;
  auth_type: 'api_key' | 'oauth2' | 'basic';
  config?: ExternalProviderConfig;
  auto_sync_enabled: boolean;
  sync_interval_hours: number;
  default_category_id?: string;
  active: boolean;
  connection_verified: boolean;
  last_connection_test?: string;
  connection_error?: string;
  last_sync_at?: string;
  next_sync_at?: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface ExternalTrainingProviderCreate {
  name: string;
  provider_type: ExternalProviderType;
  description?: string | undefined;
  api_base_url?: string | undefined;
  api_key?: string | undefined;
  api_secret?: string | undefined;
  client_id?: string | undefined;
  client_secret?: string | undefined;
  auth_type?: 'api_key' | 'oauth2' | 'basic' | undefined;
  config?: ExternalProviderConfig | undefined;
  auto_sync_enabled?: boolean | undefined;
  sync_interval_hours?: number | undefined;
  default_category_id?: string | undefined;
}

export interface ExternalTrainingProviderUpdate {
  name?: string;
  description?: string;
  api_base_url?: string;
  api_key?: string;
  api_secret?: string;
  client_id?: string;
  client_secret?: string;
  auth_type?: 'api_key' | 'oauth2' | 'basic';
  config?: ExternalProviderConfig;
  auto_sync_enabled?: boolean;
  sync_interval_hours?: number;
  default_category_id?: string;
  active?: boolean;
}

export interface ExternalCategoryMapping {
  id: string;
  provider_id: string;
  organization_id: string;
  external_category_id: string;
  external_category_name: string;
  external_category_code?: string;
  internal_category_id?: string;
  is_mapped: boolean;
  auto_mapped: boolean;
  created_at: string;
  updated_at: string;
  mapped_by?: string;
  internal_category_name?: string;
}

export interface ExternalCategoryMappingUpdate {
  internal_category_id?: string | null;
  is_mapped?: boolean;
}

export interface ExternalCourseMapping {
  id: string;
  provider_id: string;
  organization_id: string;
  external_course_id: string;
  external_course_name: string;
  internal_course_id?: string | null;
  internal_course_name?: string | null;
  is_mapped: boolean;
  // The library course this one looks like. Offered, never applied: the
  // officer confirms every mapping.
  suggested_course_id?: string | null;
  suggested_course_name?: string | null;
  members_completed: number;
  // Set on an update: training records that moved with the mapping.
  records_updated?: number | null;
}

export interface ExternalCourseMappingUpdate {
  internal_course_id: string | null;
}

export interface ExternalUserMapping {
  id: string;
  provider_id: string;
  organization_id: string;
  external_user_id: string;
  external_username?: string;
  external_email?: string;
  external_name?: string;
  internal_user_id?: string;
  is_mapped: boolean;
  auto_mapped: boolean;
  created_at: string;
  updated_at: string;
  mapped_by?: string;
  internal_user_name?: string;
  internal_user_email?: string;
}

export interface ExternalUserMappingUpdate {
  internal_user_id?: string | null;
  is_mapped?: boolean;
}

export interface ExternalTrainingSyncLog {
  id: string;
  provider_id: string;
  organization_id: string;
  sync_type: 'full' | 'incremental' | 'manual' | 'review' | 'upload';
  status: SyncStatus;
  started_at: string;
  completed_at?: string;
  records_fetched: number;
  records_imported: number;
  records_updated: number;
  records_skipped: number;
  records_failed: number;
  error_message?: string;
  sync_from_date?: string;
  sync_to_date?: string;
  created_at: string;
  initiated_by?: string;
}

export interface ExternalTrainingImport {
  id: string;
  provider_id: string;
  organization_id: string;
  sync_log_id?: string;
  external_record_id: string;
  external_user_id?: string;
  course_title: string;
  course_code?: string;
  description?: string;
  duration_minutes?: number;
  credit_hours?: number;
  completion_date?: string;
  score?: number;
  passed?: boolean;
  external_category_name?: string;
  training_record_id?: string;
  user_id?: string;
  import_status: ImportStatus;
  import_error?: string;
  imported_at?: string;
  created_at: string;
  updated_at: string;
}

export interface SyncRequest {
  sync_type: 'full' | 'incremental';
  from_date?: string;
  to_date?: string;
}

export interface SyncResponse {
  sync_log_id: string | null;
  status: SyncStatus;
  message: string;
  records_fetched: number;
  records_imported: number;
  records_failed: number;
}

export interface ReportUploadResponse {
  sync_log_id: string;
  status: SyncStatus;
  message: string;
  rows_in_report: number;
  new_rows: number;
  updated_rows: number;
  failed_rows: number;
  training_records_created: number;
  awaiting_member: number;
}

export interface TestConnectionResponse {
  success: boolean;
  message: string;
  details?: Record<string, unknown>;
}

export interface ImportRecordRequest {
  external_import_id: string;
  user_id: string;
  category_id?: string;
}

export interface BulkImportRequest {
  external_import_ids: string[];
  auto_map_users?: boolean;
  default_category_id?: string;
}

export interface ImportMatchedResponse {
  imported: number;
  failed: number;
}

export interface BulkImportResponse {
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

// ==================== Self-Reported Training Types ====================

// Import enum type from the canonical source and re-export
import type { Standing, SubmissionStatus } from '../constants/enums';
export type { SubmissionStatus };

export interface FieldConfig {
  visible: boolean;
  required: boolean;
  label: string;
}

export interface SelfReportConfig {
  id: string;
  organization_id: string;
  require_approval: boolean;
  auto_approve_under_hours?: number;
  approval_deadline_days: number;
  notify_officer_on_submit: boolean;
  notify_member_on_decision: boolean;
  field_config: Record<string, FieldConfig>;
  allowed_training_types?: string[];
  max_hours_per_submission?: number;
  member_instructions?: string;
  /** Days a decided submission's certificate files are kept; null = indefinitely. */
  attachment_retention_days?: number | null;
  created_at: string;
  updated_at: string;
}

export interface SelfReportConfigUpdate {
  require_approval?: boolean;
  auto_approve_under_hours?: number | null;
  approval_deadline_days?: number;
  notify_officer_on_submit?: boolean;
  notify_member_on_decision?: boolean;
  field_config?: Record<string, FieldConfig>;
  allowed_training_types?: string[] | null;
  max_hours_per_submission?: number | null;
  member_instructions?: string | null;
  attachment_retention_days?: number | null;
}

/**
 * Why a certificate file is no longer stored (owner decision 2026-11-23):
 * the department's retention policy or the malware scan deleted it, and when.
 */
// Type only: the named constants are FILE_REMOVAL_REASON in
// utils/fileRemoval.ts. A runtime value here would make every training page
// that shows the notice load this module's chunk, which lands in the
// first-load preload map (scripts/check-initial-bundle.mjs).
export type FileRemovalReason = 'retention' | 'malware';

export interface FileRemoval {
  /** ISO timestamp, UTC. */
  removed_at: string | null;
  removed_reason: FileRemovalReason | null;
}

/**
 * One stored certificate/photo on a submission, as the API reports it.
 * Server file paths are stripped before the list leaves the backend, so an
 * attachment is addressed by its index, never by path.
 */
export interface SubmissionAttachment {
  index: number;
  /** The entry's stable id. Null only on an entry stored before ids existed. */
  id?: string | null;
  file_name?: string | null;
  file_type?: string | null;
  file_size?: number | null;
  uploaded_at?: string | null;
  /** Set when the file was removed; the entry then has nothing to download. */
  removed_at?: string | null;
  removed_reason?: FileRemovalReason | null;
}

export interface TrainingSubmission {
  id: string;
  organization_id: string;
  submitted_by: string;
  submitter_name?: string;
  course_name: string;
  course_code?: string;
  training_type: TrainingType;
  description?: string;
  completion_date: string;
  /** "HH:MM:SS" when the member reported one; absent on rows predating the field. */
  start_time?: string | null;
  hours_completed: number;
  credit_hours?: number;
  instructor?: string;
  location?: string;
  certification_number?: string;
  issuing_agency?: string;
  expiration_date?: string;
  category_id?: string;
  attachments?: SubmissionAttachment[];
  status: SubmissionStatus;
  reviewed_by?: string;
  reviewed_at?: string;
  reviewer_notes?: string;
  training_record_id?: string;
  /** Set only on an entry a shift officer recorded for the crew. */
  recorded_by?: string | null;
  recorder_name?: string | null;
  crew_batch_id?: string | null;
  shift_id?: string | null;
  submitted_at: string;
  updated_at: string;
}

/** A drill a shift officer records for every member present. */
export interface CrewTrainingCreate {
  course_name: string;
  training_type: TrainingType;
  description?: string | undefined;
  completion_date: string;
  /** "HH:MM" */
  start_time?: string | undefined;
  hours_completed: number;
  instructor?: string | undefined;
  location?: string | undefined;
  category_id?: string | undefined;
  shift_id?: string | undefined;
  member_ids: string[];
}

export interface CrewTrainingResult {
  crew_batch_id: string;
  submissions: TrainingSubmission[];
}

export interface CrewMemberOption {
  id: string;
  name: string;
}

export interface CrewRecordingContext {
  can_record: boolean;
  members: CrewMemberOption[];
}

export interface CrewShiftOption {
  id: string;
  start_time: string;
  end_time?: string | null;
  platoon?: string | null;
  shift_officer_name?: string | null;
  member_ids: string[];
}

export interface CrewBatchApproveResult {
  approved: number;
  skipped: { submission_id: string; member_name?: string | null; reason: string }[];
}

export interface TrainingSubmissionCreate {
  course_name: string;
  course_code?: string | undefined;
  training_type: TrainingType;
  description?: string | undefined;
  completion_date: string;
  /** "HH:MM" — the API keeps it so an edit does not have to invent one. */
  start_time?: string | undefined;
  hours_completed: number;
  credit_hours?: number | undefined;
  instructor?: string | undefined;
  location?: string | undefined;
  certification_number?: string | undefined;
  issuing_agency?: string | undefined;
  expiration_date?: string | undefined;
  category_id?: string | undefined;
  /** Park the submission in the member's own list instead of sending it for review. */
  save_as_draft?: boolean | undefined;
  /**
   * Repeated on every send of this one submission, so a resend after a lost
   * answer is stored once. Set by trainingSubmissionService.createSubmission.
   */
  client_request_id?: string | undefined;
}

/**
 * Update payload. Optional text fields accept an explicit `null` because the
 * backend dumps updates with `exclude_unset` — omitting a key means "leave it
 * alone", so a field the member cleared has to travel as `null` to be cleared
 * (CLAUDE.md pitfall #1, update path).
 */
export interface TrainingSubmissionUpdate {
  course_name?: string | undefined;
  course_code?: string | null | undefined;
  training_type?: TrainingType | undefined;
  description?: string | null | undefined;
  completion_date?: string | undefined;
  start_time?: string | null | undefined;
  hours_completed?: number | undefined;
  credit_hours?: number | undefined;
  instructor?: string | null | undefined;
  location?: string | null | undefined;
  certification_number?: string | null | undefined;
  issuing_agency?: string | null | undefined;
  expiration_date?: string | null | undefined;
  category_id?: string | null | undefined;
}

export interface SubmissionReviewRequest {
  action: 'approve' | 'reject' | 'revision_requested';
  reviewer_notes?: string | undefined;
  override_hours?: number | undefined;
  override_credit_hours?: number | undefined;
  override_training_type?: TrainingType | undefined;
  // Optionally apply the approved training toward a pipeline requirement.
  apply_to_program_id?: string | undefined;
  apply_to_requirement_id?: string | undefined;
}

// ==================== Shift Completion Reports ====================

export interface SkillObservation {
  skill_name: string;
  demonstrated: boolean;
  score?: number | undefined;
  notes?: string;
  comment?: string | undefined;
}

export interface TaskPerformed {
  task: string;
  description?: string | undefined;
  comment?: string;
  equipment_check_id?: string;
}

export interface ShiftCompletionReportCreate {
  shift_id?: string | undefined;
  shift_date: string;
  trainee_id: string;
  hours_on_shift: number;
  calls_responded?: number | undefined;
  call_types?: string[] | undefined;
  performance_rating?: number | undefined;
  areas_of_strength?: string | undefined;
  areas_for_improvement?: string | undefined;
  officer_narrative?: string | undefined;
  skills_observed?: SkillObservation[] | undefined;
  tasks_performed?: TaskPerformed[] | undefined;
  enrollment_id?: string | undefined;
  save_as_draft?: boolean | undefined;
}

/**
 * PUT /training/shift-reports/{id}. The backend dumps this with
 * `exclude_unset`, so an omitted key leaves the stored value alone and only
 * an explicit `null` clears one — hence `| null` on the clearable fields.
 */
export interface ShiftCompletionReportUpdate {
  hours_on_shift?: number | undefined;
  calls_responded?: number | undefined;
  call_types?: string[] | undefined;
  performance_rating?: number | null | undefined;
  areas_of_strength?: string | null | undefined;
  areas_for_improvement?: string | null | undefined;
  officer_narrative?: string | null | undefined;
  skills_observed?: SkillObservation[] | undefined;
  tasks_performed?: TaskPerformed[] | undefined;
  review_status?: string | undefined;
}

export interface ShiftCompletionReport {
  id: string;
  organization_id: string;
  shift_id?: string;
  shift_date: string;
  trainee_id: string;
  /** Null once the filing officer's account has been permanently deleted. */
  officer_id: string | null;
  trainee_name?: string;
  officer_name?: string | null;
  /** The apparatus the report's shift ran, e.g. "B-5 — Brush 5". Absent for a shift with none. */
  shift_label?: string;
  /** The shift's start, UTC. Formatted in the department's timezone for display. */
  shift_start_time?: string;
  hours_on_shift: number;
  calls_responded: number;
  call_types?: string[];
  performance_rating?: number;
  areas_of_strength?: string;
  areas_for_improvement?: string;
  officer_narrative?: string;
  skills_observed?: SkillObservation[];
  tasks_performed?: TaskPerformed[];
  data_sources?: Record<string, string>;
  enrollment_id?: string;
  requirements_progressed?: { requirement_progress_id: string; value_added: number }[];
  review_status: string; // draft, pending_review, approved, flagged
  reviewed_by?: string;
  reviewer_name?: string;
  reviewed_at?: string;
  reviewer_notes?: string;
  review_history?: ReviewHistoryEntry[];
  trainee_acknowledged: boolean;
  trainee_acknowledged_at?: string;
  trainee_comments?: string;
  created_at: string;
  updated_at: string;
}

export interface ReviewHistoryEntry {
  status: string;
  reviewer_id: string;
  reviewer_name?: string;
  notes?: string;
  timestamp: string;
}

export interface ShiftCrewMember {
  user_id: string;
  user_name: string;
  position: string;
  has_active_enrollment: boolean;
  enrollment_id?: string;
  program_name?: string;
  has_existing_report: boolean;
  /**
   * Calls a report filed now would credit this member — from the shift's run
   * log, or from the close-out's per-member credit. The server derives it
   * with the same function it stores from, so it is what gets saved unless
   * the officer corrects it.
   */
  calls_responded?: number | undefined;
  calls_source?: 'call_log' | 'closeout' | undefined;
}

export interface CrewMemberEvaluation {
  user_id: string;
  performance_rating?: number;
  areas_of_strength?: string;
  areas_for_improvement?: string;
  remarks?: string;
  skills_observed?: SkillObservation[];
  tasks_performed?: TaskPerformed[];
  enrollment_id?: string;
}

export interface BatchShiftReportCreate {
  shift_id?: string;
  shift_date: string;
  hours_on_shift: number;
  calls_responded: number;
  call_types?: string[];
  officer_narrative?: string;
  crew_member_ids: string[];
  trainee_evaluations?: CrewMemberEvaluation[];
  /** user_id -> calls, only for members whose derived count was corrected. */
  member_call_counts?: Record<string, number> | undefined;
  save_as_draft?: boolean;
}

export interface BatchShiftReportResponse {
  created: number;
  skipped: number;
  report_ids: string[];
}

export interface MonthlyShiftData {
  month: string;
  reports: number;
  hours: number;
  calls?: number;
}

/**
 * A member's average on one shift evaluation form, on that form's own scale.
 * Never pooled with the 1-5 shift report rating or with another form.
 */
export interface ShiftEvaluationAverage {
  template_id: string | null;
  form_name: string;
  scale_max: number;
  average: number;
  evaluations: number;
}

export interface TraineeShiftStats {
  total_reports: number;
  total_hours: number | null;
  total_calls: number | null;
  avg_rating: number | null;
  monthly: MonthlyShiftData[];
  evaluation_averages?: ShiftEvaluationAverage[];
}

export interface OfficerAnalyticsTrainee {
  trainee_id: string;
  name: string;
  reports: number;
  hours: number;
  calls: number;
  avg_rating: number | null;
}

export interface OfficerShiftAnalytics {
  total_reports: number;
  total_hours: number;
  total_calls: number;
  avg_rating: number | null;
  status_counts: Record<string, number>;
  trainees: OfficerAnalyticsTrainee[];
  monthly: MonthlyShiftData[];
}

// ============================================
// Certification expiry alerts
// ============================================

export interface CertAlertSettings {
  enabled: boolean;
  cc_chief_on_escalation: boolean;
  include_personal_email_on_final: boolean;
}

// ============================================
// Training Module Configuration (Visibility)
// ============================================

export interface TrainingModuleConfig {
  id: string;
  organization_id: string;
  show_training_history: boolean;
  show_training_hours: boolean;
  show_certification_status: boolean;
  show_pipeline_progress: boolean;
  show_requirement_details: boolean;
  show_shift_reports: boolean;
  show_shift_stats: boolean;
  show_officer_narrative: boolean;
  show_performance_rating: boolean;
  show_areas_of_strength: boolean;
  show_areas_for_improvement: boolean;
  show_skills_observed: boolean;
  show_submission_history: boolean;
  /** Department default for how much of a skills-test result the person tested
   *  sees: 'none' | 'scores' (marks and points, no notes) | 'full'. Templates
   *  and individual tests may override it. */
  skills_result_disclosure: string;
  /** Department default for when a result becomes visible:
   *  'on_completion' | 'on_release' (an officer must release it first). */
  skills_result_release: string;
  /** Which practical-skills system the department runs. The server reports
   *  'skills_testing' for a department that never chose. */
  practical_skills_method: PracticalSkillsMethod;
  allow_member_report_export: boolean;
  report_review_required: boolean;
  report_review_role: string;
  rating_label: string;
  rating_scale_type: string; // stars, competency, custom
  rating_scale_labels?: Record<string, string>; // {"1":"Unsatisfactory","2":"Developing",...}
  apparatus_type_skills?: Record<string, string[]>;
  apparatus_type_tasks?: Record<string, string[]>;
  form_show_performance_rating: boolean;
  form_show_areas_of_strength: boolean;
  form_show_areas_for_improvement: boolean;
  form_show_officer_narrative: boolean;
  form_show_skills_observed: boolean;
  form_show_tasks_performed: boolean;
  form_show_call_types: boolean;
  shift_reports_enabled: boolean;
  shift_reports_include_training: boolean;
  shift_review_call_types?: string[];
  shift_review_default_skills?: string[];
  shift_review_default_tasks?: string[];
  manual_entry_enabled: boolean;
  manual_entry_require_apparatus: boolean;
  manual_entry_apparatus_ids?: string[];
  manual_entry_default_start_time?: string;
  manual_entry_default_duration_hours?: number;
}

export interface MemberVisibility {
  show_training_history: boolean;
  show_training_hours: boolean;
  show_certification_status: boolean;
  show_pipeline_progress: boolean;
  show_requirement_details: boolean;
  show_shift_reports: boolean;
  show_shift_stats: boolean;
  show_officer_narrative: boolean;
  show_performance_rating: boolean;
  show_areas_of_strength: boolean;
  show_areas_for_improvement: boolean;
  show_skills_observed: boolean;
  show_submission_history: boolean;
  allow_member_report_export: boolean;
  report_review_required: boolean;
  report_review_role: string;
  rating_label: string;
  rating_scale_type: string;
  rating_scale_labels?: Record<string, string>;
}

export interface RequirementDetail {
  id: string;
  name: string;
  description?: string;
  /** What `completed_hours` / `required_hours` count — hours only for `hours`. */
  requirement_type?: RequirementType;
  frequency: string;
  training_type?: string;
  required_hours: number;
  original_required_hours?: number;
  completed_hours: number;
  progress_percentage: number;
  is_met: boolean;
  /** Null when the requirement has no deadline, as a rolling hours requirement has not. */
  due_date?: string | null;
  days_until_due?: number | null;
  waived_months?: number;
  /** Of `waived_months`, those a leave of absence and those a training waiver
   * excused. A month both covered counts in both. */
  leave_months?: number;
  waiver_months?: number;
  /** Fractional when a partial month was excused. */
  active_months?: number;
  cert_expired?: boolean;
  /**
   * For a `certification` requirement: the expiration date (YYYY-MM-DD) of
   * the certificate graded, so the card reads "On file (Expires ...)" or
   * "Expired ..." rather than 1/1 or 0/1. Null when nothing is on file or the
   * certificate never expires, and for every other type.
   */
  expiry_date?: string | null;
  /**
   * True when the department withholds certification status from members:
   * `expiry_date`, `cert_expired` and `blocks_activity` were left out, so a
   * certification reads as its count rather than as a state.
   */
  certification_status_hidden?: boolean;
  blocks_activity?: boolean;
  /**
   * Set while an existing member's catch-up period runs and the requirement is
   * unmet: due_date carries the same date, and the requirement is left out of
   * the met/total summary until it passes.
   */
  catch_up_deadline?: string | null;
  /**
   * A session-attendance requirement no session of which has been held in the
   * member's window yet: neither met nor unmet, and left out of met/total.
   */
  not_applicable?: boolean;
  /**
   * Every session or month of the period was excused (owner decision
   * 2026-12-01): `is_met` is true and it counts as met, but the card says
   * "Excused", never "Complete".
   */
  excused?: boolean;
  /**
   * For a requirement whose completion window crosses the year (November to
   * January): the date the next window opens. Until then a class taken in the
   * last window still counts, so the requirement reads as met.
   */
  next_window_opens?: string | null;
  /** The completion window the requirement was graded over, as dates. */
  window_start?: string | null;
  window_end?: string | null;
  /** Calendar months the whole window spans: the pace denominator. */
  window_months?: number | null;
  /**
   * Hours per calendar month over the window, zeros included, for an hours
   * requirement. These are the records the server counted, so they sum to
   * `completed_hours`, including hours earned while excused. `waived` marks a
   * month leave or a waiver excused any of, the same months the requirement's
   * target was prorated by. Null for every other requirement type.
   */
  monthly_hours?: RequirementMonth[] | null;
  /**
   * For an hours requirement: the average hours a month in the months nothing
   * excused, and the department's monthly pace (its unadjusted level over
   * `window_months`). Worked out on the server from `monthly_hours`. Shown
   * beside the total; `is_met` is still decided on the total. Null for every
   * other type, and absent from an older server.
   */
  monthly_average?: number | null;
  monthly_needed?: number | null;
  /**
   * Shifts worked or calls run per calendar month, for a shift or call
   * requirement: `monthly_hours`' counterpart, with `count` in place of
   * `hours` and the same leave fields. Null for every other type.
   */
  monthly_counts?: RequirementCountMonth[] | null;
  /**
   * For a `courses` requirement: each required course, in the requirement's
   * order, ticked by the same test the count uses. Null for every other type.
   */
  course_checklist?: RequirementCourseEntry[] | null;
}

export interface RequirementCourseEntry {
  course_id: string;
  /** Null when the course is no longer in the department's library. */
  name: string | null;
  code: string | null;
  completed: boolean;
  /** Latest completion inside the window; null when the record carries no date. */
  completed_on: string | null;
}

/** A month of a shift or call requirement: `RequirementMonth` with a count. */
export interface RequirementCountMonth extends Omit<RequirementMonth, 'hours'> {
  count: number;
}

export interface RequirementMonth {
  /** `YYYY-MM`. */
  month: string;
  hours: number;
  waived?: boolean;
  /** Share of the month's target excused, 0–1; under 1 for a partial month. */
  waived_share?: number;
  /** A leave of absence covered part or all of the month. */
  on_leave?: boolean;
  /** A training waiver covered part or all of the month. */
  on_waiver?: boolean;
}

/** A member's leave of absence as the officer view shows it: dates and type only. */
export interface MemberLeavePeriod {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string | null;
  /** False for a leave an officer marked exempt: training requirements stay in force. */
  excuses_training?: boolean;
}

/** `/training/module-config/members/{id}/requirements`: one member, officer's view. */
export interface MemberRequirementsResponse {
  user_id: string;
  as_of: string;
  /**
   * `not_current_member` when the member has left: nothing is graded and the
   * requirement lists are empty. Null for a current member. Absent from a
   * server older than the field.
   */
  standing?: 'not_current_member' | null;
  standing_label?: string | null;
  leave_month_rule: LeaveMonthRule;
  requirements_summary: {
    total_requirements: number;
    met_requirements: number;
    avg_compliance: number | null;
  };
  requirements_detail: RequirementDetail[];
  /** The member's profile's optional requirements: listed, never graded. */
  optional_requirements_detail?: RequirementDetail[];
  leaves_of_absence: MemberLeavePeriod[];
}

/** One training record on the History tab, from `/my-training/records`. */
export interface MyTrainingHistoryRecord {
  id: string;
  course_name: string;
  course_code?: string | null;
  training_type: string;
  status: string;
  completion_date: string | null;
  expiration_date: string | null;
  /** Absent when the department hides training hours from members. */
  hours_completed?: number;
  instructor?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  source: TrainingRecordSource;
  source_label: string;
  /** Certificates removed from this record, and why. Absent from an older server. */
  file_removals?: FileRemoval[];
}

export interface MyTrainingHistoryYear {
  /** Four digits, or `undated` for records still awaiting approval. */
  year: string;
  records: number;
  hours?: number;
  /**
   * The year's totals per calendar month, newest first, counted the way the
   * year is. Only months with a record; empty for the undated group. Absent
   * from a server older than this field.
   */
  months?: MyTrainingHistoryMonth[];
}

export interface MyTrainingHistoryMonth {
  /** `YYYY-MM`. */
  month: string;
  records: number;
  /** Absent when the department hides training hours from members. */
  hours?: number;
}

export interface MyTrainingHistoryPage {
  items: MyTrainingHistoryRecord[];
  total: number;
  page: number;
  page_size: number;
  years: MyTrainingHistoryYear[];
}

export interface MyTrainingSummary {
  visibility: MemberVisibility;
  requirements_detail?: RequirementDetail[];
  /** Sent with `requirements_detail`: the member's profile's optional
   *  requirements, listed and never graded. */
  optional_requirements_detail?: RequirementDetail[];
  /** Sent with `requirements_detail`: the leaves behind a reduced target. */
  leaves_of_absence?: MemberLeavePeriod[];
  leave_month_rule?: LeaveMonthRule;
  training_records?: Array<{
    id: string;
    course_name: string;
    course_code?: string;
    training_type: string;
    status: string;
    completion_date: string | null;
    hours_completed: number;
    expiration_date: string | null;
    instructor?: string;
    voided_at?: string | null;
    void_reason?: string | null;
  }>;
  hours_summary?: {
    total_records: number;
    /**
     * Lifetime training hours — this endpoint is "my training record".
     * Absent when the department has `show_training_hours` off and the
     * caller is not an officer: the counts still come back, the hours do not.
     */
    total_hours?: number;
    /**
     * Month-to-date, for summaries that add training to other hour types.
     * Withheld alongside `total_hours`.
     */
    hours_this_month?: number;
    completed_courses: number;
    /** Calendar year to date, in the department's timezone. */
    year_to_date_courses?: number;
    /** Withheld alongside `total_hours`. */
    year_to_date_hours?: number;
    /** The calendar year the `year_to_date_*` figures cover. */
    year?: number;
  };
  requirements_summary?: { total_requirements: number; met_requirements: number; avg_compliance: number | null };
  certifications?: Array<{
    id: string;
    course_name: string;
    certification_number?: string;
    expiration_date: string | null;
    is_expired: boolean;
    days_until_expiry: number | null;
  }>;
  /** Passing official skills tests that lapse; absent from older servers. */
  skill_test_expirations?: Array<{
    id: string;
    template_id: string;
    template_name: string;
    passed_on: string;
    expiration_date: string;
    days_until_expiry: number;
  }>;
  enrollments?: Array<{
    id: string;
    program_id: string;
    /** Absent from servers that predate it; the card then shows no heading. */
    program_name?: string;
    status: string;
    progress_percentage: number;
    enrolled_at: string | null;
    target_completion_date: string | null;
    completed_at: string | null;
    requirements?: Array<{
      id: string;
      requirement_id: string;
      requirement_name?: string;
      status: string;
      progress_value: number;
      progress_percentage: number;
      completed_at: string | null;
    }>;
  }>;
  shift_reports?: Array<{
    id: string;
    shift_date: string;
    hours_on_shift: number;
    calls_responded: number;
    call_types?: string[];
    tasks_performed?: unknown[];
    trainee_acknowledged: boolean;
    performance_rating?: number;
    areas_of_strength?: string;
    areas_for_improvement?: string;
    officer_narrative?: string;
    skills_observed?: unknown[];
  }>;
  /**
   * Counted from completion reports: shifts actually worked and hours
   * actually reported — not the scheduled figures the scheduling module
   * reports under similar names.
   */
  shift_stats?: {
    shifts_completed: number;
    hours_reported: number;
    total_calls: number;
    avg_rating: number | null;
    evaluation_averages?: ShiftEvaluationAverage[];
  };
  submissions?: Array<{
    id: string;
    course_name: string;
    training_type: string;
    completion_date: string | null;
    hours_completed: number;
    status: string;
    submitted_at: string | null;
    reviewed_at: string | null;
    /** Certificates removed from this submission, and why. Absent from an older server. */
    file_removals?: FileRemoval[];
  }>;
}

// ==================== Historical Training Import ====================

export interface HistoricalImportParsedRow {
  row_number: number;
  email?: string;
  membership_number?: string;
  member_name?: string;
  user_id?: string;
  matched_member_name?: string;
  member_matched: boolean;
  course_name: string;
  course_code?: string;
  course_matched: boolean;
  matched_course_id?: string;
  training_type?: string;
  completion_date?: string;
  expiration_date?: string;
  hours_completed?: number;
  credit_hours?: number;
  certification_number?: string;
  issuing_agency?: string;
  instructor?: string;
  location?: string;
  score?: number;
  passed?: boolean;
  notes?: string;
  errors: string[];
}

export interface UnmatchedCourse {
  csv_course_name: string;
  csv_course_code?: string;
  occurrences: number;
}

export interface HistoricalImportParseResponse {
  total_rows: number;
  valid_rows: number;
  members_matched: number;
  members_unmatched: number;
  courses_matched: number;
  unmatched_courses: UnmatchedCourse[];
  column_headers: string[];
  rows: HistoricalImportParsedRow[];
  parse_errors: string[];
}

export interface CourseMappingEntry {
  csv_course_name: string;
  action: 'map_existing' | 'create_new' | 'skip';
  existing_course_id?: string;
  new_training_type?: string;
}

export interface HistoricalImportConfirmRequest {
  rows: HistoricalImportParsedRow[];
  course_mappings: CourseMappingEntry[];
  default_training_type: TrainingType;
  default_status: string;
}

export interface HistoricalImportResult {
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

// ==================== Recertification Pathway Types ====================

export interface CategoryHourRequirement {
  category_id: string;
  hours: number;
  label: string;
}

export interface RecertificationPathway {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  source_requirement_id?: string;
  renewal_type: 'hours' | 'courses' | 'assessment' | 'combination';
  required_hours?: number;
  required_courses?: string[];
  category_hour_requirements?: CategoryHourRequirement[];
  requires_assessment: boolean;
  assessment_course_id?: string;
  renewal_window_days: number;
  grace_period_days: number;
  max_lapse_days?: number;
  prerequisite_pathway_ids?: string[];
  new_expiration_months?: number;
  auto_create_record: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface RecertificationPathwayCreate {
  name: string;
  description?: string | undefined;
  source_requirement_id?: string | undefined;
  renewal_type: 'hours' | 'courses' | 'assessment' | 'combination';
  required_hours?: number | undefined;
  required_courses?: string[] | undefined;
  category_hour_requirements?: CategoryHourRequirement[] | undefined;
  requires_assessment?: boolean | undefined;
  assessment_course_id?: string | undefined;
  renewal_window_days?: number | undefined;
  grace_period_days?: number | undefined;
  max_lapse_days?: number | undefined;
  prerequisite_pathway_ids?: string[] | undefined;
  new_expiration_months?: number | undefined;
  auto_create_record?: boolean | undefined;
}

export interface RecertificationPathwayUpdate {
  name?: string;
  description?: string | undefined;
  source_requirement_id?: string | undefined;
  renewal_type?: 'hours' | 'courses' | 'assessment' | 'combination';
  required_hours?: number | undefined;
  required_courses?: string[] | undefined;
  category_hour_requirements?: CategoryHourRequirement[] | undefined;
  requires_assessment?: boolean | undefined;
  renewal_window_days?: number | undefined;
  grace_period_days?: number | undefined;
  prerequisite_pathway_ids?: string[] | undefined;
  new_expiration_months?: number | undefined;
  active?: boolean;
}

export type RenewalTaskStatus = 'pending' | 'in_progress' | 'completed' | 'expired' | 'lapsed';

export interface RenewalTask {
  id: string;
  organization_id: string;
  user_id: string;
  pathway_id: string;
  training_record_id?: string;
  status: RenewalTaskStatus;
  certification_expiration_date: string;
  renewal_window_opens: string;
  grace_period_ends?: string;
  hours_completed: number;
  courses_completed?: string[];
  category_hours_completed?: Record<string, number>;
  assessment_passed: boolean;
  progress_percentage: number;
  completed_at?: string;
  new_record_id?: string;
  created_at: string;
  updated_at: string;
  pathway_name?: string;
  required_hours?: number;
}

// ==================== Competency Level Types ====================

export type CompetencyLevel = 'novice' | 'advanced_beginner' | 'competent' | 'proficient' | 'expert';

export interface CompetencySkillRequirement {
  skill_evaluation_id: string;
  required_level: CompetencyLevel;
  priority: 'required' | 'recommended' | 'optional';
  skill_name?: string;
}

export interface CompetencyMatrix {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  position: string;
  role_id?: string;
  skill_requirements: CompetencySkillRequirement[];
  active: boolean;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface CompetencyMatrixCreate {
  name: string;
  description?: string | undefined;
  position: string;
  role_id?: string | undefined;
  skill_requirements: CompetencySkillRequirement[];
}

export interface CompetencyMatrixUpdate {
  name?: string;
  description?: string | undefined;
  position?: string;
  role_id?: string | undefined;
  skill_requirements?: CompetencySkillRequirement[];
  active?: boolean;
}

export interface MemberCompetency {
  id: string;
  organization_id: string;
  user_id: string;
  skill_evaluation_id: string;
  current_level: CompetencyLevel;
  previous_level?: CompetencyLevel;
  last_evaluated_at?: string;
  last_evaluator_id?: string;
  evaluation_count: number;
  last_score?: number;
  decay_months?: number;
  decay_warning_sent: boolean;
  next_evaluation_due?: string;
  score_history?: Array<{ date: string; score: number; level: CompetencyLevel }>;
  created_at: string;
  updated_at: string;
  skill_name?: string;
}

/**
 * The department readiness heat-map. `competencies` are the stored rows the
 * per-member endpoint serves, for every active member at once; the screen
 * shows them as they are and grades nothing itself.
 */
export interface CompetencyHeatmap {
  members: Array<{ user_id: string; name: string; station?: string | null; rank?: string | null }>;
  skills: Array<{ id: string; name: string; category?: string | null }>;
  competencies: MemberCompetency[];
}

// ==================== Instructor Qualification Types ====================

export type InstructorQualificationType = 'instructor' | 'evaluator' | 'lead_instructor' | 'mentor';

export interface InstructorQualification {
  id: string;
  organization_id: string;
  user_id: string;
  qualification_type: InstructorQualificationType;
  course_id?: string;
  skill_evaluation_id?: string;
  category_id?: string;
  certification_number?: string;
  issuing_agency?: string;
  certification_level?: string;
  issued_date?: string;
  expiration_date?: string;
  active: boolean;
  verified: boolean;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
  user_name?: string;
  course_name?: string;
  skill_name?: string;
}

export interface InstructorQualificationCreate {
  user_id: string;
  qualification_type: InstructorQualificationType;
  course_id?: string | undefined;
  skill_evaluation_id?: string | undefined;
  category_id?: string | undefined;
  certification_number?: string | undefined;
  issuing_agency?: string | undefined;
  certification_level?: string | undefined;
  issued_date?: string | undefined;
  expiration_date?: string | undefined;
}

export interface InstructorQualificationUpdate {
  qualification_type?: InstructorQualificationType;
  course_id?: string | undefined;
  skill_evaluation_id?: string | undefined;
  category_id?: string | undefined;
  certification_number?: string | undefined;
  issuing_agency?: string | undefined;
  certification_level?: string | undefined;
  issued_date?: string | undefined;
  expiration_date?: string | undefined;
  active?: boolean;
  verified?: boolean;
}

// ==================== Training Effectiveness Types ====================

export type EvaluationLevel = 'reaction' | 'learning' | 'behavior' | 'results';

export interface TrainingEffectivenessEvaluation {
  id: string;
  organization_id: string;
  user_id: string;
  training_record_id?: string;
  training_session_id?: string;
  course_id?: string;
  evaluation_level: EvaluationLevel;
  survey_responses?: Record<string, unknown>;
  overall_rating?: number;
  pre_assessment_score?: number;
  post_assessment_score?: number;
  knowledge_gain_percentage?: number;
  behavior_observations?: Record<string, unknown>;
  behavior_rating?: number;
  results_metrics?: Record<string, unknown>;
  results_notes?: string;
  evaluated_by?: string;
  evaluated_at?: string;
  created_at: string;
  updated_at: string;
}

export interface TrainingEffectivenessCreate {
  user_id: string;
  training_record_id?: string | undefined;
  training_session_id?: string | undefined;
  course_id?: string | undefined;
  evaluation_level: EvaluationLevel;
  survey_responses?: Record<string, unknown> | undefined;
  overall_rating?: number | undefined;
  pre_assessment_score?: number | undefined;
  post_assessment_score?: number | undefined;
  behavior_observations?: Record<string, unknown> | undefined;
  behavior_rating?: number | undefined;
  results_metrics?: Record<string, unknown> | undefined;
  results_notes?: string | undefined;
}

export interface TrainingEffectivenessSummary {
  course_id?: string;
  session_id?: string;
  course_name?: string;
  total_evaluations: number;
  avg_overall_rating?: number;
  avg_knowledge_gain?: number;
  avg_behavior_rating?: number;
  completion_rate?: number;
  evaluations_by_level: Record<string, number>;
}

// ==================== Multi-Agency Training Types ====================

export interface ParticipatingOrganization {
  name: string;
  role: 'host' | 'participant' | 'observer' | 'evaluator';
  contact_name?: string;
  contact_email?: string;
  participant_count?: number;
}

export interface MultiAgencyTraining {
  id: string;
  organization_id: string;
  training_session_id?: string;
  training_record_id?: string;
  exercise_name: string;
  exercise_type: 'joint_training' | 'mutual_aid_drill' | 'regional_exercise' | 'tabletop' | 'full_scale';
  description?: string;
  participating_organizations: ParticipatingOrganization[];
  lead_agency?: string;
  total_participants?: number;
  ics_position_assignments?: Array<Record<string, unknown>>;
  nims_compliant: boolean;
  after_action_report?: string;
  lessons_learned?: Array<{ area: string; finding: string; recommendation: string }>;
  mutual_aid_agreement_id?: string;
  exercise_date: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

export interface MultiAgencyTrainingCreate {
  exercise_name: string;
  exercise_type: 'joint_training' | 'mutual_aid_drill' | 'regional_exercise' | 'tabletop' | 'full_scale';
  description?: string | undefined;
  training_session_id?: string | undefined;
  training_record_id?: string | undefined;
  participating_organizations: ParticipatingOrganization[];
  lead_agency?: string | undefined;
  total_participants?: number | undefined;
  ics_position_assignments?: Array<Record<string, unknown>> | undefined;
  nims_compliant?: boolean | undefined;
  after_action_report?: string | undefined;
  lessons_learned?: Array<{ area: string; finding: string; recommendation: string }> | undefined;
  mutual_aid_agreement_id?: string | undefined;
  exercise_date: string;
}

export interface MultiAgencyTrainingUpdate {
  exercise_name?: string;
  exercise_type?: 'joint_training' | 'mutual_aid_drill' | 'regional_exercise' | 'tabletop' | 'full_scale';
  description?: string | undefined;
  participating_organizations?: ParticipatingOrganization[];
  lead_agency?: string | undefined;
  total_participants?: number | undefined;
  nims_compliant?: boolean;
  after_action_report?: string | undefined;
  lessons_learned?: Array<{ area: string; finding: string; recommendation: string }> | undefined;
}

// ==================== xAPI / SCORM Types ====================

export interface XAPIStatement {
  id: string;
  organization_id: string;
  actor_email?: string;
  actor_name?: string;
  user_id?: string;
  verb_id: string;
  verb_display?: string;
  object_id: string;
  object_name?: string;
  score_scaled?: number;
  score_raw?: number;
  success?: boolean;
  completion?: boolean;
  duration_seconds?: number;
  context_platform?: string;
  processed: boolean;
  training_record_id?: string;
  statement_timestamp: string;
  created_at: string;
}

export interface XAPIBatchResponse {
  total: number;
  accepted: number;
  rejected: number;
  errors: string[];
}

// ==================== Document/Certificate Upload Types ====================

export interface DocumentUploadResponse {
  file_id: string;
  file_name: string;
  file_size: number;
  content_type: string;
  upload_url: string;
  created_at: string;
}

export interface TrainingRecordAttachment {
  file_id: string;
  file_name: string;
  file_size: number;
  content_type: string;
  url: string;
  uploaded_at: string;
  uploaded_by?: string;
}

// ==================== Report Export Types ====================

export interface ReportExportRequest {
  report_type:
    'compliance' | 'individual' | 'department' | 'certification' | 'hours_summary' | 'state_report' | 'member_records';
  format: 'csv' | 'pdf';
  user_id?: string | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
  include_details?: boolean | undefined;
  filters?: Record<string, unknown> | undefined;
  /** End a PDF with Prepared by / Reviewed by / Approved by lines. */
  signature_lines?: boolean | undefined;
}

export interface ReportExportResponse {
  report_id: string;
  report_type: string;
  format: string;
  file_name: string;
  download_url: string;
  generated_at: string;
  record_count: number;
}

export interface ComplianceForecast {
  user_id: string;
  user_name?: string;
  /** Each is null when no requirement grades the member (not applicable). */
  current_compliance_percentage: number | null;
  /**
   * The current figure's compliance matrix standing, by the member's profile
   * thresholds or the department's. Colour the current figure by this, never
   * by thresholds of a screen's own. Each projection carries its own standing,
   * classified the same way; the projections remain estimates (every
   * certificate expiring in the window is charged, whatever grades it).
   */
  current_standing: Standing;
  forecast_30_days: number | null;
  forecast_30_standing: Standing;
  forecast_60_days: number | null;
  forecast_60_standing: Standing;
  forecast_90_days: number | null;
  forecast_90_standing: Standing;
  at_risk_requirements: Array<Record<string, unknown>>;
  expiring_certifications: Array<Record<string, unknown>>;
}

/** A department forecast average, classified by the department's thresholds. */
export interface ComplianceForecastAverage {
  /** Null when no member is graded. */
  pct: number | null;
  standing: Standing;
}

/** `GET /training/reports/compliance-forecast`. */
export interface ComplianceForecastReport {
  members: ComplianceForecast[];
  averages: {
    current: ComplianceForecastAverage;
    days_30: ComplianceForecastAverage;
    days_60: ComplianceForecastAverage;
    days_90: ComplianceForecastAverage;
  };
}

export interface DepartmentComplianceTrend {
  period: string;
  compliance_percentage: number;
  total_members: number;
  compliant_members: number;
  total_hours: number;
  certifications_active: number;
  certifications_expired: number;
}

// ============================================
// Compliance Officer Dashboard Types
// ============================================

export interface ISOCategory {
  name: string;
  nfpa_standard: string;
  required_hours: number;
  avg_hours_completed: number;
  total_department_hours: number;
  members_meeting_requirement: number;
  total_members: number;
  compliance_pct: number;
}

export interface ISOReadiness {
  year: number;
  categories: ISOCategory[];
  overall_readiness_pct: number;
  /**
   * Estimated FSRS *training* credit earned (Section 580), out of
   * training_points_possible. Deliberately NOT a Public Protection
   * Classification — training is under 9% of the FSRS schedule and the
   * platform holds none of the water-supply or communications data that
   * dominate a real PPC.
   */
  training_points_estimate: number;
  training_points_possible: number;
  scope_note: string;
  total_members: number;
}

export interface ComplianceAttestation {
  attestation_id: string;
  period_type: string;
  period_year: number;
  period_quarter?: number | undefined;
  /** Computed by the server when attested; null when no member was graded. */
  compliance_percentage: number | null;
  /** The day the figure was graded as of (the period's end, or the day attested). Absent on attestations recorded before CS-8. */
  compliance_as_of?: string | undefined;
  notes: string;
  areas_reviewed: string[];
  exceptions: Array<Record<string, unknown>>;
  attested_at: string;
  attested_by: string;
  created_at: string;
  timestamp?: string | undefined;
}

export interface AttestationCreate {
  period_type: string;
  period_year: number;
  period_quarter?: number | undefined;
  notes: string;
  areas_reviewed: string[];
  exceptions: Array<{ requirement_name: string; reason: string; mitigation: string }>;
}

export interface RecordCompletenessField {
  field_name: string;
  records_with_value: number;
  fill_rate_pct: number;
}

export interface RecordCompleteness {
  total_records: number;
  fields: RecordCompletenessField[];
  overall_completeness_pct: number;
  nfpa_1401_compliant: boolean;
  period_start: string;
  period_end: string;
}

export interface IncompleteRecord {
  record_id: string;
  course_name: string;
  user_id: string;
  completion_date?: string | undefined;
  missing_fields: string[];
}

export interface AnnualReportMember {
  user_id: string;
  name: string;
  /** Null when no requirement grades the member (status `not_applicable`). */
  compliance_pct: number | null;
  hours_completed: number;
  admin_hours_approved: number;
  admin_hours_pending: number;
  total_contributed_hours: number;
  requirements_met: number;
  requirements_total: number;
  expired_certifications: number;
  status: 'compliant' | 'at_risk' | 'non_compliant' | 'not_applicable';
}

export interface AnnualReportRequirement {
  requirement_id: string;
  name: string;
  type: string;
  members_compliant: number;
  members_total: number;
  compliance_pct: number;
}

export interface AnnualComplianceReport {
  report_type: 'annual_compliance';
  organization_id: string;
  year: number;
  generated_at: string;
  executive_summary: {
    /** Of graded members; null when no member is graded against anything. */
    overall_compliance_pct: number | null;
    total_members: number;
    /** Members at least one requirement grades — the percentage's denominator. */
    graded_members?: number;
    not_applicable_members?: number;
    fully_compliant_members: number;
    total_training_hours: number;
    total_admin_hours: number;
    total_contributed_hours: number;
    total_certifications_active: number;
    total_certifications_expired: number;
    iso_readiness_pct: number;
  };
  admin_hours_summary: {
    total_approved_hours: number;
    total_pending_hours: number;
    total_entries: number;
    by_category: Array<{
      category_id: string;
      category_name: string;
      approved_hours: number;
      pending_hours: number;
      total_entries: number;
    }>;
  };
  member_compliance: AnnualReportMember[];
  requirement_analysis: AnnualReportRequirement[];
  recertification_summary: {
    active_pathways: number;
    tasks_completed: number;
    tasks_pending: number;
    tasks_expired: number;
  };
  instructor_summary: {
    total_qualified: number;
    active_instructors: number;
    active_qualifications: number;
    expiring_qualifications: number;
  };
  multi_agency_summary: {
    total_exercises: number;
    nims_compliant_exercises: number;
    total_participants: number;
  };
  effectiveness_summary: {
    total_evaluations: number;
    avg_reaction_rating: number | null;
    avg_knowledge_gain: number | null;
  };
  record_completeness: {
    total_records: number;
    completeness_pct: number;
    nfpa_1401_compliant: boolean;
    field_details: RecordCompletenessField[];
  };
  // No `iso_readiness` block: the report carries only the headline
  // `executive_summary.iso_readiness_pct`. The full category breakdown lives
  // on GET /compliance/iso-readiness, which the ISO Readiness tab calls.
}

// =============================================================================
// Compliance Requirements Configuration
// =============================================================================

export interface AdminHoursRequirementItem {
  category_id: string;
  required_hours: number;
  frequency: string;
}

export interface AdminHoursComplianceItem {
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  requiredHours: number;
  loggedHours: number;
  frequency: string;
  status: string;
  periodStart: string;
  periodEnd: string;
}

export interface ComplianceProfile {
  id: string;
  configId: string;
  name: string;
  description?: string;
  membershipTypes?: string[];
  roleIds?: string[];
  compliantThresholdOverride?: number;
  atRiskThresholdOverride?: number;
  // null: no required list was ever set (only possible through the API), so
  // the profile grades every applicable requirement except its optional ones.
  // Distinct from [], which grades nothing.
  requiredRequirementIds?: string[] | null;
  optionalRequirementIds?: string[] | null;
  adminHoursRequirements?: AdminHoursRequirementItem[];
  isActive: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface ComplianceProfileCreate {
  name: string;
  // `| null` alongside `| undefined`: undefined omits the key (create-only
  // shorthand for "not set"), but this payload is also reused as the *update*
  // body (see `handleSaveProfile`), where an omitted key means "leave alone"
  // and only an explicit null clears an override back to the org default.
  description?: string | null | undefined;
  membership_types?: string[] | undefined;
  role_ids?: string[] | undefined;
  compliant_threshold_override?: number | null | undefined;
  at_risk_threshold_override?: number | null | undefined;
  required_requirement_ids?: string[] | undefined;
  optional_requirement_ids?: string[] | undefined;
  admin_hours_requirements?: AdminHoursRequirementItem[] | undefined;
  is_active?: boolean | undefined;
  priority?: number | undefined;
}

export interface ComplianceProfileUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  membership_types?: string[] | undefined;
  role_ids?: string[] | undefined;
  compliant_threshold_override?: number | null | undefined;
  at_risk_threshold_override?: number | null | undefined;
  required_requirement_ids?: string[] | undefined;
  optional_requirement_ids?: string[] | undefined;
  admin_hours_requirements?: AdminHoursRequirementItem[] | undefined;
  is_active?: boolean | undefined;
  priority?: number | undefined;
}

/** One position-addressed monthly email: on or off, and which positions get it. */
export interface PositionEmailSettings {
  enabled: boolean;
  /** Office keys (`chief`, `training_officer`) or the department's position slugs. */
  positions: string[];
}

/** The monthly training emails, as the config response returns them (camelCase). */
export interface MonthlyEmailsSettings {
  memberSummary: { enabled: boolean; expiringWithinDays: number };
  officerReport: PositionEmailSettings;
  chiefEscalation: PositionEmailSettings;
}

/** The monthly emails, as the preview endpoint names them. */
export type MonthlyEmailKind = 'member_summary' | 'officer_report' | 'chief_escalation';

export interface MonthlyEmailPreviewResult {
  sent: boolean;
  detail: string;
}

export interface ComplianceConfigData {
  id: string;
  organizationId: string;
  thresholdType: string;
  compliantThreshold: number;
  atRiskThreshold: number;
  gracePeriodDays: number;
  includeCurrentMonth: boolean;
  /** Absent from a server that predates the setting; read as `full_month`. */
  leaveMonthRule?: LeaveMonthRule;
  autoReportFrequency: string;
  // `| null`, not just `| undefined`: the backend schema field is
  // `Optional[List[...]] = None`, so a config an officer explicitly cleared
  // (CMP2-2) comes back over the wire as an actual `null`, not a missing
  // key. loadConfig's read path must treat that as "empty", not the
  // pre-save placeholder — see CMP2-4.
  reportEmailRecipients?: string[] | null;
  reportDayOfMonth?: number;
  notifyNonCompliantMembers: boolean;
  notifyDaysBeforeDeadline?: number[] | null;
  /** Absent from a server that predates the monthly emails; read as all off. */
  monthlyEmails?: MonthlyEmailsSettings;
  profiles: ComplianceProfile[];
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface ComplianceConfigUpdate {
  threshold_type?: string | undefined;
  compliant_threshold?: number | undefined;
  at_risk_threshold?: number | undefined;
  grace_period_days?: number | undefined;
  include_current_month?: boolean | undefined;
  leave_month_rule?: LeaveMonthRule | undefined;
  auto_report_frequency?: string | undefined;
  // `| null`: this payload also serves `PUT /config` (a partial update, per
  // `exclude_unset` on the backend), where an omitted key leaves the stored
  // value untouched — only an explicit null clears it. See CMP2-2.
  report_email_recipients?: string[] | null | undefined;
  report_day_of_month?: number | undefined;
  notify_non_compliant_members?: boolean | undefined;
  notify_days_before_deadline?: number[] | null | undefined;
  /** Replaces the stored monthly email settings as a whole. */
  monthly_emails?: MonthlyEmailsSettings | undefined;
}

export interface AvailableRequirement {
  id: string;
  name: string;
  requirement_type: string;
  source: string | null;
  frequency: string | null;
  /** Days out of compliance before the chief's monthly email names a member; null never. */
  escalate_after_days?: number | null;
}

/** A position a compliance profile can be scoped to (`role_ids` holds these ids). */
export interface AvailablePosition {
  id: string;
  name: string;
  /** What the monthly emails' recipient setting stores. */
  slug?: string;
}

export interface ComplianceReportGenerate {
  report_type: string;
  year: number;
  month?: number | undefined;
  send_email?: boolean | undefined;
  additional_recipients?: string[] | undefined;
}

export interface ComplianceReportSummary {
  id: string;
  organizationId: string;
  reportType: string;
  periodLabel: string;
  periodYear: number;
  periodMonth?: number;
  status: string;
  summary?: {
    /** Null when no member is graded against anything. */
    overall_compliance_pct: number | null;
    fully_compliant_members: number;
    total_members: number;
    /** Absent on reports stored before not-applicable members were split out. */
    graded_members?: number;
    at_risk_members: number;
    non_compliant_members: number;
    total_training_hours: number;
  };
  emailedTo?: string[];
  emailedAt?: string;
  generatedBy?: string;
  generatedAt: string;
  generationDurationMs?: number;
  errorMessage?: string;
}

export interface ComplianceReportDetail extends ComplianceReportSummary {
  reportData?: Record<string, unknown>;
}

// =============================================================================
// Contributed Hours (combined training + admin hours for reporting)
// =============================================================================

export interface ContributedHoursMember {
  user_id: string;
  name: string;
  training_hours: number;
  admin_hours: number;
  total_hours: number;
}

export interface ContributedHoursCategoryBreakdown {
  category_id: string;
  category_name: string;
  hours: number;
  entries: number;
}

export interface ContributedHoursResponse {
  year: number;
  total_training_hours: number;
  total_admin_hours: number;
  total_contributed_hours: number;
  total_members: number;
  members: ContributedHoursMember[];
  admin_hours_by_category: ContributedHoursCategoryBreakdown[];
}

export interface SeedDefaultsResponse {
  categories_count: number;
  category_names: string[];
  mappings_created: number;
}

// Month-at-a-glance member training roster (records → Monthly Status tab)
export type MemberComplianceStatusColor = 'green' | 'yellow' | 'red' | 'exempt' | 'not_applicable';

export interface MemberPeriodStatusRow {
  user_id: string;
  member_name: string;
  // Activity within the selected window
  trainings_completed: number;
  hours_completed: number;
  last_activity?: string | null;
  // Current overall compliance standing
  compliance_status: MemberComplianceStatusColor;
  requirements_met: number;
  requirements_total: number;
}

export interface MemberPeriodStatusResponse {
  start_date: string;
  end_date: string;
  members: MemberPeriodStatusRow[];
  generated_at: string;
}

// ============================================
// Shift Evaluation Templates
// ============================================

export const ShiftEvaluationStatistic = {
  CALLS: 'calls',
  TRANSPORTS: 'transports',
  REFUSALS: 'refusals',
} as const;
export type ShiftEvaluationStatistic = (typeof ShiftEvaluationStatistic)[keyof typeof ShiftEvaluationStatistic];

export const GeneralShiftEvaluationMode = {
  OFF: 'off',
  OPTIONAL: 'optional',
  REQUIRED: 'required',
} as const;
export type GeneralShiftEvaluationMode = (typeof GeneralShiftEvaluationMode)[keyof typeof GeneralShiftEvaluationMode];

export interface ShiftEvaluationScaleLevel {
  value: number;
  label: string;
}

export interface ShiftEvaluationHeaderField {
  /** Kept across edits; omitted for a new field and minted by the server. */
  key?: string | undefined;
  label: string;
  type: 'text' | 'choice';
  options: string[];
  required: boolean;
}

export interface ShiftEvaluationTemplateItem {
  key?: string | undefined;
  label: string;
  description?: string | null | undefined;
  comment_always_required: boolean;
}

export interface ShiftEvaluationTemplateSection {
  key?: string | undefined;
  title: string;
  column_heading: string;
  items: ShiftEvaluationTemplateItem[];
}

/** The whole template as the editor saves it (create and update take the same body). */
export interface ShiftEvaluationTemplateWrite {
  name: string;
  description?: string | null | undefined;
  is_active: boolean;
  scale: ShiftEvaluationScaleLevel[];
  allow_not_applicable: boolean;
  not_applicable_label: string;
  comment_required_at_or_below: number | null;
  header_fields: ShiftEvaluationHeaderField[];
  statistics: ShiftEvaluationStatistic[];
  sections: ShiftEvaluationTemplateSection[];
  closing_comments_label?: string | null | undefined;
  closing_comments_hint?: string | null | undefined;
  evaluator_rule: 'shift_officer';
  /** Seat tokens; read only when this is the department's general form. */
  evaluated_seats: string[];
}

export interface ShiftEvaluationTemplate extends ShiftEvaluationTemplateWrite {
  id: string;
  organization_id: string;
  version: number;
  /** Programs that use this form. */
  program_names: string[];
  is_general_form: boolean;
  created_at: string;
  updated_at: string;
}

export interface ShiftEvaluationSettings {
  general_shift_evaluation_template_id: string | null;
  general_shift_evaluation_mode: GeneralShiftEvaluationMode;
  one_shift_evaluation_for_multiple_programs: boolean;
  /** Days after an outside shift ends that a preceptor link stays open. */
  shift_evaluation_link_days: number;
}

export interface ShiftEvaluationSettingsUpdate {
  general_shift_evaluation_template_id?: string | null | undefined;
  general_shift_evaluation_mode?: GeneralShiftEvaluationMode | undefined;
  one_shift_evaluation_for_multiple_programs?: boolean | undefined;
  shift_evaluation_link_days?: number | undefined;
}

/** A no-login link an outside preceptor fills one evaluation out through. */
export interface PreceptorLink {
  id: string;
  scope_key: string;
  /** The link itself, a bearer credential: shown as a QR code and copied. */
  url: string;
  expires_at: string;
  created_at: string;
  created_by_member: boolean;
  preceptor_email: string | null;
  last_sent_at: string | null;
  /** Whether this request's email went out. */
  email_sent: boolean;
}

/** What the preceptor's page shows: the member, the shift and the form. */
export interface PublicShiftEvaluationView {
  organization_name: string;
  member_name: string;
  shift_date: string;
  shift_start: string | null;
  shift_end: string | null;
  unit_label: string | null;
  template: ShiftEvaluationFormSnapshot;
  expires_at: string;
}

// ============================================
// Shift Evaluations (filled out)
// ============================================

/** A copy of the form an evaluation was filled out on (the server's snapshot). */
export interface ShiftEvaluationFormSnapshot {
  id?: string | undefined;
  version?: number | undefined;
  name: string;
  scale: ShiftEvaluationScaleLevel[];
  allow_not_applicable: boolean;
  not_applicable_label: string;
  comment_required_at_or_below: number | null;
  header_fields: ShiftEvaluationHeaderField[];
  statistics: ShiftEvaluationStatistic[];
  sections: ShiftEvaluationTemplateSection[];
  closing_comments_label?: string | null | undefined;
  closing_comments_hint?: string | null | undefined;
}

export interface ShiftEvaluationItemAnswer {
  rating: number | null;
  not_applicable: boolean;
  comment?: string | null | undefined;
}

export interface ShiftEvaluationSummary {
  id: string;
  status: 'draft' | 'submitted';
  average_rating: number | null;
  rated_count: number;
  low_rating_count: number;
  evaluator_name: string | null;
  submitted_at: string | null;
  updated_at: string | null;
}

export interface ShiftEvaluationRequirement {
  member_id: string;
  member_name: string;
  seat: string | null;
  /** An enrollment id, 'combined' or 'general'. */
  scope_key: string;
  program_names: string[];
  required: boolean;
  template_options: { id: string; name: string }[];
  evaluation: ShiftEvaluationSummary | null;
}

/** What an evaluation is about: a department shift, or a shift logged on an outside agency's unit. */
export type ShiftEvaluationOccasion = 'shift' | 'external';

export interface ShiftEvaluationRoster {
  occasion: ShiftEvaluationOccasion;
  shift_id: string | null;
  external_shift_id: string | null;
  shift_date: string;
  shift_start: string | null;
  shift_end: string | null;
  unit_label: string | null;
  platoon: string | null;
  requirements: ShiftEvaluationRequirement[];
}

export interface ShiftEvaluationDetail {
  id: string;
  member_id: string;
  member_name: string | null;
  evaluator_id: string | null;
  evaluator_name: string | null;
  occasion: ShiftEvaluationOccasion;
  shift_id: string | null;
  external_shift_id: string | null;
  /** The outside preceptor named on an outside-shift evaluation. */
  preceptor_name: string | null;
  /** Submitted by the preceptor through a no-login link. */
  via_preceptor_link?: boolean;
  /** The evaluated member made that link themselves. */
  link_created_by_member?: boolean;
  shift_date: string;
  shift_start: string | null;
  shift_end: string | null;
  unit_label: string | null;
  scope_key: string;
  program_names: string[];
  template_id: string | null;
  template_version: number;
  template: ShiftEvaluationFormSnapshot;
  status: 'draft' | 'submitted';
  header_values: Record<string, string>;
  statistics: Partial<Record<ShiftEvaluationStatistic, number>>;
  responses: Record<string, ShiftEvaluationItemAnswer>;
  closing_comments: string | null;
  average_rating: number | null;
  rated_count: number;
  low_rating_count: number;
  submitted_at: string | null;
  updated_at: string | null;
}

export interface ShiftEvaluationFormResponse {
  requirement: ShiftEvaluationRequirement;
  occasion: ShiftEvaluationOccasion;
  shift_id: string | null;
  external_shift_id: string | null;
  shift_date: string;
  shift_start: string | null;
  shift_end: string | null;
  unit_label: string | null;
  platoon: string | null;
  template: ShiftEvaluationFormSnapshot;
  template_id: string | null;
  evaluation: ShiftEvaluationDetail | null;
  prefill_statistics: Partial<Record<ShiftEvaluationStatistic, number>>;
}

export interface ShiftEvaluationSaveBody {
  template_id?: string | undefined;
  header_values: Record<string, string>;
  statistics: Partial<Record<ShiftEvaluationStatistic, number>>;
  responses: Record<string, ShiftEvaluationItemAnswer>;
  closing_comments?: string | null | undefined;
  /** Outside shifts only: the preceptor who did the evaluating. */
  preceptor_name?: string | null | undefined;
  submit: boolean;
}

/** A logged outside shift still waiting on its evaluation. */
export interface OutsideShiftAwaitingEvaluation {
  entry_id: string;
  member_id: string;
  member_name: string | null;
  shift_date: string;
  start_at: string | null;
  end_at: string | null;
  agency_name: string;
  apparatus_name: string;
  evaluation_status: 'needed' | 'draft';
  /** The evaluation to open first: the first one not yet submitted. */
  scope_key: string;
}

/** A Chief's override of a session-attendance requirement for one member. */
export interface RequirementOverride {
  id: string;
  requirement_id: string;
  user_id: string;
  member_name: string;
  start_date: string;
  end_date: string;
  reason: string;
  granted_by_name?: string | null;
  granted_at: string;
  revoked_at?: string | null;
  revoked_by_name?: string | null;
}

export interface RequirementOverrideCreate {
  user_id: string;
  start_date: string;
  end_date: string;
  reason: string;
}

// ── Possible double credit ────────────────────────────────────────

/** One side of a possible double credit (snake_case, as the API serves it). */
export interface DoubleCreditRecord {
  id: string;
  course_name: string;
  course_id?: string | null;
  completion_date?: string | null;
  hours_completed: number;
  source_event_id?: string | null;
}

/**
 * A finalized event's record beside the member's own record of the same class
 * and day (owner decision 2026-11-23: flagged, never merged).
 */
export interface DoubleCreditPair {
  id: string;
  user_id: string;
  member_name: string;
  /** `same_course`: both name one library course. `same_name`: equal names, ignoring case and punctuation. */
  match_reason: string;
  detected_at: string;
  event_record: DoubleCreditRecord;
  other_record: DoubleCreditRecord;
  /** The other record came from an approved self-report; otherwise an officer entered it. */
  other_from_self_report: boolean;
}

export interface DoubleCreditView {
  items: DoubleCreditPair[];
  total: number;
}

// ── Course links ──────────────────────────────────────────────────

/** A library course, as the course-links screen offers it. */
export interface CourseLinkCourse {
  id: string;
  name: string;
  code?: string | null;
}

/**
 * One name training records with no library course carry. Spellings that
 * differ only in case, punctuation, a trailing provider id or a "CAPCE"
 * prefix are one name; `key` is what a link names it by.
 */
export interface CourseLinkName {
  key: string;
  label: string;
  spellings: { name: string; records: number }[];
  records: number;
  members: number;
  first_date: string | null;
  last_date: string | null;
  suggested_course: CourseLinkCourse | null;
}

export interface CourseLinksView {
  items: CourseLinkName[];
  total: number;
  offset: number;
  limit: number;
  /** Across every name, not just this page. */
  suggested_names: number;
  suggested_records: number;
  courses: CourseLinkCourse[];
}

export interface CourseLinkResult {
  names: number;
  records: number;
}

/** One past Course Links link, for the screen's history. */
export interface CourseLinkHistoryItem {
  id: string;
  course_id: string | null;
  course_name: string;
  label: string;
  record_count: number;
  linked_by_name: string | null;
  linked_at: string;
  undone_at: string | null;
  undone_by_name: string | null;
}

export interface CourseLinkHistory {
  items: CourseLinkHistoryItem[];
  total: number;
  offset: number;
  limit: number;
}

export interface CourseUnlinkResult {
  reverted: number;
  /** Records changed since the link, or linked elsewhere by hand: they keep their course. */
  kept: number;
}
