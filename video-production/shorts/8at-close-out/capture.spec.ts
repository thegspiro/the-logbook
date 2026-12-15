import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8AT — "Applicants Move When You Close the Event Out".
 *
 * On a phone, as the membership coordinator who is also running tonight's
 * open house. Dana Whitfield sits on the "Attend an Open House" stage, a
 * meeting stage set to auto-advance off a Recruitment event; she has signed in
 * at the door and her drawer still shows the stage in progress. On the
 * event's page, End Event and its confirmation (`POST /events/{id}/end-event`,
 * asserted). Back on the board, the backend has advanced her to the Officer
 * Interview column, and her drawer shows that stage in progress.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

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
  step('step-house', 'Attend an Open House', 2, 'meeting', {
    meeting_type: 'informational',
    linked_event_type: 'recruitment',
    auto_advance: true,
  }),
  step('step-interview', 'Officer Interview', 3, 'manual_approval'),
  step('step-vote', 'Membership Vote', 4, 'manual_approval'),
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

// Set when End Event is posted: the backend advances Dana then.
let ended: string | null = null;

const PEOPLE = [
  { id: 'p-dana', first: 'Dana', last: 'Whitfield', step: 'step-house', days: 6 },
  { id: 'p-marco', first: 'Marco', last: 'Reyes', step: 'step-app', days: 2 },
  { id: 'p-lee', first: 'Jordan', last: 'Lee', step: 'step-interview', days: 11 },
];

const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

const currentStepOf = (p: (typeof PEOPLE)[number]) => (p.id === 'p-dana' && ended ? 'step-interview' : p.step);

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
      progress('step-house', ended ? 'completed' : 'in_progress'),
      progress('step-interview', ended ? 'in_progress' : 'pending'),
      progress('step-vote', 'pending'),
    ],
  };
};

async function mockPipeline(page: Page) {
  await page.route('**/api/v1/prospective-members/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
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

const START = new Date(Date.now() - 60 * 60_000).toISOString();
const END = new Date(Date.now() + 60 * 60_000).toISOString();

const openHouse = () => ({
  id: 'evt-house',
  organization_id: 'org-1',
  title: 'Recruitment Open House',
  description: 'Station tours, apparatus displays and a chat with members about volunteering.',
  event_type: 'recruitment',
  location: 'Station 1 Apparatus Bay',
  start_datetime: START,
  end_datetime: END,
  actual_end_time: ended,
  created_by_id: 'e2e-user-id',
  created_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  requires_rsvp: false,
  max_attendees: null,
  is_mandatory: false,
  is_cancelled: false,
  allowed_rsvp_statuses: ['going', 'not_going'],
  check_in_window_type: 'flexible',
  check_in_minutes_before: 30,
  check_in_minutes_after: 15,
  require_checkout: false,
  attendance_finalized_at: null,
  attendance_finalized_by: null,
  created_at: zoneDay(-14).toISOString(),
  updated_at: START,
});

async function mockOpenHouse(page: Page) {
  await page.route('**/api/v1/events/evt-house/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/events/evt-house', '');
    if (path === '/stats')
      return json(route, {
        event_id: 'evt-house',
        total_rsvps: 0,
        going_count: 0,
        not_going_count: 0,
        maybe_count: 0,
        checked_in_count: 4,
        total_guests: 0,
      });
    if (path === '/end-event' && req.method() === 'POST') {
      ended = new Date().toISOString();
      return json(route, {
        checked_out_count: 4,
        actual_end_time: ended,
        training_credit: false,
        training_records_completed: 0,
        training_approval_pending: false,
        training_attendees_pending: 0,
        training_attendees_uncredited: 0,
        training_uncredited_names: [],
      });
    }
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/events/evt-house',
    (route) => json(route, openHouse())
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8at-close-out', async ({ page }) => {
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
    permissions: [
      ...TEST_USER.permissions,
      'prospective_members.view',
      'prospective_members.manage',
      'events.view',
      'events.manage',
    ],
  });
  await mockPipeline(page);
  await mockOpenHouse(page);
  await page.goto('/prospective-members');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Dana Whitfield' });

  const openDana = async () => {
    const card = seen(page.getByText('Dana Whitfield'));
    await card.waitFor();
    await centre(page, card);
    await page.waitForTimeout(700);
    await tap(page, card);
    await dialog.waitFor();
  };

  await recordShots(page, '8at-close-out', async (shot) => {
    await shot('hook', async () => {
      await openDana();
      const stage = seen(dialog.getByText('Attend an Open House'));
      await stage.waitFor();
      await centre(page, stage);
    });
    await shot('close', async () => {
      await offCamera(async () => {
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await goInApp(page, '/events/evt-house');
      });
      const endEvent = seen(page.getByRole('button', { name: 'End Event' }));
      await endEvent.waitFor();
      await centre(page, endEvent);
      await page.waitForTimeout(900);
      await tap(page, endEvent);
      const confirm = seen(page.getByRole('button', { name: 'End Event Now' }));
      await confirm.waitFor();
      await page.waitForTimeout(900);
      await tap(page, confirm);
      await seen(page.getByText(/Event ended/)).waitFor();
      if (!ended) throw new Error('End Event was not posted');
    });
    await shot('moved', async () => {
      await offCamera(async () => {
        await goInApp(page, '/prospective-members');
      });
      const card = seen(page.getByText('Dana Whitfield'));
      await card.waitFor();
      await centre(page, card);
    });
    await shot('settle', async () => {
      await page.waitForTimeout(600);
      await tap(page, seen(page.getByText('Dana Whitfield')));
      await dialog.waitFor();
      const next = seen(dialog.getByText('Officer Interview'));
      await next.waitFor();
      await centre(page, next);
    });
  });
});
