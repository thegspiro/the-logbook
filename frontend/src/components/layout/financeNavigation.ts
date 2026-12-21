/**
 * The Finance pages both navigations list. One list so the side and top
 * navigation cannot drift apart, as with `grantsNavigation.ts`.
 *
 * The module had no navigation entry at all until 2026-10-07, which mattered
 * once every member could raise their own requests (`finance.request`): a
 * member had no way to find the pages that are now theirs. Each entry carries
 * the gate of the route it opens (a nav gate is a subset of its route's), so a
 * member holding only `finance.request` sees their four request lists and
 * nothing that would answer Access Denied.
 *
 * "My Budgets" is the one entry a permission cannot decide: it lists the
 * budget lines whose owner position the member holds, so it is offered on
 * `ownsBudgets` (the backend's answer, `useOwnsBudgets`) — to a Treasurer who
 * owns a line as much as to a Training Officer, and to nobody who would find
 * the page empty, the way the request lists are offered only to those who
 * may open them. Its route needs only a session; the entry carries the
 * group's gate because it lives inside the group.
 *
 * "Next year's budget" is decided the same way, on `plansNextYear` (the member
 * owns a line in a draft fiscal year or has a budget request for one). The
 * Treasurer's "Budget requests" review screen is `finance.manage`'s.
 * "Budget amendments" lists the amendments awaiting a second officer, for
 * whoever may confirm one (`finance.manage` or `finance.budget_review`).
 */
import { FINANCE_REQUEST_READ_PERMISSIONS } from '../../modules/finance/hooks/useFinanceRequestAccess';

export interface FinanceNavItem {
  label: string;
  path: string;
  anyPermission: string[];
}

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
    { label: 'Dashboard', path: '/finance', anyPermission: ['finance.view'] },
    ...(options.ownsBudgets
      ? [{ label: 'My Budgets', path: '/finance/my-budgets', anyPermission: [...FINANCE_NAV_PERMISSIONS] }]
      : []),
    ...(options.plansNextYear
      ? [{ label: "Next year's budget", path: '/finance/budget-requests', anyPermission: [...FINANCE_NAV_PERMISSIONS] }]
      : []),
    // Every member who sees the group: anyone may owe dues, and the page says
    // so plainly when they owe none (owner decision 2026-11-01).
    { label: 'My Dues', path: '/finance/my-dues', anyPermission: [...FINANCE_NAV_PERMISSIONS] },
    {
      label: 'Budget requests',
      path: '/finance/budget-requests/review',
      anyPermission: ['finance.manage', 'finance.budget_review'],
    },
    {
      // The confirmer's queue of pending amendments (owner decision, 2026-11-01).
      label: 'Budget amendments',
      path: '/finance/budget-amendments',
      anyPermission: ['finance.manage', 'finance.budget_review'],
    },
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
    {
      label: 'Approvals',
      path: '/finance/approvals',
      // A member who owns a budget line may be asked to cover a grant overrun
      // from it, which is decided on this page with finance.request alone.
      anyPermission: options.ownsBudgets ? ['finance.approve', 'finance.request'] : ['finance.approve'],
    },
  ];
}

/** Where the group itself points: the dashboard if the viewer may open it. */
export function financeNavPath(checkPermission: (permission: string) => boolean): string {
  return checkPermission('finance.view') ? '/finance' : '/finance/purchase-requests';
}
