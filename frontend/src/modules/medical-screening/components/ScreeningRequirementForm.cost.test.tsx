/**
 * Prices on a requirement (owner decisions 2026-12-16 and 2026-12-17): a cost
 * per visit, prices for particular positions, and how often the clinic bills.
 * A create omits what is blank; an edit clears it with null.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const listPositions = vi.fn<() => Promise<ScreeningPosition[]>>();
vi.mock('../services/api', () => ({
  medicalScreeningService: { listPositions: () => listPositions() },
}));

import { ScreeningRequirementForm } from './ScreeningRequirementForm';
import type { ScreeningPosition, ScreeningRequirement } from '../types';

const priced: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
  due_basis: 'after_visit',
  frequency_months: 12,
  is_active: true,
  grace_period_days: 30,
  required_for_duty: false,
  standard_cost: '150.00',
  position_costs: [{ position_id: 'pos-ff', position: 'Interior Firefighter', cost: '425.50' }],
  billing_cadence: 'quarterly',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const positions: ScreeningPosition[] = [
  { id: 'pos-driver', name: 'Driver', slug: 'driver' },
  { id: 'pos-ems', name: 'EMS', slug: 'ems' },
  { id: 'pos-ff', name: 'Interior Firefighter', slug: 'interior_firefighter' },
];

const renderForm = (requirement: ScreeningRequirement | null, onSave = vi.fn().mockResolvedValue(undefined)) => {
  renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);
};

/** Choose a row's position once the department's list has loaded. */
const choosePosition = async (user: ReturnType<typeof userEvent.setup>, row: number, name: string) => {
  const field = screen.getByLabelText(`Position ${row}`);
  await waitFor(() => expect(field).toBeEnabled());
  await user.selectOptions(field, name);
};

describe('ScreeningRequirementForm — cost', () => {
  beforeEach(() => {
    listPositions.mockReset();
    listPositions.mockResolvedValue(positions);
  });

  it('creates a priced requirement with a position price and its billing', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(null, onSave);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.type(screen.getByLabelText(/^Cost per visit/), '$1,150.5');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await choosePosition(user, 1, 'EMS');
    await user.type(screen.getByLabelText('Price for position 1'), '80');
    await user.selectOptions(screen.getByLabelText(/^Billing/), 'monthly');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        standard_cost: '1150.50',
        position_costs: [{ position_id: 'pos-ems', position: 'EMS', cost: '80.00' }],
        billing_cadence: 'monthly',
      })
    );
  });

  it('says the prices are taken by each visit and bill no one', () => {
    renderForm(null);

    expect(
      screen.getByText(
        'Each visit takes its price from here when it is recorded, and Finance uses the prices to forecast screening costs. No one is billed from them.'
      )
    ).toBeInTheDocument();
  });

  it('omits the prices of an unpriced requirement and bills it per visit', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(null, onSave);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    const payload = onSave.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.standard_cost).toBeUndefined();
    expect(payload.position_costs).toBeUndefined();
    expect(payload.billing_cadence).toBe('per_visit');
  });

  it('opens an edit with the saved prices and clears them with null', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(priced, onSave);

    expect(screen.getByLabelText(/^Cost per visit/)).toHaveValue('150.00');
    expect(screen.getByLabelText('Position 1')).toHaveDisplayValue('Interior Firefighter');
    expect(screen.getByLabelText(/^Billing/)).toHaveValue('quarterly');

    await user.clear(screen.getByLabelText(/^Cost per visit/));
    await user.click(screen.getByRole('button', { name: 'Remove price for position 1' }));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ standard_cost: null, position_costs: null, billing_cadence: 'quarterly' })
    );
  });

  it('refuses a price that is not dollars and cents, and creates nothing', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(null, onSave);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.type(screen.getByLabelText(/^Cost per visit/), '12.345');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText('Cost per visit must be an amount in dollars and cents, such as 125 or 125.50.')
    ).toBeInTheDocument();
  });

  it('refuses a position price row with no position', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(null, onSave);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await user.type(screen.getByLabelText('Price for position 1'), '80');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the position each price is for, or remove the row.');
  });

  it('does not offer a position that already has a price', async () => {
    const user = userEvent.setup();
    renderForm(priced);

    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    const second = screen.getByLabelText('Position 2');
    await waitFor(() => expect(second).toBeEnabled());

    expect(
      within(second)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Choose a position…', 'Driver', 'EMS']);
  });

  it('sends each price with the id of the position it is for', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(
      {
        ...priced,
        position_costs: [...priced.position_costs, { position_id: 'pos-ems', position: 'EMS', cost: '80.00' }],
      },
      onSave
    );

    await choosePosition(user, 2, 'Driver');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        position_costs: [
          { position_id: 'pos-ff', position: 'Interior Firefighter', cost: '425.50' },
          { position_id: 'pos-driver', position: 'Driver', cost: '80.00' },
        ],
      })
    );
  });

  it('marks a price whose position was removed, and saves it once repointed', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(
      {
        ...priced,
        position_costs: [{ position_id: 'pos-gone', position: 'Hazmat', cost: '60.00', position_removed: true }],
      },
      onSave
    );

    expect(screen.getByLabelText('Position 1')).toHaveAccessibleDescription(
      'Hazmat is no longer a position. Remove this price, or choose the position it is for.'
    );

    await choosePosition(user, 1, 'Driver');
    expect(screen.queryByText(/is no longer a position/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        position_costs: [{ position_id: 'pos-driver', position: 'Driver', cost: '60.00' }],
      })
    );
  });

  it('on an edit, keeps the stored prices the server refuses and saves the rest', async () => {
    const user = userEvent.setup();
    const onSave = vi
      .fn()
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'position_costs.1.position', message: "'EMS' is no longer a position" }] },
        },
      })
      .mockResolvedValue(undefined);
    renderForm(priced, onSave);

    await user.clear(screen.getByLabelText(/^Cost per visit/));
    await user.type(screen.getByLabelText(/^Cost per visit/), '175');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await choosePosition(user, 2, 'EMS');
    await user.type(screen.getByLabelText('Price for position 2'), '90');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText(/'EMS' is no longer a position/)).toBeInTheDocument();
    expect(onSave).toHaveBeenCalledTimes(2);
    const retry = onSave.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(retry.standard_cost).toBe('175.00');
    expect(retry).not.toHaveProperty('position_costs');
  });

  it('shows a refusal from the server, such as an unknown position', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'position_costs.0.position', message: "'EMS' is no longer a position" }] },
      },
    });
    renderWithRouter(<ScreeningRequirementForm requirement={null} onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await choosePosition(user, 1, 'EMS');
    await user.type(screen.getByLabelText('Price for position 1'), '1');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(await screen.findByText(/'EMS' is no longer a position/)).toBeInTheDocument();
  });
});
