/**
 * Going back to File Storage opened an empty form with nothing saying that
 * credentials were stored, and "I'll add these later" overwrote them with
 * nothing (ONB2-10).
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
const { saveFileStorageConfig, getSessionData } = vi.hoisted(() => ({
  saveFileStorageConfig: vi.fn(),
  getSessionData: vi.fn(),
}));
vi.mock('../services/api-client', () => ({
  apiClient: {
    getSessionData: (...args: unknown[]) => getSessionData(...args) as unknown,
    saveFileStorageConfig: (...args: unknown[]) => saveFileStorageConfig(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import FileStorageConfiguration from './FileStorageConfiguration';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { nextStepPath } from '../config/steps';

const saved = (platform: string, has_credentials = true) => ({
  data: { data: { file_storage: { platform, configured: true, has_credentials } } },
});

const renderStep = (platform = 's3') => {
  useOnboardingStore.setState({ departmentName: 'Test FD', fileStoragePlatform: platform });
  render(
    <ThemeProvider>
      <MemoryRouter>
        <FileStorageConfiguration />
      </MemoryRouter>
    </ThemeProvider>
  );
};

describe('coming back to file storage with credentials saved', () => {
  beforeEach(() => {
    navigate.mockReset();
    getSessionData.mockReset();
    getSessionData.mockResolvedValue(saved('s3'));
    saveFileStorageConfig.mockReset();
    saveFileStorageConfig.mockResolvedValue({ data: {} });
  });

  it('says they are saved, and Keep moves on without writing', async () => {
    const user = userEvent.setup();
    renderStep();

    expect(await screen.findByRole('heading', { name: 'Credentials already saved' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Secret Access Key/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep saved credentials' }));

    expect(navigate).toHaveBeenCalledWith(nextStepPath('file_storage'));
    expect(saveFileStorageConfig).not.toHaveBeenCalled();
  });

  it('shows the form on Replace, with Keep still offered in place of "add these later"', async () => {
    const user = userEvent.setup();
    renderStep();

    await user.click(await screen.findByRole('button', { name: 'Replace them' }));
    expect(screen.getByLabelText(/Secret Access Key/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add these later/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep saved credentials' }));

    expect(navigate).toHaveBeenCalledWith(nextStepPath('file_storage'));
    expect(saveFileStorageConfig).not.toHaveBeenCalled();
  });

  it('calls a saved local folder settings, which hold no credentials', async () => {
    getSessionData.mockResolvedValue(saved('local'));
    renderStep('local');

    expect(await screen.findByRole('heading', { name: 'Settings already saved' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep saved settings' })).toBeInTheDocument();
  });

  it.each([
    ['another platform is the one saved', saved('googledrive')],
    ['only the platform was saved', saved('s3', false)],
    ['nothing was saved', { data: { data: {} } }],
  ])('opens the form when %s', async (_case, answer) => {
    getSessionData.mockResolvedValue(answer);
    renderStep();

    expect(await screen.findByLabelText(/Secret Access Key/)).toBeInTheDocument();
    expect(screen.queryByText('Credentials already saved')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns that continuing replaces what is stored when it could not check', async () => {
    getSessionData.mockResolvedValue({ error: 'Network error', statusCode: 0 });
    renderStep();

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/could not check whether Amazon S3/i));
    expect(screen.getByLabelText(/Secret Access Key/)).toBeInTheDocument();
  });
});
