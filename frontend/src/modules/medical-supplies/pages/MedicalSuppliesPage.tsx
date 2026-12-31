/**
 * Medical Supplies Page
 *
 * The EMS side of the department's stock, on its own page so it can be run by
 * its own officer. Gear and uniforms live at /inventory and never appear here.
 *
 * The page opens on what expires rather than on a full item list: dated stock
 * is the thing that goes wrong quietly, and an officer checking in wants to
 * know what is about to lapse before they want an inventory count.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Archive,
  ArrowUpDown,
  CalendarClock,
  ClipboardList,
  Layers,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Stethoscope,
  Tag,
  Package,
  TrendingDown,
  Truck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { medicalSuppliesService } from '../../../services/medicalSuppliesService';
import type { MedicalSupplySummary } from '../../../services/medicalSuppliesService';
import type { InventoryCategory, InventoryItem } from '../../../services/eventServices';
import { useAuthStore } from '../../../stores/authStore';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { formatDate, formatNumber } from '../../../utils/dateFormatting';
import { getErrorMessage, isModuleDisabledError } from '../../../utils/errorHandling';
import { useRegisterPullToRefresh } from '../../../hooks/useRegisterPullToRefresh';
import { EmptyState } from '../../../components/ux/EmptyState';
import { CardSortControl } from '../../../components/ux/CardSortControl';
import { SortableHeader } from '../../../components/ux/SortableHeader';
import type { SortDirection } from '../../../components/ux/SortableHeader';
import { SkeletonCard } from '../../../components/ux/Skeleton';
import { MedicalItemFormModal } from '../components/MedicalItemFormModal';
import { ReceiveDeliveryModal } from '../components/ReceiveDeliveryModal';
import { MedicalItemLotsModal } from '../components/MedicalItemLotsModal';
import { MedicalImportExportModal } from '../components/MedicalImportExportModal';
import { LotRecallSearch } from '../components/LotRecallSearch';
import { LotRecallsPanel } from '../components/LotRecallsPanel';
import { StockRowsTable } from '../components/StockRowsTable';
import { EXPIRY_WINDOW_DAYS, EXPIRY_WINDOW_OPTIONS, expiryLabel, expiryTone, storageNote, supplyLabel } from '../types';
import type { MedicalExpiringStockRow, MedicalStorageOptions } from '../types';
import { onHandQuantity } from '../../inventory/utils/onHand';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';

type Tab = 'expiring' | 'stock' | 'low' | 'uncounted';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'expiring', label: 'Expiring stock' },
  { id: 'stock', label: 'All supplies' },
  { id: 'low', label: 'Low stock' },
  { id: 'uncounted', label: 'Not yet counted' },
];

/**
 * The tab a `?tab=` value names, so a link can open the page on it -- the
 * low-stock alert email lands the purchaser directly on the reorder list. An
 * unknown value falls back to the default tab rather than an empty panel.
 */
function tabFromParam(value: string | null): Tab {
  return TABS.find((candidate) => candidate.id === value)?.id ?? 'expiring';
}
const TAB_PANEL_ID = 'medical-supplies-panel';
const PAGE_SIZE = 200;

/**
 * Colour for a supply's next expiry. Beyond the expiring window a date is just
 * a date; colour is kept for the ones that need action.
 */
function nextExpiryTone(item: InventoryItem, windowDays: number): string {
  const days = item.days_until_next_expiration;
  if (!item.next_expiration_date || days == null) return 'text-theme-text-muted';
  if (days > windowDays) return 'text-theme-text-secondary';
  return expiryTone(days);
}

/**
 * The list request's storage filter, from the select's "room:<id>" or
 * "area:<id>" value. The server widens either one: a room includes every area
 * inside it, an area every area nested under it.
 */
function storageParams(filter: string): { location_id?: string; storage_area_id?: string } {
  const [kind, id] = filter.split(':');
  if (!id) return {};
  if (kind === 'room') return { location_id: id };
  if (kind === 'area') return { storage_area_id: id };
  return {};
}

/** Apparatus places shown on a row before the rest collapse into "+N more". */
const PLACES_SHOWN = 2;

/**
 * Where a supply is kept: its storage path, a note that adds to it, and each
 * apparatus position carrying it, named as the checklist names it ("Medic 1 ›
 * Main Compartment › Jump Bag"). Past the first few, the rest open the
 * supply's dialog, which lists them all with what is aboard.
 */
interface SupplyWhereProps {
  item: InventoryItem;
  onOpen: () => void;
  /**
   * List only the truck positions nobody has counted, each linked to its
   * apparatus's inventory when `linkToApparatus` -- the Not yet counted view,
   * where those are the places to go.
   */
  uncountedOnly?: boolean;
  linkToApparatus?: boolean;
}

const SupplyWhere: React.FC<SupplyWhereProps> = ({ item, onOpen, uncountedOnly = false, linkToApparatus = false }) => {
  if (uncountedOnly) return <UncountedPlaces item={item} linkToApparatus={linkToApparatus} />;
  // A supply kept on the apparatus only has no shelf, so a room or note left
  // over from before it was marked would point somewhere it is not.
  const shelved = !item.apparatus_only;
  const note = shelved ? storageNote(item) : null;
  const places = item.apparatus_places ?? [];
  const hidden = places.length - PLACES_SHOWN;
  return (
    <div className="space-y-1">
      {shelved && item.storage_path ? (
        <div className="text-theme-text-primary">{item.storage_path}</div>
      ) : (
        !note && places.length === 0 && <div>—</div>
      )}
      {note && <div className="text-xs">{note}</div>}
      {places.length > 0 && (
        <ul className="space-y-0.5 text-xs" aria-label={`Apparatus carrying ${supplyLabel(item)}`}>
          {places.slice(0, PLACES_SHOWN).map((place) => (
            <li key={place} className="text-theme-text-secondary flex items-start gap-1">
              <Truck className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{place}</span>
            </li>
          ))}
          {hidden > 0 && (
            <li>
              <button
                type="button"
                onClick={onOpen}
                className="touch-target-phone font-medium underline"
                aria-label={`${hidden} more apparatus places for ${supplyLabel(item)}`}
              >
                +{hidden} more
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
};

/**
 * The positions behind a supply's "uncounted" figure. Each links to the
 * inventory of the vehicle it is on, where the count is entered; one on a
 * shared checklist no vehicle uses yet has nothing to open, so it is named
 * without a link.
 */
const UncountedPlaces: React.FC<{ item: InventoryItem; linkToApparatus: boolean }> = ({ item, linkToApparatus }) => {
  const places = item.apparatus_uncounted_places ?? [];
  if (places.length === 0) return <div>—</div>;
  return (
    <ul className="space-y-1 text-xs" aria-label={`Uncounted positions for ${supplyLabel(item)}`}>
      {places.map((place) => (
        <li key={`${place.template_item_id}:${place.apparatus_id ?? ''}`} className="text-theme-text-secondary">
          <span className="flex items-start gap-1">
            <Truck className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{place.where}</span>
          </span>
          {linkToApparatus && place.apparatus_id && (
            <Link
              to={`/inventory/checklists/apparatus-inventory?apparatus=${encodeURIComponent(place.apparatus_id)}`}
              className="touch-target-phone block font-medium underline"
              aria-label={`Count ${supplyLabel(item)} at ${place.where}`}
            >
              Count it
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
};

/**
 * Identity of an item query: what the rendered rows are an answer to.
 *
 * NUL separator, because a plain space would let search "a b" with no category
 * collide with search "a" under category "b".
 */
function itemQueryKey(searchTerm: string, category: string, sort: string, pageIndex: number): string {
  return `${searchTerm}\u0000${category}\u0000${sort}\u0000${pageIndex}`;
}

/** The columns the supplies table sorts by, as the API names them. */
type SortField = 'name' | 'category' | 'on_hand' | 'reorder_point' | 'next_expiry';

type Section = 'summary' | 'items' | 'categories' | 'expiring';

const ALL_SECTIONS: Section[] = ['summary', 'items', 'categories', 'expiring'];

const SECTION_LABELS: Record<Section, string> = {
  summary: 'overview',
  items: 'supply table',
  categories: 'category list',
  expiring: 'expiring stock',
};

interface SectionErrorProps {
  section: Section;
  message: string;
  isStale: boolean;
  onRetry: () => void;
}

const SectionError: React.FC<SectionErrorProps> = ({ section, message, isStale, onRetry }) => (
  <div className="alert-danger mb-4 flex flex-wrap items-center justify-between gap-3" role="alert">
    <div>
      <p className="font-medium">Could not load the {SECTION_LABELS[section]}.</p>
      <p className="text-sm">{message}</p>
      {isStale && <p className="mt-1 text-xs font-semibold uppercase">Showing previously loaded data</p>}
    </div>
    <button
      type="button"
      onClick={onRetry}
      // Two of these render together when categories and items both fail, and
      // a screen reader reads only the button's own name -- the heading beside
      // it is not part of it. Same reason the Dashboard's SectionError takes a
      // source.
      aria-label={`Retry ${SECTION_LABELS[section]}`}
      className="mobile-touch-target rounded-md border border-current px-3 py-2 text-sm font-medium"
    >
      Retry
    </button>
  </div>
);

interface StatTileProps {
  icon: React.ReactNode;
  label: string;
  value: number;
  tone: string;
  /** What the tile shows when pressed: the list behind its number. */
  onSelect: () => void;
  /** Spoken name, since the number and its caption read as two fragments. */
  actionLabel: string;
  /** A second line under the caption, e.g. how the figure splits shelf / trucks. */
  detail?: string | undefined;
}

// Buttons, not cards: a tile with a count on it reads as a way into the
// things it counts, and one that ignored the tap left the officer scrolling
// a full list to find the two low items it had just announced.
const StatTile: React.FC<StatTileProps> = ({ icon, label, value, tone, onSelect, actionLabel, detail }) => (
  <button
    type="button"
    onClick={onSelect}
    aria-label={actionLabel}
    className="card hover:bg-theme-surface-secondary flex items-center gap-3 p-4 text-left transition-colors"
  >
    <div className={`rounded-md p-2 ${tone}`}>{icon}</div>
    <div className="min-w-0">
      <p className="text-theme-text-primary text-xl font-semibold tabular-nums">{formatNumber(value)}</p>
      <p className="text-theme-text-muted truncate text-xs">{label}</p>
      {detail && <p className="text-theme-text-secondary truncate text-xs">{detail}</p>}
    </div>
  </button>
);

/** "3 shelf · 2 on trucks", or nothing when the trucks hold none of it. */
function splitDetail(shelf: number, aboard: number): string | undefined {
  if (aboard <= 0) return undefined;
  return `${formatNumber(shelf)} shelf · ${formatNumber(aboard)} on trucks`;
}

const MedicalSuppliesPage: React.FC = () => {
  const { checkPermission } = useAuthStore();
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const { confirm } = useConfirm();
  const { isModuleOn } = useEnabledModules();
  const [moduleDisabled, setModuleDisabled] = useState(false);
  const medicalOn = isModuleOn('medical_supplies') && !moduleDisabled;
  const inventoryOn = isModuleOn('inventory');
  // Either grant works: a department running one supply line holds the broad
  // one, a department that split the job holds the medical one.
  const canManage = checkPermission('inventory.manage_medical') || checkPermission('inventory.manage');
  // A shared station imports nothing from a file and retires supplies one at a
  // time (station_areas.py), so there is nothing to select them for.
  const canChangeMany = canManage && !atStation;
  // The cross-reference below points into the gear catalogue, which is
  // manager-only — a medical-only supply officer would be sent to Access
  // Denied by a sentence that was only ever an aside.
  const canManageGear = inventoryOn && checkPermission('inventory.manage');
  // Swapping and restocking truck stock already live in Inventory: the
  // per-apparatus inventory (swap) and the supply worklist (restock). Links
  // to them are offered only to a viewer those routes admit, with the same
  // grants their ProtectedRoutes ask for, so none of them leads to Access
  // Denied.
  const canOpenApparatusInventory =
    inventoryOn &&
    (checkPermission('inventory.check_submit') ||
      checkPermission('inventory.check_view') ||
      checkPermission('inventory.view'));
  const canOpenSupplyWorklist =
    inventoryOn && (checkPermission('inventory.check_view') || checkPermission('inventory.manage'));
  const tz = useTimezone();

  // Read once, not mirrored back into the URL: the link only has to open the
  // right view, and writing every tab change to the address bar would leave a
  // stale `?tab=` behind for the next visit's initial state.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => tabFromParam(searchParams.get('tab')));
  // The Low stock tab is the supply table with the server's low-stock filter
  // on, so it shares the search, category and location controls below.
  const lowStockOnly = tab === 'low';
  // Likewise, with the server's filter for supplies on a truck position
  // nobody has counted -- whose truck figure is therefore only the target.
  const uncountedOnly = tab === 'uncounted';
  const showsSupplyTable = tab !== 'expiring';
  // How far ahead the Expiring tab and its tiles look. Not mirrored into the
  // URL, for the reason `tab` is not.
  const [expiryWindow, setExpiryWindow] = useState(EXPIRY_WINDOW_DAYS);
  const [summary, setSummary] = useState<MedicalSupplySummary | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [expiring, setExpiring] = useState<MedicalExpiringStockRow[]>([]);
  const [loading, setLoading] = useState<Record<Section, boolean>>({
    summary: true,
    items: true,
    categories: true,
    expiring: true,
  });
  const [errors, setErrors] = useState<Partial<Record<Section, string>>>({});
  // Whether a section has ever completed a load. Distinct from "has rows": a
  // section that loaded and came back empty is loaded, and one that has only
  // ever failed is not -- so an empty state is an answer rather than a guess.
  const [loaded, setLoaded] = useState<Record<Section, boolean>>({
    summary: false,
    items: false,
    categories: false,
    expiring: false,
  });
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(0);
  // Sorted on the server, not in the browser: the list is paged, and sorting
  // one page would only reorder whichever rows happened to be fetched.
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);
  // "room:<id>" or "area:<id>"; empty for everywhere.
  const [storageFilter, setStorageFilter] = useState('');
  const storageQuery = useMemo(() => storageParams(storageFilter), [storageFilter]);
  const [storageOptions, setStorageOptions] = useState<MedicalStorageOptions | null>(null);
  // Part of the query key, so turning a filter on or off is a new query:
  // it resets the page and the selection like any other filter.
  const sortKey = `${sortField && sortDirection ? `${sortField}:${sortDirection}` : ''}${lowStockOnly ? '\u0000low' : ''}${uncountedOnly ? '\u0000uncounted' : ''}${storageFilter ? `\u0000${storageFilter}` : ''}`;
  const [lotsItem, setLotsItem] = useState<InventoryItem | null>(null);
  // Ids, not rows: a refreshed page hands back new objects for the same items.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isBulkRetiring, setIsBulkRetiring] = useState(false);
  const [itemPage, setItemPage] = useState({ total: 0, skip: 0, limit: PAGE_SIZE });
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [showImportExport, setShowImportExport] = useState(false);

  // Which query the rows in `items` actually answer. Rendering the empty state
  // off `items.length` alone reports "no medical supplies" whenever the list
  // has not caught up with the controls -- before the first response, and in
  // the window after a filter or page changes -- which reads as an empty
  // catalogue rather than as a pending request. null until the first response.
  const [itemsFilterKey, setItemsFilterKey] = useState<string | null>(null);

  // Which query the standing item error belongs to. A failure answers one
  // query; left unkeyed it reads as the next filter's failure, and its Retry
  // re-runs the query the user has already moved on from.
  const [itemsErrorKey, setItemsErrorKey] = useState<string | null>(null);

  // Monotonic request ids, one per section. Clicking Next and then editing the
  // filter starts two item loads; without this both commit, and if the older
  // one lands last the table shows rows that do not match the visible filter
  // while `page` and `itemPage.skip` disagree -- a state the Previous button
  // cannot recover from, because decrementing page 0 is a no-op.
  const sectionRequestIds = useRef<Record<Section, number>>({
    summary: 0,
    items: 0,
    categories: 0,
    expiring: 0,
  });
  const itemsAbortController = useRef<AbortController | null>(null);

  const filterKey = itemQueryKey(debouncedSearch, categoryFilter, sortKey, page);

  /**
   * Shown while the numbers still describe something real: the rows on screen,
   * or the request that is replacing them. A query that settles without
   * producing rows for itself has failed, and `itemPage` still holds the
   * previous response -- so the range would sit above an empty table, under
   * the error explaining why it is empty.
   *
   * Deliberately still shown during an ordinary page change: hiding the pager
   * on the click that uses it is worse than leaving it in place, disabled.
   */
  /**
   * Whether the range and total describe the rows on screen. A query that
   * settled without producing rows for itself has failed, and `itemPage` still
   * holds the previous response -- so the range would sit above an empty
   * table, under the error explaining why it is empty.
   */
  const pagerAnswersScreen = itemsFilterKey === filterKey;

  /**
   * Whether paging is meaningful at all: some page of some query has loaded,
   * so there is a place to go back to.
   *
   * Deliberately weaker than `pagerAnswersScreen`. Hiding the whole pager
   * whenever the numbers went stale also removed the only control that could
   * recover: a rejected Next leaves `page` at 1 with `itemPage` still
   * describing page 0, and with no Previous on screen there is nothing that
   * returns the officer to a page that loads.
   */
  const pagerNavigable = itemsFilterKey !== null;

  /**
   * Whether the on-screen controls have actually been asked yet.
   *
   * During the search debounce no request has started, so nothing is loading
   * and Next would otherwise stay live. One click there advances the page, and
   * the typed search is then requested at skip 200 -- past its own first page,
   * for a range like "Showing 201-5 of 5".
   */
  const filtersSettled = search === debouncedSearch;

  const loadSections = useCallback(
    async (sections: Section[], { bypassCache = false }: { bypassCache?: boolean } = {}) => {
      if (!medicalOn) return;
      const requestedFilterKey = itemQueryKey(debouncedSearch, categoryFilter, sortKey, page);
      setLoading((current) => ({ ...current, ...Object.fromEntries(sections.map((section) => [section, true])) }));

      let controller: AbortController | undefined;
      if (sections.includes('items')) {
        itemsAbortController.current?.abort();
        controller = new AbortController();
        itemsAbortController.current = controller;
      }

      // undefined rather than {} when there is nothing to say: a caller that
      // passes no options should reach the service the same way it always did.
      const base = bypassCache ? { bypassCache: true } : undefined;
      const requests: Record<Section, () => Promise<unknown>> = {
        summary: () => medicalSuppliesService.getSummary(expiryWindow, base),
        items: () =>
          medicalSuppliesService.getItems(
            {
              search: debouncedSearch || undefined,
              category_id: categoryFilter || undefined,
              sort_by: (sortDirection && sortField) || undefined,
              sort_order: (sortField && sortDirection) || undefined,
              low_stock: lowStockOnly || undefined,
              uncounted: uncountedOnly || undefined,
              ...storageQuery,
              skip: page * PAGE_SIZE,
              limit: PAGE_SIZE,
            },
            { ...base, ...(controller ? { signal: controller.signal } : {}) }
          ),
        categories: () => medicalSuppliesService.getCategories(true, base),
        expiring: () => medicalSuppliesService.getExpiringStock(expiryWindow, base),
      };

      // Settled per section, not through one Promise.all or allSettled. Those
      // forms wait for the slowest request before any section updates, so a
      // categories call hanging to the API timeout held summary and expiring
      // stock on their skeletons -- which is the coupling this split exists to
      // remove.
      await Promise.all(
        sections.map(async (section) => {
          const requestId = sectionRequestIds.current[section] + 1;
          sectionRequestIds.current[section] = requestId;
          const superseded = () => sectionRequestIds.current[section] !== requestId;
          try {
            const value = await requests[section]();
            if (superseded()) return;

            // Validated before ANY state is touched. Clearing the error and
            // marking the section loaded first, then throwing on a bad shape,
            // leaves the section in both states at once: the catch below shows
            // "showing previously loaded data" while `loaded` renders the
            // still-empty list as "Nothing expiring". A section is loaded when
            // there is something to load it with, not when the request returned.
            //
            // These `as` casts assert a wire format that nothing checks. A
            // response that is valid JSON but not this shape reached
            // `expiring.map` as a non-array and took the whole page down
            // through the ErrorBoundary — the failure a phone actually sees
            // when station Wi-Fi answers 200 with a portal page.
            //
            // Rejected rather than emptied: substituting `[]` renders "Nothing
            // expiring" over stock that may well be expiring, which is the one
            // wrong answer this screen must not give.
            let items: InventoryItem[] | null = null;
            let itemPaging: { total: number; skip: number; limit: number } | null = null;
            if (section === 'items') {
              const data = (value ?? {}) as { items: InventoryItem[]; total: number; skip: number; limit: number };
              // The paging metadata is validated with the array, not stored
              // blind beside it. `itemPage.total > 0` is what renders the
              // pagination control, so an undefined `total` hides it: page one
              // shows, and every later supply is unreachable with nothing on
              // screen saying so.
              if (
                !Array.isArray(data.items) ||
                typeof data.total !== 'number' ||
                typeof data.skip !== 'number' ||
                typeof data.limit !== 'number'
              ) {
                throw new Error('The supply table service returned an unexpected response.');
              }
              items = data.items;
              itemPaging = { total: data.total, skip: data.skip, limit: data.limit };
            }
            // The summary is five counters, every one of them rendered. An
            // unchecked `{}` reaches the overview as zeros and an "Expiring
            // within undefinedd" heading — a plausible-looking all-clear over
            // stock nobody has actually counted, which is the same wrong answer
            // the three list guards exist to prevent.
            if (section === 'summary') {
              const summaryValue = value as MedicalSupplySummary | null;
              const counters: Array<keyof MedicalSupplySummary> = [
                'total_items',
                'expiring_soon',
                'expired',
                'low_stock',
                'expiring_within_days',
              ];
              if (!summaryValue || counters.some((field) => typeof summaryValue[field] !== 'number')) {
                throw new Error('The supply summary service returned an unexpected response.');
              }
            }
            if (section === 'categories' && !Array.isArray(value)) {
              throw new Error('The category list service returned an unexpected response.');
            }
            if (section === 'expiring' && !Array.isArray(value)) {
              throw new Error('The expiring stock service returned an unexpected response.');
            }

            setErrors((current) => {
              const next = { ...current };
              delete next[section];
              return next;
            });
            setLoaded((current) => ({ ...current, [section]: true }));
            if (section === 'summary') setSummary(value as MedicalSupplySummary);
            if (section === 'items') {
              setItems(items ?? []);
              if (itemPaging) setItemPage(itemPaging);
              // Stamped from this closure's own values, not from the render's
              // `filterKey`: those are what the request actually asked for.
              setItemsFilterKey(requestedFilterKey);
            }
            if (section === 'categories') setCategories(value as InventoryCategory[]);
            if (section === 'expiring') setExpiring(value as MedicalExpiringStockRow[]);
          } catch (reason: unknown) {
            if (superseded()) return;
            if (section === 'items' && controller?.signal.aborted) return;
            if (isModuleDisabledError(reason)) {
              setModuleDisabled(true);
              return;
            }
            setErrors((current) => ({
              ...current,
              [section]: getErrorMessage(reason, `Failed to load the ${SECTION_LABELS[section]}`),
            }));
            if (section === 'items') setItemsErrorKey(requestedFilterKey);
          } finally {
            // Only the newest request clears the flag: an older one finishing
            // last would otherwise report the section idle while the request
            // the user is actually waiting on is still running.
            if (!superseded()) setLoading((current) => ({ ...current, [section]: false }));
          }
        })
      );
    },
    [
      medicalOn,
      debouncedSearch,
      categoryFilter,
      sortField,
      sortDirection,
      sortKey,
      lowStockOnly,
      uncountedOnly,
      storageQuery,
      page,
      expiryWindow,
    ]
  );

  const loadSectionsRef = useRef(loadSections);
  loadSectionsRef.current = loadSections;

  // A refresh the user asked for goes to the server. The shared client would
  // otherwise answer a GET from cache for 30s, and serve a stale one for 90s
  // while swallowing the revalidation's failure -- so the refresh would report
  // success against old quantities and never raise the error it exists to find.
  const refresh = useCallback(() => loadSectionsRef.current(ALL_SECTIONS, { bypassCache: true }), []);

  // A recall changes on-hand figures, Low stock and the Expiring list, so a
  // recall recorded or lifted reloads them, and bumps the recalls panel.
  const [recallVersion, setRecallVersion] = useState(0);
  const handleRecallChanged = useCallback(() => {
    setRecallVersion((v) => v + 1);
    void refresh();
  }, [refresh]);

  // Two effects, not one. `loadSections` closes over the filters, so a single
  // effect keyed on it reloaded all four sections on every keystroke -- and
  // since each section's newest request wins, those filter-driven requests
  // superseded an explicit refresh's four, letting cached summary, category
  // and expiring responses land while the refresh's fresh data was discarded.
  // Only the filter needs these, and a page that cannot load them still lists
  // every supply, so a failure hides the filter rather than raising an alert.
  useEffect(() => {
    if (!medicalOn) return;
    let cancelled = false;
    medicalSuppliesService
      .getStorageOptions()
      .then((options) => {
        if (!cancelled) setStorageOptions(options);
      })
      .catch(() => {
        if (!cancelled) setStorageOptions(null);
      });
    return () => {
      cancelled = true;
    };
  }, [medicalOn]);

  useEffect(() => {
    void loadSectionsRef.current(ALL_SECTIONS);
    return () => itemsAbortController.current?.abort();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Compared by value rather than gated on a "has mounted" ref: the mount
  // effect above runs first, so a flag would let this one fire immediately
  // after it and load the items twice.
  const lastItemQuery = useRef(itemQueryKey('', '', '', 0));
  useEffect(() => {
    const key = itemQueryKey(debouncedSearch, categoryFilter, sortKey, page);
    if (lastItemQuery.current === key) return;
    lastItemQuery.current = key;
    // A selection made against one view is not carried into another: rows
    // ticked on page 1 would otherwise be retired from a screen that no longer
    // shows them.
    setSelectedIds(new Set());
    void loadSectionsRef.current(['items']);
  }, [debouncedSearch, categoryFilter, sortKey, page]);

  // The two sections that depend on the window, and only on a change: the
  // mount effect above has already asked for the first one.
  const lastExpiryWindow = useRef(EXPIRY_WINDOW_DAYS);
  useEffect(() => {
    if (lastExpiryWindow.current === expiryWindow) return;
    lastExpiryWindow.current = expiryWindow;
    void loadSectionsRef.current(['summary', 'expiring']);
  }, [expiryWindow]);

  // Moving into or out of the low-stock or uncounted view changes the query,
  // so the page goes back to the first one; a tab change within the same
  // query does not.
  const selectTab = (next: Tab) => {
    if ((next === 'low') !== lowStockOnly || (next === 'uncounted') !== uncountedOnly) setPage(0);
    setTab(next);
  };

  const handleSort = (field: string, direction: SortDirection) => {
    setSortField(direction ? (field as SortField) : null);
    setSortDirection(direction);
    setPage(0);
  };

  const toggleSelected = (itemId: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });

  // Arrow keys, Home and End move between tabs and select as they go
  // (automatic activation): both views are already loaded, so switching is
  // instant and there is nothing to confirm.
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const index = TABS.findIndex((t) => t.id === tab);
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next];
    if (!target) return;
    selectTab(target.id);
    document.getElementById(`medical-tab-${target.id}`)?.focus();
  };

  const allOnPageSelected = items.length > 0 && items.every((item) => selectedIds.has(item.id));
  const toggleAllOnPage = () => setSelectedIds(allOnPageSelected ? new Set() : new Set(items.map((item) => item.id)));

  const handleBulkRetire = async () => {
    const ids = items.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    const confirmed = await confirm({
      title: 'Retire supplies',
      message: `Retire ${formatNumber(ids.length)} ${ids.length === 1 ? 'supply' : 'supplies'}? They leave every list and cannot be brought back from this page.`,
      confirmLabel: `Retire ${formatNumber(ids.length)}`,
    });
    if (!confirmed) return;
    setIsBulkRetiring(true);
    try {
      const result = await medicalSuppliesService.bulkRetireItems(ids);
      if (result.retired.length > 0) {
        toast.success(
          `Retired ${formatNumber(result.retired.length)} ${result.retired.length === 1 ? 'supply' : 'supplies'}`
        );
      }
      if (result.failed.length > 0) {
        const names = new Map(items.map((item) => [item.id, item.name]));
        const first = result.failed[0];
        toast.error(
          `${formatNumber(result.failed.length)} could not be retired` +
            (first ? `: ${names.get(first.item_id) ?? 'a supply'} — ${first.error}` : '')
        );
      }
      // Failed ones stay ticked, so the officer can see which they were.
      setSelectedIds(new Set(result.failed.map((failure) => failure.item_id)));
      void refresh();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to retire supplies'));
    } finally {
      setIsBulkRetiring(false);
    }
  };

  useRegisterPullToRefresh(refresh);

  /**
   * Resolve the category from the list this page already loaded.
   *
   * Not `item.category_name`: that field is not on `InventoryItemResponse`, so
   * FastAPI strips it on the way out and every categorized supply rendered a
   * dash. The categories are in hand anyway — one lookup beats widening a
   * response model shared with the gear endpoints.
   */
  const categoryName = (item: InventoryItem): string => {
    if (!item.category_id) return '—';
    const known = categories.find((c) => c.id === item.category_id)?.name;
    if (known) return known;
    // Pending, not absent: '—' is an answer ("no category"), and the page is
    // not entitled to give it while the list that would name the category is
    // still in flight -- on a refresh as much as on the first load, since
    // another session can add a category between them. A *failed* list is a
    // different state: the section error says so, and it keeps the dash.
    return loading.categories ? '…' : '—';
  };

  // The summary's total, not the items page: the items list is filtered and
  // paged, so its length cannot say whether the catalog itself is empty.
  // The tiles count the same rows the Expiring tab lists: shelf lots plus
  // truck stock, which the summary reports apart so each tile can show both.
  const expiringTotal = (summary?.expiring_soon ?? 0) + (summary?.expiring_soon_on_apparatus ?? 0);
  const expiredTotal = (summary?.expired ?? 0) + (summary?.expired_on_apparatus ?? 0);
  const noSuppliesYet = loaded.summary && summary?.total_items === 0;
  // On the tab rather than as a fifth tile: the tile row is full, and the tab
  // is where the list behind the number lives.
  const uncountedCount = summary?.uncounted_on_apparatus ?? 0;
  const emptyCatalogHint = !canManage
    ? 'Nothing has been added to the medical catalog yet.'
    : categories.length === 0
      ? 'Add a category first, then the supplies that go in it.'
      : 'Add the supplies you stock, then receive deliveries to record their lots and expiry dates.';

  const handleSaved = () => {
    setShowItemModal(false);
    setEditingItem(null);
    setShowDeliveryModal(false);
    void refresh();
  };

  const handleRetire = async (item: InventoryItem) => {
    const confirmed = await confirm({
      title: 'Retire supply',
      message: `Retire ${item.name}? This cannot be undone.`,
      confirmLabel: 'Retire',
    });
    if (!confirmed) return;
    try {
      await medicalSuppliesService.retireItem(item.id);
      toast.success(`${item.name} retired`);
      void refresh();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to retire supply'));
    }
  };

  if (!medicalOn) {
    return (
      <EmptyState
        icon={Stethoscope}
        title="Medical Supplies is not enabled"
        description="Your department has this module switched off. An administrator can turn it on under Settings → Modules."
        headingLevel={1}
      />
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <OperationsPageHeader
        icon={Stethoscope}
        title="Medical Supplies"
        subtitle={
          <>
            Track EMS stock by lot number and expiration date. It shares one catalog with gear and uniforms
            {canManageGear && (
              <>
                {' '}
                under{' '}
                <Link to="/inventory" className="underline">
                  Inventory
                </Link>
              </>
            )}
            .
          </>
        }
        actions={
          <>
            {/* Five actions do not fit across a phone — "Add supply" ran to
              408px. `hscroll` already scrolls them; the marker is what tells the
              mobile pass that is deliberate. Buttons inside, so no tabIndex. */}
            <div
              className="hscroll flex items-center gap-2 sm:flex-wrap sm:justify-end"
              data-mobile-scroll-region
              aria-label="Medical supply actions"
            >
              <button
                type="button"
                onClick={() => void refresh()}
                className="btn-icon"
                aria-label="Refresh medical supplies"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              {canOpenSupplyWorklist && (
                // What every truck needs swapped or topped up, grouped by
                // apparatus, with the stock on hand to do it.
                <Link
                  to="/inventory/admin/checklists/supply"
                  className="btn-secondary inline-flex items-center gap-2 text-sm whitespace-nowrap"
                >
                  <ClipboardList className="h-4 w-4" aria-hidden="true" />
                  Restock worklist
                </Link>
              )}
              {canManage && (
                <>
                  {/* Labelled, not an icon alone: a supply needs a category
                    before it can exist, and a bare tag glyph was the only way
                    to the page that makes one. */}
                  <Link
                    to="/medical-supplies/categories"
                    className="btn-secondary inline-flex items-center gap-2 text-sm"
                  >
                    <Tag className="h-4 w-4" aria-hidden="true" />
                    Categories
                  </Link>
                  {canChangeMany && (
                    <button
                      type="button"
                      onClick={() => setShowImportExport(true)}
                      className="btn-secondary inline-flex items-center gap-2 text-sm whitespace-nowrap"
                    >
                      <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                      Import / export
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowDeliveryModal(true)}
                    className="btn-secondary inline-flex items-center gap-2 text-sm"
                  >
                    <PackagePlus className="h-4 w-4" />
                    Receive delivery
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowItemModal(true)}
                    className="btn-primary inline-flex items-center gap-2"
                  >
                    <Plus className="h-4 w-4" />
                    Add supply
                  </button>
                </>
              )}
            </div>
          </>
        }
      />

      {errors.summary && (
        <SectionError
          section="summary"
          message={errors.summary}
          isStale={loaded.summary}
          onRetry={() => void loadSections(['summary'], { bypassCache: true })}
        />
      )}
      {/*
       * Its own skeleton, not the expiring section's. The two requests settle
       * independently now, so a summary still pending after expiring stock
       * arrives would otherwise leave the stat grid simply absent -- a
       * half-loaded page that looks complete, with the tiles appearing later
       * without warning.
       */}
      {loading.summary && !loaded.summary && (
        // Labelled, because SkeletonCard renders no role of its own: without
        // this the tiles' absence is announced as nothing at all rather than
        // as something still arriving.
        <div className="mb-6" role="status" aria-live="polite" aria-label="Loading the overview">
          <SkeletonCard />
        </div>
      )}
      {summary && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile
            icon={<Stethoscope className="h-4 w-4 text-sky-700 dark:text-sky-400" />}
            label="Supply items"
            value={summary.total_items}
            tone="bg-sky-500/10"
            actionLabel={`Show all ${summary.total_items} supplies`}
            onSelect={() => selectTab('stock')}
          />
          <StatTile
            icon={<CalendarClock className="h-4 w-4 text-amber-700 dark:text-amber-400" />}
            label={`Expiring within ${summary.expiring_within_days} days`}
            value={expiringTotal}
            tone="bg-amber-500/10"
            actionLabel={`Show ${expiringTotal} lots expiring within ${summary.expiring_within_days} days`}
            detail={splitDetail(summary.expiring_soon, summary.expiring_soon_on_apparatus ?? 0)}
            onSelect={() => selectTab('expiring')}
          />
          <StatTile
            icon={<AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-400" />}
            label="Already expired"
            value={expiredTotal}
            tone="bg-red-500/10"
            actionLabel={`Show ${expiredTotal} expired lots`}
            detail={splitDetail(summary.expired, summary.expired_on_apparatus ?? 0)}
            onSelect={() => selectTab('expiring')}
          />
          <StatTile
            icon={<TrendingDown className="h-4 w-4 text-orange-700 dark:text-orange-400" />}
            label="Low stock"
            value={summary.low_stock}
            tone="bg-orange-500/10"
            actionLabel={`Show ${summary.low_stock} supplies at or below their reorder point`}
            onSelect={() => selectTab('low')}
          />
        </div>
      )}

      {/* A real tablist (WAI-ARIA tabs pattern): screen readers announce
          "tab, 1 of 2, selected", and the arrow keys move between tabs with
          only the selected one in the Tab order. */}
      <div className="tab-scroll mb-4" data-mobile-scroll-region role="tablist" aria-label="Medical supply views">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`medical-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={TAB_PANEL_ID}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => selectTab(id)}
            onKeyDown={handleTabKeyDown}
            className={`mobile-touch-target px-4 py-2 text-sm font-medium ${
              tab === id
                ? 'border-b-2 border-sky-600 text-sky-700 dark:border-sky-400 dark:text-sky-400'
                : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            {label}
            {id === 'uncounted' && uncountedCount > 0 && ` (${formatNumber(uncountedCount)})`}
          </button>
        ))}
      </div>

      {tab === 'expiring' && errors.expiring && (
        <SectionError
          section="expiring"
          message={errors.expiring}
          isStale={loaded.expiring}
          onRetry={() => void loadSections(['expiring'], { bypassCache: true })}
        />
      )}
      {showsSupplyTable && errors.categories && (
        <SectionError
          section="categories"
          message={errors.categories}
          isStale={loaded.categories}
          onRetry={() => void loadSections(['categories'], { bypassCache: true })}
        />
      )}
      {/*
       * Keyed to the query that failed. Without that, changing the filter after
       * a failure left A's error standing under B's controls for as long as B
       * took to load, and its Retry re-ran A.
       */}
      {showsSupplyTable && errors.items && itemsErrorKey === filterKey && (
        <SectionError
          section="items"
          message={errors.items}
          isStale={loaded.items && itemsFilterKey === filterKey}
          onRetry={() => void loadSections(['items'], { bypassCache: true })}
        />
      )}

      <div role="tabpanel" id={TAB_PANEL_ID} aria-labelledby={`medical-tab-${tab}`}>
        {tab === 'expiring' && loading.expiring && !loaded.expiring ? (
          <SkeletonCard />
        ) : tab === 'expiring' ? (
          <section aria-label="Expiring stock">
            {!noSuppliesYet && (
              <LotRecallSearch
                linkToApparatus={canOpenApparatusInventory}
                canRecall={canManage}
                onRecalled={handleRecallChanged}
              />
            )}
            <LotRecallsPanel canManage={canManage} version={recallVersion} onChanged={handleRecallChanged} />
            <div className="mb-3 flex items-center gap-2">
              <label htmlFor="medical-expiry-window" className="text-theme-text-secondary text-sm">
                Look ahead
              </label>
              <select
                id="medical-expiry-window"
                className="form-input w-auto"
                value={expiryWindow}
                onChange={(e) => setExpiryWindow(Number(e.target.value))}
              >
                {EXPIRY_WINDOW_OPTIONS.map((days) => (
                  <option key={days} value={days}>
                    {days} days
                  </option>
                ))}
              </select>
            </div>
            {loaded.expiring && expiring.length === 0 && noSuppliesYet ? (
              // "Nothing expiring" over an empty catalog reads as an all-clear
              // for stock nobody has entered (CLAUDE.md pitfall #29: an empty set
              // is not a passing one).
              <EmptyState icon={Stethoscope} title="No medical supplies yet" description={emptyCatalogHint} />
            ) : loaded.expiring && expiring.length === 0 ? (
              <EmptyState
                icon={CalendarClock}
                title="Nothing expiring"
                description={`Nothing on the shelves or the apparatus expires within ${expiryWindow} days.`}
              />
            ) : (
              <StockRowsTable rows={expiring} linkToApparatus={canOpenApparatusInventory} />
            )}
          </section>
        ) : (
          <section
            aria-label={
              lowStockOnly ? 'Low stock supplies' : uncountedOnly ? 'Supplies not yet counted' : 'All supplies'
            }
            aria-busy={loading.items}
          >
            {uncountedOnly && (
              <p className="text-theme-text-secondary mb-3 text-sm">
                These supplies are carried on a truck position no crew has counted, so On hand includes that
                position&apos;s target rather than what is really aboard. A count on the checklist or the
                apparatus&apos;s inventory settles it.
              </p>
            )}
            <div className="mb-4 flex flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="text-theme-text-muted pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder="Search supplies"
                  aria-label="Search medical supplies"
                  className="form-input w-full pl-9"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(0);
                }}
                aria-label="Filter by category"
                className="form-input w-auto"
                // Disabled only before the list has ever loaded. A *failed* list
                // leaves the control usable: the server still filters, and the
                // section alert above says why the names are missing.
                disabled={loading.categories && !loaded.categories}
              >
                <option value="">
                  {loading.categories && !loaded.categories ? 'Loading categories…' : 'All categories'}
                </option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {storageOptions && (storageOptions.rooms.length > 0 || storageOptions.areas.length > 0) && (
                <select
                  value={storageFilter}
                  onChange={(e) => {
                    setStorageFilter(e.target.value);
                    setPage(0);
                  }}
                  aria-label="Filter by storage location"
                  className="form-input w-auto"
                >
                  <option value="">All locations</option>
                  {storageOptions.rooms.map((room) => (
                    <optgroup key={room.id} label={room.name}>
                      <option value={`room:${room.id}`}>All of {room.name}</option>
                      {storageOptions.areas
                        .filter((a) => a.location_id === room.id)
                        .map((area) => (
                          <option key={area.id} value={`area:${area.id}`}>
                            {area.path}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                  {storageOptions.areas.some((a) => !a.location_id) && (
                    <optgroup label="No room">
                      {storageOptions.areas
                        .filter((a) => !a.location_id)
                        .map((area) => (
                          <option key={area.id} value={`area:${area.id}`}>
                            {area.path}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              )}
            </div>

            {/*
             * Rows are shown only when they answer the query that is on screen.
             * Anything else is a pending request (skeleton) or a failed one -- and
             * a failed one renders nothing here, because the alert above already
             * says what happened and "No medical supplies yet" would contradict
             * it. The controls above stay mounted throughout: putting the
             * skeleton over them would unmount the search box mid-keystroke.
             */}
            {itemsFilterKey !== filterKey ? (
              loading.items ? (
                <SkeletonCard />
              ) : null
            ) : loaded.items && items.length === 0 ? (
              lowStockOnly && !debouncedSearch && !categoryFilter && !storageFilter ? (
                <EmptyState
                  icon={TrendingDown}
                  title="Nothing is low"
                  description="No supply is at or below its reorder point."
                />
              ) : uncountedOnly && !debouncedSearch && !categoryFilter && !storageFilter ? (
                <EmptyState
                  icon={ClipboardList}
                  title="Everything aboard has been counted"
                  description="Every truck position carrying a medical supply has a count from a crew."
                />
              ) : debouncedSearch || categoryFilter || lowStockOnly || uncountedOnly || storageFilter ? (
                <EmptyState
                  icon={Search}
                  title="No matching supplies"
                  description="Try a different search, category or location."
                />
              ) : (
                <EmptyState icon={Stethoscope} title="No medical supplies yet" description={emptyCatalogHint} />
              )
            ) : (
              <>
                {canChangeMany && selectedIds.size > 0 && (
                  <div
                    className="card mb-3 flex flex-wrap items-center justify-between gap-3 p-3"
                    role="region"
                    aria-label="Selected supplies"
                  >
                    <p className="text-theme-text-primary text-sm" aria-live="polite">
                      {formatNumber(selectedIds.size)} selected
                    </p>
                    <div className="flex items-center gap-2">
                      <button type="button" className="btn-secondary" onClick={() => setSelectedIds(new Set())}>
                        Clear
                      </button>
                      <button
                        type="button"
                        className="btn-primary inline-flex items-center gap-2"
                        disabled={isBulkRetiring}
                        onClick={() => void handleBulkRetire()}
                      >
                        <Archive className="h-4 w-4" />
                        {isBulkRetiring ? 'Retiring…' : 'Retire selected'}
                      </button>
                    </div>
                  </div>
                )}
                {canChangeMany && (
                  // The header checkbox lives in <thead>, which the phone layout
                  // hides, so phones get their own select-all above the cards.
                  <label className="text-theme-text-secondary touch-target-phone mb-2 flex items-center justify-start gap-2 text-sm md:hidden">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleAllOnPage}
                    />
                    Select all on this page
                  </label>
                )}
                <div className="card rwd-table-container overflow-x-auto p-0">
                  <CardSortControl
                    options={[
                      { field: 'name', label: 'Item' },
                      { field: 'category', label: 'Category' },
                      { field: 'on_hand', label: 'On hand' },
                      { field: 'reorder_point', label: 'Reorder at' },
                      { field: 'next_expiry', label: 'Next expiry' },
                    ]}
                    currentSort={sortField}
                    currentDirection={sortDirection}
                    onSort={handleSort}
                    tier="wide"
                    className="px-4 pt-3"
                  />
                  <table className="rwd-table rwd-table-wide w-full text-sm">
                    <thead>
                      <tr className="border-theme-surface-border border-b">
                        {canChangeMany && (
                          <th scope="col" className="w-10 px-4 py-3 text-left">
                            <input
                              type="checkbox"
                              className="form-checkbox"
                              checked={allOnPageSelected}
                              onChange={toggleAllOnPage}
                              aria-label="Select every supply on this page"
                            />
                          </th>
                        )}
                        <th scope="col" className="px-4 py-3 text-left">
                          <SortableHeader
                            label="Item"
                            field="name"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                        <th scope="col" className="px-4 py-3 text-left">
                          <SortableHeader
                            label="Category"
                            field="category"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          <SortableHeader
                            label="On hand"
                            field="on_hand"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          <SortableHeader
                            label="Reorder at"
                            field="reorder_point"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                        <th scope="col" className="px-4 py-3 text-left">
                          <SortableHeader
                            label="Next expiry"
                            field="next_expiry"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-left text-xs font-semibold uppercase"
                        >
                          Where
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        // The server's call, on shelf plus trucks — the figure the
                        // Low stock tile counts. The local test is only a fallback
                        // for a response without it. `!= null`: an unset reorder
                        // point arrives as null, and the strict check flagged
                        // every empty supply as Low.
                        const isLow =
                          item.is_low_stock ??
                          (item.reorder_point != null && onHandQuantity(item) <= item.reorder_point);
                        const aboard = item.apparatus_stock ?? 0;
                        const uncounted = item.apparatus_uncounted ?? 0;
                        return (
                          <tr key={item.id} className="border-theme-surface-border border-b last:border-0">
                            {canChangeMany && (
                              // Empty label: the checkbox's own aria-label names
                              // the row, and a "Select" caption on every phone card
                              // was noise.
                              <td data-label="" className="px-4 py-3">
                                <input
                                  type="checkbox"
                                  className="form-checkbox"
                                  checked={selectedIds.has(item.id)}
                                  onChange={() => toggleSelected(item.id)}
                                  aria-label={`Select ${item.name}`}
                                />
                              </td>
                            )}
                            <td data-label="Item" className="text-theme-text-primary px-4 py-3 font-medium">
                              <div className="min-w-0">
                                {item.name}
                                {item.size && (
                                  <span className="text-theme-text-secondary ml-1 text-xs font-normal">
                                    · {item.size}
                                  </span>
                                )}
                                {item.unit_of_measure && (
                                  <span className="text-theme-text-muted ml-1 text-xs">({item.unit_of_measure})</span>
                                )}
                              </div>
                            </td>
                            <td data-label="Category" className="text-theme-text-muted px-4 py-3">
                              {categoryName(item)}
                            </td>
                            <td
                              data-label="On hand"
                              className={`px-4 py-3 text-right tabular-nums ${
                                isLow ? 'font-semibold text-orange-800 dark:text-orange-300' : 'text-theme-text-primary'
                              }`}
                            >
                              <div className="min-w-0">
                                {item.apparatus_only ? (
                                  // No shelf: the count is what the trucks carry.
                                  <>
                                    {formatNumber(aboard)}
                                    {isLow && <span className="ml-1 text-xs"> Low</span>}
                                    <span className="text-theme-text-secondary block text-xs font-normal">
                                      on {formatNumber(item.apparatus_count ?? 0)} apparatus
                                      {uncounted > 0 &&
                                        ` (${formatNumber(uncounted)} uncounted position${uncounted === 1 ? '' : 's'})`}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    {formatNumber(onHandQuantity(item))}
                                    {isLow && <span className="ml-1 text-xs"> Low</span>}
                                  </>
                                )}
                                {!item.apparatus_only && aboard > 0 && (
                                  <span className="text-theme-text-secondary block text-xs font-normal">
                                    +{formatNumber(aboard)} on trucks
                                    {uncounted > 0 &&
                                      ` (${formatNumber(uncounted)} uncounted position${uncounted === 1 ? '' : 's'})`}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td
                              data-label="Reorder at"
                              className="text-theme-text-muted px-4 py-3 text-right tabular-nums"
                            >
                              {item.reorder_point == null ? '—' : formatNumber(item.reorder_point)}
                            </td>
                            <td data-label="Next expiry" className={`px-4 py-3 ${nextExpiryTone(item, expiryWindow)}`}>
                              <div className="min-w-0">
                                {item.next_expiration_date ? (
                                  <>
                                    {formatDate(item.next_expiration_date, tz)}
                                    <span className="ml-1 text-xs">
                                      ({expiryLabel(item.days_until_next_expiration ?? undefined)})
                                    </span>
                                    {item.next_expiration_location && (
                                      <span className="text-theme-text-secondary mt-0.5 flex items-start gap-1 text-xs">
                                        {item.next_expiration_location === 'apparatus' ? (
                                          <Truck className="mt-0.5 h-3 w-3 shrink-0" aria-label="On an apparatus" />
                                        ) : (
                                          <Package className="mt-0.5 h-3 w-3 shrink-0" aria-label="In storage" />
                                        )}
                                        <span>
                                          {item.next_expiration_where ||
                                            (item.next_expiration_location === 'apparatus'
                                              ? 'On an apparatus'
                                              : 'In storage')}
                                        </span>
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  '—'
                                )}
                              </div>
                            </td>
                            <td data-label="Where" className="text-theme-text-muted px-4 py-3">
                              <SupplyWhere
                                item={item}
                                onOpen={() => setLotsItem(item)}
                                uncountedOnly={uncountedOnly}
                                linkToApparatus={canOpenApparatusInventory}
                              />
                            </td>
                            <td data-label="Actions" className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="min-w-0">
                                {/* Lots for everyone who can see the list: a crew
                                member checking what is in date needs them as
                                much as the officer who maintains them. */}
                                <button
                                  type="button"
                                  onClick={() => setLotsItem(item)}
                                  className="btn-icon"
                                  aria-label={
                                    item.apparatus_only
                                      ? `Where ${supplyLabel(item)} is carried`
                                      : `Lots for ${supplyLabel(item)}`
                                  }
                                  title={item.apparatus_only ? 'Where it is carried' : 'Stock lots'}
                                >
                                  <Layers className="h-4 w-4" />
                                </button>
                                {canManage && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setEditingItem(item)}
                                      className="btn-icon"
                                      aria-label={`Edit ${item.name}`}
                                    >
                                      <Pencil className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleRetire(item)}
                                      className="btn-icon"
                                      aria-label={`Retire ${item.name}`}
                                    >
                                      <Archive className="h-4 w-4" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {pagerNavigable && itemPage.total > 0 && (
              <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Medical supplies pagination">
                <button
                  type="button"
                  className="btn-secondary"
                  // Keyed on the requested `page`, not on the loaded
                  // `itemPage.skip`. After a rejected Next those disagree --
                  // page 1, skip 0 -- and keying on skip disabled the one
                  // control that could get back to a page that loads.
                  disabled={loading.items || !filtersSettled || page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </button>
                <p className="text-theme-text-muted text-sm" aria-live="polite">
                  {pagerAnswersScreen
                    ? `Showing ${formatNumber(itemPage.skip + 1)}–${formatNumber(
                        Math.min(itemPage.skip + items.length, itemPage.total)
                      )} of ${formatNumber(itemPage.total)}`
                    : `Page ${formatNumber(page + 1)}`}
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  // Disabled while a page is in flight, and bounded by the known
                  // total. The enabled state otherwise came from the *previous*
                  // response, so a second activation before this one landed
                  // stepped past the last page -- skip=400 on a 201-item catalog,
                  // an empty table and a range reading "Showing 401-201 of 201".
                  //
                  // Also disabled when the totals belong to a different query:
                  // stepping forward on them would ask for page 2 of a query
                  // whose page 1 never arrived.
                  disabled={
                    loading.items ||
                    !filtersSettled ||
                    !pagerAnswersScreen ||
                    itemPage.skip + itemPage.limit >= itemPage.total
                  }
                  onClick={() =>
                    setPage((p) => Math.min(p + 1, Math.max(0, Math.ceil(itemPage.total / PAGE_SIZE) - 1)))
                  }
                >
                  Next
                </button>
              </nav>
            )}
          </section>
        )}
      </div>

      {editingItem && (
        <MedicalItemFormModal
          categories={categories}
          categoriesError={errors.categories ?? null}
          item={editingItem}
          onClose={() => setEditingItem(null)}
          onSaved={handleSaved}
          onSavedExcept={() => void refresh()}
        />
      )}

      {showItemModal && (
        <MedicalItemFormModal
          categories={categories}
          categoriesError={errors.categories ?? null}
          onClose={() => setShowItemModal(false)}
          onSaved={handleSaved}
        />
      )}

      {showDeliveryModal && <ReceiveDeliveryModal onClose={() => setShowDeliveryModal(false)} onSaved={handleSaved} />}
      {lotsItem && (
        <MedicalItemLotsModal
          item={lotsItem}
          canManage={canManage}
          onClose={() => setLotsItem(null)}
          onChanged={() => void refresh()}
        />
      )}
      {showImportExport && (
        <MedicalImportExportModal
          onClose={() => setShowImportExport(false)}
          onImported={() => void refresh()}
          filters={{
            search: debouncedSearch || undefined,
            category_id: categoryFilter || undefined,
            sort_by: (sortDirection && sortField) || undefined,
            sort_order: (sortField && sortDirection) || undefined,
            low_stock: lowStockOnly || undefined,
            uncounted: uncountedOnly || undefined,
            ...storageQuery,
          }}
        />
      )}
    </div>
  );
};

export default MedicalSuppliesPage;
