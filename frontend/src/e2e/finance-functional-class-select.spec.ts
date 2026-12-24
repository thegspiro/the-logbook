import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * The "Expense classification" select on a purchase request's and a check
 * request's detail page.
 *
 * The select sat in one cell of the details grid with no width of its own. On
 * a phone the global rule in index.css raises every select to 16px so iOS does
 * not zoom on focus, and half of a 390px screen could not hold the chosen
 * option: "Category's cla…" in place of "Category's class (Management &
 * general)". One column of the laptop's four-column grid cut it off too. The
 * control now takes two columns (the whole row on a phone), and the category
 * option reads "Category: Management & general", which a full phone row holds.
 */

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'desktop 1280x800', width: 1280, height: 800 },
];

const STAMP = { createdAt: '2026-02-01T15:00:00Z', updatedAt: '2026-02-01T15:00:00Z' };

// The longest label the category fallback can show, so a fit here is a fit for
// every class.
const PURCHASE_REQUEST = {
  id: 'e2e-pr-class',
  requestNumber: 'PR-2026-0040',
  fiscalYearId: 'e2e-fy-2026',
  requestedBy: 'e2e-user-id',
  title: 'Replacement SCBA cylinders (6)',
  vendor: 'MSA Safety',
  estimatedAmount: '14820.00',
  status: 'approved',
  priority: 'medium',
  functionalClass: null,
  effectiveFunctionalClass: 'management_general',
  approvalSteps: [],
  ...STAMP,
};

const CHECK_REQUEST = {
  id: 'e2e-cr-class',
  requestNumber: 'CR-2026-0041',
  requestedBy: 'e2e-user-id',
  fiscalYearId: 'e2e-fy-2026',
  payeeName: 'Oakville Ladies Auxiliary',
  amount: '750.00',
  purpose: 'Department operating expense',
  status: 'approved',
  isAdvance: false,
  functionalClass: null,
  effectiveFunctionalClass: 'management_general',
  approvalSteps: [],
  ...STAMP,
};

const PAGES = [
  {
    name: 'purchase request',
    path: `/finance/purchase-requests/${PURCHASE_REQUEST.id}`,
    api: `**/api/v1/finance/purchase-requests/${PURCHASE_REQUEST.id}`,
    body: PURCHASE_REQUEST,
    subject: PURCHASE_REQUEST.requestNumber,
  },
  {
    name: 'check request',
    path: `/finance/check-requests/${CHECK_REQUEST.id}`,
    api: `**/api/v1/finance/check-requests/${CHECK_REQUEST.id}`,
    body: CHECK_REQUEST,
    subject: CHECK_REQUEST.requestNumber,
  },
];

// `signIn` installs a catch-all for /api/v1/**, and Playwright runs the most
// recently registered matching route first, so the detail stub goes after it.
const openDetail = async (page: Page, target: (typeof PAGES)[number]) => {
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await page.route(target.api, (route) => void route.fulfill(json(target.body)));
  await page.goto(target.path);
  const select = page.getByLabel(`Expense classification for ${target.subject}`);
  await expect(select).toBeVisible();
  return select;
};

/**
 * How many pixels the select's selected text overflows the room it has; zero
 * or less means it fits. Measured as in
 * finance-reimbursement-stage-selects.spec.ts: a canvas set to the select's
 * computed font, against the content box less 20px for the native arrow.
 */
const overflow = (select: Locator) =>
  select.evaluate((el) => {
    const node = el as HTMLSelectElement;
    const style = getComputedStyle(node);
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('no 2d canvas context');
    context.font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = node.options[node.selectedIndex]?.text ?? '';
    const textWidth = context.measureText(text).width;
    const room = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20;
    return { text, textWidth, room, over: textWidth - room };
  });

for (const viewport of VIEWPORTS) {
  test.describe(`expense classification select at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const target of PAGES) {
      test(`shows the whole chosen option on a ${target.name}`, async ({ page }) => {
        const select = await openDetail(page, target);
        const measured = await overflow(select);
        expect(measured.text).toBe('Category: Management & general');
        expect(measured.over, JSON.stringify(measured)).toBeLessThanOrEqual(0);
      });
    }
  });
}
