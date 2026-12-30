/**
 * The Finance entries both navigations list. One list so the side and top
 * navigation cannot drift apart, as with `grantsNavigation.ts`.
 *
 * Two places, by who the page is for (owner decision, 2026-12-30):
 *
 * - **Finance** is a member's own: their dues, requests and budget lines. Every
 *   member who can raise a request (`finance.request`) sees it. Each entry
 *   carries the gate of the route it opens (a nav gate is a subset of its
 *   route's), so nothing in it answers Access Denied.
 * - **Finance Administration** is one entry in the Administration section,
 *   opening the hub whose own tabs hold the dashboard, budgets, approvals,
 *   dues, reports and settings.
 *
 * "My Budgets" is the one entry a permission cannot decide: it lists the
 * budget lines whose owner position the member holds, so it is offered on
 * `ownsBudgets` (the backend's answer, `useOwnsBudgets`). "Next year's budget"
 * is decided the same way, on `plansNextYear` (the member owns a line in a
 * draft fiscal year or has a budget request for one). Their routes need only a
 * session; the entries carry the group's gate because they live inside it.
 */
import { financeAdminAreasFor } from '../../modules/finance/hub/financeAdminAreas';
import { FINANCE_ADMIN_HUB_PERMISSIONS } from '../../modules/finance/hub/financeAdminShell';
import { financeHubCardsFor } from '../../modules/finance/hub/financeHubCards';
import { FINANCE_REQUEST_READ_PERMISSIONS } from '../../modules/finance/hooks/useFinanceRequestAccess';

export interface FinanceNavItem {
  label: string;
  path: string;
  anyPermission: string[];
  /** Pages under this path that another entry owns. */
  excludePrefixes?: string[];
}

const APPROVALS_PATH = '/finance/approvals';
const BUDGET_REQUEST_REVIEW_PATH = '/finance/budget-requests/review';

/** Pages under `/finance` that belong to the member's Finance group. */
const FINANCE_MEMBER_PATHS = [
  '/finance/my-budgets',
  '/finance/my-dues',
  '/finance/budget-requests',
  '/finance/purchase-requests',
  '/finance/expenses',
  '/finance/check-requests',
  '/finance/reimbursement-requests',
];

/** Who may see the Finance group at all — the request pages' gate. */
export const FINANCE_NAV_PERMISSIONS = FINANCE_REQUEST_READ_PERMISSIONS;

/**
 * The entries, labelled for what the viewer will find behind them. A member
 * without the org-wide read is shown only their own requests, so the entry
 * says "My …" — the same title the page itself carries.
 */
export function financeNavItems(
  checkPermission: (permission: string) => boolean,
  options: { ownsBudgets?: boolean; plansNextYear?: boolean } = {}
): FinanceNavItem[] {
  const canManage = checkPermission('finance.manage');
  const seesAllRequests = canManage || checkPermission('finance.view');
  const mine = (all: string, own: string, seesAll: boolean) => (seesAll ? all : own);
  return [
    ...(options.ownsBudgets
      ? [{ label: 'My Budgets', path: '/finance/my-budgets', anyPermission: [...FINANCE_NAV_PERMISSIONS] }]
      : []),
    ...(options.plansNextYear
      ? [
          {
            label: "Next year's budget",
            path: '/finance/budget-requests',
            anyPermission: [...FINANCE_NAV_PERMISSIONS],
            excludePrefixes: [BUDGET_REQUEST_REVIEW_PATH],
          },
        ]
      : []),
    // Every member who sees the group: anyone may owe dues, and the page says
    // so plainly when they owe none (owner decision 2026-11-01).
    { label: 'My Dues', path: '/finance/my-dues', anyPermission: [...FINANCE_NAV_PERMISSIONS] },
    {
      label: mine('Purchase Requests', 'My Purchase Requests', seesAllRequests),
      path: '/finance/purchase-requests',
      anyPermission: [...FINANCE_REQUEST_READ_PERMISSIONS],
    },
    {
      // Expense reports are own-only for everyone but a finance manager (FIN-5).
      label: mine('Expense Reports', 'My Expense Reports', canManage),
      path: '/finance/expenses',
      anyPermission: [...FINANCE_REQUEST_READ_PERMISSIONS],
    },
    {
      label: mine('Check Requests', 'My Check Requests', seesAllRequests),
      path: '/finance/check-requests',
      anyPermission: [...FINANCE_REQUEST_READ_PERMISSIONS],
    },
    {
      // Asked for before the money is spent, such as for EMT school.
      label: mine('Reimbursement Requests', 'My Reimbursement Requests', seesAllRequests),
      path: '/finance/reimbursement-requests',
      anyPermission: [...FINANCE_REQUEST_READ_PERMISSIONS],
    },
    // A member who owns a budget line may be asked to cover a grant overrun
    // from it, which is decided on this page with finance.request alone. An
    // approver reaches the same page through Finance Administration instead.
    ...(options.ownsBudgets && !checkPermission('finance.approve')
      ? [{ label: 'Approvals', path: APPROVALS_PATH, anyPermission: ['finance.request'] }]
      : []),
  ];
}

export interface FinanceAdminNavEntry {
  label: string;
  path: string;
  anyPermission: string[];
  activePrefixes: string[];
  excludePrefixes: string[];
}

/**
 * The Administration section's one Finance entry. It opens the first hub page
 * the viewer holds the grant for: the dashboard is `finance.view`'s, so an
 * approver without it lands on Approvals rather than on Access Denied.
 */
export function financeAdminNavEntry(checkPermission: (permission: string) => boolean): FinanceAdminNavEntry {
  const areas = financeAdminAreasFor(
    financeHubCardsFor(checkPermission),
    checkPermission('finance.view'),
    checkPermission('finance.manage')
  );
  return {
    label: 'Finance Administration',
    path: areas[0]?.destinations[0]?.path ?? '/finance',
    anyPermission: [...FINANCE_ADMIN_HUB_PERMISSIONS],
    activePrefixes: ['/finance', BUDGET_REQUEST_REVIEW_PATH],
    // Without the approver's grant the page is a budget owner's, listed in Finance.
    excludePrefixes: checkPermission('finance.approve')
      ? FINANCE_MEMBER_PATHS
      : [...FINANCE_MEMBER_PATHS, APPROVALS_PATH],
  };
}
