/**
 * FAC2-8: a record filed under the wrong facility can be moved from the
 * cross-facility Maintenance list. A system belongs to one facility, so a move
 * takes the record's system link off and says so.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { MaintenanceRecord } from '../types';

const record: MaintenanceRecord = {
  id: 'rec-1',
  facilityId: 'fac-2',
  maintenanceTypeId: 'mt-1',
  systemId: 'sys-1',
  isCompleted: false,
  description: 'Replace bay door seal',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

vi.mock('../store/facilitiesStore', () => ({
  useFacilitiesStore: () => ({
    facilities: [
      { id: 'fac-1', name: 'Station 1', isArchived: false },
      { id: 'fac-2', name: 'Old Station', isArchived: true },
    ],
    loadFacilities: vi.fn(),
    loadLookupData: vi.fn(),
  }),
}));
vi.mock('../hooks/useFacilitiesAccess', () => ({
  useFacilitiesAccess: () => ({ canDelete: true, canMaintenance: true }),
}));
vi.mock('../../../services/api', () => ({
  // Read by the Operations section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn(() => Promise.resolve({ configured: false, enabled_modules: [] })),
  },
  facilitiesService: {
    getMaintenancePage: vi.fn(() => Promise.resolve({ items: [record], total: 1, skip: 0, limit: 50 })),
    getMaintenanceTypes: vi.fn(() => Promise.resolve([{ id: 'mt-1', name: 'Door' }])),
    updateMaintenanceRecord: vi.fn(),
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import MaintenanceListPage from './MaintenanceListPage';
import { facilitiesService } from '../../../services/api';

describe('MaintenanceListPage editing a record', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const openEdit = async () => {
    const user = userEvent.setup();
    renderWithRouter(<MaintenanceListPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit record' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Maintenance Record' });
    return { user, dialog, picker: within(dialog).getByRole('combobox', { name: /^Facility/ }) };
  };

  it('moves the record and takes off its system link', async () => {
    const { user, dialog, picker } = await openEdit();
    // An archived facility, which the create picker leaves out, is still the record's.
    expect(picker).toHaveDisplayValue('Old Station');
    expect(within(dialog).queryByText(/Moving it removes that link/)).not.toBeInTheDocument();

    await user.selectOptions(picker, 'Station 1');
    expect(within(dialog).getByText(/Moving it removes that link/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    expect(facilitiesService.updateMaintenanceRecord).toHaveBeenCalledWith(
      'rec-1',
      expect.objectContaining({ facility_id: 'fac-1', system_id: null })
    );
  });

  it('leaves the system alone when the record is not moved', async () => {
    const { user, dialog } = await openEdit();
    await user.type(within(dialog).getByRole('textbox', { name: /^Vendor/ }), 'Door Co');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    expect(facilitiesService.updateMaintenanceRecord).toHaveBeenCalledWith(
      'rec-1',
      expect.not.objectContaining({ system_id: null })
    );
  });

  it('keeps the system link when the facility is left blank', async () => {
    const { user, dialog, picker } = await openEdit();
    await user.selectOptions(picker, '');
    await user.type(within(dialog).getByRole('textbox', { name: /^Vendor/ }), 'Door Co');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    const body = vi.mocked(facilitiesService.updateMaintenanceRecord).mock.calls[0]?.[1];
    expect(body).toMatchObject({ vendor: 'Door Co' });
    expect(body).not.toHaveProperty('facility_id');
    expect(body).not.toHaveProperty('system_id');
  });

  it('keeps the system link when the server refuses the new facility', async () => {
    vi.mocked(facilitiesService.updateMaintenanceRecord).mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ loc: ['body', 'facility_id'], msg: 'Not a facility' }] } },
    });
    const { user, dialog, picker } = await openEdit();
    await user.selectOptions(picker, 'Station 1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    const resent = vi.mocked(facilitiesService.updateMaintenanceRecord).mock.calls[1]?.[1];
    expect(resent).toBeDefined();
    expect(resent).not.toHaveProperty('system_id');
  });

  it('still offers the picker when creating', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MaintenanceListPage />);
    await user.click(await screen.findByRole('button', { name: /New Record/ }));

    const dialog = await screen.findByRole('dialog', { name: 'New Maintenance Record' });
    expect(within(dialog).getByRole('combobox', { name: /^Facility/ })).toBeInTheDocument();
  });
});
