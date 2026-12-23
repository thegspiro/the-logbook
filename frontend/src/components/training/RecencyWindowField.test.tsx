import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { RecencyWindowField } from './RecencyWindowField';

const renderField = (value: number | undefined) => {
  const onChange = vi.fn();
  render(<RecencyWindowField idPrefix="test" value={value} onChange={onChange} />);
  return { onChange };
};

/** The field with its value held by a parent, as the forms hold it. */
const HeldField: React.FC<{ onChange: (days: number | undefined) => void }> = ({ onChange }) => {
  const [value, setValue] = useState<number | undefined>(180);
  return (
    <RecencyWindowField
      idPrefix="test"
      value={value}
      onChange={(days) => {
        onChange(days);
        setValue(days);
      }}
    />
  );
};

const TOGGLE = /Require a recent completion/;

describe('RecencyWindowField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is off when no window is set', () => {
    renderField(undefined);

    expect(screen.getByRole('checkbox', { name: TOGGLE })).not.toBeChecked();
    expect(screen.getByText(/a completion counts however long ago/)).toBeInTheDocument();
  });

  it('hides the day input while off', () => {
    renderField(undefined);

    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('defaults to 180 days when switched on', async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(undefined);

    await user.click(screen.getByRole('checkbox', { name: TOGGLE }));

    expect(onChange).toHaveBeenCalledWith(180);
  });

  it('clears the window when switched off', async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(180);

    await user.click(screen.getByRole('checkbox', { name: TOGGLE }));

    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it('shows the active window in the explanation', () => {
    renderField(90);

    expect(screen.getByText(/Only completions from the last/)).toBeInTheDocument();
    expect(screen.getByRole('spinbutton')).toHaveValue(90);
  });

  it('applies a preset on click', async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(180);

    await user.click(screen.getByRole('button', { name: '1 year' }));

    expect(onChange).toHaveBeenCalledWith(365);
  });

  it('marks the matching preset as pressed', () => {
    renderField(365);

    expect(screen.getByRole('button', { name: '1 year' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'false');
  });

  // Emptying the box to type another number used to switch the window off and
  // take the box away.
  it('keeps the box while it is emptied and a new number is typed', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<HeldField onChange={onChange} />);

    await user.clear(screen.getByRole('spinbutton'));
    expect(screen.getByRole('checkbox', { name: TOGGLE })).toBeChecked();
    await user.type(screen.getByRole('spinbutton'), '45');

    expect(screen.getByRole('spinbutton')).toHaveValue(45);
    expect(onChange).toHaveBeenLastCalledWith(45);
    expect(onChange).not.toHaveBeenCalledWith(undefined);
  });

  it('goes back to the window in force when the box is left empty', async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(180);

    await user.clear(screen.getByRole('spinbutton'));
    await user.tab();

    expect(screen.getByRole('spinbutton')).toHaveValue(180);
    expect(onChange).not.toHaveBeenCalled();
  });

  // The server takes whole days from 1 to 3650.
  it.each([
    ['0', 180],
    ['1.5', 1],
    ['4000', 3650],
  ])('settles %s on %s days when the box is left', async (typed, settled) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<HeldField onChange={onChange} />);

    const box = screen.getByRole('spinbutton');
    await user.clear(box);
    await user.type(box, typed);
    await user.tab();

    expect(box).toHaveValue(settled);
    expect(onChange).not.toHaveBeenCalledWith(Number(typed));
  });

  it('says "day" for a one-day window', () => {
    renderField(1);
    expect(screen.getByText(/Only completions from the last/)).toHaveTextContent('the last 1 day count.');
  });
});
