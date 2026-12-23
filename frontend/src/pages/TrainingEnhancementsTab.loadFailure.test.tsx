/**
 * App review B18 pass 8: Training Enhancements' lists showed a failed load as
 * an empty department ("No recertification pathways configured yet."), which
 * invites an officer to re-create what already exists.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getPathways = vi.fn();
const getMyRenewalTasks = vi.fn();
const getMatrices = vi.fn();
const getDepartmentCompetencies = vi.fn();
const getQualifications = vi.fn();
const getEvaluations = vi.fn();
const getExercises = vi.fn();

vi.mock('../services/trainingServices', () => ({
  recertificationService: {
    getPathways: (...args: unknown[]) => getPathways(...args) as unknown,
    getMyRenewalTasks: (...args: unknown[]) => getMyRenewalTasks(...args) as unknown,
  },
  competencyService: {
    getMatrices: (...args: unknown[]) => getMatrices(...args) as unknown,
    getDepartmentCompetencies: (...args: unknown[]) => getDepartmentCompetencies(...args) as unknown,
  },
  instructorService: {
    getQualifications: (...args: unknown[]) => getQualifications(...args) as unknown,
  },
  effectivenessService: {
    getEvaluations: (...args: unknown[]) => getEvaluations(...args) as unknown,
  },
  multiAgencyService: {
    getExercises: (...args: unknown[]) => getExercises(...args) as unknown,
  },
  reportExportService: {},
}));

vi.mock('../services/api', () => ({
  userService: { getUsers: () => Promise.resolve([]) },
  trainingService: { getCourses: () => Promise.resolve([]) },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import TrainingEnhancementsTab from './TrainingEnhancementsTab';

const failure = () => Promise.reject(new Error('Server error'));

describe('TrainingEnhancementsTab — a failed load', () => {
  beforeEach(() => {
    for (const mock of [getPathways, getMyRenewalTasks, getMatrices, getQualifications, getEvaluations, getExercises]) {
      mock.mockReset();
      mock.mockImplementation(failure);
    }
    getDepartmentCompetencies.mockReset();
    getDepartmentCompetencies.mockResolvedValue({ members: [], skills: [], competencies: [] });
  });

  it.each([
    ['recertification', 'No recertification pathways configured yet.'],
    ['competency', 'No competency matrices configured.'],
    ['instructors', 'No instructor qualifications'],
    ['multi-agency', 'No multi-agency exercises recorded.'],
  ])('says the %s list could not be loaded instead of that it is empty', async (tab, emptyText) => {
    renderWithRouter(<TrainingEnhancementsTab activeTab={tab} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    expect(screen.queryByText(new RegExp(emptyText))).not.toBeInTheDocument();
  });

  it('says the evaluations could not be loaded', async () => {
    renderWithRouter(<TrainingEnhancementsTab activeTab="effectiveness" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });

  it('loads the list again on Try again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="multi-agency" />);
    await screen.findByRole('alert');

    getExercises.mockReset();
    getExercises.mockResolvedValue([]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No multi-agency exercises recorded.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says the readiness heat-map could not be loaded', async () => {
    getMatrices.mockReset();
    getMatrices.mockResolvedValue([]);
    getDepartmentCompetencies.mockReset();
    getDepartmentCompetencies.mockImplementation(failure);
    renderWithRouter(<TrainingEnhancementsTab activeTab="competency" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/readiness could not be loaded/i);
  });
});
