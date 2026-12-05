import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateRangePicker } from './DateRangePicker';

describe('DateRangePicker', () => {
  it('names its two date fields as one group after its label', () => {
    render(<DateRangePicker startDate="" endDate="" onChange={vi.fn()} label="Dates covered" />);

    const group = screen.getByRole('group', { name: 'Dates covered' });
    expect(group).toContainElement(screen.getByLabelText('Start date'));
    expect(group).toContainElement(screen.getByLabelText('End date'));
  });

  it('closes the presets menu on Escape and returns focus to its button', async () => {
    const user = userEvent.setup();
    render(<DateRangePicker startDate="" endDate="" onChange={vi.fn()} />);

    const trigger = screen.getByRole('button', { name: 'Presets' });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('gives every preset a touch-sized target', async () => {
    const user = userEvent.setup();
    render(<DateRangePicker startDate="" endDate="" onChange={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Presets' }));
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(6);
    for (const item of items) {
      expect(item).toHaveClass('touch:min-h-11');
    }
  });
});
