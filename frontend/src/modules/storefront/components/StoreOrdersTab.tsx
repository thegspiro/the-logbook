/**
 * Store Orders Tab
 *
 * Filterable order list with bulk status advancement and the CSV export used
 * for the vendor purchase order and the treasurer hand-off.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { amountOwed, itemCountLabel, orderStatusLabel } from '../utils/orderStatus';
import { CircleDollarSign, Download, Loader2, ShoppingBag } from 'lucide-react';
import toast from 'react-hot-toast';
import { EmptyState } from '../../../components/ux/EmptyState';
import { Pagination } from '../../../components/ux/Pagination';
import { useTimezone } from '../../../hooks/useTimezone';
import { DEFAULT_PAGE_SIZE } from '../../../constants/config';
import { formatCurrency, formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { storefrontService } from '../services/api';
import {
  ORDER_STATUS_BADGES,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_BADGES,
  PAYMENT_STATUS_LABELS,
  StoreOrderStatus,
  StorePaymentStatus,
  type StoreOrder,
  type StoreOrderWindow,
} from '../types';
import { LoadFailed } from './LoadFailed';
import { OrderDetailModal } from './OrderDetailModal';

interface StoreOrdersTabProps {
  onChanged: () => void;
  /** Order workflow status to open filtered to from the overview. */
  initialStatusFilter?: string;
  /** Payment status to open filtered to, e.g. arriving from a dashboard counter. */
  initialPaymentFilter?: string;
  /** Order to open immediately, e.g. when an activity entry is selected. */
  initialOrderId?: string;
  /** Restrict the initial queue to orders submitted within this many hours. */
  initialSubmittedWithinHours?: number | undefined;
  /** Exclude fulfilled and cancelled orders from the initial queue. */
  initialOpenOnly?: boolean;
  /** Only cancelled orders still holding a payment, from the hub's queue. */
  initialCancelledWithMoney?: boolean;
}

const ordersLabel = (count: number): string => `${count} ${count === 1 ? 'order' : 'orders'}`;

export const StoreOrdersTab: React.FC<StoreOrdersTabProps> = ({
  onChanged,
  initialStatusFilter,
  initialPaymentFilter,
  initialOrderId,
  initialSubmittedWithinHours,
  initialOpenOnly,
  initialCancelledWithMoney,
}) => {
  const tz = useTimezone();
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [windows, setWindows] = useState<StoreOrderWindow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [windowFilter, setWindowFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState(initialStatusFilter ?? '');
  const [paymentFilter, setPaymentFilter] = useState(initialPaymentFilter ?? '');
  const [methodFilter, setMethodFilter] = useState('');
  const [search, setSearch] = useState('');
  const [submittedWithinHours, setSubmittedWithinHours] = useState<number | undefined>(initialSubmittedWithinHours);
  const [openOnly, setOpenOnly] = useState(initialOpenOnly ?? false);
  const [cancelledWithMoney, setCancelledWithMoney] = useState(initialCancelledWithMoney ?? false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<string>(StoreOrderStatus.READY_FOR_PICKUP);
  const [bulkPaymentMethod, setBulkPaymentMethod] = useState('');
  const [bulkReference, setBulkReference] = useState('');
  const [busy, setBusy] = useState(false);
  // `||`, not `??`: StoreAdminPage passes initialOrderId as '' when no order is
  // being deep-linked, and `'' ?? null` is ''. OrderDetailModal opens on
  // `orderId !== null`, so an empty string opened it, while its fetch is guarded
  // by `if (!orderId) return` -- so every visit to the Orders tab raised an
  // order dialog stuck on "Loading…" over the list, with no order behind it.
  const [detailId, setDetailId] = useState<string | null>(initialOrderId || null);

  const allSelected = orders.length > 0 && orders.every((o) => selected.includes(o.id));

  // Sequence number for in-flight list fetches. Changing a filter starts a new
  // request without cancelling the one already running, and the two are not
  // guaranteed to come back in order -- an unfiltered load issued on mount can
  // land after the filtered one and overwrite it. The result is the worst kind
  // of wrong: the filter control still reads "Paid" while the list underneath
  // it is every order, so the officer reads six rows as though they were the
  // two they asked for. Only the newest request is allowed to write.
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = (loadSequence.current += 1);
    setLoading(true);
    setLoadError(null);
    try {
      const response = await storefrontService.getOrders({
        windowId: windowFilter || undefined,
        status: statusFilter || undefined,
        paymentStatus: paymentFilter || undefined,
        paymentMethod: methodFilter || undefined,
        search: search.trim() || undefined,
        submittedWithinHours,
        openOnly: openOnly || undefined,
        cancelledWithMoney: cancelledWithMoney || undefined,
        // Cancelling leaves `payment_status` untouched, so a cancelled order
        // keeps PENDING_VERIFICATION for ever — and recording a payment
        // against a cancelled order is refused, so the row is work nobody can
        // do. The admin hub's queue leaves them out of its count for exactly
        // that reason; leaving them out here is what keeps this list agreeing
        // with the headline that links to it, and applies the same rule when
        // the filter is chosen from the dropdown instead of followed from the
        // hub. Narrower than `openOnly`, which would also hide a *fulfilled*
        // order still awaiting verification — real money a department that
        // hands over before settlement is still owed.
        excludeCancelled: paymentFilter === StorePaymentStatus.PENDING_VERIFICATION || undefined,
        page,
        pageSize: DEFAULT_PAGE_SIZE,
      });
      if (sequence !== loadSequence.current) return;
      // A body that is not this page (a captive portal's HTML page) is a failed
      // load, reported like one, rather than a crash on `orders.length`. The
      // screen shows this message, so it is the user's wording, not a type's.
      if (!Array.isArray(response?.items)) throw new Error('Could not load orders');
      setOrders(response.items);
      setTotal(typeof response.total === 'number' ? response.total : 0);
    } catch (err: unknown) {
      if (sequence !== loadSequence.current) return;
      setLoadError(getErrorMessage(err, 'Could not load orders'));
    } finally {
      // The spinner belongs to the newest request too: an older one finishing
      // last would otherwise clear it while the current fetch is still running.
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [
    cancelledWithMoney,
    methodFilter,
    openOnly,
    page,
    paymentFilter,
    search,
    statusFilter,
    submittedWithinHours,
    windowFilter,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    storefrontService
      .getWindows()
      .then(setWindows)
      .catch(() => {
        // The filter dropdown is a convenience; a failure here must not block
        // the order list itself, which has already loaded.
      });
  }, []);

  // A bulk action runs on what is ticked, so an order a new filter hides must
  // not stay ticked. Turning a page keeps the ticks: they add up across pages.
  useEffect(() => {
    setSelected([]);
  }, [methodFilter, openOnly, paymentFilter, search, statusFilter, submittedWithinHours, windowFilter]);

  const toggleSelect = (orderId: string) =>
    setSelected((prev) => (prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]));

  const toggleSelectAll = () =>
    setSelected((prev) => {
      const pageIds = orders.map((o) => o.id);
      if (allSelected) return prev.filter((id) => !pageIds.includes(id));
      return [...new Set([...prev, ...pageIds])];
    });

  const markPaid = useCallback(
    async (order: StoreOrder) => {
      setBusy(true);
      try {
        await storefrontService.markOrderPaid(order.id, {
          paymentMethod: order.paymentMethod ?? undefined,
          notifyMember: true,
        });
        toast.success(`${order.orderNumber} marked paid`);
        void load();
        onChanged();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not mark that order paid'));
      } finally {
        setBusy(false);
      }
    },
    [load, onChanged]
  );

  const runBulkMarkPaid = useCallback(async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const result = await storefrontService.bulkMarkPaid({
        orderIds: selected,
        paymentMethod: bulkPaymentMethod || undefined,
        reference: bulkReference.trim() || undefined,
        notifyMembers: true,
      });
      toast.success(
        `${ordersLabel(result.updated)} marked paid${result.skipped ? `, ${result.skipped} skipped (already settled or cancelled)` : ''}`
      );
      setSelected([]);
      setBulkReference('');
      void load();
      onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not mark those orders paid'));
    } finally {
      setBusy(false);
    }
  }, [bulkPaymentMethod, bulkReference, load, onChanged, selected]);

  const runBulk = useCallback(async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const result = await storefrontService.bulkUpdateStatus({
        orderIds: selected,
        status: bulkStatus,
        notifyMembers: true,
      });
      toast.success(`${ordersLabel(result.updated)} updated${result.skipped ? `, ${result.skipped} skipped` : ''}`);
      setSelected([]);
      void load();
      onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not update those orders'));
    } finally {
      setBusy(false);
    }
  }, [bulkStatus, load, onChanged, selected]);

  const exportCsv = useCallback(async () => {
    try {
      const blob = await storefrontService.exportOrders({
        windowId: windowFilter || undefined,
        status: statusFilter || undefined,
        paymentStatus: paymentFilter || undefined,
        paymentMethod: methodFilter || undefined,
        search: search.trim() || undefined,
        submittedWithinHours,
        openOnly: openOnly || undefined,
        cancelledWithMoney: cancelledWithMoney || undefined,
        excludeCancelled: paymentFilter === StorePaymentStatus.PENDING_VERIFICATION || undefined,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'store_orders.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not export the orders'));
    }
  }, [
    cancelledWithMoney,
    methodFilter,
    openOnly,
    paymentFilter,
    search,
    statusFilter,
    submittedWithinHours,
    windowFilter,
  ]);

  return (
    <div>
      {submittedWithinHours && (
        <div className="card-secondary mb-3 flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span className="text-theme-text-secondary">
            Showing orders submitted in the last {submittedWithinHours} hours
          </span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => {
              setSubmittedWithinHours(undefined);
              setPage(1);
            }}
          >
            Clear
          </button>
        </div>
      )}
      {openOnly && (
        <div className="card-secondary mb-3 flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span className="text-theme-text-secondary">Showing open orders only</span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => {
              setOpenOnly(false);
              setPage(1);
            }}
          >
            Clear
          </button>
        </div>
      )}
      {cancelledWithMoney && (
        <div className="card-secondary mb-3 flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span className="text-theme-text-secondary">
            Showing cancelled orders with money to refund. Open one and record the refund once the money has gone back.
          </span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => {
              setCancelledWithMoney(false);
              setPage(1);
            }}
          >
            Clear
          </button>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="min-w-[12rem] flex-1">
          <label htmlFor="order-search" className="sr-only">
            Search orders
          </label>
          <input
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            id="order-search"
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="form-input"
            placeholder="Order number, member, email"
          />
        </div>
        <div>
          <label htmlFor="order-window-filter" className="sr-only">
            Filter by order window
          </label>
          <select
            id="order-window-filter"
            value={windowFilter}
            onChange={(e) => {
              setWindowFilter(e.target.value);
              setPage(1);
            }}
            className="form-input"
          >
            <option value="">All windows</option>
            {windows.map((windowItem) => (
              <option key={windowItem.id} value={windowItem.id}>
                {windowItem.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="order-status-filter" className="sr-only">
            Filter by status
          </label>
          <select
            id="order-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="form-input"
          >
            <option value="">All statuses</option>
            {Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="order-payment-filter" className="sr-only">
            Filter by payment status
          </label>
          <select
            id="order-payment-filter"
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value);
              setPage(1);
            }}
            className="form-input"
          >
            <option value="">All payments</option>
            {Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          {/* Every app settles separately, so reconciling a Zelle batch means
              seeing only the Zelle orders. */}
          <label htmlFor="order-method-filter" className="sr-only">
            Filter by payment method
          </label>
          <select
            id="order-method-filter"
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value);
              setPage(1);
            }}
            className="form-input"
          >
            <option value="">All methods</option>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn-secondary btn-md"
          onClick={() => {
            void exportCsv();
          }}
        >
          <Download className="h-4 w-4" />
          Export CSV
        </button>
      </div>

      {selected.length > 0 && (
        <div className="card-secondary mb-4 flex flex-wrap items-center gap-2 p-3">
          <span className="text-theme-text-secondary text-sm">{selected.length} selected</span>

          {/* Payment first: reconciling a Venmo/PayPal payout against a
              window is the job this screen exists for. */}
          <label htmlFor="bulk-payment-method" className="sr-only">
            Payment method for selected orders
          </label>
          <select
            id="bulk-payment-method"
            value={bulkPaymentMethod}
            onChange={(e) => setBulkPaymentMethod(e.target.value)}
            className="form-input-sm"
          >
            <option value="">Method (unchanged)</option>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <label htmlFor="bulk-payment-reference" className="sr-only">
            Payment reference
          </label>
          <input
            id="bulk-payment-reference"
            type="text"
            value={bulkReference}
            onChange={(e) => setBulkReference(e.target.value)}
            className="form-input-sm w-44"
            placeholder="Reference (optional)"
          />
          <button
            type="button"
            className="btn-success btn-sm"
            disabled={busy}
            onClick={() => {
              void runBulkMarkPaid();
            }}
          >
            <CircleDollarSign className="h-3.5 w-3.5" />
            Mark selected paid
          </button>

          <span className="border-theme-surface-border mx-1 h-5 border-l" aria-hidden="true" />

          <label htmlFor="bulk-status" className="sr-only">
            New status for selected orders
          </label>
          <select
            id="bulk-status"
            value={bulkStatus}
            onChange={(e) => setBulkStatus(e.target.value)}
            className="form-input-sm"
          >
            {Object.entries(ORDER_STATUS_LABELS)
              .filter(([value]) => value !== StoreOrderStatus.CANCELLED)
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy}
            onClick={() => {
              void runBulk();
            }}
          >
            Set status
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
        </div>
      ) : loadError ? (
        <LoadFailed message={loadError} onRetry={() => void load()} />
      ) : orders.length === 0 && (total === 0 || page === 1) ? (
        <EmptyState
          icon={ShoppingBag}
          title="No orders"
          description={
            windowFilter ||
            statusFilter ||
            paymentFilter ||
            methodFilter ||
            search.trim() ||
            submittedWithinHours ||
            openOnly
              ? 'No orders match these filters.'
              : 'Orders placed by members will appear here.'
          }
        />
      ) : (
        <>
          <label className="text-theme-text-secondary touch:min-h-11 mb-2 flex items-center gap-2 text-sm">
            <input type="checkbox" className="form-checkbox" checked={allSelected} onChange={toggleSelectAll} />
            Select all on this page ({orders.length})
          </label>

          <ul className="space-y-2">
            {orders.map((order) => (
              <li key={order.id} className="card-secondary flex flex-wrap items-center gap-3 p-3">
                {/* The box alone was 16px; the label gives it a finger-sized
                    target without changing its look. */}
                <label
                  className="touch-target-phone touch:-m-3 cursor-pointer"
                  data-testid={`select-order-${order.id}`}
                >
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    aria-label={`Select order ${order.orderNumber}`}
                    checked={selected.includes(order.id)}
                    onChange={() => toggleSelect(order.id)}
                  />
                </label>
                {/* The basis is what makes the row wrap: with none, the badges
                    and buttons kept their line on a phone and squeezed this
                    block until the order number broke over three lines. */}
                <div className="min-w-0 grow basis-56">
                  <p className="text-theme-text-primary text-sm">
                    {order.orderNumber} — {order.customerName}
                  </p>
                  <p className="text-theme-text-muted text-xs">
                    {formatDateTime(order.submittedAt, tz)} · {itemCountLabel(order)} ·{' '}
                    {formatCurrency(Number(order.total))}
                    {/* A cancelled order keeps its balance on the record, but nobody
                        owes it: the order dialog and My Orders read it the same way. */}
                    {amountOwed(order) > 0 ? ` · ${formatCurrency(amountOwed(order))} due` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className={`badge ${ORDER_STATUS_BADGES[order.status] ?? ''}`}>
                    {orderStatusLabel(order.status, order.fulfillmentMethod)}
                  </span>
                  <span className={`badge ${PAYMENT_STATUS_BADGES[order.paymentStatus] ?? ''}`}>
                    {PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}
                  </span>
                </div>
                {amountOwed(order) > 0 && (
                  <button
                    type="button"
                    className="btn-success btn-sm"
                    disabled={busy}
                    aria-label={`Mark ${order.orderNumber} paid`}
                    onClick={() => {
                      void markPaid(order);
                    }}
                  >
                    <CircleDollarSign className="h-3.5 w-3.5" aria-hidden="true" />
                    Mark paid
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  aria-label={`Manage ${order.orderNumber}`}
                  onClick={() => setDetailId(order.id)}
                >
                  Manage
                </button>
              </li>
            ))}
          </ul>

          <div className="mt-4">
            <Pagination currentPage={page} totalItems={total} pageSize={DEFAULT_PAGE_SIZE} onPageChange={setPage} />
          </div>
        </>
      )}

      <OrderDetailModal
        orderId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={() => {
          void load();
          onChanged();
        }}
      />
    </div>
  );
};
