import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';
import { ShiftDetailPanel } from './ShiftDetailPanel';
import { schedulingService } from '../../modules/scheduling/services/api';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import { getTodayLocalDate } from '../../utils/dateFormatting';

const HOUR = 3_600_000;
const DEPARTMENT_TZ = 'America/New_York';
// The panel compares a shift's date with the department's today. The UTC date is
// already tomorrow in the evening there, which made a running shift a future one.
const today = () => getTodayLocalDate(DEPARTMENT_TZ);

const shift = (over: Record<string, unknown> = {}) => ({
  id: 'shift-1',
  organization_id: 'org-1',
  shift_date: '2099-03-02',
  start_time: '2099-03-02T12:00:00Z',
  end_time: '2099-03-03T00:00:00Z',
  status: 'scheduled',
  is_finalized: false,
  positions: [],
  ...over,
});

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
    finalizeShift: vi.fn(),
    getCloseoutState: vi.fn(),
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
  shiftApparatus: [] as { id: string; name: string; unit_number: string }[],
  loadShiftApparatus: vi.fn(),
  members: [] as { id: string; label: string }[],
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
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const open = (over: Record<string, unknown> = {}) =>
  renderWithRouter(<ShiftDetailPanel shift={shift(over) as never} onClose={vi.fn()} onRefresh={vi.fn()} />);

const crew = (id: string, userId: string, position: string) => ({
  id,
  shift_id: 'shift-1',
  user_id: userId,
  user_name: `Member ${userId}`,
  position,
  status: 'confirmed',
});

/** What the last save sent. */
const savedPayload = () => vi.mocked(schedulingService.updateShift).mock.calls[0]?.[1] as Record<string, unknown>;

describe('ShiftDetailPanel, scheduling review', () => {
  beforeEach(() => {
    grantedPermissions.current = null;
    schedulingStoreState.members = [];
    schedulingStoreState.shiftApparatus = [];
    schedulingStoreState.callTrackingMode = 'detailed';
    const reset = (fn: unknown, value: unknown) => {
      vi.mocked(fn as () => unknown).mockReset();
      vi.mocked(fn as () => unknown).mockResolvedValue(value);
    };
    reset(schedulingService.getShiftAssignments, []);
    reset(schedulingService.getShift, null);
    reset(schedulingService.getMyAttendance, null);
    reset(schedulingService.getEligiblePositions, { positions: ['firefighter'], is_excluded: false });
    reset(schedulingService.checkOut, { duration_minutes: 60 });
    reset(schedulingService.createAssignment, {});
    reset(schedulingService.updateShift, shift());
    reset(schedulingService.finalizeShift, shift());
    reset(schedulingService.getCloseoutState, { pass_down_notes: null });
    reset(equipmentCheckService.getShiftChecklists, []);
    vi.mocked(toast).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  describe('checking out before the shift ends', () => {
    const running = () => ({
      shift_date: today(),
      start_time: new Date(Date.now() - HOUR).toISOString(),
      end_time: new Date(Date.now() + 3 * HOUR).toISOString(),
    });

    beforeEach(() => {
      vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([crew('a1', 'user-1', 'driver')] as never);
      vi.mocked(schedulingService.getMyAttendance).mockResolvedValue({
        checked_in_at: new Date(Date.now() - HOUR).toISOString(),
      } as never);
    });

    it('asks first, and keeps the member checked in when they say so', async () => {
      const user = userEvent.setup();
      open(running());
      await user.click(await screen.findByRole('button', { name: 'Check Out' }));

      expect(schedulingService.checkOut).not.toHaveBeenCalled();
      await user.click(await screen.findByRole('button', { name: 'Stay checked in' }));
      expect(schedulingService.checkOut).not.toHaveBeenCalled();
    });

    it('checks out once they agree', async () => {
      const user = userEvent.setup();
      open(running());
      await user.click(await screen.findByRole('button', { name: 'Check Out' }));
      await user.click(await screen.findByRole('button', { name: 'Check out now' }));
      await waitFor(() => expect(schedulingService.checkOut).toHaveBeenCalledWith('shift-1'));
    });
  });

  describe('editing', () => {
    // 07:00 Monday to 07:00 Wednesday, Eastern.
    const twoDay = { start_time: '2099-03-02T12:00:00Z', end_time: '2099-03-04T12:00:00Z' };
    const edit = async (user: ReturnType<typeof userEvent.setup>) =>
      user.click(await screen.findByRole('button', { name: 'Edit' }));
    const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Save' }));

    it('keeps a 48 hour shift 48 hours long when its date moves', async () => {
      const user = userEvent.setup();
      open(twoDay);
      await edit(user);
      fireEvent.change(screen.getByLabelText('Shift Date'), { target: { value: '2099-03-03' } });
      expect(screen.getByLabelText('Ends On')).toHaveValue('2099-03-05');
      await save(user);

      await waitFor(() => expect(schedulingService.updateShift).toHaveBeenCalled());
      expect(new Date(savedPayload().start_time as string).toISOString()).toBe('2099-03-03T12:00:00.000Z');
      expect(new Date(savedPayload().end_time as string).toISOString()).toBe('2099-03-05T12:00:00.000Z');
    });

    it('shortens it when the officer picks an earlier last day', async () => {
      const user = userEvent.setup();
      open(twoDay);
      await edit(user);
      fireEvent.change(screen.getByLabelText('Ends On'), { target: { value: '2099-03-03' } });
      await save(user);

      await waitFor(() => expect(schedulingService.updateShift).toHaveBeenCalled());
      expect(new Date(savedPayload().end_time as string).toISOString()).toBe('2099-03-03T12:00:00.000Z');
    });

    it('shows the retired vehicle and departed officer the shift still has', async () => {
      const user = userEvent.setup();
      schedulingStoreState.shiftApparatus = [{ id: 'ap-2', name: 'Engine 2', unit_number: 'E2' }];
      schedulingStoreState.members = [{ id: 'user-2', label: 'Lee, Kim' }];
      open({
        apparatus_id: 'ap-1',
        apparatus_unit_number: 'E1',
        shift_officer_id: 'user-9',
        shift_officer_name: 'Pat Gone',
      });
      await edit(user);

      expect(screen.getByLabelText('Apparatus')).toHaveDisplayValue('E1 (no longer in service)');
      expect(screen.getByLabelText('Shift Officer')).toHaveDisplayValue('Pat Gone');
    });
  });

  describe('the crew board', () => {
    const seats = [
      { position: 'driver', required: true },
      { position: 'firefighter', required: false },
    ];

    it('offers no seat once sign-up has closed, and says why', async () => {
      grantedPermissions.current = [];
      open({
        positions: seats,
        apparatus_positions: seats,
        signup_closed_reason: 'Signup for this shift has closed.',
        ...{
          shift_date: today(),
          start_time: new Date(Date.now() - HOUR).toISOString(),
          end_time: new Date(Date.now() + 3 * HOUR).toISOString(),
        },
      });
      expect(await screen.findByText(/Ask a duty officer to add you/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /sign up/i })).not.toBeInTheDocument();
    });

    it('does not call a shift short when only an optional seat is empty', async () => {
      vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([crew('a1', 'user-2', 'driver')] as never);
      open({
        positions: seats,
        apparatus_positions: seats,
        shift_date: today(),
        start_time: new Date(Date.now() - HOUR).toISOString(),
        end_time: new Date(Date.now() + 3 * HOUR).toISOString(),
      });
      // A generous timeout: this assertion measured ~1030ms against the
      // default 1000ms under a full, heavily parallel CI run (955 workers),
      // which is resource contention, not a slow app — the same render
      // resolves in a few ms run alone or at any other time of day.
      expect(await screen.findByText(/1 of 2 positions filled/, {}, { timeout: 5000 })).toBeInTheDocument();
      expect(screen.queryByText(/running short/)).not.toBeInTheDocument();
    });

    it('calls it short when the required seat is the empty one', async () => {
      vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([
        crew('a1', 'user-2', 'firefighter'),
      ] as never);
      open({
        positions: seats,
        apparatus_positions: seats,
        shift_date: today(),
        start_time: new Date(Date.now() - HOUR).toISOString(),
        end_time: new Date(Date.now() + 3 * HOUR).toISOString(),
      });
      // Same load-margin reasoning as the sibling test above.
      expect(
        await screen.findByText(/1 of 2 positions filled — running short/, {}, { timeout: 5000 })
      ).toBeInTheDocument();
    });

    it('passes on the warnings from filling several seats at once', async () => {
      const user = userEvent.setup();
      schedulingStoreState.members = [{ id: 'user-2', label: 'Lee, Kim' }];
      vi.mocked(schedulingService.createAssignment).mockResolvedValue({
        overtime_warnings: ['Kim Lee would pass 48 hours this week.'],
      } as never);
      open({ positions: seats, apparatus_positions: seats });
      await user.click(await screen.findByRole('button', { name: /fill all open/i }));
      await user.selectOptions(screen.getByLabelText(/^Member for Driver/i), 'user-2');
      await user.click(screen.getByRole('button', { name: 'Assign 1 Member' }));

      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith('Kim Lee would pass 48 hours this week.', expect.anything())
      );
    });
  });

  it('offers to continue a check whose badge says it is in progress', async () => {
    vi.mocked(equipmentCheckService.getShiftChecklists).mockResolvedValue(DEFAULT_CHECKLISTS);
    const user = userEvent.setup();
    open({ shift_date: today() });
    await user.click(await screen.findByRole('button', { name: /Equipment Checks/ }));
    expect(await screen.findByText(/In Progress 1\/2/)).toBeInTheDocument();
    expect(screen.getByText(/Continue check → 1 item remaining/)).toBeInTheDocument();
  });

  it("shows a reopened shift's pass-down, and clears it when the officer does", async () => {
    const user = userEvent.setup();
    vi.mocked(schedulingService.getCloseoutState).mockResolvedValue({ pass_down_notes: 'Pump leaks' } as never);
    open({ shift_date: '2020-01-01', start_time: '2020-01-01T08:00:00Z', end_time: '2020-01-01T16:00:00Z' });
    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));
    const box = screen.getByLabelText(/pass-down to next crew/i);
    await waitFor(() => expect(box).toHaveValue('Pump leaks'));

    await user.clear(box);
    const dialog = within(screen.getByRole('dialog'));
    const buttons = dialog.getAllByRole('button', { name: /close out|finalize/i });
    await user.click(buttons[buttons.length - 1] as HTMLElement);
    await waitFor(() => expect(schedulingService.finalizeShift).toHaveBeenCalled());
    expect(vi.mocked(schedulingService.finalizeShift).mock.calls[0]?.[2]).toMatchObject({ pass_down_notes: '' });
  });
});
