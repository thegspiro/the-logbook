/**
 * A person's service as the editors hold it. The server replaces the whole
 * list on a save, so an editor of one part sends the rest back unchanged.
 */
import type { DatePrecision, HeldTitleWrite, ServicePeriod, ServicePeriodWrite, TitleRef } from '../types';
import { formatPartialDate } from './historyFormat';

/** A period with every title it holds and that title's dates. */
export type PeriodDraft = ServicePeriodWrite & { titles: HeldTitleWrite[] };

/** One position somebody held, and which period of service it is under. */
export interface HeldPosition {
  periodIndex: number;
  titleIndex: number;
  title: TitleRef;
}

const heldTitle = (title: TitleRef): HeldTitleWrite => ({
  title_id: title.id,
  held_id: title.held_id ?? null,
  held_from_date: title.held_from_date ?? null,
  held_from_precision: title.held_from_precision ?? 'year',
  held_from_circa: title.held_from_circa ?? false,
  held_to_date: title.held_to_date ?? null,
  held_to_precision: title.held_to_precision ?? 'year',
  held_to_circa: title.held_to_circa ?? false,
});

export const blankPeriod = (): PeriodDraft => ({
  start_date: null,
  start_precision: 'year',
  start_circa: false,
  end_date: null,
  end_precision: 'year',
  end_circa: false,
  is_ongoing: false,
  notes: null,
  title_ids: [],
  titles: [],
});

/** The titles and the plain id list are one fact; keep them in step. */
export const withTitles = (period: PeriodDraft, titles: HeldTitleWrite[]): PeriodDraft => ({
  ...period,
  titles,
  title_ids: [...new Set(titles.map((t) => t.title_id))],
});

export const periodDrafts = (periods: ServicePeriod[]): PeriodDraft[] =>
  periods.map((p) =>
    withTitles(
      {
        start_date: p.start_date,
        start_precision: p.start_precision,
        start_circa: p.start_circa,
        end_date: p.end_date,
        end_precision: p.end_precision,
        end_circa: p.end_circa,
        is_ongoing: p.is_ongoing,
        notes: p.notes,
        title_ids: [],
        titles: [],
      },
      p.titles.map(heldTitle)
    )
  );

/**
 * Every position held, earliest first; those with no dates come last. What a
 * member still holds is left out: the membership record says that.
 */
export const heldPositions = (periods: ServicePeriod[]): HeldPosition[] => {
  const began = (p: HeldPosition) => p.title.held_from_date ?? p.title.held_to_date ?? '9999';
  return periods
    .flatMap((period, periodIndex) => period.titles.map((title, titleIndex) => ({ periodIndex, titleIndex, title })))
    .filter((held) => !held.title.is_current)
    .sort((a, b) => began(a).localeCompare(began(b)) || a.title.name.localeCompare(b.title.name));
};

/** "2008 – 2010", "From 2008", "Until 2010", or nothing when no date is known. */
export const formatHeldDates = (title: TitleRef): string => {
  const from = formatPartialDate(title.held_from_date, title.held_from_precision, title.held_from_circa);
  const to = formatPartialDate(title.held_to_date, title.held_to_precision, title.held_to_circa);
  if (from && to) return from === to ? from : `${from} – ${to}`;
  if (from) return `From ${from}`;
  return to ? `Until ${to}` : '';
};

const KNOWN: Record<DatePrecision, number> = { year: 4, month: 7, day: 10 };

/** Dates compared only as far as both are known: 2014 is within "June 2014". */
const isAfter = (a: string, aKnown: DatePrecision, b: string, bKnown: DatePrecision): boolean => {
  const length = Math.min(KNOWN[aKnown], KNOWN[bKnown]);
  return a.slice(0, length) > b.slice(0, length);
};

const contains = (
  period: Pick<ServicePeriodWrite, 'start_date' | 'start_precision' | 'end_date' | 'end_precision'>,
  day: string,
  known: DatePrecision
): boolean =>
  !(period.start_date && isAfter(period.start_date, period.start_precision, day, known)) &&
  !(period.end_date && isAfter(day, known, period.end_date, period.end_precision));

/**
 * The period of service a position's dates put it in, or null when they do
 * not settle it and the Historian has to say.
 */
export const periodForPosition = (periods: PeriodDraft[], held: HeldTitleWrite): number | null => {
  if (periods.length === 1) return 0;
  const day = held.held_from_date ?? held.held_to_date;
  if (!day) return null;
  const known = held.held_from_date ? held.held_from_precision : held.held_to_precision;
  const within = periods.flatMap((period, index) => (contains(period, day, known) ? [index] : []));
  return within.length === 1 ? (within[0] ?? null) : null;
};
