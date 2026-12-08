/**
 * Retry repeats the action that failed (app review B25 pass 8, ONB2-21): after
 * a failed Skip for Now, Retry used to run Continue, which demanded the From
 * address and credentials the administrator had chosen not to give.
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
const { saveEmailConfig } = vi.hoisted(() => ({ saveEmailConfig: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: { saveEmailConfig: (...args: unknown[]) => saveEmailConfig(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import EmailConfiguration from './EmailConfiguration';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { nextStepPath } from '../config/steps';

describe('EmailConfiguration — Retry after a failed Skip for Now', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveEmailConfig.mockReset();
    saveEmailConfig.mockRejectedValueOnce(new Error('Network Error'));
    saveEmailConfig.mockResolvedValue({ data: {} });
    useOnboardingStore.setState({ departmentName: 'Test FD', emailPlatform: 'selfhosted' });
  });

  it('records "set up later" again, and moves on', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ConfirmProvider>
          <MemoryRouter>
            <EmailConfiguration />
          </MemoryRouter>
        </ConfirmProvider>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Skip for Now' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('email')));
    expect(saveEmailConfig).toHaveBeenCalledTimes(2);
    expect(saveEmailConfig).toHaveBeenLastCalledWith({ platform: 'other', config: {} });
  });
});
