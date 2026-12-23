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
 * Short 8HV — "Recording a Pledge", on a phone.
 *
 * Grants & Fundraising › Pledges starts empty. Record Pledge opens the dialog
 * (PledgeDialog.tsx): Donor Tobias Wren, Campaign Rescue Tools Fund, Amount
 * pledged 1200, Pledge date left at today, Due date 75 days out, Send
 * reminders left ticked over its note that fundraising managers are emailed
 * 14 days and 1 day before the due date and the donor never is. Record pledge
 * sends POST /grants/pledges, whose body is asserted exactly, and is the only
 * write. The stand-in server applies what create_pledge and PledgeCreate do:
 * an amount above zero and at most $1,000,000, a donor and campaign in the
 * department, and the row stored as pending with nothing fulfilled (the
 * column's server default). The list then reads Pledged $1,200.00, Received
 * $0.00, Remaining $1,200.00, Pending.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const DONOR_ID = '00000000-0000-4000-8000-000000000011';
const OTHER_DONOR_ID = '00000000-0000-4000-8000-000000000012';
const CAMPAIGN_ID = '00000000-0000-4000-8000-000000000021';
const OTHER_CAMPAIGN_ID = '00000000-0000-4000-8000-000000000022';
const DONOR_NAME = 'Tobias Wren';
const CAMPAIGN_NAME = 'Rescue Tools Fund';

/** PledgeCreate's ceiling on pledged_amount (MAX_GIFT_AMOUNT in schemas/grant.py). */
const MAX_GIFT_AMOUNT = 1_000_000;

function fixtures() {
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  const today = zoneDay(0);
  const donor = (id: string, firstName: string, lastName: string) => ({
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
    donorType: 'individual',
    companyName: null,
    totalDonated: 0,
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
  const campaign = (id: string, name: string, description: string, goalAmount: number) => ({
    id,
    organizationId: ORG,
    name,
    description,
    campaignType: 'equipment',
    goalAmount,
    currentAmount: 0,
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
    due: zoneDay(75),
    now: zoned(today, 10, 0),
    donors: [donor(OTHER_DONOR_ID, 'Lena', 'Marchetti'), donor(DONOR_ID, 'Tobias', 'Wren')],
    campaigns: [
      campaign(CAMPAIGN_ID, CAMPAIGN_NAME, 'Hydraulic spreaders and cutters for Rescue 1.', 24000),
      campaign(OTHER_CAMPAIGN_ID, 'Station Roof Repair', 'A new roof for Station 2.', 18000),
    ],
  };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  pledges: [] as Record<string, unknown>[],
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/donors' && method === 'GET') return json(route, f.donors);
    if (path === '/campaigns' && method === 'GET') return json(route, f.campaigns);
    if (path === '/public-names/waiting' && method === 'GET') return json(route, []);
    if (path === '/pledges' && method === 'GET') {
      const status = url.searchParams.get('status');
      return json(
        route,
        state.pledges.filter((p) => !status || p.status === status)
      );
    }
    if (path === '/pledges' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      // PledgeCreate: pledged_amount gt=0, le=MAX_GIFT_AMOUNT; pledge_date required.
      const amount = Number(body.pledgedAmount);
      if (!(amount > 0) || amount > MAX_GIFT_AMOUNT || !body.pledgeDate) {
        return json(route, { detail: [{ loc: ['body', 'pledgedAmount'], msg: 'Invalid amount' }] }, 422);
      }
      // FundraisingService._validate_pledge_fks.
      if (body.campaignId && !f.campaigns.some((c) => c.id === body.campaignId)) {
        return json(route, { detail: 'Campaign not found' }, 400);
      }
      if (body.donorId && !f.donors.some((d) => d.id === body.donorId)) {
        return json(route, { detail: 'Donor not found' }, 400);
      }
      const stamp = f.now.toISOString();
      const pledge = {
        id: '00000000-0000-4000-8000-000000000031',
        organizationId: ORG,
        campaignId: body.campaignId ?? null,
        donorId: body.donorId ?? null,
        pledgedAmount: amount.toFixed(2),
        // The model's server defaults: nothing received, status pending.
        fulfilledAmount: '0.00',
        pledgeDate: body.pledgeDate,
        dueDate: body.dueDate ?? null,
        status: 'pending',
        paymentSchedule: null,
        reminderEnabled: body.reminderEnabled ?? true,
        lastReminderSent: null,
        notes: body.notes ?? null,
        createdBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.pledges = [pledge, ...state.pledges];
      return json(route, pledge, 201);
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

test('capture 8hv-record-a-pledge', async ({ page }) => {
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

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/pledges');
  await settle(page);

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'Record pledge' });
  const donorSelect = dialog.getByRole('combobox', { name: /^Donor/ });
  const campaignSelect = dialog.getByRole('combobox', { name: /^Campaign/ });
  const amountBox = dialog.getByRole('spinbutton', { name: /^Amount pledged/ });
  const pledgeDate = dialog.getByLabel(/^Pledge date/);
  const dueDate = dialog.getByLabel(/^Due date/);
  const reminders = dialog.getByRole('checkbox', { name: 'Send reminders' });
  const reminderNote = dialog.getByText(/^Emails the department's fundraising managers 14 days and 1 day/);
  const row = main.getByRole('row').filter({ hasText: DONOR_NAME });
  const cell = (label: string) => row.locator(`td[data-label="${label}"]`);

  await recordShots(page, '8hv-record-a-pledge', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Pledges', exact: true })).toBeVisible();
      await expect(main.getByText('No pledges found')).toBeVisible();
      await page.waitForTimeout(2200);
      await tap(page, main.getByRole('button', { name: 'Record Pledge' }));
      await dialog.waitFor();
      await page.waitForTimeout(400);
    });

    await shot('who', async () => {
      await expect(donorSelect).toHaveValue('');
      await choose(page, donorSelect, DONOR_ID);
      await page.waitForTimeout(500);
      await choose(page, campaignSelect, CAMPAIGN_ID);
      await expect(donorSelect.locator('option:checked')).toHaveText(DONOR_NAME);
      await expect(campaignSelect.locator('option:checked')).toHaveText(CAMPAIGN_NAME);
    });

    await shot('amount', async () => {
      await tap(page, amountBox);
      await amountBox.pressSequentially('1200', { delay: 110 });
      await page.waitForTimeout(500);
      await centre(page, pledgeDate);
      await expect(pledgeDate).toHaveValue(dayKey(f.today));
      await page.waitForTimeout(1800);
      await tap(page, dueDate);
      await dueDate.fill(dayKey(f.due));
      await dueDate.blur();
    });

    await shot('reminders', async () => {
      await centre(page, reminderNote);
      await expect(reminders).toBeChecked();
      await expect(reminderNote).toHaveText(
        "Emails the department's fundraising managers 14 days and 1 day before the due date while money is still owed. The donor is never emailed."
      );
    });

    await shot('donor', async () => {
      await expect(reminders).toBeChecked();
    });

    await shot('saved', async () => {
      const submit = dialog.getByRole('button', { name: 'Record pledge', exact: true });
      await centre(page, submit);
      await tap(page, submit);
      await page.getByText('Pledge recorded').first().waitFor();
      await expect(dialog).toHaveCount(0);
      await row.waitFor();
      await expect(cell('Campaign')).toHaveText(CAMPAIGN_NAME);
      await expect(cell('Pledged')).toHaveText('$1,200.00');
      await expect(cell('Received')).toHaveText('$0.00');
      await expect(cell('Remaining')).toHaveText('$1,200.00');
      await expect(cell('Status')).toHaveText('Pending');
      await page.waitForTimeout(800);
      await centre(page, cell('Status'));
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/pledges',
      body: {
        donorId: DONOR_ID,
        campaignId: CAMPAIGN_ID,
        pledgedAmount: '1200.00',
        pledgeDate: dayKey(f.today),
        dueDate: dayKey(f.due),
        reminderEnabled: true,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
