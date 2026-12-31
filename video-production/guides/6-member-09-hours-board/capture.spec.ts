import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { EVERYONE, board, mockHoursBoard } from '../04-chief-17-hours-board/hoursBoard';

/**
 * Member Guide — "The Hours Board", as an ordinary member on a landscape
 * tablet.
 *
 * The board as 04-chief-17-hours-board set it up, with a Firefighters list
 * opened to Every member as the script's production note asks. The member
 * holds no leadership grant, so the Officers list (Leadership only) is not on
 * the board at all and Board settings is not offered (can_manage). The
 * member's own row is marked You. Earlier loads last year's board
 * (`GET /hours-board?start=…`, asserted).
 *
 * Every figure is mocked and every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-09-hours-board', async ({ page }) => {
  test.setTimeout(600_000);
  board.leadership = false;
  board.settings = {
    ...board.settings,
    enabled: true,
    lists: [
      EVERYONE,
      {
        id: 'list-firefighters',
        name: 'Firefighters',
        visibility: 'members',
        member_classes: [],
        ranks: ['firefighter'],
        position_ids: [],
      },
      {
        id: 'list-officers',
        name: 'Officers',
        visibility: 'leadership',
        member_classes: [],
        ranks: ['chief', 'captain', 'lieutenant'],
        position_ids: [],
      },
    ],
  };
  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mockHoursBoard(page);
  await page.goto('/events');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const menuItem = menuEntry(nav, { name: 'Hours Board', exact: true });
  await menuItem.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '6-member-09-hours-board', async (shot) => {
    await shot('menu', async () => {
      await centre(page, menuItem);
      await page.waitForTimeout(1200);
      await tap(page, menuItem);
      await expect(main.getByRole('heading', { name: 'Hours Board', exact: true })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Board settings' })).toHaveCount(0);
      const tabs = main.getByRole('tablist', { name: 'Lists' });
      await expect(tabs.getByRole('tab')).toHaveCount(2);
      await expect(tabs).not.toContainText('Officers');
      await settle(page);
      await page.waitForTimeout(1500);
    });

    await shot('totals', async () => {
      const totals = main.getByRole('list', { name: 'All Members totals' });
      await centre(page, totals);
      await page.waitForTimeout(2500);
    });

    await shot('you', async () => {
      const mine = main.getByRole('row').filter({ hasText: 'Alex Tester' });
      await expect(mine).toContainText('You');
      await centre(page, mine);
      await page.waitForTimeout(2500);
      const firefighters = main.getByRole('tab', { name: 'Firefighters' });
      await centre(page, firefighters);
      await tap(page, firefighters);
      await expect(firefighters).toHaveAttribute('aria-selected', 'true');
      await centre(page, main.getByRole('row').filter({ hasText: 'Alex Tester' }));
      await page.waitForTimeout(1500);
    });

    await shot('earlier', async () => {
      const earlier = main.getByRole('button', { name: 'Earlier', exact: true });
      await centre(page, earlier);
      await tap(page, earlier);
      await expect.poll(() => board.reads.at(-1)).toBe('2025-01-01');
      await expect(main.getByText(/January 1, 2025 – December 31, 2025/).first()).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('figures', async () => {
      const note = main.getByText('Shift hours and calls count once an officer finalizes the shift', { exact: false });
      await centre(page, note);
      await page.waitForTimeout(3000);
    });
  });
});
