/**
 * Training Progress Report Renderer
 */

import React from 'react';
import type { TrainingProgressReport } from '../../types';
import { toDisplayString } from '../../../../utils/displayValue';
import { ReportTable } from '../ReportTable';
import { StatCard } from '../StatCard';
import { getTrainingStatusLabel } from '../../../../utils/trainingColors';
import { useTimezone } from '../../../../hooks/useTimezone';
import { renderCalendarDate, renderInstantDate } from '../../utils/reportDates';

interface Props {
  data: TrainingProgressReport;
}

export const TrainingProgressRenderer: React.FC<Props> = ({ data }) => {
  const tz = useTimezone();
  const columns = [
    { key: 'member_name', header: 'Member' },
    { key: 'program_name', header: 'Program' },
    {
      key: 'progress_percentage',
      header: 'Progress',
      align: 'center' as const,
      render: (v: unknown) => {
        const pct = Number(v ?? 0);
        const barColor = pct >= 75 ? 'bg-green-500' : pct >= 40 ? 'bg-yellow-500' : 'bg-red-500';
        return (
          <div className="flex items-center gap-2">
            <div className="bg-theme-surface h-2 w-20 rounded-full">
              <div className={`${barColor} h-2 rounded-full`} style={{ width: `${pct}%` }} />
            </div>
            <span className="text-xs">{pct}%</span>
          </div>
        );
      },
    },
    {
      key: 'requirements_completed',
      header: 'Requirements',
      align: 'center' as const,
      render: (_: unknown, row: Record<string, unknown>) =>
        `${row.requirements_completed != null ? toDisplayString(row.requirements_completed) : '0'} / ${row.requirements_total != null ? toDisplayString(row.requirements_total) : '0'}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (v: unknown) => {
        const s = v != null ? toDisplayString(v) : 'unknown';
        const colors: Record<string, string> = {
          active: 'bg-green-500/20 text-green-800 dark:text-green-300',
          completed: 'bg-blue-500/20 text-blue-700 dark:text-blue-300',
          expired: 'bg-red-500/20 text-red-800 dark:text-red-300',
          withdrawn: 'bg-theme-surface-secondary text-theme-text-muted',
        };
        return (
          <span
            className={`rounded-sm px-2 py-0.5 text-xs ${colors[s] ?? 'bg-theme-surface-secondary text-theme-text-muted'}`}
          >
            {getTrainingStatusLabel(s)}
          </span>
        );
      },
    },
    { key: 'enrolled_at', header: 'Enrolled', render: renderInstantDate(tz) },
    { key: 'target_completion', header: 'Target Date', render: renderCalendarDate },
  ];

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Total Enrollments" value={data.total_enrollments} />
        <StatCard label="Avg Progress" value={`${data.average_progress}%`} />
        <StatCard label="Active" value={data.status_summary.active ?? 0} />
        <StatCard label="Completed" value={data.status_summary.completed ?? 0} />
      </div>

      {Object.keys(data.status_summary).length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {Object.entries(data.status_summary).map(([status, count]) => (
            <span key={status} className="bg-theme-surface text-theme-text-secondary rounded-sm px-2 py-1 text-xs">
              {getTrainingStatusLabel(status)}: <span className="text-theme-text-primary font-semibold">{count}</span>
            </span>
          ))}
        </div>
      )}

      <ReportTable
        rows={data.entries as unknown as Array<Record<string, unknown>>}
        columns={columns}
        emptyMessage="No training program enrollments found."
      />
    </div>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export function getTrainingProgressExportData(data: TrainingProgressReport) {
  const columns = [
    { key: 'member_name', header: 'Member' },
    { key: 'program_name', header: 'Program' },
    { key: 'progress_percentage', header: 'Progress %' },
    { key: 'requirements_completed', header: 'Completed Reqs' },
    { key: 'requirements_total', header: 'Total Reqs' },
    { key: 'status', header: 'Status' },
    { key: 'enrolled_at', header: 'Enrolled At' },
    { key: 'target_completion', header: 'Target Date' },
  ];
  return { rows: data.entries as unknown as Array<Record<string, unknown>>, columns };
}
