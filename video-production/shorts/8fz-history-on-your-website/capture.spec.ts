import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  ZONE,
  centre,
  choose,
  decoyOrigin,
  prepare,
  recordShots,
  settle,
  tap,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FZ — "History on Your Website", on a phone, as the department's
 * historian (history.view and history.manage; handbook 01, "The Public
 * Website").
 *
 * History › **Titles, lists and clearance** (headed "Titles and Clearance")
 * is scrolled to **Public website** (`PublicWebsiteSettings.tsx`). The
 * Public Portal is switched off, so the note reads "The Public Portal is
 * switched off, so no other website can reach History yet." Every switch
 * under **Show on the website** starts off, as the server's unsaved row does
 * (`HistoryPublicService.settings`); People, Photos and Today in history are
 * turned on, and each sends its own `PUT /history/public-settings` holding
 * only that switch. **Style** → Dark and **Show the department's name and
 * logo** (on by default) → off send `{widget_theme: "dark"}` and
 * `{widget_show_branding: false}`.
 *
 * **Make a widget link** is answered with an invented token that cannot be a
 * real one: the server only looks up tokens of 32 to 64 characters
 * (`settings_for_widget`) and its own are base64url of 32 random bytes. The
 * snippet is built from `window.location.origin`, which `decoyOrigin` shows
 * as the `.invalid` address. **Copy code** puts the snippet on the clipboard,
 * and the capture reads it back. **Replace the link** asks first, then posts
 * again for a second invented token; **Remove the link** asks, then sends
 * `DELETE`. Last, **What a website can call** is opened.
 *
 * The department's website list (Organization Settings → Forms) is
 * `https://www.example.org`. Every GET the signIn fixtures' catch-all
 * answers with `{}` is recorded and fails the capture. Every name is
 * invented; no QR code is on screen.
 */

const PERMISSIONS = ['history.view', 'history.manage'];
const FIRST_TOKEN = 'demo-not-a-real-token';
const SECOND_TOKEN = 'demo-replacement-not-real';
const WEBSITE = 'https://www.example.org';

const snippet = (origin: string, token: string) =>
  `<iframe src="${origin}/embed/history/${token}" title="Today in history" style="width:100%;height:260px;border:0" loading="lazy"></iframe>`;

const TITLES = [
  { name: 'Chief', source: 'rank' },
  { name: 'Captain', source: 'rank' },
  { name: 'Lieutenant', source: 'rank' },
  { name: 'Hose Company Foreman', source: 'custom' },
].map((t, i) => ({
  id: `title-${i}`,
  ...t,
  sort_order: i,
  is_retired: false,
  show_on_timeline: false,
  usage_count: 3 - (i % 3),
}));

const STEPS = [
  {
    id: 'step-1',
    step_order: 1,
    name: 'Historian review',
    position_id: 'pos-historian',
    position_name: 'Historian',
    blocked: false,
  },
];
const POSITIONS = [{ id: 'pos-historian', name: 'Historian' }];

const list = (names: string[]) =>
  names.map((name, i) => ({
    id: `${name.toLowerCase().replace(/ /g, '-')}`,
    name,
    sort_order: i,
    is_retired: false,
    usage_count: 0,
  }));

/** The settings as the server holds them; the writes below change them. */
const settings = {
  people: false,
  honor_roll: false,
  photos: false,
  documents: false,
  events: false,
  apparatus: false,
  stations: false,
  articles: false,
  timeline: false,
  today: false,
  widget_theme: 'auto',
  widget_show_branding: true,
  widget_link_exists: false,
  widget_token_created_at: null as string | null,
  portal_enabled: false,
  portal_has_key: false,
  widget_websites: [WEBSITE],
};

const state = {
  puts: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['history', 'events'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/history/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/history\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);

      if (method === 'GET') {
        if (path === 'clearance/queue') return json(route, []);
        if (path === 'people') return json(route, { items: [], total: 0 });
        if (path === 'today') return json(route, []);
        if (path === 'articles') return json(route, { items: [], total: 0 });
        if (path === 'titles') return json(route, TITLES);
        if (path === 'clearance/steps') return json(route, STEPS);
        if (path === 'clearance/positions') return json(route, POSITIONS);
        if (path === 'public-settings') return json(route, settings);
        if (path === 'sources') return json(route, list(['Oakville Example Gazette', 'Walter Example family']));
        if (path === 'document-types') return json(route, list(['Letter', 'Minutes', 'Newspaper clipping']));
        if (path === 'stations') return json(route, list(['Station 1, Main Street']));
        if (path === 'apparatus-types') return json(route, list(['Engine', 'Ladder', 'Hose wagon']));
        if (path === 'event-types') return json(route, list(['Fire', 'Dedication', 'Parade']));
      }
      if (path === 'public-settings' && method === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.puts.push(body);
        Object.assign(settings, body);
        return json(route, settings);
      }
      if (path === 'public-settings/widget-link' && method === 'POST') {
        const token = settings.widget_link_exists ? SECOND_TOKEN : FIRST_TOKEN;
        Object.assign(settings, { widget_link_exists: true, widget_token_created_at: '2026-12-19T16:00:00Z' });
        return json(route, { token }, 201);
      }
      if (path === 'public-settings/widget-link' && method === 'DELETE') {
        Object.assign(settings, { widget_link_exists: false, widget_token_created_at: null });
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fz-history-on-your-website', async ({ page }) => {
  test.setTimeout(300_000);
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
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

  await prepare(page);
  await decoyOrigin(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/history');

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'History sections' });
  await expect(main.getByRole('heading', { level: 1, name: 'Department History' })).toBeVisible();
  await settle(page);

  const website = main.getByRole('region', { name: 'Public website' });
  const shown = website.getByRole('group', { name: 'Show on the website' });
  const code = website.getByRole('textbox', { name: /Paste this into your website/ });
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8fz-history-on-your-website', async (shot) => {
    await shot('hook', async () => {
      const link = sections.getByRole('link', { name: 'Titles, lists and clearance', exact: true });
      await centre(page, link);
      await page.waitForTimeout(400);
      await tap(page, link);
      await page.waitForURL('**/history/settings');
      await expect(main.getByRole('heading', { level: 1, name: 'Titles and Clearance' })).toBeVisible();
      await settle(page);
    });

    await shot('note', async () => {
      const heading = website.getByRole('heading', { level: 2, name: 'Public website' });
      await centre(page, heading);
      const note = website.getByRole('note').first();
      await expect(note).toContainText('The Public Portal is switched off, so no other website can reach History yet.');
      await expect(note.getByRole('link', { name: 'Open Public Portal settings' })).toHaveAttribute(
        'href',
        '/admin/public-portal'
      );
      await page.waitForTimeout(300);
    });

    await shot('switches', async () => {
      const boxes = shown.getByRole('checkbox');
      await expect(boxes).toHaveCount(10);
      for (const box of await boxes.all()) await expect(box).not.toBeChecked();
      await centre(page, shown);
      await page.waitForTimeout(1200);
      for (const [label, key] of [
        ['People', 'people'],
        ['Photos', 'photos'],
      ] as const) {
        const box = shown.getByRole('checkbox', { name: new RegExp(`^${label}`) });
        await tap(page, box);
        await expect(box).toBeChecked();
        expect(state.puts.at(-1)).toEqual({ [key]: true });
        await page.waitForTimeout(300);
      }
      const today = shown.getByRole('checkbox', { name: /^Today in history/ });
      await centre(page, today);
      await tap(page, today);
      await expect(today).toBeChecked();
      expect(state.puts.at(-1)).toEqual({ today: true });
    });

    await shot('style', async () => {
      const intro = website.getByRole('heading', { level: 3, name: '“Today in history” widget' });
      await centre(page, intro);
      await expect(website.getByText(`May be shown on: ${WEBSITE}`)).toBeVisible();
      await page.waitForTimeout(2500);
      const style = website.getByRole('combobox', { name: 'Style' });
      await choose(page, style, 'dark');
      await expect.poll(() => state.puts.length).toBe(4);
      expect(state.puts.at(-1)).toEqual({ widget_theme: 'dark' });
      const branding = website.getByRole('checkbox', { name: 'Show the department’s name and logo' });
      await expect(branding).toBeChecked();
      await tap(page, branding);
      await expect(branding).not.toBeChecked();
      expect(state.puts.at(-1)).toEqual({ widget_show_branding: false });
    });

    await shot('link', async () => {
      await tap(page, website.getByRole('button', { name: 'Make a widget link' }));
      await expect(code).toHaveValue(snippet(SHOWN_ORIGIN, FIRST_TOKEN));
      await centre(page, code);
      await page.waitForTimeout(600);
      await tap(page, website.getByRole('button', { name: 'Copy code' }));
      await expect(website.getByRole('button', { name: 'Copied' })).toBeVisible();
      // The clipboard holds the real snippet; only what is on screen wears the decoy.
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        snippet(new URL(DEV_SERVER).origin, FIRST_TOKEN)
      );
    });

    await shot('replace', async () => {
      const replace = website.getByRole('button', { name: 'Replace the link' });
      await centre(page, replace);
      await tap(page, replace);
      await expect(dialog.getByRole('heading', { name: 'Replace the widget link' })).toBeVisible();
      await page.waitForTimeout(1600);
      await tap(page, dialog.getByRole('button', { name: 'Replace link' }));
      await expect(code).toHaveValue(snippet(SHOWN_ORIGIN, SECOND_TOKEN));
      await centre(page, code);
    });

    await shot('remove', async () => {
      await tap(page, website.getByRole('button', { name: 'Remove the link' }));
      await expect(dialog.getByRole('heading', { name: 'Remove the widget link' })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, dialog.getByRole('button', { name: 'Remove link' }));
      await expect(website.getByRole('button', { name: 'Make a widget link' })).toBeVisible();
      await expect(code).toHaveCount(0);
    });

    await shot('calls', async () => {
      const summary = website.getByText('What a website can call', { exact: true });
      await centre(page, summary);
      await tap(page, summary);
      const calls = website.getByRole('listitem').filter({ hasText: 'GET /api/public/v1/history/' });
      await expect(calls).toHaveCount(12);
      await centre(page, calls.nth(6));
      await page.waitForTimeout(400);
    });
  });

  expect(state.writes).toEqual([
    'PUT public-settings',
    'PUT public-settings',
    'PUT public-settings',
    'PUT public-settings',
    'PUT public-settings',
    'POST public-settings/widget-link',
    'POST public-settings/widget-link',
    'DELETE public-settings/widget-link',
  ]);
  expect(state.puts).toEqual([
    { people: true },
    { photos: true },
    { today: true },
    { widget_theme: 'dark' },
    { widget_show_branding: false },
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
