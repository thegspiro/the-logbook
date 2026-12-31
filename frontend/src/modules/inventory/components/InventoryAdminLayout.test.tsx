import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';

const mockCheckPermission = vi.fn();
const mockGetSummary = vi.fn();
const mockGetLowStockItems = vi.fn();
const mockGetAdminHubSummary = vi.fn();
const mockIsModuleOn = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    getLowStockItems: (...args: unknown[]) => mockGetLowStockItems(...args) as unknown,
    getSetupStatus: () => Promise.resolve({ rooms: 1, storage_areas: 1, categories: 1, items: 1, is_complete: true }),
    getMaintenanceDueItems: () => Promise.resolve([]),
    getReorderRequests: () => Promise.resolve([]),
    getMembersSummary: () => Promise.resolve({ members: [], total: 0 }),
  },
}));

vi.mock('../../../services/medicalSuppliesService', () => ({
  medicalSuppliesService: {
    getSummary: () =>
      Promise.resolve({ total_items: 0, expiring_soon: 0, expired: 0, low_stock: 0, expiring_within_days: 30 }),
  },
}));

vi.mock('../../../services/adminHubService', () => ({
  adminHubService: {
    getSummary: (...args: unknown[]) => mockGetAdminHubSummary(...args) as unknown,
  },
}));

const mockUser: { current: unknown } = { current: null };
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: unknown }) => unknown) =>
    selector({
      checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean,
      user: mockUser.current,
    }),
}));

vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isLoading: false,
    isModuleOn: (...args: unknown[]) => mockIsModuleOn(...args) as boolean,
  }),
}));

import { InventoryAdminLayout } from './InventoryAdminLayout';
import { useInventoryAdminShell } from './inventoryAdminShell';

const SubPage = () => {
  const shell = useInventoryAdminShell();
  return <p>{shell ? 'inside the admin header' : 'on its own'}</p>;
};

const renderAt = (url: string) => {
  window.history.pushState({}, '', url);
  return renderWithRouter(
    <InventoryAdminLayout>
      <SubPage />
    </InventoryAdminLayout>
  );
};

describe('InventoryAdminLayout', () => {
  beforeEach(() => {
    mockUser.current = null;
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
    mockGetSummary.mockReset();
    mockGetSummary.mockResolvedValue({
      total_items: 10,
      items_by_type: {},
      non_medical_items: 10,
      items_by_status: {},
      active_checkouts: 0,
      overdue_checkouts: 0,
      maintenance_due_count: 0,
    });
    mockGetLowStockItems.mockReset();
    mockGetLowStockItems.mockResolvedValue(
      ['a', 'b', 'c', 'd'].map((id) => ({ category_id: id, category_name: id, current_stock: 1, threshold: 5 }))
    );
    mockGetAdminHubSummary.mockReset();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'inventory',
      generatedAt: '2026-10-24T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
  });

  it('draws the hub header around a sub-page and marks where it is', async () => {
    renderAt('/inventory/admin/reorder');

    expect(screen.getByRole('heading', { level: 1, name: 'Inventory Administration' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Catalog' })).toHaveAttribute('aria-selected', 'true');
    const strip = screen.getByRole('navigation', { name: 'Catalog pages' });
    expect(within(strip).getByRole('link', { name: /^Reorder Requests/ })).toHaveAttribute('aria-current', 'page');
    expect(within(strip).getByRole('link', { name: /^Vendors/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('inside the admin header')).toBeInTheDocument();
  });

  it('lists only the pages a shared station opens', () => {
    mockUser.current = { station: { id: 's-1', name: 'Supply room', areas: ['inventory'] } };
    renderAt('/inventory/admin/nfc/enroll');

    expect(screen.getByRole('link', { name: /^Shelf Audit/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Import/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Department Store' })).not.toBeInTheDocument();
  });

  it('labels the page body as the selected area’s panel', () => {
    renderAt('/inventory/admin/reorder');

    const tab = screen.getByRole('tab', { name: 'Catalog' });
    const panel = screen.getByRole('tabpanel');
    expect(tab).toHaveAttribute('aria-controls', panel.id);
    expect(within(panel).getByText('inside the admin header')).toBeInTheDocument();
  });

  it('badges a page with the work waiting on it', async () => {
    renderAt('/inventory/admin/reorder');

    const reorder = screen.getByRole('link', { name: /^Reorder Requests/ });
    expect(await within(reorder).findByText('4')).toBeInTheDocument();
    expect(reorder).toHaveTextContent('need attention');
    expect(screen.getByRole('link', { name: /^Vendors/ })).not.toHaveTextContent('need attention');
  });

  it('offers the counts refresh on the Overview only, where the counts are shown', async () => {
    renderAt('/inventory/admin/reorder');
    await waitFor(() => expect(mockGetSummary).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Refresh inventory counts' })).not.toBeInTheDocument();
  });

  it('gives a viewer the hub refuses the page and a trail, without the header', () => {
    // A checklist reader opening Check Reports passes that route's gate but not
    // the hub's: the header's Overview would refuse them.
    mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_view');
    renderAt('/inventory/admin/checklists/reports');

    expect(screen.queryByRole('heading', { name: 'Inventory Administration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toBeInTheDocument();
    expect(screen.getByText('inside the admin header')).toBeInTheDocument();
  });

  it('asks for no inventory figures on behalf of that viewer', () => {
    mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_view');
    renderAt('/inventory/admin/checklists/reports');

    expect(mockGetSummary).not.toHaveBeenCalled();
    expect(mockGetAdminHubSummary).not.toHaveBeenCalled();
  });
});
