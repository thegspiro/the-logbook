import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AQ — "Thread Colour on a Brass Plate".
 *
 * On a phone. First as a member in the store: the engraved plaque offers "Add
 * name engraving" and previews the name as cut metal, with no thread; the
 * embroidered polo offers "Add name embroidery" and previews the name in its
 * navy thread. Then as the quartermaster, the plaque's product form: "How is
 * it applied?" set to Embroidered shows the Thread color picker, and Engraved
 * takes it away (both asserted). Nothing is saved.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const PLAQUE = {
  id: 'p-plaque',
  name: 'Service Award Plaque',
  description: 'Walnut with a brass plate',
  imageUrl: null,
  category: 'Awards',
  price: '45.00',
  isTaxable: true,
  requiresVariant: false,
  maxPerMember: null,
  personalizationEnabled: true,
  personalizationRequired: false,
  personalizationLabel: null,
  personalizationMaxLength: 20,
  personalizationPrice: '8.00',
  personalizationThreadColor: 'gold',
  personalizationThreadColorHex: '#c8a02c',
  personalizationMethod: 'engraving',
  availableQuantity: null,
  isAvailable: true,
  variants: [],
};
const POLO = {
  ...PLAQUE,
  id: 'p-polo',
  name: 'Station Polo',
  description: 'Navy performance polo',
  category: 'Uniforms',
  price: '32.00',
  personalizationPrice: '6.00',
  personalizationThreadColor: 'white',
  personalizationThreadColorHex: '#f5f5f4',
  personalizationMethod: 'embroidery',
};

const STOREFRONT = {
  isEnabled: true,
  storeName: 'Department Store',
  tagline: 'Uniforms, awards and gear',
  currency: 'USD',
  showOpenOrderBanner: true,
  allowPickup: true,
  allowShipping: false,
  pickupLocation: 'Station 1',
  shippingFlatRate: '0',
  taxRate: '0',
  acceptedPaymentMethods: ['cash'],
  paymentMethods: [{ method: 'cash', label: 'Cash', handle: null, instructions: 'To the quartermaster at Station 1' }],
  paymentPolicy: 'none',
  sendsOrderConfirmation: true,
  otherOpenWindows: [],
  window: {
    id: 'w1',
    name: 'Winter Awards Order',
    opensAt: '2026-12-01T00:00:00Z',
    closesAt: '2026-12-20T00:00:00Z',
    expectedDeliveryDate: '2027-01-15',
  },
  products: [PLAQUE, POLO],
};

const ADMIN_PLAQUE = {
  ...PLAQUE,
  organizationId: 'org-1',
  sku: 'AWD-PLQ',
  cost: '28.00',
  status: 'active',
  trackStock: false,
  stockQuantity: null,
  sortOrder: 1,
  internalNotes: null,
  hasImage: false,
  createdAt: '2026-11-01T14:00:00Z',
  updatedAt: '2026-11-01T14:00:00Z',
};

const DASHBOARD = {
  isEnabled: true,
  activeWindow: null,
  newOrderCount: 0,
  openOrderCount: 0,
  awaitingPaymentCount: 0,
  pendingVerificationCount: 0,
  readyForPickupCount: 0,
  outstandingBalance: '0.00',
  collectedThisWindow: '0.00',
  activeProductCount: 2,
  statusCounts: {},
  recentActivity: [],
  recentOrders: [],
};

let saved = 0;

async function mockStore(page: Page) {
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      enabled_modules: ['training', 'inventory', 'scheduling', 'communications', 'storefront'],
      module_settings: { storefront: true, inventory: true },
      configured: true,
    })
  );
  await page.route('**/api/v1/store/storefront**', (route) => json(route, STOREFRONT));
  await page.route('**/api/v1/store/permissions', (route) =>
    json(route, { can_view: true, can_order: true, can_manage: true })
  );
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, []));
  await page.route('**/api/v1/store/dashboard', (route) => json(route, DASHBOARD));
  await page.route('**/api/v1/store/products**', (route) => {
    if (route.request().method() !== 'GET') saved += 1;
    return json(route, [ADMIN_PLAQUE]);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8aq-thread-colour', async ({ page }) => {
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
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'storefront.view', 'storefront.manage', 'inventory.view'],
  });
  await mockStore(page);
  await page.goto('/store');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = (name: string) => seen(page.locator('.card', { has: page.getByRole('heading', { name }) }));

  await recordShots(page, '8aq-thread-colour', async (shot) => {
    await shot('plate', async () => {
      const plaque = card('Service Award Plaque');
      await plaque.waitFor();
      await centre(page, plaque);
      await tap(page, seen(plaque.getByText('Add name engraving')));
      const input = seen(plaque.getByRole('textbox', { name: 'Add name engraving' }));
      await input.pressSequentially('Capt. R. Alvarez', { delay: 80 });
      await seen(plaque.getByText('Preview')).waitFor();
      await centre(page, seen(plaque.getByText('Preview')));
      await page.waitForTimeout(800);
    });
    await shot('polo', async () => {
      const polo = card('Station Polo');
      await centre(page, polo);
      await tap(page, seen(polo.getByText('Add name embroidery')));
      const input = seen(polo.getByRole('textbox', { name: 'Add name embroidery' }));
      await input.pressSequentially('R. Alvarez', { delay: 80 });
      await centre(page, seen(polo.getByText('Preview')));
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await page.goto('/inventory/admin/store?tab=catalog');
        await seen(page.getByRole('heading', { name: 'Service Award Plaque' })).waitFor();
      });
    });
    await shot('split', async () => {
      const row = seen(
        page.locator('.card-secondary', { has: page.getByRole('heading', { name: 'Service Award Plaque' }) })
      );
      await centre(page, row);
      await tap(page, seen(row.getByRole('button', { name: 'Edit' })));
      const dialog = page.getByRole('dialog');
      const embroidered = seen(dialog.getByRole('radio', { name: /Embroidered/ }));
      await centre(page, embroidered);
      await tap(page, embroidered);
      const thread = seen(dialog.getByText('Thread color', { exact: true }));
      await thread.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, seen(dialog.getByRole('radio', { name: /Engraved/ })));
      await thread.waitFor({ state: 'hidden' });
      await page.waitForTimeout(1500);
      if (saved !== 0) throw new Error('the product was saved');
    });
  });
});
