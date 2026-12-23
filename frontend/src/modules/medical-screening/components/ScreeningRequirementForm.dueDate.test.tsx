/**
 * When a requirement is due (owner decisions 2026-12-22): counted from the last
 * visit, on one date or month for everyone, or by the end of the birth month.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

vi.mock('../services/api', () => ({
  medicalScreeningService: { listPositions: () => Promise.resolve([]) },
}));

import { ScreeningRequirementForm } from './ScreeningRequirementForm';
import type { ScreeningRequirement } from '../types';

const requirement = (overrides: Partial<ScreeningRequirement> = {}): ScreeningRequirement => ({
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
  frequency_months: 12,
  due_basis: 'after_visit',
  is_active: true,
  grace_period_days: 30,
  required_for_duty: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  position_costs: [],
  billing_cadence: 'per_visit',
  ...overrides,
});

const open = (saved: ScreeningRequirement | null) => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  renderWithRouter(<ScreeningRequirementForm requirement={saved} onSave={onSave} onClose={vi.fn()} />);
  return onSave;
};

describe('ScreeningRequirementForm due date', () => {
  it('starts a new requirement counted from the last visit', async () => {
    const user = userEvent.setup();
    const onSave = open(null);
    await user.type(screen.getByLabelText('Name *'), 'Annual');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_basis: 'after_visit', due_month: undefined, due_day: undefined })
    );
  });

  it('saves the last day of a month for everyone', async () => {
    const user = userEvent.setup();
    const onSave = open(requirement());
    await user.selectOptions(screen.getByLabelText('When it is due'), 'calendar');
    await user.selectOptions(screen.getByLabelText('Month'), 'June');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_basis: 'calendar', due_month: 6, due_day: null })
    );
  });

  it('drops a day the newly chosen month does not have', async () => {
    const user = userEvent.setup();
    open(requirement({ due_basis: 'calendar', due_month: 1, due_day: 31 }));
    expect(screen.getByLabelText('Day')).toHaveValue('31');
    await user.selectOptions(screen.getByLabelText('Month'), 'June');
    expect(screen.getByLabelText('Day')).toHaveValue('');
  });

  it('clears the stored month when changed to the birth month', async () => {
    const user = userEvent.setup();
    const onSave = open(requirement({ due_basis: 'calendar', due_month: 1, due_day: 31 }));
    await user.selectOptions(screen.getByLabelText('When it is due'), 'birth_month');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ due_basis: 'birth_month', due_month: null, due_day: null })
    );
  });

  it('keeps the stored rule, whole, when no month was chosen', async () => {
    const user = userEvent.setup();
    const onSave = open(requirement());
    await user.selectOptions(screen.getByLabelText('When it is due'), 'calendar');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByText('Choose the month it is due')).toBeInTheDocument();
    const [payload] = onSave.mock.calls[0] as [Record<string, unknown>];
    expect(payload).not.toHaveProperty('due_basis');
    expect(payload).not.toHaveProperty('due_month');
  });

  it('asks for whole years with a yearly date', async () => {
    const user = userEvent.setup();
    open(requirement({ frequency_months: 18 }));
    await user.selectOptions(screen.getByLabelText('When it is due'), 'birth_month');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByText(/needs a frequency in whole years/)).toBeInTheDocument();
  });
});
