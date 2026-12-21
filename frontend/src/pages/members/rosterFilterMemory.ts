/**
 * The Members roster's filter choices, kept for the rest of the day.
 *
 * Owner request, 2026-12-20: somebody working through the roster should not
 * have to choose the same filters again each time they come back to it, and
 * the choices start fresh the next day. Kept in localStorage, so they outlast
 * a closed tab, under a key per member, so a shared station computer neither
 * hands one member's choices to the next nor loses the first member's when
 * the next one opens the roster. The search box is deliberately not kept: it
 * can hold a member's name.
 */

import { SeatPeriod } from './rosterSeatPeriod';
import type { SortDirection } from '../../components/ux/SortableHeader';

const ROSTER_FILTERS_PREFIX = 'members_roster_filters:';

export const rosterFiltersKey = (userId: string): string => `${ROSTER_FILTERS_PREFIX}${userId}`;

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

function parseStored(raw: string | null): Partial<StoredRosterFilters> | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as Partial<StoredRosterFilters> | null;
  } catch {
    return null;
  }
}

/** Remove every member's record that is not from `day`, or cannot be read. */
function sweepOtherDays(day: string): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(ROSTER_FILTERS_PREFIX)) keys.push(key);
  }
  for (const key of keys) {
    if (parseStored(localStorage.getItem(key))?.day !== day) localStorage.removeItem(key);
  }
}

/**
 * This member's choices from earlier today, or null. Records from another day,
 * any member's, are removed on the way, so a station computer does not collect
 * one per member who ever used it.
 */
export function readRosterFilters(userId: string, day: string): RosterFilters | null {
  try {
    sweepOtherDays(day);
    const stored = parseStored(localStorage.getItem(rosterFiltersKey(userId)));
    if (stored && stored.userId === userId && stored.day === day && isRosterFilters(stored.filters)) {
      return stored.filters;
    }
    localStorage.removeItem(rosterFiltersKey(userId));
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
    localStorage.setItem(rosterFiltersKey(userId), JSON.stringify(stored));
  } catch {
    // Storage full or unavailable: the choices last only as long as the page.
  }
}
