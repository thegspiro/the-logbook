import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 4 — "Prospective Members
 * Pipeline", second cut: the decisions the pipeline makes for you. A bulk
 * advance that names the two applicants it skipped and why; a meeting stage
 * that refuses an applicant whose event has not been finalized; the Sign-offs
 * page; a Membership Vote stage refusing an applicant the membership voted
 * down; and Convert to Member with its password choice.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants.
 * Every refusal is the backend's own text (MembershipPipelineService's
 * stage gates and _ELECTION_BLOCK_REASON), served as a 400 the way the
 * endpoints raise it. The bulk-advance POST is asserted to name the twelve
 * selected applicants, the sign-off to sign as the chief, and the transfer to
 * ask for the welcome email.
 *
 * Every applicant's name is invented, and every email is at example.com.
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
const ITEMS = [
  'Station tour',
  'Bylaws and SOGs received',
  'Gear issued and fitted',
  'Radio and pager training',
  'Ride-along with an officer',
];
const MEETING_EVENT = 'December Business Meeting';
const ELECTION_TITLE = 'Membership Vote — December';
const STAGE_COUNT = 6;

const step = (id: string, name: string, order: number, type: string, config: unknown = null) => ({
  id,
  pipeline_id: PIPELINE_ID,
  name,
  description: null,
  step_type: type,
  action_type: null,
  is_first_step: order === 1,
  is_final_step: order === STAGE_COUNT,
  sort_order: order,
  email_template_id: null,
  required: true,
  config,
  approver_labels: type === 'multi_approval' ? { chief: 'Fire Chief' } : undefined,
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
  step('step-meeting', 'Business Meeting', 4, 'meeting', {
    linked_event_type: 'business_meeting',
    auto_advance: true,
  }),
  step('step-vote', 'Membership Vote', 5, 'election_vote'),
  step('step-signoff', "Chief's Sign-off", 6, 'multi_approval', { required_approvers: ['chief'] }),
];
const stepOf = (id: string) => STEPS.find((s) => s.id === id) ?? STEPS[0]!;
const indexOf = (id: string) => STEPS.findIndex((s) => s.id === id);

// ── The applicants ──────────────────────────────────────────────────────────

const FIRST = ['Alex', 'Bailey', 'Cameron', 'Devon', 'Emery', 'Finley', 'Harper', 'Jules', 'Kendall', 'Logan'];
const LAST = ['Abbott', 'Barrow', 'Castillo', 'Dalton', 'Easton', 'Fairfax', 'Galloway', 'Hollis', 'Iverson'];

interface Applicant {
  id: string;
  first: string;
  last: string;
  step: string;
  ticks: number;
  daysInStage: number;
  days: number;
}
const person = (id: string, first: string, last: string, stepId: string, ticks = 0, daysInStage = 4): Applicant => ({
  id,
  first,
  last,
  step: stepId,
  ticks,
  daysInStage,
  days: 20 + indexOf(stepId) * 11 + daysInStage,
});

/** The two the bulk advance skips: their checklists are short of five. */
const ROWAN = person('p-pike', 'Rowan', 'Pike', 'step-orientation', 3, 9);
const SASHA = person('p-bell', 'Sasha', 'Bell', 'step-orientation', 4, 7);
/** Checked in at the business meeting, which nobody has finalized. */
const JORDAN = person('p-ellis', 'Jordan', 'Ellis', 'step-meeting', 0, 2);
/** Voted down by the membership. */
const CASEY = person('p-morrow', 'Casey', 'Morrow', 'step-vote', 0, 5);
/** Elected, and waiting on the chief's signature. */
const TAYLOR = person('p-brandt', 'Taylor', 'Brandt', 'step-signoff', 0, 3);

/** Applicants per stage besides the named ones, in stage order. */
const OTHERS = [14, 9, 10, 5, 2, 0];
const APPLICANTS: Applicant[] = [];
{
  let n = 0;
  OTHERS.forEach((count, stage) => {
    for (let i = 0; i < count; i += 1, n += 1) {
      const id = STEPS[stage]?.id ?? 'step-received';
      APPLICANTS.push(
        person(
          `p-${n}`,
          FIRST[n % FIRST.length] ?? 'Alex',
          LAST[Math.floor(n / FIRST.length) % LAST.length] ?? 'Abbott',
          id,
          id === 'step-orientation' ? ITEMS.length : 0,
          1 + ((n * 7) % 12)
        )
      );
    }
  });
}
APPLICANTS.push(ROWAN, SASHA, JORDAN, CASEY, TAYLOR);
const TOTAL = APPLICANTS.length;
const byId = new Map(APPLICANTS.map((a) => [a.id, a]));
const fullName = (a: Applicant) => `${a.first} ${a.last}`;
const emailOf = (a: Applicant) => `${a.first}.${a.last}@example.com`.toLowerCase();
/** The twelve on the checklist stage, top of the column first, as the board draws them. */
const ORIENTATION = APPLICANTS.filter((a) => a.step === 'step-orientation');

const state = {
  bulk: null as Record<string, unknown> | null,
  signed: null as Record<string, unknown> | null,
  transfer: null as Record<string, unknown> | null,
  converted: false,
};

const listItem = (a: Applicant) => {
  const current = stepOf(a.step);
  return {
    id: a.id,
    first_name: a.first,
    last_name: a.last,
    email: emailOf(a),
    phone: null,
    status: a.id === TAYLOR.id && state.converted ? 'transferred' : 'active',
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

const progress = (a: Applicant, stepId: string, status: string, result: unknown, entered: number) => ({
  id: `sp-${a.id}-${stepId}`,
  prospect_id: a.id,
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

/** ProspectResponse for one applicant's drawer. */
function detail(a: Applicant) {
  const here = indexOf(a.step);
  const signed = a.id === TAYLOR.id && state.signed !== null;
  return {
    ...listItem(a),
    organization_id: ORG,
    mobile: null,
    date_of_birth: null,
    address_street: null,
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
    current_step: stepOf(a.step),
    step_progress: STEPS.map((s, i) => {
      if (i < here) return progress(a, s.id, 'completed', null, -a.days + i * 9);
      if (i > here) return progress(a, s.id, 'pending', null, 0);
      if (s.id === 'step-orientation') {
        return progress(a, s.id, 'in_progress', { completed_items: ITEMS.slice(0, a.ticks) }, -a.daysInStage);
      }
      if (s.id === 'step-signoff') {
        return progress(
          a,
          s.id,
          signed ? 'completed' : 'in_progress',
          signed ? { approvals: [{ role: 'chief', approved_by: ME, approved_at: at(0) }] } : null,
          -a.daysInStage
        );
      }
      return progress(a, s.id, 'in_progress', null, -a.daysInStage);
    }),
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

const stats = () => ({
  pipeline_id: PIPELINE_ID,
  total_prospects: TOTAL + 14,
  active_count: TOTAL - (state.converted ? 1 : 0),
  on_hold_count: 0,
  inactive_count: 0,
  approved_count: 0,
  rejected_count: 3,
  withdrawn_count: 4,
  transferred_count: 7 + (state.converted ? 1 : 0),
  by_step: STEPS.map((s) => ({
    step_id: s.id,
    step_name: s.name,
    count: APPLICANTS.filter((a) => a.step === s.id).length,
  })),
  avg_days_to_transfer: 64,
  conversion_rate: 70,
});

const CASEY_PACKAGE = {
  id: 'pkg-morrow',
  prospect_id: CASEY.id,
  pipeline_id: PIPELINE_ID,
  step_id: 'step-vote',
  election_id: 'election-december',
  election_title: ELECTION_TITLE,
  election_status: 'closed',
  election_end_date: at(-2, 21),
  status: 'not_elected',
  applicant_snapshot: { first_name: CASEY.first, last_name: CASEY.last, email: emailOf(CASEY) },
  coordinator_notes: null,
  package_config: {},
  created_by: ME,
  created_at: at(-5),
  updated_at: at(-2, 21),
};

const refuse = (route: Parameters<typeof json>[0], detailText: string) => json(route, { detail: detailText }, 400);

// The backend's own refusals (membership_pipeline_service.py).
const checklistShort = (done: number) => `All ${ITEMS.length} checklist items must be completed; only ${done} done.`;
const MEETING_REFUSAL =
  `Checked in at '${MEETING_EVENT}', but that event's attendance has not been finalized, so ` +
  `'Business Meeting' cannot advance yet. Finalize the event (End Event or Finalize Attendance) ` +
  'and they advance on their own.';
const VOTE_REFUSAL =
  'This applicant was not elected by the membership vote and cannot be advanced. Reject or withdraw ' +
  'the application, or hold a new vote.';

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
  await page.route('**/api/v1/users/welcome-email-available', (route) => json(route, { available: true }));

  // ── Prospective Members ──
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/prospective-members/, '');
    const method = req.method();

    if (path === '/prospects/bulk-advance' && method === 'POST') {
      state.bulk = req.postDataJSON() as Record<string, unknown>;
      const ids = (state.bulk.prospect_ids as string[] | undefined) ?? [];
      const results = ids.map((id) => {
        const a = byId.get(id);
        if (!a) return { prospect_id: id, name: null, succeeded: false, error: 'Prospect not found' };
        if (a.step === 'step-orientation' && a.ticks < ITEMS.length) {
          return { prospect_id: id, name: fullName(a), succeeded: false, error: checklistShort(a.ticks) };
        }
        a.step = STEPS[indexOf(a.step) + 1]?.id ?? a.step;
        a.daysInStage = 0;
        return { prospect_id: id, name: fullName(a), succeeded: true, error: null };
      });
      const ok = results.filter((r) => r.succeeded).length;
      return json(route, { succeeded_count: ok, failed_count: results.length - ok, results });
    }

    const one = /^\/prospects\/([^/]+)(\/.*)?$/.exec(path);
    if (one) {
      const a = byId.get(one[1] ?? '');
      const rest = one[2] ?? '';
      if (!a) return json(route, { detail: 'Prospect not found' }, 404);
      if (rest === '/advance' && method === 'POST') {
        if (a.id === JORDAN.id) return refuse(route, MEETING_REFUSAL);
        if (a.id === CASEY.id) return refuse(route, VOTE_REFUSAL);
        return refuse(route, 'Prospect is already at the final stage');
      }
      if (rest === '/transfer' && method === 'POST') {
        state.transfer = req.postDataJSON() as Record<string, unknown>;
        state.converted = true;
        return json(route, {
          success: true,
          prospect_id: a.id,
          user_id: 'user-brandt',
          membership_number: '0412',
          message: 'Converted to member',
          welcome_email_sent: true,
          google_account: null,
        });
      }
      if (rest === '/my-access') {
        return json(route, {
          roles: [],
          view_all: true,
          can_work: true,
          can_manage: true,
          can_see_full: true,
          can_log_interview: true,
        });
      }
      if (rest === '/election-package') {
        return a.id === CASEY.id ? json(route, CASEY_PACKAGE) : json(route, { detail: 'Not found' }, 404);
      }
      if (rest === '') return json(route, detail(a));
      return json(route, []);
    }

    if (path === '/my-sign-offs') {
      if (state.signed) return json(route, []);
      return json(route, [
        {
          prospect_id: TAYLOR.id,
          first_name: TAYLOR.first,
          last_name: TAYLOR.last,
          pipeline_name: PIPELINE_NAME,
          step_id: 'step-signoff',
          step_name: "Chief's Sign-off",
          step_description: 'The chief approves each new member before they join.',
          roles_to_sign: [{ role: 'chief', label: 'Fire Chief' }],
          required_roles: [{ role: 'chief', label: 'Fire Chief', signed: false }],
        },
      ]);
    }
    if (path === '/prospects') {
      const status = url.searchParams.get('status');
      if (status && status !== 'active') return json(route, { items: [], total: 0, limit: 25, offset: 0 });
      const limit = Number(url.searchParams.get('limit') ?? '25');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const open = APPLICANTS.filter((a) => !(a.id === TAYLOR.id && state.converted));
      return json(route, {
        items: open.slice(offset, offset + limit).map(listItem),
        total: open.length,
        limit,
        offset,
      });
    }
    if (path === `/pipelines/${PIPELINE_ID}`) return json(route, pipeline());
    if (path === `/pipelines/${PIPELINE_ID}/stats`) return json(route, stats());
    if (path === `/pipelines/${PIPELINE_ID}/recruitment-status`) {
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
          auto_transfer_on_approval: false,
          step_count: STEPS.length,
          prospect_count: TOTAL,
          created_at: STAMP,
        },
      ]);
    }
    return json(route, []);
  });

  // The sign-off itself is posted to the applicant's approve-step, above the
  // catch-all so the chief's signature is recorded rather than swallowed.
  await page.route(`**/api/v1/prospective-members/prospects/${TAYLOR.id}/approve-step`, (route) => {
    state.signed = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { prospect_id: TAYLOR.id, step_id: 'step-signoff', step_completed: true });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-15-pipeline-decisions', async ({ page }) => {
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
  const column = (name: string) => main.getByRole('group', { name: `${name} stage` });
  const drawerOf = (a: Applicant) => page.getByRole('dialog').filter({ hasText: fullName(a) });
  const toast = (text: string | RegExp) =>
    page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: text }).first();

  // An error notice stays until it is closed, and would cover the next shot.
  const closeNotices = async () => {
    const close = page.getByRole('button', { name: 'Close this notice' });
    while ((await close.count()) > 0) {
      const before = await close.count();
      await tap(page, close.first());
      await expect.poll(() => close.count()).toBeLessThan(before);
    }
  };

  const openDrawer = async (a: Applicant) => {
    const card = main.getByText(fullName(a), { exact: true }).first();
    await centre(page, card);
    await page.waitForTimeout(600);
    await tap(page, card);
    const drawer = drawerOf(a);
    await drawer.waitFor();
    await settle(page);
    return drawer;
  };
  const closeDrawer = async (a: Applicant) => {
    await page.keyboard.press('Escape');
    await drawerOf(a).waitFor({ state: 'hidden' });
    await page.waitForTimeout(500);
  };

  await column('Orientation Checklist').getByText(fullName(ROWAN)).waitFor({ timeout: 20_000 });
  await settle(page);

  await recordShots(page, '04-chief-15-pipeline-decisions', async (shot) => {
    await shot('select', async () => {
      const orientation = column('Orientation Checklist');
      await centre(page, orientation.getByRole('heading', { name: 'Orientation Checklist' }).first());
      await page.waitForTimeout(1200);
      for (const a of ORIENTATION) {
        await tap(page, orientation.getByRole('checkbox', { name: `Select ${fullName(a)}` }));
        await page.waitForTimeout(250);
      }
      await main.getByText(`${ORIENTATION.length} selected`).waitFor();
      await page.waitForTimeout(1200);
    });

    await shot('bulk', async () => {
      const advance = main.getByRole('button', { name: 'Advance Selected' });
      await centre(page, advance);
      await tap(page, advance);
      await toast(`Advanced ${ORIENTATION.length - 2} applicants`).waitFor();
      const skipped = toast(/^Skipped 2:/);
      await skipped.waitFor();
      await expect(skipped).toContainText(fullName(ROWAN));
      await expect(skipped).toContainText(fullName(SASHA));
      expect(new Set(state.bulk?.prospect_ids as string[])).toEqual(new Set(ORIENTATION.map((a) => a.id)));
      await page.waitForTimeout(5000);
      await closeNotices();
    });

    await shot('meeting', async () => {
      const drawer = await openDrawer(JORDAN);
      const hint = drawer.getByText(/must be checked in at this stage’s event/);
      await centre(page, hint);
      await page.waitForTimeout(3500);
    });

    await shot('refused', async () => {
      const drawer = drawerOf(JORDAN);
      await tap(page, drawer.getByRole('button', { name: 'Advance', exact: true }));
      await toast(/attendance has not been finalized/).waitFor();
      await page.waitForTimeout(5500);
      await closeNotices();
      await closeDrawer(JORDAN);
    });

    await shot('vote', async () => {
      const drawer = await openDrawer(CASEY);
      const banner = drawer.getByText('This applicant was not elected by the membership vote.');
      await centre(page, banner);
      await page.waitForTimeout(2500);
      await tap(page, drawer.getByRole('button', { name: 'Advance', exact: true }));
      await toast(/was not elected by the membership vote and cannot be advanced/).waitFor();
      await page.waitForTimeout(4500);
      await closeNotices();
      await closeDrawer(CASEY);
    });

    await shot('signoffs', async () => {
      await page.goto('/prospective-members/sign-offs');
      const card = main.getByRole('listitem').filter({ hasText: fullName(TAYLOR) });
      await card.waitFor({ timeout: 15_000 });
      await settle(page);
      await page.waitForTimeout(2500);
      await tap(page, card.getByRole('button', { name: 'Sign as Fire Chief' }));
      const dialog = page.getByRole('dialog').filter({ hasText: 'Sign as Fire Chief' });
      await dialog.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Sign', exact: true }));
      await toast(`Signed as Fire Chief. Chief's Sign-off is complete for ${fullName(TAYLOR)}.`).waitFor();
      expect(state.signed).toMatchObject({ step_id: 'step-signoff', role: 'chief' });
      await main.getByText('Nothing is waiting on you').waitFor();
      await page.waitForTimeout(2500);
    });

    await shot('convert', async () => {
      await page.goto('/prospective-members');
      await column("Chief's Sign-off").getByText(fullName(TAYLOR)).waitFor({ timeout: 15_000 });
      await settle(page);
      const drawer = await openDrawer(TAYLOR);
      await page.waitForTimeout(1000);
      await tap(page, drawer.getByRole('button', { name: 'Convert', exact: true }));
      const modal = page.getByRole('dialog').filter({ hasText: 'Applicant Review' });
      await modal.waitFor();
      await page.waitForTimeout(2500);
      await tap(page, modal.getByRole('button', { name: 'Continue' }));
      const delivery = page.getByRole('group', { name: 'How will they get their password?' });
      await delivery.waitFor();
      await centre(page, delivery);
      await page.waitForTimeout(3000);
    });

    await shot('converted', async () => {
      const modal = page.getByRole('dialog').filter({ hasText: 'Member Account Setup' });
      await tap(page, modal.getByRole('button', { name: 'Convert to Member', exact: true }));
      await page.getByText('Conversion Complete').waitFor();
      expect(state.transfer).toMatchObject({ send_welcome_email: true, member_status: 'probationary' });
      await page.waitForTimeout(3500);
    });
  });
});
