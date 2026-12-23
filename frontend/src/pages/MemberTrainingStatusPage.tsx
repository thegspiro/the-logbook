/**
 * Member Training Status — month-at-a-glance roster (Records → Monthly Status).
 *
 * For a selected period (a month, or a custom date range) shows every active
 * member's training activity in that window (completions, hours, last activity)
 * alongside their current compliance standing, so a training officer can see
 * how everyone is doing at a glance.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Users } from 'lucide-react';
import toast from 'react-hot-toast';

import { trainingService } from '../services/trainingServices';
import type { MemberComplianceStatusColor, MemberPeriodStatusRow } from '../types/training';
import { useTimezone } from '../hooks/useTimezone';
import { formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { formatHours, roundHoursToQuarter, sumHoursToQuarter } from '../utils/hoursFormatting';
import { escapeCsvCell } from '../utils/csv';
import { SkeletonCard } from '../components/ux/Skeleton';
import { EmptyState } from '../components/ux/EmptyState';
import { CardSortControl } from '../components/ux/CardSortControl';
import { SortableHeader, type SortDirection } from '../components/ux/SortableHeader';
import { expectArray } from '../utils/asArray';
import { StatGrid } from '@/components/ux/StatGrid';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDayOfMonth = (y: number, m: number) => new Date(y, m, 0).getDate();

type Mode = 'month' | 'range';

const STATUS_META: Record<MemberComplianceStatusColor, { label: string; cls: string }> = {
  green: {
    label: 'Compliant',
    cls: 'bg-green-500/15 text-green-800 dark:text-green-400 border-green-500/30',
  },
  yellow: {
    label: 'At Risk',
    cls: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-400 border-yellow-500/30',
  },
  red: {
    label: 'Behind',
    cls: 'bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30',
  },
  exempt: {
    label: 'Exempt',
    cls: 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border',
  },
  // No requirement grades the member: nothing to pass or fail.
  not_applicable: {
    label: 'Not applicable',
    cls: 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border',
  },
};

const MemberTrainingStatusPage: React.FC = () => {
  const tz = useTimezone();

  // Default to the current month.
  const todayIso = getTodayLocalDate(tz);
  const [ty, tmRaw] = todayIso.split('-');
  const initialYear = Number(ty) || new Date().getFullYear();
  const initialMonth = Number(tmRaw) || 1; // 1-based

  const [mode, setMode] = useState<Mode>('month');
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth); // 1-based
  const [rangeStart, setRangeStart] = useState(isoDate(initialYear, initialMonth, 1));
  const [rangeEnd, setRangeEnd] = useState(
    isoDate(initialYear, initialMonth, lastDayOfMonth(initialYear, initialMonth))
  );

  const [rows, setRows] = useState<MemberPeriodStatusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // The period `rows` were loaded for. The export names its file after this,
  // not after the period selected, so the file and its contents always agree.
  const [rowsPeriod, setRowsPeriod] = useState<{ start: string; end: string } | null>(null);
  const loadSeq = useRef(0);
  const [sortField, setSortField] = useState<string | null>('member_name');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const { startDate, endDate } = useMemo(() => {
    if (mode === 'month') {
      return {
        startDate: isoDate(year, month, 1),
        endDate: isoDate(year, month, lastDayOfMonth(year, month)),
      };
    }
    return { startDate: rangeStart, endDate: rangeEnd };
  }, [mode, year, month, rangeStart, rangeEnd]);

  const load = useCallback(async () => {
    // Stepping through months fires a load per step, answered in any order.
    // Only the latest may write the roster, or the screen shows one month's
    // rows under another month's heading.
    const seq = ++loadSeq.current;
    // A custom range with a box emptied is one the officer is still choosing.
    if (!startDate || !endDate) {
      setRows([]);
      setRowsPeriod(null);
      setLoading(false);
      setLoadFailed(false);
      return;
    }
    if (endDate < startDate) {
      setRows([]);
      setRowsPeriod(null);
      setLoading(false);
      // No load is attempted, so an earlier load's failure notice no longer
      // describes the screen.
      setLoadFailed(false);
      toast.error('End date must be on or after the start date');
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    try {
      const data = await trainingService.getMemberPeriodStatus(startDate, endDate);
      // Verified, not substituted: an empty roster here reads as "no member
      // trained this period", so a body that is not this shape (a captive
      // portal's HTML page) takes the load-failure path instead.
      const members = expectArray(data?.members, 'member training status');
      if (seq !== loadSeq.current) return;
      setRows(members);
      setRowsPeriod({ start: startDate, end: endDate });
    } catch {
      if (seq !== loadSeq.current) return;
      // Cleared, not kept: the last period's rows under this period's heading
      // — and in an export named after it — would be a wrong answer.
      setRows([]);
      setRowsPeriod(null);
      setLoadFailed(true);
      toast.error('Failed to load member training status');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    setMonth(m);
    setYear(y);
  };

  const handleSort = (field: string, direction: SortDirection) => {
    setSortField(direction ? field : null);
    setSortDir(direction);
  };

  const sortedRows = useMemo(() => {
    if (!sortField || !sortDir) return rows;
    const dir = sortDir === 'asc' ? 1 : -1;
    const statusRank: Record<string, number> = { red: 0, yellow: 1, green: 2, not_applicable: 3, exempt: 4 };
    return [...rows].sort((a, b) => {
      let av: number | string;
      let bv: number | string;
      switch (sortField) {
        case 'trainings_completed':
          av = a.trainings_completed;
          bv = b.trainings_completed;
          break;
        case 'hours_completed':
          av = a.hours_completed;
          bv = b.hours_completed;
          break;
        case 'last_activity':
          av = a.last_activity ?? '';
          bv = b.last_activity ?? '';
          break;
        case 'compliance_status':
          av = statusRank[a.compliance_status] ?? 9;
          bv = statusRank[b.compliance_status] ?? 9;
          break;
        default:
          av = a.member_name.toLowerCase();
          bv = b.member_name.toLowerCase();
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }, [rows, sortField, sortDir]);

  const summary = useMemo(() => {
    const totalHours = sumHoursToQuarter(rows.map((r) => r.hours_completed));
    const activeMembers = rows.filter((r) => r.trainings_completed > 0).length;
    const behind = rows.filter((r) => r.compliance_status === 'red').length;
    return { totalHours, activeMembers, behind, totalMembers: rows.length };
  }, [rows]);

  const exportCsv = () => {
    if (!rowsPeriod) return;
    const header = [
      'Member',
      'Trainings Completed',
      'Hours',
      'Last Activity',
      'Compliance Status',
      'Requirements Met',
      'Requirements Total',
    ];
    const lines = sortedRows.map((r) =>
      [
        escapeCsvCell(r.member_name),
        r.trainings_completed,
        // As the table prints it; formatHours would add thousands separators.
        roundHoursToQuarter(r.hours_completed),
        r.last_activity ? formatDate(r.last_activity, tz) : '',
        STATUS_META[r.compliance_status].label,
        r.requirements_met,
        r.requirements_total,
      ].join(',')
    );
    const csv = [header.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `training-status_${rowsPeriod.start}_to_${rowsPeriod.end}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Controls */}
      <div className="split-row mb-6 gap-3 sm:items-center">
        <div className="split-row-main flex flex-wrap items-center gap-2">
          <div className="border-theme-surface-border inline-flex overflow-hidden rounded-lg border">
            <button
              type="button"
              aria-pressed={mode === 'month'}
              onClick={() => setMode('month')}
              className={`touch-target-phone px-3 py-1.5 text-sm ${mode === 'month' ? 'bg-red-600/20 text-red-800 dark:text-red-400' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
            >
              Month
            </button>
            <button
              type="button"
              aria-pressed={mode === 'range'}
              onClick={() => setMode('range')}
              className={`touch-target-phone px-3 py-1.5 text-sm ${mode === 'range' ? 'bg-red-600/20 text-red-800 dark:text-red-400' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
            >
              Custom range
            </button>
          </div>

          {mode === 'month' ? (
            <div className="flex items-center gap-2">
              <button onClick={() => shiftMonth(-1)} aria-label="Previous month" className="btn-icon">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <span className="text-theme-text-primary min-w-[9rem] text-center text-sm font-semibold">
                {MONTHS[month - 1]} {year}
              </span>
              <button onClick={() => shiftMonth(1)} aria-label="Next month" className="btn-icon">
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="date"
                value={rangeStart}
                max={rangeEnd || undefined}
                onChange={(e) => setRangeStart(e.target.value)}
                aria-label="Start date"
                className="form-input"
              />
              <span className="text-theme-text-muted">to</span>
              <input
                type="date"
                value={rangeEnd}
                min={rangeStart || undefined}
                onChange={(e) => setRangeEnd(e.target.value)}
                aria-label="End date"
                className="form-input"
              />
            </div>
          )}
        </div>

        <button
          onClick={exportCsv}
          disabled={loading || rows.length === 0 || !rowsPeriod}
          className="split-row-aside btn-primary inline-flex items-center gap-2 disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Summary tiles */}
      <StatGrid columns={4} className="mb-6">
        {[
          { label: 'Members', value: summary.totalMembers },
          { label: 'Trained this period', value: summary.activeMembers },
          { label: 'Hours logged', value: formatHours(summary.totalHours) },
          { label: 'Behind on requirements', value: summary.behind },
        ].map((t) => (
          <div key={t.label} className="card p-4">
            <p className="text-theme-text-primary text-2xl font-bold">{t.value}</p>
            <p className="text-theme-text-muted text-xs">{t.label}</p>
          </div>
        ))}
      </StatGrid>

      {/* Table */}
      {loading ? (
        <SkeletonCard />
      ) : loadFailed ? (
        <LoadFailedNotice message="Failed to load member training status" onRetry={() => void load()} />
      ) : !startDate || !endDate ? (
        <EmptyState icon={Users} title="Choose a start and an end date." />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No members to show"
          description="No active members were found for this period."
        />
      ) : (
        <div className="border-theme-surface-border rwd-table-container overflow-x-auto rounded-lg border">
          <CardSortControl
            options={[
              { field: 'member_name', label: 'Member' },
              { field: 'trainings_completed', label: 'Trainings' },
              { field: 'hours_completed', label: 'Hours' },
              { field: 'last_activity', label: 'Last activity' },
              { field: 'compliance_status', label: 'Status' },
            ]}
            currentSort={sortField}
            currentDirection={sortDir}
            onSort={handleSort}
            tier="wide"
            className="px-4 pt-3"
          />
          <table className="rwd-table rwd-table-wide min-w-full text-sm">
            <thead className="bg-theme-surface-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 text-left">
                  <SortableHeader
                    label="Member"
                    field="member_name"
                    currentSort={sortField}
                    currentDirection={sortDir}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="px-4 py-2 text-left">
                  <SortableHeader
                    label="Trainings"
                    field="trainings_completed"
                    currentSort={sortField}
                    currentDirection={sortDir}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="px-4 py-2 text-left">
                  <SortableHeader
                    label="Hours"
                    field="hours_completed"
                    currentSort={sortField}
                    currentDirection={sortDir}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="px-4 py-2 text-left">
                  <SortableHeader
                    label="Last activity"
                    field="last_activity"
                    currentSort={sortField}
                    currentDirection={sortDir}
                    onSort={handleSort}
                  />
                </th>
                <th scope="col" className="px-4 py-2 text-left">
                  <SortableHeader
                    label="Status"
                    field="compliance_status"
                    currentSort={sortField}
                    currentDirection={sortDir}
                    onSort={handleSort}
                  />
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((r) => {
                const meta = STATUS_META[r.compliance_status];
                return (
                  <tr key={r.user_id} className="border-theme-surface-border border-t">
                    <td className="rwd-table-lead text-theme-text-primary px-4 py-2 font-medium" data-label="Member">
                      {r.member_name}
                    </td>
                    <td className="text-theme-text-secondary px-4 py-2" data-label="Trainings">
                      {r.trainings_completed}
                    </td>
                    <td className="text-theme-text-secondary px-4 py-2" data-label="Hours">
                      {formatHours(r.hours_completed)}
                    </td>
                    <td className="text-theme-text-muted px-4 py-2" data-label="Last activity">
                      {r.last_activity ? formatDate(r.last_activity, tz) : '—'}
                    </td>
                    <td className="px-4 py-2" data-label="Status">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                        {r.compliance_status !== 'not_applicable' && (
                          <span className="text-theme-text-muted text-xs">
                            {r.requirements_met}/{r.requirements_total} met
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default MemberTrainingStatusPage;
