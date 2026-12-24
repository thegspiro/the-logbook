/**
 * App review B13 pass 8: an option's stored value is derived from its label
 * as the label is typed, and never rewritten for a saved option.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FieldEditor from './FieldEditor';
import type { FormFieldCreate } from '../../services/api';

const selectField: FormFieldCreate = {
  label: 'Shift preference',
  field_type: 'select',
  sort_order: 0,
  width: 'full',
  options: [{ value: 'days', label: 'Days' }],
};

describe('FieldEditor option values', () => {
  const onSave = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    onSave.mockReset();
    onClose.mockReset();
  });

  it('derives the whole value from a typed label, not its first letter', async () => {
    const user = userEvent.setup();
    render(<FieldEditor field={selectField} onSave={onSave} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Add Option' }));
    await user.type(screen.getByLabelText('Option 2 label'), 'Full Time');

    expect(screen.getByLabelText('Option 2 value')).toHaveValue('full_time');
  });

  it('keeps a saved option value when its label is edited', async () => {
    const user = userEvent.setup();
    render(<FieldEditor field={selectField} onSave={onSave} onClose={onClose} />);

    await user.type(screen.getByLabelText('Option 1 label'), ' only');
    await user.click(screen.getByRole('button', { name: 'Update Field' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ options: [{ value: 'days', label: 'Days only' }] }));
  });

  it('leaves a value the officer typed alone', async () => {
    const user = userEvent.setup();
    render(<FieldEditor field={selectField} onSave={onSave} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Add Option' }));
    await user.type(screen.getByLabelText('Option 2 value'), 'nights');
    await user.type(screen.getByLabelText('Option 2 label'), 'Night shifts');

    expect(screen.getByLabelText('Option 2 value')).toHaveValue('nights');
  });

  it('keeps an option whose label gives no value of its own', async () => {
    const user = userEvent.setup();
    render(<FieldEditor field={selectField} onSave={onSave} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Add Option' }));
    await user.type(screen.getByLabelText('Option 2 label'), '夜勤');
    await user.click(screen.getByRole('button', { name: 'Update Field' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        options: [
          { value: 'days', label: 'Days' },
          { value: 'option_2', label: '夜勤' },
        ],
      })
    );
  });
});
