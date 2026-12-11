import { test, type Locator, type Page, type Route } from '@playwright/test';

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
 * Short 8AI — "Every Tuesday Night, Once".
 *
 * The month 8AH serves, clock fixed at 9 AM on the 8th. The first Tuesday
 * night after it has one seat open; the member takes it, and the
 * confirmation's "Make this a standing shift" opens the series form seeded
 * from that shift. Every other week is tried (the preview counts from that
 * Tuesday, not from today), then every week through the end of the third
 * month. The preview is computed as the server's is: Tuesdays on the
 * published schedule are claimable, later ones are "not on the schedule yet".
 * Saving claims the month's remaining Tuesday nights (asserted). Then the
 * member gives up the second Tuesday with the series box left unticked, and
 * the third is still theirs.
 */

const ME = 'e2e-user-id'; // signIn's fixture user
const DAY = 86_400_000;

const today = zoneDay(0);
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
const dayOf = (n: number) => new Date(monthStart.getTime() + (n - 1) * DAY);
const NOW = zoned(dayOf(8), 9, 0);
const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();

/** The first Tuesday after the 8th, and the two after it — all inside the month. */
const T1 = [9, 10, 11, 12, 13, 14, 15].find((n) => dayOf(n).getUTCDay() === 2) ?? 15;
const T2 = T1 + 7;
const T3 = T1 + 14;
const TUESDAYS = [T1, T2, T3];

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
let series: Record<string, unknown> | null = null;
let released: string | null = null;

const nightId = (n: number) => `shift-${dayKey(dayOf(n))}-n`;

function shift(day: Date, night: boolean, roster: Seat[]) {
  const key = dayKey(day);
  const next = new Date(day.getTime() + DAY);
  const id = `shift-${key}-${night ? 'n' : 'd'}`;
  const seats = claimed.has(id) ? [...roster, ME_SEAT] : roster;
  return {
    id,
    organization_id: 'org-1',
    shift_date: key,
    start_time: zoned(day, night ? 19 : 7, 0).toISOString(),
    end_time: (night ? zoned(next, 7, 0) : zoned(day, 19, 0)).toISOString(),
    apparatus_id: 'app-e1',
    apparatus_unit_number: 'Engine 1',
    positions: POSITIONS,
    attendee_count: seats.length,
    roster: seats.map((m, i) => ({ assignment_id: `a-${id}-${i}`, status: 'assigned', ...m })),
    call_count: 0,
    is_finalized: false,
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

/** Full crews, except a firefighter's seat open on each Tuesday night from the 9th. */
function month() {
  const shifts = [];
  for (let n = 1; n <= daysInMonth; n += 1) {
    const day = dayOf(n);
    const night = TUESDAYS.includes(n) ? NIGHT_CREW.slice(0, 3) : NIGHT_CREW;
    shifts.push(shift(day, false, CREW), shift(day, true, night));
  }
  return shifts;
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Every matching date from the start to the end, as the preview endpoint
 * lists them: a fortnight counts from the first matching day on or after the
 * start, and a date past the published month has no shift yet.
 */
function seriesDates(pattern: string, weekday: number, start: string, end: string) {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  const ordinal = Math.ceil(d.getUTCDate() / 7);
  while (dayKey(d) <= end) {
    out.push(dayKey(d));
    if (pattern === 'monthly') {
      const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      while (m.getUTCDay() !== weekday) m.setUTCDate(m.getUTCDate() + 1);
      m.setUTCDate(m.getUTCDate() + (ordinal - 1) * 7);
      d.setTime(m.getTime());
    } else d.setUTCDate(d.getUTCDate() + (pattern === 'biweekly' ? 14 : 7));
  }
  return out;
}

function preview(params: URLSearchParams) {
  const shifts = new Map(month().map((s) => [s.id, s]));
  const dates = seriesDates(
    params.get('pattern') ?? 'weekly',
    Number(params.get('weekday')),
    params.get('start_date') ?? '',
    params.get('end_date') ?? ''
  ).map((date) => {
    const found = shifts.get(`shift-${date}-${params.get('period') === 'night' ? 'n' : 'd'}`);
    if (!found) return { date, shift_id: null, status: 'no_shift' };
    const mine = found.roster.some((m) => m.user_id === ME);
    return { date, shift_id: found.id, status: mine ? 'already_yours' : 'available' };
  });
  return {
    dates,
    claimable_count: dates.filter((d) => d.status === 'available').length,
    conflict_count: 0,
    missing_count: dates.filter((d) => d.status === 'no_shift').length,
  };
}

const claim = () => ({
  id: 'standing-1',
  organization_id: 'org-1',
  user_id: ME,
  is_active: true,
  ended_at: null,
  created_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
  apparatus_id: 'app-e1',
  ...series,
});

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
      upcoming().filter((s) => s.roster.length < s.positions.length)
    )
  );
  await page.route('**/api/v1/scheduling/eligibility/positions/bulk**', (route) => {
    const ids = (new URL(route.request().url()).searchParams.get('shift_ids') ?? '').split(',');
    return json(route, Object.fromEntries(ids.filter(Boolean).map((id) => [id, ['firefighter']])));
  });
  await page.route('**/api/v1/scheduling/shifts/*/standing-claim**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const inSeries = series !== null && TUESDAYS.map(nightId).includes(id);
    return json(route, inSeries ? claim() : null);
  });
  await page.route('**/api/v1/scheduling/shifts/*/signup', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    if (route.request().method() === 'DELETE') {
      claimed.delete(id);
      released = id;
      return route.fulfill({ status: 204 });
    }
    claimed.add(id);
    return json(route, { id: `a-${id}-me`, shift_id: id, user_id: ME, position: 'firefighter', status: 'assigned' });
  });
  await page.route('**/api/v1/scheduling/standing-shifts/preview**', (route) =>
    json(route, preview(new URL(route.request().url()).searchParams))
  );
  await page.route('**/api/v1/scheduling/standing-shifts', (route) => {
    if (route.request().method() !== 'POST') return json(route, series ? [claim()] : []);
    series = route.request().postDataJSON() as Record<string, unknown>;
    const p = new URLSearchParams(Object.entries(series).map(([k, v]) => [k, String(v)]));
    const result = preview(p);
    const taken = result.dates.filter((d) => d.status === 'available');
    for (const d of taken) if (d.shift_id) claimed.add(d.shift_id);
    return json(route, { claim: claim(), claimed: taken.length, skipped: 0, no_shift: result.missing_count });
  });
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ai-standing-shift', async ({ page }) => {
  test.setTimeout(240_000);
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
  const day = (n: number) => grid.getByRole('gridcell', { name: new RegExp(`^${n} `) });
  // The phone's compact grid holds one week; step forward to the one holding n.
  const showDay = async (n: number) => {
    for (let i = 0; i < 4 && !(await day(n).isVisible()); i += 1) {
      await tap(page, main.getByRole('button', { name: 'Next week' }));
      await page.waitForTimeout(600);
    }
    await centre(page, grid);
    await tap(page, day(n));
    await page.waitForTimeout(700);
  };
  const dialog = page.getByRole('dialog', { name: 'Add a standing shift' });
  const lastDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 3, 0));

  await recordShots(page, '8ai-standing-shift', async (shot) => {
    await shot('hook', async () => {
      await showDay(T1);
      const take = seen(main.getByRole('button', { name: 'Take a seat on this shift' }));
      await centre(page, take);
      await tap(page, take);
      await seen(page.getByText('You’re on the roster')).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('standing', async () => {
      const make = seen(page.getByRole('button', { name: 'Make this a standing shift' }));
      await centre(page, make);
      await tap(page, make);
      await dialog.waitFor();
      await seen(dialog.getByText(/will be claimed now|not on the schedule yet/)).waitFor();
      await page.waitForTimeout(1200);
      const end = dialog.getByLabel('Last date this standing shift covers');
      await centre(page, end);
      await tap(page, end);
      await end.fill(dayKey(lastDay));
      await page.waitForTimeout(1500);
    });
    await shot('fortnight', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Every other week' }));
      await page.waitForTimeout(800);
      await centre(page, dialog.getByText(/Every other week · Tuesday · Night/));
      await page.waitForTimeout(2000);
      await tap(page, dialog.getByRole('button', { name: 'Every week' }));
      await page.waitForTimeout(1200);
    });
    await shot('save', async () => {
      const coverage = seen(dialog.getByText(/not on the schedule yet/));
      await centre(page, coverage);
      await page.waitForTimeout(2200);
      await tap(page, dialog.getByRole('button', { name: /^Add \d+ shifts?$/ }));
      await seen(page.getByText(/Standing shift saved/)).waitFor();
      if (!claimed.has(nightId(T2)) || !claimed.has(nightId(T3)))
        throw new Error('the series did not claim the Tuesdays');
      await page.waitForTimeout(1500);
    });
    await shot('give-up', async () => {
      const back = page.getByRole('button', { name: 'Back to the day' });
      if (await back.isVisible()) await tap(page, back);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      await showDay(T2);
      const giveUp = seen(main.getByRole('button', { name: /Give up this shift/ }));
      await centre(page, giveUp);
      await tap(page, giveUp);
      const modal = page.getByRole('dialog', { name: /Give up this shift/ });
      await tap(page, modal.getByRole('button', { name: 'Continue' }));
      const box = modal.getByRole('checkbox', { name: /Also remove me from the rest of this standing series/ });
      await box.waitFor();
      await centre(page, box);
      await page.waitForTimeout(2200);
      await tap(page, modal.getByRole('button', { name: /^Release/ }));
      await seen(page.getByRole('dialog', { name: 'All set' })).waitFor();
      if (released !== nightId(T2)) throw new Error('the second Tuesday was not released');
      await page.waitForTimeout(800);
      await tap(page, page.getByRole('button', { name: 'Done' }));
    });
    await shot('kept', async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      await showDay(T3);
      await centre(page, seen(main.getByRole('button', { name: /Give up this shift/ })));
      await page.waitForTimeout(2200);
    });
  });
});
