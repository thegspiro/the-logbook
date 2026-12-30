/**
 * My Equipment Page
 *
 * Personal equipment view for members — shows the gear a member holds
 * open-endedly (permanent assignments and pool issuances, in one list) plus
 * active temporary loans. Supports extend, return requests, and new
 * equipment requests.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router';
import {
  Package,
  AlertTriangle,
  Clock,
  RefreshCw,
  Plus,
  ClipboardList,
  CalendarClock,
  CornerDownLeft,
  Loader2,
  ChevronDown,
  ChevronUp,
  Ruler,
  CheckCircle2,
} from 'lucide-react';
import { inventoryService } from '../../../services/api';
import type {
  UserInventoryResponse,
  UserInventoryItem,
  UserIssuedItem,
  InventoryItem,
  EquipmentRequestItem,
  ReturnRequestItem,
} from '../types';
import { EQUIPMENT_REQUEST_STATUS_LABELS, getConditionColor, REQUEST_STATUS_BADGES, sizeLabel } from '../types';
import { useAuthStore } from '../../../stores/authStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate, localToUTC } from '../../../utils/dateFormatting';
import { formatLoanDate } from '../utils/loanDate';
import {
  RETURN_REQUEST_STATUS_LABELS,
  RETURN_REQUEST_TYPE_LABELS,
  RETURN_REQUEST_STATUS_BADGES,
} from '../utils/returnRequestDisplay';
import { getErrorMessage } from '../../../utils/errorHandling';
import { RETURN_CONDITION_OPTIONS } from '../../../constants/enums';
import { Modal } from '../../../components/Modal';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { VariantCapsules } from '../components/VariantCapsules';
import { SizePreferencesModal } from '../components/SizePreferencesModal';
import { RequestEquipmentModal } from '../components/RequestEquipmentModal';
import toast from 'react-hot-toast';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';
import { LoadErrorAlert } from '../components/LoadErrorAlert';

/* ---------- Open-ended holdings, as one list ----------
   A permanent assignment (one serialized unit, `item_assignments`) and a pool
   issuance (N units drawn from bulk stock, `item_issuances`) are separate
   custody records with separate return endpoints, and they stay separate on
   the wire — the quartermaster screens depend on the distinction. A member
   holds both with no due date, so the difference is the stockroom's rather
   than theirs, and this page renders them as one list. Active temporary loans
   keep their own section: a due date is the one difference a member has to
   act on. */
type GearRow = {
  /** `assignment_id` and `issuance_id` are unrelated id spaces; prefix so a
      collision between the two cannot silently reuse a React key. */
  key: string;
  itemId: string;
  itemName: string;
  refId: string;
  receivedAt: string;
  maxQty: number;
} & ({ kind: 'assignment'; assignment: UserInventoryItem } | { kind: 'issuance'; issuance: UserIssuedItem });

/** Sort key for the merged list. Both timestamps are UTC ISO strings from the
    same serializer, but parse rather than compare lexically so a future
    offset-suffixed value cannot silently reorder the list. */
const receivedMs = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const mergeGear = (assignments: UserInventoryItem[], issued: UserIssuedItem[]): GearRow[] =>
  [
    ...assignments.map((a): GearRow => ({
      key: `assignment:${a.assignment_id}`,
      itemId: a.item_id,
      itemName: a.item_name,
      refId: a.assignment_id,
      receivedAt: a.assigned_date,
      maxQty: 1,
      kind: 'assignment',
      assignment: a,
    })),
    ...issued.map((i): GearRow => ({
      key: `issuance:${i.issuance_id}`,
      itemId: i.item_id,
      itemName: i.item_name,
      refId: i.issuance_id,
      receivedAt: i.issued_at,
      maxQty: i.quantity_issued,
      kind: 'issuance',
      issuance: i,
    })),
  ].sort((a, b) => receivedMs(b.receivedAt) - receivedMs(a.receivedAt) || a.itemName.localeCompare(b.itemName));

/* ---------- Collapsible section ---------- */
const Section: React.FC<{
  title: string;
  count: number;
  icon: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, count, icon, defaultOpen = true, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="card-secondary overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="hover:bg-theme-surface-secondary/50 flex w-full items-center justify-between px-4 py-3 text-left transition-colors"
      >
        <div className="text-theme-text-primary flex items-center gap-2 font-medium">
          {icon}
          {title}
          <span className="text-theme-text-muted text-sm">({count})</span>
        </div>
        {open ? (
          <ChevronUp className="text-theme-text-muted h-4 w-4" />
        ) : (
          <ChevronDown className="text-theme-text-muted h-4 w-4" />
        )}
      </button>
      {open && <div className="space-y-3 px-4 pb-4">{children}</div>}
    </div>
  );
};

/**
 * Stands in for "Notify quartermaster of return" once a notice is open: a
 * second press is refused by the server, and the member is better served by
 * knowing the quartermaster already has it than by a button that fails.
 */
const NotifiedNote: React.FC<{ at: string; tz: string }> = ({ at, tz }) => (
  <span className="text-theme-text-muted inline-flex items-center gap-1 text-xs whitespace-nowrap">
    <CheckCircle2 className="h-3 w-3 text-green-700 dark:text-green-400" aria-hidden="true" />
    Quartermaster notified{at ? ` ${formatDate(at, tz)}` : ''}
  </span>
);

const MyEquipmentPage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const tz = useTimezone();

  /* ---------- Data ---------- */
  const [inventory, setInventory] = useState<UserInventoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  // Shown in place of the tiles and both lists: a failed load rendered as
  // "Nothing has been issued to you yet." and three zeros, which is a claim
  // about the member's custody the page had no basis for.
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSeq = useRef(0);
  const [equipRequests, setEquipRequests] = useState<EquipmentRequestItem[]>([]);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestItem[]>([]);
  // Said in the panel, not in a passing toast: "You haven't requested any
  // equipment" was what stayed on screen after a load that failed.
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [showRequests, setShowRequests] = useState(false);
  const [showSizes, setShowSizes] = useState(false);

  /* ---------- Modals ---------- */
  const [requestModal, setRequestModal] = useState(false);
  const [extendModal, setExtendModal] = useState<{ open: boolean; checkoutId: string }>({
    open: false,
    checkoutId: '',
  });
  const [returnModal, setReturnModal] = useState<{
    open: boolean;
    returnType: 'assignment' | 'issuance' | 'checkout';
    itemId: string;
    refId: string;
    maxQty: number;
  }>({ open: false, returnType: 'assignment', itemId: '', refId: '', maxQty: 1 });
  const [submitting, setSubmitting] = useState(false);

  /* ---------- Extend form ---------- */
  const [extendDate, setExtendDate] = useState('');

  /* ---------- Return form ---------- */
  const [retCondition, setRetCondition] = useState('good');
  const [retNotes, setRetNotes] = useState('');
  const [retQty, setRetQty] = useState(1);

  const closeReturnModal = () =>
    setReturnModal({ open: false, returnType: 'assignment', itemId: '', refId: '', maxQty: 1 });
  const requestCloseReturn = useDiscardGuard({
    isDirty: retCondition !== 'good' || retNotes.trim() !== '' || retQty !== 1,
    onClose: closeReturnModal,
  });
  // Every opening starts from the defaults, so a condition and note written
  // for one item and then cancelled are never filed against the next.
  const openReturnModal = (target: Omit<typeof returnModal, 'open'>) => {
    setRetCondition('good');
    setRetNotes('');
    setRetQty(1);
    setReturnModal({ open: true, ...target });
  };

  /* ---------- Load data ---------- */
  const loadInventory = useCallback(async () => {
    if (!user?.id) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await inventoryService.getUserInventory(user.id);
      if (seq !== loadSeq.current) return;
      setInventory(data);
    } catch (err: unknown) {
      if (seq !== loadSeq.current) return;
      setInventory(null);
      setLoadError(getErrorMessage(err, 'Failed to load your equipment'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [user?.id]);

  const loadRequests = useCallback(async () => {
    // Settled independently: the return notices decide whether a row offers
    // "Notify quartermaster of return", and a failed gear-request fetch must
    // not leave them stale and the row offering a press the server refuses.
    const [eqResult, retResult] = await Promise.allSettled([
      inventoryService.getEquipmentRequests({ mine_only: true }),
      inventoryService.getReturnRequests({ mine_only: true }),
    ]);
    if (eqResult.status === 'fulfilled') setEquipRequests(eqResult.value.requests ?? []);
    if (retResult.status === 'fulfilled') setReturnRequests(retResult.value ?? []);
    const failure = [eqResult, retResult].find((r) => r.status === 'rejected');
    setRequestsError(failure ? getErrorMessage(failure.reason, 'Failed to load requests') : null);
  }, []);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory]);
  // Loaded with the page, not when the panel opens: the Pending tile counts
  // them, and it read 0 until the member happened to open My Requests.
  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  /* ---------- Quick stats ---------- */
  const assignments = inventory?.permanent_assignments ?? [];
  const checkouts = inventory?.active_checkouts ?? [];
  const issued = inventory?.issued_items ?? [];
  const myGear = mergeGear(assignments, issued);
  const overdueCount = checkouts.filter((c) => c.is_overdue).length;
  // Everything still waiting on the quartermaster: a gear request not yet
  // decided, and a return notice for gear not yet received.
  const pendingReqCount =
    equipRequests.filter((r) => r.status === 'pending').length +
    returnRequests.filter((r) => r.status === 'requested').length;
  const totalItems = myGear.length + checkouts.length;
  // Holdings the member has already told the quartermaster about, keyed the way
  // the server refuses a second notice (create_return_request: one open
  // `requested` notice per holding), so a row offers the button exactly when a
  // press would be accepted.
  const notifiedAt = new Map(
    returnRequests
      .filter((r) => r.status === 'requested')
      .map((r) => [r[`${r.return_type}_id`] ?? '', r.created_at] as const)
  );

  /* ---------- Extend checkout ---------- */
  const handleExtend = async () => {
    if (!extendDate) {
      toast.error('Select a new return date');
      return;
    }
    setSubmitting(true);
    try {
      // End of the picked day in the department's zone; see InventoryCheckoutsPage.
      await inventoryService.extendCheckout(extendModal.checkoutId, localToUTC(`${extendDate}T23:59`, tz));
      toast.success('Temporary loan extended');
      setExtendModal({ open: false, checkoutId: '' });
      setExtendDate('');
      void loadInventory();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to extend temporary loan'));
    } finally {
      setSubmitting(false);
    }
  };

  /* ---------- Return request ---------- */
  const retQtyValid = Number.isInteger(retQty) && retQty >= 1 && retQty <= returnModal.maxQty;
  const handleReturnRequest = async () => {
    if (returnModal.returnType === 'issuance' && !retQtyValid) {
      toast.error(`Enter a whole number from 1 to ${returnModal.maxQty}`);
      return;
    }
    setSubmitting(true);
    const refKey =
      returnModal.returnType === 'assignment'
        ? 'assignment_id'
        : returnModal.returnType === 'issuance'
          ? 'issuance_id'
          : 'checkout_id';
    try {
      await inventoryService.createReturnRequest({
        return_type: returnModal.returnType,
        item_id: returnModal.itemId,
        [refKey]: returnModal.refId,
        quantity_returning: returnModal.returnType === 'issuance' ? retQty : undefined,
        reported_condition: retCondition || undefined,
        member_notes: retNotes.trim() || undefined,
      });
      toast.success('Quartermaster notified; keep the item until it is physically received');
      closeReturnModal();
      void loadRequests();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to submit return request'));
    } finally {
      setSubmitting(false);
    }
  };

  /* ---------- Shared styles ---------- */
  const inputClass = 'form-input';
  const selectClass = 'form-input';
  const labelClass = 'form-label';

  if (loading && !inventory) {
    return (
      <div className="flex min-h-[60dvh] items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-7xl space-y-6">
        <OperationsPageHeader
          icon={Package}
          title="My Issued Gear"
          subtitle={
            <>
              The department equipment you are responsible for, and your requests for more.{' '}
              {/* Without a loaded inventory the count would read 0, which
                  tells the member they hold nothing. */}
              {inventory && (
                <span className="whitespace-nowrap">
                  ({totalItems} {totalItems === 1 ? 'item' : 'items'})
                </span>
              )}
            </>
          }
          actions={
            <button
              type="button"
              onClick={() => void loadInventory()}
              className="btn-secondary inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          }
        />

        {loadError ? (
          <LoadErrorAlert message={loadError} onRetry={() => void loadInventory()} />
        ) : (
          /* Quick stats */
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard
              icon={<Package className="h-5 w-5 text-green-500" />}
              label="Issued to me"
              value={myGear.length}
            />
            <StatCard
              icon={<Clock className="h-5 w-5 text-yellow-500" />}
              label="Temporary loans"
              value={checkouts.length}
              extra={
                overdueCount > 0 ? (
                  <span className="text-xs font-medium text-red-600 dark:text-red-400">{overdueCount} overdue</span>
                ) : undefined
              }
            />
            <StatCard
              icon={<ClipboardList className="h-5 w-5 text-purple-500" />}
              label="Pending requests"
              value={requestsError ? '—' : pendingReqCount}
            />
          </div>
        )}

        {/* Action buttons */}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setRequestModal(true)}
            className="btn-info btn-md inline-flex items-center gap-1.5"
          >
            <Plus className="h-4 w-4" /> Request Equipment
          </button>
          <button
            type="button"
            onClick={() => setShowRequests(!showRequests)}
            className="btn-secondary btn-md inline-flex items-center gap-1.5"
          >
            <ClipboardList className="h-4 w-4" /> {showRequests ? 'Hide' : 'My'} Requests
          </button>
          <button
            type="button"
            onClick={() => setShowSizes(true)}
            className="btn-secondary btn-md inline-flex items-center gap-1.5"
          >
            <Ruler className="h-4 w-4" /> My Sizes
          </button>
        </div>

        {/* My Requests Panel */}
        {showRequests && (
          <div className="card-secondary space-y-4 p-4">
            <h2 className="text-theme-text-primary text-lg font-semibold">My Requests</h2>
            {requestsError && <LoadErrorAlert message={requestsError} onRetry={() => void loadRequests()} />}
            {!requestsError && equipRequests.length === 0 && returnRequests.length === 0 && (
              <p className="text-theme-text-muted text-sm">You haven&rsquo;t requested any equipment or returns yet.</p>
            )}
            {equipRequests.length > 0 && (
              <div>
                <h3 className="text-theme-text-secondary mb-2 text-sm font-medium">Gear Requests</h3>
                <div className="space-y-2">
                  {equipRequests.map((r) => (
                    <div
                      key={r.id}
                      className="bg-theme-surface-secondary/50 flex flex-col justify-between gap-1 rounded p-2 text-sm sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <span className="text-theme-text-primary block truncate font-medium sm:inline">
                          {r.item_name}
                        </span>
                        <span className="text-theme-text-muted ml-0 block text-xs sm:ml-2 sm:inline">
                          {r.requested_size ? `Size ${sizeLabel(r.requested_size)} · ` : ''}
                          {r.requested_duration === 'ongoing' ? 'Ongoing need' : 'Temporary need'} &middot;{' '}
                          {formatDate(r.created_at, tz)}
                        </span>
                        {/* The review dialog tells the quartermaster this note is
                            shown to the member; this is the only place it is. A
                            decline without its reason reads as a refusal with no
                            way to act on it. */}
                        {r.review_notes && (
                          <p className="text-theme-text-secondary mt-1 text-xs">Quartermaster: {r.review_notes}</p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 self-start rounded-full px-2 py-0.5 text-xs font-medium sm:self-auto ${REQUEST_STATUS_BADGES[r.status] ?? 'text-theme-text-muted'}`}
                      >
                        {EQUIPMENT_REQUEST_STATUS_LABELS[r.status] ?? r.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {returnRequests.length > 0 && (
              <div>
                <h3 className="text-theme-text-secondary mb-2 text-sm font-medium">Return Requests</h3>
                <div className="space-y-2">
                  {returnRequests.map((r) => (
                    <div
                      key={r.id}
                      className="bg-theme-surface-secondary/50 flex flex-col justify-between gap-1 rounded p-2 text-sm sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <span className="text-theme-text-primary block truncate font-medium sm:inline">
                          {r.item_name}
                        </span>
                        <span className="text-theme-text-muted ml-0 block text-xs sm:ml-2 sm:inline">
                          {RETURN_REQUEST_TYPE_LABELS[r.return_type]} &middot; {formatDate(r.created_at, tz)}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 self-start rounded-full px-2 py-0.5 text-xs font-medium sm:self-auto ${RETURN_REQUEST_STATUS_BADGES[r.status]}`}
                      >
                        {RETURN_REQUEST_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Gear held open-endedly: assignments and pool issuances together */}
        {!loadError && (
          <Section title="Issued to Me" count={myGear.length} icon={<Package className="h-4 w-4 text-green-500" />}>
            {myGear.length === 0 && (
              <div className="text-theme-text-muted space-y-2 py-2 text-sm">
                <p>Nothing has been issued to you yet.</p>
                <p>
                  When the quartermaster hands you department gear, such as turnouts, a radio or uniforms, it is listed
                  here so you can see what you are responsible for and return it when you leave. Need something now? Use
                  Request Equipment above.
                </p>
                <Link
                  to="/learning/gear"
                  className="mobile-touch-target font-medium text-red-800 hover:underline dark:text-red-300"
                >
                  Take the short walkthrough in the Learning Center
                </Link>
              </div>
            )}
            {myGear.map((g) => (
              <div
                key={g.key}
                className="bg-theme-surface-secondary/50 flex flex-col justify-between gap-2 rounded-md p-3 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <Link
                    to={`/inventory/items/${g.itemId}`}
                    className="text-theme-text-primary touch:min-h-11 inline-flex items-center font-medium hover:underline"
                  >
                    {g.itemName}
                  </Link>
                  <div className="text-theme-text-muted flex flex-wrap gap-2 text-xs">
                    {g.kind === 'assignment' ? (
                      <>
                        {g.assignment.serial_number && (
                          <span className="break-all">SN: {g.assignment.serial_number}</span>
                        )}
                        {g.assignment.asset_tag && <span className="break-all">Tag: {g.assignment.asset_tag}</span>}
                        {/* `capitalize` as on the items list: condition is stored
                          lowercase, and without it a member's own kit reads "good"
                          where the same value on every other screen reads "Good". */}
                        <span className={`capitalize ${getConditionColor(g.assignment.condition)}`}>
                          {g.assignment.condition.replace(/_/g, ' ')}
                        </span>
                        <span>Assigned {formatDate(g.receivedAt, tz)}</span>
                      </>
                    ) : (
                      <>
                        <span>Qty: {g.issuance.quantity_issued}</span>
                        <VariantCapsules item={{ size: g.issuance.size } as InventoryItem} />
                        <span>Issued {formatDate(g.receivedAt, tz)}</span>
                      </>
                    )}
                  </div>
                </div>
                {notifiedAt.has(g.refId) ? (
                  <NotifiedNote at={notifiedAt.get(g.refId) ?? ''} tz={tz} />
                ) : (
                  <button
                    type="button"
                    // One list now carries rows whose return actions hit different
                    // endpoints; naming the item keeps the buttons distinguishable
                    // to a screen reader instead of repeating one label per row.
                    aria-label={`Notify quartermaster of return: ${g.itemName}`}
                    onClick={() =>
                      openReturnModal({
                        returnType: g.kind,
                        itemId: g.itemId,
                        refId: g.refId,
                        maxQty: g.maxQty,
                      })
                    }
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary touch:min-h-[44px] touch:min-w-[44px] rounded border px-3 py-1.5 text-xs whitespace-nowrap transition-colors"
                  >
                    <CornerDownLeft className="mr-1 inline h-3 w-3" />
                    Notify quartermaster of return
                  </button>
                )}
              </div>
            ))}
          </Section>
        )}

        {/* Active temporary loans */}
        {!loadError && (
          <Section
            title="Active Temporary Loans"
            count={checkouts.length}
            icon={<Clock className="h-4 w-4 text-yellow-500" />}
          >
            {checkouts.length === 0 && (
              <p className="text-theme-text-muted py-2 text-sm">
                No active temporary loans. A temporary loan is gear lent to you for a set time, such as a spare radio
                for an event; it shows here with the date it is due back.
              </p>
            )}
            {checkouts.map((c) => (
              <div
                key={c.checkout_id}
                className="bg-theme-surface-secondary/50 flex flex-col justify-between gap-2 rounded-md p-3 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Link
                      to={`/inventory/items/${c.item_id}`}
                      className="text-theme-text-primary touch:min-h-11 inline-flex items-center font-medium hover:underline"
                    >
                      {c.item_name}
                    </Link>
                    {c.is_overdue && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-400">
                        <AlertTriangle className="h-3 w-3" /> Overdue
                      </span>
                    )}
                  </div>
                  <div className="text-theme-text-muted flex flex-wrap gap-2 text-xs">
                    <span>Loaned: {formatLoanDate(c.checked_out_at, tz)}</span>
                    {c.expected_return_at && <span>Due: {formatLoanDate(c.expected_return_at, tz)}</span>}
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setExtendDate('');
                      setExtendModal({ open: true, checkoutId: c.checkout_id });
                    }}
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary active:bg-theme-surface-secondary touch:min-h-[44px] touch:min-w-[44px] rounded border px-3 py-2 text-xs whitespace-nowrap transition-colors sm:py-1.5"
                  >
                    <CalendarClock className="mr-1 inline h-3 w-3" />
                    Extend
                  </button>
                  {notifiedAt.has(c.checkout_id) ? (
                    <NotifiedNote at={notifiedAt.get(c.checkout_id) ?? ''} tz={tz} />
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        openReturnModal({
                          returnType: 'checkout',
                          itemId: c.item_id,
                          refId: c.checkout_id,
                          maxQty: 1,
                        })
                      }
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary active:bg-theme-surface-secondary touch:min-h-[44px] touch:min-w-[44px] rounded border px-3 py-2 text-xs whitespace-nowrap transition-colors sm:py-1.5"
                    >
                      <CornerDownLeft className="mr-1 inline h-3 w-3" />
                      Notify quartermaster of return
                    </button>
                  )}
                </div>
              </div>
            ))}
          </Section>
        )}

        {/* ===== MODALS ===== */}

        {/* Request Equipment Modal */}
        <RequestEquipmentModal
          isOpen={requestModal}
          onClose={() => setRequestModal(false)}
          onSubmitted={() => {
            void loadRequests();
          }}
        />

        {/* Extend Checkout Modal */}
        <Modal
          isOpen={extendModal.open}
          onClose={() => setExtendModal({ open: false, checkoutId: '' })}
          title="Extend Temporary Loan"
          size="sm"
        >
          <div className="space-y-4">
            <div>
              <label htmlFor="extend-return-date" className={labelClass}>
                New Return Date
              </label>
              <input
                id="extend-return-date"
                type="date"
                value={extendDate}
                onChange={(e) => setExtendDate(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => setExtendModal({ open: false, checkoutId: '' })}
                className="btn-secondary btn-md"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleExtend()}
                disabled={!extendDate || submitting}
                className="btn-info btn-md text-center disabled:opacity-50"
              >
                {submitting ? <Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> : null}Extend
              </button>
            </div>
          </div>
        </Modal>

        {/* Return Request Modal */}
        <Modal isOpen={returnModal.open} onClose={requestCloseReturn} title="Notify quartermaster of return" size="sm">
          <div className="space-y-4">
            <p className="text-theme-text-muted text-sm">
              This tells the quartermaster you are bringing it back. Hand the item in as usual; it stays on your list
              until they confirm they have it.
            </p>
            <div>
              <label htmlFor="return-condition" className={labelClass}>
                Condition
              </label>
              <select
                id="return-condition"
                value={retCondition}
                onChange={(e) => setRetCondition(e.target.value)}
                className={selectClass}
              >
                {RETURN_CONDITION_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            {returnModal.returnType === 'issuance' && returnModal.maxQty > 1 && (
              <div>
                <label htmlFor="return-quantity" className={labelClass}>
                  Quantity Returning
                </label>
                <input
                  inputMode="decimal"
                  id="return-quantity"
                  type="number"
                  min={1}
                  max={returnModal.maxQty}
                  value={retQty}
                  onChange={(e) => setRetQty(Number(e.target.value))}
                  className={inputClass}
                />
              </div>
            )}
            <div>
              <label htmlFor="return-notes" className={labelClass}>
                Notes (optional)
              </label>
              <textarea
                id="return-notes"
                rows={3}
                value={retNotes}
                onChange={(e) => setRetNotes(e.target.value)}
                className={inputClass}
                placeholder="Any notes for the quartermaster..."
              />
            </div>
            <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
              <button type="button" onClick={requestCloseReturn} className="btn-secondary btn-md">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleReturnRequest()}
                disabled={submitting}
                className="btn-info btn-md text-center disabled:opacity-50"
              >
                {submitting ? <Loader2 className="mr-1 inline h-4 w-4 animate-spin" /> : null}Submit
              </button>
            </div>
          </div>
        </Modal>

        {/* My Sizes (self-service) */}
        <SizePreferencesModal isOpen={showSizes} onClose={() => setShowSizes(false)} />
      </div>
    </div>
  );
};

/* ---------- Stat card ---------- */
const StatCard: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: number | string;
  extra?: React.ReactNode;
}> = ({ icon, label, value, extra }) => (
  <div role="group" aria-label={label} className="card-secondary flex items-center gap-3 p-3">
    {icon}
    <div>
      <p className="text-theme-text-primary text-xl font-bold">{value}</p>
      <p className="text-theme-text-muted text-xs">{label}</p>
      {extra}
    </div>
  </div>
);

export default MyEquipmentPage;
