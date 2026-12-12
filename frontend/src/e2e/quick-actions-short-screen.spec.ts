import { test, expect, type Locator } from '@playwright/test';

import { signIn } from './helpers';

/**
 * The floating quick actions stack upward from the button above the bottom
 * navigation. On a landscape phone (568×320) the inventory page's four actions
 * are taller than the room between that button and the fixed mobile header,
 * and the topmost — Receive Stock, which the page header hides under 640px —
 * sat beneath the header, where a tap landed on the header instead.
 */

const SHORT_LANDSCAPE = { width: 568, height: 320 };

/** True when a tap at the control's centre reaches the control itself. */
async function reachable(control: Locator): Promise<boolean> {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) return false;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  return control.evaluate(
    (el, [px, py]) => {
      const hit = document.elementFromPoint(px ?? 0, py ?? 0);
      return !!hit && el.contains(hit);
    },
    [x, y]
  );
}

test.describe('Quick actions on a short landscape screen', () => {
  test.use({ viewport: SHORT_LANDSCAPE });

  test('every inventory quick action can be tapped, and Receive Stock opens', async ({ page }) => {
    await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
    await page.goto('/inventory');

    await page.getByRole('button', { name: 'Open quick actions' }).click();
    const receive = page.getByRole('button', { name: 'Receive Stock', exact: true });
    await expect(receive).toBeVisible();

    const actions = page
      .getByRole('button', { name: 'Close quick actions' })
      .locator('xpath=preceding-sibling::div[1]/button');
    const count = await actions.count();
    expect(count).toBeGreaterThan(2);
    for (let i = 0; i < count; i += 1) {
      const action = actions.nth(i);
      expect(await reachable(action), (await action.getAttribute('aria-label')) ?? `action ${String(i)}`).toBe(true);
    }

    await receive.click();
    await expect(page.getByRole('dialog', { name: 'Receive Stock' })).toBeVisible();
  });
});
