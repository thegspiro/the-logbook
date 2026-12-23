/**
 * Required for duty and the standard a requirement comes from (owner,
 * 2026-12-14): a create omits a blank standard, an edit clears it with null.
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

const requirement: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
  due_basis: 'after_visit',
  frequency_months: 12,
  is_active: true,
  grace_period_days: 30,
  required_for_duty: true,
  standard_reference: 'NFPA 1582',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  position_costs: [],
  billing_cadence: 'per_visit',
};

describe('ScreeningRequirementForm — duty and standard', () => {
  it('creates a requirement marked required for duty, with its standard', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRequirementForm requirement={null} onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Name *'), 'State physical');
    await user.type(screen.getByLabelText(/^Standard/), '  State code 27-23 ');
    await user.click(screen.getByLabelText('Required for duty'));
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ required_for_duty: true, standard_reference: 'State code 27-23' })
    );
  });

  it('omits a blank standard on create', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRequirementForm requirement={null} onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    const payload = onSave.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.standard_reference).toBeUndefined();
    expect(payload.required_for_duty).toBe(false);
  });

  it('clears the standard and the duty flag on edit', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);

    expect(screen.getByLabelText('Required for duty')).toBeChecked();
    await user.clear(screen.getByLabelText(/^Standard/));
    await user.click(screen.getByLabelText('Required for duty'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ required_for_duty: false, standard_reference: null })
    );
  });
});
