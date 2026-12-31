/**
 * Member Roster Report Renderer
 */

import React from 'react';
import type { MemberRosterReport } from '../../types';
import { userStatusLabel } from '../../../../constants/enums';
import { toDisplayString } from '../../../../utils/displayValue';
import { ReportTable } from '../ReportTable';
import { StatCard } from '../StatCard';
import { renderCalendarDate } from '../../utils/reportDates';

interface Props {
  data: MemberRosterReport;
}

export const MemberRosterRenderer: React.FC<Props> = ({ data }) => {
  const columns = [
    {
      key: 'name',
      header: 'Name',
      render: (_: unknown, row: Record<string, unknown>) =>
        `${toDisplayString(row.first_name)} ${toDisplayString(row.last_name)}`.trim(),
    },
    {
      key: 'email',
      header: 'Email',
      // An address has no break opportunity, so without break-all it sets the
      // column's width on its own and pushes the card past a phone screen.
      render: (v: unknown) => <span className="min-w-0 break-all">{v != null ? toDisplayString(v) : '-'}</span>,
    },
    { key: 'rank', header: 'Rank' },
    {
      key: 'status',
      header: 'Status',
      render: (v: unknown) => (v != null ? userStatusLabel(toDisplayString(v)) : '-'),
    },
    { key: 'station', header: 'Station' },
    { key: 'membership_number', header: 'Member #' },
    {
      key: 'roles',
      header: 'Roles',
      render: (v: unknown) => (Array.isArray(v) ? v.join(', ') : v != null ? toDisplayString(v) : '-'),
    },
    { key: 'joined_date', header: 'Joined', render: renderCalendarDate },
  ];

  return (
    <div>
      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard label="Total Members" value={data.total_members} />
        <StatCard label="Active" value={data.active_members} />
        <StatCard label="Not active" value={data.inactive_members} />
      </div>
      <ReportTable
        rows={data.members as unknown as Array<Record<string, unknown>>}
        columns={columns}
        emptyMessage="No member records found."
      />
    </div>
  );
};

/** Flat rows and column definitions for export. */
// eslint-disable-next-line react-refresh/only-export-components
export function getMemberRosterExportData(data: MemberRosterReport) {
  const columns = [
    { key: 'first_name', header: 'First Name' },
    { key: 'last_name', header: 'Last Name' },
    { key: 'email', header: 'Email' },
    { key: 'rank', header: 'Rank' },
    { key: 'status', header: 'Status' },
    { key: 'station', header: 'Station' },
    { key: 'membership_number', header: 'Member #' },
    { key: 'roles', header: 'Roles' },
    { key: 'joined_date', header: 'Joined' },
  ];
  const rows = data.members.map((member) => ({
    ...member,
    status: member.status ? userStatusLabel(member.status) : '',
  }));
  return { rows: rows as unknown as Array<Record<string, unknown>>, columns };
}
