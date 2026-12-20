import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GB — "When a Session You Asked About Moves", on a phone, as a member
 * who cannot manage events or decide waiver requests (handbook 02-training,
 * "When a session you asked about is moved").
 *
 * The member had two approved requests to be excused from training sessions,
 * and this morning both sessions moved:
 *
 * - Ventilation Drill moved a week later. `reconfirm_for_rescheduled_events`
 *   sent the request back to the member: pending, decision cleared, the new
 *   title, start and date, and `reconfirm_requested_at` set, so the response
 *   carries `can_confirm` and `can_withdraw`. My Training's row reads "This
 *   session moved to …. Do you still need to be excused?" with Confirm and
 *   Withdraw, and "Closes undecided on …" from `expires_at`.
 * - Pump Operations Class moved an hour earlier on the same day. The
 *   approval stands (`_correction_keeps_decision`), so the row still reads
 *   Approved, decided by the officer who approved it.
 *
 * moved.py works both outcomes, the new session date and `expires_at`, out
 * with the backend's own functions, and the capture refuses to run if they
 * differ from what is narrated. Withdraw is tapped, and is asserted to send
 * one POST /training/waivers/requests/{id}/withdraw with no body, the only
 * write; the row then reads Withdrawn. Confirm is shown, not tapped (short
 * 8FK taps it on the session's page).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const ME = TEST_USER.id;
const MY_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const PERMISSIONS = ['events.view', 'training.view'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const NOTICE = zoned(TODAY, 8, 45);
const iso = (d: Date) => d.toISOString();

const MOVED = {
  id: 'twr-8gb-0001',
  eventId: 'evt-ventilation-drill',
  title: 'Ventilation Drill',
  category: 'Work',
  oldStart: zoned(zoneDay(2), 19, 0),
  newStart: zoned(zoneDay(9), 19, 0),
  newEnd: zoned(zoneDay(9), 21, 30),
  asked: zoned(zoneDay(-6), 20, 10),
  decided: zoned(zoneDay(-5), 9, 30),
};
const KEPT = {
  id: 'twr-8gb-0002',
  eventId: 'evt-pump-operations',
  title: 'Pump Operations Class',
  category: 'Family',
  oldStart: zoned(zoneDay(6), 19, 0),
  newStart: zoned(zoneDay(6), 18, 0),
  newEnd: zoned(zoneDay(6), 20, 30),
  asked: zoned(zoneDay(-3), 18, 40),
  decided: zoned(zoneDay(-2), 8, 15),
};
const DECIDER = 'Lt. Dana Okafor';

interface Outcome {
  keeps: boolean;
  session_date: string;
  expires_at?: string;
  from_session?: string;
  from_notice?: string;
  expiry_days?: number;
}

/** moved.py: what the backend makes of each move. */
function outcomes(): { moved: Outcome; kept: Outcome } {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gb-when-a-session-moves', 'moved.py');
  const span = (s: typeof MOVED) => ({
    old_start: iso(s.oldStart),
    new_start: iso(s.newStart),
    new_end: iso(s.newEnd),
  });
  const run = spawnSync(
    python,
    [
      '-I',
      script,
      JSON.stringify({ zone: ZONE, now: iso(NOW), notice: iso(NOTICE), moved: span(MOVED), kept: span(KEPT) }),
    ],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`moved.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as { moved: Outcome; kept: Outcome };
}

const OUTCOME = outcomes();
const EXPIRES = new Date(OUTCOME.moved.expires_at ?? '');

const state = {
  withdrawn: false,
  withdrawals: [] as { path: string; body: string | null }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function base(s: typeof MOVED) {
  return {
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: s.eventId,
    event_title: s.title,
    user_id: ME,
    member_name: MY_NAME,
    category: s.category,
    submitted_at: iso(s.asked),
    chief_override: false,
    series_batch_id: null,
    info_requested_at: null,
    can_respond: false,
    can_request_info: false,
    can_decide: false,
    can_override: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

/** The moved request as reconfirm_for_rescheduled_events left it, then as withdraw leaves it. */
function movedRequest() {
  const waiting = !state.withdrawn;
  return {
    ...base(MOVED),
    id: MOVED.id,
    event_start: iso(MOVED.newStart),
    session_date: OUTCOME.moved.session_date,
    reason: 'Covering an overnight shift at my day job.',
    status: waiting ? 'pending' : 'withdrawn',
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    // Sent for pending requests only.
    expires_at: waiting ? iso(EXPIRES) : null,
    reconfirm_requested_at: waiting ? iso(NOTICE) : null,
    can_withdraw: waiting,
    can_confirm: waiting,
    can_attach: waiting,
  };
}

/** The same-day move kept the approval; only the snapshot followed the event. */
function keptRequest() {
  return {
    ...base(KEPT),
    id: KEPT.id,
    event_start: iso(KEPT.newStart),
    session_date: OUTCOME.kept.session_date,
    reason: 'My daughter has a recital that evening.',
    status: 'approved',
    decided_at: iso(KEPT.decided),
    decided_by: 'user-dana-okafor',
    decided_by_name: DECIDER,
    expires_at: null,
    reconfirm_requested_at: null,
    can_withdraw: false,
    can_confirm: false,
    can_attach: false,
  };
}

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: false,
  show_pipeline_progress: false,
  show_requirement_details: false,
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

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 17,
    total_hours: 51,
    completed_courses: 17,
    year_to_date_courses: 17,
    year_to_date_hours: 51,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 2, avg_compliance: 86 },
  certifications: [],
});

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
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
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/training/waivers/requests'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.replace(/^\/api\/v1\/training\/waivers\/requests/, '').replace(/^\//, '');
      const method = req.method();
      if (sub === 'attention') return json(route, { decides: false, pending: 0 });
      if (sub === 'mine' && method === 'GET') return json(route, [movedRequest(), keptRequest()]);
      if (sub === `${MOVED.id}/withdraw` && method === 'POST') {
        state.withdrawals.push({ path: url.pathname, body: req.postData() });
        state.withdrawn = true;
        return json(route, movedRequest());
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

const wallClock = (d: Date) =>
  d.toLocaleString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: ZONE,
  });

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gb-when-a-session-moves', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The narration, held to the backend's own answers.
  const { moved, kept } = OUTCOME;
  expect(moved.keeps).toBe(false);
  expect(kept.keeps).toBe(true);
  expect(moved.expiry_days).toBe(7);
  expect(moved.session_date).toBe(dayKey(zoneDay(9)));
  expect(kept.session_date).toBe(dayKey(zoneDay(6)));
  // Seven days after the new date: the department's midnight that ends its seventh day.
  expect(moved.from_session).toBeDefined();
  expect(new Date(moved.from_session ?? '').getTime()).toBe(zoned(zoneDay(9 + 8), 0, 0).getTime());
  expect(EXPIRES.getTime()).toBe(new Date(moved.from_session ?? '').getTime());
  // ... which here is later than seven days from the notice, the floor.
  expect(new Date(moved.from_notice ?? '').getTime()).toBe(NOTICE.getTime() + 7 * 86_400_000);
  expect(EXPIRES.getTime()).toBeGreaterThan(new Date(moved.from_notice ?? '').getTime());

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/training/my-training');
  const main = page.getByRole('main');
  const section = main.getByRole('button', { name: /My Waiver Requests/ });
  await section.waitFor();
  await settle(page);

  const movedRow = main.getByRole('listitem').filter({ hasText: MOVED.title });
  const keptRow = main.getByRole('listitem').filter({ hasText: KEPT.title });
  const card = movedRow.locator('.alert-warning');
  const confirmButton = card.getByRole('button', { name: 'Confirm', exact: true });
  const withdrawButton = card.getByRole('button', { name: 'Withdraw', exact: true });
  const closes = movedRow.getByText(`Closes undecided on ${wallClock(EXPIRES)}`, { exact: true });
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8gb-when-a-session-moves', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      // The section opens on its own while a moved session waits on the
      // member, so it is shown open rather than tapped.
      await expect(section).toHaveAttribute('aria-expanded', 'true');
      await centre(page, section);
      await page.waitForTimeout(800);
      await expect(card).toContainText(
        `This session moved to ${wallClock(MOVED.newStart)}. Do you still need to be excused?`
      );
      await centre(page, movedRow);
      await page.waitForTimeout(1500);
    });

    await shot('confirm', async () => {
      await expect(confirmButton).toBeVisible();
      await expect(movedRow.getByText('Pending', { exact: true })).toBeVisible();
      await expect(movedRow).not.toContainText('decided by');
      await page.waitForTimeout(1500);
    });

    await shot('closes', async () => {
      await expect(closes).toBeVisible();
      await centre(page, closes);
      await page.waitForTimeout(1500);
    });

    await shot('withdraw', async () => {
      await tap(page, withdrawButton);
      await expect(dialog.getByText('Withdraw your request?')).toBeVisible();
      await expect(dialog).toContainText(
        `You will no longer be asking to be excused from ${MOVED.title}, and it will count toward your attendance requirement.`
      );
      await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('withdrawn', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Withdraw request' }));
      await expect.poll(() => state.withdrawals.length).toBe(1);
      expect(state.withdrawals[0]).toEqual({
        path: `/api/v1/training/waivers/requests/${MOVED.id}/withdraw`,
        body: null,
      });
      await expect(page.getByText('Request withdrawn')).toBeVisible();
      await expect(movedRow.getByText('Withdrawn', { exact: true })).toBeVisible();
      await expect(card).toHaveCount(0);
      await expect(movedRow.getByText(/^Closes undecided/)).toHaveCount(0);
      await centre(page, movedRow);
      await page.waitForTimeout(1500);
    });

    await shot('stands', async () => {
      await expect(keptRow.getByText('Approved', { exact: true })).toBeVisible();
      await expect(keptRow).toContainText(`${KEPT.category} · decided by ${DECIDER}`);
      await expect(keptRow).not.toContainText('Do you still need to be excused?');
      await centre(page, keptRow);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.writes).toEqual([`POST /api/v1/training/waivers/requests/${MOVED.id}/withdraw`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
