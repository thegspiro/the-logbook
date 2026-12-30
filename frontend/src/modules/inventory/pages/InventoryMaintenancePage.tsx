/**
 * InventoryMaintenancePage — Maintenance tracking for inventory items.
 * Shows items due for inspection/maintenance, maintenance history,
 * and provides a modal to log new maintenance records.
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  Wrench,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Calendar,
  Loader2,
  ChevronRight,
} from 'lucide-react';
import { inventoryService } from '../../../services/api';
import type { InventoryCategory, InventoryItem, MaintenanceRecord, MaintenanceRecordCreate } from '../types';
import { getConditionColor } from '../types';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import { ITEM_CONDITION_OPTIONS } from '../../../constants/enums';
import { Modal } from '../../../components/Modal';
import { formatCurrency } from '../../../utils/currencyFormatting';
import { LoadErrorAlert } from '../components/LoadErrorAlert';
import { loadAllItems } from '../utils/loadAllItems';
import { useTimezone } from '../../../hooks/useTimezone';
import toast from 'react-hot-toast';
import { formatDate, formatNumber, getTodayLocalDate } from '../../../utils/dateFormatting';

const MAINTENANCE_TYPES = [
  { value: 'inspection', label: 'Inspection' },
  { value: 'repair', label: 'Repair' },
  { value: 'cleaning', label: 'Cleaning' },
  { value: 'calibration', label: 'Calibration' },
  { value: 'replacement', label: 'Replacement' },
  { value: 'upgrade', label: 'Upgrade' },
] as const;

/**
 * Mirrors `INSPECTION_MAINTENANCE_TYPES` in backend `schemas/inventory.py`.
 * The two closing actions split the open records along this line: "Complete
 * work" carries no pass/fail result, and completing an inspection record moves
 * the item's inspection clock, so it closes only non-inspections; "Record
 * inspection" closes only inspections (INV-17).
 */
const INSPECTION_TYPES = new Set(['inspection', 'routine_inspection', 'advanced_inspection', 'independent_inspection']);

const inputCls = 'form-input w-full';
const labelCls = 'form-label';
const thCls = 'px-3 py-2 text-xs font-medium text-theme-text-muted';

/**
 * Calendar days from `today` (the department's date, "YYYY-MM-DD") to an
 * inspection due date. `next_inspection_due` is a date, not an instant: read
 * as UTC midnight and measured from the clock, an inspection due tomorrow
 * read "Due today" from 7 PM the evening before in US Eastern.
 */
function daysUntilDue(nextDue: string | undefined, today: string): number | null {
  if (!nextDue) return null;
  return Math.round((Date.parse(`${nextDue.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

function getDueColor(days: number | null): string {
  if (days === null) return 'text-theme-text-muted';
  if (days < 0) return 'text-red-600 dark:text-red-400 font-semibold';
  if (days <= 7) return 'text-orange-700 dark:text-orange-400 font-medium';
  if (days <= 30) return 'text-yellow-700 dark:text-yellow-400';
  return 'text-theme-text-secondary';
}

function getDueLabel(days: number | null): string {
  if (days === null) return '--';
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return 'Due today';
  return `${days}d`;
}

/**
 * Why a never-inspected item is listed: its own interval, or else its
 * category's "requires maintenance" setting (the two conditions the
 * never-inspected endpoint selects on).
 */
function inspectionReason(item: InventoryItem, category: InventoryCategory | undefined): string {
  if (item.inspection_interval_days && item.inspection_interval_days > 0) {
    const days = item.inspection_interval_days;
    return `Every ${formatNumber(days)} day${days === 1 ? '' : 's'}`;
  }
  return category ? `${category.name} requires maintenance` : 'Category requires maintenance';
}

function openRecordLabel(record: MaintenanceRecord | undefined, tz: string): string {
  if (!record) return '';
  const type = record.maintenance_type.replace(/_/g, ' ');
  const when = record.scheduled_date ? `due ${formatDate(record.scheduled_date, tz)}` : 'unscheduled';
  return record.description ? `${type} (${when}): ${record.description}` : `${type} (${when})`;
}

const INITIAL_FORM = {
  operation: 'schedule' as 'schedule' | 'repair' | 'inspection' | 'complete',
  maintenance_type: 'inspection',
  description: '',
  scheduled_date: '',
  is_completed: false,
  completed_date: '',
  passed: '' as '' | 'pass' | 'fail',
  condition_after: '',
  next_due_date: '',
  cost: '',
  vendor_name: '',
  notes: '',
};

const InventoryMaintenancePage: React.FC = () => {
  const tz = useTimezone();
  const [dueItems, setDueItems] = useState<InventoryItem[]>([]);
  const [inMaintenanceItems, setInMaintenanceItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'due' | 'never' | 'history'>('due');
  const [neverInspected, setNeverInspected] = useState<InventoryItem[]>([]);
  // Loaded after the due list, so it has a state of its own: without one the
  // tab read "Every item that needs inspecting has had one." while the request
  // was in flight, and for good after it failed.
  const [neverStatus, setNeverStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [categoriesById, setCategoriesById] = useState<Map<string, InventoryCategory>>(new Map());
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [history, setHistory] = useState<MaintenanceRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [modalItem, setModalItem] = useState<InventoryItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [completedItem, setCompletedItem] = useState<InventoryItem | null>(null);
  const [formData, setFormData] = useState(INITIAL_FORM);
  // INV-17: the open record "Complete work" or "Record inspection" closes.
  // null while loading; the officer cannot save until it has loaded, or the
  // old behaviour (a second, completed record beside the still-open one) would
  // come back on a slow network.
  const [openRecords, setOpenRecords] = useState<MaintenanceRecord[] | null>(null);
  const [openRecordsFailed, setOpenRecordsFailed] = useState(false);
  const [closingRecordId, setClosingRecordId] = useState('');

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [dueRes, maintRes] = await Promise.all([
        inventoryService.getMaintenanceDueItems(90),
        loadAllItems({ status: 'in_maintenance' }),
      ]);
      setDueItems(dueRes);
      setInMaintenanceItems(maintRes);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load maintenance data'));
    } finally {
      setIsLoading(false);
    }
    // Loaded apart from the due list so a failure here cannot blank it. The
    // categories name the Category column on both tabs (the item response
    // carries only category_id).
    setNeverStatus('loading');
    const [neverRes, categoriesRes] = await Promise.allSettled([
      inventoryService.getNeverInspectedItems(),
      inventoryService.getCategories(undefined, false),
    ]);
    if (neverRes.status === 'fulfilled') {
      setNeverInspected(neverRes.value);
      setNeverStatus('loaded');
    } else {
      toast.error(getErrorMessage(neverRes.reason, 'Failed to load items never inspected'));
      setNeverStatus('failed');
    }
    if (categoriesRes.status === 'fulfilled') {
      setCategoriesById(new Map(categoriesRes.value.map((c) => [c.id, c])));
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Only the latest item's history may land: a slower response for the item
  // picked before would otherwise list its records under this item's name.
  const historySeq = useRef(0);
  const loadHistory = useCallback(async (item: InventoryItem) => {
    const seq = ++historySeq.current;
    setSelectedItem(item);
    setActiveTab('history');
    setHistoryLoading(true);
    setHistoryError(null);
    setHistory([]);
    try {
      const records = await inventoryService.getItemMaintenanceHistory(item.id);
      if (seq === historySeq.current) setHistory(records);
    } catch (err: unknown) {
      if (seq === historySeq.current) setHistoryError(getErrorMessage(err, 'Failed to load maintenance history'));
    } finally {
      if (seq === historySeq.current) setHistoryLoading(false);
    }
  }, []);

  const today = getTodayLocalDate(tz);
  // Combine due + in-maintenance items, deduplicate, sort by urgency
  const allDueItems = (() => {
    const seen = new Set(dueItems.map((i) => i.id));
    const combined = [...dueItems, ...inMaintenanceItems.filter((i) => !seen.has(i.id))];
    return combined.sort((a, b) => {
      const ad = daysUntilDue(a.next_inspection_due, today),
        bd = daysUntilDue(b.next_inspection_due, today);
      if (ad === null && bd === null) return 0;
      if (ad === null) return 1;
      if (bd === null) return -1;
      return ad - bd;
    });
  })();

  const overdueCount = allDueItems.filter((i) => (daysUntilDue(i.next_inspection_due, today) ?? 1) < 0).length;
  const dueWithin30 = allDueItems.filter((i) => {
    const d = daysUntilDue(i.next_inspection_due, today);
    return d !== null && d >= 0 && d <= 30;
  }).length;

  const openModal = useCallback((item: InventoryItem) => {
    setModalItem(item);
    setFormData({ ...INITIAL_FORM, condition_after: item.condition || '' });
  }, []);

  /**
   * "+ Add Record" on an item's inspections tab names the item it came from.
   *
   * Fetched by id rather than looked up in the lists above: this page loads
   * what is due within 90 days plus what is in maintenance, and an item whose
   * next inspection is further out — or which has none — is in neither. The
   * link would otherwise land on a generic page with nothing selected, which
   * is what it did before the path was corrected.
   *
   * The parameter is consumed on success so closing the dialog and pressing
   * Back does not reopen it; an id that resolves to nothing is a no-op, not an
   * error.
   */
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedItemId = searchParams.get('item');
  const openModalRef = useRef(openModal);
  openModalRef.current = openModal;

  useEffect(() => {
    if (!requestedItemId) return;
    let cancelled = false;
    void (async () => {
      try {
        const item = await inventoryService.getItem(requestedItemId);
        if (cancelled) return;
        openModalRef.current(item);
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.delete('item');
            return next;
          },
          { replace: true }
        );
      } catch (err: unknown) {
        if (cancelled) return;
        // A 404 is the expected case and stays silent: the item may have been
        // retired between the link being rendered and followed, and a working
        // page beats an error about a record nobody holds. Anything else —
        // offline, a 403, a 500 — is an operational failure, and swallowing it
        // leaves the officer on a generic page with no form, no explanation
        // and no retry, since the parameter is unchanged and this effect will
        // not run again during the visit.
        if (toAppError(err).status !== 404) {
          toast.error(getErrorMessage(err, 'Could not open the linked item'));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestedItemId, setSearchParams]);

  const inspecting = formData.operation === 'inspection';
  const closesOpenRecord = modalItem !== null && (formData.operation === 'complete' || inspecting);
  const modalItemId = modalItem?.id;
  useEffect(() => {
    if (!closesOpenRecord || !modalItemId) return;
    let cancelled = false;
    setOpenRecords(null);
    setOpenRecordsFailed(false);
    setClosingRecordId('');
    void (async () => {
      try {
        const records = (await inventoryService.getOpenMaintenanceRecords(modalItemId)).filter(
          (record) => INSPECTION_TYPES.has(record.maintenance_type) === inspecting
        );
        if (cancelled) return;
        setOpenRecords(records);
        // The server returns them oldest first; the earliest is the default.
        setClosingRecordId(records[0]?.id ?? '');
      } catch (err: unknown) {
        if (cancelled) return;
        setOpenRecordsFailed(true);
        toast.error(
          getErrorMessage(
            err,
            inspecting
              ? "Could not load this item's scheduled inspections"
              : "Could not load this item's open maintenance"
          )
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [closesOpenRecord, inspecting, modalItemId]);

  const offerReturnToService = async (itemId: string) => {
    try {
      const updated = await inventoryService.getItem(itemId);
      if (updated.status === 'in_maintenance') setCompletedItem(updated);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Record saved, but the item status could not be refreshed'));
    }
  };

  const handleSave = async () => {
    if (!modalItem) return;
    if (!formData.description.trim()) {
      toast.error(formData.operation === 'complete' ? 'Performed work is required' : 'Task description is required');
      return;
    }
    if (formData.operation === 'schedule' && !formData.scheduled_date) {
      toast.error('Due date is required for scheduled work');
      return;
    }
    if (formData.operation === 'complete' && !formData.completed_date) {
      toast.error('Completion date is required');
      return;
    }
    if (formData.operation === 'complete' && (!formData.vendor_name.trim() || !formData.condition_after)) {
      toast.error('Technician/vendor and condition after work are required');
      return;
    }
    if (formData.operation === 'inspection' && !formData.passed) {
      toast.error('Select a pass/fail result');
      return;
    }
    const closing = closesOpenRecord ? (openRecords ?? []).find((record) => record.id === closingRecordId) : undefined;
    setIsSaving(true);
    try {
      if (closing && formData.operation === 'inspection') {
        // Close the scheduled inspection rather than recording a second one
        // beside it, which left the scheduled one open forever (INV-17). The
        // server moves the inspection clock and quarantines a failed item
        // exactly as it does for a newly recorded inspection.
        const passed = formData.passed === 'pass';
        const update: Partial<MaintenanceRecordCreate> = {
          is_completed: true,
          completed_date: formData.completed_date,
          passed,
          notes: [closing.notes, `Inspection notes: ${formData.description.trim()}`, formData.notes.trim()]
            .filter(Boolean)
            .join('\n'),
        };
        if (formData.condition_after) update.condition_after = formData.condition_after;
        await inventoryService.updateMaintenanceRecord(modalItem.id, closing.id, update);
        toast.success('Inspection recorded');
        if (passed) await offerReturnToService(modalItem.id);
        setModalItem(null);
        void loadData();
        if (selectedItem?.id === modalItem.id) void loadHistory(modalItem);
        return;
      }
      if (closing) {
        // Close the open record rather than logging a second, completed one
        // beside it — which left the original open forever (INV-17). Its task
        // description stays; the performed work joins its notes.
        const update: Partial<MaintenanceRecordCreate> = {
          is_completed: true,
          completed_date: formData.completed_date,
          condition_after: formData.condition_after,
          vendor_name: formData.vendor_name.trim(),
          notes: [closing.notes, `Work performed: ${formData.description.trim()}`, formData.notes.trim()]
            .filter(Boolean)
            .join('\n'),
        };
        if (formData.next_due_date) update.next_due_date = formData.next_due_date;
        if (formData.cost) update.cost = Number(formData.cost);
        await inventoryService.updateMaintenanceRecord(modalItem.id, closing.id, update);
        toast.success('Maintenance record completed');
        await offerReturnToService(modalItem.id);
        setModalItem(null);
        void loadData();
        if (selectedItem?.id === modalItem.id) void loadHistory(modalItem);
        return;
      }
      const payload: MaintenanceRecordCreate = {
        item_id: modalItem.id,
        maintenance_type:
          formData.operation === 'repair' || formData.operation === 'complete'
            ? 'repair'
            : formData.operation === 'inspection'
              ? 'inspection'
              : formData.maintenance_type,
        is_completed: formData.operation === 'inspection' || formData.operation === 'complete',
      };
      if (formData.operation === 'inspection') payload.passed = formData.passed === 'pass';
      payload.description = formData.description.trim();
      if (formData.condition_after) payload.condition_after = formData.condition_after;
      if (formData.completed_date) payload.completed_date = formData.completed_date;
      if (formData.scheduled_date) payload.scheduled_date = formData.scheduled_date;
      if (formData.next_due_date) payload.next_due_date = formData.next_due_date;
      if (formData.cost) payload.cost = Number(formData.cost);
      if (formData.vendor_name.trim()) payload.vendor_name = formData.vendor_name.trim();
      if (formData.notes.trim()) payload.notes = formData.notes.trim();
      await inventoryService.createMaintenanceRecord(payload);
      toast.success('Maintenance record saved');
      if (formData.operation === 'complete' || (formData.operation === 'inspection' && formData.passed === 'pass')) {
        await offerReturnToService(modalItem.id);
      }
      setModalItem(null);
      void loadData();
      if (selectedItem?.id === modalItem.id) void loadHistory(modalItem);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save maintenance record'));
    } finally {
      setIsSaving(false);
    }
  };

  const returnToService = async () => {
    if (!completedItem) return;
    try {
      await inventoryService.updateItem(completedItem.id, { status: 'available' });
      toast.success(`${completedItem.name} returned to service`);
      setCompletedItem(null);
      void loadData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to return item to service'));
    }
  };

  const setField = <K extends keyof typeof INITIAL_FORM>(field: K, value: (typeof INITIAL_FORM)[K]) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const tabCls = (active: boolean) =>
    `touch:min-h-11 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${active ? 'border-orange-500 text-orange-700 dark:text-orange-400' : 'border-transparent text-theme-text-muted hover:text-theme-text-primary'}`;

  return (
    <div className="max-w-5xl space-y-6 py-6 sm:py-8">
      {/* Header */}
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main flex items-center gap-3">
          <div className="shrink-0 rounded-lg bg-orange-500/10 p-2">
            <Wrench className="h-6 w-6 text-orange-700 dark:text-orange-400" />
          </div>
          <div>
            <h2 className="text-theme-text-primary text-2xl font-bold">Maintenance &amp; Inspections</h2>
            <p className="text-theme-text-secondary mt-0.5 text-sm">
              Track due items, log records, and schedule inspections
            </p>
          </div>
        </div>
        <button
          onClick={() => void loadData()}
          className="split-row-aside btn-secondary btn-md flex shrink-0 items-center gap-2 self-start sm:self-auto"
          disabled={isLoading}
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card-secondary flex items-center gap-3 p-4">
          <div className="rounded-lg bg-yellow-500/10 p-2">
            <Clock className="h-5 w-5 text-yellow-700 dark:text-yellow-400" />
          </div>
          <div>
            <p className="text-theme-text-primary text-2xl font-bold">{loadError ? '—' : dueWithin30}</p>
            <p className="text-theme-text-muted text-xs">Due within 30 days</p>
          </div>
        </div>
        <div className="card-secondary flex items-center gap-3 p-4">
          <div className="rounded-lg bg-red-500/10 p-2">
            <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
          </div>
          <div>
            <p className="text-theme-text-primary text-2xl font-bold">{loadError ? '—' : overdueCount}</p>
            <p className="text-theme-text-muted text-xs">Overdue</p>
          </div>
        </div>
        <div className="card-secondary flex items-center gap-3 p-4">
          <div className="rounded-lg bg-orange-500/10 p-2">
            <Wrench className="h-5 w-5 text-orange-700 dark:text-orange-400" />
          </div>
          <div>
            <p className="text-theme-text-primary text-2xl font-bold">{loadError ? '—' : inMaintenanceItems.length}</p>
            <p className="text-theme-text-muted text-xs">In Maintenance</p>
          </div>
        </div>
      </div>

      {/* Tabs. Three no longer fit a 320px screen; the row scrolls sideways
          instead, and says so to the mobile reflow checks. */}
      <div className="tab-scroll" data-mobile-scroll-region aria-label="Maintenance views">
        <button onClick={() => setActiveTab('due')} className={tabCls(activeTab === 'due')}>
          Due Items{loadError ? '' : ` (${allDueItems.length})`}
        </button>
        <button onClick={() => setActiveTab('never')} className={tabCls(activeTab === 'never')}>
          Never Inspected{neverStatus === 'loaded' ? ` (${neverInspected.length})` : ''}
        </button>
        <button onClick={() => setActiveTab('history')} className={tabCls(activeTab === 'history')}>
          Maintenance History
          {selectedItem && <span className="text-theme-text-muted ml-1 text-xs">— {selectedItem.name}</span>}
        </button>
      </div>

      {/* Tab Content */}
      {isLoading ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      ) : activeTab === 'due' ? (
        loadError ? (
          <LoadErrorAlert message={loadError} onRetry={() => void loadData()} />
        ) : allDueItems.length === 0 ? (
          <div className="py-16 text-center">
            <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-emerald-500" />
            <p className="text-theme-text-muted">No items due for maintenance.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            {/* Single responsive table: a table on >=md, stacked cards below. */}
            <table className="rwd-table w-full text-sm">
              <thead>
                <tr className="border-theme-surface-border border-b text-left">
                  {[
                    'Item Name',
                    'Category',
                    'Last Inspection',
                    'Next Due',
                    'Days Until Due',
                    'Condition',
                    'Action',
                  ].map((h) => (
                    <th key={h} className={thCls}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allDueItems.map((item) => {
                  const days = daysUntilDue(item.next_inspection_due, today);
                  return (
                    <tr
                      key={item.id}
                      className="border-theme-surface-border hover:bg-theme-surface-hover border-b transition-colors"
                    >
                      <td data-label="Item Name" className="px-3 py-3">
                        <div className="min-w-0">
                          <button
                            onClick={() => void loadHistory(item)}
                            className="text-theme-text-primary touch:min-h-11 flex items-center gap-1 text-left font-medium hover:underline"
                          >
                            {item.name}
                            <ChevronRight className="text-theme-text-muted h-3 w-3" />
                          </button>
                          {item.serial_number && (
                            <span className="text-theme-text-muted block text-xs">SN: {item.serial_number}</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Category" className="text-theme-text-secondary px-3 py-3">
                        {(item.category_id && categoriesById.get(item.category_id)?.name) || '--'}
                      </td>
                      <td data-label="Last Inspection" className="text-theme-text-secondary px-3 py-3">
                        {item.last_inspection_date ? formatDate(item.last_inspection_date, tz) : '--'}
                      </td>
                      <td data-label="Next Due" className="text-theme-text-secondary px-3 py-3">
                        {item.next_inspection_due ? formatDate(item.next_inspection_due, tz) : '--'}
                      </td>
                      <td data-label="Days Until Due" className={`px-3 py-3 ${getDueColor(days)}`}>
                        {getDueLabel(days)}
                      </td>
                      <td
                        data-label="Condition"
                        className={`px-3 py-3 capitalize ${getConditionColor(item.condition)}`}
                      >
                        {item.condition?.replace(/_/g, ' ') ?? '--'}
                      </td>
                      <td data-label="" className="px-3 py-3">
                        <button onClick={() => openModal(item)} className="btn-info btn-sm">
                          Log Maintenance
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'never' ? (
        neverStatus === 'loading' ? (
          <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
            <span className="sr-only">Loading items never inspected</span>
          </div>
        ) : neverStatus === 'failed' ? (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <p>Could not load the items never inspected, so this list may be incomplete.</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
              Try again
            </button>
          </div>
        ) : neverInspected.length === 0 ? (
          <div className="py-16 text-center">
            <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-emerald-500" />
            <p className="text-theme-text-muted">Every item that needs inspecting has had one.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-theme-text-muted text-sm">
              These items need inspecting but have no inspection on record, so they have no due date and do not appear
              under Due Items. Log their first inspection to start the schedule.
            </p>
            {/* Five columns need ~530px; a card beside the side navigation on
                an iPad in portrait is ~500px, so this reflows on the card's
                width, not the viewport's (CLAUDE.md pitfall #39). */}
            <div className="rwd-table-container overflow-x-auto">
              <table className="rwd-table rwd-table-wide w-full text-sm">
                <thead>
                  <tr className="border-theme-surface-border border-b text-left">
                    {['Item Name', 'Category', 'Inspection Needed', 'Condition', 'Action'].map((h) => (
                      <th key={h} className={thCls}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {neverInspected.map((item) => {
                    const category = item.category_id ? categoriesById.get(item.category_id) : undefined;
                    return (
                      <tr
                        key={item.id}
                        className="border-theme-surface-border hover:bg-theme-surface-hover border-b transition-colors"
                      >
                        <td data-label="Item Name" className="px-3 py-3">
                          <div className="min-w-0">
                            <button
                              onClick={() => void loadHistory(item)}
                              className="text-theme-text-primary touch:min-h-11 flex items-center gap-1 text-left font-medium hover:underline"
                            >
                              {item.name}
                              <ChevronRight className="text-theme-text-muted h-3 w-3" />
                            </button>
                            {item.serial_number && (
                              <span className="text-theme-text-muted block text-xs break-all">
                                SN: {item.serial_number}
                              </span>
                            )}
                          </div>
                        </td>
                        <td data-label="Category" className="text-theme-text-secondary px-3 py-3">
                          {category?.name ?? '--'}
                        </td>
                        <td data-label="Inspection Needed" className="text-theme-text-secondary px-3 py-3">
                          {inspectionReason(item, category)}
                        </td>
                        <td
                          data-label="Condition"
                          className={`px-3 py-3 capitalize ${getConditionColor(item.condition)}`}
                        >
                          {item.condition?.replace(/_/g, ' ') ?? '--'}
                        </td>
                        <td data-label="" className="px-3 py-3">
                          <button onClick={() => openModal(item)} className="btn-info btn-sm">
                            Log Maintenance
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : !selectedItem ? (
        <div className="py-16 text-center">
          <Calendar className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-muted">
            Select an item from the Due Items tab to view its maintenance history.
          </p>
        </div>
      ) : historyLoading ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      ) : historyError ? (
        <LoadErrorAlert message={historyError} onRetry={() => void loadHistory(selectedItem)} />
      ) : history.length === 0 ? (
        <div className="py-16 text-center">
          <Wrench className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-muted">No maintenance records for {selectedItem.name}.</p>
          <button onClick={() => openModal(selectedItem)} className="btn-info btn-md mt-4">
            Log First Maintenance
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-theme-text-primary text-sm font-medium">
              {selectedItem.name} — {history.length} record{history.length !== 1 ? 's' : ''}
            </h3>
            <button onClick={() => openModal(selectedItem)} className="btn-info btn-sm">
              Log Maintenance
            </button>
          </div>
          {history.map((rec) => (
            <div key={rec.id} className="card-secondary flex items-start gap-3 p-4">
              <div
                className={`mt-0.5 rounded-full p-1.5 ${
                  rec.passed === true
                    ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400'
                    : rec.passed === false
                      ? 'bg-red-500/10 text-red-700 dark:text-red-400'
                      : 'bg-theme-surface-hover text-theme-text-muted'
                }`}
              >
                {rec.passed === true ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : rec.passed === false ? (
                  <XCircle className="h-4 w-4" />
                ) : (
                  <Wrench className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-theme-text-primary text-sm font-medium capitalize">
                    {rec.maintenance_type.replace(/_/g, ' ')}
                  </span>
                  {rec.passed === true && (
                    <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-800 dark:text-emerald-400">
                      Passed
                    </span>
                  )}
                  {rec.passed === false && (
                    <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                      Failed
                    </span>
                  )}
                  {!rec.is_completed && (
                    <span className="rounded-full bg-orange-500/10 px-2 py-0.5 text-xs text-orange-800 dark:text-orange-400">
                      {rec.scheduled_date ? 'Scheduled' : 'Open'}
                    </span>
                  )}
                </div>
                <div className="text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  {!rec.is_completed && rec.scheduled_date && <span>Due: {formatDate(rec.scheduled_date, tz)}</span>}
                  {rec.completed_date && (
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatDate(rec.completed_date, tz)}
                    </span>
                  )}
                  {rec.performed_by_name && <span>By: {rec.performed_by_name}</span>}
                  {rec.next_due_date && <span>Next due: {formatDate(rec.next_due_date, tz)}</span>}
                  {rec.cost != null && Number(rec.cost) > 0 && <span>{formatCurrency(Number(rec.cost))}</span>}
                  {rec.vendor_name && <span>Vendor: {rec.vendor_name}</span>}
                </div>
                {rec.description && <p className="text-theme-text-secondary mt-1 text-xs">{rec.description}</p>}
                {rec.notes && <p className="text-theme-text-muted mt-1 text-xs italic">{rec.notes}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Log Maintenance Modal */}
      <Modal
        isOpen={modalItem !== null}
        onClose={() => setModalItem(null)}
        title={`Log Maintenance — ${modalItem?.name ?? ''}`}
        size="lg"
        footer={
          <div className="flex flex-col-reverse items-stretch justify-end gap-2 sm:flex-row sm:items-center sm:gap-3">
            <button onClick={() => setModalItem(null)} className="btn-secondary btn-md">
              Cancel
            </button>
            <button
              onClick={() => void handleSave()}
              disabled={isSaving || (closesOpenRecord && openRecords === null)}
              className="btn-info btn-md flex items-center justify-center gap-2"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />} Save Record
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <fieldset>
            <legend className={labelCls}>Action *</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ['schedule', 'Schedule maintenance'],
                  ['repair', 'Open repair'],
                  ['inspection', 'Record inspection'],
                  ['complete', 'Complete work'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={formData.operation === value}
                  className={formData.operation === value ? 'btn-info btn-sm' : 'btn-secondary btn-sm'}
                  onClick={() =>
                    setFormData((prev) => ({
                      ...INITIAL_FORM,
                      operation: value,
                      condition_after: prev.condition_after,
                      // Today in the department's zone: the UTC date is already
                      // tomorrow from 7 PM Central, which dated the work a day late.
                      completed_date: value === 'complete' || value === 'inspection' ? getTodayLocalDate(tz) : '',
                    }))
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          {closesOpenRecord &&
            (openRecords === null ? (
              <p className="text-theme-text-muted text-sm" role="status">
                {openRecordsFailed
                  ? inspecting
                    ? "This item's scheduled inspections could not be loaded. Close this form and try again."
                    : "This item's open maintenance could not be loaded. Close this form and try again."
                  : inspecting
                    ? 'Checking for a scheduled inspection on this item…'
                    : 'Checking for open maintenance on this item…'}
              </p>
            ) : openRecords.length === 0 ? (
              <p className="text-theme-text-secondary text-sm">
                {inspecting
                  ? 'This item has no scheduled inspection open, so this records a new, completed inspection.'
                  : 'This item has no open maintenance, so this logs the work as a new, completed record.'}
              </p>
            ) : openRecords.length === 1 ? (
              <p className="text-theme-text-secondary text-sm">
                {inspecting
                  ? `This closes the scheduled ${openRecordLabel(openRecords[0], tz)} rather than recording a new inspection.`
                  : `This completes the open ${openRecordLabel(openRecords[0], tz)} rather than logging a new record.`}
              </p>
            ) : (
              <div>
                <label htmlFor="maintenance-closing-record" className={labelCls}>
                  {inspecting ? 'Scheduled inspection being recorded *' : 'Open record being completed *'}
                </label>
                <select
                  id="maintenance-closing-record"
                  value={closingRecordId}
                  onChange={(e) => setClosingRecordId(e.target.value)}
                  className={inputCls}
                  aria-describedby="maintenance-closing-record-hint"
                >
                  {openRecords.map((record) => (
                    <option key={record.id} value={record.id}>
                      {openRecordLabel(record, tz)}
                    </option>
                  ))}
                </select>
                <p id="maintenance-closing-record-hint" className="text-theme-text-muted mt-1 text-xs">
                  This item has {openRecords.length} open {inspecting ? 'scheduled inspections' : 'records'}. The
                  earliest is selected; the others stay open.
                </p>
              </div>
            ))}

          {formData.operation === 'schedule' && (
            <div>
              <label htmlFor="maintenance-due-date" className={labelCls}>
                Due Date *
              </label>
              <input
                id="maintenance-due-date"
                type="date"
                value={formData.scheduled_date}
                onChange={(e) => setField('scheduled_date', e.target.value)}
                className={inputCls}
              />
            </div>
          )}
          {formData.operation === 'schedule' && (
            <div>
              <label htmlFor="maintenance-type" className={labelCls}>
                Maintenance Type *
              </label>
              <select
                id="maintenance-type"
                value={formData.maintenance_type}
                onChange={(e) => setField('maintenance_type', e.target.value)}
                className={inputCls}
              >
                {MAINTENANCE_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="maintenance-description" className={labelCls}>
              {formData.operation === 'complete' ? 'Performed Work' : 'Task Description'} *
            </label>
            <textarea
              id="maintenance-description"
              value={formData.description}
              onChange={(e) => setField('description', e.target.value)}
              rows={3}
              className={inputCls + ' resize-none'}
              placeholder={
                formData.operation === 'complete'
                  ? 'Describe the work performed...'
                  : 'Describe the maintenance task...'
              }
            />
          </div>

          {(formData.operation === 'complete' || formData.operation === 'inspection') && (
            <div>
              <label htmlFor="maintenance-completed-date" className={labelCls}>
                Completion Date *
              </label>
              <input
                id="maintenance-completed-date"
                type="date"
                value={formData.completed_date}
                onChange={(e) => setField('completed_date', e.target.value)}
                className={inputCls}
              />
            </div>
          )}
          {formData.operation === 'inspection' && (
            <fieldset>
              <legend className={labelCls}>Result *</legend>
              <div className="flex gap-4">
                {(['pass', 'fail'] as const).map((result) => (
                  <label key={result} className="text-theme-text-primary flex items-center gap-2 text-sm capitalize">
                    <input
                      type="radio"
                      name="passed"
                      checked={formData.passed === result}
                      onChange={() => setField('passed', result)}
                    />{' '}
                    {result}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {formData.operation === 'complete' && (
            <>
              <div>
                <label htmlFor="maintenance-vendor" className={labelCls}>
                  Technician / Vendor *
                </label>
                <input
                  id="maintenance-vendor"
                  type="text"
                  value={formData.vendor_name}
                  onChange={(e) => setField('vendor_name', e.target.value)}
                  className={inputCls}
                  placeholder="Person or service provider"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="maintenance-condition-after" className={labelCls}>
                    Condition After Work *
                  </label>
                  <select
                    id="maintenance-condition-after"
                    value={formData.condition_after}
                    onChange={(e) => setField('condition_after', e.target.value)}
                    className={inputCls}
                  >
                    <option value="">Select condition...</option>
                    {/* Retiring is the item's own retire action, with its blocker checks and
                        audit trail; the API refuses it here. */}
                    {ITEM_CONDITION_OPTIONS.filter((condition) => condition.value !== 'retired').map((condition) => (
                      <option key={condition.value} value={condition.value}>
                        {condition.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="maintenance-cost" className={labelCls}>
                    Cost ($)
                  </label>
                  <input
                    inputMode="decimal"
                    id="maintenance-cost"
                    type="number"
                    value={formData.cost}
                    onChange={(e) => setField('cost', e.target.value)}
                    className={inputCls}
                    min="0"
                    step="0.01"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="maintenance-next-due" className={labelCls}>
                  Next Due Date
                </label>
                <input
                  id="maintenance-next-due"
                  type="date"
                  value={formData.next_due_date}
                  onChange={(e) => setField('next_due_date', e.target.value)}
                  className={inputCls}
                />
              </div>
            </>
          )}
          <div
            className="text-theme-text-primary rounded-md border border-orange-500/30 bg-orange-500/10 p-3 text-sm"
            role="status"
          >
            {formData.operation === 'repair' || (formData.operation === 'inspection' && formData.passed === 'fail')
              ? 'This will mark the item out of service.'
              : formData.operation === 'inspection' && formData.passed === 'pass'
                ? "This records the inspection without changing the item's status."
                : formData.operation === 'inspection'
                  ? 'Choose pass or fail. A failed inspection marks the item out of service.'
                  : formData.operation === 'complete'
                    ? modalItem?.status === 'in_maintenance'
                      ? 'The item will remain out of service until you deliberately return it to service.'
                      : 'This will record the completed work.'
                    : 'This will schedule work without changing the item status.'}
          </div>
        </div>
      </Modal>
      <Modal
        isOpen={completedItem !== null}
        onClose={() => setCompletedItem(null)}
        title="Return to service?"
        footer={
          <>
            <button className="btn-secondary btn-md" onClick={() => setCompletedItem(null)}>
              Keep out of service
            </button>
            <button className="btn-success btn-md" onClick={() => void returnToService()}>
              Return to service
            </button>
          </>
        }
      >
        <p className="text-theme-text-secondary">
          {completedItem?.name} remains out of service. Confirm that it is safe and ready before making it available.
        </p>
      </Modal>
    </div>
  );
};

export default InventoryMaintenancePage;
