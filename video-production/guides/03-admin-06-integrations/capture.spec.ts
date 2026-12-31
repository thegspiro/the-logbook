import { expect, test } from '@playwright/test';

import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import {
  AUTHENTICATOR_CODE,
  EMAIL_SERVICE,
  OWNER,
  PRINTER,
  PUBLIC_WEBHOOK,
  SCREEN,
  SHOWN_ORIGIN,
  STATION_WEBHOOK,
  WEBHOOK_SECRET,
  decoyOrigin,
  drawLogo,
  mockIntegrations,
  state,
} from './integrations';
import { menuEntry } from '../../lib/sideMenu';

/**
 * IT Manager Guide, Chapter 7 — "External Integrations", on a landscape tablet.
 *
 * Oakville Fire Department as 03-admin-05-modules left it. Dana Whitfield,
 * the System Owner, holds IT Manager (`*`), with an authenticator app and no
 * passkey, so the step-up asks for a code.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Integrations is a standard module that Oakville left off, so the page is
 *   reached only after Organization Settings → Modules turns it on (PATCH
 *   /organization/modules). Its menu entry is under Forms & Comms.
 * - The list is the backend's INTEGRATION_CATALOG (api/v1/endpoints/
 *   integrations.py), every row seeded for every department: 30 entries, 15
 *   coming soon. Google Calendar and Outlook count among those while the
 *   server's CALENDAR_SYNC_ENABLED is off, its default (_effective_status);
 *   with it on they publish one way into a calendar of their own. The script's
 *   "members export to their personal calendars" is the member's own feed on
 *   My Shifts, not an integration.
 * - Connecting needs a step-up (require_stepup on /connect). PayPal refuses
 *   to connect without client_id and client_secret, with the backend's own
 *   "PayPal needs: …" (_CREDENTIALS_REQUIRED_TO_CONNECT, worded by _field_label).
 * - A webhook address is refused when it resolves to a private address
 *   (validate_integration_url), with the validator's own message.
 * - Email: the link-address card, the five platforms, the "Not configured"
 *   warning (missing_for_enabled refuses that save), and Test Connection,
 *   which signs in and sends nothing (check_email_settings).
 * - Label printers: the server dials the printer, only inside
 *   LABEL_PRINTER_ALLOWED_NETWORKS (empty by default: printer_transport.py),
 *   on 9100–9109 or 6101; saving checks the port but not the address.
 *
 * Every write is asserted by body, and any write this capture does not expect,
 * and any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, hosts at example.net or .invalid, and
 * the printer and the refused webhook use RFC 5737 addresses. No key or secret
 * shown is real.
 */

/** What the server answers when a PayPal or webhook connection is refused. */
const PAYPAL_REFUSAL = 'PayPal needs: Client ID, Client Secret';
const WEBHOOK_REFUSAL = /^URL resolves to a private\/internal IP address \(192\.0\.2\.10\)/;

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-06-integrations', async ({ page }) => {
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

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
  const group = (label: string) =>
    nav.locator(`button[aria-controls="submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-')}"]`);
  const openGroup = async (label: string) => {
    const button = group(label);
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
  };
  const settingsSection = (name: string) =>
    main.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true });
  const card = (type: string) => main.getByTestId(`integration-card-${type}`);
  const connectDialog = (name: string) => page.getByRole('dialog', { name: `Connect ${name}`, exact: true });
  const stepUpDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  /** An error message stays until it is closed, and would sit over the next shot. */
  const closeNotice = async (text: string | RegExp) => {
    await tap(page, page.getByRole('button', { name: 'Close this notice', exact: true }));
    await expect(page.getByText(text)).toHaveCount(0);
  };

  await recordShots(page, '03-admin-06-integrations', async (shot) => {
    // ── The Integrations page ──

    await shot('intro', async () => {
      await expect(group('Forms & Comms')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('module-on', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings**');
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await settle(page);
      await tap(page, settingsSection('Modules'));
      await expect(main.getByText('7 / 12 enabled')).toBeVisible();
      const enable = main.getByRole('button', { name: 'Enable External Integrations', exact: true });
      await centre(page, enable);
      await page.waitForTimeout(800);
      await tap(page, enable);
      await expect.poll(() => state.modulePatches).toEqual([{ integrations: true }]);
      await expect(main.getByRole('button', { name: 'Disable External Integrations', exact: true })).toBeVisible();
      await expect(main.getByText('8 / 12 enabled')).toBeVisible();
    });

    await shot('catalog', async () => {
      await openGroup('Forms & Comms');
      await tap(page, navButton('Integrations'));
      await page.waitForURL('**/integrations');
      await main.getByRole('heading', { name: 'Integrations', level: 1 }).waitFor();
      const stats = main.getByRole('region', { name: 'Integration statistics' });
      // Coming Soon entries cannot be used, so they are not counted as available.
      await expect(stats).toContainText('Available Integrations15');
      await expect(stats).toContainText('Active0');
      await expect(stats).toContainText('Ready to Set Up15');
      await expect(main.getByText('Coming Soon', { exact: true })).toHaveCount(15);
      await settle(page);
      await centre(page, stats);
    });

    await shot('history', async () => {
      const history = main.getByRole('heading', { name: 'Historical Data Import', level: 2 });
      await centre(page, history);
      await expect(main.getByRole('link', { name: 'Open', exact: true })).toBeVisible();
    });

    await shot('stepup', async () => {
      await centre(page, card('paypal'));
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'Connect PayPal', exact: true }));
      const dialog = connectDialog('PayPal');
      await dialog.waitFor();
      await expect(dialog.getByLabel('Client ID')).toHaveValue('');
      await expect(dialog.getByLabel('Client Secret')).toHaveValue('');
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await stepUpDialog.waitFor();
      expect(state.refused).toEqual(['POST /integrations/int-paypal/connect']);
      const code = stepUpDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUpDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect(stepUpDialog).toHaveCount(0);
    });

    await shot('keys-first', async () => {
      // The retried connect, as the form sends it: blank keys are left out.
      await expect
        .poll(() => state.connects)
        .toEqual([
          {
            id: 'int-paypal',
            body: {
              config: {
                environment: 'sandbox',
                auto_apply_payments: true,
                paypal_me_url: '',
                account_email: '',
                webhook_id: '',
              },
            },
          },
        ]);
      await expect(page.getByText(PAYPAL_REFUSAL)).toBeVisible();
      await page.waitForTimeout(3500);
      const dialog = connectDialog('PayPal');
      await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(dialog).toHaveCount(0);
      await closeNotice(PAYPAL_REFUSAL);
      await expect(main.getByRole('button', { name: 'Connect PayPal', exact: true })).toBeVisible();
    });

    // ── Calendar feeds ──

    await shot('ical-open', async () => {
      await centre(page, card('ical'));
      await tap(page, main.getByRole('button', { name: 'Connect iCalendar (ICS)', exact: true }));
      const dialog = connectDialog('iCalendar (ICS)');
      await dialog.waitFor();
      await page.waitForTimeout(800);
      for (const label of ['Business Meeting', 'Training', 'Public Education']) {
        await tap(page, dialog.getByRole('checkbox', { name: label, exact: true }));
      }
      await tap(page, dialog.getByRole('checkbox', { name: /^Include duty shifts/ }));
      await page.waitForTimeout(600);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(2);
      expect(state.connects[1]).toEqual({
        id: 'int-ical',
        body: {
          config: {
            included_event_types: ['business_meeting', 'training', 'public_education'],
            include_shifts: true,
            include_outreach_details: false,
          },
        },
      });
      await expect(dialog).toHaveCount(0);
    });

    const feedLink = card('ical').getByRole('textbox', { name: 'Department events feed URL', exact: true });

    await shot('ical-link', async () => {
      await expect(feedLink).toHaveValue(`${SHOWN_ORIGIN}/api/public/v1/calendar/org/feed-token-first-0000.ics`);
      await expect(card('ical')).toContainText('Connected');
      await centre(page, card('ical'));
    });

    await shot('ical-reset', async () => {
      await tap(page, card('ical').getByRole('button', { name: 'Reset link', exact: true }));
      const ask = page.getByRole('dialog', { name: 'Reset the department feed link?', exact: true });
      await ask.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, ask.getByRole('button', { name: 'Reset link', exact: true }));
      await expect.poll(() => state.feedRotations).toBe(1);
      await expect(feedLink).toHaveValue(`${SHOWN_ORIGIN}/api/public/v1/calendar/org/feed-token-second-0000.ics`);
    });

    await shot('calendars', async () => {
      await centre(page, card('google-calendar'));
      await expect(card('google-calendar')).toContainText('Coming Soon');
      await expect(card('outlook')).toContainText('Coming Soon');
      await expect(card('google-calendar').getByRole('button')).toHaveCount(0);
    });

    // ── Webhooks ──

    await shot('webhook-refused', async () => {
      await centre(page, card('generic-webhook'));
      await tap(page, main.getByRole('button', { name: 'Connect Generic Webhooks', exact: true }));
      const dialog = connectDialog('Generic Webhooks');
      await dialog.waitFor();
      const url = dialog.getByLabel('Webhook URL');
      await tap(page, url);
      await url.pressSequentially(STATION_WEBHOOK, { delay: 45 });
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(3);
      expect(state.connects[2]).toEqual({
        id: 'int-generic-webhook',
        body: { config: { url: STATION_WEBHOOK, secret: '' } },
      });
      await expect(page.getByText(WEBHOOK_REFUSAL)).toBeVisible();
    });

    await shot('webhook-connect', async () => {
      await closeNotice(WEBHOOK_REFUSAL);
      const dialog = connectDialog('Generic Webhooks');
      const url = dialog.getByLabel('Webhook URL');
      await url.fill('');
      await url.pressSequentially(PUBLIC_WEBHOOK, { delay: 45 });
      const secret = dialog.getByLabel('Secret (optional)');
      await tap(page, secret);
      await secret.pressSequentially(WEBHOOK_SECRET, { delay: 45 });
      await tap(page, dialog.getByRole('checkbox', { name: /^A shift is created/ }));
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(4);
      expect(state.connects[3]).toEqual({
        id: 'int-generic-webhook',
        body: { config: { url: PUBLIC_WEBHOOK, secret: WEBHOOK_SECRET, event_types: ['shift.created'] } },
      });
      await expect(dialog).toHaveCount(0);
    });

    await shot('webhook-test', async () => {
      await centre(page, card('generic-webhook'));
      await expect(card('generic-webhook')).toContainText('Connected');
      await tap(page, card('generic-webhook').getByRole('button', { name: 'Test Generic Webhooks', exact: true }));
      await expect.poll(() => state.connectionTests).toEqual(['int-generic-webhook']);
      await expect(page.getByText('Test webhook delivered successfully')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, card('slack'));
    });

    // ── Email ──

    await shot('email-link', async () => {
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await tap(page, settingsSection('Email'));
      await main.getByRole('heading', { name: 'Email Configuration', level: 3 }).waitFor();
      await expect(main.getByTestId('email-link-domain-url')).toHaveText(SHOWN_ORIGIN);
      await expect(main.getByText('Set by the FRONTEND_URL setting.')).toBeVisible();
      await noDevOrigin();
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'Email link address', level: 4 }));
    });

    const platforms = main.getByRole('group', { name: 'Email Platform' });

    await shot('email-platform', async () => {
      await expect(platforms.getByRole('button', { name: 'SMTP (any provider)', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(main.getByLabel('SMTP Host')).toHaveValue('smtp.example.com');
      await centre(page, platforms);
      await page.waitForTimeout(2500);
      await centre(page, main.getByLabel('Fill in settings for a known provider'));
    });

    await shot('email-trap', async () => {
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'Not configured', exact: true }));
      await expect(main.getByRole('alert').filter({ hasText: 'no platform is selected' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Test Connection', exact: true })).toBeDisabled();
      await centre(page, main.getByRole('alert').filter({ hasText: 'no platform is selected' }));
    });

    await shot('email-test', async () => {
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'SMTP (any provider)', exact: true }));
      await expect(main.getByRole('alert').filter({ hasText: 'no platform is selected' })).toHaveCount(0);
      const test = main.getByRole('button', { name: 'Test Connection', exact: true });
      await centre(page, test);
      await tap(page, test);
      await expect.poll(() => state.emailTests).toEqual([EMAIL_SERVICE]);
      await expect(page.getByText('SMTP connection successful')).toBeVisible();
      await noDevOrigin();
    });

    // ── Label printers ──

    await shot('printers-open', async () => {
      await tap(page, settingsSection('Label Printers'));
      await main.getByRole('heading', { name: 'Label Printers', level: 3 }).waitFor();
      await expect(main.getByText(/^No label printers yet\./)).toBeVisible();
      await expect(main.getByText(/^The server prints only to networks listed in its/)).toBeVisible();
      await settle(page);
    });

    await shot('printer-add', async () => {
      await tap(page, main.getByRole('button', { name: 'Add a printer', exact: true }));
      await main.getByRole('heading', { name: 'Add a printer', level: 4 }).waitFor();
      await expect(main.getByLabel('Printer language')).toHaveValue('zpl');
      for (const [label, value] of [
        ['Name', PRINTER.name],
        [/^Location/, PRINTER.location],
        ['Hostname or IP address', PRINTER.host],
      ] as const) {
        const field = main.getByLabel(label, typeof label === 'string' ? { exact: true } : {});
        await tap(page, field);
        await field.pressSequentially(value, { delay: 45 });
      }
      await expect(main.getByLabel('Port', { exact: true })).toHaveValue('9100');
      await centre(page, main.getByLabel('Port', { exact: true }));
    });

    await shot('printer-probe', async () => {
      await expect(main.getByLabel('Resolution')).toHaveValue('203');
      await tap(page, main.getByRole('button', { name: 'Test connection', exact: true }));
      await expect.poll(() => state.probes).toEqual([{ host: PRINTER.host, port: 9100, language: 'zpl' }]);
      await expect(main.getByLabel('Resolution')).toHaveValue('300');
      await expect(main.getByText('ZPL desktop printer · 300 dpi · V1.0')).toBeVisible();
      await page.waitForTimeout(2500);
      const add = main.getByRole('button', { name: 'Add printer', exact: true });
      await centre(page, add);
      await tap(page, add);
      await expect
        .poll(() => state.printerCreates)
        .toEqual([
          {
            name: PRINTER.name,
            host: PRINTER.host,
            port: 9100,
            language: 'zpl',
            dpi: 300,
            label_format: 'zebra_2x1',
            location: PRINTER.location,
            is_default: true,
          },
        ]);
      await expect(main.getByText(PRINTER.name, { exact: true })).toBeVisible();
    });

    await shot('printer-test', async () => {
      await centre(page, main.getByText(PRINTER.name, { exact: true }));
      await tap(page, main.getByRole('button', { name: 'Send test label', exact: true }));
      await expect.poll(() => state.testLabels).toEqual(['printer-1']);
      await expect(page.getByText(`Test label sent to ${PRINTER.name}`)).toBeVisible();
      await page.waitForTimeout(2500);
      const status = main.getByRole('button', { name: 'Check status', exact: true });
      const box = await status.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await centre(page, main.getByRole('heading', { name: 'Organization Settings', level: 1 }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
