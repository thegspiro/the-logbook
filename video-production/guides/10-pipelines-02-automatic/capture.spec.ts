import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import {
  ENROLLMENT_ID,
  MY_TRAINING_ENROLLMENT,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  PROGRESS,
  inDays,
  json,
  mockPipeline,
  req,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Member's Guide, Chapters 3 and 4 — "What Moves Your
 * Progress", on a landscape tablet.
 *
 * The same recruit as Chapters 1 and 2, with two more Phase 2 requirements: a
 * drill-attendance requirement, and an apparatus checklist whose steps the
 * member may report done. The events list carries one drill that counts
 * toward attendance and one that does not. Ticking a checklist step sends it
 * for validation (asserted), and a self-reported course is submitted with a
 * certificate attached (asserted). The certificate is a few invented bytes.
 * The browser clock is fixed at 6 PM on the render day.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 18, 0);
const YEAR = Number(inDays(0).slice(0, 4));
const iso = (d: Date) => d.toISOString();

const PERMISSIONS = ['members.view', 'organization.view', 'events.view', 'training.view', 'scheduling.view'];

const DRILLS = req('rq-drills', 'Monthly Drill Attendance', 'session_attendance');
const APPARATUS = req('rq-apparatus', 'Apparatus Familiarization', 'checklist', {
  checklist_items: [
    { id: 'ap-1', text: 'Engine 1 compartment walk-through', member_visible: true, member_can_complete: true },
    { id: 'ap-2', text: 'Pump panel basics with the engineer', member_visible: true, member_can_complete: true },
    { id: 'ap-3', text: 'Ladder 1 tool inventory', member_visible: true, member_can_complete: true },
  ],
});

const extraLink = (r: typeof DRILLS, i: number) => ({
  id: `pr-${r.id}`,
  program_id: PROGRAM.id,
  phase_id: 'ph-2',
  requirement_id: r.id,
  is_required: true,
  is_prerequisite: false,
  sort_order: 20 + i,
  created_at: '2026-01-01T00:00:00Z',
  requirement: r,
});

const progressRecord = (r: typeof DRILLS, status: string, pct: number, notes: Record<string, unknown> | null) => ({
  id: `rp-${r.id}`,
  enrollment_id: ENROLLMENT_ID,
  requirement_id: r.id,
  status,
  progress_value: 0,
  progress_percentage: pct,
  progress_notes: notes,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  requirement: r,
});

const state = {
  claimed: [] as string[],
  claimBody: null as Record<string, unknown> | null,
  submission: null as string | null,
};

const apparatusRecord = () =>
  progressRecord(APPARATUS, 'in_progress', 33, { checklist_done: ['ap-1'], checklist_claimed: state.claimed });

const progress = () => {
  const base = PROGRESS.requirement_progress;
  const examAt = base.findIndex((r) => r.requirement_id === 'rq-exam');
  const rows = [
    ...base.slice(0, examAt),
    progressRecord(DRILLS, 'in_progress', 60, null),
    apparatusRecord(),
    ...base.slice(examAt),
  ];
  return { ...PROGRESS, requirement_progress: rows, total_requirements: 11 } as unknown as typeof PROGRESS;
};

const LINKS = [...PROGRAM_REQUIREMENTS, extraLink(DRILLS, 0), extraLink(APPARATUS, 1)];

const event = (id: string, title: string, offset: number, mandatory: boolean, counts: boolean, type = 'training') => {
  const start = zoned(zoneDay(offset), 19, 0);
  const end = zoned(zoneDay(offset), 21, 0);
  return {
    id,
    title,
    description: null,
    event_type: type,
    start_datetime: iso(start),
    end_datetime: iso(end),
    location_name: 'Station 1',
    requires_rsvp: true,
    is_mandatory: mandatory,
    counts_toward_attendance: counts,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: 9,
    occupied_seats: 9,
    waitlist_count: 0,
    max_attendees: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: null,
    rsvp_deadline: null,
    check_in_opens_at: iso(new Date(start.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(end),
    user_attended: false,
    credited_hours: null,
  };
};

const EVENTS = [
  event('evt-drill', 'Monday Night Drill: Ladder Operations', 3, true, true),
  event('evt-hose', 'Annual Hose Testing Detail', 5, true, false),
  event('evt-breakfast', 'Pancake Breakfast', 8, false, false, 'social'),
];

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: true,
  show_pipeline_progress: true,
  show_requirement_details: true,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: true,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const submissions: Record<string, unknown>[] = [];

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 18,
    total_hours: 64,
    completed_courses: 18,
    year_to_date_courses: 18,
    year_to_date_hours: 64,
    year: YEAR,
  },
  requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 0 },
  requirements_detail: [],
  optional_requirements_detail: [],
  leaves_of_absence: [],
  leave_month_rule: '',
  training_records: [],
  certifications: [],
  skill_test_expirations: [],
  enrollments: [MY_TRAINING_ENROLLMENT],
  shift_stats: null,
  shift_reports: [],
  submissions,
});

async function mockMember(page: Page) {
  await page.route('**/api/v1/training/module-config/my-training**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/my-training')) return json(route, myTraining());
    return json(route, { items: [], total: 0, page: 1, page_size: 25, years: [] });
  });
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/training/shift-evaluations/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/cohorts/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention**', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/config**', (route) =>
    json(route, {
      require_approval: true,
      allowed_training_types: null,
      max_hours_per_submission: null,
      member_instructions: null,
      field_config: {},
    })
  );
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/courses**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/crew/context**', (route) => json(route, { can_record: false }));
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, submissions));
  await page.route('**/api/v1/training/submissions/with-attachment', (route) => {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    state.submission = body;
    const created = {
      id: 'sub-1',
      course_name: 'CPR / BLS Provider Renewal',
      training_type: 'refresher',
      completion_date: inDays(-6),
      hours_completed: 4,
      status: 'pending_review',
      submitted_at: NOW.toISOString(),
      attachments: [{ id: 'att-1', file_name: 'cpr-card.pdf', content_type: 'application/pdf', size: 512 }],
      file_removals: [],
      reviewer_notes: null,
      reviewed_at: null,
    };
    submissions.unshift(created);
    return json(route, created, 201);
  });
  await page.route('**/api/v1/training/programs/progress/rp-rq-apparatus', (route) => {
    state.claimBody = route.request().postDataJSON() as Record<string, unknown>;
    state.claimed = (state.claimBody.checklist_claimed as string[] | undefined) ?? [];
    return json(route, apparatusRecord());
  });
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, new URL(route.request().url()).searchParams.has('end_before') ? [] : EVENTS)
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/events/attendance-petitions/pending**', (route) => json(route, []));
  await mockPipeline(page, progress, LINKS);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 10-pipelines-02-automatic', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockMember(page);
  await page.goto(`/training/my-progress/${ENROLLMENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const trainingLink = async (name: string) => {
    const link = menuEntry(nav, { name, exact: true });
    if (!(await link.isVisible())) {
      await tap(page, menuEntry(nav, { name: 'Training', exact: true }));
      await page.waitForTimeout(400);
    }
    await tap(page, link);
  };
  const openProgress = async () => {
    await page.goto(`/training/my-progress/${ENROLLMENT_ID}`);
    await settle(page);
  };

  await recordShots(page, '10-pipelines-02-automatic', async (shot) => {
    await shot('auto', async () => {
      await centre(page, main.getByText('26 / 40 hrs', { exact: false }).first());
    });
    await shot('shifts', async () => {
      await centre(page, main.getByText('3 / 6 shifts', { exact: false }).first());
    });
    await shot('skills', async () => {
      await centre(page, main.getByText('Ladder Raises').first());
    });
    await shot('sessions', async () => {
      await centre(page, main.getByText('Monthly Drill Attendance').first());
      await main.getByText('Attend the required training sessions').first().waitFor();
    });
    await shot('badge', async () => {
      await tap(page, menuEntry(nav, { name: 'Events', exact: true }));
      await page.waitForURL('**/events');
      await settle(page);
      await centre(page, main.getByText('Counts toward attendance').first());
    });
    await shot('waiting', async () => {
      await offCamera(openProgress);
      const step = main.getByRole('checkbox', { name: 'Report Pump panel basics with the engineer complete' });
      await centre(page, step);
      await page.waitForTimeout(800);
      await tap(page, step);
      await main.getByText('— awaiting officer validation', { exact: false }).first().waitFor();
      const sent = state.claimBody?.checklist_claimed;
      if (JSON.stringify(sent) !== JSON.stringify(['ap-2'])) throw new Error(`claimed ${JSON.stringify(sent)}`);
    });
    await shot('patience', async () => {
      await page.waitForTimeout(400);
    });
    await shot('submit', async () => {
      await trainingLink('Submit Training');
      await page.waitForURL('**/training/submit');
      await settle(page);
    });
    await shot('form', async () => {
      const course = page.locator('#course-name');
      await tap(page, course);
      await course.pressSequentially('CPR / BLS Provider Renewal', { delay: 28 });
      await page.locator('#training-type').selectOption('refresher');
      await page.locator('#completion-date').fill(inDays(-6));
      await page.locator('#start-time').fill('09:00');
      await tap(page, main.getByRole('button', { name: '4h', exact: true }));
      const instructor = page.locator('#instructor');
      await tap(page, instructor);
      await instructor.pressSequentially('County EMS Academy', { delay: 24 });
      const covered = page.locator('#description');
      await tap(page, covered);
      await covered.pressSequentially('Adult, child and infant CPR, and AED use.', { delay: 20 });
      await page.waitForTimeout(300);
    });
    await shot('attach', async () => {
      const file = page.locator('#training-attachment');
      await centre(page, file.locator('xpath=..'));
      await file.setInputFiles({
        name: 'cpr-card.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% invented certificate for a video\n%%EOF\n'),
      });
      await main.getByText('cpr-card.pdf').first().waitFor();
      await page.waitForTimeout(900);
      await tap(page, page.getByRole('button', { name: 'Submit', exact: true }).last());
      await main.getByText('Training Submitted').first().waitFor({ timeout: 15_000 });
      if (!state.submission?.includes('cpr-card.pdf') || !state.submission.includes('CPR / BLS Provider Renewal'))
        throw new Error('the submission did not carry the course and its certificate');
    });
    await shot('pending', async () => {
      await trainingLink('My Training');
      await page.waitForURL('**/training/my-training');
      await settle(page);
      const self = main.getByRole('button', { name: /^Self-Reported Training/ }).first();
      await centre(page, self);
      await tap(page, self);
      await page.waitForTimeout(500);
      await centre(page, main.getByText(/Pending review/i).first());
    });
    await shot('rule', async () => {
      await page.waitForTimeout(400);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
