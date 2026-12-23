import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { IssuanceChargeListItem } from '../services/eventServices';

const mockGetCharges = vi.fn();
const mockUpdateIssuanceCharge = vi.fn();

vi.mock('../services/inventoryService', () => ({
  inventoryService: {
    getCharges: (...a: unknown[]) => mockGetCharges(...a) as unknown,
    updateIssuanceCharge: (...a: unknown[]) => mockUpdateIssuanceCharge(...a) as unknown,
  },
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import ChargeManagementPanel from './ChargeManagementPanel';

function firstOf(elements: HTMLElement[]): HTMLElement {
  const [head] = elements;
  if (!head) throw new Error('expected at least one matching element');
  return head;
}

const pending: IssuanceChargeListItem = {
  issuance_id: 'is-1',
  item_id: 'it-1',
  item_name: 'Nitrile Gloves',
  user_id: 'u-1',
  user_name: 'Jordan Avery',
  quantity_issued: 1,
  issued_at: '2026-09-29T19:46:04Z',
  returned_at: '2026-09-29T22:47:20Z',
  is_returned: true,
  return_condition: 'damaged',
  charge_status: 'pending',
};

describe('ChargeManagementPanel', () => {
  beforeEach(() => {
    mockGetCharges.mockReset();
    mockGetCharges.mockResolvedValue({
      items: [pending],
      total: 1,
      total_pending: 0,
      total_charged: 0,
      total_waived: 0,
    });
    mockUpdateIssuanceCharge.mockReset();
    mockUpdateIssuanceCharge.mockResolvedValue({});
  });

  it("suggests today's value for units that were not returned", async () => {
    mockGetCharges.mockResolvedValue({
      items: [{ ...pending, quantity_issued: 2, is_returned: false, unit_cost_at_issuance: 30, suggested_charge: 24 }],
      total: 1,
      total_pending: 24,
      total_charged: 0,
      total_waived: 0,
    });
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');
    await user.click(firstOf(screen.getAllByRole('button', { name: 'Charge' })));

    const dialog = screen.getByRole('dialog', { name: 'Apply Charge' });
    expect(within(dialog).getByRole('spinbutton', { name: 'Charge Amount ($)' })).toHaveValue(24);
    expect(dialog).toHaveTextContent("today's value: $24.00");
    expect(dialog).toHaveTextContent('Cost when issued: $60.00');
  });

  // A blank or $0 amount was applied as "charged $0.00".
  it('applies a charge only for an amount above $0, and names its dialog', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');

    // The desktop table and the phone cards are both in the DOM.
    await user.click(firstOf(screen.getAllByRole('button', { name: 'Charge' })));
    const dialog = screen.getByRole('dialog', { name: 'Apply Charge' });
    const amount = within(dialog).getByRole('spinbutton', { name: 'Charge Amount ($)' });
    const apply = within(dialog).getByRole('button', { name: 'Apply Charge' });

    expect(apply).toBeDisabled();
    expect(amount).toHaveAccessibleDescription(/waive the charge instead/);
    await user.type(amount, '0');
    expect(apply).toBeDisabled();

    await user.clear(amount);
    await user.type(amount, '12.50');
    await user.click(apply);

    await waitFor(() => expect(mockUpdateIssuanceCharge).toHaveBeenCalledWith('is-1', 'charged', 12.5));
  });

  // INV2-63: an applied charge can be taken back, with a reason.
  it('reverses an applied charge only with a reason', async () => {
    mockGetCharges.mockResolvedValue({
      items: [{ ...pending, charge_status: 'charged', charge_amount: 45 }],
      total: 1,
      total_pending: 0,
      total_charged: 45,
      total_waived: 0,
    });
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');

    await user.click(firstOf(screen.getAllByRole('button', { name: 'Reverse charge' })));
    const dialog = screen.getByRole('dialog', { name: 'Reverse Charge' });
    expect(within(dialog).getByText(/takes back the \$45\.00 charge.*audit log/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Reverse Charge' });
    expect(confirm).toBeDisabled();

    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), ' Wrong member ');
    await user.click(confirm);

    await waitFor(() =>
      expect(mockUpdateIssuanceCharge).toHaveBeenCalledWith('is-1', 'pending', undefined, 'Wrong member', 45)
    );
  });

  it('shows the charge that replaced the one being reversed, and keeps the reason', async () => {
    const page = (charge_status: string, charge_amount: number | undefined) => ({
      items: [{ ...pending, charge_status, charge_amount }],
      total: 1,
      total_pending: 0,
      total_charged: 0,
      total_waived: 0,
    });
    const changed = { response: { status: 409, data: { detail: 'This charge changed to $60.00.' } } };
    mockGetCharges.mockResolvedValue(page('charged', 45));
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');
    await user.click(firstOf(screen.getAllByRole('button', { name: 'Reverse charge' })));
    await user.type(screen.getByRole('textbox', { name: /Reason/ }), 'Wrong member');

    mockUpdateIssuanceCharge.mockRejectedValue(changed);
    mockGetCharges.mockResolvedValue(page('charged', 60));
    await user.click(screen.getByRole('button', { name: 'Reverse Charge' }));
    expect(await screen.findByText(/takes back the \$60\.00 charge/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Reason/ })).toHaveValue('Wrong member');

    // Reversed by the other officer meanwhile: nothing is left to take back.
    mockGetCharges.mockResolvedValue(page('pending', undefined));
    await user.click(screen.getByRole('button', { name: 'Reverse Charge' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockUpdateIssuanceCharge).toHaveBeenLastCalledWith('is-1', 'pending', undefined, 'Wrong member', 60);
  });

  // `out_of_service` has two underscores; replacing only the first showed
  // "out of_service" in the Condition column and in the charge dialog.
  it('shows every word of a multi-word return condition', async () => {
    mockGetCharges.mockResolvedValue({
      items: [{ ...pending, return_condition: 'out_of_service' }],
      total: 1,
      total_pending: 0,
      total_charged: 0,
      total_waived: 0,
    });
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');

    expect(screen.getAllByText('Out of service').length).toBeGreaterThan(0);
    expect(screen.queryByText(/of_service/)).not.toBeInTheDocument();

    await user.click(firstOf(screen.getAllByRole('button', { name: 'Charge' })));
    const dialog = screen.getByRole('dialog', { name: 'Apply Charge' });
    expect(within(dialog).getByText('Returned in out of service condition')).toBeInTheDocument();
  });

  it('keeps the department totals when the list is filtered', async () => {
    mockGetCharges.mockImplementation((status?: string) =>
      Promise.resolve({
        items: [pending, { ...pending, issuance_id: 'is-2', item_name: 'Coat', charge_status: 'charged' }].filter(
          (i) => !status || i.charge_status === status
        ),
        total_pending: status === 'charged' ? 0 : 40,
        total_charged: 90,
        total_waived: status ? 0 : 1,
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<ChargeManagementPanel />);
    await screen.findAllByText('Nitrile Gloves');
    await user.selectOptions(screen.getByRole('combobox', { name: /Filter/ }), 'charged');

    await waitFor(() => expect(screen.queryByText('Nitrile Gloves')).not.toBeInTheDocument());
    expect((await screen.findAllByText('Coat'))[0]).toBeInTheDocument();
    expect(screen.getByText('$40.00')).toBeInTheDocument();
    expect(screen.getByText('1 charge')).toBeInTheDocument();
  });

  it('shows no amount owed on a waived charge, and its status in words', async () => {
    mockGetCharges.mockResolvedValue({
      items: [{ ...pending, charge_status: 'waived', unit_cost_at_issuance: 75 }],
      total_pending: 0,
      total_charged: 0,
      total_waived: 1,
    });
    renderWithRouter(<ChargeManagementPanel />);

    expect((await screen.findAllByText('Waived', { selector: 'span.rounded-full' }))[0]).toBeInTheDocument();
    expect(screen.queryByText('$75.00')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Issued' })).toBeInTheDocument();
  });

  it('says the charges failed to load instead of reading as empty', async () => {
    mockGetCharges.mockRejectedValue(new Error('down'));
    renderWithRouter(<ChargeManagementPanel />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('No charge records found.')).not.toBeInTheDocument();
  });
});
