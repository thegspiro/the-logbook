import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';
import { SCALE, SCREEN, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import {
  CHECKIN_DAY,
  DRIVER_DAY,
  ME,
  ME_SEAT,
  NOW,
  OFFICER,
  OPEN_DAY,
  allShifts,
  dayOf,
  json,
  memberShifts,
} from './data';

/**
 * Short 8CM — "Why a Shift Isn't on Your Schedule", on a phone.
 *
 * A firefighter (scheduling.view only) opens Scheduling. Their week lists
 * Engine 1 only: the backend's member filter (`_member_visible_shifts` and
 * `get_member_visible_shifts` in the scheduling endpoints and service) keeps a
 * shift the member holds a seat on, is the named officer of, or has a seat
 * they are eligible for (`ShiftEligibilityService.get_eligible_positions_bulk`:
 * rank, qualifications as of the shift date, completed training, open
 * positions, intersected with the shift's own seats). Rescue 1, whose seats
 * are Officer, Driver/Operator and Rescue Technician, is left out, so the
 * calendar mock omits it and the bulk eligibility mock answers `firefighter`
 * for Engine 1 alone.
 *
 * Wednesday's Engine 1 is short only its driver: listed (the member is
 * eligible for its Firefighter seats, filled or not) but with nothing to
 * claim. Thursday's has an open Firefighter seat, taken with "Take a seat on
 * this shift" (asserted: one POST to that shift's /signup with
 * `{ position: 'firefighter' }`).
 *
 * My Shifts → Past lists a Rescue 1 shift the member checked in to without a
 * seat (an attendance-only row). Its details answer 403 "You are not eligible
 * to view this shift" for the shift, crew, attendance and calls, as
 * `_visible_shift` does, and the panel says the crew could not be loaded.
 *
 * Then, off camera, an officer holding scheduling.assign signs in: their week
 * carries Rescue 1 as well (`_sees_every_shift`), and its details offer
 * Assign on the open seats.
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture.
 */

const state = {
  signedUp: false,
  posts: [] as { url: string; body: unknown }[],
  unmocked: new Set<string>(),
};

const openShiftId = `shift-${dayKey(dayOf(OPEN_DAY))}-e1`;
const checkinId = `shift-${dayKey(dayOf(CHECKIN_DAY))}-r1`;
const REFUSED = { detail: 'You are not eligible to view this shift' };

async function mock(page: Page, officer: boolean) {
  await page.route('**/api/v1/hours-board/status', (r) => json(r, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (r) =>
    json(r, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (r) => json(r, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (r) => json(r, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (r) => json(r, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (r) => json(r, { decides: false, pending: 0 }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (r) => json(r, { decides: false, pending: 0 }));
  await page.route('**/api/v1/organization/settings', (r) =>
    json(r, { contact_info_visibility: { enabled: true, show_email: true, show_phone: true, show_mobile: true } })
  );
  // What the Scheduling page reads beside the calendar, none of it on camera.
  const page0 = { items: [], total: 0, skip: 0, limit: 50 };
  await page.route('**/api/v1/scheduling/swap-requests**', (r) => json(r, page0));
  await page.route('**/api/v1/scheduling/time-off**', (r) => json(r, page0));
  await page.route('**/api/v1/scheduling/templates**', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/apparatus?**', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/apparatus', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/shift-settings', (r) => json(r, { settings: {}, stored: false }));
  await page.route('**/api/v1/training/module-config/config', (r) => json(r, MODULE_CONFIG));
  await page.route('**/api/v1/users?**', (r) => json(r, []));
  await page.route('**/api/v1/users', (r) => json(r, []));
  if (officer) {
    await page.route('**/api/v1/auth/me', (r) =>
      json(r, { ...TEST_USER, ...OFFICER, permissions: ['scheduling.view', 'scheduling.assign'] })
    );
  }

  const list = () =>
    (officer ? allShifts() : memberShifts()).map((s) =>
      state.signedUp && s.id === openShiftId
        ? {
            ...s,
            attendee_count: s.roster.length + 1,
            roster: [...s.roster, { assignment_id: 'a-new', status: 'assigned', ...ME_SEAT }],
          }
        : s
    );
  await page.route('**/api/v1/scheduling/calendar/week**', (r) => json(r, list()));
  await page.route('**/api/v1/scheduling/calendar/month**', (r) => json(r, list()));
  await page.route('**/api/v1/scheduling/eligibility/positions/bulk**', (r) => {
    const ids = (new URL(r.request().url()).searchParams.get('shift_ids') ?? '').split(',');
    return json(
      r,
      Object.fromEntries(ids.filter(Boolean).map((id) => [id, id.endsWith('-e1') ? ['firefighter'] : []]))
    );
  });
  await page.route('**/api/v1/scheduling/eligibility/positions?**', (r) =>
    json(r, { positions: [], open_positions: [], is_excluded: false })
  );
  await page.route('**/api/v1/scheduling/shifts/*/signup', (r) => {
    const req = r.request();
    if (req.method() !== 'POST') return json(r, { detail: 'unexpected' }, 405);
    state.posts.push({ url: new URL(req.url()).pathname, body: req.postDataJSON() });
    state.signedUp = true;
    return json(
      r,
      { id: 'a-new', shift_id: openShiftId, user_id: ME, position: 'firefighter', status: 'assigned' },
      201
    );
  });

  // My Shifts: one past shift, worked by check-in only.
  await page.route('**/api/v1/scheduling/my-assignments**', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/my-hours-history**', (r) => json(r, { history: [] }));
  await page.route('**/api/v1/scheduling/my-attendance-history**', (r) =>
    json(r, [
      {
        id: 'att-1',
        shift_id: checkinId,
        user_id: ME,
        checked_in_at: zoned(dayOf(CHECKIN_DAY), 7, 0).toISOString(),
        checked_out_at: zoned(dayOf(CHECKIN_DAY), 19, 0).toISOString(),
        duration_minutes: 720,
        created_at: zoned(dayOf(CHECKIN_DAY), 7, 0).toISOString(),
        shift_date: dayKey(dayOf(CHECKIN_DAY)),
        shift_start_time: zoned(dayOf(CHECKIN_DAY), 7, 0).toISOString(),
        shift_end_time: zoned(dayOf(CHECKIN_DAY), 19, 0).toISOString(),
        shift_is_finalized: true,
      },
    ])
  );

  // The shift panel's reads.
  await page.route('**/api/v1/equipment-checks/shifts/*/checklists', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/shifts/*/handoff', (r) => json(r, null));
  await page.route('**/api/v1/scheduling/shifts/*/my-attendance', (r) => json(r, null));
  await page.route('**/api/v1/label-printers**', (r) => json(r, []));
  await page.route('**/api/v1/scheduling/shifts/*/attendance', (r) =>
    r.request().url().includes(checkinId) ? json(r, REFUSED, 403) : json(r, [])
  );
  await page.route('**/api/v1/scheduling/shifts/*/calls', (r) =>
    r.request().url().includes(checkinId) ? json(r, REFUSED, 403) : json(r, [])
  );
  await page.route('**/api/v1/scheduling/shifts/*/assignments', (r) => {
    if (r.request().url().includes(checkinId)) return json(r, REFUSED, 403);
    const id = new URL(r.request().url()).pathname.split('/').at(-2) ?? '';
    const found = allShifts().find((s) => s.id === id);
    return json(
      r,
      (found?.roster ?? []).map((m) => ({
        id: m.assignment_id,
        shift_id: id,
        user_id: m.user_id,
        user_name: m.user_name,
        position: m.position,
        assignment_status: 'assigned',
      }))
    );
  });
  await page.route(/\/api\/v1\/scheduling\/shifts\/shift-[0-9-]+-(e1|r1)$/, (r) => {
    const id = new URL(r.request().url()).pathname.split('/').at(-1) ?? '';
    if (id === checkinId) return json(r, REFUSED, 403);
    const found = allShifts().find((s) => s.id === id);
    return json(r, { ...found, attendees: [] });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cm-shifts-you-can-open', async ({ page }) => {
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
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: ['scheduling.view'] });
  await mock(page, false);
  await page.goto('/scheduling');
  await settle(page);

  const main = page.getByRole('main');
  const grid = main.getByRole('grid', { name: /compact/ });
  /** The day panel's copy: the layout also keeps a hidden one. */
  const seen = (text: string) => main.getByText(text).locator('visible=true').first();
  const day = (n: number) => grid.getByRole('gridcell', { name: new RegExp(`^${n} `) });
  await expect(day(OPEN_DAY)).toBeVisible();
  // A firefighter's week carries no Rescue 1.
  await expect(main.getByText('Rescue 1')).toHaveCount(0);

  await recordShots(page, '8cm-shifts-you-can-open', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await centre(page, grid);
    });

    await shot('rule', async () => {
      await page.waitForTimeout(800);
      await centre(page, seen("You're on it"));
    });

    await shot('driver', async () => {
      await tap(page, day(DRIVER_DAY));
      const note = seen('The open seats need a qualification you do not hold yet.');
      await note.waitFor();
      await centre(page, seen('Open seat'));
      await page.waitForTimeout(1800);
      await centre(page, note);
    });

    await shot('take', async () => {
      await tap(page, day(OPEN_DAY));
      const take = main.getByRole('button', { name: 'Take a seat on this shift' }).locator('visible=true').first();
      await take.waitFor();
      await centre(page, take);
      await tap(page, take);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        url: `/api/v1/scheduling/shifts/${openShiftId}/signup`,
        body: { position: 'firefighter' },
      });
      await expect(page.getByText('Seat claimed.')).toBeVisible();
      await page.waitForTimeout(400);
      await centre(page, seen('Riding with you'));
    });

    await shot('checkin', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('link', { name: 'My Shifts', exact: true }).first());
      await settle(page);
      await tap(page, main.getByRole('button', { name: /^Past/ }));
      const row = main.getByRole('button', { name: /^Details for shift on/ }).first();
      await centre(page, row);
    });

    await shot(
      'crew',
      async () => {
        const row = main.getByRole('button', { name: /^Details for shift on/ }).first();
        await tap(page, row);
        const failed = page.getByText('The crew could not be loaded, so who is on this shift is not shown.');
        await failed.waitFor();
        const shiftPanel = page.getByRole('dialog', { name: 'Shift Details' });
        // A refused shift reads as not loaded, never as an empty one, and the
        // refusal is told once however many reads it stopped.
        await expect(shiftPanel.getByText('Not loaded', { exact: true })).toBeVisible();
        await expect(
          shiftPanel.getByText('The calls could not be loaded, so the calls logged on this shift are not shown.')
        ).toBeVisible();
        await expect(shiftPanel.getByRole('button', { name: /Log Call/ })).toHaveCount(0);
        await expect(page.getByText('You are not eligible to view this shift')).toHaveCount(1);
        await page.waitForTimeout(400);
        await centre(page, failed);
      },
      async () => {
        // The officer's routes are registered over the member's, and Playwright
        // answers from the newest, so a reload is all the switch needs.
        await mock(page, true);
        await page.goto('/scheduling');
        await settle(page);
        await centre(page, grid);
      }
    );

    await shot('officer', async () => {
      await tap(page, day(OPEN_DAY + 2));
      const rescue = seen('You are not cleared for any seat on this shift.');
      await rescue.waitFor();
      await centre(page, rescue);
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: 'Shift details' }).locator('visible=true').last());
      // A shift whose apparatus brings no riding positions has a plain Crew
      // Roster rather than a crew board; its Assign someone is the officer's.
      const panel = page.getByRole('dialog', { name: 'Shift Details' });
      const assign = panel.getByRole('button', { name: 'Assign someone', exact: true });
      await assign.waitFor();
      await centre(page, assign);
      await page.waitForTimeout(800);
      await centre(
        page,
        panel.getByText('No position on this shift matches your rank, qualifications or completed training', {
          exact: false,
        })
      );
    });
  });

  expect(state.posts).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
