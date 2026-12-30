/**
 * Equipment Requests Page
 *
 * Admin page for reviewing member equipment requests (checkout, assignment).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  RefreshCw,
  Check,
  XCircle,
  Loader2,
  Filter,
  PackageCheck,
} from 'lucide-react';
import { FloatingActionButton } from '../../../components/ux/FloatingActionButton';
import { inventoryService } from '../../../services/api';
import type { EquipmentRequestItem, FulfillmentOption, FulfillmentOptionsResponse } from '../types';
import { EQUIPMENT_REQUEST_STATUS_LABELS, REQUEST_STATUS_BADGES, sizeLabel } from '../types';
import { equipmentRequestTypeLabel } from '../terminology';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useTimezone } from '../../../hooks/useTimezone';
import { useDeepLinkedRecord } from '../../../hooks/useDeepLinkedRecord';
import { formatDate, localToUTC } from '../../../utils/dateFormatting';
import { Modal } from '../../../components/Modal';
import toast from 'react-hot-toast';
import { LoadErrorAlert } from '../components/LoadErrorAlert';
import { useRefreshHeader } from '../components/quartermasterShell';

const MAX_FULFILL_QUANTITY = 2_147_483_647;

const parseFulfillQuantity = (value: string): number | undefined => {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_FULFILL_QUANTITY ? quantity : undefined;
};

/**
 * The status, but only when it is worth the reader's attention.
 *
 * Every row used to carry "— available —", which is the unremarkable case and
 * so told the quartermaster nothing while eating the width that the requested-
 * size marker and the issuable count needed. Naming only the exceptions makes
 * a genuinely notable status stand out instead of hiding inside boilerplate.
 */
const notableStatus = (status?: string | null): string | null =>
  !status || status === 'available' ? null : status.replace(/_/g, ' ');

/** How the requested catalog item is tracked, in words rather than the enum. */
const trackingLabel = (trackingType?: string | null): string => {
  if (trackingType === 'individual') return 'Tracked individually';
  if (trackingType === 'pool') return 'Issued from bulk stock';
  return trackingType ? trackingType.replace(/_/g, ' ') : 'Determined when fulfilled';
};

/**
 * The empty list, named with the same words as the filter that produced it
 * rather than the stored status value.
 */
const emptyListMessage = (statusFilter: string): string => {
  switch (statusFilter) {
    case 'pending':
      return 'No pending requests.';
    case 'approved':
      return 'No approved requests waiting to be issued.';
    case 'fulfilled':
      return 'No issued requests.';
    case 'denied':
      return 'No declined requests.';
    default:
      return 'No equipment requests yet.';
  }
};

/**
 * The facts a quartermaster is actually choosing between, without the name.
 *
 * A native `<select>` renders only the selected row, clipped to the control's
 * width — and on a phone that width is the phone's. What gets clipped is the
 * tail, which is precisely where the requested-size marker and the issuable
 * count sit: the two things the choice turns on. Repeating them underneath
 * costs one line, wraps instead of clipping, and cannot be cut off at any
 * width. The name is omitted because the front of the label is the part that
 * always survives.
 */
const optionDetail = (option: FulfillmentOption): string =>
  [
    option.size ? `size ${sizeLabel(option.size)}` : null,
    option.matches_requested_size ? 'requested size' : null,
    option.compatible ? null : 'substitution',
    notableStatus(option.status),
    `${option.available} issuable`,
  ]
    .filter(Boolean)
    .join(' · ');

const EquipmentRequestsPage: React.FC = () => {
  const pageSize = 25;
  // The API's own cap on this endpoint (`limit=Query(50, ge=1, le=200)`).
  const LOCATE_PAGE_SIZE = 200;
  const tz = useTimezone();
  const [requests, setRequests] = useState<EquipmentRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [reviewModal, setReviewModal] = useState<{ open: boolean; request: EquipmentRequestItem | null }>({
    open: false,
    request: null,
  });
  const [reviewNotes, setReviewNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Fulfillment of an approved request
  const [fulfillModal, setFulfillModal] = useState<{ open: boolean; request: EquipmentRequestItem | null }>({
    open: false,
    request: null,
  });
  const [fulfillItemId, setFulfillItemId] = useState('');
  const [fulfillQuantity, setFulfillQuantity] = useState('1');
  const [fulfillReturnAt, setFulfillReturnAt] = useState('');
  const [fulfillmentType, setFulfillmentType] = useState<'checkout' | 'assignment' | 'issuance'>('checkout');
  const [fulfillOverride, setFulfillOverride] = useState(false);
  const [optionsLoading, setOptionsLoading] = useState(false);
  /** Sequence of the newest options load; only the newest may act on itself. */
  const optionsLoadSeq = useRef(0);
  const [substitutionOverride, setSubstitutionOverride] = useState(false);
  const [substitutionReason, setSubstitutionReason] = useState('');
  /**
   * What the backend says this one request may be fulfilled with.
   *
   * Held per request rather than as a shared catalog: the verdicts inside it
   * (`suggested_item_id`, `requested_size_available`, `can_fulfill_now`)
   * answer a question about *this* request, so a list left over from another
   * dialog would answer the wrong one.
   */
  const [fulfillOptions, setFulfillOptions] = useState<FulfillmentOptionsResponse | null>(null);

  // A failed load replaces the list with an alert: as an empty list it read
  // "No Requests", and after a filter change it left the previous filter's
  // rows, count and pages under the new filter's name.
  const [loadError, setLoadError] = useState<string | null>(null);
  // Only the newest list request may land; an older filter's slow answer
  // would otherwise overwrite the filter the officer is now looking at.
  const loadSeq = useRef(0);
  const refreshHeader = useRefreshHeader();

  const loadRequests = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inventoryService.getEquipmentRequests({
        ...(statusFilter ? { status: statusFilter } : {}),
        skip: page * pageSize,
        limit: pageSize,
      });
      if (seq !== loadSeq.current) return;
      setRequests(data.requests || []);
      setTotal(data.total);
    } catch (err: unknown) {
      if (seq !== loadSeq.current) return;
      setRequests([]);
      setTotal(0);
      setLoadError(getErrorMessage(err, 'Failed to load requests'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  /**
   * Open the review dialog on a request, clean and with its own availability.
   * One way in for the list's button and the hub's link: the link used to set
   * the dialog alone, so it showed the last request's notes and options.
   */
  const openReview = (request: EquipmentRequestItem) => {
    setReviewModal({ open: true, request });
    setReviewNotes('');
    setFulfillOptions(null);
    loadFulfillOptions(request);
  };

  // "Review" on the inventory hub's attention queue names the gear request it
  // was about; without this the officer arrived at the unfiltered list.
  useDeepLinkedRecord('request', requests, (request) => request.id, openReview);

  /**
   * ...but the hub can name a request this page is not showing.
   *
   * The queue links any pending request; this page shows 25 at a time. A
   * request sitting on page two is one the hook above can never find, so the
   * link opens nothing and leaves the reader on page one wondering.
   *
   * Located rather than fetched: there is no single-request endpoint, and
   * adding one to carry this is more than the problem is worth. One bounded
   * lookup against the list already in use finds its offset, and the hook
   * opens it once that page has loaded. Attempted once per id — without the
   * ref this re-runs on every page change it causes.
   */
  const [deepLinkParams] = useSearchParams();
  const requestedId = deepLinkParams.get('request');
  const locateAttemptedFor = useRef<string | null>(null);

  useEffect(() => {
    // A failed list says nothing about where the request sits; locating it
    // waits for a list that loaded.
    if (!requestedId || loading || loadError) return;
    if (requests.some((request) => request.id === requestedId)) return;
    if (locateAttemptedFor.current === requestedId) return;
    locateAttemptedFor.current = requestedId;

    let cancelled = false;
    void (async () => {
      try {
        // Walked in the API's own maximum page size rather than asked for in
        // one oversized request: `list_equipment_requests` declares
        // `limit=Query(50, ge=1, le=200)`, so a single call above 200 is a 422
        // — which is exactly the department with a long queue that this scan
        // exists for. Bounded by the total the list has already reported.
        const bound = Math.max(total, pageSize);
        let offset = 0;
        let found = -1;
        while (found < 0 && offset < bound) {
          const batchResponse = await inventoryService.getEquipmentRequests({
            ...(statusFilter ? { status: statusFilter } : {}),
            skip: offset,
            limit: LOCATE_PAGE_SIZE,
          });
          if (cancelled) return;
          const batch = batchResponse.requests || [];
          if (batch.length === 0) break;
          const index = batch.findIndex((request) => request.id === requestedId);
          if (index >= 0) found = offset + index;
          offset += batch.length;
        }
        if (!cancelled && found >= 0) setPage(Math.floor(found / pageSize));
      } catch (err: unknown) {
        // Not silent. Every rejection here is operational — a request that is
        // simply gone comes back as a list that does not contain it, not as an
        // error — and the reader clicked Review expecting something to open.
        if (!cancelled) toast.error(getErrorMessage(err, 'Could not find the linked request'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestedId, loading, loadError, requests, statusFilter, total]);

  useEffect(() => {
    // A review/delete can remove the only row on the current page. Return to
    // the new last page instead of leaving the user on an empty stale offset.
    // Not after a failed load, nor while its retry is in flight: Try again
    // clears the error before a total arrives, and the failed load's zero is
    // not a count -- snapping to page one then overtook the retry.
    if (loading || loadError) return;
    if (page > 0 && page * pageSize >= total) {
      setPage(Math.max(0, Math.ceil(total / pageSize) - 1));
    }
  }, [page, total, loading, loadError]);

  const handleReview = async (decision: 'approved' | 'denied') => {
    if (!reviewModal.request) return;
    setSubmitting(true);
    try {
      await inventoryService.reviewEquipmentRequest(reviewModal.request.id, {
        status: decision,
        review_notes: reviewNotes || undefined,
      });
      toast.success(decision === 'approved' ? 'Request approved' : 'Request declined');
      setReviewModal({ open: false, request: null });
      setReviewNotes('');
      void loadRequests();
      refreshHeader();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to review request'));
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * Fetch what this request may be fulfilled with, and apply the verdicts.
   *
   * Sequenced because a load is not cancelled when the dialog closes: a
   * quartermaster who opens request A, closes it and opens B before A's query
   * lands would otherwise see A's options while B is on screen, and the
   * backend accepts a category-compatible substitute without complaint.
   */
  const loadFulfillOptions = (
    request: EquipmentRequestItem,
    {
      includeIncompatible = false,
      preselect = false,
      quantity,
    }: { includeIncompatible?: boolean; preselect?: boolean; quantity?: number | undefined } = {}
  ) => {
    const load = ++optionsLoadSeq.current;
    setOptionsLoading(true);
    void inventoryService
      .getFulfillmentOptions(request.id, {
        include_incompatible: includeIncompatible,
        ...(quantity !== undefined ? { quantity } : {}),
      })
      .then((response) => {
        if (load !== optionsLoadSeq.current) return;
        setFulfillOptions(response);
        if (quantity !== undefined) {
          setFulfillItemId((selected) =>
            response.options.some((option) => option.item_id === selected) ? selected : ''
          );
        }
        if (!preselect) return;
        /* A request filed against a size the catalog did not stock carries no
           item_id, so the picker would open on "Select an item…" and leave the
           quartermaster to find the right variant by eye. The backend decides
           whether there is an unambiguous answer — same product, requested
           size, enough of it for the pre-filled quantity — and returns null
           when there is not, because choosing *for* somebody has to clear a
           higher bar than offering them a list. */
        const suggested = response.suggested_item_id;
        if (!suggested) return;
        setFulfillItemId(suggested);
        // Pool stock is rejected outright unless the method is `issuance`, so
        // selecting the item without moving the method hands the quartermaster
        // a form that can only fail — and the method is a separate field they
        // have no reason to re-check after an automatic selection.
        const chosen = response.options.find((option) => option.item_id === suggested);
        if (chosen?.tracking_type === 'pool') setFulfillmentType('issuance');
      })
      .catch((err: unknown) => {
        if (load !== optionsLoadSeq.current) return;
        if (quantity !== undefined) {
          setFulfillOptions(null);
          setFulfillItemId('');
        }
        toast.error(getErrorMessage(err, 'Failed to load items'));
      })
      .finally(() => {
        if (load === optionsLoadSeq.current) setOptionsLoading(false);
      });
  };

  const openFulfill = (req: EquipmentRequestItem) => {
    setFulfillItemId(req.item_id ?? '');
    setFulfillQuantity(String(req.quantity || 1));
    setFulfillReturnAt('');
    // Pool stock can only be fulfilled as an issuance, and the server refuses
    // any other method. Defaulting a pool item to "checkout" from the member's
    // "temporary" handed the quartermaster a form that could only fail.
    setFulfillmentType(
      req.requested_item?.tracking_type === 'pool'
        ? 'issuance'
        : req.requested_duration === 'ongoing'
          ? 'assignment'
          : 'checkout'
    );
    setFulfillOverride(false);
    setSubstitutionOverride(false);
    setSubstitutionReason('');
    setFulfillOptions(null);
    setFulfillModal({ open: true, request: req });
    // Preselection is offered only where the member could not name an item:
    // when they did, `item_id` above is already their choice.
    loadFulfillOptions(req, { preselect: !req.item_id && Boolean(req.requested_size) });
  };

  const handleApproveAndFulfill = async () => {
    if (!reviewModal.request) return;
    const request = reviewModal.request;
    setSubmitting(true);
    try {
      // The member is told once, when the item is issued, rather than twice
      // in a few seconds. If the fulfil step is abandoned they hear nothing
      // until it is completed — an accepted trade-off.
      await inventoryService.reviewEquipmentRequest(request.id, {
        status: 'approved',
        review_notes: reviewNotes || undefined,
        notify_member: false,
      });
      setReviewModal({ open: false, request: null });
      setReviewNotes('');
      openFulfill({ ...request, status: 'approved' });
      // Approved from here on, even if the second dialog is closed.
      void loadRequests();
      refreshHeader();
      toast.success('Request approved — complete fulfillment');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to approve request'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleFulfill = async () => {
    if (!fulfillModal.request) return;
    if (!fulfillItemId.trim()) {
      toast.error('An item is required to fulfill this request');
      return;
    }
    if (substitutionOverride && !substitutionReason.trim()) {
      toast.error('Document a reason for the substitution override');
      return;
    }
    // A blank or 0 used to be sent as no quantity, which the server reads as
    // "the full requested quantity" (INV2-9).
    const quantity = parseFulfillQuantity(fulfillQuantity);
    if (quantity === undefined) {
      toast.error(
        Number(fulfillQuantity) > MAX_FULFILL_QUANTITY
          ? 'Quantity must be 2147483647 or less'
          : 'Enter a whole quantity of at least 1'
      );
      return;
    }
    setSubmitting(true);
    try {
      await inventoryService.fulfillEquipmentRequest(fulfillModal.request.id, {
        fulfillment_type: fulfillmentType,
        item_id: fulfillItemId.trim() || undefined,
        quantity,
        // A return-by date is due at the end of that day in the department's
        // zone, as the checkout extend dialogs send it. The bare date was
        // stored as midnight UTC, the previous evening west of Greenwich.
        // Sent for a checkout only, the one method whose form shows the date:
        // a date typed before switching away stayed in state, hidden.
        expected_return_at:
          (fulfillmentType === 'checkout' && fulfillReturnAt && localToUTC(`${fulfillReturnAt}T23:59`, tz)) ||
          undefined,
        override_allowance: fulfillOverride,
        substitution_override_reason: substitutionOverride ? substitutionReason.trim() : undefined,
      });
      toast.success(
        fulfillModal.request.requester_name ? `Issued to ${fulfillModal.request.requester_name}` : 'Request issued'
      );
      setFulfillModal({ open: false, request: null });
      void loadRequests();
      refreshHeader();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to fulfill request'));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedOption = fulfillOptions?.options.find((option) => option.item_id === fulfillItemId) ?? null;

  const fmtDate = (dateStr: string) => formatDate(dateStr, tz);

  return (
    <div className="min-h-screen">
      <div className="max-w-5xl py-6 sm:py-8">
        <div className="split-row mb-6 gap-3 sm:items-center">
          <div className="split-row-main flex items-center gap-3">
            <div className="shrink-0 rounded-lg bg-purple-600 p-2">
              <ClipboardList className="h-5 w-5 text-white" />
            </div>
            <div>
              <h2 className="text-theme-text-primary text-xl font-bold">Gear Requests</h2>
              <p className="text-theme-text-muted text-sm">Review member requests for equipment</p>
            </div>
          </div>
          <button
            onClick={() => {
              void loadRequests();
            }}
            className="split-row-aside btn-secondary btn-md shrink-0 self-start sm:self-auto"
            aria-label="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Filter */}
        <div className="mb-6">
          <label htmlFor="status-filter" className="sr-only">
            Filter by status
          </label>
          <select
            id="status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(0);
            }}
            className="form-input w-48"
          >
            <option value="pending">{EQUIPMENT_REQUEST_STATUS_LABELS.pending}</option>
            <option value="approved">{EQUIPMENT_REQUEST_STATUS_LABELS.approved}</option>
            <option value="fulfilled">{EQUIPMENT_REQUEST_STATUS_LABELS.fulfilled}</option>
            <option value="denied">{EQUIPMENT_REQUEST_STATUS_LABELS.denied}</option>
            <option value="">All Statuses</option>
          </select>
        </div>

        {/* Requests list */}
        {loading ? (
          <div className="flex justify-center py-12" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
          </div>
        ) : loadError ? (
          <LoadErrorAlert message={loadError} onRetry={() => void loadRequests()} />
        ) : requests.length === 0 ? (
          <div className="card-secondary p-8 text-center">
            <ClipboardList className="text-theme-text-muted mx-auto mb-4 h-12 w-12" />
            <h2 className="text-theme-text-primary mb-2 text-lg font-semibold">No Requests</h2>
            <p className="text-theme-text-muted text-sm">{emptyListMessage(statusFilter)}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map((req) => (
              <div key={req.id} className="card-secondary p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <h2 className="text-theme-text-primary text-sm font-semibold">{req.item_name}</h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${REQUEST_STATUS_BADGES[req.status] ?? 'bg-theme-surface-secondary text-theme-text-muted'}`}
                      >
                        {EQUIPMENT_REQUEST_STATUS_LABELS[req.status] ?? req.status}
                      </span>
                      <span className="bg-theme-surface-secondary text-theme-text-muted rounded-full px-2 py-0.5 text-xs">
                        {req.requested_duration === 'ongoing' ? 'Ongoing need' : 'Temporary need'}
                      </span>
                      {req.requested_size && (
                        <span className="bg-theme-surface-secondary text-theme-text-muted rounded-full px-2 py-0.5 text-xs">
                          Size {sizeLabel(req.requested_size)}
                        </span>
                      )}
                    </div>
                    <p className="text-theme-text-muted text-xs">
                      Requested by {req.requester_name ?? 'Unknown'} on {fmtDate(req.created_at)}
                      {req.quantity > 1 && ` — Qty: ${req.quantity}`}
                    </p>
                    {req.reason && <p className="text-theme-text-secondary mt-1 text-xs">{req.reason}</p>}
                    {req.review_notes && (
                      <p className="text-theme-text-muted mt-1 text-xs italic">Review: {req.review_notes}</p>
                    )}
                    {req.status === 'fulfilled' && req.fulfillment_type && (
                      <p className="mt-1 text-xs text-green-700 dark:text-green-400">
                        Handed over by {equipmentRequestTypeLabel(req.fulfillment_type).toLowerCase()}
                        {req.fulfilled_at ? ` on ${fmtDate(req.fulfilled_at)}` : ''}
                      </p>
                    )}
                  </div>
                  {req.status === 'pending' && (
                    <button
                      onClick={() => openReview(req)}
                      className="btn-info shrink-0 px-3 py-1.5 text-xs"
                      aria-label={`Review ${req.item_name} for ${req.requester_name ?? 'unknown member'}`}
                    >
                      Review
                    </button>
                  )}
                  {req.status === 'approved' && (
                    <button
                      onClick={() => openFulfill(req)}
                      className="btn-success inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-xs"
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      Fulfill
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && total > 0 && (
          <nav
            className="mt-6 flex flex-col items-center justify-between gap-4 sm:flex-row"
            aria-label="Equipment request pagination"
          >
            <p className="text-theme-text-muted text-sm">
              Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} of {total}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-secondary btn-sm inline-flex items-center gap-1"
                disabled={page === 0}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm inline-flex items-center gap-1"
                disabled={(page + 1) * pageSize >= total}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </nav>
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
                    ? 'Show Issued'
                    : statusFilter === 'fulfilled'
                      ? 'Show Declined'
                      : statusFilter === 'denied'
                        ? 'Show All'
                        : `Show ${EQUIPMENT_REQUEST_STATUS_LABELS.pending}`,
              icon: <Filter className="h-5 w-5" />,
              onClick: () => {
                setPage(0);
                setStatusFilter((prev) =>
                  prev === 'pending'
                    ? 'approved'
                    : prev === 'approved'
                      ? 'fulfilled'
                      : prev === 'fulfilled'
                        ? 'denied'
                        : prev === 'denied'
                          ? ''
                          : 'pending'
                );
              },
              color: 'bg-purple-600',
            },
            {
              id: 'refresh',
              label: 'Refresh',
              icon: <RefreshCw className="h-5 w-5" />,
              onClick: () => {
                void loadRequests();
              },
              color: 'bg-blue-600',
            },
          ]}
          color="bg-purple-600"
        />

        {/* Review Modal */}
        <Modal
          isOpen={reviewModal.open}
          onClose={() => setReviewModal({ open: false, request: null })}
          title={`Review: ${reviewModal.request?.item_name ?? ''}`}
          size="sm"
        >
          {reviewModal.request && (
            <div className="space-y-4">
              <div className="text-theme-text-secondary text-sm">
                <p>
                  <strong>Requested:</strong> {reviewModal.request.item_name}
                  {reviewModal.request.category_name ? ` (${reviewModal.request.category_name})` : ''}
                </p>
                <p>
                  <strong>Requester:</strong> {reviewModal.request.requester_name ?? 'Unknown'}
                </p>
                <p>
                  <strong>Member asked for:</strong>{' '}
                  {reviewModal.request.requested_duration === 'ongoing' ? 'Ongoing need' : 'Temporary need'} —{' '}
                  {reviewModal.request.reason || 'No reason provided'}
                </p>
                <p>
                  <strong>Quantity:</strong> {reviewModal.request.quantity}
                </p>
                {reviewModal.request.requested_size && (
                  <p>
                    {/* Called out separately from the item name because a size
                        the department does not stock has no catalog row behind
                        it — this line is the only place the need shows up. */}
                    <strong>Size requested:</strong> {sizeLabel(reviewModal.request.requested_size)}
                    {reviewModal.request.item_id
                      ? ''
                      : ' — not a size the department stocks for this item. Approving means ordering it or offering a different size.'}
                  </p>
                )}
                <p>
                  <strong>Tracking:</strong> {trackingLabel(reviewModal.request.requested_item?.tracking_type)}
                </p>
                <p>
                  <strong>Availability:</strong>{' '}
                  {reviewModal.request.requested_item
                    ? [
                        `${reviewModal.request.requested_item.available_quantity} on hand`,
                        notableStatus(reviewModal.request.requested_item.status),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'No specific catalog item selected'}
                </p>
                <p>
                  <strong>Restrictions:</strong>{' '}
                  {reviewModal.request.requested_item?.min_rank_order != null ||
                  reviewModal.request.requested_item?.restricted_to_positions?.length
                    ? [
                        reviewModal.request.requested_item.min_rank_order != null
                          ? `${reviewModal.request.requested_item.min_rank_name ?? 'a senior rank'} or above`
                          : '',
                        reviewModal.request.requested_item.restricted_to_positions?.length
                          ? `position: ${(reviewModal.request.requested_item.restricted_position_names ?? reviewModal.request.requested_item.restricted_to_positions).join(', ')}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(', or ')
                    : 'None'}
                </p>
                <p>
                  <strong>Expected return:</strong>{' '}
                  {reviewModal.request.requested_duration === 'temporary'
                    ? 'Can be set when the item is issued'
                    : 'Not required (ongoing assignment)'}
                </p>
              </div>

              <div>
                <label htmlFor="review-notes" className="text-theme-text-primary mb-1 block text-sm font-medium">
                  Review Notes (optional)
                </label>
                <textarea
                  id="review-notes"
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="form-input"
                  placeholder="Shown to the member on their request, e.g. why it was declined or when to expect it"
                />
              </div>

              <div className="flex flex-col-reverse items-stretch justify-end gap-2 sm:flex-row sm:items-center sm:gap-3">
                <button
                  onClick={() => {
                    void handleReview('denied');
                  }}
                  disabled={submitting}
                  className="btn-primary btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Decline
                </button>
                <button
                  onClick={() => {
                    void handleReview('approved');
                  }}
                  disabled={submitting}
                  className="btn-success btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  Approve for later fulfillment
                </button>
                <button
                  onClick={() => void handleApproveAndFulfill()}
                  disabled={submitting || optionsLoading || !fulfillOptions?.can_fulfill_now}
                  className="btn-success btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                  title={
                    fulfillOptions && !fulfillOptions.can_fulfill_now
                      ? 'Nothing matching is on hand to issue right now — approve it and fulfil later'
                      : undefined
                  }
                >
                  <PackageCheck className="h-4 w-4" />
                  Approve &amp; fulfill now
                </button>
              </div>
            </div>
          )}
        </Modal>

        {/* Fulfill Modal */}
        <Modal
          isOpen={fulfillModal.open}
          onClose={() => setFulfillModal({ open: false, request: null })}
          title={`Fulfill: ${fulfillModal.request?.item_name ?? ''}`}
          size="md"
        >
          {fulfillModal.request && (
            <div className="space-y-4">
              <div className="text-theme-text-secondary text-sm">
                <p>Requester: {fulfillModal.request.requester_name ?? 'Unknown'}</p>
                <p>
                  Member asked for:{' '}
                  {fulfillModal.request.requested_duration === 'ongoing' ? 'Ongoing need' : 'Temporary need'}
                </p>
              </div>

              <div>
                <label htmlFor="fulfillment-type" className="text-theme-text-primary mb-1 block text-sm font-medium">
                  Final fulfillment method
                </label>
                <select
                  id="fulfillment-type"
                  value={fulfillmentType}
                  onChange={(e) => setFulfillmentType(e.target.value as 'checkout' | 'assignment' | 'issuance')}
                  className="form-input w-full"
                >
                  <option value="checkout">Temporary loan — returnable individual item</option>
                  <option value="assignment">Assignment — assigned individual gear</option>
                  <option value="issuance">Issuance — pool-tracked stock</option>
                </select>
                <p className="text-theme-text-muted mt-1 text-xs">
                  Select the actual transaction based on availability and department policy. Pool-tracked stock must use
                  issuance.
                </p>
              </div>

              {fulfillModal.request.requested_size &&
                !optionsLoading &&
                fulfillOptions !== null &&
                !fulfillOptions.requested_size_available && (
                  /* The member asked for a size the shelf cannot answer. Said
                     plainly here because every option below is a different
                     size, and issuing one silently changes what they receive —
                     which is the whole reason the size is recorded separately
                     from the item. */
                  <div className="alert-warning text-sm">
                    Nothing on hand is size <strong>{sizeLabel(fulfillModal.request.requested_size)}</strong>.
                    Fulfilling from the list below issues a different size — order the requested size instead if the
                    member needs the fit.
                  </div>
                )}

              <div>
                <label htmlFor="fulfill-item" className="text-theme-text-primary mb-1 block text-sm font-medium">
                  Item to fulfill with
                </label>
                <select
                  id="fulfill-item"
                  value={fulfillItemId}
                  onChange={(e) => {
                    const itemId = e.target.value;
                    setFulfillItemId(itemId);
                    const option = fulfillOptions?.options.find((o) => o.item_id === itemId);
                    if (option?.tracking_type === 'pool') setFulfillmentType('issuance');
                    else if (option?.tracking_type === 'individual' && fulfillmentType === 'issuance') {
                      setFulfillmentType(
                        fulfillModal.request?.requested_duration === 'ongoing' ? 'assignment' : 'checkout'
                      );
                    }
                  }}
                  className="form-input w-full"
                >
                  <option value="">{optionsLoading ? 'Loading items…' : 'Select an item…'}</option>
                  {/* "issuable", not "available": the count is what `issue_from_pool`
                      would accept, which is deliberately lower than the shelf figure for
                      stock in maintenance or poor condition. */}
                  {(fulfillOptions?.options ?? []).map((option) => (
                    <option key={option.item_id} value={option.item_id}>
                      {`${option.name}${option.identifier ? ` — ${option.identifier}` : ''} — ${optionDetail(option)}`}
                    </option>
                  ))}
                </select>
                {selectedOption && (
                  /* The same facts as the label, where nothing can clip them. */
                  <p className="text-theme-text-secondary mt-1 text-xs">{optionDetail(selectedOption)}</p>
                )}
                <p className="text-theme-text-muted mt-1 text-xs">
                  The selected item must support the final fulfillment method above.
                </p>
                {fulfillOptions?.truncated && (
                  /* Said out loud rather than left as a short list: a picker
                     that quietly stops at its cap reads as "that is all there
                     is", which is the one thing it cannot promise. */
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Showing the closest matches only — more inventory matched than fits this list.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="fulfill-qty" className="text-theme-text-primary mb-1 block text-sm font-medium">
                    Quantity
                  </label>
                  <input
                    inputMode="decimal"
                    id="fulfill-qty"
                    type="number"
                    min={1}
                    max={MAX_FULFILL_QUANTITY}
                    value={fulfillQuantity}
                    onChange={(e) => {
                      const value = e.target.value;
                      setFulfillQuantity(value);
                      const quantity = parseFulfillQuantity(value);
                      if (fulfillModal.request && quantity !== undefined) {
                        loadFulfillOptions(fulfillModal.request, {
                          includeIncompatible: substitutionOverride,
                          quantity,
                        });
                      }
                    }}
                    className="form-input w-full"
                  />
                </div>
                {fulfillmentType === 'checkout' && (
                  <div>
                    <label htmlFor="fulfill-return" className="text-theme-text-primary mb-1 block text-sm font-medium">
                      Expected Return
                    </label>
                    <input
                      id="fulfill-return"
                      type="date"
                      value={fulfillReturnAt}
                      onChange={(e) => setFulfillReturnAt(e.target.value)}
                      className="form-input w-full"
                    />
                  </div>
                )}
              </div>

              <label className="text-theme-text-primary inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={fulfillOverride}
                  onChange={(e) => setFulfillOverride(e.target.checked)}
                  className="form-checkbox"
                />
                Override issuance allowance limit
              </label>

              <div className="border-theme-surface-border rounded-md border p-3">
                <label className="text-theme-text-primary inline-flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={substitutionOverride}
                    onChange={(e) => {
                      setSubstitutionOverride(e.target.checked);
                      setFulfillItemId('');
                      if (fulfillModal.request) {
                        const quantity = parseFulfillQuantity(fulfillQuantity);
                        loadFulfillOptions(fulfillModal.request, {
                          includeIncompatible: e.target.checked,
                          quantity: quantity !== (fulfillModal.request.quantity || 1) ? quantity : undefined,
                        });
                      }
                    }}
                    className="form-checkbox"
                  />
                  Override requested item/category compatibility
                </label>
                <p className="text-theme-text-muted mt-1 text-xs">
                  This exposes other active inventory and records the substitution in the audit event.
                </p>
                {substitutionOverride && (
                  <div className="mt-3">
                    <label
                      htmlFor="substitution-reason"
                      className="text-theme-text-primary mb-1 block text-sm font-medium"
                    >
                      Substitution justification (required)
                    </label>
                    <textarea
                      id="substitution-reason"
                      rows={2}
                      value={substitutionReason}
                      onChange={(e) => setSubstitutionReason(e.target.value)}
                      className="form-input"
                      placeholder="Explain why this substitute is appropriate…"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse items-stretch justify-end gap-2 sm:flex-row sm:items-center sm:gap-3">
                <button
                  onClick={() => setFulfillModal({ open: false, request: null })}
                  className="btn-secondary btn-md"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleFulfill();
                  }}
                  disabled={submitting || optionsLoading || !fulfillItemId.trim()}
                  className="btn-success btn-md flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
                  Fulfill Request
                </button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </div>
  );
};

export default EquipmentRequestsPage;
