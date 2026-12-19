import type { Route } from '@playwright/test';

import { dayKey, zoned } from '../../lib/recorder';

/**
 * Data for short 8CM. One week of Engine 1 day shifts that a firefighter can
 * open, plus Rescue 1 day shifts whose seats a firefighter is not cleared for:
 * the member's calendar leaves those out, an officer's lists them.
 */

export const ME = 'e2e-user-id'; // signIn's fixture user
const DAY = 86_400_000;

// A fixed month, not the render date's: the narration names Wednesday and
// Thursday for DRIVER_DAY and OPEN_DAY, which holds only in a month where the
// 9th is a Wednesday. The capture pins the page clock to NOW, so nothing reads
// the real date.
const today = new Date(Date.UTC(2026, 11, 1));
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
export const dayOf = (n: number) => new Date(monthStart.getTime() + (n - 1) * DAY);
export const NOW = zoned(dayOf(8), 9, 0);

/** The Engine 1 shift with two open seats, only one a firefighter can take. */
export const OPEN_DAY = 10;
const MY_DAYS = [7, 11];
/** An Engine 1 shift short only its driver, a seat a firefighter cannot take. */
export const DRIVER_DAY = 9;
/** A Rescue 1 shift the member checked in to without a seat. */
export const CHECKIN_DAY = 3;

type Seat = { user_id: string; user_name: string; position: string };

const ENGINE: Seat[] = [
  { user_id: 'u-smith', user_name: 'Capt. Dana Smith', position: 'officer' },
  { user_id: 'u-patel', user_name: 'Riya Patel', position: 'driver' },
  { user_id: 'u-lee', user_name: 'Jordan Lee', position: 'firefighter' },
  { user_id: 'u-ortiz', user_name: 'Sam Ortiz', position: 'firefighter' },
];
const RESCUE: Seat[] = [
  { user_id: 'u-brooks', user_name: 'Lt. Taylor Brooks', position: 'officer' },
  { user_id: 'u-kim', user_name: 'Morgan Kim', position: 'driver' },
];
/** The officer who signs in last: holds scheduling.assign, sits on no shift. */
export const OFFICER = {
  id: 'u-officer',
  first_name: 'Casey',
  last_name: 'Morgan',
  username: 'cmorgan',
  email: 'cmorgan@example.com',
};

export const ME_SEAT: Seat = { user_id: ME, user_name: 'Alex Tester', position: 'firefighter' };

const SEATS = (list: string[]) => list.map((position) => ({ position, required: true }));
const ENGINE_POSITIONS = SEATS(['officer', 'driver', 'firefighter', 'firefighter']);
const RESCUE_POSITIONS = SEATS(['officer', 'driver', 'rescue_technician', 'rescue_technician']);

function shift(n: number, unit: 'Engine 1' | 'Rescue 1', roster: Seat[]) {
  const day = dayOf(n);
  const key = dayKey(day);
  const tag = unit === 'Engine 1' ? 'e1' : 'r1';
  return {
    id: `shift-${key}-${tag}`,
    organization_id: 'org-1',
    shift_date: key,
    start_time: zoned(day, 7, 0).toISOString(),
    end_time: zoned(day, 19, 0).toISOString(),
    apparatus_unit_number: unit,
    positions: unit === 'Engine 1' ? ENGINE_POSITIONS : RESCUE_POSITIONS,
    attendee_count: roster.length,
    roster: roster.map((m, i) => ({ assignment_id: `a-${key}-${tag}-${i}`, status: 'assigned', ...m })),
    call_count: 0,
    is_finalized: false,
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

export function engineCrew(n: number): Seat[] {
  const [smith, patel, lee, ortiz] = ENGINE as [Seat, Seat, Seat, Seat];
  if (MY_DAYS.includes(n)) return [smith, patel, lee, ME_SEAT];
  if (n === OPEN_DAY) return [smith, lee];
  if (n === DRIVER_DAY) return [smith, lee, ortiz];
  return ENGINE;
}

/** Every shift in the month, as an officer who can assign sees it. */
export function allShifts() {
  const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
  const out = [];
  for (let n = 1; n <= last; n += 1) {
    out.push(shift(n, 'Engine 1', engineCrew(n)));
    out.push(shift(n, 'Rescue 1', RESCUE));
  }
  return out;
}

/** What a firefighter's calendar returns: no Rescue 1, whose seats are not theirs. */
export const memberShifts = () => allShifts().filter((s) => s.apparatus_unit_number === 'Engine 1');

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
