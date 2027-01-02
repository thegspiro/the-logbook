import { expect, test } from '@playwright/test';
import { signIn, TEST_USER } from './helpers';

const event = {
  id: 'open-sheet',
  organization_id: 'org-1',
  title: 'Troop Tour',
  event_type: 'public_education',
  location: 'Station 1',
  start_datetime: '2030-08-20T18:00:00Z',
  end_datetime: '2030-08-20T20:00:00Z',
  can_staff_event: true,
  requires_rsvp: false,
  allow_guests: false,
  is_mandatory: false,
  send_reminders: false,
  is_cancelled: false,
  is_recurring: false,
  going_count: 0,
  created_at: '2026-08-20T10:00:00Z',
  updated_at: '2026-08-20T10:00:00Z',
};

const guide = { role: 'tour_guide', label: 'Tour Guide', total: 3, filled: 1, remaining: 2 };
const staffing = {
  shift_id: 'shift-1',
  request_id: null,
  slots_total: 3,
  slots_filled: 1,
  roles: [{ ...guide, essential: true, required: 3 }],
  volunteers: [],
};
const seat = { role: 'tour_guide', label: 'Tour Guide', is_me: false, essential: true };
const board = {
  shift_id: 'shift-1',
  signed_up: false,
  seats: [{ ...seat, member_name: 'Jordan Avery' }, seat, seat],
};

test('changes how many an open sheet requires, inside a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, { permissions: [...TEST_USER.permissions, 'events.view', 'events.manage'] });
  let sent: unknown;
  await page.route('**/api/v1/events/open-sheet', (route) => route.fulfill({ json: event }));
  await page.route('**/api/v1/events/open-sheet/staffing/seats', (route) => route.fulfill({ json: board }));
  await page.route('**/api/v1/events/open-sheet/staffing', async (route) => {
    if (route.request().method() === 'PATCH') {
      sent = route.request().postDataJSON();
      await route.fulfill({ json: { ...staffing, roles: [{ ...guide, essential: true, required: 2 }] } });
      return;
    }
    await route.fulfill({ json: staffing });
  });
  await page.goto('/events/open-sheet');

  await page.getByRole('tab', { name: /Staffing/ }).click();
  await page.getByRole('button', { name: 'Change how many are required' }).click();
  const picker = page.getByRole('combobox', { name: 'Tour Guide' });
  await expect(picker).toHaveValue('3');
  await picker.selectOption({ label: '2 of 3 required' });
  const box = await picker.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(360);

  await page.getByRole('group', { name: 'How many are required' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Change how many are required' })).toBeVisible();
  expect(sent).toEqual({ roles: [{ role: 'tour_guide', required: 2 }] });
});
