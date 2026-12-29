import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, VIDEO_ROOT, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { mockWebsiteDrafts, type Drawn } from '../../lib/websiteDraft';

/**
 * Short 8FP — "Your Public Website's Address", on a phone, in Administration ›
 * Public Website and on the website itself.
 *
 * The website is published and Website address is empty. The address is typed
 * with a path after it and Save changes pressed: the PUT is run through the
 * backend's PublicSiteSettingsUpdate (address_pages.py), which refuses it, and
 * the 422 is worded as main.py's validation handler words it, so the field
 * shows the backend's own message. The path is deleted and Save changes
 * pressed again: that PUT is asserted to carry the bare address and every
 * switch as it was, and to have been stored by
 * PublicSiteService.update_settings.
 *
 * What the address changes is the website's own output for the settings as
 * saved: the About page's source, with its canonical link, and /sitemap.xml.
 * Before the save the sitemap is asserted to be a bare 404, robots.txt to name
 * no sitemap and the About page to carry no canonical link; after it, all
 * three name the address. Every address is under `.invalid`.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const ADDRESS = 'https://www.oakville-fire.invalid';
const TYPED = `${ADDRESS}/home`;
const REFUSAL = "Enter only the website's address, with nothing after the domain name.";

const SETTINGS = {
  enabled: true,
  theme: 'classic',
  tagline: 'Neighbors serving neighbors',
  welcome_text: 'We answer fire, rescue and medical calls around the clock.',
  about_text: 'An all-volunteer department, serving Oakville since 1921.',
  emergency_notice: null as string | null,
  show_about: true,
  show_contact: true,
  show_phone: true,
  show_email: false,
  show_address: true,
  show_member_login: false,
  show_events: true,
  show_join: true,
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
    { value: 'classic', label: 'Classic', description: 'White pages under a deep red header.' },
    { value: 'modern', label: 'Modern', description: 'Clean lines and plenty of space' },
    { value: 'heritage', label: 'Heritage', description: 'Warm tones and serif type' },
  ],
  form_options: [] as { id: string; name: string }[],
  form_links_available: true,
  minutes_posted_publicly: false,
  history_parts_public: false,
  fundraising_goals_public: false,
  contact_on_record: { phone: '(555) 555-0142', email: null, address_lines: ['100 Example Street', 'Oakville'] },
  servable: true,
};

type Settings = typeof SETTINGS;

/**
 * address_pages.py, started once: it answers as the backend does, one JSON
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
    const script = join(VIDEO_ROOT, 'shorts', '8fp-website-address', 'address_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`address_pages.py exited (${code}): ${this.stderr}`)));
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
  status?: number;
  body?: unknown;
  stored?: { public_url: string | null };
}

interface Rendered {
  status: number;
  html: string;
  css: string;
}

const state = {
  settings: structuredClone(SETTINGS) as Settings,
  sitePuts: [] as { body: Record<string, unknown>; verdict: Verdict }[],
  unmocked: new Set<string>(),
};

const asSaved = () => ({ ...state.settings, department_name: DEPARTMENT, timezone: ZONE });
const renderPage = (backend: Backend, path: string) => backend.ask<Rendered>('page', asSaved(), path);
const robots = (backend: Backend) => backend.ask<{ status: number; text: string }>('robots', asSaved());
const sitemap = (backend: Backend) => backend.ask<{ status: number; body: string }>('sitemap', asSaved());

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
  await mockWebsiteDrafts(page, (which, form) => backend.ask<Drawn>('draft', which, form, asSaved()));
  await page.route('**/api/v1/public-site/settings', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.settings);
    if (req.method() !== 'PUT') return route.fallback();
    const body = req.postDataJSON() as Record<string, unknown>;
    const verdict = await backend.ask<Verdict>('site', body);
    state.sitePuts.push({ body, verdict });
    if (!verdict.ok) return json(route, verdict.body, verdict.status ?? 400);
    state.settings = { ...state.settings, ...body, public_url: verdict.stored?.public_url ?? null } as Settings;
    return json(route, state.settings);
  });
  // The visitor's website, at the address the backend answers it on when
  // reached directly (ROUTE_PREFIX in backend/app/api/public/site.py). The
  // About page with ?source is the same response shown as text, as a browser's
  // page source shows it.
  await page.route(
    (url) => url.pathname.startsWith('/public-site/'),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/public-site/about' && url.searchParams.has('source')) {
        const answer = await renderPage(backend, '/about');
        return route.fulfill({ status: answer.status, contentType: 'text/plain', body: answer.html });
      }
      if (url.pathname === '/public-site/sitemap.xml') {
        const answer = await sitemap(backend);
        return route.fulfill({ status: answer.status, contentType: 'application/xml', body: answer.body });
      }
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fp-website-address', async ({ page }) => {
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

    // With no address the website names none: no sitemap, robots.txt points
    // at nothing, and a page carries no canonical link.
    expect((await sitemap(backend)).status).toBe(404);
    expect((await robots(backend)).text).toBe('User-agent: *\nAllow: /\n');
    const before = await renderPage(backend, '/about');
    expect(before.status).toBe(200);
    expect(before.html).not.toContain('rel="canonical"');

    await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage'] });
    await mock(page, backend);
    await page.goto('/admin/public-website');

    const main = page.getByRole('main');
    const status = main.locator('#public-site-form');
    const servedOn = status.getByText('The website is served on this installation');
    const address = status.getByLabel('Website address');
    const saveChanges = main.getByRole('button', { name: 'Save changes' });
    await address.waitFor();
    await settle(page);
    await expect(address).toHaveValue('');
    await expect(status).toContainText('for example https://www.example.org.');

    await recordShots(page, '8fp-website-address', async (shot) => {
      await shot('hook', async () => {
        await expect(servedOn).toHaveText(
          'The website is served on this installation’s public website port, not at the address members sign in at. Whoever runs the server points your public address at that port.'
        );
        await page.waitForTimeout(900);
        await centre(page, servedOn);
      });

      await shot('point', async () => {
        await page.waitForTimeout(600);
        await centre(page, address);
      });

      await shot('type', async () => {
        await tap(page, address);
        await address.pressSequentially(TYPED, { delay: 40 });
        await expect(address).toHaveValue(TYPED);
      });

      await shot('refused', async () => {
        await tap(page, saveChanges);
        await expect(main.getByText('These could not be saved')).toBeVisible();
        await expect(status.getByText(REFUSAL)).toBeVisible();
        await centre(page, address);
      });

      await shot(
        'save',
        async () => {
          await tap(page, address);
          await address.press('End');
          for (let i = 0; i < '/home'.length; i += 1) {
            await address.press('Backspace');
            await page.waitForTimeout(120);
          }
          await expect(address).toHaveValue(ADDRESS);
          await tap(page, saveChanges);
          await expect(page.getByText('Saved. The website is published.')).toBeVisible();
        },
        async () => {
          // The page source loads off camera, so the cut lands on it ready.
          await page.goto('/public-site/about?source');
          await page.getByText('<link rel="canonical"').waitFor();
          await page.waitForTimeout(300);
        }
      );

      await shot(
        'canonical',
        async () => {
          await expect(page.locator('body')).toContainText(`<link rel="canonical" href="${ADDRESS}/about">`);
          await page.waitForTimeout(1200);
          // Select the canonical link, as a reader would mark it in the source.
          const line = `<link rel="canonical" href="${ADDRESS}/about">`;
          await page.locator('pre').evaluate((pre, text) => {
            const node = pre.firstChild;
            const start = (node?.nodeValue ?? '').indexOf(text);
            if (!node || start < 0) throw new Error('canonical link not in the source');
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + text.length);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          }, line);
          await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(line);
        },
        async () => {
          await page.goto('/public-site/sitemap.xml');
          await page.getByText(`${ADDRESS}/contact`, { exact: true }).last().waitFor();
          await page.waitForTimeout(300);
        }
      );

      await shot(
        'sitemap',
        async () => {
          for (const path of ['/', '/about', '/events', '/join', '/contact']) {
            await expect(page.getByText(`${ADDRESS}${path}`, { exact: true }).last()).toBeVisible();
          }
          await page.waitForTimeout(800);
          await centre(page, page.getByText(`${ADDRESS}/contact`, { exact: true }).last());
        },
        async () => {
          await page.goto('/admin/public-website');
          await address.waitFor();
          await settle(page);
          await expect(address).toHaveValue(ADDRESS);
          await servedOn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await page.waitForTimeout(300);
        }
      );

      await shot('empty', async () => {
        await page.waitForTimeout(2500);
        // The screencast sends a frame only when the screen changes, so the
        // field is moved on camera, or the cut would be drawn late.
        await centre(page, address);
      });
    });

    // The refused save and the stored one, each the body the screen sent.
    expect(state.sitePuts).toHaveLength(2);
    const [refused, saved] = state.sitePuts;
    expect(refused?.body).toEqual(expect.objectContaining({ public_url: TYPED }));
    expect(refused?.verdict).toEqual({
      ok: false,
      status: 422,
      body: {
        detail: [{ field: 'public_url', message: REFUSAL.slice(0, -1) }],
        code: 'VALIDATION_FAILED',
      },
    });
    expect(saved?.body).toEqual(
      expect.objectContaining({
        enabled: true,
        public_url: ADDRESS,
        show_about: true,
        show_contact: true,
        show_events: true,
        show_join: true,
        show_news: false,
        show_minutes: false,
        show_support: false,
        show_history: false,
        join_form_id: null,
        program_request_form_id: null,
      })
    );
    expect(saved?.verdict).toEqual({ ok: true, stored: { public_url: ADDRESS } });

    // Once saved, robots.txt names the sitemap.
    expect((await robots(backend)).text).toBe(`User-agent: *\nAllow: /\nSitemap: ${ADDRESS}/sitemap.xml\n`);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
