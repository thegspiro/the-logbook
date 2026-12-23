import { MONTH_NAMES } from '../../../utils/eventCountRequirements';
import { ScreeningDueBasis, type ScreeningRequirement } from '../types';

/** The days of a month, February with its 29th: other years use the 28th. */
export const daysInMonth = (month: number): number => new Date(Date.UTC(2028, month, 0)).getUTCDate();

/** Whether it is due on a yearly date rather than counted from the last visit. */
export const hasYearlyDate = (req: { due_basis?: ScreeningDueBasis | undefined } | undefined): boolean =>
  (req?.due_basis ?? ScreeningDueBasis.AFTER_VISIT) !== ScreeningDueBasis.AFTER_VISIT;

/** "due by June 30", for a requirement with a yearly due date; null for one counted from the last visit. */
export const dueRuleText = (req: Pick<ScreeningRequirement, 'due_basis' | 'due_month' | 'due_day'>): string | null => {
  if (req.due_basis === ScreeningDueBasis.BIRTH_MONTH) return "due by the end of each person's birth month";
  if (req.due_basis !== ScreeningDueBasis.CALENDAR || !req.due_month) return null;
  const month = MONTH_NAMES[req.due_month - 1] ?? '';
  return req.due_day ? `due by ${month} ${req.due_day}` : `due by the end of ${month}`;
};

/** A due date's own words: only one counted from the last visit is "by frequency". */
export const isByFrequency = (item: {
  expiration_from_frequency?: boolean | undefined;
  due_basis?: ScreeningDueBasis | undefined;
}): boolean => item.expiration_from_frequency === true && !hasYearlyDate(item);
