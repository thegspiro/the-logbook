/**
 * App review B13 pass 9: a failed reprocess replaced the whole submissions
 * list with "Failed to reprocess integrations.", so the officer lost the rows
 * they were working through and had to reload to get them back.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { FormSubmission } from '../../services/api';

const mockGetForm = vi.fn();
const mockGetSubmissions = vi.fn();
const mockReprocessSubmission = vi.fn();

vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...args: unknown[]) => mockGetForm(...args) as unknown,
    getSubmissions: (...args: unknown[]) => mockGetSubmissions(...args) as unknown,
    reprocessSubmission: (...args: unknown[]) => mockReprocessSubmission(...args) as unknown,
  },
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import SubmissionViewer from './SubmissionViewer';

const submission: FormSubmission = {
  id: 'sub-1',
  organization_id: 'org-1',
  form_id: 'form-1',
  submitted_at: '2026-09-01T12:00:00Z',
  data: {},
  submitter_name: 'Pat Rivera',
  is_public_submission: false,
  integration_processed: false,
  created_at: '2026-09-01T12:00:00Z',
};

describe('SubmissionViewer reprocess', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockGetSubmissions.mockReset();
    mockReprocessSubmission.mockReset();
    mockGetForm.mockResolvedValue({ fields: [] });
    mockGetSubmissions.mockResolvedValue({ submissions: [submission], total: 1, skip: 0, limit: 20 });
    mockReprocessSubmission.mockRejectedValue(new Error('Network Error'));
  });

  it('keeps the list on screen and says the reprocess failed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" allowDelete />);

    await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));
    await user.click(screen.getByRole('button', { name: 'Reprocess integrations for this submission' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to reprocess integrations.');
    expect(screen.getByRole('button', { name: 'Submission by Pat Rivera' })).toBeInTheDocument();
    expect(mockReprocessSubmission).toHaveBeenCalledWith('form-1', 'sub-1');
  });

  it('clears the message once a later action succeeds', async () => {
    mockReprocessSubmission.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(submission);
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" allowDelete />);

    await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));
    const reprocess = screen.getByRole('button', { name: 'Reprocess integrations for this submission' });
    await user.click(reprocess);
    await screen.findByRole('alert');
    await user.click(reprocess);

    await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('says why the server refused', async () => {
    mockReprocessSubmission.mockRejectedValue({
      response: { status: 400, data: { detail: 'This submission already assigned its item.' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" allowDelete />);

    await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));
    await user.click(screen.getByRole('button', { name: 'Reprocess integrations for this submission' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This submission already assigned its item.');
  });

  it.each([
    [true, 'disabled'],
    [false, 'offered'],
  ])('with an assignment whose success is %s, the button is %s', async (success) => {
    mockGetSubmissions.mockResolvedValue({
      submissions: [
        { ...submission, integration_processed: true, integration_result: { equipment_assignment: { success } } },
      ],
      total: 1,
      skip: 0,
      limit: 20,
    });
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" allowDelete />);

    await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));

    const button = screen.getByRole('button', { name: 'Reprocess integrations for this submission' });
    expect(button.hasAttribute('disabled')).toBe(success);
  });
});
