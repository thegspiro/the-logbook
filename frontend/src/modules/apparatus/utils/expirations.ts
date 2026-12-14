/**
 * Wording and selection for the apparatus list's Expirations column. The
 * standings themselves are the server's (`grade_apparatus_expirations`).
 */
import type { ApparatusExpiration } from '../types';

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

export const describeStanding = (entry: ApparatusExpiration): string | null => {
  if (entry.standing === 'expired') {
    return `Expired ${plural(-entry.daysRemaining, 'day')} ago`;
  }
  if (entry.standing === 'expiring_soon') {
    return entry.daysRemaining === 0 ? 'Expires today' : `Expires in ${plural(entry.daysRemaining, 'day')}`;
  }
  return null;
};

/**
 * Every date that needs attention (expired or expiring soon); when none does,
 * the next date due, so the column still says when the unit is next due.
 */
export const expirationsToShow = (expirations: ApparatusExpiration[]): ApparatusExpiration[] => {
  const attention = expirations.filter((entry) => entry.standing !== 'current');
  if (attention.length > 0) return attention;
  return expirations.slice(0, 1);
};
