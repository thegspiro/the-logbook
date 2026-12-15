import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BV — "Tick the Checklist, Then Advance".
 *
 * On a phone, as a membership coordinator: the applicant pipeline, then one
 * applicant's drawer on the Orientation Checklist stage, two of its five items
 * done. The other three are ticked in the drawer and Advance sends them with
 * the move (`completed_items` on `POST /prospects/{id}/advance`, which the
 * capture asserts). Then Pipeline Settings, where the Automatic Transfer to
 * Membership card shows and changes `auto_transfer_on_approval`.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ITEMS = [
  'Station tour',
  'Bylaws and SOGs received',
  'Gear issued and fitted',
  'Radio and pager training',
  'Ride-along with an officer',
];
const DONE_BEFORE = ITEMS.slice(0, 2);

const at = (daysAgo: number) => zoneDay(-daysAgo).toISOString();

const step = (id: string, name: string, sortOrder: number, stepType: string, config: unknown = null) => ({
  id,
  pipeline_id: 'pipeline-1',
  name,
  description: null,
  step_type: stepType,
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 4,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1, 'manual_approval'),
  step('step-check', 'Orientation Checklist', 2, 'checklist', {
    items: ITEMS.map((label) => ({ label })),
    require_all: true,
  }),
  step('step-interview', 'Officer Interview', 3, 'manual_approval'),
  step('step-vote', 'Membership Vote', 4, 'manual_approval'),
];

let pipeline = {
  id: 'pipeline-1',
  organization_id: 'org-1',
  name: 'Volunteer Firefighter',
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  // As the backend serves it: both tracks, defaults filled in.
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'regular' },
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

let advanced: Record<string, unknown> | null = null;

const PEOPLE = [
  { id: 'p-dana', first: 'Dana', last: 'Whitfield', step: 'step-check', days: 6 },
  { id: 'p-marco', first: 'Marco', last: 'Reyes', step: 'step-app', days: 2 },
  { id: 'p-lee', first: 'Jordan', last: 'Lee', step: 'step-interview', days: 11 },
];

const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

const currentStepOf = (p: (typeof PEOPLE)[number]) => (p.id === 'p-dana' && advanced ? 'step-interview' : p.step);

const listItem = (p: (typeof PEOPLE)[number]) => {
  const current = stepOf(currentStepOf(p));
  return {
    id: p.id,
    first_name: p.first,
    last_name: p.last,
    email: `${p.first.toLowerCase()}@example.invalid`,
    phone: null,
    status: 'active',
    pipeline_id: 'pipeline-1',
    pipeline_name: pipeline.name,
    current_step_id: current.id,
    current_step_name: current.name,
    current_step: current,
    desired_membership_type: 'probationary',
    created_at: at(30),
    updated_at: at(1),
    stage_entered_at: at(p.days),
    days_in_stage: p.days,
    days_in_pipeline: 30,
    days_since_activity: 1,
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: null,
    target_role_name: null,
    contact_change_pending: false,
    my_roles: [],
  };
};

const progress = (stepId: string, status: string, result: unknown = null) => ({
  id: `sp-${stepId}`,
  prospect_id: 'p-dana',
  step_id: stepId,
  step: stepOf(stepId),
  status,
  completed_at: status === 'completed' ? at(6) : null,
  completed_by: null,
  notes: null,
  action_result: result,
  created_at: at(stepId === 'step-app' ? 30 : 6),
  updated_at: at(1),
});

const dana = () => {
  const current = stepOf(currentStepOf(PEOPLE[0]!));
  return {
    ...listItem(PEOPLE[0]!),
    current_step: current,
    address_street: null,
    address_city: null,
    address_state: null,
    address_zip: null,
    date_of_birth: null,
    notes: null,
    step_progress: [
      progress('step-app', 'completed'),
      progress('step-check', advanced ? 'completed' : 'in_progress', {
        completed_items: advanced ? ITEMS : DONE_BEFORE,
      }),
      progress('step-interview', advanced ? 'in_progress' : 'pending'),
      progress('step-vote', 'pending'),
    ],
  };
};

async function mockPipeline(page: Page) {
  await page.route('**/api/v1/prospective-members/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    if (path === '/prospects/p-dana/advance' && req.method() === 'POST') {
      advanced = req.postDataJSON() as Record<string, unknown>;
      return json(route, dana());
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
    if (path === '/pipelines/pipeline-1' && req.method() === 'PUT') {
      pipeline = { ...pipeline, ...(req.postDataJSON() as object) };
      return json(route, pipeline);
    }
    if (path === '/pipelines/pipeline-1') return json(route, pipeline);
    if (path === '/pipelines/pipeline-1/recruitment-status')
      // Recruitment open, as RecruitmentStatusResponse reports it: the
      // built-in wording comes back even when nothing was written.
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
      return json(route, {
        pipeline_id: 'pipeline-1',
        total_prospects: 3,
        active_count: 3,
        on_hold_count: 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 0,
        withdrawn_count: 0,
        transferred_count: 0,
        by_step: [],
        avg_days_to_transfer: null,
        conversion_rate: 0,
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
          auto_transfer_on_approval: pipeline.auto_transfer_on_approval,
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bv-checklist-advance', async ({ page }) => {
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
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'prospective_members.view', 'prospective_members.manage'],
  });
  await mockPipeline(page);
  await page.goto('/prospective-members');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Dana Whitfield' });

  await recordShots(page, '8bv-checklist-advance', async (shot) => {
    await shot('hook', async () => {
      const card = seen(page.getByText('Dana Whitfield'));
      await card.waitFor();
      await centre(page, card);
      await page.waitForTimeout(800);
      await tap(page, card);
      await dialog.waitFor();
      const progressLine = seen(dialog.getByText(/2 of 5 items done/));
      await progressLine.waitFor();
      await centre(page, progressLine);
    });
    await shot('tick', async () => {
      for (const label of ITEMS.slice(2)) {
        const box = dialog.getByRole('checkbox', { name: label });
        await tap(page, box);
        await page.waitForTimeout(350);
      }
      await seen(dialog.getByText('5 of 5 items done')).waitFor();
    });
    await shot('advance', async () => {
      const advance = dialog.getByRole('button', { name: 'Advance', exact: true });
      await centre(page, advance);
      await tap(page, advance);
      await seen(page.getByText('Applicant advanced to next stage')).waitFor();
      if (!advanced || JSON.stringify(advanced['completed_items']) !== JSON.stringify(ITEMS))
        throw new Error(`the ticks were not sent with Advance: ${JSON.stringify(advanced)}`);
      const track = seen(dialog.getByText(/2 of 4 stages completed/));
      await track.waitFor();
      await centre(page, track);
      await page.waitForTimeout(600);
    });
    await shot('settings', async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await goInApp(page, '/prospective-members/settings');
      const heading = seen(page.getByText('Automatic Transfer to Membership'));
      await heading.waitFor();
      await centre(page, heading);
      await page.waitForTimeout(800);
      const toggle = page.getByRole('checkbox', {
        name: 'Make applicants members automatically when they complete the final stage',
      });
      await tap(page, toggle);
      await seen(page.getByText('Applicants who finish the final stage will become members automatically')).waitFor();
      if (!pipeline.auto_transfer_on_approval) throw new Error('the automatic transfer setting was not saved');
    });
  });
});
