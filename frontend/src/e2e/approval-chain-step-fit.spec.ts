import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * An approval chain's steps list each step's name, its approver and, where
 * nobody can act on it, the coverage warning, beside four 44px buttons (move
 * up, move down, edit, delete). The buttons never shrink, and on a phone they
 * took most of the row: the step's details were left a column a few letters
 * wide, so "Position: Fire Chief" broke mid-word and the warning ran one word
 * to a line. The details keep a readable width, and the buttons drop below
 * them when the row cannot hold both.
 */

const LONG_EMAIL = 'firedepartmentprocurementandpurchasingapprovals@your-department.invalid';

const step = (id: string, order: number, name: string, slug: string, approverType = 'position') => ({
  id,
  chainId: 'ch-purchases',
  stepOrder: order,
  name,
  stepType: 'approval',
  approverType,
  approverValue: slug,
  allowSelfApproval: false,
  required: true,
  createdAt: '2026-03-01T15:00:00Z',
});

const CHAIN = {
  id: 'ch-purchases',
  organizationId: 'org-1',
  name: 'Purchases',
  appliesTo: 'purchase_request',
  isDefault: true,
  isActive: true,
  createdBy: 'e2e-user-id',
  createdAt: '2026-03-01T15:00:00Z',
  updatedAt: '2026-03-01T15:00:00Z',
  steps: [
    step('st-treasurer', 1, 'Treasurer review', 'treasurer'),
    step('st-chief', 2, 'Chief approval', 'fire_chief'),
    // An email approver is shown verbatim, and an address is one unbreakable
    // word as far as the layout's minimum width is concerned.
    step('st-procurement', 3, 'Procurement notice', LONG_EMAIL, 'email'),
  ],
};

const coverage = (stepId: string, order: number, name: string, slug: string, label: string, ok: boolean) => ({
  chainId: CHAIN.id,
  chainName: CHAIN.name,
  chainIsActive: true,
  stepId,
  stepName: name,
  stepOrder: order,
  approverType: 'position',
  approverValue: slug,
  assigneeLabel: label,
  eligibleActiveCount: ok ? 1 : 0,
  problem: ok ? null : 'no_active_members',
  pendingRequestCount: ok ? 0 : 2,
});

async function mockChains(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => route.fulfill(json([CHAIN]))
  );
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) =>
    route.fulfill(
      json([
        coverage('st-treasurer', 1, 'Treasurer review', 'treasurer', 'Treasurer', true),
        coverage('st-chief', 2, 'Chief approval', 'fire_chief', 'Fire Chief', false),
      ])
    )
  );
  await page.route('**/api/v1/finance/settings', (route) =>
    route.fulfill(
      json({
        dualApprovalThreshold: null,
        dualApprovalThresholds: [],
        substantiationMode: 'warn',
        substantiationDays: 60,
        fundOverspendMode: 'warn',
        advanceReturnMethod: 'fixed_date',
        mileageRate: null,
      })
    )
  );
  await page.route('**/api/v1/finance/budget-categories**', (route) => route.fulfill(json([])));
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) =>
      route.fulfill(
        json([
          { id: 'r-treasurer', name: 'Treasurer', slug: 'treasurer' },
          { id: 'r-chief', name: 'Fire Chief', slug: 'fire_chief' },
        ])
      )
  );
}

/** Lines a text element occupies, from its height and line height. */
const lineCount = (el: Element) => {
  const style = getComputedStyle(el);
  return Math.round(el.getBoundingClientRect().height / parseFloat(style.lineHeight));
};

for (const viewport of [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small phone 360x740', width: 360, height: 740 },
  // From sm up the buttons sit beside the details again.
  { name: 'tablet 820x1180', width: 820, height: 1180 },
]) {
  test.describe(`Approval chain steps at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('keep each step’s approver and coverage warning readable', async ({ page }) => {
      await signIn(page, { permissions: ['finance.view', 'finance.approve', 'finance.configure_approvals'] });
      await mockChains(page);
      await page.goto('/finance/settings/approval-chains');

      await page.getByRole('button', { name: /^Purchases/ }).click();
      const steps = page.getByRole('list', { name: 'Steps in Purchases' });
      await expect(steps.getByText('Chief approval')).toBeVisible({ timeout: 10000 });

      for (const text of ['Position: Treasurer', 'Position: Fire Chief']) {
        const el = steps.getByText(text, { exact: true });
        await expect(el).toBeVisible();
        expect(await el.evaluate(lineCount), `"${text}" should sit on one line`).toBe(1);
      }
      // A sentence longer than a small phone's card may wrap once; what the
      // crushed column did was run it one word to a line.
      const warning = steps.getByText('No active member can act on this step', { exact: true });
      await expect(warning).toBeVisible();
      expect(
        await warning.evaluate(lineCount),
        'the coverage warning should take at most two lines'
      ).toBeLessThanOrEqual(2);
      // The long email wraps inside its step's card rather than running out of
      // it and under the buttons.
      const email = steps.getByText(`Email: ${LONG_EMAIL}`, { exact: true });
      await expect(email).toBeVisible();
      const overflow = await email.evaluate((el) => {
        const card = el.closest('.rounded.border');
        if (!card) return Number.POSITIVE_INFINITY;
        return el.getBoundingClientRect().right - card.getBoundingClientRect().right;
      });
      expect(overflow, 'the email approver should stay inside its card').toBeLessThanOrEqual(0);

      // The buttons are all still there and still full size.
      for (const label of ['Move Chief approval up', 'Edit Chief approval', 'Delete Chief approval']) {
        const box = await steps.getByRole('button', { name: label }).boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      }
    });
  });
}
