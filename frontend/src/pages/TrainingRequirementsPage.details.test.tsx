/**
 * What the requirement card says about a requirement: its own words for the
 * stored codes, every setting that decides what counts, and why an action was
 * refused (application review, 2026-12-23).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import TrainingRequirementsPage from './TrainingRequirementsPage';

const mockGetRequirements = vi.fn();
const mockCreateRequirement = vi.fn();
const mockUpdateRequirement = vi.fn();
const mockGetCourses = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    getVisibleEventTypesWithCategories: () =>
      Promise.resolve({ membership_types: [{ value: 'ride_along', label: 'Ride-Along Member' }] }),
  },
  trainingService: {
    getRequirements: (...args: unknown[]) => mockGetRequirements(...args) as unknown,
    getCategories: () => Promise.resolve([]),
    createRequirement: (...args: unknown[]) => mockCreateRequirement(...args) as unknown,
    updateRequirement: (...args: unknown[]) => mockUpdateRequirement(...args) as unknown,
    getCourses: (...args: unknown[]) => mockGetCourses(...args) as unknown,
  },
  trainingProgramService: { getRegistries: () => Promise.resolve([]) },
}));

vi.mock('../modules/scheduling/services/shiftSettingsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../modules/scheduling/services/shiftSettingsApi')>()),
  ensureShiftSettingsLoaded: () => Promise.resolve(),
}));

vi.mock('../modules/scheduling/hooks/useCallTypeLabels', () => ({
  useOrgCallTypes: () => [],
  useCallTypeLabels: () => (value: string) => (value === 'structure_fire' ? 'Working Fire' : value),
}));

const apiError = (detail: string) =>
  Object.assign(new Error('Request failed with status code 400'), {
    isAxiosError: true,
    response: { status: 400, data: { detail } },
  });

const base = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Drill Hours',
  requirement_type: 'hours',
  source: 'department',
  training_type: 'continuing_education',
  required_hours: 1,
  frequency: 'annual',
  applies_to_all: true,
  active: true,
  due_date_type: 'calendar_period',
  period_start_month: 7,
  period_start_day: 1,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const expand = async (requirement: Record<string, unknown>) => {
  mockGetRequirements.mockResolvedValue([{ ...base, ...requirement }]);
  const user = userEvent.setup();
  renderWithRouter(<TrainingRequirementsPage />);
  await user.click(await screen.findByRole('button', { name: /^Expand details/ }));
  return user;
};

describe('TrainingRequirementsPage details', () => {
  beforeEach(() => {
    mockGetRequirements.mockReset();
    mockCreateRequirement.mockReset();
    mockUpdateRequirement.mockReset();
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue([]);
    vi.restoreAllMocks();
  });

  it('writes the training type and the period in words', async () => {
    await expand({ period_end_month: 6 });

    expect(screen.getByText('Continuing Education')).toBeInTheDocument();
    expect(screen.getByText('July 1')).toBeInTheDocument();
    expect(screen.getByText('Last day of June')).toBeInTheDocument();
    expect(screen.getAllByText('1 hour')).toHaveLength(2);
  });

  it('writes a single month and a single day in the singular', async () => {
    await expand({
      requirement_type: 'courses',
      due_date_type: 'rolling',
      rolling_period_months: 1,
      recency_days: 1,
      required_hours: null,
    });

    expect(screen.getByText('Every month')).toBeInTheDocument();
    expect(screen.getByText('1 month')).toBeInTheDocument();
    expect(screen.getByText('Completed within the last 1 day')).toBeInTheDocument();
  });

  it("uses the department's name for its own member category", async () => {
    await expand({ applies_to_all: false, required_membership_types: ['ride_along', 'life'] });

    expect(await screen.findAllByText('Ride-Along Member, Life')).toHaveLength(2);
  });

  it('labels evaluated shifts as evaluated', async () => {
    await expand({ requirement_type: 'evaluated_shifts', required_hours: null, required_shifts: 3 });

    expect(screen.getByText('Required Evaluated Shifts:')).toBeInTheDocument();
    expect(screen.queryByText('Required Shifts:')).not.toBeInTheDocument();
  });

  it('names the call types that count', async () => {
    await expand({
      requirement_type: 'calls',
      required_hours: null,
      required_calls: 5,
      required_call_types: ['structure_fire'],
    });

    expect(screen.getByText('Call Types That Count:')).toBeInTheDocument();
    expect(screen.getByText('Working Fire')).toBeInTheDocument();
  });

  it('shows the attempts allowed on a knowledge test', async () => {
    await expand({ requirement_type: 'knowledge_test', required_hours: null, passing_score: 80, max_attempts: 2 });

    expect(screen.getByText('Max Attempts:')).toBeInTheDocument();
  });

  it('shows when the chief is told and whether imported training counts', async () => {
    await expand({ escalate_after_days: 0, allows_external_credit: true });

    expect(screen.getByText('Tell the Chief:')).toBeInTheDocument();
    expect(screen.getByText('At the next month-end')).toBeInTheDocument();
    expect(screen.getByText('Imported Training:')).toBeInTheDocument();
    expect(screen.getByText('Counts toward this requirement')).toBeInTheDocument();
  });

  it('names the ranks and positions it applies to', async () => {
    await expand({
      applies_to_all: false,
      required_roles: ['deputy_chief'],
      required_positions: ['training_officer'],
    });

    expect(screen.getByText('Ranks:')).toBeInTheDocument();
    expect(screen.getByText('Deputy Chief')).toBeInTheDocument();
    expect(screen.getByText('Positions:')).toBeInTheDocument();
    expect(screen.getByText('Training Officer')).toBeInTheDocument();
  });

  it('does not print the id of a course that is no longer in the library', async () => {
    await expand({
      requirement_type: 'courses',
      required_hours: null,
      required_courses: ['b5b0c5d2-0000-4000-8000-000000000009', 'Old Course Name'],
    });

    expect(screen.getByText('A course no longer in the library, Old Course Name')).toBeInTheDocument();
  });

  it('offers to clear the source filter when that is what hides the list', async () => {
    mockGetRequirements.mockResolvedValue([base]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);
    await screen.findByText('Annual Drill Hours');

    await user.selectOptions(screen.getByLabelText('Filter by source'), 'state');

    expect(screen.getByText('Try adjusting your search or filters')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create First Requirement' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(screen.getByText('Annual Drill Hours')).toBeInTheDocument();
  });

  it("gives the server's reason when a copy or a status change is refused", async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('');
    mockGetRequirements.mockResolvedValue([base]);
    mockCreateRequirement.mockRejectedValue(apiError('The linked course is not in your library.'));
    mockUpdateRequirement.mockRejectedValue(apiError('Set the required hours first.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: 'Duplicate Annual Drill Hours' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith('The linked course is not in your library.'));
    await user.click(screen.getByRole('button', { name: 'Deactivate Annual Drill Hours' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Set the required hours first.'));
  });

  it('says who a copy of an earlier standard applies to', async () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue('');
    mockGetRequirements.mockResolvedValue([{ ...base, applies_to_joined_before: '2026-06-01' }]);
    mockCreateRequirement.mockResolvedValue({ ...base, id: 'req-2', name: 'Annual Drill Hours (Copy)' });
    const user = userEvent.setup();
    renderWithRouter(<TrainingRequirementsPage />);

    await user.click(await screen.findByRole('button', { name: /^Duplicate/ }));

    await waitFor(() =>
      expect(success).toHaveBeenCalledWith(
        'Requirement duplicated. The copy is not limited to members who joined before Jun 1, 2026.'
      )
    );
  });
});
