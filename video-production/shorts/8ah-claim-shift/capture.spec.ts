import { test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8AH — "Claim a Shift in One Tap".
 *
 * The month 8H serves (Engine 1 day and night shifts in every staffing state,
 * the member on a few) plus a daytime Utility 1 detail on some days that names
 * no positions and no minimum staffing, so it is the board's grey "crew size
 * not set" state for real rather than a restyled shift. Signing up is mocked
 * and kept in memory, so the board's refresh after the claim shows the member
 * in the seat. The clock is fixed at 9 AM on the 8th, as in 8H.
 */

const ME = 'e2e-user-id'; // signIn's fixture user
const DAY = 86_400_000;

const today = zoneDay(0);
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
const dayOf = (n: number) => new Date(monthStart.getTime() + (n - 1) * DAY);
const NOW = zoned(dayOf(8), 9, 0);
const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();

/** The day shown open in the crew panel: two seats short on the day shift. */
const OPEN_DAY = 12;
const MY_DAYS = [3, 10, 15, 19, 24, 28];
/** Days carrying the unsized Utility 1 detail; the 9th, in the week the phone opens on, is tapped. */
const UTILITY_DAYS = [6, 9, 13, 20, 27];
const GREY_DAY = 9;

const CREW = [
  { user_id: 'u-smith', user_name: 'Capt. Dana Smith', position: 'officer' },
  { user_id: 'u-patel', user_name: 'Riya Patel', position: 'driver' },
  { user_id: 'u-lee', user_name: 'Jordan Lee', position: 'firefighter' },
  { user_id: 'u-ortiz', user_name: 'Sam Ortiz', position: 'firefighter' },
];
const NIGHT_CREW = [
  { user_id: 'u-brooks', user_name: 'Lt. Taylor Brooks', position: 'officer' },
  { user_id: 'u-kim', user_name: 'Morgan Kim', position: 'driver' },
  { user_id: 'u-reyes', user_name: 'Chris Reyes', position: 'firefighter' },
  { user_id: 'u-okafor', user_name: 'Ada Okafor', position: 'firefighter' },
];
const ME_SEAT = { user_id: ME, user_name: 'Alex Tester', position: 'firefighter' };

const POSITIONS = [
  { position: 'officer', required: true },
  { position: 'driver', required: true },
  { position: 'firefighter', required: true },
  { position: 'firefighter', required: true },
];

type Seat = { user_id: string; user_name: string; position: string };

const claimed = new Set<string>();

function shift(day: Date, night: boolean, roster: Seat[]) {
  const key = dayKey(day);
  const next = new Date(day.getTime() + DAY);
  return {
    id: `shift-${key}-${night ? 'n' : 'd'}`,
    organization_id: 'org-1',
    shift_date: key,
    start_time: zoned(day, night ? 19 : 7, 0).toISOString(),
    end_time: (night ? zoned(next, 7, 0) : zoned(day, 19, 0)).toISOString(),
    apparatus_unit_number: 'Engine 1',
    positions: POSITIONS,
    attendee_count: roster.length,
    roster: roster.map((m, i) => ({ assignment_id: `a-${key}-${night ? 'n' : 'd'}-${i}`, status: 'assigned', ...m })),
    call_count: 0,
    is_finalized: false,
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

/** A detail that never said how many it wants: no positions, no minimum. */
function utility(day: Date) {
  const key = dayKey(day);
  return {
    id: `shift-${key}-u`,
    organization_id: 'org-1',
    shift_date: key,
    start_time: zoned(day, 9, 0).toISOString(),
    end_time: zoned(day, 15, 0).toISOString(),
    apparatus_unit_number: 'Utility 1',
    positions: [],
    min_staffing: null,
    attendee_count: 2,
    roster: [
      {
        assignment_id: `a-${key}-u-0`,
        status: 'assigned',
        user_id: 'u-nguyen',
        user_name: 'Pat Nguyen',
        position: 'firefighter',
      },
      {
        assignment_id: `a-${key}-u-1`,
        status: 'assigned',
        user_id: 'u-hale',
        user_name: 'Robin Hale',
        position: 'firefighter',
      },
    ],
    call_count: 0,
    is_finalized: false,
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

/**
 * Most shifts full; a scatter one seat short (amber) and a few two short
 * (red), so every colour in the legend appears in the month.
 */
function month() {
  const shifts = [];
  for (let n = 1; n <= daysInMonth; n += 1) {
    const day = dayOf(n);
    const [smith, patel, lee, ortiz] = CREW as [Seat, Seat, Seat, Seat];
    let dayCrew: Seat[] = CREW;
    if (MY_DAYS.includes(n)) dayCrew = [smith, patel, ME_SEAT, ortiz];
    else if (n === OPEN_DAY || n % 9 === 4) dayCrew = [smith, patel];
    else if (n % 5 === 1) dayCrew = [smith, patel, lee];
    const nightCrew = n % 7 === 2 ? NIGHT_CREW.slice(0, 2) : n % 4 === 3 ? NIGHT_CREW.slice(0, 3) : NIGHT_CREW;
    const dayShift = shift(day, false, dayCrew);
    if (claimed.has(dayShift.id)) {
      dayShift.roster.push({ assignment_id: `a-${dayShift.id}-me`, status: 'assigned', ...ME_SEAT });
      dayShift.attendee_count += 1;
    }
    shifts.push(dayShift, shift(day, true, nightCrew));
    if (UTILITY_DAYS.includes(n)) shifts.push(utility(day));
  }
  return shifts;
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mockScheduling(page: Page) {
  await page.route('**/api/v1/scheduling/calendar/month**', (route) => json(route, month()));
  await page.route('**/api/v1/scheduling/calendar/week**', (route) => json(route, month()));
  const upcoming = () => month().filter((s) => s.start_time >= NOW.toISOString());
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => {
    const mine = upcoming().filter((s) => s.roster.some((m) => m.user_id === ME));
    return json(route, { shifts: mine, total: mine.length });
  });
  await page.route('**/api/v1/scheduling/shifts/open**', (route) =>
    json(
      route,
      upcoming().filter((s) => s.positions.length > 0 && s.roster.length < s.positions.length)
    )
  );
  // The member is cleared to ride as a firefighter, so open seats offer a signup.
  await page.route('**/api/v1/scheduling/eligibility/positions/bulk**', (route) => {
    const ids = (new URL(route.request().url()).searchParams.get('shift_ids') ?? '').split(',');
    return json(route, Object.fromEntries(ids.filter(Boolean).map((id) => [id, ['firefighter']])));
  });
  await page.route('**/api/v1/scheduling/shifts/*/standing-claim**', (route) => json(route, null));
  await page.route('**/api/v1/scheduling/shifts/*/signup', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    claimed.add(id);
    return json(route, { id: `a-${id}-me`, shift_id: id, user_id: ME, position: 'firefighter', status: 'assigned' });
  });
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ah-claim-shift', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page);
  await mockScheduling(page);
  await page.goto('/scheduling');
  await settle(page);

  const grid = page.getByRole('grid', { name: /compact/ });
  const main = page.getByRole('main');
  const filter = (name: string) =>
    main.getByRole('group', { name: 'Calendar filter' }).getByRole('button', { name, exact: true });
  const day = (n: number) => grid.getByRole('gridcell', { name: new RegExp(`^${n} `) });

  await recordShots(page, '8ah-claim-shift', async (shot) => {
    await shot('hook', async () => {
      await centre(page, grid);
    });
    await shot('colours', async () => {
      await centre(page, main.getByText('2+ seats open').first());
    });
    await shot('grey', async () => {
      await centre(page, grid);
      await tap(page, day(GREY_DAY));
      await page.waitForTimeout(700);
      // The badge, not the legend entry of the same words.
      await centre(page, main.getByText(/on the crew · size not set/).first());
    });
    await shot('day', async () => {
      await centre(page, grid);
      await tap(page, day(OPEN_DAY));
      await page.waitForTimeout(700);
      await centre(page, main.getByText('2 of 4 seats open').first());
    });
    await shot('button', async () => {
      await centre(page, main.getByRole('button', { name: 'Take a seat on this shift' }).first());
    });
    await shot('claim', async () => {
      await tap(page, main.getByRole('button', { name: 'Take a seat on this shift' }).first());
      await page.getByText('You’re on the roster').locator('visible=true').first().waitFor();
      await page.waitForTimeout(600);
    });
    await shot('outro', async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      const needs = filter('Needs staffing');
      // A tap made while the sheet closes can land beside its target; tap
      // again until the filter reports pressed.
      for (let attempt = 0; attempt < 3 && (await needs.getAttribute('aria-pressed')) !== 'true'; attempt += 1) {
        await tap(page, needs);
        await page.waitForTimeout(700);
      }
      if ((await needs.getAttribute('aria-pressed')) !== 'true') throw new Error('Needs staffing never pressed');
      await centre(page, grid);
    });
  });
});
