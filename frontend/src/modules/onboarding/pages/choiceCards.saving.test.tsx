/**
 * App review B25 pass 9 (ONB2-26 and the same defect on three sibling pages):
 * a choice card stayed clickable while its step was saving. The save had
 * already sent the earlier choice, so a click in that window left the wizard's
 * draft (and the summary and the next step's defaults that read it) naming a
 * choice the server never received.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => vi.fn() };
});

const { apiState } = vi.hoisted(() => ({ apiState: { isLoading: false } }));

// Run the page's callback, and report the request as in flight when a test
// says so: the state the page is in between Continue and the server's answer.
vi.mock('../hooks', () => ({
  useApiRequest: () => ({
    execute: async (fn: () => Promise<unknown>) => {
      try {
        return { data: await fn(), error: null };
      } catch {
        return { data: null, error: 'failed' };
      }
    },
    isLoading: apiState.isLoading,
    error: null,
    canRetry: false,
    clearError: vi.fn(),
  }),
}));

const saveDepartmentInfo = vi.fn();
vi.mock('../services/api-client', () => ({
  apiClient: {
    saveDepartmentInfo: (...args: unknown[]) => saveDepartmentInfo(...args) as unknown,
    completeOnboarding: vi.fn(),
  },
}));

// useTimezone (via AutoSaveNotification) reads the auth store as a hook.
vi.mock('../../../stores/authStore', () => {
  const state = { user: null, loadUser: vi.fn() };
  const useAuthStore = Object.assign(
    (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
    { getState: () => state }
  );
  return { useAuthStore };
});

import AuthenticationChoice from './AuthenticationChoice';
import EmailPlatformChoice from './EmailPlatformChoice';
import FileStorageChoice from './FileStorageChoice';
import NavigationChoice from './NavigationChoice';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const renderPage = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </ThemeProvider>
  );

describe('choice cards while the step is saving', () => {
  beforeEach(() => {
    apiState.isLoading = false;
    saveDepartmentInfo.mockReset();
    useOnboardingStore.setState({ departmentName: 'Test FD' });
  });

  it('keeps the sign-in method that is being saved', async () => {
    useOnboardingStore.setState({ authPlatform: 'local', emailPlatform: 'other' });
    apiState.isLoading = true;
    renderPage(<AuthenticationChoice />);

    const other = screen.getByRole('button', { name: /Microsoft Entra ID/ });
    expect(other).toBeDisabled();
    await userEvent.setup().click(other);
    expect(useOnboardingStore.getState().authPlatform).toBe('local');
  });

  it('keeps the email platform that is being saved', async () => {
    useOnboardingStore.setState({ emailPlatform: 'other' });
    apiState.isLoading = true;
    renderPage(<EmailPlatformChoice />);

    const other = screen.getByRole('button', { name: 'Select Gmail' });
    expect(other).toBeDisabled();
    await userEvent.setup().click(other);
    expect(useOnboardingStore.getState().emailPlatform).toBe('other');
  });

  it('keeps the file storage platform that is being saved', async () => {
    useOnboardingStore.setState({ fileStoragePlatform: 'other' });
    apiState.isLoading = true;
    renderPage(<FileStorageChoice />);

    const other = screen.getByRole('button', { name: /Amazon S3/ });
    expect(other).toBeDisabled();
    await userEvent.setup().click(other);
    expect(useOnboardingStore.getState().fileStoragePlatform).toBe('other');
  });

  it('keeps the navigation layout that is being saved', async () => {
    useOnboardingStore.setState({ navigationLayout: 'top' });
    // Never answers: the page stays in its saving state for the test.
    saveDepartmentInfo.mockReturnValue(new Promise(() => undefined));
    renderPage(<NavigationChoice />);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Finish setup' }));
    const other = screen.getByRole('button', { name: 'Left sidebar navigation layout' });
    expect(other).toBeDisabled();
    await user.click(other);
    expect(useOnboardingStore.getState().navigationLayout).toBe('top');
  });

  it('still lets a choice be made when nothing is saving', async () => {
    useOnboardingStore.setState({ authPlatform: 'local', emailPlatform: 'other' });
    renderPage(<AuthenticationChoice />);

    await userEvent.setup().click(screen.getByRole('button', { name: /Microsoft Entra ID/ }));
    expect(useOnboardingStore.getState().authPlatform).toBe('microsoft');
  });
});
