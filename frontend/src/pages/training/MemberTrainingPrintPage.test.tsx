import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { ComplianceSummary, TrainingRecord } from '../../types/training';

const mockGetRecords = vi.fn();
const mockGetUserStats = vi.fn();
const mockGetCompliance = vi.fn();
const mockGetUserEnrollments = vi.fn();
const mockGetMyEnrollments = vi.fn();

vi.mock('../../services/api', () => ({
  trainingService: {
    getRecords: (...args: unknown[]) => mockGetRecords(...args) as unknown,
    getUserStats: (...args: unknown[]) => mockGetUserStats(...args) as unknown,
    getComplianceSummary: (...args: unknown[]) => mockGetCompliance(...args) as unknown,
  },
  trainingProgramService: {
    getUserEnrollments: (...args: unknown[]) => mockGetUserEnrollments(...args) as unknown,
    getMyEnrollments: (...args: unknown[]) => mockGetMyEnrollments(...args) as unknown,
  },
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: 'officer-1' } }),
}));

vi.mock('../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

import MemberTrainingPrintPage from './MemberTrainingPrintPage';

const record = (overrides: Partial<TrainingRecord>): TrainingRecord => ({
  id: 'r-1',
  organization_id: 'org-1',
  user_id: 'member-1',
  course_name: 'Pump Operations',
  training_type: 'continuing_education',
  completion_date: '2024-03-01',
  hours_completed: 2,
  status: 'completed',
  created_at: '2024-03-01T00:00:00Z',
  updated_at: '2024-03-01T00:00:00Z',
  ...overrides,
});

const compliance = (overrides: Partial<ComplianceSummary>): ComplianceSummary => ({
  user_id: 'member-1',
  requirements_met: 1,
  requirements_total: 2,
  certs_expiring_soon: 0,
  expiring_certificate_ids: [],
  certs_expired: 0,
  compliance_status: 'yellow',
  compliance_label: 'At Risk',
  hours_this_year: 2,
  active_certifications: 0,
  is_exempt: false,
  ...overrides,
});

const enrollment = { id: 'e-1', status: 'on_hold', progress_percentage: 40, program: { name: 'Recruit School' } };

describe('MemberTrainingPrintPage', () => {
  beforeEach(() => {
    mockGetRecords.mockReset();
    mockGetRecords.mockResolvedValue([record({})]);
    mockGetUserStats.mockReset();
    mockGetUserStats.mockResolvedValue({
      total_hours: 2,
      hours_this_year: 0,
      active_certifications: 0,
      completed_courses: 1,
    });
    mockGetCompliance.mockReset();
    mockGetCompliance.mockResolvedValue(compliance({}));
    mockGetUserEnrollments.mockReset();
    mockGetUserEnrollments.mockResolvedValue([]);
    mockGetMyEnrollments.mockReset();
    mockGetMyEnrollments.mockResolvedValue([]);
    vi.mocked(window.print).mockClear();
    window.history.pushState({}, '', '/training/print/member?id=member-1&name=Pat');
  });

  it('prints where each course came from', async () => {
    mockGetRecords.mockResolvedValue([
      record({ id: 'a', course_name: 'Synced class', source: 'provider', source_label: 'Target Solutions' }),
      record({
        id: 'b',
        course_name: 'Imported class',
        completion_date: '2024-02-01',
        source: 'imported',
        source_label: 'Imported',
      }),
    ]);
    renderWithRouter(<MemberTrainingPrintPage />);

    const table = await screen.findByRole('table', { name: 'Complete course history' });
    expect(within(table).getByRole('columnheader', { name: 'Source' })).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /Synced class/ })).getByText('Target Solutions')
    ).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /Imported class/ })).getByText('Imported')
    ).toBeInTheDocument();
  });

  // Each load used to be swallowed, so a server error printed a training
  // record with nothing on it.
  it.each([
    ['records', mockGetRecords],
    ['totals', mockGetUserStats],
    ['compliance', mockGetCompliance],
    ['programs', mockGetUserEnrollments],
  ])('says the record could not be loaded, and does not print, when the %s fail', async (_part, mock) => {
    mock.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<MemberTrainingPrintPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('heading', { name: 'Training Record' })).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(window.print).not.toHaveBeenCalled();
  });

  it('loads again from the failure notice', async () => {
    mockGetRecords.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<MemberTrainingPrintPage />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Training Record' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says so on the page when the reader may not see program enrollments', async () => {
    mockGetUserEnrollments.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { isAxiosError: true, response: { status: 403, data: {} } })
    );
    renderWithRouter(<MemberTrainingPrintPage />);

    expect(await screen.findByText(/Program enrollments are left out/)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Complete course history' })).toBeInTheDocument();
  });

  it("reads a member's own programs from their own list", async () => {
    window.history.pushState({}, '', '/training/print/member?id=officer-1&name=Pat');
    mockGetMyEnrollments.mockResolvedValue([enrollment]);
    renderWithRouter(<MemberTrainingPrintPage />);

    expect(await screen.findByText('Recruit School')).toBeInTheDocument();
    expect(mockGetUserEnrollments).not.toHaveBeenCalled();
  });

  it('prints a voided record as voided, with no hours', async () => {
    mockGetRecords.mockResolvedValue([
      record({
        course_name: 'Voided class',
        status: 'cancelled',
        voided_at: '2024-04-01T00:00:00Z',
        hours_completed: 6,
      }),
    ]);
    renderWithRouter(<MemberTrainingPrintPage />);

    const row = await screen.findByRole('row', { name: /Voided class/ });
    expect(within(row).getByText('Voided')).toBeInTheDocument();
    expect(within(row).queryByText('6')).not.toBeInTheDocument();
  });

  it('prints the words for a program status and a training type, not their codes', async () => {
    mockGetUserEnrollments.mockResolvedValue([enrollment]);
    renderWithRouter(<MemberTrainingPrintPage />);

    expect(await screen.findByText('On hold')).toBeInTheDocument();
    expect(screen.getByText('Continuing Education')).toBeInTheDocument();
  });

  it('does not print 0 / 0 for a member no requirement applies to', async () => {
    mockGetCompliance.mockResolvedValue(
      compliance({ requirements_met: 0, requirements_total: 0, compliance_status: 'not_applicable' })
    );
    renderWithRouter(<MemberTrainingPrintPage />);

    expect(await screen.findByText('None apply')).toBeInTheDocument();
    expect(screen.queryByText('0 / 0')).not.toBeInTheDocument();
  });

  it('prints once everything has loaded', async () => {
    renderWithRouter(<MemberTrainingPrintPage />);
    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });
});
