import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverReportRow } from '../../types/attendanceWaiver';

const mockTrainingReport = vi.fn();
const mockTrainingExport = vi.fn();
const mockMeetingReport = vi.fn();
const mockMeetingExport = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    report: (...args: unknown[]) => mockTrainingReport(...args) as unknown,
    exportReport: (...args: unknown[]) => mockTrainingExport(...args) as unknown,
  },
  meetingWaiverService: {
    report: (...args: unknown[]) => mockMeetingReport(...args) as unknown,
    exportReport: (...args: unknown[]) => mockMeetingExport(...args) as unknown,
  },
}));
const mockSaveBlob = vi.fn();
vi.mock('../../utils/saveBlob', () => ({ saveBlob: (...args: unknown[]) => mockSaveBlob(...args) as unknown }));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import AttendanceWaiverReportPage from './AttendanceWaiverReportPage';
import { MEETING_WAIVER_WORKFLOW } from '../../utils/attendanceWaiverWorkflows';

const row = (id: string, over: Partial<AttendanceWaiverReportRow> = {}): AttendanceWaiverReportRow => ({
  id,
  user_id: `user-${id}`,
  member_name: `Member ${id}`,
  event_title: 'Ladder Drill',
  event_start: '2026-11-20T23:00:00Z',
  session_date: '2026-11-20',
  status: 'pending',
  chief_override: false,
  submitted_at: '2026-11-11T15:00:00Z',
  decided_at: null,
  decided_by_name: null,
  ...over,
});

const page = (items: AttendanceWaiverReportRow[], total = items.length) => ({ items, total, skip: 0, limit: 50 });

describe('AttendanceWaiverReportPage', () => {
  beforeEach(() => {
    mockTrainingReport.mockReset();
    mockTrainingExport.mockReset();
    mockMeetingReport.mockReset();
    mockMeetingExport.mockReset();
    mockSaveBlob.mockReset();
    mockTrainingReport.mockResolvedValue(page([]));
    mockMeetingReport.mockResolvedValue(page([]));
  });

  it('lists every request with its outcome and who decided it', async () => {
    mockTrainingReport.mockResolvedValue(
      page([
        row('a', {
          status: 'approved',
          chief_override: true,
          decided_at: '2026-11-12T16:00:00Z',
          decided_by_name: 'Chief Ortiz',
        }),
        row('b'),
      ])
    );
    renderWithRouter(<AttendanceWaiverReportPage embedded />);

    expect(await screen.findByText('Member a')).toBeInTheDocument();
    expect(screen.getByText('Approved (Chief override)')).toBeInTheDocument();
    expect(screen.getByText(/by Chief Ortiz/)).toBeInTheDocument();
    expect(screen.getByText('Pending', { selector: 'span.badge' })).toBeInTheDocument();
    expect(screen.getByText(/^2 requests\./)).toBeInTheDocument();
    // Blank filters are left off the query, never sent as "".
    expect(mockTrainingReport).toHaveBeenCalledWith({
      date_from: undefined,
      date_to: undefined,
      status: undefined,
      skip: 0,
      limit: 50,
    });
  });

  it('reads the report again for a new status and dates', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverReportPage embedded />);
    await screen.findByText('No requests match');

    await user.selectOptions(screen.getByLabelText('Status'), 'denied');
    fireEvent.change(screen.getByLabelText('Session from'), { target: { value: '2026-11-01' } });

    expect(mockTrainingReport).toHaveBeenLastCalledWith({
      date_from: '2026-11-01',
      date_to: undefined,
      status: 'denied',
      skip: 0,
      limit: 50,
    });
  });

  it('does not ask for a range that ends before it starts, and says why', async () => {
    renderWithRouter(<AttendanceWaiverReportPage embedded />);
    await screen.findByText('No requests match');
    mockTrainingReport.mockClear();

    fireEvent.change(screen.getByLabelText('Session from'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Session to'), { target: { value: '2026-11-01' } });

    expect(await screen.findByRole('alert')).toHaveTextContent('The start date is after the end date');
    expect(mockTrainingReport).toHaveBeenCalledTimes(1);
    expect(mockTrainingReport).toHaveBeenCalledWith(expect.objectContaining({ date_from: '2026-12-01' }));
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  });

  it('exports the filtered report as a CSV file', async () => {
    const user = userEvent.setup();
    const blob = new Blob(['Member,Session\n']);
    mockTrainingReport.mockResolvedValue(page([row('a')]));
    mockTrainingExport.mockResolvedValue(blob);
    renderWithRouter(<AttendanceWaiverReportPage embedded />);
    await screen.findByText('Member a');

    await user.selectOptions(screen.getByLabelText('Status'), 'pending');
    await screen.findByText('Member a');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(mockTrainingExport).toHaveBeenCalledWith({ date_from: undefined, date_to: undefined, status: 'pending' });
    expect(mockSaveBlob).toHaveBeenCalledWith(blob, 'session-waiver-requests.csv');
  });

  it('serves the meeting workflow from the meeting API', async () => {
    const user = userEvent.setup();
    mockMeetingReport.mockResolvedValue(page([row('m', { event_title: 'Monthly Business Meeting' })]));
    mockMeetingExport.mockResolvedValue(new Blob(['x']));
    renderWithRouter(<AttendanceWaiverReportPage workflow={MEETING_WAIVER_WORKFLOW} />);

    expect(await screen.findByText(/Monthly Business Meeting/)).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting from')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(mockSaveBlob).toHaveBeenCalledWith(expect.any(Blob), 'meeting-waiver-requests.csv');
    expect(mockTrainingReport).not.toHaveBeenCalled();
  });
});
