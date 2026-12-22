import { expect, test } from '@playwright/test';

import type { ApprovalChain, ApprovalChainStep } from '../../../frontend/src/modules/finance/types';
import { SCALE, centre, choose, recordShots, tap } from '../../lib/recorder';
import { VIEW, oakville, open, openFinance, purchase, ring, step, type } from '../../lib/treasurer';

/**
 * Treasurer guide, Episode 4 — "Decide Who Approves What", on a landscape tablet.
 *
 * A purchase request with its steps listed, then Approval Chains: the
 * Treasurer creates a chain for everyday purchases and adds two steps. Which
 * chain a request takes is `ApprovalChainService.resolve_chain`'s choice, a
 * category match before an amount range before the default.
 *
 * The five cards above the chains are the department's guard rails. Changing
 * one needs `settings.manage`, which the Treasurer position does not start
 * with, so they show the rules with nothing to edit. The names are invented.
 */

const PR = '2b7d4e90-6a1c-4f38-8d52-c93e0b7a6f14';
const TITLE = 'Hose nozzles, Engine 2';

const chainStep = (
  chainId: string,
  stepOrder: number,
  name: string,
  approverValue: string,
  fields: Partial<ApprovalChainStep> = {}
): ApprovalChainStep => ({
  id: `${chainId}-${String(stepOrder)}`,
  chainId,
  stepOrder,
  name,
  stepType: 'approval',
  approverType: 'position',
  approverValue,
  allowSelfApproval: false,
  required: true,
  createdAt: `2026-01-05T15:0${String(stepOrder)}:00Z`,
  ...fields,
});

const chain = (id: string, name: string, steps: ApprovalChainStep[], fields: Partial<ApprovalChain> = {}) => ({
  id,
  organizationId: 'org-oakville',
  name,
  appliesTo: 'purchase_request' as const,
  isDefault: false,
  isActive: true,
  createdBy: 'u-treasurer',
  createdAt: '2026-01-05T15:00:00Z',
  updatedAt: '2026-01-05T15:00:00Z',
  steps,
  ...fields,
});

const dept = oakville();
dept.chains = [
  chain('chain-apparatus', 'Apparatus repairs', [chainStep('chain-apparatus', 1, 'Chief approval', 'fire_chief')], {
    budgetCategoryId: 'cat-apparatus',
    description: 'Only for purchases charged to Apparatus Repairs.',
  }),
  chain(
    'chain-large',
    'Large purchases',
    [
      chainStep('chain-large', 1, 'Treasurer review', 'treasurer'),
      chainStep('chain-large', 2, 'Chief approval', 'fire_chief'),
      chainStep('chain-large', 3, 'President approval', 'president'),
    ],
    { minAmount: '1000.00' }
  ),
];
dept.purchases = [
  purchase(PR, 'PR-2026-0051', TITLE, 'Valley Fire Equipment', 1200, {
    status: 'pending_approval',
    description: 'Two of the old nozzles leak at the bale. The quote is attached.',
    approvalSteps: [
      step('purchase_request', PR, 1, 'Treasurer review', 'Treasurer', { actedAt: '2026-10-12T15:00:00Z' }),
      step('purchase_request', PR, 2, 'Chief approval', 'Fire Chief', { status: 'pending' }),
      step('purchase_request', PR, 3, 'President approval', 'President', { status: 'pending' }),
    ],
  }),
];

const ROLES = [
  ['fire_chief', 'Fire Chief'],
  ['president', 'President'],
  ['training_officer', 'Training Officer'],
  ['treasurer', 'Treasurer'],
].map(([slug, name]) => ({ id: `role-${slug ?? ''}`, slug, name, permissions: [], is_system: true, priority: 50 }));

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test('capture 17-treasurer-04-approval-chains', async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, '2026-10-14T15:00:00Z', {
    'POST approval-chains': ({ body }) => {
      const made = chain('chain-everyday', String(body.name), [], { maxAmount: String(body.max_amount) });
      dept.chains = [made, ...dept.chains];
      return made;
    },
    'POST approval-chains/:id/steps': ({ params, body }) => {
      const target = dept.chains.find((c) => c.id === params.id);
      const made = chainStep(
        params.id ?? '',
        Number(body.step_order),
        String(body.name),
        String(body.approver_value),
        body.auto_approve_under ? { autoApproveUnder: String(body.auto_approve_under) } : {}
      );
      target?.steps.push(made);
      return made;
    },
  });
  await page.route('**/api/v1/roles', (route) => route.fulfill({ json: ROLES }));
  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  await open(page, `/finance/purchase-requests/${PR}`, main.getByRole('heading', { name: TITLE }));

  await recordShots(page, '17-treasurer-04-approval-chains', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(500);
    });

    await shot(
      'steps',
      async () => {
        await centre(page, main.getByText('President approval'));
      },
      async () => {
        await open(page, '/finance/settings/approval-chains', main.getByRole('button', { name: 'New Chain' }));
      }
    );

    await shot('chain', async () => {
      await tap(page, main.getByRole('button', { name: 'New Chain' }));
      await expect(main.getByRole('heading', { name: 'New Approval Chain' })).toBeVisible();
      await type(page, main.locator('#new-chain-name'), 'Everyday purchases', 50);
      await ring(page, main.locator('#new-chain-applies-to'), 1800);
      await ring(page, main.locator('#new-chain-category'), 1800);
      await type(page, main.locator('#new-chain-max'), '1000', 80);
      await tap(page, main.getByRole('button', { name: 'Create Chain' }));
      await expect(main.getByRole('heading', { name: 'Everyday purchases' })).toBeVisible();
    });

    const addStep = async (name: string, position: string) => {
      await tap(page, main.getByRole('button', { name: 'Add step' }));
      await expect(dialog.getByRole('heading', { name: 'Add step' })).toBeVisible();
      await type(page, dialog.locator('#step-name'), name, 50);
      await choose(page, dialog.locator('#step-approver-type'), 'position');
      await choose(page, dialog.locator('#step-approver-value'), position);
    };

    await shot('add', async () => {
      await tap(page, main.getByRole('button', { name: /^Everyday purchases/ }));
      await addStep('Treasurer review', 'treasurer');
    });

    await shot('auto', async () => {
      await type(page, dialog.locator('#step-auto-approve'), '50', 120);
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Add step' }));
      await expect(dialog).toBeHidden();
    });

    await shot('second', async () => {
      await addStep('President approval', 'president');
      await tap(page, dialog.getByRole('button', { name: 'Add step' }));
      await expect(dialog).toBeHidden();
    });

    await shot('wins', async () => {
      const apparatus = main.getByRole('button', { name: /^Apparatus repairs/ });
      await centre(page, apparatus);
      await tap(page, apparatus);
      await ring(page, main.getByText('Only for purchases charged to Apparatus Repairs.'), 2500);
    });

    await shot('none', async () => {
      await page.waitForTimeout(500);
    });

    const card = (heading: RegExp) =>
      main
        .locator('section, .card')
        .filter({ has: page.getByRole('heading', { name: heading }) })
        .first();
    await shot('rails', async () => {
      await main
        .getByRole('heading', { name: 'Approval Chains' })
        .evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1200);
      await expect(main.getByRole('button', { name: 'Save' })).toHaveCount(0);
      await expect(card(/second/i)).toBeVisible();
    });

    await shot('late', async () => {
      await centre(page, card(/deadline for claiming/i));
      await page.waitForTimeout(4000);
      await centre(page, card(/mileage/i));
    });

    await shot('admin', async () => {
      await centre(page, main.getByRole('heading', { name: /second approver/i }).first());
    });
  });
});
