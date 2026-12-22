/**
 * The state `FinanceAdminLayout` shares with the page drawn inside it.
 *
 * Its own module so the layout file exports only components, which keeps
 * React fast refresh working on it.
 */

import { createContext, useContext } from 'react';

/**
 * The grants that make a viewer a finance officer, and so draw the hub: one
 * per kind of finance administrator. `finance.request` is a member's, and is
 * left out on purpose.
 */
export const FINANCE_ADMIN_HUB_PERMISSIONS = [
  'finance.view',
  'finance.manage',
  'finance.approve',
  'finance.budget_review',
  'finance.configure_approvals',
];

export interface FinanceAdminShell {
  /** Holds `finance.manage`: the header shows the metrics row. */
  canManage: boolean;
  /** Makes the header refetch its metrics, after the metrics settings save. */
  refreshFrame: () => void;
}

export const FinanceAdminShellContext = createContext<FinanceAdminShell | null>(null);

/**
 * The header's state for a page drawn inside it; null outside it, and for a
 * viewer the hub is not drawn for, whose page keeps its own header.
 */
export const useFinanceAdminShell = (): FinanceAdminShell | null => useContext(FinanceAdminShellContext);
