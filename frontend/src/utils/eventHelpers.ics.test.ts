/**
 * The calendar file carries the DTSTAMP every event must have (RFC 5545);
 * some calendars refuse an event without one.
 */
import { describe, it, expect } from 'vitest';
import { generateICSContent } from './eventHelpers';

describe('generateICSContent', () => {
  it('stamps the event', () => {
    const ics = generateICSContent({
      id: 'ev-1',
      title: 'Hose testing',
      location: 'Station 3 Bay',
      start_datetime: '2026-12-05T14:00:00Z',
      end_datetime: '2026-12-05T16:00:00Z',
    });

    expect(ics).toMatch(/\r?\nDTSTAMP:\d{8}T\d{6}Z\r?\n/);
    expect(ics).toContain('LOCATION:Station 3 Bay');
  });

  // A location picked from the department's list arrives as `location_name`,
  // with `location` (the free-text field) empty. More → Add to Calendar and the
  // Events list card pass the event as it is, so the helper has to read both.
  it('uses the listed location when the free-text one is empty', () => {
    const ics = generateICSContent({
      id: 'ev-2',
      title: 'Pump operations',
      location: null,
      location_name: 'Station 1 - Headquarters',
      start_datetime: '2026-12-05T14:00:00Z',
      end_datetime: '2026-12-05T16:00:00Z',
    });

    expect(ics).toContain('LOCATION:Station 1 - Headquarters');
  });

  it('leaves the location out when the event has neither', () => {
    const ics = generateICSContent({
      id: 'ev-3',
      title: 'Officers call',
      start_datetime: '2026-12-05T14:00:00Z',
      end_datetime: '2026-12-05T16:00:00Z',
    });

    expect(ics).not.toContain('LOCATION:');
  });
});
