/**
 * Date Formatting Utilities
 *
 * Centralized date formatting functions to ensure consistency
 * and reduce code duplication across the application.
 *
 * All formatting functions accept an optional timezone parameter.
 * When provided, dates are displayed in that timezone (e.g., "America/New_York").
 * When omitted, the browser's local timezone is used.
 *
 * ONE EXCEPTION, and it is the important one: a bare "YYYY-MM-DD" is a
 * *calendar date*, not an instant, and is never timezone-shifted — see
 * `isCalendarDate` below. A MySQL `DATE` column arrives in exactly that shape,
 * so `formatDate("2020-12-06", tz)` reads 12/6/2020 for every viewer rather
 * than rolling back to the 5th for anyone west of UTC. A value carrying a time
 * is an instant and still converts, which is what the timezone parameter is
 * for.
 *
 * `formatCalendarDate` and friends further down remain the clearest way to say
 * "this is a calendar date" at a call site, and are still preferred where the
 * author knows that. The rule above is what stops a call site that does not
 * know it from being silently wrong.
 */

/**
 * Parse a date string or Date object, returning null if the value is
 * falsy or results in an invalid Date.
 */
const parseDate = (value: string | Date | undefined | null): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  if (isNaN(date.getTime())) return null;
  return date;
};

/** A bare "YYYY-MM-DD", with no time and no zone. */
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Is this value a calendar date rather than an instant?
 *
 * A MySQL `DATE` column — `hire_date`, `expiration_date`, a due date — reaches
 * the frontend as "2020-12-06": no time, no zone. It is not a moment that
 * happened somewhere, it is a square on a calendar, and it is the same square
 * for every viewer.
 *
 * Only a bare "YYYY-MM-DD" counts. Anything carrying a time is a real instant
 * and must still be converted to the viewer's zone, which is the whole point
 * of the `timezone` parameter. A `Date` object cannot be judged at all — the
 * date-only origin is lost the moment it is constructed — so it is treated as
 * an instant, as before.
 */
const isCalendarDate = (value: string | Date | undefined | null): boolean =>
  typeof value === 'string' && DATE_ONLY_PATTERN.test(value.trim());

/**
 * The zone a value should be *displayed* in.
 *
 * `new Date("2020-12-06")` is UTC midnight — that part the language gets
 * right. The damage is done at the formatting step: rendering that instant in
 * a zone west of UTC rolls it back to the 5th, so a hire date of 2020-12-06
 * printed "12/5/2020" for a department in New York and "12/6/2020" for one in
 * Berlin. There is no conversion of a calendar date that is correct, because
 * there is nothing to convert — so it is pinned to UTC on both ends, parse and
 * format, and the day written in the string is the day on the screen.
 *
 * Note this returns UTC even when the caller passed no timezone: without it
 * the browser's own offset applies and reintroduces the same shift.
 */
const displayTimeZone = (value: string | Date | undefined | null, timezone?: string): string | undefined =>
  isCalendarDate(value) ? 'UTC' : timezone;

/**
 * Format a date string to localized date
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone (e.g., "America/New_York")
 * @returns Formatted date string (e.g., "1/15/2024")
 */
export const formatDate = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return 'N/A';
  const opts: Intl.DateTimeFormatOptions = {};
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return date.toLocaleDateString('en-US', opts);
};

/**
 * Format a date string to full date with time
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone (e.g., "America/New_York")
 * @returns Formatted date-time string (e.g., "Monday, January 15, 2024, 2:30 PM")
 */
export const formatDateTime = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return 'N/A';
  const opts: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return date.toLocaleString('en-US', opts);
};

/**
 * Format a date string to short date with time
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone (e.g., "America/New_York")
 * @returns Formatted date-time string (e.g., "Jan 15, 2:30 PM")
 */
export const formatShortDateTime = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return 'N/A';
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return date.toLocaleString('en-US', opts);
};

/**
 * Format time only from a date string
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone (e.g., "America/New_York")
 * @returns Formatted time string (e.g., "2:30 PM")
 */
export const formatTime = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return 'N/A';
  const opts: Intl.DateTimeFormatOptions = {
    hour: 'numeric',
    minute: '2-digit',
  };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return date.toLocaleTimeString('en-US', opts);
};

/**
 * Format a date for datetime-local input
 * Converts UTC to the given timezone for display in input fields.
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone (e.g., "America/New_York")
 * @returns Formatted string for datetime-local input (e.g., "2024-01-15T14:30")
 */
export const formatForDateTimeInput = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return '';
  const formatOpts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) formatOpts.timeZone = tz;
  // Use Intl to format in the target timezone (or browser local when omitted)
  const parts = new Intl.DateTimeFormat('en-CA', formatOpts).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
};

/**
 * Convert a datetime-local input value to a UTC ISO string.
 * This is the inverse of formatForDateTimeInput: it interprets the given
 * "YYYY-MM-DDTHH:mm" string as a time in `timezone` and returns the
 * equivalent UTC ISO-8601 string (e.g., "2024-01-15T19:30:00.000Z").
 *
 * @param localDateTimeStr - Value from a datetime-local input (e.g., "2024-01-15T14:30")
 * @param timezone - IANA timezone the value should be interpreted in (e.g., "America/New_York")
 * @returns UTC ISO string, or empty string if input is falsy or carries no
 *   complete calendar date
 */
export const localToUTC = (localDateTimeStr?: string | null, timezone?: string): string => {
  if (!localDateTimeStr) return '';

  const [datePart, timePart] = localDateTimeStr.split('T');
  // A value with no date ("T09:00") must not be filled in: defaulting the
  // missing fields produced 1900-01-01, so a cleared expiry was sent as an
  // instant long past and the record was created already expired. Every caller
  // treats '' as "no value".
  const parts = (datePart ?? '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const timeParts = (timePart || '00:00').split(':').map(Number);
  const hour = timeParts[0] ?? 0;
  const minute = timeParts[1] ?? 0;

  if (!timezone) {
    // No timezone specified — interpret as browser-local time
    return new Date(year, month - 1, day, hour, minute).toISOString();
  }

  // Treat the local datetime components as if they were UTC to get a reference point
  const refUtcMs = Date.UTC(year, month - 1, day, hour, minute);

  // Determine what local time that UTC instant corresponds to in the target timezone
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const dtParts = fmt.formatToParts(new Date(refUtcMs));
  const get = (type: string) => dtParts.find((p) => p.type === type)?.value ?? '';
  const localAtRefMs = Date.UTC(+get('year'), +get('month') - 1, +get('day'), +get('hour'), +get('minute'));

  // Offset = how far ahead the timezone is from UTC at this instant
  const offsetMs = localAtRefMs - refUtcMs;

  // The UTC time for our desired local time
  const utcMs = refUtcMs - offsetMs;

  // Verify the result handles DST transitions correctly: format the computed
  // UTC time back in the target timezone and confirm it matches the input.
  const checkParts = fmt.formatToParts(new Date(utcMs));
  const cGet = (type: string) => checkParts.find((p) => p.type === type)?.value ?? '';
  const checkStr = `${cGet('year')}-${cGet('month')}-${cGet('day')}T${cGet('hour')}:${cGet('minute')}`;

  if (checkStr !== localDateTimeStr) {
    // DST edge case: recalculate with the offset at the computed UTC time
    const checkLocalMs = Date.UTC(+cGet('year'), +cGet('month') - 1, +cGet('day'), +cGet('hour'), +cGet('minute'));
    const correctedOffset = checkLocalMs - utcMs;
    return new Date(refUtcMs - correctedOffset).toISOString();
  }

  return new Date(utcMs).toISOString();
};

/**
 * Get today's date as YYYY-MM-DD in the given timezone.
 * Use this instead of `new Date().toISOString().split('T')[0]`
 * which returns the UTC date and can be off by a day.
 * @param timezone - IANA timezone (e.g., "America/New_York")
 * @returns Date string "YYYY-MM-DD"
 */
export const getTodayLocalDate = (timezone?: string): string => {
  const opts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  if (timezone) opts.timeZone = timezone;
  // en-CA produces YYYY-MM-DD natively
  return new Intl.DateTimeFormat('en-CA', opts).format(new Date());
};

/**
 * Convert a Date to a YYYY-MM-DD string in the given timezone.
 * @param date - Date object
 * @param timezone - IANA timezone (e.g., "America/New_York")
 * @returns Date string "YYYY-MM-DD"
 */
export const toLocalDateString = (date: Date, timezone?: string): string => {
  const opts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  if (timezone) opts.timeZone = timezone;
  return new Intl.DateTimeFormat('en-CA', opts).format(date);
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Days from today to a `YYYY-MM-DD` value on the department's calendar, or null
 * for anything else. `new Date('2026-10-15')` is midnight UTC, the evening before
 * in New York, so comparing it with now read a due date as past on its own day.
 */
const calendarDaysAhead = (value: string | Date, timezone?: string): number | null =>
  typeof value === 'string' && DATE_ONLY.test(value) ? calendarDaysFromToday(value, timezone) : null;

/**
 * Calculate days until a date
 * @param dateString - ISO date string or Date object. A date-only value counts
 * whole calendar days, so it is 0 on the day itself.
 * @param timezone - The department's IANA timezone, which decides what day it is
 * @returns Number of days until the date (negative if past), or NaN if the date is invalid
 */
export const daysUntil = (dateString: string | Date, timezone?: string): number => {
  const calendarDays = calendarDaysAhead(dateString, timezone);
  if (calendarDays !== null) return calendarDays;
  const targetDate = parseDate(dateString);
  if (!targetDate) return NaN;
  const today = new Date();
  const diffTime = targetDate.getTime() - today.getTime();
  return Math.floor(diffTime / (1000 * 60 * 60 * 24));
};

/**
 * Calculate duration between two dates in minutes
 * @param startDate - Start date
 * @param endDate - End date
 * @returns Duration in minutes, or NaN if either date is invalid
 */
export const calculateDurationMinutes = (startDate: string | Date, endDate: string | Date): number => {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return NaN;
  return Math.round((end.getTime() - start.getTime()) / 60000);
};

/**
 * Check if a date is in the past
 * @param dateString - ISO date string or Date object. A date-only value is a
 * whole day in the department's timezone, neither past nor future on that day.
 * @param timezone - The department's IANA timezone
 * @returns True if the date is in the past, false if in the future or invalid
 */
export const isPastDate = (dateString: string | Date, timezone?: string): boolean => {
  const calendarDays = calendarDaysAhead(dateString, timezone);
  if (calendarDays !== null) return calendarDays < 0;
  const date = parseDate(dateString);
  if (!date) return false;
  return date < new Date();
};

/**
 * Check if a date is in the future
 * @param dateString - ISO date string or Date object. A date-only value is a
 * whole day in the department's timezone, neither past nor future on that day.
 * @param timezone - The department's IANA timezone
 * @returns True if the date is in the future, false if in the past or invalid
 */
export const isFutureDate = (dateString: string | Date, timezone?: string): boolean => {
  const calendarDays = calendarDaysAhead(dateString, timezone);
  if (calendarDays !== null) return calendarDays > 0;
  const date = parseDate(dateString);
  if (!date) return false;
  return date > new Date();
};

/**
 * Convert a date to YYYY-MM-DD in the given timezone.
 * Use this instead of `new Date(x).toISOString().slice(0,10)` which
 * returns the UTC date (can be off by a day near midnight).
 * @param dateString - ISO date string or Date object
 * @param timezone - Optional IANA timezone
 * @returns Date string "YYYY-MM-DD"
 */
export const toLocalISODate = (dateString?: string | Date | null, timezone?: string): string => {
  const date = parseDate(dateString);
  if (!date) return '';
  const opts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return new Intl.DateTimeFormat('en-CA', opts).format(date);
};

/**
 * Format a date with custom Intl.DateTimeFormat options, ensuring timezone is applied.
 * Use this when the standard formatDate/formatDateTime/formatTime don't
 * provide the exact format you need (e.g., weekday + short month).
 * @param dateString - ISO date string or Date object
 * @param options - Intl.DateTimeFormatOptions (timeZone will be overwritten)
 * @param timezone - Optional IANA timezone
 * @returns Formatted string
 */
export const formatDateCustom = (
  dateString: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions,
  timezone?: string
): string => {
  const date = parseDate(dateString);
  if (!date) return 'N/A';
  const opts = { ...options };
  const tz = displayTimeZone(dateString, timezone);
  if (tz) opts.timeZone = tz;
  return date.toLocaleString('en-US', opts);
};

/**
 * Format a calendar date ("YYYY-MM-DD") for display, without shifting it.
 *
 * A shift date, a leave start date or a due date is a *calendar* date: it has
 * no time and belongs to no timezone. Padding one out to `"2026-08-10T00:00:00"`
 * and handing it to a timezone-aware formatter converts a date that was never
 * an instant — parsed as local midnight, then rendered in the department's
 * zone, "2026-08-10" comes back as "Sun, Aug 9" for anybody west of the
 * browser's own offset. Today's shift then reads as yesterday's.
 *
 * Anchored at UTC midnight and formatted in UTC, so the day, month and weekday
 * are the ones written in the string for every viewer.
 *
 * @param dateOnly - Calendar date "YYYY-MM-DD" (anything else returns 'N/A')
 * @param options - Intl.DateTimeFormatOptions (timeZone is set for you)
 * @returns Formatted string
 */
export const formatCalendarDate = (
  dateOnly: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }
): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!match) return 'N/A';
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (isNaN(date.getTime())) return 'N/A';
  return date.toLocaleString('en-US', { ...options, timeZone: 'UTC' });
};

/**
 * Format a wall-clock time of day ("HH:MM", 24-hour) for display.
 *
 * A template's start and end are times of *day*, not instants: "07:00" means
 * seven in the morning wherever the shift runs, so — like `formatCalendarDate`
 * — this must not go near a timezone conversion. It is a pure re-spelling of
 * the string, matching the AM/PM the time pickers present.
 *
 * @param hhmm - "HH:MM" or "HH:MM:SS" (anything else is returned unchanged)
 * @returns e.g. "7:00 AM", "7:30 PM", "Midnight", "Noon"
 */
export const formatTimeOfDay = (hhmm: string | null | undefined): string => {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  if (!match) return hhmm ?? '';
  const hour24 = parseInt(match[1] ?? '', 10);
  const minute = match[2] ?? '00';
  if (isNaN(hour24) || hour24 > 23) return hhmm ?? '';
  if (minute === '00' && hour24 === 0) return 'Midnight';
  if (minute === '00' && hour24 === 12) return 'Noon';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${hour24 < 12 ? 'AM' : 'PM'}`;
};

/**
 * Hours spanned between two times of day, wrapping past midnight.
 *
 * "19:00" → "07:00" is a twelve-hour night shift, not minus twelve. A span of
 * zero (identical start and end) is a full 24 hours, which is how 24/48
 * schedules are written.
 *
 * @returns Hours as a number, or null if either time is unparseable
 */
export const hoursBetweenTimesOfDay = (
  start: string | null | undefined,
  end: string | null | undefined
): number | null => {
  const toMinutes = (value: string | null | undefined): number | null => {
    const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
    if (!match) return null;
    const h = parseInt(match[1] ?? '', 10);
    const m = parseInt(match[2] ?? '', 10);
    if (isNaN(h) || isNaN(m) || h > 23 || m > 59) return null;
    return h * 60 + m;
  };
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (startMinutes === null || endMinutes === null) return null;
  const span = endMinutes - startMinutes;
  return (span > 0 ? span : span + 1440) / 60;
};

/**
 * Whole days from one calendar date ("YYYY-MM-DD") to another.
 *
 * Negative when `dateOnly` is before `basis`, 0 on the same day. Both sides are
 * anchored at UTC midnight on purpose: a calendar date belongs to no timezone,
 * and running either through a zone moves it a day for anywhere west of UTC —
 * the same trap `formatCalendarDate` documents.
 *
 * Prefer this over `daysBetween` for a shift date, a due date or any other
 * date-only value; `daysBetween` parses its input as an instant.
 *
 * @returns Day count, or null if either value is not a calendar date
 */
export const calendarDaysBetween = (
  dateOnly: string | null | undefined,
  basis: string | null | undefined
): number | null => {
  const parse = (value: string | null | undefined): number | null => {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value ?? '')) return null;
    const ms = Date.parse((value ?? '').slice(0, 10) + 'T00:00:00Z');
    return isNaN(ms) ? null : ms;
  };
  const target = parse(dateOnly);
  const from = parse(basis);
  if (target === null || from === null) return null;
  return Math.round((target - from) / 86400000);
};

/**
 * Whole days between a calendar date and today in the given timezone.
 *
 * Only *today* depends on the viewer's zone; see `calendarDaysBetween`, which
 * does the arithmetic.
 *
 * @returns Day count, or null if the value is not a calendar date
 */
export const calendarDaysFromToday = (dateOnly: string | null | undefined, timezone?: string): number | null =>
  calendarDaysBetween(dateOnly, getTodayLocalDate(timezone));

/**
 * Shift a calendar date by whole days, staying in calendar space.
 *
 * A shift date, a target completion date and a deadline are calendar dates, not
 * instants: "the day after 2026-03-08" is 2026-03-09 for every viewer. Adding a
 * day to a `new Date()` and reading it back with `toISOString()` answers a
 * different question — what the UTC date is once the local clock has moved —
 * and lands a day out either side of midnight.
 *
 * @param dateOnly - Calendar date "YYYY-MM-DD" (anything else is returned unchanged)
 * @param days - Whole days to add; negative moves back
 * @returns Calendar date "YYYY-MM-DD"
 */
export const addCalendarDays = (dateOnly: string | null | undefined, days: number): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!match) return dateOnly ?? '';
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (isNaN(date.getTime())) return dateOnly ?? '';
  date.setUTCDate(date.getUTCDate() + days);
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
};

/**
 * Shift a calendar date by whole months, staying in calendar space.
 *
 * A day past the end of the target month clamps to its last day, as a
 * recurrence does: 31 January plus one month is 28 (or 29) February, not
 * 3 March, which is what `setUTCMonth` alone gives.
 *
 * @param dateOnly - Calendar date "YYYY-MM-DD" (anything else is returned unchanged)
 * @param months - Whole months to add; negative moves back
 * @returns Calendar date "YYYY-MM-DD"
 */
export const addCalendarMonths = (dateOnly: string | null | undefined, months: number): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!match) return dateOnly ?? '';
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1 + months;
  const day = Number(match[3]);
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
  if (isNaN(date.getTime())) return dateOnly ?? '';
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
};

/**
 * Format a number for display (currency, counts, measurements).
 * Use this instead of `value.toLocaleString()` to avoid ESLint
 * conflicts with the date-method restrictions.
 * @param value - Numeric value
 * @param options - Optional Intl.NumberFormatOptions
 * @returns Formatted number string
 */
export const formatNumber = (value: number | null | undefined, options?: Intl.NumberFormatOptions): string => {
  if (value == null) return '0';
  return new Intl.NumberFormat('en-US', options).format(value);
};

/**
 * Format a number as USD currency.
 * @param value - Numeric value
 * @param includeSymbol - Whether to include the $ symbol (default true)
 * @returns Formatted currency string (e.g., "$1,234.56")
 */
export const formatCurrency = (value: number | null | undefined, includeSymbol = true): string => {
  if (value == null) return includeSymbol ? '$0.00' : '0.00';
  if (includeSymbol) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(value);
  }
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
};

/**
 * Calculate the difference in days between a date string and today, accounting
 * for timezone so that "days remaining" calculations near midnight are correct.
 * @param dateString - ISO date string or Date object (target date)
 * @param timezone - Optional IANA timezone
 * @returns Number of full days between today and the target date (negative if past)
 */
export const daysBetween = (dateString: string | Date, timezone?: string): number => {
  const targetDate = parseDate(dateString);
  if (!targetDate) return NaN;
  // Get today's date string and target date string in the timezone.
  //
  // The ORIGINAL value goes to toLocalISODate, not the parsed Date: a Date
  // cannot say whether it came from a calendar date, so handing over
  // `targetDate` would drop that signal and put a "days until" count for a
  // MySQL DATE (a certification expiry, a due date) one day out west of UTC.
  const todayStr = getTodayLocalDate(timezone);
  const targetStr = toLocalISODate(dateString, timezone);
  // Parse as date-only values (no time component) and compute difference
  const todayMs = new Date(todayStr + 'T00:00:00Z').getTime();
  const targetMs = new Date(targetStr + 'T00:00:00Z').getTime();
  return Math.round((targetMs - todayMs) / (1000 * 60 * 60 * 24));
};
