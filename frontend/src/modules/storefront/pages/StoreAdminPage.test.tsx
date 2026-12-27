import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import toast from 'react-hot-toast';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const mockGetDashboard = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: { getDashboard: (...args: unknown[]) => mockGetDashboard(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }));
// The page renders through AdminHubFrame now, which fetches the store's
// metrics row and attention queue. Stubbed rather than left to reject: the
// frame degrades quietly on failure, which would hide a real regression here.
const mockGetAdminHubSummary = vi.fn();
vi.mock('../../../services/adminHubService', () => ({
  adminHubService: { getSummary: (...args: unknown[]) => mockGetAdminHubSummary(...args) as unknown },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../components/StoreCatalogTab', () => ({ StoreCatalogTab: () => null }));
vi.mock('../components/StorePaymentsTab', () => ({ StorePaymentsTab: () => null }));
vi.mock('../components/StoreSettingsTab', () => ({ StoreSettingsTab: () => null }));
vi.mock('../../../components/admin/AdminMetricsSettings', () => ({
  __esModule: true,
  default: () => <div>metrics-settings</div>,
  AdminMetricsSettings: () => <div>metrics-settings</div>,
}));
vi.mock('../components/StoreWindowsTab', () => ({ StoreWindowsTab: () => null }));
vi.mock('../components/StoreOrdersTab', () => ({
  StoreOrdersTab: ({
    initialStatusFilter,
    initialPaymentFilter,
    initialOrderId,
    initialSubmittedWithinHours,
    initialOpenOnly,
    initialCancelledWithMoney,
  }: {
    initialStatusFilter?: string;
    initialPaymentFilter?: string;
    initialOrderId?: string;
    initialSubmittedWithinHours?: number;
    initialOpenOnly?: boolean;
    initialCancelledWithMoney?: boolean;
  }) => (
    <div>
      Orders filter: {initialStatusFilter || 'all'}; payment: {initialPaymentFilter || 'all'}; detail:{' '}
      {initialOrderId || 'none'}; recent: {initialSubmittedWithinHours ?? 'none'}; open:{' '}
      {initialOpenOnly ? 'yes' : 'no'}; refund owed: {initialCancelledWithMoney ? 'yes' : 'no'}
    </div>
  ),
}));

const mockIsModuleOn = vi.fn();
const mockModulesLoading = vi.fn();
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    isModuleOn: (...args: unknown[]) => mockIsModuleOn(...args) as boolean,
    isLoading: mockModulesLoading() as boolean,
  }),
}));

import StoreAdminPage from './StoreAdminPage';
import { useAuthStore } from '../../../stores/authStore';

const dashboard = {
  isEnabled: true,
  activeWindow: null,
  newOrderCount: 3,
  openOrderCount: 6,
  awaitingPaymentCount: 2,
  pendingVerificationCount: 1,
  readyForPickupCount: 1,
  outstandingBalance: '40.00',
  collectedThisWindow: '120.00',
  activeProductCount: 4,
  statusCounts: {
    submitted: 0,
    awaiting_payment: 2,
    paid: 2,
    ordered: 1,
    ready_for_pickup: 1,
    fulfilled: 5,
    cancelled: 1,
  },
  recentActivity: [
    {
      id: 'event-1',
      orderId: 'order-1',
      orderNumber: 'ORD-2026-0001',
      customerName: 'A. Member',
      eventType: 'status_changed',
      toStatus: 'ordered',
      createdAt: '2026-08-14T10:00:00Z',
    },
    {
      id: 'event-2',
      orderId: 'order-2',
      orderNumber: 'ORD-2026-0002',
      customerName: 'B. Member',
      eventType: 'payment_reported',
      createdAt: '2026-08-12T10:00:00Z',
    },
  ],
  recentOrders: [],
};

describe('StoreAdminPage overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Per CLAUDE.md #28: reset before installing, so a per-test override in one
    // block cannot become another block's silent default.
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
    mockModulesLoading.mockReset();
    mockModulesLoading.mockReturnValue(false);
    mockGetDashboard.mockResolvedValue(dashboard);
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'storefront',
      generatedAt: '2026-09-01T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
  });

  it('shows new-order and workflow counts from the dashboard', async () => {
    render(<StoreAdminPage />, { wrapper: MemoryRouter });

    expect(await screen.findByText('New (24 hours)')).toBeInTheDocument();
    expect(screen.getByText('Updates from the last 7 days')).toBeInTheDocument();
    expect(screen.getByText('Status changed to Ordered from vendor')).toBeInTheDocument();
    const newest = screen.getByText(/ORD-2026-0001/);
    const older = screen.getByText(/ORD-2026-0002/);
    expect(newest.compareDocumentPosition(older)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // The workflow grid, not a stat tile: the tiles restating a frame metric
    // left this page when it adopted the shared admin frame.
    expect(screen.getByRole('button', { name: /ready for pickup1/i })).toBeInTheDocument();
  });

  it('opens the corresponding status queue from the workflow', async () => {
    const user = userEvent.setup();
    render(<StoreAdminPage />, { wrapper: MemoryRouter });
    await screen.findByText('Order workflow');

    await user.click(screen.getByRole('button', { name: /ordered from vendor1/i }));

    expect(await screen.findByText(/Orders filter: ordered/)).toBeInTheDocument();
  });

  it('opens the recent order whose Manage button was pressed, and counts its units', async () => {
    mockGetDashboard.mockResolvedValue({
      ...dashboard,
      recentOrders: [
        {
          id: 'order-7',
          orderNumber: 'ORD-2026-0007',
          customerName: 'C. Member',
          status: 'paid',
          paymentStatus: 'paid',
          total: '40.00',
          submittedAt: '2026-08-14T10:00:00Z',
          items: [{ id: 'i1', quantity: 3 }],
          events: [],
        },
      ],
    });
    const user = userEvent.setup();
    render(<StoreAdminPage />, { wrapper: MemoryRouter });

    expect(await screen.findByText(/3 items/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage' }));

    expect(await screen.findByText(/detail: order-7/)).toBeInTheDocument();
  });

  it('opens the exact order selected from weekly activity', async () => {
    const user = userEvent.setup();
    render(<StoreAdminPage />, { wrapper: MemoryRouter });
    await screen.findByText('Updates from the last 7 days');

    const openOrderButtons = screen.getAllByRole('button', { name: 'Open order' });
    expect(openOrderButtons).toHaveLength(2);
    await user.click(openOrderButtons[0] as HTMLElement);

    expect(await screen.findByText(/detail: order-1/)).toBeInTheDocument();
  });

  it('opens the new-order tile as a 24-hour queue', async () => {
    const user = userEvent.setup();
    render(<StoreAdminPage />, { wrapper: MemoryRouter });

    await user.click(await screen.findByRole('button', { name: /new \(24 hours\) 3/i }));

    expect(await screen.findByText(/recent: 24/)).toBeInTheDocument();
  });

  it('filters to open orders from the workflow header', async () => {
    // The Orders tab can clear this filter but has no control to set it, so
    // the entry point has to exist somewhere on the overview.
    const user = userEvent.setup();
    render(<StoreAdminPage />, { wrapper: MemoryRouter });
    await screen.findByText('Order workflow');

    await user.click(screen.getByRole('button', { name: 'Open only' }));

    expect(await screen.findByText(/open: yes/)).toBeInTheDocument();
  });

  // The way back is the header's trail, as on every admin page -- the store
  // used to carry a separate "Inventory" link beside its actions as well. The
  // crumbs link only for a viewer whose grants open them, so these tests grant
  // everything and render at the page's real URL, from which the trail is built.
  describe('the trail back to Inventory Administration', () => {
    const grantedCheck = useAuthStore.getState().checkPermission;
    beforeEach(() => {
      useAuthStore.setState({ checkPermission: () => true });
    });
    afterEach(() => {
      useAuthStore.setState({ checkPermission: grantedCheck });
    });

    const renderAtStore = () =>
      render(
        <MemoryRouter initialEntries={['/inventory/admin/store']}>
          <StoreAdminPage />
        </MemoryRouter>
      );

    it('links back to Inventory Administration when that module is on', async () => {
      renderAtStore();
      const trail = await screen.findByRole('navigation', { name: 'Breadcrumb' });

      expect(within(trail).getByRole('link', { name: 'Inventory Administration' })).toHaveAttribute(
        'href',
        '/inventory/admin'
      );
    });

    it('draws no trail while the module answer is still in flight', async () => {
      // `isModuleOn` reports every module on until the lookup settles, so
      // trusting it alone would draw crumbs for the width of that request -- and
      // a click inside that window reaches the refusal this hides.
      mockModulesLoading.mockReturnValue(true);

      renderAtStore();
      await screen.findByText('Department Store');

      expect(screen.queryByRole('link', { name: /Inventory/ })).not.toBeInTheDocument();
    });

    it('draws no trail when the department runs no Inventory', async () => {
      // This route is gated on the storefront module, not on inventory, so the
      // store can run with Inventory off -- and the hub then refuses with
      // "Inventory is not enabled". Offering a link the app knows will be turned
      // away reads to the manager as their own permissions being wrong.
      mockIsModuleOn.mockImplementation((module: string) => module !== 'inventory');

      renderAtStore();
      await screen.findByText('Department Store');

      expect(screen.queryByRole('link', { name: /Inventory/ })).not.toBeInTheDocument();
    });
  });

  // Order counts and money collected are figures an officer acts on, so a 200
  // whose body is not a dashboard (a captive portal's HTML page) must take the
  // error toast — it used to crash the page on `statusCounts.submitted`.
  it('reports a dashboard response that is not a dashboard instead of crashing', async () => {
    mockGetDashboard.mockResolvedValue({});
    render(<StoreAdminPage />, { wrapper: MemoryRouter });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not load the store dashboard'));
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
  });
});

/**
 * The tab bar, now that the console lives inside Inventory Administration.
 *
 * Own block, own resets: `vi.clearAllMocks()` clears calls but leaves
 * implementations in place, so a block that configures nothing runs on
 * whatever its neighbour left behind (CLAUDE.md #28).
 */
describe('StoreAdminPage — tabs in the URL', () => {
  beforeEach(() => {
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
    mockModulesLoading.mockReset();
    mockModulesLoading.mockReturnValue(false);
    mockGetDashboard.mockReset();
    mockGetDashboard.mockResolvedValue(dashboard);
    mockGetAdminHubSummary.mockReset();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'storefront',
      generatedAt: '2026-09-01T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
  });

  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <StoreAdminPage />
      </MemoryRouter>
    );

  it('opens on the overview with no parameter', async () => {
    renderAt('/inventory/admin/store');

    expect(await screen.findByText('Order workflow')).toBeInTheDocument();
  });

  it('opens the tab a link names, so the hub can point at one', async () => {
    renderAt('/inventory/admin/store?tab=orders');

    expect(await screen.findByText(/Orders filter: all/)).toBeInTheDocument();
    expect(screen.queryByText('Order workflow')).not.toBeInTheDocument();
  });

  it('carries the attention queue\u2019s payment filter in from the URL', async () => {
    // The frame's "Verify payments" row links in from outside the page, so its
    // filter cannot be the local state the overview's own hand-offs use. Landing
    // on an unfiltered list leaves the counted work to be found by eye.
    renderAt('/inventory/admin/store?tab=orders&payment=pending_verification');

    expect(await screen.findByText(/payment: pending_verification/)).toBeInTheDocument();
  });

  it('opens the orders that still owe a refund when the hub links at them', async () => {
    renderAt('/inventory/admin/store?tab=orders&cancelled=with_money');

    expect(await screen.findByText(/refund owed: yes/)).toBeInTheDocument();
  });

  it('ignores a payment filter the Orders tab does not offer', async () => {
    renderAt('/inventory/admin/store?tab=orders&payment=not-a-status');

    expect(await screen.findByText(/payment: all/)).toBeInTheDocument();
  });

  it('does not mistake an inherited property for a payment status', async () => {
    // `'toString' in PAYMENT_STATUS_LABELS` is true via Object.prototype, and
    // the value would then be forwarded to the API as a payment_status that
    // matches nothing — an empty list instead of the documented fallback.
    renderAt('/inventory/admin/store?tab=orders&payment=toString');

    expect(await screen.findByText(/payment: all/)).toBeInTheDocument();
  });

  it('falls back to the overview for a tab that does not exist', async () => {
    renderAt('/inventory/admin/store?tab=not-a-tab');

    expect(await screen.findByText('Order workflow')).toBeInTheDocument();
  });

  it('puts the chosen tab in the URL', async () => {
    const user = userEvent.setup();
    renderAt('/inventory/admin/store');
    await screen.findByText('Order workflow');

    // Payments sits under the Orders & Payments area: choosing the area lands
    // on its first page, and the page strip under it reaches the second.
    await user.click(screen.getByRole('tab', { name: 'Orders & Payments' }));
    expect(await screen.findByText(/Orders filter: all/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Payments' }));

    // Selecting a page is what writes ?tab=, which is what makes a deep link
    // possible in the first place.
    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Orders & Payments' })).toHaveAttribute('aria-selected', 'true');
  });

  it('offers the headline-metric picker on the settings tab', async () => {
    // The store's registry defines six metrics and defaults to three, so
    // without this control an admin can never reach the other three — every
    // other module's admin page carries the same one.
    const user = userEvent.setup();
    renderAt('/inventory/admin/store');
    await screen.findByText('Order workflow');

    await user.click(screen.getByRole('tab', { name: 'Store Settings' }));

    expect(await screen.findByText('metrics-settings')).toBeInTheDocument();
  });

  it('keeps the overview hand-off into a pre-filtered Orders tab', async () => {
    // Five local filters plus a remount key seed StoreOrdersTab when a status
    // is clicked. Moving the tab into the URL is the easiest way to break that
    // silently, so it is asserted end to end.
    const user = userEvent.setup();
    renderAt('/inventory/admin/store');
    await screen.findByText('Order workflow');

    await user.click(screen.getByRole('button', { name: /ordered from vendor1/i }));

    expect(await screen.findByText(/Orders filter: ordered/)).toBeInTheDocument();
  });

  // The backend links its "payments to match" item to this tab; the area tab
  // and the page tab both carry the count, read from the same queue the frame
  // shows.
  it('describes each area and badges the page the attention queue points at', async () => {
    const user = userEvent.setup();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'storefront',
      generatedAt: '2026-09-01T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [
        {
          key: 'unmatched_payments',
          title: '2 payments need matching',
          detail: '',
          actionLabel: 'Review',
          href: '/inventory/admin/store?tab=payments',
          severity: 'warning',
          count: 2,
          oldestAgeDays: null,
        },
      ],
    });
    render(
      <MemoryRouter initialEntries={['/inventory/admin/store']}>
        <StoreAdminPage />
      </MemoryRouter>
    );

    const fulfilment = screen.getByRole('tab', { name: 'Orders & Payments' });
    expect(fulfilment).toHaveAccessibleDescription('Move orders along and match payments');
    await waitFor(() =>
      expect(fulfilment).toHaveAccessibleDescription('Move orders along and match payments. 2 need attention')
    );
    expect(screen.getByRole('tab', { name: 'Selling' })).toHaveAccessibleDescription(
      'When members can order, and what'
    );

    await user.click(fulfilment);
    // The count rides inside the page tab, so it is part of that tab's name;
    // Orders has nothing waiting and keeps its bare name.
    const paymentsTab = screen.getByRole('tab', { name: /^Payments/ });
    expect(within(paymentsTab).getByText('2')).toBeInTheDocument();
    expect(within(paymentsTab).getByText('need attention')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Orders' })).toBeInTheDocument();
  });
});

// Ordering needs both an open window and the store switched on. With only the
// window, the overview said "Open for orders" while members were told the
// store was closed, and "Store is offline" named the state without the way out.
describe('StoreAdminPage — a store that is switched off', () => {
  const offline = {
    ...dashboard,
    isEnabled: false,
    activeWindow: {
      id: 'window-1',
      name: 'Fall shirt order',
      description: null,
      orderCount: 0,
      totalSales: '0',
      closesAt: '2026-10-30T20:00:00Z',
    },
  };

  beforeEach(() => {
    mockIsModuleOn.mockReset();
    mockIsModuleOn.mockReturnValue(true);
    mockModulesLoading.mockReset();
    mockModulesLoading.mockReturnValue(false);
    mockGetDashboard.mockReset();
    mockGetDashboard.mockResolvedValue(offline);
    mockGetAdminHubSummary.mockReset();
    mockGetAdminHubSummary.mockResolvedValue({
      moduleKey: 'storefront',
      generatedAt: '2026-09-01T12:00:00Z',
      timezone: 'UTC',
      metrics: [],
      attention: [],
    });
  });

  const renderOverview = () =>
    render(
      <MemoryRouter initialEntries={['/inventory/admin/store']}>
        <StoreAdminPage />
      </MemoryRouter>
    );

  it('says on the open window that members cannot order yet', async () => {
    renderOverview();

    expect(await screen.findByText('Fall shirt order')).toBeInTheDocument();
    expect(screen.getByText(/Members can.t order yet/)).toBeInTheDocument();
  });

  it('takes the offline badge to the setting that changes it', async () => {
    const user = userEvent.setup();
    renderOverview();

    await user.click(await screen.findByRole('button', { name: /Store is offline/ }));

    expect(screen.getByRole('tab', { name: 'Store Settings' })).toHaveAttribute('aria-selected', 'true');
  });

  it('says nothing of the kind once the store is on', async () => {
    mockGetDashboard.mockResolvedValue({ ...offline, isEnabled: true });
    renderOverview();

    expect(await screen.findByText('Fall shirt order')).toBeInTheDocument();
    expect(screen.queryByText(/Members can.t order yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Store is offline/ })).not.toBeInTheDocument();
  });
});
