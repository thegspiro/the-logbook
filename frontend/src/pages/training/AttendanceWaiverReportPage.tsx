/**
 * Attendance waiver report — every request in a workflow, for its managers.
 *
 * The queue shows what the viewer may decide; this shows what every member
 * asked and what became of it, filtered by session date and status, with a
 * CSV export of the same filters. Training's report sits in the Training
 * Admin hub (`embedded`, training.manage); business meetings' at
 * `/minutes/attendance/waiver-report` (meetings.manage). The server checks the
 * permission too.
 *
 * No reason and no category (owner decision 2026-12-15): either can be
 * medical, and a report travels further than a request. The request page
 * still has them for whoever may decide it.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Download, FileSpreadsheet } from 'lucide-react';
import { EmptyState, Pagination } from '../../components/ux';
import { LoadFailedNotice } from '../../components/training/LoadFailedNotice';
import { SkeletonCard } from '../../components/ux/Skeleton';
import { ATTENDANCE_WAIVER_STATUS_LABELS, AttendanceWaiverStatus } from '../../constants/enums';
import { ATTENDANCE_WAIVER_STATUS_COLORS } from '../../constants/statusColors';
import { useTimezone } from '../../hooks/useTimezone';
import type { AttendanceWaiverReportFilters, AttendanceWaiverReportRow } from '../../types/attendanceWaiver';
import type { PageHeaderProps } from '../../components/layout/SectionPageHeader';
import { formatCalendarDate, formatDateTime, formatTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { saveBlob } from '../../utils/saveBlob';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';

const REPORT_PAGE = 50;

const STATUS_OPTIONS = Object.entries(ATTENDANCE_WAIVER_STATUS_LABELS) as [AttendanceWaiverStatus, string][];

const statusText = (row: AttendanceWaiverReportRow): string => {
  const label = ATTENDANCE_WAIVER_STATUS_LABELS[row.status] ?? row.status;
  // Mirrors status_label in backend/app/services/attendance_waiver_report.py,
  // which the CSV export uses: the override describes an approval, and a voided
  // one keeps the flag after it no longer applies.
  return row.status === AttendanceWaiverStatus.APPROVED && row.chief_override ? `${label} (Chief override)` : label;
};

const ReportRow: React.FC<{ row: AttendanceWaiverReportRow; timezone: string }> = ({ row, timezone }) => (
  <li className="flex flex-wrap items-start gap-3 p-4">
    <div className="min-w-0 flex-1 basis-64">
      <p className="text-theme-text-primary font-medium">{row.member_name ?? 'A former member'}</p>
      <p className="text-theme-text-secondary text-sm">
        {/* The department's calendar date (what the filter matches) and the
            start, so two same-titled sessions on one day stay apart. */}
        {row.event_title} · {formatCalendarDate(row.session_date, { month: 'short', day: 'numeric', year: 'numeric' })}{' '}
        at {formatTime(row.event_start, timezone)}
      </p>
      <p className="text-theme-text-muted text-xs">
        Asked {formatDateTime(row.submitted_at, timezone)}
        {row.decided_at
          ? ` · decided ${formatDateTime(row.decided_at, timezone)}${row.decided_by_name ? ` by ${row.decided_by_name}` : ''}`
          : ''}
      </p>
    </div>
    <span className={`badge border ${ATTENDANCE_WAIVER_STATUS_COLORS[row.status] ?? ''}`}>{statusText(row)}</span>
  </li>
);

interface AttendanceWaiverReportPageProps {
  /** Which workflow's requests; training sessions unless told otherwise. */
  workflow?: AttendanceWaiverWorkflow;
  /** Rendered inside the Training Admin hub, without a page header. */
  embedded?: boolean;
  /** Where the standalone page sits, for its breadcrumbs. */
  crumbs?: Pick<PageHeaderProps, 'breadcrumbLabel' | 'parentCrumbs'>;
}

export const AttendanceWaiverReportPage: React.FC<AttendanceWaiverReportPageProps> = ({
  workflow = TRAINING_WAIVER_WORKFLOW,
  embedded = false,
  crumbs,
}) => {
  const tz = useTimezone();
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [status, setStatus] = useState<AttendanceWaiverStatus | ''>('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AttendanceWaiverReportRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // A slow answer for an older filter must not replace a newer one.
  const latest = useRef(0);

  // Blank inputs are left off the query (Pitfall #1), so "" never reaches
  // the server's date parser.
  const filters: AttendanceWaiverReportFilters = {
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    status: status || undefined,
  };
  const rangeIsBackwards = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const load = useCallback(async () => {
    const request = ++latest.current;
    if (rangeIsBackwards) {
      setRows([]);
      setTotal(0);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await workflow.service.report({
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        status: status || undefined,
        skip: (page - 1) * REPORT_PAGE,
        limit: REPORT_PAGE,
      });
      if (request !== latest.current) return;
      setRows(result.items);
      setTotal(result.total);
    } catch (err: unknown) {
      if (request === latest.current) setError(getErrorMessage(err, 'Could not load the waiver report'));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [workflow, dateFrom, dateTo, status, page, rangeIsBackwards]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeFilter = (apply: () => void) => {
    apply();
    setPage(1);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await workflow.service.exportReport(filters);
      saveBlob(blob, `${workflow.sessionWord}-waiver-requests.csv`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not export the waiver report'));
    } finally {
      setExporting(false);
    }
  };

  const idPrefix = `waiver-report-${workflow.key}`;

  const body = (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div>
          <label htmlFor={`${idPrefix}-from`} className="form-label">
            {workflow.sessionLabel} from
          </label>
          <input
            id={`${idPrefix}-from`}
            type="date"
            className="form-input"
            value={dateFrom}
            onChange={(e) => changeFilter(() => setDateFrom(e.target.value))}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-to`} className="form-label">
            {workflow.sessionLabel} to
          </label>
          <input
            id={`${idPrefix}-to`}
            type="date"
            className="form-input"
            value={dateTo}
            onChange={(e) => changeFilter(() => setDateTo(e.target.value))}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-status`} className="form-label">
            Status
          </label>
          <select
            id={`${idPrefix}-status`}
            className="form-input"
            value={status}
            onChange={(e) => changeFilter(() => setStatus(e.target.value as AttendanceWaiverStatus | ''))}
          >
            <option value="">Any status</option>
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn-secondary ml-auto inline-flex items-center gap-2"
          onClick={() => void handleExport()}
          disabled={exporting || rangeIsBackwards || total === 0}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      {rangeIsBackwards && (
        <p role="alert" className="alert-warning text-sm">
          The start date is after the end date. Choose a start date on or before the end date.
        </p>
      )}

      {error ? (
        <LoadFailedNotice message={error} onRetry={() => void load()} />
      ) : loading && rows.length === 0 ? (
        <SkeletonCard />
      ) : rows.length === 0 && (total === 0 || page === 1) ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No requests match"
          description={`No ${workflow.sessionNoun} waiver requests match these filters.`}
        />
      ) : (
        <>
          {/* A later page keeps the list and its pagination mounted while it
              loads, so the Next button a keyboard user pressed keeps focus. */}
          <p className="text-theme-text-muted text-sm" aria-live="polite">
            {loading
              ? 'Loading…'
              : `${total === 1 ? '1 request' : `${total} requests`}. The reason and category stay on each request.`}
          </p>
          <ul className="card divide-theme-surface-border divide-y aria-busy:opacity-60" aria-busy={loading}>
            {rows.map((row) => (
              <ReportRow key={row.id} row={row} timezone={tz} />
            ))}
          </ul>
          <Pagination currentPage={page} totalItems={total} pageSize={REPORT_PAGE} onPageChange={setPage} />
        </>
      )}
    </div>
  );

  if (embedded) return <div className="py-6">{body}</div>;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <workflow.PageHeader
        {...crumbs}
        icon={FileSpreadsheet}
        title="Waiver request report"
        subtitle={`Every ${workflow.sessionNoun} waiver request and what became of it`}
      />
      <div className="mx-auto mt-6 max-w-4xl">{body}</div>
    </div>
  );
};

export default AttendanceWaiverReportPage;
