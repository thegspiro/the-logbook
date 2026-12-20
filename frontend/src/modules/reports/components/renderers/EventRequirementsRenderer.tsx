/**
 * Event Attendance Requirements Report Renderer
 *
 * One row per member, requirement and period (owner decisions, 2026-12-19):
 * the standing each member's profile shows, with the events whose check-ins
 * counted. Every figure is the server's (CLAUDE.md pitfall 29); the
 * Requirement filter only narrows the rows.
 */

import React, { useId, useMemo, useState } from 'react';
import type { EventRequirementsReport } from '../../types';
import { ReportTable } from '../ReportTable';
import { StatCard } from '../StatCard';
import { toStr } from '../../utils/export';
import { eventRequirementRow } from './eventRequirementsExport';

interface Props {
  data: EventRequirementsReport;
}

const ALL = '';

export const EventRequirementsRenderer: React.FC<Props> = ({ data }) => {
  const filterId = useId();
  const [requirement, setRequirement] = useState(ALL);
  const { summary } = data;

  const requirements = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of data.entries) {
      if (!seen.has(e.requirement_id)) seen.set(e.requirement_id, `${e.requirement_name} (${e.profile_name})`);
    }
    return [...seen.entries()];
  }, [data.entries]);

  const rows = useMemo(
    () =>
      data.entries
        .filter((e) => requirement === ALL || e.requirement_id === requirement)
        .map((e) => ({ ...eventRequirementRow(e), period_start: e.period_start })),
    [data.entries, requirement]
  );

  const columns = [
    { key: 'member_name', header: 'Member' },
    { key: 'requirement_name', header: 'Requirement' },
    {
      // Sorted on the ISO start date, which orders correctly as text; the
      // spelled-out range would put April before January.
      key: 'period_start',
      header: 'Period',
      render: (_v: unknown, row: Record<string, unknown>) => toStr(row.period_text),
    },
    {
      key: 'attended_count',
      header: 'Attended',
      align: 'right' as const,
      render: (v: unknown, row: Record<string, unknown>) => `${Number(v ?? 0)} of ${Number(row.target ?? 0)}`,
    },
    { key: 'status_label', header: 'Status' },
    { key: 'events_text', header: 'Events that counted', sortable: false },
  ];

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Requirements" value={summary.requirements} />
        <StatCard label="Members" value={summary.members} />
        <StatCard label="Met" value={summary.met} />
        <StatCard label="Not Met" value={summary.not_met} />
      </div>

      {requirements.length > 1 && (
        <div className="mb-4">
          <label htmlFor={filterId} className="form-label">
            Requirement
          </label>
          <select
            id={filterId}
            className="form-input w-72 max-w-full"
            value={requirement}
            onChange={(e) => setRequirement(e.target.value)}
          >
            <option value={ALL}>All requirements</option>
            {requirements.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Keyed on the filter so a narrower list starts again at page one. */}
      <ReportTable
        key={requirement}
        rows={rows}
        columns={columns}
        emptyMessage="No event attendance requirements apply to any current member in this period."
      />
    </div>
  );
};
