import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockFacilityOptions = vi.fn();
const mockCreateFromFacility = vi.fn();
const mockUpdate = vi.fn();
const mockCreateEntry = vi.fn();
const mockListSources = vi.fn();
const mockIsModuleOn = vi.fn();

vi.mock('../services/api', () => ({
  historyStationService: {
    facilityOptions: (...args: unknown[]) => mockFacilityOptions(...args) as unknown,
    createFromFacility: (...args: unknown[]) => mockCreateFromFacility(...args) as unknown,
    updateStation: (...args: unknown[]) => mockUpdate(...args) as unknown,
  },
  historyListService: {
    create: (...args: unknown[]) => mockCreateEntry(...args) as unknown,
  },
  historyMediaService: {
    listSources: (...args: unknown[]) => mockListSources(...args) as unknown,
  },
}));

vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isModuleOn: (key: string) => mockIsModuleOn(key) as boolean,
    isLoading: false,
  }),
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import HistoryStationFormPage from './HistoryStationFormPage';

const renderPage = () =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/history/stations/new']}>
        <Routes>
          <Route path="/history/stations/new" element={<HistoryStationFormPage />} />
          <Route path="/history/stations/:stationId" element={<p>Station page</p>} />
          <Route path="/history/stations/:stationId/edit" element={<p>Station edit page</p>} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('HistoryStationFormPage', () => {
  beforeEach(() => {
    mockFacilityOptions.mockReset();
    mockFacilityOptions.mockResolvedValue([
      {
        id: 'f1',
        name: 'Station 1',
        facility_number: '1',
        address: '12 Main Street',
        is_station: true,
        is_archived: false,
        history_station_id: null,
      },
      {
        id: 'f2',
        name: 'Station 2',
        facility_number: '2',
        address: null,
        is_station: true,
        is_archived: false,
        history_station_id: 's9',
      },
    ]);
    mockCreateFromFacility.mockReset();
    mockUpdate.mockReset();
    mockCreateEntry.mockReset();
    mockListSources.mockReset();
    mockListSources.mockResolvedValue([]);
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
  });

  it('adds a station by name through the station list, then fills it in', async () => {
    mockCreateEntry.mockResolvedValue({ id: 's1', name: 'Central Station' });
    mockUpdate.mockResolvedValue({ id: 's1' });
    renderPage();
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Central Station');
    await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), '12 Main Street');
    await userEvent.click(screen.getByRole('button', { name: 'Add station' }));
    expect(await screen.findByText('Station page')).toBeInTheDocument();
    expect(mockCreateEntry).toHaveBeenCalledWith('stations', 'Central Station');
    expect(mockUpdate).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ name: 'Central Station', address: '12 Main Street', number: null, names: [] })
    );
  });

  it('keeps what was typed when the details are refused, and finishes the same draft', async () => {
    mockCreateEntry.mockResolvedValue({ id: 's1', name: 'Central Station' });
    mockUpdate.mockRejectedValueOnce(new Error('A station cannot close before it opens'));
    mockUpdate.mockResolvedValueOnce({ id: 's1' });
    renderPage();
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Central Station');
    await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), '12 Main Street');
    await userEvent.click(screen.getByRole('button', { name: 'Add station' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'added as a draft with its name, but its details were not saved: A station cannot close before it opens'
    );
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('12 Main Street');
    await userEvent.click(screen.getByRole('button', { name: 'Add station' }));
    expect(await screen.findByText('Station page')).toBeInTheDocument();
    expect(mockCreateEntry).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockUpdate).toHaveBeenLastCalledWith('s1', expect.objectContaining({ address: '12 Main Street' }));
  });

  it('starts a station from a facility, and not from one that already has a station', async () => {
    mockCreateFromFacility.mockResolvedValue({ id: 's3' });
    renderPage();
    const select = await screen.findByRole('combobox', { name: 'Facility' });
    expect(screen.getByRole('option', { name: /Station 2.*already in History/ })).toBeDisabled();
    await userEvent.selectOptions(select, 'f1');
    await userEvent.click(screen.getByRole('button', { name: 'Start record' }));
    await waitFor(() => expect(mockCreateFromFacility).toHaveBeenCalledWith('f1'));
    expect(await screen.findByText('Station page')).toBeInTheDocument();
  });

  it('offers no Facilities start while the Facilities module is off', async () => {
    mockIsModuleOn.mockImplementation((key: string) => key !== 'facilities');
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Add a station' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Start from a Facilities record' })).not.toBeInTheDocument();
    expect(mockFacilityOptions).not.toHaveBeenCalled();
  });
});
