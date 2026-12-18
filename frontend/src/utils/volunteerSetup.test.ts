import { describe, expect, it } from 'vitest';
import {
  MAX_VOLUNTEER_SETUP_MINUTES,
  setupLabel,
  setupMinutes,
  volunteerArrival,
  volunteerArrivalLabel,
} from './volunteerSetup';

describe('setupMinutes', () => {
  it('reads null, zero, negatives and junk as no setup time', () => {
    expect(setupMinutes(null)).toBe(0);
    expect(setupMinutes(undefined)).toBe(0);
    expect(setupMinutes(0)).toBe(0);
    expect(setupMinutes(-15)).toBe(0);
    expect(setupMinutes(12.5)).toBe(0);
    expect(setupMinutes(Number.NaN)).toBe(0);
  });

  it('keeps a real value and holds one over the limit to it', () => {
    expect(setupMinutes(30)).toBe(30);
    expect(setupMinutes(10_000)).toBe(MAX_VOLUNTEER_SETUP_MINUTES);
  });
});

describe('setupLabel', () => {
  it('names minutes, hours and both', () => {
    expect(setupLabel(1)).toBe('1 minute');
    expect(setupLabel(30)).toBe('30 minutes');
    expect(setupLabel(60)).toBe('1 hour');
    expect(setupLabel(90)).toBe('1 hour 30 minutes');
    expect(setupLabel(120)).toBe('2 hours');
  });
});

describe('volunteerArrival', () => {
  it('is the start less the setup minutes', () => {
    expect(volunteerArrival('2027-03-06T15:00:00Z', 45)).toBe('2027-03-06T14:15:00.000Z');
  });

  it('crosses midnight with the start', () => {
    expect(volunteerArrival('2027-03-06T00:15:00Z', 30)).toBe('2027-03-05T23:45:00.000Z');
  });

  it('is null when there is nothing to say', () => {
    expect(volunteerArrival('2027-03-06T15:00:00Z', null)).toBeNull();
    expect(volunteerArrival('2027-03-06T15:00:00Z', 0)).toBeNull();
    expect(volunteerArrival(undefined, 30)).toBeNull();
    expect(volunteerArrival('not a date', 30)).toBeNull();
  });
});

describe('volunteerArrivalLabel', () => {
  const NEW_YORK = 'America/New_York';

  it('gives the clock time when setting up starts on the day of the event', () => {
    // 6:00 PM Eastern.
    expect(volunteerArrivalLabel('2026-12-18T23:00:00Z', 30, NEW_YORK)).toBe('5:30 PM');
  });

  it('names the day when setting up starts the day before', () => {
    // 12:15 AM Eastern on Saturday the 19th.
    expect(volunteerArrivalLabel('2026-12-19T05:15:00Z', 45, NEW_YORK)).toBe('11:30 PM on Friday, December 18');
  });

  it('counts back real minutes across a clock change', () => {
    // 3:30 AM Eastern on the morning the clocks go forward: an hour earlier
    // is 1:30 AM, and there was no 2:30 AM.
    expect(volunteerArrivalLabel('2026-03-08T07:30:00Z', 60, NEW_YORK)).toBe('1:30 AM');
  });

  it('is null with no setup time or no start', () => {
    expect(volunteerArrivalLabel('2026-12-18T23:00:00Z', 0, NEW_YORK)).toBeNull();
    expect(volunteerArrivalLabel('', 30, NEW_YORK)).toBeNull();
  });
});
