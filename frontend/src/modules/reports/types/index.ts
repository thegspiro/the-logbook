/**
 * Reports Module Types
 *
 * TypeScript interfaces for report requests, responses, and configuration.
 */

import type { UserStatus } from '../../../constants/enums';

// ============================================================================
// Report Category & Type Enums
// ============================================================================

export const ReportCategory = {
  MEMBER: 'member',
  TRAINING: 'training',
  EVENT: 'event',
  COMPLIANCE: 'compliance',
  ADMIN: 'admin',
  OPERATIONS: 'operations',
} as const;
export type ReportCategory = (typeof ReportCategory)[keyof typeof ReportCategory];

export const ReportExportFormat = {
  CSV: 'csv',
  XLSX: 'xlsx',
  PDF: 'pdf',
} as const;
export type ReportExportFormat = (typeof ReportExportFormat)[keyof typeof ReportExportFormat];

export const DatePreset = {
  THIS_YEAR: 'this-year',
  LAST_YEAR: 'last-year',
  LAST_90: 'last-90',
  LAST_30: 'last-30',
  THIS_QUARTER: 'this-quarter',
  LAST_QUARTER: 'last-quarter',
  CUSTOM: 'custom',
} as const;
export type DatePreset = (typeof DatePreset)[keyof typeof DatePreset];

export const SavedReportFrequency = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
} as const;
export type SavedReportFrequency = (typeof SavedReportFrequency)[keyof typeof SavedReportFrequency];

// ============================================================================
// Report Request
// ============================================================================

export interface ReportRequest {
  report_type: string;
  start_date?: string;
  end_date?: string;
  filters?: Record<string, unknown>;
}

/**
 * What the server re-runs to build a download: the request that produced the
 * report on screen, or the saved report that was run. Never the rows the page
 * holds — the server prints what it would show, and audits that.
 */
export interface ReportExportSource {
  report_type?: string | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
  filters?: Record<string, unknown> | undefined;
  saved_report_id?: string | undefined;
  /** End a PDF with Prepared by / Reviewed by / Approved by lines. */
  signature_lines?: boolean | undefined;
}

/** A Google Sheet the server created in the department's reports folder. */
export interface GoogleSheetsExportResult {
  file_id: string;
  url: string;
  row_count: number;
}

// ============================================================================
// Report Card (UI metadata)
// ============================================================================

export interface ReportCardDefinition {
  id: string;
  title: string;
  description: string;
  icon: string;
  category: ReportCategory;
  usesDateRange?: boolean;
}

// ============================================================================
// Available Reports API Response
// ============================================================================

export interface AvailableReport {
  id: string;
  title: string;
  description: string;
  category: string;
  available: boolean;
  usesDateRange?: boolean;
}

export interface AvailableReportsResponse {
  available_reports: AvailableReport[];
}

// ============================================================================
// Report Data: Member Roster
// ============================================================================

export interface MemberRosterEntry {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  membership_number?: string;
  rank?: string;
  status: UserStatus;
  station?: string;
  joined_date?: string;
  roles: string[];
}

export interface MemberRosterReport {
  report_type: 'member_roster';
  generated_at: string;
  total_members: number;
  active_members: number;
  inactive_members: number;
  members: MemberRosterEntry[];
}

// ============================================================================
// Report Data: Training & Program Progress Summary (training_summary)
// ============================================================================

export interface TrainingSummaryEntry {
  member_id: string;
  member_name: string;
  total_courses: number;
  completed_courses: number;
  total_hours: number;
  compliance_percentage: number;
}

export interface CourseBreakdownEntry {
  course_id: string;
  course_name: string;
  total: number;
  completed: number;
  total_hours: number;
}

export interface RequirementBreakdownEntry {
  requirement_id: string;
  requirement_name: string;
  total_members: number;
  completed: number;
  completion_pct: number;
}

export interface TrainingSummaryReport {
  report_type: 'training_summary';
  generated_at: string;
  period_start?: string;
  period_end?: string;
  total_courses: number;
  total_records: number;
  completion_rate: number;
  entries: TrainingSummaryEntry[];
  course_breakdown: CourseBreakdownEntry[];
  requirement_breakdown: RequirementBreakdownEntry[];
}

// ============================================================================
// Report Data: Event Attendance
// ============================================================================

export interface EventAttendanceEntry {
  event_id: string;
  event_title: string;
  event_date?: string;
  total_rsvps: number;
  going: number;
  attended: number;
  /** Checked in over Going; null for an event still to come or with nobody Going. */
  attendance_rate: number | null;
}

export interface EventAttendanceReport {
  report_type: 'event_attendance';
  generated_at: string;
  period_start?: string;
  period_end?: string;
  total_events: number;
  average_attendance_rate: number;
  events: EventAttendanceEntry[];
}

// ============================================================================
// Report Data: Training Progress
// ============================================================================

export interface TrainingProgressEntry {
  enrollment_id: string;
  member_name: string;
  member_id: string;
  program_name: string;
  program_id: string;
  status: string;
  progress_percentage: number;
  requirements_completed: number;
  requirements_total: number;
  enrolled_at?: string;
  target_completion?: string;
  completed_at?: string;
}

export interface TrainingProgressReport {
  report_type: 'training_progress';
  generated_at: string;
  total_enrollments: number;
  status_summary: Record<string, number>;
  average_progress: number;
  entries: TrainingProgressEntry[];
}

// ============================================================================
// Report Data: Annual Training
// ============================================================================

/** A leave of absence that touches a report's period. Never carries the reason or type. */
export interface ReportLeavePeriod {
  start_date: string;
  /** Null for a leave with no end date. */
  end_date: string | null;
  /** False for a leave an officer marked exempt: requirements stayed in force. */
  excuses_training: boolean;
}

export interface AnnualTrainingEntry {
  member_id: string;
  member_name: string;
  rank?: string;
  training_hours: number;
  courses_completed: number;
  shift_hours: number;
  shifts_completed: number;
  calls_responded: number;
  avg_performance_rating?: number;
  /**
   * Months of the year leave excused, by the department's leave month rule
   * and through today. Absent from a server that predates it.
   */
  leave_months?: number;
  leave_periods?: ReportLeavePeriod[];
}

export interface AnnualTrainingSummary {
  total_members: number;
  total_training_hours: number;
  total_shift_hours: number;
  total_combined_hours: number;
  total_completions: number;
  total_calls_responded: number;
  avg_hours_per_member: number;
  avg_performance_rating?: number;
  training_by_type: Record<string, number>;
}

export interface AnnualTrainingReport {
  report_type: 'annual_training';
  generated_at: string;
  period_start: string;
  period_end: string;
  year: number;
  summary: AnnualTrainingSummary;
  entries: AnnualTrainingEntry[];
}

// ============================================================================
// Report Data: Admin Hours
// ============================================================================

export interface AdminHoursReportEntry {
  member_name: string;
  category_name: string;
  date?: string;
  hours: number;
  entry_method: string;
  status: string;
  /** "Imported" or "The Logbook", decided by the server. */
  source: string;
}

export interface AdminHoursReportSummary {
  total_hours: number;
  total_entries: number;
  unique_members: number;
  hours_by_category: Record<string, number>;
}

export interface AdminHoursReport {
  report_type: 'admin_hours';
  generated_at: string;
  period_start?: string;
  period_end?: string;
  summary: AdminHoursReportSummary;
  entries: AdminHoursReportEntry[];
}

// ============================================================================
// Report Data: Hours by Position
// ============================================================================

/** One member's credited shift time in one seat. The seat arrives labelled:
 *  "No position recorded" and "Other departments" are rows of their own. */
export interface PositionHoursEntry {
  member_name: string;
  position: string;
  hours: number;
  shifts: number;
  calls: number;
}

export interface PositionHoursTotal {
  position: string;
  hours: number;
  shifts: number;
  calls: number;
  members: number;
}

export interface PositionHoursReport {
  report_type: 'position_hours';
  generated_at: string;
  period_start?: string | null;
  period_end?: string | null;
  summary: {
    total_hours: number;
    total_shifts: number;
    total_calls: number;
    members: number;
    by_position: PositionHoursTotal[];
  };
  entries: PositionHoursEntry[];
}

// ============================================================================
// Report Data: Event Attendance Requirements
// ============================================================================

export type EventRequirementStatus = 'met' | 'in_progress' | 'not_met' | 'not_applicable';

/** One member's standing on one event count requirement for one period. */
export interface EventRequirementEntry {
  requirement_id: string;
  requirement_name: string;
  profile_name: string;
  user_id: string;
  member_name: string;
  period_start: string;
  period_end: string;
  required_count: number;
  /** What this member owes: less than required_count when prorated. */
  target: number;
  prorated: boolean;
  attended_count: number;
  status: EventRequirementStatus;
  status_label: string;
  events: Array<{ event_id: string; title: string; date: string }>;
  events_text: string;
}

export interface EventRequirementsReport {
  report_type: 'event_requirements';
  generated_at: string;
  period_start?: string | null;
  period_end?: string | null;
  summary: { requirements: number; members: number; met: number; not_met: number };
  entries: EventRequirementEntry[];
}

// ============================================================================
// Report Data: Department Overview
// ============================================================================

export interface DepartmentOverviewReport {
  report_type: 'department_overview';
  generated_at: string;
  period_start: string;
  period_end: string;
  members: {
    total: number;
    active: number;
    inactive: number;
  };
  training: {
    total_records: number;
    completed: number;
    completion_rate: number;
    total_hours: number;
    avg_hours_per_member: number;
  };
  events: {
    total_events: number;
    total_checkins: number;
  };
  action_items: {
    open_from_meetings: number;
    open_from_minutes: number;
  };
}

// ============================================================================
// Report Data: Certification Expiration
// ============================================================================

export interface CertExpirationEntry {
  member_id: string;
  member_name: string;
  rank?: string;
  course_name: string;
  certification_number?: string;
  issuing_agency?: string;
  completion_date: string;
  expiration_date?: string;
  days_until_expiry?: number;
  expiry_status: 'expired' | 'expiring_soon' | 'valid' | 'no_expiry';
  /** The provider, "Imported" or "The Logbook", decided by the server. */
  source: string;
}

export interface CertExpirationReport {
  report_type: 'certification_expiration';
  generated_at: string;
  total_certifications: number;
  expired_count: number;
  expiring_soon_count: number;
  valid_count: number;
  no_expiry_count: number;
  entries: CertExpirationEntry[];
}

// ============================================================================
// Report Data: Apparatus/Fleet Status
// ============================================================================

export interface ApparatusStatusEntry {
  apparatus_id: string;
  name: string;
  apparatus_type: string;
  status: string;
  station?: string;
  year?: number;
  mileage?: number;
  last_inspection_date?: string;
  next_inspection_due?: string;
  days_until_inspection?: number;
  open_work_orders: number;
}

export interface ApparatusStatusReport {
  report_type: 'apparatus_status';
  generated_at: string;
  total_apparatus: number;
  in_service_count: number;
  out_of_service_count: number;
  /** Reserve, on order and the like: neither in service nor out of it. */
  other_status_count: number;
  /** Open maintenance overdue or due within 30 days, as the fleet page counts it. */
  maintenance_due_count: number;
  inspections_due_count: number;
  entries: ApparatusStatusEntry[];
}

// ============================================================================
// Report Data: Inventory Status
// ============================================================================

export interface InventoryStatusEntry {
  item_id: string;
  name: string;
  item_type: string;
  category_name?: string;
  total_quantity: number;
  assigned_quantity: number;
  available_quantity: number;
  condition: string;
  minimum_stock?: number;
  is_low_stock: boolean;
  last_audit_date?: string;
}

export interface InventoryStatusReport {
  report_type: 'inventory_status';
  generated_at: string;
  total_items: number;
  total_value?: number;
  low_stock_count: number;
  assigned_count: number;
  entries: InventoryStatusEntry[];
}

// ============================================================================
// Report Data: Program Requirement Progress (compliance_status) -- RPT5-29-1
// ============================================================================

export interface ComplianceMemberEntry {
  member_id: string;
  member_name: string;
  rank?: string;
  total_requirements: number;
  completed_requirements: number;
  /** Null when no requirement grades the member (not applicable). */
  compliance_percentage: number | null;
  overdue_items: string[];
  upcoming_deadlines: Array<{ name: string; due_date: string }>;
  /** Leave in the past year. Changes no figure on this report. Absent from an older server. */
  leave_periods?: ReportLeavePeriod[];
  /** A leave covers today. */
  on_leave?: boolean;
}

export interface ComplianceStatusReport {
  report_type: 'compliance_status';
  generated_at: string;
  total_members: number;
  fully_compliant_count: number;
  partially_compliant_count: number;
  non_compliant_count: number;
  /** Members no requirement grades; in no bucket and not in the overall rate. */
  not_applicable_count?: number;
  /** Null when no member is graded against anything. */
  overall_compliance_rate: number | null;
  entries: ComplianceMemberEntry[];
}

// ============================================================================
// Report Data: Incident / Call Volume
// ============================================================================

export interface CallVolumeEntry {
  date: string;
  total_calls: number;
  by_type: Record<string, number>;
}

export interface CallVolumeSummary {
  total_calls: number;
  avg_calls_per_day: number;
  busiest_day: string;
  busiest_day_count: number;
  by_type_totals: Record<string, number>;
  /**
   * Runs per apparatus id, served only by the count-only source. These are
   * unit responses: they legitimately sum to more than `total_calls`.
   */
  by_apparatus_runs?: Record<string, number>;
}

export interface CallVolumeReport {
  report_type: 'call_volume';
  generated_at: string;
  period_start: string;
  period_end: string;
  summary: CallVolumeSummary;
  entries: CallVolumeEntry[];
  /**
   * Call-type slug to the department's own label, served alongside the
   * breakdowns because the keys in `by_type` are storage slugs. Retired types
   * are included, so a report covering last year still labels a type the
   * department has since stopped offering. A key absent here falls back to
   * the stored value, which on detailed tracking is already readable text.
   */
  call_type_labels?: Record<string, string>;
  /**
   * True when the figures count *unit responses* rather than deduplicated
   * incidents — one call two units rolled on appears twice. Set by the
   * count-only source, where nothing yet links two units to one incident.
   */
  counts_unit_responses?: boolean;
  /**
   * True on detailed tracking, where the figures sum the calls each member's
   * shift completion report recorded. Two members reporting one shift count
   * its calls twice, so this is not an incident count and is not labelled as
   * one (SCHED-15).
   */
  counts_member_reports?: boolean;
  /** The tracking mode the whole range was read under. */
  tracking_mode?: string;
  /**
   * The department-calendar date the current mode was adopted, or null when
   * no change has been recorded (stamped from 2026-10-11, never backfilled).
   */
  mode_since?: string | null;
  /**
   * True when the range starts before `mode_since`: figures recorded under
   * the previous mode are not in this report (SCHED-14).
   */
  range_predates_mode?: boolean;
  /** Apparatus id to unit number or name, for `summary.by_apparatus_runs`. */
  apparatus_labels?: Record<string, string>;
  /**
   * Shifts in the period that have started but not been closed out. Calls are
   * recorded at close-out, so a non-zero count means the figures will grow.
   */
  unfinalized_shifts?: number;
}

// ============================================================================
// Saved / Scheduled Reports
// ============================================================================

export interface SavedReportConfig {
  id: string;
  name: string;
  description?: string;
  report_type: string;
  filters: Record<string, unknown>;
  is_scheduled: boolean;
  schedule_frequency?: SavedReportFrequency | null;
  schedule_day?: number | null;
  email_recipients?: string[] | null;
  last_run_at?: string | null;
  /** The department's calendar date of the next scheduled send. */
  next_run_at?: string | null;
  // True when the schedule is live: the saved_report_delivery task reads it
  // (RPT2-29-2, backend/app/services/saved_report_schedule.py).
  enforced: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SavedReportCreate {
  name: string;
  description?: string;
  report_type: string;
  filters?: Record<string, unknown>;
  is_scheduled?: boolean;
  schedule_frequency?: SavedReportFrequency;
  schedule_day?: number;
  email_recipients?: string[];
}

export interface SavedReportUpdate {
  name?: string;
  description?: string | null;
  filters?: Record<string, unknown>;
  is_scheduled?: boolean;
  schedule_frequency?: SavedReportFrequency | null;
  schedule_day?: number | null;
  email_recipients?: string[];
}

/**
 * Relative reporting periods a saved report can carry in `filters.period`,
 * resolved on the department's date each time it runs (backend
 * `saved_report_schedule.REPORT_PERIODS`).
 */
export const SavedReportPeriod = {
  LAST_30_DAYS: 'last_30_days',
  PREVIOUS_MONTH: 'previous_month',
  PREVIOUS_QUARTER: 'previous_quarter',
  YEAR_TO_DATE: 'year_to_date',
  PREVIOUS_YEAR: 'previous_year',
} as const;
export type SavedReportPeriod = (typeof SavedReportPeriod)[keyof typeof SavedReportPeriod];

// ============================================================================
// Report Data: Pipeline Overview
// ============================================================================

export interface PipelineOverviewGroupStage {
  stage_name: string;
  count: number;
}

export interface PipelineOverviewGroupEntry {
  group_name: string;
  prospect_count: number;
  avg_days_in_group: number;
  completion_rate: number;
  stages: PipelineOverviewGroupStage[];
}

export interface PipelineOverviewProspectEntry {
  name: string;
  email: string;
  status: string;
  current_group: string;
  current_stage: string;
  days_in_pipeline: number;
  applied_at?: string;
}

export interface PipelineYearTrend {
  year: number;
  applicants: number;
  converted: number;
  rejected: number;
  withdrawn: number;
  /** Null when nobody in the year was converted or rejected. */
  conversion_rate: number | null;
  avg_days_to_convert: number | null;
  applicant_growth_percent?: number;
}

export interface PipelineReferralSourceEntry {
  source: string;
  applicants: number;
  converted: number;
  conversion_rate: number;
}

export interface PipelineOverviewReport {
  report_type: 'pipeline_overview';
  generated_at: string;
  period_start?: string | null;
  period_end?: string | null;
  pipeline_name: string;
  pipeline_id?: string;
  total_applicants: number;
  active_applicants: number;
  converted_count: number;
  rejected_count: number;
  withdrawn_count: number;
  on_hold_count: number;
  avg_days_to_convert: number | null;
  conversion_rate: number | null;
  yearly_trends: PipelineYearTrend[];
  referral_sources: PipelineReferralSourceEntry[];
  groups: PipelineOverviewGroupEntry[];
  prospects: PipelineOverviewProspectEntry[];
}

// ============================================================================
// Union type for all report responses
// ============================================================================

export type ReportData =
  | MemberRosterReport
  | TrainingSummaryReport
  | EventAttendanceReport
  | TrainingProgressReport
  | AnnualTrainingReport
  | AdminHoursReport
  | PositionHoursReport
  | EventRequirementsReport
  | DepartmentOverviewReport
  | CertExpirationReport
  | ApparatusStatusReport
  | InventoryStatusReport
  | ComplianceStatusReport
  | CallVolumeReport
  | PipelineOverviewReport
  | Record<string, unknown>;
