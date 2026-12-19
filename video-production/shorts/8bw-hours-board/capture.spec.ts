import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8BW — "Who Ran the Most Calls This Year?", on a phone.
 *
 * Members Settings › Hours Board, as an officer with members.manage: Show the
 * board is switched on and Ranked by set to Calls run, each written by the
 * section's autosave (`PUT /hours-board/settings`, both asserted). Then the
 * board itself, ranked by calls with medals for the top three. Every figure is
 * mocked and every name is invented.
 */

const COLUMNS = ['shift_hours', 'training_hours', 'admin_hours', 'total_hours', 'calls'];

const state = {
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
    lists: [{ id: 'all', name: 'All Members', visibility: 'members', member_classes: [], ranks: [], position_ids: [] }],
  } as Record<string, unknown>,
  writes: [] as Record<string, unknown>[],
};

// name, rank, shift hours, training hours, admin hours, calls
const PEOPLE: [string, string, number, number, number, number][] = [
  ['Riya Patel', 'Engineer', 1086, 96.5, 8, 214],
  ['Dana Smith', 'Captain', 1122, 118, 31.25, 197],
  ['Jordan Lee', 'Firefighter', 948, 74, 0, 188],
  ['Taylor Brooks', 'Lieutenant', 1010, 131.5, 22, 171],
  ['Morgan Kim', 'Firefighter', 702, 88, 4.5, 143],
  ['Sam Ortiz', 'Firefighter', 655, 61, 0, 129],
  ['Jamie Nguyen', 'EMT', 590, 52.75, 2, 112],
];

const board = () => {
  const rows = PEOPLE.map(([name, rank, shift, training, admin, calls], i) => ({
    user_id: `u-${i}`,
    name,
    rank,
    former_member: false,
    place: i + 1,
    shift_hours: shift,
    training_hours: training,
    admin_hours: admin,
    total_hours: shift + training + admin,
    calls,
    events_attended: null,
    meetings_attended: null,
    external_hours: null,
  }));
  return {
    enabled: true,
    period: 'year',
    period_start: '2026-01-01',
    period_end: '2026-12-31',
    previous_start: '2025-01-01',
    next_start: null,
    columns: COLUMNS,
    order: 'ranked',
    rank_by: 'calls',
    ranking_style: 'medals',
    lists: [{ id: 'all', name: 'All Members', visibility: 'members', rows }],
    can_manage: true,
  };
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/hours-board/status')) return json(route, { enabled: state.settings.enabled === true });
    if (path.endsWith('/hours-board/options'))
      return json(route, {
        member_classes: ['operational', 'administrative'],
        ranks: [
          { code: 'captain', name: 'Captain' },
          { code: 'firefighter', name: 'Firefighter' },
        ],
        positions: [],
      });
    if (path.endsWith('/hours-board/settings')) {
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.writes.push(body);
        state.settings = { ...state.settings, ...body };
      }
      return json(route, state.settings);
    }
    return json(route, board());
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bw-hours-board', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto('/members/admin/settings/hours-board');

  const main = page.getByRole('main');
  const toggle = main.getByRole('switch', { name: 'Show the board' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await settle(page);

  await recordShots(page, '8bw-hours-board', async (shot) => {
    await shot('switch', async () => {
      await centre(page, toggle);
      await tap(page, toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => state.writes.some((w) => w.enabled === true)).toBe(true);
    });

    await shot('order', async () => {
      const rankBy = main.getByLabel('Ranked by');
      await choose(page, rankBy, 'calls');
      await expect.poll(() => state.writes.at(-1)?.rank_by).toBe('calls');
      await expect(main.getByLabel('Places')).toHaveValue('medals');
      await centre(page, main.getByLabel('Places'));
    });

    await shot('board', async () => {
      await page.goto('/members/hours-board');
      await expect(main.getByRole('heading', { name: 'Hours Board', exact: true })).toBeVisible();
      await expect(main.getByText('Riya Patel').first()).toBeVisible();
      await settle(page);
      await centre(page, main.getByText('Riya Patel').first());
    });
  });
});
