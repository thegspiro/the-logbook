/**
 * FAC2-8, the inspection half: an inspection filed under the wrong facility
 * can be moved from the cross-facility Inspections list.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { Inspection } from '../types';

const inspection: Inspection = {
  id: 'insp-1',
  facilityId: 'fac-2',
  inspectionType: 'fire',
  title: 'Annual fire inspection',
  inspectionDate: '2026-11-01',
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
  useFacilitiesAccess: () => ({ canCreateSubresources: true, canEdit: true, canDelete: true }),
}));
vi.mock('../../../services/api', () => ({
  organizationService: {
    getEnabledModules: vi.fn(() => Promise.resolve({ configured: false, enabled_modules: [] })),
  },
  facilitiesService: {
    getInspectionsPage: vi.fn(() => Promise.resolve({ items: [inspection], total: 1, skip: 0, limit: 50 })),
    updateInspection: vi.fn(),
    createInspection: vi.fn(),
    deleteInspection: vi.fn(),
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import InspectionsListPage from './InspectionsListPage';
import { facilitiesService } from '../../../services/api';

describe('InspectionsListPage editing an inspection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('moves the inspection to another facility', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InspectionsListPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit inspection' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit Inspection' });
    const picker = within(dialog).getByRole('combobox', { name: /^Facility/ });
    expect(picker).toHaveDisplayValue('Old Station');
    await user.selectOptions(picker, 'Station 1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    expect(facilitiesService.updateInspection).toHaveBeenCalledWith(
      'insp-1',
      expect.objectContaining({ facility_id: 'fac-1' })
    );
  });

  it('still offers the picker when creating', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InspectionsListPage />);
    await user.click(await screen.findByRole('button', { name: /New Inspection/ }));

    const dialog = await screen.findByRole('dialog', { name: 'New Inspection' });
    expect(within(dialog).getByRole('combobox', { name: /^Facility/ })).toBeInTheDocument();
  });
});
