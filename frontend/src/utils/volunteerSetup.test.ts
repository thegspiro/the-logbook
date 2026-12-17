import { describe, expect, it } from 'vitest';
import { MAX_VOLUNTEER_SETUP_MINUTES, setupLabel, setupMinutes, volunteerArrival } from './volunteerSetup';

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
