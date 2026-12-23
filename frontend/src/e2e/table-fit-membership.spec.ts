import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';
import { TABLE_FIT_VIEWPORTS, expectTableFitsItsCard } from './tableFit';

const PERMISSIONS = [...TEST_USER.permissions, 'members.manage_id_cards'];

// The ID cards page shows a "turned off" notice unless the integration reports connected.
const CONNECTED_INTEGRATIONS = [{ integration_type: 'nfc-id-cards', status: 'connected' }];

const OUTCOMES = ['checked_in', 'already_checked_in', 'member_inactive', 'unknown_card'];
const MEMBERS = ['Alexandra Ayala-Montgomery', 'Christopher Vanderbilt-Okonkwo', 'Maximiliano Fitzgerald-Hernandez'];

const CARD_TAPS = {
  items: OUTCOMES.map((outcome, i) => {
    const unknown = outcome === 'unknown_card';
    return {
      id: `tap-${i}`,
      tappedAt: `2026-10-1${i}T22:45:00Z`,
      outcome,
      source: i % 2 ? 'kiosk' : 'station',
      tagId: unknown ? null : `tag-${i}`,
      cardUidPreview: unknown ? null : `9F${i}A`,
      cardLabel: 'Replacement ID card (Station 14 issue)',
      unknownCardKey: unknown ? '04A1B2C3D4E5F6' : null,
      userId: unknown ? null : `user-${i}`,
      memberName: unknown ? null : (MEMBERS[i] ?? null),
      locationId: 'location-1',
      locationName: 'Station 14 Apparatus Bay Training Classroom',
      operatorId: 'operator-1',
      operatorName: 'Captain Josephine Abernathy-Whitfield',
      targetType: 'event',
      targetId: 'event-1',
      targetName: 'Quarterly Hazardous Materials Operations Refresher Drill',
    };
  }),
  total: OUTCOMES.length,
  limit: 50,
  offset: 0,
};

// The ID card tap log lists every tap with its time, outcome, member, card,
// reader and what it checked into. Its card is `overflow-hidden`, so on a
// tablet or a laptop a table wider than the card is clipped rather than
// scrolled, and the last columns cannot be reached at all.
test.describe('Member ID cards — tap log table', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/members/admin/id-cards?tab=taps — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: PERMISSIONS });
      await page.route('**/api/v1/integrations/connected**', (route) => {
        void route.fulfill(json(CONNECTED_INTEGRATIONS));
      });
      await page.route('**/api/v1/nfc-tags/taps**', (route) => {
        void route.fulfill(json(CARD_TAPS));
      });
      await page.goto('/members/admin/id-cards?tab=taps');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Outcome' }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'ID card tap log table');
    });
  }
});

const CARDS = MEMBERS.map((memberName, i) => ({
  id: `card-${i}`,
  organizationId: 'org-1',
  userId: `user-${i}`,
  uidPreview: `9F${i}A`,
  credentialType: i === 0 ? 'written' : 'uid',
  label: i === 0 ? 'Key fob' : 'Replacement ID card (Station 14 issue)',
  status: i === 1 ? 'suspended' : 'active',
  issuedAt: '2026-09-23T15:30:00Z',
  lastUsedAt: '2026-10-11T22:45:00Z',
  createdAt: '2026-09-23T15:30:00Z',
  updatedAt: '2026-09-23T15:30:00Z',
  autoSuspended: i === 1,
  memberName,
}));

// In card mode a cell is a flex row, so the card's name, last four characters,
// "Written" mark and issue date sat side by side as four pieces, and "Key fob"
// and the date wrapped to a word or two a line.
test.describe('Member ID cards — card list table', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/members/admin/id-cards?tab=cards — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: PERMISSIONS });
      await page.route('**/api/v1/integrations/connected**', (route) => {
        void route.fulfill(json(CONNECTED_INTEGRATIONS));
      });
      await page.route(/\/api\/v1\/nfc-tags(\?.*)?$/, (route) => {
        void route.fulfill(json({ items: CARDS, total: CARDS.length }));
      });
      await page.goto('/members/admin/id-cards?tab=cards');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Last used' }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'ID card list table');

      // The stacked view hides the header's select-all box, so its own shows then, and only then.
      const stacked = await table.locator('thead').evaluate((el) => getComputedStyle(el).display === 'none');
      const selectAll = page.getByRole('checkbox', { name: 'Select all shown' });
      await expect(selectAll).toHaveCount(stacked ? 1 : 0);
      if (stacked) {
        await selectAll.check();
        await expect(page.getByText(`${CARDS.length} selected`)).toBeVisible();
      }
    });
  }
});
