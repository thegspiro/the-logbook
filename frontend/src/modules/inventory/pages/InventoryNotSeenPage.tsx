/**
 * Not Seen report — `/inventory/admin/not-seen`.
 *
 * Active items nobody has handled in a chosen number of days. "Seen" is the
 * backend's definition (`inventory_last_seen_service.py`), not re-derived here
 * (CLAUDE.md pitfall #29): the latest staff NFC tap, assignment or return,
 * checkout or check-in, or pool issuance or return. Edits to an item's record
 * do not count.
 *
 * Works whether or not NFC tags are switched on — custody events alone make it
 * useful — and says so, because a department without tags will otherwise
 * wonder why a tag-looking report appeared.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, Download, EyeOff, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { inventoryService } from '../../../services/api';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime, getTodayLocalDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { getStatusLabel, type InventoryCategory } from '../types';
import type { LastSeenSource, NotSeenReport } from '../types/nfc';
import { refuseFileAtStation } from '@/utils/stationFiles';

const DAY_OPTIONS = [30, 90, 180, 365] as const;
const DEFAULT_DAYS = 180;
const ROWS_SHOWN = 500;

const SOURCE_LABELS: Record<LastSeenSource, string> = {
  nfc_tap: 'NFC tap',
  barcode_put_away: 'Barcode put-away',
  assignment: 'Assigned',
  return: 'Returned',
  checkout: 'Checked out',
  check_in: 'Checked in',
  issuance: 'Issued',
  issuance_return: 'Issuance returned',
  created: 'Added to inventory',
};

export const InventoryNotSeenPage: React.FC = () => {
  const tz = useTimezone();
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [report, setReport] = useState<NotSeenReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    inventoryService
      .getCategories()
      .then(setCategories)
      .catch(() => {
        // The filter is optional; the report works without it.
      });
  }, []);

  // Two quick filter changes can answer out of order; only the newest request
  // may write, or the rows would belong to a filter no longer chosen.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = (latest.current += 1);
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const loaded = await inventoryService.getNotSeenReport({
        days,
        category_id: categoryId || undefined,
        limit: ROWS_SHOWN,
      });
      if (request === latest.current) setReport(loaded);
    } catch (err: unknown) {
      if (request === latest.current) setError(getErrorMessage(err, 'Could not load the report.'));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [days, categoryId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportCsv = async () => {
    if (refuseFileAtStation()) return;
    setExporting(true);
    try {
      const blob = await inventoryService.exportNotSeenReport({ days, category_id: categoryId || undefined });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inventory-not-seen-${days}d-${getTodayLocalDate(tz)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('CSV exported');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not export the report.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-4 py-6">
      <header>
        <h2 className="text-theme-text-primary flex items-center gap-2 text-2xl font-bold">
          <EyeOff className="h-5 w-5" /> Items Not Seen
        </h2>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Items nobody has tapped, put away, assigned, returned, checked out, checked in or issued lately. Adding an
          item counts as seeing it; editing its record does not. Retired items are left out.
        </p>
      </header>

      <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div>
          <label className="form-label" htmlFor="not-seen-days">
            Not seen in
          </label>
          <select
            id="not-seen-days"
            className="form-input"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {DAY_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <label className="form-label" htmlFor="not-seen-category">
            Category
          </label>
          <select
            id="not-seen-category"
            className="form-input"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn-secondary inline-flex items-center gap-2"
          onClick={() => void exportCsv()}
          disabled={exporting || loading || !report || report.total === 0}
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4" aria-hidden="true" />
          )}
          Download CSV
        </button>
      </div>

      {error && (
        <div className="alert-danger flex items-start gap-2" role="alert">
          <AlertTriangle className="text-theme-alert-danger-icon mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="text-theme-alert-danger-text text-sm">{error}</p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-label="Loading" />
        </div>
      ) : report ? (
        <section className="card p-4" aria-labelledby="not-seen-results">
          <h2 id="not-seen-results" className="text-theme-text-primary mb-3 text-sm font-semibold">
            {report.total === 0
              ? `Every active item has been seen in the last ${days} days.`
              : `${report.total} ${report.total === 1 ? 'item' : 'items'} not seen since ${formatDateTime(report.cutoff, tz)}${
                  report.total > report.items.length
                    ? ` — first ${report.items.length} shown; the CSV has them all`
                    : ''
                }`}
          </h2>
          {report.items.length > 0 && (
            <table className="rwd-table w-full text-sm">
              <thead>
                <tr className="text-theme-text-secondary text-left">
                  <th scope="col" className="py-2 pr-3">
                    Item
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Status
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Storage area
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Last seen
                  </th>
                </tr>
              </thead>
              <tbody className="divide-theme-surface-border divide-y">
                {report.items.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Item" className="py-2 pr-3">
                      <div className="min-w-0">
                        <Link to={`/inventory/items/${row.id}`} className="text-theme-text-primary font-medium">
                          {row.name}
                        </Link>
                        <span className="text-theme-text-secondary block text-xs">
                          {[row.serial_number && `S/N ${row.serial_number}`, row.category_name]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                    </td>
                    <td data-label="Status" className="text-theme-text-primary py-2 pr-3">
                      {getStatusLabel(row.status)}
                    </td>
                    <td data-label="Storage area" className="text-theme-text-primary py-2 pr-3">
                      {row.storage_area_name ?? '—'}
                    </td>
                    <td data-label="Last seen" className="text-theme-text-primary py-2 pr-3">
                      {row.last_seen_at ? (
                        <div className="min-w-0">
                          {formatDateTime(row.last_seen_at, tz)}
                          <span className="text-theme-text-secondary block text-xs">
                            {row.last_seen_source ? SOURCE_LABELS[row.last_seen_source] : ''}
                            {row.days_since_seen !== null
                              ? ` · ${row.days_since_seen} ${row.days_since_seen === 1 ? 'day' : 'days'} ago`
                              : ''}
                          </span>
                        </div>
                      ) : (
                        'Never'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}
    </div>
  );
};

export default InventoryNotSeenPage;
