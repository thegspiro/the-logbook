/** The hours set-up as the form holds it, and the words the screens use for it. */

import type {
  HoursKind,
  HoursMapping,
  HoursPullCounts,
  OutsideDatabaseOverview,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatNumber } from '../../../utils/dateFormatting';

export const KIND_LABEL: Record<HoursKind | 'ignore', string> = {
  shift: 'Shift',
  on_call: 'On call',
  training: 'Training',
  admin: 'Administrative',
  ignore: 'Leave out',
};

const EMPTY: HoursMapping = {
  table: '',
  id_column: '',
  link_column: null,
  member_table: null,
  member_key: null,
  membership_number: null,
  member_name: null,
  first_name: null,
  last_name: null,
  email: null,
  date_column: null,
  start_column: null,
  end_column: null,
  hours_column: null,
  hours_unit: 'hours',
  times_in: 'department',
  fixed_kind: null,
  kind_column: null,
  kinds: {},
  unit_column: null,
  default_unit: null,
  position_column: null,
  subject_column: null,
  description_column: null,
  only_column: null,
  only_values: [],
  start_from: null,
};

/** The fields that name a column of the hours table. */
const ROW_COLUMNS = [
  'id_column',
  'link_column',
  'date_column',
  'start_column',
  'end_column',
  'hours_column',
  'kind_column',
  'unit_column',
  'position_column',
  'subject_column',
  'description_column',
  'only_column',
] as const;

export const MEMBER_COLUMNS = ['membership_number', 'first_name', 'last_name', 'member_name', 'email'] as const;

export const startingMapping = (suggested: OutsideDatabaseOverview['suggested_hours']): HoursMapping => {
  if (!suggested) return EMPTY;
  const filled: HoursMapping = {
    ...EMPTY,
    table: suggested.table ?? '',
    hours_unit: suggested.hours_unit === 'minutes' ? 'minutes' : 'hours',
    member_table: suggested.member_table ?? null,
    member_key: suggested.member_key ?? null,
  };
  for (const field of ROW_COLUMNS) {
    if (field === 'id_column') filled.id_column = suggested.id_column ?? '';
    else filled[field] = suggested[field] ?? null;
  }
  for (const field of MEMBER_COLUMNS) filled[field] = suggested[field] ?? null;
  return filled;
};

/** A different table: nothing chosen for the old one still means anything. */
export const mappingForTable = (mapping: HoursMapping, table: string): HoursMapping => ({
  ...EMPTY,
  table,
  times_in: mapping.times_in,
  default_unit: mapping.default_unit,
  start_from: mapping.start_from,
});

export const bringsShifts = (mapping: HoursMapping): boolean =>
  [mapping.fixed_kind, ...(mapping.kind_column ? Object.values(mapping.kinds) : [])].some(
    (kind) => kind === 'shift' || kind === 'on_call'
  );

/** What is still missing, in the order the form asks for it. */
export const missingFrom = (sourceSystem: string, mapping: HoursMapping): string | null => {
  if (!sourceSystem.trim()) return 'Name the other application.';
  if (!mapping.table) return 'Choose the table that holds the hours.';
  if (!mapping.id_column) return "Choose the column that holds each row's ID.";
  if (mapping.link_column && !(mapping.member_table && mapping.member_key)) {
    return 'Choose the table that lists the members, and the column the hours point to.';
  }
  if (
    !mapping.membership_number &&
    !mapping.member_name &&
    !mapping.email &&
    !(mapping.first_name && mapping.last_name)
  ) {
    return 'Choose a membership number, an email or a name to recognize members by.';
  }
  if (!mapping.start_column && !mapping.date_column) return 'Choose the start time or the date.';
  if (!mapping.hours_column && !(mapping.start_column && mapping.end_column)) {
    return 'Choose the hours, or both the start and the end time.';
  }
  if (!mapping.fixed_kind && !mapping.kind_column) return 'Say what kind of hours these are.';
  if (mapping.kind_column && !Object.values(mapping.kinds).some((kind) => kind !== 'ignore')) {
    return 'Say what at least one activity is.';
  }
  if (bringsShifts(mapping) && !mapping.unit_column && !mapping.default_unit?.trim()) {
    return 'Choose the unit column, or enter the unit to file shifts under.';
  }
  if (mapping.only_column && mapping.only_values.length === 0) return 'Choose which rows to bring over.';
  return null;
};

/** Why rows were left out, most useful first. */
export const leftOut = (counts: HoursPullCounts): string[] => {
  const lines: [number, string][] = [
    [counts.unfinished, 'with no end time or hours yet. They come over once they have them.'],
    [counts.ignored, 'you chose to leave out.'],
    [counts.before_start, 'from before the first date.'],
    [counts.known_rows, 'brought over before.'],
    [counts.changed_rows, 'changed there since. The Logbook keeps what it has.'],
    [counts.missing_rows, 'no longer there. The Logbook keeps what it has.'],
  ];
  return lines.filter(([rows]) => rows > 0).map(([rows, why]) => `${countOf(rows, 'row')} ${why}`);
};

export const kindLine = ({ kind, rows, hours }: HoursPullCounts['by_kind'][number]): string =>
  `${KIND_LABEL[kind]}: ${countOf(rows, 'row')}, ${formatNumber(hours)} hours`;
