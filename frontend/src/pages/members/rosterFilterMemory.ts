/**
 * The Members roster's filter choices, kept for the rest of the day.
 *
 * Owner request, 2026-12-20: somebody working through the roster should not
 * have to choose the same filters again each time they come back to it, and
 * the choices start fresh the next day. Kept in localStorage, so they outlast
 * a closed tab, under the member's id, so a shared station computer never
 * hands one member's choices to the next. The search box is deliberately not
 * kept: it can hold a member's name.
 */

import { SeatPeriod } from './rosterSeatPeriod';
import type { SortDirection } from '../../components/ux/SortableHeader';

export const ROSTER_FILTERS_KEY = 'members_roster_filters';

export interface RosterFilters {
  status: string;
  memberClass: string;
  memberStatus: string;
  seatPosition: string;
  seatPeriod: SeatPeriod;
  sortField: string | null;
  sortDirection: SortDirection;
  pageSize: number;
}

interface StoredRosterFilters {
  userId: string;
  day: string;
  filters: RosterFilters;
}

const SEAT_PERIODS: readonly string[] = Object.values(SeatPeriod);

function isRosterFilters(value: unknown): value is RosterFilters {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.status === 'string' &&
    typeof v.memberClass === 'string' &&
    typeof v.memberStatus === 'string' &&
    typeof v.seatPosition === 'string' &&
    typeof v.seatPeriod === 'string' &&
    SEAT_PERIODS.includes(v.seatPeriod) &&
    (v.sortField === null || typeof v.sortField === 'string') &&
    (v.sortDirection === null || v.sortDirection === 'asc' || v.sortDirection === 'desc') &&
    typeof v.pageSize === 'number'
  );
}

/**
 * This member's choices from earlier today, or null. Anything else found
 * under the key (another member's, yesterday's, or unreadable) is removed.
 */
export function readRosterFilters(userId: string, day: string): RosterFilters | null {
  try {
    const raw = localStorage.getItem(ROSTER_FILTERS_KEY);
    if (raw === null) return null;
    const stored = JSON.parse(raw) as Partial<StoredRosterFilters> | null;
    if (stored && stored.userId === userId && stored.day === day && isRosterFilters(stored.filters)) {
      return stored.filters;
    }
    localStorage.removeItem(ROSTER_FILTERS_KEY);
    return null;
  } catch {
    // Storage unavailable (private browsing) or a value that is not JSON: the
    // roster opens on its defaults, as it did before choices were kept.
    return null;
  }
}

export function writeRosterFilters(userId: string, day: string, filters: RosterFilters): void {
  try {
    const stored: StoredRosterFilters = { userId, day, filters };
    localStorage.setItem(ROSTER_FILTERS_KEY, JSON.stringify(stored));
  } catch {
    // Storage full or unavailable: the choices last only as long as the page.
  }
}
