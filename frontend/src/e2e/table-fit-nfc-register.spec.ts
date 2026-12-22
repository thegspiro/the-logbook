import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';
import { TABLE_FIT_VIEWPORTS, expectTableFitsItsCard } from './tableFit';

const tag = (i: number, overrides: Record<string, unknown>) => ({
  id: `tag-${i}`,
  item_id: null,
  storage_area_id: null,
  check_compartment_id: null,
  uid_preview: `4C${i}7`,
  credential_type: 'serial',
  label: 'Cylinder neck',
  status: 'active',
  linked_by: 'user-1',
  linked_by_name: 'Captain Josephine Abernathy-Whitfield',
  linked_at: '2026-09-23T15:30:00Z',
  template_name: null,
  last_scanned_at: '2026-10-11T22:45:00Z',
  ...overrides,
});

const TAGS = [
  tag(1, { kind: 'item', item_id: 'item-1', target_name: 'MSA G1 Self-Contained Breathing Apparatus 4500 PSI' }),
  tag(2, {
    kind: 'compartment',
    check_compartment_id: 'compartment-1',
    target_name: 'Driver Side Rear Compartment D3',
    template_name: 'Engine 14 Morning Readiness Check',
    status: 'lost',
    last_scanned_at: null,
  }),
  tag(3, { kind: 'storage_area', storage_area_id: 'area-1', target_name: 'Shelf B', label: null }),
];

// In card mode a cell is a flex row, so a tag's label and its "Linked … by …"
// line sat side by side and each wrapped to a word or two a line. The card is
// `overflow-hidden`, so a table wider than it is clipped, not scrolled.
test.describe('Inventory — NFC tag register table', () => {
  for (const viewport of [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]) {
    test(`/inventory/admin/nfc/tags — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: [...TEST_USER.permissions, 'inventory.view', 'inventory.manage'] });
      await page.route(/\/api\/v1\/inventory\/nfc\/settings/, (route) => {
        void route.fulfill(json({ enabled: true }));
      });
      await page.route(/\/api\/v1\/inventory\/nfc-tags(\?.*)?$/, (route) => {
        void route.fulfill(json({ items: TAGS, total: TAGS.length }));
      });
      await page.goto('/inventory/admin/nfc/tags');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Last tapped' }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'NFC tag register table');

      // On a tablet the search box shared half the row with two buttons and showed four letters.
      const search = await page.getByLabel('Search', { exact: true }).boundingBox();
      expect(search?.width ?? 0).toBeGreaterThan(130);

      // The label starts above its "Linked" line, not beside it.
      const label = await table.getByText('Cylinder neck').first().boundingBox();
      const linked = await table
        .getByText(/^Linked/)
        .first()
        .boundingBox();
      expect(linked?.y ?? 0).toBeGreaterThanOrEqual((label?.y ?? 0) + (label?.height ?? 0) - 1);

      // The stacked view hides the header's select-all box, so its own shows then, and only then.
      const stacked = await table.locator('thead').evaluate((el) => getComputedStyle(el).display === 'none');
      const selectAll = page.getByRole('checkbox', { name: 'Select all shown' });
      await expect(selectAll).toHaveCount(stacked ? 1 : 0);
      if (stacked) {
        await selectAll.check();
        await expect(page.getByText(`${TAGS.length} selected`)).toBeVisible();
      }
    });
  }
});
