/**
 * The warning on a shift whose rig cannot respond to calls.
 *
 * The server decides that and whether the viewer may read the reason; this
 * only words it. It never blocks a signup or an assignment.
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ShiftApparatusUnavailable } from '../services/api';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatCalendarDate, toLocalISODate } from '../../../utils/dateFormatting';

export interface ApparatusUnavailableNoticeProps {
  unitLabel: string;
  unavailable: ShiftApparatusUnavailable;
  /** An icon alone, for places with no room for the sentence. */
  compact?: boolean;
}

export const ApparatusUnavailableNotice: React.FC<ApparatusUnavailableNoticeProps> = ({
  unitLabel,
  unavailable,
  compact = false,
}) => {
  const tz = useTimezone();
  const { status_name: statusName, since, reason } = unavailable;
  // `since` is an instant: take its day in the department's zone before
  // formatting it as a calendar date.
  const sinceText = since
    ? ` since ${formatCalendarDate(toLocalISODate(since, tz), { month: 'short', day: 'numeric' })}`
    : '';
  const sentence = `${unitLabel} is ${statusName}${sinceText}${reason ? `: ${reason}` : ''}`;

  if (compact) {
    return (
      <span role="img" aria-label={sentence} title={sentence} className="inline-flex shrink-0">
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }

  return (
    <div role="note" className="alert-warning flex items-start gap-2 p-3">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
      <p className="min-w-0 text-sm break-words text-amber-800 dark:text-amber-200">{sentence}</p>
    </div>
  );
};

export default ApparatusUnavailableNotice;
