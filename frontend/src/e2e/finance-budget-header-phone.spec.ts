import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A budget line's own page, on a phone, as a finance manager sees it.
 *
 * The header row held the line's name beside the Add amendment and Edit
 * buttons, which do not shrink. At 390px the buttons took the whole row and
 * the name was squeezed to zero width, wrapping one letter at a time under
 * them, so the page did not say which line it was.
 */

const LINE = '00000000-0000-4000-8000-0000000000b1';
const FY = '00000000-0000-4000-8000-0000000000f1';
const CATEGORY = '00000000-0000-4000-8000-0000000000c1';

const budget = {
  id: LINE,
  organizationId: 'org-1',
  fiscalYearId: FY,
  categoryId: CATEGORY,
  amountBudgeted: '42000.00',
  amountSpent: '0.00',
  amountEncumbered: '0.00',
  notes: null,
  categoryName: 'Turnout Gear',
  fiscalYearName: 'FY 2026',
  fiscalYearStatus: 'active',
  stationId: null,
  stationName: null,
  ownerPositionId: null,
  ownerPositionName: null,
  effectiveOwnerPositionId: null,
  effectiveOwnerPositionName: null,
  ownerInherited: true,
  originalAmount: '42000.00',
  amendmentsTotal: '0.00',
  amendmentCount: 0,
  pendingAmendmentCount: 0,
  amountEditable: false,
  amountPlanned: '0.00',
  createdBy: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const openLine = async (page: Page) => {
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  // `signIn` installs a catch-all for /api/v1/**, and Playwright runs the most
  // recently registered matching route first, so these go on after it.
  await page.route('**/api/v1/finance/fiscal-years', (route) =>
    route.fulfill(json([{ id: FY, name: 'FY 2026', status: 'active', isLocked: false }]))
  );
  await page.route('**/api/v1/finance/budget-categories', (route) => route.fulfill(json([])));
  await page.route(`**/api/v1/finance/budgets/${LINE}`, (route) => route.fulfill(json(budget)));
  await page.route(`**/api/v1/finance/budgets/${LINE}/amendments`, (route) => route.fulfill(json([])));
  await page.route(`**/api/v1/finance/budgets/${LINE}/transactions**`, (route) =>
    route.fulfill(json({ items: [], total: 0, limit: 20, offset: 0 }))
  );
  await page.goto(`/finance/budgets/${LINE}`);
};

test.describe('budget line header on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps the line's name readable beside the manager's buttons", async ({ page }) => {
    await openLine(page);

    const title = page.getByRole('heading', { level: 2, name: 'Turnout Gear' });
    await expect(page.getByRole('button', { name: 'Add amendment' })).toBeVisible();
    await expect(title).toBeVisible();
    const box = await title.boundingBox();
    // One line of text: the name is laid out at its own width, not squeezed
    // into a column a letter wide.
    expect(box?.width ?? 0).toBeGreaterThan(80);
    expect(box?.height ?? 0).toBeLessThan(40);
  });
});
