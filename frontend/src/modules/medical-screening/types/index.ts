/**
 * Medical Screening Module Types
 */

export const ScreeningType = {
  PHYSICAL_EXAM: 'physical_exam',
  MEDICAL_CLEARANCE: 'medical_clearance',
  DRUG_SCREENING: 'drug_screening',
  VISION_HEARING: 'vision_hearing',
  FITNESS_ASSESSMENT: 'fitness_assessment',
  PSYCHOLOGICAL: 'psychological',
} as const;
export type ScreeningType = (typeof ScreeningType)[keyof typeof ScreeningType];

export const SCREENING_TYPE_LABELS: Record<ScreeningType, string> = {
  physical_exam: 'Physical Exam',
  medical_clearance: 'Medical Clearance',
  drug_screening: 'Drug Screening',
  vision_hearing: 'Vision & Hearing',
  fitness_assessment: 'Fitness Assessment',
  psychological: 'Psychological Evaluation',
};

export const ScreeningStatus = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  PASSED: 'passed',
  FAILED: 'failed',
  PENDING_REVIEW: 'pending_review',
  WAIVED: 'waived',
  EXPIRED: 'expired',
} as const;
export type ScreeningStatus = (typeof ScreeningStatus)[keyof typeof ScreeningStatus];

export const SCREENING_STATUS_LABELS: Record<ScreeningStatus, string> = {
  scheduled: 'Scheduled',
  completed: 'Completed',
  passed: 'Passed',
  failed: 'Failed',
  pending_review: 'Waiting on the Doctor',
  waived: 'Waived',
  expired: 'Expired',
};

export const SCREENING_STATUS_COLORS: Record<ScreeningStatus, string> = {
  scheduled: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  completed: 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400',
  passed: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400',
  failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  pending_review: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400',
  waived: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
  expired: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400',
};

// --- Screening Requirement ---

/** How often the clinic bills for a requirement's visits (owner, 2026-12-16). */
export const ScreeningBillingCadence = {
  PER_VISIT: 'per_visit',
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
} as const;
export type ScreeningBillingCadence = (typeof ScreeningBillingCadence)[keyof typeof ScreeningBillingCadence];

export const BILLING_CADENCE_LABELS: Record<ScreeningBillingCadence, string> = {
  per_visit: 'Per visit',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
};

/** How a requirement's next due date is worked out (owner, 2026-12-22). */
export const ScreeningDueBasis = {
  AFTER_VISIT: 'after_visit',
  CALENDAR: 'calendar',
  BIRTH_MONTH: 'birth_month',
} as const;
export type ScreeningDueBasis = (typeof ScreeningDueBasis)[keyof typeof ScreeningDueBasis];

/** What one visit costs for a member holding `position` (a name or slug). */
export interface ScreeningPositionCost {
  /**
   * The position the price belongs to. Sent back on an edit so the price
   * keeps its position after a rename.
   */
  position_id?: string | null | undefined;
  position: string;
  /** Two-place decimal string, e.g. "125.00". */
  cost: string;
  /**
   * Response only: the position no longer exists, and `position` is the name
   * it had. Saving with the row still there is refused for that row.
   */
  position_removed?: boolean | undefined;
}

/** A position a requirement can be limited to, or priced for. */
export interface ScreeningPosition {
  id: string;
  name: string;
  slug: string;
}

/** A position a requirement is limited to, named as it is named now. */
export interface ScreeningAppliesTo {
  slug: string;
  name: string;
  /** No position answers to it any more; saving with it listed is refused. */
  removed: boolean;
}

export interface ScreeningRequirement {
  id: string;
  organization_id: string;
  name: string;
  screening_type: ScreeningType;
  description?: string | undefined;
  frequency_months?: number | undefined;
  due_basis: ScreeningDueBasis;
  /** 1-12, under `calendar` only. */
  due_month?: number | null | undefined;
  /** The day of `due_month`; null for its last day. */
  due_day?: number | null | undefined;
  /** The positions it is limited to; empty or absent means everyone. */
  applies_to_positions?: ScreeningAppliesTo[] | undefined;
  is_active: boolean;
  grace_period_days: number;
  /** Decides whether a member is cleared for duty (owner, 2026-12-14). */
  required_for_duty: boolean;
  /** Where it comes from, e.g. "NFPA 1582" or a state code section. */
  /** Months from the last physical that ended in clearance when it stops counting; null for no limit. */
  hard_limit_months?: number | null | undefined;
  standard_reference?: string | null | undefined;
  /** The standard-library component it was adopted from, if any. */
  standard_component_key?: string | null | undefined;
  /** What one visit costs for a member no position price applies to; null when unpriced. */
  standard_cost?: string | null | undefined;
  /** Position prices; a member holding several listed positions is charged the highest. */
  position_costs: ScreeningPositionCost[];
  billing_cadence: ScreeningBillingCadence;
  created_at: string;
  updated_at: string;
}

export interface ScreeningRequirementCreate {
  hard_limit_months?: number | undefined;
  name: string;
  screening_type: ScreeningType;
  description?: string | undefined;
  frequency_months?: number | undefined;
  due_basis?: ScreeningDueBasis | undefined;
  due_month?: number | undefined;
  due_day?: number | undefined;
  /** Position slugs; omitted means everyone. */
  applies_to_roles?: string[] | undefined;
  is_active?: boolean | undefined;
  grace_period_days?: number | undefined;
  required_for_duty?: boolean | undefined;
  standard_reference?: string | undefined;
  standard_cost?: string | undefined;
  position_costs?: ScreeningPositionCost[] | undefined;
  billing_cadence?: ScreeningBillingCadence | undefined;
}

export interface ScreeningRequirementUpdate {
  hard_limit_months?: number | null | undefined;
  name?: string | undefined;
  screening_type?: ScreeningType | undefined;
  // Nullable columns: an edit form sends an explicit null to clear these
  // (CLAUDE.md pitfall #1 — omitting the key on an update leaves the old
  // value in place), so the type has to accept null as well as undefined.
  description?: string | null | undefined;
  frequency_months?: number | null | undefined;
  due_basis?: ScreeningDueBasis | undefined;
  due_month?: number | null | undefined;
  due_day?: number | null | undefined;
  applies_to_roles?: string[] | null | undefined;
  is_active?: boolean | undefined;
  grace_period_days?: number | undefined;
  required_for_duty?: boolean | undefined;
  standard_reference?: string | null | undefined;
  standard_cost?: string | null | undefined;
  /** Replaces the whole list; null or [] clears it. */
  position_costs?: ScreeningPositionCost[] | null | undefined;
  billing_cadence?: ScreeningBillingCadence | undefined;
}

// --- Screening Charge ---

/** Who paid the clinic for a visit (owner, 2026-12-16). */
export const ScreeningChargePayer = {
  DEPARTMENT: 'department',
  MEMBER: 'member',
} as const;
export type ScreeningChargePayer = (typeof ScreeningChargePayer)[keyof typeof ScreeningChargePayer];

export const CHARGE_PAYER_LABELS: Record<ScreeningChargePayer, string> = {
  department: 'The department paid the clinic',
  member: 'The member paid, to be reimbursed',
};

/**
 * What one visit cost (owner decisions 2026-12-16 to 2026-12-18): no type,
 * status or result, because finance reads it. Costs are decimal strings.
 */
export interface ScreeningCharge {
  screening_record_id: string;
  visit_date: string;
  /** The visit's price when it was recorded; null when nothing priced it. */
  standard_cost?: string | null | undefined;
  /** The screening officer's figure for this visit, when set. */
  cost_override?: string | null | undefined;
  /** What the visit cost: the officer's figure, else the price. */
  cost?: string | null | undefined;
  paid_by: ScreeningChargePayer;
  override_set_by?: string | null | undefined;
  override_set_at?: string | null | undefined;
}

export interface ScreeningChargeUpdate {
  /** null returns the visit to its price. */
  cost_override?: string | null | undefined;
  paid_by?: ScreeningChargePayer | undefined;
}

// --- Screening Record ---

export interface ScreeningRecord {
  id: string;
  organization_id: string;
  requirement_id?: string | null | undefined;
  user_id?: string | undefined;
  prospect_id?: string | undefined;
  screening_type: ScreeningType;
  status: ScreeningStatus;
  scheduled_date?: string | undefined;
  /** Wall-clock "HH:MM" (or "HH:MM:SS") in the department's timezone. */
  scheduled_time?: string | undefined;
  completed_date?: string | null | undefined;
  expiration_date?: string | undefined;
  provider_name?: string | undefined;
  result_summary?: string | undefined;
  result_data?: Record<string, unknown> | undefined;
  reviewed_by?: string | undefined;
  reviewed_at?: string | undefined;
  /** The status was last set by the member the record is about (MS-7). */
  self_recorded: boolean;
  notes?: string | undefined;
  /** What the member still has to provide; open while waiting on the doctor or failed. */
  follow_up_needed?: string | null | undefined;
  follow_up_due?: string | null | undefined;
  user_name?: string | undefined;
  prospect_name?: string | undefined;
  reviewer_name?: string | undefined;
  requirement_name?: string | undefined;
  created_at: string;
  updated_at: string;
}

/** One page of records, and how many match its filters in all. */
export interface ScreeningRecordPage {
  records: ScreeningRecord[];
  total: number;
}

export interface ScreeningRecordCreate {
  requirement_id?: string | undefined;
  user_id?: string | undefined;
  prospect_id?: string | undefined;
  screening_type: ScreeningType;
  status?: ScreeningStatus | undefined;
  scheduled_date?: string | undefined;
  /** Wall-clock "HH:MM" (or "HH:MM:SS") in the department's timezone. */
  scheduled_time?: string | undefined;
  completed_date?: string | undefined;
  expiration_date?: string | undefined;
  provider_name?: string | undefined;
  result_summary?: string | undefined;
  result_data?: Record<string, unknown> | undefined;
  notes?: string | undefined;
  follow_up_needed?: string | undefined;
  follow_up_due?: string | undefined;
  /** Not stored: false skips telling the member that follow-up is needed. */
  notify_follow_up?: boolean | undefined;
  /** Not stored: false skips this save's "screening scheduled" email. */
  notify_member?: boolean | undefined;
}

export interface ScreeningRecordUpdate {
  /** The requirement the record satisfies, and the only one; null unlinks it. */
  requirement_id?: string | null | undefined;
  screening_type?: ScreeningType | undefined;
  status?: ScreeningStatus | undefined;
  // Nullable columns: an edit form sends an explicit null to clear these
  // (CLAUDE.md pitfall #1 — omitting the key on an update leaves the old
  // value, including PHI, in place), so the type has to accept null too.
  scheduled_date?: string | null | undefined;
  scheduled_time?: string | null | undefined;
  completed_date?: string | null | undefined;
  expiration_date?: string | null | undefined;
  provider_name?: string | null | undefined;
  result_summary?: string | null | undefined;
  result_data?: Record<string, unknown> | undefined;
  notes?: string | null | undefined;
  follow_up_needed?: string | null | undefined;
  follow_up_due?: string | null | undefined;
  /** Not stored: false skips telling the member that follow-up is needed. */
  notify_follow_up?: boolean | undefined;
  /** Not stored: false skips this save's "screening scheduled" email. */
  notify_member?: boolean | undefined;
}

// --- Subjects (Add Record picker) ---

export interface ScreeningSubject {
  id: string;
  name: string;
}

/** Who a new record can be filed against: current members and open prospects. */
export interface ScreeningSubjects {
  members: ScreeningSubject[];
  prospects: ScreeningSubject[];
}

// --- Compliance ---

export interface ComplianceItem {
  requirement_id: string;
  requirement_name: string;
  screening_type: ScreeningType;
  is_compliant: boolean;
  last_screening_date?: string | undefined;
  expiration_date?: string | undefined;
  days_until_expiration?: number | undefined;
  status?: ScreeningStatus | undefined;
  self_recorded: boolean;
  /** No expiration on the record: the date is its completed date plus the requirement's frequency (W71-1). */
  expiration_from_frequency?: boolean | undefined;
  /** Past its due date and still compliant, inside the requirement's grace period (MS-16). */
  in_grace_period?: boolean | undefined;
  /** The last day it still counts, when in grace. */
  grace_period_ends?: string | null | undefined;
  due_basis?: ScreeningDueBasis | undefined;
  /** The day of a visit the doctor has not answered; it counts meanwhile only if `is_compliant`. */
  awaiting_result_since?: string | null | undefined;
  /** The last day this counts under the requirement's hard limit. */
  hard_limit_on?: string | null | undefined;
  /** The record on which the member still owes something; what they owe is on the record. */
  follow_up_record_id?: string | null | undefined;
  follow_up_due?: string | null | undefined;
  /** Due by birth month with no birthday on file, so there is no due date. */
  missing_birthday?: boolean | undefined;
  /** Where the due date would be if the Chief allowed more than 13 months after the entry screening. */
  due_without_chief_approval?: string | null | undefined;
}

export interface ComplianceSummary {
  subject_id: string;
  subject_name: string;
  subject_type: 'user' | 'prospect';
  total_requirements: number;
  compliant_count: number;
  non_compliant_count: number;
  expiring_soon_count: number;
  is_fully_compliant: boolean;
  /** Compliant items whose record the subject recorded themself (MS-7). */
  self_recorded_count: number;
  items: ComplianceItem[];
}

/** `standing` on a roster row: any requirement unmet, all met but one lapsing within 30 days, or all met. */
export type ComplianceStanding = 'not_compliant' | 'expiring_soon' | 'compliant';

/** What the roster can be narrowed to: a standing, or a state that cuts across them. */
export type ComplianceRosterFilter = ComplianceStanding | 'awaiting_result' | 'follow_up' | 'missing_birthday';

/** A row's standing; `not_applicable` when no requirement is active, so nobody is graded. */
export type ComplianceRowStanding = ComplianceStanding | 'not_applicable';

export interface ComplianceRosterRow {
  subject_id: string;
  subject_name: string;
  subject_type: 'user' | 'prospect';
  compliant_count: number;
  non_compliant_count: number;
  expiring_soon_count: number;
  awaiting_result_count: number;
  follow_up_count: number;
  missing_birthday: boolean;
  standing: ComplianceRowStanding;
}

/** `GET /medical-screening/compliance`: totals describe everyone; only `rows` is filtered. */
export interface ComplianceRoster {
  total_requirements: number;
  total_subjects: number;
  not_compliant: number;
  expiring_soon: number;
  compliant: number;
  awaiting_result: number;
  follow_up: number;
  missing_birthday: number;
  rows: ComplianceRosterRow[];
}

/** A birthday added where none was on file: one member or one applicant. */
export interface ScreeningBirthdaySet {
  user_id?: string | undefined;
  prospect_id?: string | undefined;
  date_of_birth: string;
}

/**
 * A new member whose first annual would fall more than 13 months after their
 * entry screening. Names and dates only: the Chief reads no screening record.
 */
export interface ScreeningLongGap {
  record_id: string;
  member_name: string;
  requirement_name: string;
  entry_date: string;
  /** 13 months after the entry screening; applies until allowed. */
  standard_due_date: string;
  /** The requirement's own date; applies once allowed. */
  extended_due_date: string;
  approved: boolean;
  approved_by_name: string | null;
  approved_at: string | null;
}

export interface ExpiringScreening {
  record_id: string;
  screening_type: ScreeningType;
  requirement_id?: string | undefined;
  requirement_name?: string | undefined;
  user_id?: string | undefined;
  user_name?: string | undefined;
  prospect_id?: string | undefined;
  prospect_name?: string | undefined;
  expiration_date: string;
  days_until_expiration: number;
  self_recorded: boolean;
  status?: ScreeningStatus | undefined;
  /** No expiration on the record: due as its requirement says (W71-1). */
  expiration_from_frequency?: boolean | undefined;
  due_basis?: ScreeningDueBasis | undefined;
  /** Past due, still counting until `grace_period_ends`; `days_until_expiration` is negative (MS-16). */
  in_grace_period?: boolean | undefined;
  grace_period_ends?: string | null | undefined;
}

/**
 * Fields of a record that are its clinical narrative (MS-14). The API returns
 * them null to a caller without `medical_screening.view_details` (or
 * `.manage`), so the screens hide them rather than show empty boxes.
 */
export const NARRATIVE_PERMISSIONS = ['medical_screening.view_details', 'medical_screening.manage'] as const;

/**
 * How a screening form asks the page to save. `keepOpen` is a partial save
 * under the owner's rule of 2026-11-05: an edit wrote everything but the
 * fields the server refused, and the dialog stays open with those flagged
 * rather than closing on a success it did not fully have.
 */
export interface ScreeningSaveOptions {
  keepOpen?: boolean | undefined;
}

// --- Physicals Information Page ---

/** One question and its answer on the information page. */
export interface ScreeningFaqEntry {
  question: string;
  answer: string;
}

/** A form in the Medical Screening documents folder, for download. */
export interface ScreeningInfoDocument {
  id: string;
  name: string;
  description: string | null;
  file_name: string | null;
  file_size: number | null;
  file_type: string | null;
}

/**
 * The department's physicals information page, as every member reads it.
 * `is_configured` is false until an officer first saves it. `documents` holds
 * only the files the caller may open.
 */
export interface ScreeningInfoPage {
  is_configured: boolean;
  office_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  phone: string | null;
  email: string | null;
  hours: string | null;
  scheduling_instructions: string | null;
  preparation_instructions: string | null;
  general_information: string | null;
  faq_entries: ScreeningFaqEntry[];
  /**
   * How the instructions and FAQ answers are written: `html` is the rich-text
   * subset (shown through RichText), `text` is plain, as every page saved
   * before formatting existed is.
   */
  content_format: 'text' | 'html';
  updated_at: string | null;
  documents: ScreeningInfoDocument[];
  documents_folder_id: string | null;
  /**
   * The admin-hours category a member's own physical is credited to when
   * they mark it done; null offers no hours. Never set on an applicant's page.
   */
  admin_hours_category_id: string | null;
}

/**
 * The page's content, as the officer's form saves it. A replace: every field
 * is sent, and `null` clears one.
 */
export interface ScreeningInfoPageUpdate {
  office_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  phone: string | null;
  email: string | null;
  hours: string | null;
  scheduling_instructions: string | null;
  preparation_instructions: string | null;
  general_information: string | null;
  faq_entries: ScreeningFaqEntry[];
  content_format: 'text' | 'html';
  admin_hours_category_id: string | null;
}

/** The member's booked appointment for one requirement. */
export interface MyScreeningAppointment {
  record_id: string;
  scheduled_date: string;
  /** `HH:MM:SS`, the department's wall-clock time, when one was given. */
  scheduled_time: string | null;
}

/**
 * One requirement on the member's own physicals page: their standing, as the
 * module's one grade decided it, and their next appointment. No result.
 */
export interface MyScreeningItem {
  requirement_id: string;
  requirement_name: string;
  is_compliant: boolean;
  expiring_soon: boolean;
  due_date: string | null;
  in_grace_period: boolean;
  last_done: string | null;
  /** The day of a visit the doctor has not answered yet. */
  awaiting_result_since?: string | null | undefined;
  hard_limit_on?: string | null | undefined;
  /** What the member still has to provide, written for them. */
  follow_up_needed?: string | null | undefined;
  follow_up_due?: string | null | undefined;
  self_recorded: boolean;
  appointment: MyScreeningAppointment | null;
}

export interface MyScreenings {
  /** What the department shows members about their own screenings. */
  member_view: MemberView;
  duty_clearance: DutyClearance;
  /** Always empty under the `determination` view. */
  items: MyScreeningItem[];
  /** The department credits physicals to an admin-hours category. */
  claims_admin_hours: boolean;
  /** After booking an appointment: whether its confirmation email went out. Null when none was asked for. */
  confirmation_sent?: boolean | null | undefined;
}

export interface MyScreeningCompleted extends MyScreenings {
  hours_claimed: boolean;
}

export interface MyAppointmentSet {
  scheduled_date: string;
  scheduled_time?: string | undefined;
  /** Email the member the confirmation and its calendar invite. */
  notify: boolean;
}

/** `hours_start` and `hours_end` are UTC instants, sent together or not at all. */
export interface MyScreeningComplete {
  completed_date: string;
  hours_start?: string | undefined;
  hours_end?: string | undefined;
}

/** The text fields of the page, in the order the form lays them out. */
export const SCREENING_INFO_TEXT_FIELDS = [
  'office_name',
  'address_line1',
  'address_line2',
  'city',
  'state',
  'zip_code',
  'phone',
  'email',
  'hours',
  'scheduling_instructions',
  'preparation_instructions',
  'general_information',
] as const;
export type ScreeningInfoTextField = (typeof SCREENING_INFO_TEXT_FIELDS)[number];

/** The member page's path; the confirmation email links here too. */
export { SCREENING_INFO_PATH } from '../paths';

// --- Duty clearance, member view and standards (owner, 2026-12-14) ---

/** Every duty requirement that applies is met, one is not, or none applies. */
export const DutyClearance = {
  CLEARED: 'cleared',
  NOT_CLEARED: 'not_cleared',
  NOT_APPLICABLE: 'not_applicable',
} as const;
export type DutyClearance = (typeof DutyClearance)[keyof typeof DutyClearance];

/** What a member is shown about their own screenings; the department chooses. */
export const MemberView = {
  DETERMINATION: 'determination',
  STANDING: 'standing',
  FULL: 'full',
} as const;
export type MemberView = (typeof MemberView)[keyof typeof MemberView];

export const MEMBER_VIEW_OPTIONS: { value: MemberView; label: string; description: string }[] = [
  {
    value: MemberView.DETERMINATION,
    label: 'Determination only',
    description:
      'Members see only whether they are cleared for duty. They cannot book or record their own physicals; your medical officer does.',
  },
  {
    value: MemberView.STANDING,
    label: 'Requirements and due dates',
    description:
      'Members see each requirement that applies to them, when it is due, and can book or record their own physicals. No results.',
  },
  {
    value: MemberView.FULL,
    label: 'Full record',
    description: 'Everything above, plus their own screening records with results, provider and notes.',
  },
];

export interface MedicalScreeningSettings {
  member_view: MemberView;
}

export interface StandardComponent {
  key: string;
  name: string;
  screening_type: ScreeningType;
  description: string;
  frequency_months: number | null;
  /** The requirement this department adopted it as, or null. */
  adopted_requirement_id: string | null;
}

export interface ScreeningStandard {
  key: string;
  name: string;
  reference: string;
  note: string;
  components: StandardComponent[];
}

export interface StandardAdoption {
  components: { key: string; required_for_duty: boolean }[];
}

export interface StandardAdoptionResult {
  created: ScreeningRequirement[];
  skipped: string[];
}

/** The member in one seat that needs medical clearance, and whether they are cleared on the shift's date. */
export interface SeatClearance {
  assignment_id: string;
  user_id: string;
  position: string;
  state: DutyClearance;
}

/**
 * `GET /medical-screening/shifts/{id}/clearance` (medical_screening.view). Empty
 * `seats` while enforcement is off or no seat on the shift is gated.
 */
export interface ShiftClearance {
  enforcement: 'off' | 'warn' | 'block';
  seats: SeatClearance[];
}
