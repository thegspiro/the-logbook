/**
 * The figures behind Inventory Administration: the record-level "Needs
 * attention" queue, the supply-line counts, the setup status, and the pending
 * counts that badge the header's areas and pages.
 *
 * Lifted out of the hub page so `InventoryAdminLayout` can load it once for
 * the header it draws around every admin page, and the Overview can read the
 * same answer instead of asking again.
 */

import { useCallback, useEffect, useState } from 'react';
import { inventoryService } from '../../../services/api';
import { medicalSuppliesService } from '../../../services/medicalSuppliesService';
import { formatCalendarDate, getTodayLocalDate } from '../../../utils/dateFormatting';
import { isModuleDisabledError } from '../../../utils/errorHandling';
import { DAY_MS } from '../utils/queueLabels';
import { isRecord, settleSources } from '../utils/settleSources';
import type { Source } from '../utils/settleSources';
import type { InventorySummary, InventorySetupStatus, LowStockAlert, InventoryItem, ReorderRequest } from '../types';

export type AttentionSeverity = 'Critical' | 'High' | 'Medium';
export interface AttentionRow {
  key: string;
  subject: string;
  party: string;
  when: string;
  severity: AttentionSeverity;
  rank: number;
  action: string;
  href: string;
}

/**
 * Whole calendar days a "YYYY-MM-DD" deadline is past `today` (also
 * "YYYY-MM-DD", the department's date); zero or less is not overdue.
 *
 * `next_inspection_due` and `expected_delivery_date` are calendar dates, not
 * instants. Read as UTC midnight and compared with the clock, a delivery due
 * today was "overdue" from 7 pm the evening before in US Eastern. Both sides
 * are compared as dates in the department's zone instead.
 */
const calendarDaysPast = (value: string, today: string): number =>
  Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${value.slice(0, 10)}T00:00:00Z`)) / DAY_MS);

// formatCalendarDate renders the date string as written: formatDate's
// tz-aware formatting would parse it as UTC midnight and show it a day early
// west of UTC.
const calendarDeadlineLabel = (value: string | undefined, fallback: string, today: string) => {
  if (!value) return fallback;
  const days = calendarDaysPast(value, today);
  const formatted = formatCalendarDate(value);
  return days > 0 ? `${days}d overdue · due ${formatted}` : `Due ${formatted}`;
};

/** Statuses with goods still to come: nothing has arrived yet, or only part of the order has. */
const AWAITED_DELIVERY_STATUSES = new Set(['ordered', 'partially_received']);

export interface InventoryAdminData {
  summary: InventorySummary | null;
  lowStockAlerts: LowStockAlert[];
  setupStatus: InventorySetupStatus | null;
  attentionRows: AttentionRow[];
  failedSources: string[];
  medicalExpiring: number | null;
  medicalDisabled: boolean;
  loading: boolean;
  reload: () => Promise<void>;
}

interface Options {
  /** Whether to ask for the inventory figures at all — see the comment on `sources`. */
  canManage: boolean;
  /** Whether the EMS card is on screen, which is what its request is raised for. */
  showsMedical: boolean;
  /**
   * False until the module flags settle: `showsMedical` is derived from the
   * card list, so firing before then spends one request set on a guess and a
   * second on the truth.
   */
  enabled: boolean;
  tz: string;
  /**
   * Reloads when this changes. The layout passes its path, so moving between
   * pages after approving a request or a write-off updates the header's
   * counts; the response cache keeps that from costing a round trip each.
   */
  refreshKey?: string | undefined;
}

export function useInventoryAdminData({
  canManage,
  showsMedical,
  enabled,
  tz,
  refreshKey,
}: Options): InventoryAdminData {
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [lowStockAlerts, setLowStockAlerts] = useState<LowStockAlert[]>([]);
  const [setupStatus, setSetupStatus] = useState<InventorySetupStatus | null>(null);
  const [attentionRows, setAttentionRows] = useState<AttentionRow[]>([]);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [medicalExpiring, setMedicalExpiring] = useState<number | null>(null);
  const [medicalDisabled, setMedicalDisabled] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSummary = useCallback(async () => {
    setLoading(true);

    // Medical stock is its own module with its own grant, so it is requested
    // separately, and only when the card that shows the number is on screen —
    // folding it into the tuple below would spend a 403 on every department
    // that runs no EMS supply line. The count is what expires soon rather than
    // what is on the shelf: that is the number an EMS officer opens the page
    // for, and it is what /medical-supplies itself leads with.
    //
    // It is settled alongside the batch and reports into the same
    // `failedSources` banner. Swallowing its rejection would show the card
    // without a stat, which is indistinguishable from a department that has
    // nothing expiring — and would leave no Retry for the one request the
    // banner could not mention.
    const medicalRequest = showsMedical ? medicalSuppliesService.getSummary() : null;

    // Only for the inventory grant. This page also admits a checklist officer
    // and a store manager -- they come for their own card -- and every one of
    // these endpoints requires an inventory grant they do not hold. Firing
    // them anyway spends a 403 each on every visit and names them all in the
    // "some figures are unavailable" banner, which tells an officer the system
    // is broken when it is working exactly as configured. The figures these
    // fill are inventory figures; there is nothing for them to say to someone
    // who administers neither.
    const sources: readonly Source[] = canManage
      ? [
          ['summary', inventoryService.getSummary(), isRecord],
          ['low stock', inventoryService.getLowStockItems(), Array.isArray],
          ['setup', inventoryService.getSetupStatus(), isRecord],
          ['maintenance', inventoryService.getMaintenanceDueItems(30), Array.isArray],
          ['purchase deliveries', inventoryService.getReorderRequests(), Array.isArray],
        ]
      : [];
    const [{ failed, value }, medicalSettled] = await Promise.all([
      settleSources(sources),
      Promise.allSettled(medicalRequest ? [medicalRequest] : []),
    ]);

    const medicalResult = medicalSettled[0];
    if (medicalResult?.status === 'rejected') {
      const disabled = isModuleDisabledError(medicalResult.reason);
      setMedicalDisabled(disabled);
      if (!disabled) failed.push('EMS supplies');
    } else {
      setMedicalDisabled(false);
    }
    setMedicalExpiring(medicalResult?.status === 'fulfilled' ? medicalResult.value.expiring_soon : null);

    setFailedSources(failed);
    const summaryData = value<InventorySummary | null>(0, null);
    const lowStock = value<LowStockAlert[]>(1, []);
    const setup = value<InventorySetupStatus | null>(2, null);
    const maintenance = value<InventoryItem[]>(3, []);
    const deliveries = value<ReorderRequest[]>(4, []);

    setSummary(summaryData);
    setLowStockAlerts(lowStock);
    setSetupStatus(setup);

    const today = getTodayLocalDate(tz);
    const isPastDate = (value: string | undefined) => Boolean(value) && calendarDaysPast(value ?? '', today) > 0;
    const rows: AttentionRow[] = [
      ...maintenance.map((item) => ({
        key: `maintenance-${item.id}`,
        subject: 'Maintenance due or overdue',
        party: item.name,
        when: calendarDeadlineLabel(item.next_inspection_due, 'Due now', today),
        severity: isPastDate(item.next_inspection_due) ? ('Critical' as const) : ('High' as const),
        rank: isPastDate(item.next_inspection_due) ? 0 : 2,
        action: 'Open item',
        // /inventory/items/:id, not /inventory/admin/items/:id — the latter
        // matches no route, so this row spent its life dropping the reader on
        // the dashboard via App.tsx's catch-all. The inspections tab is the
        // half of the record the row is about.
        href: `/inventory/items/${item.id}?tab=inspections`,
      })),
      ...deliveries
        // Part of an order arriving does not make the rest of it on time.
        .filter((delivery) => AWAITED_DELIVERY_STATUSES.has(delivery.status))
        .filter((delivery) => isPastDate(delivery.expected_delivery_date))
        .map((delivery) => ({
          key: `delivery-${delivery.id}`,
          subject: 'Overdue purchase delivery',
          party: delivery.item_name,
          when: calendarDeadlineLabel(delivery.expected_delivery_date, 'Overdue', today),
          severity: 'High' as const,
          rank: 1,
          action: 'Receive',
          // A query parameter, not a path segment: /inventory/admin/reorder is
          // an exact-match route, so the id-in-the-path form matched nothing.
          href: `/inventory/admin/reorder?request=${delivery.id}`,
        })),
      ...lowStock.map((alert) => ({
        key: `stock-${alert.category_id}`,
        subject: 'Low-stock category',
        party: alert.category_name,
        when: `${alert.current_stock} on hand · par ${alert.threshold}`,
        severity: alert.current_stock === 0 ? ('High' as const) : ('Medium' as const),
        rank: alert.current_stock === 0 ? 2 : 5,
        action: 'Open reorders',
        href: `/inventory/admin/reorder?category=${alert.category_id}`,
      })),
    ];
    setAttentionRows(rows.sort((a, b) => a.rank - b.rank || a.when.localeCompare(b.when)));
    setLoading(false);
  }, [tz, showsMedical, canManage]);

  useEffect(() => {
    if (!enabled) return;
    void loadSummary();
    // refreshKey is a deliberate re-run trigger, not a value loadSummary reads.
  }, [loadSummary, enabled, refreshKey]);

  return {
    summary,
    lowStockAlerts,
    setupStatus,
    attentionRows,
    failedSources,
    medicalExpiring,
    medicalDisabled,
    loading,
    reload: loadSummary,
  };
}
