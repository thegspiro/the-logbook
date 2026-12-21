import { expect, test, type Locator, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8HG — "Quick Add", on a phone.
 *
 * The round Add button in the middle of the bottom bar (BottomNavigation.tsx)
 * opens the "Quick add" sheet (QuickAddSheet.tsx), whose rows come from
 * QUICK_ADD_ACTIONS in components/layout/quickAddActions.ts, filtered by
 * module and permission. An ordinary member, holding exactly the seeded
 * baseline Member position's grants (DEFAULT_POSITIONS["member"] in
 * backend/app/core/permissions.py), sees five rows; Log training hours lands
 * on /training/submit, the existing Submit External Training page. Then an
 * officer holding the five officer gates sees all ten.
 *
 * Every row label, section and order is asserted against the registry, so a
 * change there fails the capture rather than leaving the narration wrong.
 * Opening the sheet and choosing a row write nothing: every non-GET under
 * /api/v1 is recorded, and the list must stay empty. Every GET that reaches
 * signIn's catch-all ({}) is recorded and fails the capture too.
 *
 * The department, people and records are invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** The seeded baseline Member position (DEFAULT_POSITIONS["member"]). */
const MEMBER_GRANTS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];
/** The five officer gates in quickAddActions.ts. */
const OFFICER_GRANTS = [
  ...MEMBER_GRANTS,
  'training.manage',
  'users.view',
  'inventory.manage',
  'events.manage',
  'users.create',
];

const MEMBER_ROWS = {
  'Log something': ['Log training hours', 'Start a rig check', 'Add an action item'],
  'Check in': ['Clock in', 'Check into a shift'],
};
const OFFICER_ROWS = {
  'Log something': ['Log training hours', 'Start a rig check', 'Add an action item', 'Log a shift report'],
  'Check in': ['Clock in', 'Check into a shift', 'Scan a member ID'],
  Department: ['Request equipment', 'Create an event', 'Add a member'],
};

const state = {
  who: 'member' as 'member' | 'officer',
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function me() {
  const member = state.who === 'member';
  return {
    ...TEST_USER,
    id: member ? 'user-jordan' : 'user-priya',
    username: member ? 'jreyes' : 'pnolan',
    email: member ? 'jordan.reyes@example.com' : 'priya.nolan@example.com',
    first_name: member ? 'Jordan' : 'Priya',
    last_name: member ? 'Reyes' : 'Nolan',
    rank: member ? 'firefighter' : 'lieutenant',
    permissions: member ? MEMBER_GRANTS : OFFICER_GRANTS,
    bottom_nav_slots: null,
  };
}

const seen = (l: Locator) => l.locator('visible=true').first();

/** The sheet's rows, by section, in the order they are drawn. */
async function rowsOf(sheet: Locator): Promise<Record<string, string[]>> {
  return sheet.evaluate((root) => {
    const out: Record<string, string[]> = {};
    for (const section of root.querySelectorAll('section')) {
      const title = section.querySelector('h4')?.textContent?.trim() ?? '';
      out[title] = [...section.querySelectorAll('button span.font-medium')].map((s) => s.textContent?.trim() ?? '');
    }
    return out;
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hg-quick-add', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET')
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 9, 30));
  await signIn(page);
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'scheduling', 'inventory', 'minutes', 'members', 'notifications'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
  await page.route('**/api/v1/dashboard/widgets**', (route) =>
    json(route, { period: 'month', period_label: 'This month', finance: null, fundraising: null, community: null })
  );
  await page.route('**/api/v1/dashboard/pulse-layout', (route) =>
    json(route, {
      layout: { period: null, cards: [] },
      personal: false,
      organization_default: false,
      personal_layout: null,
    })
  );

  const today = zoneDay(0);
  const month = (hours: number, shifts: number) => ({
    year: today.getUTCFullYear(),
    month: today.getUTCMonth() + 1,
    shifts,
    hours,
    calls: 1,
    pending_shifts: 0,
    pending_hours: 0,
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, {
      year: today.getUTCFullYear(),
      earliest_year: today.getUTCFullYear(),
      timezone: ZONE,
      months: [],
      current_month: month(24, 2),
      previous_month: month(36, 3),
    })
  );

  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: ['firefighter'], is_excluded: false })
  );
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, { permanent_assignments: [], active_checkouts: [], issued_items: [] })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));

  // Submit External Training, where Log training hours lands.
  const stamp = zoned(zoneDay(-300), 9, 0).toISOString();
  const category = (id: string, name: string) => ({
    id,
    organization_id: 'org-1',
    name,
    sort_order: 0,
    active: true,
    created_at: stamp,
    updated_at: stamp,
  });
  await page.route('**/api/v1/training/submissions/config**', (route) =>
    json(route, {
      id: 'src-1',
      organization_id: 'org-1',
      require_approval: true,
      approval_deadline_days: 14,
      notify_officer_on_submit: true,
      notify_member_on_decision: true,
      field_config: {},
      allowed_training_types: null,
      max_hours_per_submission: null,
      member_instructions: null,
      created_at: stamp,
      updated_at: stamp,
    })
  );
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) =>
    json(route, [category('cat-ems', 'Emergency Medical'), category('cat-fire', 'Fire Suppression')])
  );
  await page.route('**/api/v1/training/programs/requirements**', (route) =>
    json(route, [
      { id: 'req-cpr', name: 'CPR/AED Certification', active: true },
      { id: 'req-hours', name: 'Annual Training Hours', active: true },
    ])
  );
  await page.route('**/api/v1/training/courses**', (route) => json(route, []));

  await page.goto('/dashboard');
  const bar = page.getByRole('navigation', { name: 'Primary' });
  const add = bar.getByRole('button', { name: 'Add', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Quick add' });
  await add.waitFor();
  await settle(page);

  await recordShots(page, '8hg-quick-add', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      const before = state.writes.length;
      await tap(page, add);
      await sheet.waitFor();
      await expect(bar).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(state.writes.slice(before)).toEqual([]);
    });

    await shot('member', async () => {
      expect(await rowsOf(sheet)).toEqual(MEMBER_ROWS);
      await expect(sheet.getByRole('heading', { name: 'Department' })).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('noforms', async () => {
      await expect(sheet.locator('input, select, textarea')).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot(
      'land',
      async () => {
        await tap(page, sheet.getByRole('button', { name: /^Log training hours/ }));
        await page.waitForURL('**/training/submit');
        await expect(sheet).toHaveCount(0);
        await seen(page.getByRole('heading', { name: 'Submit External Training' })).waitFor();
        await expect(bar).toBeVisible();
        await settle(page);
      },
      async () => {
        state.who = 'officer';
        await page.goto('/dashboard');
        await add.waitFor();
        await settle(page);
      }
    );

    await shot('officer', async () => {
      await page.waitForTimeout(600);
      await tap(page, add);
      await sheet.waitFor();
      expect(await rowsOf(sheet)).toEqual(OFFICER_ROWS);
      await page.waitForTimeout(1800);
      // Down to the Department rows as the narration reaches them.
      await sheet
        .getByRole('button', { name: /^Scan a member ID/ })
        .evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1600);
      await sheet
        .getByRole('button', { name: /^Add a member/ })
        .evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'end' }));
      await page.waitForTimeout(900);
    });

    await shot('gate', async () => {
      await expect(sheet.getByRole('button', { name: /^Add a member/ })).toBeInViewport();
      await page.waitForTimeout(1200);
    });
  });

  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
