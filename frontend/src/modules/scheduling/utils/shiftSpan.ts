/**
 * How long a shift runs, in the terms an edit form holds it: a date, two clock
 * times, and the whole days a 48 or 72 hour tour adds to them.
 */

import { calendarDaysBetween, formatForDateTimeInput } from '../../../utils/dateFormatting';

/** Whether an end at `end` falls on the day after a start at `start`. "07:00" to "07:00" is a full day. */
export const endsNextDay = (start: string, end: string): boolean => start !== '' && end !== '' && end <= start;

/**
 * Days between a shift's start and end that its two clock times do not show.
 * 0 for a day, overnight or 24 hour shift, 1 for a 48 hour one, 2 for 72.
 */
export const extraTourDaysOf = (
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  tz: string
): number => {
  const start = formatForDateTimeInput(startTime, tz);
  const end = formatForDateTimeInput(endTime, tz);
  const days = calendarDaysBetween(end, start);
  if (days === null) return 0;
  return Math.max(days - (endsNextDay(start.slice(11, 16), end.slice(11, 16)) ? 1 : 0), 0);
};
