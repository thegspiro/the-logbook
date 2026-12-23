import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { SkillsTestingPage } from './SkillsTestingPage';

// Mock the skills testing store
const mockLoadTemplates = vi.fn();
const mockLoadTests = vi.fn();

let testOverrides: Record<string, unknown> = {};
vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: vi.fn((selector) => {
    const state = {
      templates: [
        {
          id: 'tpl-1',
          name: 'SCBA Evaluation',
          description: 'SCBA proficiency test',
          category: 'Fire Operations',
          status: 'published',
          visibility: 'all_members',
          version: 1,
          section_count: 3,
          criteria_count: 12,
          tags: ['NFPA 1001'],
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'tpl-2',
          name: 'Ladder Operations',
          description: 'Ground and aerial ladder skills',
          category: 'Fire Operations',
          status: 'draft',
          visibility: 'all_members',
          version: 1,
          section_count: 2,
          criteria_count: 8,
          tags: [],
          created_at: '2026-01-02T00:00:00Z',
          updated_at: '2026-01-02T00:00:00Z',
        },
      ],
      templatesLoading: false,
      tests: [
        {
          id: 'test-1',
          template_name: 'SCBA Evaluation',
          candidate_name: 'John Smith',
          examiner_name: 'Captain Jones',
          status: 'completed',
          result: 'pass',
          is_practice: false,
          overall_score: 95,
          started_at: '2026-01-15T10:00:00Z',
          completed_at: '2026-01-15T10:30:00Z',
          created_at: '2026-01-15T10:00:00Z',
          ...testOverrides,
        },
      ],
      testsTotal: 1,
      testsLoading: false,
      loadTemplates: mockLoadTemplates,
      loadTests: mockLoadTests,
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

// Mock auth store
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector) => {
    const state = {
      user: { id: 'user-1', name: 'Test User' },
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

// Mock react-router navigate
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useSearchParams: () => [new URLSearchParams(''), vi.fn()],
  };
});

describe('SkillsTestingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testOverrides = {};
  });

  describe('Rendering', () => {
    it('should display the page heading', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Skills Testing');
    });

    it('should display the page description', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByText('Start a skills test or review your results')).toBeInTheDocument();
    });

    it('should display tab navigation', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByText('Available Tests')).toBeInTheDocument();
      expect(screen.getByText('My Results')).toBeInTheDocument();
    });

    it('should load templates and tests on mount', () => {
      renderWithRouter(<SkillsTestingPage />);
      expect(mockLoadTemplates).toHaveBeenCalledWith({ status: 'published' });
      expect(mockLoadTests).toHaveBeenCalledWith({ candidate_id: 'user-1', limit: 25, offset: 0 });
    });
  });

  // The history is paged by the server (SKT3-2), so a search in the browser
  // would only search the page on screen.
  describe('My Results Tab', () => {
    it('searches the history on the server', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingPage />);

      await user.click(screen.getByText('My Results'));
      await user.type(screen.getByPlaceholderText('Search your results...'), 'SCBA');

      await waitFor(() =>
        expect(mockLoadTests).toHaveBeenLastCalledWith({
          candidate_id: 'user-1',
          limit: 25,
          offset: 0,
          search: 'SCBA',
        })
      );
    });
  });

  describe('Available Tests Tab', () => {
    it('should display template list', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByText('SCBA Evaluation')).toBeInTheDocument();
      expect(screen.getByText('Ladder Operations')).toBeInTheDocument();
    });

    it('should display template details', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByText('SCBA proficiency test')).toBeInTheDocument();
      expect(screen.getByText('3 sections')).toBeInTheDocument();
      expect(screen.getByText('12 criteria')).toBeInTheDocument();
    });

    it('should have a search input', () => {
      renderWithRouter(<SkillsTestingPage />);

      const searchInput = screen.getByPlaceholderText('Search available tests...');
      expect(searchInput).toBeInTheDocument();
    });

    // Forms review F-8: the placeholder was the box's only name.
    it('names the search box on its own', () => {
      renderWithRouter(<SkillsTestingPage />);

      expect(screen.getByRole('searchbox', { name: 'Search available tests' })).toBeInTheDocument();
    });

    it('should filter templates by search', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingPage />);

      const searchInput = screen.getByPlaceholderText('Search available tests...');
      await user.type(searchInput, 'Ladder');

      expect(screen.getByText('Ladder Operations')).toBeInTheDocument();
      expect(screen.queryByText('SCBA Evaluation')).not.toBeInTheDocument();
    });

    it('should carry the tapped template through to the start page', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingPage />);

      await user.click(screen.getByText('SCBA Evaluation'));

      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/new?template=tpl-1&from=member');
    });
  });

  describe('My Results', () => {
    it('opens a filed result on the member result page, not the examiner scorecard', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingPage />);
      await user.click(screen.getByText('My Results'));
      await user.click(await screen.findByRole('button', { name: /captain jones/i }));
      expect(mockNavigate).toHaveBeenCalledWith('/training/my-skill-tests/test-1');
    });

    it.each([
      [{ status: 'cancelled', result: 'incomplete', overall_score: null }, 'Cancelled'],
      [{ status: 'voided', result: 'pass' }, 'Withdrawn'],
      [{ status: 'in_progress', result: 'incomplete', overall_score: null }, 'In progress'],
      [{ status: 'completed', result: 'fail', overall_score: 79.6 }, '79.6%'],
    ])('says where %o stands', async (over, words) => {
      testOverrides = over;
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingPage />);
      await user.click(screen.getByText('My Results'));
      expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    });
  });
});
