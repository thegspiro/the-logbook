/**
 * Grants & Fundraising Module Types
 *
 * TypeScript interfaces and types for the Grants & Fundraising module.
 */

import type { FunctionalClass } from '@/modules/finance/types';

// =============================================================================
// Enumerations (as const pattern)
// =============================================================================

export const ApplicationStatus = {
  RESEARCHING: 'researching',
  PREPARING: 'preparing',
  INTERNAL_REVIEW: 'internal_review',
  SUBMITTED: 'submitted',
  UNDER_REVIEW: 'under_review',
  AWARDED: 'awarded',
  DENIED: 'denied',
  ACTIVE: 'active',
  REPORTING: 'reporting',
  CLOSED: 'closed',
} as const;
export type ApplicationStatus = (typeof ApplicationStatus)[keyof typeof ApplicationStatus];

/**
 * Named sets of statuses the grants dashboard counts (GF-27a). Which statuses
 * belong to each is defined once, on the backend (`APPLICATION_STATUS_GROUPS`);
 * the list endpoint's `status_group` filter applies it, so a dashboard card
 * opens exactly the set it counted.
 */
export const ApplicationStatusGroup = {
  ACTIVE: 'active',
  PENDING: 'pending',
  FUNDED: 'funded',
} as const;
export type ApplicationStatusGroup = (typeof ApplicationStatusGroup)[keyof typeof ApplicationStatusGroup];

export const APPLICATION_STATUS_GROUP_LABELS: Record<ApplicationStatusGroup, string> = {
  active: 'Active grants (active + reporting)',
  pending: 'Pending (not yet decided)',
  funded: 'Funded (awarded through closed)',
};

/** Query for one page of the applications list (GF-33). */
export interface GrantApplicationQuery {
  status?: string | undefined;
  statusGroup?: ApplicationStatusGroup | undefined;
  priority?: string | undefined;
  search?: string | undefined;
  sort?: string | undefined;
  order?: 'asc' | 'desc' | undefined;
  skip?: number | undefined;
  limit?: number | undefined;
}

export interface GrantApplicationPage {
  items: GrantApplication[];
  /** Every application matching the filters, across all pages. */
  total: number;
}

export const GrantCategory = {
  EQUIPMENT: 'equipment',
  STAFFING: 'staffing',
  TRAINING: 'training',
  PREVENTION: 'prevention',
  FACILITIES: 'facilities',
  VEHICLES: 'vehicles',
  WELLNESS: 'wellness',
  COMMUNITY: 'community',
  OTHER: 'other',
} as const;
export type GrantCategory = (typeof GrantCategory)[keyof typeof GrantCategory];

export const DeadlineType = {
  FIXED: 'fixed',
  RECURRING: 'recurring',
  ROLLING: 'rolling',
} as const;
export type DeadlineType = (typeof DeadlineType)[keyof typeof DeadlineType];

export const GrantPriority = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical',
} as const;
export type GrantPriority = (typeof GrantPriority)[keyof typeof GrantPriority];

export const ComplianceTaskStatus = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  OVERDUE: 'overdue',
  WAIVED: 'waived',
} as const;
export type ComplianceTaskStatus = (typeof ComplianceTaskStatus)[keyof typeof ComplianceTaskStatus];

export const ComplianceTaskType = {
  PERFORMANCE_REPORT: 'performance_report',
  FINANCIAL_REPORT: 'financial_report',
  PROGRESS_UPDATE: 'progress_update',
  SITE_VISIT: 'site_visit',
  AUDIT: 'audit',
  EQUIPMENT_INVENTORY: 'equipment_inventory',
  NFIRS_SUBMISSION: 'nfirs_submission',
  CLOSEOUT_REPORT: 'closeout_report',
  OTHER: 'other',
} as const;
export type ComplianceTaskType = (typeof ComplianceTaskType)[keyof typeof ComplianceTaskType];

/** Mirrors `GrantNoteTypeLiteral` on the backend, which refuses anything else. */
export const GrantNoteType = {
  GENERAL: 'general',
  STATUS_CHANGE: 'status_change',
  DOCUMENT_ADDED: 'document_added',
  CONTACT_MADE: 'contact_made',
  MILESTONE: 'milestone',
  FINANCIAL: 'financial',
  COMPLIANCE: 'compliance',
} as const;
export type GrantNoteType = (typeof GrantNoteType)[keyof typeof GrantNoteType];

export const CampaignStatus = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  PAUSED: 'paused',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type CampaignStatus = (typeof CampaignStatus)[keyof typeof CampaignStatus];

/** A grant budget line's category — the backend's `BudgetItemCategory`. */
export const BudgetItemCategory = {
  PERSONNEL: 'personnel',
  EQUIPMENT: 'equipment',
  SUPPLIES: 'supplies',
  TRAVEL: 'travel',
  TRAINING: 'training',
  CONTRACTUAL: 'contractual',
  CONSTRUCTION: 'construction',
  INDIRECT: 'indirect',
  OTHER: 'other',
} as const;
export type BudgetItemCategory = (typeof BudgetItemCategory)[keyof typeof BudgetItemCategory];

export const BUDGET_ITEM_CATEGORY_LABELS: Record<BudgetItemCategory, string> = {
  personnel: 'Personnel',
  equipment: 'Equipment',
  supplies: 'Supplies',
  travel: 'Travel',
  training: 'Training',
  contractual: 'Contractual',
  construction: 'Construction',
  indirect: 'Indirect Costs',
  other: 'Other',
};

/** An application's budget at a glance: an amount per budget category. */
export interface GrantBudgetSummary {
  personnel?: number | undefined;
  equipment?: number | undefined;
  supplies?: number | undefined;
  travel?: number | undefined;
  training?: number | undefined;
  contractual?: number | undefined;
  construction?: number | undefined;
  indirect?: number | undefined;
  other?: number | undefined;
  notes?: string | null | undefined;
}

export interface GrantKeyContact {
  name: string;
  role?: string | null | undefined;
  phone?: string | null | undefined;
  email?: string | null | undefined;
}

export const CampaignType = {
  GENERAL: 'general',
  EQUIPMENT: 'equipment',
  TRAINING: 'training',
  COMMUNITY: 'community',
  MEMORIAL: 'memorial',
  EVENT: 'event',
  OTHER: 'other',
} as const;
export type CampaignType = (typeof CampaignType)[keyof typeof CampaignType];

export const DonorType = {
  INDIVIDUAL: 'individual',
  BUSINESS: 'business',
  FOUNDATION: 'foundation',
  GOVERNMENT: 'government',
  OTHER: 'other',
} as const;
export type DonorType = (typeof DonorType)[keyof typeof DonorType];

export const PaymentMethod = {
  CASH: 'cash',
  CHECK: 'check',
  CREDIT_CARD: 'credit_card',
  BANK_TRANSFER: 'bank_transfer',
  PAYPAL: 'paypal',
  VENMO: 'venmo',
  OTHER: 'other',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const PledgeStatus = {
  PENDING: 'pending',
  PARTIAL: 'partial',
  FULFILLED: 'fulfilled',
  CANCELLED: 'cancelled',
  OVERDUE: 'overdue',
} as const;
export type PledgeStatus = (typeof PledgeStatus)[keyof typeof PledgeStatus];

export const FundraisingEventType = {
  DINNER: 'dinner',
  GALA: 'gala',
  AUCTION: 'auction',
  RAFFLE: 'raffle',
  GOLF_OUTING: 'golf_outing',
  WALKATHON: 'walkathon',
  OTHER: 'other',
} as const;
export type FundraisingEventType = (typeof FundraisingEventType)[keyof typeof FundraisingEventType];

export const FundraisingEventStatus = {
  PLANNING: 'planning',
  OPEN: 'open',
  SOLD_OUT: 'sold_out',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type FundraisingEventStatus = (typeof FundraisingEventStatus)[keyof typeof FundraisingEventStatus];

// =============================================================================
// Status Badge Color Mappings (Tailwind classes)
// =============================================================================

// -900 / -300 badge text, not -800 / -400: a badge is 12px text, which needs
// 7:1 to clear AAA. green-800 on green-100 is 6.49:1, and a -400 tint over the
// high-contrast theme's black ground 6.2-6.9:1. The mobile accessibility sweep
// holds every grants screen's AAA budget at zero. The muted greys (closed,
// waived, low) keep gray-700, which still clears 7:1 on gray-100 and gray-200.
// The other grants badge maps, in utils/labels.ts and the pages, follow suit.
export const APPLICATION_STATUS_COLORS: Record<string, string> = {
  researching: 'bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
  preparing: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  internal_review: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  submitted: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-500/20 dark:text-indigo-300',
  under_review: 'bg-purple-100 text-purple-900 dark:bg-purple-500/20 dark:text-purple-300',
  awarded: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  denied: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  active: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300',
  reporting: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
  closed: 'bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
};

export const CAMPAIGN_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
  active: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  paused: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  completed: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  cancelled: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
};

export const COMPLIANCE_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-500/20 dark:text-yellow-300',
  in_progress: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  completed: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300',
  overdue: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
  waived: 'bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
};

export const PRIORITY_COLORS: Record<string, string> = {
  low: 'bg-gray-100 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300',
  medium: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-300',
  high: 'bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-300',
  critical: 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300',
};

// =============================================================================
// Grant Opportunities
// =============================================================================

export interface GrantOpportunity {
  id: string;
  organizationId: string;
  name: string;
  agency: string | null;
  description: string | null;
  eligibleUses: string | null;
  typicalAwardMin: number | null;
  typicalAwardMax: number | null;
  eligibilityCriteria: string | null;
  applicationUrl: string | null;
  programUrl: string | null;
  matchRequired: boolean;
  matchPercentage: number | null;
  matchDescription: string | null;
  deadlineType: string | null;
  deadlineDate: string | null;
  recurringSchedule: string | null;
  requiredDocuments: string[];
  tags: string[];
  category: GrantCategory;
  federalProgramCode: string | null;
  isActive: boolean;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /grants`. Blank optional fields are omitted; amounts are decimal strings. */
export interface GrantOpportunityCreatePayload {
  name: string;
  agency?: string | undefined;
  category?: GrantCategory | undefined;
  description?: string | undefined;
  eligibleUses?: string | undefined;
  eligibilityCriteria?: string | undefined;
  typicalAwardMin?: string | undefined;
  typicalAwardMax?: string | undefined;
  matchRequired: boolean;
  matchPercentage?: string | undefined;
  matchDescription?: string | undefined;
  deadlineType?: DeadlineType | undefined;
  /** `YYYY-MM-DD`. */
  deadlineDate?: string | undefined;
  applicationUrl?: string | undefined;
  programUrl?: string | undefined;
  federalProgramCode?: string | undefined;
  notes?: string | undefined;
}

/**
 * `PUT /grants/{id}`. The update is `exclude_unset`, so every field the form
 * owns is sent and a cleared one is an explicit null (pitfall #1, update side).
 */
export interface GrantOpportunityUpdatePayload {
  name: string;
  agency: string | null;
  category: GrantCategory | null;
  description: string | null;
  eligibleUses: string | null;
  eligibilityCriteria: string | null;
  typicalAwardMin: string | null;
  typicalAwardMax: string | null;
  matchRequired: boolean;
  matchPercentage: string | null;
  matchDescription: string | null;
  deadlineType: DeadlineType | null;
  deadlineDate: string | null;
  applicationUrl: string | null;
  programUrl: string | null;
  federalProgramCode: string | null;
  notes: string | null;
}

// =============================================================================
// Grant Applications
// =============================================================================

export interface GrantApplication {
  id: string;
  organizationId: string;
  opportunityId: string | null;
  grantProgramName: string;
  grantAgency: string;
  applicationStatus: ApplicationStatus;
  amountRequested: number | null;
  amountAwarded: number | null;
  matchAmount: number | null;
  matchSource: string | null;
  applicationDeadline: string | null;
  submittedDate: string | null;
  awardDate: string | null;
  grantStartDate: string | null;
  grantEndDate: string | null;
  projectDescription: string | null;
  narrativeSummary: string | null;
  budgetSummary: GrantBudgetSummary | null;
  keyContacts: GrantKeyContact[] | null;
  federalAwardId: string | null;
  nfirsCompliant: boolean | null;
  performancePeriodMonths: number | null;
  reportingFrequency: string | null;
  nextReportDue: string | null;
  finalReportDue: string | null;
  assignedTo: string | null;
  priority: GrantPriority;
  linkedCampaignId: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  budgetItems?: GrantBudgetItem[];
  complianceTasks?: GrantComplianceTask[];
  expenditures?: GrantExpenditure[];
  grantNotes?: GrantNote[];
  /** Statuses the grant lifecycle allows next (GF-7); detail responses only. */
  allowedNextStatuses?: ApplicationStatus[];
  /** Sum of every expenditure (GF-7). Decimal, serialized as a string. */
  totalExpended?: number | string;
  /** How far spending exceeds the amount awarded; null when it does not. */
  overspentBy?: number | string | null;
}

// =============================================================================
// Grant Budget Items
// =============================================================================

export interface GrantBudgetItem {
  id: string;
  applicationId: string;
  category: string;
  description: string;
  amountBudgeted: number;
  amountSpent: number;
  /** Approved Finance documents charged to this line and not yet paid. Decimal, serialized as a string. */
  amountCommitted?: number | string;
  /** Budgeted less spent less reserved, as the server computed it; null on a line it has not settled. */
  amountRemaining?: number | string | null;
  federalShare: number | null;
  localMatch: number | null;
  notes: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  /** How far this line's spending exceeds its budget; null when it does not (GF-7). */
  overspentBy?: number | string | null;
  /** The QuickBooks account a payment charged to this line posts to. */
  qbAccountName?: string | null;
  /** The account such a payment is paid from. */
  qbOffsetAccountName?: string | null;
  functionalClass?: FunctionalClass | null;
}

// =============================================================================
// Grant Expenditures
// =============================================================================

export interface GrantExpenditure {
  id: string;
  applicationId: string;
  budgetItemId: string | null;
  description: string;
  amount: number;
  expenditureDate: string;
  vendor: string | null;
  invoiceNumber: string | null;
  receiptUrl: string | null;
  paymentMethod: string | null;
  approvedBy: string | null;
  approvalDate: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Overspend warnings returned with a create or update (GF-7: never blocked). */
  warnings?: string[];
  /** `finance` rows mirror a paid Finance document and are read-only on the grant. */
  source: GrantExpenditureSource;
  financeEntityType?: FinanceEntityType | null;
  financeEntityId?: string | null;
  /** The document to link to: for an expense line, its report. */
  financeDocumentId?: string | null;
  financeDocumentNumber?: string | null;
}

export type GrantExpenditureSource = 'manual' | 'finance';
export type FinanceEntityType = 'purchase_request' | 'check_request' | 'expense_line';

// =============================================================================
// Grant Compliance Tasks
// =============================================================================

export interface GrantComplianceTask {
  id: string;
  applicationId: string;
  taskType: ComplianceTaskType;
  title: string;
  description: string | null;
  dueDate: string;
  completedDate: string | null;
  status: ComplianceTaskStatus;
  priority: GrantPriority;
  assignedTo: string | null;
  reminderDaysBefore: number;
  lastReminderSent: string | null;
  reportTemplate: string | null;
  submissionUrl: string | null;
  attachments: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// =============================================================================
// Grant Notes
// =============================================================================

export interface GrantNote {
  id: string;
  applicationId: string;
  noteType: GrantNoteType;
  content: string;
  metadata: Record<string, unknown> | null;
  createdBy: string | null;
  /** Author's display name, resolved server-side; `createdBy` is only an id. */
  createdByName: string | null;
  createdAt: string;
}

// =============================================================================
// Fundraising Campaigns
// =============================================================================

export const PublicDonorDisplay = {
  OFF: 'off',
  COUNT: 'count',
  NAMES: 'names',
} as const;
export type PublicDonorDisplay = (typeof PublicDonorDisplay)[keyof typeof PublicDonorDisplay];

export const PublicNameStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DECLINED: 'declined',
} as const;
export type PublicNameStatus = (typeof PublicNameStatus)[keyof typeof PublicNameStatus];

/** One gift's name, as offered for the public website, and where its review stands. */
export interface CampaignPublicName {
  donationId: string;
  name: string;
  donationDate: string;
  status: PublicNameStatus;
}

/** How many of one campaign's donor names are waiting for review. */
export interface CampaignPublicNamesWaiting {
  campaignId: string;
  waiting: number;
}

/** The answer to a batch of decisions: the names decided, and the gifts left as they were. */
export interface CampaignPublicNamesDecided {
  decided: CampaignPublicName[];
  skipped: string[];
}

export interface FundraisingCampaign {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  campaignType: CampaignType;
  goalAmount: number;
  currentAmount: number;
  startDate: string;
  endDate: string | null;
  status: CampaignStatus;
  publicPageEnabled: boolean;
  /** Which figures the public website may show while `publicPageEnabled` is on; each starts off. */
  publicShowGoal?: boolean;
  publicShowRaised?: boolean;
  publicShowProgress?: boolean;
  /** What the public website may say about who gave: nothing, the number of gifts, or approved names. */
  publicDonorDisplay?: PublicDonorDisplay;
  publicPageUrl: string | null;
  /** Last part of the campaign's own page on the public website (`/support/<publicSlug>`); cut from the name by the server. */
  publicSlug?: string | null;
  /** True once the campaign has been listed there, when the address can no longer change. */
  publicAddressFixed?: boolean;
  heroImageUrl: string | null;
  thankYouMessage: string | null;
  allowAnonymous: boolean;
  minimumDonation: number | null;
  suggestedAmounts: number[] | null;
  /** A restricted fund: donors gave for `restrictionPurpose`, and finance payments can be charged to it. */
  isRestricted?: boolean;
  restrictionPurpose?: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// =============================================================================
// Donors
// =============================================================================

export interface Donor {
  id: string;
  organizationId: string;
  userId: string | null;
  /** Null for an organization recorded by its name alone (W69-6). */
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  donorType: DonorType;
  companyName: string | null;
  totalDonated: number;
  donationCount: number;
  firstDonationDate: string | null;
  lastDonationDate: string | null;
  notes: string | null;
  tags: string[] | null;
  communicationPreferences: Record<string, unknown> | null;
  isAnonymous: boolean;
  active: boolean;
  /** True when the caller may not see contact details (fundraising.manage), so a blank email is not missing data. */
  contactHidden?: boolean;
  createdAt: string;
  updatedAt: string;
}

// =============================================================================
// Donations
// =============================================================================

export interface Donation {
  id: string;
  organizationId: string;
  campaignId: string | null;
  donorId: string | null;
  /** The pledge this gift pays toward; hidden on an anonymous gift from a view-only caller. */
  pledgeId: string | null;
  amount: number;
  currency: string;
  donationDate: string;
  paymentMethod: PaymentMethod;
  paymentStatus: string;
  transactionId: string | null;
  checkNumber: string | null;
  isRecurring: boolean;
  recurringFrequency: string | null;
  isAnonymous: boolean;
  donorName: string | null;
  donorEmail: string | null;
  /** The wording the donor asked for on the public website; reviewed before it shows. */
  publicNameRequested: string | null;
  dedicationType: string | null;
  dedicationName: string | null;
  notes: string | null;
  receiptSent: boolean;
  thankYouSent: boolean;
  taxDeductible: boolean;
  recordedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /grants/donations`. Blank optional fields are omitted. */
export interface DonationCreatePayload {
  amount: string;
  /** UTC instant. */
  donationDate: string;
  paymentMethod: PaymentMethod;
  paymentStatus: 'pending' | 'completed' | 'failed' | 'refunded' | 'cancelled';
  campaignId?: string | undefined;
  donorId?: string | undefined;
  /** An open pledge of the same donor; the backend moves its received amount and status. */
  pledgeId?: string | undefined;
  donorName?: string | undefined;
  donorEmail?: string | undefined;
  publicNameRequested?: string | undefined;
  isAnonymous: boolean;
  dedicationType?: 'in_honor' | 'in_memory' | undefined;
  dedicationName?: string | undefined;
  taxDeductible: boolean;
  notes?: string | undefined;
}

// =============================================================================
// Pledges
// =============================================================================

export interface Pledge {
  id: string;
  organizationId: string;
  campaignId: string | null;
  donorId: string | null;
  /** The donor and notes were withheld: an anonymous gift is behind them. */
  donorHidden?: boolean;
  pledgedAmount: number | string;
  fulfilledAmount: number | string;
  /** Calendar date, `YYYY-MM-DD`. */
  pledgeDate: string;
  /** Calendar date, `YYYY-MM-DD`. */
  dueDate: string | null;
  status: PledgeStatus;
  paymentSchedule: Record<string, unknown> | null;
  reminderEnabled: boolean;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /grants/pledges`. Blank optional fields are omitted. */
export interface PledgeCreatePayload {
  donorId?: string | undefined;
  campaignId?: string | undefined;
  pledgedAmount: string;
  pledgeDate: string;
  dueDate?: string | undefined;
  notes?: string | undefined;
  reminderEnabled: boolean;
}

/** `PUT /grants/pledges/:id`. `null` clears a field. */
export interface PledgeUpdatePayload {
  donorId: string | null;
  campaignId: string | null;
  pledgedAmount: string;
  pledgeDate: string;
  dueDate: string | null;
  /**
   * Sent only when the user changed it: a donation linked to the pledge moves
   * these on the server, and echoing the values the dialog loaded with would
   * undo a gift recorded while it was open.
   */
  fulfilledAmount?: string | undefined;
  status?: PledgeStatus | undefined;
  notes: string | null;
  reminderEnabled: boolean;
}

// =============================================================================
// Fundraising Events
// =============================================================================

export interface FundraisingEvent {
  id: string;
  organizationId: string;
  campaignId: string | null;
  eventId: string | null;
  name: string;
  description: string | null;
  eventType: FundraisingEventType;
  eventDate: string;
  location: string | null;
  ticketPrice: number | string | null;
  maxAttendees: number | null;
  currentAttendees: number;
  revenueGoal: number | string | null;
  actualRevenue: number | string;
  expenses: number | string;
  status: FundraisingEventStatus;
  registrationUrl: string | null;
  sponsors: Record<string, unknown>[] | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `POST /grants/fundraising-events`. Blank optional fields are omitted. */
export interface FundraisingEventCreatePayload {
  name: string;
  eventType: FundraisingEventType;
  /** UTC instant. */
  eventDate: string;
  location?: string | undefined;
  campaignId?: string | undefined;
  ticketPrice?: string | undefined;
  maxAttendees?: number | undefined;
  revenueGoal?: string | undefined;
  registrationUrl?: string | undefined;
  description?: string | undefined;
  notes?: string | undefined;
}

/** `PUT /grants/fundraising-events/:id`. `null` clears a field. */
export interface FundraisingEventUpdatePayload {
  name: string;
  eventType: FundraisingEventType;
  eventDate: string;
  location: string | null;
  campaignId: string | null;
  ticketPrice: string | null;
  maxAttendees: number | null;
  revenueGoal: string | null;
  registrationUrl: string | null;
  description: string | null;
  notes: string | null;
  status: FundraisingEventStatus;
  /** Sent only when changed: Zeffy payments also move these on the server. */
  actualRevenue?: string;
  expenses?: string;
  currentAttendees?: number;
}

// =============================================================================
// Dashboard & Reports
// =============================================================================

/**
 * One entry of the dashboard's `pipelineSummary`. The backend declares the list
 * as `List[Dict[str, Any]]`, so the response's camelCase alias generator does
 * not reach these keys: they arrive exactly as the service builds them.
 */
export interface PipelineSummaryItem {
  status: string;
  count: number;
  total_requested: number;
}

export interface GrantsDashboard {
  activeGrants: number;
  pendingApplications: number;
  totalGrantFunding: number;
  totalRaisedYtd: number;
  totalRaised12Mo: number;
  activeCampaignsCount: number;
  activeCampaigns: FundraisingCampaign[];
  recentDonations: Donation[];
  upcomingDeadlines: GrantOpportunity[];
  complianceTasksDue: GrantComplianceTask[];
  outstandingPledges: number;
  totalDonors: number;
  pipelineSummary: PipelineSummaryItem[];
}

export interface GrantReport {
  totalApplications: number;
  totalRequested: number;
  totalAwarded: number;
  totalSpent: number;
  successRate: number;
  awardedCount: number;
  deniedCount: number;
  complianceSummary: {
    totalTasks: number;
    completed: number;
    overdue: number;
    pending: number;
    waived: number;
  };
  spendingByCategory: Record<string, number>;
}

export interface FundraisingReport {
  totalDonations: number;
  donationCount: number;
  uniqueDonors: number;
  averageGift: number;
  donationsByMethod: Record<string, number>;
  monthlyTotals: { month: string; total: number }[];
}

// =============================================================================
// Zeffy
// =============================================================================

/** The Logbook record a Zeffy campaign's payments are applied to. */
export const ZeffyLinkTarget = {
  FUNDRAISING_CAMPAIGN: 'fundraising_campaign',
  FUNDRAISING_EVENT: 'fundraising_event',
  DUES_SCHEDULE: 'dues_schedule',
} as const;
export type ZeffyLinkTarget = (typeof ZeffyLinkTarget)[keyof typeof ZeffyLinkTarget];

/** What the Logbook did with a Zeffy payment (`ZeffyPaymentState` on the backend). */
export const ZeffyPaymentState = {
  PENDING: 'pending',
  IGNORED: 'ignored',
  UNLINKED: 'unlinked',
  BEFORE_START: 'before_start',
  UNMATCHED: 'unmatched',
  APPLIED: 'applied',
  REVERSED: 'reversed',
  NEEDS_REVIEW: 'needs_review',
  HANDLED: 'handled',
} as const;
export type ZeffyPaymentState = (typeof ZeffyPaymentState)[keyof typeof ZeffyPaymentState];

/** Decimal columns arrive as JSON strings. */
type ZeffyAmount = number | string;

export interface ZeffyStatus {
  connected: boolean;
  integrationId?: string | null;
  webhookConfigured: boolean;
  lastSyncAt?: string | null;
  stateCounts: Record<string, number>;
}

export interface ZeffyLink {
  id: string;
  zeffyCampaignId: string;
  zeffyCampaignTitle?: string | null;
  targetType: ZeffyLinkTarget;
  targetId?: string | null;
  /** Null when the linked record has since been deleted. */
  targetName?: string | null;
  applyFrom: string;
  syncedThrough?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ZeffyLinkPayload {
  targetType: ZeffyLinkTarget;
  targetId: string;
  zeffyCampaignTitle?: string | undefined;
  /** UTC instant. Omitted means payments from now on. */
  applyFrom?: string | undefined;
}

export interface ZeffyCampaign {
  id: string;
  title?: string | null;
  campaignType?: string | null;
  category?: string | null;
  status?: string | null;
  url?: string | null;
  isArchived: boolean;
  raised: ZeffyAmount;
  currency?: string | null;
  link?: ZeffyLink | null;
}

export interface ZeffyPayment {
  id: string;
  zeffyPaymentId: string;
  zeffyCampaignId?: string | null;
  campaignTitle?: string | null;
  campaignCategory?: string | null;
  paymentType?: string | null;
  zeffyStatus?: string | null;
  refundStatus?: string | null;
  amount: ZeffyAmount;
  refundedAmount: ZeffyAmount;
  currency: string;
  ticketCount: number;
  paidAt?: string | null;
  payerName?: string | null;
  receiptUrl?: string | null;
  /** The payer and receipt were withheld: the gift is anonymous. */
  payerHidden?: boolean;
  state: ZeffyPaymentState;
  stateDetail?: string | null;
  appliedTargetType?: ZeffyLinkTarget | null;
  donationId?: string | null;
  fundraisingEventId?: string | null;
  memberDuesId?: string | null;
  appliedAmount: ZeffyAmount;
  updatedAt: string;
  /** Held until a treasurer confirms whose dues it pays (ADV2-11). */
  awaitingDuesConfirmation?: boolean | undefined;
  /** The last time a treasurer marked it as handled. */
  handledAt?: string | null;
  handledByName?: string | null;
  /** Withheld from a caller who can only view fundraising. */
  handledNote?: string | null;
}

/** `POST /grants/zeffy/payments/{id}/mark-handled` — `finance.manage`. */
export interface ZeffyMarkHandledPayload {
  note: string;
  /** The `stateDetail` on screen; refused when it no longer matches. */
  reviewedDetail: string;
  /** The `refundedAmount` on screen; refused when it no longer matches. */
  reviewedRefundedAmount: ZeffyAmount;
}

/** A current member with open dues on the schedule a payment's campaign feeds. */
export interface ZeffyDuesCandidate {
  userId: string;
  name: string;
  memberDuesId: string;
  /** What the member's oldest open dues still owe; more is an overpayment. */
  balance: ZeffyAmount;
}

/** `GET /grants/zeffy/payments/{id}/dues-match` — `finance.manage`. */
export interface ZeffyDuesMatch {
  zeffyPaymentId: string;
  netAmount: ZeffyAmount;
  currency: string;
  payerName?: string | null;
  /** The member whose email the payer typed: a suggestion, not a decision. */
  suggestedUserId?: string | null;
  candidates: ZeffyDuesCandidate[];
}

export interface ZeffyDuesConfirmPayload {
  userId: string;
  /** Record what exceeds the member's balance as their donation. */
  excessAsDonation: boolean;
}

export interface ZeffyPaymentPage {
  items: ZeffyPayment[];
  total: number;
}

export interface ZeffySyncResult {
  links: number;
  paymentsRead: number;
  retriedApplied: number;
  complete: boolean;
  rateLimited: boolean;
}

/** The fields of a dues schedule the link picker needs. */
export interface ZeffyDuesScheduleOption {
  id: string;
  name: string;
  isActive?: boolean;
}
