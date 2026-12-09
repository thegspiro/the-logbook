/**
 * The apparatus draft keeps the record id each save returns, and sends it back
 * (PR #4984 review, Devin 4818807100): a unit renumbered before a resave after
 * the setup session renewed was otherwise saved a second time.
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

const unit = {
  id: 'row-1',
  unitNumber: 'E1',
  name: 'Engine 1',
  apparatusType: 'engine',
  minStaffing: 4,
  positions: [],
};

const renderPage = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <ApparatusSetup />
      </MemoryRouter>
    </ThemeProvider>
  );

describe('Apparatus — record ids in the draft', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveApparatus.mockReset();
    saveApparatus.mockResolvedValue({ data: { success: true, message: 'ok', record_ids: ['ap-9'] }, statusCode: 200 });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD', apparatus: [unit] });
  });

  it('keeps the id the save returned', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('apparatus')));
    expect(useOnboardingStore.getState().apparatus).toEqual([{ ...unit, recordId: 'ap-9' }]);
  });

  it('sends a saved unit back with its id', async () => {
    useOnboardingStore.setState({ apparatus: [{ ...unit, unitNumber: 'Q1', recordId: 'ap-1' }] });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(saveApparatus).toHaveBeenCalledTimes(1));
    expect(saveApparatus).toHaveBeenCalledWith([expect.objectContaining({ unit_number: 'Q1', record_id: 'ap-1' })]);
  });
});
