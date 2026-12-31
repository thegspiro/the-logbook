/**
 * Equipment Check Template Builder
 *
 * Admin page for creating and editing equipment check templates with
 * compartments and items. Supports nested compartments, multiple check
 * types, expiration tracking, and drag-handle placeholders for reordering.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import { useParams, useNavigate } from 'react-router';
import {
  Plus,
  Trash2,
  GripVertical,
  ChevronDown,
  ChevronUp,
  Save,
  ArrowLeft,
  Image,
  Clock,
  AlertTriangle,
  Loader2,
  Truck,
  Eye,
  X,
  Copy,
  ChevronsUpDown,
  ChevronRight,
  CheckCircle2,
  Circle,
  Hash,
  CheckSquare,
  Square,
  Type,
  Pencil,
  Download,
  Upload,
  ArrowRightLeft,
  List,
  Package,
  PackageCheck,
  PackageSearch,
  Link2,
  MoreHorizontal,
  SlidersHorizontal,
  Users,
  Indent,
  Outdent,
  ToggleRight,
  Gauge,
  CalendarClock,
  Smartphone,
  Maximize2,
  Nfc,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { getErrorMessage } from '@/utils/errorHandling';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { formatDateTime } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { schedulingService } from '@/modules/scheduling';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import {
  canMoveCompartment,
  insertRootAt,
  moveCompartment as moveCompartmentInTree,
  orderedCompartmentIds,
  orderedCompartments as buildOrderedCompartments,
  reorderCompartment,
} from '@/modules/inventory/utils/compartmentTree';
import { EquipmentCheckForm } from './EquipmentCheckForm';
import { DialogPortal } from '@/components/DialogPortal';
import { DialogPanel } from '@/components/ux/DialogPanel';
import { Modal } from '@/components/Modal';
import { NfcTagsCard } from '@/modules/inventory/components/NfcTagsCard';
import { CloneChecklistDialog } from '@/modules/inventory/components/CloneChecklistDialog';
import { CrewPreviewPhone } from '@/modules/inventory/components/CrewPreviewPhone';
import { useInventoryNfcEnabled } from '@/modules/inventory/hooks/useInventoryNfcEnabled';
import InventoryItemPicker from '@/modules/inventory/components/InventoryItemPicker';
import CatalogQuickAdd from '@/modules/inventory/components/CatalogQuickAdd';
import InventoryMatchModal from '@/modules/inventory/components/InventoryMatchModal';
import type { CatalogAddPayload } from '@/modules/inventory/components/CatalogQuickAdd';
import { useChecklistCatalogAccess } from '@/modules/inventory/hooks/useChecklistCatalogAccess';
import { blankToNull, numberOrNull } from '@/utils/formValues';
import { parseCsvRecords, csvValue } from '@/utils/csv';
import {
  buildParentByIdMap,
  descendantCompartmentIds,
  descendantIdsFromParentMap,
  storedInsideOptions,
} from './equipmentCheckHierarchy';
import type {
  EquipmentCheckTemplate,
  EquipmentCheckTemplateCreate,
  CheckTemplateCompartmentCreate,
  CheckTemplateCompartment,
  CheckTemplateItemCreate,
  CheckTemplateItem,
  TemplateType,
  LinkCoverage,
} from '@/modules/inventory/types/equipmentCheck';
import {
  CheckType,
  TEMPLATE_TYPE_LABELS,
  CONTAINER_TYPE_PRESETS,
  CHECK_TYPE_LABELS,
  CHECK_TYPE_STORES,
  containerTypeLabel,
  isPresetContainerType,
  normalizeCheckType,
} from '@/modules/inventory/types/equipmentCheck';

// ============================================================================
// Constants (static preset data extracted to equipmentCheckPresets.ts)
// ============================================================================

import {
  CHECK_TYPES,
  CHECK_TYPE_HELP,
  CHECK_TYPE_SUMMARY,
  LEVEL_UNIT_PRESETS,
  COUNT_UNIT_PRESETS,
  POSITIONS,
  apparatusTypeLabel,
  apparatusTypeOptions,
  VEHICLE_PRESETS,
  EQUIPMENT_PRESETS,
} from './equipmentCheckPresets';
import { useOverlaySurface } from '../../../hooks/useOverlaySurface';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { formatItemSummary } from './itemSummary';
import { POSITION_LABELS } from '../../../constants/enums';
import { keepFileOffStation } from '@/utils/stationFiles';

/** Move-to value for "Directly on the checklist" when no such group exists yet. */
const MOVE_TO_NEW_INLINE = -1;

/** Sentinel anchor for blockers that live in the details drawer, not on a row. */
const DETAILS_ANCHOR = '__details__';

/**
 * The answerable types, as the row's segmented control presents them.
 *
 * Ordered by how often a checklist uses them rather than by
 * `CANONICAL_CHECK_TYPES`' declaration order, and labelled in the crew's words:
 * a firefighter is asked whether a thing *works*, not whether its "function"
 * check passed.
 */
const CANVAS_CHECK_TYPES = [
  { value: 'function', label: 'Works', Icon: ToggleRight },
  { value: 'count', label: 'Count', Icon: Hash },
  { value: 'level', label: 'Level', Icon: Gauge },
  { value: 'expiry', label: 'Date', Icon: CalendarClock },
  { value: 'presence', label: 'Present', Icon: PackageSearch },
] as const satisfies ReadonlyArray<{ value: CheckType; label: string; Icon: typeof ToggleRight }>;

const inputClass = 'form-input';

const selectClass = 'form-input';

const labelClass = 'form-label';

const checkboxClass = 'form-checkbox';

const mobileMenuItemClass =
  'text-theme-text-primary hover:bg-theme-surface-secondary flex min-h-[44px] w-full items-center gap-3 px-3 py-2 text-left text-sm';
const mobileDestructiveMenuItemClass = `${mobileMenuItemClass} text-red-600 dark:text-red-400`;
const itemCountBadgeClass =
  'inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700 dark:bg-green-900/30 dark:text-green-400';

const rowActionTriggerClass =
  'text-theme-text-muted hover:bg-theme-surface-secondary touch:min-h-[44px] touch:min-w-[44px] flex min-h-7 min-w-7 cursor-pointer list-none items-center justify-center rounded-md [&::-webkit-details-marker]:hidden';

/**
 * A row's secondary actions. From 640px up this is a native details/summary
 * popover, which keeps keyboard disclosure behaviour for free.
 *
 * On a phone it is a bottom sheet instead. The popover hung below the row with
 * a dozen entries, ran past the fold, and ended up underneath the checklist
 * action bar and the bottom navigation — so the lower half of the menu could
 * not be tapped. A sheet portals to the body, hides the bottom navigation for
 * as long as it is open, and scrolls inside its own height cap.
 *
 * The scrim does not dismiss (Pitfall #31): the location menu holds the
 * Description and Image URL fields. Escape, the close button, or choosing an
 * action closes it.
 */
const RowActionMenu: React.FC<{ label: string; title: string; children: React.ReactNode }> = ({
  label,
  title,
  children,
}) => {
  const isLaptop = useMediaQuery('(min-width: 640px)');
  const [sheetOpen, setSheetOpen] = useState(false);
  const titleId = useId();
  const showSheet = sheetOpen && !isLaptop;
  useOverlaySurface(showSheet);

  if (isLaptop) {
    return (
      <details
        className="relative flex-shrink-0"
        onClick={(event) => {
          event.stopPropagation();
          if ((event.target as HTMLElement).closest('button')) event.currentTarget.open = false;
        }}
        onChange={(event) => {
          if ((event.target as HTMLElement).matches('select')) event.currentTarget.open = false;
        }}
      >
        <summary className={rowActionTriggerClass} aria-label={label}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </summary>
        <div className="popover-panel absolute top-full right-0 z-30 mt-1 min-w-56 overflow-hidden py-1">
          {children}
        </div>
      </details>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`${rowActionTriggerClass} flex-shrink-0`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={showSheet}
        onClick={(event) => {
          // The item row opens its editor on a tap; the menu is not that tap.
          event.stopPropagation();
          setSheetOpen(true);
        }}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {showSheet && (
        <DialogPortal>
          <div
            className="modal-overlay z-50 flex items-end justify-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            // Capture, not bubble: several actions (inline rename among them)
            // stop propagation in their own handlers, and a bubbling close
            // would leave the sheet open on top of the thing they started.
            // Closing hands focus back to the trigger once the sheet unmounts,
            // so an action that moves focus somewhere else must do it on a
            // timer, after that restore, or the restore takes it back.
            onClickCapture={(event) => {
              const button = (event.target as HTMLElement).closest('button');
              if (!button || button.disabled || button.hasAttribute('data-sheet-close')) return;
              setSheetOpen(false);
            }}
            // React bubbles portal events through the component tree, so a tap
            // in the sheet would otherwise reach the row underneath it.
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => {
              if ((event.target as HTMLElement).matches('select')) setSheetOpen(false);
            }}
          >
            <DialogPanel
              onClose={() => setSheetOpen(false)}
              className="max-h-[85dvh] w-full max-w-[640px] overflow-y-auto rounded-b-none pb-[max(0.5rem,env(safe-area-inset-bottom))]"
            >
              <div className="modal-header-sticky flex items-center justify-between gap-3 py-1 pr-1 pl-4">
                <h2 id={titleId} className="text-theme-text-primary min-w-0 truncate text-base font-semibold">
                  {title}
                </h2>
                <button
                  data-dialog-close
                  type="button"
                  data-sheet-close
                  onClick={() => setSheetOpen(false)}
                  className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target flex items-center justify-center rounded-md"
                  aria-label="Close actions"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="py-1">{children}</div>
            </DialogPanel>
          </div>
        </DialogPortal>
      )}
    </>
  );
};

// ============================================================================
// Item Form State
// ============================================================================

interface ItemFormState {
  /** Stable identity used while an item moves between arrays. */
  clientKey: string;
  id?: string;
  saveStatus?: 'saving' | 'failed';
  name: string;
  description: string;
  checkType: CheckType;
  isRequired: boolean;
  requiredQuantity: string;
  expectedQuantity: string;
  criticalMinimumQuantity: string;
  countUnit: string;
  minLevel: string;
  levelUnit: string;
  serialNumber: string;
  lotNumber: string;
  inventoryItemId?: string;
  hasExpiration: boolean;
  expirationDate: string;
  expirationWarningDays: string;
  imageUrl: string;
  /** Read only. See `CheckTemplateItem.datedPerTruck`. */
  datedPerTruck?: boolean | undefined;
}

/**
 * What is wrong with a count position's three numbers, or null.
 *
 * They must run Critical Min ≤ Min to Pass ≤ Par. Critical above Min to Pass
 * means a line can be critical while it passes its own minimum; Min to Pass
 * above Par means a restock up to par still leaves the line failing (the
 * server restocks to the larger of the two for exactly that reason). Equal is
 * allowed throughout.
 */
function countOrderProblem(
  item: Pick<ItemFormState, 'expectedQuantity' | 'requiredQuantity' | 'criticalMinimumQuantity'>
): string | null {
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const par = num(item.expectedQuantity);
  const min = num(item.requiredQuantity);
  const critical = num(item.criticalMinimumQuantity);
  if (critical !== null && min !== null && critical > min) return 'Critical Min is above Min to Pass.';
  if (min !== null && par !== null && min > par) return 'Min to Pass is above Par.';
  if (critical !== null && par !== null && critical > par) return 'Critical Min is above Par.';
  return null;
}

/** What identifies an item row on screen: its saved id, or its local key until it has one. */
const itemKeyOf = (item: ItemFormState): string => item.id ?? item.clientKey;

/** A section header or statement: read by the crew, never answered. */
const isStructuralItem = (item: ItemFormState): boolean => item.checkType === 'header' || item.checkType === 'text';

let nextItemKey = 0;
const newItemKey = () => `local-item-${Date.now()}-${nextItemKey++}`;

/**
 * How a catalog item created from this position should be tracked.
 *
 * Count and expiry positions are consumable stock replaced from a shelf —
 * counted, lot-tracked, `pool`. Level and function positions are a particular
 * vessel or device (an O2 cylinder, a thermal imager), and the custody, serial
 * and transfer paths all require an `individual` row, so creating those as pool
 * left them unable to use any of it until somebody reclassified them by hand.
 */
const trackingTypeForCheck = (checkType: CheckType): 'pool' | 'individual' =>
  checkType === CheckType.COUNT || checkType === CheckType.EXPIRY ? 'pool' : 'individual';

function emptyItem(): ItemFormState {
  return {
    clientKey: newItemKey(),
    name: '',
    description: '',
    checkType: 'function',
    isRequired: true,
    requiredQuantity: '',
    expectedQuantity: '',
    criticalMinimumQuantity: '',
    countUnit: '',
    minLevel: '',
    levelUnit: '',
    serialNumber: '',
    lotNumber: '',
    inventoryItemId: '',
    hasExpiration: false,
    expirationDate: '',
    expirationWarningDays: '30',
    imageUrl: '',
  };
}

/**
 * Map a saved item back into form state.
 *
 * Written out by hand at each of the three add paths before this existed, and
 * all three omitted `inventoryItemId` — harmless while no add path could set
 * one, and wrong the moment quick-add could: a freshly linked item would sit
 * there reading as unlinked until the page was reloaded.
 */
function itemFormFromResponse(created: CheckTemplateItem): ItemFormState {
  return {
    clientKey: newItemKey(),
    id: created.id,
    name: created.name,
    description: created.description ?? '',
    checkType: created.checkType,
    isRequired: created.isRequired,
    requiredQuantity: created.requiredQuantity != null ? String(created.requiredQuantity) : '',
    expectedQuantity: created.expectedQuantity != null ? String(created.expectedQuantity) : '',
    criticalMinimumQuantity: created.criticalMinimumQuantity != null ? String(created.criticalMinimumQuantity) : '',
    countUnit: created.countUnit ?? '',
    minLevel: created.minLevel != null ? String(created.minLevel) : '',
    levelUnit: created.levelUnit ?? '',
    serialNumber: created.serialNumber ?? '',
    lotNumber: created.lotNumber ?? '',
    inventoryItemId: created.inventoryItemId ?? '',
    hasExpiration: created.hasExpiration,
    expirationDate: created.expirationDate ?? '',
    expirationWarningDays: String(created.expirationWarningDays ?? 30),
    imageUrl: created.imageUrl ?? '',
    datedPerTruck: created.datedPerTruck,
  };
}

function itemCreateFromForm(item: ItemFormState, sortOrder: number, name = item.name): CheckTemplateItemCreate {
  return {
    name,
    description: item.description.trim() || undefined,
    sort_order: sortOrder,
    check_type: item.checkType,
    is_required: item.isRequired,
    required_quantity: item.requiredQuantity ? Number(item.requiredQuantity) : undefined,
    expected_quantity: item.expectedQuantity ? Number(item.expectedQuantity) : undefined,
    critical_minimum_quantity: item.criticalMinimumQuantity ? Number(item.criticalMinimumQuantity) : undefined,
    count_unit: item.countUnit.trim() || undefined,
    min_level: item.minLevel ? Number(item.minLevel) : undefined,
    level_unit: item.levelUnit.trim() || undefined,
    serial_number: item.serialNumber.trim() || undefined,
    lot_number: item.lotNumber.trim() || undefined,
    inventory_item_id: item.inventoryItemId || undefined,
    image_url: item.imageUrl.trim() || undefined,
    has_expiration: item.hasExpiration,
    expiration_date: item.expirationDate.trim() || undefined,
    expiration_warning_days: item.expirationWarningDays ? Number(item.expirationWarningDays) : undefined,
  };
}

// ============================================================================
// Compartment Form State
// ============================================================================

interface CompartmentFormState {
  /** Stable identity for unsaved rows; array indexes break focus/expansion after reorder. */
  clientKey: string;
  id?: string;
  name: string;
  description: string;
  imageUrl: string;
  isHeader: boolean;
  containerType: string;
  /** Closed with a numbered tamper seal — see CheckTemplateCompartment.isSealed. */
  isSealed: boolean;
  /**
   * Items placed directly on the checklist: a group with no heading, no name,
   * no seal and no locations inside it. See CheckTemplateCompartment.isInline.
   */
  isInline: boolean;
  parentCompartmentId: string;
  items: ItemFormState[];
}

let nextCompartmentKey = 0;
const newCompartmentKey = () => `local-compartment-${Date.now()}-${nextCompartmentKey++}`;

function emptyCompartment(): CompartmentFormState {
  return {
    clientKey: newCompartmentKey(),
    name: '',
    description: '',
    imageUrl: '',
    isHeader: false,
    containerType: 'compartment',
    isSealed: false,
    isInline: false,
    parentCompartmentId: '',
    items: [],
  };
}

/** A group for items placed directly on the checklist. */
function emptyInlineGroup(): CompartmentFormState {
  return { ...emptyCompartment(), isInline: true };
}

function isEmptyInlineGroup(comp: CompartmentFormState): boolean {
  return comp.isInline && comp.items.length === 0;
}

/**
 * The instruction the 2026-08-23 type migration wrote onto every line that had
 * been a `present` check when it folded that type into Works
 * (`LEGACY_TYPE_INSTRUCTIONS` in backend/app/utils/check_types.py). A Works
 * line still carrying it was an "is it on the truck?" question, which the
 * Present type now asks directly.
 */
const LEGACY_PRESENT_INSTRUCTION = 'Confirm the item is in place.';

function wasLegacyPresentCheck(item: ItemFormState): boolean {
  return item.checkType === 'function' && item.description.trim() === LEGACY_PRESENT_INSTRUCTION;
}

/**
 * A Date line with no date to check. Blocks publishing, as the server does: a
 * crew cannot confirm a date that is not on record. A line linked to
 * inventory is exempt, because its dates come from the lots aboard, and so is
 * a shared checklist's line that a truck has its own date for.
 */
function dateLineMissingDate(item: ItemFormState): boolean {
  return item.checkType === 'expiry' && !item.expirationDate.trim() && !item.inventoryItemId && !item.datedPerTruck;
}

type StockEdits = Map<string, Partial<Pick<ItemFormState, 'lotNumber' | 'hasExpiration' | 'expirationDate'>>>;

/**
 * The form with the dates and lots the server now has on each item. Changing
 * which truck a checklist covers moves that truck's own off the items or onto
 * them, so the ones the form loaded beforehand belong to something else.
 * `edits` were typed for the truck it now covers, and stand.
 */
function withSavedStock(
  compartments: CompartmentFormState[],
  saved: EquipmentCheckTemplate,
  edits: StockEdits
): CompartmentFormState[] {
  const byId = new Map((saved.compartments ?? []).flatMap((c) => (c.items ?? []).map((item) => [item.id, item])));
  return compartments.map((comp) => ({
    ...comp,
    items: comp.items.map((item) => {
      const now = item.id ? byId.get(item.id) : undefined;
      if (!now) return item;
      return {
        ...item,
        lotNumber: now.lotNumber ?? '',
        hasExpiration: now.hasExpiration,
        expirationDate: now.expirationDate ?? '',
        datedPerTruck: now.datedPerTruck,
        ...edits.get(now.id),
      };
    }),
  }));
}

function compartmentFormFromResponse(compartment: CheckTemplateCompartment): CompartmentFormState {
  return {
    clientKey: newCompartmentKey(),
    id: compartment.id,
    name: compartment.name,
    description: compartment.description ?? '',
    imageUrl: compartment.imageUrl ?? '',
    isHeader: compartment.isHeader ?? false,
    containerType: compartment.containerType ?? 'compartment',
    isSealed: compartment.isSealed ?? false,
    isInline: compartment.isInline ?? false,
    parentCompartmentId: compartment.parentCompartmentId ?? '',
    items: compartment.items.map(itemFormFromResponse),
  };
}

function compartmentCreateFromForm(comp: CompartmentFormState, sortOrder: number): CheckTemplateCompartmentCreate {
  return {
    name: comp.name,
    description: comp.description.trim() || undefined,
    sort_order: sortOrder,
    image_url: comp.imageUrl.trim() || undefined,
    is_header: comp.isHeader || undefined,
    container_type: comp.containerType || undefined,
    is_sealed: comp.isSealed,
    is_inline: comp.isInline || undefined,
    parent_compartment_id: comp.parentCompartmentId || undefined,
    items: comp.items.map((item, itemIdx) => itemCreateFromForm(item, itemIdx)),
  };
}

// ============================================================================
// Template Form State
// ============================================================================

interface TemplateFormState {
  name: string;
  description: string;
  checkTiming: 'start_of_shift' | 'end_of_shift';
  templateType: TemplateType;
  assignedPositions: string[];
  apparatusType: string;
  apparatusId: string;
  isActive: boolean;
}

function defaultTemplateForm(): TemplateFormState {
  return {
    name: '',
    description: '',
    checkTiming: 'start_of_shift',
    templateType: 'equipment',
    assignedPositions: [],
    apparatusType: '',
    apparatusId: '',
    isActive: false,
  };
}

// ============================================================================
// Sortable wrapper components (defined outside the main component so React
// sees a stable component type across re-renders — prevents input focus loss)
// ============================================================================

interface SortableItemWrapperProps {
  id: string;
  children: (opts: { listeners: Record<string, unknown> | undefined }) => React.ReactNode;
}

/**
 * The props that make a drag handle, for spreading on the handle alone.
 *
 * dnd-kit's attributes carry `role="button"`, `tabIndex`, `aria-disabled` and
 * `aria-roledescription="sortable"`. Spread on the row they were written for,
 * they turned a whole location — its name field, item box and every button —
 * into one "button", whose children ARIA treats as presentational, so a
 * screen reader could not reach the fields inside and every row cost an extra
 * Tab stop. The handle is already the thing the listeners are on.
 */
const handleProps = (
  attributes: Record<string, unknown>,
  listeners: Record<string, unknown> | undefined
): Record<string, unknown> => ({ ...attributes, ...(listeners ?? {}) });

const SortableItemWrapper: React.FC<SortableItemWrapperProps> = ({ id, children }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style}>
      {children({ listeners: handleProps({ ...attributes }, listeners) })}
    </div>
  );
};

interface SortableCompartmentWrapperProps {
  id: string;
  disabled?: boolean;
  children: (opts: {
    listeners: Record<string, unknown> | undefined;
    setNodeRef: React.Ref<HTMLDivElement>;
    style: React.CSSProperties;
  }) => React.ReactNode;
}

const SortableCompartmentWrapper: React.FC<SortableCompartmentWrapperProps> = ({ id, disabled = false, children }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <>
      {children({
        listeners: handleProps({ ...attributes }, listeners),
        setNodeRef,
        style,
      })}
    </>
  );
};

// ============================================================================
// Component
// ============================================================================

const EquipmentCheckTemplateBuilder: React.FC = () => {
  const { templateId } = useParams<{ templateId: string }>();
  const navigate = useNavigate();
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const isEditing = Boolean(templateId);
  // Writing to the catalog is a separate grant from building checklists, so a
  // scheduling officer without it is offered linking but not creation —
  // showing the affordance anyway would just produce a 403 they cannot act on.
  // Who may search and create in the gear and medical halves of the catalog —
  // shared with the department-wide link report.
  const {
    searchScope: catalogScope,
    canCreateGear: canManageInventory,
    canCreateMedical: canManageMedical,
  } = useChecklistCatalogAccess();
  // Only a saved compartment can carry a tag, so a new template has nothing
  // to ask about until it is saved.
  const { enabled: nfcEnabled } = useInventoryNfcEnabled(isEditing);
  const [nfcCompartment, setNfcCompartment] = useState<{ id: string; name: string } | null>(null);

  // State
  const [form, setForm] = useState<TemplateFormState>(defaultTemplateForm);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [compartments, setCompartments] = useState<CompartmentFormState[]>([]);
  const compartmentsRef = useRef(compartments);
  compartmentsRef.current = compartments;
  // ---------------------------------------------------------------------------
  // Outstanding-write tracking for compartments and items
  //
  // Invariant a subtree delete depends on: before its DELETE request is sent,
  // no id in that subtree (the compartment, every descendant compartment,
  // every item on any of them) may have an outstanding server write or an
  // unresolved local hierarchy change. Getting this wrong either loses an
  // edit the delete's cascade was never told about, or races a write against
  // a row the delete has already removed.
  //
  // "Outstanding server write" means present in autoSavePendingRef (a
  // debounce timer that has not fired yet) or autoSaveInFlightRef (a PATCH
  // already sent, not yet settled). A PATCH for an item is issued from
  // exactly three places -- a debounce timer firing on its own
  // (scheduleAutoSaveItem), the Save button's pre-save flush of whatever is
  // still pending (flushPendingAutoSaves), and Save's own per-item batch
  // (handleSave) -- and all three register the request into
  // autoSaveInFlightRef via registerInFlightSave before it goes out. A write
  // path that issues a PATCH without going through that helper is invisible
  // to a delete's quiescing step, no matter how carefully that step reads
  // the maps.
  //
  // "Unresolved local hierarchy change" means an id whose live
  // parentCompartmentId disagrees with savedParentByIdRef, the last-known-
  // server `id -> parentCompartmentId` shape. Compartments have no auto-save
  // path -- Save (and a bulk replace) are the only writers of
  // parent_compartment_id -- so a reparent (indent/outdent/the parent
  // picker) sits in exactly this kind of gap until one of them persists it.
  // savedParentByIdRef is refreshed by every path that persists a parent:
  // add/duplicate a compartment (immediately -- the backend assigns the
  // parent as part of that call), Save's own per-compartment batch (per
  // request that actually succeeded, even when a sibling request in the same
  // batch fails), and a bulk replace (rebuilt wholesale from the response,
  // since every id is new).
  //
  // A future write path for an item's fields or a compartment's parent must
  // register into these same maps rather than inventing its own tracking --
  // a second, uncoordinated map is how this invariant gets checked in one
  // place and violated in another.
  const savedParentByIdRef = useRef<Map<string, string>>(new Map());
  const itemMoveQueue = useRef<Promise<void>>(Promise.resolve());
  // Two guards, not one: adding a compartment and adding a section header are
  // separate buttons, and a shared flag would gray out one because the other
  // is mid-flight.
  const { busy: addingCompartment, run: runAddCompartment } = useSubmitGuard();
  const { busy: addingSection, run: runAddSection } = useSubmitGuard();
  const [expandedCompartments, setExpandedCompartments] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // Distinct from `saving`, which is UI-only (it starts *after* the pending-
  // edit flush and any publish-warnings confirmation, purely to drive the
  // Save/Publish buttons' spinner) and stays that way -- an existing test
  // depends on the field staying editable through that window. This flag
  // spans handleSave's entire async span, from its very first line to its
  // very last, and is the one deleteCompartment checks: see the invariant
  // comment on savedParentByIdRef above for why per-write registration alone
  // (registerInFlightSave) cannot close every gap on its own -- handleSave
  // itself is a sequence of awaited steps (flush, then, for a publish with
  // warnings, a user confirmation, then the update batch) with real gaps
  // between them where nothing has been registered into either tracking map
  // yet. A delete confirmed inside one of those gaps would see both maps
  // empty and proceed, only for handleSave's later batch to PATCH rows the
  // delete just removed. This flag is a superset of every one of those gaps
  // by construction, since it covers the whole function.
  const [saveOperationActive, setSaveOperationActive] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  /**
   * Whether this checklist has been live on crews' shifts during this visit —
   * loaded as published, or published here. Any edit to its contents takes it
   * back to draft on the server (the crew must not be handed a half-edited
   * list), which also takes it off every shift. Autosave then clears
   * `isDirty`, so without this nothing told the officer the crews had lost it.
   */
  const [wasLive, setWasLive] = useState(false);
  // Template metadata moved off the canvas into a right-side drawer: the
  // checklist is what the author came to build, and the metadata is answered
  // once. The blocker panel is what re-opens it when something is missing.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [rail, setRail] = useState<'blockers' | 'crew'>('blockers');
  // Between the phone layout and the width the rail earns, the blockers need a
  // surface of their own: the handoff's fallback for exactly this range.
  const [showBlockerSheet, setShowBlockerSheet] = useState(false);
  // One composer per location replaces the old quick-add / bulk-paste mode
  // toggle: the number of lines decides which behaviour applies.
  const [composeValues, setComposeValues] = useState<Record<string, string>>({});
  const [composeTypes, setComposeTypes] = useState<Record<string, CheckType>>({});
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [mobileEditor, setMobileEditor] = useState<{ compartmentKey: string; itemKey: string } | null>(null);
  const isLaptop = useMediaQuery('(min-width: 640px)');
  // The rail costs 344px, and below 1440 that leaves a canvas too narrow for an
  // item row to stay on one line — measured in the browser, not estimated: at
  // 1280 even a row with no type settings wrapped. Above it the rail sits
  // beside the canvas and every row fits; below it the checklist gets the full
  // width, and the blocker bar and the modal preview stand in for it.
  const isWideCanvas = useMediaQuery('(min-width: 1440px)');
  const [mobileSelectionLocations, setMobileSelectionLocations] = useState<Set<string>>(new Set());
  const [mobileAddLocations, setMobileAddLocations] = useState<Set<string>>(new Set());
  /**
   * Which location the phone action bar's "Add item" opens.
   *
   * The per-compartment add bar this replaced was `sticky bottom-0`, so CSS
   * gave it its target for free: whichever location was under the thumb owned
   * the bar. It was also unreachable — the bar sat at `z-20` beneath both this
   * action bar (`z-30`) and the 56px mobile bottom navigation (`z-50`), so the
   * button it held could not be tapped. One bottom surface has to carry the
   * action instead, and a viewport-fixed bar has no location of its own, so
   * the target is tracked: the last location the author expanded or added to.
   */
  const [mobileAddTargetKey, setMobileAddTargetKey] = useState<string>('');
  const [highlightedItemKeys, setHighlightedItemKeys] = useState<Set<string>>(new Set());

  // Bulk selection: per compartment, the keys of the ticked items. Keys, not
  // row positions: a delete, move or drag shifts positions under the ticks, and
  // a bulk Delete then took rows nobody had chosen.
  const [selectedItems, setSelectedItems] = useState<Record<string, Set<string>>>({});
  const actionBarRef = useRef<HTMLDivElement>(null);
  const [actionBarHeight, setActionBarHeight] = useState(0);
  // The sticky top bar wraps to two or three rows depending on width and
  // translated copy, so the rail's own sticky offset is measured rather than
  // guessed — a stale constant parks the rail's tab strip underneath it.
  const topBarRef = useRef<HTMLDivElement>(null);
  /** Where the sticky top bar ends: its own height plus the inset it sits at. */
  const [topBarHeight, setTopBarHeight] = useState(0);

  // Compartment keys whose storage-type selector is in free-text ("Custom…")
  // mode, so the text input stays visible even while the value is still blank.
  const [customContainerKeys, setCustomContainerKeys] = useState<Set<string>>(new Set());

  // Inline editing: which item key is being renamed inline
  const [inlineEditKey, setInlineEditKey] = useState<string | null>(null);
  const [inlineEditValue, setInlineEditValue] = useState('');
  const inlineInputRef = useRef<HTMLInputElement>(null);

  // Debounced item edits not yet sent. Keyed by item id, not a single shared
  // timer: a bulk action schedules one save per selected row, and a shared
  // timer made each row cancel the one before it. See the invariant comment
  // on savedParentByIdRef above for how this map and the one below are used
  // together.
  const autoSavePendingRef = useRef<
    Map<string, { timer: ReturnType<typeof setTimeout>; patch: Record<string, unknown> }>
  >(new Map());
  // Item PATCHes currently on the wire, keyed by item id. Populated only
  // through registerInFlightSave (below), never set directly, so every
  // write path stays visible to a subtree delete's quiescing step.
  const autoSaveInFlightRef = useRef<Map<string, Set<Promise<void>>>>(new Map());
  const autoSaveErrorRef = useRef(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const autoSaveFadeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Apparatus options for the dropdown
  const [apparatusOptions, setApparatusOptions] = useState<
    Array<{ id?: string; name: string; unit_number?: string; apparatus_type: string }>
  >([]);

  useEffect(() => {
    const loadApparatusOptions = async () => {
      try {
        const result = await schedulingService.getApparatusOptions();
        // A checklist can name only a full Apparatus record (the column is a
        // foreign key to apparatus.id). Basic apparatus and the onboarding
        // defaults were offered too, and choosing one failed the save — so a
        // department on basic apparatus writes checklists by type.
        setApparatusOptions(result.source === 'apparatus' ? result.options : []);
      } catch {
        // Non-critical — dropdown will just be empty
      }
    };
    void loadApparatusOptions();
  }, []);

  // ---------------------------------------------------------------------------
  // Load existing template
  // ---------------------------------------------------------------------------

  /** The truck the server has this checklist on; blank when trucks share it. */
  const savedApparatusIdRef = useRef('');
  /**
   * Dates and lots typed since another truck was chosen, by item id. Until
   * Save changes the truck the items still hold the old one's, so these wait.
   */
  const stockEditsRef = useRef<StockEdits>(new Map());

  const loadTemplate = useCallback(async (id: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const data: EquipmentCheckTemplate = await equipmentCheckService.getEquipmentCheckTemplate(id);
      setForm({
        name: data.name,
        description: data.description ?? '',
        checkTiming: data.checkTiming,
        templateType: data.templateType ?? 'equipment',
        assignedPositions: data.assignedPositions ?? [],
        apparatusType: data.apparatusType ?? '',
        apparatusId: data.apparatusId ?? '',
        isActive: data.isActive,
      });
      setWasLive(Boolean(data.isActive));

      const expanded = new Set<string>();
      const mapped: CompartmentFormState[] = (data.compartments ?? []).map((c) => {
        if (c.id) expanded.add(c.id);
        return {
          clientKey: newCompartmentKey(),
          id: c.id,
          name: c.name,
          description: c.description ?? '',
          imageUrl: c.imageUrl ?? '',
          isHeader: c.isHeader ?? false,
          containerType: c.containerType ?? 'compartment',
          isSealed: c.isSealed ?? false,
          isInline: c.isInline ?? false,
          parentCompartmentId: c.parentCompartmentId ?? '',
          items: (c.items ?? []).map((item) => ({
            clientKey: newItemKey(),
            id: item.id,
            name: item.name,
            description: item.description ?? '',
            checkType: item.checkType,
            isRequired: item.isRequired,
            requiredQuantity: item.requiredQuantity != null ? String(Number(item.requiredQuantity)) : '',
            expectedQuantity: item.expectedQuantity != null ? String(Number(item.expectedQuantity)) : '',
            criticalMinimumQuantity:
              item.criticalMinimumQuantity != null ? String(Number(item.criticalMinimumQuantity)) : '',
            countUnit: item.countUnit ?? '',
            minLevel: item.minLevel != null ? String(Number(item.minLevel)) : '',
            levelUnit: item.levelUnit ?? '',
            serialNumber: item.serialNumber ?? '',
            lotNumber: item.lotNumber ?? '',
            inventoryItemId: item.inventoryItemId ?? '',
            hasExpiration: item.hasExpiration,
            expirationDate: item.expirationDate ?? '',
            expirationWarningDays: String(item.expirationWarningDays ?? 30),
            imageUrl: item.imageUrl ?? '',
            datedPerTruck: item.datedPerTruck,
          })),
        };
      });
      savedApparatusIdRef.current = data.apparatusId ?? '';
      stockEditsRef.current.clear();
      setCompartments(mapped);
      setExpandedCompartments(expanded);
      savedParentByIdRef.current = buildParentByIdMap(mapped);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load template'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (templateId) {
      void loadTemplate(templateId);
    }
  }, [templateId, loadTemplate]);

  // ---------------------------------------------------------------------------
  // Unsaved changes warning (browser close + React Router navigation)
  // ---------------------------------------------------------------------------

  const offCrewShifts = Boolean(templateId) && wasLive && !form.isActive;

  useUnsavedChanges({
    hasChanges: isDirty || offCrewShifts,
    message: offCrewShifts
      ? 'This checklist is unpublished, so crews cannot see it until it is published again. Leave anyway?'
      : 'You have unsaved template changes. Are you sure you want to leave?',
  });

  const markDirty = useCallback(() => {
    setIsDirty(true);
  }, []);

  // ---------------------------------------------------------------------------
  // Template metadata helpers
  // ---------------------------------------------------------------------------

  /** The chosen truck, or none once the type no longer matches it. */
  const apparatusIdForType = (apparatusId: string, apparatusType: string): string => {
    const truck = apparatusOptions.find((option) => option.id === apparatusId);
    return truck && apparatusType && truck.apparatus_type !== apparatusType ? '' : apparatusId;
  };

  const updateForm = (patch: Partial<TemplateFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    markDirty();
  };

  const ensureDraftBeforeStructureEdit = useCallback((): Promise<void> => {
    if (!form.isActive || !templateId) return Promise.resolve();
    // The structural endpoint performs the database transition atomically with
    // its mutation. Reflect that contract immediately so navigation warns that
    // the edited checklist must be reviewed and published again.
    setForm((current) => ({ ...current, isActive: false }));
    markDirty();
    return Promise.resolve();
  }, [form.isActive, markDirty, templateId]);

  const togglePosition = (pos: string) => {
    setForm((prev) => {
      const current = prev.assignedPositions;
      const next = current.includes(pos) ? current.filter((p) => p !== pos) : [...current, pos];
      return { ...prev, assignedPositions: next };
    });
    // Every other field edit marks the form dirty; this one did not, so a
    // change to the position restriction alone left the unsaved-changes guard
    // believing there was nothing to save.
    markDirty();
  };

  // ---------------------------------------------------------------------------
  // Compartment helpers
  // ---------------------------------------------------------------------------

  /**
   * Open one location, and point the phone action bar's Add item at it.
   *
   * Every path that opens a single location goes through here. Updating the
   * target beside two hand-picked callers instead is what let `addCompartment`
   * create a location, expand it, and leave the bar adding to the previous
   * one — the same shape of defect twice, so the update belongs with the
   * expansion rather than at each call site.
   *
   * Bulk expansion (load, staged import, Expand all) deliberately does not
   * route through here: it opens no particular location, so there is nothing
   * for the bar to follow and the derived fallback stays right.
   */
  const openCompartment = (key: string) => {
    setExpandedCompartments((prev) => new Set(prev).add(key));
    setMobileAddTargetKey(key);
  };

  const toggleCompartmentExpanded = (key: string) => {
    if (expandedCompartments.has(key)) {
      setExpandedCompartments((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      return;
    }
    openCompartment(key);
  };

  /**
   * Open whichever surface adds an item to this location.
   *
   * The composer is laptop-only and the sheet is phone-only, so "add an item
   * here" is two different elements depending on the width. Both the row's own
   * button and the blocker that names the empty location route through here so
   * they cannot drift apart.
   */
  const openAddSurface = (key: string) => {
    openCompartment(key);
    if (!isLaptop) {
      setMobileAddLocations((previous) => new Set(previous).add(key));
      // Focus explicitly rather than leaning on the composer's `autoFocus`,
      // which only fires on mount. Re-opening a location whose composer is
      // already open leaves the tapped control holding focus, so the second
      // tap of the action bar's Add item did nothing visible and the author
      // had to find the field themselves.
      window.setTimeout(() => document.getElementById(`quick-add-${key}`)?.focus(), 0);
      return;
    }
    window.setTimeout(() => document.getElementById(`compose-${key}`)?.focus(), 0);
  };

  const addCompartment = (parentCompartmentId = '') =>
    runAddCompartment(async () => {
      if (!templateId) {
        // For new templates not yet saved, add locally
        const comp = emptyCompartment();
        comp.parentCompartmentId = parentCompartmentId;
        setCompartments((prev) => [...prev, comp]);
        openCompartment(comp.clientKey);
        return;
      }

      try {
        const payload: CheckTemplateCompartmentCreate = {
          name: 'New Compartment',
          sort_order: compartments.length,
          container_type: 'compartment',
          ...(parentCompartmentId ? { parent_compartment_id: parentCompartmentId } : {}),
        };
        await ensureDraftBeforeStructureEdit();
        const created = await equipmentCheckService.addCompartment(templateId, payload);
        const comp: CompartmentFormState = {
          clientKey: newCompartmentKey(),
          id: created.id,
          name: created.name,
          description: created.description ?? '',
          imageUrl: created.imageUrl ?? '',
          isHeader: false,
          containerType: created.containerType ?? 'compartment',
          isSealed: created.isSealed ?? false,
          isInline: false,
          parentCompartmentId: created.parentCompartmentId ?? '',
          items: [],
        };
        savedParentByIdRef.current.set(created.id, comp.parentCompartmentId);
        setCompartments((prev) => [...prev, comp]);
        openCompartment(created.id);
        toast.success('Compartment added');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to add compartment'));
      }
    });

  const addSectionHeader = () =>
    runAddSection(async () => {
      if (!templateId) {
        const comp: CompartmentFormState = {
          ...emptyCompartment(),
          name: 'Section Header',
          isHeader: true,
        };
        setCompartments((prev) => [...prev, comp]);
        return;
      }

      try {
        const payload: CheckTemplateCompartmentCreate = {
          name: 'Section Header',
          sort_order: compartments.length,
          is_header: true,
        };
        await ensureDraftBeforeStructureEdit();
        const created = await equipmentCheckService.addCompartment(templateId, payload);
        const comp: CompartmentFormState = {
          clientKey: newCompartmentKey(),
          id: created.id,
          name: created.name,
          description: created.description ?? '',
          imageUrl: created.imageUrl ?? '',
          isHeader: true,
          containerType: created.containerType ?? 'compartment',
          isSealed: created.isSealed ?? false,
          isInline: false,
          parentCompartmentId: created.parentCompartmentId ?? '',
          items: [],
        };
        savedParentByIdRef.current.set(created.id, comp.parentCompartmentId);
        setCompartments((prev) => [...prev, comp]);
        toast.success('Section header added');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to add section header'));
      }
    });

  /**
   * Put a group for items placed directly on the checklist at a spot between
   * top-level rows, or reuse one already there.
   *
   * Two groups side by side would read as one list on every crew screen while
   * being two things to drag in the builder, so a neighbouring group is used
   * instead — the one above first, since its items end exactly at this spot.
   * Resolves to the key of the group to add into.
   */
  const placeInlineGroup = async (rootIndex: number): Promise<string | null> => {
    const roots = orderedCompartments.filter(({ depth }) => depth === 0).map(({ comp }) => comp);
    const adjacent = [roots[rootIndex - 1], roots[rootIndex]].find((candidate) => candidate?.isInline);
    if (adjacent) return adjacent.id ?? adjacent.clientKey;

    const group = emptyInlineGroup();
    if (!templateId) {
      setCompartments((prev) => insertRootAt(prev, group, rootIndex));
      return group.clientKey;
    }
    try {
      await ensureDraftBeforeStructureEdit();
      const created = await equipmentCheckService.addCompartment(templateId, {
        name: '',
        is_inline: true,
        sort_order: compartments.length,
      });
      const saved: CompartmentFormState = { ...group, id: created.id };
      savedParentByIdRef.current.set(created.id, '');
      // The server appends; one reorder puts it where it was asked for. If
      // that fails the group still exists, at the bottom, which is said.
      try {
        await equipmentCheckService.reorderCompartments(
          templateId,
          orderedCompartmentIds(insertRootAt(compartmentsRef.current, saved, rootIndex))
        );
        setCompartments((prev) => insertRootAt(prev, saved, rootIndex));
      } catch {
        setCompartments((prev) => [...prev, saved]);
        toast.error('Added at the bottom of the checklist. Drag it to where it belongs.');
      }
      return created.id;
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to add a place for items'));
      return null;
    }
  };

  const addItemHere = (rootIndex: number) =>
    runAddCompartment(async () => {
      const key = await placeInlineGroup(rootIndex);
      if (!key) return;
      // After the commit, so the composer it focuses exists.
      window.setTimeout(() => openAddSurface(key), 0);
      markDirty();
    });

  const updateCompartmentField = (idx: number, patch: Partial<CompartmentFormState>) => {
    setCompartments((prev) => {
      const next = [...prev];
      const existing = next[idx];
      if (!existing) return prev;
      next[idx] = { ...existing, ...patch };
      return next;
    });
    markDirty();
  };

  /**
   * Change one location's items, found by key against the current state.
   *
   * For every write that lands after an await: a position or an `items` array
   * read before the request would put back what was there then, dropping
   * anything added or typed while the server was answering.
   */
  const updateItemsByKey = (compartmentKey: string, change: (items: ItemFormState[]) => ItemFormState[]) => {
    setCompartments((prev) =>
      prev.map((comp) =>
        (comp.id ?? comp.clientKey) === compartmentKey ? { ...comp, items: change(comp.items) } : comp
      )
    );
    markDirty();
  };

  /**
   * Stop every outstanding save for items about to be deleted.
   *
   * Pending edits are cancelled first, before anything is awaited, so no timer
   * can fire into the gap; then whatever is already on the wire is waited out.
   * Returns the cancelled edits, to be re-armed if the delete does not happen.
   */
  const quiesceItemSaves = async (itemIds: string[]): Promise<Array<[string, Record<string, unknown>]>> => {
    const captured: Array<[string, Record<string, unknown>]> = [];
    for (const itemId of itemIds) {
      const pending = autoSavePendingRef.current.get(itemId);
      if (!pending) continue;
      clearTimeout(pending.timer);
      autoSavePendingRef.current.delete(itemId);
      captured.push([itemId, pending.patch]);
    }
    const inFlight = itemIds.flatMap((itemId) => [...(autoSaveInFlightRef.current.get(itemId) ?? [])]);
    if (inFlight.length > 0) await Promise.all(inFlight);
    return captured;
  };

  const rearmItemSaves = (captured: Array<[string, Record<string, unknown>]>) => {
    for (const [itemId, patch] of captured) scheduleAutoSaveItem(itemId, patch, { asFallback: true });
  };

  const deleteCompartment = async (idx: number) => {
    const comp = compartments[idx];
    if (!comp) return;

    // Blocks for the whole span of a Save, not just the moments this file's
    // per-write registration (registerInFlightSave) can see. handleSave is
    // itself a sequence of awaited steps -- flush pending edits, possibly wait
    // on a publish-warnings confirmation, then a Promise.allSettled batch of
    // compartment/item PATCHes -- with real gaps between them where a request
    // has resolved (or hasn't been issued yet) and so is invisible to both
    // autoSavePendingRef and autoSaveInFlightRef. A delete confirmed inside
    // one of those gaps would see both maps empty and proceed immediately,
    // only for handleSave's later steps to PATCH rows the delete just
    // removed. saveOperationActive spans the entire handleSave call by
    // construction (see its declaration above), so checking it here closes
    // every such gap at once rather than needing a fifth per-step
    // registration point. The delete buttons are also disabled while this is
    // true (belt-and-suspenders for the normal click path); this check is the
    // one thing every path -- including a future delete affordance that
    // forgets to wire up `disabled` -- actually depends on.
    if (saveOperationActive) {
      toast.error('A save is in progress. Wait for it to finish, then try deleting again.');
      return;
    }

    // The backend cascade-deletes the whole subtree, not just this row -- the
    // confirmation and the local-state removal both have to account for
    // every descendant, or the count undersells what's being destroyed and
    // deleted descendants linger as orphaned "top-level" rows whose ids 404
    // on the next Save.
    const descendantIds = descendantCompartmentIds(compartments, comp.id);

    // descendantIds above is computed from *this screen's* current
    // hierarchy, which can disagree with what the backend still has --
    // reparenting (indent/outdent/the parent picker) has no auto-save path;
    // Save is the only writer of parent_compartment_id. If a descendant was
    // reparented OUT of this subtree in unsaved local state, the
    // confirmation and local removal below would correctly leave it alone --
    // but the backend's cascade, still seeing the old parent_compartment_id,
    // destroys it anyway, silently losing whatever the user was in the
    // middle of saving. The inverse (reparented IN, unsaved) would remove it
    // from this screen while the backend leaves it alive elsewhere,
    // untouched. Comparing the live computation against the last-known-
    // server subtree (savedParentByIdRef) catches both directions and blocks
    // rather than risks either.
    if (comp.id) {
      const serverDescendantIds = descendantIdsFromParentMap(savedParentByIdRef.current, comp.id);
      const knownIds = new Set(
        [...serverDescendantIds, ...descendantIds].filter((id) => savedParentByIdRef.current.has(id))
      );
      const hasPendingReparent = [...knownIds].some((id) => serverDescendantIds.has(id) !== descendantIds.has(id));
      if (hasPendingReparent) {
        toast.error(
          'This compartment’s hierarchy has unsaved changes that would affect what gets deleted. Save the template, then delete this compartment.'
        );
        return;
      }
    }

    const descendantComps = compartments.filter((c) => c.id !== undefined && descendantIds.has(c.id));
    const totalItems = comp.items.length + descendantComps.reduce((sum, c) => sum + c.items.length, 0);
    const label = comp.name || 'Untitled Compartment';
    const subtreeNote =
      descendantComps.length > 0
        ? ` and ${descendantComps.length} nested compartment${descendantComps.length !== 1 ? 's' : ''}`
        : '';
    const msg =
      totalItems > 0
        ? `Delete “${label}”${subtreeNote} and ${totalItems} item${totalItems !== 1 ? 's' : ''} total? This cannot be undone.`
        : `Delete “${label}”${subtreeNote}? This cannot be undone.`;
    if (!(await confirm({ title: 'Delete compartment', message: msg, confirmLabel: 'Delete', cancelLabel: 'Keep it' })))
      return;

    // The backend delete is about to remove every item in this subtree too,
    // and nothing touching a doomed item may still be running once the
    // DELETE is sent -- a write that settles after it would either report
    // "Save failed" for a row already gone, or race the DELETE to the
    // server outright. That means quiescing both halves of the outstanding-
    // write invariant (see the comment on savedParentByIdRef above), and
    // quiescing the pending half *synchronously, before the delete request
    // is even created*: awaiting anything between the capture and the
    // request leaves a window for a timer to fire mid-flight and start a
    // PATCH the capture loop already considers cancelled.
    const doomedItemIds = [...comp.items, ...descendantComps.flatMap((c) => c.items)]
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id));
    const capturedAutoSaves: Array<[string, Record<string, unknown>]> = [];
    for (const itemId of doomedItemIds) {
      const pending = autoSavePendingRef.current.get(itemId);
      if (pending) {
        clearTimeout(pending.timer);
        autoSavePendingRef.current.delete(itemId);
        capturedAutoSaves.push([itemId, pending.patch]);
      }
    }

    // A timer that fired before this point -- e.g. the user left the
    // confirmation dialog above open past the debounce window -- has
    // already left autoSavePendingRef and moved into autoSaveInFlightRef,
    // where its PATCH (or the Save button's own flush of it) is already on
    // the wire. Every write path registers there through
    // registerInFlightSave, so waiting on it here covers all of them
    // uniformly. The request's own error handling already swallows a
    // rejection (it only flags autoSaveErrorRef), so this can never itself
    // reject and abort the delete.
    const doomedInFlight = doomedItemIds.flatMap((itemId) => [...(autoSaveInFlightRef.current.get(itemId) ?? [])]);
    if (doomedInFlight.length > 0) await Promise.all(doomedInFlight);

    if (comp.id) {
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.deleteCompartment(comp.id);
        toast.success('Compartment deleted');
      } catch (err: unknown) {
        // The compartment (and these items) are still live -- re-arm rather
        // than let the captured edits vanish.
        for (const [itemId, patch] of capturedAutoSaves) {
          scheduleAutoSaveItem(itemId, patch, { asFallback: true });
        }
        toast.error(getErrorMessage(err, 'Failed to delete compartment'));
        return;
      }
    }
    settleAutoSaveStatus();

    // savedParentByIdRef must drop every id this delete just removed, or a
    // *second* delete of a still-surviving ancestor -- in the same session,
    // no reload in between -- compares its live subtree against a
    // server-truth map that still lists the already-deleted rows as
    // descendants. That permanent mismatch trips the pending-reparent guard
    // above for a delete with nothing pending at all, blocking every further
    // compartment delete until the page reloads.
    if (comp.id) savedParentByIdRef.current.delete(comp.id);
    for (const id of descendantIds) savedParentByIdRef.current.delete(id);

    setCompartments((prev) => prev.filter((c, i) => i !== idx && !(c.id !== undefined && descendantIds.has(c.id))));
    markDirty();
  };

  const duplicateCompartment = async (idx: number) => {
    const comp = compartments[idx];
    if (!comp) return;

    let copy: CompartmentFormState = {
      clientKey: newCompartmentKey(),
      name: `${comp.name} (copy)`,
      description: comp.description,
      imageUrl: comp.imageUrl,
      isHeader: comp.isHeader,
      containerType: comp.containerType,
      isSealed: comp.isSealed,
      isInline: comp.isInline,
      parentCompartmentId: comp.parentCompartmentId,
      items: comp.items.map(({ id: _discardId, ...rest }) => ({ ...rest, clientKey: newItemKey() })),
    };
    // The server copies the locations inside this one as well.
    let nested: CompartmentFormState[] = [];
    if (comp.id) {
      try {
        await ensureDraftBeforeStructureEdit();
        const cloned = await equipmentCheckService.cloneCompartment(comp.id, idx + 1);
        copy = compartmentFormFromResponse(cloned);
        nested = (cloned.nested ?? []).map(compartmentFormFromResponse);
        for (const added of [copy, ...nested]) {
          if (added.id) savedParentByIdRef.current.set(added.id, added.parentCompartmentId);
        }
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to duplicate compartment'));
        return;
      }
    }
    setCompartments((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, copy, ...nested);
      return next;
    });
    // `id ?? clientKey`, matching getCompKey: a clone of a SAVED location comes
    // back from compartmentFormFromResponse with a server id and a fresh
    // clientKey, and the row renders under the id. Passing the clientKey names
    // a location that does not exist, so the clone opened collapsed (that half
    // predates the action bar) and the bar's target falls through to the last
    // location instead of the copy just made.
    openCompartment(copy.id ?? copy.clientKey);
    toast.success(comp.id ? `“${copy.name}” added` : 'Draft compartment duplicated');
    if (!comp.id) markDirty();
  };

  // ---------------------------------------------------------------------------
  // Item helpers
  // ---------------------------------------------------------------------------

  const addHeader = async (compartmentIdx: number) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;

    if (comp.id) {
      try {
        const payload: CheckTemplateItemCreate = {
          name: 'Section Header',
          sort_order: comp.items.length,
          check_type: 'header',
          is_required: false,
        };
        await ensureDraftBeforeStructureEdit();
        const created = await equipmentCheckService.addCheckItem(comp.id, payload);
        const item: ItemFormState = {
          clientKey: newItemKey(),
          id: created.id,
          name: created.name,
          description: created.description ?? '',
          checkType: 'header',
          isRequired: false,
          requiredQuantity: '',
          expectedQuantity: '',
          criticalMinimumQuantity: '',
          countUnit: '',
          minLevel: '',
          levelUnit: '',
          serialNumber: '',
          lotNumber: '',
          hasExpiration: false,
          expirationDate: '',
          expirationWarningDays: '30',
          imageUrl: '',
        };
        updateItemsByKey(comp.id, (items) => [...items, item]);
        toast.success('Header added');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to add header'));
      }
    } else {
      updateCompartmentField(compartmentIdx, {
        items: [...comp.items, { ...emptyItem(), name: 'Section Header', checkType: 'header', isRequired: false }],
      });
    }
  };

  const updateItemField = (compartmentIdx: number, itemIdx: number, patch: Partial<ItemFormState>) => {
    setCompartments((prev) => {
      const next = [...prev];
      const comp = next[compartmentIdx];
      if (!comp) return prev;
      const items = [...comp.items];
      const existing = items[itemIdx];
      if (!existing) return prev;
      items[itemIdx] = { ...existing, ...patch };
      next[compartmentIdx] = { ...comp, items };
      return next;
    });
    markDirty();
  };

  /**
   * Remove a group of items placed directly on the checklist once nothing is
   * left in it.
   *
   * Such a group has no heading, so once emptied an author has nothing to
   * find it by, and item edits autosave — Save, which also drops empty groups,
   * may never be pressed. Skipped while a Save is running: that Save drops it
   * anyway, and deleting under it is the race `deleteCompartment` guards
   * against. If the server delete fails the group stays, and the next Save
   * drops it.
   */
  const dropEmptyInlineGroup = async (compartmentKey: string) => {
    // Let the removal that emptied it commit before reading the snapshot.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    const comp = compartmentsRef.current.find((candidate) => (candidate.id ?? candidate.clientKey) === compartmentKey);
    if (!comp || !isEmptyInlineGroup(comp) || saveOperationActive) return;
    if (comp.id && isEditing) {
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.deleteCompartment(comp.id);
        savedParentByIdRef.current.delete(comp.id);
      } catch {
        return;
      }
    }
    setCompartments((prev) => prev.filter((candidate) => (candidate.id ?? candidate.clientKey) !== compartmentKey));
  };

  /** Works lines that were "is it on the truck?" checks before Present existed. */
  const legacyPresentLines = compartments.flatMap((comp, compIdx) =>
    comp.items.flatMap((item, itemIdx) => (wasLegacyPresentCheck(item) ? [{ compIdx, itemIdx, item }] : []))
  );

  /**
   * Switch every such line to Present in one step.
   *
   * Only lines the migration marked, never an arbitrary Works line: "does it
   * work" and "is it there" are different questions, and guessing from a name
   * would turn a function test into a presence one without anyone asking. The
   * instruction stays on the line — it still reads correctly under Present.
   */
  const convertLegacyPresentLines = async () => {
    const lines = legacyPresentLines;
    if (lines.length === 0) return;
    const shown = lines.slice(0, 8).map(({ item }) => item.name || 'Untitled item');
    const more = lines.length - shown.length;
    if (
      !(await confirm({
        title: `Switch ${String(lines.length)} line${lines.length === 1 ? '' : 's'} to Present?`,
        message: `These Works lines ask the crew to confirm the item is in place. As Present lines the crew answers Present or Absent, and Absent fails the line without a note.\n\n${shown.join('\n')}${more > 0 ? `\nand ${String(more)} more` : ''}`,
        confirmLabel: 'Switch to Present',
        cancelLabel: 'Leave them',
      }))
    )
      return;
    for (const { compIdx, itemIdx } of lines) {
      updateItemFieldWithAutoSave(compIdx, itemIdx, { checkType: CheckType.PRESENCE });
    }
    toast.success(`Switched ${String(lines.length)} line${lines.length === 1 ? '' : 's'} to Present`);
  };

  const deleteItem = async (compartmentIdx: number, itemIdx: number) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const item = comp.items[itemIdx];
    if (!item) return;

    const label = item.name || 'Untitled Item';
    if (
      !(await confirm({
        title: 'Delete item',
        message: `Delete “${label}”? This cannot be undone.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;

    if (saveOperationActive) {
      toast.error('A save is in progress. Wait for it to finish, then try deleting again.');
      return;
    }

    if (item.id) {
      const cancelledEdits = await quiesceItemSaves([item.id]);
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.deleteCheckItem(item.id);
        toast.success('Item deleted');
      } catch (err: unknown) {
        rearmItemSaves(cancelledEdits);
        toast.error(getErrorMessage(err, 'Failed to delete item'));
        return;
      }
      if (cancelledEdits.length > 0) settleAutoSaveStatus();
    }

    const compKey = comp.id ?? comp.clientKey;
    const removedKey = itemKeyOf(item);
    updateItemsByKey(compKey, (items) => items.filter((entry) => itemKeyOf(entry) !== removedKey));
    // Does nothing unless this emptied a group placed directly on the checklist.
    if (comp.isInline) await dropEmptyInlineGroup(compKey);
  };

  const duplicateItem = async (compartmentIdx: number, itemIdx: number) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const item = comp.items[itemIdx];
    if (!item) return;

    let copy: ItemFormState;
    if (comp.id && item.id) {
      try {
        await ensureDraftBeforeStructureEdit();
        const created = await equipmentCheckService.addCheckItem(
          comp.id,
          itemCreateFromForm(item, itemIdx + 1, `${item.name} (copy)`)
        );
        copy = itemFormFromResponse(created);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to duplicate item'));
        return;
      }
    } else {
      const { id: _discardId, ...rest } = item;
      copy = { ...rest, clientKey: newItemKey(), name: `${item.name} (copy)` };
    }
    const compKey = comp.id ?? comp.clientKey;
    const originalKey = itemKeyOf(item);
    const insertCopy = (items: ItemFormState[]) => {
      const at = items.findIndex((entry) => itemKeyOf(entry) === originalKey);
      const next = [...items];
      next.splice(at === -1 ? next.length : at + 1, 0, copy);
      return next;
    };
    const currentItems = compartmentsRef.current.find((entry) => (entry.id ?? entry.clientKey) === compKey)?.items;
    const updatedItems = insertCopy(currentItems ?? comp.items);
    setCompartments((prev) =>
      prev.map((entry) =>
        (entry.id ?? entry.clientKey) === compKey ? { ...entry, items: insertCopy(entry.items) } : entry
      )
    );
    if (comp.id && item.id) {
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.reorderItems(
          comp.id,
          updatedItems.map((entry) => entry.id).filter((id): id is string => Boolean(id))
        );
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Item was copied, but its order could not be saved'));
        return;
      }
    }
    toast.success(item.id ? `“${copy.name}” added` : 'Draft item duplicated');
  };

  // ---------------------------------------------------------------------------
  // Move item up/down within a compartment
  // ---------------------------------------------------------------------------

  const moveItem = async (compartmentIdx: number, itemIdx: number, direction: 'up' | 'down') => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const item = comp.items[itemIdx];
    if (!item) return;
    const newIdx = direction === 'up' ? itemIdx - 1 : itemIdx + 1;
    if (newIdx < 0 || newIdx >= comp.items.length) return;

    const applyMove = () =>
      setCompartments((prev) => {
        const next = [...prev];
        const currentCompIdx = next.findIndex((candidate) => candidate.clientKey === comp.clientKey);
        const c = next[currentCompIdx];
        if (!c) return prev;
        const currentItemIdx = c.items.findIndex((candidate) => candidate.clientKey === item.clientKey);
        const targetIdx = direction === 'up' ? currentItemIdx - 1 : currentItemIdx + 1;
        if (currentItemIdx < 0 || targetIdx < 0 || targetIdx >= c.items.length) return prev;
        const items = [...c.items];
        const [moved] = items.splice(currentItemIdx, 1);
        if (!moved) return prev;
        items.splice(targetIdx, 0, moved);
        next[currentCompIdx] = { ...c, items };
        return next;
      });

    if (isEditing && comp.id) {
      const reorderedItems = [...comp.items];
      const [movedItem] = reorderedItems.splice(itemIdx, 1);
      if (movedItem) reorderedItems.splice(newIdx, 0, movedItem);
      const savedIds = reorderedItems.map((item) => item.id).filter((id): id is string => Boolean(id));
      if (savedIds.length > 0) {
        try {
          await ensureDraftBeforeStructureEdit();
          await equipmentCheckService.reorderItems(comp.id, savedIds);
        } catch {
          setExpandedItems((prev) => new Set(prev).add(item.id ?? item.clientKey));
          toast.error(`Could not reorder “${item.name || 'item'}.” Its original order was restored.`);
          return;
        }
      }
    }
    applyMove();
    markDirty();
  };

  const moveItemToCompartment = async (fromCompIdx: number, itemIdx: number, toCompIdx: number) => {
    if (fromCompIdx === toCompIdx) return;
    const toComp = compartments[toCompIdx];
    if (!toComp) return;
    await moveItemToKey(fromCompIdx, itemIdx, toComp.id ?? toComp.clientKey);
  };

  /**
   * "Directly on the checklist", for a checklist with no such group yet: one
   * is made at the bottom — where an item taken out of a location is easiest
   * to find again — and the item moves into it.
   */
  const moveItemsToChecklist = async (fromCompIdx: number, itemIdxs: number[]) => {
    const roots = orderedCompartments.filter(({ depth }) => depth === 0).length;
    const key = await placeInlineGroup(roots);
    if (!key) return;
    // The group has to be committed before the move can resolve it.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    for (const itemIdx of itemIdxs) await moveItemToKey(fromCompIdx, itemIdx, key);
  };

  /** Whether a "Directly on the checklist" destination has to be offered as new. */
  const hasInlineGroup = compartments.some((candidate) => candidate.isInline && !candidate.parentCompartmentId);

  const moveItemToKey = async (fromCompIdx: number, itemIdx: number, destinationKey: string) => {
    const fromComp = compartments[fromCompIdx];
    if (!fromComp) return;

    const item = fromComp.items[itemIdx];
    if (!item) return;
    const itemKey = item.id ?? item.clientKey;

    const persistAndApply = async () => {
      const current = compartmentsRef.current;
      const currentSourceIdx = current.findIndex((candidate) =>
        candidate.items.some((candidateItem) => (candidateItem.id ?? candidateItem.clientKey) === itemKey)
      );
      const currentDestinationIdx = current.findIndex(
        (candidate) => (candidate.id ?? candidate.clientKey) === destinationKey
      );
      const currentSource = current[currentSourceIdx];
      const currentDestination = current[currentDestinationIdx];
      const currentItem = currentSource?.items.find((candidate) => (candidate.id ?? candidate.clientKey) === itemKey);
      if (!currentSource || !currentDestination || !currentItem || currentSourceIdx === currentDestinationIdx) return;

      if (isEditing && currentItem.id && currentDestination.id) {
        try {
          await ensureDraftBeforeStructureEdit();
          await equipmentCheckService.updateCheckItem(currentItem.id, {
            compartment_id: currentDestination.id,
            sort_order: currentDestination.items.length,
          });
        } catch {
          setExpandedItems((prev) => new Set(prev).add(itemKey));
          window.setTimeout(() => document.getElementById(`item-row-${itemKey}`)?.focus());
          toast.error(`Could not move “${currentItem.name || 'item'}.” Its original location was restored.`);
          return;
        }
      }

      setCompartments((prev) => {
        const sourceIdx = prev.findIndex((candidate) =>
          candidate.items.some((candidateItem) => (candidateItem.id ?? candidateItem.clientKey) === itemKey)
        );
        const destinationIdx = prev.findIndex((candidate) => (candidate.id ?? candidate.clientKey) === destinationKey);
        const source = prev[sourceIdx];
        const destination = prev[destinationIdx];
        const movedItem = source?.items.find((candidate) => (candidate.id ?? candidate.clientKey) === itemKey);
        if (!source || !destination || !movedItem || sourceIdx === destinationIdx) return prev;

        const next = [...prev];
        next[sourceIdx] = {
          ...source,
          items: source.items.filter((candidate) => (candidate.id ?? candidate.clientKey) !== itemKey),
        };
        next[destinationIdx] = { ...destination, items: [...destination.items, movedItem] };
        return next;
      });
      // The queue must not calculate the next destination position until
      // React has committed this functional update and refreshed the snapshot.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      markDirty();
      toast.success(
        currentDestination.isInline
          ? `Moved “${currentItem.name || 'item'}” directly onto the checklist`
          : `Moved “${currentItem.name || 'item'}” to ${currentDestination.name || 'compartment'}`
      );
      if (currentSource.isInline) await dropEmptyInlineGroup(currentSource.id ?? currentSource.clientKey);
    };

    const queuedMove = itemMoveQueue.current.then(persistAndApply);
    itemMoveQueue.current = queuedMove.catch(() => undefined);
    await queuedMove;
  };

  // ---------------------------------------------------------------------------
  // Move compartment up/down
  // ---------------------------------------------------------------------------

  const moveCompartment = async (idx: number, direction: 'up' | 'down') => {
    const id = compartments[idx]?.id;
    // Unsaved records have no stable identity and therefore cannot be safely
    // represented in the reorder API. Save the template before reordering.
    if (!id) return;
    const reordered = moveCompartmentInTree(compartments, id, direction);
    if (isEditing && templateId) {
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.reorderCompartments(templateId, orderedCompartmentIds(reordered));
      } catch {
        toast.error('Could not reorder compartment. Its original order was restored.');
        return;
      }
    }
    setCompartments((prev) => moveCompartmentInTree(prev, id, direction));
    markDirty();
  };

  // ---------------------------------------------------------------------------
  // Bulk selection helpers
  // ---------------------------------------------------------------------------

  /**
   * The per-compartment key for expansion, selection and composer state.
   *
   * `clientKey`, not the array index: an index moves when a row above it does,
   * and `addCompartment` expands a new local compartment by its clientKey —
   * which an index-based key never matched, so a location added to an unsaved
   * template opened collapsed with its composer out of reach.
   */
  const getCompKey = (idx: number) => {
    const comp = compartments[idx];
    return comp ? (comp.id ?? comp.clientKey) : `comp-${idx}`;
  };

  /** Rows of a location that are ticked now, in list order. */
  const selectedIndices = (compartmentIdx: number): number[] => {
    const ticked = selectedItems[getCompKey(compartmentIdx)];
    if (!ticked) return [];
    return (compartments[compartmentIdx]?.items ?? []).flatMap((item, index) =>
      ticked.has(itemKeyOf(item)) ? [index] : []
    );
  };

  const allSelectedRequired = (compartmentIdx: number): boolean => {
    const selected = selectedIndices(compartmentIdx);
    return selected.length > 0 && selected.every((index) => compartments[compartmentIdx]?.items[index]?.isRequired);
  };

  const toggleItemSelection = (compartmentIdx: number, itemIdx: number) => {
    const key = getCompKey(compartmentIdx);
    const item = compartments[compartmentIdx]?.items[itemIdx];
    if (!item) return;
    const itemKey = itemKeyOf(item);
    setSelectedItems((prev) => {
      const current = new Set(prev[key] ?? []);
      if (current.has(itemKey)) {
        current.delete(itemKey);
      } else {
        current.add(itemKey);
      }
      return { ...prev, [key]: current };
    });
  };

  const selectAllItems = (compartmentIdx: number) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const key = getCompKey(compartmentIdx);
    const allKeys = new Set(comp.items.filter((item) => !item.saveStatus).map(itemKeyOf));
    setSelectedItems((prev) => ({ ...prev, [key]: allKeys }));
  };

  const deselectAllItems = (compartmentIdx: number) => {
    const key = getCompKey(compartmentIdx);
    setSelectedItems((prev) => ({ ...prev, [key]: new Set<string>() }));
  };

  const setMobileSelectionMode = (compartmentIdx: number, active: boolean) => {
    const key = getCompKey(compartmentIdx);
    setMobileSelectionLocations((previous) => {
      const next = new Set(previous);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
    if (!active) deselectAllItems(compartmentIdx);
  };

  const getSelectedCount = (compartmentIdx: number): number => selectedIndices(compartmentIdx).length;

  const bulkDeleteIdempotencyKeys = useRef<Record<string, { key: string; payload: string }>>({});

  const deleteSelectedItems = async (compartmentIdx: number) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const key = getCompKey(compartmentIdx);
    const selected = selectedIndices(compartmentIdx).flatMap((index) => comp.items[index] ?? []);
    const count = selected.length;
    if (count === 0) return;

    if (
      !(await confirm({
        title: 'Delete selected items',
        message: `Delete ${count} selected item${count !== 1 ? 's' : ''}? This cannot be undone.`,
        confirmLabel: `Delete ${String(count)}`,
        cancelLabel: 'Keep them',
      }))
    )
      return;

    if (!comp.id) {
      // Nothing here has reached the server yet, so there is nothing to ask it.
      const removedKeys = new Set(selected.map(itemKeyOf));
      updateItemsByKey(key, (items) => items.filter((item) => !removedKeys.has(itemKeyOf(item))));
      deselectAllItems(compartmentIdx);
      toast.success(`Deleted ${count} item${count !== 1 ? 's' : ''}`);
      if (comp.isInline) await dropEmptyInlineGroup(key);
      return;
    }

    if (saveOperationActive) {
      toast.error('A save is in progress. Wait for it to finish, then try deleting again.');
      return;
    }

    const itemIds = selected.map((item) => item.id).filter((id): id is string => Boolean(id));
    if (itemIds.length !== count) {
      toast.error('Selected items must be saved before they can be deleted');
      return;
    }

    const cancelledEdits = await quiesceItemSaves(itemIds);
    try {
      const payload = JSON.stringify(itemIds);
      const previousRequest = bulkDeleteIdempotencyKeys.current[key];
      const idempotencyKey = previousRequest?.payload === payload ? previousRequest.key : crypto.randomUUID();
      bulkDeleteIdempotencyKeys.current[key] = { key: idempotencyKey, payload };
      await ensureDraftBeforeStructureEdit();
      const result = await equipmentCheckService.deleteCheckItemsBulk(comp.id, itemIds, idempotencyKey);
      const requestedIds = new Set(itemIds);
      const deletedIds = new Set(result.deletedItemIds.filter((itemId) => requestedIds.has(itemId)));
      updateItemsByKey(key, (items) => items.filter((item) => !item.id || !deletedIds.has(item.id)));
      setSelectedItems((prev) => ({
        ...prev,
        [key]: new Set(itemIds.filter((itemId) => !deletedIds.has(itemId))),
      }));
      rearmItemSaves(cancelledEdits.filter(([itemId]) => !deletedIds.has(itemId)));
      if (cancelledEdits.length > 0) settleAutoSaveStatus();
      const deletedCount = deletedIds.size;
      if (deletedCount !== itemIds.length) {
        toast.error(
          `${String(deletedCount)} item${deletedCount !== 1 ? 's were' : ' was'} deleted; ${String(itemIds.length - deletedCount)} could not be deleted`
        );
        return;
      }
      delete bulkDeleteIdempotencyKeys.current[key];
      toast.success(`Deleted ${deletedCount} item${deletedCount !== 1 ? 's' : ''}`);
      if (comp.isInline) await dropEmptyInlineGroup(key);
    } catch (err) {
      rearmItemSaves(cancelledEdits);
      toast.error(getErrorMessage(err, `Could not delete ${count} item${count !== 1 ? 's' : ''}`));
    }
  };

  // ---------------------------------------------------------------------------
  // Quick-add: type a name + Enter to instantly add an item
  // ---------------------------------------------------------------------------

  const [quickAddValues, setQuickAddValues] = useState<Record<string, string>>({});
  const [bulkPasteMode, setBulkPasteMode] = useState<Record<string, boolean>>({});
  const [bulkPasteValues, setBulkPasteValues] = useState<Record<string, string>>({});
  // Compartment key -> how many names its last bulk paste added unlinked.
  const [pasteLinkPrompts, setPasteLinkPrompts] = useState<Record<string, number>>({});
  const [showEquipmentPresets, setShowEquipmentPresets] = useState<Record<string, boolean>>({});
  const [bulkItemPending, setBulkItemPending] = useState<Record<string, boolean>>({});
  const bulkIdempotencyKeys = useRef<Record<string, { key: string; payload: string }>>({});
  const quickAddQueues = useRef<Record<string, Promise<void>>>({});
  const quickAddJobs = useRef<Record<string, QuickAddJob>>({});

  interface QuickAddJob {
    clientKey: string;
    compartmentId: string;
    compartmentKey: string;
    payload: CheckTemplateItemCreate;
    idempotencyKey: string;
  }

  const replaceQuickAddItem = (compartmentKey: string, clientKey: string, replacement: ItemFormState | null) => {
    setCompartments((previous) =>
      previous.map((compartment) => {
        if ((compartment.id ?? compartment.clientKey) !== compartmentKey) return compartment;
        return {
          ...compartment,
          items: replacement
            ? compartment.items.map((item) => (item.clientKey === clientKey ? replacement : item))
            : compartment.items.filter((item) => item.clientKey !== clientKey),
        };
      })
    );
  };

  const appendQuickAddItem = (compartmentKey: string, item: ItemFormState) => {
    setCompartments((previous) =>
      previous.map((compartment) =>
        (compartment.id ?? compartment.clientKey) === compartmentKey
          ? { ...compartment, items: [...compartment.items, item] }
          : compartment
      )
    );
    markDirty();
  };

  const runQuickAdd = (job: QuickAddJob) => {
    quickAddJobs.current[job.clientKey] = job;
    replaceQuickAddItem(job.compartmentKey, job.clientKey, {
      ...emptyItem(),
      name: job.payload.name,
      ...(job.payload.inventory_item_id ? { inventoryItemId: job.payload.inventory_item_id } : {}),
      ...(job.payload.check_type ? { checkType: job.payload.check_type as CheckType } : {}),
      ...(job.payload.has_expiration ? { hasExpiration: true } : {}),
      clientKey: job.clientKey,
      saveStatus: 'saving',
    });
    const previous = quickAddQueues.current[job.compartmentKey] ?? Promise.resolve();
    const request = previous.then(async () => {
      try {
        await ensureDraftBeforeStructureEdit();
        const result = await equipmentCheckService.addCheckItemsBulk(
          job.compartmentId,
          [job.payload],
          job.idempotencyKey
        );
        const created = result.items[0];
        if (!created) throw new Error('The server did not return the saved item');
        replaceQuickAddItem(job.compartmentKey, job.clientKey, itemFormFromResponse(created));
        delete quickAddJobs.current[job.clientKey];
      } catch (err: unknown) {
        replaceQuickAddItem(job.compartmentKey, job.clientKey, {
          ...emptyItem(),
          name: job.payload.name,
          ...(job.payload.inventory_item_id ? { inventoryItemId: job.payload.inventory_item_id } : {}),
          ...(job.payload.check_type ? { checkType: job.payload.check_type as CheckType } : {}),
          ...(job.payload.has_expiration ? { hasExpiration: true } : {}),
          clientKey: job.clientKey,
          saveStatus: 'failed',
        });
        toast.error(getErrorMessage(err, `Failed to add ${job.payload.name}`));
      }
    });
    quickAddQueues.current[job.compartmentKey] = request;
    void request.finally(() => {
      if (quickAddQueues.current[job.compartmentKey] === request) {
        delete quickAddQueues.current[job.compartmentKey];
      }
    });
  };

  const handleQuickAdd = (compartmentIdx: number, payload: CatalogAddPayload) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const key = getCompKey(compartmentIdx);
    const name = payload.name.trim();
    if (!name) return;

    setQuickAddValues((prev) => ({ ...prev, [key]: '' }));

    const highlight = (clientKey: string) => {
      setHighlightedItemKeys((previous) => new Set(previous).add(clientKey));
      window.setTimeout(() => {
        document.getElementById(`item-row-${clientKey}`)?.scrollIntoView?.({ block: 'nearest' });
      });
      window.setTimeout(
        () =>
          setHighlightedItemKeys((previous) => {
            const next = new Set(previous);
            next.delete(clientKey);
            return next;
          }),
        1600
      );
    };

    if (comp.id) {
      const createPayload: CheckTemplateItemCreate = {
        name,
        sort_order: comp.items.length,
        // The catalog link travels with the item on the way in. Adding it
        // afterwards is the step that never happened.
        ...(payload.inventoryItemId ? { inventory_item_id: payload.inventoryItemId } : {}),
        ...(payload.checkType ? { check_type: payload.checkType } : {}),
        ...(payload.hasExpiration ? { has_expiration: true } : {}),
      };
      const clientKey = crypto.randomUUID();
      const job: QuickAddJob = {
        clientKey,
        compartmentId: comp.id,
        compartmentKey: key,
        payload: createPayload,
        idempotencyKey: crypto.randomUUID(),
      };
      appendQuickAddItem(key, {
        ...emptyItem(),
        name,
        ...(payload.inventoryItemId ? { inventoryItemId: payload.inventoryItemId } : {}),
        ...(payload.checkType ? { checkType: payload.checkType } : {}),
        ...(payload.hasExpiration ? { hasExpiration: true } : {}),
        clientKey,
        saveStatus: 'saving',
      });
      highlight(clientKey);
      runQuickAdd(job);
    } else {
      const item = {
        ...emptyItem(),
        name,
        ...(payload.inventoryItemId ? { inventoryItemId: payload.inventoryItemId } : {}),
        ...(payload.checkType ? { checkType: payload.checkType } : {}),
        ...(payload.hasExpiration ? { hasExpiration: true } : {}),
      };
      updateItemsByKey(key, (items) => [...items, item]);
      highlight(item.clientKey);
    }
  };

  /**
   * Add a parsed list of names to one location in a single request.
   *
   * `source` distinguishes the two composers that feed it — the phone add
   * sheet's textarea and the canvas composer — so the right one is cleared and
   * the idempotency key of a retried paste stays stable per composer.
   */
  const handleBulkPaste = async (
    compartmentIdx: number,
    options: { source: 'sheet' | 'compose'; checkType?: CheckType } = { source: 'sheet' }
  ) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const key = getCompKey(compartmentIdx);
    const raw = options.source === 'compose' ? (composeValues[key] ?? '') : (bulkPasteValues[key] ?? '');
    const text = raw.trim();
    if (!text) return;

    const names = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (names.length === 0) return;

    // `function` is the stored default, so sending it would be noise on the
    // wire and a difference from the single-add path for no gain.
    const checkType = options.checkType && options.checkType !== 'function' ? options.checkType : undefined;

    if (comp.id) {
      setBulkItemPending((prev) => ({ ...prev, [key]: true }));
      try {
        const payload = names.map((name) => (checkType ? { name, check_type: checkType } : { name }));
        const requestKey = `paste:${key}`;
        const payloadFingerprint = JSON.stringify(payload);
        const previousRequest = bulkIdempotencyKeys.current[requestKey];
        const idempotencyKey =
          previousRequest?.payload === payloadFingerprint ? previousRequest.key : crypto.randomUUID();
        bulkIdempotencyKeys.current[requestKey] = { key: idempotencyKey, payload: payloadFingerprint };
        await ensureDraftBeforeStructureEdit();
        const result = await equipmentCheckService.addCheckItemsBulk(comp.id, payload, idempotencyKey);
        delete bulkIdempotencyKeys.current[requestKey];
        const newItems = result.items.map(itemFormFromResponse);
        updateItemsByKey(key, (items) => [...items, ...newItems]);
        toast.success(`Added ${result.createdCount} item${result.createdCount !== 1 ? 's' : ''}`);
        // A pasted list arrives as bare names. Matching them is one click
        // away in a menu nobody opens mid-build, so ask here, while the list
        // is in front of the person who typed it.
        const unlinked = newItems.filter((i) => !isStructuralItem(i) && !i.inventoryItemId).length;
        if (templateId && unlinked > 0) {
          setPasteLinkPrompts((prev) => ({ ...prev, [key]: unlinked }));
        }
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to add items'));
        return;
      } finally {
        setBulkItemPending((prev) => ({ ...prev, [key]: false }));
      }
    } else {
      const newItems = names.map((n) => ({ ...emptyItem(), name: n, ...(checkType ? { checkType } : {}) }));
      updateCompartmentField(compartmentIdx, { items: [...comp.items, ...newItems] });
    }

    if (options.source === 'compose') {
      setComposeValues((prev) => ({ ...prev, [key]: '' }));
      setComposeTypes((prev) => ({ ...prev, [key]: 'function' }));
    } else {
      setBulkPasteValues((prev) => ({ ...prev, [key]: '' }));
      setBulkPasteMode((prev) => ({ ...prev, [key]: false }));
    }
    if (!comp.id) toast.success(`Added ${names.length} item${names.length !== 1 ? 's' : ''}`);
  };

  const addEquipmentPreset = async (compartmentIdx: number, presetKey: string) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const preset = EQUIPMENT_PRESETS[presetKey];
    if (!preset) return;

    const key = getCompKey(compartmentIdx);

    if (comp.id) {
      setBulkItemPending((prev) => ({ ...prev, [key]: true }));
      try {
        const items: CheckTemplateItemCreate[] = [
          {
            name: preset.label,
            check_type: 'header',
            is_required: false,
          },
          ...preset.items.map((presetItem) => ({
            name: presetItem.name,
            check_type: presetItem.checkType,
          })),
        ];
        const requestKey = `preset:${key}:${presetKey}`;
        const payloadFingerprint = JSON.stringify(items);
        const previousRequest = bulkIdempotencyKeys.current[requestKey];
        const idempotencyKey =
          previousRequest?.payload === payloadFingerprint ? previousRequest.key : crypto.randomUUID();
        bulkIdempotencyKeys.current[requestKey] = { key: idempotencyKey, payload: payloadFingerprint };
        await ensureDraftBeforeStructureEdit();
        const result = await equipmentCheckService.addCheckItemsBulk(comp.id, items, idempotencyKey);
        delete bulkIdempotencyKeys.current[requestKey];
        const newItems = result.items.map(itemFormFromResponse);
        updateItemsByKey(key, (items) => [...items, ...newItems]);
        toast.success(`Added ${preset.label} (${result.createdCount} items)`);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to add preset items'));
        return;
      } finally {
        setBulkItemPending((prev) => ({ ...prev, [key]: false }));
      }
    } else {
      const headerItem: ItemFormState = {
        ...emptyItem(),
        name: preset.label,
        checkType: 'header',
        isRequired: false,
      };
      const newItems = preset.items.map((pi) => ({
        ...emptyItem(),
        name: pi.name,
        checkType: pi.checkType,
      }));
      updateCompartmentField(compartmentIdx, {
        items: [...comp.items, headerItem, ...newItems],
      });
    }

    setShowEquipmentPresets((prev) => ({ ...prev, [key]: false }));
    if (!comp.id) toast.success(`Added ${preset.label} (${preset.items.length + 1} items)`);
  };

  // ---------------------------------------------------------------------------
  // Bulk edit: change check type or toggle required for selected items
  // ---------------------------------------------------------------------------

  const bulkSetCheckType = (compartmentIdx: number, checkType: CheckType) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const selected = new Set(selectedIndices(compartmentIdx));
    if (selected.size === 0) return;

    setCompartments((prev) => {
      const next = [...prev];
      const c = next[compartmentIdx];
      if (!c) return prev;
      const items = c.items.map((item, i) => {
        if (!selected.has(i)) return item;
        // A Date line always carries its expiration, as the server records it.
        return { ...item, checkType, ...(checkType === 'expiry' ? { hasExpiration: true } : {}) };
      });
      next[compartmentIdx] = { ...c, items };
      return next;
    });

    // Auto-save persisted items
    if (isEditing) {
      for (const itemIdx of selected) {
        const item = comp.items[itemIdx];
        if (item?.id) {
          scheduleAutoSaveItem(item.id, {
            check_type: checkType,
            ...(checkType === 'expiry' ? { has_expiration: true } : {}),
          });
        }
      }
    }
    markDirty();
    toast.success(
      `Set ${selected.size} item${selected.size !== 1 ? 's' : ''} to ${CHECK_TYPES.find((ct) => ct.value === checkType)?.label ?? checkType}`
    );
  };

  const bulkToggleRequired = (compartmentIdx: number, required: boolean) => {
    const comp = compartments[compartmentIdx];
    if (!comp) return;
    const selected = new Set(selectedIndices(compartmentIdx));
    if (selected.size === 0) return;

    setCompartments((prev) => {
      const next = [...prev];
      const c = next[compartmentIdx];
      if (!c) return prev;
      const items = c.items.map((item, i) => {
        if (!selected.has(i)) return item;
        return { ...item, isRequired: required };
      });
      next[compartmentIdx] = { ...c, items };
      return next;
    });

    if (isEditing) {
      for (const itemIdx of selected) {
        const item = comp.items[itemIdx];
        if (item?.id) {
          scheduleAutoSaveItem(item.id, { is_required: required });
        }
      }
    }
    markDirty();
    toast.success(
      `Set ${selected.size} item${selected.size !== 1 ? 's' : ''} to ${required ? 'required' : 'optional'}`
    );
  };

  // ---------------------------------------------------------------------------
  // Inline rename helpers
  // ---------------------------------------------------------------------------

  const startInlineEdit = (itemKey: string, currentName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setInlineEditKey(itemKey);
    setInlineEditValue(currentName);
    setTimeout(() => inlineInputRef.current?.select(), 0);
  };

  const commitInlineEdit = (compartmentIdx: number, itemIdx: number) => {
    if (inlineEditKey === null) return;
    const trimmed = inlineEditValue.trim();
    if (trimmed) {
      updateItemFieldWithAutoSave(compartmentIdx, itemIdx, { name: trimmed });
    }
    setInlineEditKey(null);
    setInlineEditValue('');
  };

  const cancelInlineEdit = () => {
    setInlineEditKey(null);
    setInlineEditValue('');
  };

  // ---------------------------------------------------------------------------
  // Auto-save: debounced save of a single item when in edit mode
  // ---------------------------------------------------------------------------

  // Report only once the whole batch has settled; a per-item "saved" would
  // flicker through every row a bulk action touched. Shared with the Save
  // button's flush below, which cancels those timers and so never reaches the
  // `.finally` that used to be the only caller — leaving the indicator stuck
  // on "Saving…" for the rest of the session.
  const settleAutoSaveStatus = useCallback(() => {
    if (autoSaveInFlightRef.current.size > 0 || autoSavePendingRef.current.size > 0) return;
    const failed = autoSaveErrorRef.current;
    setAutoSaveStatus(failed ? 'error' : 'saved');
    autoSaveFadeRef.current = setTimeout(() => setAutoSaveStatus('idle'), failed ? 4000 : 2000);
  }, []);

  // The fade above outlives the save by up to four seconds. Left running past
  // unmount it calls setState on a torn-down tree — under test teardown that is
  // an uncaught "window is not defined" from react-dom, failing an otherwise
  // green run whenever the machine is slow enough for the timer to land late.
  useEffect(
    () => () => {
      if (autoSaveFadeRef.current) clearTimeout(autoSaveFadeRef.current);
    },
    []
  );

  /**
   * Registers `request` as outstanding for `itemId` and removes it again
   * once it settles -- the only place a PATCH becomes visible to a subtree
   * delete's quiescing step (see the invariant comment on savedParentByIdRef
   * above). Every write path that issues an item PATCH -- a fired debounce
   * timer, the Save button's pre-save flush, and Save's own per-item batch
   * -- routes it through here rather than touching autoSaveInFlightRef
   * directly, so a delete's quiescing step never has to know which of the
   * three issued a given request.
   *
   * `request` must already swallow its own rejection: a request that can
   * still reject would make a delete's `Promise.all` over doomed items'
   * in-flight work throw and abort the delete over a save failure that has
   * nothing to do with it.
   */
  const registerInFlightSave = useCallback((itemId: string, request: Promise<void>): Promise<void> => {
    const existing = autoSaveInFlightRef.current.get(itemId);
    if (existing) existing.add(request);
    else autoSaveInFlightRef.current.set(itemId, new Set([request]));
    return request.finally(() => {
      const inFlightForItem = autoSaveInFlightRef.current.get(itemId);
      inFlightForItem?.delete(request);
      if (inFlightForItem && inFlightForItem.size === 0) autoSaveInFlightRef.current.delete(itemId);
    });
  }, []);

  const scheduleAutoSaveItem = useCallback(
    (itemId: string, patch: Record<string, unknown>, options?: { immediate?: boolean; asFallback?: boolean }) => {
      if (!isEditing || !itemId) return;

      const pending = autoSavePendingRef.current.get(itemId);
      if (pending) clearTimeout(pending.timer);
      // Merge rather than replace, so two edits to different fields of the same
      // row inside the debounce window both survive. The supplied patch wins a
      // conflict because it is the newer edit — except when the caller says
      // otherwise: rearming a flush that failed re-offers a patch captured
      // *before* anything pending, and letting it win reverts the member's
      // latest keystroke on the retry.
      const merged = options?.asFallback
        ? { ...patch, ...(pending?.patch ?? {}) }
        : { ...(pending?.patch ?? {}), ...patch };

      if (autoSaveFadeRef.current) {
        clearTimeout(autoSaveFadeRef.current);
      }
      if (autoSavePendingRef.current.size === 0 && autoSaveInFlightRef.current.size === 0) {
        autoSaveErrorRef.current = false;
      }
      setAutoSaveStatus('saving');

      const timer = setTimeout(
        () => {
          autoSavePendingRef.current.delete(itemId);
          const request: Promise<void> = ensureDraftBeforeStructureEdit()
            .then(() => equipmentCheckService.updateCheckItem(itemId, merged))
            .then(() => undefined)
            .catch(() => {
              autoSaveErrorRef.current = true;
            });
          void registerInFlightSave(itemId, request).finally(() => settleAutoSaveStatus());
        },
        options?.immediate ? 0 : 1500
      );

      autoSavePendingRef.current.set(itemId, { timer, patch: merged });
    },
    [ensureDraftBeforeStructureEdit, isEditing, registerInFlightSave, settleAutoSaveStatus]
  );

  // Enhanced updateItemField that triggers auto-save for persisted items
  const updateItemFieldWithAutoSave = (compartmentIdx: number, itemIdx: number, requested: Partial<ItemFormState>) => {
    // Choosing Date turns expiration on. The server does the same on every
    // write, so this keeps the screen showing what is stored.
    const patch: Partial<ItemFormState> =
      requested.checkType === 'expiry' ? { ...requested, hasExpiration: true } : requested;
    updateItemField(compartmentIdx, itemIdx, patch);

    const comp = compartments[compartmentIdx];
    const item = comp?.items[itemIdx];
    if (item?.id) {
      // Update path: a cleared field must travel as an explicit null. Omitting
      // it means "leave alone" to the backend's exclude_unset dump, which is
      // why unlinking an inventory item or wiping an expiration date used to
      // report success and change nothing. `name` and `expiration_warning_days`
      // stay `|| undefined` — they are NOT NULL columns with no cleared state.
      const apiPatch: Record<string, unknown> = {};
      if (patch.name !== undefined) apiPatch.name = patch.name || undefined;
      if (patch.description !== undefined) apiPatch.description = blankToNull(patch.description);
      if (patch.checkType !== undefined) apiPatch.check_type = patch.checkType;
      if (patch.isRequired !== undefined) apiPatch.is_required = patch.isRequired;
      if (patch.requiredQuantity !== undefined) apiPatch.required_quantity = numberOrNull(patch.requiredQuantity);
      if (patch.expectedQuantity !== undefined) apiPatch.expected_quantity = numberOrNull(patch.expectedQuantity);
      if (patch.criticalMinimumQuantity !== undefined)
        apiPatch.critical_minimum_quantity = numberOrNull(patch.criticalMinimumQuantity);
      if (patch.minLevel !== undefined) apiPatch.min_level = numberOrNull(patch.minLevel);
      if (patch.levelUnit !== undefined) apiPatch.level_unit = blankToNull(patch.levelUnit);
      if (patch.countUnit !== undefined) apiPatch.count_unit = blankToNull(patch.countUnit);
      if (patch.serialNumber !== undefined) apiPatch.serial_number = blankToNull(patch.serialNumber);
      if (patch.lotNumber !== undefined) apiPatch.lot_number = blankToNull(patch.lotNumber);
      if (patch.inventoryItemId !== undefined) apiPatch.inventory_item_id = blankToNull(patch.inventoryItemId);
      if (patch.hasExpiration !== undefined) apiPatch.has_expiration = patch.hasExpiration;
      if (patch.expirationDate !== undefined) apiPatch.expiration_date = blankToNull(patch.expirationDate);
      if (patch.expirationWarningDays !== undefined)
        apiPatch.expiration_warning_days = patch.expirationWarningDays
          ? Number(patch.expirationWarningDays)
          : undefined;
      if (patch.imageUrl !== undefined) apiPatch.image_url = blankToNull(patch.imageUrl);

      if (form.apparatusId !== savedApparatusIdRef.current) {
        const { lotNumber, hasExpiration, expirationDate } = patch;
        stockEditsRef.current.set(item.id, {
          ...stockEditsRef.current.get(item.id),
          ...(lotNumber !== undefined ? { lotNumber } : {}),
          ...(hasExpiration !== undefined ? { hasExpiration } : {}),
          ...(expirationDate !== undefined ? { expirationDate } : {}),
        });
        delete apiPatch.lot_number;
        delete apiPatch.has_expiration;
        delete apiPatch.expiration_date;
      } else {
        stockEditsRef.current.delete(item.id);
      }

      if (Object.keys(apiPatch).length > 0) {
        // A catalog link is one deliberate click, not typing, so it has nothing
        // to gain from the debounce and something to lose: creating the item
        // and linking it are two writes, and a window between them is a window
        // in which the page can close leaving a catalog row nothing points at.
        scheduleAutoSaveItem(item.id, apiPatch, {
          immediate: patch.inventoryItemId !== undefined,
        });
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Save
  // ---------------------------------------------------------------------------

  /**
   * Send the debounced item edits Save is about to overtake.
   *
   * Flush, do not discard. Cancelling these timers threw away every edit made
   * inside the 1.5s debounce window — and because handleSave's per-item
   * payload omits blank fields, a field cleared just before pressing Save was
   * then restored to its old server value behind a "Draft saved" toast.
   *
   * Guarded, because it runs before handleSave's own try/catch: a failure here
   * escaped as an unhandled rejection with no toast, and the pending edits
   * were gone. On failure the patches are re-armed on the normal debounce, so
   * the retry is automatic and the indicator goes back to reporting on them.
   *
   * Returns false when the caller should stop.
   */
  const flushPendingAutoSaves = async (): Promise<boolean> => {
    const pendingPatches = [...autoSavePendingRef.current.entries()];
    for (const [, { timer }] of pendingPatches) clearTimeout(timer);
    autoSavePendingRef.current.clear();
    if (pendingPatches.length > 0) {
      try {
        await ensureDraftBeforeStructureEdit();
        // Each PATCH is registered for visibility to a subtree delete's
        // quiescing step the same way a fired debounce timer's is -- this
        // runs before handleSave sets `saving`, so a delete is otherwise
        // free to fire while these are still on the wire. The tracked copy
        // swallows its own rejection (registerInFlightSave's contract); the
        // original promise below is what this flush's own Promise.all
        // still fails on, so a failed flush keeps re-arming and reporting
        // exactly as before.
        await Promise.all(
          pendingPatches.map(([itemId, { patch }]) => {
            const request = equipmentCheckService.updateCheckItem(itemId, patch).then(() => undefined);
            void registerInFlightSave(
              itemId,
              request.catch(() => undefined)
            );
            return request;
          })
        );
      } catch (err: unknown) {
        // asFallback: these were captured before the member could edit again,
        // and Save leaves the form live until it gets past this flush — so a
        // field they have since changed keeps the newer value.
        for (const [itemId, { patch }] of pendingPatches) {
          scheduleAutoSaveItem(itemId, patch, { asFallback: true });
        }
        toast.error(getErrorMessage(err, 'Could not save your latest edits'));
        return false;
      }
    }
    if (autoSaveInFlightRef.current.size > 0) {
      await Promise.all([...autoSaveInFlightRef.current.values()].flatMap((requests) => [...requests]));
    }
    settleAutoSaveStatus();
    return true;
  };

  const handleSave = async (publish: boolean) => {
    // saveOperationActive has to become true before anything below can await
    // -- including the flush, which is the very thing the pass-9 gap slipped
    // through: it registers each of its own PATCHes individually, but there
    // was nothing marking the *operation* itself as active before that
    // registration happened. This flag is unconditionally cleared in the
    // outer finally below regardless of which of this function's several
    // early returns or its inner try/catch is what ends it, so
    // deleteCompartment's read of it can never observe a stuck `true` from a
    // prior save.
    setSaveOperationActive(true);
    try {
      if (!(await flushPendingAutoSaves())) return;
      // Drafts deliberately bypass readiness checks; publication never does.
      // Keep the blocking rules aligned with the backend instead of putting them
      // in the overridable warning dialog below.
      if (publish && !publishReady) return;
      const warnings: string[] = [];
      for (const comp of compartments) {
        if (comp.isHeader) continue;
        for (const item of comp.items) {
          // A dateless Date line is a blocker, not a warning; see dateLineMissingDate.
          if (item.hasExpiration && !item.expirationDate.trim() && !item.datedPerTruck && item.checkType !== 'expiry') {
            warnings.push(`“${item.name || 'Untitled'}” has expiration enabled but no date set.`);
          }
          const orderProblem = item.checkType === 'count' ? countOrderProblem(item) : null;
          if (orderProblem) {
            warnings.push(
              `“${item.name || 'Untitled'}”: ${orderProblem} They should run Critical Min ≤ Min to Pass ≤ Par.`
            );
          }
          if (item.checkType === 'expiry' && !item.serialNumber && !item.lotNumber) {
            warnings.push(`“${item.name || 'Untitled'}” is a date/lot check but has no serial or lot number.`);
          }
        }
      }
      if (publish && warnings.length > 0) {
        const proceed = await confirm({
          title: 'Publish with warnings?',
          message: `${warnings.join('\n\n')}\n\nYou can publish anyway and fix these later.`,
          confirmLabel: 'Publish anyway',
          cancelLabel: 'Go back',
          variant: 'warning',
        });
        if (!proceed) return;
      }

      setSaving(true);
      try {
        // An emptied group of items placed directly on the checklist is dropped
        // rather than saved: it has no heading to show it exists, so a crew
        // would never see it and an author would never find it.
        let keptCompartments = compartments.filter((c) => !isEmptyInlineGroup(c));
        const compartmentPayloads: CheckTemplateCompartmentCreate[] = keptCompartments
          // Numbered by their place on the whole checklist, not among the new
          // ones alone, or a location added at the bottom is saved near the top.
          .map(compartmentCreateFromForm)
          .filter((_, position) => !keptCompartments[position]?.id);

        if (isEditing && templateId) {
          const saved = await equipmentCheckService.updateEquipmentCheckTemplate(templateId, {
            name: form.name.trim(),
            // Explicit nulls, not omissions: this is an update, and the backend
            // dumps it with exclude_unset. Omitting a cleared field left the old
            // value in place behind a success toast — un-pinning a template from
            // an apparatus, or removing its position restriction, did nothing.
            description: blankToNull(form.description),
            check_timing: form.checkTiming,
            template_type: form.templateType,
            // An empty array is a meaningful value here: it means "no position
            // restriction", which is exactly what the user just asked for.
            assigned_positions: form.assignedPositions,
            apparatus_type: form.apparatusType || null,
            apparatus_id: form.apparatusId || null,
            is_active: false,
            // The start of an edit, not taking the checklist out of use: the
            // supply views stay on the published version until it is replaced.
            draft_edit: true,
          });
          if (form.apparatusId !== savedApparatusIdRef.current) {
            // Into the form as well as this save: if a later request fails,
            // the retry no longer changes the truck and sends what is shown.
            savedApparatusIdRef.current = form.apparatusId;
            const edits: StockEdits = new Map(stockEditsRef.current);
            keptCompartments = withSavedStock(keptCompartments, saved, edits);
            setCompartments((current) => withSavedStock(current, saved, edits));
          }
          stockEditsRef.current.clear();

          for (const comp of compartments) {
            if (comp.id && isEmptyInlineGroup(comp)) {
              await ensureDraftBeforeStructureEdit();
              await equipmentCheckService.deleteCompartment(comp.id);
              savedParentByIdRef.current.delete(comp.id);
            }
          }

          // Save any new compartments that haven't been persisted yet
          const unsaved = keptCompartments.filter((c) => !c.id);
          for (const [index, payload] of compartmentPayloads.entries()) {
            await ensureDraftBeforeStructureEdit();
            const created = await equipmentCheckService.addCompartment(templateId, payload);
            // Take on the saved ids now. If a later step of this save fails,
            // pressing Save again must update this location, not add it twice.
            const saved = compartmentFormFromResponse(created);
            savedParentByIdRef.current.set(created.id, saved.parentCompartmentId);
            setCompartments((prev) =>
              prev.map((entry) =>
                entry.clientKey === unsaved[index]?.clientKey ? { ...saved, clientKey: entry.clientKey } : entry
              )
            );
            setExpandedCompartments((prev) =>
              prev.has(unsaved[index]?.clientKey ?? '') ? new Set(prev).add(created.id) : prev
            );
          }

          // Update existing compartments and items in parallel. Compartment
          // and item requests are tracked as two separate settlements rather
          // than one Promise.all: a compartment's PATCH can commit
          // server-side while an unrelated item PATCH in the same batch
          // rejects, and Promise.all's fail-fast rejection would skip the
          // savedParentByIdRef refresh below entirely -- leaving that map
          // describing the pre-save hierarchy even though the reparent it
          // disagrees with already reached the server. allSettled lets every
          // compartment that actually succeeded update the map regardless of
          // what else in the batch failed, and a save failure still surfaces
          // exactly as before (below).
          const compartmentUpdates: Array<{ comp: CompartmentFormState; promise: Promise<unknown> }> = [];
          const itemUpdatePromises: Promise<unknown>[] = [];
          for (const comp of keptCompartments) {
            if (comp.id) {
              compartmentUpdates.push({
                comp,
                promise: equipmentCheckService.updateCompartment(comp.id, {
                  name: comp.name,
                  description: blankToNull(comp.description),
                  image_url: blankToNull(comp.imageUrl),
                  is_header: comp.isHeader,
                  // NOT NULL column with no cleared state: a blank is left out
                  // (keep the stored type), never sent as null.
                  container_type: comp.containerType.trim() || undefined,
                  is_sealed: comp.isSealed,
                  // Compartments have no auto-save path, so this is the only
                  // writer: re-parenting one to the top level is expressible
                  // only as an explicit null.
                  parent_compartment_id: comp.parentCompartmentId || null,
                }),
              });

              for (const item of comp.items) {
                if (item.id) {
                  // Registered the same way a debounced auto-save or the
                  // pre-save flush is, so a compartment delete triggered while
                  // this batch is still in flight waits it out too -- see the
                  // invariant comment on savedParentByIdRef above.
                  const request = equipmentCheckService
                    .updateCheckItem(item.id, {
                      name: item.name,
                      // Same coercions the auto-save path in this file already
                      // uses (updateItemFieldWithAutoSave); handleSave was the
                      // one writer still omitting cleared fields.
                      description: blankToNull(item.description),
                      check_type: item.checkType,
                      is_required: item.isRequired,
                      required_quantity: numberOrNull(item.requiredQuantity),
                      expected_quantity: numberOrNull(item.expectedQuantity),
                      critical_minimum_quantity: numberOrNull(item.criticalMinimumQuantity),
                      min_level: numberOrNull(item.minLevel),
                      level_unit: blankToNull(item.levelUnit),
                      count_unit: blankToNull(item.countUnit),
                      serial_number: blankToNull(item.serialNumber),
                      lot_number: blankToNull(item.lotNumber),
                      inventory_item_id: item.inventoryItemId || null,
                      image_url: blankToNull(item.imageUrl),
                      has_expiration: item.hasExpiration,
                      expiration_date: blankToNull(item.expirationDate),
                      // NOT NULL, like the auto-save path above: blank is omitted.
                      expiration_warning_days: item.expirationWarningDays
                        ? Number(item.expirationWarningDays)
                        : undefined,
                    })
                    .then(() => undefined);
                  void registerInFlightSave(
                    item.id,
                    request.catch(() => undefined)
                  );
                  itemUpdatePromises.push(request);
                }
              }
            }
          }

          const compartmentResults = await Promise.allSettled(compartmentUpdates.map((update) => update.promise));
          // Every compartment PATCH that actually settled fulfilled persisted
          // parent_compartment_id exactly as sent (handleSave is the only
          // writer -- see the comment on the update above) -- refresh the
          // server-truth map for exactly those, immediately, rather than
          // waiting on loadTemplate's reload below, which is a separate,
          // unawaited round trip and skipped entirely if this save goes on to
          // fail.
          compartmentResults.forEach((result, index) => {
            const comp = compartmentUpdates[index]?.comp;
            if (comp?.id && result.status === 'fulfilled') {
              savedParentByIdRef.current.set(comp.id, comp.parentCompartmentId);
            }
          });

          const itemResults = await Promise.allSettled(itemUpdatePromises);
          const firstFailure = [...compartmentResults, ...itemResults].find(
            (result): result is PromiseRejectedResult => result.status === 'rejected'
          );
          if (firstFailure) throw firstFailure.reason;

          if (publish) {
            await equipmentCheckService.updateEquipmentCheckTemplate(templateId, { is_active: true });
          }
          setForm((current) => ({ ...current, isActive: publish }));
          if (publish) setWasLive(true);
          setIsDirty(false);
          toast.success(publish ? 'Template published' : 'Draft saved');
        } else {
          const createPayload: EquipmentCheckTemplateCreate = {
            name: form.name.trim(),
            description: form.description.trim() || undefined,
            check_timing: form.checkTiming,
            template_type: form.templateType,
            assigned_positions: form.assignedPositions.length > 0 ? form.assignedPositions : undefined,
            apparatus_type: form.apparatusType || undefined,
            apparatus_id: form.apparatusId || undefined,
            is_active: publish,
            compartments: keptCompartments.map(compartmentCreateFromForm),
          };
          const created = await equipmentCheckService.createEquipmentCheckTemplate(createPayload);
          setIsDirty(false);
          toast.success(publish ? 'Template published' : 'Draft saved');
          // Navigate to edit mode so subsequent saves work as updates
          void navigate(`/inventory/admin/checklists/templates/${created.id}`, { replace: true });
          return;
        }

        // Re-fetch the template to sync local state with server
        if (isEditing && templateId) {
          void loadTemplate(templateId);
        }
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to save template'));
      } finally {
        setSaving(false);
      }
    } finally {
      setSaveOperationActive(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Vehicle Preset Loader
  // ---------------------------------------------------------------------------

  const [showPresetPicker, setShowPresetPicker] = useState(false);
  const presetPickerRef = useRef<HTMLDivElement>(null);
  const presetOpenerRef = useRef<HTMLButtonElement>(null);
  const presetPickerWasOpen = useRef(false);
  /**
   * The picker replaces the start card rather than layering over it, so opening
   * it unmounts the button that was just activated and closing it unmounts the
   * close button. Either way focus falls back to the body: a keyboard or switch
   * user is given no indication that the content they asked for has appeared,
   * and their next Tab restarts from the top of the document.
   *
   * Not a focus trap — this is a swap between two page surfaces, not a dialog.
   * It only has to land focus inside whichever one is now on screen. When a
   * preset is loaded the opener is gone with the start card, and the ref is
   * null; nothing to restore to, and the checklist that replaced it is what the
   * author asked for.
   */
  useEffect(() => {
    if (showPresetPicker) {
      presetPickerRef.current?.querySelector<HTMLElement>('button')?.focus();
    } else if (presetPickerWasOpen.current) {
      presetOpenerRef.current?.focus();
    }
    presetPickerWasOpen.current = showPresetPicker;
  }, [showPresetPicker]);
  const [showPreview, setShowPreview] = useState(false);

  const [showChangelog, setShowChangelog] = useState(false);
  const [showInventoryMatch, setShowInventoryMatch] = useState(false);
  const [changelogEntries, setChangelogEntries] = useState<
    Array<{
      id: string;
      userName: string;
      action: string;
      entityType: string;
      entityName?: string;
      changes?: Record<string, unknown>;
      createdAt?: string;
    }>
  >([]);
  const [changelogTotal, setChangelogTotal] = useState(0);
  const [changelogLoading, setChangelogLoading] = useState(false);

  const loadChangelog = useCallback(async () => {
    if (!templateId) return;
    setChangelogLoading(true);
    try {
      const result = await equipmentCheckService.getTemplateChangelog(templateId, { limit: 50 });
      setChangelogEntries(result.items);
      setChangelogTotal(result.total);
    } catch {
      toast.error('Failed to load change log');
    } finally {
      setChangelogLoading(false);
    }
  }, [templateId]);

  /**
   * Discard every compartment on the template and put `next` in its place.
   *
   * The three bulk-replacement paths — vehicle preset, JSON import, CSV
   * import — all promise "discards every compartment and item currently on
   * this template", and all three used to deliver that promise to *local
   * state only*. `handleSave` creates the new compartments (they have no id)
   * and updates the ones still in `compartments`; nothing deletes the rows
   * that are no longer mentioned. On a saved template the result was A, B, X
   * and Y persisted together — a doubled checklist handed to the next crew,
   * visible in the builder only after a reload.
   *
   * Deleted before the swap, and in ONE request, so a failure leaves the
   * template exactly as it was rather than half-replaced. A loop of single
   * deletes commits each one separately: a failure on the third left the
   * first two gone from the server while the builder still showed all of
   * them. `parent_compartment_id` is ON DELETE SET NULL, so a parent's
   * children are orphaned rather than cascaded — every persisted id has to
   * be named, and the order does not matter.
   *
   * Returns false when the caller should stop.
   */
  const replaceAllCompartments = async (
    next: CompartmentFormState[],
    /** For each entry, the position of the location it sits inside. Needs saved rows to name. */
    parentPositions: ReadonlyArray<number | undefined> = []
  ): Promise<boolean> => {
    const nested = parentPositions.some((position) => position !== undefined);
    const persisted = compartments.map((comp) => comp.id).filter((id): id is string => Boolean(id));
    let staged = next;
    // An id only exists on a compartment loaded from a saved template, so
    // `persisted` is non-empty only when there is a templateId to name.
    //
    // The discard travels WITH the replacement, in one server transaction.
    // Sent on its own it commits an empty template while the new contents
    // exist only in this tab until the next Save — so a crash, a closed lid or
    // a failed save in between leaves the department with a checklist that has
    // no contents at all, and this screen showing contents nothing persisted.
    // The saved rows come back with ids, so Save then updates them instead of
    // creating a second copy.
    if (templateId && (persisted.length > 0 || nested)) {
      try {
        await ensureDraftBeforeStructureEdit();
        const saved = await equipmentCheckService.replaceCompartments(templateId, next.map(compartmentCreateFromForm));
        staged = saved.map(compartmentFormFromResponse);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to replace the template contents'));
        return false;
      }
    }
    setCompartments(
      staged.map((comp, position) => {
        const parentPosition = parentPositions[position];
        const parentId = parentPosition === undefined ? undefined : staged[parentPosition]?.id;
        return parentId ? { ...comp, parentCompartmentId: parentId } : comp;
      })
    );
    // A bulk replace mints brand-new persisted rows with new ids --
    // savedParentByIdRef has to be rebuilt from `staged`, the same way the
    // initial load rebuilds it, or the new ids are simply absent from the
    // map. The delete guard's `knownIds` filter treats an id it has no
    // record of as "nothing to compare," so an unsaved reparent of one of
    // these new rows would silently bypass the guard instead of blocking
    // the delete -- the backend cascade would then delete only the
    // still-top-level parent, leaving the reparented child alive and
    // reappearing on the next reload.
    savedParentByIdRef.current = buildParentByIdMap(staged);
    // Marked here rather than at each call site: replacing the contents leaves
    // a save outstanding on every path that does it, and the vehicle-preset
    // branch was the one that forgot. On an unsaved template the replacement
    // is local and would simply be lost; on a saved one the swap is persisted
    // but the template has been demoted to a draft on the way, so it stays
    // unpublished until this save runs. Either way, leaving without warning
    // is wrong.
    markDirty();
    const expanded = new Set<string>();
    staged.forEach((c) => expanded.add(c.id ?? c.clientKey));
    setExpandedCompartments(expanded);
    return true;
  };

  const loadVehiclePreset = async (presetKey: string) => {
    const preset = VEHICLE_PRESETS[presetKey];
    if (!preset) return;

    const newCompartments: CompartmentFormState[] = preset.compartments.map((comp) => ({
      clientKey: newCompartmentKey(),
      name: comp.name,
      description: '',
      imageUrl: '',
      isHeader: false,
      containerType: 'compartment',
      // A vehicle preset describes compartments, not sealed kits; a department
      // that carries a sealed bag marks it after loading the preset.
      isSealed: false,
      isInline: false,
      parentCompartmentId: '',
      items: comp.items.map((item) => ({
        ...emptyItem(),
        name: item.name,
        description: item.description ?? '',
        checkType: item.checkType,
      })),
    }));

    if (compartments.length > 0) {
      if (
        !(await confirm({
          title: 'Replace this template\u2019s contents?',
          message: 'Loading a preset discards every compartment and item currently on this template.',
          confirmLabel: 'Load preset',
          cancelLabel: 'Keep what I have',
          variant: 'warning',
        }))
      )
        return;
    }

    if (!(await replaceAllCompartments(newCompartments))) return;
    setShowPresetPicker(false);
    toast.success(`Loaded ${preset.label} vehicle check preset`);
  };

  // ---------------------------------------------------------------------------
  // Clone template
  // ---------------------------------------------------------------------------

  const handleCloned = (cloned: EquipmentCheckTemplate) => {
    setCloneOpen(false);
    setIsDirty(false);
    void navigate(`/inventory/admin/checklists/templates/${cloned.id}`, { replace: true });
  };

  // ---------------------------------------------------------------------------
  // Template Export / Import
  // ---------------------------------------------------------------------------

  const exportTemplateJson = () => {
    const positionById = new Map(compartments.flatMap((c, position) => (c.id ? [[c.id, position] as const] : [])));
    const data = {
      name: form.name,
      description: form.description,
      checkTiming: form.checkTiming,
      templateType: form.templateType,
      apparatusType: form.apparatusType,
      assignedPositions: form.assignedPositions,
      compartments: compartments.map((c) => ({
        name: c.name,
        description: c.description,
        imageUrl: c.imageUrl || undefined,
        // By position in this list: an id means nothing in another checklist.
        storedInside: c.parentCompartmentId ? positionById.get(c.parentCompartmentId) : undefined,
        isHeader: c.isHeader || undefined,
        containerType: c.containerType || undefined,
        isSealed: c.isSealed,
        isInline: c.isInline || undefined,
        items: c.items.map((item) => ({
          name: item.name,
          description: item.description,
          checkType: item.checkType,
          isRequired: item.isRequired,
          requiredQuantity: item.requiredQuantity ? Number(item.requiredQuantity) : undefined,
          expectedQuantity: item.expectedQuantity ? Number(item.expectedQuantity) : undefined,
          criticalMinimumQuantity: item.criticalMinimumQuantity ? Number(item.criticalMinimumQuantity) : undefined,
          minLevel: item.minLevel ? Number(item.minLevel) : undefined,
          levelUnit: item.levelUnit || undefined,
          countUnit: item.countUnit || undefined,
          serialNumber: item.serialNumber || undefined,
          lotNumber: item.lotNumber || undefined,
          hasExpiration: item.hasExpiration,
          expirationDate: item.expirationDate || undefined,
          expirationWarningDays: item.expirationWarningDays ? Number(item.expirationWarningDays) : 30,
          imageUrl: item.imageUrl || undefined,
        })),
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(form.name || 'template').replace(/\s+/g, '_').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Template exported');
  };

  const importFileRef = useRef<HTMLInputElement>(null);

  const handleImportTemplate = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target?.result as string) as {
          name?: string;
          description?: string;
          checkTiming?: string;
          templateType?: string;
          apparatusType?: string;
          assignedPositions?: unknown;
          compartments?: Array<{
            name: string;
            description?: string;
            imageUrl?: string;
            storedInside?: unknown;
            isHeader?: boolean;
            containerType?: string;
            isSealed?: boolean;
            isInline?: boolean;
            items?: Array<Record<string, unknown>>;
          }>;
        };

        if (!data.compartments || !Array.isArray(data.compartments)) {
          toast.error('Invalid template file: missing compartments');
          return;
        }

        if (compartments.length > 0) {
          if (
            !(await confirm({
              title: 'Replace this template\u2019s contents?',
              message:
                'Importing discards every compartment and item currently on this template, and replaces its name and details with the file\u2019s.',
              confirmLabel: 'Import',
              cancelLabel: 'Keep what I have',
              variant: 'warning',
            }))
          )
            return;
        }

        const imported: CompartmentFormState[] = data.compartments.map((c) => ({
          clientKey: newCompartmentKey(),
          // A group placed directly on the checklist has no name to restore,
          // and "Untitled" would read as one that needs naming.
          name: c.isInline ? '' : c.name || 'Untitled',
          description: c.description ?? '',
          imageUrl: c.imageUrl ?? '',
          isHeader: Boolean(c.isHeader),
          containerType: c.containerType || 'compartment',
          isSealed: Boolean(c.isSealed),
          isInline: Boolean(c.isInline),
          parentCompartmentId: '',
          items: (c.items ?? []).map((item) => ({
            ...emptyItem(),
            name: (item.name as string) || '',
            description: (item.description as string) ?? '',
            checkType: normalizeCheckType(item.checkType as string),
            // Left out means the default, as for an item added here.
            isRequired: item.isRequired == null ? emptyItem().isRequired : Boolean(item.isRequired),
            requiredQuantity: item.requiredQuantity != null ? String(Number(item.requiredQuantity)) : '',
            expectedQuantity: item.expectedQuantity != null ? String(Number(item.expectedQuantity)) : '',
            criticalMinimumQuantity:
              item.criticalMinimumQuantity != null ? String(Number(item.criticalMinimumQuantity)) : '',
            minLevel: item.minLevel != null ? String(Number(item.minLevel)) : '',
            levelUnit: (item.levelUnit as string) ?? '',
            countUnit: (item.countUnit as string) ?? '',
            serialNumber: (item.serialNumber as string) ?? '',
            lotNumber: (item.lotNumber as string) ?? '',
            hasExpiration: Boolean(item.hasExpiration),
            expirationDate: (item.expirationDate as string) ?? '',
            expirationWarningDays:
              item.expirationWarningDays != null ? String(Number(item.expirationWarningDays)) : '30',
            imageUrl: (item.imageUrl as string) ?? '',
          })),
        }));

        const sourceCompartments = data.compartments;
        const parentPositions = sourceCompartments.map((c, position) =>
          typeof c.storedInside === 'number' &&
          c.storedInside !== position &&
          sourceCompartments[c.storedInside] !== undefined &&
          !c.isInline
            ? c.storedInside
            : undefined
        );
        if (!(await replaceAllCompartments(imported, parentPositions))) return;
        setForm((prev) => {
          const apparatusType = data.apparatusType ?? prev.apparatusType;
          const { checkTiming, templateType, assignedPositions } = data;
          return {
            ...prev,
            name: data.name || prev.name,
            description: data.description ?? prev.description,
            checkTiming:
              checkTiming === 'start_of_shift' || checkTiming === 'end_of_shift' ? checkTiming : prev.checkTiming,
            templateType:
              templateType && templateType in TEMPLATE_TYPE_LABELS ? (templateType as TemplateType) : prev.templateType,
            assignedPositions: Array.isArray(assignedPositions)
              ? assignedPositions.filter((pos): pos is string => typeof pos === 'string')
              : prev.assignedPositions,
            apparatusType,
            apparatusId: apparatusIdForType(prev.apparatusId, apparatusType),
          };
        });
        toast.success(`Imported ${imported.length} location${imported.length === 1 ? '' : 's'}`);
        if (!templateId && parentPositions.some((position) => position !== undefined)) {
          toast('Locations stored inside another came in at the top level. Save, then move them back inside.');
        }
      } catch {
        toast.error('Failed to parse template file');
      }
    };
    reader.readAsText(file);
    if (importFileRef.current) importFileRef.current.value = '';
  };

  const csvImportRef = useRef<HTMLInputElement>(null);
  const [csvPreview, setCsvPreview] = useState<
    | {
        compartment: string;
        name: string;
        checkType: string;
        expectedQty: string;
        criticalMin: string;
        minToPass: string;
        minLevel: string;
        levelUnit: string;
        countUnit: string;
      }[]
    | null
  >(null);
  // Takes the fixed mobile bottom bar off this overlay while it is open.
  useOverlaySurface(showChangelog || Boolean(csvPreview) || showPreview || drawerOpen || showBlockerSheet);

  const handleCsvImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        // Header-driven rather than positional: a department that reorders
        // columns or adds one is not writing a broken file, and the old
        // fixed-index reader silently mapped whatever landed in slot 3 to the
        // quantity.
        const { rows: records, surplusRow } = parseCsvRecords(text);
        if (records.length === 0) {
          toast.error('CSV file must have a header row and at least one data row');
          return;
        }
        if (surplusRow !== null) {
          toast.error(
            `Data row ${surplusRow} has more values than the header has columns. Put double quotes around any value that contains a comma.`
          );
          return;
        }

        // A quantity cell holding words has no number to import; it is left
        // blank and counted, so the notice below can say so.
        let unreadableNumbers = 0;
        const csvNumber = (record: Record<string, string>, ...names: string[]): string => {
          const value = csvValue(record, ...names).trim();
          if (value === '') return '';
          const parsed = Number(value.replace(/,/g, ''));
          if (Number.isFinite(parsed) && parsed >= 0) return String(parsed);
          unreadableNumbers += 1;
          return '';
        };
        const parsedRows = records.map((record) => ({
          compartment: csvValue(record, 'compartment', 'container', 'location'),
          name: csvValue(record, 'name', 'item', 'item name'),
          checkType: csvValue(record, 'check type', 'type') || 'function',
          expectedQty: csvNumber(record, 'expected qty', 'expected quantity', 'quantity', 'qty', 'par'),
          criticalMin: csvNumber(record, 'critical min', 'critical minimum', 'minimum'),
          minToPass: csvNumber(record, 'min to pass', 'min'),
          minLevel: csvNumber(record, 'min level', 'minimum level'),
          levelUnit: csvValue(record, 'level unit', 'unit'),
          countUnit: csvValue(record, 'count unit'),
        }));

        const rows = parsedRows.filter((row) => row.name.trim());

        if (rows.length === 0) {
          toast.error('CSV must have a “Name” column identifying each item');
          return;
        }

        setCsvPreview(rows);
        const skipped = parsedRows.length - rows.length;
        if (skipped > 0) {
          toast.error(
            `${String(skipped)} row${skipped === 1 ? ' has' : 's have'} no item name and will not be imported`
          );
        }
        if (unreadableNumbers > 0) {
          toast.error(
            `${String(unreadableNumbers)} quantit${unreadableNumbers === 1 ? 'y is' : 'ies are'} not a number and will be left blank`
          );
        }
      } catch {
        toast.error('Failed to parse CSV file');
      }
    };
    reader.readAsText(file);
    if (csvImportRef.current) csvImportRef.current.value = '';
  };

  /** Back out of the builder, checking first if there is unsaved work. */
  const handleLeave = async () => {
    if (offCrewShifts) {
      // One question, not two in a row: an unpublished checklist is the
      // bigger consequence, and unsaved edits only add to it.
      const leave = await confirm({
        title: 'Leave this checklist unpublished?',
        message: `Your edits took “${form.name.trim() || 'this checklist'}” off every crew’s shift. Crews will not see it until it is published again.${
          // isDirty survives autosave (items save as they change; details do
          // not), so it cannot say whether anything is actually unsaved.
          isDirty ? ' Any change that has not saved yet will also be lost.' : ''
        }`,
        confirmLabel: 'Leave unpublished',
        cancelLabel: 'Stay here',
        variant: 'warning',
      });
      if (!leave) return;
    } else if (
      isDirty &&
      !(await confirm({
        title: 'Leave without saving?',
        message: 'This template has changes that have not been saved. Leaving now discards them.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Stay here',
        variant: 'warning',
      }))
    )
      return;
    void navigate(-1);
  };

  const applyCsvImport = async () => {
    if (!csvPreview) return;

    if (compartments.length > 0) {
      if (
        !(await confirm({
          title: 'Replace this template\u2019s contents?',
          message: 'Importing this CSV discards every compartment and item currently on this template.',
          confirmLabel: 'Import CSV',
          cancelLabel: 'Keep what I have',
          variant: 'warning',
        }))
      )
        return;
    }

    const compMap = new Map<string, ItemFormState[]>();
    for (const row of csvPreview) {
      const compName = row.compartment || 'Uncategorized';
      if (!compMap.has(compName)) compMap.set(compName, []);
      // A department's existing CSV still says "pass_fail" or "present".
      // Accept the old vocabulary and normalize it, rather than rejecting a
      // file that was valid last week.
      const checkType = normalizeCheckType(row.checkType);
      compMap.get(compName)?.push({
        ...emptyItem(),
        name: row.name,
        checkType,
        expectedQuantity: row.expectedQty,
        // Par only. Copying it into Min to Pass would fail every line the
        // moment it fell below par, which the department ruled is a restock.
        requiredQuantity: row.minToPass,
        criticalMinimumQuantity: row.criticalMin,
        // A plain "Min" column is a level row's minimum too.
        minLevel: checkType === CheckType.LEVEL ? row.minLevel || row.minToPass : '',
        levelUnit: row.levelUnit,
        // A plain "Unit" column names what a count row counts, too.
        countUnit: checkType === CheckType.COUNT ? row.countUnit || row.levelUnit : '',
      });
    }

    const imported: CompartmentFormState[] = Array.from(compMap.entries()).map(([name, items]) => ({
      clientKey: newCompartmentKey(),
      name,
      description: '',
      imageUrl: '',
      isHeader: false,
      containerType: 'compartment',
      isSealed: false,
      isInline: false,
      parentCompartmentId: '',
      items,
    }));

    if (!(await replaceAllCompartments(imported))) return;
    setCsvPreview(null);
    toast.success(
      `Imported ${imported.length} location${imported.length === 1 ? '' : 's'} with ${csvPreview.length} item${csvPreview.length === 1 ? '' : 's'} from CSV`
    );
    // Imported rows are names on a page, not catalog links. Saying so here is
    // what stops a template looking finished while tracking nothing — the
    // "linked" count in the toolbar is the follow-up.
    if (templateId) {
      toast('Save, then use “Link to inventory” to connect these to your catalog', { icon: '🔗' });
    }
  };

  // ---------------------------------------------------------------------------
  // Collapse / expand all compartments
  // ---------------------------------------------------------------------------

  const expandAllCompartments = () => {
    const all = new Set<string>();
    compartments.forEach((c) => all.add(c.id ?? c.clientKey));
    setExpandedCompartments(all);
  };

  const collapseAllCompartments = () => {
    setExpandedCompartments(new Set());
  };

  const toggleItemExpanded = (itemKey: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(itemKey)) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
  };

  // ---------------------------------------------------------------------------
  // Preview: build a mock EquipmentCheckTemplate from current form state
  // ---------------------------------------------------------------------------

  const buildPreviewTemplate = useCallback((): EquipmentCheckTemplate => {
    return {
      id: templateId ?? 'preview',
      organizationId: '',
      name: form.name || 'Untitled Template',
      ...(form.description ? { description: form.description } : {}),
      checkTiming: form.checkTiming,
      templateType: form.templateType,
      ...(form.assignedPositions.length > 0 ? { assignedPositions: form.assignedPositions } : {}),
      ...(form.apparatusType ? { apparatusType: form.apparatusType } : {}),
      ...(form.apparatusId ? { apparatusId: form.apparatusId } : {}),
      isActive: form.isActive,
      sortOrder: 0,
      contentRevision: 0,
      compartments: compartments.map((c, cIdx) => ({
        id: c.id ?? `preview-comp-${c.clientKey}`,
        templateId: templateId ?? 'preview',
        name: c.isInline ? '' : c.name || 'Untitled Compartment',
        ...(c.isInline ? { isInline: true } : {}),
        ...(c.description ? { description: c.description } : {}),
        sortOrder: cIdx,
        ...(c.imageUrl ? { imageUrl: c.imageUrl } : {}),
        ...(c.isHeader ? { isHeader: true } : {}),
        containerType: c.containerType || 'compartment',
        isSealed: c.isSealed,
        ...(c.parentCompartmentId ? { parentCompartmentId: c.parentCompartmentId } : {}),
        items: c.items.map((item, iIdx): CheckTemplateItem => ({
          id: item.id ?? `preview-item-${item.clientKey}`,
          compartmentId: c.id ?? `preview-comp-${c.clientKey}`,
          name: item.name || 'Untitled Item',
          ...(item.description ? { description: item.description } : {}),
          sortOrder: iIdx,
          checkType: item.checkType,
          isRequired: item.isRequired,
          ...(item.requiredQuantity ? { requiredQuantity: Number(item.requiredQuantity) } : {}),
          ...(item.expectedQuantity ? { expectedQuantity: Number(item.expectedQuantity) } : {}),
          ...(item.criticalMinimumQuantity ? { criticalMinimumQuantity: Number(item.criticalMinimumQuantity) } : {}),
          ...(item.minLevel ? { minLevel: Number(item.minLevel) } : {}),
          ...(item.levelUnit ? { levelUnit: item.levelUnit } : {}),
          ...(item.countUnit ? { countUnit: item.countUnit } : {}),
          // What the crew screen shows; a linked catalog unit is not known here.
          ...(item.countUnit && !item.inventoryItemId ? { unitOfMeasure: item.countUnit } : {}),
          ...(item.serialNumber ? { serialNumber: item.serialNumber } : {}),
          ...(item.lotNumber ? { lotNumber: item.lotNumber } : {}),
          ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
          hasExpiration: item.hasExpiration,
          ...(item.expirationDate ? { expirationDate: item.expirationDate } : {}),
          expirationWarningDays: item.expirationWarningDays ? Number(item.expirationWarningDays) : 30,
        })),
      })),
    };
  }, [form, compartments, templateId]);

  /**
   * Remount the crew preview only when an answer it holds stops making sense.
   *
   * The docked preview never unmounts while the canvas is edited, so
   * `EquipmentCheckForm` keeps whatever was typed into it. Now that preview ids
   * come from `clientKey`, adding, deleting, reordering or renaming an item
   * cannot mis-assign an answer — a deleted item's answer is simply orphaned.
   * The one edit that invalidates one is changing an item's check type, which
   * leaves a count recorded against a pass/fail control. So that is the only
   * edit that resets it: keying on the whole structure meant every added item
   * wiped the answers an author had just been trying.
   */
  const previewCheckTypesRef = useRef(new Map<string, CheckType>());
  const [previewResetToken, setPreviewResetToken] = useState(0);
  useEffect(() => {
    const next = new Map<string, CheckType>();
    let typeChanged = false;
    for (const compartment of compartments) {
      for (const item of compartment.items) {
        const id = item.id ?? item.clientKey;
        next.set(id, item.checkType);
        const previous = previewCheckTypesRef.current.get(id);
        if (previous !== undefined && previous !== item.checkType) typeChanged = true;
      }
    }
    previewCheckTypesRef.current = next;
    if (typeChanged) setPreviewResetToken((token) => token + 1);
  }, [compartments]);

  // ---------------------------------------------------------------------------
  // Template stats
  // ---------------------------------------------------------------------------

  const stats = useMemo(() => {
    const realCompartments = compartments.filter((c) => !c.isHeader);
    // Section headers and statements are read, not checked.
    const allItems = realCompartments.flatMap((c) => c.items).filter((item) => !isStructuralItem(item));
    return {
      compartmentCount: realCompartments.length,
      totalItems: allItems.length,
      requiredItems: allItems.filter((i) => i.isRequired).length,
    };
  }, [compartments]);

  useEffect(() => {
    const bar = topBarRef.current;
    if (!bar) return;
    const updateHeight = () => {
      // Between 640px and 767px the rail renders while the bar is itself
      // pushed down by the fixed mobile header, so the bar's height alone is
      // not where it ends. Its resolved sticky `top` is exactly that inset.
      const stickyTop = Number.parseFloat(window.getComputedStyle(bar).top);
      setTopBarHeight(bar.getBoundingClientRect().height + (Number.isFinite(stickyTop) ? stickyTop : 0));
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(bar);
    // The inset is a breakpoint, not a size, so crossing 768px can leave the
    // bar's own box unchanged; listen for the resize as well.
    window.addEventListener('resize', updateHeight);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateHeight);
    };
    // Loading swaps the whole editor for a spinner, so the bar this observed is
    // gone by the time a template has loaded; re-attach to the new one.
  }, [loading]);

  useEffect(() => {
    const bar = actionBarRef.current;
    if (!bar) {
      setActionBarHeight(0);
      return;
    }
    const updateHeight = () => setActionBarHeight(bar.getBoundingClientRect().height);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(bar);
    return () => observer.disconnect();
    // The bar's presence depends on the breakpoints and on two different
    // counts — the phone bar appears with the first item, the tablet bar with
    // the first location — so both are dependencies. Without the location
    // count, adding the first empty location on a tablet mounts a bar the page
    // has reserved no clearance for, and it covers the last row.
  }, [stats.totalItems, compartments.length, isLaptop, isWideCanvas]);

  /**
   * How much of this template is wired to the inventory catalog.
   *
   * Derived from what is on screen rather than fetched, so it stays honest
   * while the template is being edited — adding an unlinked item should move
   * the number immediately, not after a save and a reload. Mirrors the
   * backend's rule: a header or statement names no object and an unnamed row
   * cannot be matched against anything, so none counts against coverage.
   */
  const coverage = useMemo<LinkCoverage>(() => {
    const items = compartments
      .filter((c) => !c.isHeader)
      .flatMap((c) => c.items)
      .filter((i) => !isStructuralItem(i) && i.name.trim());
    const linked = items.filter((i) => Boolean(i.inventoryItemId)).length;
    return { linkable: items.length, linked, unlinked: items.length - linked };
  }, [compartments]);

  // ---------------------------------------------------------------------------
  // Drag & Drop
  // ---------------------------------------------------------------------------

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const compartmentKey = useCallback((comp: CompartmentFormState, _flatIdx: number) => comp.id ?? comp.clientKey, []);

  // Canonical depth-first display order is shared with reorder persistence.
  const orderedCompartments = useMemo(
    () =>
      buildOrderedCompartments(compartments).map(({ node, depth }) => ({
        comp: node,
        idx: compartments.indexOf(node),
        depth,
      })),
    [compartments]
  );

  // Only persisted records are draggable: backing-array positions are not
  // identities, and cannot produce a safe ordered_ids API payload.
  const compartmentIds = useMemo(
    () => orderedCompartments.flatMap(({ comp }) => (comp.id ? [comp.id] : [])),
    [orderedCompartments]
  );

  /**
   * How a group placed directly on the checklist is named where a name is
   * needed — a Move to list. It has none, so it is named by where it sits.
   */
  const inlineGroupLabel = useCallback(
    (group: CompartmentFormState) => {
      const roots = orderedCompartments.filter(({ depth }) => depth === 0).map(({ comp }) => comp);
      const inlineCount = roots.filter((candidate) => candidate.isInline).length;
      if (inlineCount <= 1) return 'Directly on the checklist';
      const position = roots.indexOf(group);
      const above = position > 0 ? roots[position - 1] : undefined;
      return above
        ? `Directly on the checklist, after ${above.name.trim() || 'an unnamed location'}`
        : 'Directly on the checklist, at the top';
    },
    [orderedCompartments]
  );

  const compartmentPath = useCallback(
    (targetIdx: number) => {
      const names: string[] = [];
      const visited = new Set<number>();
      let currentIdx: number | undefined = targetIdx;
      while (currentIdx !== undefined && !visited.has(currentIdx)) {
        visited.add(currentIdx);
        const current: CompartmentFormState | undefined = compartments[currentIdx];
        if (!current) break;
        if (current.isInline) {
          names.unshift(inlineGroupLabel(current));
          break;
        }
        names.unshift(current.name.trim() || `Untitled ${containerTypeLabel(current.containerType)}`);
        currentIdx = current.parentCompartmentId
          ? compartments.findIndex((candidate) => candidate.id === current.parentCompartmentId)
          : undefined;
        if (currentIdx === -1) currentIdx = undefined;
      }
      return names.join(' / ');
    },
    [compartments, inlineGroupLabel]
  );

  /**
   * Nesting by indent/outdent rather than by a "stored inside" select.
   *
   * The select asked the author to name a parent out of a flat list of every
   * other location; the two buttons ask the same question of the row directly
   * above, which is where the answer already is on screen. The underlying
   * `parentCompartmentId` is unchanged either way — as is its persistence,
   * which rides the next save like every other compartment field.
   */
  const indentTargetId = useCallback(
    (comp: CompartmentFormState): string | undefined => {
      if (comp.isHeader) return undefined;
      const position = orderedCompartments.findIndex(({ comp: candidate }) => candidate.clientKey === comp.clientKey);
      if (position < 0) return undefined;
      const depth = orderedCompartments[position]?.depth ?? 0;
      for (let cursor = position - 1; cursor >= 0; cursor -= 1) {
        const entry = orderedCompartments[cursor];
        if (!entry || entry.depth < depth) return undefined;
        if (entry.depth !== depth) continue;
        // A section header is a caption in the list, not a container.
        if (entry.comp.isHeader) return undefined;
        // Only a persisted row can be named as a parent: the id is the link.
        return entry.comp.id;
      }
      return undefined;
    },
    [orderedCompartments]
  );

  const canIndentCompartment = (comp: CompartmentFormState) => {
    const target = indentTargetId(comp);
    if (!target) return false;
    return storedInsideOptions(compartments, comp).some((option) => option.id === target);
  };

  const indentCompartment = (idx: number) => {
    const comp = compartments[idx];
    if (!comp) return;
    const target = indentTargetId(comp);
    if (!target || !canIndentCompartment(comp)) return;
    updateCompartmentField(idx, { parentCompartmentId: target });
  };

  const outdentCompartment = (idx: number) => {
    const comp = compartments[idx];
    if (!comp?.parentCompartmentId) return;
    const parent = compartments.find((candidate) => candidate.id === comp.parentCompartmentId);
    updateCompartmentField(idx, { parentCompartmentId: parent?.parentCompartmentId ?? '' });
  };

  const handleCompartmentDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    // reorderCompartment rejects cross-parent drops. Dragging a parent moves
    // its subtree because the returned array is canonical depth-first order.
    const reordered = reorderCompartment(compartments, activeId, overId);
    if (isEditing && templateId) {
      try {
        await ensureDraftBeforeStructureEdit();
        await equipmentCheckService.reorderCompartments(templateId, orderedCompartmentIds(reordered));
      } catch {
        toast.error('Could not reorder compartment. Its original order was restored.');
        return;
      }
    }
    setCompartments((prev) => reorderCompartment(prev, activeId, overId));
    markDirty();
  };

  const handleItemDragEnd = async (compIdx: number, event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const comp = compartments[compIdx];
    if (!comp) return;

    const itemIds = comp.items.map((item) => item.id ?? item.clientKey);
    const oldIndex = itemIds.indexOf(String(active.id));
    const newIndex = itemIds.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;

    const reorderedItems = [...comp.items];
    const [movedItem] = reorderedItems.splice(oldIndex, 1);
    if (!movedItem) return;
    reorderedItems.splice(newIndex, 0, movedItem);
    if (isEditing && comp.id) {
      const savedIds = reorderedItems.map((item) => item.id).filter((id): id is string => Boolean(id));
      if (savedIds.length > 0) {
        try {
          await ensureDraftBeforeStructureEdit();
          await equipmentCheckService.reorderItems(comp.id, savedIds);
        } catch {
          setExpandedItems((prev) => new Set(prev).add(movedItem.id ?? movedItem.clientKey));
          toast.error(`Could not reorder “${movedItem.name || 'item'}.” Its original order was restored.`);
          return;
        }
      }
    }
    setCompartments((prev) => {
      const next = [...prev];
      const currentCompIdx = next.findIndex((candidate) => candidate.clientKey === comp.clientKey);
      const c = next[currentCompIdx];
      if (!c) return prev;
      const currentOldIndex = c.items.findIndex((candidate) => (candidate.id ?? candidate.clientKey) === active.id);
      const currentNewIndex = c.items.findIndex((candidate) => (candidate.id ?? candidate.clientKey) === over.id);
      if (currentOldIndex < 0 || currentNewIndex < 0) return prev;
      const items = [...c.items];
      const [moved] = items.splice(currentOldIndex, 1);
      if (!moved) return prev;
      items.splice(currentNewIndex, 0, moved);
      next[currentCompIdx] = { ...c, items };
      return next;
    });
  };

  // ---------------------------------------------------------------------------
  // Render: Loading
  // ---------------------------------------------------------------------------

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" role="alert">
        <h1 className="text-theme-text-primary text-lg font-semibold">This checklist could not be loaded</h1>
        <p className="text-theme-text-secondary mt-1 text-sm">{loadError}</p>
        <button
          type="button"
          className="btn-primary mt-4"
          onClick={() => {
            if (templateId) void loadTemplate(templateId);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Item Row
  // ---------------------------------------------------------------------------

  /**
   * `phone` is the full-screen editor below 640px. It pairs the short fields
   * two to a row, uses one-line help, and turns Required into a switch row;
   * the panel layout from 640px up is untouched. Field hints sit under the
   * input there rather than above it, so a pair's two inputs line up even
   * when one hint wraps and the other does not.
   */
  const renderItemEditorFields = (
    compIdx: number,
    itemIdx: number,
    item: ItemFormState,
    isHeader: boolean,
    phone = false
  ) => {
    const fieldHint = (text: string) => (
      <p
        className={
          phone ? 'text-theme-text-muted mt-1 text-[11px] leading-tight' : 'text-theme-text-secondary mb-1 text-xs'
        }
      >
        {text}
      </p>
    );
    // Distinct from the row's own ids: both can be on the page at once.
    const fieldId = (field: string) => `item-editor-${field}-${itemKeyOf(item)}`;
    const requiredLabelId = `item-required-${item.id ?? item.clientKey}`;
    return (
      <div className="space-y-3">
        <h3 className="text-theme-text-primary text-sm font-semibold sm:hidden">Essentials</h3>
        {/* Name + Description */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor={fieldId('name')}>
              {isHeader ? 'Header Title' : 'Name'}
            </label>
            <input
              id={fieldId('name')}
              type="text"
              className={inputClass}
              placeholder={isHeader ? 'e.g. Medical Supplies' : 'Item name'}
              value={item.name}
              onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { name: e.target.value })}
            />
          </div>
          <div className="hidden sm:block">
            <label className={labelClass} htmlFor={fieldId('description')}>
              {isHeader ? 'Subtitle' : 'Description'}
            </label>
            <input
              id={fieldId('description')}
              type="text"
              className={inputClass}
              placeholder={isHeader ? 'Optional subtitle shown below the header' : 'Optional description'}
              value={item.description}
              onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { description: e.target.value })}
            />
          </div>
        </div>

        {!isHeader && (
          <>
            <div
              className={
                phone ? 'grid grid-cols-2 gap-x-3 gap-y-4' : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'
              }
            >
              {/* Check Type */}
              <div className={phone ? 'col-span-2' : undefined}>
                <label className={labelClass} htmlFor={fieldId('check-type')}>
                  Check Type
                </label>
                <select
                  id={fieldId('check-type')}
                  className={selectClass}
                  value={item.checkType}
                  onChange={(e) =>
                    updateItemFieldWithAutoSave(compIdx, itemIdx, {
                      checkType: e.target.value as ItemFormState['checkType'],
                    })
                  }
                >
                  {CHECK_TYPES.map((ct) => (
                    <option key={ct.value} value={ct.value}>
                      {ct.label}
                      {CHECK_TYPE_STORES[ct.value as keyof typeof CHECK_TYPE_STORES]
                        ? ` — ${CHECK_TYPE_STORES[ct.value as keyof typeof CHECK_TYPE_STORES]}`
                        : ''}
                    </option>
                  ))}
                </select>
                {phone
                  ? CHECK_TYPE_SUMMARY[item.checkType] && (
                      <p className="text-theme-text-muted mt-1 text-xs">{CHECK_TYPE_SUMMARY[item.checkType]}</p>
                    )
                  : CHECK_TYPE_HELP[item.checkType] && (
                      <p className="text-theme-text-muted mt-1 text-[10px] leading-tight">
                        {CHECK_TYPE_HELP[item.checkType]}
                      </p>
                    )}
              </div>

              {/* Required */}
              {phone ? (
                <div className="col-span-2 flex min-h-11 items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p id={requiredLabelId} className="text-theme-text-primary text-sm font-medium">
                      Required
                    </p>
                    <p className="text-theme-text-muted text-xs">The crew must answer it to submit</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.isRequired}
                    aria-labelledby={requiredLabelId}
                    onClick={() => updateItemFieldWithAutoSave(compIdx, itemIdx, { isRequired: !item.isRequired })}
                    className="mobile-touch-target flex shrink-0 items-center justify-center"
                  >
                    <span className={`toggle-track-sm ${item.isRequired ? 'bg-blue-600' : 'bg-theme-surface-border'}`}>
                      <span className={`toggle-knob-sm ${item.isRequired ? 'translate-x-6' : 'translate-x-1'}`} />
                    </span>
                  </button>
                </div>
              ) : (
                <div className="flex items-end pb-2">
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className={checkboxClass}
                      checked={item.isRequired}
                      onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { isRequired: e.target.checked })}
                    />
                    Required
                  </label>
                </div>
              )}

              {(item.checkType === 'count' || item.checkType === 'level' || item.checkType === 'expiry') && (
                <h3
                  className={`text-theme-text-primary border-theme-surface-border border-t pt-4 text-sm font-semibold sm:hidden ${phone ? 'col-span-2' : ''}`}
                >
                  Check settings
                </h3>
              )}

              {/* Conditional: Quantity */}
              {item.checkType === 'count' && (
                <>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('par')}>
                      Par
                    </label>
                    {!phone && fieldHint('Restock up to this; short of par is not a failure')}
                    <input
                      inputMode="decimal"
                      id={fieldId('par')}
                      type="number"
                      className={inputClass}
                      min="0"
                      placeholder="0"
                      value={item.expectedQuantity}
                      onChange={(e) =>
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { expectedQuantity: e.target.value })
                      }
                    />
                    {phone && fieldHint('Restock up to this')}
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('min-to-pass')}>
                      Min to Pass
                    </label>
                    {!phone && fieldHint('Below this count, the line fails')}
                    <input
                      inputMode="decimal"
                      id={fieldId('min-to-pass')}
                      type="number"
                      className={inputClass}
                      min="0"
                      placeholder="0"
                      value={item.requiredQuantity}
                      onChange={(e) =>
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { requiredQuantity: e.target.value })
                      }
                    />
                    {phone && fieldHint('Below this fails')}
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('critical-min')}>
                      <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-red-500" />
                      Critical Min
                    </label>
                    {!phone && fieldHint('Below this, the line fails and leadership is alerted')}
                    <input
                      inputMode="decimal"
                      id={fieldId('critical-min')}
                      type="number"
                      className={inputClass}
                      min="0"
                      placeholder="0"
                      value={item.criticalMinimumQuantity}
                      onChange={(e) =>
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { criticalMinimumQuantity: e.target.value })
                      }
                    />
                    {phone && fieldHint('Below this fails and alerts')}
                  </div>
                  <div>
                    <label
                      className={labelClass}
                      htmlFor={item.inventoryItemId ? undefined : `count-unit-${item.id ?? item.clientKey}`}
                    >
                      Counted in
                    </label>
                    {item.inventoryItemId ? (
                      // A linked position counts in the catalog's unit, because
                      // that is the unit a stock swap moves into it.
                      <p className="text-theme-text-muted text-xs">The linked inventory item&apos;s unit</p>
                    ) : (
                      // Same shape as the level-unit picker: a preset, or Custom
                      // with a text box. A blank unit reads as Custom-and-empty,
                      // which is "no unit".
                      <div className={phone ? 'flex flex-col gap-1.5' : 'flex gap-1.5'}>
                        <select
                          id={`count-unit-${item.id ?? item.clientKey}`}
                          className={selectClass}
                          value={
                            COUNT_UNIT_PRESETS.includes(item.countUnit as (typeof COUNT_UNIT_PRESETS)[number])
                              ? item.countUnit
                              : '__custom__'
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItemFieldWithAutoSave(compIdx, itemIdx, {
                              countUnit: val === '__custom__' ? '' : val,
                            });
                          }}
                        >
                          {COUNT_UNIT_PRESETS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                          <option value="__custom__">Custom or none…</option>
                        </select>
                        {!COUNT_UNIT_PRESETS.includes(item.countUnit as (typeof COUNT_UNIT_PRESETS)[number]) && (
                          <input
                            type="text"
                            className={inputClass}
                            maxLength={50}
                            placeholder="e.g. vials (blank for none)"
                            aria-label={`Custom count unit for ${item.name.trim() || 'item'}`}
                            value={item.countUnit}
                            onChange={(e) =>
                              updateItemFieldWithAutoSave(compIdx, itemIdx, { countUnit: e.target.value })
                            }
                          />
                        )}
                      </div>
                    )}
                    {!phone && fieldHint('Count a partial pack in the smaller unit')}
                  </div>
                  {countOrderProblem(item) && (
                    <p
                      className={`text-theme-alert-warning-text text-xs ${phone ? 'col-span-2' : 'col-span-full'}`}
                      role="status"
                    >
                      {countOrderProblem(item)} They should run Critical Min ≤ Min to Pass ≤ Par.
                    </p>
                  )}
                </>
              )}

              {/* Conditional: Level */}
              {item.checkType === 'level' && (
                <>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('min-level')}>
                      Min Level
                    </label>
                    <input
                      inputMode="decimal"
                      id={fieldId('min-level')}
                      type="number"
                      className={inputClass}
                      min="0"
                      step="0.1"
                      placeholder="0"
                      value={item.minLevel}
                      onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { minLevel: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('level-unit')}>
                      Unit
                    </label>
                    <div className={phone ? 'flex flex-col gap-1.5' : 'flex gap-1.5'}>
                      <select
                        id={fieldId('level-unit')}
                        className={selectClass}
                        value={
                          LEVEL_UNIT_PRESETS.includes(item.levelUnit as (typeof LEVEL_UNIT_PRESETS)[number])
                            ? item.levelUnit
                            : '__custom__'
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val !== '__custom__') {
                            updateItemFieldWithAutoSave(compIdx, itemIdx, { levelUnit: val });
                          }
                        }}
                      >
                        {LEVEL_UNIT_PRESETS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                        <option value="__custom__">Custom…</option>
                      </select>
                      {!LEVEL_UNIT_PRESETS.includes(item.levelUnit as (typeof LEVEL_UNIT_PRESETS)[number]) && (
                        <input
                          aria-label="Custom unit"
                          type="text"
                          className={inputClass}
                          placeholder="Custom unit"
                          value={item.levelUnit}
                          onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { levelUnit: e.target.value })}
                        />
                      )}
                    </div>
                  </div>
                </>
              )}

              {/* Conditional: Serial/Lot */}
              {(item.checkType === 'expiry' || item.checkType === 'count') && (
                <>
                  {/* A new row on a phone, so Serial and Lot pair with each other
                      rather than Serial filling the gap beside Critical Min. */}
                  <div className={phone ? 'col-start-1' : undefined}>
                    <label className={labelClass} htmlFor={fieldId('serial')}>
                      Serial #
                    </label>
                    <input
                      id={fieldId('serial')}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      type="text"
                      className={inputClass}
                      placeholder="Serial number"
                      value={item.serialNumber}
                      onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { serialNumber: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('lot')}>
                      Lot #
                    </label>
                    <input
                      id={fieldId('lot')}
                      type="text"
                      className={inputClass}
                      placeholder="Lot number"
                      value={item.lotNumber}
                      onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { lotNumber: e.target.value })}
                    />
                  </div>
                </>
              )}

              {/* Image URL */}
              <div className="hidden sm:block">
                <label className={labelClass} htmlFor={fieldId('image')}>
                  <Image className="mr-1 inline h-3.5 w-3.5" />
                  Image URL
                </label>
                <input
                  id={fieldId('image')}
                  type="text"
                  className={inputClass}
                  placeholder="https://..."
                  value={item.imageUrl}
                  onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { imageUrl: e.target.value })}
                />
              </div>
            </div>

            <h3 className="text-theme-text-primary border-theme-surface-border border-t pt-4 text-sm font-semibold sm:hidden">
              Inventory and expiration
            </h3>

            {/* Inventory link — connects to the catalog for ready-stock + swaps */}
            <div>
              <label className={labelClass} htmlFor={fieldId('inventory')}>
                <Package className="mr-1 inline h-3.5 w-3.5" />
                Linked Inventory Item
              </label>
              <InventoryItemPicker
                controlProps={{ id: fieldId('inventory') }}
                value={item.inventoryItemId || undefined}
                canCreateInventory={canManageInventory}
                canCreateMedical={canManageMedical}
                searchScope={catalogScope}
                createTrackingType={trackingTypeForCheck(item.checkType)}
                onChange={(id) => updateItemFieldWithAutoSave(compIdx, itemIdx, { inventoryItemId: id ?? '' })}
              />
              {phone ? (
                <p className="text-theme-text-muted mt-1 text-xs">Tracks replacement stock and lot swaps.</p>
              ) : (
                <p className="text-theme-text-muted mt-1 text-[11px]">
                  Link to track replacement stock and enable lot swaps during checks. The count and minimum above stay
                  on this position — the same item can be stocked in other places, each counted on its own.
                </p>
              )}
            </div>

            {/* Expiration row */}
            <div
              className={
                phone ? 'grid grid-cols-2 gap-x-3 gap-y-3' : 'flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end'
              }
            >
              <label
                className={`text-theme-text-secondary flex items-center gap-2 text-sm ${phone ? 'col-span-2 min-h-11' : ''}`}
              >
                <input
                  type="checkbox"
                  className={checkboxClass}
                  checked={item.hasExpiration || item.checkType === 'expiry'}
                  // A Date line is its expiration; unticking it would leave a
                  // date check with nothing to check.
                  disabled={item.checkType === 'expiry'}
                  title={item.checkType === 'expiry' ? 'A Date line always has an expiration' : undefined}
                  onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { hasExpiration: e.target.checked })}
                />
                <AlertTriangle className="h-3.5 w-3.5" />
                Has Expiration
              </label>
              {(item.hasExpiration || item.checkType === 'expiry') && (
                <>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('expiration-date')}>
                      Expiration Date
                    </label>
                    <input
                      id={fieldId('expiration-date')}
                      type="date"
                      className={`${inputClass} ${dateLineMissingDate(item) ? 'border-amber-500' : ''}`}
                      aria-invalid={dateLineMissingDate(item)}
                      value={item.expirationDate}
                      onChange={(e) =>
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationDate: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={fieldId('warning-days')}>
                      Warning Days
                    </label>
                    <input
                      inputMode="decimal"
                      id={fieldId('warning-days')}
                      type="number"
                      className={inputClass}
                      min="0"
                      placeholder="30"
                      value={item.expirationWarningDays}
                      // Never blank in the record, so an emptied box takes the default rather
                      // than showing nothing while the old number still applies.
                      onBlur={() => {
                        if (!item.expirationWarningDays.trim())
                          updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationWarningDays: '30' });
                      }}
                      onChange={(e) =>
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationWarningDays: e.target.value })
                      }
                    />
                  </div>
                </>
              )}
            </div>

            <details className="border-theme-surface-border border-t pt-1 sm:hidden">
              <summary className="text-theme-text-primary flex min-h-[44px] cursor-pointer list-none items-center justify-between text-sm font-semibold [&::-webkit-details-marker]:hidden">
                Optional details
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </summary>
              <div className="space-y-3 pb-2">
                <div>
                  <label className={labelClass} htmlFor={fieldId('description-more')}>
                    Description
                  </label>
                  <input
                    id={fieldId('description-more')}
                    type="text"
                    className={inputClass}
                    placeholder="Optional description"
                    value={item.description}
                    onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { description: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor={fieldId('image-more')}>
                    <Image className="mr-1 inline h-3.5 w-3.5" />
                    Image URL
                  </label>
                  <input
                    id={fieldId('image-more')}
                    type="text"
                    className={inputClass}
                    placeholder="https://..."
                    value={item.imageUrl}
                    onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { imageUrl: e.target.value })}
                  />
                </div>
              </div>
            </details>
          </>
        )}
      </div>
    );
  };

  /**
   * One item, edited in place.
   *
   * Everything a crew member will be asked — the name, the kind of answer, and
   * the one number that answer is graded against — is on the row itself. The
   * disclosure below it holds only what a template rarely sets (description,
   * serial and lot, image, critical minimum, the catalog link) so that opening
   * it is never a prerequisite for a complete item.
   */
  const renderItem = (
    compIdx: number,
    itemIdx: number,
    item: ItemFormState,
    dragHandleProps?: Record<string, unknown>,
    totalItems?: number
  ) => {
    const itemKey = item.id ?? item.clientKey;
    const anchorId = `item-row-${itemKey}`;
    const isItemExpanded = expandedItems.has(itemKey);
    const compKey = getCompKey(compIdx);
    const isSelected = selectedItems[compKey]?.has(itemKey) ?? false;
    const isMobileSelectionMode = !isLaptop && mobileSelectionLocations.has(compKey);
    const isInlineEditing = inlineEditKey === itemKey;
    const itemCount = totalItems ?? compartments[compIdx]?.items.length ?? 0;

    const isHeader = item.checkType === 'header';
    const isStructural = isHeader || item.checkType === 'text';
    const isFlagged = blockerAnchorIds.has(anchorId);

    if (item.saveStatus) {
      return (
        <div
          key={itemKey}
          className="border-theme-surface-border bg-theme-surface flex min-h-12 items-center gap-3 rounded-md border px-3 py-2"
          aria-label={`${item.name} ${item.saveStatus === 'saving' ? 'Saving' : 'Not saved'}`}
        >
          {item.saveStatus === 'saving' ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-500" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
          )}
          <span className="text-theme-text-primary min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
          <span
            className={`text-xs ${item.saveStatus === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-theme-text-muted'}`}
          >
            {item.saveStatus === 'saving' ? 'Saving…' : 'Not saved'}
          </span>
          {item.saveStatus === 'failed' && item.clientKey && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="touch:min-h-[44px] touch:min-w-[44px] rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/20"
                onClick={() => {
                  const job = quickAddJobs.current[item.clientKey ?? ''];
                  if (job) runQuickAdd(job);
                }}
              >
                Retry
              </button>
              <button
                type="button"
                className="touch:min-h-[44px] touch:min-w-[44px] rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                onClick={() => {
                  delete quickAddJobs.current[item.clientKey ?? ''];
                  replaceQuickAddItem(compKey, item.clientKey ?? '', null);
                }}
              >
                Remove
              </button>
            </div>
          )}
        </div>
      );
    }

    const itemSummary = formatItemSummary(item);

    const itemActionsMenu = (
      <RowActionMenu label={`Actions for ${item.name.trim() || 'item'}`} title={item.name.trim() || 'Untitled item'}>
        <button
          type="button"
          className={mobileMenuItemClass}
          onClick={(e) => {
            if (isLaptop) {
              window.setTimeout(() => document.getElementById(`item-name-${itemKey}`)?.focus(), 0);
              return;
            }
            // After the action sheet's focus restore, not before it: the
            // inline field commits on blur, so a restore landing after its
            // autofocus would end the rename as it began.
            e.stopPropagation();
            window.setTimeout(() => startInlineEdit(itemKey, item.name, e), 0);
          }}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" /> Rename
        </button>
        <button
          type="button"
          className={mobileMenuItemClass}
          disabled={itemIdx === 0}
          onClick={() => void moveItem(compIdx, itemIdx, 'up')}
        >
          <ChevronUp className="h-4 w-4" aria-hidden="true" /> Move up
        </button>
        <button
          type="button"
          className={mobileMenuItemClass}
          disabled={itemIdx === itemCount - 1}
          onClick={() => void moveItem(compIdx, itemIdx, 'down')}
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" /> Move down
        </button>
        <button type="button" className={mobileMenuItemClass} onClick={() => void duplicateItem(compIdx, itemIdx)}>
          <Copy className="h-4 w-4" aria-hidden="true" /> Duplicate
        </button>
        {(!hasInlineGroup ||
          compartments.filter(
            (candidate, candidateIdx) =>
              !candidate.isHeader && candidateIdx !== compIdx && (!isEditing || !item.id || Boolean(candidate.id))
          ).length > 0) && (
          <label className={`${mobileMenuItemClass} flex-col items-stretch gap-1`}>
            <span className="flex items-center gap-3">
              <ArrowRightLeft className="h-4 w-4" aria-hidden="true" /> Move to compartment
            </span>
            <select
              className="form-input min-h-[44px] text-sm"
              value={compIdx}
              aria-label={`Move ${item.name || 'item'} to compartment; current destination ${compartmentPath(compIdx)}`}
              onChange={(e) => {
                const destination = Number(e.target.value);
                if (destination === MOVE_TO_NEW_INLINE) void moveItemsToChecklist(compIdx, [itemIdx]);
                else void moveItemToCompartment(compIdx, itemIdx, destination);
              }}
            >
              <option value={compIdx} disabled>
                Current: {compartmentPath(compIdx)}
              </option>
              {!hasInlineGroup && <option value={MOVE_TO_NEW_INLINE}>Directly on the checklist</option>}
              {compartments.map((candidate, candidateIdx) =>
                !candidate.isHeader && candidateIdx !== compIdx && (!isEditing || !item.id || Boolean(candidate.id)) ? (
                  <option key={candidate.id ?? candidateIdx} value={candidateIdx}>
                    {compartmentPath(candidateIdx)}
                  </option>
                ) : null
              )}
            </select>
          </label>
        )}
        <button
          type="button"
          className={mobileDestructiveMenuItemClass}
          onClick={() => void deleteItem(compIdx, itemIdx)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
        </button>
      </RowActionMenu>
    );

    // Phones keep the compact row and the full-height editor sheet: the canvas
    // row below puts four controls side by side, which is a laptop and tablet
    // affordance and cannot be tapped accurately at 375px.
    if (!isLaptop) {
      return (
        <div
          key={itemKey}
          id={anchorId}
          tabIndex={-1}
          className={`rounded-md border transition-colors ${
            highlightedItemKeys.has(item.clientKey)
              ? 'bg-blue-50 ring-2 ring-blue-400 dark:bg-blue-900/20'
              : isSelected
                ? 'border-blue-400 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-900/10'
                : isFlagged
                  ? 'border-amber-500/50 bg-amber-500/[0.06]'
                  : 'border-theme-surface-border bg-theme-surface'
          }`}
        >
          <div className="flex items-center gap-1.5 px-2">
            {isMobileSelectionMode && (
              <button
                type="button"
                className="flex min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center"
                onClick={() => toggleItemSelection(compIdx, itemIdx)}
                aria-label={`${item.name.trim() || 'Item'} selection checkbox`}
              >
                {isSelected ? (
                  <CheckSquare className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                ) : (
                  <Square className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
            {isInlineEditing ? (
              <input
                aria-label={`Name of ${item.name || 'item'}`}
                ref={inlineInputRef}
                type="text"
                className="text-theme-text-primary focus:ring-theme-focus-ring min-h-[44px] min-w-0 flex-1 rounded-sm border-b border-blue-400 bg-transparent px-1 text-sm font-medium outline-none focus:ring-2"
                value={inlineEditValue}
                onChange={(e) => setInlineEditValue(e.target.value)}
                onBlur={() => commitInlineEdit(compIdx, itemIdx)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitInlineEdit(compIdx, itemIdx);
                  if (e.key === 'Escape') cancelInlineEdit();
                }}
                autoFocus
              />
            ) : (
              <button
                type="button"
                className={`min-h-[44px] min-w-0 flex-1 py-2 text-left text-sm ${isHeader ? 'text-theme-text-primary font-bold' : item.name.trim() ? 'text-theme-text-primary font-medium' : 'text-theme-text-muted italic'}`}
                onClick={() => {
                  if (isMobileSelectionMode) {
                    toggleItemSelection(compIdx, itemIdx);
                  } else {
                    setMobileEditor({
                      compartmentKey: compartments[compIdx]?.clientKey ?? '',
                      itemKey: item.clientKey,
                    });
                  }
                }}
                aria-label={
                  isMobileSelectionMode
                    ? `${isSelected ? 'Deselect' : 'Select'} ${item.name.trim() || 'item'}`
                    : `Edit ${item.name.trim() || 'item'}`
                }
              >
                <span className="block truncate">
                  {item.name.trim() || (isHeader ? 'Untitled Header' : 'Untitled Item')}
                </span>
                <span className="text-theme-text-muted mt-0.5 block truncate text-xs font-normal">
                  {itemSummary.map(({ text }) => text).join(' · ')}
                </span>
              </button>
            )}
            {itemActionsMenu}
          </div>
        </div>
      );
    }

    // A placeholder is not a label: it disappears the moment a value loads, and
    // a saved count item then shows two adjacent bare numbers with nothing to
    // say which is the par and which is the minimum. The name sits *inside* the
    // field's box instead — visible at rest, costs ~13px against a standing
    // label's ~40px, and keeps the row on one line.
    const numberFieldClass =
      'border-theme-input-border bg-theme-input-bg focus-within:border-blue-400 flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1';
    const numberFieldLabelClass = 'text-theme-text-muted text-[10px] leading-none';
    // Widths are per-field because the ranges differ by an order of magnitude.
    // A level is a real operational reading — the SCBA cylinder pressures in
    // this repo's own fixtures are four digits, and the column is a Float, so
    // it also has to hold a decimal. Counts and warning days are small
    // integers. Sizing all three to the smallest would silently scroll a
    // threshold an author has to read at a glance.
    const numberInputClass =
      'numeric-compact text-theme-text-primary bg-transparent p-0 text-center text-[13px] tabular-nums outline-none';

    return (
      <div
        key={itemKey}
        id={anchorId}
        tabIndex={-1}
        className={`border-theme-surface-border/40 border-b last:border-b-0 ${
          highlightedItemKeys.has(item.clientKey)
            ? 'bg-blue-50 dark:bg-blue-900/20'
            : isSelected
              ? 'bg-blue-50/50 dark:bg-blue-900/10'
              : isFlagged
                ? 'rounded-sm border-l-[3px] border-l-amber-500 bg-amber-500/[0.06] pl-2'
                : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 py-1.5">
          <button
            type="button"
            className="text-theme-text-muted/60 hover:text-theme-text-muted flex-shrink-0 cursor-grab touch-none p-0.5 active:cursor-grabbing"
            onClick={(e) => e.stopPropagation()}
            aria-label={`Drag ${item.name.trim() || 'item'} to reorder`}
            {...(dragHandleProps ?? {})}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            className="flex-shrink-0 p-0.5"
            onClick={() => toggleItemSelection(compIdx, itemIdx)}
            aria-label={`${item.name.trim() || 'Item'} selection checkbox`}
          >
            {isSelected ? (
              <CheckSquare className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            ) : (
              <Square className="text-theme-text-muted/60 hover:text-theme-text-muted h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {isStructural && <Type className="text-theme-text-muted h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />}

          <input
            id={`item-name-${itemKey}`}
            type="text"
            aria-label={isHeader ? 'Header title' : 'Item name'}
            className={`text-theme-text-primary placeholder:text-theme-text-muted box-border min-w-[124px] shrink grow-0 basis-[176px] rounded-md border bg-transparent px-1.5 py-1.5 text-sm outline-none focus:border-blue-400 ${
              item.name.trim()
                ? 'hover:border-theme-surface-border border-transparent'
                : 'bg-theme-input-bg border-amber-500'
            } ${isStructural ? 'font-bold' : 'font-medium'}`}
            placeholder={isHeader ? 'Name this section…' : 'Name this item…'}
            value={item.name}
            onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { name: e.target.value })}
          />

          <div className="flex shrink-0 items-center gap-1.5" aria-label="Item summary">
            {itemSummary.map((summary) => (
              <span
                key={summary.text}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  summary.tone === 'problem'
                    ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                    : summary.tone === 'important'
                      ? 'bg-theme-surface-secondary text-theme-text-secondary'
                      : 'bg-theme-surface-secondary text-theme-text-muted'
                }`}
              >
                {summary.tone === 'problem' && <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
                {summary.text}
              </span>
            ))}
          </div>

          {isStructural ? (
            <span className="bg-theme-surface-secondary text-theme-text-muted rounded-full px-2 py-0.5 text-[11px] font-medium">
              {isHeader ? 'Section header' : 'Instruction'}
            </span>
          ) : (
            <div
              role="group"
              aria-label={`Check type for ${item.name.trim() || 'item'}`}
              className="bg-theme-surface-secondary grid min-w-[190px] shrink grow-0 basis-[200px] grid-cols-5 gap-0.5 rounded-lg p-0.5"
            >
              {CANVAS_CHECK_TYPES.map(({ value, label, Icon }) => {
                const active = item.checkType === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateItemFieldWithAutoSave(compIdx, itemIdx, { checkType: value })}
                    title={CHECK_TYPE_HELP[value]}
                    className={`flex min-h-7 items-center justify-center gap-1 rounded-md text-[11px] transition-colors ${
                      active
                        ? 'bg-theme-surface text-theme-text-primary font-semibold shadow-sm'
                        : 'text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    <Icon className="hidden h-3.5 w-3.5 min-[1700px]:block" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {/* One group so the row wraps as a unit — splitting it would leave a
              lone delete icon dangling on a line of its own. */}
          <div className="ml-auto flex shrink-0 flex-nowrap items-center justify-end gap-1.5">
            {item.checkType === 'count' && (
              <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                <span className={numberFieldClass}>
                  <span className={numberFieldLabelClass} aria-hidden="true">
                    par
                  </span>
                  <input
                    inputMode="decimal"
                    type="number"
                    min="0"
                    id={`item-par-${itemKey}`}
                    aria-label={`Par quantity for ${item.name.trim() || 'item'}`}
                    className={`${numberInputClass} w-8`}
                    value={item.expectedQuantity}
                    onChange={(e) =>
                      updateItemFieldWithAutoSave(compIdx, itemIdx, { expectedQuantity: e.target.value })
                    }
                  />
                </span>
                <span className={numberFieldClass}>
                  <span className={numberFieldLabelClass} aria-hidden="true">
                    min
                  </span>
                  <input
                    inputMode="decimal"
                    type="number"
                    min="0"
                    aria-label={`Minimum quantity for ${item.name.trim() || 'item'}`}
                    className={`${numberInputClass} w-8`}
                    value={item.requiredQuantity}
                    onChange={(e) =>
                      updateItemFieldWithAutoSave(compIdx, itemIdx, { requiredQuantity: e.target.value })
                    }
                  />
                </span>
              </div>
            )}
            {item.checkType === 'level' && (
              <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                <span className={`${numberFieldClass} ${item.minLevel.trim() ? '' : 'border-amber-500'}`}>
                  <span className={numberFieldLabelClass} aria-hidden="true">
                    min
                  </span>
                  <input
                    inputMode="decimal"
                    type="number"
                    min="0"
                    id={`item-min-level-${itemKey}`}
                    aria-label={`Minimum level for ${item.name.trim() || 'item'}`}
                    className={`${numberInputClass} w-10`}
                    value={item.minLevel}
                    onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { minLevel: e.target.value })}
                  />
                </span>
                <select
                  aria-label={`Level unit for ${item.name.trim() || 'item'}`}
                  // Sized for the longest unit plus the native dropdown arrow:
                  // `gallons` measures 35px at this size and the arrow takes
                  // ~18px, which a 56px box could not hold — it rendered
                  // "gallon" beside an operational threshold, with nothing to
                  // say the value had been cut.
                  className="border-theme-input-border bg-theme-input-bg text-theme-text-secondary w-[68px] rounded-md border px-0.5 py-1 text-[11px]"
                  value={item.levelUnit}
                  onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { levelUnit: e.target.value })}
                >
                  <option value="">unit</option>
                  {item.levelUnit && !(LEVEL_UNIT_PRESETS as readonly string[]).includes(item.levelUnit) && (
                    <option value={item.levelUnit}>{item.levelUnit}</option>
                  )}
                  {LEVEL_UNIT_PRESETS.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {item.checkType === 'expiry' && (
              <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                {/* A linked line reads its dates off the lots aboard, so only
                    an unlinked one carries a date of its own here. */}
                {!item.inventoryItemId && (
                  <input
                    type="date"
                    id={`item-expiry-date-${itemKey}`}
                    aria-label={`Expiration date for ${item.name.trim() || 'item'}`}
                    aria-invalid={dateLineMissingDate(item)}
                    className={`border-theme-input-border bg-theme-input-bg text-theme-text-secondary rounded-md border px-1 py-0.5 text-[11px] ${
                      dateLineMissingDate(item) ? 'border-amber-500' : ''
                    }`}
                    value={item.expirationDate}
                    onChange={(e) => updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationDate: e.target.value })}
                  />
                )}
                <span className={numberFieldClass} title="Days before the expiry date the crew is warned">
                  <input
                    inputMode="decimal"
                    type="number"
                    min="0"
                    aria-label={`Expiration warning days for ${item.name.trim() || 'item'}`}
                    className={`${numberInputClass} w-8`}
                    value={item.expirationWarningDays}
                    // Never blank in the record, so an emptied box takes the default rather
                    // than showing nothing while the old number still applies.
                    onBlur={() => {
                      if (!item.expirationWarningDays.trim())
                        updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationWarningDays: '30' });
                    }}
                    onChange={(e) =>
                      updateItemFieldWithAutoSave(compIdx, itemIdx, { expirationWarningDays: e.target.value })
                    }
                  />
                  <span className={numberFieldLabelClass} aria-hidden="true">
                    days
                  </span>
                </span>
              </div>
            )}

            {!isStructural && (
              <button
                type="button"
                aria-pressed={item.isRequired}
                onClick={() => updateItemFieldWithAutoSave(compIdx, itemIdx, { isRequired: !item.isRequired })}
                className={`min-h-6.5 min-w-[68px] shrink-0 rounded-full border px-2 text-[11px] transition-colors ${
                  item.isRequired
                    ? 'border-red-600/30 bg-red-600/[0.08] font-semibold text-red-700 dark:text-red-400'
                    : 'border-theme-surface-border bg-theme-surface text-theme-text-muted'
                }`}
              >
                {item.isRequired ? 'Required' : 'Optional'}
              </button>
            )}

            {!isStructural && (
              <button
                type="button"
                onClick={() => toggleItemExpanded(itemKey)}
                title={
                  item.inventoryItemId
                    ? 'Linked to inventory — open item settings to change it'
                    : 'Not linked to inventory'
                }
                aria-label={`${item.inventoryItemId ? 'Linked to inventory' : 'Not linked to inventory'} — ${item.name.trim() || 'item'}`}
                className={`flex min-h-6.5 w-[30px] shrink-0 items-center justify-center rounded-md border ${
                  item.inventoryItemId
                    ? 'border-theme-surface-border bg-theme-surface text-green-700 dark:text-green-400'
                    : 'border-theme-surface-border text-theme-text-muted/70 border-dashed'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => toggleItemExpanded(itemKey)}
              aria-expanded={isItemExpanded}
              aria-label={`${isItemExpanded ? 'Hide' : 'Show'} more settings for ${item.name.trim() || 'item'}`}
              className="text-theme-text-muted/70 hover:text-theme-text-primary shrink-0 p-0.5"
            >
              {isItemExpanded ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void deleteItem(compIdx, itemIdx)}
              aria-label={`Delete ${item.name || 'item'}`}
              className="text-theme-text-muted/70 shrink-0 p-0.5 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {itemActionsMenu}
          </div>
        </div>

        {isItemExpanded && (
          <div className="border-theme-surface-border bg-theme-surface-secondary/40 mb-2 rounded-md border px-3 py-3">
            {renderItemEditorFields(compIdx, itemIdx, item, isHeader)}
          </div>
        )}
      </div>
    );
  };

  // ---------------------------------------------------------------------------
  // Render: Compartment Card
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Render: Sortable Item Wrapper
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Render: Compartment
  // ---------------------------------------------------------------------------

  /**
   * One row of the canvas: a section heading, or a location and its items.
   *
   * Sections, locations and items are all rows in the same list, in the order
   * a crew walks them. Nesting is shown by indentation and an "inside <parent>"
   * label rather than by a select that asks the author to re-name a parent
   * already on screen two rows up.
   */
  /**
   * "Add item here", between two top-level rows. Revealed on hover with a
   * mouse so a long checklist is not striped with them; always shown on a
   * touch screen, which cannot hover.
   */
  const renderAddItemHere = (rootIndex: number) => (
    <div className="group flex justify-center py-0.5">
      <button
        type="button"
        disabled={addingCompartment}
        onClick={() => void addItemHere(rootIndex)}
        data-testid={`add-item-here-${String(rootIndex)}`}
        className="text-theme-text-muted hover:text-theme-accent-blue focus-visible:text-theme-accent-blue touch:min-h-11 flex min-h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-opacity disabled:opacity-40 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
      >
        <Plus className="h-3 w-3" aria-hidden="true" /> Add item here
      </button>
    </div>
  );

  const renderCompartment = (
    comp: CompartmentFormState,
    idx: number,
    dragHandleProps?: Record<string, unknown>,
    sortableRef?: React.Ref<HTMLDivElement>,
    sortableStyle?: React.CSSProperties,
    depth = 0
  ) => {
    const key = comp.id ?? comp.clientKey;
    const anchorId = `comp-row-${comp.id ?? comp.clientKey}`;
    // A group placed directly on the checklist is its items; there is no
    // heading to collapse it under.
    const isExpanded = comp.isInline || expandedCompartments.has(key);
    const typeLabel = containerTypeLabel(comp.containerType);
    const parentName = comp.parentCompartmentId
      ? compartments.find((c) => c.id === comp.parentCompartmentId)?.name
      : undefined;
    const isFlagged = blockerAnchorIds.has(anchorId);
    const indentPadding = depth > 0 ? { paddingLeft: 16 + depth * 18 } : undefined;

    if (comp.isHeader) {
      // Sections are siblings rather than parents in the data model, so a
      // section's scope is everything between it and the next section.
      const order = orderedCompartments;
      const position = order.findIndex(({ comp: candidate }) => candidate.clientKey === comp.clientKey);
      let childCount = 0;
      for (let cursor = position + 1; cursor >= 0 && cursor < order.length; cursor += 1) {
        const entry = order[cursor];
        if (!entry || entry.comp.isHeader) break;
        if (!entry.comp.isInline) childCount += 1;
      }
      return (
        <div
          key={key}
          id={anchorId}
          ref={sortableRef}
          style={sortableStyle}
          className={`bg-theme-surface-secondary border-theme-surface-border flex flex-wrap items-center gap-2.5 border-b px-4 py-2.5 ${
            isFlagged ? 'border-l-[3px] border-l-amber-500 bg-amber-500/[0.06]' : ''
          }`}
        >
          <button
            type="button"
            className="text-theme-text-muted/70 hover:text-theme-text-muted touch-target-phone flex-shrink-0 cursor-grab touch-none p-0.5 active:cursor-grabbing disabled:cursor-not-allowed"
            aria-label={comp.id ? 'Drag to reorder section among siblings' : 'Save before dragging this section'}
            disabled={!comp.id}
            title={!comp.id ? 'Save before dragging unsaved records' : 'Reorder among sibling sections'}
            {...(dragHandleProps ?? {})}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <Type className="text-theme-text-muted h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
          {/* The phone-wide `input { min-width: 0 }` in index.css overrides
              min-w here, and the row squeezed this field to 18px (W79-9). A
              flex basis is not overridden, so it holds and the row wraps. */}
          <input
            id={`comp-name-${key}`}
            type="text"
            aria-label="Section heading"
            className="text-theme-text-secondary placeholder:text-theme-text-muted touch:min-h-11 min-w-[140px] flex-[1_1_140px] rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[11px] font-bold tracking-[0.1em] uppercase outline-none focus:border-blue-400"
            placeholder="Section heading…"
            value={comp.name}
            onChange={(e) => updateCompartmentField(idx, { name: e.target.value })}
          />
          <span className="text-theme-text-muted flex-shrink-0 text-[11px]">
            {childCount} location{childCount !== 1 ? 's' : ''}
          </span>
          <div className="flex flex-shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => void moveCompartment(idx, 'up')}
              disabled={!canMoveCompartment(compartments, comp.id, 'up')}
              className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
              aria-label="Move section up"
            >
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void moveCompartment(idx, 'down')}
              disabled={!canMoveCompartment(compartments, comp.id, 'down')}
              className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
              aria-label="Move section down"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void deleteCompartment(idx)}
              disabled={saveOperationActive}
              className="text-theme-text-muted/70 mobile-touch-target rounded p-1 hover:text-red-600 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
              aria-label="Delete section header"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    }

    const requiredCount = comp.items.filter((i) => i.isRequired && !isStructuralItem(i)).length;
    const answerableCount = comp.items.filter((item) => !isStructuralItem(item)).length;
    const isEmpty = answerableCount === 0;
    const inCustomContainer = customContainerKeys.has(key) || !isPresetContainerType(comp.containerType);
    const composeValue = composeValues[key] ?? '';
    const composeLines = composeValue
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const composeType = composeTypes[key] ?? 'function';
    const selectedCount = getSelectedCount(idx);

    return (
      <div key={key} ref={sortableRef} style={sortableStyle}>
        {comp.isInline ? (
          // No name, no storage type, no seal: only what moves it and removes
          // it. Its items below read as rows of the checklist itself.
          <div
            id={anchorId}
            tabIndex={-1}
            data-testid={`inline-group-${key}`}
            className="border-theme-surface-border flex items-center gap-2 border-b border-dashed px-4 py-1"
          >
            <button
              type="button"
              className="text-theme-text-muted/70 hover:text-theme-text-muted touch-target-phone flex-shrink-0 cursor-grab touch-none p-0.5 active:cursor-grabbing disabled:cursor-not-allowed"
              aria-label={comp.id ? 'Drag to move these items' : 'Save before dragging these items'}
              disabled={!comp.id}
              title={!comp.id ? 'Save before dragging unsaved records' : 'Move among the locations'}
              {...(dragHandleProps ?? {})}
            >
              <GripVertical className="h-4 w-4" />
            </button>
            <span className="text-theme-text-muted text-[11px]">Directly on the checklist · no heading</span>
            <div className="ml-auto flex flex-shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => void moveCompartment(idx, 'up')}
                disabled={!canMoveCompartment(compartments, comp.id, 'up')}
                className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                aria-label="Move these items up"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void moveCompartment(idx, 'down')}
                disabled={!canMoveCompartment(compartments, comp.id, 'down')}
                className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                aria-label="Move these items down"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void deleteCompartment(idx)}
                disabled={saveOperationActive}
                className="text-theme-text-muted/70 mobile-touch-target rounded p-1 hover:text-red-600 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                aria-label={`Delete these ${String(comp.items.length)} item${comp.items.length === 1 ? '' : 's'}`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div
            id={anchorId}
            tabIndex={-1}
            style={indentPadding}
            className={`border-theme-surface-border relative flex flex-wrap items-center gap-x-1.5 gap-y-2 border-b px-4 py-3 sm:gap-x-2.5 ${
              isEmpty || isFlagged ? 'border-l-[3px] border-l-amber-500 bg-amber-500/[0.06]' : ''
            }`}
          >
            {depth > 0 && (
              <span
                aria-hidden="true"
                className="bg-theme-surface-border absolute top-0 bottom-0 w-0.5"
                style={{ left: 12 + depth * 18 - 22 }}
              />
            )}
            <button
              type="button"
              className="text-theme-text-muted/70 hover:text-theme-text-muted touch-target-phone flex-shrink-0 cursor-grab touch-none p-0.5 active:cursor-grabbing disabled:cursor-not-allowed"
              aria-label={
                comp.id ? 'Drag to reorder compartment among siblings' : 'Save before dragging this compartment'
              }
              disabled={!comp.id}
              title={!comp.id ? 'Save before dragging unsaved records' : 'Reorder among sibling compartments'}
              {...(dragHandleProps ?? {})}
            >
              <GripVertical className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => toggleCompartmentExpanded(key)}
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${comp.name || `Untitled ${typeLabel}`}`}
              className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target flex-shrink-0 p-0.5 sm:min-h-0 sm:min-w-0"
            >
              {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>

            <Package
              className={`hidden h-4 w-4 flex-shrink-0 sm:block ${depth > 0 ? 'text-violet-600 dark:text-violet-400' : 'text-blue-700 dark:text-blue-400'}`}
              aria-hidden="true"
            />

            <input
              id={`comp-name-${key}`}
              type="text"
              aria-label="Location name"
              className={`text-theme-text-primary placeholder:text-theme-text-muted min-w-0 grow basis-0 rounded-md border bg-transparent px-1.5 py-1 font-semibold outline-none focus:border-blue-400 sm:min-w-[112px] sm:basis-[112px] ${
                depth > 0 ? 'text-sm' : 'text-[15px]'
              } ${comp.name.trim() ? 'hover:border-theme-surface-border border-transparent' : 'bg-theme-input-bg border-amber-500'}`}
              placeholder={`Name this ${typeLabel.toLowerCase()}…`}
              value={comp.name}
              onChange={(e) => updateCompartmentField(idx, { name: e.target.value })}
            />

            {/* On a phone these drop to a second line under the name, so the
              name, the count and the menu keep one line to themselves. From
              640px the wrapper is `display: contents` and its children sit in
              the row exactly as they did before. */}
            <div className="order-1 flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 pl-1 sm:order-none sm:contents">
              {parentName && (
                <span className="text-theme-text-muted max-w-[160px] flex-shrink truncate text-[11px]">
                  inside {parentName}
                </span>
              )}

              <select
                aria-label="Storage type"
                className="border-theme-surface-border bg-theme-surface text-theme-text-muted touch:min-h-11 flex-shrink-0 rounded-full border px-2 py-0.5 text-[11px]"
                value={inCustomContainer ? '__custom__' : comp.containerType || 'compartment'}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__custom__') {
                    setCustomContainerKeys((prev) => new Set(prev).add(key));
                    updateCompartmentField(idx, { containerType: '' });
                  } else {
                    setCustomContainerKeys((prev) => {
                      const next = new Set(prev);
                      next.delete(key);
                      return next;
                    });
                    updateCompartmentField(idx, { containerType: v });
                  }
                }}
              >
                {CONTAINER_TYPE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                <option value="__custom__">Custom…</option>
              </select>

              {inCustomContainer && (
                <input
                  type="text"
                  className="border-theme-input-border bg-theme-input-bg text-theme-text-primary w-32 flex-shrink-0 rounded-full border px-2 py-0.5 text-[11px] outline-none focus:border-blue-400"
                  placeholder="e.g. Trauma Kit"
                  aria-label="Custom storage type label"
                  value={comp.containerType}
                  onChange={(e) => updateCompartmentField(idx, { containerType: e.target.value })}
                />
              )}

              {/* A sealed container's contents cannot change while it sits shut, so
              the long explanation belongs on hover rather than on the row. */}
              <label
                className="text-theme-text-muted touch:min-h-11 flex flex-shrink-0 items-center gap-1.5 text-[11px]"
                title="A crew that finds the seal intact and matching the last count clears every presence and quantity check inside in one tap. Expiry dates and readings still have to be checked."
              >
                <input
                  type="checkbox"
                  className="form-checkbox h-3.5 w-3.5"
                  checked={comp.isSealed}
                  onChange={(e) => updateCompartmentField(idx, { isSealed: e.target.checked })}
                />
                Sealed
              </label>

              {/* Expanded, the items themselves are on screen below. */}
              {!isLaptop && !isExpanded && !isEmpty && (
                <span className={`${itemCountBadgeClass} ml-auto`}>
                  {answerableCount} item{answerableCount !== 1 ? 's' : ''}
                </span>
              )}

              {/* An empty location has the callout's Add items below; a second
              add button beside it did the same thing. */}
              {!isLaptop && isExpanded && !isEmpty && (
                <button
                  type="button"
                  aria-label={`Add item to ${comp.name || 'location'}`}
                  className="ml-auto flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-sm font-semibold text-blue-600 dark:text-blue-400"
                  // Through openAddSurface, not setMobileAddLocations directly: the
                  // action bar's Add item follows whichever location was last
                  // opened, and a handler that skips the funnel leaves it pointing
                  // at the previous one. That is the drift openAddSurface's own
                  // docstring says cannot happen, and this call site was it.
                  onClick={() => openAddSurface(key)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add
                </button>
              )}
            </div>

            <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-2">
              {/* A phone has no room for these beside the name: the empty
                notice becomes the callout below the row, and the count moves
                to the second line. */}
              {isLaptop &&
                (isEmpty ? (
                  <>
                    <span className="flex-shrink-0 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      Add at least one item to publish
                    </span>
                    <button
                      type="button"
                      onClick={() => openAddSurface(key)}
                      className="flex min-h-7.5 flex-shrink-0 items-center gap-1.5 rounded-md bg-red-800 px-2.5 text-xs font-semibold text-white hover:bg-red-900"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add items
                    </button>
                  </>
                ) : (
                  <span className={itemCountBadgeClass}>
                    {answerableCount} item{answerableCount !== 1 ? 's' : ''}
                  </span>
                ))}
              {isLaptop && requiredCount > 0 && (
                <span className="flex-shrink-0 rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-600 dark:bg-red-900/30 dark:text-red-400">
                  {requiredCount} req
                </span>
              )}

              <div className="hidden flex-shrink-0 items-center gap-0.5 sm:flex">
                <button
                  type="button"
                  onClick={() => indentCompartment(idx)}
                  disabled={!canIndentCompartment(comp)}
                  className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                  aria-label={`Nest ${comp.name || 'location'} inside the location above`}
                  title="Nest inside the location above"
                >
                  <Indent className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => outdentCompartment(idx)}
                  disabled={!comp.parentCompartmentId}
                  className="text-theme-text-muted/70 hover:text-theme-text-primary mobile-touch-target rounded p-1 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                  aria-label={`Move ${comp.name || 'location'} out one level`}
                  title="Move out one level"
                >
                  <Outdent className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void deleteCompartment(idx)}
                  disabled={saveOperationActive}
                  className="text-theme-text-muted/70 mobile-touch-target rounded p-1 hover:text-red-600 disabled:opacity-30 sm:min-h-0 sm:min-w-0"
                  aria-label={`Delete ${comp.name || 'compartment'}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <RowActionMenu
                label={`Actions for ${comp.name || 'compartment'}`}
                title={comp.name.trim() || `Untitled ${typeLabel.toLowerCase()}`}
              >
                <button
                  type="button"
                  className={mobileMenuItemClass}
                  onClick={() => {
                    openCompartment(key);
                    window.setTimeout(() => document.getElementById(`comp-name-${key}`)?.focus());
                  }}
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" /> Rename
                </button>
                <button type="button" className={mobileMenuItemClass} onClick={() => void duplicateCompartment(idx)}>
                  <Copy className="h-4 w-4" aria-hidden="true" /> Duplicate
                </button>
                <button
                  type="button"
                  className={mobileMenuItemClass}
                  disabled={!canMoveCompartment(compartments, comp.id, 'up')}
                  onClick={() => void moveCompartment(idx, 'up')}
                >
                  <ChevronUp className="h-4 w-4" aria-hidden="true" /> Move up
                </button>
                <button
                  type="button"
                  className={mobileMenuItemClass}
                  disabled={!canMoveCompartment(compartments, comp.id, 'down')}
                  onClick={() => void moveCompartment(idx, 'down')}
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" /> Move down
                </button>
                {comp.id && (
                  <button type="button" className={mobileMenuItemClass} onClick={() => void addCompartment(comp.id)}>
                    <Package className="h-4 w-4" aria-hidden="true" /> Add a location inside
                  </button>
                )}
                {nfcEnabled && comp.id && (
                  <button
                    type="button"
                    className={mobileMenuItemClass}
                    onClick={() => setNfcCompartment({ id: comp.id ?? '', name: comp.name || 'Compartment' })}
                  >
                    <Nfc className="h-4 w-4" aria-hidden="true" /> NFC tags
                  </button>
                )}
                {comp.items.length > 0 && (
                  <button
                    type="button"
                    title="Select all items"
                    className={mobileMenuItemClass}
                    onClick={() => selectAllItems(idx)}
                  >
                    <CheckSquare className="h-4 w-4" aria-hidden="true" /> Select all items
                  </button>
                )}
                <button type="button" className={mobileMenuItemClass} onClick={() => void addHeader(idx)}>
                  <Type className="h-4 w-4" aria-hidden="true" /> Add a header row
                </button>
                <button
                  type="button"
                  className={mobileMenuItemClass}
                  onClick={() => {
                    const compKey = getCompKey(idx);
                    setShowEquipmentPresets((prev) => ({ ...prev, [compKey]: !prev[compKey] }));
                  }}
                >
                  <Package className="h-4 w-4" aria-hidden="true" /> Add a kit
                </button>
                {/* The row carries the name and the storage controls, but the
                  model still has a description and an image, and the expanded
                  body this replaced was the only place to type them. Without
                  these two they are readable in an export and unreachable in
                  the UI. */}
                <label className={`${mobileMenuItemClass} flex-col items-stretch gap-1`}>
                  <span className="flex items-center gap-3">
                    <Pencil className="h-4 w-4" aria-hidden="true" /> Description
                  </span>
                  <input
                    type="text"
                    className="form-input min-h-[44px] text-sm"
                    placeholder="Optional description"
                    aria-label={`Description for ${comp.name || 'location'}`}
                    value={comp.description}
                    onChange={(e) => updateCompartmentField(idx, { description: e.target.value })}
                  />
                </label>
                <label className={`${mobileMenuItemClass} flex-col items-stretch gap-1`}>
                  <span className="flex items-center gap-3">
                    <Image className="h-4 w-4" aria-hidden="true" /> Image URL
                  </span>
                  <input
                    type="text"
                    className="form-input min-h-[44px] text-sm"
                    placeholder="https://..."
                    aria-label={`Image URL for ${comp.name || 'location'}`}
                    value={comp.imageUrl}
                    onChange={(e) => updateCompartmentField(idx, { imageUrl: e.target.value })}
                  />
                </label>
                <label className={`${mobileMenuItemClass} flex-col items-stretch gap-1`}>
                  <span className="flex items-center gap-3">
                    <ArrowRightLeft className="h-4 w-4" aria-hidden="true" /> Stored inside
                  </span>
                  <select
                    className="form-input min-h-[44px] text-sm"
                    value={comp.parentCompartmentId}
                    aria-label={`Move ${comp.name || 'compartment'} to compartment; current destination ${comp.parentCompartmentId ? compartmentPath(compartments.findIndex((entry) => entry.id === comp.parentCompartmentId)) : 'Top level'}`}
                    onChange={(e) => updateCompartmentField(idx, { parentCompartmentId: e.target.value })}
                  >
                    <option value="">Top level{!comp.parentCompartmentId ? ' (current)' : ''}</option>
                    {storedInsideOptions(compartments, comp).map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                        {comp.parentCompartmentId === option.id ? ' (current)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={`${mobileDestructiveMenuItemClass} disabled:opacity-40`}
                  onClick={() => void deleteCompartment(idx)}
                  disabled={saveOperationActive}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
                </button>
              </RowActionMenu>
            </div>

            {!isLaptop && isEmpty && (
              <div className="order-2 flex basis-full flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Add at least one item to publish
                </p>
                <button
                  type="button"
                  onClick={() => openAddSurface(key)}
                  className="btn-primary flex shrink-0 items-center gap-1.5 px-3 text-sm font-semibold"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> Add items
                </button>
              </div>
            )}
          </div>
        )}

        {/* Items and the add composer */}
        {isExpanded && (
          <div
            className="border-theme-surface-border flex flex-col border-b px-4 py-1 pl-8"
            style={depth > 0 ? { paddingLeft: 32 + depth * 18 } : undefined}
          >
            {(showEquipmentPresets[key] ?? false) && (
              <div className="my-2 rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-theme-text-primary text-xs font-medium">Add equipment kit:</p>
                  <button
                    type="button"
                    onClick={() => setShowEquipmentPresets((prev) => ({ ...prev, [key]: false }))}
                    className="text-theme-text-muted hover:text-theme-text-primary p-0.5"
                    aria-label="Close equipment kits"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
                  {Object.entries(EQUIPMENT_PRESETS).map(([presetKey, preset]) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => void addEquipmentPreset(idx, presetKey)}
                      disabled={bulkItemPending[key] ?? false}
                      className="btn-secondary px-2 py-1.5 text-left text-xs hover:border-green-500/40 hover:bg-green-500/10"
                    >
                      <span className="font-medium">{preset.label}</span>
                      <span className="text-theme-text-muted block text-[10px]">{preset.items.length} items</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedCount > 0 && (
              // Controls sized for the finger on a phone or touch screen and for
              // density on a laptop — `touch:`, not `sm:`, so a phone on its side
              // keeps the finger size. This bar renders at both widths (the fixed phone
              // action bar below carries the same selection but not the
              // required/optional toggle), and `min-h-8` on its own put every
              // control here under the 44px floor the rest of the app keeps.
              <div className="my-2 flex flex-wrap items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/5 px-2.5 py-1.5">
                <span className="text-xs font-medium text-blue-700 dark:text-blue-400">{selectedCount} selected</span>
                <select
                  className="form-input touch:min-h-11 min-h-8 w-auto py-1 text-xs"
                  aria-label="Set type for selected items"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) bulkSetCheckType(idx, e.target.value as CheckType);
                  }}
                >
                  <option value="" disabled>
                    Set type…
                  </option>
                  {CHECK_TYPES.map((ct) => (
                    <option key={ct.value} value={ct.value}>
                      {ct.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    bulkToggleRequired(idx, !allSelectedRequired(idx));
                  }}
                  className="touch:min-h-11 rounded-md border border-blue-300 px-3 text-xs font-medium text-blue-600 sm:px-2 sm:py-1 dark:border-blue-700 dark:text-blue-400"
                >
                  {allSelectedRequired(idx) ? 'Set Optional' : 'Set Required'}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteSelectedItems(idx)}
                  className="touch:min-h-11 flex items-center gap-1 rounded-md border border-red-300 px-3 text-xs font-medium text-red-600 sm:px-2 sm:py-1 dark:border-red-700 dark:text-red-400"
                  aria-label="Delete selected items"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" /> Delete
                </button>
                <button
                  type="button"
                  onClick={() => deselectAllItems(idx)}
                  className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 rounded-md px-3 text-xs sm:px-2 sm:py-1"
                >
                  Clear
                </button>
              </div>
            )}

            {(pasteLinkPrompts[key] ?? 0) > 0 && (
              <div role="status" className="alert-info my-2 flex flex-wrap items-center gap-2 text-xs">
                <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  {pasteLinkPrompts[key]} pasted item{pasteLinkPrompts[key] !== 1 ? 's are' : ' is'} not linked to
                  inventory or Medical Supplies yet.
                </span>
                <button
                  type="button"
                  className="touch:min-h-11 font-semibold underline"
                  onClick={() => {
                    setPasteLinkPrompts((prev) => ({ ...prev, [key]: 0 }));
                    setShowInventoryMatch(true);
                  }}
                >
                  Match to catalog
                </button>
                <button
                  type="button"
                  className="touch:min-h-11 underline"
                  onClick={() => setPasteLinkPrompts((prev) => ({ ...prev, [key]: 0 }))}
                >
                  Not now
                </button>
              </div>
            )}

            {!isLaptop && comp.items.length > 0 && (
              <button
                type="button"
                className="min-h-[44px] self-start px-2 text-sm font-medium text-blue-600 dark:text-blue-400"
                onClick={() => setMobileSelectionMode(idx, !mobileSelectionLocations.has(key))}
              >
                {mobileSelectionLocations.has(key) ? 'Done' : 'Select items'}
              </button>
            )}

            {!isLaptop && mobileAddLocations.has(key) && (
              <div className="border-theme-surface-border bg-theme-surface-secondary/30 my-2 rounded-lg border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <p className="text-theme-text-primary text-sm font-semibold">Add item</p>
                    <p className="text-theme-text-muted text-xs">
                      Choose a result to link inventory, or add your text as a checklist task.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="min-h-[44px] min-w-[44px]"
                    aria-label="Close add item"
                    onClick={() =>
                      setMobileAddLocations((previous) => {
                        const next = new Set(previous);
                        next.delete(key);
                        return next;
                      })
                    }
                  >
                    <X className="mx-auto h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {bulkPasteMode[key] ? (
                  <div className="space-y-2">
                    <textarea
                      className="form-input text-sm"
                      rows={5}
                      aria-label="Item names, one per line"
                      placeholder="Paste item names, one per line"
                      value={bulkPasteValues[key] ?? ''}
                      onChange={(event) =>
                        setBulkPasteValues((previous) => ({ ...previous, [key]: event.target.value }))
                      }
                    />
                    <div className="flex justify-between gap-2">
                      <button
                        type="button"
                        className="min-h-[44px] px-2 text-sm font-medium"
                        onClick={() => setBulkPasteMode((previous) => ({ ...previous, [key]: false }))}
                      >
                        Back to single add
                      </button>
                      <button
                        type="button"
                        className="min-h-[44px] rounded-md bg-red-800 px-4 text-sm font-semibold text-white disabled:opacity-40"
                        disabled={!bulkPasteValues[key]?.trim() || bulkItemPending[key]}
                        onClick={() => void handleBulkPaste(idx)}
                      >
                        Add all
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <CatalogQuickAdd
                      value={quickAddValues[key] ?? ''}
                      onChange={(value) => setQuickAddValues((previous) => ({ ...previous, [key]: value }))}
                      onAdd={(payload) => handleQuickAdd(idx, payload)}
                      canCreateInventory={canManageInventory}
                      canCreateMedical={canManageMedical}
                      searchScope={catalogScope}
                      autoFocus
                      inputId={`quick-add-${key}`}
                      placeholder="Add or search items…"
                    />
                    <button
                      type="button"
                      className="text-theme-text-muted mt-3 flex min-h-[44px] items-center gap-1 text-xs font-medium"
                      onClick={() => setBulkPasteMode((previous) => ({ ...previous, [key]: true }))}
                    >
                      <List className="h-3.5 w-3.5" aria-hidden="true" /> Add several
                    </button>
                  </>
                )}
              </div>
            )}

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={(e: DragEndEvent) => void handleItemDragEnd(idx, e)}
            >
              <SortableContext
                items={comp.items.map((item) => item.id ?? item.clientKey)}
                strategy={verticalListSortingStrategy}
              >
                {comp.items.map((item, itemIdx) => (
                  <SortableItemWrapper key={item.id ?? item.clientKey} id={item.id ?? item.clientKey}>
                    {({ listeners: itemListeners }) => renderItem(idx, itemIdx, item, itemListeners, comp.items.length)}
                  </SortableItemWrapper>
                ))}
              </SortableContext>
            </DndContext>

            {/* The composer. One line and Enter adds one item; two or more
                lines is a paste, and the preview below says what will be
                created before anything is. No mode to choose — the text
                decides, because a mode toggle is a question the author
                already answered by typing. */}
            {isLaptop && (
              <div className="flex items-start gap-2.5 pt-2 pb-3">
                <Plus className="text-theme-text-muted mt-2.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <textarea
                    id={`compose-${key}`}
                    aria-label={`Add items to ${comp.name || 'this location'}`}
                    rows={Math.max(1, Math.min(6, composeValue.split('\n').length))}
                    placeholder="Type an item and press Enter — or paste a whole list, one per line"
                    className="border-theme-input-border bg-theme-input-bg text-theme-text-primary placeholder:text-theme-text-muted w-full resize-none rounded-lg border border-dashed px-2.5 py-2 text-sm leading-relaxed outline-none focus:border-solid focus:border-blue-400"
                    value={composeValue}
                    disabled={bulkItemPending[key] ?? false}
                    onChange={(e) => setComposeValues((prev) => ({ ...prev, [key]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setComposeValues((prev) => ({ ...prev, [key]: '' }));
                        return;
                      }
                      if (e.key !== 'Enter' || e.shiftKey) return;
                      // Enter commits a single typed line and keeps focus for the
                      // next one; a multi-line value belongs to the paste preview,
                      // where the author still has to confirm.
                      if (composeLines.length > 1) return;
                      e.preventDefault();
                      const name = composeValue.trim();
                      if (!name) return;
                      setComposeValues((prev) => ({ ...prev, [key]: '' }));
                      void handleQuickAdd(idx, { name });
                    }}
                  />
                  {composeLines.length > 1 && (
                    <div className="mt-2 rounded-lg border border-blue-500/25 bg-blue-500/5 p-2.5">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2.5">
                        <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                          {composeLines.length} items ready to add
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-theme-text-muted text-[11px]">Set all to</span>
                          <select
                            aria-label="Check type for pasted items"
                            className="border-theme-input-border bg-theme-input-bg text-theme-text-secondary rounded-md border px-1.5 py-1 text-[11px]"
                            value={composeType}
                            onChange={(e) =>
                              setComposeTypes((prev) => ({ ...prev, [key]: e.target.value as CheckType }))
                            }
                          >
                            {CANVAS_CHECK_TYPES.map(({ value, label }) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={bulkItemPending[key] ?? false}
                            onClick={() => void handleBulkPaste(idx, { source: 'compose', checkType: composeType })}
                            className="flex min-h-7 items-center gap-1 rounded-md bg-red-800 px-3 text-xs font-semibold text-white hover:bg-red-900 disabled:opacity-40"
                          >
                            {(bulkItemPending[key] ?? false) && <Loader2 className="h-3 w-3 animate-spin" />}
                            {(bulkItemPending[key] ?? false) ? 'Adding…' : 'Add all'}
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {composeLines.slice(0, 14).map((name, chipIdx) => (
                          <span
                            key={`${name}-${String(chipIdx)}`}
                            className="bg-theme-surface border-theme-surface-border text-theme-text-secondary rounded-full border px-2 py-0.5 text-xs"
                          >
                            {name}
                          </span>
                        ))}
                        {composeLines.length > 14 && (
                          <span className="text-theme-text-muted px-1 py-0.5 text-xs">
                            +{composeLines.length - 14} more
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // ---------------------------------------------------------------------------
  // Render: Sortable Compartment Wrapper
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Render: Main
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Sidebar content (template metadata)
  // ---------------------------------------------------------------------------

  /**
   * Template metadata, in a drawer.
   *
   * Who runs the checklist, when, and on what — answered once, then never
   * looked at again while the actual work (the items) is done. The chip strip
   * under the title reports what it holds so it does not have to be opened to
   * be read.
   */
  /**
   * The publish blockers, as a list you can act on.
   *
   * Shared by the rail and, where the rail does not fit, the sheet the bottom
   * bar opens — the same list either way, so a narrow window is not told a
   * different story about what is wrong.
   */
  const renderBlockersPanel = () => (
    <div className="card p-4" id="publish-blockers">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-theme-text-primary text-sm font-bold">
          {blockers.length === 0
            ? 'Ready to publish'
            : `${blockers.length} thing${blockers.length === 1 ? '' : 's'} to fix`}
        </h3>
        <span className="text-theme-text-muted text-[11px]">Draft saves anyway</span>
      </div>
      {blockers.length > 0 && (
        <p className="text-theme-text-muted mb-3 text-xs">Each one jumps to the row it belongs to.</p>
      )}
      <div className="flex flex-col gap-2">
        {blockers.map((blocker) => {
          const BlockerIcon =
            blocker.icon === 'gauge'
              ? Gauge
              : blocker.icon === 'package'
                ? Package
                : blocker.icon === 'sliders'
                  ? SlidersHorizontal
                  : AlertTriangle;
          return (
            <button
              key={blocker.id}
              type="button"
              onClick={() =>
                goToBlocker(blocker.anchorId, blocker.expandKey, blocker.focusId, blocker.editorTarget, blocker.addKey)
              }
              className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/[0.07] p-2.5 text-left transition-colors hover:bg-amber-500/[0.14]"
            >
              <BlockerIcon
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400"
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="text-theme-text-primary block text-[13px] font-semibold">{blocker.title}</span>
                <span className="text-theme-text-muted block text-xs">{blocker.locator}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="border-theme-surface-border mt-3.5 flex flex-col gap-1.5 border-t pt-3">
        <span className="text-theme-text-secondary flex items-center gap-2 text-[13px]">
          {setupReady ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-700 dark:text-green-400" />
          ) : (
            <Circle className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
          )}
          Name, timing and crew set
        </span>
        {tiedToVehicle ? (
          <span className="text-theme-text-secondary flex items-center gap-2 text-[13px]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-700 dark:text-green-400" />
            Used on {vehicleSummary}
          </span>
        ) : (
          <span className="text-theme-text-secondary flex items-start gap-2 text-[13px]">
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400"
              aria-hidden="true"
            />
            <span>
              Not tied to a vehicle — crews will only see it on shifts whose shift template names it.{' '}
              <button
                type="button"
                onClick={() => goToBlocker(DETAILS_ANCHOR)}
                className="text-blue-700 underline dark:text-blue-400"
              >
                Choose a vehicle
              </button>
            </span>
          </span>
        )}
        <span className="text-theme-text-secondary flex items-center gap-2 text-[13px]">
          {locationsReady ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-700 dark:text-green-400" />
          ) : (
            <Circle className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
          )}
          {stats.compartmentCount} location{stats.compartmentCount !== 1 ? 's' : ''},{' '}
          {compartments.filter((c) => !c.isHeader && c.items.length > 0).length} with items
        </span>
        <span className="text-theme-text-secondary flex flex-wrap items-center gap-2 text-[13px]">
          <Link2 className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
          {coverage.linked} of {coverage.linkable} items linked to inventory
          {templateId && coverage.unlinked > 0 && (
            <button
              type="button"
              onClick={() => setShowInventoryMatch(true)}
              className="text-blue-700 underline dark:text-blue-400"
            >
              link the rest
            </button>
          )}
        </span>
      </div>
    </div>
  );

  // The rail's phone and the full-size dialog render the same crew screen, so a
  // change to what the crew sees cannot be made to one and forgotten in the other.
  const renderCrewPreviewScreen = () =>
    compartments.length === 0 ? (
      <p className="text-theme-text-muted px-3 py-6 text-center text-xs">
        Add a location to see what the crew will get.
      </p>
    ) : (
      <EquipmentCheckForm
        key={previewResetToken}
        shiftId="preview"
        template={buildPreviewTemplate()}
        previewMode
        experience="sweep"
      />
    );

  const renderDetailsDrawer = () => (
    <DialogPortal>
      <div
        className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[4px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-details-title"
      >
        <DialogPanel
          onClose={() => setDrawerOpen(false)}
          className="bg-theme-surface-modal border-theme-surface-border animate-slide-in-right h-full w-[440px] max-w-[92vw] overflow-y-auto rounded-none border-0 border-l pt-[calc(1.25rem+env(safe-area-inset-top))] pr-[calc(1.25rem+env(safe-area-inset-right))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] pl-5 shadow-2xl"
        >
          <div className="mb-1 flex items-start justify-between gap-3">
            <h2 id="template-details-title" className="text-theme-text-primary text-[17px] font-bold">
              Template details
            </h2>
            <button
              data-dialog-close
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target flex items-center justify-center rounded-md sm:min-h-0 sm:min-w-0 sm:p-1.5"
              aria-label="Close template details"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
          <p className="text-theme-text-muted mb-4 text-xs">
            Who runs this checklist, when, and on what. Nothing here changes the items.
          </p>

          <div className="flex flex-col gap-4">
            <div>
              <label className={labelClass} htmlFor="template-name-drawer">
                Name <span className="text-red-600">*</span>
              </label>
              <input
                id="template-name-drawer"
                type="text"
                className={inputClass}
                placeholder="e.g. Engine Daily Check"
                value={form.name}
                onChange={(e) => updateForm({ name: e.target.value })}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="template-description">
                Description
              </label>
              <textarea
                id="template-description"
                className={inputClass}
                rows={2}
                placeholder="Describe what this template covers…"
                value={form.description}
                onChange={(e) => updateForm({ description: e.target.value })}
              />
            </div>

            <div role="group" aria-label="When should crews complete it?">
              <span className={labelClass}>
                <Clock className="mr-1 inline h-3.5 w-3.5" />
                When should crews complete it?
              </span>
              <div className="bg-theme-surface-secondary grid grid-cols-2 gap-1 rounded-lg p-1">
                {(
                  [
                    ['start_of_shift', 'Start of shift'],
                    ['end_of_shift', 'End of shift'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => updateForm({ checkTiming: value })}
                    className={`touch:min-h-11 min-h-10 rounded-md px-2 text-[13px] transition-colors ${form.checkTiming === value ? 'bg-theme-surface text-theme-text-primary font-semibold shadow-sm ring-1 ring-blue-500/20' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
                    aria-pressed={form.checkTiming === value}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="equipment-check-template-type">
                Template Type
              </label>
              <select
                id="equipment-check-template-type"
                className={selectClass}
                value={form.templateType}
                onChange={(e) => updateForm({ templateType: e.target.value as TemplateType })}
              >
                {(Object.entries(TEMPLATE_TYPE_LABELS) as [TemplateType, string][]).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div role="group" aria-label="Who completes it?">
              <span className={labelClass}>Who completes it?</span>
              <p className="text-theme-text-muted -mt-1 mb-2 text-[11px]">
                Leave blank to make it available to the whole crew.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {POSITIONS.map((pos) => (
                  <label
                    key={pos}
                    className={`touch:min-h-11 flex min-h-8.5 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${form.assignedPositions.includes(pos) ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary'}`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={form.assignedPositions.includes(pos)}
                      onChange={() => togglePosition(pos)}
                    />
                    {form.assignedPositions.includes(pos) && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {POSITION_LABELS[pos] ?? pos}
                  </label>
                ))}
              </div>
            </div>

            <div className="border-theme-surface-border border-t pt-4">
              <label className={labelClass} htmlFor="template-apparatus-type">
                Where will it be used?
              </label>
              <div className="flex gap-2">
                <select
                  id="template-apparatus-type"
                  className={`${selectClass} min-w-0 flex-1`}
                  value={form.apparatusType}
                  onChange={(e) =>
                    updateForm({
                      apparatusType: e.target.value,
                      apparatusId: apparatusIdForType(form.apparatusId, e.target.value),
                    })
                  }
                >
                  <option value="">-- Select Type --</option>
                  {apparatusTypeOptions(
                    apparatusOptions.map((a) => a.apparatus_type),
                    form.apparatusType
                  ).map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Specific Apparatus"
                  className={`${selectClass} min-w-0 flex-1`}
                  value={form.apparatusId}
                  onChange={(e) => updateForm({ apparatusId: e.target.value })}
                >
                  <option value="">All of type (default)</option>
                  {apparatusOptions
                    .filter((a) => !form.apparatusType || a.apparatus_type === form.apparatusType)
                    .filter((a) => a.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.unit_number ? `${a.unit_number} — ${a.name}` : a.name}
                      </option>
                    ))}
                </select>
              </div>
              <p className="text-theme-text-muted mt-1 text-xs">
                Leave as &ldquo;All of type&rdquo; to use this template as the default for all{' '}
                {form.apparatusType ? apparatusTypeLabel(form.apparatusType) : 'apparatus'} units
              </p>
            </div>

            <div className="border-theme-surface-border flex flex-col gap-2 border-t pt-4">
              <span className="text-theme-text-muted text-[11px] font-bold tracking-[0.08em] uppercase">
                Template tools
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={exportTemplateJson}
                  disabled={compartments.length === 0}
                  className="btn-secondary touch:min-h-11 flex min-h-9 items-center gap-1.5 px-3 text-[13px] disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" /> Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => importFileRef.current?.click()}
                  className="btn-secondary touch:min-h-11 flex min-h-9 items-center gap-1.5 px-3 text-[13px]"
                >
                  <Upload className="h-3.5 w-3.5" /> Import JSON
                </button>
                {isEditing && templateId && (
                  <button
                    type="button"
                    onClick={() => setCloneOpen(true)}
                    className="btn-secondary touch:min-h-11 flex min-h-9 items-center gap-1.5 px-3 text-[13px] disabled:opacity-50"
                  >
                    <Copy className="h-3.5 w-3.5" /> Clone
                  </button>
                )}
              </div>
            </div>
          </div>
        </DialogPanel>
      </div>
    </DialogPortal>
  );

  const setupReady = Boolean(form.name.trim() && form.checkTiming && form.templateType);
  // An emptied group of items placed directly on the checklist is removed on
  // save rather than flagged, as the server ignores it at publish — so it
  // neither counts toward a checklist having something on it nor blocks one.
  const operationalCompartments = compartments.filter((comp) => !comp.isHeader && !isEmptyInlineGroup(comp));
  const structureReady = operationalCompartments.length > 0;
  const blockingItems = compartments
    .flatMap((comp) => comp.items)
    .filter(
      (item) =>
        !item.name.trim() ||
        (item.checkType === 'count' && item.requiredQuantity.trim() === '' && item.expectedQuantity.trim() === '') ||
        (item.checkType === 'level' && item.minLevel.trim() === '') ||
        dateLineMissingDate(item)
    ).length;
  const locationsReady =
    structureReady &&
    compartments.every((comp) => comp.isInline || comp.name.trim()) &&
    operationalCompartments.every((comp) =>
      comp.items.some((item) => item.checkType !== 'header' && item.checkType !== 'text')
    );
  const publishReady = setupReady && locationsReady && blockingItems === 0;
  /**
   * Whether the checklist names a vehicle. Not a blocker — a checklist a shift
   * template names reaches its shifts without one — but without either, a
   * published checklist is offered on no shift at all, and "Ready to publish"
   * alone let an officer publish one and wonder why the crew never saw it.
   */
  const tiedToVehicle = Boolean(form.apparatusType || form.apparatusId);
  const vehicleSummary = form.apparatusId
    ? (apparatusOptions.find((a) => a.id === form.apparatusId)?.unit_number ??
      apparatusOptions.find((a) => a.id === form.apparatusId)?.name ??
      'one vehicle')
    : form.apparatusType
      ? `every ${apparatusTypeLabel(form.apparatusType)} unit`
      : '';

  /**
   * The publish gate, restated as a to-do list.
   *
   * Derived from the same predicates as `publishReady` above rather than from
   * a parallel set, so the panel and the disabled Publish button cannot
   * disagree about why. Each entry carries the DOM id of the row that causes
   * it: naming the blocker is only half the job when the checklist is four
   * hundred rows long.
   */
  const blockers: Array<{
    id: string;
    title: string;
    locator: string;
    icon: 'alert' | 'gauge' | 'package' | 'sliders';
    anchorId: string;
    /** Compartment to expand before jumping, when the row is inside one. */
    expandKey?: string;
    /** The field the author has to change — not merely the row it sits in. */
    focusId?: string;
    /**
     * Below 640px an item's settings live only in the editor sheet, so the
     * compact row holds no field to focus. Opening that sheet is the phone
     * equivalent of putting the cursor in the offending input.
     */
    editorTarget?: { compartmentKey: string; itemKey: string };
    /** A location with nothing in it: the fix is adding, not focusing a field. */
    addKey?: string;
  }> = [];
  if (!setupReady) {
    blockers.push({
      id: 'setup',
      title: 'Template details are incomplete',
      locator: 'A name, a timing and a template type are needed',
      icon: 'sliders',
      anchorId: DETAILS_ANCHOR,
    });
  }
  if (!structureReady) {
    blockers.push({
      id: 'structure',
      title: 'The checklist has no locations',
      locator: 'Add a location, load a preset, or import a spreadsheet',
      icon: 'package',
      anchorId: 'checklist-canvas',
    });
  }
  for (const [compIdx, comp] of compartments.entries()) {
    const compAnchor = `comp-row-${comp.id ?? comp.clientKey}`;
    const compLabel = comp.isInline
      ? 'On the checklist'
      : comp.name.trim() || `Untitled ${containerTypeLabel(comp.containerType)}`;
    if (!comp.isInline && !comp.name.trim()) {
      blockers.push({
        id: `comp-name-${comp.clientKey}`,
        title: comp.isHeader ? 'A section has no heading' : 'A location has no name',
        locator: comp.isHeader ? 'Name it or delete it' : `Position ${String(compIdx + 1)} in the checklist`,
        icon: 'package',
        anchorId: compAnchor,
        focusId: `comp-name-${comp.id ?? comp.clientKey}`,
      });
    }
    if (
      !comp.isHeader &&
      !comp.isInline &&
      !comp.items.some((item) => item.checkType !== 'header' && item.checkType !== 'text')
    ) {
      blockers.push({
        id: `comp-empty-${comp.clientKey}`,
        title: `${compLabel} is empty`,
        locator: 'Add an item or delete the location',
        icon: 'package',
        anchorId: compAnchor,
        addKey: comp.id ?? comp.clientKey,
      });
    }
    for (const [itemIdx, item] of comp.items.entries()) {
      const itemAnchor = `item-row-${item.id ?? item.clientKey}`;
      if (!item.name.trim()) {
        blockers.push({
          id: `item-name-${item.clientKey}`,
          title: 'One item has no name',
          locator: `${compLabel} · row ${String(itemIdx + 1)}`,
          icon: 'alert',
          anchorId: itemAnchor,
          expandKey: comp.id ?? comp.clientKey,
          focusId: `item-name-${item.id ?? item.clientKey}`,
          editorTarget: { compartmentKey: comp.clientKey, itemKey: item.clientKey },
        });
        continue;
      }
      if (item.checkType === 'count' && !item.requiredQuantity.trim() && !item.expectedQuantity.trim()) {
        blockers.push({
          id: `item-count-${item.clientKey}`,
          title: `${item.name.trim()} needs a quantity`,
          locator: 'A count check needs a par or a minimum to compare against',
          icon: 'alert',
          anchorId: itemAnchor,
          expandKey: comp.id ?? comp.clientKey,
          focusId: `item-par-${item.id ?? item.clientKey}`,
          editorTarget: { compartmentKey: comp.clientKey, itemKey: item.clientKey },
        });
      }
      if (dateLineMissingDate(item)) {
        blockers.push({
          id: `item-date-${item.clientKey}`,
          title: `${item.name.trim()} needs an expiration date`,
          locator: 'A Date line checks the date on record, so it needs one to check',
          icon: 'alert',
          anchorId: itemAnchor,
          expandKey: comp.id ?? comp.clientKey,
          focusId: `item-expiry-date-${item.id ?? item.clientKey}`,
          editorTarget: { compartmentKey: comp.clientKey, itemKey: item.clientKey },
        });
      }
      if (item.checkType === 'level' && !item.minLevel.trim()) {
        blockers.push({
          id: `item-level-${item.clientKey}`,
          title: `${item.name.trim()} needs a minimum`,
          locator: "A level check can't pass or fail without one",
          icon: 'gauge',
          anchorId: itemAnchor,
          expandKey: comp.id ?? comp.clientKey,
          focusId: `item-min-level-${item.id ?? item.clientKey}`,
          editorTarget: { compartmentKey: comp.clientKey, itemKey: item.clientKey },
        });
      }
    }
  }
  const blockerAnchorIds = new Set(blockers.map((blocker) => blocker.anchorId));

  /**
   * Jump from a blocker to the row that causes it.
   *
   * Focus, not just scroll: the author's next act is to type into the field
   * that is empty, and a scrolled-to row still costs them a click to find it.
   * `prefers-reduced-motion` turns the smooth scroll off rather than the jump.
   */
  const goToBlocker = (
    anchorId: string,
    expandKey?: string,
    focusId?: string,
    editorTarget?: { compartmentKey: string; itemKey: string },
    addKey?: string
  ) => {
    // Whatever surface the jump came from is now in the way of where it lands.
    setShowBlockerSheet(false);
    if (anchorId === DETAILS_ANCHOR) {
      setDrawerOpen(true);
      return;
    }
    // An empty location has no field that is wrong; what is missing is an item.
    if (addKey) {
      document.getElementById(anchorId)?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center',
      });
      openAddSurface(addKey);
      return;
    }
    // The phone row is a summary, not a form: every item field it could focus
    // is inside the editor sheet, so scrolling to the row would leave the
    // author looking at the problem with no way to fix it.
    if (!isLaptop && editorTarget) {
      setMobileEditor(editorTarget);
      return;
    }
    // A row inside a collapsed location is not in the DOM to scroll to, so the
    // jump has to open it first — and then wait a frame for it to render.
    if (expandKey && !expandedCompartments.has(expandKey)) {
      openCompartment(expandKey);
      window.setTimeout(() => goToBlocker(anchorId, undefined, focusId, editorTarget, addKey), 0);
      return;
    }
    const row = document.getElementById(anchorId);
    if (!row) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    // The blocker named a field; falling back to the row's first control would
    // put the cursor in the item name, which is the one part already correct.
    const field =
      (focusId ? document.getElementById(focusId) : null) ?? row.querySelector<HTMLElement>('input, select, textarea');
    // Deferred, because the jump may have come from the blocker sheet. Closing
    // it is a state update, so `DialogPanel` unmounts after this handler
    // returns, and `useFocusTrap`'s cleanup then restores focus to whatever
    // opened it — the Review button in the action bar. A focus set here is
    // silently undone a moment later: the row scrolls into view and the cursor
    // ends up back in the bar, which is the one thing the blocker promises not
    // to do. A macrotask lands after the commit that unmounts the sheet.
    // Unconditional rather than only when the sheet was open, so the rail and
    // the sheet cannot drift apart, and the collapsed-location path above
    // already reaches this line through a timeout of its own.
    const target = field ?? row;
    window.setTimeout(() => target.focus({ preventScroll: true }), 0);
  };
  const goToFirstBlocker = () => {
    const first = blockers[0];
    if (first) goToBlocker(first.anchorId, first.expandKey, first.focusId, first.editorTarget, first.addKey);
  };
  const mobileSelection = compartments
    .map((compartment, index) => ({ index, key: getCompKey(index), compartment }))
    .find(({ key }) => mobileSelectionLocations.has(key));
  const mobileSelectedCount = mobileSelection ? getSelectedCount(mobileSelection.index) : 0;

  /**
   * The location the phone action bar's "Add item" opens.
   *
   * Falls back to the last item-bearing location rather than the first: a
   * template is built top-down, so the end of the list is where the author
   * just was. A section header holds no items, so it can never be the target,
   * and a tracked key that has since been deleted resolves to the fallback
   * rather than to nothing.
   */
  const mobileAddTarget = (() => {
    const addable = compartments
      .map((compartment, index) => ({ index, key: getCompKey(index), compartment }))
      .filter(({ compartment }) => !compartment.isHeader);
    return addable.find(({ key }) => key === mobileAddTargetKey) ?? addable[addable.length - 1];
  })();

  // ---------------------------------------------------------------------------
  // Main render
  // ---------------------------------------------------------------------------

  // The top bar's pieces are laid out twice: as one row from 640px, and on a
  // phone split between a slim pinned bar and a block that scrolls away.
  const backButton = (
    <button
      type="button"
      onClick={() => void handleLeave()}
      className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-secondary touch-target-phone flex-shrink-0 rounded-md p-2 transition-colors"
      title="Back to templates"
      aria-label="Back to templates"
    >
      <ArrowLeft className="h-5 w-5" />
    </button>
  );
  const templateNameInput = (
    <input
      type="text"
      aria-label="Template name"
      placeholder="e.g. Engine Daily Check"
      className="text-theme-text-primary placeholder:text-theme-text-muted hover:border-theme-surface-border focus:bg-theme-input-bg touch:min-h-11 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-lg font-bold outline-none focus:border-blue-400 sm:max-w-[420px] sm:min-w-[200px] sm:text-xl"
      value={form.name}
      onChange={(e) => updateForm({ name: e.target.value })}
    />
  );
  const statusPill = (
    <span
      aria-label="Template status"
      className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
        form.isActive
          ? 'bg-green-500/10 text-green-800 dark:text-green-400'
          : 'bg-amber-500/10 text-amber-800 dark:text-amber-400'
      }`}
    >
      {form.isActive ? 'Published' : 'Draft'}
    </span>
  );
  const autoSaveIndicator = (
    <span className="flex flex-shrink-0 items-center gap-1.5 text-xs" aria-live="polite">
      {autoSaveStatus === 'saving' || saving ? (
        <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving…
        </span>
      ) : autoSaveStatus === 'error' ? (
        <span className="flex items-center gap-1.5 text-red-600 dark:text-red-400">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Save failed
        </span>
      ) : autoSaveStatus === 'saved' ? (
        <span className="flex items-center gap-1.5 text-green-700 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Saved just now
        </span>
      ) : null}
    </span>
  );
  const detailsButton = (
    <button
      type="button"
      onClick={() => setDrawerOpen(true)}
      aria-label="Details"
      className="btn-secondary touch:min-h-11 touch:min-w-11 flex min-h-10 items-center justify-center gap-2 px-3 text-sm font-medium"
    >
      <SlidersHorizontal className="h-4 w-4" />
      <span className="hidden sm:inline">Details</span>
    </button>
  );
  const toolsMenu = (
    <details className="relative">
      <summary
        aria-label="Tools"
        className="btn-secondary hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium"
      >
        <MoreHorizontal className="h-4 w-4" />
        <span className="hidden sm:inline">Tools</span>
      </summary>
      <div className="popover-panel absolute right-0 z-50 mt-1 w-56 p-1.5 shadow-xl">
        {isEditing && templateId && (
          <button
            type="button"
            onClick={() => setCloneOpen(true)}
            className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm disabled:opacity-50"
          >
            <Copy className="h-4 w-4" /> Clone checklist
          </button>
        )}
        <button
          type="button"
          onClick={exportTemplateJson}
          disabled={compartments.length === 0}
          className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm disabled:opacity-40"
        >
          <Download className="h-4 w-4" /> Export JSON
        </button>
        <button
          type="button"
          onClick={() => importFileRef.current?.click()}
          className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
        >
          <Upload className="h-4 w-4" /> Import JSON
        </button>
        <button
          type="button"
          onClick={() => csvImportRef.current?.click()}
          className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
        >
          <Upload className="h-4 w-4" /> Import spreadsheet
        </button>
        <a
          href={equipmentCheckService.getCsvSampleUrl()}
          onClick={keepFileOffStation}
          download
          className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 items-center gap-2 rounded-md px-3 text-sm"
        >
          <Download className="h-4 w-4" /> Download CSV sample
        </a>
        {legacyPresentLines.length > 0 && (
          <button
            type="button"
            onClick={() => void convertLegacyPresentLines()}
            className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
          >
            <PackageCheck className="h-4 w-4" /> Switch &ldquo;in place&rdquo; checks to Present (
            {legacyPresentLines.length})
          </button>
        )}
        {templateId && coverage && coverage.linkable > 0 && (
          <button
            type="button"
            onClick={() => setShowInventoryMatch(true)}
            className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
          >
            <Link2 className="h-4 w-4" /> Link to inventory ({coverage.linked}/{coverage.linkable})
          </button>
        )}
        {templateId && (
          <button
            type="button"
            onClick={() => {
              setShowChangelog(true);
              void loadChangelog();
            }}
            className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
          >
            <Clock className="h-4 w-4" /> Change history
          </button>
        )}
        {!isWideCanvas && (
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            disabled={compartments.length === 0}
            className="hover:bg-theme-surface-secondary touch:min-h-11 flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm disabled:opacity-40"
          >
            <Eye className="h-4 w-4" /> Preview
          </button>
        )}
      </div>
    </details>
  );
  const saveDraftButton = (
    <>
      {/* Item edits autosave; the template's own fields do not, so the
                explicit draft save stays. */}
      <button
        type="button"
        onClick={() => void handleSave(false)}
        disabled={saving}
        aria-label={saving ? 'Saving draft' : 'Save draft'}
        className="btn-secondary touch:min-h-11 touch:min-w-11 flex min-h-10 items-center justify-center gap-2 px-3 text-sm font-medium"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        <span className="hidden sm:inline">{saving ? 'Saving…' : 'Save draft'}</span>
      </button>
    </>
  );
  const publishButton = (
    <button
      type="button"
      onClick={() => void handleSave(true)}
      disabled={saving || !publishReady}
      className="touch:min-h-11 touch:min-w-11 flex min-h-10 items-center gap-2 rounded-lg bg-red-800 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <CheckCircle2 className="hidden h-4 w-4 sm:block" aria-hidden="true" /> Publish
    </button>
  );
  const blockersBadge = (
    <>
      {blockers.length > 0 && (
        <button
          type="button"
          onClick={() => {
            // Three surfaces, by what the width can hold: the rail, the
            // sheet the bottom bar opens, or — on a phone, which has
            // neither — the offending row itself.
            if (isWideCanvas) {
              setRail('blockers');
              document.getElementById('publish-blockers')?.scrollIntoView({ block: 'nearest' });
              return;
            }
            if (isLaptop) {
              setShowBlockerSheet(true);
              return;
            }
            goToFirstBlocker();
          }}
          className="touch:min-h-11 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-800 hover:bg-amber-500/25 dark:text-amber-400"
        >
          {blockers.length} to fix
        </button>
      )}
    </>
  );
  const appliesToRow = (
    <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-2 px-4 pb-2.5 sm:px-6">
      <span className="text-theme-text-muted mr-0.5 text-[10px] font-bold tracking-[0.08em] uppercase">Applies to</span>
      {(
        [
          {
            key: 'timing',
            Icon: Clock,
            label: form.checkTiming === 'end_of_shift' ? 'End of shift' : 'Start of shift',
            set: true,
            capitalize: false,
          },
          {
            key: 'scope',
            Icon: Truck,
            label: `${TEMPLATE_TYPE_LABELS[form.templateType]}${
              form.apparatusId
                ? ` · ${apparatusOptions.find((a) => a.id === form.apparatusId)?.name ?? 'one unit'}`
                : form.apparatusType
                  ? ` · all ${apparatusTypeLabel(form.apparatusType)} units`
                  : ''
            }`,
            set: true,
            capitalize: false,
          },
          {
            key: 'positions',
            Icon: Users,
            label:
              form.assignedPositions.length > 0
                ? form.assignedPositions.map((pos) => POSITION_LABELS[pos] ?? pos).join(', ')
                : 'Whole crew',
            set: form.assignedPositions.length > 0,
            capitalize: true,
          },
          {
            key: 'description',
            Icon: Type,
            label: form.description.trim() || '+ Description',
            set: Boolean(form.description.trim()),
            capitalize: false,
          },
        ] as const
      ).map(({ key, Icon, label, set, capitalize }) => (
        <button
          key={key}
          type="button"
          onClick={() => setDrawerOpen(true)}
          className={`touch:min-h-11 flex min-h-[30px] max-w-[280px] items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors ${
            set
              ? 'border-theme-surface-border bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover font-medium'
              : 'border-theme-surface-border text-theme-text-muted hover:bg-theme-surface-hover border-dashed'
          }`}
        >
          {set && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className={`truncate ${capitalize ? 'capitalize' : ''}`}>{label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div style={actionBarHeight > 0 ? { paddingBottom: actionBarHeight } : undefined}>
      {/* The editable name in the bar is the visible title; an input cannot be
          the page's heading, so the heading is for assistive technology only. */}
      <h1 className="sr-only">{templateId ? 'Edit equipment check template' : 'New equipment check template'}</h1>
      {/* Sticky top bar. Bleeds past the page gutters so it reads as a bar
          rather than a card, and sits below the fixed mobile header. On a
          phone only the name and Publish stay pinned: the full bar wrapped to
          five lines there and covered almost half the screen, hiding the
          location being edited underneath it. */}
      <div
        ref={topBarRef}
        /* `mobile-header-inset` parks it below the fixed mobile header, which
           only exists under 768px — hence the md override back to the top. */
        className="surface-opaque border-theme-surface-border mobile-header-inset sticky z-30 border-b md:top-[env(safe-area-inset-top)]"
        style={{
          marginInline: 'calc(var(--page-gutter-inline) * -1)',
          marginTop: 'calc(var(--page-gutter-block) * -1)',
        }}
      >
        {isLaptop ? (
          <>
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-2.5 sm:px-6">
              {backButton}
              {templateNameInput}
              {statusPill}
              {autoSaveIndicator}
              <div className="flex-1" />
              {/* Shrinkable so the group wraps inside the bar: with flex-shrink-0
                  it kept its one-line width and ran past the screen edge at
                  768px, where the side navigation leaves the bar ~520px. */}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {detailsButton}
                {toolsMenu}
                {saveDraftButton}
                {publishButton}
                {blockersBadge}
              </div>
            </div>
            {appliesToRow}
          </>
        ) : (
          <div className="flex items-center gap-2 px-4 py-2">
            {backButton}
            {templateNameInput}
            {publishButton}
            {blockersBadge}
          </div>
        )}
      </div>

      {!isLaptop && (
        <div
          className="surface-opaque border-theme-surface-border flex flex-col gap-2.5 border-b pt-2.5"
          style={{ marginInline: 'calc(var(--page-gutter-inline) * -1)' }}
        >
          <div className="flex flex-wrap items-center gap-2 px-4">
            {statusPill}
            {autoSaveIndicator}
            <div className="flex-1" />
            {detailsButton}
            {toolsMenu}
            {saveDraftButton}
          </div>
          {appliesToRow}
        </div>
      )}

      <input ref={importFileRef} type="file" accept=".json" className="hidden" onChange={handleImportTemplate} />
      <input ref={csvImportRef} type="file" accept=".csv" className="hidden" onChange={handleCsvImport} />

      {offCrewShifts && (
        <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6">
          <div role="status" className="alert-warning flex flex-wrap items-center justify-between gap-3">
            <p className="text-theme-alert-warning-text flex min-w-0 items-start gap-2 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Crews can&apos;t see this checklist right now.</strong> Editing it took it off every shift it
                was on. Publish it to put it back.
              </span>
            </p>
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={saving || !publishReady}
              className="btn-primary touch:min-h-11 flex min-h-10 shrink-0 items-center gap-2 px-3.5 text-sm font-semibold"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Publish now
            </button>
          </div>
        </div>
      )}

      <div className="mx-auto flex max-w-[1440px] flex-wrap items-start gap-6 pt-5 pb-6">
        {/* Canvas */}
        <div id="checklist-canvas" className="flex min-w-0 flex-[1_1_420px] flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-theme-text-primary text-base font-bold">Checklist</h2>
              <span className="text-theme-text-muted text-xs">
                {stats.compartmentCount} location{stats.compartmentCount !== 1 ? 's' : ''} · {stats.totalItems} item
                {stats.totalItems !== 1 ? 's' : ''} · {stats.requiredItems} required
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {compartments.length > 1 && (
                <button
                  type="button"
                  onClick={
                    expandedCompartments.size === compartments.length ? collapseAllCompartments : expandAllCompartments
                  }
                  className="btn-secondary touch:min-h-11 flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                  {expandedCompartments.size === compartments.length ? 'Collapse all' : 'Expand all'}
                </button>
              )}
              {(form.templateType === 'vehicle' || form.templateType === 'combined') && (
                <button
                  type="button"
                  onClick={() => setShowPresetPicker(!showPresetPicker)}
                  className="touch:min-h-11 flex min-h-8 items-center gap-1.5 rounded-md border border-orange-500/30 bg-orange-500/10 px-2.5 text-xs font-medium text-orange-800 transition-colors hover:bg-orange-500/20 dark:text-orange-400"
                >
                  <Truck className="h-3.5 w-3.5" />
                  Vehicle preset
                </button>
              )}
              <button
                type="button"
                disabled={addingSection}
                onClick={() => void addSectionHeader()}
                className="btn-secondary touch:min-h-11 flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium disabled:opacity-50"
              >
                <Type className="h-3.5 w-3.5" />
                Section
              </button>
              <button
                type="button"
                disabled={addingCompartment}
                onClick={() => void addCompartment()}
                className="btn-secondary touch:min-h-11 flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium disabled:opacity-50"
              >
                <Package className="h-3.5 w-3.5" />
                Location
              </button>
              <button
                type="button"
                onClick={() => csvImportRef.current?.click()}
                className="btn-secondary touch:min-h-11 flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium"
              >
                <Upload className="h-3.5 w-3.5" />
                Import
              </button>
            </div>
          </div>

          {showPresetPicker && (
            <div className="card rounded-xl" ref={presetPickerRef}>
              <div className="bg-theme-surface-secondary border-theme-surface-border flex items-center justify-between gap-3 rounded-t-xl border-b px-4 py-2.5">
                <span className="text-theme-text-primary text-[13px] font-bold">Start from a vehicle layout</span>
                <button
                  type="button"
                  onClick={() => setShowPresetPicker(false)}
                  aria-label="Close vehicle layouts"
                  className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target flex items-center justify-center rounded-md sm:min-h-0 sm:min-w-0 sm:p-1"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {Object.entries(VEHICLE_PRESETS).map(([key, preset]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => void loadVehiclePreset(key)}
                  className="border-theme-surface-border hover:bg-theme-surface-hover flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors last:rounded-b-xl last:border-b-0"
                >
                  <Truck className="h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="text-theme-text-primary block text-sm font-semibold">{preset.label}</span>
                    <span className="text-theme-text-muted block text-xs">
                      {preset.compartments.length} locations ·{' '}
                      {preset.compartments.reduce((sum, c) => sum + c.items.length, 0)} items
                    </span>
                  </span>
                  <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {compartments.length === 0 ? (
            /* The picker replaces this card rather than stacking above it: both are
               the same surface, so showing them together repeats the row the
               user just tapped. */
            showPresetPicker ? null : (
              <div className="card rounded-xl">
                <div className="border-theme-surface-border bg-theme-surface-secondary flex items-center justify-between gap-3 rounded-t-xl border-b px-4 py-2.5">
                  <span className="text-theme-text-primary text-sm font-semibold">How would you like to start?</span>
                  <span className="text-theme-text-muted hidden text-xs sm:block">
                    You can change every detail later
                  </span>
                </div>
                {(form.templateType === 'vehicle' || form.templateType === 'combined') && (
                  <button
                    type="button"
                    ref={presetOpenerRef}
                    onClick={() => setShowPresetPicker(true)}
                    className="border-theme-surface-border hover:bg-theme-surface-hover flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors last:rounded-b-xl last:border-b-0"
                  >
                    <Truck className="h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="text-theme-text-primary block text-sm font-semibold">Use a vehicle layout</span>
                      <span className="text-theme-text-muted block text-xs">
                        Start with common apparatus locations and inspection items.
                      </span>
                    </span>
                    <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => csvImportRef.current?.click()}
                  className="border-theme-surface-border hover:bg-theme-surface-hover flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors last:rounded-b-xl last:border-b-0"
                >
                  <Upload className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="text-theme-text-primary block text-sm font-semibold">Import a list</span>
                    <span className="text-theme-text-muted block text-xs">
                      Bring in the spreadsheet or checklist you already use.
                    </span>
                  </span>
                  <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void addCompartment()}
                  className="border-theme-surface-border hover:bg-theme-surface-hover flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors last:rounded-b-xl last:border-b-0"
                >
                  <Plus className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="text-theme-text-primary block text-sm font-semibold">Build from scratch</span>
                    <span className="text-theme-text-muted block text-xs">
                      Add the first location and begin typing items immediately.
                    </span>
                  </span>
                  <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              </div>
            )
          ) : (
            /* Deliberately not `overflow-hidden`: the catalog results list is
               absolutely positioned below its input and a clip here cuts it in
               half whatever z-index it carries. */
            <div className="card rounded-xl">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={(event) => void handleCompartmentDragEnd(event)}
              >
                <SortableContext items={compartmentIds} strategy={verticalListSortingStrategy}>
                  {(() => {
                    // The spot before each top-level row, and one after the
                    // last. Never inside a location: an item there is the
                    // location's, and its own composer adds it.
                    let rootIndex = 0;
                    return orderedCompartments.map(({ comp, idx, depth }) => {
                      const id = compartmentKey(comp, idx);
                      const insertAt = depth === 0 ? rootIndex++ : null;
                      return (
                        <React.Fragment key={id}>
                          {insertAt !== null && renderAddItemHere(insertAt)}
                          <SortableCompartmentWrapper id={id} disabled={!comp.id}>
                            {({ listeners: compListeners, setNodeRef, style }) =>
                              renderCompartment(comp, idx, compListeners, setNodeRef, style, depth)
                            }
                          </SortableCompartmentWrapper>
                        </React.Fragment>
                      );
                    });
                  })()}
                  {renderAddItemHere(orderedCompartments.filter(({ depth }) => depth === 0).length)}
                </SortableContext>
              </DndContext>
            </div>
          )}

          {compartments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-0.5">
              <button
                type="button"
                disabled={addingCompartment}
                onClick={() => void addCompartment()}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface touch:min-h-11 flex min-h-9 items-center gap-1.5 rounded-lg border border-dashed px-3 text-[13px] font-medium transition-colors disabled:opacity-50"
              >
                <Package className="h-3.5 w-3.5" /> Add location
              </button>
              <button
                type="button"
                disabled={addingSection}
                onClick={() => void addSectionHeader()}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface touch:min-h-11 flex min-h-9 items-center gap-1.5 rounded-lg border border-dashed px-3 text-[13px] font-medium transition-colors disabled:opacity-50"
              >
                <Type className="h-3.5 w-3.5" /> Add section
              </button>
              <button
                type="button"
                onClick={() => csvImportRef.current?.click()}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface touch:min-h-11 flex min-h-9 items-center gap-1.5 rounded-lg border border-dashed px-3 text-[13px] font-medium transition-colors"
              >
                <Upload className="h-3.5 w-3.5" /> Import spreadsheet
              </button>
            </div>
          )}
        </div>

        {/* Right rail — only where there is room for it beside the canvas. */}
        {isWideCanvas && (
          <div
            className="sticky flex max-w-[296px] min-w-[296px] flex-[1_1_296px] scrollbar-thin flex-col gap-3 overflow-y-auto"
            style={{ top: topBarHeight + 12, maxHeight: `calc(100dvh - ${String(topBarHeight + 24)}px)` }}
          >
            <div className="bg-theme-surface-border grid grid-cols-2 gap-0.5 rounded-lg p-0.5">
              {[
                { value: 'blockers' as const, label: 'Before publishing', Icon: AlertTriangle },
                { value: 'crew' as const, label: 'Crew view', Icon: Smartphone },
              ].map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRail(value)}
                  aria-pressed={rail === value}
                  className={`touch:min-h-11 flex min-h-9 items-center justify-center gap-1.5 rounded-md text-[13px] font-semibold transition-colors ${
                    rail === value
                      ? 'bg-theme-surface text-theme-text-primary shadow-sm'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {rail === 'blockers' ? (
              renderBlockersPanel()
            ) : (
              <div className="card p-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-theme-text-primary text-sm font-bold">What the crew sees</h3>
                    <span className="text-theme-text-muted text-[11px]">Updates as you edit</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPreview(true)}
                    aria-label="Open crew view full size"
                    className="btn-icon text-theme-text-muted hover:text-theme-text-primary shrink-0"
                  >
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {/* Tall enough to show a bag's pockets, short enough that the
                    card still fits the rail without the rail itself scrolling. */}
                <CrewPreviewPhone
                  size="compact"
                  label="Crew preview"
                  screenHeight={`clamp(380px, calc(100dvh - ${String(topBarHeight + 250)}px), 560px)`}
                >
                  {renderCrewPreviewScreen()}
                </CrewPreviewPhone>
              </div>
            )}
          </div>
        )}
      </div>

      {drawerOpen && renderDetailsDrawer()}

      {/* Between 640px and the width the rail needs, the checklist has the page
          to itself — so the blockers and the crew view get a bar of their own
          rather than being unreachable until the window grows. */}
      {isLaptop && !isWideCanvas && compartments.length > 0 && (
        <div
          ref={actionBarRef}
          /* The bar belongs to the checklist column, so it starts where that
             column starts. `--side-nav-width` is published by AppLayout and is
             16rem only in the left-navigation layout at `md` and up — a
             hardcoded `md:left-64` would leave a 256px dead gap for the
             departments on the top-navigation layout, which renders content
             full width. Below 768px it resolves to 0px and under top
             navigation it is absent, so every action bar can carry it
             unconditionally — the rule is left with no exceptions to keep
             straight, which is what let the phone bar below drift.

             `z-30`, not `z-40`, for the other half of that: below 768px the
             navigation is an off-canvas drawer whose scrim and panel are
             `z-40` and render before any page content, so a page bar at the
             same z-index paints over the drawer's bottom — its theme, contrast
             and logout actions — while it is open. A page's own bar outranks
             page content and yields to the navigation. */
          className="border-theme-surface-border surface-opaque action-bar-safe fixed right-0 bottom-0 left-[var(--side-nav-width,0px)] z-30 border-t px-4"
          aria-label="Checklist action bar"
        >
          <div className="mx-auto flex min-h-14 max-w-[1440px] items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2 text-sm" aria-live="polite">
              {blockers.length === 0 ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-green-700 dark:text-green-400" aria-hidden="true" />
                  <span className="text-theme-text-secondary truncate font-medium">
                    {tiedToVehicle ? 'Ready to publish' : 'Ready to publish · not tied to a vehicle'}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                  <span className="text-theme-text-secondary truncate font-medium">
                    {blockers.length} thing{blockers.length === 1 ? '' : 's'} to fix before publishing
                  </span>
                </>
              )}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPreview(true)}
                className="btn-secondary touch:min-h-11 flex min-h-10 items-center gap-2 px-3 text-sm font-medium"
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Crew view</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBlockerSheet(true)}
                className="btn-secondary touch:min-h-11 flex min-h-10 items-center gap-2 px-3 text-sm font-medium"
              >
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                {blockers.length === 0 ? 'Checks' : 'Review'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBlockerSheet && (
        <DialogPortal>
          <div
            className="modal-overlay z-50 flex items-end justify-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="blocker-sheet-title"
            onClick={(event) => {
              if (event.target === event.currentTarget) setShowBlockerSheet(false);
            }}
          >
            <DialogPanel
              onClose={() => setShowBlockerSheet(false)}
              className="max-h-[85dvh] w-full max-w-[640px] overflow-y-auto rounded-b-none px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
            >
              <div className="mb-3 flex items-start justify-between gap-3">
                <h2 id="blocker-sheet-title" className="text-theme-text-primary text-base font-bold">
                  Before publishing
                </h2>
                <button
                  data-dialog-close
                  type="button"
                  onClick={() => setShowBlockerSheet(false)}
                  className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target flex items-center justify-center rounded-md"
                  aria-label="Close checks"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>
              {renderBlockersPanel()}
            </DialogPanel>
          </div>
        </DialogPortal>
      )}

      {/* The phone action bar keeps only the current state and its next action;
          on laptop and wider the canvas header carries the counts and the top
          bar carries the save state. ResizeObserver above makes page clearance
          follow the bar when translated copy, zoom, validation, or safe-area
          padding changes its real height. */}
      {stats.totalItems > 0 && !isLaptop && (
        <div
          ref={actionBarRef}
          className="border-theme-surface-border surface-opaque action-bar-safe fixed right-0 bottom-0 left-[var(--side-nav-width,0px)] z-30 border-t px-4"
          aria-label="Checklist action bar"
        >
          <div className="flex min-h-11 items-center justify-between gap-4">
            <span className="text-theme-text-secondary min-w-0 text-sm font-medium wrap-break-word" aria-live="polite">
              {mobileSelection
                ? `${String(mobileSelectedCount)} selected`
                : autoSaveStatus === 'saving' || saving
                  ? 'Saving…'
                  : blockingItems > 0
                    ? `${String(blockingItems)} item${blockingItems === 1 ? '' : 's'} need attention`
                    : `${String(stats.totalItems)} item${stats.totalItems === 1 ? '' : 's'} · ${autoSaveStatus === 'error' ? 'Save failed' : autoSaveStatus === 'saved' ? 'Saved' : isEditing ? 'Saved' : 'Draft'}`}
            </span>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 text-sm font-semibold">
              {mobileSelection ? (
                <>
                  <select
                    aria-label="Set type for selected items"
                    className="text-theme-accent-blue min-h-11 max-w-20 bg-transparent"
                    value=""
                    disabled={mobileSelectedCount === 0}
                    onChange={(event) => {
                      if (event.target.value) bulkSetCheckType(mobileSelection.index, event.target.value as CheckType);
                    }}
                  >
                    <option value="" disabled>
                      Type
                    </option>
                    {CHECK_TYPES.map((checkType) => (
                      <option key={checkType.value} value={checkType.value}>
                        {checkType.label}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="text-theme-accent-blue min-h-11 disabled:opacity-40"
                    disabled={mobileSelectedCount === 0}
                    onClick={() => {
                      bulkToggleRequired(mobileSelection.index, !allSelectedRequired(mobileSelection.index));
                    }}
                  >
                    {allSelectedRequired(mobileSelection.index) ? 'Optional' : 'Required'}
                  </button>
                  <span aria-hidden="true">·</span>
                  <select
                    aria-label="Move selected items"
                    className="text-theme-accent-blue max-w-24 bg-transparent"
                    value=""
                    disabled={mobileSelectedCount === 0}
                    onChange={(event) => {
                      const destination = Number(event.target.value);
                      // In list order, so they arrive in the order they were in.
                      const selected = selectedIndices(mobileSelection.index);
                      if (destination === MOVE_TO_NEW_INLINE)
                        void moveItemsToChecklist(mobileSelection.index, selected);
                      else
                        for (const itemIndex of selected)
                          void moveItemToCompartment(mobileSelection.index, itemIndex, destination);
                      setMobileSelectionMode(mobileSelection.index, false);
                    }}
                  >
                    <option value="" disabled>
                      Move
                    </option>
                    {!hasInlineGroup && <option value={MOVE_TO_NEW_INLINE}>Directly on the checklist</option>}
                    {compartments.map((compartment, index) =>
                      index !== mobileSelection.index && !compartment.isHeader ? (
                        <option key={compartment.clientKey} value={index}>
                          {compartment.isInline
                            ? inlineGroupLabel(compartment)
                            : compartment.name || 'Untitled location'}
                        </option>
                      ) : null
                    )}
                  </select>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="min-h-11 text-red-600 disabled:opacity-40"
                    disabled={mobileSelectedCount === 0}
                    onClick={() => void deleteSelectedItems(mobileSelection.index)}
                  >
                    Delete
                  </button>
                </>
              ) : (
                <>
                  {/* The one bottom surface on this breakpoint, so it carries
                      adding an item as well as the state's own next action —
                      the per-location bar that used to is gone (it sat under
                      this bar and under the mobile navigation, and could not
                      be tapped). Outside the ternary below because a template
                      mid-build almost always has blockers, and "Review" must
                      not be what takes adding an item away.

                      A viewport-fixed bar has no location of its own, so it
                      scrolls to the one it targets: opening a panel on a
                      location that is off-screen would look like nothing
                      happened. The label names the target for a screen
                      reader, and stays distinct from the location row's own
                      "Add item to X" so the two are separable. */}
                  {mobileAddTarget && (
                    <button
                      type="button"
                      className="text-theme-accent-blue min-h-11"
                      aria-label={`Add an item to ${mobileAddTarget.compartment.name || 'location'}`}
                      onClick={() => {
                        document.getElementById(`comp-row-${mobileAddTarget.key}`)?.scrollIntoView({
                          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                          block: 'center',
                        });
                        openAddSurface(mobileAddTarget.key);
                      }}
                    >
                      Add item
                    </button>
                  )}
                  {autoSaveStatus === 'saving' || saving ? (
                    <button
                      type="button"
                      className="text-theme-accent-blue min-h-11"
                      onClick={() => inlineInputRef.current?.blur()}
                    >
                      Done
                    </button>
                  ) : blockingItems > 0 ? (
                    <button type="button" className="text-theme-accent-blue min-h-11" onClick={goToFirstBlocker}>
                      Review
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="text-theme-accent-blue min-h-11"
                      /* The canvas toolbar's own button is already named
                         "Location" and renders at every width, so a bare
                         "Location" here would be a second control with the
                         same name on the same phone screen. The label names
                         the action, and parallels its sibling's "Add an item
                         to X". */
                      aria-label="Add a location"
                      onClick={() => void addCompartment()}
                      disabled={addingCompartment}
                    >
                      Location
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk catalog linking — rescues checklists written before the link existed */}
      {templateId && (
        <InventoryMatchModal
          templateId={templateId}
          isOpen={showInventoryMatch}
          onClose={() => setShowInventoryMatch(false)}
          onLinked={() => void loadTemplate(templateId)}
        />
      )}

      {/* Change Log Modal (admin only) */}
      {showChangelog && (
        <div className="modal-overlay z-50 flex items-center justify-center p-4">
          <DialogPanel
            onClose={() => setShowChangelog(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Change History"
            className="modal-panel-scroll bg-theme-surface-modal w-full max-w-2xl overflow-hidden rounded-lg shadow-xl"
          >
            <div className="border-theme-surface-border flex items-center justify-between border-b px-6 py-4">
              <h3 className="text-theme-text-primary text-lg font-semibold">
                Change History{' '}
                {changelogTotal > 0 && (
                  <span className="text-theme-text-secondary text-sm font-normal">({changelogTotal} entries)</span>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setShowChangelog(false)}
                aria-label="Close"
                className="text-theme-text-muted hover:text-theme-text-primary"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[60dvh] overflow-auto px-6 py-4">
              {changelogLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
                </div>
              ) : changelogEntries.length === 0 ? (
                <p className="text-theme-text-secondary py-8 text-center text-sm">No changes recorded yet.</p>
              ) : (
                <div className="space-y-3">
                  {changelogEntries.map((entry) => {
                    const actionColors: Record<string, string> = {
                      add: 'text-green-700 dark:text-green-600',
                      update: 'text-blue-600',
                      delete: 'text-red-600',
                      swap: 'text-violet-600',
                    };
                    const actionLabels: Record<string, string> = {
                      add: 'Added',
                      update: 'Updated',
                      delete: 'Removed',
                      // A swap is logged by the check screen, not typed here —
                      // labelling it "Updated" would hide where it came from.
                      swap: 'Swapped fresh stock onto',
                    };
                    return (
                      <div key={entry.id} className="border-theme-surface-border rounded-md border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm">
                            <span className="text-theme-text-primary font-medium">{entry.userName}</span>{' '}
                            <span className={actionColors[entry.action] ?? 'text-theme-text-secondary'}>
                              {actionLabels[entry.action] ?? entry.action}
                            </span>{' '}
                            <span className="text-theme-text-secondary">{entry.entityType}</span>
                            {entry.entityName && (
                              <span className="text-theme-text-primary font-medium">
                                {' '}
                                &ldquo;{entry.entityName}&rdquo;
                              </span>
                            )}
                          </div>
                          {entry.createdAt && (
                            <span className="text-theme-text-muted shrink-0 text-xs">
                              {formatDateTime(entry.createdAt, tz)}
                            </span>
                          )}
                        </div>
                        {entry.changes && Object.keys(entry.changes).length > 0 && (
                          <div className="text-theme-text-secondary mt-2 text-xs">
                            {Object.entries(entry.changes).map(([key, val]) => (
                              <span key={key} className="mr-3 inline-block">
                                <span className="font-medium">{key.replace(/_/g, ' ')}:</span>{' '}
                                {val == null
                                  ? '—'
                                  : typeof val === 'string'
                                    ? val
                                    : typeof val === 'number' || typeof val === 'boolean'
                                      ? String(val)
                                      : JSON.stringify(val)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="border-theme-surface-border flex justify-end border-t px-6 py-3">
              <button
                type="button"
                onClick={() => setShowChangelog(false)}
                className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-secondary rounded-md border px-4 py-2 text-sm font-medium transition-colors"
              >
                Close
              </button>
            </div>
          </DialogPanel>
        </div>
      )}

      {/* CSV Preview Confirmation Modal */}
      {csvPreview && (
        <div className="modal-overlay z-50 flex items-center justify-center p-4">
          <DialogPanel
            onClose={() => setCsvPreview(null)}
            role="dialog"
            aria-modal="true"
            aria-label="CSV Import Preview"
            className="modal-panel-scroll bg-theme-surface-modal w-full max-w-2xl overflow-hidden rounded-lg shadow-xl"
          >
            <div className="border-theme-surface-border flex items-center justify-between border-b px-6 py-4">
              <h3 className="text-theme-text-primary text-lg font-semibold">
                CSV Import Preview — {csvPreview.length} item{csvPreview.length === 1 ? '' : 's'}
              </h3>
              <button
                type="button"
                onClick={() => setCsvPreview(null)}
                aria-label="Close"
                className="text-theme-text-muted hover:text-theme-text-primary"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="rwd-table-container max-h-[60dvh] overflow-auto px-6 py-4">
              <table className="rwd-table rwd-table-narrow w-full text-sm">
                <thead>
                  <tr className="border-theme-surface-border text-theme-text-secondary border-b text-left">
                    <th scope="col" className="pr-3 pb-2">
                      Compartment
                    </th>
                    <th scope="col" className="pr-3 pb-2">
                      Item
                    </th>
                    <th scope="col" className="pr-3 pb-2">
                      Type
                    </th>
                    <th scope="col" className="pr-3 pb-2">
                      Par
                    </th>
                    <th scope="col" className="pr-3 pb-2">
                      Min to Pass
                    </th>
                    <th scope="col" className="pb-2">
                      Critical Min
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {csvPreview.map((row, i) => (
                    <tr key={i} className="border-theme-surface-border/50 border-b">
                      <td data-label="Compartment" className="text-theme-text-secondary py-1.5 pr-3">
                        {row.compartment}
                      </td>
                      <td data-label="Item" className="rwd-table-lead text-theme-text-primary py-1.5 pr-3">
                        {row.name}
                      </td>
                      <td data-label="Type" className="py-1.5 pr-3">
                        {CHECK_TYPE_LABELS[normalizeCheckType(row.checkType)]}
                      </td>
                      <td data-label="Par" className="py-1.5 pr-3">
                        {row.expectedQty || '—'}
                        {row.expectedQty && (row.countUnit || row.levelUnit)
                          ? ` ${row.countUnit || row.levelUnit}`
                          : ''}
                      </td>
                      <td data-label="Min to Pass" className="py-1.5 pr-3">
                        {row.minToPass || row.minLevel || '—'}
                      </td>
                      <td data-label="Critical Min" className="py-1.5">
                        {row.criticalMin || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-theme-surface-border flex justify-end gap-3 border-t px-6 py-4">
              <button
                type="button"
                onClick={() => setCsvPreview(null)}
                className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-secondary rounded-md border px-4 py-2 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void applyCsvImport()}
                className="rounded-md bg-red-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-900"
              >
                Import {csvPreview.length} {csvPreview.length === 1 ? 'Item' : 'Items'}
              </button>
            </div>
          </DialogPanel>
        </div>
      )}

      {!isLaptop &&
        mobileEditor &&
        (() => {
          const compIdx = compartments.findIndex(
            (compartment) => compartment.clientKey === mobileEditor.compartmentKey
          );
          const comp = compartments[compIdx];
          const itemIdx = comp?.items.findIndex((entry) => entry.clientKey === mobileEditor.itemKey) ?? -1;
          const item = comp?.items[itemIdx];
          if (!comp || !item || itemIdx < 0) return null;
          const itemNumber = itemIdx + 1;
          const closeEditor = () => {
            const itemKey = item.id ?? item.clientKey;
            setMobileEditor(null);
            window.setTimeout(() => document.getElementById(`item-row-${itemKey}`)?.focus(), 0);
          };
          const goToItem = (nextIndex: number) => {
            const nextItem = comp.items[nextIndex];
            if (nextItem) setMobileEditor({ compartmentKey: comp.clientKey, itemKey: nextItem.clientKey });
          };

          return (
            <DialogPortal>
              <div
                className="bg-theme-surface-modal fixed inset-0 z-50"
                role="dialog"
                aria-modal="true"
                aria-labelledby="mobile-item-editor-title"
              >
                <DialogPanel
                  onClose={closeEditor}
                  className="safe-top flex h-[100dvh] w-full flex-col overflow-hidden rounded-none border-0"
                >
                  <header className="modal-header-sticky flex shrink-0 items-start gap-3 px-4 py-3">
                    <button
                      data-dialog-close
                      type="button"
                      onClick={closeEditor}
                      className="text-theme-text-primary -ml-2 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md"
                      aria-label={`Close editor and return to ${item.name || 'item'}`}
                    >
                      <ChevronRight className="h-5 w-5 rotate-180" aria-hidden="true" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-theme-text-muted truncate text-xs">{compartmentPath(compIdx)}</p>
                        <p className="text-theme-text-muted shrink-0 text-xs">
                          Item {itemNumber}/{comp.items.length}
                        </p>
                      </div>
                      <h2
                        id="mobile-item-editor-title"
                        className="text-theme-text-primary truncate text-lg font-semibold"
                      >
                        {item.name.trim() || 'Untitled item'}
                      </h2>
                    </div>
                  </header>
                  <div className="modal-content px-4 py-5">
                    <section aria-label="Item editor fields">
                      {renderItemEditorFields(compIdx, itemIdx, item, item.checkType === 'header', true)}
                    </section>
                  </div>
                  <footer className="modal-footer-sticky grid shrink-0 grid-cols-3 items-center gap-2 px-4">
                    <button
                      type="button"
                      className="btn-secondary min-h-[44px]"
                      disabled={itemIdx === 0}
                      onClick={() => goToItem(itemIdx - 1)}
                    >
                      Previous
                    </button>
                    <button type="button" className="btn-primary min-h-[44px]" onClick={closeEditor}>
                      Done
                    </button>
                    <button
                      type="button"
                      className="btn-secondary min-h-[44px]"
                      disabled={itemIdx === comp.items.length - 1}
                      onClick={() => goToItem(itemIdx + 1)}
                    >
                      Next
                    </button>
                  </footer>
                </DialogPanel>
              </div>
            </DialogPortal>
          );
        })()}

      {/* Preview Modal — mobile device frame */}
      {showPreview && (
        <div className="modal-overlay z-50 flex items-center justify-center p-4">
          <DialogPanel
            onClose={() => setShowPreview(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Crew view, full size"
            className="modal-panel-scroll relative flex flex-col items-center gap-3 border-0 bg-transparent shadow-none"
          >
            <button
              type="button"
              onClick={() => setShowPreview(false)}
              className="bg-theme-surface-modal text-theme-text-muted hover:text-theme-text-primary absolute top-2 right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition-colors"
              aria-label="Close preview"
            >
              <X className="h-5 w-5" />
            </button>

            <CrewPreviewPhone size="expanded" label="Mobile checklist preview" screenHeight="min(72dvh, 720px)">
              {renderCrewPreviewScreen()}
            </CrewPreviewPhone>

            <p className="text-center text-xs text-gray-400">
              Mobile preview — inputs are interactive but nothing is submitted. Most members complete checks on their
              phone.
            </p>
          </DialogPanel>
        </div>
      )}

      <CloneChecklistDialog
        template={cloneOpen && templateId ? { id: templateId, name: form.name } : null}
        onClose={() => setCloneOpen(false)}
        onCloned={handleCloned}
      />

      {nfcCompartment && (
        <Modal isOpen onClose={() => setNfcCompartment(null)} title={`NFC tags: ${nfcCompartment.name}`} size="lg">
          <NfcTagsCard targetKind="check_compartment" targetId={nfcCompartment.id} targetName={nfcCompartment.name} />
        </Modal>
      )}
    </div>
  );
};

export default EquipmentCheckTemplateBuilder;
