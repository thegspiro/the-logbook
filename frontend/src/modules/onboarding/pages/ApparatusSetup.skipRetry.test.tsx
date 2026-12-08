/**
 * Retry repeats the action that failed (app review B25 pass 8, ONB2-21): after
 * a failed Skip, Retry used to run Continue and save the apparatus the
 * administrator was skipping.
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
const { saveApparatus } = vi.hoisted(() => ({ saveApparatus: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: { saveApparatus: (...args: unknown[]) => saveApparatus(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import ApparatusSetup from './ApparatusSetup';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { nextStepPath } from '../config/steps';

describe('Apparatus — Retry after a failed Skip', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveApparatus.mockReset();
    saveApparatus.mockRejectedValueOnce(new Error('Network Error'));
    saveApparatus.mockResolvedValue({ data: {} });
    useOnboardingStore.setState({
      departmentName: 'Falls Church VFD',
      apparatus: [
        { id: 'ap-1', unitNumber: 'E1', name: 'Engine 1', apparatusType: 'engine', minStaffing: 4, positions: [] },
      ],
    });
  });

  it('skips again rather than saving the apparatus being skipped', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <ApparatusSetup />
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('apparatus')));
    expect(saveApparatus).toHaveBeenCalledTimes(2);
    expect(saveApparatus).toHaveBeenLastCalledWith([]);
  });
});
