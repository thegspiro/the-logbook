/**
 * The Findings tab's two actions on a failed check: "Open a repair" files a
 * maintenance record from the latest check with findings, and "Take the rig
 * out of service" changes the rig's status through the apparatus module's own
 * status change. Neither happens without the member asking for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';

const mockGetFleetReadiness = vi.fn();
const mockGetCheckLog = vi.fn();
const mockGetSupply = vi.fn();
const mockOpenRepair = vi.fn();
const mockGetApparatus = vi.fn();
const mockChangeStatus = vi.fn();
const mockGetStatuses = vi.fn();
const mockGetMaintenanceTypes = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getFleetReadiness: (...a: unknown[]) => mockGetFleetReadiness(...a) as unknown,
    getCheckLog: (...a: unknown[]) => mockGetCheckLog(...a) as unknown,
    getSupplyExpiringItems: (...a: unknown[]) => mockGetSupply(...a) as unknown,
    openRepair: (...a: unknown[]) => mockOpenRepair(...a) as unknown,
  },
}));

vi.mock('@/modules/apparatus/services/api', () => ({
  apparatusService: {
    getApparatus: (...a: unknown[]) => mockGetApparatus(...a) as unknown,
    changeStatus: (...a: unknown[]) => mockChangeStatus(...a) as unknown,
  },
  apparatusStatusService: {
    getStatuses: (...a: unknown[]) => mockGetStatuses(...a) as unknown,
  },
  apparatusMaintenanceTypeService: {
    getMaintenanceTypes: (...a: unknown[]) => mockGetMaintenanceTypes(...a) as unknown,
  },
}));

vi.mock('../../../services/api', () => ({
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('./CheckLogPage', () => ({ default: () => <div /> }));
vi.mock('./ApparatusInventoryPage', () => ({ default: () => <div /> }));

import ApparatusDetailPage from './ApparatusDetailPage';
import { useAuthStore } from '../../../stores/authStore';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const unit = (source = 'apparatus') => ({
  apparatusId: 'a-1',
  unitLabel: 'E-1',
  apparatusType: 'engine',
  source,
  readiness: 'attention',
  readinessReason: '2 items failed on the last check.',
  failedItemCount: 2,
  outOfServiceItemCount: 0,
  expiringItemCount: 0,
  restockItemCount: 0,
  dueTodayCount: 0,
  overdueCount: 0,
  expected: 7,
  completed: 7,
  completionRate: 100,
  recent: [],
  asOf: '2026-12-29',
});

const entry = (over: Record<string, unknown>) => ({
  shiftId: 's-1',
  shiftDate: '2026-12-29',
  apparatusId: 'a-1',
  checkedApparatusId: 'a-1',
  unitLabel: 'E-1',
  templateId: 't-1',
  templateName: 'Morning',
  checkTiming: 'start_of_shift',
  status: 'pass',
  findingCount: 0,
  findings: [],
  ...over,
});

// Newest first, as the log sends them: a passing check, then the latest one
// with findings, then an older failed one.
const entries = [
  entry({ checkId: 'c-pass', shiftDate: '2026-12-29' }),
  entry({
    checkId: 'c-latest',
    shiftDate: '2026-12-28',
    templateName: 'Daily Engine',
    status: 'fail',
    findingCount: 2,
    findings: ['Pump primer', 'SCBA cylinder'],
  }),
  entry({
    checkId: 'c-older',
    shiftDate: '2026-12-27',
    status: 'fail',
    findingCount: 1,
    findings: ['Radio'],
  }),
];

const statuses = [
  { id: 'st-in', name: 'In Service', isAvailable: true, defaultStatus: 'in_service', isActive: true },
  { id: 'st-shop', name: 'In the Shop', isAvailable: false, defaultStatus: 'in_maintenance', isActive: true },
  { id: 'st-oos', name: 'Out of Service', isAvailable: false, defaultStatus: 'out_of_service', isActive: true },
];

const renderPage = (tab = 'findings') =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[`/inventory/checklists/apparatus/a-1?tab=${tab}`]}>
        <Routes>
          <Route path="/inventory/checklists/apparatus/:apparatusId" element={<ApparatusDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

const grant = (...permissions: string[]) =>
  useAuthStore.setState({ user: { permissions } as never, isAuthenticated: true });

const initialAuth = useAuthStore.getState();

/** As `grant`, signed in at a shared station that opens these areas. */
const grantAtStation = (areas: string[], ...permissions: string[]) =>
  useAuthStore.setState({
    user: { permissions, station: { id: 'st-1', name: 'Bay', areas } } as never,
    isAuthenticated: true,
  });

describe('ApparatusDetailPage findings actions', () => {
  afterEach(() => {
    useAuthStore.setState(initialAuth, true);
  });

  beforeEach(() => {
    for (const mock of [
      mockGetFleetReadiness,
      mockGetCheckLog,
      mockGetSupply,
      mockOpenRepair,
      mockGetApparatus,
      mockChangeStatus,
      mockGetStatuses,
      mockGetMaintenanceTypes,
      mockToastSuccess,
      mockToastError,
    ]) {
      mock.mockReset();
    }
    mockGetFleetReadiness.mockResolvedValue({ apparatus: [unit()] });
    mockGetCheckLog.mockResolvedValue({ entries });
    mockGetSupply.mockResolvedValue({ items: [] });
    mockGetApparatus.mockResolvedValue({ id: 'a-1', statusId: 'st-in' });
    mockGetStatuses.mockResolvedValue(statuses);
    mockGetMaintenanceTypes.mockResolvedValue([
      { id: 'mt-repair', name: 'Repair', isActive: true },
      { id: 'mt-pm', name: 'Preventive', isActive: true },
    ]);
    mockChangeStatus.mockResolvedValue({ id: 'a-1', statusId: 'st-oos' });
  });

  it.each([
    [['inventory'], false],
    [['inventory', 'apparatus'], true],
  ])('at a station with %j, offers the actions on the rig: %s', async (areas, offered) => {
    grantAtStation(areas, 'apparatus.manage', 'apparatus.view');
    renderPage();

    expect((await screen.findAllByText(/Pump primer/)).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: 'Open a repair' })).toHaveLength(offered ? 1 : 0);
    // Asked for in an effect, which can run after the text above is on screen.
    await waitFor(() => expect(mockGetApparatus.mock.calls).toHaveLength(offered ? 1 : 0));
  });

  it('opens the Findings tab from the address', async () => {
    grant('apparatus.manage');
    renderPage();
    expect(await screen.findByRole('tab', { name: /Findings/ })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Pump primer')).toBeInTheDocument();
  });

  it('offers both actions to a member who may make them', async () => {
    grant('apparatus.manage');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Take the rig out of service' })).toBeInTheDocument();
  });

  it('reads a module wildcard as holding the permission', async () => {
    grant('apparatus.*');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Take the rig out of service' })).toBeInTheDocument();
  });

  it('offers a repair, and no status change, to a member who keeps maintenance only', async () => {
    grant('apparatus.maintenance');
    renderPage();
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
    expect(mockGetApparatus).not.toHaveBeenCalled();
  });

  it('offers neither action without an apparatus permission', async () => {
    grant('inventory.check_view');
    renderPage();
    expect(await screen.findByText('Pump primer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a repair' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
  });

  it('offers neither action on a basic apparatus, which has no repairs or status', async () => {
    grant('apparatus.manage');
    mockGetFleetReadiness.mockResolvedValue({ apparatus: [unit('basic')] });
    renderPage();
    expect(await screen.findByText('Pump primer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a repair' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
    expect(mockGetApparatus).not.toHaveBeenCalled();
  });

  it('offers neither action when no check has findings', async () => {
    grant('apparatus.manage');
    mockGetCheckLog.mockResolvedValue({ entries: [entry({ checkId: 'c-pass' })] });
    renderPage();
    expect(await screen.findByText(/No failures recorded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a repair' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
  });

  it('hides the status change while the rig is already unavailable', async () => {
    grant('apparatus.manage');
    mockGetApparatus.mockResolvedValue({ id: 'a-1', statusId: 'st-shop' });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetApparatus).toHaveBeenCalledWith('a-1'));
    await waitFor(() => expect(mockGetStatuses).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
  });

  it('hides the status change, without a word, when reading the rig status is refused', async () => {
    grant('apparatus.manage');
    mockGetApparatus.mockRejectedValue(
      Object.assign(new Error('Forbidden'), {
        isAxiosError: true,
        response: { status: 403, data: { detail: 'Forbidden' } },
      })
    );
    renderPage();
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetApparatus).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
    expect(screen.queryByText(/current status could not be loaded/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('says when the rig status failed to load, and loads it again on Retry', async () => {
    grant('apparatus.manage');
    mockGetApparatus
      .mockRejectedValueOnce(
        Object.assign(new Error('Server error'), {
          isAxiosError: true,
          response: { status: 500, data: { detail: 'An unexpected error occurred' } },
        })
      )
      .mockResolvedValueOnce({ id: 'a-1', statusId: 'st-in' });
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByText(
        "The rig's current status could not be loaded, so it cannot be taken out of service from here."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('button', { name: 'Take the rig out of service' })).toBeInTheDocument();
    expect(mockGetApparatus).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/current status could not be loaded/)).not.toBeInTheDocument();
  });

  it('opens the repair on the latest check with findings and links to the maintenance list', async () => {
    grant('apparatus.maintenance');
    mockOpenRepair.mockResolvedValue({ maintenanceId: 'm-1', apparatusId: 'a-1', created: true });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    await waitFor(() => expect(mockOpenRepair).toHaveBeenCalledWith('c-latest', undefined));
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
    const message = mockToastSuccess.mock.calls[0]?.[0] as ReactElement;
    render(<MemoryRouter>{message}</MemoryRouter>);
    expect(screen.getByText(/Repair opened/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /maintenance/i })).toHaveAttribute(
      'href',
      '/apparatus/a-1?tab=maintenance'
    );
  });

  it('links to the rig the repair was opened on, not the page rig', async () => {
    // A shift reassigned to another rig after its check keeps the check's
    // original rig, and the server opens the repair there.
    grant('apparatus.maintenance');
    mockOpenRepair.mockResolvedValue({ maintenanceId: 'm-1', apparatusId: 'a-2', created: true });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(1));
    const message = mockToastSuccess.mock.calls[0]?.[0] as ReactElement;
    render(<MemoryRouter>{message}</MemoryRouter>);
    expect(screen.getByRole('link', { name: /maintenance/i })).toHaveAttribute(
      'href',
      '/apparatus/a-2?tab=maintenance'
    );
  });

  it('does not offer to take this rig down for what a check found on another', async () => {
    grant('apparatus.manage');
    mockGetCheckLog.mockResolvedValue({
      entries: [
        entry({
          checkId: 'c-moved',
          checkedApparatusId: 'a-2',
          status: 'fail',
          findingCount: 1,
          findings: ['Pump primer'],
        }),
      ],
    });
    renderPage();

    // The server files the repair on the rig that was checked, so it stays.
    expect(await screen.findByRole('button', { name: 'Open a repair' })).toBeInTheDocument();
    await expect(
      screen.findByRole('button', { name: 'Take the rig out of service' }, { timeout: 500 })
    ).rejects.toThrow();
    expect(screen.getByText(/was done on a different rig/)).toBeInTheDocument();
  });

  it('opens the repair on the later of two failed checks on one day, whatever the log order', async () => {
    grant('apparatus.maintenance');
    // The log orders a day's checks only by whether they were submitted, so
    // two failed checks on one date can arrive either way round.
    mockGetCheckLog.mockResolvedValue({
      entries: [
        entry({
          checkId: 'c-morning',
          shiftDate: '2026-12-28',
          status: 'fail',
          checkedAt: '2026-12-28T12:00:00Z',
          findingCount: 1,
          findings: ['Radio'],
        }),
        entry({
          checkId: 'c-evening',
          shiftDate: '2026-12-28',
          status: 'fail',
          checkedAt: '2026-12-28T23:00:00Z',
          findingCount: 1,
          findings: ['Pump primer'],
        }),
      ],
    });
    mockOpenRepair.mockResolvedValue({ maintenanceId: 'm-1', apparatusId: 'a-1', created: true });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    await waitFor(() => expect(mockOpenRepair).toHaveBeenCalledWith('c-evening', undefined));
  });

  it('says a repair is already open when the check has one', async () => {
    grant('apparatus.maintenance');
    mockOpenRepair.mockResolvedValue({ maintenanceId: 'm-1', apparatusId: 'a-1', created: false });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(1));
    const message = mockToastSuccess.mock.calls[0]?.[0] as ReactElement;
    render(<MemoryRouter>{message}</MemoryRouter>);
    expect(screen.getByText(/A repair is already open for this check/)).toBeInTheDocument();
  });

  it('asks for a repair type when none is set, then retries with the one chosen', async () => {
    grant('apparatus.manage');
    mockOpenRepair
      .mockRejectedValueOnce(
        Object.assign(new Error('Choose a repair type.'), {
          isAxiosError: true,
          response: { status: 400, data: { detail: 'Choose a repair type.' } },
        })
      )
      .mockResolvedValueOnce({ maintenanceId: 'm-1', apparatusId: 'a-1', created: true });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    const dialog = await screen.findByRole('dialog', { name: 'Choose a repair type' });
    const select = await within(dialog).findByRole('combobox', { name: 'Repair type' });
    await within(dialog).findByRole('option', { name: 'Repair' });
    await user.selectOptions(select, 'mt-repair');
    await user.click(within(dialog).getByRole('button', { name: 'Open the repair' }));

    await waitFor(() => expect(mockOpenRepair).toHaveBeenLastCalledWith('c-latest', 'mt-repair'));
    expect(mockOpenRepair).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose a repair type' })).not.toBeInTheDocument());
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
  });

  it('reports any other refusal rather than asking for a type', async () => {
    grant('apparatus.manage');
    mockOpenRepair.mockRejectedValue(
      Object.assign(new Error('This check found nothing to repair.'), {
        isAxiosError: true,
        response: { status: 400, data: { detail: 'This check found nothing to repair.' } },
      })
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Open a repair' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('This check found nothing to repair.'));
    expect(screen.queryByRole('dialog', { name: 'Choose a repair type' })).not.toBeInTheDocument();
  });

  it('takes the rig out of service with the out-of-service status and the reason prefilled', async () => {
    grant('apparatus.edit', 'apparatus.view');
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Take the rig out of service' }));

    const dialog = await screen.findByRole('dialog', { name: 'Take the rig out of service' });
    const select = within(dialog).getByRole('combobox', { name: 'New status' });
    expect(select).toHaveValue('st-oos');
    // Only statuses that cannot respond to calls are offered.
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['In the Shop', 'Out of Service']);
    const reason = within(dialog).getByRole('textbox', { name: 'Reason' });
    expect(reason).toHaveValue('Out of service after the Daily Engine check: Pump primer, SCBA cylinder');

    await user.click(within(dialog).getByRole('button', { name: 'Take out of service' }));

    await waitFor(() =>
      expect(mockChangeStatus).toHaveBeenCalledWith('a-1', {
        statusId: 'st-oos',
        reason: 'Out of service after the Daily Engine check: Pump primer, SCBA cylinder',
      })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Take the rig out of service' })).not.toBeInTheDocument()
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('E-1 is now Out of Service');
    // The board's verdict moves with the status, so the page asks again.
    await waitFor(() => expect(mockGetFleetReadiness).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Take the rig out of service' })).not.toBeInTheDocument();
  });

  it('cuts a prefilled reason to the length the server accepts', async () => {
    grant('apparatus.manage');
    mockGetCheckLog.mockResolvedValue({
      entries: [
        entry({
          checkId: 'c-long',
          templateName: 'Daily Engine',
          status: 'fail',
          findingCount: 5,
          findings: ['A', 'B', 'C', 'D', 'E'].map((letter) => letter.repeat(300)),
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Take the rig out of service' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take the rig out of service' });

    const reason = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Reason' });
    expect(reason.value).toHaveLength(1000);
    expect(reason.value).toMatch(/^Out of service after the Daily Engine check: A+.*…$/);
    expect(reason).toHaveAttribute('maxlength', '1000');
  });

  it('says when the check found more items than the reason could name', async () => {
    grant('apparatus.manage');
    mockGetCheckLog.mockResolvedValue({
      entries: [
        entry({
          checkId: 'c-many',
          templateName: 'Daily Engine',
          status: 'fail',
          // The log lists at most five findings per check.
          findingCount: 7,
          findings: ['A', 'B', 'C', 'D', 'E'],
        }),
      ],
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Take the rig out of service' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take the rig out of service' });

    expect(
      within(dialog).getByText(
        'This check found 7 items; only the first 5 are listed. Edit the reason to name the rest.'
      )
    ).toBeInTheDocument();
  });

  it('gives no such note when every finding is named', async () => {
    grant('apparatus.manage');
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Take the rig out of service' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take the rig out of service' });

    expect(within(dialog).queryByText(/only the first/)).not.toBeInTheDocument();
  });

  it('keeps the dialog open and says why when the status change is refused', async () => {
    grant('apparatus.manage');
    mockChangeStatus.mockRejectedValue(new Error('Reason is required'));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Take the rig out of service' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take the rig out of service' });
    await user.click(within(dialog).getByRole('button', { name: 'Take out of service' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Reason is required'));
    expect(screen.getByRole('dialog', { name: 'Take the rig out of service' })).toBeInTheDocument();
  });
});
