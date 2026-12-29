import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import SkillTemplateBuilderPage from './SkillTemplateBuilderPage';

// Mock the store
const mockCreateTemplate = vi.fn();
const mockUpdateTemplate = vi.fn();
const mockPublishTemplate = vi.fn();
const mockLoadTemplate = vi.fn();
const mockClearCurrentTemplate = vi.fn();

let currentMockTemplate: Record<string, unknown> | null = null;
let mockRouteId: string | undefined = undefined;

vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: vi.fn((selector) => {
    const state = {
      currentTemplate: currentMockTemplate,
      templateLoading: false,
      loadTemplate: mockLoadTemplate,
      createTemplate: mockCreateTemplate,
      updateTemplate: mockUpdateTemplate,
      publishTemplate: mockPublishTemplate,
      clearCurrentTemplate: mockClearCurrentTemplate,
      error: null,
    };
    if (typeof selector === 'function') {
      return (selector as (s: typeof state) => unknown)(state);
    }
    return state;
  }),
}));

// The builder loads requirements, positions and the org config on mount. Left
// unmocked these hit axios and are swallowed by the page's own try/catch, which
// would silently leave the position list empty.
const mockGetRoles = vi.fn();
const mockGetConfig = vi.fn();
const mockGetRequirements = vi.fn();
vi.mock('../services/api', () => ({
  trainingProgramService: {
    getRequirementsEnhanced: () => mockGetRequirements() as Promise<unknown>,
  },
  roleService: {
    getRoles: () => mockGetRoles() as Promise<unknown>,
  },
  trainingModuleConfigService: {
    getConfig: () => mockGetConfig() as Promise<unknown>,
  },
}));

// Mock react-router
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: mockRouteId }),
  };
});

describe('SkillTemplateBuilderPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([]);
    mockGetConfig.mockResolvedValue({});
    mockGetRequirements.mockReset();
    mockGetRequirements.mockResolvedValue([]);
    currentMockTemplate = null;
    mockRouteId = undefined;
  });

  describe('Rendering', () => {
    it('should display New Template heading for create mode', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New Template');
    });

    it('should display template settings form', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByText('Template Settings')).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i)).toBeInTheDocument();
    });

    it('names the template, section and criterion fields by their labels', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      for (const label of [/^Template Name/, 'Category', 'Visibility', 'Passing Percentage (%)', /^Criterion Label/]) {
        expect(screen.getByLabelText(label)).toBeInTheDocument();
      }
      expect(screen.getByRole('textbox', { name: 'Section name' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Type' })).toBeInTheDocument();
    });

    // Pitfall #17: the shared checkbox utility, not a re-typed class string.
    it('draws every checkbox with the form-checkbox utility', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByRole('checkbox', { name: 'Require all critical criteria to pass' })).toBeInTheDocument();
      const boxes = screen.getAllByRole('checkbox');
      expect(boxes.length).toBeGreaterThanOrEqual(3);
      for (const box of boxes) {
        expect(box).toHaveClass('form-checkbox');
      }
    });

    it('should display the evaluation sections header', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByText('Evaluation Sections')).toBeInTheDocument();
    });

    it('should start with one empty section', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByText('Section 1')).toBeInTheDocument();
    });

    it('should have Save Draft button', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByRole('button', { name: /save draft/i })).toBeInTheDocument();
    });

    it('leads back to the hub’s template list from its trail', () => {
      window.history.replaceState({}, '', '/training/skills-testing/templates/new');
      renderWithRouter(<SkillTemplateBuilderPage />);

      const trail = screen.getByRole('navigation', { name: /breadcrumb/i });
      expect(within(trail).getByRole('link', { name: 'Templates' })).toHaveAttribute(
        'href',
        '/training/admin?page=skills-testing&tab=templates'
      );
    });
  });

  describe('Section Management', () => {
    it('should add a new section when Add Section is clicked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.click(screen.getByRole('button', { name: /add section/i }));

      expect(screen.getByText('Section 1')).toBeInTheDocument();
      expect(screen.getByText('Section 2')).toBeInTheDocument();
    });

    it('should add a criterion within a section', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.click(screen.getByRole('button', { name: /add criterion/i }));

      // Should now have 2 criterion editors (index 1 and 2)
      const criterionLabels = screen.getAllByPlaceholderText(/dons scba/i);
      expect(criterionLabels.length).toBe(2);
    });
  });

  describe('Validation', () => {
    // A scored step's points come entirely from max_score — without one it is
    // marked by the examiner and contributes nothing to the percentage. Same
    // silent-zero shape as the unrenderable criterion type, caught here rather
    // than in the API schema because the template PUT resends every section.
    it('refuses to save a scored step with no max points', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.type(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i), 'Pump Ops');
      await user.type(screen.getByPlaceholderText(/section name/i), 'Draft');
      await user.type(screen.getByPlaceholderText(/dons scba/i), 'Priming technique');
      await user.selectOptions(screen.getByDisplayValue('Pass / Fail'), 'score');

      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      await user.click(saveButtons[saveButtons.length - 1] as HTMLElement);

      // Said on the step itself as well as in the summary at the top.
      expect(screen.getByPlaceholderText('3')).toHaveAccessibleDescription(/Scored steps need a max points value/i);
      expect(mockCreateTemplate).not.toHaveBeenCalled();
    });

    it('warns inline while the max points box is still empty', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.selectOptions(screen.getByDisplayValue('Pass / Fail'), 'score');
      expect(screen.getByText(/earns no points toward the score/i)).toBeInTheDocument();

      await user.type(screen.getByPlaceholderText('3'), '5');
      expect(screen.queryByText(/earns no points toward the score/i)).not.toBeInTheDocument();
    });

    it('should show validation errors when template name is empty', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      // Click save without entering a name
      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      expect(saveButtons.length).toBeGreaterThanOrEqual(1);
      const mainSaveButton = saveButtons[saveButtons.length - 1] as HTMLElement;
      await user.click(mainSaveButton);

      expect(screen.getByLabelText(/^Template Name/)).toHaveAccessibleDescription(/Give the template a name/i);
    });

    it('should show validation errors when section name is empty', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      // Fill template name but leave section name empty
      const nameInput = screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i);
      await user.type(nameInput, 'Test Template');

      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      expect(saveButtons.length).toBeGreaterThanOrEqual(1);
      const mainSaveButton = saveButtons[saveButtons.length - 1] as HTMLElement;
      await user.click(mainSaveButton);

      expect(screen.getByText(/section 1: name is required/i)).toBeInTheDocument();
    });
  });

  describe('Form Submission', () => {
    it('should call createTemplate on successful save', async () => {
      mockCreateTemplate.mockResolvedValue({
        id: 'new-tpl-1',
        name: 'Test Template',
        sections: [{ name: 'Section 1', criteria: [{ label: 'Test criterion' }] }],
      });

      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      // Fill required fields
      const nameInput = screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i);
      await user.type(nameInput, 'Test Template');

      const sectionNameInput = screen.getByPlaceholderText(/section name/i);
      await user.type(sectionNameInput, 'Section 1');

      const criterionInput = screen.getByPlaceholderText(/dons scba/i);
      await user.type(criterionInput, 'Test criterion');

      // Save
      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      expect(saveButtons.length).toBeGreaterThanOrEqual(1);
      const mainSaveButton = saveButtons[saveButtons.length - 1] as HTMLElement;
      await user.click(mainSaveButton);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Test Template',
        })
      );
    });
  });

  // The per-template override of the department's disclosure policy. Left on
  // "Inherit" a template follows the organization, so the common case is to
  // touch nothing here — but the labels have to say what inheriting means.
  describe('Result disclosure', () => {
    const fillMinimalTemplate = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i), 'T');
      await user.type(screen.getByPlaceholderText(/section name/i), 'S');
      await user.type(screen.getByPlaceholderText(/dons scba/i), 'C');
    };

    const save = async (user: ReturnType<typeof userEvent.setup>) => {
      const buttons = screen.getAllByRole('button', { name: /save|create template/i });
      await user.click(buttons[buttons.length - 1] as HTMLElement);
    };

    it('names the inherited department default in the Inherit option', async () => {
      mockGetConfig.mockResolvedValue({
        skills_result_disclosure: 'scores',
        skills_result_release: 'on_release',
      });
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(await screen.findByRole('option', { name: /Inherit — Scores only/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Inherit — Only after an officer releases/i })).toBeInTheDocument();
    });

    it('falls back to the platform default when the org config cannot be read', async () => {
      mockGetConfig.mockRejectedValue(new Error('nope'));
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(await screen.findByRole('option', { name: /Inherit — Full results/i })).toBeInTheDocument();
    });

    // Nothing to time when results are never shown at all.
    it('hides the release question when disclosure is set to nothing', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.getByLabelText(/when they see it/i)).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText(/what the member sees/i), 'none');

      expect(screen.queryByLabelText(/when they see it/i)).not.toBeInTheDocument();
    });

    it('sends null for the fields left on Inherit', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await fillMinimalTemplate(user);
      await save(user);

      // null rather than undefined: the backend drops unset fields, so an
      // undefined would leave a previous override in place instead of clearing it.
      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          result_disclosure: null,
          result_release: null,
          result_viewer_positions: null,
        })
      );
    });

    // Deliberately changed *last*, after the rest of the form is filled. The
    // payload builder is memoized, so setting these first would let unrelated
    // dependencies rebuild it and mask a missing dependency on these fields.
    it('sends the chosen overrides', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await fillMinimalTemplate(user);
      await user.selectOptions(screen.getByLabelText(/what the member sees/i), 'scores');
      await user.selectOptions(screen.getByLabelText(/when they see it/i), 'on_release');
      await save(user);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          result_disclosure: 'scores',
          result_release: 'on_release',
        })
      );
    });

    // The API returns roles ordered by `priority DESC`, which is an
    // authorization ranking rather than an org chart — IT Manager is seeded at
    // 100, above Fire Chief at 95 — so rank order opens the list with the most
    // privileged account rather than the most senior officer. In a checkbox
    // list someone is scanning for a title, alphabetical is what they can
    // predict before they look.
    it('lists positions alphabetically, not in the order the API returns', async () => {
      mockGetRoles.mockResolvedValue([
        { id: 'r1', name: 'IT Manager', slug: 'it-manager', priority: 100 },
        { id: 'r2', name: 'Fire Chief', slug: 'fire-chief', priority: 95 },
        { id: 'r3', name: 'Deputy Chief', slug: 'deputy-chief', priority: 90 },
        { id: 'r4', name: 'Assistant Chief', slug: 'assistant-chief', priority: 85 },
      ]);
      renderWithRouter(<SkillTemplateBuilderPage />);

      await screen.findByRole('checkbox', { name: 'Fire Chief' });
      const picker = screen.getByRole('group', { name: /also visible to these positions/i });
      const names = within(picker)
        .getAllByRole('checkbox')
        .map((box) => box.getAttribute('aria-label') || (box as HTMLInputElement).labels?.[0]?.textContent?.trim());

      expect(names).toEqual(['Assistant Chief', 'Deputy Chief', 'Fire Chief', 'IT Manager']);
    });

    it('sends selected position slugs, not names or ids', async () => {
      mockGetRoles.mockResolvedValue([
        { id: 'r1', name: 'Preceptor', slug: 'preceptor' },
        { id: 'r2', name: 'Captain', slug: 'captain' },
      ]);
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await fillMinimalTemplate(user);
      await user.click(await screen.findByRole('checkbox', { name: 'Preceptor' }));
      await save(user);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ result_viewer_positions: ['preceptor'] })
      );
    });

    // Opening an existing template must show the override it actually has, not
    // "Inherit" — otherwise saving an untouched form would silently clear it.
    it('hydrates the overrides of the template being edited', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = {
        id: 'tpl-1',
        name: 'Promotional Evaluation',
        visibility: 'all_members',
        require_all_critical: true,
        sections: [],
        tags: [],
        result_disclosure: 'none',
        result_release: 'on_release',
        result_viewer_positions: ['preceptor'],
      };
      mockGetRoles.mockResolvedValue([{ id: 'r1', name: 'Preceptor', slug: 'preceptor' }]);

      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(await screen.findByLabelText(/what the member sees/i)).toHaveValue('none');
      const preceptor = await screen.findByRole('checkbox', { name: 'Preceptor' });
      expect(preceptor).toBeChecked();
      // 'none' hides the release question, so its stored value is not rendered.
      expect(screen.queryByLabelText(/when they see it/i)).not.toBeInTheDocument();
    });

    // The read-only view must name the setting the way the builder's own
    // dropdown does, or an officer cannot tell which choice they made.
    it('names Assigned Members Only on the read-only view as the builder does', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = {
        id: 'tpl-1',
        name: 'Pump Operations',
        visibility: 'assigned_only',
        require_all_critical: true,
        sections: [],
        tags: [],
      };

      renderWithRouter(<SkillTemplateBuilderPage readOnly />);

      expect(await screen.findByText('Assigned Members Only')).toBeInTheDocument();
    });

    it('omits the position picker when the org has no positions to offer', () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.queryByText(/also visible to these positions/i)).not.toBeInTheDocument();
    });
  });

  // A passing threshold only means anything on a critical criterion: a
  // non-critical one contributes points to the overall score and cannot fail
  // the test on its own, so the field previously asked for a number that was
  // then ignored.
  describe('Passing Points visibility', () => {
    // The page mounts with one section holding one pass/fail criterion, so
    // there is nothing to add — just switch that criterion to a scored one.
    const makeCriterionScored = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.selectOptions(screen.getByDisplayValue('Pass / Fail'), 'score');
    };

    it('hides Passing Points on a non-critical score criterion', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await makeCriterionScored(user);

      expect(screen.getByText('Max Points')).toBeInTheDocument();
      expect(screen.queryByText('Passing Points')).not.toBeInTheDocument();
    });

    it('shows Passing Points once the criterion is marked critical', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await makeCriterionScored(user);
      await user.click(screen.getByRole('checkbox', { name: /must pass to pass the test/i }));

      expect(screen.getByText('Passing Points')).toBeInTheDocument();
    });

    it('hides it again when Critical is unchecked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await makeCriterionScored(user);
      const critical = screen.getByRole('checkbox', { name: /must pass to pass the test/i });

      await user.click(critical);
      expect(screen.getByText('Passing Points')).toBeInTheDocument();

      await user.click(critical);
      expect(screen.queryByText('Passing Points')).not.toBeInTheDocument();
    });
  });

  // Where a statement sits relative to the clock is a property of the sheet:
  // an opening brief is read before the candidate is in position, a
  // mid-evolution prompt runs against the time limit.
  describe('Statement timing', () => {
    const makeCriterionAStatement = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.selectOptions(screen.getByDisplayValue('Pass / Fail'), 'statement');
    };

    const timingCheckbox = () => screen.getByRole('checkbox', { name: /read inside the time limit/i });

    it('offers the timing choice only on a statement', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.queryByRole('checkbox', { name: /read inside the time limit/i })).not.toBeInTheDocument();

      await makeCriterionAStatement(user);

      expect(timingCheckbox()).toBeInTheDocument();
    });

    it('defaults to off, so a statement is read off the clock', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await makeCriterionAStatement(user);

      expect(timingCheckbox()).not.toBeChecked();
    });

    it('sends starts_timer with the statement when ticked', async () => {
      mockCreateTemplate.mockResolvedValue({ id: 'new-tpl-1', name: 'T', sections: [] });
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.type(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i), 'Timed Statement Template');
      await user.type(screen.getByPlaceholderText(/section name/i), 'Section 1');
      await user.type(screen.getByPlaceholderText(/dons scba/i), 'Opening statement');
      await makeCriterionAStatement(user);
      await user.type(screen.getByPlaceholderText(/statement the evaluator must read/i), 'Your time starts now.');
      await user.click(timingCheckbox());

      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      await user.click(saveButtons[saveButtons.length - 1] as HTMLElement);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              criteria: [expect.objectContaining({ type: 'statement', starts_timer: true })],
            }),
          ],
        })
      );
    });

    it('does not carry the flag over to a step that is no longer a statement', async () => {
      mockCreateTemplate.mockResolvedValue({ id: 'new-tpl-1', name: 'T', sections: [] });
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await user.type(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i), 'Switched Template');
      await user.type(screen.getByPlaceholderText(/section name/i), 'Section 1');
      await user.type(screen.getByPlaceholderText(/dons scba/i), 'Was a statement');
      await makeCriterionAStatement(user);
      await user.click(timingCheckbox());
      // Author changes their mind: it becomes a scored step instead.
      await user.selectOptions(screen.getByDisplayValue('Statement'), 'score');
      // A scored step needs a maximum or it earns nothing, and saving is
      // blocked without one. Incidental to what this test is about — the
      // starts_timer flag not surviving the type change — but the template
      // would not be saveable otherwise.
      await user.type(screen.getByPlaceholderText('3'), '5');

      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      await user.click(saveButtons[saveButtons.length - 1] as HTMLElement);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              criteria: [expect.objectContaining({ type: 'score', starts_timer: false })],
            }),
          ],
        })
      );
    });
  });
  // The gap these close: with only Critical available, a failed step either
  // ended the evaluation or cost nothing at all, so a scorecard could show a
  // recorded Fail above a 100%.
  describe('Per-step score effect', () => {
    const scoreEffect = () => screen.getByLabelText(/score effect for criterion 1/i);

    const startTemplate = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
      await user.type(screen.getByPlaceholderText(/SCBA Proficiency Evaluation/i), name);
      await user.type(screen.getByPlaceholderText(/section name/i), 'Section 1');
      await user.type(screen.getByPlaceholderText(/dons scba/i), 'Cot question');
    };

    const save = async (user: ReturnType<typeof userEvent.setup>) => {
      const saveButtons = screen.getAllByRole('button', { name: /save|create template/i });
      await user.click(saveButtons[saveButtons.length - 1] as HTMLElement);
    };

    it('offers the choice on a Pass/Fail step and not on a statement', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(scoreEffect()).toBeInTheDocument();

      await user.selectOptions(screen.getByDisplayValue('Pass / Fail'), 'statement');

      expect(screen.queryByLabelText(/score effect for criterion 1/i)).not.toBeInTheDocument();
    });

    it('defaults to the template-wide setting, and names what that resolves to', async () => {
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(scoreEffect()).toHaveValue('');
      expect(screen.getByRole('option', { name: /template default \(no effect\)/i })).toBeInTheDocument();
    });

    it('asks for a penalty only once the step deducts', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.queryByLabelText(/points off for criterion 1/i)).not.toBeInTheDocument();

      await user.selectOptions(scoreEffect(), 'deduct');

      expect(screen.getByLabelText(/points off for criterion 1/i)).toBeInTheDocument();
    });

    it('sends the mode and penalty with the criterion', async () => {
      mockCreateTemplate.mockResolvedValue({ id: 'new-tpl-1', name: 'T', sections: [] });
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await startTemplate(user, 'Deducting Template');
      // Something has to earn points for a deduction to come off.
      await user.click(screen.getByRole('button', { name: /add criterion/i }));
      await user.selectOptions(screen.getAllByDisplayValue('Pass / Fail')[1] as HTMLElement, 'score');
      await user.type(screen.getAllByPlaceholderText(/dons scba/i)[1] as HTMLElement, 'Packages patient');
      await user.type(screen.getByPlaceholderText('3'), '20');

      await user.selectOptions(scoreEffect(), 'deduct');
      await user.type(screen.getByLabelText(/points off for criterion 1/i), '2');
      await save(user);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              criteria: [
                expect.objectContaining({ score_mode: 'deduct', deduction_points: 2 }),
                expect.objectContaining({ type: 'score' }),
              ],
            }),
          ],
        })
      );
    });

    it('refuses to save a deduction with no points anywhere to take it off', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await startTemplate(user, 'Nothing To Deduct From');
      await user.selectOptions(scoreEffect(), 'deduct');
      await save(user);

      expect(mockCreateTemplate).not.toHaveBeenCalled();
      expect(scoreEffect()).toHaveAccessibleDescription(/no step on this template earns any/i);
    });

    it('drops a penalty left behind when the step stops deducting', async () => {
      mockCreateTemplate.mockResolvedValue({ id: 'new-tpl-1', name: 'T', sections: [] });
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await startTemplate(user, 'Changed Mind Template');
      await user.selectOptions(scoreEffect(), 'deduct');
      await user.type(screen.getByLabelText(/points off for criterion 1/i), '3');
      // A number the author can no longer see must not come back into force.
      await user.selectOptions(scoreEffect(), 'points');
      await save(user);

      expect(mockCreateTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              criteria: [expect.objectContaining({ score_mode: 'points', deduction_points: undefined })],
            }),
          ],
        })
      );
    });
  });

  describe('validity period', () => {
    it('loads the stored period into the field and sends a changed one', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = {
        id: 'tpl-1',
        name: 'SCBA Donning',
        visibility: 'all_members',
        passing_percentage: 80,
        valid_for_months: 24,
        require_all_critical: true,
        tags: [],
        sections: [
          { name: 'Donning', sort_order: 0, criteria: [{ label: 'Mask seal', type: 'pass_fail', required: true }] },
        ],
      };
      mockUpdateTemplate.mockResolvedValue(currentMockTemplate);
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      const field = await screen.findByLabelText(/Valid for/);
      await waitFor(() => {
        expect(field).toHaveValue(24);
      });
      await user.clear(field);
      await user.type(field, '12');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      expect(mockUpdateTemplate).toHaveBeenCalledWith('tpl-1', expect.objectContaining({ valid_for_months: 12 }));
    });
  });

  // An edit is a partial update on the server: an omitted key keeps the
  // stored value, so a cleared pass mark or requirement link must go out as
  // null or new tests keep being graded and credited against the old one.
  describe('clearing settings on an existing template', () => {
    it('sends each cleared setting as null, and emptied tags as []', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = {
        id: 'tpl-1',
        name: 'SCBA Donning',
        description: 'Don SCBA in under a minute',
        category: 'SCBA',
        visibility: 'all_members',
        time_limit_seconds: 120,
        passing_percentage: 80,
        valid_for_months: 24,
        require_all_critical: true,
        requirement_id: 'req-1',
        tags: ['scba', 'ppe'],
        sections: [
          { name: 'Donning', sort_order: 0, criteria: [{ label: 'Mask seal', type: 'pass_fail', required: true }] },
        ],
      };
      mockGetRequirements.mockResolvedValue([{ id: 'req-1', name: 'SCBA Proficiency' }]);
      mockUpdateTemplate.mockResolvedValue(currentMockTemplate);
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      await screen.findByRole('option', { name: 'SCBA Proficiency' });
      await user.clear(screen.getByDisplayValue('Don SCBA in under a minute'));
      for (const label of ['Category', /Global Time Limit/, 'Passing Percentage (%)', /Valid for/, /^Tags/]) {
        await user.clear(screen.getByLabelText(label));
      }
      await user.selectOptions(screen.getByLabelText(/Linked Training Requirement/), '');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));

      expect(mockUpdateTemplate).toHaveBeenCalledWith(
        'tpl-1',
        expect.objectContaining({
          description: null,
          category: null,
          time_limit_seconds: null,
          passing_percentage: null,
          valid_for_months: null,
          requirement_id: null,
          tags: [],
        })
      );
    });
  });

  // A failed load used to draw the empty form under the error banner, and
  // Save Draft would then have written that blank form over the template.
  describe('a template that fails to load', () => {
    it('never draws the empty form before the template has loaded', () => {
      mockLoadTemplate.mockReset();
      mockLoadTemplate.mockReturnValue(new Promise(() => {}));
      mockRouteId = 'tpl-1';

      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save Draft' })).not.toBeInTheDocument();
    });

    it('offers a retry instead of the form', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = null;
      mockLoadTemplate.mockReset();
      mockLoadTemplate.mockResolvedValue(undefined);
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);

      expect(await screen.findByText('This template could not be loaded.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /save draft/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /try again/i }));
      await waitFor(() => expect(mockLoadTemplate).toHaveBeenCalledTimes(2));
      expect(mockLoadTemplate).toHaveBeenLastCalledWith('tpl-1');
    });
  });

  describe('read-only view mode', () => {
    it('renders a read-only summary for a published template without editor controls', async () => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = {
        id: 'tpl-1',
        name: 'SCBA Donning',
        description: 'Don SCBA in under a minute',
        category: 'SCBA',
        status: 'published',
        visibility: 'all_members',
        time_limit_seconds: 120,
        passing_percentage: 80,
        valid_for_months: 24,
        require_all_critical: true,
        requirement_id: 'req-1',
        tags: ['scba', 'ppe'],
        sections: [
          {
            name: 'Donning',
            description: 'Initial donning steps',
            sort_order: 0,
            criteria: [
              {
                label: 'Mask seal',
                description: 'Verify positive pressure seal',
                type: 'pass_fail',
                required: true,
              },
            ],
          },
        ],
      };
      mockGetRequirements.mockResolvedValue([{ id: 'req-1', name: 'SCBA Proficiency' }]);
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage readOnly />);

      expect(await screen.findByRole('heading', { name: 'SCBA Donning' })).toBeInTheDocument();
      expect(screen.getByText(/published/i)).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: /Donning/i })).toBeInTheDocument();
      expect(screen.getByText(/Mask seal/)).toBeInTheDocument();
      expect(screen.getByText('Critical')).toBeInTheDocument();
      expect(screen.getByText('SCBA Proficiency')).toBeInTheDocument();

      // Editor actions and form inputs must not be rendered in View mode.
      expect(screen.queryByRole('button', { name: /save draft/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^publish$/i })).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/template name/i)).not.toBeInTheDocument();

      // Explicit Edit Template button navigates to the edit route.
      await user.click(screen.getByRole('button', { name: /edit template/i }));
      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/templates/tpl-1/edit');
    });

    // The API stores each criterion with model_dump(), so a value the builder
    // left empty arrives as null, not as a missing key.
    it('shows nothing for a score or time limit stored as null', async () => {
      mockRouteId = 'tpl-2';
      currentMockTemplate = {
        id: 'tpl-2',
        name: 'Ladder Raise',
        status: 'published',
        visibility: 'all_members',
        require_all_critical: true,
        sections: [
          {
            name: 'Raise',
            sort_order: 0,
            criteria: [
              { label: 'Footing', type: 'score', required: false, max_score: 10, passing_score: null },
              { label: 'Unscored step', type: 'score', required: false, max_score: null, passing_score: null },
              { label: 'Raise in time', type: 'time_limit', required: false, time_limit_seconds: null },
            ],
          },
        ],
      };
      renderWithRouter(<SkillTemplateBuilderPage readOnly />);

      expect(await screen.findByRole('heading', { name: 'Ladder Raise' })).toBeInTheDocument();
      expect(screen.getByText('Max: 10')).toBeInTheDocument();
      expect(screen.queryByText(/null/)).not.toBeInTheDocument();
    });
  });

  describe('an existing sheet', () => {
    const sheet = (over: Record<string, unknown> = {}) => ({
      id: 'tpl-1',
      name: 'SCBA Donning',
      status: 'published',
      visibility: 'all_members',
      require_all_critical: true,
      time_limit_seconds: 90,
      sections: [
        {
          name: 'Donning',
          sort_order: 0,
          criteria: [
            { label: 'Mask seal', type: 'pass_fail', required: true, sort_order: 0 },
            {
              label: 'Straps',
              type: 'pass_fail',
              required: false,
              sort_order: 1,
              score_mode: 'deduct',
              deduction_points: 2,
            },
            { label: 'Seal quality', type: 'score', required: false, sort_order: 2, max_score: 5, passing_score: 3 },
          ],
        },
        { name: 'Doffing', sort_order: 1, criteria: [{ label: 'Mask stowed', type: 'pass_fail', sort_order: 0 }] },
      ],
      ...over,
    });

    beforeEach(() => {
      mockRouteId = 'tpl-1';
      currentMockTemplate = sheet();
      mockUpdateTemplate.mockReset();
      mockUpdateTemplate.mockResolvedValue(currentMockTemplate);
    });

    it('moves steps and sections, and saves the new order', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillTemplateBuilderPage />);
      await screen.findByDisplayValue('Mask seal');
      expect(screen.getAllByRole('button', { name: 'Move criterion 1 up' })[0]).toBeDisabled();

      await user.click(screen.getAllByRole('button', { name: 'Move criterion 1 down' })[0] ?? document.body);
      await user.click(screen.getByRole('button', { name: 'Move section 2 up' }));
      await user.click(screen.getAllByRole('button', { name: 'Save Changes' })[0] ?? document.body);

      const saved = mockUpdateTemplate.mock.calls[0]?.[1] as {
        sections: { name: string; criteria: { label: string; sort_order: number }[] }[];
      };
      expect(saved.sections.map((s) => s.name)).toEqual(['Doffing', 'Donning']);
      expect(saved.sections[1]?.criteria.map((c) => [c.label, c.sort_order])).toEqual([
        ['Straps', 0],
        ['Mask seal', 1],
        ['Seal quality', 2],
      ]);
    });

    it('does not call a published sheet a draft, or offer to publish it again', async () => {
      renderWithRouter(<SkillTemplateBuilderPage />);
      await screen.findByDisplayValue('Mask seal');
      expect(screen.queryByRole('button', { name: 'Save Draft' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    });

    it('shows what each step does to the score when viewed', async () => {
      renderWithRouter(<SkillTemplateBuilderPage readOnly />);
      expect(await screen.findByText('1 min 30 sec')).toBeInTheDocument();
      expect(screen.getByText('−2 if failed')).toBeInTheDocument();
      // The step is not critical, so its passing score decides nothing.
      expect(screen.getByText('Max: 5')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /edit template/i })).toBeInTheDocument();
    });

    it('offers no Edit on an archived sheet', async () => {
      currentMockTemplate = sheet({ status: 'archived' });
      renderWithRouter(<SkillTemplateBuilderPage readOnly />);
      expect(await screen.findByText('1 min 30 sec')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /edit template/i })).not.toBeInTheDocument();
    });
  });
});
