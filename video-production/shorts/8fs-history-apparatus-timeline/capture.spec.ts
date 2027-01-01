import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEV_SERVER, SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FS — "The Trucks and Days That Made Us", on a phone, as the
 * department's historian (history.view, history.manage, history.publish;
 * handbook 01, "Events, Apparatus and the Timeline").
 *
 * History › Apparatus lists three invented trucks. **Add an apparatus**
 * shows **Start from a truck in the fleet** (the Apparatus module is on and
 * `GET /history/apparatus/fleet-options` offers one truck), which is
 * narrated but not used. The form is then filled by hand: **Name**, **Into
 * service** 1958, **Out of service** 1983, and one **Unit numbers** entry
 * (Engine 3, Central Station, From 1958, To 1971). **Add apparatus** sends `POST /history/apparatus`, whose
 * body is asserted, and the draft's page shows its own **Timeline** in the
 * shape `HistoryTimelineService.for_apparatus` gives it.
 *
 * Then **Events › Add an event**: **Title**, **Began** (a day), and the
 * new truck linked under **Apparatus** through its search
 * (`GET /history/apparatus?search=Westbrook&limit=10`, asserted). **Add
 * event** sends `POST /history/events`, also asserted. Last, the
 * department **Timeline**, reached off camera as History › Timeline would
 * (so is the Events list): the decades query carries `event` and every
 * milestone kind; the newest decade opens first, and the 1960s are opened to
 * show the new, badged-draft fire. Entries follow `history_timeline_service`
 * (labels "… entered service" / "… left service", a disposal's lowercase
 * detail, an event's place as its detail, oldest first).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every truck, station, place and name is invented.
 */

const NOW = '2026-12-19T16:00:00Z';
const NEW_ID = 'hap-westbrook';
const EVENT_ID = 'evt-lumber';
const PERMISSIONS = ['history.view', 'history.manage', 'history.publish'];

const entry = (id: string, name: string, sort: number) => ({
  id,
  name,
  sort_order: sort,
  is_retired: false,
  usage_count: 2,
});
const STATIONS = [
  entry('st-central', 'Central Station', 1),
  entry('st-northside', 'Northside Station', 2),
  entry('st-riverside', 'Riverside Station', 3),
];
const APPARATUS_TYPES = [
  entry('at-engine', 'Engine', 1),
  entry('at-ladder', 'Ladder', 2),
  entry('at-tanker', 'Tanker', 3),
];
const EVENT_TYPES = [entry('et-fire', 'Fire or incident', 1), entry('et-ceremony', 'Ceremony or celebration', 2)];

const summary = (
  id: string,
  name: string,
  type: string | null,
  year: number | null,
  make: string | null,
  designations: string[],
  span: string,
  disposition: string,
  level = 'members'
) => ({
  id,
  name,
  apparatus_type_name: type,
  year,
  make,
  model: null,
  designations,
  service_span: span,
  disposition,
  publication_level: level,
});

const FLEET = [
  summary(
    'hap-hartwell',
    '1931 Hartwell pumper',
    'Engine',
    1931,
    'Hartwell',
    ['Engine 1', 'Reserve Engine'],
    '1931–1962',
    'preserved'
  ),
  summary('hap-dalton', '1949 Dalton ladder truck', 'Ladder', 1949, 'Dalton', ['Ladder 1'], '1949–1977', 'sold'),
  summary(
    'hap-ridgeline',
    '1988 Ridgeline tanker',
    'Tanker',
    1988,
    'Ridgeline',
    ['Tanker 3'],
    '1988–present',
    'in_service'
  ),
];
const WESTBROOK = summary(
  NEW_ID,
  '1958 Westbrook pumper',
  null,
  null,
  null,
  ['Engine 3'],
  '1958–1983',
  'unknown',
  'draft'
);

const published = {
  published_at: null,
  revision_number: 1,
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

/** The new truck as `full_view` returns it after the create. */
const westbrookFull = () => ({
  view: 'full',
  id: NEW_ID,
  name: '1958 Westbrook pumper',
  apparatus_type_id: null,
  apparatus_type_name: null,
  year: null,
  make: null,
  model: null,
  body_builder: null,
  pump_gpm: null,
  tank_gallons: null,
  ladder_feet: null,
  in_service_date: '1958-01-01',
  in_service_precision: 'year',
  in_service_circa: false,
  out_of_service_date: '1983-01-01',
  out_of_service_precision: 'year',
  out_of_service_circa: false,
  disposition: 'unknown',
  current_location: null,
  description: null,
  source_id: null,
  source_name: null,
  accession_number: null,
  designations: [
    {
      id: 'des-engine-3',
      designation: 'Engine 3',
      station_id: 'st-central',
      station_name: 'Central Station',
      station_readable: true,
      start_date: '1958-01-01',
      start_precision: 'year',
      start_circa: false,
      end_date: '1971-01-01',
      end_precision: 'year',
      end_circa: false,
    },
  ],
  service_span: '1958–1983',
  publication_level: 'draft',
  research_notes: null,
  fleet_apparatus_id: null,
  fleet_label: null,
  ...published,
});

const timelineEntry = (
  kind: string,
  date: string,
  precision: 'year' | 'day',
  label: string,
  detail: string | null,
  recordType: 'apparatus' | 'event',
  recordId: string,
  level: string,
  eventType: { id: string; name: string } | null = null,
  suffix = ''
) => ({
  key: `${kind}:${recordId}${suffix}`,
  kind,
  date,
  precision,
  circa: false,
  end_date: null,
  end_precision: null,
  end_circa: false,
  label,
  detail,
  record_type: recordType,
  record_id: recordId,
  event_type_id: eventType?.id ?? null,
  event_type_name: eventType?.name ?? null,
  publication_level: level,
});

const CEREMONY = { id: 'et-ceremony', name: 'Ceremony or celebration' };

/** for_apparatus: in and out of service and the change of unit number. */
const WESTBROOK_TIMELINE = [
  timelineEntry(
    'apparatus_in',
    '1958-01-01',
    'year',
    '1958 Westbrook pumper entered service',
    null,
    'apparatus',
    NEW_ID,
    'draft'
  ),
  timelineEntry(
    'designation',
    '1958-01-01',
    'year',
    'Became Engine 3',
    'Central Station',
    'apparatus',
    NEW_ID,
    'draft',
    null,
    ':des-engine-3'
  ),
  timelineEntry(
    'apparatus_out',
    '1983-01-01',
    'year',
    '1958 Westbrook pumper left service',
    null,
    'apparatus',
    NEW_ID,
    'draft'
  ),
];

/** The department timeline by decade, once the fire has been added. */
const DECADES: Record<number, ReturnType<typeof timelineEntry>[]> = {
  1930: [
    timelineEntry(
      'apparatus_in',
      '1931-01-01',
      'year',
      '1931 Hartwell pumper entered service',
      null,
      'apparatus',
      'hap-hartwell',
      'members'
    ),
  ],
  1940: [
    timelineEntry(
      'apparatus_in',
      '1949-01-01',
      'year',
      '1949 Dalton ladder truck entered service',
      null,
      'apparatus',
      'hap-dalton',
      'members'
    ),
  ],
  1950: [
    timelineEntry(
      'event',
      '1952-06-01',
      'day',
      'Northside Station dedication',
      'Northside Station',
      'event',
      'evt-dedication',
      'members',
      CEREMONY
    ),
    timelineEntry(
      'apparatus_in',
      '1958-01-01',
      'year',
      '1958 Westbrook pumper entered service',
      null,
      'apparatus',
      NEW_ID,
      'draft'
    ),
  ],
  1960: [
    timelineEntry(
      'apparatus_out',
      '1962-01-01',
      'year',
      '1931 Hartwell pumper left service',
      'preserved',
      'apparatus',
      'hap-hartwell',
      'members'
    ),
    timelineEntry('event', '1962-08-14', 'day', 'Mill Street lumber yard fire', null, 'event', EVENT_ID, 'draft', null),
  ],
  1970: [
    timelineEntry(
      'apparatus_out',
      '1977-01-01',
      'year',
      '1949 Dalton ladder truck left service',
      'sold',
      'apparatus',
      'hap-dalton',
      'members'
    ),
  ],
  1980: [
    timelineEntry(
      'apparatus_out',
      '1983-01-01',
      'year',
      '1958 Westbrook pumper left service',
      null,
      'apparatus',
      NEW_ID,
      'draft'
    ),
    timelineEntry(
      'apparatus_in',
      '1988-01-01',
      'year',
      '1988 Ridgeline tanker entered service',
      null,
      'apparatus',
      'hap-ridgeline',
      'members'
    ),
  ],
};

const EVENTS = [
  {
    id: 'evt-dedication',
    title: 'Northside Station dedication',
    start_date: '1952-06-01',
    start_precision: 'day',
    start_circa: false,
    end_date: null,
    end_precision: 'day',
    end_circa: false,
    place: 'Northside Station',
    station_name: 'Northside Station',
    event_type_name: 'Ceremony or celebration',
    publication_level: 'members',
  },
  {
    id: 'evt-flood',
    title: 'River Example Road flood',
    start_date: '1972-04-01',
    start_precision: 'month',
    start_circa: false,
    end_date: null,
    end_precision: 'day',
    end_circa: false,
    place: 'River Example Road',
    station_name: 'Riverside Station',
    event_type_name: 'Fire or incident',
    publication_level: 'members',
  },
];

/** The new event as `full_view` returns it after the create. */
const lumberFull = () => ({
  view: 'full',
  id: EVENT_ID,
  title: 'Mill Street lumber yard fire',
  start_date: '1962-08-14',
  start_precision: 'day',
  start_circa: false,
  end_date: null,
  end_precision: 'day',
  end_circa: false,
  place: null,
  station_name: null,
  event_type_name: null,
  publication_level: 'draft',
  description: null,
  station_id: null,
  station_readable: false,
  event_type_id: null,
  source_id: null,
  source_name: null,
  members: [],
  apparatus: [{ apparatus_id: NEW_ID, name: '1958 Westbrook pumper' }],
  media: [],
  documents: [],
  research_notes: null,
  ...published,
});

const state = {
  searched: [] as Record<string, string>[],
  apparatusCreated: [] as unknown[],
  eventCreated: [] as unknown[],
  decadeQueries: [] as string[][],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const page0 = { items: [], total: 0 };

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The Apparatus module is on, so the form offers Start from a truck in the fleet.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['history', 'apparatus'], module_settings: {} })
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

      if (method === 'GET') {
        if (path === 'stations') return json(route, STATIONS);
        if (path === 'apparatus-types') return json(route, APPARATUS_TYPES);
        if (path === 'event-types') return json(route, EVENT_TYPES);
        if (path === 'sources') return json(route, []);
        if (path === 'clearance/queue') return json(route, []);
        if (path === 'people') return json(route, page0);
        if (path === 'today') return json(route, []);
        if (['media', 'documents', 'articles'].includes(path)) return json(route, page0);
        if (path === 'apparatus') {
          const params = Object.fromEntries(url.searchParams.entries());
          if (params.search) {
            state.searched.push(params);
            const q = params.search.toLowerCase();
            const items = [...FLEET, WESTBROOK].filter((a) => a.name.toLowerCase().includes(q));
            return json(route, { items, total: items.length });
          }
          return json(route, { items: FLEET, total: FLEET.length });
        }
        if (path === 'apparatus/fleet-options') {
          return json(route, [
            {
              id: 'fleet-engine-5',
              unit_number: 'Engine 5',
              name: null,
              description: '2006 Example Coach pumper',
              is_archived: false,
              history_apparatus_id: null,
            },
          ]);
        }
        if (path === `apparatus/${NEW_ID}`) return json(route, westbrookFull());
        if (path === `apparatus/${NEW_ID}/timeline`) return json(route, WESTBROOK_TIMELINE);
        if (path === 'events') return json(route, { items: EVENTS, total: EVENTS.length });
        if (path === `events/${EVENT_ID}`) return json(route, lumberFull());
        if (path === `apparatus/${NEW_ID}/revisions` || path === `events/${EVENT_ID}/revisions`) {
          const by = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
          return json(route, [
            { id: 'rev-1', revision_number: 1, kind: 'created', note: null, actor_name: by, created_at: NOW },
          ]);
        }
        if (path === 'timeline/decades') {
          state.decadeQueries.push(url.searchParams.getAll('kinds'));
          return json(
            route,
            Object.entries(DECADES).map(([decade, list]) => ({ decade: Number(decade), count: list.length }))
          );
        }
        if (path === 'timeline') return json(route, DECADES[Number(url.searchParams.get('decade'))] ?? []);
      }
      if (path === 'apparatus' && method === 'POST') {
        state.apparatusCreated.push(req.postDataJSON());
        return json(route, westbrookFull(), 201);
      }
      if (path === 'events' && method === 'POST') {
        state.eventCreated.push(req.postDataJSON());
        return json(route, lumberFull(), 201);
      }
      return route.fallback();
    }
  );
}

/** A client-side move, as a link in the app makes: no reload. */
async function goTo(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await page.waitForURL(`**${path}`);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fs-history-apparatus-timeline', async ({ page }) => {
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
  const form = main.locator('form');

  await recordShots(page, '8fs-history-apparatus-timeline', async (shot) => {
    await shot('hook', async () => {
      const link = sections.getByRole('link', { name: 'Apparatus', exact: true });
      await centre(page, link);
      await tap(page, link);
      await page.waitForURL('**/history/apparatus');
      await expect(main.getByRole('heading', { level: 1, name: 'Historical apparatus' })).toBeVisible();
      await expect(cards).toHaveCount(3);
      await settle(page);
      await centre(page, cards.nth(1));
    });

    await shot('fleet', async () => {
      const add = main.getByRole('link', { name: 'Add an apparatus' });
      await centre(page, add);
      await tap(page, add);
      await page.waitForURL('**/history/apparatus/new');
      await expect(main.getByRole('heading', { level: 1, name: 'Add an apparatus' })).toBeVisible();
      const fleet = main.getByRole('region', { name: 'Start from a truck in the fleet' });
      await expect(fleet).toBeVisible();
      await expect(fleet.getByRole('combobox', { name: 'Truck' })).toContainText(
        'Engine 5 · 2006 Example Coach pumper'
      );
      await settle(page);
    });

    await shot('details', async () => {
      const name = form.getByRole('textbox', { name: 'Name', exact: true });
      await tap(page, name);
      await name.pressSequentially('1958 Westbrook pumper', { delay: 20 });
      const into = form.getByRole('textbox', { name: 'Into service', exact: true });
      await centre(page, into);
      await tap(page, into);
      await into.pressSequentially('1958', { delay: 35 });
      const out = form.getByRole('textbox', { name: 'Out of service', exact: true });
      await tap(page, out);
      await out.pressSequentially('1983', { delay: 35 });
      await out.blur();
    });

    await shot('units', async () => {
      await centre(page, main.getByRole('heading', { name: 'Unit numbers' }));
      await tap(page, form.getByRole('button', { name: 'Add a unit number' }));
      const unit = form.getByRole('group', { name: 'Unit number 1' });
      await unit.waitFor();
      const number = unit.getByRole('textbox', { name: 'Unit number', exact: true });
      await tap(page, number);
      await number.pressSequentially('Engine 3', { delay: 25 });
      await choose(page, unit.getByRole('combobox', { name: 'Station', exact: true }), 'st-central');
      const from = unit.getByRole('textbox', { name: 'From', exact: true });
      await tap(page, from);
      await from.pressSequentially('1958', { delay: 35 });
      const to = unit.getByRole('textbox', { name: 'To', exact: true });
      await tap(page, to);
      await to.pressSequentially('1971', { delay: 35 });
      await to.blur();
    });

    await shot(
      'save',
      async () => {
        const save = form.getByRole('button', { name: 'Add apparatus' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.apparatusCreated.length).toBe(1);
        expect(state.apparatusCreated[0]).toEqual({
          name: '1958 Westbrook pumper',
          in_service_date: '1958-01-01',
          in_service_precision: 'year',
          in_service_circa: false,
          out_of_service_date: '1983-01-01',
          out_of_service_precision: 'year',
          out_of_service_circa: false,
          disposition: 'unknown',
          designations: [
            {
              designation: 'Engine 3',
              station_id: 'st-central',
              start_date: '1958-01-01',
              start_precision: 'year',
              start_circa: false,
              end_date: '1971-01-01',
              end_precision: 'year',
              end_circa: false,
            },
          ],
        });
        await page.waitForURL(`**/history/apparatus/${NEW_ID}`);
        const title = main.getByRole('heading', { level: 1, name: '1958 Westbrook pumper' });
        await expect(title).toBeVisible();
        await expect(title.locator('xpath=..').getByText('Draft', { exact: true })).toBeVisible();
        await centre(page, title);
        await page.waitForTimeout(700);
        const timeline = main.getByRole('region', { name: 'Timeline' });
        await expect(timeline.getByRole('link', { name: 'Became Engine 3' })).toBeVisible();
        await centre(page, timeline);
      },
      async () => {
        // Off camera, to the Events list, as History › Events would.
        await goTo(page, '/history/events');
        await expect(main.getByRole('link', { name: 'River Example Road flood' })).toBeVisible();
        await page.waitForTimeout(400);
      }
    );

    await shot('event', async () => {
      const add = main.getByRole('link', { name: 'Add an event' });
      await centre(page, add);
      await tap(page, add);
      await page.waitForURL('**/history/events/new');
      await expect(main.getByRole('heading', { level: 1, name: 'Add an event' })).toBeVisible();
      const title = form.getByRole('textbox', { name: 'Title', exact: true });
      await tap(page, title);
      await title.pressSequentially('Mill Street lumber yard fire', { delay: 20 });
      const began = form.locator('input[type="date"][aria-label="Began"]');
      await tap(page, began);
      await began.fill('1962-08-14');
      await began.blur();
    });

    await shot(
      'link',
      async () => {
        await centre(page, main.getByRole('heading', { name: 'Apparatus', exact: true }));
        const search = form.getByRole('searchbox', { name: 'Add an apparatus' });
        await tap(page, search);
        await search.pressSequentially('Westbrook', { delay: 40 });
        const result = form.getByRole('button', { name: /^1958 Westbrook pumper/ });
        await expect(result).toBeVisible();
        expect(state.searched.at(-1)).toEqual({ search: 'Westbrook', limit: '10' });
        await tap(page, result);
        await expect(form.getByRole('list', { name: 'Linked apparatus' })).toContainText('1958 Westbrook pumper');
        await page.waitForTimeout(300);
        const save = form.getByRole('button', { name: 'Add event' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.eventCreated.length).toBe(1);
        expect(state.eventCreated[0]).toEqual({
          title: 'Mill Street lumber yard fire',
          start_date: '1962-08-14',
          start_precision: 'day',
          start_circa: false,
          end_precision: 'day',
          end_circa: false,
          members: [],
          apparatus_ids: [NEW_ID],
          media_ids: [],
          document_ids: [],
        });
        await page.waitForURL(`**/history/events/${EVENT_ID}`);
        const heading = main.getByRole('heading', { level: 1, name: 'Mill Street lumber yard fire' });
        await expect(heading).toBeVisible();
        await expect(main.getByRole('link', { name: '1958 Westbrook pumper' })).toBeVisible();
      },
      async () => {
        // Off camera, to the Timeline, as History › Timeline would.
        await goTo(page, '/history/timeline');
        await expect(main.getByRole('button', { name: /^1980s/ })).toBeVisible();
      }
    );

    await shot('timeline', async () => {
      const eighties = main.getByRole('button', { name: /^1980s/ });
      await expect(eighties).toHaveAttribute('aria-expanded', 'true');
      await expect(main.getByRole('link', { name: '1958 Westbrook pumper left service' })).toBeVisible();
      expect(state.decadeQueries.at(-1)).toEqual([
        'event',
        'apparatus_in',
        'apparatus_out',
        'line_of_duty',
        'title',
        'station_opened',
        'station_closed',
      ]);
      await page.waitForTimeout(1500);
      const sixties = main.getByRole('button', { name: /^1960s/ });
      await centre(page, sixties);
      await tap(page, sixties);
      const fire = main.getByRole('link', { name: 'Mill Street lumber yard fire' });
      await expect(fire).toBeVisible();
      await page.waitForTimeout(300);
      await centre(page, fire);
    });
  });

  expect(state.writes).toEqual(['POST apparatus', 'POST events']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
