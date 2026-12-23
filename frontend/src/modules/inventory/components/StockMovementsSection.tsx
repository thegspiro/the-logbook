/**
 * StockMovementsSection — the ledger behind an item's on-hand count: what
 * changed, by how much, from what to what, and by whom (INV2-12).
 *
 * Shared by the gear stock tab and the medical lots dialog, which read it
 * from different routes; `fetchPage` is the caller's. Closed until asked for,
 * because it is consulted when a count looks wrong, not on every visit.
 */

import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import type { StockMovement, StockMovementPage, StockMovementReason } from '@/services/eventServices';
import { Pagination } from '@/components/ux/Pagination';
import { getErrorMessage } from '@/utils/errorHandling';
import { formatDateTime, formatNumber } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';

const PAGE_SIZE = 25;

const REASON_LABELS: Record<StockMovementReason, string> = {
  item_added: 'Item added',
  lot_added: 'Lot added',
  received: 'Delivery received',
  corrected: 'Count corrected',
  lot_deleted: 'Lot deleted',
  moved_to_lots: 'Moved to lots',
  issued: 'Issued',
  returned: 'Returned',
  deployed: 'Put on apparatus',
  other: 'Changed',
};

/** The reason, with the member or the place it concerns. */
function describe(movement: StockMovement): string {
  const label = REASON_LABELS[movement.reason];
  if (movement.reason === 'issued' && movement.member_name) return `${label} to ${movement.member_name}`;
  if (movement.reason === 'returned' && movement.member_name) return `${label} by ${movement.member_name}`;
  return label;
}

function whichCount(movement: StockMovement): string {
  if (!movement.lot_id) return 'Item count';
  return movement.lot_number ? `Lot ${movement.lot_number}` : 'Unnumbered lot';
}

interface StockMovementsSectionProps {
  itemId: string;
  /** Must keep its identity between renders: a new one reloads the list. */
  fetchPage: (itemId: string, params: { skip: number; limit: number }) => Promise<StockMovementPage>;
  /** Any value that changes once a stock change is saved. */
  version: unknown;
}

export const StockMovementsSection: React.FC<StockMovementsSectionProps> = ({ itemId, fetchPage, version }) => {
  const tz = useTimezone();
  const contentId = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<StockMovement[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchPage(itemId, { skip: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE });
        if (cancelled) return;
        setRows(result.items);
        setTotal(result.total);
        setError(null);
      } catch (err: unknown) {
        if (!cancelled) setError(getErrorMessage(err, 'Failed to load the stock history'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, itemId, fetchPage, version, page]);

  return (
    <section className="border-theme-surface-border border-t pt-4">
      <button
        type="button"
        onClick={() => setOpen((shown) => !shown)}
        aria-expanded={open}
        aria-controls={contentId}
        className="text-theme-text-primary touch-target-phone inline-flex items-center gap-1.5 text-sm font-semibold"
      >
        <History className="h-4 w-4" aria-hidden="true" />
        Stock history
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      <div id={contentId} hidden={!open} className="space-y-3 pt-2">
        {error && (
          <p role="alert" className="alert-danger text-sm">
            {error}
          </p>
        )}
        {!rows && !error && <p className="text-theme-text-muted text-sm">Loading stock history…</p>}
        {rows && rows.length === 0 && (
          <p className="text-theme-text-muted text-sm">
            No changes recorded yet. Each change to the count is listed here.
          </p>
        )}
        {rows && rows.length > 0 && (
          <ul
            aria-label="Stock history"
            className="divide-theme-surface-border border-theme-surface-border divide-y rounded-lg border"
          >
            {rows.map((movement) => {
              const change = movement.quantity_after - movement.quantity_before;
              return (
                <li key={movement.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0 wrap-break-word">
                    <p className="text-theme-text-primary font-medium">{describe(movement)}</p>
                    <p className="text-theme-text-muted text-xs">
                      {whichCount(movement)}
                      {movement.detail ? ` · ${movement.detail}` : ''}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {formatDateTime(movement.moved_at, tz)}
                      {movement.actor_name ? ` · ${movement.actor_name}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-theme-text-primary font-semibold">
                      {change > 0 ? '+' : '−'}
                      {formatNumber(Math.abs(change))}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {formatNumber(movement.quantity_before)} to {formatNumber(movement.quantity_after)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {total > PAGE_SIZE && (
          <Pagination currentPage={page} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} />
        )}
      </div>
    </section>
  );
};
