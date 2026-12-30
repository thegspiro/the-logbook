/**
 * Finance Administration's card registry: every page the hub's area tabs and
 * page strip offer.
 *
 * Each card carries the gate of the route it opens, and
 * `financeHubCards.test.ts` resolves that route's real gate out of the route
 * source and fails if the two drift. `checkPermission` is exact match plus
 * module wildcard, so `finance.manage` implies neither `finance.approve` nor
 * `finance.configure_approvals`: a card wider than its route is a link to
 * Access Denied. Narrower only hides the card.
 *
 * Shape mirrors `schedulingHubCards.ts` and `inventoryHubCards.ts`, so the
 * three hubs read alike and the same test helper checks them.
 */

import {
  BarChart3,
  Stethoscope,
  CalendarRange,
  ClipboardCheck,
  FileSpreadsheet,
  ListChecks,
  type LucideIcon,
  PiggyBank,
  Receipt,
  ShieldCheck,
  Users,
} from 'lucide-react';

/** Card sections, one per area of the header (`financeAdminAreas.ts`). */
export const FINANCE_HUB_SECTIONS = ['Budgets', 'Approvals', 'Dues', 'Reports', 'Settings'] as const;
export type FinanceHubSection = (typeof FINANCE_HUB_SECTIONS)[number];

export interface FinanceHubCard {
  id: string;
  label: string;
  description: string;
  path: string;
  icon: LucideIcon;
  section: FinanceHubSection;
  /** Required permission (exact match plus module wildcard). */
  permission?: string;
  /** Any one of these grants access (OR), mirroring the route's own. */
  anyPermission?: string[];
  /** Hidden unless the organization has this module enabled. */
  requiresModule?: string;
}

/** The grants either budget-review route accepts. */
const BUDGET_REVIEW_GRANTS = ['finance.manage', 'finance.budget_review'];

export const FINANCE_HUB_CARDS: FinanceHubCard[] = [
  {
    id: 'budgets',
    label: 'Budgets',
    description: 'Budgeted, spent and encumbered by line',
    path: '/finance/budgets',
    icon: PiggyBank,
    section: 'Budgets',
    permission: 'finance.view',
    requiresModule: 'finance',
  },
  {
    id: 'budget-requests',
    label: 'Budget Requests',
    description: "Line owners' requests for next year",
    path: '/finance/budget-requests/review',
    icon: ClipboardCheck,
    section: 'Budgets',
    anyPermission: BUDGET_REVIEW_GRANTS,
    requiresModule: 'finance',
  },
  {
    id: 'amendments',
    label: 'Amendments',
    description: 'Budget changes awaiting a second officer',
    path: '/finance/budget-amendments',
    icon: ListChecks,
    section: 'Budgets',
    anyPermission: BUDGET_REVIEW_GRANTS,
    requiresModule: 'finance',
  },
  {
    // The route also admits `finance.request`, for a member following their
    // own requests; the hub is drawn only for officers, so the card asks for
    // the approver's grant.
    id: 'approvals',
    label: 'Approvals',
    description: 'Purchases, expenses, checks and reimbursements to decide',
    path: '/finance/approvals',
    icon: ShieldCheck,
    section: 'Approvals',
    permission: 'finance.approve',
    requiresModule: 'finance',
  },
  {
    id: 'dues',
    label: 'Dues',
    description: 'Schedules, collection and overdue members',
    path: '/finance/dues',
    icon: Users,
    section: 'Dues',
    permission: 'finance.view',
    requiresModule: 'finance',
  },
  {
    id: 'reports',
    label: 'Finance Reports',
    description: 'Board reports, budget vs actual and spending',
    path: '/finance/reports',
    icon: BarChart3,
    section: 'Reports',
    permission: 'finance.view',
    requiresModule: 'finance',
  },
  {
    // The route also admits the physicals coordinator, who opens it from
    // Medical Screening; the hub is the treasurer's way in.
    id: 'screening-invoices',
    label: 'Screening Invoices',
    description: 'Clinic bills and the visits each one covers',
    path: '/finance/screening-invoices',
    icon: Stethoscope,
    section: 'Reports',
    permission: 'finance.manage',
    requiresModule: 'finance',
  },
  {
    id: 'settings',
    label: 'Fiscal Years & Categories',
    description: 'Fiscal years, budget categories and lines',
    path: '/finance/settings',
    icon: CalendarRange,
    section: 'Settings',
    permission: 'finance.manage',
    requiresModule: 'finance',
  },
  {
    id: 'approval-chains',
    label: 'Approval Chains',
    description: 'Who approves what, and in what order',
    path: '/finance/settings/approval-chains',
    icon: ListChecks,
    section: 'Settings',
    permission: 'finance.configure_approvals',
    requiresModule: 'finance',
  },
  {
    id: 'reimbursement-types',
    label: 'Reimbursement Types',
    description: 'What members may claim, and the limits',
    path: '/finance/settings/reimbursement-types',
    icon: Receipt,
    section: 'Settings',
    permission: 'finance.manage',
    requiresModule: 'finance',
  },
  {
    id: 'quickbooks',
    label: 'QuickBooks Export',
    description: 'Account mapping and exports to QuickBooks',
    path: '/finance/settings/quickbooks',
    icon: FileSpreadsheet,
    section: 'Settings',
    permission: 'finance.manage',
    requiresModule: 'finance',
  },
];

/** The cards a viewer's grants open. Each card resolves its own gate: none of the finance grants implies another. */
export const financeHubCardsFor = (checkPermission: (permission: string) => boolean): FinanceHubCard[] =>
  FINANCE_HUB_CARDS.filter((card) =>
    card.anyPermission
      ? card.anyPermission.some((permission) => checkPermission(permission))
      : card.permission
        ? checkPermission(card.permission)
        : true
  );
