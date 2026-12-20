import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EV — "Find the Requests You Decide", on a phone.
 *
 * Signed in as a Captain who decides session waiver requests by holding a
 * position chosen under Who decides (training.view only), `GET
 * /training/waivers/requests/attention` answers `{ decides: true, pending: 3 }`,
 * so `trainingNavItems` adds Waiver Requests, with the count, to the Training
 * section strip every Training page draws (TrainingPageHeader). My Training
 * shows it; tapping it opens /attendance-waivers (AttendanceWaiverQueuePage):
 * "Waiting for a decision (3)" and below it "Decided and closed". Each list
 * loads 50 at a time (`QUEUE_PAGE`); the decided list here holds 62, so
 * "Show more decided requests" is asserted to ask for `state=decided`,
 * `skip=50`, `limit=50` and to load the last 12.
 *
 * Signed in as a training officer (training.manage), Training Administration
 * › Records › Waiver Requests (`?page=records&tab=waiver-requests`) renders the
 * same queue, embedded.
 *
 * Nothing is written: every non-GET is recorded and the capture asserts there
 * are none. Every GET the signIn fixtures' catch-all answers with `{}` is
 * recorded and fails the capture. Every name is invented.
 */

const CAPTAIN = {
  ...TEST_USER,
  id: 'u-captain-hale',
  username: 'mhale',
  email: 'mhale@example.com',
  first_name: 'Morgan',
  last_name: 'Hale',
  permissions: ['events.view', 'training.view'],
};
const OFFICER = {
  ...TEST_USER,
  id: 'u-training-officer',
  username: 'dwhitfield',
  email: 'dwhitfield@example.com',
  first_name: 'Dana',
  last_name: 'Whitfield',
  permissions: ['events.view', 'training.view', 'training.manage'],
};

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const BASE = '/api/v1/training/waivers/requests';

const MEMBERS = [
  'Riley Okafor',
  'Jordan Reyes',
  'Casey Nguyen',
  'Taylor Brooks',
  'Avery Lindqvist',
  'Sam Delgado',
  'Quinn Mercer',
  'Jamie Castillo',
  'Rowan Pike',
  'Devon Ashby',
  'Harper Sato',
  'Logan Whitcombe',
  'Emery Valdez',
];
const SESSIONS = [
  'Ladder Operations Drill',
  'Hose Lay Practice',
  'Pump Operations',
  'Vehicle Extrication',
  'Search and Rescue Drill',
  'SCBA Confidence Course',
];
const CATEGORIES = ['Work', 'Family', 'Other'];
const DECIDERS = ['Morgan Hale', 'Dana Whitfield'];
const STATUSES = ['approved', 'approved', 'denied', 'approved', 'withdrawn'];

function request(i: number, status: string, sessionOffset: number, askedOffset: number) {
  const day = zoneDay(sessionOffset);
  const start = zoned(day, 19, 0);
  const member = MEMBERS[i % MEMBERS.length] ?? 'Riley Okafor';
  const decided = status === 'approved' || status === 'denied';
  const decider = decided ? (DECIDERS[i % DECIDERS.length] ?? null) : null;
  return {
    id: `req-${status === 'pending' ? 'p' : 'd'}-${i + 1}`,
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: `evt-${i + 1}`,
    event_title: SESSIONS[i % SESSIONS.length] ?? 'Company Drill',
    event_start: iso(start),
    session_date: dayKey(day),
    user_id: `u-member-${i % MEMBERS.length}`,
    member_name: member,
    series_batch_id: null,
    category: CATEGORIES[i % CATEGORIES.length] ?? null,
    reason: 'Working that evening.',
    status,
    submitted_at: iso(zoned(zoneDay(askedOffset), 8 + (i % 10), (i * 7) % 60)),
    decided_at: decided ? iso(zoned(zoneDay(askedOffset + 1), 9, 0)) : null,
    decided_by: decider ? `u-${decider.split(' ')[0]?.toLowerCase() ?? 'officer'}` : null,
    decided_by_name: decider,
    chief_override: false,
    // The backend's: a pending request closes undecided seven days after its session.
    expires_at: status === 'pending' ? iso(new Date(start.getTime() + 7 * 86_400_000)) : null,
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: false,
    can_confirm: false,
    can_respond: false,
    can_request_info: status === 'pending',
    can_decide: status === 'pending',
    can_override: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

// Newest first, as `list_for_decider` orders them.
const PENDING = [request(0, 'pending', 4, 0), request(1, 'pending', 6, -1), request(2, 'pending', 9, -1)];
const DECIDED = Array.from({ length: 62 }, (_, i) =>
  request(i + 3, STATUSES[i % STATUSES.length] ?? 'approved', -2 - i * 2, -4 - i * 2)
);

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: false,
  show_pipeline_progress: false,
  show_requirement_details: false,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: false,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 31,
    total_hours: 88,
    completed_courses: 31,
    year_to_date_courses: 31,
    year_to_date_hours: 88,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 3, avg_compliance: 100 },
  certifications: [],
});

const state = {
  user: CAPTAIN as typeof CAPTAIN | typeof OFFICER,
  pages: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, state.user));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: iso(NOW),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '92%', context: '23 of 25 members current', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      if (method === 'GET' && sub === 'attention') return json(route, { decides: true, pending: PENDING.length });
      if (method === 'GET' && sub === 'mine') return json(route, []);
      if (method === 'GET' && sub === '') {
        const which = url.searchParams.get('state');
        const status = url.searchParams.get('status');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        state.pages.push(`${which ?? `status=${status}`} ${skip} ${limit}`);
        const all = which === 'decided' ? DECIDED : PENDING;
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ev-finding-the-requests-you-decide', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: CAPTAIN.permissions });
  await mock(page);
  await page.goto('/training/my-training');

  const main = page.getByRole('main');
  const strip = main.getByRole('navigation', { name: 'Training sections' });
  const tab = strip.getByRole('link', { name: /^Waiver Requests/ });
  const waiting = main.getByRole('heading', { name: `Waiting for a decision (${PENDING.length})` });
  const decided = main.getByRole('heading', { name: 'Decided and closed' });
  const more = main.getByRole('button', { name: 'Show more decided requests' });
  const decidedRows = main.getByRole('region', { name: 'Decided and closed' }).getByRole('link');
  await tab.waitFor();
  await settle(page);

  await recordShots(page, '8ev-finding-the-requests-you-decide', async (shot) => {
    await shot('hook', async () => {
      await expect(tab).toHaveAccessibleName(new RegExp(`^Waiver Requests\\s*, ${PENDING.length} waiting on you$`));
      await expect(tab).toHaveAttribute('href', '/attendance-waivers');
      await page.waitForTimeout(900);
      await tab.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }));
      await page.waitForTimeout(1500);
    });

    await shot('who', async () => {
      await expect(tab.getByText(String(PENDING.length), { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('open', async () => {
      await tap(page, tab);
      await waiting.waitFor();
      await expect(page).toHaveURL(/\/attendance-waivers$/);
      await expect(main.getByRole('heading', { name: 'Attendance waiver requests' })).toBeVisible();
      const rows = main.getByRole('region', { name: /^Waiting for a decision/ }).getByRole('link');
      await expect(rows).toHaveCount(PENDING.length);
      await expect(rows.first()).toContainText('Riley Okafor');
      await expect(rows.first()).toHaveAttribute('href', `/attendance-waivers/${PENDING[0]?.id ?? ''}`);
      await settle(page);
      await centre(page, waiting);
      await page.waitForTimeout(1500);
    });

    await shot('decided', async () => {
      await centre(page, decided);
      await expect(decidedRows).toHaveCount(50);
      await expect(decidedRows.first()).toContainText(/decided by (Morgan Hale|Dana Whitfield)/);
      await page.waitForTimeout(1800);
    });

    await shot(
      'more',
      async () => {
        await centre(page, more);
        await page.waitForTimeout(700);
        await tap(page, more);
        await expect(decidedRows).toHaveCount(DECIDED.length);
        await expect(more).toHaveCount(0);
        // The first page may be asked twice (the dev server's StrictMode runs the
        // load effect twice); the next page is asked for once, from 50.
        const decidedPages = state.pages.filter((p) => p.startsWith('decided'));
        expect(new Set(decidedPages)).toEqual(new Set(['decided 0 50', 'decided 50 50']));
        expect(decidedPages.filter((p) => p === 'decided 50 50')).toHaveLength(1);
        await centre(page, decidedRows.nth(52));
        await page.waitForTimeout(1200);
      },
      async () => {
        state.user = OFFICER;
        await page.goto('/training/admin?page=records&tab=waiver-requests');
        await waiting.waitFor();
        await settle(page);
      }
    );

    await shot('admin', async () => {
      await expect(main.getByRole('tab', { name: /^Records/ })).toHaveAttribute('aria-selected', 'true');
      await expect(main.getByRole('tab', { name: /^Waiver Requests/ })).toHaveAttribute('aria-selected', 'true');
      await expect(main.getByRole('heading', { name: 'Attendance waiver requests' })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Training Administration' })).toBeVisible();
      await page.waitForTimeout(2200);
      await centre(page, waiting);
      await page.waitForTimeout(1200);
    });
  });

  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
