import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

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
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GK — "Reading an Applicant's Follow-up Answers", on a phone (handbook
 * 15, "Reading the answers", with "Reminders" just above it).
 *
 * The viewer holds exactly the seeded Membership Coordinator position's
 * grants, which carry prospective_members.manage and view_all but not
 * sensitive_answers.view (no seeded position does). Rosa Delgado's drawer
 * lists two follow-up forms: Applicant Details Confirmation, submitted on the
 * Confirm Your Details stage, and Gear Sizing, the stage she is on, still
 * Sent with two of three reminders gone. The drawer's Interview button opens
 * her Interview page, whose Follow-up Forms panel lists the submitted form,
 * its stage and when it was submitted, then each answer.
 *
 * The answers are not copied: answers.py runs the backend's own
 * `_follow_up_answers` (and through it FollowUpFormService.submitted_answers
 * and display_answer) over the form's fields and stored values, for that
 * position with no interviewer assignment. So the order, the option labels,
 * "Signed", the blank and the withheld sensitive answer are the backend's.
 *
 * Nothing on screen writes; the capture asserts that no write was sent and
 * that no GET fell through to the fixtures' `{}` catch-all. Every name is
 * invented; the email is at example.com and the phone in 555-01xx.
 */

const PIPELINE = '4b7e1c9a-2d5f-4e8b-a3c6-9f0d2e1b7a4c';
const ROSA = '6a2d8f1c-4e3b-4c7a-9d5e-2b1f0c3a4d5e';
const DETAILS_REQUEST = '3f1c9a2e-7b4d-4e6a-9c8b-1d2e3f4a5b6c';
const GEAR_REQUEST = '8e5b2d7f-1c3a-4f9e-b6d2-4a7c0e3f1b9d';
const DETAILS_FORM = 'c2a9e4f1-6b3d-4a8c-9e7f-5d1b3c2a0e6f';
const GEAR_FORM = 'a7d3f9b2-5e1c-4b6a-8f4d-2c9e7a1b3d5f';
const NOW = zoned(zoneDay(0), 10, 0);
const at = (daysAgo: number, hour = 10, minute = 0) => zoned(zoneDay(-daysAgo), hour, minute).toISOString();

const step = (id: string, name: string, sortOrder: number, stepType: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE,
  name,
  description: null,
  step_type: stepType,
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 5,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1, 'manual_approval'),
  step('step-details', 'Confirm Your Details', 2, 'follow_up_form', {
    follow_up_form_id: DETAILS_FORM,
    auto_advance: true,
  }),
  step('step-gear', 'Gear Sizing', 3, 'follow_up_form', { follow_up_form_id: GEAR_FORM, auto_advance: true }),
  step('step-interview', 'Board Interview', 4, 'manual_approval'),
  step('step-vote', 'Membership Vote', 5, 'manual_approval'),
];
const CURRENT = STEPS[2]!;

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
  prospect_count: 1,
};

// Applied 30 days ago; submitted the details form 20 days ago, which moved
// her onto Gear Sizing; its link went the same evening and the two reminders
// followed seven days apart, each soon after 09:00.
const SUBMITTED = at(20, 19, 40);
const GEAR_SENT = at(20, 19, 41);
const LAST_REMINDER = at(6, 9, 4);

const listItem = () => ({
  id: ROSA,
  first_name: 'Rosa',
  last_name: 'Delgado',
  email: 'rosa.delgado@example.com',
  phone: '(555) 010-0163',
  status: 'active',
  pipeline_id: PIPELINE,
  pipeline_name: pipeline.name,
  current_step_id: CURRENT.id,
  current_step_name: CURRENT.name,
  current_step: CURRENT,
  desired_membership_type: 'probationary',
  created_at: at(30),
  updated_at: at(6),
  stage_entered_at: SUBMITTED,
  days_in_stage: 20,
  days_in_pipeline: 30,
  days_since_activity: 6,
  inactivity_alert_level: 'normal',
  inactivity_timeout_days: null,
  target_role_name: null,
  contact_change_pending: false,
  deactivated_at: null,
  withdrawn_at: null,
  withdrawal_reason: null,
  my_roles: [],
});

const detail = () => ({
  ...listItem(),
  mobile: null,
  address_street: null,
  address_city: 'Oakville',
  address_state: 'IL',
  address_zip: null,
  date_of_birth: null,
  notes: null,
  step_progress: STEPS.map((s) => ({
    id: `sp-${s.id}`,
    prospect_id: ROSA,
    step_id: s.id,
    step: s,
    status: s.sort_order < CURRENT.sort_order ? 'completed' : s.id === CURRENT.id ? 'in_progress' : 'pending',
    completed_at: s.sort_order < CURRENT.sort_order ? (s.id === 'step-details' ? SUBMITTED : at(28)) : null,
    completed_by: null,
    notes: null,
    action_result: null,
    created_at: at(30),
    updated_at: at(6),
  })),
});

/** FollowUpFormRequestResponse, as list_for_prospect orders them: by when each was made. */
const REQUESTS = [
  {
    id: DETAILS_REQUEST,
    prospect_id: ROSA,
    step_id: 'step-details',
    step_name: 'Confirm Your Details',
    form_id: DETAILS_FORM,
    form_name: 'Applicant Details Confirmation',
    status: 'submitted',
    first_sent_at: at(27, 14, 12),
    last_sent_at: at(27, 14, 12),
    draft_saved_at: at(21, 20, 5),
    submitted_at: SUBMITTED,
    submission_id: '0d4f7a2c-9b1e-4c3a-8e6d-7f2b5a1c9e3d',
    reminder_count: 0,
    last_reminder_at: null,
    changes: [],
    contact_changed: false,
    contact_change_reviewed_at: null,
    contact_change_reviewed_by_name: null,
  },
  {
    id: GEAR_REQUEST,
    prospect_id: ROSA,
    step_id: 'step-gear',
    step_name: 'Gear Sizing',
    form_id: GEAR_FORM,
    form_name: 'Gear Sizing',
    status: 'sent',
    first_sent_at: GEAR_SENT,
    last_sent_at: GEAR_SENT,
    draft_saved_at: null,
    submitted_at: null,
    submission_id: null,
    reminder_count: 2,
    last_reminder_at: LAST_REMINDER,
    changes: [],
    contact_changed: false,
    contact_change_reviewed_at: null,
    contact_change_reviewed_by_name: null,
  },
];

const option = (value: string, label: string) => ({ value, label });
/** The Applicant Details Confirmation form's fields, in the order the Forms module sorts them. */
const FIELDS = [
  { id: 'f-first', label: 'First name', field_type: 'text' },
  { id: 'f-last', label: 'Last name', field_type: 'text' },
  { id: 'f-email', label: 'Email', field_type: 'email' },
  { id: 'f-mobile', label: 'Mobile phone', field_type: 'phone' },
  {
    id: 'f-station',
    label: 'Which station is closest to you?',
    field_type: 'radio',
    options: [option('st1', 'Station 1, Main Street'), option('st2', 'Station 2, Ridge Road')],
  },
  {
    id: 'f-respond',
    label: 'When can you usually respond?',
    field_type: 'checkbox',
    options: [option('weekdays', 'Weekdays'), option('nights', 'Nights'), option('weekends', 'Weekends')],
  },
  {
    id: 'f-medical',
    label: 'Any medical condition the department should know about?',
    field_type: 'textarea',
    is_sensitive: true,
  },
  { id: 'f-panel', label: 'Anything else the interview panel should know?', field_type: 'textarea' },
  { id: 'f-signature', label: 'Signature', field_type: 'signature' },
].map((f, i) => ({ options: null, is_sensitive: false, ...f, sort_order: i }));

/** What FormSubmission holds: HTML-escaped values, choices by value, the signature as image data. */
const STORED: Record<string, string> = {
  'f-first': 'Rosa',
  'f-last': 'Delgado',
  'f-email': 'rosa.delgado@example.com',
  'f-mobile': '(555) 010-0163',
  'f-station': 'st2',
  'f-respond': 'nights,weekends',
  'f-medical': 'None.',
  'f-panel': '',
  'f-signature': 'data:image/png;base64,iVBORw0KGgo=',
};

interface Answer {
  field_id: string;
  label: string;
  answer: string | null;
  is_sensitive: boolean;
  withheld: boolean;
}

/** answers.py: the coordinator's answers and grants, from the backend's own code. */
function backend(): { permissions: string[]; answers: Answer[] } {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gk-follow-up-answers', 'answers.py');
  // Reversed, so the backend's own sort is what puts them in order.
  const input = JSON.stringify({
    request_id: DETAILS_REQUEST,
    prospect_id: ROSA,
    form_id: DETAILS_FORM,
    form_name: 'Applicant Details Confirmation',
    step_name: 'Confirm Your Details',
    submitted_at: SUBMITTED,
    fields: [...FIELDS].reverse(),
    values: STORED,
  });
  const run = spawnSync(python, ['-I', script], { input, encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`answers.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as { permissions: string[]; answers: Answer[] };
}

const state = {
  writes: [] as string[],
  defaulted: new Set<string>(),
  unmocked: new Set<string>(),
};

async function mock(page: Page, permissions: string[], answers: Answer[]) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      username: 'jcarver',
      email: 'jamie.carver@example.com',
      first_name: 'Jamie',
      last_name: 'Carver',
      permissions,
    })
  );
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
  // The drawer's Assigned picker reads the roster.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) =>
      json(route, [
        {
          id: TEST_USER.id,
          first_name: 'Jamie',
          last_name: 'Carver',
          username: 'jcarver',
          status: 'active',
          email: 'jamie.carver@example.com',
        },
      ])
  );
  await page.route('**/api/v1/prospective-members/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    const method = req.method();
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      return json(route, { detail: `unexpected ${method} ${path}` }, 405);
    }

    const rosa = `/prospects/${ROSA}`;
    if (path === `${rosa}/follow-up-forms`) return json(route, REQUESTS);
    if (path === `${rosa}/interview/follow-up-forms/${DETAILS_REQUEST}/answers`)
      return json(route, {
        request_id: DETAILS_REQUEST,
        step_name: 'Confirm Your Details',
        form_id: DETAILS_FORM,
        form_name: 'Applicant Details Confirmation',
        submitted_at: SUBMITTED,
        answers,
      });
    if (path === `${rosa}/my-access`)
      return json(route, {
        roles: [],
        view_all: true,
        can_work: true,
        can_manage: true,
        can_see_full: true,
        can_log_interview: true,
        interviewer_title: 'Membership Coordinator',
      });
    if (path === `${rosa}/interview-requirement`) return json(route, null);
    if (path === rosa) return json(route, detail());
    if (path === '/prospects') {
      const status = url.searchParams.get('status') ?? 'active';
      const items = status === 'active' ? [listItem()] : [];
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
        effective_message: null,
        paused_at: null,
        reopens_at: null,
        retention_days: null,
        held_new_count: 0,
        held_in_progress_count: 0,
        active_count: 1,
      });
    if (path === `/pipelines/${PIPELINE}/stats`)
      return json(route, {
        pipeline_id: PIPELINE,
        total_prospects: 1,
        active_count: 1,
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
          step_count: STEPS.length,
          prospect_count: 1,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    if (path === '/my-applicants' || path === '/my-sign-offs') return json(route, []);
    // Lists Rosa has nothing in: linked events, documents, interviews,
    // assignments, activity.
    state.defaulted.add(path);
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gk-follow-up-answers', async ({ page }) => {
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

  const { permissions, answers } = backend();
  // What the backend says, before anything is filmed on it.
  expect(permissions).toContain('prospective_members.manage');
  expect(permissions).not.toContain('sensitive_answers.view');
  expect(answers.map((a) => [a.label, a.answer, a.withheld])).toEqual([
    ['First name', 'Rosa', false],
    ['Last name', 'Delgado', false],
    ['Email', 'rosa.delgado@example.com', false],
    ['Mobile phone', '(555) 010-0163', false],
    ['Which station is closest to you?', 'Station 2, Ridge Road', false],
    ['When can you usually respond?', 'Nights, Weekends', false],
    ['Any medical condition the department should know about?', null, true],
    ['Anything else the interview panel should know?', '', false],
    ['Signature', 'Signed', false],
  ]);

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions });
  await mock(page, permissions, answers);
  await page.goto('/prospective-members');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog', { name: 'Applicant details' });
  const sectionHeading = dialog.getByRole('heading', { name: 'Follow-up Forms', exact: true });
  const formRow = (name: string) => dialog.getByRole('listitem').filter({ hasText: name });
  const details = formRow('Applicant Details Confirmation');
  const gear = formRow('Gear Sizing');
  const panel = main.locator('section[aria-labelledby="follow-up-answers-heading"]');
  const answer = (label: string) => panel.locator('dl > div').filter({ hasText: label });

  const rosa = seen(page.getByText('Rosa Delgado'));
  await rosa.waitFor();

  await recordShots(page, '8gk-follow-up-answers', async (shot) => {
    await shot('drawer', async () => {
      await centre(page, rosa);
      await tap(page, rosa);
      await dialog.waitFor();
      await sectionHeading.waitFor();
      await centre(page, sectionHeading);
      await expect(details).toContainText('Stage: Confirm Your Details');
      await expect(details).toContainText('Submitted');
      await expect(details.getByRole('button')).toHaveCount(0);
      await page.waitForTimeout(1500);
    });

    await shot('reminders', async () => {
      await centre(page, gear);
      await expect(gear).toContainText('Stage: Gear Sizing');
      await expect(gear.locator('.badge')).toHaveText('Sent');
      await expect(gear).toContainText(/Reminders\s*2 of 3, last /);
      await expect(gear.getByRole('button', { name: 'Resend' })).toBeVisible();
      await page.waitForTimeout(2000);
    });

    await shot('panel', async () => {
      await tap(page, dialog.getByTitle('Open interview view'));
      await page.waitForURL(`**/prospective-members/${ROSA}/interview`);
      await expect(main.getByRole('heading', { name: 'Interview: Rosa Delgado' })).toBeVisible();
      await panel.waitFor();
      await centre(page, panel.getByRole('heading', { name: 'Follow-up Forms' }));
      await expect(panel).toContainText('Applicant Details Confirmation');
      await expect(panel).toContainText(/Stage: Confirm Your Details · Submitted /);
      // Only the submitted form: Gear Sizing has no answers yet.
      await expect(panel).not.toContainText('Gear Sizing');
      await page.waitForTimeout(1500);
    });

    await shot('answers', async () => {
      await expect(panel.locator('dt')).toContainText(answers.map((a) => a.label));
      await centre(page, answer('Which station is closest to you?'));
      await expect(answer('Which station is closest to you?').locator('dd')).toHaveText('Station 2, Ridge Road');
      await expect(answer('When can you usually respond?').locator('dd')).toHaveText('Nights, Weekends');
      await page.waitForTimeout(2000);
    });

    await shot('withheld', async () => {
      const medical = answer('Any medical condition the department should know about?');
      await centre(page, medical);
      await expect(medical.locator('dt')).toContainText('Sensitive');
      await expect(medical.locator('dd')).toHaveText('Withheld: you do not have permission to view sensitive answers');
      await page.waitForTimeout(2500);
    });

    await shot('blank', async () => {
      const blank = answer('Anything else the interview panel should know?');
      await centre(page, blank);
      await expect(blank.locator('dd')).toHaveText('(no answer)');
      await page.waitForTimeout(1500);
      const signature = answer('Signature');
      await centre(page, signature);
      await expect(signature.locator('dd')).toHaveText('Signed');
      await page.waitForTimeout(1500);
    });
  });

  // Reading the answers writes nothing.
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
  console.log('defaulted to []:', [...state.defaulted].join(', '));
});
