import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DF — "Approve Donor Names Before They Go Public", on a phone.
 *
 * Grants & Fundraising › Campaigns opens with the note the page shows while
 * names wait ("4 donor names are waiting for review in 2 campaigns") and a
 * "3 names to review" badge beside Rescue Equipment Fund's Public website
 * button. Its dialog is set to Show the names you have approved, and Names to
 * review lists three waiting names and one approved earlier. "Free pizza for
 * B shift" is declined on its own, asserted to PUT exactly
 * { name, decision: 'declined' } to /grants/campaigns/cmp-rescue/public-names/
 * don-pizza; Select all waiting and Approve selected are asserted to POST
 * { decision: 'approved', names: [{ donationId, name }, ...] } with the two
 * remaining names as they were shown. Each decision re-reads
 * GET /grants/public-names/waiting, so the note reads "1 donor name ... in 1
 * campaign" once the dialog is closed with Cancel, which saves nothing.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * number is invented.
 */

const NOW = zoned(zoneDay(0), 10, 0);
const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-90), 9, 0));
const START = iso(zoneDay(-90)).slice(0, 10);

const campaign = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  description: 'New extrication tools and rope rescue gear for Rescue 1.',
  campaignType: 'equipment',
  goalAmount: 40000,
  currentAmount: 12450,
  startDate: START,
  endDate: null as string | null,
  status: 'active',
  publicPageEnabled: true,
  publicShowGoal: true,
  publicShowRaised: true,
  publicShowProgress: true,
  publicDonorDisplay: 'names',
  publicPageUrl: null,
  publicSlug: null as string | null,
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  isRestricted: false,
  restrictionPurpose: null as string | null,
  createdBy: TEST_USER.id,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...extra,
});

const RESCUE = campaign('cmp-rescue', 'Rescue Equipment Fund', { publicSlug: 'rescue-equipment-fund' });
const GEAR = campaign('cmp-gear', 'Station 2 Turnout Gear', {
  description: 'Two new sets of turnout gear for Station 2.',
  goalAmount: 9000,
  currentAmount: 2150,
  publicSlug: 'station-2-turnout-gear',
});

type Name = { donationId: string; name: string; donationDate: string; status: string };
const gift = (donationId: string, name: string, daysAgo: number, status = 'pending'): Name => ({
  donationId,
  name,
  donationDate: iso(zoned(zoneDay(-daysAgo), 12, 0)),
  status,
});

const PIZZA = gift('don-pizza', 'Free pizza for B shift', 3);

// As list_names orders them: waiting first, each group newest gift first.
const state = {
  names: [
    gift('don-hardware', 'Maple Street Hardware', 2),
    PIZZA,
    gift('don-okafor', 'The Okafor Family', 5),
    gift('don-alvarez', 'Lena Alvarez', 12, 'approved'),
  ],
  singles: [] as { path: string; body: unknown }[],
  batches: [] as { path: string; body: unknown }[],
  campaignWrites: [] as string[],
  unmocked: new Set<string>(),
};

const decide = (id: string, status: string) => {
  state.names = state.names.map((row) => (row.donationId === id ? { ...row, status } : row));
  return state.names.find((row) => row.donationId === id) ?? { detail: 'Not found' };
};

async function campaigns(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants\/campaigns/, '');
  const method = req.method();
  if (path === '' && method === 'GET') return json(route, [RESCUE, GEAR]);
  if (path === `/${RESCUE.id}/public-names` && method === 'GET') return json(route, state.names);
  const single = new RegExp(`^/${RESCUE.id}/public-names/(don-[a-z]+)$`).exec(path);
  if (single && method === 'PUT') {
    const body = req.postDataJSON() as { name: string; decision: string };
    state.singles.push({ path, body });
    return json(route, decide(single[1] ?? '', body.decision));
  }
  if (path === `/${RESCUE.id}/public-names/decisions` && method === 'POST') {
    const body = req.postDataJSON() as { decision: string; names: { donationId: string }[] };
    state.batches.push({ path, body });
    return json(route, { decided: body.names.map((n) => decide(n.donationId, body.decision)), skipped: [] });
  }
  if (method !== 'GET') state.campaignWrites.push(`${method} ${path}`);
  return route.fallback();
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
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
  // The server's count: Rescue's waiting names, and one on the gear campaign.
  await page.route('**/api/v1/grants/public-names/waiting', (route) => {
    const rescue = state.names.filter((row) => row.status === 'pending').length;
    return json(route, [
      ...(rescue > 0 ? [{ campaignId: RESCUE.id, waiting: rescue }] : []),
      { campaignId: GEAR.id, waiting: 1 },
    ]);
  });
  await page.route('**/api/v1/grants/campaigns**', campaigns);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8df-approving-donor-names', async ({ page }) => {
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

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page);
  await page.goto('/grants/campaigns');
  await settle(page);

  const main = page.getByRole('main');
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const rescue = card(RESCUE.name);
  await rescue.waitFor();
  const note = main.getByRole('status').filter({ hasText: 'waiting for review in' });
  const dialog = page.getByRole('dialog');
  const review = dialog.getByRole('region', { name: 'Names to review' });

  await recordShots(page, '8df-approving-donor-names', async (shot) => {
    await shot('hook', async () => {
      await expect(note).toHaveText(
        '4 donor names are waiting for review in 2 campaigns. A name is not shown on the public website until it is approved: open Public website on a campaign marked below.'
      );
      await page.waitForTimeout(2200);
      await centre(page, rescue.getByRole('button', { name: `Public website for ${RESCUE.name}` }));
      await expect(rescue.getByText('3 names to review', { exact: true })).toBeVisible();
      await page.waitForTimeout(900);
    });

    await shot('open', async () => {
      await tap(page, rescue.getByRole('button', { name: `Public website for ${RESCUE.name}` }));
      await expect(dialog.getByRole('heading', { name: `${RESCUE.name} on the public website` })).toBeVisible();
      const names = dialog.getByRole('radio', { name: 'Show the names you have approved' });
      await expect(names).toBeChecked();
      await centre(page, names);
      await page.waitForTimeout(900);
    });

    await shot('list', async () => {
      await expect(review.getByText('3 names are waiting for review.', { exact: true })).toBeVisible();
      await centre(page, review.getByRole('heading', { name: 'Names to review' }));
      await page.waitForTimeout(1200);
      await centre(page, review.getByText(PIZZA.name, { exact: true }));
      await expect(review.getByText('Waiting for review').first()).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('decline', async () => {
      await tap(page, review.getByRole('button', { name: `Decline ${PIZZA.name}` }));
      await expect
        .poll(() => state.singles)
        .toEqual([
          {
            path: `/${RESCUE.id}/public-names/${PIZZA.donationId}`,
            body: { name: PIZZA.name, decision: 'declined' },
          },
        ]);
      await expect(review.getByText('2 names are waiting for review.', { exact: true })).toBeVisible();
      await expect(review.getByRole('button', { name: `Approve ${PIZZA.name}` })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('batch', async () => {
      const all = review.getByRole('checkbox', { name: 'Select all waiting' });
      await centre(page, all);
      await tap(page, all);
      await expect(review.getByText('2 selected', { exact: true })).toBeVisible();
      await page.waitForTimeout(700);
      await tap(page, review.getByRole('button', { name: 'Approve selected' }));
      await expect
        .poll(() => state.batches)
        .toEqual([
          {
            path: `/${RESCUE.id}/public-names/decisions`,
            body: {
              decision: 'approved',
              names: [
                { donationId: 'don-hardware', name: 'Maple Street Hardware' },
                { donationId: 'don-okafor', name: 'The Okafor Family' },
              ],
            },
          },
        ]);
      await page.getByText('2 names approved', { exact: true }).waitFor();
      await expect(review.getByText('Every name has been reviewed.', { exact: true })).toBeVisible();
    });

    await shot('stop', async () => {
      const stop = review.getByRole('button', { name: 'Stop showing Lena Alvarez' });
      await centre(page, stop);
      await expect(review.getByRole('button', { name: /^Stop showing / })).toHaveCount(3);
      await page.waitForTimeout(1500);
    });

    await shot('count', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(dialog).toHaveCount(0);
      await expect(note).toHaveText(
        '1 donor name is waiting for review in 1 campaign. A name is not shown on the public website until it is approved: open Public website on a campaign marked below.'
      );
      await expect(rescue.getByText(/names? to review/)).toHaveCount(0);
      await centre(page, note);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.campaignWrites).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
