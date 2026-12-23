// Which tab the address opens, and what each tab asks for and shows.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetMaintenance = vi.fn();
const mockGetOperators = vi.fn();

vi.mock('../services/api', () => ({
  apparatusMaintenanceService: {
    getMaintenanceRecords: (...a: unknown[]) => mockGetMaintenance(...a) as unknown,
  },
  apparatusFuelLogService: { getFuelLogs: vi.fn().mockResolvedValue([]) },
  apparatusOperatorService: { getOperators: (...a: unknown[]) => mockGetOperators(...a) as unknown },
  apparatusEquipmentService: { getEquipment: vi.fn().mockResolvedValue([]) },
}));

const apparatus = { id: 'ap-1', unitNumber: 'E-1', apparatusTypeId: 't-1', nfpaTrackingEnabled: false };

vi.mock('../store/apparatusStore', () => ({
  useApparatusStore: () => ({
    currentApparatus: apparatus,
    types: [],
    statuses: [],
    isLoading: false,
    error: null,
    fetchApparatus: vi.fn(),
    fetchTypes: vi.fn(),
    fetchStatuses: vi.fn(),
    clearError: vi.fn(),
  }),
}));

vi.mock('../hooks/useApparatusNfpaSettings', () => ({
  useApparatusNfpaSettings: () => ({ enabled: false }),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../components/ApparatusDetailHeader', () => ({ ApparatusDetailHeader: () => <div /> }));
vi.mock('../components/MaintenanceTab', () => ({
  MaintenanceTab: ({ maintenanceRecords }: { maintenanceRecords: unknown[] }) => (
    <p>{maintenanceRecords.length === 0 ? 'No maintenance records yet.' : `${maintenanceRecords.length} records`}</p>
  ),
}));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { ApparatusDetailPage } from './ApparatusDetailPage';

describe('ApparatusDetailPage tabs', () => {
  beforeEach(() => {
    mockGetMaintenance.mockReset();
    mockGetMaintenance.mockResolvedValue([]);
    mockGetOperators.mockReset();
    mockGetOperators.mockResolvedValue([]);
  });

  const renderTab = (tab: string) =>
    render(
      <MemoryRouter initialEntries={[`/apparatus/ap-1?tab=${tab}`]}>
        <Routes>
          <Route path="/apparatus/:id" element={<ApparatusDetailPage />} />
        </Routes>
      </MemoryRouter>,
      { wrapper: ConfirmProvider }
    );

  it.each(['nfpa', 'nonsense'])('opens the Overview for ?tab=%s, which this page does not have', async (tab) => {
    renderTab(tab);
    expect(await screen.findByText('Vehicle Details')).toBeInTheDocument();
  });

  it('asks for every operator, so one made inactive stays on the list', async () => {
    renderTab('operators');
    await waitFor(() => expect(mockGetOperators).toHaveBeenCalled());
    expect(mockGetOperators).toHaveBeenCalledWith(expect.objectContaining({ includeInactive: true }));
  });

  it('keeps waiting for the tab on screen when the one before it answers late', async () => {
    let answerMaintenance: (rows: unknown[]) => void = () => undefined;
    mockGetMaintenance.mockReturnValue(new Promise((resolve) => (answerMaintenance = resolve)));
    mockGetOperators.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderTab('maintenance');
    await user.click(screen.getByRole('button', { name: 'Operators' }));

    await act(async () => {
      answerMaintenance([]);
      await Promise.resolve();
    });

    expect(screen.queryByText(/No operators yet/)).not.toBeInTheDocument();
  });
});
