import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A member's profile says whether they are cleared to staff, and why not, and
 * an officer can mark another reason from a phone as well as a desk.
 */

const HELD = {
  applies: true,
  cleared: false,
  can_see_reason: true,
  can_change: true,
  can_add: true,
  reasons: ['on_leave', 'out_of_compliance'],
  stops: ['shift_signup', 'training_seats'],
  leave_start: '2026-12-20',
  leave_end: '2027-01-10',
  lapses: [
    {
      id: 'lapse-1',
      state: 'warned',
      label: 'Emergency vehicle operator recertification',
      lapses_on: '2027-01-31',
      warned_at: '2026-12-01T17:00:00Z',
      grace_ends_on: '2027-02-14',
    },
  ],
  holds: [
    {
      id: 'hold-1',
      reason: 'out_of_compliance',
      state: 'in_effect',
      note: 'Your CPR card lapsed on December 1. Sign up for the January class at https://training.example.org/classes/cpr-basic-life-support-provider-renewal.',
      effective_at: '2026-12-27T17:00:00Z',
      placed_by_name: 'Dana Chief',
    },
  ],
};

for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`shows why a member is not cleared, and lets an officer add a reason, on a ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page, { memberRecord: true, permissions: ['members.view', 'members.confirm_clearance'] });
    await page.route('**/api/v1/users/*/clearance', (route) => void route.fulfill(json(HELD)));
    let saved: unknown = null;
    await page.route('**/api/v1/users/*/clearance/holds', (route) => {
      saved = route.request().postDataJSON();
      return route.fulfill(json({ clearance: HELD, email_sent: true, shifts_released: 1 }));
    });
    await page.goto('/members/member-2');

    const card = page.getByRole('region', { name: 'Cleared to staff' });
    await expect(card.getByText('Not cleared to staff')).toBeVisible();
    await expect(card.getByText('Dec 20, 2026 to Jan 10, 2027', { exact: false })).toBeVisible();
    // A long link in the officer's message wraps inside the card.
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await card.getByRole('button', { name: 'Add another reason' }).click();
    const dialog = page.getByRole('dialog', { name: /not cleared to staff/ });
    await dialog.getByLabel(/^Reason/).selectOption('officer_decision');
    await dialog.getByLabel(/^Message to the member/).fill('See me before your next shift.');
    await dialog.getByRole('button', { name: 'Mark not cleared and email them' }).click();
    await expect(dialog).toBeHidden();
    expect(saved).toEqual({ reason: 'officer_decision', note: 'See me before your next shift.' });
    await expect(page.getByText(/taken off 1 shift\. .* was emailed\./)).toBeVisible();
  });
}
