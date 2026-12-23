import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChecklistItemsEditor } from './ChecklistItemsEditor';
import type { ChecklistItem } from '../../types/training';

const step = (id: string, text: string): ChecklistItem => ({
  id,
  text,
  member_visible: true,
  member_can_complete: false,
});

describe('ChecklistItemsEditor', () => {
  it('moves a step down as well as up', async () => {
    const onChange = vi.fn();
    const items = [step('a', 'Tour'), step('b', 'Gear')];
    const user = userEvent.setup();
    render(<ChecklistItemsEditor idPrefix="req" items={items} onChange={onChange} />);

    expect(screen.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Move step 1 down' }));

    expect(onChange).toHaveBeenCalledWith([items[1], items[0]]);
  });
});
