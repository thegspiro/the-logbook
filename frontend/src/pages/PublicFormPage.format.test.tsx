/**
 * A question with a Validation Pattern is checked on the page before the form
 * is sent (owner decision 2026-12-28); the server still checks every answer.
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
import { useAuthStore } from '../stores/authStore';

const baseField = { required: false, sort_order: 0, width: 'full' };
const MESSAGE = "Doesn't match the required format";

const form: PublicFormDef = {
  id: 'form-1',
  name: 'Join the Department',
  category: 'membership',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [
    { ...baseField, id: 'zip', label: 'ZIP code', field_type: 'text', validation_pattern: '\\d{5}' },
    { ...baseField, id: 'unit', label: 'Unit list', field_type: 'textarea', validation_pattern: '[A-Z0-9 ]+' },
    {
      ...baseField,
      id: 'has_card',
      label: 'Do you hold a card?',
      field_type: 'select',
      options: [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ],
    },
    {
      ...baseField,
      id: 'card',
      label: 'Card number',
      field_type: 'text',
      validation_pattern: '\\d{4}',
      condition_field_id: 'has_card',
      condition_operator: 'equals',
      condition_value: 'yes',
    },
  ],
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/f/abc123def456']}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('PublicFormPage answer format', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: null, isAuthenticated: false });
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValue(form);
    mockSubmitForm.mockReset();
    mockSubmitForm.mockResolvedValue({ message: 'Thanks' });
  });

  it('marks a wrong answer when the box is left, and clears it once corrected', async () => {
    const user = userEvent.setup();
    renderPage();
    const zip = await screen.findByLabelText(/ZIP code/);

    await user.type(zip, '2204');
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    await user.tab();

    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(zip).toHaveAccessibleDescription(MESSAGE);
    expect(zip).toBeInvalid();

    await user.type(zip, '6');
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    expect(zip).toBeValid();
  });

  it('does not send the form while an answer has the wrong format', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText(/Unit list/), 'engine 2');

    await user.click(screen.getByRole('button', { name: /Submit/ }));

    expect(mockSubmitForm).not.toHaveBeenCalled();
    expect(screen.getByText(/Some answers need attention/)).toBeInTheDocument();
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(screen.getByLabelText(/Unit list/)).toHaveFocus();
  });

  it('sends right answers, and does not check a question that is hidden', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText(/ZIP code/), '22046');
    await user.selectOptions(screen.getByLabelText(/Do you hold a card/), 'yes');
    await user.type(screen.getByLabelText(/Card number/), 'abc');
    await user.selectOptions(screen.getByLabelText(/Do you hold a card/), 'no');

    await user.click(screen.getByRole('button', { name: /Submit/ }));

    expect(await screen.findByText('Thanks')).toBeInTheDocument();
    expect(mockSubmitForm.mock.calls[0]?.[1]).toEqual({ zip: '22046', has_card: 'no' });
  });
});
