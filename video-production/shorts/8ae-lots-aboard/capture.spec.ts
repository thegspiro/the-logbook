import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AE — "Three Boxes, Three Expiry Dates, One Bracket".
 *
 * On a phone, with the crew's inventory grants. Apparatus Inventory, Engine 1:
 * the epinephrine position holds three lots, and the row reports the soonest
 * one's number and date. The lots sheet lists all three, soonest first. The
 * soonest box is corrected to a new lot number, date and count in one save;
 * the PUT is asserted to carry all three, and the row moves on to the next
 * soonest lot.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const day = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString().slice(0, 10);
const SOON = iso(19);
const MID = iso(262);
const LATE = iso(441);
const NEW_DATE = iso(470);

type Lot = { id: string; lotNumber: string; expirationDate: string; quantity: number; isExpired: boolean };
let lots: Lot[] = [
  { id: 'lot-a', lotNumber: 'EP2291', expirationDate: SOON, quantity: 1, isExpired: false },
  { id: 'lot-b', lotNumber: 'EP3307', expirationDate: MID, quantity: 2, isExpired: false },
  { id: 'lot-c', lotNumber: 'EP3410', expirationDate: LATE, quantity: 1, isExpired: false },
];
let put: Record<string, unknown> | null = null;

const sorted = () => [...lots].sort((a, b) => a.expirationDate.localeCompare(b.expirationDate));
const plain = (id: string, name: string, target: number) => ({
  templateItemId: id,
  itemName: name,
  targetQuantity: target,
  quantityOnTruck: target,
  isShort: false,
  deployedLots: [],
  isExpired: false,
  restockNeeded: false,
  readyStock: 0,
  readyLots: [],
});
const epi = () => {
  const first = sorted()[0];
  return {
    ...plain('ti-epi', 'Epinephrine 1 mg/10 mL', 4),
    lotNumber: first?.lotNumber,
    expirationDate: first?.expirationDate,
    deployedLots: sorted(),
  };
};
const deployed = () => ({
  templateItemId: 'ti-epi',
  itemName: 'Epinephrine 1 mg/10 mL',
  targetQuantity: 4,
  quantityOnTruck: lots.reduce((n, l) => n + l.quantity, 0),
  isShort: false,
  lots: sorted(),
});

async function mockTruck(page: Page) {
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, { options: [{ id: 'app-e1', unit_number: 'Engine 1', name: 'Engine 1', source: 'apparatus' }] })
  );
  await page.route('**/api/v1/equipment-checks/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/equipment-checks', '');
    if (path === '/apparatus/app-e1/inventory')
      return json(route, {
        apparatusId: 'app-e1',
        apparatusName: 'Engine 1',
        compartments: [
          {
            compartmentId: 'cmp-drug',
            compartmentName: 'Drug box',
            items: [
              plain('ti-asa', 'Aspirin 81 mg (bottles)', 1),
              epi(),
              plain('ti-glucose', 'Oral glucose', 2),
              plain('ti-ntg', 'Nitroglycerin spray', 1),
            ],
          },
        ],
      });
    if (path === '/items/ti-epi/deployed-lots') return json(route, deployed());
    if (path === '/items/ti-epi/deployed-lots/lot-a' && req.method() === 'PUT') {
      put = req.postDataJSON() as Record<string, unknown>;
      lots = lots.map((l) =>
        l.id === 'lot-a'
          ? {
              ...l,
              lotNumber: String(put?.lot_number),
              expirationDate: String(put?.expiration_date),
              quantity: Number(put?.quantity),
            }
          : l
      );
      return json(route, deployed());
    }
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ae-lots-aboard', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['inventory.view', 'inventory.check_submit'] });
  await mockTruck(page);
  await page.goto('/inventory/checklists/apparatus-inventory');
  await settle(page);
  const rig = page.locator('#apparatus-select');
  await rig.waitFor();
  await rig.selectOption('app-e1');

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const row = page.getByRole('listitem').filter({ hasText: 'Epinephrine 1 mg/10 mL' });
  const sheet = page.locator('.modal-overlay').filter({ hasText: 'Soonest to expire first' });

  await recordShots(page, '8ae-lots-aboard', async (shot) => {
    await shot('hook', async () => {
      await seen(row).waitFor();
      await centre(page, seen(row));
      await page.waitForTimeout(1500);
    });
    await shot('lots', async () => {
      await tap(page, seen(row.getByRole('button', { name: /3 lots/ })));
      await seen(sheet.getByText('EP3410')).waitFor();
      await page.waitForTimeout(1500);
    });
    await shot('soonest', async () => {
      await seen(sheet.getByText('EP2291')).waitFor();
      await page.waitForTimeout(2500);
    });
    await shot('correct', async () => {
      const first = sheet.locator('.rounded-lg.border').filter({ hasText: 'EP2291' });
      await tap(page, seen(first.getByRole('button', { name: 'Correct' })));
      const lotNo = seen(sheet.getByLabel('Lot #'));
      await tap(page, lotNo);
      await lotNo.fill('EP3522');
      await page.waitForTimeout(300);
      await seen(sheet.getByLabel('Expiration')).fill(NEW_DATE);
      await page.waitForTimeout(300);
      const qty = seen(sheet.getByLabel('Quantity'));
      await tap(page, qty);
      await qty.fill('1');
      await page.waitForTimeout(400);
      await tap(page, seen(sheet.getByRole('button', { name: 'Save' })));
      await seen(sheet.getByText('EP3522')).waitFor();
      if (put?.lot_number !== 'EP3522' || put.expiration_date !== NEW_DATE || put.quantity !== 1)
        throw new Error(`correction sent ${JSON.stringify(put)}`);
      await page.waitForTimeout(1200);
      await tap(page, seen(sheet.getByRole('button', { name: 'Close' })));
      await seen(row.getByText('EP3307')).waitFor();
      await centre(page, seen(row));
      await page.waitForTimeout(1500);
    });
  });
});
