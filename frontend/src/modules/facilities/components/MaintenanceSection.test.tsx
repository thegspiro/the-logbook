import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';

const getMaintenancePage = vi.fn();
const getMaintenanceTypes = vi.fn();
const updateMaintenanceRecord = vi.fn();

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getMaintenancePage: (...args: unknown[]) => getMaintenancePage(...args) as unknown,
    getMaintenanceTypes: (...args: unknown[]) => getMaintenanceTypes(...args) as unknown,
    updateMaintenanceRecord: (...args: unknown[]) => updateMaintenanceRecord(...args) as unknown,
    createMaintenanceRecord: vi.fn(),
    deleteMaintenanceRecord: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import MaintenanceSection from './MaintenanceSection';

const pending = {
  id: 'rec-1',
  facilityId: 'facility-1',
  description: 'Bay door repair',
  isCompleted: false,
  createdAt: '2026-10-20T12:00:00Z',
  updatedAt: '2026-10-20T12:00:00Z',
};

describe('MaintenanceSection dates', () => {
  it('says that the date on a row is when the work is scheduled', async () => {
    getMaintenancePage.mockReset();
    getMaintenancePage.mockResolvedValue({
      items: [{ ...pending, scheduledDate: '2026-11-02' }],
      total: 1,
      skip: 0,
      limit: 50,
    });
    getMaintenanceTypes.mockReset();
    getMaintenanceTypes.mockResolvedValue([]);
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete={false} />);

    expect(await screen.findByText(/^Scheduled .*2026/)).toBeInTheDocument();
  });
});

describe('MaintenanceSection marking a record completed', () => {
  beforeEach(() => {
    getMaintenancePage.mockReset();
    getMaintenanceTypes.mockReset();
    updateMaintenanceRecord.mockReset();
    getMaintenancePage.mockResolvedValue({ items: [pending], total: 1, skip: 0, limit: 50 });
    getMaintenanceTypes.mockResolvedValue([]);
  });

  it('sends one PATCH for a double tap and disables the button while it is in flight', async () => {
    let answer: (value: unknown) => void = () => {};
    updateMaintenanceRecord.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete={false} />);
    const button = await screen.findByRole('button', { name: 'Mark completed' });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(updateMaintenanceRecord).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Mark completed' })).toBeDisabled();

    getMaintenancePage.mockResolvedValue({ items: [{ ...pending, isCompleted: true }], total: 1, skip: 0, limit: 50 });
    answer({ ...pending, isCompleted: true });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument());
    expect(updateMaintenanceRecord).toHaveBeenCalledTimes(1);
  });
});

describe('MaintenanceSection list', () => {
  beforeEach(() => {
    getMaintenancePage.mockReset();
    getMaintenanceTypes.mockReset();
    getMaintenanceTypes.mockResolvedValue([]);
  });

  it('shows a Decimal cost, which arrives as a string, as currency', async () => {
    getMaintenancePage.mockResolvedValue({ items: [{ ...pending, cost: '1250.5' }], total: 1, skip: 0, limit: 50 });
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete />);
    const cost = await screen.findByText('$1,250.50');
    // An icon here would draw a second "$" beside the formatted amount.
    expect(cost.querySelector('.lucide-dollar-sign')).toBeNull();
  });

  it('says a failed load in an alert with Try again, and retries', async () => {
    getMaintenancePage.mockRejectedValueOnce(new Error('Network Error'));
    getMaintenancePage.mockResolvedValue({ items: [pending], total: 1, skip: 0, limit: 50 });
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load maintenance records');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Bay door repair')).toBeInTheDocument();
  });

  it('marks the chosen status filter pressed', async () => {
    getMaintenancePage.mockResolvedValue({ items: [pending], total: 1, skip: 0, limit: 50 });
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete />);
    await screen.findByText('Bay door repair');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Edit record' })).toHaveClass('touch-target-phone');
    expect(screen.getByRole('button', { name: 'Delete record' })).toHaveClass('touch-target-phone');
    fireEvent.click(screen.getByRole('button', { name: 'Overdue' }));
    expect(screen.getByRole('button', { name: 'Overdue' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('MaintenanceSection maintenance types in the dialog', () => {
  beforeEach(() => {
    getMaintenancePage.mockReset();
    getMaintenanceTypes.mockReset();
    getMaintenancePage.mockResolvedValue({ items: [pending], total: 1, skip: 0, limit: 50 });
  });

  it('says the types failed to load, rather than that none are set up, and retries', async () => {
    getMaintenanceTypes.mockRejectedValueOnce(new Error('Network Error'));
    getMaintenanceTypes.mockResolvedValue([{ id: 'mt-1', name: 'Roof Inspection' }]);
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete />);
    fireEvent.click(await screen.findByRole('button', { name: /New Record/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Failed to load maintenance types');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByRole('option', { name: 'Roof Inspection' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(getMaintenanceTypes).toHaveBeenCalledTimes(2);
  });

  it('keeps a deactivated type selected when editing a record that uses it', async () => {
    getMaintenanceTypes.mockResolvedValue([{ id: 'mt-1', name: 'Roof Inspection' }]);
    getMaintenancePage.mockResolvedValue({
      items: [{ ...pending, maintenanceTypeId: 'mt-old', maintenanceType: { id: 'mt-old', name: 'Boiler Flush' } }],
      total: 1,
      skip: 0,
      limit: 50,
    });
    renderWithRouter(<MaintenanceSection facilityId="facility-1" canEdit canDelete />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit record' }));

    const select = within(screen.getByRole('dialog')).getByRole('combobox', { name: /^Maintenance Type/ });
    await waitFor(() => expect(select).toHaveValue('mt-old'));
    expect(within(select).getByRole('option', { name: /Boiler Flush/ })).toBeInTheDocument();
  });
});
