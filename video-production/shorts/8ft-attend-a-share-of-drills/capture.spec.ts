import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8FT — "Attend 60% of the Drills", on a phone, for a training officer
 * (handbook 02-training, "Session Attendance — Attend a Share of the Linked
 * Drills").
 *
 * Curriculum › Requirements lists the department's annual hours requirement.
 * Create Requirement: the officer names "Company Drill Attendance", sets
 * Requirement Type to Session Attendance (the Training Type box leaves the
 * form, and Required Hours is never shown), enters 60 in Sessions to Attend
 * (%), and the form's own help text says only linked sessions count. Create
 * Requirement is asserted to POST /training/requirements with the whole body
 * RequirementModal builds: required_attendance_pct 60, the Chief's override
 * left off, every other type's target null.
 *
 * Then the officer's own My Training: the card for that requirement as the
 * backend grades it. attendance_card.py runs
 * TrainingService.evaluate_requirement_detail, as GET
 * /training/module-config/my-training does, over five linked drills held
 * this year (finalized, not cancelled: load_held_sessions' rule), two of them
 * attended, for a member who joined in 2023. 60% of 5 is 3, so the card reads
 * "2/3 sessions", unmet; the capture asserts those figures.
 *
 * The date is fixed at September 15, 2026, so the five drills sit before it
 * and the year is not over. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name is invented.
 */

const ID = '8ft-attend-a-share-of-drills';
const TODAY = new Date('2026-09-15T00:00:00Z');
const NOW = zoned(TODAY, 10, 0);
const YEAR = 2026;
const ORG = 'org-1';
const STAMP = '2025-06-02T15:00:00Z';
const DRILLS = 'Company Drill Attendance';

/** The seeded Training Officer position's training grants (backend/app/core/permissions.py). */
const PERMISSIONS = [
  'training.view',
  'training.manage',
  'training.configure',
  'training.view_all',
  'events.view',
  'members.view',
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
  created_at: STAMP,
  updated_at: STAMP,
  created_by: null,
  applies_to_joined_before: null,
  config_warning: null,
  ...over,
});

const HOURS = requirement('rq-hours', 'Annual Training Hours', 'hours', {
  description: 'Hours of department training each member logs every calendar year.',
  required_hours: 24,
});

/** The fields a create sends, as RequirementModal's handleSubmit builds them. */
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

// ── The member's card, as the backend grades it ─────────────────────────────

/** The linked drills held this year, finalized and not cancelled. */
const SESSIONS = [
  { event_id: 'ev-pump', name: 'Pump Operations Drill', date: '2026-01-14', attended: true },
  { event_id: 'ev-ladder', name: 'Ladder Operations Drill', date: '2026-03-11', attended: false },
  { event_id: 'ev-search', name: 'Search and Rescue Drill', date: '2026-05-13', attended: true },
  { event_id: 'ev-hose', name: 'Hose Advancement Drill', date: '2026-07-15', attended: false },
  { event_id: 'ev-extrication', name: 'Vehicle Extrication Drill', date: '2026-09-09', attended: false },
];

interface Detail {
  id: string;
  is_met: boolean;
  progress_percentage: number;
  [key: string]: unknown;
}

/** attendance_card.py: the card as TrainingService.evaluate_requirement_detail builds it. */
function graded(): Detail {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'attendance_card.py');
  const args = {
    today: dayKey(TODAY),
    join_date: '2023-04-01',
    requirement: { id: 'rq-new-1', name: DRILLS, frequency: 'annual', pct: 60 },
    sessions: SESSIONS,
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`attendance_card.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Detail;
}

const CARD = graded();

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: true,
  show_pipeline_progress: false,
  show_requirement_details: true,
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

const ATTENDED = SESSIONS.filter((s) => s.attended);

const myTraining = () => ({
  visibility: VISIBILITY,
  training_records: ATTENDED.map((s) => ({
    id: `tr-${s.event_id}`,
    course_name: s.name,
    training_type: 'continuing_education',
    status: 'completed',
    completion_date: s.date,
    hours_completed: 2,
    expiration_date: null,
    voided_at: null,
    void_reason: null,
  })).reverse(),
  hours_summary: {
    total_records: ATTENDED.length,
    total_hours: ATTENDED.length * 2,
    hours_this_month: 0,
    completed_courses: ATTENDED.length,
    year_to_date_courses: ATTENDED.length,
    year_to_date_hours: ATTENDED.length * 2,
    year: YEAR,
  },
  requirements_summary: {
    total_requirements: 1,
    met_requirements: CARD.is_met ? 1 : 0,
    avg_compliance: CARD.progress_percentage,
  },
  requirements_detail: [CARD],
  optional_requirements_detail: [],
  leaves_of_absence: [],
  leave_month_rule: 'full_month',
  certifications: [],
});

// ── What the capture sends ──────────────────────────────────────────────────

const state = {
  requirements: [HOURS] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function requirements(route: Route) {
  const request = route.request();
  if (request.method() === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.created.push(body);
    const saved = requirement(`rq-new-${state.created.length}`, String(body.name), String(body.requirement_type), {
      ...body,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
    state.requirements.push(saved);
    return json(route, saved, 201);
  }
  return json(route, state.requirements);
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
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
  await page.route('**/api/v1/training/waivers/requests**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attention')) return json(route, { decides: false, pending: 0 });
    if (url.pathname.endsWith('/mine')) return json(route, []);
    return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  });
  // The requirement form reads the shift seats for "Only time as … counts".
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: {}, stored: false }));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: NOW.toISOString(),
      timezone: ZONE,
      metrics: [],
      attention: [],
    })
  );
  await page.route((url) => url.pathname === '/api/v1/training/requirements', requirements);
  await page.route(
    (url) => url.pathname === '/api/v1/training/categories',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/requirements/registries',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The narration's figures, as the backend grades them: 2 of the 3 that 60%
  // of 5 held drills asks for, not met.
  expect(CARD).toMatchObject({
    requirement_type: 'session_attendance',
    completed_hours: 2,
    required_hours: 3,
    is_met: false,
    not_applicable: false,
    excused: false,
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/training/admin?page=curriculum&tab=requirements');

  const main = page.getByRole('main');
  const form = page.getByRole('dialog', { name: 'Create Requirement' });
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) });
  const create = main.getByRole('button', { name: 'Create Requirement', exact: true });
  await card(HOURS.name).waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, card(HOURS.name));
      await page.waitForTimeout(800);
      await centre(page, create);
    });

    await shot('type', async () => {
      await tap(page, create);
      await form.waitFor();
      const name = form.locator('#req-name');
      await tap(page, name);
      await name.pressSequentially(DRILLS, { delay: 45 });
      await expect(form.locator('#req-training-type')).toBeVisible();
      await centre(page, form.locator('#req-requirement-type'));
      await page.waitForTimeout(600);
      await choose(page, form.locator('#req-requirement-type'), 'session_attendance');
      await expect(form.locator('#req-training-type')).toHaveCount(0);
      await expect(form.locator('#req-required-hours')).toHaveCount(0);
    });

    await shot('share', async () => {
      const share = form.locator('#req-attendance-pct');
      await centre(page, share);
      await tap(page, share);
      await share.pressSequentially('60', { delay: 150 });
      await expect(share).toHaveValue('60');
    });

    await shot('which', async () => {
      const help = form.locator('#req-attendance-pct-help');
      await expect(help).toHaveText(
        "Of the training sessions linked to this requirement and held in the period. Link sessions when you create them or from their event pages; sessions not linked are optional. A waiver or leave covering a session's day excuses the member from it."
      );
      await centre(page, help);
      await page.waitForTimeout(1200);
    });

    await shot(
      'save',
      async () => {
        const chief = form.getByRole('checkbox', { name: 'Allow the Chief to override it for a member' });
        await expect(chief).not.toBeChecked();
        await tap(page, form.getByRole('button', { name: 'Create Requirement' }));
        await page.getByText('Requirement created').first().waitFor();
        await form.waitFor({ state: 'detached' });
        // toEqual skips keys whose value is undefined, as JSON leaves them out.
        expect(state.created).toHaveLength(1);
        expect(state.created[0]).toEqual(
          createBody({
            name: DRILLS,
            requirement_type: 'session_attendance',
            required_attendance_pct: 60,
            allows_chief_override: false,
          })
        );
        // Not scrolled to: the list's type badge reads the raw "session_attendance"
        // (TrainingRequirementsPage's getRequirementTypeLabel has no case for it).
        await expect(card(DRILLS)).toHaveCount(1);
        await page.waitForTimeout(1200);
      },
      // The officer's own My Training, loaded off camera so its boot screen is not shown.
      async () => {
        await page.goto('/training/my-training');
        await main.getByRole('heading', { name: 'Training Requirements' }).waitFor();
        await settle(page);
      }
    );

    await shot('card', async () => {
      const drills = main
        .locator('div.card')
        .filter({ has: page.locator('p.font-medium', { hasText: new RegExp(`^${DRILLS}`) }) });
      await expect(drills.getByText('2/3 sessions', { exact: true })).toBeVisible();
      await expect(drills.getByText('Complete', { exact: true })).toHaveCount(0);
      await centre(page, drills);
      await page.waitForTimeout(1200);
    });

    await shot('rules', async () => {
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['POST /api/v1/training/requirements']);
  expect([...state.unmocked]).toEqual([]);
});
