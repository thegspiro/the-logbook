/**
 * Waiver Management Page
 *
 * Unified page for managing all waivers (training, meetings, shifts).
 * Shows who has active waivers, lets admins create new ones, and
 * provides a history view of past waivers.
 *
 * Tabs:
 *   - Active Waivers: All members with currently active waivers
 *   - Create Waiver: Form to generate a new waiver
 *   - History: All waivers (past, present, future) with filtering
 *
 * Requires: members.manage or training.manage permission
 */

import React, { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router';
import { useSearchParams } from 'react-router';
import { memberStatusService, trainingService, userService } from '../services/api';
import type { LeaveOfAbsenceResponse, TrainingWaiverResponse } from '../services/api';
import type { User } from '../types/user';
import type { TrainingRequirement } from '../types/training';
import { useAuthStore } from '../stores/authStore';
import { formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { getWaiverStatusBadge } from '../utils/waiverStatus';
import { useTimezone } from '../hooks/useTimezone';
import { useRanks } from '../hooks/useRanks';
import { getErrorMessage, toAppError } from '../utils/errorHandling';
import { UserStatus } from '../constants/enums';
import { useConfirm } from '../contexts/ConfirmContext';
import toast from 'react-hot-toast';
import AdminPageHeader from '../components/admin/AdminPageHeader';
import { EditLeaveDialog, type EditableLeave } from '../components/members/EditLeaveDialog';
import { FORMER_MEMBER_LABEL } from '../utils/memberName';

type WaiverTab = 'active' | 'create' | 'history';

const WAIVER_TYPES = [
  { value: 'leave_of_absence', label: 'Leave of Absence' },
  { value: 'medical', label: 'Medical' },
  { value: 'military', label: 'Military' },
  { value: 'personal', label: 'Personal' },
  { value: 'administrative', label: 'Administrative' },
  { value: 'new_member', label: 'New Member' },
  { value: 'other', label: 'Other' },
];

// One option for meetings and shifts, not two. Both are served by a leave of
// absence, which has no field saying which of the two it covers — scheduling,
// attendance and tier grading all treat a leave as excusing both. Offering them
// separately let an officer tick "Meeting Attendance" alone and create a leave
// that also excused every shift (workflow review W13; whether the two should
// be separable is recorded in KNOWN_LIMITATIONS).
const APPLIES_TO_OPTIONS = [
  { value: 'training', label: 'Training Requirements' },
  { value: 'leave', label: 'Meeting Attendance & Shift Requirements' },
];

function getWaiverTypeLabel(type: string): string {
  return WAIVER_TYPES.find((t) => t.value === type)?.label || type.replace(/_/g, ' ');
}

// Unified waiver type combining leaves and training waivers
interface UnifiedWaiver {
  id: string;
  user_id: string;
  member_name: string;
  waiver_type: string;
  applies_to: string; // 'training' | 'meetings' | 'all'
  reason: string | null;
  start_date: string;
  end_date: string | null;
  granted_by: string | null;
  granted_at: string | null;
  active: boolean;
  source: 'leave' | 'training_waiver';
  exempt_from_training_waiver?: boolean;
  linked_training_waiver_id?: string | null;
  /** The requirements a training waiver is limited to; null when it covers all. */
  requirement_ids?: string[] | null;
}

/**
 * The department's training waivers, or why the page cannot list them (owner
 * decision 2026-11-30): an empty list must not read as "nobody is excused".
 * Never rejects: inside the page's Promise.all a rejection took leave
 * management down with it, on a Membership screen. A department that does
 * not run Training gets an empty list and no note.
 */
// The backend's support code for a module the department switched off
// (ErrorCode.ORG_MODULE_DISABLED): stable, unlike the message's wording.
const MODULE_DISABLED_CODE = 'LB-ORG-002';

const loadTrainingWaivers = async (): Promise<{
  waivers: TrainingWaiverResponse[];
  note: string | null;
  failed: boolean;
}> => {
  if (!useAuthStore.getState().checkPermission('training.manage')) {
    return {
      waivers: [],
      note: 'Training waivers are not listed: viewing them needs the Manage training permission. Leaves of absence are shown.',
      failed: false,
    };
  }
  try {
    return {
      waivers: await memberStatusService.listTrainingWaivers({ active_only: false }),
      note: null,
      failed: false,
    };
  } catch (err: unknown) {
    const appError = toAppError(err);
    const moduleOff = appError.code === MODULE_DISABLED_CODE;
    return {
      waivers: [],
      note: moduleOff ? null : 'Training waivers could not be loaded. Refresh the page to try again.',
      failed: !moduleOff,
    };
  }
};

export const WaiverManagementPage: React.FC = () => {
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as WaiverTab | null;
  const [activeTab, setActiveTab] = useState<WaiverTab>(
    tabParam && ['active', 'create', 'history'].includes(tabParam) ? tabParam : 'active'
  );
  const tz = useTimezone();
  const { formatRank } = useRanks();
  const { checkPermission: _checkPermission } = useAuthStore();
  const currentUserId = useAuthStore((s) => s.user?.id);

  // Data
  const [leaves, setLeaves] = useState<LeaveOfAbsenceResponse[]>([]);
  const [trainingWaivers, setTrainingWaivers] = useState<TrainingWaiverResponse[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [requirements, setRequirements] = useState<TrainingRequirement[]>([]);
  const [requirementsFailed, setRequirementsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Why training waivers are missing from the lists, when they are (owner
  // decision 2026-11-30): an empty list read as "nobody is excused".
  const [trainingWaiversNote, setTrainingWaiversNote] = useState<string | null>(null);

  // Create form
  const [formData, setFormData] = useState({
    user_id: '',
    waiver_type: 'leave_of_absence',
    applies_to: ['training', 'leave'] as string[],
    reason: '',
    start_date: '',
    end_date: '',
    is_permanent: false,
    exempt_from_training_waiver: false,
    requirement_ids: [] as string[],
  });
  const [creating, setCreating] = useState(false);
  // Correcting a leave's dates happens here, beside where leaves are created
  // (member lifecycle; the edit had an API and no screen).
  const [editingLeave, setEditingLeave] = useState<EditableLeave | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  // History filter
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'inactive' | 'future'>('all');
  const [memberFilter, setMemberFilter] = useState('');

  const tabs: { id: WaiverTab; label: string }[] = [
    { id: 'active', label: 'Active Waivers' },
    { id: 'create', label: 'Create Waiver' },
    { id: 'history', label: 'All Waivers' },
  ];

  useEffect(() => {
    void fetchData();
  }, []);

  useEffect(() => {
    if (tabParam && ['active', 'create', 'history'].includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [tabParam]);

  const [trainingWaiversFailed, setTrainingWaiversFailed] = useState(false);

  const fetchData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [leavesData, waiverLoad, membersData, requirementsData] = await Promise.all([
        memberStatusService.listLeavesOfAbsence({ active_only: false }),
        loadTrainingWaivers(),
        userService.getUsers(),
        // For scoping a training-only waiver, and naming what one is scoped to;
        // null when it failed, which the form says.
        trainingService.getRequirements({ active_only: true }).catch(() => null),
      ]);
      setLeaves(leavesData);
      setRequirements(requirementsData ?? []);
      setRequirementsFailed(requirementsData === null);
      setTrainingWaivers(waiverLoad.waivers);
      setTrainingWaiversNote(waiverLoad.note);
      setTrainingWaiversFailed(waiverLoad.failed);
      setMembers(membersData);
    } catch (_err) {
      setError('Unable to load waivers. Refresh the page to try again.');
    } finally {
      setLoading(false);
    }
  };

  const retryRequirements = async () => {
    try {
      setRequirements(await trainingService.getRequirements({ active_only: true }));
      setRequirementsFailed(false);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The training requirements could not be loaded.'));
    }
  };

  const handleTabChange = (tab: WaiverTab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  // Build members lookup
  const membersById = useMemo(() => {
    const map: Record<string, User> = {};
    members.forEach((m) => {
      map[m.id] = m;
    });
    return map;
  }, [members]);

  // Build unified waiver list
  const unifiedWaivers: UnifiedWaiver[] = useMemo(() => {
    const result: UnifiedWaiver[] = [];

    // Leaves of absence (apply to meetings, shifts, and optionally training)
    for (const leave of leaves) {
      const member = membersById[leave.user_id];
      result.push({
        id: leave.id,
        user_id: leave.user_id,
        member_name: member?.full_name || member?.username || FORMER_MEMBER_LABEL,
        waiver_type: leave.leave_type,
        applies_to: leave.exempt_from_training_waiver ? 'meetings' : 'all',
        reason: leave.reason,
        start_date: leave.start_date,
        end_date: leave.end_date,
        granted_by: leave.granted_by,
        granted_at: leave.granted_at,
        active: leave.active,
        source: 'leave',
        exempt_from_training_waiver: leave.exempt_from_training_waiver,
        linked_training_waiver_id: leave.linked_training_waiver_id,
      });
    }

    // Standalone training waivers (not linked from a leave)
    const linkedWaiverIds = new Set(leaves.map((l) => l.linked_training_waiver_id).filter(Boolean));
    for (const waiver of trainingWaivers) {
      if (linkedWaiverIds.has(waiver.id)) continue; // Skip auto-linked ones (shown with their leave)
      const member = membersById[waiver.user_id];
      result.push({
        id: waiver.id,
        user_id: waiver.user_id,
        member_name: member?.full_name || member?.username || FORMER_MEMBER_LABEL,
        waiver_type: waiver.waiver_type,
        applies_to: 'training',
        reason: waiver.reason,
        start_date: waiver.start_date,
        end_date: waiver.end_date,
        granted_by: waiver.granted_by,
        granted_at: waiver.granted_at,
        active: waiver.active,
        source: 'training_waiver',
        requirement_ids: waiver.requirement_ids,
      });
    }

    // Sort by start date desc
    result.sort((a, b) => b.start_date.localeCompare(a.start_date));
    return result;
  }, [leaves, trainingWaivers, membersById]);

  const today = getTodayLocalDate(tz);

  // Active waivers (current period)
  const activeWaivers = useMemo(() => {
    return unifiedWaivers.filter((w) => w.active && w.start_date <= today && (!w.end_date || w.end_date >= today));
  }, [unifiedWaivers, today]);

  // Filtered history
  const filteredHistory = useMemo(() => {
    let result = unifiedWaivers;

    if (historyFilter === 'active') {
      result = result.filter((w) => w.active && w.start_date <= today && (!w.end_date || w.end_date >= today));
    } else if (historyFilter === 'inactive') {
      result = result.filter((w) => !w.active || (w.end_date && w.end_date < today));
    } else if (historyFilter === 'future') {
      result = result.filter((w) => w.active && w.start_date > today);
    }

    if (memberFilter) {
      const search = memberFilter.toLowerCase();
      result = result.filter((w) => w.member_name.toLowerCase().includes(search));
    }

    return result;
  }, [unifiedWaivers, historyFilter, memberFilter, today]);

  const handleCreateWaiver = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    setCreateSuccess(null);

    try {
      if (!formData.user_id) throw new Error('Select a member');
      if (formData.applies_to.length === 0) throw new Error('Select at least one area to waive');
      if (!formData.start_date) throw new Error('Start date is required');
      if (!formData.is_permanent && !formData.end_date) throw new Error('Enter an end date, or check Permanent');
      if (!formData.is_permanent && formData.end_date < formData.start_date)
        throw new Error('The end date cannot be before the start date');

      let extendedExisting = false;
      const endDate = formData.is_permanent ? undefined : formData.end_date;
      const hasTraining = formData.applies_to.includes('training');
      const hasMeetingsOrShifts = formData.applies_to.includes('leave');

      if (hasTraining && !hasMeetingsOrShifts) {
        // Training only — create standalone training waiver
        await memberStatusService.createTrainingWaiver({
          user_id: formData.user_id,
          waiver_type: formData.waiver_type,
          ...(formData.reason ? { reason: formData.reason } : {}),
          start_date: formData.start_date,
          end_date: endDate,
          ...(formData.requirement_ids.length > 0 ? { requirement_ids: formData.requirement_ids } : {}),
        });
      } else if (hasMeetingsOrShifts) {
        // Meetings/shifts selected — create leave of absence
        // If training is also selected, the LOA auto-generates a training waiver
        const leave = await memberStatusService.createLeaveOfAbsence({
          user_id: formData.user_id,
          leave_type: formData.waiver_type,
          ...(formData.reason ? { reason: formData.reason } : {}),
          start_date: formData.start_date,
          end_date: endDate,
          exempt_from_training_waiver: !hasTraining || formData.exempt_from_training_waiver,
        });
        extendedExisting = leave.extended_existing === true;
      }

      const memberName = membersById[formData.user_id]?.full_name || 'Member';
      setCreateSuccess(
        extendedExisting
          ? `${memberName} is already on leave around these dates, so that leave now covers them. Its type, reason and training setting are unchanged.`
          : `Waiver created for ${memberName}`
      );
      setFormData({
        user_id: '',
        waiver_type: 'leave_of_absence',
        applies_to: ['training', 'leave'],
        reason: '',
        start_date: '',
        end_date: '',
        is_permanent: false,
        exempt_from_training_waiver: false,
        requirement_ids: [],
      });
      void fetchData();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to create waiver');
      setCreateError(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleDeactivate = async (waiver: UnifiedWaiver) => {
    if (
      !(await confirm({
        title: 'Deactivate waiver',
        message: `Deactivate the waiver for ${waiver.member_name}? They will be held to the full requirements again.`,
        confirmLabel: 'Deactivate',
        cancelLabel: 'Keep it',
      }))
    )
      return;

    try {
      if (waiver.source === 'leave') {
        await memberStatusService.deleteLeaveOfAbsence(waiver.id);
      } else {
        await memberStatusService.deleteTrainingWaiver(waiver.id);
      }
      void fetchData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to deactivate waiver'));
    }
  };

  /** A waiver limited to some requirements is not one from all training. */
  const limitedTo = (waiver: UnifiedWaiver): string | null => {
    if (!waiver.requirement_ids?.length) return null;
    const names = requirements.filter((r) => waiver.requirement_ids?.includes(r.id)).map((r) => r.name);
    const unnamed = waiver.requirement_ids.length - names.length;
    // One since retired, or a list that did not load.
    if (unnamed > 0) names.push(`${unnamed} ${unnamed === 1 ? 'requirement' : 'requirements'} not named here`);
    return `Only: ${names.join(', ')}`;
  };

  // Nobody changes their own leave (ADV2-9); the server refuses it, so the
  // button is not offered. Ending one's own is allowed: it excuses nothing.
  const editLeaveButton = (waiver: UnifiedWaiver) =>
    waiver.source === 'leave' &&
    waiver.user_id !== currentUserId && (
      <button
        onClick={() =>
          setEditingLeave({
            id: waiver.id,
            member_name: waiver.member_name,
            start_date: waiver.start_date,
            end_date: waiver.end_date,
            reason: waiver.reason,
          })
        }
        className="mr-3 text-xs text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        aria-label={`Edit the leave for ${waiver.member_name}`}
      >
        Edit
      </button>
    );

  // Active members sorted by name for the member picker
  const activeMembers = useMemo(() => {
    return members
      .filter(
        (m) => m.status === UserStatus.ACTIVE || m.status === UserStatus.PROBATIONARY || m.status === UserStatus.LEAVE
      )
      .sort((a, b) => (a.full_name || a.username || '').localeCompare(b.full_name || b.username || ''));
  }, [members]);

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
        <div className="flex h-64 items-center justify-center">
          <div className="text-theme-text-muted">Loading waiver data...</div>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Header + Tab Bar. data-page-main: AppLayout supplies the page
          gutter, and its own padding here doubled it. */}
      <div data-page-main className="mx-auto max-w-7xl">
        <AdminPageHeader
          title="Waivers"
          description="Excuse members from training, meeting and shift requirements"
          className="mb-6"
        />
        <p className="text-theme-text-secondary mb-4 text-sm">
          Members&rsquo; requests for leave are decided under{' '}
          <Link to="/members/leave-requests" className="font-medium text-blue-700 hover:underline dark:text-blue-300">
            Leave Requests
          </Link>
          ; the reminder before a leave ends and who decides requests are set in{' '}
          <Link
            to="/members/admin/settings/leave"
            className="font-medium text-blue-700 hover:underline dark:text-blue-300"
          >
            Members Settings
          </Link>
          .
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-400"
          >
            {error}
          </div>
        )}
        {!error && trainingWaiversFailed && (
          <div className="alert-danger mb-4 flex flex-wrap items-center justify-between gap-3" role="alert">
            <p>{trainingWaiversNote}</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void fetchData()}>
              Try again
            </button>
          </div>
        )}
        {!error && !trainingWaiversFailed && trainingWaiversNote && (
          <p role="status" className="alert-warning mb-4 text-sm">
            {trainingWaiversNote}
          </p>
        )}

        <div className="border-theme-surface-border border-b">
          <nav className="flex space-x-1 overflow-x-auto" aria-label="Waiver tabs" data-mobile-scroll-region>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors focus:outline-hidden ${
                  activeTab === tab.id
                    ? 'text-theme-text-primary border-red-500'
                    : 'text-theme-text-muted hover:text-theme-text-primary hover:border-theme-surface-border border-transparent'
                }`}
              >
                {tab.label}
                {tab.id === 'active' && activeWaivers.length > 0 && (
                  <span className="ml-2 rounded-full bg-green-500/20 px-2 py-0.5 text-xs text-green-800 dark:text-green-400">
                    {activeWaivers.length}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Tab Content */}
      <div className="mx-auto max-w-7xl py-6">
        {/* Active Waivers Tab */}
        {activeTab === 'active' && (
          <div>
            {activeWaivers.length === 0 && trainingWaiversNote ? null : activeWaivers.length === 0 ? (
              <div className="card px-4 py-12 text-center">
                <p className="text-theme-text-muted">No active waivers.</p>
                <button
                  onClick={() => handleTabChange('create')}
                  className="touch-target-phone mt-3 text-sm text-blue-800 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                >
                  Create a new waiver
                </button>
              </div>
            ) : (
              <div className="rwd-table-container card overflow-hidden overflow-x-auto">
                <table className="rwd-table rwd-table-wide divide-theme-surface-border min-w-full divide-y">
                  <thead className="bg-theme-surface-hover">
                    <tr>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Member
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Type
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Applies To
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Period
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Reason
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                      >
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {activeWaivers.map((waiver) => (
                      <tr key={`${waiver.source}-${waiver.id}`} className="hover:bg-theme-surface-hover">
                        <td data-label="Member" className="px-4 py-3">
                          <Link
                            to={`/members/${waiver.user_id}`}
                            className="touch-target-phone text-sm font-medium text-blue-800 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                          >
                            {waiver.member_name}
                          </Link>
                        </td>
                        <td data-label="Type" className="text-theme-text-secondary px-4 py-3 text-sm">
                          {getWaiverTypeLabel(waiver.waiver_type)}
                        </td>
                        <td data-label="Applies To" className="px-4 py-3">
                          <div className="min-w-0">
                            <span className="bg-theme-surface-hover text-theme-text-secondary rounded-full px-2 py-1 text-xs">
                              {waiver.applies_to === 'all'
                                ? 'Training, Meetings, Shifts'
                                : waiver.applies_to === 'training'
                                  ? 'Training Only'
                                  : waiver.applies_to === 'meetings'
                                    ? 'Meetings & Shifts'
                                    : waiver.applies_to}
                            </span>
                            {limitedTo(waiver) && (
                              <p className="text-theme-text-muted mt-1 text-xs">{limitedTo(waiver)}</p>
                            )}
                          </div>
                        </td>
                        <td data-label="Period" className="text-theme-text-secondary px-4 py-3 text-sm">
                          {formatDate(waiver.start_date, tz)} -{' '}
                          {waiver.end_date ? formatDate(waiver.end_date, tz) : 'Permanent'}
                        </td>
                        <td data-label="Reason" className="text-theme-text-muted px-4 py-3 text-sm">
                          <div className="line-clamp-2 max-w-xs break-words" title={waiver.reason || undefined}>
                            {waiver.reason || '-'}
                          </div>
                        </td>
                        <td data-label="Actions" className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="min-w-0">
                            {editLeaveButton(waiver)}
                            <button
                              onClick={() => {
                                void handleDeactivate(waiver);
                              }}
                              className="text-xs text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                            >
                              Deactivate
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Create Waiver Tab */}
        {activeTab === 'create' && (
          <div className="max-w-2xl">
            <div className="card p-6">
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Create New Waiver</h2>

              {createSuccess && (
                <div className="mb-4 rounded-lg border border-green-500/30 bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-400">
                  {createSuccess}
                </div>
              )}
              {createError && (
                <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-400">
                  {createError}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  void handleCreateWaiver(e);
                }}
                className="space-y-4"
              >
                {/* Member Selection */}
                <div>
                  <label htmlFor="waiver-member" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    Member
                  </label>
                  <select
                    id="waiver-member"
                    value={formData.user_id}
                    onChange={(e) => setFormData({ ...formData, user_id: e.target.value })}
                    className="form-input"
                    required
                  >
                    <option value="">Select a member...</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name || m.username} {m.rank ? `(${formatRank(m.rank)})` : ''}
                      </option>
                    ))}
                  </select>
                  {/* Owner decision 2026-11-22/23: nobody excuses their own
                      training, a lone Chief included. The server refuses it;
                      this says why before the officer fills in the rest. */}
                  {formData.user_id !== '' && formData.user_id === currentUserId && (
                    <p role="note" className="alert-warning mt-2 text-sm">
                      You cannot excuse your own requirements. Ask another officer to record your waiver, or{' '}
                      <Link to="/members/leave-requests" className="font-medium underline">
                        submit a leave request
                      </Link>{' '}
                      for someone else to decide.
                    </p>
                  )}
                </div>

                {/* Waiver Type */}
                <div>
                  <label htmlFor="waiver-type" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    Waiver Type
                  </label>
                  <select
                    id="waiver-type"
                    value={formData.waiver_type}
                    onChange={(e) => setFormData({ ...formData, waiver_type: e.target.value })}
                    className="form-input"
                  >
                    {WAIVER_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Applies To */}
                <fieldset>
                  <legend className="text-theme-text-secondary mb-1 block text-sm font-medium">Applies To</legend>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
                    {APPLIES_TO_OPTIONS.map((o) => (
                      <label
                        key={o.value}
                        className="text-theme-text-primary flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={formData.applies_to.includes(o.value)}
                          onChange={(e) => {
                            const updated = e.target.checked
                              ? [...formData.applies_to, o.value]
                              : formData.applies_to.filter((v) => v !== o.value);
                            setFormData({ ...formData, applies_to: updated });
                          }}
                          className="border-theme-surface-border focus:ring-theme-focus-ring rounded-sm text-blue-600"
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {formData.applies_to.length === 0
                      ? 'Select at least one area to waive.'
                      : formData.applies_to.includes('training') && !formData.applies_to.includes('leave')
                        ? 'Creates a standalone training waiver without a leave of absence.'
                        : !formData.applies_to.includes('training') && formData.applies_to.includes('leave')
                          ? 'Creates a leave of absence but keeps training requirements active.'
                          : 'Creates a leave of absence that automatically generates a training waiver.'}
                  </p>
                </fieldset>

                {/* Which requirements a training-only waiver excuses. Without a
                    choice here, excusing one missed drill also waived that day
                    for every other requirement, and under a "full month" leave
                    rule took a month off the member's hours target (workflow
                    review, training events). A leave of absence still waives
                    everything, so the choice is offered only without one. */}
                {formData.applies_to.includes('training') &&
                  !formData.applies_to.includes('leave') &&
                  requirements.length > 0 && (
                    <fieldset>
                      <legend className="text-theme-text-secondary mb-1 block text-sm font-medium">
                        Training requirements excused
                      </legend>
                      <div className="mt-1 flex flex-col gap-2">
                        {requirements.map((r) => (
                          <label
                            key={r.id}
                            className="text-theme-text-primary flex cursor-pointer items-center gap-2 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={formData.requirement_ids.includes(r.id)}
                              onChange={(e) => {
                                const updated = e.target.checked
                                  ? [...formData.requirement_ids, r.id]
                                  : formData.requirement_ids.filter((id) => id !== r.id);
                                setFormData({ ...formData, requirement_ids: updated });
                              }}
                              className="form-checkbox"
                            />
                            {r.name}
                          </label>
                        ))}
                      </div>
                      <p className="text-theme-text-muted mt-1 text-xs">
                        {formData.requirement_ids.length === 0
                          ? 'None ticked: the waiver excuses every training requirement for these dates.'
                          : 'Only the ticked requirements are excused; the member is held to the rest.'}
                      </p>
                    </fieldset>
                  )}

                {formData.applies_to.includes('training') &&
                  !formData.applies_to.includes('leave') &&
                  requirementsFailed && (
                    <div className="alert-warning flex flex-wrap items-center justify-between gap-3" role="alert">
                      <p className="text-sm">
                        The list of training requirements could not be loaded. As it stands, this waiver would excuse
                        every one of them.
                      </p>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => void retryRequirements()}>
                        Try again
                      </button>
                    </div>
                  )}

                {/* Date Range */}
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="waiver-start-date"
                        className="text-theme-text-secondary mb-1 block text-sm font-medium"
                      >
                        Start Date
                      </label>
                      <input
                        id="waiver-start-date"
                        type="date"
                        value={formData.start_date}
                        onChange={(e) => setFormData({ ...formData, start_date: e.target.value })}
                        className="form-input"
                        required
                      />
                    </div>
                    {!formData.is_permanent && (
                      <div>
                        <label
                          htmlFor="waiver-end-date"
                          className="text-theme-text-secondary mb-1 block text-sm font-medium"
                        >
                          End Date
                        </label>
                        <input
                          id="waiver-end-date"
                          type="date"
                          value={formData.end_date}
                          onChange={(e) => setFormData({ ...formData, end_date: e.target.value })}
                          className="form-input"
                          required
                        />
                      </div>
                    )}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={formData.is_permanent}
                      onChange={(e) => setFormData({ ...formData, is_permanent: e.target.checked, end_date: '' })}
                      className="border-theme-surface-border focus:ring-theme-focus-ring rounded-sm text-blue-600"
                    />
                    <span className="text-theme-text-secondary text-sm">Permanent (no end date)</span>
                  </label>
                  {formData.is_permanent && (
                    <p className="text-theme-text-muted text-xs">
                      The waiver stays active until you deactivate it. Use for long-serving members exempt from certain
                      requirements.
                    </p>
                  )}
                </div>

                {/* Reason */}
                <div>
                  <label htmlFor="waiver-reason" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    Reason
                  </label>
                  <textarea
                    id="waiver-reason"
                    value={formData.reason}
                    onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                    rows={3}
                    className="form-input"
                    placeholder="Reason for the waiver..."
                  />
                </div>

                <button
                  type="submit"
                  disabled={creating || (formData.user_id !== '' && formData.user_id === currentUserId)}
                  className="btn-primary w-full text-sm font-medium"
                >
                  {creating ? 'Creating...' : 'Create Waiver'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* History Tab */}
        {activeTab === 'history' && (
          <div>
            {/* Filters */}
            <div className="mb-4 flex flex-wrap gap-3">
              <div className="border-theme-surface-border flex overflow-hidden rounded-lg border">
                {(['all', 'active', 'future', 'inactive'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setHistoryFilter(f)}
                    aria-pressed={historyFilter === f}
                    className={`touch-target-phone px-3 py-1.5 text-xs font-medium transition-colors ${
                      historyFilter === f
                        ? 'bg-red-800 text-white'
                        : 'bg-theme-surface text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    {f === 'all' ? 'All' : f === 'active' ? 'Active' : f === 'future' ? 'Future' : 'Past/Inactive'}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                aria-label="Search by member name"
                placeholder="Search by member name..."
                className="form-input w-64 px-3 py-1.5 text-sm"
              />
              <div className="text-theme-text-muted ml-auto self-center text-xs">
                {filteredHistory.length} waiver{filteredHistory.length !== 1 ? 's' : ''}
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="card px-4 py-12 text-center">
                <p className="text-theme-text-muted">No waivers match the current filter.</p>
              </div>
            ) : (
              <div className="rwd-table-container card overflow-hidden overflow-x-auto">
                <table className="rwd-table rwd-table-wide divide-theme-surface-border min-w-full divide-y">
                  <thead className="bg-theme-surface-hover">
                    <tr>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Member
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Status
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Type
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Applies To
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Period
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Reason
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                      >
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {filteredHistory.map((waiver) => {
                      const badge = getWaiverStatusBadge(waiver, today);
                      return (
                        <tr key={`${waiver.source}-${waiver.id}`} className="hover:bg-theme-surface-hover">
                          <td data-label="Member" className="px-4 py-3">
                            <Link
                              to={`/members/${waiver.user_id}`}
                              className="touch-target-phone text-sm font-medium text-blue-800 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                            >
                              {waiver.member_name}
                            </Link>
                          </td>
                          <td data-label="Status" className="px-4 py-3">
                            <span className={`rounded-full px-2 py-1 text-xs font-medium ${badge.color}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td data-label="Type" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {getWaiverTypeLabel(waiver.waiver_type)}
                          </td>
                          <td data-label="Applies To" className="px-4 py-3">
                            <div className="min-w-0">
                              <span className="bg-theme-surface-hover text-theme-text-secondary rounded-full px-2 py-1 text-xs">
                                {waiver.applies_to === 'all'
                                  ? 'All'
                                  : waiver.applies_to === 'training'
                                    ? 'Training'
                                    : waiver.applies_to === 'meetings'
                                      ? 'Meetings/Shifts'
                                      : waiver.applies_to}
                              </span>
                              {limitedTo(waiver) && (
                                <p className="text-theme-text-muted mt-1 text-xs">{limitedTo(waiver)}</p>
                              )}
                            </div>
                          </td>
                          <td data-label="Period" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {formatDate(waiver.start_date, tz)} -{' '}
                            {waiver.end_date ? formatDate(waiver.end_date, tz) : 'Permanent'}
                          </td>
                          <td data-label="Reason" className="text-theme-text-muted px-4 py-3 text-sm">
                            <div className="line-clamp-2 max-w-xs break-words" title={waiver.reason || undefined}>
                              {waiver.reason || '-'}
                            </div>
                          </td>
                          <td data-label="Actions" className="px-4 py-3 text-right">
                            {waiver.active && (
                              <div className="min-w-0">
                                {/* Here too: the Active tab does not list a leave that
                                    has not started. */}
                                {editLeaveButton(waiver)}
                                <button
                                  onClick={() => {
                                    void handleDeactivate(waiver);
                                  }}
                                  className="text-xs text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                                >
                                  Deactivate
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <EditLeaveDialog leave={editingLeave} onClose={() => setEditingLeave(null)} onSaved={() => fetchData()} />
    </div>
  );
};

export default WaiverManagementPage;
