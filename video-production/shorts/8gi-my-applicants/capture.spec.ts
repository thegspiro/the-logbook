import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  bottomMost,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GI — "An Applicant of Your Own", on a phone (handbook 15, "Case
 * Managers and Interviewers").
 *
 * First the membership coordinator (the fixture user, with
 * prospective_members.manage and view_all) opens Owen Marsh on the pipeline
 * and, under **Assigned**, makes the trustee Dana Whitfield his case manager.
 * The capture asserts the one `POST /prospects/{id}/assignments` carries
 * `{user_id, role: "case_manager"}`.
 *
 * Then the phone is Dana's. She holds no recruitment permission. The menu
 * offers **My Applicants** because `GET /my-applicants` names an applicant
 * (useHasAssignedApplicants); the page lists Owen with the Case manager badge
 * and Nadia Ferris with Interviewer. What each may do is the backend's
 * `ProspectAccess`, run by access.py rather than copied: on Owen the action
 * row is Interview, Back, Withdraw, Skip and Advance, with no Hold or Reject,
 * and the Assigned section lists without the assign form. **Withdraw** then
 * **Confirm Withdraw** is asserted to send exactly
 * `POST /prospects/{id}/status` with `{status: "withdrawn"}`, the one status
 * set_prospect_status lets a case manager set. On Nadia, as interviewer, the
 * Interview page offers **New Interview** and lists only her own interviews
 * (none yet), as list_interviews filters them.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const PIPELINE = '7c1e4b2a-5d3f-4a8e-9b6c-0f2d1e3a4b5c';
const OWEN = '2a9f6c1d-8e4b-4f7a-b3c5-6d0e9a1f2b3c';
const NADIA = '5e3b8d2f-1a6c-4e9b-8d7a-3c2f0b1e4d6a';
const DANA = '9b4e2c7a-3f1d-4a6e-8c5b-2d7f0e1a9c3b';
const DANA_NAME = 'Dana Whitfield';
const POSITION = 'Trustee';
const NOW = zoned(zoneDay(0), 10, 0);
const at = (daysAgo: number, hour = 10) => zoned(zoneDay(-daysAgo), hour, 0).toISOString();

const step = (id: string, name: string, sortOrder: number, stepType: string) => ({
  id,
  pipeline_id: PIPELINE,
  name,
  description: null,
  step_type: stepType,
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 4,
  sort_order: sortOrder,
  email_template_id: null,
  required: false,
  config: null,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1, 'manual_approval'),
  step('step-background', 'Background Check', 2, 'manual_approval'),
  step('step-interview', 'Board Interview', 3, 'manual_approval'),
  step('step-vote', 'Membership Vote', 4, 'manual_approval'),
];
const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

const pipeline = {
  id: PIPELINE,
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

type Role = 'case_manager' | 'interviewer';
const PEOPLE = [
  { id: OWEN, first: 'Owen', last: 'Marsh', step: 'step-background', days: 6, created: 20 },
  { id: NADIA, first: 'Nadia', last: 'Ferris', step: 'step-interview', days: 3, created: 30 },
  {
    id: '8d1c5a3e-6b2f-4e7d-9a4c-1f3b2e0d5c7a',
    first: 'Theo',
    last: 'Lindgren',
    step: 'step-app',
    days: 2,
    created: 4,
  },
];
const person = (id: string) => PEOPLE.find((p) => p.id === id)!;

interface Access {
  roles: string[];
  view_all: boolean;
  can_work: boolean;
  can_manage: boolean;
  can_see_full: boolean;
  can_log_interview: boolean;
  interviewer_title: string | null;
}

/** access.py: what each viewer may do, from the backend's ProspectAccess. */
function access(): Record<'coordinator' | 'case_manager' | 'interviewer', Access> {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gi-my-applicants', 'access.py');
  const run = spawnSync(python, ['-I', script, POSITION], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`access.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<'coordinator' | 'case_manager' | 'interviewer', Access>;
}

const state = {
  viewer: 'officer' as 'officer' | 'trustee',
  owenAssigned: false,
  owenStatus: 'active' as 'active' | 'withdrawn',
  assignPosts: [] as unknown[],
  statusPosts: [] as unknown[],
  writes: [] as string[],
  defaulted: new Set<string>(),
  unmocked: new Set<string>(),
};

const statusOf = (id: string) => (id === OWEN ? state.owenStatus : 'active');

const listItem = (id: string, roles: Role[] = []) => {
  const p = person(id);
  const current = stepOf(p.step);
  const withdrawn = statusOf(id) === 'withdrawn';
  return {
    id: p.id,
    first_name: p.first,
    last_name: p.last,
    email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@example.com`,
    phone: null,
    status: statusOf(id),
    pipeline_id: PIPELINE,
    pipeline_name: pipeline.name,
    current_step_id: current.id,
    current_step_name: current.name,
    current_step: current,
    desired_membership_type: 'probationary',
    created_at: at(p.created),
    updated_at: at(1),
    stage_entered_at: at(p.days),
    days_in_stage: p.days,
    days_in_pipeline: p.created,
    days_since_activity: 1,
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: null,
    target_role_name: null,
    contact_change_pending: false,
    deactivated_at: null,
    withdrawn_at: withdrawn ? NOW.toISOString() : null,
    withdrawal_reason: null,
    my_roles: roles,
  };
};

const progress = (prospectId: string, stepId: string, status: string) => ({
  id: `sp-${prospectId.slice(0, 4)}-${stepId}`,
  prospect_id: prospectId,
  step_id: stepId,
  step: stepOf(stepId),
  status,
  completed_at: status === 'completed' ? at(person(prospectId).days) : null,
  completed_by: null,
  notes: null,
  action_result: null,
  created_at: at(person(prospectId).created),
  updated_at: at(1),
});

/** ProspectResponse: every stage before the current one completed. */
const detail = (id: string) => {
  const current = stepOf(person(id).step).sort_order;
  return {
    ...listItem(id),
    address_street: null,
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: null,
    date_of_birth: null,
    notes: null,
    step_progress: STEPS.map((s) =>
      progress(id, s.id, s.sort_order < current ? 'completed' : s.sort_order === current ? 'in_progress' : 'pending')
    ),
  };
};

const owenAssignment = () => ({
  id: 'a1f3c5e7-2b4d-4f6a-8c9e-0d1b3a5c7e9f',
  prospect_id: OWEN,
  user_id: DANA,
  user_name: DANA_NAME,
  role: 'case_manager',
  assigned_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  created_at: NOW.toISOString(),
});
const nadiaAssignment = {
  id: 'c7e9a1b3-4d5f-4a7c-9e1b-3f5d7a9c1e3b',
  prospect_id: NADIA,
  user_id: DANA,
  user_name: DANA_NAME,
  role: 'interviewer',
  assigned_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  created_at: at(10),
};

const MEMBERS = [
  {
    id: TEST_USER.id,
    first_name: TEST_USER.first_name,
    last_name: TEST_USER.last_name,
    username: TEST_USER.username,
    status: 'active',
    email: TEST_USER.email,
  },
  {
    id: DANA,
    first_name: 'Dana',
    last_name: 'Whitfield',
    username: 'dwhitfield',
    status: 'active',
    email: 'dana.whitfield@example.com',
  },
  {
    id: 'e2b4d6f8-1a3c-4e5a-9b7d-2f4a6c8e0b1d',
    first_name: 'Marcus',
    last_name: 'Bell',
    username: 'mbell',
    status: 'active',
    email: 'marcus.bell@example.com',
  },
];

/** The trustee: no prospective_members permission of any kind. */
const TRUSTEE_PERMISSIONS = ['events.view', 'training.view', 'documents.view'];

function me() {
  if (state.viewer === 'officer') {
    return {
      ...TEST_USER,
      permissions: [...TEST_USER.permissions, 'prospective_members.view_all'],
    };
  }
  return {
    ...TEST_USER,
    id: DANA,
    username: 'dwhitfield',
    email: 'dana.whitfield@example.com',
    first_name: 'Dana',
    last_name: 'Whitfield',
    permissions: TRUSTEE_PERMISSIONS,
  };
}

async function mock(page: Page, granted: ReturnType<typeof access>) {
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['members', 'events', 'prospective_members'],
      module_settings: { prospective_members: true },
    })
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
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
  // The trustee's dashboard: no finance, fundraising or community figures to
  // show, and the default pulse layout.
  await page.route('**/api/v1/dashboard/widgets**', (route) =>
    json(route, { period: 'month', period_label: 'This month', finance: null, fundraising: null, community: null })
  );
  await page.route('**/api/v1/dashboard/pulse-layout', (route) =>
    json(route, {
      layout: { period: null, cards: [] },
      personal: false,
      organization_default: false,
      personal_layout: null,
    })
  );
  // The assignment picker's roster.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
  await page.route('**/api/v1/prospective-members/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    const method = req.method();
    const officer = state.viewer === 'officer';
    if (method !== 'GET') state.writes.push(`${method} ${path}`);

    if (path === '/my-applicants') {
      if (officer) return json(route, []);
      return json(route, [listItem(OWEN, ['case_manager']), listItem(NADIA, ['interviewer'])]);
    }

    const byId = /^\/prospects\/([0-9a-f-]{36})(\/.*)?$/.exec(path);
    if (byId) {
      const id = byId[1]!;
      const sub = byId[2] ?? '';
      // The trustee is assigned to Owen and Nadia only; anyone else answers
      // 404, as require_prospect_access does.
      if (!officer && id !== OWEN && id !== NADIA) return json(route, { detail: 'Prospect not found' }, 404);
      const mine = officer ? granted.coordinator : id === OWEN ? granted.case_manager : granted.interviewer;

      if (sub === '/assignments' && method === 'POST') {
        state.assignPosts.push(req.postDataJSON());
        state.owenAssigned = true;
        return json(route, owenAssignment(), 201);
      }
      if (sub === '/assignments') {
        if (id === OWEN) return json(route, state.owenAssigned ? [owenAssignment()] : []);
        if (id === NADIA) return json(route, [nadiaAssignment]);
        return json(route, []);
      }
      if (sub === '/status' && method === 'POST') {
        state.statusPosts.push(req.postDataJSON());
        state.owenStatus = 'withdrawn';
        return json(route, detail(id));
      }
      if (sub === '/my-access') return json(route, mine);
      if (sub === '/interview-requirement') return json(route, null);
      if (sub === '') return json(route, detail(id));
    }

    if (path === '/prospects') {
      if (!officer) return json(route, { detail: 'Permission denied' }, 403);
      const status = url.searchParams.get('status') ?? 'active';
      const items = status === 'active' ? PEOPLE.map((p) => listItem(p.id)) : [];
      return json(route, { items, total: items.length, limit: 25, offset: 0 });
    }
    if (path === `/pipelines/${PIPELINE}`) return json(route, pipeline);
    if (path === `/pipelines/${PIPELINE}/recruitment-status`)
      return json(route, {
        pipeline_id: PIPELINE,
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
    if (path === `/pipelines/${PIPELINE}/stats`)
      return json(route, {
        pipeline_id: PIPELINE,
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
          id: PIPELINE,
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
    if (path === '/my-sign-offs') return json(route, []);
    // Lists nobody on these records has: linked events, documents, interviews,
    // follow-up forms, activity.
    if (method !== 'GET') return json(route, { detail: `unexpected ${method} ${path}` }, 405);
    state.defaulted.add(path);
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gi-my-applicants', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const granted = access();
  // What the backend says, before anything is filmed on it.
  expect(granted.case_manager).toEqual(
    expect.objectContaining({ view_all: false, can_work: true, can_manage: false, can_see_full: true })
  );
  expect(granted.interviewer).toEqual(
    expect.objectContaining({ can_work: false, can_manage: false, can_see_full: false, can_log_interview: true })
  );

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'prospective_members.view_all'] });
  await mock(page, granted);
  await page.goto('/prospective-members');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'Applicant details' });
  const assigned = dialog.getByRole('heading', { name: 'Assigned', exact: true });
  const menu = page.getByRole('navigation', { name: 'Side navigation' });
  const card = (name: string) => main.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) });
  const owenCard = card('Owen Marsh');
  const nadiaCard = card('Nadia Ferris');
  const advance = dialog.getByRole('button', { name: 'Advance', exact: true });
  const withdraw = dialog.getByRole('button', { name: 'Withdraw', exact: true });

  const owen = seen(page.getByText('Owen Marsh'));
  await owen.waitFor();

  await recordShots(page, '8gi-my-applicants', async (shot) => {
    await shot(
      'assign',
      async () => {
        await centre(page, owen);
        await tap(page, owen);
        await dialog.waitFor();
        await expect(dialog.getByText('Nobody is assigned to this applicant.')).toBeVisible();
        await centre(page, assigned);
        await choose(page, dialog.locator('#assignment-member'), DANA);
        await expect(dialog.locator('#assignment-role')).toHaveValue('case_manager');
        await tap(page, dialog.getByRole('button', { name: 'Assign', exact: true }));
        await expect.poll(() => state.assignPosts.length).toBe(1);
        expect(state.assignPosts[0]).toEqual({ user_id: DANA, role: 'case_manager' });
        await expect(page.getByText(`${DANA_NAME} assigned as case manager`)).toBeVisible();
        await expect(dialog.getByRole('listitem').filter({ hasText: DANA_NAME })).toContainText('Case manager');
      },
      async () => {
        // The phone is Dana's from here.
        state.viewer = 'trustee';
        await page.goto('/dashboard');
        await settle(page);
      }
    );

    await shot('menu', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await menu.waitFor();
      const entry = menuEntry(menu, { name: 'My Applicants', exact: true });
      await centre(page, entry);
      await page.waitForTimeout(300);
      await tap(page, entry);
      await page.waitForURL('**/prospective-members/my-applicants');
      await expect(main.getByRole('heading', { name: 'My Applicants', exact: true })).toBeVisible();
      await owenCard.waitFor();
    });

    await shot('list', async () => {
      await expect(owenCard.getByRole('list', { name: 'Your roles' })).toHaveText('Case manager');
      await expect(nadiaCard.getByRole('list', { name: 'Your roles' })).toHaveText('Interviewer');
      await expect(owenCard).toContainText('Background Check');
      await expect(nadiaCard).toContainText('Board Interview');
      await centre(page, nadiaCard);
      await page.waitForTimeout(1500);
    });

    await shot('work', async () => {
      await centre(page, owenCard);
      await tap(page, owenCard.getByRole('button', { name: 'Open', exact: true }));
      await dialog.waitFor();
      await expect(advance).toBeVisible();
      await expect(withdraw).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Skip', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Interview', exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      const documents = dialog.getByRole('heading', { name: 'Documents', exact: true });
      await centre(page, documents);
      await expect(dialog.getByRole('button', { name: 'Upload', exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('withheld', async () => {
      for (const absent of ['Hold', 'Reject', 'Convert', 'Assign']) {
        await expect(dialog.getByRole('button', { name: absent, exact: true })).toHaveCount(0);
      }
      await expect(dialog.locator('#assignment-member')).toHaveCount(0);
      await centre(page, assigned);
      await expect(dialog.getByRole('listitem').filter({ hasText: DANA_NAME })).toContainText('Case manager');
      await page.waitForTimeout(1500);
    });

    await shot(
      'withdraw',
      async () => {
        await tap(page, withdraw);
        const prompt = dialog.getByText('Withdraw this application?', { exact: false });
        await expect(prompt).toBeVisible();
        await page.waitForTimeout(500);
        await tap(page, dialog.getByRole('button', { name: 'Confirm Withdraw', exact: true }));
        await expect.poll(() => state.statusPosts.length).toBe(1);
        expect(state.statusPosts[0]).toEqual({ status: 'withdrawn' });
        await expect(page.getByText("Owen's application withdrawn")).toBeVisible();
        const notice = dialog.getByText('Application Withdrawn', { exact: true });
        await expect(notice).toBeVisible();
        await centre(page, notice);
      },
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Close detail panel' }));
        await expect(dialog).toHaveCount(0);
      }
    );

    await shot('interviewer', async () => {
      await tap(page, nadiaCard.getByRole('link', { name: 'Interview' }));
      await page.waitForURL(`**/prospective-members/${NADIA}/interview`);
      await expect(main.getByRole('heading', { name: 'Interview: Nadia Ferris' })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Interview Records (0)' })).toBeVisible();
      const start = main.getByRole('button', { name: 'New Interview' });
      await page.waitForTimeout(500);
      await tap(page, start);
      const form = main.getByRole('heading', { name: 'Submit Interview Feedback' });
      await centre(page, form);
      await expect(main.getByPlaceholder('e.g., Membership Coordinator, Chief, President')).toHaveValue('Trustee');
    });
  });

  // Exactly the two writes the short shows.
  expect(state.writes).toEqual([`POST /prospects/${OWEN}/assignments`, `POST /prospects/${OWEN}/status`]);
  expect([...state.unmocked]).toEqual([]);
  console.log('defaulted to []:', [...state.defaulted].join(', '));
});
