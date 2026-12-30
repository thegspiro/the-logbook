/**
 * Equipment Check Form — Phone-First Hybrid Layout
 *
 * Flow:
 * 1. Compartment overview grid (color-coded cards showing status)
 * 2. Tap a compartment to drill into its item list
 * 3. Check each item using the appropriate input for its check type
 * 4. Navigate between compartments with prev/next
 * 5. Return to overview and submit when all items are checked
 */

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import {
  CheckCircle,
  CheckCircle2,
  XCircle,
  ChevronUp,
  ChevronDown,
  AlertTriangle,
  Clock,
  MessageSquare,
  Loader2,
  ArrowLeft,
  Hash,
  Gauge,
  Calendar,
  Wrench,
  Camera,
  Info,
  Minus,
  MinusCircle,
  Plus,
  Type,
  WifiOff,
  RefreshCw,
  Repeat,
  X,
  PackageCheck,
  PackageSearch,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import { inventoryService } from '../../../services/inventoryService';
import type { InventoryLot } from '../../../services/eventServices';
import { getErrorMessage, isNetworkError, isNonRetryableHttpError } from '../../../utils/errorHandling';
import { formatCalendarDate, getTodayLocalDate } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { useOnlineStatus } from '../../../hooks/useOnlineStatus';
import {
  enqueueCheck,
  listOwnPendingChecks,
  dequeueCheck,
  markCheckSubmitted,
  markPhotosUploaded,
  markRetry,
  pendingCount as getPendingCount,
  type SyncStatus,
} from '../../../utils/offlineQueue';
import { isOwnedByCurrentMember } from '../../../utils/offlineQueueOwner';
import { flushEquipmentCheck } from '../../../utils/equipmentCheckFlush';
import { isBackgroundSyncSummary, withOfflineDrainLock } from '../../../sw/backgroundSyncProtocol';
import type {
  EquipmentCheckTemplate,
  CheckTemplateCompartment,
  CheckTemplateItem,
  CheckItemResultSubmit,
  CheckSealSubmit,
  ShiftEquipmentCheckCreate,
  StandaloneEquipmentCheckCreate,
  CheckType,
  CheckItemStatus,
  LastCheckItemResult,
  LastSealRecord,
  DeployedLot,
} from '../types/equipmentCheck';
import {
  CHECK_TYPE_LABELS,
  countedOnTruck,
  ExpiredStockDisposition,
  normalizeCheckType,
  canRecordReplacementDate,
  soonestExpiration,
  withLotAboard,
  submitterMaySwap,
  passFloor,
  targetQuantity,
  isBelowCriticalMinimum,
} from '../types/equipmentCheck';
import { flattenCompartmentTree } from '../utils/compartmentTree';
import CheckNfcTap from '../components/CheckNfcTap';
import { useInventoryNfcEnabled } from '../hooks/useInventoryNfcEnabled';
import type { InventoryNfcResolveCheckResponse } from '../types/nfc';
import { isNfcSupported } from '../../../constants/nfc';
import LotsAboardPanel from '../components/LotsAboardPanel';
import SealPanel from '../components/SealPanel';
import type { SealState } from '../components/SealPanel';

import { useConfirm } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';
import { useOverlaySurface } from '../../../hooks/useOverlaySurface';
// The crew-check sweep moved into Inventory with the form it belongs to. They
// stay in one directory: checkSweepContrast.test.ts holds these files to an AAA
// contrast bar by reading them as siblings, so splitting components from logic
// would leave that guard reading nothing.
import { CheckSweep } from './CheckSweep';
import { CheckSweepStop } from './CheckSweepStop';
import { CheckJumpSheet, CheckFlatList } from './CheckJumpSheet';
import { CheckFinish } from './CheckFinish';
import { SweepNotices } from './SweepNotices';
import { DialogPanel } from '@/components/ux/DialogPanel';
import { toLapStops } from './checkSweepAdapter';
import { toAnswerMap, toItemResult } from './checkSweepBridge';
import { countAnswer } from './checkAnswers';
import {
  bulkClaim,
  stillAsked,
  sweepSaveStateFrom,
  type LapStop,
  type SealState as SweepSealState,
} from './checkLapModel';
import { ReplacementDateFields, type CheckItemAnswer } from './CheckItemControls';
import {
  deleteEquipmentCheckDraft,
  loadEquipmentCheckDraft,
  saveEquipmentCheckDraft,
  type EquipmentCheckDraftIdentity,
} from '../../../utils/equipmentCheckDrafts';
import { draftShiftId } from '../../../utils/equipmentCheckDraftKey';
import { displayNameOf } from '../../../utils/memberName';
// ============================================================================
// Types
// ============================================================================

interface EquipmentCheckFormProps {
  shiftId?: string | undefined;
  template: EquipmentCheckTemplate;
  /**
   * The truck being checked, for a checklist several trucks share. Its counts,
   * lots and last check are that truck's alone. A checklist written for one
   * truck names its own, which wins.
   */
  apparatusId?: string | undefined;
  onComplete?: () => void;
  onBack?: () => void;
  previewMode?: boolean;
  /**
   * Which crew experience to render.
   *
   * The sweep hands over one stop at a time with a truck map and an
   * exceptions-first finish; the accordion is the compartment list that
   * shipped. Both write the same `results` and `seals`, so a draft started in
   * one opens in the other and submission is identical either way — the choice
   * is only how the walk is presented.
   */
  experience?: 'accordion' | 'sweep' | undefined;
  existingCheckId?: string | undefined;
  /**
   * Which shift this check belongs to. Once the checklist was open the only
   * heading was the template name, so two trucks running the same template
   * produced identical screens and a member could fill in the wrong one with
   * nothing on the page to catch it.
   */
  shiftContext?:
    | {
        apparatusName?: string | undefined;
        shiftDate?: string | undefined;
        checkTiming?: string | undefined;
      }
    | undefined;
}

export interface ItemResult {
  status: CheckItemStatus;
  quantityFound?: number | undefined;
  levelReading?: number | undefined;
  /**
   * The printed date was looked at and confirmed.
   *
   * Distinct from `status`, which an expiry sets from the date itself — an
   * expired unit fails whatever the crew taps, so status alone cannot say
   * whether anybody read it. The sweep's expiry row needs the difference to
   * stop offering "Confirm" on a date that has already been confirmed.
   */
  expiryConfirmed?: boolean | undefined;
  /**
   * The date printed on a replacement unit the crew put in, on a Date line
   * nothing else tracks (`canRecordReplacementDate`). It is what the line
   * reads from then on, here and on the record.
   */
  expirationFound?: string | undefined;
  lotFound?: string | undefined;
  photoUrls?: string[] | undefined;
  photoFiles?: File[] | undefined;
  notes?: string | undefined;
}

interface DraftItemDefinition {
  name: string;
  compartmentId: string;
  checkType: CheckType;
  requiredQuantity?: number | undefined;
  expectedQuantity?: number | undefined;
  criticalMinimumQuantity?: number | undefined;
  minLevel?: number | undefined;
  levelUnit?: string | undefined;
  hasExpiration: boolean;
}

interface SubmissionKey {
  key: string;
  /** The serialized answers the key was minted for. */
  payload: string;
}

/** Drafts saved before keys were stored carry none, and get a fresh one. */
function storedSubmissionKey(value: unknown): SubmissionKey | null {
  if (typeof value !== 'object' || value === null) return null;
  const { key, payload } = value as Partial<Record<keyof SubmissionKey, unknown>>;
  return typeof key === 'string' && typeof payload === 'string' ? { key, payload } : null;
}

interface DraftRevisionNotice {
  restored: number;
  changed: string[];
}

/** What an intact seal settles: is it there, does it work, how many. */
const SEAL_CLEARED_TYPES: ReadonlySet<string> = new Set(['function', 'presence', 'count']);

/** How many short items the par warning names before it starts summarizing. */
const SHORTFALL_PREVIEW_LIMIT = 6;

/**
 * What "Set All to Par" would overwrite, itemized.
 *
 * A compartment can easily have a dozen items below par, and the answer to
 * "are these really full?" depends on which ones and by how much. Joined into
 * a sentence those names become an unreadable run with no numbers in it — the
 * crew would be agreeing to something they cannot read. A list gives each
 * item its own line and shows the size of the claim being made on its behalf,
 * capped so the dialog cannot grow past a glance.
 */
const ShortfallList: React.FC<{
  items: CheckTemplateItem[];
  results: Record<string, ItemResult>;
}> = ({ items, results }) => {
  const shown = items.slice(0, SHORTFALL_PREVIEW_LIMIT);
  const remaining = items.length - shown.length;

  return (
    <div className="space-y-3 text-left">
      <p>
        {items.length === 1 ? 'This item is' : `These ${items.length} items are`} below par. Recording{' '}
        {items.length === 1 ? 'it' : 'them'} at par says the missing stock is now on the truck.
      </p>
      <ul className="border-theme-surface-border divide-theme-surface-border divide-y rounded-md border">
        {shown.map((item) => {
          const required = targetQuantity(item);
          const found = results[item.id]?.quantityFound;
          return (
            <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <span className="text-theme-text-primary min-w-0 truncate">{item.name}</span>
              <span className="text-theme-text-muted shrink-0 font-mono text-xs">
                {found ?? 0} → {required ?? 0}
              </span>
            </li>
          );
        })}
      </ul>
      {remaining > 0 && (
        <p className="text-theme-text-muted text-xs">
          and {remaining} more item{remaining === 1 ? '' : 's'} below par
        </p>
      )}
      {/* Same weight as the lead, not muted fine print: this is the condition
          the whole decision turns on, and rendering it as the faintest thing
          on screen inverts what the crew should read first. */}
      <p className="text-theme-text-primary font-medium">Only do this if you have actually restocked.</p>
    </div>
  );
};

// ============================================================================
// Helpers
// ============================================================================

/**
 * Expiry verdict for a checklist item, as YYYY-MM-DD calendar-day comparison.
 *
 * `today` is the local (org-timezone) date so the answer matches the backend's
 * `expiration_date < today`, which is what actually force-fails the item on
 * submit. Parsing the date-only string into a `Date` instead would put it at
 * UTC midnight and call an item expired on its own expiry day in any timezone
 * behind UTC — the badge would say EXPIRED while the server passed it.
 */
function getExpirationStatus(item: CheckTemplateItem, today: string): 'ok' | 'expiring_soon' | 'expired' | null {
  const soonest = soonestExpiration(item);
  if (!soonest) return null;

  const expDate = soonest.slice(0, 10);
  if (expDate < today) return 'expired';

  const warningMs = (item.expirationWarningDays ?? 30) * 24 * 60 * 60 * 1000;
  const daysOut = Date.parse(`${expDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  if (daysOut <= warningMs) return 'expiring_soon';

  return 'ok';
}

/**
 * The verdict used everywhere in the form. Expiration is a property of the
 * item currently aboard, not an answer the user has to make, so an expired
 * item is effectively failed even when its persisted answer is absent (or
 * stale). Keeping that derivation out of state also lets a corrected lot make
 * the original answer visible again immediately.
 *
 * "Not on truck" does not answer a required item (EC2-23): the server refuses
 * it, so a draft holding one, from before the item was made required, leaves
 * the item to be answered again.
 */
function getEffectiveStatus(item: CheckTemplateItem, result: ItemResult | undefined, today: string): CheckItemStatus {
  if (getExpirationStatus(item, today) === 'expired') return 'fail';
  const status = result?.status ?? 'not_checked';
  if (status === 'pass' && needsUnitDate(item, result)) return 'not_checked';
  return item.isRequired && status === 'not_applicable' ? 'not_checked' : status;
}

/**
 * A Date line with no date to check, until the crew gives the one on the unit.
 * The server refuses a pass on it: nothing would say the unit is in date.
 */
function needsUnitDate(item: CheckTemplateItem, result: ItemResult | undefined): boolean {
  return canRecordReplacementDate(item) && !item.expirationDate && !result?.expirationFound;
}

/**
 * Whether this item's failure has to be explained in its note before submit.
 *
 * A failure the record already explains needs no note: a count or reading
 * below its minimum carries the number, and an expired unit carries its date.
 * What does not explain itself is a crew member's own "Fail" or "Out of
 * service" — without a note the officer's failure report says only that a
 * flashlight failed, not whether it is dead, cracked or missing a battery.
 */
function failureNeedsNote(item: CheckTemplateItem, result: ItemResult | undefined, today: string): boolean {
  const status = getEffectiveStatus(item, result, today);
  if (status !== 'fail' && status !== 'out_of_service') return false;
  if (getExpirationStatus(item, today) === 'expired') return false;
  // "Absent" is the explanation, the way a short count's number is. Out of
  // service on the same line still says nothing about what is wrong.
  if (status === 'fail' && item.checkType === 'presence') return false;
  return result?.quantityFound == null && result?.levelReading == null;
}

/**
 * Whether a one-tap answer for the whole compartment must leave this line alone.
 *
 * "Confirm Counts", "Set All to Par", "Pass All" and an intact seal all speak
 * for lines nobody has decided. A line the crew already failed, or marked not
 * on the truck or out of service, is decided, and turning it to a pass would
 * erase the finding. A short count is the exception: its verdict comes from
 * its number, so it is judged again from the number. A reading is never spoken
 * for, answered or not: passing a gauge nobody has read is what a level line
 * exists to prevent.
 */
function keepsItsOwnAnswer(item: CheckTemplateItem, result: ItemResult | undefined): boolean {
  if (item.checkType === 'level') return true;
  const status = result?.status ?? 'not_checked';
  if (status === 'not_applicable' || status === 'out_of_service') return true;
  if (status !== 'fail') return false;
  const judgedByCount =
    item.checkType === 'count' &&
    result?.quantityFound != null &&
    (targetQuantity(item) != null || passFloor(item) != null);
  return !judgedByCount;
}

/** DOM id of an item's note field, so a Fail answer can move focus into it. */
const itemNotesFieldId = (itemId: string) => `item-notes-${itemId}`;

function getCompartmentStatus(
  compartment: CheckTemplateCompartment,
  results: Record<string, ItemResult>,
  today: string
): 'complete' | 'has_failures' | 'has_out_of_service' | 'in_progress' | 'not_started' {
  const checkable = compartment.items.filter((i) => i.checkType !== 'header' && i.checkType !== 'text');
  if (checkable.length === 0) return 'complete';

  let checked = 0;
  let failed = 0;
  let outOfService = 0;
  for (const item of checkable) {
    const status = getEffectiveStatus(item, results[item.id], today);
    if (status !== 'not_checked') {
      checked++;
      if (status === 'fail') failed++;
      // Counted apart from failures: the server tallies it as a failed item
      // (the check as a whole fails), but the form paints out-of-service amber
      // rather than red, and a compartment that reported one must not read as
      // a green "Complete".
      if (status === 'out_of_service') outOfService++;
    }
  }

  if (checked === 0) return 'not_started';
  if (checked === checkable.length) {
    if (failed > 0) return 'has_failures';
    return outOfService > 0 ? 'has_out_of_service' : 'complete';
  }
  return 'in_progress';
}

const STATUS_COLORS = {
  complete: 'border-theme-alert-success-border bg-theme-alert-success-bg text-theme-alert-success-title',
  has_failures: 'border-theme-alert-danger-border bg-theme-alert-danger-bg text-theme-alert-danger-title',
  // Amber, matching the "Out of service" answer button: needs attention, but
  // distinct from a failed item.
  has_out_of_service: 'border-theme-alert-warning-border bg-theme-alert-warning-bg text-theme-alert-warning-text',
  in_progress: 'border-theme-alert-info-border bg-theme-alert-info-bg text-theme-alert-info-title',
  not_started: 'border-theme-surface-border bg-theme-surface text-theme-text-muted',
} as const;

const STATUS_LABELS: Record<string, string> = {
  complete: 'Complete',
  has_failures: 'Has Failures',
  has_out_of_service: 'Out of Service',
  in_progress: 'In Progress',
  not_started: 'Not Started',
};

const CHECK_TYPE_ICONS: Partial<Record<CheckType, React.ElementType>> = {
  level: Gauge,
  function: Wrench,
  count: Hash,
  expiry: Calendar,
  presence: PackageSearch,
  text: MessageSquare,
  header: Type,
};

// ============================================================================
// Component
// ============================================================================

/**
 * Ask again for the lines a saved seal cleared whose stock has moved since.
 *
 * A lot put aboard while the draft waited means the container was opened, and
 * filing the count the seal carried would take that lot off the truck again.
 */
function reopenRestockedLines(
  compartment: CheckTemplateCompartment,
  seals: Record<string, SealState>,
  results: Record<string, ItemResult>
): void {
  const seal = seals[compartment.id];
  if (!seal?.cleared || !seal.clearedItemIds) return;
  const moved = new Set<string>();
  for (const item of compartment.items) {
    const saved = results[item.id];
    if (!saved || !seal.clearedItemIds.includes(item.id)) continue;
    const aboard = item.checkType === 'count' ? item.quantityOnTruck : null;
    if (!item.hasExpiration && (aboard == null || aboard === saved.quantityFound)) continue;
    moved.add(item.id);
    results[item.id] = { ...saved, status: 'not_checked', ...(aboard != null ? { quantityFound: aboard } : {}) };
  }
  if (moved.size === 0) return;
  seals[compartment.id] = { ...seal, clearedItemIds: seal.clearedItemIds.filter((id) => !moved.has(id)) };
}

const EquipmentCheckForm: React.FC<EquipmentCheckFormProps> = ({
  shiftId,
  template,
  apparatusId,
  onComplete,
  onBack,
  previewMode,
  existingCheckId,
  shiftContext,
  experience = 'accordion',
}) => {
  const checkedApparatusId = template.apparatusId || apparatusId || undefined;
  // The form replaces the page it was opened from, so nothing kept focus and a
  // keyboard user was left at <body>. The heading takes it once, on first
  // render, which also announces which check has started.
  const headingFocused = useRef(false);
  // One submission key per attempt, kept across retries of the same payload
  // until the server has the check (or the offline queue holds it). A retry
  // after a timeout whose request the server had already filed then matches
  // the replay guard (EC2-17) instead of filing a second check. A changed
  // payload gets a new key: the guard answers a repeated key with the check
  // it stored, so reusing one would silently drop the crew's edits. The key
  // is also written into the draft before the request leaves, so a submit
  // whose answer was lost and is retried from a reopened check still matches.
  const submissionKeyRef = useRef<SubmissionKey | null>(null);
  const focusHeadingOnce = useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading || headingFocused.current) return;
    headingFocused.current = true;
    heading.focus();
  }, []);
  const { confirm } = useConfirm();
  const { checkPermission, user } = useAuthStore();
  // Mirrors the endpoint, which admits check submitters: replacing expired
  // stock is the crew's job at the compartment, and every value the swap
  // stores comes from the inventory lot rather than from here, so a submitter
  // can move real stock without being able to invent a lot number or a date.
  const canSwapStock =
    checkPermission('inventory.check_submit') ||
    checkPermission('inventory.check_manage') ||
    checkPermission('inventory.manage');
  // The half of the endpoint's rule a submitter does not clear. `swap_item_lot`
  // sets enforce_submitter_limits for anyone below manage: with a disposition
  // it allows up to the expired units aboard, without one only up to the
  // position's count shortfall. So a submitter can replace expired stock but
  // cannot top up a position that is not counted.
  const canManageStock = checkPermission('inventory.check_manage') || checkPermission('inventory.manage');
  const tz = useTimezone();
  // Calendar day in the org's timezone — the reference every expiry check in
  // this form compares against, so the badge, the auto-fail and the server all
  // agree on what "expired" means.
  const today = useMemo(() => getTodayLocalDate(tz), [tz]);
  const todayDate = useMemo(() => new Date(`${today}T00:00:00`), [today]);
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  // Lot swaps performed during this check: override the deployed item's lot /
  // expiration so the badge reflects the fresher unit that was swapped in.
  const [swapOverrides, setSwapOverrides] = useState<
    Record<string, { lotNumber?: string; expirationDate?: string; lotsAboard?: DeployedLot[] }>
  >({});
  const [swapTarget, setSwapTarget] = useState<CheckTemplateItem | null>(null);
  // What the crew reports became of the expired unit they are taking off.
  // Required before a replacement can be sent, because the three outcomes —
  // destroyed, handed back to the pharmacy, pulled for a later exchange —
  // differ by department and only the crew at the truck knows which happened.
  const [disposition, setDisposition] = useState<ExpiredStockDisposition | null>(null);

  // Takes the fixed mobile bottom bar off this overlay while it is open.
  useOverlaySurface(Boolean(swapTarget));
  // And off the check itself. A check is a task with its own way out (the back
  // arrow, which asks before leaving), and the app's navigation under the
  // Submit bar only competed with it for the bottom of a phone screen — a tap
  // on Events mid-walk left the check with no confirmation at all.
  useOverlaySurface(!previewMode);
  const [swapLots, setSwapLots] = useState<InventoryLot[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [collapsedCompartments, setCollapsedCompartments] = useState<Set<string>>(new Set());
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [overallNotes, setOverallNotes] = useState('');
  const [lastCheckData, setLastCheckData] = useState<Record<string, LastCheckItemResult> | null>(null);
  // Tamper seals, keyed by compartment id. A sealed bag whose tag still matches
  // the last count has not been opened, so its contents cannot have changed.
  const [seals, setSeals] = useState<Record<string, SealState>>({});
  const [lastSeals, setLastSeals] = useState<Record<string, LastSealRecord>>({});
  const [revisionNotice, setRevisionNotice] = useState<DraftRevisionNotice | null>(null);
  const photoInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const isOnline = useOnlineStatus();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const syncingRef = useRef(false);
  const [submissionOutcome, setSubmissionOutcome] = useState<
    | { status: 'complete'; photoCount: number }
    | { status: 'evidence_pending'; photoCount: number; totalPhotoCount: number; queueId: string }
    | { status: 'evidence_failed'; message: string }
    | { status: 'failed'; message: string }
    | null
  >(null);

  // --------------------------------------------------------------------------
  // Resolve sub-compartments: merge children inline under their parent
  // --------------------------------------------------------------------------

  // Flatten the compartment tree to any depth. Each top-level compartment
  // becomes one card; every nested container (a "pack" inside a "bag" inside a
  // "compartment") is merged in below its parent as a synthetic sub-heading
  // that shows its type + name, indented by depth. `storagePathByItemId`
  // records each item's full location path so submitted results and reports
  // reflect exactly where the item lives, not just its top-level compartment.
  const { compartments, storagePathByItemId } = useMemo(
    () => flattenCompartmentTree(template.compartments),
    [template.compartments]
  );

  // --------------------------------------------------------------------------
  // Offline queue sync — drain pending checks when connectivity returns
  // --------------------------------------------------------------------------

  const syncPendingChecks = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncStatus('syncing');

    try {
      // Under the lock the service worker's background sync takes, so the two
      // never upload the same photos at once.
      await withOfflineDrainLock(async () => {
        // The signed-in member's own checks only: another member's, or one queued
        // before owners were recorded, must not go out under this session
        // (FE3-34-5).
        const pending = await listOwnPendingChecks();
        let failed = 0;
        let discarded = 0;

        for (const entry of pending) {
          // Asked again per entry: a sign-out and someone else's sign-in can
          // land while an earlier entry's photos are still uploading, and this
          // request would go out with their cookies.
          if (!isOwnedByCurrentMember(entry)) continue;
          const outcome = await flushEquipmentCheck(entry, {
            submitCheck: (shiftId, payload) => equipmentCheckService.submitEquipmentCheck(shiftId, payload),
            uploadPhotos: (checkId, checkItemId, photos) =>
              equipmentCheckService.uploadCheckItemPhotos(
                checkId,
                checkItemId,
                photos.map((p) => new File([p.blob], p.fileName, { type: p.blob.type }))
              ),
            markCheckSubmitted: (id, checkId, itemIds) => markCheckSubmitted(id, checkId, itemIds),
            markPhotosUploaded: (id, templateItemId) => markPhotosUploaded(id, templateItemId),
            markRetry: (id) => markRetry(id),
            dequeueCheck: (id) => dequeueCheck(id),
            isRefusal: isNonRetryableHttpError,
          });
          if (outcome.kind === 'sent') {
            setSubmissionOutcome((current) =>
              current?.status === 'evidence_pending' && current.queueId === entry.id
                ? { status: 'complete', photoCount: current.totalPhotoCount }
                : current
            );
          } else if (outcome.kind === 'discarded') {
            setSubmissionOutcome((current) =>
              current?.status === 'evidence_pending' && current.queueId === entry.id
                ? { status: 'evidence_failed', message: 'The retained evidence was rejected and has been discarded.' }
                : current
            );
            discarded++;
          } else {
            failed++;
          }
        }

        const remaining = await getPendingCount();
        setPendingQueueCount(remaining);
        setSyncStatus(failed > 0 || discarded > 0 ? 'error' : 'idle');

        if (pending.length > 0 && failed === 0 && discarded === 0) {
          toast.success(`Synced ${pending.length} queued check${pending.length === 1 ? '' : 's'}`);
        } else if (failed > 0) {
          toast.error(`${failed} check${failed === 1 ? '' : 's'} failed to sync and will be tried again`);
        }
        if (discarded > 0) {
          toast.error(
            `${discarded} queued check${discarded === 1 ? ' was' : 's were'} rejected repeatedly and ${discarded === 1 ? 'has' : 'have'} been discarded`
          );
        }
      });
    } catch {
      setSyncStatus('error');
    } finally {
      syncingRef.current = false;
    }
  }, []);

  // An online 5xx does not produce an `online` event, so schedule another
  // attempt while this form is displaying retained evidence.
  useEffect(() => {
    if (submissionOutcome?.status !== 'evidence_pending' || !isOnline) return;
    const retry = window.setTimeout(() => void syncPendingChecks(), 30_000);
    return () => window.clearTimeout(retry);
  }, [isOnline, submissionOutcome, syncPendingChecks]);

  // Auto-sync when coming online
  useEffect(() => {
    if (isOnline && !previewMode) {
      void syncPendingChecks();
    }
  }, [isOnline, previewMode, syncPendingChecks]);

  // The service worker's background sync can send this device's queued checks
  // while the form is open (sw/backgroundSync.ts). Follow it the way the
  // form's own drain does: settle retained evidence it sent or discarded, and
  // refresh the count.
  useEffect(() => {
    if (previewMode) return;
    const container = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!container) return;
    let active = true;
    const onMessage = (event: MessageEvent) => {
      if (!isBackgroundSyncSummary(event.data)) return;
      const sent = event.data.equipmentChecksSynced ?? [];
      const discarded = event.data.equipmentChecksDiscarded ?? [];
      if (sent.length === 0 && discarded.length === 0) return;
      setSubmissionOutcome((current) => {
        if (current?.status !== 'evidence_pending') return current;
        if (sent.includes(current.queueId)) return { status: 'complete', photoCount: current.totalPhotoCount };
        if (discarded.includes(current.queueId)) {
          return { status: 'evidence_failed', message: 'The retained evidence was rejected and has been discarded.' };
        }
        return current;
      });
      void getPendingCount()
        .then((count) => {
          if (active) setPendingQueueCount(count);
        })
        .catch(() => {});
    };
    container.addEventListener('message', onMessage);
    return () => {
      active = false;
      container.removeEventListener('message', onMessage);
    };
  }, [previewMode]);

  // Load pending count on mount
  useEffect(() => {
    if (previewMode) return;
    // Cancelled like every other async effect in this file. This one was
    // missed: `.then(setPendingQueueCount)` passes the setter straight to the
    // promise, so it fires whenever the read settles, mount or no mount.
    let cancelled = false;
    void getPendingCount()
      .then((count) => {
        if (!cancelled) setPendingQueueCount(count);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [previewMode]);

  // --------------------------------------------------------------------------
  // Progress
  // --------------------------------------------------------------------------

  const allItems = useMemo(() => compartments.flatMap((c) => c.items), [compartments]);

  const checkableItems = useMemo(
    () => allItems.filter((item) => item.checkType !== 'header' && item.checkType !== 'text'),
    [allItems]
  );

  const totalItems = checkableItems.length;

  const shiftDateLabel = shiftContext?.shiftDate
    ? formatCalendarDate(shiftContext.shiftDate, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;
  const timingLabel =
    shiftContext?.checkTiming === 'start_of_shift'
      ? 'Start of shift'
      : shiftContext?.checkTiming === 'end_of_shift'
        ? 'End of shift'
        : null;
  const timingBadgeLabel =
    shiftContext?.checkTiming === 'start_of_shift'
      ? 'START'
      : shiftContext?.checkTiming === 'end_of_shift'
        ? 'END'
        : null;
  const checklistContextLabel = [shiftContext?.apparatusName, shiftDateLabel, timingLabel].filter(Boolean).join(', ');

  // --------------------------------------------------------------------------
  // Handlers
  // --------------------------------------------------------------------------

  const updateResult = useCallback((itemId: string, patch: Partial<ItemResult>) => {
    setResults((prev) => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        status: prev[itemId]?.status ?? 'not_checked',
        ...patch,
      },
    }));
  }, []);

  // Apply an inventory swap response immediately so the badge, auto-fail, and
  // submitted snapshot reflect the authoritative lot now on the truck without
  // waiting for a template re-fetch.
  //
  // A replacement date the crew entered is the same kind of fact on a line
  // nothing else tracks: the box aboard now carries that date, so the line
  // stops reading expired the moment it is entered rather than at the next
  // template fetch.
  const applyOverride = useCallback(
    (item: CheckTemplateItem): CheckTemplateItem => {
      const replaced = results[item.id]?.expirationFound;
      if (replaced && canRecordReplacementDate(item)) {
        const lot = results[item.id]?.lotFound;
        return { ...item, hasExpiration: true, expirationDate: replaced, ...(lot ? { lotNumber: lot } : {}) };
      }
      const o = swapOverrides[item.id];
      if (!o) return withLotAboard(item);
      return withLotAboard({
        ...item,
        ...(o?.lotNumber !== undefined ? { lotNumber: o.lotNumber } : {}),
        ...(o?.expirationDate !== undefined ? { hasExpiration: true, expirationDate: o.expirationDate } : {}),
        // The decisive one. A position's exposure is read from the lots
        // aboard, so overriding only the scalar date left a replaced item
        // reading EXPIRED off the box that had just been taken off the truck.
        ...(o?.lotsAboard !== undefined ? { lotsAboard: o.lotsAboard } : {}),
      });
    },
    [swapOverrides, results]
  );

  const effectiveCheckableItems = useMemo(() => checkableItems.map(applyOverride), [checkableItems, applyOverride]);
  const checkedItems = effectiveCheckableItems.filter(
    (item) => getEffectiveStatus(item, results[item.id], today) !== 'not_checked'
  ).length;
  const progressPercent = totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0;
  const unansweredRequiredCount = effectiveCheckableItems.filter(
    (item) => item.isRequired && getEffectiveStatus(item, results[item.id], today) === 'not_checked'
  ).length;
  const allRequiredChecked = unansweredRequiredCount === 0;
  const failuresMissingNoteCount = effectiveCheckableItems.filter(
    (item) => failureNeedsNote(item, results[item.id], today) && !results[item.id]?.notes?.trim()
  ).length;
  const readyToSubmit = allRequiredChecked && failuresMissingNoteCount === 0;

  const openSwap = useCallback(
    async (item: CheckTemplateItem) => {
      if (!item.inventoryItemId) return;
      setSwapTarget(item);
      setSwapLots([]);
      // Never carried between items: a disposition chosen for one drug must
      // not be filed against the next box the crew opens this dialog for.
      setDisposition(null);
      setSwapLoading(true);
      try {
        const lots = await inventoryService.getItemLots(item.inventoryItemId);
        // Freshest (latest expiration) first — that's the best unit to swap in.
        // Stock that expired on the shelf is left out: the server refuses it, and
        // offering it would only invite a swap that fails the item straight back.
        // A recalled lot is refused the same way.
        const inStock = lots
          .filter((l) => l.quantity > 0 && !l.recalled && !(l.expiration_date && l.expiration_date < today))
          .sort((a, b) => (b.expiration_date ?? '').localeCompare(a.expiration_date ?? ''));
        setSwapLots(inStock);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to load ready stock'));
      } finally {
        setSwapLoading(false);
      }
    },
    [today]
  );

  /**
   * The expired box this swap replaces, earliest date first.
   *
   * One per swap: a position carrying two expired lots needs two physical
   * exchanges, and pretending one restock cleared both would put an item back
   * in service off a box still in the bag.
   */
  const replacedLot = useMemo(
    () =>
      (swapTarget?.lotsAboard ?? [])
        .filter((lot) => lot.isExpired)
        .reduce<DeployedLot | undefined>(
          (soonest, lot) => (!soonest || (lot.expirationDate ?? '') < (soonest.expirationDate ?? '') ? lot : soonest),
          undefined
        ),
    [swapTarget]
  );

  /**
   * Whether this swap is a replacement at all — which is what the disposition
   * answers, not merely which row it names.
   *
   * A position whose units were never lot-tracked is expired by its own date
   * with no lot rows to point at, and it is exactly the position a crew is
   * most likely to be standing in front of. Asking only when there is a row to
   * name would leave that case topping up instead of replacing, so the expired
   * units stay aboard and the item reads EXPIRED straight after the swap.
   */
  const isReplacement = Boolean(swapTarget && getExpirationStatus(swapTarget, today) === 'expired');

  const doSwap = useCallback(
    async (lot: InventoryLot) => {
      if (!swapTarget) return;
      if (isReplacement && !disposition) return;
      setSwapping(true);
      try {
        const res = await equipmentCheckService.swapItemLot(
          swapTarget.id,
          lot.id,
          1,
          // The lot id is sent when there is one to send; the disposition on
          // its own is what tells the server this is a replacement.
          disposition ? { disposition, ...(replacedLot ? { deployedLotId: replacedLot.id } : {}) } : undefined,
          checkedApparatusId
        );
        setSwapOverrides((prev) => ({
          ...prev,
          [swapTarget.id]: {
            ...(res.lotNumber !== undefined ? { lotNumber: res.lotNumber } : {}),
            ...(res.expirationDate !== undefined ? { expirationDate: res.expirationDate } : {}),
            ...(res.lotsAboard !== undefined ? { lotsAboard: res.lotsAboard } : {}),
          },
        }));
        // The inventory swap is now authoritative. Clear the previous
        // auto-fail so the crew verifies the newly recorded stock — and clear
        // the confirmation with it. `expiryConfirmed` is what the sweep's
        // expiry row paints its green "Read" state from, so leaving it set
        // shows a unit as already read while the tally counts it unanswered:
        // the crew is invited to walk past the physical box they have just put
        // on the truck without looking at its date.
        // A top-up puts one more unit aboard, and the server's figure goes up
        // by one. A count entered before it would otherwise be filed as it
        // was and take the new unit straight back off.
        updateResult(swapTarget.id, {
          status: 'not_checked',
          expiryConfirmed: false,
        });
        if (!isReplacement) {
          setResults((prev) => {
            const entry = prev[swapTarget.id];
            if (entry?.quantityFound == null) return prev;
            return { ...prev, [swapTarget.id]: { ...entry, quantityFound: entry.quantityFound + 1 } };
          });
        }
        toast.success(isReplacement ? 'Replaced with fresh stock' : 'Swapped in fresh stock');
        setSwapTarget(null);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to swap lot'));
      } finally {
        setSwapping(false);
      }
    },
    [swapTarget, updateResult, replacedLot, disposition, isReplacement, checkedApparatusId]
  );

  const toggleNotes = useCallback((itemId: string) => {
    setExpandedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const toggleCompartmentCollapse = useCallback((compId: string) => {
    setCollapsedCompartments((prev) => {
      const next = new Set(prev);
      if (next.has(compId)) next.delete(compId);
      else next.add(compId);
      return next;
    });
  }, []);

  const handlePhotoSelect = useCallback(
    (itemId: string, fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const newFiles = Array.from(fileList).slice(0, 3);
      const currentFiles = results[itemId]?.photoFiles ?? [];
      const combined = [...currentFiles, ...newFiles].slice(0, 3);

      // Revoke old blob URLs to prevent memory leaks
      const oldUrls = results[itemId]?.photoUrls ?? [];
      for (const url of oldUrls) {
        if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      }

      // Create preview URLs for display
      const previewUrls = combined.map((f) => URL.createObjectURL(f));

      updateResult(itemId, {
        photoFiles: combined,
        photoUrls: previewUrls,
      });
    },
    [results, updateResult]
  );

  const removePhoto = useCallback(
    (itemId: string, index: number) => {
      const currentFiles = results[itemId]?.photoFiles ?? [];
      const currentUrls = results[itemId]?.photoUrls ?? [];

      // Revoke the object URL to prevent memory leaks
      const urlToRevoke = currentUrls[index];
      if (urlToRevoke?.startsWith('blob:')) {
        URL.revokeObjectURL(urlToRevoke);
      }

      const newFiles = currentFiles.filter((_, i) => i !== index);
      const newUrls = currentUrls.filter((_, i) => i !== index);

      updateResult(itemId, {
        photoFiles: newFiles.length > 0 ? newFiles : undefined,
        photoUrls: newUrls.length > 0 ? newUrls : undefined,
      });
    },
    [results, updateResult]
  );

  // --------------------------------------------------------------------------
  // Draft persistence — IndexedDB survives crashes without putting operational
  // notes in browser string storage shared by every account on the device.
  // --------------------------------------------------------------------------

  const draftIdentity = useMemo<EquipmentCheckDraftIdentity | null>(() => {
    if (!user) return null;
    return {
      organizationId: user.organization_id,
      userId: user.id,
      // Two trucks checked off one shared checklist are two drafts.
      shiftId: draftShiftId(shiftId, template.apparatusId ? undefined : apparatusId),
      templateId: template.id,
      templateRevision: String(template.contentRevision),
    };
  }, [apparatusId, shiftId, template.apparatusId, template.contentRevision, template.id, user]);
  const [draftReady, setDraftReady] = useState(false);
  // What the last draft write actually did. The sweep's save chip reports this
  // rather than connectivity: the draft goes to IndexedDB, which can be
  // pending or reject while the network is perfectly fine, and "held on this
  // phone" is exactly the claim that breaks when the write fails.
  const [draftWriteState, setDraftWriteState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const draftSaveWarningShown = useRef(false);

  const activeItemDefinitions = useMemo(
    () =>
      Object.fromEntries(
        compartments.flatMap((compartment) =>
          compartment.items.map((item) => [
            item.id,
            {
              name: item.name,
              compartmentId: compartment.id,
              checkType: item.checkType,
              requiredQuantity: item.requiredQuantity,
              expectedQuantity: item.expectedQuantity,
              criticalMinimumQuantity: item.criticalMinimumQuantity,
              minLevel: item.minLevel,
              levelUnit: item.levelUnit,
              hasExpiration: item.hasExpiration,
            } satisfies DraftItemDefinition,
          ])
        )
      ),
    [compartments]
  );
  const activeSealDefinitions = useMemo(
    () =>
      Object.fromEntries(
        compartments.map((compartment) => [
          compartment.id,
          {
            name: compartment.name,
            isSealed: Boolean(compartment.isSealed),
            clearableItemIds: compartment.items
              .filter((item) => !item.hasExpiration && SEAL_CLEARED_TYPES.has(item.checkType))
              .map((item) => item.id)
              .sort(),
          },
        ])
      ),
    [compartments]
  );

  useEffect(() => {
    if (previewMode || !draftIdentity) {
      setDraftReady(true);
      return;
    }
    let cancelled = false;
    void loadEquipmentCheckDraft<{
      results: Record<string, ItemResult>;
      overallNotes: string;
      seals?: Record<string, SealState>;
      contentRevision?: number;
      itemDefinitions?: Record<string, DraftItemDefinition>;
      sealDefinitions?: typeof activeSealDefinitions;
      submissionKey?: unknown;
    }>(draftIdentity)
      .then((draft) => {
        if (cancelled || !draft) return;
        const parsed = draft.contents;
        // Reused only if the restored answers serialize to the same payload,
        // so a key from a draft whose items changed is never sent with them.
        submissionKeyRef.current = storedSubmissionKey(parsed.submissionKey);
        const revisionsMatch = parsed.contentRevision === template.contentRevision;
        const restoredResults: Record<string, ItemResult> = {};
        const restoredSeals: Record<string, SealState> = {};
        const changed: string[] = [];
        if (revisionsMatch) {
          Object.assign(restoredResults, parsed.results);
          Object.assign(restoredSeals, parsed.seals);
        } else {
          for (const [itemId, result] of Object.entries(parsed.results ?? {})) {
            const savedDefinition = parsed.itemDefinitions?.[itemId];
            const activeDefinition = activeItemDefinitions[itemId];
            const savedSeal = savedDefinition ? parsed.seals?.[savedDefinition.compartmentId] : undefined;
            const sealWasClearing = Boolean(savedSeal?.confirmed && savedSeal.intact && savedSeal.cleared);
            const sealCompatible =
              !sealWasClearing ||
              (activeSealDefinitions[savedDefinition?.compartmentId ?? '']?.isSealed === true &&
                JSON.stringify(parsed.sealDefinitions?.[savedDefinition?.compartmentId ?? '']) ===
                  JSON.stringify(activeSealDefinitions[savedDefinition?.compartmentId ?? '']));
            if (
              savedDefinition &&
              activeDefinition &&
              JSON.stringify(savedDefinition) === JSON.stringify(activeDefinition) &&
              sealCompatible
            ) {
              restoredResults[itemId] = result;
            } else {
              const name = savedDefinition?.name ?? activeDefinition?.name ?? 'Removed checklist item';
              const reason = !activeDefinition
                ? 'removed from checklist'
                : savedDefinition?.checkType !== activeDefinition.checkType
                  ? `${CHECK_TYPE_LABELS[savedDefinition?.checkType ?? 'function']} → ${CHECK_TYPE_LABELS[activeDefinition.checkType]}`
                  : !sealCompatible
                    ? 'seal requirement changed'
                    : 'requirements changed';
              changed.push(`${name}: ${reason}`);
            }
          }
          for (const [compartmentId, seal] of Object.entries(parsed.seals ?? {})) {
            if (
              activeSealDefinitions[compartmentId]?.isSealed === true &&
              JSON.stringify(parsed.sealDefinitions?.[compartmentId]) ===
                JSON.stringify(activeSealDefinitions[compartmentId])
            ) {
              restoredSeals[compartmentId] = seal;
            }
          }
          setRevisionNotice({ restored: Object.keys(restoredResults).length, changed });
        }
        for (const compartment of compartments) {
          reopenRestockedLines(compartment, restoredSeals, restoredResults);
        }
        setResults(restoredResults);
        if (Object.keys(restoredSeals).length > 0) setSeals(restoredSeals);
        if (parsed.overallNotes) setOverallNotes(parsed.overallNotes);
        const completed = Object.values(restoredResults).filter((result) => result.status !== 'not_checked').length;
        const minutes = Math.max(0, Math.floor((Date.now() - draft.updatedAt) / 60_000));
        toast.success(
          `Draft restored — saved by you ${minutes === 0 ? 'just now' : `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`}; ${String(completed)} of ${String(totalItems)} items completed`
        );
      })
      .catch(() => {
        // Guarded like the `.finally` below it, which it was not: a draft
        // recovery that fails after the member has left the form used to
        // raise "Draft recovery is unavailable" over whatever page they had
        // moved on to, describing a form no longer on screen.
        if (!cancelled) toast.error('Draft recovery is unavailable; no prior answers were opened');
      })
      .finally(() => {
        if (!cancelled) setDraftReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeItemDefinitions,
    activeSealDefinitions,
    compartments,
    draftIdentity,
    previewMode,
    template.contentRevision,
    totalItems,
  ]);

  const buildDraftContents = useCallback(
    () => ({
      results: Object.fromEntries(
        Object.entries(results).map(([id, { photoFiles: _photoFiles, photoUrls: _photoUrls, ...result }]) => [
          id,
          result,
        ])
      ),
      overallNotes,
      seals,
      contentRevision: template.contentRevision,
      itemDefinitions: activeItemDefinitions,
      sealDefinitions: activeSealDefinitions,
      submissionKey: submissionKeyRef.current,
      apparatusId,
      apparatusName: shiftContext?.apparatusName,
    }),
    [
      activeItemDefinitions,
      activeSealDefinitions,
      apparatusId,
      overallNotes,
      results,
      seals,
      shiftContext?.apparatusName,
      template.contentRevision,
    ]
  );

  useEffect(() => {
    if (previewMode || !draftIdentity || !draftReady) return;
    if (!localStorage.getItem('has_session')) return;
    if (Object.keys(results).length === 0 && !overallNotes && Object.keys(seals).length === 0) return;
    // The same `cancelled` guard the four effects above use, and for the same
    // reason: this write outlives the render that started it. Without it the
    // settle handlers set state on an unmounted form — wasted in the browser,
    // but in jsdom the environment is already torn down by then and React's
    // own scheduler reaches for `window`, so the rejection surfaces as an
    // unhandled error attributed to whichever test file happened to be
    // running. It also stopped the toast being right: "keep this page open"
    // is not advice you can act on once the page is gone.
    let cancelled = false;
    setDraftWriteState('saving');
    void saveEquipmentCheckDraft(draftIdentity, buildDraftContents())
      .then(() => {
        if (!cancelled) setDraftWriteState('saved');
      })
      .catch(() => {
        if (cancelled) return;
        setDraftWriteState('failed');
        if (!draftSaveWarningShown.current) {
          draftSaveWarningShown.current = true;
          toast.error('Draft could not be saved on this device. You can continue, but keep this page open.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [buildDraftContents, draftIdentity, draftReady, overallNotes, previewMode, results, seals]);

  // --------------------------------------------------------------------------
  // Pre-populate from last check for this apparatus
  // --------------------------------------------------------------------------

  useEffect(() => {
    if (previewMode) return;
    let cancelled = false;
    equipmentCheckService
      .getLastCheckResults(template.id, checkedApparatusId)
      .then((data) => {
        if (cancelled) return;
        setLastCheckData(data);
        const seed: Record<string, ItemResult> = {};
        for (const comp of compartments) {
          for (const item of comp.items) {
            const prev = data[item.id];
            // The running on-truck count outranks the last check's number: it
            // carries everything used since, so a crew that pulled two at 03:00
            // opens this at 2 rather than at the 4 the last check recorded.
            const known = item.quantityOnTruck ?? prev?.quantity_found;
            if (item.checkType === 'count' && known != null) {
              // Seeded WITHOUT a status. The number is a starting point, not a
              // check — marking it pass/fail here would let a crew submit a
              // complete report having looked at nothing, and the progress
              // counter would agree with them.
              seed[item.id] = { status: 'not_checked', quantityFound: known };
            } else if (item.checkType === 'level' && prev?.level_reading != null) {
              seed[item.id] = { status: 'not_checked', levelReading: prev.level_reading };
            }
          }
        }
        if (Object.keys(seed).length > 0) {
          // The "don't overwrite what the crew already entered" decision has to
          // be made against CURRENT state, not the `results` in this closure.
          // This effect deliberately omits `results` from its deps, so that
          // binding is the mount-render `{}` forever — and the IndexedDB draft
          // restore lands in the window between this request going out and its
          // response arriving. Reading the stale binding therefore replaced a
          // just-restored truck check with the carried-count seed and, via the
          // autosave effect, wrote the wiped state back over the draft.
          setResults((current) => (Object.keys(current).length > 0 ? current : seed));
        }
      })
      .catch(() => {
        // Non-critical — form works fine without previous data
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id, checkedApparatusId, previewMode]);

  // --------------------------------------------------------------------------
  // Previous seals — what each sealed bag's tag read at the last count
  // --------------------------------------------------------------------------

  useEffect(() => {
    if (previewMode) return;
    // Nothing to ask for when the template has no sealed containers, and this
    // is every apparatus check on a truck without a drug bag.
    if (!compartments.some((comp) => comp.isSealed)) return;
    let cancelled = false;
    equipmentCheckService
      .getLastCheckSeals(template.id, checkedApparatusId)
      .then((data) => {
        if (!cancelled) setLastSeals(data);
      })
      .catch(() => {
        // Non-critical: without it the crew types the tag instead of
        // confirming it, and nothing claims a match that was never checked.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id, checkedApparatusId, previewMode]);

  // --------------------------------------------------------------------------
  // Pre-populate from existing incomplete check (resume flow)
  // --------------------------------------------------------------------------

  useEffect(() => {
    if (!existingCheckId || previewMode) return;
    let cancelled = false;
    equipmentCheckService
      .getEquipmentCheck(existingCheckId)
      .then((record) => {
        if (cancelled) return;
        const seed: Record<string, ItemResult> = {};
        const lines = new Map(allItems.map((line) => [line.id, line]));
        for (const item of record.items) {
          if (!item.templateItemId) continue;
          // A date on record came from this check or a later one, so it stands.
          const line = lines.get(item.templateItemId);
          const undated = line !== undefined && canRecordReplacementDate(line) && !line.expirationDate;
          seed[item.templateItemId] = {
            status: item.status,
            quantityFound: item.quantityFound,
            levelReading: item.levelReading,
            notes: item.notes,
            ...(undated && item.expirationFound
              ? { expirationFound: item.expirationFound, lotFound: item.lotFound || undefined }
              : {}),
          };
        }
        // A draft only exists after the last submit (a successful submit
        // deletes it), and being local it usually restores before this
        // answers. So an item the crew answered in the draft keeps that
        // answer; the server's copy fills in the rest, including any carried
        // starting count, which is not an answer (EC2-10).
        if (Object.keys(seed).length > 0) {
          setResults((current) => {
            const merged = { ...seed };
            for (const [itemId, result] of Object.entries(current)) {
              if (result.status !== 'not_checked') merged[itemId] = result;
            }
            return merged;
          });
        }
        if (record.notes) {
          const serverNotes = record.notes;
          setOverallNotes((current) => current || serverNotes);
        }
      })
      .catch(() => {
        toast.error('Failed to load existing check data');
      });
    return () => {
      cancelled = true;
    };
  }, [existingCheckId, previewMode, allItems]);

  // --------------------------------------------------------------------------
  // Unsaved changes warning
  // --------------------------------------------------------------------------

  // Work the crew actually recorded, not `checkedItems`: that counter treats an
  // expired item as checked because expiry force-fails it on sight, so merely
  // opening a form containing one armed the beforeunload prompt and warned
  // about unsaved changes nobody had made. A carried quantity is excluded for
  // the same reason — it is seeded without a status precisely because it is a
  // starting point rather than an answer, and every quantity the crew does
  // enter sets a status alongside it.
  const hasProgress = useMemo(
    () =>
      Boolean(overallNotes) ||
      Object.values(results).some((result) => result.status !== 'not_checked' || Boolean(result.notes)),
    [results, overallNotes]
  );
  // True while any quantity still shows a number nobody has confirmed this
  // pass; the banner explains those and retires itself once they are gone.
  const hasCarriedCounts = useMemo(
    () =>
      checkableItems.some(
        (item) => results[item.id]?.quantityFound != null && results[item.id]?.status === 'not_checked'
      ),
    [checkableItems, results]
  );

  useEffect(() => {
    if (previewMode || !hasProgress) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [previewMode, hasProgress]);

  // --------------------------------------------------------------------------
  // Keyboard navigation — auto-advance to next item after marking pass/fail
  // --------------------------------------------------------------------------

  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Focus and scroll moves wait for the row they aim at to render. They are
  // cancelled on unmount: one that outlives the form would move focus on
  // whatever screen the crew member opened next.
  const pendingMoves = useRef(new Set<number>());
  useEffect(() => {
    const timers = pendingMoves.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);
  const moveAfterRender = useCallback((move: () => void, delayMs: number) => {
    const timer = window.setTimeout(() => {
      pendingMoves.current.delete(timer);
      move();
    }, delayMs);
    pendingMoves.current.add(timer);
  }, []);

  const focusNextItem = useCallback(
    (currentItemId: string) => {
      for (let cIdx = 0; cIdx < compartments.length; cIdx++) {
        const comp = compartments[cIdx];
        if (!comp || comp.isHeader) continue;
        const itemIdx = comp.items.findIndex((i) => i.id === currentItemId);
        if (itemIdx === -1) continue;

        // Try next checkable item in same compartment
        for (let i = itemIdx + 1; i < comp.items.length; i++) {
          const nextItem = comp.items[i];
          if (!nextItem || nextItem.checkType === 'header' || nextItem.checkType === 'text') continue;
          const nextEl = itemRefs.current[nextItem.id];
          if (nextEl) {
            nextEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const passBtn = nextEl.querySelector<HTMLButtonElement>('[data-action="pass"]');
            passBtn?.focus();
          }
          return;
        }

        // Try first checkable item in next non-header compartment
        for (let nIdx = cIdx + 1; nIdx < compartments.length; nIdx++) {
          const nextComp = compartments[nIdx];
          if (!nextComp || nextComp.isHeader) continue;
          if (collapsedCompartments.has(nextComp.id)) {
            setCollapsedCompartments((prev) => {
              const next = new Set(prev);
              next.delete(nextComp.id);
              return next;
            });
          }
          const firstItem = nextComp.items.find((i) => i.checkType !== 'header' && i.checkType !== 'text');
          if (firstItem) {
            moveAfterRender(() => {
              const el = itemRefs.current[firstItem.id];
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                const passBtn = el.querySelector<HTMLButtonElement>('[data-action="pass"]');
                passBtn?.focus();
              }
            }, 100);
          }
          return;
        }
        return;
      }
    },
    [compartments, collapsedCompartments, moveAfterRender]
  );

  const updateResultAndAdvance = useCallback(
    (itemId: string, patch: Partial<ItemResult>) => {
      const item = compartments.flatMap((comp) => comp.items).find((candidate) => candidate.id === itemId);
      const reading = results[itemId]?.levelReading;
      // The server refuses a pass its own number contradicts, and with it the
      // whole check.
      if (
        patch.status === 'pass' &&
        item?.checkType === 'level' &&
        item.minLevel != null &&
        reading != null &&
        reading < item.minLevel
      ) {
        toast.error(`${item.name} reads below its minimum of ${item.minLevel}. Correct the reading or answer Fail.`);
        return;
      }
      updateResult(itemId, patch);
      if (patch.status === 'pass') {
        moveAfterRender(() => focusNextItem(itemId), 150);
      } else if (patch.status === 'fail' || patch.status === 'out_of_service') {
        // A failure needs its note before submit, so the crew member is taken
        // to the note field rather than past it to the next item.
        moveAfterRender(() => document.getElementById(itemNotesFieldId(itemId))?.focus(), 150);
      }
    },
    [updateResult, focusNextItem, moveAfterRender, compartments, results]
  );

  /**
   * Items in this compartment a crew still has to record something for.
   *
   * Overrides are applied before the expiry filter, not after: a position
   * whose stock was just swapped is no longer expired, and reading the raw
   * template row here left it filtered out while the compartment header
   * counted it as checkable. "Confirm Counts" and "Set all to Par" then
   * iterated a list the corrected item was missing from and appeared to do
   * nothing.
   */
  const checkableIn = useCallback(
    (compartment: CheckTemplateCompartment) =>
      compartment.items
        .map(applyOverride)
        .filter(
          (item) =>
            item.checkType !== 'header' && item.checkType !== 'text' && getExpirationStatus(item, today) !== 'expired'
        ),
    [today, applyOverride]
  );

  /**
   * Accept the carried numbers for a set of positions, without changing any.
   *
   * Shared by the Confirm Counts button and by an intact seal, because both
   * make the same claim — that what is recorded matches what is there — and a
   * second copy of this rule is a second place for it to drift. Status still
   * comes from the number, so a carried shortfall files as a failure rather
   * than quietly passing.
   */
  const acceptShownCounts = useCallback((items: CheckTemplateItem[]) => {
    setResults((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (keepsItsOwnAnswer(item, next[item.id])) continue;
        const existing = next[item.id];
        if (needsUnitDate(item, existing)) continue;
        const par = targetQuantity(item);
        const floor = passFloor(item);
        const shown = existing?.quantityFound;
        const patch: Partial<ItemResult> = { status: 'pass' };
        if (item.checkType === 'count' && (par != null || floor != null)) {
          // Nothing carried means nothing to confirm; leave it for the crew.
          if (shown == null) continue;
          // Short of par alone is a restock, not a failure.
          patch.status = floor != null && shown < floor ? 'fail' : 'pass';
        }
        next[item.id] = { status: 'not_checked', ...existing, ...patch };
      }
      return next;
    });
  }, []);

  const confirmCountsInCompartment = useCallback(
    (compartment: CheckTemplateCompartment) => {
      acceptShownCounts(checkableIn(compartment));
    },
    [acceptShownCounts, checkableIn]
  );

  /** Quantity positions this compartment would have to *raise* to reach par. */
  const shortOfPar = useCallback(
    (compartment: CheckTemplateCompartment) =>
      checkableIn(compartment).filter((item) => {
        if (item.checkType !== 'count' || keepsItsOwnAnswer(item, results[item.id])) return false;
        const required = targetQuantity(item);
        const shown = results[item.id]?.quantityFound;
        return required != null && shown != null && shown < required;
      }),
    [checkableIn, results]
  );

  /**
   * Assert the whole compartment is at its required quantities.
   *
   * This writes par over whatever is shown, which is right when a crew means
   * it and wrong when they are using it as a fast path — a carried 18 of 24
   * became a recorded 24, putting six gauze on the record that are not in the
   * bag. It now says so first, and only when it would actually raise a count;
   * a compartment already at par is still one tap.
   */
  const setCompartmentToPar = useCallback(
    async (compartment: CheckTemplateCompartment) => {
      const raising = shortOfPar(compartment);
      if (raising.length > 0) {
        const ok = await confirm({
          title: raising.length === 1 ? 'Record this at full?' : `Record ${raising.length} items at full?`,
          message: <ShortfallList items={raising} results={results} />,
          confirmLabel: raising.length === 1 ? 'Yes, it is full' : 'Yes, they are full',
          cancelLabel: 'Keep the counts',
          variant: 'warning',
        });
        if (!ok) return;
      }
      setResults((prev) => {
        const next = { ...prev };
        for (const item of checkableIn(compartment)) {
          if (keepsItsOwnAnswer(item, next[item.id])) continue;
          const existing = next[item.id];
          if (needsUnitDate(item, existing)) continue;
          const patch: Partial<ItemResult> = { status: 'pass' };
          if (item.checkType === 'count') {
            const required = targetQuantity(item);
            const floor = passFloor(item);
            if (required != null) {
              patch.quantityFound = required;
            } else if (floor != null) {
              // No par to raise it to, so the shown count is judged as it
              // stands, and with none shown the crew still has to count.
              const shown = existing?.quantityFound;
              if (shown == null) continue;
              patch.status = shown < floor ? 'fail' : 'pass';
            }
          }
          next[item.id] = { status: 'not_checked', ...existing, ...patch };
        }
        return next;
      });
    },
    // `results` is read to show each shortfall, so a stale closure here would
    // put last render's counts in front of the crew.
    [checkableIn, shortOfPar, confirm, results]
  );

  const hasQuantityItems = useCallback(
    (compartment: CheckTemplateCompartment) => compartment.items.some((item) => item.checkType === 'count'),
    []
  );

  // --------------------------------------------------------------------------
  // Tamper seals
  // --------------------------------------------------------------------------

  /** A count with a bar to meet and no earlier number to judge it by. */
  const needsFirstCount = useCallback(
    (item: CheckTemplateItem) =>
      (targetQuantity(item) != null || passFloor(item) != null) &&
      item.quantityOnTruck == null &&
      lastCheckData?.[item.id]?.quantity_found == null,
    [lastCheckData]
  );

  /**
   * Positions an intact seal can answer for.
   *
   * A closed bag's contents cannot change, so presence, function and count are
   * all settled by the seal. A date on a box inside it is not: it passes while
   * the bag sits shut, which is exactly why the crew still has to read it.
   * Readings — a cylinder's pressure — move the same way.
   *
   * Nor can it answer for a count nobody has carried forward: the seal says
   * "as last counted", and there is no last count. That row stays in view.
   */
  const sealCanClear = useCallback(
    (compartment: CheckTemplateCompartment) =>
      checkableIn(compartment).filter(
        (item) =>
          !item.hasExpiration &&
          // `level` is not among them because a pressure reading moves while
          // the bag sits shut, and an expiring item is excluded whatever its
          // type, because a seal proves unchanged, not full.
          SEAL_CLEARED_TYPES.has(item.checkType) &&
          !(item.checkType === 'count' && needsFirstCount(item))
      ),
    [checkableIn, needsFirstCount]
  );

  /** What the seal has cleared, or would if it were confirmed now. */
  const sealClearableIn = useCallback(
    (compartment: CheckTemplateCompartment) => {
      const seal = seals[compartment.id];
      const clearedIds = seal?.cleared ? seal.clearedItemIds : undefined;
      if (!clearedIds) return sealCanClear(compartment);
      // A lot swapped in since then brings a date, which no seal answers for.
      return checkableIn(compartment).filter((item) => clearedIds.includes(item.id) && !item.hasExpiration);
    },
    [checkableIn, sealCanClear, seals]
  );

  /** True while the seal is standing in for this compartment's contents count. */
  const sealIsClearing = useCallback(
    (compartment: CheckTemplateCompartment) => {
      const seal = seals[compartment.id];
      return Boolean(compartment.isSealed && seal?.confirmed && seal.intact && seal.cleared);
    },
    [seals]
  );

  /**
   * Confirm the seal, and — only when it can vouch for them — accept the
   * contents as last counted.
   *
   * What an intact seal proves is that the bag is **unchanged since the last
   * count**, not that it is full. Writing each quantity up to its required
   * figure would put stock on the record that nobody has seen: the backend
   * treats `quantity_found` as a recount and writes it straight into the
   * truck's running total, so a bag that was three gauze short at the last
   * count would come back full without anyone opening it. The carried numbers
   * are what the seal actually attests to, so those are what stand — and a
   * carried shortfall still files as a failure.
   *
   * `clearContents` is false when the tag does not match the last count. Then
   * the seal is recorded and nothing is cleared, because there is no evidence
   * the bag stayed shut.
   */
  const confirmSealIntact = useCallback(
    (compartment: CheckTemplateCompartment, sealNumber: string, clearContents: boolean) => {
      const cleared = clearContents ? sealCanClear(compartment) : [];
      setSeals((prev) => ({
        ...prev,
        [compartment.id]: {
          sealNumber,
          intact: true,
          confirmed: true,
          cleared: clearContents,
          ...(clearContents ? { clearedItemIds: cleared.map((item) => item.id) } : {}),
        },
      }));
      acceptShownCounts(cleared);
    },
    [acceptShownCounts, sealCanClear]
  );

  const reportSealBroken = useCallback((compartment: CheckTemplateCompartment, sealNumber: string) => {
    setSeals((prev) => ({
      ...prev,
      [compartment.id]: { sealNumber, intact: false, confirmed: true, cleared: false },
    }));
  }, []);

  /**
   * Count a sealed bag anyway, and un-answer what the seal answered.
   *
   * Leaving the cleared rows marked pass would file a count nobody performed —
   * the opposite of what a crew asking to count is telling us.
   */
  const countSealedAnyway = useCallback(
    (compartment: CheckTemplateCompartment) => {
      setSeals((prev) => {
        const existing = prev[compartment.id];
        if (!existing) return prev;
        return { ...prev, [compartment.id]: { ...existing, cleared: false } };
      });
      setResults((prev) => {
        const next = { ...prev };
        for (const item of sealClearableIn(compartment)) {
          const existing = next[item.id];
          if (!existing || keepsItsOwnAnswer(item, existing)) continue;
          next[item.id] = { ...existing, status: 'not_checked' };
        }
        return next;
      });
    },
    [sealClearableIn]
  );

  /** Return the seal to unanswered, and with it every row it had cleared. */
  const reopenSeal = useCallback(
    (compartment: CheckTemplateCompartment) => {
      setSeals((prev) => {
        const next = { ...prev };
        delete next[compartment.id];
        return next;
      });
      setResults((prev) => {
        const next = { ...prev };
        for (const item of sealClearableIn(compartment)) {
          const existing = next[item.id];
          if (!existing || keepsItsOwnAnswer(item, existing)) continue;
          next[item.id] = { ...existing, status: 'not_checked' };
        }
        return next;
      });
    },
    [sealClearableIn]
  );

  // --------------------------------------------------------------------------
  // The sweep — a second way to walk the same check
  // --------------------------------------------------------------------------

  const [sweepStopIndex, setSweepStopIndex] = useState(0);
  const sweepSaveState = sweepSaveStateFrom(draftWriteState, isOnline);
  // Which pocket of the current stop is open. Lives beside the stop index
  // rather than inside the body, because the primary button's label and the
  // bulk claim both depend on it and both belong to the frame.
  const [sweepPocketIndex, setSweepPocketIndex] = useState(0);
  const [sweepScreen, setSweepScreen] = useState<'walk' | 'jump' | 'flat' | 'finish'>('walk');

  /**
   * The walk, built from the raw template rather than the flattened list.
   *
   * `compartments` above has already been flattened for the accordion — pockets
   * merged into their parent's card, sealed ones promoted beside it — and the
   * sweep wants the tree that flattening was hiding. Both come from the same
   * `template.compartments`, and submission still reads the flattened one, so
   * where an item lives on the record is unaffected.
   */
  const sweepStops = useMemo(
    () =>
      toLapStops({
        // Through `applyOverride`, as the accordion's `effectiveCheckableItems`
        // is. A swap writes the fresh lot to `swapOverrides` and does not
        // re-fetch the template, so walking the raw compartments leaves the
        // row showing the date of the box the crew just took off the truck —
        // and Confirm computes `fail` from it, filing a failure against stock
        // that is in date.
        compartments: (template.compartments ?? []).map((compartment) => ({
          ...compartment,
          items: (compartment.items ?? []).map(applyOverride),
        })),
        seals,
        lastSeals,
        ...(lastCheckData ? { lastResults: lastCheckData } : {}),
      }),
    [template.compartments, applyOverride, seals, lastSeals, lastCheckData]
  );

  const sweepAnswers = useMemo(() => toAnswerMap(results), [results]);

  const handleSweepAnswer = useCallback(
    (itemId: string, patch: Partial<CheckItemAnswer>) => updateResult(itemId, toItemResult(patch)),
    [updateResult]
  );

  /**
   * Record a seal verdict, and move what it clears with it.
   *
   * Routed through the same handlers the accordion uses rather than setting
   * `seals` directly: confirming a tag accepts the carried counts it vouches
   * for, and taking that back has to un-answer them, or the check keeps a
   * count nobody performed. Both rules already live in those callbacks.
   */
  const handleSweepSeal = useCallback(
    (stopId: string, patch: Partial<SweepSealState>) => {
      const compartment = compartments.find((c) => c.id === stopId);
      if (!compartment) return;
      const tag = lastSeals[stopId]?.sealNumber ?? '';
      if (patch.status === 'intact') {
        confirmSealIntact(compartment, tag, patch.cleared !== false);
        return;
      }
      if (patch.status === 'broken') reportSealBroken(compartment, tag);
    },
    [compartments, lastSeals, confirmSealIntact, reportSealBroken]
  );

  /**
   * Accept the stop's shown numbers in one tap.
   *
   * The claim asserts what is on screen, which is the carried figure where one
   * carried and par otherwise — never par over a carried surplus, which would
   * quietly write 12 found down to a par of 10 behind a button the crew read
   * as agreement. `bulkClaim` states the quantity per item for exactly this.
   */
  const handleSweepBulkClaim = useCallback(
    (stop: LapStop) => {
      const claim = bulkClaim(stillAsked(stop, todayDate));
      if (!claim) return;
      for (const specItem of claim.items) {
        const quantity = claim.quantities[specItem.id];
        if (quantity !== undefined) {
          updateResult(specItem.id, toItemResult(countAnswer(specItem, quantity)));
        } else {
          updateResult(specItem.id, { status: 'pass' });
        }
      }
    },
    [updateResult, todayDate]
  );

  // --------------------------------------------------------------------------
  // NFC taps — a compartment tag jumps to it, an item tag answers it
  // --------------------------------------------------------------------------

  // Not in the builder's preview: nothing there is a real check, and the
  // preview must not send requests on the template author's behalf.
  const { enabled: nfcEnabled } = useInventoryNfcEnabled(!previewMode);
  const nfcSupported = useMemo(() => isNfcSupported(), []);
  const showNfcTap = nfcEnabled && nfcSupported && !previewMode && Boolean(template.id);
  const compartmentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const titleBarRef = useRef<HTMLDivElement>(null);
  // Where the title bar ends, so a location header can pin directly beneath it.
  // Measured rather than fixed: the bar is two or three lines depending on the
  // shift context it carries, and sits below the fixed mobile header only
  // under 768px. A fixed offset left the header tucked under the bar's lower
  // half, with the items showing through between them.
  const [titleBarBottom, setTitleBarBottom] = useState(0);
  useEffect(() => {
    const bar = titleBarRef.current;
    if (!bar) return;
    const measure = () => {
      const top = Number.parseFloat(window.getComputedStyle(bar).top);
      setTitleBarBottom(bar.getBoundingClientRect().height + (Number.isFinite(top) ? top : 0));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /** The first answerable item in a compartment or anything stored inside it. */
  const firstItemUnder = useCallback(
    (compartmentId: string): CheckTemplateItem | undefined => {
      const raw = template.compartments ?? [];
      const queue = [compartmentId];
      const seen = new Set<string>();
      while (queue.length > 0) {
        const id = queue.shift() ?? '';
        if (seen.has(id)) continue;
        seen.add(id);
        const compartment = raw.find((c) => c.id === id);
        const item = (compartment?.items ?? [])
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .find((i) => i.checkType !== 'header' && i.checkType !== 'text');
        if (item) return item;
        raw
          .filter((c) => c.parentCompartmentId === id)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .forEach((c) => queue.push(c.id));
      }
      return undefined;
    },
    [template.compartments]
  );

  /** Scroll the accordion to a compartment card, or to one item inside a card. */
  const revealInAccordion = useCallback(
    (cardId: string | undefined, itemId: string | undefined) => {
      if (cardId && collapsedCompartments.has(cardId)) {
        setCollapsedCompartments((prev) => {
          const next = new Set(prev);
          next.delete(cardId);
          return next;
        });
      }
      // After the expand has rendered, as focusNextItem does.
      moveAfterRender(() => {
        const el = (itemId ? itemRefs.current[itemId] : null) ?? (cardId ? compartmentRefs.current[cardId] : null);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    },
    [collapsedCompartments, moveAfterRender]
  );

  /**
   * Where a compartment or item sits in the sweep: the stop, and the pocket
   * within it. Pockets deeper than one level are shown inside their pocket.
   */
  const locateInSweep = useCallback(
    (match: (stop: LapStop) => boolean): { stop: number; pocket: number } | null => {
      const within = (stop: LapStop): boolean => match(stop) || (stop.children ?? []).some(within);
      for (let i = 0; i < sweepStops.length; i++) {
        const stop = sweepStops[i];
        if (!stop) continue;
        if (match(stop)) return { stop: i, pocket: 0 };
        const pocket = (stop.children ?? []).findIndex(within);
        if (pocket !== -1) return { stop: i, pocket };
      }
      return null;
    },
    [sweepStops]
  );

  const goToInSweep = useCallback((where: { stop: number; pocket: number }) => {
    setSweepStopIndex(where.stop);
    setSweepPocketIndex(where.pocket);
    setSweepScreen('walk');
  }, []);

  /**
   * Act on a tap. An item tap answers only pass/fail rows nobody has answered
   * yet: a tag proves the tool is on the truck, which is what those rows ask,
   * but it cannot count stock, read a gauge or confirm a date — those rows are
   * brought on screen for the crew to finish — and it never overwrites an
   * answer, a failure least of all.
   */
  const handleNfcTap = useCallback(
    (tap: InventoryNfcResolveCheckResponse): string => {
      if (tap.kind === 'compartment' && tap.compartment_id) {
        const compartmentId = tap.compartment_id;
        const name = tap.compartment_name ?? 'Compartment';
        if (experience === 'sweep') {
          const where = locateInSweep((stop) => stop.id === compartmentId);
          if (!where) return `${name} has nothing to check on this list.`;
          goToInSweep(where);
          return `${name}.`;
        }
        const card = compartments.find((c) => c.id === compartmentId);
        const item = card ? undefined : firstItemUnder(compartmentId);
        const cardId = card?.id ?? compartments.find((c) => c.items.some((i) => i.id === item?.id))?.id;
        if (!cardId) return `${name} has nothing to check on this list.`;
        revealInAccordion(cardId, item?.id);
        return `${name}.`;
      }

      const name = tap.item_name ?? 'Item';
      const byId = new Map(effectiveCheckableItems.map((item) => [item.id, item]));
      const onList = tap.template_item_ids.filter((id) => byId.has(id));
      let marked = 0;
      for (const id of onList) {
        const item = byId.get(id);
        if (!item || normalizeCheckType(item.checkType) !== 'function') continue;
        if ((results[id]?.status ?? 'not_checked') !== 'not_checked') continue;
        updateResult(id, { status: 'pass' });
        marked += 1;
      }
      const first = onList[0];
      if (first) {
        if (experience === 'sweep') {
          const where = locateInSweep((stop) => stop.items.some((i) => i.id === first));
          if (where) goToInSweep(where);
        } else {
          revealInAccordion(compartments.find((c) => c.items.some((i) => i.id === first))?.id, first);
        }
      }
      if (marked > 0) return `${name}: marked present.`;
      if (onList.some((id) => normalizeCheckType(byId.get(id)?.checkType) !== 'function')) {
        return `${name} found. Finish its check on screen.`;
      }
      return `${name} is already answered.`;
    },
    [
      experience,
      locateInSweep,
      goToInSweep,
      compartments,
      firstItemUnder,
      revealInAccordion,
      effectiveCheckableItems,
      results,
      updateResult,
    ]
  );

  const nfcTap = showNfcTap ? <CheckNfcTap templateId={template.id} onResolved={handleNfcTap} /> : null;

  // --------------------------------------------------------------------------
  // Submit
  // --------------------------------------------------------------------------

  /** Build the item snapshots and their pending uploads from the same rows. */
  const buildSubmissionItems = useCallback((): {
    items: CheckItemResultSubmit[];
    itemsWithPhotos: { itemId: string; files: File[] }[];
  } => {
    const items: CheckItemResultSubmit[] = [];
    const itemsWithPhotos: { itemId: string; files: File[] }[] = [];

    for (const compartment of compartments) {
      for (const rawItem of compartment.items) {
        if (rawItem.checkType === 'header' || rawItem.checkType === 'text') continue;

        // Reflect any in-check lot swap so the recorded snapshot carries the
        // fresh unit's lot/expiration rather than the pre-swap values.
        const item = applyOverride(rawItem);
        const result = results[item.id];
        if (result?.photoFiles && result.photoFiles.length > 0) {
          itemsWithPhotos.push({ itemId: item.id, files: result.photoFiles });
        }

        const status = getEffectiveStatus(item, result, today);
        // An unchecked item may still hold the number the form seeded into it
        // (the truck's running total or the last count). The server takes any
        // quantity_found as a recount and resets the truck to it, so a number
        // nobody took is not sent (EC2-9).
        const observed = status !== 'not_checked';
        items.push({
          template_item_id: item.id,
          compartment_name: storagePathByItemId.get(item.id) ?? compartment.name,
          item_name: item.name,
          check_type: item.checkType,
          status,
          quantity_found: observed ? result?.quantityFound : undefined,
          // Advisory: the server snapshots both quantities off the template.
          required_quantity: item.requiredQuantity ?? undefined,
          critical_minimum_quantity: item.criticalMinimumQuantity ?? undefined,
          level_reading: observed ? result?.levelReading : undefined,
          level_unit: item.levelUnit || undefined,
          serial_number: item.serialNumber || undefined,
          lot_number: item.lotNumber || undefined,
          is_expired: getExpirationStatus(item, today) === 'expired',
          expiration_date: item.expirationDate || undefined,
          // The server re-checks the line is untracked and the date not past,
          // refusing a past one. A draft resumed the day after its date can
          // hold one, and then the line already reads expired here, so it is
          // left off rather than refusing the whole check.
          ...(result?.expirationFound && result.expirationFound >= today && canRecordReplacementDate(rawItem)
            ? { expiration_found: result.expirationFound, lot_found: result.lotFound || undefined }
            : {}),
          notes: result?.notes || undefined,
        });
      }
    }

    return { items, itemsWithPhotos };
  }, [applyOverride, compartments, results, storagePathByItemId, today]);

  /**
   * Snapshot every seal the crew answered.
   *
   * A broken seal is submitted too, and matters more: it is what says the
   * contents below it were counted by hand rather than vouched for. Without
   * the row, a hand-counted bag and a seal-cleared one look identical on the
   * record.
   */
  const buildSubmissionSeals = useCallback((): CheckSealSubmit[] => {
    const submitted: CheckSealSubmit[] = [];
    for (const compartment of compartments) {
      if (!compartment.isSealed) continue;
      const seal = seals[compartment.id];
      if (!seal?.confirmed) continue;
      submitted.push({
        template_compartment_id: compartment.id,
        compartment_name: compartment.name,
        seal_number: seal.sealNumber || undefined,
        intact: seal.intact,
        cleared_item_count: seal.cleared ? sealClearableIn(compartment).length : 0,
      });
    }
    return submitted;
  }, [compartments, sealClearableIn, seals]);

  const handleSubmit = async () => {
    // Submit is greyed out for this on the list; the guided sweep's own finish
    // screen calls straight in here.
    if (!allRequiredChecked) {
      toast.error(
        `${unansweredRequiredCount} required item${unansweredRequiredCount === 1 ? '' : 's'} still to answer before you can submit.`
      );
      return;
    }
    if (failuresMissingNoteCount > 0) {
      toast.error("Add a note to each failed item saying what's wrong.");
      return;
    }
    if (checkedItems < totalItems) {
      const uncheckedCount = totalItems - checkedItems;
      const confirmed = await confirm({
        title: 'Submit an incomplete check?',
        message: `${String(uncheckedCount)} of ${String(totalItems)} item${uncheckedCount === 1 ? '' : 's'} ${uncheckedCount === 1 ? 'has' : 'have'} not been checked. The report will be filed as incomplete.`,
        confirmLabel: 'Submit anyway',
        cancelLabel: 'Go back',
        variant: 'warning',
      });
      if (!confirmed) return;
    }

    setSubmissionOutcome(null);
    setSubmitting(true);
    const { items, itemsWithPhotos } = buildSubmissionItems();
    // Named apart from the `seals` state it is built from: shadowing it here
    // would put the wire shape and the UI state under one name in one scope.
    const submittedSeals = buildSubmissionSeals();
    const answers = {
      template_id: template.id,
      content_revision: template.contentRevision,
      check_timing: template.checkTiming,
      items,
      seals: submittedSeals,
      notes: overallNotes || undefined,
    };
    const signature = JSON.stringify(answers);
    const priorKey = submissionKeyRef.current;
    const keyMinted = priorKey?.payload !== signature;
    const submissionKey = priorKey && !keyMinted ? priorKey : { key: crypto.randomUUID(), payload: signature };
    submissionKeyRef.current = submissionKey;
    const basePayload = { ...answers, client_submission_id: submissionKey.key };
    // A new key is written into the draft alongside the request: if the server
    // files the check and the answer is lost, the check reopened from this
    // draft must retry under the same key. Started with the request rather
    // than awaited ahead of it, so a slow device store never delays the
    // submit; awaited once the request settles, so no draft delete below can
    // run before it and leave the draft re-created behind it. A failed write
    // does not fail the check and shows on the same save chip the autosave
    // reports through.
    let keyPersisted: Promise<void> = Promise.resolve();
    const persistSubmissionKey = async () => {
      if (!keyMinted || !draftIdentity || previewMode || !localStorage.getItem('has_session')) return;
      try {
        await saveEquipmentCheckDraft(draftIdentity, buildDraftContents());
      } catch {
        setDraftWriteState('failed');
      }
    };

    try {
      // Offline: queue for later sync (shift-based only; standalone requires connectivity)
      if (!navigator.onLine && shiftId) {
        const payload: ShiftEquipmentCheckCreate = basePayload;
        await enqueueCheck(shiftId, payload, itemsWithPhotos);
        submissionKeyRef.current = null;
        const count = await getPendingCount();
        setPendingQueueCount(count);
        if (draftIdentity) await deleteEquipmentCheckDraft(draftIdentity);
        toast.success('Check saved offline — will sync when connected');
        onComplete?.();
        return;
      }

      if (!navigator.onLine && !shiftId) {
        toast.error('Standalone checks require an internet connection');
        setSubmitting(false);
        return;
      }

      let checkResult;
      keyPersisted = persistSubmissionKey();
      if (shiftId) {
        const payload: ShiftEquipmentCheckCreate = basePayload;
        checkResult = await equipmentCheckService.submitEquipmentCheck(shiftId, payload);
      } else {
        const payload: StandaloneEquipmentCheckCreate = {
          ...basePayload,
          apparatus_id: checkedApparatusId,
        };
        checkResult = await equipmentCheckService.submitStandaloneCheck(payload);
      }
      await keyPersisted;
      // The check exists now; anything after this is evidence, not the check.
      submissionKeyRef.current = null;

      const submittedItemIds = Object.fromEntries(
        (checkResult.items ?? [])
          .filter((item) => item.templateItemId)
          .map((item) => [item.templateItemId as string, item.id])
      );
      const totalPhotoCount = itemsWithPhotos.reduce((count, item) => count + item.files.length, 0);

      // Queuing the photos below asks for a background sync, and the worker
      // would upload them alongside these uploads but for the drain lock it
      // takes. Held until every group is uploaded or the remainder is queued
      // and the screen says so, so a worker that then sends it finds the
      // outcome it has to update already showing.
      const evidenceSent = await withOfflineDrainLock(async () => {
        let photoQueueId: string | null = null;

        // Keep the device's durable copy until every append-only photo upload is
        // checkpointed. Once the check ID is stored this entry can only retry
        // evidence; it must never create the already-accepted check again.
        if (itemsWithPhotos.length > 0) {
          // A standalone entry never reaches the check-submission branch in the
          // drain because the accepted ID is checkpointed immediately below.
          try {
            photoQueueId = await enqueueCheck(shiftId ?? '', basePayload, itemsWithPhotos);
            await markCheckSubmitted(photoQueueId, checkResult.id, submittedItemIds);
          } catch {
            // The check already exists. Continue the direct uploads, but never
            // describe a later failure as a failed check submission or invite a
            // second check submission when IndexedDB cannot retain the files.
            photoQueueId = null;
          }
        }

        let outstandingPhotoCount = totalPhotoCount;
        try {
          for (const { itemId, files } of itemsWithPhotos) {
            const checkItemId = submittedItemIds[itemId];
            if (!checkItemId) {
              throw new Error(`Submitted check item not found for template item ${itemId}`);
            }
            await equipmentCheckService.uploadCheckItemPhotos(checkResult.id, checkItemId, files);
            outstandingPhotoCount -= files.length;
            if (photoQueueId) await markPhotosUploaded(photoQueueId, itemId);
          }
        } catch {
          if (!photoQueueId) {
            setSubmissionOutcome({
              status: 'evidence_failed',
              message: 'Photo upload failed and this device could not retain the evidence for retry.',
            });
            toast.error('Equipment check submitted, but evidence could not be retained');
            return false;
          }
          const count = await getPendingCount();
          setPendingQueueCount(count);
          setSubmissionOutcome({
            status: 'evidence_pending',
            photoCount: outstandingPhotoCount,
            totalPhotoCount,
            queueId: photoQueueId,
          });
          if (draftIdentity) await deleteEquipmentCheckDraft(draftIdentity);
          toast.error('Equipment check submitted, but evidence was saved for retry');
          return false;
        }

        if (photoQueueId) await dequeueCheck(photoQueueId);
        return true;
      });
      if (!evidenceSent) return;

      if (draftIdentity) await deleteEquipmentCheckDraft(draftIdentity);
      setSubmissionOutcome({ status: 'complete', photoCount: totalPhotoCount });

      toast.success('Equipment check submitted');
      onComplete?.();
    } catch (err: unknown) {
      await keyPersisted;
      // Only a transport failure may fall back to the offline queue. A server
      // that answered has *rejected* this check — a validation error, a lost
      // permission, a shift already checked — and the queue would re-send the
      // identical body on every reconnect, failing every time, while the member
      // was told it was safely queued and the draft was deleted underneath
      // them. Surface the rejection and keep the draft so it can be corrected.
      if (!isNetworkError(err)) {
        const message = getErrorMessage(err, 'Failed to submit equipment check');
        setSubmissionOutcome({ status: 'failed', message });
        toast.error(message);
        return;
      }
      try {
        if (shiftId) {
          await enqueueCheck(shiftId, basePayload, itemsWithPhotos);
          submissionKeyRef.current = null;
        } else {
          setSubmissionOutcome({ status: 'failed', message: 'Could not submit the check. Try again.' });
          toast.error('Could not submit the check. Try again.');
          setSubmitting(false);
          return;
        }
        const count = await getPendingCount();
        setPendingQueueCount(count);
        if (draftIdentity) await deleteEquipmentCheckDraft(draftIdentity);
        toast.success('Connection lost — check queued for sync');
        onComplete?.();
      } catch {
        setSubmissionOutcome({ status: 'failed', message: 'Failed to submit equipment check' });
        toast.error('Failed to submit equipment check');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // --------------------------------------------------------------------------
  // Render: Expiration Badge
  // --------------------------------------------------------------------------

  const renderExpirationBadge = (item: CheckTemplateItem) => {
    const status = getExpirationStatus(item, today);
    if (!status) return null;

    if (status === 'expired') {
      return (
        <span className="bg-theme-alert-danger-bg text-theme-alert-danger-title inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
          <AlertTriangle className="h-3 w-3" />
          EXPIRED
        </span>
      );
    }

    if (status === 'expiring_soon') {
      return (
        <span className="bg-theme-alert-warning-bg text-theme-alert-warning-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
          <Clock className="h-3 w-3" />
          Expiring
        </span>
      );
    }

    return null;
  };

  // --------------------------------------------------------------------------
  // Render: Check Input per Type
  // --------------------------------------------------------------------------

  /** `trailing` sits at the end of the answer row — the item's note toggle. */
  const renderCheckInput = (item: CheckTemplateItem, trailing?: React.ReactNode) => {
    const result = results[item.id];
    const expirationStatus = getExpirationStatus(item, today);
    const isExpired = expirationStatus === 'expired';

    const effectiveStatus = getEffectiveStatus(item, result, today);

    /**
     * A normal check starts with the quick Pass/Fail decision. Once the crew
     * finds a problem, these choices let them classify that finding accurately
     * without crowding every passing item with exceptional actions. "Not on
     * truck" counts as answered but not failed; "Out of service" is a failure.
     *
     * It is not offered for an expired item: the department's own record says
     * the unit aboard is out of date, and that verdict is the server's to make
     * (see `_compute_check_status`), not something an answer here can retire.
     * Nor for a required item, which has to be passed or failed: one that is
     * missing is a failure.
     */
    const showFailureOptions =
      effectiveStatus === 'fail' || effectiveStatus === 'not_applicable' || effectiveStatus === 'out_of_service';

    const notApplicableButton =
      isExpired || item.isRequired || !showFailureOptions ? null : (
        <button
          type="button"
          data-action="not_applicable"
          aria-pressed={effectiveStatus === 'not_applicable'}
          onClick={() => updateResultAndAdvance(item.id, { status: 'not_applicable' })}
          className={`flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-3 text-sm font-medium transition-colors ${
            effectiveStatus === 'not_applicable'
              ? 'bg-theme-text-muted text-white dark:text-slate-950'
              : 'border-theme-surface-border text-theme-text-muted hover:border-theme-text-muted hover:text-theme-text-secondary border'
          }`}
          title="Not on the truck, or does not apply to this apparatus"
        >
          <MinusCircle className="h-4 w-4" aria-hidden="true" />
          Not on truck
        </button>
      );

    // Counts as answered but also as a failure: the item was looked at and
    // found unusable. Withheld for an expired item for the same reason as
    // "Not on truck" — the server force-fails those on its own record.
    const outOfServiceButton =
      isExpired || !showFailureOptions ? null : (
        <button
          type="button"
          data-action="out_of_service"
          aria-pressed={effectiveStatus === 'out_of_service'}
          onClick={() => updateResultAndAdvance(item.id, { status: 'out_of_service' })}
          className={`flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-3 text-sm font-medium transition-colors ${
            effectiveStatus === 'out_of_service'
              ? 'bg-amber-800 text-white'
              : 'border-theme-surface-border text-theme-text-muted border hover:border-amber-800 hover:text-amber-800'
          }`}
          title="On the truck but unusable — counts as a failed item"
        >
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Out of service
        </button>
      );

    // Every item carries the same four labels, so the group names the item and
    // aria-pressed says which answer is held — the colour alone did both.
    const cannotPass = isExpired || needsUnitDate(item, result);
    const passFailButtons = (
      <div className="flex items-stretch gap-2">
        <div className="grid flex-1 grid-cols-2 gap-2" role="group" aria-label={item.name}>
          <button
            type="button"
            data-action="pass"
            aria-pressed={effectiveStatus === 'pass'}
            onClick={() => updateResultAndAdvance(item.id, { status: 'pass' })}
            disabled={cannotPass}
            title={cannotPass && !isExpired ? 'Add the date on the unit first' : undefined}
            className={`flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-3 text-sm font-medium transition-colors ${
              effectiveStatus === 'pass'
                ? 'bg-green-800 text-white'
                : 'border-theme-surface-border text-theme-text-muted border hover:border-green-800 hover:text-green-800'
            } ${cannotPass ? 'cursor-not-allowed opacity-50' : ''}`}
          >
            <CheckCircle className="h-4 w-4" />
            Pass
          </button>
          <button
            type="button"
            data-action="fail"
            aria-pressed={effectiveStatus === 'fail'}
            onClick={() => updateResultAndAdvance(item.id, { status: 'fail' })}
            className={`flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-3 text-sm font-medium transition-colors ${
              effectiveStatus === 'fail'
                ? 'bg-red-800 text-white'
                : 'border-theme-surface-border text-theme-text-muted border hover:border-red-800 hover:text-red-800'
            }`}
          >
            <XCircle className="h-4 w-4" />
            Fail
          </button>
          {notApplicableButton}
          {outOfServiceButton}
        </div>
        {trailing}
      </div>
    );

    switch (item.checkType) {
      case 'function':
        return passFailButtons;

      case 'presence':
        // Two answers and no third: "Not on truck" is what Absent already
        // says, and "Out of service" asks whether a thing works, which is a
        // Works line's question.
        return (
          <div className="flex items-stretch gap-2">
            <div className="grid flex-1 grid-cols-2 gap-2" role="group" aria-label={item.name}>
              <button
                type="button"
                data-action="pass"
                aria-pressed={effectiveStatus === 'pass'}
                onClick={() => updateResultAndAdvance(item.id, { status: 'pass' })}
                className={`flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-3 text-sm font-medium transition-colors ${
                  effectiveStatus === 'pass'
                    ? 'bg-green-800 text-white'
                    : 'border-theme-surface-border text-theme-text-muted border hover:border-green-800 hover:text-green-800'
                }`}
              >
                <CheckCircle className="h-4 w-4" />
                Present
              </button>
              <button
                type="button"
                data-action="fail"
                aria-pressed={effectiveStatus === 'fail'}
                onClick={() => updateResultAndAdvance(item.id, { status: 'fail' })}
                className={`flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-3 text-sm font-medium transition-colors ${
                  effectiveStatus === 'fail'
                    ? 'bg-red-800 text-white'
                    : 'border-theme-surface-border text-theme-text-muted border hover:border-red-800 hover:text-red-800'
                }`}
              >
                <XCircle className="h-4 w-4" />
                Absent
              </button>
            </div>
            {trailing}
          </div>
        );

      case 'count': {
        // Par sets the restock; Min to Pass (or Critical Min) sets the verdict.
        const par = targetQuantity(item);
        const floor = passFloor(item);
        const criticalMin = item.criticalMinimumQuantity;
        const currentQty = result?.quantityFound ?? 0;
        const isAtPar = par == null || currentQty >= par;
        const isBelowFloor = floor != null && currentQty < floor;
        const isCritical = isBelowCriticalMinimum(currentQty, criticalMin, par);
        const hasBeenSet = result?.quantityFound != null;
        // Seeded from the running count but not yet affirmed by this crew. The
        // number is shown so they only correct what changed; it is not a check.
        const isCarriedOver = hasBeenSet && (result?.status ?? 'not_checked') === 'not_checked';
        const unit = item.unitOfMeasure;
        const prevQty = lastCheckData?.[item.id]?.quantity_found;

        const getQtyColor = () => {
          if (!hasBeenSet || isCarriedOver) return 'text-theme-text-muted';
          // Expired outranks the count. Two of two expired units meet the
          // number and are still nothing the crew can use, so this must not
          // read as the healthy state.
          if (isExpired) return 'text-theme-alert-danger-title font-bold';
          if (isCritical || isBelowFloor) return 'text-theme-alert-danger-title font-bold';
          if (!isAtPar) return 'text-theme-alert-warning-text font-medium';
          return 'text-theme-alert-success-title font-medium';
        };

        const setQuantity = (qty: number) => {
          // The server takes whole counts only and refuses the entire check for one
          // that is not.
          const clamped = Math.max(0, Math.floor(qty));
          updateResult(item.id, {
            quantityFound: clamped,
            status: floor != null && clamped < floor ? 'fail' : 'pass',
          });
        };

        return (
          <div
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
            role="group"
            aria-label={item.name}
          >
            <div className="min-w-0 space-y-0.5 text-xs">
              {par != null && (
                <span className={`block ${getQtyColor()}`}>
                  {hasBeenSet ? currentQty : '—'}/{par}
                  {unit ? ` ${unit}` : ''}
                </span>
              )}

              {hasBeenSet && isCritical && (
                <span className="text-theme-alert-danger-title block text-[10px] font-semibold">
                  CRITICAL — below minimum ({criticalMin})
                </span>
              )}
              {hasBeenSet && isBelowFloor && !isCritical && (
                <span className="text-theme-alert-danger-title block text-[10px] font-semibold">
                  Below minimum ({floor}) — fails
                </span>
              )}
              {hasBeenSet && !isAtPar && !isBelowFloor && !isCritical && par != null && (
                <span className="text-theme-alert-warning-text block text-[10px]">
                  Restock {par - currentQty}
                  {unit ? ` ${unit}` : ''}
                </span>
              )}
              {prevQty != null && hasBeenSet && currentQty !== prevQty && (
                <span className="text-theme-text-muted block text-[10px]">Last: {prevQty}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-0">
                <button
                  type="button"
                  onClick={() => setQuantity(currentQty - 1)}
                  disabled={isExpired || currentQty <= 0}
                  className="border-theme-surface-border bg-theme-surface text-theme-text-primary hover:bg-theme-surface-secondary active:bg-theme-surface-border flex h-11 w-11 items-center justify-center rounded-l-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30"
                  aria-label={`Decrease ${item.name} quantity`}
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  id={`qty-${item.id}`}
                  type="number"
                  aria-label={`${item.name} quantity found`}
                  min="0"
                  inputMode="numeric"
                  className={`bg-theme-surface focus:ring-theme-focus-ring h-11 w-14 [appearance:textfield] border-y text-center text-sm font-medium focus:ring-2 focus:outline-none focus:ring-inset [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${
                    hasBeenSet && (isCritical || isBelowFloor)
                      ? 'border-theme-alert-danger-icon text-theme-alert-danger-title border-2'
                      : hasBeenSet && !isAtPar
                        ? 'border-theme-alert-warning-icon text-theme-alert-warning-text'
                        : 'border-theme-surface-border text-theme-text-primary'
                  }`}
                  value={hasBeenSet ? currentQty : ''}
                  onFocus={() => {
                    // Touching the field is the crew looking at it. That counts
                    // as the check for a carried number they agree with, which
                    // is why no per-row "confirm" prompt is needed.
                    if (isCarriedOver) setQuantity(currentQty);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') {
                      updateResult(item.id, {
                        quantityFound: undefined,
                        status: 'not_checked',
                      });
                    } else {
                      setQuantity(Number(val));
                    }
                  }}
                  disabled={isExpired}
                />
                <button
                  type="button"
                  onClick={() => setQuantity(currentQty + 1)}
                  disabled={isExpired}
                  className="border-theme-surface-border bg-theme-surface text-theme-text-primary hover:bg-theme-surface-secondary active:bg-theme-surface-border flex h-11 w-11 items-center justify-center rounded-r-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30"
                  aria-label={`Increase ${item.name} quantity`}
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              {trailing}
            </div>
            {/* A counter cannot express "this is not on this apparatus": zero is
                a shortfall, which the server force-fails. The answer clears the
                count, because there is no number to record. A required item is
                never answered this way: zero is its answer. */}
            {!isExpired && !item.isRequired && (
              <button
                type="button"
                data-action="not_applicable"
                aria-pressed={effectiveStatus === 'not_applicable'}
                onClick={() => updateResultAndAdvance(item.id, { status: 'not_applicable', quantityFound: undefined })}
                className={`flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  effectiveStatus === 'not_applicable'
                    ? 'bg-theme-text-muted text-white dark:text-slate-950'
                    : 'border-theme-surface-border text-theme-text-muted hover:border-theme-text-muted hover:text-theme-text-secondary border'
                }`}
                title="Not on the truck, or does not apply to this apparatus"
              >
                <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Not on truck
              </button>
            )}
          </div>
        );
      }

      case 'level': {
        const belowMin = item.minLevel != null && result?.levelReading != null && result.levelReading < item.minLevel;

        return (
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <label htmlFor={`level-${item.id}`} className="text-theme-text-secondary text-xs whitespace-nowrap">
                Reading<span className="sr-only"> for {item.name}</span>:
              </label>
              <input
                id={`level-${item.id}`}
                type="number"
                min="0"
                step="0.1"
                inputMode="decimal"
                className={`form-input min-h-[48px] w-24 px-3 py-2.5 text-sm ${belowMin ? 'border-theme-alert-danger-icon focus:ring-theme-alert-danger-icon' : 'border-theme-input-border focus:ring-theme-focus-ring'}`}
                value={result?.levelReading ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  const reading = val ? Number(val) : undefined;
                  updateResult(item.id, {
                    levelReading: reading,
                    status:
                      reading != null && item.minLevel != null
                        ? reading >= item.minLevel
                          ? 'pass'
                          : 'fail'
                        : reading != null
                          ? 'pass'
                          : 'not_checked',
                  });
                }}
              />
              <span className="text-theme-text-muted text-xs">
                {item.levelUnit ?? ''}
                {item.minLevel != null && ` (min: ${item.minLevel})`}
              </span>
            </div>
            {passFailButtons}
          </div>
        );
      }

      case 'expiry': {
        return (
          <div className="space-y-2">
            {/* Inventory owns identifiers and dates. A shift check verifies the
                recorded stock; it must not provide a second place to edit it. */}
            {(item.serialNumber || item.lotNumber || item.expirationDate) && (
              <div className="text-theme-text-muted bg-theme-surface-secondary flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-xs">
                {item.serialNumber && (
                  <span>
                    S/N: <span className="font-mono break-all">{item.serialNumber}</span>
                  </span>
                )}
                {item.lotNumber && (
                  <span>
                    Lot: <span className="font-mono">{item.lotNumber}</span>
                  </span>
                )}
                {item.expirationDate && (
                  <span>
                    Expires:{' '}
                    <span className="font-medium">
                      {formatCalendarDate(item.expirationDate, { year: 'numeric', month: 'numeric', day: 'numeric' })}
                    </span>
                  </span>
                )}
              </div>
            )}
            {/* A line nothing else tracks has no swap, so the crew dates the
                unit they put in instead. Offered once the date matters or
                when there is none on record, and kept open after, when the
                line already reads the new date. */}
            {canRecordReplacementDate(item) &&
              (expirationStatus === null ||
                expirationStatus === 'expired' ||
                expirationStatus === 'expiring_soon' ||
                result?.expirationFound) && (
                <ReplacementDateFields
                  item={item}
                  answer={result}
                  onChange={(patch) => updateResult(item.id, toItemResult(patch))}
                  disabled={submitting || previewMode}
                  today={new Date(`${today}T00:00:00`)}
                />
              )}
            {passFailButtons}
          </div>
        );
      }

      case 'text':
      case 'header':
        return null;

      default:
        return passFailButtons;
    }
  };

  // --------------------------------------------------------------------------
  // Render: Check Item (phone-first, large touch targets)
  // --------------------------------------------------------------------------

  const renderCheckItem = (rawItem: CheckTemplateItem) => {
    const item = applyOverride(rawItem);
    if (item.checkType === 'header') {
      return (
        <div key={item.id} className="pt-3 first:pt-0">
          <div className="border-theme-surface-border border-b pb-2">
            <h3 className="text-theme-text-primary text-sm font-bold">{item.name}</h3>
          </div>
          {item.description && <p className="text-theme-text-muted mt-1 text-[11px]">{item.description}</p>}
        </div>
      );
    }

    if (item.checkType === 'text') {
      return (
        <div key={item.id} className="card p-4">
          <div className="flex items-start gap-2">
            <MessageSquare className="text-theme-text-muted mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            <div>
              <p className="text-theme-text-primary text-sm font-medium">{item.name}</p>
              {item.description && <p className="text-theme-text-muted mt-0.5 text-xs">{item.description}</p>}
            </div>
          </div>
        </div>
      );
    }

    const result = results[item.id];
    const effectiveStatus = getEffectiveStatus(item, result, today);
    // Held open for as long as the item is failed, not only while the note is
    // empty — otherwise the field would vanish under the first keystroke.
    const noteRequired = failureNeedsNote(item, result, today);
    const noteMissing = noteRequired && !result?.notes?.trim();
    const showNotesField = expandedNotes.has(item.id) || noteRequired;
    // Below manage, a swap carrying no disposition is allowed only up to this
    // position's shortfall, and an expired one goes through the disposition
    // path instead. `submitterMaySwap` owns that rule for both experiences.
    const swapRefused =
      !canManageStock &&
      !submitterMaySwap(getExpirationStatus(item, today) === 'expired', targetQuantity(item), countedOnTruck(item));
    const TypeIcon = CHECK_TYPE_ICONS[item.checkType] ?? CheckCircle;
    const isQuantity = item.checkType === 'count';

    return (
      <div
        key={item.id}
        ref={(el) => {
          itemRefs.current[item.id] = el;
        }}
        className={`space-y-2 rounded-lg border p-3 transition-colors ${
          effectiveStatus === 'pass'
            ? 'border-theme-alert-success-border bg-theme-alert-success-bg'
            : effectiveStatus === 'fail'
              ? 'border-theme-alert-danger-border bg-theme-alert-danger-bg'
              : effectiveStatus === 'out_of_service'
                ? 'border-theme-alert-warning-border bg-theme-alert-warning-bg'
                : effectiveStatus === 'not_applicable'
                  ? 'border-theme-surface-border bg-theme-surface-hover/40'
                  : 'border-theme-surface-border bg-theme-surface'
        }`}
      >
        {/* Item header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {!isQuantity && <TypeIcon className="text-theme-text-muted h-4 w-4 flex-shrink-0" />}
              <span className="text-theme-text-primary text-sm font-medium">{item.name}</span>
              {/* REQUIRED was stamped on every item, in red — the same red a
                  failed item wears — which told the reader nothing and spent the
                  page's one alarm colour. The few optional ones are the news. */}
              {!item.isRequired && <span className="text-theme-text-muted text-[10px] font-medium">Optional</span>}
              {renderExpirationBadge(item)}
              {/* Show the caption only for a type we have words for. Falling
                  back to the raw value printed an internal token under the
                  item name, which reads as a typo to the crew. An
                  unrecognised type is now silent rather than confusing; the
                  backend rejects new ones, so this is for templates stored
                  before it did. On the name's line rather
                  than its own, which cost every row a line of height. */}
              {!isQuantity && CHECK_TYPE_LABELS[item.checkType] && (
                <span className="text-theme-text-muted ml-auto text-[10px]">{CHECK_TYPE_LABELS[item.checkType]}</span>
              )}
            </div>
            {swapOverrides[item.id] && (
              <p className="text-theme-alert-success-title mt-1 flex items-center gap-1 text-[11px] font-medium">
                <PackageCheck className="h-3 w-3" aria-hidden="true" />
                Swapped in
                {swapOverrides[item.id]?.lotNumber ? ` Lot ${swapOverrides[item.id]?.lotNumber}` : ' fresh stock'}
                {swapOverrides[item.id]?.expirationDate
                  ? ` · exp ${formatCalendarDate(swapOverrides[item.id]?.expirationDate, { year: 'numeric', month: 'numeric', day: 'numeric' })}`
                  : ''}
              </p>
            )}
            {item.description && (
              <p className={`text-theme-text-muted mt-0.5 text-xs ${isQuantity ? '' : 'ml-6'}`}>{item.description}</p>
            )}
            {item.imageUrl && (
              <div className="mt-2">
                <a
                  href={item.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-block"
                >
                  <img
                    src={item.imageUrl}
                    alt={`Reference: ${item.name}`}
                    className="border-theme-surface-border max-h-28 w-auto rounded-md border object-contain transition-opacity hover:opacity-80"
                    loading="lazy"
                  />
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Check input area. The note toggle rides on the answer row as an
            icon: on its own line under every item it added a row of height to
            the whole list for a field most items never use. */}
        {renderCheckInput(
          item,
          <button
            type="button"
            onClick={() => toggleNotes(item.id)}
            aria-expanded={showNotesField}
            disabled={noteRequired}
            aria-label={
              noteRequired
                ? `A note is required for ${item.name}`
                : showNotesField
                  ? `Hide the note for ${item.name}`
                  : `Add a note for ${item.name}`
            }
            title={noteRequired ? 'Note required' : showNotesField ? 'Hide note' : 'Add a note or photo'}
            className={`relative flex min-h-11 w-11 shrink-0 items-center justify-center self-stretch rounded-lg border transition-colors disabled:cursor-default ${
              noteRequired
                ? 'border-theme-alert-danger-icon text-theme-alert-danger-title'
                : showNotesField
                  ? 'border-theme-accent-blue text-theme-accent-blue'
                  : 'border-theme-surface-border text-theme-text-muted hover:text-theme-text-secondary'
            }`}
          >
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {(result?.photoFiles?.length ?? 0) > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full bg-blue-800 px-1 text-[10px] font-semibold text-white">
                <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                {result?.photoFiles?.length}
              </span>
            )}
          </button>
        )}
        {noteRequired && (
          <p className="text-theme-alert-danger-title text-xs font-medium">Note required: say what&apos;s wrong.</p>
        )}

        {item.inventoryItemId && (
          <div className="flex items-center gap-3">
            {/* Offered whenever the item is linked to inventory, not only when it
              is near its date. Expiry is one reason a unit comes off a truck;
              used, damaged, contaminated, missing and recalled are the others,
              and gating on the date left a crew holding an empty bracket with
              ready stock on the shelf and no way to reach it. Disabled (not
              hidden) for a read-only member: the server refuses the swap, and
              the tooltip tells them who to hand the unit to instead of letting
              the tap end in a 403.

              Disabled for a submitter on the same rule the sweep applies —
              being offered on any inventory-linked item is exactly what makes
              this button reach the refused case most often, since a position
              that is neither expired nor short is the common one. */}
            {item.inventoryItemId && (
              <button
                type="button"
                disabled={!canSwapStock || swapRefused}
                onClick={() => {
                  void openSwap(item);
                }}
                title={
                  !canSwapStock
                    ? 'Swaps from stock are recorded by a crew member on the check'
                    : swapRefused
                      ? 'Only an officer can draw stock for an item that has not expired yet'
                      : undefined
                }
                className={`flex min-h-[36px] items-center gap-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  getExpirationStatus(item, today) === 'expired' || getExpirationStatus(item, today) === 'expiring_soon'
                    ? 'text-theme-accent-blue hover:opacity-80'
                    : 'text-theme-text-muted hover:text-theme-text-secondary'
                }`}
              >
                <Repeat className="h-3 w-3" aria-hidden="true" />
                Swap
              </button>
            )}
          </div>
        )}
        {(item.lotsAboard?.length ?? 0) > 0 && (
          <div className="border-theme-surface-border space-y-2 rounded-lg border p-3">
            <p className="text-theme-text-secondary text-xs font-medium">Inventory lots aboard</p>
            <LotsAboardPanel lots={item.lotsAboard ?? []} />
          </div>
        )}
        {showNotesField && (
          <textarea
            id={itemNotesFieldId(item.id)}
            rows={2}
            className={`form-input focus:ring-theme-focus-ring px-3 text-sm ${noteMissing ? 'border-theme-alert-danger-icon' : ''}`}
            placeholder={noteRequired ? "What's wrong with it? (required)" : 'Notes for this item...'}
            aria-label={noteRequired ? `What's wrong with ${item.name} (required)` : `Notes for ${item.name}`}
            aria-required={noteRequired}
            aria-invalid={noteMissing}
            value={result?.notes ?? ''}
            onChange={(e) => updateResult(item.id, { notes: e.target.value })}
          />
        )}
        {/* A photo is evidence for the note beside it, so it opens with the
            note rather than from a control of its own — four buttons on a row
            left nothing readable on a phone. */}
        {showNotesField && (
          <div className="space-y-2">
            {/* Photo thumbnails */}
            {result?.photoUrls && result.photoUrls.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {result.photoUrls.map((url, idx) => (
                  <div key={idx} className="group relative">
                    <img
                      src={url}
                      alt={`Photo ${idx + 1}`}
                      loading="lazy"
                      decoding="async"
                      className="border-theme-surface-border h-16 w-16 rounded-lg border object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removePhoto(item.id, idx)}
                      className="absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full bg-red-800 text-sm text-white opacity-100 transition-opacity focus:opacity-100 focus:ring-2 focus:ring-red-800 focus:ring-offset-1 focus:outline-none sm:h-6 sm:w-6 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                      aria-label={`Remove photo ${idx + 1}`}
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            )}
            {/* Add photo button */}
            {(result?.photoFiles?.length ?? 0) < 3 && (
              <>
                <input
                  ref={(el) => {
                    photoInputRefs.current[item.id] = el;
                  }}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  aria-label={`Upload photo for ${item.name}`}
                  onChange={(e) => {
                    handlePhotoSelect(item.id, e.target.files);
                    // Cleared so that a photo removed by mistake can be added again.
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => photoInputRefs.current[item.id]?.click()}
                  className="border-theme-surface-border text-theme-text-muted hover:border-theme-accent-blue hover:text-theme-accent-blue flex min-h-[40px] items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-xs transition-colors"
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  Add photo (max 3)
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  // --------------------------------------------------------------------------
  // Render: Flat Scrollable View — all compartments inline with items
  // --------------------------------------------------------------------------

  const renderFlatView = () => {
    const sections: {
      header?: (typeof compartments)[number];
      comps: { comp: (typeof compartments)[number]; idx: number }[];
    }[] = [];
    let currentSection: (typeof sections)[number] = { comps: [] };

    compartments.forEach((comp, idx) => {
      if (comp.isHeader) {
        if (currentSection.comps.length > 0 || currentSection.header) {
          sections.push(currentSection);
        }
        currentSection = { header: comp, comps: [] };
      } else {
        currentSection.comps.push({ comp, idx });
      }
    });
    if (currentSection.comps.length > 0 || currentSection.header) {
      sections.push(currentSection);
    }

    return (
      <div className="space-y-4">
        {sections.map((section, sIdx) => (
          <div key={section.header?.id ?? `section-${sIdx}`} className="space-y-3">
            {section.header && (
              <div className="border-theme-surface-border border-b pt-2 pb-1">
                <h3 className="text-theme-text-primary text-sm font-bold">{section.header.name}</h3>
                {section.header.description && (
                  <p className="text-theme-text-muted mt-0.5 text-[10px]">{section.header.description}</p>
                )}
              </div>
            )}

            {section.comps.map(({ comp }) => {
              // Items placed directly on the checklist: no heading, nothing to
              // collapse, no bulk actions. They read as rows in the list.
              if (comp.isInline) {
                // An emptied group is builder debris, not something to show a
                // crew; rendering it would only leave a stray gap in the list.
                if (comp.items.length === 0) return null;
                return (
                  <div
                    key={comp.id}
                    data-testid={`inline-items-${comp.id}`}
                    ref={(el) => {
                      compartmentRefs.current[comp.id] = el;
                    }}
                    className="space-y-2"
                  >
                    {comp.items.map((item) => renderCheckItem(item))}
                  </div>
                );
              }
              const isCollapsed = collapsedCompartments.has(comp.id);
              const effectiveComp = { ...comp, items: comp.items.map(applyOverride) };
              const status = getCompartmentStatus(effectiveComp, results, today);
              const checkable = comp.items.filter((i) => i.checkType !== 'header' && i.checkType !== 'text');
              const checked = checkable.filter(
                (item) => getEffectiveStatus(applyOverride(item), results[item.id], today) !== 'not_checked'
              ).length;
              // A cleared seal answers the contents count, so those rows come
              // off the screen: what is left is the short list the design calls
              // "still needs eyes on" — dates and readings.
              const sealCleared = sealIsClearing(comp);
              const sealClearable = comp.isSealed ? sealClearableIn(comp) : [];
              const clearedIds = sealCleared ? new Set(sealClearable.map((item) => item.id)) : new Set<string>();
              const visibleItems = sealCleared ? comp.items.filter((item) => !clearedIds.has(item.id)) : comp.items;

              return (
                <div
                  key={comp.id}
                  ref={(el) => {
                    compartmentRefs.current[comp.id] = el;
                  }}
                >
                  {/* Compartment header — collapsible */}
                  {/* Sticky: the compartment heading scrolled away, so a member
                      a dozen items into "Cab" had nothing on screen saying so. */}
                  {/* The opaque wrapper carries the stick: the status colours are
                      translucent, so on the button itself the items scrolled
                      visibly through the header. */}
                  <div
                    data-testid={`compartment-header-${comp.id}`}
                    className="bg-theme-bg sticky z-10 pb-1"
                    style={{ top: titleBarBottom }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleCompartmentCollapse(comp.id)}
                      className={`w-full rounded-xl border-2 px-4 py-3 text-left transition active:scale-[0.98] ${STATUS_COLORS[status]}`}
                      aria-expanded={!isCollapsed}
                      aria-label={`${comp.name}, ${checked} of ${checkable.length} checked, ${STATUS_LABELS[status] ?? ''}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-base leading-tight font-bold">{comp.name}</p>
                          {comp.description && <p className="mt-0.5 truncate text-xs opacity-75">{comp.description}</p>}
                          <div className="mt-1 flex items-center gap-2">
                            <span className="text-xs opacity-75">
                              {checked}/{checkable.length} checked
                            </span>
                            {status === 'complete' && <CheckCircle className="h-4 w-4" aria-hidden="true" />}
                            {(status === 'has_failures' || status === 'has_out_of_service') && (
                              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                            )}
                          </div>
                        </div>
                        {isCollapsed ? (
                          <ChevronDown className="h-5 w-5 flex-shrink-0 opacity-60" aria-hidden="true" />
                        ) : (
                          <ChevronUp className="h-5 w-5 flex-shrink-0 opacity-60" aria-hidden="true" />
                        )}
                      </div>
                    </button>
                  </div>

                  {/* Items — visible when expanded */}
                  {!isCollapsed && (
                    <div className="mt-2 space-y-2">
                      {/* The seal comes first: on a sealed bag it is the
                          question that decides whether the rest of the list is
                          work at all. */}
                      {comp.isSealed && !previewMode && (
                        <SealPanel
                          compartmentName={comp.name}
                          clearableCount={sealClearable.length}
                          clearableNames={sealClearable.map((item) => item.name)}
                          lastSeal={lastSeals[comp.id]}
                          state={seals[comp.id]}
                          onConfirmIntact={(sealNumber, clearContents) =>
                            confirmSealIntact(comp, sealNumber, clearContents)
                          }
                          onReportBroken={(sealNumber) => reportSealBroken(comp, sealNumber)}
                          onCountAnyway={() => countSealedAnyway(comp)}
                          onReopen={() => reopenSeal(comp)}
                          disabled={submitting}
                        />
                      )}
                      {sealCleared && visibleItems.some((item) => item.checkType !== 'header') && (
                        <p className="text-theme-text-muted text-xs font-semibold tracking-wide uppercase">
                          Still needs eyes on
                        </p>
                      )}

                      {/* Two bulk actions for a compartment that carries
                          quantities, because "the numbers are right" and "it is
                          all full" are different claims and only one of them
                          used to exist. Confirming leads: it is the common case
                          and the one that cannot record stock nobody has.
                          Hidden while a seal is standing in for the count —
                          there is nothing left for them to confirm. */}
                      {!previewMode && !sealCleared && checked < checkable.length && (
                        <div className={`grid gap-2 ${hasQuantityItems(comp) ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          {hasQuantityItems(comp) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                confirmCountsInCompartment(comp);
                              }}
                              aria-label={`Confirm the counts shown in ${comp.name}`}
                              className="border-theme-alert-success-border bg-theme-alert-success-bg text-theme-alert-success-title flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap transition-opacity hover:opacity-90"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Confirm Counts
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (hasQuantityItems(comp)) {
                                void setCompartmentToPar(comp);
                              } else {
                                confirmCountsInCompartment(comp);
                              }
                            }}
                            aria-label={
                              hasQuantityItems(comp)
                                ? `Set all items in ${comp.name} to par`
                                : `Mark all items in ${comp.name} as passed`
                            }
                            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                              hasQuantityItems(comp)
                                ? 'border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover'
                                : 'border-theme-alert-success-border bg-theme-alert-success-bg text-theme-alert-success-title hover:opacity-90'
                            }`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            {hasQuantityItems(comp) ? 'Set All to Par' : 'Pass All'}
                          </button>
                        </div>
                      )}

                      {comp.items.length === 0 && (
                        <p className="text-theme-text-muted py-4 text-center text-sm italic">
                          No items in this compartment.
                        </p>
                      )}
                      {visibleItems.map((item) => renderCheckItem(item))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {/* Overall notes + submit.

            bg-theme-bg, not a surface token, and the distinction is the whole
            point of that token existing: these blocks are sticky, so they have
            to *occlude* the item list scrolling under them. The surface tokens
            are translucent white in dark mode by design, so a sticky bar
            painted with one shows the rows sliding through the notes field and
            the Submit button — which reads as overlapping content rather than
            as a colour choice, and is why it survived so long.

            (They were briefly bg-theme-surface. At that time nothing defined
            --color-theme-bg, so the name compiled to no CSS at all and the
            block was transparent; a surface token was the lesser of two wrongs.
            The token is defined now — see styles/index.css — and is the right
            answer. themeTokenIntegrity.test.ts guards the rest.) */}
        {!previewMode && (
          <>
            {/* Not sticky. Pinned with the submit bar, the three-row notes field
                kept about a third of a phone screen covered for the whole walk
                down the truck, for a field most checks never use. It sits after
                the last item, where a crew finishing the list reaches it. */}
            <div className="border-theme-surface-border border-t pt-3">
              <label htmlFor="overall-notes" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                Overall Notes
              </label>
              <textarea
                id="overall-notes"
                rows={3}
                className="form-input focus:ring-theme-focus-ring px-3 text-sm"
                placeholder="Any overall notes or observations..."
                value={overallNotes}
                onChange={(e) => setOverallNotes(e.target.value)}
              />
            </div>

            {/* Sticky: on a real engine inventory Submit sat several screens
                below the last item, and the count of what was still unanswered
                was at the very top. Both travel with the crew now. It is a
                direct child of the list's container, so it sticks for the
                whole list — nested inside a non-sticky wrapper it would only
                stick within that wrapper's own height. */}
            <div className="bg-theme-bg border-theme-surface-border action-bar-safe sticky bottom-0 z-20 -mx-3 space-y-2 border-t px-3 pt-3">
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={
                  submitting ||
                  !readyToSubmit ||
                  submissionOutcome?.status === 'evidence_pending' ||
                  submissionOutcome?.status === 'evidence_failed'
                }
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-red-800 px-4 py-3.5 text-sm font-medium text-white transition-colors hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {isOnline ? 'Submitting...' : 'Saving offline...'}
                  </>
                ) : (
                  <>
                    {isOnline ? <CheckCircle className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
                    {isOnline ? 'Submit Report' : 'Save Offline'}
                  </>
                )}
              </button>

              {!allRequiredChecked && (
                <p className="text-theme-text-muted text-center text-xs">
                  <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                  {unansweredRequiredCount} required item{unansweredRequiredCount === 1 ? '' : 's'} still to answer.
                </p>
              )}
              {failuresMissingNoteCount > 0 && (
                <p className="text-theme-text-muted text-center text-xs">
                  <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                  {failuresMissingNoteCount === 1
                    ? "1 failed item needs a note saying what's wrong."
                    : `${failuresMissingNoteCount} failed items need a note saying what's wrong.`}
                </p>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  // --------------------------------------------------------------------------
  // Main Render
  // --------------------------------------------------------------------------

  /**
   * The lot-swap dialog, rendered by whichever experience is on screen.
   *
   * A variable rather than JSX inside one branch: the sweep's seal rule
   * tells a crew to open a container and replace what is expiring, and
   * without this that instruction has nowhere to go.
   */
  const swapModal = swapTarget ? (
    <div
      data-testid="swap-modal"
      className="modal-overlay z-60 flex items-end justify-center p-0 sm:items-center sm:p-4"
    >
      <DialogPanel
        onClose={() => setSwapTarget(null)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="swap-modal-title"
        className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-b-none sm:max-w-md sm:rounded-b-lg"
      >
        <div className="border-theme-surface-border flex items-center justify-between border-b px-4 py-3">
          <div className="min-w-0">
            <h3 id="swap-modal-title" className="text-theme-text-primary truncate text-sm font-semibold">
              Replace from ready stock
            </h3>
            <p className="text-theme-text-muted truncate text-xs">{swapTarget.name}</p>
          </div>
          <button
            type="button"
            onClick={() => setSwapTarget(null)}
            className="text-theme-text-muted hover:text-theme-text-primary p-1.5"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="pb-safe space-y-2 overflow-auto px-4 py-3 sm:pb-3">
          {/*
                  A replacement takes the expired box off the truck, and where it
                  goes next differs by department: destroyed here, straight back
                  to the supplying pharmacy there, pulled for somebody to
                  exchange days later somewhere else. Only the crew standing at
                  the compartment knows which happened, and for the third the
                  changelog entry is the only record that a unit is off the
                  apparatus and owed back — so the swap will not go without it.
                */}
          {isReplacement && (
            <div className="border-theme-surface-border mb-1 rounded-lg border p-3">
              <p className="text-theme-text-primary text-xs font-medium">
                Taking off {replacedLot?.lotNumber || swapTarget.lotNumber || 'the expired unit'}
                {(replacedLot?.expirationDate ?? swapTarget.expirationDate)
                  ? ` · expired ${formatCalendarDate(replacedLot?.expirationDate ?? swapTarget.expirationDate, { year: 'numeric', month: 'numeric', day: 'numeric' })}`
                  : ''}
              </p>
              <fieldset className="mt-2">
                <legend className="text-theme-text-muted mb-2 text-xs">What happens to it?</legend>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      [ExpiredStockDisposition.DISCARDED, 'Disposed of'],
                      [ExpiredStockDisposition.RETURNED_FOR_EXCHANGE, 'Exchanged now'],
                      [ExpiredStockDisposition.AWAITING_EXCHANGE, 'Exchange later'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={disposition === value}
                      onClick={() => setDisposition(value)}
                      className={`mobile-touch-target focus:ring-theme-focus-ring rounded-md border px-3 py-2 text-xs font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                        disposition === value
                          ? 'border-red-500 bg-red-800 text-white'
                          : 'border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          )}
          {swapLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
            </div>
          ) : swapLots.length === 0 ? (
            <p className="text-theme-text-muted py-8 text-center text-sm">
              No ready stock on hand. Ask the supply officer to add stock for this item.
            </p>
          ) : (
            swapLots.map((lot) => (
              <div
                key={lot.id}
                className="border-theme-surface-border flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <p className="text-theme-text-primary truncate text-sm font-medium">{lot.lot_number || 'No lot #'}</p>
                  <p className="text-theme-text-muted text-xs">
                    {lot.expiration_date
                      ? `Exp ${formatCalendarDate(lot.expiration_date, { year: 'numeric', month: 'numeric', day: 'numeric' })}`
                      : 'No expiration'}{' '}
                    · {lot.quantity} ready
                  </p>
                </div>
                <button
                  type="button"
                  disabled={swapping || (isReplacement && !disposition)}
                  title={isReplacement && !disposition ? 'Say what happens to the expired unit first' : undefined}
                  onClick={() => {
                    void doSwap(lot);
                  }}
                  className="btn-primary btn-sm inline-flex shrink-0 items-center gap-1 disabled:opacity-50"
                >
                  {swapping ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
                  {isReplacement ? 'Replace' : 'Swap in'}
                </button>
              </div>
            ))
          )}
        </div>
      </DialogPanel>
    </div>
  ) : null;

  if (experience === 'sweep') {
    const goTo = (index: number) => {
      setSweepStopIndex(index);
      // Arriving at a bag from the jump sheet or the finish screen starts at
      // its first pocket, not wherever the last visit left off.
      setSweepPocketIndex(0);
      setSweepScreen('walk');
    };
    // A submitted check must not be submitted twice. `submitting` goes false in
    // handleSubmit's `finally` even when the POST succeeded and only the photo
    // upload failed, so the button would re-enable on an accepted check and a
    // second tap would file a duplicate under a fresh client_submission_id.
    //
    // `complete` belongs here for the same reason: `syncPendingChecks` promotes
    // a drained `evidence_pending` to it without unmounting the sweep, so
    // omitting it re-enables the button the moment the retained photos land.
    const alreadyFiled =
      submissionOutcome?.status === 'complete' ||
      submissionOutcome?.status === 'evidence_pending' ||
      submissionOutcome?.status === 'evidence_failed';

    // Absolute inside the builder's phone frame, fixed for the real walk. The
    // preview is a 268px device mock inside a page: positioned against the
    // viewport it covers the builder it is meant to sit inside, and its close
    // button reaches for an `onBack` the preview never passes.
    return (
      <div className={`${previewMode ? 'absolute' : 'fixed'} inset-0 z-40 flex flex-col`}>
        {nfcTap && <div className="border-theme-surface-border bg-theme-surface border-b px-3.5 py-2">{nfcTap}</div>}
        {!previewMode && (
          <SweepNotices
            revision={revisionNotice}
            onDismissRevision={() => setRevisionNotice(null)}
            outcome={submissionOutcome}
            onRetry={() => void syncPendingChecks()}
            syncing={syncStatus === 'syncing'}
          />
        )}
        {/* The sweep and the finish screen are each h-full; below the tap strip
            they get the space that is left rather than the whole screen. */}
        <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0">
            {sweepScreen === 'finish' ? (
              <CheckFinish
                stops={sweepStops}
                today={todayDate}
                answers={sweepAnswers}
                onJump={goTo}
                // previewMode promises nothing is submitted, and both builder
                // previews pass shiftId="preview" — a real POST from here files
                // against a shift that does not exist.
                onSubmit={previewMode ? () => undefined : () => void handleSubmit()}
                onBack={() => setSweepScreen('walk')}
                submittingAs={(user && displayNameOf(user)) || 'you'}
                submitting={submitting || alreadyFiled}
                overallNotes={overallNotes}
                onOverallNotesChange={setOverallNotes}
              />
            ) : (
              <CheckSweep
                stops={sweepStops}
                today={todayDate}
                answers={sweepAnswers}
                stopIndex={sweepStopIndex}
                onStopIndexChange={setSweepStopIndex}
                pocketIndex={sweepPocketIndex}
                onPocketIndexChange={setSweepPocketIndex}
                onBulkClaim={handleSweepBulkClaim}
                onOpenJump={() => setSweepScreen('jump')}
                onFinish={() => setSweepScreen('finish')}
                onClose={() => onBack?.()}
                unitName={shiftContext?.apparatusName ?? ''}
                templateName={template.name}
                saveState={sweepSaveState}
                disabled={submitting}
                renderStop={(current, openPocketIndex) => (
                  <CheckSweepStop
                    stop={current}
                    answers={sweepAnswers}
                    onAnswer={handleSweepAnswer}
                    onSeal={previewMode ? undefined : handleSweepSeal}
                    disabled={submitting}
                    openPocketIndex={openPocketIndex}
                    onSwap={
                      previewMode
                        ? undefined
                        : (itemId) => {
                            const raw = compartments.flatMap((c) => c.items).find((i) => i.id === itemId);
                            if (raw) void openSwap(applyOverride(raw));
                          }
                    }
                    canSwap={canSwapStock}
                    canManageSwap={canManageStock}
                    // The organization's calendar day, so an expiry verdict does
                    // not move with the phone's timezone.
                    today={todayDate}
                  />
                )}
              />
            )}
          </div>
        </div>
        {sweepScreen === 'jump' && (
          <CheckJumpSheet
            stops={sweepStops}
            today={todayDate}
            answers={sweepAnswers}
            current={sweepStopIndex}
            onJump={goTo}
            onShowFlatList={() => setSweepScreen('flat')}
            onClose={() => setSweepScreen('walk')}
          />
        )}

        {sweepScreen === 'flat' && (
          <CheckFlatList
            stops={sweepStops}
            today={todayDate}
            answers={sweepAnswers}
            onJump={goTo}
            onClose={() => setSweepScreen('walk')}
          />
        )}

        {/* The expiry row's Replace button sets `swapTarget` on this branch too,
            and this return never reaches the accordion's copy below — so
            without it the crew taps Replace and nothing opens. */}
        {swapModal}
      </div>
    );
  }

  return (
    <div
      className="mx-auto max-w-lg space-y-4 px-3 pb-4"
      // The bottom navigation is hidden while a check is open (above), so the
      // Submit bar's `action-bar-safe` must not keep reserving its height.
      style={{ '--bottom-nav-height': '0px' } as React.CSSProperties}
    >
      {revisionNotice && (
        <section
          className="border-theme-alert-warning-border bg-theme-alert-warning-bg text-theme-alert-warning-text rounded-xl border p-4 text-sm"
          aria-label="Checklist updated"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <h2 className="font-bold">Checklist updated</h2>
              <p>{revisionNotice.restored} unchanged answers were restored.</p>
              <p>{revisionNotice.changed.length} changed items must be checked again.</p>
              {revisionNotice.changed.length > 0 && (
                <div>
                  <p className="font-semibold">Changed</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {revisionNotice.changed.map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                onClick={() => setRevisionNotice(null)}
                className="font-semibold underline underline-offset-2"
              >
                Review changes
              </button>
            </div>
          </div>
        </section>
      )}
      {submissionOutcome && !previewMode && (
        <div
          role="status"
          className={`space-y-2 rounded-lg border px-3 py-3 text-sm ${
            submissionOutcome.status === 'failed' || submissionOutcome.status === 'evidence_failed'
              ? 'border-theme-alert-danger-border bg-theme-alert-danger-bg text-theme-alert-danger-title'
              : submissionOutcome.status === 'evidence_pending'
                ? 'border-theme-alert-warning-border bg-theme-alert-warning-bg text-theme-alert-warning-text'
                : 'border-theme-alert-success-border bg-theme-alert-success-bg text-theme-alert-success-title'
          }`}
        >
          {submissionOutcome.status === 'failed' ? (
            <>
              <p className="flex items-center gap-2 font-medium">
                <XCircle className="h-4 w-4" aria-hidden="true" /> Check submission failed
              </p>
              <p>{submissionOutcome.message}</p>
            </>
          ) : submissionOutcome.status === 'evidence_failed' ? (
            <>
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle className="h-4 w-4" aria-hidden="true" /> Equipment check submitted
              </p>
              <p className="flex items-center gap-2">
                <XCircle className="h-4 w-4" aria-hidden="true" /> {submissionOutcome.message}
              </p>
            </>
          ) : (
            <>
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle className="h-4 w-4" aria-hidden="true" /> Equipment check submitted
              </p>
              {submissionOutcome.status === 'complete' ? (
                <p className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4" aria-hidden="true" /> {submissionOutcome.photoCount}{' '}
                  {submissionOutcome.photoCount === 1 ? 'photo' : 'photos'} attached
                </p>
              ) : (
                <>
                  <p className="flex items-center gap-2 font-medium">
                    <RefreshCw className="h-4 w-4" aria-hidden="true" /> {submissionOutcome.photoCount}{' '}
                    {submissionOutcome.photoCount === 1 ? 'photo' : 'photos'} saved for retry
                  </p>
                  <p>Evidence will sync when connected.</p>
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => void syncPendingChecks()}
                      disabled={syncStatus === 'syncing'}
                      className="text-theme-alert-warning-text font-medium hover:underline disabled:opacity-50"
                    >
                      Retry now
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      {nfcTap && <div className="card-secondary p-3">{nfcTap}</div>}
      {/* Offline banner */}
      {!isOnline && !previewMode && (
        <div className="border-theme-alert-warning-border bg-theme-alert-warning-bg text-theme-alert-warning-text flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <WifiOff className="h-4 w-4 flex-shrink-0" />
          <span className="flex-1">You&apos;re offline. Checks will be saved locally and synced when connected.</span>
        </div>
      )}

      {/* Pending sync indicator */}
      {pendingQueueCount > 0 && !previewMode && (
        <div className="border-theme-alert-info-border bg-theme-alert-info-bg text-theme-alert-info-title flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="flex items-center gap-2">
            {syncStatus === 'syncing' ? (
              <RefreshCw className="h-4 w-4 flex-shrink-0 animate-spin" />
            ) : (
              <Clock className="h-4 w-4 flex-shrink-0" />
            )}
            {syncStatus === 'syncing'
              ? 'Syncing queued checks…'
              : `${pendingQueueCount} check${pendingQueueCount === 1 ? '' : 's'} waiting to sync`}
          </span>
          {isOnline && syncStatus !== 'syncing' && (
            <button
              type="button"
              onClick={() => void syncPendingChecks()}
              className="text-theme-accent-blue text-xs font-medium hover:underline"
            >
              Sync now
            </button>
          )}
        </div>
      )}

      {/* Header. Sticky, because progress used to live only at the top: on a
          real engine inventory a member scrolled to the very end to find out
          they had missed something in the cab. It also carries the shift — the
          template name alone is identical for two trucks running one template. */}
      {/* `mobile-header-inset` parks it below the fixed mobile header, which
          exists only under 768px; at top-0 the header covered its first line. */}
      <div
        ref={titleBarRef}
        className="bg-theme-bg mobile-header-inset sticky z-20 -mx-3 space-y-2 px-3 pt-2 pb-2 md:top-[env(safe-area-inset-top)]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface shrink-0 rounded-lg p-2 transition-colors"
                aria-label="Go back"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            <h1
              ref={focusHeadingOnce}
              tabIndex={-1}
              className="text-theme-text-primary min-w-0 truncate text-lg font-bold focus:outline-hidden"
              title={template.name}
            >
              {template.name}
            </h1>
          </div>
          <span className="text-theme-text-secondary shrink-0 text-sm font-medium">
            {checkedItems}/{totalItems}
          </span>
        </div>

        {(shiftContext?.apparatusName || shiftDateLabel || timingLabel) && (
          <div
            className={`text-theme-text-muted flex min-w-0 items-center gap-1.5 text-xs ${onBack ? 'pl-11' : ''}`}
            role="group"
            aria-label={`Checklist context: ${checklistContextLabel}`}
          >
            {shiftContext?.apparatusName && (
              <span className="min-w-0 truncate" title={shiftContext.apparatusName}>
                {shiftContext.apparatusName}
              </span>
            )}
            {shiftContext?.apparatusName && shiftDateLabel && <span aria-hidden="true">·</span>}
            {shiftDateLabel && <span className="shrink-0">{shiftDateLabel}</span>}
            {timingLabel && timingBadgeLabel && (
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  shiftContext?.checkTiming === 'start_of_shift'
                    ? 'border-theme-alert-info-border bg-theme-alert-info-bg text-theme-alert-info-title'
                    : 'border-theme-alert-warning-border bg-theme-alert-warning-bg text-theme-alert-warning-text'
                }`}
              >
                <span className="shrink-0" aria-hidden="true">
                  {timingBadgeLabel}
                </span>
                <span className="sr-only">{timingLabel}</span>
              </span>
            )}
          </div>
        )}

        {/* Progress bar */}
        <div
          className="bg-theme-surface-border h-2.5 w-full overflow-hidden rounded-full"
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${checkedItems} of ${totalItems} items checked`}
        >
          <div
            className={`h-full rounded-full transition-[width,background-color] duration-300 ${
              progressPercent === 100 ? 'bg-green-500' : 'bg-blue-500'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Said once, at the top, rather than on every row it applies to: the
          carry-over is a standing rule about the whole check, and repeating it
          per item turned one sentence into sixty pieces of chrome. */}
      {hasCarriedCounts && (
        <div className="card-secondary text-theme-text-secondary mx-4 mt-3 flex items-start gap-2 p-3 text-xs">
          <Info className="text-theme-alert-info-icon mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Counts are carried over from the last recorded count. Change what is different — anything you leave alone
            still needs a tap to confirm you looked.
          </span>
        </div>
      )}

      {/* Content */}
      {renderFlatView()}

      {swapModal}
    </div>
  );
};

export { EquipmentCheckForm };
export default EquipmentCheckForm;
