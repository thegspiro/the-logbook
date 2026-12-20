import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CH — "See Who Reports to Whom", on a phone, as a membership officer
 * holding members.manage.
 *
 * Members Administration's Reporting lines action opens Reporting Lines
 * (`/members/admin/reporting-lines`), which draws GET /users/reporting-lines
 * the way `buildReportingTree` arranges it: the opening sentence, the warning
 * for members whose Reports To names someone no longer current, two lines
 * (one folded with its arrow), and Not in a reporting line.
 *
 * The response is shaped as MemberSupervisorService.reporting_lines() builds
 * it: every current member ordered by last name, a supervisor_id only where
 * the supervisor is current, and supervisor_not_current with no supervisor_id
 * for the member whose supervisor left (so she also sits outside every line).
 *
 * The members carry a station and no rank: the page prints `rank` as stored,
 * and the backend stores a rank code (`fire_chief`), not the department's own
 * wording, so a rank here would show either a code or a label the real API
 * never sends.
 *
 * The page changes nothing, so the capture asserts that nothing but GETs left
 * the browser, and fails on any GET the fixtures' catch-all answered `{}`.
 * Every name is invented.
 */

const TODAY = dayKey(zoneDay(0));
const since = (days: number) => dayKey(zoneDay(-days));

type Line = {
  id: string;
  name: string;
  station: string;
  supervisor_id?: string;
  supervised_since?: string;
  supervisor_not_current?: boolean;
};

// Ordered by last name, as the service orders them.
const LINES: Line[] = [
  { id: 'm-avery', name: 'Jordan Avery', station: 'Headquarters' },
  {
    id: 'm-brooks',
    name: 'Casey Brooks',
    station: 'Station 1',
    supervisor_id: 'm-avery',
    supervised_since: since(410),
  },
  { id: 'm-ellis', name: 'Taylor Ellis', station: 'Station 2', supervisor_id: 'm-avery', supervised_since: since(230) },
  { id: 'm-fox', name: 'Riley Fox', station: 'Station 1', supervisor_id: 'm-brooks', supervised_since: since(300) },
  { id: 'm-grant', name: 'Sam Grant', station: 'Station 1', supervisor_id: 'm-brooks', supervised_since: since(95) },
  { id: 'm-hayes', name: 'Drew Hayes', station: 'Station 2', supervisor_id: 'm-ellis', supervised_since: since(200) },
  { id: 'm-irwin', name: 'Jamie Irwin', station: 'Station 2', supervisor_id: 'm-ellis', supervised_since: since(40) },
  { id: 'm-lowe', name: 'Pat Lowe', station: 'Station 3' },
  { id: 'm-moss', name: 'Robin Moss', station: 'Station 3', supervisor_id: 'm-lowe', supervised_since: since(150) },
  { id: 'm-nash', name: 'Quinn Nash', station: 'Station 3', supervisor_id: 'm-lowe', supervised_since: since(60) },
  { id: 'm-olsen', name: 'Chris Olsen', station: 'Headquarters' },
  { id: 'm-price', name: 'Morgan Price', station: 'Station 3', supervisor_not_current: true },
  { id: 'm-reed', name: 'Kendall Reed', station: 'Station 1' },
];

const REPORTING_LINES = {
  as_of: TODAY,
  members: LINES.map((m) => ({
    id: m.id,
    name: m.name,
    rank: null,
    station: m.station,
    membership_number: null,
    supervisor_id: m.supervisor_id ?? null,
    supervised_since: m.supervised_since ?? null,
    supervisor_not_current: m.supervisor_not_current ?? false,
    in_loop: false,
  })),
};

const state = {
  unmocked: new Set<string>(),
  writes: [] as string[],
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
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
  // Members Administration's roster, behind its tab strip.
  await page.route('**/api/v1/users/with-roles', (route) => json(route, []));
  await page.route('**/api/v1/roles', (route) => json(route, []));
  await page.route('**/api/v1/users/property-return-reminders/overdue', (route) =>
    json(route, { overdue_count: 0, members: [] })
  );
  await page.route('**/api/v1/users/reporting-lines', (route) => json(route, REPORTING_LINES));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ch-reporting-lines', async ({ page }) => {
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
  page.on('request', (r) => {
    if (!r.url().includes('/api/v1/') || r.method() === 'GET') return;
    const path = new URL(r.url()).pathname;
    // Signing in and the error tracker are the app shell's, not this page's.
    if (path.startsWith('/api/v1/auth/') || path.startsWith('/api/v1/errors')) return;
    state.writes.push(`${r.method()} ${path}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: ['members.view', 'members.manage', 'users.view'] });
  await mock(page);
  await page.goto('/members/admin');

  const main = page.getByRole('main');
  // On a phone the header's actions are icon buttons named by their labels.
  const open = main.getByRole('button', { name: 'Reporting lines' });
  await open.waitFor();
  await settle(page);

  const sentence = main.getByText(/members report to someone, in 2 lines\.$/);
  const warning = main.getByRole('region', { name: 'Reporting to someone who is no longer a current member' });
  const chart = main.getByRole('list', { name: 'Reporting lines' });
  const outside = main.getByRole('region', { name: 'Not in a reporting line' });

  await recordShots(page, '8ch-reporting-lines', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1400);
      await tap(page, open);
      await page.waitForURL('**/members/admin/reporting-lines');
      await main.getByRole('heading', { level: 1, name: 'Reporting Lines' }).waitFor();
      await sentence.waitFor();
      await settle(page);
    });

    await shot('sentence', async () => {
      await expect(sentence).toHaveText(/^As of .+: 8 members report to someone, in 2 lines\.$/);
      await centre(page, sentence);
      await page.waitForTimeout(1200);
    });

    await shot('warning', async () => {
      await expect(warning.getByRole('link', { name: 'Morgan Price' })).toHaveAttribute('href', '/members/m-price');
      await centre(page, warning);
      await page.waitForTimeout(1200);
    });

    const avery = chart.getByRole('button', { name: 'Hide the 6 members under Jordan Avery' });
    await shot('lines', async () => {
      await expect(chart.getByText('2 direct reports · 6 in all')).toBeVisible();
      await centre(page, avery);
      await page.waitForTimeout(1200);
      await centre(page, chart.getByRole('link', { name: 'Sam Grant' }));
      await page.waitForTimeout(1200);
    });

    await shot('fold', async () => {
      const brooks = chart.getByRole('button', { name: 'Hide the 2 members under Casey Brooks' });
      await centre(page, brooks);
      await page.waitForTimeout(600);
      await tap(page, brooks);
      await expect(chart.getByRole('button', { name: 'Show the 2 members under Casey Brooks' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
      await expect(chart.getByRole('link', { name: 'Riley Fox' })).toHaveCount(0);
      await page.waitForTimeout(800);
    });

    await shot('outside', async () => {
      await expect(outside).toContainText('3 current members have no supervisor today and nobody reporting to them.');
      for (const name of ['Chris Olsen', 'Morgan Price', 'Kendall Reed']) {
        await expect(outside.getByRole('link', { name })).toBeVisible();
      }
      await centre(page, outside);
      await page.waitForTimeout(1200);
    });

    await shot('close', async () => {
      await expect(outside.getByRole('link', { name: 'Kendall Reed' })).toHaveAttribute('href', '/members/m-reed');
      await centre(page, main.getByRole('heading', { level: 2, name: 'Reporting lines' }));
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
