import { fireEvent, screen, waitFor } from '@testing-library/react';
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
