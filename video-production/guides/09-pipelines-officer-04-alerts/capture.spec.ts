import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import {
  PHASES,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  REQS,
  inDays,
  json,
  record,
  type ReqKey,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Officer's Guide, Chapters 7 and 8 — "Alerts, Expired
 * Enrollments, and Your Pipeline Routine", on a landscape tablet.
 *
 * The training officer's dashboard holds a falling-behind alert in the
 * backend's own wording (StrugglingMemberService), and opening it lands on
 * the program's Enrollments tab, as its action_url says. The program's
 * deadline reminders are set to 90, 30 and 7 days, only below 80% (the
 * PATCH is asserted). Filtering to Expired finds a recruit whose deadline
 * passed at 88%; Reopen with a new deadline (the POST and date asserted)
 * returns them to Active. The routine and wrap-up play over the roster.
 * Every name is invented. The browser clock is fixed at 7 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 7, 0);
const iso = (d: Date) => d.toISOString();
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;
const YEAR = Number(inDays(0).slice(0, 4));

const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'training.view_all',
  'training.manage',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

type Row = ReturnType<typeof record>;
const KEYS = Object.keys(REQS) as ReqKey[];

interface Member {
  id: string;
  name: string;
  status: string;
  phase: string;
  target: string;
  rows: Row[];
}

// Each member's percentage per requirement, in REQS order.
const member = (slug: string, name: string, status: string, phase: string, target: string, pcts: number[]): Member => ({
  id: `enr-${slug}`,
  name,
  status,
  phase,
  target,
  rows: KEYS.map((k, i) => {
    const pct = pcts[i] ?? 0;
    const r = record(k, pct >= 100 ? 'completed' : pct > 0 ? 'in_progress' : 'not_started', pct, pct >= 100 ? 1 : 0, {
      verified_by: pct >= 100 ? 'officer-1' : null,
      progress_notes: k === 'orientation' && pct >= 100 ? { checklist_done: ['ck-1', 'ck-2', 'ck-3', 'ck-4'] } : null,
    });
    return { ...r, id: `${r.id}-${slug}`, enrollment_id: `enr-${slug}` };
  }),
});

const MORGAN = member(
  'morgan',
  'Morgan Lee',
  'completed',
  'ph-3',
  inDays(-10),
  [100, 100, 100, 100, 100, 100, 100, 100, 100]
);
const RILEY = member(
  'riley',
  'Riley Thompson',
  'active',
  'ph-3',
  inDays(60),
  [100, 100, 100, 100, 100, 100, 100, 50, 0]
);
const JORDAN = member('jordan', 'Jordan Vega', 'active', 'ph-2', inDays(62), [100, 100, 65, 100, 100, 50, 0, 0, 0]);
const SAM = member('sam', 'Sam Okafor', 'active', 'ph-2', inDays(40), [100, 100, 45, 100, 0, 33, 0, 0, 0]);
const DEVON = member(
  'devon',
  'Devon Reyes',
  'expired',
  'ph-3',
  inDays(-3),
  [100, 100, 100, 100, 100, 100, 100, 100, 0]
);
const MEMBERS = [MORGAN, RILEY, JORDAN, SAM, DEVON];

const NEW_DEADLINE = inDays(45);

const state = {
  notificationRead: false,
  programPatch: null as null | Record<string, unknown>,
  reminders: { days_before_deadline: [30, 14, 7] } as Record<string, unknown>,
  warningDays: 30,
  reopened: null as null | { id: string; date: string | undefined },
};

const overall = (m: Member) => Math.round(m.rows.reduce((t, r) => t + r.progress_percentage, 0) / m.rows.length);

const enrollmentOf = (m: Member) => ({
  id: m.id,
  user_id: `u-${m.id}`,
  program_id: PROGRAM.id,
  enrolled_at: stamp(-140),
  target_completion_date: m.target,
  current_phase_id: m.phase,
  current_phase: PHASES.find((p) => p.id === m.phase),
  progress_percentage: m.status === 'completed' ? 100 : overall(m),
  status: m.status,
  deadline_warning_sent: true,
  created_at: stamp(-140),
  updated_at: stamp(-3),
  user_name: m.name,
});

const progressOf = (m: Member) => ({
  enrollment: enrollmentOf(m),
  program: PROGRAM,
  current_phase: PHASES.find((p) => p.id === m.phase),
  requirement_progress: m.rows,
  completed_requirements: m.rows.filter((r) => r.status === 'completed').length,
  total_requirements: m.rows.length,
  next_milestones: [],
  milestones: [],
  is_behind_schedule: false,
  locked_requirements: {},
});

const details = () => ({
  ...PROGRAM,
  active: true,
  is_template: false,
  time_limit_days: 180,
  warning_days_before: state.warningDays,
  reminder_conditions: state.reminders,
  allows_concurrent_enrollment: false,
  prerequisite_programs: [{ id: 'prog-fitness', name: 'Pre-Academy Fitness Course', active: true }],
  prerequisite_program_ids: ['prog-fitness'],
  recert_enabled: false,
  phases: PHASES,
  requirements: Object.values(REQS),
  milestones: [],
  total_requirements: PROGRAM_REQUIREMENTS.length,
  total_required: PROGRAM_REQUIREMENTS.length,
});

const ALERT = {
  id: 'ntf-alert',
  organization_id: 'org-1',
  rule_id: null,
  rule_name: null,
  recipient_id: 'e2e-user-id',
  recipient_email: null,
  recipient_name: null,
  channel: 'in_app',
  category: 'training',
  subject: `Training Alert: ${SAM.name} falling behind`,
  message:
    `${SAM.name} is at ${overall(SAM)}% in '${PROGRAM.name}'. ` +
    `Deadline in 40 days but only ${overall(SAM)}% complete, ` +
    `Requirement '${REQS.hose.name}' has had no progress update in 33 days.`,
  sent_at: iso(zoned(zoneDay(0), 6, 0)),
  delivered: true,
  read: false,
  read_at: null,
  pinned: false,
  error: null,
  action_url: `/training/programs/${PROGRAM.id}?tab=enrollments`,
  metadata: null,
  expires_at: null,
  created_at: iso(zoned(zoneDay(0), 6, 0)),
};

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

const programPath = `/api/v1/training/programs/programs/${PROGRAM.id}`;

async function mockOfficer(page: Page) {
  await page.route('**/api/v1/training/module-config/my-training**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.endsWith('/my-training')) return json(route, { items: [], total: 0, page: 1, page_size: 25, years: [] });
    return json(route, {
      visibility: VISIBILITY,
      hours_summary: {
        total_records: 40,
        total_hours: 212,
        completed_courses: 40,
        year_to_date_courses: 12,
        year_to_date_hours: 58,
        year: YEAR,
        hours_this_month: 6,
      },
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 0 },
      requirements_detail: [],
      optional_requirements_detail: [],
      leaves_of_absence: [],
      leave_month_rule: '',
      training_records: [],
      certifications: [],
      skill_test_expirations: [],
      enrollments: [],
      shift_stats: null,
      shift_reports: [],
      submissions: [],
    });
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
        : { logs: [ALERT], total: 1, skip: 0, limit: 10, next_cursor: null }
    )
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: state.notificationRead ? 0 : 1 })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: state.notificationRead ? {} : { training: 1 } })
  );
  await page.route(`**/api/v1/notifications/my/${ALERT.id}/read`, (route) => {
    state.notificationRead = true;
    return json(route, { ...ALERT, read: true, read_at: NOW.toISOString() });
  });
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 12, shifts: 1, calls: 3 }, months: [], years: [], all_time: { hours: 410 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/events/attendance-petitions/pending**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) => json(route, { totalHours: 0 }));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));

  await page.route(
    (url) => url.pathname === programPath,
    (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        state.programPatch = body;
        state.reminders = (body.reminder_conditions as Record<string, unknown>) ?? state.reminders;
        state.warningDays = Number(body.warning_days_before ?? state.warningDays);
        return json(route, details());
      }
      return json(route, details());
    }
  );
  await page.route(`**${programPath}/phases**`, (route) => json(route, PHASES));
  await page.route(`**${programPath}/requirements**`, (route) => json(route, PROGRAM_REQUIREMENTS));
  await page.route(`**${programPath}/enrollments**`, (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    return json(route, MEMBERS.filter((m) => !status || m.status === status).map(enrollmentOf));
  });
  await page.route('**/api/v1/training/programs/enrollments/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/enrollments/me')) return json(route, []);
    const m = MEMBERS.find((x) => path.includes(`/enrollments/${x.id}`));
    if (!m) return route.fallback();
    if (path.endsWith('/reopen')) {
      const body = route.request().postDataJSON() as { target_completion_date?: string };
      state.reopened = { id: m.id, date: body.target_completion_date };
      m.status = 'active';
      if (body.target_completion_date) m.target = body.target_completion_date;
      return json(route, enrollmentOf(m));
    }
    return json(route, progressOf(m));
  });
  await page.route('**/api/v1/training/programs/programs?**', (route) =>
    json(route, [details(), { ...details(), id: 'prog-fitness', name: 'Pre-Academy Fitness Course' }])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 09-pipelines-officer-04-alerts', async ({ page }) => {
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
  await mockOfficer(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const alert = main.getByText(ALERT.subject).first();
  const editor = page.getByRole('dialog', { name: 'Edit pipeline details' });
  const modal = page.getByRole('dialog', { name: /^Progress —/ });
  const scrollTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(500);
  };

  await recordShots(page, '09-pipelines-officer-04-alerts', async (shot) => {
    await shot('alert', async () => {
      await page.waitForTimeout(900);
      await centre(page, alert);
    });
    await shot('both', async () => {
      await centre(page, main.getByText(/has had no progress update in 33 days/).first());
    });
    await shot('open', async () => {
      await tap(page, alert);
      await page.waitForURL(`**/training/programs/${PROGRAM.id}?tab=enrollments`);
      await settle(page);
      if (!state.notificationRead) throw new Error('opening the alert did not mark it read');
      await main.getByText(SAM.name).waitFor();
    });
    await shot('noise', async () => {
      await centre(page, main.getByText(SAM.name));
    });
    await shot('schedule', async () => {
      await scrollTop();
      await tap(page, main.getByRole('button', { name: 'Edit', exact: true }));
      await editor.waitFor();
      const first = editor.locator('#ep-warn');
      await centre(page, first);
      await tap(page, first);
      await first.fill('90');
      await page.waitForTimeout(300);
      const days = editor.locator('#ep-warn-extra');
      await tap(page, days);
      await days.fill('');
      await days.pressSequentially('90, 30, 7', { delay: 60 });
    });
    await shot('below', async () => {
      const below = editor.locator('#ep-warn-below');
      await centre(page, below);
      await tap(page, below);
      await below.pressSequentially('80', { delay: 80 });
      await page.waitForTimeout(800);
      await tap(page, editor.getByRole('button', { name: 'Save' }));
      await editor.waitFor({ state: 'hidden' });
      const sent = state.programPatch;
      const reminders = sent?.reminder_conditions as Record<string, unknown> | undefined;
      if (
        sent?.warning_days_before !== 90 ||
        JSON.stringify(reminders?.days_before_deadline) !== '[90,30,7]' ||
        reminders?.send_if_below_percentage !== 80
      )
        throw new Error(`program patch ${JSON.stringify(sent)}`);
    });
    await shot('expired', async () => {
      await centre(page, main.locator('#enrollment-status'));
      await main.locator('#enrollment-status').selectOption('expired');
      await main.getByText(DEVON.name).waitFor();
      await page.waitForTimeout(600);
      await centre(page, main.getByText(DEVON.name));
    });
    await shot('reopen', async () => {
      await tap(page, main.getByRole('button', { name: `Manage progress for ${DEVON.name}` }));
      await modal.getByText('Deadline passed').waitFor();
      const date = modal.locator('#reopen-deadline');
      await centre(page, date);
      await date.fill(NEW_DEADLINE);
      await page.waitForTimeout(700);
      await tap(page, modal.getByRole('button', { name: 'Reopen enrollment' }));
      await page.getByText('Reopened with a new deadline').first().waitFor();
      if (state.reopened?.id !== DEVON.id || state.reopened.date !== NEW_DEADLINE)
        throw new Error(`reopen ${JSON.stringify(state.reopened)}`);
    });
    await shot('kept', async () => {
      await modal.getByText('Deadline passed').waitFor({ state: 'hidden' });
      await centre(page, modal.getByText(REQS.livefire.name));
    });
    await shot('weekly', async () => {
      await tap(page, modal.getByRole('button', { name: 'Done' }));
      await modal.waitFor({ state: 'hidden' });
      await main.locator('#enrollment-status').selectOption('');
      await main.getByText(JORDAN.name).waitFor();
      await page.waitForTimeout(600);
      await centre(page, main.getByText(JORDAN.name));
    });
    await shot('sessions', async () => {
      await centre(page, main.getByText(SAM.name));
    });
    await shot('gates', async () => {
      await centre(page, main.getByText(RILEY.name));
    });
    await shot('wrap', async () => {
      await scrollTop();
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
