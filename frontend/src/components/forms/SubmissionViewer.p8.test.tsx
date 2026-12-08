/**
 * App review B13 pass 8: the submissions view's CSV export and its Date &
 * Time answers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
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

// A department far from any zone a test machine is set to, so a value read as
// the browser's local time and converted to it lands on a different hour.
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'Pacific/Kiritimati' }));

const mockDownloadCsv = vi.fn();
vi.mock('../../utils/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/csv')>()),
  downloadCsv: (...args: unknown[]) => mockDownloadCsv(...args) as unknown,
}));

import SubmissionViewer from './SubmissionViewer';

const fields: FormField[] = [
  {
    id: 'f-when',
    form_id: 'form-1',
    label: 'Incident time',
    field_type: 'datetime',
    required: false,
    sort_order: 0,
    width: 'full',
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  },
];

const makeSubmission = (n: number): FormSubmission => ({
  id: `sub-${n}`,
  organization_id: 'org-1',
  form_id: 'form-1',
  submitted_at: '2025-09-01T12:00:00Z',
  data: { 'f-when': '2026-12-05T14:30' },
  submitter_name: `Member ${n}`,
  is_public_submission: false,
  integration_processed: false,
  created_at: '2025-09-01T12:00:00Z',
});

const all = Array.from({ length: 25 }, (_, i) => makeSubmission(i + 1));

describe('SubmissionViewer pass 8', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockGetSubmissions.mockReset();
    mockDownloadCsv.mockReset();
    mockGetForm.mockResolvedValue({ fields });
    mockGetSubmissions.mockImplementation((_formId: string, params: { skip: number; limit: number }) =>
      Promise.resolve({
        submissions: all.slice(params.skip, params.skip + params.limit),
        total: all.length,
        skip: params.skip,
        limit: params.limit,
      })
    );
  });

  it('exports every submission, not only the page on screen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" />);

    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() => expect(mockDownloadCsv).toHaveBeenCalledTimes(1));
    const csv = String(mockDownloadCsv.mock.calls[0]?.[0]);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(1 + all.length);
    expect(csv).toContain('Member 25');
  });

  it('writes the year of each submission into the export', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" />);

    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

    await waitFor(() => expect(mockDownloadCsv).toHaveBeenCalledTimes(1));
    const firstRow = String(mockDownloadCsv.mock.calls[0]?.[0]).split('\r\n')[1] ?? '';
    expect(firstRow).toContain('2025');
  });

  it('shows a Date & Time answer as the time that was submitted', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" />);

    await user.click(await screen.findByRole('button', { name: 'Submission by Member 1' }));

    expect(screen.getByText('Dec 5, 2026, 2:30 PM')).toBeInTheDocument();
  });
});
