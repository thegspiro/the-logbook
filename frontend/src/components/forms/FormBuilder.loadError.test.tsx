/**
 * App review B13 pass 8: a builder whose fields failed to load says so and
 * offers a retry. It read "No fields yet" under a dismissible banner, which
 * invited an officer to rebuild a form that already has fields.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { FormField } from '../../services/api';

const getForm = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...a: unknown[]) => getForm(...a) as unknown,
  },
}));

import FormBuilder from './FormBuilder';

const stored: FormField = {
  id: 'name',
  form_id: 'form-1',
  label: 'Name',
  field_type: 'text',
  required: false,
  sort_order: 0,
  width: 'full',
  created_at: '2026-10-02T00:00:00Z',
  updated_at: '2026-10-02T00:00:00Z',
};

describe('FormBuilder load failure', () => {
  beforeEach(() => {
    getForm.mockReset();
    getForm.mockRejectedValueOnce(new Error('Network Error'));
    getForm.mockResolvedValue({ id: 'form-1', fields: [stored] });
  });

  it('shows the failure with Try again, not an empty form', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FormBuilder formId="form-1" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load form fields.');
    expect(screen.queryByText('No fields yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Field|Add Your First Field/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: 'Edit Name' })).toBeInTheDocument();
  });
});
