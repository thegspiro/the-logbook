import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGetSummary = vi.fn();
const mockGetLowStockItems = vi.fn();
const mockGetReturnRequests = vi.fn();
const mockGetEquipmentRequests = vi.fn();
const mockGetMembersSummary = vi.fn();
const mockGetSetupStatus = vi.fn();
const mockGetOverdueCheckouts = vi.fn();
const mockGetMaintenanceDueItems = vi.fn();
const mockGetWriteOffRequests = vi.fn();
const mockGetReorderRequests = vi.fn();
const mockGetDepartureClearances = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    getLowStockItems: (...args: unknown[]) => mockGetLowStockItems(...args) as unknown,
    getReturnRequests: (...args: unknown[]) => mockGetReturnRequests(...args) as unknown,
    getEquipmentRequests: (...args: unknown[]) => mockGetEquipmentRequests(...args) as unknown,
    getMembersSummary: (...args: unknown[]) => mockGetMembersSummary(...args) as unknown,
    getSetupStatus: (...args: unknown[]) => mockGetSetupStatus(...args) as unknown,
    getOverdueCheckouts: (...args: unknown[]) => mockGetOverdueCheckouts(...args) as unknown,
    getMaintenanceDueItems: (...args: unknown[]) => mockGetMaintenanceDueItems(...args) as unknown,
    getWriteOffRequests: (...args: unknown[]) => mockGetWriteOffRequests(...args) as unknown,
    getReorderRequests: (...args: unknown[]) => mockGetReorderRequests(...args) as unknown,
    getDepartureClearances: (...args: unknown[]) => mockGetDepartureClearances(...args) as unknown,
  },
}));

const mockGetMedicalSummary = vi.fn();
vi.mock('../../../services/medicalSuppliesService', () => ({
  medicalSuppliesService: {
    getSummary: (...args: unknown[]) => mockGetMedicalSummary(...args) as unknown,
  },
}));

const mockGetAdminHubSummary = vi.fn();
vi.mock('../../../services/adminHubService', () => ({
  adminHubService: {
    getSummary: (...args: unknown[]) => mockGetAdminHubSummary(...args) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean }),
}));

// The hook reads organizationService from the same module mocked above, so it
// is stubbed here rather than left to resolve against a partial mock.
const mockIsModuleOn = vi.fn();
const mockModulesLoading = vi.fn();
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isLoading: mockModulesLoading() as boolean,
    isModuleOn: (...args: unknown[]) => mockIsModuleOn(...args) as boolean,
  }),
}));

import { InventoryAdminHub } from './InventoryAdminHub';

const mockSummary = {
  total_items: 150,
  items_by_type: { ppe: 62, uniform: 45, tool: 20 },
  non_medical_items: 127,
  items_by_status: { available: 80, assigned: 40, checked_out: 20, in_maintenance: 5, retired: 5 },
  active_checkouts: 20,
  overdue_checkouts: 3,
  maintenance_due_count: 7,
};

const mockLowStockAlerts = [
  { category_id: 'cat-1', category_name: 'Turnout Gear', current_stock: 2, threshold: 5 },
  { category_id: 'cat-2', category_name: 'Helmets', current_stock: 1, threshold: 3 },
];

describe('InventoryAdminHub', () => {
  beforeEach(() => {
    // Choosing an area navigates, and BrowserRouter reads the real location,
    // so a test that clicked one would otherwise hand its URL to the next.
    window.history.pushState({}, '', '/inventory/admin');
    vi.clearAllMocks();
    mockGetSummary.mockResolvedValue(mockSummary);
    mockGetLowStockItems.mockResolvedValue(mockLowStockAlerts);
    mockGetReturnRequests.mockResolvedValue([]);
    mockGetEquipmentRequests.mockResolvedValue({ requests: [], total: 0 });
    mockGetMembersSummary.mockResolvedValue({ members: [], total: 0 });
    mockGetSetupStatus.mockResolvedValue({
      rooms: 3,
      storage_areas: 8,
      categories: 6,
      items: 150,
      is_complete: true,
    });
    mockGetOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 0 });
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetWriteOffRequests.mockResolvedValue([]);
    mockGetReorderRequests.mockResolvedValue([]);
    mockGetDepartureClearances.mockResolvedValue({ clearances: [], total: 0 });
    mockCheckPermission.mockReturnValue(true);
    mockIsModuleOn.mockReturnValue(true);
    mockModulesLoading.mockReset();
    mockModulesLoading.mockReturnValue(false);
    mockGetMedicalSummary.mockResolvedValue({
      total_items: 88,
      expiring_soon: 7,
      expired: 1,
      low_stock: 2,
      expiring_within_days: 30,
    });
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'inventory',
      generatedAt: '2026-08-23T12:00:00Z',
      timezone: 'UTC',
      metrics: [
        { key: 'items_tracked', label: 'Items tracked', value: '150', context: 'in service', fixed: false },
        {
          key: 'issued_to_members',
          label: 'Issued to members',
          value: '40',
          context: 'held by 12 members',
          fixed: false,
        },
        { key: 'out_for_repair', label: 'Out for repair', value: '5', context: 'in maintenance', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '1', context: 'nothing waiting', fixed: true },
      ],
      attention: [
        {
          key: 'below_par',
          title: '2 items below par level',
          detail: 'reorder before the next issue',
          actionLabel: 'Build order',
          href: '/inventory/admin/reorder',
          severity: 'warning',
          count: 2,
          oldestAgeDays: null,
        },
      ],
    });
  });

  it('renders the page title', async () => {
    renderWithRouter(<InventoryAdminHub />);
    // By role, not by text: "the page rendered" means its heading is there, and
    // the frame's breadcrumb trail also carries this module's name. The trail
    // now stops at the parent so the two no longer collide, but a role query
    // says what these assertions mean regardless of what the chrome renders.
    expect(screen.getByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();
    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalledTimes(1);
    });
  });

  // The page's own stat strip and low-stock banner are gone: the frame's four
  // headline metrics and its "Needs attention" queue say the same things once
  // each. Two panels restating one number is the duplication the admin pattern
  // exists to remove.
  it('reports the department totals through the frame’s metrics line', async () => {
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('Items tracked');
    // Scoped to the line: the Items nav card carries the same total, which is
    // the point — one number, stated where each reader is looking.
    const metrics = screen.getByRole('list', { name: 'Headline metrics' });
    expect(within(metrics).getByText('150')).toBeInTheDocument();
    expect(within(metrics).getByText(/^Out for repair/)).toBeInTheDocument();
    expect(screen.queryByText('checked out')).not.toBeInTheDocument();
  });

  it('carries low stock as actionable record-level queue rows', async () => {
    renderWithRouter(<InventoryAdminHub />);
    expect(await screen.findAllByText('Low-stock category')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Open reorders' }).map((link) => link.getAttribute('href'))).toContain(
      '/inventory/admin/reorder?category=cat-1'
    );
    expect(screen.queryByText(/Low Stock Alerts/)).not.toBeInTheDocument();
  });

  it('badges Catalog, and its reorder page, with the number of low categories', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    const area = await screen.findByRole('tab', { name: 'Catalog' });
    await waitFor(() => expect(area).toHaveAccessibleDescription(/2 need attention/));

    await user.click(area);
    const reorder = await screen.findByRole('link', { name: /Reorder Requests/ });
    expect(within(reorder).getByText('2')).toBeInTheDocument();
  });

  it('files every page under an area, listed when the area is chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    const pagesByArea: Record<string, string[]> = {
      Catalog: [
        'All Items',
        'Pool Items',
        'Categories',
        'Variant Groups',
        'Storage Areas',
        'Vendors',
        'Reorder Requests',
      ],
      'Setup & Tools': ['Setup Guide', 'Import'],
    };
    for (const [area, pages] of Object.entries(pagesByArea)) {
      await user.click(screen.getByRole('tab', { name: area }));
      const strip = screen.getByRole('navigation', { name: `${area} pages` });
      for (const page of pages) {
        expect(within(strip).getByRole('link', { name: new RegExp(`^${page}`) })).toBeInTheDocument();
      }
    }
  });

  it('opens an area on its first page, and links each page to its own route', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    await user.click(screen.getByRole('tab', { name: 'Catalog' }));
    expect(window.location.pathname).toBe('/inventory/admin/items');
    const strip = screen.getByRole('navigation', { name: 'Catalog pages' });
    expect(within(strip).getByRole('link', { name: 'All Items' })).toHaveAttribute('href', '/inventory/admin/items');
    expect(within(strip).getByRole('link', { name: 'All Items' })).toHaveAttribute('aria-current', 'page');
    expect(within(strip).getByRole('link', { name: 'Pool Items' })).toHaveAttribute('href', '/inventory/admin/pool');
    // Outside the header's routes, and says so rather than dropping it silently.
    expect(within(strip).getByRole('link', { name: /Storage Areas.*opens its own page/ })).toHaveAttribute(
      'href',
      '/inventory/storage-areas'
    );
  });

  it('refreshes summary when refresh button is clicked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalledTimes(1);
    });
    const refreshButton = screen.getByRole('button', { name: /Refresh/ });
    await user.click(refreshButton);
    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalledTimes(2);
    });
  });

  it('handles API errors gracefully', async () => {
    mockGetSummary.mockRejectedValue(new Error('Network error'));
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    expect(screen.queryByText('available')).not.toBeInTheDocument();
  });

  it('opens the member picker when "Assign to Member" is clicked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Assign to Member/ }));
    await waitFor(() => {
      expect(mockGetMembersSummary).toHaveBeenCalledWith();
    });
    expect(screen.getByLabelText('Search members')).toBeInTheDocument();
  });

  it('hides "Assign to Member" and every card without any grant', async () => {
    // Each card now resolves its own gate, so a caller holding nothing sees
    // an empty body rather than a wall of links that all refuse them.
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<InventoryAdminHub />);
    // Settles on the empty state rather than on the attention queue: the queue
    // is raised only for `inventory.manage` now, so for this viewer -- who
    // holds nothing -- it is deliberately absent and can no longer serve as
    // the anchor. The assertions below are unchanged.
    await screen.findByText('Nothing here for your role');

    expect(screen.queryByRole('button', { name: /Assign to Member/ })).not.toBeInTheDocument();
    expect(screen.queryByText('All Items')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Catalog' })).not.toBeInTheDocument();
  });

  // The store is its own module with its own grant, and this card used to
  // ignore both — it was the one unguarded door into a console a department
  // had never enabled, which is how a store got configured that no member
  // could see in their navigation.
  it('hides the Department Store card when the module is off', async () => {
    mockIsModuleOn.mockImplementation((key: unknown) => key !== 'storefront');
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    expect(screen.queryByText('Department Store')).not.toBeInTheDocument();
    expect(screen.queryByText('Store Overview')).not.toBeInTheDocument();
  });

  it('hides the Department Store card without storefront.manage', async () => {
    mockCheckPermission.mockImplementation((p: unknown) => p !== 'storefront.manage');
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    expect(screen.queryByText('Department Store')).not.toBeInTheDocument();
  });

  it('shows the store area with the module on and the grant held, without leaving the page', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    // Every store page opens the store's own console, so choosing the area only
    // lists them rather than navigating away.
    await user.click(screen.getByRole('tab', { name: 'Department Store' }));
    expect(window.location.pathname).toBe('/inventory/admin');
    expect(screen.getByRole('link', { name: /Store Overview/ })).toHaveAttribute('href', '/inventory/admin/store');
  });

  it('badges each area with the work waiting in it', async () => {
    renderWithRouter(<InventoryAdminHub />);
    // maintenance_due_count 7 in the summary.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Readiness & Compliance' })).toHaveAccessibleDescription(
        /7 need attention/
      )
    );
  });

  it('prompts to finish setup and names what is still missing', async () => {
    mockGetSetupStatus.mockResolvedValue({
      rooms: 2,
      storage_areas: 0,
      categories: 0,
      items: 0,
      is_complete: false,
    });
    renderWithRouter(<InventoryAdminHub />);

    await waitFor(() => {
      expect(screen.getByText('Finish inventory setup')).toBeInTheDocument();
    });
    expect(screen.getByText(/Still to set up: storage areas, categories, items/)).toBeInTheDocument();
  });

  it('hides the setup prompt once every step has records', async () => {
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    expect(screen.queryByText('Finish inventory setup')).not.toBeInTheDocument();
  });

  it('still renders when the setup status call fails', async () => {
    mockGetSetupStatus.mockRejectedValue(new Error('boom'));
    renderWithRouter(<InventoryAdminHub />);

    await waitFor(() => {
      expect(screen.getByText('PPE & Turnout Gear')).toBeInTheDocument();
    });
    expect(screen.queryByText('Finish inventory setup')).not.toBeInTheDocument();
  });

  it('orders safety work first and provides direct actions', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([
      { id: 'maint-1', name: 'SCBA 12', next_inspection_due: '2020-01-01' },
    ]);
    mockGetReorderRequests.mockResolvedValue([
      { id: 'order-1', item_name: 'Boots', status: 'ordered', expected_delivery_date: '2020-01-01' },
    ]);
    renderWithRouter(<InventoryAdminHub />);
    const queue = await screen.findByRole('region', { name: 'Waiting for action' });
    const rows = await within(queue).findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Maintenance due or overdue');
    expect(rows[1]).toHaveTextContent('Overdue purchase delivery');
    expect(within(queue).getByRole('link', { name: 'Receive' })).toHaveAttribute(
      'href',
      '/inventory/admin/reorder?request=order-1'
    );
  });

  // Requests, returns and loans left this queue for the Quartermaster's page.
  it('says how much is waiting on the Quartermaster page, and links there', async () => {
    mockGetEquipmentRequests.mockResolvedValue({ requests: [], total: 4 });
    mockGetOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 2 });
    renderWithRouter(<InventoryAdminHub />);
    expect(await screen.findByText(/^6 things are waiting on the/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Quartermaster page' })).toHaveAttribute(
      'href',
      '/inventory/admin/quartermaster'
    );
  });

  it('gives no Quartermaster count when part of it failed to load', async () => {
    mockGetEquipmentRequests.mockResolvedValue({ requests: [], total: 4 });
    mockGetWriteOffRequests.mockRejectedValue(new Error('offline'));
    renderWithRouter(<InventoryAdminHub />);
    await waitFor(() => expect(mockGetWriteOffRequests).toHaveBeenCalled());
    await screen.findByText('PPE & Turnout Gear');
    expect(screen.getByText(/^Gear requests, returns and loans are on the/)).toBeInTheDocument();
    expect(screen.queryByText(/things are waiting on the/)).not.toBeInTheDocument();
  });

  it('warns and retries when one attention endpoint fails instead of showing zero', async () => {
    mockGetReorderRequests.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    expect(await screen.findByRole('alert')).toHaveTextContent('purchase deliveries');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mockGetReorderRequests).toHaveBeenCalledTimes(2));
  });

  // A 200 whose body is not the declared shape — a captive portal's HTML page —
  // used to be cast straight through: `{}` reached `.clearances.filter` and the
  // whole hub fell to the ErrorBoundary. It is a failed source like any other:
  // named in the banner, with the rest of the page still working.
  it('names a source whose body is malformed instead of crashing on it', async () => {
    mockGetLowStockItems.mockResolvedValue('<html>Sign in to Wi-Fi</html>');
    mockGetMaintenanceDueItems.mockResolvedValue({});
    renderWithRouter(<InventoryAdminHub />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('low stock');
    expect(banner).toHaveTextContent('maintenance');
    expect(banner).not.toHaveTextContent('purchase deliveries');
    expect(screen.getByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();
  });

  // W79-10: the headline tile and this queue count different things, so they
  // must not share the name "Needs attention".
  it('names the queue apart from the Needs attention tile', async () => {
    renderWithRouter(<InventoryAdminHub />);
    expect(await screen.findByRole('region', { name: 'Waiting for action' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Needs attention' })).not.toBeInTheDocument();
  });

  it('shows an explicit empty state when every attention source succeeds', async () => {
    mockGetLowStockItems.mockResolvedValue([]);
    renderWithRouter(<InventoryAdminHub />);
    expect(await screen.findByText('Nothing about the stock is waiting for action.')).toBeInTheDocument();
  });
});

/**
 * The supply lines, the per-area gates, and the queue's repaired links.
 *
 * Its own block with its own `beforeEach`: `vi.clearAllMocks()` resets calls
 * but not implementations, so a block that configures nothing runs on whatever
 * its neighbour left behind and passes for the wrong reason (CLAUDE.md #28).
 * Every mock this block depends on is reset and given a default here.
 */
describe('InventoryAdminHub — supply lines and per-area gates', () => {
  const grantAll = () => mockCheckPermission.mockReturnValue(true);

  beforeEach(() => {
    window.history.pushState({}, '', '/inventory/admin');
    mockGetSummary.mockReset();
    mockGetSummary.mockResolvedValue(mockSummary);
    mockGetLowStockItems.mockReset();
    mockGetLowStockItems.mockResolvedValue([]);
    mockGetReturnRequests.mockReset();
    mockGetReturnRequests.mockResolvedValue([]);
    mockGetEquipmentRequests.mockReset();
    mockGetEquipmentRequests.mockResolvedValue({ requests: [], total: 0 });
    mockGetSetupStatus.mockReset();
    mockGetSetupStatus.mockResolvedValue({ rooms: 3, storage_areas: 8, categories: 6, items: 150, is_complete: true });
    mockGetOverdueCheckouts.mockReset();
    mockGetOverdueCheckouts.mockResolvedValue({ checkouts: [], total: 0 });
    mockGetMaintenanceDueItems.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetWriteOffRequests.mockReset();
    mockGetWriteOffRequests.mockResolvedValue([]);
    mockGetReorderRequests.mockReset();
    mockGetReorderRequests.mockResolvedValue([]);
    mockGetDepartureClearances.mockReset();
    mockGetDepartureClearances.mockResolvedValue({ clearances: [], total: 0 });
    mockGetMembersSummary.mockReset();
    mockGetMembersSummary.mockResolvedValue({ members: [], total: 0 });
    mockGetAdminHubSummary.mockReset();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'inventory',
      generatedAt: '2026-08-23T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
    mockGetMedicalSummary.mockReset();
    mockGetMedicalSummary.mockResolvedValue({
      total_items: 88,
      expiring_soon: 7,
      expired: 1,
      low_stock: 2,
      expiring_within_days: 30,
    });
    mockCheckPermission.mockReset();
    grantAll();
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
    mockModulesLoading.mockReset();
    mockModulesLoading.mockReturnValue(false);
  });

  it('opens each supply line on the catalogue filtered to it', async () => {
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    expect(screen.getByRole('link', { name: /PPE & Turnout Gear/ })).toHaveAttribute(
      'href',
      '/inventory/admin/items?item_type=ppe'
    );
    expect(screen.getByRole('link', { name: /Uniforms/ })).toHaveAttribute(
      'href',
      '/inventory/admin/items?item_type=uniform'
    );
    expect(screen.getByRole('link', { name: /EMS Supplies/ })).toHaveAttribute('href', '/medical-supplies');
  });

  it('counts each supply line from the summary breakdown', async () => {
    renderWithRouter(<InventoryAdminHub />);
    const ppe = await screen.findByRole('link', { name: /PPE & Turnout Gear/ });

    expect(within(ppe).getByText('62')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Uniforms/ })).getByText('45')).toBeInTheDocument();
  });

  it('reports what is expiring on the EMS card, not what is on the shelf', async () => {
    // 7 expiring soon, out of 88 items — the number an EMS officer opens the
    // page for is the one with a deadline on it.
    renderWithRouter(<InventoryAdminHub />);
    const medical = await screen.findByRole('link', { name: /EMS Supplies/ });

    expect(within(medical).getByText('7')).toBeInTheDocument();
    expect(within(medical).queryByText('88')).not.toBeInTheDocument();
  });

  it('names the EMS request in the failure banner rather than swallowing it', async () => {
    // A silently-dropped stat is indistinguishable from a department with
    // nothing expiring, and leaves no Retry for the one request that failed.
    mockGetMedicalSummary.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);

    expect(await screen.findByRole('alert')).toHaveTextContent('EMS supplies');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mockGetMedicalSummary).toHaveBeenCalledTimes(2));
  });

  it('hides EMS Supplies when the API reports disabled despite stale module flags', async () => {
    mockGetMedicalSummary.mockRejectedValue({
      response: { status: 403, data: { detail: 'Module not enabled', code: 'LB-ORG-002' } },
    });
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');
    await waitFor(() => expect(screen.queryByRole('link', { name: /EMS Supplies/ })).not.toBeInTheDocument());
    expect(screen.queryByText(/some figures are unavailable/i)).not.toBeInTheDocument();
  });

  it('leaves the EMS card without a stat when its request fails', async () => {
    mockGetMedicalSummary.mockRejectedValue(new Error('offline'));
    renderWithRouter(<InventoryAdminHub />);
    const medical = await screen.findByRole('link', { name: /EMS Supplies/ });

    expect(within(medical).queryByText('7')).not.toBeInTheDocument();
  });

  it('hides the EMS card, and asks nothing of its API, without the medical grant', async () => {
    mockCheckPermission.mockImplementation((permission: unknown) => permission !== 'inventory.view_medical');
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    expect(screen.queryByText('EMS Supplies')).not.toBeInTheDocument();
    // The fetch is gated on the same condition as the card: a department with
    // no EMS supply line should not spend a 403 on every page load.
    expect(mockGetMedicalSummary).not.toHaveBeenCalled();
  });

  it('hides the EMS card when the medical module is off', async () => {
    mockIsModuleOn.mockImplementation((key: unknown) => key !== 'medical_supplies');
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    expect(screen.queryByText('EMS Supplies')).not.toBeInTheDocument();
  });

  // The bug this whole change set exists to close: the seeded Quartermaster
  // holds `inventory.manage` and neither check grant, and `checkPermission` is
  // exact match plus module wildcard — so these two cards were a link to
  // Access Denied for the officer the hub is built for.
  it('hides the checklist cards from a quartermaster with no check grants', async () => {
    mockCheckPermission.mockImplementation(
      (permission: unknown) => permission !== 'inventory.check_manage' && permission !== 'inventory.check_view'
    );
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');
    await user.click(screen.getByRole('tab', { name: 'Readiness & Compliance' }));

    expect(screen.queryByText('Equipment Checklists')).not.toBeInTheDocument();
    expect(screen.queryByText('Check Reports')).not.toBeInTheDocument();
    // Still shown: its route accepts `inventory.manage` too.
    expect(screen.getByText('Expiring on Apparatus')).toBeInTheDocument();
  });

  it('shows the checklist cards once the check grants are held', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');
    await user.click(screen.getByRole('tab', { name: 'Readiness & Compliance' }));

    expect(screen.getByRole('link', { name: /Equipment Checklists/ })).toHaveAttribute(
      'href',
      '/inventory/admin/checklists'
    );
    expect(screen.getByRole('link', { name: /Check Reports/ })).toHaveAttribute(
      'href',
      '/inventory/admin/checklists/reports'
    );
  });

  it('drops an area whose every page is hidden', async () => {
    // An area tab over an empty strip tells the reader something is missing
    // without saying what.
    mockIsModuleOn.mockImplementation((key: unknown) => key !== 'storefront');
    renderWithRouter(<InventoryAdminHub />);
    await screen.findByText('PPE & Turnout Gear');

    expect(screen.getByRole('tab', { name: 'Catalog' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Department Store' })).not.toBeInTheDocument();
  });

  it('sends the maintenance row to the item, not to the dashboard', async () => {
    // `/inventory/admin/items/:id` matches no route, so this row spent its
    // life falling through App.tsx's catch-all.
    mockGetMaintenanceDueItems.mockResolvedValue([
      { id: 'maint-1', name: 'SCBA 12', next_inspection_due: '2020-01-01' },
    ]);
    renderWithRouter(<InventoryAdminHub />);
    const queue = await screen.findByRole('region', { name: 'Waiting for action' });

    expect(within(queue).getByRole('link', { name: 'Open item' })).toHaveAttribute(
      'href',
      '/inventory/items/maint-1?tab=inspections'
    );
  });

  it('sends the overdue delivery to its request, not to a path with no route', async () => {
    mockGetReorderRequests.mockResolvedValue([
      { id: 'ro-1', item_name: 'Gloves', status: 'ordered', expected_delivery_date: '2020-01-01' },
    ]);
    renderWithRouter(<InventoryAdminHub />);
    const queue = await screen.findByRole('region', { name: 'Waiting for action' });

    expect(within(queue).getByRole('link', { name: 'Receive' })).toHaveAttribute(
      'href',
      '/inventory/admin/reorder?request=ro-1'
    );
  });
  // Per CLAUDE.md #28 these reset before installing their own defaults:
  // `vi.clearAllMocks()` leaves the outer block's implementations in place, so
  // a block about *not* calling a service must own what that service does.
  describe('administrators who are not the quartermaster', () => {
    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockIsModuleOn.mockReset();
      mockIsModuleOn.mockReturnValue(true);
      mockModulesLoading.mockReset();
      mockModulesLoading.mockReturnValue(false);
      mockModulesLoading.mockReset();
      mockModulesLoading.mockReturnValue(false);
      mockGetMedicalSummary.mockReset();
      mockGetMedicalSummary.mockResolvedValue({
        total_items: 0,
        expiring_soon: 0,
        expired: 0,
        low_stock: 0,
        expiring_within_days: 30,
      });
    });

    it('asks for no inventory figures on behalf of a checklist officer', async () => {
      // The route admits `inventory.check_manage` so this officer can reach
      // the checklist card. Every endpoint behind the metrics needs an
      // inventory grant they do not hold, so requesting them spends ten 403s
      // and then reports all ten as unavailable -- the page accusing itself of
      // being broken.
      mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_manage');

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(mockGetSummary).not.toHaveBeenCalled();
      expect(mockGetLowStockItems).not.toHaveBeenCalled();
      expect(mockGetSetupStatus).not.toHaveBeenCalled();
      expect(mockGetDepartureClearances).not.toHaveBeenCalled();
    });

    it('still asks for them on behalf of the quartermaster', async () => {
      // The other half of the gate: pinning only the negative would pass just
      // as well with the batch removed outright.
      mockCheckPermission.mockReturnValue(true);

      renderWithRouter(<InventoryAdminHub />);
      await waitFor(() => expect(mockGetSummary).toHaveBeenCalled());
      expect(mockGetLowStockItems).toHaveBeenCalled();
    });

    it('asks for no headline summary either', async () => {
      // The frame raises its own request, separate from the ten above.
      // `/admin-hub/inventory/summary` resolves the module to its manage
      // grant, so for these officers it is a guaranteed 404 -- reported as a
      // failed summary with a Retry that repeats it on every press.
      mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_manage');

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(mockGetAdminHubSummary).not.toHaveBeenCalled();
    });

    it('does not claim the inventory queue is clear without having asked', async () => {
      // The queue's empty state reads "All inventory work is up to date". With
      // the batch behind it skipped, that is a statement about data nobody
      // requested -- and for a store manager it sat directly above "Nothing
      // here for your role".
      mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_manage');

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(
        screen.queryByText('Nothing is waiting for action. All inventory work is up to date.')
      ).not.toBeInTheDocument();
    });

    it('offers no Headline Metrics page, and refuses it by URL as well', async () => {
      // Both the read and the write behind Settings require `inventory.manage`,
      // so the panel would report itself unavailable and could never save.
      // Hiding only the tab leaves `?tab=settings` reaching it anyway.
      mockCheckPermission.mockImplementation((permission: string) => permission === 'inventory.check_manage');
      window.history.pushState({}, '', '/inventory/admin?tab=settings');

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(screen.queryByRole('link', { name: 'Headline Metrics' })).not.toBeInTheDocument();
      expect(screen.queryByText('Headline metrics')).not.toBeInTheDocument();
      window.history.pushState({}, '', '/inventory/admin');
    });

    it('keeps the Headline Metrics page for the quartermaster', async () => {
      mockCheckPermission.mockReturnValue(true);

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(screen.getByRole('link', { name: 'Headline Metrics' })).toHaveAttribute(
        'href',
        '/inventory/admin?tab=settings'
      );
    });

    it('still reports an EMS failure it can no longer show in the queue', async () => {
      // The EMS request is raised off the card being visible, not off
      // `inventory.manage`, so this administrator makes it. The queue that used
      // to render `failedSources` is gone for them, and without a replacement
      // the rejection vanished: card present, figure missing, no explanation.
      mockCheckPermission.mockImplementation(
        (permission: string) => permission === 'inventory.check_manage' || permission === 'inventory.view_medical'
      );
      mockGetMedicalSummary.mockRejectedValue(new Error('nope'));

      renderWithRouter(<InventoryAdminHub />);

      expect(await screen.findByText(/Some figures on this page did not load/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    it('stays quiet when that request succeeds', async () => {
      // The other half: a banner rendered unconditionally would satisfy the
      // case above while telling every visitor something had failed.
      mockCheckPermission.mockImplementation(
        (permission: string) => permission === 'inventory.check_manage' || permission === 'inventory.view_medical'
      );

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(screen.queryByText(/Some figures on this page did not load/)).not.toBeInTheDocument();
    });

    it('shows neither cards nor the empty state until the module flags settle', async () => {
      // `isModuleOn` reports every module on while loading, so the store cards
      // would render for the width of that request -- suppressing the empty
      // state that belongs there and offering links the storefront route
      // refuses.
      mockCheckPermission.mockImplementation((permission: string) => permission === 'storefront.manage');
      mockModulesLoading.mockReturnValue(true);

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(screen.queryByText('Department Store')).not.toBeInTheDocument();
      expect(screen.queryByText('Nothing here for your role')).not.toBeInTheDocument();
    });

    it('says so plainly when the viewer opens none of the cards', async () => {
      // A store manager whose department runs no storefront: the route accepts
      // their grant, and nothing behind it does. Without this they get a
      // heading over blank space, which reads as a page that failed to load.
      mockCheckPermission.mockImplementation((permission: string) => permission === 'storefront.manage');
      mockIsModuleOn.mockImplementation((module: string) => module !== 'storefront');

      renderWithRouter(<InventoryAdminHub />);

      expect(await screen.findByText('Nothing here for your role')).toBeInTheDocument();
    });

    it('shows cards rather than the empty state when one is open to them', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission === 'storefront.manage');
      mockIsModuleOn.mockReturnValue(true);
      mockModulesLoading.mockReset();
      mockModulesLoading.mockReturnValue(false);
      mockModulesLoading.mockReset();
      mockModulesLoading.mockReturnValue(false);

      renderWithRouter(<InventoryAdminHub />);
      expect(await screen.findByRole('heading', { name: 'Inventory Administration' })).toBeInTheDocument();

      expect(screen.queryByText('Nothing here for your role')).not.toBeInTheDocument();
    });
  });
});
