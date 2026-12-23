/**
 * Applies to Positions is chosen from the department's own positions (owner
 * request, 2026-12-22). Typed text let a misspelled position through: it
 * matched nobody, and the members who owed the screening were never asked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ScreeningPosition, ScreeningRequirement } from '../types';

const listPositions = vi.fn<() => Promise<ScreeningPosition[]>>();
vi.mock('../services/api', () => ({
  medicalScreeningService: { listPositions: () => listPositions() },
}));

import { ScreeningRequirementForm } from './ScreeningRequirementForm';

const saved: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
  due_basis: 'after_visit',
  frequency_months: 12,
  applies_to_positions: [{ slug: 'emt', name: 'EMT', removed: false }],
  is_active: true,
  grace_period_days: 30,
  required_for_duty: false,
  position_costs: [],
  billing_cadence: 'per_visit',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const openForm = (requirement: ScreeningRequirement | null) => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);
  return onSave;
};

const picker = () => screen.getByRole('combobox', { name: 'Applies to Positions' });
const chosen = () => within(screen.getByRole('list', { name: 'Applies to Positions' })).getAllByRole('listitem');

describe('ScreeningRequirementForm — applies to positions', () => {
  beforeEach(() => {
    listPositions.mockReset();
    listPositions.mockResolvedValue([
      { id: 'p-emt', name: 'EMT', slug: 'emt' },
      { id: 'p-ff', name: 'Firefighter', slug: 'firefighter' },
      { id: 'p-so', name: 'Safety Officer', slug: 'safety_officer' },
    ]);
  });

  it('adds positions from the list and saves their slugs', async () => {
    const user = userEvent.setup();
    const onSave = openForm(null);
    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await screen.findByRole('option', { name: 'Firefighter' });

    await user.selectOptions(picker(), 'Safety Officer');
    await user.selectOptions(picker(), 'Firefighter');

    expect(chosen().map((li) => li.textContent)).toEqual(['Safety Officer', 'Firefighter']);
    expect(within(picker()).queryByRole('option', { name: 'Firefighter' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ applies_to_roles: ['safety_officer', 'firefighter'] })
    );
  });

  it('applies to everyone when none is chosen', async () => {
    const user = userEvent.setup();
    const onSave = openForm(null);
    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    const payload = onSave.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.applies_to_roles).toBeUndefined();
  });

  it('flags a position that is gone, and saves the rest of the edit', async () => {
    const user = userEvent.setup();
    const onSave = openForm({
      ...saved,
      applies_to_positions: [
        { slug: 'emt', name: 'EMT', removed: false },
        { slug: 'Firefigter', name: 'Firefigter', removed: true },
      ],
    });
    expect(screen.getByText('Firefigter (no longer a position)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByText(/^No longer a position: Firefigter\./)).toBeInTheDocument();
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('applies_to_roles');

    await user.click(screen.getByRole('button', { name: 'Remove Firefigter' }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ applies_to_roles: ['emt'] }));
  });

  it('says so when the positions cannot be read, and keeps what was saved', async () => {
    listPositions.mockRejectedValue(new Error('Server is down'));
    const user = userEvent.setup();
    const onSave = openForm(saved);

    expect(await screen.findByText(/Positions can't be added until this form is reopened/)).toBeInTheDocument();
    expect(picker()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ applies_to_roles: ['emt'] }));
  });
});
