/**
 * Prospective Members Module Types
 *
 * TypeScript interfaces and types for the prospective member pipeline.
 */

// =============================================================================
// Enumerations
// =============================================================================

// Import enum types from the canonical source and re-export
import type {
  StageType,
  ApplicantStatus,
  VotingMethod,
  VictoryCondition,
  MemberClass,
  GoogleAccountStatus,
} from '../../../constants/enums';
import {
  VotingMethod as VotingMethodValues,
  VictoryCondition as VictoryConditionValues,
} from '../../../constants/enums';
export type { StageType, ApplicantStatus };

/** Backend step progress status values (mirrors StepProgressStatus enum). */
export const StepProgressStatus = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  SKIPPED: 'skipped',
} as const;
export type StepProgressStatus = (typeof StepProgressStatus)[keyof typeof StepProgressStatus];

/**
 * The statuses a coordinator can set directly.
 *
 * `converted` (backend `transferred`) is excluded: it is stamped by the
 * transfer, which creates the member's User record, so setting it as a status
 * would close the application and count a conversion with no member behind
 * it. The backend refuses it on both status endpoints; this keeps the
 * refusal from being reachable from here in the first place.
 */
export type SettableApplicantStatus = Exclude<ApplicantStatus, 'converted'>;

export type InactivityTimeoutPreset = '3_months' | '6_months' | '1_year' | 'never' | 'custom';

export type InactivityAlertLevel = 'normal' | 'warning' | 'critical';

export const TIMEOUT_PRESET_DAYS: Record<InactivityTimeoutPreset, number | null> = {
  '3_months': 90,
  '6_months': 180,
  '1_year': 365,
  never: null,
  custom: null,
};

export const TIMEOUT_PRESET_LABELS: Record<InactivityTimeoutPreset, string> = {
  '3_months': '3 Months',
  '6_months': '6 Months',
  '1_year': '1 Year',
  never: 'Never',
  custom: 'Custom',
};

export type TargetMembershipType = 'regular' | 'administrative';

export type PipelineViewMode = 'kanban' | 'table';

// =============================================================================
// Inactivity Configuration
// =============================================================================

export interface InactivityConfig {
  timeout_preset: InactivityTimeoutPreset;
  custom_timeout_days?: number | undefined;
  warning_threshold_percent: number; // default 80 — warn at 80% of timeout
  notify_coordinator: boolean;
  notify_applicant: boolean;
  auto_purge_enabled: boolean;
  purge_days_after_inactive: number; // days after going inactive before purge
}

export const DEFAULT_INACTIVITY_CONFIG: InactivityConfig = {
  timeout_preset: '3_months',
  warning_threshold_percent: 80,
  notify_coordinator: true,
  notify_applicant: false,
  auto_purge_enabled: false,
  purge_days_after_inactive: 365,
};

/** Allowed file upload constraints. */
/** What the public status page accepts; see APPLICANT_UPLOAD_RULES in portal.py. */
export const APPLICANT_UPLOAD_LIMITS = {
  maxSizeBytes: 20 * 1024 * 1024,
  maxSizeLabel: '20 MB',
  allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.heic', '.heif'],
} as const;

export const FILE_UPLOAD_LIMITS = {
  maxSizeBytes: 50 * 1024 * 1024, // 50 MB
  maxSizeLabel: '50 MB',
  allowedMimeTypes: [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/heic',
    'image/heif',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.heic', '.heif', '.doc', '.docx'],
} as const;

// =============================================================================
// Pipeline Stage Configuration
// =============================================================================

export interface FormStageConfig {
  form_id: string;
  form_name?: string | undefined;
  auto_advance?: boolean | undefined;
}

export interface FormPipelineValidation {
  valid: boolean;
  mapped_fields: Record<string, { field_id: string; label: string; method: string }>;
  missing_required: string[];
  suggestions: string[];
}

/** How a document-upload stage collects its documents. */
export type DocumentCollectionMethod = 'upload' | 'documenso';

export interface DocumentStageConfig {
  required_document_types: string[];
  /** Which of them the applicant may upload from their status page. None by default. */
  applicant_document_types?: string[] | undefined;
  allow_multiple: boolean;
  auto_advance?: boolean | undefined;
  // Optional Documenso e-signature settings. Only usable when the org has the
  // Documenso integration connected; falls back to plain upload otherwise.
  signing_provider?: DocumentCollectionMethod | undefined;
  documenso_template_id?: string | undefined;
}

export interface ElectionPackageFieldConfig {
  include_email: boolean;
  include_phone: boolean;
  include_address: boolean;
  include_date_of_birth: boolean;
  include_documents: boolean;
  include_stage_history: boolean;
  /** Non-sensitive follow-up form answers; sensitive answers are never packaged. */
  include_follow_up_answers?: boolean | undefined;
  custom_note_prompt?: string | undefined; // prompt shown to coordinator when packaging
}

export const DEFAULT_ELECTION_PACKAGE_FIELDS: ElectionPackageFieldConfig = {
  include_email: true,
  include_phone: false,
  include_address: false,
  include_date_of_birth: false,
  include_documents: true,
  include_stage_history: true,
};

export interface ElectionStageConfig {
  voting_method: VotingMethod;
  victory_condition: VictoryCondition;
  victory_percentage?: number | undefined;
  eligible_voter_roles: string[];
  anonymous_voting: boolean;
  package_fields?: ElectionPackageFieldConfig | undefined;
}

export interface ManualApprovalConfig {
  approver_roles: string[];
  require_notes: boolean;
}

export type MeetingType = 'chief_meeting' | 'president_meeting' | 'informational' | 'business_meeting' | 'other';

/** How a meeting stage is scheduled with the applicant. */
export type MeetingSchedulingProvider = 'manual' | 'calcom';

export interface MeetingStageConfig {
  meeting_type: MeetingType;
  meeting_description?: string | undefined;
  required_attendees?: string[] | undefined;
  linked_event_type?: string | undefined;
  linked_event_category?: string | undefined;
  linked_event_id?: string | undefined;
  auto_advance?: boolean | undefined;
  // Optional Cal.com self-scheduling. Only usable when the org has the Cal.com
  // integration connected; falls back to manual scheduling otherwise.
  scheduling_provider?: MeetingSchedulingProvider | undefined;
  calcom_booking_url?: string | undefined;
}

export interface StatusPageToggleConfig {
  enable_public_status: boolean;
  custom_message?: string | undefined;
}

export interface AutomatedEmailSection {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
}

/** Well-known built-in email section IDs used in section_order. */
export const EMAIL_BUILTIN_SECTION_IDS = {
  WELCOME: 'welcome',
  FAQ_LINK: 'faq_link',
  NEXT_MEETING: 'next_meeting',
  STATUS_TRACKER: 'status_tracker',
} as const;

export const DEFAULT_EMAIL_SECTION_ORDER: string[] = [
  EMAIL_BUILTIN_SECTION_IDS.WELCOME,
  EMAIL_BUILTIN_SECTION_IDS.FAQ_LINK,
  EMAIL_BUILTIN_SECTION_IDS.NEXT_MEETING,
  EMAIL_BUILTIN_SECTION_IDS.STATUS_TRACKER,
];

export interface AutomatedEmailStageConfig {
  email_subject: string;
  include_welcome: boolean;
  welcome_message?: string | undefined;
  include_faq_link: boolean;
  faq_url?: string | undefined;
  include_next_meeting: boolean;
  next_meeting_details?: string | undefined;
  next_meeting_event_type?: string | undefined;
  next_meeting_event_id?: string | undefined;
  include_status_tracker: boolean;
  custom_sections?: AutomatedEmailSection[] | undefined;
  /** Ordered list of section IDs (built-in IDs + custom section UUIDs). */
  section_order?: string[] | undefined;
}

export interface ReferenceCheckConfig {
  required_count: number;
  reference_types: string[];
  require_all_before_advance: boolean;
  auto_advance?: boolean | undefined;
}

export interface ChecklistItemConfig {
  label: string;
  description?: string | undefined;
  assignee_role?: string | undefined;
}

export interface ChecklistConfig {
  items: ChecklistItemConfig[];
  require_all: boolean;
  auto_advance?: boolean | undefined;
}

export interface InterviewRequirementConfig {
  required_count: number;
  required_recommendation?: InterviewRecommendation | undefined;
  /**
   * Position slugs the stage needs an interview from, graded server-side
   * against the positions each interviewer held when they interviewed.
   */
  required_interviewer_positions?: string[] | undefined;
  auto_advance?: boolean | undefined;
}

export interface MultiApprovalConfig {
  required_approvers: string[];
  require_notes: boolean;
  approval_order: 'any' | 'sequential';
}

export interface MedicalScreeningStageConfig {
  required_screenings: string[];
  require_all_passed: boolean;
  auto_advance?: boolean | undefined;
}

/**
 * A Follow-up Form stage. The form is named under its own key, not
 * `form_id`: the backend turns any stage's `form_id` into an interest-form
 * integration, and a follow-up submission must never file a new applicant.
 */
export interface FollowUpFormStageConfig {
  follow_up_form_id: string;
  follow_up_form_name?: string | undefined;
  custom_message?: string | undefined;
  auto_advance?: boolean | undefined;
}

export type StageConfig =
  | FormStageConfig
  | DocumentStageConfig
  | ElectionStageConfig
  | ManualApprovalConfig
  | MeetingStageConfig
  | StatusPageToggleConfig
  | AutomatedEmailStageConfig
  | ReferenceCheckConfig
  | ChecklistConfig
  | InterviewRequirementConfig
  | MultiApprovalConfig
  | MedicalScreeningStageConfig
  | FollowUpFormStageConfig;

/**
 * The config every stage type starts from, and the shape a reader falls back to
 * when a stored config is missing keys.
 *
 * One table, used by both the editor and the API read boundary. They used to
 * keep separate copies and the copies drifted: the read boundary knew only
 * seven of the twelve types and silently handed the manual-approval default to
 * the other five, so a stored checklist / reference-check / multi-approval /
 * medical-screening / interview stage came back without the array its editor
 * maps over. Opening one took the whole page down with a TypeError (2026-08-25)
 * — the stage could not be edited at all, let alone saved.
 *
 * Functions rather than literals: every caller gets its own arrays and nested
 * objects, so editing one stage cannot mutate the default for the next.
 */
export const DEFAULT_STAGE_CONFIGS: Record<StageType, () => StageConfig> = {
  // `auto_advance` is stored explicitly, and defaults to on. The backend
  // reads a missing key as on too — the seeded pipelines carry no config at
  // all, and reading absence as off would strand their applicants on the
  // first stage at upgrade — so a checkbox rendered unchecked by default
  // would have been showing the opposite of what the stage does.
  form_submission: () => ({ form_id: '', form_name: '', auto_advance: true }),
  document_upload: () => ({ required_document_types: [''], allow_multiple: true }),
  election_vote: () => ({
    voting_method: VotingMethodValues.SIMPLE_MAJORITY,
    victory_condition: VictoryConditionValues.MAJORITY,
    eligible_voter_roles: [],
    anonymous_voting: true,
  }),
  manual_approval: () => ({ approver_roles: [], require_notes: false }),
  meeting: () => ({ meeting_type: 'chief_meeting', meeting_description: '' }),
  status_page_toggle: () => ({ enable_public_status: true, custom_message: '' }),
  automated_email: () => ({
    email_subject: 'Welcome to the Membership Process',
    include_welcome: true,
    welcome_message: '',
    include_faq_link: false,
    faq_url: '',
    include_next_meeting: false,
    next_meeting_details: '',
    include_status_tracker: false,
    custom_sections: [],
    section_order: [...DEFAULT_EMAIL_SECTION_ORDER],
  }),
  reference_check: () => ({
    required_count: 3,
    reference_types: ['Professional', 'Personal'],
    require_all_before_advance: true,
  }),
  checklist: () => ({
    items: [{ label: '' }],
    require_all: true,
  }),
  interview_requirement: () => ({
    required_count: 2,
  }),
  multi_approval: () => ({
    required_approvers: [],
    require_notes: false,
    approval_order: 'any',
  }),
  medical_screening: () => ({
    required_screenings: ['physical_exam'],
    require_all_passed: true,
  }),
  follow_up_form: () => ({
    follow_up_form_id: '',
    follow_up_form_name: '',
    custom_message: '',
    auto_advance: true,
  }),
};

/** The default config for a stage type, safe for an unknown/legacy value. */
export function defaultStageConfig(stageType: StageType): StageConfig {
  return (DEFAULT_STAGE_CONFIGS[stageType] ?? DEFAULT_STAGE_CONFIGS.manual_approval)();
}

// =============================================================================
// Follow-up Forms
// =============================================================================

/** One applicant-record value a follow-up submission changed. */
export interface FollowUpChange {
  field: string;
  label: string;
  old?: string | null | undefined;
  new?: string | null | undefined;
  /** False when the record was left as it was (an email another open application uses). */
  applied: boolean;
}

/** A field of a follow-up form, as the applicant's page renders it. */
export interface PublicFollowUpFormField {
  id: string;
  label: string;
  field_type: string;
  placeholder?: string | null | undefined;
  help_text?: string | null | undefined;
  required: boolean;
  min_length?: number | null | undefined;
  max_length?: number | null | undefined;
  min_value?: number | null | undefined;
  max_value?: number | null | undefined;
  validation_pattern?: string | null | undefined;
  options?: { value: string; label: string }[] | null | undefined;
  condition_field_id?: string | null | undefined;
  condition_operator?: string | null | undefined;
  condition_value?: string | null | undefined;
  sort_order: number;
  width: string;
  is_sensitive: boolean;
}

/** What the applicant's link opens: the form, filled with what is known. */
export interface PublicFollowUpForm {
  form_name: string;
  form_description?: string | null | undefined;
  organization_name?: string | null | undefined;
  applicant_first_name: string;
  fields: PublicFollowUpFormField[];
  /** The saved draft, or what the applicant record holds, by field id. */
  values: Record<string, string>;
  draft_saved_at?: string | null | undefined;
}

export const FollowUpFormStatus = {
  NOT_SENT: 'not_sent',
  SENT: 'sent',
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
} as const;
export type FollowUpFormStatus = (typeof FollowUpFormStatus)[keyof typeof FollowUpFormStatus];

/** A follow-up form sent to an applicant (snake_case, as the API sends it). */
export interface FollowUpFormRequest {
  id: string;
  prospect_id: string;
  step_id?: string | null | undefined;
  step_name?: string | null | undefined;
  form_id?: string | null | undefined;
  form_name?: string | null | undefined;
  status: FollowUpFormStatus;
  first_sent_at?: string | null | undefined;
  last_sent_at?: string | null | undefined;
  draft_saved_at?: string | null | undefined;
  submitted_at?: string | null | undefined;
  submission_id?: string | null | undefined;
  /** Reminders the hourly task has sent, at most three. */
  reminder_count?: number | undefined;
  last_reminder_at?: string | null | undefined;
  changes: FollowUpChange[];
  contact_changed: boolean;
  contact_change_reviewed_at?: string | null | undefined;
  contact_change_reviewed_by_name?: string | null | undefined;
}

/**
 * One answer of a submitted follow-up form. A sensitive answer comes back as
 * null with `withheld` set unless the viewer holds sensitive_answers.view, or
 * is an assigned interviewer reading it on the Interview page.
 */
export interface FollowUpAnswer {
  field_id: string;
  label: string;
  answer?: string | null | undefined;
  /** The answer is a file or signature that can be downloaded. */
  has_file?: boolean | undefined;
  is_sensitive: boolean;
  withheld: boolean;
}

/** A submitted follow-up form's answers, as the Interview page shows them. */
export interface FollowUpAnswers {
  request_id: string;
  step_name?: string | null | undefined;
  form_id?: string | null | undefined;
  form_name?: string | null | undefined;
  submitted_at?: string | null | undefined;
  answers: FollowUpAnswer[];
}

/** A follow-up form's non-sensitive answers, as an election package carries them. */
export interface PackageFollowUpForm {
  form_name?: string | null | undefined;
  stage_name?: string | null | undefined;
  submitted_at?: string | null | undefined;
  answers: { label: string; answer: string }[];
}

// =============================================================================
// Report Stage Groups
// =============================================================================

export interface ReportStageGroup {
  name: string;
  step_ids: string[];
}

export interface PipelineStage {
  id: string;
  pipeline_id: string;
  name: string;
  description?: string | undefined;
  stage_type: StageType;
  config: StageConfig;
  sort_order: number;
  is_required: boolean;
  /**
   * The backend's final-stage flag: completing a flagged stage is what may
   * auto-transfer the applicant to membership. Read it rather than inferring
   * "final" from sort_order — see `isConvertStage`.
   */
  is_final_step?: boolean | undefined;
  inactivity_timeout_days?: number | null | undefined; // null = use pipeline default
  /**
   * The custom email template an automated-email stage sends. Its body goes
   * first and the stage's enabled sections follow; null sends the sections
   * alone.
   */
  email_template_id?: string | null | undefined;
  notify_prospect_on_completion: boolean;
  public_visible: boolean;
  created_at: string;
  updated_at: string;
}

export interface PipelineStageCreate {
  name: string;
  description?: string | undefined;
  stage_type: StageType;
  config: StageConfig;
  /**
   * Omit on a new stage and let the server place it last. Numbering a new
   * stage from the count of existing ones collided with a live stage the
   * moment any earlier stage had been deleted, and a tie in sort_order makes
   * both the column order and the destination of an advance arbitrary.
   */
  sort_order?: number | undefined;
  is_required?: boolean | undefined;
  inactivity_timeout_days?: number | null | undefined;
  email_template_id?: string | null | undefined;
  notify_prospect_on_completion?: boolean | undefined;
  public_visible?: boolean | undefined;
}

export interface PipelineStageUpdate {
  name?: string | undefined;
  /** `null` clears the description; omitting the key leaves it untouched. */
  description?: string | null | undefined;
  stage_type?: StageType | undefined;
  config?: StageConfig | undefined;
  sort_order?: number | undefined;
  is_required?: boolean | undefined;
  inactivity_timeout_days?: number | null | undefined;
  /** `null` unlinks the template; omitting the key leaves it untouched. */
  email_template_id?: string | null | undefined;
  notify_prospect_on_completion?: boolean | undefined;
  public_visible?: boolean | undefined;
}

// =============================================================================
// Pipeline
// =============================================================================

/** The starting statuses a pipeline may convert applicants into. */
export type ConversionStatus = 'probationary' | 'regular';

/** What an applicant becomes as a member: class and starting status. */
export interface ConversionOutcome {
  member_class: MemberClass;
  member_status: ConversionStatus;
}

/**
 * What each applicant track becomes on conversion. The track is the
 * applicant's target membership type: administrative, or else operational.
 * The server always sends the effective outcomes, defaults filled in.
 */
export interface PipelineConversionConfig {
  operational: ConversionOutcome;
  administrative: ConversionOutcome;
}

export interface Pipeline {
  id: string;
  organization_id: string;
  name: string;
  description?: string | undefined;
  is_active: boolean;
  is_template: boolean;
  is_default: boolean;
  inactivity_config: InactivityConfig;
  conversion_config: PipelineConversionConfig;
  public_status_enabled: boolean;
  public_show_future_stages: boolean;
  /**
   * Completing the stage flagged as final (not by skipping it) converts the
   * applicant into a member, with no Transfer click.
   */
  auto_transfer_on_approval: boolean;
  report_stage_groups?: ReportStageGroup[] | undefined;
  stages: PipelineStage[];
  applicant_count?: number | undefined;
  /** Applicants still in process: active or on hold. */
  open_applicant_count?: number | undefined;
  created_at: string;
  updated_at: string;
}

/** What a paused pipeline does with a new application. */
export const RecruitmentPauseMode = {
  /** Keep it on file until recruitment re-opens. */
  HOLD: 'hold',
  /** Take no applications. */
  CLOSED: 'closed',
} as const;
export type RecruitmentPauseMode = (typeof RecruitmentPauseMode)[keyof typeof RecruitmentPauseMode];

/** Why a recruitment pause is holding an application. */
export const RecruitmentHold = {
  /** Arrived during the pause; has not entered the pipeline yet. */
  NEW: 'new',
  /** Was already in the pipeline when the pause froze it. */
  IN_PROGRESS: 'in_progress',
  /** Released, and active, but its first stage has not been started yet. */
  STARTING: 'starting',
} as const;
export type RecruitmentHold = (typeof RecruitmentHold)[keyof typeof RecruitmentHold];

/** A pipeline's recruitment pause and the applicants it touches. */
export interface RecruitmentStatus {
  pipeline_id: string;
  paused: boolean;
  mode: RecruitmentPauseMode;
  freeze_applicants: boolean;
  /** The department's own message for the public form; null uses the built-in one. */
  message: string | null;
  /** What the public form shows: the department's message, or the built-in one. */
  effective_message: string;
  paused_at: string | null;
  reopens_at: string | null;
  /** Days an application is kept on file before it becomes inactive; null keeps it. */
  retention_days: number | null;
  held_new_count: number;
  held_in_progress_count: number;
  active_count: number;
}

export interface RecruitmentPauseRequest {
  mode: RecruitmentPauseMode;
  freeze_applicants: boolean;
  message: string | null;
  reopens_at: string | null;
  retention_days: number | null;
  /** What the screen last showed; the server answers 409 when it has changed. */
  expect_paused: boolean;
}

export interface PipelineCreate {
  name: string;
  description?: string | undefined;
  is_active?: boolean | undefined;
  is_template?: boolean | undefined;
  inactivity_config?: InactivityConfig | undefined;
  auto_transfer_on_approval?: boolean | undefined;
}

export interface PipelineUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  is_active?: boolean | undefined;
  is_default?: boolean | undefined;
  is_template?: boolean | undefined;
  inactivity_config?: InactivityConfig | undefined;
  conversion_config?: PipelineConversionConfig | undefined;
  public_status_enabled?: boolean | undefined;
  public_show_future_stages?: boolean | undefined;
  auto_transfer_on_approval?: boolean | undefined;
}

export interface PipelineListItem {
  id: string;
  name: string;
  description?: string | undefined;
  is_active: boolean;
  is_template: boolean;
  is_default: boolean;
  stage_count: number;
  applicant_count: number;
  created_at: string;
}

// =============================================================================
// Stage Artifacts (documents, form submissions, votes)
// =============================================================================

export interface StageArtifact {
  id: string;
  type: 'form_submission' | 'document' | 'election_result' | 'approval_note';
  name: string;
  url?: string | undefined;
  data?: Record<string, unknown> | undefined;
  created_at: string;
  created_by?: string | undefined;
}

// =============================================================================
// Stage History
// =============================================================================

export interface StageHistoryEntry {
  id: string;
  stage_id: string;
  stage_name: string;
  stage_type: StageType;
  /**
   * The progress record's own status. Carried through rather than inferred
   * from `completed_at`: a stamp can outlive the completion it recorded, and
   * the progress track was drawing green ticks for stages an applicant had
   * been moved back out of.
   */
  status: StepProgressStatus;
  /** When the applicant last moved onto this stage. */
  entered_at?: string | undefined;
  completed_at?: string | undefined;
  completed_by?: string | undefined;
  completed_by_name?: string | undefined;
  notes?: string | undefined;
  artifacts: StageArtifact[];
  /** Raw action_result from the backend step progress record */
  action_result?: Record<string, unknown> | undefined;
}

// =============================================================================
// Applicant
// =============================================================================

export interface Applicant {
  id: string;
  pipeline_id: string;
  pipeline_name?: string | undefined;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | undefined;
  mobile?: string | undefined;
  date_of_birth?: string | undefined;
  address?:
    | {
        street?: string | undefined;
        city?: string | undefined;
        state?: string | undefined;
        zip_code?: string | undefined;
      }
    | undefined;
  current_stage_id: string;
  current_stage_name?: string | undefined;
  current_stage_type?: StageType | undefined;
  current_stage_config?: StageConfig | undefined;
  /** Display label for each of the current stage's `required_approvers`, keyed as stored. */
  current_stage_approver_labels?: Record<string, string> | undefined;
  /** Whether the stage is marked Required. A required stage cannot be skipped. */
  current_stage_required?: boolean | undefined;
  /** When the applicant last moved onto the current stage; absent when they are on none. */
  stage_entered_at?: string | undefined;
  target_membership_type: TargetMembershipType;
  target_role_id?: string | undefined;
  target_role_name?: string | undefined;
  /** How the applicant heard about the department, e.g. "Attended: Open House". */
  referral_source?: string | undefined;
  /** Why the applicant wants to join, in their own words. */
  interest_reason?: string | undefined;
  /** Display name of the member who referred them; absent when none is on file. */
  referred_by_name?: string | undefined;
  form_submission_id?: string | undefined;
  status: ApplicantStatus;
  notes?: string | undefined;
  stage_history: StageHistoryEntry[];
  total_stages: number;
  last_activity_at: string;
  deactivated_at?: string | undefined;
  deactivated_reason?: string | undefined;
  reactivated_at?: string | undefined;
  withdrawn_at?: string | undefined;
  withdrawal_reason?: string | undefined;
  /** Set while a recruitment pause is what holds this application. */
  recruitment_hold?: RecruitmentHold | undefined;
  created_at: string;
  updated_at: string;
}

export interface ApplicantListItem {
  id: string;
  pipeline_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | undefined;
  current_stage_id: string;
  current_stage_name?: string | undefined;
  stage_entered_at: string;
  target_membership_type: TargetMembershipType;
  target_role_name?: string | undefined;
  status: ApplicantStatus;
  days_in_stage: number;
  days_in_pipeline: number;
  last_activity_at: string;
  days_since_activity: number;
  inactivity_alert_level: InactivityAlertLevel;
  inactivity_timeout_days?: number | undefined; // effective timeout for this applicant's current stage
  deactivated_at?: string | undefined;
  withdrawn_at?: string | undefined;
  withdrawal_reason?: string | undefined;
  /** Set while a recruitment pause is what holds this application. */
  recruitment_hold?: RecruitmentHold | undefined;
  /** A follow-up form changed their email or phone, and nobody has reviewed it. */
  contact_change_pending?: boolean | undefined;
  /** The caller's roles on this applicant; filled only on My Applicants. */
  my_roles?: AssignmentRole[] | undefined;
  created_at: string;
}

export interface ApplicantCreate {
  pipeline_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | undefined;
  date_of_birth?: string | undefined;
  address?:
    | {
        street?: string | undefined;
        city?: string | undefined;
        state?: string | undefined;
        zip_code?: string | undefined;
      }
    | undefined;
  target_membership_type: TargetMembershipType;
  target_role_id?: string | undefined;
  form_submission_id?: string | undefined;
  notes?: string | undefined;
}

export interface ApplicantUpdate {
  first_name?: string | undefined;
  last_name?: string | undefined;
  email?: string | undefined;
  // The optional contact fields take `null` as "clear this": the backend
  // dumps the payload with `exclude_unset`, so an omitted key is "no change".
  phone?: string | null | undefined;
  mobile?: string | null | undefined;
  date_of_birth?: string | null | undefined;
  address?:
    | {
        street?: string | null | undefined;
        city?: string | null | undefined;
        state?: string | null | undefined;
        zip_code?: string | null | undefined;
      }
    | undefined;
  target_membership_type?: TargetMembershipType | undefined;
  /**
   * `null` clears the target role, `undefined` leaves it untouched. The
   * backend dumps this payload with `exclude_unset`, so an omitted key is
   * "no change" and only an explicit null persists a clear.
   */
  target_role_id?: string | null | undefined;
  status?: ApplicantStatus | undefined;
  notes?: string | undefined;
}

// =============================================================================
// Stage Actions
// =============================================================================

/**
 * Outcome of a bulk action for a single applicant.
 *
 * The backend itemizes rather than returning one status, so a partial
 * failure can name who did not move and why instead of reporting a bare
 * count the coordinator cannot act on.
 */
export interface BulkActionItemResult {
  prospect_id: string;
  name?: string | null;
  succeeded: boolean;
  error?: string | null;
}

export interface BulkActionResult {
  succeeded_count: number;
  failed_count: number;
  results: BulkActionItemResult[];
}

/** The active applicant already holding an email, as the staff pre-check names them. */
export interface ExistingApplicantMatch {
  prospect_id: string;
  name: string;
  pipeline_name: string | null;
  stage_name: string | null;
}

export interface ExistingRecordCheck {
  /** Existing members (any status) matching the email or name. */
  has_matches: boolean;
  match_count: number;
  matches: Array<{ status: string; match_type: string }>;
  /** An active applicant with this email; the create endpoint refuses it with a 409. */
  existing_applicant: ExistingApplicantMatch | null;
}

export interface AdvanceStageRequest {
  notes?: string | undefined;
  /** Ticks for a checklist stage, graded on the advance that completes it. */
  completed_items?: string[] | undefined;
  artifacts?:
    | {
        type: StageArtifact['type'];
        name: string;
        url?: string | undefined;
        data?: Record<string, unknown> | undefined;
      }[]
    | undefined;
}

export interface ConvertApplicantRequest {
  target_membership_type: TargetMembershipType;
  /** The new member's class and starting status, pre-filled from the pipeline. */
  member_class: MemberClass;
  /**
   * A built-in starting status (`ConversionStatus`) or one of the department's
   * own tier ids; the server checks a tier id against the ladder.
   */
  member_status: string;
  target_role_id?: string | undefined;
  send_welcome_email: boolean;
  /** An initial password the coordinator chose; omitted for a generated one. */
  password?: string | undefined;
  notes?: string | undefined;
  // Two-step wizard fields
  middle_name?: string | undefined;
  hire_date?: string | undefined;
  rank?: string | undefined;
  station?: string | undefined;
  emergency_contacts?: EmergencyContact[] | undefined;
  /** The coordinator checked that a member with the same name is somebody else. */
  confirm_name_match?: boolean | undefined;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
  email?: string | undefined;
  is_primary?: boolean | undefined;
}

export interface ConvertApplicantResponse {
  applicant_id: string;
  user_id: string;
  membership_type: TargetMembershipType;
  message: string;
  membership_number?: string | undefined;
  /** Whether the welcome email carrying the member's password went out. */
  welcome_email_sent: boolean;
  /** The directory (Google Workspace or Microsoft 365) account outcome, when
   *  the integration applied. The key predates Microsoft 365 support. */
  google_account?: ConvertGoogleAccountOutcome | undefined;
}

export interface ConvertGoogleAccountOutcome {
  /** 'google' or 'microsoft'; absent from responses before Microsoft 365. */
  provider?: string | undefined;
  provider_name?: string | undefined;
  status: GoogleAccountStatus;
  email: string;
  credentials_sent: boolean;
  last_error: string | null;
}

/** An approver role a Multi-Signer Approval stage asks for. */
export interface SignOffRole {
  role: string;
  label: string;
}

export interface RequiredSignOffRole extends SignOffRole {
  signed: boolean;
}

/**
 * A stage waiting on the signed-in member's signature. Carries the
 * applicant's name and stage only: a signer is authorized by the role they
 * hold, not by access to the applicant's file.
 */
export interface PendingSignOff {
  prospect_id: string;
  first_name: string;
  last_name: string;
  pipeline_name: string | null;
  step_id: string;
  step_name: string;
  step_description: string | null;
  /** The stage asks for a note with each approval; the server refuses one without. */
  requires_note: boolean;
  roles_to_sign: SignOffRole[];
  required_roles: RequiredSignOffRole[];
}

export interface SignOffResult {
  prospect_id: string;
  step_id: string;
  step_completed: boolean;
}

// Public application status
/**
 * An action the applicant can take on their current stage, surfaced on the
 * public status page (e.g. a Cal.com self-scheduling link, or a note that
 * documents will be sent for e-signature via Documenso).
 */
export interface CurrentStageAction {
  type: 'calcom_scheduling' | 'documenso_signature' | 'follow_up_form' | 'document_upload';
  label: string;
  url?: string | undefined;
  message?: string | undefined;
  /** For `document_upload`: the stage asking, which an upload must name. */
  stage_id?: string | undefined;
  /** For `document_upload`: what the applicant may send, and what has arrived. */
  documents?: { name: string; received: boolean }[] | undefined;
}

/** The meeting an applicant's public status page tells them to attend. */
export interface NextMeeting {
  stage_name: string;
  title: string;
  start_datetime: string;
  end_datetime?: string | null | undefined;
  /** The department's IANA zone: the public page has no signed-in profile to read it from. */
  timezone: string;
  location_name?: string | null | undefined;
  location_address?: string | null | undefined;
}

export interface ApplicationStatus {
  first_name: string;
  last_name: string;
  status: ApplicantStatus;
  current_stage_name?: string | undefined;
  pipeline_name?: string | undefined;
  total_stages: number;
  stage_timeline: {
    stage_name: string;
    status: string;
    completed_at?: string | undefined;
  }[];
  applied_at?: string | undefined;
  current_stage_action?: CurrentStageAction | undefined;
  next_meeting?: NextMeeting | null | undefined;
}

// =============================================================================
// Pagination & Filtering
// =============================================================================

export interface PaginatedApplicantList {
  items: ApplicantListItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ApplicantListFilters {
  pipeline_id?: string | undefined;
  stage_id?: string | undefined;
  status?: ApplicantStatus | undefined;
  target_membership_type?: TargetMembershipType | undefined;
  search?: string | undefined;
  include_inactive?: boolean | undefined;
  /** Only applicants linked to this event — what one open house brought in. */
  event_id?: string | undefined;
  /** Only the applicants the caller is assigned to as case manager or interviewer. */
  assigned_to_me?: boolean | undefined;
}

/** An event applicants are linked to, for the "came from" filter. */
export interface ProspectSourceEvent {
  event_id: string;
  title: string;
  event_type: string;
  start_datetime: string;
  prospect_count: number;
}

// =============================================================================
// Pipeline Statistics
// =============================================================================

export interface PipelineStats {
  pipeline_id: string;
  total_applicants: number;
  active_applicants: number;
  converted_count: number;
  rejected_count: number;
  withdrawn_count: number;
  on_hold_count: number;
  inactive_count: number;
  warning_count: number;
  /** Null until somebody has converted; 0 is a same-day conversion. */
  avg_days_to_convert: number | null;
  by_stage: {
    stage_id: string;
    stage_name: string;
    count: number;
  }[];
  /** Null until somebody has been converted or rejected. */
  conversion_rate: number | null;
}

// =============================================================================
// Document Upload
// =============================================================================

export interface ApplicantDocument {
  id: string;
  applicant_id: string;
  stage_id: string;
  document_type: string;
  file_name: string;
  file_url: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  /** Sent by the applicant from their status page, not filed by a member. */
  uploaded_by_applicant: boolean;
  uploaded_at: string;
}

// =============================================================================
// Inactivity Actions
// =============================================================================

export interface WithdrawApplicantRequest {
  reason?: string | undefined;
}

export interface ReactivateApplicantRequest {
  notes?: string | undefined;
}

export interface PurgeInactiveRequest {
  applicant_ids?: string[] | undefined; // specific IDs, or omit to purge all eligible
  confirm: boolean;
}

export interface PurgeInactiveResponse {
  purged_count: number;
  message: string;
}

// =============================================================================
// Election Package — Integration with Elections Module
// =============================================================================

export type ElectionPackageStatus = 'draft' | 'ready' | 'added_to_ballot' | 'elected' | 'not_elected';

export interface ElectionPackage {
  id: string;
  applicant_id: string;
  pipeline_id: string;
  stage_id: string;

  // Applicant snapshot (captured at package creation time)
  applicant_name: string;
  applicant_email?: string | undefined;
  applicant_phone?: string | undefined;
  target_membership_type: TargetMembershipType;
  target_role_name?: string | undefined;

  // Coordinator-provided context
  coordinator_notes?: string | undefined;
  supporting_statement?: string | undefined; // shown on ballot or to voters

  // Collected pipeline data
  documents?: { name: string; url: string }[] | undefined;
  stage_summary?: { stage_name: string; completed_at?: string | undefined }[] | undefined;
  custom_fields?: Record<string, string> | undefined;
  /** Present only when the election stage's package settings include them. */
  follow_up_forms?: PackageFollowUpForm[] | undefined;

  // Recommended ballot item configuration (from stage config)
  recommended_ballot_item?:
    | {
        type: 'membership_approval';
        title: string;
        description: string;
        eligible_voter_types: string[];
        vote_type: 'approval';
        voting_method: string;
        victory_condition: string;
        victory_percentage?: number | undefined;
        anonymous_voting: boolean;
      }
    | undefined;

  // Status tracking
  status: ElectionPackageStatus;
  election_id?: string | undefined;
  election_title?: string | undefined;
  election_end_date?: string | undefined;
  election_status?: string | undefined;
  candidate_id?: string | undefined;

  created_at: string;
  updated_at: string;
  submitted_at?: string | undefined; // when coordinator marked as ready
  submitted_by?: string | undefined;
}

export interface ElectionPackageCreate {
  applicant_id: string;
  pipeline_id: string;
  stage_id: string;
  coordinator_notes?: string | undefined;
  supporting_statement?: string | undefined;
}

export interface ElectionPackageUpdate {
  coordinator_notes?: string | null | undefined;
  supporting_statement?: string | null | undefined;
  custom_fields?: Record<string, string> | undefined;
  status?: ElectionPackageStatus | undefined;
}

// =============================================================================
// Backend Response Types (used by services/api.ts mapping layer)
// =============================================================================

/**
 * Backend pipeline step response — the backend uses "steps" where the
 * frontend uses "stages". These types mirror the Pydantic schemas in
 * backend/app/schemas/membership_pipeline.py.
 */
export interface BackendStepResponse {
  id: string;
  pipeline_id: string;
  name: string;
  description: string | null;
  step_type: string;
  action_type: string | null;
  is_first_step: boolean;
  is_final_step: boolean;
  sort_order: number;
  email_template_id: string | null;
  required: boolean;
  config: Record<string, unknown> | null;
  /** Office label for each stored `required_approvers` value, keyed as stored. */
  approver_labels?: Record<string, string> | undefined;
  inactivity_timeout_days: number | null;
  notify_prospect_on_completion: boolean;
  public_visible: boolean;
  created_at: string;
  updated_at: string;
}

/** Backend pipeline response (PipelineResponse schema). */
export interface BackendPipelineResponse {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  is_template: boolean;
  is_default: boolean;
  is_active: boolean;
  auto_transfer_on_approval: boolean;
  inactivity_config: Record<string, unknown> | null;
  conversion_config: PipelineConversionConfig;
  public_status_enabled: boolean;
  public_show_future_stages: boolean;
  report_stage_groups: ReportStageGroup[] | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  steps: BackendStepResponse[];
  prospect_count: number | null;
  open_prospect_count?: number | null | undefined;
}

/** Backend pipeline list response (PipelineListResponse schema). */
export interface BackendPipelineListResponse {
  id: string;
  name: string;
  description: string | null;
  is_template: boolean;
  is_default: boolean;
  is_active: boolean;
  auto_transfer_on_approval: boolean;
  step_count: number | null;
  prospect_count: number | null;
  created_at: string;
}

/** Backend step progress record (StepProgressResponse schema). */
export interface BackendStepProgressResponse {
  id: string;
  prospect_id: string;
  step_id: string;
  status: StepProgressStatus;
  /** Null for a stage not reached. `created_at` is the application date on every stage. */
  entered_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
  completed_by_name?: string | null | undefined;
  notes: string | null;
  action_result: Record<string, unknown> | null;
  step: BackendStepResponse | null;
  created_at: string;
  updated_at: string;
}

/** Backend prospect response (ProspectResponse schema). */
export interface BackendProspectResponse {
  target_role_id: string | null;
  target_role_name: string | null;
  deactivated_at: string | null;
  deactivated_reason: string | null;
  reactivated_at: string | null;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  recruitment_hold?: RecruitmentHold | null | undefined;
  id: string;
  organization_id: string;
  pipeline_id: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  mobile: string | null;
  date_of_birth: string | null;
  address_street: string | null;
  address_city: string | null;
  address_state: string | null;
  address_zip: string | null;
  interest_reason: string | null;
  referral_source: string | null;
  referred_by: string | null;
  /** Resolved server-side; only an in-org referrer is named. */
  referred_by_name?: string | null;
  desired_membership_type: string | null;
  notes: string | null;
  current_step_id: string | null;
  status: string | { value: string };
  metadata: Record<string, unknown> | null;
  form_submission_id: string | null;
  transferred_user_id: string | null;
  transferred_at: string | null;
  created_at: string;
  updated_at: string;
  current_step: BackendStepResponse | null;
  step_progress: BackendStepProgressResponse[] | null;
  pipeline_name: string | null;
}

/** Backend prospect list item response (ProspectListResponse schema). */
export interface BackendProspectListResponse {
  my_roles?: AssignmentRole[] | undefined;
  contact_change_pending?: boolean | undefined;
  target_role_name: string | null;
  deactivated_at: string | null;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  recruitment_hold?: RecruitmentHold | null | undefined;
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  status: string | { value: string };
  pipeline_id: string | null;
  pipeline_name: string | null;
  current_step_id: string | null;
  current_step_name: string | null;
  desired_membership_type: string | null;
  created_at: string;
  updated_at: string | null;
  stage_entered_at: string | null;
  days_in_stage: number;
  days_in_pipeline: number;
  days_since_activity: number;
  inactivity_alert_level: string;
  inactivity_timeout_days: number | null;
}

/** Backend election package response (ElectionPackageResponse schema). */
export interface BackendElectionPackageResponse {
  id: string;
  prospect_id: string;
  pipeline_id: string | null;
  step_id: string | null;
  election_id: string | null;
  election_title: string | null;
  election_end_date: string | null;
  election_status: string | null;
  status: ElectionPackageStatus;
  applicant_snapshot: {
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    mobile?: string;
    date_of_birth?: string;
    address_street?: string;
    address_city?: string;
    address_state?: string;
    address_zip?: string;
    interest_reason?: string;
    referral_source?: string;
    desired_membership_type?: string;
    notes?: string;
    created_at?: string;
    documents?: { name: string; document_type: string }[];
    stage_history?: { stage_name: string; completed_at?: string }[];
    follow_up_forms?: PackageFollowUpForm[];
  } | null;
  coordinator_notes: string | null;
  package_config: {
    supporting_statement?: string;
    documents?: { name: string; url: string }[];
    stage_summary?: { stage_name: string; completed_at?: string }[];
    custom_fields?: Record<string, string>;
    recommended_ballot_item?: ElectionPackage['recommended_ballot_item'];
    candidate_id?: string;
    submitted_at?: string;
    submitted_by?: string;
  } | null;
  created_at: string;
  updated_at: string;
}

/** Backend pipeline stats response (PipelineStatsResponse schema). */
export interface BackendPipelineStatsResponse {
  pipeline_id: string;
  total_prospects: number;
  active_count: number;
  on_hold_count: number;
  inactive_count: number;
  approved_count: number;
  rejected_count: number;
  withdrawn_count: number;
  transferred_count: number;
  warning_count?: number | undefined;
  by_step: {
    stage_id: string;
    stage_name: string;
    count: number;
  }[];
  avg_days_to_transfer: number | null;
  conversion_rate: number | null;
}

/** Backend document response (ProspectDocumentResponse schema). */
export interface BackendDocumentResponse {
  id: string;
  prospect_id: string;
  step_id: string | null;
  document_type: string;
  file_name: string;
  file_size: number;
  mime_type: string | null;
  uploaded_by: string | null;
  uploaded_by_applicant?: boolean | undefined;
  created_at: string;
}

/** Payload shape sent to backend when creating a step. */
export interface BackendStepCreatePayload {
  name: string;
  description?: string | undefined;
  step_type: string;
  action_type?: string | undefined;
  /** Omitted for a new stage: the server appends it after the last one. */
  sort_order?: number | undefined;
  required: boolean;
  config?: Record<string, unknown> | undefined;
  notify_prospect_on_completion: boolean;
  public_visible: boolean;
  inactivity_timeout_days?: number | undefined;
  email_template_id?: string | undefined;
}

/** Payload shape sent to backend when updating a step. */
export interface BackendStepUpdatePayload {
  name?: string | undefined;
  description?: string | null | undefined;
  step_type?: string | undefined;
  action_type?: string | undefined;
  sort_order?: number | undefined;
  required?: boolean | undefined;
  config?: Record<string, unknown> | undefined;
  notify_prospect_on_completion?: boolean | undefined;
  public_visible?: boolean | undefined;
  /** null clears the per-stage override; omitting the key leaves it untouched. */
  inactivity_timeout_days?: number | null | undefined;
  email_template_id?: string | null | undefined;
}

// =============================================================================
// Linked Events
// =============================================================================

export interface ProspectEventLink {
  id: string;
  prospect_id: string;
  event_id: string;
  event_title?: string | undefined;
  event_type?: string | undefined;
  custom_category?: string | undefined;
  event_start?: string | undefined;
  event_end?: string | undefined;
  event_location?: string | undefined;
  is_cancelled: boolean;
  notes?: string | undefined;
  linked_by?: string | undefined;
  linked_by_name?: string | undefined;
  created_at: string;
}

// =============================================================================
// Interview Types
// =============================================================================

export const InterviewRecommendation = {
  RECOMMEND: 'recommend',
  RECOMMEND_WITH_RESERVATIONS: 'recommend_with_reservations',
  DO_NOT_RECOMMEND: 'do_not_recommend',
  UNDECIDED: 'undecided',
} as const;
export type InterviewRecommendation = (typeof InterviewRecommendation)[keyof typeof InterviewRecommendation];

export const INTERVIEW_RECOMMENDATION_LABELS: Record<InterviewRecommendation, string> = {
  recommend: 'Recommend',
  recommend_with_reservations: 'Recommend with Reservations',
  do_not_recommend: 'Do Not Recommend',
  undecided: 'Undecided',
};

export const INTERVIEW_RECOMMENDATION_COLORS: Record<InterviewRecommendation, string> = {
  recommend: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400',
  recommend_with_reservations: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400',
  do_not_recommend: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  undecided: 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400',
};

export interface Interview {
  id: string;
  prospect_id: string;
  pipeline_id?: string | undefined;
  step_id?: string | undefined;
  interviewer_id: string;
  interviewer_name?: string | undefined;
  interviewer_role?: string | undefined;
  notes?: string | undefined;
  recommendation?: InterviewRecommendation | undefined;
  recommendation_notes?: string | undefined;
  interview_date?: string | undefined;
  created_at: string;
  updated_at: string;
}

export interface InterviewCreate {
  notes?: string | undefined;
  recommendation?: InterviewRecommendation | undefined;
  recommendation_notes?: string | undefined;
  interviewer_role?: string | undefined;
  interview_date?: string | undefined;
  step_id?: string | undefined;
}

/**
 * `null` clears a field and an omitted key leaves it untouched — the backend
 * dumps this with `exclude_unset` and writes it through `apply_updates`.
 */
export interface InterviewUpdate {
  notes?: string | null | undefined;
  recommendation?: InterviewRecommendation | null | undefined;
  recommendation_notes?: string | null | undefined;
  interviewer_role?: string | null | undefined;
  interview_date?: string | null | undefined;
}

// =============================================================================
// Assignments and per-applicant access
// =============================================================================

/** What a member assigned to one applicant does for them. */
export const AssignmentRole = {
  CASE_MANAGER: 'case_manager',
  INTERVIEWER: 'interviewer',
} as const;
export type AssignmentRole = (typeof AssignmentRole)[keyof typeof AssignmentRole];

/** A member assigned to an applicant (snake_case, as the API sends it). */
export interface ProspectAssignment {
  id: string;
  prospect_id: string;
  user_id: string;
  user_name?: string | null | undefined;
  role: AssignmentRole;
  assigned_by_name?: string | null | undefined;
  created_at?: string | null | undefined;
}

/**
 * What the caller may do with one applicant, as the backend decided it
 * (app/services/prospect_access.py). The applicant's page offers exactly these
 * actions rather than re-deriving them from permissions.
 */
export interface ProspectAccess {
  roles: AssignmentRole[];
  view_all: boolean;
  can_work: boolean;
  can_manage: boolean;
  can_see_full: boolean;
  can_log_interview: boolean;
  /** The caller's most senior position, suggested as the title they interview under. */
  interviewer_title?: string | null | undefined;
}

/** One required interviewer position of an Interview Requirement stage. */
export interface InterviewPositionProgress {
  position: string;
  label: string;
  satisfied: boolean;
}

/**
 * Where the applicant's current Interview Requirement stage stands, as the
 * server grades it — the same grading that decides whether the stage may
 * complete. `recorded_count` counts different interviewers, and
 * `recommended_count` those whose recommendation is the one the stage asks
 * for or better. The two recommendation fields are null when the stage asks
 * for none, and for a caller who sees only their own interview.
 */
export const ReferenceOutcome = {
  FAVORABLE: 'favorable',
  RESERVATIONS: 'reservations',
  UNFAVORABLE: 'unfavorable',
  NOT_REACHED: 'not_reached',
} as const;
export type ReferenceOutcome = (typeof ReferenceOutcome)[keyof typeof ReferenceOutcome];

export const REFERENCE_OUTCOME_LABELS: Record<ReferenceOutcome, string> = {
  favorable: 'Favorable',
  reservations: 'Favorable with reservations',
  unfavorable: 'Unfavorable',
  not_reached: 'Could not reach them',
};

export interface ApplicantReference {
  id: string;
  prospect_id: string;
  step_id?: string | null;
  name: string;
  reference_type?: string | null;
  contact_info?: string | null;
  /** A calendar date, YYYY-MM-DD. */
  contacted_on?: string | null;
  outcome?: ReferenceOutcome | null;
  notes?: string | null;
  recorded_by_name?: string | null;
}

/** The server's grading of the applicant's current Reference Check stage. */
export interface ReferenceCheckProgress {
  step_id: string;
  required_count: number;
  answered_count: number;
  unfavorable_count: number;
  required_before_advance: boolean;
  complete: boolean;
}

export interface ApplicantReferences {
  references: ApplicantReference[];
  /** Null when the current stage is not a Reference Check. */
  stage: ReferenceCheckProgress | null;
}

export interface ReferenceInput {
  name: string;
  reference_type: string | null;
  contact_info: string | null;
  contacted_on: string | null;
  outcome: ReferenceOutcome | null;
  notes: string | null;
}

export interface InterviewRequirementProgress {
  step_id: string;
  required_count: number;
  recorded_count: number;
  required_recommendation: string | null;
  recommended_count: number | null;
  recommendation_met: boolean | null;
  positions: InterviewPositionProgress[];
  complete: boolean;
}

/**
 * Where the applicant's current Medical Screening stage stands, by the grading
 * that decides whether it may complete. `enforced` is false on a stage that
 * lists screenings without insisting on them.
 */
export interface MedicalRequirementProgress {
  step_id: string;
  enforced: boolean;
  screenings: { screening_type: string; passed: boolean }[];
  complete: boolean;
}
