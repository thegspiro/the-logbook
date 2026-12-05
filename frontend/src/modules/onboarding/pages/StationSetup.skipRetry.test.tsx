/**
 * Retry repeats the action that failed (app review B25 pass 8, ONB2-21).
 *
 * The error banner's Retry always ran Continue. After a failed Skip — an
 * administrator back on this step to drop stations saved on an earlier pass —
 * Retry saved those very stations again and moved on, the opposite of what was
 * asked. ITTeamBackupAccess already retried the failed action; the other
 * Skip-and-Continue steps did not.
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

const savedStation = {
  id: 'st-2',
  name: 'Station 2',
  stationNumber: '2',
  address: '',
  city: '',
  state: '',
  zipCode: '',
  phone: '',
  email: '',
};

describe('Stations — Retry after a failed Skip', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveStations.mockReset();
    saveStations.mockRejectedValueOnce(new Error('Network Error'));
    saveStations.mockResolvedValue({ data: {} });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD', stations: [savedStation] });
  });

  it('skips again rather than saving the stations being skipped', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <StationSetup />
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Skip — one station only' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('stations')));
    expect(saveStations).toHaveBeenCalledTimes(2);
    expect(saveStations).toHaveBeenLastCalledWith([]);
  });
});
