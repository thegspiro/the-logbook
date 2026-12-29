import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockHubFigures } from '../../lib/adminHub';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 7 — "Decisions That Need a Second Person", on a
 * landscape tablet.
 *
 * Finance › Budget requests, as the Treasurer (the E2E fixture user, with
 * finance.manage). Next year's draft is taking requests, and three are
 * waiting. The Treasurer opens the one they submitted themselves and presses
 * Record decision; the API refuses it with 403 and the dialog shows the API's
 * own words. The same happens on the Office Supplies line, which the
 * Treasurer position owns. The third, a request someone else submitted for a
 * line someone else owns, is approved, and the page fetches the list again.
 *
 * The decide mock follows `FinanceBudgetRequestService.decide_request`: it
 * refuses the submitter and anyone holding the line's owner position with
 * `BudgetRequestForbiddenError`'s message, and otherwise writes the decision.
 * Every name, amount and line is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const TREASURER = TEST_USER.id;
const REFUSAL =
  'You cannot decide a request for a line you own or a request you submitted. Another finance manager has to decide it.';

const YEAR_START = new Date().getUTCFullYear() + 1;
const FY = {
  id: 'fy-next',
  name: `FY ${String(YEAR_START)}`,
  status: 'draft',
  requestDeadline: `${String(YEAR_START - 1)}-12-31`,
  requestsOpen: true,
  planningStage: 'requests',
};
const ACTIVE = { id: 'fy-this', name: `FY ${String(YEAR_START - 1)}`, status: 'active' };

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

interface Request {
  id: string;
  lineLabel: string;
  ownerPositionName: string;
  /** Whether the Treasurer holds the line's owner position. */
  treasurerOwns: boolean;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  requestedAmount: string;
  lastYearBudgeted: string;
  lastYearSpent: string;
  justification: string;
  status: 'submitted' | 'approved' | 'adjusted' | 'declined';
  approvedAmount: string | null;
  decidedByName: string | null;
}

const requests: Request[] = [
  {
    id: 'br-training',
    lineLabel: 'Training · Department',
    ownerPositionName: 'Training Officer',
    treasurerOwns: false,
    submittedBy: TREASURER,
    submittedByName: 'Alex Tester',
    submittedAt: daysAgo(6),
    requestedAmount: '14500.00',
    lastYearBudgeted: '12000.00',
    lastYearSpent: '11480.25',
    justification:
      'Two members start Fire Officer I in the spring, and the state raised the Firefighter II course fee to $1,250.',
    status: 'submitted',
    approvedAmount: null,
    decidedByName: null,
  },
  {
    id: 'br-office',
    lineLabel: 'Office Supplies · Department',
    ownerPositionName: 'Treasurer',
    treasurerOwns: true,
    submittedBy: 'u-jordan',
    submittedByName: 'Jordan Lee',
    submittedAt: daysAgo(4),
    requestedAmount: '1800.00',
    lastYearBudgeted: '1500.00',
    lastYearSpent: '1612.40',
    justification: 'Printer toner and the new receipt books for the dues table.',
    status: 'submitted',
    approvedAmount: null,
    decidedByName: null,
  },
  {
    id: 'br-apparatus',
    lineLabel: 'Apparatus Maintenance · Station 1',
    ownerPositionName: 'Apparatus Officer',
    treasurerOwns: false,
    submittedBy: 'u-riya',
    submittedByName: 'Riya Patel',
    submittedAt: daysAgo(3),
    requestedAmount: '22000.00',
    lastYearBudgeted: '20000.00',
    lastYearSpent: '19740.10',
    justification: 'Engine 1 is due its five-year pump overhaul, quoted at $6,400, on top of the annual service.',
    status: 'submitted',
    approvedAmount: null,
    decidedByName: null,
  },
  {
    id: 'br-gear',
    lineLabel: 'Turnout Gear · Department',
    ownerPositionName: 'Quartermaster',
    treasurerOwns: false,
    submittedBy: 'u-taylor',
    submittedByName: 'Taylor Brooks',
    submittedAt: daysAgo(9),
    requestedAmount: '18000.00',
    lastYearBudgeted: '16000.00',
    lastYearSpent: '15900.00',
    justification: 'Four sets reach their ten-year retirement date next year.',
    status: 'approved',
    approvedAmount: '18000.00',
    decidedByName: 'Casey Moreno',
  },
];

const wire = (r: Request) => ({
  id: r.id,
  organizationId: 'org-demo',
  fiscalYearId: FY.id,
  fiscalYearName: FY.name,
  budgetId: `line-${r.id}`,
  lineLabel: r.lineLabel,
  isProposedLine: false,
  ownerPositionName: r.ownerPositionName,
  requestedAmount: r.requestedAmount,
  approvedAmount: r.approvedAmount,
  status: r.status,
  justification: r.justification,
  submittedBy: r.submittedBy,
  submittedByName: r.submittedByName,
  submittedAt: r.submittedAt,
  decidedByName: r.decidedByName,
  lastYearFiscalYearName: ACTIVE.name,
  lastYearBudgeted: r.lastYearBudgeted,
  lastYearSpent: r.lastYearSpent,
  createdAt: r.submittedAt,
  updatedAt: r.submittedAt,
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const decisions: { id: string; body: unknown; status: number }[] = [];

async function mockFinance(page: Page) {
  await page.route('**/api/v1/finance/fiscal-years/options', (route) => json(route, [FY, ACTIVE]));
  await page.route('**/api/v1/finance/budget-requests**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/v1/finance/budget-requests' && req.method() === 'GET') {
      return json(route, requests.map(wire));
    }
    const match = /^\/api\/v1\/finance\/budget-requests\/([^/]+)\/decide$/.exec(path);
    const target = requests.find((r) => r.id === match?.[1]);
    if (!target || req.method() !== 'POST') return route.fallback();
    const body = req.postDataJSON() as { decision: string };
    if (target.submittedBy === TREASURER || target.treasurerOwns) {
      decisions.push({ id: target.id, body, status: 403 });
      return json(route, { detail: REFUSAL }, 403);
    }
    decisions.push({ id: target.id, body, status: 200 });
    target.status = 'approved';
    target.approvedAmount = target.requestedAmount;
    target.decidedByName = 'Alex Tester';
    return json(route, wire(target));
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-19-second-person', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'finance.view', 'finance.manage'] });
  await mockFinance(page);
  await mockHubFigures(page, 'finance');
  await page.goto('/finance/budget-requests/review');

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const row = (label: string) => main.getByRole('row').filter({ hasText: label });
  await expect(main.getByRole('heading', { name: 'Finance Administration', level: 1 })).toBeVisible();
  await expect(main.getByText('Owners can still change requests')).toBeVisible();
  await expect(row('Training · Department')).toBeVisible();
  await settle(page);

  const refuse = async (label: string) => {
    await tap(page, main.getByRole('button', { name: `Review ${label}` }));
    await expect(dialog.getByRole('heading', { name: label })).toBeVisible();
    await page.waitForTimeout(1800);
    await tap(page, dialog.getByRole('button', { name: 'Record decision' }));
    await expect(page.getByText(REFUSAL)).toBeVisible();
    await page.waitForTimeout(3000);
  };
  /** An error message stays until it is closed, and would sit over the next shot. */
  const closeRefusal = async () => {
    await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
    await expect(dialog).toBeHidden();
    await tap(page, page.getByRole('button', { name: 'Close this notice' }));
    await expect(page.getByText(REFUSAL)).toBeHidden();
  };

  await recordShots(page, '04-chief-19-second-person', async (shot) => {
    await shot('requests', async () => {
      await centre(page, row('Training · Department'));
      await page.waitForTimeout(2500);
    });

    await shot('own', async () => {
      await expect(row('Training · Department')).toContainText('Alex Tester');
      await refuse('Training · Department');
      expect(decisions.at(-1)).toEqual({ id: 'br-training', body: { decision: 'approve' }, status: 403 });
    });

    await shot('owner', async () => {
      await closeRefusal();
      await expect(row('Office Supplies · Department')).toContainText('Treasurer');
      await centre(page, row('Office Supplies · Department'));
      await page.waitForTimeout(1200);
      await refuse('Office Supplies · Department');
      expect(decisions.at(-1)).toEqual({ id: 'br-office', body: { decision: 'approve' }, status: 403 });
    });

    await shot('second', async () => {
      await closeRefusal();
      await centre(page, row('Apparatus Maintenance · Station 1'));
      await tap(page, main.getByRole('button', { name: 'Review Apparatus Maintenance · Station 1' }));
      await expect(dialog.getByText('Riya Patel asked for', { exact: false })).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Record decision' }));
      await expect(page.getByText('Request approved')).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(decisions.at(-1)).toEqual({ id: 'br-apparatus', body: { decision: 'approve' }, status: 200 });
      await expect(row('Apparatus Maintenance · Station 1')).toBeHidden();
      await page.waitForTimeout(1500);
    });

    await shot('minutes', async () => {
      // The shot's last frame is held for the rest of the narration.
      await expect(page.getByText('Request approved')).toBeHidden();
      await page.waitForTimeout(500);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Finance Administration', level: 1 }));
      await settle(page);
    });
  });
});
