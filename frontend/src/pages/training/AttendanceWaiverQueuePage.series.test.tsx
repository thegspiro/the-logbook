import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverRequest, AttendanceWaiverSeriesApproval } from '../../types/attendanceWaiver';

const mockList = vi.fn();
const mockApproveSeries = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    approveSeries: (...args: unknown[]) => mockApproveSeries(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import AttendanceWaiverQueuePage from './AttendanceWaiverQueuePage';

const request = (id: string, over: Partial<AttendanceWaiverRequest> = {}): AttendanceWaiverRequest => ({
  id,
  workflow: 'training_session',
  user_id: 'user-sam',
  member_name: 'Sam Member',
  event_id: `evt-${id}`,
  series_batch_id: null,
  event_title: 'Company Drill',
  event_start: '2026-11-20T23:00:00Z',
  session_date: '2026-11-20',
  status: 'pending',
  category: null,
  reason: null,
  submitted_at: '2026-11-11T15:00:00Z',
  decided_at: null,
  decided_by: null,
  decided_by_name: null,
  chief_override: false,
  info_requested_at: null,
  reconfirm_requested_at: null,
  can_respond: false,
  can_confirm: false,
  can_request_info: false,
  can_withdraw: false,
  can_decide: true,
  can_override: false,
  actions: [],
  ...over,
});

const page = (items: AttendanceWaiverRequest[]) => ({ items, total: items.length, skip: 0, limit: 50 });

// Listed newest first, as the server sends them: the group reads in date order.
const SERIES = [
  request('s2', { series_batch_id: 'batch-1', session_date: '2026-11-27' }),
  request('alone', { member_name: 'Alex Other', user_id: 'user-alex' }),
  request('s1', { series_batch_id: 'batch-1', session_date: '2026-11-20' }),
];

describe('AttendanceWaiverQueuePage — a series submission', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockApproveSeries.mockReset();
    mockList.mockImplementation((params: { state?: string }) =>
      Promise.resolve(params.state === 'pending' ? page(SERIES) : page([]))
    );
    mockApproveSeries.mockResolvedValue({ approved: [], left_pending: [] } satisfies AttendanceWaiverSeriesApproval);
  });

  it("shows a series' waiting requests together, earliest first, and a lone request on its own", async () => {
    renderWithRouter(<AttendanceWaiverQueuePage />);

    const group = await screen.findByRole('list', { name: 'Sam Member · Company Drill series · 2 sessions' });
    const links = within(group).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/attendance-waivers/s1',
      '/attendance-waivers/s2',
    ]);
    expect(within(group).queryByRole('link', { name: /Alex Other/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Alex Other/ })).toHaveAttribute('href', '/attendance-waivers/alone');
    // Only a series offers approving several at once.
    expect(screen.getAllByRole('button', { name: /Approve all/ })).toHaveLength(1);
  });

  it('shows a series with one request left waiting as that request', async () => {
    mockList.mockImplementation((params: { state?: string }) =>
      Promise.resolve(params.state === 'pending' ? page([request('s1', { series_batch_id: 'batch-1' })]) : page([]))
    );
    renderWithRouter(<AttendanceWaiverQueuePage />);

    expect(await screen.findByRole('link', { name: /Sam Member/ })).toHaveAttribute('href', '/attendance-waivers/s1');
    expect(screen.queryByRole('button', { name: /Approve all/ })).not.toBeInTheDocument();
  });

  it('approves the series after confirming, reports what stayed pending, and reloads', async () => {
    mockApproveSeries.mockResolvedValue({
      approved: [request('s1', { status: 'approved' })],
      left_pending: [
        {
          request: request('s2', { series_batch_id: 'batch-1' }),
          reason:
            "Approving this would exceed the department's cap: the member has already had 1 of 1 waivers approved in 2026.",
        },
      ],
    } satisfies AttendanceWaiverSeriesApproval);
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Approve all/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Approve all 2 requests?');
    expect(dialog).toHaveTextContent('Sam Member is told once');
    // A series can run past the loaded page; only what is listed is approved.
    expect(dialog).toHaveTextContent('Only the 2 requests listed here are approved');
    await user.click(within(dialog).getByRole('button', { name: 'Approve all' }));

    // Only the requests the decider saw, in the order shown.
    expect(mockApproveSeries).toHaveBeenCalledWith('batch-1', ['s1', 's2']);
    const waiting = screen.getByRole('region', { name: /Waiting for a decision/ });
    const notice = await within(waiting).findByRole('status');
    expect(notice).toHaveTextContent('1 request is still waiting');
    expect(notice).toHaveTextContent("exceed the department's cap");
    // The list is read again, so it shows what the server now holds.
    expect(mockList.mock.calls.filter(([params]) => (params as { state: string }).state === 'pending')).toHaveLength(2);
  });

  it('does nothing when the decider goes back', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Approve all/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Go back' }));

    expect(mockApproveSeries).not.toHaveBeenCalled();
  });

  it('says why when the server refuses, and reloads the list', async () => {
    mockApproveSeries.mockRejectedValue(new Error('Nothing in this series is waiting for a decision.'));
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Approve all/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve all' }));

    expect(await screen.findByText('Nothing in this series is waiting for a decision.')).toBeInTheDocument();
    expect(mockList.mock.calls.filter(([params]) => (params as { state: string }).state === 'pending')).toHaveLength(2);
  });
});
