import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief guide, Chapter 6 — Inventory › Expiring on Apparatus, the supply
 * worklist, on a landscape tablet.
 *
 * The worklist is mocked in the camelCase the equipment-check schemas
 * serialize. It is filtered by the requested window the way
 * `get_supply_overview` filters it: a position whose date falls on or before
 * the window's end, expired ones included, or one a crew reported used.
 * Every apparatus, item and lot number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = [...TEST_USER.permissions, 'inventory.manage', 'inventory.check_view'];

const day = (offset: number) => dayKey(zoneDay(offset));

interface Lot {
  id: string;
  lotNumber: string;
  expiresIn: number;
  quantity: number;
}

interface Row {
  id: string;
  item: string;
  apparatus: string;
  compartment: string;
  lot?: string;
  expiresIn?: number;
  used?: string;
  aboard?: [number, number];
  lots: Lot[];
}

const ROWS: Row[] = [
  {
    id: 'ti-narcan',
    item: 'Naloxone nasal spray 4 mg',
    apparatus: 'Medic 3',
    compartment: 'Drug box',
    lot: 'NX2204',
    expiresIn: 9,
    lots: [{ id: 'lot-nx2391', lotNumber: 'NX2391', expiresIn: 310, quantity: 6 }],
  },
  {
    id: 'ti-burn',
    item: 'Burn sheet',
    apparatus: 'Rescue 1',
    compartment: 'Compartment R2',
    lot: 'BS-0412',
    expiresIn: 14,
    lots: [],
  },
  {
    id: 'ti-glucose',
    item: 'Oral glucose gel',
    apparatus: 'Medic 3',
    compartment: 'Drug box',
    lot: 'GL540',
    expiresIn: -3,
    lots: [
      { id: 'lot-gl881', lotNumber: 'GL881', expiresIn: 200, quantity: 2 },
      { id: 'lot-gl610', lotNumber: 'GL610', expiresIn: -10, quantity: 3 },
    ],
  },
  {
    id: 'ti-tourniquet',
    item: 'Tourniquet',
    apparatus: 'Engine 1',
    compartment: 'Medical bag',
    used: 'Used two at the Route 9 crash',
    aboard: [2, 4],
    lots: [{ id: 'lot-tq', lotNumber: 'TQ-77', expiresIn: 900, quantity: 5 }],
  },
  {
    id: 'ti-iv',
    item: 'IV start kit',
    apparatus: 'Engine 2',
    compartment: 'ALS bag',
    lot: 'IV1302',
    expiresIn: 22,
    lots: [{ id: 'lot-iv1180', lotNumber: 'IV1180', expiresIn: -5, quantity: 4 }],
  },
  {
    id: 'ti-pads',
    item: 'AED pads, adult',
    apparatus: 'Engine 2',
    compartment: 'Cab',
    lot: 'PD-3318',
    expiresIn: 27,
    lots: [{ id: 'lot-pd', lotNumber: 'PD-3520', expiresIn: 610, quantity: 3 }],
  },
  {
    id: 'ti-saline',
    item: 'Saline flush 10 mL',
    apparatus: 'Medic 3',
    compartment: 'IV cabinet',
    lot: 'SF-118',
    expiresIn: 41,
    lots: [{ id: 'lot-sf', lotNumber: 'SF-204', expiresIn: 400, quantity: 12 }],
  },
  {
    id: 'ti-eyewash',
    item: 'Eye wash bottle',
    apparatus: 'Engine 1',
    compartment: 'Compartment L1',
    lot: 'EW-09',
    expiresIn: 75,
    lots: [],
  },
];

const item = (row: Row) => {
  const readyLots = row.lots.map((lot) => ({
    id: lot.id,
    lotNumber: lot.lotNumber,
    expirationDate: day(lot.expiresIn),
    quantity: lot.quantity,
    isExpired: lot.expiresIn < 0,
  }));
  return {
    templateItemId: row.id,
    itemName: row.item,
    compartmentName: row.compartment,
    templateId: 'tpl-daily',
    templateName: 'Daily truck check',
    apparatusId: `app-${row.apparatus.toLowerCase().replace(/\s+/g, '-')}`,
    apparatusName: row.apparatus,
    lotNumber: row.lot,
    expirationDate: row.expiresIn === undefined ? undefined : day(row.expiresIn),
    daysUntilExpiration: row.expiresIn,
    isExpired: row.expiresIn !== undefined && row.expiresIn < 0,
    restockNeeded: Boolean(row.used),
    restockNote: row.used,
    restockReportedAt: row.used ? zoneDay(-1).toISOString() : undefined,
    quantityOnTruck: row.aboard?.[0],
    targetQuantity: row.aboard?.[1],
    isShort: row.aboard ? row.aboard[0] < row.aboard[1] : false,
    inventoryItemId: `inv-${row.id}`,
    inventoryItemName: row.item,
    readyStock: readyLots.filter((lot) => !lot.isExpired).reduce((sum, lot) => sum + lot.quantity, 0),
    readyLots,
  };
};

const overview = (daysAhead: number) => {
  const items = ROWS.filter((row) => row.used || (row.expiresIn !== undefined && row.expiresIn <= daysAhead)).map(item);
  return { daysAhead, total: items.length, items };
};

async function mock(page: Page, windows: number[]) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/equipment-checks/supply/expiring-items**', (route: Route) => {
    const daysAhead = Number(new URL(route.request().url()).searchParams.get('days_ahead') ?? '30');
    windows.push(daysAhead);
    return json(route, overview(daysAhead));
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-10-expiring', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const windows: number[] = [];
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, windows);
  await page.goto('/inventory/admin/checklists/supply');

  const main = page.getByRole('main');
  const filters = main.getByRole('group', { name: 'Filter items' });
  const row = (name: string) => main.getByRole('listitem').filter({ hasText: name });
  await expect(main.getByRole('heading', { name: 'Expiring on Apparatus' })).toBeVisible();
  await expect(row('Burn sheet')).toBeVisible();
  await settle(page);

  await recordShots(page, '04-chief-10-expiring', async (shot) => {
    await shot('page', async () => {
      await expect(row('Tourniquet').getByText('Reported used')).toBeVisible();
      await expect(row('Tourniquet').getByText('2 of 4 aboard')).toBeVisible();
      await expect(row('Oral glucose gel').getByText('Expired', { exact: true })).toBeVisible();
      await expect(row('Saline flush 10 mL')).toHaveCount(0);
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'Expiring on Apparatus' }));
    });

    await shot('stock', async () => {
      const ready = row('Naloxone nasal spray 4 mg');
      await expect(ready.getByText('6 ready')).toBeVisible();
      await centre(page, ready);
    });

    await shot('jobs', async () => {
      const none = row('Burn sheet');
      await expect(none.getByText('No stock')).toBeVisible();
      await centre(page, none);
    });

    await shot('filters', async () => {
      await tap(page, filters.getByRole('button', { name: /^Needs restock/ }));
      await expect(row('Naloxone nasal spray 4 mg')).toHaveCount(0);
      await expect(row('Burn sheet')).toBeVisible();
      await expect(row('IV start kit')).toBeVisible();
      await settle(page);
    });

    await shot('window', async () => {
      await tap(page, filters.getByRole('button', { name: /^All/ }));
      await tap(page, main.getByRole('group', { name: 'Look ahead' }).getByRole('button', { name: '90d' }));
      await expect(row('Eye wash bottle')).toBeVisible();
      await expect(row('Saline flush 10 mL')).toBeVisible();
      expect(windows.at(-1)).toBe(90);
      await settle(page);
    });

    await shot('expired', async () => {
      const glucose = row('Oral glucose gel');
      await tap(page, glucose.getByRole('button', { name: /^2 lots/ }));
      const stale = glucose.getByTitle('Expired — cannot be deployed');
      await expect(stale).toContainText('GL610');
      await expect(glucose.getByText('2 ready')).toBeVisible();
      await settle(page);
      await centre(page, glucose);
    });

    await shot('weekly', async () => {
      await tap(page, main.getByRole('button', { name: 'By apparatus' }));
      const engine = main.getByRole('region', { name: 'Engine 1' });
      await expect(engine).toBeVisible();
      await expect(main.getByRole('region', { name: 'Medic 3' })).toBeVisible();
      await settle(page);
      await centre(page, engine);
    });
  });
});
