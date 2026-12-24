import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  PERMISSIONS,
  emptyDashboard,
  product,
  settings,
  storefront,
  variant,
  type Product,
} from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 3 — "The Catalog", on a landscape tablet.
 *
 * The catalog already holds an engraved challenge coin and a hoodie. The
 * quartermaster adds the job shirt as a draft: $45, taxable, two per member,
 * a $22.50 department cost, six sizes with 2XL and 3XL at plus $3, and gold
 * embroidery for a name of up to 20 characters at $8 (the create payload is
 * asserted). A photo is uploaded from the edit dialog and shown on reopening,
 * and the item is set active. The coin shows the engraving panel with no
 * thread colour. In the member store, two shirts with different names become
 * two cart lines. Every name and number is invented. The browser clock is
 * fixed at 9 AM on Wednesday, September 1, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-01T00:00:00Z'), 9, 0);
const PHOTO = readFileSync(join(__dirname, 'job-shirt.png'));
const SHIRT_ID = 'prd-shirt';
const SHIRT = 'Department Job Shirt';
const SIZES: [string, string][] = [
  ['S', ''],
  ['M', ''],
  ['L', ''],
  ['XL', ''],
  ['2XL', '3'],
  ['3XL', '3'],
];

const COIN = product('prd-coin', 'Challenge Coin', '15.00', {
  category: 'Keepsakes',
  isTaxable: false,
  personalizationEnabled: true,
  personalizationLabel: 'Name to engrave',
  personalizationMaxLength: 18,
  personalizationPrice: '5.00',
  personalizationMethod: 'engraving',
});
const HOODIE = product('prd-hoodie', 'Station Hoodie', '40.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL', '2XL'].map((label, i) => variant('prd-hoodie', label, i)),
});

const state = {
  products: [COIN, HOODIE] as Product[],
  created: null as null | Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  uploads: 0,
};

const shirtFrom = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const variants = (body.variants as { label: string; priceDelta: number }[]).map((v, i) =>
    variant(SHIRT_ID, v.label, i, Number(v.priceDelta).toFixed(2))
  );
  return product(SHIRT_ID, String(body.name), Number(body.price).toFixed(2), {
    cost: body.cost === null ? null : Number(body.cost).toFixed(2),
    isTaxable: body.isTaxable,
    status: body.status,
    maxPerMember: body.maxPerMember,
    requiresVariant: body.requiresVariant,
    personalizationEnabled: body.personalizationEnabled,
    personalizationLabel: body.personalizationLabel,
    personalizationMaxLength: body.personalizationMaxLength,
    personalizationPrice: Number(body.personalizationPrice).toFixed(2),
    personalizationThreadColor: body.personalizationThreadColor,
    personalizationMethod: body.personalizationMethod,
    variants,
    ...extra,
  });
};

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, emptyDashboard));
  await page.route('**/api/v1/store/settings', (route) => json(route, settings({ isEnabled: true })));
  await page.route(
    (url) => url.pathname === '/api/v1/store/products',
    (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.created = body;
        const created = shirtFrom(body);
        state.products = [...state.products, created];
        return json(route, created);
      }
      return json(route, state.products);
    }
  );
  await page.route(`**/api/v1/store/products/${SHIRT_ID}`, (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.updates.push(body);
    const current = state.products.find((p) => p.id === SHIRT_ID);
    const updated = shirtFrom(body, { hasImage: current?.hasImage, imageUrl: current?.imageUrl });
    state.products = state.products.map((p) => (p.id === SHIRT_ID ? updated : p));
    return json(route, updated);
  });
  await page.route(`**/api/v1/store/products/${SHIRT_ID}/image**`, (route) => {
    if (route.request().method() === 'POST') {
      state.uploads += 1;
      state.products = state.products.map((p) =>
        p.id === SHIRT_ID ? { ...p, hasImage: true, imageUrl: `/api/v1/store/products/${SHIRT_ID}/image?v=1` } : p
      );
      return json(
        route,
        state.products.find((p) => p.id === SHIRT_ID)
      );
    }
    return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO });
  });
  await page.route('**/api/v1/store/storefront**', (route) =>
    json(route, storefront(state.products.filter((p) => p.status === 'active')))
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-02-catalog', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=catalog`);
  await settle(page);

  const main = page.getByRole('main');
  const newItem = main.getByRole('button', { name: 'New item' });
  await newItem.waitFor();
  const card = (name: string) => main.locator('div.card-secondary').filter({ hasText: name });
  const dialog = page.getByRole('dialog', { name: /item$/ });
  const field = (id: string) => dialog.locator(`#${id}`);

  await recordShots(page, '13-store-02-catalog', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card('Challenge Coin'));
    });
    await shot('new', async () => {
      await tap(page, newItem);
      await field('product-name').waitFor();
      await field('product-name').pressSequentially(SHIRT, { delay: 40 });
      await field('product-price').pressSequentially('45', { delay: 60 });
      await tap(page, dialog.getByRole('checkbox', { name: 'Taxable', exact: true }));
    });
    await shot('max', async () => {
      await centre(page, field('product-max'));
      await field('product-max').pressSequentially('2', { delay: 60 });
    });
    await shot('cost', async () => {
      await centre(page, field('product-cost'));
      await field('product-cost').pressSequentially('22.50', { delay: 60 });
    });
    await shot('draft', async () => {
      await centre(page, field('product-status'));
      await expect(field('product-status')).toHaveValue('draft');
    });
    await shot('options', async () => {
      await tap(page, dialog.getByRole('checkbox', { name: 'Requires an option (size/color)' }));
      const add = dialog.getByRole('button', { name: 'Add option' });
      await centre(page, add);
      for (const [index, [label]] of SIZES.slice(0, 4).entries()) {
        await tap(page, add);
        await field(`variant-label-${index}`).pressSequentially(label, { delay: 50 });
      }
    });
    await shot('delta', async () => {
      const add = dialog.getByRole('button', { name: 'Add option' });
      for (const [offset, [label, delta]] of SIZES.slice(4).entries()) {
        const index = offset + 4;
        await tap(page, add);
        await field(`variant-label-${index}`).pressSequentially(label, { delay: 50 });
        await field(`variant-delta-${index}`).fill('');
        await field(`variant-delta-${index}`).pressSequentially(delta, { delay: 60 });
      }
    });
    await shot('pers', async () => {
      const toggle = dialog.getByRole('checkbox', { name: /Members can personalize this item/ });
      await centre(page, toggle);
      await tap(page, toggle);
      await field('product-pers-label').pressSequentially('Name for embroidery', { delay: 40 });
      await field('product-pers-price').fill('');
      await field('product-pers-price').pressSequentially('8', { delay: 60 });
      await field('product-pers-max').fill('');
      await field('product-pers-max').pressSequentially('20', { delay: 60 });
    });
    await shot('method', async () => {
      const stitched = dialog.getByRole('radio', { name: /^Embroidered/ });
      await centre(page, stitched);
      await expect(stitched).toHaveAttribute('aria-checked', 'true');
      await tap(page, dialog.getByRole('radio', { name: 'Gold' }));
    });
    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save item' }));
      await page.getByText('Item added to the catalog').waitFor();
      await card(SHIRT).waitFor();
      await centre(page, card(SHIRT));
    });
    await shot('photo', async () => {
      await tap(page, card(SHIRT).getByRole('button', { name: 'Edit' }));
      const upload = dialog.locator('#product-photo');
      await centre(page, dialog.getByText('Upload photo'));
      await upload.setInputFiles({ name: 'job-shirt.png', mimeType: 'image/png', buffer: PHOTO });
      await page.getByText('Photo uploaded').waitFor();
    });
    await shot('photoshown', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
      await dialog.waitFor({ state: 'hidden' });
      await tap(page, card(SHIRT).getByRole('button', { name: 'Edit' }));
      await dialog.getByRole('img', { name: SHIRT }).waitFor();
      await centre(page, dialog.getByRole('img', { name: SHIRT }));
    });
    await shot('active', async () => {
      await centre(page, field('product-status'));
      await choose(page, field('product-status'), 'active');
      await tap(page, dialog.getByRole('button', { name: 'Save item' }));
      await page.getByText('Item updated').waitFor();
    });
    await shot('engraved', async () => {
      await tap(page, card('Challenge Coin').getByRole('button', { name: 'Edit' }));
      const engraved = dialog.getByRole('radio', { name: /^Engraved/ });
      await centre(page, engraved);
      await expect(engraved).toHaveAttribute('aria-checked', 'true');
      await expect(dialog.getByRole('radiogroup', { name: 'Thread color' })).toHaveCount(0);
    });
    await shot('lines', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
      await page.goto('/store');
      await settle(page);
      const shirt = main.locator('div.card').filter({ has: page.locator(`img[alt="${SHIRT}"]`) });
      await shirt.waitFor();
      await centre(page, shirt);
      const sizes = shirt.getByRole('group', { name: 'Option' });
      const name = shirt.getByRole('textbox', { name: 'Name for embroidery' });
      await tap(page, sizes.getByRole('button', { name: 'XL', exact: true }));
      await tap(page, shirt.getByText('Name for embroidery', { exact: true }));
      await name.pressSequentially('GARCIA', { delay: 60 });
      await tap(page, shirt.getByRole('button', { name: /^Add to cart/ }));
      await tap(page, sizes.getByRole('button', { name: 'L', exact: true }));
      await name.pressSequentially('SMITH', { delay: 60 });
      await tap(page, shirt.getByRole('button', { name: /^Add to cart/ }));
      await main.getByText('SMITH', { exact: false }).last().waitFor();
    });
    await shot('merge', async () => {
      await centre(page, main.getByRole('heading', { name: 'Your cart' }));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.created).toMatchObject({
    name: SHIRT,
    price: 45,
    cost: 22.5,
    isTaxable: true,
    status: 'draft',
    maxPerMember: 2,
    requiresVariant: true,
    personalizationEnabled: true,
    personalizationLabel: 'Name for embroidery',
    personalizationMaxLength: 20,
    personalizationPrice: 8,
    personalizationThreadColor: 'gold',
    personalizationMethod: 'embroidery',
  });
  expect(
    (state.created?.variants as { label: string; priceDelta: number }[]).map((v) => [v.label, v.priceDelta])
  ).toEqual(SIZES.map(([label, delta]) => [label, Number(delta || 0)]));
  expect(state.uploads).toBe(1);
  expect(state.updates.at(-1)).toMatchObject({ status: 'active' });
});
