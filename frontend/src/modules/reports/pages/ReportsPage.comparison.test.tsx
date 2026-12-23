/**
 * App review B16 pass 8: Compare, on a report run from this page.
 *
 * - The previous period was worked out on instants and read back in the
 *   department's zone, so east of UTC it ended on the first day of the period
 *   being compared and started a day late.
 * - A failed comparison set the page's error, which is drawn only while no
 *   report is open: with the report open, Compare did nothing, without a word.
 * - Compare could be pressed again while a comparison was on its way, and one
 *   that answered after the report was closed was drawn beside the next.
 * - A report run with either date left blank has no period to step back
 *   from, and Compare stayed offered and ignored the click without a word.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { generateReport, getAvailableReports } = vi.hoisted(() => ({
  generateReport: vi.fn(),
  getAvailableReports: vi.fn(),
}));
vi.mock('../services/api', () => ({
  reportsApiService: {
    generateReport: (...args: unknown[]) => generateReport(...args) as unknown,
    getAvailableReports: (...args: unknown[]) => getAvailableReports(...args) as unknown,
    exportReport: vi.fn(),
    getGoogleSheetsExportStatus: vi.fn().mockResolvedValue({ available: false }),
  },
  savedReportsService: {},
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'Europe/Berlin' }));
vi.mock('../../../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (rank: string) => rank }) }));

import { useReportsStore } from '../store/reportsStore';
import type { EventAttendanceReport } from '../types';
import { ReportsPage } from './ReportsPage';

const attendance = (period_start: string, period_end: string): EventAttendanceReport => ({
  report_type: 'event_attendance',
  generated_at: '2026-02-01T00:00:00Z',
  period_start,
  period_end,
  total_events: 0,
  average_attendance_rate: 0,
  events: [],
});

function openJanuaryReport() {
  // Discards whatever comparison an earlier test left on its way.
  useReportsStore.getState().clearComparison();
  useReportsStore.setState({
    generatingReportType: null,
    activeReportType: 'event_attendance',
    activeReportLabel: null,
    activeReportData: attendance('2026-01-01', '2026-01-31'),
    activeReportExport: { report_type: 'event_attendance', start_date: '2026-01-01', end_date: '2026-01-31' },
    datePreset: 'custom',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    comparisonData: null,
    comparisonPeriod: null,
    error: null,
  });
}

describe('ReportsPage Compare', () => {
  beforeEach(() => {
    generateReport.mockReset();
    getAvailableReports.mockReset();
    getAvailableReports.mockResolvedValue({ available_reports: [] });
    generateReport.mockResolvedValue(attendance('2025-12-01', '2025-12-31'));
    openJanuaryReport();
  });

  it('compares January with December in a department east of UTC', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    await user.click(screen.getByRole('button', { name: 'Compare' }));

    await waitFor(() => expect(generateReport).toHaveBeenCalledTimes(1));
    expect(generateReport).toHaveBeenCalledWith({
      report_type: 'event_attendance',
      start_date: '2025-12-01',
      end_date: '2025-12-31',
    });
  });

  it('says so in the open report when the comparison fails', async () => {
    generateReport.mockRejectedValue(new Error('Comparison unavailable'));
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    await user.click(screen.getByRole('button', { name: 'Compare' }));

    const report = screen.getByRole('dialog', { name: 'Event Attendance' });
    expect(await within(report).findByRole('alert')).toHaveTextContent('Comparison unavailable');
  });

  it('sends one comparison however often Compare is pressed while it is on its way', async () => {
    generateReport.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    const compare = screen.getByRole('button', { name: 'Compare' });
    await user.click(compare);
    await user.click(compare);

    expect(generateReport).toHaveBeenCalledTimes(1);
  });

  it('does not draw a comparison that answers after its report was closed', async () => {
    let answer: (data: EventAttendanceReport) => void = () => undefined;
    generateReport.mockReturnValue(
      new Promise<EventAttendanceReport>((resolve) => {
        answer = resolve;
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<ReportsPage />);

    await user.click(screen.getByRole('button', { name: 'Compare' }));
    await user.click(screen.getByRole('button', { name: 'Close report' }));
    openJanuaryReport();

    await act(async () => {
      answer(attendance('2025-12-01', '2025-12-31'));
      await Promise.resolve();
    });

    expect(useReportsStore.getState().comparisonData).toBeNull();
    expect(screen.queryByText(/Previous Period/)).not.toBeInTheDocument();
  });

  it('explains, rather than ignores, Compare on a report run without a start date', async () => {
    useReportsStore.setState({
      activeReportData: attendance('', '2026-12-31'),
      activeReportExport: { report_type: 'event_attendance', end_date: '2026-12-31' },
      startDate: '',
      endDate: '2026-12-31',
    });
    renderWithRouter(<ReportsPage />);

    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(compare).toBeDisabled();
    expect(compare).toHaveAccessibleDescription('Compare needs a report run with both a start and an end date.');
    expect(screen.getByText('Compare needs a report run with both a start and an end date.')).toBeVisible();
    expect(generateReport).not.toHaveBeenCalled();
  });
});
