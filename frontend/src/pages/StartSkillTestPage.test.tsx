import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { StartSkillTestPage } from './StartSkillTestPage';

const mockLoadTemplates = vi.fn(() => Promise.resolve());
const mockCreateTest = vi.fn();

const mockTemplates = [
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
    tags: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'tpl-2',
    name: 'Ladder Operations',
    description: 'Ground and aerial ladder skills',
    category: 'Fire Operations',
    status: 'published',
    visibility: 'all_members',
    version: 1,
    section_count: 2,
    criteria_count: 8,
    tags: [],
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  },
  {
    id: 'tpl-3',
    name: 'Pump Operations',
    description: 'Assigned members only',
    category: 'Fire Operations',
    status: 'published',
    visibility: 'assigned_only',
    version: 1,
    section_count: 1,
    criteria_count: 4,
    tags: [],
    created_at: '2026-01-03T00:00:00Z',
    updated_at: '2026-01-03T00:00:00Z',
  },
];

vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: vi.fn((selector) => {
    const state = {
      templates: mockTemplates,
      templatesLoading: false,
      loadTemplates: mockLoadTemplates,
      createTest: mockCreateTest,
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

const mockSearchCandidates = vi.fn<(query: string) => Promise<{ id: string; name: string }[]>>();
vi.mock('../services/api', () => ({
  skillsTestingService: {
    searchCandidates: (query: string) => mockSearchCandidates(query),
  },
  trainingProgramService: {
    getRequirementsEnhanced: () => Promise.resolve([]),
  },
}));

const mockCheckPermission = vi.fn<(permission: string) => boolean>();
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector) => {
    const state = {
      user: { id: 'user-1', first_name: 'Alex', last_name: 'Rivera' },
      checkPermission: (permission: string) => mockCheckPermission(permission),
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

const mockToastError = vi.fn<(message: string) => void>();
const mockToastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (message: string) => mockToastSuccess(message) as unknown,
    error: (message: string) => mockToastError(message),
  },
}));

// Search params are swapped per test to simulate the different entry points
// into this page.
let currentSearchParams = new URLSearchParams('');
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useSearchParams: () => [currentSearchParams, vi.fn()],
  };
});

describe('StartSkillTestPage', () => {
  beforeEach(() => {
    currentSearchParams = new URLSearchParams('');
    vi.clearAllMocks();
    mockCheckPermission.mockReturnValue(false);
    mockSearchCandidates.mockResolvedValue([]);
  });

  describe('Template pre-selection from the ?template= hand-off', () => {
    /** The template step's own Change button. Both steps render a button
     *  reading "Change", so they are distinguished by aria-label — which is
     *  also what a screen-reader user needs to tell them apart. */
    const templateChangeButton = () => screen.queryByRole('button', { name: 'Change template' });

    /** The pre-selection waits on a template fetch and then an effect. Testing
     *  Library's 1s default is enough in isolation and marginal under a full
     *  parallel run, where this was the one test in 2,650 that flaked. */
    const SELECTION_TIMEOUT = { timeout: 5000 };

    it('should pre-select the template the user tapped', async () => {
      currentSearchParams = new URLSearchParams('template=tpl-2&from=member');
      renderWithRouter(<StartSkillTestPage />);

      // The template name alone is not the signal — it is also a row in the
      // unselected picker. The step's Change button only exists once the
      // selection has applied, so wait on that.
      await waitFor(() => expect(templateChangeButton()).toBeInTheDocument(), SELECTION_TIMEOUT);

      expect(screen.getByText('Ladder Operations')).toBeInTheDocument();
      expect(screen.queryByPlaceholderText('Search templates...')).not.toBeInTheDocument();
    });

    it('should let the user change a pre-selected template', async () => {
      currentSearchParams = new URLSearchParams('template=tpl-2');
      const user = userEvent.setup();
      renderWithRouter(<StartSkillTestPage />);

      await waitFor(() => expect(templateChangeButton()).toBeInTheDocument(), SELECTION_TIMEOUT);
      await user.click(templateChangeButton() as HTMLElement);

      expect(screen.getByPlaceholderText('Search templates...')).toBeInTheDocument();
      expect(templateChangeButton()).not.toBeInTheDocument();
    });

    it('should warn when the hand-off points at an unavailable template', async () => {
      currentSearchParams = new URLSearchParams('template=tpl-missing');
      renderWithRouter(<StartSkillTestPage />);

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith('That test is no longer available — choose one below.');
      }, SELECTION_TIMEOUT);
      expect(screen.getByPlaceholderText('Search templates...')).toBeInTheDocument();
    });

    it('should show the picker when no template is passed', async () => {
      renderWithRouter(<StartSkillTestPage />);

      expect(await screen.findByPlaceholderText('Search templates...')).toBeInTheDocument();
      expect(templateChangeButton()).not.toBeInTheDocument();
    });
    it('names its fields and says which test mode is chosen', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StartSkillTestPage />);

      expect(await screen.findByRole('textbox', { name: 'Search candidates by name' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
      const official = screen.getByRole('button', { name: /Official Evaluation/ });
      const practice = screen.getByRole('button', { name: /Practice Run/ });

      await user.click(official);
      expect(official).toHaveAttribute('aria-pressed', 'true');
      expect(practice).toHaveAttribute('aria-pressed', 'false');

      await user.click(practice);
      expect(practice).toHaveAttribute('aria-pressed', 'true');
      expect(official).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('Candidate lookup', () => {
    it('should not request anything below the search floor', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StartSkillTestPage />);

      await user.type(screen.getByPlaceholderText('Type a name to search...'), 'a');

      // Long enough to outlast the debounce, so this is "never fired" rather
      // than "not fired yet".
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(mockSearchCandidates).not.toHaveBeenCalled();
      expect(screen.getByText(/Type at least 2 characters of a name/)).toBeInTheDocument();
    });

    it('should search server-side and render the matches', async () => {
      const user = userEvent.setup();
      mockSearchCandidates.mockResolvedValue([{ id: 'user-9', name: 'Dana Whitfield' }]);
      renderWithRouter(<StartSkillTestPage />);

      await user.type(await screen.findByPlaceholderText('Type a name to search...'), 'whit');

      expect(await screen.findByText('Dana Whitfield')).toBeInTheDocument();
      // The query goes to the server — the page never holds a roster to filter.
      expect(mockSearchCandidates).toHaveBeenCalledWith('whit');
    });

    it('should keep the picked candidate after the results are cleared', async () => {
      const user = userEvent.setup();
      mockSearchCandidates.mockResolvedValue([{ id: 'user-9', name: 'Dana Whitfield' }]);
      renderWithRouter(<StartSkillTestPage />);

      await user.type(await screen.findByPlaceholderText('Type a name to search...'), 'whit');
      await user.click(await screen.findByText('Dana Whitfield'));

      // Picking clears the search box, which empties the results — the name has
      // to survive that, since it is no longer in any list. The box itself
      // stays: adding the next of a squad is one more tap, not a trip back
      // through this page.
      expect(await screen.findByRole('button', { name: 'Remove Dana Whitfield' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Type a name to search...')).toBeInTheDocument();
    });

    it('should default a members practice run to themselves without a lookup', async () => {
      renderWithRouter(<StartSkillTestPage />);

      expect(await screen.findByText('Alex Rivera')).toBeInTheDocument();
      expect(screen.getByText('(you)')).toBeInTheDocument();
      expect(mockSearchCandidates).not.toHaveBeenCalled();
    });
  });

  describe('Back navigation', () => {
    const trail = () => screen.getByRole('navigation', { name: /breadcrumb/i });
    // The trail is drawn from the URL's section, so render at the page's own.
    beforeEach(() => {
      window.history.replaceState({}, '', '/training/skills-testing/test/new');
    });

    it('should return to the member list when launched from it', async () => {
      currentSearchParams = new URLSearchParams('template=tpl-1&from=member');
      renderWithRouter(<StartSkillTestPage />);

      expect(await within(trail()).findByRole('link', { name: 'Skills Testing' })).toHaveAttribute(
        'href',
        '/training/skills-testing'
      );
      expect(within(trail()).queryByRole('link', { name: 'Tests' })).not.toBeInTheDocument();
    });

    it('should return an officer to the admin hub by default', async () => {
      mockCheckPermission.mockImplementation((permission) => permission === 'training.manage');
      renderWithRouter(<StartSkillTestPage />);

      expect(await within(trail()).findByRole('link', { name: 'Tests' })).toHaveAttribute(
        'href',
        '/training/admin?page=skills-testing&tab=tests'
      );
      expect(within(trail()).getByRole('link', { name: 'Training Administration' })).toHaveAttribute(
        'href',
        '/training/admin'
      );
    });

    it('does not lead a member into a hub they cannot open', async () => {
      mockCheckPermission.mockReturnValue(false);
      renderWithRouter(<StartSkillTestPage />);

      expect(await within(trail()).findByRole('link', { name: 'Skills Testing' })).toBeInTheDocument();
      expect(within(trail()).queryByRole('link', { name: 'Tests' })).not.toBeInTheDocument();
    });
  });

  // Drill night is a batch: twelve people through one SCBA evolution used to
  // mean twelve trips back through this page, re-picking the same sheet.
  describe('Testing a squad against one sheet', () => {
    /** Clears the member self-default, then picks each name in turn.
     *  The mocked user is a plain member, so the page has already defaulted
     *  their own practice run to themselves. */
    const pickCandidates = async (user: ReturnType<typeof userEvent.setup>, names: string[]) => {
      const self = screen.queryByRole('button', { name: 'Remove Alex Rivera' });
      if (self) await user.click(self);
      for (const name of names) {
        mockSearchCandidates.mockResolvedValue([{ id: `user-${name}`, name }]);
        await user.clear(screen.getByPlaceholderText('Type a name to search...'));
        await user.type(screen.getByPlaceholderText('Type a name to search...'), name.slice(0, 3));
        await user.click(await screen.findByText(name));
      }
    };

    it('creates one test per candidate and opens the first', async () => {
      const user = userEvent.setup();
      mockCreateTest.mockImplementation((data: { candidate_id: string }) =>
        Promise.resolve({ id: `test-${data.candidate_id}` })
      );
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana', 'Bem']);
      await user.click(screen.getByRole('button', { name: /start 2 evaluations/i }));

      expect(mockCreateTest).toHaveBeenCalledTimes(2);
      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-user-Ana/active');
    });

    it('sends the same template and mode for every candidate', async () => {
      const user = userEvent.setup();
      mockCreateTest.mockResolvedValue({ id: 'test-1' });
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana', 'Bem']);
      await user.click(screen.getByRole('button', { name: /start 2 evaluations/i }));

      for (const call of mockCreateTest.mock.calls) {
        expect(call[0]).toMatchObject({ template_id: 'tpl-1' });
      }
      expect(mockCreateTest.mock.calls.map((c) => (c[0] as { candidate_id: string }).candidate_id)).toEqual([
        'user-Ana',
        'user-Bem',
      ]);
    });

    // A candidate out of attempts is a fact about them, not about the drill.
    it('starts the rest of the squad when one candidate is refused', async () => {
      const user = userEvent.setup();
      mockCreateTest
        .mockRejectedValueOnce(new Error('No attempts remaining'))
        .mockResolvedValueOnce({ id: 'test-2' })
        .mockResolvedValueOnce({ id: 'test-3' });
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana', 'Bem', 'Cal']);
      await user.click(screen.getByRole('button', { name: /start 3 evaluations/i }));

      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-2/active');
      // Ana was refused, so the test that opens is Bem's.
      expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('Bem'));
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('No attempts remaining'));
    });

    it('reports the failure and goes nowhere when every candidate is refused', async () => {
      const user = userEvent.setup();
      mockCreateTest.mockRejectedValue(new Error('No attempts remaining'));
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana']);
      await user.click(screen.getByRole('button', { name: /begin/i }));

      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('No attempts remaining'));
    });

    it('picking the same person twice adds them once', async () => {
      const user = userEvent.setup();
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana', 'Ana']);

      expect(screen.getAllByRole('button', { name: 'Remove Ana' })).toHaveLength(1);
    });

    it('a candidate can be taken back off the list', async () => {
      const user = userEvent.setup();
      currentSearchParams = new URLSearchParams('template=tpl-1');
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickCandidates(user, ['Ana', 'Bem']);
      await user.click(screen.getByRole('button', { name: 'Remove Ana' }));

      expect(screen.queryByRole('button', { name: 'Remove Ana' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove Bem' })).toBeInTheDocument();
    });
  });

  // A phone user taps these with a thumb: they need the 44px touch target that
  // a bare underlined word does not have (CS8-F6).
  describe('an assigned-only sheet', () => {
    const pickColleague = async (user: ReturnType<typeof userEvent.setup>) => {
      const self = screen.queryByRole('button', { name: 'Remove Alex Rivera' });
      if (self) await user.click(self);
      mockSearchCandidates.mockResolvedValue([{ id: 'user-9', name: 'Dana Whitfield' }]);
      await user.type(screen.getByPlaceholderText('Type a name to search...'), 'whit');
      await user.click(await screen.findByText('Dana Whitfield'));
    };

    beforeEach(() => {
      currentSearchParams = new URLSearchParams('template=tpl-3');
    });

    it('will not let a member start one on a colleague', async () => {
      const user = userEvent.setup();
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickColleague(user);

      expect(screen.getByText(/only an officer can test someone else on it/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^begin/i })).toBeDisabled();
      expect(mockCreateTest).not.toHaveBeenCalled();
    });

    it('lets a member practice it themselves', async () => {
      renderWithRouter(<StartSkillTestPage />);

      expect(await screen.findByText('Alex Rivera')).toBeInTheDocument();
      expect(screen.queryByText(/only an officer can test someone else on it/i)).not.toBeInTheDocument();
    });

    it('lets an officer start one on a colleague', async () => {
      mockCheckPermission.mockReturnValue(true);
      const user = userEvent.setup();
      renderWithRouter(<StartSkillTestPage />);
      await screen.findByPlaceholderText('Type a name to search...');

      await pickColleague(user);

      expect(screen.queryByText(/only an officer can test someone else on it/i)).not.toBeInTheDocument();
    });
  });

  describe('the Change and Remove links', () => {
    it('carry the touch-target utility', async () => {
      currentSearchParams = new URLSearchParams('template=tpl-2&from=member');
      renderWithRouter(<StartSkillTestPage />);

      const change = await screen.findByRole('button', { name: 'Change template' }, { timeout: 5000 });
      const remove = await screen.findByRole('button', { name: 'Remove Alex Rivera' });
      expect(change).toHaveClass('touch-target-phone');
      expect(remove).toHaveClass('touch-target-phone');
    });
  });
});
