import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8FG — "Your Events on the Public Website", on a phone, in
 * Administration › Public Website and on the website itself.
 *
 * The website is published with its Events page off. Show the Events page is
 * switched on, the Community Event Request form is picked as the Program
 * request form and Save changes is pressed: the PUT is asserted to carry the
 * switch on, the form's id and every other switch as it was, and is run
 * through the backend's PublicSiteSettingsUpdate.
 *
 * The visitor's Upcoming events page and the home page are the /events and /
 * handlers' own output, through events_pages.py, for the settings as saved.
 * The department's events are written to an in-memory database and the
 * handlers' own query picks the public ones: a training session, a business
 * meeting, a draft, a cancelled fundraiser and an event already over are in
 * that database and asserted absent from the page, and the station tour
 * scheduled from an outreach request is asserted to show none of the
 * requester's name, intake or address. Before the save, the Events page is
 * asserted to be the website's Not Found. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const FORM = { id: '3b0c7a52-1d4e-4f8a-9c61-0f8a00000001', name: 'Community Event Request', slug: 'k7Qm2xPa' };

const SETTINGS = {
  enabled: true,
  theme: 'classic',
  tagline: 'Neighbors serving neighbors',
  welcome_text: 'We answer fire, rescue and medical calls around the clock.',
  about_text: 'An all-volunteer department.',
  emergency_notice: null as string | null,
  show_about: true,
  show_contact: false,
  show_phone: true,
  show_email: false,
  show_address: true,
  show_member_login: false,
  show_events: false,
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
  form_options: [{ id: FORM.id, name: FORM.name }],
  form_links_available: true,
  minutes_posted_publicly: false,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();
const span = (offset: number, hour: number, hours: number) => ({
  start: at(offset, hour),
  end: at(offset, hour + hours),
});

/** What the outreach request held; none of it may reach the website. */
const REQUESTER = {
  name: 'Lena Okafor',
  intake: 'Our second graders would love to see the engine and meet a firefighter.',
  address: '410 Maple Grove Lane',
};

/** The department's events, as stored. The handler decides which are public. */
const EVENTS = [
  {
    id: 'ev-breakfast',
    title: 'Pancake Breakfast',
    event_type: 'fundraiser',
    ...span(6, 8, 3),
    place: 'Station 1',
    description: 'All you can eat, cooked by your volunteers.\n\nEvery dollar goes to new turnout gear.',
  },
  {
    id: 'ev-tour',
    title: `Station Tour — ${REQUESTER.name}`,
    event_type: 'public_education',
    ...span(9, 10, 2),
    location: REQUESTER.address,
    description: `Public outreach event request from ${REQUESTER.name}.\n\n${REQUESTER.intake}`,
    requested_by: REQUESTER.name,
    intake: REQUESTER.intake,
  },
  {
    id: 'ev-alarms',
    title: 'Smoke Alarm Saturday',
    event_type: 'public_education',
    ...span(13, 9, 4),
    location: 'Oakville Public Library',
    location_details: 'Community room',
    description: 'Bring your questions about smoke and carbon monoxide alarms. We install free alarms for residents.',
  },
  {
    id: 'ev-pinning',
    title: 'Badge Pinning Ceremony',
    event_type: 'ceremony',
    ...span(20, 19, 2),
    place: 'Station 1',
    description: 'Three new firefighters take their oath. Families and neighbors welcome.',
  },
  {
    id: 'ev-skate',
    title: 'Family Skate Night',
    event_type: 'social',
    ...span(27, 18, 2),
    location: 'Oakville Ice Rink',
    description: 'Skates are on us.',
  },
  // Held back, each for its own reason.
  { id: 'ev-drill', title: 'Ladder Drill', event_type: 'training', ...span(4, 19, 2), place: 'Station 1' },
  { id: 'ev-business', title: 'Monthly Business Meeting', event_type: 'business_meeting', ...span(8, 19, 2) },
  { id: 'ev-draft', title: 'Holiday Open House', event_type: 'social', ...span(11, 13, 3), is_draft: true },
  {
    id: 'ev-cancelled',
    title: 'Chili Cook-off',
    event_type: 'fundraiser',
    ...span(15, 12, 3),
    is_cancelled: true,
  },
  { id: 'ev-past', title: 'Toy Drive', event_type: 'social', ...span(-3, 10, 4) },
];

const SHOWN = [
  'Pancake Breakfast',
  'Community outreach event',
  'Smoke Alarm Saturday',
  'Badge Pinning Ceremony',
  'Family Skate Night',
];
const HELD_BACK = ['Ladder Drill', 'Monthly Business Meeting', 'Holiday Open House', 'Chili Cook-off', 'Toy Drive'];

/**
 * events_pages.py, started once: it answers as the backend does, one JSON
 * line per request. Importing the backend takes seconds, so a process per
 * request would leave "Saving…" on screen that long.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8fg-website-events-page', 'events_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`events_pages.py exited (${code}): ${this.stderr}`)));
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
  sitePuts: [] as { body: Record<string, unknown>; fields: unknown }[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

const rendered = () => ({ ...state.settings, department_name: DEPARTMENT, timezone: ZONE });
const renderPage = (backend: Backend, which: 'events' | 'home') =>
  backend.ask<Rendered>('page', which, rendered(), EVENTS, [FORM]);

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'forms', 'public_info'], module_settings: {} })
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
  await mockWebsiteDrafts(page, (which, form) => backend.ask<Drawn>('draft', which, form, rendered(), EVENTS, [FORM]));
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.settings);
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('site', body);
    state.sitePuts.push({ body, fields: verdict.fields });
    if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
    state.settings = { ...state.settings, ...body } as Settings;
    return json(route, state.settings);
  });
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py).
  let css = '';
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/public-site/events' || path === '/public-site/') {
        const answer = await renderPage(backend, path === '/public-site/events' ? 'events' : 'home');
        css = answer.css;
        return route.fulfill({ status: answer.status, contentType: 'text/html', body: answer.html });
      }
      if (path === '/public-site/assets/site.css') {
        state.stylesheets += 1;
        return route.fulfill({ status: 200, contentType: 'text/css', body: css });
      }
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fg-website-events-page', async ({ page }) => {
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
  try {
    await backend.ready;

    // Before the switch is on, the website has no Events page at all.
    const before = await renderPage(backend, 'events');
    expect(before.status).toBe(404);

    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const section = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the Events page' });
    const showEvents = section.getByRole('switch', { name: 'Show the Events page' });
    const formSelect = section.locator('#public-site-program_request_form_id');
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    await edit.waitFor();
    await settle(page);

    await recordShots(page, '8fg-website-events-page', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showEvents).toHaveAttribute('aria-checked', 'false');
        await page.waitForTimeout(900);
        await tap(page, showEvents);
        await expect(showEvents).toHaveAttribute('aria-checked', 'true');
      });

      await shot('types', async () => {
        await expect(section).toContainText(
          'Lists upcoming events of four types: public education, fundraiser, ceremony and social. Drafts, cancelled events and every other type, such as training and business meetings, are never shown. The next three also appear on the home page.'
        );
        await page.waitForTimeout(600);
      });

      await shot(
        'form',
        async () => {
          await expect(formSelect).toHaveValue('');
          await choose(page, formSelect, FORM.id);
          await expect(formSelect).toHaveValue(FORM.id);
          await expect(section).toContainText('Adds a "Request a visit or program" button under the list.');
          await page.waitForTimeout(1300);
          await tap(page, saveChanges);
          await expect(page.getByText('Saved. The website is published.')).toBeVisible();
        },
        async () => {
          // The website loads off camera, so the cut lands on it ready.
          await page.goto('/public-site/events');
          await page.getByRole('heading', { level: 1, name: 'Upcoming events' }).waitFor();
          await page.waitForTimeout(300);
        }
      );

      const cards = page.locator('li.event');
      await shot('list', async () => {
        await expect(page.getByRole('link', { name: 'Events', exact: true })).toHaveAttribute('aria-current', 'page');
        await expect(cards.locator('h2')).toHaveText(SHOWN);
        const first = cards.first();
        await expect(first.locator('dt')).toHaveText(['When', 'Where', 'Type']);
        await expect(first.locator('dd').nth(1)).toHaveText('Station 1');
        await expect(first.locator('dd').nth(2)).toHaveText('Fundraiser');
        await expect(first).toContainText('Every dollar goes to new turnout gear.');
        await page.waitForTimeout(1200);
        await centre(page, first.locator('.prose'));
      });

      await shot('held', async () => {
        const body = (await page.locator('body').textContent()) ?? '';
        for (const title of HELD_BACK) expect(body).not.toContain(title);
        await centre(page, cards.nth(2));
        await expect(cards.nth(2)).toContainText('Community room');
        await page.waitForTimeout(1500);
        await centre(page, cards.nth(3));
      });

      await shot('outreach', async () => {
        const tour = cards.nth(1);
        await centre(page, tour);
        await expect(tour.locator('dt')).toHaveText(['When', 'Type']);
        await expect(tour.locator('dd').last()).toHaveText('Public education');
        await expect(tour.locator('.prose')).toHaveCount(0);
        const body = (await page.locator('body').textContent()) ?? '';
        for (const text of Object.values(REQUESTER)) expect(body).not.toContain(text);
      });

      await shot('button', async () => {
        const button = page.getByRole('link', { name: 'Request a visit or program' });
        await expect(page.getByRole('heading', { name: 'Ask us to visit' })).toBeVisible();
        expect(await button.getAttribute('href')).toBe(`${SHOWN_ORIGIN}/f/${FORM.slug}`);
        await centre(page, button);
        await page.waitForTimeout(600);
        // The form lives at the members' address, which is a decoy here, so
        // the tap is shown and the link is not followed.
        await button.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, button);
        await page.waitForTimeout(400);
        await offCamera(async () => {
          await page.goto('/public-site/');
          await page.getByRole('heading', { name: 'Upcoming events' }).waitFor();
          await page
            .getByRole('heading', { name: 'Upcoming events' })
            .evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await page.waitForTimeout(300);
        });
      });

      await shot('home', async () => {
        // The screencast sends a frame only when the screen changes, so the
        // page is moved on camera, or the cut would never be drawn.
        const card = page
          .locator('section.card')
          .filter({ has: page.getByRole('heading', { name: 'Upcoming events' }) });
        await centre(page, card);
        await expect(card.locator('.event-brief-title')).toHaveText(SHOWN.slice(0, 3));
        await expect(card.getByRole('link', { name: 'All upcoming events' })).toHaveAttribute(
          'href',
          '/public-site/events'
        );
        await page.waitForTimeout(1200);
      });
    });

    expect(state.stylesheets).toBeGreaterThan(0);
    expect(state.sitePuts).toHaveLength(1);
    expect(state.sitePuts[0]?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        show_events: true,
        program_request_form_id: FORM.id,
        show_about: true,
        show_contact: false,
        show_join: false,
        show_news: false,
        show_minutes: false,
        show_support: false,
        show_history: false,
        show_fundraising: false,
        join_form_id: null,
        public_url: 'https://www.oakville-fire.invalid',
      })
    );
    expect(state.sitePuts[0]?.fields).toEqual(
      expect.objectContaining({ show_events: true, program_request_form_id: FORM.id })
    );
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
