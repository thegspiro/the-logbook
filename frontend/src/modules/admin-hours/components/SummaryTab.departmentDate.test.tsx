/**
 * App review B15 pass 8: the Summary tab's presets took "today" from the
 * browser's calendar, not the department's. An officer whose device sat in
 * another timezone got "This calendar year" starting on the wrong year around
 * New Year, and the last 30 days off by one. My Admin Hours already reads the
 * department's date; this tab now does the same.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOfReportingDayUTC, startOfReportingDayUTC } from '../utils/reportingRange';
import SummaryTab from './SummaryTab';

// UTC+14: on the instant below it is already 1 January 2027 at the station,
// while UTC and every American timezone still read 31 December 2026.
const DEPARTMENT_TZ = 'Pacific/Kiritimati';

const fetchSummary = vi.fn();

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: (selector: (state: unknown) => unknown) =>
    selector({ summary: null, summaryLoadFailed: false, fetchSummary }),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => DEPARTMENT_TZ }));

beforeEach(() => {
  fetchSummary.mockReset();
  fetchSummary.mockResolvedValue(undefined);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SummaryTab presets use the department's date", () => {
  it('starts this calendar year on the department’s 1 January', async () => {
    render(<SummaryTab />);

    fireEvent.change(screen.getByLabelText('Reporting period'), { target: { value: 'year' } });

    await waitFor(() =>
      expect(fetchSummary).toHaveBeenLastCalledWith({
        startDate: startOfReportingDayUTC('2027-01-01', DEPARTMENT_TZ),
        endDate: endOfReportingDayUTC('2027-01-01', DEPARTMENT_TZ),
      })
    );
  });

  it('counts the last 30 days back from the department’s today', async () => {
    render(<SummaryTab />);

    fireEvent.change(screen.getByLabelText('Reporting period'), { target: { value: '30-days' } });

    await waitFor(() =>
      expect(fetchSummary).toHaveBeenLastCalledWith({
        startDate: startOfReportingDayUTC('2026-12-03', DEPARTMENT_TZ),
        endDate: endOfReportingDayUTC('2027-01-01', DEPARTMENT_TZ),
      })
    );
  });
});
