import React, { useEffect, useState, useCallback, useRef } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import { ArrowDownToLine, CheckCircle, ClipboardCheck, XCircle, Clock } from 'lucide-react';
import { inventoryService } from '../services/inventoryService';
import type { ReturnRequestItem } from '../services/eventServices';
import { RequestStatus } from '../constants/enums';
import { getErrorMessage } from '../utils/errorHandling';
import { formatDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { useDeepLinkedRecord } from '../hooks/useDeepLinkedRecord';
import { inventoryWord } from '../modules/inventory/utils/inventoryWords';
import toast from 'react-hot-toast';
import {
  RETURN_REQUEST_STATUS_LABELS,
  RETURN_REQUEST_TYPE_LABELS,
  RETURN_REQUEST_STATUS_BADGES,
} from '../modules/inventory/utils/returnRequestDisplay';
import { useRefreshHeader } from '../modules/inventory/components/quartermasterShell';

const CONDITION_OPTIONS = ['excellent', 'good', 'fair', 'poor', 'damaged', 'out_of_service'] as const;
const UNSAFE_CONDITIONS = ['poor', 'damaged', 'out_of_service'] as const;

/** Receive or deny a requested notice; inspect one a direct return already received (W39-5). */
type ReviewAction = 'received' | 'denied' | 'inspected';

const REVIEW_TITLES: Record<ReviewAction, string> = {
  received: 'Receive Item',
  denied: 'Deny Request',
  inspected: 'Inspect Returned Item',
};

const SUBMIT_LABELS: Record<ReviewAction, string> = {
  received: 'Receive item',
  denied: 'Deny',
  inspected: 'Record inspection',
};

const REVIEWED_MESSAGES: Record<ReviewAction, string> = {
  received: 'Item received',
  denied: 'Return request denied',
  inspected: 'Inspection recorded',
};

const ReturnRequestsPanel: React.FC = () => {
  const refreshHeader = useRefreshHeader();
  const tz = useTimezone();
  const [requests, setRequests] = useState<ReturnRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const [filter, setFilter] = useState<string>('requested');
  const [reviewModal, setReviewModal] = useState<{ open: boolean; request: ReturnRequestItem | null }>({
    open: false,
    request: null,
  });
  const [reviewAction, setReviewAction] = useState<ReviewAction>('received');
  const [reviewNotes, setReviewNotes] = useState('');
  const [observedCondition, setObservedCondition] = useState('');
  const [verifiedIdentifier, setVerifiedIdentifier] = useState('');
  // Starts empty: it attests to a count, and the server accepts only the
  // quantity the member is returning. A pre-filled 1 was refused for every
  // multi-unit return and invited a receipt nobody had counted.
  const [receivedQuantity, setReceivedQuantity] = useState('');
  const [followUp, setFollowUp] = useState<'auto' | 'maintenance' | 'charge_review' | 'write_off'>('auto');
  const [submitting, setSubmitting] = useState(false);

  const loadRequests = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inventoryService.getReturnRequests({ status: filter || undefined });
      if (seq !== loadSeqRef.current) return;
      setRequests(data);
    } catch (err: unknown) {
      if (seq !== loadSeqRef.current) return;
      setRequests([]);
      setLoadError(getErrorMessage(err, 'Failed to load return requests'));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  // Read here rather than in ReturnRequestsPage, which is a 47-line wrapper
  // holding none of the state — this panel owns the list and the modal, and
  // has no other consumer.
  const openReview = useCallback((request: ReturnRequestItem, action: ReviewAction) => {
    setReviewModal({ open: true, request });
    setReviewAction(action);
    setObservedCondition('');
    setVerifiedIdentifier('');
    setReviewNotes('');
    setReceivedQuantity('');
    setFollowUp('auto');
  }, []);

  useDeepLinkedRecord(
    'request',
    requests,
    (request) => request.id,
    (request) => openReview(request, request.status === 'received' ? 'inspected' : 'received')
  );

  const handleReview = async () => {
    if (!reviewModal.request) return;
    setSubmitting(true);
    try {
      // An inspection records what the officer sees on gear that already came
      // back; it sends no identifier or count because it receives nothing.
      const observes = reviewAction !== 'denied';
      await inventoryService.reviewReturnRequest(reviewModal.request.id, {
        status: reviewAction,
        review_notes: reviewNotes || undefined,
        observed_condition: observes ? observedCondition : undefined,
        verified_identifier:
          reviewAction === 'received' && reviewModal.request.return_type !== 'issuance'
            ? verifiedIdentifier.trim()
            : undefined,
        received_quantity:
          reviewAction === 'received' && reviewModal.request.return_type === 'issuance'
            ? Number(receivedQuantity)
            : undefined,
        // Only send a follow-up when the selector was actually shown -- a
        // choice made on a previous, unsafe-condition review must not carry
        // over silently to a later review of a different, safe-condition item.
        follow_up:
          observes && (UNSAFE_CONDITIONS as readonly string[]).includes(observedCondition) ? followUp : undefined,
      });
      toast.success(REVIEWED_MESSAGES[reviewAction]);
      setReviewModal({ open: false, request: null });
      setReviewNotes('');
      setObservedCondition('');
      setVerifiedIdentifier('');
      setReceivedQuantity('');
      setFollowUp('auto');
      refreshHeader();
      await loadRequests();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to review request'));
    } finally {
      setSubmitting(false);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'requested').length;

  return (
    <div className="space-y-4">
      {/* Header with count */}
      {pendingCount > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3">
          <Clock className="h-4 w-4 text-yellow-700 dark:text-yellow-400" />
          <span className="text-sm font-medium text-yellow-700 dark:text-yellow-400">
            {pendingCount} return request{pendingCount !== 1 ? 's' : ''} awaiting review
          </span>
        </div>
      )}

      {/* Filter */}
      <div className="flex items-center gap-2">
        <label htmlFor="rr-filter" className="text-theme-text-secondary text-sm">
          Status:
        </label>
        <select
          id="rr-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="form-input max-w-[200px] text-sm"
        >
          <option value="requested">Requested</option>
          <option value="">All</option>
          {/* Gear that came back through a direct return, check-in or pool
              return while this notice was open (W39-5). */}
          <option value="received">Received another way</option>
          <option value="completed">Completed</option>
          <option value="denied">Denied</option>
        </select>
      </div>

      {/* List */}
      {loading ? (
        <div className="card p-8 text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-emerald-500" />
        </div>
      ) : loadError ? (
        <div className="alert-danger flex items-center justify-between gap-3" role="alert">
          <p className="text-theme-alert-danger-text text-sm">{loadError}</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadRequests()}>
            Try again
          </button>
        </div>
      ) : requests.length === 0 ? (
        <div className="card p-8 text-center">
          <ArrowDownToLine className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-secondary">No return requests found.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((req) => (
            <div key={req.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center gap-2">
                    <h4 className="text-theme-text-primary truncate text-sm font-medium">{req.item_name}</h4>
                    {req.quantity_returning > 1 && (
                      <span className="text-theme-text-muted text-xs">x{req.quantity_returning}</span>
                    )}
                  </div>
                  <p className="text-theme-text-secondary text-xs">
                    {req.requester_name || 'Unknown member'} — {RETURN_REQUEST_TYPE_LABELS[req.return_type]}
                  </p>
                  <div className="text-theme-text-muted mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                    <span>Reported condition: {inventoryWord(req.reported_condition)}</span>
                    <span>{formatDate(req.created_at, tz)}</span>
                  </div>
                  {req.member_notes && (
                    <p className="text-theme-text-muted mt-1 text-xs italic">&ldquo;{req.member_notes}&rdquo;</p>
                  )}
                  {req.review_notes && <p className="text-theme-text-muted mt-1 text-xs">Review: {req.review_notes}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${RETURN_REQUEST_STATUS_BADGES[req.status]}`}
                  >
                    {RETURN_REQUEST_STATUS_LABELS[req.status]}
                  </span>
                  {req.status === 'requested' && (
                    <div className="flex gap-1">
                      <button
                        aria-label={`Receive ${req.item_name} from ${req.requester_name || 'unknown member'}`}
                        onClick={() => openReview(req, 'received')}
                        className="rounded-lg bg-green-700 p-1.5 text-white transition-colors hover:bg-green-800"
                        title="Receive item"
                      >
                        <CheckCircle className="h-4 w-4" />
                      </button>
                      <button
                        aria-label={`Deny return of ${req.item_name} from ${req.requester_name || 'unknown member'}`}
                        onClick={() => openReview(req, 'denied')}
                        className="rounded-lg bg-red-800 p-1.5 text-white transition-colors hover:bg-red-900"
                        title="Deny return"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                  {/* Received another way: the gear is back but nobody has
                      inspected it through this notice yet (W39-5). */}
                  {req.status === 'received' && (
                    <button
                      aria-label={`Inspect ${req.item_name} from ${req.requester_name || 'unknown member'}`}
                      onClick={() => openReview(req, 'inspected')}
                      className="rounded-lg bg-green-700 p-1.5 text-white transition-colors hover:bg-green-800"
                      title="Inspect item"
                    >
                      <ClipboardCheck className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Review Modal */}
      {reviewModal.open && reviewModal.request && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="return-review-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setReviewModal({ open: false, request: null });
          }}
        >
          <div className="flex min-h-screen items-center justify-center px-4">
            <div className="modal-overlay" aria-hidden="true" />
            <DialogPanel
              onClose={() => setReviewModal({ open: false, request: null })}
              className="relative w-full max-w-md"
            >
              <div className="px-4 pt-5 pb-4 sm:px-6">
                <h3 id="return-review-title" className="text-theme-text-primary mb-4 text-lg font-medium">
                  {REVIEW_TITLES[reviewAction]}
                </h3>
                <div className="space-y-4">
                  <div className="bg-theme-surface-secondary rounded-lg p-3">
                    <p className="text-theme-text-primary text-sm font-medium">{reviewModal.request.item_name}</p>
                    <p className="text-theme-text-muted text-xs">
                      {reviewModal.request.requester_name} — Qty: {reviewModal.request.quantity_returning}
                    </p>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      Member reported: {inventoryWord(reviewModal.request.reported_condition)}
                    </p>
                    {reviewModal.request.member_notes && (
                      <p className="text-theme-text-muted mt-1 text-xs italic">
                        &ldquo;{reviewModal.request.member_notes}&rdquo;
                      </p>
                    )}
                  </div>

                  {reviewAction === 'inspected' && (
                    <p className="text-theme-text-secondary text-sm">
                      This gear already came back through a direct return, so nothing is returned to stock again. Record
                      the condition you observe and any follow-up it needs.
                    </p>
                  )}

                  {reviewAction !== 'denied' && (
                    <div>
                      <label
                        htmlFor="override-condition"
                        className="text-theme-text-secondary mb-1 block text-sm font-medium"
                      >
                        Observed condition (required)
                      </label>
                      <select
                        id="override-condition"
                        value={observedCondition}
                        onChange={(e) => setObservedCondition(e.target.value)}
                        className="form-input"
                      >
                        <option value="">Select the condition you observe…</option>
                        {CONDITION_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {inventoryWord(c)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {reviewAction === 'received' && reviewModal.request.return_type !== 'issuance' && (
                    <div>
                      <label htmlFor="verified-id" className="form-label">
                        Scanned barcode / asset ID (required)
                      </label>
                      <input
                        id="verified-id"
                        className="form-input"
                        value={verifiedIdentifier}
                        onChange={(e) => setVerifiedIdentifier(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                  )}
                  {reviewAction === 'received' && reviewModal.request.return_type === 'issuance' && (
                    <div>
                      <label htmlFor="received-quantity" className="form-label">
                        Quantity physically received (required)
                      </label>
                      <input
                        inputMode="decimal"
                        id="received-quantity"
                        type="number"
                        min={1}
                        max={reviewModal.request.quantity_returning}
                        className="form-input"
                        value={receivedQuantity}
                        onChange={(e) => setReceivedQuantity(e.target.value)}
                        aria-describedby="received-quantity-hint"
                      />
                      <p id="received-quantity-hint" className="text-theme-text-muted mt-1 text-xs">
                        Count what came back. It must match the {reviewModal.request.quantity_returning} the member
                        reported.
                      </p>
                    </div>
                  )}
                  {reviewAction !== 'denied' &&
                    (UNSAFE_CONDITIONS as readonly string[]).includes(observedCondition) && (
                      <div>
                        <label htmlFor="follow-up" className="form-label">
                          Safety follow-up
                        </label>
                        <select
                          id="follow-up"
                          className="form-input"
                          value={followUp}
                          onChange={(e) => setFollowUp(e.target.value as typeof followUp)}
                        >
                          <option value="auto">Automatic (recommended)</option>
                          <option value="maintenance">Maintenance</option>
                          {/* A write-off names the item, not the returned units:
                              approving one raised from a pool return retires the
                              whole shelf and ends every holder's issuance, so the
                              server refuses it for pool issuances (W41-6). */}
                          {reviewModal.request.return_type === 'issuance' ? (
                            <option value="charge_review">Charge review</option>
                          ) : (
                            <option value="write_off">Write-off review</option>
                          )}
                        </select>
                      </div>
                    )}

                  <div>
                    <label htmlFor="review-notes" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                      Notes (optional)
                    </label>
                    <textarea
                      id="review-notes"
                      rows={2}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      className="form-input"
                      placeholder={reviewAction === RequestStatus.DENIED ? 'Reason for denial…' : 'Any notes…'}
                    />
                  </div>
                </div>
              </div>
              <div className="bg-theme-input-bg flex justify-end gap-3 rounded-b-lg px-4 py-3 sm:px-6">
                <button
                  onClick={() => setReviewModal({ open: false, request: null })}
                  className="border-theme-input-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleReview();
                  }}
                  disabled={
                    submitting ||
                    (reviewAction === 'inspected' && !observedCondition) ||
                    (reviewAction === 'received' &&
                      (!observedCondition ||
                        (reviewModal.request.return_type !== 'issuance'
                          ? !verifiedIdentifier.trim()
                          : Number(receivedQuantity) !== reviewModal.request.quantity_returning)))
                  }
                  className={`rounded-lg px-4 py-2 text-white transition-colors disabled:opacity-50 ${
                    reviewAction === 'denied' ? 'bg-red-800 hover:bg-red-900' : 'bg-green-700 hover:bg-green-800'
                  }`}
                >
                  {submitting ? 'Processing…' : SUBMIT_LABELS[reviewAction]}
                </button>
              </div>
            </DialogPanel>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReturnRequestsPanel;
