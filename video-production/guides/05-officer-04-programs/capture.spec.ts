import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { inDays, json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 1, Chapter 3 — "Training Programs and Requirements",
 * on a landscape tablet.
 *
 * Curriculum › Programs lists two programs; the officer opens Annual
 * Firefighter Recertification, a single list whose three items are department
 * requirements linked in. Back on Curriculum › Requirements, Use Template
 * pre-fills CPR/BLS Certification; the officer picks the CPR course from the
 * library, leaves "Require a recent completion" off and creates it (the POST
 * body is asserted). A blank Create Requirement then builds eight annual
 * hazmat hours credited by the Hazardous Materials category, Shift Credit left
 * unticked, with a catch-up deadline for existing members (asserted, and the
 * card's catch-up line checked). A Session Attendance requirement asks for
 * sixty percent of linked drills with the Chief's override allowed (asserted).
 * The guide ends on Import from Registry below the list.
 *
 * Left to other guides: the pipeline wizard (11-build-01 to 03), linking a
 * requirement into a program from Add requirement (11-build-04), linking a
 * drill to an attendance requirement (16-training-01) and what a member sees
 * of a program (10-pipelines-01). Signed in with the seeded Training Officer
 * position's grants. Every name and number is invented; dates are relative to
 * the render day. Training responses are snake_case, as the training schemas
 * are; the hub summary is camelCase, as schemas/admin_hub.py is.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;
const YEAR = zoneDay(0).getUTCFullYear();

/** DEFAULT_POSITIONS["training_officer"] in backend/app/core/permissions.py. */
const TRAINING_OFFICER = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'training.view',
  'training.manage',
  'training.configure',
  'training.view_all',
  'training.view_analytics',
  'compliance.view',
  'compliance.manage',
  'scheduling.view',
  'apparatus.view',
  'facilities.view',
  'events.view',
  'apparatus_events.signup',
  'events.create',
  'events.edit',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'locations.view',
  'locations.create',
  'locations.edit',
  'locations.manage',
  'documents.view',
  'notifications.view',
  'reports.view',
  'reports.manage',
];

// ── The department's requirements (TrainingRequirementResponse) ────────────

const requirement = (id: string, name: string, type: string, over: Record<string, unknown> = {}) => ({
  id,
  organization_id: ORG,
  name,
  description: null,
  requirement_type: type,
  source: 'department',
  registry_name: null,
  registry_code: null,
  is_editable: true,
  allows_external_credit: false,
  allows_chief_override: false,
  shift_credited: false,
  credited_seat: null,
  training_type: null,
  required_hours: null,
  required_courses: null,
  required_shifts: null,
  required_calls: null,
  required_transports: null,
  required_refusals: null,
  required_attendance_pct: null,
  evaluation_excludes_lowest_rating: false,
  required_call_types: null,
  required_skills: null,
  checklist_items: null,
  passing_score: null,
  max_attempts: null,
  frequency: 'annual',
  year: null,
  applies_to_all: true,
  required_roles: null,
  required_positions: null,
  required_membership_types: null,
  new_member_cutoff_date: null,
  existing_member_deadline: null,
  start_date: null,
  due_date: null,
  time_limit_days: null,
  due_date_type: 'calendar_period',
  rolling_period_months: null,
  period_start_month: 1,
  period_start_day: 1,
  period_end_month: null,
  period_end_day: null,
  include_current_month: null,
  recency_days: null,
  escalate_after_days: null,
  category_ids: null,
  active: true,
  created_at: stamp(-400),
  updated_at: stamp(-400),
  created_by: null,
  applies_to_joined_before: null,
  config_warning: null,
  ...over,
});

const HOURS = requirement('rq-hours', 'Annual Training Hours', 'hours', {
  description: 'Hours of department training each member logs every calendar year.',
  required_hours: 24,
  category_ids: ['cat-fire', 'cat-ems'],
});
const SCBA = requirement('rq-scba', 'SCBA Fit Test and Respiratory Protection', 'checklist', {
  description: 'Annual fit test and respirator review.',
  checklist_items: [
    { id: 'ck-1', text: 'Medical clearance current', member_visible: true, member_can_complete: false },
    { id: 'ck-2', text: 'Annual fit test passed', member_visible: true, member_can_complete: false },
    { id: 'ck-3', text: 'Donning and emergency procedures reviewed', member_visible: true, member_can_complete: false },
  ],
});
const BLOODBORNE = requirement('rq-bbp', 'Bloodborne Pathogens Annual Refresher', 'courses', {
  description: 'Exposure control plan review for members with occupational exposure.',
  training_type: 'refresher',
  required_courses: ['crs-bbp'],
});
const NIMS = requirement('rq-nims', 'NIMS Incident Command Courses', 'courses', {
  description: 'ICS-100, ICS-200, IS-700 and IS-800, once.',
  frequency: 'one_time',
  required_courses: ['crs-ics100', 'crs-ics200'],
});

// ── Lookups the pages read ──────────────────────────────────────────────────

const category = (id: string, name: string, color: string, order: number) => ({
  id,
  organization_id: ORG,
  name,
  code: null,
  description: null,
  color,
  parent_category_id: null,
  sort_order: order,
  icon: null,
  active: true,
  created_at: stamp(-500),
  updated_at: stamp(-500),
  created_by: null,
});
const CATEGORIES = [
  category('cat-fire', 'Fire Suppression', '#b91c1c', 0),
  category('cat-ems', 'Emergency Medical', '#1d4ed8', 1),
  category('cat-hazmat', 'Hazardous Materials', '#a16207', 2),
  category('cat-rescue', 'Technical Rescue', '#15803d', 3),
];

const course = (id: string, name: string, code: string, type: string, hours: number) => ({
  id,
  organization_id: ORG,
  name,
  code,
  description: null,
  training_type: type,
  duration_hours: hours,
  credit_hours: hours,
  prerequisites: null,
  expiration_months: type === 'certification' ? 24 : null,
  instructor: null,
  max_participants: null,
  materials_required: null,
  category_ids: null,
  grants_qualification: null,
  active: true,
  created_at: stamp(-500),
  updated_at: stamp(-500),
  created_by: null,
});
const CPR_COURSE = course('crs-cpr', 'CPR/AED for Professional Rescuers', 'CPR-PRO', 'certification', 4);
const COURSES = [
  CPR_COURSE,
  course('crs-cpr-renew', 'CPR and AED Provider Renewal', 'CPR-REN', 'certification', 3),
  course('crs-epi', 'Epinephrine Auto-Injector Certification', 'EPI-1', 'certification', 2),
  course('crs-bbp', 'Bloodborne Pathogens and Exposure Control', 'BBP-1', 'refresher', 1),
  course('crs-ics100', 'ICS-100 Introduction to Incident Command', 'ICS-100', 'certification', 3),
  course('crs-ics200', 'ICS-200 Basic Incident Command', 'ICS-200', 'certification', 3),
];

// RegistryInfo, with the names, dates and counts the shipped registry files
// carry (backend/app/data/registries). No source_url, so no outside link shows.
const REGISTRIES = [
  ['nfpa', 'NFPA', 'National Fire Protection Association Standards', '2026-03-01', 14],
  ['proboard', 'Pro Board', 'International Fire Service Accreditation Congress - Pro Board', '2026-03-01', 8],
  ['emr', 'NREMT — EMR', 'National Registry — Emergency Medical Responder recertification', '2026-04-11', 2],
  ['emt', 'NREMT — EMT', 'National Registry — Emergency Medical Technician recertification', '2026-04-11', 3],
  ['aemt', 'NREMT — Advanced EMT (AEMT)', 'National Registry — Advanced EMT recertification', '2026-04-11', 5],
  ['paramedic', 'NREMT — Paramedic', 'National Registry — Paramedic recertification', '2026-04-11', 5],
].map(([key, name, description, updated, count]) => ({
  key,
  name,
  description,
  last_updated: updated,
  source_url: null,
  requirement_count: count,
}));

// ── Programs (TrainingProgramResponse, ProgramWithPhasesAndRequirements) ────

const program = (id: string, name: string, description: string, structure: string, enrolled: number) => ({
  id,
  organization_id: ORG,
  name,
  description,
  code: null,
  target_position: null,
  target_roles: null,
  structure_type: structure,
  time_limit_days: null,
  warning_days_before: 30,
  reminder_conditions: null,
  is_template: false,
  recert_enabled: false,
  recert_interval_months: null,
  recert_anchor_month: null,
  recert_anchor_day: null,
  shift_evaluation_template_id: null,
  version: 1,
  active: true,
  created_at: stamp(-300),
  updated_at: stamp(-30),
  created_by: null,
  enrolled_count: enrolled,
  prerequisite_program_ids: [],
  allows_concurrent_enrollment: true,
  prerequisite_programs: [],
});

const ANNUAL = program(
  'prog-annual',
  'Annual Firefighter Recertification',
  'Required annual training and certification renewals for all active firefighters.',
  'flexible',
  3
);
const RECRUIT = {
  ...program('prog-recruit', 'Recruit Academy, Spring Class', 'From your first day to Firefighter I.', 'phases', 4),
  time_limit_days: 180,
};

const ANNUAL_ITEMS = [HOURS, SCBA, BLOODBORNE];
const ANNUAL_LINKS = ANNUAL_ITEMS.map((r, i) => ({
  id: `pr-annual-${i + 1}`,
  program_id: ANNUAL.id,
  phase_id: null,
  requirement_id: r.id,
  is_required: true,
  is_prerequisite: false,
  sort_order: i,
  owns_requirement: false,
  program_specific_description: null,
  custom_deadline_days: null,
  notification_message: null,
  created_at: stamp(-300),
  requirement: r,
}));
const ANNUAL_DETAILS = {
  ...ANNUAL,
  phases: [],
  requirements: ANNUAL_ITEMS,
  milestones: [],
  total_requirements: ANNUAL_ITEMS.length,
  total_required: ANNUAL_ITEMS.length,
  no_active_requirements: false,
  phases_without_active_requirements: [],
};
const ANNUAL_ROSTER = [
  ['u-kara', 'Kara Smithers'],
  ['u-riley', 'Riley Park'],
  ['u-john', 'John Smith'],
].map(([id, name]) => ({
  id: `enr-${id}`,
  user_id: id,
  program_id: ANNUAL.id,
  enrolled_at: stamp(-200),
  target_completion_date: `${YEAR}-12-31`,
  current_phase_id: null,
  progress_percentage: 40,
  status: 'active',
  deadline_warning_sent: false,
  created_at: stamp(-200),
  updated_at: stamp(-10),
  user_name: name,
}));

/** The hub's headline row (camelCase, as AdminHubSummary is). */
const HUB = {
  moduleKey: 'training',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'compliance_rate', label: 'Compliance', value: '86%', context: '19 of 22 members current', fixed: false },
    { key: 'hours_this_quarter', label: 'Hours this quarter', value: '412 hrs', context: 'to date', fixed: false },
    { key: 'active_programs', label: 'Active programs', value: '2', context: '7 members enrolled', fixed: false },
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
};

const EVENT_TYPES = {
  visible_event_types: ['business_meeting', 'public_education', 'training', 'social', 'fundraiser', 'ceremony'],
  custom_event_categories: [],
  visible_custom_categories: [],
  membership_types: [
    { value: 'active', label: 'Active' },
    { value: 'probationary', label: 'Probationary' },
    { value: 'life', label: 'Life' },
  ],
  mandatory_rsvp_window_days: 14,
};

// ── What the capture sends ──────────────────────────────────────────────────

const state = {
  requirements: [HOURS, SCBA, BLOODBORNE, NIMS] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
};

async function requirements(route: Route) {
  const request = route.request();
  if (request.method() === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.created.push(body);
    const saved = requirement(`rq-new-${state.created.length}`, String(body.name), String(body.requirement_type), {
      ...body,
      shift_credited: body.shift_credited ?? body.requirement_type === 'shifts',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    state.requirements.push(saved);
    return json(route, saved, 201);
  }
  return json(route, state.requirements);
}

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => json(route, HUB));
  await page.route('**/api/v1/training/waivers/requests?**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/events/visible-event-types', (route) => json(route, EVENT_TYPES));
  await page.route((url) => url.pathname === '/api/v1/training/requirements', requirements);
  await page.route(
    (url) => url.pathname === '/api/v1/training/categories',
    (route) => json(route, CATEGORIES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, COURSES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/requirements/registries',
    (route) => json(route, REGISTRIES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/programs',
    (route) =>
      json(route, new URL(route.request().url()).searchParams.get('is_template') === 'true' ? [] : [ANNUAL, RECRUIT])
  );
  const annual = `/api/v1/training/programs/programs/${ANNUAL.id}`;
  await page.route(
    (url) => url.pathname === annual,
    (route) => json(route, ANNUAL_DETAILS)
  );
  await page.route(
    (url) => url.pathname === `${annual}/phases`,
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === `${annual}/requirements`,
    (route) => json(route, ANNUAL_LINKS)
  );
  await page.route(
    (url) => url.pathname === `${annual}/enrollments`,
    (route) => json(route, ANNUAL_ROSTER)
  );
}

/** The fields every create sends, as RequirementModal.handleSubmit builds them. */
const createBody = (over: Record<string, unknown>) => ({
  name: '',
  description: null,
  requirement_type: 'hours',
  training_type: null,
  required_hours: null,
  required_courses: [],
  recency_days: null,
  required_shifts: null,
  required_calls: null,
  required_transports: null,
  required_refusals: null,
  required_attendance_pct: null,
  allows_chief_override: false,
  evaluation_excludes_lowest_rating: false,
  required_call_types: [],
  checklist_items: null,
  passing_score: null,
  max_attempts: null,
  frequency: 'annual',
  year: YEAR,
  allows_external_credit: false,
  credited_seat: null,
  applies_to_all: true,
  required_membership_types: [],
  due_date: null,
  start_date: null,
  due_date_type: 'calendar_period',
  period_start_month: 1,
  period_start_day: 1,
  period_end_month: null,
  period_end_day: null,
  include_current_month: null,
  category_ids: [],
  escalate_after_days: null,
  new_member_cutoff_date: null,
  existing_member_deadline: null,
  ...over,
});

const HAZMAT_HOURS = 'Annual Hazmat Operations Hours';
const DRILLS = 'Company Drill Attendance';
const CATCH_UP = inDays(120);

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-04-programs', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: TRAINING_OFFICER });
  await mock(page);
  await page.goto('/training/admin?page=curriculum&tab=pipelines');

  const main = page.getByRole('main');
  const pages = main.getByRole('tablist', { name: 'Curriculum pages' });
  const annualCard = main.getByRole('link', { name: /^Annual Firefighter Recertification/ });
  await annualCard.waitFor({ timeout: 15_000 });
  await settle(page);

  const templates = page.getByRole('dialog', { name: 'Select a Template' });
  const form = page.getByRole('dialog', { name: 'Create Requirement' });
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });

  /** Toasts sit over the top of the page, and one under the pointer never closes. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 20, SCREEN.height - 20);
    await expect(page.locator('[data-rht-toaster] [role="status"]')).toHaveCount(0, { timeout: 15_000 });
  };

  await recordShots(page, '05-officer-04-programs', async (shot) => {
    await shot('programs', async () => {
      await expect(pages.getByRole('tab', { name: 'Programs', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(main.getByRole('link', { name: /^Recruit Academy, Spring Class/ })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('button', { name: 'New Pipeline' }));
    });

    await shot(
      'inside',
      async () => {
        await tap(page, annualCard);
        await page.waitForURL(`**/training/programs/${ANNUAL.id}`);
        await main.getByRole('heading', { name: ANNUAL.name }).first().waitFor();
        await settle(page);
        const outside = main.getByRole('heading', { name: 'Requirements outside any phase' });
        for (const r of ANNUAL_ITEMS) await expect(main.getByText(r.name, { exact: true })).toBeVisible();
        await centre(page, outside);
        await page.waitForTimeout(2500);
        await centre(page, main.getByRole('button', { name: 'Add requirement' }));
      },
      async () => {
        await page.goto('/training/admin?page=curriculum&tab=pipelines');
        await annualCard.waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('list', async () => {
      await tap(page, pages.getByRole('tab', { name: 'Requirements', exact: true }));
      await main.getByRole('button', { name: 'Use Template' }).waitFor();
      await card(HOURS.name).waitFor();
      await settle(page);
      await expect(card(NIMS.name)).toContainText('One time — never resets');
      await centre(page, card(HOURS.name));
    });

    await shot('template', async () => {
      await tap(page, main.getByRole('button', { name: 'Use Template' }));
      await templates.waitFor();
      await expect(templates.getByRole('button', { name: /^NREMT EMT Recertification/ })).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, templates.getByRole('button', { name: /^SCBA Fit Test & Respiratory Protection/ }));
    });

    await shot('prefill', async () => {
      await tap(page, templates.getByRole('button', { name: /^CPR\/BLS Certification/ }));
      await form.waitFor();
      await templates.waitFor({ state: 'detached' });
      await expect(form.locator('#req-name')).toHaveValue('CPR/BLS Certification');
      await expect(form.locator('#req-requirement-type')).toHaveValue('certification');
      await expect(form.locator('#req-frequency')).toHaveValue('biannual');
      await page.waitForTimeout(1500);
      await centre(page, form.locator('#req-requirement-type'));
    });

    await shot('course', async () => {
      const search = form.getByRole('searchbox', { name: 'Certification earned by' });
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('CPR', { delay: 120 });
      const pick = form.getByRole('checkbox', { name: /^CPR\/AED for Professional Rescuers/ });
      await tap(page, pick);
      await expect(pick).toBeChecked();
      await expect(form.getByText('1 selected')).toBeVisible();
    });

    await shot('fresh', async () => {
      const recent = form.getByRole('checkbox', { name: 'Require a recent completion' });
      await centre(page, recent);
      await expect(recent).not.toBeChecked();
      await expect(
        form.getByText('Off: a completion counts however long ago it happened.', { exact: false })
      ).toBeVisible();
    });

    await shot('created', async () => {
      await tap(page, form.getByRole('button', { name: 'Create Requirement' }));
      await page.getByText('Requirement created').first().waitFor();
      await form.waitFor({ state: 'detached' });
      // toEqual skips keys whose value is undefined, as JSON leaves them out.
      expect(state.created).toHaveLength(1);
      expect(state.created[0]).toEqual(
        createBody({
          name: 'CPR/BLS Certification',
          description: 'Maintain a current CPR/BLS provider certification (2-year certification cycle)',
          requirement_type: 'certification',
          required_courses: [CPR_COURSE.id],
          frequency: 'biannual',
          due_date_type: 'rolling',
          rolling_period_months: 24,
          period_start_month: undefined,
          period_start_day: undefined,
          period_end_month: undefined,
          period_end_day: undefined,
        })
      );
      await centre(page, card('CPR/BLS Certification'));
    });

    await shot('scratch', async () => {
      await toastsGone();
      await tap(page, main.getByRole('button', { name: 'Create Requirement', exact: true }));
      await form.waitFor();
      const name = form.locator('#req-name');
      await tap(page, name);
      await name.pressSequentially(HAZMAT_HOURS, { delay: 45 });
      await expect(form.locator('#req-requirement-type')).toHaveValue('hours');
      await centre(page, form.locator('#req-requirement-type'));
      await page.waitForTimeout(1200);
      const hours = form.locator('#req-required-hours');
      await tap(page, hours);
      await hours.pressSequentially('8', { delay: 150 });
    });

    await shot('frequency', async () => {
      const frequency = form.locator('#req-frequency');
      await centre(page, frequency);
      await expect(frequency).toHaveValue('annual');
      await page.waitForTimeout(2500);
      const hazmat = form.getByRole('group', { name: 'Training categories' }).getByRole('button', {
        name: 'Hazardous Materials',
      });
      await centre(page, hazmat);
      await tap(page, hazmat);
      await expect(hazmat).toHaveAttribute('aria-pressed', 'true');
    });

    await shot('shift', async () => {
      const credit = form.getByRole('checkbox', { name: /^Shift attendance satisfies this requirement/ });
      await centre(page, credit);
      await expect(credit).not.toBeChecked();
      await expect(form.getByText('Leave unticked for training hours', { exact: false })).toBeVisible();
    });

    let cutoff = '';
    await shot('existing', async () => {
      const choices = form.getByRole('radiogroup', { name: 'Existing members' });
      await centre(page, choices);
      await page.waitForTimeout(1500);
      await tap(page, choices.getByRole('radio', { name: /^Give a catch-up deadline/ }));
      const deadline = form.locator('#req-catch-up-deadline');
      await deadline.waitFor();
      // The cutoff starts on today in the member's zone; read back so the request is checked against the screen.
      cutoff = await form.locator('#req-cutoff-date').inputValue();
      await centre(page, deadline);
      await tap(page, deadline);
      await deadline.fill(CATCH_UP);
    });

    await shot('deadline', async () => {
      await tap(page, form.getByRole('button', { name: 'Create Requirement' }));
      await page.getByText('Requirement created').first().waitFor();
      await form.waitFor({ state: 'detached' });
      expect(state.created[1]).toEqual(
        createBody({
          name: HAZMAT_HOURS,
          required_hours: 8,
          shift_credited: false,
          category_ids: ['cat-hazmat'],
          new_member_cutoff_date: cutoff,
          existing_member_deadline: CATCH_UP,
        })
      );
      const saved = card(HAZMAT_HOURS);
      await expect(saved).toContainText('Hazardous Materials');
      await expect(saved).toContainText(/Members who joined before .+ have until /);
      await centre(page, saved);
    });

    await shot('attendance', async () => {
      await toastsGone();
      await tap(page, main.getByRole('button', { name: 'Create Requirement', exact: true }));
      await form.waitFor();
      const name = form.locator('#req-name');
      await tap(page, name);
      await name.pressSequentially(DRILLS, { delay: 45 });
      await choose(page, form.locator('#req-requirement-type'), 'session_attendance');
      const share = form.locator('#req-attendance-pct');
      await share.waitFor();
      await expect(form.locator('#req-required-hours')).toHaveCount(0);
      await tap(page, share);
      await share.pressSequentially('60', { delay: 150 });
    });

    await shot('override', async () => {
      await centre(page, form.getByText('Of the training sessions linked to this requirement', { exact: false }));
      await page.waitForTimeout(2500);
      const chief = form.getByRole('checkbox', { name: 'Allow the Chief to override it for a member' });
      await tap(page, chief);
      await expect(chief).toBeChecked();
      await page.waitForTimeout(800);
      await tap(page, form.getByRole('button', { name: 'Create Requirement' }));
      await page.getByText('Requirement created').first().waitFor();
      await form.waitFor({ state: 'detached' });
      expect(state.created[2]).toEqual(
        createBody({
          name: DRILLS,
          requirement_type: 'session_attendance',
          required_attendance_pct: 60,
          allows_chief_override: true,
        })
      );
      expect(state.created).toHaveLength(3);
      await centre(page, card(DRILLS));
    });

    await shot('registry', async () => {
      const panel = main.getByRole('heading', { name: 'Import from Registry' });
      await centre(page, panel);
      await expect(main.getByRole('button', { name: /^Import NFPA/ })).toBeVisible();
      await expect(main.getByRole('button', { name: /^Import Pro Board/ })).toBeVisible();
      await expect(main.getByRole('button', { name: /^Import NREMT — Paramedic/ })).toBeVisible();
      await page.waitForTimeout(1200);
    });
  });
});
