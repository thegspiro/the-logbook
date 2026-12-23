/**
 * Template List Component
 *
 * Displays all email templates grouped into collapsible categories.
 * The catalogue has grown past three dozen entries, so a flat list forced
 * admins to scroll the whole thing to find one notice.
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  Mail,
  Search,
  ChevronDown,
  ChevronRight,
  UserPlus,
  KeyRound,
  CalendarX,
  CalendarOff,
  CalendarClock,
  GraduationCap,
  Stethoscope,
  Vote,
  UserMinus,
  Package,
  FileText,
  ShieldAlert,
  ClipboardCheck,
  Clock,
  Undo2,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Archive,
  CalendarCheck,
  Lock,
  BarChart3,
  ListChecks,
  Copy,
  FileX,
  CalendarRange,
  UserX,
  Bell,
  ShoppingBag,
  Receipt,
  CircleDollarSign,
  Hourglass,
  DoorOpen,
  DoorClosed,
  Truck,
  Ban,
  Store,
  Lightbulb,
  PackageCheck,
  PackagePlus,
  PauseCircle,
  PlayCircle,
  BadgeCheck,
  Link2,
  ClipboardPen,
  BellRing,
  MessageSquare,
  Megaphone,
  UserCheck,
  UserCog,
  Users,
  Handshake,
  FileStack,
  ScrollText,
  ListTodo,
  ClipboardList,
} from 'lucide-react';
import { formatNumber } from '../../../utils/dateFormatting';
import type { EmailTemplate } from '../types';

/** Maps template_type to a display-friendly icon and label */
const TEMPLATE_TYPE_DISPLAY: Record<string, { icon: React.ElementType; label: string; color: string }> = {
  welcome: { icon: UserPlus, label: 'Welcome Email', color: 'text-green-500' },
  password_reset: { icon: KeyRound, label: 'Password Reset', color: 'text-blue-500' },
  event_cancellation: { icon: CalendarX, label: 'Event Cancellation', color: 'text-red-500' },
  event_reminder: { icon: CalendarClock, label: 'Event Reminder', color: 'text-blue-700 dark:text-blue-400' },
  event_waitlist_promotion: {
    icon: CalendarCheck,
    label: 'Off the Waitlist',
    color: 'text-green-700 dark:text-green-600',
  },
  training_approval: { icon: GraduationCap, label: 'Training Approval', color: 'text-purple-500' },
  ballot_notification: { icon: Vote, label: 'Ballot Notification', color: 'text-indigo-500' },
  member_dropped: { icon: UserMinus, label: 'Member Dropped', color: 'text-red-600' },
  inventory_change: { icon: Package, label: 'Inventory Change', color: 'text-amber-500' },
  cert_expiration: { icon: ShieldAlert, label: 'Cert Expiration Alert', color: 'text-orange-500' },
  post_event_validation: { icon: ClipboardCheck, label: 'Post-Event Validation', color: 'text-teal-500' },
  guest_headcount_reminder: { icon: Users, label: 'Outreach Close-out Reminder', color: 'text-teal-500' },
  outreach_unfilled_roles: { icon: Users, label: 'Outreach Roles Still Open', color: 'text-teal-500' },
  outreach_feedback_received: { icon: MessageSquare, label: 'Requester Feedback Received', color: 'text-teal-500' },
  outreach_feedback_reminder: { icon: MessageSquare, label: 'Requester Feedback Reminder', color: 'text-teal-500' },
  post_shift_validation: { icon: Clock, label: 'Post-Shift Validation', color: 'text-violet-500' },
  property_return_reminder: { icon: Undo2, label: 'Property Return Reminder', color: 'text-rose-500' },
  inactivity_warning: { icon: AlertTriangle, label: 'Inactivity Warning', color: 'text-yellow-500' },
  election_rollback: { icon: RotateCcw, label: 'Election Rollback', color: 'text-orange-700 dark:text-orange-600' },
  election_deleted: { icon: Trash2, label: 'Election Deleted', color: 'text-red-500' },
  election_nominations_open: {
    icon: Megaphone,
    label: 'Nominations Open',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  election_nominated: {
    icon: UserCheck,
    label: "You've Been Nominated",
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  election_nomination_accepted_for_you: {
    icon: UserCog,
    label: 'Nomination Accepted for You',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  election_proxy_authorized: {
    icon: Handshake,
    label: 'Proxy Authorized',
    color: 'text-amber-700 dark:text-amber-600',
  },
  pre_meeting_package: {
    icon: FileStack,
    label: 'Pre-Meeting Package',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  minutes_circulated: {
    icon: ScrollText,
    label: 'Minutes Ready for Review',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  minutes_action_items: {
    icon: ListTodo,
    label: 'Action Items Assigned',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  minutes_action_item_reminder: {
    icon: BellRing,
    label: 'Action Item Reminder (Minutes)',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  minutes_open_items_digest: {
    icon: ClipboardList,
    label: 'Open Action Items Digest',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  meeting_action_item_reminder: {
    icon: BellRing,
    label: 'Action Item Reminder (Meetings)',
    color: 'text-indigo-700 dark:text-indigo-400',
  },
  member_archived: { icon: Archive, label: 'Member Archived', color: 'text-theme-text-muted' },
  event_request_status: { icon: CalendarCheck, label: 'Event Request Status', color: 'text-cyan-500' },
  event_request_status_link: { icon: CalendarCheck, label: 'Event Request Status Link', color: 'text-cyan-500' },
  it_password_notification: { icon: Lock, label: 'IT Password Reset', color: 'text-blue-600' },
  election_report: { icon: BarChart3, label: 'Election Report', color: 'text-emerald-700 dark:text-emerald-600' },
  ballot_eligibility_summary: {
    icon: ListChecks,
    label: 'Ballot Eligibility Summary',
    color: 'text-amber-700 dark:text-amber-600',
  },
  duplicate_application: { icon: Copy, label: 'Duplicate Application', color: 'text-slate-500' },
  application_withdrawn: { icon: FileX, label: 'Application Withdrawn', color: 'text-slate-500' },
  application_step_completed: {
    icon: BadgeCheck,
    label: 'Application Step Completed',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_going_inactive: {
    icon: Hourglass,
    label: 'Application Going Inactive',
    color: 'text-amber-700 dark:text-amber-600',
  },
  application_status_link: {
    icon: Link2,
    label: 'Application Status Link',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_follow_up_form: {
    icon: ClipboardPen,
    label: 'Application Follow-up Form',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_contact_changed: {
    icon: ShieldAlert,
    label: 'Application Contact Details Changed',
    color: 'text-amber-700 dark:text-amber-600',
  },
  application_follow_up_reminder: {
    icon: ClipboardPen,
    label: 'Application Follow-up Form Reminder',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_follow_up_submitted: {
    icon: ClipboardPen,
    label: 'Application Follow-up Form Submitted',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_assigned: {
    icon: UserPlus,
    label: 'Applicant Assigned',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_needs_attention: {
    icon: BellRing,
    label: 'Applicant Needs Your Attention',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_interview_requested: {
    icon: MessageSquare,
    label: 'Interview Requested',
    color: 'text-blue-700 dark:text-blue-400',
  },
  application_recruitment_paused: {
    icon: PauseCircle,
    label: 'Application Kept on File (Recruitment Paused)',
    color: 'text-amber-700 dark:text-amber-600',
  },
  application_recruitment_reopened: {
    icon: PlayCircle,
    label: 'Recruitment Re-opened',
    color: 'text-emerald-700 dark:text-emerald-600',
  },
  evaluation_step_waiting: {
    icon: ClipboardPen,
    label: 'Evaluation Waiting on You',
    color: 'text-blue-700 dark:text-blue-400',
  },
  evaluation_deadline_reminder: {
    icon: Hourglass,
    label: 'Evaluation Step Due Soon',
    color: 'text-amber-700 dark:text-amber-600',
  },
  evaluation_overdue: { icon: AlertTriangle, label: 'Evaluation Step Overdue', color: 'text-red-600' },
  evaluation_finalized: {
    icon: BadgeCheck,
    label: 'Evaluation Finalized',
    color: 'text-green-700 dark:text-green-600',
  },
  evaluation_amended: {
    icon: ClipboardPen,
    label: 'Evaluation Amended',
    color: 'text-amber-700 dark:text-amber-600',
  },
  evaluation_response: {
    icon: MessageSquare,
    label: 'Evaluation Response',
    color: 'text-blue-700 dark:text-blue-400',
  },
  evaluation_deleted: { icon: Trash2, label: 'Evaluation Deleted', color: 'text-red-600' },
  suggestion_submitted: { icon: Lightbulb, label: 'Suggestion Submitted', color: 'text-amber-700 dark:text-amber-600' },
  equipment_request_update: {
    icon: PackageCheck,
    label: 'Equipment Request Update',
    color: 'text-amber-700 dark:text-amber-600',
  },
  inventory_request_submitted: {
    icon: PackagePlus,
    label: 'Inventory Request Submitted',
    color: 'text-amber-700 dark:text-amber-600',
  },
  external_course_match: { icon: GraduationCap, label: 'New Course Version to Map', color: 'text-purple-500' },
  training_record_voided: { icon: Ban, label: 'Training Record Voided', color: 'text-amber-700 dark:text-amber-600' },
  training_record_changed: { icon: GraduationCap, label: 'Training Record Updated', color: 'text-purple-500' },
  program_requirement_reopened: {
    icon: GraduationCap,
    label: 'Program Requirement Reopened',
    color: 'text-purple-500',
  },
  training_approval_reminder: {
    icon: GraduationCap,
    label: 'Training Approval Reminder',
    color: 'text-purple-500',
  },
  screening_scheduled: { icon: Stethoscope, label: 'Medical Screening Scheduled', color: 'text-purple-500' },
  screening_appointment_reminder: {
    icon: Stethoscope,
    label: 'Medical Screening Appointment Reminder',
    color: 'text-purple-500',
  },
  screening_appointment_day_of: {
    icon: Stethoscope,
    label: 'Medical Screening Day-Of Reminder',
    color: 'text-purple-500',
  },
  screening_expiry_reminder: { icon: Stethoscope, label: 'Medical Screening Due Reminder', color: 'text-purple-500' },
  medical_clearance_digest: { icon: Stethoscope, label: 'Medical Clearance Digest', color: 'text-purple-500' },
  shift_evaluation_preceptor_link: {
    icon: GraduationCap,
    label: 'Shift Evaluation Preceptor Link',
    color: 'text-purple-500',
  },
  session_waiver_requested: { icon: ClipboardCheck, label: 'Training Waiver Requested', color: 'text-purple-500' },
  session_waiver_decided: { icon: BadgeCheck, label: 'Training Waiver Decided', color: 'text-purple-500' },
  session_waiver_withdrawn: { icon: Undo2, label: 'Training Waiver Withdrawn', color: 'text-purple-500' },
  leave_of_absence_notice: { icon: CalendarOff, label: 'Leave of Absence Notice', color: 'text-purple-500' },
  leave_ending_reminder: { icon: CalendarOff, label: 'Leave Ending Reminder', color: 'text-purple-500' },
  leave_ending_officer_notice: { icon: CalendarOff, label: 'Leave Ending (Officers)', color: 'text-purple-500' },
  open_ended_leave_digest: { icon: CalendarOff, label: 'Open-Ended Leave Digest', color: 'text-purple-500' },
  leave_request_submitted: { icon: CalendarOff, label: 'Leave Request Submitted', color: 'text-purple-500' },
  leave_request_denied: { icon: CalendarOff, label: 'Leave Request Denied', color: 'text-purple-500' },
  leave_request_for_member: { icon: CalendarOff, label: 'Leave Request: Answer Needed', color: 'text-purple-500' },
  leave_request_update: { icon: CalendarOff, label: 'Leave Request Updated', color: 'text-purple-500' },
  leave_request_reminder: { icon: CalendarOff, label: 'Leave Request Reminder', color: 'text-purple-500' },
  leave_request_escalation: { icon: CalendarOff, label: 'Leave Request Escalation', color: 'text-purple-500' },
  leave_ended_early: { icon: CalendarOff, label: 'Leave Ended Early', color: 'text-purple-500' },
  leave_cover_named: { icon: CalendarOff, label: 'Leave Cover: Stand-in Named', color: 'text-purple-500' },
  leave_cover_cleared: { icon: CalendarOff, label: 'Leave Cover: Cleared', color: 'text-purple-500' },
  leave_cover_ended: { icon: CalendarOff, label: 'Leave Cover: Ended', color: 'text-purple-500' },
  meeting_waiver_requested: {
    icon: ClipboardCheck,
    label: 'Meeting Waiver Requested',
    color: 'text-blue-700 dark:text-blue-400',
  },
  meeting_waiver_decided: {
    icon: BadgeCheck,
    label: 'Meeting Waiver Decided',
    color: 'text-blue-700 dark:text-blue-400',
  },
  meeting_waiver_withdrawn: {
    icon: Undo2,
    label: 'Meeting Waiver Withdrawn',
    color: 'text-blue-700 dark:text-blue-400',
  },
  series_end_reminder: { icon: CalendarRange, label: 'Series End Reminder', color: 'text-purple-400' },
  shift_assignment: { icon: CalendarCheck, label: 'Shift Assignment', color: 'text-green-700 dark:text-green-600' },
  shift_decline: { icon: UserX, label: 'Shift Decline', color: 'text-red-400' },
  shift_reminder: { icon: Bell, label: 'Shift Reminder', color: 'text-sky-500' },
  storefront_order_confirmation: { icon: ShoppingBag, label: 'Store — Order Confirmation', color: 'text-blue-500' },
  storefront_new_order_admin: { icon: Store, label: 'Store — New Order Alert', color: 'text-blue-600' },
  storefront_order_update: { icon: Truck, label: 'Store — Order Status Change', color: 'text-teal-500' },
  storefront_order_cancelled: { icon: Ban, label: 'Store — Order Cancelled', color: 'text-red-500' },
  storefront_payment_reminder: { icon: Hourglass, label: 'Store — Payment Reminder', color: 'text-amber-500' },
  storefront_payment_received: {
    icon: Receipt,
    label: 'Store — Payment Receipt',
    color: 'text-green-700 dark:text-green-600',
  },
  storefront_window_open: { icon: DoorOpen, label: 'Store — Ordering Is Open', color: 'text-green-500' },
  storefront_window_closing: {
    icon: Hourglass,
    label: 'Store — Last Call',
    color: 'text-amber-700 dark:text-amber-600',
  },
  storefront_window_closed: { icon: DoorClosed, label: 'Store — Ordering Has Closed', color: 'text-slate-500' },
  storefront_vendor_order_placed: {
    icon: CircleDollarSign,
    label: 'Store — Order Placed With Vendor',
    color: 'text-purple-500',
  },
  custom: { icon: FileText, label: 'Custom', color: 'text-theme-text-muted' },
};

function getTemplateDisplay(type: string) {
  return (
    TEMPLATE_TYPE_DISPLAY[type] || {
      icon: Mail,
      label: type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      color: 'text-theme-text-muted',
    }
  );
}

/**
 * Category definitions, in display order. Each template type belongs to
 * exactly one category; anything not listed here lands in "Other" so a newly
 * added template type is still reachable before this map is updated.
 */
const TEMPLATE_CATEGORIES: { id: string; label: string; types: string[] }[] = [
  {
    id: 'members',
    label: 'Members & Accounts',
    types: ['welcome', 'password_reset', 'it_password_notification', 'member_dropped', 'member_archived'],
  },
  {
    id: 'prospective',
    label: 'Prospective Members',
    types: [
      'inactivity_warning',
      'duplicate_application',
      'application_withdrawn',
      'application_step_completed',
      'application_status_link',
      'application_going_inactive',
      'application_follow_up_form',
      'application_contact_changed',
      'application_follow_up_reminder',
      'application_follow_up_submitted',
      'application_assigned',
      'application_needs_attention',
      'application_interview_requested',
      'application_recruitment_paused',
      'application_recruitment_reopened',
    ],
  },
  {
    id: 'events',
    label: 'Events & Scheduling',
    types: [
      'event_reminder',
      'event_cancellation',
      'event_waitlist_promotion',
      'event_request_status',
      'event_request_status_link',
      'series_end_reminder',
      'post_event_validation',
      'guest_headcount_reminder',
      'outreach_unfilled_roles',
      'outreach_feedback_received',
      'outreach_feedback_reminder',
      'shift_assignment',
      'shift_decline',
      'shift_reminder',
      'post_shift_validation',
    ],
  },
  {
    id: 'training',
    label: 'Training & Certifications',
    types: [
      'training_approval',
      'training_approval_reminder',
      'cert_expiration',
      'external_course_match',
      'training_record_voided',
      'training_record_changed',
      'program_requirement_reopened',
      'screening_scheduled',
      'screening_appointment_reminder',
      'screening_appointment_day_of',
      'screening_expiry_reminder',
      'medical_clearance_digest',
      'shift_evaluation_preceptor_link',
      'session_waiver_requested',
      'session_waiver_decided',
      'session_waiver_withdrawn',
      'leave_of_absence_notice',
      'leave_ending_reminder',
      'leave_ending_officer_notice',
      'open_ended_leave_digest',
      'leave_request_submitted',
      'leave_request_denied',
      'leave_request_for_member',
      'leave_request_update',
      'leave_request_reminder',
      'leave_request_escalation',
      'leave_ended_early',
      'leave_cover_named',
      'leave_cover_cleared',
      'leave_cover_ended',
    ],
  },
  {
    id: 'meetings',
    label: 'Meetings & Minutes',
    types: [
      'minutes_circulated',
      'minutes_action_items',
      'minutes_action_item_reminder',
      'minutes_open_items_digest',
      'meeting_action_item_reminder',
      'meeting_waiver_requested',
      'meeting_waiver_decided',
      'meeting_waiver_withdrawn',
    ],
  },
  {
    id: 'elections',
    label: 'Elections & Voting',
    types: [
      'election_nominations_open',
      'election_nominated',
      'election_nomination_accepted_for_you',
      'election_proxy_authorized',
      'ballot_notification',
      'ballot_eligibility_summary',
      'pre_meeting_package',
      'election_report',
      'election_rollback',
      'election_deleted',
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory & Property',
    types: ['inventory_change', 'property_return_reminder', 'equipment_request_update', 'inventory_request_submitted'],
  },
  {
    id: 'evaluations',
    label: 'Performance Evaluations',
    types: [
      'evaluation_step_waiting',
      'evaluation_deadline_reminder',
      'evaluation_overdue',
      'evaluation_finalized',
      'evaluation_amended',
      'evaluation_response',
      'evaluation_deleted',
    ],
  },
  {
    id: 'suggestions',
    label: 'Suggestion Boxes',
    types: ['suggestion_submitted'],
  },
  {
    id: 'storefront',
    label: 'Department Store',
    types: [
      'storefront_order_confirmation',
      'storefront_new_order_admin',
      'storefront_order_update',
      'storefront_order_cancelled',
      'storefront_payment_reminder',
      'storefront_payment_received',
      'storefront_window_open',
      'storefront_window_closing',
      'storefront_window_closed',
      'storefront_vendor_order_placed',
    ],
  },
];

const OTHER_CATEGORY_ID = 'other';

const CATEGORY_BY_TYPE: Record<string, string> = Object.fromEntries(
  TEMPLATE_CATEGORIES.flatMap((c) => c.types.map((t) => [t, c.id]))
);

function categoryIdFor(templateType: string): string {
  return CATEGORY_BY_TYPE[templateType] ?? OTHER_CATEGORY_ID;
}

// The API orders by template_type, a MySQL ENUM, which sorts by declaration
// index — the order types happened to be added, not the order above.
const RANK_BY_TYPE: Record<string, number> = Object.fromEntries(
  TEMPLATE_CATEGORIES.flatMap((c) => c.types.map((t, i) => [t, i]))
);

function compareWithinCategory(a: EmailTemplate, b: EmailTemplate): number {
  const rank = (RANK_BY_TYPE[a.template_type] ?? Infinity) - (RANK_BY_TYPE[b.template_type] ?? Infinity);
  if (rank !== 0 && !Number.isNaN(rank)) return rank;
  return (a.name ?? '').localeCompare(b.name ?? '');
}

interface TemplateListProps {
  templates: EmailTemplate[];
  selectedId: string | null;
  onSelect: (template: EmailTemplate) => void;
}

type ListFilter = 'all' | 'active' | 'edited' | 'off';

const LIST_FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'edited', label: 'Edited' },
  { id: 'off', label: 'Off' },
];

/**
 * The line under a template's name: whether the department has reworded it,
 * and how much use it actually gets.
 *
 * "Off" alone, with no send count, because a notice nobody sends has no
 * count worth reading and the fact that it is switched off is the whole
 * answer.
 */
function rowSubtitle(template: EmailTemplate): string {
  if (!template.is_active) return 'Off';
  const state = template.is_customized ? 'Edited' : 'Default';
  const sent = template.sent_count ?? 0;
  if (sent === 0) return `${state} · never sent`;
  return `${state} · sent ${formatNumber(sent)} time${sent === 1 ? '' : 's'}`;
}

export const TemplateList: React.FC<TemplateListProps> = ({ templates, selectedId, onSelect }) => {
  const [search, setSearch] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((t) => {
      if (listFilter === 'active' && !t.is_active) return false;
      if (listFilter === 'off' && t.is_active) return false;
      if (listFilter === 'edited' && !t.is_customized) return false;
      if (!q) return true;
      const display = getTemplateDisplay(t.template_type);
      return (
        display.label.toLowerCase().includes(q) ||
        t.template_type.toLowerCase().includes(q) ||
        (t.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [templates, search, listFilter]);

  const groups = useMemo(() => {
    const byCategory = new Map<string, EmailTemplate[]>();
    for (const template of filtered) {
      const id = categoryIdFor(template.template_type);
      const bucket = byCategory.get(id) ?? [];
      bucket.push(template);
      byCategory.set(id, bucket);
    }
    const ordered = TEMPLATE_CATEGORIES.filter((c) => byCategory.has(c.id)).map((c) => ({
      id: c.id,
      label: c.label,
      templates: [...(byCategory.get(c.id) ?? [])].sort(compareWithinCategory),
    }));
    const other = byCategory.get(OTHER_CATEGORY_ID);
    if (other) {
      ordered.push({ id: OTHER_CATEGORY_ID, label: 'Other', templates: [...other].sort(compareWithinCategory) });
    }
    return ordered;
  }, [filtered]);

  // Keep the selected template visible: selecting from search, or landing on
  // the page with a template already chosen, must not leave it hidden inside a
  // collapsed category.
  const selectedCategory = useMemo(() => {
    const selected = templates.find((t) => t.id === selectedId);
    return selected ? categoryIdFor(selected.template_type) : null;
  }, [templates, selectedId]);

  useEffect(() => {
    if (!selectedCategory) return;
    setCollapsed((prev) => (prev[selectedCategory] ? { ...prev, [selectedCategory]: false } : prev));
  }, [selectedCategory]);

  const isSearching = search.trim().length > 0;

  return (
    <div className="space-y-1">
      <h2 className="text-theme-text-muted mb-2 px-3 text-xs font-semibold tracking-wider uppercase">
        Email Templates
      </h2>
      {templates.length > 8 && (
        <div className="relative mb-2 px-3">
          <Search className="text-theme-text-muted absolute top-1/2 left-5 h-3.5 w-3.5 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter templates..."
            aria-label="Filter templates"
            className="form-input py-1.5 pr-2 pl-7 text-xs"
          />
        </div>
      )}

      {/* "Which notices have we actually changed?" was previously only
          answerable by opening every one of three dozen in turn. */}
      <div className="hscroll mb-2 flex gap-1.5 px-3">
        {LIST_FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setListFilter(id)}
            aria-pressed={listFilter === id}
            /* `badge` is a label style — 20px tall, which is right for something
               that only gets read and half the tap minimum for something that
               gets pressed. These four decide what the entire list shows, so
               they are sized as the controls they are rather than as the labels
               they were borrowing from. */
            className={`badge mobile-touch-target shrink-0 px-3 transition-colors ${
              listFilter === id
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'bg-theme-surface-secondary text-theme-text-secondary hover:bg-theme-surface-hover'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {groups.map((group) => {
        // An active search expands everything — a hit hidden behind a
        // collapsed header reads as "no results".
        const isOpen = isSearching || !collapsed[group.id];
        return (
          <div key={group.id} className="mb-1">
            <button
              type="button"
              onClick={() => setCollapsed((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
              aria-expanded={isOpen}
              className="touch:min-h-11 text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary flex w-full items-center gap-1.5 rounded-md px-3 py-1.5 text-left text-xs font-semibold tracking-wide uppercase transition-colors"
            >
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="flex-1 truncate">{group.label}</span>
              <span className="text-theme-text-muted shrink-0 font-normal normal-case">{group.templates.length}</span>
            </button>

            {isOpen &&
              group.templates.map((template) => {
                const display = getTemplateDisplay(template.template_type);
                const Icon = display.icon;
                const isSelected = template.id === selectedId;
                return (
                  <button
                    key={template.id}
                    onClick={() => onSelect(template)}
                    // The subtitle is the state line now, so the type label
                    // moves here rather than disappearing: it is the only
                    // thing that says what a renamed template actually is.
                    title={display.label}
                    className={`flex w-full items-center space-x-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'border border-red-500/30 bg-red-500/10'
                        : 'hover:bg-theme-surface-hover border border-transparent'
                    }`}
                  >
                    <Icon className={`h-5 w-5 shrink-0 ${display.color}`} />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-sm font-medium ${
                          isSelected ? 'text-red-900 dark:text-red-300' : 'text-theme-text-primary'
                        }`}
                      >
                        {template.name}
                      </p>
                      <p className="text-theme-text-muted truncate text-xs">{rowSubtitle(template)}</p>
                    </div>
                    {/* A dot rather than a tick/cross pair: at 16px those two
                        icons are hard to tell apart at a glance, and the row
                        already carries a subtitle saying which it is. */}
                    <span
                      title={template.is_active ? 'Active' : 'Off'}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        template.is_active ? 'bg-green-600' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    />
                  </button>
                );
              })}
          </div>
        );
      })}

      {filtered.length === 0 && (
        <p className="text-theme-text-muted py-8 text-center text-sm">
          {search ? 'No matching templates' : 'No templates found'}
        </p>
      )}
    </div>
  );
};
