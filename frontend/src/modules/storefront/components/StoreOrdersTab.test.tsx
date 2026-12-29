import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import toast from 'react-hot-toast';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockGetOrders = vi.fn();
const mockGetWindows = vi.fn();
const mockMarkOrderPaid = vi.fn();
const mockBulkMarkPaid = vi.fn();
const mockBulkUpdateStatus = vi.fn();
const mockExportOrders = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: {
    getOrders: (...args: unknown[]) => mockGetOrders(...args) as unknown,
    getWindows: (...args: unknown[]) => mockGetWindows(...args) as unknown,
    markOrderPaid: (...args: unknown[]) => mockMarkOrderPaid(...args) as unknown,
    bulkMarkPaid: (...args: unknown[]) => mockBulkMarkPaid(...args) as unknown,
    bulkUpdateStatus: (...args: unknown[]) => mockBulkUpdateStatus(...args) as unknown,
    exportOrders: (...args: unknown[]) => mockExportOrders(...args) as unknown,
    getOrder: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { StoreOrdersTab } from './StoreOrdersTab';

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 'o1',
  organizationId: 'org1',
  orderNumber: 'ORD-2026-0001',
  customerName: 'A. Member',
  status: 'awaiting_payment',
  paymentStatus: 'unpaid',
  paymentMethod: 'venmo',
  subtotal: '45.00',
  taxAmount: '0.00',
  shippingAmount: '0.00',
  discountAmount: '0.00',
  total: '45.00',
  amountPaid: '0.00',
  balanceDue: '45.00',
  fulfillmentMethod: 'pickup',
  submittedAt: '2026-08-01T12:00:00Z',
  items: [],
  events: [],
  ...overrides,
});

// ConfirmProvider is part of the app shell; the order dialog this tab opens
// asks before cancelling an order.
const renderTab = (props: Record<string, unknown> = {}) =>
  render(
    <ConfirmProvider>
      <StoreOrdersTab onChanged={vi.fn()} {...props} />
    </ConfirmProvider>
  );

describe('StoreOrdersTab payment handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetWindows.mockResolvedValue([]);
    mockGetOrders.mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 25,
    });
  });

  it('offers a one-click mark-paid on an order with a balance', async () => {
    const user = userEvent.setup();
    mockMarkOrderPaid.mockResolvedValue(order({ balanceDue: '0.00' }));
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    // Named for its order (W67): "Mark paid" alone was ambiguous in a list.
    await user.click(screen.getByRole('button', { name: 'Mark ORD-2026-0001 paid' }));

    await waitFor(() => {
      expect(mockMarkOrderPaid).toHaveBeenCalledWith('o1', {
        paymentMethod: 'venmo',
        notifyMember: true,
      });
    });
  });

  it('hides mark-paid once the balance is settled', async () => {
    mockGetOrders.mockResolvedValue({
      items: [order({ balanceDue: '0.00', paymentStatus: 'paid' })],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    expect(screen.queryByRole('button', { name: /^Mark ORD-\S+ paid$/ })).not.toBeInTheDocument();
  });

  it('hides mark-paid on a cancelled order', async () => {
    mockGetOrders.mockResolvedValue({
      items: [order({ status: 'cancelled' })],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    expect(screen.queryByRole('button', { name: /^Mark ORD-\S+ paid$/ })).not.toBeInTheDocument();
  });

  // The order dialog and My Orders both read a cancelled order's balance as
  // owed by nobody; the list said "$45.00 due" beside the Cancelled badge.
  it('does not show a balance due on a cancelled order', async () => {
    mockGetOrders.mockResolvedValue({
      items: [order({ status: 'cancelled' }), order({ id: 'o2', orderNumber: 'ORD-2026-0002' })],
      total: 2,
      page: 1,
      pageSize: 25,
    });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    const due = screen.getAllByText(/\$45\.00 due/);
    expect(due).toHaveLength(1);
    expect(due[0]?.previousElementSibling?.textContent).toMatch(/ORD-2026-0002/);
  });

  it('bulk-marks the selection paid with a reference', async () => {
    const user = userEvent.setup();
    mockBulkMarkPaid.mockResolvedValue({ updated: 1, skipped: 0 });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    await user.click(screen.getByLabelText(/select order ORD-2026-0001/i));
    await user.selectOptions(screen.getByLabelText(/payment method for selected/i), 'venmo');
    await user.type(screen.getByLabelText(/payment reference/i), 'statement-2026-08');
    await user.click(screen.getByRole('button', { name: /mark selected paid/i }));

    await waitFor(() => {
      expect(mockBulkMarkPaid).toHaveBeenCalledWith({
        orderIds: ['o1'],
        paymentMethod: 'venmo',
        reference: 'statement-2026-08',
        notifyMembers: true,
      });
    });
  });

  it('select-all picks up every order on the page', async () => {
    const user = userEvent.setup();
    mockGetOrders.mockResolvedValue({
      items: [order(), order({ id: 'o2', orderNumber: 'ORD-2026-0002' })],
      total: 2,
      page: 1,
      pageSize: 25,
    });
    mockBulkMarkPaid.mockResolvedValue({ updated: 2, skipped: 0 });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    await user.click(screen.getByLabelText(/select all on this page/i));
    await user.click(screen.getByRole('button', { name: /mark selected paid/i }));

    await waitFor(() => {
      expect(mockBulkMarkPaid).toHaveBeenCalledWith({
        orderIds: ['o1', 'o2'],
        paymentMethod: undefined,
        reference: undefined,
        notifyMembers: true,
      });
    });
  });

  it('opens filtered when a payment filter is supplied', async () => {
    renderTab({ initialPaymentFilter: 'pending_verification' });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ paymentStatus: 'pending_verification' }));
    });
  });

  it('opens filtered when an order status is supplied', async () => {
    renderTab({ initialStatusFilter: 'ready_for_pickup' });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready_for_pickup' }));
    });
  });

  it('opens an initially selected order detail', async () => {
    renderTab({ initialOrderId: 'o1' });

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 25 }));
  });

  it('opens and can clear a recent-orders queue', async () => {
    const user = userEvent.setup();
    renderTab({ initialSubmittedWithinHours: 24 });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ submittedWithinHours: 24 }));
    });
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenLastCalledWith(expect.objectContaining({ submittedWithinHours: undefined }));
    });
  });

  it('opens and can clear the open-orders queue', async () => {
    const user = userEvent.setup();
    renderTab({ initialOpenOnly: true });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ openOnly: true }));
    });
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenLastCalledWith(expect.objectContaining({ openOnly: undefined }));
    });
  });

  it('opens and can clear the cancelled-with-money queue', async () => {
    const user = userEvent.setup();
    renderTab({ initialCancelledWithMoney: true });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalledWith(expect.objectContaining({ cancelledWithMoney: true }));
    });
    expect(screen.getByText(/cancelled orders with money to refund/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenLastCalledWith(expect.objectContaining({ cancelledWithMoney: undefined }));
    });
  });

  it('ignores a slower earlier fetch that lands after a filtered one', async () => {
    // Changing a filter starts a new request without cancelling the running
    // one, and they are not guaranteed to return in order. When the unfiltered
    // load issued on mount landed last it overwrote the filtered result, so the
    // status control read "Paid" over a list of every order -- six rows read as
    // though they were the two that were asked for.
    const paidOnly = order({ id: 'paid-1', orderNumber: 'ORD-2026-0002', status: 'paid' });
    const everything = [order(), paidOnly];

    // Keyed on the request rather than on call order: the tab issues more than
    // one unfiltered load while mounting, so mockImplementationOnce chains line
    // up against the wrong call. Every unfiltered fetch is held open; the
    // filtered one answers immediately.
    const held: (() => void)[] = [];
    mockGetOrders.mockImplementation(async (params: { status?: string }) => {
      if (params?.status === 'paid') return { items: [paidOnly], total: 1 };
      return new Promise((resolve) => {
        held.push(() => resolve({ items: everything, total: everything.length }));
      });
    });

    const user = userEvent.setup();
    renderTab();

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalled();
    });

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'paid');
    await waitFor(() => {
      expect(screen.getByText(/ORD-2026-0002/)).toBeInTheDocument();
    });

    // The mount requests now come back, carrying the unfiltered list.
    held.forEach((release) => release());

    await waitFor(() => {
      expect(screen.getByText(/ORD-2026-0002/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/ORD-2026-0001/)).not.toBeInTheDocument();
  });

  it('hides cancelled orders while verifying payments', async () => {
    // `cancel_order` leaves payment_status untouched, so a cancelled order
    // keeps pending_verification for ever — and recording a payment against a
    // cancelled order is refused, so the row is work nobody can do. The admin
    // hub's queue leaves them out of its count, and this is what keeps the
    // list agreeing with the headline that links to it.
    renderTab({ initialPaymentFilter: 'pending_verification' });

    await waitFor(() =>
      expect(mockGetOrders).toHaveBeenCalledWith(
        expect.objectContaining({ paymentStatus: 'pending_verification', excludeCancelled: true })
      )
    );
  });

  it('leaves cancelled orders in for every other payment filter', async () => {
    // A refunded or waived cancelled order is a legitimate thing to look up.
    renderTab({ initialPaymentFilter: 'refunded' });

    await waitFor(() =>
      expect(mockGetOrders).toHaveBeenCalledWith(
        expect.objectContaining({ paymentStatus: 'refunded', excludeCancelled: undefined })
      )
    );
  });

  it('does not open the order dialog when no order is deep-linked', async () => {
    // StoreAdminPage holds ordersDetailId as '' when nothing is deep-linked and
    // passes it straight down. `'' ?? null` is '', and OrderDetailModal opens on
    // `orderId !== null` -- so every visit to the Orders tab raised a dialog
    // stuck on "Loading…" (its fetch is guarded by `if (!orderId) return`) on
    // top of the list the administrator came to read.
    renderTab({ initialOrderId: '' });

    await waitFor(() => {
      expect(mockGetOrders).toHaveBeenCalled();
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // A 200 whose body is not a page of orders (a captive portal's HTML page)
  // crashed the tab on `orders.length`; it is now a failed load like any other.
  it('reports an order list that is not a list instead of crashing', async () => {
    mockGetOrders.mockResolvedValue('<html>Sign in to Wi-Fi</html>');
    renderTab();

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load orders');
  });

  it('unticks orders when a filter changes, so a bulk action cannot reach a hidden one', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByRole('checkbox', { name: 'Select order ORD-2026-0001' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'fulfilled');
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  });

  it('does not take a second press of Set status while the first is running', async () => {
    const user = userEvent.setup();
    mockBulkUpdateStatus.mockReturnValue(new Promise(() => undefined));
    renderTab();
    await user.click(await screen.findByRole('checkbox', { name: 'Select order ORD-2026-0001' }));
    await user.click(screen.getByRole('button', { name: 'Set status' }));
    expect(screen.getByRole('button', { name: 'Set status' })).toBeDisabled();
  });

  // W67: each order's checkbox was a bare 16px box at 390px wide.
  it('gives each order checkbox a touch-sized label', async () => {
    renderTab();
    await screen.findByRole('checkbox', { name: 'Select order ORD-2026-0001' });
    expect(screen.getByTestId('select-order-o1')).toHaveClass('touch-target-phone');
  });

  it('exports the orders the filters show, not every order', async () => {
    const user = userEvent.setup();
    mockExportOrders.mockRejectedValue(new Error('stop before the download'));
    renderTab({ initialPaymentFilter: 'pending_verification', initialOpenOnly: true, initialSubmittedWithinHours: 24 });
    await screen.findByText(/ORD-2026-0001/);

    await user.type(screen.getByRole('searchbox', { name: 'Search orders' }), 'member');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by payment method' }), 'venmo');
    await user.click(screen.getByRole('button', { name: /Export CSV/ }));

    await waitFor(() => expect(mockExportOrders).toHaveBeenCalled());
    expect(mockExportOrders).toHaveBeenCalledWith({
      windowId: undefined,
      status: undefined,
      paymentStatus: 'pending_verification',
      paymentMethod: 'venmo',
      search: 'member',
      submittedWithinHours: 24,
      openOnly: true,
      cancelledWithMoney: undefined,
      excludeCancelled: true,
    });
  });

  it('exports only the cancelled orders holding money when that is what the list shows', async () => {
    const user = userEvent.setup();
    mockExportOrders.mockRejectedValue(new Error('stop before the download'));
    renderTab({ initialCancelledWithMoney: true });
    await screen.findByText(/ORD-2026-0001/);

    await user.click(screen.getByRole('button', { name: /Export CSV/ }));

    await waitFor(() => expect(mockExportOrders).toHaveBeenCalled());
    expect(mockExportOrders).toHaveBeenCalledWith(expect.objectContaining({ cancelledWithMoney: true }));
  });

  it('shows nothing due on a refunded order', async () => {
    mockGetOrders.mockResolvedValue({
      items: [order({ paymentStatus: 'refunded', status: 'fulfilled' })],
      total: 1,
      page: 1,
      pageSize: 25,
    });
    renderTab();
    await screen.findByText(/ORD-2026-0001/);

    expect(screen.queryByText(/ due/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mark ORD-\S+ paid$/ })).not.toBeInTheDocument();
  });

  it('does not call a failed load an empty list', async () => {
    mockGetOrders.mockRejectedValue(new Error('Network Error'));
    renderTab();

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText('Orders placed by members will appear here.')).not.toBeInTheDocument();
  });

  it('says a skipped order was not changed, without guessing it was settled', async () => {
    const user = userEvent.setup();
    mockBulkMarkPaid.mockResolvedValue({ updated: 0, skipped: 1 });
    renderTab();
    await user.click(await screen.findByRole('checkbox', { name: 'Select order ORD-2026-0001' }));
    await user.click(screen.getByRole('button', { name: /Mark selected paid/ }));

    // A cancelled order is skipped too, and it is not settled.
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('0 orders marked paid, 1 skipped (already settled or cancelled)')
    );
  });
});
