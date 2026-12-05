/**
 * App review B13 pass 8: a file over the size limit is refused out loud, and
 * the time pickers carry their question's name and error.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FieldType } from '../../constants/enums';
import FieldRenderer from './FieldRenderer';
import type { FieldDefinition } from './FieldRenderer';

const field = (field_type: string, label: string): FieldDefinition => ({
  id: 'f1',
  label,
  field_type,
  required: true,
  sort_order: 0,
  width: 'full',
});

describe('FieldRenderer pass 8', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    onChange.mockReset();
  });

  it('says why a file over 10 MB was not attached', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <FieldRenderer field={field(FieldType.FILE, 'Certificate')} value="" onChange={onChange} />
    );
    const big = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 12 * 1024 * 1024 });

    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
    await user.upload(input, big);

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('scan.pdf is 12.0 MB. Files can be up to 10.0 MB.');
  });

  it('names a time picker after its question and ties its error to it', () => {
    render(
      <FieldRenderer
        field={field(FieldType.TIME, 'Shift start')}
        value=""
        onChange={onChange}
        error="Shift start is required"
      />
    );

    const hour = screen.getByRole('combobox', { name: 'Shift start hour' });
    expect(hour).toHaveAccessibleDescription('Shift start is required');
    expect(hour).toHaveAttribute('aria-invalid', 'true');
  });

  it('names a date-and-time picker after its question and ties its error to it', () => {
    render(
      <FieldRenderer
        field={field(FieldType.DATETIME, 'Incident time')}
        value=""
        onChange={onChange}
        error="Incident time is required"
      />
    );

    expect(screen.getByRole('combobox', { name: 'Incident time hour' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Incident time/, { selector: 'input' })).toHaveAccessibleDescription(
      'Incident time is required'
    );
  });
});
