/**
 * Finance Module Types
 *
 * TypeScript interfaces and enums for the Finance module.
 */

// =============================================================================
// Enumerations (as const pattern)
// =============================================================================

export const FiscalYearStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  CLOSED: 'closed',
} as const;
export type FiscalYearStatus = (typeof FiscalYearStatus)[keyof typeof FiscalYearStatus];

export const BudgetAmendmentStatus = {
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  REJECTED: 'rejected',
} as const;
export type BudgetAmendmentStatus = (typeof BudgetAmendmentStatus)[keyof typeof BudgetAmendmentStatus];

export const PurchaseRequestStatus = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  DENIED: 'denied',
  ORDERED: 'ordered',
  RECEIVED: 'received',
  PAID: 'paid',
  /** Bought by the requester and paid back through an expense report. */
  REIMBURSED: 'reimbursed',
  CANCELLED: 'cancelled',
} as const;
export type PurchaseRequestStatus = (typeof PurchaseRequestStatus)[keyof typeof PurchaseRequestStatus];

export const ExpenseReportStatus = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  DENIED: 'denied',
  PAID: 'paid',
  CANCELLED: 'cancelled',
} as const;
export type ExpenseReportStatus = (typeof ExpenseReportStatus)[keyof typeof ExpenseReportStatus];

export const CheckRequestStatus = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  DENIED: 'denied',
  ISSUED: 'issued',
  VOIDED: 'voided',
  CANCELLED: 'cancelled',
} as const;
export type CheckRequestStatus = (typeof CheckRequestStatus)[keyof typeof CheckRequestStatus];

export const DuesStatus = {
  PENDING: 'pending',
  PAID: 'paid',
  PARTIAL: 'partial',
  OVERDUE: 'overdue',
  WAIVED: 'waived',
  EXEMPT: 'exempt',
} as const;
export type DuesStatus = (typeof DuesStatus)[keyof typeof DuesStatus];

export const DuesFrequency = {
  ANNUAL: 'annual',
  SEMI_ANNUAL: 'semi_annual',
  QUARTERLY: 'quarterly',
  MONTHLY: 'monthly',
} as const;
export type DuesFrequency = (typeof DuesFrequency)[keyof typeof DuesFrequency];

export const PurchaseRequestPriority = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  URGENT: 'urgent',
} as const;
export type PurchaseRequestPriority = (typeof PurchaseRequestPriority)[keyof typeof PurchaseRequestPriority];

export const ExpenseType = {
  GENERAL: 'general',
  UNIFORM_REIMBURSEMENT: 'uniform_reimbursement',
  PPE_REPLACEMENT: 'ppe_replacement',
  BOOT_ALLOWANCE: 'boot_allowance',
  TRAINING_REIMBURSEMENT: 'training_reimbursement',
  CERTIFICATION_FEE: 'certification_fee',
  CONFERENCE: 'conference',
  TRAVEL: 'travel',
  MEALS: 'meals',
  MILEAGE: 'mileage',
  EQUIPMENT_PURCHASE: 'equipment_purchase',
  OTHER: 'other',
} as const;
export type ExpenseType = (typeof ExpenseType)[keyof typeof ExpenseType];

export const EXPENSE_TYPE_LABELS: Record<string, string> = {
  [ExpenseType.GENERAL]: 'General',
  [ExpenseType.UNIFORM_REIMBURSEMENT]: 'Uniform Reimbursement',
  [ExpenseType.PPE_REPLACEMENT]: 'PPE Replacement',
  [ExpenseType.BOOT_ALLOWANCE]: 'Boot Allowance',
  [ExpenseType.TRAINING_REIMBURSEMENT]: 'Training Reimbursement',
  [ExpenseType.CERTIFICATION_FEE]: 'Certification Fee',
  [ExpenseType.CONFERENCE]: 'Conference',
  [ExpenseType.TRAVEL]: 'Travel',
  [ExpenseType.MEALS]: 'Meals',
  [ExpenseType.MILEAGE]: 'Mileage',
  [ExpenseType.EQUIPMENT_PURCHASE]: 'Equipment Purchase',
  [ExpenseType.OTHER]: 'Other',
};

export const ApprovalStepType = {
  APPROVAL: 'approval',
  NOTIFICATION: 'notification',
} as const;
export type ApprovalStepType = (typeof ApprovalStepType)[keyof typeof ApprovalStepType];

export const ApproverType = {
  POSITION: 'position',
  PERMISSION: 'permission',
  SPECIFIC_USER: 'specific_user',
  EMAIL: 'email',
} as const;
export type ApproverType = (typeof ApproverType)[keyof typeof ApproverType];

export const ApprovalStepStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  SKIPPED: 'skipped',
  AUTO_APPROVED: 'auto_approved',
  SENT: 'sent',
} as const;
export type ApprovalStepStatus = (typeof ApprovalStepStatus)[keyof typeof ApprovalStepStatus];

export const ApprovalEntityType = {
  PURCHASE_REQUEST: 'purchase_request',
  EXPENSE_REPORT: 'expense_report',
  CHECK_REQUEST: 'check_request',
  REIMBURSEMENT_REQUEST: 'reimbursement_request',
} as const;
export type ApprovalEntityType = (typeof ApprovalEntityType)[keyof typeof ApprovalEntityType];

/** One step a request would wait on, named as its timeline would name it. */
export interface ApprovalRouteStep {
  name: string;
  stepOrder: number;
  stepType: ApprovalStepType;
  /** Who the step waits on; null on a notification step. */
  assigneeLabel?: string | null;
  /** The amount falls under the step's auto-approve limit. */
  autoApproved: boolean;
}

/** Who a request would wait on if it were submitted now (`GET /finance/approval-chains/route-preview`). */
export interface ApprovalRoutePreview {
  chainName?: string | null;
  /** No chain applies: a finance approver decides by hand. */
  manual: boolean;
  steps: ApprovalRouteStep[];
  /** At or over the department's dual-approval threshold. */
  secondApproverRequired: boolean;
}

// =============================================================================
// Status Badge Color Mappings (Tailwind classes)
// =============================================================================

// -900 / -300 text, not the -800 / -400 that badges elsewhere use: a badge is
// 12px text, which needs 7:1 to clear AAA. green-800 on green-100 is 6.49:1,
// and a -400 tint over the high-contrast theme's black ground 6.2-6.9:1. The
// mobile accessibility sweep holds every finance screen's AAA budget at zero.
// Cancelled keeps its muted grey: gray-700 on gray-200 still clears 7:1.

export const PURCHASE_REQUEST_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  submitted: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  pending_approval: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  approved: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  ordered: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-300',
  received: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-300',
  paid: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300',
  reimbursed: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300',
  cancelled: 'bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
};

export const EXPENSE_REPORT_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  submitted: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  pending_approval: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  approved: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  paid: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300',
  cancelled: 'bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
};

export const CHECK_REQUEST_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  submitted: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  pending_approval: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  approved: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  issued: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300',
  voided: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
  cancelled: 'bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
};

export const DUES_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  paid: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  partial: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  overdue: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  waived: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  exempt: 'bg-purple-100 text-purple-900 dark:bg-purple-500/20 dark:text-purple-300',
};

export const APPROVAL_STEP_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  approved: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  skipped: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  auto_approved: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-300',
  sent: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
};

/** Exact base-10 monetary value serialized by the API. */
export type DecimalString = string;
export type MonetaryAmount = DecimalString;

// =============================================================================
// Interfaces
// =============================================================================

export interface FiscalYear {
  id: string;
  organizationId: string;
  name: string;
  startDate: string;
  endDate: string;
  status: FiscalYearStatus;
  isLocked: boolean;
  /**
   * The last day line owners may make budget requests (`YYYY-MM-DD`, the
   * department's calendar). Only a draft year carries one.
   */
  requestDeadline?: string | null;
  /** Draft, unlocked, taking requests, and the deadline (if any) not yet passed — backend-decided. */
  requestsOpen?: boolean;
  /** Where a draft year's budget is on its way to adoption; null unless a draft. */
  planningStage?: BudgetPlanningStage | null;
  /** The board's adoption, recorded from board review (`YYYY-MM-DD`). */
  adoptedOn?: string | null;
  adoptionReference?: string | null;
  adoptionNotes?: string | null;
  adoptionRecordedBy?: string | null;
  adoptionRecordedAt?: string | null;
  /** When the year-end close began; a closed year that is not locked is closing. */
  closingStartedAt?: string | null;
  /** The active year's end date has passed and its close has not begun — backend-decided. */
  closeDue?: boolean;
  /** The Treasurer's reconciliation sign-off that locked the year. */
  lockedBy?: string | null;
  lockedAt?: string | null;
  lockNotes?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A draft year's planning stage. Owners request amounts, then the Treasurer
 * closes the draft for senior leadership's review, then it goes before the
 * board. Recording the board's vote makes it `adopted`, where it waits for
 * the Treasurer to start the year.
 */
export const BudgetPlanningStage = {
  REQUESTS: 'requests',
  LEADERSHIP_REVIEW: 'leadership_review',
  BOARD_REVIEW: 'board_review',
  ADOPTED: 'adopted',
} as const;
export type BudgetPlanningStage = (typeof BudgetPlanningStage)[keyof typeof BudgetPlanningStage];

/** `POST /finance/fiscal-years/{id}/adopt`: the board's vote. */
export interface FiscalYearAdoptionPayload {
  adoptedOn: string;
  adoptionReference: string;
  adoptionNotes?: string | undefined;
}

/** `POST /finance/fiscal-years/{id}/lock`: the Treasurer's reconciliation sign-off. */
export interface FiscalYearLockPayload {
  notes: string;
}

/** A request still in flight at a year's close. */
export interface FiscalYearOpenItem {
  /** For `budget_amendment`, `entityId` is the budget line, not the amendment. */
  kind:
    | 'purchase_request'
    | 'expense_report'
    | 'check_request'
    | 'reimbursement_request'
    | 'budget_amendment'
    | 'cash_advance';
  entityId: string;
  number: string;
  description: string;
  status: string;
  amount?: number | string | null;
  /** False for a cash advance still outstanding: listed, but it does not stop the lock. */
  blocksLock?: boolean | undefined;
}

/**
 * What an expense was for, as IRS Form 990 Part IX reports it. Fundraising is
 * the cost of raising money, not what the money raised buys.
 */
export const FunctionalClass = {
  PROGRAM: 'program',
  MANAGEMENT_GENERAL: 'management_general',
  FUNDRAISING: 'fundraising',
} as const;
export type FunctionalClass = (typeof FunctionalClass)[keyof typeof FunctionalClass];

export const isFunctionalClass = (value: string | null | undefined): value is FunctionalClass =>
  (Object.values(FunctionalClass) as string[]).includes(value ?? '');

export const FUNCTIONAL_CLASS_LABELS: Record<FunctionalClass, string> = {
  [FunctionalClass.PROGRAM]: 'Program services',
  [FunctionalClass.MANAGEMENT_GENERAL]: 'Management & general',
  [FunctionalClass.FUNDRAISING]: 'Fundraising',
};

/** Who may charge a category's lines on a request. `null` on a category inherits its parent's. */
export const ChargeAccess = {
  OPEN: 'open',
  RESTRICTED: 'restricted',
} as const;
export type ChargeAccess = (typeof ChargeAccess)[keyof typeof ChargeAccess];

export const isChargeAccess = (value: string | null | undefined): value is ChargeAccess =>
  (Object.values(ChargeAccess) as string[]).includes(value ?? '');

export interface BudgetCategory {
  id: string;
  organizationId: string;
  name: string;
  description?: string;
  parentCategoryId?: string;
  sortOrder: number;
  isActive: boolean;
  qbAccountName?: string;
  /** The position answerable for this category's lines; a line without its own owner inherits it. */
  ownerPositionId?: string | null;
  ownerPositionName?: string | null;
  /** Default for payments against its lines; null inherits the parent category's. */
  functionalClass?: FunctionalClass | null;
  /** The category's own charge setting; null inherits its parent's. */
  chargeAccess?: ChargeAccess | null;
  /** The rule its lines are actually under, as the backend resolved it. */
  effectiveChargeAccess?: ChargeAccess;
  /** The ancestor the rule comes from when it is inherited; null otherwise. */
  chargeAccessInheritedFrom?: string | null;
  /** Positions this category names as able to charge it while restricted. */
  chargePositionIds?: string[];
  /** Category names from the top-level category down to this one. */
  path?: string[];
  /**
   * The inactive ancestor that closes this otherwise-active category to new
   * charges, budget lines and proposals, as the backend resolved it; null when
   * nothing above it is inactive (or it is inactive itself).
   */
  inactiveThrough?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Budget {
  id: string;
  organizationId: string;
  fiscalYearId: string;
  categoryId: string;
  amountBudgeted: MonetaryAmount;
  amountSpent: MonetaryAmount;
  amountEncumbered: MonetaryAmount;
  notes?: string;
  /**
   * The category's and fiscal year's names, sent with the line so a reader
   * who cannot list either (a line's owner without `finance.view`) can label it.
   */
  categoryName?: string | null;
  fiscalYearName?: string | null;
  fiscalYearStatus?: FiscalYearStatus | null;
  /** The year is locked: no amendment or reversal can be made. */
  fiscalYearLocked?: boolean;
  stationId?: string | null;
  /** The facility name — the same one the request forms label the line with. */
  stationName?: string | null;
  /** The line's own owner; null when it has none of its own. */
  ownerPositionId?: string | null;
  ownerPositionName?: string | null;
  /** Who owns the line: its own owner, else its category's (backend-resolved). */
  effectiveOwnerPositionId?: string | null;
  effectiveOwnerPositionName?: string | null;
  /** True when the owner comes from the category rather than the line. */
  ownerInherited?: boolean;
  /**
   * `amountBudgeted` less the line's amendments — what the line started at.
   * Derived by the backend, never stored; `amountBudgeted` is the current budget.
   */
  originalAmount?: MonetaryAmount;
  /** The sum of the line's confirmed amendments. */
  amendmentsTotal?: MonetaryAmount;
  /** Confirmed amendments only. */
  amendmentCount?: number;
  /** Amendments entered and awaiting a second officer's confirmation. */
  pendingAmendmentCount?: number;
  /**
   * Whether `amountBudgeted` may be edited directly. False from board review
   * on, and in an active, closing or locked year: from then the amount moves
   * only through a confirmed amendment.
   */
  amountEditable?: boolean;
  /**
   * Approved reimbursement requests on this line in a draft year: promised,
   * and held on the line when the year starts.
   */
  amountPlanned?: MonetaryAmount;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A line the signed-in member owns, as "My budgets" lists it. The backend
 * decides which lines those are (`finance_budget_ownership.py`) and reports
 * what is left and the share used; the page shows them, it does not re-derive
 * them (CLAUDE.md pitfall #29).
 */
export interface MyBudget extends Budget {
  amountRemaining: MonetaryAmount;
  /** Spent plus committed (encumbered), over the current budget, in percent. */
  percentUsed: number;
}

export interface MyBudgetsSummary {
  /** The member owns at least one budget line, in any fiscal year. */
  ownsAny: boolean;
  /**
   * The member owns a line in a draft fiscal year, or has a budget request for
   * one — the "Next year's budget" navigation entry's signal.
   */
  plansNextYear?: boolean;
}

/** What moved a line's totals: a purchase, check or reimbursement request, or an expense item. */
export type BudgetTransactionKind = 'purchase_request' | 'check_request' | 'expense_report' | 'reimbursement_request';

/** `none` is a voided check — once spent, since reversed. */
export type BudgetTransactionEffect = 'spent' | 'encumbered' | 'none';

export interface BudgetTransaction {
  /** The row: the request itself, or an expense report's line item. */
  id: string;
  kind: BudgetTransactionKind;
  /** The purchase request, check request or expense report it came from. */
  entityId: string;
  number: string;
  description?: string | null;
  /** Vendor, payee or merchant. */
  counterparty?: string | null;
  requesterName?: string | null;
  status: string;
  amount: MonetaryAmount;
  effect: BudgetTransactionEffect;
  occurredAt?: string | null;
}

export interface BudgetTransactionPage {
  items: BudgetTransaction[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Extra money leadership approved for a budget line — an audit record.
 *
 * Entered `pending`; it moves the line's budget only once a second officer
 * (`finance.budget_review` or `finance.manage`, never whoever entered it)
 * confirms it. A rejected one is kept, with the reason, and moves nothing.
 *
 * A mistaken amendment is corrected by a reversing entry, never edited: a
 * row with a negative `amount` (`isReversal`) naming the amendment it
 * cancels in `reversesAmendmentId`. The reversed amendment carries the
 * reversal's id, when it was entered and by whom.
 */
export interface BudgetAmendment {
  id: string;
  organizationId: string;
  budgetId: string;
  amount: MonetaryAmount;
  reason: string;
  approvedBy: string;
  /** The approval date, a calendar date ("YYYY-MM-DD"). */
  approvedOn: string;
  createdBy?: string | null;
  enteredByName?: string | null;
  createdAt: string;
  /** On a reversal: the amendment it cancels. Cleared when the reversal is rejected. */
  reversesAmendmentId?: string | null;
  /**
   * On a reversal: the amendment it was entered against, kept after a
   * rejection clears `reversesAmendmentId` (owner decision, 2026-11-01).
   * Display only.
   */
  reversesAmendmentRef?: string | null;
  isReversal?: boolean;
  /** On a reversed amendment: the reversal, when it was entered and by whom. */
  reversedByAmendmentId?: string | null;
  reversedAt?: string | null;
  reversedByName?: string | null;
  /** On a reversed amendment: whether its reversal is pending or confirmed. */
  reversalStatus?: BudgetAmendmentStatus | null;
  /** On a reversed amendment: how much the reversal takes back — the whole, or a part. */
  reversedAmount?: MonetaryAmount | null;
  status?: BudgetAmendmentStatus;
  /** Who confirmed or rejected it, when, and (on a rejection) why. */
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

/** `POST /finance/budgets/:id/amendments/:amendmentId/reject`. */
export interface BudgetAmendmentRejectPayload {
  note: string;
}

/** `POST /finance/budgets/:id/amendments`. Every field is required. */
export interface BudgetAmendmentCreatePayload {
  amount: MonetaryAmount;
  reason: string;
  approvedBy: string;
  approvedOn: string;
}

/**
 * `POST /finance/budgets/:id/amendments/:amendmentId/reverse`. `amount` is how
 * much to take back, up to the whole amendment (owner decision, 2026-11-01);
 * left out, the backend reverses the whole of it.
 */
export interface BudgetAmendmentReversePayload {
  reason: string;
  approvedBy: string;
  approvedOn: string;
  amount?: MonetaryAmount;
}

/**
 * `GET /finance/budget-amendments/pending`: an amendment or reversal awaiting
 * a second officer, with the line and year it is on. On a reversal,
 * `reversedAmendmentAmount` and `reversedAmendmentApprovedOn` describe the
 * amendment it reverses.
 */
export interface PendingBudgetAmendment extends BudgetAmendment {
  categoryName?: string | null;
  stationName?: string | null;
  fiscalYearId: string;
  fiscalYearName: string;
  yearLocked: boolean;
  reversedAmendmentAmount?: MonetaryAmount | null;
  reversedAmendmentApprovedOn?: string | null;
}

/** The new amendment (or reversal) and the line as it now stands. */
export interface BudgetAmendmentCreated {
  amendment: BudgetAmendment;
  budget: Budget;
}

/** `PUT /finance/budget-categories/:id`. Omitted leaves a field alone; `null` clears it. */
export interface BudgetCategoryUpdatePayload {
  name?: string;
  description?: string | null;
  parentCategoryId?: string | null;
  sortOrder?: number;
  isActive?: boolean;
  qbAccountName?: string | null;
  ownerPositionId?: string | null;
  functionalClass?: FunctionalClass | null;
  chargeAccess?: ChargeAccess | null;
  chargePositionIds?: string[];
}

/** `PUT /finance/budget-categories/:id/charge-access` — the whole setting at once. */
export interface ChargeAccessPayload {
  chargeAccess: ChargeAccess | null;
  chargePositionIds: string[];
}

/** `GET /finance/charge-access`: the categories the caller may set, and the positions. */
export interface ChargeAccessSettings {
  categories: BudgetCategory[];
  positions: FinanceNamedOption[];
}

/** `POST /finance/budgets`. Blank optional fields are omitted. */
export interface BudgetCreatePayload {
  fiscalYearId: string;
  categoryId: string;
  amountBudgeted: MonetaryAmount;
  notes?: string | undefined;
  stationId?: string | undefined;
  ownerPositionId?: string | undefined;
}

/**
 * `PUT /finance/budgets/:id`. An omitted key leaves the field alone; `null`
 * clears it (a cleared owner falls back to the category's).
 */
export interface BudgetUpdatePayload {
  amountBudgeted?: MonetaryAmount;
  notes?: string | null;
  stationId?: string | null;
  ownerPositionId?: string | null;
}

/** An id and a name — `GET /finance/position-options` and `/finance/station-options`. */
export interface FinanceNamedOption {
  id: string;
  name: string;
}

/**
 * A budget line as the request forms offer it — `GET /finance/budgets/options`.
 * All a member holding only `finance.request` sees of a budget: the name, and
 * no amount. `amountRemaining` is null unless the server allows the caller to
 * see it (`finance.view` / `finance.manage`, or the line's owner).
 */
export interface BudgetOption {
  id: string;
  /** Category name, plus the station when the line has one. */
  label: string;
  amountRemaining: MonetaryAmount | null;
  /**
   * False when the line's category is inactive. Such a line takes no new
   * charges (the server refuses it), so a picker shows it only as a
   * request's existing selection — see `selectableBudgetOptions`.
   */
  categoryActive: boolean;
}

/** An active or draft fiscal year — `GET /finance/fiscal-years/options`. */
export interface FiscalYearOption {
  id: string;
  name: string;
  status: FiscalYearStatus;
  requestDeadline?: string | null;
  requestsOpen?: boolean;
  planningStage?: BudgetPlanningStage | null;
}

/** `PUT /finance/fiscal-years/{id}`. A `null` deadline clears it (CLAUDE.md pitfall #1). */
export interface FiscalYearUpdatePayload {
  name?: string;
  startDate?: string;
  endDate?: string;
  requestDeadline?: string | null;
}

/**
 * What "Start from last year" did: lines copied, lines the draft already had,
 * and lines left behind because their category is retired.
 */
export interface StartFromLastYearResult {
  created: number;
  skipped: number;
  retired: number;
}

// =============================================================================
// Budget requests (next year's amounts, proposed by line owners)
// =============================================================================

export const BudgetRequestStatus = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  ADJUSTED: 'adjusted',
  DECLINED: 'declined',
} as const;
export type BudgetRequestStatus = (typeof BudgetRequestStatus)[keyof typeof BudgetRequestStatus];

export const BudgetRequestDecisionKind = {
  APPROVE: 'approve',
  ADJUST: 'adjust',
  DECLINE: 'decline',
} as const;
export type BudgetRequestDecisionKind = (typeof BudgetRequestDecisionKind)[keyof typeof BudgetRequestDecisionKind];

export interface BudgetRequest {
  id: string;
  organizationId: string;
  fiscalYearId: string;
  fiscalYearName?: string | null;
  /** The draft-year line; set on a proposal once it is approved. */
  budgetId?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  stationId?: string | null;
  stationName?: string | null;
  /** "Category · Station", or the category alone. */
  lineLabel: string;
  /** True when the request proposed a line that did not exist. */
  isProposedLine: boolean;
  ownerPositionId?: string | null;
  ownerPositionName?: string | null;
  /** Null only on a draft not filled in yet (owner decision, 2026-11-11). */
  requestedAmount: MonetaryAmount | null;
  approvedAmount?: MonetaryAmount | null;
  status: BudgetRequestStatus;
  /** Null only on a draft not filled in yet; submitting needs both. */
  justification: string | null;
  decisionNote?: string | null;
  submittedBy?: string | null;
  submittedByName?: string | null;
  submittedAt?: string | null;
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  /** Senior leadership's change during leadership review; the line holds this amount when set. */
  reviewAmount?: MonetaryAmount | null;
  reviewNote?: string | null;
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  /** The active year's figures for the same category and station ("this year"). */
  lastYearFiscalYearName?: string | null;
  lastYearBudgeted?: MonetaryAmount | null;
  lastYearSpent?: MonetaryAmount | null;
  createdAt: string;
  updatedAt: string;
}

/** Either `budgetId`, or `categoryId` (+ `stationId`) and `ownerPositionId` for a new line. */
export interface BudgetRequestCreatePayload {
  fiscalYearId: string;
  budgetId?: string | undefined;
  categoryId?: string | undefined;
  stationId?: string | undefined;
  ownerPositionId?: string | undefined;
  /** A draft may leave both out; submitting needs both. */
  requestedAmount?: MonetaryAmount | undefined;
  justification?: string | undefined;
}

/** An omitted key leaves the field alone; `null` clears it (a draft's alone). */
export interface BudgetRequestUpdatePayload {
  requestedAmount?: MonetaryAmount | null;
  justification?: string | null;
}

/** `adjust` needs `approvedAmount` and `decisionNote`; `decline` needs `decisionNote`. */
/** `POST /finance/budget-requests/{id}/review` — senior leadership's amount and why. */
export interface BudgetRequestReviewPayload {
  amount: MonetaryAmount;
  note: string;
}

export interface BudgetRequestDecisionPayload {
  decision: BudgetRequestDecisionKind;
  approvedAmount?: MonetaryAmount | undefined;
  decisionNote?: string | undefined;
}

export interface MyBudgetRequestLine {
  budget: Budget;
  request: BudgetRequest | null;
  lastYearFiscalYearName?: string | null;
  lastYearBudgeted?: MonetaryAmount | null;
  lastYearSpent?: MonetaryAmount | null;
}

/**
 * `GET /finance/budget-requests/proposal-options` — what "Propose a new line"
 * may offer. The positions are only those the member holds; all three lists
 * are empty for a member who holds none.
 */
export interface BudgetRequestProposalOptions {
  positions: FinanceNamedOption[];
  categories: FinanceNamedOption[];
  stations: FinanceNamedOption[];
}

/** `GET /finance/budget-requests/my-lines` — one call for the owner's screen. */
export interface MyBudgetRequestLines {
  fiscalYear: FiscalYearOption;
  lines: MyBudgetRequestLine[];
}

export interface BudgetSummary {
  totalBudgeted: MonetaryAmount;
  totalSpent: MonetaryAmount;
  totalEncumbered: MonetaryAmount;
  totalRemaining: MonetaryAmount;
  percentUsed: number;
  categoryBreakdown: Record<string, unknown>[];
}

export interface ApprovalChainStep {
  id: string;
  chainId: string;
  stepOrder: number;
  name: string;
  stepType: ApprovalStepType;
  approverType?: ApproverType;
  approverValue?: string;
  notificationEmails?: string[];
  emailTemplateId?: string;
  allowSelfApproval: boolean;
  autoApproveUnder?: MonetaryAmount;
  required: boolean;
  createdAt: string;
}

export interface ApprovalChain {
  id: string;
  organizationId: string;
  name: string;
  description?: string;
  appliesTo: ApprovalEntityType;
  minAmount?: MonetaryAmount;
  maxAmount?: MonetaryAmount;
  budgetCategoryId?: string;
  isDefault: boolean;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  steps: ApprovalChainStep[];
}

// Approval-chain request bodies are snake_case. The backend's Finance request
// schemas accept either snake_case or camelCase keys (the other Finance pages
// send camelCase); these stay snake_case, which the backend reads by field name.

export interface ApprovalChainCreatePayload {
  name: string;
  description?: string | undefined;
  applies_to: ApprovalEntityType;
  min_amount?: string | undefined;
  max_amount?: string | undefined;
  budget_category_id?: string | undefined;
  is_default?: boolean | undefined;
}

export interface ApprovalChainUpdatePayload {
  name?: string;
  description?: string | null;
  is_active?: boolean;
}

export interface ApprovalChainStepCreatePayload {
  step_order: number;
  name: string;
  step_type: ApprovalStepType;
  approver_type?: ApproverType | undefined;
  approver_value?: string | undefined;
  allow_self_approval: boolean;
  auto_approve_under?: string | undefined;
}

export interface ApprovalChainStepUpdatePayload {
  step_order?: number;
  name?: string;
  step_type?: ApprovalStepType;
  approver_type?: ApproverType | null;
  approver_value?: string | null;
  allow_self_approval?: boolean;
  auto_approve_under?: string | null;
}

export interface ApprovalStepRecord {
  id: string;
  chainId: string;
  stepId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  status: ApprovalStepStatus;
  assignedTo?: string;
  actedBy?: string;
  actedAt?: string;
  notes?: string;
  stepName?: string;
  stepOrder?: number;
  createdAt: string;
  /** Who the step waits on, as a person would name it (e.g. "Treasurer position"). */
  assigneeLabel?: string | null;
  /**
   * For the viewer, decided by the backend's approver matching: true only on
   * the step the request is waiting on, when the viewer is its named approver.
   * Deny is then theirs; Approve is too unless `approveRefusal` says otherwise.
   */
  canAct?: boolean;
  /** True only for an approvals admin who is not the named approver: they may act by giving an override reason. */
  requiresOverride?: boolean;
  /**
   * Set when approving would refuse the viewer on separation of duties (their
   * own request, or a cash advance they raised for a member), in the words the
   * approve call would use. Deny stays open to them.
   */
  approveRefusal?: string | null;
}

export interface PendingApproval {
  stepRecordId: string;
  entityType: ApprovalEntityType;
  entityId: string;
  entityTitle: string;
  entityAmount: MonetaryAmount;
  requesterName: string;
  stepName: string;
  stepOrder: number;
  submittedAt: string;
  approverType?: ApproverType | null;
  approverValue?: string | null;
  /** Who the step waits on, as a person would name it. */
  assigneeLabel: string;
  /** The viewer is the step's named approver. */
  canAct: boolean;
  /** The viewer is an approvals admin who is not the named approver, and must give an override reason to act. */
  requiresOverride: boolean;
  /**
   * The viewer's own request, or a cash advance they raised. They may not
   * decide it; it is listed only so an approvals admin can re-send its link.
   */
  isOwnRequest?: boolean;
  /** Expense reports: lines submitted after the substantiation deadline; approving must acknowledge them. */
  lateLineCount?: number;
  /** How far it would take its restricted funds past what they have left; null when it fits. */
  fundShortfall?: MonetaryAmount | null;
  /**
   * How far approving or paying it would take a grant or a grant line past
   * what it has; advice only, never a refusal (GF-7). Empty when it fits.
   */
  grantWarnings?: string[];
  /** An "email" approver step's link, as the backend reads it; null for every other step. */
  emailDelivery?: ApprovalEmailDelivery | null;
  /** When the last send was attempted; null when none was recorded. */
  emailStatusAt?: string | null;
  /** Named back by a re-send, so a repeated one sends nothing. */
  emailLinkVersion?: number;
  /** The viewer may re-send the link (an approvals admin, on an email step). */
  canResendEmail?: boolean;
}

/** The state of an emailed approval link (`PendingApproval.emailDelivery`). */
export const ApprovalEmailDelivery = {
  SENT: 'sent',
  FAILED: 'failed',
  EXPIRED: 'expired',
  NOT_SENT: 'not_sent',
  /** A live link emailed before send status was recorded. */
  UNKNOWN: 'unknown',
} as const;
export type ApprovalEmailDelivery = (typeof ApprovalEmailDelivery)[keyof typeof ApprovalEmailDelivery];

/** `POST /finance/approvals/{id}/resend-email`: the link's state afterwards, never the link. */
export interface ApprovalEmailResendResult {
  stepRecordId: string;
  /** False when another re-send had already replaced the link. */
  resent: boolean;
  emailDelivery: ApprovalEmailDelivery | null;
  emailStatusAt: string | null;
  emailLinkVersion: number;
}

/** Why nobody can act on an approval step, from the approver-coverage report. */
export const ApproverCoverageProblem = {
  NO_VALUE: 'no_value',
  NOT_FOUND: 'not_found',
  NO_ACTIVE_MEMBERS: 'no_active_members',
  INVALID_EMAIL: 'invalid_email',
} as const;
export type ApproverCoverageProblem = (typeof ApproverCoverageProblem)[keyof typeof ApproverCoverageProblem];

/** One approval step, and whether anybody can act on it (`GET /finance/approval-chains/approver-coverage`). */
export interface ApproverCoverageRow {
  chainId: string;
  chainName: string;
  chainIsActive: boolean;
  stepId: string;
  stepName: string;
  stepOrder: number;
  approverType: ApproverType | null;
  approverValue: string | null;
  assigneeLabel: string;
  eligibleActiveCount: number;
  problem: ApproverCoverageProblem | null;
  pendingRequestCount: number;
}

/** A request waiting for approval that no approval chain applies to, so it has no steps. */
export interface UnroutedApproval {
  entityType: ApprovalEntityType;
  entityId: string;
  entityTitle: string;
  entityAmount: MonetaryAmount;
  requesterName: string;
  submittedAt: string;
  /** Held for a second, different approver by the dual-approval threshold. */
  awaitingSecondApproval?: boolean;
  firstApprovedBy?: string | null;
  /** Expense reports: lines submitted after the substantiation deadline. */
  lateLineCount?: number;
  /** Held until an approver acknowledges the late lines. */
  awaitingLateAcknowledgement?: boolean;
  /** How far it would take its restricted funds past what they have left; null when it fits. */
  fundShortfall?: MonetaryAmount | null;
  /**
   * How far approving or paying it would take a grant or a grant line past
   * what it has; advice only, never a refusal (GF-7). Empty when it fits.
   */
  grantWarnings?: string[];
}

export const SubstantiationMode = {
  OFF: 'off',
  WARN: 'warn',
  BLOCK: 'block',
} as const;
export type SubstantiationMode = (typeof SubstantiationMode)[keyof typeof SubstantiationMode];

/** `GET /finance/settings`: the finance rules the server applies. */
export interface DualApprovalTypeThreshold {
  entityType: ApprovalEntityType;
  threshold: MonetaryAmount | null;
  followsDefault: boolean;
}

export interface FinanceSettings {
  /**
   * Requests of this amount or more need two different approvers; null is off.
   * Changed through organization settings (`settings.manage`), not here.
   */
  dualApprovalThreshold: MonetaryAmount | null;
  /**
   * The threshold each request type actually uses: its own figure, or the one
   * above when `followsDefault`. Null `threshold` is off for that type.
   */
  dualApprovalThresholds?: DualApprovalTypeThreshold[] | undefined;
  /** Slug of the position one of the two approvers must hold; null is anyone. */
  secondApproverPosition?: string | null | undefined;
  /** That position's name; null when it no longer exists. */
  secondApproverPositionName?: string | null | undefined;
  /** The accountable-plan deadline for expense reports. */
  substantiationMode: SubstantiationMode;
  /** Days allowed between incurring an expense and submitting it (1-60). */
  substantiationDays: number;
  /** A payment charged to a restricted fund for more than it has left. */
  fundOverspendMode: FundOverspendMode;
  /** How a cash advance issued now has its return deadline worked out. */
  advanceReturnMethod?: AdvanceReturnMethod | undefined;
  /**
   * Dollars per mile a mileage line's trip log is priced at; null until the
   * department sets one, when a trip log cannot be recorded.
   */
  mileageRate?: MonetaryAmount | null | undefined;
}

/**
 * The two IRS safe harbors for returning an advance (Treas. Reg.
 * 1.62-2(g)(2)): 120 days from the check, or 120 days from the first
 * quarterly statement after it. An advance keeps the method in force when its
 * check was issued.
 */
export const AdvanceReturnMethod = {
  FIXED_DATE: 'fixed_date',
  PERIODIC_STATEMENT: 'periodic_statement',
} as const;
export type AdvanceReturnMethod = (typeof AdvanceReturnMethod)[keyof typeof AdvanceReturnMethod];

export const FundOverspendMode = {
  OFF: 'off',
  WARN: 'warn',
  BLOCK: 'block',
} as const;
export type FundOverspendMode = (typeof FundOverspendMode)[keyof typeof FundOverspendMode];

export interface PurchaseRequest extends FunctionalClassFields, FundFields, GrantFields, GrantCoverFields {
  id: string;
  organizationId: string;
  requestNumber: string;
  fiscalYearId: string;
  budgetId?: string | null;
  requestedBy: string;
  title: string;
  description?: string | null;
  vendor?: string | null;
  /** Null, with `amountsWithheld`, for a reader who sees the request only as its cover line's owner. */
  estimatedAmount: MonetaryAmount | null;
  actualAmount?: MonetaryAmount;
  /**
   * Once paid, what was paid less what was approved (negative when under);
   * null until paid, or for a request paid before the amount was asked for.
   */
  paidDifference?: MonetaryAmount | null;
  /**
   * What had been approved when a payment came to more than 10% over it and
   * the request went back for approval of the new amount. Kept after that
   * approval; null for a request that never went back.
   */
  reapprovalFromAmount?: MonetaryAmount | null;
  status: PurchaseRequestStatus;
  priority: PurchaseRequestPriority;
  approvedBy?: string;
  approvedAt?: string;
  /**
   * A first approval held for a second, different approver by the
   * department's dual-approval threshold, and whether the request is waiting
   * on that second approval (detail responses only).
   */
  firstApprovedBy?: string | null;
  firstApprovedAt?: string | null;
  awaitingSecondApproval?: boolean;
  /** Detail responses: why approving would refuse the viewer on separation of duties, or null. */
  approveRefusal?: string | null;
  denialReason?: string;
  orderedAt?: string;
  receivedAt?: string;
  paidAt?: string;
  /** When a complete QuickBooks export last carried this payment. */
  qbExportedAt?: string | null;
  notes?: string;
  /** A typed link; the server passes it on only if it is HTTP(S). */
  receiptUrl?: string | null;
  /** The uploaded receipt, opened through `receiptFileUrl`. */
  receiptDocumentId?: string | null;
  receiptFileUrl?: string | null;
  apparatusId?: string;
  facilityId?: string;
  /** The expense report claiming this purchase back for the requester, while one does (detail responses only). */
  reimbursementReportId?: string | null;
  reimbursementReportNumber?: string | null;
  reimbursementReportStatus?: ExpenseReportStatus | null;
  /**
   * How far approving or paying it would take a grant or a grant line past
   * what it has; advice only, never a refusal (GF-7). Empty when it fits.
   */
  grantWarnings?: string[];
  createdAt: string;
  updatedAt: string;
  approvalSteps: ApprovalStepRecord[];
}

/** Claiming back an approved purchase; each field defaults to the request's own. */
export interface ReimbursementReportPayload {
  amount?: MonetaryAmount | undefined;
  dateIncurred?: string | undefined;
  merchant?: string | undefined;
}

/** Paying an approved expense report by check, to the member who filed it. */
export interface ReimbursementCheckPayload {
  payeeAddress?: string | undefined;
  memo?: string | undefined;
}

export interface ExpenseLineItem extends FunctionalClassFields, FundFields, GrantFields {
  id: string;
  expenseReportId: string;
  budgetId?: string | null;
  /** The budget line's name as the request forms' picker shows it (detail responses only). */
  budgetLabel?: string | null;
  description: string;
  amount: MonetaryAmount;
  dateIncurred: string;
  expenseType: ExpenseType;
  receiptUrl?: string | null;
  receiptDocumentId?: string | null;
  receiptFileUrl?: string | null;
  merchant?: string;
  /** Submitted after the department's substantiation deadline; decided at submission. */
  substantiatedLate?: boolean;
  /**
   * A mileage line's trip log. A line with one is priced by the server from
   * its miles at `mileageRate`, dated by its first trip, and needs no receipt.
   */
  mileageTrips?: MileageTrip[] | null;
  mileageRate?: MonetaryAmount | null;
  totalMiles?: string | null;
  createdAt: string;
}

/** One trip on a mileage line's log. */
export interface MileageTrip {
  /** `YYYY-MM-DD`. */
  tripDate: string;
  fromLocation: string;
  toLocation: string;
  purpose: string;
  /** Tenths of a mile, as a decimal string. */
  miles: string;
}

/** An edit to a draft report's line: omit a field to leave it, null to clear an optional one. */
export interface ExpenseLineItemUpdatePayload {
  description?: string | undefined;
  amount?: MonetaryAmount | undefined;
  dateIncurred?: string | undefined;
  expenseType?: ExpenseType | undefined;
  merchant?: string | null | undefined;
  fundCampaignId?: string | null | undefined;
  budgetId?: string | null | undefined;
  grantBudgetItemId?: string | null | undefined;
  /** The whole log, replacing the stored one; null removes it. */
  mileageTrips?: MileageTrip[] | null | undefined;
}

export interface ExpenseReport {
  id: string;
  organizationId: string;
  reportNumber: string;
  submittedBy: string;
  fiscalYearId: string;
  title: string;
  description?: string;
  totalAmount: MonetaryAmount;
  status: ExpenseReportStatus;
  approvedBy?: string;
  approvedAt?: string;
  /**
   * A first approval held for a second, different approver by the
   * department's dual-approval threshold, and whether the request is waiting
   * on that second approval (detail responses only).
   */
  firstApprovedBy?: string | null;
  firstApprovedAt?: string | null;
  awaitingSecondApproval?: boolean;
  /** Detail responses: why approving would refuse the viewer on separation of duties, or null. */
  approveRefusal?: string | null;
  denialReason?: string;
  paidAt?: string;
  paymentMethod?: string;
  /** When a complete QuickBooks export last carried this payment. */
  qbExportedAt?: string | null;
  notes?: string;
  /** When the member submitted it; null before submission was recorded. */
  submittedAt?: string | null;
  /** The member's cash advance this report accounts for. */
  advanceId?: string | null;
  /** How much of the report the advance covers, fixed on submission; the rest is reimbursed. */
  advanceApplied?: MonetaryAmount | null;
  /** Lines submitted after the department's substantiation deadline. */
  lateLineCount?: number;
  /** The first approver who confirmed reviewing the late lines (null for an emailed approval). */
  lateAcknowledgedBy?: string | null;
  lateAcknowledgedAt?: string | null;
  /** Held until an approver acknowledges the late lines (detail responses only). */
  awaitingLateAcknowledgement?: boolean;
  /**
   * When approval committed the lines to their budget lines; null before
   * approval, and for a report approved before 2026-11-06 or claiming back a
   * purchase, which committed nothing of its own.
   */
  budgetCommittedAt?: string | null;
  /** How far its lines would take their restricted funds past what they have left, until approved (detail responses only). */
  fundShortfall?: MonetaryAmount | null;
  /** Whether there is a shortfall, for every viewer; the amount is sent only to a viewer of the fund's figures. */
  fundOverspent?: boolean;
  /** The purchase request this report claims back. */
  purchaseRequestId?: string | null;
  purchaseRequestNumber?: string | null;
  /** The check paying the member, while one does (detail responses only). */
  reimbursementCheckId?: string | null;
  reimbursementCheckNumber?: string | null;
  reimbursementCheckStatus?: CheckRequestStatus | null;
  /** What a check would pay: the total less what a cash advance covered (detail responses only). */
  amountOwed?: MonetaryAmount | null;
  /**
   * How far approving or paying it would take a grant or a grant line past
   * what it has; advice only, never a refusal (GF-7). Empty when it fits.
   */
  grantWarnings?: string[];
  createdAt: string;
  updatedAt: string;
  lineItems: ExpenseLineItem[];
  approvalSteps: ApprovalStepRecord[];
}

export interface CheckRequest extends FunctionalClassFields, FundFields, GrantFields, GrantCoverFields {
  id: string;
  organizationId: string;
  requestNumber: string;
  requestedBy: string;
  fiscalYearId: string;
  budgetId?: string;
  /** Cash advanced to the requester ahead of an expense; charges no budget line or fund. */
  isAdvance?: boolean;
  /**
   * Create only: the member a finance officer raises the advance for. The
   * member holds it (`requestedBy`); the officer is `raisedBy`.
   */
  advanceHolderId?: string | undefined;
  /** The finance officer who raised this advance on the member's behalf. */
  raisedBy?: string | null;
  /** Detail responses, when `raisedBy` is set: the officer's and the member's names. */
  raisedByName?: string | null;
  advanceHolderName?: string | null;
  /**
   * Detail responses: whether the viewer may issue the check now, decided by
   * the backend from the rule issue_check enforces (neither its requester nor
   * the officer who raised it). The receipt rule is `receiptRequired`.
   */
  canIssue?: boolean;
  payeeName: string;
  payeeAddress?: string;
  /** Null, with `amountsWithheld`, for a reader who sees the request only as its cover line's owner. */
  amount: MonetaryAmount | null;
  memo?: string;
  purpose?: string;
  status: CheckRequestStatus;
  approvedBy?: string;
  approvedAt?: string;
  /**
   * A first approval held for a second, different approver by the
   * department's dual-approval threshold, and whether the request is waiting
   * on that second approval (detail responses only).
   */
  firstApprovedBy?: string | null;
  firstApprovedAt?: string | null;
  awaitingSecondApproval?: boolean;
  /** Detail responses: why approving would refuse the viewer on separation of duties, or null. */
  approveRefusal?: string | null;
  denialReason?: string;
  checkNumber?: string;
  checkDate?: string;
  voidedAt?: string | null;
  /** When a complete QuickBooks export last carried this payment. */
  qbExportedAt?: string | null;
  /** When the reversing entry for a void went to QuickBooks. */
  qbVoidExportedAt?: string | null;
  /** The expense report this check reimburses the member for; it charges no budget line or fund itself. */
  expenseReportId?: string | null;
  expenseReportNumber?: string | null;
  notes?: string;
  /** The uploaded receipt or invoice, opened through `receiptFileUrl`. */
  receiptDocumentId?: string | null;
  receiptFileUrl?: string | null;
  /** Whether issuing the check waits on a receipt (not for an advance or a reimbursement check). */
  receiptRequired?: boolean;
  /**
   * How far approving or paying it would take a grant or a grant line past
   * what it has; advice only, never a refusal (GF-7). Empty when it fits.
   */
  grantWarnings?: string[];
  createdAt: string;
  updatedAt: string;
  approvalSteps: ApprovalStepRecord[];
}

export interface DuesSchedule {
  id: string;
  organizationId: string;
  name: string;
  amount: MonetaryAmount;
  frequency: DuesFrequency;
  dueDate: string;
  gracePeriodDays: number;
  lateFeeAmount?: MonetaryAmount;
  fiscalYearId?: string;
  appliesToMembershipTypes?: string[] | null;
  /**
   * When the grace period, late fee, fiscal year and membership types began
   * to apply. Null on a schedule saved before 2026-11-01: they are stored but
   * not applied until it is next saved.
   */
  termsEffectiveAt?: string | null;
  isActive: boolean;
  notes?: string;
  /** QuickBooks accounts for its payments; null takes the department's default. */
  qbIncomeAccount?: string | null;
  qbDepositAccount?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** A period a dues schedule can bill now. */
export interface DuesPeriod {
  key: string;
  label: string;
  dueDate: string;
  membersBilled: number;
  suggested: boolean;
}

export interface MemberDues {
  id: string;
  organizationId: string;
  duesScheduleId: string;
  userId: string;
  /** "2027", "2027-H1", "2027-Q2" or "2027-03", by the schedule's frequency. */
  billingPeriod: string;
  amountDue: MonetaryAmount;
  amountPaid: MonetaryAmount;
  status: DuesStatus;
  dueDate: string;
  paidDate?: string;
  paymentMethod?: string;
  transactionReference?: string;
  lateFeeApplied?: MonetaryAmount;
  waivedBy?: string;
  waivedAt?: string;
  waiveReason?: string;
  notes?: string;
  /** The member's display name. Sent by the list endpoint only. */
  memberName?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /finance/dues-schedules`. Blank optional fields are omitted. */
export interface DuesScheduleCreatePayload {
  name: string;
  amount: string;
  frequency: DuesFrequency;
  /** UTC instant of the due date. */
  dueDate: string;
  gracePeriodDays?: number | undefined;
  lateFeeAmount?: string | undefined;
  fiscalYearId?: string | undefined;
  /** Omitted bills every member. */
  appliesToMembershipTypes?: string[] | undefined;
  notes?: string | undefined;
  qbIncomeAccount?: string | undefined;
  qbDepositAccount?: string | undefined;
}

/** `PUT /finance/dues-schedules/:id`. Omitted leaves a field alone; `null` clears it. */
export interface DuesScheduleUpdatePayload {
  name?: string;
  amount?: string;
  frequency?: DuesFrequency;
  dueDate?: string;
  gracePeriodDays?: number;
  lateFeeAmount?: string | null;
  fiscalYearId?: string | null;
  /** `null` (or an empty list) bills every member. */
  appliesToMembershipTypes?: string[] | null;
  isActive?: boolean;
  notes?: string | null;
  qbIncomeAccount?: string | null;
  qbDepositAccount?: string | null;
}

/** `PUT /finance/dues/:id` — appends one payment to the member's ledger. */
export interface DuesPaymentPayload {
  amountPaid: string;
  paymentMethod?: string | undefined;
  transactionReference?: string | undefined;
  notes?: string | undefined;
  /** Confirms that what exceeds the balance is recorded as a donation (W66-3). */
  excessAsDonation?: boolean | undefined;
}

/** One payment in a member's dues ledger (`GET /finance/dues/:id/payments`). */
export interface DuesPayment {
  id: string;
  organizationId: string;
  memberDuesId: string;
  amount: MonetaryAmount;
  paymentMethod?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
  receivedAt: string;
  recordedBy?: string | null;
  /** Who recorded it, by name; null when their account is gone. */
  recordedByName?: string | null;
  /** Set when a returned or refunded payment was taken back off the dues; it then counts in no total. */
  reversedAt?: string | null;
  reversedByName?: string | null;
  reversalReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One payment on the member's own dues (`GET /finance/my-dues`). */
export interface MyDuesPayment {
  id: string;
  amount: MonetaryAmount;
  paymentMethod?: string | null;
  receivedAt: string;
  /** Set when the payment was returned or refunded; it is not in `amountPaid`. */
  reversedAt?: string | null;
  reversalReason?: string | null;
}

/** One of the signed-in member's own dues records (`GET /finance/my-dues`). */
export interface MyDues {
  id: string;
  scheduleName: string;
  /** Includes any late fee already charged. */
  amountDue: MonetaryAmount;
  amountPaid: MonetaryAmount;
  /** Still owed; zero for paid, waived and exempt dues. */
  balance: MonetaryAmount;
  status: DuesStatus;
  dueDate: string;
  paidDate?: string | null;
  lateFeeApplied?: MonetaryAmount | null;
  /** A late fee not yet charged, and the instant after which it will be. */
  lateFeeAmount?: MonetaryAmount | null;
  lateFeeAfter?: string | null;
  waiveReason?: string | null;
  payments: MyDuesPayment[];
}

export interface DuesSummary {
  totalExpected: MonetaryAmount;
  totalCollected: MonetaryAmount;
  totalOutstanding: MonetaryAmount;
  totalWaived: MonetaryAmount;
  collectionRate: number;
  membersPaid: number;
  membersOverdue: number;
  membersWaived: number;
}

export const ExportMappingType = {
  EXPENSE: 'expense',
  INCOME: 'income',
  ASSET: 'asset',
} as const;
export type ExportMappingType = (typeof ExportMappingType)[keyof typeof ExportMappingType];

export interface ExportMapping {
  id: string;
  organizationId: string;
  internalCategory: string;
  qbAccountName: string;
  qbAccountNumber?: string | null;
  qbOffsetAccountName?: string | null;
  mappingType: string;
  createdAt: string;
  updatedAt: string;
}

/** `POST /finance/export/mappings`. Blank optional fields are omitted. */
export interface ExportMappingCreatePayload {
  internalCategory: string;
  qbAccountName: string;
  qbAccountNumber?: string | undefined;
  qbOffsetAccountName?: string | undefined;
  mappingType: ExportMappingType;
}

/** `PUT /finance/export/mappings/:id`. Omitted leaves a field alone; `null` clears it. */
export interface ExportMappingUpdatePayload {
  internalCategory?: string;
  qbAccountName?: string;
  qbAccountNumber?: string | null;
  qbOffsetAccountName?: string | null;
  mappingType?: ExportMappingType;
}

/** Why the export would refuse a category, as `GET /finance/export/readiness` reports it. */
export const ExportReadinessStatus = {
  READY: 'ready',
  NO_ACCOUNT: 'no_account',
  NO_OFFSET: 'no_offset',
  DUPLICATE_MAPPINGS: 'duplicate_mappings',
  /** Posts to Accounts Payable or Receivable, which QuickBooks' import needs a Name for. */
  PAYABLE_RECEIVABLE: 'payable_receivable',
  /** An account name starts with =, +, - or @, which the export's formula escaping would alter. */
  UNSAFE_ACCOUNT_NAME: 'unsafe_account_name',
  /** An account the uploaded chart of accounts does not list (see `accountsNotInChart`). */
  NOT_IN_CHART: 'not_in_chart',
} as const;
export type ExportReadinessStatus = (typeof ExportReadinessStatus)[keyof typeof ExportReadinessStatus];

export interface ExportReadinessCategory {
  categoryId: string;
  categoryName: string;
  isActive: boolean;
  status: ExportReadinessStatus;
  accountName?: string | null;
  /** `category` when the category names its own account, `mapping` from its mapping, `parent` inherited. */
  accountSource?: 'category' | 'mapping' | 'parent' | null;
  offsetAccountName?: string | null;
  /** The ancestor category each account came from, when this one has none of its own. */
  accountInheritedFrom?: string | null;
  offsetInheritedFrom?: string | null;
  /** With `not_in_chart`: the accounts the uploaded chart of accounts lacks. */
  accountsNotInChart?: string[];
  mappingIds: string[];
}

/** `POST /finance/export/transactions`. */
export interface ExportRunPayload {
  dateRangeStart: string;
  dateRangeEnd: string;
  /** Send again payments an earlier export already carried. */
  includeExported: boolean;
  /**
   * Files confirmed as imported whose entries were deleted in QuickBooks since. Payments any other imported
   * file holds are refused with a 409, `LB-FIN-001`, whose detail names those files in `exportIds`.
   */
  deletedExportIds?: string[];
}

export interface ExportReadiness {
  categories: ExportReadinessCategory[];
  /** Mappings whose category name matches no budget category: the export never uses them. */
  unmatchedMappingIds: string[];
  dues?: DuesExportReadiness;
  advances?: AdvanceExportReadiness;
  /** Whether account names are checked against an uploaded chart of accounts. */
  chartUploaded?: boolean;
}

/** One account of the uploaded QuickBooks chart of accounts. */
export interface QuickBooksChartAccount {
  name: string;
  accountType?: string | null;
}

/** `GET /finance/export/chart-of-accounts`; `uploadedAt` is null while none is on file. */
export interface QuickBooksChart {
  uploadedAt?: string | null;
  uploadedByName?: string | null;
  accounts: QuickBooksChartAccount[];
}

export const AdvanceExportStatus = {
  READY: 'ready',
  NO_ADVANCES_ACCOUNT: 'no_advances_account',
  NO_CASH_ACCOUNT: 'no_cash_account',
  PAYABLE_RECEIVABLE: 'payable_receivable',
  UNSAFE_ACCOUNT_NAME: 'unsafe_account_name',
  NOT_IN_CHART: 'not_in_chart',
} as const;
export type AdvanceExportStatus = (typeof AdvanceExportStatus)[keyof typeof AdvanceExportStatus];

/** Where cash advances post in QuickBooks. */
export interface AdvanceExportReadiness {
  status: AdvanceExportStatus;
  /** The asset account an advance is owed on until it is accounted for. */
  advancesAccount?: string | null;
  /** The bank account advances are paid from and returned to. */
  cashAccount?: string | null;
  accountsNotInChart?: string[];
}

/** `PUT /finance/export/advance-accounts`; null clears one. */
export interface AdvanceAccountsPayload {
  advancesAccount: string | null;
  cashAccount: string | null;
}

export const DuesExportStatus = {
  READY: 'ready',
  NO_INCOME: 'no_income',
  NO_DEPOSIT: 'no_deposit',
  PAYABLE_RECEIVABLE: 'payable_receivable',
  UNSAFE_ACCOUNT_NAME: 'unsafe_account_name',
  NOT_IN_CHART: 'not_in_chart',
} as const;
export type DuesExportStatus = (typeof DuesExportStatus)[keyof typeof DuesExportStatus];

/** What an export would post one dues schedule's payments to. */
export interface DuesScheduleExport {
  scheduleId: string;
  name: string;
  isActive: boolean;
  status: DuesExportStatus;
  incomeAccount?: string | null;
  /** `schedule` (its own) or `default` (the department's). */
  incomeSource?: 'schedule' | 'default' | null;
  depositAccount?: string | null;
  depositSource?: 'schedule' | 'default' | null;
  accountsNotInChart?: string[];
}

export interface DuesExportReadiness {
  /** False until the department names a dues account anywhere; until then dues stay out of the export. */
  enabled?: boolean;
  defaultIncomeAccount?: string | null;
  defaultDepositAccount?: string | null;
  schedules: DuesScheduleExport[];
}

/** `PUT /finance/export/dues-accounts`; null clears one. */
export interface DuesDefaultAccountsPayload {
  incomeAccount: string | null;
  depositAccount: string | null;
}

// =============================================================================
// Cash advances
// =============================================================================

/** Days after its check by which an advance must be accounted for (the IRS safe harbor). */
export const ADVANCE_RETURN_DAYS = 120;

/** An issued cash advance and what is left of it. */
export interface AdvanceSummary {
  id: string;
  requestNumber: string;
  memberId: string;
  memberName: string;
  amount: MonetaryAmount;
  purpose?: string | null;
  checkNumber?: string | null;
  issuedAt?: string | null;
  /**
   * The last moment to account for it: 120 days after the check, or through
   * the 120th day after the first quarterly statement (`returnMethod`).
   */
  dueAt?: string | null;
  returnMethod?: AdvanceReturnMethod | undefined;
  /** The periodic method's first statement (a calendar date). */
  firstStatementDate?: string | null;
  /** The finance officer who raised it on the member's behalf. */
  raisedBy?: string | null;
  /** Covered by the member's submitted expense reports. */
  accounted: MonetaryAmount;
  returned: MonetaryAmount;
  outstanding: MonetaryAmount;
  overdue: boolean;
}

/** `GET /finance/reports/advances`: every advance not yet fully accounted for. */
export interface AdvancesReport {
  advances: AdvanceSummary[];
  outstanding: MonetaryAmount;
  overdueOutstanding: MonetaryAmount;
}

export interface AdvanceReportLink {
  id: string;
  reportNumber: string;
  title: string;
  status: ExpenseReportStatus;
  totalAmount: MonetaryAmount;
  /** How much of the report the advance covers; null until submitted. */
  advanceApplied?: MonetaryAmount | null;
  submittedAt?: string | null;
}

export interface AdvanceReturn {
  id: string;
  amount: MonetaryAmount;
  returnedAt: string;
  paymentMethod?: string | null;
  reference?: string | null;
  notes?: string | null;
  recordedBy?: string | null;
  qbExportedAt?: string | null;
  createdAt: string;
}

/** One quarterly statement under the periodic method. */
export interface AdvanceStatement {
  /** Calendar dates (YYYY-MM-DD) on the department's calendar. */
  statementDate: string;
  dueDate: string;
  /** What it listed and when it was emailed; null until it has been. */
  outstanding?: MonetaryAmount | null;
  emailedAt?: string | null;
  upcoming: boolean;
}

export interface AdvanceDetail extends AdvanceSummary {
  raisedByName?: string | null;
  statements?: AdvanceStatement[] | undefined;
  reports: AdvanceReportLink[];
  returns: AdvanceReturn[];
}

/** `GET /finance/advances/holders`: a member an advance can be raised for. */
export interface AdvanceHolder {
  id: string;
  name: string;
  /** The name of record the check is made out to. */
  legalName: string;
}

/** `POST /finance/advances/{id}/returns`. */
export interface AdvanceReturnPayload {
  amount: string;
  returnedAt?: string | undefined;
  paymentMethod?: string | undefined;
  reference?: string | undefined;
  notes?: string | undefined;
}

export interface ExportLog {
  id: string;
  organizationId: string;
  exportType: string;
  dateRangeStart: string;
  dateRangeEnd: string;
  recordCount: number;
  fileFormat: string;
  exportedBy: string;
  exportedByName?: string | null;
  exportedAt: string;
  /** `pending`, `successful`, `partial` (some rows delivered) or `failed`. */
  status: string;
  errorMessage?: string | null;
  completedAt?: string | null;
  /** When the Treasurer confirmed the file was imported into QuickBooks. */
  importedAt?: string | null;
  importedBy?: string | null;
  importedByName?: string | null;
}

export interface FinanceDashboard {
  budgetHealth: BudgetSummary;
  pendingApprovalsCount: number;
  pendingPurchaseRequests: number;
  pendingExpenseReports: number;
  pendingCheckRequests: number;
  pendingReimbursementRequests: number;
  duesCollectionRate: number;
}

// =============================================================================
// Board reports
// =============================================================================

/** One budget line, through the report's date. */
export interface BudgetVsActualRow {
  budgetId: string;
  categoryName: string;
  stationName?: string | null;
  originalBudget: MonetaryAmount;
  /** Confirmed amendments that had taken effect by the report's date. */
  amendments: MonetaryAmount;
  budget: MonetaryAmount;
  /** Payments dated through the report's date. */
  spent: MonetaryAmount;
  /** Open commitments; reported only for a report run through today. */
  committed?: MonetaryAmount | null;
  remaining: MonetaryAmount;
  percentUsed?: number | null;
  /** Today's report only: the line's running total. */
  runningSpent?: MonetaryAmount | null;
  runningSpentDiffers: boolean;
}

export interface BudgetVsActualTotals {
  originalBudget: MonetaryAmount;
  amendments: MonetaryAmount;
  budget: MonetaryAmount;
  spent: MonetaryAmount;
  committed?: MonetaryAmount | null;
  remaining: MonetaryAmount;
}

export interface BudgetVsActualReport {
  fiscalYearId: string;
  fiscalYearName: string;
  /** `YYYY-MM-DD`, the department's calendar. */
  asOf: string;
  includesCommitted: boolean;
  rows: BudgetVsActualRow[];
  totals: BudgetVsActualTotals;
}

export interface AmendmentLogRow {
  amendmentId: string;
  budgetId: string;
  categoryName: string;
  stationName?: string | null;
  amount: MonetaryAmount;
  isReversal: boolean;
  reason: string;
  approvedBy: string;
  /** `YYYY-MM-DD`. */
  approvedOn: string;
  enteredByName?: string | null;
  enteredAt: string;
  status: string;
  decidedByName?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

export interface AmendmentLogReport {
  fiscalYearId: string;
  fiscalYearName: string;
  rows: AmendmentLogRow[];
  /** Net of the confirmed rows. */
  confirmedNet: MonetaryAmount;
}

export const PaymentKind = {
  PURCHASE_REQUEST: 'purchase_request',
  CHECK_REQUEST: 'check_request',
  CHECK_VOID: 'check_void',
  EXPENSE_REPORT: 'expense_report',
  CASH_ADVANCE: 'cash_advance',
  ADVANCE_RETURN: 'advance_return',
} as const;
export type PaymentKind = (typeof PaymentKind)[keyof typeof PaymentKind];

export interface PaymentsRegisterRow {
  /** `YYYY-MM-DD`, the department's calendar day the money moved. */
  paidOn: string;
  kind: PaymentKind;
  entityId: string;
  number: string;
  payee: string;
  description: string;
  budgetLine?: string | null;
  checkNumber?: string | null;
  /**
   * A void, and cash returned against an advance, are negative. A report
   * accounting for an advance shows only what was paid beyond it.
   */
  amount: MonetaryAmount;
}

export interface PaymentsRegisterReport {
  start: string;
  end: string;
  rows: PaymentsRegisterRow[];
  total: MonetaryAmount;
}

/** An expense line reimbursed outside the accountable plan (claimed after the deadline). */
export interface LateSubstantiationRow {
  /** `YYYY-MM-DD`, the department's calendar day the report was paid. */
  paidOn: string;
  reportId: string;
  reportNumber: string;
  memberName: string;
  description: string;
  budgetLine?: string | null;
  /** `YYYY-MM-DD`. */
  incurredOn: string;
  /** `YYYY-MM-DD`; null for a report submitted before submission was recorded. */
  submittedOn?: string | null;
  daysToSubmit?: number | null;
  amount: MonetaryAmount;
  acknowledgedByName?: string | null;
}

export interface LateSubstantiationReport {
  start: string;
  end: string;
  rows: LateSubstantiationRow[];
  total: MonetaryAmount;
}

/** One member's reimbursements in a period, from the payments register. */
export interface ExpenseSummaryMemberRow {
  memberId: string;
  memberName: string;
  reportCount: number;
  /** Reimbursement checks to the member voided in the period. */
  voidedChecks: number;
  amount: MonetaryAmount;
}

export interface ExpenseSummaryByMemberReport {
  start: string;
  end: string;
  rows: ExpenseSummaryMemberRow[];
  total: MonetaryAmount;
}

/** A member with dues overdue today, by the dues screen's own rule. */
export interface DuesDelinquencyRow {
  memberId: string;
  memberName: string;
  overdueRecords: number;
  /** Amount due (late fees included) less what was paid. */
  amountOverdue: MonetaryAmount;
  lateFees: MonetaryAmount;
  /** `YYYY-MM-DD`, when the oldest overdue record fell due. */
  oldestDue: string;
  daysOverdue: number;
}

export interface DuesDelinquencyReport {
  start: string;
  end: string;
  /** `YYYY-MM-DD`: delinquency is as of the day the report was run. */
  asOf: string;
  expected: MonetaryAmount;
  collected: MonetaryAmount;
  waived: MonetaryAmount;
  outstanding: MonetaryAmount;
  membersOverdue: number;
  rows: DuesDelinquencyRow[];
  totalOverdue: MonetaryAmount;
}

export interface VendorPurchasesRow {
  /** Null: requests with no vendor named. */
  vendor?: string | null;
  orders: number;
  /** Approved, ordered and received, at their estimate. */
  open: MonetaryAmount;
  /** Paid (or reimbursed to the member who bought it), at what was paid. */
  paid: MonetaryAmount;
  total: MonetaryAmount;
}

export interface PurchasesByVendorReport {
  fiscalYearId: string;
  fiscalYearName: string;
  rows: VendorPurchasesRow[];
  totalOpen: MonetaryAmount;
  totalPaid: MonetaryAmount;
  total: MonetaryAmount;
}

/** The restricted fund a payment is charged to (a fundraising campaign marked restricted). */
export interface FundFields {
  fundCampaignId?: string | null;
  /** Detail responses only. */
  fundName?: string | null;
  /** How far it would take its fund past what it has left, until approved; null when it fits (detail responses). */
  fundShortfall?: MonetaryAmount | null;
  /** Whether there is a shortfall, for every viewer; the amount is sent only to a viewer of the fund's figures. */
  fundOverspent?: boolean;
}

/** `GET /finance/funds`: an active restricted fund a payment may be charged to. */
export interface FundOption {
  campaignId: string;
  name: string;
  purpose?: string | null;
  /** Null for a viewer who may not read the fund's figures; the form asks `fundService.isShort` instead. */
  available: MonetaryAmount | null;
}

/** A grant budget line a payment may be charged to (`GET /finance/grant-lines`): its name only. */
export interface GrantChargeLineOption {
  id: string;
  name: string;
  /** The line's budget category, e.g. `equipment`. */
  category: string;
}

/** An open grant and its lines, for the "Paid from grant" picker. No amounts: a requester holds no grant permission. */
export interface GrantChargeOption {
  grantId: string;
  grantTitle: string;
  lines: GrantChargeLineOption[];
}

/**
 * A grant line's posting settings (`GET /finance/grant-accounts`), for the
 * Grant accounts section of QuickBooks settings. No amounts: a treasurer may
 * hold no fundraising permission.
 */
export interface GrantAccountsLine {
  id: string;
  name: string;
  /** The line's budget category, e.g. `equipment`. */
  category: string;
  qbAccountName: string | null;
  qbOffsetAccountName: string | null;
  functionalClass: FunctionalClass | null;
}

/** A grant whose payments the export may carry, and its lines. */
export interface GrantAccountsGrant {
  grantId: string;
  grantTitle: string;
  status: string;
  lines: GrantAccountsLine[];
}

/** `PUT /finance/grant-lines/{id}/posting`: an omitted key is left alone, null clears it. */
export interface GrantLinePostingPayload {
  qbAccountName?: string | null;
  qbOffsetAccountName?: string | null;
  functionalClass?: FunctionalClass | null;
}

/**
 * The department budget line named to cover what a short grant line cannot.
 * The portions come back only to viewers who may see grant figures.
 */
export interface GrantCoverFields {
  coverBudgetId?: string | null | undefined;
  /** Detail responses only. */
  coverBudgetName?: string | null;
  grantPortion?: MonetaryAmount | null;
  coverPortion?: MonetaryAmount | null;
  /** The cover line owner's decision; detail responses only. */
  coverApproval?: CoverApproval | null;
  /**
   * Detail responses: true when the viewer reads the request only as its
   * cover line's owner, so every amount and the receipt are withheld.
   */
  amountsWithheld?: boolean;
}

/** The cover line owner's decision (`GET /finance/cover-approvals/pending`, and on a request's detail). */
export interface CoverApproval {
  id: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  entityType: ApprovalEntityType;
  entityId: string;
  coverBudgetId: string;
  actedBy?: string | null;
  actedAt?: string | null;
  reason?: string | null;
  overridden: boolean;
  /**
   * What the owner is asked to fund; the pending list only. The document's
   * own amount only for a viewer who may read grant figures (otherwise null:
   * it less the cover share their line later shows is what the grant had
   * left), never the grant/cover split.
   */
  entityTitle?: string | null;
  entityNumber?: string | null;
  entityAmount?: MonetaryAmount | null;
  requesterName?: string | null;
}

/** A department budget line a short grant line may be covered from (`GET /finance/cover-lines`). */
export interface CoverLineOption {
  id: string;
  name: string;
  categoryName: string;
}

/** The grant budget line a payment is charged to; mutually exclusive with a budget line and a restricted fund. */
export interface GrantFields {
  grantBudgetItemId?: string | null | undefined;
  /** Detail responses only. */
  grantTitle?: string | null;
  grantLineName?: string | null;
}

/** One restricted fund's balance today (`GET /finance/reports/fund-balances`). */
export interface FundBalance {
  campaignId: string;
  name: string;
  purpose?: string | null;
  /** False once the campaign is deleted; its charges still count. */
  active: boolean;
  received: MonetaryAmount;
  spent: MonetaryAmount;
  committed: MonetaryAmount;
  /** Submitted and not yet decided; not subtracted from available. */
  awaitingApproval: MonetaryAmount;
  available: MonetaryAmount;
}

/** `GET/PUT /finance/settings/screening-costs`: the budget category medical screening costs are charged to. */
export interface ScreeningCostSettings {
  /** Null until one is chosen, or once the chosen one has been deleted. */
  budgetCategoryId: string | null;
  budgetCategoryName: string | null;
}

export interface ScreeningCostMonth {
  /** "YYYY-MM": the month the clinic is expected to bill. */
  month: string;
  /** The bill falls after the fiscal year ends. */
  afterYearEnd: boolean;
  bookedCount: number;
  bookedAmount: MonetaryAmount;
  dueCount: number;
  dueAmount: MonetaryAmount;
  total: MonetaryAmount;
}

export interface ScreeningCostRequirement {
  requirementId: string;
  name: string;
  billingCadence: string;
  visits: number;
  amount: MonetaryAmount;
}

/**
 * `GET /finance/reports/screening-costs`: what medical screenings will cost
 * from today to the year's end. Totals only; no member reaches finance
 * (owner decision 2026-12-16).
 */
export interface ScreeningCostForecastReport {
  fiscalYearId: string;
  fiscalYearName: string;
  windowStart: string;
  windowEnd: string;
  budgetCategoryId: string | null;
  budgetCategoryName: string | null;
  /** The chosen category's budget lines this year; null when none is chosen. */
  budgeted: MonetaryAmount | null;
  bookedTotal: MonetaryAmount;
  dueTotal: MonetaryAmount;
  /** Bills paid within the year: the figure the budget is set beside. */
  total: MonetaryAmount;
  /**
   * Bills that fall after the year ends: listed in `months`, but paid from
   * (and counted in) the next year's report.
   */
  afterYearEndTotal: MonetaryAmount;
  /** Expected visits nothing prices. */
  unpricedVisits: number;
  months: ScreeningCostMonth[];
  requirements: ScreeningCostRequirement[];
}

/**
 * One screening visit as finance sees it: who, when and what it cost. Never
 * the kind of screening or its result (owner decision 2026-12-18).
 */
export interface ScreeningVisitCharge {
  id: string;
  memberId: string | null;
  memberName: string;
  visitDate: string;
  /** Null while nothing prices the visit. */
  cost: MonetaryAmount | null;
  paidBy: 'department' | 'member';
  invoiceId: string | null;
}

export const SCREENING_INVOICE_STATUS = {
  OPEN: 'open',
  PAID: 'paid',
} as const;
export type ScreeningInvoiceStatus = (typeof SCREENING_INVOICE_STATUS)[keyof typeof SCREENING_INVOICE_STATUS];

export interface ScreeningInvoice {
  id: string;
  vendorName: string;
  invoiceNumber: string | null;
  invoiceDate: string;
  /** What the clinic billed. */
  amount: MonetaryAmount;
  status: ScreeningInvoiceStatus;
  paidOn: string | null;
  visitCount: number;
  /** The covered visits' costs summed. */
  matchedTotal: MonetaryAmount;
  /** amount - matchedTotal. */
  difference: MonetaryAmount;
  /** Covered visits with no cost yet, so the difference is not final. */
  unpricedVisits: number;
  createdAt: string | null;
}

export interface ScreeningInvoiceDetail extends ScreeningInvoice {
  /** Only in the detail, whose read the server audits. */
  notes: string | null;
  visits: ScreeningVisitCharge[];
}

export interface ScreeningInvoicePayload {
  vendorName: string;
  invoiceNumber?: string | null | undefined;
  invoiceDate: string;
  amount: string;
  notes?: string | null | undefined;
}

export interface ScreeningInvoiceUpdatePayload extends Partial<ScreeningInvoicePayload> {
  status?: ScreeningInvoiceStatus | undefined;
  paidOn?: string | null | undefined;
}

export interface FundBalancesReport {
  funds: FundBalance[];
  received: MonetaryAmount;
  spent: MonetaryAmount;
  committed: MonetaryAmount;
  awaitingApproval: MonetaryAmount;
  available: MonetaryAmount;
}

/** One payment's own class, and the one it takes once its category's applies (detail responses). */
export interface FunctionalClassFields {
  functionalClass?: FunctionalClass | null;
  effectiveFunctionalClass?: FunctionalClass | null;
}

export interface FunctionalExpenseCategory {
  /** Null: payments with no budget line. */
  categoryId?: string | null;
  categoryName?: string | null;
  amount: MonetaryAmount;
}

export interface FunctionalExpenseClass {
  /** Null is unclassified. */
  functionalClass: FunctionalClass | null;
  categories: FunctionalExpenseCategory[];
  total: MonetaryAmount;
}

export interface FunctionalExpensesReport {
  start: string;
  end: string;
  classes: FunctionalExpenseClass[];
  total: MonetaryAmount;
}

/**
 * `GET`/`PUT /finance/settings/budget-request-reminders`: the days before a
 * draft year's request deadline that line owners who still owe a request are
 * reminded on, and whether a bell entry goes with each email. 7 and 1, no
 * bell entries, until the department chooses (`isDefault`).
 */
export interface BudgetRequestReminderSettings {
  /** Most distant first; empty when the department turned the reminder off. */
  offsetsDays: number[];
  bellNotices: boolean;
  isDefault: boolean;
}

// ============================================
// QuickBooks Online connection
// ============================================

export const QuickBooksConnectionStatus = {
  DISCONNECTED: 'disconnected',
  CONNECTED: 'connected',
  RECONNECT_REQUIRED: 'reconnect_required',
} as const;
export type QuickBooksConnectionStatus = (typeof QuickBooksConnectionStatus)[keyof typeof QuickBooksConnectionStatus];

export const QuickBooksPostingStatus = {
  QUEUED: 'queued',
  RETRYING: 'retrying',
  POSTED: 'posted',
  FAILED: 'failed',
  SUPERSEDED: 'superseded',
} as const;
export type QuickBooksPostingStatus = (typeof QuickBooksPostingStatus)[keyof typeof QuickBooksPostingStatus];

/** How each posting status reads to a Treasurer. */
export const QUICKBOOKS_POSTING_STATUS_LABELS: Record<QuickBooksPostingStatus, string> = {
  [QuickBooksPostingStatus.QUEUED]: 'Waiting to post',
  [QuickBooksPostingStatus.RETRYING]: 'Retrying',
  [QuickBooksPostingStatus.POSTED]: 'Accepted by QuickBooks',
  [QuickBooksPostingStatus.FAILED]: 'Refused by QuickBooks',
  [QuickBooksPostingStatus.SUPERSEDED]: 'Sent in a CSV file',
};

/** The payments a connection posts, as `quickbooks_postings.payment_type`. */
export const QuickBooksPaymentType = {
  PURCHASE_REQUEST: 'purchase_request',
  CHECK_REQUEST: 'check_request',
  EXPENSE_REPORT: 'expense_report',
} as const;
export type QuickBooksPaymentType = (typeof QuickBooksPaymentType)[keyof typeof QuickBooksPaymentType];

export interface QuickBooksPostingCounts {
  queued: number;
  retrying: number;
  posted: number;
  failed: number;
  superseded: number;
}

/** `GET /finance/quickbooks/connection`. */
export interface QuickBooksConnection {
  /** False while the server has no Intuit app (QBO_CLIENT_ID etc. blank). */
  configured: boolean;
  environment?: 'sandbox' | 'production' | null;
  status: QuickBooksConnectionStatus;
  connectedEnvironment?: string | null;
  environmentMismatch: boolean;
  realmId?: string | null;
  connectedAt?: string | null;
  connectedByName?: string | null;
  postFrom?: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  counts: QuickBooksPostingCounts;
}

export interface QuickBooksPosting {
  id: string;
  paymentType: QuickBooksPaymentType;
  paymentId: string;
  documentNumber: string;
  status: QuickBooksPostingStatus;
  vendorName?: string | null;
  amount?: number | string | null;
  qbPurchaseId?: string | null;
  attempts: number;
  nextAttemptAt?: string | null;
  lastError?: string | null;
  postedAt?: string | null;
  createdAt: string;
}

export interface QuickBooksSyncResult {
  queued: number;
  posted: number;
  failed: number;
  retrying: number;
  skipped?: string | null;
}

// =============================================================================
// Reimbursement requests
// =============================================================================
// Mirrors backend/app/schemas/reimbursement_request.py, which serializes
// camelCase. Gate names and modes are stored snake_case values, as the API
// returns them.

export const ReimbursementRequestStatus = {
  DRAFT: 'draft',
  PENDING_APPROVAL: 'pending_approval',
  APPROVED: 'approved',
  DENIED: 'denied',
  CANCELLED: 'cancelled',
  /** Every payout stage is paid. */
  PAID: 'paid',
  /** No completion claim was sent by the deadline; its hold is released. */
  EXPIRED: 'expired',
  /** The member left during the service commitment; unpaid stages are dropped. */
  MEMBER_LEFT: 'member_left',
} as const;
export type ReimbursementRequestStatus = (typeof ReimbursementRequestStatus)[keyof typeof ReimbursementRequestStatus];

export const REIMBURSEMENT_REQUEST_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300',
  pending_approval: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  approved: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  cancelled: 'bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
  paid: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  expired: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
  member_left: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
};

export const REIMBURSEMENT_REQUEST_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending_approval: 'Pending approval',
  approved: 'Approved',
  denied: 'Denied',
  cancelled: 'Cancelled',
  paid: 'Paid',
  expired: 'Lapsed',
  member_left: 'Closed: member left',
};

export const ReimbursementGateMode = {
  BLOCK: 'block',
  WARN: 'warn',
} as const;
export type ReimbursementGateMode = (typeof ReimbursementGateMode)[keyof typeof ReimbursementGateMode];

/** The membership statuses a gate may admit (`GATEABLE_STATUSES`). */
export const REIMBURSEMENT_GATEABLE_STATUSES: { value: string; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'probationary', label: 'Probationary' },
  { value: 'leave', label: 'On leave' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'suspended', label: 'Suspended' },
];

export interface ReimbursementCostLineDefinition {
  label: string;
  required: boolean;
}

export interface ReimbursementDocumentDefinition {
  label: string;
  required: boolean;
  /** Asked for only when the member picks a vendor off the preferred list. */
  nonPreferredOnly: boolean;
}

export const ReimbursementCompletionKind = {
  YES_NO: 'yes_no',
  NUMBER: 'number',
  DATE: 'date',
} as const;
export type ReimbursementCompletionKind =
  (typeof ReimbursementCompletionKind)[keyof typeof ReimbursementCompletionKind];

export const REIMBURSEMENT_COMPLETION_KIND_LABELS: Record<ReimbursementCompletionKind, string> = {
  yes_no: 'Yes or no',
  number: 'Number',
  date: 'Date',
};

/** A question asked when the member claims the course is done. */
export interface ReimbursementCompletionQuestionDefinition {
  label: string;
  kind: ReimbursementCompletionKind;
  required: boolean;
  /** A file must be attached under this question's label before the claim is sent. */
  proofRequired: boolean;
}

/** As a type stores it: snake_case. */
export interface ReimbursementStoredCompletionQuestion {
  label: string;
  kind: ReimbursementCompletionKind;
  required?: boolean;
  proof_required?: boolean;
}

export const ReimbursementPayoutAfter = {
  APPROVAL: 'approval',
  COMPLETION: 'completion',
} as const;
export type ReimbursementPayoutAfter = (typeof ReimbursementPayoutAfter)[keyof typeof ReimbursementPayoutAfter];

export const REIMBURSEMENT_PAYOUT_AFTER_LABELS: Record<ReimbursementPayoutAfter, string> = {
  approval: 'Once approved',
  completion: 'Once completion is verified',
};

export const ReimbursementPayoutPayee = {
  MEMBER: 'member',
  VENDOR: 'vendor',
  EITHER: 'either',
} as const;
export type ReimbursementPayoutPayee = (typeof ReimbursementPayoutPayee)[keyof typeof ReimbursementPayoutPayee];

export const REIMBURSEMENT_PAYOUT_PAYEE_LABELS: Record<ReimbursementPayoutPayee, string> = {
  member: 'The member',
  vendor: 'The vendor',
  either: 'Member or vendor',
};

/** A stage of a type's payout plan: a share of the total, in percent. */
export interface ReimbursementPayoutStageDefinition {
  label: string;
  share: string;
  after: ReimbursementPayoutAfter;
  payee: ReimbursementPayoutPayee;
}

/** Where a request's payout stage stands (`reimbursement_request_payouts.stage_state`). */
export const ReimbursementPayoutState = {
  PAID: 'paid',
  IN_PROGRESS: 'in_progress',
  READY: 'ready',
  AWAITING_COMPLETION: 'awaiting_completion',
  AWAITING_BUDGET: 'awaiting_budget',
  CLOSED: 'closed',
} as const;
export type ReimbursementPayoutState = (typeof ReimbursementPayoutState)[keyof typeof ReimbursementPayoutState];

export const REIMBURSEMENT_PAYOUT_STATE_LABELS: Record<ReimbursementPayoutState, string> = {
  paid: 'Paid',
  in_progress: 'Being paid',
  ready: 'Ready to pay',
  awaiting_completion: 'Waits for the verified completion claim',
  awaiting_budget: 'Waits for its fiscal year to start',
  closed: 'Not payable',
};

/** One payout stage of an approved request. */
export interface ReimbursementPayoutStage {
  position: number;
  label: string;
  amount: number | string;
  after: ReimbursementPayoutAfter;
  payee: ReimbursementPayoutPayee;
  paidAt?: string | null;
  state: ReimbursementPayoutState;
  paymentKind?: 'expense_report' | 'check_request' | null;
  paymentId?: string | null;
  paymentNumber?: string | null;
  paymentStatus?: string | null;
  canPayMember: boolean;
  canPayVendor: boolean;
}

/** The draft report or check just raised for a stage. */
export interface ReimbursementPayoutPayment {
  kind: 'expense_report' | 'check_request';
  id: string;
  number: string;
}

/** One answer as a claim stores it: `yes`/`no`, a number or an ISO date, as text. */
export interface ReimbursementCompletionAnswer {
  label: string;
  kind: ReimbursementCompletionKind;
  value: string | null;
}

export const ReimbursementCompletionState = {
  CLAIMED: 'claimed',
  VERIFIED: 'verified',
} as const;
export type ReimbursementCompletionState =
  (typeof ReimbursementCompletionState)[keyof typeof ReimbursementCompletionState];

export interface ReimbursementGate<T> {
  value: T;
  mode: ReimbursementGateMode;
}

/** As a type stores them: snake_case names, absent when off. */
export interface ReimbursementStoredGates {
  allowed_statuses?: ReimbursementGate<string[]>;
  min_membership_months?: ReimbursementGate<number>;
  max_per_request?: ReimbursementGate<string>;
  max_per_member_per_year?: ReimbursementGate<string>;
  max_requests_per_year?: ReimbursementGate<number>;
}

/** As a type is saved: camelCase names, null turns a gate off. */
export interface ReimbursementGatesPayload {
  allowedStatuses?: ReimbursementGate<string[]> | null;
  minMembershipMonths?: ReimbursementGate<number> | null;
  maxPerRequest?: ReimbursementGate<string> | null;
  maxPerMemberPerYear?: ReimbursementGate<string> | null;
  maxRequestsPerYear?: ReimbursementGate<number> | null;
}

/** Where a service commitment's months count from. */
export type ReimbursementCommitmentStart = 'last_payout' | 'course_end' | 'certification';

/**
 * What a member who leaves during the months repays of what was paid: all
 * of it, the share for the whole months left, or the percent of the tier
 * they left in. Leaving before the months start repays everything paid.
 */
export type ReimbursementRepaymentRule = 'full' | 'prorated' | 'tiers';

/** Leaving before the end of month `through_month` repays `percent`. */
export interface ReimbursementStoredRepaymentTier {
  through_month: number;
  percent: number | string;
}

export interface ReimbursementRepaymentTierPayload {
  throughMonth: number;
  percent: string;
}

/** A type's service commitment as stored (snake_case), and as a request keeps it. */
export interface ReimbursementStoredCommitment {
  months: number;
  starts_from: ReimbursementCommitmentStart;
  /** The date question whose answer starts it; with `certification` only. */
  start_question?: string | null;
  /** The words the member agrees to. */
  text: string;
  /** Absent on terms agreed before repayment rules existed: read as `full`. */
  repayment?: ReimbursementRepaymentRule;
  tiers?: ReimbursementStoredRepaymentTier[] | null;
}

/** A service commitment as a type is saved. */
export interface ReimbursementCommitmentPayload {
  months: number;
  startsFrom: ReimbursementCommitmentStart;
  startQuestion?: string | null;
  text: string;
  repayment: ReimbursementRepaymentRule;
  tiers: ReimbursementRepaymentTierPayload[] | null;
}

/** A line of what a member who left has settled. */
export interface ReimbursementRepayment {
  id: string;
  /** `repaid`: money back; `waived`: the rest written off, with a reason. */
  kind: 'repaid' | 'waived';
  amount: MonetaryAmount;
  receivedOn?: string | null;
  method?: string | null;
  reference?: string | null;
  note?: string | null;
  recordedBy?: string | null;
  createdAt: string;
}

/** `POST /finance/reimbursement-requests/{id}/repayments`. */
export interface ReimbursementRepaymentPayload {
  kind: 'repaid' | 'waived';
  amount?: string | undefined;
  receivedOn?: string | undefined;
  method?: string | undefined;
  reference?: string | undefined;
  note?: string | undefined;
  /** What the page showed as owed; a different figure now is refused. */
  expectedOutstanding: string;
}

export interface ReimbursementRequestTypeRecord {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  budgetCategoryId?: string | null;
  budgetCategoryName?: string | null;
  approvalChainId?: string | null;
  approvalChainName?: string | null;
  /** Stored snake_case: `{label, required}`. */
  costLines: { label: string; required?: boolean }[];
  preferredVendors: string[];
  /** Stored snake_case: `{label, required, non_preferred_only}`. */
  documents: { label: string; required?: boolean; non_preferred_only?: boolean }[];
  gates: ReimbursementStoredGates;
  completionQuestions: ReimbursementStoredCompletionQuestion[];
  payoutStages: ReimbursementPayoutStageDefinition[];
  /** Days after the course end date to send the completion claim; null never lapses. */
  completionWindowDays?: number | null;
  /** Null: the type asks for no service commitment. */
  serviceCommitment?: ReimbursementStoredCommitment | null;
  /** The training course approval puts the member on, as a scheduled record; null starts none. */
  trainingCourseId?: string | null;
  trainingCourseName?: string | null;
  /** Requests filed under it; reported to `finance.manage` only. */
  requestCount: number;
  createdAt: string;
  updatedAt: string;
}

/** A training course a request type can start, as the dialog lists it. */
export interface ReimbursementTrainingCourseOption {
  id: string;
  name: string;
}

/** `POST`/`PUT /finance/reimbursement-types`. A null clears a field. */
export interface ReimbursementTypePayload {
  name?: string;
  description?: string | null;
  isActive?: boolean;
  budgetCategoryId?: string | null;
  approvalChainId?: string | null;
  costLines?: ReimbursementCostLineDefinition[];
  preferredVendors?: string[];
  documents?: ReimbursementDocumentDefinition[];
  gates?: ReimbursementGatesPayload | null;
  completionQuestions?: ReimbursementCompletionQuestionDefinition[];
  payoutStages?: ReimbursementPayoutStageDefinition[];
  completionWindowDays?: number | null;
  serviceCommitment?: ReimbursementCommitmentPayload | null;
  trainingCourseId?: string | null;
}

export interface ReimbursementCostLine {
  label: string;
  amount: MonetaryAmount;
}

export interface ReimbursementGateResult {
  gate: string;
  mode: ReimbursementGateMode;
  message: string;
}

export interface ReimbursementAttachment {
  id: string;
  label?: string | null;
  /** Proof for the completion claim, added after approval. */
  forCompletion: boolean;
  documentId: string;
  fileName?: string | null;
  fileUrl: string;
  uploadedBy?: string | null;
  createdAt: string;
  /** Whether the viewer may take it off the request now. */
  canRemove: boolean;
}

export interface MemberYearRequest {
  id: string;
  requestNumber: string;
  requestTypeName?: string | null;
  title: string;
  totalAmount: MonetaryAmount;
  status: ReimbursementRequestStatus;
  submittedAt?: string | null;
}

export type ReimbursementBudgetHold = 'held' | 'planned';

export interface ReimbursementRequestRecord {
  id: string;
  organizationId: string;
  requestNumber: string;
  requestTypeId: string;
  requestTypeName?: string | null;
  fiscalYearId: string;
  fiscalYearName?: string | null;
  requestedBy: string;
  requesterName?: string | null;
  title: string;
  description?: string | null;
  vendor?: string | null;
  vendorIsPreferred: boolean;
  startDate?: string | null;
  endDate?: string | null;
  costLines: ReimbursementCostLine[];
  totalAmount: MonetaryAmount;
  /** The budget line it comes out of. */
  budgetId?: string | null;
  /** That line's picker label (detail responses only). */
  budgetName?: string | null;
  /**
   * `held` once the total is held on the line; `planned` while an approved
   * request waits for its draft year to start; null otherwise.
   */
  budgetHold?: ReimbursementBudgetHold | null;
  /** What the line still holds for a held request: the total less the stages paid. */
  budgetAmountHeld?: number | string | null;
  budgetHeldAt?: string | null;
  status: ReimbursementRequestStatus;
  /** Warn gates the request failed when it was submitted. */
  gateWarnings: ReimbursementGateResult[];
  submittedAt?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  firstApprovedBy?: string | null;
  firstApprovedAt?: string | null;
  denialReason?: string | null;
  /** `claimed` while finance checks the claim, `verified` once it has; null before a claim or after one is sent back. */
  completionState?: ReimbursementCompletionState | null;
  completionAnswers: ReimbursementCompletionAnswer[];
  completionClaimedAt?: string | null;
  /** Who sent the claim: the member, or a finance manager for them. */
  completionClaimedBy?: string | null;
  /** Which claim this is; a verify or send-back names the one read. */
  completionClaimNumber: number;
  completionVerifiedAt?: string | null;
  completionVerifiedBy?: string | null;
  /** Why the last claim was sent back. */
  completionReturnReason?: string | null;
  /** The last day (YYYY-MM-DD) to send the completion claim; null when it never lapses. */
  completionDueOn?: string | null;
  completionDueExtendedAt?: string | null;
  completionDueExtensionReason?: string | null;
  /** When it lapsed for want of a claim. */
  expiredAt?: string | null;
  /** The service commitment the member agreed to at submission; null when none. */
  commitment?: ReimbursementStoredCommitment | null;
  commitmentAcceptedAt?: string | null;
  /** When the commitment's months began and end (YYYY-MM-DD); null until the event they count from. */
  commitmentStartsOn?: string | null;
  commitmentEndsOn?: string | null;
  /** A draft's type commitment as it stands, to agree to on submitting. */
  serviceCommitment?: ReimbursementStoredCommitment | null;
  /** The day the member left during the commitment (YYYY-MM-DD). */
  memberLeftOn?: string | null;
  /** What they owed back when they left; null when nothing was owed. */
  repaymentDue?: MonetaryAmount | null;
  /** When repayments and a waiver covered it all. */
  repaymentSettledAt?: string | null;
  /** The scheduled training record approval started; null before, or with no course. */
  trainingRecordId?: string | null;
  createdAt: string;
  updatedAt: string;
  // Detail responses only.
  /** That record's course, or before a decision the course approval will start. */
  trainingCourseName?: string | null;
  /** What is still owed back; null when nothing was ever owed. */
  repaymentOutstanding?: MonetaryAmount | null;
  repayments?: ReimbursementRepayment[];
  /** Whether the viewer may record a repayment or waive the rest. */
  canRecordRepayment?: boolean;
  attachments: ReimbursementAttachment[];
  /** A draft's required documents not yet attached. */
  missingDocuments: string[];
  /** A draft's costs its type no longer lists; submitting refuses them. */
  retiredCostLines: string[];
  /** A draft's required costs with no amount; submitting refuses them. */
  missingCostLines: string[];
  /** A draft's gates as they stand now. */
  gateResults: ReimbursementGateResult[];
  otherRequestsThisYear: MemberYearRequest[];
  approvalSteps: ApprovalStepRecord[];
  awaitingSecondApproval: boolean;
  /** Detail responses: why approving would refuse the viewer on separation of duties, or null. */
  approveRefusal?: string | null;
  /** The type's questions as they stand, for the claim form. */
  completionQuestions: ReimbursementStoredCompletionQuestion[];
  /** Questions that need proof and have no file yet. */
  missingProof: string[];
  canClaim: boolean;
  /** Approved, no claim sent, and the claim's deadline has passed: no claim
   * is taken while the request waits to lapse. */
  completionPastDue: boolean;
  canVerify: boolean;
  /** Whether the viewer may move the claim's deadline later. */
  canExtendDeadline: boolean;
  payouts: ReimbursementPayoutStage[];
  /** Whether the viewer may attach a file now. */
  canAttach: boolean;
  canEdit: boolean;
  canSubmit: boolean;
  canCancel: boolean;
}

/** `POST /finance/reimbursement-requests`. */
export interface ReimbursementRequestCreatePayload {
  requestTypeId: string;
  fiscalYearId: string;
  title: string;
  description?: string | undefined;
  vendor?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  budgetId?: string | undefined;
  costLines: { label: string; amount: string }[];
}

/** `PUT /finance/reimbursement-requests/{id}`: an omitted key is left alone, null clears (pitfall #1). */
export interface ReimbursementRequestUpdatePayload {
  fiscalYearId?: string;
  title?: string;
  description?: string | null;
  vendor?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  budgetId?: string | null;
  costLines?: { label: string; amount: string }[];
}
