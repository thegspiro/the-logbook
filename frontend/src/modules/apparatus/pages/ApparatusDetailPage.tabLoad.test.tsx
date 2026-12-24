/**
 * App review B2 pass 9, AP2-38: when a tab's records failed to load, the tab
 * rendered its empty state ("No maintenance records yet. Select Add
 * Record…"), inviting a duplicate entry for work already on file.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetMaintenance = vi.fn();
const mockReloadApparatus = vi.fn();
const mockToastError = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: { error: (...a: unknown[]) => mockToastError(...a) as unknown },
}));

vi.mock('../services/api', () => ({
  apparatusMaintenanceService: {
    getMaintenanceRecords: (...a: unknown[]) => mockGetMaintenance(...a) as unknown,
  },
  apparatusFuelLogService: { getFuelLogs: vi.fn().mockResolvedValue([]) },
  apparatusOperatorService: { getOperators: vi.fn().mockResolvedValue([]) },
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
    reloadApparatus: (...a: unknown[]) => mockReloadApparatus(...a) as unknown,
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

vi.mock('../components/FuelLogsTab', () => ({
  FuelLogsTab: ({ onRefresh }: { onRefresh: () => void }) => (
    <button type="button" onClick={onRefresh}>
      Fuel log saved
    </button>
  ),
}));

import { ApparatusDetailPage } from './ApparatusDetailPage';

const renderMaintenance = () =>
  render(
    <MemoryRouter initialEntries={['/apparatus/ap-1?tab=maintenance']}>
      <Routes>
        <Route path="/apparatus/:id" element={<ApparatusDetailPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('ApparatusDetailPage tab loading', () => {
  beforeEach(() => {
    mockGetMaintenance.mockReset();
  });

  it('says the records could not be loaded instead of that there are none', async () => {
    mockGetMaintenance.mockRejectedValueOnce(new Error('boom'));
    mockGetMaintenance.mockResolvedValue([{ id: 'm-1' }]);
    const user = userEvent.setup();
    renderMaintenance();

    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No maintenance records yet.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('1 records')).toBeInTheDocument();
  });

  it('shows the tab when its records load', async () => {
    mockGetMaintenance.mockResolvedValue([]);
    renderMaintenance();

    expect(await screen.findByText('No maintenance records yet.')).toBeInTheDocument();
  });
});

// A fuel log can raise the vehicle's mileage or hours, and the Overview showed
// the old figure until the page was reopened: saving one reloaded the tab's
// list but not the vehicle.
describe('ApparatusDetailPage after a fuel log is saved', () => {
  beforeEach(() => {
    mockReloadApparatus.mockReset();
    mockReloadApparatus.mockResolvedValue(undefined);
    mockToastError.mockReset();
  });

  it('re-reads the vehicle, so its mileage and hours are current', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/apparatus/ap-1?tab=fuel']}>
        <Routes>
          <Route path="/apparatus/:id" element={<ApparatusDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: 'Fuel log saved' }));

    expect(mockReloadApparatus).toHaveBeenCalledWith('ap-1');
  });

  it('says so when the vehicle could not be re-read', async () => {
    mockReloadApparatus.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/apparatus/ap-1?tab=fuel']}>
        <Routes>
          <Route path="/apparatus/:id" element={<ApparatusDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: 'Fuel log saved' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    expect(String(mockToastError.mock.calls[0]?.[0])).toMatch(/could not be refreshed/);
  });
});
