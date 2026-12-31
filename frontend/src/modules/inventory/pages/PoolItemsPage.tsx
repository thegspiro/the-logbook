/** PoolItemsPage — View for pool-tracked (quantity-based) inventory items. */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Package,
  Plus,
  Search,
  RefreshCw,
  AlertTriangle,
  Users,
  ArrowDownToLine,
  Loader2,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { inventoryService } from '../../../services/api';
import type { InventoryItem, InventoryCategory, ItemIssuance, AllowanceCheck } from '../types';
import { loadAllItems } from '../utils/loadAllItems';
import { onHandQuantity } from '../utils/onHand';
import type { MemberInventorySummary } from '../../../services/eventServices';
import { getErrorMessage } from '../../../utils/errorHandling';
import { formatDate } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { RETURN_CONDITION_OPTIONS } from '../../../constants/enums';
import { Modal } from '../../../components/Modal';
import { Pagination } from '../../../components/ux/Pagination';
import { EmptyState } from '../../../components/ux/EmptyState';
import { LoadErrorAlert } from '../components/LoadErrorAlert';
import { VariantCapsules } from '../components/VariantCapsules';
import { getDisplayName } from '../utils/variantHelpers';
import toast from 'react-hot-toast';
import { displayNameOf } from '../../../utils/memberName';

interface SummaryCardProps {
  label: string;
  value: number | string;
  icon: React.ReactNode;
  accent?: string;
}

const SummaryCard: React.FC<SummaryCardProps> = ({ label, value, icon, accent }) => (
  <div role="group" aria-label={label} className="card-secondary flex items-center gap-3 rounded-lg p-4">
    <div className={`rounded-lg p-2 ${accent ?? 'bg-theme-surface'}`}>{icon}</div>
    <div>
      <p className="text-theme-text-primary text-2xl font-bold">{value}</p>
      <p className="text-theme-text-muted text-sm">{label}</p>
    </div>
  </div>
);

interface StockBarProps {
  onHand: number;
  issued: number;
  total: number;
}

const StockBar: React.FC<StockBarProps> = ({ onHand, issued, total }) => {
  const onHandPct = total > 0 ? (onHand / total) * 100 : 0;
  const issuedPct = total > 0 ? (issued / total) * 100 : 0;
  return (
    <div
      className="bg-theme-surface flex h-3 w-full overflow-hidden rounded-full"
      title={`On-hand: ${onHand}  Issued: ${issued}`}
    >
      <div className="h-full bg-green-500" style={{ width: `${onHandPct}%` }} />
      <div className="h-full bg-blue-500" style={{ width: `${issuedPct}%` }} />
    </div>
  );
};

interface PoolCardProps {
  item: InventoryItem;
  categoryName: string;
  onIssue: (item: InventoryItem) => void;
  onReturn: (issuance: ItemIssuance) => void;
  memberName: (userId: string) => string;
  /** Undefined until a load succeeds, so a failed one is not read as none. */
  issuances: ItemIssuance[] | undefined;
  loadingIssuances: boolean;
  expanded: boolean;
  onToggle: () => void;
  onLoadIssuances: () => void;
}

const PoolCard: React.FC<PoolCardProps> = ({
  item,
  categoryName,
  onIssue,
  onReturn,
  memberName,
  issuances,
  loadingIssuances,
  expanded,
  onToggle,
  onLoadIssuances,
}) => {
  const tz = useTimezone();
  // `quantity` is the on-hand count, not the total owned: issuing decrements
  // it and increments quantity_issued, and a return reverses both. The total is
  // therefore the sum of the two — subtracting instead counted every issued
  // unit twice and showed a fully-issued item at a negative on-hand.
  const onHand = onHandQuantity(item);
  const total = onHand + item.quantity_issued;
  const displayName = getDisplayName(item);

  const handleToggle = () => {
    if (!expanded) void onLoadIssuances();
    onToggle();
  };

  return (
    <div className="card-secondary flex flex-col gap-3 rounded-lg p-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-theme-text-primary line-clamp-2 font-semibold">{displayName}</h3>
          <p className="text-theme-text-muted text-xs">{categoryName}</p>
        </div>
        {onHand <= 0 && (
          <span className="shrink-0 rounded bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-400">
            Out of stock
          </span>
        )}
      </div>

      {/* Stock bar */}
      <StockBar onHand={onHand} issued={item.quantity_issued} total={total} />

      {/* Counts */}
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <span className="text-theme-text-muted">On-hand</span>
          <p className="font-semibold text-green-700 dark:text-green-400">{onHand}</p>
        </div>
        <div>
          <span className="text-theme-text-muted">Issued</span>
          <p className="font-semibold text-blue-700 dark:text-blue-400">{item.quantity_issued}</p>
        </div>
        <div>
          <span className="text-theme-text-muted">Total</span>
          <p className="text-theme-text-primary font-semibold">{total}</p>
        </div>
      </div>

      {/* Meta row */}
      <div className="text-theme-text-muted flex flex-wrap items-center gap-2 text-xs">
        {item.unit_of_measure && <span className="bg-theme-surface rounded px-2 py-0.5">{item.unit_of_measure}</span>}
        <VariantCapsules item={item} />
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          className="btn-info btn-sm flex items-center gap-1 disabled:opacity-50"
          disabled={onHand <= 0}
          onClick={() => onIssue(item)}
          aria-label={`Issue ${displayName}`}
        >
          <ArrowDownToLine size={14} /> Issue
        </button>
        <button
          type="button"
          className="btn-secondary btn-sm flex items-center gap-1"
          onClick={handleToggle}
          aria-expanded={expanded}
          aria-label={`Issuances of ${displayName}`}
        >
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          Issuances
        </button>
      </div>

      {/* Expandable issuance log */}
      {expanded && (
        <div className="border-theme-surface-border mt-1 border-t pt-3">
          {loadingIssuances ? (
            <div className="flex justify-center py-3" role="status" aria-live="polite">
              <Loader2 size={18} className="text-theme-text-muted animate-spin" />
            </div>
          ) : !issuances ? (
            <LoadErrorAlert message="The issuances could not be loaded." onRetry={onLoadIssuances} />
          ) : issuances.length === 0 ? (
            <p className="text-theme-text-muted py-2 text-center text-sm">No active issuances</p>
          ) : (
            <ul className="max-h-48 space-y-2 overflow-y-auto">
              {issuances
                .filter((i) => !i.is_returned)
                .map((iss) => (
                  <li
                    key={iss.id}
                    className="bg-theme-surface flex items-center justify-between rounded px-3 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="text-theme-text-primary">{memberName(iss.user_id)}</span>{' '}
                      <span className="text-theme-text-muted ml-2">
                        {iss.quantity_issued} · issued {formatDate(iss.issued_at, tz)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-info shrink-0 px-3 py-2 text-xs"
                      onClick={() => onReturn(iss)}
                      aria-label={`Return ${iss.quantity_issued} from ${memberName(iss.user_id)}`}
                    >
                      Return
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

interface BulkRow {
  userId: string;
  qty: number;
  /** Why this member was not issued to, from the last attempt. */
  error?: string | undefined;
}

const PERIOD_LABELS: Record<string, string> = { annual: 'this year', career: 'whole career', one_time: 'one time' };

const PoolItemsPage: React.FC = () => {
  /* Data state */
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [lowStockIds, setLowStockIds] = useState<Set<string>>(() => new Set());
  const [members, setMembers] = useState<MemberInventorySummary[]>([]);
  const [issuancesMap, setIssuancesMap] = useState<Record<string, ItemIssuance[]>>({});
  const [loadingIssuancesFor, setLoadingIssuancesFor] = useState<string | null>(null);

  /* UI state */
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A shared station issues to one member at a time; the server refuses the rest.
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expandedCard, setExpandedCard] = useState<string | null>(null);

  /* Modal state */
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueItem, setIssueItem] = useState<InventoryItem | null>(null);
  const [issueUserId, setIssueUserId] = useState('');
  const [issueQty, setIssueQty] = useState(1);
  const [issueReason, setIssueReason] = useState('');
  const [issueSubmitting, setIssueSubmitting] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [allowanceCheck, setAllowanceCheck] = useState<AllowanceCheck | null>(null);
  // Only the latest pick's allowance may land; a slower answer for the member
  // chosen before would be shown as this one's.
  const allowanceSeq = useRef(0);
  const [issueOverride, setIssueOverride] = useState(false);

  /* Return modal state */
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnIssuance, setReturnIssuance] = useState<ItemIssuance | null>(null);
  const [returnCondition, setReturnCondition] = useState('good');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnQty, setReturnQty] = useState(1);
  const [returnSubmitting, setReturnSubmitting] = useState(false);

  /* Pagination */
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);

  /* Bulk issue modal state */
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkItemId, setBulkItemId] = useState('');
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([{ userId: '', qty: 1 }]);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const categoryMap = useCallback((): Record<string, string> => {
    const m: Record<string, string> = {};
    for (const c of categories) {
      m[c.id] = c.name;
    }
    return m;
  }, [categories]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [allItems, cats, lowStock, membersRes] = await Promise.all([
        loadAllItems({ active_only: true }),
        inventoryService.getCategories(),
        loadAllItems({ active_only: true, low_stock: true }),
        inventoryService.getMembersSummary(),
      ]);
      setItems(allItems.filter((i) => i.tracking_type === 'pool'));
      setCategories(cats);
      setLowStockIds(new Set(lowStock.map((item) => item.id)));
      setMembers(membersRes.members);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load pool items'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadIssuances = useCallback(
    async (itemId: string) => {
      if (issuancesMap[itemId]) return;
      setLoadingIssuancesFor(itemId);
      try {
        const data = await inventoryService.getItemIssuances(itemId, true);
        setIssuancesMap((prev) => ({ ...prev, [itemId]: data }));
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to load issuances'));
      } finally {
        setLoadingIssuancesFor((current) => (current === itemId ? null : current));
      }
    },
    [issuancesMap]
  );

  // After an issue or return, fetch the item's issuances again rather than
  // dropping them: loadIssuances only runs when a card is opened, so an open
  // card left with nothing cached listed no issuances at all (INV2-8).
  const refreshIssuances = useCallback(async (itemId: string) => {
    try {
      const data = await inventoryService.getItemIssuances(itemId, true);
      setIssuancesMap((prev) => ({ ...prev, [itemId]: data }));
    } catch (err: unknown) {
      setIssuancesMap((prev) => {
        const n = { ...prev };
        delete n[itemId];
        return n;
      });
      toast.error(getErrorMessage(err, 'Failed to load issuances'));
    }
  }, []);

  /* Filtering */
  const filtered = items.filter((item) => {
    if (searchQuery && !item.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    if (categoryFilter && item.category_id !== categoryFilter) return false;
    if (lowStockOnly && !lowStockIds.has(item.id)) return false;
    return true;
  });

  const totalOnHand = items.reduce((s, i) => s + onHandQuantity(i), 0);
  const totalIssued = items.reduce((s, i) => s + i.quantity_issued, 0);
  const lowStockCount = items.filter((item) => lowStockIds.has(item.id)).length;

  const openIssueModal = (item: InventoryItem) => {
    setIssueItem(item);
    setIssueUserId('');
    setIssueQty(1);
    setIssueReason('');
    setMemberSearch('');
    allowanceSeq.current += 1;
    setAllowanceCheck(null);
    setIssueOverride(false);
    setIssueModalOpen(true);
  };

  const handleSelectMember = async (userId: string) => {
    const seq = ++allowanceSeq.current;
    setIssueUserId(userId);
    setAllowanceCheck(null);
    if (!issueItem?.category_id) return;
    try {
      const check = await inventoryService.checkAllowance(userId, issueItem.category_id);
      if (seq === allowanceSeq.current) setAllowanceCheck(check);
    } catch {
      // The server still enforces it; the dialog only has nothing to show.
    }
  };

  const handleIssue = async () => {
    if (!issueItem || !issueUserId) return;
    setIssueSubmitting(true);
    try {
      await inventoryService.issueFromPool(
        issueItem.id,
        issueUserId,
        issueQty,
        issueReason.trim() || undefined,
        issueOverride
      );
      toast.success(`Issued ${issueQty} ${issueItem.name}`);
      setIssueModalOpen(false);
      void refreshIssuances(issueItem.id);
      void loadData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Issue failed'));
    } finally {
      setIssueSubmitting(false);
    }
  };

  // Issuances carry only a user id. The summary covers active members, so a
  // holder who has since left falls back to a label rather than a raw id.
  const memberName = (userId: string): string => {
    const m = members.find((x) => x.user_id === userId);
    if (!m) return 'Former member';
    return displayNameOf(m);
  };

  const filteredMembers = members.filter((m) => {
    if (!memberSearch) return true;
    const q = memberSearch.toLowerCase();
    // The legal name too, so a member can be found by either name.
    const name = `${displayNameOf(m)} ${m.full_name ?? ''}`.toLowerCase();
    return name.includes(q) || (m.membership_number ?? '').toLowerCase().includes(q);
  });

  const openReturnModal = (iss: ItemIssuance) => {
    setReturnIssuance(iss);
    setReturnCondition('good');
    setReturnNotes('');
    setReturnQty(iss.quantity_issued);
    setReturnModalOpen(true);
  };

  const handleReturn = async () => {
    if (!returnIssuance) return;
    setReturnSubmitting(true);
    try {
      const returnOpts: { return_condition: string; quantity_returned: number; return_notes?: string } = {
        return_condition: returnCondition,
        quantity_returned: returnQty,
      };
      if (returnNotes.trim()) returnOpts.return_notes = returnNotes.trim();
      await inventoryService.returnToPool(returnIssuance.id, returnOpts);
      toast.success('Item returned to pool');
      setReturnModalOpen(false);
      void refreshIssuances(returnIssuance.item_id);
      void loadData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Return failed'));
    } finally {
      setReturnSubmitting(false);
    }
  };

  const openBulkModal = () => {
    setBulkItemId('');
    setBulkRows([{ userId: '', qty: 1 }]);
    setBulkModalOpen(true);
  };

  const addBulkRow = () => setBulkRows((r) => [...r, { userId: '', qty: 1 }]);

  const removeBulkRow = (idx: number) => setBulkRows((r) => r.filter((_, i) => i !== idx));

  const updateBulkRow = (idx: number, field: 'userId' | 'qty', val: string | number) =>
    setBulkRows((r) => r.map((row, i) => (i === idx ? { ...row, [field]: val, error: undefined } : row)));

  const handleBulkIssue = async () => {
    if (!bulkItemId) return;
    const targets = bulkRows.filter((r) => r.userId).map((r) => ({ user_id: r.userId, quantity: r.qty }));
    if (targets.length === 0) {
      toast.error('Add at least one member');
      return;
    }
    setBulkSubmitting(true);
    try {
      const res = await inventoryService.bulkIssueFromPool(bulkItemId, targets);
      if (res.successful > 0) {
        toast.success(`Issued to ${res.successful} ${res.successful === 1 ? 'member' : 'members'}`);
        if (issuancesMap[bulkItemId]) void refreshIssuances(bulkItemId);
      }
      if (res.failed > 0) {
        // Results come back in the order sent. The members who were refused
        // stay in the dialog with their reasons; the rest leave it, so a
        // second press cannot issue to them again.
        const sent = bulkRows.filter((r) => r.userId);
        setBulkRows(
          sent.flatMap((row, i) => {
            const outcome = res.results[i];
            return outcome && !outcome.success ? [{ ...row, error: outcome.error ?? 'Could not be issued.' }] : [];
          })
        );
        toast.error(`${res.failed} ${res.failed === 1 ? 'member was' : 'members were'} not issued to`);
      } else {
        setBulkModalOpen(false);
      }
      void loadData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Bulk issue failed'));
    } finally {
      setBulkSubmitting(false);
    }
  };

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  // A filter can leave fewer pages than the one being read.
  const currentPage = Math.min(page, pageCount);

  /* Render */
  const catLookup = categoryMap();
  const issueItemOnHand = issueItem ? onHandQuantity(issueItem) : 0;

  // The backend *rejects* an over-allowance issue with a 400 unless
  // override_allowance is set — it does not merely flag it. Mirror its test
  // (max_quantity of -1 means no cap configured) so the dialog can offer the
  // override before the quartermaster hits the error instead of after.
  const issueExceedsAllowance =
    allowanceCheck !== null && allowanceCheck.max_quantity !== -1 && issueQty > allowanceCheck.remaining;

  // A quantity above what is on hand is reported, not quietly lowered to the
  // maximum: lowering it turned a mistyped 25 into issuing the whole shelf.
  const issueQtyError =
    issueQty < 1
      ? 'Enter a quantity of at least 1.'
      : issueQty > issueItemOnHand
        ? `Only ${issueItemOnHand} on hand.`
        : null;
  const returnMax = returnIssuance?.quantity_issued ?? 0;
  const returnQtyError =
    returnQty < 1 ? 'Enter a quantity of at least 1.' : returnQty > returnMax ? `Only ${returnMax} issued.` : null;

  return (
    <div className="max-w-7xl space-y-6 py-6 sm:py-8">
      {/* Header */}
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <h2 className="text-theme-text-primary flex items-center gap-2 text-2xl font-bold">
            <Package size={24} /> Pool Items
          </h2>
          <p className="text-theme-text-muted mt-1 text-sm">
            Quantity-based items issued from shared pools — uniforms, consumables, and supplies.
          </p>
        </div>
        <div className="split-row-aside flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary btn-md flex items-center gap-1"
            onClick={() => void loadData()}
          >
            <RefreshCw size={15} /> Refresh
          </button>
          {!atStation && (
            <button type="button" className="btn-info btn-md flex items-center gap-1" onClick={openBulkModal}>
              <Users size={15} /> Bulk Issue
            </button>
          )}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <SummaryCard
          label="Pool Items"
          value={loadError ? '—' : items.length}
          icon={<Package size={20} className="text-blue-600 dark:text-blue-400" />}
          accent="bg-blue-500/10"
        />
        <SummaryCard
          label="Total On-Hand"
          value={loadError ? '—' : totalOnHand}
          icon={<ArrowDownToLine size={20} className="text-green-700 dark:text-green-400" />}
          accent="bg-green-500/10"
        />
        <SummaryCard
          label="Total Issued"
          value={loadError ? '—' : totalIssued}
          icon={<Users size={20} className="text-indigo-600 dark:text-indigo-400" />}
          accent="bg-indigo-500/10"
        />
        <SummaryCard
          label="Low Stock Alerts"
          value={loadError ? '—' : lowStockCount}
          icon={<AlertTriangle size={20} className="text-amber-700 dark:text-amber-400" />}
          accent="bg-amber-500/10"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="text-theme-text-muted absolute top-1/2 left-3 -translate-y-1/2" />
          <input
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            type="text"
            aria-label="Search pool items..."
            placeholder="Search pool items..."
            className="form-input w-full pl-9"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {/* `form-input` is `w-full`, which in a row claims the whole width and
            leaves the search box beside it a few pixels wide. */}
        <select
          className="form-input sm:w-auto"
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="text-theme-text-secondary mobile-touch-target flex shrink-0 cursor-pointer items-center justify-start gap-2 text-sm whitespace-nowrap">
          <input
            type="checkbox"
            checked={lowStockOnly}
            onChange={(e) => {
              setLowStockOnly(e.target.checked);
              setPage(1);
            }}
            className="form-checkbox"
          />
          Low stock only
        </label>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex justify-center py-16" role="status" aria-live="polite">
          <Loader2 size={28} className="text-theme-text-muted animate-spin" />
        </div>
      ) : loadError ? (
        <LoadErrorAlert message={loadError} onRetry={() => void loadData()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No pool items found"
          description="Clear your filters, or add items with the Pool tracking type from All Items."
        />
      ) : (
        (() => {
          const paginatedItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
          return (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {paginatedItems.map((item) => (
                  <PoolCard
                    key={item.id}
                    item={item}
                    categoryName={catLookup[item.category_id ?? ''] ?? 'Uncategorized'}
                    onIssue={openIssueModal}
                    onReturn={openReturnModal}
                    memberName={memberName}
                    issuances={issuancesMap[item.id]}
                    loadingIssuances={loadingIssuancesFor === item.id}
                    expanded={expandedCard === item.id}
                    onToggle={() => setExpandedCard((prev) => (prev === item.id ? null : item.id))}
                    onLoadIssuances={() => {
                      void loadIssuances(item.id);
                    }}
                  />
                ))}
              </div>
              {(filtered.length > pageSize || page > 1) && (
                <Pagination
                  currentPage={currentPage}
                  totalItems={filtered.length}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(s) => {
                    setPageSize(s);
                    setPage(1);
                  }}
                  pageSizeOptions={[12, 24, 48, 96]}
                  className="mt-4"
                />
              )}
            </>
          );
        })()
      )}

      {/* Quick Issue Modal */}
      <Modal
        isOpen={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        title={`Issue — ${issueItem?.name ?? ''}`}
        size="md"
      >
        <div className="space-y-4">
          {/* Member search */}
          <div>
            <label htmlFor="pool-issue-member" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Member
            </label>
            <input
              id="pool-issue-member"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              type="text"
              className="form-input w-full"
              placeholder="Search members..."
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
            />
            {memberSearch && !issueUserId && (
              <ul className="card mt-1 max-h-40 overflow-y-auto">
                {filteredMembers.slice(0, 20).map((m) => (
                  <li key={m.user_id}>
                    <button
                      type="button"
                      className="hover:bg-theme-surface text-theme-text-primary w-full px-3 py-2 text-left text-sm"
                      onClick={() => void handleSelectMember(m.user_id)}
                    >
                      {displayNameOf(m)}
                      {m.membership_number ? ` (#${m.membership_number})` : ''}
                    </button>
                  </li>
                ))}
                {filteredMembers.length === 0 && (
                  <li className="text-theme-text-muted px-3 py-2 text-sm">No members found</li>
                )}
              </ul>
            )}
            {issueUserId && (
              <div className="text-theme-text-primary mt-1 flex items-center gap-2 text-sm">
                <span>
                  {(() => {
                    const m = members.find((x) => x.user_id === issueUserId);
                    return m ? displayNameOf(m) : issueUserId;
                  })()}
                </span>
                <button
                  type="button"
                  aria-label="Choose a different member"
                  onClick={() => {
                    setIssueUserId('');
                    setAllowanceCheck(null);
                    setIssueOverride(false);
                    setMemberSearch('');
                  }}
                >
                  <X size={14} className="text-theme-text-muted" />
                </button>
              </div>
            )}
          </div>

          {/* Allowance info */}
          {allowanceCheck && (
            <div
              className={`rounded-lg px-3 py-2 text-sm ${issueExceedsAllowance ? 'bg-red-500/10 text-red-700 dark:text-red-400' : 'bg-blue-500/10 text-blue-700 dark:text-blue-400'}`}
            >
              {/* max_quantity -1 is the backend's "no allowance configured"; its
                  period and remaining are placeholders, not figures to show. */}
              {allowanceCheck.max_quantity === -1 ? (
                <>No issuance allowance is set for this category.</>
              ) : (
                <>
                  Allowance: {allowanceCheck.issued_this_period} of {allowanceCheck.max_quantity} used (
                  {PERIOD_LABELS[allowanceCheck.period_type] ?? allowanceCheck.period_type}). {allowanceCheck.remaining}{' '}
                  remaining.
                </>
              )}
              {issueExceedsAllowance && (
                <>
                  {' '}
                  Issuing {issueQty} would exceed it — check <strong>Override allowance</strong> to issue anyway.
                </>
              )}
            </div>
          )}

          {issueExceedsAllowance && (
            <label className="text-theme-text-primary flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={issueOverride}
                onChange={(e) => setIssueOverride(e.target.checked)}
              />
              <span>Override allowance</span>
            </label>
          )}

          {/* Quantity */}
          <div>
            <label htmlFor="pool-issue-qty" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Quantity (max {issueItemOnHand})
            </label>
            <input
              inputMode="decimal"
              id="pool-issue-qty"
              type="number"
              min={1}
              max={issueItemOnHand}
              className="form-input w-full"
              value={issueQty}
              onChange={(e) => setIssueQty(Number(e.target.value) || 0)}
              aria-invalid={issueQtyError !== null}
              aria-describedby={issueQtyError ? 'pool-issue-qty-error' : undefined}
            />
            {issueQtyError && (
              <p id="pool-issue-qty-error" role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">
                {issueQtyError}
              </p>
            )}
          </div>

          {/* Reason */}
          <div>
            <label htmlFor="pool-issue-reason" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Reason (optional)
            </label>
            <input
              id="pool-issue-reason"
              type="text"
              className="form-input w-full"
              placeholder="e.g. Annual uniform issue"
              value={issueReason}
              onChange={(e) => setIssueReason(e.target.value)}
            />
          </div>

          {/* Submit */}
          <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
            <button type="button" className="btn-secondary btn-md" onClick={() => setIssueModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-info btn-md flex items-center justify-center gap-1 disabled:opacity-50"
              // The server refuses an over-allowance issue unless it is
              // overridden, so wait for the override rather than send it.
              disabled={
                !issueUserId || issueQtyError !== null || (issueExceedsAllowance && !issueOverride) || issueSubmitting
              }
              onClick={() => void handleIssue()}
            >
              {issueSubmitting && <Loader2 size={14} className="animate-spin" />}
              Issue
            </button>
          </div>
        </div>
      </Modal>

      {/* Return Modal */}
      <Modal isOpen={returnModalOpen} onClose={() => setReturnModalOpen(false)} title="Return to Pool" size="sm">
        <div className="space-y-4">
          {returnIssuance && (
            <p className="text-theme-text-secondary text-sm">
              Returning from{' '}
              <span className="text-theme-text-primary font-medium">{memberName(returnIssuance.user_id)}</span>
            </p>
          )}
          <div>
            <label htmlFor="pool-return-qty" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Quantity to return (max {returnMax})
            </label>
            <input
              inputMode="decimal"
              id="pool-return-qty"
              type="number"
              min={1}
              max={returnMax}
              className="form-input w-full"
              value={returnQty}
              onChange={(e) => setReturnQty(Number(e.target.value) || 0)}
              aria-invalid={returnQtyError !== null}
              aria-describedby={returnQtyError ? 'pool-return-qty-error' : undefined}
            />
            {returnQtyError && (
              <p id="pool-return-qty-error" role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">
                {returnQtyError}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="pool-return-condition" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Condition
            </label>
            <select
              id="pool-return-condition"
              className="form-input w-full"
              value={returnCondition}
              onChange={(e) => setReturnCondition(e.target.value)}
            >
              {RETURN_CONDITION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pool-return-notes" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Notes (optional)
            </label>
            <input
              id="pool-return-notes"
              type="text"
              className="form-input w-full"
              value={returnNotes}
              onChange={(e) => setReturnNotes(e.target.value)}
            />
          </div>
          <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
            <button type="button" className="btn-secondary btn-md" onClick={() => setReturnModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-info btn-md flex items-center justify-center gap-1 disabled:opacity-50"
              disabled={returnQtyError !== null || returnSubmitting}
              onClick={() => void handleReturn()}
            >
              {returnSubmitting && <Loader2 size={14} className="animate-spin" />}
              Return
            </button>
          </div>
        </div>
      </Modal>

      {/* Bulk Issue Modal */}
      <Modal isOpen={bulkModalOpen} onClose={() => setBulkModalOpen(false)} title="Bulk Issue" size="lg">
        <div className="space-y-4">
          {/* Item select */}
          <div>
            <label htmlFor="pool-bulk-item" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Pool Item
            </label>
            <select
              id="pool-bulk-item"
              className="form-input w-full"
              value={bulkItemId}
              onChange={(e) => setBulkItemId(e.target.value)}
            >
              <option value="">Select an item...</option>
              {items
                .filter((i) => onHandQuantity(i) > 0)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({onHandQuantity(i)} available)
                  </option>
                ))}
            </select>
          </div>

          {/* Member rows */}
          <div role="group" aria-label="Recipients">
            <span className="text-theme-text-secondary mb-1 block text-sm font-medium">Recipients</span>
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {bulkRows.map((row, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <select
                      className="form-input flex-1"
                      aria-label={`Recipient ${idx + 1}`}
                      value={row.userId}
                      onChange={(e) => updateBulkRow(idx, 'userId', e.target.value)}
                    >
                      <option value="">Select member...</option>
                      {members.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {displayNameOf(m)}
                        </option>
                      ))}
                    </select>
                    <input
                      inputMode="decimal"
                      type="number"
                      min={1}
                      className="form-input w-20"
                      aria-label={`Quantity for recipient ${idx + 1}`}
                      value={row.qty}
                      onChange={(e) => updateBulkRow(idx, 'qty', Math.max(1, Number(e.target.value) || 1))}
                    />
                    {bulkRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeBulkRow(idx)}
                        aria-label={`Remove recipient ${idx + 1}`}
                        className="text-theme-text-muted hover:text-red-500"
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                  {row.error && (
                    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                      {row.error}
                    </p>
                  )}
                </div>
              ))}
            </div>
            <button
              type="button"
              className="mt-2 flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400"
              onClick={addBulkRow}
            >
              <Plus size={14} /> Add recipient
            </button>
          </div>

          {/* Submit */}
          <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
            <button type="button" className="btn-secondary btn-md" onClick={() => setBulkModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-info btn-md flex items-center justify-center gap-1 disabled:opacity-50"
              disabled={!bulkItemId || bulkRows.every((r) => !r.userId) || bulkSubmitting}
              onClick={() => void handleBulkIssue()}
            >
              {bulkSubmitting && <Loader2 size={14} className="animate-spin" />}
              Issue to All
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default PoolItemsPage;
