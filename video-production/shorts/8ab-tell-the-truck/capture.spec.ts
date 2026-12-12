import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AB — "You Used the Last One — Tell the Truck".
 *
 * On a phone, as an ordinary member (the default crew grants, no officer
 * role): My Checklists → the area's Apparatus Inventory tab, Engine 1. Two taps on minus beside the tourniquets: each one posts a use
 * (`POST /equipment-checks/items/{id}/used`, which the capture asserts), the
 * count falls from 4 to 2, and the row carries Needs restock with the member's
 * name and the time, as the server's restock report reads back.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const MEMBER = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

let used = 0;
let reportedAt: string | null = null;

const item = (id: string, name: string, target: number, onTruck = target, extra: object = {}) => ({
  templateItemId: id,
  itemName: name,
  targetQuantity: target,
  quantityOnTruck: onTruck,
  isShort: onTruck < target,
  deployedLots: [],
  isExpired: false,
  restockNeeded: false,
  readyStock: 0,
  readyLots: [],
  ...extra,
});

const inventory = () => ({
  apparatusId: 'app-e1',
  apparatusName: 'Engine 1',
  compartments: [
    {
      compartmentId: 'cmp-medical',
      compartmentName: 'Medical bag',
      items: [
        item('ti-bvm', 'Adult BVM', 1),
        item('ti-tq', 'Tourniquets', 4, 4 - used, {
          restockNeeded: used > 0,
          restockReportedByName: used > 0 ? MEMBER : undefined,
          restockReportedAt: reportedAt ?? undefined,
        }),
        item('ti-gauze', 'Trauma dressings', 6),
        item('ti-gloves', 'Exam gloves (boxes)', 2),
      ],
    },
    {
      compartmentId: 'cmp-l2',
      compartmentName: 'L2 · Tools',
      items: [item('ti-flares', 'Road flares', 12), item('ti-cones', 'Traffic cones', 4)],
    },
  ],
});

async function mockTruck(page: Page) {
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, {
      options: [
        {
          id: 'app-e1',
          unit_number: 'Engine 1',
          name: 'Engine 1',
          source: 'apparatus',
        },
        {
          id: 'app-l1',
          unit_number: 'Ladder 1',
          name: 'Ladder 1',
          source: 'apparatus',
        },
      ],
    })
  );
  await page.route('**/api/v1/equipment-checks/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/equipment-checks', '');
    if (path === '/apparatus/app-e1/inventory') return json(route, inventory());
    if (path === '/items/ti-tq/used' && req.method() === 'POST') {
      const body = req.postDataJSON() as { quantity_used?: number };
      used += body.quantity_used ?? 1;
      reportedAt = new Date().toISOString();
      return json(route, {
        templateItemId: 'ti-tq',
        restockNeeded: true,
        restockReportedAt: reportedAt,
        quantityOnTruck: 4 - used,
        targetQuantity: 4,
        isShort: true,
      });
    }
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ab-tell-the-truck', async ({ page }) => {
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
  // The seeded member position's inventory grants and nothing more: an
  // officer's inventory.manage would add the Undo that crew cannot use.
  await signIn(page, { permissions: ['inventory.view', 'inventory.check_submit'] });
  await mockTruck(page);
  await page.goto('/inventory/checklists/my');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const tourniquets = page.getByRole('listitem').filter({ hasText: 'Tourniquets' });

  await recordShots(page, '8ab-tell-the-truck', async (shot) => {
    await shot('hook', async () => {
      await seen(page.getByRole('heading', { level: 1 })).waitFor();
      await page.waitForTimeout(2500);
    });
    await shot('open', async () => {
      const link = seen(page.getByRole('link', { name: 'Apparatus Inventory', exact: true }));
      await link.waitFor();
      await tap(page, link);
      await page.waitForURL('**/apparatus-inventory**');
      await settle(page);
      const rig = page.locator('#apparatus-select');
      await rig.waitFor();
      await tap(page, rig);
      await rig.selectOption('app-e1');
      await seen(tourniquets).waitFor();
    });
    await shot('minus', async () => {
      await centre(page, seen(tourniquets));
      const minus = seen(page.getByRole('button', { name: 'Record one Tourniquets used' }));
      await page.waitForTimeout(400);
      await tap(page, minus);
      await seen(tourniquets.getByText('3 of 4 aboard')).waitFor();
      await page.waitForTimeout(400);
      await tap(page, minus);
      await seen(tourniquets.getByText('2 of 4 aboard')).waitFor();
      if (used !== 2) throw new Error(`expected two uses posted, saw ${used}`);
    });
    await shot('report', async () => {
      const reported = seen(tourniquets.getByText(new RegExp(`Reported by ${MEMBER}`)));
      await reported.waitFor();
      await centre(page, reported);
      await page.waitForTimeout(800);
    });
  });
});
