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

/** Which columns of the other database say who worked, when and at what. */
export interface HoursMapping {
  table: string;
  id_column: string;
  link_column: string | null;
  member_table: string | null;
  member_key: string | null;
  membership_number: string | null;
  member_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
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
