import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockPlainProfile } from '../../lib/clearance';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 9 — "Confirm or Dismiss a Clearance Change", on a
 * landscape tablet.
 *
 * Members › Clearance to Staff, as a Chief who confirms clearance. Casey's CPR
 * lapsed and the grace period is over (proposed), Morgan's physical is the
 * same, Drew's lapse is fixed and waits to be confirmed, Riley is only warned,
 * and the Chief's own entry offers no decision. Casey is marked not cleared,
 * Casey's profile is opened, Keep them cleared is shown for Morgan, and Drew's
 * reason is ended. Each write is asserted, and the list is then answered as
 * the server would. Every name and date is invented; dates follow the render
 * day.
 */

const SCREEN = { width: 1180, height: 820 };
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const day = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);
const at = (offset: number) => `${day(offset)}T15:00:00Z`;
const HELP = 'Lieutenant Park runs the next CPR class. Call the station to be added.';

const item = (hold_id: string, state: string, label: string, dates: Record<string, string>) => ({
  hold_id,
  reason: 'out_of_compliance',
  state,
  label,
  lapses_on: null,
  warned_at: null,
  grace_ends_on: null,
  effective_at: null,
  fixed_at: null,
  ...dates,
});
const member = (user_id: string, member_name: string, future_shifts: number, items: ReturnType<typeof item>[]) => ({
  user_id,
  member_name,
  future_shifts,
  ready: items.every((i) => i.fixed_at !== null),
  can_decide: user_id !== TEST_USER.id,
  items,
});

const CASEY = 'member-2';
let waiting = [
  member(CASEY, 'Casey Nguyen', 2, [
    item('h-casey', 'proposed', 'CPR and AED', { lapses_on: day(-15), warned_at: at(-75), grace_ends_on: day(-1) }),
  ]),
  member('u-morgan', 'Morgan Lee', 1, [
    item('h-morgan', 'proposed', 'Annual physical', {
      lapses_on: day(-31),
      warned_at: at(-90),
      grace_ends_on: day(-1),
    }),
  ]),
  member('u-drew', 'Drew Patel', 0, [
    item('h-drew', 'in_effect', 'CPR and AED', { effective_at: at(-20), fixed_at: at(-1) }),
  ]),
  member('u-riley', 'Riley Park', 3, [
    item('h-riley', 'warned', 'CPR and AED', { lapses_on: day(40), warned_at: at(-20), grace_ends_on: day(54) }),
  ]),
  member(TEST_USER.id, `${TEST_USER.first_name} ${TEST_USER.last_name}`, 1, [
    item('h-self', 'warned', 'CPR and AED', { lapses_on: day(45), warned_at: at(-15), grace_ends_on: day(59) }),
  ]),
];
const cleared = {
  applies: true,
  cleared: true,
  can_see_reason: true,
  can_change: true,
  can_add: true,
  reasons: [] as string[],
  stops: [] as string[],
  leave_start: null,
  leave_end: null,
  holds: [] as unknown[],
  lapses: [] as unknown[],
};
let casey = { ...cleared };
const writes: [string, unknown][] = [];

async function mock(page: Page) {
  await mockPlainProfile(page, day(-1500));
  await page.route('**/api/v1/users/clearance/waiting', (route) => json(route, { members: waiting }));
  await page.route(`**/api/v1/users/${CASEY}/clearance`, (route) => json(route, casey));
  await page.route('**/api/v1/users/u-riley/clearance', (route) => json(route, cleared));
  await page.route('**/api/v1/users/*/with-roles', (route) => {
    const [first, last] = route.request().url().includes('u-riley') ? ['Riley', 'Park'] : ['Casey', 'Nguyen'];
    return json(route, {
      ...TEST_USER,
      id: route.request().url().includes('u-riley') ? 'u-riley' : CASEY,
      username: first.toLowerCase(),
      email: `${first.toLowerCase()}@oakville-fire.invalid`,
      first_name: first,
      last_name: last,
      full_name: `${first} ${last}`,
      organization_id: 'org-1',
      membership_number: '118',
      status: 'active',
      membership_type: 'active',
      member_class: 'operational',
      member_status: 'regular',
      service_since: day(-1500),
      positions: [],
      emergency_contacts: [],
      roles: [],
    });
  });
  await page.route('**/api/v1/users/*/clearance/holds/*/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    const [, user, action] = /users\/([^/]+)\/clearance\/holds\/[^/]+\/(\w+)$/.exec(path) ?? [];
    const body = route.request().postDataJSON() as { note: string | null };
    writes.push([`${String(user)} ${String(action)}`, body]);
    if (action === 'confirm') {
      casey = {
        ...cleared,
        cleared: false,
        reasons: ['out_of_compliance'],
        stops: ['training_seats'],
        holds: [
          {
            id: 'h-casey',
            reason: 'out_of_compliance',
            state: 'in_effect',
            label: 'CPR and AED',
            note: body.note,
            effective_at: at(0),
            placed_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
          },
        ],
      };
      waiting = waiting.map((m) =>
        m.user_id === CASEY
          ? member(CASEY, 'Casey Nguyen', 0, [item('h-casey', 'in_effect', 'CPR and AED', { effective_at: at(0) })])
          : m
      );
      return json(route, { clearance: casey, email_sent: true, shifts_released: 2 });
    }
    waiting = waiting.filter((m) => m.user_id !== user);
    return json(route, { clearance: cleared, email_sent: true, shifts_released: 0 });
  });
}

/** An in-app navigation, as a link makes; page.goto would reload the app and flash its loading screen. */
async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-25-clearance-decide', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, {
    memberRecord: true,
    permissions: [...TEST_USER.permissions, 'members.view', 'members.manage', 'members.confirm_clearance'],
  });
  await mock(page);
  await page.goto('/members/admin/clearance');

  const main = page.getByRole('main');
  const queue = main.getByRole('region', { name: /^Waiting for an officer/ });
  await queue.waitFor();
  await settle(page);

  await recordShots(page, '04-chief-25-clearance-decide', async (shot) => {
    await shot('list', async () => {
      await expect(queue.getByRole('heading', { level: 3 })).toHaveText(['Casey Nguyen', 'Morgan Lee', 'Drew Patel']);
      await page.waitForTimeout(3000);
    });

    await shot('casey', async () => {
      await centre(page, queue.getByText('The time to fix it has run out', { exact: false }).first());
      await page.waitForTimeout(3000);
    });

    await shot('confirm', async () => {
      await tap(page, queue.getByRole('button', { name: 'Mark not cleared: CPR and AED, Casey Nguyen' }));
      const dialog = page.getByRole('dialog', { name: 'Mark Casey Nguyen not cleared to staff' });
      await expect(
        dialog.getByText('They are taken off 2 shifts that have not started.', { exact: false })
      ).toBeVisible();
      await page.waitForTimeout(1500);
      const note = dialog.getByLabel(/^Message to the member/);
      await tap(page, note);
      await note.pressSequentially(HELP, { delay: 30 });
      await tap(page, dialog.getByRole('button', { name: 'Mark not cleared and email them' }));
      await expect(page.getByText('Marked not cleared. Casey Nguyen was emailed.')).toBeVisible();
      expect(writes.at(-1)).toEqual([`${CASEY} confirm`, { note: HELP }]);
      await page.waitForTimeout(1000);
    });

    await shot('profile', async () => {
      await goInApp(page, `/members/${CASEY}`);
      const card = main.getByRole('region', { name: 'Cleared to staff' });
      await card.waitFor();
      await centre(page, card);
      await expect(card.getByText('Not cleared to staff')).toBeVisible();
      await expect(card.getByText(HELP)).toBeVisible();
      await page.waitForTimeout(3000);
    });

    await shot('keep', async () => {
      await goInApp(page, '/members/admin/clearance');
      const keep = queue.getByRole('button', { name: 'Keep them cleared: Annual physical, Morgan Lee' });
      await keep.waitFor();
      await tap(page, keep);
      const dialog = page.getByRole('dialog', { name: 'Keep Morgan Lee cleared to staff' });
      await dialog.waitFor();
      const why = dialog.getByLabel(/^Why/);
      await tap(page, why);
      await why.pressSequentially('Physical is booked for Monday.', { delay: 40 });
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Keep them cleared' }));
      await expect(page.getByText('Morgan Lee stays cleared to staff.')).toBeVisible();
      expect(writes.at(-1)).toEqual(['u-morgan dismiss', { note: 'Physical is booked for Monday.' }]);
    });

    await shot('resolved', async () => {
      const fixed = queue.getByRole('button', { name: 'This is resolved: CPR and AED, Drew Patel' });
      await centre(page, fixed);
      await page.waitForTimeout(2500);
      await tap(page, fixed);
      const dialog = page.getByRole('dialog', { name: 'Confirm this is resolved' });
      await dialog.waitFor();
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Confirm and email them' }));
      await expect(page.getByText('Cleared to staff. Drew Patel was emailed.')).toBeVisible();
      expect(writes.at(-1)).toEqual(['u-drew end', { note: null }]);
    });

    await shot('self', async () => {
      const own = main.getByText('This is you, so another officer has to decide it.');
      await centre(page, own);
      await page.waitForTimeout(2500);
    });

    await shot('outro', async () => {
      await goInApp(page, '/members/u-riley');
      const mark = main
        .getByRole('region', { name: 'Cleared to staff' })
        .getByRole('button', { name: 'Mark not cleared' });
      await mark.waitFor();
      await centre(page, mark);
      await settle(page);
    });
  });
});
