import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8ID — "Adding a Fundraising Event", on a phone.
 *
 * Grants & Fundraising › Events (FundraisingEventsPage.tsx) starts empty. Add
 * Event opens "Add fundraising event" (FundraisingEventDialog.tsx): Name
 * Pancake Breakfast, Type Other (the types are Dinner, Gala, Auction, Raffle,
 * Golf outing, Walkathon and Other), Date and time the coming Saturday at
 * 7:30 AM, Location, Campaign Rescue Tools Fund, Revenue goal 3000. Add event
 * sends POST /grants/fundraising-events, asserted exactly; the card reads
 * Planning, Goal $3,000.00, Raised $0.00. Edit then shows the Results section:
 * Status Completed, Attendance 214, Money raised 4150, Expenses 620. Save
 * event sends PUT /grants/fundraising-events/{id}, asserted exactly: every
 * field the form owns, and the three results because each was changed. The
 * card then reads Raised $4,150.00, Expenses $620.00, Net $3,530.00. Those two
 * are the only writes.
 *
 * The stand-in server applies FundraisingEventCreate / FundraisingEventUpdate
 * (name 1–255, the type and status lists, amounts from zero to their caps, an
 * http or https registration link), _validate_fundraising_event_fks (a
 * campaign of this department), the model's server defaults (planning,
 * nothing raised, no expenses, no attendees) and apply_updates. The campaign
 * list is served unchanged after the save: FundraisingService recomputes a
 * campaign's current_amount from its completed donations only, and nothing
 * writes an event's money raised into it.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const CAMPAIGN_ID = '00000000-0000-4000-8000-000000000021';
const OTHER_CAMPAIGN_ID = '00000000-0000-4000-8000-000000000022';
const EVENT_ID = '00000000-0000-4000-8000-000000000041';
const CAMPAIGN_NAME = 'Rescue Tools Fund';
const EVENT_NAME = 'Pancake Breakfast';
const LOCATION = 'Station 2 apparatus bay';

/** schemas/grant.py: MAX_GIFT_AMOUNT caps a ticket price, MAX_AMOUNT a goal or result. */
const MAX_GIFT_AMOUNT = 1_000_000;
const MAX_AMOUNT = 100_000_000;
const INT32_MAX = 2 ** 31 - 1;
const EVENT_TYPES = ['dinner', 'gala', 'auction', 'raffle', 'golf_outing', 'walkathon', 'other'];
const EVENT_STATUSES = ['planning', 'open', 'sold_out', 'completed', 'cancelled'];

function fixtures() {
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  const today = zoneDay(0);
  // The coming Saturday, at least three days out.
  let ahead = (6 - today.getUTCDay() + 7) % 7;
  if (ahead < 3) ahead += 7;
  const eventDay = zoneDay(ahead);
  const campaign = (id: string, name: string, description: string, goalAmount: number, currentAmount: number) => ({
    id,
    organizationId: ORG,
    name,
    description,
    campaignType: 'equipment',
    goalAmount,
    currentAmount,
    startDate: dayKey(zoneDay(-120)),
    endDate: null,
    status: 'active',
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    publicDonorDisplay: 'none',
    publicPageUrl: null,
    publicSlug: name.toLowerCase().replace(/ /g, '-'),
    heroImageUrl: null,
    thankYouMessage: null,
    allowAnonymous: true,
    minimumDonation: null,
    suggestedAmounts: null,
    isRestricted: false,
    restrictionPurpose: null,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  });
  return {
    today,
    eventDay,
    eventAt: zoned(eventDay, 7, 30),
    now: zoned(today, 10, 0),
    campaigns: [
      campaign(OTHER_CAMPAIGN_ID, 'Station Roof Repair', 'A new roof for Station 2.', 18000, 6250),
      campaign(CAMPAIGN_ID, CAMPAIGN_NAME, 'Hydraulic spreaders and cutters for Rescue 1.', 24000, 9400),
    ],
  };
}

type Fixtures = ReturnType<typeof fixtures>;
type Row = Record<string, unknown>;

const state = {
  events: [] as Row[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** A Numeric(12, 2) column as the response serializes it, or null. */
const money = (v: unknown) => (v === null || v === undefined ? null : Number(v).toFixed(2));

/** The schema checks a write must pass; the 422 the backend would answer, or null. */
function refuse(body: Row, creating: boolean): { loc: string; msg: string } | null {
  const has = (k: string) => k in body && body[k] !== null && body[k] !== undefined;
  if (creating || 'name' in body) {
    const name = body.name;
    if (typeof name !== 'string' || name.length < 1 || name.length > 255) return { loc: 'name', msg: 'Invalid name' };
  }
  if (creating && !has('eventType')) return { loc: 'eventType', msg: 'Field required' };
  if (has('eventType') && !EVENT_TYPES.includes(String(body.eventType)))
    return { loc: 'eventType', msg: 'Invalid type' };
  if (creating && !has('eventDate')) return { loc: 'eventDate', msg: 'Field required' };
  if (has('status') && !EVENT_STATUSES.includes(String(body.status))) return { loc: 'status', msg: 'Invalid status' };
  if (has('location') && String(body.location).length > 300) return { loc: 'location', msg: 'Too long' };
  const amount = (k: string, cap: number) => {
    if (!has(k)) return true;
    const n = Number(body[k]);
    return Number.isFinite(n) && n >= 0 && n <= cap;
  };
  if (!amount('ticketPrice', MAX_GIFT_AMOUNT)) return { loc: 'ticketPrice', msg: 'Invalid amount' };
  for (const k of ['revenueGoal', 'actualRevenue', 'expenses']) {
    if (!amount(k, MAX_AMOUNT)) return { loc: k, msg: 'Invalid amount' };
  }
  for (const k of ['maxAttendees', 'currentAttendees']) {
    if (has(k) && !(Number.isInteger(body[k]) && Number(body[k]) >= 0 && Number(body[k]) <= INT32_MAX)) {
      return { loc: k, msg: 'Invalid number' };
    }
  }
  if (has('registrationUrl') && !/^https?:\/\//i.test(String(body.registrationUrl))) {
    return { loc: 'registrationUrl', msg: 'Must start with http:// or https://' };
  }
  return null;
}

async function mock(page: Page, f: Fixtures) {
  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/campaigns' && method === 'GET') return json(route, f.campaigns);
    if (path === '/public-names/waiting' && method === 'GET') return json(route, []);
    if (path === '/fundraising-events' && method === 'GET') {
      const status = url.searchParams.get('status');
      return json(
        route,
        state.events.filter((e) => !status || e.status === status)
      );
    }
    if (path === '/fundraising-events' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuse(body, true);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      if (body.campaignId && !f.campaigns.some((c) => c.id === body.campaignId)) {
        return json(route, { detail: 'Campaign not found' }, 400);
      }
      const stamp = f.now.toISOString();
      const event: Row = {
        id: EVENT_ID,
        organizationId: ORG,
        campaignId: body.campaignId ?? null,
        eventId: null,
        name: body.name,
        description: body.description ?? null,
        eventType: body.eventType,
        eventDate: body.eventDate,
        location: body.location ?? null,
        ticketPrice: money(body.ticketPrice),
        maxAttendees: body.maxAttendees ?? null,
        revenueGoal: money(body.revenueGoal),
        registrationUrl: body.registrationUrl ?? null,
        sponsors: null,
        notes: body.notes ?? null,
        // The model's server defaults.
        currentAttendees: 0,
        actualRevenue: '0.00',
        expenses: '0.00',
        status: 'planning',
        createdBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.events = [event, ...state.events];
      return json(route, event, 201);
    }
    const one = path.match(/^\/fundraising-events\/([^/]+)$/);
    if (one && method === 'PUT') {
      const event = state.events.find((e) => e.id === one[1]);
      if (!event) return json(route, { detail: 'Fundraising event not found' }, 404);
      const body = req.postDataJSON() as Row;
      const bad = refuse(body, false);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      // _campaign_assignable: a campaign of this department, or the one it already has.
      if (
        body.campaignId &&
        body.campaignId !== event.campaignId &&
        !f.campaigns.some((c) => c.id === body.campaignId)
      ) {
        return json(route, { detail: 'Campaign not found' }, 400);
      }
      // apply_updates: every key sent is written, a null as a clear; the
      // NOT NULL columns refuse a null.
      for (const k of ['name', 'eventType', 'eventDate', 'status', 'actualRevenue', 'expenses', 'currentAttendees']) {
        if (k in body && body[k] === null) return json(route, { detail: `${k} cannot be cleared` }, 400);
      }
      const moneyKeys = new Set(['ticketPrice', 'revenueGoal', 'actualRevenue', 'expenses']);
      for (const [k, v] of Object.entries(body)) event[k] = moneyKeys.has(k) ? money(v) : v;
      event.updatedAt = f.now.toISOString();
      return json(route, event);
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/grants/**', grants);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8id-fundraising-event', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // Every write the app sends, whoever answers it.
  page.on('request', (r) => {
    if (r.method() === 'GET' || !r.url().includes('/api/v1/')) return;
    let body: unknown = null;
    try {
      body = r.postDataJSON();
    } catch {
      body = r.postData();
    }
    state.writes.push({ method: r.method(), path: new URL(r.url()).pathname, body });
  });
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  const eventAtInput = `${dayKey(f.eventDay)}T07:30`;

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/events');
  await settle(page);

  const main = page.getByRole('main');
  const addDialog = page.getByRole('dialog', { name: 'Add fundraising event' });
  const editDialog = page.getByRole('dialog', { name: 'Edit fundraising event' });
  const card = main.getByRole('listitem').filter({ has: page.getByRole('heading', { name: EVENT_NAME }) });
  const figure = (label: string) => card.locator('div', { has: page.locator(`dt:text-is("${label}")`) }).locator('dd');

  await recordShots(page, '8id-fundraising-event', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Fundraising Events', exact: true })).toBeVisible();
      await expect(main.getByText('No fundraising events found')).toBeVisible();
      await expect(main.getByText('Add an event to plan it, then record what it raised afterwards.')).toBeVisible();
      await page.waitForTimeout(2000);
      await tap(page, main.getByRole('button', { name: 'Add Event' }));
      await addDialog.waitFor();
      await page.waitForTimeout(400);
    });

    await shot('name', async () => {
      const nameBox = addDialog.getByRole('textbox', { name: /^Name/ });
      await tap(page, nameBox);
      await nameBox.pressSequentially(EVENT_NAME, { delay: 45 });
      await page.waitForTimeout(500);
      const type = addDialog.getByRole('combobox', { name: /^Type/ });
      await expect(type.locator('option')).toHaveText([
        'Dinner',
        'Gala',
        'Auction',
        'Raffle',
        'Golf outing',
        'Walkathon',
        'Other',
      ]);
      await expect(type).toHaveValue('dinner');
      await choose(page, type, 'other');
      await expect(type.locator('option:checked')).toHaveText('Other');
    });

    await shot('when', async () => {
      const when = addDialog.getByLabel(/^Date and time/);
      await tap(page, when);
      await when.fill(eventAtInput);
      await when.blur();
      await page.waitForTimeout(500);
      const where = addDialog.getByRole('textbox', { name: /^Location/ });
      await tap(page, where);
      await where.pressSequentially(LOCATION, { delay: 35 });
      await page.waitForTimeout(400);
      const campaign = addDialog.getByRole('combobox', { name: /^Campaign/ });
      await centre(page, campaign);
      await expect(campaign).toHaveValue('');
      await choose(page, campaign, CAMPAIGN_ID);
      await expect(campaign.locator('option:checked')).toHaveText(CAMPAIGN_NAME);
    });

    await shot('goal', async () => {
      const goal = addDialog.getByRole('spinbutton', { name: /^Revenue goal/ });
      await tap(page, goal);
      await goal.pressSequentially('3000', { delay: 110 });
      await page.waitForTimeout(600);
      await expect(addDialog.getByRole('group', { name: 'Results' })).toHaveCount(0);
      await tap(page, addDialog.getByRole('button', { name: 'Add event', exact: true }));
      await page.getByText('Event added').first().waitFor();
      await expect(addDialog).toHaveCount(0);
      await card.waitFor();
      await expect(card.getByText('Planning', { exact: true })).toBeVisible();
      await expect(card.getByText(`Campaign: ${CAMPAIGN_NAME}`)).toBeVisible();
      await expect(card.getByText(LOCATION)).toBeVisible();
      await expect(figure('Goal')).toHaveText('$3,000.00');
      await expect(figure('Raised')).toHaveText('$0.00');
      await expect(figure('Net')).toHaveText('$0.00');
      await page.waitForTimeout(600);
      await centre(page, figure('Raised'));
    });

    await shot('results', async () => {
      await tap(page, card.getByRole('button', { name: `Edit ${EVENT_NAME}` }));
      await editDialog.waitFor();
      await expect(editDialog.getByRole('textbox', { name: /^Name/ })).toHaveValue(EVENT_NAME);
      await expect(editDialog.getByLabel(/^Date and time/)).toHaveValue(eventAtInput);
      const results = editDialog.getByRole('group', { name: 'Results' });
      const status = results.getByRole('combobox', { name: 'Status' });
      await centre(page, status);
      await page.waitForTimeout(500);
      await expect(status.locator('option')).toHaveText(['Planning', 'Open', 'Sold out', 'Completed', 'Cancelled']);
      await choose(page, status, 'completed');
      await expect(status.locator('option:checked')).toHaveText('Completed');
      const typeInto = async (name: string, value: string) => {
        const box = results.getByRole('spinbutton', { name });
        await tap(page, box);
        await box.fill('');
        await box.pressSequentially(value, { delay: 70 });
        await page.waitForTimeout(300);
      };
      await typeInto('Attendance', '214');
      await typeInto('Money raised', '4150');
      await typeInto('Expenses', '620');
    });

    await shot('saved', async () => {
      await tap(page, editDialog.getByRole('button', { name: 'Save event', exact: true }));
      await page.getByText('Event saved').first().waitFor();
      await expect(editDialog).toHaveCount(0);
      await expect(card.getByText('Completed', { exact: true })).toBeVisible();
      await expect(figure('Raised')).toHaveText('$4,150.00');
      await expect(figure('Expenses')).toHaveText('$620.00');
      await expect(figure('Net')).toHaveText('$3,530.00');
      await expect(figure('Attendance')).toHaveText('214');
      await page.waitForTimeout(500);
      await centre(page, figure('Net'));
    });

    await shot('where', async () => {
      await expect(figure('Goal')).toHaveText('$3,000.00');
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/fundraising-events',
      body: {
        name: EVENT_NAME,
        eventType: 'other',
        eventDate: f.eventAt.toISOString(),
        location: LOCATION,
        campaignId: CAMPAIGN_ID,
        revenueGoal: '3000',
      },
    },
    {
      method: 'PUT',
      path: `/api/v1/grants/fundraising-events/${EVENT_ID}`,
      body: {
        name: EVENT_NAME,
        eventType: 'other',
        eventDate: f.eventAt.toISOString(),
        location: LOCATION,
        campaignId: CAMPAIGN_ID,
        ticketPrice: null,
        maxAttendees: null,
        revenueGoal: '3000.00',
        registrationUrl: null,
        description: null,
        notes: null,
        status: 'completed',
        actualRevenue: '4150',
        expenses: '620',
        currentAttendees: 214,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
