/**
 * A failed save on the wizard's last step says why (app review B25, ONB7-3).
 *
 * The page toasted the hook's `error` state, which is the value the render that
 * started the request captured: null on the first failure, so nothing was
 * toasted, and the previous failure's text on a later one. The message comes
 * from what `execute` returns for this request instead.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { error: toastError, success: vi.fn() }),
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

const saveDepartmentInfo = vi.fn();
const completeOnboarding = vi.fn();
vi.mock('../services/api-client', () => ({
  apiClient: {
    saveDepartmentInfo: (...args: unknown[]) => saveDepartmentInfo(...args) as unknown,
    completeOnboarding: () => completeOnboarding() as unknown,
  },
}));

// Run the callback the page passes in, so the API sequence is exercised.
vi.mock('../hooks', () => ({
  useApiRequest: () => ({
    execute: async (fn: () => Promise<unknown>) => {
      try {
        return { data: await fn(), error: null };
      } catch (err) {
        return { data: null, error: (err as Error).message };
      }
    },
    isLoading: false,
    error: null,
    canRetry: false,
    clearError: vi.fn(),
  }),
}));

// vi.hoisted: the factory below builds its state eagerly, and vi.mock is
// hoisted above a plain `const`.
const { loadUser } = vi.hoisted(() => ({ loadUser: vi.fn() }));
// The store is consumed two ways here: the page calls getState().loadUser, and
// useTimezone (via AutoSaveNotification) calls it as a selector hook. A mock
// that serves only one of those takes the render down before the assertion.
vi.mock('../../../stores/authStore', () => {
  const state = { user: null, loadUser };
  const useAuthStore = Object.assign(
    (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
    { getState: () => state }
  );
  return { useAuthStore };
});

import NavigationChoice from './NavigationChoice';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const renderPage = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <NavigationChoice />
      </MemoryRouter>
    </ThemeProvider>
  );

const chooseLayoutAndContinue = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('Left sidebar navigation layout'));
  await user.click(screen.getByRole('button', { name: 'Finish setup' }));
};

describe('NavigationChoice failure toast', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveDepartmentInfo.mockReset();
    completeOnboarding.mockReset();
    loadUser.mockReset();
    toastError.mockReset();
    completeOnboarding.mockResolvedValue({ data: { ok: true } });
    useOnboardingStore.setState({ departmentName: 'Falls Church Fire', navigationLayout: 'top' });
  });

  it('toasts the reason the save failed, on the first failure', async () => {
    saveDepartmentInfo.mockResolvedValue({ error: 'That department name is already taken' });
    renderPage();

    await chooseLayoutAndContinue();

    expect(toastError).toHaveBeenCalledWith('That department name is already taken');
    expect(completeOnboarding).not.toHaveBeenCalled();
  });

  it('toasts the reason setup could not be finished', async () => {
    saveDepartmentInfo.mockResolvedValue({ data: { ok: true } });
    completeOnboarding.mockResolvedValue({ error: 'boom' });
    renderPage();

    await chooseLayoutAndContinue();

    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/^Setup could not be finished/));
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
