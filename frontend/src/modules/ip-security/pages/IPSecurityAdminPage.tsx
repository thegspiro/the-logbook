/**
 * IP Security Admin Page
 *
 * Main admin page for managing IP exceptions, blocked attempts, and blocked countries.
 * Tabbed interface for IT administrators.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Shield, RefreshCw, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { PENDING_QUEUE_PAGE_SIZE, useIPSecurityStore } from '../store/ipSecurityStore';
import { IPExceptionTable } from '../components/IPExceptionTable';
import { BlockedAttemptsTable } from '../components/BlockedAttemptsTable';
import { BlockedCountriesTable } from '../components/BlockedCountriesTable';
import { Modal } from '../../../components/Modal';
import { Pagination } from '../../../components/ux';
import { getErrorMessage } from '../../../utils/errorHandling';
import {
  IPExceptionApprovalStatus,
  IP_EXCEPTION_STATUS_LABELS,
  IP_EXCEPTION_USE_CASE_LABELS,
} from '../../../constants/enums';
import type { CountryBlockRuleCreate } from '../types';
import { useConfirm } from '../../../contexts/ConfirmContext';

// `btn-md` rather than a hand-typed box: it carries the phone-only 44px
// minimum these tabs were missing (they rendered 36px tall). The selected fill
// is the primary red-800 every other segmented control uses, which also holds
// the 7:1 the palette is held to — white on blue-600 measured only 5.17:1.
const tabClass = (active: boolean) =>
  `btn-md font-medium transition-colors ${
    active ? 'bg-red-800 text-white' : 'text-theme-text-secondary hover:bg-theme-surface-hover'
  }`;

const inputClass = 'form-input';
const IP_LIST_PAGE_SIZE = 50;
const labelClass = 'form-label';

type Tab = 'pending' | 'all' | 'blocked-attempts' | 'blocked-countries';

const IPSecurityAdminPage: React.FC = () => {
  const { confirm } = useConfirm();
  const {
    pendingExceptions,
    allExceptions,
    allExceptionsTotal,
    blockedAttempts,
    blockedAttemptsTotal,
    blockedCountries,
    canManageCountries,
    isLoading,
    isSaving,
    error,
    fetchPendingExceptions,
    fetchAllExceptions,
    fetchBlockedAttempts,
    fetchBlockedCountries,
    approveException,
    rejectException,
    revokeException,
    addBlockedCountry,
    removeBlockedCountry,
    clearError,
  } = useIPSecurityStore();

  const [activeTab, setActiveTab] = useState<Tab>('pending');
  const [statusFilter, setStatusFilter] = useState('');
  // The All Exceptions and Blocked Attempts lists are paged by the server; the
  // page showed the newest 50 of each with no way past them, so an older
  // approved exception could not be revoked from here.
  const [allPage, setAllPage] = useState(1);
  const [attemptsPage, setAttemptsPage] = useState(1);

  // Action modals
  const [approveModal, setApproveModal] = useState<{ open: boolean; id: string }>({ open: false, id: '' });
  const [rejectModal, setRejectModal] = useState<{ open: boolean; id: string }>({ open: false, id: '' });
  const [revokeModal, setRevokeModal] = useState<{ open: boolean; id: string }>({ open: false, id: '' });
  // W74: each dialog opened on an id alone — no address, member or reason —
  // so the approver decided without seeing what they were approving.
  const exceptionById = (id: string) =>
    pendingExceptions.find((e) => e.id === id) ?? allExceptions.find((e) => e.id === id);
  const summary = (id: string) => {
    const exc = exceptionById(id);
    if (!exc) return null;
    return (
      <dl className="bg-theme-surface-secondary space-y-1 rounded-lg p-3 text-sm">
        <div className="flex gap-2">
          <dt className="text-theme-text-muted w-24 shrink-0">Address</dt>
          <dd className="text-theme-text-primary min-w-0 font-mono break-all">{exc.ipAddress}</dd>
        </div>
        {exc.userName && (
          <div className="flex gap-2">
            <dt className="text-theme-text-muted w-24 shrink-0">Member</dt>
            <dd className="text-theme-text-primary">{exc.userName}</dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="text-theme-text-muted w-24 shrink-0">Use case</dt>
          <dd className="text-theme-text-primary">
            {IP_EXCEPTION_USE_CASE_LABELS[exc.useCase ?? ''] ?? exc.useCase ?? '—'}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-theme-text-muted w-24 shrink-0">Reason</dt>
          <dd className="text-theme-text-primary">{exc.reason}</dd>
        </div>
        {exc.description && (
          <div className="flex gap-2">
            <dt className="text-theme-text-muted w-24 shrink-0">Details</dt>
            <dd className="text-theme-text-primary">{exc.description}</dd>
          </div>
        )}
      </dl>
    );
  };
  const [countryModal, setCountryModal] = useState(false);

  // Form states
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approvedDays, setApprovedDays] = useState<number | ''>('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [newCountry, setNewCountry] = useState<CountryBlockRuleCreate>({
    countryCode: '',
    reason: '',
    riskLevel: 'high',
  });

  const loadTab = useCallback(() => {
    if (activeTab === 'pending') void fetchPendingExceptions();
    if (activeTab === 'all')
      void fetchAllExceptions(statusFilter || undefined, IP_LIST_PAGE_SIZE, (allPage - 1) * IP_LIST_PAGE_SIZE);
    if (activeTab === 'blocked-attempts')
      void fetchBlockedAttempts(IP_LIST_PAGE_SIZE, (attemptsPage - 1) * IP_LIST_PAGE_SIZE);
    if (activeTab === 'blocked-countries') void fetchBlockedCountries();
  }, [
    activeTab,
    statusFilter,
    allPage,
    attemptsPage,
    fetchPendingExceptions,
    fetchAllExceptions,
    fetchBlockedAttempts,
    fetchBlockedCountries,
  ]);

  useEffect(() => {
    loadTab();
  }, [loadTab]);

  // The store's `error` is the list's load failure, shown in the card in
  // place of the table until a retry succeeds. It used to be toasted and
  // cleared at once, which left "No requests are waiting for review" on
  // screen while requests were waiting. A failed action clears it in its own
  // handler, after toasting the reason once.
  const failAction = (err: unknown, fallback: string) => {
    toast.error(getErrorMessage(err, fallback));
    clearError();
  };

  const openApprove = (id: string) => {
    setApprovalNotes('');
    setApprovedDays('');
    setApproveModal({ open: true, id });
  };
  const openReject = (id: string) => {
    setRejectionReason('');
    setRejectModal({ open: true, id });
  };
  const openRevoke = (id: string) => {
    setRevokeReason('');
    setRevokeModal({ open: true, id });
  };

  const handleApprove = async () => {
    try {
      const trimmedNotes = approvalNotes.trim();
      await approveException(approveModal.id, {
        ...(approvedDays ? { approvedDurationDays: approvedDays } : {}),
        ...(trimmedNotes ? { approvalNotes: trimmedNotes } : {}),
      });
      toast.success('Exception approved');
      setApproveModal({ open: false, id: '' });
      setApprovalNotes('');
      setApprovedDays('');
    } catch (err: unknown) {
      failAction(err, 'Failed to approve');
    }
  };

  const handleReject = async () => {
    if (!rejectionReason.trim()) return;
    try {
      await rejectException(rejectModal.id, { rejectionReason: rejectionReason.trim() });
      toast.success('Exception rejected');
      setRejectModal({ open: false, id: '' });
      setRejectionReason('');
    } catch (err: unknown) {
      failAction(err, 'Failed to reject');
    }
  };

  const handleRevoke = async () => {
    if (!revokeReason.trim()) return;
    try {
      await revokeException(revokeModal.id, { revokeReason: revokeReason.trim() });
      toast.success('Exception revoked');
      setRevokeModal({ open: false, id: '' });
      setRevokeReason('');
    } catch (err: unknown) {
      failAction(err, 'Failed to revoke');
    }
  };

  const handleAddCountry = async () => {
    if (!newCountry.countryCode.trim() || !newCountry.reason.trim()) return;
    try {
      const trimmedCountryName = newCountry.countryName?.trim();
      await addBlockedCountry({
        countryCode: newCountry.countryCode.trim().toUpperCase(),
        reason: newCountry.reason.trim(),
        riskLevel: newCountry.riskLevel,
        ...(trimmedCountryName ? { countryName: trimmedCountryName } : {}),
      });
      toast.success('Country added to block list');
      setCountryModal(false);
      setNewCountry({ countryCode: '', reason: '', riskLevel: 'high' });
    } catch (err: unknown) {
      failAction(err, 'Failed to add country');
    }
  };

  const handleRemoveCountry = async (code: string) => {
    if (
      !(await confirm({
        title: 'Unblock country',
        message: `Unblock ${code}? Requests from ${code} will be allowed again, for every organization on this server.`,
        confirmLabel: 'Unblock',
        cancelLabel: 'Keep blocked',
      }))
    )
      return;
    try {
      await removeBlockedCountry(code);
      toast.success(`${code} unblocked`);
    } catch (err: unknown) {
      failAction(err, 'Failed to remove country');
    }
  };

  const refresh = loadTab;

  // The queue is fetched one past the page, oldest first, because the endpoint
  // returns no total: the extra row only says that more are waiting. Deciding
  // one removes it from the list, and the next refresh brings the rest up.
  const pendingOverflow = pendingExceptions.length > PENDING_QUEUE_PAGE_SIZE;
  const pendingShown = pendingOverflow ? pendingExceptions.slice(0, PENDING_QUEUE_PAGE_SIZE) : pendingExceptions;
  const pendingBadge = pendingOverflow ? `${PENDING_QUEUE_PAGE_SIZE}+` : String(pendingExceptions.length);

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Header */}
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="shrink-0 rounded-lg bg-red-800 p-2">
              <Shield className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-theme-text-primary text-xl font-bold">IP Security</h1>
              <p className="text-theme-text-muted text-sm">Review IP exception requests and manage blocked countries</p>
            </div>
          </div>
          {/* Icon-only, so it needs a name of its own: it rendered 42x34 with
              no text, which is both under the touch minimum and an unnamed
              control — a screen reader announced it as just "button". */}
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh IP security data"
            className="btn-icon border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover shrink-0 border transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <button className={tabClass(activeTab === 'pending')} onClick={() => setActiveTab('pending')}>
            Pending Requests
            {pendingExceptions.length > 0 && (
              <span className="ml-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-800 px-1 text-xs font-bold text-white">
                {pendingBadge}
              </span>
            )}
          </button>
          <button className={tabClass(activeTab === 'all')} onClick={() => setActiveTab('all')}>
            All Exceptions
          </button>
          <button
            className={tabClass(activeTab === 'blocked-attempts')}
            onClick={() => setActiveTab('blocked-attempts')}
          >
            Blocked Attempts
          </button>
          <button
            className={tabClass(activeTab === 'blocked-countries')}
            onClick={() => setActiveTab('blocked-countries')}
          >
            Blocked Countries
          </button>
        </div>

        {/* Content */}
        <div className="card overflow-hidden">
          {error ? (
            <div role="alert" className="px-4 py-10 text-center">
              <p className="text-theme-text-primary font-medium">This list could not be loaded.</p>
              <p className="text-theme-text-muted mt-1 text-sm">{error}</p>
              <button type="button" onClick={refresh} className="btn-secondary mt-4">
                Try again
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'pending' && (
                <>
                  {pendingOverflow && (
                    <p className="border-theme-surface-border text-theme-text-secondary border-b px-4 py-3 text-sm">
                      Showing the {PENDING_QUEUE_PAGE_SIZE} oldest requests. More are waiting; refresh after deciding
                      these to see the rest.
                    </p>
                  )}
                  <IPExceptionTable
                    exceptions={pendingShown}
                    showActions
                    emptyMessage="No requests are waiting for review."
                    onApprove={openApprove}
                    onReject={openReject}
                  />
                </>
              )}

              {activeTab === 'all' && (
                <>
                  <div className="border-theme-surface-border flex items-center gap-3 border-b px-4 py-3">
                    <label htmlFor="all-status-filter" className="sr-only">
                      Filter by status
                    </label>
                    <select
                      id="all-status-filter"
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value);
                        setAllPage(1);
                      }}
                      className="form-input px-3 py-1.5 text-sm"
                    >
                      <option value="">All statuses</option>
                      {Object.values(IPExceptionApprovalStatus).map((s) => (
                        <option key={s} value={s}>
                          {IP_EXCEPTION_STATUS_LABELS[s] ?? s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <IPExceptionTable
                    exceptions={allExceptions}
                    showActions
                    emptyMessage={statusFilter ? `No ${statusFilter} IP exceptions.` : 'No IP exceptions yet.'}
                    onApprove={openApprove}
                    onReject={openReject}
                    onRevoke={openRevoke}
                  />
                  {(allExceptionsTotal > IP_LIST_PAGE_SIZE || allPage > 1) && (
                    <Pagination
                      currentPage={allPage}
                      totalItems={allExceptionsTotal}
                      pageSize={IP_LIST_PAGE_SIZE}
                      onPageChange={setAllPage}
                      className="border-theme-surface-border border-t px-4 py-3"
                    />
                  )}
                </>
              )}

              {activeTab === 'blocked-attempts' && (
                <>
                  <BlockedAttemptsTable attempts={blockedAttempts} />
                  {(blockedAttemptsTotal > IP_LIST_PAGE_SIZE || attemptsPage > 1) && (
                    <Pagination
                      currentPage={attemptsPage}
                      totalItems={blockedAttemptsTotal}
                      pageSize={IP_LIST_PAGE_SIZE}
                      onPageChange={setAttemptsPage}
                      className="border-theme-surface-border border-t px-4 py-3"
                    />
                  )}
                </>
              )}

              {activeTab === 'blocked-countries' && (
                <>
                  {canManageCountries ? (
                    <div className="border-theme-surface-border flex items-center justify-end border-b px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setCountryModal(true)}
                        className="btn-primary inline-flex items-center gap-2 text-sm font-medium"
                      >
                        <Plus className="h-4 w-4" />
                        Add Country
                      </button>
                    </div>
                  ) : (
                    !isLoading && (
                      <p className="border-theme-surface-border text-theme-text-secondary border-b px-4 py-3 text-sm">
                        This list can only be changed by whoever runs the server.
                      </p>
                    )
                  )}
                  <BlockedCountriesTable
                    countries={blockedCountries}
                    removing={isSaving}
                    onRemove={
                      canManageCountries
                        ? (code) => {
                            void handleRemoveCountry(code);
                          }
                        : undefined
                    }
                  />
                </>
              )}
            </>
          )}
        </div>

        {/* Approve Modal */}
        <Modal
          isOpen={approveModal.open}
          onClose={() => setApproveModal({ open: false, id: '' })}
          title="Approve Exception"
        >
          <div className="space-y-4">
            {summary(approveModal.id)}
            <div>
              <label htmlFor="approved-days" className={labelClass}>
                Duration in days, 1–90 (optional)
              </label>
              <input
                inputMode="decimal"
                id="approved-days"
                type="number"
                value={approvedDays}
                onChange={(e) => setApprovedDays(e.target.value ? Number(e.target.value) : '')}
                min={1}
                max={90}
                placeholder="Use requested duration"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="approval-notes" className={labelClass}>
                Notes (optional)
              </label>
              <textarea
                id="approval-notes"
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                className={inputClass}
                rows={3}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setApproveModal({ open: false, id: '' })} className="btn-secondary text-sm">
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleApprove();
                }}
                disabled={isSaving}
                className="btn-success text-sm font-medium"
              >
                {isSaving ? 'Approving...' : 'Approve'}
              </button>
            </div>
          </div>
        </Modal>

        {/* Reject Modal */}
        <Modal
          isOpen={rejectModal.open}
          onClose={() => setRejectModal({ open: false, id: '' })}
          title="Reject Exception"
        >
          <div className="space-y-4">
            {summary(rejectModal.id)}
            <div>
              <label htmlFor="rejection-reason" className={labelClass}>
                Reason for Rejection
              </label>
              <textarea
                id="rejection-reason"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                className={inputClass}
                rows={3}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectModal({ open: false, id: '' })} className="btn-secondary text-sm">
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleReject();
                }}
                disabled={isSaving || !rejectionReason.trim()}
                className="btn-primary text-sm font-medium"
              >
                {isSaving ? 'Rejecting...' : 'Reject'}
              </button>
            </div>
          </div>
        </Modal>

        {/* Revoke Modal */}
        <Modal
          isOpen={revokeModal.open}
          onClose={() => setRevokeModal({ open: false, id: '' })}
          title="Revoke Exception"
        >
          <div className="space-y-4">
            {summary(revokeModal.id)}
            <div>
              <label htmlFor="revoke-reason" className={labelClass}>
                Reason for Revocation
              </label>
              <textarea
                id="revoke-reason"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                className={inputClass}
                rows={3}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setRevokeModal({ open: false, id: '' })} className="btn-secondary text-sm">
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleRevoke();
                }}
                disabled={isSaving || !revokeReason.trim()}
                className="btn-warning text-sm font-medium"
              >
                {isSaving ? 'Revoking...' : 'Revoke'}
              </button>
            </div>
          </div>
        </Modal>

        {/* Add Country Modal */}
        <Modal isOpen={countryModal} onClose={() => setCountryModal(false)} title="Add Blocked Country">
          <div className="space-y-4">
            <p className="text-theme-text-muted text-sm">
              Blocks every request from this country, for every organization on this server.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="country-code" className={labelClass}>
                  Country Code (2 letters)
                </label>
                <input
                  spellCheck={false}
                  id="country-code"
                  type="text"
                  value={newCountry.countryCode}
                  aria-describedby="country-code-hint"
                  onChange={(e) => setNewCountry({ ...newCountry, countryCode: e.target.value })}
                  placeholder="e.g. CN"
                  maxLength={2}
                  className={inputClass}
                  required
                />
                <p id="country-code-hint" className="text-theme-text-muted mt-1 text-xs">
                  The United Kingdom is GB, not UK.
                </p>
              </div>
              <div>
                <label htmlFor="country-name" className={labelClass}>
                  Country Name (optional)
                </label>
                <input
                  id="country-name"
                  type="text"
                  value={newCountry.countryName ?? ''}
                  onChange={(e) => setNewCountry({ ...newCountry, countryName: e.target.value })}
                  placeholder="e.g. China"
                  className={inputClass}
                />
              </div>
            </div>
            <div>
              <label htmlFor="risk-level" className={labelClass}>
                Risk Level
              </label>
              <select
                id="risk-level"
                value={newCountry.riskLevel}
                onChange={(e) => setNewCountry({ ...newCountry, riskLevel: e.target.value })}
                className={inputClass}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div>
              <label htmlFor="block-reason" className={labelClass}>
                Reason
              </label>
              <textarea
                id="block-reason"
                value={newCountry.reason}
                onChange={(e) => setNewCountry({ ...newCountry, reason: e.target.value })}
                className={inputClass}
                rows={3}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setCountryModal(false)} className="btn-secondary text-sm">
                Cancel
              </button>
              <button
                onClick={() => {
                  void handleAddCountry();
                }}
                disabled={isSaving || !newCountry.countryCode.trim() || !newCountry.reason.trim()}
                className="btn-primary text-sm font-medium"
              >
                {isSaving ? 'Adding...' : 'Add Country'}
              </button>
            </div>
          </div>
        </Modal>
      </div>
    </div>
  );
};

export default IPSecurityAdminPage;
