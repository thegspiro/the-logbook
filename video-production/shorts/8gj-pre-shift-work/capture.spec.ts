import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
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
 * Short 8GJ — "Prep Work Before Check-In Opens", on a phone (handbook 3,
 * "Timing work you do before check-in opens").
 *
 * It is 3:10 PM. Jordan Pike, a member with nothing but `scheduling.view`,
 * scans Engine 1 for tomorrow's 4:00 AM shift. The check-in page resolves the
 * vehicle to that shift, disables Check In with the backend's own reason
 * (window.py runs `SchedulingService._checkin_window_error`), and offers
 * **Doing pre-shift work?**. The picker lists both of Jordan's rostered shifts
 * in the next 48 hours, Engine 1 first; window.py also runs
 * `PreShiftWorkService._shift_ineligible_reason` to show the backend would
 * offer both. **Start pre-shift work** is asserted to POST
 * `{shift_id, apparatus_id}`. At 4:00 PM the vehicle is scanned again: the
 * page opens on the running session, a note is typed, and **End pre-shift
 * work** is asserted to POST `{note}` to `/pre-shift-work/{id}/end`.
 *
 * Then the phone is the shift officer's (the fixture user, with
 * `scheduling.manage`): Shift Close-Out lists the session under **Pre-shift
 * time awaiting review**, and **Approve** is asserted to POST
 * `{decision: "approve", approved_minutes: 50}`. Each recorded write is then
 * parsed with the request schema its endpoint declares (window.py again).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const MEMBER = '4c8e2a6f-1b3d-4e5f-9a7c-2d4b6f8a0c1e';
const SHIFT_E1 = '7d2f4b6a-8c0e-4a1b-9d3f-5e7a9c1b3d5f';
const SHIFT_L2 = 'b3e5a7c9-1d2f-4b4a-8c6e-0f2a4c6e8a0b';
const SESSION = 'e1a3c5e7-9b2d-4f4a-8b6c-1d3f5a7c9e2b';
const ENGINE = 'e2e-app-e1';
const LADDER = 'a9c1e3b5-7d2f-4a6b-8e0c-3f5a7c9e1b4d';
const STATION = 'Station 2';

const SCAN = zoned(zoneDay(0), 15, 10);
const SCAN_OUT = zoned(zoneDay(0), 16, 0);
const REVIEW = zoned(zoneDay(0), 18, 20);
const E1_START = zoned(zoneDay(1), 4, 0);
const L2_START = zoned(zoneDay(2), 6, 0);
const hoursAfter = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);
const NOTE = 'Checked the SCBA bottles and the pump panel';

/** The backend's answers: window.py, with one JSON argument. */
function backend<T>(request: unknown): T {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gj-pre-shift-work', 'window.py');
  const run = spawnSync(python, ['-I', script, JSON.stringify(request)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`window.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as T;
}

interface Window {
  checkin: string | null;
  pre_work: string | null;
}

const shiftRecord = (id: string, unit: string, apparatusId: string, start: Date, reason: string | null) => ({
  id,
  organization_id: 'org-1',
  shift_date: dayKey(id === SHIFT_E1 ? zoneDay(1) : zoneDay(2)),
  start_time: start.toISOString(),
  end_time: hoursAfter(start, 12).toISOString(),
  apparatus_id: apparatusId,
  apparatus_name: null,
  apparatus_unit_number: unit,
  apparatus_type: id === SHIFT_E1 ? 'engine' : 'ladder',
  platoon: null,
  positions: [
    { position: 'officer', required: true },
    { position: 'driver', required: true },
    { position: 'firefighter', required: true },
  ],
  apparatus_positions: null,
  min_staffing: 3,
  template_id: null,
  late_signup_until: null,
  station_id: null,
  station_name: STATION,
  shift_officer_id: TEST_USER.id,
  shift_officer_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  color: null,
  notes: null,
  activities: null,
  is_outreach: false,
  outreach_roles: [],
  duty_type: 'in_station',
  attendee_count: 0,
  roster: [],
  is_finalized: false,
  status: 'scheduled',
  checkin_open: reason === null,
  checkin_closed_reason: reason,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const state = {
  viewer: 'member' as 'member' | 'officer',
  session: null as null | { status: 'active' | 'pending' | 'approved'; endedAt: string | null; note: string | null },
  starts: [] as unknown[],
  ends: [] as unknown[],
  reviews: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const MINUTES = Math.round((SCAN_OUT.getTime() - SCAN.getTime()) / 60_000);

function session() {
  const s = state.session!;
  return {
    id: SESSION,
    shift_id: SHIFT_E1,
    user_id: MEMBER,
    user_name: 'Jordan Pike',
    apparatus_id: ENGINE,
    apparatus_name: 'Engine 1',
    started_at: SCAN.toISOString(),
    ended_at: s.endedAt,
    duration_minutes: s.endedAt ? MINUTES : null,
    note: s.note,
    status: s.status,
    approved_minutes: s.status === 'approved' ? MINUTES : null,
    reviewed_by: s.status === 'approved' ? TEST_USER.id : null,
    reviewed_by_name: s.status === 'approved' ? `${TEST_USER.first_name} ${TEST_USER.last_name}` : null,
    reviewed_at: s.status === 'approved' ? REVIEW.toISOString() : null,
    review_note: null,
    created_at: SCAN.toISOString(),
    shift_date: dayKey(zoneDay(1)),
    shift_start_time: E1_START.toISOString(),
    shift_end_time: hoursAfter(E1_START, 12).toISOString(),
    shift_apparatus_name: 'Engine 1',
    shift_officer_id: TEST_USER.id,
    shift_is_finalized: false,
  };
}

function me() {
  if (state.viewer === 'officer') return TEST_USER;
  return {
    ...TEST_USER,
    id: MEMBER,
    username: 'jpike',
    email: 'jordan.pike@example.com',
    first_name: 'Jordan',
    last_name: 'Pike',
    roles: [],
    positions: [],
    permissions: ['scheduling.view'],
  };
}

async function mock(page: Page, reason: string) {
  const e1 = shiftRecord(SHIFT_E1, 'Engine 1', ENGINE, E1_START, reason);
  const eligible = [
    {
      id: SHIFT_E1,
      shift_date: e1.shift_date,
      start_time: e1.start_time,
      end_time: e1.end_time,
      apparatus_id: ENGINE,
      apparatus_name: null,
      apparatus_unit_number: 'Engine 1',
      position: 'Driver/Operator',
      on_scanned_apparatus: true,
    },
    {
      id: SHIFT_L2,
      shift_date: dayKey(zoneDay(2)),
      start_time: L2_START.toISOString(),
      end_time: hoursAfter(L2_START, 12).toISOString(),
      apparatus_id: LADDER,
      apparatus_name: null,
      apparatus_unit_number: 'Ladder 2',
      position: 'Firefighter',
      on_scanned_apparatus: false,
    },
  ];

  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['scheduling', 'inventory'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(`**/api/v1/equipment-checks/shifts/${SHIFT_E1}/checklists`, (route) => json(route, []));
  // The hub's figures, as the close-out queue below them: nothing waiting.
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) =>
    json(route, {
      moduleKey: 'scheduling',
      generatedAt: REVIEW.toISOString(),
      timezone: ZONE,
      metrics: [
        { key: 'shifts_needing_closeout', label: 'To close out', value: '0', context: 'nothing waiting', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/scheduling/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/scheduling', '');
    const method = req.method();
    if (method !== 'GET') state.writes.push(`${method} ${path}`);

    if (path === '/pre-shift-work/eligible-shifts') {
      expect(url.searchParams.get('apparatus_id')).toBe(ENGINE);
      return json(route, { enabled: true, shifts: eligible });
    }
    if (path === '/shift-settings') return json(route, { settings: {}, stored: false });
    if (path === '/pre-shift-work/active') return json(route, state.session?.status === 'active' ? session() : null);
    if (path === '/pre-shift-work/pending') return json(route, state.session?.status === 'pending' ? [session()] : []);
    if (path === '/pre-shift-work' && method === 'POST') {
      state.starts.push(req.postDataJSON());
      state.session = { status: 'active', endedAt: null, note: null };
      return json(route, session(), 201);
    }
    if (path === `/pre-shift-work/${SESSION}/end` && method === 'POST') {
      const body = req.postDataJSON() as { note?: string };
      state.ends.push(body);
      state.session = { status: 'pending', endedAt: SCAN_OUT.toISOString(), note: body.note ?? null };
      return json(route, session());
    }
    if (path === `/pre-shift-work/${SESSION}/review` && method === 'POST') {
      state.reviews.push(req.postDataJSON());
      state.session = { ...state.session!, status: 'approved' };
      return json(route, session());
    }
    if (path === `/apparatus/${ENGINE}/active-shift`) return json(route, e1);
    if (path === `/shifts/${SHIFT_E1}`) return json(route, e1);
    if (path === `/shifts/${SHIFT_E1}/my-attendance`) return json(route, null);
    // Nothing else waits for close-out this evening.
    if (path === '/shifts/needing-closeout') return json(route, { shifts: [], total: 0, skip: 0, limit: 200 });
    if (method !== 'GET') return json(route, { detail: `unexpected ${method} ${path}` }, 405);
    return route.fallback();
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gj-pre-shift-work', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // What the backend says about these two shifts at this moment: check-in is
  // shut on both, and both may take pre-shift work.
  const hoursAhead = (d: Date) => (d.getTime() - SCAN.getTime()) / 3_600_000;
  const [e1, l2] = backend<Window[]>({ starts_in_hours: [hoursAhead(E1_START), hoursAhead(L2_START)] });
  expect(e1).toEqual({
    checkin: 'This shift has not started yet. Check-in opens 2 hours before the shift starts.',
    pre_work: null,
  });
  expect(l2?.pre_work).toBeNull();

  await prepare(page);
  await page.clock.setFixedTime(SCAN);
  await signIn(page, { permissions: ['scheduling.view'] });
  await mock(page, e1!.checkin!);
  const checkin = `/scheduling/checkin?apparatus=${ENGINE}`;
  await page.goto(checkin);
  await settle(page);

  const offer = page.getByRole('button', { name: 'Doing pre-shift work?' });
  const picker = page.getByRole('group', { name: 'Which shift is this work for?' });
  const checkIn = page.getByRole('button', { name: 'Check In', exact: true });
  await expect(page.getByRole('heading', { name: 'Shift Check-In' })).toBeVisible();

  await recordShots(page, '8gj-pre-shift-work', async (shot) => {
    await shot('closed', async () => {
      await expect(checkIn).toBeDisabled();
      await expect(page.getByText(e1!.checkin!)).toBeVisible();
      await expect(page.getByText('4:00 AM - 4:00 PM')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, offer);
    });

    await shot('offer', async () => {
      await tap(page, offer);
      await picker.waitFor();
      const radios = picker.getByRole('radio');
      await expect(radios).toHaveCount(2);
      await expect(picker.locator('label').nth(0)).toContainText('Engine 1');
      await expect(picker.locator('label').nth(0)).toContainText('Driver/Operator');
      await expect(picker.locator('label').nth(1)).toContainText('Ladder 2');
      await expect(radios.nth(0)).toBeChecked();
      await centre(page, picker);
    });

    await shot(
      'start',
      async () => {
        await page.waitForTimeout(800);
        await tap(page, picker.getByRole('button', { name: 'Start pre-shift work' }));
        await expect.poll(() => state.starts.length).toBe(1);
        expect(state.starts[0]).toEqual({ shift_id: SHIFT_E1, apparatus_id: ENGINE });
        await expect(page.getByText('Pre-shift work started. Scan the vehicle again when you finish.')).toBeVisible();
        await expect(page.getByText('Pre-shift work in progress')).toBeVisible();
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      },
      async () => {
        // Fifty minutes later, the second scan.
        await page.clock.setFixedTime(SCAN_OUT);
        await page.goto(checkin);
        await settle(page);
      }
    );

    await shot(
      'finish',
      async () => {
        await expect(page.getByRole('heading', { name: 'Pre-Shift Work' })).toBeVisible();
        await expect(page.getByText('Started 3:10 PM.', { exact: false })).toBeVisible();
        const note = page.getByLabel('What did you do?', { exact: false });
        await tap(page, note);
        await note.pressSequentially(NOTE, { delay: 35 });
        await tap(page, page.getByRole('button', { name: 'End pre-shift work' }));
        await expect.poll(() => state.ends.length).toBe(1);
        expect(state.ends[0]).toEqual({ note: NOTE });
        await expect(page.getByText('Pre-shift work recorded (50m). An officer will review it.')).toBeVisible();
        // Back on the check-in screen, Check In still shut.
        await expect(checkIn).toBeDisabled();
      },
      async () => {
        // The phone is the shift officer's from here, that evening.
        state.viewer = 'officer';
        await page.clock.setFixedTime(REVIEW);
        await page.goto('/scheduling/admin/closeout');
        await settle(page);
      }
    );

    const queue = page.getByRole('region', { name: 'Pre-shift time awaiting review' });
    const row = queue.getByRole('listitem').filter({ hasText: 'Jordan Pike' });

    await shot('queue', async () => {
      await queue.waitFor();
      await expect(row).toContainText('For Engine 1');
      await expect(row).toContainText('4:00 AM');
      await expect(row).toContainText('50m');
      await expect(row).toContainText('Awaiting review');
      await expect(row).toContainText(NOTE);
      await expect(row.getByLabel('Minutes to credit')).toHaveValue(String(MINUTES));
      await centre(page, row);
      await page.waitForTimeout(1200);
    });

    await shot('approve', async () => {
      await page.waitForTimeout(1500);
      await tap(page, row.getByRole('button', { name: 'Approve' }));
      await expect.poll(() => state.reviews.length).toBe(1);
      expect(state.reviews[0]).toEqual({ decision: 'approve', approved_minutes: MINUTES });
      await expect(page.getByText('Pre-shift time approved')).toBeVisible();
      // Decided, it leaves the queue.
      await expect(queue).toHaveCount(0);
      await page.waitForTimeout(600);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    });
  });

  // Exactly the three writes the short shows, each one its endpoint accepts.
  expect(state.writes).toEqual([
    'POST /pre-shift-work',
    `POST /pre-shift-work/${SESSION}/end`,
    `POST /pre-shift-work/${SESSION}/review`,
  ]);
  const parsed = backend<Record<string, Record<string, unknown>>>({
    bodies: { start: state.starts[0], end: state.ends[0], review: state.reviews[0] },
  });
  expect(parsed.start).toEqual({ shift_id: SHIFT_E1, apparatus_id: ENGINE });
  expect(parsed.end).toEqual({ note: NOTE });
  expect(parsed.review).toEqual(expect.objectContaining({ decision: 'approve', approved_minutes: MINUTES }));
  expect([...state.unmocked]).toEqual([]);
});
