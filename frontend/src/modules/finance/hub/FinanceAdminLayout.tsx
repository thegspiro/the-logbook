/**
 * The header Finance Administration draws around every one of its pages.
 *
 * The same shape Scheduling and Inventory Administration use: the pages are
 * their own routes and keep their own URLs, so the routes in
 * `FINANCE_ADMIN_SHELL_PATHS` wrap their element in this, inside their
 * `ProtectedRoute` so every page keeps exactly the gate it had. Each page gets
 * the shared `AdminHubFrame` header, metrics row, attention queue and area
 * cards, and is drawn beneath them.
 *
 * The metrics and queue are `finance.manage`'s, the grant the summary endpoint
 * resolves the module to. Any other finance officer gets the header and the
 * cards they may open. A viewer who is no finance officer at all — a member
 * with only `finance.request`, following their own requests on Approvals —
 * gets the page exactly as it was, with its own header.
 */

import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { AdminHubFrame } from '../../../components/admin';
import type { AdminHubAction } from '../../../components/admin';
import { useAuthStore } from '../../../stores/authStore';
import { useFinanceStore } from '../store/financeStore';
import { FINANCE_HUB_CARDS } from './financeHubCards';
import { financeAdminAreasFor, resolveFinanceAdminLocation } from './financeAdminAreas';
import { FINANCE_ADMIN_AREA_ID_PREFIX, FinanceAdminNav } from './FinanceAdminNav';
import { FINANCE_ADMIN_HUB_PERMISSIONS, FinanceAdminShellContext } from './financeAdminShell';

export const FinanceAdminLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const canManage = checkPermission('finance.manage');
  const canView = checkPermission('finance.view');
  const hubAccess = FINANCE_ADMIN_HUB_PERMISSIONS.some((permission) => checkPermission(permission));
  const fetchDashboard = useFinanceStore((s) => s.fetchDashboard);
  const { pathname, search } = useLocation();

  // Every card resolves its own gate rather than inheriting the page's: the
  // grants a finance officer can hold are separate, and none implies another.
  const visibleCards = useMemo(
    () =>
      FINANCE_HUB_CARDS.filter((card) =>
        card.anyPermission
          ? card.anyPermission.some((permission) => checkPermission(permission))
          : card.permission
            ? checkPermission(card.permission)
            : true
      ),
    [checkPermission]
  );
  const areas = useMemo(
    () => financeAdminAreasFor(visibleCards, canView, canManage),
    [visibleCards, canView, canManage]
  );
  const { areaId, destinationId } = resolveFinanceAdminLocation(pathname, search, areas);

  // Bumped by the refresh action and when the metrics settings save, so the
  // row above reflects the change without a page reload.
  const [frameToken, setFrameToken] = useState(0);
  const refreshFrame = () => setFrameToken((token) => token + 1);

  if (!hubAccess) return <>{children}</>;

  // The refresh reloads the Overview's figures, so it is offered there. Every
  // other page reloads its own list.
  const actions: AdminHubAction[] =
    areaId === 'overview' && canView
      ? [
          {
            key: 'refresh',
            label: 'Refresh finance figures',
            icon: RefreshCw,
            onClick: () => {
              void fetchDashboard();
              refreshFrame();
            },
          },
        ]
      : [];

  return (
    <FinanceAdminShellContext.Provider value={{ canManage, refreshFrame }}>
      <AdminHubFrame
        moduleKey="finance"
        // `/admin-hub/finance/summary` resolves the module to `finance.manage`;
        // for the other finance officers it is a guaranteed 404, which the
        // frame would report as a failed summary.
        summary={canManage}
        title="Finance Administration"
        description="Budgets, spending, dues and what needs a decision today"
        actions={actions}
        nav={<FinanceAdminNav areas={areas} activeAreaId={areaId} activeDestinationId={destinationId} />}
        // Also on every page change, as Inventory's hub does, so work done on
        // one page is counted when the officer moves to the next.
        refreshToken={`${pathname}:${String(frameToken)}`}
        // Reports are printed for the board; the hub's header, figures and
        // queue are not part of the report.
        printBodyOnly={pathname === '/finance/reports'}
      >
        <div
          id={`${FINANCE_ADMIN_AREA_ID_PREFIX}-panel-${areaId}`}
          role="tabpanel"
          aria-labelledby={`${FINANCE_ADMIN_AREA_ID_PREFIX}-tab-${areaId}-label`}
          // The frame's header sits in a centred 7xl column and its body does
          // not, so the column is set here, and the gap under the tabs with it.
          className="mx-auto max-w-7xl pt-6 print:pt-0"
        >
          {children}
        </div>
      </AdminHubFrame>
    </FinanceAdminShellContext.Provider>
  );
};

export default FinanceAdminLayout;
