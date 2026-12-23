import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGenerate = vi.fn();
vi.mock('../services/api', () => ({
  reportsApiService: {
    getAvailableReports: vi.fn().mockResolvedValue({ available_reports: [] }),
    generateReport: (...args: unknown[]) => mockGenerate(...args) as unknown,
    exportReport: vi.fn(),
    getGoogleSheetsExportStatus: vi.fn().mockResolvedValue({ available: false }),
  },
  savedReportsService: {},
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'Pacific/Kiritimati' }));
vi.mock('../../../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (rank: string) => rank }) }));

import { useReportsStore } from '../store/reportsStore';
import type { EventAttendanceReport } from '../types';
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

const openReport = (dates: { start_date?: string; end_date?: string }) =>
  useReportsStore.setState({
    activeReportType: 'event_attendance',
    activeReportLabel: null,
    activeReportData: attendance,
    activeReportExport: { report_type: 'event_attendance', ...dates },
  });

describe('ReportsPage reporting period', () => {
  beforeEach(() => {
    mockGenerate.mockReset();
    mockGenerate.mockResolvedValue(attendance);
    useReportsStore.setState({
      generatingReportType: null,
      activeReportType: null,
      activeReportLabel: null,
      activeReportData: null,
      activeReportExport: null,
      comparisonData: null,
      error: null,
      datePreset: 'custom',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
  });

  it('heads the results with the dates the report was run for, not the picker', async () => {
    openReport({ start_date: '2026-11-01', end_date: '2026-11-30' });
    renderWithRouter(<ReportsPage />);

    expect(await screen.findByText(/^Nov 1, 2026 — Nov 30, 2026$/)).toBeInTheDocument();
    expect(screen.queryByText(/Jan 1, 2026/)).not.toBeInTheDocument();
  });

  it('says when a report was run without a start date', async () => {
    openReport({ end_date: '2026-11-30' });
    renderWithRouter(<ReportsPage />);

    expect(await screen.findByText('Through Nov 30, 2026')).toBeInTheDocument();
  });

  it('refuses a period that ends before it starts', async () => {
    useReportsStore.setState({ startDate: '2026-03-01', endDate: '2026-02-01' });
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    expect(screen.getByText('The end date is before the start date.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Events' }));
    await user.click(screen.getByRole('button', { name: 'Generate Report' }));

    expect(mockGenerate).not.toHaveBeenCalled();
    expect(await screen.findByText(/Correct the reporting period/)).toBeInTheDocument();
  });

  it("works a preset out from the department's date once its time zone is known", () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T12:00:00Z') });
    try {
      useReportsStore.setState({ datePreset: 'this-year', startDate: '2026-01-01', endDate: '2026-12-31' });
      renderWithRouter(<ReportsPage />);
      // Kiritimati is UTC+14: New Year's Day has begun there.
      expect(screen.getByLabelText('Reporting period start date')).toHaveValue('2027-01-01');
    } finally {
      vi.useRealTimers();
    }
  });
});
