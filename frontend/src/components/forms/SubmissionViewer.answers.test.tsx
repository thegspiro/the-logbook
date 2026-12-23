/**
 * An answer reads the way the question asked it: the choice's label rather
 * than its stored value, a member's name rather than their id, a time on the
 * 12-hour clock.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { FormField, FormSubmission } from '../../services/api';

const mockGetForm = vi.fn();
const mockGetSubmissions = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...args: unknown[]) => mockGetForm(...args) as unknown,
    getSubmissions: (...args: unknown[]) => mockGetSubmissions(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import SubmissionViewer from './SubmissionViewer';

const field = (id: string, label: string, field_type: string, extra: Partial<FormField> = {}): FormField => ({
  id,
  form_id: 'form-1',
  label,
  field_type,
  required: false,
  sort_order: 0,
  width: 'full',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  ...extra,
});

const MEMBER = '0b8f1c5e-2222-4c4c-9d9d-1234567890ab';

const submission: FormSubmission = {
  id: 'sub-1',
  organization_id: 'org-1',
  form_id: 'form-1',
  submitted_at: '2026-09-01T12:00:00Z',
  submitter_name: 'Pat Rivera',
  data: { status: 'full_time', days: 'mon,tue', buddy: MEMBER, at: '14:30', gone: 'full_time' },
  member_names: { [MEMBER]: 'Sam Okafor' },
  is_public_submission: false,
  integration_processed: false,
  created_at: '2026-09-01T12:00:00Z',
};

describe('SubmissionViewer answers', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockGetSubmissions.mockReset();
    mockGetForm.mockResolvedValue({
      fields: [
        field('status', 'Employment', 'radio', { options: [{ value: 'full_time', label: 'Full Time' }] }),
        field('days', 'Days', 'checkbox', {
          options: [
            { value: 'mon', label: 'Monday' },
            { value: 'tue', label: 'Tuesday' },
          ],
        }),
        field('buddy', 'Buddy', 'member_lookup'),
        field('at', 'Arrived', 'time'),
      ],
    });
    mockGetSubmissions.mockResolvedValue({ submissions: [submission], total: 1, skip: 0, limit: 20 });
  });

  it('shows labels, names and times rather than what is stored', async () => {
    renderWithRouter(<SubmissionViewer formId="form-1" />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));

    expect(screen.getByText('Full Time')).toBeInTheDocument();
    expect(screen.getByText('Monday, Tuesday')).toBeInTheDocument();
    expect(screen.getByText('Sam Okafor')).toBeInTheDocument();
    expect(screen.getByText('2:30 PM')).toBeInTheDocument();
    // The question was deleted, so there is no label left to show.
    expect(screen.getByText('full_time')).toBeInTheDocument();
  });
});
