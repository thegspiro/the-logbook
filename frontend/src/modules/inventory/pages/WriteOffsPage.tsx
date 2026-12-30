/**
 * Write-Offs Page
 *
 * Admin page for reviewing loss/damage write-off requests.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FileX, RefreshCw, Check, XCircle, Loader2, Filter, AlertTriangle } from 'lucide-react';
import { FloatingActionButton } from '../../../components/ux/FloatingActionButton';
import { inventoryService } from '../../../services/api';
import type { WriteOffRequestItem } from '../types';
import { getStatusLabel, getWriteOffReasonLabel, REQUEST_STATUS_BADGES } from '../types';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useAuthStore } from '../../../stores/authStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { useDeepLinkedRecord } from '../../../hooks/useDeepLinkedRecord';
import { formatDate } from '../../../utils/dateFormatting';
import { Modal } from '../../../components/Modal';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { mapServerFieldErrors, type ServerFieldSpec } from '../../../utils/serverFieldErrors';
import toast from 'react-hot-toast';
import { LoadErrorAlert } from '../components/LoadErrorAlert';
import { countOf } from '@/utils/countOf';
import { useRefreshHeader } from '../components/quartermasterShell';
import { formatCurrency } from '@/utils/currencyFormatting';

const WRITE_OFF_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
};

type ReviewField = 'review_notes' | 'acknowledgement';

/** `WriteOffReview` in schemas/inventory.py; ordered as on screen. */
const REVIEW_FIELDS: Record<ReviewField, ServerFieldSpec & { id: string }> = {
  review_notes: { label: 'Review note', maxLength: 2000, id: 'writeoff-review-notes' },
  acknowledgement: { label: 'Acknowledgement', id: 'writeoff-acknowledge' },
};

const WriteOffsPage: React.FC = () => {
  const tz = useTimezone();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const [writeOffs, setWriteOffs] = useState<WriteOffRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [reviewModal, setReviewModal] = useState<{ open: boolean; item: WriteOffRequestItem | null }>({
    open: false,
    item: null,
  });
  const [reviewNotes, setReviewNotes] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewErrors, setReviewErrors] = useState<Partial<Record<ReviewField, string>>>({});
  // A typed note or a ticked acknowledgement is what Escape, the X and the
  // close ask about before throwing away (forms review F-6).
  const closeReview = () => {
    setReviewModal({ open: false, item: null });
    setReviewErrors({});
  };
  const requestCloseReview = useDiscardGuard({
    isDirty: reviewModal.open && (reviewNotes.trim() !== '' || acknowledged),
    onClose: closeReview,
  });

  // A failed load replaces the list with an alert: as an empty list it read
  // "No Write-Offs", and after a filter change it left the previous filter's
  // rows under the new filter's name.
  const [loadError, setLoadError] = useState<string | null>(null);
  // A slow answer for the filter the officer has already moved off must not
  // overwrite the one they are looking at.
  const loadSeq = useRef(0);
  const refreshHeader = useRefreshHeader();

  const loadWriteOffs = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inventoryService.getWriteOffRequests(statusFilter ? { status: statusFilter } : {});
      if (seq !== loadSeq.current) return;
      setWriteOffs(data || []);
    } catch (err: unknown) {
      if (seq !== loadSeq.current) return;
      setWriteOffs([]);
      setLoadError(getErrorMessage(err, 'Failed to load write-offs'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadWriteOffs();
  }, [loadWriteOffs]);

  // "Review" on the inventory hub's attention queue names the write-off it
  // was about; without this the officer arrived at the unfiltered list.
  useDeepLinkedRecord(
    'request',
    writeOffs,
    (writeOff) => writeOff.id,
    (writeOff) => setReviewModal({ open: true, item: writeOff })
  );

  // The server refuses it: approval needs a second person. Denying your own
  // request is how it is withdrawn, so that stays.
  const isOwnRequest = Boolean(currentUserId && reviewModal.item?.requested_by === currentUserId);

  const showReviewErrors = (next: Partial<Record<ReviewField, string>>) => {
    setReviewErrors(next);
    const first = (Object.keys(REVIEW_FIELDS) as ReviewField[]).find((k) => next[k]);
    if (first) window.setTimeout(() => document.getElementById(REVIEW_FIELDS[first].id)?.focus(), 0);
  };

  const handleReview = async (decision: 'approved' | 'denied') => {
    if (!reviewModal.item) return;
    // A decision is an approve-type step, so it is refused until every reason
    // is answered, each said on its field rather than by a greyed-out button
    // (owner rule 2026-11-05; forms review F-3).
    const problems: Partial<Record<ReviewField, string>> = {};
    if (!reviewNotes.trim()) problems.review_notes = 'Write a review note saying why you decided this.';
    if (decision === 'approved' && reviewModal.item.acknowledgement_required && !acknowledged) {
      problems.acknowledgement = 'Tick the acknowledgement before approving this write-off.';
    }
    if (Object.keys(problems).length > 0) {
      showReviewErrors(problems);
      return;
    }
    setSubmitting(true);
    try {
      await inventoryService.reviewWriteOff(reviewModal.item.id, {
        status: decision,
        review_notes: reviewNotes.trim(),
        acknowledgement: acknowledged,
        expected_item_status: reviewModal.item.current_status,
        expected_holder_signature: reviewModal.item.holder_signature,
      });
      toast.success(`Write-off ${decision}`);
      closeReview();
      setReviewNotes('');
      setAcknowledged(false);
      void loadWriteOffs();
      refreshHeader();
    } catch (err: unknown) {
      const mapped = mapServerFieldErrors(err, REVIEW_FIELDS);
      if (mapped && Object.keys(mapped.fieldErrors).length > 0) showReviewErrors(mapped.fieldErrors);
      if (!mapped || mapped.unmatched.length > 0 || Object.keys(mapped.fieldErrors).length === 0) {
        toast.error(mapped?.unmatched.join(' ') || getErrorMessage(err, 'Failed to review write-off'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fmtDate = (dateStr?: string) => {
    if (!dateStr) return '--';
    return formatDate(dateStr, tz);
  };

  return (
    <div className="min-h-screen">
      <div className="max-w-5xl py-6 sm:py-8">
        <div className="split-row mb-6 gap-3 sm:items-center">
          <div className="split-row-main flex items-center gap-3">
            <div className="shrink-0 rounded-lg bg-red-800 p-2">
              <FileX className="h-5 w-5 text-white" />
            </div>
            <div>
              <h2 className="text-theme-text-primary text-xl font-bold">Write-Off Requests</h2>
              <p className="text-theme-text-muted text-sm">Process loss and damage write-off requests</p>
            </div>
          </div>
          <button
            onClick={() => {
              void loadWriteOffs();
            }}
            className="split-row-aside btn-secondary btn-md shrink-0 self-start sm:self-auto"
            aria-label="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Filter */}
        <div className="mb-6">
          <label htmlFor="writeoff-status-filter" className="sr-only">
            Filter by status
          </label>
          <select
            id="writeoff-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="form-input w-48"
          >
            {Object.entries(WRITE_OFF_STATUS_LABELS).map(([status, label]) => (
              <option key={status} value={status}>
                {label}
              </option>
            ))}
            <option value="">All</option>
          </select>
        </div>

        {loading ? (
          <div className="flex justify-center py-12" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
          </div>
        ) : loadError ? (
          <LoadErrorAlert message={loadError} onRetry={() => void loadWriteOffs()} />
        ) : writeOffs.length === 0 ? (
          <div className="card-secondary p-8 text-center">
            <FileX className="text-theme-text-muted mx-auto mb-4 h-12 w-12" />
            <h2 className="text-theme-text-primary mb-2 text-lg font-semibold">
              {statusFilter ? 'No matching write-offs' : 'No Write-Offs'}
            </h2>
            <p className="text-theme-text-muted text-sm">
              {statusFilter ? 'Choose another status to see more write-offs.' : 'No write-off requests found.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {writeOffs.map((wo) => (
              <div key={wo.id} className="card-secondary p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <h2 className="text-theme-text-primary text-sm font-semibold">{wo.item_name}</h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${REQUEST_STATUS_BADGES[wo.status] ?? 'bg-theme-surface-secondary text-theme-text-muted'}`}
                      >
                        {WRITE_OFF_STATUS_LABELS[wo.status] ?? wo.status}
                      </span>
                    </div>
                    <p className="text-theme-text-muted text-xs">
                      Reason: {getWriteOffReasonLabel(wo.reason)} &middot; Requested by {wo.requester_name ?? 'Unknown'}{' '}
                      on {fmtDate(wo.created_at)}
                    </p>
                    {wo.description && <p className="text-theme-text-secondary mt-1 text-xs">{wo.description}</p>}
                    {(wo.item_serial_number || wo.item_asset_tag) && (
                      <p className="text-theme-text-muted mt-1 text-xs break-all">
                        {wo.item_serial_number && `S/N: ${wo.item_serial_number}`}
                        {wo.item_serial_number && wo.item_asset_tag && ' | '}
                        {wo.item_asset_tag && `AT: ${wo.item_asset_tag}`}
                      </p>
                    )}
                    {wo.item_value != null && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        Value: {formatCurrency(wo.item_value)}
                      </p>
                    )}
                    {wo.review_notes && (
                      <p className="text-theme-text-muted mt-1 text-xs italic">Review: {wo.review_notes}</p>
                    )}
                  </div>
                  {wo.status === 'pending' && (
                    <button
                      onClick={() => {
                        setReviewModal({ open: true, item: wo });
                        setReviewNotes('');
                        setAcknowledged(false);
                        setReviewErrors({});
                      }}
                      className="btn-info shrink-0 px-3 py-1.5 text-xs"
                    >
                      Review
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Mobile FAB */}
        <FloatingActionButton
          actions={[
            {
              id: 'filter',
              label:
                statusFilter === 'pending'
                  ? 'Show Approved'
                  : statusFilter === 'approved'
                    ? 'Show Denied'
                    : statusFilter === 'denied'
                      ? 'Show All'
                      : 'Show Pending',
              icon: <Filter className="h-5 w-5" />,
              onClick: () =>
                setStatusFilter((prev) =>
                  prev === 'pending' ? 'approved' : prev === 'approved' ? 'denied' : prev === 'denied' ? '' : 'pending'
                ),
              color: 'bg-red-800',
            },
            {
              id: 'refresh',
              label: 'Refresh',
              icon: <RefreshCw className="h-5 w-5" />,
              onClick: () => {
                void loadWriteOffs();
              },
              color: 'bg-blue-600',
            },
          ]}
          color="bg-red-800"
        />

        {/* Review Modal */}
        <Modal
          isOpen={reviewModal.open}
          onClose={requestCloseReview}
          title={`Review Write-Off: ${reviewModal.item?.item_name ?? ''}`}
          size="lg"
        >
          {reviewModal.item && (
            <div className="space-y-4">
              <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100">
                <div className="mb-2 flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Destructive inventory action
                </div>
                <p>
                  Approval will mark this item{' '}
                  <strong>
                    {reviewModal.item.reason === 'lost'
                      ? 'lost'
                      : reviewModal.item.reason === 'stolen'
                        ? 'stolen'
                        : 'retired'}
                  </strong>
                  . It will close {countOf(reviewModal.item.active_assignment_count || 0, 'active assignment')},{' '}
                  {countOf(reviewModal.item.active_checkout_count || 0, 'checkout')}, and{' '}
                  {countOf(reviewModal.item.active_issuance_count || 0, 'issuance')}, and the item leaves the active
                  inventory.
                </p>
                {isOwnRequest && (
                  <p className="mt-2 font-semibold">
                    You filed this request, so another officer has to approve it. You can deny it to withdraw it.
                  </p>
                )}
              </div>

              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-theme-text-muted">Current holder</dt>
                  <dd className="text-theme-text-primary font-medium">{reviewModal.item.current_holder || 'None'}</dd>
                </div>
                <div>
                  <dt className="text-theme-text-muted">Current status</dt>
                  <dd className="text-theme-text-primary font-medium">
                    {reviewModal.item.current_status ? getStatusLabel(reviewModal.item.current_status) : 'Unknown'}
                  </dd>
                </div>
                <div>
                  <dt className="text-theme-text-muted">Serial / asset tag</dt>
                  <dd className="break-all">
                    {reviewModal.item.item_serial_number || reviewModal.item.item_asset_tag || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-theme-text-muted">Replacement value</dt>
                  <dd>
                    {reviewModal.item.replacement_value != null
                      ? formatCurrency(reviewModal.item.replacement_value)
                      : 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt className="text-theme-text-muted">Charge / clearance</dt>
                  <dd>
                    {[reviewModal.item.linked_charge_record, reviewModal.item.clearance_record]
                      .filter(Boolean)
                      .join('. ') || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-theme-text-muted">Open maintenance</dt>
                  <dd>{reviewModal.item.open_maintenance_record || 'None'}</dd>
                </div>
              </dl>
              <div className="text-theme-text-secondary text-sm">
                <p>Reason: {getWriteOffReasonLabel(reviewModal.item.reason)}</p>
                <p>Description: {reviewModal.item.description}</p>
              </div>

              <FormField
                id={REVIEW_FIELDS.review_notes.id}
                label="Review note"
                required
                error={reviewErrors.review_notes}
                maxLength={REVIEW_FIELDS.review_notes.maxLength}
                count={reviewNotes.length}
              >
                {(field) => (
                  <textarea
                    {...field}
                    rows={3}
                    value={reviewNotes}
                    onChange={(e) => {
                      setReviewNotes(e.target.value);
                      setReviewErrors(({ review_notes: _cleared, ...rest }) => rest);
                    }}
                    className="form-input"
                    placeholder="Document the reason for this decision..."
                  />
                )}
              </FormField>

              {reviewModal.item.acknowledgement_required && (
                <div>
                  <label className="flex items-start gap-2 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
                    <input
                      id={REVIEW_FIELDS.acknowledgement.id}
                      type="checkbox"
                      checked={acknowledged}
                      onChange={(e) => {
                        setAcknowledged(e.target.checked);
                        setReviewErrors(({ acknowledgement: _cleared, ...rest }) => rest);
                      }}
                      className="mt-0.5"
                      {...(reviewErrors.acknowledgement
                        ? { 'aria-invalid': true, 'aria-describedby': 'writeoff-acknowledge-error' }
                        : {})}
                    />
                    <span>
                      I acknowledge that this item is currently held or exceeds the organization’s{' '}
                      {formatCurrency(reviewModal.item.acknowledgement_threshold || 0)} review threshold.
                    </span>
                  </label>
                  {reviewErrors.acknowledgement && (
                    <p id="writeoff-acknowledge-error" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                      {reviewErrors.acknowledgement}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col-reverse items-stretch justify-end gap-2 sm:flex-row sm:items-center sm:gap-3">
                <button
                  onClick={() => {
                    void handleReview('denied');
                  }}
                  disabled={submitting}
                  className="btn-primary btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Deny
                </button>
                <button
                  onClick={() => {
                    void handleReview('approved');
                  }}
                  disabled={submitting || isOwnRequest}
                  className="btn-danger btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  {reviewModal.item.reason === 'lost'
                    ? 'Approve and mark lost'
                    : reviewModal.item.reason === 'stolen'
                      ? 'Approve and mark stolen'
                      : 'Approve and retire item'}
                </button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </div>
  );
};

export default WriteOffsPage;
