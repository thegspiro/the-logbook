/**
 * Every change made to a shift evaluation since it was submitted: who made
 * it, when, and what each answer said before (owner decision 2026-12-15).
 *
 * The server works out what differed; this only shows it (Pitfall #29).
 */

import React from 'react';
import { useTimezone } from '../../hooks/useTimezone';
import type { ShiftEvaluationChange } from '../../types/training';
import { formatDateTime } from '../../utils/dateFormatting';

interface Props {
  changes: ShiftEvaluationChange[] | undefined;
  /** Print layout: no theme colours. */
  variant?: 'screen' | 'print';
}

export const ShiftEvaluationChanges: React.FC<Props> = ({ changes, variant = 'screen' }) => {
  const tz = useTimezone();
  if (!changes || changes.length === 0) return null;
  const print = variant === 'print';
  const strong = print ? 'font-semibold' : 'text-theme-text-primary font-semibold';
  const body = print ? '' : 'text-theme-text-secondary';

  return (
    <section>
      <h3 className={print ? 'font-bold' : strong}>Changes since it was submitted</h3>
      <ol className="mt-2 space-y-3 text-sm">
        {changes.map((change) => (
          <li key={change.changed_at + (change.differences[0]?.before ?? '')}>
            <p className={strong}>
              {change.changed_by_name || 'A former member'}, {formatDateTime(change.changed_at, tz)}
            </p>
            <ul className={`ml-5 list-disc ${body}`}>
              {change.differences.map((difference) => (
                <li key={difference.label} className="break-words whitespace-pre-wrap">
                  {difference.label}: {difference.before || 'blank'} changed to {difference.after || 'blank'}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
};
