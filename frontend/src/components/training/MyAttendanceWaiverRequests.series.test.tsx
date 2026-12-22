import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverRequest } from '../../types/attendanceWaiver';

const mockListMine = vi.fn();
const mockWithdrawSeries = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    listMine: (...args: unknown[]) => mockListMine(...args) as unknown,
    withdrawSeries: (...args: unknown[]) => mockWithdrawSeries(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import MyAttendanceWaiverRequests from './MyAttendanceWaiverRequests';

const request = (id: string, over: Partial<AttendanceWaiverRequest> = {}): AttendanceWaiverRequest => ({
  id,
  workflow: 'training_session',
  user_id: 'user-1',
  member_name: 'Pat Doe',
  event_id: `evt-${id}`,
  series_batch_id: 'batch-1',
  event_title: 'Ladder Drill',
  event_start: '2026-11-20T23:00:00Z',
  session_date: '2026-11-20',
  status: 'pending',
  category: 'Work',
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
  can_withdraw: true,
  can_decide: false,
  can_override: false,
  actions: [],
  ...over,
});

const wrap = (list: React.ReactNode) => <section aria-label="My Waiver Requests">{list}</section>;

// Newest first, as /mine sends them: one series submission, then an older
// request made on its own.
const MINE = [
  request('s2', { session_date: '2026-11-27', event_start: '2026-11-27T23:00:00Z' }),
  request('s1'),
  request('s3', { session_date: '2026-12-04', event_start: '2026-12-04T23:00:00Z' }),
  request('alone', { series_batch_id: null, event_title: 'Pump Drill', status: 'approved', can_withdraw: false }),
];

describe('MyAttendanceWaiverRequests — a series submission', () => {
  beforeEach(() => {
    mockListMine.mockReset();
    mockWithdrawSeries.mockReset();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    mockListMine.mockResolvedValue(MINE);
    mockWithdrawSeries.mockImplementation((_batch: string, ids: string[]) =>
      Promise.resolve(ids.map((id) => request(id, { status: 'withdrawn', can_withdraw: false })))
    );
  });

  it('shows a series together, earliest session first, and a lone request on its own', async () => {
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    const group = await screen.findByRole('list', { name: 'Ladder Drill series · 3 sessions' });
    expect(
      within(group)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/events/'))
    ).toEqual(['/events/evt-s1', '/events/evt-s2', '/events/evt-s3']);
    expect(within(group).queryByRole('link', { name: 'Pump Drill' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pump Drill' })).toBeInTheDocument();
  });

  it('withdraws every waiting session after confirming, naming them first', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await user.click(await screen.findByRole('button', { name: /Withdraw all/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw 3 requests?' });
    expect(dialog).toHaveTextContent('Nov 20, 2026, Nov 27, 2026 and Dec 4, 2026');
    expect(dialog).toHaveTextContent('one email');
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw all' }));

    expect(mockWithdrawSeries).toHaveBeenCalledWith('batch-1', ['s1', 's2', 's3']);
    const group = await screen.findByRole('list', { name: 'Ladder Drill series · 3 sessions' });
    expect(await within(group).findAllByText('Withdrawn')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Withdraw all/ })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('3 requests withdrawn');
  });

  it('offers only the sessions still waiting', async () => {
    mockListMine.mockResolvedValue([
      request('s2', { session_date: '2026-11-27' }),
      request('s1', { status: 'approved', can_withdraw: false }),
      request('s3', { session_date: '2026-12-04' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await user.click(await screen.findByRole('button', { name: /Withdraw all/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw 2 requests?' });
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw all' }));

    expect(mockWithdrawSeries).toHaveBeenCalledWith('batch-1', ['s2', 's3']);
  });

  it('offers nothing when one session or none is still waiting', async () => {
    mockListMine.mockResolvedValue([
      request('s2', { session_date: '2026-11-27' }),
      request('s1', { status: 'approved', can_withdraw: false }),
    ]);
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await screen.findByRole('list', { name: 'Ladder Drill series · 2 sessions' });
    expect(screen.queryByRole('button', { name: /Withdraw all/ })).not.toBeInTheDocument();
  });

  it('does nothing when the member keeps them', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await user.click(await screen.findByRole('button', { name: /Withdraw all/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep them' }));

    expect(mockWithdrawSeries).not.toHaveBeenCalled();
  });

  it('reads the list again when some were decided before the withdrawal reached them', async () => {
    // s1 was approved after the list loaded; the server withdrew only s2 and s3.
    mockWithdrawSeries.mockResolvedValue([
      request('s2', { session_date: '2026-11-27', status: 'withdrawn', can_withdraw: false }),
      request('s3', { session_date: '2026-12-04', status: 'withdrawn', can_withdraw: false }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await user.click(await screen.findByRole('button', { name: /Withdraw all/ }));
    mockListMine.mockResolvedValue([
      request('s2', { session_date: '2026-11-27', status: 'withdrawn', can_withdraw: false }),
      request('s1', { status: 'approved', can_withdraw: false }),
      request('s3', { session_date: '2026-12-04', status: 'withdrawn', can_withdraw: false }),
    ]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw all' }));

    const group = await screen.findByRole('list', { name: 'Ladder Drill series · 3 sessions' });
    expect(await within(group).findByText('Approved')).toBeInTheDocument();
    expect(within(group).queryByText('Pending')).not.toBeInTheDocument();
    expect(mockListMine).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith(
      '2 requests withdrawn. 1 had already been decided, so it was left as it is.'
    );
  });

  it('says why when the server refuses, and reads the list again', async () => {
    mockWithdrawSeries.mockRejectedValue(new Error('Nothing in this series is waiting to be withdrawn.'));
    const user = userEvent.setup();
    renderWithRouter(<MyAttendanceWaiverRequests wrap={wrap} />);

    await user.click(await screen.findByRole('button', { name: /Withdraw all/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw all' }));

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Nothing in this series is waiting to be withdrawn.')
    );
    expect(mockListMine).toHaveBeenCalledTimes(2);
  });
});
