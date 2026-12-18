import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8X — "An Applicant Can't Read Their Own File".
 *
 * The script opens on B-roll of a paper membership file; there is none, so
 * the short opens on the prospective-members board instead.
 *
 * On a phone, as membership coordinator Jamie Ortiz, who came in through this
 * pipeline and was converted to membership. The mock answers as the backend
 * does for a caller whose own prospect record exists
 * (app/api/prospect_privacy.py):
 *
 * - `GET /prospects` and `GET /pipelines/{id}/stats` leave Jamie's record out,
 *   so the board holds three other applicants and Converted counts six, not
 *   seven;
 * - every `/prospects/{prospect_id}/...` route for Jamie's own id answers 404
 *   `{"detail": "Prospect not found", "code": "LB-API-404"}`, the body
 *   main.py's handler writes for a plain HTTPException — not 403.
 *
 * Dana Whitfield's card opens her drawer as usual. Jamie's own file is then
 * opened by the only by-id page the app has, the interview view that
 * assignment emails link to (`/prospective-members/{id}/interview`), and the
 * capture asserts the page shows the app's own error state for that 404 and
 * nothing about the record. No date of birth appears anywhere. Every name is
 * invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const OWN_ID = 'p-jamie';
const COORDINATOR = {
  ...TEST_USER,
  id: 'u-jortiz',
  username: 'jortiz',
  email: 'jortiz@example.org',
  first_name: 'Jamie',
  last_name: 'Ortiz',
};
const PERMISSIONS = [
  ...TEST_USER.permissions,
  'prospective_members.view',
  'prospective_members.view_all',
  'prospective_members.manage',
];

const at = (daysAgo: number) => zoneDay(-daysAgo).toISOString();

const step = (id: string, name: string, sortOrder: number) => ({
  id,
  pipeline_id: 'pipeline-1',
  name,
  description: null,
  step_type: 'manual_approval',
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 4,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config: null,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1),
  step('step-refs', 'Reference Checks', 2),
  step('step-interview', 'Officer Interview', 3),
  step('step-vote', 'Membership Vote', 4),
];

const pipeline = {
  id: 'pipeline-1',
  organization_id: 'org-1',
  name: 'Volunteer Firefighter',
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: {
      member_class: 'administrative',
      member_status: 'regular',
    },
  },
  public_status_enabled: false,
  public_show_future_stages: false,
  report_stage_groups: null,
  created_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  steps: STEPS,
  prospect_count: 3,
};

// Jamie's own record is not among them: the list leaves it out.
const PEOPLE = [
  {
    id: 'p-dana',
    first: 'Dana',
    last: 'Whitfield',
    step: 'step-interview',
    days: 4,
  },
  { id: 'p-marco', first: 'Marco', last: 'Reyes', step: 'step-app', days: 2 },
  {
    id: 'p-priya',
    first: 'Priya',
    last: 'Nandakumar',
    step: 'step-refs',
    days: 9,
  },
];

const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

const listItem = (p: (typeof PEOPLE)[number]) => {
  const current = stepOf(p.step);
  return {
    id: p.id,
    first_name: p.first,
    last_name: p.last,
    email: `${p.first.toLowerCase()}@example.net`,
    phone: null,
    status: 'active',
    pipeline_id: 'pipeline-1',
    pipeline_name: pipeline.name,
    current_step_id: current.id,
    current_step_name: current.name,
    current_step: current,
    desired_membership_type: 'probationary',
    created_at: at(40),
    updated_at: at(1),
    stage_entered_at: at(p.days),
    days_in_stage: p.days,
    days_in_pipeline: 40,
    days_since_activity: 1,
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: null,
    target_role_name: null,
    contact_change_pending: false,
    my_roles: [],
  };
};

const progress = (stepId: string, status: string) => ({
  id: `sp-${stepId}`,
  prospect_id: 'p-dana',
  step_id: stepId,
  step: stepOf(stepId),
  status,
  completed_at: status === 'completed' ? at(4) : null,
  completed_by: null,
  notes: null,
  action_result: null,
  created_at: at(40),
  updated_at: at(1),
});

const dana = () => ({
  ...listItem(PEOPLE[0]!),
  address_street: null,
  address_city: null,
  address_state: null,
  address_zip: null,
  date_of_birth: null,
  notes: null,
  step_progress: [
    progress('step-app', 'completed'),
    progress('step-refs', 'completed'),
    progress('step-interview', 'in_progress'),
    progress('step-vote', 'pending'),
  ],
});

const NOT_FOUND = { detail: 'Prospect not found', code: 'LB-API-404' };

const ownRequests: string[] = [];

async function mockPipeline(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...COORDINATOR, permissions: PERMISSIONS }));
  await page.route('**/api/v1/prospective-members/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    // The router-wide guard: any route carrying the caller's own prospect id.
    if (path === `/prospects/${OWN_ID}` || path.startsWith(`/prospects/${OWN_ID}/`)) {
      ownRequests.push(`${req.method()} ${path}`);
      return json(route, NOT_FOUND, 404);
    }
    if (path === '/prospects/p-dana/my-access')
      return json(route, {
        roles: [],
        view_all: true,
        can_work: true,
        can_manage: true,
        can_see_full: true,
        can_log_interview: true,
      });
    if (path === '/prospects/p-dana') return json(route, dana());
    if (path === '/prospects') {
      const status = url.searchParams.get('status') ?? 'active';
      const items = status === 'active' ? PEOPLE.map(listItem) : [];
      return json(route, { items, total: items.length, limit: 25, offset: 0 });
    }
    if (path === '/pipelines/pipeline-1') return json(route, pipeline);
    if (path === '/pipelines/pipeline-1/recruitment-status')
      return json(route, {
        pipeline_id: 'pipeline-1',
        paused: false,
        mode: 'hold',
        freeze_applicants: false,
        message: null,
        effective_message:
          'We are not processing new applications right now. You can still apply: we will keep your application on file and contact you when recruitment re-opens.',
        paused_at: null,
        reopens_at: null,
        retention_days: null,
        held_new_count: 0,
        held_in_progress_count: 0,
        active_count: 3,
      });
    if (path === '/pipelines/pipeline-1/stats')
      // As the backend counts for Jamie: their own converted record is left
      // out, so Converted reads 6 where another coordinator sees 7.
      return json(route, {
        pipeline_id: 'pipeline-1',
        total_prospects: 9,
        active_count: 3,
        on_hold_count: 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 0,
        withdrawn_count: 0,
        transferred_count: 6,
        by_step: STEPS.map((s) => ({
          stage_id: s.id,
          stage_name: s.name,
          count: PEOPLE.filter((p) => p.step === s.id).length,
        })),
        avg_days_to_transfer: 74,
        conversion_rate: 66.7,
      });
    if (path === '/pipelines')
      return json(route, [
        {
          id: 'pipeline-1',
          name: pipeline.name,
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: false,
          step_count: 4,
          prospect_count: 3,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    return json(route, []);
  });
}

async function goInApp(page: Page, path: string) {
  // An in-app navigation, as a link would make; page.goto reloads the app
  // and flashes its loading screen.
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8x-own-file', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockPipeline(page);
  await page.goto('/prospective-members');

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const main = page.getByRole('main');
  const danaCard = seen(main.getByText('Dana Whitfield'));
  await danaCard.waitFor();
  await settle(page);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Dana Whitfield' });
  const totalActive = seen(main.getByText('Total Active'));

  await recordShots(page, '8x-own-file', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
    });
    await shot('board', async () => {
      // The table lists every open applicant down the screen; the kanban's
      // columns run off its side on a phone.
      await tap(page, seen(main.getByRole('button', { name: 'Table', exact: true })));
      await seen(main.getByText('Priya Nandakumar')).waitFor();
      await page.waitForTimeout(600);
      for (const name of ['Marco Reyes', 'Priya Nandakumar']) {
        await centre(page, seen(main.getByText(name)));
        await page.waitForTimeout(1300);
      }
      await centre(page, danaCard);
      await expect(main.getByText('Jamie Ortiz')).toHaveCount(0);
    });
    await shot('other', async () => {
      await tap(page, danaCard);
      await dialog.waitFor();
      await seen(dialog.getByText('Officer Interview')).waitFor();
      await settle(page);
    });
    await shot('own', async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await goInApp(page, `/prospective-members/${OWN_ID}/interview`);
      const alert = main.getByRole('alert').filter({ hasText: 'Prospect not found' });
      await alert.waitFor();
      await expect(alert).toHaveText('Prospect not found (Error code: LB-API-404)');
      await expect(main.getByText(/Interview:/)).toHaveCount(0);
      if (!ownRequests.includes(`GET /prospects/${OWN_ID}`))
        throw new Error(`the own record was not requested: ${JSON.stringify(ownRequests)}`);
      await centre(page, alert);
    });
    await shot('everywhere', async () => {
      await goInApp(page, '/prospective-members');
      await totalActive.waitFor();
      await centre(page, totalActive);
      await seen(main.getByText('Converted', { exact: true })).waitFor();
    });
    await shot('match', async () => {
      for (const name of ['Dana Whitfield', 'Marco Reyes', 'Priya Nandakumar']) {
        await centre(page, seen(main.getByText(name)));
        await page.waitForTimeout(2500);
      }
    });
  });
});
