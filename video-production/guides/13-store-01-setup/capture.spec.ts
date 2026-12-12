import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  CASHTAG,
  PAYEE,
  PERMISSIONS,
  VENMO,
  ZELLE,
  confirmationEmail,
  emptyDashboard,
  metricSettings,
  settings,
} from './store';

/**
 * The Department Store, Chapters 1 and 2 — "Setting Up the Store", on a
 * landscape tablet.
 *
 * A store just switched on: cash only, every notice on, not yet live. The
 * quartermaster makes it live, ticks Venmo, PayPal, Cash App, Zelle and Check,
 * fills in every handle but PayPal's, and saves with a mistyped cashtag; the
 * backend's refusal lands on the field. Fixed, the save goes through (the
 * payload is asserted, PayPal ticked and empty included). The order
 * confirmation is previewed at phone width and test-sent to the
 * quartermaster's own address. Every name, handle and number is invented. The
 * browser clock is fixed at 9 AM on Tuesday, August 31, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-08-31T00:00:00Z'), 9, 0);

const state = {
  current: settings(),
  saves: [] as Record<string, unknown>[],
  tests: 0,
};

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, emptyDashboard));
  await page.route('**/api/v1/admin-hub/storefront/metrics', (route) => json(route, metricSettings));
  await page.route('**/api/v1/store/settings', (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return json(route, state.current);
    const body = request.postDataJSON() as Record<string, unknown>;
    state.saves.push(body);
    const tag = String(body.cashAppCashtag ?? '').replace(/^\$/, '');
    if (tag && !/^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(tag)) {
      return route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          detail: [
            {
              field: 'cashAppCashtag',
              message: 'Enter a valid Cash App $cashtag (letters, digits and underscores, starting with a letter)',
            },
          ],
          code: 'LB-VAL-001',
        }),
      });
    }
    state.current = settings({ ...body, cashAppCashtag: tag || null, taxRate: '0.0600' });
    return json(route, state.current);
  });
  await page.route('**/api/v1/store/settings/notifications/*/preview', (route) =>
    json(route, {
      notice: 'order_confirmation',
      label: 'Order confirmation',
      setting: 'send_order_confirmation',
      audience: 'The member who ordered',
      alsoGoverns: [],
      enabled: true,
      subject: 'Order ORD-2027-0042 received',
      htmlBody: confirmationEmail,
      textBody: 'Order ORD-2027-0042 received.',
    })
  );
  await page.route('**/api/v1/store/settings/notifications/*/test', (route) => {
    state.tests += 1;
    return json(route, {
      notice: 'order_confirmation',
      label: 'Order confirmation',
      sentTo: 'e2e@example.com',
      delivered: true,
      detail: 'Test message sent to e2e@example.com.',
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-01-setup', async ({ page }) => {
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
  await page.goto(ADMIN_PATH);
  await settle(page);

  const main = page.getByRole('main');
  const settingsTab = main.getByRole('tab', { name: /Store Settings/ });
  await settingsTab.waitFor();
  const live = main.getByRole('checkbox', { name: 'Store is live for members' });
  const method = (name: string) => main.getByRole('checkbox', { name, exact: true });
  const save = main.getByRole('button', { name: 'Save settings' });
  const cashtag = main.locator('#settings-cashapp');

  await recordShots(page, '13-store-01-setup', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });
    await shot('scope', async () => {
      await page.waitForTimeout(800);
    });
    await shot('why', async () => {
      await page.waitForTimeout(800);
    });
    await shot('tracks', async () => {
      await page.waitForTimeout(800);
    });
    await shot('settings', async () => {
      await tap(page, settingsTab);
      await live.waitFor();
      await centre(page, live);
    });
    await shot('live', async () => {
      await tap(page, live);
      await expect(live).toBeChecked();
    });
    await shot('cash', async () => {
      await centre(page, method('Cash'));
      await expect(method('Cash')).toBeChecked();
    });
    await shot('methods', async () => {
      await tap(page, method('Venmo'));
      await main.locator('#settings-venmo').pressSequentially(VENMO, { delay: 40 });
      await tap(page, method('Cash App'));
      await cashtag.pressSequentially(`$9${CASHTAG}`, { delay: 40 });
      await tap(page, method('Zelle'));
      await main.locator('#settings-zelle').pressSequentially(ZELLE, { delay: 30 });
      await tap(page, method('Check'));
      await centre(page, main.locator('#settings-check-payee'));
      await main.locator('#settings-check-payee').pressSequentially(PAYEE, { delay: 30 });
    });
    await shot('hidden', async () => {
      await tap(page, method('PayPal'));
      await expect(method('PayPal')).toBeChecked();
      await centre(page, main.locator('#settings-paypal-url'));
    });
    await shot('invalid', async () => {
      await tap(page, save);
      await main.getByText('Enter a valid Cash App $cashtag', { exact: false }).first().waitFor();
      await centre(page, cashtag);
    });
    await shot('fixed', async () => {
      await cashtag.fill('');
      await cashtag.pressSequentially(`$${CASHTAG}`, { delay: 40 });
      await tap(page, save);
      await page.getByText('Store settings saved').waitFor();
    });
    await shot('notices', async () => {
      await centre(page, main.getByText('Order window notices', { exact: true }));
    });
    await shot('twocatch', async () => {
      await centre(page, main.locator('#settings-notice-sendStatusUpdates'));
    });
    await shot('ceilings', async () => {
      await page.waitForTimeout(800);
    });
    await shot('preview', async () => {
      await tap(page, main.getByRole('button', { name: 'Preview the Order confirmation email' }));
      await page.getByRole('dialog', { name: 'Order confirmation' }).waitFor();
      // The preview frame is sandboxed with no permissions, which also keeps
      // Playwright's scripts out of it, so its contents cannot be awaited.
      await page.locator('iframe[title="Order confirmation preview"]').waitFor();
      await page.waitForTimeout(1200);
    });
    const dialog = page.getByRole('dialog', { name: 'Order confirmation' });
    await shot('phone', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Phone width' }));
      await page.waitForTimeout(600);
    });
    await shot('saved', async () => {
      await page.waitForTimeout(800);
    });
    await shot('sendme', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Send this to me' }));
      await page.getByText('Test message sent to e2e@example.com.').waitFor();
    });
    await shot('only', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Close modal' }));
      await centre(page, main.getByText('Order window notices', { exact: true }));
    });
  });

  expect(state.saves).toHaveLength(2);
  const saved = state.saves[1] ?? {};
  expect(saved.isEnabled).toBe(true);
  expect(saved.acceptedPaymentMethods).toEqual(['cash', 'venmo', 'cash_app', 'zelle', 'check', 'paypal']);
  expect(saved.venmoHandle).toBe(VENMO);
  expect(saved.cashAppCashtag).toBe(`$${CASHTAG}`);
  expect(saved.zelleHandle).toBe(ZELLE);
  expect(saved.checkPayableTo).toBe(PAYEE);
  expect(saved.paypalMeUrl).toBeNull();
  expect(state.tests).toBe(1);
});
