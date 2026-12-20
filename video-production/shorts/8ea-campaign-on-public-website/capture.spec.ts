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
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';

/**
 * Short 8EA — "Put a Campaign on Your Website", on a phone, in Grants &
 * Fundraising › Campaigns.
 *
 * Rescue Equipment Fund is Active and not yet marked for the website. Its
 * Public website dialog opens with every choice off and the figures greyed
 * out; Show this campaign on the public website is ticked, then Show the goal
 * and Show the amount raised, while Show a progress bar stays unticked and
 * Donors stays on Say nothing about donors. Save is asserted to PUT exactly
 * those five choices, and the body is run through the backend's own
 * CampaignUpdate, which must accept it. The card then reads Marked for the
 * public website with the address of the campaign's own page.
 *
 * The visitor's Support page and the campaign's own page are the /support
 * and /support/{slug} handlers' own output, through campaign_pages.py, for
 * the campaign as saved: before the save, off camera, the Support page is
 * asserted to list no campaign and the campaign's address to answer Page not
 * found. The website already has its Support page and List fundraising
 * goals on. No donation link is set, so no Give with button is shown. Every
 * name and number is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const SLUG = 'rescue-equipment-fund';
const STAMP = zoneDay(-60).toISOString();
const START = STAMP.slice(0, 10);

const campaign = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  description: 'New extrication tools and rope rescue gear for Rescue 1.',
  campaignType: 'equipment',
  goalAmount: 40000,
  currentAmount: 12450,
  startDate: START,
  endDate: null as string | null,
  status: 'active',
  publicPageEnabled: false,
  publicShowGoal: false,
  publicShowRaised: false,
  publicShowProgress: false,
  publicDonorDisplay: 'off',
  publicPageUrl: null,
  publicSlug: SLUG,
  heroImageUrl: null,
  thankYouMessage: null,
  allowAnonymous: true,
  minimumDonation: null,
  suggestedAmounts: null,
  isRestricted: false,
  restrictionPurpose: null as string | null,
  active: true,
  createdBy: TEST_USER.id,
  createdAt: STAMP,
  updatedAt: STAMP,
  ...extra,
});

type Campaign = ReturnType<typeof campaign>;

const GEAR = campaign('cmp-gear', 'Station 2 Turnout Gear', {
  description: 'Two new sets of turnout gear for Station 2.',
  goalAmount: 9000,
  currentAmount: 2150,
  publicSlug: 'station-2-turnout-gear',
});

/** The website as saved: published, with Support and List fundraising goals on. */
const SITE = {
  department_name: DEPARTMENT,
  enabled: true,
  theme: 'classic',
  tagline: 'Neighbors serving neighbors',
  welcome_text: 'We answer fire, rescue and medical calls around the clock.',
  about_text: 'An all-volunteer department.',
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
  show_support: true,
  show_history: false,
  show_fundraising: true,
  support_text: 'Every gift stays in Oakville and goes toward the gear our volunteers use.',
  paypal_url: null,
  venmo_url: null,
  zeffy_url: null,
  public_url: 'https://www.oakville-fire.invalid',
};

const CHOSEN = {
  publicPageEnabled: true,
  publicShowGoal: true,
  publicShowRaised: true,
  publicShowProgress: false,
  publicDonorDisplay: 'off',
};

/**
 * campaign_pages.py, started once: it answers as the backend does, one JSON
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
    const script = join(VIDEO_ROOT, 'shorts', '8ea-campaign-on-public-website', 'campaign_pages.py');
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
      this.child.once('exit', (code) => reject(new Error(`campaign_pages.py exited (${code}): ${this.stderr}`)));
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
  rescue: campaign('cmp-rescue', 'Rescue Equipment Fund'),
  puts: [] as { path: string; body: unknown; fields: unknown }[],
  otherWrites: [] as string[],
  stylesheets: 0,
  unmocked: new Set<string>(),
};

/** What the backend's model holds for a campaign, for the page renderer. */
const stored = (c: Campaign) => ({
  name: c.name,
  description: c.description,
  goal_amount: String(c.goalAmount),
  current_amount: String(c.currentAmount),
  status: c.status,
  public_slug: c.publicSlug,
  public_page_enabled: c.publicPageEnabled,
  public_show_goal: c.publicShowGoal,
  public_show_raised: c.publicShowRaised,
  public_show_progress: c.publicShowProgress,
  public_donor_display: c.publicDonorDisplay,
});

const campaignsNow = () => [stored(state.rescue), stored(GEAR)];

async function mock(page: Page, backend: Backend) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants', 'public_info'], module_settings: {} })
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
  await page.route('**/api/v1/grants/public-names/waiting', (route) => json(route, []));
  await page.route('**/api/v1/grants/campaigns**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants\/campaigns/, '');
    const method = req.method();
    if (path === '' && method === 'GET') return json(route, [state.rescue, GEAR]);
    if (path === `/${state.rescue.id}` && method === 'PUT') {
      const body = req.postDataJSON() as Record<string, unknown>;
      const verdict = await backend.ask<{ ok: boolean; fields?: unknown; errors?: string[] }>('validate', body);
      state.puts.push({ path, body, fields: verdict.fields });
      if (!verdict.ok) return json(route, { detail: verdict.errors }, 422);
      state.rescue = { ...state.rescue, ...body } as Campaign;
      return json(route, state.rescue);
    }
    if (method !== 'GET') state.otherWrites.push(`${method} ${path}`);
    return route.fallback();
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
          'support',
          SITE,
          campaignsNow()
        );
        css = rendered.css;
        return route.fulfill({ status: rendered.status, contentType: 'text/html', body: rendered.html });
      }
      const own = /^\/public-site\/support\/([a-z0-9-]+)$/.exec(path);
      if (own) {
        const rendered = await backend.ask<{ status: number; html: string }>(
          'campaign',
          SITE,
          campaignsNow(),
          own[1] ?? ''
        );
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

test('capture 8ea-campaign-on-public-website', async ({ page }) => {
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

    // Before anything is chosen, the website lists no campaign and the
    // campaign's own address is the website's Not Found.
    const before = await backend.ask<{ html: string }>('support', SITE, campaignsNow());
    expect(before.html).not.toContain('What we are raising for');
    const ownBefore = await backend.ask<{ status: number }>('campaign', SITE, campaignsNow(), SLUG);
    expect(ownBefore.status).toBe(404);

    await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
    await mock(page, backend);
    await page.goto('/grants/campaigns');
    await settle(page);

    const main = page.getByRole('main');
    const card = main
      .locator('div.card')
      .filter({ has: page.getByRole('heading', { name: state.rescue.name, exact: true }) });
    const open = card.getByRole('button', { name: `Public website for ${state.rescue.name}` });
    await open.waitFor();
    const dialog = page.getByRole('dialog');
    const mark = dialog.getByRole('checkbox', { name: 'Show this campaign on the public website' });
    const goal = dialog.getByRole('checkbox', { name: 'Show the goal' });
    const raised = dialog.getByRole('checkbox', { name: 'Show the amount raised' });
    const bar = dialog.getByRole('checkbox', { name: 'Show a progress bar' });
    const nothing = dialog.getByRole('radio', { name: 'Say nothing about donors' });

    await recordShots(page, '8ea-campaign-on-public-website', async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(900);
        await centre(page, open);
        await expect(card.getByText('Marked for the public website')).toHaveCount(0);
        await page.waitForTimeout(900);
        await tap(page, open);
        await expect(dialog.getByRole('heading', { name: `${state.rescue.name} on the public website` })).toBeVisible();
      });

      await shot('mark', async () => {
        await expect(mark).not.toBeChecked();
        await expect(goal).toBeDisabled();
        await page.waitForTimeout(1200);
        await tap(page, mark);
        await expect(mark).toBeChecked();
        await expect(goal).toBeEnabled();
      });

      await shot('figures', async () => {
        for (const box of [goal, raised, bar]) await expect(box).not.toBeChecked();
        await centre(page, dialog.getByText('Figures the public may see', { exact: true }));
        await page.waitForTimeout(1500);
        await tap(page, goal);
        await expect(goal).toBeChecked();
        await page.waitForTimeout(500);
        await tap(page, raised);
        await expect(raised).toBeChecked();
        await centre(page, bar);
        await expect(bar).not.toBeChecked();
      });

      await shot('save', async () => {
        await centre(page, nothing);
        await expect(nothing).toBeChecked();
        await page.waitForTimeout(1500);
        await tap(page, dialog.getByRole('button', { name: 'Save', exact: true }));
        await expect(page.getByText('Campaign is marked for the public website')).toBeVisible();
        await expect(dialog).toHaveCount(0);
      });

      await shot('card', async () => {
        const badge = card.getByText('Marked for the public website', { exact: true });
        await badge.waitFor();
        await centre(page, badge);
        await expect(card.getByText(`/support/${SLUG}`, { exact: true })).toBeVisible();
      });

      await shot('support', async () => {
        await page.goto('/public-site/support');
        const goals = page.getByRole('heading', { name: 'What we are raising for' });
        await goals.waitFor();
        await expect(page.getByRole('link', { name: 'Support us' })).toHaveAttribute('aria-current', 'page');
        await page.waitForTimeout(1200);
        await centre(page, goals);
        await expect(page.getByText('raised of $40,000')).toBeVisible();
        await expect(page.getByText(/% of the goal/)).toHaveCount(0);
        await expect(page.getByRole('link', { name: GEAR.name })).toHaveCount(0);
        await expect(page.getByText(/Give with/)).toHaveCount(0);
        await page.waitForTimeout(1200);
        await centre(page, page.getByRole('link', { name: `More about ${state.rescue.name}` }));
      });

      await shot('own', async () => {
        // tap() reads the page after its click, so the link is followed here
        // instead of by the click itself.
        const link = page.getByRole('link', { name: state.rescue.name, exact: true });
        const href = await link.getAttribute('href');
        expect(href).toBe(`/public-site/support/${SLUG}`);
        await link.evaluate((a) => a.addEventListener('click', (event) => event.preventDefault()));
        await tap(page, link);
        await page.goto(href ?? '');
        await expect(page.getByRole('heading', { level: 1, name: state.rescue.name })).toBeVisible();
        await expect(page.getByText('raised of $40,000')).toBeVisible();
        await page.waitForTimeout(1500);
        await centre(page, page.getByRole('link', { name: 'All the ways to support us' }));
        expect(state.stylesheets).toBeGreaterThan(0);
      });
    });

    expect(state.puts).toEqual([
      {
        path: '/cmp-rescue',
        body: CHOSEN,
        fields: {
          public_page_enabled: true,
          public_show_goal: true,
          public_show_raised: true,
          public_show_progress: false,
          public_donor_display: 'off',
        },
      },
    ]);
    expect(state.otherWrites).toEqual([]);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
