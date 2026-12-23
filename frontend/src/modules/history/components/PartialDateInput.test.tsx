import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DatePrecision } from '../types';
import { PartialDateInput } from './PartialDateInput';

describe('PartialDateInput', () => {
  it('marks a required date without announcing the asterisk', () => {
    render(<PartialDateInput label="Began" required value={null} precision="day" circa={false} onChange={vi.fn()} />);

    const input = screen.getByLabelText('Began');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('combobox', { name: 'Began: how much is known' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Began' })).toBeInTheDocument();
  });

  it('leaves an optional date unmarked', () => {
    render(<PartialDateInput label="Ended" value={null} precision="year" circa={false} onChange={vi.fn()} />);

    expect(screen.getByLabelText('Ended')).not.toHaveAttribute('aria-required');
    expect(screen.getByRole('group', { name: 'Ended' }).textContent).not.toContain('*');
  });

  type Known = { value: string | null; precision: DatePrecision; circa: boolean };
  const Held = ({ start, onChange }: { start: Known; onChange: (next: Known) => void }) => {
    const [known, setKnown] = useState(start);
    return (
      <PartialDateInput
        label="Joined"
        {...known}
        onChange={(next) => {
          setKnown(next);
          onChange(next);
        }}
      />
    );
  };

  it('takes a month as a list and a year typed key by key', async () => {
    const onChange = vi.fn();
    render(<Held start={{ value: null, precision: 'month', circa: false }} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Joined: month' }), 'July');
    await userEvent.type(screen.getByRole('textbox', { name: 'Joined: year' }), '1962');
    expect(onChange).toHaveBeenLastCalledWith({ value: '1962-07-01', precision: 'month', circa: false });
  });

  it('does not turn a year into January when more becomes known', async () => {
    const onChange = vi.fn();
    render(<Held start={{ value: '1962-01-01', precision: 'year', circa: false }} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Joined: how much is known' }), 'month');
    expect(onChange).toHaveBeenLastCalledWith({ value: null, precision: 'month', circa: false });
    expect(screen.getByRole('textbox', { name: 'Joined: year' })).toHaveValue('1962');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Joined: month' }), 'March');
    expect(onChange).toHaveBeenLastCalledWith({ value: '1962-03-01', precision: 'month', circa: false });
  });

  it('keeps a half-typed year on screen and says what is wrong once it is left', async () => {
    render(<Held start={{ value: null, precision: 'year', circa: false }} onChange={vi.fn()} />);
    const year = screen.getByRole('textbox', { name: 'Joined' });
    await userEvent.type(year, '196');
    expect(year).toHaveValue('196');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a four-digit year.');
    expect(year).toBeInvalid();
  });
});
