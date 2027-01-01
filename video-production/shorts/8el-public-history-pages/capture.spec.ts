import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8EL — "Put Your History on the Website", on a phone, in
 * Administration › Public Website and History's settings › Public website.
 *
 * The website is published with its History pages off, and History has no
 * part switched on for the public, so the History pages section carries the
 * note saying so. Show the History pages is switched on and Save changes is
 * pressed: the PUT is asserted to carry the switch on and every other switch
 * as it was, and is run through the backend's PublicSiteSettingsUpdate. The
 * note stays. In History's settings (headed "Titles and Clearance"), under
 * Public website, Honor Roll, Photos, Events, Timeline and Today in history are
 * ticked: each tick saves at once, and the five PUTs are asserted to be one
 * switch each, run through HistoryPublicSettingsUpdate. Back on Public
 * Website the note is gone; whether it shows is read from the backend's own
 * website_history_parts for the switches as saved.
 *
 * The visitor's pages are the website's /history handlers' own output,
 * through history_pages.py. Each record is built from its live fields, and a
 * public one is given the cleared copy its own service makes, as publishing
 * does. Among them are a draft and a withdrawn event dated on today's day in
 * earlier years, a fallen member kept as a draft, a death's circumstances set
 * to members only, an event edited since it was cleared and a draft photo;
 * every one of those texts is asserted absent from every page visited. The
 * recording's page is asserted to carry no player and no file link. Off
 * camera, the History page is asserted Not Found before either switch is on,
 * a part History has off is Not Found after, and the website's switch off
 * hides History with every part on. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';

const SETTINGS = {
  enabled: true,
  theme: 'classic',
  tagline: 'Neighbors serving neighbors',
  welcome_text: 'We answer fire, rescue and medical calls around the clock.',
  about_text: 'An all-volunteer department.',
  emergency_notice: null as string | null,
  show_about: true,
  show_contact: true,
  show_phone: true,
  show_email: false,
  show_address: true,
  show_member_login: false,
  show_events: true,
  show_join: false,
  show_news: false,
  show_minutes: false,
  show_support: false,
  show_history: false,
  show_fundraising: false,
  support_text: null as string | null,
  paypal_url: null as string | null,
  venmo_url: null as string | null,
  zeffy_url: null as string | null,
  join_text: null as string | null,
  join_form_id: null as string | null,
  program_request_form_id: null as string | null,
  public_url: 'https://www.oakville-fire.invalid',
  themes: [
    { value: 'classic', label: 'Classic', description: 'Red and white, like the engines' },
    { value: 'modern', label: 'Modern', description: 'Clean lines and plenty of space' },
    { value: 'heritage', label: 'Heritage', description: 'Warm tones and serif type' },
  ],
  form_options: [],
  form_links_available: false,
  minutes_posted_publicly: false,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

const PARTS = [
  'people',
  'honor_roll',
  'photos',
  'documents',
  'events',
  'apparatus',
  'stations',
  'articles',
  'timeline',
  'today',
] as const;
type Part = (typeof PARTS)[number];

/** The parts ticked on camera, in the order they are ticked. */
const TICKED: { key: Part; label: string }[] = [
  { key: 'honor_roll', label: 'Honor Roll' },
  { key: 'photos', label: 'Photos' },
  { key: 'events', label: 'Events' },
  { key: 'timeline', label: 'Timeline' },
  { key: 'today', label: 'Today in history' },
];

/** GET /history/public-settings: every part off, the portal ready. */
const HISTORY_VIEW = {
  ...(Object.fromEntries(PARTS.map((part) => [part, false])) as Record<Part, boolean>),
  widget_theme: 'auto',
  widget_show_branding: true,
  widget_link_exists: false,
  widget_token_created_at: null,
  portal_enabled: true,
  portal_has_key: true,
  widget_websites: ['https://www.oakville-fire.invalid'],
};

// ---------------------------------------------------------------------------
// The archive, as live records (history_pages.py makes each cleared copy)
// ---------------------------------------------------------------------------

const TODAY = zoneDay(0);
/** Today's month and day in an earlier year. */
const onThisDay = (year: number) => `${year}${dayKey(TODAY).slice(4)}`;

/** Text in the archive that no public page may carry. */
const HIDDEN = {
  draftEvent: 'Centennial parade',
  withdrawnEvent: 'Old Stage Road tanker rollover',
  draftPerson: 'Lyle Ostrander',
  memberOnly: 'His family asked that the cause stay within the department.',
  pendingEdit: 'Harmon Mill fire and its aftermath',
  draftPhoto: 'Unsorted box of slides',
};

interface Spec {
  kind: 'person' | 'event' | 'media';
  id: string;
  state: 'public' | 'draft' | 'withdrawn';
  media_kind?: 'photo' | 'audio' | 'video';
  fields: Record<string, unknown>;
  later?: Record<string, unknown>;
}

const RECORDS: Spec[] = [
  {
    kind: 'event',
    id: 'evt-dedication',
    state: 'public',
    fields: {
      title: 'Main Street firehouse dedicated',
      // A hundred years ago, whatever year this is filmed in.
      start_date: onThisDay(Number(dayKey(TODAY).slice(0, 4)) - 100),
      start_precision: 'day',
      place: 'Main Street',
    },
  },
  {
    kind: 'event',
    id: 'evt-mill',
    state: 'public',
    fields: { title: 'Harmon Mill fire', start_date: '1971-03-08', start_precision: 'day', place: 'River Road' },
    later: { title: HIDDEN.pendingEdit },
  },
  {
    kind: 'event',
    id: 'evt-parade',
    state: 'draft',
    fields: { title: HIDDEN.draftEvent, start_date: onThisDay(1976), start_precision: 'day' },
  },
  {
    kind: 'event',
    id: 'evt-rollover',
    state: 'withdrawn',
    fields: { title: HIDDEN.withdrawnEvent, start_date: onThisDay(1989), start_precision: 'day' },
  },
  {
    kind: 'person',
    id: 'hm-brennick',
    state: 'public',
    fields: {
      first_name: 'Walter',
      last_name: 'Brennick',
      is_line_of_duty_death: true,
      death_date: onThisDay(1958),
      death_date_precision: 'day',
      death_date_visibility: 'public',
      death_circumstances: HIDDEN.memberOnly,
      death_circumstances_visibility: 'members',
    },
  },
  {
    kind: 'person',
    id: 'hm-calloway',
    state: 'public',
    fields: {
      first_name: 'Edith',
      last_name: 'Calloway',
      is_line_of_duty_death: true,
      death_date: '1971-03-08',
      death_date_precision: 'day',
      death_date_visibility: 'public',
      death_circumstances: "Lost when the Harmon Mill's east wall collapsed.",
      death_circumstances_visibility: 'public',
    },
  },
  {
    kind: 'person',
    id: 'hm-ostrander',
    state: 'draft',
    fields: {
      first_name: 'Lyle',
      last_name: 'Ostrander',
      is_line_of_duty_death: true,
      death_date: onThisDay(1949),
      death_date_precision: 'day',
      death_date_visibility: 'public',
    },
  },
  {
    kind: 'media',
    id: 'med-speech',
    media_kind: 'audio',
    state: 'public',
    fields: {
      title: "Chief Pruitt's farewell speech",
      taken_date: '1984-01-01',
      taken_date_precision: 'year',
      place: 'Station 1 meeting room',
    },
  },
  {
    kind: 'media',
    id: 'med-muster',
    media_kind: 'video',
    state: 'public',
    fields: { title: 'County muster at Lake Pond', taken_date: '1962-01-01', taken_date_precision: 'year' },
  },
  {
    kind: 'media',
    id: 'med-slides',
    media_kind: 'photo',
    state: 'draft',
    fields: { title: HIDDEN.draftPhoto },
  },
];

/**
 * history_pages.py, started once: it answers as the backend does, one JSON
 * line per request. Importing the backend takes seconds, so a process per
 * request would leave a save waiting that long on camera.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8el-public-history-pages', 'history_pages.py');
    this.child = spawn(python, ['-I', script]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr += chunk.toString();
    });
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) =>
      this.waiting.shift()?.(line)
    );
    this.ready = this.next();
  }

  private next(): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.child.once('exit', (code) => reject(new Error(`history_pages.py exited (${code}): ${this.stderr}`)));
      this.waiting.push((line) => resolve(JSON.parse(line)));
    });
  }

  async ask<T>(...request: unknown[]): Promise<T> {
    await this.ready;
    const answer = this.next();
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return (await answer) as T;
  }

  stop() {
    this.child.kill();
  }
}

interface Verdict {
  ok: boolean;
  fields?: unknown;
  errors?: string[];
}

interface Rendered {
  status: number;
  html: string;
  css: string;
}

const state = {
  settings: structuredClone(SETTINGS) as Settings,
  history: structuredClone(HISTORY_VIEW),
  sitePuts: [] as { body: Record<string, unknown>; fields: unknown }[],
  historyPuts: [] as { body: Record<string, unknown>; fields: unknown }[],
  pages: [] as string[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

const switches = () => Object.fromEntries(PARTS.map((part) => [part, state.history[part]]));
const rendered = () => ({ ...state.settings, department_name: DEPARTMENT });

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['history', 'public_info'], module_settings: {} })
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
  await page.route('**/api/v1/public-site/photos', (route) => json(route, { photos: {} }));
  await mockWebsiteDrafts(page, (which, form) =>
    backend.ask<Drawn>('draft', which, form, rendered(), switches(), RECORDS, dayKey(TODAY))
  );
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    const view = async () => {
      const { parts } = await backend.ask<{ parts: string[] }>('parts', switches());
      return { ...state.settings, history_parts_public: parts.length > 0 };
    };
    if (req.method() === 'GET') return json(route, await view());
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('site', body);
    state.sitePuts.push({ body, fields: verdict.fields });
    if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
    state.settings = { ...state.settings, ...body } as Settings;
    return json(route, await view());
  });
  // Positions to track, another section of History's settings.
  await page.route('**/api/v1/history/tracked-positions', (route) =>
    json(route, [
      { id: 'tp-chief', name: 'Fire Chief', kind: 'rank', is_tracked: true },
      { id: 'tp-captain', name: 'Captain', kind: 'rank', is_tracked: true },
      { id: 'tp-president', name: 'President', kind: 'office', is_tracked: true },
      { id: 'tp-secretary', name: 'Secretary', kind: 'office', is_tracked: true },
    ])
  );
  await page.route('**/api/v1/history/public-settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.history);
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('history', body);
    state.historyPuts.push({ body, fields: verdict.fields });
    if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
    state.history = { ...state.history, ...(verdict.fields as Partial<Record<Part, boolean>>) };
    return json(route, state.history);
  });
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py).
  let css = '';
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/public-site/assets/site.css') {
        state.stylesheets += 1;
        return route.fulfill({ status: 200, contentType: 'text/css', body: css });
      }
      if (path.startsWith('/public-site/history')) {
        const answer = await backend.ask<Rendered>(
          'page',
          rendered(),
          switches(),
          RECORDS,
          path.slice('/public-site'.length),
          dayKey(TODAY)
        );
        css = answer.css;
        state.pages.push(answer.html);
        return route.fulfill({ status: answer.status, contentType: 'text/html', body: answer.html });
      }
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8el-public-history-pages', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/') || r.url().includes('/public-site/')) {
        console.log('REQ', r.method(), r.url().replace(/^https?:\/\/[^/]+/, ''));
      }
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  const backend = new Backend();
  const ask = (path: string, site: Record<string, unknown>, parts: Record<string, boolean>) =>
    backend.ask<Rendered>('page', { ...rendered(), ...site }, parts, RECORDS, path, dayKey(TODAY));
  try {
    await backend.ready;

    // Before either switch is on, the website has no History page at all,
    // and with only the website's switch on it still has none.
    expect((await ask('/history', {}, switches())).status).toBe(404);
    expect((await ask('/history', { show_history: true }, switches())).status).toBe(404);

    await signIn(page, {
      permissions: [...TEST_USER.permissions, 'settings.manage', 'history.view', 'history.manage'],
    });
    await mock(page, backend);
    // History's settings are opened once before filming, so the cut to them
    // does not wait on the dev server building that page.
    await page.goto('/history/settings');
    await page.locator('section[aria-labelledby="public-website-heading"]').waitFor();
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const section = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the History page' });
    const showHistory = section.getByRole('switch', { name: 'Show the History pages' });
    const note = section.getByRole('note');
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    const publicWebsite = main.locator('section[aria-labelledby="public-website-heading"]');
    const box = (label: string) => publicWebsite.getByRole('checkbox', { name: new RegExp(`^${label}\\b`) });
    await edit.waitFor();
    await settle(page);

    await recordShots(page, '8el-public-history-pages', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showHistory).toHaveAttribute('aria-checked', 'false');
        await page.waitForTimeout(900);
        await tap(page, showHistory);
        await expect(showHistory).toHaveAttribute('aria-checked', 'true');
      });

      await shot(
        'note',
        async () => {
          await expect(note).toContainText(
            'History has no part switched on for the public, so there is no History page on the website whatever this switch says.'
          );
          await centre(page, note);
          await page.waitForTimeout(600);
          await tap(page, saveChanges);
          await expect(page.getByText('Saved. The website is published.')).toBeVisible();
          await centre(page, note);
          await expect(note).toBeVisible();
        },
        async () => {
          // The next screen loads off camera, so the cut lands on it ready.
          await page.goto('/history/settings');
          await publicWebsite.waitFor();
          await settle(page);
          await expect(publicWebsite.getByRole('note')).toHaveCount(0);
          await box('Honor Roll').evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await page.waitForTimeout(300);
        }
      );

      await shot('parts', async () => {
        await page.waitForTimeout(900);
        for (const { label } of TICKED) {
          const target = box(label);
          await expect(target).not.toBeChecked();
          await tap(page, target);
          await expect(target).toBeChecked();
          await expect(target).toBeEnabled();
        }
      });

      await shot('back', async () => {
        await offCamera(async () => {
          await page.goto('/admin/public-website?tab=pages&page=history');
          await showHistory.waitFor();
          await settle(page);
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await page.waitForTimeout(300);
        });
        await centre(page, section);
        await expect(showHistory).toHaveAttribute('aria-checked', 'true');
        await expect(note).toHaveCount(0);
        await page.waitForTimeout(1500);
      });

      await shot('landing', async () => {
        await page.goto('/public-site/history');
        await page.getByRole('heading', { level: 1, name: 'Our history' }).waitFor();
        await expect(page.getByRole('link', { name: 'History', exact: true })).toHaveAttribute('aria-current', 'page');
        const today = page.locator('section[aria-labelledby="history-today"]');
        await expect(today.getByRole('heading', { name: 'Today in history' })).toBeVisible();
        await expect(today.locator('.timeline-label')).toHaveText([
          'Main Street firehouse dedicated',
          'Walter Brennick died in the line of duty',
        ]);
        await expect(today).toContainText('100 years ago');
        await page.waitForTimeout(2200);
        const parts = page.getByRole('navigation', { name: 'Parts of our history' });
        await expect(parts.getByRole('link')).toHaveText(['Timeline', 'Honor roll', 'Events', 'Photos and recordings']);
        await centre(page, parts);
      });

      await shot('honor', async () => {
        const link = page.getByRole('link', { name: 'Honor roll', exact: true });
        const href = await link.getAttribute('href');
        expect(href).toBe('/public-site/history/honor-roll');
        // tap() reads the page after its click, so the link is followed here
        // instead of by the click itself.
        await link.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, link);
        await page.goto(href ?? '');
        await page.getByRole('heading', { level: 1, name: 'Honor roll' }).waitFor();
        await expect(page.locator('.post-brief h2')).toHaveText(['Walter Brennick', 'Edith Calloway']);
        await page.waitForTimeout(1500);
        await centre(page, page.getByText("Lost when the Harmon Mill's east wall collapsed."));
      });

      await shot('cleared', async () => {
        await page.goto('/public-site/history/photos');
        await page.getByRole('heading', { level: 1, name: 'Photos and recordings' }).waitFor();
        await expect(page.locator('.post-brief h2')).toHaveText([
          'County muster at Lake Pond',
          "Chief Pruitt's farewell speech",
        ]);
        await expect(page.getByText('Recording · 1984')).toBeVisible();
        await page.waitForTimeout(2600);
        const link = page.getByRole('link', { name: "Chief Pruitt's farewell speech" });
        const href = await link.getAttribute('href');
        expect(href).toBe('/public-site/history/photos/med-speech');
        await link.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, link);
        await page.goto(href ?? '');
        await page.getByRole('heading', { level: 1, name: "Chief Pruitt's farewell speech" }).waitFor();
        await expect(page.getByText('Recording · 1984')).toBeVisible();
        await expect(page.locator('audio, video, img.figure, figure')).toHaveCount(0);
      });
    });

    // Every page visited, and the timeline and events list, which were not:
    // none carries a record that is not cleared for the public, the field kept
    // for members, or an edit made since the record was cleared.
    for (const path of ['/history/timeline', '/history/events', '/history/photos/med-muster']) {
      const answer = await ask(path, {}, switches());
      expect(answer.status).toBe(200);
      state.pages.push(answer.html);
    }
    expect(state.pages.join('')).toContain('Harmon Mill fire');
    for (const html of state.pages) {
      for (const text of Object.values(HIDDEN)) expect(html).not.toContain(text);
      expect(html).not.toContain('/history/files/');
    }
    expect(state.stylesheets).toBeGreaterThan(0);

    // A part History has off is not on the website, though its switch is on;
    // and the website's switch off hides History with every part on.
    expect((await ask('/history/people', {}, switches())).status).toBe(404);
    expect((await ask('/history/documents', {}, switches())).status).toBe(404);
    const everything = Object.fromEntries(PARTS.map((part) => [part, true]));
    expect((await ask('/history', { show_history: false }, everything)).status).toBe(404);

    expect(state.sitePuts).toHaveLength(1);
    expect(state.sitePuts[0]?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        show_history: true,
        show_about: true,
        show_events: true,
        show_news: false,
        show_minutes: false,
        show_support: false,
        show_fundraising: false,
        public_url: 'https://www.oakville-fire.invalid',
      })
    );
    expect(state.sitePuts[0]?.fields).toEqual(expect.objectContaining({ show_history: true }));
    expect(state.historyPuts).toEqual(TICKED.map(({ key }) => ({ body: { [key]: true }, fields: { [key]: true } })));
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
