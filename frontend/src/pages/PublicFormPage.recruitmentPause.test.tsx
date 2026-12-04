/**
 * What an applicant sees on the application form while its pipeline has
 * paused recruitment: a notice above the questions when applications are kept
 * on file, and the department's message in place of the questions when the
 * form is closed.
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
  name: 'Membership Application',
  category: 'membership',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [{ id: 'f1', label: 'Your Name', field_type: 'text', required: true, sort_order: 0, width: 'full' }],
};

const held = { mode: 'hold' as const, message: 'We will keep your application on file.', reopens_at: null };
const closed = { mode: 'closed' as const, message: 'Applications open again in the spring.', reopens_at: null };

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/f/abc123abc123']}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('PublicFormPage during a recruitment pause', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockSubmitForm.mockReset();
  });

  it('shows no notice on a form whose pipeline is open', async () => {
    mockGetForm.mockResolvedValue(form);
    renderPage();

    expect(await screen.findByLabelText(/Your Name/)).toBeInTheDocument();
    expect(screen.queryByText('Applications are being kept on file')).not.toBeInTheDocument();
    expect(screen.queryByText('Applications are closed for now')).not.toBeInTheDocument();
  });

  it('keeps the form open under a notice when applications are kept on file', async () => {
    mockGetForm.mockResolvedValue({ ...form, recruitment_pause: held });
    mockSubmitForm.mockResolvedValue({
      id: 's1',
      form_name: form.name,
      submitted_at: '2026-01-05T15:00:00Z',
      message: 'Your application has been received and will be kept on file.',
    });
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole('note')).toHaveTextContent('We will keep your application on file.');
    await user.type(screen.getByLabelText(/Your Name/), 'Riley');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText('Your application has been received and will be kept on file.')).toBeInTheDocument();
  });

  it('shows the expected re-opening date when the department set one', async () => {
    mockGetForm.mockResolvedValue({
      ...form,
      recruitment_pause: { ...held, reopens_at: '2027-03-01T12:00:00Z' },
    });
    renderPage();

    expect(await screen.findByRole('note')).toHaveTextContent(/Recruitment is expected to re-open on .*2027/);
  });

  it("replaces the questions with the department's message when the form is closed", async () => {
    mockGetForm.mockResolvedValue({ ...form, recruitment_pause: closed });
    renderPage();

    expect(await screen.findByText('Applications open again in the spring.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Applications are closed for now' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Your Name/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument();
  });

  it('switches to the closed notice when recruitment closes after the page loaded', async () => {
    mockGetForm.mockResolvedValueOnce(form).mockResolvedValue({ ...form, recruitment_pause: closed });
    mockSubmitForm.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { detail: closed.message } },
      message: 'Request failed with status code 409',
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText(/Your Name/), 'Riley');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByRole('heading', { name: 'Applications are closed for now' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetForm).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument();
  });
});
