/**
 * adminServices — extracted from services/api.ts
 */

import type { AxiosRequestConfig } from 'axios';
import api from './apiClient';
import { dedupeInFlight } from '../utils/inFlight';
import type { StaffingTileParams } from '../modules/scheduling/utils/staffingTileFilter';
import type { SecurityStatus, SecurityAlert } from './facilitiesServices';
import type {
  DashboardStats,
  AdminSummary,
  OperationsDashboard,
  ActionItemPage,
  CommunityEngagement,
  CommunityEventReach,
  CommunityPeriod,
  DashboardPulseLayout,
  DashboardPulseResponse,
  DashboardWork,
  DashboardWorkLayout,
  MainDashboardWidgets,
  WidgetPeriod,
} from './communicationsServices';
import type { IntegrationConfig } from './trainingServices';
import type { LeaveOfAbsenceResponse, TrainingWaiverResponse } from './facilitiesServices';
import type { PlatformAnalytics } from '../types/platformAnalytics';
import type { EventTrainingDetails } from '../types/event';
import { asArray } from '../utils/asArray';

/**
 * The largest page the list endpoints serve (`PaginationParams`' cap). Their
 * default is 100, and the waiver screen reconciles every leave against the
 * training waiver it created — a leave missing from a truncated first page
 * turned its linked waiver into an apparently standalone one, and
 * deactivating that deleted the waiver while the hidden leave stayed active.
 */
export const LIST_ALL_PAGE_SIZE = 1000;

async function getAllPages<T>(url: string, params: Record<string, unknown> | undefined): Promise<T[]> {
  const all: T[] = [];
  let page: T[];
  do {
    const response = await api.get<T[]>(url, {
      params: { ...params, skip: all.length, limit: LIST_ALL_PAGE_SIZE },
    });
    page = asArray(response.data);
    all.push(...page);
  } while (page.length === LIST_ALL_PAGE_SIZE);
  return all;
}

export const securityService = {
  async getStatus(): Promise<SecurityStatus> {
    const response = await api.get<SecurityStatus>('/security/status');
    return response.data;
  },

  async getAlerts(params?: {
    limit?: number;
    threat_level?: string;
    alert_type?: string;
  }): Promise<{ alerts: SecurityAlert[]; total: number }> {
    const response = await api.get<{ alerts: SecurityAlert[]; total: number }>('/security/alerts', { params });
    return response.data;
  },

  async acknowledgeAlert(alertId: string): Promise<{ status: string; alert_id: string }> {
    const response = await api.post<{ status: string; alert_id: string }>(`/security/alerts/${alertId}/acknowledge`);
    return response.data;
  },
};

// ============================================
// Training Sessions Service
// ============================================

export interface TrainingSessionResponse {
  id: string;
  organization_id: string;
  event_id: string;
  course_id?: string;
  category_id?: string;
  program_id?: string;
  phase_id?: string;
  requirement_id?: string;
  /**
   * Session-attendance requirements this session counts toward. Absent from a
   * backend that predates them; treat that as none.
   */
  attendance_requirement_ids?: string[];
  /**
   * Whether the session is linked to an active attendance requirement: the
   * server's answer, matching the event's own flag. A link to a deactivated
   * requirement stays in `attendance_requirement_ids` but counts for no one.
   */
  counts_toward_attendance?: boolean;
  course_name: string;
  course_code?: string;
  training_type: string;
  credit_hours: number;
  // Null on a session the old Events form attached, which wrote these to the
  // event's custom fields instead (TrainingSessionLinkageCard reads them).
  instructor?: string | null;
  instructor_id?: string;
  co_instructors?: string[];
  apparatus_id?: string;
  issues_certification: boolean;
  certification_number_prefix?: string;
  issuing_agency?: string | null;
  expiration_months?: number | null;
  // False when the session's hours must not advance linked certificate
  // requirements (delivery a certifying body wouldn't accept).
  counts_toward_certification: boolean;
  auto_create_records: boolean;
  require_completion_confirmation: boolean;
  approval_deadline_days: number;
  is_finalized: boolean;
  finalized_at?: string;
  finalized_by?: string;
  created_at: string;
  updated_at: string;
  created_by?: string;
}

/**
 * Partial update of a session's requirement/program links.
 *
 * An update payload, so the three states are distinct on the wire: omit the
 * key to leave a link alone, send `null` to clear it, send an id to set it.
 * `undefined` is not one of them — use `null` to clear (CLAUDE.md pitfall #1).
 */
export interface TrainingSessionLinkageUpdate {
  category_id?: string | null;
  program_id?: string | null;
  phase_id?: string | null;
  requirement_id?: string | null;
  /** Setting it files the session under the course; null files it under the event title. */
  course_id?: string | null;
  /** Cannot be cleared: every training record needs a type. */
  training_type?: string;
}

/**
 * Training details attached to an existing Training event: the same shape a
 * Training event is created with (a create payload: omit blanks).
 */
export type TrainingSessionAttach = EventTrainingDetails;

/** Where an event's training approval stands. `token` only for approvers, only while live. */
export interface TrainingApprovalSummary {
  approval_id: string;
  /** ApprovalStatus value: pending, approved or rejected. */
  status: string;
  approval_deadline: string;
  approved_at?: string | null;
  attendee_count: number;
  expired: boolean;
  token?: string | null;
}

/** One attendee on an approval's roster, as the approval page reviews it. */
export interface TrainingApprovalAttendee {
  user_id: string;
  user_name: string;
  user_email: string;
  checked_in_at: string;
  checked_out_at?: string | null;
  calculated_duration_minutes?: number | null;
  override_check_in_at?: string | null;
  override_check_out_at?: string | null;
  override_duration_minutes?: number | null;
  approved?: boolean;
  notes?: string | null;
}

export interface TrainingApprovalData {
  id: string;
  training_session_id: string;
  event_id: string;
  status: string;
  approval_deadline: string;
  event_title: string;
  event_start_datetime: string;
  event_end_datetime: string;
  course_name: string;
  credit_hours: number;
  attendees: TrainingApprovalAttendee[];
  approved_by?: string | null;
  approved_at?: string | null;
  approval_notes?: string | null;
  created_at: string;
}

export interface TrainingApprovalSubmit {
  attendees: TrainingApprovalAttendee[];
  approval_notes?: string | undefined;
}

export const analyticsApiService = {
  async getMetrics(eventId?: string): Promise<AnalyticsMetrics> {
    const response = await api.get<AnalyticsMetrics>('/analytics/metrics', {
      params: eventId ? { event_id: eventId } : undefined,
    });
    return response.data;
  },

  async exportAnalytics(eventId?: string): Promise<string> {
    const response = await api.get('/analytics/export', {
      params: eventId ? { event_id: eventId } : undefined,
    });
    return JSON.stringify(response.data, null, 2);
  },
};

// ============================================
// Error Logs Service (backend-persisted)
// ============================================

export interface ErrorLogRecord {
  id: string;
  error_type: string;
  error_message: string;
  user_message: string;
  troubleshooting_steps: string[];
  context: Record<string, unknown>;
  user_id?: string;
  /** Resolved server-side from user_id; null once the account is deleted. */
  user_name?: string | null;
  user_username?: string | null;
  event_id?: string;
  created_at: string;
}

export interface ErrorLogStats {
  total: number;
  by_type: Record<string, number>;
  recent_errors: ErrorLogRecord[];
}

export interface ErrorCodeEntry {
  code: string;
  category: string;
  title: string;
  description: string;
  resolution: string[];
}

export const errorLogsService = {
  async logError(data: {
    error_type: string;
    error_message: string;
    user_message: string;
    context: Record<string, unknown>;
    event_id?: string | undefined;
  }): Promise<void> {
    await api.post('/errors/log', data);
  },

  async getErrors(params?: {
    error_type?: string;
    event_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<{ errors: ErrorLogRecord[]; total: number }> {
    const response = await api.get<{ errors: ErrorLogRecord[]; total: number }>('/errors', { params });
    return response.data;
  },

  async getStats(): Promise<ErrorLogStats> {
    const response = await api.get<ErrorLogStats>('/errors/stats');
    return response.data;
  },

  async getErrorCodes(): Promise<ErrorCodeEntry[]> {
    const response = await api.get<{ codes: ErrorCodeEntry[] }>('/errors/codes');
    return response.data.codes;
  },

  async clearErrors(): Promise<void> {
    await api.delete('/errors');
  },

  async exportErrors(params?: { event_id?: string }): Promise<string> {
    const response = await api.get('/errors/export', { params });
    return JSON.stringify(response.data, null, 2);
  },
};

// ============================================
// Audit Log Service (admin-only, requires audit.view)
// ============================================

export type AuditSeverity = 'info' | 'warning' | 'critical';

export interface AuditLogEntry {
  id: number;
  timestamp: string | null;
  event_type: string;
  event_category: string;
  severity: AuditSeverity | null;
  user_id: string | null;
  username: string | null;
  ip_address: string | null;
  event_data: Record<string, unknown>;
}

export interface AuditLogListResponse {
  logs: AuditLogEntry[];
  total: number;
  skip: number;
  limit: number;
  /** The newest entry this list covers; sent back as `up_to_id` for its other pages. */
  anchor_id: number;
}

export interface AuditLogStats {
  total: number;
  by_severity: Partial<Record<AuditSeverity, number>>;
  by_category: Record<string, number>;
}

export interface AuditLogFilters {
  event_type?: string | undefined;
  event_category?: string | undefined;
  severity?: AuditSeverity | undefined;
  user_id?: string | undefined;
  search?: string | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
  up_to_id?: number | undefined;
  skip?: number | undefined;
  limit?: number | undefined;
}

/** The filters the export route accepts; it has no free-text search. */
interface AuditLogExportFilters {
  event_category?: string | undefined;
  severity?: AuditSeverity | undefined;
  search?: string | undefined;
}

export const auditLogService = {
  async list(filters: AuditLogFilters = {}): Promise<AuditLogListResponse> {
    const response = await api.get<AuditLogListResponse>('/audit-logs', { params: filters });
    return response.data;
  },

  async getStats(): Promise<AuditLogStats> {
    const response = await api.get<AuditLogStats>('/audit-logs/stats');
    return response.data;
  },

  /**
   * Every entry matching `filters` as one JSON file, with the hash-chain
   * fields needed to verify it offline. Kept as the server's bytes and never
   * parsed: `timestamp_nanos` is 19 digits, past a JavaScript number's exact
   * range, and a parsed copy would no longer match its row hash. The route
   * needs `audit.export` and a recent step-up; the shared client prompts for
   * the step-up and retries. `timeout: 0` because the client's default is a
   * deadline on the whole transfer, and a full log can take longer than that
   * to arrive while still arriving.
   */
  async downloadExport(filters: AuditLogExportFilters = {}): Promise<Blob> {
    const response = await api.get<Blob>('/security/audit-log/export/file', {
      params: filters,
      responseType: 'blob',
      timeout: 0,
    });
    return response.data;
  },
};

// ============================================
// Facilities Service
// ============================================

export const platformAnalyticsService = {
  /**
   * Get aggregated platform-wide analytics for IT admins.
   */
  async getAnalytics(): Promise<PlatformAnalytics> {
    const response = await api.get<PlatformAnalytics>('/platform-analytics');
    return response.data;
  },

  /**
   * Export platform analytics as a JSON blob.
   */
  async exportAnalytics(): Promise<PlatformAnalytics> {
    const data = await this.getAnalytics();
    return data;
  },
};

export const dashboardService = {
  async getWidgets(period: WidgetPeriod): Promise<MainDashboardWidgets> {
    const response = await api.get<MainDashboardWidgets>('/dashboard/widgets', { params: { period } });
    return response.data;
  },
  async getPulseLayout(): Promise<DashboardPulseResponse> {
    const response = await api.get<DashboardPulseResponse>('/dashboard/pulse-layout');
    return response.data;
  },
  async savePulseLayout(layout: DashboardPulseLayout): Promise<DashboardPulseResponse> {
    const response = await api.put<DashboardPulseResponse>('/dashboard/pulse-layout', layout);
    return response.data;
  },
  async resetPulseLayout(): Promise<DashboardPulseResponse> {
    const response = await api.delete<DashboardPulseResponse>('/dashboard/pulse-layout');
    return response.data;
  },
  async saveDepartmentPulseLayout(layout: DashboardPulseLayout): Promise<DashboardPulseResponse> {
    const response = await api.put<DashboardPulseResponse>('/dashboard/pulse-layout/default', layout);
    return response.data;
  },
  async resetDepartmentPulseLayout(): Promise<DashboardPulseResponse> {
    const response = await api.delete<DashboardPulseResponse>('/dashboard/pulse-layout/default');
    return response.data;
  },
  async getWork(): Promise<DashboardWork> {
    const response = await api.get<DashboardWork>('/dashboard/work');
    return response.data;
  },
  async saveWorkLayout(layout: DashboardWorkLayout): Promise<DashboardWorkLayout> {
    const response = await api.put<DashboardWorkLayout>('/dashboard/work-layout', layout);
    return response.data;
  },
  async resetWorkLayout(): Promise<DashboardWorkLayout> {
    const response = await api.delete<DashboardWorkLayout>('/dashboard/work-layout');
    return response.data;
  },
  async getAssetWidgets(): Promise<import('../components/dashboard/AssetWidgetRegistry').AssetWidgetData[]> {
    const response = await api.get<{
      widgets: import('../components/dashboard/AssetWidgetRegistry').AssetWidgetData[];
    }>('/dashboard/asset-widgets');
    return response.data.widgets;
  },
  async getStats(): Promise<DashboardStats> {
    const response = await api.get<DashboardStats>('/dashboard/stats');
    return response.data;
  },
  async getAdminSummary(): Promise<AdminSummary> {
    const response = await api.get<AdminSummary>('/dashboard/admin-summary');
    return response.data;
  },
  async getOperations(): Promise<OperationsDashboard> {
    const response = await api.get<OperationsDashboard>('/dashboard/operations');
    return response.data;
  },
  async getActionItems(params?: {
    status_filter?: string | undefined;
    assigned_to_me?: boolean | undefined;
    overdue?: boolean | undefined;
    open_only?: boolean | undefined;
    source?: 'meeting' | 'minutes' | undefined;
    assignee_id?: string | undefined;
    source_id?: string | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): Promise<ActionItemPage> {
    const response = await api.get<Partial<ActionItemPage> | undefined>('/dashboard/action-items/page', { params });
    const page = response.data ?? {};
    return {
      items: asArray(page.items ?? []),
      total: page.total ?? 0,
      open_total: page.open_total ?? 0,
      overdue_total: page.overdue_total ?? 0,
      limit: page.limit ?? 0,
      offset: page.offset ?? 0,
    };
  },
  /** Every outreach event held in the period — the full set the report's totals cover, for its export. */
  async getCommunityEngagementEvents(period: CommunityPeriod): Promise<CommunityEventReach[]> {
    const response = await api.get<CommunityEventReach[]>('/dashboard/community-engagement/events', {
      params: { period },
    });
    return response.data;
  },
  async getCommunityEngagement(period: CommunityPeriod = 'all'): Promise<CommunityEngagement> {
    const response = await api.get<CommunityEngagement>('/dashboard/community-engagement', { params: { period } });
    return response.data;
  },
  /**
   * Department name and logo.
   *
   * De-duplicated because the app shell and the dashboard both ask on a first
   * visit, guarded by different storage keys, and neither has written its key
   * by the time the other fires. It is also the one branding read that cannot
   * fall back on the response cache: `/auth/` is excluded from caching for
   * credential endpoints, and this public endpoint is caught by that prefix.
   */
  async getBranding(): Promise<{ name?: string; logo?: string | null; navigation_layout?: 'top' | 'left' }> {
    return dedupeInFlight('auth/branding', async () => {
      const response = await api.get<{ name?: string; logo?: string | null; navigation_layout?: 'top' | 'left' }>(
        '/auth/branding'
      );
      return response.data;
    });
  },
};

// ============================================
// Email Templates Service
// ============================================

export interface TemplateVariable {
  name: string;
  description: string;
}

export interface EmailTemplate {
  id: string;
  organization_id: string;
  template_type: string;
  name: string;
  description?: string;
  subject: string;
  html_body: string;
  text_body?: string;
  css_styles?: string;
  /** Which named footer this template closes with; null/absent means the department's default. */
  footer_key?: string | null;
  /** Accent hex driving the header rule, chip, panel edge and button. */
  header_accent?: string | null;
  /** The uppercase pill in the header lockup. */
  status_chip?: string | null;
  /** notice | receipt | digest */
  layout?: string | null;
  allow_attachments: boolean;
  is_active: boolean;
  default_cc?: string[];
  default_bcc?: string[];
  /** Positions whose current holders are CC'd; resolved when each email is sent. */
  default_cc_position_ids?: string[] | null;
  available_variables: TemplateVariable[];
  /**
   * Whether the department has changed anything Reset would put back.
   * Computed per request by the list endpoint only, so a template fetched
   * on its own reports the schema default rather than a real answer.
   */
  is_customized?: boolean;
  /** Messages sent with this template type. List endpoint only, as above. */
  sent_count?: number;
  /**
   * The backend's ALWAYS_SENT_TYPES: an email whose recipient has no other way
   * to get what it carries. It cannot be switched off.
   */
  always_sent?: boolean;
  /**
   * The editor offers no CC/BCC: the credential templates, and the ones that
   * name a member's medical screening, which go to the member alone.
   */
  never_copied?: boolean;
  /** Built by the action or task that sends it (a private link, a digest's list), so it cannot be scheduled. */
  never_scheduled?: boolean;
  created_at: string;
  updated_at: string;
  attachments: EmailAttachment[];
}

export interface EmailAttachment {
  id: string;
  template_id: string;
  filename: string;
  content_type: string;
  file_size: string;
  created_at: string;
}

export interface EmailTemplateUpdate {
  name?: string;
  subject?: string;
  html_body?: string;
  text_body?: string;
  css_styles?: string;
  /** Empty string selects the department's default footer. */
  footer_key?: string;
  /** One of the seven accents; the API rejects anything else. */
  header_accent?: string;
  status_chip?: string;
  /** notice | receipt | digest */
  layout?: string;
  description?: string;
  is_active?: boolean;
  allow_attachments?: boolean;
  default_cc?: string[] | null;
  default_bcc?: string[] | null;
  default_cc_position_ids?: string[] | null;
}

/** What the preview endpoint will render instead of the stored template. */
export interface TemplatePreviewOverrides {
  subject?: string;
  html_body?: string;
  text_body?: string;
  css_styles?: string;
  /** Empty string is meaningful here: it selects the department's default footer. */
  footer_key?: string;
  /**
   * One of the seven accents, or omitted. These two are typed `| undefined`
   * because a template may have neither set — the renderer then falls back to
   * the colourway shipped for its type — and the API rejects the empty string
   * an unset form field would otherwise send. See `previewOverrides` in
   * EmailTemplatesPage.
   */
  header_accent?: string | undefined;
  status_chip?: string;
  /** notice | receipt | digest, or omitted. */
  layout?: string | undefined;
}

/**
 * A template as it stood before a release reset it to the shipped default,
 * with the draft Restore loads into the editor.
 *
 * `subject` / `html_body` / `text_body` are the backup as saved. The
 * `restored_*` fields are the department's own wording placed inside the
 * current design; nothing is written until the admin saves the draft.
 */
export interface EmailTemplateBackup {
  id: string;
  template_id: string | null;
  /** The revision that took the backup. */
  reason: string;
  created_at: string;
  subject: string | null;
  html_body: string | null;
  text_body: string | null;
  restored_subject: string;
  restored_html_body: string;
  restored_text_body: string | null;
}

export interface EmailTemplatePreview {
  subject: string;
  html_body: string;
  text_body: string;
}

export interface EmailFooter {
  key: string;
  name: string;
  description?: string;
  lines: string[];
  /** Whether any part of the contact line is shown. Kept for older clients. */
  show_contact: boolean;
  show_phone: boolean;
  show_email: boolean;
  show_website: boolean;
  show_mailing_address: boolean;
}

/** The organization's own values that a footer's switches would print. */
export interface EmailFooterContactDetails {
  phone: string;
  email: string;
  website: string;
  mailing_address: string;
}

/**
 * How the department's mail picks light or dark: `auto` follows each reader's
 * device or mail app, `light` sends the light rendering only.
 */
export type EmailAppearanceChoice = 'auto' | 'light';

export interface EmailAppearance {
  appearance: EmailAppearanceChoice;
}

export interface EmailFooterLibrary {
  /** Sent back on save, so a save over somebody else's change is refused (409). */
  version: string;
  default_key: string;
  footers: EmailFooter[];
  /** Variables a footer line may use — the organization-wide ones only. */
  variables: TemplateVariable[];
  /** Templates currently closing with each footer, keyed by footer key. */
  usage: Record<string, number>;
  contact_details: EmailFooterContactDetails;
}

export const reportsService = {
  async getAvailableReports(): Promise<{
    available_reports: Array<{ id: string; title: string; description: string; category: string; available: boolean }>;
  }> {
    const response = await api.get<{
      available_reports: Array<{
        id: string;
        title: string;
        description: string;
        category: string;
        available: boolean;
      }>;
    }>('/reports/available');
    return response.data;
  },

  async generateReport(data: {
    report_type: string;
    start_date?: string;
    end_date?: string;
    filters?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    const response = await api.post<Record<string, unknown>>('/reports/generate', data);
    return response.data;
  },
};

// ============================================
// Notifications Service
// ============================================

export interface NotificationRuleRecord {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  trigger: string;
  category: string;
  channel: string;
  enabled: boolean;
  config: unknown;
  /**
   * Whether a sender actually consults this rule. Rules for triggers that
   * have no sender yet are stored and listed but never read — the UI says so
   * rather than showing them as plain "Active".
   */
  enforced: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface NotificationLogRecord {
  id: string;
  organization_id: string;
  rule_id: string | null;
  rule_name: string | null;
  recipient_id: string | null;
  recipient_email: string | null;
  recipient_name: string | null;
  channel: string;
  category: string | null;
  subject: string | null;
  message: string | null;
  sent_at: string;
  delivered: boolean;
  read: boolean;
  read_at: string | null;
  pinned: boolean;
  error: string | null;
  action_url: string | null;
  metadata: Record<string, unknown> | null;
  expires_at: string | null;
  created_at: string;
}

/**
 * One page of a notification list.
 *
 * `next_cursor` is the authoritative "there is more" signal, and it is `null`
 * — not omitted — at the end of the list. Both routes always send the key.
 * Prefer it over comparing loaded rows against `total`, which a notification
 * arriving mid-paging makes disagree with the server: the case cursor
 * pagination exists to handle.
 *
 * `total` is the size of the current filtered list and **nothing more**. It is
 * not a remaining-count for the tail, because it includes rows *ahead* of your
 * cursor that a continuation can never return — so `total - loaded` overstates
 * what is left by however many notifications arrived since paging began, and
 * overstates it during a fan-out, when a member is most likely to be paging.
 * Do not label a "Load more" control from it; that arithmetic was removed from
 * NotificationsPage for exactly this reason.
 */
export interface NotificationLogPage {
  logs: NotificationLogRecord[];
  total: number;
  skip: number;
  limit: number;
  next_cursor?: string | null;
}

export interface NotificationsSummary {
  total_rules: number;
  active_rules: number;
  emails_sent_this_month: number;
  notifications_sent_this_month: number;
}

/** Qualifications entered directly on a member's record (QUAL-1). */
type QualificationCatalogue = import('../types/user').QualificationCatalogue;
type DepartmentQualificationSave = import('../types/user').DepartmentQualificationSave;
type DepartmentQualificationUpdate = import('../types/user').DepartmentQualificationUpdate;

/**
 * The catalogue with both lists present. Three screens map over them on
 * arrival, so a body missing either one (a proxy's error page served as 200,
 * an older server) would otherwise throw in render instead of showing an
 * empty list.
 */
const settledCatalogue = (data: Partial<QualificationCatalogue> | null | undefined): QualificationCatalogue => ({
  built_in: Array.isArray(data?.built_in) ? data.built_in : [],
  // Each entry's own lists too: the panel reads their lengths.
  department: Array.isArray(data?.department)
    ? data.department.map((q) => ({
        ...q,
        seats: Array.isArray(q.seats) ? q.seats : [],
        courses: Array.isArray(q.courses) ? q.courses : [],
      }))
    : [],
});

/**
 * The qualification catalogue: the built-in list and the department's own.
 * Every write resolves with the catalogue as it now stands.
 */
export const qualificationCatalogueService = {
  /** `fresh` reads past the GET cache, for a caller that knows it is stale. */
  async get(options: { fresh?: boolean } = {}): Promise<QualificationCatalogue> {
    const response = await api.get<Partial<QualificationCatalogue>>(
      '/qualifications',
      options.fresh ? { _skipCache: true } : undefined
    );
    return settledCatalogue(response.data);
  },

  async create(data: DepartmentQualificationSave): Promise<QualificationCatalogue> {
    const response = await api.post<Partial<QualificationCatalogue>>('/qualifications/department', data);
    return settledCatalogue(response.data);
  },

  async update(id: string, data: DepartmentQualificationUpdate): Promise<QualificationCatalogue> {
    const response = await api.put<Partial<QualificationCatalogue>>(
      `/qualifications/department/${encodeURIComponent(id)}`,
      data
    );
    return settledCatalogue(response.data);
  },

  /** Refused with 409 while a member has it on record or a seat lists it. */
  async remove(id: string): Promise<QualificationCatalogue> {
    const response = await api.delete<Partial<QualificationCatalogue>>(
      `/qualifications/department/${encodeURIComponent(id)}`
    );
    return settledCatalogue(response.data);
  },
};

export const memberQualificationService = {
  async list(userId: string): Promise<import('../types/user').MemberQualification[]> {
    const response = await api.get<import('../types/user').MemberQualification[]>(`/users/${userId}/qualifications`);
    // The profile maps over this on arrival, and since department
    // qualifications the card opens for training officers too: a body that
    // is not a list must read as none on record, not throw in render.
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Records or corrects one qualification; resolves with the member's updated list. */
  async save(
    userId: string,
    code: string,
    data: import('../types/user').MemberQualificationSave
  ): Promise<import('../types/user').MemberQualification[]> {
    const response = await api.put<import('../types/user').MemberQualification[]>(
      `/users/${userId}/qualifications/${encodeURIComponent(code)}`,
      data
    );
    return response.data;
  },

  /**
   * Removes one qualification. `source` is the kind of card the officer was
   * looking at: removing an entry made by hand can leave the card standing on
   * completed training, and the server refuses to then remove that on a
   * repeat of the same request. A card completed training earned is
   * withdrawn, not deleted; `reason` is kept on it.
   */
  async remove(
    userId: string,
    code: string,
    source: import('../types/user').MemberQualification['source'],
    reason?: string
  ): Promise<import('../types/user').MemberQualification[]> {
    const response = await api.delete<import('../types/user').MemberQualification[]>(
      `/users/${userId}/qualifications/${encodeURIComponent(code)}`,
      // The reason goes in the body: the address is what access logs keep.
      reason ? { params: { source }, data: { reason } } : { params: { source } }
    );
    return response.data;
  },

  /** Brings back a qualification an officer withdrew; resolves with the member's updated list. */
  async restore(userId: string, code: string): Promise<import('../types/user').MemberQualification[]> {
    const response = await api.post<import('../types/user').MemberQualification[]>(
      `/users/${userId}/qualifications/${encodeURIComponent(code)}/restore`
    );
    return response.data;
  },

  /** Checks a CSV (dryRun) or writes the rows that pass. */
  async importCsv(
    file: File,
    dryRun: boolean,
    previewToken?: string
  ): Promise<import('../types/user').QualificationImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<import('../types/user').QualificationImportResult>(
      '/users/qualifications/import',
      formData,
      {
        // The token of the check being confirmed: the server refuses to write
        // anything that check did not show.
        params: previewToken ? { dry_run: dryRun, preview_token: previewToken } : { dry_run: dryRun },
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },
};

type PastPosition = import('../types/role').PastPosition;
type PastPositionWrite = import('../types/role').PastPositionWrite;

/** Each write answers with the member's whole list of earlier positions. */
export const memberPastPositionService = {
  async options(userId: string): Promise<import('../types/role').PastPositionOption[]> {
    const response = await api.get<import('../types/role').PastPositionOption[]>(
      `/users/${userId}/past-positions/options`
    );
    return asArray(response.data);
  },

  async add(userId: string, data: PastPositionWrite): Promise<PastPosition[]> {
    const response = await api.post<PastPosition[]>(`/users/${userId}/past-positions`, data);
    return asArray(response.data);
  },

  async update(userId: string, id: string, data: PastPositionWrite): Promise<PastPosition[]> {
    const response = await api.put<PastPosition[]>(`/users/${userId}/past-positions/${id}`, data);
    return asArray(response.data);
  },

  async remove(userId: string, id: string): Promise<PastPosition[]> {
    const response = await api.delete<PastPosition[]>(`/users/${userId}/past-positions/${id}`);
    return asArray(response.data);
  },
};

export const memberStatusService = {
  async changeStatus(
    userId: string,
    data: import('../types/user').MemberStatusChangeRequest
  ): Promise<import('../types/user').MemberStatusChangeResponse> {
    const response = await api.patch<import('../types/user').MemberStatusChangeResponse>(
      `/users/${userId}/status`,
      data
    );
    return response.data;
  },

  async getStatusChange(userId: string): Promise<import('../types/user').StatusChangeRecord> {
    const response = await api.get<import('../types/user').StatusChangeRecord>(`/users/${userId}/status-change`);
    return response.data;
  },

  /** Rewords the reason for the last status change; null clears it. Nothing else about the change moves. */
  async updateStatusChangeReason(
    userId: string,
    reason: string | null
  ): Promise<import('../types/user').StatusChangeRecord> {
    const response = await api.patch<import('../types/user').StatusChangeRecord>(
      `/users/${userId}/status-change-reason`,
      { reason }
    );
    return response.data;
  },

  async reactivateMember(
    userId: string,
    data: { reason?: string | undefined } & import('../types/user').RejoinServiceOptions
  ): Promise<import('../types/user').MemberReactivationResponse> {
    const response = await api.post<import('../types/user').MemberReactivationResponse>(
      `/users/${userId}/reactivate`,
      data
    );
    return response.data;
  },

  async anonymizeMember(userId: string): Promise<import('../types/user').MemberAnonymizationResponse> {
    const response = await api.post<import('../types/user').MemberAnonymizationResponse>(`/users/${userId}/anonymize`);
    return response.data;
  },

  async getServiceHistory(userId: string): Promise<import('../types/user').ServiceHistory> {
    const response = await api.get<import('../types/user').ServiceHistory>(`/users/${userId}/service-history`);
    return response.data;
  },

  /** Replaces the member's whole stint list; the backend validates it as a set. */
  async replaceServicePeriods(
    userId: string,
    periods: import('../types/user').ServicePeriodInput[],
    revision: string,
    hireDate: string | null
  ): Promise<import('../types/user').ServiceHistory> {
    const response = await api.put<import('../types/user').ServiceHistory>(`/users/${userId}/service-periods`, {
      periods,
      revision,
      hire_date: hireDate,
    });
    return response.data;
  },

  /** Who the member reports to now, and every earlier assignment. */
  async getSupervisor(userId: string): Promise<import('../types/user').MemberSupervisor> {
    const response = await api.get<import('../types/user').MemberSupervisor>(`/users/${userId}/supervisor`);
    return { ...response.data, history: asArray(response.data?.history) };
  },

  /** The current members the caller supervises today (owner decision 2026-11-01, crew views). */
  async getMyCrew(): Promise<import('../types/user').CrewMember[]> {
    const response = await api.get<{ members?: import('../types/user').CrewMember[] }>('/users/me/crew');
    return asArray(response.data?.members ?? []);
  },

  /** Every current member and who they report to today (owner decision 2026-12-15, org chart). */
  async getReportingLines(): Promise<import('../types/user').ReportingLines> {
    const response = await api.get<Partial<import('../types/user').ReportingLines>>('/users/reporting-lines');
    return { as_of: response.data?.as_of ?? '', members: asArray(response.data?.members ?? []) };
  },

  /** Members with the years for a tier an officer confirms, "Not now" ones included. */
  async getTierAdvancements(): Promise<import('../types/user').TierAdvancements> {
    const response = await api.get<Partial<import('../types/user').TierAdvancements>>(
      '/users/membership-tiers/advancements'
    );
    return {
      as_of: response.data?.as_of ?? '',
      has_confirmed_tier: response.data?.has_confirmed_tier ?? false,
      members: asArray(response.data?.members ?? []),
    };
  },

  async confirmTierAdvancement(
    userId: string,
    payload: { tier_id: string; granted_on: string; note?: string | undefined }
  ): Promise<void> {
    await api.post(`/users/${userId}/tier-advancement`, payload);
  },

  /** "Not now": off the waiting list until put back. */
  async deferTierAdvancement(userId: string, payload: { tier_id: string; note?: string | undefined }): Promise<void> {
    await api.post(`/users/${userId}/tier-advancement/deferral`, payload);
  },

  async resumeTierAdvancement(userId: string, tierId: string): Promise<void> {
    await api.delete(`/users/${userId}/tier-advancement/deferral/${encodeURIComponent(tierId)}`);
  },

  /** Current members who may be named as this member's supervisor. */
  async getSupervisorCandidates(userId: string): Promise<import('../types/user').SupervisorCandidate[]> {
    const response = await api.get<{ candidates: import('../types/user').SupervisorCandidate[] }>(
      `/users/${userId}/supervisor/candidates`
    );
    return asArray(response.data?.candidates);
  },

  /** Set or change the supervisor; an omitted start date means today on the department's calendar. */
  async setSupervisor(
    userId: string,
    payload: { supervisor_id: string; starts_on?: string | undefined }
  ): Promise<import('../types/user').MemberSupervisor> {
    const response = await api.put<import('../types/user').MemberSupervisor>(`/users/${userId}/supervisor`, payload);
    return { ...response.data, history: asArray(response.data?.history) };
  },

  /** End the current assignment on `ends_on` (inclusive; omitted means today). */
  async endSupervisor(
    userId: string,
    payload: { ends_on?: string | undefined }
  ): Promise<import('../types/user').MemberSupervisor> {
    const response = await api.post<import('../types/user').MemberSupervisor>(
      `/users/${userId}/supervisor/end`,
      payload
    );
    return { ...response.data, history: asArray(response.data?.history) };
  },

  async getOverduePropertyReturns(): Promise<{
    overdue_count: number;
    members: import('../types/user').OverdueMember[];
  }> {
    const response = await api.get<{ overdue_count: number; members: import('../types/user').OverdueMember[] }>(
      '/users/property-return-reminders/overdue'
    );
    return { ...response.data, members: asArray(response.data?.members) };
  },

  async processPropertyReturnReminders(): Promise<{
    reminders_sent: number;
    /** Members a reminder came due for whose email did not go out. */
    members_not_emailed: number;
    dropped_members_checked: number;
  }> {
    const response = await api.post<{
      reminders_sent: number;
      members_not_emailed: number;
      dropped_members_checked: number;
    }>('/users/property-return-reminders/process');
    return response.data;
  },

  async getPropertyReturnPreview(userId: string): Promise<import('../types/user').PropertyReturnReport> {
    const response = await api.get<import('../types/user').PropertyReturnReport>(
      `/users/${userId}/property-return-report`
    );
    return { ...response.data, items: asArray(response.data?.items) };
  },

  /** The department's tier names, for any signed-in member (no rules or benefits). */
  async getTierNames(): Promise<import('../types/user').MembershipTierName[]> {
    const response = await api.get<{ tiers: import('../types/user').MembershipTierName[] }>(
      '/users/membership-tiers/names'
    );
    return asArray(response.data?.tiers ?? []);
  },

  async getTierConfig(): Promise<import('../types/user').MembershipTierConfig> {
    const response = await api.get<import('../types/user').MembershipTierConfig>('/users/membership-tiers/config');
    return response.data;
  },

  async updateTierConfig(
    config: import('../types/user').MembershipTierConfig
  ): Promise<import('../types/user').MembershipTierConfig> {
    const response = await api.put<import('../types/user').MembershipTierConfig>(
      '/users/membership-tiers/config',
      config
    );
    return response.data;
  },

  // Leave of Absence
  async listLeavesOfAbsence(params?: { user_id?: string; active_only?: boolean }): Promise<LeaveOfAbsenceResponse[]> {
    return getAllPages<LeaveOfAbsenceResponse>('/users/leaves-of-absence', params);
  },

  async getMemberLeaves(userId: string, activeOnly = true): Promise<LeaveOfAbsenceResponse[]> {
    const response = await api.get<LeaveOfAbsenceResponse[]>(`/users/${userId}/leaves-of-absence`, {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  async getMyLeaves(config?: AxiosRequestConfig): Promise<LeaveOfAbsenceResponse[]> {
    const response = await api.get<LeaveOfAbsenceResponse[]>('/users/leaves-of-absence/me', config);
    return asArray(response.data);
  },

  async createLeaveOfAbsence(data: {
    user_id: string;
    leave_type: string;
    reason?: string | undefined;
    start_date: string;
    end_date?: string | undefined;
    exempt_from_training_waiver?: boolean;
  }): Promise<LeaveOfAbsenceResponse> {
    const response = await api.post<LeaveOfAbsenceResponse>('/users/leaves-of-absence', data);
    return response.data;
  },

  // An update payload: an omitted key is left alone, an explicit null clears
  // (Pitfall #1) — a permanent leave sends `end_date: null`.
  async updateLeaveOfAbsence(
    leaveId: string,
    data: {
      leave_type?: string;
      reason?: string | null;
      start_date?: string;
      end_date?: string | null;
      active?: boolean;
      exempt_from_training_waiver?: boolean;
    }
  ): Promise<LeaveOfAbsenceResponse> {
    const response = await api.patch<LeaveOfAbsenceResponse>(`/users/leaves-of-absence/${leaveId}`, data);
    return response.data;
  },

  async deleteLeaveOfAbsence(leaveId: string): Promise<void> {
    await api.delete(`/users/leaves-of-absence/${leaveId}`);
  },

  // Training Waivers
  async listTrainingWaivers(params?: { user_id?: string; active_only?: boolean }): Promise<TrainingWaiverResponse[]> {
    return getAllPages<TrainingWaiverResponse>('/training/waivers', params);
  },

  async createTrainingWaiver(data: {
    user_id: string;
    waiver_type: string;
    reason?: string | undefined;
    start_date: string;
    end_date?: string | undefined;
    requirement_ids?: string[];
  }): Promise<TrainingWaiverResponse> {
    const response = await api.post<TrainingWaiverResponse>('/training/waivers', data);
    return response.data;
  },

  async deleteTrainingWaiver(waiverId: string): Promise<void> {
    await api.delete(`/training/waivers/${waiverId}`);
  },
};

// ============================================
// Department Messages Service
// ============================================

export interface DepartmentMessageRecord {
  id: string;
  organization_id: string;
  title: string;
  body: string;
  priority: 'normal' | 'important' | 'urgent';
  target_type: 'all' | 'roles' | 'statuses' | 'members';
  target_roles?: string[];
  target_statuses?: string[];
  target_member_ids?: string[];
  is_pinned: boolean;
  is_active: boolean;
  is_persistent: boolean;
  requires_acknowledgment: boolean;
  posted_by?: string;
  expires_at?: string;
  scheduled_at?: string;
  created_at?: string;
  updated_at?: string;
}

export interface InboxMessage {
  id: string;
  title: string;
  body: string;
  priority: 'normal' | 'important' | 'urgent';
  target_type: string;
  is_pinned: boolean;
  is_persistent: boolean;
  requires_acknowledgment: boolean;
  posted_by?: string;
  author_name?: string;
  created_at?: string;
  expires_at?: string;
  is_read: boolean;
  read_at?: string;
  is_acknowledged: boolean;
  acknowledged_at?: string;
}

export interface MessageStats {
  message_id: string;
  total_targeted: number;
  total_reads: number;
  total_acknowledged: number;
}

export interface AckReportRecipient {
  user_id: string;
  name: string;
  status?: string;
  is_read: boolean;
  read_at?: string;
  is_acknowledged: boolean;
  acknowledged_at?: string;
  /** Given before members were last asked to acknowledge again; it no longer counts. */
  previous_acknowledged_at?: string | null;
  /**
   * The member was removed from the audience after this message published.
   * Their receipt is kept as evidence — it is the only record that they read
   * or acknowledged it — but they are outside the totals and can no longer
   * act on it, so an unacknowledged one is not an outstanding obligation.
   */
  removed_from_audience?: boolean;
  /** Null when no send was attempted on that channel (MSG-12). */
  email_delivery?: DeliveryState | null;
  sms_delivery?: DeliveryState | null;
}

/**
 * One channel's delivery to one member. `retrying` is a failed or held-back
 * attempt that the server will try again at `next_attempt_at`; `failed` means
 * the retries are spent (or the message can no longer go out).
 */
export interface DeliveryState {
  status: 'pending' | 'delivered' | 'retrying' | 'failed';
  attempts: number;
  next_attempt_at?: string | null;
  delivered_at?: string | null;
  error?: string | null;
}

export interface AcknowledgmentReport {
  message_id: string;
  requires_acknowledgment: boolean;
  total_targeted: number;
  total_read: number;
  total_acknowledged: number;
  recipients: AckReportRecipient[];
}

export interface RoleOption {
  id: string;
  name: string;
  slug: string;
}

export const shiftCompletionService = {
  async getMyReports(
    params?: StaffingTileParams & {
      start_date?: string;
      end_date?: string;
    }
  ): Promise<import('../types/training').ShiftCompletionReport[]> {
    const response = await api.get<import('../types/training').ShiftCompletionReport[]>(
      '/training/shift-reports/my-reports',
      { params }
    );
    return response.data;
  },

  async getMyStats(params?: {
    start_date?: string;
    end_date?: string;
  }): Promise<import('../types/training').TraineeShiftStats> {
    const response = await api.get<import('../types/training').TraineeShiftStats>('/training/shift-reports/my-stats', {
      params,
    });
    return response.data;
  },

  async getReportsByOfficer(params?: StaffingTileParams): Promise<import('../types/training').ShiftCompletionReport[]> {
    const response = await api.get<import('../types/training').ShiftCompletionReport[]>(
      '/training/shift-reports/by-officer',
      { params }
    );
    return response.data;
  },

  async getReport(reportId: string): Promise<import('../types/training').ShiftCompletionReport> {
    const response = await api.get<import('../types/training').ShiftCompletionReport>(
      `/training/shift-reports/${reportId}`
    );
    return response.data;
  },

  async acknowledgeReport(
    reportId: string,
    comments?: string
  ): Promise<import('../types/training').ShiftCompletionReport> {
    const response = await api.post<import('../types/training').ShiftCompletionReport>(
      `/training/shift-reports/${reportId}/acknowledge`,
      { trainee_comments: comments }
    );
    return response.data;
  },

  /** Whether the caller may review reports, and whether that comes from the department's reviewer role. */
  async getReviewAccess(): Promise<{ can_review: boolean; by_role: boolean }> {
    const response = await api.get<{ can_review: boolean; by_role: boolean }>('/training/shift-reports/review-access');
    return response.data;
  },

  async getPendingReviewReports(
    params?: StaffingTileParams
  ): Promise<import('../types/training').ShiftCompletionReport[]> {
    const response = await api.get<import('../types/training').ShiftCompletionReport[]>(
      '/training/shift-reports/pending-review',
      { params }
    );
    return response.data;
  },

  async getFlaggedReports(params?: StaffingTileParams): Promise<import('../types/training').ShiftCompletionReport[]> {
    const response = await api.get<import('../types/training').ShiftCompletionReport[]>(
      '/training/shift-reports/flagged',
      { params }
    );
    return response.data;
  },

  async getDraftReports(params?: StaffingTileParams): Promise<import('../types/training').ShiftCompletionReport[]> {
    const response = await api.get<import('../types/training').ShiftCompletionReport[]>(
      '/training/shift-reports/drafts',
      { params }
    );
    return response.data;
  },

  async submitAllDrafts(): Promise<{ submitted: number; total: number }> {
    const response = await api.post<{ submitted: number; total: number }>('/training/shift-reports/drafts/submit-all');
    return response.data;
  },

  async updateReport(
    reportId: string,
    data: import('../types/training').ShiftCompletionReportUpdate
  ): Promise<import('../types/training').ShiftCompletionReport> {
    const response = await api.put<import('../types/training').ShiftCompletionReport>(
      `/training/shift-reports/${reportId}`,
      data
    );
    return response.data;
  },

  async reviewReport(
    reportId: string,
    data: { review_status: string; reviewer_notes?: string | undefined; redact_fields?: string[] | undefined }
  ): Promise<import('../types/training').ShiftCompletionReport> {
    const response = await api.post<import('../types/training').ShiftCompletionReport>(
      `/training/shift-reports/${reportId}/review`,
      data
    );
    return response.data;
  },

  async batchReviewReports(data: {
    report_ids: string[];
    review_status: string;
    reviewer_notes?: string;
  }): Promise<{ reviewed: number; failed: number }> {
    const response = await api.post<{ reviewed: number; failed: number }>('/training/shift-reports/batch-review', data);
    return response.data;
  },

  /**
   * `mine` covers the reports the caller filed. `department` covers every
   * officer's and is refused (403) without `training.view_analytics`.
   */
  async getOfficerAnalytics(
    scope: 'mine' | 'department' = 'mine'
  ): Promise<import('../types/training').OfficerShiftAnalytics> {
    const response = await api.get<import('../types/training').OfficerShiftAnalytics>(
      '/training/shift-reports/officer-analytics',
      { params: { scope } }
    );
    return response.data;
  },

  async getShiftCrewStatus(shiftId: string): Promise<import('../types/training').ShiftCrewMember[]> {
    const response = await api.get<import('../types/training').ShiftCrewMember[]>(
      `/training/shift-reports/shift-crew/${shiftId}`
    );
    return response.data;
  },

  async batchCreateReports(
    data: import('../types/training').BatchShiftReportCreate
  ): Promise<import('../types/training').BatchShiftReportResponse> {
    const response = await api.post<import('../types/training').BatchShiftReportResponse>(
      '/training/shift-reports/batch',
      data
    );
    return response.data;
  },
};

// ============================================
// Training Module Config Service
// ============================================

export interface TestConnectionResult {
  success: boolean;
  message: string;
}

export interface IcalFeedLink {
  token: string;
  feed_path: string;
}

export interface CalcomBooking {
  external_id: string;
  title: string;
  description: string;
  location: string;
  start_time: string;
  end_time: string;
  status: string;
  attendee_emails: string[];
}

export interface SalesforceSyncResult {
  success: boolean;
  message: string;
  created: number;
  updated: number;
  failed: number;
  adopted?: number;
  skipped?: number;
  skipped_fields?: string[];
}

export interface SalesforcePullResult {
  success: boolean;
  contacts: Record<string, unknown>[];
  count: number;
  inbound_enabled: boolean;
  persisted: number;
  updated: number;
  unchanged: number;
  unmatched: number;
  failed: number;
}

export interface SalesforceReadinessObject {
  accessible: boolean;
  missing_fields: string[];
  error: string | null;
}

export interface SalesforceReadiness {
  connected: boolean;
  objects: Record<string, SalesforceReadinessObject>;
  external_id_fields_ready: boolean;
  ready: boolean;
  error?: string;
}

export interface SalesforcePreviewResult {
  success: boolean;
  total: number;
  would_create: number;
  would_update: number;
  would_adopt: number;
  skipped: number;
}

// Minimal connection-status shape returned by GET /integrations/connected — no
// config/secrets, just enough for feature modules to gate integration-backed UI.
export interface IntegrationStatus {
  integration_type: string;
  status: string;
  enabled: boolean;
}

// An active Severe or Extreme NWS alert, as the dashboard banner shows it
// (GET /integrations/weather/active-alerts). Empty unless the department turned
// the banner on for its NWS Weather Alerts integration.
export interface ActiveWeatherAlert {
  id: string;
  event: string;
  /** "Severe" or "Extreme". */
  severity: string;
  headline: string | null;
  instruction: string | null;
  area_desc: string | null;
  onset: string | null;
  expires: string | null;
}

// ---- Claude (MCP) service keys ------------------------------------------
// The plaintext key appears exactly once, in the create response; every
// other shape carries only the display prefix.
export interface McpServiceKey {
  id: string;
  name: string;
  key_prefix: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string | null;
  created_by: string | null;
  is_active: boolean;
}

export interface McpStatus {
  enabled: boolean;
  endpoint_path: string;
  access_mode: 'read_only' | 'read_write';
  expose_finance: boolean;
  expose_medical_screening: boolean;
  expose_full_schedule: boolean;
  expose_medical_supplies: boolean;
  active_key: McpServiceKey | null;
}

export interface McpKeyCreateResult {
  key: McpServiceKey;
  plaintext: string;
  revoked: McpServiceKey[];
  endpoint_path: string;
}

/** A member's Google Workspace account that needs a person to act. */
export interface GoogleWorkspaceAttentionItem {
  user_id: string;
  member_name: string;
  primary_email: string;
  issue: string;
  /** The backend's wording of the issue, the same as the email uses. */
  label: string;
  detail: string | null;
  since: string | null;
  /** Waiting long enough that the daily alert email reports it. */
  overdue: boolean;
}

/** What linking the existing roster to Google did, or (previewed) would do. */
export interface GoogleWorkspaceLinkResult {
  applied: boolean;
  linked: number;
  already_linked: number;
  unfinished: number;
  departed: number;
  not_in_google: number;
  off_domain: number;
  account_in_use: number;
}

export const integrationsService = {
  async getIntegrations(): Promise<IntegrationConfig[]> {
    const response = await api.get<IntegrationConfig[]>('/integrations');
    return asArray(response.data);
  },

  async getIntegration(integrationId: string): Promise<IntegrationConfig> {
    const response = await api.get<IntegrationConfig>(`/integrations/${integrationId}`);
    return response.data;
  },

  // Connection-status projection (no config) for non-admin cross-module callers.
  // The full list/detail endpoints require integrations.manage; this one is
  // readable by any org member so feature modules can offer integration-backed
  // options without holding the integrations-admin permission (INT-3).
  async getConnectedIntegrationStatus(): Promise<IntegrationStatus[]> {
    const response = await api.get<IntegrationStatus[]>('/integrations/connected');
    return asArray(response.data);
  },

  async getActiveWeatherAlerts(): Promise<ActiveWeatherAlert[]> {
    const response = await api.get<ActiveWeatherAlert[]>('/integrations/weather/active-alerts');
    return asArray(response.data);
  },

  async connectIntegration(integrationId: string, config: Record<string, unknown>): Promise<IntegrationConfig> {
    const response = await api.post<IntegrationConfig>(`/integrations/${integrationId}/connect`, { config });
    return response.data;
  },

  async disconnectIntegration(integrationId: string): Promise<void> {
    await api.post(`/integrations/${integrationId}/disconnect`);
  },

  async updateIntegration(integrationId: string, config: Record<string, unknown>): Promise<IntegrationConfig> {
    const response = await api.patch<IntegrationConfig>(`/integrations/${integrationId}`, { config });
    return response.data;
  },

  async testConnection(integrationId: string): Promise<TestConnectionResult> {
    const response = await api.post<TestConnectionResult>(`/integrations/${integrationId}/test-connection`);
    return response.data;
  },

  // The department events feed behind the iCalendar card. The path embeds the
  // feed's bearer token; prepend window.location.origin to subscribe.
  async getIcalFeed(integrationId: string): Promise<IcalFeedLink> {
    const response = await api.get<IcalFeedLink>(`/integrations/${integrationId}/ical-feed`);
    return response.data;
  },

  async rotateIcalFeed(integrationId: string): Promise<IcalFeedLink> {
    const response = await api.post<IcalFeedLink>(`/integrations/${integrationId}/ical-feed/rotate`);
    return response.data;
  },

  async getCalcomBookings(): Promise<CalcomBooking[]> {
    const response = await api.get<{ bookings: CalcomBooking[] }>('/integrations/calcom/bookings');
    return asArray(response.data?.bookings);
  },

  async salesforcePushMembers(): Promise<SalesforceSyncResult> {
    const response = await api.post<SalesforceSyncResult>('/integrations/salesforce/push/members');
    return response.data;
  },

  async salesforcePushTraining(): Promise<SalesforceSyncResult> {
    const response = await api.post<SalesforceSyncResult>('/integrations/salesforce/push/training');
    return response.data;
  },

  async salesforcePushEvents(): Promise<SalesforceSyncResult> {
    const response = await api.post<SalesforceSyncResult>('/integrations/salesforce/push/events');
    return response.data;
  },

  async salesforcePullContacts(): Promise<SalesforcePullResult> {
    const response = await api.post<SalesforcePullResult>('/integrations/salesforce/pull/contacts');
    return response.data;
  },

  async salesforceReadiness(): Promise<SalesforceReadiness> {
    const response = await api.get<SalesforceReadiness>('/integrations/salesforce/readiness');
    return response.data;
  },

  async salesforcePreviewMembers(): Promise<SalesforcePreviewResult> {
    const response = await api.post<SalesforcePreviewResult>('/integrations/salesforce/preview/members');
    return response.data;
  },

  // Starts the Google Calendar sign-in and returns Google's consent URL for
  // the browser to navigate to. A POST rather than a link: it records the
  // attempt and sets its nonce cookie, so it carries the CSRF header.
  async startGoogleCalendarConnect(): Promise<string> {
    const response = await api.post<{ authorization_url: string }>('/integrations/google-calendar/oauth/start');
    return response.data.authorization_url;
  },

  // The same for Outlook: returns Microsoft's sign-in URL.
  async startOutlookCalendarConnect(): Promise<string> {
    const response = await api.post<{ authorization_url: string }>('/integrations/outlook/oauth/start');
    return response.data.authorization_url;
  },

  // The same for Salesforce: returns its sign-in URL.
  async startSalesforceConnect(): Promise<string> {
    const response = await api.post<{ authorization_url: string }>('/integrations/salesforce/oauth/start');
    return response.data.authorization_url;
  },

  async getMcpStatus(): Promise<McpStatus> {
    const response = await api.get<McpStatus>('/integrations/claude-mcp/status');
    return response.data;
  },

  // ``expiresInDays`` null issues a lifetime key.
  async createMcpKey(name: string, expiresInDays: number | null): Promise<McpKeyCreateResult> {
    const response = await api.post<McpKeyCreateResult>('/integrations/claude-mcp/keys', {
      name,
      expires_in_days: expiresInDays,
    });
    return response.data;
  },

  async revokeMcpKey(keyId: string): Promise<McpServiceKey> {
    const response = await api.delete<{ key: McpServiceKey }>(`/integrations/claude-mcp/keys/${keyId}`);
    return response.data.key;
  },

  async getGoogleWorkspaceAttention(): Promise<GoogleWorkspaceAttentionItem[]> {
    const response = await api.get<{ items: GoogleWorkspaceAttentionItem[] }>(
      '/integrations/google-workspace/attention'
    );
    return asArray(response.data.items);
  },

  // Google is only read. Called without `expected` it previews the counts;
  // with the previewed count it links exactly those members, and refuses if
  // the roster changed since. A linked account is suspended when its member leaves.
  async linkExistingGoogleMembers(expected?: number): Promise<GoogleWorkspaceLinkResult> {
    const params = expected === undefined ? { apply: false } : { apply: true, expected };
    const response = await api.post<GoogleWorkspaceLinkResult>('/integrations/google-workspace/link-existing', null, {
      params,
    });
    return response.data;
  },
};

// ============================================
// Analytics API Service (backend-persisted)
// ============================================

export interface AnalyticsEventRecord {
  id: string;
  event_type: string;
  event_id: string;
  user_id?: string;
  metadata: Record<string, unknown>;
  device_type: string;
  created_at: string;
}

export interface AnalyticsMetrics {
  total_scans: number;
  successful_check_ins: number;
  failed_check_ins: number;
  success_rate: number;
  avg_time_to_check_in: number;
  device_breakdown: Record<string, number>;
  error_breakdown: Record<string, number>;
  hourly_activity: Array<{ hour: number; count: number }>;
}
