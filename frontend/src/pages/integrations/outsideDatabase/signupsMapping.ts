/** The sign-up set-up as the form holds it, and the words the screens use for it. */

import type {
  OutsideDatabaseOverview,
  SignupAnswer,
  SignupsMapping,
  SignupsPullCounts,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { missingMember, NO_MEMBER_COLUMNS } from './memberColumns';

export const SIGNUP_ANSWERS: readonly SignupAnswer[] = ['going', 'maybe', 'not_going', 'ignore'];

export const ANSWER_LABEL: Record<SignupAnswer, string> = {
  going: 'Going',
  maybe: 'Maybe',
  not_going: 'Not going',
  ignore: 'Leave out',
};

const EMPTY: SignupsMapping = {
  table: '',
  id_column: null,
  event_column: '',
  event_table: '',
  event_key: '',
  event_title_column: '',
  event_start_column: '',
  event_date_column: null,
  times_in: 'department',
  answer_column: null,
  answers: {},
  ...NO_MEMBER_COLUMNS,
};

export const startingSignups = (suggested: OutsideDatabaseOverview['suggested_signups']): SignupsMapping => {
  if (!suggested) return EMPTY;
  const filled = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof SignupsMapping)[]) {
    const value = suggested[key];
    if (value && key !== 'answers' && key !== 'times_in') filled[key] = value;
  }
  return filled;
};

/** A different table: nothing chosen for the old one still means anything. */
export const signupsForTable = (mapping: SignupsMapping, table: string): SignupsMapping => ({
  ...EMPTY,
  table,
  event_table: mapping.event_table,
  event_key: mapping.event_key,
  event_title_column: mapping.event_title_column,
  event_start_column: mapping.event_start_column,
  event_date_column: mapping.event_date_column,
  times_in: mapping.times_in,
});

export const missingFromSignups = (sourceSystem: string, mapping: SignupsMapping): string | null => {
  if (!sourceSystem.trim()) return 'Name the other application.';
  if (!mapping.table) return 'Choose the table that holds the sign-ups.';
  if (!mapping.event_column) return 'Choose the column that says which event a sign-up is for.';
  if (!mapping.event_table) return 'Choose the table that lists the events.';
  if (!mapping.event_key || !mapping.event_title_column || !mapping.event_start_column) {
    return "Choose the event's ID, name and start.";
  }
  const member = missingMember(mapping);
  if (member) return member;
  if (!mapping.id_column && !mapping.link_column && !mapping.membership_number) {
    return "Choose the sign-up's own ID, or the column that says which member it is.";
  }
  if (mapping.answer_column && !Object.values(mapping.answers).some((answer) => answer !== 'ignore')) {
    return 'Say what at least one answer means.';
  }
  return null;
};

/** What a pull did, or a preview says it would, in lines. */
export const signupLines = (counts: SignupsPullCounts): string[] => {
  const lines: [number, string][] = [
    [counts.already_here, 'already answered the same here.'],
    [counts.answer_differs, "answered differently here. The Logbook's answer stays."],
    [counts.changed, 'changed there since. The Logbook keeps what it has.'],
    [counts.missing, 'withdrawn there since. The Logbook keeps what it has.'],
    [counts.ignored, 'left out, because of the answer.'],
  ];
  return [
    ...lines.filter(([rows]) => rows > 0).map(([rows, why]) => `${countOf(rows, 'sign-up')} ${why}`),
    ...Object.entries(counts.refused).map(([why, rows]) => `${countOf(rows, 'sign-up')} not accepted: ${why}.`),
    ...Object.entries(counts.new_answers).map(
      ([answer, rows]) => `${countOf(rows, 'sign-up')} with an answer you have not explained: ${answer}.`
    ),
  ];
};
