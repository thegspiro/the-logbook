import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Each row of My Admin Hours puts the category name and its status badge on
 * one line, with the row's actions (Edit & resubmit, Withdraw) in a column
 * beside them. On a phone that line did not wrap: the badge kept its width
 * and ran out of its column, underneath the action buttons, so "Rejected" was
 * half covered by the pencil of "Edit & resubmit". The badge must stay clear
 * of the actions, which go under the text where the row is too narrow for both.
 */

const ENTRY = {
  id: 'e-rejected',
  organizationId: 'org-1',
  userId: 'e2e-user-id',
  categoryId: 'cat-maint',
  clockInAt: '2026-12-09T00:00:00Z',
  clockOutAt: '2026-12-09T05:00:00Z',
  durationMinutes: 300,
  description: 'Truck bay floor and hose rack',
  entryMethod: 'manual',
  status: 'rejected',
  approvedBy: 'u-brooks',
  approvedAt: '2026-12-10T15:00:00Z',
  rejectionReason: 'The end time looks wrong. Please correct it.',
  sourceEventId: null,
  sourceRsvpId: null,
  createdAt: '2026-12-09T05:00:00Z',
  updatedAt: '2026-12-10T15:00:00Z',
  categoryName: 'Station Maintenance',
  categoryColor: '#2563EB',
  userName: 'Alex Tester',
  approverName: 'Lt. Taylor Brooks',
  sourceEventName: null,
};

async function mockAdminHours(page: Page) {
  await signIn(page);
  await page.route('**/api/v1/admin-hours/categories**', (route) => route.fulfill(json([])));
  await page.route('**/api/v1/admin-hours/active**', (route) => route.fulfill(json(null)));
  await page.route('**/api/v1/admin-hours/compliance/**', (route) => route.fulfill(json([])));
  await page.route('**/api/v1/admin-hours/entries/my**', (route) =>
    route.fulfill(json({ entries: [ENTRY], total: 1, skip: 0, limit: 25 }))
  );
}

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'small phone', width: 360, height: 780 },
  { name: 'tablet portrait', width: 820, height: 1180 },
]) {
  test.describe(`at ${viewport.name} width`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('keeps the status badge clear of the row actions', async ({ page }) => {
      await mockAdminHours(page);
      await page.goto('/admin-hours');
      const row = page.getByRole('list', { name: 'My hours entries' }).getByRole('listitem').first();
      const badge = row.getByText('Rejected', { exact: true });
      const edit = row.getByRole('button', { name: /^Edit Station Maintenance/ });
      await expect(badge).toBeVisible();
      await expect(edit).toBeVisible();

      const badgeBox = await badge.boundingBox();
      const editBox = await edit.boundingBox();
      if (!badgeBox || !editBox) throw new Error('nothing drawn to measure');
      const beside = badgeBox.x + badgeBox.width <= editBox.x;
      const above = badgeBox.y + badgeBox.height <= editBox.y;
      expect(beside || above, 'the badge is under the Edit button').toBe(true);
    });

    // The buttons kept their width beside the text, which left the rejection
    // reason a column a word or two wide.
    test('gives the rejection reason the width of the row', async ({ page }) => {
      await mockAdminHours(page);
      await page.goto('/admin-hours');
      const row = page.getByRole('list', { name: 'My hours entries' }).getByRole('listitem').first();
      const reason = row.getByText(/^Rejected: The end time looks wrong/);
      await expect(reason).toBeVisible();
      const rowBox = await row.boundingBox();
      const reasonBox = await reason.boundingBox();
      if (!rowBox || !reasonBox) throw new Error('nothing drawn to measure');
      expect(reasonBox.width).toBeGreaterThan(rowBox.width * 0.75);
    });
  });
}
