import { expect, test } from '@playwright/test';

import type { BudgetCategory } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, choose, recordShots, tap } from '../../lib/recorder';
import {
  VIEW,
  budgetLine,
  category,
  fiscalYear,
  oakville,
  open,
  openFinance,
  pickDate,
  ring,
  type,
  LINE_APPARATUS,
  LINE_GEAR,
  goTo,
} from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 2 — "Set Up the Fiscal Year", on a landscape tablet.
 *
 * A department with nothing in Finance yet, in December 2025. The Treasurer
 * creates FY 2026, which the API returns as a draft taking requests
 * (`FinanceService.create_fiscal_year`), then the Training category with its
 * owner position, classification and charge rule. Off camera the other
 * categories and lines are entered the same way; on Budgets the Training line
 * is the one added on camera. Every amount is invented.
 */

const dept = oakville();
const ready = dept.categories;
dept.years = [];
dept.categories = [];
dept.budgets = [];

/** Last year's budget typed in off camera: every line but Training's. */
function enterTheRest() {
  const training = dept.categories.find((c) => c.name === 'Training');
  dept.categories = ready.map((c) => (c.id === 'cat-training' && training ? training : c));
  dept.budgets = [
    budgetLine(dept, LINE_APPARATUS, 'cat-apparatus', 36000),
    budgetLine(dept, 'line-fuel', 'cat-fuel', 18000),
    budgetLine(dept, 'line-insurance', 'cat-insurance', 28400),
    budgetLine(dept, 'line-station', 'cat-station', 9000),
    budgetLine(dept, 'line-station-2', 'cat-station', 3000, 0, 0, { stationId: 'st-2' }),
    budgetLine(dept, LINE_GEAR, 'cat-gear', 64000),
    budgetLine(dept, 'line-utilities', 'cat-utilities', 21600),
  ];
}

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-02-fiscal-year', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2025-12-02T16:00:00Z', {
    'POST fiscal-years': ({ body }) => {
      const year = fiscalYear(2026, {
        name: String(body.name),
        startDate: String(body.startDate),
        endDate: String(body.endDate),
        planningStage: 'requests',
        requestsOpen: true,
      });
      dept.years.push(year);
      return year;
    },
    'POST budget-categories': ({ body }) => {
      const cat = category('cat-training', String(body.name), body as Partial<BudgetCategory>);
      dept.categories.push(cat);
      return cat;
    },
    'POST budgets': ({ body }) => {
      const line = budgetLine(dept, 'line-training', String(body.categoryId), Number(body.amountBudgeted));
      dept.budgets.push(line);
      return line;
    },
  });
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  await open(page, '/finance', main.getByRole('heading', { name: 'Budget Health' }), 'header');

  await recordShots(page, '17-treasurer-02-fiscal-year', async (shot) => {
    await shot('needs', async () => {
      await page.waitForTimeout(500);
    });

    await shot('year', async () => {
      await goTo(page, 'Settings');
      await tap(page, main.getByRole('button', { name: 'New Fiscal Year' }));
      await expect(dialog.getByRole('heading', { name: 'Create Fiscal Year' })).toBeVisible();
      await type(page, dialog.locator('#create-fy-name'), 'FY 2026', 90);
      await pickDate(page, dialog.locator('#create-fy-start'), '2026-01-01');
      await pickDate(page, dialog.locator('#create-fy-end'), '2026-12-31');
      await page.waitForTimeout(2500);
      await tap(page, dialog.getByRole('button', { name: 'Create', exact: true }));
      await expect(dialog).toBeHidden();
    });

    await shot('draft', async () => {
      const badge = main.getByText('Draft', { exact: true });
      await expect(badge).toBeVisible();
      await ring(page, badge, 2500);
    });

    await shot('category', async () => {
      await tap(page, main.getByRole('button', { name: 'New Category' }));
      await expect(dialog.getByRole('heading', { name: 'Create Budget Category' })).toBeVisible();
      await type(page, dialog.locator('#category-name'), 'Training', 90);
      await type(page, dialog.locator('#category-description'), 'Courses, instructors and certification fees', 25);
    });

    await shot('owner', async () => {
      await centre(page, dialog.locator('#category-owner'));
      await choose(page, dialog.locator('#category-owner'), 'pos-training');
    });

    await shot('class', async () => {
      await centre(page, dialog.locator('#category-functional-class'));
      await page.waitForTimeout(1500);
      await choose(page, dialog.locator('#category-functional-class'), 'program');
    });

    await shot(
      'charge',
      async () => {
        await centre(page, dialog.locator('#category-charge-access'));
        await choose(page, dialog.locator('#category-charge-access'), 'open');
        await page.waitForTimeout(1200);
        await tap(page, dialog.getByRole('button', { name: 'Create', exact: true }));
        await expect(dialog).toBeHidden();
        await expect(main.getByText('Owner: Training Officer')).toBeVisible();
      },
      async () => {
        enterTheRest();
        await open(page, '/finance/budgets', main.getByRole('button', { name: 'Add budget line' }));
      }
    );

    await shot('line', async () => {
      await tap(page, main.getByRole('button', { name: 'Add budget line' }));
      await expect(dialog.getByRole('heading', { name: 'Add budget line' })).toBeVisible();
      await choose(page, dialog.locator('#budget-category'), 'cat-training');
      await ring(page, dialog.locator('#budget-station'), 1800);
      await type(page, dialog.locator('#budget-amount'), '22500', 90);
      await tap(page, dialog.getByRole('button', { name: 'Add budget line' }));
      await expect(dialog).toBeHidden();
    });

    await shot('table', async () => {
      await expect(main.locator('td').filter({ hasText: /^Training$/ })).toBeVisible();
      await centre(page, main.locator('table'));
    });

    await shot('limit', async () => {
      const row = main.getByRole('row').filter({ hasText: 'Training Officer' });
      await centre(page, row);
      await ring(page, row, 3500);
    });
  });
});
