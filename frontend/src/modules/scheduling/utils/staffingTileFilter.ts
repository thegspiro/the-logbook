/**
 * The filters a Scheduling Operations dashboard tile carries to the tab it
 * opens: station, platoon, special operations and how many days it counted.
 *
 * The tab lists what the tile counted (owner decision 2026-12-22). The lists are
 * filtered by the server (`app/services/shift_scope.py`); the calendar holds
 * its week or month already and uses `shiftMatchesTileFilter`, which is the
 * same rule.
 */

import { addCalendarDays, localToUTC } from '../../../utils/dateFormatting';
import type { ShiftRecord } from '../services/api';

export interface StaffingTileFilter {
  stationId?: string | undefined;
  platoon?: string | undefined;
  specialOperations: boolean;
  /** Days from the department's today, today included. */
  horizonDays?: number | undefined;
}

/** The filter as the list endpoints take it. */
export interface StaffingTileParams {
  station_id?: string;
  platoon?: string;
  special_operations?: boolean;
  horizon_days?: number;
}

export const STAFFING_TILE_PARAM_NAMES = ['station_id', 'platoon', 'special_operations', 'horizon_days'] as const;

// The server's own limits. A value past them came from an edited link, and
// sending it would fail the whole list rather than leave it unfiltered.
const MAX_HORIZON_DAYS = 93;
const MAX_STATION_LENGTH = 100;
const MAX_PLATOON_LENGTH = 20;

const textParam = (value: string | null, maxLength: number): string | undefined =>
  value && value.length <= maxLength ? value : undefined;

export const parseStaffingTileFilter = (params: URLSearchParams): StaffingTileFilter | null => {
  const stationId = textParam(params.get('station_id'), MAX_STATION_LENGTH);
  const platoon = textParam(params.get('platoon'), MAX_PLATOON_LENGTH);
  const specialOperations = params.get('special_operations') === 'true';
  const days = Number(params.get('horizon_days'));
  const horizonDays = Number.isInteger(days) && days >= 1 && days <= MAX_HORIZON_DAYS ? days : undefined;
  if (!stationId && !platoon && !specialOperations && horizonDays === undefined) return null;
  return { stationId, platoon, specialOperations, horizonDays };
};

export const staffingTileParams = (filter: StaffingTileFilter | null): StaffingTileParams => ({
  ...(filter?.stationId ? { station_id: filter.stationId } : {}),
  ...(filter?.platoon ? { platoon: filter.platoon } : {}),
  ...(filter?.specialOperations ? { special_operations: true } : {}),
  ...(filter?.horizonDays ? { horizon_days: filter.horizonDays } : {}),
});

// Stations and platoons are free text: "2" needs the word, "Station 2" has it.
const named = (word: string, value: string): string =>
  value.toLowerCase().startsWith(word.toLowerCase()) ? value : `${word} ${value}`;

export const describeStaffingTileFilter = (filter: StaffingTileFilter): string =>
  [
    filter.stationId ? named('Station', filter.stationId) : '',
    filter.platoon ? named('Platoon', filter.platoon) : '',
    filter.specialOperations ? 'special operations' : '',
    filter.horizonDays === 1 ? 'today' : filter.horizonDays ? `next ${filter.horizonDays} days` : '',
  ]
    .filter(Boolean)
    .join(', ');

/** The last calendar day the filter covers, or undefined when it names no window. */
export const staffingTileLastDay = (filter: StaffingTileFilter | null, today: string): string | undefined =>
  filter?.horizonDays ? addCalendarDays(today, filter.horizonDays - 1) : undefined;

const isSpecialOperation = (shift: ShiftRecord): boolean =>
  typeof shift.activities === 'object' &&
  shift.activities !== null &&
  Boolean((shift.activities as Record<string, unknown>).special_operations);

export const shiftMatchesTileFilter = (
  shift: ShiftRecord,
  filter: StaffingTileFilter,
  today: string,
  timezone: string
): boolean => {
  // The tiles leave a cancelled shift out of every figure.
  if (shift.status === 'cancelled') return false;
  if (filter.stationId && shift.station_id !== filter.stationId) return false;
  if (filter.platoon && shift.platoon !== filter.platoon) return false;
  if (filter.specialOperations && !isSpecialOperation(shift)) return false;
  if (!filter.horizonDays) return true;
  const windowStart = Date.parse(localToUTC(`${today}T00:00`, timezone));
  const windowEnd = Date.parse(localToUTC(`${addCalendarDays(today, filter.horizonDays)}T00:00`, timezone));
  const start = Date.parse(shift.start_time);
  // An overnight shift still running this morning is today's too; one with no
  // end time counts from its start.
  return start < windowEnd && (shift.end_time ? Date.parse(shift.end_time) > windowStart : start >= windowStart);
};
