/**
 * The filters a Scheduling Operations dashboard tile carries to the tab it
 * opens: platoon and how many days it counted.
 *
 * The tab lists what the tile counted (owner decision 2026-12-22). The lists are
 * filtered by the server (`app/services/shift_scope.py`); the calendar holds
 * its week or month already and uses `shiftMatchesTileFilter`, which is the
 * same rule.
 */

import { addCalendarDays, localToUTC } from '../../../utils/dateFormatting';
import type { ShiftRecord } from '../services/api';

export interface StaffingTileFilter {
  platoon?: string | undefined;
  /** Days from the department's today, today included. */
  horizonDays?: number | undefined;
}

/** The filter as the list endpoints take it. */
export interface StaffingTileParams {
  platoon?: string;
  horizon_days?: number;
}

export const STAFFING_TILE_PARAM_NAMES = ['platoon', 'horizon_days'] as const;

// The server's own limits. A value past them came from an edited link, and
// sending it would fail the whole list rather than leave it unfiltered.
const MAX_HORIZON_DAYS = 93;
const MAX_PLATOON_LENGTH = 20;

const textParam = (value: string | null, maxLength: number): string | undefined =>
  value && value.length <= maxLength ? value : undefined;

export const parseStaffingTileFilter = (params: URLSearchParams): StaffingTileFilter | null => {
  const platoon = textParam(params.get('platoon'), MAX_PLATOON_LENGTH);
  const days = Number(params.get('horizon_days'));
  const horizonDays = Number.isInteger(days) && days >= 1 && days <= MAX_HORIZON_DAYS ? days : undefined;
  if (!platoon && horizonDays === undefined) return null;
  return { platoon, horizonDays };
};

export const staffingTileParams = (filter: StaffingTileFilter | null): StaffingTileParams => ({
  ...(filter?.platoon ? { platoon: filter.platoon } : {}),
  ...(filter?.horizonDays ? { horizon_days: filter.horizonDays } : {}),
});

// A platoon is free text: "A" needs the word, "Platoon A" has it.
const platoonName = (value: string): string => (value.toLowerCase().startsWith('platoon') ? value : `Platoon ${value}`);

export const describeStaffingTileFilter = (filter: StaffingTileFilter): string =>
  [
    filter.platoon ? platoonName(filter.platoon) : '',
    filter.horizonDays === 1 ? 'today' : filter.horizonDays ? `next ${filter.horizonDays} days` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** The last calendar day the filter covers, or undefined when it names no window. */
export const staffingTileLastDay = (filter: StaffingTileFilter | null, today: string): string | undefined =>
  filter?.horizonDays ? addCalendarDays(today, filter.horizonDays - 1) : undefined;

export const shiftMatchesTileFilter = (
  shift: ShiftRecord,
  filter: StaffingTileFilter,
  today: string,
  timezone: string
): boolean => {
  // The tiles leave a cancelled shift out of every figure.
  if (shift.status === 'cancelled') return false;
  if (filter.platoon && shift.platoon !== filter.platoon) return false;
  if (!filter.horizonDays) return true;
  const windowStart = Date.parse(localToUTC(`${today}T00:00`, timezone));
  const windowEnd = Date.parse(localToUTC(`${addCalendarDays(today, filter.horizonDays)}T00:00`, timezone));
  const start = Date.parse(shift.start_time);
  // An overnight shift still running this morning is today's too; one with no
  // end time counts from its start.
  return start < windowEnd && (shift.end_time ? Date.parse(shift.end_time) > windowStart : start >= windowStart);
};
