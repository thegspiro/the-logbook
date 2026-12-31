import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import {
  ENROLLMENT,
  ENROLLMENT_ID,
  MILESTONES,
  MY_TRAINING_ENROLLMENT,
  PHASES,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  PROGRESS,
  inDays,
  json,
  mockPipeline,
  record,
  req,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Member's Guide, Chapters 5 and 6 — "Staying on Pace,
 * and Moving Forward", on a landscape tablet.
 *
 * The same recruit, now 24 days from the deadline at 58% with ride-alongs
 * stalled, so the falling-behind notice is waiting on the dashboard; it opens
 * the progress view, which reads Behind schedule. Phase 2 also holds a task
 * book: six steps signed off and two the officer records. My Training then
 * shows the enrollment Expired. A live-fire session RSVP answers 409
 * phase_gate first and is retried with the override (asserted). The member
 * then advances to Phase 3, and leaves the program (asserted). The notice's
 * wording is the backend's own (struggling_member_service), and the phase
 * warning's is event_service's. The browser clock is fixed at 7 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 7, 0);
const YEAR = Number(inDays(0).slice(0, 4));
const iso = (d: Date) => d.toISOString();

const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

const TASKBOOK_ITEMS = [
  {
    id: 'tb-1',
    text: 'Don full PPE and SCBA in under two minutes',
    member_visible: true,
    member_can_complete: false,
  },
  { id: 'tb-2', text: 'Start and run every portable pump', member_visible: true, member_can_complete: false },
  { id: 'tb-3', text: 'Pack and load a 200 ft cross-lay', member_visible: true, member_can_complete: false },
  {
    id: 'tb-4',
    text: 'Throw a 24 ft extension ladder with a partner',
    member_visible: true,
    member_can_complete: false,
  },
  { id: 'tb-5', text: 'Locate every hydrant in first due', member_visible: true, member_can_complete: false },
  { id: 'tb-6', text: 'Daily apparatus check with the engineer', member_visible: true, member_can_complete: false },
  { id: 'tb-7', text: 'Background check', member_visible: false, member_can_complete: false },
  { id: 'tb-8', text: 'Officer interview', member_visible: false, member_can_complete: false },
];

const TASKBOOK = req('rq-taskbook', 'Probationary Task Book', 'checklist', { checklist_items: TASKBOOK_ITEMS });

const TASKBOOK_LINK = {
  id: 'pr-taskbook',
  program_id: PROGRAM.id,
  phase_id: 'ph-2',
  requirement_id: TASKBOOK.id,
  is_required: true,
  is_prerequisite: false,
  sort_order: 20,
  created_at: '2026-01-01T00:00:00Z',
  requirement: TASKBOOK,
};
const LINKS = [...PROGRAM_REQUIREMENTS, TASKBOOK_LINK];

const taskbook = (done: string[]) => ({
  id: 'rp-taskbook',
  enrollment_id: ENROLLMENT_ID,
  requirement_id: TASKBOOK.id,
  status: done.length === 8 ? 'completed' : 'in_progress',
  progress_value: done.length,
  progress_percentage: Math.round((done.length / 8) * 100),
  progress_notes: { checklist_done: done },
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  requirement: TASKBOOK,
});

const withTaskbook = (rows: ReturnType<typeof record>[], done: string[]) => {
  const at = rows.findIndex((r) => r.requirement_id === 'rq-exam');
  return [...rows.slice(0, at), taskbook(done), ...rows.slice(at)];
};

const state = {
  stage: 'behind' as 'behind' | 'expired' | 'advanced',
  notificationRead: false,
  rsvpCalls: [] as string[],
  going: false,
  withdrawn: false,
};

const behind = () => ({
  ...PROGRESS,
  enrollment: { ...ENROLLMENT, target_completion_date: inDays(24) },
  requirement_progress: withTaskbook(PROGRESS.requirement_progress, ['tb-1', 'tb-2', 'tb-3', 'tb-4', 'tb-5', 'tb-6']),
  total_requirements: 10,
  time_remaining_days: 24,
  is_behind_schedule: true,
});

const advanced = () => {
  const finished = PROGRESS.requirement_progress.map((r) => {
    if (r.requirement_id === 'rq-hours') return record('hours', 'completed', 100, 40, { verified_by: 'officer-1' });
    if (r.requirement_id === 'rq-rides') return record('rides', 'completed', 100, 6, { verified_by: 'officer-1' });
    if (r.requirement_id === 'rq-exam')
      return record('exam', 'completed', 100, 1, { progress_notes: { latest_score: 84 }, verified_by: 'officer-1' });
    return r;
  });
  return {
    ...PROGRESS,
    enrollment: {
      ...ENROLLMENT,
      current_phase_id: 'ph-3',
      current_phase: PHASES[2],
      progress_percentage: 80,
      target_completion_date: inDays(24),
    },
    current_phase: PHASES[2],
    requirement_progress: withTaskbook(
      finished,
      TASKBOOK_ITEMS.map((i) => i.id)
    ),
    completed_requirements: 8,
    total_requirements: 10,
    milestones: MILESTONES.map((m) => ({
      ...m,
      reached: true,
      percentage_met: true,
      reached_at: `${inDays(-1)}T15:00:00Z`,
    })),
    time_remaining_days: 24,
    is_behind_schedule: false,
    locked_requirements: PROGRESS.locked_requirements,
  };
};

const progress = () => (state.stage === 'advanced' ? advanced() : behind()) as unknown as typeof PROGRESS;

const NOTICE = {
  id: 'ntf-behind',
  organization_id: 'org-1',
  rule_id: null,
  rule_name: null,
  recipient_id: 'e2e-user-id',
  recipient_email: null,
  recipient_name: null,
  channel: 'in_app',
  category: 'training',
  subject: `You're falling behind in ${PROGRAM.name}`,
  message:
    `You're 58% through ${PROGRAM.name}. Deadline in 24 days but only 58% complete, ` +
    `Requirement 'Ride-Along Shifts' has had no progress update in 34 days. ` +
    `Reach out to a training officer if you need help catching up.`,
  sent_at: iso(zoned(zoneDay(0), 6, 0)),
  delivered: true,
  read: false,
  read_at: null,
  pinned: false,
  error: null,
  action_url: `/training/my-progress/${ENROLLMENT_ID}`,
  metadata: null,
  expires_at: null,
  created_at: iso(zoned(zoneDay(0), 6, 0)),
};

const event = (id: string, title: string, offset: number, mandatory: boolean, counts: boolean) => {
  const start = zoned(zoneDay(offset), 8, 0);
  const end = zoned(zoneDay(offset), 16, 0);
  return {
    id,
    title,
    description: null,
    event_type: 'training',
    start_datetime: iso(start),
    end_datetime: iso(end),
    location_name: 'Regional Burn Building',
    requires_rsvp: true,
    is_mandatory: mandatory,
    counts_toward_attendance: counts,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: 7,
    occupied_seats: 7,
    waitlist_count: 0,
    max_attendees: 16,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: null as string | null,
    rsvp_deadline: null,
    check_in_opens_at: iso(new Date(start.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(end),
    user_attended: false,
    credited_hours: null,
  };
};

const events = () => {
  const burn = event('evt-burn', 'Live Fire Evolutions: Burn Building, Day 1', 4, false, false);
  if (state.going) {
    burn.user_rsvp_status = 'going';
    burn.going_count = 8;
    burn.occupied_seats = 8;
  }
  return [burn];
};

const PHASE_WARNING =
  'This session is part of Phase 3 (Live Fire & Certification), but you are currently in Phase 2 (Firefighter Fundamentals).';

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

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 18,
    total_hours: 64,
    completed_courses: 18,
    year_to_date_courses: 18,
    year_to_date_hours: 64,
    year: YEAR,
    hours_this_month: 9,
  },
  requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 0 },
  requirements_detail: [],
  optional_requirements_detail: [],
  leaves_of_absence: [],
  leave_month_rule: '',
  training_records: [],
  certifications: [],
  skill_test_expirations: [],
  enrollments: state.withdrawn
    ? []
    : [
        state.stage === 'expired'
          ? { ...MY_TRAINING_ENROLLMENT, status: 'expired', target_completion_date: inDays(-2) }
          : MY_TRAINING_ENROLLMENT,
      ],
  shift_stats: null,
  shift_reports: [],
  submissions: [],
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
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/crew/context**', (route) => json(route, { can_record: false }));
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path.endsWith('/unread-count') ? json(route, { unread_count: 0 }) : json(route, []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(
      route,
      state.notificationRead
        ? { logs: [], total: 0, skip: 0, limit: 10, next_cursor: null }
        : { logs: [NOTICE], total: 1, skip: 0, limit: 10, next_cursor: null }
    )
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: state.notificationRead ? 0 : 1 })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: state.notificationRead ? {} : { training: 1 } })
  );
  await page.route(`**/api/v1/notifications/my/${NOTICE.id}/read`, (route) => {
    state.notificationRead = true;
    return json(route, { ...NOTICE, read: true, read_at: NOW.toISOString() });
  });
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 24, shifts: 2, calls: 5 }, months: [], years: [], all_time: { hours: 96 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, new URL(route.request().url()).searchParams.has('end_before') ? [] : events())
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/events/attendance-petitions/pending**', (route) => json(route, []));
  await page.route('**/api/v1/events/evt-burn/rsvp**', (route) => {
    const override = new URL(route.request().url()).searchParams.get('override');
    state.rsvpCalls.push(override ?? 'none');
    if (override !== 'true')
      return json(route, { detail: { warning_type: 'phase_gate', message: PHASE_WARNING } }, 409);
    state.going = true;
    return json(route, {
      id: 'rsvp-1',
      event_id: 'evt-burn',
      user_id: 'e2e-user-id',
      status: 'going',
      guest_count: 0,
      responded_at: NOW.toISOString(),
      checked_in: false,
    });
  });
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) => json(route, { totalHours: 0 }));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));
  await page.route(`**/api/v1/training/programs/enrollments/${ENROLLMENT_ID}/withdraw`, (route) => {
    state.withdrawn = true;
    return json(route, { ...ENROLLMENT, status: 'withdrawn' });
  });
  await mockPipeline(page, progress, LINKS);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 10-pipelines-03-pace', async ({ page }) => {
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
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const notice = main.getByText(NOTICE.subject).first();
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

  await recordShots(page, '10-pipelines-03-pace', async (shot) => {
    await shot('nudge', async () => {
      await page.waitForTimeout(900);
      await centre(page, notice);
    });
    await shot('heads', async () => {
      await centre(page, main.getByText(/Reach out to a training officer/).first());
    });
    await shot('deadline', async () => {
      await tap(page, notice);
      await page.waitForURL(`**/training/my-progress/${ENROLLMENT_ID}`);
      await settle(page);
      if (!state.notificationRead) throw new Error('opening the notice did not mark it read');
      await main.getByText('Behind schedule').waitFor();
      await main.getByText('24 days left').waitFor();
    });
    await shot('milestone', async () => {
      await centre(page, main.getByText('Cleared for live fire').first());
    });
    await shot('expired', async () => {
      state.stage = 'expired';
      await trainingLink('My Training');
      await page.waitForURL('**/training/my-training');
      await settle(page);
      await centre(page, main.getByText('Pipeline Progress').first());
      await main.getByText('Expired', { exact: true }).first().waitFor();
    });
    await shot('reopen', async () => {
      await centre(page, main.getByText(/Ladder Raises · 100%/).first());
    });
    await shot('checklist', async () => {
      state.stage = 'behind';
      await offCamera(openProgress);
      await centre(page, main.getByText('Probationary Task Book').first());
      await main.getByText('Don full PPE and SCBA in under two minutes').waitFor();
    });
    await shot('count', async () => {
      await centre(page, main.getByText('6 / 8 steps', { exact: false }).first());
    });
    await shot('hidden', async () => {
      await centre(page, main.getByText('+ 2 more steps your officer records').first());
    });
    await shot('ahead', async () => {
      await tap(page, menuEntry(nav, { name: 'Events', exact: true }));
      await page.waitForURL('**/events');
      await settle(page);
      const card = main.getByText('Live Fire Evolutions: Burn Building, Day 1').first();
      await centre(page, card);
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: /^going$/i }).first());
      await page.getByRole('dialog').getByText('currently in Phase 2', { exact: false }).waitFor();
    });
    await shot('anyway', async () => {
      await page.waitForTimeout(1200);
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'RSVP', exact: true }));
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      // The dialog closes before the second request goes out.
      await expect.poll(() => state.rsvpCalls).toEqual(['none', 'true']);
      await page.waitForTimeout(800);
    });
    await shot('advance', async () => {
      state.stage = 'advanced';
      await offCamera(openProgress);
      await main.getByText('8/10 requirements complete').waitFor();
      await centre(page, main.getByText('You are here').first());
    });
    await shot('signoff', async () => {
      await centre(page, main.getByText('Phase 3: Live Fire & Certification').first());
    });
    await shot('leave', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Leave program' }).first());
      await page.getByRole('dialog').getByText('Leave this program?').waitFor();
    });
    await shot('left', async () => {
      await page.waitForTimeout(1500);
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Leave program' }));
      await page.getByText('You have left this program').first().waitFor();
      if (!state.withdrawn) throw new Error('leaving did not withdraw the enrollment');
      await page.waitForURL('**/training**');
      await settle(page);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
