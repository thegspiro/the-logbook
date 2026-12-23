import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GQ — "The Performance Evaluations Header", on a phone, as an officer
 * who holds evaluations.manage and evaluations.configure (handbook
 * 02-training, "The page header" under Member Performance Evaluations), plus
 * settings.manage, which the subtitle's Email Templates link asks for.
 *
 * Evaluations → Templates & periods. The section strip's badges are the
 * server's `GET /evaluations/attention` counts (`attention_counts`): 1 of the
 * officer's own evaluations waiting on them, on My evaluations, and 3 overdue,
 * on the conduct list — named All evaluations here, since evaluations.manage
 * lists every one. Templates & periods carries no count.
 *
 * The department is up and running (two published forms, an open period with
 * evaluations drafted, another member who conducts), so the Getting started
 * checklist stays hidden and the header sits right above the lists. New
 * review period is tapped and filled, and Open period is asserted to POST
 * /evaluations/periods with exactly the name and the two dates; the list is
 * read again and shows the new period. New template is pointed to, not
 * opened. The Email Templates link is pointed to, not followed. Every name is
 * invented; every GET the signIn fixtures' catch-all answers with `{}` is
 * recorded and fails the capture.
 */

const ID = '8gq-evaluations-header';
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.manage', 'evaluations.configure', 'settings.manage'];
const OFFICER = {
  ...TEST_USER,
  username: 'rkeane',
  email: 'robin.keane@example.org',
  first_name: 'Robin',
  last_name: 'Keane',
  permissions: PERMISSIONS,
};

const YEAR = zoneDay(0).getUTCFullYear();
const NEXT = YEAR + 1;
const STAMP = `${YEAR}-01-02T15:00:00Z`;
const NEW_PERIOD = { name: `${NEXT} Annual Review`, start_date: `${NEXT}-01-01`, end_date: `${NEXT}-12-31` };

const TEMPLATES = [
  {
    id: 'tpl-annual',
    name: 'Annual Member Evaluation',
    description: 'The yearly review for every active member.',
    kind: 'annual',
    member_class: null,
    member_status: null,
    is_active: true,
    published_version: 2,
    has_draft: false,
    evaluations_count: 24,
    updated_at: STAMP,
  },
  {
    id: 'tpl-probie',
    name: 'Probationary Check-in',
    description: 'A quarterly check-in during the probationary year.',
    kind: 'interim',
    member_class: null,
    member_status: 'probationary',
    is_active: true,
    published_version: 1,
    has_draft: false,
    evaluations_count: 3,
    updated_at: STAMP,
  },
];

const state = {
  periods: [
    {
      id: 'per-this',
      name: `${YEAR} Annual Review`,
      start_date: `${YEAR}-01-01`,
      end_date: `${YEAR}-12-31`,
      is_closed: false,
      evaluations_count: 27,
      created_at: STAMP,
      updated_at: STAMP,
    },
  ],
  created: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const path = (request: Request) => new URL(request.url()).pathname.replace(/^\/api\/v1/, '');

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'reports'],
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
  await page.route('**/api/v1/evaluations**', (route) => {
    const request = route.request();
    const where = path(request);
    if (where === '/evaluations/periods' && request.method() === 'POST') {
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.created.push(sent);
      const period = {
        id: 'per-next',
        name: String(sent.name),
        start_date: String(sent.start_date),
        end_date: String(sent.end_date),
        is_closed: false,
        evaluations_count: 0,
        created_at: STAMP,
        updated_at: STAMP,
      };
      state.periods = [period, ...state.periods];
      return json(route, period, 201);
    }
    if (request.method() !== 'GET') return json(route, { detail: 'unexpected' }, 405);
    if (where === '/evaluations/attention') return json(route, { mine: 1, overdue: 3 });
    if (where === '/evaluations/templates') return json(route, TEMPLATES);
    if (where === '/evaluations/templates/starters') return json(route, []);
    if (where === '/evaluations/periods') return json(route, state.periods);
    if (where === '/evaluations/draft-options')
      return json(route, {
        members: [],
        evaluators: [
          { id: OFFICER.id, name: `${OFFICER.first_name} ${OFFICER.last_name}` },
          { id: 'u-vance', name: 'Jordan Vance' },
        ],
        periods: [],
        templates: [],
      });
    if (where === '/evaluations/bulk-preview') return json(route, { rows: [] });
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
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
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') state.writes.push(`${r.method()} ${path(r)}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/reports/evaluations');
  await settle(page);

  const main = page.getByRole('main');
  const strip = main.getByRole('navigation', { name: 'Evaluations sections' });
  const scroller = strip.locator('[data-mobile-scroll-region]');
  const mine = strip.getByRole('link', { name: /^My evaluations/ });
  const conduct = strip.getByRole('link', { name: /^All evaluations/ });
  const setup = strip.getByRole('link', { name: 'Templates & periods', exact: true });
  const newPeriod = main.getByRole('button', { name: 'New review period' });
  const newTemplate = main.getByRole('button', { name: 'New template' });
  const emails = main.getByRole('link', { name: 'Email Templates', exact: true });
  const periodsTable = main.locator('section[aria-labelledby="periods-heading"]');

  await expect(main.getByRole('heading', { level: 1, name: 'Templates & periods' })).toBeVisible();
  // The badge is hidden from screen readers, which hear the phrase instead.
  await expect(mine).toHaveAccessibleName(/^My evaluations ?, 1 waiting on you$/);
  await expect(conduct).toHaveAccessibleName(/^All evaluations ?, 3 overdue$/);
  await expect(mine.locator('[aria-hidden="true"]').filter({ hasText: /^\d+$/ })).toHaveText('1');
  await expect(conduct.locator('[aria-hidden="true"]').filter({ hasText: /^\d+$/ })).toHaveText('3');
  await expect(setup.locator('[aria-hidden="true"]').filter({ hasText: /^\d+$/ })).toHaveCount(0);
  await expect(setup).toHaveAttribute('aria-current', 'page');
  await expect(main.getByRole('heading', { name: 'Getting started' })).toHaveCount(0);
  await expect(main.getByText('Annual Member Evaluation', { exact: true })).toBeVisible();
  await expect(emails).toHaveAttribute('href', '/communications/email-templates');
  await page.evaluate(() => window.scrollTo(0, 0));

  const scrollStrip = (left: number, behavior: ScrollBehavior = 'smooth') =>
    scroller.evaluate(
      (el, [x, how]) => el.scrollTo({ left: x === -1 ? el.scrollWidth : Number(x), behavior: how as ScrollBehavior }),
      [left, behavior] as const
    );
  const showInStrip = (link: typeof mine) =>
    link.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
  // The strip opens scrolled to the open section, the last; start from its first.
  await scrollStrip(0, 'instant');
  await page.waitForTimeout(300);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, strip);
      await page.waitForTimeout(400);
    });

    await shot('mine', async () => {
      await expect(mine).toBeInViewport({ ratio: 0.9 });
      await mine.hover();
      await page.waitForTimeout(800);
    });

    await shot('overdue', async () => {
      await showInStrip(conduct);
      await page.waitForTimeout(600);
      await expect(conduct).toBeInViewport({ ratio: 0.9 });
      await conduct.hover();
      await page.waitForTimeout(800);
    });

    await shot('buttons', async () => {
      await page.mouse.move(0, 0);
      await scrollStrip(-1);
      await page.waitForTimeout(400);
      await expect(setup).toBeInViewport({ ratio: 0.9 });
      await centre(page, newPeriod);
      await newPeriod.hover();
      await page.waitForTimeout(1800);
      await newTemplate.hover();
      await page.waitForTimeout(600);
    });

    await shot('phone', async () => {
      // On a phone, `page-header-actions` grows each button to the row's width.
      const header = await newPeriod.locator('..').boundingBox();
      if (!header) throw new Error('the header actions are not laid out');
      for (const button of [newPeriod, newTemplate]) {
        const box = await button.boundingBox();
        if (!box) throw new Error('a header button is not laid out');
        expect(box.width).toBeGreaterThan(header.width - 2);
      }
      const period = await newPeriod.boundingBox();
      const template = await newTemplate.boundingBox();
      expect((template?.y ?? 0) - (period?.y ?? 0)).toBeGreaterThan(20);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(400);
    });

    const dialog = page.getByRole('dialog', { name: 'New review period' });
    await shot('period', async () => {
      await tap(page, newPeriod);
      const name = dialog.getByLabel('Name', { exact: true });
      await name.waitFor();
      await tap(page, name);
      await name.pressSequentially(NEW_PERIOD.name, { delay: 30 });
      await dialog.getByLabel('Starts', { exact: true }).fill(NEW_PERIOD.start_date);
      await page.waitForTimeout(250);
      await dialog.getByLabel('Ends', { exact: true }).fill(NEW_PERIOD.end_date);
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Open period' }));
      await page.getByRole('status').filter({ hasText: 'Review period opened' }).first().waitFor();
      expect(state.created).toEqual([NEW_PERIOD]);
    });

    await shot('opened', async () => {
      await expect(dialog).toHaveCount(0);
      const row = periodsTable.getByRole('row').filter({ hasText: NEW_PERIOD.name });
      await expect(row).toBeVisible();
      await expect(row.getByText('Open', { exact: true })).toBeVisible();
      await centre(page, row);
      await page.waitForTimeout(500);
    });

    await shot('email', async () => {
      await centre(page, emails);
      await emails.hover();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['POST /evaluations/periods']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
