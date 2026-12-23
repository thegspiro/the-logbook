import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

// The template editor's seat rows. Beside the Details column and an open side
// navigation, a laptop leaves the seat card narrower than a large phone, and
// the seat's name box was squeezed to nothing under the Type box.

const OPTIONS = {
  apparatus: [
    {
      id: 'engine-1',
      unit_number: 'Engine 1',
      name: null,
      required_evoc_level_name: 'EVOC',
      status_name: 'In Service',
      is_available: true,
    },
  ],
  categories: [],
  mapped_event_types: [],
};

for (const width of [390, 768, 1100, 1440]) {
  test(`a seat's name and type do not overlap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, {
      permissions: [...TEST_USER.permissions, 'events.manage', 'apparatus_events.manage'],
    });
    await page.route('**/api/v1/apparatus-events/templates', (route) => route.fulfill(json([])));
    await page.route('**/api/v1/apparatus-events/options', (route) => route.fulfill(json(OPTIONS)));

    await page.goto('/events/admin?tab=apparatus_events');
    await page.getByRole('button', { name: 'New template' }).first().click();

    const card = page.getByRole('region', { name: 'Engine 1' });
    const name = card.getByLabel('Seat', { exact: true }).first();
    const type = card.getByLabel('Type', { exact: true }).first();
    await expect(name).toBeVisible();

    const nameBox = await name.boundingBox();
    const typeBox = await type.boundingBox();
    if (!nameBox || !typeBox) throw new Error('the seat fields have no layout box');
    expect(nameBox.width).toBeGreaterThanOrEqual(120);
    const apart = nameBox.x + nameBox.width <= typeBox.x || nameBox.y + nameBox.height <= typeBox.y;
    expect(apart, 'the Seat and Type boxes overlap').toBe(true);
  });
}
