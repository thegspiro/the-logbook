/**
 * FORM2-3: a registration form refuses an event ahead of the member's training
 * phase, and an officer can register them anyway from the submission.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const mockGetSubmissions = vi.fn();
const mockReprocess = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: {
    getForm: () => Promise.resolve({ fields: [] }),
    getSubmissions: (...args: unknown[]) => mockGetSubmissions(...args) as unknown,
    reprocessSubmission: (...args: unknown[]) => mockReprocess(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import SubmissionViewer from './SubmissionViewer';

const submission = (result: Record<string, unknown>) => ({
  id: 'sub-1',
  organization_id: 'org-1',
  form_id: 'form-1',
  submitted_at: '2026-09-01T12:00:00Z',
  data: {},
  submitter_name: 'Pat Rivera',
  is_public_submission: false,
  integration_processed: true,
  integration_result: { event_registration: result },
  created_at: '2026-09-01T12:00:00Z',
});
const refused = { success: false, warning_type: 'phase_gate', error: 'This session is for phase 2.' };

const open = async (user: ReturnType<typeof userEvent.setup>, result: Record<string, unknown>, allowDelete = true) => {
  mockGetSubmissions.mockResolvedValue({ submissions: [submission(result)], total: 1, skip: 0, limit: 20 });
  renderWithRouter(<SubmissionViewer formId="form-1" allowDelete={allowDelete} />);
  await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));
};

describe('SubmissionViewer registration refused by a phase warning', () => {
  beforeEach(() => {
    mockGetSubmissions.mockReset();
    mockReprocess.mockReset();
  });

  it('registers the member anyway when the officer says so', async () => {
    const user = userEvent.setup();
    mockReprocess.mockResolvedValue(
      submission({ success: true, message: 'Member RSVP created via form registration' })
    );
    await open(user, refused);

    expect(screen.getByText('This session is for phase 2.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Register anyway' }));

    expect(mockReprocess).toHaveBeenCalledWith('form-1', 'sub-1', { overridePhaseGate: true });
    expect(await screen.findByText('Member RSVP created via form registration')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register anyway' })).not.toBeInTheDocument();
  });

  it('is not offered to a viewer', async () => {
    const user = userEvent.setup();
    await open(user, refused, false);
    expect(screen.queryByRole('button', { name: 'Register anyway' })).not.toBeInTheDocument();
  });

  it('is not offered for a refusal nobody can override', async () => {
    const user = userEvent.setup();
    await open(user, { success: false, error: 'RSVP deadline has passed' });
    expect(screen.queryByRole('button', { name: 'Register anyway' })).not.toBeInTheDocument();
  });
});
