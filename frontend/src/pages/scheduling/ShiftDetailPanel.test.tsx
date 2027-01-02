import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { DRIVER_NOT_QUALIFIED_CODE, SEAT_NOT_GRANTED_CODE, SEAT_REQUIREMENT_NOT_MET_CODE } from '../../constants/enums';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { ShiftDetailPanel } from './ShiftDetailPanel';
import { schedulingService } from '../../modules/scheduling/services/api';
import { medicalScreeningService } from '../../modules/medical-screening/services/api';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import { formatTime, getTodayLocalDate } from '../../utils/dateFormatting';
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
    getCloseoutState: vi.fn().mockResolvedValue({ pass_down_notes: null }),
    getEligiblePositions: vi.fn().mockResolvedValue({ positions: ['firefighter'], is_excluded: false }),
    getUnavailableMembers: vi.fn().mockResolvedValue([]),
    getLeaveRequestedMembers: vi.fn().mockResolvedValue([]),
    getTrainingSeatOnlyMembers: vi.fn().mockResolvedValue([]),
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
    deleteAssignment: vi.fn().mockResolvedValue(undefined),
  },
}));

// Every module is on unless a test says otherwise.
const modulesOn = vi.hoisted(() => ({ medicalScreening: true }));
vi.mock('../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isModuleOn: (key: string) => key !== 'medical_screening' || modulesOn.medicalScreening,
    isLoading: false,
  }),
}));

// Nothing on a shift needs medical clearance unless a test says so.
vi.mock('../../modules/medical-screening/services/api', () => ({
  medicalScreeningService: {
    getShiftClearance: vi.fn().mockResolvedValue({ enforcement: 'off', seats: [] }),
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
// The signed-in account's is_active: false only for a suspended member whose
// department lets them sign in.
const viewerActive = vi.hoisted(() => ({ current: true }));
const viewerStation = vi.hoisted(() => ({ current: undefined as { id: string } | undefined }));

vi.mock('../../stores/authStore', () => {
  // Callable and carrying getState, as the real store is: consumers that read
  // it outside React (the org-scoped scheduling settings cache) use the latter.
  const state = () => ({
    user: { id: 'user-1', is_active: viewerActive.current, station: viewerStation.current },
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
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../hooks/useOverlaySurface', () => ({ useOverlaySurface: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

describe('ShiftDetailPanel close-out equipment checks', () => {
  it('keeps an incomplete end-of-shift draft outstanding and close-out disabled', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    expect(screen.getByText(/1 end-of-shift checklist still pending/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close out shift' })).toBeDisabled();
    // The blocking row above already reports the pending checklist; the
    // "Noted on the record" group must not then claim none applies.
    expect(screen.queryByText('No end-of-shift equipment checklist applies to this shift')).not.toBeInTheDocument();
  });

  it('says when no end-of-shift checklist applies, rather than leaving the row out', async () => {
    // A ladder shift in a department with only an engine checklist: before
    // this the equipment row vanished and the section looked complete.
    vi.mocked(equipmentCheckService.getShiftChecklists).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    expect(screen.getByText('No end-of-shift equipment checklist applies to this shift')).toBeInTheDocument();
    expect(screen.queryByText(/checklist still pending/)).not.toBeInTheDocument();
  });
});

/**
 * The checklist lookup failing, which is not the same as no checks outstanding.
 *
 * `getShiftChecklists` wants `inventory.check_view` or `inventory.check_submit`,
 * and `scheduling.manage` implies neither — so it 403s for an ordinary
 * scheduling officer. The panel used to substitute `[]`, which reads as "nothing
 * pending": the warning disappeared, the override control disappeared with it,
 * and a department that blocks on those checks had the server refuse every
 * finalize with nothing on screen to explain why.
 */
describe('ShiftDetailPanel when the equipment check status cannot be read', () => {
  beforeEach(() => {
    vi.mocked(equipmentCheckService.getShiftChecklists).mockRejectedValue(new Error('403'));
  });

  afterEach(() => {
    vi.mocked(equipmentCheckService.getShiftChecklists).mockResolvedValue(DEFAULT_CHECKLISTS);
  });

  it('says the status is unknown rather than reporting nothing outstanding', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    expect(screen.getByText(/could not be read/)).toBeInTheDocument();
    // Never silence: an absent answer presented as zero is the failure this
    // whole series keeps re-finding, and it is what the empty list produced.
    expect(screen.queryByText(/checklist still pending/)).not.toBeInTheDocument();
  });

  it('still offers the override, because the server may refuse', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    expect(screen.getByLabelText(/Finalize anyway/)).toBeInTheDocument();
  });

  it('does not block close-out on a status nobody could read', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    // Offered, not demanded. The server consults these checks only when the
    // department enables them and is the authority either way; refusing here
    // would shut an officer out of a close-out the API would have accepted —
    // a worse failure than the one being fixed, and one an earlier attempt at
    // this introduced.
    expect(screen.getByRole('button', { name: 'Close out shift' })).toBeEnabled();
  });

  it('will not send an override with no reason on it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));
    await user.click(screen.getByLabelText(/Finalize anyway/));

    // `handleFinalize` drops an empty `override_reason`, so the audit event
    // would record the checks bypassed with `null` where the screen promised a
    // reason. Ticking the box is what makes the reason mandatory — not the
    // checks being known-incomplete, which is why an unknown status reaches
    // this branch at all.
    expect(screen.getByRole('button', { name: 'Close out shift' })).toBeDisabled();
  });
});

/**
 * Closing out a shift that ended earlier today.
 *
 * `isPast` is day-granular — `shift_date < today` — while the server's
 * `finalize_shift` accepts anything whose end has passed. A shift that ended at
 * 06:00 this morning therefore had no close-out button until tomorrow, and the
 * close-out queue, which judges the same instant the server does, lists it
 * today: a queue row whose destination offers no way to do the job.
 */
describe('ShiftDetailPanel close-out on a shift that ended today', () => {
  const today = new Date().toISOString().slice(0, 10);

  const endedHoursAgo = (hours: number) => ({
    ...shift,
    shift_date: today,
    start_time: new Date(Date.now() - (hours + 8) * 60 * 60_000).toISOString(),
    end_time: new Date(Date.now() - hours * 60 * 60_000).toISOString(),
  });

  it('offers close-out once the shift has ended, not once the day has', async () => {
    renderWithRouter(<ShiftDetailPanel shift={endedHoursAgo(3) as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Close out shift' })).toBeInTheDocument();
  });

  it('still withholds it while the crew is out', async () => {
    renderWithRouter(<ShiftDetailPanel shift={endedHoursAgo(-2) as never} onClose={vi.fn()} />);

    // Something has rendered, so the absence below is the gate and not a
    // panel that simply has not painted yet.
    await screen.findByRole('button', { name: 'Close panel' });
    expect(screen.queryByRole('button', { name: 'Close out shift' })).not.toBeInTheDocument();
  });
});

/**
 * The crew board offers a seat only when the member can actually take it.
 *
 * Before this, every open seat carried a "Sign myself up" button and the
 * signup endpoint answered 403 — the button was an invitation the server
 * could only refuse.
 */
describe('ShiftDetailPanel crew board signup gating', () => {
  const crewShift = {
    ...shift,
    // Far future so the panel does not treat this as a past shift, which
    // suppresses every signup button on its own and would hide the defect.
    shift_date: '2099-01-01',
    start_time: '2099-01-01T08:00:00Z',
    end_time: '2099-01-01T16:00:00Z',
    apparatus_positions: [
      { position: 'driver', required: true },
      { position: 'ems', required: true },
    ],
  };

  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);

  beforeEach(() => {
    mockEligibility.mockReset();
  });

  it('offers only the seat the member is cleared for', async () => {
    mockEligibility.mockResolvedValue({ positions: ['ems'], is_excluded: false });

    renderWithRouter(<ShiftDetailPanel shift={crewShift as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Sign myself up as EMT' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign myself up as Driver/Operator' })).not.toBeInTheDocument();
  });

  it('says why when no open seat is theirs to take', async () => {
    mockEligibility.mockResolvedValue({ positions: [], is_excluded: false });

    renderWithRouter(<ShiftDetailPanel shift={crewShift as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/None of the open seats match your rank/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
  });

  it('still offers the seats when the eligibility lookup fails', async () => {
    // Fail open on the affordance: the endpoint is the real gate, and taking
    // self-signup away from everyone over a network blip is the worse outcome.
    mockEligibility.mockRejectedValue(new Error('network down'));

    renderWithRouter(<ShiftDetailPanel shift={crewShift as never} onClose={vi.fn()} />);

    expect(await screen.findAllByRole('button', { name: /Sign myself up/ })).toHaveLength(2);
    expect(screen.queryByText(/None of the open seats match your rank/)).not.toBeInTheDocument();
  });

  it('withholds a seat the member is cleared for but somebody already holds', async () => {
    // Cleared for both; the driver's seat is taken. Offering it produced a
    // signup refusal worded as a race that had not happened.
    mockEligibility.mockResolvedValue({
      positions: ['driver', 'ems'],
      is_excluded: false,
      open_positions: ['ems'],
    });

    renderWithRouter(<ShiftDetailPanel shift={crewShift as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Sign myself up as EMT' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign myself up as Driver/Operator' })).not.toBeInTheDocument();
  });

  it('offers every cleared seat when the server does not report open ones', async () => {
    // A backend predating `open_positions` must behave exactly as before.
    mockEligibility.mockResolvedValue({ positions: ['driver', 'ems'], is_excluded: false });

    renderWithRouter(<ShiftDetailPanel shift={crewShift as never} onClose={vi.fn()} />);

    expect(await screen.findAllByRole('button', { name: /Sign myself up/ })).toHaveLength(2);
  });
});

/**
 * Signup closes when the shift starts, and leadership can reopen one shift.
 *
 * Nothing compared a shift's start against the clock before this: a member
 * could put themselves on a 06:00 shift at 16:00 the same day, and the roster
 * accepted it.
 */
describe('ShiftDetailPanel signup window', () => {
  const startedShift = () => ({
    ...shift,
    shift_date: new Date().toISOString().slice(0, 10),
    start_time: new Date(Date.now() - 60 * 60_000).toISOString(),
    end_time: new Date(Date.now() + 11 * 60 * 60_000).toISOString(),
  });

  const mockGetShift = vi.mocked(schedulingService.getShift);
  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);
  const mockOpen = vi.mocked(schedulingService.openLateSignup);
  const mockClose = vi.mocked(schedulingService.closeLateSignup);

  beforeEach(() => {
    // Reset and re-install the defaults this block depends on rather than
    // inheriting whatever a neighbouring block left behind (pitfall #28).
    mockEligibility.mockReset();
    mockEligibility.mockResolvedValue({ positions: ['firefighter'], is_excluded: false });
    mockOpen.mockReset();
    mockOpen.mockResolvedValue({} as never);
    mockClose.mockReset();
    mockClose.mockResolvedValue({} as never);
    // An officer, deliberately without scheduling.manage. The blanket-true
    // default makes the viewer a manager, and a manager is never bounded by
    // the window, so the reopen banner is not offered to them at all — these
    // cases would have been exercising the one actor the feature is not for.
    grantedPermissions.current = ['scheduling.assign'];
    // Stated here so the one test below that installs a shift has a default to
    // return to. `vi.clearAllMocks()` would not undo it (pitfall #28), and
    // this block's reopened shift leaked into every describe after it.
    mockGetShift.mockReset();
    mockGetShift.mockResolvedValue(null as never);
  });

  afterEach(() => {
    grantedPermissions.current = null;
    mockGetShift.mockReset();
    mockGetShift.mockResolvedValue(null as never);
  });

  it('does not offer a scheduling admin a window to reopen', async () => {
    // `rosterLocked` exempts a manager and `signupClosedReason` returns null
    // for one, so the banner's own conditions cannot withhold it — leaving
    // `memberSignupClosed` to render it, and the bounded endpoint to refuse
    // the click. `!canManage` has to be its own gate, as the endpoint's
    // contract ("not offered to scheduling.manage") already said.
    grantedPermissions.current = ['scheduling.assign', 'scheduling.manage'];
    renderWithRouter(<ShiftDetailPanel shift={startedShift() as never} onClose={vi.fn()} />);

    await screen.findByText('Crew Roster');
    expect(screen.queryByText('Signup is closed for this shift')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reopen for/ })).not.toBeInTheDocument();
  });

  it('offers leadership a way to reopen a shift that has started', async () => {
    renderWithRouter(<ShiftDetailPanel shift={startedShift() as never} onClose={vi.fn()} />);

    expect(await screen.findByText('Signup is closed for this shift')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reopen for 30 min' })).toBeInTheDocument();
  });

  it('reopens for the number of minutes the officer picked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={startedShift() as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Reopen for 30 min' }));

    expect(mockOpen).toHaveBeenCalledWith('shift-1', 30);
  });

  it('refreshes its own shift state after reopening, not just the board', async () => {
    // `onRefresh` bumps the board's key; the panel renders its own `shift`
    // state, so without a refetch the toast said reopened and the banner
    // carried on saying closed until the drawer was reopened.
    const user = userEvent.setup();
    mockGetShift.mockResolvedValue({
      ...startedShift(),
      late_signup_until: new Date(Date.now() + 30 * 60_000).toISOString(),
    } as never);

    renderWithRouter(<ShiftDetailPanel shift={startedShift() as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Reopen for 30 min' }));

    expect(await screen.findByText(/Late signup is open until/)).toBeInTheDocument();
  });

  it('shows the capped deadline, not a stale window that outruns it', async () => {
    // A reopening stored before the roster deadline existed can sit far past
    // it. The server honours it only up to the deadline, so displaying the raw
    // column told the officer members could claim until tomorrow while the API
    // stopped accepting them in an hour. The roster deadline has NOT passed
    // here — that is the case the banner still renders, and the only thing
    // that distinguishes the two is the time it prints.
    const stale = {
      ...startedShift(),
      late_signup_until: new Date(Date.now() + 30 * 60 * 60_000).toISOString(),
    };
    // end_time is +11h and the default grace is 60 minutes.
    const capped = formatTime(new Date(Date.now() + 12 * 60 * 60_000).toISOString(), 'UTC');
    const raw = formatTime(stale.late_signup_until, 'UTC');
    expect(capped).not.toBe(raw);

    renderWithRouter(<ShiftDetailPanel shift={stale as never} onClose={vi.fn()} />);

    expect(await screen.findByText(new RegExp(`Late signup is open until\\s*${capped}`))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(raw))).not.toBeInTheDocument();
  });

  it('shows the live window and closes it on request', async () => {
    const user = userEvent.setup();
    const reopened = {
      ...startedShift(),
      late_signup_until: new Date(Date.now() + 15 * 60_000).toISOString(),
    };
    renderWithRouter(<ShiftDetailPanel shift={reopened as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/Late signup is open until/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close it now' }));

    expect(mockClose).toHaveBeenCalledWith('shift-1');
  });
});

describe('ShiftDetailPanel assign controls past the grace', () => {
  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);

  beforeEach(() => {
    mockEligibility.mockReset();
    mockEligibility.mockResolvedValue({ positions: ['firefighter'], is_excluded: false });
    // An officer, deliberately without scheduling.manage: a manager is never
    // bounded, so they would keep the controls in both cases below.
    grantedPermissions.current = ['scheduling.assign'];
  });

  afterEach(() => {
    grantedPermissions.current = null;
  });

  const shiftStartedAgo = (minutes: number) => ({
    ...shift,
    shift_date: new Date().toISOString().slice(0, 10),
    start_time: new Date(Date.now() - minutes * 60_000).toISOString(),
    end_time: new Date(Date.now() + 60 * 60_000).toISOString(),
  });

  it('keeps "Assign someone" inside the officer grace period', async () => {
    renderWithRouter(<ShiftDetailPanel shift={shiftStartedAgo(30) as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: /Assign someone/ })).toBeInTheDocument();
  });

  it('withdraws it past the grace, where create_assignment refuses too', async () => {
    // Leaving the form enabled only makes the officer fill it in to earn an
    // error the server was always going to return.
    renderWithRouter(<ShiftDetailPanel shift={shiftStartedAgo(180) as never} onClose={vi.fn()} />);

    await screen.findByText('Signup is closed for this shift');
    expect(screen.queryByRole('button', { name: /Assign someone/ })).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel "Assign someone" and the assign grant', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getEligiblePositions).mockReset();
    vi.mocked(schedulingService.getEligiblePositions).mockResolvedValue({
      positions: ['firefighter'],
      is_excluded: false,
    });
  });

  afterEach(() => {
    grantedPermissions.current = null;
  });

  const upcoming = {
    ...shift,
    shift_officer_id: 'someone-else',
    shift_date: '2099-01-01',
    start_time: '2099-01-01T08:00:00Z',
    end_time: '2099-01-01T16:00:00Z',
  };

  it('is offered to a holder of scheduling.assign', async () => {
    grantedPermissions.current = ['scheduling.assign'];
    renderWithRouter(<ShiftDetailPanel shift={upcoming as never} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Assign someone/ })).toBeInTheDocument();
  });

  // Creating an assignment needs scheduling.assign or being the shift's
  // officer, and scheduling.manage implies neither.
  it('is not offered to a scheduling.manage holder without it', async () => {
    grantedPermissions.current = ['scheduling.manage'];
    renderWithRouter(<ShiftDetailPanel shift={upcoming as never} onClose={vi.fn()} />);
    await screen.findByText('Crew Roster');
    expect(screen.queryByRole('button', { name: /Assign someone/ })).not.toBeInTheDocument();
  });

  it("is offered to the shift's own officer", async () => {
    grantedPermissions.current = [];
    renderWithRouter(
      <ShiftDetailPanel shift={{ ...upcoming, shift_officer_id: 'user-1' } as never} onClose={vi.fn()} />
    );
    expect(await screen.findByRole('button', { name: /Assign someone/ })).toBeInTheDocument();
  });

  it('is not offered to a suspended officer, whom the server does not let assign', async () => {
    grantedPermissions.current = [];
    viewerActive.current = false;
    try {
      renderWithRouter(
        <ShiftDetailPanel shift={{ ...upcoming, shift_officer_id: 'user-1' } as never} onClose={vi.fn()} />
      );
      await screen.findByText('Crew Roster');
      expect(screen.queryByRole('button', { name: /Assign someone/ })).not.toBeInTheDocument();
    } finally {
      viewerActive.current = true;
    }
  });
});

describe('ShiftDetailPanel once the roster locks', () => {
  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);
  const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);

  beforeEach(() => {
    mockEligibility.mockReset();
    mockEligibility.mockResolvedValue({ positions: ['firefighter'], is_excluded: false });
    mockAssignments.mockResolvedValue([
      { id: 'a-1', user_id: 'user-1', user_name: 'A Member', position: 'officer', status: 'assigned' },
    ] as never);
    // The shift's own officer, deliberately without scheduling.manage: a
    // manager is exempt from the lock, so they would keep every control below.
    grantedPermissions.current = ['scheduling.assign'];
  });

  afterEach(() => {
    grantedPermissions.current = null;
    mockAssignments.mockResolvedValue([]);
  });

  // Ended this many hours ago, and still today. `isPast` stays false until
  // midnight, which is exactly why each of these controls survived its own
  // gate and had to be found one at a time.
  const endedHoursAgo = (hours: number) => ({
    ...shift,
    shift_date: new Date().toISOString().slice(0, 10),
    start_time: new Date(Date.now() - (hours + 12) * 60 * 60_000).toISOString(),
    end_time: new Date(Date.now() - hours * 60 * 60_000).toISOString(),
  });

  it('withdraws every live control but leaves the record readable', async () => {
    renderWithRouter(<ShiftDetailPanel shift={endedHoursAgo(3) as never} onClose={vi.fn()} />);

    // The roster itself stays — what it says is still the answer to who was
    // on this shift. It is only the buttons that stopped meaning anything.
    expect(await screen.findByText('You are assigned to this shift')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /Withdraw from this shift/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirm assignment/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Decline assignment/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove assignment/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Signup is closed for this shift')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reopen for/ })).not.toBeInTheDocument();
  });

  it('keeps them while the crew is still out', async () => {
    // The same shift an hour before it ends: nothing here is a record yet.
    renderWithRouter(<ShiftDetailPanel shift={endedHoursAgo(-1) as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: /Withdraw from this shift/ })).toBeInTheDocument();
  });

  it('keeps the crew visible but does not let the officer remove an assignment after finalization', async () => {
    mockAssignments.mockResolvedValue([
      { id: 'a-1', user_id: 'user-1', user_name: 'A Member', position: 'officer', status: 'assigned' },
      { id: 'a-2', user_id: 'user-2', user_name: 'Crew Member', position: 'firefighter', status: 'assigned' },
    ] as never);
    const active = {
      ...endedHoursAgo(0.25),
      positions: [{ position: 'officer' }, { position: 'firefighter' }],
    };
    const { unmount } = renderWithRouter(<ShiftDetailPanel shift={active as never} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Remove assignment/ })).toBeInTheDocument();
    unmount();

    renderWithRouter(<ShiftDetailPanel shift={{ ...active, is_finalized: true } as never} onClose={vi.fn()} />);

    expect(await screen.findByText('You are assigned to this shift')).toBeInTheDocument();
    expect(screen.getByText('Crew Member')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove assignment/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw from this shift/ })).not.toBeInTheDocument();
  });
});

/**
 * The dialog shell.
 *
 * This surface was a right-edge `drawer-panel` until it became a centred
 * modal, and the conversion moved three behaviours it had hand-rolled (or
 * lacked) onto the shared dialog stack via `DialogPanel`. Each is asserted
 * here because none of them is visible in the markup of the sections above.
 */
const VIEWPORT_WIDTHS = { phone: 390, laptop: 1440 } as const;

/**
 * `src/test/setup.ts` answers every media query `false` — phone — before any
 * test runs, so a case asserting the wide-header arrangement has to say so
 * (pitfall #28a). Resolved against a real pixel width rather than one
 * hard-coded query, so it keeps working if the header gains another breakpoint.
 */
let currentWidth: number = VIEWPORT_WIDTHS.phone;
let mediaListeners: EventListenerOrEventListenerObject[] = [];

const matches = (query: string) => {
  const minWidth = /min-width:\s*(\d+)px/.exec(query);
  return minWidth ? currentWidth >= Number(minWidth[1]) : false;
};

const mockViewport = (width: keyof typeof VIEWPORT_WIDTHS) => {
  currentWidth = VIEWPORT_WIDTHS[width];
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches: matches(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    // Real listeners, so a test can cross the breakpoint rather than only
    // choose one side of it: useMediaQuery re-reads on `change`, so a
    // re-render alone would leave its state where it started.
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      mediaListeners.push(listener);
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      mediaListeners = mediaListeners.filter((registered) => registered !== listener);
    },
    dispatchEvent: vi.fn(),
  }));
};

/** Cross the breakpoint the way a rotation does, and let React settle. */
const resizeTo = async (width: keyof typeof VIEWPORT_WIDTHS) => {
  mockViewport(width);
  await act(async () => {
    for (const listener of [...mediaListeners]) {
      const event = Object.assign(new Event('change'), {
        matches: matches('(min-width: 640px)'),
        media: '(min-width: 640px)',
      });
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
  });
};

describe('ShiftDetailPanel dialog shell', () => {
  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);
  const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);
  const mockSignup = vi.mocked(schedulingService.signupForShift);

  // Not past: the notes control, and every other live affordance, is withdrawn
  // once the roster locks.
  const openShift = {
    ...shift,
    shift_date: '2099-01-01',
    start_time: '2099-01-01T08:00:00Z',
    end_time: '2099-01-01T16:00:00Z',
  };

  // Apparatus seats, so the crew board offers a self-signup button to click.
  const crewSignupShift = {
    ...openShift,
    apparatus_positions: [{ position: 'driver', required: true }],
  };

  beforeEach(() => {
    // Reset and re-install this block's own defaults rather than inheriting
    // whatever a neighbouring block left behind (pitfall #28).
    mockEligibility.mockReset();
    mockEligibility.mockResolvedValue({ positions: ['firefighter'], is_excluded: false });
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValue([]);
    // Reset too: one case below queues a mockRejectedValueOnce, and an
    // unconsumed one-shot survives vi.clearAllMocks() to be handed to whichever
    // test calls signup next (pitfall #28).
    mockSignup.mockReset();
    mockSignup.mockResolvedValue({} as never);
    mediaListeners = [];
    mockViewport('phone');
  });

  afterEach(() => {
    mockAssignments.mockResolvedValue([]);
  });

  it('exposes itself as a modal dialog named by its heading', async () => {
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);

    const dialog = await screen.findByRole('dialog', { name: 'Shift Details' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={onClose} />);

    await screen.findByRole('dialog', { name: 'Shift Details' });
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels an open notes editor on Escape instead of closing the dialog', async () => {
    // The whole reason the close handler is not just `onClose`: a half-typed
    // note must not take the dialog down with it.
    mockAssignments.mockResolvedValue([
      { id: 'a-1', user_id: 'user-2', user_name: 'A Member', position: 'firefighter', status: 'assigned' },
    ] as never);

    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={onClose} />);

    await user.click(await screen.findByRole('button', { name: 'Edit notes' }));
    expect(screen.getByRole('textbox', { name: 'Assignment notes' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('textbox', { name: 'Assignment notes' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends null when an assignment note is emptied, so the clear persists', async () => {
    // The update endpoint reads exclude_unset: an omitted `notes` key means
    // "leave it alone", so a note the officer deleted came back after save.
    const mockUpdate = vi.mocked(schedulingService.updateAssignment);
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({} as never);
    mockAssignments.mockResolvedValue([
      {
        id: 'a-1',
        user_id: 'user-2',
        user_name: 'A Member',
        position: 'firefighter',
        status: 'assigned',
        notes: 'Covering for B shift',
      },
    ] as never);

    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Edit notes' }));
    await user.clear(screen.getByRole('textbox', { name: 'Assignment notes' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('a-1', { notes: null }));
  });

  it('goes inert while the driver-qualification dialog is on top of it', async () => {
    // Both dialogs portal to the body, so they are siblings rather than nested:
    // two aria-modal surfaces at once leave assistive technology to guess which
    // one is live.
    mockSignup.mockRejectedValueOnce({
      response: {
        status: 409,
        statusText: 'Conflict',
        data: { code: DRIVER_NOT_QUALIFIED_CODE, detail: 'Not signed off to drive' },
      },
    });
    mockEligibility.mockResolvedValue({ positions: ['driver'], is_excluded: false });

    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={crewSignupShift as never} onClose={vi.fn()} />);

    const dialog = await screen.findByRole('dialog', { name: 'Shift Details' });
    expect(dialog).not.toHaveAttribute('inert');

    await user.click(await screen.findByRole('button', { name: 'Sign myself up as Driver/Operator' }));

    await waitFor(() => expect(dialog).toHaveAttribute('inert'));
  });

  /**
   * DOM order is focus order, and the header reads differently at each width:
   * below 640px the close sits above the action row, above it the close comes
   * last. Reordering with CSS would move it visually and leave it where it was
   * in the tab sequence, which is what these pin.
   */
  /** Accessible names of every button, in the DOM order the Tab key follows. */
  const buttonOrder = () =>
    screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? (b.textContent ?? '').trim());

  it('focuses the close before the actions on a phone, matching how they read', async () => {
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);
    await screen.findByRole('dialog', { name: 'Shift Details' });

    const order = buttonOrder();
    expect(order).toContain('Close panel');
    expect(order.indexOf('Close panel')).toBeLessThan(order.indexOf('Edit'));
  });

  it('focuses the close last on a laptop, where the header is one row', async () => {
    mockViewport('laptop');
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);
    await screen.findByRole('dialog', { name: 'Shift Details' });

    const order = buttonOrder();
    expect(order).toContain('Close panel');
    expect(order.indexOf('Close panel')).toBeGreaterThan(order.indexOf('Cancel shift'));
  });

  it('renders exactly one close control at either width', async () => {
    // A `hidden`-variant duplicate would put two in the accessibility tree, and
    // jsdom applies no stylesheet to hide either.
    mockViewport('laptop');
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);
    await screen.findByRole('dialog', { name: 'Shift Details' });

    expect(screen.getAllByRole('button', { name: 'Close panel' })).toHaveLength(1);
  });

  it('keeps focus on the close button when the viewport crosses the breakpoint', async () => {
    // The two placements are different positions in the tree, so the flip
    // mounts a new button rather than moving the old one. Losing focus to the
    // body would take the focus trap with it: it only intercepts Tab while
    // focus is on its first or last element, so the next Tab would leave the
    // dialog for the page behind it. Rotating a phone crosses this.
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={vi.fn()} />);

    const closeOnPhone = await screen.findByRole('button', { name: 'Close panel' });
    await user.click(closeOnPhone);
    closeOnPhone.focus();
    expect(closeOnPhone).toHaveFocus();

    await resizeTo('laptop');

    const closeOnLaptop = screen.getByRole('button', { name: 'Close panel' });
    expect(closeOnLaptop).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });

  it('never closes on a click outside the panel, however the gesture is made', async () => {
    // This panel carries close-out hours and a cancellation reason, and used to
    // close on a click that merely resolved to the backdrop container — which a
    // text-selection drag out of the panel does too. It was guarded by
    // reconciling mousedown with mouseup; the guard is gone because the dialog
    // no longer closes on any of them. Escape and the Close button remain.
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<ShiftDetailPanel shift={openShift as never} onClose={onClose} />);

    const dialog = await screen.findByRole('dialog', { name: 'Shift Details' });
    const heading = screen.getByRole('heading', { name: 'Shift Details' });

    await user.click(heading);
    await user.click(dialog);

    // A selection drag out of the panel, then the mirror case back into it.
    fireEvent.mouseDown(heading);
    fireEvent.click(dialog);
    fireEvent.mouseDown(dialog);
    fireEvent.mouseUp(heading);
    fireEvent.click(dialog);

    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/**
 * A member's own attendance and roster answers, from inside this panel.
 *
 * Every one of these is a *member* action on a shift they are seated on, and
 * they share two failure modes that were invisible from the officer's side of
 * the panel — which is the side the rest of this file exercises.
 */
const futureShift = {
  ...shift,
  shift_date: '2099-06-01',
  start_time: '2099-06-01T08:00:00Z',
  end_time: '2099-06-01T16:00:00Z',
  // Not the viewer: `isShiftOfficer` grants `canAssign` outright and would
  // hide the permission half of what these tests are about.
  shift_officer_id: 'officer-2',
};

const myAssignment = {
  id: 'assign-1',
  user_id: 'user-1',
  user_name: 'Test Member',
  status: 'assigned',
  assignment_status: 'assigned',
  position: 'firefighter',
};

// What a line member actually holds — `scheduling.assign` is an officer grant.
const MEMBER_PERMISSIONS = ['scheduling.view', 'scheduling.swap'];

describe('ShiftDetailPanel member check-in', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([myAssignment as never]);
    vi.mocked(schedulingService.getMyAttendance).mockReset();
    vi.mocked(schedulingService.getMyAttendance).mockResolvedValue(null);
    vi.mocked(schedulingService.getShift).mockReset();
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
    vi.mocked(schedulingService.checkIn).mockReset();
    vi.mocked(schedulingService.checkIn).mockResolvedValue({} as never);
    vi.mocked(schedulingService.getShiftAttendance).mockReset();
    vi.mocked(schedulingService.getShiftAttendance).mockResolvedValue([]);
    vi.mocked(toast.error).mockReset();
  });

  afterEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getMyAttendance).mockResolvedValue(null);
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
    vi.mocked(schedulingService.getShiftAttendance).mockReset();
    vi.mocked(schedulingService.getShiftAttendance).mockResolvedValue([]);
    grantedPermissions.current = null;
  });

  it('reports the reason the server gave for refusing an early check-in', async () => {
    const user = userEvent.setup();
    const reason = 'This shift has not started yet. Check-in opens 2 hours before the shift starts.';
    vi.mocked(schedulingService.checkIn).mockRejectedValue({
      response: { status: 400, data: { detail: reason } },
    });

    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Check In/ }));

    // The whole point: a bare "Failed to check in" threw this sentence away,
    // and the member had no way to learn when check-in opens.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(reason));
  });

  it('counts the member on the Readiness line as soon as they check in', async () => {
    const user = userEvent.setup();
    // On duty now: the line is not drawn for a shift on a later day.
    const now = Date.now();
    const onDuty = {
      ...futureShift,
      shift_date: getTodayLocalDate('UTC'),
      start_time: new Date(now - 3_600_000).toISOString(),
      end_time: new Date(now + 3_600_000).toISOString(),
    };
    const checkedIn = {
      id: 'att-1',
      user_id: 'user-1',
      checked_in_at: new Date(now).toISOString(),
      checked_out_at: null,
    };
    vi.mocked(schedulingService.checkIn).mockResolvedValue(checkedIn as never);
    vi.mocked(schedulingService.getShiftAttendance)
      .mockResolvedValueOnce([])
      .mockResolvedValue([checkedIn as never]);

    renderWithRouter(<ShiftDetailPanel shift={onDuty as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Check In/ }));

    // The count comes from the crew's attendance, loaded when the panel
    // opened. Left as loaded, the line went on reading nobody checked in.
    expect(await screen.findByText('1 of 1 crew checked in')).toBeInTheDocument();
  });

  it('does not offer check-in the server has already said is closed', async () => {
    const closed = {
      ...futureShift,
      checkin_open: false,
      checkin_closed_reason: 'This shift has not started yet. Check-in opens 2 hours before the shift starts.',
    };
    vi.mocked(schedulingService.getShift).mockResolvedValue(closed as never);

    renderWithRouter(<ShiftDetailPanel shift={closed as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: /Check In/ })).toBeDisabled();
    expect(screen.getByText(/Check-in opens 2 hours before/)).toBeInTheDocument();
    expect(schedulingService.checkIn).not.toHaveBeenCalled();
  });

  it('leaves check-in offered on a shift whose verdict it has not been told', async () => {
    // A shift handed in from a list response carries no `checkin_open`. The
    // server refuses either way, so unknown must not block a check-in it
    // would have accepted.
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: /Check In/ })).toBeEnabled();
  });
});

describe('ShiftDetailPanel member confirming their own assignment', () => {
  beforeEach(() => {
    grantedPermissions.current = MEMBER_PERMISSIONS;
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([myAssignment as never]);
    vi.mocked(schedulingService.getShift).mockReset();
    vi.mocked(schedulingService.getShift).mockResolvedValue(futureShift as never);
    vi.mocked(schedulingService.getUnavailableMembers).mockReset();
    vi.mocked(schedulingService.getUnavailableMembers).mockRejectedValue({
      response: { status: 403, data: { detail: 'Insufficient permissions', code: 'LB-PERM-001' } },
    });
    vi.mocked(schedulingService.confirmAssignment).mockReset();
    vi.mocked(schedulingService.confirmAssignment).mockResolvedValue({} as never);
    vi.mocked(toast.error).mockReset();
    vi.mocked(toast.success).mockReset();
  });

  afterEach(() => {
    grantedPermissions.current = null;
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
    vi.mocked(schedulingService.getUnavailableMembers).mockResolvedValue([]);
  });

  it('never asks for the staffing read that needs scheduling.assign', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Confirm assignment' }));

    await waitFor(() => expect(schedulingService.confirmAssignment).toHaveBeenCalledWith('assign-1'));
    // `unavailable-members` is gated on `scheduling.assign`, and only the
    // assign form reads it. Asking for it from the refresh that follows a
    // member's own write is what turned a successful confirm into a 403.
    expect(schedulingService.getUnavailableMembers).not.toHaveBeenCalled();
  });

  it('does not report an error on a confirmation the server accepted', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Confirm assignment' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Assignment confirmed'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('tells the page to re-read after a confirmation', async () => {
    // The board's "You + n" and the My Shifts list are the page's copies,
    // not the panel's; without this they stay stale until the next poll.
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} onRefresh={onRefresh} />);

    await user.click(await screen.findByRole('button', { name: 'Confirm assignment' }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('tells the page to re-read after a decline, which frees the seat', async () => {
    vi.mocked(schedulingService.declineAssignment).mockReset();
    vi.mocked(schedulingService.declineAssignment).mockResolvedValue({} as never);
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} onRefresh={onRefresh} />);

    await user.click(await screen.findByRole('button', { name: 'Decline assignment' }));
    await user.click(screen.getByRole('button', { name: 'Confirm decline' }));

    await waitFor(() => expect(schedulingService.declineAssignment).toHaveBeenCalledWith('assign-1'));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });

  it('keeps the row confirmed rather than reverting it to Assigned', async () => {
    const user = userEvent.setup();
    // Two distinct responses so the refresh is observable: the first call is
    // the panel's own load and must still show a row to confirm, every call
    // after it is the refresh. The refreshed name is what proves the refresh
    // landed — without it, a status of "confirmed" could be the optimistic
    // update alone, which is exactly what the revert used to undo.
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
      {
        ...myAssignment,
        user_name: 'Test Member Refreshed',
        status: 'confirmed',
        assignment_status: 'confirmed',
      } as never,
    ]);
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValueOnce([myAssignment as never]);

    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Confirm assignment' }));

    expect(await screen.findByText(/Test Member Refreshed/)).toBeInTheDocument();
    expect(screen.getByText('confirmed')).toBeInTheDocument();
    expect(screen.queryByText('assigned')).not.toBeInTheDocument();
  });

  // App review B19 pass 8 (SCH2-55): the confirm had landed, but the re-read
  // after it failed, and the panel reported the confirm as failed and put the
  // row back to Assigned — inviting a second confirm of a confirmed seat.
  it('does not call an accepted confirmation failed when the re-read after it fails', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockRejectedValue(new Error('Network Error'));
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValueOnce([myAssignment as never]);
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} onRefresh={onRefresh} />);

    await user.click(await screen.findByRole('button', { name: 'Confirm assignment' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Assignment confirmed'));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalledWith('Network Error');
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/saved.*could not be refreshed/i));
    expect(screen.getByText('confirmed')).toBeInTheDocument();
    expect(screen.queryByText('assigned')).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel close-out manual hours', () => {
  afterEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
  });

  it('names each member’s hours box, so a crew of several can be told apart', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
      { id: 'a-1', user_id: 'u-1', user_name: 'Jordan Avery', position: 'firefighter', status: 'assigned' },
      { id: 'a-2', user_id: 'u-2', user_name: 'Alex Brooks', position: 'firefighter', status: 'assigned' },
    ] as never);
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));

    expect(await screen.findByRole('spinbutton', { name: 'Hours for Jordan Avery' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Hours for Alex Brooks' })).toBeInTheDocument();
  });
});

describe('ShiftDetailPanel apparatus NFC tag writer', () => {
  const apparatusShift = { ...shift, apparatus_id: 'eng-4', apparatus_name: 'Engine 4' };

  afterEach(() => {
    grantedPermissions.current = null;
  });

  const openQr = async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={apparatusShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Show Check-In QR Code/ }));
  };

  // Assigning the roster does not make an officer the one who tags the truck.
  it('shows a roster officer the QR code but not the tag writer', async () => {
    grantedPermissions.current = ['scheduling.manage'];
    await openQr();
    expect(screen.getByText(/permanent code/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Set up an NFC tag/ })).not.toBeInTheDocument();
  });

  it('offers the tag writer to a holder of apparatus.manage_nfc_tags', async () => {
    grantedPermissions.current = ['scheduling.manage', 'apparatus.manage_nfc_tags'];
    await openQr();
    expect(screen.getByRole('button', { name: /Set up an NFC tag/ })).toBeInTheDocument();
  });
});

describe('ShiftDetailPanel File Shift Report button', () => {
  // The officer on the rig files the shift's reports. Offered to everyone with
  // scheduling rights, it read as something a regular member could do.
  afterEach(() => {
    grantedPermissions.current = null;
  });

  it('is offered to the shift officer once the shift has ended', async () => {
    grantedPermissions.current = [];
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /File Shift Report/ })).toBeInTheDocument();
  });

  it('is not offered to anyone else, scheduling managers included', async () => {
    grantedPermissions.current = ['scheduling.manage', 'training.manage'];
    renderWithRouter(
      <ShiftDetailPanel shift={{ ...shift, shift_officer_id: 'someone-else' } as never} onClose={vi.fn()} />
    );
    // Wait on something the ended-shift block renders for every viewer, so the
    // absence below is a decision rather than a frame not yet painted.
    await screen.findByRole('button', { name: 'Close out shift' });
    expect(screen.queryByRole('button', { name: /File Shift Report/ })).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel equipment check hints', () => {
  afterEach(() => {
    vi.mocked(equipmentCheckService.getShiftChecklists).mockResolvedValue(DEFAULT_CHECKLISTS);
  });

  // The panel has no Checklists tab; checks open from Complete Checklists.
  it('points an unstarted check at the Complete Checklists button, not a tab that does not exist', async () => {
    vi.mocked(equipmentCheckService.getShiftChecklists).mockResolvedValue([
      {
        templateId: 'start-check',
        templateName: 'Start check',
        checkTiming: 'start_of_shift',
        isCompleted: false,
        overallStatus: 'incomplete',
        totalItems: 3,
        completedItems: 0,
        failedItems: 0,
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: /Complete Checklists/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Equipment Checks/ }));

    expect(await screen.findByText('Not started — use Complete Checklists above')).toBeInTheDocument();
    expect(screen.queryByText(/Go to Checklists tab/)).not.toBeInTheDocument();
  });
});

/**
 * Deleting a shift cascades to its attendance, calls and swap requests, so the
 * server refuses one that has started and the panel stops offering it at the
 * same instant. Withdrawing frees a seat somebody else may take, so it asks.
 * Neither control branches on the viewport; the phone width is stated so the
 * block does not inherit whatever a neighbour left (pitfall #28a).
 */
describe('ShiftDetailPanel delete and withdraw', () => {
  const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);
  const mockDeleteShift = vi.mocked(schedulingService.deleteShift);
  const mockWithdraw = vi.mocked(schedulingService.withdrawSignup);

  const startingIn = (minutes: number) => {
    const start = new Date(Date.now() + minutes * 60_000);
    return {
      ...shift,
      shift_date: start.toISOString().slice(0, 10),
      start_time: start.toISOString(),
      end_time: new Date(start.getTime() + 8 * 60 * 60_000).toISOString(),
    };
  };

  beforeEach(() => {
    // startingIn() is relative to now, and "started" is judged by calendar day.
    // Run just after UTC midnight, a shift that began a minute ago is on
    // yesterday's date, so Edit is withheld and the test fails. Midday keeps
    // every offset used here on the same day. Only Date is faked, so waitFor
    // and userEvent keep their real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    grantedPermissions.current = null;
    mediaListeners = [];
    mockViewport('phone');
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValue([]);
    mockDeleteShift.mockReset();
    mockDeleteShift.mockResolvedValue(undefined);
    mockWithdraw.mockReset();
    mockWithdraw.mockResolvedValue({} as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    mockAssignments.mockResolvedValue([]);
  });

  it('says what else a shift delete removes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={startingIn(24 * 60) as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(
      screen.getByText(/assignments, attendance records, logged calls and swap requests are\s+removed with it/)
    ).toBeInTheDocument();
    expect(mockDeleteShift).not.toHaveBeenCalled();
  });

  it('stops offering Delete once the shift has started, while Edit stays for the day', async () => {
    renderWithRouter(<ShiftDetailPanel shift={startingIn(-1) as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  describe('withdrawing', () => {
    beforeEach(() => {
      mockAssignments.mockResolvedValue([
        { id: 'a-1', user_id: 'user-1', user_name: 'A Member', position: 'firefighter', status: 'assigned' },
      ] as never);
    });

    it('asks first, and staying does nothing', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftDetailPanel shift={startingIn(24 * 60) as never} onClose={vi.fn()} />);

      await user.click(await screen.findByRole('button', { name: /Withdraw from this shift/ }));
      expect(await screen.findByText(/Your seat opens for someone else to claim/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Stay on shift' }));

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Stay on shift' })).not.toBeInTheDocument());
      expect(mockWithdraw).not.toHaveBeenCalled();
    });

    it('withdraws once confirmed', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftDetailPanel shift={startingIn(24 * 60) as never} onClose={vi.fn()} />);

      await user.click(await screen.findByRole('button', { name: /Withdraw from this shift/ }));
      await user.click(await screen.findByRole('button', { name: 'Withdraw' }));

      await waitFor(() => expect(mockWithdraw).toHaveBeenCalledWith('shift-1'));
    });

    it('stays offered through the night on an overnight shift dated yesterday', async () => {
      // Two in the morning on a shift that began at seven last evening: its
      // date is yesterday's, but the crew is still out and the server accepts
      // a withdrawal until the end plus the grace period.
      vi.setSystemTime(new Date('2026-06-15T02:00:00Z'));
      const overnight = {
        ...shift,
        shift_date: '2026-06-14',
        start_time: '2026-06-14T19:00:00Z',
        end_time: '2026-06-15T07:00:00Z',
      };
      renderWithRouter(<ShiftDetailPanel shift={overnight as never} onClose={vi.fn()} />);

      expect(await screen.findByRole('button', { name: /Withdraw from this shift/ })).toBeInTheDocument();
    });
  });
});

/**
 * The Crew card while the roster is still loading.
 *
 * The card counted the empty array the panel starts with, so every opening
 * showed "0 assigned / 4 positions" on an amber short-staffed background for
 * as long as the roster request took — on a crew that might be full — and then
 * jumped to the real count.
 */
describe('ShiftDetailPanel crew count while loading', () => {
  const sized = { ...shift, min_staffing: 4 };
  const member = {
    id: 'a1',
    user_id: 'user-9',
    user_name: 'Jordan Avery',
    position: 'firefighter',
    status: 'assigned',
  };

  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
  });

  it('shows a placeholder, not a count of zero, until the roster arrives', async () => {
    let resolveRoster: (value: unknown[]) => void = () => {};
    vi.mocked(schedulingService.getShiftAssignments).mockImplementationOnce(
      () => new Promise((resolve) => (resolveRoster = resolve)) as never
    );
    renderWithRouter(<ShiftDetailPanel shift={sized as never} onClose={vi.fn()} />);

    expect(await screen.findByText('Loading crew…')).toBeInTheDocument();
    expect(screen.queryByText(/0 assigned/)).not.toBeInTheDocument();

    await act(async () => {
      resolveRoster([member]);
    });

    expect(await screen.findByText(/1 assigned/)).toBeInTheDocument();
    expect(screen.queryByText('Loading crew…')).not.toBeInTheDocument();
  });

  it('holds "Fill All Open" back until it can count the open seats', async () => {
    const onEngine = {
      ...sized,
      shift_officer_id: 'user-1',
      shift_date: '2099-01-01',
      start_time: '2099-01-01T08:00:00Z',
      end_time: '2099-01-01T16:00:00Z',
      apparatus_positions: [
        { position: 'officer', required: true },
        { position: 'driver', required: true },
        { position: 'firefighter', required: true },
        { position: 'firefighter', required: true },
      ],
    };
    let resolveRoster: (value: unknown[]) => void = () => {};
    vi.mocked(schedulingService.getShiftAssignments).mockImplementationOnce(
      () => new Promise((resolve) => (resolveRoster = resolve)) as never
    );
    renderWithRouter(<ShiftDetailPanel shift={onEngine as never} onClose={vi.fn()} />);

    await screen.findByText('Loading crew…');
    expect(screen.queryByRole('button', { name: /Fill All Open/ })).not.toBeInTheDocument();

    await act(async () => {
      resolveRoster([member, { ...member, id: 'a2', user_id: 'user-8', user_name: 'Casey Morgan' }]);
    });

    expect(await screen.findByRole('button', { name: /Fill All Open \(2\)/ })).toBeInTheDocument();
  });

  it('still lists a member whose seat a trainee has taken over', async () => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValueOnce([
      { ...member, position: 'firefighter' },
    ] as never);
    const shortened = {
      ...sized,
      positions: [
        { position: 'driver', required: true },
        { position: 'firefighter', required: true },
      ],
      training_positions: [{ position: 'driver', seat: 'training:driver', in_place_of: 'firefighter' }],
    };
    renderWithRouter(<ShiftDetailPanel shift={shortened as never} onClose={vi.fn()} />);

    const extra = await screen.findByRole('heading', { name: 'Additional Crew' });
    // The only mention of the member is the row under that heading, not one in the seats above it.
    const name = screen.getByText(member.user_name);
    expect(extra.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('counts the seats this shift names, not the usual ones for its apparatus', async () => {
    const shortened = {
      ...sized,
      positions: [
        { position: 'officer', required: true },
        { position: 'driver', required: true },
        { position: 'firefighter', required: true },
      ],
      apparatus_positions: [
        { position: 'officer', required: true },
        { position: 'driver', required: true },
        { position: 'firefighter', required: true },
        { position: 'firefighter', required: true },
      ],
    };
    renderWithRouter(<ShiftDetailPanel shift={shortened as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/3 open/)).toBeInTheDocument();
    expect(screen.queryByText(/4 open/)).not.toBeInTheDocument();
  });

  it('still reports an empty crew as zero once the roster has loaded', async () => {
    renderWithRouter(<ShiftDetailPanel shift={sized as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/0 assigned/)).toBeInTheDocument();
    expect(screen.queryByText('Loading crew…')).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — a member with an undecided leave request', () => {
  // Owner decision 2026-11-21: they stay assignable (the request may be
  // denied), and the picker says so.
  const futureShift = {
    ...shift,
    shift_date: '2099-03-01',
    start_time: '2099-03-01T08:00:00Z',
    end_time: '2099-03-01T16:00:00Z',
  };
  const mockLeaveRequested = vi.mocked(schedulingService.getLeaveRequestedMembers);

  beforeEach(() => {
    mockLeaveRequested.mockReset();
    mockLeaveRequested.mockResolvedValue(['member-9']);
    schedulingStoreState.members = [
      { id: 'member-9', label: 'Pat Doe' },
      { id: 'member-7', label: 'Sam Roe' },
    ] as never;
  });

  afterEach(() => {
    schedulingStoreState.members = [];
  });

  it('labels them in the picker and notes it once chosen, without hiding them', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));

    const picker = screen.getByRole('listbox', { name: 'Select a member' });
    expect(await within(picker).findByRole('option', { name: 'Pat Doe — leave requested' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Sam Roe' })).toBeInTheDocument();
    expect(mockLeaveRequested).toHaveBeenCalledWith(futureShift.id);

    await user.selectOptions(picker, 'member-9');
    expect(screen.getByText(/has asked for leave covering this date/)).toBeInTheDocument();
    await user.selectOptions(picker, 'member-7');
    expect(screen.queryByText(/has asked for leave covering this date/)).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — members not cleared to staff', () => {
  const clearanceShift = {
    ...shift,
    shift_date: '2099-03-01',
    start_time: '2099-03-01T08:00:00Z',
    end_time: '2099-03-01T16:00:00Z',
    platoon: 'A',
    positions: [
      { position: 'firefighter', required: true },
      { position: 'officer', required: true },
    ],
    apparatus_positions: [
      { position: 'firefighter', required: true },
      { position: 'officer', required: true },
    ],
    training_positions: [{ position: 'firefighter', seat: 'training:firefighter', in_place_of: null }],
  };
  const mockTrainingOnly = vi.mocked(schedulingService.getTrainingSeatOnlyMembers);

  beforeEach(() => {
    mockTrainingOnly.mockReset();
    mockTrainingOnly.mockResolvedValue(['member-9']);
    schedulingStoreState.platoonsEnabled = true;
    schedulingStoreState.members = [
      { id: 'member-9', label: 'Pat Doe' },
      { id: 'member-7', label: 'Sam Roe' },
    ] as never;
  });

  afterEach(() => {
    mockTrainingOnly.mockReset();
    mockTrainingOnly.mockResolvedValue([]);
    schedulingStoreState.platoonsEnabled = false;
    schedulingStoreState.members = [];
    vi.mocked(schedulingService.getShift).mockReset();
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
  });

  it('offers a member in training for the training seat only', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={clearanceShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));

    const picker = screen.getByRole('listbox', { name: 'Select a member' });
    const position = screen.getByRole('combobox', { name: 'Position' });
    await waitFor(() => expect(within(picker).queryByRole('option', { name: 'Pat Doe' })).not.toBeInTheDocument());
    expect(within(picker).getByRole('option', { name: 'Sam Roe' })).toBeInTheDocument();

    await user.selectOptions(position, 'training:firefighter');
    await user.selectOptions(picker, 'member-9');
    expect(picker).toHaveValue('member-9');

    // Back to a crew seat: the choice is dropped, not left to be sent unseen.
    await user.selectOptions(position, 'officer');
    expect(picker).toHaveValue('');
    expect(within(picker).queryByRole('option', { name: 'Pat Doe' })).not.toBeInTheDocument();
  });

  it('leaves them out of the crew seats filled together', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={clearanceShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Fill All Open/ }));

    const seat = await screen.findByRole('combobox', { name: /Member for Firefighter/i });
    await waitFor(() => expect(within(seat).queryByRole('option', { name: 'Pat Doe' })).not.toBeInTheDocument());
    expect(within(seat).getByRole('option', { name: 'Sam Roe' })).toBeInTheDocument();
  });

  it('marks them on the platoon roster and offers no Assign button', async () => {
    vi.mocked(schedulingService.getShift).mockResolvedValue({
      ...clearanceShift,
      platoon_roster: [{ user_id: 'member-9', user_name: 'Pat Doe', status: 'not_cleared' }],
    } as never);
    renderWithRouter(<ShiftDetailPanel shift={clearanceShift as never} onClose={vi.fn()} />);

    expect(await screen.findByText('Not cleared to staff')).toBeInTheDocument();
    expect(screen.queryByText('Available')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — officer override for an ungranted custom seat', () => {
  // SCHED-CUSTOM-SEAT owner decision (2026-11-01): a scheduling manager may
  // seat a member in a department seat nothing grants, with a reason the
  // server notes and audits. The offer is keyed off LB-SCHED-004.
  const ropeShift = {
    ...shift,
    shift_date: '2099-03-01',
    start_time: '2099-03-01T08:00:00Z',
    end_time: '2099-03-01T16:00:00Z',
    apparatus_positions: [{ position: 'rope_team', required: true }],
  };
  const mockCreate = vi.mocked(schedulingService.createAssignment);
  const refusal = {
    response: {
      status: 400,
      statusText: 'Bad Request',
      data: { code: SEAT_NOT_GRANTED_CODE, detail: 'No rank grants the Rope Team seat' },
    },
  };

  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({} as never);
    vi.mocked(toast.error).mockClear();
    schedulingStoreState.members = [{ id: 'member-9', label: 'Pat Doe' }] as never;
  });

  afterEach(() => {
    schedulingStoreState.members = [];
    grantedPermissions.current = null;
  });

  const assignPat = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<ShiftDetailPanel shift={ropeShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
    await user.selectOptions(screen.getByRole('listbox', { name: 'Select a member' }), 'member-9');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
  };

  it('asks a manager for a reason and retries with the override', async () => {
    mockCreate.mockRejectedValueOnce(refusal);
    const user = userEvent.setup();
    await assignPat(user);

    const reason = await screen.findByRole('textbox', { name: 'Reason' });
    await user.type(reason, 'Only rope tech on tonight');
    await user.click(screen.getByRole('button', { name: 'Assign anyway' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    expect(mockCreate.mock.calls[1]?.[1]).toMatchObject({
      user_id: 'member-9',
      position: 'rope_team',
      override_seat_eligibility: true,
      override_reason: 'Only rope tech on tonight',
    });
    expect(mockCreate.mock.calls[0]?.[1]).not.toHaveProperty('override_seat_eligibility');
  });

  it('shows a manager only the refusal at a shared station', async () => {
    viewerStation.current = { id: 's-1' };
    try {
      mockCreate.mockRejectedValueOnce(refusal);
      const user = userEvent.setup();
      await assignPat(user);

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No rank grants the Rope Team seat'))
      );
      expect(screen.queryByRole('textbox', { name: 'Reason' })).not.toBeInTheDocument();
      expect(mockCreate).toHaveBeenCalledTimes(1);
    } finally {
      viewerStation.current = undefined;
    }
  });

  it('shows the refusal, not the offer, to an assigner without manage', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    mockCreate.mockRejectedValueOnce(refusal);
    const user = userEvent.setup();
    await assignPat(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No rank grants the Rope Team seat'))
    );
    expect(screen.queryByRole('button', { name: 'Assign anyway' })).not.toBeInTheDocument();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
});

describe('ShiftDetailPanel — a seat that needs medical clearance', () => {
  // Owner decisions, 2026-12-14: under block, a member who is not cleared is
  // refused the seat with LB-SCHED-005, which a scheduling manager may
  // override with a reason that is audited and never noted on the assignment.
  // Only medical_screening.view holders see who is cleared.
  const futureShift = {
    ...shift,
    shift_date: '2099-03-01',
    start_time: '2099-03-01T08:00:00Z',
    end_time: '2099-03-01T16:00:00Z',
    apparatus_positions: [
      { position: 'firefighter', required: true },
      { position: 'firefighter', required: true },
    ],
  };
  const mockCreate = vi.mocked(schedulingService.createAssignment);
  const mockClearance = vi.mocked(medicalScreeningService.getShiftClearance);
  const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);
  const refused = (code: string, detail: string) => ({
    response: { status: 400, statusText: 'Bad Request', data: { code, detail } },
  });
  const notMet = refused(
    SEAT_REQUIREMENT_NOT_MET_CODE,
    'This member does not currently meet a requirement the department set for the Firefighter seat.'
  );

  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({} as never);
    mockClearance.mockReset();
    mockClearance.mockResolvedValue({ enforcement: 'off', seats: [] });
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValue([]);
    vi.mocked(toast.error).mockClear();
    schedulingStoreState.members = [{ id: 'member-9', label: 'Pat Doe' }] as never;
  });

  afterEach(() => {
    schedulingStoreState.members = [];
    grantedPermissions.current = null;
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValue([]);
    mockClearance.mockReset();
    mockClearance.mockResolvedValue({ enforcement: 'off', seats: [] });
  });

  const assignPat = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
    await user.selectOptions(screen.getByRole('listbox', { name: 'Select a member' }), 'member-9');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
  };

  it('offers no override of a clearance at a shared station', async () => {
    viewerStation.current = { id: 's-1' };
    try {
      mockCreate.mockRejectedValueOnce(notMet);
      const user = userEvent.setup();
      await assignPat(user);

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('does not currently meet a requirement'))
      );
      expect(screen.queryByRole('textbox', { name: 'Reason' })).not.toBeInTheDocument();
      expect(mockCreate).toHaveBeenCalledTimes(1);
    } finally {
      viewerStation.current = undefined;
    }
  });

  it('offers a manager the override, audited only, and retries with it', async () => {
    mockCreate.mockRejectedValueOnce(notMet);
    const user = userEvent.setup();
    await assignPat(user);

    const reason = await screen.findByRole('textbox', { name: 'Reason' });
    expect(screen.getByText('Saved in the audit log only, not on the assignment.')).toBeInTheDocument();
    await user.type(reason, 'Chief approved');
    await user.click(screen.getByRole('button', { name: 'Assign anyway' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    expect(mockCreate.mock.calls[1]?.[1]).toMatchObject({
      user_id: 'member-9',
      override_medical_clearance: true,
      override_medical_clearance_reason: 'Chief approved',
    });
    expect(mockCreate.mock.calls[1]?.[1]).not.toHaveProperty('override_seat_eligibility');
    // override_reason is written on the notes the crew reads.
    expect(mockCreate.mock.calls[1]?.[1]).not.toHaveProperty('override_reason');
  });

  it('carries a seat override into the clearance override that follows it', async () => {
    mockCreate
      .mockRejectedValueOnce(refused(SEAT_NOT_GRANTED_CODE, 'No rank grants the Firefighter seat'))
      .mockRejectedValueOnce(notMet);
    const user = userEvent.setup();
    await assignPat(user);

    await user.type(await screen.findByRole('textbox', { name: 'Reason' }), 'Short crew');
    await user.click(screen.getByRole('button', { name: 'Assign anyway' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Saved in the audit log only, not on the assignment.')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Chief approved');
    await user.click(screen.getByRole('button', { name: 'Assign anyway' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(3));
    expect(mockCreate.mock.calls[2]?.[1]).toMatchObject({
      override_seat_eligibility: true,
      override_reason: 'Short crew',
      override_medical_clearance: true,
      override_medical_clearance_reason: 'Chief approved',
    });
  });

  it('shows the refusal, not the offer, to an assigner without manage', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    mockCreate.mockRejectedValueOnce(notMet);
    const user = userEvent.setup();
    await assignPat(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('does not currently meet a requirement'))
    );
    expect(screen.queryByRole('button', { name: 'Assign anyway' })).not.toBeInTheDocument();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  const crew = [
    { id: 'a-1', user_id: 'user-2', user_name: 'Cleared Member', position: 'firefighter', status: 'assigned' },
    { id: 'a-2', user_id: 'user-3', user_name: 'Lapsed Member', position: 'firefighter', status: 'assigned' },
  ];

  it('badges each gated seat for a medical screening viewer', async () => {
    grantedPermissions.current = ['scheduling.view', 'medical_screening.view'];
    mockAssignments.mockResolvedValue(crew as never);
    mockClearance.mockResolvedValue({
      enforcement: 'warn',
      seats: [
        { assignment_id: 'a-1', user_id: 'user-2', position: 'firefighter', state: 'cleared' },
        { assignment_id: 'a-2', user_id: 'user-3', position: 'firefighter', state: 'not_cleared' },
      ],
    });
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    expect(await screen.findByText('Not medically cleared')).toBeInTheDocument();
    expect(screen.getByText('Medically cleared')).toBeInTheDocument();
    expect(mockClearance).toHaveBeenCalledWith('shift-1');
  });

  it('grades again when the shift moves to another date, showing no stale badge', async () => {
    mockAssignments.mockResolvedValue(crew as never);
    const mockGetShift = vi.mocked(schedulingService.getShift);
    let moved = false;
    mockGetShift.mockReset();
    mockGetShift.mockImplementation((() =>
      Promise.resolve(moved ? { ...futureShift, shift_date: '2100-03-01' } : null)) as never);
    mockClearance.mockImplementation((() =>
      moved
        ? new Promise(() => undefined)
        : Promise.resolve({
            enforcement: 'warn',
            seats: [{ assignment_id: 'a-2', user_id: 'user-3', position: 'firefighter', state: 'cleared' }],
          })) as never);
    try {
      const user = userEvent.setup();
      await assignPat(user);
      expect(await screen.findByText('Medically cleared')).toBeInTheDocument();
      const asked = mockClearance.mock.calls.length;

      // The same crew comes back with the shift a year later; the answer on
      // screen was for the old date.
      moved = true;
      await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
      await user.selectOptions(screen.getByRole('listbox', { name: 'Select a member' }), 'member-9');
      await user.click(screen.getByRole('button', { name: 'Assign' }));

      await waitFor(() => expect(mockClearance.mock.calls.length).toBeGreaterThan(asked));
      expect(screen.queryByText('Medically cleared')).not.toBeInTheDocument();
    } finally {
      mockGetShift.mockReset();
      mockGetShift.mockResolvedValue(null as never);
    }
  });

  it('never asks for, or shows, clearance to anyone else', async () => {
    grantedPermissions.current = ['scheduling.view', 'scheduling.manage'];
    mockAssignments.mockResolvedValue(crew as never);
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    expect(await screen.findByText('Lapsed Member')).toBeInTheDocument();
    expect(mockClearance).not.toHaveBeenCalled();
    expect(screen.queryByText(/medically cleared/i)).not.toBeInTheDocument();
  });

  it('asks nothing of a department without medical screening', async () => {
    grantedPermissions.current = ['scheduling.view', 'medical_screening.view'];
    modulesOn.medicalScreening = false;
    mockAssignments.mockResolvedValue(crew as never);
    try {
      renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);
      expect(await screen.findByText('Lapsed Member')).toBeInTheDocument();
      expect(mockClearance).not.toHaveBeenCalled();
      expect(screen.queryByText(/Medical clearance could not be loaded/)).not.toBeInTheDocument();
    } finally {
      modulesOn.medicalScreening = true;
    }
  });

  it('says so when the clearance could not be loaded', async () => {
    grantedPermissions.current = ['scheduling.view', 'medical_screening.view'];
    mockAssignments.mockResolvedValue(crew as never);
    mockClearance.mockRejectedValue(new Error('down'));
    renderWithRouter(<ShiftDetailPanel shift={futureShift as never} onClose={vi.fn()} />);

    expect(await screen.findByText(/Medical clearance could not be loaded/)).toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — a community outreach signup sheet', () => {
  // The sheet's seats are plain volunteer seats; the server refuses any signup
  // or assignment that does not name a role ("Choose what you would like to
  // do: Tour Guide"), which is what the per-seat buttons used to send.
  const outreachShift = {
    ...shift,
    shift_officer_id: 'officer-9',
    shift_date: '2099-04-01',
    start_time: '2099-04-01T13:00:00Z',
    end_time: '2099-04-01T14:00:00Z',
    is_outreach: true,
    outreach_roles: [
      { role: 'tour_guide', label: 'Tour Guide', total: 2, filled: 0, remaining: 2 },
      { role: 'educator', label: 'Educator', total: 1, filled: 1, remaining: 0 },
    ],
    apparatus_positions: [
      { position: 'volunteer', required: true },
      { position: 'volunteer', required: true },
      { position: 'volunteer', required: true },
    ],
  };
  const mockSignup = vi.mocked(schedulingService.signupForShift);
  const mockCreate = vi.mocked(schedulingService.createAssignment);
  const mockEligibility = vi.mocked(schedulingService.getEligiblePositions);

  beforeEach(() => {
    mockSignup.mockReset();
    mockSignup.mockResolvedValue({} as never);
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({} as never);
    mockEligibility.mockReset();
    mockEligibility.mockResolvedValue({ positions: ['volunteer'], is_excluded: false });
    schedulingStoreState.members = [{ id: 'member-9', label: 'Pat Doe' }] as never;
  });

  afterEach(() => {
    schedulingStoreState.members = [];
    grantedPermissions.current = null;
  });

  it('signs a member up for the open role rather than for a bare seat', async () => {
    grantedPermissions.current = ['scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    // A filled role is not offered, so with one left the button names it.
    await user.click(await screen.findByRole('button', { name: 'Sign me up as Tour Guide' }));

    await waitFor(() => expect(mockSignup).toHaveBeenCalledTimes(1));
    expect(mockSignup).toHaveBeenCalledWith('shift-1', { outreach_role: 'tour_guide' });
    expect(screen.queryByRole('button', { name: /Sign myself up as/ })).not.toBeInTheDocument();
  });

  it('has an officer choose the role when assigning someone, and offers no bulk fill', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    const assignButton = await screen.findByRole('button', { name: /Assign someone/ });
    // Three open volunteer seats would offer it; the roster has loaded by now.
    await waitFor(() => expect(mockEligibility).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Fill All Open/ })).not.toBeInTheDocument();
    await user.click(assignButton);
    expect(screen.getByRole('combobox', { name: 'Role' })).toHaveValue('tour_guide');

    await user.selectOptions(screen.getByRole('listbox', { name: 'Select a member' }), 'member-9');
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0]?.[1]).toMatchObject({ user_id: 'member-9', outreach_role: 'tour_guide' });
  });

  it('offers the sheet-only assigner no training slot, and sends none', async () => {
    // The server refuses a training slot from a caller it admitted by the
    // sheet grant alone, so the option would only ever produce a refusal.
    grantedPermissions.current = ['scheduling.assign_outreach', 'scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
    expect(screen.queryByRole('checkbox', { name: /Training position/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('listbox', { name: 'Select a member' }), 'member-9');
    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const sent = mockCreate.mock.calls[0]?.[1];
    expect(sent).toMatchObject({ user_id: 'member-9', outreach_role: 'tour_guide' });
    expect(sent).not.toHaveProperty('is_training');
    expect(sent).not.toHaveProperty('training_program_id');
    expect(sent).not.toHaveProperty('training_evaluator_id');
  });

  it('still offers the training slot to a department-wide assigner', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
    expect(screen.getByRole('checkbox', { name: /Training position/ })).toBeInTheDocument();
  });

  it('marks the seats past what the event requires as optional', async () => {
    grantedPermissions.current = ['scheduling.view'];
    const guides = { role: 'tour_guide', label: 'Tour Guide', total: 3, filled: 0, remaining: 3, required: 2 };
    renderWithRouter(
      <ShiftDetailPanel shift={{ ...outreachShift, outreach_roles: [guides] } as never} onClose={vi.fn()} />
    );

    await screen.findByRole('button', { name: 'Sign me up as Tour Guide' });
    expect(screen.getAllByText('Open role')).toHaveLength(3);
    expect(screen.getAllByText('(optional)')).toHaveLength(1);
  });

  it('is headed by the event it staffs, tagged as community outreach', async () => {
    grantedPermissions.current = ['scheduling.view'];
    renderWithRouter(
      <ShiftDetailPanel
        shift={{ ...outreachShift, outreach_title: 'Station Tour for Lincoln Elementary' } as never}
        onClose={vi.fn()}
      />
    );

    const dialog = await screen.findByRole('dialog', { name: 'Station Tour for Lincoln Elementary' });
    expect(within(dialog).getByText('Community outreach')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Shift Details' })).not.toBeInTheDocument();
  });

  it('labels an open seat with the role still needed, not Volunteer', async () => {
    grantedPermissions.current = ['scheduling.view'];
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    // Two Tour Guide seats are still needed, so two open seats carry the role.
    await waitFor(() => expect(screen.getAllByText('Open role')).toHaveLength(2));
    expect(screen.getAllByText('Tour Guide').length).toBeGreaterThanOrEqual(2);
  });

  it('heads the seat list Volunteers, since a station tour has no crew board', async () => {
    grantedPermissions.current = ['scheduling.view'];
    renderWithRouter(<ShiftDetailPanel shift={outreachShift as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Volunteers' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Crew Board/ })).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — the crew board heading on a duty shift', () => {
  const seats = [{ position: 'firefighter', required: true }];

  afterEach(() => {
    grantedPermissions.current = null;
  });

  it('names the unit when the shift has one', async () => {
    grantedPermissions.current = ['scheduling.view'];
    renderWithRouter(
      <ShiftDetailPanel
        shift={{ ...shift, apparatus_id: 'app-1', apparatus_unit_number: 'E-5', apparatus_positions: seats } as never}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('heading', { name: 'Crew Board — E-5' })).toBeInTheDocument();
  });

  it('leaves no dangling dash when no apparatus is assigned', async () => {
    grantedPermissions.current = ['scheduling.view'];
    renderWithRouter(<ShiftDetailPanel shift={{ ...shift, apparatus_positions: seats } as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Crew Board' })).toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — a community outreach sheet is an event', () => {
  const tour = {
    ...shift,
    shift_date: '2099-04-01',
    start_time: '2099-04-01T13:00:00Z',
    end_time: '2099-04-01T14:00:00Z',
    shift_officer_id: 'officer-9',
    shift_officer_name: 'Casey Morgan',
    is_outreach: true,
    outreach_title: 'Station Tour for Lincoln Elementary',
    outreach_roles: [{ role: 'tour_guide', label: 'Tour Guide', total: 1, filled: 0, remaining: 1 }],
    apparatus_positions: [{ position: 'volunteer', required: true }],
  };

  afterEach(() => {
    grantedPermissions.current = null;
    viewerStation.current = undefined;
  });

  it('offers an officer Cancel event, and names an event lead', async () => {
    grantedPermissions.current = ['scheduling.manage'];
    renderWithRouter(<ShiftDetailPanel shift={tour as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Cancel event' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel shift' })).not.toBeInTheDocument();
    expect(screen.getByText('Event lead')).toBeInTheDocument();
    expect(screen.queryByText('Shift Officer')).not.toBeInTheDocument();
  });

  it('keeps Cancel shift and Shift Officer on a duty shift', async () => {
    grantedPermissions.current = ['scheduling.manage'];
    renderWithRouter(
      <ShiftDetailPanel
        shift={{ ...tour, is_outreach: false, outreach_title: null, outreach_roles: [] } as never}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('button', { name: 'Cancel shift' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByText('Shift Officer')).toBeInTheDocument();
  });

  it('leaves calling a shift off out at a shared station', async () => {
    grantedPermissions.current = ['scheduling.manage'];
    viewerStation.current = { id: 's-1' };
    renderWithRouter(
      <ShiftDetailPanel
        shift={{ ...tour, is_outreach: false, outreach_title: null, outreach_roles: [] } as never}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel shift' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});

describe('ShiftDetailPanel — filling two open seats of the same position', () => {
  const twoFirefighters = {
    ...shift,
    shift_officer_id: 'officer-9',
    shift_date: '2099-05-01',
    start_time: '2099-05-01T08:00:00Z',
    end_time: '2099-05-01T16:00:00Z',
    apparatus_positions: [
      { position: 'driver', required: true },
      { position: 'firefighter', required: true },
      { position: 'firefighter', required: true },
    ],
  };
  const mockCreate = vi.mocked(schedulingService.createAssignment);

  beforeEach(() => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({} as never);
    vi.mocked(schedulingService.getShift).mockReset();
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
    schedulingStoreState.members = [
      { id: 'member-a', label: 'Avery Hale' },
      { id: 'member-b', label: 'Blake Moss' },
    ] as never;
  });

  afterEach(() => {
    schedulingStoreState.members = [];
    grantedPermissions.current = null;
  });

  it('assigns a different member to each seat', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={twoFirefighters as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Fill All Open \(3\)/ }));
    const seats = screen.getAllByRole('combobox', { name: /^Member for Firefighter/ });
    expect(seats).toHaveLength(2);
    await user.selectOptions(seats[0] as HTMLElement, 'member-a');
    await user.selectOptions(seats[1] as HTMLElement, 'member-b');
    expect(seats[0]).toHaveValue('member-a');
    await user.click(screen.getByRole('button', { name: 'Assign 2 Members' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    expect(mockCreate).toHaveBeenCalledWith('shift-1', { user_id: 'member-a', position: 'firefighter' });
    expect(mockCreate).toHaveBeenCalledWith('shift-1', { user_id: 'member-b', position: 'firefighter' });
  });

  it('keeps a choice on its seat when an earlier seat opens', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValueOnce([
      { id: 'd-1', user_id: 'member-d', user_name: 'Drew Pike', position: 'driver', status: 'assigned' },
    ] as never);
    mockAssignments.mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={twoFirefighters as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Fill All Open \(2\)/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Member for Firefighter 1' }), 'member-a');

    // Removing the driver opens a seat ahead of the one already chosen.
    await user.click(screen.getByRole('button', { name: /Remove assignment/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm removal' }));
    await screen.findByRole('combobox', { name: 'Member for Driver/Operator' });
    expect(screen.getByRole('combobox', { name: 'Member for Driver/Operator' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Member for Firefighter 1' })).toHaveValue('member-a');

    await user.click(screen.getByRole('button', { name: 'Assign 1 Member' }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate).toHaveBeenCalledWith('shift-1', { user_id: 'member-a', position: 'firefighter' });
  });

  it('drops the choices when the crew layout changes under them', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const lineup = {
      ...twoFirefighters,
      apparatus_positions: [
        { position: 'driver', required: true },
        { position: 'officer', required: true },
        { position: 'firefighter', required: true },
      ],
    };
    const mockAssignments = vi.mocked(schedulingService.getShiftAssignments);
    mockAssignments.mockReset();
    mockAssignments.mockResolvedValueOnce([
      { id: 'd-1', user_id: 'member-d', user_name: 'Drew Pike', position: 'driver', status: 'assigned' },
    ] as never);
    mockAssignments.mockResolvedValue([]);
    // The refresh after the removal brings back a layout without the driver,
    // so every seat after it moves up one place.
    const mockGetShift = vi.mocked(schedulingService.getShift);
    let driverDropped = false;
    mockGetShift.mockImplementation(() =>
      Promise.resolve(
        (driverDropped ? { ...lineup, apparatus_positions: lineup.apparatus_positions.slice(1) } : lineup) as never
      )
    );
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={lineup as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Fill All Open \(2\)/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: /^Member for Officer/ }), 'member-a');

    driverDropped = true;
    await user.click(screen.getByRole('button', { name: /Remove assignment/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm removal' }));
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /^Member for Driver/ })).not.toBeInTheDocument());

    expect(screen.getByRole('combobox', { name: /^Member for Firefighter/ })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: /^Member for Officer/ })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Assign 0 Members' })).toBeDisabled();
  });

  it('lists the position once in the assign form', async () => {
    grantedPermissions.current = ['scheduling.assign', 'scheduling.view'];
    const user = userEvent.setup();
    renderWithRouter(<ShiftDetailPanel shift={twoFirefighters as never} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: /Assign someone/ }));
    const options = within(screen.getByRole('combobox', { name: 'Position' })).getAllByRole('option');
    expect(options.map((o) => o.getAttribute('value'))).toEqual(['driver', 'firefighter']);
  });
});

// Attendance is shown to the shift's crew, its officer and scheduling
// administrators. "0 of 1 crew checked in" from a refused read would tell
// anyone else that nobody turned up.
describe('ShiftDetailPanel attendance the viewer may not read', () => {
  const startedShift = { ...futureShift, shift_date: '2020-06-01', start_time: '2020-06-01T08:00:00Z' };

  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([myAssignment as never]);
    vi.mocked(schedulingService.getShiftAttendance).mockReset();
    vi.mocked(schedulingService.getShiftAttendance).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getShiftAttendance).mockResolvedValue([]);
  });

  it('gives no count', async () => {
    vi.mocked(schedulingService.getShiftAttendance).mockRejectedValue({ response: { status: 403, data: {} } });
    renderWithRouter(<ShiftDetailPanel shift={startedShift as never} onClose={vi.fn()} />);

    await screen.findAllByText('Test Member');
    await waitFor(() => expect(schedulingService.getShiftAttendance).toHaveBeenCalled());
    expect(screen.queryByText(/crew checked in/)).not.toBeInTheDocument();
  });

  it('gives the count to someone who may', async () => {
    renderWithRouter(<ShiftDetailPanel shift={startedShift as never} onClose={vi.fn()} />);
    expect(await screen.findByText(/0 of 1 crew checked in/)).toBeInTheDocument();
  });
});

describe('ShiftDetailPanel on a rig that cannot respond', () => {
  const rigShift = { ...shift, apparatus_id: 'rig-1', apparatus_unit_number: 'Engine 1' };

  it('warns, naming the rig, the status and the reason', async () => {
    const down = {
      ...rigShift,
      apparatus_unavailable: { status_name: 'Out of Service', since: '2019-12-28T15:00:00Z', reason: 'pump leak' },
    };
    renderWithRouter(<ShiftDetailPanel shift={down as never} onClose={vi.fn()} />);

    expect(await screen.findByRole('note')).toHaveTextContent('Engine 1 is Out of Service since Dec 28: pump leak');
  });

  it('says nothing when the shift carries no status', async () => {
    renderWithRouter(
      <ShiftDetailPanel shift={{ ...rigShift, apparatus_unavailable: null } as never} onClose={vi.fn()} />
    );

    await screen.findByRole('button', { name: 'Close out shift' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});
