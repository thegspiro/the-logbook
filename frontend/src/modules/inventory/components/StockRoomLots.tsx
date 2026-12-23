/**
 * Shelf lots to pull: expired or expiring in the window, then recalled ones.
 *
 * The dashboard's Expiring lots and Recalled lots tiles open the page this is
 * on, and count these same two lists (owner decision INV2-15).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { ExpiringLot } from '../../../services/eventServices';
import { inventoryService } from '../../../services/inventoryService';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { LoadErrorAlert } from './LoadErrorAlert';

const daysLabel = (days: number | null | undefined): string | null => {
  if (days == null) return null;
  if (days < 0) return 'Expired';
  if (days === 0) return 'Expires today';
  return `${days} ${days === 1 ? 'day' : 'days'} left`;
};

const LotList: React.FC<{ lots: ExpiringLot[] }> = ({ lots }) => (
  <ul className="border-theme-surface-border divide-theme-surface-border divide-y rounded-lg border">
    {lots.map((lot) => {
      const details = [
        lot.lot_number ? `Lot ${lot.lot_number}` : 'No lot number',
        `${lot.quantity} on the shelf`,
        lot.expiration_date
          ? `exp ${formatCalendarDate(lot.expiration_date, { month: 'short', day: 'numeric', year: 'numeric' })}`
          : null,
      ].filter((part): part is string => part !== null);
      return (
        <li key={lot.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5">
          <div className="min-w-0">
            <Link
              to={`/inventory/items/${lot.inventory_item_id}`}
              className="text-theme-text-primary touch:min-h-11 inline-flex items-center font-semibold hover:underline"
            >
              {lot.item_name || 'Item'}
            </Link>
            <p className="text-theme-text-muted text-xs">{details.join(' · ')}</p>
          </div>
          <span
            className={`text-sm font-medium ${
              lot.recalled || (lot.days_until_expiration ?? 0) < 0
                ? 'text-red-900 dark:text-red-300'
                : 'text-amber-900 dark:text-amber-300'
            }`}
          >
            {lot.recalled ? 'Recalled' : daysLabel(lot.days_until_expiration)}
          </span>
        </li>
      );
    })}
  </ul>
);

export const StockRoomLots: React.FC<{ daysAhead: number }> = ({ daysAhead }) => {
  const [lots, setLots] = useState<ExpiringLot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A slow answer for an earlier window must not replace the current one.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError(null);
    try {
      const rows = await inventoryService.getExpiringLots(daysAhead);
      if (mine === seq.current) setLots(rows);
    } catch (err: unknown) {
      if (mine !== seq.current) return;
      setLots(null);
      setError(getErrorMessage(err, 'Failed to load stock room lots'));
    }
  }, [daysAhead]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <LoadErrorAlert message={error} onRetry={() => void load()} />;
  if (!lots) return null;
  const recalled = lots.filter((lot) => lot.recalled);
  const expiring = lots.filter((lot) => !lot.recalled);

  return (
    <div className="space-y-4">
      <section aria-labelledby="stock-room-expiring" className="space-y-2">
        <h3 id="stock-room-expiring" className="text-theme-text-primary text-lg font-semibold">
          In the stock room: expired or expiring <span className="tabular-nums">({expiring.length})</span>
        </h3>
        {expiring.length > 0 ? (
          <LotList lots={expiring} />
        ) : (
          <p className="text-theme-text-muted text-sm">
            No lots on the shelf are expired or expire in the next {daysAhead} days.
          </p>
        )}
      </section>
      {recalled.length > 0 && (
        <section aria-labelledby="stock-room-recalled" className="space-y-2">
          <h3 id="stock-room-recalled" className="text-theme-text-primary text-lg font-semibold">
            In the stock room: recalled <span className="tabular-nums">({recalled.length})</span>
          </h3>
          <LotList lots={recalled} />
        </section>
      )}
    </div>
  );
};
