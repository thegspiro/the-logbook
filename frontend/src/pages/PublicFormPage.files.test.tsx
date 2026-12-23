/**
 * FORM2-4: a file or signature question on a form's own link is a file picker
 * or a signature pad, not a text box, and the file is sent as the answer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import type { PublicFormDef } from '../services/api';

const mockGetForm = vi.fn();
const mockSubmitForm = vi.fn();
vi.mock('../services/api', () => ({
  publicFormsService: {
    getForm: (...a: unknown[]) => mockGetForm(...a) as unknown,
    submitForm: (...a: unknown[]) => mockSubmitForm(...a) as unknown,
  },
}));
vi.mock('../hooks/useCaptcha', () => ({
  useCaptcha: () => ({
    required: false,
    ready: true,
    error: null,
    containerRef: { current: null },
    getToken: vi.fn(),
    reset: vi.fn(),
  }),
}));

import PublicFormPage from './PublicFormPage';

const form: PublicFormDef = {
  id: 'form-1',
  name: 'Membership Interest',
  category: 'administration',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [
    { id: 'f-file', label: 'Resume', field_type: 'file', required: true, sort_order: 0, width: 'full' },
    { id: 'f-sign', label: 'Sign here', field_type: 'signature', required: false, sort_order: 1, width: 'full' },
  ],
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/f/abc123']}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('PublicFormPage file and signature questions', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValue(form);
    mockSubmitForm.mockReset();
    mockSubmitForm.mockResolvedValue({ message: 'Thank you' });
  });

  it('shows a file picker and a signature pad, each named by its question', async () => {
    renderPage();
    expect(await screen.findByRole('group', { name: /Resume/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Sign here' })).toHaveTextContent('Draw your signature above');
    expect(screen.queryByRole('textbox', { name: /Resume|Sign here/ })).not.toBeInTheDocument();
  });

  it('refuses to send without a required file, then sends the one chosen', async () => {
    const user = userEvent.setup();
    renderPage();
    const submit = await screen.findByRole('button', { name: /submit/i });
    await user.click(submit);
    expect(mockSubmitForm).not.toHaveBeenCalled();

    await user.upload(
      screen.getByLabelText(/Click to upload/),
      new File(['hello'], 'resume.pdf', { type: 'application/pdf' })
    );
    expect(await screen.findByText('resume.pdf')).toBeInTheDocument();
    await user.click(submit);

    await waitFor(() => expect(mockSubmitForm).toHaveBeenCalledTimes(1));
    const answers = mockSubmitForm.mock.calls[0]?.[1] as Record<string, string>;
    expect(JSON.parse(answers['f-file'] ?? '')).toEqual({
      name: 'resume.pdf',
      size: 5,
      type: 'application/pdf',
      data: `data:application/pdf;base64,${btoa('hello')}`,
    });
  });
});
