import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StaffingRoleNeed } from '../../types/event';
import { StaffingRolesEditor } from './StaffingRolesEditor';

const ROLES = [
  { value: 'tour_guide', label: 'Tour Guide' },
  { value: 'greeter', label: 'Greeter' },
];

const setUpEditor = (initial: StaffingRoleNeed[]) => {
  const onChange = vi.fn<(needs: StaffingRoleNeed[]) => void>();
  const Host = () => {
    const [needs, setNeeds] = useState(initial);
    return (
      <StaffingRolesEditor
        roles={ROLES}
        needs={needs}
        onChange={(next) => {
          onChange(next);
          setNeeds(next);
        }}
      />
    );
  };
  render(<Host />);
  return onChange;
};

const requiredPicker = () => screen.getByRole('combobox', { name: 'How many are required for role 1' });

describe('how many of a role are required', () => {
  it('asks for three people and requires two of them', async () => {
    const user = userEvent.setup();
    const changed = setUpEditor([{ role: 'tour_guide', count: 3 }]);

    expect(requiredPicker()).toHaveDisplayValue('All 3 required');
    await user.selectOptions(requiredPicker(), '2 of 3 required');

    expect(changed).toHaveBeenLastCalledWith([{ role: 'tour_guide', count: 3, essential: true, required: 2 }]);
    expect(requiredPicker()).toHaveDisplayValue('2 of 3 required');
  });

  it('keeps the number required when more people are asked for', () => {
    setUpEditor([{ role: 'tour_guide', count: 3, essential: true, required: 2 }]);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'How many for role 1' }), { target: { value: '4' } });
    expect(requiredPicker()).toHaveDisplayValue('2 of 4 required');
  });

  it('offers no number for one person or an optional role', async () => {
    const user = userEvent.setup();
    setUpEditor([
      { role: 'tour_guide', count: 3, essential: true, required: 2 },
      { role: 'greeter', count: 1 },
    ]);
    expect(screen.queryByRole('combobox', { name: 'How many are required for role 2' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Role 1 is essential' }));
    expect(screen.queryByRole('combobox', { name: 'How many are required for role 1' })).not.toBeInTheDocument();

    // Ticked again it starts from all of them, as a new role does.
    await user.click(screen.getByRole('checkbox', { name: 'Role 1 is essential' }));
    expect(requiredPicker()).toHaveDisplayValue('All 3 required');
  });
});
