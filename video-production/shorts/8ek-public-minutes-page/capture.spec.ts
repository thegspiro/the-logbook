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
 * Short 8EK — "Put Your Minutes on the Website", on a phone, in
 * Administration › Public Website and Minutes Settings › Publishing.
 *
 * The website is published with its Minutes page off, and the department does
 * not yet post its minutes publicly, so the Minutes page section carries the
 * note saying so. Show the Minutes page is switched on and Save changes is
 * pressed: the PUT is asserted to carry the switch on and every other switch
 * as it was, and is run through the backend's PublicSiteSettingsUpdate. The
 * note stays, because public posting is still off. In Minutes Settings ›
 * Publishing, Also post a public copy on the public minutes page is ticked and
 * saved: the PATCH is asserted to be exactly the three publishing switches,
 * and is run through OrganizationSettingsUpdate. Back on Public Website the
 * note is gone.
 *
 * The visitor's Meeting minutes page and a set's own page are the /minutes
 * and /minutes/{copy_id} handlers' own output, through minutes_pages.py, for
 * the settings as saved. Each set is given as its printed copy's data and
 * narrowed by the backend's narrow_for_public, as publishing does. Off
 * camera, before the switches are on, the list and a set's page are asserted
 * to be the website's Not Found, and after, a closed session's participants
 * and summary, an individual vote and the discussion notes in the printed
 * data are asserted absent from the page. Every name is invented.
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

/** GET /minutes-records/settings, as the server applies it. */
const MINUTES_SETTINGS = {
  action_item_reminders: true,
  reminder_days_before_due: 3,
  overdue_repeat_days: 7,
  open_items_digest: false,
  signature_slots: [{ key: 'secretary', title: 'Secretary', position_slug: null }],
  public_posting: false,
  executive_library_publishing: false,
  executive_public_posting: false,
  executive_effective_library: false,
  executive_effective_public: false,
  attendance_listing: 'all',
  auto_file_election_results: true,
  quorum_counts_late: true,
  quorum_counts_left_early: false,
  proxy_attendance: false,
};

const PUBLISHING = {
  public_posting: true,
  executive_library_publishing: false,
  executive_public_posting: false,
};

// ---------------------------------------------------------------------------
// The posted sets, as each printed copy's data (build_print_data's shape)
// ---------------------------------------------------------------------------

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** strftime's "%B %d, %Y", as the printed copy writes a day. */
const longDay = (day: Date) =>
  `${MONTHS[day.getUTCMonth()] ?? ''} ${String(day.getUTCDate()).padStart(2, '0')}, ${day.getUTCFullYear()}`;

const MEETINGS = [zoneDay(-11), zoneDay(-39), zoneDay(-70)] as const;
const ADOPTED = zoneDay(-4);

const attendees = (present: number, excused: number, absent: number) => [
  { name: 'Dana Whitfield', role: 'Chief', status: 'present' },
  { name: 'Marcus Ortega', role: 'Secretary', status: 'present' },
  { name: 'Priya Lindqvist', role: 'Treasurer', status: 'present' },
  ...Array.from({ length: present - 3 }, (_, i) => ({ name: `Member ${i + 1}`, role: null, status: 'present' })),
  ...Array.from({ length: excused }, (_, i) => ({ name: `Excused ${i + 1}`, role: null, status: 'excused' })),
  ...Array.from({ length: absent }, (_, i) => ({ name: `Absent ${i + 1}`, role: null, status: 'absent' })),
];

const printed = (day: Date, kind: string, extra: Record<string, unknown>) => ({
  meeting_type_display: kind,
  meeting_date_display: `${longDay(day)} at 07:00 PM`,
  location: 'Station 1 meeting room',
  called_by: 'Dana Whitfield',
  called_to_order: '07:02 PM',
  adjourned: '08:41 PM',
  quorum_display: 'Quorum met (21 present)',
  attendance_listing: 'all',
  sections: [],
  motions: [],
  action_items: [],
  closed_sessions: [],
  election_results: [],
  approval: null,
  ...extra,
});

/** Text the printed copy carries that a public copy must not. */
const PRIVATE = {
  participant: 'Wendell Harrow',
  summary: 'Discussed the probationary review of one member.',
  notes: 'Engine 2 pump test results were reviewed in detail.',
  voter: 'Rosalind Achebe',
};

const ANNUAL = {
  id: '6f1d2c3b-4a59-4e8d-9b7a-1c2d3e4f5a01',
  minutes_id: 'min-annual',
  title: 'Annual Meeting',
  meeting_type: 'annual',
  meeting_date: zoned(MEETINGS[0], 19, 0).toISOString(),
  printed: printed(MEETINGS[0], 'Annual', {
    attendees: attendees(21, 2, 1),
    sections: [
      {
        title: "Chief's report",
        presenter: 'Dana Whitfield',
        content:
          'The department answered 412 calls this year, up from 376.\n\nTwo members finished Firefighter I in the spring.',
        format: 'text',
        order: 1,
      },
      {
        title: "Treasurer's report",
        presenter: 'Priya Lindqvist',
        content: 'The operating fund closed the year within its budget.',
        format: 'text',
        order: 2,
      },
    ],
    motions: [
      {
        number: 1,
        text: 'Replace the 1¾-inch hose on Engine 2.',
        status: 'passed',
        moved_by: 'Marcus Ortega',
        seconded_by: 'Priya Lindqvist',
        notes: PRIVATE.notes,
        votes: [{ name: PRIVATE.voter, vote: 'for' }],
        vote_display: 'Vote 19-2',
        acceptance_display: null,
      },
    ],
    action_items: [
      { description: 'Get three quotes for the hose', assignee: 'Marcus Ortega', due: '2027-01-15', status: 'pending' },
    ],
    closed_sessions: [
      {
        reason: 'A personnel matter',
        legal_basis: 'Section 4.2 of the bylaws',
        started: '07:50 PM',
        ended: '08:05 PM',
        participants: [{ name: PRIVATE.participant, joined: '07:50 PM', left: '08:05 PM' }],
        summary: PRIVATE.summary,
      },
    ],
    election_results: [
      {
        title: 'Officer Election',
        closed_display: `${longDay(MEETINGS[0])} 08:20 PM CST`,
        addendum: false,
        snapshot: {
          total_eligible_voters: 26,
          total_votes: 21,
          voter_turnout_percentage: 80.8,
          results_by_position: [
            {
              position: 'Chief',
              candidates: [
                { candidate_name: 'Dana Whitfield', vote_count: 15, percentage: 71.4, is_winner: true },
                { candidate_name: 'Tobias Renner', vote_count: 6, percentage: 28.6, is_winner: false },
              ],
            },
          ],
        },
      },
    ],
    approval: {
      adopted_on_display: longDay(ADOPTED),
      as_amended: false,
      version: 1,
      signatures: [
        { title: 'Secretary', name: 'Marcus Ortega', signed_at_display: `${longDay(ADOPTED)} at 08:15 PM CST` },
      ],
    },
  }),
};

const NOVEMBER = {
  id: '6f1d2c3b-4a59-4e8d-9b7a-1c2d3e4f5a02',
  minutes_id: 'min-business-2',
  title: 'Monthly Business Meeting',
  meeting_type: 'business',
  meeting_date: zoned(MEETINGS[1], 19, 0).toISOString(),
  under_correction: true,
  printed: printed(MEETINGS[1], 'Business', { attendees: attendees(18, 1, 2) }),
};

const OCTOBER = {
  id: '6f1d2c3b-4a59-4e8d-9b7a-1c2d3e4f5a03',
  minutes_id: 'min-business-1',
  title: 'Monthly Business Meeting',
  meeting_type: 'business',
  meeting_date: zoned(MEETINGS[2], 19, 0).toISOString(),
  printed: printed(MEETINGS[2], 'Business', { attendees: attendees(17, 3, 1) }),
};

// Given out of order: the handler's order is the one on screen.
const SETS = [NOVEMBER, OCTOBER, ANNUAL];

/**
 * minutes_pages.py, started once: it answers as the backend does, one JSON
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
    const script = join(VIDEO_ROOT, 'shorts', '8ek-public-minutes-page', 'minutes_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`minutes_pages.py exited (${code}): ${this.stderr}`)));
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

const state = {
  settings: structuredClone(SETTINGS) as Settings,
  minutes: structuredClone(MINUTES_SETTINGS),
  sitePuts: [] as { body: Record<string, unknown>; fields: unknown }[],
  orgPatches: [] as { body: Record<string, unknown>; fields: unknown }[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

/** The website settings with the department's posting choice read from Minutes. */
const siteSettings = () => ({ ...state.settings, minutes_posted_publicly: state.minutes.public_posting });
const orgSettings = () => ({ minutes: { ...PUBLISHING, public_posting: state.minutes.public_posting } });
const rendered = () => ({ ...state.settings, department_name: DEPARTMENT });

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['minutes', 'public_info'], module_settings: {} })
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
    backend.ask<Drawn>('draft', which, form, rendered(), orgSettings(), SETS)
  );
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, siteSettings());
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('site', body);
    state.sitePuts.push({ body, fields: verdict.fields });
    if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
    state.settings = { ...state.settings, ...body } as Settings;
    return json(route, siteSettings());
  });
  await page.route('**/api/v1/minutes-records/settings', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return json(route, state.minutes);
  });
  await page.route('**/api/v1/organization/settings', async (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('org', body);
    state.orgPatches.push({ body, fields: verdict.fields });
    if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
    state.minutes = { ...state.minutes, ...(body.minutes as typeof PUBLISHING) };
    return json(route, { minutes: body.minutes });
  });
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py).
  let css = '';
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/public-site/minutes') {
        const answer = await backend.ask<{ status: number; html: string; css: string }>(
          'list',
          rendered(),
          orgSettings(),
          SETS
        );
        css = answer.css;
        return route.fulfill({ status: answer.status, contentType: 'text/html', body: answer.html });
      }
      const one = /^\/public-site\/minutes\/([0-9a-f-]+)$/.exec(path);
      if (one) {
        const answer = await backend.ask<{ status: number; html: string }>(
          'document',
          rendered(),
          orgSettings(),
          SETS,
          one[1] ?? ''
        );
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

test('capture 8ek-public-minutes-page', async ({ page }) => {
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

    // Before either switch is on, the website has no Minutes page at all.
    const listBefore = await backend.ask<{ status: number }>('list', rendered(), orgSettings(), SETS);
    expect(listBefore.status).toBe(404);
    const setBefore = await backend.ask<{ status: number }>('document', rendered(), orgSettings(), SETS, ANNUAL.id);
    expect(setBefore.status).toBe(404);

    await signIn(page, {
      permissions: [...TEST_USER.permissions, 'settings.manage', 'minutes.view', 'minutes.manage'],
    });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const section = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the Minutes page' });
    const showMinutes = section.getByRole('switch', { name: 'Show the Minutes page' });
    const note = section.getByRole('note');
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    const box = page.locator('#publishing-public');
    await edit.waitFor();
    await settle(page);

    await recordShots(page, '8ek-public-minutes-page', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showMinutes).toHaveAttribute('aria-checked', 'false');
        await page.waitForTimeout(900);
        await tap(page, showMinutes);
        await expect(showMinutes).toHaveAttribute('aria-checked', 'true');
      });

      await shot(
        'note',
        async () => {
          await expect(note).toContainText(
            'Your department does not post its minutes publicly, so this page is not on the website whatever this switch says.'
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
          await page.goto('/minutes/settings?tab=publishing');
          await box.waitFor();
          await settle(page);
          await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await page.waitForTimeout(300);
        }
      );

      await shot('posting', async () => {
        await expect(box).not.toBeChecked();
        await expect(page.locator('label[for="publishing-public"]')).toContainText(
          'closed sessions show the reason, authority and times only'
        );
        await page.waitForTimeout(700);
        await tap(page, box);
        await expect(box).toBeChecked();
      });

      await shot('save', async () => {
        const save = main.getByRole('button', { name: 'Save', exact: true });
        await centre(page, save);
        await tap(page, save);
        await expect(page.getByText('Publishing settings saved')).toBeVisible();
        await page.waitForTimeout(500);
        await offCamera(async () => {
          await page.goto('/admin/public-website?tab=pages&page=minutes');
          await showMinutes.waitFor();
          await settle(page);
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await page.waitForTimeout(300);
        });
        // The screencast sends a frame only when the screen changes, so the
        // page is moved on camera, or the cut would never be drawn.
        await centre(page, section);
        await expect(showMinutes).toHaveAttribute('aria-checked', 'true');
        await expect(note).toHaveCount(0);
        await page.waitForTimeout(1500);
      });

      await shot('list', async () => {
        await page.goto('/public-site/minutes');
        const heading = page.getByRole('heading', { level: 1, name: 'Meeting minutes' });
        await heading.waitFor();
        await expect(page.getByRole('link', { name: 'Minutes', exact: true })).toHaveAttribute('aria-current', 'page');
        const titles = page.locator('.post-brief h2');
        await expect(titles).toHaveText([ANNUAL.title, NOVEMBER.title, OCTOBER.title]);
        await expect(page.locator('.post-brief').nth(1)).toContainText('These minutes are being corrected.');
        await expect(page.locator('.post-brief').filter({ hasText: 'being corrected' })).toHaveCount(1);
        await page.waitForTimeout(1500);
        await centre(page, page.getByText('These minutes are being corrected.'));
      });

      await shot('set', async () => {
        const link = page.getByRole('link', { name: ANNUAL.title, exact: true });
        await centre(page, link);
        const href = await link.getAttribute('href');
        expect(href).toBe(`/public-site/minutes/${ANNUAL.id}`);
        // tap() reads the page after its click, so the link is followed here
        // instead of by the click itself.
        await link.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, link);
        await page.goto(href ?? '');
        await expect(page.getByRole('heading', { level: 1, name: ANNUAL.title })).toBeVisible();
        const attendance = page.getByRole('heading', { name: 'Attendance' });
        await page.waitForTimeout(300);
        await centre(page, attendance);
        await expect(
          page.getByText(
            'Officers present: Dana Whitfield (Chief), Marcus Ortega (Secretary), Priya Lindqvist (Treasurer).'
          )
        ).toBeVisible();
        await page.waitForTimeout(900);
        await centre(page, page.getByRole('heading', { name: 'Motions' }));
        await expect(page.getByText('Passed · Vote 19-2')).toBeVisible();
        await page.waitForTimeout(600);
        await centre(page, page.getByRole('heading', { name: 'Action items' }));
        await expect(
          page.getByText('Get three quotes for the hose — assigned to Marcus Ortega — due 2027-01-15 — Pending')
        ).toBeVisible();
      });

      await shot('closed', async () => {
        const closed = page.getByRole('heading', { name: 'Closed sessions' });
        await centre(page, closed);
        await expect(page.getByText('Authority: Section 4.2 of the bylaws')).toBeVisible();
        await expect(page.getByText('From 07:50 PM to 08:05 PM')).toBeVisible();
        await page.waitForTimeout(1800);
        await centre(page, page.getByRole('heading', { name: 'Officer Election' }));
        await expect(page.getByText('Dana Whitfield: 15 (71.4%) — elected')).toBeVisible();
        await page.waitForTimeout(1600);
        await centre(page, page.getByRole('heading', { name: 'Adoption' }));
        await expect(page.getByText(`Adopted on ${longDay(ADOPTED)}.`)).toBeVisible();
      });
    });

    // What the printed copy holds and the public copy leaves out.
    const body = (await page.locator('body').textContent()) ?? '';
    for (const text of Object.values(PRIVATE)) expect(body).not.toContain(text);
    expect(state.stylesheets).toBeGreaterThan(0);

    expect(state.sitePuts).toHaveLength(1);
    expect(state.sitePuts[0]?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        show_minutes: true,
        show_about: true,
        show_events: true,
        show_news: false,
        show_support: false,
        show_history: false,
        show_fundraising: false,
        public_url: 'https://www.oakville-fire.invalid',
      })
    );
    expect(state.sitePuts[0]?.fields).toEqual(expect.objectContaining({ show_minutes: true }));
    expect(state.orgPatches).toEqual([{ body: { minutes: PUBLISHING }, fields: { minutes: PUBLISHING } }]);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
