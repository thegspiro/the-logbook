import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

/**
 * The published list failed to load and this device kept no sheets. That is
 * not a department with no published templates: "No published templates
 * found" told the examiner there was nothing to run, and a hand-off from a
 * template's own Start button was refused as "no longer available".
 */

const mockLoadTemplates = vi.fn<(params?: unknown) => Promise<void>>();
vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: vi.fn((selector) => {
    const state = {
      templates: [],
      templatesLoading: false,
      templatesError: 'Failed to load templates',
      loadTemplates: mockLoadTemplates,
      createTest: vi.fn(),
    };
    return typeof selector === 'function' ? (selector as (s: typeof state) => unknown)(state) : state;
  }),
}));

vi.mock('../services/api', () => ({
  skillsTestingService: { searchCandidates: () => Promise.resolve([]), getTemplate: vi.fn() },
  trainingProgramService: { getRequirementsEnhanced: () => Promise.resolve([]) },
}));

vi.mock('../utils/skillsTestOffline', () => ({
  cacheSkillTemplates: () => Promise.resolve(),
  listCachedSkillTemplates: () => Promise.resolve([]),
  listRecentCandidates: () => Promise.resolve([]),
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector) => {
    const state = {
      user: { id: 'officer-1', first_name: 'Olive', last_name: 'Officer' },
      checkPermission: () => true,
    };
    return typeof selector === 'function' ? (selector as (s: typeof state) => unknown)(state) : state;
  }),
}));

let currentSearchParams = new URLSearchParams('');
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => vi.fn(), useSearchParams: () => [currentSearchParams, vi.fn()] };
});

const mockToastError = vi.fn<(message: string) => void>();
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (message: string) => mockToastError(message) },
}));

import { StartSkillTestPage } from './StartSkillTestPage';

describe('StartSkillTestPage when the published templates failed to load', () => {
  beforeEach(() => {
    currentSearchParams = new URLSearchParams('');
    mockLoadTemplates.mockReset();
    mockLoadTemplates.mockResolvedValue(undefined);
    mockToastError.mockReset();
  });

  it('says the load failed rather than that none are published', async () => {
    renderWithRouter(<StartSkillTestPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load templates');
    expect(screen.queryByText('No published templates found')).not.toBeInTheDocument();
  });

  it('loads the published templates again from Try again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StartSkillTestPage />);
    await screen.findByRole('alert');
    mockLoadTemplates.mockClear();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(mockLoadTemplates).toHaveBeenCalledWith({ status: 'published' });
  });

  it('does not refuse a template hand-off as unavailable', async () => {
    currentSearchParams = new URLSearchParams('template=tpl-1');
    renderWithRouter(<StartSkillTestPage />);
    await screen.findByRole('alert');

    await waitFor(() => expect(mockLoadTemplates).toHaveBeenCalled());
    expect(mockToastError).not.toHaveBeenCalledWith('That test is no longer available — choose one below.');
  });
});
