import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

/**
 * A result that failed to load is not a result that does not exist. The page
 * told the member "This skills test either doesn't exist or isn't one of
 * yours" whenever the read failed, a dropped connection included, with no way
 * to ask again.
 */

const mockLoadTest = vi.fn<(id: string) => Promise<void>>();

vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: Object.assign(
    vi.fn(() => ({
      currentTest: null,
      testLoading: false,
      error: 'Network Error',
      loadTest: mockLoadTest,
      clearCurrentTest: vi.fn(),
      discardPracticeTest: vi.fn(),
    })),
    { getState: () => ({}) }
  ),
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (s: unknown) => unknown) => {
    const state = { user: { id: 'user-1', timezone: 'America/New_York' } };
    return typeof selector === 'function' ? selector(state) : state;
  }),
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => vi.fn(), useParams: () => ({ testId: 'test-1' }) };
});

import MySkillTestResultPage from './MySkillTestResultPage';

describe('MySkillTestResultPage when the result failed to load', () => {
  beforeEach(() => {
    mockLoadTest.mockReset();
    mockLoadTest.mockResolvedValue(undefined);
  });

  it('says what failed rather than that the result does not exist', () => {
    renderWithRouter(<MySkillTestResultPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText(/doesn't exist or isn't one of yours/)).not.toBeInTheDocument();
  });

  it('loads the result again from Try again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MySkillTestResultPage />);
    mockLoadTest.mockClear();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(mockLoadTest).toHaveBeenCalledWith('test-1');
  });
});
