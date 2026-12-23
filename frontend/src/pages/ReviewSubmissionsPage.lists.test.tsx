/** Line-by-line review, 2026-12-23: the queue's lists, deadline and settings labels. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getPendingSubmissions = vi.fn();
const getAllSubmissions = vi.fn();
const getRecords = vi.fn();
const updateRecord = vi.fn();
const reviewSubmission = vi.fn();
const getUserEnrollments = vi.fn();
const getPrograms = vi.fn();
const getEnrollmentProgress = vi.fn();

vi.mock('../services/api', () => ({
  trainingSubmissionService: {
    getConfig: () => Promise.resolve({ require_approval: true, approval_deadline_days: 14, field_config: {} }),
    updateConfig: vi.fn(),
    getPendingCount: () => Promise.resolve({ pending_count: 1 }),
    getPendingSubmissions: (...args: unknown[]) => getPendingSubmissions(...args) as unknown,
    getAllSubmissions: (...args: unknown[]) => getAllSubmissions(...args) as unknown,
    getAttachmentDownloadUrl: () => '',
    approveCrewBatch: vi.fn(),
    reviewSubmission: (...args: unknown[]) => reviewSubmission(...args) as unknown,
  },
  trainingService: {
    getRecords: (...args: unknown[]) => getRecords(...args) as unknown,
    updateRecord: (...args: unknown[]) => updateRecord(...args) as unknown,
  },
  trainingProgramService: {
    getUserEnrollments: (...args: unknown[]) => getUserEnrollments(...args) as unknown,
    getPrograms: (...args: unknown[]) => getPrograms(...args) as unknown,
    getEnrollmentProgress: (...args: unknown[]) => getEnrollmentProgress(...args) as unknown,
    applyTrainingRecord: vi.fn(),
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import ReviewSubmissionsPage from './ReviewSubmissionsPage';

const submission = (overrides: Record<string, unknown> = {}) => ({
  id: 'sub-1',
  organization_id: 'org-1',
  submitted_by: 'user-1',
  submitter_name: 'Jordan Avery',
  course_name: 'EMT Recertification',
  training_type: 'certification',
  completion_date: '2026-09-27',
  expiration_date: '2028-09-27',
  certification_number: 'EMT-12345',
  issuing_agency: 'NREMT',
  instructor: 'Capt. Reyes',
  hours_completed: 24,
  status: 'pending_review',
  submitted_at: '2026-09-29T03:50:00Z',
  updated_at: '2026-09-29T03:50:00Z',
  ...overrides,
});

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

beforeEach(() => {
  getPendingSubmissions.mockReset();
  getPendingSubmissions.mockResolvedValue([]);
  getAllSubmissions.mockReset();
  getAllSubmissions.mockResolvedValue([]);
});

describe('ReviewSubmissionsPage — the approval deadline', () => {
  it('flags an entry that has waited past the days the department set', async () => {
    getPendingSubmissions.mockResolvedValue([
      submission({ id: 'late', course_name: 'Late class', submitted_at: daysAgo(16) }),
      submission({ id: 'new', course_name: 'New class', submitted_at: daysAgo(3) }),
    ]);
    renderWithRouter(<ReviewSubmissionsPage />);

    expect(await screen.findByText('Late class')).toBeInTheDocument();
    expect(await screen.findAllByText('Overdue')).toHaveLength(1);
  });
});

describe('ReviewSubmissionsPage — All Submissions', () => {
  it('can show the entries past the first page', async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        submission({ id: `s-${from + i}`, course_name: `Class ${from + i}`, status: 'rejected' })
      );
    getAllSubmissions.mockImplementation((params: { offset?: number }) =>
      Promise.resolve(params.offset ? page(100, 3) : page(0, 100))
    );
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: /All Submissions/ }));

    // By text: working out a role and name for every control on a hundred cards
    // takes seconds, and passed the time limit on a busy CI machine.
    await user.click(await screen.findByText('Show older submissions'));

    expect(await screen.findByText('Class 102')).toBeInTheDocument();
    expect(screen.getByText('Class 0')).toBeInTheDocument();
    expect(screen.queryByText('Show older submissions')).not.toBeInTheDocument();
  });
});

describe('ReviewSubmissionsPage — settings', () => {
  it('describes each rule as it works', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ReviewSubmissionsPage />);
    await user.click(await screen.findByRole('button', { name: /^Settings/ }));

    // The limit itself is let through, and a plain approval sends nothing.
    expect(await screen.findByLabelText('Auto-approve up to (hours)')).toBeInTheDocument();
    expect(screen.getByText(/Certifications and entries with a category always need an officer/)).toBeInTheDocument();
    expect(
      screen.getByLabelText('Notify member when their submission is changed, sent back or not approved')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Max hours per submission')).toHaveAttribute('placeholder', '24');
  });
});
