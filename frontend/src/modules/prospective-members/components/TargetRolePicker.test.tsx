import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

vi.mock('../../../services/api', () => ({
  roleService: {
    getRoles: () =>
      Promise.resolve([
        { id: 'r-1', name: 'Safety Officer', can_assign: true },
        { id: 'r-3', name: 'Fire Chief', can_assign: true, mirrors_rank: true },
        { id: 'r-2', name: 'Treasurer', can_assign: false },
      ]),
  },
}));

import TargetRolePicker from './TargetRolePicker';

describe('TargetRolePicker', () => {
  it('announces a refusal on the select, alongside its hint', async () => {
    render(
      <TargetRolePicker
        id="pick"
        value=""
        onChange={vi.fn()}
        hint="Applied on conversion."
        error="That position is not in this department."
      />
    );
    const select = await screen.findByRole('combobox', { name: 'Target Role' });
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('That position is not in this department. Applied on conversion.');
  });

  it('is not marked invalid without an error', async () => {
    render(<TargetRolePicker value="" onChange={vi.fn()} />);
    expect(await screen.findByRole('combobox', { name: 'Target Role' })).not.toHaveAttribute('aria-invalid');
  });

  it('leaves ranks to the Rank field, keeping one already chosen', async () => {
    const { rerender } = render(<TargetRolePicker value="" onChange={vi.fn()} />);
    expect(await screen.findByRole('option', { name: 'Safety Officer' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Fire Chief' })).not.toBeInTheDocument();

    rerender(<TargetRolePicker value="r-3" onChange={vi.fn()} />);
    expect(screen.getByRole('option', { name: 'Fire Chief' })).toBeInTheDocument();
  });

  it('offers a position the officer cannot give only where it is already chosen', async () => {
    const { rerender } = render(<TargetRolePicker value="" onChange={vi.fn()} />);
    const select = await screen.findByRole('combobox', { name: 'Target Role' });
    expect(await within(select).findByRole('option', { name: 'Safety Officer' })).toBeEnabled();
    const refused = within(select).getByRole('option', { name: 'Treasurer (grants access you do not have)' });
    expect(refused).toBeDisabled();

    rerender(<TargetRolePicker value="r-2" onChange={vi.fn()} />);
    expect(refused).toBeEnabled();
    expect(select).toHaveValue('r-2');
  });
});
