/**
 * The dashboard's facility "Maintenance due" tile links here as ?status=due
 * (DASH-39). The page used to accept only all/pending/completed/overdue, so the
 * tile's number had no list that agreed with it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';

const mockUseMaintenanceForm = vi.fn();
let mockStatusFilter = 'all';
let mockRecords: unknown[] = [];
let mockCompletingIds: ReadonlySet<string> = new Set();
let mockLoadError = false;
const mockReload = vi.fn();
const mockSetStatusFilter = vi.fn();

vi.mock('../store/facilitiesStore', () => ({
  useFacilitiesStore: () => ({
    facilities: [{ id: 'fac-1', name: 'Station 1' }],
    loadFacilities: vi.fn(),
    loadLookupData: vi.fn(),
  }),
}));

let mockAccess = { canDelete: false, canMaintenance: false };
vi.mock('../hooks/useFacilitiesAccess', () => ({
  useFacilitiesAccess: () => mockAccess,
}));

vi.mock('../hooks/useMaintenanceForm', () => ({
  useMaintenanceForm: (options: unknown) => {
    mockUseMaintenanceForm(options);
    return {
      records: mockRecords,
      page: 1,
      setPage: vi.fn(),
      total: 0,
      pageSize: 50,
      maintenanceTypes: [],
      isLoading: false,
      loadError: mockLoadError,
      reload: mockReload,
      searchQuery: '',
      setSearchQuery: vi.fn(),
      statusFilter: mockStatusFilter,
      setStatusFilter: mockSetStatusFilter,
      showModal: false,
      setShowModal: vi.fn(),
      editingRecord: null,
      isSaving: false,
      formData: {},
      setFormData: vi.fn(),
      openCreate: vi.fn(),
      openEdit: vi.fn(),
      handleSave: vi.fn(),
      handleComplete: vi.fn(),
      completingIds: mockCompletingIds,
      handleDelete: vi.fn(),
    };
  },
}));

import MaintenanceListPage from './MaintenanceListPage';

describe('MaintenanceListPage status from the URL', () => {
  beforeEach(() => {
    mockUseMaintenanceForm.mockReset();
    mockStatusFilter = 'all';
    mockRecords = [];
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('opens on the due-soon filter the dashboard tile links to, and says what it holds', () => {
    window.history.pushState({}, '', '/facilities/maintenance?status=due');
    mockStatusFilter = 'due';

    renderWithRouter(<MaintenanceListPage />);

    expect(mockUseMaintenanceForm).toHaveBeenLastCalledWith({
      initialStatusFilter: 'due',
      idPrefix: 'maintenance-list',
    });
    expect(screen.getByRole('button', { name: 'Due soon' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Open work due in the next 30 days/)).toBeInTheDocument();
  });

  it('still opens on the overdue filter', () => {
    window.history.pushState({}, '', '/facilities/maintenance?status=overdue');

    renderWithRouter(<MaintenanceListPage />);

    expect(mockUseMaintenanceForm).toHaveBeenLastCalledWith({
      initialStatusFilter: 'overdue',
      idPrefix: 'maintenance-list',
    });
  });

  it('follows a link opened while the page is showing', () => {
    window.history.pushState({}, '', '/facilities/maintenance?status=overdue');
    renderWithRouter(<MaintenanceListPage />);

    act(() => {
      window.history.pushState({}, '', '/facilities/maintenance');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(mockSetStatusFilter).toHaveBeenLastCalledWith('all');
  });

  it('ignores a status it does not know', () => {
    window.history.pushState({}, '', '/facilities/maintenance?status=soonish');

    renderWithRouter(<MaintenanceListPage />);

    expect(mockUseMaintenanceForm).toHaveBeenLastCalledWith({
      initialStatusFilter: 'all',
      idPrefix: 'maintenance-list',
    });
    expect(screen.queryByText(/Open work due in the next 30 days/)).not.toBeInTheDocument();
  });
});

describe('MaintenanceListPage record cost', () => {
  beforeEach(() => {
    mockUseMaintenanceForm.mockReset();
    mockStatusFilter = 'all';
    mockRecords = [];
  });

  // The cost was printed as "$" + formatNumber(cost), which drops trailing
  // zeros: a $184.50 invoice read "$184.5".
  it('shows a cost as currency, cents included', () => {
    mockRecords = [
      {
        id: 'fmr-1',
        facilityId: 'fac-1',
        description: 'HVAC filter replacement',
        isCompleted: true,
        completedDate: '2026-11-02',
        cost: 184.5,
        createdAt: '2026-10-20T12:00:00Z',
        updatedAt: '2026-11-02T12:00:00Z',
      },
    ];

    renderWithRouter(<MaintenanceListPage />);

    const cost = screen.getByText('$184.50');
    // An icon here would draw a second "$" beside the formatted amount.
    expect(cost.querySelector('.lucide-dollar-sign')).toBeNull();
    expect(screen.queryByText('$184.5')).not.toBeInTheDocument();
  });
});

// App review B4 pass 7, FAC2-18: Delete sat inside the maintenance-grant
// block, so a role holding only facilities.delete, which the DELETE route
// accepts, was offered nothing.
describe('MaintenanceListPage actions by grant', () => {
  const record = {
    id: 'fmr-1',
    facilityId: 'fac-1',
    description: 'Bay door repair',
    isCompleted: false,
    createdAt: '2026-10-20T12:00:00Z',
    updatedAt: '2026-10-20T12:00:00Z',
  };

  beforeEach(() => {
    mockUseMaintenanceForm.mockReset();
    mockStatusFilter = 'all';
    mockRecords = [record];
  });

  afterEach(() => {
    mockAccess = { canDelete: false, canMaintenance: false };
    mockCompletingIds = new Set();
  });

  it('disables Mark completed while that record is being completed', () => {
    mockAccess = { canDelete: false, canMaintenance: true };
    mockCompletingIds = new Set(['fmr-1']);
    renderWithRouter(<MaintenanceListPage />);

    expect(screen.getByRole('button', { name: 'Mark completed' })).toBeDisabled();
  });

  it('offers Delete, and only Delete, to a delete-only role', () => {
    mockAccess = { canDelete: true, canMaintenance: false };
    renderWithRouter(<MaintenanceListPage />);

    expect(screen.getByRole('button', { name: 'Delete record' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit record' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument();
  });

  it('still offers Edit and Mark completed to the maintenance grant', () => {
    mockAccess = { canDelete: false, canMaintenance: true };
    renderWithRouter(<MaintenanceListPage />);

    expect(screen.getByRole('button', { name: 'Edit record' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete record' })).not.toBeInTheDocument();
  });
});

describe('MaintenanceListPage when the load fails', () => {
  beforeEach(() => {
    mockUseMaintenanceForm.mockReset();
    mockReload.mockReset();
    mockStatusFilter = 'all';
    mockRecords = [];
    mockLoadError = true;
  });

  afterEach(() => {
    mockLoadError = false;
  });

  it('says so in an alert, with Try again reloading the list', () => {
    renderWithRouter(<MaintenanceListPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load maintenance records.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mockReload).toHaveBeenCalledTimes(1);
  });
});
