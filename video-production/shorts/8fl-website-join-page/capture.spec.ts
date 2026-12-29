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
} from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8FL — "A Join Page on Your Public Website", on a phone, in
 * Administration › Public Website and on the website itself.
 *
 * The website is published with its Join page off. Show the Join page is
 * switched on, the Join text typed, the Membership Interest Form picked as the
 * Membership interest form and Save changes pressed: the PUT is asserted to
 * carry the switch on, the text, the form's id and every other switch as it
 * was, and is run through the backend's PublicSiteSettingsUpdate and
 * PublicSiteService.update_settings (join_pages.py), which refuses a form that
 * is not one of the department's published public forms.
 *
 * The visitor's Join page is the website's /join handler's output for the
 * settings as saved: before the save it is asserted to be the website's Not
 * Found, after it the text and a Tell us you are interested button pointing at
 * the form's public address under the decoy members' address. The tap is shown
 * and the form, the app's own public form page, is loaded off camera. Last the
 * form is unpublished in the helper's database and the handler is asked again:
 * the text stays, the button is gone. Every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const FORM = {
  id: '5d2e9b14-7a3c-4e61-8f05-0f8a00000001',
  name: 'Membership Interest Form',
  slug: 'p4Rn8wLc',
  status: 'published',
  is_public: true,
  integration_type: 'membership_interest',
};
/** A second published public form, so the picker offers a choice. */
const OTHER_FORM = {
  id: '5d2e9b14-7a3c-4e61-8f05-0f8a00000002',
  name: 'Community Event Request',
  slug: 'k7Qm2xPa',
  status: 'published',
  is_public: true,
  integration_type: null,
};
/** A draft and a members-only form: neither may be linked. */
const UNLINKABLE = [
  {
    id: '5d2e9b14-7a3c-4e61-8f05-0f8a00000003',
    name: 'Junior Program Sign-Up',
    slug: 'w2Hd6tYe',
    status: 'draft',
    is_public: true,
  },
  {
    id: '5d2e9b14-7a3c-4e61-8f05-0f8a00000004',
    name: 'Station Supply Request',
    slug: 'c9Lb3vNs',
    status: 'published',
    is_public: false,
  },
];

const PARAGRAPHS = [
  'We are an all-volunteer department. Anyone 18 or older who lives or works in Oakville can join.',
  'New members train two evenings a month and answer calls when they can. We provide your gear and your training.',
  'To start, tell us you are interested, and our membership officer will be in touch.',
];
const JOIN_TEXT = PARAGRAPHS.join('\n\n');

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
  // As linkable_forms lists them: published, public, by name.
  form_options: [
    { id: OTHER_FORM.id, name: OTHER_FORM.name },
    { id: FORM.id, name: FORM.name },
  ],
  form_links_available: true,
  minutes_posted_publicly: false,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

/** The first fields of the Membership Interest Form starter template (formConstants.tsx). */
const PUBLIC_FORM = {
  id: FORM.id,
  name: FORM.name,
  description: 'Public form for prospective members to express interest in joining your department',
  category: 'Administration',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [
    ['First Name', 'text', true],
    ['Last Name', 'text', true],
    ['Email Address', 'email', true],
    ['Phone Number', 'phone', true],
    ['City', 'text', false],
    ['Why are you interested in joining?', 'textarea', true],
  ].map(([label, field_type, required], sort_order) => ({
    id: `field-${sort_order + 1}`,
    label,
    field_type,
    required,
    sort_order,
    width: 'full',
  })),
  organization_name: DEPARTMENT,
  recruitment_pause: null,
};

/**
 * join_pages.py, started once: it answers as the backend does, one JSON line
 * per request. Importing the backend takes seconds, so a process per request
 * would leave "Saving…" on screen that long.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8fl-website-join-page', 'join_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`join_pages.py exited (${code}): ${this.stderr}`)));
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
  stored?: unknown;
  errors?: string[];
}

interface Rendered {
  status: number;
  html: string;
  css: string;
}

const state = {
  settings: structuredClone(SETTINGS) as Settings,
  sitePuts: [] as { body: Record<string, unknown>; verdict: Verdict }[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

const renderJoin = (backend: Backend) =>
  backend.ask<Rendered>('page', { ...state.settings, department_name: DEPARTMENT, timezone: ZONE });

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['public_info', 'forms'], module_settings: {} })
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
  await page.route('**/api/v1/auth/captcha-config', (route) =>
    json(route, { enabled: false, provider: null, siteKey: null })
  );
  await page.route('**/api/v1/public-site/photos', (route) => json(route, { photos: {} }));
  await mockWebsiteDrafts(page, (which, form) =>
    backend.ask<Drawn>('draft', which, form, { ...state.settings, department_name: DEPARTMENT, timezone: ZONE })
  );
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.settings);
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('site', body);
    state.sitePuts.push({ body, verdict });
    if (!verdict.ok) return json(route, { detail: verdict.errors?.join(' ') }, 400);
    state.settings = { ...state.settings, ...body } as Settings;
    return json(route, state.settings);
  });
  // The public form, as GET /public/v1/forms/{slug} serves it.
  await page.route(`**/api/public/v1/forms/${FORM.slug}`, (route) => json(route, PUBLIC_FORM));
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py).
  let css = '';
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/public-site/join') {
        const answer = await renderJoin(backend);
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

test('capture 8fl-website-join-page', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/') || r.url().includes('/public-site/')) {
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
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  const backend = new Backend();
  try {
    await backend.ready;
    await backend.ask('forms', [FORM, OTHER_FORM, ...UNLINKABLE]);

    // Before the switch is on, the website has no Join page.
    expect((await renderJoin(backend)).status).toBe(404);
    // The backend refuses to link a draft or a members-only form.
    for (const form of UNLINKABLE) {
      expect(await backend.ask<Verdict>('site', { join_form_id: form.id })).toEqual({
        ok: false,
        errors: ['Choose one of your published public forms'],
      });
    }

    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const section = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the Join page' });
    const showJoin = section.getByRole('switch', { name: 'Show the Join page' });
    const joinText = section.getByLabel('Join text');
    const formSelect = section.locator('#public-site-join_form_id');
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    await edit.waitFor();
    await settle(page);

    const button = page.getByRole('link', { name: 'Tell us you are interested' });

    await recordShots(page, '8fl-website-join-page', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showJoin).toHaveAttribute('aria-checked', 'false');
        await page.waitForTimeout(900);
        await tap(page, showJoin);
        await expect(showJoin).toHaveAttribute('aria-checked', 'true');
      });

      await shot('text', async () => {
        await expect(section).toContainText('Plain text. Leave a blank line between paragraphs.');
        await tap(page, joinText);
        await joinText.pressSequentially(JOIN_TEXT, { delay: 12, timeout: 60_000 });
        await expect(joinText).toHaveValue(JOIN_TEXT);
      });

      await shot('form', async () => {
        await centre(page, formSelect);
        await expect(formSelect).toHaveValue('');
        await expect(formSelect.locator('option')).toHaveText(['No form', OTHER_FORM.name, FORM.name]);
        await page.waitForTimeout(400);
        await choose(page, formSelect, FORM.id);
        await expect(formSelect).toHaveValue(FORM.id);
        await expect(section).toContainText(
          'Adds a "Tell us you are interested" button under the text. The form opens at the address members sign in at, so that address becomes public.'
        );
      });

      await shot(
        'save',
        async () => {
          await tap(page, saveChanges);
          await expect(page.getByText('Saved. The website is published.')).toBeVisible();
        },
        async () => {
          // The website loads off camera, so the cut lands on it ready.
          await page.goto('/public-site/join');
          await page.getByRole('heading', { level: 1, name: `Join ${DEPARTMENT}` }).waitFor();
          await page.waitForTimeout(300);
        }
      );

      await shot('page', async () => {
        await expect(page.getByRole('link', { name: 'Join us', exact: true })).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('.prose p')).toHaveText(PARAGRAPHS);
        expect(await button.getAttribute('href')).toBe(`${SHOWN_ORIGIN}/f/${FORM.slug}`);
        await page.waitForTimeout(1500);
        await centre(page, button);
      });

      await shot('button', async () => {
        await page.waitForTimeout(500);
        // The form lives at the members' address, which is a decoy here, so
        // the tap is shown and the app's own public form page is loaded off
        // camera at the same path.
        await button.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, button);
        await page.waitForTimeout(300);
        await offCamera(async () => {
          await page.goto(`/f/${FORM.slug}`);
          await page.getByRole('heading', { name: FORM.name }).first().waitFor();
          await settle(page);
        });
        await expect(page.getByLabel(/First Name/)).toBeVisible();
      });

      await shot(
        'applicant',
        async () => {
          await page.waitForTimeout(1200);
          await centre(page, page.getByLabel(/Why are you interested in joining/));
          await page.waitForTimeout(800);
        },
        async () => {
          await backend.ask('unpublish', FORM.id);
          await page.goto('/public-site/join');
          await page.getByRole('heading', { level: 1, name: `Join ${DEPARTMENT}` }).waitFor();
          await page.waitForTimeout(300);
        }
      );

      await shot('gone', async () => {
        await expect(page.locator('.prose p')).toHaveText(PARAGRAPHS);
        await expect(button).toHaveCount(0);
        // The screencast sends a frame only when the screen changes, so the
        // page is moved on camera, or the cut would never be drawn.
        await centre(page, page.locator('.prose p').last());
        await page.waitForTimeout(1200);
      });
    });

    expect(state.stylesheets).toBeGreaterThan(0);
    expect(state.sitePuts).toHaveLength(1);
    expect(state.sitePuts[0]?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        show_join: true,
        join_text: JOIN_TEXT,
        join_form_id: FORM.id,
        show_about: true,
        show_contact: false,
        show_events: false,
        show_news: false,
        show_minutes: false,
        show_support: false,
        show_history: false,
        show_fundraising: false,
        program_request_form_id: null,
        public_url: 'https://www.oakville-fire.invalid',
      })
    );
    expect(state.sitePuts[0]?.verdict).toEqual(
      expect.objectContaining({
        ok: true,
        stored: { show_join: true, join_text: JOIN_TEXT, join_form_id: FORM.id },
      })
    );
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
