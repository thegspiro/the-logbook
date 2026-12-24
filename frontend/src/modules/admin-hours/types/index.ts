/**
 * Admin Hours Types
 */

import type { AdminHoursEntryMethod } from '../../../constants/enums';

export interface AdminHoursCategory {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  color: string | null;
  requireApproval: boolean;
  autoApproveUnderHours: number | null;
  maxHoursPerSession: number | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminHoursCategoryCreate {
  name: string;
  description?: string | undefined;
  color?: string | undefined;
  require_approval?: boolean | undefined;
  auto_approve_under_hours?: number | null | undefined;
  max_hours_per_session?: number | null | undefined;
  sort_order?: number | undefined;
}

export interface AdminHoursCategoryUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  color?: string | null | undefined;
  require_approval?: boolean | undefined;
  auto_approve_under_hours?: number | null | undefined;
  max_hours_per_session?: number | null | undefined;
  is_active?: boolean | undefined;
  sort_order?: number | undefined;
}

export interface AdminHoursEntry {
  id: string;
  organizationId: string;
  userId: string;
  categoryId: string;
  clockInAt: string;
  clockOutAt: string | null;
  durationMinutes: number | null;
  description: string | null;
  /** What the system did to the session (closed at its limit, ended by an officer). */
  systemNote?: string | null | undefined;
  /** The member changed the times of a session they did not enter by hand. */
  timesChangedByMember?: boolean | undefined;
  entryMethod: AdminHoursEntryMethod;
  status: 'active' | 'pending' | 'approved' | 'rejected' | 'withdrawn';
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  sourceEventId: string | null;
  sourceRsvpId: string | null;
  createdAt: string;
  updatedAt: string;
  categoryName: string | null;
  categoryColor: string | null;
  userName: string | null;
  approverName: string | null;
  sourceEventName: string | null;
}

export interface AdminHoursEntryCreate {
  category_id: string;
  clock_in_at: string;
  clock_out_at: string;
  description?: string | undefined;
}

export interface AdminHoursEntryEdit {
  clock_in_at?: string | undefined;
  clock_out_at?: string | undefined;
  description?: string | undefined;
  category_id?: string | undefined;
}

export interface AdminHoursPaginatedEntries {
  entries: AdminHoursEntry[];
  total: number;
  skip: number;
  limit: number;
}

export interface AdminHoursClockInResponse {
  id: string;
  categoryId: string;
  categoryName: string;
  clockInAt: string;
  status: string;
  message: string;
}

export interface AdminHoursClockOutResponse {
  id: string;
  categoryId: string;
  categoryName: string;
  clockInAt: string;
  clockOutAt: string;
  durationMinutes: number;
  status: string;
  message: string;
}

export interface AdminHoursActiveSession {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  clockInAt: string;
  elapsedMinutes: number;
  maxSessionMinutes: number | null;
}

export interface AdminHoursActiveSessionAdmin {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  userId: string;
  userName: string;
  clockInAt: string;
  elapsedMinutes: number;
  maxSessionMinutes: number | null;
  description: string | null;
}

export interface AdminHoursSummary {
  totalHours: number;
  totalEntries: number;
  approvedHours: number;
  approvedEntries: number;
  pendingHours: number;
  pendingEntries: number;
  byCategory: Array<{
    categoryId: string;
    categoryName: string;
    categoryColor: string | null;
    totalMinutes: number;
    totalHours: number;
    entryCount: number;
  }>;
  periodStart: string | null;
  periodEnd: string | null;
}

/** The department's review rules, as the server resolves them (camelCase wire). */
export interface AdminHoursReviewSettings {
  allowSelfApproval: boolean;
  resyncRequeueGrowthPercent: number;
}

export interface AdminHoursQRData {
  categoryId: string;
  categoryName: string;
  categoryDescription: string | null;
  categoryColor: string | null;
  organizationName: string | null;
}

// =============================================================================
// Event Hour Mappings
// =============================================================================

export interface EventHourMapping {
  id: string;
  organizationId: string;
  eventType: string | null;
  customCategory: string | null;
  adminHoursCategoryId: string;
  adminHoursCategoryName: string | null;
  adminHoursCategoryColor: string | null;
  percentage: number;
  isActive: boolean;
  createdAt: string;
  /**
   * Whether the crediting path reads this mapping. False for a stored mapping
   * whose event type never earns admin hours (training events credit members'
   * training records instead) — backend EVENT_TYPES_WITHOUT_ADMIN_HOURS.
   */
  inEffect?: boolean | undefined;
  /** Why the mapping is inert, when inEffect is false. */
  notInEffectReason?: string | null | undefined;
}

export interface EventHourMappingCreate {
  event_type?: string | undefined;
  custom_category?: string | undefined;
  admin_hours_category_id: string;
  percentage: number;
}

export interface EventHourMappingUpdate {
  percentage?: number | undefined;
  is_active?: boolean | undefined;
}

export interface AdminHoursComplianceItem {
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  /** The target after leave: what the member owes and is graded against. */
  requiredHours: number;
  /** The profile's target before leave lowered it. */
  baseRequiredHours: number;
  /** Months of the period a leave of absence excused at least part of. */
  waivedMonths: number;
  /** Leave covers the whole period: nothing is owed. */
  excused: boolean;
  loggedHours: number;
  frequency: string;
  status: string;
  periodStart: string;
  periodEnd: string;
}
