import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8AM — "Who Do I Ask About This?".
 *
 * On a phone, as an ordinary member with no permissions: More → Governance →
 * Org Chart. A phone opens the chart as the indented outline, and with
 * `canManage` false every card is static — the responsibility and the
 * contact links are drawn on the card, so nothing is tapped. The Deputy Chief
 * seat holds two people.
 *
 * Contact details are deliberately non-working: an `.invalid` address and
 * 555-01xx numbers.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const seat = (
  id: string,
  parentId: string | null,
  depth: number,
  sortOrder: number,
  title: string,
  holders: string[],
  responsibility: string,
  contact: { email?: string; phone?: string } = {}
) => ({
  id,
  parentId,
  title,
  responsibility,
  holders: holders.map((name, i) => ({ userId: `u-${id}-${String(i)}`, name })),
  positionId: null,
  rankCode: null,
  linkLabel: null,
  contactEmail: contact.email ?? null,
  contactPhone: contact.phone ?? null,
  sortOrder,
  isPublished: true,
  depth,
});

// Depth-first, as the API returns it.
const NODES = [
  seat('chief', null, 0, 0, 'Fire Chief', ['Chief Dana Whitfield'], 'Overall command of the department.', {
    email: 'chief@your-department.invalid',
    phone: '555-0100',
  }),
  seat(
    'deputy',
    'chief',
    1,
    0,
    'Deputy Chief',
    ['D/C Marcus Hale', 'D/C Priya Natarajan'],
    'Day-to-day operations, scheduling and discipline.',
    { email: 'deputies@your-department.invalid', phone: '555-0101' }
  ),
  seat(
    'training',
    'deputy',
    2,
    0,
    'Training Officer',
    ['Capt. Rosa Delgado'],
    'Drills, certifications and new-member training.',
    {
      email: 'training@your-department.invalid',
    }
  ),
  seat(
    'apparatus',
    'deputy',
    2,
    1,
    'Apparatus Officer',
    ['Lt. Ben Okafor'],
    'Engines, tankers and the rescue: checks, repairs, out-of-service.',
    {
      phone: '555-0144',
    }
  ),
  seat('qm', 'deputy', 2, 2, 'Quartermaster', ['FF Jamie Kowalski'], 'Uniforms, turnout gear and station supplies.', {
    email: 'qm@your-department.invalid',
    phone: '555-0177',
  }),
  seat(
    'safety',
    'chief',
    1,
    1,
    'Safety Officer',
    ['Lt. Erin Shaw'],
    'Scene safety, injury reports and the respiratory program.'
  ),
];

async function mockChart(page: Page) {
  await page.route('**/api/v1/org-chart**', (route) =>
    json(route, { nodes: NODES, canManage: false, members: [], roles: [], ranks: [] })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8am-org-chart', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: [] });
  await mockChart(page);
  await page.goto('/dashboard');
  await settle(page);

  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = (title: string) =>
    page
      .locator('li')
      .filter({ has: page.getByText(title, { exact: true }) })
      .last();

  await recordShots(page, '8am-org-chart', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('open', async () => {
      await tap(page, seen(page.getByRole('button', { name: /^More/ })));
      const governance = seen(menuEntry(menu, { name: /^Governance/ }));
      await governance.waitFor();
      await governance.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await tap(page, governance);
      const orgChart = seen(menuEntry(menu, { name: 'Org Chart', exact: true }));
      await orgChart.waitFor();
      await page.waitForTimeout(400);
      await tap(page, orgChart);
      await page.getByRole('heading', { name: 'Organizational Chart' }).waitFor();
      await page.getByText('Fire Chief', { exact: true }).waitFor();
    });
    await shot('chain', async () => {
      await page.waitForTimeout(700);
      await centre(page, card('Training Officer'));
      await page.waitForTimeout(900);
      await centre(page, card('Apparatus Officer'));
    });
    await shot('card', async () => {
      await centre(page, card('Quartermaster'));
    });
    await shot('shared', async () => {
      await centre(page, card('Deputy Chief'));
    });
    await shot('everyone', async () => {
      await page.waitForTimeout(400);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(800);
    });
  });
});
