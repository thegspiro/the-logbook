import { expect, test } from '@playwright/test';
import { TEST_USER, json, signIn } from './helpers';

/**
 * A volunteer role row put its role picker, the seat count, Essential and the
 * remove button on one line, and only the picker could shrink. On a phone it
 * was left about four letters wide ("Tour", "Gree"), so an officer could not
 * read which role a row was. On a phone the picker takes its own line.
 */

const ROLES = [
  { value: 'tour_guide', label: 'Tour Guide' },
  { value: 'apparatus_operator', label: 'Apparatus Operator' },
];

for (const viewport of [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small phone 360x740', width: 360, height: 740 },
]) {
  test(`shows a volunteer role's whole name at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, { permissions: [...TEST_USER.permissions, 'events.view', 'events.manage'] });
    await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
      route.fulfill(json({ roles: ROLES, staffable_event_types: ['public_education'] }))
    );
    await page.goto('/events/new');

    await page.locator('#event-type').selectOption('public_education');
    await page.getByRole('button', { name: 'Add a role' }).click();
    const picker = page.getByRole('combobox', { name: 'Role 1' });
    await picker.selectOption('apparatus_operator');

    const room = await picker.evaluate((el) => {
      const select = el as HTMLSelectElement;
      const probe = document.createElement('span');
      probe.textContent = select.selectedOptions[0]?.textContent ?? '';
      probe.style.font = getComputedStyle(select).font;
      probe.style.position = 'absolute';
      document.body.append(probe);
      const needed = probe.getBoundingClientRect().width;
      probe.remove();
      return select.clientWidth - needed;
    });
    expect(room).toBeGreaterThan(0);
  });
}

test('lets three guides be asked for and two required, inside a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, { permissions: [...TEST_USER.permissions, 'events.view', 'events.manage'] });
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    route.fulfill(json({ roles: ROLES, staffable_event_types: ['public_education'] }))
  );
  await page.goto('/events/new');

  await page.locator('#event-type').selectOption('public_education');
  await page.getByRole('button', { name: 'Add a role' }).click();
  await page.getByRole('spinbutton', { name: 'How many for role 1' }).fill('3');
  const required = page.getByRole('combobox', { name: 'How many are required for role 1' });
  await required.selectOption({ label: '2 of 3 required' });

  await expect(required).toHaveValue('2');
  const box = await required.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(360);
});
