/**
 * Finance Administration's navigation: areas, each a short list of
 * destinations, drawn the way Scheduling and Inventory Administration draw
 * theirs (area tabs above a strip of the area's pages).
 *
 * Every destination is its own route. `FinanceAdminLayout` draws the header
 * around a page, and the routes in `FINANCE_ADMIN_SHELL_PATHS` wrap their
 * element in it, so a link, a bookmark or a refresh lands on the URL it always
 * did.
 */

import type { LucideIcon } from 'lucide-react';
import { BarChart3, Gauge, LayoutDashboard, PiggyBank, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import type { FinanceHubCard, FinanceHubSection } from './financeHubCards';

export type FinanceAdminAreaId = 'overview' | 'budgets' | 'approvals' | 'dues' | 'reports' | 'settings';

export interface FinanceAdminArea {
  id: FinanceAdminAreaId;
  label: string;
  description: string;
  icon: LucideIcon;
  /** The card section whose cards are this area's destinations. Overview has none. */
  section?: FinanceHubSection;
}

export const FINANCE_ADMIN_AREAS: FinanceAdminArea[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Budget health and what needs a decision today',
    icon: LayoutDashboard,
  },
  {
    id: 'budgets',
    label: 'Budgets',
    description: 'Lines, next year’s requests and amendments',
    icon: PiggyBank,
    section: 'Budgets',
  },
  {
    id: 'approvals',
    label: 'Approvals',
    description: 'Requests waiting on an approver',
    icon: ShieldCheck,
    section: 'Approvals',
  },
  { id: 'dues', label: 'Dues', description: 'Schedules, collection and overdue members', icon: Users, section: 'Dues' },
  {
    id: 'reports',
    label: 'Reports',
    description: 'Board reports, spending and clinic bills',
    icon: BarChart3,
    section: 'Reports',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Fiscal years, approvals and exports',
    icon: SlidersHorizontal,
    section: 'Settings',
  },
];

/**
 * Every route drawn inside the hub's header, matched against the bare path.
 *
 * `financeAdminAreas.test.ts` reads the route source and fails if a route
 * listed here does not wrap its page in `FinanceAdminLayout`, or one that does
 * is missing here.
 */
export const FINANCE_ADMIN_SHELL_PATHS: ReadonlySet<string> = new Set([
  '/finance',
  '/finance/budgets',
  '/finance/budget-requests/review',
  '/finance/budget-amendments',
  '/finance/approvals',
  '/finance/dues',
  '/finance/reports',
  '/finance/screening-invoices',
  '/finance/settings',
  '/finance/settings/approval-chains',
  '/finance/settings/reimbursement-types',
  '/finance/settings/quickbooks',
]);

/** Headline Metrics' address: a panel of the dashboard, as on the other hubs. */
export const FINANCE_HEADLINE_METRICS_PATH = '/finance?tab=metrics';

export interface FinanceAdminDestination {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  path: string;
}

export interface ResolvedFinanceAdminArea extends FinanceAdminArea {
  destinations: FinanceAdminDestination[];
}

const splitPath = (target: string): { bare: string; query: URLSearchParams } => {
  const [bare = target, query = ''] = target.split('?');
  return { bare, query: new URLSearchParams(query) };
};

const destinationFromCard = (card: FinanceHubCard): FinanceAdminDestination => ({
  id: card.id,
  label: card.label,
  hint: card.description,
  icon: card.icon,
  path: card.path,
});

/**
 * The areas this viewer sees, each holding only the destinations they may open.
 *
 * `visibleCards` must already be filtered through the viewer's grants. The
 * Dashboard is `finance.view`'s, like its route, and Headline Metrics needs
 * that and `finance.manage`, the grant the metrics endpoints check. An area left
 * with no destinations is dropped.
 */
export function financeAdminAreasFor(
  visibleCards: FinanceHubCard[],
  canView: boolean,
  canManage: boolean
): ResolvedFinanceAdminArea[] {
  return FINANCE_ADMIN_AREAS.map((area) => {
    if (area.id === 'overview') {
      const destinations: FinanceAdminDestination[] = [];
      if (canView) {
        destinations.push({
          id: 'dashboard',
          label: 'Dashboard',
          hint: 'Budget health, and what needs a decision today',
          icon: LayoutDashboard,
          path: '/finance',
        });
      }
      // Both grants: the panel is drawn on the dashboard's route, which asks
      // for `finance.view`, and its read and write ask for `finance.manage`.
      if (canView && canManage) {
        destinations.push({
          id: 'metrics',
          label: 'Headline Metrics',
          hint: 'Choose the figures shown at the top of this page',
          icon: Gauge,
          path: FINANCE_HEADLINE_METRICS_PATH,
        });
      }
      return { ...area, destinations };
    }
    return {
      ...area,
      destinations: visibleCards.filter((card) => card.section === area.section).map(destinationFromCard),
    };
  }).filter((area) => area.destinations.length > 0);
}

/**
 * Which area and destination the current URL is. Matched on the bare path,
 * then on any query a destination's own path carries, the more specific match
 * winning: Dashboard and Headline Metrics share `/finance`.
 */
export function resolveFinanceAdminLocation(
  pathname: string,
  search: string,
  areas: ResolvedFinanceAdminArea[]
): { areaId: FinanceAdminAreaId; destinationId: string | null } {
  const current = new URLSearchParams(search);
  let best: { areaId: FinanceAdminAreaId; destinationId: string; specificity: number } | null = null;
  for (const area of areas) {
    for (const destination of area.destinations) {
      const { bare, query } = splitPath(destination.path);
      if (bare !== pathname) continue;
      const keys = [...query.keys()];
      if (!keys.every((key) => current.get(key) === query.get(key))) continue;
      if (!best || keys.length > best.specificity) {
        best = { areaId: area.id, destinationId: destination.id, specificity: keys.length };
      }
    }
  }
  if (best) return { areaId: best.areaId, destinationId: best.destinationId };
  return { areaId: areas[0]?.id ?? 'overview', destinationId: null };
}
