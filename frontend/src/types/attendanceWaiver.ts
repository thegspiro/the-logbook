/**
 * Session waiver requests: a member asks to be excused from one training
 * session that counts against them, and an approver the department chose
 * decides.
 *
 * Mirrors `backend/app/schemas/attendance_waiver.py`, which has no alias
 * generator, so every field is snake_case as the Python attributes are named
 * (CLAUDE.md pitfall #5).
 */

import type {
  AttendanceWaiverCapPeriod,
  AttendanceWaiverDeadline,
  AttendanceWaiverReasonText,
  AttendanceWaiverStatus,
} from '../constants/enums';
import type { WaiverAttachment, WaiverAttachmentMode } from '../services/waiverAttachmentService';

/** The department's policy for the training-session workflow. */
export interface AttendanceWaiverPolicy {
  enabled: boolean;
  deadline: AttendanceWaiverDeadline;
  /** null means no cap. */
  cap: number | null;
  cap_period: AttendanceWaiverCapPeriod;
  categories: string[];
  category_required: boolean;
  reason_text: AttendanceWaiverReasonText;
  /** Whether a member may, or must, file a document (off by default). */
  attachment: WaiverAttachmentMode;
  /** Days a closed request's documents are kept, 1–3650 (365 by default). */
  attachment_retention_days: number;
  approver_position_ids: string[];
  /** Positions emailed each final decision; never shown the reason. */
  cc_position_ids: string[];
  /** Decides the Chief's own request when the President's office is vacant, and the President's when the Chief's is. */
  chief_alternate_user_id: string | null;
}

/** `GET .../attention`: whether the caller decides requests, and how many wait on them now. */
export interface AttendanceWaiverAttention {
  decides: boolean;
  pending: number;
}

/** A position the settings screen offers, from `GET .../policy/positions`. */
export interface AttendanceWaiverPositionOption {
  id: string;
  name: string;
}

/** A current member the policy may name as the Chief's and President's alternate. */
export interface AttendanceWaiverAlternateMember {
  id: string;
  name: string;
}

/** `GET .../policy/alternate`: the picker's choices, and how the stored choice stands. */
export interface AttendanceWaiverAlternateOptions {
  members: AttendanceWaiverAlternateMember[];
  /** null when no alternate is named. `current` is false once they are no longer a current member. */
  alternate: { id: string; name: string | null; current: boolean } | null;
}

/** Whether the signed-in member may ask about one session, and the form's terms. */
export interface AttendanceWaiverEligibility {
  event_id: string;
  allowed: boolean;
  /** A stable key to branch on; `refusal` is the sentence to show. */
  refusal_code: string | null;
  refusal: string | null;
  deadline: string | null;
  deadline_preset: AttendanceWaiverDeadline;
  session_date: string | null;
  cap: number | null;
  cap_period: AttendanceWaiverCapPeriod;
  cap_used: number | null;
  cap_remaining: number | null;
  /**
   * Training only: a leave of absence or a training waiver already covers the
   * session. A warning, never a refusal: the member may still ask, but a
   * decline needs no note and opens no request (owner decision, 2026-11-30).
   */
  on_leave: boolean;
  /** The warning to show beside the request button when `on_leave`. */
  leave_notice: string | null;
  categories: string[];
  category_required: boolean;
  reason_text: AttendanceWaiverReasonText;
  /** Absent from a backend older than documents; read as `off`. */
  attachment?: WaiverAttachmentMode;
  attachment_max_count?: number;
  attachment_max_bytes?: number;
  existing_request_id: string | null;
  existing_request_status: AttendanceWaiverStatus | null;
}

/**
 * One occurrence in the answer for a whole series (owner decision
 * 2026-12-05): the single-session answer, plus whether approving it and every
 * earlier allowed occurrence would take the member past their limit. That
 * refuses nothing; the limit is enforced when a request is approved.
 */
export interface AttendanceWaiverSeriesOccurrence extends AttendanceWaiverEligibility {
  beyond_cap: boolean;
}

export interface AttendanceWaiverActionEntry {
  id: string;
  /** submitted | withdrawn | approved | denied | chief_override | voided */
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  note: string | null;
  created_at: string;
}

/**
 * One request, as its member or someone who may decide it sees it. Nobody
 * else is ever sent one, which is why `reason` is present.
 */
export interface AttendanceWaiverRequest {
  id: string;
  workflow: string;
  user_id: string;
  member_name: string | null;
  event_id: string | null;
  /**
   * Shared by the requests one series submission made; null for a request
   * made on its own. The queue groups by it, and "Approve all" takes it.
   */
  series_batch_id?: string | null;
  event_title: string;
  event_start: string;
  session_date: string;
  status: AttendanceWaiverStatus;
  category: string | null;
  reason: string | null;
  submitted_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decided_by_name: string | null;
  chief_override: boolean;
  /**
   * When a pending request closes undecided, seven days after the session
   * (UTC instant, computed by the backend); null once it is settled.
   */
  expires_at?: string | null;
  /** Set while a decider's question waits on the member. */
  info_requested_at: string | null;
  /** Set while a rescheduled session waits on the member to confirm. */
  reconfirm_requested_at: string | null;
  can_withdraw: boolean;
  can_respond: boolean;
  can_confirm: boolean;
  can_request_info: boolean;
  can_decide: boolean;
  can_override: boolean;
  /** The member may file another document now (pending, policy takes them, under the limit). */
  can_attach?: boolean;
  /** The member may remove a filed document now (pending; never the last one a policy requires). */
  can_remove_attachment?: boolean;
  /** Documents the retention sweep removed from this request; null when it never removed any. */
  attachments_removed_count?: number | null;
  /** When the latest sweep removed them (UTC). */
  attachments_removed_at?: string | null;
  /** The documents filed with the request; the service always sets this. */
  attachments?: WaiverAttachment[];
  actions: AttendanceWaiverActionEntry[];
  /**
   * The member's usage of the cap for this session's period, as approving
   * would count it (this request left out). Sent only on a one-request
   * response to someone who may decide it while it is pending, under a
   * policy with a cap; null or absent otherwise.
   */
  cap?: number | null;
  cap_period?: AttendanceWaiverCapPeriod | null;
  cap_used?: number | null;
  cap_remaining?: number | null;
}

export interface AttendanceWaiverRequestPage {
  items: AttendanceWaiverRequest[];
  total: number;
  skip: number;
  limit: number;
}

/**
 * One request as the workflow managers' report lists it. No reason or
 * category (owner decision 2026-12-15): either can be medical.
 */
export interface AttendanceWaiverReportRow {
  id: string;
  user_id: string;
  member_name: string | null;
  event_title: string;
  event_start: string;
  session_date: string;
  status: AttendanceWaiverStatus;
  chief_override: boolean;
  submitted_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
}

export interface AttendanceWaiverReportPage {
  items: AttendanceWaiverReportRow[];
  total: number;
  skip: number;
  limit: number;
}

/** The report's filters: session dates (YYYY-MM-DD, inclusive) and a status. */
export interface AttendanceWaiverReportFilters {
  date_from?: string | undefined;
  date_to?: string | undefined;
  status?: AttendanceWaiverStatus | undefined;
}

export interface AttendanceWaiverSubmit {
  event_id: string;
  category?: string | undefined;
  reason?: string | undefined;
}

/**
 * One request for each listed occurrence of a series, made together or not
 * at all; the deciders are told once (owner decision 2026-12-10).
 */
export interface AttendanceWaiverSeriesSubmit {
  event_ids: string[];
  category?: string | undefined;
  reason?: string | undefined;
}

/** A request "Approve all" could not approve, and why; it stays pending. */
export interface AttendanceWaiverSeriesLeftPending {
  request: AttendanceWaiverRequest;
  reason: string;
}

/**
 * What "Approve all" did to a series: the requests it approved, earliest
 * first, and those it left pending for a decision on their own.
 */
export interface AttendanceWaiverSeriesApproval {
  approved: AttendanceWaiverRequest[];
  left_pending: AttendanceWaiverSeriesLeftPending[];
}
