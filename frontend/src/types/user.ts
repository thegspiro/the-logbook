/**
 * User type definitions
 */

import type { ClearanceActivity } from '../constants/clearance';
import type {
  ClearanceReason,
  ConsentStatus,
  MemberClass,
  MemberStatus,
  EmailLinkDomainSource,
  FiscalYearLabel,
  GoogleAuthMethod,
  MembershipYearBasis,
  MicrosoftAuthMethod,
  RejoinServiceCredit,
  SeparationStatus,
  UserStatus,
} from '../constants/enums';

export interface User {
  id: string;
  organization_id: string;
  username: string;
  email?: string | undefined;
  personal_email?: string | undefined;
  first_name?: string | undefined;
  middle_name?: string | undefined;
  last_name?: string | undefined;
  /** The name the member goes by, shown in place of first_name on everyday screens. */
  preferred_name?: string | null | undefined;
  /** Legal name (first + last) — reports, certificates, ballots. */
  full_name?: string | undefined;
  /** Preferred (else first) + last name — everyday references. */
  display_name?: string | undefined;
  membership_number?: string | undefined;
  phone?: string | undefined;
  mobile?: string | undefined;
  photo_url?: string | undefined;
  rank?: string | undefined;
  station?: string | undefined;
  platoon?: string | undefined;
  /** Null or absent when nobody has to clear the member. Lists never say why. */
  cleared_to_staff?: boolean | null | undefined;
  status: UserStatus;
  membership_type?: string | undefined;
  /** The pair `membership_type` fuses; see `UserProfileUpdate`. */
  member_class?: string | null | undefined;
  member_status?: string | null | undefined;
  compliance_exempt?: boolean | undefined;
  /** An operational member who has stopped riding: no shift signup. */
  no_longer_rides?: boolean | undefined;
  /** Set on a Life member who has stepped away from the department. */
  retired_on?: string | null | undefined;
  date_of_birth?: string | undefined;
  hire_date?: string | undefined;
  address_street?: string | undefined;
  address_city?: string | undefined;
  address_state?: string | undefined;
  address_zip?: string | undefined;
  address_country?: string | undefined;
  emergency_contacts?: EmergencyContact[] | undefined;
}

export interface ContactInfoSettings {
  enabled: boolean;
  show_email: boolean;
  show_phone: boolean;
  show_mobile: boolean;
}

/**
 * Which of a member's own contact fields other members may see. The member's
 * choice; the department's `ContactInfoSettings` is a ceiling over the three
 * work fields on top of it. Personal email and the mailing address answer to
 * the member alone. Mirrors `ProfileVisibility` in backend/app/schemas/user.py.
 */
/**
 * What a member wants every event that asks to know (owner decision
 * 2026-12-02): kept on their profile so an RSVP starts filled in. Served only
 * by /users/me/event-needs, which is never cached.
 */
export interface EventNeeds {
  dietary_restrictions: string | null;
  accessibility_needs: string | null;
}

export interface ProfileVisibility {
  email: boolean;
  personal_email: boolean;
  phone: boolean;
  mobile: boolean;
  address: boolean;
}

export type ProfileVisibilityField = keyof ProfileVisibility;

/** Every field, in display order, so a loop can never miss one under `noUncheckedIndexedAccess`. */
export const PROFILE_VISIBILITY_FIELDS: readonly ProfileVisibilityField[] = [
  'email',
  'personal_email',
  'phone',
  'mobile',
  'address',
];

/** What a member who has never chosen gets — identical to the backend defaults. */
export const DEFAULT_PROFILE_VISIBILITY: ProfileVisibility = {
  email: true,
  personal_email: false,
  phone: true,
  mobile: true,
  address: false,
};

/**
 * How member numbers are built. The server is the only formatter: read the
 * number a pattern produces from `previewNextMembershipId`, never rebuild it
 * here (CLAUDE.md pitfall #29).
 */
export interface MembershipIdSettings {
  enabled: boolean;
  auto_generate: boolean;
  /** Text substituted for {PREFIX}. */
  prefix: string;
  /** The counter: the next number to issue, never below `start_number`. */
  next_number: number;
  /** Literal text plus {SEQ} (required), {PREFIX}, {YYYY} and {YY}. */
  pattern: string;
  /** Minimum digits for {SEQ}; 1 means no padding. */
  padding: number;
  /** Where numbering begins, and where a yearly count restarts. */
  start_number: number;
  reset_yearly: boolean;
  year_basis: MembershipYearBasis;
  /** 1-12. */
  fiscal_year_start_month: number;
  fiscal_year_label: FiscalYearLabel;
}

export const DepartmentEmailFormat = {
  FIRST_DOT_LAST: 'first.last',
  FIRST_INITIAL_LAST: 'flast',
  FIRST_LAST: 'firstlast',
  LAST_DOT_FIRST: 'last.first',
} as const;
export type DepartmentEmailFormat = (typeof DepartmentEmailFormat)[keyof typeof DepartmentEmailFormat];

export interface DepartmentEmailSettings {
  enabled: boolean;
  domain: string;
  format: DepartmentEmailFormat;
}

export interface EmailConnectionTestResult {
  success: boolean;
  message: string;
  details: Record<string, unknown>;
}

/**
 * The deployment-wide address emailed links are built from (FRONTEND_URL, or
 * the public ALLOWED_ORIGINS entry the backend substituted for a loopback one),
 * unless an IT administrator has saved an override.
 */
export interface EmailLinkDomain {
  effective_url: string;
  configured_url: string;
  /** What the server's own configuration gives, with no override saved. */
  deployment_url: string;
  override_url?: string | null;
  source: EmailLinkDomainSource;
  is_loopback: boolean;
  /** Only resolves inside a local network: links fail for anyone away from the station. */
  is_private_network: boolean;
  is_https: boolean;
  email_enabled: boolean;
  /** Hosts an override may use: the ones this server accepts traffic on. */
  allowed_hosts: string[];
}

export interface EmailServiceSettings {
  enabled: boolean;
  platform: string;
  // Cloudflare Email Service
  cloudflare_account_id?: string;
  cloudflare_api_token?: string;
  // Gmail / Google Workspace — signs in to smtp.gmail.com as from_email with
  // an App Password, or sends through the Gmail API as from_email with a
  // domain-wide delegated service account.
  google_auth_method?: GoogleAuthMethod;
  google_app_password?: string;
  google_service_account_key?: string;
  // Read-only, derived by the backend from the saved key: the client ID to
  // authorize in the Google Admin console. Null when no key is saved.
  google_service_account_client_id?: string | null;
  // Microsoft 365 — signs in to smtp.office365.com as from_email, with an
  // App Password (Basic auth, retiring) or an Entra ID app registration.
  microsoft_auth_method?: MicrosoftAuthMethod;
  microsoft_app_password?: string;
  microsoft_tenant_id?: string;
  microsoft_client_id?: string;
  microsoft_client_secret?: string;
  // Self-hosted SMTP
  smtp_host?: string;
  smtp_port: number;
  smtp_user?: string;
  smtp_password?: string;
  smtp_encryption: string;
  // Common
  from_email?: string;
  from_name?: string;
  use_tls: boolean;
}

export interface FileStorageSettings {
  platform: string;
  // Google Drive: a service account writing to a Shared Drive
  google_drive_service_account_key?: string;
  google_drive_shared_drive_id?: string;
  google_drive_folder_id?: string;
  /** Unused since Google Drive signs in with a service account. */
  google_drive_client_id?: string;
  /** Unused since Google Drive signs in with a service account. */
  google_drive_client_secret?: string;
  // OneDrive / SharePoint
  onedrive_tenant_id?: string;
  onedrive_client_id?: string;
  onedrive_client_secret?: string;
  sharepoint_site_url?: string;
  // Amazon S3
  s3_access_key_id?: string;
  s3_secret_access_key?: string;
  s3_bucket_name?: string;
  s3_region?: string;
  /** Null clears it, meaning Amazon S3's own endpoint for the region. */
  s3_endpoint_url?: string | null | undefined;
  // Local
  local_storage_path?: string;
}

/**
 * Where the department's new files go, as the server decided it
 * (`GET /organization/settings/file-storage/status`). Saving S3 settings does
 * not move uploads to the bucket: a connection test has to pass with exactly
 * those settings first, and editing them afterwards sends uploads back to the
 * server's disk until the test is run again.
 */
export interface FileStorageStatus {
  platform: string;
  /** Null when the saved platform is not one this installation can connect to. */
  platform_label: string | null;
  platform_short_label: string | null;
  container_noun: string | null;
  container: string | null;
  platform_connectable: boolean;
  /** The platforms this installation can switch files to, by label. */
  available_platforms: string[];
  /** `'local'`, or the remote platform's setting value (such as `'s3'`). */
  new_files_go_to: string;
  location: Record<string, unknown>;
  bucket: string | null;
  endpoint_url: string | null;
  activated_at: string | null;
  changed_since_test: boolean;
  problem: string | null;
  s3_problem: string | null;
  private_endpoints_allowed: boolean;
  /**
   * The self-hosted S3/MinIO endpoints the installation operator listed
   * (`S3_ALLOWED_ENDPOINTS`): the only custom endpoints a department may pick.
   * Empty means Amazon S3 only.
   */
  allowed_s3_endpoints: string[];
}

/**
 * How the application presents itself to every member of the department.
 *
 * `navigationLayout` is a department-wide decision. Setup has always asked for
 * it, but the answer used to reach only the browser that gave it — see
 * KNOWN_LIMITATIONS ONBOARD-5. Snake case matches the wire, which this group
 * is sent and received as.
 */
export interface AppearanceSettings {
  navigation_layout: 'top' | 'left';
}

/** Who gets the property return email when a member is dropped. */
export interface MemberDropNotificationSettings {
  /** Position slugs; whoever holds one when a member is dropped is copied. */
  cc_roles: string[];
  cc_emails: string[];
  include_personal_email: boolean;
}

/**
 * What a suspension stops a member from doing. Every switch defaults to off,
 * which keeps a suspended member out of the app, events and shifts.
 */
export interface SuspensionSettings {
  /** Suspended members may sign in, to their own records only. */
  may_sign_in: boolean;
  /** Suspended members may RSVP to, be added to and check in to training and events. */
  may_attend_events: boolean;
  /** Suspended members may sign up for and be assigned to shifts. */
  may_work_shifts: boolean;
}

/** Which activities each reason for being not cleared to staff stops. */
export type ClearanceStops = Partial<Record<ClearanceReason, Partial<Record<ClearanceActivity, boolean>>>>;

export interface ClearanceSettings {
  stops: ClearanceStops;
  /** A new operational, probationary member starts "still in training". */
  new_members_start_not_cleared: boolean;
  /** Completing any one of these training programs ends "still in training". */
  clearing_program_ids: string[];
}

/** One IT contact, emailed whenever a member asks to reset their password. */
export interface ITContact {
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
}

/** The department's IT & Backup Contacts, first collected by the setup wizard. */
export interface ITTeamSettings {
  members: ITContact[];
  backup_access: {
    email?: string | null;
    phone?: string | null;
    secondary_admin_email?: string | null;
  };
}

/** Department-wide Forms settings. */
export interface FormsSettings {
  /** The department's own websites (exact https origins) allowed to embed its forms. */
  embed_allowed_origins: string[];
}

export interface AuthSettings {
  provider: string;
}

/** Which single sign-on providers the server's environment is set up for. */
export interface AuthServerStatus {
  google: boolean;
  microsoft: boolean;
  authentik: boolean;
}

export interface NotificationPreferences {
  /** The master email switch. Absorbed the old duplicate `email` key. */
  email_notifications: boolean;
  /**
   * Mutes the SMS that accompanies an urgent message. Cannot switch texts
   * *on*: the member's own SMS consent is the gate the backend enforces.
   */
  sms_notifications: boolean;
  event_reminders: boolean;
  training_reminders: boolean;
  /**
   * Per-email choices keyed by the backend's EmailKind, e.g.
   * `{ shift_notices: false }`. The backend merges these into what is
   * stored, so sending one kind leaves the member's other choices alone.
   */
  email_kinds?: Record<string, boolean> | undefined;
}

/** One optional email a member may turn off, as `/users/me/email-choices` lists it. */
export interface MemberEmailChoice {
  key: string;
  label: string;
  audience: 'members' | 'officers';
  includes: string[];
  enabled: boolean;
}

export interface MemberEmailChoices {
  email_notifications: boolean;
  /** Optional emails the member decides on. Excludes any the department made required. */
  choices: MemberEmailChoice[];
  /** Labels of the emails this member receives whatever they choose. */
  always_sent: string[];
}

export interface ContactInfoUpdate {
  email?: string | undefined;
  /** null clears the number; omitted leaves it alone. */
  phone?: string | null | undefined;
  mobile?: string | null | undefined;
  notification_preferences?: NotificationPreferences | undefined;
}

export interface EmergencyContact {
  name: string;
  relationship: string;
  phone: string;
  email?: string | undefined;
  is_primary: boolean;
}

export interface UserProfileUpdate {
  first_name?: string | undefined;
  middle_name?: string | null | undefined;
  last_name?: string | undefined;
  // `| null`: clearing a preferred name sends an explicit null (CLAUDE.md #1).
  preferred_name?: string | null | undefined;
  phone?: string | null | undefined;
  mobile?: string | null | undefined;
  personal_email?: string | null | undefined;
  membership_number?: string | null | undefined;
  // `| null` on the two dates: this is an update payload, and the backend
  // rejects `''` for an `Optional[date]`. Clearing a date has to send an
  // explicit null, which `exclude_unset` then writes through as a clear.
  date_of_birth?: string | null | undefined;
  hire_date?: string | null | undefined;
  rank?: string | null | undefined;
  station?: string | null | undefined;
  platoon?: string | null | undefined;
  /**
   * The two independent facts the legacy `membership_type` fuses. Sent as a
   * pair, always both: the backend treats a write to either as a statement
   * about both, and the backend derives `membership_type` from them.
   * `member_status` is a built-in status or one of the department's tier ids.
   */
  member_class?: MemberClass | undefined;
  member_status?: string | undefined;
  no_longer_rides?: boolean | undefined;
  address_street?: string | null | undefined;
  address_city?: string | null | undefined;
  address_state?: string | null | undefined;
  address_zip?: string | null | undefined;
  address_country?: string | null | undefined;
  emergency_contacts?: EmergencyContact[] | undefined;
}

/** `GET /users/{id}/status-change` — the member's most recent status change, as recorded. */
export interface StatusChangeRecord {
  user_id: string;
  status: string;
  status_changed_at: string | null;
  status_change_reason: string | null;
  /** The statuses `PATCH /users/{id}/status` will accept next, from the server's own table. */
  allowed_next_statuses?: string[] | undefined;
}

/** `POST /users/{id}/reactivate` — the archived member restored to active. */
export interface MemberReactivationResponse {
  user_id: string;
  member_name: string;
  previous_status: string;
  new_status: string;
  reactivated_at: string;
  reason: string;
  service_credit: RejoinServiceCredit;
  /** Their old rank and roles went beyond the officer's access, so they came back without them. */
  access_removed?: boolean;
}

/**
 * `POST /users/{id}/anonymize`. Besides these, the backend returns one count
 * per kind of related record it scrubbed; the profile reads none of them.
 */
export interface MemberAnonymizationResponse {
  user_id: string;
  anonymized_at: string;
}

export interface OverdueMember {
  user_id: string;
  member_name: string;
  email?: string | null | undefined;
  status: string;
  /** The drop date, in the department's timezone (YYYY-MM-DD). */
  dropped_date: string;
  days_since_drop: number;
  items_outstanding: number;
  total_value: number;
  items: Array<{
    name: string;
    serial_number: string;
    asset_tag: string;
    value: number;
    type: 'assigned' | 'checked_out' | 'issued';
  }>;
  /** Reminder marks emailed to the member, e.g. "30_day". */
  reminders_sent: string[];
  /** Marks that came due but whose email did not reach the member. */
  reminders_not_emailed: string[];
}

export interface MembershipTierBenefits {
  voting_eligible?: boolean;
  voting_requires_meeting_attendance?: boolean;
  voting_min_attendance_pct?: number;
  voting_attendance_period_months?: number;
  can_hold_office?: boolean;
  /** Members at this tier pay no dues, on every schedule. */
  dues_exempt?: boolean;
  training_exempt?: boolean;
  /** Limits `training_exempt` and `training_exempt_types` to members who don't ride. */
  training_exempt_non_riding_only?: boolean;
  training_exempt_types?: string[];
}

/**
 * A rung of the department's ladder as every member may see it: the id and the
 * department's own name, from `GET /users/membership-tiers/names`. No
 * advancement years, benefits or occupancy — those stay with the officers'
 * `MembershipTierConfig`.
 */
export interface MembershipTierName {
  id: string;
  name: string;
  /** The built-in status the tier counts as, when the department set one. */
  ranks_as?: string | null | undefined;
}

export type TierCriteriaMatch = 'all' | 'any';

export interface MembershipTier {
  id: string;
  name: string;
  years_required: number;
  /** Total credited hours to reach the tier; null or absent means it does not ask. */
  hours_required?: number | null | undefined;
  calls_required?: number | null | undefined;
  /** Whether a member needs all of the years, hours and calls set, or any one. */
  criteria_match?: TierCriteriaMatch | undefined;
  sort_order: number;
  benefits: MembershipTierBenefits;
  /**
   * "Counts as": the built-in status this tier stands in for wherever a rule
   * is keyed on status (ballots restricted to regular members, the
   * probationary account mirror). A tier whose id is itself a built-in status
   * needs none; any other tier counts as nothing until this is set.
   */
  ranks_as?: MemberStatus | null | undefined;
  /** Members reach this tier only once an officer confirms each one. */
  requires_confirmation?: boolean | undefined;
}

export interface MembershipTierConfig {
  auto_advance: boolean;
  /**
   * What a former member's earlier service counts for when they rejoin, unless
   * the officer reinstating them chooses otherwise. Absent on a config saved
   * before the setting existed, which the backend reads as `continue`.
   */
  rejoin_service_credit?: RejoinServiceCredit | undefined;
  tiers: MembershipTier[];
  /**
   * Whether the ladder above is stored, or synthesized from the shipped
   * defaults because this organization has no `membership_tiers` section.
   *
   * Read-only, and stripped on save like `member_counts`. A synthesized ladder
   * is proposed rather than in effect — `_load_tiers` reads the stored section,
   * so nothing advances and no benefit applies until it is saved — which is why
   * the editor opens dirty when this is `false`.
   */
  is_saved?: boolean;
  /**
   * How many members hold each stored `membership_type`, reported by the GET.
   *
   * Read-only: it is a count of the roster, not configuration, and the endpoint
   * strips it back off on save rather than storing a snapshot that is wrong the
   * moment anybody joins. Keyed by tier id, and it also carries the legacy
   * non-tier values (`administrative`, `honorary`, ...) — deliberately, because
   * an editor that hid them would offer to delete a rung it could not see was
   * occupied.
   */
  member_counts?: Record<string, number>;
}

/** One item a member would be asked to return, as the drop's letter lists it. */
export interface PropertyReturnItem {
  name: string;
  serial_number: string;
  asset_tag: string;
  condition: string;
  value: number;
  quantity: number;
  type: 'assigned' | 'checked_out' | 'issued';
  /** Already formatted on the department's calendar by the server. */
  assigned_date: string;
}

/**
 * GET /users/{id}/property-return-report — what dropping the member would
 * ask them to return, built by the same code as the drop's letter. Read-only.
 */
export interface PropertyReturnReport {
  member_name: string;
  item_count: number;
  total_value: number;
  items: PropertyReturnItem[];
  html: string;
}

/**
 * How a reinstated member's earlier service counts. Sent on reactivation, and
 * on a status change that brings a dropped member back; every field
 * falls back to a server default (the department setting, today, and the
 * member's last status change respectively).
 */
export interface RejoinServiceOptions {
  service_credit?: RejoinServiceCredit | undefined;
  rejoin_date?: string | undefined;
  previous_service_end?: string | undefined;
}

export interface MemberStatusChangeRequest extends RejoinServiceOptions {
  new_status: string;
  reason?: string | undefined;
  /** The day a member left (YYYY-MM-DD); read only when the change takes them out of membership. Defaults to today. */
  separation_date?: string | undefined;
  send_property_return_email?: boolean | undefined;
  return_deadline_days?: number | undefined;
  custom_instructions?: string | undefined;
}

/** One continuous stint of membership, as `GET /users/{id}/service-history` reports it. */
export interface ServicePeriod {
  /** Absent for the stint implied by the hire date when nothing is recorded. */
  id: string | null;
  start_date: string | null;
  /** The start follows the member's hire date rather than a stored date. */
  start_is_hire_date: boolean;
  /** Null while the member is still serving this stint. */
  end_date: string | null;
  separation_status: SeparationStatus | null;
  counts_toward_service: boolean;
  notes: string | null;
  days: number;
}

export interface ServiceHistory {
  user_id: string;
  hire_date: string | null;
  periods: ServicePeriod[];
  /** Sent back with an edit, so one made from an older list is refused. */
  revision: string;
  credited_days: number;
  credited_years: number;
  /** Service from earlier stints that no longer counts (a restarted clock). */
  prior_days: number;
  effective_service_start: string | null;
  /** False when service is inferred from the hire date alone. */
  is_recorded: boolean;
  /** Separated with nothing recorded: the end of service is inferred. */
  is_estimated: boolean;
  default_rejoin_credit: RejoinServiceCredit;
}

/** One dated supervisor assignment; dates are inclusive. */
export interface SupervisorAssignment {
  id: string;
  /** Null once the supervisor's account has been removed. */
  supervisor_id: string | null;
  supervisor_name: string | null;
  starts_on: string;
  /** Null for the assignment in effect now. */
  ends_on: string | null;
  created_at: string | null;
}

/** `GET /users/{id}/supervisor`: who the member reports to, and the history. */
export interface MemberSupervisor {
  member_id: string;
  current: SupervisorAssignment | null;
  /** Newest first, the current assignment included. */
  history: SupervisorAssignment[];
}

/** `GET /users/me/crew`: a member the caller supervises today. Roster fields only. */
export interface CrewMember {
  id: string;
  name: string;
  rank: string | null;
  station: string | null;
  membership_number: string | null;
  /** When the current assignment began. */
  supervised_since: string;
}

/** One current member on the reporting-lines chart (`GET /users/reporting-lines`). */
export interface ReportingLineMember {
  id: string;
  name: string;
  rank: string | null;
  station: string | null;
  membership_number: string | null;
  /** Who they report to today; null at the top of a line or outside every line. */
  supervisor_id: string | null;
  /** When the assignment in effect today began, when it names a current member. */
  supervised_since: string | null;
  /** Today's assignment names someone who is no longer a current member. */
  supervisor_not_current: boolean;
  /** On a loop in today's lines (rows written before loops were refused). */
  in_loop: boolean;
}

export interface ReportingLines {
  /** The department's today, which every line is read on. */
  as_of: string;
  members: ReportingLineMember[];
}

/** A member who meets a tier an officer confirms. */
export interface TierAdvancement {
  user_id: string;
  name: string;
  membership_number: string | null;
  /** Tier names, not ids. */
  current_tier: string;
  tier_id: string;
  tier_name: string;
  years_required: number;
  credited_years: number;
  hours_required?: number | null | undefined;
  calls_required?: number | null | undefined;
  criteria_match?: TierCriteriaMatch | undefined;
  /** The member's own figures; null when the tier asks for neither. */
  credited_hours?: number | null | undefined;
  credited_calls?: number | null | undefined;
  hire_date: string | null;
  /** Set while an officer has said "Not now". */
  deferral: { note: string | null; by_name: string | null; deferred_at: string } | null;
}

export interface TierAdvancements {
  /** The department's today: the latest date a tier can be granted on. */
  as_of: string;
  /** Whether any tier on the ladder needs confirming. */
  has_confirmed_tier: boolean;
  members: TierAdvancement[];
}

/** A current member who may be named as a supervisor. */
export interface SupervisorCandidate {
  id: string;
  name: string;
  membership_number: string | null;
}

/** One stint in a full replacement (`PUT /users/{id}/service-periods`). */
export interface ServicePeriodInput {
  id?: string | undefined;
  /** Null means "the member's hire date". */
  start_date: string | null;
  end_date: string | null;
  counts_toward_service: boolean;
  separation_status: SeparationStatus | null;
  notes: string | null;
}

/**
 * A qualification on a member's record (QUAL-1). snake_case, matching the
 * backend's member_qualification schema, which has no alias generator.
 */
export interface MemberQualification {
  id: string;
  user_id: string;
  qualification_code: string;
  label: string;
  /** The shift seats it clears the holder for. */
  positions: string[];
  granted_on: string | null;
  expires_on: string | null;
  notes: string | null;
  /** "training_record" when a completed course granted it; "manual" when entered directly. */
  source: 'manual' | 'training_record';
  /** Whether shift eligibility counts it today — computed by the backend's own rule. */
  in_force: boolean;
  /** One the department defined for itself, rather than a built-in one. */
  department_defined?: boolean;
  /**
   * On a card entered directly: completed training also supports it, for the
   * dates below. The card is in force while either window is.
   */
  training_supported?: boolean;
  training_granted_on?: string | null;
  training_expires_on?: string | null;
  /**
   * An officer withdrew a card completed training earned. It stays on record,
   * clears the member for nothing, and only an officer brings it back.
   */
  withdrawn?: boolean;
  withdrawn_at?: string | null;
  withdrawn_by_name?: string | null;
  withdrawn_reason?: string | null;
}

/** A qualification every department has. */
export interface BuiltInQualification {
  code: string;
  label: string;
  /** The shift seats it clears the holder for. */
  positions: string[];
}

/**
 * A qualification the department defined for itself. It clears a seat only
 * by that seat listing it in Position Names, and only a seat the department
 * created can.
 */
export interface DepartmentQualification {
  id: string;
  code: string;
  label: string;
  description: string | null;
  /** Members with it on record, lapsed grants included. */
  holders: number;
  /** Names of the department's seats that list it. */
  seats: string[];
  /** Names of the courses whose completion certifies it. */
  courses: string[];
}

export interface QualificationCatalogue {
  built_in: BuiltInQualification[];
  department: DepartmentQualification[];
}

/** Both fields are sent on every save: a null description is "none", not "unchanged". */
export interface DepartmentQualificationSave {
  label: string;
  description: string | null;
}

/**
 * An edit. `label` left out saves the description without touching the name,
 * which is what the form does when the name it was given cannot be used:
 * sending back the name it opened with would undo a rename made meanwhile.
 */
export interface DepartmentQualificationUpdate {
  label?: string;
  description: string | null;
}

/** Every field is sent on every save: a null date is "no bound", not "unchanged". */
export interface MemberQualificationSave {
  granted_on: string | null;
  expires_on: string | null;
  notes: string | null;
}

export interface QualificationImportRow {
  row: number;
  user_id: string;
  member_name: string;
  qualification_code: string;
  label: string;
  granted_on: string | null;
  expires_on: string | null;
  action: 'create' | 'update';
}

export interface QualificationImportResult {
  dry_run: boolean;
  total_rows: number;
  valid_rows: number;
  imported: number;
  /** Sent back when confirming, so nothing the preview did not show is written. */
  preview_token?: string;
  rows: QualificationImportRow[];
  /** One entry per rejected row; `row` is the spreadsheet line number. */
  errors: { row: number; message: string }[];
}

export interface MemberStatusChangeResponse {
  user_id: string;
  previous_status: string;
  new_status: string;
  /** Their old rank and roles went beyond the officer's access, so they came back without them. */
  access_removed?: boolean;
  property_return_report?: {
    member_name: string;
    drop_type: string;
    item_count: number;
    total_value: number;
    return_deadline: string;
  };
  document_id?: string;
  email_sent?: boolean;
  /** Set when the change was saved but its property return letter was not. */
  property_return_error?: string | null;
}

export interface ConsentItem {
  consent_type: string;
  /** null = never asked; the backend treats that as "no consent" */
  granted: boolean | null;
  updated_at: string | null;
}

export interface ConsentRosterMember {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  /** The name the member goes by, shown in place of first_name. */
  preferred_name?: string | null | undefined;
  photo_url: string | null;
  rank: string | null;
  station: string | null;
  membership_number: string | null;
  member_status: string | null;
  status: ConsentStatus;
  granted: boolean | null;
  /** UTC ISO timestamp of the member's most recent decision; null if never asked */
  decided_at: string | null;
}

export interface ConsentRoster {
  consent_type: string;
  summary: {
    granted: number;
    declined: number;
    not_answered: number;
    total: number;
  };
  members: ConsentRosterMember[];
}

/** Rows in one table that a permanent delete removes with the member. */
export interface DeletionImpactRecord {
  table: string;
  label: string;
  count: number;
}

export interface DeletionImpact {
  user_id: string;
  full_name?: string;
  display_name?: string;
  status: UserStatus;
  training_records: number;
  /** Assigned items and pool issuances still held; returned to stock on a permanent delete. */
  inventory_items: number;
  /** Items checked out to the member; checked back in on a permanent delete. */
  checked_out_items?: number;
  /** Uploaded documents; kept, with the uploader cleared. */
  documents: number;
  /** Every table whose rows go with the member, largest first, derived server-side from the schema. */
  removed_records?: DeletionImpactRecord[];
  /** Rows a permanent delete removes outright — the sum of removed_records. */
  total_records: number;
}

export interface MemberAuditLogEntry {
  id: number;
  timestamp: string;
  event_type: string;
  severity: string;
  description: string;
  changed_by_username?: string;
  changed_by_user_id?: string;
  event_data?: Record<string, unknown>;
}
