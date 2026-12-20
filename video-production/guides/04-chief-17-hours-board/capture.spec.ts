import { expect, test } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { EVERYONE, board, mockHoursBoard } from './hoursBoard';

/**
 * Fire Chief guide, Chapter 7 — "Year-End Awards: The Hours Board", on a
 * landscape tablet.
 *
 * Members Admin › Settings › Hours Board, as an officer with members.manage:
 * Show the board, the time frame, the order, and a new "Officers" list that
 * starts Leadership only and is narrowed to the officer ranks. Each change is
 * written by the section's autosave and asserted from the last PUT. Then the
 * board itself, on the Officers tab, ranked by total hours.
 *
 * Every figure is mocked and every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const OFFICER_RANKS = ['chief', 'captain', 'lieutenant'];

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-17-hours-board', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mockHoursBoard(page);
  await page.goto('/members/admin/settings/hours-board');

  const main = page.getByRole('main');
  const toggle = main.getByRole('switch', { name: 'Show the board' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await settle(page);
  const last = () => board.writes.at(-1) as typeof board.settings | undefined;

  await recordShots(page, '04-chief-17-hours-board', async (shot) => {
    // ── Setting it up ──

    await shot('switch', async () => {
      await centre(page, toggle);
      await page.waitForTimeout(800);
      await tap(page, toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => last()?.enabled).toBe(true);
      await page.waitForTimeout(800);
    });

    await shot('time-frame', async () => {
      await expect(main.getByLabel('Year starts in')).toHaveValue('1');
      await expect(main.getByLabel('On day')).toHaveValue('1');
      await expect(main.getByLabel('Each board covers')).toHaveValue('year');
      await centre(page, main.getByLabel('Each board covers'));
      await page.waitForTimeout(1500);
      await expect(main.getByLabel('Ranked by')).toHaveValue('total_hours');
      await expect(main.getByLabel('Places')).toHaveValue('medals');
      await centre(page, main.getByLabel('Places'));
      await page.waitForTimeout(1500);
    });

    await shot('add-list', async () => {
      const add = main.getByRole('button', { name: 'Add list', exact: true });
      await centre(page, add);
      await tap(page, add);
      await expect.poll(() => last()?.lists.length).toBe(2);
      const name = main.getByLabel('List name').nth(1);
      await centre(page, name);
      await tap(page, name);
      await name.pressSequentially('Officers', { delay: 90 });
      await expect.poll(() => last()?.lists[1]?.name).toBe('Officers');
      const visibility = main.locator(`select[id$="-visibility"]`).nth(1);
      await expect(visibility).toHaveValue('leadership');
      await page.waitForTimeout(1200);
    });

    await shot('ranks', async () => {
      const officers = main
        .locator('li')
        .filter({ has: page.getByLabel('List name') })
        .nth(1);
      const ranks = officers.getByRole('group', { name: /^Rank/ });
      await centre(page, ranks);
      for (const label of ['Chief', 'Captain', 'Lieutenant']) {
        await tap(page, ranks.getByLabel(label, { exact: true }));
        await page.waitForTimeout(300);
      }
      await expect.poll(() => last()?.lists[1]?.ranks).toEqual(OFFICER_RANKS);
      expect(last()?.lists).toEqual([
        EVERYONE,
        {
          id: expect.any(String),
          name: 'Officers',
          visibility: 'leadership',
          member_classes: [],
          ranks: OFFICER_RANKS,
          position_ids: [],
        },
      ]);
      await page.waitForTimeout(800);
      await centre(page, officers.getByText('Leadership means members who manage settings', { exact: false }));
      await page.waitForTimeout(1500);
    });

    // ── The board ──

    await shot('board', async () => {
      await page.goto('/members/hours-board');
      await expect(main.getByRole('heading', { name: 'Hours Board', exact: true })).toBeVisible();
      await settle(page);
      const tabs = main.getByRole('tablist', { name: 'Lists' });
      await expect(tabs.getByRole('tab')).toHaveCount(2);
      await page.waitForTimeout(1200);
      const officersTab = tabs.getByRole('tab', { name: /^Officers/ });
      await expect(officersTab).toContainText('Leadership only');
      await tap(page, officersTab);
      await expect(officersTab).toHaveAttribute('aria-selected', 'true');
      // The three officers; at tablet width the table is cards, so its header row is hidden.
      await expect(main.getByRole('row')).toHaveCount(3);
      await expect(main.getByRole('row').first()).toContainText('Dana Smith');
      await page.waitForTimeout(2000);
    });

    await shot('figures', async () => {
      const note = main.getByText('Hours worked for other agencies are never added to the total.', { exact: false });
      await centre(page, note);
      await page.waitForTimeout(3500);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Hours Board', exact: true }));
      await settle(page);
    });
  });
});
