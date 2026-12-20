import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import TrainingRequirementsPage from './TrainingRequirementsPage';

const mockGetRequirements = vi.fn();
const mockGetCategories = vi.fn();
const mockCreateRequirement = vi.fn();
const mockDeleteRequirement = vi.fn();
const mockUpdateRequirement = vi.fn();
const mockGetDeletionImpact = vi.fn();
const mockPreviewRegistry = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    getVisibleEventTypesWithCategories: vi.fn().mockResolvedValue({ membership_types: [] }),
  },
  trainingService: {
    getRequirements: (...args: unknown[]) => mockGetRequirements(...args) as unknown,
    getCategories: (...args: unknown[]) => mockGetCategories(...args) as unknown,
    createRequirement: (...args: unknown[]) => mockCreateRequirement(...args) as unknown,
    updateRequirement: (...args: unknown[]) => mockUpdateRequirement(...args) as unknown,
    deleteRequirement: (...args: unknown[]) => mockDeleteRequirement(...args) as unknown,
    getRequirementDeletionImpact: (...args: unknown[]) => mockGetDeletionImpact(...args) as unknown,
    getCourses: vi.fn().mockResolvedValue([]),
  },
  trainingProgramService: {
    getRegistries: vi.fn().mockResolvedValue([]),
    previewRegistry: (...args: unknown[]) => mockPreviewRegistry(...args) as unknown,
    importRegistry: vi.fn(),
  },
}));

// getState() as well as the hook: the requirement form's seat picker reads
// the department's positions, and the shift-settings loader behind it asks the
// store for the signed-in organization outside a component.
vi.mock('../stores/authStore', () => {
  const state = {
    user: {
      id: 'user-1',
      role: { slug: 'admin' },
      permissions: ['training.manage'],
    },
  };
  return {
    useAuthStore: Object.assign(
      vi.fn((selector) => {
        if (typeof selector === 'function') {
          return (selector as (s: typeof state) => unknown)(state);
        }
        return state;
      }),
      { getState: () => state }
    ),
  };
});

// The department's seat names arrive after the first render; a test that
// needs them holds the load open and releases it. Everything else reads the
// real module's defaults.
interface SeatNames {
  custom: { value: string; label: string }[];
  load: Promise<void>;
}
const seatNames = vi.hoisted((): SeatNames => ({ custom: [], load: Promise.resolve() }));
vi.mock('../modules/scheduling/services/shiftSettingsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../modules/scheduling/services/shiftSettingsApi')>();
  return {
    ...actual,
    ensureShiftSettingsLoaded: () => seatNames.load,
    getCachedShiftSettings: () => ({ ...actual.getCachedShiftSettings(), customPositions: seatNames.custom }),
  };
});

// Callable as well: the page raises a non-blocking warning with toast(...).
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

describe('TrainingRequirementsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seatNames.custom = [];
    seatNames.load = Promise.resolve();
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-1',
        name: 'Annual Fire Training',
        start_date: '2026-12-08',
        due_date: '2026-12-09',
        requirement_type: 'hours',
        source: 'department',
        training_type: 'certification',
        required_hours: 36,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        due_date_type: 'calendar_period',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockGetCategories.mockResolvedValue([]);
    mockPreviewRegistry.mockReset();
    mockPreviewRegistry.mockResolvedValue([]);
    // The real endpoint echoes back the persisted requirement, which the page
    // appends to its list — returning undefined would crash the list filter.
    mockCreateRequirement.mockResolvedValue({
      id: 'req-new',
      name: 'Created Requirement',
      requirement_type: 'checklist',
      source: 'department',
      frequency: 'one_time',
      applies_to_all: false,
      active: true,
      due_date_type: 'calendar_period',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
  });

  it('shows the saved start and due calendar dates in expanded details', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Expand details' }));
    expect(screen.getByText('Dec 8, 2026')).toBeInTheDocument();
    expect(screen.getByText('Dec 9, 2026')).toBeInTheDocument();
  });

  it('names the one seat a shift requirement counts time in', async () => {
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-driver',
        name: 'Driver Shifts',
        requirement_type: 'shifts',
        source: 'department',
        shift_credited: true,
        credited_seat: 'driver',
        required_shifts: 12,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        due_date_type: 'calendar_period',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Expand details' }));

    expect(screen.getByText('Counts Time As:')).toBeInTheDocument();
    expect(screen.getByText('Driver/Operator')).toBeInTheDocument();
  });

  it('shows the department’s name for a seat once its seat names arrive', async () => {
    let release: () => void = () => undefined;
    seatNames.load = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-rescue',
        name: 'Rescue Shifts',
        requirement_type: 'shifts',
        source: 'department',
        shift_credited: true,
        credited_seat: 'rescue_tech',
        required_shifts: 6,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        due_date_type: 'calendar_period',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);
    await user.click(await screen.findByRole('button', { name: 'Expand details' }));
    expect(screen.getByText('rescue tech')).toBeInTheDocument();

    seatNames.custom = [{ value: 'rescue_tech', label: 'Rescue Tech' }];
    release();

    expect(await screen.findByText('Rescue Tech')).toBeInTheDocument();
  });

  it('renders the requirements page', async () => {
    renderWithRouter(<TrainingRequirementsPage />);
    await waitFor(() => {
      expect(mockGetRequirements).toHaveBeenCalledWith({ active_only: false });
    });
  });

  // Registry import used to live only in the Programs page's Requirements
  // view; the hub's Requirements tab is now where it is offered.
  it('offers registry import and opens the chosen registry', async () => {
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByRole('heading', { name: 'Import from Registry' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Import NFPA/ }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(mockPreviewRegistry).toHaveBeenCalledWith('nfpa');
  });

  // The import cards filled the first screen, so the department's own
  // requirements started below the fold on a tablet.
  it('lists the requirements before the registry import cards', async () => {
    renderWithRouter(<TrainingRequirementsPage />);

    const requirement = await screen.findByText('Annual Fire Training');
    const registry = screen.getByRole('heading', { name: 'Import from Registry' });
    const search = screen.getByRole('search', { name: 'Search and filter requirements' });
    expect(search.compareDocumentPosition(requirement) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(requirement.compareDocumentPosition(registry) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('handles empty requirements list', async () => {
    mockGetRequirements.mockResolvedValue([]);
    const { container } = renderWithRouter(<TrainingRequirementsPage />);
    expect(container).toBeInTheDocument();
  });

  it('handles API errors gracefully', async () => {
    mockGetRequirements.mockRejectedValue(new Error('Network error'));
    renderWithRouter(<TrainingRequirementsPage />);
    await waitFor(() => {
      expect(mockGetRequirements).toHaveBeenCalledWith({ active_only: false });
    });
    expect(document.body).toBeInTheDocument();
  });

  it('opens the create form pre-filled when a template is selected instead of saving immediately', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    await user.click(screen.getByRole('button', { name: /NREMT EMT Recertification/i }));

    expect(mockCreateRequirement).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('NREMT EMT Recertification');
    expect(within(dialog).getByLabelText(/Required Hours/)).toHaveValue(40);
  });

  it.each([
    'HIPAA Privacy & Security Awareness',
    'Bloodborne Pathogens Annual Refresher',
    'Hazmat Operations Refresher',
  ])('seeds the single-topic %s template as a Courses requirement', async (templateName) => {
    // As an hours requirement scoped only by training type, any hour of that
    // type satisfied it — two CAPCE medical courses met the HIPAA refresher.
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    await user.click(screen.getByRole('button', { name: new RegExp(templateName, 'i') }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Requirement Type/)).toHaveValue('courses');
    await user.click(within(dialog).getByRole('button', { name: 'Create Requirement' }));

    expect(mockCreateRequirement).not.toHaveBeenCalled();
    // Said in the form, on the picker and in its summary, not in a toast.
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Courses: Select at least one course from the library for a courses requirement.'
    );
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it('shows the warning the backend reports for a requirement any hour can satisfy', async () => {
    const warning =
      'Any training hour of the selected type counts toward this requirement, not only HIPAA training. Edit it into a Courses requirement linked to your HIPAA course.';
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-hipaa',
        name: 'HIPAA Privacy & Security Awareness',
        requirement_type: 'hours',
        source: 'national',
        registry_name: 'HIPAA',
        registry_code: '45 CFR 164.530(b)',
        training_type: 'continuing_education',
        required_hours: 1,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        due_date_type: 'calendar_period',
        config_warning: warning,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByText(warning)).toBeInTheDocument();
  });

  it('labels a one-time requirement as One Time instead of showing a recurring cycle', async () => {
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-2',
        name: 'New Member Orientation Checklist',
        requirement_type: 'checklist',
        source: 'department',
        checklist_items: ['Station tour'],
        frequency: 'one_time',
        applies_to_all: false,
        required_membership_types: ['probationary'],
        active: true,
        // Persisted by older saves; must not resurface as an annual cycle
        due_date_type: 'calendar_period',
        period_start_month: 1,
        period_start_day: 1,
        year: 2026,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByText('One Time')).toBeInTheDocument();
    expect(screen.queryByText('Calendar Period')).not.toBeInTheDocument();
    expect(screen.getByText('One time — never resets')).toBeInTheDocument();
    expect(screen.queryByText('2026')).not.toBeInTheDocument();
  });

  it('words a two-year cycle the way the form offers it, not as the stored value', async () => {
    // The form's option reads "Every 2 Years"; the card printed "biannual",
    // which most readers take to mean twice a year.
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-cpr',
        name: 'CPR/BLS Certification',
        requirement_type: 'certification',
        source: 'department',
        frequency: 'biannual',
        applies_to_all: true,
        active: true,
        due_date_type: 'rolling',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByText('Every 2 years')).toBeInTheDocument();
    expect(screen.queryByText(/biannual/i)).not.toBeInTheDocument();
  });

  it('shows no hour count for a requirement that requires zero hours', async () => {
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-zero',
        name: 'Station Tour',
        requirement_type: 'checklist',
        source: 'department',
        checklist_items: ['Station tour'],
        required_hours: 0,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        due_date_type: 'calendar_period',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingRequirementsPage />);

    await screen.findByText('Station Tour');
    // `0 && <x/>` renders the 0 itself, as a bare text node.
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByText(/0 hours/)).not.toBeInTheDocument();
  });

  it('badges a one-time template as One Time, not as a calendar period', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    const nims = screen.getByRole('button', { name: /NIMS\/ICS Initial Certification/i });
    expect(within(nims).getByText('One Time')).toBeInTheDocument();
    expect(within(nims).queryByText('Calendar Period')).not.toBeInTheDocument();

    const cpr = screen.getByRole('button', { name: /CPR\/BLS Certification/i });
    expect(within(cpr).getByText('Every 2 years')).toBeInTheDocument();
  });

  it('names each requirement action after its requirement', async () => {
    mockGetRequirements.mockResolvedValue([
      {
        id: 'req-3',
        name: 'Annual Hazmat Hours',
        requirement_type: 'hours',
        source: 'department',
        required_hours: 8,
        frequency: 'annual',
        applies_to_all: true,
        active: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]);
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByRole('button', { name: 'Edit Annual Hazmat Hours' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Annual Hazmat Hours' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deactivate Annual Hazmat Hours' })).toBeInTheDocument();
  });

  it('hides cycle and year controls when a one-time template is selected', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    await user.click(screen.getByRole('button', { name: /New Member Orientation Checklist/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Frequency')).toHaveValue('one_time');
    expect(within(dialog).queryByLabelText('Year')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Period Start Month/)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radiogroup', { name: /due date type/i })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/never reset/i)).toBeInTheDocument();
  });

  it('does not persist a year or calendar period for a one-time requirement', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    await user.click(screen.getByRole('button', { name: /New Member Orientation Checklist/i }));

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create Requirement' }));

    await waitFor(() => {
      expect(mockCreateRequirement).toHaveBeenCalledWith(expect.objectContaining({ frequency: 'one_time' }));
    });
    const payload = mockCreateRequirement.mock.calls[0]?.[0] as Record<string, unknown>;
    // An explicit null, not an omitted key: on create both store no year, but
    // on an edit only null clears one the requirement already carried.
    expect(payload.year).toBeNull();
    expect(payload.period_start_month).toBeUndefined();
    expect(payload.period_start_day).toBeUndefined();
    expect(payload.rolling_period_months).toBeUndefined();
  });

  it('still shows the cycle controls for a recurring requirement', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /use template/i }));
    await user.click(screen.getByRole('button', { name: /NFPA 1001 Firefighter Annual Training/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Frequency')).toHaveValue('annual');
    expect(within(dialog).getByLabelText('Year')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Period Start Month/)).toBeInTheDocument();
  });

  it('blocks saving a requirement that would apply to nobody', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Create Requirement' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Test Requirement');
    await user.type(within(dialog).getByLabelText(/Required Hours/), '10');
    await user.click(within(dialog).getByLabelText(/applies to all members/i));
    await user.click(within(dialog).getByRole('button', { name: 'Create Requirement' }));

    expect(mockCreateRequirement).not.toHaveBeenCalled();
    const appliesToAll = within(dialog).getByLabelText(/applies to all members/i);
    expect(appliesToAll).toHaveAttribute('aria-invalid', 'true');
    expect(appliesToAll).toHaveAccessibleDescription(
      'Select at least one member category, or check "Applies to all members".'
    );
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });
});

describe('TrainingRequirementsPage when the list cannot be loaded', () => {
  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetRequirements.mockRejectedValue(new Error('Network error'));
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
  });

  it('says so with a retry instead of offering to create the first requirement', async () => {
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Network error');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByText('No Requirements Found')).not.toBeInTheDocument();
  });
});

describe('TrainingRequirementsPage duplicate of a session-attendance requirement', () => {
  const source = {
    id: 'req-att',
    name: 'Drill Attendance',
    requirement_type: 'session_attendance',
    source: 'department',
    required_attendance_pct: 75,
    allows_chief_override: true,
    frequency: 'annual',
    applies_to_all: true,
    active: true,
    due_date_type: 'calendar_period',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetRequirements.mockResolvedValue([source]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockCreateRequirement.mockReset();
    mockCreateRequirement.mockResolvedValue({ ...source, id: 'req-att-copy', name: 'Drill Attendance (Copy)' });
  });

  it('names the type on its badge and shows the share to attend', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByText('Session Attendance')).toBeInTheDocument();
    expect(screen.queryByText('session_attendance')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expand details' }));
    expect(screen.getByText('Sessions to Attend:')).toBeInTheDocument();
    expect(screen.getByText('75% of linked sessions')).toBeInTheDocument();
  });

  it('carries the attendance percentage and the chief override onto the copy', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Duplicate requirement' }));

    await waitFor(() => expect(mockCreateRequirement).toHaveBeenCalledTimes(1));
    expect(mockCreateRequirement).toHaveBeenCalledWith(
      expect.objectContaining({ required_attendance_pct: 75, allows_chief_override: true })
    );
  });
});

describe('TrainingRequirementsPage duplicate', () => {
  // The create endpoint defaults allows_external_credit to false, shift_credited
  // to the type's choice and recency_days to "no window", so a copy that omits
  // them is a different requirement wearing the original's name.
  const source = {
    id: 'req-src',
    name: 'Driver Recency',
    requirement_type: 'hours',
    source: 'department',
    training_type: 'continuing_education',
    required_hours: 12,
    frequency: 'annual',
    applies_to_all: true,
    active: true,
    due_date_type: 'calendar_period',
    allows_external_credit: true,
    shift_credited: true,
    recency_days: 90,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetRequirements.mockResolvedValue([source]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockCreateRequirement.mockReset();
    mockCreateRequirement.mockResolvedValue({ ...source, id: 'req-copy', name: 'Driver Recency (Copy)' });
  });

  it('carries external credit, shift credit and the recency window onto the copy', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Duplicate requirement' }));

    await waitFor(() => expect(mockCreateRequirement).toHaveBeenCalledTimes(1));
    expect(mockCreateRequirement).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Driver Recency (Copy)',
        allows_external_credit: true,
        shift_credited: true,
        recency_days: 90,
      })
    );
  });
});

describe('TrainingRequirementsPage duplicate of a requirement that escalates', () => {
  // App review B18 pass 9 (TR2-52): the chief's escalation limit was left off
  // the copy, so the copy never reached the chief's monthly email.
  const source = {
    id: 'req-esc',
    name: 'Annual SCBA Fit Test',
    requirement_type: 'hours',
    source: 'department',
    training_type: 'continuing_education',
    required_hours: 2,
    frequency: 'annual',
    applies_to_all: true,
    active: true,
    due_date_type: 'calendar_period',
    escalate_after_days: 30,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetRequirements.mockResolvedValue([source]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockCreateRequirement.mockReset();
    mockCreateRequirement.mockResolvedValue({ ...source, id: 'req-esc-copy', name: 'Annual SCBA Fit Test (Copy)' });
  });

  it('carries the escalation limit onto the copy', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Duplicate requirement' }));

    await waitFor(() => expect(mockCreateRequirement).toHaveBeenCalledTimes(1));
    expect(mockCreateRequirement).toHaveBeenCalledWith(expect.objectContaining({ escalate_after_days: 30 }));
  });
});

describe('TrainingRequirementsPage delete', () => {
  // The dialog asks the backend what uses the requirement first. Nothing:
  // a plain delete. Something: deactivate (recommended) or, for a department
  // clearing out what it set up, a permanent delete behind a typed name.
  const requirement = {
    id: 'req-del',
    name: 'Annual SCBA',
    requirement_type: 'hours',
    source: 'department',
    training_type: 'certification',
    required_hours: 4,
    frequency: 'annual',
    applies_to_all: true,
    active: true,
    due_date_type: 'calendar_period',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const inUse = {
    requirement_id: 'req-del',
    name: 'Annual SCBA',
    active: true,
    total: 4,
    references: [
      { kind: 'requirement_progress', label: 'Member pipeline progress records', count: 3, on_delete: 'removed' },
      { kind: 'compliance_profiles', label: 'Compliance profiles', count: 1, on_delete: 'unlinked' },
    ],
  };
  const unused = { requirement_id: 'req-del', name: 'Annual SCBA', active: true, total: 0, references: [] };

  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetRequirements.mockResolvedValue([requirement]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockDeleteRequirement.mockReset();
    mockDeleteRequirement.mockResolvedValue(undefined);
    mockUpdateRequirement.mockReset();
    mockUpdateRequirement.mockResolvedValue({ ...requirement, active: false });
    mockGetDeletionImpact.mockReset();
    mockGetDeletionImpact.mockResolvedValue(inUse);
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<TrainingRequirementsPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete Annual SCBA' }));
    return screen.findByRole('dialog', { name: 'Delete requirement' });
  };

  it('deletes an unused requirement after one confirmation', async () => {
    mockGetDeletionImpact.mockResolvedValue(unused);
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    expect(await within(dialog).findByText(/Nothing uses .Annual SCBA., so it will be deleted/)).toBeInTheDocument();
    mockGetRequirements.mockResolvedValue([]);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Requirement deleted'));
    expect(mockGetDeletionImpact).toHaveBeenCalledWith('req-del');
    expect(mockDeleteRequirement).toHaveBeenCalledWith('req-del', undefined);
  });

  it('reports a deactivation when something started using it after the check', async () => {
    mockGetDeletionImpact.mockResolvedValue(unused);
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    mockGetRequirements.mockResolvedValue([{ ...requirement, active: false }]);
    await user.click(await within(dialog).findByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        '"Annual SCBA" is still in use, so it was deactivated instead of deleted'
      )
    );
  });

  it('lists what uses an in-use requirement, and Keep it changes nothing', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    const uses = await within(dialog).findByRole('list', { name: 'Records that use this requirement' });
    expect(uses).toHaveTextContent('Member pipeline progress records3');
    expect(uses).toHaveTextContent('Compliance profiles1');
    expect(within(dialog).getByRole('tab', { name: 'Deactivate (recommended)' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockDeleteRequirement).not.toHaveBeenCalled();
    expect(mockUpdateRequirement).not.toHaveBeenCalled();
  });

  it('deactivates an in-use requirement and hides it from the list', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    await user.click(await within(dialog).findByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('"Annual SCBA" was deactivated'));
    expect(mockUpdateRequirement).toHaveBeenCalledWith('req-del', { active: false });
    expect(mockDeleteRequirement).not.toHaveBeenCalled();
    expect(screen.queryByText('Annual SCBA')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Show inactive (1)' })).not.toBeChecked();
  });

  it('permanently deletes only once the name is typed, after saying what goes', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    await user.click(await within(dialog).findByRole('tab', { name: 'Permanently delete' }));
    expect(dialog).toHaveTextContent('This is permanent and cannot be undone.');
    expect(dialog).toHaveTextContent('If members have been graded against it, deactivate it instead');
    expect(within(dialog).getByRole('list', { name: 'Deleted with it' })).toHaveTextContent(
      'Member pipeline progress records3'
    );
    expect(within(dialog).getByRole('list', { name: 'Kept, without this requirement' })).toHaveTextContent(
      'Compliance profiles1'
    );

    const confirmButton = within(dialog).getByRole('button', { name: 'Permanently delete' });
    expect(confirmButton).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/to confirm/), 'Annual SCB');
    expect(confirmButton).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/to confirm/), 'A');
    expect(confirmButton).toBeEnabled();

    mockGetRequirements.mockResolvedValue([]);
    await user.click(confirmButton);

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('"Annual SCBA" was permanently deleted'));
    expect(mockDeleteRequirement).toHaveBeenCalledWith('req-del', { permanent: true });
  });

  it('keeps the dialog open and reports a failed permanent delete', async () => {
    mockDeleteRequirement.mockRejectedValue(new Error('Server unavailable'));
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    await user.click(await within(dialog).findByRole('tab', { name: 'Permanently delete' }));
    await user.type(within(dialog).getByLabelText(/to confirm/), 'Annual SCBA');
    await user.click(within(dialog).getByRole('button', { name: 'Permanently delete' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Server unavailable'));
    expect(screen.getByRole('dialog', { name: 'Delete requirement' })).toBeInTheDocument();
  });

  it('opens an already-inactive requirement on the permanent delete', async () => {
    mockGetRequirements.mockResolvedValue([{ ...requirement, active: false }]);
    mockGetDeletionImpact.mockResolvedValue({ ...inUse, active: false });
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('checkbox', { name: 'Show inactive (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Delete Annual SCBA' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete requirement' });

    expect(await within(dialog).findByRole('tab', { name: 'Permanently delete' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });
});

describe('TrainingRequirementsPage inactive filter', () => {
  const base = {
    requirement_type: 'hours',
    source: 'department',
    required_hours: 4,
    frequency: 'annual',
    applies_to_all: true,
    due_date_type: 'calendar_period',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
  });

  it('hides inactive requirements until Show inactive is checked', async () => {
    mockGetRequirements.mockResolvedValue([
      { ...base, id: 'a', name: 'Live Requirement', active: true },
      { ...base, id: 'b', name: 'Retired Requirement', active: false },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    expect(await screen.findByText('Live Requirement')).toBeInTheDocument();
    expect(screen.queryByText('Retired Requirement')).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Show inactive (1)' }));
    expect(screen.getByText('Retired Requirement')).toBeInTheDocument();
  });

  it('says requirements are hidden rather than that there are none', async () => {
    mockGetRequirements.mockResolvedValue([{ ...base, id: 'b', name: 'Retired Requirement', active: false }]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    expect(
      await screen.findByText('1 inactive requirement is hidden. Select Show inactive to see it.')
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show inactive' }));
    expect(screen.getByText('Retired Requirement')).toBeInTheDocument();
  });
});

describe('TrainingRequirementsPage session-attendance overlap warning', () => {
  const attendance = (id: string, name: string, types: string[]) => ({
    id,
    name,
    requirement_type: 'session_attendance',
    source: 'department',
    training_type: 'continuing_education',
    required_attendance_pct: 60,
    frequency: 'annual',
    applies_to_all: false,
    required_membership_types: types,
    active: true,
    due_date_type: 'calendar_period',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const saveForEveryone = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Edit Drill Attendance' }));
    await user.click(await screen.findByRole('button', { name: 'Update Requirement' }));
    await user.click(await screen.findByRole('button', { name: 'Save for everyone' }));
  };

  beforeEach(() => {
    vi.mocked(toast).mockReset();
    vi.mocked(toast.success).mockReset();
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockUpdateRequirement.mockReset();
    mockGetRequirements.mockReset();
  });

  it('warns, after saving, that two requirements grade the same membership type', async () => {
    const drills = attendance('req-a', 'Drill Attendance', ['active']);
    mockGetRequirements.mockResolvedValue([drills, attendance('req-b', 'Company Drills', ['active', 'probationary'])]);
    mockUpdateRequirement.mockResolvedValue(drills);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);
    await saveForEveryone(user);

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        expect.stringContaining('"Drill Attendance" and "Company Drills"'),
        expect.objectContaining({ icon: '⚠️' })
      )
    );
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Requirement updated');
  });

  it('says nothing when the membership types do not overlap', async () => {
    const drills = attendance('req-a', 'Drill Attendance', ['active']);
    mockGetRequirements.mockResolvedValue([drills, attendance('req-b', 'Probie Drills', ['probationary'])]);
    mockUpdateRequirement.mockResolvedValue(drills);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);
    await saveForEveryone(user);

    await waitFor(() => expect(vi.mocked(toast.success)).toHaveBeenCalledWith('Requirement updated'));
    expect(vi.mocked(toast)).not.toHaveBeenCalled();
  });
});
