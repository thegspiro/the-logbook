import { beforeEach, describe, expect, it } from 'vitest';

import { readRosterFilters, rosterFiltersKey, writeRosterFilters, type RosterFilters } from './rosterFilterMemory';
import { SeatPeriod } from './rosterSeatPeriod';

const FILTERS: RosterFilters = {
  status: 'dropped',
  memberClass: 'operational',
  memberStatus: 'regular',
  seatPosition: '',
  seatPeriod: SeatPeriod.THIS_YEAR,
  sortField: 'name',
  sortDirection: 'desc',
  pageSize: 50,
};

describe('rosterFilterMemory', () => {
  beforeEach(() => localStorage.clear());

  it('returns the choices this member made today', () => {
    writeRosterFilters('me', '2026-12-20', FILTERS);

    expect(readRosterFilters('me', '2026-12-20')).toEqual(FILTERS);
  });

  it("forgets yesterday's choices, and removes them", () => {
    writeRosterFilters('me', '2026-12-19', FILTERS);

    expect(readRosterFilters('me', '2026-12-20')).toBeNull();
    expect(localStorage.getItem(rosterFiltersKey('me'))).toBeNull();
  });

  it("never hands one member's choices to another on the same computer", () => {
    writeRosterFilters('someone-else', '2026-12-20', FILTERS);

    expect(readRosterFilters('me', '2026-12-20')).toBeNull();
  });

  it("keeps each member's choices when members take turns on one computer", () => {
    writeRosterFilters('alex', '2026-12-20', FILTERS);
    expect(readRosterFilters('blake', '2026-12-20')).toBeNull();
    writeRosterFilters('blake', '2026-12-20', { ...FILTERS, status: 'active' });

    expect(readRosterFilters('alex', '2026-12-20')).toEqual(FILTERS);
    expect(readRosterFilters('blake', '2026-12-20')?.status).toBe('active');
  });

  it("clears every member's records from earlier days", () => {
    writeRosterFilters('alex', '2026-12-19', FILTERS);
    writeRosterFilters('blake', '2026-12-20', FILTERS);

    readRosterFilters('blake', '2026-12-20');

    expect(localStorage.getItem(rosterFiltersKey('alex'))).toBeNull();
    expect(localStorage.getItem(rosterFiltersKey('blake'))).not.toBeNull();
  });

  it('ignores a stored value it cannot read', () => {
    localStorage.setItem(rosterFiltersKey('me'), '{not json');
    expect(readRosterFilters('me', '2026-12-20')).toBeNull();

    localStorage.setItem(
      rosterFiltersKey('me'),
      JSON.stringify({ userId: 'me', day: '2026-12-20', filters: { ...FILTERS, seatPeriod: 'forever' } })
    );
    expect(readRosterFilters('me', '2026-12-20')).toBeNull();
  });
});
