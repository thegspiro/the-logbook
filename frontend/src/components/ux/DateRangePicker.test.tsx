import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { Modal } from '../Modal';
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

  // The narrow Equipment Check Reports filter draws the picker inside a Modal,
  // whose Escape listener sits on the document: the menu's Escape must stop
  // there, and only a second Escape closes the dialog.
  it('inside a dialog, closes only the presets menu on the first Escape', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(
      <Modal isOpen onClose={onClose} title="Date range">
        <DateRangePicker startDate="" endDate="" onChange={vi.fn()} />
      </Modal>
    );

    const trigger = screen.getByRole('button', { name: 'Presets' });
    await user.click(trigger);
    screen.getAllByRole('menuitem')[0]?.focus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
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

  it.each([
    ['Last 7 days', '2026-03-09'],
    ['Last 30 days', '2026-02-14'],
    ['Last 90 days', '2025-12-16'],
  ])('"%s" covers that many days, today included', (preset, start) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-15T16:00:00Z'));
    try {
      const onChange = vi.fn();
      render(<DateRangePicker startDate="" endDate="" onChange={onChange} />);

      fireEvent.click(screen.getByRole('button', { name: 'Presets' }));
      fireEvent.click(screen.getByRole('menuitem', { name: preset }));

      expect(onChange).toHaveBeenCalledWith(start, '2026-03-15');
    } finally {
      vi.useRealTimers();
    }
  });
});
