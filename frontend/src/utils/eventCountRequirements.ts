/**
 * Labels and defaults for event count requirements ("3 community outreach
 * events a year"), shared by the profile editor and the member's progress.
 */

import type { EventCountPeriod, EventCountProration, EventCountRequirementItem } from '../types/training';

export const EVENT_COUNT_PERIOD_LABELS: Record<EventCountPeriod, { option: string; per: string }> = {
  year: { option: 'Per year', per: 'year' },
  half_year: { option: 'Per half year', per: 'half year' },
  quarter: { option: 'Per quarter', per: 'quarter' },
  month: { option: 'Per month', per: 'month' },
};

export const EVENT_COUNT_PRORATION_LABELS: Record<EventCountProration, string> = {
  time_left: 'Scale by the time left in the period',
  fixed_percent: 'A fixed percentage of the count',
  none: 'No reduction: the full count',
};

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const newEventCountRequirement = (): EventCountRequirementItem => ({
  name: '',
  event_types: [],
  custom_categories: [],
  required_count: 1,
  period: 'year',
  period_start_month: 1,
  period_start_day: 1,
  proration: 'time_left',
  proration_percent: null,
  quarterly_reminders: false,
});

/** "3 events / year". */
export const describeEventCount = (req: Pick<EventCountRequirementItem, 'required_count' | 'period'>): string =>
  `${req.required_count} ${req.required_count === 1 ? 'event' : 'events'} / ${EVENT_COUNT_PERIOD_LABELS[req.period]?.per ?? req.period}`;

/** Why a requirement cannot be saved, or null when it can. */
export const eventCountRequirementProblem = (req: EventCountRequirementItem): string | null => {
  const name = req.name.trim();
  if (!name) return 'Give each event count requirement a name';
  if (!req.event_types.length && !req.custom_categories.length)
    return `Choose at least one event type or category for ${name}`;
  if (!Number.isInteger(req.required_count) || req.required_count < 1 || req.required_count > 1000)
    return `${name} needs a whole number of events from 1 to 1000`;
  if (
    req.proration === 'fixed_percent' &&
    (req.proration_percent == null ||
      !Number.isInteger(req.proration_percent) ||
      req.proration_percent < 1 ||
      req.proration_percent > 100)
  )
    return `Give the percentage a new member owes for ${name}, from 1 to 100`;
  return null;
};
