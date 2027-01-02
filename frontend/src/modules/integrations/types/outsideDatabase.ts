/**
 * Another application's database — wire types.
 *
 * snake_case, matching `backend/app/schemas/outside_database.py`, which carries
 * no camelCase alias generator.
 */

export interface OutsideDatabaseStatus {
  connected: boolean;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  tls_mode: 'verify' | 'verify_ca' | 'encrypt_only' | null;
}

export interface OutsideColumn {
  name: string;
  column_type: string;
  nullable: boolean;
  primary_key: boolean;
  comment: string;
  /** False for pictures and other binary contents, which are never read. */
  readable: boolean;
  /** True when the sample says only whether a value is there. */
  sample_hidden: boolean;
}

export interface OutsideTable {
  name: string;
  is_view: boolean;
  /** The other server's estimate; null for a view. */
  estimated_rows: number | null;
  comment: string;
  columns: OutsideColumn[];
}

export interface OutsideDatabaseOverview {
  server_version: string;
  /** The address the other server sees The Logbook connect from. */
  seen_as: string | null;
  write_access: 'none' | 'can_write' | 'unknown';
  tables: OutsideTable[];
  tables_truncated: boolean;
  /** A first guess at `HoursMapping`, from names alone; null when nothing looked likely. */
  suggested_hours: Partial<Record<string, string | null>> | null;
  /** The same for `SignupsMapping`. */
  suggested_signups: Partial<Record<string, string | null>> | null;
}

export interface OutsideTableSample {
  table: OutsideTable;
  row_count: number;
  row_count_capped: boolean;
  rows: Record<string, string | null>[];
}

export interface OutsideColumnValues {
  /** Most used first. */
  values: { value: string; rows: number }[];
  truncated: boolean;
}

export const HOURS_KINDS = ['shift', 'on_call', 'training', 'admin'] as const;
export type HoursKind = (typeof HOURS_KINDS)[number];

/** The columns that say who a row is about. */
export interface MemberColumns {
  link_column: string | null;
  member_table: string | null;
  member_key: string | null;
  membership_number: string | null;
  member_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}

/** Which columns of the other database say who worked, when and at what. */
export interface HoursMapping extends MemberColumns {
  table: string;
  id_column: string;
  date_column: string | null;
  start_column: string | null;
  end_column: string | null;
  hours_column: string | null;
  hours_unit: 'hours' | 'minutes';
  times_in: 'department' | 'utc';
  fixed_kind: HoursKind | null;
  kind_column: string | null;
  kinds: Record<string, HoursKind | 'ignore'>;
  unit_column: string | null;
  default_unit: string | null;
  position_column: string | null;
  subject_column: string | null;
  description_column: string | null;
  only_column: string | null;
  only_values: string[];
  /** YYYY-MM-DD. */
  start_from: string | null;
}

export interface HoursPullSave {
  source_system: string;
  mapping: HoursMapping;
}

export interface HoursPullCounts {
  rows_read: number;
  new_rows: number;
  known_rows: number;
  changed_rows: number;
  missing_rows: number;
  ignored: number;
  before_start: number;
  unfinished: number;
  unreadable: number;
  unreadable_examples: string[];
  new_activities: Record<string, number>;
  by_kind: { kind: HoursKind; rows: number; hours: number }[];
}

export interface HoursPreview {
  counts: HoursPullCounts;
  examples: Record<string, string>[];
}

export interface HoursPullResult {
  counts: HoursPullCounts;
  import_id: string | null;
}

export interface HoursPullView extends HoursPullSave {
  /** The name, the table and the ID column can no longer change. */
  locked: boolean;
  nightly: boolean;
  approved_kinds: ('shift' | 'training' | 'admin')[];
  last_run_at: string | null;
  last_error: string | null;
  last_counts: HoursPullCounts | null;
  /** Written by the last pull itself; null when a person made that pull. */
  last_imported: number | null;
  /** Brought over, and not imported by anyone yet. */
  waiting: number;
  review_import_id: string | null;
}

export interface HoursPullState {
  pull: HoursPullView | null;
}

export type SignupAnswer = 'going' | 'maybe' | 'not_going' | 'ignore';

/** Which columns of the other database say who signed up for what. */
export interface SignupsMapping extends MemberColumns {
  table: string;
  id_column: string | null;
  event_column: string;
  event_table: string;
  event_key: string;
  event_title_column: string;
  event_start_column: string;
  event_date_column: string | null;
  times_in: 'department' | 'utc';
  /** Null when having signed up means going. */
  answer_column: string | null;
  answers: Record<string, SignupAnswer>;
}

export interface SignupsPullSave {
  source_system: string;
  mapping: SignupsMapping;
}

export interface SignupsPullCounts {
  /** Upcoming events there. */
  events: number;
  events_linked: number;
  events_undecided: number;
  new_signups: number;
  known_signups: number;
  already_here: number;
  answer_differs: number;
  changed: number;
  missing: number;
  ignored: number;
  unknown_members: string[];
  unknown_member_count: number;
  new_answers: Record<string, number>;
  /** Why The Logbook would not take a sign-up, and how many. */
  refused: Record<string, number>;
}

export interface EventChoice {
  id: string;
  title: string;
  starts_at: string;
}

/** One of their upcoming events, and the Logbook event it stands for. */
export interface OutsideEventView {
  source_event_id: string;
  title: string;
  starts_at: string;
  signups: number;
  status: 'linked' | 'undecided' | 'left_out';
  /** A person chose this, so a pull does not change it. */
  decided: boolean;
  event: EventChoice | null;
  suggestions: EventChoice[];
}

export interface SignupsReading {
  counts: SignupsPullCounts;
  events: OutsideEventView[];
}

export interface SignupsPullView extends SignupsPullSave {
  locked: boolean;
  nightly: boolean;
  pulled_once: boolean;
  last_run_at: string | null;
  last_error: string | null;
  last_counts: SignupsPullCounts | null;
  events: OutsideEventView[];
  event_choices: EventChoice[];
}

export interface SignupsPullState {
  pull: SignupsPullView | null;
}

/** Neither an event nor left out: undecided again. */
export interface EventDecision {
  source_event_id: string;
  event_id: string | null;
  left_out: boolean;
}

/** A record of theirs that disagrees with The Logbook's. */
export interface OutsideConflict {
  id: string;
  kind: 'hours' | 'signups';
  reason: 'changed' | 'gone' | 'answer_differs';
  person: string;
  title: string;
  /** YYYY-MM-DD. */
  on_date: string | null;
  /** Only what differs, by its label; empty when theirs is gone. */
  theirs: Record<string, string>;
  ours: Record<string, string>;
  /** Hours are corrected on the member's own record instead. */
  can_use_theirs: boolean;
  found_at: string;
}

export interface OutsideConflictList {
  total: number;
  /** The first of them. */
  conflicts: OutsideConflict[];
}
