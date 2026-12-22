import { describe, expect, it } from 'vitest';
import type { ShiftRecord } from '../services/api';
import {
  describeStaffingTileFilter,
  parseStaffingTileFilter,
  shiftMatchesTileFilter,
  staffingTileLastDay,
  staffingTileParams,
  type StaffingTileFilter,
} from './staffingTileFilter';

const parse = (query: string) => parseStaffingTileFilter(new URLSearchParams(query));

const TODAY = '2026-08-20';
const TZ = 'America/New_York';

const shift = (overrides: Partial<ShiftRecord>): ShiftRecord => ({
  id: 's1',
  organization_id: 'org',
  shift_date: TODAY,
  start_time: '2026-08-20T12:00:00Z',
  end_time: '2026-08-21T00:00:00Z',
  attendee_count: 0,
  call_count: 0,
  is_finalized: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
  ...overrides,
});

const matches = (overrides: Partial<ShiftRecord>, filter: Partial<StaffingTileFilter>) =>
  shiftMatchesTileFilter(shift(overrides), { specialOperations: false, ...filter }, TODAY, TZ);

describe('parseStaffingTileFilter', () => {
  it('reads what a tile links with and sends the same to the server', () => {
    const filter = parse('tab=requests&date=2026-08-20&station_id=2&platoon=A&special_operations=true&horizon_days=14');
    expect(filter).toEqual({ stationId: '2', platoon: 'A', specialOperations: true, horizonDays: 14 });
    expect(staffingTileParams(filter)).toEqual({
      station_id: '2',
      platoon: 'A',
      special_operations: true,
      horizon_days: 14,
    });
  });

  it('is no filter on an ordinary scheduling link', () => {
    expect(parse('tab=requests&view=week&date=2026-08-20')).toBeNull();
    expect(staffingTileParams(null)).toEqual({});
  });

  it.each(['0', '-3', '94', '7.5', 'soon', ''])('ignores a horizon of "%s", which the server would refuse', (days) => {
    expect(parse(`horizon_days=${days}`)).toBeNull();
  });

  it('ignores a station or platoon longer than the server takes', () => {
    expect(parse(`station_id=${'x'.repeat(101)}&platoon=${'y'.repeat(21)}`)).toBeNull();
  });
});

describe('describeStaffingTileFilter', () => {
  it('names each part of the filter', () => {
    expect(describeStaffingTileFilter({ stationId: '2', platoon: 'A', specialOperations: true, horizonDays: 14 })).toBe(
      'Station 2, Platoon A, special operations, next 14 days'
    );
  });

  it('does not repeat a word the value already has', () => {
    expect(describeStaffingTileFilter({ stationId: 'Station 2', platoon: 'platoon B', specialOperations: false })).toBe(
      'Station 2, platoon B'
    );
  });
});

describe('shiftMatchesTileFilter', () => {
  it('compares the station, platoon and special-operations mark', () => {
    expect(matches({ station_id: '2' }, { stationId: '2' })).toBe(true);
    expect(matches({ station_id: '1' }, { stationId: '2' })).toBe(false);
    expect(matches({}, { stationId: '2' })).toBe(false);
    expect(matches({ platoon: 'A' }, { platoon: 'B' })).toBe(false);
    expect(matches({ activities: { special_operations: true } }, { specialOperations: true })).toBe(true);
    expect(matches({ activities: { special_operations: false } }, { specialOperations: true })).toBe(false);
    expect(matches({ activities: null }, { specialOperations: true })).toBe(false);
  });

  it('counts the horizon in the department’s days, today included', () => {
    expect(staffingTileLastDay({ specialOperations: false, horizonDays: 7 }, TODAY)).toBe('2026-08-26');
    // 11 PM Eastern on the last day, then midnight: the next UTC day for both.
    expect(matches({ start_time: '2026-08-27T03:00:00Z', end_time: '2026-08-27T11:00:00Z' }, { horizonDays: 7 })).toBe(
      true
    );
    expect(matches({ start_time: '2026-08-27T04:00:00Z', end_time: '2026-08-27T11:00:00Z' }, { horizonDays: 7 })).toBe(
      false
    );
  });

  it('keeps last night’s shift that is still running, and drops one that ended before today', () => {
    expect(matches({ start_time: '2026-08-19T23:00:00Z', end_time: '2026-08-20T11:00:00Z' }, { horizonDays: 7 })).toBe(
      true
    );
    expect(matches({ start_time: '2026-08-19T11:00:00Z', end_time: '2026-08-19T23:00:00Z' }, { horizonDays: 7 })).toBe(
      false
    );
  });

  it('leaves out a cancelled shift, as the tiles do', () => {
    expect(matches({ status: 'cancelled' }, { horizonDays: 7 })).toBe(false);
    expect(matches({ status: 'scheduled' }, { horizonDays: 7 })).toBe(true);
  });

  it('counts a shift with no end time from its start', () => {
    expect(matches({ end_time: null }, { horizonDays: 7 })).toBe(true);
    expect(matches({ start_time: '2026-08-19T23:00:00Z', end_time: null }, { horizonDays: 7 })).toBe(false);
  });
});
