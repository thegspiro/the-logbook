import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OpenSheetRequired from './OpenSheetRequired';

const ROLES = [
  { role: 'tour_guide', label: 'Tour Guide', total: 3, filled: 1, remaining: 2, essential: true, required: 3 },
  { role: 'educator', label: 'Educator', total: 1, filled: 0, remaining: 1, essential: true, required: 1 },
  // Held by somebody, no longer asked for.
  { role: 'cook', label: 'Cook', total: 0, filled: 1, remaining: 0, essential: false, required: 0 },
];
const onSave = vi.fn();

describe('changing how many an open sheet requires', () => {
  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(undefined);
  });

  it('sends only the role that changed, then closes', async () => {
    const user = userEvent.setup();
    render(<OpenSheetRequired roles={ROLES} onSave={onSave} />);
    await user.click(screen.getByRole('button', { name: 'Change how many are required' }));

    expect(screen.getByRole('combobox', { name: 'Tour Guide' })).toHaveDisplayValue('All 3 required');
    expect(screen.queryByRole('combobox', { name: 'Cook' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Tour Guide' }), '2 of 3 required');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith([{ role: 'tour_guide', required: 2 }]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
  });

  it('can make a role optional, and keeps the choice when the save fails', async () => {
    onSave.mockRejectedValue(new Error('no'));
    const user = userEvent.setup();
    render(<OpenSheetRequired roles={ROLES} onSave={onSave} />);
    await user.click(screen.getByRole('button', { name: 'Change how many are required' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Educator' }), 'Optional');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith([{ role: 'educator', required: 0 }]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(screen.getByRole('combobox', { name: 'Educator' })).toHaveDisplayValue('Optional');
  });
});
