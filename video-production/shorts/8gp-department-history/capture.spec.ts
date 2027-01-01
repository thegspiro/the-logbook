import { expect, test, type Page } from '@playwright/test';

import { TEST_DEPARTMENT, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GP — "Your Department's History Archive", on a phone, as an
 * administrator (settings.manage, no History permission of their own;
 * handbook 01, "History").
 *
 * Settings › Modules › Additional Modules: **Enable History** sends
 * `PATCH /organization/modules` with exactly `{history: true}` (asserted),
 * and the menu grows a **History** entry at once (the service broadcasts
 * the new module list to every navigation surface). Menu › History ›
 * Overview opens **Department History**: the section cards, **Today in
 * history** with one entry dated to this day in 1931, and **From the
 * archive**. The Honor Roll card lists one line-of-duty death with its date
 * and circumstances, and the name opens his record as a member reads it.
 *
 * **From the archive** is mocked the way `HistoryService.list_people`
 * orders it — by last name, not by date — so the narration says "the
 * published records", not "the latest". The administrator holds no
 * History permission, so every record is answered in its member view and
 * the page asks for drafts nowhere (asserted).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded
 * and fails the capture. Every name and place is invented.
 */

const PERMISSIONS = ['settings.view', 'settings.manage'];
const TODAY = dayKey(zoneDay(0));

const MODULES: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  communications: true,
  elections: true,
  minutes: true,
  reports: true,
  notifications: true,
  mobile: true,
  forms: true,
  integrations: false,
  facilities: true,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  prospective_members: true,
  public_info: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const state = {
  modules: { ...MODULES },
  patches: [] as unknown[],
  peopleQueries: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const modulesBody = () => ({
  configured: true,
  enabled_modules: ['members', 'events', 'documents', ...Object.keys(state.modules).filter((k) => state.modules[k])],
  module_settings: state.modules,
});

const WHITCOMBE = 'hm-whitcombe';

/** HistoryService.summary for four published records, in list_people's last-name order. */
const PEOPLE = [
  {
    id: 'hm-albright',
    display_name: 'Margaret Albright',
    last_name: 'Albright',
    first_name: 'Margaret',
    nickname: null,
    service_years: '1979–2011',
    titles: ['Captain'],
    is_memorial: false,
    is_line_of_duty_death: false,
    publication_level: 'members',
  },
  {
    id: 'hm-delgado',
    display_name: 'Henry "Hank" Delgado',
    last_name: 'Delgado',
    first_name: 'Henry',
    nickname: 'Hank',
    service_years: '1952–1984',
    titles: ['Chief'],
    is_memorial: false,
    is_line_of_duty_death: false,
    publication_level: 'public',
  },
  {
    id: 'hm-pruitt',
    display_name: 'Walter Pruitt',
    last_name: 'Pruitt',
    first_name: 'Walter',
    nickname: null,
    service_years: 'c. 1921–1949',
    titles: ['Engineer'],
    is_memorial: false,
    is_line_of_duty_death: false,
    publication_level: 'members',
  },
  {
    id: WHITCOMBE,
    display_name: 'Thomas Whitcombe',
    last_name: 'Whitcombe',
    first_name: 'Thomas',
    nickname: null,
    service_years: '1946–1958',
    titles: ['Lieutenant', 'Firefighter'],
    is_memorial: true,
    is_line_of_duty_death: true,
    publication_level: 'members',
  },
];

const DIED = '1958-02-14';
const CIRCUMSTANCES = 'Lost when the roof fell in at the Example Street warehouse fire.';

/** The Honor Roll entry: date and circumstances shown to members. */
const HONOR_ROLL = [
  {
    id: WHITCOMBE,
    display_name: 'Thomas Whitcombe',
    titles: ['Lieutenant', 'Firefighter'],
    service_years: '1946–1958',
    death_date: DIED,
    death_date_precision: 'day',
    death_date_circa: false,
    death_circumstances: CIRCUMSTANCES,
  },
];

/** HistoryService.member_view: no restricted field, the resting place kept to the historian. */
const WHITCOMBE_VIEW = {
  view: 'member',
  id: WHITCOMBE,
  display_name: 'Thomas Whitcombe',
  first_name: 'Thomas',
  middle_name: null,
  last_name: 'Whitcombe',
  suffix: null,
  nickname: null,
  badge_number: '14',
  biography_html:
    '<p>Tom Whitcombe joined the department in 1946, after the war, and was made a lieutenant in 1955. He drove Engine 2 for most of his years and taught the junior members to pack hose.</p>',
  is_memorial: true,
  is_line_of_duty_death: true,
  service_periods: [
    {
      id: 'sp-whitcombe-1',
      start_date: '1946-01-01',
      start_precision: 'year',
      start_circa: false,
      end_date: DIED,
      end_precision: 'day',
      end_circa: false,
      is_ongoing: false,
      notes: null,
      titles: [
        { id: 'ttl-firefighter', name: 'Firefighter' },
        { id: 'ttl-lieutenant', name: 'Lieutenant' },
      ],
    },
  ],
  relations: [],
  publication_level: 'members',
  redirected_from: null,
  death_date: DIED,
  death_date_precision: 'day',
  death_date_circa: false,
  death_circumstances: CIRCUMSTANCES,
};

/** One entry dated to this day and month, in 1931 (today_in_history). */
const TODAY_ENTRIES = [
  {
    key: 'event:hev-northside',
    kind: 'event',
    date: `1931-${TODAY.slice(5)}`,
    precision: 'day',
    circa: false,
    end_date: null,
    end_precision: null,
    end_circa: false,
    label: 'Northside Station dedicated',
    detail: null,
    record_type: 'event',
    record_id: 'hev-northside',
    event_type_id: null,
    event_type_name: null,
    publication_level: 'members',
  },
];

const page0 = { items: [], total: 0 };

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The navigation asks these on every page.
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // Settings loads these beside the module list; neither is on camera.
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, { appearance: { navigation_layout: 'left' } })
  );
  const blank = { line1: '', line2: '', city: '', state: '', zip: '' };
  await page.route('**/api/v1/organization/profile', (route) =>
    json(route, {
      name: TEST_DEPARTMENT,
      short_name: 'OFD',
      timezone: ZONE,
      phone: '',
      email: '',
      website: '',
      county: '',
      founded_year: null,
      logo: null,
      mailing_address: blank,
      physical_address_same: true,
      physical_address: blank,
    })
  );
  await page.route('**/api/v1/organization/modules', async (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON() as Record<string, boolean>;
      state.patches.push(body);
      state.modules = { ...state.modules, ...body };
    }
    return json(route, modulesBody());
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/history/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/history\//, '');
      const method = req.method();
      if (method !== 'GET') {
        state.writes.push(`${method} ${path}`);
        return route.fallback();
      }
      if (path === 'people') {
        state.peopleQueries.push(Object.fromEntries(url.searchParams.entries()));
        return json(route, { items: PEOPLE, total: PEOPLE.length });
      }
      if (path === 'clearance/queue') return json(route, []);
      if (path === 'today') return json(route, TODAY_ENTRIES);
      if (path === 'honor-roll') return json(route, HONOR_ROLL);
      if (path === `people/${WHITCOMBE}`) return json(route, WHITCOMBE_VIEW);
      if (path === `people/${WHITCOMBE}/timeline`) return json(route, []);
      if (['media', 'documents', 'events', 'articles'].includes(path)) return json(route, page0);
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gp-department-history', async ({ page }) => {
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

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/settings?tab=modules');

  const main = page.getByRole('main');
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const enable = main.getByRole('button', { name: 'Enable History' });
  await expect(main.getByRole('heading', { name: 'Standard Modules' })).toBeVisible();
  // The dev server compiles a lazy page on its first request, which held the
  // menu shot on the closed drawer for ten seconds. Compile the three pages now.
  await page.evaluate(async () => {
    for (const name of ['HistoryHomePage', 'HistoryHonorRollPage', 'HistoryPersonPage']) {
      await import(/* @vite-ignore */ `/src/modules/history/pages/${name}.tsx`);
    }
  });
  await settle(page);

  await recordShots(page, '8gp-department-history', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(500);
      const additional = main
        .getByRole('button', { name: /Additional Modules/ })
        .or(main.getByRole('tab', { name: /Additional Modules/ }))
        .locator('visible=true')
        .first();
      await centre(page, additional);
      await tap(page, additional);
      await expect(main.getByRole('heading', { name: 'Additional Modules' })).toBeVisible();
      await centre(page, enable);
      await tap(page, enable);
      await expect(main.getByRole('button', { name: 'Disable History' })).toBeVisible();
      expect(state.patches).toEqual([{ history: true }]);
    });

    const sections = main.getByRole('navigation', { name: 'History sections' });
    await shot('overview', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await menu.waitFor();
      // tap scrolls the drawer to each item itself; a centre first cost seconds.
      await tap(page, menuEntry(menu, { name: 'History', exact: true }));
      const overview = menuEntry(menu, { name: 'Overview', exact: true });
      await overview.waitFor();
      await tap(page, overview);
      await page.waitForURL('**/history');
      await expect(main.getByRole('heading', { level: 1, name: 'Department History' })).toBeVisible();
      for (const name of ['Member records', 'Photos and media', 'Documents', 'Timeline', 'Honor Roll']) {
        await expect(sections.getByRole('link', { name, exact: true })).toBeVisible();
      }
      // No History permission: no Import a roster, but settings.manage opens the settings card.
      await expect(sections.getByRole('link', { name: 'Import a roster' })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, sections.getByRole('link', { name: 'Stations', exact: true }));
      await page.waitForTimeout(500);
    });

    await shot('today', async () => {
      const today = main.getByRole('region', { name: 'Today in history' });
      await expect(today).toContainText('1931');
      await expect(today.getByRole('link', { name: 'Northside Station dedicated' })).toBeVisible();
      await centre(page, today);
      await page.waitForTimeout(1400);
      const archive = main.getByRole('region', { name: 'From the archive' });
      await expect(archive.getByRole('link')).toHaveText([
        'Margaret Albright',
        'Henry "Hank" Delgado',
        'Walter Pruitt',
        'Thomas Whitcombe',
      ]);
      await centre(page, archive);
      await page.waitForTimeout(700);
    });

    await shot('honor', async () => {
      const honor = sections.getByRole('link', { name: 'Honor Roll', exact: true });
      await centre(page, honor);
      await tap(page, honor);
      await page.waitForURL('**/history/honor-roll');
      await expect(main.getByRole('heading', { level: 1, name: 'Honor Roll' })).toBeVisible();
      const card = main.locator('ul.card-grid > li').first();
      await expect(card).toContainText('Lieutenant, Firefighter');
      await expect(card).toContainText('1946–1958');
      await expect(card).toContainText('Died Feb 14, 1958');
      await expect(card).toContainText(CIRCUMSTANCES);
      await settle(page);
      await page.waitForTimeout(600);
    });

    await shot('person', async () => {
      await tap(page, main.getByRole('link', { name: 'Thomas Whitcombe' }));
      await page.waitForURL(`**/history/people/${WHITCOMBE}`);
      const title = main.getByRole('heading', { level: 1, name: 'Thomas Whitcombe' });
      await expect(title).toBeVisible();
      await expect(main.getByText('Died in the line of duty')).toBeVisible();
      await expect(main.getByText('1946 – Feb 14, 1958')).toBeVisible();
      // The member view: no Publication panel and no Historian only fields.
      await expect(main.getByRole('heading', { name: 'Historian only' })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Publication' })).toHaveCount(0);
      await settle(page);
      await page.waitForTimeout(400);
      await centre(page, main.getByRole('heading', { name: 'Biography' }));
      await page.waitForTimeout(800);
      await centre(page, main.getByRole('heading', { name: 'In memoriam' }));
      await page.waitForTimeout(600);
    });
  });

  expect(state.patches).toEqual([{ history: true }]);
  expect(state.writes).toEqual([]);
  // Without a History permission the overview asks for no drafts (the dev
  // build's strict mode runs the load twice).
  expect(state.peopleQueries.length).toBeGreaterThan(0);
  for (const query of state.peopleQueries) expect(query).toEqual({ published: 'true', limit: '8' });
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
