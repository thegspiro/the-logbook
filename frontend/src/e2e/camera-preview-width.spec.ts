import { test, expect, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * html5-qrcode sizes its video from the preview element's width at the moment
 * the camera starts, and never again. A preview kept `display: none` until the
 * camera reported itself running measured 0, so the camera light came on, the
 * button read "Stop camera", and nothing was shown or scanned.
 *
 * So the element has to be laid out before the camera is asked for. That is
 * checked here rather than by starting one, since not every browser CI runs
 * can stand in for a camera.
 */

const MEMBER = {
  user_id: 'member-1',
  username: 'sreyes',
  first_name: 'Sam',
  last_name: 'Reyes',
  full_name: 'Sam Reyes',
  permanent_count: 0,
  checkout_count: 0,
  issued_count: 0,
  overdue_count: 0,
  total_items: 0,
};

const previewWidth = (page: Page, id: string) => page.locator(`#${id}`).evaluate((el) => el.clientWidth);

test.beforeEach(async ({ page }) => {
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage', 'members.view'] });
});

test('the shelf label scanner has room for its picture before the camera starts', async ({ page }) => {
  await page.goto('/inventory/storage-areas');
  await page.getByRole('button', { name: 'Scan shelf label' }).click();
  await expect(page.getByLabel("Scan or type a shelf label's barcode")).toBeVisible();

  expect(await previewWidth(page, 'storage-area-scanner-viewport')).toBeGreaterThan(200);
});

test('the distribute scanner has room for its picture before the camera starts', async ({ page }) => {
  await page.route('**/api/v1/inventory/members-summary**', (route) =>
    route.fulfill(json({ members: [MEMBER], total: 1 }))
  );
  await page.route('**/api/v1/inventory/users/*/inventory', (route) =>
    route.fulfill(json({ permanent_assignments: [], active_checkouts: [], issued_items: [] }))
  );
  await page.goto('/inventory/admin/members');
  await page.getByRole('link', { name: /Sam Reyes/ }).click();
  await page.getByRole('button', { name: 'Hand out gear to Sam Reyes' }).click();
  await expect(page.getByRole('button', { name: 'Start Camera' })).toBeVisible();

  expect(await previewWidth(page, 'inventory-scanner-viewport')).toBeGreaterThan(200);
});
