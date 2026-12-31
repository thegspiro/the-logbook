import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { MyShiftsTab } from './MyShiftsTab';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';

// Mock API services
const mockGetMyAssignments = vi.fn();
const mockGetMyShifts = vi.fn();
const mockConfirmAssignment = vi.fn();
const mockDeclineAssignment = vi.fn();
const mockUpdateAssignment = vi.fn();
const mockGetOpenShifts = vi.fn();
const mockGetMyHoursHistory = vi.fn();
const mockGetExchangeCandidates = vi.fn();
const mockCreateSwapRequest = vi.fn();
const mockGetShifts = vi.fn();
const mockGetMyAttendanceHistory = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getMyAssignments: (...args: unknown[]) => mockGetMyAssignments(...args) as unknown,
    getMyShifts: (...args: unknown[]) => mockGetMyShifts(...args) as unknown,
    confirmAssignment: (...args: unknown[]) => mockConfirmAssignment(...args) as unknown,
    declineAssignment: (...args: unknown[]) => mockDeclineAssignment(...args) as unknown,
    updateAssignment: (...args: unknown[]) => mockUpdateAssignment(...args) as unknown,
    getOpenShifts: (...args: unknown[]) => mockGetOpenShifts(...args) as unknown,
    getMyHoursHistory: (...args: unknown[]) => mockGetMyHoursHistory(...args) as unknown,
    // loadData awaits this alongside getMyAssignments; without it the call
    // throws and the whole load falls into its catch, leaving an empty list.
    getMyAttendanceHistory: (...args: unknown[]) => mockGetMyAttendanceHistory(...args) as unknown,
    // The tab reads every page through this; the tests stand one page in.
    getAllMyAttendanceHistory: (...args: unknown[]) => mockGetMyAttendanceHistory(...args) as unknown,
    getShifts: (...args: unknown[]) => mockGetShifts(...args) as unknown,
    createSwapRequest: (...args: unknown[]) => mockCreateSwapRequest(...args) as unknown,
    getExchangeCandidates: (...args: unknown[]) => mockGetExchangeCandidates(...args) as unknown,
    createTimeOff: vi.fn().mockResolvedValue({}),
  },
}));

// Mock auth store
const mockStation = vi.hoisted(() => ({ current: undefined as { name: string; areas: string[] } | undefined }));
vi.mock('../../stores/authStore', () => {
  // A member with no scheduling grants at all — the viewer whose Decline used
  // to 403.
  const state = {
    checkPermission: () => false,
    user: {
      id: 'user-1',
      first_name: 'Test',
      last_name: 'User',
      platoon: 'A',
      get station() {
        return mockStation.current;
      },
    },
  };
  const useAuthStore = (selector?: (s: unknown) => unknown) => (selector ? selector(state) : state);
  // Rendering an assignment row reaches the store outside React via
  // getState(); without it the row throws and the list silently renders empty.
  useAuthStore.getState = () => state;
  return { useAuthStore };
});

vi.mock('../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// A member with no hours on record, as /my-hours-history reports one.
const hoursHistoryDefault = () => ({
  year: 2026,
  earliest_year: 2026,
  timezone: 'America/New_York',
  months: Array.from({ length: 12 }, (_, i) => ({
    year: 2026,
    month: i + 1,
    shifts: 0,
    hours: 0,
    calls: 0,
    pending_shifts: 0,
    pending_hours: 0,
  })),
  totals: { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 },
  all_time: { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 },
  current_month: { year: 2026, month: 2, shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 },
  previous_month: { year: 2026, month: 1, shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 },
  history: [],
});

describe('MyShiftsTab', () => {
  const mockOnViewShift = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMyAssignments.mockResolvedValue([]);
    mockGetMyShifts.mockResolvedValue({ shifts: [], total: 0 });
    mockGetShifts.mockReset();
    mockGetShifts.mockResolvedValue({ shifts: [], total: 0 });
    mockGetMyAttendanceHistory.mockReset();
    mockGetMyAttendanceHistory.mockResolvedValue([]);
    mockGetMyHoursHistory.mockReset();
    mockGetMyHoursHistory.mockResolvedValue(hoursHistoryDefault());
  });

  describe('declining your own assignment', () => {
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // This block runs on a member with no scheduling grants at all
    // (checkPermission is mocked false above), which is the whole point:
    // Decline used to go through updateAssignment, whose route requires
    // scheduling.assign or being the shift's officer, so it answered 403 for
    // exactly this viewer while Confirm beside it worked.
    const assignment = {
      id: 'assign-1',
      user_id: 'user-1',
      shift_id: 'shift-1',
      position: 'firefighter',
      assignment_status: 'assigned',
      status: 'assigned',
      shift: {
        id: 'shift-1',
        // Relative to now: the tab lists Upcoming, so a fixed date would
        // quietly stop rendering the row the day it went past and the test
        // would pass against an empty list.
        shift_date: futureDate.slice(0, 10),
        start_time: `${futureDate.slice(0, 10)}T07:00:00Z`,
        end_time: `${futureDate.slice(0, 10)}T19:00:00Z`,
        attendee_count: 4,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        organization_id: '1',
      },
    };

    beforeEach(() => {
      mockDeclineAssignment.mockReset();
      mockDeclineAssignment.mockResolvedValue({ ...assignment, assignment_status: 'declined' });
      mockUpdateAssignment.mockReset();
      mockGetMyAssignments.mockResolvedValue([assignment]);
    });

    it('calls the self-scoped decline endpoint, not the officer update path', async () => {
      const user = userEvent.setup();
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      await waitFor(() => {
        expect(screen.getByText(/^Upcoming/)).toBeInTheDocument();
      });

      // Two steps: the row's Decline arms the confirmation, "Yes" commits it.
      await user.click(await screen.findByRole('button', { name: /^Decline shift on / }));
      await user.click(await screen.findByRole('button', { name: 'Confirm decline' }));

      await waitFor(() => {
        expect(mockDeclineAssignment).toHaveBeenCalledWith('assign-1');
      });
      expect(mockUpdateAssignment).not.toHaveBeenCalled();
    });

    // App-review SCH3-F11: a double tap sent two declines, and the second
    // answered with an error after the success toast.
    it('declines once however fast "Yes" is tapped', async () => {
      let finish: () => void = () => {};
      mockDeclineAssignment.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      const user = userEvent.setup();
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
      await user.click(await screen.findByRole('button', { name: /^Decline shift on / }));
      const yes = await screen.findByRole('button', { name: 'Confirm decline' });

      await user.click(yes);
      await user.click(yes);
      finish();

      await waitFor(() => expect(mockDeclineAssignment).toHaveBeenCalledTimes(1));
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockDeclineAssignment).toHaveBeenCalledTimes(1);
    });
  });

  it('should render and resolve loading state', async () => {
    renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
    // Mocked API resolves immediately, so the component transitions
    // from loading to the loaded view within the same tick.
    await waitFor(() => {
      expect(screen.getByText(/^Upcoming/)).toBeInTheDocument();
    });
  });

  it('leaves the private calendar link out at a shared station', async () => {
    const view = renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
    expect(await screen.findByText('Subscribe to my shifts')).toBeInTheDocument();
    view.unmount();

    mockStation.current = { name: 'Meeting hall', areas: ['scheduling'] };
    try {
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
      expect(await screen.findByText(/^Upcoming/)).toBeInTheDocument();
      expect(screen.queryByText('Subscribe to my shifts')).not.toBeInTheDocument();
    } finally {
      mockStation.current = undefined;
    }
  });

  it('should render empty state when no shifts', async () => {
    mockGetMyAssignments.mockResolvedValue([]);
    mockGetMyShifts.mockResolvedValue({ shifts: [], total: 0 });

    renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(screen.getByText(/^Upcoming/)).toBeInTheDocument();
    });
  });

  it('should render shift assignments when loaded', async () => {
    mockGetMyAssignments.mockResolvedValue([
      {
        id: 'assign-1',
        user_id: 'user-1',
        shift_id: 'shift-1',
        position: 'firefighter',
        assignment_status: 'assigned',
        status: 'assigned',
        shift: {
          id: 'shift-1',
          shift_date: '2026-03-01',
          start_time: '2026-03-01T07:00:00Z',
          end_time: '2026-03-01T19:00:00Z',
          attendee_count: 4,
          created_at: '2026-02-25T00:00:00Z',
          updated_at: '2026-02-25T00:00:00Z',
          organization_id: '1',
        },
      },
    ]);

    renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(screen.getByText(/^Upcoming/)).toBeInTheDocument();
    });
  });

  it('swaps the shift list for the hours summary on the Hours view', async () => {
    const user = userEvent.setup();
    mockGetMyAssignments.mockResolvedValue([]);

    renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(screen.getByText('No upcoming shifts')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Hours' }));

    expect(await screen.findByText('My Hours')).toBeInTheDocument();
    expect(screen.queryByText('No upcoming shifts')).not.toBeInTheDocument();
  });

  it('should show view toggle for upcoming and past shifts', async () => {
    mockGetMyAssignments.mockResolvedValue([]);

    renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(screen.getByText(/^Upcoming/)).toBeInTheDocument();
      expect(screen.getByText(/^Past/)).toBeInTheDocument();
    });
  });

  describe('row actions', () => {
    const day = (offset: number) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const row = (id: string, date: string) => ({
      id,
      user_id: 'user-1',
      shift_id: `shift-${id}`,
      position: 'firefighter',
      assignment_status: 'assigned',
      status: 'assigned',
      shift: {
        id: `shift-${id}`,
        shift_date: date,
        start_time: `${date}T12:00:00Z`,
        end_time: `${date}T23:00:00Z`,
        attendee_count: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        organization_id: '1',
      },
    });

    beforeEach(() => {
      mockGetMyAssignments.mockReset();
      mockGetMyAssignments.mockResolvedValue([row('a', day(5)), row('b', day(8))]);
    });

    it('re-reads the list when the page says a shift changed', async () => {
      // A withdrawal in the shift panel otherwise leaves the shift listed with
      // Confirm, Decline and Swap, each of which then fails on the server.
      const { rerender } = renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} refreshKey={0} />);
      await screen.findAllByRole('button', { name: /^Swap shift on / });
      expect(mockGetMyAssignments).toHaveBeenCalledTimes(1);

      mockGetMyAssignments.mockResolvedValue([row('b', day(8))]);
      rerender(<MyShiftsTab onViewShift={mockOnViewShift} refreshKey={1} />);

      await waitFor(() => expect(screen.getAllByRole('button', { name: /^Swap shift on / })).toHaveLength(1));
      expect(mockGetMyAssignments).toHaveBeenCalledTimes(2);
    });

    it('says the list could not be loaded, and loads it on Try again', async () => {
      mockGetMyAssignments.mockRejectedValueOnce(new Error('Server error'));
      const user = userEvent.setup();
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      expect(await screen.findByRole('alert')).toHaveTextContent(/Your shifts could not be loaded/);
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findAllByRole('button', { name: /^Swap shift on / })).toHaveLength(2);
    });

    it('keeps an overnight shift in Upcoming until it ends', async () => {
      const running = row('n', day(-1));
      running.shift.start_time = new Date(Date.now() - 20 * 3_600_000).toISOString();
      running.shift.end_time = new Date(Date.now() + 3_600_000).toISOString();
      mockGetMyAssignments.mockResolvedValue([running]);
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
      expect(await screen.findByRole('button', { name: /^Details for shift on / })).toBeInTheDocument();
    });

    describe('answering several at once', () => {
      beforeEach(() => {
        mockDeclineAssignment.mockReset();
        mockDeclineAssignment.mockResolvedValue({});
        mockConfirmAssignment.mockReset();
        mockConfirmAssignment.mockResolvedValue({});
      });

      it('asks before giving up every selected shift', async () => {
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
        await user.click(await screen.findByRole('checkbox', { name: /Select all 2/ }));
        await user.click(screen.getByRole('button', { name: /Decline All/ }));
        await user.click(await screen.findByRole('button', { name: 'Keep them' }));
        expect(mockDeclineAssignment).not.toHaveBeenCalled();
      });

      it('leaves out a shift the member has since confirmed', async () => {
        const [a, b, c] = [row('a', day(5)), row('b', day(8)), row('c', day(9))];
        mockGetMyAssignments.mockResolvedValue([a, b, c]);
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
        await user.click(await screen.findByRole('checkbox', { name: /Select all 3/ }));
        mockGetMyAssignments.mockResolvedValue([{ ...a, status: 'confirmed', assignment_status: 'confirmed' }, b, c]);
        await user.click(screen.getAllByRole('button', { name: /^Confirm shift on / })[0] as HTMLElement);
        expect(await screen.findByText('2 selected')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Decline All/ }));
        await user.click(await screen.findByRole('button', { name: 'Decline' }));

        await waitFor(() => expect(mockDeclineAssignment).toHaveBeenCalledTimes(2));
        expect(mockDeclineAssignment).not.toHaveBeenCalledWith('a');
      });
    });

    it('names every action after its own shift', async () => {
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      for (const verb of ['Confirm', 'Decline', 'Swap', 'Details for']) {
        const buttons = await screen.findAllByRole('button', { name: new RegExp(`^${verb} shift on `) });
        expect(buttons).toHaveLength(2);
        expect(buttons[0]?.getAttribute('aria-label')).not.toBe(buttons[1]?.getAttribute('aria-label'));
      }
    });

    it('says which swap type is chosen, and does not promise another member will take it', async () => {
      const user = userEvent.setup();
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
      await user.click(swap as HTMLElement);

      const group = await screen.findByRole('group', { name: 'Swap Type' });
      const open = within(group).getByRole('button', { name: /Open Swap/ });
      const specific = within(group).getByRole('button', { name: /Specific Shift/ });
      expect(open).toHaveAttribute('aria-pressed', 'true');
      expect(specific).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByText(/Any member can pick it up/)).not.toBeInTheDocument();

      await user.click(specific);
      expect(specific).toHaveAttribute('aria-pressed', 'true');
      expect(open).toHaveAttribute('aria-pressed', 'false');
    });

    describe('asking for a specific shift', () => {
      const target = {
        id: 'shift-x',
        shift_date: day(10),
        start_time: `${day(10)}T12:00:00Z`,
        end_time: `${day(10)}T23:00:00Z`,
      };

      beforeEach(() => {
        mockCreateSwapRequest.mockReset();
        mockCreateSwapRequest.mockResolvedValue({});
      });

      it('settles on the first shift once the list arrives, and sends it', async () => {
        // Chosen before the list loads, the target used to stay on the 'pick'
        // placeholder and the request went out as an open giveaway.
        let resolveShifts: (value: unknown) => void = () => {};
        mockGetShifts.mockReturnValue(
          new Promise((resolve) => {
            resolveShifts = resolve;
          })
        );
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await user.click(await screen.findByRole('button', { name: /Specific Shift/ }));

        const submit = screen.getByRole('button', { name: 'Submit Request' });
        expect(submit).toBeDisabled();
        expect(screen.getByText(/Loading shifts — choose one before submitting/)).toBeInTheDocument();

        await act(async () => {
          resolveShifts({ shifts: [target], total: 1 });
        });

        expect(screen.getByLabelText('Select Shift')).toHaveValue('shift-x');
        expect(submit).toBeEnabled();
        await user.click(submit);

        await waitFor(() => expect(mockCreateSwapRequest).toHaveBeenCalledTimes(1));
        expect(mockCreateSwapRequest.mock.calls[0]?.[0]).toEqual({
          offering_shift_id: 'shift-a',
          requesting_shift_id: 'shift-x',
          target_user_id: undefined,
          reason: undefined,
        });
      });

      it('leaves out cancelled shifts and shifts the member is already on', async () => {
        // The server files a swap into either without complaint, and the
        // request then reaches an officer only to be refused there.
        mockGetShifts.mockResolvedValue({
          shifts: [{ ...target, id: 'shift-cancelled', status: 'cancelled' }, { ...target, id: 'shift-b' }, target],
          total: 3,
        });
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await waitFor(() => expect(mockGetShifts).toHaveBeenCalledTimes(1));
        await user.click(await screen.findByRole('button', { name: /Specific Shift/ }));

        const options = within(screen.getByLabelText('Select Shift')).getAllByRole('option');
        expect(options.map((option) => option.getAttribute('value'))).toEqual(['shift-x']);
        expect(screen.queryByText(/Only the next 50 shifts are listed/)).not.toBeInTheDocument();
      });

      it('says so when the list is cut short', async () => {
        mockGetShifts.mockResolvedValue({ shifts: [target], total: 120 });
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await waitFor(() => expect(mockGetShifts).toHaveBeenCalledTimes(1));
        await user.click(await screen.findByRole('button', { name: /Specific Shift/ }));

        expect(await screen.findByText(/Only the next 50 shifts are listed/)).toBeInTheDocument();
      });

      it('says when the list of shifts could not be loaded', async () => {
        mockGetShifts.mockRejectedValue(new Error('Server error'));
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
        await user.click((await screen.findAllByRole('button', { name: /^Swap shift on / }))[0] as HTMLElement);
        await user.click(await screen.findByRole('button', { name: /Specific Shift/ }));
        expect(await screen.findByText(/list of shifts could not be loaded/)).toBeInTheDocument();
      });

      it('will not submit when no shift is available, and says why', async () => {
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await waitFor(() => expect(mockGetShifts).toHaveBeenCalledTimes(1));
        await user.click(await screen.findByRole('button', { name: /Specific Shift/ }));

        expect(await screen.findByText(/No upcoming shift is available to ask for/)).toBeInTheDocument();
        const submit = screen.getByRole('button', { name: 'Submit Request' });
        expect(submit).toBeDisabled();
        await user.click(submit);
        expect(mockCreateSwapRequest).not.toHaveBeenCalled();
      });
    });

    describe('exchanging with a member', () => {
      beforeEach(() => {
        mockCreateSwapRequest.mockReset();
        mockCreateSwapRequest.mockResolvedValue({});
        mockGetExchangeCandidates.mockReset();
        mockGetExchangeCandidates.mockResolvedValue([
          {
            shift_id: 'shift-z',
            shift_date: day(12),
            start_time: `${day(12)}T12:00:00Z`,
            user_id: 'user-9',
            user_name: 'Sam Ortiz',
            position: 'firefighter',
          },
        ]);
      });

      it('lists only what the server offers and sends a two-way exchange', async () => {
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await user.click(await screen.findByRole('button', { name: /Exchange With a Member/ }));

        const picker = await screen.findByLabelText('Exchange With');
        expect(within(picker).getAllByRole('option')).toHaveLength(1);
        expect(within(picker).getByRole('option', { name: /Sam Ortiz/ })).toBeInTheDocument();
        expect(mockGetExchangeCandidates).toHaveBeenCalledWith('shift-a');

        await user.click(screen.getByRole('button', { name: 'Submit Request' }));

        await waitFor(() => {
          expect(mockCreateSwapRequest).toHaveBeenCalledWith({
            offering_shift_id: 'shift-a',
            requesting_shift_id: 'shift-z',
            target_user_id: 'user-9',
            reason: undefined,
          });
        });
      });

      it('says so when nobody qualifies, and will not submit', async () => {
        mockGetExchangeCandidates.mockResolvedValue([]);
        const user = userEvent.setup();
        renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

        const [swap] = await screen.findAllByRole('button', { name: /^Swap shift on / });
        await user.click(swap as HTMLElement);
        await user.click(await screen.findByRole('button', { name: /Exchange With a Member/ }));

        expect(await screen.findByText(/No upcoming seat you could exchange for/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Submit Request' })).toBeDisabled();
      });
    });
  });

  describe('past shift history', () => {
    const past = (id: string, date: string, status = 'confirmed') => ({
      id,
      user_id: 'user-1',
      shift_id: `shift-${id}`,
      position: 'emt',
      status,
      assignment_status: status,
      shift: {
        id: `shift-${id}`,
        shift_date: date,
        start_time: `${date}T11:00:00Z`,
        end_time: `${date}T23:00:00Z`,
        apparatus_unit_number: 'A106E',
      },
    });
    const worked = (id: string, date: string, minutes: number, finalized = true) => ({
      id: `att-${id}`,
      shift_id: `shift-${id}`,
      user_id: 'user-1',
      created_at: `${date}T23:00:00Z`,
      checked_in_at: `${date}T11:00:00Z`,
      checked_out_at: `${date}T23:00:00Z`,
      duration_minutes: minutes,
      shift_date: date,
      shift_is_finalized: finalized,
    });
    const month = (year: number, m: number, shifts: number, hours: number, pendingShifts = 0, pendingHours = 0) => ({
      year,
      month: m,
      shifts,
      hours,
      calls: 0,
      pending_shifts: pendingShifts,
      pending_hours: pendingHours,
    });
    // What /my-hours-history reports. October 2025 credits 13.25: the 11.75
    // worked on the finalized shift plus 1.5 of approved prep that belongs to
    // no row — so a header that summed its rows would read 11.75, and one
    // that summed raw time worked would read 23.75. Only the backend's figure
    // matches the Hours tab.
    const creditHistory = [month(2024, 10, 1, 8), month(2025, 10, 1, 13.25, 1, 12)];

    beforeEach(() => {
      mockGetMyAssignments.mockReset();
      mockGetMyAssignments.mockResolvedValue([
        past('oct-a', '2025-10-24'),
        past('oct-b', '2025-10-11'),
        past('aug', '2025-08-28'),
        past('declined', '2025-08-21', 'declined'),
        past('cancelled', '2025-08-20', 'cancelled'),
        past('old', '2024-10-11'),
      ]);
      mockGetMyAttendanceHistory.mockReset();
      mockGetMyAttendanceHistory.mockResolvedValue([
        worked('oct-a', '2025-10-24', 705),
        worked('oct-b', '2025-10-11', 720, false),
        worked('old', '2024-10-11', 480),
      ]);
      mockGetMyHoursHistory.mockReset();
      mockGetMyHoursHistory.mockImplementation(() =>
        Promise.resolve({ ...hoursHistoryDefault(), history: creditHistory })
      );
    });

    const openPast = async () => {
      const user = userEvent.setup();
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);
      await user.click(await screen.findByRole('button', { name: /^Past/ }));
      return user;
    };

    const rowFor = (region: HTMLElement, details: RegExp) => {
      const rows = within(region)
        .getAllByRole('listitem')
        .filter((li) => within(li).queryByRole('button', { name: details }) !== null);
      expect(rows).toHaveLength(1);
      return rows;
    };

    it('leaves declined and cancelled seats out of the history and its count', async () => {
      await openPast();
      expect(screen.getByRole('button', { name: 'Past (4)' })).toBeInTheDocument();
      expect(screen.queryByText(/declined/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/cancelled/i)).not.toBeInTheDocument();
    });

    it('still lists a declined seat the member worked anyway, from attendance', async () => {
      mockGetMyAttendanceHistory.mockResolvedValue([worked('declined', '2025-08-21', 525)]);
      await openPast();
      rowFor(screen.getByRole('region', { name: 'August 2025' }), /Details for shift on Thu, Aug 21, 2025/).forEach(
        (row) => {
          expect(within(row).getByText(/8\.75h credited/)).toBeInTheDocument();
          expect(within(row).getAllByText('completed').length).toBeGreaterThan(0);
        }
      );
    });

    it("shows the Hours tab's credited figures for the year, with pending time apart", async () => {
      await openPast();
      expect(screen.getByLabelText('Year')).toHaveValue('2025');

      const hours = screen.getByRole('group', { name: 'Hours credited, 2025' });
      expect(within(hours).getByText('13.25')).toBeInTheDocument();
      expect(within(hours).getByText('+12 hrs awaiting close-out')).toBeInTheDocument();
      const shifts = screen.getByRole('group', { name: 'Credited shifts, 2025' });
      expect(within(shifts).getByText('1')).toBeInTheDocument();
      expect(within(shifts).getByText('+1 awaiting close-out')).toBeInTheDocument();

      const october = screen.getByRole('region', { name: 'October 2025' });
      expect(
        within(october).getByText('2 shifts · 13.25 hrs credited · 12 hrs awaiting close-out')
      ).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'October 2024' })).not.toBeInTheDocument();

      expect(screen.getByRole('button', { name: 'October: 13.25 hrs credited, 2 shifts' })).toBeInTheDocument();
      // A month with no shifts has nothing to jump to.
      expect(screen.getByRole('button', { name: 'March: 0 hrs credited, 0 shifts' })).toBeDisabled();
    });

    it('says which rows are credited and which await close-out', async () => {
      await openPast();
      const october = screen.getByRole('region', { name: 'October 2025' });
      rowFor(october, /Details for shift on Fri, Oct 24, 2025/).forEach((row) => {
        expect(within(row).getByText(/11\.75h credited/)).toBeInTheDocument();
      });
      rowFor(october, /Details for shift on Sat, Oct 11, 2025/).forEach((row) => {
        expect(within(row).getByText(/12h · awaiting close-out/)).toBeInTheDocument();
      });
    });

    it('offers All time, which lists every year and charts credited hours by year', async () => {
      const user = await openPast();
      await user.selectOptions(screen.getByLabelText('Year'), 'All time (4 shifts)');

      expect(
        within(screen.getByRole('group', { name: 'Hours credited, All time' })).getByText('21.25')
      ).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'October 2025' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'October 2024' })).toBeInTheDocument();

      // A tap on a year's bar opens that year.
      await user.click(screen.getByRole('button', { name: '2024: 8 hrs credited, 1 shift' }));
      expect(screen.getByLabelText('Year')).toHaveValue('2024');
      expect(screen.queryByRole('heading', { name: 'October 2025' })).not.toBeInTheDocument();
    });

    it('jumps to a month when its bar is tapped', async () => {
      const user = await openPast();
      const scroll = vi.mocked(Element.prototype.scrollIntoView);
      scroll.mockClear();
      await user.click(screen.getByRole('button', { name: 'August: 0 hrs credited, 1 shift' }));
      expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth' });
      expect(scroll.mock.contexts[0]).toBe(screen.getByRole('region', { name: 'August 2025' }));
    });

    it('lists the shifts but shows no hours when the credited hours cannot be loaded', async () => {
      mockGetMyHoursHistory.mockReset();
      mockGetMyHoursHistory.mockRejectedValue(new Error('offline'));
      await openPast();

      expect(screen.getByRole('status')).toHaveTextContent('Your credited hours could not be loaded');
      expect(within(screen.getByRole('group', { name: 'Hours credited, 2025' })).getByText('—')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'October 2025' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^October:/ })).not.toBeInTheDocument();
    });
  });

  // A shift earlier today stays in Upcoming until midnight, but past its end
  // plus the grace period the server refuses confirm and decline on it. The
  // row must not offer them, and Confirm All must not include it.
  describe('a shift whose roster has locked', () => {
    const shift = (id: string, date: string, startUtc: string, endUtc: string) => ({
      id,
      organization_id: '1',
      shift_date: date,
      start_time: `${date}T${startUtc}Z`,
      end_time: `${date}T${endUtc}Z`,
      attendee_count: 4,
      call_count: 0,
      is_finalized: false,
    });
    const assigned = (id: string, s: ReturnType<typeof shift>) => ({
      id,
      user_id: 'user-1',
      shift_id: s.id,
      position: 'firefighter',
      assignment_status: 'assigned',
      status: 'assigned',
      shift: s,
    });

    beforeEach(() => {
      // 11 PM in New York on 10 March: this morning's 7-to-9 shift ended
      // fourteen hours ago, well past a 60-minute grace.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-11T03:00:00Z') });
      useSchedulingStore.setState({
        settingsLoaded: true,
        lateSignupGraceMinutes: 60,
        signupClosesMinutesBefore: 0,
        openEndedCushionHours: 12,
      });
      mockGetMyAssignments.mockResolvedValue([
        assigned('a-morning', shift('s-morning', '2026-03-10', '11:00:00', '13:00:00')),
        assigned('a-later', shift('s-later', '2026-03-12', '11:00:00', '23:00:00')),
      ]);
    });

    afterEach(() => {
      vi.useRealTimers();
      useSchedulingStore.setState({ settingsLoaded: false });
    });

    it('offers confirm and decline only on the shift still open', async () => {
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      const confirms = await screen.findAllByRole('button', { name: /^Confirm shift on / });
      expect(confirms).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: /^Decline shift on / })).toHaveLength(1);
      expect(confirms[0]).toHaveAccessibleName(/12/);
    });
  });

  describe('upcoming shifts by month', () => {
    // Far enough ahead to stay upcoming whenever the suite runs.
    const upcoming = (id: string, date: string, hour: string, status = 'confirmed') => ({
      id,
      user_id: 'user-1',
      shift_id: `shift-${id}`,
      position: 'emt',
      status,
      assignment_status: status,
      shift: {
        id: `shift-${id}`,
        shift_date: date,
        start_time: `${date}T${hour}:00:00Z`,
        end_time: `${date}T23:00:00Z`,
      },
    });

    beforeEach(() => {
      mockGetMyAssignments.mockReset();
      // Out of order on purpose: the list must sort them, not trust the API.
      mockGetMyAssignments.mockResolvedValue([
        upcoming('jan', '2100-01-03', '11'),
        upcoming('dec-late', '2099-12-20', '11'),
        upcoming('dec-early-pm', '2099-12-05', '20'),
        upcoming('dec-early-am', '2099-12-05', '11'),
        upcoming('declined', '2099-12-10', '11', 'declined'),
      ]);
      mockGetMyAttendanceHistory.mockReset();
      mockGetMyAttendanceHistory.mockResolvedValue([]);
    });

    it('names a community outreach sheet by its event, with the role the member took', async () => {
      mockGetMyAssignments.mockResolvedValue([
        {
          ...upcoming('tour', '2099-12-05', '11'),
          position: 'volunteer',
          outreach_role: 'tour_guide',
          outreach_role_label: 'Tour Guide',
          shift: {
            id: 'shift-tour',
            shift_date: '2099-12-05',
            start_time: '2099-12-05T11:00:00Z',
            end_time: '2099-12-05T12:00:00Z',
            is_outreach: true,
            outreach_title: 'Station Tour for Lincoln Elementary',
          },
        },
      ]);
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      expect(await screen.findByText('Station Tour for Lincoln Elementary')).toBeInTheDocument();
      expect(screen.getByText('Community outreach')).toBeInTheDocument();
      expect(screen.getByText('Role: Tour Guide')).toBeInTheDocument();
    });

    it('groups shifts under month headers, soonest month and shift first, across the new year', async () => {
      renderWithRouter(<MyShiftsTab onViewShift={mockOnViewShift} />);

      const december = await screen.findByRole('region', { name: 'December 2099' });
      const january = screen.getByRole('region', { name: 'January 2100' });
      expect(within(december).getByText('3 shifts')).toBeInTheDocument();
      expect(within(january).getByText('1 shift')).toBeInTheDocument();

      const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      expect(headings).toEqual(['December 2099', 'January 2100']);

      const decemberDetails = within(december)
        .getAllByRole('button', { name: /^Details for shift on/ })
        .map((b) => b.getAttribute('aria-label'));
      expect(decemberDetails).toEqual([
        expect.stringContaining('Dec 5'),
        expect.stringContaining('Dec 5'),
        expect.stringContaining('Dec 20'),
      ]);
      // Two shifts on Dec 5: the morning one comes first.
      expect(decemberDetails[0]).toMatch(/AM/);
      expect(decemberDetails[1]).toMatch(/PM/);
    });
  });
});
