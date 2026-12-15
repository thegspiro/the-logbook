import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, decoyQr, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AF — "Print a Room QR Code — and Know When It Stops Working".
 *
 * On a phone, as an officer holding locations.manage. Check-In QR Codes is
 * searched for the training room, switched to Room signs, and the code is
 * downloaded as a PNG (the file name is asserted). Regenerate goes through its
 * confirmation and the POST is asserted. Then the room's kiosk link: the old
 * code's public display answers 404 and the page reads "This display link is
 * no longer active"; the new code resolves to the room.
 *
 * The app is served at https://logbook.example.org, so the URL printed under
 * each code is on a reserved domain, and every QR code on screen is swapped for
 * a decoy that decodes to nothing.
 */

const PUBLIC = 'https://logbook.example.org';
const OLD_CODE = 'Kp4wTz9m';
const NEW_CODE = 'Rb7nQe2v';

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const stamp = '2026-11-02T14:00:00Z';
const location = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: 'org-1',
  name,
  is_active: true,
  created_at: stamp,
  updated_at: stamp,
  ...extra,
});

let training: Record<string, unknown> = location('loc-training', 'Training Room', {
  building: 'Station 1',
  room_number: '104',
  display_code: OLD_CODE,
});
const otherLocations = [
  location('loc-st1', 'Station 1', { address: '100 Main St', display_code: 'Wq3hYc8d' }),
  location('loc-day', 'Day Room', { building: 'Station 1', display_code: 'Ns6fJa1k' }),
  location('loc-st2', 'Station 2', { address: '220 Elm St', display_code: 'Hd9pLm4s' }),
  location('loc-bay', 'Apparatus Bay', { building: 'Station 2', display_code: 'Zt2vXg7b' }),
];
let regenerated = 0;

async function servePublicOrigin(page: Page) {
  const dev = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';
  await page.route(`${PUBLIC}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fallback();
    const response = await route.fetch({ url: `${dev}${url.pathname}${url.search}` });
    return route.fulfill({ response });
  });
}

async function mockLocations(page: Page) {
  await page.route('**/api/v1/apparatus**', (route) =>
    json(route, { items: [], total: 0, page: 1, page_size: 100, total_pages: 1, totalPages: 1, pageSize: 100 })
  );
  await page.route('**/api/v1/locations?**', (route) =>
    json(route, [...otherLocations.slice(0, 2), training, ...otherLocations.slice(2)])
  );
  await page.route('**/api/v1/locations/loc-training/regenerate-display-code', (route) => {
    regenerated += 1;
    training = { ...training, display_code: NEW_CODE, updated_at: '2026-12-12T15:00:00Z' };
    return json(route, training);
  });
  await page.route('**/api/public/v1/display/**', (route) => {
    const code = new URL(route.request().url()).pathname.split('/').pop();
    if (code === NEW_CODE)
      return json(route, {
        location_id: 'loc-training',
        location_name: 'Training Room #104',
        current_events: [],
        has_overlap: false,
        timezone: 'America/New_York',
      });
    return json(route, { detail: 'Display not found' }, 404);
  });
}

/** Swap every QR code now on the page for a decoy. */
async function decoyAll(page: Page) {
  const boxes = page.locator('.qr-card .bg-white, .qr-sign .bg-white');
  const count = await boxes.count();
  for (let i = 0; i < count; i += 1) {
    const box = boxes.nth(i);
    if ((await box.locator('svg[data-decoy-qr]').count()) === 0) await decoyQr(box);
  }
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8af-room-qr', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'locations.manage', 'locations.view'] });
  await mockLocations(page);
  await servePublicOrigin(page);
  await page.goto(`${PUBLIC}/login`);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.goto(`${PUBLIC}/locations/qr-codes`);
  await settle(page);
  await page.locator('.qr-card').first().waitFor();
  await decoyAll(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8af-room-qr', async (shot) => {
    await shot('find', async () => {
      const search = seen(page.getByRole('textbox', { name: 'Search rooms or apparatus...' }));
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('training', { delay: 90 });
      const card = seen(page.locator('.qr-card', { hasText: 'Training Room #104' }));
      await card.waitFor();
      await page.waitForTimeout(500);
      await centre(page, card);
    });
    await shot('sign', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Room signs' })));
      const sign = seen(page.locator('.qr-sign', { hasText: 'Training Room #104' }));
      await sign.waitFor();
      await decoyAll(page);
      await centre(page, sign);
      await page.waitForTimeout(1200);
      const button = seen(sign.getByRole('button', { name: 'Download PNG' }));
      await centre(page, button);
      const download = page.waitForEvent('download');
      await tap(page, button);
      const name = (await download).suggestedFilename();
      if (name !== 'qr-training-room-104.png') throw new Error(`downloaded ${name}`);
      await page.waitForTimeout(600);
    });
    await shot('regen', async () => {
      const sign = seen(page.locator('.qr-sign', { hasText: 'Training Room #104' }));
      await tap(page, seen(sign.getByRole('button', { name: 'Regenerate' })));
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await seen(dialog.getByText(/stop working immediately/)).waitFor();
      await page.waitForTimeout(1500);
      await tap(page, seen(dialog.getByRole('button', { name: 'Regenerate' })));
      await seen(page.getByText('New QR code generated')).waitFor();
      await seen(page.getByText(`${PUBLIC}/display/${NEW_CODE}`)).waitFor();
      await decoyAll(page);
      if (regenerated !== 1) throw new Error(`${regenerated} regenerations`);
      await centre(page, seen(page.getByText(`${PUBLIC}/display/${NEW_CODE}`)));
      await page.waitForTimeout(1200);
    });
    await shot('old', async () => {
      await offCamera(async () => {
        await page.goto(`${PUBLIC}/display/${OLD_CODE}`);
        await seen(page.getByRole('heading', { name: 'Display Unavailable' })).waitFor();
      });
      await seen(page.getByText('This display link is no longer active.', { exact: false })).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('new', async () => {
      await offCamera(async () => {
        await page.goto(`${PUBLIC}/display/${NEW_CODE}`);
        await seen(page.getByRole('heading', { name: 'Training Room #104' })).waitFor();
      });
      await seen(page.getByRole('heading', { name: 'No Active Events' })).waitFor();
      await page.waitForTimeout(1500);
    });
  });
});
