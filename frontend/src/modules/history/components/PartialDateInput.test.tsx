import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
});
