import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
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
 * Short 8GV — "Why a Past Shift Is Locked", on a phone (handbook 3, "Past
 * shifts lock").
 *
 * Today's Engine 1 day shift ran 7:00 AM to 7:00 PM, and the department's
 * late-signup grace period is the default hour, so its roster locks at 8:00
 * PM. At 8:00:00 PM firefighter Avery Quinn, a member with nothing but
 * `scheduling.view`, opens it: her own seat still reads Assigned with the
 * confirm and decline buttons, and Withdraw is offered. The clock then moves
 * to 8:00:29 PM, inside the same 30-second bucket the panel re-renders on, so
 * the screen still shows the buttons a member who left it open would see. The
 * check mark is tapped: it is asserted to POST
 * `/scheduling/assignments/{id}/confirm` with no body, the mock refuses it with
 * the backend's own detail, and the error notice reads it until it is closed.
 * The optimistic repaint runs the roster rule again, so the buttons and
 * Withdraw go and the chip reverts to Assigned.
 *
 * Then the same shift on Lt. Marcus Hale's phone (`scheduling.assign`, not
 * `scheduling.manage`, and the shift's named officer): no Remove beside
 * anyone, and no signup-reopen buttons. On Capt. Elena Ruiz's
 * (`scheduling.assign` and `scheduling.manage`): Remove is still offered.
 * Finally the shift is closed out: her phone shows the finalized badge with
 * Reopen, and no Remove.
 *
 * lock.py runs the backend's `_roster_deadline_from` and
 * `SchedulingService._roster_locked_error` (behind the confirm endpoint's
 * `_safe_detail`) for each moment and caller, so the deadline, the refusal
 * text and the administrator's exemption are the server's, not a copy.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture, as does any write other than the one confirm. Every name
 * is invented.
 */

const ID = '8gv-past-shifts-lock';
const SHIFT_ID = 'sh-e1-day';
const GRACE = 60;

type Viewer = 'member' | 'officer' | 'admin';

const PEOPLE = {
  member: { id: 'u-avery', first: 'Avery', last: 'Quinn', rank: 'Firefighter', perms: ['scheduling.view'] },
  officer: {
    id: 'u-marcus',
    first: 'Marcus',
    last: 'Hale',
    rank: 'Lieutenant',
    perms: ['scheduling.view', 'scheduling.assign'],
  },
  admin: {
    id: 'u-elena',
    first: 'Elena',
    last: 'Ruiz',
    rank: 'Captain',
    perms: ['scheduling.view', 'scheduling.assign', 'scheduling.manage'],
  },
} as const;

const CREW: Array<[string, string, string, string]> = [
  ['a-marcus', PEOPLE.officer.id, 'Lt. Marcus Hale', 'officer'],
  ['a-riya', 'u-riya', 'Riya Patel', 'driver'],
  ['a-sam', 'u-sam', 'Sam Ortiz', 'firefighter'],
  ['a-avery', PEOPLE.member.id, 'Avery Quinn', 'firefighter'],
];

interface Lock {
  deadline: string;
  refusals: Array<string | null>;
}

/** The backend's answers: lock.py, with one JSON argument. */
function backend(request: unknown): Lock {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'lock.py');
  const run = spawnSync(python, ['-I', script, JSON.stringify(request)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`lock.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Lock;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  const today = zoneDay(0);
  const start = zoned(today, 7, 0);
  const end = zoned(today, 19, 0);
  const opened = zoned(today, 20, 0);
  const late = new Date(opened.getTime() + 29_000);
  const closedOut = zoned(today, 20, 12);

  // What the server says at each moment, for each caller.
  const lock = backend({
    start: start.toISOString(),
    end: end.toISOString(),
    grace: GRACE,
    asks: [
      { at: opened.toISOString(), manager: false, finalized: false },
      { at: late.toISOString(), manager: false, finalized: false },
      { at: late.toISOString(), manager: true, finalized: false },
      { at: late.toISOString(), manager: true, finalized: true },
    ],
  });
  expect(new Date(lock.deadline).getTime()).toBe(opened.getTime());
  const [atEight, refusal, adminLate, adminClosed] = lock.refusals;
  expect(atEight).toBeNull();
  expect(refusal).toBe(
    'Unable to confirm assignment. This shift ended too long ago to change its roster. ' +
      'A scheduling administrator can still correct it.'
  );
  expect(adminLate).toBeNull();
  expect(adminClosed).toBe('Unable to confirm assignment. Shift was finalized');
  // The panel re-reads the clock every 30 seconds; both moments are one tick.
  expect(Math.floor(late.getTime() / 30_000)).toBe(Math.floor(opened.getTime() / 30_000));

  const state = {
    viewer: 'member' as Viewer,
    served: null as Viewer | null,
    finalized: false,
    confirms: [] as Array<{ path: string; body: string | null }>,
    writes: [] as string[],
    unmocked: new Set<string>(),
  };

  const shift = () => ({
    id: SHIFT_ID,
    organization_id: 'org-1',
    shift_date: dayKey(today),
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    apparatus_id: 'app-engine-1',
    apparatus_name: null,
    apparatus_unit_number: 'Engine 1',
    apparatus_type: 'engine',
    platoon: null,
    positions: [
      { position: 'officer', required: true },
      { position: 'driver', required: true },
      { position: 'firefighter', required: true },
      { position: 'firefighter', required: true },
    ],
    apparatus_positions: null,
    min_staffing: 4,
    template_id: null,
    late_signup_until: null,
    station_id: null,
    station_name: 'Station 1',
    shift_officer_id: PEOPLE.officer.id,
    shift_officer_name: 'Lt. Marcus Hale',
    color: null,
    notes: null,
    activities: null,
    is_outreach: false,
    outreach_roles: [],
    duty_type: 'in_station',
    attendee_count: 4,
    call_count: 0,
    is_finalized: state.finalized,
    finalized_at: state.finalized ? closedOut.toISOString() : null,
    finalized_by: state.finalized ? PEOPLE.admin.id : null,
    status: 'scheduled',
    created_at: '2026-11-01T12:00:00Z',
    updated_at: '2026-11-01T12:00:00Z',
  });

  const assignments = () =>
    CREW.map(([id, user_id, user_name, position]) => ({
      id,
      shift_id: SHIFT_ID,
      user_id,
      user_name,
      position,
      assignment_status: user_id === PEOPLE.member.id ? 'assigned' : 'confirmed',
      notes: null,
      created_at: '2026-11-01T12:00:00Z',
    }));

  const me = () => {
    const p = PEOPLE[state.viewer];
    return {
      ...TEST_USER,
      id: p.id,
      username: `${p.first}.${p.last}`.toLowerCase(),
      email: `${p.first}.${p.last}@example.com`.toLowerCase(),
      first_name: p.first,
      last_name: p.last,
      rank: p.rank,
      roles: [],
      positions: [],
      permissions: [...p.perms],
    };
  };

  async function mock(p: Page) {
    await p.route('**/api/v1/auth/me', (route) => {
      state.served = state.viewer;
      return json(route, me());
    });
    await p.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
    await p.route('**/api/v1/label-printers**', (route) => json(route, []));
    await p.route('**/api/v1/organization/modules', (route) =>
      json(route, { configured: true, enabled_modules: ['scheduling'], module_settings: {} })
    );
    await p.route('**/api/v1/organization/settings', (route) =>
      json(route, { suspension: { may_work_shifts: false, may_attend_events: false } })
    );
    await p.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
    await p.route('**/api/v1/integrations/connected', (route) => json(route, []));
    await p.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
    await p.route('**/api/v1/training/waivers/requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/training/module-config/config', (route) =>
      json(route, { practical_skills_method: 'skills_testing' })
    );
    await p.route(
      (url) => url.pathname === '/api/v1/users',
      (route) => json(route, [])
    );
    await p.route(`**/api/v1/equipment-checks/shifts/${SHIFT_ID}/checklists`, (route) => json(route, []));
    await p.route('**/api/v1/scheduling/**', async (route: Route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1/scheduling', '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);

      if (path === '/assignments/a-avery/confirm' && method === 'POST') {
        state.confirms.push({ path, body: req.postData() });
        return json(route, { detail: refusal }, 400);
      }
      if (path === `/shifts/${SHIFT_ID}`) return json(route, shift());
      if (path === `/shifts/${SHIFT_ID}/assignments`) return json(route, assignments());
      if (path === `/shifts/${SHIFT_ID}/attendance`) return json(route, []);
      if (path === `/shifts/${SHIFT_ID}/my-attendance`) return json(route, null);
      if (path === `/shifts/${SHIFT_ID}/calls`) return json(route, []);
      if (path === `/shifts/${SHIFT_ID}/pre-shift-work`) return json(route, []);
      if (path === `/shifts/${SHIFT_ID}/handoff`) return json(route, null);
      if (path === '/eligibility/positions/bulk') return json(route, { [SHIFT_ID]: ['firefighter'] });
      if (path === '/eligibility/positions') return json(route, { positions: ['firefighter'], is_excluded: false });
      if (path === '/settings') {
        return json(route, {
          platoons_enabled: false,
          require_end_of_shift_checks: false,
          signup_closes_minutes_before: 0,
          late_signup_grace_minutes: GRACE,
          open_ended_shift_cushion_hours: 12,
          call_tracking: { mode: 'detailed', call_types: [] },
        });
      }
      // What the Scheduling page reads behind the panel, none of it on camera.
      const page0 = { items: [], total: 0, skip: 0, limit: 50 };
      if (path === '/calendar/week') return json(route, [shift()]);
      if (path === '/swap-requests' || path === '/time-off') return json(route, page0);
      if (path === '/templates' || path === '/apparatus') return json(route, []);
      if (path === '/shifts') return json(route, { shifts: [], total: 0, skip: 0, limit: 50 });
      if (path === '/shift-settings') return json(route, { settings: DEFAULT_SETTINGS, stored: true });
      if (method !== 'GET') return json(route, { detail: `unexpected ${method} ${path}` }, 405);
      return route.fallback();
    });
  }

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

  await prepare(page);
  await page.clock.setFixedTime(opened);
  await signIn(page, { permissions: [...PEOPLE.member.perms] });
  await mock(page);
  await page.goto(`/scheduling?shift=${SHIFT_ID}`);
  await settle(page);

  const dialog = page.getByRole('dialog').last();
  const confirm = dialog.getByRole('button', { name: 'Confirm assignment' });
  const decline = dialog.getByRole('button', { name: 'Decline assignment' });
  const withdraw = dialog.getByRole('button', { name: 'Withdraw from this shift' });
  const remove = dialog.getByRole('button', { name: 'Remove assignment' });
  const reopenSignup = dialog.getByRole('button', { name: /^Reopen for \d+ min$/ });
  const time = dialog.getByText('7:00 AM - 7:00 PM', { exact: true });
  await confirm.waitFor();
  await time.waitFor();

  /**
   * Another member's phone, on the same shift at the same moment, scrolled to
   * `target`. Passed to a shot as its `then`, so it runs off camera after the
   * shot's narration and the next shot opens on the new screen.
   */
  const phoneOf = (viewer: Viewer, target: () => Locator) => async () => {
    const t0 = Date.now();
    state.viewer = viewer;
    state.served = null;
    await page.goto(`/scheduling?shift=${SHIFT_ID}`);
    await dialog.getByText('Avery Quinn').first().waitFor();
    await settle(page);
    expect(state.served).toBe(viewer);
    // Off camera, so no smooth scroll to wait out.
    await target().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    if (process.env.VIDEO_DEBUG) console.log('SWITCH', viewer, Date.now() - t0, 'ms');
  };

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1800);
      await centre(page, confirm);
      await expect(decline).toBeVisible();
      await expect(withdraw).toHaveCount(1);
      await page.waitForTimeout(600);
    });

    await shot('late', async () => {
      // Twenty-nine seconds on, inside the tick the panel last read the clock
      // on: nothing has repainted, so the buttons are still there.
      await page.clock.setFixedTime(late);
      await page.waitForTimeout(1200);
      await tap(page, confirm);
      await page
        .getByRole('alert')
        .filter({ hasText: refusal ?? '' })
        .first()
        .waitFor();
      expect(state.confirms).toEqual([{ path: '/assignments/a-avery/confirm', body: null }]);
      await page.waitForTimeout(800);
    });

    await shot(
      'gone',
      async () => {
        // An error notice stays until it is closed (App.tsx).
        await tap(page, page.getByRole('button', { name: 'Close this notice' }));
        await expect(page.getByRole('alert').filter({ hasText: refusal ?? '' })).toHaveCount(0);
        await expect(confirm).toHaveCount(0);
        await expect(decline).toHaveCount(0);
        await expect(withdraw).toHaveCount(0);
        await expect(dialog.getByText('assigned', { exact: true })).toBeVisible();
        await page.waitForTimeout(600);
        await centre(page, dialog.getByText('You are assigned to this shift'));
      },
      phoneOf('officer', () => dialog.getByText('Crew Roster', { exact: true }))
    );

    await shot(
      'officer',
      async () => {
        // A screencast sends a frame only when the screen changes, so the new
        // phone is scrolled a little on camera to bring it up at once.
        await centre(page, dialog.getByText('Sam Ortiz').first());
        await expect(remove).toHaveCount(0);
        await expect(reopenSignup).toHaveCount(0);
        await page.waitForTimeout(600);
      },
      phoneOf('admin', () => remove.nth(1))
    );

    await shot(
      'admin',
      async () => {
        await expect(remove).toHaveCount(CREW.length);
        await page.waitForTimeout(1000);
      },
      async () => {
        state.finalized = true;
        await phoneOf('admin', () => dialog.getByText(/^Shift finalized on /))();
      }
    );

    await shot('closed', async () => {
      await expect(remove).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
      await page.waitForTimeout(2600);
      await centre(page, dialog.getByText('Sam Ortiz').first());
    });
  });

  expect(state.writes).toEqual(['POST /assignments/a-avery/confirm']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
