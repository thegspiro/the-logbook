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
 * Short 8HL — "A Gift Toward a Pledge Updates the Pledge", on a phone.
 *
 * Grants & Fundraising › Pledges holds one pledge: $600 from Marisol Quint to
 * the Thermal Camera Fund, Pending, $0.00 received. Donations › Record
 * Donation takes a $250 check; choosing the donor brings up Pays toward a
 * pledge, and the $600 pledge is picked. The POST /grants/donations body is
 * asserted (amount, donor, campaign, pledge, completed), and the stand-in
 * server moves the pledge the way FundraisingService does: a completed gift's
 * amount is added to fulfilled_amount and pledge_status_after settles the
 * status (partial while short, fulfilled once paid in full). Pledges then
 * reads Received $250.00, Remaining $350.00, Partly received. A second gift
 * of $350 against the same pledge, entered on a cut to Record Donation opened
 * with ?donorId= and ?campaignId=, is asserted the same way and Pledges reads
 * Fulfilled with $0.00 remaining.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * figure is invented.
 */

const ORG = 'org-1';
const DONOR_NAME = 'Marisol Quint';
const CAMPAIGN_NAME = 'Thermal Camera Fund';

function fixtures() {
  const stamp = zoned(zoneDay(-90), 9, 0).toISOString();
  const today = zoneDay(0);
  const donor = {
    id: 'donor-quint',
    organizationId: ORG,
    userId: null,
    firstName: 'Marisol',
    lastName: 'Quint',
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
    firstDonationDate: null as string | null,
    lastDonationDate: null as string | null,
    notes: null,
    tags: null,
    communicationPreferences: null,
    isAnonymous: false,
    active: true,
    contactHidden: false,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const campaign = {
    id: 'cmp-thermal',
    organizationId: ORG,
    name: CAMPAIGN_NAME,
    description: 'A thermal imaging camera for Engine 2.',
    campaignType: 'equipment',
    goalAmount: 9000,
    currentAmount: 0,
    startDate: dayKey(zoneDay(-90)),
    endDate: null,
    status: 'active',
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    publicDonorDisplay: 'none',
    publicPageUrl: null,
    publicSlug: 'thermal-camera-fund',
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
  };
  const pledge = {
    id: 'pledge-quint',
    organizationId: ORG,
    campaignId: campaign.id,
    donorId: donor.id,
    pledgedAmount: '600.00',
    fulfilledAmount: '0.00',
    pledgeDate: dayKey(zoneDay(-21)),
    dueDate: dayKey(zoneDay(60)),
    status: 'pending',
    paymentSchedule: null,
    reminderEnabled: true,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return { today, donor, campaign, pledge, now: zoned(today, 10, 0) };
}

type Fixtures = ReturnType<typeof fixtures>;

/** The tap marker `prepare` installs (lib/recorder.ts). */
interface TapWindow {
  __videoTap: (x: number, y: number) => void;
  __videoRelease: () => void;
}

/** FundraisingService.pledge_status_after, for a pledge that is not cancelled or overdue. */
function statusAfter(fulfilled: number, pledged: number): string {
  if (fulfilled >= pledged) return 'fulfilled';
  return fulfilled > 0 ? 'partial' : 'pending';
}

const state = {
  donations: [] as Record<string, unknown>[],
  posts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const pledge = { ...f.pledge };

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '/donors' && method === 'GET') return json(route, [f.donor]);
    if (path === '/campaigns' && method === 'GET') return json(route, [f.campaign]);
    if (path === '/public-names/waiting' && method === 'GET') return json(route, []);
    if (path === '/pledges' && method === 'GET') {
      const donorId = url.searchParams.get('donor_id');
      const status = url.searchParams.get('status');
      const rows = [pledge].filter((p) => (!donorId || p.donorId === donorId) && (!status || p.status === status));
      return json(route, rows);
    }
    if (path === '/donations' && method === 'GET') return json(route, state.donations);
    if (path === '/donations' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      // FundraisingService.create_donation → _check_pledge_link, then _move_pledge.
      if (body.pledgeId) {
        if (body.pledgeId !== pledge.id) return json(route, { detail: 'Pledge not found' }, 400);
        if (pledge.status === 'fulfilled' || pledge.status === 'cancelled') {
          return json(
            route,
            { detail: `That pledge is ${pledge.status}; a donation can only pay toward an open pledge` },
            400
          );
        }
        if (body.donorId !== pledge.donorId) {
          return json(route, { detail: 'That pledge was made by a different donor' }, 400);
        }
        if (body.paymentStatus === 'completed') {
          const fulfilled = Number(pledge.fulfilledAmount) + Number(body.amount);
          pledge.fulfilledAmount = fulfilled.toFixed(2);
          pledge.status = statusAfter(fulfilled, Number(pledge.pledgedAmount));
        }
      }
      const stamp = f.now.toISOString();
      const donation = {
        id: `don-${state.posts.length}`,
        organizationId: ORG,
        campaignId: body.campaignId ?? null,
        donorId: body.donorId ?? null,
        pledgeId: body.pledgeId ?? null,
        amount: Number(body.amount),
        currency: 'USD',
        donationDate: body.donationDate,
        paymentMethod: body.paymentMethod,
        paymentStatus: body.paymentStatus,
        transactionId: null,
        checkNumber: null,
        isRecurring: false,
        recurringFrequency: null,
        isAnonymous: false,
        donorName: null,
        donorEmail: null,
        publicNameRequested: null,
        dedicationType: null,
        dedicationName: null,
        notes: null,
        receiptSent: false,
        thankYouSent: false,
        taxDeductible: true,
        recordedBy: TEST_USER.id,
        createdAt: stamp,
        updatedAt: stamp,
      };
      state.donations = [donation, ...state.donations];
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hl-pledge-payments', async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  // Midnight of the capture day in the department's zone (DonationFormPage's localToUTC).
  const giftDate = zoned(f.today, 0, 0).toISOString();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/pledges');
  await settle(page);

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const row = main.getByRole('row').filter({ hasText: DONOR_NAME });
  const cell = (label: string) => row.locator(`td[data-label="${label}"]`);
  await row.waitFor();

  /**
   * The tab bar's More, pressed where it sits. `tap` reads anything in the
   * bottom 90px as hidden under the tab bar and scrolls twice before giving
   * up on moving it, which here is three seconds of a still screen.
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
    // tap scrolls the drawer when the entry is below its fold.
    await tap(page, menuEntry(menu, { name: label, exact: true }));
    await page.waitForURL(`**${path}`);
    await expect(main.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
  };

  const pledgeSelect = main.getByRole('combobox', { name: /^Pays toward a pledge/ });

  const amountBox = main.getByRole('spinbutton', { name: /^Amount/ });
  const donorSelect = main.getByRole('combobox', { name: /^Donor/ });
  const campaignSelect = main.getByRole('combobox', { name: /^Campaign/ });

  const typeAmount = async (amount: string) => {
    await amountBox.waitFor();
    await settle(page);
    await tap(page, amountBox);
    await amountBox.pressSequentially(amount, { delay: 90 });
    await expect(main.getByRole('combobox', { name: /^Payment status/ })).toHaveValue('completed');
  };

  /** The pledge, then Record donation; returns the POST body. */
  const payPledge = async (received: string) => {
    await pledgeSelect.waitFor();
    await centre(page, pledgeSelect);
    const option = pledgeSelect.locator(`option[value="${f.pledge.id}"]`);
    await expect(option).toHaveText(new RegExp(`^\\$600\\.00 pledged .+, \\${received} received$`));
    await page.waitForTimeout(300);
    await choose(page, pledgeSelect, f.pledge.id);
    await page.waitForTimeout(300);
    const submit = main.getByRole('button', { name: 'Record donation', exact: true });
    await centre(page, submit);
    const before = state.posts.length;
    await tap(page, submit);
    await expect.poll(() => state.posts.length).toBe(before + 1);
    await page.waitForURL('**/grants/donations');
    return state.posts[before];
  };

  const expectPledge = async (received: string, remaining: string, status: string) => {
    await expect(cell('Pledged')).toHaveText('$600.00');
    await expect(cell('Received')).toHaveText(received);
    await expect(cell('Remaining')).toHaveText(remaining);
    await expect(cell('Status')).toHaveText(status);
    await expect(cell('Campaign')).toHaveText(CAMPAIGN_NAME);
  };

  const expectedGift = (amount: string) => ({
    amount,
    donationDate: giftDate,
    paymentMethod: 'check',
    paymentStatus: 'completed',
    donorId: f.donor.id,
    campaignId: f.campaign.id,
    pledgeId: f.pledge.id,
    isAnonymous: false,
    taxDeductible: true,
  });

  await recordShots(page, '8hl-pledge-payments', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Pledges', exact: true })).toBeVisible();
      await expectPledge('$0.00', '$600.00', 'Pending');
      await page.waitForTimeout(1200);
      await centre(page, cell('Status'));
      await page.waitForTimeout(1500);
    });

    await shot('record', async () => {
      await go('Donations', '/grants/donations', 'Donations');
      await tap(page, main.getByRole('link', { name: 'Record Donation' }));
      await page.waitForURL('**/grants/donations/new');
      await typeAmount('250');
      await choose(page, campaignSelect, f.campaign.id);
    });

    await shot('pledge', async () => {
      await centre(page, donorSelect);
      // The pledge picker appears only once a donor with an open pledge is chosen.
      await expect(pledgeSelect).toHaveCount(0);
      await choose(page, donorSelect, f.donor.id);
      const body = await payPledge('$0.00');
      expect(body).toEqual(expectedGift('250.00'));
      await page.getByText('Donation recorded').first().waitFor();
    });

    await shot(
      'partly',
      async () => {
        await go('Pledges', '/grants/pledges', 'Pledges');
        await expectPledge('$250.00', '$350.00', 'Partly received');
        await centre(page, cell('Remaining'));
      },
      async () => {
        // A cut to the second gift's form, opened by its ?donorId= and
        // ?campaignId= with the donor and campaign already chosen.
        await page.goto(`/grants/donations/new?donorId=${f.donor.id}&campaignId=${f.campaign.id}`);
        await amountBox.waitFor();
        await expect(donorSelect).toHaveValue(f.donor.id);
        await expect(campaignSelect).toHaveValue(f.campaign.id);
        await pledgeSelect.waitFor();
        await page.waitForLoadState('networkidle');
      }
    );

    await shot('second', async () => {
      await typeAmount('350');
      const body = await payPledge('$250.00');
      expect(body).toEqual(expectedGift('350.00'));
    });

    await shot('fulfilled', async () => {
      await go('Pledges', '/grants/pledges', 'Pledges');
      await expectPledge('$600.00', '$0.00', 'Fulfilled');
      await centre(page, cell('Status'));
    });
  });

  expect(state.posts).toHaveLength(2);
  expect([...state.unmocked]).toEqual([]);
});
