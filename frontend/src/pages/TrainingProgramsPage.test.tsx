import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import toast from 'react-hot-toast';
import TrainingProgramsPage from './TrainingProgramsPage';

const mockGetPrograms = vi.fn();
const mockGetRequirementsEnhanced = vi.fn();
const mockGetRegistries = vi.fn();
const mockGetSampleTemplates = vi.fn();
const mockInstantiateSampleTemplate = vi.fn();
const mockImportRegistry = vi.fn();
const mockPreviewRegistry = vi.fn();
const mockGetCategories = vi.fn();
const mockGetCourses = vi.fn();
const mockUpdateRequirement = vi.fn();
const mockCreateRequirement = vi.fn();
const mockPreviewProgramImport = vi.fn();
const mockImportProgram = vi.fn();
const mockUpdateProgram = vi.fn();

// The department's own seats, which the Target Position offers and names. None
// unless a test says otherwise.
const seatSettings = vi.hoisted(() => ({ customPositions: [] as { value: string; label: string }[] }));
vi.mock('../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve(),
  getCachedShiftSettings: () => ({ customPositions: seatSettings.customPositions }),
}));

vi.mock('../services/api', () => ({
  eventService: {
    getVisibleEventTypesWithCategories: vi.fn().mockResolvedValue({ membership_types: [] }),
  },
  trainingProgramService: {
    getPrograms: (...args: unknown[]) => mockGetPrograms(...args) as unknown,
    getRequirementsEnhanced: (...args: unknown[]) => mockGetRequirementsEnhanced(...args) as unknown,
    getRegistries: (...args: unknown[]) => mockGetRegistries(...args) as unknown,
    getSampleTemplates: (...args: unknown[]) => mockGetSampleTemplates(...args) as unknown,
    instantiateSampleTemplate: (...args: unknown[]) => mockInstantiateSampleTemplate(...args) as unknown,
    importRegistry: (...args: unknown[]) => mockImportRegistry(...args) as unknown,
    previewRegistry: (...args: unknown[]) => mockPreviewRegistry(...args) as unknown,
    previewProgramImport: (...args: unknown[]) => mockPreviewProgramImport(...args) as unknown,
    importProgram: (...args: unknown[]) => mockImportProgram(...args) as unknown,
    updateProgram: (...args: unknown[]) => mockUpdateProgram(...args) as unknown,
  },
  trainingService: {
    getCategories: (...args: unknown[]) => mockGetCategories(...args) as unknown,
    getCourses: (...args: unknown[]) => mockGetCourses(...args) as unknown,
    updateRequirement: (...args: unknown[]) => mockUpdateRequirement(...args) as unknown,
    createRequirement: (...args: unknown[]) => mockCreateRequirement(...args) as unknown,
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('../utils/errorHandling', () => ({
  getErrorMessage: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));

let mockHasPermission = false;
let mockStation: object | null = null;
// getState() as well as the hook: the requirement form's seat picker reads
// the department's positions, and the shift-settings loader behind it asks the
// store for the signed-in organization outside a component.
vi.mock('../stores/authStore', () => {
  const state = () => ({
    user: {
      id: 'user-1',
      first_name: 'Test',
      last_name: 'User',
      role: { slug: 'member' },
      permissions: [],
      station: mockStation,
    },
    checkPermission: () => mockHasPermission,
  });
  return {
    useAuthStore: Object.assign(
      vi.fn((selector) => {
        if (typeof selector === 'function') {
          return (selector as (s: ReturnType<typeof state>) => unknown)(state());
        }
        return state();
      }),
      { getState: state }
    ),
  };
});

vi.mock('react-hot-toast', () => ({
  // Callable (neutral toasts) with .success/.error helpers.
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

// vi.clearAllMocks() clears call history only. An unconsumed *Once value stays
// queued through it, and a later mockResolvedValue replaces just the fallback,
// so the queued one is still handed out first (CLAUDE.md pitfall #28). These
// are reset before each default is installed so the default actually holds —
// and so the four configured per-test below cannot carry an implementation
// into the next test. The authStore and toast mocks are deliberately absent:
// their implementations come from the vi.mock factories and must survive.
const serviceMocks = [
  mockGetPrograms,
  mockGetRequirementsEnhanced,
  mockGetRegistries,
  mockGetSampleTemplates,
  mockInstantiateSampleTemplate,
  mockImportRegistry,
  mockPreviewRegistry,
  mockGetCategories,
  mockGetCourses,
  mockUpdateRequirement,
  mockCreateRequirement,
  mockPreviewProgramImport,
  mockImportProgram,
  mockUpdateProgram,
];

describe('TrainingProgramsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.forEach((mock) => mock.mockReset());
    mockHasPermission = false;
    mockStation = null;
    mockGetPrograms.mockResolvedValue([
      {
        id: 'prog-1',
        name: 'Probationary Firefighter',
        description: '12-month probationary program',
        structure_type: 'sequential',
        target_position: 'probationary',
        active: true,
        is_template: false,
        version: 1,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockGetRequirementsEnhanced.mockResolvedValue([]);
    mockGetRegistries.mockResolvedValue([]);
    mockGetCategories.mockResolvedValue([]);
    mockGetCourses.mockResolvedValue([]);
    mockGetSampleTemplates.mockResolvedValue([
      {
        key: 'firefighter-recruit-school',
        name: 'Firefighter Recruit School (NFPA 1001 FF I & II)',
        description: 'Entry-level structural firefighter academy.',
        structure_type: 'phases',
        phase_count: 4,
        requirement_count: 21,
        time_limit_days: 180,
      },
    ]);
    mockInstantiateSampleTemplate.mockResolvedValue({
      id: 'prog-new',
      name: 'Firefighter Recruit School (NFPA 1001 FF I & II)',
      structure_type: 'phases',
      is_template: true,
      version: 1,
      active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
  });

  it('names a program’s target by the department seat’s label, and any other target as stored', async () => {
    seatSettings.customPositions = [{ value: 'rope_team', label: 'Rope Team' }];
    try {
      const listed = {
        description: '',
        structure_type: 'sequential',
        active: true,
        is_template: false,
        version: 1,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      mockGetPrograms.mockResolvedValue([
        { ...listed, id: 'prog-1', name: 'Probationary Firefighter', target_position: 'probationary' },
        { ...listed, id: 'prog-2', name: 'Rope Candidate School', target_position: 'rope_team' },
      ]);
      renderWithRouter(<TrainingProgramsPage />);

      expect(await screen.findByText('Rope Team')).toBeInTheDocument();
      expect(screen.queryByText('rope_team')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Rope Candidate School - Rope Team - / })).toBeInTheDocument();
      expect(screen.getByText('probationary')).toBeInTheDocument();
    } finally {
      seatSettings.customPositions = [];
    }
  });

  it('renders the programs page', async () => {
    renderWithRouter(<TrainingProgramsPage />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Training Programs');
    });
  });

  // The trail is generated from the URL now rather than passed as items, so
  // these set the route they are asserting about. The hub is named the way the
  // registry names it — this trail used to say "Admin" while the hub, the
  // navigation and the registry all said "Training Administration".
  // A section's own page carries no trail for anyone: the strip says where the
  // viewer is. A manager used to get one through Training Administration, so
  // the page read two ways by role (owner decision, 2026-12-07).
  it('gives training managers the section strip and no trail, as members get', async () => {
    mockHasPermission = true;
    window.history.replaceState({}, '', '/training/programs');
    renderWithRouter(<TrainingProgramsPage />);

    const strip = await screen.findByRole('navigation', { name: 'Training sections' });
    expect(within(strip).getByRole('link', { name: 'Programs' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
  });

  it('gives a member the section strip and no trail', async () => {
    window.history.replaceState({}, '', '/training/programs');
    renderWithRouter(<TrainingProgramsPage />);

    // On a section's own page the strip says where the member is; the only
    // crumb a trail could add is the hub, which their grants do not open.
    const strip = await screen.findByRole('navigation', { name: 'Training sections' });
    expect(within(strip).getByRole('link', { name: 'Programs' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Training Administration' })).not.toBeInTheDocument();
  });

  it('loads programs on mount', async () => {
    renderWithRouter(<TrainingProgramsPage />);
    await waitFor(() => {
      expect(mockGetPrograms).toHaveBeenCalledWith({ is_template: false });
    });
  });

  it('renders without crashing on empty data', async () => {
    mockGetPrograms.mockResolvedValue([]);
    const { container } = renderWithRouter(<TrainingProgramsPage />);
    expect(container).toBeInTheDocument();
  });

  it('names the structure in words and counts one day as one', async () => {
    mockGetPrograms.mockResolvedValue([
      {
        id: 'prog-1',
        name: 'Orientation',
        description: '',
        structure_type: 'sequential',
        time_limit_days: 1,
        active: true,
        is_template: false,
        version: 1,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingProgramsPage />);

    expect(await screen.findByRole('link', { name: 'Orientation - Sequential' })).toBeInTheDocument();
    expect(screen.getByText('1 day')).toBeInTheDocument();
  });

  it('shows the sample-template gallery on the Templates tab', async () => {
    mockHasPermission = true;
    mockGetPrograms.mockResolvedValue([]);
    renderWithRouter(<TrainingProgramsPage embedded />);

    await userEvent.click(await screen.findByRole('tab', { name: /Templates/i }));

    // The card only renders after getSampleTemplates resolves, so its presence
    // proves the gallery loaded.
    expect(await screen.findByText('Start from a sample template')).toBeInTheDocument();
    expect(screen.getByText('Firefighter Recruit School (NFPA 1001 FF I & II)')).toBeInTheDocument();
  });

  it('instantiates a sample template and navigates to the new program', async () => {
    mockHasPermission = true;
    mockGetPrograms.mockResolvedValue([]);
    renderWithRouter(<TrainingProgramsPage embedded />);

    await userEvent.click(await screen.findByRole('tab', { name: /Templates/i }));
    await userEvent.click(
      await screen.findByRole('button', { name: /Add Firefighter Recruit School.*to my department/i })
    );

    await waitFor(() => expect(mockInstantiateSampleTemplate).toHaveBeenCalledWith('firefighter-recruit-school'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/training/programs/prog-new'));
  });

  describe('without training.manage', () => {
    // The outer beforeEach resets each service mock and then installs its
    // default, so these cases start from a known state rather than from
    // whatever a predecessor configured. This block only restates the
    // permission the whole block turns on.
    beforeEach(() => {
      mockHasPermission = false;
    });

    it.each([
      ['page', false],
      ['tab of the hub', true],
    ])('offers an officer at a shared station none either, on the %s', async (_where, embedded) => {
      mockHasPermission = true;
      mockStation = { id: 's1', name: 'Hall', areas: ['training'] };
      renderWithRouter(<TrainingProgramsPage embedded={embedded} />);

      expect(await screen.findByText('Probationary Firefighter')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /create|new|manage/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /create|new|import/i })).not.toBeInTheDocument();
      expect(mockGetRegistries).not.toHaveBeenCalled();
    });

    it('offers no way to create, import or manage a pipeline', async () => {
      renderWithRouter(<TrainingProgramsPage />);

      // The list itself is readable — it is only the management affordances
      // that are withheld.
      expect(await screen.findByText('Probationary Firefighter')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /New Pipeline/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Import$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Export Probationary Firefighter/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Manage programs' })).not.toBeInTheDocument();
    });

    it('explains what a program is, without a create prompt, when there are none', async () => {
      mockGetPrograms.mockResolvedValue([]);
      renderWithRouter(<TrainingProgramsPage />);

      expect(
        await screen.findByRole('heading', { name: 'Your department has not published any training programs yet' })
      ).toBeInTheDocument();
      expect(screen.getByText(/A training program is a step-by-step path toward a role/)).toBeInTheDocument();
      expect(screen.queryByText('No programs yet')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Create Your First Pipeline/i })).not.toBeInTheDocument();
    });

    it('still reports a search that matched nothing', async () => {
      renderWithRouter(<TrainingProgramsPage />);

      await screen.findByText('Probationary Firefighter');
      await userEvent.type(screen.getByLabelText(/Search programs/i), 'ladder');

      expect(await screen.findByText('No programs found')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Create Your First Pipeline/i })).not.toBeInTheDocument();
    });

    it('draws no tab strip', async () => {
      renderWithRouter(<TrainingProgramsPage />);

      await screen.findByText('Probationary Firefighter');
      // The whole strip goes, not just the manager-only entries — with one
      // reachable view there is nothing left to switch between.
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(screen.queryByRole('tab')).not.toBeInTheDocument();
      // An orphaned tabpanel has no tab to own it, so the role goes too.
      expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    });

    it('never requests the data behind the manager-only tabs', async () => {
      renderWithRouter(<TrainingProgramsPage />);

      await waitFor(() => expect(mockGetPrograms).toHaveBeenCalledWith({ is_template: false }));
      // getRegistries and getSampleTemplates both require training.manage. The
      // former's 403 used to reject the Requirements tab's whole Promise.all.
      expect(mockGetRegistries).not.toHaveBeenCalled();
      expect(mockGetSampleTemplates).not.toHaveBeenCalled();
      expect(mockGetRequirementsEnhanced).not.toHaveBeenCalled();
      expect(screen.queryByText('Import from Registry')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /New Requirement/i })).not.toBeInTheDocument();
      expect(screen.queryByText('Start from a sample template')).not.toBeInTheDocument();
    });
  });

  it('ignores a superseded tab response that resolves after a newer one', async () => {
    mockHasPermission = true;
    let releaseTemplates: (value: unknown) => void = () => {};
    // Programs resolves immediately; the earlier Templates request is held open
    // so it can land last, which is the ordering the generation check exists for.
    mockGetPrograms.mockImplementation((params: unknown) => {
      const isTemplate = (params as { is_template?: boolean } | undefined)?.is_template;
      if (isTemplate) {
        return new Promise((resolve) => {
          releaseTemplates = resolve;
        });
      }
      return Promise.resolve([
        {
          id: 'prog-1',
          name: 'Probationary Firefighter',
          structure_type: 'sequential',
          active: true,
          is_template: false,
          version: 1,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ]);
    });

    renderWithRouter(<TrainingProgramsPage embedded />);
    await screen.findByText('Probationary Firefighter');

    await userEvent.click(screen.getByRole('tab', { name: /Templates/i }));
    await waitFor(() => expect(mockGetPrograms).toHaveBeenCalledWith({ is_template: true }));

    // Back to Programs while the Templates request is still in flight.
    await userEvent.click(screen.getByRole('tab', { name: /Programs/i }));
    await screen.findByText('Probationary Firefighter');

    releaseTemplates([
      {
        id: 'tmpl-1',
        name: 'Stale Template Result',
        structure_type: 'phases',
        active: true,
        is_template: true,
        version: 1,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);

    // The superseded response must not overwrite the Programs view.
    await waitFor(() => expect(screen.queryByText('Stale Template Result')).not.toBeInTheDocument());
    expect(screen.getByText('Probationary Firefighter')).toBeInTheDocument();
  });

  it('offers the first-pipeline prompt to a training manager with no programs', async () => {
    mockHasPermission = true;
    mockGetPrograms.mockResolvedValue([]);
    renderWithRouter(<TrainingProgramsPage embedded />);

    expect(await screen.findByText('No programs yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create Your First Pipeline/i })).toHaveAttribute(
      'href',
      '/training/admin?page=curriculum&tab=pipelines&view=new'
    );
  });

  // The hub has its own Requirements tab, so this one does not repeat it.
  it('offers a training manager Programs and Templates in the hub', async () => {
    mockHasPermission = true;
    renderWithRouter(<TrainingProgramsPage embedded />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Programs', 'Templates']);
  });

  // Owner decision, 2026-12-30: the Training menu shows everyone the same page,
  // and an officer manages programs from Training Administration.
  it('shows a training manager the member page, with a link to where programs are managed', async () => {
    mockHasPermission = true;
    renderWithRouter(<TrainingProgramsPage />);

    expect(await screen.findByText('Probationary Firefighter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage programs' })).toHaveAttribute(
      'href',
      '/training/admin?page=curriculum&tab=pipelines'
    );
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /New Pipeline/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Import$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Show inactive' })).not.toBeInTheDocument();
  });

  // Embedded as the hub's Programs tab, the hub supplies the title and trail.
  it('lists programs without its own title or trail when embedded in the hub', async () => {
    mockHasPermission = true;
    window.history.replaceState({}, '', '/training/admin?page=curriculum&tab=pipelines');
    renderWithRouter(<TrainingProgramsPage embedded />);

    expect(await screen.findByRole('link', { name: /New Pipeline/i })).toHaveAttribute(
      'href',
      '/training/admin?page=curriculum&tab=pipelines&view=new'
    );
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: /breadcrumb/i })).not.toBeInTheDocument();
  });
  describe('importing a program file', () => {
    const programFile = { program: { name: 'Recruit School' }, phases: [] };
    const summary = {
      program_name: 'Recruit School',
      structure_type: 'phases',
      phase_count: 2,
      phases: [
        { phase_number: 1, name: 'Foundations', requirement_count: 2, milestone_count: 1 },
        { phase_number: 2, name: 'Live Fire', requirement_count: 1, milestone_count: 0 },
      ],
      program_requirement_count: 0,
      milestone_count: 1,
      requirements_created: ['New Skill Sheet'],
      requirements_reused: ['Existing CPR'],
    };

    beforeEach(() => {
      mockHasPermission = true;
      mockPreviewProgramImport.mockReset();
      mockPreviewProgramImport.mockResolvedValue({ success: true, dry_run: true, summary });
      mockImportProgram.mockReset();
      mockImportProgram.mockResolvedValue({
        success: true,
        dry_run: false,
        program_id: 'prog-new',
        program_name: 'Recruit School',
        summary,
        message: "Program 'Recruit School' imported successfully",
      });
    });

    const chooseFile = async (contents: string) => {
      renderWithRouter(<TrainingProgramsPage embedded />);
      await screen.findByText('Probationary Firefighter');
      const input = screen.getByLabelText('Import pipeline JSON file');
      await userEvent.upload(input, new File([contents], 'program.json', { type: 'application/json' }));
    };

    it('previews the file and imports nothing until the officer confirms', async () => {
      await chooseFile(JSON.stringify(programFile));

      const dialog = await screen.findByRole('dialog');
      expect(mockPreviewProgramImport).toHaveBeenCalledWith(programFile);
      expect(mockImportProgram).not.toHaveBeenCalled();
      const preview = within(dialog).getByTestId('program-import-summary');
      expect(within(preview).getByText('Recruit School')).toBeInTheDocument();
      expect(within(preview).getByText(/Phase 1: Foundations/)).toBeInTheDocument();
      expect(within(preview).getByText('New Skill Sheet')).toBeInTheDocument();
      expect(within(preview).getByText('Existing CPR')).toBeInTheDocument();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Import' }));

      await waitFor(() => expect(mockImportProgram).toHaveBeenCalledWith(programFile));
      expect(toast.success).toHaveBeenCalledWith("Program 'Recruit School' imported successfully");
    });

    it('imports nothing when the preview is cancelled', async () => {
      await chooseFile(JSON.stringify(programFile));

      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mockImportProgram).not.toHaveBeenCalled();
    });

    it('reports a file the preview rejects without opening the confirmation', async () => {
      mockPreviewProgramImport.mockRejectedValue(new Error("Invalid structure_type 'bogus' in imported program"));
      await chooseFile(JSON.stringify(programFile));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("Invalid structure_type 'bogus' in imported program")
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockImportProgram).not.toHaveBeenCalled();
    });

    it('rejects a file that is not JSON before calling the server', async () => {
      await chooseFile('not json');

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(mockPreviewProgramImport).not.toHaveBeenCalled();
    });
  });

  // Deleting a pipeline someone graduated from deactivates it, which drops it
  // from the list. "Show inactive" brings it back into view with a badge and
  // a Reactivate action that names it and says withdrawn members stay out.
  describe('reactivating an inactive pipeline', () => {
    const active = {
      id: 'prog-1',
      name: 'Probationary Firefighter',
      structure_type: 'sequential',
      active: true,
      is_template: false,
      version: 1,
      enrolled_count: 3,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const inactive = { ...active, id: 'prog-2', name: 'Recruit School 2024', active: false, enrolled_count: 0 };

    beforeEach(() => {
      mockHasPermission = true;
      mockGetPrograms.mockReset();
      mockGetPrograms.mockImplementation((params?: { include_inactive?: boolean }) =>
        Promise.resolve(params?.include_inactive ? [active, inactive] : [active])
      );
      mockUpdateProgram.mockReset();
      mockUpdateProgram.mockResolvedValue({ ...inactive, active: true });
    });

    const showInactive = async () => {
      renderWithRouter(<TrainingProgramsPage embedded />);
      await screen.findByText('Probationary Firefighter');
      expect(screen.queryByText('Recruit School 2024')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
      await screen.findByText('Recruit School 2024');
    };

    it('lists inactive pipelines with a badge only when asked', async () => {
      await showInactive();

      expect(mockGetPrograms).toHaveBeenLastCalledWith({ is_template: false, include_inactive: true });
      expect(screen.getAllByText('Inactive')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Reactivate Recruit School 2024' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reactivate Probationary Firefighter' })).not.toBeInTheDocument();
    });

    it('confirms, reactivates, reports it and reloads the list', async () => {
      await showInactive();
      const callsBefore = mockGetPrograms.mock.calls.length;

      await userEvent.click(screen.getByRole('button', { name: 'Reactivate Recruit School 2024' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Reactivate "Recruit School 2024"?');
      expect(dialog).toHaveTextContent('Members who were withdrawn when it was deactivated are not re-enrolled');
      expect(mockUpdateProgram).not.toHaveBeenCalled();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Reactivate' }));

      await waitFor(() => expect(mockUpdateProgram).toHaveBeenCalledWith('prog-2', { active: true }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Recruit School 2024 reactivated'));
      await waitFor(() => expect(mockGetPrograms.mock.calls.length).toBeGreaterThan(callsBefore));
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('changes nothing when the officer leaves it inactive', async () => {
      await showInactive();

      await userEvent.click(screen.getByRole('button', { name: 'Reactivate Recruit School 2024' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Leave inactive' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mockUpdateProgram).not.toHaveBeenCalled();
    });

    it("shows the server's reason when reactivation fails", async () => {
      mockUpdateProgram.mockRejectedValue(new Error('Training program not found'));
      await showInactive();

      await userEvent.click(screen.getByRole('button', { name: 'Reactivate Recruit School 2024' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Reactivate' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Training program not found'));
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('offers neither the toggle nor the action without training.manage', async () => {
      mockHasPermission = false;
      renderWithRouter(<TrainingProgramsPage />);
      await screen.findByText('Probationary Firefighter');

      expect(screen.queryByRole('checkbox', { name: 'Show inactive' })).not.toBeInTheDocument();
      expect(mockGetPrograms).toHaveBeenCalledWith({ is_template: false });
    });
  });

  // App review B18 pass 8: a failed load fell through to "No programs yet"
  // and the Create Your First Pipeline prompt, for a department that has some.
  describe('a failed load', () => {
    beforeEach(() => {
      mockHasPermission = true;
      mockGetPrograms.mockReset();
      mockGetPrograms.mockRejectedValue(new Error('Server error'));
      mockGetRequirementsEnhanced.mockReset();
      mockGetRequirementsEnhanced.mockRejectedValue(new Error('Server error'));
    });

    it('says the programs could not be loaded instead of offering the first pipeline', async () => {
      renderWithRouter(<TrainingProgramsPage embedded />);

      expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
      expect(screen.queryByText('No programs yet')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Create Your First Pipeline/i })).not.toBeInTheDocument();
    });

    it('loads again on Try again', async () => {
      renderWithRouter(<TrainingProgramsPage embedded />);
      await screen.findByRole('alert');

      mockGetPrograms.mockReset();
      mockGetPrograms.mockResolvedValue([]);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByText('No programs yet')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});
