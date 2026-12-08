/**
 * App review B16 pass 8: the Generate buttons are held only on the card that
 * is generating, so a second report can be asked for while the first is on
 * its way. Whichever answered last was shown, even when it was the earlier
 * request, and the first to answer cleared the second card's spinner.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { generateReport, runNow } = vi.hoisted(() => ({ generateReport: vi.fn(), runNow: vi.fn() }));
vi.mock('../services/api', () => ({
  reportsApiService: {
    generateReport: (...args: unknown[]) => generateReport(...args) as unknown,
    getAvailableReports: vi.fn(),
  },
  savedReportsService: {
    runNow: (...args: unknown[]) => runNow(...args) as unknown,
  },
}));

import { useReportsStore } from './reportsStore';
import type { ReportData, SavedReportConfig } from '../types';

const SAVED: SavedReportConfig = {
  id: 'saved-1',
  name: 'Monthly roster',
  report_type: 'member_roster',
  filters: {},
  is_scheduled: false,
  enforced: false,
  created_by: 'u1',
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
};

function deferred() {
  let resolve: (data: ReportData) => void = () => undefined;
  const promise = new Promise<ReportData>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('reportsStore, two reports asked for at once', () => {
  beforeEach(() => {
    generateReport.mockReset();
    runNow.mockReset();
    useReportsStore.setState({
      generatingReportType: null,
      activeReportData: null,
      activeReportType: null,
      activeReportLabel: null,
      activeReportExport: null,
      error: null,
    });
  });

  it('shows the report asked for last when the earlier one answers after it', async () => {
    const roster = deferred();
    generateReport.mockReturnValueOnce(roster.promise);
    generateReport.mockResolvedValueOnce({ report_type: 'training_summary' });

    const first = useReportsStore.getState().generateReport({ report_type: 'member_roster' });
    await useReportsStore.getState().generateReport({ report_type: 'training_summary' });
    roster.resolve({ report_type: 'member_roster' });
    await first;

    expect(useReportsStore.getState().activeReportType).toBe('training_summary');
    expect(useReportsStore.getState().activeReportData).toEqual({ report_type: 'training_summary' });
  });

  it('keeps the later card generating when the earlier one answers first', async () => {
    const summary = deferred();
    generateReport.mockResolvedValueOnce({ report_type: 'member_roster' });
    generateReport.mockReturnValueOnce(summary.promise);

    const first = useReportsStore.getState().generateReport({ report_type: 'member_roster' });
    const second = useReportsStore.getState().generateReport({ report_type: 'training_summary' });
    await first;

    expect(useReportsStore.getState().generatingReportType).toBe('training_summary');
    summary.resolve({ report_type: 'training_summary' });
    await second;
    expect(useReportsStore.getState().generatingReportType).toBeNull();
    expect(useReportsStore.getState().activeReportType).toBe('training_summary');
  });

  it("does not let an earlier report's failure replace a saved report run after it", async () => {
    const roster = deferred();
    let fail: (err: Error) => void = () => undefined;
    generateReport.mockReturnValueOnce(
      new Promise<ReportData>((_, reject) => {
        fail = reject;
      })
    );
    runNow.mockReturnValueOnce(roster.promise);

    const first = useReportsStore
      .getState()
      .generateReport({ report_type: 'member_roster' })
      .catch(() => undefined);
    const second = useReportsStore.getState().runSavedReport(SAVED);
    fail(new Error('Server error'));
    await first;

    expect(useReportsStore.getState().error).toBeNull();
    expect(useReportsStore.getState().generatingReportType).toBe('member_roster');
    roster.resolve({ report_type: 'member_roster' });
    await second;
    expect(useReportsStore.getState().activeReportLabel).toBe('Monthly roster');
  });
});
