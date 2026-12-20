import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CS — "Remove a Campaign Entered by Mistake", on a phone.
 *
 * Grants & Fundraising › Campaigns holds two cards: Rescue Equipment Fund, a
 * restricted fund with donations and pledges recorded, and a draft copy of it
 * made by mistake. The copy's bin opens "Remove this campaign?"; Remove
 * campaign is asserted to send DELETE /grants/campaigns/cmp-rescue-test with no
 * body, and the card leaves the list. The same on the used campaign is
 * answered with the 400 FundraisingService.delete_campaign raises, word for
 * word, and the toast shows it. Its Status is then set to Completed, asserted
 * to PUT { status: 'completed' } to /grants/campaigns/cmp-rescue.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * number is invented.
 */

const NOW = zoned(zoneDay(0), 10, 0);
const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-90), 9, 0));
const START = iso(zoneDay(-90)).slice(0, 10);

const REFUSAL =
  'This campaign has donations and pledges recorded against it, so it cannot be removed. Set its status to Completed or Cancelled instead.';

const campaign = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  description: 'New extrication tools and rope rescue gear for Rescue 1.',
  campaignType: 'equipment',
  goalAmount: 40000,
  currentAmount: 0,
  startDate: START,
  endDate: null as string | null,
  status: 'draft',
  publicPageEnabled: false,
  publicShowGoal: false,
  publicShowRaised: false,
  publicShowProgress: false,
  publicDonorDisplay: 'none',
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

const USED = campaign('cmp-rescue', 'Rescue Equipment Fund', {
  status: 'active',
  currentAmount: 12450,
  publicSlug: 'rescue-equipment-fund',
  isRestricted: true,
  restrictionPurpose: 'Extrication tools and rope rescue gear for Rescue 1',
});
const MISTAKE = campaign('cmp-rescue-test', 'Rescue Equipment Fund (test)', {
  publicSlug: 'rescue-equipment-fund-test',
});

const state = {
  campaigns: [USED, MISTAKE] as Record<string, unknown>[],
  deletes: [] as { id: string; body: string | null }[],
  updates: [] as { id: string; body: unknown }[],
  unmocked: new Set<string>(),
};

async function campaigns(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants\/campaigns/, '');
  const method = req.method();
  if (path === '' && method === 'GET') return json(route, state.campaigns);
  const one = /^\/([^/]+)$/.exec(path);
  const id = one?.[1] ?? '';
  if (one && method === 'DELETE') {
    state.deletes.push({ id, body: req.postData() });
    // FundraisingService.delete_campaign: refused while anything refers to it.
    if (id === USED.id) return json(route, { detail: REFUSAL }, 400);
    state.campaigns = state.campaigns.filter((c) => c.id !== id);
    return json(route, { detail: 'Campaign deleted' });
  }
  if (one && method === 'PUT') {
    const body = req.postDataJSON() as Record<string, unknown>;
    state.updates.push({ id, body });
    state.campaigns = state.campaigns.map((c) => (c.id === id ? { ...c, ...body } : c));
    return json(
      route,
      state.campaigns.find((c) => c.id === id)
    );
  }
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
  await page.route('**/api/v1/grants/public-names/waiting', (route) => json(route, []));
  await page.route('**/api/v1/grants/campaigns**', campaigns);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cs-remove-a-campaign', async ({ page }) => {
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
  const used = card(USED.name);
  const mistake = card(MISTAKE.name);
  await used.waitFor();
  await mistake.waitFor();
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8cs-remove-a-campaign', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Fundraising Campaigns' })).toBeVisible();
      await expect(mistake.getByRole('button', { name: `Edit ${MISTAKE.name}` })).toBeVisible();
      await page.waitForTimeout(1600);
      await centre(page, mistake);
      await page.waitForTimeout(900);
    });

    await shot('confirm', async () => {
      await tap(page, mistake.getByRole('button', { name: `Remove ${MISTAKE.name}` }));
      await expect(dialog).toContainText('Remove this campaign?');
      await expect(dialog).toContainText(
        `"${MISTAKE.name}" will disappear from the campaign list, the dashboard and the campaign pickers, and it cannot be brought back from the app.`
      );
      await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('remove', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Remove campaign' }));
      await expect.poll(() => state.deletes).toEqual([{ id: MISTAKE.id, body: null }]);
      await page.getByText(`${MISTAKE.name} removed`).waitFor();
      await expect(mistake).toHaveCount(0);
    });

    await shot('refused', async () => {
      await centre(page, used);
      await page.waitForTimeout(700);
      await tap(page, used.getByRole('button', { name: `Remove ${USED.name}` }));
      await expect(dialog).toContainText('Remove this campaign?');
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Remove campaign' }));
      await expect.poll(() => state.deletes.length).toBe(2);
      expect(state.deletes[1]).toEqual({ id: USED.id, body: null });
      await page.getByText(REFUSAL).waitFor();
    });

    await shot('why', async () => {
      await expect(page.getByText(REFUSAL)).toBeVisible();
      await expect(used).toHaveCount(1);
      await page.waitForTimeout(800);
    });

    await shot('status', async () => {
      // An error toast stays until it is closed (App.tsx), and it covers the card.
      await tap(page, page.getByRole('button', { name: 'Close this notice' }));
      await expect(page.getByText(REFUSAL)).toHaveCount(0);
      const status = used.getByRole('combobox', { name: 'Status' });
      await centre(page, status);
      await expect(status).toHaveValue('active');
      await page.waitForTimeout(700);
      await choose(page, status, 'completed');
      await expect.poll(() => state.updates).toEqual([{ id: USED.id, body: { status: 'completed' } }]);
      await page.getByText(`${USED.name} is now Completed`).waitFor();
      await expect(status).toHaveValue('completed');
    });

    await shot('kept', async () => {
      await expect(used.getByText('$12,450')).toBeVisible();
      await expect(used.getByText('Restricted fund', { exact: true })).toBeVisible();
      await centre(page, used);
      await page.waitForTimeout(1200);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
