/**
 * Events Settings Tab
 *
 * Allows event administrators to configure event module settings:
 * - Event type visibility (primary tabs vs. grouped under "Other")
 * - Custom event categories (organization-defined)
 * - Public event requests, as one section whose pages follow the request's
 *   flow: overview (intake switch, lead time), request form, request types &
 *   outreach roles, handling (coordinator, checklist), emails
 *
 * Everything under Public Requests configures the community-request feature
 * only. It used to be four top-level tabs ("Outreach Types", "Pipeline",
 * "Email", "Public Form") sitting beside the module's general settings, which
 * read as though they governed every event; grouping them under one section
 * with a landing page is what says what they are for.
 *
 * Attendance has a second page, Meeting waivers, for an officer who also holds
 * meetings.manage while the Meeting Minutes module is on (owner decision,
 * 2026-12-26: this is where officers look for it). It is a page of its own
 * because it saves with a button, unlike everything else here.
 */

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Settings, Loader2, Globe, Clock, Tag, LayoutGrid, ShieldCheck, Target, Users, BellRing } from 'lucide-react';
import toast from 'react-hot-toast';
import { eventService, eventRequestService, userService } from '../services/api';
import type {
  EventModuleSettings,
  EventType,
  EventCategoryConfig,
  EmailTemplate,
  EventPositionOption,
  OutreachReminderSettings,
  StaffingRoleNeed,
} from '../types/event';
import {
  VisibilitySection,
  CategoriesSection,
  OutreachSection,
  HourTrackingSection,
  CrrCatalogueSection,
  OutreachGoalsSettings,
  AttendanceSection,
  MeetingWaiversPage,
  OutreachRemindersSection,
  PipelineSection,
  EmailSection,
  FormSection,
  PublicRequestsOverview,
  MIN_TEMPLATE_DAYS_BEFORE,
  MAX_TEMPLATE_DAYS_BEFORE,
} from './events-settings';
import type { OrgMember, EventRequestFormSummary, PublicRequestsPage } from './events-settings';
import { SettingsLayout, type SettingsSection, type SettingsSubPage } from '../components/settings/SettingsLayout';
import { useSettingsAutosave } from '../hooks/useSettingsAutosave';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { useAuthStore } from '../stores/authStore';
import { AdminMetricsSettings } from '../components/admin';
import { asArray } from '../utils/asArray';
import { useConfirm } from '../contexts/ConfirmContext';
import { getErrorMessage } from '../utils/errorHandling';

// ─── Helpers ────────────────────────────────────────────────────────────────────

/** Convert a human label to a slug: "Fire Safety Demo" → "fire_safety_demo" */
const toSlug = (label: string): string =>
  label
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '');

/**
 * The key a new entry is stored under, or null when its name is already on the
 * list. Names are what the officer compares, so names decide: two different
 * ones can reduce to one slug ("K-9" and "K9"), and one in another alphabet or
 * all symbols reduces to nothing, which made the second such name "already
 * exist" and the first one's key empty.
 */
const newKey = (label: string, taken: readonly { key: string; label: string }[]): string | null => {
  const name = label.toLowerCase();
  if (taken.some((entry) => entry.label.trim().toLowerCase() === name)) return null;
  const base = toSlug(label).replace(/^_+$/, '') || 'custom';
  let key = base;
  for (let n = 2; taken.some((entry) => entry.key === key); n += 1) key = `${base}_${n}`;
  return key;
};

/** The list with `value` present or absent, whichever `included` asks for. */
const withMembership = <T,>(list: readonly T[], value: T, included: boolean): T[] => {
  const others = list.filter((entry) => entry !== value);
  return included ? [...others, value] : others;
};

const DEFAULT_CATEGORY_COLOR = 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400';

// ─── Section Definitions ───────────────────────────────────────────────────────

type SectionKey =
  | 'visibility'
  | 'categories'
  | 'attendance'
  | 'hour_tracking'
  | 'public_requests'
  | 'outreach_reminders'
  | 'crr'
  | 'goals'
  | 'metrics';

type AttendancePage = 'general' | 'meeting_waivers';
type SubPageKey = PublicRequestsPage | AttendancePage;

/** Attendance's pages, for an officer who may set the meeting waiver policy. */
const ATTENDANCE_PAGES: SettingsSubPage<SubPageKey>[] = [
  { key: 'general', label: 'Attendance', hint: 'Attendee list, requests and responses' },
  { key: 'meeting_waivers', label: 'Meeting waivers', hint: 'Who may be excused, and who decides' },
];

const SECTIONS: SettingsSection<SectionKey, SubPageKey>[] = [
  { key: 'visibility', label: 'Visibility', icon: Settings, description: 'Primary filter categories' },
  { key: 'categories', label: 'Categories', icon: Tag, description: 'Custom event categories' },
  {
    key: 'attendance',
    label: 'Attendance',
    icon: Users,
    description: "Who sees who's going; who takes requests; when to ask for a response",
  },
  { key: 'hour_tracking', label: 'Hour Tracking', icon: Clock, description: 'Map events to admin hours' },
  {
    key: 'public_requests',
    label: 'Public Requests',
    icon: Globe,
    description: 'Outreach events the community asks your department for',
    subPages: [
      { key: 'overview', label: 'Overview', hint: 'Turn requests on; how it works' },
      { key: 'form', label: 'Request form', hint: 'The page the public fills in' },
      { key: 'types', label: 'Types & roles', hint: 'What can be requested; who staffs it' },
      { key: 'handling', label: 'Handling', hint: 'Coordinator and checklist' },
      { key: 'emails', label: 'Emails', hint: 'What the requester is told' },
    ],
  },
  {
    key: 'outreach_reminders',
    label: 'Outreach Reminders',
    icon: BellRing,
    description: 'Roles still open before an outreach event; close-out after it',
  },
  {
    key: 'crr',
    label: 'CRR Catalogue',
    icon: ShieldCheck,
    description: 'Community risk reduction activities, their counts and tags',
  },
  { key: 'goals', label: 'Outreach Goals', icon: Target, description: 'Yearly targets for outreach and CRR figures' },
  { key: 'metrics', label: 'Headline Metrics', icon: LayoutGrid, description: 'The numbers under the page title' },
];

// ─── Main Component ─────────────────────────────────────────────────────────────

interface EventsSettingsTabProps {
  /** Called after the headline metrics save, so the frame above can refetch. */
  onMetricsSaved?: (() => void) | undefined;
}

const EventsSettingsTab: React.FC<EventsSettingsTabProps> = ({ onMetricsSaved }) => {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  // A link may open a section (Outreach Impact's "Set goals" does). Read once:
  // the section stays in state as before. Choosing another drops the link's
  // `section` from the address, so a refresh or a copied link does not
  // reopen the one the visitor has since left.
  const [activeSection, setActiveSection] = useState<SectionKey>(
    () => SECTIONS.find((section) => section.key === searchParams.get('section'))?.key ?? 'visibility'
  );
  const [requestsPage, setRequestsPage] = useState<PublicRequestsPage>('overview');
  // Read once from the link, as `section` is.
  const [attendancePage, setAttendancePage] = useState<AttendancePage>(() =>
    searchParams.get('page') === 'meeting_waivers' ? 'meeting_waivers' : 'general'
  );
  const { isModuleOn } = useEnabledModules();
  const canSetMeetingWaivers = useAuthStore((s) => s.checkPermission)('meetings.manage') && isModuleOn('minutes');
  const sections = useMemo(
    () =>
      canSetMeetingWaivers
        ? SECTIONS.map((section) =>
            section.key === 'attendance' ? { ...section, subPages: ATTENDANCE_PAGES } : section
          )
        : SECTIONS,
    [canSetMeetingWaivers]
  );
  const onMeetingWaivers =
    activeSection === 'attendance' && attendancePage === 'meeting_waivers' && canSetMeetingWaivers;
  const [settings, setSettings] = useState<EventModuleSettings | null>(null);
  /**
   * What the server last returned, for a write to read when it runs. A failed
   * write can be retried after others have saved, and one worked out from the
   * settings on screen when it was clicked would undo them.
   */
  const settingsRef = useRef<EventModuleSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { saveState, save, retry } = useSettingsAutosave();
  const [error, setError] = useState<string | null>(null);

  // Org members for default assignee picker
  const [members, setMembers] = useState<OrgMember[]>([]);

  // Positions for the attendance-request fallback; null when they failed to
  // load, so the section says so instead of offering only "Default".
  const [positionOptions, setPositionOptions] = useState<EventPositionOption[] | null>([]);

  // Outreach type editing
  const [newTypeLabel, setNewTypeLabel] = useState('');
  const [newRoleLabel, setNewRoleLabel] = useState('');

  // Custom event category editing
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [newCategoryColor, setNewCategoryColor] = useState(DEFAULT_CATEGORY_COLOR);

  // Pipeline task editing
  const [newTaskLabel, setNewTaskLabel] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');

  // Email templates
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>([]);
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [newTemplateSubject, setNewTemplateSubject] = useState('');
  const [newTemplateBody, setNewTemplateBody] = useState('');
  const [newTemplateTrigger, setNewTemplateTrigger] = useState('');
  const [newTemplateDaysBefore, setNewTemplateDaysBefore] = useState('');

  // Form generation
  const [generatingForm, setGeneratingForm] = useState(false);
  const [eventRequestForms, setEventRequestForms] = useState<EventRequestFormSummary[]>([]);
  const [loadingForms, setLoadingForms] = useState(false);

  // ─── Data Fetching ──────────────────────────────────────────────────────────

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [data, memberList] = await Promise.all([
        eventService.getModuleSettings(),
        userService.getUsers() as Promise<OrgMember[]>,
      ]);
      // A 200 that is not a settings object — a captive portal's HTML page —
      // must land on the error state, not crash the hub through the
      // ErrorBoundary, and not render as "nothing is visible": every section
      // reads these lists unguarded, and an empty one would be a false claim
      // about the department's configuration that an admin might act on.
      if (
        !Array.isArray(data?.visible_event_types) ||
        !Array.isArray(data.outreach_event_types) ||
        !Array.isArray(data.request_pipeline?.tasks)
      ) {
        throw new TypeError('The event settings response was not a settings object');
      }
      settingsRef.current = data;
      setSettings(data);
      setMembers(memberList);
    } catch {
      setError('Failed to load event settings.');
    } finally {
      setLoading(false);
    }
    // Separate from the settings load: a failure here costs one picker, not
    // the whole screen.
    try {
      setPositionOptions(await eventService.getFallbackPositionOptions());
    } catch {
      setPositionOptions(null);
    }
  }, []);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const templates = await eventRequestService.listEmailTemplates();
        setEmailTemplates(templates);
      } catch {
        // Silently fail
      }
    };
    void fetchTemplates();
  }, []);

  const fetchEventRequestForms = useCallback(async () => {
    try {
      setLoadingForms(true);
      const response = await eventRequestService.getForms({ limit: 50 });
      setEventRequestForms(asArray(response.forms));
    } catch {
      // Silently fail — the list is supplemental
    } finally {
      setLoadingForms(false);
    }
  }, []);

  useEffect(() => {
    void fetchEventRequestForms();
  }, [fetchEventRequestForms]);

  // ─── Save Helper ───────────────────────────────────────────────────────────

  /**
   * Every control on this screen writes on change, and the header pill is the
   * single report of whether it stuck. There is deliberately no success toast:
   * this screen used to fire one per switch, which meant a member flipping four
   * visibility toggles got four stacked confirmations and would have missed a
   * real failure in among them.
   *
   * `key` names the control, so a second try at it replaces the first. `build`
   * gets the settings as they are when the write runs, not when it was clicked.
   */
  const saveSettings = async (
    key: string,
    build: (current: EventModuleSettings) => Partial<EventModuleSettings>,
    errorMsg = 'Failed to update setting.'
  ): Promise<EventModuleSettings | null> => {
    if (!settings) return null;
    setSaving(true);
    try {
      // The state update lives *inside* the saver so a retry from the status
      // pill redoes it too. Applying the response outside would leave a
      // successful retry writing the server while the switch it came from
      // stayed visibly unchanged.
      return await save(
        async () => {
          const result = await eventService.updateModuleSettings(build(settingsRef.current ?? settings));
          settingsRef.current = result;
          setSettings(result);
          return result;
        },
        { key, errorMessage: errorMsg }
      );
    } finally {
      setSaving(false);
    }
  };

  const savePipeline = (
    key: string,
    build: (current: EventModuleSettings['request_pipeline']) => Partial<EventModuleSettings['request_pipeline']>,
    errorMsg?: string
  ) =>
    saveSettings(
      key,
      ({ request_pipeline: pipeline }) => ({ request_pipeline: { ...pipeline, ...build(pipeline) } }),
      errorMsg
    );

  // ─── Event Type Visibility ──────────────────────────────────────────────────

  const toggleVisibility = (eventType: EventType) => {
    if (!settings) return;
    const current = settings.visible_event_types;
    const isVisible = current.includes(eventType);

    if (eventType === 'other' && isVisible) {
      toast.error('“Other” must always remain visible as the catch-all category.');
      return;
    }

    void saveSettings(`visible:${eventType}`, (now) => ({
      visible_event_types: withMembership(now.visible_event_types, eventType, !isVisible),
    }));
  };

  const setAttendeeVisibility = (value: 'members' | 'managers') => {
    if (!settings) return;
    // The whole `defaults` block is sent back, not just the one key: the
    // backend shallow-merges each settings section, so this is safe, and
    // sending the block keeps the patch shape identical to what the API
    // returned.
    void saveSettings(
      'attendee-visibility',
      (now) => ({ defaults: { ...now.defaults, attendee_visibility: value } }),
      'Failed to update attendee list visibility.'
    );
  };

  const setFallbackPosition = (eventType: EventType, positionId: string | null) => {
    // One key per patch: the backend merges this map key by key, and null
    // returns the type to the default.
    void saveSettings(
      `fallback-position:${eventType}`,
      () => ({ attendance_request_fallback_positions: { [eventType]: positionId } }),
      'Failed to update who receives attendance requests.'
    );
  };

  const setMandatoryRsvpWindow = (days: number) => {
    void saveSettings(
      'mandatory-rsvp-window',
      () => ({ mandatory_rsvp_window_days: days }),
      'Failed to update the mandatory event response window.'
    );
  };

  const updateOutreachReminders = (patch: Partial<OutreachReminderSettings>) => {
    if (!settings) return;
    // The whole block goes back, as with `defaults`: the backend merges the
    // section key by key, and the patch keeps the shape the API returned.
    void saveSettings(
      `outreach-reminders:${Object.keys(patch).sort().join()}`,
      (now) => ({ outreach_reminders: { ...now.outreach_reminders, ...patch } }),
      'Failed to update the outreach reminders.'
    );
  };

  const toggleCategoryVisibility = (categoryValue: string) => {
    if (!settings) return;
    const current = settings.visible_custom_categories || [];
    const isVisible = current.includes(categoryValue);
    void saveSettings(`visible-category:${categoryValue}`, (now) => ({
      visible_custom_categories: withMembership(now.visible_custom_categories || [], categoryValue, !isVisible),
    }));
  };

  // ─── Custom Event Categories ────────────────────────────────────────────────

  const addCustomCategory = async () => {
    if (!settings) return;
    const label = newCategoryLabel.trim();
    if (!label) {
      toast.error('Category name is required.');
      return;
    }

    const existing = settings.custom_event_categories || [];
    const value = newKey(
      label,
      existing.map((c) => ({ key: c.value, label: c.label }))
    );
    if (value === null) {
      toast.error('A category with that name already exists.');
      return;
    }

    const added: EventCategoryConfig = { value, label, color: newCategoryColor };
    const result = await saveSettings(
      `category:${value}`,
      (now) => ({
        custom_event_categories: [...(now.custom_event_categories || []).filter((c) => c.value !== value), added],
      }),
      'Failed to add category.'
    );
    if (result) {
      setNewCategoryLabel('');
      setNewCategoryColor(DEFAULT_CATEGORY_COLOR);
    }
  };

  const removeCustomCategory = async (categoryValue: string) => {
    if (!settings) return;
    if (
      !(await confirm({
        title: `Remove “${settings.custom_event_categories?.find((c) => c.value === categoryValue)?.label ?? categoryValue}”?`,
        message:
          'It is no longer offered on new events. Events already in this category are kept, and are listed under their base type.',
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
        variant: 'warning',
      }))
    )
      return;
    // Also remove from visible list so deleted slugs don't linger
    void saveSettings(
      `category:${categoryValue}`,
      (now) => ({
        custom_event_categories: (now.custom_event_categories || []).filter((c) => c.value !== categoryValue),
        visible_custom_categories: (now.visible_custom_categories || []).filter((v) => v !== categoryValue),
      }),
      'Failed to remove category.'
    );
  };

  // ─── Outreach Event Types ──────────────────────────────────────────────────

  const addOutreachType = async () => {
    if (!settings) return;
    const label = newTypeLabel.trim();
    if (!label) {
      toast.error('Type name is required.');
      return;
    }

    const value = newKey(
      label,
      settings.outreach_event_types.map((t) => ({ key: t.value, label: t.label }))
    );
    if (value === null) {
      toast.error('An outreach type with that name already exists.');
      return;
    }

    const result = await saveSettings(
      `outreach-type:${value}`,
      (now) => ({
        outreach_event_types: [...now.outreach_event_types.filter((t) => t.value !== value), { value, label }],
      }),
      'Failed to add outreach type.'
    );
    if (result) setNewTypeLabel('');
  };

  const saveOutreachTypeRoles = async (typeValue: string, roles: StaffingRoleNeed[]): Promise<boolean> => {
    if (!settings) return false;
    const result = await saveSettings(
      `outreach-type-roles:${typeValue}`,
      (now) => ({
        outreach_event_types: now.outreach_event_types.map((t) =>
          t.value === typeValue ? { value: t.value, label: t.label, default_roles: roles } : t
        ),
      }),
      'Failed to save the roles for this type.'
    );
    return result !== null;
  };

  const removeOutreachType = async (typeValue: string) => {
    if (!settings) return;
    if (typeValue === 'other') {
      toast.error('“Other” cannot be removed.');
      return;
    }
    if (
      !(await confirm({
        title: `Remove “${settings.outreach_event_types.find((t) => t.value === typeValue)?.label ?? typeValue}”?`,
        message:
          'Requesters can no longer pick it, and the roles set for it are removed. Requests already made are kept.',
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
        variant: 'warning',
      }))
    )
      return;
    void saveSettings(
      `outreach-type:${typeValue}`,
      (now) => ({ outreach_event_types: now.outreach_event_types.filter((t) => t.value !== typeValue) }),
      'Failed to remove outreach type.'
    );
  };

  // ─── Outreach Roles ───────────────────────────────────────────────────────

  const addOutreachRole = async () => {
    if (!settings) return;
    const label = newRoleLabel.trim();
    if (!label) {
      toast.error('Role name is required.');
      return;
    }

    const value = newKey(
      label,
      settings.outreach_roles.map((r) => ({ key: r.value, label: r.label }))
    );
    if (value === null) {
      toast.error('An outreach role with that name already exists.');
      return;
    }

    const result = await saveSettings(
      `outreach-role:${value}`,
      (now) => ({ outreach_roles: [...now.outreach_roles.filter((r) => r.value !== value), { value, label }] }),
      'Failed to add outreach role.'
    );
    if (result) setNewRoleLabel('');
  };

  const removeOutreachRole = async (roleValue: string) => {
    if (!settings) return;
    if (
      !(await confirm({
        title: `Remove “${settings.outreach_roles.find((r) => r.value === roleValue)?.label ?? roleValue}”?`,
        message: 'It is no longer offered on new signup sheets. Sheets that already use it are kept.',
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
        variant: 'warning',
      }))
    )
      return;
    void saveSettings(
      `outreach-role:${roleValue}`,
      (now) => ({ outreach_roles: now.outreach_roles.filter((r) => r.value !== roleValue) }),
      'Failed to remove outreach role.'
    );
  };

  // ─── Request Pipeline ─────────────────────────────────────────────────────

  const updateLeadTime = (days: number) => {
    void savePipeline('lead-time', () => ({ min_lead_time_days: days }), 'Failed to update lead time.');
  };

  const updateDefaultAssignee = (userId: string | null) => {
    void savePipeline(
      'default-assignee',
      () => ({ default_assignee_id: userId }),
      'Failed to update default assignee.'
    );
  };

  const toggleAcceptPublicRequests = () => {
    if (!settings) return;
    const accept = !settings.request_pipeline.accept_public_requests;
    void savePipeline(
      'accept-public-requests',
      () => ({ accept_public_requests: accept }),
      'Failed to update public request intake.'
    );
  };

  const togglePublicVisibility = () => {
    if (!settings) return;
    const visible = !settings.request_pipeline.public_progress_visible;
    void savePipeline('public-progress', () => ({ public_progress_visible: visible }), 'Failed to update visibility.');
  };

  const addPipelineTask = async () => {
    if (!settings) return;
    const label = newTaskLabel.trim();
    const description = newTaskDesc.trim();
    if (!label) {
      toast.error('Task label is required.');
      return;
    }

    const id = newKey(
      label,
      settings.request_pipeline.tasks.map((t) => ({ key: t.id, label: t.label }))
    );
    if (id === null) {
      toast.error('A checklist step with that name already exists.');
      return;
    }

    const result = await savePipeline(
      `task:${id}`,
      ({ tasks }) => ({
        tasks: [...tasks.filter((t) => t.id !== id), { id, label, description: description || label }],
      }),
      'Failed to add task.'
    );
    if (result) {
      setNewTaskLabel('');
      setNewTaskDesc('');
    }
  };

  const removePipelineTask = async (taskId: string) => {
    if (!settings) return;
    if (
      !(await confirm({
        title: `Remove “${settings.request_pipeline.tasks.find((t) => t.id === taskId)?.label ?? taskId}”?`,
        message: 'The step leaves the checklist of every request, including the ones in progress.',
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
        variant: 'warning',
      }))
    )
      return;
    void savePipeline(
      `task:${taskId}`,
      ({ tasks }) => ({ tasks: tasks.filter((t) => t.id !== taskId) }),
      'Failed to remove task.'
    );
  };

  const reorderTask = (index: number, direction: 'up' | 'down') => {
    if (!settings) return;
    const moved = settings.request_pipeline.tasks[index];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (!moved || target < 0 || target >= settings.request_pipeline.tasks.length) return;

    void savePipeline(
      `task-order:${moved.id}`,
      ({ tasks }) => {
        // Placed by id: the list may have gained or lost a step since the click.
        const others = tasks.filter((t) => t.id !== moved.id);
        if (others.length === tasks.length) return { tasks };
        return { tasks: [...others.slice(0, target), moved, ...others.slice(target)] };
      },
      'Failed to reorder tasks.'
    );
  };

  // ─── Email Triggers & Templates ───────────────────────────────────────────

  const toggleEmailTrigger = (triggerKey: string) => {
    if (!settings) return;
    const enabled = !settings.request_pipeline.email_triggers[triggerKey]?.enabled;

    void savePipeline(
      `email-trigger:${triggerKey}`,
      ({ email_triggers: triggers }) => ({
        email_triggers: { ...triggers, [triggerKey]: { ...triggers[triggerKey], enabled } },
      }),
      'Failed to update email trigger.'
    );
  };

  const handleCreateTemplate = async () => {
    if (!newTemplateName.trim() || !newTemplateSubject.trim() || !newTemplateBody.trim()) {
      toast.error('Name, subject, and body are required.');
      return;
    }

    // The reminder task matches a days_before_event template to its offset by
    // trigger_days_before alone, so one saved without it is never sent.
    const isDaysBefore = newTemplateTrigger === 'days_before_event';
    const daysBefore = Number(newTemplateDaysBefore.trim());
    if (
      isDaysBefore &&
      (!/^\d+$/.test(newTemplateDaysBefore.trim()) ||
        daysBefore < MIN_TEMPLATE_DAYS_BEFORE ||
        daysBefore > MAX_TEMPLATE_DAYS_BEFORE)
    ) {
      toast.error(
        `Enter how many days before the event to send it, as a whole number from ${MIN_TEMPLATE_DAYS_BEFORE} to ${MAX_TEMPLATE_DAYS_BEFORE}.`
      );
      return;
    }

    try {
      setSaving(true);
      const template = await eventRequestService.createEmailTemplate({
        name: newTemplateName.trim(),
        subject: newTemplateSubject.trim(),
        body_html: newTemplateBody.trim(),
        trigger: newTemplateTrigger || undefined,
        trigger_days_before: isDaysBefore ? daysBefore : undefined,
      });
      setEmailTemplates((prev) => [...prev, template]);
      setNewTemplateName('');
      setNewTemplateSubject('');
      setNewTemplateBody('');
      setNewTemplateTrigger('');
      setNewTemplateDaysBefore('');
      setShowTemplateForm(false);
      toast.success('Email template created.');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to create template.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    const templateName = emailTemplates.find((t) => t.id === templateId)?.name || 'this template';
    const agreed = await confirm({
      title: `Delete email template “${templateName}”?`,
      message:
        'The template is removed permanently, and any automatic send that uses it stops. Emails already sent are unaffected.',
      confirmLabel: 'Delete template',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!agreed) return;
    try {
      await eventRequestService.deleteEmailTemplate(templateId);
      setEmailTemplates((prev) => prev.filter((t) => t.id !== templateId));
      toast.success('Template deleted.');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete template.'));
    }
  };

  // ─── Public Form ──────────────────────────────────────────────────────────

  const handleGenerateForm = async () => {
    try {
      setGeneratingForm(true);
      const result = await eventRequestService.generateForm();
      toast.success('Event request form created.');
      toast(`Public URL: ${window.location.origin}${result.public_url}`, { duration: 8000 });
      void fetchEventRequestForms();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to generate the form.'));
    } finally {
      setGeneratingForm(false);
    }
  };

  // ─── Layout ───────────────────────────────────────────────────────────────

  // A link's `section` and `page` stop describing the screen once the visitor
  // moves, so a refresh or a copied link must not reopen them. Meeting waivers
  // names itself in the address instead: it links out to the waiver requests
  // and the report, and Back has to return here.
  const syncAddress = (toMeetingWaivers: boolean) => {
    const next = new URLSearchParams(searchParams);
    next.delete('section');
    next.delete('page');
    if (toMeetingWaivers) {
      next.set('section', 'attendance');
      next.set('page', 'meeting_waivers');
    }
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  };

  let activeSubPage: SubPageKey | null = null;
  if (activeSection === 'public_requests') activeSubPage = requestsPage;
  else if (activeSection === 'attendance' && canSetMeetingWaivers) activeSubPage = attendancePage;

  const renderLayout = (content: React.ReactNode) => (
    <SettingsLayout<SectionKey, SubPageKey>
      sections={sections}
      activeSection={activeSection}
      onSectionChange={(key) => {
        setActiveSection(key);
        setRequestsPage('overview');
        setAttendancePage('general');
        syncAddress(false);
      }}
      activeSubPage={activeSubPage}
      onSubPageChange={(key) => {
        if (key === 'general' || key === 'meeting_waivers') setAttendancePage(key);
        else setRequestsPage(key);
        syncAddress(key === 'meeting_waivers');
      }}
      inHub
      navLabel="Event settings sections"
      title="Event Settings"
      subtitle="How the events module behaves for this department"
      // Meeting waivers saves with its own button, so the autosave status would
      // report on something else.
      saveState={onMeetingWaivers ? undefined : saveState}
      onRetrySave={retry}
    >
      {content}
    </SettingsLayout>
  );

  // Ahead of the loading and error states below: the page loads its own policy,
  // and reads neither the event settings nor the member list. An officer who
  // may not read the member list gets a 403 for it, which must not cost them
  // the waiver settings.
  if (onMeetingWaivers) return renderLayout(<MeetingWaiversPage />);

  // ─── Loading / Error States ───────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex min-h-[50dvh] items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (error || !settings) {
    return (
      <div className="mx-auto max-w-6xl py-8">
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert" aria-live="assertive">
          <p className="text-red-700 dark:text-red-300">{error || 'Failed to load settings.'}</p>
          <button
            onClick={() => void fetchSettings()}
            className="mt-2 text-sm text-red-700 underline hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  // ─── Section Content ──────────────────────────────────────────────────────

  const renderRequestsPage = () => {
    switch (requestsPage) {
      case 'overview':
        return (
          <PublicRequestsOverview
            settings={settings}
            saving={saving}
            members={members}
            emailTemplates={emailTemplates}
            eventRequestForms={eventRequestForms}
            loadingForms={loadingForms}
            onToggleAcceptPublicRequests={() => void toggleAcceptPublicRequests()}
            onUpdateLeadTime={(d) => void updateLeadTime(d)}
            onGoToPage={setRequestsPage}
            onOpenRequests={() => void navigate('/events/admin?tab=requests')}
          />
        );
      case 'form':
        return (
          <FormSection
            generatingForm={generatingForm}
            onGenerateForm={() => void handleGenerateForm()}
            onNavigateToForms={() => void navigate('/forms')}
            eventRequestForms={eventRequestForms}
            loadingForms={loadingForms}
          />
        );
      case 'types':
        return (
          <OutreachSection
            settings={settings}
            saving={saving}
            onAddType={() => void addOutreachType()}
            onRemoveType={(v) => void removeOutreachType(v)}
            onSaveTypeRoles={saveOutreachTypeRoles}
            newTypeLabel={newTypeLabel}
            onNewTypeLabelChange={setNewTypeLabel}
            onAddRole={() => void addOutreachRole()}
            onRemoveRole={(v) => void removeOutreachRole(v)}
            newRoleLabel={newRoleLabel}
            onNewRoleLabelChange={setNewRoleLabel}
          />
        );
      case 'handling':
        return (
          <PipelineSection
            settings={settings}
            saving={saving}
            members={members}
            onUpdateDefaultAssignee={(u) => void updateDefaultAssignee(u)}
            onTogglePublicVisibility={() => void togglePublicVisibility()}
            onSaveFeedback={(patch) =>
              void savePipeline(
                `feedback:${Object.keys(patch).sort().join()}`,
                () => patch,
                'Failed to save the feedback form'
              )
            }
            onAddTask={() => void addPipelineTask()}
            onRemoveTask={(id) => void removePipelineTask(id)}
            onReorderTask={(i, d) => void reorderTask(i, d)}
            newTaskLabel={newTaskLabel}
            onNewTaskLabelChange={setNewTaskLabel}
            newTaskDesc={newTaskDesc}
            onNewTaskDescChange={setNewTaskDesc}
          />
        );
      case 'emails':
        return (
          <EmailSection
            settings={settings}
            saving={saving}
            emailTemplates={emailTemplates}
            showTemplateForm={showTemplateForm}
            onToggleTemplateForm={setShowTemplateForm}
            onToggleEmailTrigger={(k) => void toggleEmailTrigger(k)}
            onCreateTemplate={() => void handleCreateTemplate()}
            onDeleteTemplate={(id) => void handleDeleteTemplate(id)}
            newTemplateName={newTemplateName}
            onNewTemplateNameChange={setNewTemplateName}
            newTemplateSubject={newTemplateSubject}
            onNewTemplateSubjectChange={setNewTemplateSubject}
            newTemplateBody={newTemplateBody}
            onNewTemplateBodyChange={setNewTemplateBody}
            newTemplateTrigger={newTemplateTrigger}
            onNewTemplateTriggerChange={setNewTemplateTrigger}
            newTemplateDaysBefore={newTemplateDaysBefore}
            onNewTemplateDaysBeforeChange={setNewTemplateDaysBefore}
          />
        );
    }
  };

  const renderContent = () => {
    switch (activeSection) {
      case 'visibility':
        return (
          <VisibilitySection
            settings={settings}
            saving={saving}
            onToggleVisibility={(et) => void toggleVisibility(et)}
            onToggleCategoryVisibility={(cv) => void toggleCategoryVisibility(cv)}
          />
        );
      case 'categories':
        return (
          <CategoriesSection
            settings={settings}
            saving={saving}
            onAddCategory={() => void addCustomCategory()}
            onRemoveCategory={(v) => void removeCustomCategory(v)}
            newCategoryLabel={newCategoryLabel}
            onNewCategoryLabelChange={setNewCategoryLabel}
            newCategoryColor={newCategoryColor}
            onNewCategoryColorChange={setNewCategoryColor}
          />
        );
      case 'attendance':
        return (
          <AttendanceSection
            settings={settings}
            saving={saving}
            onChangeAttendeeVisibility={(value) => void setAttendeeVisibility(value)}
            positionOptions={positionOptions}
            onChangeFallbackPosition={setFallbackPosition}
            onChangeMandatoryRsvpWindow={setMandatoryRsvpWindow}
          />
        );
      case 'hour_tracking':
        return <HourTrackingSection settings={settings} />;
      case 'outreach_reminders':
        return <OutreachRemindersSection settings={settings} saving={saving} onChange={updateOutreachReminders} />;
      case 'crr':
        return <CrrCatalogueSection />;
      case 'goals':
        return <OutreachGoalsSettings />;
      case 'metrics':
        return (
          <AdminMetricsSettings
            moduleKey="events"
            moduleLabel="Events"
            permission="events.manage"
            onSaved={onMetricsSaved}
          />
        );
      case 'public_requests':
        return renderRequestsPage();
    }
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return renderLayout(renderContent());
};

export default EventsSettingsTab;
