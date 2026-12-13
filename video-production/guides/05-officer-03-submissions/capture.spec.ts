import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 1, Chapter 4 — "Member Submissions and Fixing
 * Mistakes", on a landscape tablet.
 *
 * Three members' self-reported training waits in Training Admin › Records ›
 * Submissions to Review. The officer opens Kara Smithers' CPR class (start
 * time and attached certificate shown) and approves it (the review POST is
 * asserted to carry only the approve action), sends John Smith's hazmat
 * refresher back for its missing certificate (asserted: revision_requested
 * with the note) and rejects Riley Park's pump drill as already credited
 * (asserted: reject with the reason). On Kara's Training History they correct
 * a drill entered as thirty hours instead of three (the PATCH is asserted to
 * carry every field the editor owns, and the note as the `reason` query) and
 * void a workshop approved by mistake (the DELETE is asserted to carry the
 * reason), which then reads as voided with its reason. Every name, number and
 * file name is invented, and no certificate file is ever fetched.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-demo';

const REVISION_NOTE = 'Please attach your course completion certificate, then submit it again.';
const REJECT_REASON = 'This drill is already on your record from attendance, so it would count twice.';
const EDIT_NOTE = 'Corrected the hours. The drill ran three hours, not thirty.';
const VOID_REASON = 'Approved by mistake. This workshop was cancelled and will be rescheduled.';

// Dates this year, in the zone the page renders in, so Training History's
// default "This Year" period lists every record whenever the capture runs.
const YEAR_START = `${dayKey(zoneDay()).slice(0, 4)}-01-02`;
const recent = (n: number) => {
  const day = dayKey(zoneDay(-n));
  return day < YEAR_START ? YEAR_START : day;
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const inYears = (n: number) => dayKey(zoneDay(365 * n));

interface Submission {
  id: string;
  organization_id: string;
  submitted_by: string;
  submitter_name: string;
  course_name: string;
  training_type: string;
  description?: string;
  completion_date: string;
  start_time?: string;
  hours_completed: number;
  credit_hours: number;
  instructor?: string;
  location?: string;
  certification_number?: string;
  issuing_agency?: string;
  expiration_date?: string;
  attachments: { index: number; id: string; file_name: string; file_type: string; uploaded_at: string }[];
  status: string;
  reviewer_notes?: string;
  training_record_id?: string;
  submitted_at: string;
  updated_at: string;
}

function submission(
  id: string,
  who: string,
  name: string,
  course: string,
  type: string,
  age: number,
  hours: number,
  extra: Partial<Submission> = {}
): Submission {
  return {
    id,
    organization_id: ORG,
    submitted_by: who,
    submitter_name: name,
    course_name: course,
    training_type: type,
    completion_date: recent(age),
    hours_completed: hours,
    credit_hours: hours,
    attachments: [],
    status: 'pending_review',
    submitted_at: daysAgo(age - 1),
    updated_at: daysAgo(age - 1),
    ...extra,
  };
}

interface TrainingRecord {
  id: string;
  organization_id: string;
  user_id: string;
  course_name: string;
  training_type: string;
  completion_date: string;
  expiration_date?: string | null;
  hours_completed: number;
  credit_hours: number;
  certification_number?: string | null;
  issuing_agency?: string;
  instructor?: string;
  status: string;
  source: string;
  source_label: string;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  created_at: string;
  updated_at: string;
}

function record(id: string, course: string, type: string, age: number, hours: number): TrainingRecord {
  return {
    id,
    organization_id: ORG,
    user_id: 'u-kara',
    course_name: course,
    training_type: type,
    completion_date: recent(age),
    hours_completed: hours,
    credit_hours: hours,
    status: 'completed',
    source: 'logbook',
    source_label: 'The Logbook',
    created_at: daysAgo(age),
    updated_at: daysAgo(age),
  };
}

const state = {
  submissions: [
    submission('s-kara', 'u-kara', 'Kara Smithers', 'CPR and AED Recertification', 'certification', 3, 4, {
      start_time: '18:30:00',
      instructor: 'Dana Whitfield',
      location: 'County Community Center',
      certification_number: 'CPR-48213',
      issuing_agency: 'County Health Training Council',
      expiration_date: inYears(2),
      description: 'Evening recertification class taken on my own time.',
      attachments: [
        {
          index: 0,
          id: 'att-kara-1',
          file_name: 'cpr-card-kara-smithers.png',
          file_type: 'image/png',
          uploaded_at: daysAgo(2),
        },
      ],
    }),
    submission('s-john', 'u-john', 'John Smith', 'Hazardous Materials Operations Refresher', 'refresher', 5, 8, {
      start_time: '08:00:00',
      location: 'Regional Fire Academy',
      description: 'Two day refresher at the academy.',
    }),
    submission('s-riley', 'u-riley', 'Riley Park', 'Saturday Pump Drill', 'skills_practice', 6, 3, {
      start_time: '09:00:00',
      location: 'Station 2',
    }),
  ],
  records: [
    record('rec-engine', 'Engine Company Operations Drill', 'skills_practice', 9, 30),
    record('rec-extrication', 'Vehicle Extrication Workshop', 'specialty', 16, 8),
    record('rec-hazmat', 'Hazardous Materials Awareness Refresher', 'refresher', 40, 2),
    record('rec-ladder', 'Ladder Operations', 'skills_practice', 61, 3),
    record('rec-bloodborne', 'Bloodborne Pathogens Annual Review', 'continuing_education', 83, 1),
  ],
  reviews: [] as { submission: string; body: Record<string, unknown> }[],
  patches: [] as { record: string; reason: string | null; body: Record<string, unknown> }[],
  voids: [] as { record: string; reason: string | null }[],
};

const pending = () => state.submissions.filter((s) => s.status === 'pending_review');

const CONFIG = {
  id: 'cfg-demo',
  organization_id: ORG,
  require_approval: true,
  auto_approve_under_hours: null,
  approval_deadline_days: 14,
  notify_officer_on_submit: true,
  notify_member_on_decision: true,
  field_config: {},
  max_hours_per_submission: null,
  member_instructions: null,
  attachment_retention_days: null,
  created_at: daysAgo(200),
  updated_at: daysAgo(30),
};

/** The hub's summary, with the queue's attention item counted from the mock. */
function summary() {
  const waiting = pending();
  const attention = waiting.length
    ? [
        {
          key: 'pending_submissions',
          title: `${waiting.length} training ${waiting.length === 1 ? 'submission' : 'submissions'} awaiting approval`,
          detail: `oldest waiting 5 days · ${waiting.reduce((sum, s) => sum + s.hours_completed, 0)} hours total`,
          actionLabel: 'Review queue',
          href: '/training/admin?page=records&tab=submissions',
          severity: 'critical',
          count: waiting.length,
          oldestAgeDays: 5,
        },
      ]
    : [];
  return {
    moduleKey: 'training',
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      { key: 'compliance_rate', label: 'Compliance', value: '88%', context: '37 of 42 members', fixed: false },
      { key: 'hours_this_quarter', label: 'Hours this quarter', value: '1,240', context: 'since Oct 1', fixed: false },
      { key: 'active_programs', label: 'Active programs', value: '3', context: 'open for enrollment', fixed: false },
      {
        key: 'needs_attention',
        label: 'Needs attention',
        value: String(attention.length),
        context: attention.length ? 'oldest 5 days' : 'nothing waiting',
        fixed: true,
      },
    ],
    attention,
  };
}

/** Every Self-Report endpoint Submissions to Review reads or writes. */
async function submissions(route: Route) {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace(/^.*\/training\/submissions/, '');
  const method = request.method();

  if (path === '/config') return json(route, CONFIG);
  if (path === '/pending/count') return json(route, { pending_count: pending().length });
  if (path === '/pending') return json(route, pending());
  if (path === '/all') return json(route, state.submissions);

  const review = path.match(/^\/([^/]+)\/review$/);
  if (review && method === 'POST') {
    const id = review[1] ?? '';
    const body = request.postDataJSON() as { action: string; reviewer_notes?: string };
    state.reviews.push({ submission: id, body });
    const target = state.submissions.find((s) => s.id === id);
    if (!target) return json(route, { detail: 'Submission not found' }, 404);
    target.status =
      body.action === 'approve' ? 'approved' : body.action === 'reject' ? 'rejected' : 'revision_requested';
    if (body.reviewer_notes) target.reviewer_notes = body.reviewer_notes;
    // As _create_record_from_submission does: the approval writes the
    // member's training record.
    if (body.action === 'approve' && target.submitted_by === 'u-kara') {
      target.training_record_id = 'rec-cpr';
      state.records.push({
        ...record('rec-cpr', target.course_name, target.training_type, 3, target.hours_completed),
        certification_number: target.certification_number ?? null,
        expiration_date: target.expiration_date ?? null,
        created_at: new Date().toISOString(),
      });
    }
    return json(route, target);
  }
  return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
}

/** Kara's records: the history list, an officer's edit and a void. */
async function records(route: Route) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^.*\/training\/records/, '');
  const method = request.method();

  if (path === '' && method === 'GET') {
    const user = url.searchParams.get('user_id');
    return json(
      route,
      state.records.filter((r) => r.user_id === user)
    );
  }
  const one = path.match(/^\/([^/]+)$/);
  const target = one ? state.records.find((r) => r.id === one[1]) : undefined;
  if (one && !target) return json(route, { detail: 'Record not found' }, 404);
  if (target && method === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.patches.push({ record: target.id, reason: url.searchParams.get('reason'), body });
    Object.assign(target, body, { updated_at: new Date().toISOString() });
    return json(route, target);
  }
  if (target && method === 'DELETE') {
    state.voids.push({ record: target.id, reason: url.searchParams.get('reason') });
    Object.assign(target, {
      status: 'cancelled',
      voided_at: new Date().toISOString(),
      voided_by: TEST_USER.id,
      void_reason: url.searchParams.get('reason'),
    });
    return route.fulfill({ status: 204 });
  }
  return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
}

async function mock(page: Page) {
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => json(route, summary()));
  await page.route('**/api/v1/training/waivers/requests?**', (route) => json(route, { items: [], total: 0 }));
  await page.route(/\/api\/v1\/training\/submissions(\/|\?|$)/, submissions);
  await page.route(/\/api\/v1\/training\/records(\/[^/?]+)?(\?|$)/, records);
  await page.route('**/api/v1/users/u-kara/with-roles', (route) =>
    json(route, {
      id: 'u-kara',
      organization_id: ORG,
      username: 'kara.smithers',
      first_name: 'Kara',
      last_name: 'Smithers',
      full_name: 'Kara Smithers',
      membership_number: '214',
      status: 'active',
      is_active: true,
      roles: [],
    })
  );
  await page.route('**/api/v1/training/module-config/members/u-kara/requirements', (route) =>
    json(route, {
      user_id: 'u-kara',
      as_of: recent(0),
      standing: null,
      leave_month_rule: 'full_month',
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: null },
      requirements_detail: [],
      optional_requirements_detail: [],
      leaves_of_absence: [],
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-03-submissions', async ({ page }) => {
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
  await page.goto('/training/admin?page=records&tab=submissions');

  const main = page.getByRole('main');
  // A submission is a .card whose header button starts with the course name.
  const card = (course: string) =>
    main.locator('div.card').filter({ has: page.getByRole('button', { name: new RegExp(`^${course}`) }) });
  const header = (course: string) => main.getByRole('button', { name: new RegExp(`^${course}`) });
  const hint = main.getByText(
    'Open a submission to see its details, then approve it, reject it, or request a revision.'
  );
  await hint.waitFor({ timeout: 15_000 });
  await settle(page);

  const row = (course: string) =>
    main.getByRole('list', { name: 'Training records' }).getByRole('listitem').filter({
      hasText: course,
    });

  await recordShots(page, '05-officer-03-submissions', async (shot) => {
    await shot('queue', async () => {
      await page.getByText('3 training submissions awaiting approval').first().waitFor();
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('tab', { name: /^Submissions to Review/ }));
      await expect(header('CPR and AED Recertification')).toBeVisible();
    });
    await shot('open', async () => {
      const kara = card('CPR and AED Recertification');
      await tap(page, header('CPR and AED Recertification'));
      await expect(kara.getByText('6:30 PM')).toBeVisible();
      await centre(page, kara.getByRole('link', { name: 'cpr-card-kara-smithers.png' }));
    });
    await shot('approve', async () => {
      const kara = card('CPR and AED Recertification');
      await tap(page, kara.getByRole('button', { name: 'Approve', exact: true }));
      await tap(page, kara.getByRole('button', { name: 'Confirm Approval' }));
      await expect.poll(() => state.reviews.length).toBe(1);
      expect(state.reviews[0]).toEqual({ submission: 's-kara', body: { action: 'approve' } });
      await page.getByText('Submission approved').first().waitFor();
      await expect(header('CPR and AED Recertification')).toHaveCount(0);
    });
    await shot('revision', async () => {
      const john = card('Hazardous Materials Operations Refresher');
      await tap(page, header('Hazardous Materials Operations Refresher'));
      await tap(page, john.getByRole('button', { name: 'Request Revision' }));
      const reason = john.getByRole('textbox', { name: 'Reason for the member (required)' });
      await tap(page, reason);
      await reason.pressSequentially(REVISION_NOTE, { delay: 20 });
      await tap(page, john.getByRole('button', { name: 'Confirm Revision Request' }));
      await expect.poll(() => state.reviews.length).toBe(2);
      expect(state.reviews[1]).toEqual({
        submission: 's-john',
        body: { action: 'revision_requested', reviewer_notes: REVISION_NOTE },
      });
      await page.getByText('Submission sent back for revision').first().waitFor();
      await expect(header('Hazardous Materials Operations Refresher')).toHaveCount(0);
    });
    await shot(
      'reject',
      async () => {
        const riley = card('Saturday Pump Drill');
        await tap(page, header('Saturday Pump Drill'));
        await tap(page, riley.getByRole('button', { name: 'Reject', exact: true }));
        const reason = riley.getByRole('textbox', { name: 'Reason for the member (required)' });
        await tap(page, reason);
        await reason.pressSequentially(REJECT_REASON, { delay: 20 });
        await tap(page, riley.getByRole('button', { name: 'Confirm Rejection' }));
        await expect.poll(() => state.reviews.length).toBe(3);
        expect(state.reviews[2]).toEqual({
          submission: 's-riley',
          body: { action: 'reject', reviewer_notes: REJECT_REASON },
        });
        await page.getByText('Submission rejected').first().waitFor();
        await main.getByText('All caught up!').waitFor();
      },
      async () => {
        await page.goto('/members/u-kara/training');
        await main.getByRole('heading', { name: 'Training History', level: 1 }).waitFor({ timeout: 15_000 });
        await row('Engine Company Operations Drill').waitFor();
        await settle(page);
      }
    );
    await shot('history', async () => {
      // The approval just made is on her record.
      await expect(row('CPR and AED Recertification')).toBeVisible();
      await centre(page, main.getByRole('list', { name: 'Training records' }));
      await expect(main.getByRole('button', { name: 'Edit Engine Company Operations Drill' })).toBeVisible();
    });
    await shot('edit', async () => {
      await tap(page, main.getByRole('button', { name: 'Edit Engine Company Operations Drill' }));
      const dialog = page.getByRole('dialog', { name: 'Edit training record' });
      await dialog.waitFor();
      await settle(page);
      const hours = dialog.getByLabel('Hours completed');
      await tap(page, hours);
      await hours.fill('3');
      const credit = dialog.getByLabel('Credit hours');
      await tap(page, credit);
      await credit.fill('3');
      const note = dialog.getByLabel('Note to the member (optional)');
      await tap(page, note);
      await note.pressSequentially(EDIT_NOTE, { delay: 20 });
      await tap(page, dialog.getByRole('button', { name: 'Save changes' }));
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]).toEqual({
        record: 'rec-engine',
        reason: EDIT_NOTE,
        body: {
          course_name: 'Engine Company Operations Drill',
          training_type: 'skills_practice',
          completion_date: recent(9),
          hours_completed: 3,
          credit_hours: 3,
          expiration_date: null,
          certification_number: null,
        },
      });
      await page.getByText('Training record updated').first().waitFor();
      await dialog.waitFor({ state: 'detached' });
      await expect(row('Engine Company Operations Drill')).toContainText('3 hrs');
    });
    await shot('void', async () => {
      await tap(page, main.getByRole('button', { name: 'Void Vehicle Extrication Workshop' }));
      const dialog = page.getByRole('dialog', { name: 'Void training record' });
      await dialog.waitFor();
      await settle(page);
      const reason = dialog.getByRole('textbox', { name: 'Reason' });
      await tap(page, reason);
      await reason.pressSequentially(VOID_REASON, { delay: 20 });
      await tap(page, dialog.getByRole('button', { name: 'Void record' }));
      await expect.poll(() => state.voids.length).toBe(1);
      expect(state.voids[0]).toEqual({ record: 'rec-extrication', reason: VOID_REASON });
      await page.getByText('Training record voided').first().waitFor();
      await dialog.waitFor({ state: 'detached' });
    });
    await shot('voided', async () => {
      const voided = row('Vehicle Extrication Workshop');
      await expect(voided.getByText('voided', { exact: true })).toBeVisible();
      await expect(voided.getByText(`Reason: ${VOID_REASON}`)).toBeVisible();
      await expect(voided.getByRole('button', { name: /^(Edit|Void) / })).toHaveCount(0);
      await centre(page, voided);
    });
  });
});
