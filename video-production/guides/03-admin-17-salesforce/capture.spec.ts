import { expect, test } from '@playwright/test';
import type { Request, Route } from '@playwright/test';

import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  AUTHENTICATOR_CODE,
  SCREEN,
  decoyOrigin,
  drawLogo,
  mockIntegrations,
  replaceIntegration,
  state,
} from '../03-admin-06-integrations/integrations';

/**
 * IT Manager Guide, Chapter 7 — "Salesforce Service-Account Sync", on a
 * landscape tablet.
 *
 * Oakville Fire Department after 03-admin-06-integrations turned the
 * Integrations module on, with Dana Whitfield (IT Manager, `*`) signed in.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The connect form offers "Connect with Salesforce" first, then the manual
 *   fields. A service account is the manual path with the Refresh Token left
 *   blank: the backend refuses Salesforce without a client ID and secret
 *   (_CREDENTIALS_REQUIRED_TO_CONNECT) and signs in with the client-credentials
 *   grant when no refresh token is stored.
 * - Connecting is a sensitive action, so it asks for the step-up first, as in
 *   03-admin-06-integrations.
 * - Readiness reports per object which expected fields are missing
 *   (check_readiness); the Logbook_*__c external IDs decide "Ready". The
 *   second check is after they were created in Salesforce, off camera.
 * - Preview counts what a member push would do and writes nothing
 *   (preview_member_sync).
 *
 * Salesforce Setup itself is not filmed: it is another company's site. Every
 * write is asserted by body; any write or read this capture does not expect
 * fails the run. The org address names no real org, and the client ID and
 * secret are invented.
 */

// The schema accepts only https://<host>.salesforce.com. A My Domain host is
// per customer, and this one belongs to no org (see SCREENSHOT_CURRENCY.md,
// "Salesforce cannot be connected in a demo department").
const INSTANCE_URL = 'https://oakvillefd.my.salesforce.com';
const CLIENT_ID = '3MVG9DEMOnotArealCLIENTid';
const CLIENT_SECRET = 'not-a-real-secret';

const sim = {
  connects: [] as Record<string, unknown>[],
  readinessChecks: 0,
  previews: 0,
  pushes: 0,
};

const MISSING = {
  Contact: { accessible: true, missing_fields: [], error: null },
  Event: { accessible: true, missing_fields: ['Logbook_Event_ID__c'], error: null },
  Task: { accessible: true, missing_fields: ['Logbook_Call_ID__c', 'Logbook_Training_ID__c'], error: null },
};
const PRESENT = {
  Contact: { accessible: true, missing_fields: [], error: null },
  Event: { accessible: true, missing_fields: [], error: null },
  Task: { accessible: true, missing_fields: [], error: null },
};

const unexpected = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function salesforceRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
  if (path === '/integrations/int-salesforce/connect' && method === 'POST') {
    if (!state.steppedUp) {
      state.refused.push(`POST ${path}`);
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: { 'X-Stepup-Required': 'true' },
        body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
      });
    }
    const body = (request.postDataJSON() ?? {}) as { config?: Record<string, unknown> };
    const config = body.config ?? {};
    sim.connects.push(config);
    const current = state.integrations.find((i) => i.id === 'int-salesforce');
    if (!current) return unexpected(route, request, path);
    // Secrets are stored apart and never echoed back.
    const { client_id: _id, client_secret: _secret, refresh_token: _token, ...stored } = config;
    const now = new Date().toISOString();
    const connected = {
      ...current,
      status: 'connected',
      enabled: true,
      config: stored,
      health: 'healthy',
      updated_at: now,
    };
    replaceIntegration(connected);
    return json(route, connected);
  }
  if (path === '/integrations/salesforce/readiness' && method === 'GET') {
    sim.readinessChecks += 1;
    const ready = sim.readinessChecks > 1;
    return json(route, {
      connected: true,
      objects: ready ? PRESENT : MISSING,
      external_id_fields_ready: ready,
      ready,
    });
  }
  if (path === '/integrations/salesforce/preview/members' && method === 'POST') {
    sim.previews += 1;
    return json(route, { success: true, total: 42, would_create: 29, would_update: 0, would_adopt: 11, skipped: 2 });
  }
  if (path === '/integrations/salesforce/push/members' && method === 'POST') {
    sim.pushes += 1;
    return json(route, {
      success: true,
      message: 'Synced 29 new, 0 updated, 11 adopted, 2 failed',
      created: 29,
      updated: 0,
      adopted: 11,
      failed: 2,
    });
  }
  return unexpected(route, request, path);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-17-salesforce', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // As 03-admin-06-integrations left it: the module is on.
  state.moduleSettings.integrations = true;
  await prepare(page);
  await decoyOrigin(page);
  await mockIntegrations(page);
  await page.route(
    (url) =>
      url.pathname === '/api/v1/integrations/int-salesforce/connect' ||
      url.pathname.startsWith('/api/v1/integrations/salesforce/'),
    (route) => salesforceRoute(route, route.request())
  );

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));

  await page.goto('/integrations');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Integrations', level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const card = main.getByTestId('integration-card-salesforce');
  const dialog = page.getByRole('dialog', { name: 'Connect Salesforce', exact: true });
  const stepUpDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });
  const syncPanel = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Salesforce Sync' }) });

  await recordShots(page, '03-admin-17-salesforce', async (shot) => {
    // ── Two ways to connect ──

    await shot('card', async () => {
      await centre(page, card);
      await page.waitForTimeout(1500);
      await tap(page, card.getByRole('button', { name: 'Connect Salesforce', exact: true }));
      await dialog.waitFor();
      const oauth = dialog.getByRole('button', { name: 'Connect with Salesforce', exact: true });
      await centre(page, oauth);
      await expect(dialog.getByText('Recommended. Redirects you to Salesforce to grant access')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    // ── The service account ──

    await shot('service-account', async () => {
      const url = dialog.getByLabel('Salesforce Instance URL');
      await centre(page, url);
      await tap(page, url);
      await url.pressSequentially(INSTANCE_URL, { delay: 45 });
      await page.waitForTimeout(500);
      const clientId = dialog.getByLabel('Connected App Client ID');
      await centre(page, clientId);
      await tap(page, clientId);
      await clientId.pressSequentially(CLIENT_ID, { delay: 45 });
      const secret = dialog.getByLabel('Client Secret');
      await tap(page, secret);
      await secret.pressSequentially(CLIENT_SECRET, { delay: 45 });
      await page.waitForTimeout(600);
      const token = dialog.getByLabel('Refresh Token');
      await centre(page, token);
      await expect(token).toHaveValue('');
      await page.waitForTimeout(1500);
    });

    await shot('direction', async () => {
      const direction = dialog.getByLabel('Sync Direction');
      await centre(page, direction);
      await page.waitForTimeout(800);
      await choose(page, direction, 'both');
      await page.waitForTimeout(800);
      const auto = dialog.getByLabel('Sync automatically every 30 minutes in the direction set above.', {
        exact: false,
      });
      await tap(page, auto);
      await expect(auto).toBeChecked();
      await page.waitForTimeout(1200);
    });

    await shot('connect', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await stepUpDialog.waitFor();
      expect(state.refused).toEqual(['POST /integrations/int-salesforce/connect']);
      const code = stepUpDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUpDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect
        .poll(() => sim.connects)
        .toEqual([
          {
            instance_url: INSTANCE_URL,
            environment: 'production',
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            sync_direction: 'both',
            match_strategy: 'email',
            graceful_fields: true,
            auto_sync_enabled: true,
          },
        ]);
      await expect(page.getByText('Salesforce connected')).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await centre(page, card);
      await page.waitForTimeout(1200);
    });

    // ── Readiness and preview ──

    await shot('readiness', async () => {
      await tap(page, card.getByRole('button', { name: 'Sync', exact: true }));
      await syncPanel.waitFor();
      const check = syncPanel.getByRole('button', { name: 'Check readiness', exact: true });
      await centre(page, check);
      await tap(page, check);
      await expect(syncPanel.getByText('Connected, but setup needed for duplicate-free sync')).toBeVisible();
      await expect(syncPanel.getByText('— missing: Logbook_Event_ID__c')).toBeVisible();
      await centre(page, syncPanel.getByText('Add the missing Logbook_*__c external-ID fields', { exact: false }));
      await page.waitForTimeout(2500);
    });

    await shot('ready', async () => {
      await tap(page, syncPanel.getByRole('button', { name: 'Check readiness', exact: true }));
      await expect(syncPanel.getByText('Ready — sync will not create duplicates')).toBeVisible();
      await expect(syncPanel.getByText('— all fields present')).toHaveCount(3);
      await page.waitForTimeout(1500);
    });

    await shot('preview', async () => {
      await tap(page, syncPanel.getByRole('button', { name: 'Preview member sync', exact: true }));
      await expect.poll(() => sim.previews).toBe(1);
      const result = syncPanel.getByText('Member sync preview (42 members)');
      await expect(result).toBeVisible();
      await centre(page, result);
      await expect(syncPanel.getByText('Nothing has been written.', { exact: false })).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('push', async () => {
      const push = syncPanel.getByRole('button', { name: 'Members → Contacts', exact: true });
      await centre(page, push);
      await tap(page, push);
      await expect.poll(() => sim.pushes).toBe(1);
      await expect(page.getByText('Synced 29 new, 0 updated, 11 adopted, 2 failed')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('directions', async () => {
      await centre(page, syncPanel.getByText('Pull from Salesforce', { exact: true }));
      await expect(syncPanel.getByText('Members are never created or deleted.', { exact: false })).toBeVisible();
      await page.waitForTimeout(3000);
    });

    await shot('outro', async () => {
      await centre(page, card);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
