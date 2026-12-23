import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { ExternalShiftsReview } from './ExternalShiftsReview';
import { useAuthStore } from '../../stores/authStore';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import type { ExternalShiftEntry } from '../../modules/scheduling/services/api';

const mockList = vi.fn();
const mockReject = vi.fn();
const mockRestore = vi.fn();
const mockApprove = vi.fn();
const mockSettings = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getExternalShifts: (...args: unknown[]) => mockList(...args) as unknown,
    rejectExternalShift: (...args: unknown[]) => mockReject(...args) as unknown,
    restoreExternalShift: (...args: unknown[]) => mockRestore(...args) as unknown,
    getFeatureSettings: (...args: unknown[]) => mockSettings(...args) as unknown,
    approveExternalShift: (...args: unknown[]) => mockApprove(...args) as unknown,
  },
}));

const entry = (over: Partial<ExternalShiftEntry> = {}): ExternalShiftEntry => ({
  id: 'e1',
  user_id: 'u1',
  member_name: 'Casey Reed',
  shift_date: '2026-03-04',
  hours: 12,
  start_at: null,
  end_at: null,
  external_apparatus_id: 'u-42',
  agency_name: 'Township Fire Company',
  apparatus_name: 'Engine 42',
  role: null,
  notes: null,
  status: 'counted',
  reviewed_by: null,
  reviewer_name: null,
  reviewed_at: null,
  rejection_reason: null,
  created_at: '2026-03-05T12:00:00Z',
  updated_at: '2026-03-05T12:00:00Z',
  ...over,
});

describe('ExternalShiftsReview', () => {
  const onChanged = vi.fn();

  beforeEach(() => {
    mockList.mockReset();
    mockReject.mockReset();
    mockRestore.mockReset();
    mockApprove.mockReset();
    mockSettings.mockReset();
    mockSettings.mockResolvedValue({});
    useAuthStore.setState({ user: null });
    useSchedulingStore.getState().resetSettings();
    onChanged.mockReset();
    mockList.mockResolvedValue({ items: [entry()], total: 1 });
    mockReject.mockResolvedValue(entry({ status: 'rejected' }));
    mockRestore.mockResolvedValue(entry());
    mockApprove.mockResolvedValue(entry());
  });

  it('loads the report period', async () => {
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );

    expect(await screen.findByText('Casey Reed')).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledWith({ start_date: '2026-03-01', end_date: '2026-03-31', limit: 200 });
  });

  it('rejects with a reason and refreshes the totals', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );

    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Reason'), 'Not on the mutual aid roster');
    await user.click(within(dialog).getByRole('button', { name: 'Reject shift' }));

    await waitFor(() => expect(mockReject).toHaveBeenCalledWith('e1', 'Not on the mutual aid roster'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('restores a rejected entry', async () => {
    mockList.mockResolvedValue({
      items: [entry({ status: 'rejected', rejection_reason: 'Duplicate', reviewer_name: 'Lt. Park' })],
      total: 1,
    });
    const user = userEvent.setup();
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );

    expect(await screen.findByText('Duplicate — Lt. Park')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith('e1'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers no actions to a report-only viewer', async () => {
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage={false} onChanged={onChanged} />
    );

    expect(await screen.findByText('Casey Reed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('approves an entry awaiting approval, and can reject one instead', async () => {
    const user = userEvent.setup();
    mockList.mockResolvedValue({ items: [entry({ status: 'pending' })], total: 1 });
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );

    expect(await screen.findByText('Awaiting approval')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith('e1'));
    expect(onChanged).toHaveBeenCalled();
  });

  describe('the officer’s own shift', () => {
    const own = async (status: 'pending' | 'rejected', approvalRequired: boolean) => {
      useAuthStore.setState({ user: { id: 'u1' } as never });
      mockSettings.mockResolvedValue({ external_shifts_require_approval: approvalRequired });
      mockList.mockResolvedValue({ items: [entry({ status })], total: 1 });
      renderWithRouter(
        <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
      );
      return screen.findByRole('button', { name: status === 'pending' ? 'Approve' : 'Restore' });
    };

    it.each([
      ['pending', 'approve'],
      ['rejected', 'restore'],
    ] as const)('cannot be vouched for while %s, and says who can', async (status, verb) => {
      const button = await own(status, true);
      await waitFor(() => expect(button).toBeDisabled());
      expect(button).toHaveAccessibleDescription(`This is your own shift. Another officer must ${verb} it.`);
    });

    it('can be restored when the department requires no approval', async () => {
      const button = await own('rejected', false);
      await waitFor(() => expect(mockSettings).toHaveBeenCalled());
      expect(button).toBeEnabled();
      expect(screen.queryByText(/your own shift/)).not.toBeInTheDocument();
    });
  });

  it('offers no approval to a report-only viewer', async () => {
    mockList.mockResolvedValue({ items: [entry({ status: 'pending' })], total: 1 });
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage={false} onChanged={onChanged} />
    );

    expect(await screen.findByText('Awaiting approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('lists everything awaiting approval, whatever the report period', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );
    await screen.findByText('Casey Reed');

    await user.selectOptions(screen.getByLabelText('Show'), 'pending');

    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ limit: 200, status: 'pending' }));
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );
    await screen.findByText('Casey Reed');

    await user.selectOptions(screen.getByLabelText('Show'), 'rejected');

    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith({
        start_date: '2026-03-01',
        end_date: '2026-03-31',
        limit: 200,
        status: 'rejected',
      })
    );
  });

  // App review B19 pass 8 (SCH2-60): the "All" list, answering after the
  // "Awaiting approval" one, filled the pending view with counted entries —
  // each with a Reject button, under a heading that said they awaited review.
  it('shows the list of the filter picked last', async () => {
    let releaseAll: () => void = () => undefined;
    mockList.mockReset();
    mockList.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseAll = () => resolve({ items: [entry()], total: 1 });
        })
    );
    mockList.mockResolvedValue({
      items: [entry({ id: 'e2', member_name: 'Dana Pike', status: 'pending' })],
      total: 1,
    });
    const user = userEvent.setup();
    renderWithRouter(
      <ExternalShiftsReview startDate="2026-03-01" endDate="2026-03-31" canManage onChanged={onChanged} />
    );

    await user.selectOptions(screen.getByLabelText('Show'), 'pending');
    expect(await screen.findByText('Dana Pike')).toBeInTheDocument();

    releaseAll();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByText('Dana Pike')).toBeInTheDocument();
    expect(screen.queryByText('Casey Reed')).not.toBeInTheDocument();
  });
});
