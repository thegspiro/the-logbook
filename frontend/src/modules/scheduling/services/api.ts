/**
 * Scheduling API Service
 *
 * Handles all API calls for the Scheduling module.
 */

import { AxiosError, type AxiosRequestConfig } from 'axios';
import { createApiClient } from '../../../utils/createApiClient';
import { asArray, expectArray } from '../../../utils/asArray';
import { readDeleteOutcome, type DeleteOutcome } from '../../../utils/deleteOutcome';
import type { ShiftDutyType } from '../../../constants/enums';
import type { StaffingTileParams } from '../utils/staffingTileFilter';
import type {
  Assignment,
  SwapRequest as SchedulingSwapRequest,
  TimeOffRequest as SchedulingTimeOffRequest,
  ShiftPattern as SchedulingShiftPattern,
} from '../../../types/scheduling';
import type {
  ShiftCreate,
  ShiftUpdate,
  AssignmentCreate,
  AssignmentUpdate,
  SwapRequestCreate,
  ExchangeCandidate,
  OpenSwapPickup,
  SwapRequestReview,
  SwapRequestFilters,
  PaginatedResponse,
  TimeOffCreate,
  TimeOffReview,
  TimeOffFilters,
  CallTypeOption,
  CloseoutState,
  TraineeReportRequirement,
  CloseoutAttendanceEntry,
  CloseoutCallsPayload,
  MemberCallCredit,
  ShiftTemplateCreate,
  ShiftTemplateUpdate,
  ShiftPatternCreate,
  ShiftPatternUpdate,
  PatternGenerateRequest,
  PatternGenerateResponse,
  PatternAutoGeneration,
  BasicApparatusCreate,
  BasicApparatusUpdate,
  ReportFilters,
  AvailabilityFilters,
  MemberHoursReport,
  CoverageReportEntry,
  CallVolumeReport,
  AvailabilityRecord,
  ShiftSignupResponse,
  EligiblePositionsResponse,
  PositionRosterResponse,
  EvocWarning,
  SchedulingEligibilitySettings,
  ShiftCallRecord,
  ShiftCallCreate,
  ShiftCallUpdate,
  TradeCandidate,
  StandingShiftClaim,
  StandingShiftCreate,
  StandingShiftCreateResult,
  StandingShiftPreview,
  StandingShiftPreviewParams,
} from '../types';

// ============================================
// Types
// ============================================

/** A single position slot on a shift/apparatus/template. */
export interface PositionSlot {
  position: string;
  required: boolean;
  allow_administrative_members?: boolean;
}

/**
 * One occupied seat on a shift, carried on every shift the calendar fetches.
 *
 * The month fetch returns these so the day panel can render "who is on this
 * shift" without a request per day, and so a calendar cell can be coloured by
 * "you are on it" at all.
 */
export interface ShiftRosterSeat {
  assignment_id: string;
  user_id: string;
  user_name?: string | null;
  position?: string | null;
  /** What this member is doing at an outreach event. Null on a duty shift. */
  outreach_role?: string | null;
  outreach_role_label?: string | null;
  status?: string | null;
  is_training?: boolean;
  /** A trainee's own: the crew seat they ride in, or null in a spare one. */
  crew_seat?: string | null;
  /**
   * Whether this member is counted in the crew. False for a trainee who is
   * not cleared for the crew seat they ride in. Decided by the server.
   */
  counts_as_crew?: boolean;
}

/** One role on a community-outreach signup sheet, and how full it is. */
export interface OutreachRoleSlot {
  role: string;
  label: string;
  total: number;
  filled: number;
  remaining: number;
  /**
   * Members in line for this role. An open seat in a role with a line is held
   * for the line: the server refuses a direct signup for it. Absent from an
   * older backend, which had no waiting list.
   */
  waiting?: number;
  /** Absent from an older backend, which treated every role as essential. */
  essential?: boolean;
  /** How many of `total` the day cannot run without; 0 for an optional role. */
  required?: number | null;
}

/** A training seat to put on a shift, as the API takes it. */
export interface TrainingSeatRequest {
  /** The seat it trains for. */
  position: string;
  /** The crew seat the trainee rides in. Left out to use a spare seat. */
  in_place_of?: string;
}

/**
 * One training seat on a training shift, beside one of the crew's, for a
 * member still in the program that leads to it.
 */
export interface TrainingSeat {
  /** The seat it trains for, e.g. `driver`. */
  position: string;
  /**
   * The seat a member in it is assigned under, e.g. `training:driver` — what
   * to send to sign up for it or assign somebody to it. Built by the server,
   * so no screen composes it.
   */
  seat: string;
  /** The crew seat the trainee rides in, or null when they use a spare one. */
  in_place_of?: string | null;
  /**
   * The department has named a trainer card for this seat
   * (`trainerQualifications` in the shift settings) and nobody holding it is
   * in the real seat. Set from the moment the training seat exists, whether
   * or not a trainee has taken it; false for a seat with no trainer card.
   */
  trainer_needed?: boolean;
  /** The designated trainer in the real seat, when there is one. */
  trainer_user_id?: string | null;
  trainer_name?: string | null;
  /**
   * The trainer could finish the trainee's report if made its evaluator: the
   * server's verdict on their permissions and the department's authorship
   * rule. The evaluator switch is offered only when this is true.
   */
  trainer_can_evaluate?: boolean;
}

/** The shift's rig cannot respond to calls. Decided by the server. */
export interface ShiftApparatusUnavailable {
  status_name: string;
  since: string | null;
  /** Null when the viewer holds no apparatus permission. */
  reason: string | null;
}

export interface ShiftRecord {
  id: string;
  organization_id: string;
  shift_date: string;
  start_time: string;
  end_time?: string | null;
  apparatus_id?: string;
  apparatus_name?: string;
  apparatus_unit_number?: string;
  apparatus_type?: string;
  /** Set only when the rig's status says it cannot respond. */
  apparatus_unavailable?: ShiftApparatusUnavailable | null;
  platoon?: string | null;
  positions?: PositionSlot[] | null;
  apparatus_positions?: PositionSlot[] | null;
  /** The training seats that make this a training shift. Absent or empty otherwise. */
  training_positions?: TrainingSeat[];
  /**
   * Seats on the apparatus used by neither crew nor trainee. Null when nothing
   * says how many people it carries, so there is no limit.
   */
  spare_seats?: number | null;
  /** Seats the shift needs beyond what the apparatus has. Above 0, no training seat can be added. */
  seats_short?: number;
  min_staffing?: number | null;
  station_id?: string;
  shift_officer_id?: string;
  shift_officer_name?: string;
  color?: string | null;
  notes?: string;
  activities?: unknown;
  open_to_all_members?: boolean;
  /**
   * A community-outreach signup sheet rather than duty coverage. Its seats are
   * named by outreach role (tour guide, educator) instead of by crew position,
   * because nobody is riding a seat on an engine at a school visit.
   */
  is_outreach?: boolean;
  outreach_roles?: OutreachRoleSlot[];
  /** What an outreach sheet is for, e.g. "Station Tour for Lincoln Elementary". */
  outreach_title?: string | null;
  /** `on_call` for a recall shift (crew at home). Absent on older responses. */
  duty_type?: ShiftDutyType;
  attendee_count: number;
  /** Occupied seats. Empty on responses served before the roster existed. */
  roster?: ShiftRosterSeat[];
  call_count: number;
  total_hours?: number | null;
  is_finalized: boolean;
  finalized_at?: string;
  finalized_by?: string;
  status?: 'scheduled' | 'cancelled';
  cancelled_at?: string;
  cancelled_by?: string;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
  created_by?: string;
  attendees?: ShiftAttendanceRecord[];
  platoon_roster?: PlatoonRosterEntry[];
  /**
   * Whether the shift is inside its check-in window, decided by the backend so
   * the rule is not reimplemented here. Only the shift *detail* response carries
   * these; the list endpoint leaves them undefined.
   */
  checkin_open?: boolean;
  checkin_closed_reason?: string | null;
  /**
   * Leadership's per-shift late-signup window, when one is open — the instant
   * that reopening expires. Null on every shift nobody has opened one for.
   * Carried on the list responses too, because the board gates its claim
   * buttons on it.
   */
  late_signup_until?: string | null;
  /**
   * Whether signup is inside its window *for you*, decided by the backend so
   * the rule is not reimplemented here. Actor-relative — a scheduling admin
   * always reads open — so only the shift *detail* response carries them; the
   * list endpoint leaves them undefined.
   */
  signup_open?: boolean;
  signup_closed_reason?: string | null;
}

export interface PlatoonRosterEntry {
  user_id: string;
  user_name: string;
  /** `time_off`: approved scheduling time off, told apart from a leave (2026-12-01). */
  status: 'assigned' | 'on_leave' | 'time_off' | 'not_cleared' | 'available';
}

export interface SchedulingFeatureSettings {
  platoons_enabled: boolean;
  max_hours_per_window?: number | null;
  hours_window_days: number;
  auto_generate_enabled: boolean;
  auto_generate_weeks: number;
  require_end_of_shift_checks: boolean;
  restrict_checkin_to_assigned: boolean;
  /**
   * Members may log timed pre-shift work against an upcoming shift from the
   * vehicle check-in screen. Defaults on; an officer approves each session.
   * Optional because a response from a backend that predates the field omits
   * it, and absent means on.
   */
  pre_shift_work_enabled?: boolean;
  /** Minutes before start_time that member self-signup closes. 0 = at the start. */
  signup_closes_minutes_before: number;
  /** Minutes after start_time an officer may still seat somebody. */
  late_signup_grace_minutes: number;
  /**
   * Hours past its start that a shift with no `end_time` still counts as
   * running, for the roster lock. Resolved by the server from the
   * department's check-in setting; read-only, ignored on a save.
   */
  open_ended_shift_cushion_hours?: number;
  /** Block seating a driver who lacks the apparatus's required EVOC level. */
  enforce_evoc: boolean;
  /**
   * Outside-department shifts wait for an officer's approval before they
   * count. Optional because a backend that predates the field omits it, and
   * absent means off — an entry counts as soon as it is logged.
   */
  external_shifts_require_approval?: boolean;
  /**
   * How the department records call volume. Absent means `detailed` — the
   * behaviour every existing organisation already has.
   */
  call_tracking?: { mode: string; call_types: CallTypeOption[] } | null;
  /**
   * Calls on record per type slug, all dates. Server-computed: it says which
   * types can be deleted outright and which carry history and must be retired
   * instead. Ignored if sent on a write.
   */
  call_type_usage?: Record<string, number>;
  /**
   * Types the editor must not offer to delete. Broader than a non-zero usage
   * count: a filed shift report can outlive the calls it was built from, and
   * deleting the type would leave that report showing a raw slug. Also
   * server-computed and ignored on a write.
   */
  call_type_locked?: string[];
}

export interface PlatoonMember {
  user_id: string;
  user_name: string;
  rank?: string | null;
}

export interface PlatoonGroup {
  // null = the "unassigned" bucket (members with no platoon).
  platoon: string | null;
  member_count: number;
  members: PlatoonMember[];
}

export interface PlatoonOverview {
  platoons_enabled: boolean;
  groups: PlatoonGroup[];
}

/** An upcoming shift a member may log pre-shift work against. */
export interface PreShiftEligibleShift {
  id: string;
  shift_date: string;
  start_time: string;
  end_time?: string | null;
  apparatus_id?: string | null;
  apparatus_name?: string | null;
  apparatus_unit_number?: string | null;
  position?: string | null;
  /** True for a shift on the vehicle the member just scanned. */
  on_scanned_apparatus: boolean;
}

export interface PreShiftEligibleShiftsResponse {
  /** False when the department has turned pre-shift work off. */
  enabled: boolean;
  shifts: PreShiftEligibleShift[];
}

export type PreShiftWorkStatus = 'active' | 'pending' | 'approved' | 'rejected';

export interface PreShiftWorkSession {
  id: string;
  shift_id: string;
  user_id: string;
  user_name?: string | null;
  apparatus_id?: string | null;
  apparatus_name?: string | null;
  started_at: string;
  ended_at?: string | null;
  duration_minutes?: number | null;
  note?: string | null;
  status: PreShiftWorkStatus;
  approved_minutes?: number | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  created_at?: string | null;
  shift_date?: string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
  shift_apparatus_name?: string | null;
  shift_officer_id?: string | null;
  shift_is_finalized: boolean;
}

export interface PreShiftWorkReview {
  decision: 'approve' | 'reject';
  approved_minutes?: number | undefined;
  started_at?: string | undefined;
  ended_at?: string | undefined;
  review_note?: string | undefined;
}

export interface ShiftAttendanceRecord {
  id: string;
  shift_id: string;
  user_id: string;
  user_name?: string;
  checked_in_at?: string;
  checked_out_at?: string;
  duration_minutes?: number;
  call_count?: number;
  created_at: string;
  // True on the member's own check-out when it came more than an hour after
  // the shift ended, and so was recorded at that hour instead.
  check_out_capped?: boolean;
  // Populated by /scheduling/my-attendance-history so the frontend can
  // render attendance-only shifts without a separate shift lookup.
  shift_date?: string;
  shift_start_time?: string;
  shift_end_time?: string;
  /**
   * Whether the shift has been finalized, which is when its hours become
   * credit. Set by /scheduling/my-attendance-history; absent elsewhere.
   */
  shift_is_finalized?: boolean;
}

export interface SchedulingSummary {
  /**
   * Counts of *scheduled* shifts. The hours figure below is of hours
   * actually *worked* (from attendance), so the two will not reconcile —
   * the names carry the distinction because these sit side by side in the UI.
   */
  shifts_scheduled: number;
  shifts_scheduled_this_week: number;
  shifts_scheduled_this_month: number;
  hours_worked_this_month: number;
  /** Setup progress, read by the administration hub's getting-started guide. */
  active_templates: number;
  active_patterns: number;
}

/**
 * One calendar month of the signed-in member's own shift work.
 *
 * `hours`/`shifts`/`calls` are credited figures — attendance on a shift an
 * officer has finalized, the same basis the department's member-hours report
 * uses. `pending_*` is time the member has worked that close-out has not
 * confirmed yet; it is shown alongside rather than added in, so the member's
 * number and their officer's number never disagree without explanation.
 */
export interface MemberHoursMonth {
  year: number;
  /** 1-12. */
  month: number;
  shifts: number;
  hours: number;
  calls: number;
  pending_shifts: number;
  pending_hours: number;
  /**
   * Shifts the member logged on another jurisdiction's apparatus. Counted
   * toward their hours, but reported beside `hours` rather than inside it.
   */
  external_shifts?: number;
  external_hours?: number;
  /** Calls credited on outside units (recorded only by a historical import). */
  external_calls?: number;
  /** How much of `shifts` / `hours` was on recall shifts — part of them, not added. */
  on_call_shifts?: number;
  on_call_hours?: number;
}

export interface MemberHoursTotals {
  shifts: number;
  hours: number;
  calls: number;
  pending_shifts: number;
  pending_hours: number;
  external_shifts?: number;
  external_hours?: number;
  external_calls?: number;
  on_call_shifts?: number;
  on_call_hours?: number;
}

/** A member's credited department shifts in one seat; `position` null when none was recorded. */
export interface MemberPositionTotals {
  position: string | null;
  shifts: number;
  hours: number;
  calls: number;
}

export interface MemberHoursHistory {
  year: number;
  /** Earliest year the member has any attendance in; null when they have none. */
  earliest_year: number | null;
  timezone: string;
  /** Always twelve entries, January first, so quiet months read as quiet. */
  months: MemberHoursMonth[];
  /** The selected year only. */
  totals: MemberHoursTotals;
  /** Every year on record, so the year picker does not move it. */
  all_time: MemberHoursTotals;
  /** Carry their own year: every January, last month was last year. */
  current_month: MemberHoursMonth;
  previous_month: MemberHoursMonth;
  /**
   * Every year on record, newest first, each with its twelve months — the
   * headings of the shift list. Optional so an older backend still renders.
   */
  years?: MemberHoursYear[];
  /** The department's short name, or its full name when none is set. */
  department_label?: string | null;
  /**
   * Every month with any attendance, oldest first — the buckets `months` and
   * `all_time` are cut from. Absent on responses from before it was added.
   */
  history?: MemberHoursMonth[];
  /**
   * Credited department shifts by seat, most hours first: the selected year,
   * and all time. Absent on responses from before they were added.
   */
  positions?: MemberPositionTotals[];
  all_time_positions?: MemberPositionTotals[];
}

export interface MemberHoursYear {
  year: number;
  totals: MemberHoursTotals;
  /** Always twelve entries, January first. */
  months: MemberHoursMonth[];
}

/** One of a member's shifts on the department's own schedule. */
export interface MemberDepartmentShift {
  shift_id: string;
  /** YYYY-MM-DD. */
  shift_date: string;
  /** UTC instants. */
  start_time: string;
  end_time: string | null;
  /** Attendance plus approved pre-shift work on this shift. */
  hours: number;
  /** Null until the shift is closed out: calls are recorded at finalization. */
  calls: number | null;
  /** False until an officer finalizes the shift; until then the hours count toward nothing. */
  credited: boolean;
  on_call: boolean;
  unit: string | null;
  template_name: string | null;
  position: string | null;
}

/** A member's shifts in one year, both kinds, newest first within each list. */
export interface MemberShiftHistory {
  year: number;
  department_shifts: MemberDepartmentShift[];
  external_shifts: ExternalShiftEntry[];
  /** Exceeds `external_shifts.length` only when the year holds more than one response returns. */
  external_total: number;
}

/** What crediting past outreach sheets does (`applied`), or would do. */
export interface OutreachCreditSummary {
  applied: boolean;
  sheets: number;
  sheets_waiting_for_event: number;
  sheets_awaiting_finalize: number;
  volunteers: number;
  attendance_updated: number;
  entries_credited: number;
  hours: number;
}

export interface SchedulingWidgetSummary {
  timezone: string;
  window_start: string;
  window_end: string;
  today_staffing: number;
  future_coverage_gaps: number;
  open_slots: number;
  pending_staffing_changes: number;
  incomplete_closeouts: number;
  workload_imbalance: number;
  scheduling_enabled: boolean;
}

export interface SchedulingWidgetFilters {
  platoon?: string;
  horizon_days: number;
}

export interface SchedulingWidgetPreferences {
  widgets: Record<string, SchedulingWidgetFilters>;
}

/** Saved defaults plus the platoons a save would accept. */
export interface SchedulingWidgetPreferencesResponse extends SchedulingWidgetPreferences {
  // Optional because a backend older than the field omits it.
  available_platoons?: string[] | undefined;
}

/** Event template metadata stored in the positions field for event-category templates. */
export interface EventTemplatePositions {
  event_type?: string;
  resources?: Array<{ positions: Array<string | PositionSlot>; quantity: number }>;
  flat_positions?: Array<string | PositionSlot>;
}

export interface ShiftTemplateRecord {
  id: string;
  name: string;
  start_time_of_day: string;
  end_time_of_day: string;
  duration_hours: number;
  color?: string;
  positions?: Array<string | PositionSlot> | EventTemplatePositions;
  min_staffing: number;
  category?: string;
  apparatus_type?: string;
  apparatus_id?: string;
  is_default: boolean;
  is_active: boolean;
  open_to_all_members?: boolean;
}

/**
 * Extract a flat string[] of position names from a template's positions field,
 * which may be a plain string array (standard/specialty) or an event metadata
 * object containing flat_positions / resources (event category).
 */
/**
 * Normalize any position format to PositionSlot[].
 * Handles: string[], PositionSlot[], null/undefined.
 */
export function normalizePositions(positions: unknown[] | null | undefined): PositionSlot[] {
  if (!positions || !Array.isArray(positions)) return [];
  return positions.map((p) => {
    if (typeof p === 'string') {
      return { position: p, required: true, allow_administrative_members: false };
    }
    if (typeof p === 'object' && p !== null && 'position' in p) {
      const slot = p as { position: string; required?: boolean; allow_administrative_members?: boolean };
      return {
        position: slot.position,
        required: slot.required !== false,
        allow_administrative_members: slot.allow_administrative_members === true,
      };
    }
    return { position: String(p), required: true, allow_administrative_members: false };
  });
}

/**
 * Return a shift with both seat lists normalized to `PositionSlot[]`.
 *
 * A shift's `positions` is untyped JSON on the backend (`List[Any]`), and both
 * `ShiftCreate.positions` and rows written before the required/optional flag
 * existed carry bare strings. Consumers treat the field as `PositionSlot[]` —
 * the structured position editor spreads each entry, so a string reaches the
 * database as `{0:'o',1:'f',…}` — so the shape is settled once here, at the
 * boundary, rather than at each of the dozen call sites.
 */
function normalizeShift<T extends { positions?: unknown; apparatus_positions?: unknown }>(shift: T): T {
  if (!shift) return shift;
  return {
    ...shift,
    ...(shift.positions != null ? { positions: normalizePositions(shift.positions as unknown[]) } : {}),
    ...(shift.apparatus_positions != null
      ? { apparatus_positions: normalizePositions(shift.apparatus_positions as unknown[]) }
      : {}),
  };
}

/** Same treatment for an apparatus record, whose seat list is the same JSON. */
function normalizeApparatus<T extends { positions?: unknown }>(apparatus: T): T {
  if (!apparatus || apparatus.positions == null) return apparatus;
  return { ...apparatus, positions: normalizePositions(apparatus.positions as unknown[]) };
}

export function resolveTemplatePositions(positions: ShiftTemplateRecord['positions']): PositionSlot[] {
  if (!positions) return [];
  // Standard / specialty templates store a plain array
  if (Array.isArray(positions)) return normalizePositions(positions);
  // Event templates — prefer the pre-computed flat list
  if (Array.isArray(positions.flat_positions) && positions.flat_positions.length > 0) {
    return normalizePositions(positions.flat_positions);
  }
  // Legacy event templates — compute from resources
  if (Array.isArray(positions.resources)) {
    const flat = positions.resources.flatMap((r) =>
      Array.from({ length: r.quantity ?? 1 }, () => r.positions ?? []).flat()
    );
    return normalizePositions(flat);
  }
  return [];
}

export interface BasicApparatusRecord {
  id: string;
  unit_number: string;
  name: string;
  apparatus_type: string;
  min_staffing?: number;
  positions?: PositionSlot[];
  is_active: boolean;
}

export interface ApparatusOption {
  id?: string;
  name: string;
  unit_number?: string;
  apparatus_type: string;
  source: 'apparatus' | 'basic' | 'default';
  positions?: PositionSlot[];
  min_staffing?: number;
  /** Seats in the vehicle, where the apparatus record states it. */
  seating_capacity?: number | null;
}

/** An apparatus option a shift can actually be put on: a real vehicle, not a type placeholder. */
export interface ShiftApparatusOption extends ApparatusOption {
  id: string;
}

export interface ApparatusOptionsResponse {
  options: ApparatusOption[];
  source: 'apparatus' | 'basic' | 'default';
}

export interface MemberComplianceRecord {
  user_id: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  rank?: string;
  completed_value: number;
  percentage: number;
  compliant: boolean;
  /** Includes any external shifts below. */
  shift_count: number;
  total_hours: number;
  /** The part of the totals logged on another jurisdiction's apparatus. */
  external_shift_count?: number;
  external_hours?: number;
  /**
   * Set when an existing member is short of the target but still inside the
   * requirement's catch-up period. Such a member is excluded from
   * `total_members` / `compliant_count` / `non_compliant_count`.
   */
  catch_up_deadline?: string | null;
}

export interface RequirementComplianceSummary {
  requirement_id: string;
  requirement_name: string;
  requirement_type: string;
  required_value: number;
  frequency: string;
  /** The window counted; null on a side it leaves open (a one-time requirement). */
  period_start: string | null;
  period_end: string | null;
  members: MemberComplianceRecord[];
  total_members: number;
  compliant_count: number;
  non_compliant_count: number;
  compliance_rate: number;
}

export type ExternalShiftStatus = 'pending' | 'counted' | 'rejected';

/** A shift a member worked outside the department's own schedule. */
export interface ExternalShiftEntry {
  id: string;
  user_id: string;
  member_name: string | null;
  /** YYYY-MM-DD, a calendar date rather than an instant. */
  shift_date: string;
  hours: number;
  /**
   * UTC instants the shift began and ended. Null on entries logged as a date
   * and hours, from which ``shift_date`` and ``hours`` are otherwise derived.
   */
  start_at: string | null;
  end_at: string | null;
  /** Null once the unit has been deleted from the list. */
  external_apparatus_id: string | null;
  /** Names as they were when the shift was logged. */
  agency_name: string;
  apparatus_name: string;
  role: string | null;
  notes: string | null;
  status: ExternalShiftStatus;
  /**
   * Whether the shift calls for a shift evaluation: ``needed`` until one is
   * started, ``draft`` while it is, ``submitted`` once it is in; null when it
   * calls for none.
   */
  evaluation_status?: 'needed' | 'draft' | 'submitted' | null;
  reviewed_by: string | null;
  reviewer_name: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExternalShiftList {
  items: ExternalShiftEntry[];
  total: number;
}

/**
 * A shift is given by its start and end (UTC), or by a date and hours — never
 * both. The server derives the date and hours from the times.
 */
export interface ExternalShiftCreate {
  start_at?: string | undefined;
  end_at?: string | undefined;
  shift_date?: string | undefined;
  hours?: number | undefined;
  /** A unit from the officer-maintained list; the agency is the unit's. */
  external_apparatus_id: string;
  role?: string | undefined;
  notes?: string | undefined;
  /** Repeated when the same entry is sent again, so it is logged once. */
  client_request_id?: string | undefined;
}

/** Omit a key to leave it alone; `null` clears an optional field. */
export interface ExternalShiftUpdate {
  /** Sent together, and never beside `shift_date` or `hours`. */
  start_at?: string;
  end_at?: string;
  /** Correcting either on its own clears any recorded times. */
  shift_date?: string;
  hours?: number;
  external_apparatus_id?: string;
  role?: string | null;
  notes?: string | null;
}

/** One unit on the officer-maintained list of outside apparatus. */
export interface ExternalApparatus {
  id: string;
  agency_id: string;
  name: string;
  apparatus_type: string | null;
  is_active: boolean;
}

export interface ExternalAgency {
  id: string;
  name: string;
  is_active: boolean;
  /** Shifts members log on its units call for a shift evaluation. */
  evaluate_shifts: boolean;
  apparatus: ExternalApparatus[];
}

export interface ExternalAgencyMergeResult {
  /** The kept agency, with every unit it now holds. */
  agency: ExternalAgency;
  /** Units that moved across unchanged. */
  moved_apparatus: number;
  /** Units folded into a same-named unit the kept agency already had. */
  combined_apparatus: number;
  /** Logged shifts now carrying the kept agency's name. */
  relabelled_shifts: number;
}

export interface ExternalAgencyList {
  agencies: ExternalAgency[];
}

export interface ExternalAgencyCreate {
  name: string;
}

export interface ExternalAgencyUpdate {
  name?: string;
  is_active?: boolean;
  evaluate_shifts?: boolean;
}

export interface ExternalApparatusCreate {
  name: string;
  apparatus_type?: string | undefined;
}

export interface ExternalApparatusUpdate {
  name?: string;
  apparatus_type?: string | null;
  is_active?: boolean;
}

/** Counted outside shifts on one unit over a report period. */
export interface ExternalApparatusSummaryRow {
  /** Null when the unit has since been deleted from the list. */
  external_apparatus_id: string | null;
  agency_name: string;
  apparatus_name: string;
  apparatus_type: string | null;
  shifts: number;
  minutes: number;
  hours: number;
  /** Distinct members who logged a shift on it. */
  members: number;
}

export interface ExternalApparatusSummary {
  rows: ExternalApparatusSummaryRow[];
  period_start: string;
  period_end: string;
}

export interface ExternalShiftFilters {
  user_id?: string;
  start_date?: string;
  end_date?: string;
  status?: ExternalShiftStatus;
  limit?: number;
  offset?: number;
}

export interface ShiftComplianceResponse {
  requirements: RequirementComplianceSummary[];
  reference_date: string;
  total_requirements: number;
}

// The outside-shift screens verify their lists rather than defaulting them to
// empty: "you haven't logged any" or "no departments yet" over a body that was
// not a list would state something false, where the callers' error state says
// what actually happened.
const externalShiftList = (data: ExternalShiftList, what: string): ExternalShiftList => ({
  items: expectArray(data?.items, what),
  total: typeof data?.total === 'number' ? data.total : 0,
});

const externalAgencyList = (data: ExternalAgencyList, what: string): ExternalAgencyList => ({
  agencies: expectArray(data?.agencies, what).map((agency) => ({
    ...agency,
    apparatus: expectArray(agency.apparatus, `${what} apparatus`),
  })),
});

// SEC: Use the shared axios factory to ensure consistent auth (CSRF, cookie
// credentials, 401 refresh) across all modules.  Do not create manual axios
// instances — drift from the global auth setup causes hard-to-debug 401/403s.
const api = createApiClient();

// ============================================
// Scheduling Service
// ============================================

/** The endpoint's largest page. */
const ATTENDANCE_HISTORY_PAGE_SIZE = 200;
const ATTENDANCE_HISTORY_MAX_PAGES = 100;

export const schedulingService = {
  async getShifts(
    params?: {
      start_date?: string;
      end_date?: string;
      skip?: number;
      limit?: number;
    },
    config?: AxiosRequestConfig
  ): Promise<{ shifts: ShiftRecord[]; total: number; skip: number; limit: number }> {
    const response = await api.get<{ shifts: ShiftRecord[]; total: number; skip: number; limit: number }>(
      '/scheduling/shifts',
      { params, ...config }
    );
    return { ...response.data, shifts: asArray(response.data?.shifts).map(normalizeShift) };
  },

  /**
   * The shifts that have ended and were never closed out, oldest first.
   *
   * The row list behind the administration hub's **To close out** metric, from
   * the same server-side predicate, so the number on the card and the length of
   * the queue it links to cannot disagree. It takes no date range on purpose:
   * a range is what made them two different populations, since the metric has
   * no earliest date and the page had to pick one.
   *
   * Same shape as `getShifts`, so `normalizeShift` and `ShiftRecord` are
   * unchanged and `closeoutQueue` stays the presentation rule.
   */
  async getShiftsNeedingCloseout(params?: {
    skip?: number;
    limit?: number;
  }): Promise<{ shifts: ShiftRecord[]; total: number; skip: number; limit: number }> {
    const response = await api.get<{ shifts: ShiftRecord[]; total: number; skip: number; limit: number }>(
      '/scheduling/shifts/needing-closeout',
      { params }
    );
    return { ...response.data, shifts: asArray(response.data?.shifts).map(normalizeShift) };
  },

  async createShift(data: ShiftCreate): Promise<ShiftRecord> {
    const response = await api.post<ShiftRecord>('/scheduling/shifts', data);
    return normalizeShift(response.data);
  },

  async getShift(shiftId: string): Promise<ShiftRecord> {
    const response = await api.get<ShiftRecord>(`/scheduling/shifts/${shiftId}`);
    return normalizeShift(response.data);
  },

  async updateShift(shiftId: string, data: ShiftUpdate): Promise<ShiftRecord> {
    const response = await api.patch<ShiftRecord>(`/scheduling/shifts/${shiftId}`, data);
    return normalizeShift(response.data);
  },

  async deleteShift(shiftId: string): Promise<void> {
    await api.delete(`/scheduling/shifts/${shiftId}`);
  },

  async getCalendarFeed(): Promise<{ token: string; feed_path: string }> {
    const response = await api.get<{ token: string; feed_path: string }>('/scheduling/calendar-feed');
    return response.data;
  },

  async rotateCalendarFeed(): Promise<{ token: string; feed_path: string }> {
    const response = await api.post<{ token: string; feed_path: string }>('/scheduling/calendar-feed/rotate');
    return response.data;
  },

  async cancelShift(shiftId: string, reason?: string): Promise<ShiftRecord> {
    const response = await api.post<ShiftRecord>(`/scheduling/shifts/${shiftId}/cancel`, reason ? { reason } : {});
    return normalizeShift(response.data);
  },

  async finalizeShift(
    shiftId: string,
    manualHours?: { user_id: string; hours: number }[],
    opts?: {
      override_incomplete_checks?: boolean;
      override_reason?: string;
      override_missing_reports?: boolean;
      report_override_reason?: string;
      pass_down_notes?: string;
      member_call_counts?: MemberCallCredit[];
    }
  ): Promise<ShiftRecord> {
    const body: Record<string, unknown> = {};
    if (manualHours?.length) body.manual_hours = manualHours;
    if (opts?.override_incomplete_checks) {
      body.override_incomplete_checks = true;
      if (opts.override_reason) body.override_reason = opts.override_reason;
    }
    if (opts?.override_missing_reports) {
      body.override_missing_reports = true;
      body.report_override_reason = opts.report_override_reason;
    }
    if (opts?.pass_down_notes !== undefined) body.pass_down_notes = opts.pass_down_notes;
    if (opts?.member_call_counts?.length) body.member_call_counts = opts.member_call_counts;
    const response = await api.post<ShiftRecord>(`/scheduling/shifts/${shiftId}/finalize`, body);
    return normalizeShift(response.data);
  },

  async getTraineeReportRequirement(shiftId: string): Promise<TraineeReportRequirement> {
    const response = await api.get<TraineeReportRequirement>(`/scheduling/shifts/${shiftId}/trainee-reports`);
    return response.data;
  },

  // -- Resumable close-out -------------------------------------------------

  async getCloseoutState(shiftId: string): Promise<CloseoutState> {
    const response = await api.get<CloseoutState>(`/scheduling/shifts/${shiftId}/closeout`);
    return response.data;
  },

  async saveCloseoutAttendance(shiftId: string, entries: CloseoutAttendanceEntry[]): Promise<CloseoutState> {
    const response = await api.patch<CloseoutState>(`/scheduling/shifts/${shiftId}/closeout/attendance`, { entries });
    return response.data;
  },

  async saveCloseoutCalls(shiftId: string, payload: CloseoutCallsPayload): Promise<CloseoutState> {
    const body: Record<string, unknown> = {};
    // null is meaningful here — it clears a previously reported count — so this
    // checks for undefined rather than using a falsy guard, which would also
    // drop a legitimate zero.
    if (payload.reported_call_count !== undefined) {
      body.reported_call_count = payload.reported_call_count;
    }
    if (payload.reported_call_types) body.reported_call_types = payload.reported_call_types;
    if (payload.attach_call_ids?.length) body.attach_call_ids = payload.attach_call_ids;
    if (payload.detach_call_ids?.length) body.detach_call_ids = payload.detach_call_ids;
    const response = await api.patch<CloseoutState>(`/scheduling/shifts/${shiftId}/closeout/calls`, body);
    return response.data;
  },

  async reopenShift(shiftId: string, reason?: string): Promise<ShiftRecord> {
    const response = await api.post<ShiftRecord>(`/scheduling/shifts/${shiftId}/reopen`, reason ? { reason } : {});
    return normalizeShift(response.data);
  },

  async getShiftHandoff(
    shiftId: string
  ): Promise<{ shift_id: string; shift_date: string | null; pass_down_notes: string } | null> {
    const response = await api.get<{ shift_id: string; shift_date: string | null; pass_down_notes: string } | null>(
      `/scheduling/shifts/${shiftId}/handoff`
    );
    return response.data;
  },

  async getWeekCalendar(weekStart?: string, config?: AxiosRequestConfig): Promise<ShiftRecord[]> {
    const params: Record<string, string> = {};
    if (weekStart) params.week_start = weekStart;
    const response = await api.get<ShiftRecord[]>('/scheduling/calendar/week', { params, ...config });
    return asArray(response.data).map(normalizeShift);
  },

  async getMonthCalendar(year?: number, month?: number, config?: AxiosRequestConfig): Promise<ShiftRecord[]> {
    const params: Record<string, number> = {};
    if (year) params.year = year;
    if (month) params.month = month;
    const response = await api.get<ShiftRecord[]>('/scheduling/calendar/month', { params, ...config });
    return asArray(response.data).map(normalizeShift);
  },

  async getSummary(): Promise<SchedulingSummary> {
    const response = await api.get<SchedulingSummary>('/scheduling/summary');
    return response.data;
  },
  /** What crediting past outreach sheets through their events would do. Changes nothing. */
  async previewOutreachCredit(): Promise<OutreachCreditSummary> {
    const response = await api.get<OutreachCreditSummary>('/scheduling/outreach-credit');
    return response.data;
  },
  /** Credit past outreach sheets through their events. Safe to repeat. */
  async runOutreachCredit(): Promise<OutreachCreditSummary> {
    const response = await api.post<OutreachCreditSummary>('/scheduling/outreach-credit');
    return response.data;
  },
  /** Log a shift the signed-in member worked for another department. */
  async logExternalShift(data: ExternalShiftCreate): Promise<ExternalShiftEntry> {
    const response = await api.post<ExternalShiftEntry>('/scheduling/external-hours', data);
    return response.data;
  },
  async updateExternalShift(id: string, data: ExternalShiftUpdate): Promise<ExternalShiftEntry> {
    const response = await api.patch<ExternalShiftEntry>(`/scheduling/external-hours/${id}`, data);
    return response.data;
  },
  async deleteExternalShift(id: string): Promise<void> {
    await api.delete(`/scheduling/external-hours/${id}`);
  },
  /** Every member's entries. Needs scheduling.manage or scheduling.report. */
  async getExternalShifts(params?: ExternalShiftFilters): Promise<ExternalShiftList> {
    const response = await api.get<ExternalShiftList>('/scheduling/external-hours', { params });
    return externalShiftList(response.data, 'outside shifts');
  },
  async rejectExternalShift(id: string, reason: string): Promise<ExternalShiftEntry> {
    const response = await api.post<ExternalShiftEntry>(`/scheduling/external-hours/${id}/reject`, { reason });
    return response.data;
  },
  /** Let an entry awaiting approval count. Needs scheduling.manage. */
  async approveExternalShift(id: string): Promise<ExternalShiftEntry> {
    const response = await api.post<ExternalShiftEntry>(`/scheduling/external-hours/${id}/approve`);
    return response.data;
  },
  async restoreExternalShift(id: string): Promise<ExternalShiftEntry> {
    const response = await api.post<ExternalShiftEntry>(`/scheduling/external-hours/${id}/restore`);
    return response.data;
  },
  /** Active agencies and units, for the member's picker. */
  async getExternalApparatusOptions(): Promise<ExternalAgencyList> {
    const response = await api.get<ExternalAgencyList>('/scheduling/external-hours/apparatus-options');
    return externalAgencyList(response.data, 'apparatus options');
  },
  /** The whole list, inactive entries included. Needs scheduling.manage. */
  async getExternalAgencies(): Promise<ExternalAgencyList> {
    const response = await api.get<ExternalAgencyList>('/scheduling/external-hours/agencies');
    return externalAgencyList(response.data, 'outside apparatus');
  },
  async createExternalAgency(data: ExternalAgencyCreate): Promise<ExternalAgency> {
    const response = await api.post<ExternalAgency>('/scheduling/external-hours/agencies', data);
    return response.data;
  },
  async updateExternalAgency(id: string, data: ExternalAgencyUpdate): Promise<ExternalAgency> {
    const response = await api.patch<ExternalAgency>(`/scheduling/external-hours/agencies/${id}`, data);
    return response.data;
  },
  async deleteExternalAgency(id: string): Promise<void> {
    await api.delete(`/scheduling/external-hours/agencies/${id}`);
  },
  /** Merge one agency into another; the second is kept. */
  async mergeExternalAgency(id: string, intoAgencyId: string): Promise<ExternalAgencyMergeResult> {
    const response = await api.post<ExternalAgencyMergeResult>(`/scheduling/external-hours/agencies/${id}/merge`, {
      into_agency_id: intoAgencyId,
    });
    return response.data;
  },
  async createExternalApparatus(agencyId: string, data: ExternalApparatusCreate): Promise<ExternalApparatus> {
    const response = await api.post<ExternalApparatus>(
      `/scheduling/external-hours/agencies/${agencyId}/apparatus`,
      data
    );
    return response.data;
  },
  async updateExternalApparatus(id: string, data: ExternalApparatusUpdate): Promise<ExternalApparatus> {
    const response = await api.patch<ExternalApparatus>(`/scheduling/external-hours/apparatus/${id}`, data);
    return response.data;
  },
  async deleteExternalApparatus(id: string): Promise<void> {
    await api.delete(`/scheduling/external-hours/apparatus/${id}`);
  },
  /** Shifts, hours and members per outside unit. scheduling.manage or .report. */
  async getExternalApparatusSummary(params: {
    start_date: string;
    end_date: string;
  }): Promise<ExternalApparatusSummary> {
    const response = await api.get<ExternalApparatusSummary>('/scheduling/external-hours/summary', { params });
    return { ...response.data, rows: expectArray(response.data?.rows, 'outside apparatus summary') };
  },
  /** The signed-in member's own hours and calls for a year, month by month. */
  async getMyHoursHistory(year?: number): Promise<MemberHoursHistory> {
    const response = await api.get<MemberHoursHistory>('/scheduling/my-hours-history', {
      params: year ? { year } : {},
    });
    return response.data;
  },
  /** Another member's history, for their profile: theirs, or `scheduling.report`. */
  async getMemberHoursHistory(userId: string, year?: number): Promise<MemberHoursHistory> {
    const response = await api.get<MemberHoursHistory>(
      `/scheduling/members/${encodeURIComponent(userId)}/hours-history`,
      { params: year ? { year } : {} }
    );
    return response.data;
  },
  /** The caller's own shifts in one year, the department's and other departments'. */
  async getMyShiftHistory(year?: number): Promise<MemberShiftHistory> {
    const response = await api.get<MemberShiftHistory>('/scheduling/my-shift-history', {
      params: year ? { year } : {},
    });
    return response.data;
  },
  /** Another member's shifts in one year, for their profile: theirs, or `scheduling.report`. */
  async getMemberShiftHistory(userId: string, year?: number): Promise<MemberShiftHistory> {
    const response = await api.get<MemberShiftHistory>(
      `/scheduling/members/${encodeURIComponent(userId)}/shift-history`,
      { params: year ? { year } : {} }
    );
    return response.data;
  },
  async getWidgetSummary(params: {
    start_date: string;
    end_date: string;
    platoon?: string;
    shift_type?: string;
    position?: string;
  }): Promise<SchedulingWidgetSummary> {
    const response = await api.get<SchedulingWidgetSummary>('/scheduling/dashboard/widgets', { params });
    return response.data;
  },
  async getWidgetPreferences(): Promise<SchedulingWidgetPreferencesResponse> {
    const response = await api.get<SchedulingWidgetPreferencesResponse>('/scheduling/dashboard/widget-preferences');
    return response.data;
  },
  async saveWidgetPreferences(preferences: SchedulingWidgetPreferences): Promise<SchedulingWidgetPreferences> {
    const response = await api.put<SchedulingWidgetPreferences>(
      '/scheduling/dashboard/widget-preferences',
      preferences
    );
    return response.data;
  },

  async getMyShifts(params?: {
    start_date?: string;
    end_date?: string;
    skip?: number;
    limit?: number;
  }): Promise<{ shifts: ShiftRecord[]; total: number }> {
    const response = await api.get<{ shifts: ShiftRecord[]; total: number }>('/scheduling/my-shifts', { params });
    return { ...response.data, shifts: asArray(response.data?.shifts).map(normalizeShift) };
  },

  async getMyAssignments(): Promise<Assignment[]> {
    const response = await api.get<Assignment[]>('/scheduling/my-assignments');
    // Backend returns assignment_status; provide status alias for convenience
    return asArray(response.data).map((a) => ({
      ...a,
      status: a.assignment_status ?? a.status,
    }));
  },

  // Shift Assignments
  async getUnavailableMembers(shiftId: string): Promise<string[]> {
    const response = await api.get<{ unavailable_user_ids: string[] }>(
      `/scheduling/shifts/${shiftId}/unavailable-members`
    );
    return asArray(response.data?.unavailable_user_ids);
  },
  /** Members with an undecided leave request covering the shift's date. Still assignable. */
  async getLeaveRequestedMembers(shiftId: string): Promise<string[]> {
    const response = await api.get<{ leave_requested_user_ids: string[] }>(
      `/scheduling/shifts/${shiftId}/unavailable-members`
    );
    return asArray(response.data?.leave_requested_user_ids);
  },
  /** Members who may take the shift's training seats but none of its crew seats. */
  async getTrainingSeatOnlyMembers(shiftId: string): Promise<string[]> {
    const response = await api.get<{ training_seat_only_user_ids: string[] }>(
      `/scheduling/shifts/${shiftId}/unavailable-members`
    );
    return asArray(response.data?.training_seat_only_user_ids);
  },
  async getShiftAssignments(shiftId: string): Promise<Assignment[]> {
    const response = await api.get<Assignment[]>(`/scheduling/shifts/${shiftId}/assignments`);
    // Normalize assignment_status → status for consistency
    return asArray(response.data).map((a) => ({
      ...a,
      status: a.assignment_status ?? a.status ?? 'assigned',
    }));
  },
  async createAssignment(
    shiftId: string,
    data: AssignmentCreate
  ): Promise<Assignment & { evoc_warnings?: EvocWarning[]; overtime_warnings?: string[] }> {
    const response = await api.post<Assignment & { evoc_warnings?: EvocWarning[]; overtime_warnings?: string[] }>(
      `/scheduling/shifts/${shiftId}/assignments`,
      data
    );
    return response.data;
  },
  async updateAssignment(assignmentId: string, data: AssignmentUpdate): Promise<Assignment> {
    const response = await api.patch<Assignment>(`/scheduling/assignments/${assignmentId}`, data);
    return response.data;
  },
  async deleteAssignment(assignmentId: string): Promise<void> {
    await api.delete(`/scheduling/assignments/${assignmentId}`);
  },
  async confirmAssignment(assignmentId: string): Promise<Assignment> {
    const response = await api.post<Assignment>(`/scheduling/assignments/${assignmentId}/confirm`);
    return response.data;
  },
  // The mirror of confirmAssignment, and self-scoped the same way. Declining
  // is NOT `updateAssignment({ assignment_status: 'declined' })`: that route
  // requires scheduling.assign or being the shift's officer, so a member
  // answering their own roster got a 403 from it.
  async declineAssignment(assignmentId: string): Promise<Assignment> {
    const response = await api.post<Assignment>(`/scheduling/assignments/${assignmentId}/decline`);
    return response.data;
  },

  // Attendance history
  async getMyAttendanceHistory(
    options: { limit?: number; offset?: number; start_date?: string; end_date?: string } = {}
  ): Promise<ShiftAttendanceRecord[]> {
    const { limit = 50, offset = 0, start_date, end_date } = options;
    const response = await api.get<ShiftAttendanceRecord[]>('/scheduling/my-attendance-history', {
      params: { limit, offset, start_date, end_date },
    });
    return asArray(response.data);
  },
  /**
   * The caller's whole attendance history, read a page at a time. The
   * endpoint caps a page at 200, and a single request at its default of 50
   * left a long-serving member's older shifts and hours off My Shifts.
   */
  async getAllMyAttendanceHistory(): Promise<ShiftAttendanceRecord[]> {
    const records: ShiftAttendanceRecord[] = [];
    // Bounds the loop if a server ever ignored `offset` and kept returning
    // full pages; 100 pages is 20,000 shifts, beyond any career.
    for (let page = 0; page < ATTENDANCE_HISTORY_MAX_PAGES; page += 1) {
      const batch = await schedulingService.getMyAttendanceHistory({
        limit: ATTENDANCE_HISTORY_PAGE_SIZE,
        offset: page * ATTENDANCE_HISTORY_PAGE_SIZE,
      });
      records.push(...batch);
      if (batch.length < ATTENDANCE_HISTORY_PAGE_SIZE) break;
    }
    return records;
  },

  // Active shift lookup
  async getActiveShiftForApparatus(apparatusId: string): Promise<ShiftRecord> {
    const response = await api.get<ShiftRecord>(`/scheduling/apparatus/${apparatusId}/active-shift`);
    return normalizeShift(response.data);
  },

  // Shift Check-In / Check-Out
  async checkIn(shiftId: string): Promise<ShiftAttendanceRecord> {
    const response = await api.post<ShiftAttendanceRecord>(`/scheduling/shifts/${shiftId}/check-in`);
    return response.data;
  },
  async checkOut(shiftId: string): Promise<ShiftAttendanceRecord> {
    const response = await api.post<ShiftAttendanceRecord>(`/scheduling/shifts/${shiftId}/check-out`);
    return response.data;
  },
  async getMyAttendance(shiftId: string): Promise<ShiftAttendanceRecord | null> {
    try {
      // The endpoint answers 200 with a null body for a member not yet
      // checked in. It used to answer 404, which logged a failed request on
      // every ordinary opening of the check-in page.
      const response = await api.get<ShiftAttendanceRecord | null>(`/scheduling/shifts/${shiftId}/my-attendance`);
      return response.data ?? null;
    } catch (err: unknown) {
      // Still read as "not checked in": a backend from before the change
      // answers 404, and a frontend can reach one during a rolling upgrade.
      if (err instanceof AxiosError && err.response?.status === 404) return null;
      throw err;
    }
  },

  // Pre-shift work
  async getPreShiftEligibleShifts(apparatusId?: string): Promise<PreShiftEligibleShiftsResponse> {
    const response = await api.get<PreShiftEligibleShiftsResponse>('/scheduling/pre-shift-work/eligible-shifts', {
      params: apparatusId ? { apparatus_id: apparatusId } : {},
    });
    return { enabled: Boolean(response.data?.enabled), shifts: asArray(response.data?.shifts) };
  },
  async getActivePreShiftWork(): Promise<PreShiftWorkSession | null> {
    const response = await api.get<PreShiftWorkSession | null>('/scheduling/pre-shift-work/active');
    return response.data ?? null;
  },
  async startPreShiftWork(shiftId: string, apparatusId?: string): Promise<PreShiftWorkSession> {
    const response = await api.post<PreShiftWorkSession>('/scheduling/pre-shift-work', {
      shift_id: shiftId,
      ...(apparatusId ? { apparatus_id: apparatusId } : {}),
    });
    return response.data;
  },
  async endPreShiftWork(sessionId: string, note?: string): Promise<PreShiftWorkSession> {
    const response = await api.post<PreShiftWorkSession>(`/scheduling/pre-shift-work/${sessionId}/end`, {
      note: note?.trim() || undefined,
    });
    return response.data;
  },
  async getShiftPreShiftWork(shiftId: string): Promise<PreShiftWorkSession[]> {
    const response = await api.get<PreShiftWorkSession[]>(`/scheduling/shifts/${shiftId}/pre-shift-work`);
    return asArray(response.data);
  },
  async getPreShiftWorkAwaitingReview(): Promise<PreShiftWorkSession[]> {
    const response = await api.get<PreShiftWorkSession[]>('/scheduling/pre-shift-work/pending');
    return asArray(response.data);
  },
  async reviewPreShiftWork(sessionId: string, review: PreShiftWorkReview): Promise<PreShiftWorkSession> {
    const response = await api.post<PreShiftWorkSession>(`/scheduling/pre-shift-work/${sessionId}/review`, review);
    return response.data;
  },

  // Swap Requests
  /** Swaps the caller is a participant in — what is waiting on them. */
  async getMySwapRequests(
    status?: 'pending' | 'approved' | 'denied' | 'cancelled',
    config?: AxiosRequestConfig
  ): Promise<SchedulingSwapRequest[]> {
    const response = await api.get<PaginatedResponse<SchedulingSwapRequest>>('/scheduling/swap-requests', {
      params: { mine: true, ...(status ? { status } : {}) },
      ...config,
    });
    return asArray(response.data?.items);
  },
  async getSwapRequests(params?: SwapRequestFilters): Promise<PaginatedResponse<SchedulingSwapRequest>> {
    const response = await api.get<PaginatedResponse<SchedulingSwapRequest>>('/scheduling/swap-requests', { params });
    return response.data;
  },
  async createSwapRequest(data: SwapRequestCreate): Promise<SchedulingSwapRequest> {
    const response = await api.post<SchedulingSwapRequest>('/scheduling/swap-requests', data);
    return response.data;
  },
  async reviewSwapRequest(requestId: string, data: SwapRequestReview): Promise<SchedulingSwapRequest> {
    const response = await api.post<SchedulingSwapRequest>(`/scheduling/swap-requests/${requestId}/review`, data);
    return response.data;
  },
  /**
   * Answer an offer of someone else's seat. Member self-service — distinct
   * from `reviewSwapRequest`, which is the officer's verdict and refuses
   * participants.
   */
  async respondToSwapOffer(requestId: string, accept: boolean, note?: string): Promise<SchedulingSwapRequest> {
    const response = await api.post<SchedulingSwapRequest>(`/scheduling/swap-requests/${requestId}/respond`, {
      accept,
      ...(note ? { note } : {}),
    });
    return response.data;
  },
  /** Open swaps the caller is cleared to pick up. */
  async getOpenSwaps(): Promise<OpenSwapPickup[]> {
    const response = await api.get<OpenSwapPickup[]>('/scheduling/swap-requests/open');
    return asArray(response.data);
  },
  /** Take an open swap; the seat moves to the caller. */
  async pickUpOpenSwap(requestId: string): Promise<SchedulingSwapRequest> {
    const response = await api.post<SchedulingSwapRequest>(`/scheduling/swap-requests/${requestId}/pick-up`);
    return response.data;
  },
  async cancelSwapRequest(requestId: string): Promise<void> {
    await api.post(`/scheduling/swap-requests/${requestId}/cancel`);
  },

  // Time Off
  async getTimeOffRequests(params?: TimeOffFilters): Promise<PaginatedResponse<SchedulingTimeOffRequest>> {
    const response = await api.get<PaginatedResponse<SchedulingTimeOffRequest>>('/scheduling/time-off', { params });
    return response.data;
  },
  /**
   * Every approved time-off span of one member. `user_id` scopes an officer's
   * read to that member; a member's own read is scoped server-side to them
   * whatever is passed. Pages until the total is reached, because the list is
   * ordered by creation and a cut-off page could drop a span still ahead.
   */
  async getApprovedTimeOffFor(userId: string, config?: AxiosRequestConfig): Promise<SchedulingTimeOffRequest[]> {
    const pageSize = 1000;
    const collected: SchedulingTimeOffRequest[] = [];
    for (;;) {
      const response = await api.get<PaginatedResponse<SchedulingTimeOffRequest>>('/scheduling/time-off', {
        params: { status: 'approved', user_id: userId, skip: collected.length, limit: pageSize },
        ...config,
      });
      const page = asArray(response.data?.items);
      collected.push(...page);
      if (page.length < pageSize || collected.length >= (response.data?.total ?? 0)) return collected;
    }
  },
  async createTimeOff(data: TimeOffCreate): Promise<SchedulingTimeOffRequest> {
    const response = await api.post<SchedulingTimeOffRequest>('/scheduling/time-off', data);
    return response.data;
  },
  async reviewTimeOff(requestId: string, data: TimeOffReview): Promise<SchedulingTimeOffRequest> {
    const response = await api.post<SchedulingTimeOffRequest>(`/scheduling/time-off/${requestId}/review`, data);
    return response.data;
  },
  async cancelTimeOff(requestId: string): Promise<void> {
    await api.post(`/scheduling/time-off/${requestId}/cancel`);
  },

  // Shift Attendance
  async getShiftAttendance(shiftId: string): Promise<ShiftAttendanceRecord[]> {
    const response = await api.get<ShiftAttendanceRecord[]>(`/scheduling/shifts/${shiftId}/attendance`);
    return asArray(response.data);
  },

  // Templates
  async getTemplates(params?: { active_only?: boolean }): Promise<ShiftTemplateRecord[]> {
    const response = await api.get<ShiftTemplateRecord[]>('/scheduling/templates', { params });
    return asArray(response.data);
  },
  async createTemplate(data: ShiftTemplateCreate): Promise<ShiftTemplateRecord> {
    const response = await api.post<ShiftTemplateRecord>('/scheduling/templates', data);
    return response.data;
  },
  async updateTemplate(templateId: string, data: ShiftTemplateUpdate): Promise<ShiftTemplateRecord> {
    const response = await api.patch<ShiftTemplateRecord>(`/scheduling/templates/${templateId}`, data);
    return response.data;
  },
  /** Deletes an unused template; one a shift or pattern names is deactivated instead. */
  async deleteTemplate(templateId: string): Promise<DeleteOutcome> {
    const response = await api.delete(`/scheduling/templates/${templateId}`);
    return readDeleteOutcome(response);
  },

  // Patterns
  async getPatterns(params?: { active_only?: boolean }): Promise<SchedulingShiftPattern[]> {
    const response = await api.get<SchedulingShiftPattern[]>('/scheduling/patterns', { params });
    return asArray(response.data);
  },
  /** `auto_generated` is null when automatic generation is off or has nothing to cover yet. */
  async createPattern(
    data: ShiftPatternCreate
  ): Promise<SchedulingShiftPattern & { auto_generated?: PatternAutoGeneration | null }> {
    const response = await api.post<SchedulingShiftPattern & { auto_generated?: PatternAutoGeneration | null }>(
      '/scheduling/patterns',
      data
    );
    return response.data;
  },
  async updatePattern(patternId: string, data: ShiftPatternUpdate): Promise<SchedulingShiftPattern> {
    const response = await api.patch<SchedulingShiftPattern>(`/scheduling/patterns/${patternId}`, data);
    return response.data;
  },
  async deletePattern(patternId: string): Promise<void> {
    await api.delete(`/scheduling/patterns/${patternId}`);
  },
  async generateShiftsFromPattern(patternId: string, data: PatternGenerateRequest): Promise<PatternGenerateResponse> {
    const response = await api.post<PatternGenerateResponse>(`/scheduling/patterns/${patternId}/generate`, data);
    return response.data;
  },

  // Reports
  async getMemberHoursReport(params?: ReportFilters): Promise<MemberHoursReport> {
    const response = await api.get<MemberHoursReport>('/scheduling/reports/member-hours', { params });
    return response.data;
  },
  async getCoverageReport(params?: ReportFilters): Promise<CoverageReportEntry[]> {
    const response = await api.get<CoverageReportEntry[]>('/scheduling/reports/coverage', { params });
    return asArray(response.data);
  },
  async getCallVolumeReport(params?: ReportFilters): Promise<CallVolumeReport> {
    const response = await api.get<CallVolumeReport>('/scheduling/reports/call-volume', { params });
    return response.data;
  },
  async getAvailability(params?: AvailabilityFilters): Promise<AvailabilityRecord[]> {
    const response = await api.get<AvailabilityRecord[]>('/scheduling/availability', { params });
    return asArray(response.data);
  },

  // --- Basic Apparatus (lightweight, for departments without full Apparatus module) ---
  async getBasicApparatus(params?: { is_active?: boolean }): Promise<BasicApparatusRecord[]> {
    const response = await api.get<BasicApparatusRecord[]>('/scheduling/apparatus', { params });
    return asArray(response.data).map(normalizeApparatus);
  },
  async createBasicApparatus(data: BasicApparatusCreate): Promise<BasicApparatusRecord> {
    const response = await api.post<BasicApparatusRecord>('/scheduling/apparatus', data);
    return normalizeApparatus(response.data);
  },
  async updateBasicApparatus(apparatusId: string, data: BasicApparatusUpdate): Promise<BasicApparatusRecord> {
    const response = await api.patch<BasicApparatusRecord>(`/scheduling/apparatus/${apparatusId}`, data);
    return normalizeApparatus(response.data);
  },
  /** Undoes a delete that deactivated a vehicle in use; nothing it was removed from is restored. */
  async reactivateBasicApparatus(apparatusId: string): Promise<BasicApparatusRecord> {
    const response = await api.post<BasicApparatusRecord>(`/scheduling/apparatus/${apparatusId}/reactivate`);
    return normalizeApparatus(response.data);
  },
  /** Deletes an unused vehicle; one that templates, shifts or call records name is deactivated instead. */
  async deleteBasicApparatus(apparatusId: string): Promise<DeleteOutcome> {
    const response = await api.delete(`/scheduling/apparatus/${apparatusId}`);
    return readDeleteOutcome(response);
  },

  // --- Apparatus Options (unified vehicle picker for templates) ---
  async getApparatusOptions(): Promise<ApparatusOptionsResponse> {
    const response = await api.get<ApparatusOptionsResponse>('/scheduling/apparatus-options');
    return { ...response.data, options: asArray(response.data?.options).map(normalizeApparatus) };
  },

  // --- Shift Signup (member self-service) ---
  async signupForShift(
    shiftId: string,
    data?: { position?: string; outreach_role?: string }
  ): Promise<ShiftSignupResponse & { evoc_warnings?: EvocWarning[]; overtime_warnings?: string[] }> {
    const response = await api.post<
      ShiftSignupResponse & { evoc_warnings?: EvocWarning[]; overtime_warnings?: string[] }
    >(`/scheduling/shifts/${shiftId}/signup`, data ?? {});
    return response.data;
  },
  async withdrawSignup(shiftId: string): Promise<void> {
    await api.delete(`/scheduling/shifts/${shiftId}/signup`);
  },
  /** Wait for a role on a full volunteer signup sheet; the server seats the longest-waiting member when one frees. */
  async joinSheetWaitlist(shiftId: string, outreachRole: string): Promise<void> {
    await api.post(`/scheduling/shifts/${shiftId}/waitlist`, { outreach_role: outreachRole });
  },
  async leaveSheetWaitlist(shiftId: string): Promise<void> {
    await api.delete(`/scheduling/shifts/${shiftId}/waitlist`);
  },

  /**
   * Reopen signup on one shift for `minutes` from now, for members and
   * officers alike. A duration rather than an instant: the server resolves it
   * against the same clock the enforcement reads, so a device running fast
   * cannot open a window shorter than the officer intended.
   */
  async openLateSignup(shiftId: string, minutes: number): Promise<ShiftRecord> {
    const response = await api.post<ShiftRecord>(`/scheduling/shifts/${shiftId}/late-signup`, { minutes });
    return normalizeShift(response.data);
  },
  /** Withdraw a late-signup window, returning the shift to the org rule. */
  async closeLateSignup(shiftId: string): Promise<ShiftRecord> {
    const response = await api.delete<ShiftRecord>(`/scheduling/shifts/${shiftId}/late-signup`);
    return normalizeShift(response.data);
  },

  /**
   * Set the training seats a shift carries — the whole list, one entry per
   * seat, each naming the seat it trains for. An empty list makes the shift an
   * ordinary one again. `removeAssignmentId` is the member who comes off the
   * shift when the seat a trainee will use is taken.
   */
  async setTrainingSeats(
    shiftId: string,
    positions: TrainingSeatRequest[],
    removeAssignmentId?: string
  ): Promise<ShiftRecord> {
    const response = await api.put<ShiftRecord>(`/scheduling/shifts/${shiftId}/training-seats`, {
      positions,
      ...(removeAssignmentId ? { remove_assignment_id: removeAssignmentId } : {}),
    });
    return normalizeShift(response.data);
  },
  /**
   * Move a member already on a shift into the training seat for `position`,
   * adding that seat if the shift has no free one. On a full apparatus they
   * keep the seat they ride in; otherwise it opens.
   */
  async moveToTrainingSeat(assignmentId: string, position: string): Promise<Assignment> {
    const response = await api.post<Assignment>(`/scheduling/assignments/${assignmentId}/move-to-training`, {
      position,
    });
    return response.data;
  },

  /** Seats the caller could exchange their seat on a shift for. */
  async getExchangeCandidates(shiftId: string): Promise<ExchangeCandidate[]> {
    const response = await api.get<ExchangeCandidate[]>(`/scheduling/shifts/${shiftId}/exchange-candidates`);
    return asArray(response.data);
  },

  /** Members who could take over the caller's seat on a shift. */
  async getTradeCandidates(shiftId: string): Promise<TradeCandidate[]> {
    const response = await api.get<TradeCandidate[]>(`/scheduling/shifts/${shiftId}/trade-candidates`);
    return asArray(response.data);
  },

  /** The caller's standing series this shift belongs to, or null. */
  async getStandingClaimForShift(shiftId: string): Promise<StandingShiftClaim | null> {
    const response = await api.get<StandingShiftClaim | null>(`/scheduling/shifts/${shiftId}/standing-claim`);
    return response.data ?? null;
  },

  async previewStandingShift(params: StandingShiftPreviewParams): Promise<StandingShiftPreview> {
    const response = await api.get<StandingShiftPreview>('/scheduling/standing-shifts/preview', { params });
    return { ...response.data, dates: asArray(response.data?.dates) };
  },
  async createStandingShift(data: StandingShiftCreate): Promise<StandingShiftCreateResult> {
    const response = await api.post<StandingShiftCreateResult>('/scheduling/standing-shifts', data);
    return response.data;
  },
  /**
   * End a series. `releaseFuture` also gives up the dates not yet worked —
   * off by default, because ending a series and emptying seats a duty officer
   * has already counted on are separate decisions.
   */
  async endStandingShift(claimId: string, releaseFuture = false): Promise<{ released: number }> {
    const response = await api.delete<{ released: number }>(`/scheduling/standing-shifts/${claimId}`, {
      params: { release_future: releaseFuture },
    });
    return response.data;
  },

  // --- Open Shifts ---
  async getOpenShifts(
    params?: {
      start_date?: string | undefined;
      end_date?: string;
      apparatus_id?: string;
    } & StaffingTileParams
  ): Promise<ShiftRecord[]> {
    const response = await api.get<ShiftRecord[]>('/scheduling/shifts/open', { params });
    return asArray(response.data).map(normalizeShift);
  },

  // --- Shift Calls / Runs ---
  async getShiftCalls(shiftId: string): Promise<ShiftCallRecord[]> {
    const response = await api.get<ShiftCallRecord[]>(`/scheduling/shifts/${shiftId}/calls`);
    return asArray(response.data);
  },
  async createCall(shiftId: string, data: ShiftCallCreate): Promise<ShiftCallRecord> {
    const response = await api.post<ShiftCallRecord>(`/scheduling/shifts/${shiftId}/calls`, data);
    return response.data;
  },
  async updateCall(callId: string, data: ShiftCallUpdate): Promise<ShiftCallRecord> {
    const response = await api.patch<ShiftCallRecord>(`/scheduling/calls/${callId}`, data);
    return response.data;
  },
  async deleteCall(callId: string): Promise<void> {
    await api.delete(`/scheduling/calls/${callId}`);
  },

  // --- Position Eligibility ---
  async getEligiblePositions(shiftId?: string): Promise<EligiblePositionsResponse> {
    const params = shiftId ? { shift_id: shiftId } : undefined;
    const response = await api.get<EligiblePositionsResponse>('/scheduling/eligibility/positions', { params });
    return response.data;
  },
  /** Eligible positions for several shifts at once, keyed by shift id. */
  async getEligiblePositionsBulk(shiftIds: string[]): Promise<Record<string, string[]>> {
    if (shiftIds.length === 0) return {};
    const response = await api.get<Record<string, string[]>>('/scheduling/eligibility/positions/bulk', {
      params: { shift_ids: shiftIds.join(',') },
    });
    return response.data ?? {};
  },
  async getPositionRoster(position: string): Promise<PositionRosterResponse> {
    const response = await api.get<PositionRosterResponse>('/scheduling/eligibility/roster', {
      params: { position },
    });
    return response.data;
  },
  async getEligibilitySettings(): Promise<SchedulingEligibilitySettings> {
    const response = await api.get<SchedulingEligibilitySettings>('/scheduling/eligibility/settings');
    // Verified, not swallowed. Both fields are read with `.includes` the moment
    // the card renders, so a body without them took the settings screen down
    // through the ErrorBoundary — and coercing them to `[]` instead would be
    // worse than the crash, because "no membership types excluded" and "no open
    // positions" are claims about who may sign up for a shift, shown to the
    // officer who sets that policy. The card already toasts on a rejection.
    return {
      ...response.data,
      excluded_membership_types: expectArray(response.data?.excluded_membership_types, 'excluded membership types'),
      open_positions: expectArray(response.data?.open_positions, 'open positions'),
    };
  },
  async updateEligibilitySettings(
    data: Partial<SchedulingEligibilitySettings>
  ): Promise<SchedulingEligibilitySettings> {
    const response = await api.put<SchedulingEligibilitySettings>('/scheduling/eligibility/settings', data);
    return response.data;
  },

  // --- Department feature toggles ---
  async getFeatureSettings(): Promise<SchedulingFeatureSettings> {
    const response = await api.get<SchedulingFeatureSettings>('/scheduling/settings');
    return response.data;
  },
  async updateFeatureSettings(data: Partial<SchedulingFeatureSettings>): Promise<SchedulingFeatureSettings> {
    const response = await api.put<SchedulingFeatureSettings>('/scheduling/settings', data);
    return response.data;
  },

  // --- Platoon management ---
  async getPlatoonOverview(): Promise<PlatoonOverview> {
    const response = await api.get<PlatoonOverview>('/scheduling/platoons/overview');
    return response.data;
  },
  async bulkAssignPlatoon(
    userIds: string[],
    platoon: string | null
  ): Promise<{ updated: number; platoon: string | null }> {
    const response = await api.post<{ updated: number; platoon: string | null }>('/scheduling/platoons/bulk-assign', {
      user_ids: userIds,
      platoon,
    });
    return response.data;
  },

  // --- Shift Compliance ---
  async getComplianceReport(params?: { reference_date?: string }): Promise<ShiftComplianceResponse> {
    const response = await api.get<ShiftComplianceResponse>('/scheduling/reports/compliance', { params });
    return response.data;
  },
};
