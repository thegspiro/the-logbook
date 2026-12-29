import { expect, test } from '@playwright/test';
import type { Request, Route } from '@playwright/test';

import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  EMAIL_SERVICE,
  LINK_DOMAIN,
  ORGANIZATION_SETTINGS,
  PROFILE,
  REDACTED,
  SCREEN,
  decoyOrigin,
  drawLogo,
  mockIntegrations,
  state,
} from '../03-admin-06-integrations/integrations';

/**
 * IT Manager Guide, Chapter 7 — "Microsoft 365: Moving Off the App
 * Password", on a landscape tablet.
 *
 * Oakville Fire Department sends through Microsoft 365 with an App Password,
 * and Dana Whitfield (IT Manager, as in 03-admin-06-integrations) moves it to
 * an Entra ID app registration.
 *
 * Followed as the app runs it:
 * - The App Password method carries the Basic-auth retirement warning.
 * - Test Connection asks Entra ID for a token and signs in to Exchange
 *   Online with it (_test_microsoft_oauth_connection). The first test is
 *   refused by Exchange, with the backend's own message for a token that was
 *   issued and then rejected (a missing SendAs grant); the second, after the
 *   grant, succeeds with the SMTP test's own message.
 * - Saving needs no step-up: only a Gmail service account does
 *   (OrganizationService.update_settings). The secret comes back redacted.
 *
 * Every write is asserted by body; any write or read this capture does not
 * expect fails the run. The tenant ID, application ID and secret are
 * invented, and the mailbox is on example.com.
 */

const TENANT_ID = '7c1e2f3a-0b4d-4e5f-9a6b-1c2d3e4f5a6b';
const CLIENT_ID = '3f9d8c7b-6a5e-4d3c-8b2a-0f1e2d3c4b5a';
const SECRET = 'not-a-real-secret';
const SENDER = EMAIL_SERVICE.from_email;
const REFUSED =
  'Entra ID issued an access token but Exchange Online refused it. Confirm the application has SendAs ' +
  'permission on this mailbox and that SMTP AUTH is enabled for it.';

const sim = {
  email: {
    enabled: true,
    platform: 'microsoft',
    microsoft_auth_method: 'app_password',
    microsoft_app_password: REDACTED,
    from_email: SENDER,
    from_name: EMAIL_SERVICE.from_name,
  } as Record<string, unknown>,
  sendAsGranted: false,
  tests: [] as Record<string, unknown>[],
  saves: [] as Record<string, unknown>[],
};

const unexpected = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function settingsRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/organization\/settings\/?/, '');
  if (method === 'GET' && path === '') return json(route, { ...ORGANIZATION_SETTINGS, email_service: sim.email });
  if (method === 'GET' && path === 'email/link-domain') return json(route, LINK_DOMAIN);
  if (method === 'POST' && path === 'email/test') {
    const body = request.postDataJSON() as Record<string, unknown>;
    sim.tests.push(body);
    if (body.platform === 'microsoft' && body.microsoft_auth_method === 'oauth') {
      return sim.sendAsGranted
        ? json(route, { success: true, message: 'SMTP connection successful', details: { token_acquired: true } })
        : json(route, {
            success: false,
            message: REFUSED,
            details: { token_acquired: true, auth_rejected: true },
          });
    }
    return unexpected(route, request, `/organization/settings/${path}`);
  }
  if (method === 'PATCH' && path === 'email') {
    const body = request.postDataJSON() as Record<string, unknown>;
    sim.saves.push(body);
    sim.email = { ...body, microsoft_client_secret: REDACTED, microsoft_app_password: null };
    return json(route, sim.email);
  }
  return unexpected(route, request, `/organization/settings/${path}`);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-20-microsoft-365', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  state.moduleSettings.integrations = true;
  await prepare(page);
  await decoyOrigin(page);
  await mockIntegrations(page);
  await page.route('**/api/v1/organization/profile', (route) => json(route, PROFILE));
  await page.route(
    (url) =>
      url.pathname === '/api/v1/organization/settings' || url.pathname.startsWith('/api/v1/organization/settings/'),
    (route) => settingsRoute(route, route.request())
  );

  // Off camera: draw the logo on the app origin, plant the session, and open
  // the Email section.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.goto('/settings');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor({ timeout: 15_000 });
  await main
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Email', exact: true })
    .click();
  await main.getByRole('heading', { name: 'Email Configuration', level: 3 }).waitFor();
  await settle(page);

  const platforms = main.getByRole('group', { name: 'Email Platform' });
  const authMethods = main.getByRole('group', { name: 'Authentication' });
  const appPassword = authMethods.getByRole('button', { name: /^App Password/ });
  const registration = authMethods.getByRole('button', { name: /^App registration \(OAuth\)/ });
  const retiring = main.getByText('An App Password is Basic authentication.', { exact: false });
  const tenant = main.getByLabel('Directory (tenant) ID');
  const client = main.getByLabel('Application (client) ID');
  const secret = main.getByLabel('Client secret', { exact: true });
  const testButton = main.getByRole('button', { name: 'Test Connection', exact: true });

  await recordShots(page, '03-admin-20-microsoft-365', async (shot) => {
    await shot('today', async () => {
      await expect(platforms.getByRole('button', { name: 'Microsoft 365', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(appPassword).toHaveAttribute('aria-pressed', 'true');
      await centre(page, authMethods);
      await page.waitForTimeout(1500);
    });

    await shot('retiring', async () => {
      await centre(page, retiring);
      await page.waitForTimeout(3000);
    });

    await shot('method', async () => {
      await centre(page, authMethods);
      await tap(page, registration);
      await expect(registration).toHaveAttribute('aria-pressed', 'true');
      await tenant.waitFor();
      await centre(page, tenant);
      await page.waitForTimeout(1500);
    });

    await shot('ids', async () => {
      await tap(page, tenant);
      await tenant.pressSequentially(TENANT_ID, { delay: 30 });
      await tap(page, client);
      await client.pressSequentially(CLIENT_ID, { delay: 30 });
      await tap(page, secret);
      await secret.pressSequentially(SECRET, { delay: 45 });
      await page.waitForTimeout(800);
    });

    await shot('permissions', async () => {
      await centre(page, main.getByText('Register an application in Entra ID', { exact: false }));
      await page.waitForTimeout(4000);
    });

    await shot('refused', async () => {
      await centre(page, testButton);
      await tap(page, testButton);
      await expect.poll(() => sim.tests.length).toBe(1);
      expect(sim.tests[0]).toMatchObject({
        platform: 'microsoft',
        microsoft_auth_method: 'oauth',
        microsoft_tenant_id: TENANT_ID,
        microsoft_client_id: CLIENT_ID,
        microsoft_client_secret: SECRET,
        from_email: SENDER,
      });
      await expect(page.getByText(REFUSED).first()).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('granted', async () => {
      sim.sendAsGranted = true;
      // The refusal stays until it is closed, and would sit beside the success.
      const refusal = page.getByRole('button', { name: 'Close this notice' });
      if (await refusal.isVisible()) await tap(page, refusal);
      await centre(page, testButton);
      await tap(page, testButton);
      await expect.poll(() => sim.tests.length).toBe(2);
      await expect(page.getByText('SMTP connection successful').first()).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save Email Settings', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => sim.saves.length).toBe(1);
      expect(sim.saves[0]).toMatchObject({
        enabled: true,
        platform: 'microsoft',
        microsoft_auth_method: 'oauth',
        microsoft_tenant_id: TENANT_ID,
        microsoft_client_id: CLIENT_ID,
        microsoft_client_secret: SECRET,
        from_email: SENDER,
      });
      await expect(page.getByText('Email settings saved')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('outro', async () => {
      await centre(page, authMethods);
      await settle(page);
    });
  });

  expect(sim.saves).toHaveLength(1);
  expect(state.refused).toEqual([]);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
