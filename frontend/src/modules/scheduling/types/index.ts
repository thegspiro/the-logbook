/**
 * Scheduling Module Types
 *
 * Request/response types for the scheduling API service.
 * These mirror the backend Pydantic schemas in backend/app/schemas/scheduling.py.
 */

import type { AssignmentStatus, RequestStatus } from '../../../constants/enums';
import type { StaffingTileParams } from '../utils/staffingTileFilter';

// ============================================================================
// Shift Create/Update
// ============================================================================

export interface ShiftCreate {
  shift_date: string; // ISO date
  start_time: string; // ISO datetime
  end_time?: string | undefined;
  template_id?: string | undefined;
  apparatus_id?: string | undefined;
  station_id?: string | undefined;
  shift_officer_id?: string | undefined;
  color?: string | undefined;
  positions?: Array<string | { position: string; required?: boolean }> | undefined;
  min_staffing?: number | undefined;
  notes?: string | undefined;
  activities?: unknown;
  /** Set to build the shift as a training shift from the start. */
  training_positions?: Array<{ position: string; in_place_of?: string }> | undefined;
}

export interface ShiftUpdate {
  shift_date?: string;
  start_time?: string;
  end_time?: string;
  apparatus_id?: string;
  station_id?: string;
  shift_officer_id?: string;
  color?: string;
  notes?: string;
  activities?: unknown;
}

// ============================================================================
// Attendance Create/Update
// ============================================================================

export interface AttendanceCreate {
  user_id: string;
  checked_in_at?: string;
  checked_out_at?: string;
}

export interface AttendanceUpdate {
  checked_in_at?: string;
  checked_out_at?: string;
  duration_minutes?: number;
}

// ============================================================================
// Assignment Create/Update
// ============================================================================

export interface AssignmentCreate {
  user_id: string;
  position?: string;
  /** Required on a community-outreach signup sheet, ignored on a duty shift. */
  outreach_role?: string | undefined;
  notes?: string;
  is_training?: boolean;
  training_program_id?: string | undefined;
  training_evaluator_id?: string | undefined;
  /** Seat the member in an ungranted custom seat (scheduling.manage; LB-SCHED-004). */
  override_seat_eligibility?: boolean | undefined;
  /**
   * Seat a member who is not medically cleared for the seat (scheduling.manage;
   * LB-SCHED-005). Requires `override_medical_clearance_reason`.
   */
  override_medical_clearance?: boolean | undefined;
  /** Audited only; kept apart from `override_reason` so it never reaches the notes. */
  override_medical_clearance_reason?: string | undefined;
  /** Required with a seat override; audited, and noted on the assignment. */
  override_reason?: string | undefined;
}

export interface AssignmentUpdate {
  position?: string;
  assignment_status?: AssignmentStatus;
  /** `null` clears the note; an omitted key leaves it alone (update reads exclude_unset). */
  notes?: string | null | undefined;
  is_training?: boolean;
  training_program_id?: string | undefined;
  training_evaluator_id?: string | undefined;
}

// ============================================================================
// Swap Request Create/Review
// ============================================================================

export interface SwapRequestCreate {
  offering_shift_id: string;
  requesting_shift_id?: string | undefined;
  target_user_id?: string | undefined;
  reason?: string | undefined;
}

export interface SwapRequestReview {
  status: 'approved' | 'denied' | 'cancelled';
  reviewer_notes?: string;
  /** Approve a two-way exchange whose members are not both qualified for the
   *  seat they take. Recorded on the request and in the audit log. */
  override_qualification?: boolean;
}

/**
 * A seat the caller could exchange theirs for. The server lists only pairs
 * where both members are cleared for the seat they would take, by the same
 * rule that refuses an unqualified exchange when it is submitted.
 */
/** An open swap the caller is cleared to pick up (`GET /swap-requests/open`). */
export interface OpenSwapPickup {
  swap_request_id: string;
  shift_id: string;
  shift_date: string;
  start_time?: string | null;
  end_time?: string | null;
  position?: string | null;
  requesting_user_name?: string | null;
  apparatus_label?: string | null;
  reason?: string | null;
}

export interface ExchangeCandidate {
  shift_id: string;
  shift_date: string;
  start_time?: string | null;
  user_id: string;
  user_name?: string | null;
  position?: string | null;
}

/**
 * A member who could take over the caller's seat on a shift.
 *
 * The server has already excluded anyone who cannot accept — on the shift
 * already, not cleared for the seat, or working a tour that abuts this one —
 * so the picker never offers a trade that would be refused.
 */
export interface TradeCandidate {
  user_id: string;
  user_name?: string | null;
  rank?: string | null;
  rank_display_name?: string | null;
  position: string;
  shifts_this_month: number;
  owes_trade: boolean;
}

// ============================================================================
// Standing Shifts (recurring member self-signup)
// ============================================================================

export const StandingShiftPattern = {
  WEEKLY: 'weekly',
  BIWEEKLY: 'biweekly',
  MONTHLY: 'monthly',
} as const;
export type StandingShiftPattern = (typeof StandingShiftPattern)[keyof typeof StandingShiftPattern];

/**
 * Which half of the day a standing claim targets. Departments define their own
 * templates and times, so a claim names the window rather than a template and
 * the series matches whatever shift starts in it.
 */
export const StandingShiftPeriod = {
  DAY: 'day',
  NIGHT: 'night',
} as const;
export type StandingShiftPeriod = (typeof StandingShiftPeriod)[keyof typeof StandingShiftPeriod];

export interface StandingShiftClaim {
  id: string;
  organization_id: string;
  user_id: string;
  pattern: StandingShiftPattern;
  /** 0 = Sunday … 6 = Saturday, matching the weekday picker. */
  weekday: number;
  period: StandingShiftPeriod;
  position: string;
  apparatus_id?: string | null;
  start_date: string;
  end_date: string;
  is_active: boolean;
  ended_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StandingShiftPreviewParams {
  pattern: StandingShiftPattern;
  weekday: number;
  period: StandingShiftPeriod;
  start_date: string;
  end_date: string;
  apparatus_id?: string | undefined;
}

/**
 * Why one date in a series can or cannot be claimed. Every date is reported,
 * including the ones that cannot be taken — a preview that dropped them would
 * understate the commitment the member is about to make.
 */
export type StandingShiftDateStatus = 'available' | 'conflict' | 'already_yours' | 'full' | 'no_shift';

export interface StandingShiftPreviewDate {
  date: string;
  shift_id?: string | null;
  status: StandingShiftDateStatus;
}

export interface StandingShiftPreview {
  dates: StandingShiftPreviewDate[];
  claimable_count: number;
  conflict_count: number;
  missing_count: number;
}

export interface StandingShiftCreate {
  pattern: StandingShiftPattern;
  weekday: number;
  period: StandingShiftPeriod;
  position: string;
  start_date: string;
  end_date: string;
  apparatus_id?: string | undefined;
}

export interface StandingShiftCreateResult {
  claim: StandingShiftClaim;
  claimed: number;
  skipped: number;
  no_shift: number;
}

// ============================================================================
// Time Off Create/Review
// ============================================================================

export interface TimeOffCreate {
  start_date: string;
  end_date: string;
  reason?: string | undefined;
}

export interface TimeOffReview {
  status: 'approved' | 'denied' | 'cancelled';
  reviewer_notes?: string;
}

// ============================================================================
// Template Create/Update
// ============================================================================

export interface ShiftTemplateCreate {
  name: string;
  start_time_of_day: string;
  end_time_of_day: string;
  duration_hours: number;
  description?: string;
  color?: string;
  positions?: string[];
  min_staffing?: number;
  category?: string;
  apparatus_type?: string;
  apparatus_id?: string;
  is_default?: boolean;
  open_to_all_members?: boolean;
}

export interface ShiftTemplateUpdate {
  name?: string;
  description?: string;
  start_time_of_day?: string;
  end_time_of_day?: string;
  duration_hours?: number;
  color?: string;
  positions?: string[];
  min_staffing?: number;
  category?: string;
  apparatus_type?: string;
  apparatus_id?: string;
  is_default?: boolean;
  /** True reactivates a template that was deactivated because it was in use. */
  is_active?: boolean;
  open_to_all_members?: boolean;
}

// ============================================================================
// Position Eligibility
// ============================================================================

export interface EligiblePositionsResponse {
  positions: string[];
  is_excluded: boolean;
  /**
   * Of `positions`, the ones that still have an unclaimed seat on the shift —
   * absent when no shift was asked about, and from a backend predating the
   * field. Reported separately rather than by narrowing `positions` so a screen
   * can tell "you are not cleared for this shift" apart from "your positions
   * are all taken": the first sends the member to a scheduling admin about
   * their qualifications, the second to a different shift.
   */
  open_positions?: string[];
}

export interface SchedulingEligibilitySettings {
  excluded_membership_types: string[];
  open_positions: string[];
}

/** Why a member holds a position: their rank, a completed program, or an
 *  org-wide open position. `label` names the specific rank or program. */
export interface PositionEligibilitySource {
  type: 'rank' | 'qualification' | 'training' | 'open';
  label: string;
  /**
   * Calendar date the qualification lapses. Set only for `qualification`, and
   * only when that card expires at all — a credential like Firefighter I has
   * no expiry, which is not the same as having lapsed.
   */
  expires_on?: string | null;
}

export interface RosterApparatusClearance {
  apparatus_id: string;
  unit_number: string;
  certification_expiration: string | null;
}

export interface PositionRosterMember {
  user_id: string;
  user_name: string;
  rank: string | null;
  rank_display_name: string | null;
  membership_type: string;
  platoon: string | null;
  sources: PositionEligibilitySource[];
  evoc_level_number: number | null;
  evoc_level_name: string | null;
  apparatus_cleared: RosterApparatusClearance[];
}

export interface PositionRosterResponse {
  position: string;
  members: PositionRosterMember[];
  excluded_membership_types: string[];
  is_open_position: boolean;
}

// ============================================================================
// Pattern Create/Update/Generate
// ============================================================================

export interface ShiftPatternCreate {
  name: string;
  pattern_type: 'daily' | 'weekly' | 'platoon' | 'custom';
  start_date: string;
  description?: string | undefined;
  template_id?: string | undefined;
  rotation_days?: number | undefined;
  days_on?: number | undefined;
  days_off?: number | undefined;
  schedule_config?: Record<string, unknown> | undefined;
  end_date?: string | undefined;
  assigned_members?: Array<{ user_id: string; position: string; platoon?: string }> | undefined;
}

export interface ShiftPatternUpdate {
  name?: string;
  description?: string;
  pattern_type?: 'daily' | 'weekly' | 'platoon' | 'custom';
  template_id?: string;
  rotation_days?: number;
  days_on?: number;
  days_off?: number;
  schedule_config?: Record<string, unknown>;
  start_date?: string;
  end_date?: string;
  assigned_members?: Array<{ user_id: string; position: string; platoon?: string }>;
  /** False pauses the pattern; neither manual nor scheduled generation runs it. */
  is_active?: boolean;
}

export interface PatternGenerateRequest {
  start_date: string;
  end_date: string;
}

export interface PatternGenerateResponse {
  shifts_created: number;
  /** Driver seats generation left empty for want of an EVOC level; absent when none. */
  driver_warnings?: string[] | undefined;
  /**
   * Members the pattern names whom generation could not seat — not eligible for
   * the seat, the seat already full, or a conflict that date; absent when none.
   */
  seat_warnings?: string[] | undefined;
}

/**
 * What automatic generation did with a pattern as it was saved. `error` says
 * why it made nothing; the pattern is saved either way.
 */
export interface PatternAutoGeneration extends PatternGenerateResponse {
  error?: string | null | undefined;
}

// ============================================================================
// Basic Apparatus Create/Update
// ============================================================================

export interface BasicApparatusCreate {
  unit_number: string;
  name: string;
  apparatus_type?: string;
  min_staffing?: number;
  positions?: string[];
}

export interface BasicApparatusUpdate {
  unit_number?: string;
  name?: string;
  apparatus_type?: string;
  min_staffing?: number;
  positions?: string[];
}

// ============================================================================
// Query Filters
// ============================================================================

export interface SwapRequestFilters extends StaffingTileParams {
  status?: RequestStatus;
  user_id?: string;
  skip?: number;
  limit?: number;
}

export interface TimeOffFilters extends StaffingTileParams {
  status?: RequestStatus;
  user_id?: string;
  skip?: number;
  limit?: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  skip: number;
  limit: number;
}

export interface ReportFilters {
  start_date?: string;
  end_date?: string;
  user_id?: string;
  group_by?: string;
}

export interface AvailabilityFilters {
  date?: string;
  start_date?: string;
  end_date?: string;
}

// ============================================================================
// Report Responses
// ============================================================================

export interface MemberHoursReportEntry {
  user_id: string;
  email: string;
  first_name: string;
  last_name: string;
  /**
   * Worked: measured from attendance check-in/check-out. This is the
   * authoritative figure — anything that credits or pays a member uses it.
   */
  shifts_attended: number;
  worked_minutes: number;
  worked_hours: number;
  /**
   * Scheduled: assignment durations, i.e. the plan. Shown alongside so the
   * difference from what was actually worked is visible rather than being
   * something a reader has to know to ask about.
   */
  shifts_scheduled: number;
  scheduled_minutes: number;
  scheduled_hours: number;
  /**
   * Shifts the member logged on another jurisdiction's apparatus. Counted
   * toward their credit, but kept out of `worked_*` so worked stays
   * comparable with scheduled.
   */
  external_shifts?: number;
  external_minutes?: number;
  external_hours?: number;
}

export interface MemberHoursReport {
  members: MemberHoursReportEntry[];
  period_start: string;
  period_end: string;
  total_members: number;
}

// The coverage report endpoint returns a bare array of per-period entries (see
// backend get_shift_coverage_report), not a wrapper object.
export interface CoverageReportEntry {
  date: string;
  total_shifts: number;
  total_assigned: number;
  total_confirmed: number;
  understaffed_shifts: number;
}

export interface CallVolumeReportEntry {
  period: string;
  total_calls: number;
  by_type: Record<string, number>;
  avg_response_seconds?: number | null;
}

export interface CallVolumeReport {
  periods: CallVolumeReportEntry[];
  /** Over every call in the range, not the average of the periods' averages. */
  avg_response_seconds: number | null;
}

export interface AvailabilityRecord {
  user_id: string;
  user_name?: string;
  email?: string;
  available_dates: string[];
  unavailable_dates: string[];
  total_shifts_assigned: number;
  time_off_days: number;
}

// ============================================================================
// EVOC Warning (returned with driver assignments)
// ============================================================================

export interface EvocWarning {
  type: string;
  message: string;
  severity: 'warning' | 'error';
}

// ============================================================================
// Signup Response
// ============================================================================

export interface ShiftSignupResponse {
  id: string;
  shift_id: string;
  user_id: string;
  position: string;
  status: AssignmentStatus;
}

// ============================================================================
// Shift Calls / Runs
// ============================================================================

export interface ShiftCallRecord {
  id: string;
  organization_id: string;
  shift_id: string;
  incident_number?: string | null;
  incident_type: string;
  dispatched_at?: string | null;
  on_scene_at?: string | null;
  cleared_at?: string | null;
  cancelled_en_route: boolean;
  medical_refusal: boolean;
  responding_members?: string[] | null;
  notes?: string | null;
  created_at: string;
}

// ============================================================================
// Shift Close-Out (resumable wizard)
// ============================================================================

/** One department-defined call type. The slug is stored; the label is display. */
export interface CallTypeOption {
  slug: string;
  label: string;
  /**
   * Retired types stay configured so their history keeps resolving to a
   * label, but are no longer offered at close-out. The close-out endpoint
   * already filters on this, so the wizard renders whatever it is served.
   */
  active: boolean;
}

export interface CloseoutMemberState {
  user_id: string;
  user_name: string;
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  hours: number;
  /** null means the officer has not set credit — the UI shows the shift count. */
  call_count?: number | null;
  missing_checkout: boolean;
}

export interface CloseoutAttachableCall {
  id: string;
  call_date: string;
  call_type?: string | null;
  source: string;
  /** The other units on the call — never this shift's own apparatus. */
  apparatus_ids: string[];
  /** What an officer recognises the call by ("Engine 5"). */
  unit_labels: string[];
  /** This shift already claims the call; unticking it detaches. */
  attached: boolean;
}

export interface CloseoutState {
  shift_id: string;
  is_finalized: boolean;
  /** 0 = not started, 1 = attendance saved, 2 = calls saved. */
  closeout_step: number;
  call_tracking_mode: string;
  call_types: CallTypeOption[];
  members: CloseoutMemberState[];
  /** Summed across the crew — several times the length of the shift. */
  combined_hours: number;
  reported_call_count: number;
  reported_call_types: Record<string, number>;
  /**
   * Calls another unit logged while this shift was on — the shared-call
   * picker. Claimed ones (`attached`) are part of `reported_call_count`.
   */
  attachable_calls: CloseoutAttachableCall[];
  /**
   * The member whose times the caller may not change: their own, when they
   * run the shift without scheduling.manage (ADV2-8). Null when the caller may
   * record everyone.
   */
  own_hours_locked_user_id?: string | null | undefined;
  /** What the shift already hands to the next crew, on one that was reopened. */
  pass_down_notes?: string | null | undefined;
}

/** What close-out still needs in trainee reports (GET /shifts/{id}/trainee-reports). */
export interface TraineeReportRequirement {
  /** The department requires a report for each member in a training seat. */
  required: boolean;
  missing: { user_id: string; name: string }[];
  /**
   * Shift evaluations still to be submitted, whatever `required` says: a form
   * attached to a program requires them. `name` carries the program(s).
   * Absent from a server older than this field.
   */
  missing_evaluations?: { user_id: string; name: string }[] | undefined;
  /** The viewer may close out without them (scheduling.manage). */
  can_override: boolean;
}

export interface CloseoutAttendanceEntry {
  user_id: string;
  checked_in_at?: string | null;
  checked_out_at?: string | null;
}

export interface CloseoutCallsPayload {
  reported_call_count?: number | null;
  reported_call_types?: Record<string, number> | undefined;
  /** Calls another unit logged that this shift was also on. */
  attach_call_ids?: string[] | undefined;
  /** Calls claimed earlier that the officer has unticked. */
  detach_call_ids?: string[] | undefined;
}

export interface MemberCallCredit {
  user_id: string;
  call_count: number;
}

export interface ShiftCallCreate {
  incident_type: string;
  incident_number?: string | undefined;
  dispatched_at?: string | undefined;
  on_scene_at?: string | undefined;
  cleared_at?: string | undefined;
  cancelled_en_route?: boolean | undefined;
  medical_refusal?: boolean | undefined;
  responding_members?: string[] | undefined;
  notes?: string | undefined;
}

/**
 * The update endpoint reads exclude_unset, so an omitted key keeps the stored
 * value and `null` is how a cleared optional field reaches the database.
 */
export interface ShiftCallUpdate extends Partial<
  Omit<ShiftCallCreate, 'incident_number' | 'dispatched_at' | 'on_scene_at' | 'cleared_at' | 'notes'>
> {
  incident_number?: string | null | undefined;
  dispatched_at?: string | null | undefined;
  on_scene_at?: string | null | undefined;
  cleared_at?: string | null | undefined;
  notes?: string | null | undefined;
}
