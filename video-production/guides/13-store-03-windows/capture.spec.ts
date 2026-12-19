import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, offCamera, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  FALL_WINDOW,
  PERMISSIONS,
  emptyDashboard,
  product,
  settings,
  storefront,
  variant,
} from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 4 — "Order Windows", on a landscape tablet.
 *
 * Last spring's window is fulfilled. The quartermaster creates "Fall Apparel
 * 2027" over the whole active catalog with a closing time, delivery date and
 * pickup note, saves it as a draft and opens it with the membership emailed
 * (the open request is asserted). A second window offers only the Class B
 * polo and pants and is scheduled to open and close itself (the create
 * payload is asserted, and the list reads Scheduled). Two weeks later the
 * member store shows both windows with a switcher. Every name and number is
 * invented. The browser clock is fixed at 9 AM on Wednesday, September 1,
 * 2027, then moved to Tuesday, September 14 for the member store.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-01T00:00:00Z'), 9, 0);
const LATER = zoned(new Date('2027-09-14T00:00:00Z'), 19, 30);

const SHIRT = product('prd-shirt', 'Department Job Shirt', '45.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL'].map((label, i) => variant('prd-shirt', label, i)),
});
const HOODIE = product('prd-hoodie', 'Station Hoodie', '40.00');
const COIN = product('prd-coin', 'Challenge Coin', '15.00', { category: 'Keepsakes' });
const POLO = product('prd-polo', 'Class B Polo', '38.00', {
  category: 'Uniforms',
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL', '2XL'].map((label, i) => variant('prd-polo', label, i)),
});
const PANTS = product('prd-pants', 'Uniform Pants', '52.00', {
  category: 'Uniforms',
  requiresVariant: true,
  variants: ['30', '32', '34', '36', '38'].map((label, i) => variant('prd-pants', label, i)),
});
const CATALOG = [SHIRT, HOODIE, COIN, POLO, PANTS];

const orderWindow = (id: string, name: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  description: null as string | null,
  status,
  opensAt: null as string | null,
  closesAt: null as string | null,
  autoOpen: false,
  autoClose: false,
  expectedDeliveryDate: null as string | null,
  vendorName: null,
  vendorReference: null,
  vendorOrderedAt: null,
  pickupInstructions: null as string | null,
  includeAllProducts: true,
  notifyOnOpen: true,
  openedAt: null,
  closedAt: null,
  cancelledAt: null as string | null,
  notes: null,
  hasOrders: false,
  orderCount: 0,
  totalSales: '0.00',
  outstandingBalance: '0.00',
  offerings: [] as Record<string, unknown>[],
  ...extra,
});

const SPRING = orderWindow('win-spring27', 'Spring Apparel 2027', 'fulfilled', {
  opensAt: '2027-03-01T14:00:00Z',
  closesAt: '2027-03-15T04:59:00Z',
  expectedDeliveryDate: '2027-04-20',
  hasOrders: true,
  orderCount: 22,
  totalSales: '1184.00',
});

// A window that took orders and is then called off. One order has money
// recorded, so the first cancel is refused with the backend's own message.
const PARTY = orderWindow('win-party', 'Retirement Party Shirts', 'open', {
  opensAt: '2027-08-23T13:00:00Z',
  closesAt: '2027-09-08T04:59:00Z',
  hasOrders: true,
  orderCount: 6,
  totalSales: '150.00',
  outstandingBalance: '125.00',
});
const PAID_ORDER = 'ORD-2027-0141';

const CLASS_B = {
  id: 'win-classb',
  name: 'Class B Uniforms',
  description: 'Polos and pants for the new probationary members.',
  opensAt: '2027-09-13T13:00:00Z',
  closesAt: '2027-09-27T04:59:00Z',
  expectedDeliveryDate: '2027-10-29',
  pickupInstructions: 'Pick up at the Station 1 office on drill night.',
};

const state = {
  windows: [SPRING] as ReturnType<typeof orderWindow>[],
  created: [] as Record<string, unknown>[],
  opened: null as null | Record<string, unknown>,
  cancels: 0,
  paidOrders: [PAID_ORDER],
};

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, emptyDashboard));
  await page.route('**/api/v1/store/settings', (route) => json(route, settings({ isEnabled: true })));
  await page.route('**/api/v1/store/products**', (route) => json(route, CATALOG));
  await page.route(
    (url) => url.pathname === '/api/v1/store/windows',
    (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return json(route, [...state.windows].reverse());
      const body = request.postDataJSON() as Record<string, unknown>;
      state.created.push(body);
      const id = state.created.length === 1 ? FALL_WINDOW.id : CLASS_B.id;
      const created = orderWindow(id, String(body.name), body.opensAt ? 'scheduled' : 'draft', {
        description: body.description as string | null,
        opensAt: body.opensAt as string | null,
        closesAt: body.closesAt as string | null,
        autoOpen: body.autoOpen,
        autoClose: body.autoClose,
        expectedDeliveryDate: body.expectedDeliveryDate as string | null,
        pickupInstructions: body.pickupInstructions as string | null,
        includeAllProducts: body.includeAllProducts,
        offerings: body.offerings as Record<string, unknown>[],
      });
      state.windows = [...state.windows, created];
      return json(route, created);
    }
  );
  await page.route('**/api/v1/store/windows/*/open', (route) => {
    state.opened = route.request().postDataJSON() as Record<string, unknown>;
    state.windows = state.windows.map((w) =>
      w.id === FALL_WINDOW.id ? { ...w, status: 'open', opensAt: '2027-09-01T14:05:00Z' } : w
    );
    return json(
      route,
      state.windows.find((w) => w.id === FALL_WINDOW.id)
    );
  });
  await page.route('**/api/v1/store/windows/*/cancel', (route) => {
    state.cancels += 1;
    if (state.paidOrders.length > 0) {
      return json(
        route,
        {
          detail: `These orders have money recorded or a payment report waiting: ${state.paidOrders.join(', ')}. Refund or settle them before cancelling the window.`,
        },
        400
      );
    }
    state.windows = state.windows.map((w) =>
      w.id === PARTY.id ? { ...w, status: 'cancelled', cancelledAt: '2027-09-01T13:20:00Z', orderCount: 0 } : w
    );
    return json(
      route,
      state.windows.find((w) => w.id === PARTY.id)
    );
  });
  await page.route('**/api/v1/store/storefront**', (route) => {
    const classB = new URL(route.request().url()).searchParams.get('window_id') === CLASS_B.id;
    return json(
      route,
      classB
        ? storefront([POLO, PANTS], { window: CLASS_B, otherOpenWindows: [FALL_WINDOW] })
        : storefront([SHIRT, HOODIE, COIN, POLO, PANTS], { otherOpenWindows: [CLASS_B] })
    );
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-03-windows', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const newWindow = main.getByRole('button', { name: 'New order window' });
  await newWindow.waitFor();
  const card = (name: string) => main.locator('article').filter({ hasText: name });
  const form = page.getByRole('dialog', { name: /order window$/ });
  const field = (id: string) => form.locator(`#${id}`);

  await recordShots(page, '13-store-03-windows', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card(SPRING.name));
    });
    await shot('model', async () => {
      await page.waitForTimeout(800);
    });
    await shot('new', async () => {
      await tap(page, newWindow);
      await field('window-name').waitFor();
      await field('window-name').pressSequentially(FALL_WINDOW.name, { delay: 40 });
      await field('window-description').pressSequentially(FALL_WINDOW.description, { delay: 20 });
    });
    await shot('dates', async () => {
      await centre(page, field('window-closes'));
      await field('window-closes').fill('2027-09-20T23:59');
    });
    await shot('delivery', async () => {
      await centre(page, field('window-delivery'));
      await field('window-delivery').fill(FALL_WINDOW.expectedDeliveryDate);
      await field('window-pickup').pressSequentially(FALL_WINDOW.pickupInstructions, { delay: 20 });
    });
    await shot('all', async () => {
      const all = form.getByRole('checkbox', { name: 'Offer every active catalog item' });
      await centre(page, all);
      await expect(all).toBeChecked();
    });
    await shot('save', async () => {
      await tap(page, form.getByRole('button', { name: 'Save window' }));
      await page.getByText('Order window created').waitFor();
      await card(FALL_WINDOW.name).getByText('Draft', { exact: true }).waitFor();
      await centre(page, card(FALL_WINDOW.name));
    });
    const transition = page.getByRole('dialog', { name: 'Open ordering' });
    await shot('open', async () => {
      await tap(page, card(FALL_WINDOW.name).getByRole('button', { name: 'Open ordering' }));
      const email = transition.getByRole('checkbox', { name: 'Email the membership' });
      await email.waitFor();
      if (!(await email.isChecked())) await tap(page, email);
      await expect(email).toBeChecked();
    });
    await shot('opened', async () => {
      await tap(page, transition.getByRole('button', { name: 'Open ordering' }));
      await page.getByText('Ordering is open').first().waitFor();
      await card(FALL_WINDOW.name).getByText('Open', { exact: true }).waitFor();
    });
    await shot('subset', async () => {
      await tap(page, newWindow);
      await field('window-name').waitFor();
      await field('window-name').pressSequentially(CLASS_B.name, { delay: 40 });
      const all = form.getByRole('checkbox', { name: 'Offer every active catalog item' });
      await centre(page, all);
      await tap(page, all);
      await tap(page, form.getByRole('checkbox', { name: POLO.name }));
      await tap(page, form.getByRole('checkbox', { name: PANTS.name }));
    });
    await shot('auto', async () => {
      await centre(page, field('window-opens'));
      await field('window-opens').fill('2027-09-13T08:00');
      await field('window-closes').fill('2027-09-26T23:59');
      // Both boxes start ticked; the shot shows them rather than clicking them.
      const autoOpen = form.getByRole('checkbox', { name: 'Open automatically at the scheduled time' });
      await centre(page, autoOpen);
      await expect(autoOpen).toBeChecked();
      await expect(form.getByRole('checkbox', { name: 'Close automatically at the scheduled time' })).toBeChecked();
    });
    await shot('scheduled', async () => {
      await tap(page, form.getByRole('button', { name: 'Save window' }));
      await card(CLASS_B.name).getByText('Scheduled', { exact: true }).waitFor();
      await centre(page, card(CLASS_B.name));
    });
    await shot(
      'past',
      async () => {
        await page.waitForTimeout(800);
      },
      async () => {
        state.windows = [...state.windows, PARTY];
        await page.reload();
        await card(PARTY.name).waitFor();
        await settle(page);
      }
    );
    const confirmCancel = page.getByRole('dialog', { name: `Cancel ${PARTY.name}?` });
    await shot('cancel', async () => {
      await centre(page, card(PARTY.name));
      await expect(card(CLASS_B.name).getByRole('button', { name: 'Delete' })).toBeVisible();
      await expect(card(PARTY.name).getByRole('button', { name: 'Delete' })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await tap(page, card(PARTY.name).getByRole('button', { name: 'Cancel window' }));
      await confirmCancel.waitFor();
      await settle(page);
    });
    await shot(
      'refused',
      async () => {
        await tap(page, confirmCancel.getByRole('button', { name: 'Cancel window' }));
        await page.getByText(`waiting: ${PAID_ORDER}. Refund or settle them`).first().waitFor();
        await expect(card(PARTY.name).getByText('Open', { exact: true })).toBeVisible();
      },
      async () => {
        // The paid order is refunded off camera; this chapter is about windows.
        state.paidOrders = [];
      }
    );
    await shot('cancelled', async () => {
      await tap(page, card(PARTY.name).getByRole('button', { name: 'Cancel window' }));
      await confirmCancel.waitFor();
      await page.waitForTimeout(600);
      await tap(page, confirmCancel.getByRole('button', { name: 'Cancel window' }));
      await page.getByText(`${PARTY.name} cancelled`).first().waitFor();
      await card(PARTY.name).getByText('Cancelled', { exact: true }).waitFor();
      await expect(card(PARTY.name).getByRole('button', { name: 'Cancel window' })).toHaveCount(0);
    });
    await shot('member', async () => {
      await offCamera(async () => {
        await page.clock.setFixedTime(LATER);
        await page.goto('/store');
        await settle(page);
      });
      await main.locator('#active-window').waitFor();
      await centre(page, main.locator('#active-window'));
    });
    await shot('switch', async () => {
      await choose(page, main.locator('#active-window'), CLASS_B.id);
      await main.getByText(POLO.name).first().waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.created[0]).toMatchObject({
    name: FALL_WINDOW.name,
    includeAllProducts: true,
    expectedDeliveryDate: FALL_WINDOW.expectedDeliveryDate,
  });
  expect(state.created[0]).not.toHaveProperty('opensAt');
  expect(state.opened).toMatchObject({ notifyMembers: true });
  expect(state.cancels).toBe(2);
  expect(state.created[1]).toMatchObject({
    name: CLASS_B.name,
    includeAllProducts: false,
    autoOpen: true,
    autoClose: true,
    offerings: [
      { productId: POLO.id, sortOrder: 0 },
      { productId: PANTS.id, sortOrder: 1 },
    ],
  });
});
