import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { ShiftDetailPanel } from './ShiftDetailPanel';
import { schedulingService } from '../../modules/scheduling/services/api';
import toast from 'react-hot-toast';

const shift = {
  id: 'shift-1',
  organization_id: 'org-1',
  shift_date: '2020-01-01',
  start_time: '2020-01-01T08:00:00Z',
  end_time: '2020-01-01T16:00:00Z',
  status: 'scheduled',
  is_finalized: false,
  shift_officer_id: 'user-1',
  positions: [],
};

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getShiftAssignments: vi.fn().mockResolvedValue([]),
    getTraineeReportRequirement: vi.fn().mockResolvedValue({ required: false, missing: [], can_override: false }),
    getShiftPreShiftWork: vi.fn().mockResolvedValue([]),
    getMyAttendance: vi.fn().mockResolvedValue(null),
    getShiftAttendance: vi.fn().mockResolvedValue([]),
    getShift: vi.fn().mockResolvedValue(null),
    getShiftCalls: vi.fn().mockResolvedValue([]),
    getShiftHandoff: vi.fn().mockResolvedValue(null),
    getEligiblePositions: vi.fn().mockResolvedValue({ positions: ['firefighter'], is_excluded: false }),
    getUnavailableMembers: vi.fn().mockResolvedValue([]),
    getLeaveRequestedMembers: vi.fn().mockResolvedValue([]),
    signupForShift: vi.fn().mockResolvedValue({}),
    openLateSignup: vi.fn().mockResolvedValue({}),
    closeLateSignup: vi.fn().mockResolvedValue({}),
    confirmAssignment: vi.fn().mockResolvedValue({}),
    declineAssignment: vi.fn().mockResolvedValue({}),
    checkIn: vi.fn().mockResolvedValue({}),
    checkOut: vi.fn().mockResolvedValue({}),
    updateAssignment: vi.fn().mockResolvedValue({}),
    deleteShift: vi.fn().mockResolvedValue(undefined),
    withdrawSignup: vi.fn().mockResolvedValue({}),
    createAssignment: vi.fn().mockResolvedValue({}),
    updateShift: vi.fn(),
  },
}));

// Hoisted so a test can restore it after making the lookup fail. The default is
// one *incomplete* end-of-shift draft, which is what most of this file relies on.
const DEFAULT_CHECKLISTS = vi.hoisted(() => [
  {
    templateId: 'end-check',
    templateName: 'End check',
    checkTiming: 'end_of_shift',
    // Exercise defensive frontend handling of stale/mismatched API data:
    // an incomplete draft can never become complete just because this flag
    // was true.
    isCompleted: true,
    overallStatus: 'incomplete',
    totalItems: 2,
    completedItems: 1,
    failedItems: 0,
  },
]);

// Equipment-check calls moved to modules/inventory when checklists
// became an Inventory feature; the scheduling service re-exports it.
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getShiftChecklists: vi.fn().mockResolvedValue(DEFAULT_CHECKLISTS),
  },
}));

vi.mock('../../modules/scheduling/store/schedulingStore', () => ({
  // Callable with or without a selector, as the real store is: components
  // that read a single action (useSignupWindow reads `loadSettings`) pass one,
  // and a mock that ignored it handed them the whole state object instead.
  useSchedulingStore: (selector?: (s: typeof schedulingStoreState) => unknown) =>
    selector ? selector(schedulingStoreState) : schedulingStoreState,
}));

const schedulingStoreState = vi.hoisted(() => ({
  apparatus: [],
  loadApparatus: vi.fn(),
  // Edit mode reads these; the other suites never open it.
  shiftApparatus: [],
  loadShiftApparatus: vi.fn(),
  members: [],
  loadMembers: vi.fn(),
  platoonsEnabled: false,
  requireEndOfShiftChecks: true,
  // 'incidents' is not one of the three real modes (detailed | count_only |
  // off). It passed only because the panel compared against 'count_only' and
  // nothing else, so it would have gone green under a broken gate too.
  callTrackingMode: 'detailed',
  signupClosesMinutesBefore: 0,
  lateSignupGraceMinutes: 60,
  settingsLoaded: true,
  loadSettings: vi.fn(),
}));

// Which permissions the viewer holds, settable per test. The signup window is
// actor-relative — a `scheduling.manage` holder is never bounded by it — so a
// blanket `() => true` cannot exercise the officer path at all.
const grantedPermissions = vi.hoisted(() => ({ current: null as string[] | null }));

vi.mock('../../stores/authStore', () => {
  // Callable and carrying getState, as the real store is: consumers that read
  // it outside React (the org-scoped scheduling settings cache) use the latter.
  const state = () => ({
    user: { id: 'user-1' },
    checkPermission: (permission: string) =>
      grantedPermissions.current === null || grantedPermissions.current.includes(permission),
  });
  // Selector-aware, as the real store is: DriverBlockedDialog reads a single
  // action (`useAuthStore((s) => s.checkPermission)`), and a mock that ignored
  // the selector handed it the whole state object instead.
  return {
    useAuthStore: Object.assign(
      (selector?: (s: ReturnType<typeof state>) => unknown) => (selector ? selector(state()) : state()),
      { getState: state }
    ),
  };
});

vi.mock('../../modules/apparatus/services/api', () => ({
  driverExceptionService: {
    approvers: vi.fn().mockResolvedValue([]),
    request: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('../../hooks/useRanks', () => ({ useRanks: () => ({ ranks: [], loading: false }) }));
// The department is on Eastern time, so the night the clocks go back is real.
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../hooks/useOverlaySurface', () => ({ useOverlaySurface: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

describe('ShiftDetailPanel, app review B19 pass 7', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.updateShift).mockReset();
    vi.mocked(schedulingService.updateShift).mockImplementation((_id, payload) =>
      Promise.resolve({ ...shift, ...payload } as never)
    );
  });

  // Rolling the end forward by 24 UTC hours put a 19:00 to 07:00 shift on the
  // night the clocks go back at 06:00 the next morning.
  it('keeps an overnight end at its own wall-clock time across a clock change', async () => {
    // The night before, 19:00 to 07:00 Eastern; the edit moves it a day on,
    // onto the night the clocks change.
    const overnight = {
      ...shift,
      shift_date: '2099-10-30',
      start_time: '2099-10-30T23:00:00Z',
      end_time: '2099-10-31T11:00:00Z',
    };
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={overnight as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /^Edit$/ }));
    fireEvent.change(screen.getByLabelText(/ Date$/), { target: { value: '2099-10-31' } });
    await user.click(screen.getByRole('button', { name: /^Save$/ }));

    const payload = vi.mocked(schedulingService.updateShift).mock.lastCall?.[1] as Record<string, unknown>;
    expect(new Date(payload.end_time as string).toISOString()).toBe('2099-11-01T12:00:00.000Z');
  });

  // The form holds one date and two clock times, so an end rebuilt from them
  // cut a two-day shift down to one on a save that only touched the notes,
  // and on a signup sheet the server refuses a time that leaves its event's.
  it('sends no date or times when only the notes were edited', async () => {
    const twoDays = {
      ...shift,
      shift_date: '2099-10-09',
      start_time: '2099-10-09T13:00:00Z',
      end_time: '2099-10-10T21:00:00Z',
    };
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={twoDays as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /^Edit$/ }));
    await user.click(screen.getByRole('button', { name: /^Save$/ }));

    const payload = vi.mocked(schedulingService.updateShift).mock.lastCall?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('shift_date');
    expect(payload).not.toHaveProperty('start_time');
    expect(payload).not.toHaveProperty('end_time');
    expect(payload).toHaveProperty('notes');
  });

  // A failed crew load left the list empty, and the panel said "No crew
  // assigned yet" and invited a sign-up on a shift that may be full.
  it('says the crew could not be loaded instead of that nobody is on it', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/crew could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No crew assigned yet')).not.toBeInTheDocument();
    // Close-out offers hours for the crew it lists; with no crew it offers none.
    expect(screen.queryByRole('button', { name: 'Close out shift' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No crew assigned yet')).toBeInTheDocument();
  });

  // A shift with apparatus seats draws the crew board instead of the list, and
  // the board drew every seat as open when the crew had not loaded.
  it('says the crew could not be loaded instead of drawing every seat as open', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockRejectedValueOnce(new Error('Server error'));
    const seated = {
      ...shift,
      apparatus_positions: [
        { position: 'driver', required: true },
        { position: 'officer', required: true },
      ],
    };
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={seated as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/crew could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('Open position')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findAllByText('Open position')).toHaveLength(2);
  });
});

// App review B19 pass 8 (SCH2-61): the edit form's labels were not tied to
// their controls, so a screen reader announced an unnamed date box, two
// "Time hour" pickers that could not be told apart, and unnamed selects.
describe('ShiftDetailPanel edit form, app review B19 pass 8', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    schedulingStoreState.shiftApparatus = [{ id: 'ap-1', unit_number: 'E-1', name: 'Engine 1' }] as never;
  });

  afterEach(() => {
    schedulingStoreState.shiftApparatus = [];
  });

  it('names every control by its label', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={{ ...shift, shift_date: '2099-01-01' } as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /^Edit$/ }));

    expect(screen.getByLabelText('Shift Date')).toHaveAttribute('type', 'date');
    expect(screen.getByRole('combobox', { name: 'Start Time hour' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'End Time hour' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Apparatus' })).toBeInTheDocument();
    expect(screen.getByLabelText('Color')).toHaveAttribute('type', 'color');
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Shift Officer' })).toBeInTheDocument();
  });

  // SCH2-64: the owner decision of 2026-12-05 calls an outreach sheet an
  // event in the edit form; its heading still said "Edit Shift".
  it('heads the edit form of an outreach sheet Edit Event', async () => {
    const user = userEvent.setup();
    const tour = { ...shift, shift_date: '2099-01-01', is_outreach: true, outreach_title: 'Station Tour' };
    renderWithRouter(<ShiftDetailPanel shift={tour as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /^Edit$/ }));

    expect(screen.getByRole('heading', { name: 'Edit Event' })).toBeInTheDocument();
  });
});

// Defects reported from a recording of the shift panel, 2026-12-19.
describe('ShiftDetailPanel, a shift the member may not view', () => {
  const refusal = { response: { status: 403, data: { detail: 'You are not eligible to view this shift' } } };

  beforeEach(() => {
    vi.mocked(toast.error).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockRejectedValue(refusal);
    vi.mocked(schedulingService.getShiftCalls).mockReset();
    vi.mocked(schedulingService.getShiftCalls).mockRejectedValue(refusal);
  });

  afterEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getShiftCalls).mockReset();
    vi.mocked(schedulingService.getShiftCalls).mockResolvedValue([]);
  });

  // The tile read "Crew 0 assigned" beside a section saying the crew could not
  // be loaded: a count the panel did not have.
  it('does not claim a crew count it could not load', async () => {
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/crew could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 assigned/)).not.toBeInTheDocument();
    expect(screen.getByText('Not loaded')).toBeInTheDocument();
  });

  // The panel's load and the calls section's load each toasted the same
  // refusal, so one refused shift stacked identical toasts.
  it('reports the refusal once, not once per section', async () => {
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    // Both loads have reported: the panel's and the calls section's.
    await waitFor(() => expect(vi.mocked(toast.error).mock.calls.length).toBeGreaterThanOrEqual(2));
    const calls = vi.mocked(toast.error).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // react-hot-toast shows one toast per id; every report of this refusal
    // must carry the same one.
    const ids = new Set(calls.map((c) => (c[1] as { id?: string } | undefined)?.id));
    expect(ids).toEqual(new Set(['shift-load:shift-1']));
  });
});

// The backend grants a seat from rank, qualifications, completed training and
// the department's open positions — never from a member's permission
// positions — so the copy sent members to check the wrong thing.
describe('ShiftDetailPanel, no seat the member may take', () => {
  const future = {
    ...shift,
    shift_date: '2099-06-01',
    start_time: '2099-06-01T12:00:00Z',
    end_time: '2099-06-01T20:00:00Z',
    shift_officer_id: 'someone-else',
  };

  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getEligiblePositions).mockReset();
    vi.mocked(schedulingService.getEligiblePositions).mockResolvedValue({ positions: [], is_excluded: false });
  });

  afterEach(() => {
    vi.mocked(schedulingService.getEligiblePositions).mockReset();
    vi.mocked(schedulingService.getEligiblePositions).mockResolvedValue({
      positions: ['firefighter'],
      is_excluded: false,
    });
  });

  it('names rank, qualifications and completed training on the sign-up card', async () => {
    renderWithRouter(<ShiftDetailPanel shift={future as never} onClose={vi.fn()} />);

    const note = await screen.findByText(/No position on this shift matches/);
    expect(note).toHaveTextContent(/your rank, qualifications or completed training/);
    expect(note).not.toHaveTextContent(/rank and positions/);
  });

  it('names rank, qualifications and completed training under the crew board', async () => {
    const seated = { ...future, apparatus_positions: [{ position: 'driver', required: true }] };
    renderWithRouter(<ShiftDetailPanel shift={seated as never} onClose={vi.fn()} />);

    const note = await screen.findByText(/None of the open seats match/);
    expect(note).toHaveTextContent(/your rank, qualifications or completed training/);
    expect(note).not.toHaveTextContent(/rank and positions/);
  });
});

// At 390px the roster row put the name, the status badge, Remove and the
// notes button on one line, and the name truncated to "Lt. …".
describe('ShiftDetailPanel crew roster row on a phone', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
      {
        id: 'a-1',
        user_id: 'user-2',
        shift_id: 'shift-1',
        position: 'firefighter',
        status: 'assigned',
        user_name: 'Lt. Morgan Alexandra Fitzgerald-Hughes',
        notes: 'Covering for Engine 3',
      },
    ] as never);
  });

  it('lets the name wrap, and lets the row wrap so the actions go beneath it', async () => {
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    const name = await screen.findByText(/Lt\. Morgan Alexandra Fitzgerald-Hughes/);
    expect(name).not.toHaveClass('truncate');
    expect(name).toHaveClass('wrap-break-word');
    const row = screen.getByTestId('crew-roster-row');
    expect(row).toContainElement(name);
    expect(row).toHaveClass('flex-wrap');
    // The notes take a line of their own rather than a third column.
    expect(screen.getByText('Covering for Engine 3')).toHaveClass('basis-full');
  });

  it('does the same on a crew board seat', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
      {
        id: 'a-1',
        user_id: 'user-2',
        shift_id: 'shift-1',
        position: 'driver',
        status: 'assigned',
        user_name: 'Lt. Morgan Alexandra Fitzgerald-Hughes',
      },
    ] as never);
    const seated = { ...shift, apparatus_positions: [{ position: 'driver', required: true }] };
    renderWithRouter(<ShiftDetailPanel shift={seated as never} onClose={vi.fn()} />);

    const name = await screen.findByText(/Lt\. Morgan Alexandra Fitzgerald-Hughes/);
    expect(name).not.toHaveClass('truncate');
    expect(name).toHaveClass('wrap-break-word');
    const seat = screen.getByTestId('crew-board-seat');
    expect(seat).toContainElement(name);
    expect(seat).toHaveClass('flex-wrap');
  });

  it("shows a seat holder's notes, which is where an officer override is recorded", async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
      {
        id: 'a-1',
        user_id: 'user-2',
        shift_id: 'shift-1',
        position: 'driver',
        status: 'assigned',
        user_name: 'Jordan Pike',
        notes: '[Seated with officer override] Only rope-qualified member on tonight',
      },
    ] as never);
    const seated = { ...shift, apparatus_positions: [{ position: 'driver', required: true }] };
    renderWithRouter(<ShiftDetailPanel shift={seated as never} onClose={vi.fn()} />);

    const seat = await screen.findByTestId('crew-board-seat');
    expect(seat).toHaveTextContent('[Seated with officer override] Only rope-qualified member on tonight');
  });
});
