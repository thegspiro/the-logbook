import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoned, zoneDay } from '../../lib/recorder';

/**
 * Short 8AK — "The Seal Says Nothing Was Touched — Not That It's Full".
 *
 * On a phone, as a crew member: My Checklists → Medic 2's start-of-shift
 * check. The Jump Bag is sealed. Its morphine was three short at the last
 * count, and the counter opens on that carried 3 of 6. The tag matches the
 * last count's (`GET .../last-seals`), so one tap clears the three counted
 * positions; the seal accepts the carried figures rather than filling the
 * bag, which `EquipmentCheckFormSeals.test.tsx` proves for the payload. The epinephrine's expiry and the oxygen cylinder's pressure are still
 * asked. Then the Airway Bag, whose tag differs from the last count's: the
 * seal is recorded and the contents are counted by hand.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const TODAY = zoneDay(0);

const position = (id: string, compartmentId: string, name: string, sortOrder: number, extra: object) => ({
  id,
  compartmentId,
  name,
  sortOrder,
  checkType: 'count',
  isRequired: true,
  hasExpiration: false,
  expirationWarningDays: 30,
  ...extra,
});

const count = (required: number, aboard = required) => ({
  checkType: 'count',
  requiredQuantity: required,
  expectedQuantity: required,
  quantityOnTruck: aboard,
});

const template = {
  id: 'tmpl-m2',
  organizationId: 'org-1',
  name: 'Medic 2 Daily',
  checkTiming: 'start_of_shift',
  apparatusId: 'app-m2',
  isActive: true,
  sortOrder: 0,
  contentRevision: 3,
  compartments: [
    {
      id: 'bag-jump',
      templateId: 'tmpl-m2',
      name: 'Jump Bag',
      sortOrder: 0,
      isSealed: true,
      items: [
        position('ti-morphine', 'bag-jump', 'Morphine 10 mg', 0, count(6, 3)),
        position('ti-midaz', 'bag-jump', 'Midazolam 5 mg', 1, count(4)),
        position('ti-narcan', 'bag-jump', 'Naloxone 2 mg', 2, count(4)),
        position('ti-epi', 'bag-jump', 'Epinephrine 1 mg', 3, {
          checkType: 'expiry',
          hasExpiration: true,
          expirationDate: '2027-06-30',
        }),
        position('ti-o2', 'bag-jump', 'Portable O2 cylinder', 4, {
          checkType: 'level',
          minLevel: 1000,
          levelUnit: 'psi',
        }),
      ],
    },
    {
      id: 'bag-airway',
      templateId: 'tmpl-m2',
      name: 'Airway Bag',
      sortOrder: 1,
      isSealed: true,
      items: [
        position('ti-ett', 'bag-airway', 'ET tubes (set)', 0, count(1)),
        position('ti-igel', 'bag-airway', 'i-gel airways', 1, count(3)),
        position('ti-bvm', 'bag-airway', 'Adult BVM', 2, count(1)),
      ],
    },
  ],
};

const LAST = zoned(zoneDay(-1), 7, 40).toISOString();

async function mockCheck(page: Page) {
  await page.route('**/api/v1/equipment-checks/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/equipment-checks', '');
    if (path === '/my-checklists')
      return json(route, [
        {
          shiftId: 'shift-today',
          shiftDate: TODAY,
          apparatusName: 'Medic 2',
          templateId: 'tmpl-m2',
          templateName: 'Medic 2 Daily',
          checkTiming: 'start_of_shift',
          status: 'pending',
          totalItems: 8,
          completedItems: 0,
          isOverdue: false,
        },
      ]);
    if (path === '/templates/tmpl-m2') return json(route, template);
    if (path === '/templates/tmpl-m2/last-seals')
      return json(route, {
        'bag-jump': { sealNumber: 'M2-40817', intact: true, checkedAt: LAST },
        'bag-airway': { sealNumber: 'A-2210', intact: true, checkedAt: LAST },
      });
    if (path === '/templates/tmpl-m2/last-results')
      return json(route, {
        'ti-morphine': { status: 'fail', quantity_found: 3 },
        'ti-midaz': { status: 'pass', quantity_found: 4 },
        'ti-narcan': { status: 'pass', quantity_found: 4 },
      });
    return json(route, []);
  });
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ak-seal-not-full', async ({ page }) => {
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
  await prepare(page);
  await signIn(page, { permissions: ['inventory.view', 'inventory.check_submit'] });
  await mockCheck(page);
  await page.goto('/inventory/checklists/my');
  await settle(page);

  await recordShots(page, '8ak-seal-not-full', async (shot) => {
    await shot('hook', async () => {
      const start = seen(page.getByRole('button', { name: 'Open checklist' }));
      await start.waitFor();
      await page.waitForTimeout(900);
      await tap(page, start);
      const panel = seen(page.getByText('Tamper seal'));
      await panel.waitFor();
      await centre(page, panel);
      await page.waitForTimeout(1500);
    });
    await shot('short', async () => {
      const morphine = seen(page.getByLabel('Morphine 10 mg quantity found'));
      await centre(page, morphine);
      if ((await morphine.inputValue()) !== '3') throw new Error('the carried morphine count is not on screen');
      await page.waitForTimeout(2500);
    });
    await shot('clear', async () => {
      const clear = seen(page.getByRole('button', { name: /Seal intact — clear 3 checks/ }));
      await centre(page, clear);
      await page.waitForTimeout(900);
      await tap(page, clear);
      const cleared = seen(page.getByText(/3 contents checks cleared by the seal/));
      await cleared.waitFor();
      await centre(page, cleared);
      await page.waitForTimeout(3000);
    });
    await shot('still-asked', async () => {
      const o2 = seen(page.getByText('Portable O2 cylinder'));
      await centre(page, o2);
      await page.waitForTimeout(2500);
    });
    await shot('broken', async () => {
      const field = page.locator('#seal-airway-bag');
      await centre(page, field);
      await tap(page, field);
      await field.fill('');
      await field.pressSequentially('A-2291', { delay: 90 });
      await seen(page.getByText(/Different from the last count \(A-2210\)/)).waitFor();
      await page.waitForTimeout(900);
      const record = seen(page.getByRole('button', { name: 'Record seal', exact: true }));
      await tap(page, record);
      await seen(page.getByText(/Count the contents below — this seal does not stand in for them/)).waitFor();
      await page.waitForTimeout(2000);
    });
  });
});
