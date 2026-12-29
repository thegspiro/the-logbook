/**
 * communicationsServices — extracted from services/api.ts
 */

import type { AxiosRequestConfig } from 'axios';
import type { OutreachGoalYear } from './outreachGoalServices';
import api from './apiClient';
import type { NotificationLogScope, Standing } from '../constants/enums';
import type {
  NotificationRuleRecord,
  NotificationLogRecord,
  NotificationLogPage,
  NotificationsSummary,
  DepartmentMessageRecord,
  InboxMessage,
  MessageStats,
  AcknowledgmentReport,
  RoleOption,
  EmailTemplate,
  EmailAttachment,
  EmailTemplateUpdate,
  EmailTemplateBackup,
  EmailTemplatePreview,
  TemplatePreviewOverrides,
  EmailAppearance,
  EmailAppearanceChoice,
  EmailFooter,
  EmailFooterLibrary,
} from './adminServices';
import { asArray, expectArray } from '../utils/asArray';

export const notificationsService = {
  async getRules(params?: {
    category?: string;
    enabled?: boolean;
    search?: string;
  }): Promise<{ rules: NotificationRuleRecord[]; total: number }> {
    const response = await api.get<{ rules: NotificationRuleRecord[]; total: number }>('/notifications/rules', {
      params,
    });
    // Verified rather than trusted. Callers destructure `rules` and go straight
    // to `.some` / `.find` on it, so a body without the key crashed the page —
    // and quietly substituting `[]` is the one thing SchedulingNotificationsPanel
    // explains it must not do: with no rules loaded every switch reads as off,
    // an already-enabled notification looks disabled, and toggling it posts a
    // second rule with the same name instead of flipping the one that exists.
    // Its catch is written for exactly that, and only runs if this rejects.
    return { ...response.data, rules: expectArray(response.data?.rules, 'notification rules') };
  },

  async createRule(data: Record<string, unknown>): Promise<NotificationRuleRecord> {
    const response = await api.post<NotificationRuleRecord>('/notifications/rules', data);
    return response.data;
  },

  async getRule(ruleId: string): Promise<NotificationRuleRecord> {
    const response = await api.get<NotificationRuleRecord>(`/notifications/rules/${ruleId}`);
    return response.data;
  },

  async updateRule(ruleId: string, data: Record<string, unknown>): Promise<NotificationRuleRecord> {
    const response = await api.patch<NotificationRuleRecord>(`/notifications/rules/${ruleId}`, data);
    return response.data;
  },

  async deleteRule(ruleId: string): Promise<void> {
    await api.delete(`/notifications/rules/${ruleId}`);
  },

  async toggleRule(ruleId: string, enabled: boolean): Promise<NotificationRuleRecord> {
    const response = await api.post<NotificationRuleRecord>(`/notifications/rules/${ruleId}/toggle`, null, {
      params: { enabled },
    });
    return response.data;
  },

  /**
   * Notification send log. `scope` defaults to `'mine'` server-side — the log
   * stores the subject, body and recipient address of every notification the
   * department has sent, so the org-wide view is an explicit request and
   * requires `notifications.manage`.
   *
   * Pass `cursor` from a previous response's `next_cursor` to get the page
   * after it. The value is opaque — hand back exactly what was returned and do
   * not parse it. A cursor supersedes `skip`, so send one or the other.
   */
  async getLogs(params?: {
    channel?: string;
    scope?: NotificationLogScope;
    cursor?: string;
    skip?: number;
    limit?: number;
    /** Only deliveries that recorded an error, within the requested scope. */
    failed?: boolean;
    /** Only deliveries sent within this many days. */
    days?: number;
  }): Promise<NotificationLogPage> {
    const response = await api.get<NotificationLogPage>('/notifications/logs', { params });
    return response.data;
  },

  async markAsRead(logId: string): Promise<NotificationLogRecord> {
    const response = await api.post<NotificationLogRecord>(`/notifications/logs/${logId}/read`);
    return response.data;
  },

  async markAllLogsRead(params?: { scope?: NotificationLogScope }): Promise<{ marked_read: number }> {
    const response = await api.post<{ marked_read: number }>('/notifications/logs/read-all', null, { params });
    return response.data;
  },

  async getSummary(): Promise<NotificationsSummary> {
    const response = await api.get<NotificationsSummary>('/notifications/summary');
    return response.data;
  },

  // User-facing notification inbox. Paginates by cursor on the same terms as
  // getLogs above — the inbox grows at the front for the same reason.
  async getMyNotifications(params?: {
    include_expired?: boolean;
    include_read?: boolean;
    cursor?: string;
    skip?: number;
    limit?: number;
  }): Promise<NotificationLogPage> {
    const response = await api.get<NotificationLogPage>('/notifications/my', { params });
    return response.data;
  },

  async getMyUnreadCount(config?: AxiosRequestConfig): Promise<{ unread_count: number }> {
    const response = await api.get<{ unread_count: number }>('/notifications/my/unread-count', config);
    return response.data;
  },

  async markMyNotificationRead(logId: string): Promise<NotificationLogRecord> {
    const response = await api.post<NotificationLogRecord>(`/notifications/my/${logId}/read`);
    return response.data;
  },

  // Unread, unpinned counts per category — what the inbox's stacks show, since
  // the inbox itself only holds the pages loaded so far.
  async getMyUnreadCountsByCategory(): Promise<{ categories: Record<string, number> }> {
    const response = await api.get<{ categories: Record<string, number> }>('/notifications/my/unread-by-category');
    return response.data;
  },

  async markMyCategoryRead(category: string): Promise<{ marked_read: number }> {
    const response = await api.post<{ marked_read: number }>('/notifications/my/read-category', null, {
      params: { category },
    });
    return response.data;
  },

  async markAllMyNotificationsRead(): Promise<{ marked_read: number }> {
    const response = await api.post<{ marked_read: number }>('/notifications/my/read-all');
    return response.data;
  },

  async toggleMyNotificationPin(logId: string, pinned: boolean): Promise<NotificationLogRecord> {
    const response = await api.post<NotificationLogRecord>(`/notifications/my/${logId}/pin`, null, {
      params: { pinned },
    });
    return response.data;
  },
};

export interface DashboardStats {
  total_members: number;
  active_members: number;
  total_documents: number;
  setup_percentage: number;
  recent_events_count: number;
  pending_tasks_count: number;
}

export interface AdminSummary {
  active_members: number;
  inactive_members: number;
  total_members: number;
  upcoming_events_count: number;
  recent_admin_hours: number;
  pending_admin_hours_approvals: number;
  /**
   * Null when the organization does not run the module that produces the
   * figure — Training for the two training fields, Minutes for the two
   * action-item ones. Distinct from 0, which is a real answer: a department
   * genuinely at 0% compliance with no outstanding motions reports 0, and the
   * dashboard shows it that card. Null means "we do not run this", and the
   * card is dropped instead.
   */
  training_completion_pct: number | null;
  recent_training_hours: number | null;
  overdue_action_items: number | null;
  open_action_items: number | null;
}

export interface OperationsItem {
  key: string;
  label: string;
  severity: 'ok' | 'info' | 'warning' | 'critical';
  count: number;
  oldest_age_days?: number;
  most_urgent?: string;
  href: string;
}

export interface OperationsDashboard {
  generated_at: string;
  timezone: string;
  sections: Array<{ key: string; title: string; items: OperationsItem[] }>;
}

export interface ActionItemSummary {
  id: string;
  source: string;
  source_id: string;
  description: string;
  assignee_id?: string;
  assignee_name?: string;
  due_date?: string;
  status: string;
  priority?: string;
  completion_notes?: string | null;
  /** The meeting's title, for a meeting item; minutes items are not named. */
  source_title?: string | null;
  /** A minutes item carried into later minutes — open there, closed here. */
  carried_forward?: boolean;
  created_at: string;
}

/**
 * One page of `GET /dashboard/action-items/page` (DASH-40). The totals cover every
 * row the filters match, not just this page, and are counted with the same
 * open and overdue rules as the dashboard's Action Items tile.
 */
export interface ActionItemPage {
  items: ActionItemSummary[];
  total: number;
  open_total: number;
  overdue_total: number;
  limit: number;
  offset: number;
}

export type CommunityPeriod = 'month' | 'quarter' | 'year' | 'rolling_12' | 'all';

/** One period's outreach totals; see community_engagement_service.py for the rules. */
export interface CommunityReachTotals {
  events_held: number;
  /** Signed-in guests, or the requester's expected audience where nobody signed in. */
  people_reached: number;
  /** Guests counted: a coordinator's headcount where one was recorded, else sign-ins. */
  counted: number;
  /** Guest sign-ins alone, including at events a headcount superseded. */
  signed_in: number;
  estimated: number;
  member_hours: number;
  members_involved: number;
  requests_received: number;
  requests_completed: number;
  /** Requester feedback received in the period. */
  feedback_responses?: number;
  /** Mean rating among those responses; null when none carried one. */
  average_rating?: number | null;
}

/** Events that recorded both an expected audience and sign-ins. */
export interface CommunityTurnout {
  events: number;
  counted: number;
  signed_in: number;
  expected: number;
}

export interface CommunityReachBucket {
  /** "YYYY-MM", or "YYYY" when the report's granularity is year. */
  period: string;
  events: number;
  counted: number;
  signed_in: number;
  estimated: number;
}

export interface CommunityTypeBucket {
  /** "request": by a public request's outreach type; "department": by event type. */
  group: 'request' | 'department';
  label: string;
  events: number;
  people_reached: number;
}

/** Requester feedback received in the period for one outreach type. */
export interface CommunityFeedbackType {
  label: string;
  responses: number;
  /** Null when no response of this type carried a rating. */
  average_rating: number | null;
}

export interface CommunityEventReach {
  event_id: string;
  title: string;
  start_datetime: string;
  type_label: string;
  organization_name: string | null;
  request_id: string | null;
  signed_in: number;
  headcount: number | null;
  /** The actual audience — headcount, else sign-ins — or null when nothing was counted. */
  counted: number | null;
  expected: number | null;
  people_reached: number;
  reach_is_estimate: boolean;
  crew: number;
  member_hours: number;
  /** What happened, recorded when the event closed. */
  outcome_note?: string | null;
  materials?: CommunityMaterial[];
  photos?: 'none' | 'consented' | 'not_consented' | null;
  /** Whether the requester answered the feedback form; the export's rows only. */
  feedback_sent?: boolean;
  /** Their rating, or null when the form had none or it was left out. */
  feedback_rating?: number | null;
}

/** Something handed out at outreach events, and how many. */
export interface CommunityMaterial {
  item: string;
  quantity: number;
}

export interface CrrImpactTypeCount {
  measure_id: string;
  label: string;
  quantity: number;
  previous_quantity: number | null;
}

/** One activity type's CRR work in the period, against the previous one. */
export interface CrrImpactType {
  activity_type_id: string;
  name: string;
  activities: number;
  previous_activities: number | null;
  counts: CrrImpactTypeCount[];
}

/** A count's total within a tag or ZIP code, named with its activity type. */
export interface CrrImpactCount {
  measure_id: string;
  activity_type_name: string;
  label: string;
  quantity: number;
}

export interface CrrImpactTag {
  tag_id: string;
  kind: 'risk' | 'population';
  label: string;
  activities: number;
  counts: CrrImpactCount[];
}

export interface CrrImpactZip {
  zip_code: string;
  city: string | null;
  state: string | null;
  /** The ZIP's centre, from the bundled GeoNames data; null when unknown. */
  latitude: number | null;
  longitude: number | null;
  activities: number;
  counts: CrrImpactCount[];
}

/**
 * Community risk reduction work in the report's period. `by_tag` counts an
 * activity under every tag it carries, so its rows do not sum to `activities`.
 */
/** Juvenile firesetter intervention for a span: counts only (owner decision, 2026-11-29). */
export interface YouthFiresetterCounts {
  referrals: number;
  sessions: number;
  closed: number;
}

export interface YouthFiresetterImpact {
  current: YouthFiresetterCounts;
  /** The same span of the previous period; null for all time. */
  previous: YouthFiresetterCounts | null;
}

export interface CrrImpact {
  activities: number;
  previous_activities: number | null;
  by_type: CrrImpactType[];
  by_tag: CrrImpactTag[];
  by_zip: CrrImpactZip[];
  unplaced_activities: number;
}

export interface CommunityEngagement {
  /** The first four are all-time; everything after them follows `period`. */
  total_public_events: number;
  total_member_attendees: number;
  total_external_attendees: number;
  upcoming_public_events: number;
  period: CommunityPeriod;
  period_start: string | null;
  period_end: string;
  current: CommunityReachTotals;
  /** The same elapsed span one period earlier; null for all time. */
  previous: CommunityReachTotals | null;
  upcoming_events: number;
  turnout: CommunityTurnout;
  granularity: 'month' | 'year';
  /** Top of the rating question's scale, for "out of 5"; null when no rating question is set. */
  rating_scale_max?: number | null;
  /** The period's responses by the request's outreach type, most first; they add up to current.feedback_responses. */
  feedback_by_type?: CommunityFeedbackType[];
  by_period: CommunityReachBucket[];
  by_type: CommunityTypeBucket[];
  /** Everything handed out across the period, one line per item, most first. */
  materials?: CommunityMaterial[];
  recent_events: CommunityEventReach[];
  crr?: CrrImpact;
  /** This calendar year's outreach goals, whatever `period` is. */
  goals?: OutreachGoalYear;
  youth_firesetter?: YouthFiresetterImpact | null;
}

export type WidgetPeriod = 'month' | 'quarter' | 'year' | 'rolling_30';

export type PulseCardId = 'dues' | 'budget_threshold' | 'grant_deadlines' | 'campaign_progress' | 'public_requests';

export interface PulseCardPreference {
  id: PulseCardId;
  visible: boolean;
  title: string | null;
}

/** A Department pulse layout, written and returned as a whole. */
export interface DashboardPulseLayout {
  period: WidgetPeriod | null;
  cards: PulseCardPreference[];
}

export interface DashboardPulseResponse {
  /** Always complete: every card appears exactly once. */
  layout: DashboardPulseLayout;
  personal: boolean;
  organization_default: boolean;
  /** The member's own stored choice, not completed with the other cards. */
  personal_layout: DashboardPulseLayout | null;
}

/** A part of the department's work. Which ones a member has is the server's answer. */
export type WorkAreaId =
  | 'scheduling'
  | 'apparatus'
  | 'training'
  | 'events'
  | 'members'
  | 'gear'
  | 'facilities'
  | 'finance'
  | 'grants'
  | 'communications';

export interface WorkAreaPreference {
  id: WorkAreaId;
  visible: boolean;
}

export interface DashboardWorkLayout {
  areas: WorkAreaPreference[];
}

export interface WorkItem {
  key: string;
  area: WorkAreaId;
  title: string;
  detail: string;
  action_label: string;
  href: string;
  severity: 'critical' | 'warning';
  count: number;
}

export interface WorkFigure {
  key: string;
  area: WorkAreaId;
  label: string;
  value: string;
  context: string;
}

/** What is waiting on the signed-in member because of the positions they hold. */
export interface DashboardWork {
  titles: string[];
  /** Every area they may have, hidden ones included; empty when they have none. */
  areas: WorkAreaPreference[];
  personal: boolean;
  items: WorkItem[];
  figures: WorkFigure[];
  /** Areas something could not be read for: not the same as clear. */
  unavailable: WorkAreaId[];
}

export interface MainDashboardWidgets {
  period: WidgetPeriod;
  period_label: string;
  finance: null | {
    dues_due: number;
    dues_paid: number;
    overdue_dues: number;
    cash_in: number;
    cash_out: number;
    net_cash_flow: number;
    budgeted: number;
    spent: number;
    encumbered: number;
  };
  fundraising: null | {
    grant_deadlines_30_days: number;
    application_stages: Record<string, number>;
    campaign_raised: number;
    campaign_goal: number;
  };
  community: null | {
    public_events: number;
    member_attendees: number;
    external_attendees: number;
    pending_public_requests: number;
  };
}

/**
 * One cell of the compliance matrix.
 *
 * Everything past `expiry_date` is optional: the backend added it for the
 * triage view, a certification has no count to report, and an older server
 * omits the lot. Read every one of them defensively.
 */
export interface ComplianceMatrixCell {
  requirement_id: string;
  requirement_name: string;
  status: string;
  completion_date?: string;
  expiry_date?: string;
  progress_current?: number | null;
  progress_required?: number | null;
  progress_unit?: string | null;
  /** The target before waiver proration; differs only when waived_months > 0. */
  base_required?: number | null;
  waived_months?: number;
  /** `waived_months` by reason; a month both a leave and a waiver covered counts in both. */
  leave_months?: number;
  waiver_months?: number;
  window_start?: string | null;
  window_end?: string | null;
  /** The date this cell was judged against; overrides the matrix-level as_of. */
  as_of?: string | null;
  /** With status "catch_up": the date an existing member has until. */
  catch_up_deadline?: string | null;
  /** Met by the Chief's override rather than by the count; absent from an older server. */
  overridden?: boolean;
  /**
   * Met because every session or month of the period was excused (owner
   * decision 2026-12-01): counts as met, shown as "Excused", never as met.
   */
  excused?: boolean;
  /**
   * Hours requirements only: the average hours a month in the months nothing
   * excused, and the department's monthly pace. Displayed beside the total;
   * `status` is still graded on the total. Absent from an older server.
   */
  monthly_average?: number | null;
  monthly_needed?: number | null;
}

export interface ComplianceMatrixMember {
  user_id: string;
  member_name: string;
  requirements: ComplianceMatrixCell[];
  /** Null when nothing grades the member (standing `not_applicable`). */
  completion_pct: number | null;
  membership_type?: string | null;
  /**
   * "operational" | "administrative" | "social". Null for a custom membership
   * tier with no recorded class; absent from an older server.
   */
  member_class?: string | null;
  /** Counts of requirements that apply to this member, not to the whole org. */
  requirements_met?: number;
  requirements_total?: number;
  standing?: Standing;
}

export interface ComplianceMatrixRequirement {
  id: string;
  name: string;
  recurrence_months?: number;
  requirement_type?: string | null;
  frequency?: string | null;
  target?: number | null;
  target_unit?: string | null;
  /** The one seat whose time counts, as the department names it; null when any seat counts. */
  credited_seat_label?: string | null;
  /** The viewer may record a Chief's override on this requirement. */
  can_override?: boolean;
}

export interface ComplianceMatrix {
  members: ComplianceMatrixMember[];
  requirements: ComplianceMatrixRequirement[];
  generated_at: string;
  /** Calendar date through which every cell is settled. */
  as_of?: string;
  threshold_type?: string;
}

export interface ExpiringCertification {
  user_id: string;
  member_name: string;
  requirement_id: string;
  requirement_name: string;
  expiry_date: string;
  days_until_expiry: number;
  status: string;
}

/** One kind of member email, as classified by the backend's email policy. */
export interface MemberEmailKind {
  key: string;
  label: string;
  required: boolean;
  default_on: boolean;
  audience: 'members' | 'officers';
  includes: string[];
  rationale: string;
  legacy_preference: string | null;
  /** An optional email this department's leadership has made required. */
  department_required: boolean;
}

/** One alert the backend permits to escalate to a text message. */
export interface MemberTextAlert {
  key: string;
  label: string;
  description: string;
  email_kind: string;
}

export interface MemberEmailPolicy {
  emails: MemberEmailKind[];
  texts: MemberTextAlert[];
  text_conditions: string[];
  /** Whether the caller may change which optional emails are required. */
  can_edit: boolean;
}

const normalizeMemberEmailPolicy = (data: MemberEmailPolicy): MemberEmailPolicy => ({
  emails: asArray(data.emails),
  texts: asArray(data.texts),
  text_conditions: asArray(data.text_conditions),
  can_edit: Boolean(data.can_edit),
});

/** One current member and the optional emails they have turned off. */
export interface MemberEmailOptOut {
  user_id: string;
  name: string;
  membership_number: string | null;
  /** Email Notifications is off: every optional email the department has not made required is stopped. */
  email_notifications_off: boolean;
  /** Keys of the optional email kinds the member's own setting turns off. */
  turned_off: string[];
}

/** A page of the administrators' opt-out view. Snake case, like its module. */
export interface MemberEmailOptOutPage {
  members: MemberEmailOptOut[];
  /** Members matching the filter, across every page. */
  total: number;
  skip: number;
  limit: number;
  /** Current members of the department, opted out or not. */
  members_considered: number;
  /** Per optional kind, how many current members are not emailed it. */
  not_emailed: Record<string, number>;
  /** Optional kinds the department has made required. */
  department_required: string[];
}

export const emailTemplatesService = {
  /** Every member email and text, and whether members can opt out. Read-only. */
  async getMemberEmailPolicy(): Promise<MemberEmailPolicy> {
    const response = await api.get<MemberEmailPolicy>('/email-templates/member-email-policy');
    return normalizeMemberEmailPolicy(response.data);
  },

  /** Replace the list of optional emails this department makes required. */
  async updateMemberEmailPolicy(requiredKinds: string[]): Promise<MemberEmailPolicy> {
    const response = await api.put<MemberEmailPolicy>('/email-templates/member-email-policy', {
      required_kinds: requiredKinds,
    });
    return normalizeMemberEmailPolicy(response.data);
  },

  /**
   * Make one monthly training email required by the department, or optional
   * again, leaving every other kind as it was set.
   */
  async setEmailKindRequired(kind: string, required: boolean): Promise<MemberEmailPolicy> {
    const response = await api.put<MemberEmailPolicy>(
      `/email-templates/member-email-policy/kinds/${encodeURIComponent(kind)}`,
      { required }
    );
    return normalizeMemberEmailPolicy(response.data);
  },

  /**
   * Which current members have opted out of which optional emails. Read-only:
   * an opt-out is the member's own choice. Never cached (apiCache).
   */
  async getMemberEmailOptOuts(params: {
    kind?: string | undefined;
    skip: number;
    limit: number;
  }): Promise<MemberEmailOptOutPage> {
    const response = await api.get<MemberEmailOptOutPage>('/email-templates/member-email-opt-outs', {
      params: { skip: params.skip, limit: params.limit, ...(params.kind ? { kind: params.kind } : {}) },
    });
    const data = response.data;
    return {
      members: asArray(data.members),
      total: Number(data.total) || 0,
      skip: Number(data.skip) || 0,
      limit: Number(data.limit) || params.limit,
      members_considered: Number(data.members_considered) || 0,
      not_emailed: data.not_emailed ?? {},
      department_required: asArray(data.department_required),
    };
  },

  async getTemplates(): Promise<EmailTemplate[]> {
    const response = await api.get<EmailTemplate[]>('/email-templates');
    return asArray(response.data);
  },

  async getTemplate(templateId: string): Promise<EmailTemplate> {
    const response = await api.get<EmailTemplate>(`/email-templates/${templateId}`);
    return response.data;
  },

  async updateTemplate(templateId: string, data: EmailTemplateUpdate): Promise<EmailTemplate> {
    const response = await api.put<EmailTemplate>(`/email-templates/${templateId}`, data);
    return response.data;
  },

  /** Earlier versions of a template, newest first; reading them changes nothing. */
  async getTemplateBackups(templateId: string): Promise<EmailTemplateBackup[]> {
    const response = await api.get<EmailTemplateBackup[]>(`/email-templates/${templateId}/backups`);
    return asArray(response.data);
  },

  async resetTemplate(templateId: string): Promise<EmailTemplate> {
    const response = await api.post<EmailTemplate>(`/email-templates/${templateId}/reset`);
    return response.data;
  },

  async previewTemplate(
    templateId: string,
    context?: Record<string, unknown>,
    overrides?: TemplatePreviewOverrides,
    memberId?: string
  ): Promise<EmailTemplatePreview> {
    const response = await api.post<EmailTemplatePreview>(`/email-templates/${templateId}/preview`, {
      context: context || {},
      ...overrides,
      ...(memberId ? { member_id: memberId } : {}),
    });
    return response.data;
  },

  async uploadAttachment(templateId: string, file: File): Promise<EmailAttachment> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<EmailAttachment>(`/email-templates/${templateId}/attachments`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  async deleteAttachment(templateId: string, attachmentId: string): Promise<void> {
    await api.delete(`/email-templates/${templateId}/attachments/${attachmentId}`);
  },

  /** `fresh` skips the response cache, for re-reading after a refused save. */
  async getFooters(options?: { fresh?: boolean }): Promise<EmailFooterLibrary> {
    const response = await api.get<EmailFooterLibrary>(
      '/email-templates/footers',
      options?.fresh ? { _skipCache: true } : undefined
    );
    return response.data;
  },

  /** Saved whole: the default and the list have to stay consistent. */
  async updateFooters(data: {
    version: string;
    default_key: string;
    footers: EmailFooter[];
  }): Promise<EmailFooterLibrary> {
    const response = await api.put<EmailFooterLibrary>('/email-templates/footers', data);
    return response.data;
  },

  async getAppearance(): Promise<EmailAppearance> {
    const response = await api.get<EmailAppearance>('/email-templates/appearance');
    return response.data;
  },

  async updateAppearance(appearance: EmailAppearanceChoice): Promise<EmailAppearance> {
    const response = await api.put<EmailAppearance>('/email-templates/appearance', { appearance });
    return response.data;
  },
};

// ============================================
// Department Offices (email signature holders)
// ============================================

export interface OfficerCandidate {
  id: string;
  name: string;
}

export interface OfficerVariable {
  name: string;
  description: string;
}

export interface DepartmentOfficer {
  office_key: string;
  label: string;
  category: string;
  default_title: string;
  position_slugs: string[];
  user_id?: string | null;
  name: string;
  title: string;
  email: string;
  phone: string;
  /** 'assigned' = pinned by an admin, 'auto' = inferred from the member's position, 'unset' = vacant */
  source: 'assigned' | 'auto' | 'unset';
  /** Raw admin overrides, distinct from the resolved values above. */
  override_name?: string | null;
  override_title?: string | null;
  override_email?: string | null;
  override_phone?: string | null;
  auto_candidates: OfficerCandidate[];
}

export interface OfficerDirectory {
  offices: DepartmentOfficer[];
  variables: OfficerVariable[];
}

export interface OfficerUpdate {
  user_id?: string | undefined;
  display_name?: string | undefined;
  title?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
}

export const officersService = {
  async getOfficers(): Promise<OfficerDirectory> {
    const response = await api.get<OfficerDirectory>('/officers');
    return response.data;
  },

  async setOfficer(officeKey: string, data: OfficerUpdate): Promise<OfficerDirectory> {
    const response = await api.put<OfficerDirectory>(`/officers/${officeKey}`, data);
    return response.data;
  },

  async clearOfficer(officeKey: string): Promise<OfficerDirectory> {
    const response = await api.delete<OfficerDirectory>(`/officers/${officeKey}`);
    return response.data;
  },
};

// ============================================
// Scheduled Emails
// ============================================

export interface ScheduledEmail {
  id: string;
  organization_id: string;
  template_id?: string;
  template_type: string;
  to_emails: string[];
  cc_emails?: string[];
  bcc_emails?: string[];
  context: Record<string, unknown>;
  scheduled_at: string;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled';
  sent_at?: string;
  error_message?: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface ScheduledEmailCreate {
  template_type: string;
  template_id?: string | undefined;
  to_emails: string[];
  cc_emails?: string[] | undefined;
  bcc_emails?: string[] | undefined;
  context: Record<string, unknown>;
  scheduled_at: string;
}

export interface ScheduledEmailUpdate {
  scheduled_at?: string;
  status?: 'cancelled';
}

export const scheduledEmailsService = {
  async create(data: ScheduledEmailCreate): Promise<ScheduledEmail> {
    const response = await api.post<ScheduledEmail>('/email-templates/schedule', data);
    return response.data;
  },

  async list(statusFilter?: string): Promise<ScheduledEmail[]> {
    const params = statusFilter ? { status_filter: statusFilter } : {};
    const response = await api.get<ScheduledEmail[]>('/email-templates/scheduled', { params });
    return asArray(response.data);
  },

  async update(id: string, data: ScheduledEmailUpdate): Promise<ScheduledEmail> {
    const response = await api.patch<ScheduledEmail>(`/email-templates/scheduled/${id}`, data);
    return response.data;
  },

  async cancel(id: string): Promise<void> {
    await api.delete(`/email-templates/scheduled/${id}`);
  },
};

// ============================================
// Message History
// ============================================

export interface MessageHistoryRecord {
  id: string;
  organization_id?: string;
  to_email: string;
  cc_emails?: string[];
  bcc_emails?: string[];
  subject: string;
  template_type?: string;
  status: 'sent' | 'failed';
  error_message?: string;
  recipient_count: number;
  sent_at: string;
  sent_by?: string;
}

export interface MessageHistoryListResponse {
  items: MessageHistoryRecord[];
  total: number;
  skip: number;
  limit: number;
}

export interface SendTestEmailRequest {
  to_email: string;
  template_id?: string | undefined;
}

/** Which delivery log a recipient report reads. */
export type RecipientReportChannel = 'email' | 'in_app';

export interface RecipientReportMember {
  user_id: string;
  name: string;
  /** Positions the member holds today. */
  positions: string[];
  count: number;
  last_sent_at: string | null;
}

/** One email template type, or one in-app category, sent in the period. */
export interface RecipientReportMessage {
  key: string;
  label: string;
  /** Counted, with no recipients, positions or subjects. */
  sensitive: boolean;
  /** In-app only: recipients are listed, but the subject lines may name a member or quote a record. */
  subjects_hidden: boolean;
  /** Subject lines left out because their event is restricted or their message was not sent to everyone. */
  withheld_subject_count: number;
  total: number;
  member_count: number;
  non_member_count: number;
  last_sent_at: string | null;
  recipients: RecipientReportMember[];
  positions: { position_id: string | null; name: string; count: number }[];
  subjects: { subject: string; count: number }[];
}

/** What the holders of one position received while they held it. */
export interface RecipientReportPosition {
  /** Null for a position that has since been deleted. */
  position_id: string | null;
  name: string;
  holders: { user_id: string; name: string }[];
  total: number;
  messages: { key: string; label: string; count: number; last_sent_at: string | null }[];
  members: { user_id: string; name: string; count: number; current: boolean }[];
}

export interface RecipientReport {
  channel: RecipientReportChannel;
  /** The period reported; shorter than asked for when the log is kept for less. */
  days: number;
  max_days: number;
  since: string;
  until: string;
  total: number;
  member_count: number;
  non_member_count: number;
  /** Sensitive messages sent to members: in `total`, attributed to nobody. */
  hidden_count: number;
  messages: RecipientReportMessage[];
  positions: RecipientReportPosition[];
}

export const messageHistoryService = {
  async list(params?: {
    skip?: number | undefined;
    limit?: number | undefined;
    status_filter?: string | undefined;
    search?: string | undefined;
    sent_after?: string | undefined;
    sent_before?: string | undefined;
  }): Promise<MessageHistoryListResponse> {
    const response = await api.get<MessageHistoryListResponse>('/message-history', { params });
    return response.data;
  },

  async recipients(params: { channel: RecipientReportChannel; days: number }): Promise<RecipientReport> {
    const response = await api.get<RecipientReport>('/message-history/recipients', { params });
    return response.data;
  },

  async sendTestEmail(data: SendTestEmailRequest): Promise<MessageHistoryRecord> {
    const response = await api.post<MessageHistoryRecord>('/message-history/test-email', data);
    return response.data;
  },
};

// ============================================
// Locations Service
// ============================================

export interface Location {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  latitude?: string;
  longitude?: string;
  building?: string;
  floor?: string;
  room_number?: string;
  capacity?: number;
  facility_id?: string;
  facility_room_id?: string;
  display_code?: string;
  /** This room's kiosk accepts member ID card taps. */
  nfc_badge_check_in_enabled?: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Also the update payload (`updateLocation` takes a `Partial` of it). Optional
 * fields accept `null` because the backend dumps updates with `exclude_unset`:
 * an omitted key keeps the stored value, so a clear has to be sent as `null`.
 */
export interface LocationCreate {
  name: string;
  description?: string | null | undefined;
  address?: string | null | undefined;
  city?: string | null | undefined;
  state?: string | null | undefined;
  zip?: string | null | undefined;
  latitude?: string | null | undefined;
  longitude?: string | null | undefined;
  building?: string | null | undefined;
  floor?: string | null | undefined;
  room_number?: string | null | undefined;
  capacity?: number | null | undefined;
}

export const messagesService = {
  // Admin CRUD
  async getMessages(params?: {
    include_inactive?: boolean;
    search?: string;
    priority?: string;
    skip?: number;
    limit?: number;
  }): Promise<{ messages: DepartmentMessageRecord[]; total: number }> {
    const response = await api.get<{ messages: DepartmentMessageRecord[]; total: number }>('/messages', { params });
    return response.data;
  },
  async createMessage(data: {
    title: string;
    body: string;
    priority?: string;
    target_type?: string;
    target_roles?: string[];
    target_statuses?: string[];
    target_member_ids?: string[];
    is_pinned?: boolean;
    is_persistent?: boolean;
    requires_acknowledgment?: boolean;
    expires_at?: string;
    scheduled_at?: string;
  }): Promise<DepartmentMessageRecord> {
    const response = await api.post<DepartmentMessageRecord>('/messages', data);
    return response.data;
  },
  async getMessage(messageId: string): Promise<DepartmentMessageRecord> {
    const response = await api.get<DepartmentMessageRecord>(`/messages/${messageId}`);
    return response.data;
  },
  async updateMessage(messageId: string, data: Record<string, unknown>): Promise<DepartmentMessageRecord> {
    const response = await api.patch<DepartmentMessageRecord>(`/messages/${messageId}`, data);
    return response.data;
  },
  async deleteMessage(messageId: string): Promise<void> {
    await api.delete(`/messages/${messageId}`);
  },
  async getAvailableRoles(): Promise<RoleOption[]> {
    const response = await api.get<RoleOption[]>('/messages/roles');
    return asArray(response.data);
  },
  async getMessageStats(messageId: string): Promise<MessageStats> {
    const response = await api.get<MessageStats>(`/messages/${messageId}/stats`);
    return response.data;
  },
  async getAcknowledgmentReport(messageId: string): Promise<AcknowledgmentReport> {
    const response = await api.get<AcknowledgmentReport>(`/messages/${messageId}/acknowledgments`);
    return response.data;
  },

  // Member inbox
  async getInbox(params?: { include_read?: boolean; skip?: number; limit?: number }): Promise<InboxMessage[]> {
    const response = await api.get<InboxMessage[]>('/messages/inbox', { params });
    return asArray(response.data);
  },
  async getInboxMessage(messageId: string): Promise<InboxMessage> {
    const response = await api.get<InboxMessage>(`/messages/inbox/${messageId}`);
    return response.data;
  },
  async getUnreadCount(): Promise<{ unread_count: number }> {
    const response = await api.get<{ unread_count: number }>('/messages/inbox/unread-count');
    return response.data;
  },
  async markAsRead(messageId: string): Promise<void> {
    await api.post(`/messages/${messageId}/read`);
  },
  /** Take a standing message off the caller's own dashboard. */
  async clearMessage(messageId: string): Promise<void> {
    await api.post(`/messages/${messageId}/clear`);
  },
  async acknowledge(messageId: string): Promise<void> {
    await api.post(`/messages/${messageId}/acknowledge`);
  },
};

// ==================== Skills Testing Service ====================
