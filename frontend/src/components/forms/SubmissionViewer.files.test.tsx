/**
 * FORM2-4: a file or signature answer is a link to a stored document. The
 * viewer shows its name, or "Signed", and downloads it; the CSV carries the
 * same words rather than the link's fields.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { FormField, FormSubmission } from '../../services/api';

const mockGetForm = vi.fn();
const mockGetSubmissions = vi.fn();
const mockGetFile = vi.fn();
const mockBuildCsv = vi.fn();
const mockSaveBlob = vi.fn();

vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...args: unknown[]) => mockGetForm(...args) as unknown,
    getSubmissions: (...args: unknown[]) => mockGetSubmissions(...args) as unknown,
    getSubmissionFile: (...args: unknown[]) => mockGetFile(...args) as unknown,
  },
}));
vi.mock('../../utils/csv', () => ({
  buildCsv: (...args: unknown[]) => mockBuildCsv(...args) as unknown,
  downloadCsv: vi.fn(),
}));
vi.mock('../../utils/saveBlob', () => ({
  saveBlob: (...args: unknown[]) => mockSaveBlob(...args) as unknown,
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import SubmissionViewer from './SubmissionViewer';

const field = (id: string, label: string, field_type: string, is_sensitive = false): FormField => ({
  id,
  form_id: 'form-1',
  label,
  field_type,
  required: false,
  sort_order: 0,
  width: 'full',
  is_sensitive,
  created_at: '2026-10-25T00:00:00Z',
  updated_at: '2026-10-25T00:00:00Z',
});

const link = (name: string, type: string) => ({
  document_id: `doc-${name}`,
  file_name: name,
  file_size: 12,
  file_type: type,
});

const submission: FormSubmission = {
  id: 'sub-1',
  organization_id: 'org-1',
  form_id: 'form-1',
  submitted_at: '2026-10-25T12:00:00Z',
  data: { resume: link('resume.pdf', 'application/pdf'), waiver: link('signature.png', 'image/png') },
  sensitive_answers: { licence: link('licence.jpg', 'image/jpeg') },
  submitter_name: 'Pat Rivera',
  is_public_submission: true,
  integration_processed: false,
  created_at: '2026-10-25T12:00:00Z',
};

describe('SubmissionViewer file answers', () => {
  beforeEach(() => {
    for (const mock of [mockGetForm, mockGetSubmissions, mockGetFile, mockBuildCsv, mockSaveBlob]) mock.mockReset();
    mockGetForm.mockResolvedValue({
      fields: [
        field('resume', 'Resume', 'file'),
        field('waiver', 'Waiver', 'signature'),
        field('licence', 'Licence', 'file', true),
      ],
    });
    mockGetSubmissions.mockResolvedValue({ submissions: [submission], total: 1, skip: 0, limit: 20 });
    mockBuildCsv.mockReturnValue('csv');
  });

  it('downloads each file by its question, a sensitive one included', async () => {
    const user = userEvent.setup();
    const blob = new Blob(['x']);
    mockGetFile.mockResolvedValue(blob);
    renderWithRouter(<SubmissionViewer formId="form-1" />);
    await user.click(await screen.findByRole('button', { name: 'Submission by Pat Rivera' }));

    await user.click(screen.getByRole('button', { name: 'Download resume.pdf' }));
    await waitFor(() => expect(mockSaveBlob).toHaveBeenCalledWith(blob, 'resume.pdf'));
    expect(mockGetFile).toHaveBeenCalledWith('form-1', 'sub-1', 'resume');

    await user.click(screen.getByRole('button', { name: 'Download Signed (signature.png)' }));
    await waitFor(() => expect(mockGetFile).toHaveBeenCalledWith('form-1', 'sub-1', 'waiver'));
    await user.click(screen.getByRole('button', { name: 'Download licence.jpg' }));
    await waitFor(() => expect(mockGetFile).toHaveBeenCalledWith('form-1', 'sub-1', 'licence'));
  });

  it('writes the file name and "Signed" to the CSV', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SubmissionViewer formId="form-1" />);
    await user.click(await screen.findByRole('button', { name: /CSV/ }));
    await waitFor(() => expect(mockBuildCsv).toHaveBeenCalled());
    const csv = JSON.stringify(mockBuildCsv.mock.calls[0]);
    expect(csv).toContain('"resume.pdf"');
    expect(csv).toContain('"Signed"');
    expect(csv).not.toContain('document_id');
  });
});
