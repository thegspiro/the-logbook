/**
 * Compliance Requirements Configuration Page
 *
 * Allows compliance officers to configure:
 * - Compliance thresholds (what % = compliant vs at-risk vs non-compliant)
 * - Compliance profiles (position/membership-based requirement sets, including
 *   required admin hours per category and year/quarter)
 * - Report scheduling (monthly/yearly auto-generation + email)
 * - Manual report generation and history
 */

import type { ChangeEvent } from 'react';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  Settings,
  Users,
  FileText,
  Plus,
  Trash2,
  Save,
  Mail,
  AlertTriangle,
  CheckCircle,
  Clock,
  RefreshCw,
  BarChart3,
  Send,
  X,
} from 'lucide-react';
import { getErrorMessage, getSaveFailureMessage } from '../utils/errorHandling';
import { asArray } from '../utils/asArray';
import toast from 'react-hot-toast';
import { formatDate, formatDateCustom } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { useAuthStore } from '../stores/authStore';
import { complianceConfigService } from '../services/trainingServices';
import { emailTemplatesService } from '../services/communicationsServices';
import MonthlyEmailsSettings from '../components/training/MonthlyEmailsSettings';
import { DEFAULT_MONTHLY_EMAILS } from '../components/training/monthlyEmailsDefaults';
import { adminHoursCategoryService } from '../modules/admin-hours/services/api';
import { eventService } from '../services/eventServices';
import EventCountRequirementsEditor from '../components/training/EventCountRequirementsEditor';
import type { EventCategoryOption } from '../components/training/EventCountRequirementsEditor';
import { describeEventCount, eventCountRequirementProblem } from '../utils/eventCountRequirements';
import type { AdminHoursCategory } from '../modules/admin-hours/types';
import { useConfirm } from '../contexts/ConfirmContext';
import { LeaveMonthRule, MEMBERSHIP_TYPE_LABELS, REQUIREMENT_TYPE_LABELS } from '../constants/enums';
import type {
  AdminHoursRequirementItem,
  EventCountRequirementItem,
  ComplianceConfigData,
  ComplianceConfigUpdate,
  ComplianceProfile,
  ComplianceProfileCreate,
  AvailableRequirement,
  AvailablePosition,
  ComplianceReportSummary,
  ComplianceReportGenerate,
  MonthlyEmailsSettings as MonthlyEmailsSettingsData,
} from '../types/training';
import type { MemberEmailPolicy } from '../services/communicationsServices';
import { useOverlaySurface } from '../hooks/useOverlaySurface';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import AdminPageTabs from '../components/admin/AdminPageTabs';
import type { AdminHubCardTab } from '../components/admin/AdminHubCardTabs';
import { adminTabPanelProps } from '../components/admin/adminTabPanel';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';

/** The lists a profile's stored ids are named from. */
type NamedList = 'requirements' | 'positions' | 'categories';
const NAMED_LIST_LABELS: Record<NamedList, string> = {
  requirements: 'training requirements',
  positions: 'positions',
  categories: 'admin hours categories',
};
const NAMED_LISTS: readonly NamedList[] = ['requirements', 'positions', 'categories'];

/** An entry whose name is unknown because its list did not load. */
const NAME_NOT_LOADED = 'Name not loaded';

const REPORT_TYPE_LABELS: Record<string, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Yearly',
  yearly: 'Yearly',
};

/** When a scheduled report is generated, in the words that follow its day number. */
const SCHEDULE_WHEN: Record<string, string> = {
  monthly: 'each month',
  quarterly: 'January, April, July and October',
  yearly: 'January each year',
};

const membershipTypeLabel = (type: string): string => MEMBERSHIP_TYPE_LABELS[type] ?? type.replace(/_/g, ' ');

const countOf = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const splitList = (text: string): string[] =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const joinWithAnd = (items: string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;

// Shared form input classes
const inputClass = 'form-input';

/** The department's choices for `leave_month_rule`, as the settings screen offers them. */
const LEAVE_MONTH_RULE_OPTIONS: ReadonlyArray<{ value: LeaveMonthRule; label: string; description: string }> = [
  {
    value: LeaveMonthRule.FULL_MONTH,
    label: 'Full month (default)',
    description:
      'Any day of leave excuses the whole month. A leave ending September 1 excuses all of September; one starting July 15 excuses all of July.',
  },
  {
    value: LeaveMonthRule.PROPORTIONAL,
    label: '15-day rule: proportional',
    description:
      'A partly covered month is reduced by the share of its days on leave. 10 days of a 30-day month on leave leaves two thirds of that month owed.',
  },
  {
    value: LeaveMonthRule.HALF,
    label: '15-day rule: half',
    description:
      '15 or more days on leave halves that month; fewer than 15 leaves it owed in full. A whole month on leave excuses all of it.',
  },
];
/**
 * The department's choices for `count_excluded_month` (owner decision
 * 2026-12-14). The grader reads one cut-off for every kind of credit, so the
 * descriptions name them all.
 */
const EXCLUDED_MONTH_OPTIONS: ReadonlyArray<{ value: boolean; label: string; description: string }> = [
  {
    value: false,
    label: 'Waits until the month closes (default)',
    description:
      'Nothing dated after the end of last month counts yet. This month’s training, shifts, sessions and tests start counting when the month is over.',
  },
  {
    value: true,
    label: 'Counts now',
    description:
      'Training, shifts, sessions and tests dated this month count as soon as they are recorded. Only the deadline moves back to the end of last month.',
  },
];
const selectClass = 'form-input';
const labelClass = 'form-label';
const checkboxClass =
  'h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800';

const COMPLIANCE_CONFIG_TABS = ['thresholds', 'profiles', 'reports', 'schedule'] as const;
type ActiveTab = (typeof COMPLIANCE_CONFIG_TABS)[number];

const MEMBERSHIP_TYPES = [
  'active',
  'probationary',
  'administrative',
  'life',
  'retired',
  'honorary',
  'associate',
  'junior',
];

const REPORT_FREQUENCIES = [
  { value: 'none', label: 'Disabled' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

export default function ComplianceRequirementsConfigPage() {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const checkPermission = useAuthStore((state) => state.checkPermission);
  // Previewing the emails that list members by name also needs
  // training.manage, which not every compliance.manage holder has.
  const canPreviewNamedReports = checkPermission('training.manage');
  // All four tabs are addressable. They were plain state, so the report
  // history and the profile list — the two an officer has cause to send a
  // colleague — could not be linked to, and the Back button did nothing after
  // a tab change.
  //
  // Derived from the URL rather than mirrored into state: mirroring reads the
  // parameter once, on mount, so every later URL change is ignored, which is
  // exactly what Back is. Fourth page to get this treatment, after Email
  // Templates, Notifications and Medical Screening.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: ActiveTab = COMPLIANCE_CONFIG_TABS.includes(requestedTab as ActiveTab)
    ? (requestedTab as ActiveTab)
    : 'thresholds';
  const setActiveTab = (tab: ActiveTab) => setSearchParams({ tab });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [config, setConfig] = useState<ComplianceConfigData | null>(null);
  // A failed read is not a department with no config. `config === null` means
  // the latter, where the built-in defaults apply; drawn after a failure those
  // defaults read as the department's own thresholds, and saving them would
  // write 100/75 over the real ones.
  const [configLoadFailed, setConfigLoadFailed] = useState(false);
  const [requirements, setRequirements] = useState<AvailableRequirement[]>([]);
  const [positions, setPositions] = useState<AvailablePosition[]>([]);
  const [reports, setReports] = useState<ComplianceReportSummary[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  // A failed list read is not a department that has never generated a report.
  const [reportsLoadFailed, setReportsLoadFailed] = useState(false);
  const reportsLoadSeq = useRef(0);
  // The config payload as loaded, so a save that changed only the Required
  // boxes does not send the whole form: PUT /config writes every field it is
  // given, and an untouched threshold here would put back one saved from
  // another tab since this page loaded.
  const loadedConfigPayload = useRef<string | null>(null);
  const snapshotPending = useRef(false);

  // Config form state
  const [thresholdType, setThresholdType] = useState('percentage');
  const [compliantThreshold, setCompliantThreshold] = useState(100);
  const [atRiskThreshold, setAtRiskThreshold] = useState(75);
  const [gracePeriodDays, setGracePeriodDays] = useState(0);
  const [includeCurrentMonth, setIncludeCurrentMonth] = useState(true);
  const [countExcludedMonth, setCountExcludedMonth] = useState(false);
  const [leaveMonthRule, setLeaveMonthRule] = useState<LeaveMonthRule>(LeaveMonthRule.FULL_MONTH);
  const [autoReportFrequency, setAutoReportFrequency] = useState('none');
  const [reportEmailRecipients, setReportEmailRecipients] = useState('');
  const [reportDayOfMonth, setReportDayOfMonth] = useState(1);
  const [notifyNonCompliant, setNotifyNonCompliant] = useState(false);
  const [notifyDaysBefore, setNotifyDaysBefore] = useState('30, 14, 7');
  const [monthlyEmails, setMonthlyEmails] = useState<MonthlyEmailsSettingsData>(DEFAULT_MONTHLY_EMAILS);
  // The member email policy: which optional emails are required, and whether
  // this user may change that. Read from its own endpoint, which a
  // compliance.manage-only officer cannot read; then nothing shows as
  // required and the box is disabled rather than guessed. The boxes edit a
  // draft that Save Configuration writes with the rest of the card; the
  // saved list is what the draft is compared against.
  const [requiredEmailKinds, setRequiredEmailKinds] = useState<string[]>([]);
  const [savedRequiredEmailKinds, setSavedRequiredEmailKinds] = useState<string[]>([]);
  const [canEditRequiredEmails, setCanEditRequiredEmails] = useState(false);

  // Profile form state
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [profileMembershipTypes, setProfileMembershipTypes] = useState<string[]>([]);
  const [profilePositionIds, setProfilePositionIds] = useState<string[]>([]);
  const [profileRequiredReqs, setProfileRequiredReqs] = useState<string[]>([]);
  const [profileOptionalReqs, setProfileOptionalReqs] = useState<string[]>([]);
  // A profile loaded with no required list (null) keeps it unset unless the
  // officer changes the required ticks: sending [] would flip it from
  // "grade everything but the optional ones" to "grade nothing".
  const [profileRequiredUnset, setProfileRequiredUnset] = useState(false);
  const [profileCompliantOverride, setProfileCompliantOverride] = useState('');
  const [profileAtRiskOverride, setProfileAtRiskOverride] = useState('');
  // Held as typed: a number state put 0 back the moment the box was emptied,
  // so typing 20 next read 020.
  const [profilePriorityText, setProfilePriorityText] = useState('0');
  // Not rounded: a fraction goes to the server, which refuses it, rather than
  // saving a different priority than the one typed.
  const profilePriority = profilePriorityText.trim() === '' ? 0 : Number(profilePriorityText);
  const [profileHoursReqs, setProfileHoursReqs] = useState<AdminHoursRequirementItem[]>([]);
  const [adminHoursCategories, setAdminHoursCategories] = useState<AdminHoursCategory[]>([]);
  const [profileEventReqs, setProfileEventReqs] = useState<EventCountRequirementItem[]>([]);
  const [eventCategories, setEventCategories] = useState<EventCategoryOption[]>([]);

  // Report generation state
  const [isGenerating, setIsGenerating] = useState(false);
  const [reportType, setReportType] = useState('monthly');
  const [reportQuarter, setReportQuarter] = useState(1);
  const [reportYear, setReportYear] = useState(new Date().getFullYear());
  const [reportMonth, setReportMonth] = useState(new Date().getMonth() + 1);
  const [reportSendEmail, setReportSendEmail] = useState(false);
  const [reportAdditionalRecipients, setReportAdditionalRecipients] = useState('');

  // Email modal state
  const [emailModalReportId, setEmailModalReportId] = useState<string | null>(null);

  // Takes the fixed mobile bottom bar off this overlay while it is open.
  useOverlaySurface(Boolean(emailModalReportId));
  const [emailRecipients, setEmailRecipients] = useState('');
  const [emailing, setEmailing] = useState(false);
  const emailingRef = useRef(false);

  const [failedLists, setFailedLists] = useState<readonly NamedList[]>([]);
  const markList = useCallback((list: NamedList, failed: boolean) => {
    setFailedLists((prev) => [...prev.filter((l) => l !== list), ...(failed ? [list] : [])]);
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const data = await complianceConfigService.getConfig();
      // null is a department that has never saved a config, and the defaults
      // above apply. A body that is not a config (a captive portal's HTML page)
      // is a failed load: setting from it filled every field with undefined,
      // so the preview read "Compliant: ≥ undefined%" and the Profiles tab
      // crashed on `config.profiles.map`.
      if (data !== null && (typeof data.compliantThreshold !== 'number' || !Array.isArray(data.profiles))) {
        throw new TypeError('The compliance config response was not a config');
      }
      setConfig(data);
      setConfigLoadFailed(false);
      snapshotPending.current = true;
      if (data) {
        setThresholdType(data.thresholdType);
        setCompliantThreshold(data.compliantThreshold);
        setAtRiskThreshold(data.atRiskThreshold);
        setGracePeriodDays(data.gracePeriodDays);
        setIncludeCurrentMonth(data.includeCurrentMonth ?? true);
        setCountExcludedMonth(data.countExcludedMonth ?? false);
        setLeaveMonthRule(data.leaveMonthRule ?? LeaveMonthRule.FULL_MONTH);
        setAutoReportFrequency(data.autoReportFrequency);
        setReportEmailRecipients(data.reportEmailRecipients?.join(', ') ?? '');
        setReportDayOfMonth(data.reportDayOfMonth ?? 1);
        setNotifyNonCompliant(data.notifyNonCompliantMembers);
        // '30, 14, 7' is only the *pre-save* placeholder (the initial useState
        // above, for a config that has never been saved at all). Once a saved
        // config exists, an explicitly cleared (null) list must render as
        // empty — falling back to the suggested default here would put the
        // old-looking text right back in the box after every reload, even
        // though the database correctly holds no reminder schedule (CMP2-4).
        setNotifyDaysBefore(data.notifyDaysBeforeDeadline?.join(', ') ?? '');
        setMonthlyEmails(data.monthlyEmails ?? DEFAULT_MONTHLY_EMAILS);
      }
    } catch {
      setConfigLoadFailed(true);
      toast.error('Failed to load compliance configuration');
    }
  }, []);

  const retryLoadConfig = async () => {
    setIsLoading(true);
    await loadConfig();
    setIsLoading(false);
  };

  const loadRequirements = useCallback(async () => {
    try {
      const data = await complianceConfigService.getAvailableRequirements();
      setRequirements(asArray(data.requirements));
      markList('requirements', false);
    } catch {
      markList('requirements', true);
    }
  }, [markList]);

  const loadPositions = useCallback(async () => {
    try {
      const data = await complianceConfigService.getAvailablePositions();
      setPositions(asArray(data.positions));
      markList('positions', false);
    } catch {
      markList('positions', true);
    }
  }, [markList]);

  const applyEmailPolicy = (policy: MemberEmailPolicy) => {
    const required = policy.emails.filter((kind) => kind.department_required).map((kind) => kind.key);
    setRequiredEmailKinds(required);
    setSavedRequiredEmailKinds(required);
    setCanEditRequiredEmails(policy.can_edit);
  };

  const loadEmailPolicy = useCallback(async () => {
    try {
      applyEmailPolicy(await emailTemplatesService.getMemberEmailPolicy());
    } catch {
      // Non-critical: without it the Required boxes are read-only.
      setCanEditRequiredEmails(false);
    }
  }, []);

  const handleRequiredEmailChange = (kind: string, required: boolean) => {
    setRequiredEmailKinds((current) =>
      required ? [...current.filter((k) => k !== kind), kind] : current.filter((k) => k !== kind)
    );
  };

  /** Write the Required boxes that differ from the saved policy; false if one failed. */
  const saveRequiredEmailKinds = async (): Promise<boolean> => {
    const changed = [
      ...requiredEmailKinds.filter((kind) => !savedRequiredEmailKinds.includes(kind)),
      ...savedRequiredEmailKinds.filter((kind) => !requiredEmailKinds.includes(kind)),
    ];
    let latest: MemberEmailPolicy | null = null;
    try {
      for (const kind of changed) {
        latest = await emailTemplatesService.setEmailKindRequired(kind, requiredEmailKinds.includes(kind));
        // The saved baseline moves with each write that lands, so a box the
        // officer clears after a later write failed is still compared with
        // what the server now holds, and undone on the next Save. Only the
        // kind written moves: the response also carries any change another
        // administrator made meanwhile, which a retry must not undo.
        const storedRequired = latest.emails.some((k) => k.key === kind && k.department_required);
        setSavedRequiredEmailKinds((previous) => {
          const remaining = previous.filter((k) => k !== kind);
          return storedRequired ? [...remaining, kind] : remaining;
        });
      }
    } catch (err: unknown) {
      // The draft is kept, so Save tries again.
      toast.error(
        `The settings were saved, but the Required boxes were not: ${getErrorMessage(err, 'the email policy could not be changed')}`
      );
      return false;
    }
    if (latest) {
      // The server's policy becomes the baseline, but a box the officer
      // changed while these writes were in flight stays as they left it, to
      // be saved next time, rather than being reset by the older response.
      const submitted = requiredEmailKinds;
      const stored = latest.emails.filter((k) => k.department_required).map((k) => k.key);
      setSavedRequiredEmailKinds(stored);
      setRequiredEmailKinds((current) => {
        const editedSince = [...current, ...submitted].filter(
          (kind) => current.includes(kind) !== submitted.includes(kind)
        );
        return [
          ...stored.filter((kind) => !editedSince.includes(kind)),
          ...editedSince.filter((kind) => current.includes(kind)),
        ];
      });
      setCanEditRequiredEmails(latest.can_edit);
    }
    return true;
  };

  const loadReports = useCallback(async () => {
    // Refresh, generate and delete each reload the list; the last one asked
    // for is the one shown.
    const seq = ++reportsLoadSeq.current;
    try {
      const data = await complianceConfigService.listReports({ limit: 20 });
      if (seq !== reportsLoadSeq.current) return;
      const list = asArray(data.reports);
      setReports(list);
      setReportsTotal(typeof data.total === 'number' ? data.total : list.length);
      setReportsLoadFailed(false);
    } catch {
      if (seq !== reportsLoadSeq.current) return;
      setReports([]);
      setReportsLoadFailed(true);
      toast.error('Failed to load reports');
    }
  }, []);

  const loadAdminHoursCategories = useCallback(async () => {
    try {
      // includeInactive so requirements pointing at a deactivated category
      // still render with a name and stay removable; only active categories
      // are offered when adding a new requirement.
      const cats = await adminHoursCategoryService.list({ includeInactive: true });
      setAdminHoursCategories(cats);
      markList('categories', false);
    } catch {
      markList('categories', true);
    }
  }, [markList]);

  const retryFailedLists = () => {
    if (failedLists.includes('requirements')) void loadRequirements();
    if (failedLists.includes('positions')) void loadPositions();
    if (failedLists.includes('categories')) void loadAdminHoursCategories();
  };

  const loadEventCategories = useCallback(async () => {
    try {
      const data = await eventService.getVisibleEventTypesWithCategories();
      setEventCategories(
        asArray(data?.custom_event_categories ?? []).map((c) => ({ value: c.value, label: c.label || c.value }))
      );
    } catch {
      // Non-critical — the event types are still offered without categories
    }
  }, []);

  useEffect(() => {
    const load = async () => {
      setIsLoading(true);
      await Promise.all([loadConfig(), loadRequirements(), loadPositions(), loadReports(), loadAdminHoursCategories()]);
      setIsLoading(false);
    };
    void load();
  }, [loadConfig, loadRequirements, loadPositions, loadReports, loadAdminHoursCategories]);

  // Not waited on: only the event attendance checkboxes need the
  // department's categories, and the event types are offered without them.
  useEffect(() => {
    void loadEventCategories();
  }, [loadEventCategories]);

  // Not part of the load the page waits on: only the Required boxes need it,
  // and they stay read-only until it arrives.
  useEffect(() => {
    void loadEmailPolicy();
  }, [loadEmailPolicy]);

  const buildConfigUpdate = (): ComplianceConfigUpdate => {
    const recipientsList = splitList(reportEmailRecipients);
    // handleSaveConfig has already refused an entry that is not a number.
    const daysList = splitList(notifyDaysBefore).map(Number);

    return {
      threshold_type: thresholdType,
      compliant_threshold: compliantThreshold,
      at_risk_threshold: atRiskThreshold,
      grace_period_days: gracePeriodDays,
      include_current_month: includeCurrentMonth,
      count_excluded_month: countExcludedMonth,
      leave_month_rule: leaveMonthRule,
      auto_report_frequency: autoReportFrequency,
      // null (not undefined) when the officer clears the field: this same
      // payload also drives PUT /config, whose partial-update semantics
      // treat an omitted key as "leave untouched" — an emptied box would
      // silently keep mailing the old recipient list. See CMP2-2.
      report_email_recipients: recipientsList.length > 0 ? recipientsList : null,
      report_day_of_month: reportDayOfMonth,
      notify_non_compliant_members: notifyNonCompliant,
      notify_days_before_deadline: daysList.length > 0 ? daysList : null,
      monthly_emails: monthlyEmails,
    };
  };

  // Taken once the loaded config has rendered into the form.
  useEffect(() => {
    if (snapshotPending.current) {
      snapshotPending.current = false;
      loadedConfigPayload.current = JSON.stringify(buildConfigUpdate());
    }
  });

  const handleSaveConfig = async () => {
    const notDays = splitList(notifyDaysBefore).filter((entry) => !/^\d+$/.test(entry));
    if (notDays.length > 0) {
      toast.error(
        `Reminder days must be whole numbers separated by commas, such as 30, 14, 7. Check: ${notDays.join(', ')}`
      );
      return;
    }
    setIsSaving(true);
    try {
      const updateData = buildConfigUpdate();
      if (!config || JSON.stringify(updateData) !== loadedConfigPayload.current) {
        if (config) {
          await complianceConfigService.updateConfig(updateData);
        } else {
          await complianceConfigService.initializeConfig(updateData);
        }
        await loadConfig();
      }
      if (await saveRequiredEmailKinds()) {
        toast.success('Configuration saved');
      }
    } catch (err: unknown) {
      // The server says why (e.g. an at-risk threshold above the compliant
      // one); a bare "Failed" left the officer to guess which field was wrong.
      toast.error(getErrorMessage(err, 'Failed to save configuration'));
    } finally {
      setIsSaving(false);
    }
  };

  const resetProfileForm = () => {
    setEditingProfileId(null);
    setProfileName('');
    setProfileDescription('');
    setProfileMembershipTypes([]);
    setProfilePositionIds([]);
    setProfileRequiredReqs([]);
    setProfileOptionalReqs([]);
    setProfileRequiredUnset(false);
    setProfileCompliantOverride('');
    setProfileAtRiskOverride('');
    setProfilePriorityText('0');
    setProfileHoursReqs([]);
    setProfileEventReqs([]);
    setShowProfileForm(false);
  };

  const startEditProfile = (profile: ComplianceProfile) => {
    setEditingProfileId(profile.id);
    setProfileName(profile.name);
    setProfileDescription(profile.description ?? '');
    setProfileMembershipTypes(profile.membershipTypes ?? []);
    setProfilePositionIds(profile.roleIds ?? []);
    setProfileRequiredReqs(profile.requiredRequirementIds ?? []);
    setProfileOptionalReqs(profile.optionalRequirementIds ?? []);
    setProfileRequiredUnset(profile.requiredRequirementIds == null);
    setProfileCompliantOverride(profile.compliantThresholdOverride?.toString() ?? '');
    setProfileAtRiskOverride(profile.atRiskThresholdOverride?.toString() ?? '');
    setProfilePriorityText(String(profile.priority));
    setProfileHoursReqs(profile.adminHoursRequirements ?? []);
    setProfileEventReqs(profile.eventCountRequirements ?? []);
    setShowProfileForm(true);
  };

  const handleSaveProfile = async () => {
    if (!profileName.trim()) {
      toast.error('Profile name is required');
      return;
    }
    for (const req of profileHoursReqs) {
      if (!req.category_id) {
        toast.error('Select a category for each admin hours requirement');
        return;
      }
      if (!req.required_hours || req.required_hours <= 0) {
        toast.error('Each admin hours requirement needs hours greater than zero');
        return;
      }
    }
    const hoursCategoryIds = profileHoursReqs.map((r: AdminHoursRequirementItem) => r.category_id);
    if (new Set(hoursCategoryIds).size !== hoursCategoryIds.length) {
      toast.error('Each admin hours category can only appear once per profile');
      return;
    }
    for (const req of profileEventReqs) {
      const problem = eventCountRequirementProblem(req);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    const eventReqNames = profileEventReqs.map((r: EventCountRequirementItem) => r.name.trim().toLowerCase());
    if (new Set(eventReqNames).size !== eventReqNames.length) {
      toast.error('Each event attendance requirement needs its own name');
      return;
    }

    setIsSaving(true);
    try {
      const profileData: ComplianceProfileCreate = {
        name: profileName.trim(),
        // This payload also drives the *update* path below (PUT, a partial
        // update per the backend's `exclude_unset`), where an omitted key
        // means "leave alone" — so a cleared box must send an explicit null,
        // not undefined, or the stale value survives behind a success toast
        // (CLAUDE.md Pitfall #1). null and undefined are equivalent on the
        // create path (both leave the schema's own None default), so using
        // null unconditionally is correct for both branches. See CMP2-2.
        description: profileDescription.trim() || null,
        // Always sent (even empty) — like admin_hours_requirements below —
        // so unchecking every entry actually clears the stored list on
        // update instead of leaving the old selection behind.
        membership_types: profileMembershipTypes,
        // role_ids hold position ids (see _find_matching_profile). Always sent
        // for the same reason as membership_types.
        role_ids: profilePositionIds,
        // Omitted only while an unset list is untouched, so the update leaves
        // it unset (the backend's exclude_unset).
        ...(profileRequiredUnset ? {} : { required_requirement_ids: profileRequiredReqs }),
        optional_requirement_ids: profileOptionalReqs,
        compliant_threshold_override: profileCompliantOverride ? parseFloat(profileCompliantOverride) : null,
        at_risk_threshold_override: profileAtRiskOverride ? parseFloat(profileAtRiskOverride) : null,
        // Always sent (even empty) so removing the last requirement actually
        // clears the stored list on update rather than leaving it behind.
        admin_hours_requirements: profileHoursReqs,
        // Always sent, for the same reason. Each keeps its id, so the
        // members' progress and the rosters that name it carry over.
        event_count_requirements: profileEventReqs.map((r: EventCountRequirementItem) => ({
          ...r,
          name: r.name.trim(),
        })),
        priority: profilePriority,
      };

      if (editingProfileId) {
        await complianceConfigService.updateProfile(editingProfileId, profileData);
        toast.success('Profile updated');
      } else {
        await complianceConfigService.createProfile(profileData);
        toast.success('Profile created');
      }

      resetProfileForm();
      await loadConfig();
    } catch (err: unknown) {
      // The server says why (e.g. an at-risk threshold above the compliant
      // one); a bare "Failed" left the officer to guess which field was wrong.
      toast.error(getErrorMessage(err, 'Failed to save profile'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteProfile = async (profile: ComplianceProfile) => {
    if (
      !(await confirm({
        title: `Delete compliance profile “${profile.name}”?`,
        message:
          'Members this profile grades fall back to the next profile that matches them, or to the organization-wide thresholds and requirements if none does. Training records already filed are unaffected.',
        confirmLabel: 'Delete profile',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await complianceConfigService.deleteProfile(profile.id);
      toast.success('Profile deleted');
      await loadConfig();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete profile'));
    }
  };

  const handleGenerateReport = async () => {
    setIsGenerating(true);
    try {
      const additionalList = reportAdditionalRecipients
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);

      const data: ComplianceReportGenerate = {
        report_type: reportType,
        year: reportYear,
        month: reportType === 'monthly' ? reportMonth : reportType === 'quarterly' ? reportQuarter * 3 : undefined,
        send_email: reportSendEmail,
        additional_recipients: additionalList.length > 0 ? additionalList : undefined,
      };

      const generated = await complianceConfigService.generateReport(data);
      // The backend stores the report before it emails it and only logs a
      // failed send, so a 200 does not mean the email went out.
      if (reportSendEmail && !generated.emailedAt) {
        toast.error('Report generated, but it was not emailed. Check the recipients and the email settings.');
      } else {
        toast.success('Report generated');
      }
      await loadReports();
    } catch (err: unknown) {
      toast.error(getSaveFailureMessage(err, 'generate the report'));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleEmailReport = async () => {
    if (!emailModalReportId) return;
    const recipients = emailRecipients
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
    if (recipients.length === 0) {
      toast.error('Enter at least one email address');
      return;
    }
    // Each request mails the report, so a second tap while the first is out
    // would send it twice. The ref guards taps that land before the re-render
    // that disables Send.
    if (emailingRef.current) return;
    emailingRef.current = true;
    setEmailing(true);
    try {
      await complianceConfigService.emailReport(emailModalReportId, recipients);
      toast.success('Report emailed');
      setEmailModalReportId(null);
      setEmailRecipients('');
      await loadReports();
    } catch (err: unknown) {
      toast.error(getSaveFailureMessage(err, 'email the report'));
    } finally {
      emailingRef.current = false;
      setEmailing(false);
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    if (
      !(await confirm({
        title: 'Delete report',
        message: 'This generated report is removed for good. The underlying records are not touched.',
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await complianceConfigService.deleteReport(reportId);
      toast.success('Report deleted');
      await loadReports();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete report'));
    }
  };

  const toggleMembershipType = (type: string) => {
    setProfileMembershipTypes((prev: string[]) =>
      prev.includes(type) ? prev.filter((t: string) => t !== type) : [...prev, type]
    );
  };

  const toggleRequirement = (reqId: string, list: string[], setter: (v: string[]) => void) => {
    setter(list.includes(reqId) ? list.filter((id: string) => id !== reqId) : [...list, reqId]);
  };

  // A requirement is required or optional, never both: required wins, as the
  // grader reads it, so ticking Required takes it out of Optional.
  const toggleRequired = (reqId: string) => {
    setProfileRequiredUnset(false);
    toggleRequirement(reqId, profileRequiredReqs, setProfileRequiredReqs);
    setProfileOptionalReqs(profileOptionalReqs.filter((id: string) => id !== reqId));
  };

  // Other active profiles at ``priority``. Which one grades a member who
  // matches both is the backend's decision (the older profile); this only
  // finds the tie so the officer can choose instead.
  const profilesTiedAt = (priority: number, excludeId: string | null): ComplianceProfile[] =>
    (config?.profiles ?? []).filter(
      (p: ComplianceProfile) => p.isActive && p.priority === priority && p.id !== excludeId
    );
  const formTies = profilesTiedAt(profilePriority, editingProfileId);

  const getRequirementName = (id: string) => {
    return (
      requirements.find((r: AvailableRequirement) => r.id === id)?.name ??
      (failedLists.includes('requirements') ? NAME_NOT_LOADED : 'Inactive or deleted requirement')
    );
  };

  const getPositionName = (id: string) => {
    return (
      positions.find((p: AvailablePosition) => p.id === id)?.name ??
      (failedLists.includes('positions') ? NAME_NOT_LOADED : 'Deleted position')
    );
  };

  // A position deleted after it was selected stays in the stored list until the
  // profile is saved without it, so it is listed here to keep it removable.
  const selectablePositions: AvailablePosition[] = [
    ...positions,
    ...profilePositionIds
      .filter((id: string) => !positions.some((p: AvailablePosition) => p.id === id))
      .map((id: string) => ({ id, name: getPositionName(id) })),
  ];

  const getAdminHoursCategoryName = (id: string) => {
    return (
      adminHoursCategories.find((c: AdminHoursCategory) => c.id === id)?.name ??
      (failedLists.includes('categories') ? NAME_NOT_LOADED : 'Deleted category')
    );
  };

  const activeAdminHoursCategories = adminHoursCategories.filter((c: AdminHoursCategory) => c.isActive);

  const updateHoursReq = (index: number, patch: Partial<AdminHoursRequirementItem>) => {
    setProfileHoursReqs((prev: AdminHoursRequirementItem[]) =>
      prev.map((req: AdminHoursRequirementItem, i: number) => (i === index ? { ...req, ...patch } : req))
    );
  };

  const scheduleRecipientCount = splitList(reportEmailRecipients).length;

  const tabs: AdminHubCardTab<ActiveTab>[] = [
    {
      id: 'thresholds',
      label: 'Thresholds',
      description: 'The percentages that make a member compliant or at risk',
      icon: BarChart3,
    },
    {
      id: 'profiles',
      label: 'Profiles',
      description: 'Which requirements apply to which members',
      icon: Users,
    },
    {
      id: 'schedule',
      label: 'Auto Reports',
      description: 'When compliance reports are made, and who is emailed them',
      icon: Clock,
    },
    {
      id: 'reports',
      label: 'Report History',
      description: 'Every compliance report made so far, and a way to make one now',
      icon: FileText,
    },
  ];

  // The header and the section tabs need no data, so they are drawn while it
  // loads: a centred spinner in a narrower column was replaced wholesale, and
  // the tabs landed ~220px from where its box had been.
  const pageTop = (
    <>
      {/* Named as the links into it name it ("Open compliance settings"), and
          drawn with the Administration header like the hub it hangs from. */}
      <AdminPageHeader
        title="Compliance Settings"
        description="Define what makes members compliant, configure profiles, and schedule reports"
        underHub="/training/admin"
        className="mb-3"
      />

      <AdminPageTabs<ActiveTab>
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        label="Compliance configuration sections"
        idPrefix="compliance-config"
      />
    </>
  );

  if (isLoading) {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        {pageTop}
        <div {...adminTabPanelProps('compliance-config', activeTab)}>
          <div className="flex min-h-[400px] items-center justify-center" role="status" aria-live="polite">
            <RefreshCw className="text-theme-text-secondary h-8 w-8 animate-spin" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {pageTop}

      <div {...adminTabPanelProps('compliance-config', activeTab)} className="space-y-6">
        {/* Thresholds, Profiles and Auto Reports all edit the config and save it
          whole, so none of them is drawn over a config that was never read.
          Report History reads its own list and stays usable. */}
        {configLoadFailed && activeTab !== 'reports' && (
          <LoadFailedNotice message="Failed to load compliance configuration" onRetry={() => void retryLoadConfig()} />
        )}

        {/* Tab Content */}
        {activeTab === 'thresholds' && !configLoadFailed && (
          <div className="card space-y-6 p-6">
            <div className="flex items-center gap-2">
              <Settings className="text-theme-text-secondary h-5 w-5" />
              <h2 className="text-theme-text-primary text-lg font-semibold">Compliance Thresholds</h2>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="compliance-threshold-type">
                  Threshold Type
                </label>
                <select
                  id="compliance-threshold-type"
                  className={selectClass}
                  value={thresholdType}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => setThresholdType(e.target.value)}
                >
                  <option value="percentage">Percentage Based</option>
                  <option value="all_required">All Requirements Must Be Met</option>
                </select>
                <p className="text-theme-text-secondary mt-1 text-xs">
                  {thresholdType === 'percentage'
                    ? 'Members are compliant when they meet the configured percentage of their requirements'
                    : 'Members must meet 100% of their assigned requirements to be compliant'}
                </p>
              </div>

              {thresholdType === 'percentage' && (
                <>
                  <div>
                    <label className={labelClass} htmlFor="compliance-compliant-threshold">
                      Compliant Threshold (%)
                    </label>
                    <input
                      inputMode="decimal"
                      id="compliance-compliant-threshold"
                      type="number"
                      className={inputClass}
                      min={0}
                      max={100}
                      value={compliantThreshold}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setCompliantThreshold(Number(e.target.value))}
                    />
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Members at or above this percentage are marked{' '}
                      <span className="font-medium text-green-800 dark:text-green-400">compliant</span>
                    </p>
                  </div>

                  <div>
                    <label className={labelClass} htmlFor="compliance-at-risk-threshold">
                      At-Risk Threshold (%)
                    </label>
                    <input
                      inputMode="decimal"
                      id="compliance-at-risk-threshold"
                      type="number"
                      className={inputClass}
                      min={0}
                      max={100}
                      value={atRiskThreshold}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setAtRiskThreshold(Number(e.target.value))}
                    />
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Members between this and the compliant threshold are{' '}
                      <span className="font-medium text-amber-800 dark:text-amber-400">at risk</span>. Below this ={' '}
                      <span className="font-medium text-red-800 dark:text-red-400">non-compliant</span>
                    </p>
                  </div>
                </>
              )}

              {/* Stored but not yet consulted. `compliance_configs.grace_period_days`
                has no reader anywhere in the backend — its siblings on this
                screen (`at_risk_threshold`, `include_current_month`) are read
                by the compliance calculation and this one is not. Labelled
                rather than removed or silently wired: an officer who sets it
                and is told nothing believes late work is being forgiven, which
                is the failure CLAUDE.md pitfall #19 describes. Delete this
                notice in the change that makes the calculation read it. */}
              <div>
                <label className={labelClass} htmlFor="grace-period-days">
                  Grace Period (days)
                </label>
                <input
                  inputMode="decimal"
                  id="grace-period-days"
                  type="number"
                  className={inputClass}
                  min={0}
                  max={365}
                  value={gracePeriodDays}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setGracePeriodDays(Number(e.target.value))}
                  aria-describedby="grace-period-days-help"
                />
                <p id="grace-period-days-help" className="text-theme-text-secondary mt-1 text-xs">
                  Days after a requirement deadline before marking non-compliant.
                </p>
                <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-500">
                  Not in effect yet — this value is saved but no compliance calculation reads it, so a deadline is not
                  extended by it.
                </p>
              </div>

              <div role="group" aria-label="Evaluation Period" className="md:col-span-2">
                <span className={labelClass}>Evaluation Period</span>
                <label className="mobile-touch-target mt-1 flex items-start justify-start gap-2">
                  <input
                    type="checkbox"
                    className={`${checkboxClass} mt-0.5`}
                    checked={includeCurrentMonth}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setIncludeCurrentMonth(e.target.checked)}
                  />
                  <span className="text-theme-text-primary text-sm">
                    Count the current (in-progress) month in compliance calculations
                  </span>
                </label>
                <p className="text-theme-text-secondary mt-1 text-xs">
                  {includeCurrentMonth
                    ? 'Dashboards include the current month, so members must complete this month’s training to show as compliant.'
                    : 'Calculations stop at the end of last month. Members are measured against where they stood when this month began — useful when drills are held late in the month.'}{' '}
                  This is the department-wide default; individual requirements can override it.
                </p>
              </div>

              <fieldset className="md:col-span-2">
                <legend className={labelClass}>Training done in an excluded month</legend>
                <p className="text-theme-text-secondary mt-1 text-xs">
                  Applies whenever the current month is left out, by the setting above or by a single requirement.
                  Anything dated after today never counts.
                </p>
                <div className="mt-2 space-y-1">
                  {EXCLUDED_MONTH_OPTIONS.map((option) => (
                    <label key={option.label} className="mobile-touch-target flex items-start justify-start gap-2">
                      <input
                        type="radio"
                        name="count-excluded-month"
                        value={option.value ? 'count' : 'wait'}
                        className="mt-1"
                        checked={countExcludedMonth === option.value}
                        onChange={() => setCountExcludedMonth(option.value)}
                      />
                      <span className="text-sm">
                        <span className="text-theme-text-primary font-medium">{option.label}</span>
                        <span className="text-theme-text-secondary block text-xs">{option.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="md:col-span-2">
                <legend className={labelClass}>Months on leave</legend>
                <p className="text-theme-text-secondary mt-1 text-xs">
                  How a month that a leave of absence or training waiver covers reduces an hours, shift or call target.
                  Training done during leave always counts. Shift and call targets are rounded down to whole shifts and
                  calls.
                </p>
                <div className="mt-2 space-y-1">
                  {LEAVE_MONTH_RULE_OPTIONS.map((option) => (
                    <label key={option.value} className="mobile-touch-target flex items-start justify-start gap-2">
                      <input
                        type="radio"
                        name="leave-month-rule"
                        value={option.value}
                        className="mt-1"
                        checked={leaveMonthRule === option.value}
                        onChange={() => setLeaveMonthRule(option.value)}
                      />
                      <span className="text-sm">
                        <span className="text-theme-text-primary font-medium">{option.label}</span>
                        <span className="text-theme-text-secondary block text-xs">{option.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            {/* Threshold preview */}
            <div className="rounded-lg bg-gray-50 p-4 dark:bg-gray-800">
              <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Status Preview</h3>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <div className="h-3 w-3 rounded-full bg-green-500" />
                  <span className="text-theme-text-primary text-sm">
                    Compliant: {thresholdType === 'all_required' ? '100%' : `≥ ${compliantThreshold}%`}
                  </span>
                </div>
                {thresholdType === 'percentage' && (
                  <div className="flex items-center gap-2">
                    <div className="h-3 w-3 rounded-full bg-yellow-500" />
                    <span className="text-theme-text-primary text-sm">
                      {atRiskThreshold < compliantThreshold
                        ? `At Risk: ≥ ${atRiskThreshold}% and < ${compliantThreshold}%`
                        : `At Risk: none, because both thresholds are ${compliantThreshold}%`}
                    </span>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <div className="h-3 w-3 rounded-full bg-red-500" />
                  <span className="text-theme-text-primary text-sm">
                    Non-Compliant: {thresholdType === 'all_required' ? '< 100%' : `< ${atRiskThreshold}%`}
                  </span>
                </div>
              </div>
            </div>

            {/* Notification settings */}
            <div className="border-theme-surface-border border-t pt-4">
              <h3 className="text-theme-text-primary mb-3 text-sm font-semibold">Notifications</h3>
              {/* Read by the daily compliance_member_notices task (CMP2-1,
                backend/app/services/compliance_member_notices.py). Each setting
                stands on its own; both send email only. */}
              <p className="text-theme-text-secondary mb-3 text-xs">
                Sent by email once a day. Each member is judged the way the Training dashboard judges them. A member who
                has turned off training reminders in their own email settings is not sent these.
              </p>
              <div className="space-y-3">
                <label className="mobile-touch-target flex items-center justify-start gap-2">
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={notifyNonCompliant}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setNotifyNonCompliant(e.target.checked)}
                  />
                  <span className="text-theme-text-primary text-sm">Notify members when they become non-compliant</span>
                </label>

                <div>
                  <label className={labelClass} htmlFor="compliance-reminder-days-before-deadline">
                    Reminder Days Before Deadline
                  </label>
                  <input
                    id="compliance-reminder-days-before-deadline"
                    type="text"
                    className={inputClass}
                    value={notifyDaysBefore}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setNotifyDaysBefore(e.target.value)}
                    placeholder="30, 14, 7"
                  />
                  <p className="text-theme-text-secondary mt-1 text-xs">
                    Comma-separated list of days before a requirement deadline to email a member who has not yet met it.
                    Leave empty to send no reminders.
                  </p>
                </div>
              </div>
            </div>

            <div className="border-theme-surface-border border-t pt-4">
              <h3 className="text-theme-text-primary mb-3 text-sm font-semibold">Monthly training emails</h3>
              <MonthlyEmailsSettings
                value={monthlyEmails}
                onChange={setMonthlyEmails}
                canEditRequired={canEditRequiredEmails}
                canPreviewNamedReports={canPreviewNamedReports}
                requiredKinds={requiredEmailKinds}
                onRequiredChange={handleRequiredEmailChange}
                positions={positions
                  .filter((position) => Boolean(position.slug))
                  .map((position) => ({
                    key: position.slug ?? '',
                    label: position.name,
                    holders: position.holders,
                    offices: position.offices,
                  }))}
                escalatingRequirements={requirements
                  .filter((req) => typeof req.escalate_after_days === 'number')
                  .map((req) => ({ name: req.name, days: req.escalate_after_days ?? 0 }))}
              />
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => void handleSaveConfig()}
                disabled={isSaving}
                className="flex min-h-11 items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {isSaving ? 'Saving…' : 'Save Configuration'}
              </button>
            </div>
          </div>
        )}

        {activeTab === 'profiles' && !configLoadFailed && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="text-theme-text-secondary h-5 w-5" />
                <h2 className="text-theme-text-primary text-lg font-semibold">Compliance Profiles</h2>
              </div>
              {!showProfileForm && config && (
                <button
                  onClick={() => {
                    resetProfileForm();
                    setShowProfileForm(true);
                  }}
                  className="flex items-center gap-2 rounded-lg bg-red-800 px-3 py-2 text-sm font-medium text-white hover:bg-red-900"
                >
                  <Plus className="h-4 w-4" />
                  Add Profile
                </button>
              )}
            </div>

            {failedLists.length > 0 && (
              <LoadFailedNotice
                message={`The ${joinWithAnd(
                  NAMED_LISTS.filter((l) => failedLists.includes(l)).map((l) => NAMED_LIST_LABELS[l])
                )} could not be loaded, so some names and choices are missing below.`}
                onRetry={retryFailedLists}
              />
            )}

            {!config && (
              <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-4 dark:border-yellow-800 dark:bg-yellow-900/20">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-yellow-700 dark:text-yellow-600" />
                  <p className="text-sm text-yellow-800 dark:text-yellow-200">
                    Save the compliance thresholds first before creating profiles.
                  </p>
                </div>
              </div>
            )}

            <p className="text-theme-text-secondary text-sm">
              Profiles let you define different compliance rules for different member groups. Assign specific training
              requirements as mandatory or optional for each group.
            </p>

            {/* Profile Form */}
            {showProfileForm && (
              <div className="card border-blue-200 p-6 dark:border-blue-800">
                <h3 className="text-theme-text-primary mb-4 text-base font-semibold">
                  {editingProfileId ? 'Edit Profile' : 'New Profile'}
                </h3>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className={labelClass} htmlFor="compliance-profile-name">
                      Profile Name
                    </label>
                    <input
                      id="compliance-profile-name"
                      type="text"
                      className={inputClass}
                      value={profileName}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setProfileName(e.target.value)}
                      placeholder="e.g., Active Firefighter"
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="compliance-priority">
                      Priority
                    </label>
                    <input
                      id="compliance-priority"
                      type="number"
                      className={inputClass}
                      value={profilePriorityText}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setProfilePriorityText(e.target.value)}
                      min={0}
                    />
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Higher = evaluated first when a member matches multiple profiles
                    </p>
                    {formTies.length > 0 && (
                      <p className="mt-1 text-xs text-amber-800 dark:text-amber-300" role="status">
                        {formTies
                          .map((p: ComplianceProfile) => `'${p.name}' (created ${formatDate(p.createdAt, tz)})`)
                          .join(', ')}{' '}
                        also has priority {profilePriority}. A member who matches both is graded by the profile created
                        first; give one a higher number to choose.
                      </p>
                    )}
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass} htmlFor="compliance-description">
                      Description
                    </label>
                    <input
                      id="compliance-description"
                      type="text"
                      className={inputClass}
                      value={profileDescription}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setProfileDescription(e.target.value)}
                      placeholder="Description of this compliance profile"
                    />
                  </div>

                  {/* Membership Types */}
                  <div role="group" aria-label="Applies to Membership Types" className="md:col-span-2">
                    <span className={labelClass}>Applies to Membership Types</span>
                    <div className="flex flex-wrap gap-2">
                      {MEMBERSHIP_TYPES.map((type: string) => (
                        <button
                          key={type}
                          onClick={() => toggleMembershipType(type)}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                            profileMembershipTypes.includes(type)
                              ? 'bg-red-800 text-white'
                              : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300'
                          }`}
                        >
                          {membershipTypeLabel(type)}
                        </button>
                      ))}
                    </div>
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Leave empty to apply to all membership types
                    </p>
                  </div>

                  {/* Positions */}
                  <div className="md:col-span-2">
                    <span className={labelClass} id="compliance-positions-label">
                      Applies to Members Holding a Position
                    </span>
                    <p className="text-theme-text-secondary mb-2 text-xs">
                      Leave empty to apply regardless of position. When membership types are also selected, a member
                      must match both — e.g. Life members who hold a &ldquo;Non-Operational&rdquo; position.
                    </p>
                    {selectablePositions.length === 0 ? (
                      <p className="text-theme-text-secondary text-sm italic">
                        {failedLists.includes('positions') ? 'Positions could not be loaded.' : 'No positions found.'}
                      </p>
                    ) : (
                      <div
                        className="border-theme-surface-border max-h-48 space-y-1 overflow-y-auto rounded border p-2"
                        role="group"
                        aria-labelledby="compliance-positions-label"
                      >
                        {selectablePositions.map((position: AvailablePosition) => (
                          <label
                            key={position.id}
                            className="hover:bg-theme-surface-hover mobile-touch-target flex items-start justify-start gap-2 rounded px-1 py-3"
                          >
                            <input
                              type="checkbox"
                              className={`${checkboxClass} mt-0.5`}
                              checked={profilePositionIds.includes(position.id)}
                              onChange={() => toggleRequirement(position.id, profilePositionIds, setProfilePositionIds)}
                            />
                            <span className="text-theme-text-primary text-sm">{position.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Threshold Overrides */}
                  <div>
                    <label className={labelClass} htmlFor="compliance-compliant-threshold-override">
                      Compliant Threshold Override (%)
                    </label>
                    <input
                      id="compliance-compliant-threshold-override"
                      type="number"
                      inputMode="decimal"
                      className={inputClass}
                      value={profileCompliantOverride}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setProfileCompliantOverride(e.target.value)}
                      placeholder="Use org default"
                      min={0}
                      max={100}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="compliance-at-risk-threshold-override">
                      At-Risk Threshold Override (%)
                    </label>
                    <input
                      id="compliance-at-risk-threshold-override"
                      type="number"
                      inputMode="decimal"
                      className={inputClass}
                      value={profileAtRiskOverride}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setProfileAtRiskOverride(e.target.value)}
                      placeholder="Use org default"
                      min={0}
                      max={100}
                    />
                  </div>

                  {/* Required Requirements */}
                  <div role="group" aria-label="Required Training Requirements" className="md:col-span-2">
                    <span className={labelClass}>Required Training Requirements</span>
                    <p className="text-theme-text-secondary mb-2 text-xs">
                      Members MUST complete these to be considered compliant
                    </p>
                    {profileRequiredUnset && (
                      <p className="text-theme-text-secondary mb-2 text-xs italic">
                        No required list is set: this profile grades every requirement that applies to the member,
                        except the optional ones below. Ticking a requirement here sets the list.
                      </p>
                    )}
                    {requirements.length === 0 ? (
                      <p className="text-theme-text-secondary text-sm italic">
                        {failedLists.includes('requirements')
                          ? 'Training requirements could not be loaded.'
                          : 'No training requirements found. Create training requirements first.'}
                      </p>
                    ) : (
                      <div className="border-theme-surface-border max-h-48 space-y-1 overflow-y-auto rounded border p-2">
                        {requirements.map((req: AvailableRequirement) => (
                          <label
                            key={req.id}
                            className="hover:bg-theme-surface-hover mobile-touch-target flex items-start justify-start gap-2 rounded px-1 py-3"
                          >
                            <input
                              type="checkbox"
                              className={`${checkboxClass} mt-0.5`}
                              checked={profileRequiredReqs.includes(req.id)}
                              onChange={() => toggleRequired(req.id)}
                            />
                            <span className="text-theme-text-primary text-sm">{req.name}</span>
                            <span className="text-theme-text-secondary mt-0.5 text-xs">
                              ({REQUIREMENT_TYPE_LABELS[req.requirement_type] ?? req.requirement_type}
                              {req.source ? ` · ${req.source}` : ''})
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Optional Requirements */}
                  <div role="group" aria-label="Optional Requirements" className="md:col-span-2">
                    <span className={labelClass}>Optional Requirements</span>
                    <p className="text-theme-text-secondary mb-2 text-xs">
                      Shown to these members, and to officers, on the member&apos;s training page, marked Optional. They
                      never count toward compliance standing or percentage, and no reminders are sent for them.
                    </p>
                    {requirements.length > 0 && (
                      <div className="border-theme-surface-border max-h-48 space-y-1 overflow-y-auto rounded border p-2">
                        {requirements
                          .filter((req: AvailableRequirement) => !profileRequiredReqs.includes(req.id))
                          .map((req: AvailableRequirement) => (
                            <label
                              key={req.id}
                              className="hover:bg-theme-surface-hover mobile-touch-target flex items-start justify-start gap-2 rounded px-1 py-3"
                            >
                              <input
                                type="checkbox"
                                className={`${checkboxClass} mt-0.5`}
                                checked={profileOptionalReqs.includes(req.id)}
                                onChange={() => toggleRequirement(req.id, profileOptionalReqs, setProfileOptionalReqs)}
                              />
                              <span className="text-theme-text-primary text-sm">{req.name}</span>
                              <span className="text-theme-text-secondary text-xs">
                                ({REQUIREMENT_TYPE_LABELS[req.requirement_type] ?? req.requirement_type})
                              </span>
                            </label>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Admin Hours Requirements */}
                  <div role="group" aria-label="Required Admin Hours" className="md:col-span-2">
                    <span className={labelClass}>Required Admin Hours</span>
                    <p className="text-theme-text-secondary mb-2 text-xs">
                      Members matching this profile must log this many approved admin hours in each period. Only
                      approved entries count — pending and rejected hours do not.
                    </p>
                    <div className="space-y-2">
                      {/* Existing rows render even with zero active categories, or a
                        profile whose categories were all deactivated could never
                        have its stale requirements removed. */}
                      {profileHoursReqs.map((req: AdminHoursRequirementItem, index: number) => (
                        <div key={index} className="flex flex-wrap items-center gap-2">
                          <select
                            className="form-input w-auto min-w-44 flex-1"
                            value={req.category_id}
                            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                              updateHoursReq(index, { category_id: e.target.value })
                            }
                            aria-label="Admin hours category"
                          >
                            <option value="">Select category…</option>
                            {activeAdminHoursCategories.map((cat: AdminHoursCategory) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))}
                            {req.category_id &&
                              !activeAdminHoursCategories.some((c: AdminHoursCategory) => c.id === req.category_id) && (
                                <option value={req.category_id}>
                                  {getAdminHoursCategoryName(req.category_id)}
                                  {adminHoursCategories.some((c) => c.id === req.category_id) ? ' (inactive)' : ''}
                                </option>
                              )}
                          </select>
                          <input
                            inputMode="decimal"
                            type="number"
                            className="form-input w-24"
                            min={0.5}
                            step={0.5}
                            value={req.required_hours || ''}
                            onChange={(e: ChangeEvent<HTMLInputElement>) =>
                              updateHoursReq(index, { required_hours: Number(e.target.value) })
                            }
                            placeholder="Hours"
                            aria-label="Required hours"
                          />
                          <select
                            className="form-input w-auto"
                            value={req.frequency}
                            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                              updateHoursReq(index, { frequency: e.target.value })
                            }
                            aria-label="Frequency"
                          >
                            <option value="annual">Per year</option>
                            <option value="quarterly">Per quarter</option>
                          </select>
                          <button
                            aria-label="Remove hours requirement"
                            onClick={() =>
                              setProfileHoursReqs((prev: AdminHoursRequirementItem[]) =>
                                prev.filter((_: AdminHoursRequirementItem, i: number) => i !== index)
                              )
                            }
                            className="rounded p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                            title="Remove hours requirement"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                      {activeAdminHoursCategories.length > 0 ? (
                        <button
                          onClick={() =>
                            setProfileHoursReqs((prev: AdminHoursRequirementItem[]) => [
                              ...prev,
                              { category_id: '', required_hours: 0, frequency: 'annual' },
                            ])
                          }
                          className="flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700"
                        >
                          <Plus className="h-4 w-4" />
                          Add hours requirement
                        </button>
                      ) : (
                        <p className="text-theme-text-secondary text-sm italic">
                          {failedLists.includes('categories')
                            ? 'Admin hours categories could not be loaded'
                            : 'No active admin hours categories. Create categories under Admin Hours → Manage to add requirements'}
                          {profileHoursReqs.length > 0 ? '; existing ones can still be removed above' : ''}.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Event Attendance Requirements */}
                  <div className="md:col-span-2">
                    <p className={labelClass}>Required Event Attendance</p>
                    <p className="text-theme-text-secondary mb-2 text-xs">
                      Members matching this profile must check in to this many events of the chosen types or categories
                      in each period, for example 3 community outreach events a year. Shown to members beside their
                      admin hours; it does not change their training compliance percentage.
                    </p>
                    <EventCountRequirementsEditor
                      value={profileEventReqs}
                      onChange={setProfileEventReqs}
                      categories={eventCategories}
                    />
                  </div>
                </div>

                <div className="mt-4 flex justify-end gap-2">
                  <button
                    onClick={resetProfileForm}
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 text-sm"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => void handleSaveProfile()}
                    disabled={isSaving}
                    className="flex items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {isSaving ? 'Saving…' : editingProfileId ? 'Update Profile' : 'Create Profile'}
                  </button>
                </div>
              </div>
            )}

            {/* Existing Profiles */}
            {config?.profiles.map((profile: ComplianceProfile) => (
              <article key={profile.id} className="card p-4" aria-labelledby={`compliance-profile-${profile.id}-name`}>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3
                        id={`compliance-profile-${profile.id}-name`}
                        className="text-theme-text-primary font-semibold"
                      >
                        {profile.name}
                      </h3>
                      {!profile.isActive && (
                        <span className="rounded bg-gray-200 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-400">
                          Inactive
                        </span>
                      )}
                      <span className="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-900 dark:text-blue-300">
                        Priority: {profile.priority}
                      </span>
                    </div>
                    {profile.isActive && profilesTiedAt(profile.priority, profile.id).length > 0 && (
                      <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                        Same priority as{' '}
                        {profilesTiedAt(profile.priority, profile.id)
                          .map((p: ComplianceProfile) => `'${p.name}'`)
                          .join(', ')}
                        . A member who matches both is graded by the profile created first.
                      </p>
                    )}
                    {profile.description && (
                      <p className="text-theme-text-secondary mt-1 text-sm">{profile.description}</p>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <button
                      aria-label="Edit"
                      onClick={() => startEditProfile(profile)}
                      className="btn-icon text-theme-text-secondary hover:bg-theme-surface-hover"
                      title="Edit"
                    >
                      <Settings className="h-4 w-4" />
                    </button>
                    <button
                      aria-label="Delete"
                      onClick={() => void handleDeleteProfile(profile)}
                      className="btn-icon text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                      title="Delete"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="text-theme-text-secondary mt-3 flex flex-wrap gap-4 text-xs">
                  {profile.membershipTypes && profile.membershipTypes.length > 0 && (
                    <span>Types: {profile.membershipTypes.map(membershipTypeLabel).join(', ')}</span>
                  )}
                  {profile.roleIds && profile.roleIds.length > 0 && (
                    <span>Positions: {profile.roleIds.map(getPositionName).join(', ')}</span>
                  )}
                  {profile.compliantThresholdOverride != null && (
                    <span>Compliant: ≥{profile.compliantThresholdOverride}%</span>
                  )}
                  {profile.requiredRequirementIds && profile.requiredRequirementIds.length > 0 && (
                    <span>Required: {countOf(profile.requiredRequirementIds.length, 'requirement')}</span>
                  )}
                  {profile.requiredRequirementIds == null && <span>Required: all except optional</span>}
                  {profile.optionalRequirementIds && profile.optionalRequirementIds.length > 0 && (
                    <span>Optional: {countOf(profile.optionalRequirementIds.length, 'requirement')}</span>
                  )}
                </div>

                {/* Show requirement names */}
                {profile.requiredRequirementIds && profile.requiredRequirementIds.length > 0 && (
                  <div className="mt-2">
                    <span className="text-theme-text-secondary text-xs font-medium">Required:</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.requiredRequirementIds.map((id: string) => (
                        <span
                          key={id}
                          className="rounded bg-red-50 px-2 py-0.5 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300"
                        >
                          {getRequirementName(id)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {profile.optionalRequirementIds && profile.optionalRequirementIds.length > 0 && (
                  <div className="mt-2">
                    <span className="text-theme-text-secondary text-xs font-medium">Optional:</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.optionalRequirementIds.map((id: string) => (
                        <span
                          key={id}
                          className="bg-theme-surface-hover text-theme-text-secondary rounded px-2 py-0.5 text-xs"
                        >
                          {getRequirementName(id)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Show admin hours requirements */}
                {profile.adminHoursRequirements && profile.adminHoursRequirements.length > 0 && (
                  <div className="mt-2">
                    <span className="text-theme-text-secondary text-xs font-medium">Required Admin Hours:</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.adminHoursRequirements.map((req: AdminHoursRequirementItem) => (
                        <span
                          key={req.category_id}
                          className="rounded bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-900/20 dark:text-blue-300"
                        >
                          {getAdminHoursCategoryName(req.category_id)}: {req.required_hours}h /{' '}
                          {req.frequency === 'quarterly' ? 'quarter' : 'year'}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {profile.eventCountRequirements && profile.eventCountRequirements.length > 0 && (
                  <div className="mt-2">
                    <span className="text-theme-text-secondary text-xs font-medium">Required Event Attendance:</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.eventCountRequirements.map((req: EventCountRequirementItem) => (
                        <span
                          key={req.id ?? req.name}
                          className="rounded bg-green-50 px-2 py-0.5 text-xs text-green-800 dark:bg-green-900/20 dark:text-green-300"
                        >
                          {req.name}: {describeEventCount(req)}
                          {req.quarterly_reminders ? ', quarterly reminders' : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ))}

            {config && config.profiles.length === 0 && !showProfileForm && (
              <div className="border-theme-surface-border rounded-lg border border-dashed p-8 text-center">
                <Users className="text-theme-text-secondary mx-auto mb-3 h-10 w-10 opacity-50" />
                <p className="text-theme-text-secondary text-sm">
                  No compliance profiles configured yet. Create a profile to define which requirements apply to
                  different member groups.
                </p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'schedule' && !configLoadFailed && (
          <div className="card space-y-6 p-6">
            <div className="flex items-center gap-2">
              <Clock className="text-theme-text-secondary h-5 w-5" />
              <h2 className="text-theme-text-primary text-lg font-semibold">Automated Report Scheduling</h2>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="compliance-report-frequency">
                  Report Frequency
                </label>
                <select
                  id="compliance-report-frequency"
                  className={selectClass}
                  value={autoReportFrequency}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => setAutoReportFrequency(e.target.value)}
                >
                  {REPORT_FREQUENCIES.map((f: { value: string; label: string }) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <p className="text-theme-text-secondary mt-1 text-xs">
                  Reports are automatically generated, stored, and emailed
                </p>
              </div>

              {autoReportFrequency !== 'none' && (
                <>
                  <div>
                    <label className={labelClass} htmlFor="compliance-day-of-month-to-generate">
                      Day of Month to Generate
                    </label>
                    <input
                      inputMode="decimal"
                      id="compliance-day-of-month-to-generate"
                      type="number"
                      className={inputClass}
                      min={1}
                      max={28}
                      value={reportDayOfMonth}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setReportDayOfMonth(Number(e.target.value))}
                    />
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Each report covers the whole month, quarter or year that just ended. If that day is missed, it is
                      made later the same month.
                    </p>
                  </div>

                  <div className="md:col-span-2">
                    <label className={labelClass} htmlFor="compliance-email-recipients">
                      Email Recipients
                    </label>
                    <input
                      spellCheck={false}
                      id="compliance-email-recipients"
                      type="text"
                      className={inputClass}
                      value={reportEmailRecipients}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setReportEmailRecipients(e.target.value)}
                      placeholder="chief@dept.com, training@dept.com"
                    />
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Comma-separated email addresses. Reports are automatically emailed when generated.
                    </p>
                  </div>
                </>
              )}
            </div>

            {autoReportFrequency !== 'none' && (
              <div className="rounded-lg bg-blue-50 p-4 dark:bg-blue-900/20">
                <div className="flex items-start gap-2">
                  <Mail className="mt-0.5 h-4 w-4 text-blue-600" />
                  <div className="text-sm text-blue-800 dark:text-blue-200">
                    <p className="font-medium">Schedule Summary</p>
                    <p className="mt-1">
                      A {autoReportFrequency} compliance report will be automatically generated on day{' '}
                      {reportDayOfMonth} of {SCHEDULE_WHEN[autoReportFrequency] ?? 'each period'}
                      {scheduleRecipientCount > 0
                        ? ` and emailed to ${countOf(scheduleRecipientCount, 'recipient')}`
                        : ''}
                      . All reports are also stored in the Report History tab.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                onClick={() => void handleSaveConfig()}
                disabled={isSaving}
                className="flex min-h-11 items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {isSaving ? 'Saving…' : 'Save Schedule'}
              </button>
            </div>
          </div>
        )}

        {activeTab === 'reports' && (
          <div className="space-y-6">
            {/* Generate Report */}
            <div className="card p-6">
              <div className="flex items-center gap-2">
                <FileText className="text-theme-text-secondary h-5 w-5" />
                <h2 className="text-theme-text-primary text-lg font-semibold">Generate Report</h2>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4">
                <div>
                  <label className={labelClass} htmlFor="compliance-report-type">
                    Report Type
                  </label>
                  <select
                    id="compliance-report-type"
                    className={selectClass}
                    value={reportType}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setReportType(e.target.value)}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="compliance-year">
                    Year
                  </label>
                  <input
                    inputMode="decimal"
                    id="compliance-year"
                    type="number"
                    className={inputClass}
                    value={reportYear}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setReportYear(Number(e.target.value))}
                    min={2020}
                    max={2100}
                  />
                </div>
                {reportType === 'quarterly' && (
                  <div>
                    <label className={labelClass} htmlFor="compliance-quarter">
                      Quarter
                    </label>
                    <select
                      id="compliance-quarter"
                      className={selectClass}
                      value={reportQuarter}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) => setReportQuarter(Number(e.target.value))}
                    >
                      <option value={1}>Q1 (January to March)</option>
                      <option value={2}>Q2 (April to June)</option>
                      <option value={3}>Q3 (July to September)</option>
                      <option value={4}>Q4 (October to December)</option>
                    </select>
                  </div>
                )}
                {reportType === 'monthly' && (
                  <div>
                    <label className={labelClass} htmlFor="compliance-month">
                      Month
                    </label>
                    <select
                      id="compliance-month"
                      className={selectClass}
                      value={reportMonth}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) => setReportMonth(Number(e.target.value))}
                    >
                      {Array.from({ length: 12 }, (_: unknown, i: number) => (
                        <option key={i + 1} value={i + 1}>
                          {formatDateCustom(new Date(2024, i), { month: 'long' })}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="mobile-touch-target flex items-center justify-start gap-2 pt-7">
                    <input
                      type="checkbox"
                      className={checkboxClass}
                      checked={reportSendEmail}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setReportSendEmail(e.target.checked)}
                    />
                    <span className="text-theme-text-primary text-sm">Email report</span>
                  </label>
                </div>
              </div>

              {reportSendEmail && (
                <div className="mt-3">
                  <label className={labelClass} htmlFor="compliance-additional-recipients-optional">
                    Additional Recipients (optional)
                  </label>
                  <input
                    id="compliance-additional-recipients-optional"
                    type="text"
                    className={inputClass}
                    value={reportAdditionalRecipients}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setReportAdditionalRecipients(e.target.value)}
                    placeholder="extra@dept.com"
                  />
                </div>
              )}

              <div className="mt-4 flex justify-end">
                <button
                  onClick={() => void handleGenerateReport()}
                  disabled={isGenerating}
                  className="flex min-h-11 items-center gap-2 rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50"
                >
                  {isGenerating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <BarChart3 className="h-4 w-4" />}
                  {isGenerating ? 'Generating…' : 'Generate Report'}
                </button>
              </div>
            </div>

            {/* Report History */}
            <div className="card p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-theme-text-primary text-lg font-semibold">
                  {reportsLoadFailed ? 'Report History' : `Report History (${reportsTotal})`}
                </h2>
                <button
                  aria-label="Refresh"
                  onClick={() => void loadReports()}
                  className="btn-icon text-theme-text-secondary hover:bg-theme-surface-hover"
                  title="Refresh"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>

              {reportsLoadFailed ? (
                <LoadFailedNotice
                  className="mt-4"
                  message="Failed to load reports"
                  onRetry={() => void loadReports()}
                />
              ) : reports.length === 0 ? (
                <div className="border-theme-surface-border mt-4 rounded-lg border border-dashed p-8 text-center">
                  <FileText className="text-theme-text-secondary mx-auto mb-3 h-10 w-10 opacity-50" />
                  <p className="text-theme-text-secondary text-sm">
                    No reports generated yet. Use the form above to generate your first report.
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {reports.map((report: ComplianceReportSummary) => (
                    <div
                      key={report.id}
                      className="border-theme-surface-border flex items-center justify-between rounded-lg border p-4"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`rounded-full p-2 ${
                            report.status === 'completed'
                              ? 'bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-600'
                              : report.status === 'failed'
                                ? 'bg-red-100 text-red-600 dark:bg-red-900/20'
                                : 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/20 dark:text-yellow-600'
                          }`}
                        >
                          {report.status === 'completed' ? (
                            <CheckCircle className="h-4 w-4" />
                          ) : report.status === 'failed' ? (
                            <AlertTriangle className="h-4 w-4" />
                          ) : (
                            <Clock className="h-4 w-4" />
                          )}
                        </div>
                        <div>
                          <p className="text-theme-text-primary font-medium">
                            {report.periodLabel}
                            <span className="text-theme-text-secondary ml-2 text-xs font-normal">
                              {REPORT_TYPE_LABELS[report.reportType] ?? report.reportType}
                            </span>
                          </p>
                          <p className="text-theme-text-secondary text-xs">
                            Generated {formatDate(report.generatedAt, tz)}
                            {report.generationDurationMs != null &&
                              ` · ${(report.generationDurationMs / 1000).toFixed(1)}s`}
                            {report.emailedTo && report.emailedTo.length > 0 && (
                              <span className="ml-2">· Emailed to {countOf(report.emailedTo.length, 'recipient')}</span>
                            )}
                          </p>
                          {report.summary && (
                            <p className="text-theme-text-secondary mt-1 text-xs">
                              Compliance:{' '}
                              {report.summary.overall_compliance_pct === null
                                ? 'N/A'
                                : `${report.summary.overall_compliance_pct.toFixed(1)}%`}{' '}
                              · {report.summary.fully_compliant_members}/
                              {report.summary.graded_members ?? report.summary.total_members} members compliant
                            </p>
                          )}
                          {report.errorMessage && (
                            <p className="mt-1 text-xs text-red-800 dark:text-red-400">Error: {report.errorMessage}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <button
                          aria-label="Email report"
                          onClick={() => {
                            setEmailModalReportId(report.id);
                            setEmailRecipients('');
                          }}
                          className="text-theme-text-secondary hover:bg-theme-surface-hover rounded p-2"
                          title="Email report"
                        >
                          <Send className="h-4 w-4" />
                        </button>
                        <button
                          aria-label="Delete report"
                          onClick={() => void handleDeleteReport(report.id)}
                          className="rounded p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                          title="Delete report"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Email Modal */}
      {emailModalReportId && (
        <div className="modal-overlay z-50 flex items-center justify-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="compliance-email-report-title"
            className="bg-theme-surface-modal modal-panel-scroll mx-4 w-full max-w-md rounded-lg p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 id="compliance-email-report-title" className="text-theme-text-primary text-lg font-semibold">
                Email Report
              </h3>
              <button
                onClick={() => setEmailModalReportId(null)}
                aria-label="Close"
                className="text-theme-text-secondary hover:bg-theme-surface-hover rounded p-1"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4">
              <label className={labelClass} htmlFor="compliance-recipients">
                Recipients
              </label>
              <input
                spellCheck={false}
                inputMode="email"
                id="compliance-recipients"
                type="text"
                className={inputClass}
                value={emailRecipients}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setEmailRecipients(e.target.value)}
                placeholder="chief@dept.com, training@dept.com"
              />
              <p className="text-theme-text-secondary mt-1 text-xs">Comma-separated email addresses</p>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setEmailModalReportId(null)}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleEmailReport()}
                disabled={emailing}
                className="flex items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
