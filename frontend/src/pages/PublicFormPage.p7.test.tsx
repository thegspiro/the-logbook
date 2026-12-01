/**
 * App review B13 pass 7: the public form's load failure, its submit error
 * banner, and "Submit Another Response".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  name: 'Station Tour',
  category: 'administration',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [
    {
      id: 'f1',
      label: 'Station',
      field_type: 'text',
      required: false,
      sort_order: 0,
      width: 'full',
      default_value: 'Station 1',
    },
  ],
};

const httpError = (status: number) => ({ response: { status, data: { detail: 'x' } } });

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/f/abc123']}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  mockGetForm.mockReset();
  mockSubmitForm.mockReset();
});

describe('PublicFormPage, pass 7', () => {
  it('offers a retry for a failed load, and keeps "removed" for a missing form', async () => {
    mockGetForm.mockRejectedValueOnce(httpError(503)).mockResolvedValueOnce(form);
    renderPage();

    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText(/may have been removed/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Station')).toBeInTheDocument();
  });

  it('still says a missing form may have been removed', async () => {
    mockGetForm.mockRejectedValueOnce(httpError(404));
    renderPage();

    expect(await screen.findByText(/may have been removed/)).toBeInTheDocument();
  });

  it('announces a refused submission', async () => {
    mockGetForm.mockResolvedValue(form);
    mockSubmitForm.mockRejectedValueOnce(httpError(400));
    renderPage();

    await userEvent.setup().click(await screen.findByRole('button', { name: /submit/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('starts another response with the default values', async () => {
    mockGetForm.mockResolvedValue(form);
    mockSubmitForm.mockResolvedValue({ message: 'Thanks' });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /submit/i }));
    await user.click(await screen.findByRole('button', { name: 'Submit Another Response' }));

    expect(screen.getByLabelText('Station')).toHaveValue('Station 1');
  });
});
