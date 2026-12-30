/**
 * Training Waivers Tab
 *
 * Shown within the Training Admin Hub (Dashboard > Training Waivers).
 * Displays all training waivers (past, present, and future) for the
 * training officer to review. Includes filtering by status and member.
 *
 * This is the training officer's dedicated view - the unified waiver
 * management page (which covers meetings/shifts too) lives in the
 * Members module at /members/admin/waivers.
 */

import React, { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router';
import { memberStatusService, userService } from '../services/api';
import type { TrainingWaiverResponse, LeaveOfAbsenceResponse } from '../services/api';
import type { User } from '../types/user';
import { formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { getWaiverStatusBadge } from '../utils/waiverStatus';
import type { WaiverDates, WaiverStatusBadge } from '../utils/waiverStatus';
import { StatGrid } from '@/components/ux/StatGrid';
import { FORMER_MEMBER_LABEL } from '../utils/memberName';

type StatusFilter = 'all' | 'active' | 'future' | 'expired' | 'inactive';

/**
 * Which badge each status filter keeps. The filters and the counts above them
 * read the same badge the row shows (``getWaiverStatusBadge``, shared with the
 * member profile and the Waivers screen), so a row can never be counted under
 * one status and badged with another.
 */
const FILTER_LABELS: Record<Exclude<StatusFilter, 'all'>, ReadonlyArray<WaiverStatusBadge['label']>> = {
  active: ['Active', 'Permanent'],
  future: ['Future'],
  expired: ['Expired'],
  inactive: ['Inactive'],
};

const hasStatus = (waiver: WaiverDates, today: string, filter: Exclude<StatusFilter, 'all'>): boolean =>
  FILTER_LABELS[filter].includes(getWaiverStatusBadge(waiver, today).label);

const WAIVER_TYPE_LABELS: Record<string, string> = {
  leave_of_absence: 'Leave of Absence',
  medical: 'Medical',
  military: 'Military',
  personal: 'Personal',
  administrative: 'Administrative',
  new_member: 'New Member',
  other: 'Other',
};

interface UnifiedTrainingWaiver {
  id: string;
  user_id: string;
  member_name: string;
  member_rank: string;
  waiver_type: string;
  reason: string | null;
  start_date: string;
  end_date: string | null;
  requirement_ids: string[] | null;
  granted_by_name: string;
  active: boolean;
  source: 'standalone' | 'leave_linked';
  leave_id?: string | undefined;
}

const TrainingWaiversTab: React.FC = () => {
  const tz = useTimezone();
  const [trainingWaivers, setTrainingWaivers] = useState<TrainingWaiverResponse[]>([]);
  const [leaves, setLeaves] = useState<LeaveOfAbsenceResponse[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    void fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [waiversData, leavesData, membersData] = await Promise.all([
        memberStatusService.listTrainingWaivers({ active_only: false }),
        memberStatusService.listLeavesOfAbsence({ active_only: false }),
        userService.getUsers(),
      ]);
      setTrainingWaivers(waiversData);
      setLeaves(leavesData);
      setMembers(membersData);
    } catch {
      setError('Failed to load training waivers');
    } finally {
      setLoading(false);
    }
  };

  const membersById = useMemo(() => {
    const map: Record<string, User> = {};
    members.forEach((m) => {
      map[m.id] = m;
    });
    return map;
  }, [members]);

  // Build unified list: all training waivers + leave-linked ones with context
  const waiverList: UnifiedTrainingWaiver[] = useMemo(() => {
    const linkedWaiverToLeave: Record<string, LeaveOfAbsenceResponse> = {};
    for (const leave of leaves) {
      if (leave.linked_training_waiver_id) {
        linkedWaiverToLeave[leave.linked_training_waiver_id] = leave;
      }
    }

    return trainingWaivers
      .map((w) => {
        const member = membersById[w.user_id];
        const linkedLeave = linkedWaiverToLeave[w.id];
        const grantedByMember = w.granted_by ? membersById[w.granted_by] : null;

        return {
          id: w.id,
          user_id: w.user_id,
          member_name: member?.full_name || member?.username || FORMER_MEMBER_LABEL,
          member_rank: member?.rank || '',
          waiver_type: w.waiver_type,
          reason: w.reason,
          start_date: w.start_date,
          end_date: w.end_date,
          requirement_ids: w.requirement_ids,
          granted_by_name: grantedByMember?.full_name || grantedByMember?.username || '',
          active: w.active,
          source: linkedLeave ? ('leave_linked' as const) : ('standalone' as const),
          leave_id: linkedLeave?.id,
        };
      })
      .sort((a, b) => b.start_date.localeCompare(a.start_date));
  }, [trainingWaivers, leaves, membersById]);

  // Apply filters
  const filteredWaivers = useMemo(() => {
    const today = getTodayLocalDate(tz);
    let result = waiverList;

    if (statusFilter !== 'all') {
      result = result.filter((w) => hasStatus(w, today, statusFilter));
    }

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (w) =>
          w.member_name.toLowerCase().includes(q) ||
          w.member_rank.toLowerCase().includes(q) ||
          (w.reason || '').toLowerCase().includes(q)
      );
    }

    return result;
  }, [waiverList, statusFilter, searchQuery, tz]);

  // Summary stats
  const stats = useMemo(() => {
    const today = getTodayLocalDate(tz);
    const count = (filter: Exclude<StatusFilter, 'all'>) =>
      waiverList.filter((w) => hasStatus(w, today, filter)).length;
    return { active: count('active'), future: count('future'), expired: count('expired'), total: waiverList.length };
  }, [waiverList, tz]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-theme-text-muted">Loading training waivers...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-400"
      >
        {error}
      </div>
    );
  }

  return (
    <div className="py-6">
      {/* Summary Cards */}
      <StatGrid columns={4} gap={4} className="mb-6">
        <div className="card p-4">
          <p className="text-theme-text-muted text-xs tracking-wider uppercase">Active</p>
          <p className="text-2xl font-bold text-green-700 dark:text-green-400">{stats.active}</p>
        </div>
        <div className="card p-4">
          <p className="text-theme-text-muted text-xs tracking-wider uppercase">Future</p>
          <p className="text-2xl font-bold text-blue-700 dark:text-blue-400">{stats.future}</p>
        </div>
        <div className="card p-4">
          <p className="text-theme-text-muted text-xs tracking-wider uppercase">Expired</p>
          <p className="text-2xl font-bold text-yellow-700 dark:text-yellow-400">{stats.expired}</p>
        </div>
        <div className="card p-4">
          <p className="text-theme-text-muted text-xs tracking-wider uppercase">Total</p>
          <p className="text-theme-text-primary text-2xl font-bold">{stats.total}</p>
        </div>
      </StatGrid>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap gap-3">
        {/* Five segments are wider than a 320px phone; the strip scrolls rather
            than clipping "Inactive" off its end. */}
        <div
          className="border-theme-surface-border hscroll flex max-w-full rounded-lg border"
          role="group"
          aria-label="Waiver status"
          data-mobile-scroll-region
        >
          {(['all', 'active', 'future', 'expired', 'inactive'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStatusFilter(f)}
              aria-pressed={statusFilter === f}
              className={`touch-target-phone px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === f
                  ? 'bg-red-800 text-white'
                  : 'bg-theme-surface text-theme-text-muted hover:text-theme-text-primary'
              }`}
            >
              {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search by name, rank, or reason..."
          placeholder="Search by name, rank, or reason..."
          className="form-input px-3 py-1.5 text-sm sm:w-72"
        />
        <div className="text-theme-text-muted ml-auto self-center text-xs">
          {filteredWaivers.length} waiver{filteredWaivers.length !== 1 ? 's' : ''}
        </div>
      </div>

      {/* Waiver Table */}
      {filteredWaivers.length === 0 ? (
        <div className="card px-4 py-12 text-center">
          <p className="text-theme-text-muted">No training waivers match the current filter.</p>
        </div>
      ) : (
        <div className="rwd-table-container card overflow-hidden overflow-x-auto">
          <table className="rwd-table rwd-table-xwide divide-theme-surface-border min-w-full divide-y">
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
                  Period
                </th>
                <th
                  scope="col"
                  className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                >
                  Scope
                </th>
                <th
                  scope="col"
                  className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                >
                  Reason
                </th>
                <th
                  scope="col"
                  className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                >
                  Source
                </th>
              </tr>
            </thead>
            <tbody className="divide-theme-surface-border divide-y">
              {filteredWaivers.map((waiver) => {
                const badge = getWaiverStatusBadge(waiver, getTodayLocalDate(tz));
                return (
                  <tr key={waiver.id} className="hover:bg-theme-surface-hover">
                    <td data-label="Member" className="px-4 py-3">
                      <div className="min-w-0">
                        <Link
                          to={`/members/${waiver.user_id}`}
                          className="text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                        >
                          {waiver.member_name}
                        </Link>
                        {waiver.member_rank && <p className="text-theme-text-muted text-xs">{waiver.member_rank}</p>}
                      </div>
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <span className={`rounded-full px-2 py-1 text-xs font-medium ${badge.color}`}>{badge.label}</span>
                    </td>
                    <td data-label="Type" className="text-theme-text-secondary px-4 py-3 text-sm">
                      {WAIVER_TYPE_LABELS[waiver.waiver_type] || waiver.waiver_type}
                    </td>
                    <td data-label="Period" className="text-theme-text-secondary px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <span>{formatDate(waiver.start_date, tz)}</span>
                        <span className="text-theme-text-muted mx-1">to</span>
                        <span>{waiver.end_date ? formatDate(waiver.end_date, tz) : 'Permanent'}</span>
                      </div>
                    </td>
                    <td data-label="Scope" className="text-theme-text-muted px-4 py-3 text-sm">
                      {waiver.requirement_ids
                        ? `${waiver.requirement_ids.length} requirement${waiver.requirement_ids.length !== 1 ? 's' : ''}`
                        : 'All requirements'}
                    </td>
                    <td data-label="Reason" className="text-theme-text-muted px-4 py-3 text-sm">
                      <div className="line-clamp-2 max-w-xs break-words" title={waiver.reason || undefined}>
                        {waiver.reason || '-'}
                      </div>
                    </td>
                    <td data-label="Source" className="px-4 py-3">
                      <span
                        className={`rounded px-2 py-0.5 text-xs ${
                          waiver.source === 'leave_linked'
                            ? 'bg-purple-500/20 text-purple-700 dark:text-purple-400'
                            : 'bg-theme-surface-hover text-theme-text-secondary'
                        }`}
                      >
                        {waiver.source === 'leave_linked' ? 'Auto (LOA)' : 'Manual'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Link to full waiver management */}
      <div className="mt-4 text-center">
        <Link
          to="/members/admin/waivers"
          className="inline-flex min-h-11 items-center text-sm text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        >
          Open the full Waivers page (includes meetings & shifts)
        </Link>
      </div>
    </div>
  );
};

export default TrainingWaiversTab;
