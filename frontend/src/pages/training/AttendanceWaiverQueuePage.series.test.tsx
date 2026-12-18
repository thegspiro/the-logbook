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

describe('AttendanceWaiverQueuePage — a series that runs past the loaded page', () => {
  // Newest first, as the server sends them: a lone request, then the first
  // session of a three-session series, then one more request. The page holds
  // two of the five.
  const FIRST_PAGE = [
    request('alone', { member_name: 'Alex Other', user_id: 'user-alex' }),
    request('s1', { series_batch_id: 'batch-1', session_date: '2026-11-20' }),
  ];
  const WHOLE_SERIES = [
    request('s1', { series_batch_id: 'batch-1', session_date: '2026-11-20' }),
    request('s2', { series_batch_id: 'batch-1', session_date: '2026-11-27' }),
    request('s3', { series_batch_id: 'batch-1', session_date: '2026-12-04' }),
  ];

  beforeEach(() => {
    mockList.mockReset();
    mockApproveSeries.mockReset();
    mockList.mockImplementation((params: { state?: string; series?: string }) => {
      if (params.series === 'batch-1') return Promise.resolve({ ...page(WHOLE_SERIES), limit: 200 });
      if (params.state === 'pending') return Promise.resolve({ ...page(FIRST_PAGE), total: 5 });
      return Promise.resolve(page([]));
    });
    mockApproveSeries.mockResolvedValue({ approved: [], left_pending: [] } satisfies AttendanceWaiverSeriesApproval);
  });

  it('offers to load the rest of the series, then approves every session in it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    // One request of the series is loaded, but more of it are waiting further
    // down, so it is shown as a series rather than as a lone request.
    const group = await screen.findByRole('list', { name: /Sam Member · Company Drill series/ });
    expect(within(group).getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText(/More sessions of this series are further down the queue/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Show all sessions/ }));

    expect(mockList).toHaveBeenCalledWith({ state: 'pending', series: 'batch-1', skip: 0, limit: 200 });
    const whole = await screen.findByRole('list', { name: 'Sam Member · Company Drill series · 3 sessions' });
    expect(
      within(whole)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
    ).toEqual(['/attendance-waivers/s1', '/attendance-waivers/s2', '/attendance-waivers/s3']);
    expect(screen.queryByRole('button', { name: /Show all sessions/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/further down the queue/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Approve all/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve all' }));
    expect(mockApproveSeries).toHaveBeenCalledWith('batch-1', ['s1', 's2', 's3']);
  });

  it('carries on paging after the loaded series', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Show all sessions/ }));
    await screen.findByRole('list', { name: 'Sam Member · Company Drill series · 3 sessions' });
    await user.click(screen.getByRole('button', { name: 'Show more waiting requests' }));

    // The series is contiguous in the queue's order, so the next page starts
    // after every request now shown.
    expect(mockList).toHaveBeenLastCalledWith({ state: 'pending', skip: 4, limit: 50 });
  });

  it('holds the waiting list still while the rest of a series loads', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockList.mockImplementation((params: { state?: string; series?: string }) => {
      if (params.series) return new Promise((resolve) => (finish = resolve));
      if (params.state === 'pending') return Promise.resolve({ ...page(FIRST_PAGE), total: 5 });
      return Promise.resolve(page([]));
    });
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Show all sessions/ }));

    // Paging or approving now would act on a list about to be replaced.
    expect(screen.getByRole('button', { name: 'Show more waiting requests' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Approve all/ })).toBeDisabled();
    finish({ ...page(WHOLE_SERIES), limit: 200 });
    await screen.findByRole('list', { name: 'Sam Member · Company Drill series · 3 sessions' });
    expect(screen.getByRole('button', { name: 'Show more waiting requests' })).toBeEnabled();
  });

  it('says so when the rest of the series cannot be loaded', async () => {
    mockList.mockImplementation((params: { state?: string; series?: string }) => {
      if (params.series) return Promise.reject(new Error('Network down'));
      if (params.state === 'pending') return Promise.resolve({ ...page(FIRST_PAGE), total: 5 });
      return Promise.resolve(page([]));
    });
    const user = userEvent.setup();
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await user.click(await screen.findByRole('button', { name: /Show all sessions/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
    expect(screen.getByRole('button', { name: /Show all sessions/ })).toBeInTheDocument();
  });

  it('offers nothing to load when the whole queue is on screen', async () => {
    mockList.mockImplementation((params: { state?: string }) =>
      Promise.resolve(params.state === 'pending' ? page(WHOLE_SERIES) : page([]))
    );
    renderWithRouter(<AttendanceWaiverQueuePage />);

    await screen.findByRole('list', { name: 'Sam Member · Company Drill series · 3 sessions' });
    expect(screen.queryByRole('button', { name: /Show all sessions/ })).not.toBeInTheDocument();
  });
});
