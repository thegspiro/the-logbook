import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { CheckLogPage } from './CheckLogPage';
import type { CheckLogEntry, CheckLogResponse } from '../../../modules/inventory/types/equipmentCheck';
import { withoutKeys } from '../../../test/withoutKeys';

const mockGetCheckLog = vi.fn();

// Equipment-check calls moved to modules/inventory when checklists became an
// Inventory feature. Scheduling imports this module directly where it still
// needs checks; there is no re-export from the scheduling service.
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getCheckLog: (...a: unknown[]) => mockGetCheckLog(...a) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('../../../hooks/useRegisterPullToRefresh', () => ({
  useRegisterPullToRefresh: () => undefined,
}));

// The way back from the log is the Operations section strip, which offers only
// the sections the viewer's grants open — so the grants are the test's input.
const mockCheckPermission = vi.fn<(permission: string) => boolean>();
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { checkPermission: (p: string) => boolean; user: null }) => unknown) =>
    selector({ checkPermission: (p: string) => mockCheckPermission(p), user: null }),
}));
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ enabledModules: null, isLoading: false, isModuleOn: () => true }),
}));

/** A crew member: submits checks, holds no fleet-board grant. */
const CREW_GRANTS = (p: string) => p === 'inventory.check_submit';
/** An officer who can open the fleet board. */
const FLEET_GRANTS = (p: string) => p === 'inventory.check_view';

const sections = () => within(screen.getByRole('navigation', { name: 'Operations sections' }));

function makeEntry(overrides: Partial<CheckLogEntry> = {}): CheckLogEntry {
  return {
    shiftId: 's-1',
    shiftDate: '2026-08-15',
    apparatusId: 'a-1',
    unitLabel: 'E-1',
    templateId: 't-1',
    templateName: 'Engine Daily Check',
    checkTiming: 'start_of_shift',
    status: 'passed',
    checkId: 'chk-1',
    checkedAt: '2026-08-15T11:12:00Z',
    checkedByName: 'Kelly Moreno',
    totalItems: 9,
    completedItems: 9,
    failedItems: 0,
    findingCount: 0,
    findings: [],
    ...overrides,
  };
}

function makeResponse(overrides: Partial<CheckLogResponse> = {}): CheckLogResponse {
  return {
    windowDates: 14,
    dates: ['2026-08-15', '2026-08-16'],
    scope: 'fleet',
    rows: [
      {
        apparatusId: 'a-1',
        unitLabel: 'E-1',
        apparatusType: 'engine',
        cells: [
          {
            date: '2026-08-15',
            status: 'passed',
            checks: [
              {
                checkId: 'chk-1',
                templateName: 'Engine Daily Check',
                checkTiming: 'start_of_shift',
                status: 'passed',
                findingCount: 0,
              },
            ],
          },
          { date: '2026-08-16', status: null, checks: [] },
        ],
        expected: 1,
        completed: 1,
        completionRate: 100,
      },
    ],
    entries: [makeEntry()],
    summary: {
      expected: 1,
      completed: 1,
      completionRate: 100,
      missed: 0,
      withFindings: 0,
      outOfServiceDays: 0,
    },
    ...overrides,
  };
}

describe('CheckLogPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCheckLog.mockResolvedValue(makeResponse());
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation(FLEET_GRANTS);
  });

  it('says the log could not be loaded rather than that nothing was expected', async () => {
    mockGetCheckLog.mockReset();
    mockGetCheckLog.mockRejectedValueOnce(new Error('Server is down'));
    mockGetCheckLog.mockResolvedValue(makeResponse());
    renderWithRouter(<CheckLogPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down');
    expect(screen.queryByText('Nothing in this window')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('keeps the newest window when an older request answers last', async () => {
    let finishFirst: (value: CheckLogResponse) => void = () => undefined;
    mockGetCheckLog.mockReset();
    mockGetCheckLog.mockImplementationOnce(() => new Promise<CheckLogResponse>((resolve) => (finishFirst = resolve)));
    mockGetCheckLog.mockResolvedValue(
      makeResponse({ summary: { ...makeResponse().summary, expected: 7, completionRate: 50 } })
    );
    renderWithRouter(<CheckLogPage />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Last 7' }));
    expect(await screen.findByText('50%')).toBeInTheDocument();

    await act(async () => {
      finishFirst(makeResponse());
      await Promise.resolve();
    });
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('opens on the grid for a fleet-scoped caller', async () => {
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'E-1' })).toHaveAttribute('href', '/inventory/checklists/apparatus/a-1');
  });

  it('withholds the grid from a member scoped to their own checks', async () => {
    // A matrix built from one member's checks would be read as fleet coverage.
    mockGetCheckLog.mockResolvedValue(makeResponse({ scope: 'own', rows: [] }));
    renderWithRouter(<CheckLogPage />);
    await screen.findByText('Engine Daily Check');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Grid/ })).not.toBeInTheDocument();
  });

  it('names the checklist revision a check was judged against', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({ scope: 'own', rows: [], entries: [makeEntry({ templateRevision: 3 })] })
    );
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByText('Revision 3')).toBeInTheDocument();
  });

  it('describes a member-scoped log as their own checks', async () => {
    mockGetCheckLog.mockResolvedValue(makeResponse({ scope: 'own', rows: [] }));
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByText('Checks you performed')).toBeInTheDocument();
  });

  // The fleet board takes inventory.check_view, which a member reading their
  // own log does not hold: "← Fleet" led them to Access Denied. The back link
  // is now the section strip, so the same promise is asserted against it.
  it('sends a member back to their own checklists, not the fleet board', async () => {
    mockCheckPermission.mockImplementation(CREW_GRANTS);
    mockGetCheckLog.mockResolvedValue(makeResponse({ scope: 'own', rows: [] }));
    renderWithRouter(<CheckLogPage />);
    await screen.findByText('Checks you performed');
    expect(sections().getByRole('link', { name: /My Checklists/ })).toHaveAttribute('href', '/inventory/checklists/my');
    expect(sections().queryByRole('link', { name: /Fleet/ })).not.toBeInTheDocument();
  });

  // W46-6: the fleet board refuses a member, so the log must not offer it.
  it('offers the way back to the fleet board only to whoever may open it', async () => {
    mockCheckPermission.mockImplementation(CREW_GRANTS);
    mockGetCheckLog.mockResolvedValue(makeResponse({ scope: 'own', rows: [] }));
    const { unmount } = renderWithRouter(<CheckLogPage />);
    await screen.findByText('Checks you performed');
    expect(sections().queryByRole('link', { name: /Fleet/ })).not.toBeInTheDocument();
    unmount();

    mockCheckPermission.mockImplementation(FLEET_GRANTS);
    mockGetCheckLog.mockResolvedValue(makeResponse());
    renderWithRouter(<CheckLogPage />);
    await screen.findByRole('table');
    expect(sections().getByRole('link', { name: /Fleet Readiness/ })).toHaveAttribute('href', '/inventory/checklists');
  });

  it('shows a missed check as a row of its own', async () => {
    // The entire reason for the expected-vs-actual query: a check that never
    // happened has no record, so without this it would simply be absent.
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        entries: [
          // The server sends no checkId for a check that never happened.
          withoutKeys(
            makeEntry({ status: 'missed' }),
            'checkId',
            'checkedAt',
            'checkedByName',
            'totalItems',
            'completedItems'
          ),
        ],
        summary: {
          expected: 1,
          completed: 0,
          completionRate: 0,
          missed: 1,
          withFindings: 0,
          outOfServiceDays: 0,
        },
      })
    );
    renderWithRouter(<CheckLogPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Log/ }));
    expect(screen.getByText('Missed')).toBeInTheDocument();
    expect(screen.getByText(/nobody submitted this check/)).toBeInTheDocument();
  });

  it('lists what a failing check found', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        entries: [
          makeEntry({
            status: 'failed',
            failedItems: 1,
            findingCount: 1,
            findings: ['SCBA bottle #4'],
          }),
        ],
      })
    );
    renderWithRouter(<CheckLogPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Log/ }));
    expect(screen.getByText('SCBA bottle #4')).toBeInTheDocument();
  });

  it('says how many findings were truncated', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        entries: [makeEntry({ status: 'failed', findingCount: 8, findings: ['A', 'B'] })],
      })
    );
    renderWithRouter(<CheckLogPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Log/ }));
    expect(screen.getByText(/\+6 more/)).toBeInTheDocument();
  });

  it('requests a different window when one is chosen', async () => {
    renderWithRouter(<CheckLogPage />);
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: 'Last 30' }));
    await waitFor(() => {
      expect(mockGetCheckLog).toHaveBeenLastCalledWith({ dates: 30 });
    });
  });

  it('pins the request to one apparatus when scoped', async () => {
    renderWithRouter(<CheckLogPage apparatusId="a-1" showHeader={false} />);
    await waitFor(() => {
      expect(mockGetCheckLog).toHaveBeenCalledWith({ dates: 14, apparatus_id: 'a-1' });
    });
    expect(screen.queryByRole('heading', { name: 'Check log' })).not.toBeInTheDocument();
  });

  it('filters the log by rig, member or item', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        entries: [
          makeEntry({ checkedByName: 'Kelly Moreno' }),
          makeEntry({ shiftId: 's-2', unitLabel: 'M-2', checkedByName: 'Dana Whitfield' }),
        ],
      })
    );
    renderWithRouter(<CheckLogPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Log/ }));
    expect(screen.getByText('Dana Whitfield')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Filter the log'), 'Kelly');
    await waitFor(() => {
      expect(screen.queryByText('Dana Whitfield')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Kelly Moreno')).toBeInTheDocument();
  });

  it('shows an empty state when nothing was expected in the window', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        dates: [],
        rows: [],
        entries: [],
        summary: {
          expected: 0,
          completed: 0,
          completionRate: null,
          missed: 0,
          withFindings: 0,
          outOfServiceDays: 0,
        },
      })
    );
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByText('Nothing in this window')).toBeInTheDocument();
  });

  it('renders a rate of null as an em dash', async () => {
    mockGetCheckLog.mockResolvedValue(
      makeResponse({
        summary: {
          expected: 0,
          completed: 0,
          completionRate: null,
          missed: 0,
          withFindings: 0,
          outOfServiceDays: 0,
        },
      })
    );
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByText('—')).toBeInTheDocument();
  });

  describe('the unresolved list the dashboard links to', () => {
    beforeEach(() => {
      mockGetCheckLog.mockReset();
      mockGetCheckLog.mockImplementation((params: { unresolved?: boolean }) =>
        Promise.resolve(
          params.unresolved
            ? makeResponse({
                rows: [],
                entries: [
                  makeEntry({
                    checkId: 'old',
                    shiftId: null,
                    shiftDate: '2026-01-04',
                    status: 'failed',
                    templateName: 'Pump Check',
                  }),
                  makeEntry({
                    checkId: 'older',
                    shiftId: null,
                    shiftDate: '2026-01-03',
                    status: 'partial',
                    templateName: 'Pump Check',
                    unitLabel: '',
                  }),
                ],
              })
            : makeResponse()
        )
      );
      window.history.replaceState({}, '', '/inventory/checklists/log?unresolved=1');
    });

    afterEach(() => {
      window.history.replaceState({}, '', '/');
    });

    it('asks the server for the list and shows no window, grid or rate beside it', async () => {
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findAllByText('Pump Check')).toHaveLength(2);
      expect(screen.getByText('No unit')).toBeInTheDocument();
      expect(mockGetCheckLog).toHaveBeenCalledTimes(1);
      expect(mockGetCheckLog).toHaveBeenCalledWith({ unresolved: true });
      expect(
        within(screen.getByRole('status', { name: 'Active filter' })).getByText(
          'failed or unfinished checks not passed since'
        )
      ).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Window length' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('check-log-summary')).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('returns to the ordinary log from Show all checks', async () => {
      renderWithRouter(<CheckLogPage />);
      await screen.findAllByText('Pump Check');

      await userEvent.click(screen.getByRole('button', { name: 'Show all checks' }));

      expect(await screen.findByText('Engine Daily Check')).toBeInTheDocument();
      expect(window.location.search).toBe('');
      expect(mockGetCheckLog).toHaveBeenLastCalledWith({ dates: 14 });
      expect(screen.getByRole('group', { name: 'Window length' })).toBeInTheDocument();
    });

    it('says so when every fault has been passed since', async () => {
      mockGetCheckLog.mockResolvedValue(makeResponse({ rows: [], entries: [] }));
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findByText('No unresolved checks')).toBeInTheDocument();
    });
  });

  describe('the summary line', () => {
    beforeEach(() => {
      mockGetCheckLog.mockReset();
      mockGetCheckLog.mockResolvedValue(makeResponse());
      window.history.replaceState({}, '', '/inventory/checklists/log');
    });

    afterEach(() => {
      window.history.replaceState({}, '', '/');
    });

    const withProblems = () =>
      makeResponse({
        entries: [
          makeEntry({ status: 'passed', templateName: 'Engine Daily Check' }),
          withoutKeys(
            makeEntry({ shiftId: 's-2', status: 'missed', templateName: 'Ladder Daily Check' }),
            'checkId',
            'checkedAt',
            'checkedByName',
            'totalItems',
            'completedItems'
          ),
          // A finding under an outcome other than `failed` — the reason the
          // chip filters on findings, not on the outcome.
          makeEntry({
            shiftId: 's-3',
            status: 'out_of_service',
            templateName: 'Tower Daily Check',
            findingCount: 1,
            findings: ['Aerial hydraulics'],
          }),
        ],
        summary: { expected: 3, completed: 2, completionRate: 67, missed: 1, withFindings: 1, outOfServiceDays: 0 },
      });

    it('reads as one line, and offers no chip with nothing behind it', async () => {
      renderWithRouter(<CheckLogPage />);
      const line = await screen.findByTestId('check-log-summary');
      expect(line).toHaveTextContent('100% completed · 1 expected');
      expect(within(line).queryByRole('button')).not.toBeInTheDocument();
    });

    it('opens the log narrowed to missed checks, and clears on a second tap', async () => {
      mockGetCheckLog.mockResolvedValue(withProblems());
      renderWithRouter(<CheckLogPage />);
      await screen.findByRole('table');

      const chip = screen.getByRole('button', { name: '1 missed' });
      await userEvent.click(chip);

      expect(window.location.search).toBe('?status=missed');
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.getByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.queryByText('Engine Daily Check')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '1 missed' })).toHaveAttribute('aria-pressed', 'true');

      await userEvent.click(screen.getByRole('button', { name: '1 missed' }));

      expect(window.location.search).toBe('');
      // Clearing widens the list; it does not send the officer back to the grid.
      expect(screen.getByText('Engine Daily Check')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('lists every check the found-a-problem count counted, whatever its outcome', async () => {
      mockGetCheckLog.mockResolvedValue(withProblems());
      renderWithRouter(<CheckLogPage />);
      await screen.findByRole('table');

      await userEvent.click(screen.getByRole('button', { name: '1 found a problem' }));

      expect(window.location.search).toBe('?findings=1');
      expect(screen.getByText('Tower Daily Check')).toBeInTheDocument();
      expect(screen.queryByText('Ladder Daily Check')).not.toBeInTheDocument();
      const banner = screen.getByRole('status', { name: 'Active filter' });
      expect(within(banner).getByText('checks that found a problem')).toBeInTheDocument();
    });

    it('swaps one chip for the other rather than stacking them', async () => {
      mockGetCheckLog.mockResolvedValue(withProblems());
      window.history.replaceState({}, '', '/inventory/checklists/log?status=missed');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Ladder Daily Check');

      await userEvent.click(screen.getByRole('button', { name: '1 found a problem' }));

      expect(window.location.search).toBe('?findings=1');
      expect(screen.getByRole('button', { name: '1 missed' })).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('a day in the grid', () => {
    beforeEach(() => {
      mockGetCheckLog.mockReset();
      mockGetCheckLog.mockResolvedValue(
        makeResponse({
          rows: [
            {
              apparatusId: 'a-1',
              unitLabel: 'E-1',
              cells: [
                {
                  date: '2026-08-15',
                  status: 'failed',
                  checks: [
                    {
                      checkId: 'chk-1',
                      templateName: 'Engine Daily Check',
                      checkTiming: 'start_of_shift',
                      status: 'passed',
                      findingCount: 0,
                    },
                    {
                      checkId: 'chk-2',
                      templateName: 'SCBA Check',
                      checkTiming: 'end_of_shift',
                      status: 'failed',
                      findingCount: 2,
                    },
                  ],
                },
                { date: '2026-08-16', status: null, checks: [] },
              ],
              expected: 2,
              completed: 2,
              completionRate: 100,
            },
          ],
        })
      );
    });

    it('opens a sheet naming every check that day', async () => {
      renderWithRouter(<CheckLogPage />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'E-1, Sat, Aug 15: Start passed, End found a problem' })
      );

      const sheet = screen.getByRole('dialog', { name: 'E-1 · Sat, Aug 15' });
      const checks = within(sheet).getAllByRole('listitem');
      expect(checks).toHaveLength(2);
      expect(checks[0]).toHaveTextContent('Engine Daily Check');
      expect(checks[0]).toHaveTextContent('Start of shift');
      expect(checks[0]).toHaveTextContent('Passed');
      expect(checks[1]).toHaveTextContent('SCBA Check');
      expect(checks[1]).toHaveTextContent('End of shift');
      expect(checks[1]).toHaveTextContent('Found a problem');
      expect(checks[1]).toHaveTextContent('2 findings');
      expect(within(sheet).getByRole('link', { name: /Open E-1/ })).toHaveAttribute(
        'href',
        '/inventory/checklists/apparatus/a-1'
      );
    });

    it('offers nothing to tap on a day with no check scheduled', async () => {
      renderWithRouter(<CheckLogPage />);
      await screen.findByRole('table');
      expect(screen.queryByRole('button', { name: /Aug 16/ })).not.toBeInTheDocument();
    });
  });

  describe('the log, by day', () => {
    beforeEach(() => {
      // Only Date is faked: "Today" depends on the clock, and faking timers
      // would stall the promise-driven loads and userEvent.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-16T16:00:00Z'));
      mockGetCheckLog.mockReset();
      mockGetCheckLog.mockResolvedValue(
        makeResponse({
          scope: 'own',
          rows: [],
          entries: [
            makeEntry({ shiftId: 's-3', shiftDate: '2026-08-16', templateName: 'Sunday Check' }),
            makeEntry({ shiftId: 's-2', shiftDate: '2026-08-15', templateName: 'Saturday Check' }),
            makeEntry({ shiftId: 's-1', shiftDate: '2026-08-13', templateName: 'Thursday Check' }),
            makeEntry({ shiftId: 's-0', shiftDate: '2026-08-13', templateName: 'Thursday Second Check' }),
          ],
        })
      );
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("heads each day once, in the viewer's own words for the recent ones", async () => {
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Sunday Check');

      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Today',
        'Yesterday',
        'Thu, Aug 13',
      ]);
      const thursday = screen.getByRole('region', { name: 'Thu, Aug 13' });
      expect(within(thursday).getByText('Thursday Check')).toBeInTheDocument();
      expect(within(thursday).getByText('Thursday Second Check')).toBeInTheDocument();
    });

    it('leaves the date off each entry, which the heading already gives', async () => {
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Sunday Check');
      expect(screen.queryByText('Aug 16')).not.toBeInTheDocument();
      expect(screen.getAllByText('Kelly Moreno')).toHaveLength(4);
    });
  });

  /**
   * `?status=` is what the chief dashboard's failed-checks card links with.
   * It counted failures and dropped the officer into an unfiltered fortnight
   * until this was wired, so these assert the link's promise rather than the
   * control's existence.
   */
  describe('the ?status= filter', () => {
    const mixed = () =>
      makeResponse({
        entries: [
          makeEntry({ status: 'passed', unitLabel: 'E-1', templateName: 'Engine Daily Check' }),
          makeEntry({ status: 'failed', unitLabel: 'L-2', templateName: 'Ladder Daily Check', failedItems: 2 }),
          makeEntry({ status: 'partial', unitLabel: 'M-3', templateName: 'Medic Daily Check' }),
          makeEntry({ status: 'out_of_service', unitLabel: 'T-4', templateName: 'Tower Daily Check' }),
          // The other source of `out_of_service`: the rig was unavailable and
          // nobody submitted anything, so the server reconstructed this row
          // and left checkId unset. The dashboard card never counted it.
          withoutKeys(
            makeEntry({ status: 'out_of_service', unitLabel: 'R-5', templateName: 'Rescue Daily Check' }),
            'checkId',
            'checkedAt',
            'checkedByName'
          ),
        ],
      });

    beforeEach(() => {
      mockGetCheckLog.mockReset();
      mockGetCheckLog.mockResolvedValue(mixed());
      window.history.replaceState({}, '', '/inventory/checklists/log');
    });

    it('narrows the log to the requested outcome', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed');
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.queryByText('Engine Daily Check')).not.toBeInTheDocument();
    });

    it('says a filter is on, and offers a way out of it', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Ladder Daily Check');

      // An invisible filter reads as "the fortnight only had one check in it".
      // Scoped to the status region: "Found a problem" is also a summary tile
      // label, so an unscoped query matches two different things.
      const banner = screen.getByRole('status', { name: 'Active filter' });
      expect(within(banner).getByText('Showing only')).toBeInTheDocument();
      expect(within(banner).getByText('Found a problem')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: /Show all checks/i }));

      expect(await screen.findByText('Engine Daily Check')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Active filter' })).not.toBeInTheDocument();
    });

    it('ignores a status the log does not report, rather than emptying it', async () => {
      // A stale bookmark or hand-typed value must not filter everything away.
      window.history.replaceState({}, '', '/inventory/checklists/log?status=banana');
      renderWithRouter(<CheckLogPage />);

      // No filter, so the page opens on the grid as usual — the log is where
      // the entries live, same as every other test here.
      await userEvent.click(await screen.findByRole('button', { name: /Log/ }));

      expect(screen.getByText('Engine Daily Check')).toBeInTheDocument();
      expect(screen.getByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Active filter' })).not.toBeInTheDocument();
    });

    it('shows the log rather than the grid, which carries no status filter', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Ladder Daily Check');

      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    /**
     * The dashboard's card counts `overall_status in (fail, incomplete)`, and
     * _status_for_check collapses those to three different log outcomes —
     * `partial` for an incomplete check, `out_of_service` for any check
     * holding an out-of-service item. A single-outcome filter hid records the
     * card had counted, so the parameter takes a list and the card links with
     * all three.
     */
    it('accepts the comma-separated set the dashboard card links with', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed,partial,out_of_service');
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.getByText('Medic Daily Check')).toBeInTheDocument();
      expect(screen.getByText('Tower Daily Check')).toBeInTheDocument();
      // ...and still excludes the one outcome the card does not count.
      expect(screen.queryByText('Engine Daily Check')).not.toBeInTheDocument();
    });

    it('names every outcome it is filtering on', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed,partial');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Ladder Daily Check');

      const banner = screen.getByRole('status', { name: 'Active filter' });
      expect(within(banner).getByText('Found a problem')).toBeInTheDocument();
      expect(within(banner).getByText('Started, not finished')).toBeInTheDocument();
    });

    it('ignores inherited property names, which are not outcomes', async () => {
      // `in` walks the prototype chain, so `constructor` passed validation and
      // then indexed the label map with a function — which React throws on.
      window.history.replaceState({}, '', '/inventory/checklists/log?status=constructor');
      renderWithRouter(<CheckLogPage />);

      await userEvent.click(await screen.findByRole('button', { name: /Log/ }));
      expect(screen.getByText('Engine Daily Check')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Active filter' })).not.toBeInTheDocument();
    });

    it('drops an unknown outcome but honours the valid ones beside it', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed,banana');
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.queryByText('Engine Daily Check')).not.toBeInTheDocument();
    });

    it('withdraws the grid toggle while filtering, so it cannot contradict the banner', async () => {
      // Forcing the view in an effect left this button live: one click showed
      // the unfiltered matrix under a banner that said otherwise.
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Ladder Daily Check');

      expect(screen.queryByRole('button', { name: /Grid/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    /**
     * `out_of_service` is the one outcome with two sources: a submitted check
     * holding an out-of-service item, and a day the rig was unavailable with
     * no check at all. The card counts only persisted rows, so its link also
     * carries `submitted=1` — otherwise clicking "3 exceptions" padded the
     * list with "the truck was in the shop".
     */
    it('excludes availability-only rows when the link asks for submitted checks', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?status=failed,partial,out_of_service&submitted=1');
      renderWithRouter(<CheckLogPage />);

      // The submitted out-of-service check stays...
      expect(await screen.findByText('Tower Daily Check')).toBeInTheDocument();
      // ...the reconstructed one, which has no checkId, does not.
      expect(screen.queryByText('Rescue Daily Check')).not.toBeInTheDocument();
      // and the other two submitted exceptions are still there.
      expect(screen.getByText('Ladder Daily Check')).toBeInTheDocument();
      expect(screen.getByText('Medic Daily Check')).toBeInTheDocument();
    });

    it('keeps availability-only rows when only a status is asked for', async () => {
      // Without `submitted`, `?status=out_of_service` means every occasion
      // with that outcome — reconstructed ones included.
      window.history.replaceState({}, '', '/inventory/checklists/log?status=out_of_service');
      renderWithRouter(<CheckLogPage />);

      expect(await screen.findByText('Tower Daily Check')).toBeInTheDocument();
      expect(screen.getByText('Rescue Daily Check')).toBeInTheDocument();
    });

    it('says it is showing only submitted checks', async () => {
      window.history.replaceState({}, '', '/inventory/checklists/log?submitted=1');
      renderWithRouter(<CheckLogPage />);
      await screen.findByText('Engine Daily Check');

      const banner = screen.getByRole('status', { name: 'Active filter' });
      expect(within(banner).getByText('checks someone submitted')).toBeInTheDocument();
      expect(screen.queryByText('Rescue Daily Check')).not.toBeInTheDocument();
    });
  });

  it('shows the log when searching, since the grid cannot be searched', async () => {
    window.history.replaceState({}, '', '/inventory/checklists/log');
    mockGetCheckLog.mockResolvedValue(
      makeResponse({ entries: [makeEntry(), makeEntry({ checkId: 'chk-2', shiftId: 's-2', unitLabel: 'T-9' })] })
    );
    const user = userEvent.setup();
    renderWithRouter(<CheckLogPage />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Due today')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Filter the log' }), 'T-9');

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('T-9')).toBeInTheDocument();
    expect(screen.queryByText('E-1')).not.toBeInTheDocument();
  });
});
