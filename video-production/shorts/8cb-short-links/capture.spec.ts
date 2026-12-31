import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  ZONE,
  centre,
  decoyOrigin,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8CB — "One Short Link for the Open House Flyer", on a phone, for a
 * communications or outreach officer holding links.view and links.manage.
 *
 * Short Links (/links) lists one older link with clicks. New link opens the
 * New short link dialog: Goes to takes the sign-up address, Label "Open house
 * flyer", and Short name is typed key by key while the hint under it reads
 * "Your link will be <origin>/go/open-house". The app builds that address
 * from window.location.origin, so decoyOrigin shows the decoy `.invalid`
 * origin wherever the dev server's would appear. Create link is asserted to
 * POST /links with exactly destination_url, title and code (Expires left
 * blank, so expires_at is omitted), the "Link created" toast shows, and the
 * list, read again, has the new link On with 0 clicks.
 *
 * The QR code button is not pressed: no code is on screen. The closing line
 * (the module is off until switched on under Organization Settings → Modules
 * → Additional Modules) is said over the list, not filmed.
 *
 * Every GET under /links is answered here; any other is recorded and fails
 * the capture, as is any GET the E2E fixtures' catch-all answers with `{}`.
 * Every name and address is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const iso = (d: Date) => d.toISOString();
const MORNING = zoned(zoneDay(0), 10, 0);

const DESTINATION = 'https://www.example.org/events/2027-open-house-registration?ref=flyer';
const LABEL = 'Open house flyer';
const CODE = 'open-house';

/** A link the department made for last autumn's recruitment night. */
const RECRUITMENT = {
  id: 'link-recruitment',
  code: 'join',
  short_path: '/go/join',
  destination_url: 'https://www.example.org/volunteer/apply',
  title: 'Recruitment night poster',
  is_active: true,
  expires_at: null,
  is_live: true,
  click_count: 212,
  last_clicked_at: iso(zoned(zoneDay(-1), 19, 40)),
  created_by: 'user-1',
  created_at: iso(zoned(zoneDay(-75), 9, 0)),
  updated_at: iso(zoned(zoneDay(-75), 9, 0)),
};

const state = {
  links: [RECRUITMENT] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  // Registered after signIn's fixtures, so these answer first for their URLs.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The navigation asks both; an outreach officer supervises no crew and
  // decides no training waivers.
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // A real answer, so the module gate reads a decision rather than the
  // fixtures' unconfigured `{}`.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['training', 'scheduling', 'events', 'documents', 'links'],
      module_settings: {},
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/links' || url.pathname.startsWith('/api/v1/links/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/links\/?/, '');
      const method = req.method();
      if (path === '' && method === 'GET') return json(route, { items: state.links, total: state.links.length });
      if (path === '' && method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        const now = iso(MORNING);
        const link = {
          id: 'link-open-house',
          code: CODE,
          short_path: `/go/${CODE}`,
          destination_url: DESTINATION,
          title: LABEL,
          is_active: true,
          expires_at: null,
          is_live: true,
          click_count: 0,
          last_clicked_at: null,
          created_by: 'user-1',
          created_at: now,
          updated_at: now,
        };
        state.links = [link, ...state.links];
        return json(route, link, 201);
      }
      if (method === 'GET') state.unmocked.add(`GET /links/${path}`);
      else state.unexpected.push(`${method} /links/${path}`);
      return json(route, { detail: 'Not in this short' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cb-short-links', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await decoyOrigin(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: ['links.view', 'links.manage'] });
  await mock(page);
  await page.goto('/links');

  const main = page.getByRole('main');
  const newLink = main.getByRole('button', { name: 'New link' });
  await newLink.waitFor();
  await expect(main.getByRole('link', { name: RECRUITMENT.title, exact: true })).toBeVisible();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'New short link' });
  const goesTo = dialog.locator('#link-destination');
  const label = dialog.locator('#link-title');
  const code = dialog.locator('#link-code');
  const codeHint = dialog.locator('#link-code-hint');

  await recordShots(page, '8cb-short-links', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await tap(page, newLink);
      await dialog.waitFor();
      await expect(goesTo).toBeVisible();
      await page.waitForTimeout(500);
    });

    await shot('goes', async () => {
      await tap(page, goesTo);
      await goesTo.fill(DESTINATION);
      await page.waitForTimeout(600);
    });

    await shot('label', async () => {
      await tap(page, label);
      await label.pressSequentially(LABEL, { delay: 60 });
      await page.waitForTimeout(400);
    });

    await shot('name', async () => {
      await centre(page, code);
      await expect(codeHint).toContainText('Leave it blank and a short one is made for you');
      await tap(page, code);
      await code.pressSequentially(CODE, { delay: 140 });
      await expect(codeHint).toHaveText(`Your link will be ${SHOWN_ORIGIN}/go/${CODE}`);
      await page.waitForTimeout(800);
    });

    await shot('create', async () => {
      const expires = dialog.locator('#link-expires');
      await centre(page, expires);
      await expect(expires).toHaveValue('');
      await page.waitForTimeout(900);
      await tap(page, dialog.getByRole('button', { name: 'Create link' }));
      await expect.poll(() => state.created.length).toBe(1);
      // Exactly these keys: a blank Expires is left out rather than sent empty.
      expect(state.created[0]).toEqual({ destination_url: DESTINATION, title: LABEL, code: CODE });
      await expect(page.getByText('Link created')).toBeVisible();
      await expect(dialog).toBeHidden();
    });

    // The breadcrumb above the title is a list too.
    const rows = main.getByRole('list', { name: 'Short links' }).getByRole('listitem');
    const card = rows.filter({ has: page.getByRole('link', { name: LABEL, exact: true }) });
    await shot('list', async () => {
      await expect(card).toBeVisible();
      await expect(card).toContainText(`${SHOWN_ORIGIN}/go/${CODE}`);
      await expect(card).toContainText('0 clicks');
      await expect(card.locator('.badge')).toHaveText('On');
      await expect(rows.first()).toContainText(LABEL);
      await centre(page, card);
      await page.waitForTimeout(1500);
    });

    await shot('module', async () => {
      // Far enough that the older link's 212 clicks clear the tab bar too.
      await expect(rows.nth(1)).toContainText('212 clicks');
      await page.evaluate(() => window.scrollBy({ top: 130, behavior: 'smooth' }));
      await page.waitForTimeout(1500);
    });
  });

  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
