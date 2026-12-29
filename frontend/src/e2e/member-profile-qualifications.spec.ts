import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A qualification's Edit and Remove buttons stay at the right of its row.
 *
 * A row's detail line runs "Granted … · Expires … · Entered directly", and one
 * with an expiry date is long enough that the row used to wrap: the two
 * buttons dropped to a line of their own at the left edge, under the text
 * they belong to. A unit test cannot see that, since jsdom lays nothing out,
 * so the row is measured here at a phone's width and a laptop's.
 */

const qualification = (id: string, code: string, label: string, expires: string | null, notes: string | null) => ({
  id,
  user_id: 'member-2',
  qualification_code: code,
  label,
  positions: ['driver'],
  granted_on: '2026-12-11',
  expires_on: expires,
  notes,
  source: 'manual',
  in_force: true,
});

const QUALIFICATIONS = [
  qualification('q-1', 'driver_operator', 'Driver / Operator', null, null),
  qualification(
    'q-2',
    'driver_trainer',
    'Driver Trainer',
    '2028-12-31',
    'Cleared by the training division after the regional instructor course; review with the annual road test.'
  ),
];

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'laptop', width: 1280, height: 900 },
]) {
  test.describe(`at ${viewport.name} width`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('keeps each qualification’s buttons on its row, at the right', async ({ page }) => {
      await signIn(page, { memberRecord: true, permissions: ['members.view', 'members.manage'] });
      await page.route('**/api/v1/users/member-2/qualifications', (route) => void route.fulfill(json(QUALIFICATIONS)));
      await page.route(
        '**/api/v1/users/member-2/service-history',
        (route) =>
          void route.fulfill(
            json({
              user_id: 'member-2',
              hire_date: null,
              periods: [],
              credited_days: 0,
              credited_years: 0,
              prior_days: 0,
              effective_service_start: null,
              is_recorded: false,
            })
          )
      );
      await page.route(
        '**/api/v1/users/member-2/supervisor',
        (route) => void route.fulfill(json({ member_id: 'member-2', current: null, history: [] }))
      );
      await page.goto('/members/member-2?tab=training');

      for (const label of ['Driver / Operator', 'Driver Trainer']) {
        const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `Edit ${label}` }) });
        await row.scrollIntoViewIfNeeded();
        const rowBox = await row.boundingBox();
        // The status badge sits on the row's first line, after the name.
        const badgeBox = await row.getByText('In force', { exact: true }).boundingBox();
        const editBox = await row.getByRole('button', { name: `Edit ${label}` }).boundingBox();
        const removeBox = await row.getByRole('button', { name: `Remove ${label}` }).boundingBox();
        expect(rowBox).not.toBeNull();
        expect(badgeBox).not.toBeNull();
        expect(editBox).not.toBeNull();
        expect(removeBox).not.toBeNull();
        if (!rowBox || !badgeBox || !editBox || !removeBox) return;

        // On the row's first line, beside the name rather than under the text.
        expect(Math.abs(editBox.y - badgeBox.y)).toBeLessThan(editBox.height);
        // To the right of the text, and ending at the row's right edge.
        expect(editBox.x).toBeGreaterThan(badgeBox.x + badgeBox.width);
        expect(removeBox.x + removeBox.width).toBeGreaterThan(rowBox.x + rowBox.width - 4);
        expect(removeBox.x + removeBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
      }
    });
  });
}
