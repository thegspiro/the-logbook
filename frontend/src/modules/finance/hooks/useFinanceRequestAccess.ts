/**
 * What the signed-in member may do with purchase requests, expense reports and
 * check requests — the frontend mirror of the scoping in
 * `backend/app/api/v1/endpoints/finance.py` (CLAUDE.md pitfall #29: report what
 * the backend decided, do not invent a second rule).
 *
 * - `finance.request` (every member) raises, edits, submits and withdraws a
 *   draft of **their own** requests, and sees only those.
 * - `finance.view` reads the whole purchase and check request queues, but acts
 *   on nothing it did not raise; expense reports stay own-only for it (FIN-5).
 * - `finance.manage` reads and acts on everyone's.
 *
 * A suspended member who may sign in keeps `finance.request` so they can read
 * the requests they submitted (owner decision 2026-12-18), and the server
 * refuses every change they try. `/auth/me` reports them `is_active: false`,
 * so nothing here offers them a change: no New, Edit, Submit, Cancel or claim.
 * Nor does a page show them the approval route a draft would take: the server
 * refuses a suspended member every finance read but their own records.
 */

import { useAuthStore } from '../../../stores/authStore';

/** The route gate for the request lists and detail pages. */
export const FINANCE_REQUEST_READ_PERMISSIONS = ['finance.request', 'finance.view', 'finance.manage'];

export interface FinanceRequestAccess {
  /** Suspended: reads their own records and changes nothing. */
  readOnly: boolean;
  /** May raise a new request ("New …" buttons). */
  canRaise: boolean;
  /** Runs the finance office's side: order, receive, pay, issue, void. */
  canManage: boolean;
  /** Sees every member's purchase and check requests, not just their own. */
  seesAllRequests: boolean;
  /** Sees every member's expense reports — finance managers only. */
  seesAllExpenseReports: boolean;
  /** May edit, submit or withdraw this record (given who raised it). */
  canActAsRequester: (requesterId: string | null | undefined) => boolean;
  /**
   * Raised this record themselves, and may claim it back. Claiming a purchase
   * back is the buyer's alone, finance office or not: the expense report pays
   * whoever files it.
   */
  isOwn: (requesterId: string | null | undefined) => boolean;
}

export function useFinanceRequestAccess(): FinanceRequestAccess {
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const userId = useAuthStore((s) => s.user?.id);
  const mayChange = useAuthStore((s) => s.user?.is_active !== false);

  const canManage = checkPermission('finance.manage');
  const canRequest = checkPermission('finance.request');

  return {
    readOnly: !mayChange,
    canRaise: mayChange && (canRequest || canManage),
    canManage,
    seesAllRequests: canManage || checkPermission('finance.view'),
    seesAllExpenseReports: canManage,
    canActAsRequester: (requesterId) => mayChange && (canManage || (canRequest && !!userId && requesterId === userId)),
    isOwn: (requesterId) => mayChange && (canRequest || canManage) && !!userId && requesterId === userId,
  };
}
