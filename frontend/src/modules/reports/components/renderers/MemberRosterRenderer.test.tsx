import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { MemberRosterReport } from '../../types';
import { getMemberRosterExportData, MemberRosterRenderer } from './MemberRosterRenderer';

const report = {
  total_members: 1,
  active_members: 0,
  inactive_members: 1,
  members: [{ first_name: 'Dana', last_name: 'Reyes', status: 'dropped_voluntary', roles: [] }],
} as unknown as MemberRosterReport;

describe('MemberRosterRenderer', () => {
  it('names a status the way the roster does, on screen and in the export', () => {
    render(<MemberRosterRenderer data={report} />);

    expect(screen.getByText('Dropped (voluntary)')).toBeInTheDocument();
    expect(getMemberRosterExportData(report).rows[0]).toMatchObject({ status: 'Dropped (voluntary)' });
  });
});
