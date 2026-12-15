/**
 * A unit's registration, inspection, insurance and warranty dates for the
 * apparatus list.
 *
 * The standing of each date comes from the server (`expirations` on the list
 * item), graded as of the department's today with the window the fleet
 * summary counts. This component only chooses which entries to show and how,
 * so the list cannot call a date "expiring soon" that the summary does not.
 */
import React from 'react';
import type { ApparatusExpiration, ApparatusListItem } from '../types';
import { describeStanding, expirationsToShow } from '../utils/expirations';
import { formatCalendarDate } from '../../../utils/dateFormatting';

const KIND_LABELS: Record<ApparatusExpiration['kind'], string> = {
  inspection: 'Inspection',
  registration: 'Registration',
  insurance: 'Insurance',
  warranty: 'Warranty',
};

const STANDING_CLASSES: Record<ApparatusExpiration['standing'], string> = {
  expired: 'text-red-900 dark:text-red-300',
  expiring_soon: 'text-amber-800 dark:text-amber-300',
  current: 'text-theme-text-muted',
};

interface ApparatusExpirationsProps {
  apparatus: Pick<ApparatusListItem, 'isArchived' | 'expirations'>;
}

export const ApparatusExpirations: React.FC<ApparatusExpirationsProps> = ({ apparatus }) => {
  // An archived unit is off the road; its lapsed registration is not news.
  if (apparatus.isArchived) return null;

  const shown = expirationsToShow(apparatus.expirations);
  if (shown.length === 0) {
    return <span className="text-theme-text-muted text-sm">None recorded</span>;
  }

  return (
    <ul className="min-w-0 space-y-1">
      {shown.map((entry) => {
        const standing = describeStanding(entry);
        return (
          <li key={entry.kind} className="text-sm">
            <div className="text-theme-text-primary">
              <span className="font-medium">{KIND_LABELS[entry.kind]}</span>{' '}
              <span>{formatCalendarDate(entry.expiresOn)}</span>
            </div>
            {standing && <div className={`text-xs font-medium ${STANDING_CLASSES[entry.standing]}`}>{standing}</div>}
          </li>
        );
      })}
    </ul>
  );
};
