/**
 * Prices on a requirement (owner decisions 2026-12-16 and 2026-12-17): a cost
 * per visit, prices for particular positions, and how often the clinic bills.
 * A create omits what is blank; an edit clears it with null.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { ScreeningRequirementForm } from './ScreeningRequirementForm';
import type { ScreeningRequirement } from '../types';

const priced: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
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

const renderForm = (requirement: ScreeningRequirement | null, onSave = vi.fn().mockResolvedValue(undefined)) => {
  renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);
};

describe('ScreeningRequirementForm — cost', () => {
  it('creates a priced requirement with a position price and its billing', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(null, onSave);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.type(screen.getByLabelText(/^Cost per visit/), '$1,150.5');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await user.type(screen.getByLabelText('Position 1'), ' EMS ');
    await user.type(screen.getByLabelText('Price for position 1'), '80');
    await user.selectOptions(screen.getByLabelText(/^Billing/), 'monthly');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        standard_cost: '1150.50',
        position_costs: [{ position: 'EMS', cost: '80.00' }],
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
    expect(screen.getByLabelText('Position 1')).toHaveValue('Interior Firefighter');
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
    expect(screen.getByRole('alert')).toHaveTextContent('Name the position each price is for, or remove the row.');
  });

  it('refuses a position priced twice', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(priced, onSave);

    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await user.type(screen.getByLabelText('Position 2'), 'interior firefighter');
    await user.type(screen.getByLabelText('Price for position 2'), '1');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(screen.getByText('interior firefighter is priced more than once.')).toBeInTheDocument();
    // An edit saves the other fields and leaves the refused one as stored.
    const payload = onSave.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(payload?.position_costs).toBeUndefined();
  });

  it('resends an untouched price with its position id, and a retyped one without', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(
      {
        ...priced,
        position_costs: [...priced.position_costs, { position_id: 'pos-ems', position: 'EMS', cost: '80.00' }],
      },
      onSave
    );

    const second = screen.getByLabelText('Position 2');
    await user.clear(second);
    await user.type(second, 'Driver');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        position_costs: [
          { position_id: 'pos-ff', position: 'Interior Firefighter', cost: '425.50' },
          { position: 'Driver', cost: '80.00' },
        ],
      })
    );
  });

  it('marks a price whose position was removed, and sends a retyped one by name', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderForm(
      {
        ...priced,
        position_costs: [{ position_id: 'pos-gone', position: 'Hazmat', cost: '60.00', position_removed: true }],
      },
      onSave
    );

    const field = screen.getByLabelText('Position 1');
    expect(field).toHaveAccessibleDescription(
      'Hazmat is no longer a position. Remove this price, or type the position it is for.'
    );

    await user.clear(field);
    await user.type(field, 'Driver');
    expect(screen.queryByText(/is no longer a position/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ position_costs: [{ position: 'Driver', cost: '60.00' }] })
    );
  });

  it('on an edit, keeps the stored prices the server refuses and saves the rest', async () => {
    const user = userEvent.setup();
    const onSave = vi
      .fn()
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'position_costs.1.position', message: "No position named 'EMSS'" }] },
        },
      })
      .mockResolvedValue(undefined);
    renderForm(priced, onSave);

    await user.clear(screen.getByLabelText(/^Cost per visit/));
    await user.type(screen.getByLabelText(/^Cost per visit/), '175');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await user.type(screen.getByLabelText('Position 2'), 'EMSS');
    await user.type(screen.getByLabelText('Price for position 2'), '90');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText(/No position named 'EMSS'/)).toBeInTheDocument();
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
        data: { detail: [{ field: 'position_costs.0.position', message: "No position named 'Nobody'" }] },
      },
    });
    renderWithRouter(<ScreeningRequirementForm requirement={null} onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Name *'), 'Physical');
    await user.click(screen.getByRole('button', { name: 'Add a position price' }));
    await user.type(screen.getByLabelText('Position 1'), 'Nobody');
    await user.type(screen.getByLabelText('Price for position 1'), '1');
    await user.click(screen.getByRole('button', { name: 'Add Requirement' }));

    expect(await screen.findByText(/No position named 'Nobody'/)).toBeInTheDocument();
  });
});
