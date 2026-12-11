import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';
import { ShiftDetailPanel } from './ShiftDetailPanel';
import { schedulingService } from '../../modules/scheduling/services/api';

// A shift that has ended, so the officer is offered the close-out.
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
// The wizard's own steps are covered by its tests; here it only has to report
// that it finalized, which is the panel's cue to re-read the shift.
vi.mock('./ShiftCloseoutWizard', () => ({
  ShiftCloseoutWizard: ({ onFinalized }: { onFinalized: () => void }) => (
    <button type="button" onClick={onFinalized}>
      Wizard finalized
    </button>
  ),
}));

// App review B19 pass 9 (SCH2-69): after the wizard closed a shift out, the
// panel re-read it with a bare promise. A failed re-read was an unhandled
// rejection: the officer was told nothing, and the panel went on showing the
// shift as open, with Close out still offered.
describe('ShiftDetailPanel close-out wizard, app review B19 pass 9', () => {
  beforeEach(() => {
    vi.mocked(schedulingService.getShiftAssignments).mockReset();
    vi.mocked(schedulingService.getShiftAssignments).mockResolvedValue([]);
    vi.mocked(schedulingService.getShift).mockReset();
    vi.mocked(schedulingService.getShift).mockResolvedValue(null as never);
    vi.mocked(toast.error).mockReset();
    schedulingStoreState.callTrackingMode = 'count_only';
  });

  afterEach(() => {
    schedulingStoreState.callTrackingMode = 'detailed';
  });

  it('says the shift was closed out when the re-read after it fails', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    renderWithRouter(<ShiftDetailPanel shift={shift as never} onClose={vi.fn()} onRefresh={onRefresh} />);

    await user.click(await screen.findByRole('button', { name: 'Close out shift' }));
    vi.mocked(schedulingService.getShift).mockRejectedValueOnce(new Error('Network Error'));
    await user.click(screen.getByRole('button', { name: 'Wizard finalized' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/closed out, but .* could not be refreshed/i));
    });
    expect(onRefresh).toHaveBeenCalled();
  });
});
