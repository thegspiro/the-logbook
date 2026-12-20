import { beforeEach, describe, expect, it } from 'vitest';

import { ROSTER_FILTERS_KEY, readRosterFilters, writeRosterFilters, type RosterFilters } from './rosterFilterMemory';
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
    expect(localStorage.getItem(ROSTER_FILTERS_KEY)).toBeNull();
  });

  it("never hands one member's choices to another on the same computer", () => {
    writeRosterFilters('someone-else', '2026-12-20', FILTERS);

    expect(readRosterFilters('me', '2026-12-20')).toBeNull();
  });

  it('ignores a stored value it cannot read', () => {
    localStorage.setItem(ROSTER_FILTERS_KEY, '{not json');
    expect(readRosterFilters('me', '2026-12-20')).toBeNull();

    localStorage.setItem(
      ROSTER_FILTERS_KEY,
      JSON.stringify({ userId: 'me', day: '2026-12-20', filters: { ...FILTERS, seatPeriod: 'forever' } })
    );
    expect(readRosterFilters('me', '2026-12-20')).toBeNull();
  });
});
