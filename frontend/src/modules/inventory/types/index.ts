/**
 * Inventory Module Types
 *
 * Re-exports all inventory-related types from the global eventServices
 * and defines module-specific types used across inventory pages.
 */

// Re-export all shared types from the global type definitions
export type {
  InventoryItem,
  InventoryCategory,
  InventoryItemCreate,
  InventoryCategoryCreate,
  InventorySummary,
  InventorySetupStatus,
  CategoryPreset,
  CategoryPresetApplyResponse,
  LocationInventorySummary,
  PutAwayResult,
  InventoryItemsListResponse,
  ItemGroupCount,
  InventoryImportResult,
  ItemIssuance,
  ItemHistoryEvent,
  LowStockAlert,
  MaintenanceRecord,
  MaintenanceRecordCreate,
  StorageAreaResponse,
  StorageAreaCreate,
  EquipmentRequestItem,
  FulfillmentOption,
  FulfillmentOptionsResponse,
  RequestableCatalogResponse,
  RequestableCategory,
  RequestableProduct,
  RequestableVariant,
  RequestTypeLiteral,
  RequestPriorityLiteral,
  WriteOffRequestItem,
  ScanLookupResponse,
  DistributeItemsRequest,
  DistributeItemsResponse,
  BatchReturnRequest,
  BatchReturnResponse,
  LabelFormat,
  NFPACompliance,
  NFPACompliancePayload,
  NFPAExposureRecord,
  NFPASummary,
  NFPARetirementDueItem,
  MembersInventoryListResponse,
  MemberInventorySummary,
  SizeVariantCreate,
  BulkIssuanceTarget,
  BulkIssuanceResponse,
  IssuanceAllowance,
  AllowanceCheck,
  ChargeManagementResponse,
  ReorderRequest,
  ReorderRequestCreate,
  ReorderRequestUpdate,
  InventoryVendor,
  InventoryVendorCreate,
  InventoryVendorUpdate,
  InventoryVendorContact,
  InventoryVendorContactCreate,
  InventoryVendorContactUpdate,
  UnlinkedVendorName,
  VendorAttachNameResult,
  VendorMergeResult,
  ReturnRequestItem,
  UserInventoryResponse,
  UserCheckoutItem,
  UserInventoryItem,
  UserIssuedItem,
  IssuanceChargeListItem,
  ItemVariantGroup,
  ItemVariantGroupCreate,
  EquipmentKit,
  EquipmentKitItem,
  EquipmentKitCreate,
  KitProductOption,
  KitIssuePlan,
  KitIssuePlanLine,
  KitProductVariant,
  MemberSizePreferences,
  MemberSizePreferencesCreate,
  ImpactPlannerOption,
  ImpactPlannerCategoryOption,
  ImpactPlannerPositionOption,
  ImpactPlannerOptions,
  ImpactPlannerRequest,
  ImpactPlannerMember,
  ImpactPlannerSizeBreakdown,
  ImpactPlannerResult,
  ImpactPlannerReorderRequest,
  ImpactPlannerReorderResultItem,
  ImpactPlannerReorderResponse,
  ImpactPlannerIssueRequest,
  ImpactPlannerIssuedItem,
  ImpactPlannerSkippedItem,
  ImpactPlannerIssueResponse,
  ImpactPlan,
  ImpactPlanCreate,
  ImpactPlannerNotifiedMember,
  ImpactPlannerRequestSizesResponse,
} from '../../../services/eventServices';

import type { InventoryCategory } from '../../../services/eventServices';

export type { Location, LocationCreate } from '../../../services/communicationsServices';
export type { Role } from '../../../types/role';

/**
 * Item type options for category classification.
 *
 * `medical` is deliberately absent: medical supply categories are created on the
 * Medical Supplies page, and the gear endpoints exclude that domain from
 * their listings. Adding it here would offer a category this page cannot
 * then show back to the user.
 */
export const ITEM_TYPES = [
  { value: 'uniform', label: 'Uniform' },
  { value: 'ppe', label: 'PPE' },
  { value: 'tool', label: 'Tool' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'vehicle', label: 'Vehicle' },
  { value: 'electronics', label: 'Electronics' },
  { value: 'consumable', label: 'Consumable' },
  { value: 'other', label: 'Other' },
] as const;

/** Item status options with display colors */
export const STATUS_OPTIONS = [
  {
    value: 'available',
    label: 'Available',
    color: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/30',
  },
  { value: 'assigned', label: 'Assigned', color: 'bg-blue-500/10 text-blue-900 dark:text-blue-300 border-blue-500/30' },
  {
    value: 'checked_out',
    label: 'Checked Out',
    color: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/30',
  },
  {
    value: 'in_maintenance',
    label: 'In Maintenance',
    color: 'bg-orange-500/10 text-orange-900 dark:text-orange-300 border-orange-500/30',
  },
  { value: 'lost', label: 'Lost', color: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/30' },
  { value: 'stolen', label: 'Stolen', color: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/30' },
  {
    value: 'retired',
    label: 'Retired',
    color: 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border',
  },
] as const;

/** Storage area type options */
export const STORAGE_TYPES = [
  { value: 'rack', label: 'Rack / Closet' },
  { value: 'shelf', label: 'Shelf' },
  { value: 'box', label: 'Box' },
  { value: 'cabinet', label: 'Cabinet / Locker' },
  { value: 'drawer', label: 'Drawer' },
  { value: 'bin', label: 'Bin / Container' },
  { value: 'other', label: 'Other' },
] as const;

/** Standard size options for garments and footwear */
export const STANDARD_SIZES = [
  { value: 'xxs', label: 'XXS' },
  { value: 'xs', label: 'XS' },
  { value: 's', label: 'S' },
  { value: 'm', label: 'M' },
  { value: 'l', label: 'L' },
  { value: 'xl', label: 'XL' },
  { value: 'xxl', label: 'XXL' },
  { value: 'xxxl', label: '3XL' },
  { value: 'xxxxl', label: '4XL' },
  { value: 'one_size', label: 'One Size' },
  { value: 'custom', label: 'Custom' },
] as const;

/**
 * Display label for a stored size code.
 *
 * Sizes are stored as lowercase codes and shown through `STANDARD_SIZES`
 * everywhere a dropdown renders them — but a screen that prints the stored
 * value directly shows a quartermaster "l" and "xl" where the rest of the
 * application says "L" and "XL". Anything not in the list (a numeric waist, a
 * boot width) is returned unchanged rather than mangled.
 */
export function sizeLabel(value: string | null | undefined): string {
  if (!value) return '';
  const match = STANDARD_SIZES.find((size) => size.value === value.toLowerCase());
  return match ? match.label : value;
}

/** Shoe/boot size options */
export const SHOE_SIZES = [
  '6',
  '6.5',
  '7',
  '7.5',
  '8',
  '8.5',
  '9',
  '9.5',
  '10',
  '10.5',
  '11',
  '11.5',
  '12',
  '12.5',
  '13',
  '14',
  '15',
] as const;

/**
 * Waist sizes, mirroring the numeric waist block of the backend's
 * ``StandardSize`` enum (``backend/app/models/inventory.py``).
 */
export const WAIST_SIZES = ['28', '30', '32', '34', '36', '38', '40', '42', '44', '46'] as const;

/**
 * UI-only sentinel for the size picker's free-text escape hatch.
 *
 * Never stored. A custom size is saved the way every pre-picker row already
 * holds one — free text in `size` with `standard_size` cleared — rather than
 * with the enum's `custom` sentinel, so the null fallback each reader already
 * has (`standard_size || size`) covers it with no reader change.
 */
export const CUSTOM_SIZE_OPTION = '__custom__';

/**
 * The whole `StandardSize` vocabulary, grouped for a `<select>`.
 *
 * `STANDARD_SIZES` above is the *chip* list for variant generation and stays
 * letters-only on purpose; this is the full set the backend enum accepts, so a
 * row already holding a boot or waist size round-trips through the picker
 * instead of coming back blank and being cleared on save. Kept in step with
 * `StandardSize` in `backend/app/models/inventory.py` — an unlisted value is
 * rejected there with a 422.
 */
export const SIZE_PICKER_GROUPS: ReadonlyArray<{
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}> = [
  { label: 'Garment', options: STANDARD_SIZES.filter((s) => s.value !== 'custom') },
  { label: 'Boot / Glove', options: SHOE_SIZES.map((v) => ({ value: v, label: v })) },
  { label: 'Waist', options: WAIST_SIZES.map((v) => ({ value: v, label: v })) },
];

const SIZE_PICKER_VALUES = new Set(SIZE_PICKER_GROUPS.flatMap((g) => g.options.map((o) => o.value)));

/**
 * The picker option a stored size selects, or `''` when the value is free text.
 *
 * Matches case-insensitively so a legacy `size` of `"L"` — which the size
 * filter never matched, because it compares against the lowercase code — lands
 * on the same option as a variant-generated `"l"`. The enum's `custom`
 * sentinel is deliberately absent from the set, so it resolves to free text,
 * which is what it means.
 */
export function standardSizeCode(value: string | null | undefined): string {
  if (!value) return '';
  const code = value.trim().toLowerCase();
  return SIZE_PICKER_VALUES.has(code) ? code : '';
}

/**
 * The garment style axes — four orthogonal questions, not ten alternatives.
 *
 * Sleeve length, fit, neckline and closure each describe a different property
 * of the same shirt, so one pick per axis is ONE garment. Variant generation
 * used to product over the flat list below and turned a single men's
 * long-sleeve polo into three unrelated items.
 *
 * Closure is its own axis rather than a fifth neckline: a quarter-zip has a
 * neckline too, so folding it in would make "crew neck quarter zip" two items.
 *
 * Mirrors `GARMENT_STYLE_AXES` in `backend/app/utils/garment_styles.py`, which
 * owns the taxonomy; `backend/tests/test_garment_style_axis_parity.py` reads
 * this file and fails if the two drift.
 */
export const GARMENT_STYLE_AXES: ReadonlyArray<{
  key: string;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}> = [
  {
    key: 'sleeve',
    label: 'Sleeve',
    options: [
      { value: 'short_sleeve', label: 'Short Sleeve' },
      { value: 'long_sleeve', label: 'Long Sleeve' },
    ],
  },
  {
    key: 'fit',
    label: 'Fit',
    options: [
      { value: 'mens', label: "Men's" },
      { value: 'womens', label: "Women's" },
      { value: 'unisex', label: 'Unisex' },
    ],
  },
  {
    key: 'neckline',
    label: 'Neckline',
    options: [
      { value: 'v_neck', label: 'V-Neck' },
      { value: 'crew_neck', label: 'Crew Neck' },
      { value: 'polo', label: 'Polo' },
      { value: 'button_down', label: 'Button Down' },
    ],
  },
  { key: 'closure', label: 'Closure', options: [{ value: 'quarter_zip', label: 'Quarter Zip' }] },
];

/**
 * The flat style vocabulary, derived so it cannot drift from the axes.
 *
 * The flatten reproduces the hand-written list this replaced element for
 * element and in the same order, so the filter select and the size-preferences
 * picker are unaffected by the axes existing.
 */
export const GARMENT_STYLES = GARMENT_STYLE_AXES.flatMap((axis) => [...axis.options]);

/**
 * The fit axis on its own — the one style axis a member holds a standing
 * preference about, since it describes them rather than what the department
 * chose to stock. Derived from the axes so it cannot drift; mirrors
 * `FIT_VALUES` in `backend/app/utils/garment_styles.py`.
 */
export const GARMENT_FIT_OPTIONS = GARMENT_STYLE_AXES.find((axis) => axis.key === 'fit')?.options ?? [];

const STYLE_LABELS: Record<string, string> = Object.fromEntries(GARMENT_STYLES.map((s) => [s.value, s.label]));

/** Canonical axis order, used to sort a stored list back into reading order. */
const STYLE_RANK: Record<string, number> = Object.fromEntries(GARMENT_STYLES.map((s, i) => [s.value, i]));

/** English puts the cut before the sleeve: "Men's Long Sleeve Polo". */
const NAME_AXIS_ORDER = ['fit', 'sleeve', 'neckline', 'closure'];

const AXIS_OF: Record<string, string> = Object.fromEntries(
  GARMENT_STYLE_AXES.flatMap((axis) => axis.options.map((o) => [o.value, axis.key]))
);

/**
 * One label for a garment's whole style: "Men's Long Sleeve Polo".
 *
 * Every screen showing a style is a projection of this rather than its own
 * `replace(/_/g, ' ')` — four of them had drifted into rendering "Mens" and
 * "V Neck" (CLAUDE.md pitfall #29).
 *
 * `fallbackStyle` is what makes a row written before `style_attributes`
 * existed render correctly without a second code path at every call site.
 */
export function styleAttributesLabel(
  attributes: readonly string[] | null | undefined,
  fallbackStyle?: string | null
): string {
  const values = attributes?.length ? [...attributes] : fallbackStyle ? [fallbackStyle] : [];
  if (values.length === 0) return '';
  const known = values.filter((v) => v in AXIS_OF);
  const unknown = values.filter((v) => !(v in AXIS_OF));
  known.sort(
    (a, b) =>
      NAME_AXIS_ORDER.indexOf(AXIS_OF[a] ?? '') - NAME_AXIS_ORDER.indexOf(AXIS_OF[b] ?? '') ||
      (STYLE_RANK[a] ?? 0) - (STYLE_RANK[b] ?? 0)
  );
  return [...known, ...unknown].map((v) => STYLE_LABELS[v] ?? v.replace(/_/g, ' ')).join(' ');
}

/**
 * How many garments a style selection describes.
 *
 * The product runs ACROSS axes and multiplies only WITHIN one, so picking Long
 * Sleeve + Men's + Polo is one item while adding Women's is two.
 */
export function styleCombinationCount(selected: readonly string[]): number {
  return GARMENT_STYLE_AXES.reduce(
    (total, axis) => total * (selected.filter((v) => axis.options.some((o) => o.value === v)).length || 1),
    1
  );
}

/** Fields shown per item type category */
export const ITEM_TYPE_FIELDS: Record<string, string[]> = {
  uniform: ['size', 'color', 'style', 'quantity', 'unit_of_measure'],
  ppe: [
    'size',
    'color',
    'style',
    'serial_number',
    'model_number',
    'manufacturer',
    'inspection_interval_days',
    'last_inspection_date',
    'next_inspection_due',
  ],
  electronics: ['serial_number', 'model_number', 'manufacturer', 'warranty_expiration'],
  tool: ['serial_number', 'model_number', 'manufacturer'],
  equipment: ['serial_number', 'model_number', 'manufacturer', 'asset_tag'],
  vehicle: ['serial_number', 'model_number', 'manufacturer', 'asset_tag'],
  consumable: ['quantity', 'unit_of_measure'],
  other: [],
};

/** Shared request/workflow status badge colors (pending/approved/denied/completed) */
export const REQUEST_STATUS_BADGES: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border border-yellow-500/30',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border border-green-500/30',
  denied: 'bg-red-500/10 text-red-900 dark:text-red-300 border border-red-500/30',
  completed: 'bg-blue-500/10 text-blue-900 dark:text-blue-300 border border-blue-500/30',
  // A return notice whose gear came back through a direct return (W39-5).
  received: 'bg-green-500/10 text-green-900 dark:text-green-300 border border-green-500/30',
};

/**
 * How an equipment request's status reads, on both the member's list and the
 * quartermaster's. The stored values are workflow terms; "denied" in
 * particular reads as a verdict on the member, where the request form tells
 * them the quartermaster may decline. One map so both sides use one word.
 */
export const EQUIPMENT_REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Declined',
  fulfilled: 'Issued',
};

/** Get the display style for an item status */
export function getStatusStyle(status: string): string {
  const found = STATUS_OPTIONS.find((s) => s.value === status);
  return found?.color ?? 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border';
}

/**
 * Get the display label for an item status.
 *
 * `STATUS_OPTIONS` has carried these labels all along; the pages that showed a
 * status without them printed the stored value — "available", "checked out",
 * "in maintenance" — beside a properly-cased Condition and Tracking, so one
 * field in a row of three read as unfinished.
 */
export function getStatusLabel(status: string): string {
  return STATUS_OPTIONS.find((s) => s.value === status)?.label ?? status.replace(/_/g, ' ');
}

/** Labels for `WriteOffReason` in backend/app/models/inventory.py. */
const WRITE_OFF_REASON_LABELS: Readonly<Record<string, string>> = {
  lost: 'Lost',
  damaged_beyond_repair: 'Damaged beyond repair',
  obsolete: 'Obsolete',
  stolen: 'Stolen',
  other: 'Other',
};

export function getWriteOffReasonLabel(reason: string): string {
  return WRITE_OFF_REASON_LABELS[reason] ?? reason.replace(/_/g, ' ');
}

/** Get the text color class for an item condition */
export function getConditionColor(condition: string): string {
  switch (condition) {
    case 'excellent':
      return 'text-green-900 dark:text-green-300';
    case 'good':
      return 'text-emerald-900 dark:text-emerald-300';
    case 'fair':
      return 'text-yellow-900 dark:text-yellow-300';
    case 'poor':
      return 'text-orange-900 dark:text-orange-300';
    case 'damaged':
      return 'text-red-900 dark:text-red-300';
    case 'out_of_service':
      return 'text-red-900 dark:text-red-300';
    default:
      return 'text-theme-text-muted';
  }
}

/** Determine which item_type a category falls under for field display */
export function getItemTypeFromCategory(category: InventoryCategory | null | undefined): string {
  return category?.item_type ?? 'equipment';
}

/**
 * The tracking a new item under this category starts with: stock that is used
 * up is counted by quantity, everything else is one record per item. Medical
 * supplies are lot-tracked, and lots exist only on pool items. A starting
 * value only; the officer can still choose either.
 */
export function defaultTrackingTypeFor(category: InventoryCategory | null | undefined): 'pool' | 'individual' {
  const type = category?.item_type;
  return type === 'consumable' || type === 'medical' ? 'pool' : 'individual';
}
