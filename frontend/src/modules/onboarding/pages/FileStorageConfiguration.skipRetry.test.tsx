/**
 * Retry repeats the action that failed (app review B25 pass 8, ONB2-21): after
 * a failed "I'll add these later", Retry used to run Save & Continue, which
 * saved whatever credentials were typed, or refused with "Fill in …" when the
 * administrator had meant to leave them blank.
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
const { saveFileStorageConfig } = vi.hoisted(() => ({ saveFileStorageConfig: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: {
    getSessionData: () => Promise.resolve({ data: { data: {} } }),
    saveFileStorageConfig: (...args: unknown[]) => saveFileStorageConfig(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import FileStorageConfiguration from './FileStorageConfiguration';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { nextStepPath } from '../config/steps';

describe('File storage — Retry after a failed "add these later"', () => {
  beforeEach(() => {
    navigate.mockReset();
    saveFileStorageConfig.mockReset();
    saveFileStorageConfig.mockRejectedValueOnce(new Error('Network Error'));
    saveFileStorageConfig.mockResolvedValue({ data: {} });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD', fileStoragePlatform: 's3' });
  });

  it('saves the platform without credentials again, and moves on', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <FileStorageConfiguration />
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(await screen.findByRole('button', { name: 'I’ll add these later' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith(nextStepPath('file_storage')));
    expect(saveFileStorageConfig).toHaveBeenCalledTimes(2);
    expect(saveFileStorageConfig).toHaveBeenLastCalledWith({ platform: 's3', config: {} });
  });
});
