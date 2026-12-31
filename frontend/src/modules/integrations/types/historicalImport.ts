/**
 * Historical data import — wire types.
 *
 * snake_case, matching `backend/app/schemas/historical_import.py`, which (like
 * the shift history import whose batches it creates) carries no camelCase
 * alias generator.
 */

import type { HistoricalRecordType } from '../../../constants/enums';
import type { HistoryImportCommitSummary } from '../../scheduling/types/historyImport';

export const HistoricalImportStatus = {
  DRAFT: 'draft',
  ROUTED: 'routed',
} as const;
export type HistoricalImportStatus = (typeof HistoricalImportStatus)[keyof typeof HistoricalImportStatus];

export interface HistoricalImportSummary {
  id: string;
  status: HistoricalImportStatus;
  source_filename: string;
  source_system: string;
  timezone: string;
  row_count: number;
  created_by?: string | null;
  created_at?: string | null;
  routed_at?: string | null;
}

export interface RoutingTypeTotals {
  records: number;
  hours: number;
  first_date?: string | null;
  last_date?: string | null;
}

export interface RoutingNote {
  count: number;
  examples: { line_number: number; message: string }[];
}

export interface RoutingSummary {
  rows: number;
  skipped: number;
  with_errors: number;
  errors: { line_number: number; messages: string[] }[];
  /** Clean-up applied, by kind: `hours_differ`, `next_day`, `past_midnight`. */
  notes: Record<string, RoutingNote>;
  types: Record<string, RoutingTypeTotals>;
}

export interface ShiftBatch {
  id: string;
  /** `draft` while in review, `committed` once written. */
  status: string;
  source_filename: string;
  row_count: number;
  created_at?: string | null;
  committed_at?: string | null;
  summary?: Partial<HistoryImportCommitSummary> | null;
}

export interface CallTypeOption {
  slug: string;
  label: string;
}

export interface HistoricalImportDetail {
  import: HistoricalImportSummary;
  headers: string[];
  column_mapping: Record<string, string>;
  hour_columns: Record<string, HistoricalRecordType>;
  call_columns: Record<string, string>;
  fields: string[];
  record_types: HistoricalRecordType[];
  /** Record types this release sends on to an import. */
  importable_types: HistoricalRecordType[];
  call_types: CallTypeOption[];
  routing: RoutingSummary;
  /** Source rows this import's committed batches have written. */
  rows_imported: number;
  batches: ShiftBatch[];
  /** True while a shift batch is in review; settings cannot change then. */
  settings_locked: boolean;
}

export interface HistoricalImportSettingsUpdate {
  source_system?: string;
  timezone?: string;
  /** `{field: header}`; null unmaps. */
  column_mapping?: Record<string, string | null>;
  /** `{header: record type}`; null drops the column. */
  hour_columns?: Record<string, HistoricalRecordType | null>;
  /** `{header: call type slug}`; null drops the column. */
  call_columns?: Record<string, string | null>;
}

export const HISTORICAL_FIELD_LABELS: Record<string, string> = {
  membership_number: 'Membership / volunteer ID',
  member_name: 'Member name',
  first_name: 'First name',
  last_name: 'Last name',
  email: 'Email',
  date: 'Date',
  start_time: 'Start time',
  end_time: 'End time',
  source_id: 'Row ID (keeps a re-import from counting twice)',
  unit: 'Unit / apparatus',
  agency: 'Agency',
  position: 'Position',
};

export const HISTORICAL_RECORD_TYPE_LABELS: Record<string, string> = {
  shift: 'Shift hours (in station)',
  on_call: 'On-call hours (recall)',
  training: 'Training hours',
  admin: 'Administrative hours',
  ignore: 'Not used',
};

export const ROUTING_NOTE_LABELS: Record<string, string> = {
  hours_differ: 'Recorded hours used instead of the clock times',
  next_day: 'Ends the next day',
  past_midnight: 'Time written past 2400, read as the next day',
};

// ---------------------------------------------------------------------------
// Administrative hours
// ---------------------------------------------------------------------------

export interface FlagCategoryRule {
  column: string;
  category_id: string;
}

export interface AdminSettings {
  description_columns: string[];
  /** Applied in order; the first rule whose column is set wins. */
  flag_categories: FlagCategoryRule[];
  /** Administrative hours column -> the category its rows take otherwise. */
  default_categories: Record<string, string>;
}

export interface AdminMember {
  key: string;
  display_name: string;
  membership_number: string;
  /** unmatched | conflict | ambiguous | create */
  status: string;
  reason: string;
  candidate_ids: string[];
  new_first_name: string;
  new_last_name: string;
  row_count: number;
}

export interface AdminPreview {
  settings: AdminSettings;
  categories: { id: string; name: string; is_active: boolean }[];
  pending_records: number;
  already_imported: number;
  by_category: { category_id?: string | null; name: string; records: number; hours: number }[];
  uncategorized: number;
  flag_conflicts: number;
  problems: string[];
  problem_count: number;
  /** Rows over 1,000 hours, which the importer confirms before the commit. */
  long_rows?: string[] | undefined;
  long_row_count?: number | undefined;
  /** Names exactly those rows; sent back as the confirmation. */
  long_rows_key?: string | null | undefined;
  members: AdminMember[];
  member_options: { id: string; name: string; membership_number: string; status: string }[];
  can_commit: boolean;
  result?: { entries_created?: number; members_created?: number; committed_at?: string } | null;
}

export type AdminMemberMapping =
  | { action: 'map'; user_id: string }
  | { action: 'create'; first_name?: string | undefined; last_name?: string | undefined };

// ---------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------

export type UnmatchedProviderAction = 'import' | 'skip';

export interface TrainingSettings {
  subject_column: string;
  instructor_column: string;
  /** A yes/no column: set when the member taught the class. */
  taught_column: string;
  provider_patterns: string[];
  unmatched_provider_action?: UnmatchedProviderAction | null;
  /** Subject key -> course id; a subject with no entry is imported as written. */
  subject_courses: Record<string, string>;
  /** A yes/no column marking a department drill; absent from an older server. */
  drill_column?: string;
  drill_requirement_ids?: string[];
  drill_min_members?: number;
}

export interface TrainingSettingsUpdate {
  subject_column?: string;
  instructor_column?: string;
  taught_column?: string;
  provider_patterns?: string[];
  unmatched_provider_action?: UnmatchedProviderAction | null;
  /** Merged by key; null removes a subject's mapping. */
  subject_courses?: Record<string, string | null>;
  drill_column?: string;
  /** Replaces the set of attendance requirements the drills count toward. */
  drill_requirement_ids?: string[];
  drill_min_members?: number;
}

export interface TrainingSubject {
  key: string;
  subject: string;
  records: number;
  hours: number;
  course_id?: string | null;
  course_name: string;
  suggested_course_id?: string | null;
}

export interface TrainingPreview {
  settings: TrainingSettings;
  headers: string[];
  pending_records: number;
  already_imported: number;
  provider_rows: number;
  provider_matched: number;
  provider_unmatched: number;
  subject_count: number;
  subjects_mapped: number;
  records_mapped: number;
  subjects: TrainingSubject[];
  subject_total: number;
  courses: { id: string; name: string; training_type: string }[];
  problems: string[];
  problem_count: number;
  members: AdminMember[];
  member_options: { id: string; name: string; membership_number: string; status: string }[];
  can_commit: boolean;
  result?: {
    records_created?: number;
    provider_duplicates_skipped?: number;
    provider_unmatched_skipped?: number;
    own_records_skipped?: number;
    members_created?: number;
  } | null;
}

export interface DrillDate {
  date: string;
  members: number;
  session_created: boolean;
}

export interface DrillRequirementOption {
  id: string;
  name: string;
  required_attendance_pct?: number | null;
}

export interface DrillResult {
  sessions_created?: number;
  sessions_relinked?: number;
  records_attached?: number;
  committed_at?: string;
}

/** The CompanyDrill rows by date: which dates become held drills. */
export interface DrillPreview {
  settings: TrainingSettings;
  headers: string[];
  drill_rows: number;
  drill_dates: number;
  qualifying_dates: number;
  qualifying_rows: number;
  sessions_created: number;
  /** One page of qualifying dates, newest first. */
  dates: DrillDate[];
  requirements: DrillRequirementOption[];
  /** The drills attach the records the training step wrote. */
  training_committed: boolean;
  can_commit: boolean;
  result?: DrillResult | null;
}

// ---------------------------------------------------------------------------
// Business meetings
// ---------------------------------------------------------------------------

/** How the export's rows say a member was at a business meeting. */
export const MeetingMode = {
  COLUMN: 'column',
  SCHEDULE: 'schedule',
} as const;
export type MeetingMode = (typeof MeetingMode)[keyof typeof MeetingMode];

export interface MeetingSettings {
  mode: MeetingMode;
  column: string;
  /** 1 to 4, or -1 for the last such weekday of the month. */
  week: number;
  /** 0 is Monday. */
  weekday: number;
  /** "HH:MM", the department's wall clock. */
  start: string;
  end: string;
  min_members: number;
  /** 24, 36, 60 or 120; 0 is the whole file. */
  lookback_months: number;
}

export interface MeetingSettingsUpdate {
  mode?: MeetingMode | undefined;
  column?: string | undefined;
  week?: number | undefined;
  weekday?: number | undefined;
  start?: string | undefined;
  end?: string | undefined;
  min_members?: number | undefined;
  lookback_months?: number | undefined;
}

export interface MeetingDate {
  date: string;
  members: number;
  meeting_created: boolean;
}

export interface MeetingShortDate {
  date: string;
  members: number;
}

export interface MeetingMember {
  user_id: string;
  name: string;
  attended: number;
}

export interface MeetingResult {
  meetings_created?: number;
  present?: number;
  absent?: number;
  committed_at?: string;
}

/** Business meeting rows by date: which dates become past meetings. */
export interface MeetingPreview {
  settings: MeetingSettings;
  headers: string[];
  meeting_rows: number;
  meeting_dates: number;
  qualifying_dates: number;
  first_date: string | null;
  last_date: string | null;
  /** Meeting rows naming a member the department does not have yet. */
  skipped_rows: number;
  meetings_created: number;
  /** Qualifying dates that already have a business meeting; left alone. */
  already_held_dates: string[];
  /** Dates too few members logged, newest first. */
  short_dates: MeetingShortDate[];
  /** One page of qualifying dates, newest first. */
  dates: MeetingDate[];
  members: MeetingMember[];
  can_commit: boolean;
  result?: MeetingResult | null;
}

// ---------------------------------------------------------------------------
// Staffing roster
// ---------------------------------------------------------------------------

export const StaffingFileKind = {
  SEATS: 'seats',
  EVENTS: 'events',
} as const;
export type StaffingFileKind = (typeof StaffingFileKind)[keyof typeof StaffingFileKind];

export interface StaffingFile {
  kind: StaffingFileKind;
  source_filename: string;
  headers: string[];
  column_mapping: Record<string, string>;
  row_count: number;
  created_at?: string | null;
}

export interface StaffingMissingEvent {
  event_key: string;
  seats: number;
}

export interface StaffingSeatSummary {
  rows: number;
  filled: number;
  unfilled: number;
  without_event_key: number;
  /** Seats whose event the events file does not have: no date to place them on. */
  missing_event: number;
  missing_event_filled: number;
  missing_event_keys: number;
  missing_event_examples: StaffingMissingEvent[];
}

export interface StaffingUnusualEvent {
  line_number: number;
  date: string;
  activity: string;
  seats: number;
}

export interface StaffingEventSummary {
  rows: number;
  staffed: number;
  unstaffed: number;
  /** Unstaffed events with a date in the usual range: these become calendar events. */
  unstaffed_importable: number;
  undated: number;
  undated_examples: number[];
  usual_first_year?: number | null;
  usual_last_year?: number | null;
  /** Events outside the years most of the file falls in: possible test entries. */
  outside_usual_range: number;
  outside_usual_range_examples: StaffingUnusualEvent[];
  /** After today: imported as scheduled events. */
  upcoming: number;
  overnight: number;
  duplicate_keys: number;
  first_date?: string | null;
  last_date?: string | null;
}

export interface StaffingSummary {
  seats: StaffingSeatSummary;
  events: StaffingEventSummary;
}

export interface StaffingPreview {
  files: StaffingFile[];
  fields: Record<string, string[]>;
  flat_file: boolean;
  problems: string[];
  summary?: StaffingSummary | null;
}

export const StaffingMappingList = {
  ACTIVITIES: 'activities',
  SEAT_TITLES: 'seat_titles',
  EVENT_TITLES: 'event_titles',
} as const;
export type StaffingMappingList = (typeof StaffingMappingList)[keyof typeof StaffingMappingList];

/** Choices that are not a seat or role value. */
export const STAFFING_TITLE_SKIP = '__skip__';
export const STAFFING_ATTENDANCE = '__attendance__';

export interface StaffingMappingItem {
  key: string;
  label: string;
  seats: number;
  events: number;
  suggestion?: string | null;
  choice?: string | null;
  /** A few spellings of a title that share this key. */
  examples: string[];
}

export interface StaffingMappingProgress {
  items: number;
  decided: number;
  suggested: number;
  undecided: number;
  seats: number;
  seats_settled: number;
}

export interface StaffingChoice {
  value: string;
  label: string;
}

export interface StaffingMappingView {
  list: StaffingMappingList;
  items: StaffingMappingItem[];
  total: number;
  progress: Record<StaffingMappingList, StaffingMappingProgress>;
  seat_choices: StaffingChoice[];
  role_choices: StaffingChoice[];
}

/** A member of the department, offered when deciding who a row names. */
export interface StaffingMemberOption {
  id: string;
  name: string;
  membership_number: string;
  status: string;
}

export interface StaffingSignupWithoutHours {
  date?: string | null;
  activity: string;
  title: string;
  member: string;
}

export interface StaffingHoursWithoutSignup {
  date?: string | null;
  start: string;
  end: string;
  member: string;
}

/**
 * How the roster's seats pair with the hours already imported: the same member
 * with overlapping times, since the two files share no id.
 */
export interface StaffingHoursMatch {
  matched: number;
  signups_without_hours: number;
  hours_without_signup: number;
  /** Seats with no shift hours that a class, office work or outside shift backs. */
  backed_by_other_time?: number;
  /** Seats nothing backs, which writing the roster lists for officers. */
  to_review?: number;
  /** Of `matched`: paired by the reviewer. Absent from older responses. */
  paired_by_reviewer?: number;
  /** Of each unpaired count: the ones accepted as unpaired. */
  signups_reviewed?: number;
  hours_reviewed?: number;
  /** The first of each; the counts above are whole. */
  signups_without_hours_examples: StaffingSignupWithoutHours[];
  hours_without_signup_examples: StaffingHoursWithoutSignup[];
}

export interface StaffingCommitPreview {
  /** shifts, shift_seats, events, upcoming_events, check_ins, rsvps, outreach_seats, assigned_unfilled, unconfirmed_signups */
  counts: Record<string, number>;
  hours_match: StaffingHoursMatch;
  /** Seats left out, by reason. */
  skipped: Record<string, number>;
  unfilled_seats: number;
  include_unstaffed: boolean;
  /** The events sheet is itself the attendance record, so everyone on it is checked in. */
  signups_are_attendance?: boolean;
  members: AdminMember[];
  member_options: StaffingMemberOption[];
  can_commit: boolean;
  /** Counts by outcome, plus when and by whom; `reseated` is for undo. */
  result?: Record<string, unknown> | null;
}

export interface StaffingUnfilledSeat {
  line_number: number;
  date?: string | null;
  activity: string;
  title: string;
  /** The department's seat, role or attendance the title maps to. */
  maps_to: string;
  required: boolean;
  assigned_user_id?: string | null;
}

export interface StaffingUnfilledView {
  items: StaffingUnfilledSeat[];
  total: number;
  assigned: number;
  member_options: StaffingMemberOption[];
}

// ── Undo ─────────────────────────────────────────────────────────

/** A step of a historical import that can be undone on its own. */
export const HistoricalUndoStep = {
  ADMIN: 'admin',
  TRAINING: 'training',
  DRILLS: 'drills',
  STAFFING: 'staffing',
  SHIFTS: 'shifts',
  MEETINGS: 'meetings',
} as const;
export type HistoricalUndoStep = (typeof HistoricalUndoStep)[keyof typeof HistoricalUndoStep];

export interface UndoKeptRecord {
  kind: string;
  record_id: string;
  label: string;
}

export interface UndoStepPreview {
  committed: boolean;
  /** Later steps, by name, that must be undone first. */
  blocked_by: string[];
  /** Why the step cannot be undone yet, as a sentence to show. */
  blocked_reason?: string | null;
  removable: number;
  kept_total: number;
  /** The first few kept records; `kept_total` is the whole count. */
  kept: UndoKeptRecord[];
  already_gone: number;
  /** Shifts and seats the step used but did not make: left as they are. */
  reused?: number;
  /** Staffing only: re-seated members the undo puts back in their earlier seat. */
  positions_restored?: number;
}

export interface UndoPreview {
  steps: Record<string, UndoStepPreview>;
  members_created: number;
}

export interface UndoResult {
  step: string;
  removed: number;
  kept: number;
  members_removed: number;
  members_kept: number;
  preview: UndoPreview;
}

/** Which side of the pairing a leftovers list shows. */
export const StaffingLeftoverKind = {
  SIGNUPS: 'signups',
  HOURS: 'hours',
} as const;
export type StaffingLeftoverKind = (typeof StaffingLeftoverKind)[keyof typeof StaffingLeftoverKind];

/** Open, accepted as unpaired, or (a seat only) paired by the reviewer. */
export const StaffingLeftoverState = {
  OPEN: 'open',
  REVIEWED: 'reviewed',
  PAIRED: 'paired',
} as const;
export type StaffingLeftoverState = (typeof StaffingLeftoverState)[keyof typeof StaffingLeftoverState];

/** Names a leftover in a reviewed mark: `signup:<seat key>` or `hours:<attendance id>`. */
export const STAFFING_LEFTOVER_PREFIX: Record<StaffingLeftoverKind, string> = {
  signups: 'signup:',
  hours: 'hours:',
};

export interface StaffingLeftoverHours {
  attendance_id: string;
  date?: string | null;
  start: string;
  end: string;
}

export interface StaffingLeftover {
  key: string;
  state: StaffingLeftoverState;
  date?: string | null;
  member_id: string;
  member: string;
  /** A seat: */
  activity?: string | null;
  title?: string | null;
  paired_with?: StaffingLeftoverHours | null;
  candidates?: StaffingLeftoverHours[];
  /** An hours entry: */
  attendance_id?: string | null;
  start?: string | null;
  end?: string | null;
}

export interface StaffingLeftoversView {
  kind: StaffingLeftoverKind;
  items: StaffingLeftover[];
  total: number;
  members: { id: string; name: string }[];
}

export interface StaffingLeftoversQuery {
  kind: StaffingLeftoverKind;
  member_id?: string | undefined;
  date_from?: string | undefined;
  date_to?: string | undefined;
  show_resolved?: boolean | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}

/** The list's own filters; every open leftover they select is marked reviewed. */
export interface StaffingLeftoversReviewShown {
  kind: StaffingLeftoverKind;
  member_id?: string | undefined;
  date_from?: string | undefined;
  date_to?: string | undefined;
}

export interface StaffingLeftoversUpdate {
  /** Seat key to attendance id; null unpairs. */
  pairs?: Record<string, string | null>;
  /** `signup:<key>` or `hours:<id>` to whether it is reviewed. */
  reviewed?: Record<string, boolean>;
}
