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
  choose,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
} from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8FJ — "News Posts on Your Public Website", on a phone, in
 * Administration › Public Website › Website News and on the website itself.
 *
 * The website is published with its News page off and three posts already
 * written. Show the News page is switched on and saved: the PUT is asserted to
 * carry the switch on and every other switch as it was, and is run through the
 * backend's PublicSiteSettingsUpdate. A post is written and saved as
 * Published, taken back to draft and published again: each write is asserted
 * to send exactly what the editor sends and is run through the endpoint's own
 * schema and PublicSiteNewsService (news_pages.py), so the address cut from
 * the title and the first-published date kept across the round trip are the
 * backend's, not this file's.
 *
 * The visitor's News page, the post's own page and the home page are the
 * website's /news, /news/<slug> and / handlers' output for the same rows:
 * before the switch is saved the News page is asserted to be Not Found, the
 * draft is asserted absent from every page, and the order is asserted newest
 * first. Every name is invented; the one phone number is 555-01xx.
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
  form_options: [],
  form_links_available: true,
  minutes_posted_publicly: false,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

/** The posts written before the short begins, oldest last. */
const SEEDED = [
  {
    id: '6c1d0d0e-6f0a-4c55-9a31-0f8a00000001',
    title: 'Station hours over the holidays',
    body: 'Both stations stay staffed through the holidays.',
    status: 'draft',
    written_days_ago: 2,
  },
  {
    id: '6c1d0d0e-6f0a-4c55-9a31-0f8a00000002',
    title: 'Burn ban lifted',
    body: 'The county has lifted the burn ban. Keep any outdoor fire small, attended and well away from buildings.',
    status: 'published',
    published_days_ago: 6,
    written_days_ago: 7,
  },
  {
    id: '6c1d0d0e-6f0a-4c55-9a31-0f8a00000003',
    title: 'Thank you for a record pancake breakfast',
    body: 'More than four hundred neighbors came out, and every dollar goes to new turnout gear.',
    status: 'published',
    published_days_ago: 19,
    written_days_ago: 19,
  },
  {
    id: '6c1d0d0e-6f0a-4c55-9a31-0f8a00000004',
    title: 'Meet our three new firefighters',
    body: 'Three volunteers finished their training this fall and took their oath at Station 1.',
    status: 'published',
    published_days_ago: 41,
    written_days_ago: 42,
  },
];
const DRAFT_TITLE = 'Station hours over the holidays';

const TITLE = 'Free smoke alarms for Oakville homes';
const PARAGRAPHS = [
  'Our volunteers fit free smoke alarms in Oakville homes on the first Saturday of every month.',
  'To book a visit, call the station at 555-0150.',
];
const TEXT = PARAGRAPHS.join('\n\n');
const SLUG = 'free-smoke-alarms-for-oakville-homes';

/** Newest first, as the website lists them. */
const ON_THE_WEBSITE = [
  TITLE,
  'Burn ban lifted',
  'Thank you for a record pancake breakfast',
  'Meet our three new firefighters',
];

/**
 * news_pages.py, started once: it answers as the backend does, one JSON line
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
    const script = join(VIDEO_ROOT, 'shorts', '8fj-website-news-posts', 'news_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`news_pages.py exited (${code}): ${this.stderr}`)));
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

interface Post {
  id: string;
  title: string;
  slug: string;
  status: string;
  published_at: string | null;
  scheduled: boolean;
}

interface Written {
  ok: boolean;
  post?: Post;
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
  postWrites: [] as { method: string; path: string; body: Record<string, unknown>; answer: Written }[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

const rendered = () => ({ ...state.settings, department_name: DEPARTMENT, timezone: ZONE });
const renderPage = (backend: Backend, which: 'news' | 'home' | 'post', slug: string | null = null) =>
  backend.ask<Rendered>('page', which, rendered(), slug);

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['public_info'], module_settings: {} })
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
  await mockWebsiteDrafts(page, (which, form) => backend.ask<Drawn>('draft', which, form, rendered()));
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
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/public-site/posts'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'GET' && path === '/api/v1/public-site/posts') {
        return json(route, await backend.ask('list'));
      }
      const body = req.postDataJSON() as Record<string, unknown>;
      let answer: Written;
      if (req.method() === 'POST' && path === '/api/v1/public-site/posts') {
        answer = await backend.ask<Written>('create', body);
      } else if (req.method() === 'PATCH') {
        answer = await backend.ask<Written>('update', path.split('/').pop(), body);
      } else {
        return route.fallback();
      }
      state.postWrites.push({ method: req.method(), path, body, answer });
      if (!answer.ok) return json(route, { detail: answer.errors?.join(' ') }, 400);
      return json(route, answer.post, req.method() === 'POST' ? 201 : 200);
    }
  );
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py).
  let css = '';
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      const which =
        path === '/public-site/news'
          ? 'news'
          : path === '/public-site/'
            ? 'home'
            : path.startsWith('/public-site/news/')
              ? 'post'
              : null;
      if (which) {
        const answer = await renderPage(backend, which, which === 'post' ? path.split('/').pop() : null);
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

test('capture 8fj-website-news-posts', async ({ page }) => {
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
    await backend.ask('seed', SEEDED);

    // Before the switch is on, the website has no News page and the home page
    // no news.
    expect((await renderPage(backend, 'news')).status).toBe(404);
    expect((await renderPage(backend, 'home')).html).not.toContain('Latest news');

    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const section = main.locator('#public-site-form');
    const edit = main.getByRole('button', { name: 'Edit the News page' });
    const showNews = section.getByRole('switch', { name: 'Show the News page' });
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    await edit.waitFor();
    await settle(page);

    const dialog = page.getByRole('dialog', { name: 'New post' });
    const cards = main.locator('li.card');
    const card = cards.filter({ has: page.getByRole('heading', { name: TITLE }) });
    let firstPublished = '';

    await recordShots(page, '8fj-website-news-posts', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, edit);
        await tap(page, edit);
        await expect(showNews).toHaveAttribute('aria-checked', 'false');
        await expect(section).toContainText(
          'Lists the posts you have published, newest first, each on a page of its own. The latest three also appear on the home page. Drafts are never shown.'
        );
        await page.waitForTimeout(900);
        await tap(page, showNews);
        await expect(showNews).toHaveAttribute('aria-checked', 'true');
      });

      await shot('manage', async () => {
        await tap(page, saveChanges);
        await expect(page.getByText('Saved. The website is published.')).toBeVisible();
        await page.waitForTimeout(200);
        const manage = section.getByRole('link', { name: 'Write and manage posts' });
        await centre(page, manage);
        await tap(page, manage);
        await expect(main.getByRole('heading', { level: 1, name: 'Website News' })).toBeVisible();
        await expect(cards).toHaveCount(SEEDED.length);
        // With the switch saved on, the screen does not say no post is on the website.
        await expect(main.getByText('No post is on the website right now', { exact: false })).toHaveCount(0);
      });

      await shot('new', async () => {
        await tap(page, main.getByRole('button', { name: 'New post' }));
        await dialog.waitFor();
        const title = dialog.getByLabel('Title');
        const text = dialog.getByLabel('Text');
        await expect(dialog).toContainText(
          'The post’s address is made from this title when it is first saved, and does not change after.'
        );
        await expect(dialog).toContainText('Plain text. Leave a blank line between paragraphs.');
        await tap(page, title);
        await title.pressSequentially(TITLE, { delay: 25 });
        await tap(page, text);
        await text.pressSequentially(TEXT, { delay: 8, timeout: 60_000 });
        await expect(text).toHaveValue(TEXT);
      });

      await shot('status', async () => {
        const status = dialog.getByLabel('Status');
        await expect(status).toHaveValue('draft');
        await centre(page, status);
        await page.waitForTimeout(400);
        await choose(page, status, 'published');
        // Published offers a time to appear; left empty, the post goes on now.
        await expect(dialog.getByLabel('Appears on the website (optional)')).toHaveValue('');
        await page.waitForTimeout(400);
        await tap(page, dialog.getByRole('button', { name: 'Save' }));
        await expect(page.getByText('Saved and published')).toBeVisible();
        await expect(dialog).toHaveCount(0);
      });

      await shot('listed', async () => {
        // The editor's list is newest written first, so the new post leads it.
        await expect(cards.first().getByRole('heading')).toHaveText(TITLE);
        await expect(card).toContainText(`Address: /news/${SLUG}`);
        const line = card.locator('p').first();
        await expect(line).toHaveText(/^Published /);
        firstPublished = ((await line.textContent()) ?? '').replace(/^Published /, '');
        await centre(page, card);
        await page.waitForTimeout(1200);
      });

      await shot(
        'draft',
        async () => {
          await tap(page, card.getByRole('button', { name: /^Take back to draft\s*:/ }));
          await expect(page.getByText('Taken back to draft')).toBeVisible();
          await expect(card.locator('p').first()).toHaveText(`Draft, first published ${firstPublished}`);
          await page.waitForTimeout(1500);
          await tap(page, card.getByRole('button', { name: /^Publish\s*:/ }));
          await expect(page.getByText('Published', { exact: true })).toBeVisible();
          await expect(card.locator('p').first()).toHaveText(`Published ${firstPublished}`);
        },
        async () => {
          // The website loads off camera, so the cut lands on it ready.
          await page.goto('/public-site/news');
          await page.getByRole('heading', { level: 1, name: 'News' }).waitFor();
          await page.waitForTimeout(300);
        }
      );

      const briefs = page.locator('li.post-brief');
      await shot('site', async () => {
        await expect(page.getByRole('link', { name: 'News', exact: true })).toHaveAttribute('aria-current', 'page');
        await expect(briefs.locator('h2')).toHaveText(ON_THE_WEBSITE);
        // The editor's date (12/19/2026) and the website's are the same day.
        const [month = '', day = '', year = ''] = firstPublished.split('/');
        await expect(briefs.first().locator('.post-date time')).toHaveAttribute(
          'datetime',
          `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
        );
        await expect(briefs.first()).toContainText(PARAGRAPHS[0] ?? '');
        expect((await page.locator('body').textContent()) ?? '').not.toContain(DRAFT_TITLE);
        await page.waitForTimeout(1500);
        await centre(page, briefs.nth(2));
        await page.waitForTimeout(800);
        await centre(page, briefs.first());
      });

      await shot('post', async () => {
        const link = briefs.first().getByRole('link', { name: TITLE });
        expect(await link.getAttribute('href')).toBe(`/public-site/news/${SLUG}`);
        // The tap is shown and the page is loaded off camera, so the cut
        // lands on it drawn rather than on a blank page mid-load.
        await link.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, link);
        await page.waitForTimeout(300);
        await offCamera(async () => {
          await page.goto(`/public-site/news/${SLUG}`);
          await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
          await page.waitForTimeout(300);
        });
        await expect(page.locator('.prose p')).toHaveText(PARAGRAPHS);
        await expect(page.getByRole('link', { name: 'All news' })).toBeVisible();
        await page.waitForTimeout(1200);
        await offCamera(async () => {
          await page.goto('/public-site/');
          await page.getByRole('heading', { name: 'Latest news' }).waitFor();
          await page
            .getByRole('heading', { name: 'Latest news' })
            .evaluate((el) => el.scrollIntoView({ block: 'end' }));
          await page.waitForTimeout(300);
        });
      });

      await shot('home', async () => {
        // The screencast sends a frame only when the screen changes, so the
        // page is moved on camera, or the cut would never be drawn.
        const latest = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Latest news' }) });
        await centre(page, latest);
        await expect(latest.locator('.event-brief-title')).toHaveText(ON_THE_WEBSITE.slice(0, 3));
        await expect(latest.getByRole('link', { name: 'All news' })).toHaveAttribute('href', '/public-site/news');
        await page.waitForTimeout(1200);
      });
    });

    expect(state.stylesheets).toBeGreaterThan(0);
    expect(state.sitePuts).toHaveLength(1);
    expect(state.sitePuts[0]?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        show_news: true,
        show_about: true,
        show_contact: false,
        show_events: false,
        show_join: false,
        show_minutes: false,
        show_support: false,
        show_history: false,
        show_fundraising: false,
        public_url: 'https://www.oakville-fire.invalid',
      })
    );
    expect(state.sitePuts[0]?.fields).toEqual(expect.objectContaining({ show_news: true }));

    const created = state.postWrites[0]?.answer.post;
    expect(state.postWrites.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      {
        method: 'POST',
        path: '/api/v1/public-site/posts',
        body: { title: TITLE, body: TEXT, status: 'published', publish_at: null },
      },
      { method: 'PATCH', path: `/api/v1/public-site/posts/${created?.id}`, body: { status: 'draft' } },
      { method: 'PATCH', path: `/api/v1/public-site/posts/${created?.id}`, body: { status: 'published' } },
    ]);
    expect(state.postWrites.every((w) => w.answer.ok)).toBe(true);
    expect(created).toEqual(expect.objectContaining({ slug: SLUG, status: 'published', scheduled: false }));
    // Back to draft and published again: the first-published date is kept.
    expect(state.postWrites[1]?.answer.post?.published_at).toBe(created?.published_at);
    expect(state.postWrites[2]?.answer.post?.published_at).toBe(created?.published_at);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
