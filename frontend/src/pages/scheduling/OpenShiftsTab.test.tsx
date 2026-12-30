import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { nth, renderWithRouter } from '../../test/utils';
import { addCalendarDays, getTodayLocalDate } from '../../utils/dateFormatting';
import { OpenShiftsTab } from './OpenShiftsTab';

// Mock API services
const mockGetOpenShifts = vi.fn();
const mockGetShifts = vi.fn();
const mockSignupForShift = vi.fn();
const mockGetEligiblePositions = vi.fn();
const mockCreateAssignment = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getOpenShifts: (...args: unknown[]) => mockGetOpenShifts(...args) as unknown,
    getShifts: (...args: unknown[]) => mockGetShifts(...args) as unknown,
    signupForShift: (...args: unknown[]) => mockSignupForShift(...args) as unknown,
    createAssignment: (...args: unknown[]) => mockCreateAssignment(...args) as unknown,
    withdrawSignup: vi.fn().mockResolvedValue(undefined),
    getEligiblePositions: (...args: unknown[]) => mockGetEligiblePositions(...args) as unknown,
  },
}));

// Permissions the signed-in user holds; a member (none) unless a test says so.
const mockPermissions = vi.hoisted(() => ({ granted: new Set<string>() }));

vi.mock('../../stores/authStore', () => {
  // Callable and carrying getState, as the real store is: consumers that read
  // it outside React (the org-scoped scheduling settings cache) use the latter.
  const state = () => ({
    checkPermission: (permission: string) => mockPermissions.granted.has(permission),
    user: { id: 'user-1', first_name: 'Test', last_name: 'User' },
  });
  return { useAuthStore: Object.assign(() => state(), { getState: state }) };
});

// Mutable so one test can put the department far from the browser's UTC.
const mockTimezone = vi.hoisted(() => ({ value: 'America/New_York' }));
vi.mock('../../hooks/useTimezone', () => ({
  useTimezone: () => mockTimezone.value,
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// Open shifts are, by definition, shifts that have not gone out yet — the tab
// offers a signup button on each — so the fixtures must sit in the future as
// *instants*, not on a date that was in the future when this file was written.
// Hardcoded dates make these tests a time bomb: `2026-03-01` was ahead of the
// clock once and is behind it now, and the signup window closes on a shift that
// has already started.
const inDays = (days: number, hour = 7): { date: string; start: string; end: string } => {
  const day = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  day.setUTCHours(hour, 0, 0, 0);
  const end = new Date(day.getTime() + 12 * 60 * 60 * 1000);
  const date = day.toISOString().slice(0, 10);
  return { date, start: day.toISOString(), end: end.toISOString() };
};

const DAY_ONE = inDays(3);
const DAY_TWO = inDays(4, 19);
const DAY_THREE = inDays(6, 14);

const mockShifts = [
  {
    id: 'shift-1',
    shift_date: DAY_ONE.date,
    start_time: DAY_ONE.start,
    end_time: DAY_ONE.end,
    apparatus_name: 'Engine 1',
    apparatus_unit_number: 'E1',
    apparatus_positions: ['officer', 'driver', 'firefighter'],
    attendee_count: 2,
    created_at: '2026-02-25T00:00:00Z',
    updated_at: '2026-02-25T00:00:00Z',
    organization_id: '1',
  },
  {
    id: 'shift-2',
    shift_date: DAY_TWO.date,
    start_time: DAY_TWO.start,
    end_time: DAY_TWO.end,
    attendee_count: 0,
    created_at: '2026-02-25T00:00:00Z',
    updated_at: '2026-02-25T00:00:00Z',
    organization_id: '1',
  },
];

describe('OpenShiftsTab', () => {
  const mockOnViewShift = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockTimezone.value = 'America/New_York';
    mockPermissions.granted = new Set();
    mockGetOpenShifts.mockResolvedValue(mockShifts);
    mockGetShifts.mockResolvedValue({ shifts: mockShifts, total: 2 });
    mockGetEligiblePositions.mockResolvedValue({ positions: [], is_excluded: false });
    mockSignupForShift.mockResolvedValue({});
  });

  it('should render the filter bar and info section', () => {
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);
    expect(screen.getByText('Refresh')).toBeInTheDocument();
    expect(screen.getByText(/Shifts with open seats/)).toBeInTheDocument();
  });

  it('warns on the list and in the signup dialog when the rig cannot respond', async () => {
    const down = {
      ...mockShifts[0],
      apparatus_unavailable: { status_name: 'Out of Service', since: null, reason: 'pump leak' },
    };
    mockGetOpenShifts.mockResolvedValue([down, mockShifts[1]]);
    mockGetShifts.mockResolvedValue({ shifts: [down, mockShifts[1]], total: 2 });
    const user = userEvent.setup();
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    expect(await screen.findByRole('note')).toHaveTextContent('E1 is Out of Service: pump leak');

    await user.click(nth(screen.getAllByRole('button', { name: /sign up for/i }), 0));
    expect(within(screen.getByRole('dialog')).getByRole('note')).toHaveTextContent('E1 is Out of Service: pump leak');
  });

  it('should render shifts after loading', async () => {
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(mockGetOpenShifts).toHaveBeenCalledWith(expect.anything());
    });
    // After loading, the Refresh button remains visible
    expect(screen.getByText('Refresh')).toBeInTheDocument();
  });

  it('re-reads the board when the page says a shift changed', async () => {
    // A sign-up or a cancellation in the shift panel otherwise leaves the
    // shift listed with a Sign Up button the server will refuse.
    const { rerender } = renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} refreshKey={0} />);
    await waitFor(() => expect(mockGetOpenShifts).toHaveBeenCalledTimes(1));

    rerender(<OpenShiftsTab onViewShift={mockOnViewShift} refreshKey={1} />);

    await waitFor(() => expect(mockGetOpenShifts).toHaveBeenCalledTimes(2));
  });

  it('heads a day with its own calendar date, whatever the department timezone', async () => {
    // A shift_date is a calendar day, not an instant. Padded to noon in the
    // browser's zone (UTC here) and then formatted in the department's, it
    // read as the next day for a department at UTC+14 and as the previous day
    // for one far enough west.
    mockTimezone.value = 'Pacific/Kiritimati';
    mockGetOpenShifts.mockResolvedValue([
      {
        ...mockShifts[0],
        id: 'far',
        shift_date: '2099-08-25',
        start_time: '2099-08-24T17:00:00Z',
        end_time: '2099-08-25T05:00:00Z',
      },
    ]);
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    expect(await screen.findByRole('heading', { name: 'Tuesday, August 25, 2099' })).toBeInTheDocument();
    expect(screen.queryByText(/August 26, 2099/)).not.toBeInTheDocument();
  });

  it('should render empty state when no shifts available', async () => {
    mockGetOpenShifts.mockResolvedValue([]);
    mockGetShifts.mockResolvedValue({ shifts: [], total: 0 });

    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    await waitFor(() => {
      expect(screen.getByText('No open shifts available')).toBeInTheDocument();
    });
  });

  it('should render date filter input', async () => {
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    // The date filter label "From:" is always visible
    expect(screen.getByText('From:')).toBeInTheDocument();
  });

  it('gives the date filter an explicit desktop width', () => {
    // `form-input` is w-full. Pinned with `sm:flex-none` and no width of its
    // own, that resolved against the whole row rather than the space left
    // beside the filter icon and the "From:" label — the field overflowed by
    // exactly their width and painted over the Refresh button. jsdom has no
    // layout, so the guard is on the declaration that caused it.
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);
    const input = screen.getByLabelText('Filter open shifts from date');
    expect(input.className).toMatch(/sm:w-\S+/);
  });

  it('gives the sign-up button a 44px touch target on a phone or touch screen', async () => {
    renderWithRouter(<OpenShiftsTab />);

    const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
    // The text-xs py-2 button measured about 32px tall on a phone.
    for (const button of signupButtons) expect(button).toHaveClass('touch:min-h-11');
  });

  it('offers the shift details on a phone too', async () => {
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);
    for (const button of await screen.findAllByRole('button', { name: /^Details for shift on / })) {
      expect(button).not.toHaveClass('hidden');
    }
  });

  it('submits the only non-firefighter position a member is eligible for', async () => {
    const user = userEvent.setup();
    mockGetEligiblePositions.mockImplementation((shiftId?: string) =>
      Promise.resolve({ positions: shiftId === 'shift-1' ? ['driver'] : [], is_excluded: false })
    );
    renderWithRouter(<OpenShiftsTab />);

    const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
    await user.click(nth(signupButtons, 0));

    const position = await screen.findByLabelText('Position');
    expect(position).toHaveValue('driver');
    expect(screen.getByRole('option', { name: 'Driver/Operator' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Confirm Sign Up' }));

    await waitFor(() => {
      expect(mockSignupForShift).toHaveBeenCalledWith('shift-1', { position: 'driver' });
    });
  });

  it('resets the selected position when opening shifts with disjoint eligible positions', async () => {
    const user = userEvent.setup();
    mockGetEligiblePositions.mockImplementation((shiftId?: string) => {
      const positions = shiftId === 'shift-1' ? ['driver'] : shiftId === 'shift-2' ? ['officer'] : [];
      return Promise.resolve({ positions, is_excluded: false });
    });
    renderWithRouter(<OpenShiftsTab />);

    const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
    await user.click(nth(signupButtons, 0));
    expect(await screen.findByRole('option', { name: 'Driver/Operator' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(nth(signupButtons, 1));
    const visibleOption = await screen.findByRole('option', { name: 'Officer' });
    expect(visibleOption).toBeVisible();
    expect(screen.getByLabelText('Position')).toHaveValue('officer');
    await user.click(screen.getByRole('button', { name: 'Confirm Sign Up' }));

    await waitFor(() => {
      expect(mockSignupForShift).toHaveBeenCalledWith('shift-2', { position: 'officer' });
    });
  });

  describe('when self-signup is refused', () => {
    const refuse = () =>
      mockSignupForShift.mockRejectedValue({
        isAxiosError: true,
        response: { status: 403, data: { detail: 'Insufficient permissions' } },
      });

    const signUp = async () => {
      const user = userEvent.setup();
      mockGetEligiblePositions.mockResolvedValue({ positions: ['driver'], is_excluded: false });
      renderWithRouter(<OpenShiftsTab />);
      await user.click(nth(await screen.findAllByLabelText(/^Sign up for shift on /), 0));
      await user.click(await screen.findByRole('button', { name: 'Confirm Sign Up' }));
      await waitFor(() => expect(mockSignupForShift).toHaveBeenCalled());
    };

    beforeEach(() => {
      mockCreateAssignment.mockReset();
      mockCreateAssignment.mockResolvedValue({});
    });

    it('falls back to assigning an officer who holds scheduling.assign', async () => {
      mockPermissions.granted = new Set(['scheduling.assign']);
      refuse();
      await signUp();
      await waitFor(() => expect(mockCreateAssignment).toHaveBeenCalledTimes(1));
    });

    // The outreach manager's grant seats members on a signup sheet only; the
    // first shift on this board is a duty shift, where the server refuses it.
    it('does not try an assignment on a duty shift for the sheet-only grant', async () => {
      mockPermissions.granted = new Set(['scheduling.assign_outreach']);
      refuse();
      await signUp();
      expect(mockCreateAssignment).not.toHaveBeenCalled();
    });

    // scheduling.manage does not imply scheduling.assign, so the assignment
    // would only earn a second refusal.
    it('does not try an assignment for a scheduling.manage holder', async () => {
      mockPermissions.granted = new Set(['scheduling.manage']);
      refuse();
      await signUp();
      expect(mockCreateAssignment).not.toHaveBeenCalled();
    });
  });

  // ==========================================================================
  // A shift that has already run has no seat left to fill
  // ==========================================================================
  describe('a shift that has already ended', () => {
    // A twelve-hour shift viewed two hours after it ended: the reported case,
    // where a scheduling admin was offered a live Sign Up button.
    const ended = {
      ...mockShifts[0],
      id: 'shift-ended',
      start_time: new Date(Date.now() - 14 * 60 * 60 * 1000).toISOString(),
      end_time: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      apparatus_unit_number: 'L4',
    };

    beforeEach(() => {
      mockGetOpenShifts.mockReset();
      mockGetOpenShifts.mockResolvedValue([ended]);
    });

    it('offers a scheduling admin no Sign Up button', async () => {
      mockPermissions.granted = new Set(['scheduling.manage']);
      renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

      expect(await screen.findByText('This shift has already run.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Sign up for shift on / })).not.toBeInTheDocument();
    });

    it('offers a member no Sign Up button either', async () => {
      renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

      expect(await screen.findByText('This shift has already run.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Sign up for shift on / })).not.toBeInTheDocument();
    });
  });

  // ==========================================================================
  // A seat someone already holds is one the server refuses
  // ==========================================================================
  it('names each row by its shift, and does not promise an officer review', async () => {
    const user = userEvent.setup();
    mockGetEligiblePositions.mockResolvedValue({ positions: ['firefighter'], is_excluded: false });
    renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);

    const signupButtons = await screen.findAllByRole('button', { name: /^Sign up for shift on / });
    const names = signupButtons.map((button) => button.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(mockShifts.length);
    expect(names[0]).toMatch(/\(E1\)$/);
    expect(screen.getAllByRole('button', { name: /^Details for shift on / })).toHaveLength(mockShifts.length);
    expect(screen.queryByText(/officer will review/)).not.toBeInTheDocument();

    await user.click(nth(signupButtons, 0));
    await user.click(await screen.findByRole('button', { name: 'Confirm Sign Up' }));

    await waitFor(() => {
      expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Signed up for shift');
    });
  });

  describe('positions whose seats are already taken', () => {
    beforeEach(() => {
      // This block drives `open_positions`, so it states its own default
      // rather than inheriting whatever configured the mock last.
      mockGetEligiblePositions.mockReset();
      mockGetOpenShifts.mockReset();
      mockGetOpenShifts.mockResolvedValue(mockShifts);
    });

    it('offers only the positions that still have a seat', async () => {
      const user = userEvent.setup();
      // Cleared for both; the firefighter seat is taken.
      mockGetEligiblePositions.mockResolvedValue({
        positions: ['driver', 'firefighter'],
        is_excluded: false,
        open_positions: ['driver'],
      });
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByRole('option', { name: 'Driver/Operator' })).toBeVisible();
      expect(screen.queryByRole('option', { name: 'Firefighter' })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Position')).toHaveValue('driver');
    });

    it('says the seats are taken rather than that the member is not eligible', async () => {
      const user = userEvent.setup();
      // The distinction matters: "not eligible" sends a member to a scheduling
      // admin about qualifications that are perfectly fine.
      mockGetEligiblePositions.mockResolvedValue({
        positions: ['firefighter'],
        is_excluded: false,
        open_positions: [],
      });
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByText(/Every seat you are cleared for/)).toBeVisible();
      expect(screen.queryByText(/not eligible to sign up/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Confirm Sign Up' })).not.toBeInTheDocument();
    });

    it('still says not eligible when the member is cleared for nothing', async () => {
      const user = userEvent.setup();
      mockGetEligiblePositions.mockResolvedValue({
        positions: [],
        is_excluded: false,
        open_positions: [],
      });
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByText(/not eligible to sign up/)).toBeVisible();
      expect(screen.queryByText(/Every seat you are cleared for/)).not.toBeInTheDocument();
    });

    it('falls back to the eligible list when the server does not report open seats', async () => {
      // An older backend omits `open_positions` entirely. It must behave
      // exactly as it did before the field existed, not offer nothing.
      const user = userEvent.setup();
      mockGetEligiblePositions.mockResolvedValue({ positions: ['driver'], is_excluded: false });
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for shift on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByRole('option', { name: 'Driver/Operator' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Confirm Sign Up' })).toBeVisible();
    });
  });

  // ==========================================================================
  // A failed load must not repaint the board with unfiltered shifts
  // ==========================================================================
  // App-review SCH3-F8: a load per keystroke in the date box, and whichever
  // answered last was painted, so an earlier date's shifts could win.
  describe('two loads answered out of order', () => {
    it('shows the answer for the date in the box', async () => {
      const answers: ((rows: typeof mockShifts) => void)[] = [];
      mockGetOpenShifts.mockReset();
      mockGetOpenShifts.mockImplementation(() => new Promise<typeof mockShifts>((resolve) => answers.push(resolve)));
      renderWithRouter(<OpenShiftsTab onViewShift={mockOnViewShift} />);
      await waitFor(() => expect(answers).toHaveLength(1));
      fireEvent.change(screen.getByLabelText('Filter open shifts from date'), {
        target: { value: '2099-01-01' },
      });
      await waitFor(() => expect(answers).toHaveLength(2));

      await act(async () => {
        answers[1]?.([]);
        await Promise.resolve();
      });
      expect(await screen.findByText('No open shifts available')).toBeInTheDocument();
      await act(async () => {
        answers[0]?.(mockShifts);
        await Promise.resolve();
      });

      expect(screen.getByText('No open shifts available')).toBeInTheDocument();
      expect(screen.queryByText(/Engine 1/)).not.toBeInTheDocument();
    });
  });

  describe('when the open-shift list cannot be loaded', () => {
    beforeEach(() => {
      mockGetOpenShifts.mockReset();
      mockGetShifts.mockReset();
      mockGetEligiblePositions.mockReset();
      mockGetEligiblePositions.mockResolvedValue({ positions: [], is_excluded: false });
    });

    it('shows an error instead of falling back to the plain shift list', async () => {
      // The fallback this replaces fetched a list filtered by neither open
      // seats nor the member's positions, so a failure quietly repainted the
      // board with fully-staffed shifts a member is then refused for.
      mockGetOpenShifts.mockRejectedValue(new Error('network'));
      mockGetShifts.mockResolvedValue({ shifts: mockShifts, total: 2 });
      renderWithRouter(<OpenShiftsTab />);

      expect(await screen.findByText('Could not load open shifts')).toBeVisible();
      expect(mockGetShifts).not.toHaveBeenCalled();
      expect(screen.queryByLabelText(/^Sign up for shift on /)).not.toBeInTheDocument();
    });

    it('recovers when the retry succeeds', async () => {
      const user = userEvent.setup();
      mockGetOpenShifts.mockRejectedValueOnce(new Error('network')).mockResolvedValue(mockShifts);
      renderWithRouter(<OpenShiftsTab />);

      await user.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(await screen.findAllByLabelText(/^Sign up for shift on /)).toHaveLength(mockShifts.length);
      expect(screen.queryByText('Could not load open shifts')).not.toBeInTheDocument();
    });
  });

  // ==========================================================================
  // Community outreach sheets ask for a role, not a riding position
  // ==========================================================================
  describe('outreach signup sheets', () => {
    const outreachShift = {
      id: 'shift-outreach',
      shift_date: DAY_THREE.date,
      start_time: DAY_THREE.start,
      end_time: DAY_THREE.end,
      attendee_count: 0,
      is_outreach: true,
      outreach_roles: [
        { role: 'tour_guide', label: 'Tour Guide', total: 2, filled: 2, remaining: 0 },
        { role: 'educator', label: 'Educator', total: 2, filled: 0, remaining: 2 },
      ],
      created_at: '2026-02-25T00:00:00Z',
      updated_at: '2026-02-25T00:00:00Z',
      organization_id: '1',
    };

    beforeEach(() => {
      mockGetOpenShifts.mockResolvedValue([outreachShift]);
      mockGetEligiblePositions.mockResolvedValue({ positions: ['volunteer'], is_excluded: false });
    });

    it('falls back to assigning for the sheet-only grant when self-signup is refused', async () => {
      mockPermissions.granted = new Set(['scheduling.assign_outreach']);
      mockCreateAssignment.mockReset();
      mockCreateAssignment.mockResolvedValue({});
      mockSignupForShift.mockRejectedValue({
        isAxiosError: true,
        response: { status: 403, data: { detail: 'Insufficient permissions' } },
      });
      const user = userEvent.setup();
      renderWithRouter(<OpenShiftsTab />);

      await user.click(nth(await screen.findAllByLabelText(/^Sign up for event on /), 0));
      await screen.findByLabelText('What would you like to do?');
      await user.click(screen.getByRole('button', { name: 'Confirm Sign Up' }));

      await waitFor(() => expect(mockCreateAssignment).toHaveBeenCalledTimes(1));
    });

    it('heads the card with the event and tags it as community outreach', async () => {
      mockGetOpenShifts.mockResolvedValue([
        { ...outreachShift, outreach_title: 'Station Tour for Lincoln Elementary' },
      ]);
      renderWithRouter(<OpenShiftsTab />);

      expect(await screen.findByText('Station Tour for Lincoln Elementary')).toBeInTheDocument();
      expect(screen.getByText('Community outreach')).toBeInTheDocument();
    });

    it('titles the signup dialog for an event', async () => {
      const user = userEvent.setup();
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByRole('heading', { name: 'Sign Up for Event' })).toBeInTheDocument();
    });

    it('asks what the member will do instead of which seat they will ride', async () => {
      const user = userEvent.setup();
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByLabelText('What would you like to do?')).toBeInTheDocument();
      // The crew-position picker has no business on a school visit.
      expect(screen.queryByLabelText('Position')).not.toBeInTheDocument();
    });

    it('offers only roles that still have a seat', async () => {
      const user = userEvent.setup();
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      await screen.findByLabelText('What would you like to do?');
      expect(screen.getByRole('option', { name: 'Educator (2 needed)' })).toBeVisible();
      expect(screen.queryByRole('option', { name: /Tour Guide/ })).not.toBeInTheDocument();
    });

    it('sends the chosen role with the signup', async () => {
      const user = userEvent.setup();
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      await screen.findByLabelText('What would you like to do?');
      await user.click(screen.getByRole('button', { name: 'Confirm Sign Up' }));

      await waitFor(() => {
        expect(mockSignupForShift).toHaveBeenCalledWith('shift-outreach', {
          position: 'volunteer',
          outreach_role: 'educator',
        });
      });
    });

    it('does not offer an open seat that is held for the waiting list', async () => {
      // The server refuses a direct signup for a role members are in line
      // for, so the dialog says where the seat went instead of offering it.
      const user = userEvent.setup();
      mockGetOpenShifts.mockResolvedValue([
        {
          ...outreachShift,
          outreach_roles: [{ role: 'educator', label: 'Educator', total: 1, filled: 0, remaining: 1, waiting: 1 }],
        },
      ]);
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByText(/held for members on its waiting list/)).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Confirm Sign Up' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('What would you like to do?')).not.toBeInTheDocument();
    });

    it('falls back to the position picker when every role is taken', async () => {
      // A fully staffed sheet has no role to offer; the shift is still an
      // ordinary open shift and must not render an empty picker.
      const user = userEvent.setup();
      mockGetOpenShifts.mockResolvedValue([
        {
          ...outreachShift,
          outreach_roles: [{ role: 'educator', label: 'Educator', total: 1, filled: 1, remaining: 0 }],
        },
      ]);
      renderWithRouter(<OpenShiftsTab />);

      const signupButtons = await screen.findAllByLabelText(/^Sign up for event on /);
      await user.click(nth(signupButtons, 0));

      expect(await screen.findByLabelText('Position')).toBeInTheDocument();
      expect(screen.queryByLabelText('What would you like to do?')).not.toBeInTheDocument();
    });
  });
});

describe('OpenShiftsTab on a shift the member is already on', () => {
  const seat = (userId: string) => ({
    assignment_id: `a-${userId}`,
    user_id: userId,
    user_name: 'Someone',
    position: 'firefighter',
    status: 'assigned',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTimezone.value = 'America/New_York';
    mockPermissions.granted = new Set();
    mockGetEligiblePositions.mockResolvedValue({ positions: [], is_excluded: false });
    mockGetOpenShifts.mockReset();
    mockGetOpenShifts.mockResolvedValue([
      { ...mockShifts[0], id: 'mine', roster: [seat('user-1')] },
      { ...mockShifts[1], id: 'theirs', roster: [seat('user-2')] },
    ]);
  });

  it('says the member is signed up instead of offering the shift again', async () => {
    renderWithRouter(<OpenShiftsTab onViewShift={vi.fn()} />);

    expect(await screen.findByText(/You.re signed up/)).toBeInTheDocument();
    // Only the shift somebody else holds still offers a signup.
    expect(screen.getAllByRole('button', { name: /^Sign up for shift on/ })).toHaveLength(1);
  });
});

describe('OpenShiftsTab opened by a dashboard staffing tile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTimezone.value = 'America/New_York';
    mockPermissions.granted = new Set();
    mockGetEligiblePositions.mockResolvedValue({ positions: [], is_excluded: false });
    mockGetOpenShifts.mockReset();
    // The server applies the filter, before its cap on how many it reads.
    mockGetOpenShifts.mockImplementation((params: { platoon?: string }) =>
      Promise.resolve(
        [
          { ...mockShifts[0], platoon: 'A' },
          { ...mockShifts[1], platoon: 'B', apparatus_unit_number: 'T9' },
        ].filter((shift) => !params.platoon || shift.platoon === params.platoon)
      )
    );
    window.history.replaceState({}, '', '/scheduling?tab=open-shifts&platoon=A&horizon_days=14');
  });
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('asks for the tile’s days and lists its platoon, until cleared', async () => {
    const user = userEvent.setup();
    renderWithRouter(<OpenShiftsTab />);

    expect(await screen.findByText('E1')).toBeInTheDocument();
    expect(screen.queryByText('T9')).not.toBeInTheDocument();
    expect(screen.getByText('Filtered to Platoon A, next 14 days')).toBeInTheDocument();
    expect(mockGetOpenShifts).toHaveBeenCalledWith({
      start_date: undefined,
      end_date: addCalendarDays(getTodayLocalDate('America/New_York'), 13),
      platoon: 'A',
      horizon_days: 14,
    });

    await user.click(screen.getByRole('button', { name: 'Clear filter' }));

    expect(await screen.findByText('T9')).toBeInTheDocument();
    expect(mockGetOpenShifts).toHaveBeenLastCalledWith({ start_date: undefined });
  });

  it('asks for nothing when the From date is past the filtered days', async () => {
    renderWithRouter(<OpenShiftsTab />);
    await screen.findByText('E1');
    mockGetOpenShifts.mockClear();

    fireEvent.change(screen.getByLabelText('Filter open shifts from date'), {
      target: { value: addCalendarDays(getTodayLocalDate('America/New_York'), 20) },
    });

    expect(await screen.findByText(/No open shifts match the filter/)).toBeInTheDocument();
    expect(mockGetOpenShifts).not.toHaveBeenCalled();
  });
});
