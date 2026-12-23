/**
 * Training Enhancements: the words on its lists match the records, and no
 * dialog promises an edit that no screen offers (application review,
 * 2026-12-23).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';

const m = vi.hoisted(() => ({
  getPathways: vi.fn(),
  getMyRenewalTasks: vi.fn(),
  generateRenewalTasks: vi.fn(),
  getMatrices: vi.fn(),
  getQualifications: vi.fn(),
  createQualification: vi.fn(),
  getEvaluations: vi.fn(),
  getExercises: vi.fn(),
  exportReport: vi.fn(),
  getComplianceForecast: vi.fn(),
  getUsers: vi.fn(),
  getCourses: vi.fn(),
}));

vi.mock('../services/trainingServices', () => ({
  recertificationService: {
    getPathways: m.getPathways,
    getMyRenewalTasks: m.getMyRenewalTasks,
    generateRenewalTasks: m.generateRenewalTasks,
  },
  competencyService: { getMatrices: m.getMatrices },
  instructorService: { getQualifications: m.getQualifications, createQualification: m.createQualification },
  effectivenessService: { getEvaluations: m.getEvaluations },
  multiAgencyService: { getExercises: m.getExercises },
  reportExportService: { exportReport: m.exportReport, getComplianceForecast: m.getComplianceForecast },
}));
vi.mock('../services/api', () => ({
  userService: { getUsers: m.getUsers },
  trainingService: { getCourses: m.getCourses },
}));
vi.mock('../components/training/CompetencyHeatmap', () => ({ CompetencyHeatmap: () => null }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import TrainingEnhancementsTab from './TrainingEnhancementsTab';

const refused = (detail: string) => ({ response: { status: 400, data: { detail } }, isAxiosError: true });

describe('TrainingEnhancementsTab labels', () => {
  beforeEach(() => {
    for (const mock of Object.values(m)) {
      mock.mockReset();
      mock.mockResolvedValue([]);
    }
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('writes a pathway in words and a zero as a zero', async () => {
    m.getPathways.mockResolvedValue([
      {
        id: 'p1',
        name: 'NREMT',
        renewal_type: 'assessment',
        required_hours: 0,
        renewal_window_days: 1,
        grace_period_days: 1,
        active: true,
      },
    ]);
    renderWithRouter(<TrainingEnhancementsTab activeTab="recertification" />);

    expect(await screen.findByText('Type: Assessment')).toBeInTheDocument();
    expect(screen.getByText('Hours: 0')).toBeInTheDocument();
    expect(screen.getByText('Window: 1 day')).toBeInTheDocument();
    expect(screen.getByText('Grace: 1 day')).toBeInTheDocument();
  });

  it("says the renewal tasks are the officer's own, with a readable date", async () => {
    m.getMyRenewalTasks.mockResolvedValue([
      { id: 't1', pathway_name: 'NREMT', certification_expiration_date: '2027-03-31', progress_percentage: 40 },
    ]);
    renderWithRouter(<TrainingEnhancementsTab activeTab="recertification" />);

    expect(await screen.findByRole('heading', { name: 'My Renewal Tasks' })).toBeInTheDocument();
    expect(screen.getByText('Expires: Mar 31, 2027')).toBeInTheDocument();
  });

  it('counts one generated task as one, and gives the reason for a failure', async () => {
    m.generateRenewalTasks.mockResolvedValueOnce({ tasks_created: 1 });
    m.generateRenewalTasks.mockRejectedValueOnce(refused('A pathway names a removed course.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="recertification" />);

    await user.click(await screen.findByRole('button', { name: 'Generate Tasks' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Generated 1 renewal task'));
    await user.click(await screen.findByRole('button', { name: 'Generate Tasks' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A pathway names a removed course.'));
  });

  it('counts one skill as one and promises no later edit of a matrix', async () => {
    m.getMatrices.mockResolvedValue([{ id: 'x', name: 'FF1', position: 'Firefighter', skill_requirements: [{}] }]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="competency" />);

    expect(await screen.findByText('Skills: 1 requirement')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Matrix' }));
    expect(screen.queryByText(/can be added after/)).not.toBeInTheDocument();
  });

  it('records the course an instructor qualifies for', async () => {
    m.getUsers.mockResolvedValue([
      { id: 'u1', username: 'zwells', first_name: 'Zoe', last_name: 'Wells', status: 'active' },
    ]);
    m.getCourses.mockResolvedValue([{ id: 'c1', name: 'Pump Operations' }]);
    m.createQualification.mockResolvedValue({ id: 'q1' });
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="instructors" />);
    await user.click(await screen.findByRole('button', { name: 'Add Qualification' }));
    const dialog = screen.getByRole('dialog');

    await within(dialog).findByRole('option', { name: 'Pump Operations' });
    await within(dialog).findByRole('option', { name: 'Zoe Wells' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Member/ }), 'u1');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Qualifies For' }), 'c1');
    await user.click(within(dialog).getByRole('button', { name: 'Add Qualification' }));

    await waitFor(() =>
      expect(m.createQualification).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u1', course_id: 'c1' }))
    );
  });

  it('does not print a member id for an instructor with no name', async () => {
    m.getQualifications.mockResolvedValue([
      { id: 'q1', user_id: 'raw-user-id', qualification_type: 'lead_instructor' },
    ]);
    renderWithRouter(<TrainingEnhancementsTab activeTab="instructors" />);

    expect(await screen.findByText('Unknown member')).toBeInTheDocument();
    expect(screen.getByText('Lead Instructor')).toBeInTheDocument();
    expect(screen.queryByText('raw-user-id')).not.toBeInTheDocument();
  });

  it('says officers record effectiveness evaluations', async () => {
    renderWithRouter(<TrainingEnhancementsTab activeTab="effectiveness" />);

    expect(await screen.findByText(/Select Submit Evaluation to record one/)).toBeInTheDocument();
    expect(screen.queryByText(/Members can submit/)).not.toBeInTheDocument();
  });

  it('writes an exercise’s role and participants in words', async () => {
    m.getExercises.mockResolvedValue([
      {
        id: 'e1',
        exercise_name: 'MCI Drill',
        exercise_type: 'tabletop',
        exercise_date: '2026-05-01',
        total_participants: 1,
        participating_organizations: [{ name: 'County EMS', role: 'host' }],
      },
      {
        id: 'e2',
        exercise_name: 'Water Rescue',
        exercise_type: 'full_scale',
        exercise_date: '2026-06-01',
        total_participants: 0,
        participating_organizations: [],
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="multi-agency" />);

    expect(await screen.findByText('1 participant')).toBeInTheDocument();
    expect(screen.getByText('0 participants')).toBeInTheDocument();
    expect(screen.getByText('County EMS (Host)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Exercise' }));
    expect(screen.queryByText(/can be added after/)).not.toBeInTheDocument();
  });

  it('says when a forecast has nobody in it, and why one could not load', async () => {
    const none = { pct: null, standing: 'not_applicable' };
    m.getComplianceForecast.mockResolvedValueOnce({
      members: [],
      averages: { current: none, days_30: none, days_60: none, days_90: none },
    });
    m.getComplianceForecast.mockRejectedValueOnce(refused('Training is turned off.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="reports" />);

    await user.click(screen.getByRole('button', { name: 'Load Forecast' }));
    expect(await screen.findByText('No members to forecast.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load Forecast' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Training is turned off.'));
  });

  it('gives the reason a report could not be exported', async () => {
    m.exportReport.mockRejectedValue(refused('No training configuration.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingEnhancementsTab activeTab="reports" />);

    await user.click(screen.getByRole('button', { name: /Certification Report/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No training configuration.'));
  });
});
