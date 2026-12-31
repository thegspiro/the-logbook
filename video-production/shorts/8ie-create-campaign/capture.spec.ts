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
 * Short 8IE — "Creating a Fundraising Campaign", on a phone.
 *
 * Grants & Fundraising › Campaigns (CampaignsPage.tsx) lists one campaign,
 * Station Roof Repair. New Campaign opens the inline New Campaign form: Name
 * Rescue Tools Fund, Campaign Type Equipment (from the General default),
 * Goal Amount 24000, Start Date the capture day, End Date the last day of the
 * sixth month after it, Status Active (from the Draft default). Create
 * Campaign sends POST /grants/campaigns, asserted exactly, and the new card
 * reads Equipment · Active, $0 of $24,000 (0%).
 *
 * Donations › Record Donation (DonationFormPage.tsx) then takes a $1,200
 * check from a directory donor, Payment status left at its Completed
 * default, Campaign Rescue Tools Fund. POST /grants/donations is asserted
 * exactly, and the stand-in server recomputes the campaign's current_amount
 * the way FundraisingService._update_campaign_total does: the sum of the
 * campaign's completed donations. Campaigns then reads $1,200 of $24,000
 * (5%). Those two are the only writes.
 *
 * The stand-in server applies CampaignCreate (name 1–255, the type and status
 * lists, a goal from 0 to MAX_AMOUNT, a start date, a restricted fund's
 * purpose), the model's server defaults (nothing raised, the public-website
 * choices off) and DonationCreate (an amount above zero up to
 * MAX_GIFT_AMOUNT, the payment lists, UUID ids, a live campaign and a donor
 * of this department).
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_CAMPAIGN_ID = '00000000-0000-4000-8000-000000000022';
const NEW_CAMPAIGN_ID = '00000000-0000-4000-8000-000000000031';
const DONOR_ID = '00000000-0000-4000-8000-000000000051';
const DONATION_ID = '00000000-0000-4000-8000-000000000061';
const CAMPAIGN_NAME = 'Rescue Tools Fund';
const DONOR_NAME = 'Henrik Valdane';

/** schemas/grant.py. */
const MAX_AMOUNT = 100_000_000;
const MAX_GIFT_AMOUNT = 1_000_000;
const CAMPAIGN_TYPES = ['general', 'equipment', 'training', 'community', 'memorial', 'event', 'other'];
const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'completed', 'cancelled'];
const PAYMENT_METHODS = ['cash', 'check', 'credit_card', 'bank_transfer', 'paypal', 'venmo', 'other'];
const PAYMENT_STATUSES = ['pending', 'completed', 'failed', 'refunded', 'cancelled'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

/** A Numeric(12, 2) column as the response serializes it. */
const money = (v: unknown) => Number(v).toFixed(2);

function fixtures() {
  const today = zoneDay(0);
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  // The last day of the sixth month after this one.
  const endDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 7, 0));
  const roof: Row = {
    id: OTHER_CAMPAIGN_ID,
    organizationId: ORG,
    name: 'Station Roof Repair',
    description: 'A new roof for Station 2.',
    campaignType: 'general',
    goalAmount: '18000.00',
    currentAmount: '6250.00',
    startDate: dayKey(zoneDay(-120)),
    endDate: null,
    status: 'active',
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    publicDonorDisplay: 'off',
    publicPageUrl: null,
    publicSlug: 'station-roof-repair',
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
  };
  const donor = {
    id: DONOR_ID,
    organizationId: ORG,
    userId: null,
    firstName: 'Henrik',
    lastName: 'Valdane',
    email: null,
    phone: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    donorType: 'individual',
    companyName: null,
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
  };
  return { today, endDay, now: zoned(today, 10, 0), roof, donor };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  campaigns: [] as Row[],
  donations: [] as Row[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** The 422 CampaignCreate would answer, or null. */
function refuseCampaign(body: Row): { loc: string; msg: string } | null {
  const name = body.name;
  if (typeof name !== 'string' || name.length < 1 || name.length > 255) return { loc: 'name', msg: 'Invalid name' };
  if (!CAMPAIGN_TYPES.includes(String(body.campaignType))) return { loc: 'campaignType', msg: 'Invalid type' };
  const goal = Number(body.goalAmount);
  if (!('goalAmount' in body) || !Number.isFinite(goal) || goal < 0 || goal > MAX_AMOUNT) {
    return { loc: 'goalAmount', msg: 'Invalid amount' };
  }
  if (typeof body.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate)) {
    return { loc: 'startDate', msg: 'Field required' };
  }
  if (body.endDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.endDate))) {
    return { loc: 'endDate', msg: 'Invalid date' };
  }
  if ('status' in body && !CAMPAIGN_STATUSES.includes(String(body.status))) {
    return { loc: 'status', msg: 'Invalid status' };
  }
  if (body.isRestricted === true && !String(body.restrictionPurpose ?? '').trim()) {
    return { loc: 'body', msg: 'A restricted fund needs the purpose it is for.' };
  }
  return null;
}

/** The 422 DonationCreate would answer, or null. */
function refuseDonation(body: Row): { loc: string; msg: string } | null {
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_GIFT_AMOUNT) return { loc: 'amount', msg: 'Invalid' };
  if (typeof body.donationDate !== 'string') return { loc: 'donationDate', msg: 'Field required' };
  if (!PAYMENT_METHODS.includes(String(body.paymentMethod))) return { loc: 'paymentMethod', msg: 'Invalid' };
  if ('paymentStatus' in body && !PAYMENT_STATUSES.includes(String(body.paymentStatus))) {
    return { loc: 'paymentStatus', msg: 'Invalid' };
  }
  for (const k of ['campaignId', 'donorId', 'pledgeId']) {
    if (body[k] != null && !UUID.test(String(body[k]))) return { loc: k, msg: 'Input should be a valid UUID' };
  }
  return null;
}

async function mock(page: Page, f: Fixtures) {
  state.campaigns = [f.roof];

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/campaigns' && method === 'GET') {
      const status = url.searchParams.get('status');
      const type = url.searchParams.get('campaign_type') ?? url.searchParams.get('campaignType');
      return json(
        route,
        state.campaigns.filter((c) => (!status || c.status === status) && (!type || c.campaignType === type))
      );
    }
    if (path === '/campaigns' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuseCampaign(body);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      const stamp = f.now.toISOString();
      const campaign: Row = {
        ...f.roof,
        id: NEW_CAMPAIGN_ID,
        name: body.name,
        description: body.description ?? null,
        campaignType: body.campaignType,
        goalAmount: money(body.goalAmount),
        // The model's server default.
        currentAmount: '0.00',
        startDate: body.startDate,
        endDate: body.endDate ?? null,
        status: body.status ?? 'draft',
        // free_campaign_slug, cut from the name.
        publicSlug: 'rescue-tools-fund',
        isRestricted: body.isRestricted ?? false,
        restrictionPurpose: body.restrictionPurpose ?? null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      // list_campaigns: newest first.
      state.campaigns = [campaign, ...state.campaigns];
      return json(route, campaign, 201);
    }
    if (path === '/public-names/waiting' && method === 'GET') return json(route, []);
    if (path === '/donors' && method === 'GET') return json(route, [f.donor]);
    if (path === '/pledges' && method === 'GET') return json(route, []);
    if (path === '/donations' && method === 'GET') return json(route, state.donations);
    if (path === '/donations' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuseDonation(body);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      // _campaign_assignable and _entity_in_org.
      const campaign = state.campaigns.find((c) => c.id === body.campaignId);
      if (body.campaignId && !campaign) return json(route, { detail: 'Campaign not found' }, 400);
      if (body.donorId && body.donorId !== f.donor.id) return json(route, { detail: 'Donor not found' }, 400);
      const stamp = f.now.toISOString();
      const donation: Row = {
        id: DONATION_ID,
        organizationId: ORG,
        campaignId: body.campaignId ?? null,
        donorId: body.donorId ?? null,
        pledgeId: null,
        amount: money(body.amount),
        currency: 'USD',
        donationDate: body.donationDate,
        paymentMethod: body.paymentMethod,
        paymentStatus: body.paymentStatus ?? 'completed',
        transactionId: null,
        checkNumber: null,
        isRecurring: false,
        recurringFrequency: null,
        isAnonymous: body.isAnonymous ?? false,
        donorName: body.donorName ?? null,
        donorEmail: body.donorEmail ?? null,
        publicNameRequested: null,
        dedicationType: null,
        dedicationName: null,
        notes: body.notes ?? null,
        receiptSent: false,
        thankYouSent: false,
        taxDeductible: body.taxDeductible ?? true,
        recordedBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.donations = [donation, ...state.donations];
      // _update_campaign_total: the sum of the campaign's completed gifts.
      if (campaign && donation.paymentStatus === 'completed') {
        const total = state.donations
          .filter((d) => d.campaignId === campaign.id && d.paymentStatus === 'completed')
          .reduce((sum, d) => sum + Number(d.amount), 0);
        campaign.currentAmount = money(total);
      }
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

test('capture 8ie-create-campaign', async ({ page }) => {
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
  const startKey = dayKey(f.today);
  const endKey = dayKey(f.endDay);
  // Midnight of the capture day in the department's zone (DonationFormPage's localToUTC).
  const giftDate = zoned(f.today, 0, 0).toISOString();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/campaigns');
  await settle(page);

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const form = main.locator('form').filter({ has: page.getByRole('heading', { name: 'New Campaign' }) });
  const card = main
    .locator('div.card')
    .filter({ has: page.getByRole('heading', { name: CAMPAIGN_NAME, exact: true }) });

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

  /** Open the menu and go to one of the module's pages. */
  const go = async (label: string, path: string, heading: string) => {
    await tapMore();
    await menu.waitFor();
    await page.waitForTimeout(200);
    const section = menuEntry(menu, { name: 'Grants & Fundraising', exact: true });
    if ((await section.getAttribute('aria-expanded')) !== 'true') {
      await centre(page, section);
      await tap(page, section);
      await expect(section).toHaveAttribute('aria-expanded', 'true');
    }
    await tap(page, menuEntry(menu, { name: label, exact: true }));
    await page.waitForURL(`**${path}`);
    await expect(main.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
  };

  const expectProgress = async (raised: string, rest: string) => {
    await expect(card.getByText(raised, { exact: true })).toBeVisible();
    await expect(card.getByText(rest, { exact: true })).toBeVisible();
  };

  await recordShots(page, '8ie-create-campaign', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Fundraising Campaigns', exact: true })).toBeVisible();
      await expect(main.getByText("Track each campaign's progress toward its goal")).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Station Roof Repair' })).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'New Campaign' }));
      await form.waitFor();
      await page.waitForTimeout(400);
    });

    await shot('name', async () => {
      const nameBox = form.getByRole('textbox', { name: /^Name/ });
      await tap(page, nameBox);
      await nameBox.pressSequentially(CAMPAIGN_NAME, { delay: 45 });
      await page.waitForTimeout(400);
      const type = form.getByRole('combobox', { name: 'Campaign Type' });
      await expect(type.locator('option')).toHaveText([
        'General',
        'Equipment',
        'Training',
        'Community',
        'Memorial',
        'Event',
        'Other',
      ]);
      await expect(type).toHaveValue('general');
      await centre(page, type);
      await choose(page, type, 'equipment');
      await expect(type.locator('option:checked')).toHaveText('Equipment');
    });

    await shot('goal', async () => {
      const goal = form.getByRole('spinbutton', { name: /^Goal Amount/ });
      await tap(page, goal);
      await goal.pressSequentially('24000', { delay: 110 });
      await page.waitForTimeout(400);
      const start = form.getByLabel(/^Start Date/);
      await centre(page, start);
      await tap(page, start);
      await start.fill(startKey);
      await start.blur();
      await page.waitForTimeout(400);
      const end = form.getByLabel(/^End Date/);
      await tap(page, end);
      await end.fill(endKey);
      await end.blur();
      await page.waitForTimeout(300);
    });

    await shot('status', async () => {
      const status = form.getByRole('combobox', { name: 'Status' });
      await centre(page, status);
      await expect(status.locator('option')).toHaveText(['Draft', 'Active', 'Paused', 'Completed', 'Cancelled']);
      await expect(status).toHaveValue('draft');
      await page.waitForTimeout(900);
      await choose(page, status, 'active');
      await expect(status.locator('option:checked')).toHaveText('Active');
      await page.waitForTimeout(400);
      const create = form.getByRole('button', { name: 'Create Campaign', exact: true });
      await centre(page, create);
      await tap(page, create);
      await page.getByText('Campaign created').first().waitFor();
      await expect(form).toHaveCount(0);
      await page.waitForTimeout(500);
    });

    await shot('card', async () => {
      await card.waitFor();
      await expect(card.getByText('Equipment', { exact: true })).toBeVisible();
      await expect(card.locator(`#campaign-status-${NEW_CAMPAIGN_ID}`)).toHaveValue('active');
      await expectProgress('$0.00', 'of $24,000 (0%)');
      await centre(page, card.getByText('of $24,000 (0%)', { exact: true }));
      await page.waitForTimeout(800);
    });

    await shot('gift', async () => {
      await go('Donations', '/grants/donations', 'Donations');
      await tap(page, main.getByRole('link', { name: 'Record Donation' }));
      await page.waitForURL('**/grants/donations/new');
      const amount = main.getByRole('spinbutton', { name: /^Amount/ });
      await amount.waitFor();
      await settle(page);
      await tap(page, amount);
      await amount.pressSequentially('1200', { delay: 70 });
      const paymentStatus = main.getByRole('combobox', { name: /^Payment status/ });
      await expect(paymentStatus).toHaveValue('completed');
      await expect(main.getByRole('combobox', { name: /^Payment method/ })).toHaveValue('check');
      await centre(page, paymentStatus);
      const campaign = main.getByRole('combobox', { name: /^Campaign/ });
      await expect(campaign).toHaveValue('');
      await choose(page, campaign, NEW_CAMPAIGN_ID);
      await expect(campaign.locator('option:checked')).toHaveText(CAMPAIGN_NAME);
      const donor = main.getByRole('combobox', { name: /^Donor/ });
      await centre(page, donor);
      await choose(page, donor, DONOR_ID);
      await expect(donor.locator('option:checked')).toHaveText(DONOR_NAME);
      await page.waitForLoadState('networkidle');
      const submit = main.getByRole('button', { name: 'Record donation', exact: true });
      await centre(page, submit);
      await tap(page, submit);
      await page.waitForURL('**/grants/donations');
      await page.getByText('Donation recorded').first().waitFor();
      await expect(main.getByRole('heading', { name: 'Donations', exact: true })).toBeVisible();
      await expect(main.getByText('Total received (1 completed gift)')).toBeVisible();
      await settle(page);
    });

    await shot('moved', async () => {
      await go('Campaigns', '/grants/campaigns', 'Fundraising Campaigns');
      await card.waitFor();
      await expectProgress('$1,200.00', 'of $24,000 (5%)');
      await centre(page, card.getByText('of $24,000 (5%)', { exact: true }));
      await page.waitForTimeout(600);
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/campaigns',
      body: {
        name: CAMPAIGN_NAME,
        description: null,
        campaignType: 'equipment',
        goalAmount: 24000,
        startDate: startKey,
        endDate: endKey,
        status: 'active',
      },
    },
    {
      method: 'POST',
      path: '/api/v1/grants/donations',
      body: {
        amount: '1200.00',
        donationDate: giftDate,
        paymentMethod: 'check',
        paymentStatus: 'completed',
        donorId: DONOR_ID,
        campaignId: NEW_CAMPAIGN_ID,
        isAnonymous: false,
        taxDeductible: true,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
