import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  addCalendarMonths,
  formatDate,
  formatDateTime,
  formatShortDateTime,
  formatTime,
  formatForDateTimeInput,
  addCalendarDays,
  calendarDaysBetween,
  formatCalendarDate,
  formatTimeOfDay,
  hoursBetweenTimesOfDay,
  localToUTC,
  getTodayLocalDate,
  toLocalDateString,
  toLocalISODate,
  formatDateCustom,
  daysBetween,
  daysUntil,
  calculateDurationMinutes,
  isPastDate,
  isFutureDate,
} from './dateFormatting';

// Use a fixed UTC date for deterministic tests: 2024-06-15T18:30:00Z
const TEST_DATE_ISO = '2024-06-15T18:30:00.000Z';
const TEST_DATE = new Date(TEST_DATE_ISO);
const UTC_TZ = 'UTC';

describe('formatDate', () => {
  it('formats an ISO string to a localized date', () => {
    const result = formatDate(TEST_DATE_ISO, UTC_TZ);
    expect(result).toBe('6/15/2024');
  });

  it('formats a Date object to a localized date', () => {
    const result = formatDate(TEST_DATE, UTC_TZ);
    expect(result).toBe('6/15/2024');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['invalid date string', 'not-a-date'],
  ] as const)('returns "N/A" for %s', (_label, input) => {
    expect(formatDate(input)).toBe('N/A');
  });

  it('respects timezone parameter', () => {
    // 2024-06-15T23:30:00Z is still June 15 in UTC but June 16 in Tokyo (+9)
    const lateUtcDate = '2024-06-15T23:30:00.000Z';
    expect(formatDate(lateUtcDate, 'Asia/Tokyo')).toBe('6/16/2024');
    expect(formatDate(lateUtcDate, UTC_TZ)).toBe('6/15/2024');
  });

  it('handles leap year date', () => {
    expect(formatDate('2024-02-29T12:00:00Z', UTC_TZ)).toBe('2/29/2024');
  });

  it('handles end-of-year date', () => {
    expect(formatDate('2024-12-31T23:59:59Z', UTC_TZ)).toBe('12/31/2024');
  });
});

describe('formatDateTime', () => {
  it('formats a date to full date with time', () => {
    const result = formatDateTime(TEST_DATE_ISO, UTC_TZ);
    expect(result).toContain('Saturday');
    expect(result).toContain('June');
    expect(result).toContain('15');
    expect(result).toContain('2024');
    expect(result).toContain('6:30');
    expect(result).toContain('PM');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['invalid date', 'garbage'],
  ] as const)('returns "N/A" for %s', (_label, input) => {
    expect(formatDateTime(input)).toBe('N/A');
  });

  it('accepts a Date object', () => {
    const result = formatDateTime(TEST_DATE, UTC_TZ);
    expect(result).toContain('June');
  });

  it('respects timezone parameter', () => {
    // 6:30 PM UTC = 2:30 PM Eastern (EDT, UTC-4 in June)
    const result = formatDateTime(TEST_DATE_ISO, 'America/New_York');
    expect(result).toContain('2:30');
    expect(result).toContain('PM');
  });
});

describe('formatShortDateTime', () => {
  it('formats a date to short date with time', () => {
    const result = formatShortDateTime(TEST_DATE_ISO, UTC_TZ);
    expect(result).toContain('Jun');
    expect(result).toContain('15');
    expect(result).toContain('6:30');
    expect(result).toContain('PM');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['invalid date', 'xyz'],
  ] as const)('returns "N/A" for %s', (_label, input) => {
    expect(formatShortDateTime(input)).toBe('N/A');
  });

  it('accepts a Date object', () => {
    const result = formatShortDateTime(TEST_DATE, UTC_TZ);
    expect(result).toContain('Jun');
  });
});

describe('formatTime', () => {
  it('formats time only from a date string', () => {
    const result = formatTime(TEST_DATE_ISO, UTC_TZ);
    expect(result).toBe('6:30 PM');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['invalid date', 'bad'],
  ] as const)('returns "N/A" for %s', (_label, input) => {
    expect(formatTime(input)).toBe('N/A');
  });

  it('respects timezone parameter', () => {
    const result = formatTime(TEST_DATE_ISO, 'America/New_York');
    expect(result).toBe('2:30 PM');
  });

  it('handles midnight in UTC', () => {
    const midnight = '2024-01-01T00:00:00.000Z';
    const result = formatTime(midnight, UTC_TZ);
    expect(result).toBe('12:00 AM');
  });

  it('handles noon in UTC', () => {
    const noon = '2024-01-01T12:00:00.000Z';
    const result = formatTime(noon, UTC_TZ);
    expect(result).toBe('12:00 PM');
  });
});

describe('formatForDateTimeInput', () => {
  it('formats a date for datetime-local input', () => {
    const result = formatForDateTimeInput(TEST_DATE_ISO, UTC_TZ);
    expect(result).toBe('2024-06-15T18:30');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['invalid date', 'not-valid'],
  ] as const)('returns empty string for %s', (_label, input) => {
    expect(formatForDateTimeInput(input)).toBe('');
  });

  it('respects timezone parameter', () => {
    const result = formatForDateTimeInput(TEST_DATE_ISO, 'America/New_York');
    expect(result).toBe('2024-06-15T14:30');
  });

  it('handles a Date object', () => {
    const result = formatForDateTimeInput(TEST_DATE, UTC_TZ);
    expect(result).toBe('2024-06-15T18:30');
  });
});

describe('localToUTC', () => {
  it('returns empty string for falsy input', () => {
    expect(localToUTC(null)).toBe('');
    expect(localToUTC(undefined)).toBe('');
    expect(localToUTC('')).toBe('');
  });

  it('converts a datetime-local string in UTC back to ISO', () => {
    const result = localToUTC('2024-06-15T18:30', UTC_TZ);
    expect(result).toBe('2024-06-15T18:30:00.000Z');
  });

  it('converts a datetime-local in a specific timezone to UTC', () => {
    // 2:30 PM Eastern (EDT, UTC-4) = 6:30 PM UTC
    const result = localToUTC('2024-06-15T14:30', 'America/New_York');
    expect(result).toBe('2024-06-15T18:30:00.000Z');
  });

  it('returns empty string for a time with no date, instead of a 1900 instant', () => {
    expect(localToUTC('T09:00', UTC_TZ)).toBe('');
    expect(localToUTC('T09:00', 'America/New_York')).toBe('');
    expect(localToUTC('T09:00')).toBe('');
  });

  it('handles a date without time part', () => {
    const result = localToUTC('2024-06-15', UTC_TZ);
    expect(result).toBe('2024-06-15T00:00:00.000Z');
  });

  it('roundtrips with formatForDateTimeInput in UTC', () => {
    const original = '2024-06-15T18:30:00.000Z';
    const local = formatForDateTimeInput(original, UTC_TZ);
    const roundtripped = localToUTC(local, UTC_TZ);
    expect(roundtripped).toBe(original);
  });

  it('roundtrips with formatForDateTimeInput in a specific timezone', () => {
    const original = '2024-06-15T18:30:00.000Z';
    const tz = 'America/New_York';
    const local = formatForDateTimeInput(original, tz);
    const roundtripped = localToUTC(local, tz);
    expect(roundtripped).toBe(original);
  });

  it('roundtrips with formatForDateTimeInput in Chicago timezone', () => {
    const original = '2024-06-15T18:45:00.000Z';
    const tz = 'America/Chicago';
    const local = formatForDateTimeInput(original, tz);
    const roundtripped = localToUTC(local, tz);
    expect(roundtripped).toBe(original);
  });

  it('roundtrips with formatForDateTimeInput in Tokyo timezone', () => {
    const original = '2024-06-15T18:00:00.000Z';
    const tz = 'Asia/Tokyo';
    const local = formatForDateTimeInput(original, tz);
    const roundtripped = localToUTC(local, tz);
    expect(roundtripped).toBe(original);
  });

  it('handles timezone without explicit timezone (browser local)', () => {
    const result = localToUTC('2024-06-15T14:30');
    // Should produce a valid ISO string (exact value depends on test runner timezone)
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe('getTodayLocalDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a YYYY-MM-DD string', () => {
    const result = getTodayLocalDate(UTC_TZ);
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('returns the correct date for UTC', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T23:30:00.000Z'));
    expect(getTodayLocalDate(UTC_TZ)).toBe('2024-06-15');
  });

  it('respects timezone and may differ from UTC', () => {
    vi.useFakeTimers();
    // 11:30 PM UTC on June 15 is already June 16 in Tokyo (+9)
    vi.setSystemTime(new Date('2024-06-15T23:30:00.000Z'));
    expect(getTodayLocalDate('Asia/Tokyo')).toBe('2024-06-16');
    expect(getTodayLocalDate(UTC_TZ)).toBe('2024-06-15');
  });
});

describe('toLocalDateString', () => {
  it('converts a Date to YYYY-MM-DD in UTC', () => {
    expect(toLocalDateString(TEST_DATE, UTC_TZ)).toBe('2024-06-15');
  });

  it('respects timezone parameter', () => {
    // 11:30 PM UTC on June 15 is June 16 in Tokyo
    const lateDate = new Date('2024-06-15T23:30:00.000Z');
    expect(toLocalDateString(lateDate, 'Asia/Tokyo')).toBe('2024-06-16');
  });
});

describe('daysUntil', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns positive days for a future date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    // 10 days in the future
    const result = daysUntil('2024-06-25T12:00:00.000Z');
    expect(result).toBe(10);
  });

  it('returns negative days for a past date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    const result = daysUntil('2024-06-10T12:00:00.000Z');
    expect(result).toBe(-5);
  });

  it('returns 0 for today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    const result = daysUntil('2024-06-15T12:00:00.000Z');
    expect(result).toBe(0);
  });

  it('returns NaN for invalid date', () => {
    expect(daysUntil('invalid')).toBeNaN();
  });

  it('accepts a Date object', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    const result = daysUntil(new Date('2024-06-20T12:00:00.000Z'));
    expect(result).toBe(5);
  });

  it('uses Math.floor so partial days round down', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    // 2.5 days in the future
    const result = daysUntil('2024-06-18T00:00:00.000Z');
    expect(result).toBe(2);
  });
});

describe('calculateDurationMinutes', () => {
  it('calculates positive duration for end > start', () => {
    const start = '2024-06-15T10:00:00.000Z';
    const end = '2024-06-15T11:30:00.000Z';
    expect(calculateDurationMinutes(start, end)).toBe(90);
  });

  it('returns 0 for identical dates', () => {
    const date = '2024-06-15T10:00:00.000Z';
    expect(calculateDurationMinutes(date, date)).toBe(0);
  });

  it('returns negative duration for end < start', () => {
    const start = '2024-06-15T11:30:00.000Z';
    const end = '2024-06-15T10:00:00.000Z';
    expect(calculateDurationMinutes(start, end)).toBe(-90);
  });

  it('returns NaN when start date is invalid', () => {
    expect(calculateDurationMinutes('invalid', '2024-06-15T10:00:00.000Z')).toBeNaN();
  });

  it('returns NaN when end date is invalid', () => {
    expect(calculateDurationMinutes('2024-06-15T10:00:00.000Z', 'bad')).toBeNaN();
  });

  it('returns NaN when both dates are invalid', () => {
    expect(calculateDurationMinutes('x', 'y')).toBeNaN();
  });

  it('accepts Date objects', () => {
    const start = new Date('2024-06-15T10:00:00.000Z');
    const end = new Date('2024-06-15T12:00:00.000Z');
    expect(calculateDurationMinutes(start, end)).toBe(120);
  });

  it('handles multi-day durations', () => {
    const start = '2024-06-15T00:00:00.000Z';
    const end = '2024-06-17T00:00:00.000Z';
    expect(calculateDurationMinutes(start, end)).toBe(2 * 24 * 60);
  });

  it('handles cross-midnight durations', () => {
    const start = '2024-06-15T23:00:00.000Z';
    const end = '2024-06-16T01:00:00.000Z';
    expect(calculateDurationMinutes(start, end)).toBe(120);
  });
});

describe('isPastDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns true for a date in the past', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isPastDate('2024-06-14T12:00:00.000Z')).toBe(true);
  });

  it('returns false for a date in the future', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isPastDate('2024-06-16T12:00:00.000Z')).toBe(false);
  });

  it('returns false for an invalid date', () => {
    expect(isPastDate('not-a-date')).toBe(false);
  });

  it('accepts a Date object', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isPastDate(new Date('2020-01-01'))).toBe(true);
  });
});

describe('isFutureDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns true for a date in the future', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isFutureDate('2024-06-16T12:00:00.000Z')).toBe(true);
  });

  it('returns false for a date in the past', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isFutureDate('2024-06-14T12:00:00.000Z')).toBe(false);
  });

  it('returns false for an invalid date', () => {
    expect(isFutureDate('not-a-date')).toBe(false);
  });

  it('accepts a Date object', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T12:00:00.000Z'));
    expect(isFutureDate(new Date('2030-01-01'))).toBe(true);
  });
});

describe("date-only values in the department's timezone (FE2-11)", () => {
  const NEW_YORK = 'America/New_York';

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['midday', '2024-06-15T16:00:00Z'],
    ['20:30 in New York, already tomorrow in UTC', '2024-06-16T00:30:00Z'],
  ])('is due today, not overdue, at %s', (_label, now) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    expect(isPastDate('2024-06-15', NEW_YORK)).toBe(false);
    expect(isFutureDate('2024-06-15', NEW_YORK)).toBe(false);
    expect(daysUntil('2024-06-15', NEW_YORK)).toBe(0);
    expect(isPastDate('2024-06-14', NEW_YORK)).toBe(true);
    expect(isFutureDate('2024-06-16', NEW_YORK)).toBe(true);
    expect(daysUntil('2024-06-16', NEW_YORK)).toBe(1);
  });

  it('rejects a day that does not exist', () => {
    expect(daysUntil('2024-13-40', NEW_YORK)).toBeNaN();
    expect(isPastDate('2024-13-40', NEW_YORK)).toBe(false);
  });
});

describe('formatCalendarDate', () => {
  // A shift_date, a leave start_date or a due date is a calendar date: it has
  // no time and belongs to no timezone. Padding one to midnight and running it
  // through a viewer timezone moved it a day — "My Upcoming Shifts" showed
  // today's shift as yesterday's for every zone west of the browser's.
  it('keeps the day written in the string, west of UTC', () => {
    expect(formatCalendarDate('2026-08-10', { weekday: 'short', month: 'short', day: 'numeric' })).toBe('Mon, Aug 10');
  });

  it('keeps the day written in the string, east of UTC', () => {
    expect(formatCalendarDate('2026-01-01', { year: 'numeric', month: '2-digit', day: '2-digit' })).toBe('01/01/2026');
  });

  it('ignores a time component rather than letting it shift the day', () => {
    expect(formatCalendarDate('2026-08-10T23:30:00Z', { month: 'short', day: 'numeric' })).toBe('Aug 10');
  });

  it('returns N/A for a missing or unparseable value', () => {
    expect(formatCalendarDate(null)).toBe('N/A');
    expect(formatCalendarDate('')).toBe('N/A');
    expect(formatCalendarDate('not-a-date')).toBe('N/A');
  });

  it('defaults to a readable medium date', () => {
    expect(formatCalendarDate('2026-08-10')).toBe('Aug 10, 2026');
  });
});

describe('formatTimeOfDay', () => {
  // A template's start is a time of day, not an instant: it must read the same
  // in every timezone, so this one never goes near a Date.
  it('re-spells a 24-hour time as AM/PM', () => {
    expect(formatTimeOfDay('07:00')).toBe('7:00 AM');
    expect(formatTimeOfDay('19:30')).toBe('7:30 PM');
    expect(formatTimeOfDay('08:15')).toBe('8:15 AM');
  });

  it('names midnight and noon rather than printing 12:00 twice', () => {
    expect(formatTimeOfDay('00:00')).toBe('Midnight');
    expect(formatTimeOfDay('12:00')).toBe('Noon');
    expect(formatTimeOfDay('00:30')).toBe('12:30 AM');
    expect(formatTimeOfDay('12:30')).toBe('12:30 PM');
  });

  it('tolerates seconds and single-digit hours', () => {
    expect(formatTimeOfDay('9:05')).toBe('9:05 AM');
    expect(formatTimeOfDay('17:45:00')).toBe('5:45 PM');
  });

  it('returns the input unchanged when it is not a time', () => {
    expect(formatTimeOfDay('')).toBe('');
    expect(formatTimeOfDay(null)).toBe('');
    expect(formatTimeOfDay('later')).toBe('later');
    expect(formatTimeOfDay('99:00')).toBe('99:00');
  });
});

describe('hoursBetweenTimesOfDay', () => {
  it('measures a same-day span', () => {
    expect(hoursBetweenTimesOfDay('08:00', '20:00')).toBe(12);
    expect(hoursBetweenTimesOfDay('09:00', '13:30')).toBe(4.5);
  });

  // A night shift is twelve hours long, not minus twelve.
  it('wraps past midnight', () => {
    expect(hoursBetweenTimesOfDay('19:00', '07:00')).toBe(12);
    expect(hoursBetweenTimesOfDay('22:30', '06:00')).toBe(7.5);
  });

  // How a 24/48 rotation is written: on at 07:00, off at 07:00.
  it('reads an identical start and end as a full day', () => {
    expect(hoursBetweenTimesOfDay('07:00', '07:00')).toBe(24);
  });

  it('returns null when either end is unparseable', () => {
    expect(hoursBetweenTimesOfDay('08:00', '')).toBeNull();
    expect(hoursBetweenTimesOfDay(null, '20:00')).toBeNull();
    expect(hoursBetweenTimesOfDay('08:00', '24:00')).toBeNull();
  });
});

describe('addCalendarMonths', () => {
  it('adds whole months in calendar space', () => {
    expect(addCalendarMonths('2025-10-20', 12)).toBe('2026-10-20');
    expect(addCalendarMonths('2025-11-30', 3)).toBe('2026-02-28');
  });

  it('clamps to the last day of a shorter month, leap years included', () => {
    expect(addCalendarMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addCalendarMonths('2028-01-31', 1)).toBe('2028-02-29');
  });

  it('moves back with a negative count', () => {
    expect(addCalendarMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addCalendarMonths('2026-01-15', -13)).toBe('2024-12-15');
  });

  it('returns anything that is not a calendar date unchanged', () => {
    expect(addCalendarMonths('', 12)).toBe('');
    expect(addCalendarMonths(null, 12)).toBe('');
  });
});

describe('addCalendarDays', () => {
  // The manual shift-report form rolls the end date forward for an overnight
  // shift. Doing that with `new Date()` + toISOString() asks what the UTC date
  // is once the local clock has moved, so an officer filing at 21:00 in
  // UTC-05:00 got an end date two days out — and a 36-hour shift.
  it('moves forward a day', () => {
    expect(addCalendarDays('2026-08-10', 1)).toBe('2026-08-11');
  });

  it('crosses a month boundary', () => {
    expect(addCalendarDays('2026-08-31', 1)).toBe('2026-09-01');
  });

  it('crosses a year boundary', () => {
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('handles a leap day', () => {
    expect(addCalendarDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('moves back on a negative count', () => {
    expect(addCalendarDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('returns the same date for zero days', () => {
    expect(addCalendarDays('2026-08-10', 0)).toBe('2026-08-10');
  });

  it('returns the input unchanged when it is not a calendar date', () => {
    expect(addCalendarDays('', 1)).toBe('');
    expect(addCalendarDays(null, 1)).toBe('');
    expect(addCalendarDays('not-a-date', 1)).toBe('not-a-date');
  });
});

describe('calendarDaysBetween', () => {
  // Both sides are calendar dates, so neither may pass through a timezone: a
  // handoff's age is measured against the shift being viewed, and an archived
  // shift must not call its own handoff months old.
  it('counts forward and back', () => {
    expect(calendarDaysBetween('2026-08-12', '2026-08-01')).toBe(11);
    expect(calendarDaysBetween('2026-08-01', '2026-08-12')).toBe(-11);
  });

  it('is zero on the same day', () => {
    expect(calendarDaysBetween('2026-08-12', '2026-08-12')).toBe(0);
  });

  it('crosses a month and a year boundary', () => {
    expect(calendarDaysBetween('2026-09-01', '2026-08-31')).toBe(1);
    expect(calendarDaysBetween('2027-01-01', '2026-12-31')).toBe(1);
  });

  // A DST transition shortens a local day to 23 hours; anchored at UTC these
  // are still whole days apart.
  it('is unaffected by a DST transition', () => {
    expect(calendarDaysBetween('2026-03-09', '2026-03-08')).toBe(1);
  });

  it('returns null when either side is not a calendar date', () => {
    expect(calendarDaysBetween('2026-08-12', null)).toBeNull();
    expect(calendarDaysBetween('', '2026-08-12')).toBeNull();
    expect(calendarDaysBetween('not-a-date', '2026-08-12')).toBeNull();
  });
});

// A MySQL DATE column ("hire_date", "expiration_date", a due date) reaches the
// frontend as a bare "YYYY-MM-DD". It is a square on a calendar, not an
// instant, so it must read the same for a department in New York, one in
// Tokyo, and a browser with no configured timezone at all. Before this was
// handled, "2020-12-06" printed as 12/5/2020 anywhere west of UTC -- and
// formatDateCustom named the wrong weekday with it, which on a schedule is
// worse than a wrong number.
//
// The other half matters just as much: a value carrying a time IS an instant,
// and must still convert. Every block below asserts both halves, so a future
// change cannot fix one by breaking the other.
describe('calendar dates (bare YYYY-MM-DD) are never timezone-shifted', () => {
  const DATE_ONLY = '2020-12-06';
  // 02:00Z is the previous evening in New York and the same morning in Tokyo,
  // which is what makes it a real test of instant conversion.
  const LATE_UTC_INSTANT = '2024-06-16T02:00:00Z';

  describe('formatDate', () => {
    it('shows the written day in any timezone', () => {
      expect(formatDate(DATE_ONLY, 'America/New_York')).toBe('12/6/2020');
      expect(formatDate(DATE_ONLY, 'Asia/Tokyo')).toBe('12/6/2020');
      expect(formatDate(DATE_ONLY, UTC_TZ)).toBe('12/6/2020');
    });

    it('shows the written day when no timezone is given', () => {
      // Without an explicit UTC pin the browser's own offset reintroduces the
      // shift, so the no-timezone path needs its own assertion.
      expect(formatDate(DATE_ONLY)).toBe('12/6/2020');
    });

    it('still converts a real instant to the viewer timezone', () => {
      expect(formatDate(LATE_UTC_INSTANT, 'America/New_York')).toBe('6/15/2024');
      expect(formatDate(LATE_UTC_INSTANT, 'Asia/Tokyo')).toBe('6/16/2024');
    });
  });

  describe('formatDateCustom', () => {
    it('names the weekday the calendar date actually falls on', () => {
      expect(formatDateCustom(DATE_ONLY, { weekday: 'long' }, 'America/New_York')).toBe('Sunday');
      expect(formatDateCustom(DATE_ONLY, { weekday: 'long' }, 'Asia/Tokyo')).toBe('Sunday');
    });

    it('still converts a real instant', () => {
      expect(formatDateCustom(LATE_UTC_INSTANT, { weekday: 'long' }, 'America/New_York')).toBe('Saturday');
      expect(formatDateCustom(LATE_UTC_INSTANT, { weekday: 'long' }, 'Asia/Tokyo')).toBe('Sunday');
    });
  });

  describe('toLocalISODate', () => {
    it('returns a calendar date unchanged', () => {
      expect(toLocalISODate(DATE_ONLY, 'America/New_York')).toBe('2020-12-06');
      expect(toLocalISODate(DATE_ONLY, 'Asia/Tokyo')).toBe('2020-12-06');
    });

    it('still converts a real instant', () => {
      expect(toLocalISODate(LATE_UTC_INSTANT, 'America/New_York')).toBe('2024-06-15');
      expect(toLocalISODate(LATE_UTC_INSTANT, 'Asia/Tokyo')).toBe('2024-06-16');
    });
  });

  describe('daysBetween', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('counts whole days to a calendar date without losing one', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-09-01T12:00:00Z'));
      expect(daysBetween('2026-09-15', 'America/New_York')).toBe(14);
      expect(daysBetween('2026-09-15', 'Asia/Tokyo')).toBe(14);
    });

    it('is zero on the calendar date itself', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-09-01T12:00:00Z'));
      expect(daysBetween('2026-09-01', 'America/New_York')).toBe(0);
    });

    it('still measures a real instant against the viewer timezone', () => {
      vi.useFakeTimers();
      // 03:00Z is still Aug 31 in New York, so the same instant is "tomorrow"
      // there and "today" in Tokyo.
      vi.setSystemTime(new Date('2026-09-01T03:00:00Z'));
      expect(daysBetween('2026-09-01T03:00:00Z', 'America/New_York')).toBe(0);
      expect(daysBetween('2026-09-02T03:00:00Z', 'America/New_York')).toBe(1);
    });
  });

  describe('a Date object is always an instant', () => {
    it('converts, because the date-only origin is gone once it is a Date', () => {
      // Nothing can recover "this came from a DATE column" from a Date, so the
      // instant behaviour is preserved rather than guessed at.
      expect(formatDate(new Date(LATE_UTC_INSTANT), 'America/New_York')).toBe('6/15/2024');
      expect(formatDate(new Date(LATE_UTC_INSTANT), 'Asia/Tokyo')).toBe('6/16/2024');
    });
  });

  describe('values that only look like calendar dates', () => {
    it('treats a padded midnight as an instant, not a calendar date', () => {
      // "2020-12-06T00:00:00Z" is a real instant someone chose to send; only a
      // bare date is treated as calendar-space.
      expect(formatDate('2020-12-06T00:00:00Z', 'America/New_York')).toBe('12/5/2020');
    });

    it('still returns N/A for junk', () => {
      expect(formatDate('not-a-date', 'America/New_York')).toBe('N/A');
      expect(formatDate('2020-13-45', 'America/New_York')).toBe('N/A');
    });
  });
});
