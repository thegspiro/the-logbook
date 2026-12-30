/**
 * Store Windows Tab
 *
 * Order periods: open and close them (with the member email that goes with it),
 * and read the bulk-purchase tally the department takes to the vendor.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Lock,
  Pencil,
  Play,
  Plus,
  Trash2,
  Truck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { EmptyState } from '../../../components/ux/EmptyState';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatCurrency, formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import { storefrontService } from '../services/api';
import { formatDateOnly } from '../utils/formatting';
import {
  PAYMENT_POLICY_OPTIONS,
  WINDOW_STATUS_BADGES,
  WINDOW_STATUS_LABELS,
  type StoreOrderWindow,
  type StoreProduct,
  type StoreWindowSummary,
} from '../types';
import { LoadFailed } from './LoadFailed';
import { WindowFormModal } from './WindowFormModal';
import { ThreadSwatch } from './ThreadSwatch';
import { methodLabel } from '../utils/personalization';

interface StoreWindowsTabProps {
  onChanged: () => void;
  /** The store's own on/off switch; `undefined` while it has not loaded. */
  storeIsLive?: boolean | undefined;
  onOpenSettings?: (() => void) | undefined;
}

export const StoreWindowsTab: React.FC<StoreWindowsTabProps> = ({ onChanged, storeIsLive, onOpenSettings }) => {
  const tz = useTimezone();
  const [windows, setWindows] = useState<StoreOrderWindow[]>([]);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StoreOrderWindow | null>(null);
  const [summary, setSummary] = useState<StoreWindowSummary | null>(null);
  const [transition, setTransition] = useState<{
    window: StoreOrderWindow;
    action: 'open' | 'close';
  } | null>(null);
  const [notifyMembers, setNotifyMembers] = useState(true);
  const [transitionMessage, setTransitionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [vendorFor, setVendorFor] = useState<StoreOrderWindow | null>(null);
  const [vendorName, setVendorName] = useState('');
  const [vendorReference, setVendorReference] = useState('');
  const [expectedDelivery, setExpectedDelivery] = useState('');
  const [vendorNotify, setVendorNotify] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [windowList, productList] = await Promise.all([
        storefrontService.getWindows(),
        storefrontService.getProducts({}),
      ]);
      setWindows(windowList);
      setProducts(productList);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load order windows'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runTransition = useCallback(async () => {
    if (!transition) return;
    setBusy(true);
    try {
      if (transition.action === 'open') {
        await storefrontService.openWindow(transition.window.id, {
          notifyMembers,
          message: transitionMessage.trim() || undefined,
        });
        toast.success('Ordering is open');
      } else {
        await storefrontService.closeWindow(transition.window.id, {
          notifyMembers,
          message: transitionMessage.trim() || undefined,
        });
        toast.success('Ordering is closed');
      }
      setTransition(null);
      setTransitionMessage('');
      void load();
      onChanged();
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, transition.action === 'open' ? 'Could not open ordering' : 'Could not close ordering')
      );
    } finally {
      setBusy(false);
    }
  }, [load, notifyMembers, onChanged, transition, transitionMessage]);

  const markFulfilled = useCallback(
    async (windowItem: StoreOrderWindow) => {
      try {
        await storefrontService.fulfillWindow(windowItem.id);
        toast.success('Window marked fulfilled');
        void load();
        onChanged();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not mark the window fulfilled'));
      }
    },
    [load, onChanged]
  );

  const { confirm } = useConfirm();

  const cancelWindow = useCallback(
    async (windowItem: StoreOrderWindow) => {
      const ok = await confirm({
        title: `Cancel ${windowItem.name}?`,
        message:
          'Every order still open in this window is cancelled, and each member is told, by email too if order updates are on. The window cannot be reopened. ' +
          'If any order has a payment recorded or a payment report waiting, nothing is cancelled and you are told which orders to refund or settle first.',
        confirmLabel: 'Cancel window',
        cancelLabel: 'Keep window',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await storefrontService.cancelWindow(windowItem.id);
        toast.success(`${windowItem.name} cancelled`);
        void load();
        onChanged();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not cancel the window'));
      }
    },
    [confirm, load, onChanged]
  );

  const deleteWindow = useCallback(
    async (windowItem: StoreOrderWindow) => {
      const ok = await confirm({
        title: `Delete ${windowItem.name}?`,
        message: 'This window has no orders, so it is removed entirely.',
        confirmLabel: 'Delete window',
        cancelLabel: 'Keep window',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await storefrontService.deleteWindow(windowItem.id);
        toast.success(`${windowItem.name} deleted`);
        void load();
        onChanged();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not delete the window'));
      }
    },
    [confirm, load, onChanged]
  );

  const recordVendorOrder = useCallback(async () => {
    if (!vendorFor) return;
    setBusy(true);
    try {
      const result = await storefrontService.recordVendorOrder(vendorFor.id, {
        // Every box the dialog shows is sent: an emptied one clears the detail.
        vendorName: blankToNull(vendorName),
        vendorReference: blankToNull(vendorReference),
        expectedDeliveryDate: blankToNull(expectedDelivery),
        advanceOrders: true,
        notifyMembers: vendorNotify,
      });
      // Held-back orders come back named rather than failing the whole action,
      // so the quartermaster learns who still owes without losing the rest.
      const advanced = `${result.advanced} ${result.advanced === 1 ? 'order' : 'orders'} marked ordered`;
      if (result.skipped.length > 0) {
        toast.success(`${advanced} · ${result.skipped.length} held back, unpaid`);
      } else {
        toast.success(advanced);
      }
      setVendorFor(null);
      void load();
      onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not record the vendor order'));
    } finally {
      setBusy(false);
    }
  }, [expectedDelivery, load, onChanged, vendorFor, vendorName, vendorNotify, vendorReference]);

  const showSummary = useCallback(async (windowId: string) => {
    try {
      setSummary(await storefrontService.getWindowSummary(windowId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not load the tally'));
    }
  }, []);

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          className="btn-primary btn-md"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New order window
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
        </div>
      ) : loadError ? (
        <LoadFailed message={loadError} onRetry={() => void load()} />
      ) : windows.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No order windows yet"
          description="An order window is the period members can place orders in. Create one, then open it when you're ready."
        />
      ) : (
        <div className="space-y-3">
          {windows.map((windowItem) => (
            <article key={windowItem.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-theme-text-primary text-sm font-semibold">{windowItem.name}</h3>
                    <span className={`badge ${WINDOW_STATUS_BADGES[windowItem.status] ?? ''}`}>
                      {WINDOW_STATUS_LABELS[windowItem.status] ?? windowItem.status}
                    </span>
                  </div>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {windowItem.opensAt ? `Opens ${formatDateTime(windowItem.opensAt, tz)}` : 'No open time set'}
                    {windowItem.closesAt ? ` · Closes ${formatDateTime(windowItem.closesAt, tz)}` : ''}
                    {windowItem.expectedDeliveryDate
                      ? ` · Delivery ${formatDateOnly(windowItem.expectedDeliveryDate)}`
                      : ''}
                  </p>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {windowItem.orderCount} {windowItem.orderCount === 1 ? 'order' : 'orders'} ·{' '}
                    {formatCurrency(Number(windowItem.totalSales))} sold ·{' '}
                    {formatCurrency(Number(windowItem.outstandingBalance))} outstanding
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {windowItem.status !== 'open' &&
                    windowItem.status !== 'fulfilled' &&
                    windowItem.status !== 'cancelled' && (
                      <button
                        type="button"
                        className="btn-success btn-sm"
                        onClick={() => {
                          setTransition({ window: windowItem, action: 'open' });
                          setTransitionMessage('');
                          setNotifyMembers(windowItem.notifyOnOpen);
                        }}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Open ordering
                      </button>
                    )}
                  {(windowItem.status === 'closed' || windowItem.status === 'open') && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setVendorFor(windowItem);
                        setVendorName(windowItem.vendorName ?? '');
                        setVendorReference(windowItem.vendorReference ?? '');
                        setExpectedDelivery(windowItem.expectedDeliveryDate ?? '');
                        setVendorNotify(true);
                      }}
                    >
                      <Truck className="h-3.5 w-3.5" />
                      {windowItem.vendorOrderedAt ? 'Update vendor order' : 'Record vendor order'}
                    </button>
                  )}
                  {windowItem.status === 'open' && (
                    <button
                      type="button"
                      className="btn-warning btn-sm"
                      onClick={() => {
                        setTransition({ window: windowItem, action: 'close' });
                        setTransitionMessage('');
                        setNotifyMembers(true);
                      }}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Close ordering
                    </button>
                  )}
                  {windowItem.status === 'closed' && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        void markFulfilled(windowItem);
                      }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark fulfilled
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      void showSummary(windowItem.id);
                    }}
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    Tally
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      setEditing(windowItem);
                      setFormOpen(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  {/* A window that ever took an order is cancelled, so its orders
                      and their members are dealt with; one that never took an
                      order can simply go. The backend enforces the same split.
                      hasOrders, not orderCount: orderCount leaves cancelled
                      orders out, and the delete counts them. */}
                  {windowItem.hasOrders && windowItem.status !== 'cancelled' && windowItem.status !== 'fulfilled' && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm text-red-700 dark:text-red-300"
                      onClick={() => {
                        void cancelWindow(windowItem);
                      }}
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel window
                    </button>
                  )}
                  {!windowItem.hasOrders && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm text-red-700 dark:text-red-300"
                      onClick={() => {
                        void deleteWindow(windowItem);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <WindowFormModal
        isOpen={formOpen}
        window={editing}
        products={products}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          void load();
          onChanged();
        }}
      />

      <Modal
        isOpen={transition !== null}
        onClose={() => setTransition(null)}
        title={transition?.action === 'open' ? 'Open ordering' : 'Close ordering'}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary btn-md" onClick={() => setTransition(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-md"
              disabled={busy}
              onClick={() => {
                void runTransition();
              }}
            >
              {busy ? 'Working…' : transition?.action === 'open' ? 'Open ordering' : 'Close ordering'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {transition?.action === 'open' && storeIsLive === false ? (
            // Opening a window does not put the store online: ordering also
            // needs "Store is live for members", and while it is off members
            // are told the store is closed. Promising otherwise here is what
            // left a window open that nobody could order from.
            <p className="alert-warning text-sm">
              The window will open, but members can&apos;t order until the store is switched on — they&apos;ll see
              &ldquo;The store is closed&rdquo;.{' '}
              {onOpenSettings && (
                <button type="button" className="font-medium underline" onClick={onOpenSettings}>
                  Turn it on in Settings
                </button>
              )}
            </p>
          ) : (
            <p className="text-theme-text-secondary text-sm">
              {transition?.action === 'open'
                ? 'Members can place orders as soon as you open it.'
                : 'Members can no longer place orders in this window.'}
            </p>
          )}
          <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={notifyMembers}
              onChange={(e) => setNotifyMembers(e.target.checked)}
            />
            {transition?.action === 'open'
              ? 'Email the membership'
              : 'Email everyone who ordered about what happens next'}
          </label>
          <div>
            <label htmlFor="transition-message" className="form-label">
              Extra message for the email (optional)
            </label>
            <textarea
              id="transition-message"
              rows={3}
              value={transitionMessage}
              onChange={(e) => setTransitionMessage(e.target.value)}
              className="form-input"
            />
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={vendorFor !== null}
        onClose={() => setVendorFor(null)}
        title={vendorFor?.vendorOrderedAt ? 'Update vendor order' : 'Record vendor order'}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary btn-md" onClick={() => setVendorFor(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-md"
              disabled={busy}
              onClick={() => {
                void recordVendorOrder();
              }}
            >
              {busy ? 'Working…' : vendorFor?.vendorOrderedAt ? 'Update vendor order' : 'Record vendor order'}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-theme-text-secondary text-sm">
            Records which vendor you ordered from and when, and marks every eligible order <strong>ordered</strong>. You
            can also email the members who ordered.
          </p>
          {vendorFor?.vendorOrderedAt && (
            <p className="alert-info text-xs">
              Already recorded {formatDateTime(vendorFor.vendorOrderedAt, tz)}. Saving again updates the details. The
              recorded date moves to today only if more orders are marked ordered.
            </p>
          )}
          <div className="form-grid-2">
            <div>
              <label htmlFor="vendor-name" className="form-label">
                Vendor
              </label>
              <input
                id="vendor-name"
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                className="form-input"
                placeholder="Galls, Lion, the local embroidery shop…"
              />
            </div>
            <div>
              <label htmlFor="vendor-ref" className="form-label">
                PO / reference
              </label>
              <input
                id="vendor-ref"
                type="text"
                value={vendorReference}
                onChange={(e) => setVendorReference(e.target.value)}
                className="form-input"
                placeholder="Their order number"
              />
            </div>
          </div>
          <div>
            <label htmlFor="vendor-delivery" className="form-label">
              Expected delivery
            </label>
            <input
              id="vendor-delivery"
              type="date"
              value={expectedDelivery}
              onChange={(e) => setExpectedDelivery(e.target.value)}
              className="form-input"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Members see this date in the email, and in the store while the window is open.
            </p>
          </div>
          <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={vendorNotify}
              onChange={(e) => setVendorNotify(e.target.checked)}
            />
            {vendorFor?.vendorOrderedAt
              ? 'Email the members whose orders are newly marked ordered'
              : 'Email everyone who ordered'}
          </label>
        </div>
      </Modal>

      <Modal
        isOpen={summary !== null}
        onClose={() => setSummary(null)}
        title={summary ? `Tally — ${summary.windowName}` : 'Tally'}
        size="lg"
        footer={
          <div className="flex justify-end">
            <button type="button" className="btn-secondary btn-md" onClick={() => setSummary(null)}>
              Close
            </button>
          </div>
        }
      >
        <div>
          {summary && (
            <>
              <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="text-theme-text-muted text-xs">Orders</p>
                  <p className="text-theme-text-primary text-lg font-semibold">{summary.orderCount}</p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Members</p>
                  <p className="text-theme-text-primary text-lg font-semibold">{summary.memberCount}</p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Collected</p>
                  <p className="text-lg font-semibold text-green-700 dark:text-green-400">
                    {formatCurrency(Number(summary.collected))}
                  </p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Outstanding</p>
                  <p className="text-lg font-semibold text-amber-700 dark:text-amber-400">
                    {formatCurrency(Number(summary.outstanding))}
                  </p>
                </div>
              </div>

              {/* What to buy, merged across members. On a personalized item
                  every detail row below is unique, so without this the
                  quartermaster would be adding up sizes by hand. */}
              {summary.sizeTotals.length > 0 && (
                <div className="mb-5">
                  <h4 className="text-theme-text-primary mb-1 text-sm font-semibold">Order this from the vendor</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-theme-text-muted text-left">
                          <th scope="col" className="py-1 pr-2 font-medium">
                            Item
                          </th>
                          <th scope="col" className="px-2 py-1 font-medium">
                            Option
                          </th>
                          <th scope="col" className="px-2 py-1 font-medium">
                            SKU
                          </th>
                          <th scope="col" className="py-1 pl-2 text-center font-medium">
                            Qty
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.sizeTotals.map((row) => (
                          <tr
                            key={`${row.productId ?? 'x'}-${row.variantLabel ?? ''}`}
                            className="border-theme-surface-border border-t"
                          >
                            <td className="text-theme-text-primary py-1.5 pr-2">{row.productName}</td>
                            <td className="text-theme-text-secondary px-2 py-1.5">{row.variantLabel ?? '—'}</td>
                            <td className="text-theme-text-muted px-2 py-1.5 font-mono text-xs">{row.sku ?? '—'}</td>
                            <td className="text-theme-text-primary py-1.5 pl-2 text-center font-semibold">
                              {row.quantity}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-theme-surface-border border-t-2">
                          <td className="text-theme-text-muted py-1.5 pr-2 text-xs uppercase" colSpan={3}>
                            Total units
                          </td>
                          <td className="text-theme-text-primary py-1.5 pl-2 text-center font-semibold">
                            {summary.sizeTotals.reduce((sum, row) => sum + row.quantity, 0)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* The active rule is restated here because this is where its
                  effect shows up — a shorter purchase order than the order
                  count implies is otherwise just confusing. */}
              {summary.paymentPolicy !== 'none' && (
                <p className="text-theme-text-muted mb-3 text-xs">
                  Payment rule:{' '}
                  <strong className="text-theme-text-secondary">
                    {PAYMENT_POLICY_OPTIONS.find((o) => o.value === summary.paymentPolicy)?.label ??
                      summary.paymentPolicy}
                  </strong>
                </p>
              )}

              {/* Held-back orders are shown, not silently dropped: the
                  quartermaster has to know who is being left out of the vendor
                  order — and chase them — before it goes in. */}
              {summary.heldTotals.length > 0 && (
                <div className="alert-warning mb-5">
                  <p className="text-sm font-semibold">
                    Held back — unpaid ({summary.heldOrderCount} {summary.heldOrderCount === 1 ? 'order' : 'orders'})
                  </p>
                  <p className="mt-0.5 text-xs">
                    This store requires payment before the vendor order, so these are not in the totals above. Record
                    their payment to include them.
                  </p>
                  <ul className="mt-2 space-y-0.5 text-xs">
                    {summary.heldTotals.map((row) => (
                      <li key={`held-${row.productId ?? 'x'}-${row.variantLabel ?? ''}`}>
                        {row.productName} · {row.variantLabel ?? '—'} · x{row.quantity}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <h4 className="text-theme-text-primary mb-1 text-sm font-semibold">Line detail</h4>
              {/* The panel gives this table a ~622px card at every screen size,
                  and the seven columns need ~629px with WebKit's wider text, so
                  it reflows on its card's width rather than the viewport's. */}
              <div className="rwd-table-container overflow-x-auto">
                <table className="rwd-table rwd-table-wide w-full text-sm">
                  <thead>
                    <tr className="text-theme-text-muted text-left">
                      <th scope="col" className="py-1 pr-2 font-medium">
                        Item
                      </th>
                      <th scope="col" className="px-2 py-1 font-medium">
                        Option
                      </th>
                      <th scope="col" className="px-2 py-1 font-medium">
                        Personalization
                      </th>
                      <th scope="col" className="px-2 py-1 font-medium">
                        Method
                      </th>
                      <th scope="col" className="px-2 py-1 font-medium">
                        Thread
                      </th>
                      <th scope="col" className="px-2 py-1 text-center font-medium">
                        Qty
                      </th>
                      <th scope="col" className="py-1 pl-2 text-right font-medium">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.tallies.map((row, index) => (
                      <tr
                        key={`${row.productId ?? 'x'}-${row.variantLabel ?? ''}-${row.personalizationText ?? ''}-${index}`}
                        className="border-theme-surface-border border-t"
                      >
                        <td data-label="Item" className="text-theme-text-primary py-1.5 pr-2">
                          {row.productName}
                        </td>
                        <td data-label="Option" className="text-theme-text-secondary px-2 py-1.5">
                          {row.variantLabel ?? '—'}
                        </td>
                        <td data-label="Personalization" className="text-theme-text-secondary px-2 py-1.5">
                          {row.personalizationText ?? '—'}
                        </td>
                        <td data-label="Method" className="text-theme-text-secondary px-2 py-1.5 whitespace-nowrap">
                          {row.personalizationText ? methodLabel(row.personalizationMethod) : '—'}
                        </td>
                        <td data-label="Thread" className="text-theme-text-secondary px-2 py-1.5">
                          {/* Engraved rows carry no colour — the backend drops
                              it, so an engraver is never sent a thread. */}
                          {row.personalizationThreadColor ? (
                            <ThreadSwatch color={row.personalizationThreadColor} />
                          ) : (
                            '—'
                          )}
                        </td>
                        <td data-label="Qty" className="text-theme-text-primary px-2 py-1.5 text-center font-medium">
                          {row.quantity}
                        </td>
                        <td data-label="Total" className="text-theme-text-secondary py-1.5 pl-2 text-right">
                          {formatCurrency(Number(row.lineTotal))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};
