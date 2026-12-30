/** When a lapse happens, when the member was told, and what comes next. */

import React from 'react';
import type { ClearanceLapse } from '../../types/staffingClearance';
import { formatCalendarDate, formatDateCustom } from '../../utils/dateFormatting';

/** Dates read alike whether they are a calendar day or a moment. */
const DAY = { month: 'short', day: 'numeric', year: 'numeric' } as const;

interface ClearanceLapseDatesProps {
  lapse: Pick<ClearanceLapse, 'state' | 'lapses_on' | 'warned_at' | 'grace_ends_on'>;
  tz: string;
}

export const ClearanceLapseDates: React.FC<ClearanceLapseDatesProps> = ({ lapse, tz }) => (
  <div className="text-theme-text-secondary mt-1 space-y-0.5 text-sm">
    {lapse.lapses_on && <p>Good through {formatCalendarDate(lapse.lapses_on)}.</p>}
    <p>
      {lapse.warned_at
        ? `Warned on ${formatDateCustom(lapse.warned_at, DAY, tz)}.`
        : 'Not told yet, because no email reached them. Nothing happens until they are.'}
    </p>
    {lapse.state === 'proposed' ? (
      <p>The time to fix it has run out. An officer decides whether they stay cleared.</p>
    ) : (
      lapse.grace_ends_on && (
        <p>An officer is asked to decide if it is not fixed by {formatCalendarDate(lapse.grace_ends_on)}.</p>
      )
    )}
  </div>
);
