import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 2, Chapter 4 — "Shift Completion Reports and Skill
 * Scoring", on a landscape tablet. The video before 16-reports-01-batch, which
 * reviews the reports this one files.
 *
 * The officer opens Scheduling → Shift Reports → New report and picks Engine
 * 1's shift from four days ago: the hours fill in from its start and end (12,
 * asserted), and each member's calls come from the call log. Of the crew, Kara
 * Smithers and Taylor Quinn are in a program with a shift evaluation form, so
 * each has a status line (In progress, Not started) and no rating panel; John
 * Smith is in a program without one, so the officer opens Evaluate, gives four
 * stars, notes a strength and an area to work on, and scores two observed
 * skills (3 and 4). Submit Reports is asserted to POST the shift, its date and
 * hours, the narrative, all four crew ids and John's evaluation with both
 * skill scores. The reports then list as Pending Review. Last, Scheduling
 * settings → Shift Reports → Apparatus Skills shows the engine's skills,
 * green where a skill evaluation has the same name and amber where none does.
 * Every name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const NARRATIVE = 'Two structure fires and a long night on the interstate. Good crew work.';
const STRENGTH = 'Calm on the pump panel, and kept supply lines clear.';
const IMPROVE = 'Call out the hydrant before the engine stops.';

const ENGINE_SKILLS = [
  'Pump operations',
  'Hose deployment',
  'Hydrant connection',
  'Attack line advancement',
  'Apparatus positioning',
  'Radio communications',
];

/** Skills with a skill evaluation of the same name; the rest show amber. */
const SKILL_EVALUATIONS = ['Pump operations', 'Hose deployment', 'Hydrant connection', 'Radio communications'];

const MODULE_CONFIG = {
  report_review_required: true,
  rating_scale_type: 'stars',
  rating_scale_labels: { '1': 'Needs work', '2': 'Developing', '3': 'Competent', '4': 'Proficient', '5': 'Excellent' },
  practical_skills_method: 'shift_signoffs',
  shift_reports_include_training: true,
  form_show_tasks_performed: false,
  apparatus_type_skills: {
    engine: ENGINE_SKILLS,
    ladder: ['Aerial operations', 'Ladder placement', 'Forcible entry', 'Ventilation'],
  },
  apparatus_type_tasks: { engine: ['Apparatus check-off', 'Hydrant inspection'] },
};

const shiftOn = (
  id: string,
  offset: number,
  name: string,
  type: string,
  attendees: number,
  calls: number,
  [from, to]: [number, number]
) => {
  const day = zoneDay(offset);
  return {
    id,
    organization_id: 'org-demo',
    shift_date: dayKey(day),
    start_time: zoned(day, from, 0).toISOString(),
    end_time: zoned(day, to, 0).toISOString(),
    apparatus_id: `app-${type}`,
    apparatus_name: name,
    apparatus_type: type,
    attendee_count: attendees,
    call_count: calls,
    is_outreach: false,
    shift_officer_id: TEST_USER.id,
  };
};

const ENGINE = shiftOn('sh-e1', -4, 'Engine 1', 'engine', 4, 9, [7, 19]);
const SHIFTS = [
  shiftOn('sh-m3', -2, 'Medic 3', 'ambulance', 2, 5, [7, 19]),
  shiftOn('sh-l2', -3, 'Ladder 2', 'ladder', 4, 11, [7, 19]),
  ENGINE,
];

const crewMember = (id: string, name: string, position: string, calls: number, program?: string) => ({
  user_id: id,
  user_name: name,
  position,
  has_active_enrollment: Boolean(program),
  ...(program ? { enrollment_id: `en-${id}`, program_name: program } : {}),
  has_existing_report: false,
  calls_responded: calls,
  calls_source: 'call_log',
});

const CREW = [
  crewMember('u-john', 'John Smith', 'firefighter', 9, 'Engine Company Orientation'),
  crewMember('u-kara', 'Kara Smithers', 'firefighter', 3, 'Probationary Firefighter'),
  crewMember('u-taylor', 'Taylor Quinn', 'firefighter', 9, 'Probationary Firefighter'),
  crewMember('u-pat', 'Pat Delgado', 'driver', 9),
];

const evaluationLine = (member: string, name: string, evaluation: Record<string, unknown> | null) => ({
  member_id: member,
  member_name: name,
  seat: null,
  scope_key: `en-${member}`,
  program_names: ['Probationary Firefighter'],
  required: true,
  template_options: [{ id: 'tpl-probie', name: 'Probationary Shift Evaluation' }],
  evaluation,
});

const ROSTER = {
  occasion: 'shift',
  shift_id: ENGINE.id,
  external_shift_id: null,
  shift_date: ENGINE.shift_date,
  shift_start: ENGINE.start_time,
  shift_end: ENGINE.end_time,
  unit_label: 'Engine 1',
  platoon: null,
  requirements: [
    evaluationLine('u-kara', 'Kara Smithers', {
      id: 'ev-kara',
      status: 'draft',
      average_rating: null,
      rated_count: 4,
      low_rating_count: 0,
      evaluator_name: 'Alex Tester',
      submitted_at: null,
      updated_at: ENGINE.end_time,
    }),
    evaluationLine('u-taylor', 'Taylor Quinn', null),
  ],
};

const state = {
  batches: [] as Record<string, unknown>[],
  filed: [] as Record<string, unknown>[],
};

async function mock(page: Page) {
  const path = (p: string) => (url: URL) => url.pathname === `/api/v1${p}`;
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/module-config/skill-names', (route) =>
    json(
      route,
      SKILL_EVALUATIONS.map((name, i) => ({ id: `se-${i}`, name, category: 'Engine Company' }))
    )
  );
  await page.route('**/api/v1/training/shift-reports/my-reports**', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-reports/by-officer**', (route) => json(route, state.filed));
  await page.route('**/api/v1/training/shift-reports/officer-analytics**', (route) => json(route, null));
  await page.route('**/api/v1/training/shift-reports/drafts**', (route) => json(route, []));
  await page.route(path('/scheduling/shifts'), (route) =>
    json(route, { shifts: SHIFTS, total: 3, skip: 0, limit: 50 })
  );
  await page.route(`**/api/v1/scheduling/shifts/${ENGINE.id}`, (route) => json(route, ENGINE));
  await page.route(`**/api/v1/training/shift-reports/shift-crew/${ENGINE.id}`, (route) => json(route, CREW));
  await page.route(`**/api/v1/training/shift-evaluations/shifts/${ENGINE.id}`, (route) => json(route, ROSTER));
  await page.route(path('/scheduling/apparatus'), (route) =>
    json(route, [
      { id: 'app-engine', name: 'Engine 1', apparatus_type: 'engine', is_active: true, positions: [] },
      { id: 'app-ladder', name: 'Ladder 2', apparatus_type: 'ladder', is_active: true, positions: [] },
      { id: 'app-ambulance', name: 'Medic 3', apparatus_type: 'ambulance', is_active: true, positions: [] },
    ])
  );
  await page.route('**/api/v1/training/shift-reports/batch', async (route) => {
    const body = route.request().postDataJSON() as { crew_member_ids: string[]; hours_on_shift: number };
    state.batches.push(body);
    state.filed = body.crew_member_ids.map((id, i) => {
      const member = CREW.find((m) => m.user_id === id);
      return {
        id: `r-new-${i}`,
        organization_id: 'org-demo',
        shift_id: ENGINE.id,
        shift_date: ENGINE.shift_date,
        trainee_id: id,
        officer_id: TEST_USER.id,
        trainee_name: member?.user_name ?? '',
        officer_name: 'Alex Tester',
        shift_label: 'E-1 — Engine 1',
        hours_on_shift: body.hours_on_shift,
        calls_responded: member?.calls_responded ?? 0,
        review_status: 'pending_review',
        trainee_acknowledged: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    });
    return json(route, { created: state.filed.length, skipped: 0, report_ids: state.filed.map((r) => r.id) }, 201);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-reports-00-completion', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto('/scheduling?tab=shift-reports');

  const main = page.getByRole('main');
  const newReport = main.getByRole('button', { name: 'New report' });
  await newReport.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '16-reports-00-completion', async (shot) => {
    await shot('open', async () => {
      await centre(page, newReport);
      await tap(page, newReport);
      await main.getByText('Select a Shift *').waitFor();
      await main.getByRole('button', { name: /^Engine 1 — / }).waitFor();
    });
    await shot('pick', async () => {
      await tap(page, main.getByRole('button', { name: /^Engine 1 — / }));
      await main.getByText('(4 of 4 selected)').waitFor();
      await settle(page);
    });
    await shot('hours', async () => {
      const hours = main.locator('input[type="number"][step="0.5"]');
      await centre(page, hours);
      await expect(hours).toHaveValue('12');
      const narrative = main.getByPlaceholder('General observations about the shift for leadership review...');
      await tap(page, narrative);
      await narrative.pressSequentially(NARRATIVE, { delay: 20 });
    });
    await shot('crew', async () => {
      const kara = main.getByLabel('Calls for Kara Smithers');
      await centre(page, kara);
      await expect(kara).toHaveValue('3');
      await expect(main.getByText('Trainee — Engine Company Orientation')).toBeVisible();
    });
    await shot('status', async () => {
      await centre(page, main.getByRole('link', { name: 'Continue evaluation for Kara Smithers' }));
      await expect(main.getByRole('link', { name: 'Start evaluation for Taylor Quinn' })).toBeVisible();
      await expect(main.getByText('Not started')).toBeVisible();
    });
    await shot('evaluate', async () => {
      await tap(page, main.getByRole('button', { name: 'Evaluate' }));
      const stars = main.getByRole('radiogroup', { name: 'Performance Rating' });
      await centre(page, stars);
      await tap(page, stars.getByRole('button', { name: '4 stars' }));
      const strength = main.getByPlaceholder('What did they do well?');
      await tap(page, strength);
      await strength.pressSequentially(STRENGTH, { delay: 20 });
      const improve = main.getByPlaceholder('What should they work on?');
      await tap(page, improve);
      await improve.pressSequentially(IMPROVE, { delay: 20 });
    });
    await shot('skills', async () => {
      const pump = main.getByRole('button', { name: 'Pump operations', exact: true });
      await centre(page, pump);
      await tap(page, pump);
      await tap(page, main.getByRole('button', { name: 'Hydrant connection', exact: true }));
      await tap(page, main.getByRole('button', { name: 'Pump operations: score 3 (Competent)' }));
      await tap(page, main.getByRole('button', { name: 'Hydrant connection: score 4 (Proficient)' }));
      await expect(main.getByRole('button', { name: 'Hydrant connection: score 4 (Proficient)' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    });
    await shot(
      'submit',
      async () => {
        await tap(page, main.getByRole('button', { name: /^Submit Reports \(4\)/ }));
        await expect.poll(() => state.batches.length).toBe(1);
        expect(state.batches[0]).toEqual({
          shift_id: ENGINE.id,
          shift_date: ENGINE.shift_date,
          hours_on_shift: 12,
          calls_responded: 0,
          officer_narrative: NARRATIVE,
          crew_member_ids: ['u-john', 'u-kara', 'u-taylor', 'u-pat'],
          trainee_evaluations: [
            {
              user_id: 'u-john',
              performance_rating: 4,
              areas_of_strength: STRENGTH,
              areas_for_improvement: IMPROVE,
              skills_observed: [
                { skill_name: 'Pump operations', demonstrated: true, score: 3 },
                { skill_name: 'Hydrant connection', demonstrated: true, score: 4 },
              ],
              enrollment_id: 'en-u-john',
            },
          ],
          save_as_draft: false,
        });
        await main.getByText('Pending Review').first().waitFor();
        await settle(page);
      },
      async () => {
        await page.goto('/scheduling/admin/settings/shift-reports');
        await page
          .getByRole('navigation', { name: 'Shift report settings sections' })
          .getByRole('button', { name: /^Apparatus Skills/ })
          .waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('settings', async () => {
      await tap(
        page,
        page
          .getByRole('navigation', { name: 'Shift report settings sections' })
          .getByRole('button', { name: /^Apparatus Skills/ })
      );
      await tap(page, main.getByRole('button', { name: /^engine \(/i }));
      await main.getByText('No matching skill evaluation').waitFor();
      await centre(page, main.getByText('Linked to training module'));
    });
  });
});
