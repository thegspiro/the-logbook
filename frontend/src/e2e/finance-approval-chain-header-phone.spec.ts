import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Finance > Settings > Approval Chains, on a phone, as the Treasurer sees it.
 *
 * Each chain's header row held its name beside the step count and the edit
 * and delete buttons, which do not shrink. The row did not wrap, so at 390px
 * the name took what was left and wrapped a word a line.
 */

const CHAIN = '00000000-0000-4000-8000-0000000000c1';

const chain = {
  id: CHAIN,
  organizationId: 'org-1',
  name: 'Purchase Request Approval',
  description: null,
  appliesTo: 'purchase_request',
  isDefault: true,
  isActive: true,
  createdBy: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  steps: [
    {
      id: '00000000-0000-4000-8000-0000000000c2',
      chainId: CHAIN,
      stepOrder: 1,
      name: 'Treasurer review',
      stepType: 'approval',
      approverType: 'position',
      approverValue: 'treasurer',
      allowSelfApproval: false,
      required: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ],
};

const openChains = async (page: Page) => {
  await signIn(page, { permissions: ['finance.view', 'finance.configure_approvals'] });
  // `signIn` installs a catch-all for /api/v1/**, and Playwright runs the most
  // recently registered matching route first, so these go on after it.
  await page.route('**/api/v1/finance/approval-chains/approver-coverage**', (route) => route.fulfill(json([])));
  await page.route(
    (url) => url.pathname === '/api/v1/finance/approval-chains',
    (route) => route.fulfill(json([chain]))
  );
  await page.goto('/finance/settings/approval-chains');
};

test.describe('approval chain header on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps the chain's name readable beside its buttons", async ({ page }) => {
    await openChains(page);

    const title = page.getByRole('heading', { level: 3, name: 'Purchase Request Approval' });
    await expect(page.getByRole('button', { name: 'Edit chain Purchase Request Approval' })).toBeVisible();
    await expect(title).toBeVisible();
    const box = await title.boundingBox();
    // One line of text: the name is laid out at its own width, not squeezed
    // into a column a word wide.
    expect(box?.height ?? 0).toBeLessThan(32);
  });
});
