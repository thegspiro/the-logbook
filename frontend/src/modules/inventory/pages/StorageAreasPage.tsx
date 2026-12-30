/**
 * Storage Areas Page
 *
 * Manages hierarchical storage locations within rooms. Storage areas belong to
 * rooms (locations) and can nest inside each other (e.g., Room > Rack > Shelf > Box).
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Plus,
  Pencil,
  Trash2,
  ChevronRight,
  ChevronDown,
  Package,
  Loader2,
  RefreshCw,
  MapPin,
  Box,
  Layers,
  Search,
  ExternalLink,
  Nfc,
  Printer,
  ScanLine,
  PackageCheck,
  ClipboardCheck,
  Settings,
  Warehouse,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { facilitiesService, inventoryService, locationsService } from '../../../services/api';
import type { StorageAreaResponse, StorageAreaCreate, Location, InventoryItem } from '../types';
import { STORAGE_TYPES, getStatusStyle, getStatusLabel, getConditionColor } from '../types';
import { getErrorMessage } from '../../../utils/errorHandling';
import { Modal } from '../../../components/Modal';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import toast from 'react-hot-toast';
import { formCoercions } from '../../../utils/formValues';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';
import { NfcTagsCard } from '../components/NfcTagsCard';
import { AuditScheduleField } from '../components/AuditScheduleField';
import { onHandQuantity } from '../utils/onHand';
import { useInventoryNfcEnabled } from '../hooks/useInventoryNfcEnabled';
import { ScanCodeField } from '../components/ScanCodeField';
import { PutAwayPanel } from '../components/PutAwayPanel';
import { ContentsCheckPanel } from '../components/ContentsCheckPanel';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { placeApiError } from '../../../hooks/useFieldErrors';
import { firstRefused, saveExceptRefused } from '../../../utils/saveExceptRefused';
import { LoadErrorAlert } from '../components/LoadErrorAlert';

const inputClass = 'form-input w-full';
const selectClass = 'form-input w-full';
const labelClass = 'form-label';

type AreaField = 'name' | 'label' | 'description' | 'storage_type' | 'sort_order' | 'parent_id' | 'location_id';
const AREA_FIELDS: FieldSpecs<AreaField> = {
  name: { id: 'sa-name', label: 'Name' },
  label: { id: 'sa-label', label: 'Label' },
  description: { id: 'sa-desc', label: 'Description' },
  storage_type: { id: 'sa-type', label: 'Storage Type' },
  sort_order: { id: 'sa-sort', label: 'Sort Order' },
  parent_id: { id: 'sa-parent', label: 'Parent Area' },
  location_id: { id: 'sa-room', label: 'Room' },
};
const AREA_ORDER = Object.keys(AREA_FIELDS) as AreaField[];
// Limits mirror StorageAreaCreate (description is FreeText, capped at 2000).
const AREA_LIMITS = { name: 255, label: 100, description: 2000 } as const;

interface AreaFormData {
  name: string;
  label: string;
  description: string;
  storage_type: string;
  parent_id: string;
  location_id: string;
  sort_order: string;
}
const EMPTY_FORM: AreaFormData = {
  name: '',
  label: '',
  description: '',
  storage_type: 'rack',
  parent_id: '',
  location_id: '',
  sort_order: '0',
};

type TreeNode = StorageAreaResponse & { treeChildren: TreeNode[] };

/** A facility the rooms can be grouped under in the picker. */
interface FacilityOption {
  id: string;
  name: string;
}

/**
 * Which facility a room belongs to.
 *
 * Rooms created through the Facilities module carry `facility_id`. Locations
 * entered by hand never do, so they group under their building name instead —
 * without the fallback those rooms have no facility to filter by and drop out
 * of the picker entirely.
 */
function facilityKeyOf(location: Location): string | null {
  if (location.facility_id) return location.facility_id;
  return location.building ? `building:${location.building}` : null;
}

function getTypeLabel(v: string): string {
  return STORAGE_TYPES.find((t) => t.value === v)?.label ?? v;
}

function buildTree(flat: StorageAreaResponse[]): TreeNode[] {
  const map = new Map<string, TreeNode>();
  for (const a of flat) map.set(a.id, { ...a, treeChildren: [] });
  const roots: TreeNode[] = [];
  for (const n of map.values()) {
    const parent = n.parent_id ? map.get(n.parent_id) : undefined;
    if (parent) parent.treeChildren.push(n);
    else roots.push(n);
  }
  const sort = (ns: TreeNode[]) => {
    ns.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    ns.forEach((n) => sort(n.treeChildren));
  };
  sort(roots);
  return roots;
}

function flattenForDropdown(nodes: TreeNode[], d = 0): { id: string; name: string; depth: number }[] {
  return nodes.flatMap((n) => [{ id: n.id, name: n.name, depth: d }, ...flattenForDropdown(n.treeChildren, d + 1)]);
}

/** The tree with one area, and everything nested in it, left out. */
function withoutBranch(nodes: TreeNode[], id: string | undefined): TreeNode[] {
  return nodes.filter((n) => n.id !== id).map((n) => ({ ...n, treeChildren: withoutBranch(n.treeChildren, id) }));
}

/* ---------- Items panel (shown when item count is clicked) ---------- */
interface ItemsPanelProps {
  areaId: string;
  indent: number;
}
const ITEMS_PER_LOAD = 50;
/** The most the item list returns at once. */
const MAX_ITEMS_SHOWN = 500;

const ItemsPanel: React.FC<ItemsPanelProps> = ({ areaId, indent }) => {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // How many to show. Raised by "Show more"; the request asks for the lot
  // again, so the rows and the total always come from one answer.
  const [wanted, setWanted] = useState(ITEMS_PER_LOAD);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    inventoryService
      .getItems({ storage_area_id: areaId, limit: wanted })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Could not load the items in this area.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [areaId, wanted, attempt]);

  const panelIndent = indent + 24;

  if (loadError) {
    return (
      <div role="alert" className="py-2 text-xs" style={{ paddingLeft: `${panelIndent}px` }}>
        <span className="text-red-700 dark:text-red-400">{loadError}</span>{' '}
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="text-theme-text-primary touch:min-h-11 font-medium underline"
        >
          Try again
        </button>
      </div>
    );
  }

  if (loading && items.length === 0) {
    return (
      <div className="text-theme-text-muted flex items-center gap-2 py-2" style={{ paddingLeft: `${panelIndent}px` }}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span className="text-xs">Loading items…</span>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="text-theme-text-muted py-2 text-xs" style={{ paddingLeft: `${panelIndent}px` }}>
        No items found in this area.
      </div>
    );
  }

  return (
    <div className="border-theme-surface-border ml-4 border-l-2" style={{ marginLeft: `${indent + 12}px` }}>
      {items.map((item) => {
        const statusStyle = getStatusStyle(item.status);
        const condColor = getConditionColor(item.condition);
        return (
          <Link
            key={item.id}
            to={`/inventory/items/${item.id}`}
            className="hover:bg-theme-surface-hover group/item flex items-center gap-2 rounded-r-lg px-3 py-1.5 transition-colors"
          >
            <Package className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
            <span className="text-theme-text-primary min-w-0 flex-1 truncate text-sm">
              {item.name}
              {item.serial_number && (
                <span className="text-theme-text-muted ml-1.5 font-mono text-xs">#{item.serial_number}</span>
              )}
            </span>
            {item.size && <span className="text-theme-text-muted shrink-0 text-xs">{item.size}</span>}
            <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-xs ${statusStyle}`}>
              {getStatusLabel(item.status)}
            </span>
            <span className={`shrink-0 text-xs capitalize ${condColor}`}>{item.condition.replace(/_/g, ' ')}</span>
            {item.tracking_type === 'pool' && (
              <span className="text-theme-text-muted shrink-0 text-xs">qty: {onHandQuantity(item)}</span>
            )}
            <ExternalLink className="text-theme-text-muted h-3 w-3 shrink-0 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within/item:opacity-100 pointer-fine:group-hover/item:opacity-100" />
          </Link>
        );
      })}
      {total > items.length && (
        <div className="text-theme-text-muted flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
          <span>
            Showing {items.length} of {total}
          </span>
          {items.length < MAX_ITEMS_SHOWN ? (
            <button
              type="button"
              disabled={loading}
              onClick={() => setWanted(Math.min(MAX_ITEMS_SHOWN, items.length + 100))}
              className="text-theme-text-primary touch:min-h-11 font-medium underline disabled:opacity-50"
            >
              Show more
            </button>
          ) : (
            <span>Search All Items for the rest.</span>
          )}
        </div>
      )}
    </div>
  );
};

/* ---------- Tree row ---------- */
interface TreeRowProps {
  node: TreeNode;
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onEdit: (a: StorageAreaResponse) => void;
  onDelete: (a: StorageAreaResponse) => void;
  onPrint: (a: StorageAreaResponse) => void;
  itemsVisible: Set<string>;
  onToggleItems: (id: string) => void;
  path: TreeNode[];
  isDesktop: boolean;
  /** Name the whole path on a laptop too: a search result sits outside its parent. */
  showPath?: boolean;
  onNavigate: (node: TreeNode) => void;
  /** The area a scan or `?area=` link brought the member to. */
  focusedId: string | null;
}
/**
 * The flexible middle of a tree row: a button when it navigates, a plain
 * container when it does not. Given the row's full 44px height so the target
 * is the whole name, not the glyph beside it.
 *
 * Module scope, not inside the row: a component declared during render is a
 * new type every render, so React would unmount and remount the name on each
 * one.
 */
// Below 1024px the name takes the whole first line and the count and actions
// wrap under it. Sharing one line with three 44px actions and the count left a
// phone 55px for the name, which drew "Apparatus Bay Tool Rack" as "App…".
// 2rem is the chevron and the gap beside it.
const NAME_CELL = 'min-w-0 flex-1 basis-[calc(100%-2rem)] lg:basis-0';

const NameCell: React.FC<{
  children: React.ReactNode;
  label: string;
  onNavigate?: () => void;
}> = ({ children, label, onNavigate }) =>
  onNavigate ? (
    <button type="button" onClick={onNavigate} className={`min-h-11 text-left ${NAME_CELL}`} aria-label={label}>
      {children}
    </button>
  ) : (
    <div className={NAME_CELL}>{children}</div>
  );

const TreeRow: React.FC<TreeRowProps> = ({
  node,
  depth,
  expanded,
  onToggle,
  onEdit,
  onDelete,
  onPrint,
  itemsVisible,
  onToggleItems,
  path,
  isDesktop,
  showPath = false,
  onNavigate,
  focusedId,
}) => {
  const has = node.treeChildren.length > 0;
  const focused = node.id === focusedId;
  const open = expanded.has(node.id);
  const showItems = itemsVisible.has(node.id);
  const indent = isDesktop ? depth * 16 + 12 : 12;
  const pathLabel = path.map((area) => area.name).join(' › ');
  return (
    <>
      <div
        data-storage-area-row={node.id}
        data-testid="storage-area-row"
        aria-current={focused ? 'true' : undefined}
        className={`hover:bg-theme-surface-hover active:bg-theme-surface-hover group flex w-full flex-wrap items-center gap-2 rounded-lg px-3 py-2.5 transition-colors ${
          isDesktop ? '' : 'border-theme-surface-border border-l-2'
        } ${focused ? 'bg-blue-500/10 ring-2 ring-blue-500' : ''}`}
        style={{ paddingLeft: `${indent}px` }}
      >
        {/* Desktop expands in place, so the chevron is its own control. On a
            phone it drills in, which the whole name now does — so the glyph
            is decoration there rather than a second control with the same
            name, which would leave two "Open <area>" buttons per row. */}
        {isDesktop && has ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            className="text-theme-text-muted flex h-6 w-6 shrink-0 items-center justify-center"
            aria-label={`${open ? 'Collapse' : 'Expand'} ${node.name}`}
            aria-expanded={open}
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        ) : isDesktop ? (
          // Nothing nested, so nothing to toggle: a placeholder keeps the
          // names aligned without an unnamed, disabled button in the tab order.
          <span className="flex h-6 w-6 shrink-0" aria-hidden="true" />
        ) : (
          <span className="text-theme-text-muted flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
            {has ? <ChevronRight className="h-4 w-4" /> : <span className="h-4 w-4" />}
          </span>
        )}
        <Box className="text-theme-text-muted hidden h-4 w-4 shrink-0 md:block" />
        {/* On a phone the tree drills in rather than expanding in place, and
            the 24px chevron was the only way to do it — a fingertip aimed at
            the area's name, which is what looks tappable, did nothing, and a
            near-miss to the right hit the item-count button instead. The name
            is the control here; the chevron stays as the affordance. */}
        <NameCell {...(!isDesktop && has ? { onNavigate: () => onNavigate(node) } : {})} label={`Open ${node.name}`}>
          <span
            className="text-theme-text-primary block truncate text-sm font-medium"
            title={pathLabel}
            aria-label={pathLabel}
            data-testid="storage-area-row-path"
          >
            <span aria-hidden="true">
              {isDesktop ? (
                showPath ? (
                  pathLabel
                ) : (
                  node.name
                )
              ) : (
                <>
                  {path.length > 2 && <>… › </>}
                  {path.slice(-2).map((area, index) => (
                    <React.Fragment key={area.id}>
                      {index > 0 && ' › '}
                      {area.name}
                    </React.Fragment>
                  ))}
                </>
              )}
            </span>
            {node.label && <span className="text-theme-text-muted ml-1.5 font-normal">({node.label})</span>}
          </span>
        </NameCell>
        <span className="hidden shrink-0 rounded-full border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-xs text-blue-900 sm:inline dark:text-blue-300">
          {getTypeLabel(node.storage_type)}
        </span>
        <button
          onClick={() => onToggleItems(node.id)}
          className={`touch:min-h-11 ml-8 w-16 shrink-0 rounded px-1 py-0.5 text-left text-xs transition-colors lg:ml-0 lg:text-right ${
            node.item_count > 0
              ? 'hover:bg-theme-surface-hover cursor-pointer text-blue-900 underline decoration-dotted underline-offset-2 dark:text-blue-300'
              : 'text-theme-text-muted cursor-default'
          } ${showItems ? 'bg-blue-500/10 font-medium' : ''}`}
          disabled={node.item_count === 0}
          aria-label={
            node.item_count > 0
              ? `${showItems ? 'Hide' : 'Show'} ${node.item_count} item${node.item_count !== 1 ? 's' : ''} in ${node.name}`
              : undefined
          }
        >
          {node.item_count} {node.item_count === 1 ? 'item' : 'items'}
        </button>
        {node.barcode && (
          <span className="text-theme-text-muted hidden shrink-0 font-mono text-xs sm:inline">{node.barcode}</span>
        )}
        <div className="flex shrink-0 items-center gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
          <button
            onClick={() => onPrint(node)}
            aria-label={`Print label for ${node.name}`}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded p-2"
          >
            <Printer className="h-4 w-4" />
          </button>
          <button
            onClick={() => onEdit(node)}
            aria-label={`Edit ${node.name}`}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded p-2"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            onClick={() => onDelete(node)}
            aria-label={`Delete ${node.name}`}
            className="text-theme-text-muted touch-target-phone rounded p-2 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {showItems && node.item_count > 0 && <ItemsPanel areaId={node.id} indent={indent} />}
      {isDesktop &&
        has &&
        open &&
        node.treeChildren.map((c) => (
          <TreeRow
            key={c.id}
            node={c}
            depth={depth + 1}
            expanded={expanded}
            onToggle={onToggle}
            onEdit={onEdit}
            onDelete={onDelete}
            onPrint={onPrint}
            itemsVisible={itemsVisible}
            onToggleItems={onToggleItems}
            path={[...path, c]}
            isDesktop={isDesktop}
            onNavigate={onNavigate}
            focusedId={focusedId}
          />
        ))}
    </>
  );
};

/* ---------- Main page ---------- */
const StorageAreasPage: React.FC = () => {
  const navigate = useNavigate();
  const isDesktopTree = useMediaQuery('(min-width: 768px)');
  const { enabled: nfcEnabled } = useInventoryNfcEnabled();
  const [locations, setLocations] = useState<Location[]>([]);
  const [facilityNames, setFacilityNames] = useState<Map<string, string>>(new Map());
  const [storageAreas, setStorageAreas] = useState<StorageAreaResponse[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingAreas, setIsLoadingAreas] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showModal, setShowModal] = useState(false);
  const [editingArea, setEditingArea] = useState<StorageAreaResponse | null>(null);
  const [formData, setFormData] = useState<AreaFormData>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const areaErrors = useFieldErrors(AREA_FIELDS);
  // What the dialog held when it opened (or last saved), so Escape, the X and
  // Cancel ask before throwing typed changes away (forms review F-6).
  const [baseline, setBaseline] = useState<AreaFormData>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<StorageAreaResponse | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [itemsVisible, setItemsVisible] = useState<Set<string>>(new Set());
  const [mobileParentId, setMobileParentId] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [putAwayOpen, setPutAwayOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [scanMiss, setScanMiss] = useState<string | null>(null);

  const toggleItemsPanel = (id: string) => {
    setItemsVisible((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  // Every location is a candidate home for a storage area: filtering the list
  // down to rooms would hide the areas parked on a plain location, which the
  // picker then has no way to reach.
  const rooms = locations;

  // Facilities that actually hold a room. A facility with none can't scope the
  // list to anything, so offering it would only ever empty the page.
  const facilities = useMemo<FacilityOption[]>(() => {
    const byKey = new Map<string, string>();
    for (const loc of locations) {
      const key = facilityKeyOf(loc);
      if (!key || byKey.has(key)) continue;
      const name = (loc.facility_id ? facilityNames.get(loc.facility_id) : undefined) ?? loc.building ?? 'Unnamed';
      byKey.set(key, name);
    }
    return [...byKey.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [locations, facilityNames]);

  const filteredRooms = useMemo(
    () => (selectedFacilityId ? rooms.filter((r) => facilityKeyOf(r) === selectedFacilityId) : rooms),
    [rooms, selectedFacilityId]
  );

  const isShowingSearch = searchQuery.trim().length > 0;

  // Areas in scope. With nothing picked that is everything the organization
  // has — a member landing here sees their storage rather than an empty page
  // asking them to guess which room to open. Descendants come along with a
  // matching area even when they carry no room of their own (the model treats
  // a child's room as inherited from its parent).
  const scopedAreas = useMemo(() => {
    if (!selectedFacilityId && !selectedRoomId) return storageAreas;
    const roomIds = new Set(selectedRoomId ? [selectedRoomId] : filteredRooms.map((r) => r.id));
    const kept = new Set(storageAreas.filter((a) => a.location_id && roomIds.has(a.location_id)).map((a) => a.id));
    let grew = true;
    while (grew) {
      grew = false;
      for (const area of storageAreas) {
        if (!kept.has(area.id) && area.parent_id && kept.has(area.parent_id)) {
          kept.add(area.id);
          grew = true;
        }
      }
    }
    return storageAreas.filter((a) => kept.has(a.id));
  }, [storageAreas, selectedFacilityId, selectedRoomId, filteredRooms]);

  // Search reaches across every room, so it reads from the full set rather
  // than the current scope.
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return storageAreas.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        (a.label ?? '').toLowerCase().includes(q) ||
        (a.barcode ?? '').toLowerCase().includes(q)
    );
  }, [storageAreas, searchQuery]);

  const tree = useMemo(() => buildTree(scopedAreas), [scopedAreas]);
  // "Print labels" covers what the member is looking at: the search results
  // while searching, otherwise the facility/room scope chosen above.
  const areasInView = isShowingSearch ? searchResults : scopedAreas;
  const printLabels = (ids: string[]) => {
    if (ids.length > 0) void navigate(`/inventory/storage-areas/print-labels?ids=${ids.join(',')}`);
  };
  // Results are listed flat: nested under a parent that also matched, one sat
  // out of sight in a collapsed branch while the count above said it was found.
  const searchRows = useMemo<TreeNode[]>(
    () => searchResults.map((area) => ({ ...area, treeChildren: [] })),
    [searchResults]
  );
  const displayTree = isShowingSearch ? searchRows : tree;
  const areaById = useMemo(() => new Map(storageAreas.map((area) => [area.id, area])), [storageAreas]);
  const pathFor = useCallback(
    (node: TreeNode): TreeNode[] => {
      const path: TreeNode[] = [node];
      let parentId = node.parent_id;
      const visited = new Set([node.id]);
      while (parentId && !visited.has(parentId)) {
        const parent = areaById.get(parentId);
        if (!parent) break;
        path.unshift({ ...parent, treeChildren: [] });
        visited.add(parent.id);
        parentId = parent.parent_id;
      }
      return path;
    },
    [areaById]
  );
  const mobileParent = mobileParentId ? areaById.get(mobileParentId) : undefined;
  const mobileNodes = useMemo(() => {
    if (isShowingSearch) return searchRows;
    if (!mobileParentId) return tree;
    const parent = areaById.get(mobileParentId);
    if (!parent) return tree;
    const findChildren = (nodes: TreeNode[]): TreeNode[] | undefined => {
      for (const node of nodes) {
        if (node.id === parent.id) return node.treeChildren;
        const found = findChildren(node.treeChildren);
        if (found) return found;
      }
      return undefined;
    };
    return findChildren(tree) ?? [];
  }, [areaById, isShowingSearch, mobileParentId, searchRows, tree]);

  useEffect(() => {
    if (isDesktopTree || isShowingSearch) setMobileParentId(null);
  }, [isDesktopTree, isShowingSearch]);

  const loadLocations = useCallback(async () => {
    setIsLoading(true);
    try {
      setLocations(await locationsService.getLocations({ is_active: true }));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to load locations'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Facility names for the picker. Best-effort: reading facilities needs the
  // facilities permission, which an inventory manager may not hold — without
  // it the rooms still group correctly, they just label by building name.
  const loadFacilityNames = useCallback(async () => {
    try {
      const facilityList = await facilitiesService.getFacilities({ is_archived: false });
      setFacilityNames(new Map(facilityList.map((f) => [f.id, f.name])));
    } catch {
      /* non-critical — the building-name fallback covers the label */
    }
  }, []);

  // A failed load is said in place of the tree: as an empty tree it read
  // "No storage areas yet" and offered to add the first one.
  const [areasLoadError, setAreasLoadError] = useState<string | null>(null);

  const loadStorageAreas = useCallback(async () => {
    setIsLoadingAreas(true);
    setAreasLoadError(null);
    try {
      // The whole set, filtered in the browser: the tree needs children whose
      // own room is unset, and search spans rooms the picker isn't showing.
      setStorageAreas(await inventoryService.getStorageAreas({ flat: true }));
    } catch (err: unknown) {
      setStorageAreas([]);
      setAreasLoadError(getErrorMessage(err, 'Failed to load storage areas'));
    } finally {
      setIsLoadingAreas(false);
    }
  }, []);

  useEffect(() => {
    void loadLocations();
    void loadFacilityNames();
    void loadStorageAreas();
  }, [loadLocations, loadFacilityNames, loadStorageAreas]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  /**
   * Bring one area into view: clear whatever scope or search would hide it,
   * open every ancestor (or, on a phone, drill into its parent), open its item
   * list and mark it. The URL carries it as `?area=` so the view can be linked
   * to and survives a refresh.
   */
  const focusArea = useCallback(
    (area: StorageAreaResponse) => {
      setSearchQuery('');
      setSelectedFacilityId('');
      setSelectedRoomId('');
      const ancestors: string[] = [];
      const seen = new Set([area.id]);
      let parentId = area.parent_id;
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        ancestors.push(parentId);
        parentId = areaById.get(parentId)?.parent_id;
      }
      setExpanded((prev) => new Set([...prev, ...ancestors]));
      setMobileParentId(area.parent_id ?? null);
      if (area.item_count > 0) setItemsVisible((prev) => new Set(prev).add(area.id));
      setFocusedId(area.id);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('area', area.id);
          return next;
        },
        { replace: true }
      );
    },
    [areaById, setSearchParams]
  );

  // "Station 1 › Rack A › Shelf 2" style label for an area, for the put-away
  // panel's target line; the same parent walk the tree rows use.
  const areaPathLabel = useCallback(
    (area: StorageAreaResponse): string => {
      const names = [area.name];
      const seen = new Set([area.id]);
      let parentId = area.parent_id;
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        const parent = areaById.get(parentId);
        if (!parent) break;
        names.unshift(parent.name);
        parentId = parent.parent_id;
      }
      return names.join(' › ');
    },
    [areaById]
  );

  // A shelf label carries the area's barcode verbatim. Case-insensitive so a
  // scanner configured to emit lower case still finds `SA-000123`.
  const handleScannedCode = (code: string): boolean => {
    const wanted = code.trim().toUpperCase();
    const area = storageAreas.find((a) => (a.barcode ?? '').trim().toUpperCase() === wanted);
    if (!area) {
      setScanMiss(code.trim());
      return false;
    }
    setScanMiss(null);
    setScanOpen(false);
    focusArea(area);
    return true;
  };

  // Honour `?area=` once the areas it could name have loaded — a link from
  // another page, or a refresh after a scan.
  const requestedAreaId = searchParams.get('area');
  const appliedAreaRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedAreaId || appliedAreaRef.current === requestedAreaId) return;
    const area = areaById.get(requestedAreaId);
    if (!area) return;
    appliedAreaRef.current = requestedAreaId;
    focusArea(area);
  }, [requestedAreaId, areaById, focusArea]);

  // Scroll after the tree has re-rendered with the ancestors open. The id is
  // always one read from the loaded areas, never raw URL input, so it is safe
  // inside the attribute selector.
  useEffect(() => {
    if (!focusedId) return;
    const frame = requestAnimationFrame(() => {
      document.querySelector(`[data-storage-area-row="${focusedId}"]`)?.scrollIntoView?.({
        block: 'center',
        behavior: 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedId]);

  const handleFacilityChange = (id: string) => {
    setSelectedFacilityId(id);
    setSelectedRoomId('');
  };

  const openCreateModal = () => {
    setEditingArea(null);
    const seeded = { ...EMPTY_FORM, location_id: selectedRoomId };
    setFormData(seeded);
    setBaseline(seeded);
    areaErrors.clear();
    setShowModal(true);
  };
  const openEditModal = (area: StorageAreaResponse) => {
    setEditingArea(area);
    const seeded: AreaFormData = {
      name: area.name,
      label: area.label ?? '',
      description: area.description ?? '',
      storage_type: area.storage_type,
      parent_id: area.parent_id ?? '',
      location_id: area.location_id ?? '',
      sort_order: String(area.sort_order),
    };
    setFormData(seeded);
    setBaseline(seeded);
    areaErrors.clear();
    setShowModal(true);
  };
  const closeModal = () => {
    setShowModal(false);
    setEditingArea(null);
    setFormData(EMPTY_FORM);
    setBaseline(EMPTY_FORM);
  };
  const requestClose = useDiscardGuard({
    isDirty: showModal && JSON.stringify(formData) !== JSON.stringify(baseline),
    onClose: closeModal,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Checked here rather than by the browser's required bubble, which
    // vanished after a few seconds and named nothing (forms review F-3).
    const problems: FieldErrors<AreaField> = {};
    if (!formData.name.trim()) problems.name = 'Enter a name for the storage area.';
    const sortText = formData.sort_order.trim();
    if (sortText && !Number.isInteger(Number(sortText)))
      problems.sort_order = 'Enter a whole number, or leave it empty.';
    areaErrors.setFormError(null);
    areaErrors.setErrors(problems);
    // A new area is not created until every field is fixed; an edit saves the
    // rest and keeps a refused field's stored value (owner rule, 2026-11-05).
    if (!editingArea && Object.keys(problems).length > 0) {
      areaErrors.focusFirst(problems);
      return;
    }
    setIsSaving(true);
    try {
      // Create and edit want opposite things from a blank box. On create a blank
      // is omitted so `""` never reaches a Pydantic validator; on edit it goes
      // as an explicit null, because the backend dumps update payloads with
      // `exclude_unset` and an omitted key means "leave this alone" — the clear
      // was being lost behind a success toast (CLAUDE.md pitfall #1).
      const { text, pick, num } = formCoercions(Boolean(editingArea));
      const sortNum = parseInt(formData.sort_order, 10);
      const payload: StorageAreaCreate = {
        name: formData.name.trim(),
        label: text(formData.label),
        description: text(formData.description),
        storage_type: formData.storage_type,
        parent_id: pick(formData.parent_id),
        location_id: pick(formData.location_id),
        sort_order: isNaN(sortNum) ? num('') : sortNum,
      };
      if (editingArea) {
        const { refused } = await saveExceptRefused<AreaField, unknown>({
          payload: { ...payload },
          refused: problems,
          send: (body) => inventoryService.updateStorageArea(editingArea.id, body),
          place: (err) => placeApiError(AREA_FIELDS, err),
        });
        const first = firstRefused(AREA_ORDER, refused);
        if (first) {
          // The tree refreshes behind the dialog, which stays open with the
          // refused field flagged; only that field still counts as unsaved.
          void loadStorageAreas();
          areaErrors.setErrors(refused);
          areaErrors.setFormError(
            `Storage area saved, except ${AREA_FIELDS[first].label.toLowerCase()}. Fix it and save again.`
          );
          areaErrors.focusFirst(refused);
          const keep = Object.fromEntries(Object.keys(refused).map((k) => [k, baseline[k as keyof AreaFormData]]));
          setBaseline({ ...formData, ...keep });
          return;
        }
        toast.success('Storage area updated');
      } else {
        // The backend assigns the barcode, so the new row has to come back
        // from the server before it can be shown with one.
        await inventoryService.createStorageArea(payload);
        toast.success('Storage area created');
      }
      closeModal();
      await loadStorageAreas();
    } catch (err: unknown) {
      areaErrors.focusFirst(areaErrors.setFromApiError(err, 'Failed to save storage area'));
    } finally {
      setIsSaving(false);
    }
  };

  // Deleting only deactivates the area: its items keep pointing at it and
  // their location reads "--" everywhere, and nested areas are left under a
  // parent that no longer shows. The dialog already said "move them"; it now
  // waits until that is done.
  //
  // Nested areas are counted from the list rather than read from the target:
  // the row hands over the flat record, whose `children` is never populated,
  // so the dialog's nested-area warning had never once been shown.
  const nestedCount = deleteTarget
    ? storageAreas.filter((area) => area.parent_id === deleteTarget.id && area.is_active).length
    : 0;
  const deleteBlocked = (deleteTarget?.item_count ?? 0) > 0 || nestedCount > 0;

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await inventoryService.deleteStorageArea(deleteTarget.id);
      toast.success(`"${deleteTarget.name}" deleted`);
      setDeleteTarget(null);
      await loadStorageAreas();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete storage area'));
    } finally {
      setIsDeleting(false);
    }
  };

  // From every area, not the filtered tree: a parent outside the filter would
  // show as "None" and be cleared by the save. Without the area's own branch,
  // which the server refuses as its parent.
  const parentOptions = useMemo(
    () => flattenForDropdown(withoutBranch(buildTree(storageAreas), editingArea?.id)),
    [storageAreas, editingArea?.id]
  );
  const set = (patch: Partial<AreaFormData>) => {
    setFormData((p) => ({ ...p, ...patch }));
    for (const key of Object.keys(patch) as AreaField[]) areaErrors.setError(key, null);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <OperationsPageHeader
        adminHeader
        underHub="/inventory/admin"
        icon={Warehouse}
        title="Storage Areas"
        subtitle="Racks, shelves, and bins inside each room. Nest one inside another as needed."
        actions={
          <>
            <Link to="/inventory/admin" className="btn-secondary btn-md flex items-center gap-2">
              <Settings className="h-4 w-4" aria-hidden="true" /> Administration
            </Link>
            <button
              onClick={() => {
                setPutAwayOpen((open) => !open);
                setScanOpen(false);
                setCheckOpen(false);
              }}
              aria-expanded={putAwayOpen}
              className="btn-secondary btn-md flex items-center gap-2"
            >
              <PackageCheck className="h-4 w-4" /> Put away
            </button>
            <button
              onClick={() => {
                setScanOpen((open) => !open);
                setPutAwayOpen(false);
                setCheckOpen(false);
                setScanMiss(null);
              }}
              aria-expanded={scanOpen}
              className="btn-secondary btn-md flex items-center gap-2"
            >
              <ScanLine className="h-4 w-4" /> Scan shelf label
            </button>
            <button
              onClick={() => {
                setCheckOpen((open) => !open);
                setPutAwayOpen(false);
                setScanOpen(false);
              }}
              aria-expanded={checkOpen}
              className="btn-secondary btn-md flex items-center gap-2"
            >
              <ClipboardCheck className="h-4 w-4" /> Check contents
            </button>
            <button
              onClick={() => printLabels(areasInView.map((area) => area.id))}
              disabled={areasInView.length === 0}
              className="btn-secondary btn-md flex items-center gap-2"
            >
              <Printer className="h-4 w-4" />
              {areasInView.length > 0
                ? `Print ${areasInView.length} ${areasInView.length === 1 ? 'label' : 'labels'}`
                : 'Print labels'}
            </button>
            {nfcEnabled && (
              <Link to="/inventory/put-away" className="btn-secondary btn-md flex items-center gap-2">
                <Nfc className="h-4 w-4" aria-hidden="true" /> Put Away by NFC
              </Link>
            )}
            <button onClick={openCreateModal} className="btn-primary btn-md flex items-center gap-2">
              <Plus className="h-4 w-4" /> Add Storage Area
            </button>
          </>
        }
      />

      {putAwayOpen && (
        <PutAwayPanel
          areas={storageAreas}
          initialArea={focusedId ? (areaById.get(focusedId) ?? null) : null}
          pathOf={areaPathLabel}
          onFiled={(area) => {
            void loadStorageAreas();
            focusArea(area);
          }}
          onClose={() => setPutAwayOpen(false)}
        />
      )}

      {checkOpen && (
        <ContentsCheckPanel
          areas={storageAreas}
          initialArea={focusedId ? (areaById.get(focusedId) ?? null) : null}
          pathOf={areaPathLabel}
          onFiled={() => void loadStorageAreas()}
          onClose={() => setCheckOpen(false)}
        />
      )}

      {scanOpen && (
        <div className="card-secondary space-y-2 p-3">
          <ScanCodeField
            viewportId="storage-area-scanner-viewport"
            label="Scan or type a shelf label's barcode"
            onCode={handleScannedCode}
          />
          {scanMiss && (
            <p role="status" className="text-sm text-red-700 dark:text-red-400">
              No storage area has the barcode {scanMiss}.
            </p>
          )}
        </div>
      )}

      {/* Search */}
      <div className="relative">
        <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search storage areas by name across all rooms..."
          placeholder="Search storage areas by name across all rooms..."
          className={inputClass + ' pl-9'}
        />
      </div>

      {/* Facility / Room picker */}
      {!isShowingSearch && (
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="facility-select" className={labelClass}>
              <MapPin className="mr-1 inline h-3.5 w-3.5" />
              Facility
            </label>
            <select
              id="facility-select"
              value={selectedFacilityId}
              onChange={(e) => handleFacilityChange(e.target.value)}
              className={selectClass}
              disabled={isLoading}
            >
              <option value="">All Facilities</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <label htmlFor="room-select" className={labelClass}>
              <Layers className="mr-1 inline h-3.5 w-3.5" />
              Room
            </label>
            <select
              id="room-select"
              value={selectedRoomId}
              onChange={(e) => setSelectedRoomId(e.target.value)}
              className={selectClass}
              disabled={isLoading || filteredRooms.length === 0}
            >
              <option value="">All Rooms</option>
              {filteredRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.room_number ? ` — Room ${r.room_number}` : ''}
                  {r.floor ? ` (Floor ${r.floor})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button
              onClick={() => void loadStorageAreas()}
              aria-label="Refresh storage areas"
              className="border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded-lg border p-2.5 transition-colors"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      {isLoading || isLoadingAreas ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      ) : areasLoadError ? (
        <LoadErrorAlert message={areasLoadError} onRetry={() => void loadStorageAreas()} />
      ) : displayTree.length === 0 ? (
        <div className="card-secondary px-4 py-16 text-center">
          {isShowingSearch ? (
            <Box className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          ) : (
            <Package className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          )}
          <p className="text-theme-text-muted mb-4">
            {isShowingSearch
              ? 'No storage areas match your search.'
              : storageAreas.length === 0
                ? 'No storage areas yet.'
                : 'No storage areas in this part of the department yet.'}
          </p>
          {!isShowingSearch && (
            <button onClick={openCreateModal} className="btn-info btn-md inline-flex items-center gap-2">
              <Plus className="h-4 w-4" /> Add Storage Area
            </button>
          )}
        </div>
      ) : (
        <div className="card-secondary p-2" data-testid="storage-area-tree">
          {isShowingSearch && (
            <p className="text-theme-text-muted border-theme-surface-border mb-1 border-b px-3 py-2 text-xs">
              {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} found
            </p>
          )}
          {!isDesktopTree && mobileParent && !isShowingSearch && (
            <button
              type="button"
              className="text-theme-text-secondary hover:text-theme-text-primary mb-1 flex min-h-11 w-full items-center gap-1 px-3 text-sm"
              onClick={() => setMobileParentId(mobileParent.parent_id ?? null)}
              aria-label={`Back from ${mobileParent.name}`}
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="truncate">
                {pathFor({ ...mobileParent, treeChildren: [] })
                  .map((area) => area.name)
                  .join(' › ')}
              </span>
            </button>
          )}
          {(isDesktopTree ? displayTree : mobileNodes).map((n) => (
            <TreeRow
              key={n.id}
              node={n}
              depth={0}
              expanded={expanded}
              onToggle={toggleExpand}
              onEdit={openEditModal}
              onDelete={setDeleteTarget}
              onPrint={(area) => printLabels([area.id])}
              itemsVisible={itemsVisible}
              onToggleItems={toggleItemsPanel}
              path={pathFor(n)}
              isDesktop={isDesktopTree}
              showPath={isShowingSearch}
              focusedId={focusedId}
              onNavigate={(node) => {
                if (node.treeChildren.length > 0) setMobileParentId(node.id);
              }}
            />
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={requestClose}
        title={editingArea ? 'Edit Storage Area' : 'Add Storage Area'}
        footer={
          <>
            <button
              type="submit"
              form="sa-form"
              disabled={isSaving}
              className="btn-info btn-md inline-flex items-center gap-2 disabled:opacity-50"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editingArea ? 'Update' : 'Create'}
            </button>
            <button
              type="button"
              onClick={requestClose}
              className="text-theme-text-secondary hover:text-theme-text-primary mr-2 inline-flex items-center px-4 py-2 text-sm font-medium sm:mr-3"
            >
              Cancel
            </button>
          </>
        }
        size="md"
      >
        <form id="sa-form" onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
          {areaErrors.formError && (
            <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
              {areaErrors.formError}
            </p>
          )}
          <FormField
            id={AREA_FIELDS.name.id}
            label="Name"
            required
            error={areaErrors.errors.name}
            labelClassName={labelClass}
            maxLength={AREA_LIMITS.name}
            count={formData.name.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                value={formData.name}
                onChange={(e) => set({ name: e.target.value })}
                className={inputClass}
                placeholder="e.g. Rack A-1"
              />
            )}
          </FormField>
          <FormField
            id={AREA_FIELDS.label.id}
            label="Label"
            error={areaErrors.errors.label}
            labelClassName={labelClass}
            maxLength={AREA_LIMITS.label}
            count={formData.label.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                value={formData.label}
                onChange={(e) => set({ label: e.target.value })}
                className={inputClass}
                placeholder="Optional display label"
              />
            )}
          </FormField>
          <FormField
            id={AREA_FIELDS.description.id}
            label="Description"
            error={areaErrors.errors.description}
            labelClassName={labelClass}
            maxLength={AREA_LIMITS.description}
            count={formData.description.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={2}
                value={formData.description}
                onChange={(e) => set({ description: e.target.value })}
                className={inputClass}
                placeholder="Optional description"
              />
            )}
          </FormField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField
              id={AREA_FIELDS.storage_type.id}
              label="Storage Type"
              error={areaErrors.errors.storage_type}
              labelClassName={labelClass}
            >
              {(field) => (
                <select
                  {...field}
                  value={formData.storage_type}
                  onChange={(e) => set({ storage_type: e.target.value })}
                  className={selectClass}
                >
                  {STORAGE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            <FormField
              id={AREA_FIELDS.sort_order.id}
              label="Sort Order"
              error={areaErrors.errors.sort_order}
              labelClassName={labelClass}
            >
              {(field) => (
                <input
                  inputMode="decimal"
                  {...field}
                  type="number"
                  min="0"
                  value={formData.sort_order}
                  onChange={(e) => set({ sort_order: e.target.value })}
                  className={inputClass}
                />
              )}
            </FormField>
          </div>
          <FormField
            id={AREA_FIELDS.parent_id.id}
            label="Parent Area"
            error={areaErrors.errors.parent_id}
            labelClassName={labelClass}
          >
            {(field) => (
              <select
                {...field}
                value={formData.parent_id}
                onChange={(e) => set({ parent_id: e.target.value })}
                className={selectClass}
              >
                <option value="">None (top level)</option>
                {parentOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {'  '.repeat(o.depth)}
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField
            id={AREA_FIELDS.location_id.id}
            label="Room"
            error={areaErrors.errors.location_id}
            labelClassName={labelClass}
          >
            {(field) => (
              <select
                {...field}
                value={formData.location_id}
                onChange={(e) => set({ location_id: e.target.value })}
                className={selectClass}
              >
                <option value="">No room assigned</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.room_number ? ` — Room ${r.room_number}` : ''}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <div>
            <label htmlFor="sa-barcode" className={labelClass}>
              Barcode
            </label>
            <input
              id="sa-barcode"
              type="text"
              readOnly
              value={editingArea?.barcode ?? ''}
              className={inputClass + ' font-mono'}
              placeholder="Assigned automatically"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Every storage area gets a barcode automatically so it can be scanned.
            </p>
          </div>
        </form>
        {/* Outside the form: the card has a form of its own, and forms do not
            nest. Only for an existing area — a tag needs an id to link to. */}
        {editingArea && nfcEnabled && (
          <div className="mt-4">
            <NfcTagsCard targetKind="storage_area" targetId={editingArea.id} targetName={editingArea.name} />
            {editingArea.is_active && (
              <div className="mt-4">
                <AuditScheduleField storageAreaId={editingArea.id} />
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Delete confirmation */}
      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Storage Area"
        footer={
          <>
            <button
              type="button"
              onClick={() => void confirmDelete()}
              disabled={isDeleting || deleteBlocked}
              className="btn-primary btn-md inline-flex items-center gap-2 disabled:opacity-50"
            >
              {isDeleting && <Loader2 className="h-4 w-4 animate-spin" />}Delete
            </button>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="text-theme-text-secondary hover:text-theme-text-primary mr-2 inline-flex items-center px-4 py-2 text-sm font-medium sm:mr-3"
            >
              Cancel
            </button>
          </>
        }
        size="sm"
      >
        <p className="text-theme-text-secondary text-sm">
          Delete <strong className="text-theme-text-primary">{deleteTarget?.name ?? ''}</strong>?
          {(deleteTarget?.item_count ?? 0) > 0 && (
            <span className="mt-2 block text-red-700 dark:text-red-400">
              This area holds {deleteTarget?.item_count ?? 0} item{(deleteTarget?.item_count ?? 0) !== 1 ? 's' : ''}.
              Move them to another storage area first.
            </span>
          )}
          {nestedCount > 0 && (
            <span className="mt-2 block text-red-700 dark:text-red-400">
              It has areas nested inside it. Move or delete those first.
            </span>
          )}
        </p>
      </Modal>
    </div>
  );
};

export default StorageAreasPage;
