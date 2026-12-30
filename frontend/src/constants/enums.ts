/**
 * Centralized Constants & Enums
 *
 * Single source of truth for status values, types, and categories.
 * Use these constants instead of string literals throughout the frontend.
 */

// ============================================
// NFC Tag Targets
// ============================================
/**
 * The destinations an NFC tag is allowed to point at. Every entry has a
 * matching spec in `constants/nfc.ts`; a tag naming anything else is refused
 * rather than followed, so this list is the whole reachable surface.
 */
export const NfcTagTarget = {
  EVENT_CHECK_IN: 'event-check-in',
  ADMIN_HOURS_CLOCK_IN: 'admin-hours-clock-in',
  SHIFT_CHECK_IN: 'shift-check-in',
  ROOM_CHECK_IN: 'room-check-in',
  INVENTORY_ITEM: 'inventory-item',
} as const;
export type NfcTagTarget = (typeof NfcTagTarget)[keyof typeof NfcTagTarget];

/**
 * State of an NFC tag stuck to an inventory item. Unlike a member's card,
 * `LOST` is not terminal: the tag names a thing and grants nothing, so one
 * that turns up again can go back into service.
 */
export const InventoryNfcTagStatus = {
  ACTIVE: 'active',
  LOST: 'lost',
} as const;
export type InventoryNfcTagStatus = (typeof InventoryNfcTagStatus)[keyof typeof InventoryNfcTagStatus];

/** What an inventory NFC tag is stuck to. A tag moves only within its kind. */
export const InventoryNfcTagKind = {
  ITEM: 'item',
  STORAGE_AREA: 'storage_area',
  COMPARTMENT: 'compartment',
} as const;
export type InventoryNfcTagKind = (typeof InventoryNfcTagKind)[keyof typeof InventoryNfcTagKind];

/**
 * What a logged NFC tap did: identified an item, moved it onto a shelf, or
 * found it during a shelf audit.
 */
export const InventoryNfcScanAction = {
  LOOKUP: 'lookup',
  PUT_AWAY: 'put_away',
  AUDIT: 'audit',
  /** Not a tap: the item was created or imported, which counts as seeing it. */
  CREATED: 'created',
  /** Not a tap: the item was put away by barcode scan. */
  BARCODE_PUT_AWAY: 'barcode_put_away',
} as const;
export type InventoryNfcScanAction = (typeof InventoryNfcScanAction)[keyof typeof InventoryNfcScanAction];

/** How often a storage area should be audited by NFC tap. */
export const InventoryAuditFrequency = {
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  YEARLY: 'yearly',
} as const;
export type InventoryAuditFrequency = (typeof InventoryAuditFrequency)[keyof typeof InventoryAuditFrequency];

/** What a shelf audit found for one item. Missing items are only ever listed. */
export const InventoryNfcAuditResult = {
  FOUND: 'found',
  MISSING: 'missing',
  UNEXPECTED: 'unexpected',
} as const;
export type InventoryNfcAuditResult = (typeof InventoryNfcAuditResult)[keyof typeof InventoryNfcAuditResult];

// ============================================
// NFC ID Cards (member credentials)
// ============================================
/**
 * Lifecycle of a card issued to a member. Distinct from `NfcTagTarget` above:
 * that names where a *destination* tag points, this is the state of a card
 * that identifies a person.
 *
 * `LOST` is terminal and never returns to `ACTIVE` — whoever picked the card
 * up can still tap it — so a replacement is a new registration.
 */
export const NfcCardStatus = {
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  LOST: 'lost',
  REVOKED: 'revoked',
} as const;
export type NfcCardStatus = (typeof NfcCardStatus)[keyof typeof NfcCardStatus];

/**
 * How a card was bound to its member.
 *
 * Decides what a replacement looks like: a `SERIAL` card is a printed ID card
 * whose only identifier is the chip's own serial — nothing was written to it,
 * and it cannot be reissued to somebody else. A `WRITTEN` card is a blank tag
 * an officer wrote a generated code onto, which can be rewritten and reused.
 */
export const NfcCredentialType = {
  SERIAL: 'serial',
  WRITTEN: 'written',
} as const;
export type NfcCredentialType = (typeof NfcCredentialType)[keyof typeof NfcCredentialType];

/** What a check-in station is recording attendance against. */
export const NfcCheckInTarget = {
  SHIFT: 'shift',
  EVENT: 'event',
  ADMIN_HOURS: 'admin_hours',
} as const;
export type NfcCheckInTarget = (typeof NfcCheckInTarget)[keyof typeof NfcCheckInTarget];

/** Which way a tap moves the member. `AUTO` lets one tap serve both. */
export const NfcCheckInDirection = {
  AUTO: 'auto',
  IN: 'in',
  OUT: 'out',
} as const;
export type NfcCheckInDirection = (typeof NfcCheckInDirection)[keyof typeof NfcCheckInDirection];

/** Outcome of a tap, as the station screen renders it. */
export const NfcCheckInStatus = {
  CHECKED_IN: 'checked_in',
  CHECKED_OUT: 'checked_out',
  ALREADY_CHECKED_IN: 'already_checked_in',
  ALREADY_CHECKED_OUT: 'already_checked_out',
  UNKNOWN_CARD: 'unknown_card',
  CARD_INACTIVE: 'card_inactive',
  MEMBER_INACTIVE: 'member_inactive',
  REFUSED: 'refused',
} as const;
export type NfcCheckInStatus = (typeof NfcCheckInStatus)[keyof typeof NfcCheckInStatus];

/** Which kind of reader a card tap came through: a staffed station or a room's public kiosk. */
export const NfcTapSource = {
  STATION: 'station',
  KIOSK: 'kiosk',
} as const;
export type NfcTapSource = (typeof NfcTapSource)[keyof typeof NfcTapSource];

/** Badge classes per card status, matching the status-colour maps below. */
export const NFC_CARD_STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
  suspended: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
  lost: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400',
  revoked: 'bg-theme-surface-secondary text-theme-text-secondary',
};

/**
 * A member's Google Workspace account, created when they were converted from
 * an applicant. `linked_existing`: the address already belonged to an account,
 * which The Logbook recorded and never modified.
 */
export const GoogleAccountStatus = {
  PENDING: 'pending',
  CREATED: 'created',
  LINKED_EXISTING: 'linked_existing',
  FAILED: 'failed',
} as const;
export type GoogleAccountStatus = (typeof GoogleAccountStatus)[keyof typeof GoogleAccountStatus];

export const GOOGLE_ACCOUNT_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
  created: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
  linked_existing: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400',
  failed: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400',
};

/** Why a member is not cleared to staff. `on_leave` is read from the leave record. */
export const ClearanceReason = {
  IN_TRAINING: 'in_training',
  ON_LEAVE: 'on_leave',
  OUT_OF_COMPLIANCE: 'out_of_compliance',
  OFFICER_DECISION: 'officer_decision',
} as const;
export type ClearanceReason = (typeof ClearanceReason)[keyof typeof ClearanceReason];

/** Worded as the member's email words them (staffing_clearance_notices.py). */
export const CLEARANCE_REASON_LABELS: Record<ClearanceReason, string> = {
  in_training: 'Still in training',
  on_leave: 'On a leave of absence',
  out_of_compliance: 'Out of compliance',
  officer_decision: "An officer's decision",
};

// ============================================
// User / Member Status
// ============================================
export const UserStatus = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  SUSPENDED: 'suspended',
  PROBATIONARY: 'probationary',
  LEAVE: 'leave',
  RETIRED: 'retired',
  DROPPED_VOLUNTARY: 'dropped_voluntary',
  DROPPED_INVOLUNTARY: 'dropped_involuntary',
  ARCHIVED: 'archived',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

/**
 * How an account status reads on screen, in the roster's own words: the
 * stored values are identifiers, and `leave` or `dropped_voluntary` printed
 * as-is is not something to put on a member's ID card.
 */
export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  active: 'Active',
  inactive: 'Inactive',
  suspended: 'Suspended',
  probationary: 'Probationary',
  leave: 'On Leave',
  retired: 'Retired',
  dropped_voluntary: 'Dropped (voluntary)',
  dropped_involuntary: 'Dropped (involuntary)',
  archived: 'Archived',
};

/** The label for a stored account status; an unknown value is shown as sent, underscores spaced. */
export function userStatusLabel(status: string): string {
  return USER_STATUS_LABELS[status as UserStatus] ?? status.replace(/_/g, ' ');
}

/**
 * Statuses whose holder is a current member: signs in, is scheduled, trains.
 * Mirrors `ACTIVE_ACCOUNT_STATUSES` in `backend/app/models/user.py`. A
 * probationary member is on the roster today, not a former one, so a list of
 * who takes part asks `isActiveAccount`, never `status === UserStatus.ACTIVE`.
 */
export const ACTIVE_ACCOUNT_STATUSES: readonly UserStatus[] = [UserStatus.ACTIVE, UserStatus.PROBATIONARY];

export function isActiveAccount(status: string | null | undefined): boolean {
  return !!status && (ACTIVE_ACCOUNT_STATUSES as readonly string[]).includes(status);
}

/**
 * Statuses of somebody still in the department, whether or not they can take
 * part today. Mirrors `CURRENT_MEMBER_STATUSES` in `backend/app/models/user.py`:
 * dropped, retired and archived members have left (owner decision,
 * 2026-12-20), so they are not counted in a roster's total and a member
 * without members.manage is never sent them.
 */
export const CURRENT_MEMBER_STATUSES: readonly UserStatus[] = [
  ...ACTIVE_ACCOUNT_STATUSES,
  UserStatus.INACTIVE,
  UserStatus.LEAVE,
  UserStatus.SUSPENDED,
];

export function isCurrentMember(status: string | null | undefined): boolean {
  return !!status && (CURRENT_MEMBER_STATUSES as readonly string[]).includes(status);
}

/** Dropped, voluntarily or not: the members only membership managers see. */
export const DROPPED_STATUSES: readonly UserStatus[] = [UserStatus.DROPPED_VOLUNTARY, UserStatus.DROPPED_INVOLUNTARY];

/** Statuses in which a member is away from the department (time not counted as service). */
export const SEPARATED_STATUSES: readonly UserStatus[] = [
  UserStatus.DROPPED_VOLUNTARY,
  UserStatus.DROPPED_INVOLUNTARY,
  UserStatus.RETIRED,
  UserStatus.ARCHIVED,
];

/**
 * Statuses the backend lets an officer anonymize a member from — mirrors
 * `_DEPARTED_STATUSES` in `member_anonymization_service.py`, which refuses
 * every other status, so offering the action for one would only fail. Unlike
 * SEPARATED_STATUSES it excludes Retired.
 */
export const ANONYMIZABLE_STATUSES: readonly UserStatus[] = [
  UserStatus.DROPPED_VOLUNTARY,
  UserStatus.DROPPED_INVOLUNTARY,
  UserStatus.ARCHIVED,
];

/** How a returning member's earlier stints count toward length of service. */
export const RejoinServiceCredit = {
  CONTINUE: 'continue',
  RESTART: 'restart',
} as const;
export type RejoinServiceCredit = (typeof RejoinServiceCredit)[keyof typeof RejoinServiceCredit];

/** How a closed service stint ended. */
export const SeparationStatus = {
  DROPPED_VOLUNTARY: 'dropped_voluntary',
  DROPPED_INVOLUNTARY: 'dropped_involuntary',
  RETIRED: 'retired',
} as const;
export type SeparationStatus = (typeof SeparationStatus)[keyof typeof SeparationStatus];

// ============================================
// Election Status
// ============================================
export const ElectionStatus = {
  DRAFT: 'draft',
  NOMINATIONS: 'nominations',
  OPEN: 'open',
  CLOSED: 'closed',
  CANCELLED: 'cancelled',
} as const;
export type ElectionStatus = (typeof ElectionStatus)[keyof typeof ElectionStatus];

/** Lifecycle of a background ballot send (backend BallotSendJobStatus). */
export const BallotSendJobStatus = {
  QUEUED: 'queued',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;
export type BallotSendJobStatus = (typeof BallotSendJobStatus)[keyof typeof BallotSendJobStatus];

/** What a background send mails (backend BallotSendJobKind). */
export const BallotSendJobKind = {
  BALLOTS: 'ballots',
  REMINDER: 'reminder',
  PACKAGE: 'package',
  ANNOUNCEMENT: 'announcement',
} as const;
export type BallotSendJobKind = (typeof BallotSendJobKind)[keyof typeof BallotSendJobKind];

// ============================================
// RSVP Status
// ============================================
export const RSVPStatus = {
  GOING: 'going',
  NOT_GOING: 'not_going',
  MAYBE: 'maybe',
  WAITLISTED: 'waitlisted',
} as const;
export type RSVPStatus = (typeof RSVPStatus)[keyof typeof RSVPStatus];

// ============================================
// Attendance Petition Status
// ============================================
export const AttendancePetitionStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn',
} as const;
export type AttendancePetitionStatus = (typeof AttendancePetitionStatus)[keyof typeof AttendancePetitionStatus];

// ============================================
// Event Types
// ============================================
export const EventType = {
  BUSINESS_MEETING: 'business_meeting',
  PUBLIC_EDUCATION: 'public_education',
  TRAINING: 'training',
  SOCIAL: 'social',
  FUNDRAISER: 'fundraiser',
  CEREMONY: 'ceremony',
  RECRUITMENT: 'recruitment',
  OTHER: 'other',
} as const;
export type EventType = (typeof EventType)[keyof typeof EventType];

// ============================================
// Form Status
// ============================================
export const FormStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  ARCHIVED: 'archived',
} as const;
export type FormStatus = (typeof FormStatus)[keyof typeof FormStatus];

export const FORM_STATUS_LABELS: Readonly<Record<string, string>> = {
  [FormStatus.DRAFT]: 'Draft',
  [FormStatus.PUBLISHED]: 'Published',
  [FormStatus.ARCHIVED]: 'Archived',
};

// ============================================
// Field Types
// ============================================
export const FieldType = {
  TEXT: 'text',
  TEXTAREA: 'textarea',
  NUMBER: 'number',
  EMAIL: 'email',
  PHONE: 'phone',
  DATE: 'date',
  TIME: 'time',
  DATETIME: 'datetime',
  SELECT: 'select',
  MULTISELECT: 'multiselect',
  CHECKBOX: 'checkbox',
  RADIO: 'radio',
  FILE: 'file',
  SIGNATURE: 'signature',
  SECTION_HEADER: 'section_header',
  MEMBER_LOOKUP: 'member_lookup',
} as const;
export type FieldType = (typeof FieldType)[keyof typeof FieldType];

// ============================================
// Ballot Item Types (BallotItem.type field)
// ============================================
export const BallotItemType = {
  MEMBERSHIP_APPROVAL: 'membership_approval',
  OFFICER_ELECTION: 'officer_election',
  GENERAL_VOTE: 'general_vote',
} as const;
export type BallotItemType = (typeof BallotItemType)[keyof typeof BallotItemType];

// ============================================
// Ballot / Vote Types (BallotItem.vote_type field)
// ============================================
export const VoteType = {
  APPROVAL: 'approval',
  CANDIDATE_SELECTION: 'candidate_selection',
} as const;
export type VoteType = (typeof VoteType)[keyof typeof VoteType];

// ============================================
// Voting Method (Election.voting_method field)
// ============================================
export const VotingMethod = {
  SIMPLE_MAJORITY: 'simple_majority',
  RANKED_CHOICE: 'ranked_choice',
  APPROVAL: 'approval',
  SUPERMAJORITY: 'supermajority',
} as const;
export type VotingMethod = (typeof VotingMethod)[keyof typeof VotingMethod];

// ============================================
// Victory Condition (Election.victory_condition field)
// ============================================
export const VictoryCondition = {
  MOST_VOTES: 'most_votes',
  MAJORITY: 'majority',
  SUPERMAJORITY: 'supermajority',
  TWO_THIRDS: 'two_thirds',
  THRESHOLD: 'threshold',
} as const;
export type VictoryCondition = (typeof VictoryCondition)[keyof typeof VictoryCondition];

// ============================================
// Attendance Rule Mode (Election.eligibility_rules.attendance.mode)
// ============================================
export const AttendanceRuleMode = {
  NONE: 'none',
  COUNT: 'count',
  PERCENT: 'percent',
} as const;
export type AttendanceRuleMode = (typeof AttendanceRuleMode)[keyof typeof AttendanceRuleMode];

// ============================================
// Waiting Period Mode (ElectionEligibilityRules.waiting_periods[type].mode)
// ============================================
export const WaitingPeriodMode = {
  NONE: 'none',
  NEVER: 'never',
  MONTHS: 'months',
} as const;
export type WaitingPeriodMode = (typeof WaitingPeriodMode)[keyof typeof WaitingPeriodMode];

// ============================================
// Member Voter Type — the key a waiting period is set for. Class first
// (administrative, social), else status. Mirrors backend VOTER_TYPE_KEYS.
// ============================================
export const MemberVoterType = {
  ADMINISTRATIVE: 'administrative',
  SOCIAL: 'social',
  REGULAR: 'regular',
  LIFE: 'life',
  PROBATIONARY: 'probationary',
  RETIRED: 'retired',
  HONORARY: 'honorary',
  JUNIOR: 'junior',
} as const;
export type MemberVoterType = (typeof MemberVoterType)[keyof typeof MemberVoterType];

// ============================================
// Wait Counted From (TypeRule.wait.counted_from) — when a per-type waiting
// period starts: when the member became that type, or when they joined.
// ============================================
export const WaitCountedFrom = {
  TYPE: 'type',
  JOINED: 'joined',
} as const;
export type WaitCountedFrom = (typeof WaitCountedFrom)[keyof typeof WaitCountedFrom];

// ============================================
// Meeting Kind (Election.meeting_kind) — which eligibility defaults it copies
// ============================================
export const MeetingKind = {
  REGULAR: 'regular',
  ANNUAL: 'annual',
  BYLAWS: 'bylaws',
  SPECIAL: 'special',
} as const;
export type MeetingKind = (typeof MeetingKind)[keyof typeof MeetingKind];

// ============================================
// Ballot Choice (voter action on a ballot item)
// ============================================
export const BallotChoice = {
  APPROVE: 'approve',
  DENY: 'deny',
  ABSTAIN: 'abstain',
  WRITE_IN: 'write_in',
} as const;
export type BallotChoice = (typeof BallotChoice)[keyof typeof BallotChoice];

// ============================================
// Runoff Type (Election.runoff_type field)
// ============================================
export const RunoffType = {
  TOP_TWO: 'top_two',
  ELIMINATE_LOWEST: 'eliminate_lowest',
} as const;
export type RunoffType = (typeof RunoffType)[keyof typeof RunoffType];

// ============================================
// Quorum Type (Election.quorum_type field)
// ============================================
export const QuorumType = {
  NONE: 'none',
  PERCENTAGE: 'percentage',
  COUNT: 'count',
} as const;
export type QuorumType = (typeof QuorumType)[keyof typeof QuorumType];

// ============================================
// Onboarding / Connection Status
// ============================================
export const ConnectionStatus = {
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  ERROR: 'error',
  CHECKING: 'checking',
} as const;
export type ConnectionStatus = (typeof ConnectionStatus)[keyof typeof ConnectionStatus];

export const FeatureStatus = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;
export type FeatureStatus = (typeof FeatureStatus)[keyof typeof FeatureStatus];

// ============================================
// Health Status
// ============================================
export const HealthStatus = {
  HEALTHY: 'healthy',
  UNHEALTHY: 'unhealthy',
  DEGRADED: 'degraded',
} as const;
export type HealthStatus = (typeof HealthStatus)[keyof typeof HealthStatus];

// ============================================
// Membership Type
// ============================================
export const MembershipType = {
  PROSPECTIVE: 'prospective',
  PROBATIONARY: 'probationary',
  ACTIVE: 'active',
  LIFE: 'life',
  RETIRED: 'retired',
  HONORARY: 'honorary',
  ADMINISTRATIVE: 'administrative',
} as const;
export type MembershipType = (typeof MembershipType)[keyof typeof MembershipType];

/**
 * Display labels for the built-in membership types. `membership_type` also
 * holds org-configured tier ids (`senior`, …), so callers fall back to the
 * humanized raw value: `MEMBERSHIP_TYPE_LABELS[t] ?? t.replace(/_/g, ' ')`.
 */
export const MEMBERSHIP_TYPE_LABELS: Record<string, string> = {
  prospective: 'Prospective',
  probationary: 'Probationary',
  active: 'Active',
  life: 'Life',
  retired: 'Retired',
  honorary: 'Honorary',
  administrative: 'Administrative',
};

// ============================================
// Member Class and Status
// ============================================
// The two independent facts `MembershipType` fuses into one value: what kind of
// member somebody is, and where they sit on the membership ladder. Mirrors
// `MemberClass` / `MemberStatus` in backend/app/utils/membership.py, which is
// the authority whenever the pair and the legacy value disagree.
export const MemberClass = {
  OPERATIONAL: 'operational',
  ADMINISTRATIVE: 'administrative',
  SOCIAL: 'social',
} as const;
export type MemberClass = (typeof MemberClass)[keyof typeof MemberClass];

export const MemberStatus = {
  PROSPECTIVE: 'prospective',
  PROBATIONARY: 'probationary',
  REGULAR: 'regular',
  LIFE: 'life',
  RETIRED: 'retired',
  HONORARY: 'honorary',
  JUNIOR: 'junior',
} as const;
export type MemberStatus = (typeof MemberStatus)[keyof typeof MemberStatus];

// ============================================
// Position Kind
// ============================================
// What a position is. Mirrors POSITION_KINDS in backend/app/core/permissions.py.
export const PositionKind = {
  OFFICE: 'office',
  COMMITTEE: 'committee',
  SYSTEM: 'system',
} as const;
export type PositionKind = (typeof PositionKind)[keyof typeof PositionKind];

export const MEMBER_CLASS_LABELS: Record<MemberClass, string> = {
  operational: 'Operational',
  administrative: 'Administrative',
  social: 'Social',
};

/**
 * Labels for the built-in ladder statuses. `member_status` also holds the
 * department's own tier ids (`senior`), whose display name lives in the tier
 * config; `memberStatusLabel` in `utils/membership.ts` resolves those.
 */
export const MEMBER_STATUS_LABELS: Record<MemberStatus, string> = {
  prospective: 'Prospective',
  probationary: 'Probationary',
  regular: 'Regular',
  life: 'Life',
  retired: 'Retired',
  honorary: 'Honorary',
  junior: 'Junior',
};

// ============================================
// Pipeline / Applicant Stage Types
// ============================================
export const StageType = {
  FORM_SUBMISSION: 'form_submission',
  DOCUMENT_UPLOAD: 'document_upload',
  ELECTION_VOTE: 'election_vote',
  MANUAL_APPROVAL: 'manual_approval',
  MEETING: 'meeting',
  STATUS_PAGE_TOGGLE: 'status_page_toggle',
  AUTOMATED_EMAIL: 'automated_email',
  REFERENCE_CHECK: 'reference_check',
  CHECKLIST: 'checklist',
  INTERVIEW_REQUIREMENT: 'interview_requirement',
  MULTI_APPROVAL: 'multi_approval',
  MEDICAL_SCREENING: 'medical_screening',
  FOLLOW_UP_FORM: 'follow_up_form',
} as const;
export type StageType = (typeof StageType)[keyof typeof StageType];

// ============================================
// Applicant Status
// ============================================
export const ApplicantStatus = {
  ACTIVE: 'active',
  ON_HOLD: 'on_hold',
  WITHDRAWN: 'withdrawn',
  CONVERTED: 'converted',
  REJECTED: 'rejected',
  INACTIVE: 'inactive',
} as const;
export type ApplicantStatus = (typeof ApplicantStatus)[keyof typeof ApplicantStatus];

// ============================================
// Check-in Window Type
// ============================================
export const CheckInWindowType = {
  FLEXIBLE: 'flexible',
  STRICT: 'strict',
  WINDOW: 'window',
} as const;
export type CheckInWindowType = (typeof CheckInWindowType)[keyof typeof CheckInWindowType];

// ============================================
// Training Submission Status
// ============================================
export const SubmissionStatus = {
  DRAFT: 'draft',
  PENDING_REVIEW: 'pending_review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  REVISION_REQUESTED: 'revision_requested',
} as const;
export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus];

// ============================================
// Training — Practical Skills Method
// ============================================
/** Which practical-skills system a department runs; the other is hidden. */
export const PracticalSkillsMethod = {
  SKILLS_TESTING: 'skills_testing',
  SHIFT_SIGNOFFS: 'shift_signoffs',
} as const;
export type PracticalSkillsMethod = (typeof PracticalSkillsMethod)[keyof typeof PracticalSkillsMethod];

// ============================================
// Training — Record Source
// ============================================
/**
 * Where a training record came from. The server decides it
 * (`app/services/training_record_source.py`) and sends the label to show.
 */
export const TrainingRecordSource = {
  PROVIDER: 'provider',
  IMPORTED: 'imported',
  LOGBOOK: 'logbook',
} as const;
export type TrainingRecordSource = (typeof TrainingRecordSource)[keyof typeof TrainingRecordSource];

// ============================================
// Scheduling — Assignment Status
// ============================================
export const AssignmentStatus = {
  ASSIGNED: 'assigned',
  CONFIRMED: 'confirmed',
  DECLINED: 'declined',
  PENDING: 'pending',
  CANCELLED: 'cancelled',
  NO_SHOW: 'no_show',
} as const;
export type AssignmentStatus = (typeof AssignmentStatus)[keyof typeof AssignmentStatus];

// ============================================
// Scheduling — Swap / Time-Off Request Status
// ============================================
export const RequestStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  CANCELLED: 'cancelled',
} as const;
export type RequestStatus = (typeof RequestStatus)[keyof typeof RequestStatus];

// ============================================
// Scheduling — Position Labels
// ============================================
/**
 * Support code the backend attaches when a driver assignment is refused for a
 * missing EVOC certification (see docs/ERROR_CODES.md). The UI keys its offer
 * to request an exception off this rather than the message text.
 */
export const DRIVER_NOT_QUALIFIED_CODE = 'LB-SCHED-001';

/**
 * Support code for a two-way shift exchange whose members are not both
 * qualified for the seat they would take. The approve flow keys its
 * "approve anyway" offer off this, not the message text.
 */
export const EXCHANGE_NOT_QUALIFIED_CODE = 'LB-SCHED-002';

/**
 * Support code for an officer assignment to a department's own seat that no
 * rank, certification, training program or open position grants. A
 * scheduling manager's assign flow keys its officer-override offer off this.
 */
export const SEAT_NOT_GRANTED_CODE = 'LB-SCHED-004';

/**
 * Support code for an officer assignment to a seat the department requires
 * medical clearance for, under block enforcement, of a member who is not
 * cleared on the shift's date. A scheduling manager's assign flow keys its
 * override offer off this. The refusal deliberately does not say "medical":
 * it reaches schedulers who may not see members' medical status.
 */
export const SEAT_REQUIREMENT_NOT_MET_CODE = 'LB-SCHED-005';

/** How a department enforces medical clearance on the seats it marks. */
export const MedicalClearanceEnforcement = {
  OFF: 'off',
  WARN: 'warn',
  BLOCK: 'block',
} as const;
export type MedicalClearanceEnforcement =
  (typeof MedicalClearanceEnforcement)[keyof typeof MedicalClearanceEnforcement];

// The qualification a course certifies its holder in. Values must match
// QUALIFICATIONS in backend/app/services/qualification_service.py — a course
// that names a code the backend does not know grants nothing, so a test parses
// this list and asserts the two agree rather than letting it 422 on save.
//
// These are qualifications, not shift seats: which seats a qualification
// clears is the backend's business (a Paramedic clears both the medic seat and
// the EMS one), and duplicating that mapping here is how the two drift.
export const COURSE_QUALIFICATIONS: { value: string; label: string }[] = [
  { value: 'firefighter_i', label: 'Firefighter I' },
  { value: 'firefighter_ii', label: 'Firefighter II' },
  { value: 'driver_operator', label: 'Driver / Operator' },
  { value: 'emt', label: 'EMT' },
  { value: 'aemt', label: 'Advanced EMT' },
  { value: 'paramedic', label: 'Paramedic' },
  // Cleared to lead a crew without an officer rank: the acting-officer / AIC
  // card. Clears the officer, captain and lieutenant seats.
  { value: 'officer_in_charge', label: 'Officer in Charge' },
  // The trainer designations: the qualified member in the real seat while a
  // trainee rides the training seat beside it. Each includes its own seat.
  { value: 'driver_trainer', label: 'Driver Trainer' },
  { value: 'officer_trainer', label: 'Officer Trainer' },
];

/**
 * The built-in crew seats, keyed by the canonical token the signup API
 * grants against. Keys mirror CANONICAL_POSITIONS in
 * `backend/app/utils/positions.py`, one entry per seat — the `EMS` and `EMT`
 * alias keys that used to sit alongside `ems` made this map three seats where
 * the department has one, and `Object.entries` over it offered "EMT" three
 * times in the assign dropdown, two of them tokens no member can be signed up
 * as.
 *
 * Resolve a stored value through `positionLabel()`
 * (`modules/scheduling/utils/positionLabels.ts`) rather than indexing this map
 * directly: it folds those aliases, so a legacy row still names its seat, and
 * it knows the seats a department defined itself, which are not in here.
 */
export const POSITION_LABELS: Record<string, string> = {
  officer: 'Officer',
  driver: 'Driver/Operator',
  firefighter: 'Firefighter',
  ems: 'EMT',
  paramedic: 'Paramedic',
  captain: 'Captain',
  lieutenant: 'Lieutenant',
  probationary: 'Probationary',
  volunteer: 'Volunteer',
  other: 'Other',
};

// ============================================
// Scheduling — Status Badge Colors
// ============================================
export const ASSIGNMENT_STATUS_COLORS: Record<string, string> = {
  assigned: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  confirmed: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  declined: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
  pending: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  cancelled: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
  no_show: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
  // Synthetic status for past shifts derived from attendance records when no
  // ShiftAssignment row exists (e.g. walk-on attendance).
  completed: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/20',
};

export const REQUEST_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  denied: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  cancelled: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
};

/**
 * Where a shift's crew is while on duty. `on_call` is a recall shift: at home,
 * responding if paged. Both count toward shift hours.
 */
export const ShiftDutyType = {
  IN_STATION: 'in_station',
  ON_CALL: 'on_call',
} as const;
export type ShiftDutyType = (typeof ShiftDutyType)[keyof typeof ShiftDutyType];

/**
 * Historical data import: what a row's hours become. `ignore` drops a column.
 */
export const HistoricalRecordType = {
  SHIFT: 'shift',
  ON_CALL: 'on_call',
  TRAINING: 'training',
  ADMIN: 'admin',
  IGNORE: 'ignore',
} as const;
export type HistoricalRecordType = (typeof HistoricalRecordType)[keyof typeof HistoricalRecordType];

/** Shift history import: a draft under review, or committed to the schedule. */
export const HISTORY_IMPORT_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  committed: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
};

/**
 * How a name, unit or seat in an import file was resolved. Settled states
 * (matched, mapped, create) read green or blue; ones that still need the
 * reviewer read amber or red.
 */
export const HISTORY_IMPORT_RESOLUTION_COLORS: Record<string, string> = {
  matched: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  mapped: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  create: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  conflict: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
  ambiguous: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  unmatched: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
};

// ============================================
// Inventory — Item Condition
// ============================================

/** All condition options for admin/edit forms (includes out_of_service and retired). */
export const ITEM_CONDITION_OPTIONS = [
  { value: 'excellent', label: 'Excellent' },
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair' },
  { value: 'poor', label: 'Poor' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'out_of_service', label: 'Out of Service' },
  { value: 'retired', label: 'Retired' },
] as const;

/** Condition options for return workflows (no out_of_service). */
export const RETURN_CONDITION_OPTIONS = [
  { value: 'excellent', label: 'Excellent' },
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair' },
  { value: 'poor', label: 'Poor' },
  { value: 'damaged', label: 'Damaged' },
] as const;

// ============================================
// NFPA 1851/1852 Compliance
// ============================================

// ============================================
// IP Exception Approval Status
// ============================================
export const IPExceptionApprovalStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
} as const;
export type IPExceptionApprovalStatus = (typeof IPExceptionApprovalStatus)[keyof typeof IPExceptionApprovalStatus];

// W74: the tables printed the raw code ("pending").
/** What each Claude (MCP) connection scope allows, in the consent screen's terms. */
const MCP_SCOPE_LABELS: Record<string, string> = {
  'mcp:read': 'read records',
  'mcp:write': 'create drafts and requests',
  'mcp:finance': 'read finance totals',
  'mcp:medical_screening': 'read medical screening status',
};

/** A connection's scopes as one phrase: "Read records, read finance totals". */
export const describeMcpScopes = (scopes: readonly string[]): string => {
  const phrase = scopes.map((scope) => MCP_SCOPE_LABELS[scope] ?? scope).join(', ');
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
};

export const IP_EXCEPTION_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
  revoked: 'Revoked',
};

export const IP_EXCEPTION_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  rejected: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  expired: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/20',
  revoked: 'bg-orange-500/10 text-orange-900 dark:text-orange-300 border-orange-500/20',
};

// ============================================
// IP Exception Use Case
// ============================================
export const IPExceptionUseCase = {
  TRAVEL: 'travel',
  REMOTE_WORK: 'remote_work',
  VPN: 'vpn',
  PARTNER_ACCESS: 'partner_access',
  OTHER: 'other',
} as const;
export type IPExceptionUseCase = (typeof IPExceptionUseCase)[keyof typeof IPExceptionUseCase];

export const IP_EXCEPTION_USE_CASE_LABELS: Record<string, string> = {
  travel: 'Travel',
  remote_work: 'Remote Work',
  vpn: 'VPN',
  partner_access: 'Partner Access',
  other: 'Other',
};

export const COUNTRY_RISK_LEVEL_COLORS: Record<string, string> = {
  low: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  medium: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  high: 'bg-orange-500/10 text-orange-800 dark:text-orange-400 border-orange-500/20',
  critical: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
};

// ============================================
// Multi-Class Courses (Syllabus & Cohorts)
// ============================================

/** Lifecycle of one scheduled run of a multi-class course. */
export const CohortStatus = {
  DRAFT: 'draft',
  SCHEDULED: 'scheduled',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type CohortStatus = (typeof CohortStatus)[keyof typeof CohortStatus];

/**
 * Display names for `TrainingType`.
 *
 * Two divergent copies of this map used to live in CourseLibraryPicker and
 * ReviewSubmissionsPage — one saying "Skills practice", the other "Skills
 * Practice" — while the course preview card on the Create Training Session
 * wizard rendered the raw value and showed "Type: skills_practice" to the
 * user. One map, here with the other label maps.
 */
export const TRAINING_TYPE_LABELS: Record<string, string> = {
  certification: 'Certification',
  continuing_education: 'Continuing Education',
  skills_practice: 'Skills Practice',
  orientation: 'Orientation',
  refresher: 'Refresher',
  specialty: 'Specialty',
  policy_acknowledgment: 'Policy Acknowledgment',
};

export const COHORT_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const COHORT_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/20',
  scheduled: 'bg-blue-500/10 text-blue-900 dark:text-blue-300 border-blue-500/20',
  in_progress: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  completed: 'bg-purple-500/10 text-purple-900 dark:text-purple-300 border-purple-500/20',
  cancelled: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
};

/** Status of a single scheduled class within a cohort. */
export const CohortClassStatus = {
  SCHEDULED: 'scheduled',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;
export type CohortClassStatus = (typeof CohortClassStatus)[keyof typeof CohortClassStatus];

export const COHORT_CLASS_STATUS_COLORS: Record<string, string> = {
  scheduled: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  completed: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  cancelled: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
};

/** Human-readable labels for a cohort class's status. */
export const COHORT_CLASS_STATUS_LABELS: Record<string, string> = {
  [CohortClassStatus.SCHEDULED]: 'Scheduled',
  [CohortClassStatus.COMPLETED]: 'Completed',
  [CohortClassStatus.CANCELLED]: 'Cancelled',
};

/** Status of a member on a cohort roster. */
export const CohortMemberStatus = {
  ACTIVE: 'active',
  WITHDRAWN: 'withdrawn',
  COMPLETED: 'completed',
} as const;
export type CohortMemberStatus = (typeof CohortMemberStatus)[keyof typeof CohortMemberStatus];

/** Human-readable labels for a member's place on a cohort roster. */
export const COHORT_MEMBER_STATUS_LABELS: Record<string, string> = {
  [CohortMemberStatus.ACTIVE]: 'Active',
  [CohortMemberStatus.WITHDRAWN]: 'Withdrawn',
  [CohortMemberStatus.COMPLETED]: 'Completed',
};

export const COHORT_MEMBER_STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  withdrawn: 'bg-gray-500/10 text-gray-700 dark:text-gray-400 border-gray-500/20',
  completed: 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20',
};

/**
 * How a computed class date is adjusted when it lands on a day the course
 * does not meet.
 */
export const DateRollPolicy = {
  NONE: 'none',
  NEXT_BUSINESS_DAY: 'next_business_day',
  NEXT_MEETING_DAY: 'next_meeting_day',
} as const;
export type DateRollPolicy = (typeof DateRollPolicy)[keyof typeof DateRollPolicy];

// ============================================
// Training Requirements
// ============================================
/**
 * Who an edit to a training requirement reaches. Mirrors
 * `RequirementChangeScope` in `app/schemas/training.py`.
 */
export const RequirementChangeScope = {
  EVERYONE: 'everyone',
  NEW_MEMBERS_ONLY: 'new_members_only',
} as const;
export type RequirementChangeScope = (typeof RequirementChangeScope)[keyof typeof RequirementChangeScope];

/**
 * How a requirement treats members who joined before its cutoff date. Derived
 * from `new_member_cutoff_date` / `existing_member_deadline` for the form; not
 * stored as such.
 */
export const ExistingMemberPolicy = {
  APPLY_TO_ALL: 'apply_to_all',
  EXEMPT: 'exempt',
  CATCH_UP: 'catch_up',
} as const;
export type ExistingMemberPolicy = (typeof ExistingMemberPolicy)[keyof typeof ExistingMemberPolicy];

export const REQUIREMENT_TYPE_LABELS: Record<string, string> = {
  hours: 'Training hours',
  shifts: 'Shifts',
  calls: 'Call responses',
  courses: 'Courses',
  skills_evaluation: 'Skills evaluation',
  knowledge_test: 'Knowledge test',
  checklist: 'Checklist',
  certification: 'Certification',
  evaluated_shifts: 'Evaluated shifts',
  transports: 'Transports',
  refusals: 'Refusals',
  evaluated_calls: 'Evaluated calls',
  session_attendance: 'Session attendance',
};

/**
 * Worded as RequirementModal's Frequency options are: "biannual" is stored
 * for a two-year cycle, and printed raw it reads as twice a year.
 */
export const REQUIREMENT_FREQUENCY_LABELS: Record<string, string> = {
  annual: 'Annual',
  biannual: 'Every 2 years',
  quarterly: 'Quarterly',
  monthly: 'Monthly',
  one_time: 'One time',
};

/** Order the requirement-type picker offers, commonest first. */
export const REQUIREMENT_TYPE_OPTIONS: { value: string; label: string }[] = [
  'hours',
  'shifts',
  'calls',
  'courses',
  'skills_evaluation',
  'knowledge_test',
  'checklist',
  'certification',
  'evaluated_shifts',
  'transports',
  'refusals',
  'evaluated_calls',
].map((value) => ({ value, label: REQUIREMENT_TYPE_LABELS[value] ?? value }));

/** Weekday numbers used by meeting patterns (0 = Monday, matching Python). */
export const MEETING_WEEKDAYS: { value: number; label: string; short: string }[] = [
  { value: 0, label: 'Monday', short: 'Mon' },
  { value: 1, label: 'Tuesday', short: 'Tue' },
  { value: 2, label: 'Wednesday', short: 'Wed' },
  { value: 3, label: 'Thursday', short: 'Thu' },
  { value: 4, label: 'Friday', short: 'Fri' },
  { value: 5, label: 'Saturday', short: 'Sat' },
  { value: 6, label: 'Sunday', short: 'Sun' },
];

// ============================================
// Member Consent (ISO/IEC 27701)
// ============================================

/**
 * One member's standing on a single consent.
 *
 * `declined` and `not_answered` are identical in effect — both mean "do not
 * use" — and are kept apart because only one of them describes a member who
 * can still be asked.
 */
export const ConsentStatus = {
  GRANTED: 'granted',
  DECLINED: 'declined',
  NOT_ANSWERED: 'not_answered',
} as const;
export type ConsentStatus = (typeof ConsentStatus)[keyof typeof ConsentStatus];

export const CONSENT_STATUS_LABELS: Record<ConsentStatus, string> = {
  granted: 'Agreed',
  declined: 'Declined',
  not_answered: 'Not answered',
};

export const CONSENT_STATUS_COLORS: Record<ConsentStatus, string> = {
  granted: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  declined: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  not_answered: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border-amber-500/20',
};

// ============================================
// Notifications
// ============================================

/**
 * Whose rows a notification send-log request addresses.
 *
 * `mine` is the server default on `GET /notifications/logs` and
 * `POST /notifications/logs/read-all`. A notification log row carries the
 * subject, body and recipient address of what was sent, so the organization
 * view is an explicit request and requires `notifications.manage` — the same
 * gate as the org-wide read-all write beside it.
 */
export const NotificationLogScope = {
  MINE: 'mine',
  ORGANIZATION: 'organization',
} as const;
export type NotificationLogScope = (typeof NotificationLogScope)[keyof typeof NotificationLogScope];

// ============================================
// Training compliance
// ============================================

/**
 * How one member × requirement cell of the compliance matrix reads.
 *
 * Presentational, but shared vocabulary: the tone decides the pill, the bar
 * colour and — via `isMetTone` — whether the cell counts toward a member's
 * met tally, so a second definition elsewhere would let two screens disagree
 * about whether the same certificate is met.
 *
 * `soon` is a certification still valid at the evaluation cutoff but expiring
 * within the renewal window; it counts as met, because it is.
 */
export const CellTone = {
  MET: 'met',
  SHORT: 'short',
  SOON: 'soon',
  LAPSED: 'lapsed',
  MISSING: 'missing',
  /**
   * An existing member's unmet requirement before its catch-up deadline: shown
   * with the deadline, counted neither met nor open — the backend's
   * `tally_standing()` leaves it out of both sides of the standing.
   */
  CATCH_UP: 'catch_up',
  /**
   * A session-attendance requirement no session of which has been held in the
   * member's window yet (backend status `not_applicable`): nothing to have
   * attended, so counted neither met nor open, like CATCH_UP (W80-9).
   */
  NOT_YET_HELD: 'not_yet_held',
  /**
   * Met because every session or month of the period was excused (owner
   * decision 2026-12-01): counted as met, like MET, but never shown as met.
   */
  EXCUSED: 'excused',
} as const;
export type CellTone = (typeof CellTone)[keyof typeof CellTone];

/**
 * A member's overall compliance standing.
 *
 * Mirrors the backend's `classify_standing()` values exactly — the matrix
 * reports whatever the server decided rather than re-deriving it, because the
 * thresholds are per-organization and per-compliance-profile. Keep the string
 * values in step with `app/services/training_compliance.py`.
 */
export const Standing = {
  COMPLIANT: 'compliant',
  AT_RISK: 'at_risk',
  NON_COMPLIANT: 'non_compliant',
  /**
   * Nothing grades this member: no requirement applies, or every one that does
   * is still in its catch-up period. Not a pass — the member is left out of
   * every compliance percentage and shown muted, with no percentage of their own.
   */
  NOT_APPLICABLE: 'not_applicable',
  /**
   * The department exempts this member. They are graded and shown with their
   * real progress, so the figures are there when the exemption ends, and
   * counted in no department figure (owner decision 2026-12-15).
   */
  EXEMPT: 'exempt',
} as const;
export type Standing = (typeof Standing)[keyof typeof Standing];

/**
 * The text colour of a figure that carries a member's standing. One map for
 * every screen that colours by the server's classification (the compliance
 * matrix, both forecast tables), so the same member reads the same on each
 * (CLAUDE.md pitfall #29). AA contrast in both themes.
 */
export const STANDING_TEXT_COLORS: Record<Standing, string> = {
  [Standing.NON_COMPLIANT]: 'text-red-700 dark:text-red-300',
  [Standing.AT_RISK]: 'text-orange-700 dark:text-orange-300',
  [Standing.COMPLIANT]: 'text-green-700 dark:text-green-300',
  [Standing.NOT_APPLICABLE]: 'text-theme-text-muted',
  [Standing.EXEMPT]: 'text-theme-text-muted',
};

// ============================================
// Email Service
// ============================================
/**
 * How a Microsoft 365 configuration authenticates to smtp.office365.com.
 *
 * Mirrors `MICROSOFT_AUTH_METHODS` in `app/utils/email_providers.py`. An
 * absent value means `APP_PASSWORD` on both sides: every row written before
 * OAuth existed signs in with a password, and reading absence as OAuth would
 * take those departments off the air on upgrade.
 *
 * `APP_PASSWORD` is Basic authentication, which Exchange Online disables by
 * default for existing tenants at the end of December 2026 and does not
 * offer to tenants created after that.
 */
export const MicrosoftAuthMethod = {
  APP_PASSWORD: 'app_password',
  OAUTH: 'oauth',
} as const;
export type MicrosoftAuthMethod = (typeof MicrosoftAuthMethod)[keyof typeof MicrosoftAuthMethod];

/**
 * How a Gmail / Google Workspace configuration authenticates. Mirrors
 * `GOOGLE_AUTH_METHODS` in `app/utils/email_providers.py`; an absent method
 * means App Password there and here.
 */
export const GoogleAuthMethod = {
  APP_PASSWORD: 'app_password',
  SERVICE_ACCOUNT: 'service_account',
} as const;
export type GoogleAuthMethod = (typeof GoogleAuthMethod)[keyof typeof GoogleAuthMethod];

/** Mirrors `EmailLinkDomainSource` in `app/schemas/organization.py`. */
export const EmailLinkDomainSource = {
  FRONTEND_URL: 'frontend_url',
  ALLOWED_ORIGINS: 'allowed_origins',
  UNRESOLVED_LOOPBACK: 'unresolved_loopback',
  OVERRIDE: 'override',
} as const;
export type EmailLinkDomainSource = (typeof EmailLinkDomainSource)[keyof typeof EmailLinkDomainSource];

// ============================================
// Suggestion boxes
// ============================================
/** Mirrors `SuggestionDisposition` in `app/models/suggestion.py`. */
export const SuggestionDisposition = {
  NEW: 'new',
  UNDER_REVIEW: 'under_review',
  ACCEPTED: 'accepted',
  IMPLEMENTED: 'implemented',
  DECLINED: 'declined',
  DUPLICATE: 'duplicate',
} as const;
export type SuggestionDisposition = (typeof SuggestionDisposition)[keyof typeof SuggestionDisposition];

export const SUGGESTION_DISPOSITION_LABELS: Record<string, string> = {
  new: 'New',
  under_review: 'Under review',
  accepted: 'Accepted',
  implemented: 'Implemented',
  declined: 'Declined',
  duplicate: 'Duplicate',
};

export const SUGGESTION_DISPOSITION_COLORS: Record<string, string> = {
  new: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  under_review: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  accepted: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  implemented: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  declined: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
  duplicate: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
};

/**
 * Whether a box accepts, requires or refuses anonymous submissions. Mirrors
 * `SuggestionAnonymityMode` in `app/models/suggestion.py`.
 */
export const SuggestionAnonymityMode = {
  ALLOWED: 'allowed',
  REQUIRED: 'required',
  DISABLED: 'disabled',
} as const;
export type SuggestionAnonymityMode = (typeof SuggestionAnonymityMode)[keyof typeof SuggestionAnonymityMode];

export const SUGGESTION_ANONYMITY_LABELS: Record<string, string> = {
  allowed: 'Submitter chooses',
  required: 'Always anonymous',
  disabled: 'Always named',
};

/**
 * The kinds of question a suggestion box can ask on submission. Mirrors
 * `IntakeQuestionType` in `app/schemas/suggestion.py`. Only `select` and
 * `radio` can route a submission to another box: a checkbox answer can name
 * several options, and so several boxes.
 */
export const SuggestionIntakeQuestionType = {
  SELECT: 'select',
  RADIO: 'radio',
  CHECKBOX: 'checkbox',
  TEXT: 'text',
  TEXTAREA: 'textarea',
  DATE: 'date',
  NUMBER: 'number',
  RATING: 'rating',
  TIME: 'time',
  MEMBER: 'member',
  APPARATUS: 'apparatus',
} as const;
export type SuggestionIntakeQuestionType =
  (typeof SuggestionIntakeQuestionType)[keyof typeof SuggestionIntakeQuestionType];

export const SUGGESTION_INTAKE_QUESTION_TYPE_LABELS: Record<string, string> = {
  select: 'Dropdown',
  radio: 'Single choice',
  checkbox: 'Checkboxes (pick any)',
  text: 'Short text',
  textarea: 'Long text',
  date: 'Date',
  number: 'Number',
  rating: 'Rating (1–5)',
  time: 'Time',
  member: 'Pick a member',
  apparatus: 'Pick a vehicle',
};

/** Which year a membership number's {YYYY} and yearly restart follow. */
export const MembershipYearBasis = {
  CALENDAR: 'calendar',
  FISCAL: 'fiscal',
} as const;
export type MembershipYearBasis = (typeof MembershipYearBasis)[keyof typeof MembershipYearBasis];

/** Which calendar year names a fiscal year that spans two of them. */
export const FiscalYearLabel = {
  END: 'end',
  START: 'start',
} as const;
export type FiscalYearLabel = (typeof FiscalYearLabel)[keyof typeof FiscalYearLabel];

/** Which way a printed CR80 ID card is laid out. */
export const IdCardOrientation = {
  LANDSCAPE: 'landscape',
  PORTRAIT: 'portrait',
} as const;
export type IdCardOrientation = (typeof IdCardOrientation)[keyof typeof IdCardOrientation];

/** Whether a printed ID card has a back (the code and a return address). */
export const IdCardSides = {
  FRONT: 'front',
  BOTH: 'both',
} as const;
export type IdCardSides = (typeof IdCardSides)[keyof typeof IdCardSides];

// ============================================
// Admin Hours
// ============================================

/** How an admin-hours entry was recorded. Mirrors `AdminHoursEntryMethod` on the backend. */
export const AdminHoursEntryMethod = {
  QR_SCAN: 'qr_scan',
  // An officer-run ID card station, kept apart from a member scanning the
  // category's QR code: a record that cannot tell the two apart claims
  // something untrue about who was standing there.
  NFC_STATION: 'nfc_station',
  MANUAL: 'manual',
  EVENT_ATTENDANCE: 'event_attendance',
  // Brought in from a previous system by Historical Data Import.
  IMPORT: 'import',
  // Credited from a CRR activity log entry.
  CRR_ACTIVITY: 'crr_activity',
} as const;
export type AdminHoursEntryMethod = (typeof AdminHoursEntryMethod)[keyof typeof AdminHoursEntryMethod];

export const ADMIN_HOURS_ENTRY_METHOD_LABELS: Record<string, string> = {
  qr_scan: 'QR Scan',
  nfc_station: 'ID Card Station',
  manual: 'Manual',
  event_attendance: 'Event Attendance',
  import: 'Imported',
  crr_activity: 'CRR Activity',
};

// ============================================
// Training compliance
// ============================================

/**
 * How a month that leave or a waiver only partly covers reduces a target.
 * Mirrors `LeaveMonthRule` in backend/app/models/compliance_config.py.
 */
export const LeaveMonthRule = {
  FULL_MONTH: 'full_month',
  PROPORTIONAL: 'proportional',
  HALF: 'half',
} as const;
export type LeaveMonthRule = (typeof LeaveMonthRule)[keyof typeof LeaveMonthRule];

// ============================================
// Session Waiver Requests (backend/app/models/attendance_waiver.py)
// ============================================
export const AttendanceWaiverStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  WITHDRAWN: 'withdrawn',
  VOIDED: 'voided',
  EXPIRED: 'expired',
} as const;
export type AttendanceWaiverStatus = (typeof AttendanceWaiverStatus)[keyof typeof AttendanceWaiverStatus];

export const ATTENDANCE_WAIVER_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  withdrawn: 'Withdrawn',
  voided: 'Voided',
  expired: 'Expired',
};

export const ATTENDANCE_WAIVER_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border-amber-500/30',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/30',
  denied: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/30',
  withdrawn: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
  voided: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
  expired: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
};

/** When a request must arrive by (`AttendanceWaiverPolicy.deadline`). */
export const AttendanceWaiverDeadline = {
  BEFORE_START: 'before_start',
  HOURS_24_AFTER_END: '24h_after_end',
  DAYS_7_AFTER_END: '7d_after_end',
} as const;
export type AttendanceWaiverDeadline = (typeof AttendanceWaiverDeadline)[keyof typeof AttendanceWaiverDeadline];

export const ATTENDANCE_WAIVER_DEADLINE_LABELS: Record<AttendanceWaiverDeadline, string> = {
  before_start: 'Before the session starts',
  '24h_after_end': 'Up to 24 hours after it ends',
  '7d_after_end': 'Up to 7 days after it ends',
};

export const AttendanceWaiverCapPeriod = {
  CALENDAR_YEAR: 'calendar_year',
  ROLLING_12_MONTHS: 'rolling_12_months',
} as const;
export type AttendanceWaiverCapPeriod = (typeof AttendanceWaiverCapPeriod)[keyof typeof AttendanceWaiverCapPeriod];

export const AttendanceWaiverReasonText = {
  OFF: 'off',
  OPTIONAL: 'optional',
  REQUIRED: 'required',
} as const;
export type AttendanceWaiverReasonText = (typeof AttendanceWaiverReasonText)[keyof typeof AttendanceWaiverReasonText];

/**
 * How an outreach request reached the department (EventRequestSource in
 * backend/app/models/event_request.py). `web` is the public form; the others
 * are entered by a coordinator, who cannot pick `web` for one.
 */
export const EventRequestSource = {
  WEB: 'web',
  PHONE: 'phone',
  EMAIL: 'email',
  IN_PERSON: 'in_person',
  OTHER: 'other',
} as const;
export type EventRequestSource = (typeof EventRequestSource)[keyof typeof EventRequestSource];

export const EVENT_REQUEST_SOURCE_LABELS: Record<EventRequestSource, string> = {
  web: 'Public request form',
  phone: 'Phone call',
  email: 'Email',
  in_person: 'In person',
  other: 'Other',
};

/** The channels a coordinator can choose when entering a request, in the order offered. */
export const STAFF_ENTERED_SOURCES: readonly EventRequestSource[] = [
  EventRequestSource.PHONE,
  EventRequestSource.EMAIL,
  EventRequestSource.IN_PERSON,
  EventRequestSource.OTHER,
];

/**
 * Whether a waiver policy takes documents with a request. Here rather than
 * beside the upload service so the first-load waiver service can read it
 * without pulling the upload code into every visit.
 */
export const WaiverAttachmentMode = {
  OFF: 'off',
  OPTIONAL: 'optional',
  REQUIRED: 'required',
} as const;
export type WaiverAttachmentMode = (typeof WaiverAttachmentMode)[keyof typeof WaiverAttachmentMode];
