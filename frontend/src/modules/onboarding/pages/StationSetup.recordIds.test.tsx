/**
 * The draft keeps the record id each save returns, and sends it back
 * (PR #4984 review, Devin 4818807100).
 *
 * After the setup session lapses, the client starts a new one and resends the
 * draft. The server recognised a carried station only by its name or number,
 * so a station renamed before that resave was saved a second time, or failed
 * on the station number index. With the id the server can tell an edit from
 * an addition.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));
const { saveStations } = vi.hoisted(() => ({ saveStations: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: { saveStations: (...args: unknown[]) => saveStations(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import StationSetup from './StationSetup';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { nextStepPath } from '../config/steps';

const station = {
  id: 'row-1',
  name: 'North',
  stationNumber: '2',
  address: '',
  city: '',
  state: '',
  zipCode: '',
  phone: '',
  email: '',
};

const renderPage = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <StationSetup />
      </MemoryRouter>
    </ThemeProvider>
  );

describe('Stations — record ids in the draft', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveStations.mockReset();
    saveStations.mockResolvedValue({ data: { success: true, message: 'ok', record_ids: ['fac-9'] }, statusCode: 200 });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD', stations: [station] });
  });

  it('keeps the id the save returned', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('stations')));
    expect(useOnboardingStore.getState().stations).toEqual([{ ...station, recordId: 'fac-9' }]);
  });

  it('sends a saved station back with its id', async () => {
    useOnboardingStore.setState({ stations: [{ ...station, name: 'Northside', recordId: 'fac-1' }] });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(saveStations).toHaveBeenCalledTimes(1));
    expect(saveStations).toHaveBeenCalledWith([{ name: 'Northside', record_id: 'fac-1', station_number: '2' }]);
  });
});
