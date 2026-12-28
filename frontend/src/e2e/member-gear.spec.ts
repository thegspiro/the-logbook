import { test, expect, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Member Gear shows the list beside one member's gear where there is room, and
 * one or the other where there is not. Which is on screen is CSS, so jsdom
 * cannot check it.
 */

const NAMES = [
  ['Avery', 'Stone'],
  ['Casey', 'Brooks'],
  ['Drew', 'Patel'],
  ['Jordan', 'Ellis'],
  ['Morgan', 'Diaz'],
  ['Riley', 'Chen'],
  ['Sam', 'Whitaker'],
  ['Taylor', 'Reed'],
  ['Quinn', 'Harper'],
  ['Rowan', 'Blake'],
  ['Skyler', 'Fox'],
  ['Emerson', 'Lane'],
  ['Finley', 'Moss'],
  ['Harper', 'Cole'],
  ['Jamie', 'Fox'],
] as const;

const MEMBERS = NAMES.map(([first, last], index) => ({
  user_id: `member-${index}`,
  username: `${first}.${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  membership_number: `11${80 + index}`,
  rank: 'firefighter',
  station: 'Station 1',
  permanent_count: 4,
  checkout_count: last === 'Diaz' ? 1 : 0,
  issued_count: 2,
  overdue_count: last === 'Diaz' ? 1 : 0,
  total_items: last === 'Diaz' ? 7 : 6,
}));

const kept = (id: string, name: string) => ({
  assignment_id: id,
  item_id: id,
  item_name: name,
  serial_number: `SN-2025-${id}`,
  asset_tag: `OFD-${id}`,
  condition: 'good',
  assigned_date: '2025-03-04T17:00:00Z',
});

const stub = async (page: Page) => {
  await page.route('**/api/v1/inventory/members-summary**', (route) =>
    route.fulfill(json({ members: MEMBERS, total: MEMBERS.length }))
  );
  await page.route('**/api/v1/inventory/users/*/inventory', (route) =>
    route.fulfill(
      json({
        permanent_assignments: [
          kept('1001', 'Turnout coat, size 42'),
          kept('1002', 'Turnout pants, 34 x 32'),
          kept('1003', 'Helmet, black'),
          kept('1004', 'Portable radio 9'),
        ],
        active_checkouts: [
          {
            checkout_id: 'loan-1',
            item_id: 'camera',
            item_name: 'Thermal imaging camera',
            checked_out_at: '2026-01-05T17:00:00Z',
            expected_return_at: '2026-01-10T17:00:00Z',
            is_overdue: true,
          },
        ],
        issued_items: [
          {
            issuance_id: 'issue-1',
            item_id: 'gloves',
            item_name: 'Work gloves',
            quantity_issued: 2,
            issued_at: '2026-02-01T17:00:00Z',
            size: 'l',
          },
        ],
      })
    )
  );
  await page.route('**/api/v1/inventory/members/*/size-preferences', (route) =>
    route.fulfill(
      json({
        shirt_size: 'l',
        jacket_size: 'xl',
        pant_waist: '34',
        pant_inseam: '32',
        boot_size: '11',
        boot_width: 'W',
        glove_size: 'l',
      })
    )
  );
  await page.route('**/api/v1/inventory/requests**', (route) =>
    route.fulfill(
      json({
        requests: [
          {
            id: 'request-1',
            requester_id: 'member-4',
            requester_name: 'Morgan Diaz',
            item_name: 'Structural gloves',
            quantity: 1,
            requested_size: 'l',
            request_type: 'issuance',
            requested_duration: 'ongoing',
            priority: 'normal',
            status: 'pending',
            created_at: '2026-01-05T12:00:00Z',
          },
        ],
        total: 1,
      })
    )
  );
};

const expectNothingCutOff = async (page: Page) => {
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(spill).toBeLessThanOrEqual(0);
};

test.beforeEach(async ({ page }) => {
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage', 'members.view'] });
  await stub(page);
});

for (const { name, width, height, sideBySide } of [
  { name: 'laptop', width: 1280, height: 800, sideBySide: true },
  { name: 'tablet', width: 820, height: 1180, sideBySide: false },
  { name: 'phone', width: 390, height: 844, sideBySide: false },
]) {
  test(`opens a member and goes back to the list on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/inventory/admin/members');
    const list = page.getByRole('list', { name: 'Members', exact: true });
    const morgan = list.getByRole('link', { name: /Morgan Diaz/ });
    await expect(morgan).toContainText('1 overdue');
    await expect(morgan).toContainText('Asked for Structural gloves');
    await expectNothingCutOff(page);
    await morgan.click();

    const heading = page.getByRole('heading', { name: 'Morgan Diaz' });
    await expect(heading).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Check in: Thermal imaging camera' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Assigned to keep' }).getByRole('listitem')).toHaveCount(4);
    await expectNothingCutOff(page);

    const back = page.getByRole('link', { name: 'All members' });
    if (sideBySide) {
      await expect(list).toBeVisible();
      await expect(back).toBeHidden();
      return;
    }
    await expect(list).toBeHidden();
    if (name === 'phone') {
      const heights = await page
        .getByRole('tabpanel')
        .getByRole('button')
        .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    }
    await expect(heading).toBeFocused();
    // Chosen from down the list, the way back must not end up under the top bar.
    await expect(back).toBeInViewport();
    const uncovered = await back.evaluate((link) => {
      const box = link.getBoundingClientRect();
      return link.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    });
    expect(uncovered).toBe(true);
    await back.click();
    await expect(heading).toBeHidden();
    await expect(morgan).toBeFocused();
  });
}

test('checks one loan in from its own row, already ticked', async ({ page }) => {
  await page.goto('/inventory/admin/members?user=member-4');
  await page.getByRole('button', { name: 'Check in: Thermal imaging camera' }).click();
  await expect(page.getByRole('checkbox', { name: /Thermal imaging camera/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Helmet, black/ })).not.toBeChecked();
});
