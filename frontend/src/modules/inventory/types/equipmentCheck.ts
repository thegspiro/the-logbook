/**
 * Equipment Check Types
 *
 * TypeScript interfaces for equipment check templates, compartments,
 * items, and shift check submissions.
 */

// ============================================================================
// Check Type & Template Type Enums
// ============================================================================

/**
 * The answer shapes a check item can have, plus the two structural rows.
 *
 * A check stores one of five things: a number, a pass/fail, a quantity, a
 * date, or present/absent. The type decides the control, the pass rule, and
 * what the record keeps — so an admin building a checklist picks a type, not
 * a layout.
 *
 * `HEADER` and `TEXT` are deliberately outside the five. They are not checks;
 * they *are* the layout, which is the thing a type is no longer allowed to be.
 *
 * Mirrors `backend/app/utils/check_types.py`, which is the write-side
 * authority. Legacy values are normalized there before storage, so a stored
 * row reaching this file is already canonical — `normalizeCheckType` exists
 * for the read boundary, where a response may still be served from a client
 * that has not been redeployed.
 */
export const CheckType = {
  /** A reading against a threshold. Stores a number, and keeps it, so the
   *  trend over shifts stays visible. O2, fuel, coolant, battery volts. */
  LEVEL: 'level',
  /** Something switched on and watched. Stores pass/fail. Suction, lights and
   *  siren, radio, monitor, powered cot. */
  FUNCTION: 'function',
  /** A par level to match. Stores a quantity. Short of par is a restock line,
   *  not a failure. */
  COUNT: 'count',
  /** A date on record, confirmed rather than retyped. Medications, IV fluids,
   *  AED pads, extinguisher inspection. */
  EXPIRY: 'expiry',
  /** Whether the thing is aboard at all. Stores present / absent, as pass /
   *  fail. Spare SCBA bottle, wheel chocks, map book. Absent fails the line
   *  without a note, the way a short count does. Not the legacy `present`,
   *  which has always meant pass/fail and still normalizes to `function`. */
  PRESENCE: 'presence',
  /** Structural: a section heading. Not a check. */
  HEADER: 'header',
  /** Structural: a statement the crew reads. Not a check. */
  TEXT: 'text',
} as const;
export type CheckType = (typeof CheckType)[keyof typeof CheckType];

/** The types that actually store an answer, in walking order of the design. */
export const CANONICAL_CHECK_TYPES = [
  CheckType.LEVEL,
  CheckType.FUNCTION,
  CheckType.COUNT,
  CheckType.EXPIRY,
  CheckType.PRESENCE,
] as const;
export type CanonicalCheckType = (typeof CANONICAL_CHECK_TYPES)[number];

/** Rows that are layout rather than a question. */
export const STRUCTURAL_CHECK_TYPES = [CheckType.HEADER, CheckType.TEXT] as const;

/**
 * Pre-2026-08-23 values, which stored the same four answers under nine names.
 * `present` and `functional` both stored pass/fail and differed only in what
 * the crew was asked to do — a sentence on the item, not a column.
 */
const LEGACY_CHECK_TYPES: Record<string, CheckType> = {
  pass_fail: CheckType.FUNCTION,
  present: CheckType.FUNCTION,
  functional: CheckType.FUNCTION,
  reading: CheckType.LEVEL,
  level: CheckType.LEVEL,
  quantity: CheckType.COUNT,
  date_lot: CheckType.EXPIRY,
};

const CANONICAL_SET = new Set<string>([...CANONICAL_CHECK_TYPES, ...STRUCTURAL_CHECK_TYPES]);

/**
 * Resolve any stored or received value to a canonical type.
 *
 * An unrecognised value reads as `function`: it asks the crew to look at the
 * thing and say whether it is right, which is answerable for any item.
 * `count` or `expiry` would invent a par level or a date nobody set, and
 * `level` would draw a threshold control with no threshold behind it.
 */
export function normalizeCheckType(value?: string | null): CheckType {
  const key = (value ?? '').trim().toLowerCase();
  if (CANONICAL_SET.has(key)) return key as CheckType;
  return LEGACY_CHECK_TYPES[key] ?? CheckType.FUNCTION;
}

/**
 * Whole days from `today` to `date`, or null when there is no usable date.
 *
 * Lives here rather than beside the expiry control because a file that exports
 * both components and functions loses fast refresh, and because "how many days
 * until this expires" is a question the reports and the badges ask too.
 */
export function daysUntil(date: string | null | undefined, today: Date): number | null {
  if (!date) return null;
  const target = new Date(`${date}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - midnight.getTime()) / 86_400_000);
}

/**
 * The soonest date actually aboard, falling back to the position's own column.
 *
 * A position holding three boxes holds three dates, and the truck is exposed
 * by its oldest. Reading the column instead would report the date of whichever
 * lot was restocked last.
 */
export function soonestExpiration(item: CheckTemplateItem): string | undefined {
  const dated = (item.lotsAboard ?? []).filter((lot) => lot.expirationDate);
  if (dated.length > 0) {
    // The API sorts them, but a verdict that takes an apparatus out of service
    // should not depend on the order a payload arrived in.
    return dated.reduce((soonest, lot) => ((lot.expirationDate ?? '') < (soonest.expirationDate ?? '') ? lot : soonest))
      .expirationDate;
  }
  return item.hasExpiration ? item.expirationDate : undefined;
}

/**
 * The line with its lot number and date read from the lots aboard.
 *
 * Its own pair describes units with no lot recorded, and is cleared once lots
 * are. A reader of the pair alone would then show no date, and pass an expired
 * unit, on exactly the lines whose stock is tracked best.
 */
export function withLotAboard(item: CheckTemplateItem): CheckTemplateItem {
  const lots = item.lotsAboard ?? [];
  const first = lots[0];
  if (!first) return item;
  const soonest = lots.reduce(
    (found, lot) =>
      lot.expirationDate && (!found.expirationDate || lot.expirationDate < found.expirationDate) ? lot : found,
    first
  );
  const { lotNumber: _lotNumber, expirationDate: _expirationDate, ...line } = item;
  return {
    ...line,
    ...(soonest.lotNumber ? { lotNumber: soonest.lotNumber } : {}),
    ...(soonest.expirationDate ? { hasExpiration: true, expirationDate: soonest.expirationDate } : {}),
  };
}

/**
 * Whether a crew may date the replacement unit they put in on this line.
 *
 * Only a Date line the inventory does not track. A linked line, or one with
 * lots recorded aboard, has its dates owned by the lot swap, which also moves
 * stock; a date typed on a check would bypass that and leave the record of
 * what is aboard disagreeing with the line.
 *
 * Mirrors `EquipmentCheckService._takes_crew_replacement_date`, which drops
 * the date on any other line, so offering it here would only lose the entry.
 */
export function canRecordReplacementDate(
  item: Pick<CheckTemplateItem, 'checkType' | 'inventoryItemId' | 'lotsAboard'>
): boolean {
  return (
    normalizeCheckType(item.checkType) === CheckType.EXPIRY &&
    !item.inventoryItemId &&
    (item.lotsAboard ?? []).length === 0
  );
}

/**
 * Par: what this position should hold, as `_target_quantity` resolves it.
 *
 * Par is what a shortfall, a restock and a swap are measured against. It does
 * not fail the line — `passFloor` decides that. Where both columns are set the
 * larger wins, because restocking only up to a par below Min to Pass would
 * leave the position failing after the restock, so a template with only Min
 * to Pass has a par equal to it.
 *
 * When neither is positive this keeps the server's `required or expected`
 * answer, so a position deliberately configured at 0 still reads as counted
 * rather than as having no target.
 */
export function targetQuantity(item: Pick<CheckTemplateItem, 'requiredQuantity' | 'expectedQuantity'>): number | null {
  const required = item.requiredQuantity ?? 0;
  const expected = item.expectedQuantity ?? 0;
  if (required > 0 || expected > 0) return Math.max(required, expected);
  // `||` then `??`, mirroring Python's `or`: a required 0 falls through to the
  // expected value, and an expected 0 survives as a target of 0.
  const target = item.requiredQuantity || item.expectedQuantity;
  return target ?? null;
}

/**
 * The count below which a position fails, or null if nothing fails it.
 *
 * Min to Pass fails the line, and so does Critical Min even when Min to Pass
 * is blank — a count low enough to alert leadership is never a pass. Par is
 * deliberately absent: short of par is a restock line, not a failure.
 *
 * A required count with neither still fails at zero, because a required item
 * that is missing is a failure (EC2-23); a line set up to hold none does not.
 *
 * Mirrors `EquipmentCheckService._template_floor`; keep the two in step, or
 * the form will offer a pass the server refuses.
 */
export function passFloor(
  item: Pick<
    CheckTemplateItem,
    'checkType' | 'isRequired' | 'requiredQuantity' | 'criticalMinimumQuantity' | 'expectedQuantity'
  >
): number | null {
  const floors = [item.requiredQuantity, item.criticalMinimumQuantity].filter((v): v is number => v != null);
  if (floors.length > 0) return Math.max(...floors);
  const isCount = normalizeCheckType(item.checkType) === CheckType.COUNT;
  return isCount && item.isRequired && item.expectedQuantity !== 0 ? 1 : null;
}

/**
 * A filed count as a crew reads it: `"8 / 10 each, restock 2"`.
 *
 * Mirrors `describe_count` in `backend/app/utils/check_types.py`, which writes
 * the same line into the PDFs. `par` is the result's par snapshot, or for a
 * result filed before par was recorded, the single target it was judged by.
 */
export function describeCount(
  found: number | null | undefined,
  par: number | null | undefined,
  unit?: string | null
): string | null {
  if (found == null) return null;
  let label = par == null ? String(found) : `${found} / ${par}`;
  if (unit) label = `${label} ${unit}`;
  if (par != null && found < par) label = `${label}, restock ${par - found}`;
  return label;
}

/**
 * Whether a counted position is short enough to be critical.
 *
 * Strictly below the critical minimum: the minimum is the lowest acceptable
 * count, so a truck holding exactly that many is at it, not below it. And
 * never once the count meets the position's target — 2 of an expected 2 is a
 * full position whatever the template's minimum says, and calling it critical
 * contradicts the pass the same count earns.
 *
 * The server applies the same rule to the failure email
 * (`EquipmentCheckService._is_below_critical_minimum`); keep the two in step.
 */
export function isBelowCriticalMinimum(
  found: number,
  criticalMinimum: number | null | undefined,
  target: number | null
): boolean {
  if (criticalMinimum == null) return false;
  if (target != null && found >= target) return false;
  return found < criticalMinimum;
}

/**
 * Whether a member below manage may draw stock for this position.
 *
 * `EquipmentCheckService.swap_item_lot` sets `enforce_submitter_limits` for
 * anyone without manage, then splits on whether a disposition came with the
 * request:
 *
 * - **With one** (the crew is retiring an expired unit) the ceiling is the
 *   expired units aboard, so a swap on an expired position is always allowed.
 * - **Without one** (a top-up) the ceiling is
 *   `max(_target_quantity(item) - _on_truck(item), 0)`, and both halves have
 *   fallbacks worth copying exactly: the target is `required_quantity or
 *   expected_quantity`, and on-truck is the lots aboard, else the scalar
 *   count, else *the target itself* — a position nobody has counted since it
 *   was defined is not an empty bracket.
 *
 * So a position with no counted target, or one believed full, yields a zero
 * ceiling and refuses every quantity with a 403.
 *
 * One owner rather than a copy per screen: the sweep and the accordion both
 * offer this action, and two hand-rolled versions of the same server rule is
 * how the frontend ends up disagreeing with the backend on one screen only.
 * Pass `onTruck` as null where a screen genuinely does not know it — the
 * target fallback then applies, which is the server's own reading.
 */
export function submitterMaySwap(expired: boolean, target: number | null, onTruck: number | null): boolean {
  if (expired) return true;
  if (target === null) return false;
  return (onTruck ?? target) < target;
}

/** The units aboard a position, as `_on_truck` counts them before its fallback. */
export function countedOnTruck(item: CheckTemplateItem): number | null {
  const lots = item.lotsAboard ?? [];
  if (lots.length > 0) return lots.reduce((total, lot) => total + lot.quantity, 0);
  return item.quantityOnTruck ?? null;
}

export const TemplateType = {
  EQUIPMENT: 'equipment',
  VEHICLE: 'vehicle',
  COMBINED: 'combined',
} as const;
export type TemplateType = (typeof TemplateType)[keyof typeof TemplateType];

export const CHECK_TYPE_LABELS: Record<CheckType, string> = {
  level: 'Level',
  function: 'Function',
  count: 'Count',
  expiry: 'Expiry',
  presence: 'Present',
  text: 'Statement',
  header: 'Section Header',
};

/** What each type stores — shown beside the name so the choice is legible. */
export const CHECK_TYPE_STORES: Record<CanonicalCheckType, string> = {
  level: 'stores a number',
  function: 'stores pass / fail',
  count: 'stores a quantity',
  expiry: 'stores a date',
  presence: 'stores present / absent',
};

export const TEMPLATE_TYPE_LABELS: Record<TemplateType, string> = {
  equipment: 'Equipment Check',
  vehicle: 'Vehicle Check',
  combined: 'Combined',
};

// ============================================================================
// Storage Container Types
// ============================================================================

// Preset storage-container kinds a department can pick from. A compartment's
// `containerType` holds one of these keys OR a free-text custom label, so
// departments can describe where equipment lives in their own terms
// (e.g. a "pack" inside a "bag" inside a "compartment").
export const CONTAINER_TYPE_PRESETS: { value: string; label: string }[] = [
  { value: 'compartment', label: 'Compartment' },
  { value: 'cabinet', label: 'Cabinet' },
  { value: 'drawer', label: 'Drawer' },
  { value: 'shelf', label: 'Shelf' },
  { value: 'bag', label: 'Bag' },
  { value: 'pack', label: 'Pack' },
  { value: 'pouch', label: 'Pouch' },
  { value: 'box', label: 'Box' },
  { value: 'case', label: 'Case' },
  { value: 'tray', label: 'Tray' },
  { value: 'kit', label: 'Kit' },
];

const CONTAINER_TYPE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  CONTAINER_TYPE_PRESETS.map((p) => [p.value, p.label])
);

/**
 * Resolve a compartment's `containerType` to a human-readable label.
 * Known preset keys map to their label; anything else (a department's
 * custom label) is returned verbatim. Empty falls back to "Compartment".
 */
export function containerTypeLabel(value?: string | null): string {
  const key = (value ?? '').trim();
  if (!key) return 'Compartment';
  return CONTAINER_TYPE_LABEL_MAP[key] ?? key;
}

/** True when the value is one of the known presets (not a custom label). */
export function isPresetContainerType(value?: string | null): boolean {
  const key = (value ?? '').trim();
  return key === '' || key in CONTAINER_TYPE_LABEL_MAP;
}

// ============================================================================
// Check Template Item
// ============================================================================

export interface CheckTemplateItem {
  id: string;
  compartmentId: string;
  name: string;
  description?: string;
  sortOrder: number;
  checkType: CheckType;
  isRequired: boolean;
  requiredQuantity?: number;
  expectedQuantity?: number;
  criticalMinimumQuantity?: number;
  /** The position's own unit as typed in the builder; ignored when linked. */
  countUnit?: string;
  minLevel?: number;
  levelUnit?: string;
  serialNumber?: string;
  lotNumber?: string;
  imageUrl?: string;
  equipmentId?: string;
  inventoryItemId?: string;
  /** The running on-truck count, including anything used since the last check. */
  quantityOnTruck?: number;
  /**
   * What the crew counts in: the linked catalog item's unit ("Each", "Box"),
   * else the position's own `countUnit`.
   */
  unitOfMeasure?: string;
  /**
   * The lots physically aboard, soonest first.
   *
   * A position can hold three boxes with three dates. A crew checking a drug
   * bag is reading those dates off the boxes, so the form has to show all of
   * them — one date cannot describe what is in the bag.
   */
  lotsAboard?: DeployedLot[];
  /**
   * On a checklist trucks share: some truck has its own date recorded on this
   * line, so the checklist needs none of its own to be published.
   */
  datedPerTruck?: boolean;
  hasExpiration: boolean;
  expirationDate?: string;
  expirationWarningDays: number;
  createdAt?: string;
  updatedAt?: string;
}

/** How much of a template is wired to the inventory catalog. */
export interface LinkCoverage {
  /** Positions that could carry a link — headers and unnamed rows excluded. */
  linkable: number;
  linked: number;
  unlinked: number;
}

export interface InventoryMatchSuggestion {
  id: string;
  name: string;
  /**
   * 1.0 only when the two names normalize identically. Anything less is a
   * judgement call: "Oxygen Mask" scores high against both the adult and the
   * pediatric mask, which is exactly the case a person has to arbitrate.
   */
  score: number;
  confidence: 'exact' | 'strong' | 'weak';
  /** The "also called" name that produced this match, when the item's own name did not. */
  matchedAlias?: string | null;
}

export interface InventoryMatch {
  templateItemId: string;
  itemName: string;
  checkType?: string;
  suggestions: InventoryMatchSuggestion[];
}

export interface InventoryMatchesResult {
  coverage: LinkCoverage;
  matches: InventoryMatch[];
}

export interface InventoryLinkResult {
  linked: number;
  coverage: LinkCoverage;
}

/** One unlinked position on the department-wide link report. */
export interface LinkReportPosition {
  templateItemId: string;
  templateId: string;
  templateName: string;
  /** False for a draft template. */
  templateActive: boolean;
  compartmentName?: string | null;
  checkType?: string | null;
}

/** Every unlinked position sharing one normalized name, across templates. */
export interface LinkReportGroup {
  key: string;
  name: string;
  positionCount: number;
  templateCount: number;
  positions: LinkReportPosition[];
  suggestions: InventoryMatchSuggestion[];
}

export interface LinkReportResult {
  coverage: LinkCoverage;
  templateCount: number;
  groups: LinkReportGroup[];
}

/** A position somebody linked in the builder after the report loaded. */
export interface SkippedLinkPosition {
  templateItemId: string;
  itemName: string;
  templateId: string;
  templateName: string;
  compartmentName?: string | null;
  currentInventoryItemId: string;
  /** Null when the current link points outside the organization. */
  currentInventoryItemName?: string | null;
  chosenInventoryItemId: string;
  chosenInventoryItemName?: string | null;
}

export interface CrossTemplateLinkResult {
  linked: number;
  /** Positions somebody linked in the builder after the report loaded. */
  skipped: number;
  skippedPositions: SkippedLinkPosition[];
}

/** One checklist name the automatic pass linked, and what to. */
export interface AutoLinkedGroup {
  name: string;
  inventoryItemId: string;
  inventoryItemName: string;
  confidence: 'exact' | 'strong';
  /** The "also called" name that produced the match, when it was not the item's own name. */
  matchedAlias?: string | null;
  positionCount: number;
  /** The positions this pass wrote; ones linked by hand meanwhile are left out. */
  positions: LinkReportPosition[];
}

/** What an undo cleared, and how many positions had been re-linked since. */
export interface CrossTemplateUnlinkResult {
  unlinked: number;
  skipped: number;
}

export interface AutoLinkResult extends CrossTemplateLinkResult {
  /** Positions left on the report: ties, weak matches and names with no match. */
  leftForReview: number;
  groups: AutoLinkedGroup[];
}

export interface CheckTemplateItemCreate {
  name: string;
  description?: string | undefined;
  sort_order?: number | undefined;
  check_type?: string | undefined;
  is_required?: boolean | undefined;
  required_quantity?: number | undefined;
  expected_quantity?: number | undefined;
  critical_minimum_quantity?: number | undefined;
  count_unit?: string | undefined;
  min_level?: number | undefined;
  level_unit?: string | undefined;
  serial_number?: string | undefined;
  lot_number?: string | undefined;
  image_url?: string | undefined;
  equipment_id?: string | undefined;
  inventory_item_id?: string | undefined;
  has_expiration?: boolean | undefined;
  expiration_date?: string | undefined;
  expiration_warning_days?: number | undefined;
}

export interface CheckTemplateItemBulkResult {
  items: CheckTemplateItem[];
  createdCount: number;
  replayed: boolean;
}

export interface CheckTemplateItemBulkDeleteResult {
  deletedItemIds: string[];
  replayed: boolean;
}

/**
 * Update payloads distinguish three states, because the backend dumps them
 * with `exclude_unset` and clears on an explicit null: omit the key to leave
 * a field alone, send `null` to clear it, send a value to set it. A nullable
 * field typed without `| null` cannot express the middle case, which is how
 * clearing one came to be silently dropped behind a success toast.
 */
export interface CheckTemplateItemUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  compartment_id?: string | null | undefined;
  sort_order?: number | undefined;
  check_type?: string | undefined;
  is_required?: boolean | undefined;
  required_quantity?: number | null | undefined;
  expected_quantity?: number | null | undefined;
  critical_minimum_quantity?: number | null | undefined;
  count_unit?: string | null | undefined;
  min_level?: number | null | undefined;
  level_unit?: string | null | undefined;
  serial_number?: string | null | undefined;
  lot_number?: string | null | undefined;
  image_url?: string | null | undefined;
  equipment_id?: string | null | undefined;
  inventory_item_id?: string | null | undefined;
  has_expiration?: boolean | undefined;
  expiration_date?: string | null | undefined;
  // NOT NULL: no cleared state, so null is not offered.
  expiration_warning_days?: number | undefined;
}

// ============================================================================
// Check Template Compartment
// ============================================================================

export interface CheckTemplateCompartment {
  id: string;
  templateId: string;
  name: string;
  description?: string;
  sortOrder: number;
  imageUrl?: string;
  isHeader?: boolean;
  containerType?: string;
  /**
   * This container is closed with a numbered tamper seal — a drug bag, a
   * trauma kit. A seal matching the last count is proof nothing inside was
   * touched, so on the check form it clears the contents count in one tap and
   * leaves only what a seal cannot vouch for: expiry dates and readings, which
   * move on their own while the bag sits shut.
   */
  isSealed?: boolean;
  /**
   * A headingless group: its items sit directly on the checklist, in place
   * among the locations. It has no name, cannot be sealed, and holds no
   * locations of its own.
   */
  isInline?: boolean;
  parentCompartmentId?: string;
  items: CheckTemplateItem[];
  createdAt?: string;
  updatedAt?: string;
}

/** A cloned location, with the copies made of the locations inside it. */
export interface ClonedCompartment extends CheckTemplateCompartment {
  nested?: CheckTemplateCompartment[];
}

export interface CheckTemplateCompartmentCreate {
  name: string;
  description?: string | undefined;
  sort_order?: number | undefined;
  image_url?: string | undefined;
  is_header?: boolean | undefined;
  container_type?: string | undefined;
  is_sealed?: boolean | undefined;
  is_inline?: boolean | undefined;
  parent_compartment_id?: string | undefined;
  items?: CheckTemplateItemCreate[] | undefined;
}

export interface CheckTemplateCompartmentUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  sort_order?: number | undefined;
  image_url?: string | null | undefined;
  is_header?: boolean | undefined;
  // NOT NULL: no cleared state, so null is not offered.
  container_type?: string | undefined;
  is_sealed?: boolean | undefined;
  is_inline?: boolean | undefined;
  parent_compartment_id?: string | null | undefined;
}

// ============================================================================
// Equipment Check Template
// ============================================================================

export interface EquipmentCheckTemplate {
  id: string;
  organizationId: string;
  apparatusId?: string;
  apparatusType?: string;
  name: string;
  description?: string;
  checkTiming: 'start_of_shift' | 'end_of_shift';
  templateType: TemplateType;
  assignedPositions?: string[];
  isActive: boolean;
  sortOrder: number;
  contentRevision: number;
  compartments: CheckTemplateCompartment[];
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface EquipmentCheckTemplateCreate {
  name: string;
  description?: string | undefined;
  apparatus_id?: string | undefined;
  apparatus_type?: string | undefined;
  check_timing: string;
  template_type?: string | undefined;
  assigned_positions?: string[] | undefined;
  is_active?: boolean | undefined;
  sort_order?: number | undefined;
  compartments?: CheckTemplateCompartmentCreate[] | undefined;
}

export interface EquipmentCheckTemplateUpdate {
  name?: string | undefined;
  description?: string | null | undefined;
  apparatus_id?: string | null | undefined;
  apparatus_type?: string | null | undefined;
  check_timing?: string | undefined;
  template_type?: string | undefined;
  assigned_positions?: string[] | undefined;
  is_active?: boolean | undefined;
  sort_order?: number | undefined;
  /**
   * With `is_active: false`: this save starts an edit, so the supply views
   * keep the version last published. Without it, the checklist is out of use.
   */
  draft_edit?: boolean | undefined;
}

// ============================================================================
// Shift Equipment Check Submission
// ============================================================================

/**
 * How an item was answered.
 *
 * `not_applicable` is a real answer rather than a fault: a tool legitimately
 * off the truck used to have to be filed as a failure, which the compliance
 * reports then counted as one. It counts as answered wherever completeness is
 * measured, and never toward failures.
 *
 * `out_of_service` also counts as answered, but does count as a failure —
 * the item was looked at and found unusable.
 */
export type CheckItemStatus = 'pass' | 'fail' | 'not_checked' | 'not_applicable' | 'out_of_service';

/** How each answer reads on screen. Never print the raw token. */
export const CHECK_ITEM_STATUS_LABELS: Record<string, string> = {
  pass: 'Pass',
  fail: 'Fail',
  not_checked: 'Not checked',
  not_applicable: 'Not on truck',
  out_of_service: 'Out of service',
};

/**
 * A filed status in the words the crew answered with. Pass and fail are what
 * is stored, so every total keeps working off them, but a Present line was
 * answered Present or Absent. Mirrors `describe_status` in
 * `backend/app/utils/check_types.py`.
 */
export function checkItemStatusLabel(checkType: string | null | undefined, status: string): string {
  if (normalizeCheckType(checkType) === CheckType.PRESENCE) {
    if (status === 'pass') return 'Present';
    if (status === 'fail') return 'Absent';
  }
  return CHECK_ITEM_STATUS_LABELS[status] ?? status;
}

export interface CheckItemResultSubmit {
  template_item_id: string;
  compartment_name: string;
  item_name: string;
  check_type?: string | undefined;
  status: CheckItemStatus;
  quantity_found?: number | undefined;
  required_quantity?: number | undefined;
  critical_minimum_quantity?: number | undefined;
  level_reading?: number | undefined;
  level_unit?: string | undefined;
  serial_number?: string | undefined;
  lot_number?: string | undefined;
  serial_found?: string | undefined;
  lot_found?: string | undefined;
  /**
   * Expiration read off a replacement unit the crew put in, on a Date line not
   * linked to inventory. Written back onto the template line; a past date is
   * refused. Ignored on a linked line, whose dates move only with a lot swap.
   */
  expiration_found?: string | undefined;
  photo_urls?: string[] | undefined;
  is_expired?: boolean | undefined;
  expiration_date?: string | undefined;
  notes?: string | undefined;
}

/**
 * The tamper seal a crew read on one sealed container.
 *
 * Submitted whether or not the seal cleared anything: a broken seal is the
 * more important of the two records, because it is what says the contents were
 * counted by hand and why.
 */
export interface CheckSealSubmit {
  template_compartment_id: string;
  compartment_name: string;
  seal_number?: string | undefined;
  intact: boolean;
  cleared_item_count: number;
  notes?: string | undefined;
}

export interface ShiftEquipmentCheckCreate {
  template_id: string;
  /** The checklist version the crew answered, so an edit made meanwhile does not refuse the check. */
  content_revision?: number | undefined;
  check_timing: string;
  client_submission_id?: string | undefined;
  items: CheckItemResultSubmit[];
  seals?: CheckSealSubmit[] | undefined;
  notes?: string | undefined;
  signature_data?: string | undefined;
}

export interface StandaloneEquipmentCheckCreate {
  template_id: string;
  /** See ShiftEquipmentCheckCreate. */
  content_revision?: number | undefined;
  apparatus_id?: string | undefined;
  check_timing: string;
  items: CheckItemResultSubmit[];
  seals?: CheckSealSubmit[] | undefined;
  notes?: string | undefined;
  signature_data?: string | undefined;
}

// ============================================================================
// Shift Equipment Check Responses
// ============================================================================

export interface ShiftEquipmentCheckItemRecord {
  id: string;
  checkId: string;
  templateItemId?: string;
  compartmentName: string;
  itemName: string;
  checkType?: string;
  status: CheckItemStatus;
  quantityFound?: number;
  /** Min to Pass at check time — or, on results filed before par was
   *  recorded, the single target (min, else par) the line was judged by. */
  requiredQuantity?: number;
  /** Par at check time; absent on results filed before it was recorded. */
  expectedQuantity?: number;
  countUnit?: string;
  criticalMinimumQuantity?: number;
  levelReading?: number;
  levelUnit?: string;
  serialNumber?: string;
  lotNumber?: string;
  serialFound?: string;
  lotFound?: string;
  expirationFound?: string;
  updatedSerial?: boolean;
  photoUrls?: string[];
  isExpired: boolean;
  expirationDate?: string;
  notes?: string;
  createdAt?: string;
}

export interface ShiftEquipmentCheckRecord {
  id: string;
  organizationId: string;
  shiftId?: string;
  templateId?: string;
  /** The checklist version this check was filed against. */
  templateRevision?: number | null;
  apparatusId?: string;
  checkedBy?: string;
  checkedByName?: string;
  checkedAt?: string;
  checkTiming: string;
  checkContext?: 'shift_based' | 'standalone';
  overallStatus: 'pass' | 'fail' | 'incomplete';
  totalItems: number;
  completedItems: number;
  failedItems: number;
  notes?: string;
  items: ShiftEquipmentCheckItemRecord[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ShiftCheckSummary {
  templateId: string;
  templateName: string;
  checkTiming: string;
  assignedPositions?: string[];
  isCompleted: boolean;
  overallStatus?: string;
  checkedByName?: string;
  checkedAt?: string;
  totalItems: number;
  completedItems: number;
  failedItems: number;
}

/** Canonical client-side interpretation of the backend completion contract. */
export function isShiftCheckCompleted(summary: ShiftCheckSummary): boolean {
  return summary.isCompleted && summary.overallStatus !== 'incomplete';
}

/** `/my-checklists` statuses meaning the shift's check has been filed. */
const SUBMITTED_CHECKLIST_STATUSES: ReadonlySet<string> = new Set([
  'pass',
  'passed',
  'fail',
  'failed',
  'out_of_service',
]);

/**
 * Whether a `/my-checklists` row has been filed for its shift. A failed check
 * is filed: the failure is the officer's to follow up, not a check still owed.
 * One rule for every screen, so "Submitted for this shift" on one page is never
 * "1 check waiting" on another.
 */
export function isChecklistSubmitted(status: string): boolean {
  return SUBMITTED_CHECKLIST_STATUSES.has(status);
}

export interface CheckItemHistory {
  checkId: string;
  /** Null for a check done outside a shift. */
  shiftId?: string | null;
  shiftDate?: string;
  status: string;
  /** The line's type when it was answered. Absent on a server before 2026-10-18. */
  checkType?: string;
  quantityFound?: number;
  levelReading?: number;
  serialNumber?: string;
  lotNumber?: string;
  isExpired: boolean;
  notes?: string;
  checkedByName?: string;
  checkedAt?: string;
}

export interface LastCheckItemResult {
  status: string;
  quantity_found?: number;
  level_reading?: number;
  serial_number?: string;
  lot_number?: string;
  expiration_date?: string;
  notes?: string;
}

/**
 * What the previous crew read on one sealed container.
 *
 * The form compares the number in front of the crew against this one: equal
 * means nothing was opened since, which is what the shortcut rests on.
 */
export interface LastSealRecord {
  sealNumber?: string | null;
  intact: boolean;
  checkedAt?: string | null;
}

// ─── Report Types ────────────────────────────────────────────────────────────

export interface ApparatusComplianceRecord {
  apparatusId: string;
  apparatusName: string;
  lastCheckDate?: string;
  lastCheckedBy?: string;
  lastStatus?: string;
  checksCompleted: number;
  /** One per shift per applicable checklist in the range, owed ones only — the fleet board's rule. */
  checksExpected: number;
  /**
   * Of those expected checks, how many were done — counted over the same shift-dated set,
   * unlike checksCompleted (dated by filing). Absent on an older backend.
   */
  checksExpectedCompleted?: number;
  /** Expected checks on a past shift with nothing submitted. Absent on an older backend. */
  checksMissed?: number;
  passCount: number;
  failCount: number;
  hasDeficiency: boolean;
  deficiencySince?: string;
  /** False when no active checklist reaches this apparatus. Absent on an older backend. */
  hasChecklist?: boolean;
}

export interface MemberComplianceReportRecord {
  userId: string;
  userName: string;
  checksCompleted: number;
  passCount: number;
  failCount: number;
}

export interface ComplianceReport {
  totalChecks: number;
  /** Over finished checks; null when the range holds none. */
  passRate: number | null;
  overdueCount: number;
  avgItemsPerCheck: number;
  apparatus: ApparatusComplianceRecord[];
  members: MemberComplianceReportRecord[];
}

export interface FailureLogRecord {
  id: string;
  checkId: string;
  checkedAt?: string;
  apparatusId?: string;
  apparatusName?: string;
  compartmentName: string;
  itemName: string;
  checkType?: string;
  status: string;
  notes?: string;
  quantityFound?: number;
  /** Par as filed, else the single target a pre-par result was judged by. */
  targetQuantity?: number;
  countUnit?: string;
  checkedByName?: string;
}

export interface FailureLogResponse {
  items: FailureLogRecord[];
  total: number;
}

export interface ItemTrendEntry {
  period: string;
  passCount: number;
  failCount: number;
  notCheckedCount: number;
  /** Answered "not on truck" — an answer, unlike notCheckedCount. */
  notApplicableCount?: number;
}

export interface ItemTrendResponse {
  itemName: string;
  trends: ItemTrendEntry[];
  history: CheckItemHistory[];
}

// ─── Supply Officer: Expiring Items + Ready Stock ───────────────────────────

export interface ReadyLot {
  id: string;
  lotNumber?: string;
  expirationDate?: string;
  quantity: number;
  /** Stock that expired on the shelf: listed, but not swappable onto a truck. */
  isExpired?: boolean;
}

export interface SupplyExpiringItem {
  templateItemId: string;
  itemName: string;
  compartmentName?: string;
  templateId?: string;
  templateName?: string;
  apparatusId?: string;
  apparatusName?: string;
  lotNumber?: string;
  expirationDate?: string;
  daysUntilExpiration?: number;
  isExpired: boolean;
  restockNeeded?: boolean;
  restockNote?: string;
  restockReportedAt?: string;
  quantityOnTruck?: number;
  targetQuantity?: number;
  isShort?: boolean;
  inventoryItemId?: string;
  inventoryItemName?: string;
  readyStock: number;
  readyLots: ReadyLot[];
}

export interface SupplyOverview {
  daysAhead: number;
  total: number;
  items: SupplyExpiringItem[];
}

/**
 * A tracked position on an apparatus, with the ready stock behind it.
 *
 * Read outside any check: the standing view a crew opens mid-shift to record
 * what they used and to put fresh stock in a bracket.
 */
/**
 * One lot physically aboard for a checklist position.
 *
 * A four-slot bracket can hold units from three lots with three dates; the
 * position's exposure is the earliest of them, which is why these are listed
 * rather than collapsed into one number and one date.
 */
export interface DeployedLot {
  id: string;
  lotNumber?: string;
  expirationDate?: string;
  quantity: number;
  isExpired: boolean;
}

export interface ItemDeployedLots {
  templateItemId: string;
  itemName: string;
  targetQuantity?: number;
  quantityOnTruck?: number;
  isShort: boolean;
  unitOfMeasure?: string;
  lots: DeployedLot[];
}

export interface ApparatusInventoryItem {
  templateItemId: string;
  itemName: string;
  checkType?: string;
  /** What the position should hold. Absent when it is not a counted position. */
  targetQuantity?: number;
  /** What it holds now — falls back to the target until someone counts. */
  quantityOnTruck?: number;
  isShort: boolean;
  unitOfMeasure?: string;
  deployedLots: DeployedLot[];
  serialNumber?: string;
  lotNumber?: string;
  expirationDate?: string;
  daysUntilExpiration?: number;
  isExpired: boolean;
  restockNeeded: boolean;
  restockNote?: string;
  restockReportedAt?: string;
  restockReportedByName?: string;
  inventoryItemId?: string;
  readyStock: number;
  readyLots: ReadyLot[];
}

export interface ApparatusInventoryCompartment {
  compartmentId: string;
  compartmentName: string;
  items: ApparatusInventoryItem[];
}

export interface ApparatusInventory {
  apparatusId: string;
  apparatusName?: string;
  compartments: ApparatusInventoryCompartment[];
}

/** The restock report currently standing against a checklist item. */
export interface ItemRestockState {
  templateItemId: string;
  restockNeeded: boolean;
  restockNote?: string;
  restockReportedAt?: string;
  quantityOnTruck?: number;
  targetQuantity?: number;
  isShort: boolean;
}

/**
 * A checklist position on an apparatus that an inventory item fills — the
 * supply link read from the item's side rather than the truck's, which is the
 * direction a recall or an expiring lot is worked from.
 */
export interface ItemDeployment {
  templateItemId: string;
  itemName: string;
  compartmentName?: string;
  /** The checklist's nesting, outermost first. */
  compartmentPath?: string[];
  templateId?: string;
  templateName?: string;
  apparatusId?: string;
  apparatusName?: string;
  apparatusType?: string;
  lotNumber?: string;
  serialNumber?: string;
  expirationDate?: string;
  daysUntilExpiration?: number;
  isExpired: boolean;
  /** What the position should hold, and the last count aboard (null: never counted). */
  targetQuantity?: number | null;
  quantityOnTruck?: number | null;
}

/**
 * What became of a unit taken off the apparatus for being expired.
 *
 * Departments differ — destroyed on the spot, handed straight back to the
 * supplying pharmacy, or pulled off the truck for somebody to exchange days
 * later — so the crew reports it rather than the application assuming it.
 */
export const ExpiredStockDisposition = {
  DISCARDED: 'discarded',
  RETURNED_FOR_EXCHANGE: 'returned_for_exchange',
  AWAITING_EXCHANGE: 'awaiting_exchange',
} as const;
export type ExpiredStockDisposition = (typeof ExpiredStockDisposition)[keyof typeof ExpiredStockDisposition];

export interface LotSwapResult {
  templateItemId: string;
  lotNumber?: string;
  expirationDate?: string;
  remainingQuantity: number;
  /** A full restock settles the report; a partial one leaves it standing. */
  restockNeeded?: boolean;
  quantityOnTruck?: number;
  /**
   * The position's lots after the swap. A position holding several lots is
   * exposed by the earliest of them, so this — not the scalar expirationDate,
   * which describes only the incoming unit — is what settles its verdict.
   */
  lotsAboard?: DeployedLot[];
  replacedLotNumber?: string;
  disposition?: ExpiredStockDisposition;
}

// ─── Template Change Log ────────────────────────────────────────────────────

export interface TemplateChangeLogEntry {
  id: string;
  templateId: string;
  userId?: string;
  userName: string;
  action: string;
  entityType: string;
  entityId?: string;
  entityName?: string;
  changes?: Record<string, unknown>;
  createdAt?: string;
}

export interface TemplateChangeLogResponse {
  items: TemplateChangeLogEntry[];
  total: number;
}

// ─── Fleet Readiness & Check Log ────────────────────────────────────────────

/**
 * How one expected check turned out.
 *
 * `missed` and `out_of_service` only exist because the backend reconstructs
 * the *expected* side of the ledger (shift x template) rather than reading
 * submitted checks alone — a check that never happened has no record of its
 * own, and without these two values the page could never show below 100%.
 */
export const CheckOutcome = {
  PASSED: 'passed',
  FAILED: 'failed',
  PARTIAL: 'partial',
  MISSED: 'missed',
  DUE: 'due',
  SCHEDULED: 'scheduled',
  OUT_OF_SERVICE: 'out_of_service',
} as const;
export type CheckOutcome = (typeof CheckOutcome)[keyof typeof CheckOutcome];

export const CHECK_OUTCOME_LABELS: Record<CheckOutcome, string> = {
  passed: 'Passed',
  failed: 'Found a problem',
  partial: 'Started, not finished',
  missed: 'Missed',
  due: 'Due today',
  scheduled: 'Scheduled',
  out_of_service: 'Out of service',
};

export const Readiness = {
  IN_SERVICE: 'in_service',
  ATTENTION: 'attention',
  OUT_OF_SERVICE: 'out_of_service',
  NO_CHECKS: 'no_checks',
} as const;
export type Readiness = (typeof Readiness)[keyof typeof Readiness];

export const READINESS_LABELS: Record<Readiness, string> = {
  in_service: 'In service',
  attention: 'Needs attention',
  out_of_service: 'Out of service',
  // Not "No checks set up": the pill also covers a rig a checklist applies to
  // whose first shift has not come due, which is exactly what an officer sees
  // right after publishing. The row's reason line says which case it is.
  no_checks: 'No checks yet',
};

export interface CheckStripEntry {
  date: string;
  /** Null on a date this apparatus expected no check — idle, not neglected. */
  status?: CheckOutcome | null;
}

export interface FleetApparatusReadiness {
  apparatusId: string;
  unitLabel: string;
  name?: string;
  apparatusType?: string;
  source: string;
  readiness: Readiness;
  /** Always present — the pill never ships without the reason behind it. */
  readinessReason: string;
  statusLabel?: string;
  statusReason?: string;
  lastCheckAt?: string;
  lastCheckBy?: string;
  lastCheckByName?: string;
  lastCheckStatus?: CheckOutcome;
  lastCheckId?: string;
  openCheckId?: string;
  failedItemCount: number;
  outOfServiceItemCount: number;
  expiringItemCount: number;
  restockItemCount: number;
  dueTodayCount: number;
  overdueCount: number;
  expected: number;
  completed: number;
  completionRate?: number | null;
  recent: CheckStripEntry[];
  asOf: string;
}

export interface FleetTotals {
  inService: number;
  attention: number;
  outOfService: number;
  noChecks: number;
  dueToday: number;
  overdue: number;
  openFindings: number;
  expiringItems: number;
}

export interface FleetReadinessResponse {
  generatedAt: string;
  expiringWindowDays: number;
  stripDates: number;
  apparatus: FleetApparatusReadiness[];
  totals: FleetTotals;
}

export interface CheckLogCellCheck {
  checkId?: string;
  templateName: string;
  checkTiming: string;
  status: CheckOutcome;
  findingCount: number;
}

export interface CheckLogCell {
  date: string;
  status?: CheckOutcome | null;
  checks: CheckLogCellCheck[];
}

export interface CheckLogRow {
  apparatusId: string;
  unitLabel: string;
  apparatusType?: string;
  cells: CheckLogCell[];
  expected: number;
  completed: number;
  /** Measured against this apparatus's own occasions, not the columns. */
  completionRate?: number | null;
}

export interface CheckLogEntry {
  /** Null for a check that was expected and never submitted. */
  checkId?: string;
  /** Null for a check run on demand, which only the unresolved list holds. */
  shiftId: string | null;
  shiftDate: string;
  apparatusId: string;
  /** The Apparatus the check was made on; `apparatusId` is the rig its shift is on now. */
  checkedApparatusId?: string | null;
  unitLabel: string;
  templateId: string;
  templateName: string;
  checkTiming: string;
  /** Which revision of the checklist this check was judged against. */
  templateRevision?: number | null;
  status: CheckOutcome;
  checkedAt?: string;
  checkedBy?: string;
  checkedByName?: string;
  totalItems?: number;
  completedItems?: number;
  failedItems?: number;
  findingCount: number;
  findings: string[];
}

/** `POST /equipment-checks/checks/{id}/repair`: the check's open repair. */
export interface CheckRepairResponse {
  maintenanceId: string;
  apparatusId: string;
  /** False when the check already had an open repair, which is returned instead. */
  created: boolean;
}

export interface CheckLogSummary {
  expected: number;
  completed: number;
  completionRate?: number | null;
  missed: number;
  withFindings: number;
  outOfServiceDays: number;
}

export interface CheckLogResponse {
  windowDates: number;
  dates: string[];
  /** `own` when the caller lacks inventory.check_view; the grid is withheld. */
  scope: 'fleet' | 'own';
  rows: CheckLogRow[];
  entries: CheckLogEntry[];
  summary: CheckLogSummary;
}
