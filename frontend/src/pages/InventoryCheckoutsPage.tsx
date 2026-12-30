/**
 * Temporary Loans Page
 *
 * Displays active and overdue inventory checkouts with check-in capability.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { DialogPanel } from '../components/ux/DialogPanel';
import toast from 'react-hot-toast';
import { Package, AlertTriangle, RefreshCw, ArrowDownToLine, Clock, Search, CalendarClock } from 'lucide-react';
import { inventoryService } from '../services/api';
import type { UserCheckoutItem } from '../services/api';
import { MobileCheckoutCard } from '../components/ux/MobileCheckoutCard';
import { RETURN_CONDITION_OPTIONS } from '../constants/enums';
import { getErrorMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { useDeepLinkedRecord } from '../hooks/useDeepLinkedRecord';
import { formatNumber, getTodayLocalDate, localToUTC } from '../utils/dateFormatting';
import { formatLoanDate } from '../modules/inventory/utils/loanDate';
import { useDiscardGuard } from '../hooks/useDiscardGuard';
import { useCounterCompletion, useRefreshHeader } from '../modules/inventory/components/quartermasterShell';
import { LoadErrorAlert } from '../modules/inventory/components/LoadErrorAlert';
import { useTablist } from '../hooks/useTablist';

type TabView = 'active' | 'overdue';

interface CheckInModalState {
  open: boolean;
  checkoutId: string;
  itemName: string;
}

export const InventoryCheckoutsPage: React.FC = () => {
  const tablist = useTablist();
  const tz = useTimezone();
  // The dashboard's Overdue returns tile links here as ?status=overdue, so the
  // tab it counted is the one that opens. Read once to seed the tab rather than
  // derived on every render: the deep-linked check-in below also picks a tab,
  // and it consumes its own parameter in the same pass.
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabView>(() =>
    searchParams.get('status') === 'overdue' ? 'overdue' : 'active'
  );
  // A tab chosen by hand is written back, so a refresh or a shared link keeps
  // it, and leaving the Overdue tab clears the tile's filter from the URL.
  const selectTab = (tab: TabView) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    if (tab === 'overdue') next.set('status', 'overdue');
    else next.delete('status');
    setSearchParams(next, { replace: true });
  };
  const [activeCheckouts, setActiveCheckouts] = useState<UserCheckoutItem[]>([]);
  const [overdueCheckouts, setOverdueCheckouts] = useState<UserCheckoutItem[]>([]);
  // The department's whole count. The lists stop at the endpoint's maximum.
  const [totals, setTotals] = useState({ active: 0, overdue: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [checkInModal, setCheckInModal] = useState<CheckInModalState>({ open: false, checkoutId: '', itemName: '' });
  const [returnCondition, setReturnCondition] = useState('good');
  const [damageNotes, setDamageNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [extendModal, setExtendModal] = useState<{
    open: boolean;
    checkoutId: string;
    itemName: string;
    currentDue: string;
  }>({ open: false, checkoutId: '', itemName: '', currentDue: '' });
  const [extendDate, setExtendDate] = useState('');

  const fetchCheckouts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [activeData, overdueData] = await Promise.all([
        inventoryService.getActiveTemporaryLoans(),
        inventoryService.getOverdueTemporaryLoans(),
      ]);
      setActiveCheckouts(activeData.checkouts || []);
      setOverdueCheckouts(overdueData.checkouts || []);
      setTotals({ active: activeData.total, overdue: overdueData.total });
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load temporary loans'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchCheckouts();
  }, [fetchCheckouts]);
  useCounterCompletion(() => void fetchCheckouts());
  const refreshHeader = useRefreshHeader();

  // "Check in" on the inventory hub's attention queue names the loan it was
  // about. Both lists are searched, and the tab holding the match is selected
  // before the modal opens — landing on the check-in dialog over the wrong tab
  // would leave a confusing list behind it once the dialog closes.
  const allCheckouts = useMemo(() => [...overdueCheckouts, ...activeCheckouts], [overdueCheckouts, activeCheckouts]);
  useDeepLinkedRecord(
    'checkout',
    allCheckouts,
    (checkout) => checkout.checkout_id,
    (checkout) => {
      setActiveTab(overdueCheckouts.some((o) => o.checkout_id === checkout.checkout_id) ? 'overdue' : 'active');
      setCheckInModal({ open: true, checkoutId: checkout.checkout_id, itemName: checkout.item_name });
    }
  );

  const handleCheckIn = async () => {
    if (!checkInModal.checkoutId) return;
    setSubmitting(true);
    try {
      await inventoryService.checkInTemporaryLoan(checkInModal.checkoutId, returnCondition, damageNotes || undefined);
      toast.success(`${checkInModal.itemName} checked in`);
      setCheckInModal({ open: false, checkoutId: '', itemName: '' });
      setReturnCondition('good');
      setDamageNotes('');
      refreshHeader();
      await fetchCheckouts();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to check in item'));
    } finally {
      setSubmitting(false);
    }
  };

  const requestCloseCheckIn = useDiscardGuard({
    isDirty: checkInModal.open && damageNotes.trim() !== '',
    onClose: () => {
      setCheckInModal({ open: false, checkoutId: '', itemName: '' });
      setDamageNotes('');
    },
  });

  const openCheckInModal = (checkoutId: string, itemName: string) => {
    setCheckInModal({ open: true, checkoutId, itemName });
    setReturnCondition('good');
    setDamageNotes('');
  };

  const handleExtend = async () => {
    if (!extendModal.checkoutId || !extendDate) return;
    setSubmitting(true);
    try {
      // A picked date means "back by the end of that day" in the department's
      // zone. new Date('2026-10-05') is UTC midnight, which in any US zone is
      // the evening before, so the loan showed as due a day early.
      await inventoryService.extendTemporaryLoan(extendModal.checkoutId, localToUTC(`${extendDate}T23:59`, tz));
      toast.success('Return date extended');
      setExtendModal({ open: false, checkoutId: '', itemName: '', currentDue: '' });
      setExtendDate('');
      refreshHeader();
      await fetchCheckouts();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to extend temporary loan'));
    } finally {
      setSubmitting(false);
    }
  };

  const currentList = activeTab === 'active' ? activeCheckouts : overdueCheckouts;
  const filteredList = searchQuery.trim()
    ? currentList.filter(
        (c) =>
          c.item_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (c.user_name && c.user_name.toLowerCase().includes(searchQuery.toLowerCase()))
      )
    : currentList;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center space-y-4" role="status" aria-live="polite">
          <RefreshCw className="text-theme-text-muted h-10 w-10 animate-spin" aria-hidden="true" />
          <p className="text-theme-text-secondary text-sm">Loading temporary loans…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div className="py-6 sm:py-8">
        {/* The Quartermaster header above carries the page's h1. */}
        <div className="split-row mb-6 gap-3 sm:items-center">
          <div className="split-row-main flex items-center gap-3">
            <div className="shrink-0 rounded-lg bg-purple-600 p-2">
              <Clock className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-theme-text-primary text-xl font-bold">Temporary Loans</h2>
              <p className="text-theme-text-muted text-sm">Gear expected back by a date</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void fetchCheckouts();
              refreshHeader();
            }}
            className="split-row-aside btn-secondary btn-md shrink-0 self-start sm:self-auto"
            aria-label="Refresh"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Error */}
        {error && <LoadErrorAlert message={error} onRetry={() => void fetchCheckouts()} className="mb-6" />}

        {/* Tabs */}
        <div className="tab-scroll mb-6" role="tablist" {...tablist} aria-label="Temporary loan views">
          <button
            onClick={() => selectTab('active')}
            role="tab"
            aria-selected={activeTab === 'active'}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium ${
              activeTab === 'active'
                ? 'border-b-2 border-blue-500 text-blue-700 dark:text-blue-400'
                : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            Active Temporary Loans
            {totals.active > 0 && (
              <span className="ml-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-500/20 dark:text-blue-400">
                {totals.active}
              </span>
            )}
          </button>
          <button
            onClick={() => selectTab('overdue')}
            role="tab"
            aria-selected={activeTab === 'overdue'}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium ${
              activeTab === 'overdue'
                ? 'border-b-2 border-red-500 text-red-700 dark:text-red-400'
                : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Overdue
            {totals.overdue > 0 && (
              <span className="ml-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:bg-red-500/20 dark:text-red-400">
                {totals.overdue}
              </span>
            )}
          </button>
        </div>

        {/* Search */}
        <div className="mb-6">
          <div className="relative max-w-md">
            <Search
              className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transform"
              aria-hidden="true"
            />
            <label htmlFor="checkout-search" className="sr-only">
              Search temporary loans
            </label>
            <input
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              id="checkout-search"
              type="text"
              aria-label="Search by item or member name…"
              placeholder="Search by item or member name…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="form-input placeholder-theme-text-muted pr-4 pl-10"
            />
          </div>
        </div>

        {currentList.length < totals[activeTab] && (
          <p className="alert-warning mb-4 text-sm" role="status">
            Showing {formatNumber(currentList.length)} of {formatNumber(totals[activeTab])} loans. Search looks only
            through the ones shown.
          </p>
        )}

        {/* Content */}
        <div role="tabpanel">
          {error ? null : filteredList.length === 0 && searchQuery.trim() ? (
            <div className="card-secondary p-8 text-center">
              <Search className="text-theme-text-muted mx-auto mb-4 h-12 w-12" aria-hidden="true" />
              <p className="text-theme-text-muted">No temporary loans match this search.</p>
            </div>
          ) : filteredList.length === 0 ? (
            <div className="card-secondary p-8 text-center">
              <Package className="text-theme-text-muted mx-auto mb-4 h-12 w-12" aria-hidden="true" />
              <h3 className="text-theme-text-primary mb-2 text-lg font-semibold">
                {activeTab === 'active' ? 'No Active Temporary Loans' : 'No Overdue Temporary Loans'}
              </h3>
              <p className="text-theme-text-muted">
                {activeTab === 'active'
                  ? 'There are no active temporary loans.'
                  : 'All temporary loans are within their expected return dates.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile card view */}
              <div className="space-y-3 sm:hidden">
                {filteredList.map((checkout) => (
                  <MobileCheckoutCard
                    key={checkout.checkout_id}
                    itemName={checkout.item_name}
                    memberName={checkout.user_name || undefined}
                    checkoutDate={formatLoanDate(checkout.checked_out_at, tz)}
                    dueDate={checkout.expected_return_at ? formatLoanDate(checkout.expected_return_at, tz) : undefined}
                    isOverdue={checkout.is_overdue}
                    onCheckIn={() => openCheckInModal(checkout.checkout_id, checkout.item_name)}
                    onExtend={() => {
                      setExtendModal({
                        open: true,
                        checkoutId: checkout.checkout_id,
                        itemName: checkout.item_name,
                        currentDue: checkout.expected_return_at || '',
                      });
                      setExtendDate('');
                    }}
                  />
                ))}
                <div className="text-theme-text-muted py-2 text-center text-xs">
                  {filteredList.length} temporary loan{filteredList.length !== 1 ? 's' : ''}
                </div>
              </div>
              {/* Desktop table view */}
              <div className="card-secondary hidden overflow-hidden sm:block">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-theme-surface-border bg-theme-surface border-b">
                        <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                          Item Name
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted hidden p-3 text-left text-xs font-medium uppercase sm:table-cell"
                        >
                          Member
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted hidden p-3 text-left text-xs font-medium uppercase sm:table-cell"
                        >
                          Loaned Date
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted hidden p-3 text-left text-xs font-medium uppercase sm:table-cell"
                        >
                          Due Date
                        </th>
                        <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                          Status
                        </th>
                        <th scope="col" className="text-theme-text-muted p-3 text-left text-xs font-medium uppercase">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredList.map((checkout) => (
                        <tr
                          key={checkout.checkout_id}
                          className={`border-theme-surface-border hover:bg-theme-surface-hover border-b ${
                            checkout.is_overdue ? 'bg-red-500/5' : ''
                          }`}
                        >
                          <td className="p-3">
                            <p className="text-theme-text-primary text-sm font-medium">{checkout.item_name}</p>
                          </td>
                          <td className="text-theme-text-secondary hidden p-3 text-sm sm:table-cell">
                            {checkout.user_name || '--'}
                          </td>
                          <td className="text-theme-text-secondary hidden p-3 text-sm sm:table-cell">
                            {formatLoanDate(checkout.checked_out_at, tz)}
                          </td>
                          <td className="text-theme-text-secondary hidden p-3 text-sm sm:table-cell">
                            {checkout.expected_return_at ? formatLoanDate(checkout.expected_return_at, tz) : '--'}
                          </td>
                          <td className="p-3">
                            {checkout.is_overdue ? (
                              <span className="inline-flex items-center rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/20 dark:text-red-400">
                                Overdue
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-green-500/10 px-2.5 py-0.5 text-xs font-medium text-green-800 dark:bg-green-500/20 dark:text-green-400">
                                Active
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => openCheckInModal(checkout.checkout_id, checkout.item_name)}
                                className="btn-info flex items-center gap-1.5 px-3 py-1.5 text-xs"
                              >
                                <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
                                Check In
                              </button>
                              <button
                                onClick={() => {
                                  setExtendModal({
                                    open: true,
                                    checkoutId: checkout.checkout_id,
                                    itemName: checkout.item_name,
                                    currentDue: checkout.expected_return_at || '',
                                  });
                                  setExtendDate('');
                                }}
                                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors"
                                title="Extend return date"
                              >
                                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                                <span className="hidden sm:inline">Extend</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-theme-surface-border text-theme-text-muted border-t p-3 text-xs">
                  {filteredList.length} temporary loan{filteredList.length !== 1 ? 's' : ''}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Check In Modal */}
        {checkInModal.open && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkin-modal-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') requestCloseCheckIn();
            }}
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel onClose={requestCloseCheckIn} className="relative z-10 w-full max-w-md">
                <div className="px-4 pt-5 pb-4 sm:px-6">
                  <h3 id="checkin-modal-title" className="text-theme-text-primary mb-4 text-lg font-medium">
                    Check In: {checkInModal.itemName}
                  </h3>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="return-condition"
                        className="text-theme-text-primary mb-1 block text-sm font-medium"
                      >
                        Return Condition <span aria-hidden="true">*</span>
                      </label>
                      <select
                        id="return-condition"
                        value={returnCondition}
                        onChange={(e) => setReturnCondition(e.target.value)}
                        className="form-input"
                      >
                        {RETURN_CONDITION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="damage-notes" className="text-theme-text-primary mb-1 block text-sm font-medium">
                        Damage Notes (optional)
                      </label>
                      <textarea
                        id="damage-notes"
                        rows={3}
                        value={damageNotes}
                        onChange={(e) => setDamageNotes(e.target.value)}
                        placeholder="Describe any damage or issues…"
                        className="form-input"
                      />
                    </div>
                  </div>
                </div>

                <div className="bg-theme-input-bg flex flex-col-reverse gap-2 rounded-b-lg px-4 py-3 sm:flex-row sm:justify-end sm:gap-0 sm:space-x-3 sm:px-6">
                  <button
                    onClick={requestCloseCheckIn}
                    className="border-theme-input-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      void handleCheckIn();
                    }}
                    disabled={submitting}
                    className="btn-info inline-flex items-center space-x-2"
                  >
                    {submitting && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    <span>{submitting ? 'Checking In…' : 'Check In'}</span>
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}

        {/* Extend Temporary Loan Modal */}
        {extendModal.open && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="extend-modal-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setExtendModal({ open: false, checkoutId: '', itemName: '', currentDue: '' });
            }}
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel
                onClose={() => setExtendModal({ open: false, checkoutId: '', itemName: '', currentDue: '' })}
                className="relative z-10 w-full max-w-sm"
              >
                <div className="px-4 pt-5 pb-4 sm:px-6">
                  <h3 id="extend-modal-title" className="text-theme-text-primary mb-1 text-lg font-medium">
                    Extend Return Date
                  </h3>
                  <p className="text-theme-text-muted mb-4 text-sm">{extendModal.itemName}</p>
                  {extendModal.currentDue && (
                    <p className="text-theme-text-secondary mb-3 text-xs">
                      Currently due: {formatLoanDate(extendModal.currentDue, tz)}
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="admin-extend-date"
                      className="text-theme-text-primary mb-1 block text-sm font-medium"
                    >
                      New return date *
                    </label>
                    <input
                      id="admin-extend-date"
                      type="date"
                      value={extendDate}
                      min={getTodayLocalDate(tz)}
                      onChange={(e) => setExtendDate(e.target.value)}
                      className="form-input focus:ring-emerald-500"
                    />
                  </div>
                </div>
                <div className="bg-theme-input-bg flex flex-col-reverse gap-2 rounded-b-lg px-4 py-3 sm:flex-row sm:justify-end sm:gap-0 sm:space-x-3 sm:px-6">
                  <button
                    onClick={() => setExtendModal({ open: false, checkoutId: '', itemName: '', currentDue: '' })}
                    className="border-theme-input-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      void handleExtend();
                    }}
                    disabled={submitting || !extendDate}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {submitting ? 'Extending…' : 'Extend'}
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default InventoryCheckoutsPage;
