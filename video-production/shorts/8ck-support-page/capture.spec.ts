import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, VIDEO_ROOT, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8CK — "Turn On the Support Page", on a phone, in Administration ›
 * Public Website.
 *
 * The website is already published, with the Support page off. Show the
 * Support page is switched on and the Support text typed. An address on
 * example.org is pasted into the PayPal link box and Save changes is refused
 * on that box with the server's own words; the box is emptied again. List
 * fundraising goals is switched on and Save changes succeeds: the PUT is
 * asserted to carry both switches, the text and no donation link. The
 * visitor's Support page is then shown.
 *
 * No donation link is ever saved. The server accepts only an address on the
 * provider's own domain (DONATION_DOMAINS in backend/app/schemas/public_site.py),
 * and the footage carries no address at PayPal, Venmo or Zeffy, so the page a
 * visitor sees has the text and the goal and no Give with button.
 *
 * Both server answers come from the backend itself, through support_page.py:
 * every PUT body is checked by PublicSiteSettingsUpdate, so the mock refuses
 * exactly what the server would, and the visitor's page is the /support
 * handler's own output (template, context, goal figures) for the settings as
 * saved, with its stylesheet. Every GET under /public-site that nothing below
 * answers is recorded and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const SUPPORT_TEXT =
  'Every gift goes toward new turnout gear for our volunteers.\n\nYou can also give at our pancake breakfast each spring.';
const WRONG_LINK = 'https://donate.example.org/oakville-fire';
const REFUSAL = 'Enter the address of your PayPal page, starting with https://paypal.com.';

/** One active campaign marked for the website, as Fundraising holds it. */
const CAMPAIGNS = [
  {
    name: 'Thermal Imaging Camera',
    description: 'A camera that lets a crew see through smoke to find someone inside.',
    goal_amount: '12000',
    current_amount: '7800',
    public_slug: 'thermal-imaging-camera',
    public_show_goal: true,
    public_show_raised: true,
    public_show_progress: true,
  },
];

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
  fundraising_goals_public: true,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

/**
 * support_page.py, started once: it answers as the backend does, one JSON
 * line per request. Importing the backend takes seconds, so a process per
 * save would leave "Saving…" on screen that long.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8ck-support-page', 'support_page.py');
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
      this.child.once('exit', (code) => reject(new Error(`support_page.py exited (${code}): ${this.stderr}`)));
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

const state = {
  settings: structuredClone(SETTINGS) as Settings,
  puts: [] as Record<string, unknown>[],
  refused: 0,
  stylesheets: 0,
  unmocked: new Set<string>(),
};

async function mock(page: Page, backend: Backend) {
  // Registered first, so consulted last: a GET under /public-site that no
  // route below answers is recorded here before it reaches the fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/public-site'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/public-site/photos', (route) => json(route, { photos: {} }));
  await mockWebsiteDrafts(page, (which, form) =>
    backend.ask<Drawn>('draft', which, form, { ...state.settings, department_name: DEPARTMENT }, CAMPAIGNS)
  );
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.settings);
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    state.puts.push(body);
    const verdict = await backend.ask<{ ok: boolean; status?: number; body?: unknown }>('validate', body);
    if (!verdict.ok) {
      state.refused += 1;
      return json(route, verdict.body, verdict.status);
    }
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
      if (path === '/public-site/support') {
        const rendered = await backend.ask<{ status: number; html: string; css: string }>(
          'render',
          { ...state.settings, department_name: DEPARTMENT },
          CAMPAIGNS
        );
        css = rendered.css;
        return route.fulfill({ status: rendered.status, contentType: 'text/html', body: rendered.html });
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

test('capture 8ck-support-page', async ({ page }) => {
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
  await prepare(page);
  const backend = new Backend();
  try {
    await backend.ready;
    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const support = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the Support page' });
    const showSupport = support.getByRole('switch', { name: 'Show the Support page' });
    const listGoals = support.getByRole('switch', { name: 'List fundraising goals' });
    const text = support.locator('#public-site-support-text');
    const paypal = support.locator('#public-site-paypal-url');
    const save = main.getByRole('button', { name: 'Save changes' });
    await edit.waitFor();
    await settle(page);

    const type = async (box: Locator, value: string) => {
      await tap(page, box);
      await box.pressSequentially(value, { delay: 25 });
    };

    await recordShots(page, '8ck-support-page', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showSupport).toHaveAttribute('aria-checked', 'false');
        await expect(support.getByText(/No active campaign is marked/)).toHaveCount(0);
        await page.waitForTimeout(700);
        await tap(page, showSupport);
        await expect(showSupport).toHaveAttribute('aria-checked', 'true');
      });

      await shot('text', async () => {
        await centre(page, text);
        await tap(page, text);
        for (const [i, paragraph] of SUPPORT_TEXT.split('\n\n').entries()) {
          if (i > 0) {
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
          }
          await text.pressSequentially(paragraph, { delay: 10 });
        }
        await expect(text).toHaveValue(SUPPORT_TEXT);
      });

      await shot('links', async () => {
        await centre(page, paypal);
        await page.waitForTimeout(600);
        await type(paypal, WRONG_LINK);
        await tap(page, save);
        await expect.poll(() => state.refused).toBe(1);
        const error = support.getByText(REFUSAL, { exact: true });
        await error.waitFor();
        await centre(page, paypal);
        await expect(error).toBeVisible();
      });

      await shot('empty', async () => {
        await page.waitForTimeout(1200);
        await tap(page, paypal);
        await paypal.fill('');
        await expect(paypal).toHaveValue('');
        await expect(support.getByText(REFUSAL, { exact: true })).toHaveCount(0);
      });

      await shot('goals', async () => {
        await centre(page, listGoals);
        await tap(page, listGoals);
        await expect(listGoals).toHaveAttribute('aria-checked', 'true');
        await page.waitForTimeout(1000);
        await tap(page, save);
        await expect(page.getByText('Saved. The website is published.')).toBeVisible();
      });

      await shot('visitor', async () => {
        await page.goto('/public-site/support');
        const goals = page.getByRole('heading', { name: 'What we are raising for' });
        await goals.waitFor();
        await expect(page.getByRole('link', { name: 'Support us' })).toHaveAttribute('aria-current', 'page');
        await expect(page.getByRole('heading', { name: `Support ${DEPARTMENT}` })).toBeVisible();
        await expect(page.getByText('Every gift goes toward new turnout gear for our volunteers.')).toBeVisible();
        await expect(page.getByText(/Give with/)).toHaveCount(0);
        await page.waitForTimeout(1800);
        await centre(page, goals);
        await expect(page.getByText('$7,800 raised of $12,000')).toBeVisible();
        await expect(page.getByText('65% of the goal')).toBeVisible();
        expect(state.stylesheets).toBeGreaterThan(0);
      });
    });

    expect(state.puts).toHaveLength(2);
    expect(state.puts[0]).toEqual(
      expect.objectContaining({ show_support: true, support_text: SUPPORT_TEXT, paypal_url: WRONG_LINK })
    );
    expect(state.puts[1]).toEqual(
      expect.objectContaining({
        enabled: true,
        show_support: true,
        show_fundraising: true,
        support_text: SUPPORT_TEXT,
        paypal_url: null,
        venmo_url: null,
        zeffy_url: null,
      })
    );
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
