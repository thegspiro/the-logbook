import { expect, test } from '@playwright/test';
import type { Request, Route } from '@playwright/test';

import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  AUTHENTICATOR_CODE,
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
import { REMINDER, mock as mockTemplates, state as templateState } from '../07-secretary-08-email-templates/templates';

/**
 * IT Manager Guide, Chapter 7 — "Email Configuration": the beats
 * 03-admin-06-integrations left out. Gmail's Service account method, the
 * Cloudflare fields, and a real test email. Recorded on a landscape tablet.
 *
 * Oakville Fire Department as 03-admin-06-integrations left it: sending
 * through SMTP (any provider), with Dana Whitfield (IT Manager, `*`, so
 * `admin.access`) signed in. Oakville moves to its Google Workspace.
 *
 * Followed as the app runs it:
 * - The key file is read in the browser only to show its client ID early
 *   (readServiceAccountKey); the backend validates it again on save.
 * - Test Connection asks Google for a delegated send token and sends nothing
 *   (_test_google_service_account_connection); its success message is the
 *   backend's own.
 * - Saving a service account is a sensitive change, so the save asks for the
 *   step-up first (update_email_settings, confirm_delegated_email_change). The
 *   saved key comes back redacted with its client ID (EmailServiceSettings).
 * - Cloudflare is tested, not saved: the account-owned-token answer of
 *   test_cloudflare_email. Oakville then switches back without saving.
 * - The test email is Email Templates' Send Test to Me, which reports the
 *   history row's status rather than the absence of an error.
 *
 * Every write is asserted by body; any write or read this capture does not
 * expect fails the run. The key is invented: no real private key, project or
 * client ID. The Cloudflare account ID and token are invented too.
 */

const CLIENT_ID = '100000000000000000001';
const KEY_FILE = 'oakville-mail-sender.json';
// The shape Google Cloud downloads, with nothing in it that signs anything.
const KEY = JSON.stringify(
  {
    type: 'service_account',
    project_id: 'oakville-mail-demo',
    private_key_id: 'not-a-real-key-id',
    private_key: '-----BEGIN PRIVATE KEY-----\nNOT-A-REAL-KEY\n-----END PRIVATE KEY-----\n',
    client_email: 'logbook-mail@oakville-mail-demo.example.com',
    client_id: CLIENT_ID,
  },
  null,
  2
);
const SENDER = EMAIL_SERVICE.from_email;
const CF_ACCOUNT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CF_TOKEN = 'not-a-real-token';

const sim = {
  email: { ...EMAIL_SERVICE } as Record<string, unknown>,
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
    if (body.platform === 'gmail') {
      return json(route, {
        success: true,
        message: `Google authorized this service account to send as ${SENDER}. No message was sent.`,
        details: { token_acquired: true, auth_method: 'service_account', client_id: CLIENT_ID },
      });
    }
    if (body.platform === 'cloudflare') {
      return json(route, {
        success: true,
        message: 'Cloudflare API token verified for this account',
        details: {
          account_id_present: true,
          api_token_present: true,
          token_valid: true,
          token_status: 'active',
          account_scope_verified: true,
        },
      });
    }
    return unexpected(route, request, `/organization/settings/${path}`);
  }
  if (method === 'PATCH' && path === 'email') {
    if (!state.steppedUp) {
      state.refused.push(`PATCH /organization/settings/${path}`);
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: { 'X-Stepup-Required': 'true' },
        body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
      });
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    sim.saves.push(body);
    // EmailServiceSettings.redacted(): the key never comes back, its client ID does.
    sim.email = { ...body, google_service_account_key: REDACTED, google_service_account_client_id: CLIENT_ID };
    return json(route, sim.email);
  }
  return unexpected(route, request, `/organization/settings/${path}`);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-18-email-methods', async ({ page }) => {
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
  // The Email Templates screen at the end, as 07-secretary-08 serves it. Its
  // profile is that guide's; this one keeps 03-admin-06's.
  await mockTemplates(page);
  await page.route('**/api/v1/organization/profile', (route) => json(route, PROFILE));
  await page.route(
    (url) =>
      url.pathname === '/api/v1/organization/settings' || url.pathname.startsWith('/api/v1/organization/settings/'),
    (route) => settingsRoute(route, route.request())
  );

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));

  await page.goto('/settings');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const settingsSection = (name: string) =>
    main.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true });
  const platforms = main.getByRole('group', { name: 'Email Platform' });
  const authMethods = main.getByRole('group', { name: 'Authentication' });
  const keyStatus = main.getByText(/^(Key chosen for client ID|A key is saved|No key saved)/);
  const testButton = main.getByRole('button', { name: 'Test Connection', exact: true });
  const stepUpDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });

  await recordShots(page, '03-admin-18-email-methods', async (shot) => {
    // ── Gmail with a service account ──

    await shot('platforms', async () => {
      await tap(page, settingsSection('Email'));
      await main.getByRole('heading', { name: 'Email Configuration', level: 3 }).waitFor();
      await expect(platforms.getByRole('button', { name: 'SMTP (any provider)', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await centre(page, platforms);
      await page.waitForTimeout(1500);
      await tap(page, platforms.getByRole('button', { name: 'Gmail', exact: true }));
      await authMethods.waitFor();
      await centre(page, authMethods);
      await page.waitForTimeout(1500);
    });

    await shot('service-account', async () => {
      const method = authMethods.getByRole('button', { name: /^Service account/ });
      await expect(method).toBeEnabled();
      await tap(page, method);
      await expect(method).toHaveAttribute('aria-pressed', 'true');
      await expect(keyStatus).toHaveText('No key saved.');
      await centre(page, main.getByText('In Google Cloud, enable the', { exact: false }));
      await page.waitForTimeout(2500);
    });

    await shot('key', async () => {
      const input = main.getByLabel('Service account key (JSON)');
      await centre(page, input);
      await page.waitForTimeout(800);
      await input.setInputFiles({ name: KEY_FILE, mimeType: 'application/json', buffer: Buffer.from(KEY) });
      await expect(keyStatus).toHaveText(`Key chosen for client ID ${CLIENT_ID}. Save to keep it.`);
      await page.waitForTimeout(1200);
      const delegation = main.getByText('Security → API controls → Domain-wide delegation', { exact: true });
      await centre(page, delegation);
      await expect(main.getByText(CLIENT_ID, { exact: true })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('master-key', async () => {
      const warning = main.getByText('Google cannot limit this key to one mailbox', { exact: false });
      await centre(page, warning);
      await page.waitForTimeout(3500);
    });

    await shot('test', async () => {
      await expect(main.locator('#email-from-address')).toHaveValue(SENDER);
      await centre(page, testButton);
      await tap(page, testButton);
      await expect.poll(() => sim.tests.length).toBe(1);
      expect(sim.tests[0]).toMatchObject({
        enabled: true,
        platform: 'gmail',
        google_auth_method: 'service_account',
        google_service_account_key: KEY,
        from_email: SENDER,
      });
      await expect(
        page.getByText(`Google authorized this service account to send as ${SENDER}. No message was sent.`)
      ).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save Email Settings', exact: true });
      await centre(page, save);
      await tap(page, save);
      await stepUpDialog.waitFor();
      expect(state.refused).toEqual(['PATCH /organization/settings/email']);
      const code = stepUpDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUpDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect.poll(() => sim.saves.length).toBe(1);
      expect(sim.saves[0]).toMatchObject({
        enabled: true,
        platform: 'gmail',
        google_auth_method: 'service_account',
        google_service_account_key: KEY,
        from_email: SENDER,
      });
      await expect(page.getByText('Email settings saved')).toBeVisible();
      await expect(keyStatus).toHaveText(`A key is saved (client ID ${CLIENT_ID}). Choose a file only to replace it.`);
      await centre(page, keyStatus);
      await page.waitForTimeout(1500);
    });

    // ── Cloudflare ──

    await shot('cloudflare', async () => {
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'Cloudflare', exact: true }));
      const account = main.locator('#email-cloudflare-account-id');
      await account.waitFor();
      await centre(page, account);
      await tap(page, account);
      await account.pressSequentially(CF_ACCOUNT, { delay: 35 });
      const token = main.locator('#email-cloudflare-api-token');
      await tap(page, token);
      await token.pressSequentially(CF_TOKEN, { delay: 45 });
      await page.waitForTimeout(600);
      await centre(page, main.getByText('Domain DNS must be managed by Cloudflare.', { exact: false }));
      await page.waitForTimeout(1500);
    });

    await shot('cloudflare-test', async () => {
      await centre(page, testButton);
      await tap(page, testButton);
      await expect.poll(() => sim.tests.length).toBe(2);
      expect(sim.tests[1]).toMatchObject({
        platform: 'cloudflare',
        cloudflare_account_id: CF_ACCOUNT,
        cloudflare_api_token: CF_TOKEN,
      });
      await expect(page.getByText('Cloudflare API token verified for this account')).toBeVisible();
      await page.waitForTimeout(1500);
      // Oakville stays on Gmail: switch back and leave without saving.
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'Gmail', exact: true }));
      await expect(keyStatus).toHaveText(`A key is saved (client ID ${CLIENT_ID}). Choose a file only to replace it.`);
      await page.waitForTimeout(1200);
    });

    // ── A real test email ──

    await shot('send-test', async () => {
      await page.goto('/communications/email-templates');
      await main.getByRole('heading', { name: 'Email Templates', level: 1 }).waitFor({ timeout: 15_000 });
      await settle(page);
      const reminder = main.getByRole('button', { name: new RegExp(`^${REMINDER.name}`) });
      await centre(page, reminder);
      await tap(page, reminder);
      const sendTest = main.getByRole('button', { name: 'Send Test to Me' });
      await expect(sendTest).toBeEnabled();
      await centre(page, sendTest);
      await page.waitForTimeout(800);
      await tap(page, sendTest);
      await expect.poll(() => templateState.tests).toEqual([{ to_email: '', template_id: REMINDER.id }]);
      await expect(page.getByText('Test email sent to your inbox')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('outro', async () => {
      await settle(page);
    });
  });

  expect(sim.saves).toHaveLength(1);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
