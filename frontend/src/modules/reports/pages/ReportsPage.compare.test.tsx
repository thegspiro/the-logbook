import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockExportReport = vi.fn();
const mockSaveFile = vi.fn();
vi.mock('../services/api', () => ({
  reportsApiService: {
    generateReport: vi.fn(),
    exportReport: (...args: unknown[]) => mockExportReport(...args) as unknown,
    getGoogleSheetsExportStatus: vi.fn().mockResolvedValue({ available: false }),
  },
  savedReportsService: {},
}));
vi.mock('@/utils/fileDownload', () => ({
  saveFile: (...args: unknown[]) => mockSaveFile(...args) as unknown,
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (rank: string) => rank }) }));

import { useReportsStore } from '../store/reportsStore';
import type { EventAttendanceReport, ReportData } from '../types';
import { ReportsPage } from './ReportsPage';

const attendance: EventAttendanceReport = {
  report_type: 'event_attendance',
  generated_at: '2026-12-01T00:00:00Z',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
  total_events: 0,
  average_attendance_rate: 0,
  events: [],
};

// A saved report settles its own dates on the server, and the page's date
// picker knows nothing of them, so Compare reads the period the server reports.
describe('ReportsPage Compare', () => {
  it("compares a saved report's run with the period before the one the server reports", async () => {
    const compare = vi.fn();
    useReportsStore.setState({
      generatingReportType: null,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      activeReportType: 'event_attendance',
      activeReportLabel: 'Monthly attendance',
      activeReportFilters: { period: 'last_month', event_type: 'training' },
      activeReportData: attendance,
      activeReportExport: { saved_report_id: 'saved-1' },
      comparisonData: null,
      comparing: false,
      generateComparisonReport: compare,
    });
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(compare).toHaveBeenCalledWith({
      report_type: 'event_attendance',
      start_date: '2026-10-02',
      end_date: '2026-10-31',
      filters: { event_type: 'training' },
    });
  });

  it('cannot compare a saved run whose period the server leaves open', () => {
    useReportsStore.setState({
      generatingReportType: null,
      activeReportType: 'event_attendance',
      activeReportLabel: 'All attendance',
      activeReportFilters: null,
      activeReportData: { ...attendance, period_start: undefined, period_end: undefined } as unknown as ReportData,
      activeReportExport: { saved_report_id: 'saved-2' },
      comparisonData: null,
    });
    renderWithRouter(<ReportsPage />);

    expect(screen.getByRole('button', { name: 'Compare' })).toBeDisabled();
  });

  it('is offered on a report run from this page', () => {
    useReportsStore.setState({
      generatingReportType: null,
      activeReportType: 'event_attendance',
      activeReportLabel: null,
      activeReportData: attendance,
      activeReportExport: { report_type: 'event_attendance', start_date: '2026-11-01', end_date: '2026-11-30' },
      comparisonData: null,
      generateReport: vi.fn(),
    });
    renderWithRouter(<ReportsPage />);

    expect(screen.getByRole('button', { name: 'Compare' })).toBeInTheDocument();
  });
});
