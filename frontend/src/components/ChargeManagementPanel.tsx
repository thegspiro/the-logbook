import React, { useEffect, useState, useCallback } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import { FormField } from '../components/ux/FormField';
import { DollarSign, CheckCircle, XCircle, Clock, AlertTriangle } from 'lucide-react';
import { inventoryService } from '../services/inventoryService';
import type { IssuanceChargeListItem } from '../services/eventServices';
import { getErrorMessage, toAppError } from '../utils/errorHandling';
import { formatDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { inventoryWord } from '../modules/inventory/utils/inventoryWords';
import { formatCurrency } from '@/utils/currencyFormatting';
import toast from 'react-hot-toast';

// Mirrors IssuanceChargeRequest.reason (FreeText).
const REASON_MAX = 2000;

const CHARGE_STATUS_BADGES: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400',
  charged: 'bg-red-500/10 text-red-700 dark:text-red-400',
  waived: 'bg-gray-500/10 text-gray-600 dark:text-gray-400',
};

/** What the row is worth: the amount billed, or the replacement cost until then. */
const rowAmount = (item: IssuanceChargeListItem): string => {
  if (item.charge_status === 'waived') return 'None';
  return formatCurrency(item.charge_amount ?? item.suggested_charge ?? null);
};

const ChargeManagementPanel: React.FC = () => {
  const tz = useTimezone();
  const [allItems, setAllItems] = useState<IssuanceChargeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<string>('');
  const [totals, setTotals] = useState({ pending: 0, charged: 0, waived: 0 });
  const [actionModal, setActionModal] = useState<{
    open: boolean;
    item: IssuanceChargeListItem | null;
    action: string;
  }>({ open: false, item: null, action: '' });
  const [chargeAmount, setChargeAmount] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadCharges = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      // Always every charge: the three tiles total the department, and a
      // filtered request made the other two read $0.00.
      const data = await inventoryService.getCharges();
      setAllItems(data.items);
      setTotals({
        pending: Number(data.total_pending),
        charged: Number(data.total_charged),
        waived: data.total_waived,
      });
      return data.items;
    } catch (err: unknown) {
      setLoadFailed(true);
      toast.error(getErrorMessage(err, 'Failed to load charges'));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const items = filter ? allItems.filter((item) => item.charge_status === filter) : allItems;

  useEffect(() => {
    void loadCharges();
  }, [loadCharges]);

  // A reversed charge goes back to pending, where it can be charged again at
  // the right amount or waived.
  const reversing = actionModal.action === 'pending';

  const handleAction = async () => {
    if (!actionModal.item) return;
    setSubmitting(true);
    try {
      const amount = chargeAmount ? parseFloat(chargeAmount) : undefined;
      if (reversing) {
        await inventoryService.updateIssuanceCharge(
          actionModal.item.issuance_id,
          actionModal.action,
          undefined,
          reverseReason.trim(),
          Number(actionModal.item.charge_amount)
        );
      } else {
        await inventoryService.updateIssuanceCharge(actionModal.item.issuance_id, actionModal.action, amount);
      }
      toast.success(
        reversing ? 'Charge reversed' : `Charge ${actionModal.action === 'charged' ? 'applied' : 'waived'}`
      );
      setActionModal({ open: false, item: null, action: '' });
      setChargeAmount('');
      setReverseReason('');
      await loadCharges();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update charge'));
      if (toAppError(err).status === 409) {
        // Another officer changed the charge. Show the one there now, keeping
        // the typed reason, or close if there is no longer one to reverse.
        const current = (await loadCharges())?.find((i) => i.issuance_id === actionModal.item?.issuance_id);
        if (current?.charge_status === 'charged') setActionModal({ ...actionModal, item: current });
        else setActionModal({ open: false, item: null, action: '' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  // A blank or $0 amount recorded "charged $0.00". Waive is the action for
  // billing nothing. The server refuses it as well.
  const actionLabel = reversing ? 'Reverse Charge' : actionModal.action === 'charged' ? 'Apply Charge' : 'Waive Charge';
  const chargeAmountMissing = actionModal.action === 'charged' && !(parseFloat(chargeAmount) > 0);

  const openChargeModal = (item: IssuanceChargeListItem) => {
    setActionModal({ open: true, item, action: 'charged' });
    const defaultAmount = item.suggested_charge ? Number(item.suggested_charge).toFixed(2) : '';
    setChargeAmount(defaultAmount);
  };

  const openReverseModal = (item: IssuanceChargeListItem) => {
    setActionModal({ open: true, item, action: 'pending' });
    setChargeAmount('');
    setReverseReason('');
  };

  const openWaiveModal = (item: IssuanceChargeListItem) => {
    setActionModal({ open: true, item, action: 'waived' });
    setChargeAmount('');
  };

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4">
          <div className="mb-1 flex items-center gap-2">
            <Clock className="h-4 w-4 text-yellow-700 dark:text-yellow-400" />
            <span className="text-sm font-medium text-yellow-700 dark:text-yellow-400">Pending</span>
          </div>
          <p className="text-2xl font-bold text-yellow-700 dark:text-yellow-300">{formatCurrency(totals.pending)}</p>
        </div>
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <div className="mb-1 flex items-center gap-2">
            <DollarSign className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="text-sm font-medium text-red-700 dark:text-red-400">Charged</span>
          </div>
          <p className="text-2xl font-bold text-red-700 dark:text-red-300">{formatCurrency(totals.charged)}</p>
        </div>
        <div className="rounded-lg border border-gray-500/30 bg-gray-500/10 p-4">
          <div className="mb-1 flex items-center gap-2">
            <XCircle className="h-4 w-4 text-gray-600 dark:text-gray-400" />
            <span className="text-sm font-medium text-gray-700 dark:text-gray-400">Waived</span>
          </div>
          <p className="text-2xl font-bold text-gray-700 dark:text-gray-300">
            {totals.waived} {totals.waived === 1 ? 'charge' : 'charges'}
          </p>
        </div>
      </div>

      {/* Filter */}
      <div className="flex items-center gap-2">
        <label htmlFor="charge-filter" className="text-theme-text-secondary text-sm">
          Filter:
        </label>
        <select
          id="charge-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="form-input max-w-[200px] text-sm"
        >
          <option value="">All</option>
          <option value="pending">Pending</option>
          <option value="charged">Charged</option>
          <option value="waived">Waived</option>
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <div className="card p-8 text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-emerald-500" />
        </div>
      ) : loadFailed ? (
        <div className="alert-danger flex items-center justify-between gap-3" role="alert">
          <p className="text-theme-alert-danger-text text-sm">The charges could not be loaded.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadCharges()}>
            Try again
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="card p-8 text-center">
          <DollarSign className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-secondary">No charge records found.</p>
        </div>
      ) : (
        <>
          {/* Mobile cards */}
          <div className="space-y-3 sm:hidden">
            {items.map((item) => (
              <div key={item.issuance_id} className="card p-4">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-theme-text-primary text-sm font-medium">{item.item_name}</h4>
                    <p className="text-theme-text-muted text-xs">{item.user_name}</p>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${CHARGE_STATUS_BADGES[item.charge_status] ?? ''}`}
                  >
                    {inventoryWord(item.charge_status)}
                  </span>
                </div>
                <div className="text-theme-text-secondary flex items-center justify-between text-xs">
                  <span>Qty: {item.quantity_issued}</span>
                  <span>{rowAmount(item)}</span>
                </div>
                {item.charge_status === 'pending' && (
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={() => openChargeModal(item)}
                      className="flex-1 rounded-lg bg-red-800 px-3 py-1.5 text-xs text-white transition-colors hover:bg-red-900"
                    >
                      Charge
                    </button>
                    <button
                      onClick={() => openWaiveModal(item)}
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover flex-1 rounded-lg border px-3 py-1.5 text-xs transition-colors"
                    >
                      Waive
                    </button>
                  </div>
                )}
                {item.charge_status === 'charged' && (
                  <button
                    onClick={() => openReverseModal(item)}
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 mt-3 w-full rounded-lg border px-3 py-1.5 text-xs transition-colors"
                  >
                    Reverse charge
                  </button>
                )}
              </div>
            ))}
          </div>
          {/* Desktop table */}
          <div className="card rwd-table-container hidden overflow-hidden overflow-x-auto sm:block">
            <table className="rwd-table rwd-table-wide w-full text-sm">
              <thead>
                <tr className="border-theme-surface-border bg-theme-surface-secondary border-b">
                  <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                    Item
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                    Member
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-center text-xs font-medium uppercase">
                    Qty
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                    Condition
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-right text-xs font-medium uppercase">
                    Amount
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-center text-xs font-medium uppercase">
                    Status
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                    Issued
                  </th>
                  <th scope="col" className="text-theme-text-muted p-3 text-center text-xs font-medium uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.issuance_id} className="border-theme-surface-border border-b">
                    <td data-label="Item" className="text-theme-text-primary p-3 font-medium">
                      {item.item_name}
                    </td>
                    <td data-label="Member" className="text-theme-text-secondary p-3">
                      {item.user_name}
                    </td>
                    <td data-label="Qty" className="text-theme-text-secondary p-3 text-center">
                      {item.quantity_issued}
                    </td>
                    <td data-label="Condition" className="text-theme-text-secondary p-3">
                      {inventoryWord(item.return_condition) || '--'}
                    </td>
                    <td data-label="Amount" className="text-theme-text-primary p-3 text-right font-medium">
                      {rowAmount(item)}
                    </td>
                    <td data-label="Status" className="p-3 text-center">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${CHARGE_STATUS_BADGES[item.charge_status] ?? ''}`}
                      >
                        {inventoryWord(item.charge_status)}
                      </span>
                    </td>
                    <td data-label="Issued" className="text-theme-text-muted p-3 text-xs">
                      {formatDate(item.issued_at, tz)}
                    </td>
                    <td data-label="Actions" className="p-3 text-center">
                      {item.charge_status === 'pending' && (
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => openChargeModal(item)}
                            className="rounded bg-red-800 px-2 py-1 text-xs text-white transition-colors hover:bg-red-900"
                            title="Apply charge"
                          >
                            Charge
                          </button>
                          <button
                            onClick={() => openWaiveModal(item)}
                            className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded border px-2 py-1 text-xs transition-colors"
                            title="Waive charge"
                          >
                            Waive
                          </button>
                        </div>
                      )}
                      {item.charge_status === 'charged' && (
                        <button
                          onClick={() => openReverseModal(item)}
                          className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 rounded border px-2 py-1 text-xs transition-colors"
                        >
                          Reverse charge
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Charge/Waive Modal */}
      {actionModal.open && actionModal.item && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="charge-action-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setActionModal({ open: false, item: null, action: '' });
          }}
        >
          <div className="flex min-h-screen items-center justify-center px-4">
            <div className="modal-overlay" aria-hidden="true" />
            <DialogPanel
              onClose={() => setActionModal({ open: false, item: null, action: '' })}
              className="relative w-full max-w-md"
            >
              <div className="px-4 pt-5 pb-4 sm:px-6">
                <div className="mb-4 flex items-center gap-2">
                  {actionModal.action === 'charged' ? (
                    <AlertTriangle className="h-5 w-5 text-red-500" />
                  ) : (
                    <CheckCircle className="h-5 w-5 text-green-500" />
                  )}
                  <h3 id="charge-action-title" className="text-theme-text-primary text-lg font-medium">
                    {actionLabel}
                  </h3>
                </div>
                <div className="space-y-3">
                  <div className="bg-theme-surface-secondary rounded-lg p-3">
                    <p className="text-theme-text-primary text-sm font-medium">{actionModal.item.item_name}</p>
                    <p className="text-theme-text-muted text-xs">
                      {actionModal.item.user_name} — Qty: {actionModal.item.quantity_issued}
                    </p>
                    {actionModal.item.return_condition && (
                      <p className="text-theme-text-muted mt-1 text-xs capitalize">
                        Returned in {actionModal.item.return_condition.replace(/_/g, ' ')} condition
                      </p>
                    )}
                  </div>
                  {actionModal.action === 'charged' && (
                    <div>
                      <label
                        htmlFor="charge-amount"
                        className="text-theme-text-secondary mb-1 block text-sm font-medium"
                      >
                        Charge Amount ($)
                      </label>
                      <input
                        inputMode="decimal"
                        id="charge-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={chargeAmount}
                        onChange={(e) => setChargeAmount(e.target.value)}
                        className="form-input"
                        placeholder="0.00"
                        aria-describedby="charge-amount-hint"
                      />
                      <p id="charge-amount-hint" className="text-theme-text-muted mt-1 text-xs">
                        Enter an amount above $0. To bill nothing, waive the charge instead. An applied charge can be
                        reversed later, with a reason.
                      </p>
                      {!actionModal.item.is_returned && Boolean(actionModal.item.suggested_charge) && (
                        <p className="text-theme-text-muted mt-1 text-xs">
                          Not returned, so the suggested amount is today&apos;s value:{' '}
                          {formatCurrency(actionModal.item.suggested_charge ?? null)}
                        </p>
                      )}
                      {actionModal.item.unit_cost_at_issuance && (
                        <p className="text-theme-text-muted mt-1 text-xs">
                          Cost when issued:{' '}
                          {formatCurrency(
                            Number(actionModal.item.unit_cost_at_issuance) * actionModal.item.quantity_issued
                          )}
                        </p>
                      )}
                    </div>
                  )}
                  {reversing && (
                    <>
                      <p className="text-theme-text-secondary text-sm">
                        This takes back the {formatCurrency(actionModal.item.charge_amount ?? null)} charge and returns
                        the item to pending, where it can be charged again or waived. The reversal, its reason and your
                        name are kept in the audit log.
                      </p>
                      <FormField
                        id="charge-reverse-reason"
                        label="Reason"
                        required
                        maxLength={REASON_MAX}
                        count={reverseReason.length}
                      >
                        {(field) => (
                          <textarea
                            {...field}
                            rows={3}
                            value={reverseReason}
                            onChange={(e) => setReverseReason(e.target.value)}
                            className="form-input"
                          />
                        )}
                      </FormField>
                    </>
                  )}
                  {actionModal.action === 'waived' && (
                    <p className="text-theme-text-secondary text-sm">
                      This will waive the charge for this item. No amount will be billed to the member.
                    </p>
                  )}
                </div>
              </div>
              <div className="bg-theme-input-bg flex justify-end gap-3 rounded-b-lg px-4 py-3 sm:px-6">
                <button
                  onClick={() => setActionModal({ open: false, item: null, action: '' })}
                  className="border-theme-input-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleAction();
                  }}
                  disabled={submitting || chargeAmountMissing || (reversing && !reverseReason.trim())}
                  className={`rounded-lg px-4 py-2 text-white transition-colors disabled:opacity-50 ${
                    actionModal.action === 'charged' ? 'bg-red-800 hover:bg-red-900' : 'bg-gray-600 hover:bg-gray-700'
                  }`}
                >
                  {submitting ? 'Processing…' : actionLabel}
                </button>
              </div>
            </DialogPanel>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChargeManagementPanel;
