/**
 * The parts of the screen the device keeps for itself: the clock, the notch or
 * Dynamic Island, the home indicator.
 *
 * Installed to an iPhone's or iPad's home screen, the app draws under all of
 * them (`viewport-fit=cover` and `black-translucent` in index.html). Every
 * other spec runs with the insets at 0, where a control under the notch
 * measures as perfectly placed. These set the insets a device reports.
 *
 * Chromium only: the override is a DevTools command, and WebKit has none.
 */

import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './helpers';
import { ROUTES, signInForRoute } from './mobile-routes';

interface Device {
  width: number;
  height: number;
  insets: { top: number; right: number; bottom: number; left: number };
}

const IPHONE: Device = { width: 393, height: 852, insets: { top: 59, right: 0, bottom: 34, left: 0 } };
/** A phone on its side reports the notch on both sides and no status bar. */
const IPHONE_SIDEWAYS: Device = { width: 852, height: 393, insets: { top: 0, right: 59, bottom: 21, left: 59 } };
const IPAD: Device = { width: 820, height: 1180, insets: { top: 32, right: 0, bottom: 25, left: 0 } };

test.use({ hasTouch: true, isMobile: true });
test.skip(({ browserName }) => browserName !== 'chromium', 'Safe-area insets can only be emulated in Chromium');

const emulateDevice = async (page: Page, device: Device) => {
  await page.setViewportSize({ width: device.width, height: device.height });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: device.insets });
};

const openRoute = async (page: Page, path: string, device: Device) => {
  const route = ROUTES.find((r) => r.path === path);
  if (!route) throw new Error(`${path} is not in the mobile route list`);
  await emulateDevice(page, device);
  await signInForRoute(page, route, null);
  await page.goto(path);
};

const boxOf = async (locator: Locator) => {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error('The element has no bounding box');
  return box;
};

/** Text is measured by its glyphs: a block's own box runs to its container's edge. */
const textBottom = (locator: Locator) =>
  locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().bottom;
  });

test.describe('Phone held sideways', () => {
  test('the side navigation stays clear of the notch', async ({ page }) => {
    await openRoute(page, '/dashboard', IPHONE_SIDEWAYS);
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const link = await boxOf(nav.getByRole('button', { name: 'Members', exact: true }));
    expect(link.x).toBeGreaterThanOrEqual(IPHONE_SIDEWAYS.insets.left);

    // The page starts where the navigation ends: no gap and no overlap.
    const navBox = await boxOf(nav);
    const main = await boxOf(page.getByRole('main'));
    expect(Math.abs(main.x - (navBox.x + navBox.width))).toBeLessThanOrEqual(1);
  });

  test('a bottom action bar stays between the navigation and the notch', async ({ page }) => {
    await openRoute(page, '/training/submit', IPHONE_SIDEWAYS);
    const submit = page.locator('.action-bar-safe').getByRole('button', { name: /submit/i });
    const button = await boxOf(submit);
    expect(button.x + button.width).toBeLessThanOrEqual(IPHONE_SIDEWAYS.width - IPHONE_SIDEWAYS.insets.right);

    const bar = await boxOf(page.locator('.action-bar-safe'));
    const nav = await boxOf(page.getByRole('navigation', { name: 'Main navigation' }));
    expect(bar.x).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
  });
});

test('Logout in the side navigation clears the home indicator on an iPad', async ({ page }) => {
  await openRoute(page, '/dashboard', IPAD);
  const logout = await boxOf(page.getByRole('button', { name: 'Logout' }));
  expect(logout.y + logout.height).toBeLessThanOrEqual(IPAD.height - IPAD.insets.bottom);
});

test('a pinned toolbar stops below the status bar on an iPad', async ({ page }) => {
  await openRoute(page, '/inventory/admin/checklists/templates/new', IPAD);
  const back = page.getByRole('button', { name: 'Back to templates' });
  expect((await boxOf(back)).y).toBeGreaterThanOrEqual(IPAD.insets.top);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect((await boxOf(back)).y).toBeGreaterThanOrEqual(IPAD.insets.top);
});

test.describe('Clock and battery', () => {
  for (const [name, device] of [
    ['iPhone', IPHONE],
    ['iPad', IPAD],
  ] as const) {
    test(`have a dark strip behind them in the light theme on an ${name}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await openRoute(page, '/dashboard', device);
      await expect(page.getByRole('main')).toBeVisible();
      const strip = await page.evaluate(() => {
        const { height, backgroundColor, position } = getComputedStyle(document.body, '::before');
        return { height, backgroundColor, position };
      });
      expect(strip).toEqual({
        height: `${device.insets.top}px`,
        backgroundColor: 'rgb(15, 23, 42)',
        position: 'fixed',
      });
    });
  }
});

test('the skip link shows below the clock when a keyboard reaches it', async ({ page }) => {
  await openRoute(page, '/dashboard', IPHONE);
  await expect(page.getByRole('main')).toBeVisible();
  const link = page.getByRole('link', { name: 'Skip to main content' });
  await link.focus();
  expect((await boxOf(link)).y).toBeGreaterThanOrEqual(IPHONE.insets.top);
});

test.describe('Foot of the page', () => {
  test('clears the bottom bar and the home indicator beneath it', async ({ page }) => {
    await openRoute(page, '/dashboard', IPHONE);
    const footer = page.getByRole('contentinfo').locator('p:visible').last();
    await expect(footer).toBeAttached();
    await expect(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const bar = await boxOf(page.getByRole('navigation', { name: 'Primary', exact: true }));
      expect(await textBottom(footer)).toBeLessThanOrEqual(bar.y);
    }).toPass({ timeout: 10_000 });
  });
});

test.describe('Dialogs taller than the screen', () => {
  // Shorter than any of the phones above, so the dialog has to use every pixel
  // it is allowed: the case where its close button went under the clock.
  const SHORT: Device = { ...IPHONE, height: 560 };

  test('keep their title and buttons between the clock and the home indicator', async ({ page }) => {
    await emulateDevice(page, SHORT);
    await signIn(page);
    await page.route('**/api/v1/events/safe-area', (route) =>
      route.fulfill({
        json: {
          id: 'safe-area',
          organization_id: 'org-1',
          title: 'Monthly Business Meeting',
          event_type: 'business_meeting',
          location: 'Station 1',
          start_datetime: '2030-08-20T18:00:00Z',
          end_datetime: '2030-08-20T20:00:00Z',
          requires_rsvp: true,
          rsvp_deadline: '2030-08-19T18:00:00Z',
          allowed_rsvp_statuses: ['going', 'not_going', 'maybe'],
          allow_guests: true,
          is_mandatory: false,
          send_reminders: false,
          is_cancelled: false,
          is_recurring: true,
          created_at: '2026-08-20T10:00:00Z',
          updated_at: '2026-08-20T10:00:00Z',
        },
      })
    );
    await page.route('**/api/v1/events/safe-area/rsvps**', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/events/safe-area/stats', (route) => route.fulfill({ json: {} }));
    await page.goto('/events/safe-area');
    await page.getByRole('button', { name: 'RSVP Now' }).click();

    const panel = await boxOf(page.getByTestId('modal-panel'));
    expect(panel.y).toBeGreaterThanOrEqual(SHORT.insets.top);
    expect(panel.y + panel.height).toBeLessThanOrEqual(SHORT.height - SHORT.insets.bottom);
  });
});
