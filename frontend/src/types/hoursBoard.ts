/**
 * The hours board: each member's hours and calls for the period, in lists the
 * department sets up. Mirrors `backend/app/schemas/hours_board.py`
 * (snake_case on the wire).
 */

export const HOURS_BOARD_COLUMNS = [
  'shift_hours',
  'training_hours',
  'admin_hours',
  'total_hours',
  'calls',
  'events_attended',
  'meetings_attended',
  'external_hours',
] as const;
export type HoursBoardColumn = (typeof HOURS_BOARD_COLUMNS)[number];

export const HOURS_BOARD_COLUMN_LABELS: Record<HoursBoardColumn, string> = {
  shift_hours: 'Shift hours',
  training_hours: 'Training hours',
  admin_hours: 'Admin hours',
  total_hours: 'Total hours',
  calls: 'Calls run',
  events_attended: 'Events attended',
  meetings_attended: 'Meetings attended',
  external_hours: 'Other-agency hours',
};

/** Columns counted in whole numbers; the rest are hours on the quarter. */
export const HOURS_BOARD_COUNT_COLUMNS: ReadonlySet<HoursBoardColumn> = new Set([
  'calls',
  'events_attended',
  'meetings_attended',
]);

export type HoursBoardPeriod = 'year' | 'half_year' | 'quarter' | 'month';
export type HoursBoardOrder = 'ranked' | 'alphabetical';
export type HoursBoardRankingStyle = 'medals' | 'numbers' | 'table';
export type HoursBoardVisibility = 'members' | 'leadership';

export interface HoursBoardList {
  id: string;
  name: string;
  visibility: HoursBoardVisibility;
  member_classes: string[];
  ranks: string[];
  position_ids: string[];
}

export interface HoursBoardSettings {
  enabled: boolean;
  period_start_month: number;
  period_start_day: number;
  period: HoursBoardPeriod;
  columns: HoursBoardColumn[];
  order: HoursBoardOrder;
  rank_by: HoursBoardColumn;
  ranking_style: HoursBoardRankingStyle;
  include_former_members: boolean;
  lists: HoursBoardList[];
}

export interface HoursBoardOptions {
  member_classes: string[];
  ranks: { code: string; name: string }[];
  positions: { id: string; name: string }[];
}

export interface HoursBoardRow {
  user_id: string;
  name: string;
  rank: string | null;
  former_member: boolean;
  place: number | null;
  shift_hours: number | null;
  training_hours: number | null;
  admin_hours: number | null;
  total_hours: number | null;
  calls: number | null;
  events_attended: number | null;
  meetings_attended: number | null;
  external_hours: number | null;
}

export interface HoursBoardListResult {
  id: string;
  name: string;
  visibility: HoursBoardVisibility;
  rows: HoursBoardRow[];
}

export interface HoursBoard {
  enabled: boolean;
  period: HoursBoardPeriod;
  /** ISO dates (YYYY-MM-DD) on the department's calendar. */
  period_start: string;
  period_end: string;
  previous_start: string;
  next_start: string | null;
  columns: HoursBoardColumn[];
  order: HoursBoardOrder;
  rank_by: HoursBoardColumn;
  ranking_style: HoursBoardRankingStyle;
  lists: HoursBoardListResult[];
  can_manage: boolean;
}

export const DEFAULT_HOURS_BOARD_SETTINGS: HoursBoardSettings = {
  enabled: false,
  period_start_month: 1,
  period_start_day: 1,
  period: 'year',
  columns: ['shift_hours', 'training_hours', 'admin_hours', 'total_hours', 'calls'],
  order: 'ranked',
  rank_by: 'total_hours',
  ranking_style: 'medals',
  include_former_members: false,
  lists: [],
};
