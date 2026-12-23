import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { FleetBoardPage } from './FleetBoardPage';
import type { FleetApparatusReadiness, FleetReadinessResponse } from '../../../modules/inventory/types/equipmentCheck';

const mockGetFleetReadiness = vi.fn();
const mockGetMyChecklists = vi.fn();

// Equipment-check calls moved to modules/inventory when checklists
// became an Inventory feature; the scheduling service re-exports it.
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getFleetReadiness: (...a: unknown[]) => mockGetFleetReadiness(...a) as unknown,
    getMyChecklists: (...a: unknown[]) => mockGetMyChecklists(...a) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

const pullToRefresh = vi.hoisted(() => ({ handler: null as null | (() => Promise<void>) }));
vi.mock('../../../hooks/useRegisterPullToRefresh', () => ({
  useRegisterPullToRefresh: (handler: () => Promise<void>) => {
    pullToRefresh.handler = handler;
  },
}));

const mockCheckPermission = vi.fn(() => true);
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: mockCheckPermission }),
}));

function makeUnit(overrides: Partial<FleetApparatusReadiness> = {}): FleetApparatusReadiness {
  return {
    apparatusId: 'a-1',
    unitLabel: 'E-1',
    apparatusType: 'engine',
    source: 'apparatus',
    readiness: 'in_service',
    readinessReason: 'Checks current, nothing outstanding.',
    failedItemCount: 0,
    outOfServiceItemCount: 0,
    expiringItemCount: 0,
    restockItemCount: 0,
    dueTodayCount: 0,
    overdueCount: 0,
    expected: 7,
    completed: 7,
    completionRate: 100,
    recent: [
      { date: '2026-08-15', status: 'passed' },
      { date: '2026-08-16', status: 'passed' },
    ],
    asOf: '2026-08-16',
    ...overrides,
  };
}

function makeResponse(apparatus: FleetApparatusReadiness[]): FleetReadinessResponse {
  return {
    generatedAt: '2026-08-16T11:41:00Z',
    expiringWindowDays: 30,
    stripDates: 7,
    apparatus,
    totals: {
      inService: apparatus.filter((a) => a.readiness === 'in_service').length,
      attention: apparatus.filter((a) => a.readiness === 'attention').length,
      outOfService: apparatus.filter((a) => a.readiness === 'out_of_service').length,
      noChecks: apparatus.filter((a) => a.readiness === 'no_checks').length,
      dueToday: 0,
      overdue: 0,
      openFindings: 0,
      expiringItems: 0,
    },
  };
}

describe('FleetBoardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Shared across tests: a test that fails before rendering must not hand
    // the next one its handler.
    pullToRefresh.handler = null;
    mockCheckPermission.mockReturnValue(true);
    mockGetFleetReadiness.mockResolvedValue(makeResponse([makeUnit()]));
    mockGetMyChecklists.mockResolvedValue([]);
  });

  // App review B7 pass 7, EC2-31: a failed load left the board empty, and it
  // read "No apparatus found" with a link to set up templates.
  it('says readiness could not be loaded instead of that there is no apparatus', async () => {
    mockGetFleetReadiness.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<FleetBoardPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Fleet readiness could not be loaded');
    expect(screen.queryByText(/No apparatus found/)).not.toBeInTheDocument();
  });

  it("still shows the fleet when only the member's own checklists fail", async () => {
    mockGetMyChecklists.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<FleetBoardPage />);

    expect(await screen.findByRole('link', { name: /E-1/ })).toBeInTheDocument();
    // The strip of the member's own due checks cannot be shown, so the page
    // says so rather than drop it without a word.
    expect(screen.getByText(/your checks could not be loaded/i)).toBeInTheDocument();
  });

  it('drops the checks-waiting strip when a reload of them fails', async () => {
    // The strip and the warning that due checks are not shown must not
    // appear together: the strip would be the previous load's.
    mockGetFleetReadiness.mockRejectedValueOnce(new Error('Server error'));
    mockGetMyChecklists.mockResolvedValueOnce([
      {
        shiftId: 'shift-1',
        shiftDate: '2020-01-01',
        apparatusName: 'E1',
        templateId: 'tmpl-1',
        templateName: 'Engine Morning Check',
        checkTiming: 'start_of_shift',
        status: 'not_started',
        totalItems: 4,
        completedItems: 0,
        isOverdue: true,
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText('You have 1 check waiting')).toBeInTheDocument();

    mockGetMyChecklists.mockRejectedValueOnce(new Error('Server error'));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/your checks could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('You have 1 check waiting')).not.toBeInTheDocument();
  });

  it('says a refresh failed when it keeps the board it already showed', async () => {
    // The earlier board stays useful, but its "As of" time is now old, and a
    // toast alone was gone before anyone read the board.
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByRole('link', { name: /E-1/ })).toBeInTheDocument();

    mockGetFleetReadiness.mockRejectedValueOnce(new Error('Server error'));
    await act(async () => {
      await pullToRefresh.handler?.();
    });

    expect(screen.getByText(/could not be refreshed/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /E-1/ })).toBeInTheDocument();
  });

  it('renders an apparatus card keyed by its unit number', async () => {
    renderWithRouter(<FleetBoardPage />);
    // Scoped to the card: "In service" is also a summary-tile label above it.
    const card = await screen.findByRole('link', { name: /E-1/ });
    expect(within(card).getByText('E-1')).toBeInTheDocument();
    expect(within(card).getByText('In service')).toBeInTheDocument();
  });

  it('always shows the reason behind the readiness verdict', async () => {
    // The pill is a claim the app makes on the department's behalf; an officer
    // who disagrees has to be able to see what drove it.
    mockGetFleetReadiness.mockResolvedValue(
      makeResponse([
        makeUnit({
          readiness: 'out_of_service',
          readinessReason: '1 item marked out of service on the last check.',
          outOfServiceItemCount: 1,
        }),
      ])
    );
    renderWithRouter(<FleetBoardPage />);
    const card = await screen.findByRole('link', { name: /E-1/ });
    expect(within(card).getByText('1 item marked out of service on the last check.')).toBeInTheDocument();
    expect(within(card).getByText('Out of service')).toBeInTheDocument();
  });

  it('links each card to that apparatus', async () => {
    renderWithRouter(<FleetBoardPage />);
    const link = await screen.findByRole('link', { name: /E-1/ });
    expect(link).toHaveAttribute('href', '/inventory/checklists/apparatus/a-1');
  });

  it('shows an em dash rather than 0% when nothing was owed', async () => {
    // Every occasion was out of service or not yet due. "0%" would accuse a
    // crew of missing checks that were never theirs to do.
    mockGetFleetReadiness.mockResolvedValue(
      makeResponse([makeUnit({ completionRate: null, expected: 0, completed: 0 })])
    );
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText('—')).toBeInTheDocument();
  });

  it('surfaces overdue checks in the member strip', async () => {
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 's-1',
        shiftDate: '2026-08-11',
        apparatusName: 'E-2',
        templateId: 't-1',
        templateName: 'Engine Daily Check',
        checkTiming: 'start_of_shift',
        status: 'not_started',
        isOverdue: true,
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText('You have 1 check waiting')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
  });

  it('lists a past-dated check whose shift is still running as due, not overdue', async () => {
    // An overnight shift dated yesterday: owed now, but late only once the
    // server says its shift has ended.
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 's-n',
        shiftDate: '2026-08-11',
        apparatusName: 'E-2',
        templateId: 't-2',
        templateName: 'Engine End of Shift',
        checkTiming: 'end_of_shift',
        status: 'not_started',
        isOverdue: false,
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText('You have 1 check waiting')).toBeInTheDocument();
    expect(screen.queryByText(/\d+ overdue/)).not.toBeInTheDocument();
    expect(screen.getByText(/Engine End of Shift \(due now\)/)).toBeInTheDocument();
  });

  it('leaves future checks out of the member strip', async () => {
    // A check due next week is not waiting on anyone yet — putting it in the
    // strip is exactly the noise the old card grid had.
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 's-9',
        shiftDate: '2099-01-01',
        apparatusName: 'E-1',
        templateId: 't-1',
        templateName: 'Engine Daily Check',
        checkTiming: 'start_of_shift',
        status: 'not_started',
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    await screen.findByText('E-1');
    expect(screen.queryByText(/check waiting/)).not.toBeInTheDocument();
  });

  // A filed check is done — including one that failed, whose follow-up belongs
  // to the officer. My Checklists already reads "Submitted for this shift" for
  // these rows; the strip used to count them as waiting by date alone.
  it.each(['pass', 'fail', 'out_of_service'])(
    'leaves a %s check already filed today out of the strip',
    async (status) => {
      mockGetMyChecklists.mockResolvedValue([
        {
          shiftId: 's-1',
          shiftDate: '2026-08-11',
          apparatusName: 'E-2',
          templateId: 't-1',
          templateName: 'Engine Daily Check',
          checkTiming: 'start_of_shift',
          status,
        },
      ]);
      renderWithRouter(<FleetBoardPage />);
      await screen.findByText('E-1');
      expect(screen.queryByText(/check(s)? waiting/)).not.toBeInTheDocument();
    }
  );

  it('counts only the unfiled check when one of two is already filed', async () => {
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 's-1',
        shiftDate: '2026-08-11',
        apparatusName: 'E-2',
        templateId: 't-1',
        templateName: 'Engine Daily Check',
        checkTiming: 'start_of_shift',
        status: 'fail',
      },
      {
        shiftId: 's-1',
        shiftDate: '2026-08-11',
        apparatusName: 'E-2',
        templateId: 't-2',
        templateName: 'Engine End of Shift',
        checkTiming: 'end_of_shift',
        status: 'not_started',
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText('You have 1 check waiting')).toBeInTheDocument();
  });

  it('counts as in progress only checks that are waiting now', async () => {
    const check = {
      shiftId: 's-1',
      shiftDate: '2020-01-01',
      apparatusName: 'E-2',
      templateId: 't-1',
      templateName: 'Engine Daily Check',
      checkTiming: 'start_of_shift',
      status: 'not_started',
    };
    mockGetMyChecklists.mockResolvedValue([
      check,
      { ...check, shiftId: 's-9', shiftDate: '2999-01-01', status: 'in_progress' },
    ]);
    renderWithRouter(<FleetBoardPage />);
    const strip = await screen.findByRole('link', { name: /You have 1 check waiting/ });
    expect(strip).not.toHaveTextContent('in progress');
  });

  it("links the strip to the member's own checklists", async () => {
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 's-1',
        shiftDate: '2026-08-11',
        apparatusName: 'E-2',
        templateId: 't-1',
        templateName: 'Engine Daily Check',
        checkTiming: 'start_of_shift',
        status: 'not_started',
      },
    ]);
    renderWithRouter(<FleetBoardPage />);
    // A link now, not an in-place swap: the scheduling tab that hosted both
    // views is gone and a member's own checklists have a route of their own.
    const strip = await screen.findByRole('link', { name: /You have 1 check waiting/ });
    expect(strip).toHaveAttribute('href', '/inventory/checklists/my');
  });

  it('shows an empty state when the department has no apparatus', async () => {
    mockGetFleetReadiness.mockResolvedValue(makeResponse([]));
    renderWithRouter(<FleetBoardPage />);
    expect(await screen.findByText(/No apparatus found/)).toBeInTheDocument();
  });

  it('requests readiness and the member checklists once each', async () => {
    renderWithRouter(<FleetBoardPage />);
    await waitFor(() => {
      expect(mockGetFleetReadiness).toHaveBeenCalledTimes(1);
    });
    expect(mockGetMyChecklists).toHaveBeenCalledTimes(1);
  });

  it('hides the template link from someone who cannot manage them', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<FleetBoardPage />);
    await screen.findByText('E-1');
    expect(screen.queryByRole('link', { name: /Templates/ })).not.toBeInTheDocument();
  });

  it('filters the board to the rigs a summary chip counts, and back', async () => {
    const user = userEvent.setup();
    mockGetFleetReadiness.mockResolvedValue(
      makeResponse([
        makeUnit(),
        makeUnit({ apparatusId: 'a-2', unitLabel: 'T-1', readiness: 'attention', failedItemCount: 2 }),
      ])
    );
    renderWithRouter(<FleetBoardPage />);

    const chip = await screen.findByRole('button', { name: '1 need attention' });
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: /T-1/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /E-1/ })).not.toBeInTheDocument();

    await user.click(chip);
    expect(screen.getByRole('link', { name: /E-1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 apparatus' })).toHaveAttribute('aria-pressed', 'true');
    // A readiness with nobody in it offers no chip to tap.
    expect(screen.queryByRole('button', { name: /out of service/ })).not.toBeInTheDocument();
  });

  it('shows only the counts that are not zero, and keeps the legend one tap away', async () => {
    const user = userEvent.setup();
    mockGetFleetReadiness.mockResolvedValue(
      makeResponse([makeUnit({ failedItemCount: 1, outOfServiceItemCount: 1, completionRate: 85.7 })])
    );
    renderWithRouter(<FleetBoardPage />);

    const card = await screen.findByRole('link', { name: /E-1/ });
    expect(within(card).getByText('2 findings')).toBeInTheDocument();
    expect(within(card).getByText('86%')).toBeInTheDocument();
    expect(within(card).queryByText(/expiring/)).not.toBeInTheDocument();
    expect(within(card).queryByText(/missed/)).not.toBeInTheDocument();
    expect(screen.queryByText('Passed')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'What the coloured squares mean' }));
    const legend = screen.getByRole('dialog', { name: 'Reading the check strip' });
    expect(within(legend).getByText('Passed')).toBeInTheDocument();
    expect(within(legend).getByText('Missed')).toBeInTheDocument();
  });
});
