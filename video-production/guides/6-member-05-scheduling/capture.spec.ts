import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  ZONE,
  centre as centreOn,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Member Guide, Chapter 5 — "Scheduling, Shifts & Your Gear", on a landscape
 * tablet.
 *
 * Serves a month of Engine 1 day and night shifts in every state the board
 * colours, and remembers what the member does to it: the seat claimed, the
 * standing shift saved (which seats the member on the matching days), and the
 * offer sent. Then the member's issued gear and gear requests, and Medic 3's
 * apparatus inventory, whose counts come down as the member records use.
 *
 * The browser clock is fixed at 9 AM on the 8th of the render's month, as in
 * shorts 8H and 8I. The member holds only what the member position grants, so
 * the officer-only Swap on the inventory is shown disabled, as a member sees it.
 *
 * The calendar feed link is a private credential, so the one on screen is a
 * decoy under a .invalid host, as in 8I.
 */

const SCREEN = { width: 1180, height: 820 };
const ME = 'e2e-user-id'; // signIn's fixture user
const ME_NAME = 'Alex Tester';
const DAY = 86_400_000;
const SHOWN_ORIGIN = 'https://logbook.your-department.invalid';

const today = zoneDay(0);
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
const dayOf = (n: number) => new Date(monthStart.getTime() + (n - 1) * DAY);
const NOW = zoned(dayOf(8), 9, 0);
const daysInMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();

/** The day whose day shift is two seats short; the member claims a seat on it. */
const OPEN_DAY = 12;
/** A past day, shown closed to signups. */
const PAST_DAY = 5;
/** A night shift with no crew size set: the grey chip. */
const UNSET_DAY = 13;
/** Days the member already works. None falls on OPEN_DAY's weekday. */
const MY_DAYS = [3, 10, 15, 21, 24, 28];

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
const ME_SEAT = { user_id: ME, user_name: ME_NAME, position: 'firefighter' };
const POSITIONS = [
  { position: 'officer', required: true },
  { position: 'driver', required: true },
  { position: 'firefighter', required: true },
  { position: 'firefighter', required: true },
];

type Seat = { user_id: string; user_name: string; position: string };

/** Day shifts the member has been seated on during the capture. */
const claimedDays = new Set<number>();
let standingClaim: Record<string, unknown> | null = null;
const sent: Record<string, unknown>[] = [];

const shiftId = (n: number, night: boolean) => `shift-${dayKey(dayOf(n))}-${night ? 'n' : 'd'}`;

function shift(n: number, night: boolean, roster: Seat[], positions: unknown[] = POSITIONS) {
  const day = dayOf(n);
  const key = dayKey(day);
  const next = new Date(day.getTime() + DAY);
  return {
    id: shiftId(n, night),
    organization_id: 'org-1',
    shift_date: key,
    start_time: zoned(day, night ? 19 : 7, 0).toISOString(),
    end_time: (night ? zoned(next, 7, 0) : zoned(day, 19, 0)).toISOString(),
    apparatus_unit_number: 'Engine 1',
    apparatus_name: 'Engine 1',
    positions,
    min_staffing: null,
    attendee_count: roster.length,
    roster: roster.map((m, i) => ({ assignment_id: `a-${key}-${night ? 'n' : 'd'}-${i}`, status: 'assigned', ...m })),
    call_count: 0,
    is_finalized: false,
    status: 'scheduled',
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  };
}

function dayShift(n: number) {
  const [smith, patel, lee, ortiz] = CREW as [Seat, Seat, Seat, Seat];
  if (MY_DAYS.includes(n)) return shift(n, false, [smith, patel, ME_SEAT, ortiz]);
  let crew: Seat[] = CREW;
  if (n === OPEN_DAY || n % 9 === 4) crew = [smith, patel];
  // Each later date of the standing series has a firefighter seat open, so the
  // series has somewhere to seat the member: the server skips a full shift.
  else if (n % 5 === 1 || (n > OPEN_DAY && (n - OPEN_DAY) % 7 === 0)) crew = [smith, patel, lee];
  // A claim takes an open seat; nobody already on the crew is moved.
  if (claimedDays.has(n) && crew.length < POSITIONS.length) crew = [...crew, ME_SEAT];
  return shift(n, false, crew);
}

function nightShift(n: number) {
  if (n === UNSET_DAY) return shift(n, true, NIGHT_CREW.slice(0, 2), []);
  const crew = n % 7 === 2 ? NIGHT_CREW.slice(0, 2) : n % 4 === 3 ? NIGHT_CREW.slice(0, 3) : NIGHT_CREW;
  return shift(n, true, crew);
}

function month() {
  const shifts = [];
  for (let n = 1; n <= daysInMonth; n += 1) shifts.push(dayShift(n), nightShift(n));
  return shifts;
}

const mine = () => month().filter((s) => s.roster.some((m) => m.user_id === ME));
const upcomingMine = () => mine().filter((s) => s.start_time >= NOW.toISOString());

/** Day-of-month numbers in this month on the same weekday as OPEN_DAY, from it on. */
const seriesDays = () => {
  const days = [];
  for (let n = OPEN_DAY; n <= daysInMonth; n += 7) days.push(n);
  return days;
};

/** The dates a standing shift would cover, as the preview endpoint reports them. */
function preview(params: URLSearchParams) {
  const pattern = params.get('pattern') ?? 'weekly';
  const start = new Date(`${params.get('start_date') ?? dayKey(dayOf(OPEN_DAY))}T00:00:00Z`);
  const end = new Date(`${params.get('end_date') ?? dayKey(dayOf(OPEN_DAY))}T00:00:00Z`);
  const dates: { date: string; shift_id: string | null; status: string }[] = [];
  const nth = Math.ceil(start.getUTCDate() / 7);
  for (let d = new Date(start); d <= end;) {
    const inMonth = d.getUTCMonth() === monthStart.getUTCMonth() && d.getUTCFullYear() === monthStart.getUTCFullYear();
    const n = d.getUTCDate();
    dates.push(
      inMonth
        ? {
            date: dayKey(d),
            shift_id: shiftId(n, false),
            // As on the server, capacity is not checked until the save.
            status: claimedDays.has(n) ? 'already_yours' : 'available',
          }
        : { date: dayKey(d), shift_id: null, status: 'no_shift' }
    );
    if (pattern === 'monthly') {
      // The same weekday, nth week, of the next month.
      const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const offset = (start.getUTCDay() - first.getUTCDay() + 7) % 7;
      d = new Date(first.getTime() + (offset + (nth - 1) * 7) * DAY);
    } else {
      d = new Date(d.getTime() + (pattern === 'biweekly' ? 14 : 7) * DAY);
    }
  }
  const count = (status: string) => dates.filter((x) => x.status === status).length;
  return {
    dates,
    claimable_count: count('available'),
    conflict_count: count('conflict'),
    missing_count: count('no_shift'),
  };
}

const TRADE_CANDIDATES = [
  { user_id: 'u-kim', user_name: 'Morgan Kim', position: 'firefighter', shifts_this_month: 2, owes_trade: true },
  { user_id: 'u-reyes', user_name: 'Chris Reyes', position: 'firefighter', shifts_this_month: 3, owes_trade: false },
  { user_id: 'u-okafor', user_name: 'Ada Okafor', position: 'firefighter', shifts_this_month: 5, owes_trade: false },
];

const exchangeCandidates = () =>
  [17, 22].map((n, i) => ({
    shift_id: shiftId(n, false),
    shift_date: dayKey(dayOf(n)),
    start_time: zoned(dayOf(n), 7, 0).toISOString(),
    user_id: i === 0 ? 'u-lee' : 'u-ortiz',
    user_name: i === 0 ? 'Jordan Lee' : 'Sam Ortiz',
    position: 'firefighter',
  }));

const assignments = () =>
  upcomingMine().map((s) => ({
    id: `a-mine-${s.id}`,
    user_id: ME,
    shift_id: s.id,
    position: 'firefighter',
    status: 'confirmed',
    assignment_status: 'confirmed',
    user_name: ME_NAME,
    shift: s,
  }));

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mockScheduling(page: Page) {
  await page.route('**/api/v1/scheduling/calendar/month**', (route) => json(route, month()));
  await page.route('**/api/v1/scheduling/calendar/week**', (route) => json(route, month()));
  await page.route('**/api/v1/scheduling/my-shifts**', (route) =>
    json(route, { shifts: upcomingMine(), total: upcomingMine().length })
  );
  await page.route('**/api/v1/scheduling/my-assignments**', (route) => json(route, assignments()));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) =>
    json(
      route,
      month().filter((s) => s.start_time >= NOW.toISOString() && s.roster.length < POSITIONS.length)
    )
  );
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/shifts',
    (route) => {
      const others = month().filter(
        (s) => s.start_time >= NOW.toISOString() && !s.roster.some((m) => m.user_id === ME)
      );
      return json(route, { shifts: others.slice(0, 12), total: others.length, skip: 0, limit: 50 });
    }
  );
  // The member is cleared to ride as a firefighter, so open seats offer a claim.
  await page.route('**/api/v1/scheduling/eligibility/positions/bulk**', (route) => {
    const ids = (new URL(route.request().url()).searchParams.get('shift_ids') ?? '').split(',');
    return json(route, Object.fromEntries(ids.filter(Boolean).map((id) => [id, ['firefighter']])));
  });
  await page.route('**/api/v1/scheduling/shifts/*/signup', (route) => {
    const id = route.request().url().split('/shifts/')[1]?.split('/')[0] ?? '';
    const n = month().find((s) => s.id === id)?.shift_date;
    if (n) claimedDays.add(Number(n.slice(8, 10)));
    return json(
      route,
      { id: `a-new-${id}`, shift_id: id, user_id: ME, position: 'firefighter', status: 'assigned' },
      201
    );
  });
  await page.route('**/api/v1/scheduling/shifts/*/standing-claim**', (route) => {
    const id = route.request().url().split('/shifts/')[1]?.split('/')[0] ?? '';
    const onSeries = standingClaim && seriesDays().some((n) => shiftId(n, false) === id);
    return json(route, onSeries ? standingClaim : null);
  });
  await page.route('**/api/v1/scheduling/standing-shifts/preview**', (route) =>
    json(route, preview(new URL(route.request().url()).searchParams))
  );
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/standing-shifts',
    (route) => {
      if (route.request().method() !== 'POST') return json(route, standingClaim ? [standingClaim] : []);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const before = claimedDays.size;
      // Like the server, seat the member only where a seat is open.
      const seatable = seriesDays().filter((n) => !claimedDays.has(n) && dayShift(n).roster.length < POSITIONS.length);
      const skipped = seriesDays().length - seatable.length - seriesDays().filter((n) => claimedDays.has(n)).length;
      for (const n of seatable) claimedDays.add(n);
      standingClaim = {
        id: 'standing-1',
        organization_id: 'org-1',
        user_id: ME,
        apparatus_id: null,
        is_active: true,
        ended_at: null,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        ...body,
      };
      const claimed = claimedDays.size - before;
      return json(route, { claim: standingClaim, claimed, skipped, no_shift: 0 }, 201);
    }
  );
  await page.route('**/api/v1/scheduling/shifts/*/trade-candidates', (route) => json(route, TRADE_CANDIDATES));
  await page.route('**/api/v1/scheduling/shifts/*/exchange-candidates', (route) => json(route, exchangeCandidates()));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      const target = TRADE_CANDIDATES.find((c) => c.user_id === body.target_user_id);
      const created = {
        id: `swap-${sent.length + 1}`,
        requesting_user_id: ME,
        requesting_user_name: ME_NAME,
        target_user_name: target?.user_name ?? null,
        status: 'pending',
        created_at: NOW.toISOString(),
        ...body,
      };
      sent.push(created);
      return json(route, created, 201);
    }
    return json(route, { items: sent, total: sent.length, skip: 0, limit: 50 });
  });
  await page.route('**/api/v1/scheduling/time-off**', (route) => json(route, { items: [], total: 0 }));
  // The dashboard's hours tile reads this once a member may view scheduling.
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) => {
    const year = monthStart.getUTCFullYear();
    const m = monthStart.getUTCMonth() + 1;
    const hoursMonth = (y: number, mo: number, shifts: number) => ({
      year: y,
      month: mo,
      shifts,
      hours: shifts * 12,
      calls: shifts * 3,
      pending_shifts: 0,
      pending_hours: 0,
    });
    const months = Array.from({ length: 12 }, (_, i) => hoursMonth(year, i + 1, i + 1 < m ? 5 : i + 1 === m ? 2 : 0));
    const totals = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
    for (const x of months) {
      totals.shifts += x.shifts;
      totals.hours += x.hours;
      totals.calls += x.calls;
    }
    return json(route, {
      year,
      earliest_year: year - 2,
      timezone: ZONE,
      months,
      totals,
      all_time: { ...totals, shifts: totals.shifts + 110, hours: totals.hours + 1320, calls: totals.calls + 330 },
      current_month: months[m - 1],
      previous_month: m > 1 ? months[m - 2] : hoursMonth(year - 1, 12, 5),
    });
  });
  await page.route('**/api/v1/scheduling/calendar-feed', (route) =>
    json(route, { token: 'demo-not-a-real-link', feed_path: '/api/public/v1/calendar/demo-not-a-real-link.ics' })
  );
  await page.route('**/api/v1/scheduling/calendar-feed/rotate', (route) =>
    json(route, { token: 'demo-reset-link', feed_path: '/api/public/v1/calendar/demo-reset-link.ics' })
  );
}

const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();
const inDays = (n: number) => dayKey(new Date(zoneDay(0).getTime() + n * DAY));

async function mockGear(page: Page) {
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, {
      permanent_assignments: [
        ['Structural Turnout Coat', 'TC-0412', 'PPE'],
        ['Structural Turnout Pants', 'TP-0412', 'PPE'],
        ['Fire Helmet', 'HL-2207', 'PPE'],
        ['SCBA Face Piece', 'FP-1180', 'SCBA'],
      ].map(([name, serial, category], i) => ({
        assignment_id: `as-${i}`,
        item_id: `item-${i}`,
        item_name: name,
        serial_number: serial,
        asset_tag: null,
        condition: 'good',
        assigned_date: daysAgo(280 + i),
        category_name: category,
      })),
      active_checkouts: [
        {
          checkout_id: 'co-1',
          item_id: 'item-radio',
          item_name: 'Portable Radio',
          checked_out_at: daysAgo(6),
          expected_return_at: zoned(dayOf(20), 7, 0).toISOString(),
          is_overdue: false,
        },
      ],
      issued_items: [
        {
          issuance_id: 'is-1',
          item_id: 'item-shirt',
          item_name: 'Station T-Shirt',
          quantity_issued: 3,
          issued_at: daysAgo(150),
          size: 'l',
        },
      ],
    })
  );
  const request = (id: string, item: string, status: string, ago: number, notes: string | null, size = 'm') => ({
    id,
    requester_id: ME,
    item_name: item,
    quantity: 1,
    request_type: 'issuance',
    requested_duration: 'ongoing',
    requested_size: size,
    priority: 'normal',
    status,
    review_notes: notes,
    created_at: daysAgo(ago),
  });
  await page.route('**/api/v1/inventory/requests**', (route) =>
    json(route, {
      requests: [
        request('r-1', 'Structural Gloves', 'pending', 2, null),
        request('r-2', 'Wildland Jacket', 'denied', 9, 'Size M is backordered. Ask again in January.'),
        request('r-3', 'Station Boots', 'fulfilled', 30, null, '10'),
      ],
      total: 3,
      skip: 0,
      limit: 50,
    })
  );
  await page.route('**/api/v1/inventory/return-requests**', (route) => json(route, []));
}

const MEDIC = {
  id: 'e2e-app-m3',
  name: 'Medic 3',
  unit_number: 'M3',
  apparatus_type: 'ambulance',
  source: 'apparatus',
};
const ENGINE = { id: 'e2e-app-e1', name: 'Engine 1', unit_number: 'E1', apparatus_type: 'engine', source: 'apparatus' };

const item = (fields: { templateItemId: string; itemName: string; [field: string]: unknown }) => ({
  checkType: 'count',
  targetQuantity: null,
  quantityOnTruck: null,
  isShort: false,
  unitOfMeasure: 'each',
  deployedLots: [],
  serialNumber: null,
  lotNumber: null,
  expirationDate: null,
  daysUntilExpiration: null,
  isExpired: false,
  restockNeeded: false,
  restockNote: null,
  restockReportedAt: null,
  restockReportedByName: null,
  inventoryItemId: null,
  readyStock: 0,
  readyLots: [],
  ...fields,
});

const NALOXONE_LOTS = [
  { id: 'dl-1', lotNumber: 'NX-4471', expirationDate: inDays(9), quantity: 1, isExpired: false },
  { id: 'dl-2', lotNumber: 'NX-5120', expirationDate: inDays(410), quantity: 1, isExpired: false },
];

/** On-truck counts the member can change, by template item. */
const onTruck: Record<string, number> = { 'ti-tq': 4, 'ti-gauze': 18 };
let tourniquetReportedAt: string | null = null;

function medicInventory() {
  const tq = onTruck['ti-tq'] ?? 4;
  return {
    apparatusId: MEDIC.id,
    apparatusName: MEDIC.name,
    compartments: [
      {
        compartmentId: 'c-drug',
        compartmentName: 'Drug Bag',
        items: [
          item({
            templateItemId: 'ti-nalox',
            itemName: 'Naloxone 4 mg Nasal Spray',
            targetQuantity: 2,
            quantityOnTruck: 2,
            deployedLots: NALOXONE_LOTS,
            expirationDate: inDays(9),
            daysUntilExpiration: 9,
            inventoryItemId: 'inv-nalox',
            readyStock: 6,
            readyLots: [
              { id: 'lot-9', lotNumber: 'NX-5388', expirationDate: inDays(520), quantity: 6, isExpired: false },
            ],
          }),
          item({
            templateItemId: 'ti-glucose',
            itemName: 'Oral Glucose Gel',
            targetQuantity: 3,
            quantityOnTruck: 3,
            inventoryItemId: 'inv-glucose',
            readyStock: 12,
          }),
        ],
      },
      {
        compartmentId: 'c-trauma',
        compartmentName: 'Trauma Bag',
        items: [
          item({
            templateItemId: 'ti-tq',
            itemName: 'Tourniquet (CAT)',
            targetQuantity: 4,
            quantityOnTruck: tq,
            isShort: tq < 4,
            restockNeeded: tq < 4,
            restockReportedAt: tourniquetReportedAt,
            restockReportedByName: tq < 4 ? ME_NAME : null,
            inventoryItemId: 'inv-tq',
            readyStock: 8,
          }),
          item({
            templateItemId: 'ti-gauze',
            itemName: 'Gauze Pads 4x4',
            targetQuantity: 24,
            quantityOnTruck: onTruck['ti-gauze'] ?? 18,
            isShort: true,
            inventoryItemId: 'inv-gauze',
            readyStock: 200,
          }),
          item({
            templateItemId: 'ti-shears',
            itemName: 'Trauma Shears',
            targetQuantity: 2,
            quantityOnTruck: 2,
          }),
        ],
      },
    ],
  };
}

async function mockApparatusInventory(page: Page) {
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, { options: [ENGINE, MEDIC], source: 'apparatus' })
  );
  await page.route('**/api/v1/equipment-checks/apparatus/*/inventory**', (route) => {
    const id = route.request().url().split('/apparatus/')[1]?.split('/')[0];
    if (id === MEDIC.id) return json(route, medicInventory());
    return json(route, { apparatusId: ENGINE.id, apparatusName: ENGINE.name, compartments: [] });
  });
  await page.route('**/api/v1/equipment-checks/items/*/used', (route) => {
    const id = route.request().url().split('/items/')[1]?.split('/')[0] ?? '';
    const body = (route.request().postDataJSON() ?? {}) as { quantity_used?: number };
    onTruck[id] = Math.max((onTruck[id] ?? 0) - (body.quantity_used ?? 1), 0);
    if (id === 'ti-tq') tourniquetReportedAt = NOW.toISOString();
    return json(route, { templateItemId: id, restockNeeded: true, quantityOnTruck: onTruck[id] }, 201);
  });
  await page.route('**/api/v1/equipment-checks/items/*/deployed-lots', (route) =>
    json(route, {
      templateItemId: 'ti-nalox',
      itemName: 'Naloxone 4 mg Nasal Spray',
      targetQuantity: 2,
      quantityOnTruck: 2,
      isShort: false,
      unitOfMeasure: 'each',
      lots: NALOXONE_LOTS,
    })
  );
}

/** Shows the calendar feed link under SHOWN_ORIGIN, as in short 8I. */
async function decoyFeedOrigin(page: Page) {
  await page.addInitScript((shown) => {
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (!native?.set || !native.get) return;
    const { get, set } = native;
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      configurable: true,
      get() {
        return get.call(this);
      },
      set(v: unknown) {
        const value =
          typeof v === 'string' && this.getAttribute('aria-label') === 'Calendar subscription URL'
            ? v.replace(window.location.origin, shown)
            : v;
        set.call(this, value);
      },
    });
  }, SHOWN_ORIGIN);
}

/** Scroll a target to the middle of the screen, failing fast when it is missing. */
async function centre(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ timeout: 8000 });
  await centreOn(page, target);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-05-scheduling', async ({ page }) => {
  // A chapter runs minutes, not the config's two-minute allowance for a short.
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await decoyFeedOrigin(page);
  // What the member position grants for scheduling and the truck's inventory.
  await signIn(page, {
    permissions: ['scheduling.view', 'inventory.view', 'inventory.check_view', 'inventory.check_submit'],
  });
  await mockScheduling(page);
  await mockGear(page);
  await mockApparatusInventory(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const grid = main.getByRole('grid', { name: 'Month calendar' });
  const cell = (n: number) => grid.getByRole('gridcell', { name: new RegExp(`^${n} `) });
  const dialog = page.getByRole('dialog');
  const navItem = async (parent: string, child: string) => {
    const target = nav.getByRole('button', { name: child, exact: true });
    if (!(await target.isVisible())) await tap(page, nav.getByRole('button', { name: parent, exact: true }));
    await tap(page, target);
  };
  const toTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(600);
  };
  const openDay = async (n: number) => {
    await centre(page, grid);
    await tap(page, cell(n));
    await page.waitForTimeout(600);
  };

  await recordShots(page, '6-member-05-scheduling', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(500);
      await tap(page, nav.getByRole('button', { name: 'Shift Scheduling', exact: true }));
      await page.waitForURL('**/scheduling**');
      await settle(page);
      await tap(page, main.getByRole('tab', { name: 'Month', exact: true }));
      await grid.waitFor();
      await settle(page);
    });
    await shot('colours', async () => {
      await centre(page, grid);
    });
    await shot('grey', async () => {
      await centre(page, cell(UNSET_DAY));
    });
    await shot('day', async () => {
      await openDay(OPEN_DAY);
      await centre(
        page,
        main.getByRole('button', { name: 'Take a seat on this shift' }).locator('visible=true').first()
      );
    });
    await shot('claim', async () => {
      await tap(page, main.getByRole('button', { name: 'Take a seat on this shift' }).locator('visible=true').first());
      await page.getByText('Seat claimed.').first().waitFor();
      await settle(page);
      await centre(page, main.getByText("You're on it").locator('visible=true').last());
    });
    await shot('closed', async () => {
      await openDay(PAST_DAY);
      await centre(page, main.getByText('Closed to signups').locator('visible=true').first());
    });
    await shot('standing', async () => {
      await openDay(OPEN_DAY);
      const make = main
        .getByRole('button', { name: /^Make this every \w+ day/ })
        .locator('visible=true')
        .first();
      const heading = dialog.getByRole('heading', { name: 'Add a standing shift' });
      // The panel can still be settling after the day changes, and a tap goes to
      // coordinates, so tap again if the first one landed beside the button.
      for (let attempt = 0; attempt < 3 && !(await heading.isVisible()); attempt += 1) {
        await centre(page, make);
        await tap(page, make);
        await heading.waitFor({ timeout: 3000 }).catch(() => undefined);
      }
      await heading.waitFor({ timeout: 1000 });
      await page.waitForTimeout(500);
    });
    await shot('pattern', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Every other week', exact: true }));
      await page.waitForTimeout(1000);
      await tap(page, dialog.getByRole('button', { name: 'Once a month', exact: true }));
      await page.waitForTimeout(1000);
      await tap(page, dialog.getByRole('button', { name: 'Every week', exact: true }));
      await page.waitForTimeout(500);
    });
    await shot('horizon', async () => {
      await centre(page, dialog.getByLabel('Last date this standing shift covers'));
      await page.waitForTimeout(600);
      await centre(page, dialog.getByText(/^through /).first());
    });
    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: /^Add \d+ shifts?$/ }));
      await page
        .getByText(/Standing shift saved/)
        .first()
        .waitFor();
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await centre(page, grid);
    });
    await shot('giveone', async () => {
      const second = seriesDays()[1] ?? OPEN_DAY + 7;
      await page
        .getByText(/Standing shift saved/)
        .first()
        .waitFor({ state: 'hidden', timeout: 10_000 });
      await openDay(second);
      const giveUp = main.getByRole('button', { name: 'Give up this shift' }).locator('visible=true').first();
      await centre(page, giveUp);
      if (process.env.VIDEO_DEBUG) {
        console.log(
          'COVER',
          await giveUp.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return hit ? `${hit.tagName}.${hit.className} ${hit.textContent?.slice(0, 60)}` : 'none';
          })
        );
      }
      await tap(page, giveUp);
      await dialog.waitFor();
      // The series question is asked on the release step, and only when there is a series.
      await tap(page, dialog.getByRole('button', { name: 'Continue' }));
      await centre(page, dialog.getByText('Also remove me from the rest of this standing series'));
      await page.waitForTimeout(400);
    });
    await shot('specific', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Back', exact: true }));
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: /Offer it to someone specific/ }));
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Continue' }));
      await dialog.getByText('Morgan Kim').waitFor();
      await page.waitForTimeout(400);
    });
    await shot('send', async () => {
      await tap(page, dialog.getByRole('button', { name: /Morgan Kim/ }));
      await page.waitForTimeout(400);
      await tap(page, dialog.getByRole('button', { name: /Send offer to Morgan Kim/ }));
      await dialog.getByRole('button', { name: 'Done' }).waitFor();
      await page.waitForTimeout(300);
    });
    await shot('pending', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Done' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await centre(
        page,
        main
          .getByRole('button', { name: /Withdraw the offer/ })
          .locator('visible=true')
          .first()
      );
    });
    await shot('swap', async () => {
      await toTop();
      await tap(page, page.getByRole('link', { name: 'My Shifts', exact: true }).locator('visible=true').first());
      await settle(page);
      const swap = main
        .getByRole('button', { name: /^Swap shift on/ })
        .locator('visible=true')
        .first();
      await centre(page, swap);
      await tap(page, swap);
      await page.getByRole('heading', { name: 'Request Shift Swap' }).waitFor();
    });
    await shot('exchange', async () => {
      await tap(page, page.getByRole('button', { name: /Exchange With a Member/ }));
      await page.getByLabel('Exchange With').waitFor();
      await page.waitForTimeout(1200);
      await tap(page, page.getByRole('button', { name: /^Open Swap/ }));
      await page.waitForTimeout(600);
      await tap(page, page.getByRole('button', { name: /Exchange With a Member/ }));
      await page.waitForTimeout(300);
    });
    await shot('submit', async () => {
      await tap(page, page.getByRole('button', { name: 'Submit Request' }));
      await page.getByRole('heading', { name: 'Request Shift Swap' }).waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('subscribe', async () => {
      await toTop();
      await tap(page, main.getByRole('button', { name: /Subscribe to my shifts/ }));
      const link = main.getByLabel('Calendar subscription URL');
      await link.waitFor();
      await centre(page, link);
      await tap(page, main.getByRole('button', { name: 'Copy calendar link' }));
      await page.waitForTimeout(400);
    });
    await shot('private', async () => {
      await centre(page, main.getByRole('button', { name: /Reset link/ }));
    });
    await shot('gear', async () => {
      await navItem('Operations', 'My Issued Gear');
      await page.waitForURL('**/inventory/my-equipment');
      await settle(page);
      await centre(page, main.getByText('Structural Turnout Coat').locator('visible=true').first());
    });
    await shot('requests', async () => {
      await toTop();
      await centre(page, main.getByRole('group', { name: 'Pending requests' }));
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: 'My Requests', exact: true }));
      await page.waitForTimeout(500);
      await centre(
        page,
        main
          .getByText(/Quartermaster:/)
          .locator('visible=true')
          .first()
      );
    });
    await shot('checklists', async () => {
      await navItem('Operations', 'My Checklists');
      await page.waitForURL('**/inventory/checklists/my');
      await settle(page);
      await tap(page, main.getByRole('link', { name: 'Apparatus Inventory' }).locator('visible=true').first());
      await page.waitForURL('**/apparatus-inventory**');
      await settle(page);
    });
    await shot('rig', async () => {
      await page.locator('#apparatus-select').selectOption(MEDIC.id);
      await main.getByRole('heading', { name: 'Drug Bag' }).waitFor();
      await settle(page);
    });
    await shot('short', async () => {
      await centre(page, main.getByText('Gauze Pads 4x4').locator('visible=true').first());
    });
    await shot('minus', async () => {
      const minus = main.getByRole('button', { name: 'Record one Tourniquet (CAT) used' });
      await centre(page, minus);
      await tap(page, minus);
      await page.waitForTimeout(1200);
      await tap(page, minus);
      await page.waitForTimeout(1200);
    });
    await shot('restock', async () => {
      await centre(
        page,
        main
          .getByText(new RegExp(`Reported by ${ME_NAME}`))
          .locator('visible=true')
          .first()
      );
    });
    await shot('lots', async () => {
      const lots = main.getByRole('button', { name: /2 lots/ });
      await centre(page, lots);
      await tap(page, lots);
      await page.getByText(/Soonest to expire first/).waitFor();
      await page.waitForTimeout(500);
    });
    await shot('swapstock', async () => {
      await tap(page, page.getByRole('button', { name: 'Close' }).last());
      await page.waitForTimeout(400);
      await centre(page, main.getByRole('button', { name: 'Swap', exact: true }).locator('visible=true').first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
