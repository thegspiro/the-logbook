import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';
import { RequestsTab } from './RequestsTab';

// Mock API services
const mockGetSwapRequests = vi.fn();
const mockGetTimeOffRequests = vi.fn();
const mockReviewSwapRequest = vi.fn();
const mockReviewTimeOff = vi.fn();
const mockGetOpenSwaps = vi.fn();
const mockCancelTimeOff = vi.fn();
const mockRespondToSwapOffer = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getSwapRequests: (...args: unknown[]) => mockGetSwapRequests(...args) as unknown,
    getTimeOffRequests: (...args: unknown[]) => mockGetTimeOffRequests(...args) as unknown,
    reviewSwapRequest: (...args: unknown[]) => mockReviewSwapRequest(...args) as unknown,
    reviewTimeOff: (...args: unknown[]) => mockReviewTimeOff(...args) as unknown,
    getOpenSwaps: (...args: unknown[]) => mockGetOpenSwaps(...args) as unknown,
    respondToSwapOffer: (...args: unknown[]) => mockRespondToSwapOffer(...args) as unknown,
    pickUpOpenSwap: vi.fn().mockResolvedValue({}),
    cancelSwapRequest: vi.fn().mockResolvedValue(undefined),
    cancelTimeOff: (...args: unknown[]) => mockCancelTimeOff(...args) as unknown,
    getShift: vi.fn().mockResolvedValue({
      id: 'shift-1',
      shift_date: '2026-03-01',
      start_time: '2026-03-01T07:00:00Z',
      end_time: '2026-03-01T19:00:00Z',
      attendee_count: 0,
      created_at: '2026-02-25T00:00:00Z',
      updated_at: '2026-02-25T00:00:00Z',
      organization_id: '1',
    }),
  },
}));

const mockCheckPermission = vi.fn();
const session: { station: { id: string; name: string; areas: string[] } | null } = { station: null };
vi.mock('../../stores/authStore', () => {
  const state = () => ({
    checkPermission: mockCheckPermission,
    user: { id: 'user-1', first_name: 'Test', last_name: 'User', station: session.station },
  });
  // getState as well as the hook: the open-swap cards label seats through
  // positionLabel, whose settings cache reads the organization from the store.
  return { useAuthStore: Object.assign(state, { getState: state }) };
});

vi.mock('../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

describe('RequestsTab', () => {
  beforeEach(() => {
    // Clear queued pages as well as call history without resetting unrelated
    // module mocks owned by the shared test environment.
    mockGetSwapRequests.mockReset();
    mockGetTimeOffRequests.mockReset();
    mockReviewSwapRequest.mockReset();
    mockReviewTimeOff.mockReset();
    mockRespondToSwapOffer.mockReset();
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(false);
    session.station = null;
    mockGetOpenSwaps.mockReset();
    mockGetOpenSwaps.mockResolvedValue([]);
    mockGetSwapRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
    mockGetTimeOffRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
    window.history.replaceState({}, '', '/scheduling?tab=requests');
  });

  /**
   * A link can name the view. The administration hub's time-off alert does, and
   * without this it landed on the swaps view — on "No swap requests" whenever
   * there were none, leaving the officer to find the other view themselves.
   *
   * The parameter is `requestView` rather than `view` because SchedulingPage
   * owns `view` for the calendar's month/week mode and rewrites it on mount:
   * `view=timeoff` was read correctly here once and then overwritten in the
   * URL, which reads as working until somebody refreshes or shares the link.
   */
  it('opens on the view a link names', async () => {
    window.history.replaceState({}, '', '/scheduling?tab=requests&requestView=timeoff');

    renderWithRouter(<RequestsTab />);

    await waitFor(() => expect(screen.getByRole('tab', { name: /Time Off/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('tab', { name: /Swap Requests/ })).toHaveAttribute('aria-selected', 'false');
  });

  it('opens on swaps when no view is named', async () => {
    renderWithRouter(<RequestsTab />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Swap Requests/ })).toHaveAttribute('aria-selected', 'true')
    );
  });

  // The calendar's own parameter must not select a request view — it is set on
  // every visit to the schedule tab and means something else entirely.
  it('ignores the calendar’s view parameter', async () => {
    window.history.replaceState({}, '', '/scheduling?tab=requests&view=timeoff');

    renderWithRouter(<RequestsTab />);

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Swap Requests/ })).toHaveAttribute('aria-selected', 'true')
    );
  });

  it('should render swap and time-off view toggles', async () => {
    renderWithRouter(<RequestsTab />);

    await waitFor(() => {
      expect(screen.getByText(/Swap Requests/)).toBeInTheDocument();
      expect(screen.getByText(/Time Off/)).toBeInTheDocument();
    });
  });

  it('should render the view toggles before data loads', () => {
    renderWithRouter(<RequestsTab />);
    expect(screen.getByText(/Swap Requests/)).toBeInTheDocument();
    expect(screen.getByText(/Time Off/)).toBeInTheDocument();
  });

  it('should render empty state for swap requests after loading', async () => {
    renderWithRouter(<RequestsTab />);

    await waitFor(() => {
      expect(screen.getByText('No swap requests')).toBeInTheDocument();
    });
  });

  it('says the requests could not be loaded instead of showing an empty queue', async () => {
    mockGetSwapRequests.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByText('No swap requests')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No swap requests')).toBeInTheDocument();
  });

  it('shows what the officer wrote when answering a request', async () => {
    const answered = {
      id: 'r-1',
      user_id: 'user-1',
      requesting_user_id: 'user-1',
      user_name: 'John Smith',
      offering_shift_id: 'shift-1',
      start_date: '2026-03-01',
      end_date: '2026-03-02',
      status: 'denied',
      reviewer_notes: 'We are two short that night.',
      created_at: '2026-02-25T00:00:00Z',
    };
    mockGetSwapRequests.mockResolvedValue({ items: [answered], total: 1, skip: 0, limit: 20 });
    mockGetTimeOffRequests.mockResolvedValue({ items: [answered], total: 1, skip: 0, limit: 20 });
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);
    expect(await screen.findByText('We are two short that night.')).toBeInTheDocument();

    await user.click(screen.getByText(/Time Off/));
    await waitFor(() => expect(mockGetTimeOffRequests).toHaveBeenCalled());
    expect(await screen.findByText('We are two short that night.')).toBeInTheDocument();
  });

  it('should render swap requests when loaded', async () => {
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-1',
          requesting_user_id: 'user-1',
          user_name: 'John Smith',
          offering_shift_id: 'shift-1',
          status: 'pending',
          reason: 'Family event',
          created_at: '2026-02-25T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    await waitFor(() => {
      expect(screen.getByText(/pending/i)).toBeInTheDocument();
    });
  });

  it('names the member a one-way offer was made to instead of calling it an open swap', async () => {
    mockCheckPermission.mockReturnValue(true);
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-offer',
          requesting_user_id: 'user-1',
          requesting_user_name: 'Katherine Reed',
          target_user_id: 'user-9',
          target_user_name: 'Sam Ortiz',
          offering_shift_id: 'shift-1',
          offering_shift_date: '2026-10-03',
          status: 'pending',
          created_at: '2026-09-29T00:00:00Z',
        },
        {
          id: 'swap-open',
          requesting_user_id: 'user-2',
          requesting_user_name: 'Lee Park',
          offering_shift_id: 'shift-2',
          offering_shift_date: '2026-10-04',
          status: 'pending',
          created_at: '2026-09-29T00:00:00Z',
        },
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    expect(await screen.findByText(/Offered to Sam Ortiz/)).toBeInTheDocument();
    expect(screen.getAllByText(/Open to any member cleared for the seat/)).toHaveLength(1);
  });

  it('offers no Approve on an open swap — a member completes it by picking it up', async () => {
    // Approving one used to report "Approved" while moving nothing (W33-4).
    mockCheckPermission.mockReturnValue(true);
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-open',
          requesting_user_id: 'user-2',
          requesting_user_name: 'Lee Park',
          offering_shift_id: 'shift-2',
          offering_shift_date: '2026-10-04',
          status: 'pending',
          created_at: '2026-09-29T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    expect(await screen.findByRole('button', { name: 'Deny swap for Lee Park' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve swap for Lee Park' })).not.toBeInTheDocument();
  });

  it('names who took an offer once it is approved', async () => {
    mockCheckPermission.mockReturnValue(true);
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-taken',
          requesting_user_id: 'user-2',
          requesting_user_name: 'Lee Park',
          target_user_id: 'user-9',
          target_user_name: 'Sam Ortiz',
          offering_shift_id: 'shift-2',
          offering_shift_date: '2026-10-04',
          status: 'approved',
          created_at: '2026-09-29T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    expect(await screen.findByText(/Taken by Sam Ortiz/)).toBeInTheDocument();
  });

  it('lists the open shifts the member can pick up above their requests', async () => {
    mockGetOpenSwaps.mockResolvedValue([
      {
        swap_request_id: 'sw1',
        shift_id: 'sh1',
        shift_date: '2026-10-09',
        start_time: '2026-10-09T11:00:00Z',
        position: 'driver',
        requesting_user_name: 'Dana Ruiz',
      },
    ]);

    renderWithRouter(<RequestsTab />);

    expect(await screen.findByText('Open shifts you can pick up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pick up .* from Dana Ruiz/ })).toBeInTheDocument();
  });

  it("shows only the current member's requests in member view", async () => {
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'mine',
          requesting_user_id: 'user-1',
          user_name: 'Current Member',
          offering_shift_id: 'shift-1',
          status: 'pending',
          reason: 'My swap',
          created_at: '2026-02-25T00:00:00Z',
        },
        {
          id: 'targeted-at-me',
          requesting_user_id: 'user-2',
          target_user_id: 'user-1',
          user_name: 'Swap Partner',
          offering_shift_id: 'shift-1',
          status: 'pending',
          reason: 'Swap involving me',
          created_at: '2026-02-25T00:00:00Z',
        },
        {
          id: 'unrelated',
          requesting_user_id: 'user-2',
          target_user_id: 'user-3',
          user_name: 'Unrelated Member',
          offering_shift_id: 'shift-1',
          status: 'pending',
          reason: 'Private unrelated swap',
          created_at: '2026-02-25T00:00:00Z',
        },
      ],
      total: 3,
      skip: 0,
      limit: 20,
    });
    mockGetTimeOffRequests.mockResolvedValue({
      items: [
        { id: 'my-leave', user_id: 'user-1', status: 'pending', reason: 'My leave' },
        { id: 'other-leave', user_id: 'user-2', status: 'pending', reason: 'Private leave' },
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    expect(await screen.findByText('My swap')).toBeInTheDocument();
    expect(screen.getByText('Swap involving me')).toBeInTheDocument();
    expect(screen.queryByText('Private unrelated swap')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText(/Time Off/));
    expect(await screen.findByText('My leave')).toBeInTheDocument();
    expect(screen.queryByText('Private leave')).not.toBeInTheDocument();
  });

  it("lets a supervisor decide their crew's time off, and nobody else's", async () => {
    mockReviewTimeOff.mockResolvedValue({});
    mockGetTimeOffRequests.mockResolvedValue({
      items: [
        {
          id: 'crew-leave',
          user_id: 'user-2',
          user_name: 'Crew Member',
          status: 'pending',
          reason: 'Crew leave',
          reviewable_as_supervisor: true,
        },
        { id: 'other-leave', user_id: 'user-3', status: 'pending', reason: 'Private leave' },
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);
    await userEvent.click(screen.getByText(/Time Off/));

    expect(await screen.findByText('Crew leave')).toBeInTheDocument();
    expect(screen.queryByText('Private leave')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve time off for Crew Member' }));
    await waitFor(() => {
      expect(mockReviewTimeOff).toHaveBeenCalledWith('crew-leave', { status: 'approved' });
    });
  });

  it("keeps other members' time off, and deciding it, off a shared station", async () => {
    session.station = { id: 'station-1', name: 'Watch office', areas: ['scheduling'] };
    mockCheckPermission.mockReturnValue(true);
    mockGetTimeOffRequests.mockResolvedValue({
      items: [
        { id: 'mine', user_id: 'user-1', status: 'pending', reason: null },
        {
          id: 'crew-leave',
          user_id: 'user-2',
          user_name: 'Crew Member',
          status: 'pending',
          reason: 'Crew leave',
          reviewable_as_supervisor: true,
        },
      ],
      total: 2,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);
    await userEvent.click(screen.getByText(/Time Off/));

    expect(await screen.findByRole('button', { name: 'Cancel time-off request' })).toBeInTheDocument();
    expect(screen.getByText(/Only your own time off is listed at a station, without the reasons/)).toBeInTheDocument();
    expect(screen.queryByText('Crew leave')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve time off/ })).not.toBeInTheDocument();
  });

  it('should switch to time off view', async () => {
    renderWithRouter(<RequestsTab />);
    const user = userEvent.setup();

    await waitFor(() => {
      expect(screen.getByText(/Time Off/)).toBeInTheDocument();
    });

    await user.click(screen.getByText(/Time Off/));

    await waitFor(() => {
      // Time off view should now be active
      expect(screen.getByText(/Time Off/)).toBeInTheDocument();
    });
  });

  it('should show swap requests for admin users after loading', async () => {
    mockCheckPermission.mockReturnValue(true);
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-1',
          requesting_user_id: 'user-2',
          user_name: 'Jane Doe',
          offering_shift_id: 'shift-1',
          status: 'pending',
          created_at: '2026-02-25T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });

    renderWithRouter(<RequestsTab />);

    await waitFor(() => {
      expect(screen.getByText(/pending/i)).toBeInTheDocument();
    });
  });

  it('reviews a double-clicked Approve once, and names it after the member', async () => {
    mockCheckPermission.mockReturnValue(true);
    mockGetSwapRequests.mockResolvedValue({
      items: [
        {
          id: 'swap-1',
          requesting_user_id: 'user-2',
          requesting_user_name: 'Jane Doe',
          offering_shift_id: 'shift-1',
          // A one-way offer: an open swap has no Approve (W33-4).
          target_user_id: 'user-9',
          target_user_name: 'Sam Ortiz',
          status: 'pending',
          created_at: '2026-02-25T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });
    // Held open so the second click lands while the first is in flight.
    let settle: (value: unknown) => void = () => undefined;
    mockReviewSwapRequest.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);

    const approve = await screen.findByRole('button', { name: 'Approve swap for Jane Doe' });
    expect(screen.getByRole('button', { name: 'Deny swap for Jane Doe' })).toBeInTheDocument();
    await user.dblClick(approve);
    settle({});

    await waitFor(() => {
      expect(mockReviewSwapRequest).toHaveBeenCalledWith('swap-1', { status: 'approved' });
    });
    expect(mockReviewSwapRequest).toHaveBeenCalledTimes(1);
  });

  describe('an exchange the members are not both qualified for', () => {
    const exchange = {
      id: 'swap-x',
      requesting_user_id: 'user-2',
      requesting_user_name: 'Jane Doe',
      target_user_id: 'user-3',
      target_user_name: 'Sam Ortiz',
      offering_shift_id: 'shift-1',
      offering_shift_date: '2026-10-08',
      requesting_shift_id: 'shift-2',
      requesting_shift_date: '2026-10-10',
      status: 'pending',
      created_at: '2026-10-01T00:00:00Z',
    };
    const notQualified = {
      response: {
        status: 400,
        statusText: 'Bad Request',
        data: {
          code: 'LB-SCHED-002',
          detail: 'The requesting member is not qualified for the Officer seat they would take',
        },
      },
    };

    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockGetSwapRequests.mockResolvedValue({ items: [exchange], total: 1, skip: 0, limit: 20 });
      mockReviewSwapRequest.mockRejectedValueOnce(notQualified).mockResolvedValue({});
    });

    it('names the member on the other side of the exchange', async () => {
      renderWithRouter(<RequestsTab />);

      expect(await screen.findByText(/with Sam Ortiz/)).toBeInTheDocument();
    });

    it('offers the override, and approves with it when the officer confirms', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RequestsTab />);

      await user.click(await screen.findByRole('button', { name: 'Approve swap for Jane Doe' }));
      expect(await screen.findByText(/not qualified for the Officer seat/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Approve anyway' }));

      await waitFor(() => {
        expect(mockReviewSwapRequest).toHaveBeenLastCalledWith('swap-x', {
          status: 'approved',
          override_qualification: true,
        });
      });
    });

    it('shows the refusal without the override at a shared station', async () => {
      session.station = { id: 'station-1', name: 'Watch office', areas: ['scheduling'] };
      const user = userEvent.setup();
      renderWithRouter(<RequestsTab />);

      await user.click(await screen.findByRole('button', { name: 'Approve swap for Jane Doe' }));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('not qualified for the Officer seat'))
      );
      expect(screen.queryByRole('button', { name: 'Approve anyway' })).not.toBeInTheDocument();
      expect(mockReviewSwapRequest).toHaveBeenCalledTimes(1);
    });

    it('leaves the request pending when the officer keeps it', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RequestsTab />);

      await user.click(await screen.findByRole('button', { name: 'Approve swap for Jane Doe' }));
      await user.click(await screen.findByRole('button', { name: 'Keep it pending' }));

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Approve anyway' })).not.toBeInTheDocument();
      });
      expect(mockReviewSwapRequest).toHaveBeenCalledTimes(1);
    });
  });

  it('says an empty list is filtered, so an answered request is not mistaken for none', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);

    expect(
      await screen.findByText('Showing pending requests only. Choose All Statuses to see the rest.')
    ).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter requests by status'), '');
    await waitFor(() => {
      expect(screen.queryByText(/Choose All Statuses to see the rest/)).not.toBeInTheDocument();
    });
  });

  it('should render status filter', async () => {
    renderWithRouter(<RequestsTab />);

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
  });

  it('gives the status filter an explicit desktop width', async () => {
    // Same defect as the Open Shifts date filter: `form-input` is w-full, so
    // under `sm:flex-none` the control overflowed its row by the width of the
    // filter icon beside it and spilled past the page's right edge.
    renderWithRouter(<RequestsTab />);
    const select = await screen.findByLabelText('Filter requests by status');
    expect(select.className).toMatch(/sm:w-\S+/);
  });

  it('displays server totals and loads a second page', async () => {
    mockGetSwapRequests
      .mockResolvedValueOnce({
        items: [
          {
            id: 'swap-1',
            requesting_user_id: 'user-1',
            offering_shift_id: 'shift-1',
            status: 'pending',
            created_at: '2026-02-25',
          },
        ],
        total: 2,
        skip: 0,
        limit: 20,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'swap-2',
            requesting_user_id: 'user-1',
            offering_shift_id: 'shift-2',
            status: 'pending',
            created_at: '2026-02-24',
          },
        ],
        total: 2,
        skip: 1,
        limit: 20,
      });
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);

    expect(await screen.findByRole('tab', { name: /Swap Requests/ })).toHaveTextContent('(2)');
    await user.click(await screen.findByRole('button', { name: /load more swap requests/i }));
    await waitFor(() =>
      expect(mockGetSwapRequests).toHaveBeenLastCalledWith({ status: 'pending', skip: 1, limit: 20 })
    );
    expect(screen.getAllByText(/Offering shift \(details unavailable\)/i)).toHaveLength(2);
  });

  it('resets pagination when the status filter changes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);
    await waitFor(() => expect(mockGetSwapRequests).toHaveBeenCalled());

    await user.selectOptions(screen.getByLabelText('Filter requests by status'), 'approved');

    await waitFor(() =>
      expect(mockGetSwapRequests).toHaveBeenLastCalledWith({ status: 'approved', skip: 0, limit: 20 })
    );
  });

  it('resets pagination when the request type changes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);
    await waitFor(() => expect(mockGetTimeOffRequests).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('tab', { name: /time off/i }));

    await waitFor(() => expect(mockGetTimeOffRequests).toHaveBeenCalledTimes(2));
    expect(mockGetTimeOffRequests).toHaveBeenLastCalledWith({ status: 'pending', skip: 0, limit: 20 });
  });

  it('ignores an in-flight fetch that the filter change superseded', async () => {
    mockCheckPermission.mockReturnValue(true);
    // Switching view refetches, and changing the filter immediately after
    // starts a second fetch. Resolve them out of order — the superseded
    // Pending fetch last — which is what a slow first response does in the
    // browser.
    let releasePending: () => void = () => {};
    const pendingPage = new Promise<{
      items: never[];
      total: number;
      skip: number;
      limit: number;
    }>((resolve) => {
      releasePending = () => resolve({ items: [], total: 1, skip: 0, limit: 20 });
    });
    mockGetTimeOffRequests.mockImplementation((params: { status?: string }) =>
      params?.status === 'pending' ? pendingPage : Promise.resolve({ items: [], total: 27, skip: 0, limit: 20 })
    );

    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);
    await user.click(screen.getByRole('tab', { name: /time off/i }));
    await user.selectOptions(screen.getByLabelText('Filter requests by status'), '');

    await waitFor(() => expect(screen.getByRole('tab', { name: /time off/i })).toHaveTextContent('(27)'));
    releasePending();
    await waitFor(() => expect(mockGetTimeOffRequests).toHaveBeenCalled());
    expect(screen.getByRole('tab', { name: /time off/i })).toHaveTextContent('(27)');
  });
});

// App-review SCH3-F11: a double tap sent two cancels, and the second answered
// with an error after the success toast.
describe('RequestsTab cancelling a request', () => {
  beforeEach(() => {
    mockCancelTimeOff.mockReset();
    mockGetSwapRequests.mockReset();
    mockGetSwapRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
    mockGetOpenSwaps.mockReset();
    mockGetOpenSwaps.mockResolvedValue([]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(false);
    mockGetTimeOffRequests.mockReset();
    mockGetTimeOffRequests.mockResolvedValue({
      items: [
        {
          id: 'to-1',
          organization_id: 'org',
          user_id: 'user-1',
          user_name: 'Test User',
          start_date: '2099-01-10',
          end_date: '2099-01-12',
          status: 'pending',
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-11-01T00:00:00Z',
        },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });
    window.history.replaceState({}, '', '/scheduling?tab=requests&requestView=timeoff');
  });

  it('cancels once however fast the confirmation is tapped', async () => {
    let finish: () => void = () => {};
    mockCancelTimeOff.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);
    await user.click(await screen.findByRole('button', { name: 'Cancel time-off request' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm cancellation' });

    await user.click(confirm);
    await user.click(confirm);
    finish();

    await waitFor(() => expect(mockCancelTimeOff).toHaveBeenCalledTimes(1));
    expect(mockCancelTimeOff).toHaveBeenCalledWith('to-1');
  });

  // Owner decision 2026-12-16 (SCH2-87): the named colleague answers an
  // exchange first, and only then does an officer.
  describe('an exchange waiting on the colleague it names', () => {
    beforeEach(() => {
      mockGetSwapRequests.mockReset();
      mockGetTimeOffRequests.mockReset();
      mockGetTimeOffRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
      mockGetOpenSwaps.mockReset();
      mockGetOpenSwaps.mockResolvedValue([]);
      mockRespondToSwapOffer.mockReset();
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(false);
      window.history.replaceState({}, '', '/scheduling?tab=requests');
    });

    const exchange = {
      id: 'swap-9',
      requesting_user_id: 'user-2',
      requesting_user_name: 'Dana Reyes',
      target_user_id: 'user-1',
      target_user_name: 'Test User',
      offering_shift_id: 'shift-1',
      offering_shift_date: '2026-03-01',
      requesting_shift_id: 'shift-2',
      requesting_shift_date: '2026-03-05',
      status: 'pending',
      awaiting_target: true,
      created_at: '2026-02-25T00:00:00Z',
    };
    const show = (overrides: object = {}) => {
      mockGetSwapRequests.mockResolvedValue({ items: [{ ...exchange, ...overrides }], total: 1, skip: 0, limit: 20 });
      renderWithRouter(<RequestsTab />);
    };

    it.each([
      ['Accept', true],
      ['Decline', false],
    ])('lets the colleague %s it', async (label, accept) => {
      mockRespondToSwapOffer.mockResolvedValue({});
      show();

      await userEvent.click(await screen.findByRole('button', { name: `${label} the exchange with Dana Reyes` }));

      expect(mockRespondToSwapOffer).toHaveBeenCalledWith('swap-9', accept);
    });

    it('gives an officer nothing to decide until the colleague accepts', async () => {
      mockCheckPermission.mockReturnValue(true);
      show({ target_user_id: 'user-3', target_user_name: 'Lee Park', requesting_user_id: 'user-1' });

      expect(await screen.findByText('Waiting for Lee Park to accept.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Approve swap/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Deny swap/ })).not.toBeInTheDocument();
    });

    it('offers the officer the decision once both agree', async () => {
      mockCheckPermission.mockReturnValue(true);
      show({ target_user_id: 'user-3', awaiting_target: false });

      expect(await screen.findByRole('button', { name: /Approve swap/ })).toBeInTheDocument();
      expect(screen.getByText('Both members agreed. Waiting on an officer.')).toBeInTheDocument();
    });

    it('lets a colleague who accepted still decline, and not accept again', async () => {
      show({ awaiting_target: false });

      expect(await screen.findByRole('button', { name: /Decline the exchange/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Accept the exchange/ })).not.toBeInTheDocument();
    });
  });
});

describe('RequestsTab opened by a dashboard staffing tile', () => {
  beforeEach(() => {
    mockGetSwapRequests.mockReset();
    mockGetTimeOffRequests.mockReset();
    mockGetOpenSwaps.mockReset();
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockGetOpenSwaps.mockResolvedValue([]);
    mockGetSwapRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
    mockGetTimeOffRequests.mockResolvedValue({ items: [], total: 0, skip: 0, limit: 20 });
    window.history.replaceState({}, '', '/scheduling?tab=requests&platoon=B&horizon_days=30');
  });

  it('filters both lists on the server, says so, and clears', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RequestsTab />);

    expect(await screen.findByText(/Only requests that match the filter are listed/)).toBeInTheDocument();
    expect(screen.getByText('Filtered to Platoon B, next 30 days')).toBeInTheDocument();
    const filtered = { status: 'pending', platoon: 'B', horizon_days: 30, skip: 0, limit: 20 };
    expect(mockGetSwapRequests).toHaveBeenLastCalledWith(filtered);
    expect(mockGetTimeOffRequests).toHaveBeenLastCalledWith(filtered);

    await user.click(screen.getByRole('button', { name: 'Clear filter' }));

    await waitFor(() =>
      expect(mockGetSwapRequests).toHaveBeenLastCalledWith({ status: 'pending', skip: 0, limit: 20 })
    );
    expect(screen.queryByText(/match the filter/)).not.toBeInTheDocument();
  });
});
