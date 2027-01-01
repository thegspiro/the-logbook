import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEV_SERVER, SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EJ — "Your Old Firehouses Have Pages", on a phone, as the
 * department's historian (history.manage and history.publish; handbook 01,
 * "Stations").
 *
 * History › Stations lists four invented stations. Typing "Hose House" into
 * **Search** finds Central Station by the name it went by until 1948, and
 * **Open during** "the 1920s" leaves the two stations open in that decade.
 * The browse mock filters the way `HistoryStationService.list_stations`
 * does (the name, number, address and names over time; open in the decade
 * when opened by its end and not closed before it began, a station with no
 * closing date counting only while still a fire station), and the capture
 * asserts each query the list sends.
 *
 * **Add a station** is then filled in (name, number, address, the year it
 * opened, Still a fire station, and one name over time with From and To)
 * and saved. The form makes the station by name first through the managed
 * list (`POST /history/stations` with `{name}`), then gives it its details
 * (`PUT /history/stations/{id}`); both bodies are asserted. The station page
 * that follows reads **Draft**, with **Publish to members** in its
 * **Publication** panel.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and address is invented.
 */

const NOW = '2026-12-19T16:00:00Z';
const NEW_ID = 'stn-westfield';
const PERMISSIONS = ['history.view', 'history.manage', 'history.publish'];

type Fate = 'in_use' | 'sold' | 'demolished' | 'repurposed' | 'museum' | 'unknown';
interface Name {
  id: string;
  name: string;
  number: string | null;
  start_date: string | null;
  start_precision: 'year';
  start_circa: boolean;
  end_date: string | null;
  end_precision: 'year';
  end_circa: boolean;
}
interface Station {
  id: string;
  name: string;
  number: string | null;
  address: string | null;
  opened: number | null;
  closed: number | null;
  fate: Fate;
  level: 'draft' | 'members' | 'public';
  names: Name[];
}

const period = (id: string, name: string, from: number, to: number): Name => ({
  id,
  name,
  number: null,
  start_date: `${from}-01-01`,
  start_precision: 'year',
  start_circa: false,
  end_date: `${to}-01-01`,
  end_precision: 'year',
  end_circa: false,
});

const STATIONS: Station[] = [
  {
    id: 'stn-market',
    name: 'Market Street Firehouse',
    number: null,
    address: '12 Market Street',
    opened: 1889,
    closed: 1923,
    fate: 'sold',
    level: 'members',
    names: [],
  },
  {
    id: 'stn-central',
    name: 'Central Station',
    number: 'Station 1',
    address: '100 Example Street',
    opened: 1912,
    closed: null,
    fate: 'in_use',
    level: 'members',
    names: [period('nm-central-1', 'Hose House No. 1', 1912, 1948)],
  },
  {
    id: 'stn-northside',
    name: 'Northside Station',
    number: 'Station 2',
    address: '250 Example Road',
    opened: 1931,
    closed: 1974,
    fate: 'demolished',
    level: 'members',
    names: [],
  },
  {
    id: 'stn-riverside',
    name: 'Riverside Station',
    number: 'Station 3',
    address: '75 River Example Drive',
    opened: 1956,
    closed: null,
    fate: 'in_use',
    level: 'public',
    names: [],
  },
];

/** station_span in history_station_service.py. */
const span = (s: Station): string | null => {
  if (s.closed === null && s.fate === 'in_use') return `${s.opened ?? '?'}–present`;
  if (s.opened === null && s.closed === null) return null;
  if (s.closed === null) return `${s.opened}–`;
  if (s.opened === null) return `?–${s.closed}`;
  return s.opened === s.closed ? String(s.opened) : `${s.opened}–${s.closed}`;
};

const summary = (s: Station) => ({
  id: s.id,
  name: s.name,
  number: s.number,
  address: s.address,
  span: span(s),
  fate: s.fate,
  is_retired: false,
  publication_level: s.level,
});

/** list_stations' search: the station's own text, or any name over time. */
const matches = (s: Station, search: string) => {
  const q = search.toLowerCase();
  return [s.name, s.number, s.address, ...s.names.flatMap((n) => [n.name, n.number])].some((v) =>
    (v ?? '').toLowerCase().includes(q)
  );
};

/** _open_in_decade: opened by the decade's end and not closed before it began. */
const openDuring = (s: Station, decade: number) =>
  s.opened !== null &&
  s.opened <= decade + 9 &&
  (s.closed !== null ? s.closed >= decade : s.fate === 'in_use' || s.opened >= decade);

const state = {
  browsed: [] as Record<string, string>[],
  created: [] as unknown[],
  updated: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** The new station as the PUT leaves it: still a draft. */
function westfield() {
  return {
    view: 'full',
    id: NEW_ID,
    name: 'Westfield Station',
    number: 'Station 4',
    address: '400 Example Avenue',
    opened_date: '1962-01-01',
    opened_precision: 'year',
    opened_circa: false,
    closed_date: null,
    closed_precision: 'year',
    closed_circa: false,
    fate: 'in_use',
    current_use: null,
    description: null,
    source_id: null,
    source_name: null,
    names: [{ ...period('nm-westfield-1', 'Westfield Hose Company', 1962, 1975) }],
    span: '1962–present',
    is_retired: false,
    publication_level: 'draft',
    redirected_from: null,
    research_notes: null,
    facility_id: null,
    facility_label: null,
    published_at: null,
    revision_number: 2,
    public_revision_number: null,
    public_changes_pending: false,
    clearance_required: true,
    cleared_for_public: false,
    clearance: null,
    can_edit: true,
    can_publish: true,
    created_at: NOW,
    updated_at: NOW,
  };
}

const page0 = { items: [], total: 0 };

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The navigation and the app shell ask these on every page. Facilities is
  // off, so the form offers no Start from a Facilities record.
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
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/history\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);
      // Positions that changed hands and wait for the Historian: none.
      if (path === 'position-changes' && method === 'GET') return json(route, []);

      if (path === 'stations/browse' && method === 'GET') {
        const params = Object.fromEntries(url.searchParams.entries());
        state.browsed.push(params);
        const search = params.search ?? '';
        const decade = params.decade ? Number(params.decade) : null;
        const items = STATIONS.filter(
          (s) => (!search || matches(s, search)) && (decade === null || openDuring(s, decade))
        ).map(summary);
        return json(route, { items, total: items.length });
      }
      // The managed list's create: the station is made by name first.
      if (path === 'stations' && method === 'POST') {
        state.created.push(req.postDataJSON());
        return json(
          route,
          { id: NEW_ID, name: 'Westfield Station', sort_order: 5, is_retired: false, usage_count: 0 },
          201
        );
      }
      if (path === `stations/${NEW_ID}` && method === 'PUT') {
        state.updated.push(req.postDataJSON());
        return json(route, westfield());
      }
      if (path === `stations/${NEW_ID}` && method === 'GET') return json(route, westfield());
      if (path === `stations/${NEW_ID}/timeline`) {
        return json(route, [
          {
            key: `station_opened:${NEW_ID}`,
            kind: 'station_opened',
            date: '1962-01-01',
            precision: 'year',
            circa: false,
            end_date: null,
            end_precision: null,
            end_circa: false,
            label: 'Westfield Station opened',
            detail: '400 Example Avenue',
            record_type: 'station',
            record_id: NEW_ID,
            event_type_id: null,
            event_type_name: null,
            publication_level: 'draft',
          },
        ]);
      }
      if (path === `stations/${NEW_ID}/revisions`) {
        const by = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
        return json(route, [
          { id: 'rev-2', revision_number: 2, kind: 'substantial', note: null, actor_name: by, created_at: NOW },
          { id: 'rev-1', revision_number: 1, kind: 'created', note: null, actor_name: by, created_at: NOW },
        ]);
      }
      if (['apparatus', 'media', 'documents', 'articles'].includes(path) && method === 'GET') {
        return json(route, page0);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ej-history-stations', async ({ page }) => {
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
  await page.goto('/history');

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'History sections' });
  await expect(main.getByRole('heading', { level: 1, name: 'Department History' })).toBeVisible();
  await settle(page);

  const cards = main.locator('ul.card-grid > li');
  const search = main.getByRole('searchbox', { name: 'Search' });
  const decade = main.getByRole('combobox', { name: 'Open during' });

  await recordShots(page, '8ej-history-stations', async (shot) => {
    await shot('hook', async () => {
      const stations = sections.getByRole('link', { name: 'Stations', exact: true });
      await centre(page, stations);
      await page.waitForTimeout(700);
      await tap(page, stations);
      await page.waitForURL('**/history/stations');
      await expect(main.getByRole('heading', { level: 1, name: 'Stations' })).toBeVisible();
      await expect(cards).toHaveCount(4);
      await settle(page);
    });

    await shot('search', async () => {
      await tap(page, search);
      await search.pressSequentially('Hose House', { delay: 90 });
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toContainText('Central Station');
      expect(state.browsed.at(-1)).toEqual({ search: 'Hose House', limit: '60', offset: '0' });
      await page.waitForTimeout(800);
    });

    await shot('decade', async () => {
      await search.fill('');
      await expect(cards).toHaveCount(4);
      await choose(page, decade, '1920');
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText('Market Street Firehouse');
      await expect(cards.nth(1)).toContainText('Central Station');
      expect(state.browsed.at(-1)).toEqual({ decade: '1920', limit: '60', offset: '0' });
      // Open during at the top, the two stations beneath it.
      await decade.evaluate((el) => {
        const label = el.closest('label') ?? el;
        window.scrollBy({ top: label.getBoundingClientRect().top - 80, behavior: 'smooth' });
      });
      await page.waitForTimeout(900);
      await page.waitForTimeout(600);
    });

    const form = main.locator('form');
    const field = (name: string) => form.getByRole('textbox', { name, exact: true }).first();
    await shot('add', async () => {
      const add = main.getByRole('link', { name: 'Add a station' });
      await centre(page, add);
      await tap(page, add);
      await page.waitForURL('**/history/stations/new');
      await expect(main.getByRole('heading', { level: 1, name: 'Add a station' })).toBeVisible();
      await settle(page);
      const name = field('Name');
      await tap(page, name);
      await name.pressSequentially('Westfield Station', { delay: 30 });
      await tap(page, field('Number'));
      await field('Number').pressSequentially('Station 4', { delay: 30 });
      await tap(page, field('Address'));
      await field('Address').pressSequentially('400 Example Avenue', { delay: 28 });
      const opened = form.getByRole('textbox', { name: 'Opened', exact: true });
      await tap(page, opened);
      await opened.pressSequentially('1962', { delay: 50 });
      await opened.blur();
      await choose(page, form.getByRole('combobox', { name: 'What became of it' }), 'in_use');
    });

    await shot('names', async () => {
      const addName = form.getByRole('button', { name: 'Add a name' });
      await centre(page, main.getByRole('heading', { name: 'Names over time' }));
      await tap(page, addName);
      const entry = form.getByRole('group', { name: 'Name 1' });
      await entry.waitFor();
      const entryName = entry.getByRole('textbox', { name: 'Name', exact: true });
      await centre(page, entry);
      await tap(page, entryName);
      await entryName.pressSequentially('Westfield Hose Company', { delay: 28 });
      const from = entry.getByRole('textbox', { name: 'From', exact: true });
      await tap(page, from);
      await from.pressSequentially('1962', { delay: 50 });
      const to = entry.getByRole('textbox', { name: 'To', exact: true });
      await tap(page, to);
      await to.pressSequentially('1975', { delay: 50 });
      await to.blur();
      await page.waitForTimeout(300);
    });

    await shot('save', async () => {
      const save = form.getByRole('button', { name: 'Add station' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.updated.length).toBe(1);
      expect(state.created).toEqual([{ name: 'Westfield Station' }]);
      expect(state.updated[0]).toEqual({
        name: 'Westfield Station',
        number: 'Station 4',
        address: '400 Example Avenue',
        opened_date: '1962-01-01',
        opened_precision: 'year',
        opened_circa: false,
        closed_date: null,
        closed_precision: 'year',
        closed_circa: false,
        fate: 'in_use',
        current_use: null,
        description: null,
        research_notes: null,
        source_id: null,
        names: [
          {
            name: 'Westfield Hose Company',
            number: null,
            start_date: '1962-01-01',
            start_precision: 'year',
            start_circa: false,
            end_date: '1975-01-01',
            end_precision: 'year',
            end_circa: false,
          },
        ],
        edit_kind: 'minor',
      });
      await page.waitForURL(`**/history/stations/${NEW_ID}`);
      const title = main.getByRole('heading', { level: 1, name: 'Westfield Station' });
      await expect(title).toBeVisible();
      await expect(title.locator('xpath=..').getByText('Draft', { exact: true })).toBeVisible();
      await settle(page);
      // The page opens where the form was scrolled to: bring up the title and its Draft badge.
      await centre(page, title);
    });

    await shot('draft', async () => {
      const panel = main.getByRole('region', { name: 'Publication' });
      await expect(panel.getByRole('button', { name: 'Publish to members' })).toBeVisible();
      await centre(page, main.getByRole('heading', { name: 'Names over time' }));
      await page.waitForTimeout(1500);
      await centre(page, panel);
      await page.waitForTimeout(1200);
    });
  });

  expect(state.writes).toEqual(['POST stations', `PUT stations/${NEW_ID}`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
