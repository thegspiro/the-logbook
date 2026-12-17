import { expect, test, type Page } from '@playwright/test';

import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  AUTHENTICATOR_CODE,
  OWNER,
  SCREEN,
  decoyOrigin,
  drawLogo,
  mockIntegrations,
  state,
} from '../03-admin-06-integrations/integrations';

/**
 * IT Manager Guide, Chapter 13 — "Claude (MCP): an integration that is off",
 * on a landscape tablet.
 *
 * Oakville's Integrations page from 03-admin-06-integrations, with the module
 * on. Dana opens the Claude (MCP) card's connect form, where access is
 * read-only and the four data switches and member sign-in are all off
 * (asserted), connects with a step-up code (the connect body is asserted to
 * carry every switch off), opens the service key panel and issues a key.
 *
 * Followed as the app runs it, not as the script first wrote it: there are
 * four data switches now, not three (medical supply inventory was added), an
 * access mode instead of a separate write switch, and a fifth switch for
 * members connecting with their own account. The key is stored as a SHA-256
 * digest (backend/app/mcp/keys.py:60); `integrations.mcp_keys` is held only by
 * the wildcard IT Manager position by default (core/permissions.py:703-711).
 * The key shown is not a key.
 */

const MCP_ID = 'int-claude-mcp';
const STAMP = new Date().toISOString();
const SHOWN_KEY = 'not-a-real-key-oakville-0000000000';

const mcp = {
  connects: [] as Record<string, unknown>[],
  keyRequests: [] as Record<string, unknown>[],
  key: null as null | Record<string, unknown>,
};

const keyRow = () => ({
  id: 'key-1',
  name: 'Claude',
  key_prefix: 'not-a-rea',
  expires_at: null,
  last_used_at: null,
  revoked_at: null,
  created_at: STAMP,
  created_by: OWNER.id,
  is_active: true,
});

// Registered after the Integrations page's own routes, so these answer first.
async function mockClaude(page: Page) {
  await page.route(`**/api/v1/integrations/${MCP_ID}/connect`, (route) => {
    if (!state.steppedUp) {
      state.refused.push(`POST /integrations/${MCP_ID}/connect`);
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: { 'X-Stepup-Required': 'true' },
        body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
      });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    mcp.connects.push(body);
    const config = (body.config ?? {}) as Record<string, unknown>;
    state.integrations = state.integrations.map((i) =>
      i.id === MCP_ID ? { ...i, status: 'connected', enabled: true, config, updated_at: STAMP } : i
    );
    return json(
      route,
      state.integrations.find((i) => i.id === MCP_ID)
    );
  });
  await page.route('**/api/v1/integrations/claude-mcp/status', (route) =>
    json(route, {
      enabled: true,
      endpoint_path: '/api/mcp',
      access_mode: 'read_only',
      expose_finance: false,
      expose_medical_screening: false,
      expose_full_schedule: false,
      expose_medical_supplies: false,
      active_key: mcp.key,
    })
  );
  await page.route('**/api/v1/integrations/claude-mcp/keys', (route) => {
    mcp.keyRequests.push(route.request().postDataJSON() as Record<string, unknown>);
    mcp.key = keyRow();
    return json(route, { key: mcp.key, plaintext: SHOWN_KEY, revoked: [], endpoint_path: '/api/mcp' });
  });
  await page.route('**/api/v1/integrations/claude-mcp/oauth/status', (route) =>
    json(route, {
      server_enabled: false,
      department_enabled: false,
      issuer: null,
      resource: null,
      authorization_endpoint: null,
      token_endpoint: null,
      scopes: [],
    })
  );
  await page.route('**/api/v1/integrations/claude-mcp/oauth/clients', (route) => json(route, { clients: [] }));
  await page.route('**/api/v1/integrations/claude-mcp/oauth/grants', (route) => json(route, { grants: [] }));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-13-claude', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await decoyOrigin(page);
  await mockIntegrations(page);
  await mockClaude(page);
  // 03-admin-06-integrations turned the module on; this guide starts after it.
  state.moduleSettings = { ...state.moduleSettings, integrations: true };

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/integrations');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Integrations', level: 1 }).waitFor({ timeout: 15_000 });
  const card = main.getByTestId('integration-card-claude-mcp');
  await centre(page, card);
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Connect Claude (MCP)', exact: true });
  const stepUpDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });

  await recordShots(page, '03-admin-13-claude', async (shot) => {
    await shot('card', async () => {
      await expect(card).toContainText('Read-only by default');
      await page.waitForTimeout(1200);
    });
    await shot('form', async () => {
      await tap(page, main.getByRole('button', { name: 'Connect Claude (MCP)', exact: true }));
      await dialog.waitFor();
      await dialog
        .locator('.alert-info')
        .getByText(/Member records never carry personal information/)
        .waitFor();
      await page.waitForTimeout(800);
    });
    await shot('published', async () => {
      await centre(page, dialog.locator('.alert-info'));
      await page.waitForTimeout(800);
    });
    await shot('switches', async () => {
      await expect(dialog.getByLabel('Access', { exact: true })).toHaveValue('read_only');
      const boxes = dialog.getByRole('checkbox');
      await expect(boxes).toHaveCount(5);
      for (const box of await boxes.all()) await expect(box).not.toBeChecked();
      await centre(page, dialog.getByText('Let members connect with their own account'));
      await page.waitForTimeout(800);
    });
    await shot('connect', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await stepUpDialog.waitFor();
      const code = stepUpDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUpDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect(stepUpDialog).toHaveCount(0);
    });
    await shot('connected', async () => {
      await expect.poll(() => mcp.connects.length).toBe(1);
      expect(mcp.connects[0]?.config).toEqual({
        access_mode: 'read_only',
        expose_finance: false,
        expose_medical_screening: false,
        expose_full_schedule: false,
        expose_medical_supplies: false,
        oauth_enabled: false,
      });
      await expect(dialog).toHaveCount(0);
      const keyButton = card.getByRole('button', { name: 'Service key' });
      await keyButton.waitFor();
      await settle(page);
      await centre(page, card);
    });
    const panel = main.getByRole('heading', { name: 'Claude (MCP) service key' });
    await shot('panel', async () => {
      await tap(page, card.getByRole('button', { name: 'Service key' }));
      await panel.waitFor();
      await settle(page);
      await centre(page, main.getByTestId('mcp-issue-key'));
    });
    await shot('issued', async () => {
      await tap(page, main.getByTestId('mcp-issue-key'));
      const issued = main.getByTestId('mcp-issued-key');
      await issued.waitFor();
      await expect(issued).toContainText('It is shown once and cannot be recovered.');
      expect(mcp.keyRequests).toHaveLength(1);
      await centre(page, issued);
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(1500);
      await expect(page.locator('body')).not.toContainText(devOrigin);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
