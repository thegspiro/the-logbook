import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 4 — "Prospective Members
 * Pipeline", first cut: the board, a large intake, the table, one applicant's
 * drawer on a checklist stage, and Pipeline Settings' Automatic Transfer card.
 * On a landscape tablet; the phone-sized cut of the checklist beat is short
 * 8BV, whose fixtures these follow.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants,
 * which include prospective_members.view_all and .manage. The intake is 214
 * active applicants, so the board (KANBAN_PAGE_SIZE, 200) says it is showing
 * 200 of 214; the table pages through them 25 at a time. The Advance POST is
 * asserted to carry every ticked item as `completed_items`, and the settings
 * toggle to PUT `auto_transfer_on_approval: true`.
 *
 * Every applicant's name is generated from invented first and last names, and
 * every email is at example.com.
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

// ── People ──────────────────────────────────────────────────────────────────

// ── The pipeline ────────────────────────────────────────────────────────────

const PIPELINE_ID = 'pipeline-volunteer';
const PIPELINE_NAME = 'Volunteer Firefighter';
const ITEMS = [
  'Station tour',
  'Bylaws and SOGs received',
  'Gear issued and fitted',
  'Radio and pager training',
  'Ride-along with an officer',
];
const DONE_BEFORE = ITEMS.slice(0, 2);

const step = (id: string, name: string, order: number, type: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE_ID,
  name,
  description: null,
  step_type: type,
  action_type: null,
  is_first_step: order === 1,
  is_final_step: order === 5,
  sort_order: order,
  email_template_id: null,
  required: true,
  config,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: STAMP,
  updated_at: STAMP,
});
const STEPS = [
  step('step-received', 'Application Received', 1, 'manual_approval'),
  step('step-background', 'Background Check', 2, 'manual_approval'),
  step('step-orientation', 'Orientation Checklist', 3, 'checklist', {
    items: ITEMS.map((label) => ({ label })),
    require_all: true,
  }),
  step('step-interview', 'Officer Interview', 4, 'manual_approval'),
  step('step-vote', 'Membership Vote', 5, 'manual_approval'),
];
const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;

// ── The intake ──────────────────────────────────────────────────────────────

const FIRST = [
  'Alex',
  'Bailey',
  'Cameron',
  'Devon',
  'Emery',
  'Finley',
  'Harper',
  'Jules',
  'Kendall',
  'Logan',
  'Marlowe',
  'Noel',
  'Oakley',
  'Parker',
  'Reese',
];
const LAST = [
  'Abbott',
  'Barrow',
  'Castillo',
  'Dalton',
  'Easton',
  'Fairfax',
  'Galloway',
  'Hollis',
  'Iverson',
  'Jessup',
  'Kingsley',
  'Lowell',
  'Mercer',
  'Norris',
  'Oyelaran',
];
/** Applicants per stage, in stage order: 214 in all. */
const PER_STAGE = [118, 52, 25, 12, 7];
const TOTAL = PER_STAGE.reduce((sum, n) => sum + n, 0);

interface Applicant {
  id: string;
  first: string;
  last: string;
  step: string;
  daysInStage: number;
  days: number;
}
const DANA: Applicant = {
  id: 'p-whitfield',
  first: 'Dana',
  last: 'Whitfield',
  step: 'step-orientation',
  daysInStage: 6,
  days: 41,
};
const APPLICANTS: Applicant[] = [DANA];
{
  let n = 0;
  PER_STAGE.forEach((count, stage) => {
    const extra = stage === 2 ? count - 1 : count;
    for (let i = 0; i < extra; i += 1, n += 1) {
      const first = FIRST[n % FIRST.length] ?? 'Alex';
      const last = LAST[Math.floor(n / FIRST.length) % LAST.length] ?? 'Abbott';
      const daysInStage = 1 + ((n * 7) % 19);
      APPLICANTS.push({
        id: `p-${n}`,
        first,
        last,
        step: STEPS[stage]?.id ?? 'step-received',
        daysInStage,
        days: daysInStage + stage * 9 + (n % 5),
      });
    }
  });
}
if (APPLICANTS.length !== TOTAL) throw new Error(`intake is ${APPLICANTS.length}, not ${TOTAL}`);
// The board loads the most recent 200; Dana and the later stages must be among them.
APPLICANTS.sort(
  (a, b) => Number(b.id === DANA.id) - Number(a.id === DANA.id) || b.step.localeCompare(a.step) || a.days - b.days
);

const state = {
  advanced: null as Record<string, unknown> | null,
  pipelinePuts: [] as Record<string, unknown>[],
  autoTransfer: false,
};

const emailOf = (a: Applicant) => `${a.first}.${a.last}@example.com`.toLowerCase();
const currentStepOf = (a: Applicant) => (a.id === DANA.id && state.advanced ? 'step-interview' : a.step);

const listItem = (a: Applicant) => {
  const current = stepOf(currentStepOf(a));
  return {
    id: a.id,
    first_name: a.first,
    last_name: a.last,
    email: emailOf(a),
    phone: null,
    status: 'active',
    pipeline_id: PIPELINE_ID,
    pipeline_name: PIPELINE_NAME,
    current_step_id: current.id,
    current_step_name: current.name,
    desired_membership_type: 'probationary',
    created_at: at(-a.days),
    updated_at: at(-1),
    stage_entered_at: at(-a.daysInStage),
    days_in_stage: a.daysInStage,
    days_in_pipeline: a.days,
    days_since_activity: Math.min(a.daysInStage, 3),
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

const progress = (stepId: string, status: string, result: unknown = null, entered = -6) => ({
  id: `sp-${stepId}`,
  prospect_id: DANA.id,
  step_id: stepId,
  step: stepOf(stepId),
  status,
  completed_at: status === 'completed' ? at(entered + 1) : null,
  completed_by: status === 'completed' ? ME : null,
  notes: null,
  action_result: result,
  created_at: at(entered),
  updated_at: at(-1),
});

/** ProspectResponse for Dana's drawer. */
function dana() {
  const current = stepOf(currentStepOf(DANA));
  return {
    ...listItem(DANA),
    organization_id: ORG,
    mobile: null,
    date_of_birth: null,
    address_street: '41 Example Lane',
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: '60000',
    interest_reason: 'Grew up near the station and wants to serve the town.',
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
    step_progress: [
      progress('step-received', 'completed', null, -41),
      progress('step-background', 'completed', null, -20),
      progress('step-orientation', state.advanced ? 'completed' : 'in_progress', {
        completed_items: state.advanced ? ITEMS : DONE_BEFORE,
      }),
      progress('step-interview', state.advanced ? 'in_progress' : 'pending', null, 0),
      progress('step-vote', 'pending', null, 0),
    ],
  };
}

function pipeline() {
  return {
    id: PIPELINE_ID,
    organization_id: ORG,
    name: PIPELINE_NAME,
    description: 'Volunteer firefighter applicants, from application to the membership vote.',
    is_template: false,
    is_default: true,
    is_active: true,
    auto_transfer_on_approval: state.autoTransfer,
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
    created_at: STAMP,
    updated_at: STAMP,
    steps: STEPS,
    prospect_count: TOTAL,
  };
}

const PIPELINE_STATS = {
  pipeline_id: PIPELINE_ID,
  total_prospects: TOTAL + 31,
  active_count: TOTAL,
  on_hold_count: 0,
  inactive_count: 0,
  approved_count: 0,
  rejected_count: 9,
  withdrawn_count: 13,
  transferred_count: 9,
  by_step: STEPS.map((s, i) => ({ step_id: s.id, step_name: s.name, count: PER_STAGE[i] ?? 0 })),
  avg_days_to_transfer: 71,
  conversion_rate: 21,
};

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

  // ── Prospective Members ──
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/prospective-members/, '');
    const method = req.method();
    const dPath = `/prospects/${DANA.id}`;

    if (path === `${dPath}/advance` && method === 'POST') {
      state.advanced = req.postDataJSON() as Record<string, unknown>;
      return json(route, dana());
    }
    if (path === `${dPath}/my-access`) {
      return json(route, {
        roles: [],
        view_all: true,
        can_work: true,
        can_manage: true,
        can_see_full: true,
        can_log_interview: true,
      });
    }
    if (path === dPath) return json(route, dana());
    if (path === '/prospects') {
      const status = url.searchParams.get('status');
      if (status && status !== 'active') return json(route, { items: [], total: 0, limit: 25, offset: 0 });
      const limit = Number(url.searchParams.get('limit') ?? '25');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const items = APPLICANTS.slice(offset, offset + limit).map(listItem);
      return json(route, { items, total: TOTAL, limit, offset });
    }
    if (path === `/pipelines/${PIPELINE_ID}` && method === 'PUT') {
      const sent = req.postDataJSON() as Record<string, unknown>;
      state.pipelinePuts.push(sent);
      if (typeof sent.auto_transfer_on_approval === 'boolean') state.autoTransfer = sent.auto_transfer_on_approval;
      return json(route, pipeline());
    }
    if (path === `/pipelines/${PIPELINE_ID}`) return json(route, pipeline());
    if (path === `/pipelines/${PIPELINE_ID}/stats`) return json(route, PIPELINE_STATS);
    if (path === `/pipelines/${PIPELINE_ID}/recruitment-status`) {
      // Recruitment open, as RecruitmentStatusResponse reports it.
      return json(route, {
        pipeline_id: PIPELINE_ID,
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
        active_count: TOTAL,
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
          auto_transfer_on_approval: state.autoTransfer,
          step_count: STEPS.length,
          prospect_count: TOTAL,
          created_at: STAMP,
        },
      ]);
    }
    return json(route, []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-14-pipeline', async ({ page }) => {
  test.setTimeout(480_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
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
  await page.goto('/prospective-members');

  const main = page.getByRole('main');
  const fullName = (a: Applicant) => `${a.first} ${a.last}`;
  const notice = main.getByText(`Showing 200 of ${TOTAL} applicants.`, { exact: false });
  const dialog = page.getByRole('dialog').filter({ hasText: fullName(DANA) });

  await main.getByText(fullName(DANA)).first().waitFor({ timeout: 20_000 });
  await settle(page);

  await recordShots(page, '04-chief-14-pipeline', async (shot) => {
    await shot('board', async () => {
      for (const s of STEPS)
        await expect(main.getByRole('heading', { name: s.name, exact: true }).first()).toBeVisible();
      await page.waitForTimeout(4000);
    });

    await shot('intake', async () => {
      await centre(page, notice);
      await page.waitForTimeout(4500);
    });

    await shot('table', async () => {
      await tap(page, main.getByRole('button', { name: 'Table', exact: true }));
      const row = main.getByRole('row').filter({ hasText: fullName(DANA) });
      await row.waitFor({ timeout: 15_000 });
      await page.waitForTimeout(2500);
      const next = main.getByRole('button', { name: 'Next page', exact: true });
      await centre(page, next);
      await page.waitForTimeout(1000);
      await tap(page, next);
      await settle(page);
      await page.waitForTimeout(2000);
    });

    await shot('drawer', async () => {
      const kanban = main.getByRole('button', { name: 'Kanban', exact: true });
      await centre(page, kanban);
      await page.waitForTimeout(800);
      await tap(page, kanban);
      await expect(main.getByText(/Page \d+ of \d+/)).toHaveCount(0, { timeout: 10_000 });
      const card = main.getByText(fullName(DANA)).first();
      await card.waitFor({ timeout: 15_000 });
      await centre(page, card);
      await page.waitForTimeout(600);
      await tap(page, card);
      await dialog.waitFor();
      await dialog.getByText(/2 of 5 items done/).waitFor();
      await page.waitForTimeout(3500);
    });

    await shot('checklist', async () => {
      const line = dialog.getByText(/2 of 5 items done/);
      await centre(page, line);
      await page.waitForTimeout(1500);
      for (const label of ITEMS.slice(2)) {
        await tap(page, dialog.getByRole('checkbox', { name: label }));
        await page.waitForTimeout(400);
      }
      await dialog.getByText('5 of 5 items done').waitFor();
      await page.waitForTimeout(800);
    });

    await shot('advance', async () => {
      const advance = dialog.getByRole('button', { name: 'Advance', exact: true });
      await centre(page, advance);
      await tap(page, advance);
      await page.getByText('Applicant advanced to next stage').first().waitFor();
      expect(state.advanced).toMatchObject({ completed_items: ITEMS });
      const track = dialog.getByText(/3 of 5 stages completed/);
      await track.waitFor();
      await centre(page, track);
      await page.waitForTimeout(2500);
    });

    await shot('settings', async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.goto('/prospective-members/settings');
      const pick = main.getByRole('button').filter({ hasText: 'Volunteer Firefighter' }).first();
      await pick.waitFor({ timeout: 15_000 });
      await settle(page);
      await page.waitForTimeout(1200);
      await tap(page, pick);
      const heading = main.getByText('Automatic Transfer to Membership');
      await heading.waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, heading);
      await page.waitForTimeout(2500);
      await tap(
        page,
        main.getByRole('checkbox', { name: 'Make applicants members automatically when they complete the final stage' })
      );
      await page.getByText('Applicants who finish the final stage will become members automatically').first().waitFor();
      expect(state.pipelinePuts.at(-1)).toMatchObject({ auto_transfer_on_approval: true });
      await page.waitForTimeout(2500);
    });
  });
});
