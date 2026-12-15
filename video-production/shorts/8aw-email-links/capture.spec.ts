import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AW — "Your Emailed Links Open 'localhost'".
 *
 * On a phone, as the System Owner, at the department's public address: the
 * Email settings section's Email link address card says links go to
 * localhost, in red. "Use the address I'm on now" fills the public address,
 * Save and Change address send it (`PUT .../email/link-domain`, which the
 * capture asserts), and Go back to the server setting removes it again
 * (`DELETE`, also asserted).
 *
 * The page is served at https://logbook.example.org (RFC 2606) rather than
 * localhost: the card compares the address the viewer is on with the one in
 * emails, and only an administrator on the public address sees the case the
 * short is about. Requests to that origin are answered from the dev server;
 * API calls fall through to the mocks.
 */

const PUBLIC = 'https://logbook.example.org';
const LOOPBACK = 'http://localhost:3000';

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const serverSetting = {
  effective_url: LOOPBACK,
  configured_url: LOOPBACK,
  deployment_url: LOOPBACK,
  override_url: null,
  source: 'unresolved_loopback',
  is_loopback: true,
  is_private_network: false,
  is_https: false,
  email_enabled: true,
  allowed_hosts: ['logbook.example.org'],
};

let domain: Record<string, unknown> = serverSetting;
let saved: unknown = null;
let cleared = false;

async function servePublicOrigin(page: Page) {
  const dev = process.env.PLAYWRIGHT_BASE_URL || LOOPBACK;
  await page.route(`${PUBLIC}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fallback();
    const response = await route.fetch({ url: `${dev}${url.pathname}${url.search}` });
    return route.fulfill({ response });
  });
}

async function mockLinkDomain(page: Page) {
  await page.route('**/api/v1/organization/settings/email/link-domain', async (route) => {
    const method = route.request().method();
    if (method === 'PUT') {
      saved = route.request().postDataJSON();
      const url = (saved as { url?: string }).url ?? '';
      domain = {
        ...serverSetting,
        effective_url: url,
        override_url: url,
        source: 'override',
        is_loopback: false,
        is_https: url.startsWith('https://'),
      };
    } else if (method === 'DELETE') {
      cleared = true;
      domain = serverSetting;
    }
    return json(route, domain);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8aw-email-links', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'settings.manage', 'system.manage_link_domain'],
  });
  await mockLinkDomain(page);
  await servePublicOrigin(page);
  await page.goto(`${PUBLIC}/login`);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.goto(`${PUBLIC}/settings?tab=email`);
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = page.locator('section[aria-labelledby="email-link-domain-heading"]');
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));

  await recordShots(
    page,
    '8aw-email-links',
    async (shot) => {
      await shot('hook', async () => {
        const heading = seen(card.getByText('Email link address', { exact: true }));
        await heading.waitFor();
        await page.waitForTimeout(600);
        await centre(page, heading);
      });
      await shot('red', async () => {
        const alert = seen(card.getByText(/only works on the server itself/));
        await alert.waitFor();
        await centre(page, alert);
      });
      await shot('change', async () => {
        const here = seen(card.getByRole('button', { name: /Use the address I.m on now/ }));
        await centre(page, here);
        await page.waitForTimeout(500);
        await tap(page, here);
        await page.waitForTimeout(500);
        await tap(page, seen(card.getByRole('button', { name: 'Save', exact: true })));
        await seen(dialog.getByText('Change the email link address?')).waitFor();
        await page.waitForTimeout(1200);
        await tap(page, seen(dialog.getByRole('button', { name: 'Change address' })));
        await seen(page.getByText('Email link address changed')).waitFor();
        if ((saved as { url?: string } | null)?.url !== PUBLIC)
          throw new Error(`the public address was not saved: ${JSON.stringify(saved)}`);
      });
      await shot('owner', async () => {
        const url = seen(card.getByTestId('email-link-domain-url'));
        await centre(page, url);
        await seen(card.getByText(/Set on this screen by an IT administrator/)).waitFor();
      });
      await shot('revert', async () => {
        const back = seen(card.getByRole('button', { name: 'Go back to the server setting' }));
        await centre(page, back);
        await page.waitForTimeout(400);
        await tap(page, back);
        await page.waitForTimeout(1000);
        await tap(page, seen(dialog.getByRole('button', { name: 'Use server setting' })));
        await seen(page.getByText('Email links use the server setting again')).waitFor();
        if (!cleared) throw new Error('the saved address was not removed');
      });
    },
    // The loopback address is this short's subject: it is what the bad links open.
    { allowOrigin: true }
  );
});
