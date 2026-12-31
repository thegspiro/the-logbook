import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, bottomMost, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Short 8CY — "Who Sees the Hours Board", on a phone.
 *
 * Members Settings › Hours Board, as an officer with members.manage: Show the
 * board is switched on, then Add list makes an Officers list for the Captain
 * and Lieutenant ranks, which starts as Leadership only. Each change is
 * written by the section's autosave, the whole section every time
 * (`PUT /hours-board/settings`); the bodies are asserted. The menu then
 * offers Hours Board (`GET /hours-board/status` follows the switch), and the
 * officer's board has the All Members and Officers tabs, Officers badged
 * Leadership only.
 *
 * Off camera the capture signs in again as an ordinary member (no
 * settings.manage, members.manage or reports.view). The board mock answers as
 * `HoursBoardService.board` does for that viewer: a leadership list is left
 * out, so the one list left shows with no tabs, and the member's own row is
 * marked You. Every figure is mocked and every name is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const COLUMNS = ['shift_hours', 'training_hours', 'admin_hours', 'total_hours', 'calls'];
const YEAR = new Date().getFullYear();

const RANKS = [
  { code: 'captain', name: 'Captain' },
  { code: 'lieutenant', name: 'Lieutenant' },
  { code: 'engineer', name: 'Engineer' },
  { code: 'firefighter', name: 'Firefighter' },
];
const rankName = (code: string) => RANKS.find((r) => r.code === code)?.name ?? code;

interface List {
  id: string;
  name: string;
  visibility: 'members' | 'leadership';
  member_classes: string[];
  ranks: string[];
  position_ids: string[];
}

interface Settings {
  enabled: boolean;
  period_start_month: number;
  period_start_day: number;
  period: string;
  columns: string[];
  order: string;
  rank_by: string;
  ranking_style: string;
  include_former_members: boolean;
  lists: List[];
}

const state: {
  settings: Settings;
  leader: boolean;
  writes: Settings[];
  unmocked: Set<string>;
} = {
  settings: {
    enabled: false,
    period_start_month: 1,
    period_start_day: 1,
    period: 'year',
    columns: COLUMNS,
    order: 'ranked',
    rank_by: 'total_hours',
    ranking_style: 'medals',
    include_former_members: false,
    lists: [],
  },
  /** Whether the signed-in viewer holds a leadership permission. */
  leader: true,
  writes: [],
  unmocked: new Set<string>(),
};

// id, name, rank code, shift hours, training hours, admin hours, calls
const PEOPLE: [string, string, string, number, number, number, number][] = [
  ['u-dana', 'Dana Smith', 'captain', 1122, 118, 31.25, 197],
  ['u-riya', 'Riya Patel', 'engineer', 1086, 96.5, 8, 214],
  ['u-taylor', 'Taylor Brooks', 'lieutenant', 1010, 131.5, 22, 171],
  [TEST_USER.id, `${TEST_USER.first_name} ${TEST_USER.last_name}`, 'firefighter', 948, 74, 0, 188],
  ['u-morgan', 'Morgan Kim', 'firefighter', 702, 88, 4.5, 143],
  ['u-casey', 'Casey Moreno', 'lieutenant', 655, 102, 18, 129],
  ['u-jamie', 'Jamie Nguyen', 'firefighter', 590, 52.75, 2, 112],
];

const EVERYONE: List = {
  id: 'all',
  name: 'All Members',
  visibility: 'members',
  member_classes: [],
  ranks: [],
  position_ids: [],
};

/** The board as `GET /hours-board` answers the current viewer. */
function board() {
  const lists = (state.settings.lists.length ? state.settings.lists : [EVERYONE])
    .filter((entry) => entry.visibility === 'members' || state.leader)
    .map((entry) => {
      const rows = PEOPLE.filter(([, , rank]) => entry.ranks.length === 0 || entry.ranks.includes(rank))
        .map(([user_id, name, rank, shift, training, admin, calls]) => ({
          user_id,
          name,
          rank: rankName(rank),
          former_member: false,
          place: null as number | null,
          shift_hours: shift,
          training_hours: training,
          admin_hours: admin,
          total_hours: shift + training + admin,
          calls,
          events_attended: null,
          meetings_attended: null,
          external_hours: null,
        }))
        .sort((a, b) => b.total_hours - a.total_hours)
        .map((row, i) => ({ ...row, place: i + 1 }));
      return { id: entry.id, name: entry.name, visibility: entry.visibility, rows };
    });
  return {
    enabled: state.settings.enabled,
    period: 'year',
    period_start: `${YEAR}-01-01`,
    period_end: `${YEAR}-12-31`,
    previous_start: `${YEAR - 1}-01-01`,
    next_start: null,
    columns: COLUMNS,
    order: 'ranked',
    rank_by: 'total_hours',
    ranking_style: 'medals',
    lists,
    can_manage: state.leader,
  };
}

// Registered after signIn's fixtures, so it answers first.
async function mock(page: Page) {
  // The navigation and the app shell ask these on every page.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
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
  await page.route('**/api/v1/hours-board**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/hours-board/status')) return json(route, { enabled: state.settings.enabled });
    if (path.endsWith('/hours-board/options'))
      return json(route, { member_classes: ['operational', 'administrative'], ranks: RANKS, positions: [] });
    if (path.endsWith('/hours-board/settings')) {
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as Settings;
        state.writes.push(body);
        state.settings = body;
      }
      return json(route, state.settings);
    }
    if (path.endsWith('/hours-board')) return json(route, board());
    return json(route, { detail: 'Not found' }, 404);
  });
}

const MEMBER_PERMISSIONS = ['members.view', 'events.view', 'training.view', 'scheduling.view', 'documents.view'];

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cy-hours-board', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/') && r.method() !== 'GET')
        console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto('/members/admin/settings/hours-board');

  const main = page.getByRole('main');
  const toggle = main.getByRole('switch', { name: 'Show the board' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(main.getByLabel('List name')).toHaveValue('All Members');
  await settle(page);

  const lists = main.locator('li').filter({ has: page.getByRole('combobox', { name: 'Who can see it' }) });
  const officers = lists.nth(1);
  const menu = page.getByRole('navigation', { name: 'Side navigation' });

  await recordShots(page, '8cy-hours-board', async (shot) => {
    await shot('switch', async () => {
      await page.waitForTimeout(900);
      await centre(page, toggle);
      await tap(page, toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => state.writes.length).toBe(1);
      expect(state.writes[0]).toEqual(expect.objectContaining({ enabled: true, lists: [EVERYONE] }));
    });

    await shot('list', async () => {
      const add = main.getByRole('button', { name: 'Add list' });
      await tap(page, add);
      await expect(lists).toHaveCount(2);
      await expect.poll(() => state.writes.length).toBe(2);
      // A list with no name yet is saved under a placeholder (HoursBoardSection's savable).
      expect(state.writes[1]?.lists[1]).toEqual(
        expect.objectContaining({ name: 'Untitled list', visibility: 'leadership', ranks: [] })
      );
      const name = officers.getByLabel('List name');
      await tap(page, name);
      await name.pressSequentially('Officers', { delay: 60 });
      const rank = officers.getByRole('group', { name: /^Rank/ });
      await centre(page, rank);
      await tap(page, rank.getByRole('checkbox', { name: 'Captain' }));
      await tap(page, rank.getByRole('checkbox', { name: 'Lieutenant' }));
      await expect(rank.getByRole('checkbox', { name: 'Lieutenant' })).toBeChecked();
      await expect
        .poll(() => state.writes.at(-1)?.lists[1])
        .toEqual({
          id: expect.any(String),
          name: 'Officers',
          visibility: 'leadership',
          member_classes: [],
          ranks: ['captain', 'lieutenant'],
          position_ids: [],
        });
      expect(state.writes.at(-1)?.lists[0]).toEqual(EVERYONE);
      expect(state.writes.at(-1)?.enabled).toBe(true);
    });

    await shot('leadership', async () => {
      const who = officers.getByRole('combobox', { name: 'Who can see it' });
      await expect(who).toHaveValue('leadership');
      await centre(page, who);
      await expect(
        officers.getByText('Leadership means members who manage settings or the roster, or who can run reports.')
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot(
      'officer',
      async () => {
        await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
        await menu.waitFor();
        const entry = menuEntry(menu, { name: 'Hours Board', exact: true });
        await tap(page, entry);
        await page.waitForURL('**/members/hours-board');
        await expect(main.getByRole('heading', { name: 'Hours Board', exact: true })).toBeVisible();
        const tab = main.getByRole('tab', { name: /^Officers/ });
        await expect(main.getByRole('tab')).toHaveCount(2);
        await expect(tab.getByText('Leadership only')).toBeVisible();
        await settle(page);
        await tap(page, tab);
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await expect(main.getByText('Taylor Brooks').first()).toBeVisible();
      },
      async () => {
        // The same fixture user, reloaded without a leadership permission
        // (the fixtures answer /auth/me with TEST_USER and its grants).
        state.leader = false;
        await page.route('**/api/v1/auth/me', (route) =>
          json(route, { ...TEST_USER, permissions: MEMBER_PERMISSIONS })
        );
        await page.goto('/members/hours-board');
        await expect(main.getByRole('heading', { name: 'Hours Board', exact: true })).toBeVisible();
        await expect(main.getByText('Dana Smith').first()).toBeVisible();
        await settle(page);
      }
    );

    await shot('member', async () => {
      await expect(main.getByRole('tab')).toHaveCount(0);
      await expect(main.getByText('Leadership only')).toHaveCount(0);
      await expect(main.getByRole('link', { name: 'Board settings' })).toHaveCount(0);
      const you = main.getByText('You', { exact: true });
      await expect(you).toHaveCount(1);
      await page.waitForTimeout(1500);
      await centre(page, you);
    });

    await shot('figures', async () => {
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('Dana Smith').first());
      await page.waitForTimeout(600);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
