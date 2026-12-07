import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { SkillTemplate, SkillTemplateListItem } from '../types/skillsTesting';

/**
 * Try again after the published list failed to load, run against the real
 * store: its loadTemplates clears the error the moment the retry starts but
 * leaves the list empty until the server answers, and that in-between state is
 * what both the hand-off and the offline download used to misread.
 */

const mockGetTemplates = vi.fn<(params?: unknown) => Promise<SkillTemplateListItem[]>>();
const mockGetTemplate = vi.fn<(id: string) => Promise<SkillTemplate>>();
vi.mock('../services/api', () => ({
  skillsTestingService: {
    getTemplates: (params?: unknown) => mockGetTemplates(params),
    getTemplate: (id: string) => mockGetTemplate(id),
    searchCandidates: () => Promise.resolve([]),
  },
  trainingProgramService: { getRequirementsEnhanced: () => Promise.resolve([]) },
}));

const mockCacheSkillTemplates = vi.fn<(bodies: SkillTemplate[]) => Promise<void>>();
vi.mock('../utils/skillsTestOffline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/skillsTestOffline')>()),
  cacheSkillTemplates: (bodies: SkillTemplate[]) => mockCacheSkillTemplates(bodies),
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
import { useSkillsTestingStore } from '../stores/skillsTestingStore';

const listItem: SkillTemplateListItem = {
  id: 'tpl-1',
  name: 'SCBA Donning',
  status: 'published',
  visibility: 'all_members',
  version: 1,
  section_count: 1,
  criteria_count: 0,
  created_at: '',
  updated_at: '',
};

const fullTemplate: SkillTemplate = {
  id: 'tpl-1',
  organization_id: 'o1',
  name: 'SCBA Donning',
  version: 1,
  status: 'published',
  visibility: 'all_members',
  sections: [],
  require_all_critical: true,
  created_at: '',
  updated_at: '',
};

describe('StartSkillTestPage when Try again recovers the published templates', () => {
  beforeEach(() => {
    currentSearchParams = new URLSearchParams('');
    useSkillsTestingStore.setState({ templates: [], templatesLoading: false, templatesError: null, error: null });
    mockGetTemplates.mockReset();
    mockGetTemplates.mockRejectedValue(new Error('Failed to load templates'));
    mockGetTemplate.mockReset();
    mockGetTemplate.mockResolvedValue(fullTemplate);
    mockCacheSkillTemplates.mockReset();
    mockCacheSkillTemplates.mockResolvedValue(undefined);
    mockToastError.mockReset();
  });

  it('applies the template hand-off once the retry returns the sheet', async () => {
    currentSearchParams = new URLSearchParams('template=tpl-1');
    const user = userEvent.setup();
    renderWithRouter(<StartSkillTestPage />);
    await screen.findByRole('alert');

    let answer: (items: SkillTemplateListItem[]) => void = () => undefined;
    mockGetTemplates.mockReturnValueOnce(
      new Promise<SkillTemplateListItem[]>((resolve) => {
        answer = resolve;
      })
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(useSkillsTestingStore.getState().templatesError).toBeNull());

    await act(async () => {
      answer([listItem]);
      await Promise.resolve();
    });

    expect(await screen.findByRole('button', { name: 'Change template' })).toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('keeps the recovered sheets on the device for offline use', async () => {
    const user = userEvent.setup();
    renderWithRouter(<StartSkillTestPage />);
    await screen.findByRole('alert');

    mockGetTemplates.mockResolvedValueOnce([listItem]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(mockCacheSkillTemplates).toHaveBeenCalledWith([fullTemplate]));
    expect(mockGetTemplate).toHaveBeenCalledWith('tpl-1');
  });
});
