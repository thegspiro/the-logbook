/**
 * A station the server refuses to save shows why, and stays on the step
 * (PR #4984 review, Devin 4818854650).
 *
 * After a renewal, a station renumbered onto the number of a station saved
 * earlier in setup is refused with a 409 rather than deleting that station.
 * The wizard must put the server's sentence in front of the owner and keep the
 * draft, so the number can be changed and the step saved again.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

const refusal =
  'Station number "2" is already used by "South", a station saved earlier in setup. Choose a different station number.';

const north = {
  id: 'row-1',
  recordId: 'fac-1',
  name: 'North',
  stationNumber: '2',
  address: '',
  city: '',
  state: '',
  zipCode: '',
  phone: '',
  email: '',
};

describe('Stations — a save the server refuses', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveStations.mockReset();
    saveStations.mockResolvedValue({ error: refusal, statusCode: 409 });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD', stations: [north] });
  });

  it("shows the server's reason and keeps the draft on the step", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <StationSetup />
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().stations).toEqual([north]);
    expect(screen.getByDisplayValue('2')).toBeInTheDocument();
  });
});
