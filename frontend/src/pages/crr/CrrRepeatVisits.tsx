/**
 * Repeat visits to a home (owner decisions, 2026-11-29): the badge on an
 * activity's card and the notice in the log and edit forms. The server decides
 * what counts as the same home and sends a count only to crr.view_contact
 * holders (pitfall #29), so these only format what it sent.
 */

import React from 'react';
import type { CrrRepeatVisits } from '../../types/crr';
import { formatDate } from '../../utils/dateFormatting';

/** "Repeat visit" and the count of earlier visits; nothing for a first visit or a hidden count. */
export const CrrRepeatVisitBadge: React.FC<{ earlierVisits: number | null | undefined; className?: string }> = ({
  earlierVisits,
  className = '',
}) => {
  if (!earlierVisits || earlierVisits <= 0) return null;
  return (
    <p className={`text-theme-text-secondary text-sm ${className}`}>
      <span className="badge bg-theme-surface-secondary text-theme-text-primary">Repeat visit</span>{' '}
      {earlierVisits === 1 ? '1 earlier visit' : `${earlierVisits} earlier visits`} to this address
    </p>
  );
};

interface CrrRepeatVisitNoticeProps {
  /** The latest check's answer: 'failed' when it could not be made, null when there is nothing to say. */
  repeat: CrrRepeatVisits | 'failed' | null;
  timezone: string;
  /**
   * The edit form's wording: there the other visits may come before or after
   * the activity being edited, so they are not "before".
   */
  editing?: boolean;
}

export const CrrRepeatVisitNotice: React.FC<CrrRepeatVisitNoticeProps> = ({ repeat, timezone, editing = false }) => {
  if (repeat === 'failed') {
    return (
      <p className="text-theme-text-muted mt-2 text-sm" role="status">
        Earlier visits to this address could not be checked.
      </p>
    );
  }
  if (!repeat || repeat.earlier_visits <= 0) return null;
  const count = repeat.earlier_visits;
  const lead = editing
    ? `This address has ${count} other ${count === 1 ? 'visit' : 'visits'} on record`
    : `This address was visited ${count} ${count === 1 ? 'time' : 'times'} before`;
  const last = repeat.last_occurred_at
    ? `, most recently on ${formatDate(repeat.last_occurred_at, timezone)}${
        repeat.last_activity_type_name ? ` (${repeat.last_activity_type_name})` : ''
      }`
    : '';
  return (
    <p className="alert-info mt-2 text-sm" role="status">
      {`${lead}${last}.`}
    </p>
  );
};
