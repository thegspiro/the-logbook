import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 4 — "Prospective Members
 * Pipeline", third cut: the Follow-up Form stage from both sides, and the
 * applicant's status page naming their next meeting.
 *
 * Pipeline Settings adds a Follow-up Form stage (the POST is asserted to carry
 * the chosen form and auto-advance); the applicant opens their personal link,
 * finds it pre-filled, corrects their phone number and submits (the submission
 * is asserted to carry the new number); the coordinator reads the answers on
 * the Interview page; and the applicant's status page shows "Your next step"
 * with the meeting in the department's zone.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants.
 * The two public pages' links are made-up tokens. Names are invented, emails
 * are at example.com, phone numbers are in the 555-01xx range set aside for
 * fiction, and the meeting's address is a made-up street.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour = 10) => iso(zoned(zoneDay(offset), hour, 0));
const STAMP = at(-200);
const MORNING = zoned(TODAY, 10, 0);

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
const CHIEF_PERMISSIONS = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'settings.view',
  'legal.propose',
  'training.view',
  'training.view_all',
  'compliance.view',
  'scheduling.view',
  'inventory.check_view',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'fundraising.view',
  'audit.view',
  'events.view',
  'apparatus_events.signup',
  'locations.view',
  'forms.view',
  'minutes.view',
  'documents.view',
  'apparatus.view',
  'analytics.view',
  'notifications.view',
  'reports.view',
  'prospective_members.view',
  'prospective_members.view_all',
  'users.create',
  'users.edit',
  'users.delete',
  'users.update_positions',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'members.assign_positions',
  'members.create',
  'positions.create',
  'positions.edit',
  'positions.update',
  'positions.delete',
  'positions.manage_permissions',
  'organization.edit',
  'organization.update_settings',
  'settings.edit',
  'settings.manage',
  'legal.publish',
  'orgchart.manage',
  'security.manage',
  'settings.manage_contact_visibility',
  'training.manage',
  'training.configure',
  'training.view_analytics',
  'compliance.manage',
  'scheduling.manage',
  'scheduling.assign',
  'scheduling.swap',
  'scheduling.report',
  'inventory.check_manage',
  'inventory.manage',
  'inventory.view_medical',
  'inventory.manage_medical',
  'storefront.manage',
  'meetings.manage',
  'elections.manage',
  'fundraising.manage',
  'audit.export',
  'audit.manage',
  'events.create',
  'events.edit',
  'events.delete',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'crr.view_contact',
  'youth_firesetter.manage',
  'events.reopen_attendance',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.manage',
  'forms.manage',
  'minutes.manage',
  'documents.manage',
  'apparatus.create',
  'apparatus.edit',
  'apparatus.delete',
  'apparatus.maintenance',
  'apparatus.manage',
  'apparatus.approve_driver_exception',
  'facilities.create',
  'facilities.edit',
  'facilities.delete',
  'facilities.maintenance',
  'facilities.manage',
  'facilities.view_sensitive',
  'integrations.manage',
  'notifications.manage',
  'suggestions.manage',
  'links.view',
  'links.manage',
  'evaluations.configure',
  'evaluations.manage',
  'evaluations.conduct',
  'evaluations.view_all',
  'evaluations.delete',
  'admin.access',
  'apparatus.manage_nfc_tags',
  'locations.manage_nfc_tags',
];

/** The chief, as GET /auth/me reports them. */
const CHIEF = {
  ...TEST_USER,
  username: 'abrooks',
  email: 'avery.brooks@example.com',
  first_name: 'Avery',
  last_name: 'Brooks',
  rank: 'fire_chief',
  membership_type: 'active',
  permissions: CHIEF_PERMISSIONS,
};

// ── Modules ──────────────────────────────────────────────────────────────────

/** ModuleSettings' defaults with Elections and Grants on, as in 04-chief-01. */
const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: true,
  facilities: true,
  prospective_members: true,
  public_info: true,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: true,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};
const MODULES = {
  enabled_modules: [
    'members',
    'events',
    'documents',
    'roles',
    'settings',
    ...Object.entries(MODULE_SETTINGS)
      .filter(([, on]) => on)
      .map(([key]) => key),
  ],
  module_settings: MODULE_SETTINGS,
  configured: true,
};
// ── The pipeline ────────────────────────────────────────────────────────────

const PIPELINE_ID = 'pipeline-volunteer';
const PIPELINE_NAME = 'Volunteer Firefighter';
const FORM_ID = 'form-applicant-details';
const FORM_NAME = 'Applicant Details Update';
const FORM_TOKEN = 'demo-follow-up-link';
const STATUS_TOKEN = 'demo-status-link';
const NEW_STAGE = 'Applicant Details';

const step = (id: string, name: string, order: number, type: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE_ID,
  name,
  description: null,
  step_type: type,
  action_type: null,
  is_first_step: order === 1,
  is_final_step: false,
  sort_order: order,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const STEPS = [
  step('step-received', 'Application Received', 1, 'manual_approval'),
  step('step-background', 'Background Check', 2, 'manual_approval'),
  step('step-meeting', 'Business Meeting', 3, 'meeting', { linked_event_type: 'business_meeting', auto_advance: true }),
  step('step-interview', 'Officer Interview', 4, 'manual_approval'),
];
const markFinal = () => STEPS.forEach((s, i) => (s.is_final_step = i === STEPS.length - 1));
markFinal();

const MORGAN = { id: 'p-reyes', first: 'Morgan', last: 'Reyes' };
/** A second applicant, a stage earlier, whose status page is shown. */
const JAMIE = { first: 'Jamie', last: 'Ortiz' };
const OLD_PHONE = '(555) 010-0142';
const NEW_PHONE = '(555) 010-0187';

const state = {
  stagePost: null as Record<string, unknown> | null,
  submitted: null as Record<string, unknown> | null,
};

const FIELDS = [
  { id: 'f-phone', label: 'Mobile phone', field_type: 'phone', required: true },
  { id: 'f-address', label: 'Home address', field_type: 'text', required: true },
  { id: 'f-employer', label: 'Employer', field_type: 'text', required: false },
  {
    id: 'f-availability',
    label: 'When are you usually available for calls?',
    field_type: 'select',
    required: true,
    options: [
      { value: 'nights', label: 'Nights and weekends' },
      { value: 'days', label: 'Weekdays' },
      { value: 'any', label: 'Any time' },
    ],
  },
  {
    id: 'f-why',
    label: 'Anything you would like the interview panel to know?',
    field_type: 'textarea',
    required: false,
  },
].map((f, i) => ({ placeholder: null, help_text: null, options: null, sort_order: i, width: 'full', ...f }));

const PREFILLED: Record<string, string> = {
  'f-phone': OLD_PHONE,
  'f-address': '41 Example Lane, Oakville, IL 60000',
  'f-employer': 'Oakville Hardware',
  'f-availability': 'nights',
  'f-why': '',
};

const listItem = (stepId: string) => {
  const current = STEPS.find((s) => s.id === stepId) ?? STEPS[0]!;
  return {
    id: MORGAN.id,
    first_name: MORGAN.first,
    last_name: MORGAN.last,
    email: 'morgan.reyes@example.com',
    phone: state.submitted ? NEW_PHONE : OLD_PHONE,
    status: 'active',
    pipeline_id: PIPELINE_ID,
    pipeline_name: PIPELINE_NAME,
    current_step_id: current.id,
    current_step_name: current.name,
    desired_membership_type: 'probationary',
    created_at: at(-30),
    updated_at: at(-1),
    stage_entered_at: at(-2),
    days_in_stage: 2,
    days_in_pipeline: 30,
    days_since_activity: 1,
    inactivity_alert_level: 'normal',
    inactivity_timeout_days: null,
    target_role_name: 'Probationary Firefighter',
    deactivated_at: null,
    withdrawn_at: null,
    withdrawal_reason: null,
    contact_change_pending: false,
    my_roles: [],
  };
};

function morgan() {
  const current = STEPS.find((s) => s.id === 'step-interview')!;
  return {
    ...listItem('step-interview'),
    organization_id: ORG,
    mobile: null,
    date_of_birth: null,
    address_street: '41 Example Lane',
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: '60000',
    interest_reason: 'Wants to serve the town.',
    referral_source: 'Open house',
    referred_by: null,
    referred_by_name: null,
    notes: null,
    metadata: null,
    form_submission_id: null,
    transferred_user_id: null,
    transferred_at: null,
    target_role_id: 'role-probationary',
    reactivated_at: null,
    deactivated_reason: null,
    current_step: current,
    step_progress: STEPS.map((s, i) => ({
      id: `sp-${s.id}`,
      prospect_id: MORGAN.id,
      step_id: s.id,
      step: s,
      status: s.id === 'step-interview' ? 'in_progress' : i < STEPS.indexOf(current) ? 'completed' : 'pending',
      completed_at: i < STEPS.indexOf(current) ? at(-30 + i * 6) : null,
      completed_by: null,
      notes: null,
      action_result: null,
      created_at: at(-30 + i * 6),
      updated_at: at(-1),
    })),
  };
}

function pipeline() {
  return {
    id: PIPELINE_ID,
    organization_id: ORG,
    name: PIPELINE_NAME,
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
    public_status_enabled: true,
    public_show_future_stages: false,
    report_stage_groups: null,
    created_by: null,
    created_at: STAMP,
    updated_at: STAMP,
    steps: STEPS,
    prospect_count: 18,
  };
}

const ANSWERS = () =>
  FIELDS.map((f) => {
    const value = f.id === 'f-phone' ? NEW_PHONE : (PREFILLED[f.id] ?? '');
    const option = f.options?.find((o) => o.value === value);
    return {
      field_id: f.id,
      label: f.label,
      answer: f.id === 'f-why' ? 'I work nights, so weekend drills suit me best.' : (option?.label ?? value),
      is_sensitive: false,
      withheld: false,
    };
  });

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, CHIEF));

  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected**', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\//, '');
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      return route.fallback();
    }
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/forms?**', (route) =>
    json(route, {
      forms: [
        { id: FORM_ID, name: FORM_NAME, status: 'published', category: 'membership', fields: [] },
        { id: 'form-gear-sizing', name: 'Gear Sizing', status: 'published', category: 'operations', fields: [] },
      ],
      total: 2,
      skip: 0,
      limit: 200,
    })
  );

  // ── The applicant's two public pages (the link's token is the credential) ──
  await page.route(`**/api/public/v1/follow-up-forms/${FORM_TOKEN}**`, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/draft')) return json(route, { draft_saved_at: iso(MORNING) });
    if (path.endsWith('/submit')) {
      state.submitted = req.postDataJSON() as Record<string, unknown>;
      return json(route, { submitted_at: iso(MORNING), message: 'Thank you' });
    }
    return json(route, {
      form_name: FORM_NAME,
      form_description: null,
      organization_name: 'Oakville Fire Department',
      applicant_first_name: MORGAN.first,
      fields: FIELDS,
      values: PREFILLED,
      draft_saved_at: null,
    });
  });
  await page.route(`**/api/public/v1/application-status/${STATUS_TOKEN}`, (route) =>
    json(route, {
      first_name: JAMIE.first,
      last_name: JAMIE.last,
      status: 'active',
      current_stage_name: 'Business Meeting',
      pipeline_name: PIPELINE_NAME,
      total_stages: STEPS.length,
      stage_timeline: [
        { stage_name: 'Application Received', status: 'completed', completed_at: at(-24) },
        { stage_name: 'Background Check', status: 'completed', completed_at: at(-6) },
        { stage_name: 'Business Meeting', status: 'in_progress' },
      ],
      applied_at: at(-30),
      current_stage_action: null,
      can_withdraw: true,
      next_meeting: {
        stage_name: 'Business Meeting',
        title: 'January Business Meeting',
        start_datetime: iso(zoned(zoneDay(26), 19, 0)),
        end_datetime: iso(zoned(zoneDay(26), 21, 0)),
        timezone: ZONE,
        location_name: 'Station 1',
        location_address: '100 Example Street, Oakville, IL 60000',
      },
    })
  );

  // ── Prospective Members ──
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/prospective-members/, '');
    const method = req.method();
    const mPath = `/prospects/${MORGAN.id}`;

    if (path === `/pipelines/${PIPELINE_ID}/steps` && method === 'POST') {
      state.stagePost = req.postDataJSON() as Record<string, unknown>;
      const added = step('step-details', NEW_STAGE, STEPS.length + 1, 'follow_up_form', state.stagePost.config ?? null);
      STEPS.push(added);
      markFinal();
      return json(route, added);
    }
    if (path === `${mPath}/follow-up-forms`) {
      return json(route, [
        {
          id: 'ffr-reyes',
          prospect_id: MORGAN.id,
          step_id: 'step-details',
          step_name: NEW_STAGE,
          form_id: FORM_ID,
          form_name: FORM_NAME,
          status: 'submitted',
          first_sent_at: at(-3),
          last_sent_at: at(-3),
          draft_saved_at: null,
          submitted_at: at(-1, 20),
          reminder_count: 0,
          contact_change_pending: false,
        },
      ]);
    }
    if (path === `${mPath}/interview/follow-up-forms/ffr-reyes/answers`) {
      return json(route, {
        request_id: 'ffr-reyes',
        step_name: NEW_STAGE,
        form_id: FORM_ID,
        form_name: FORM_NAME,
        submitted_at: at(-1, 20),
        answers: ANSWERS(),
      });
    }
    // Morgan's stage is a manual approval, which the server grades as no requirement.
    if (path === `${mPath}/interview-requirement`) return json(route, null);
    if (path === `${mPath}/my-access`) {
      return json(route, {
        roles: [],
        view_all: true,
        can_work: true,
        can_manage: true,
        can_see_full: true,
        can_log_interview: true,
      });
    }
    if (path === mPath) return json(route, morgan());
    if (path === '/prospects')
      return json(route, { items: [listItem('step-interview')], total: 1, limit: 25, offset: 0 });
    if (path === `/pipelines/${PIPELINE_ID}`) return json(route, pipeline());
    if (path === `/pipelines/${PIPELINE_ID}/stats`) {
      return json(route, {
        pipeline_id: PIPELINE_ID,
        total_prospects: 26,
        active_count: 18,
        on_hold_count: 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 2,
        withdrawn_count: 1,
        transferred_count: 5,
        by_step: STEPS.map((s, i) => ({ step_id: s.id, step_name: s.name, count: [7, 5, 4, 2][i] ?? 0 })),
        avg_days_to_transfer: 58,
        conversion_rate: 71.4,
      });
    }
    if (path === '/pipelines') {
      return json(route, [
        {
          id: PIPELINE_ID,
          name: PIPELINE_NAME,
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: false,
          step_count: STEPS.length,
          prospect_count: 18,
          created_at: STAMP,
        },
      ]);
    }
    if (path.endsWith('/recruitment-status')) {
      return json(route, {
        pipeline_id: PIPELINE_ID,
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
        active_count: 18,
      });
    }
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-16-follow-up', async ({ page }) => {
  test.setTimeout(480_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, '/'));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/prospective-members/settings');

  const main = page.getByRole('main');
  const pick = main.getByRole('button').filter({ hasText: PIPELINE_NAME }).first();
  await pick.waitFor({ timeout: 20_000 });
  await settle(page);

  await recordShots(page, '04-chief-16-follow-up', async (shot) => {
    await shot('stage', async () => {
      await tap(page, pick);
      const add = main.getByRole('button', { name: 'Add Stage' });
      await add.waitFor();
      await centre(page, add);
      await page.waitForTimeout(800);
      await tap(page, add);
      const modal = page.getByRole('dialog');
      await modal.getByLabel('Stage Name').waitFor();
      await modal.getByLabel('Stage Name').fill(NEW_STAGE);
      const type = modal.getByRole('button').filter({ hasText: 'Follow-up Form' }).first();
      await centre(page, type);
      await tap(page, type);
      const form = modal.getByLabel('Form', { exact: true });
      await form.waitFor();
      await centre(page, form);
      await form.selectOption(FORM_ID);
      await page.waitForTimeout(1200);
      await centre(page, modal.getByText('Advance the applicant when they submit the form'));
      await page.waitForTimeout(3500);
    });

    await shot('saved', async () => {
      const modal = page.getByRole('dialog');
      await tap(page, modal.getByRole('button', { name: 'Add Stage', exact: true }).last());
      await modal.waitFor({ state: 'hidden' });
      expect(state.stagePost).toMatchObject({
        name: NEW_STAGE,
        step_type: 'follow_up_form',
        config: { follow_up_form_id: FORM_ID, auto_advance: true },
      });
      const row = main.getByText(NEW_STAGE, { exact: true }).last();
      await row.waitFor();
      await centre(page, row);
      await page.waitForTimeout(2500);
    });

    await shot('form', async () => {
      await page.goto(`/application-form/${FORM_TOKEN}`);
      const phone = page.getByLabel(/Mobile phone/);
      await phone.waitFor({ timeout: 15_000 });
      await settle(page);
      await page.waitForTimeout(3000);
      await centre(page, phone);
      await tap(page, phone);
      await phone.fill('');
      await phone.pressSequentially(NEW_PHONE, { delay: 60 });
      await page.waitForTimeout(1500);
    });

    await shot('submit', async () => {
      const submit = page.getByRole('button', { name: 'Submit', exact: true });
      await centre(page, submit);
      await tap(page, submit);
      await page.getByRole('heading', { name: 'Thank you' }).waitFor();
      expect((state.submitted?.data as Record<string, string> | undefined)?.['f-phone']).toBe(NEW_PHONE);
      await page.waitForTimeout(2500);
    });

    await shot('answers', async () => {
      await page.goto(`/prospective-members/${MORGAN.id}/interview`);
      const panel = main.getByRole('heading', { name: 'Follow-up Forms' });
      await panel.waitFor({ timeout: 15_000 });
      await settle(page);
      await page.waitForTimeout(1500);
      await centre(page, panel);
      await page.waitForTimeout(4500);
    });

    await shot('status', async () => {
      await page.goto(`/application-status/${STATUS_TOKEN}`);
      const card = page.getByRole('heading', { name: 'Your next step: Business Meeting' });
      await card.waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, card);
      await page.waitForTimeout(5000);
    });
  });
});
