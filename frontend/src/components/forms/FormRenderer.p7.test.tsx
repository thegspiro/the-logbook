/**
 * App review B13 pass 7: the renderer's load failure, its error summary and
 * "Submit Another Response".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetForm = vi.fn();
const mockSubmitForm = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...a: unknown[]) => mockGetForm(...a) as unknown,
    submitForm: (...a: unknown[]) => mockSubmitForm(...a) as unknown,
    memberLookup: vi.fn(),
  },
}));
vi.mock('../../hooks/useRanks', () => ({
  useRanks: () => ({ formatRank: (r: string) => r, ranks: [], loading: false }),
}));

import FormRenderer from './FormRenderer';
import type { FieldDefinition } from './FieldRenderer';

const unit: FieldDefinition = {
  id: 'unit',
  label: 'Unit',
  field_type: 'text',
  required: true,
  sort_order: 0,
  width: 'full',
};

beforeEach(() => {
  mockGetForm.mockReset();
  mockSubmitForm.mockReset();
});

describe('FormRenderer, pass 7', () => {
  it('says the form could not be loaded instead of that it has no fields', async () => {
    mockGetForm.mockRejectedValueOnce(new Error('Server error'));
    render(<FormRenderer formId="f1" />);

    expect(await screen.findByText(/failed to load form/i)).toBeInTheDocument();
    expect(screen.queryByText(/has no fields yet/)).not.toBeInTheDocument();

    mockGetForm.mockResolvedValueOnce({ id: 'f1', name: 'Gear', fields: [unit] });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText(/Unit/)).toBeInTheDocument();
  });

  it('drops the error summary once the errors are fixed, and focuses it on a failed submit', async () => {
    const user = userEvent.setup();
    render(<FormRenderer fields={[unit]} onSubmit={vi.fn().mockResolvedValue(true)} />);

    await user.click(screen.getByRole('button', { name: /submit/i }));
    await screen.findByText(/errors? below\./i);
    const summary = screen.getAllByRole('alert').find((el) => within(el).queryByText(/errors? below\./i));
    await waitFor(() => expect(summary).toHaveFocus());

    await user.type(screen.getByLabelText(/Unit/), 'E-1');

    expect(screen.queryByText(/errors? below\./i)).not.toBeInTheDocument();
  });

  it('starts another response with the default values', async () => {
    mockGetForm.mockResolvedValue({
      id: 'f1',
      name: 'Gear',
      fields: [{ ...unit, default_value: 'Engine 1' }],
    });
    mockSubmitForm.mockResolvedValue({ id: 's1' });
    const user = userEvent.setup();
    render(<FormRenderer formId="f1" allowResubmit />);

    const input = await screen.findByLabelText(/Unit/);
    expect(input).toHaveValue('Engine 1');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    await user.click(await screen.findByRole('button', { name: 'Submit Another Response' }));

    expect(screen.getByLabelText(/Unit/)).toHaveValue('Engine 1');
  });

  it('checks a validation pattern against the whole answer, as the server does', async () => {
    const zip: FieldDefinition = { ...unit, id: 'zip', label: 'ZIP', validation_pattern: '\\d{5}' };
    const onSubmit = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<FormRenderer fields={[zip]} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/ZIP/), '12345abc');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    expect(await screen.findAllByText("Doesn't match the required format")).not.toHaveLength(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // The server matches the answer exactly as sent; checking a trimmed copy
  // passed "12345 " here and left the server to refuse it on submit.
  it('checks the pattern against the answer as it will be sent', async () => {
    const zip: FieldDefinition = { ...unit, id: 'zip', label: 'ZIP', validation_pattern: '\\d{5}' };
    const onSubmit = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<FormRenderer fields={[zip]} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/ZIP/), '12345 ');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    expect(await screen.findAllByText("Doesn't match the required format")).not.toHaveLength(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not match a signature, which is an upload, against a pattern', async () => {
    const signature: FieldDefinition = {
      ...unit,
      id: 'sig',
      label: 'Signature',
      field_type: 'signature',
      default_value: 'data:image/png;base64,AAAA',
      validation_pattern: '\\d{5}',
    };
    mockGetForm.mockResolvedValue({ id: 'f1', name: 'Gear', fields: [signature] });
    mockSubmitForm.mockResolvedValue({ id: 's1' });
    const user = userEvent.setup();
    render(<FormRenderer formId="f1" />);

    await user.click(await screen.findByRole('button', { name: /^submit$/i }));

    await waitFor(() => expect(mockSubmitForm).toHaveBeenCalled());
  });

  it('shows the error count, not a previous refusal, on a failed check', async () => {
    // The summary read `error || "Fix N errors"`, so a server refusal from an
    // earlier submit replaced the count on the next failed check.
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error('Server refused'));
    render(<FormRenderer fields={[unit]} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/Unit/), 'E-1');
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(await screen.findByText('Server refused')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/Unit/));
    await user.click(screen.getByRole('button', { name: /submit/i }));

    expect(await screen.findByText(/Fix 1 error below/)).toBeInTheDocument();
    expect(screen.queryByText('Server refused')).not.toBeInTheDocument();
  });
});
