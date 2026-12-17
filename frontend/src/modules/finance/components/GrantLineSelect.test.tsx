/**
 * The "Paid from grant" picker on the request forms: a grant, then one of its
 * budget lines. The value is the line; no line is "not paid from a grant".
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GrantLineSelect } from './GrantLineSelect';
import type { GrantChargeOption } from '../types';

const grants: GrantChargeOption[] = [
  {
    grantId: 'g-afg',
    grantTitle: 'AFG 2026',
    lines: [
      { id: 'l-scba', name: 'SCBA packs', category: 'equipment' },
      { id: 'l-equip', name: 'Equipment', category: 'equipment' },
    ],
  },
  { grantId: 'g-safer', grantTitle: 'SAFER', lines: [{ id: 'l-wages', name: 'Recruit wages', category: 'personnel' }] },
];

const showPicker = (props: { value?: string; options?: GrantChargeOption[]; error?: string }) => {
  const onChange = vi.fn();
  render(
    <GrantLineSelect
      id="grant"
      value={props.value ?? ''}
      onChange={onChange}
      options={props.options ?? grants}
      error={props.error}
    />
  );
  return onChange;
};

describe('GrantLineSelect', () => {
  it('is not shown while the department has no open grant', () => {
    showPicker({ options: [] });

    expect(screen.queryByLabelText('Paid from grant')).not.toBeInTheDocument();
  });

  it('starts at "Not paid from a grant" with no line to choose', () => {
    showPicker({});

    expect(screen.getByLabelText('Paid from grant')).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Not paid from a grant' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Grant budget line')).not.toBeInTheDocument();
  });

  it("lists only the chosen grant's lines and reports the line picked", async () => {
    const user = userEvent.setup();
    const onChange = showPicker({});

    await user.selectOptions(screen.getByLabelText('Paid from grant'), 'g-afg');
    const line = screen.getByLabelText('Grant budget line');
    expect(line).toHaveValue('');
    // A line named for its category is not labelled with it twice.
    expect(screen.getByRole('option', { name: 'SCBA packs (Equipment)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Equipment' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Recruit wages/ })).not.toBeInTheDocument();

    await user.selectOptions(line, 'l-scba');

    expect(onChange).toHaveBeenCalledWith('l-scba');
  });

  it('shows a saved line under its own grant', () => {
    showPicker({ value: 'l-wages' });

    expect(screen.getByLabelText('Paid from grant')).toHaveValue('g-safer');
    expect(screen.getByLabelText('Grant budget line')).toHaveValue('l-wages');
  });

  it('clears the line when the grant is set back to none', async () => {
    const user = userEvent.setup();
    const onChange = showPicker({ value: 'l-wages' });

    await user.selectOptions(screen.getByLabelText('Paid from grant'), '');

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('clears the line when another grant is chosen', async () => {
    const user = userEvent.setup();
    const onChange = showPicker({ value: 'l-wages' });

    await user.selectOptions(screen.getByLabelText('Paid from grant'), 'g-afg');

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('keeps a line whose grant has since closed on a request being edited', () => {
    showPicker({ value: 'l-closed' });

    expect(screen.getByRole('option', { name: 'A grant that is no longer open' })).toBeInTheDocument();
    expect(screen.getByLabelText('Grant budget line')).toHaveValue('l-closed');
  });

  it('shows a refusal of the line', () => {
    showPicker({ value: 'l-scba', error: 'Grant line not found.' });

    expect(screen.getByText('Grant line not found.')).toBeInTheDocument();
  });
});
