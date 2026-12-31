import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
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
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8IM — "Recording a Donation", on a phone.
 *
 * Grants & Fundraising › Donations (DonationsPage.tsx) lists three completed
 * gifts to Station Roof Repair, Total received (3 completed gifts) $1,500.00.
 * Record Donation opens Record Donation (DonationFormPage.tsx): Amount 250,
 * Date received moved from today to the last Saturday, Payment method Cash
 * (from the Check default), Payment status left at Completed under its hint,
 * Campaign Station Roof Repair, Donor Dolores Pemberton from the directory
 * (who has no open pledge, so no pledge picker appears), Anonymous ticked,
 * Tax deductible left ticked. Record donation sends POST /grants/donations,
 * asserted exactly as the only write, and the list then shows the gift first
 * as Anonymous, $250.00, Cash, Completed, with Total received (4 completed
 * gifts) $1,750.00. Campaigns then reads $1,750 of $18,000 (9%).
 *
 * The stand-in server applies DonationCreate (an amount above zero up to
 * MAX_GIFT_AMOUNT, the payment lists, UUID ids, a date), create_donation's
 * checks (a live campaign and a donor of this department) and its
 * _update_campaign_total (the sum of the campaign's completed gifts), and
 * list_donations' order (newest gift first). The Donations list names an
 * anonymous gift Anonymous whoever looks, which is what DonationsPage's
 * nameOf does.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const ROOF_ID = '00000000-0000-4000-8000-000000000021';
const TOOLS_ID = '00000000-0000-4000-8000-000000000022';
const DONOR_ID = '00000000-0000-4000-8000-000000000011';
const LENA_ID = '00000000-0000-4000-8000-000000000012';
const STORE_ID = '00000000-0000-4000-8000-000000000013';
const NEW_ID = '00000000-0000-4000-8000-000000000041';
const ROOF = 'Station Roof Repair';
const DONOR_NAME = 'Dolores Pemberton';

/** schemas/grant.py. */
const MAX_GIFT_AMOUNT = 1_000_000;
const PAYMENT_METHODS = ['cash', 'check', 'credit_card', 'bank_transfer', 'paypal', 'venmo', 'other'];
const PAYMENT_STATUSES = ['pending', 'completed', 'failed', 'refunded', 'cancelled'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

/** A Numeric(12, 2) column as the response serializes it. */
const money = (v: unknown) => Number(v).toFixed(2);

/** The most recent Saturday before today. */
function lastSaturday(): number {
  for (let offset = -1; offset >= -7; offset -= 1) {
    if (zoneDay(offset).getUTCDay() === 6) return offset;
  }
  throw new Error('no Saturday within a week');
}

function fixtures() {
  const today = zoneDay(0);
  const now = zoned(today, 10, 0);
  const sat = lastSaturday();
  const saturday = zoneDay(sat);
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();

  const campaign = (id: string, name: string, description: string, goal: number): Row => ({
    id,
    organizationId: ORG,
    name,
    description,
    campaignType: 'equipment',
    goalAmount: money(goal),
    currentAmount: '0.00',
    startDate: dayKey(zoneDay(-120)),
    endDate: null,
    status: 'active',
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    publicDonorDisplay: 'off',
    publicPageUrl: null,
    publicSlug: name.toLowerCase().replace(/ /g, '-'),
    heroImageUrl: null,
    thankYouMessage: null,
    allowAnonymous: true,
    minimumDonation: null,
    suggestedAmounts: null,
    isRestricted: false,
    restrictionPurpose: null,
    active: true,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  });

  const donor = (id: string, firstName: string | null, lastName: string | null, companyName: string | null): Row => ({
    id,
    organizationId: ORG,
    userId: null,
    firstName,
    lastName,
    email: null,
    phone: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    donorType: companyName ? 'business' : 'individual',
    companyName,
    totalDonated: '0.00',
    donationCount: 0,
    firstDonationDate: null,
    lastDonationDate: null,
    notes: null,
    tags: null,
    communicationPreferences: null,
    isAnonymous: false,
    active: true,
    contactHidden: false,
    createdAt: stamp,
    updatedAt: stamp,
  });

  const gift = (
    id: string,
    day: number,
    amount: number,
    method: string,
    donorId: string | null,
    donorName: string | null
  ): Row => ({
    id,
    organizationId: ORG,
    campaignId: ROOF_ID,
    donorId,
    pledgeId: null,
    amount: money(amount),
    currency: 'USD',
    donationDate: zoned(zoneDay(sat + day), 0, 0).toISOString(),
    paymentMethod: method,
    paymentStatus: 'completed',
    transactionId: null,
    checkNumber: null,
    isRecurring: false,
    recurringFrequency: null,
    isAnonymous: false,
    donorName,
    donorEmail: null,
    publicNameRequested: null,
    dedicationType: null,
    dedicationName: null,
    notes: null,
    receiptSent: false,
    thankYouSent: false,
    taxDeductible: true,
    customFields: null,
    recordedBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  });

  return {
    today,
    now,
    saturday,
    campaigns: [
      campaign(ROOF_ID, ROOF, 'A new roof for Station 2.', 18000),
      campaign(TOOLS_ID, 'Rescue Tools Fund', 'Hydraulic spreaders and cutters for Rescue 1.', 24000),
    ],
    donors: [
      donor(DONOR_ID, 'Dolores', 'Pemberton', null),
      donor(LENA_ID, 'Lena', 'Marchetti', null),
      donor(STORE_ID, null, null, 'Example Hardware Co.'),
    ],
    donations: [
      gift('00000000-0000-4000-8000-000000000031', -4, 75, 'cash', null, 'Ray Dunmore'),
      gift('00000000-0000-4000-8000-000000000032', -10, 425, 'credit_card', STORE_ID, null),
      gift('00000000-0000-4000-8000-000000000033', -24, 1000, 'check', LENA_ID, null),
    ],
  };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  campaigns: [] as Row[],
  donations: [] as Row[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** _update_campaign_total: the sum of the campaign's completed gifts. */
function recompute(campaign: Row) {
  const total = state.donations
    .filter((d) => d.campaignId === campaign.id && d.paymentStatus === 'completed')
    .reduce((sum, d) => sum + Number(d.amount), 0);
  campaign.currentAmount = money(total);
}

/** The 422 DonationCreate would answer, or null. */
function refuseDonation(body: Row): { loc: string; msg: string } | null {
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_GIFT_AMOUNT) return { loc: 'amount', msg: 'Invalid' };
  if (typeof body.donationDate !== 'string' || Number.isNaN(Date.parse(body.donationDate))) {
    return { loc: 'donationDate', msg: 'Field required' };
  }
  if (!PAYMENT_METHODS.includes(String(body.paymentMethod))) return { loc: 'paymentMethod', msg: 'Invalid' };
  if ('paymentStatus' in body && !PAYMENT_STATUSES.includes(String(body.paymentStatus))) {
    return { loc: 'paymentStatus', msg: 'Invalid' };
  }
  for (const k of ['campaignId', 'donorId', 'pledgeId']) {
    if (body[k] != null && !UUID.test(String(body[k]))) return { loc: k, msg: 'Input should be a valid UUID' };
  }
  for (const k of ['donorName', 'donorEmail', 'publicNameRequested', 'dedicationName']) {
    if (typeof body[k] === 'string' && (body[k] as string).length > 255) return { loc: k, msg: 'Too long' };
  }
  return null;
}

async function mock(page: Page, f: Fixtures) {
  state.campaigns = f.campaigns.map((c) => ({ ...c }));
  state.donations = f.donations.map((d) => ({ ...d }));
  for (const c of state.campaigns) recompute(c);

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/campaigns' && method === 'GET') {
      const status = url.searchParams.get('status');
      return json(
        route,
        state.campaigns.filter((c) => !status || c.status === status)
      );
    }
    if (path === '/donors' && method === 'GET') {
      const active = url.searchParams.get('active');
      return json(
        route,
        f.donors.filter((d) => active !== 'true' || d.active === true)
      );
    }
    // Dolores Pemberton has no pledges, so the form offers none.
    if (path === '/pledges' && method === 'GET') return json(route, []);
    if (path === '/public-names/waiting' && method === 'GET') return json(route, []);
    if (path === '/donations' && method === 'GET') {
      // list_donations: newest gift first.
      const rows = [...state.donations].sort((a, b) => String(b.donationDate).localeCompare(String(a.donationDate)));
      return json(route, rows);
    }
    if (path === '/donations' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuseDonation(body);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      // _campaign_assignable and _entity_in_org.
      const campaign = state.campaigns.find((c) => c.id === body.campaignId);
      if (body.campaignId && !campaign) return json(route, { detail: 'Campaign not found' }, 400);
      if (body.donorId && !f.donors.some((d) => d.id === body.donorId)) {
        return json(route, { detail: 'Donor not found' }, 400);
      }
      if (body.pledgeId) return json(route, { detail: 'Pledge not found' }, 400);
      const stamp = f.now.toISOString();
      const donation: Row = {
        id: NEW_ID,
        organizationId: ORG,
        campaignId: body.campaignId ?? null,
        donorId: body.donorId ?? null,
        pledgeId: null,
        amount: money(body.amount),
        currency: 'USD',
        donationDate: new Date(String(body.donationDate)).toISOString(),
        paymentMethod: body.paymentMethod,
        paymentStatus: body.paymentStatus ?? 'completed',
        transactionId: null,
        checkNumber: null,
        isRecurring: false,
        recurringFrequency: null,
        isAnonymous: body.isAnonymous ?? false,
        donorName: body.donorName ?? null,
        donorEmail: body.donorEmail ?? null,
        publicNameRequested: body.publicNameRequested ?? null,
        dedicationType: body.dedicationType ?? null,
        dedicationName: body.dedicationName ?? null,
        notes: body.notes ?? null,
        receiptSent: false,
        thankYouSent: false,
        taxDeductible: body.taxDeductible ?? true,
        customFields: null,
        recordedBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.donations = [donation, ...state.donations];
      if (campaign && donation.paymentStatus === 'completed') recompute(campaign);
      return json(route, donation, 201);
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

/** The tap marker `prepare` installs (lib/recorder.ts). */
interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8im-record-donation', async ({ page }) => {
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
  // Midnight of the Saturday in the department's zone (DonationFormPage's localToUTC).
  const giftDate = zoned(f.saturday, 0, 0).toISOString();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/donations');
  await settle(page);

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const total = main.getByRole('listitem').filter({ hasText: 'Total received' });
  const amount = main.getByRole('spinbutton', { name: /^Amount/ });
  const date = main.getByLabel(/^Date received/);
  const paymentMethod = main.getByRole('combobox', { name: /^Payment method/ });
  const paymentStatus = main.getByRole('combobox', { name: /^Payment status/ });
  const statusHint = main.getByText('Only a completed gift counts toward campaign and donor totals.', { exact: true });
  const campaign = main.getByRole('combobox', { name: /^Campaign/ });
  const donor = main.getByRole('combobox', { name: /^Donor/ });
  const anonymous = main.getByRole('checkbox', { name: /^Anonymous/ });
  const deductible = main.getByRole('checkbox', { name: 'Tax deductible' });
  const card = main.locator('div.card').filter({ has: page.getByRole('heading', { name: ROOF, exact: true }) });

  /**
   * The tab bar's More, pressed where it sits. `tap` reads anything in the
   * bottom 90px as hidden under the tab bar and scrolls before giving up.
   */
  const tapMore = async () => {
    const more = await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ }));
    const box = await more.boundingBox();
    if (!box) throw new Error('More has no bounding box');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
    await page.waitForTimeout(380);
    await page.mouse.click(x, y);
    await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
  };

  await recordShots(page, '8im-record-donation', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Donations', exact: true })).toBeVisible();
      await expect(total).toContainText('Total received (3 completed gifts)');
      await expect(total).toContainText('$1,500.00');
      await page.waitForTimeout(1800);
      await tap(page, main.getByRole('link', { name: 'Record Donation' }));
      await page.waitForURL('**/grants/donations/new');
      await expect(main.getByRole('heading', { name: 'Record Donation', exact: true })).toBeVisible();
      await amount.waitFor();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
    });

    await shot('amount', async () => {
      await tap(page, amount);
      await amount.pressSequentially('250', { delay: 120 });
      await page.waitForTimeout(400);
      await expect(date).toHaveValue(dayKey(f.today));
      await page.waitForTimeout(1200);
      await tap(page, date);
      await date.fill(dayKey(f.saturday));
      await date.blur();
      await expect(date).toHaveValue(dayKey(f.saturday));
    });

    await shot('method', async () => {
      await centre(page, paymentMethod);
      await expect(paymentMethod.locator('option')).toHaveText([
        'Cash',
        'Check',
        'Credit Card',
        'Bank Transfer',
        'PayPal',
        'Venmo',
        'Other',
      ]);
      await expect(paymentMethod).toHaveValue('check');
      await page.waitForTimeout(500);
      await choose(page, paymentMethod, 'cash');
      await expect(paymentMethod.locator('option:checked')).toHaveText('Cash');
      await page.waitForTimeout(500);
      await centre(page, statusHint);
      await expect(paymentStatus).toHaveValue('completed');
      await expect(paymentStatus.locator('option:checked')).toHaveText('Completed');
    });

    await shot('links', async () => {
      await centre(page, campaign);
      await expect(campaign).toHaveValue('');
      await expect(campaign.locator('option')).toHaveText(['No campaign', ROOF, 'Rescue Tools Fund']);
      await choose(page, campaign, ROOF_ID);
      await expect(campaign.locator('option:checked')).toHaveText(ROOF);
      await page.waitForTimeout(500);
      await centre(page, donor);
      await expect(donor).toHaveValue('');
      await expect(donor.locator('option:checked')).toHaveText('Not in the donor directory');
      await choose(page, donor, DONOR_ID);
      await expect(donor.locator('option:checked')).toHaveText(DONOR_NAME);
      await page.waitForLoadState('networkidle');
      // No open pledge, and a directory donor carries their own name and email.
      await expect(main.getByRole('combobox', { name: /^Pays toward a pledge/ })).toHaveCount(0);
      await expect(main.getByRole('textbox', { name: /^Donor name/ })).toHaveCount(0);
    });

    await shot('anonymous', async () => {
      await expect(anonymous).toHaveAccessibleName("Anonymous — keep the donor's name out of public views");
      await expect(anonymous).not.toBeChecked();
      await centre(page, anonymous);
      await tap(page, anonymous);
      await expect(anonymous).toBeChecked();
      await page.waitForTimeout(1600);
      await centre(page, deductible);
      await expect(deductible).toBeChecked();
    });

    await shot('saved', async () => {
      const submit = main.getByRole('button', { name: 'Record donation', exact: true });
      await centre(page, submit);
      await tap(page, submit);
      await page.waitForURL('**/grants/donations');
      await page.getByText('Donation recorded').first().waitFor();
      await expect(main.getByRole('heading', { name: 'Donations', exact: true })).toBeVisible();
      await expect(total).toContainText('Total received (4 completed gifts)');
      await expect(total).toContainText('$1,750.00');
      const first = main.locator('tbody tr').first();
      await expect(first.locator('td[data-label="Donor"]')).toHaveText('Anonymous');
      await expect(first.locator('td[data-label="Amount"]')).toHaveText('$250.00');
      await expect(first.locator('td[data-label="Method"]')).toHaveText('Cash');
      await expect(first.locator('td[data-label="Status"]')).toHaveText('Completed');
      await settle(page);
    });

    await shot('raised', async () => {
      await tapMore();
      await menu.waitFor();
      await page.waitForTimeout(200);
      const section = menuEntry(menu, { name: 'Grants & Fundraising', exact: true });
      if ((await section.getAttribute('aria-expanded')) !== 'true') {
        await centre(page, section);
        await tap(page, section);
        await expect(section).toHaveAttribute('aria-expanded', 'true');
      }
      await tap(page, menuEntry(menu, { name: 'Campaigns', exact: true }));
      await page.waitForURL('**/grants/campaigns');
      await expect(main.getByRole('heading', { name: 'Fundraising Campaigns', exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await card.waitFor();
      await expect(card.getByText('$1,750.00', { exact: true })).toBeVisible();
      const rest = card.getByText('of $18,000 (9%)', { exact: true });
      await expect(rest).toBeVisible();
      await centre(page, rest);
      await page.waitForTimeout(2600);
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/donations',
      body: {
        amount: '250.00',
        donationDate: giftDate,
        paymentMethod: 'cash',
        paymentStatus: 'completed',
        donorId: DONOR_ID,
        campaignId: ROOF_ID,
        isAnonymous: true,
        taxDeductible: true,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
