import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, VIDEO_ROOT, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8CN — "Preview Your Website Before It Goes Live", on a phone, in
 * Administration › Public Website.
 *
 * The website is not published. A new tagline is typed, and the hint beside
 * Preview website changes to say Preview website opens the settings as last
 * saved; Save changes is pressed ("Saved. The website is not published.").
 * Preview website is tapped: the app makes one ordinary request (GET
 * /public-site/settings) and then points the tab at
 * /api/v1/public-site/preview/. The previewed home page carries the new
 * tagline and the preview band for a switched-off website. Its About link is
 * followed, and stays under the preview's address.
 *
 * The preview opens in a new tab, and a recording follows one tab, so
 * window.open is answered with this same window: openPreview() then points
 * it at the preview exactly as it would the new tab. The capture asserts it
 * was asked for a blank '_blank' tab.
 *
 * Every previewed page comes from the backend itself, through
 * preview_site.py: each request passes the preview's own dependency and the
 * website's own _site(), which sets the Publish switch aside for a preview,
 * and the page is the handler's own output with its headers, including the
 * preview's Content-Security-Policy. Every GET under /public-site that
 * nothing below answers is recorded and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const OLD_TAGLINE = 'Serving Oakville since 1952';
const NEW_TAGLINE = 'Neighbors serving neighbors';
const PREVIEW = '/api/v1/public-site/preview';

/** The department's own record, which the Contact details are read from. */
const RECORD = {
  name: DEPARTMENT,
  phone: '(555) 555-0142',
  address: ['100 Example Street', 'Oakville', 'IL', '60000'],
};

const SETTINGS = {
  enabled: false,
  theme: 'classic',
  tagline: OLD_TAGLINE as string | null,
  welcome_text: 'We answer fire, rescue and medical calls around the clock.',
  about_text: 'An all-volunteer department of thirty-two members, from one station on Main Street.',
  emergency_notice: null as string | null,
  show_about: true,
  show_contact: true,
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
  public_url: null as string | null,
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
  contact_on_record: {
    phone: RECORD.phone,
    email: null,
    address_lines: ['100 Example Street', 'Oakville, IL 60000'],
  },
  servable: true,
};

type Settings = typeof SETTINGS;

/**
 * preview_site.py, started once: it answers as the backend does, one JSON
 * line per request. Importing the backend takes seconds, so a process per
 * page would leave the tab blank that long.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8cn-preview-website', 'preview_site.py');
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
      this.child.once('exit', (code) => reject(new Error(`preview_site.py exited (${code}): ${this.stderr}`)));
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
  settingsGets: 0,
  previewed: [] as { path: string; settingsGetsBefore: number; csp: string | undefined }[],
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
    backend.ask<Drawn>('draft', which, form, { ...state.settings, record: RECORD })
  );
  await page.route('**/api/v1/public-site/settings', (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      state.settingsGets += 1;
      return json(route, state.settings);
    }
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    state.puts.push(body);
    state.settings = { ...state.settings, ...body } as Settings;
    return json(route, state.settings);
  });
  // The preview, beneath the members' API, as the backend serves it.
  await page.route(
    (url) => url.pathname.startsWith(`${PREVIEW}/`),
    async (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const path = new URL(req.url()).pathname.slice(PREVIEW.length);
      const answer = await backend.ask<{ status: number; headers: Record<string, string>; body: string }>(
        'page',
        path,
        { ...state.settings, record: RECORD }
      );
      state.previewed.push({
        path,
        settingsGetsBefore: state.settingsGets,
        csp: answer.headers['content-security-policy'],
      });
      const headers = { ...answer.headers };
      delete headers['content-length'];
      return route.fulfill({ status: answer.status, headers, body: answer.body });
    }
  );
}

type Marker = { __videoTap: (x: number, y: number) => void };

/**
 * A press that loads a new document (Preview website, or a link of the
 * previewed website), with the marker tap() draws. tap()'s own release of
 * the marker would run in a page that is already gone; the new page starts
 * without the marker, which is the release.
 */
async function follow(page: Page, link: Locator) {
  await expect(link).toBeInViewport();
  const box = await link.boundingBox();
  if (!box) throw new Error('link has no bounding box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(([px, py]) => (window as unknown as Marker).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await page.mouse.click(x, y);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cn-preview-website', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^https?:\/\/[^/]+/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // One recording follows one tab: the "new tab" is this one, which
  // openPreview() then points at the preview as it would the new tab.
  const opened: unknown[][] = [];
  await page.exposeFunction('__videoOpened', (args: unknown[]) => {
    opened.push(args);
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __videoOpened: (args: unknown[]) => void };
    window.open = (...args: unknown[]) => {
      w.__videoOpened(args);
      return window;
    };
  });
  const backend = new Backend();
  try {
    await backend.ready;
    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const status = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the Home page' });
    const publish = status.getByRole('switch', { name: 'Publish the website' });
    const preview = main.getByRole('button', { name: /^Preview website/ });
    const tagline = main.locator('#public-site-tagline');
    const save = main.getByRole('button', { name: 'Save changes' });
    const unsaved = main.getByText('Not saved yet: Home. “Preview website” opens what was last saved.');
    await preview.waitFor();
    await settle(page);
    await expect(publish).toHaveAttribute('aria-checked', 'false');
    await expect(status.getByRole('heading', { name: 'The website is set to not published' })).toBeVisible();

    let before = -1;
    await recordShots(page, '8cn-preview-website', async (shot) => {
      await shot('hook', async () => {
        await expect(main.getByRole('heading', { name: 'Public Website', level: 1 })).toBeInViewport();
        await page.waitForTimeout(2200);
        await expect(status).toContainText('Preview it at any time');
        await expect(preview).toBeInViewport();
        await centre(page, publish);
      });

      await shot('unsaved', async () => {
        await centre(page, edit);
        await tap(page, edit);
        await centre(page, tagline);
        await tap(page, tagline);
        await tagline.fill('');
        await tagline.pressSequentially(NEW_TAGLINE, { delay: 25 });
        await expect(tagline).toHaveValue(NEW_TAGLINE);
        await expect(unsaved).toBeInViewport();
      });

      await shot('save', async () => {
        await tap(page, save);
        await expect(page.getByText('Saved. The website is not published.')).toBeVisible();
        await page.waitForTimeout(800);
        await expect(unsaved).toHaveCount(0);
        await centre(page, preview);
      });

      await shot('open', async () => {
        before = state.settingsGets;
        await follow(page, preview);
        await page.waitForURL((url) => url.pathname === `${PREVIEW}/`);
        await page.getByRole('heading', { name: DEPARTMENT, level: 1 }).waitFor();
        await expect(page.getByText(NEW_TAGLINE, { exact: true })).toBeVisible();
        await settle(page);
      });

      await shot('band', async () => {
        const band = page.getByRole('note');
        await expect(band).toHaveText(
          'Preview of the website. The website is switched off, so the public cannot see any of it.'
        );
        await expect(band).toBeInViewport();
      });

      await shot('links', async () => {
        const nav = page.getByRole('navigation', { name: 'Main' });
        await expect(nav.getByRole('link')).toHaveText(['Home', 'About', 'Contact']);
        await page.waitForTimeout(600);
        await follow(page, nav.getByRole('link', { name: 'About' }));
        await page.waitForURL((url) => url.pathname === `${PREVIEW}/about`);
        await page.getByRole('heading', { name: `About ${DEPARTMENT}` }).waitFor();
        await expect(nav.getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
        await expect(page.getByRole('note')).toContainText('Preview of the website.');
        await settle(page);
      });
    });

    // One save: the website stays off, and the new tagline goes with it.
    expect(state.puts).toHaveLength(1);
    expect(state.puts[0]).toEqual(expect.objectContaining({ enabled: false, tagline: NEW_TAGLINE }));
    // A blank new tab, pointed at the preview only after one ordinary request.
    expect(opened).toEqual([['', '_blank']]);
    const home = state.previewed.find((p) => p.path === '/');
    expect(home?.settingsGetsBefore).toBe(before + 1);
    expect(state.previewed.map((p) => p.path)).toEqual(
      expect.arrayContaining(['/', '/about', '/assets/site-stylesheet'])
    );
    for (const p of state.previewed) {
      if (p.path !== '/assets/site-stylesheet') expect(p.csp).toContain("default-src 'none'");
    }
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
