/**
 * CalendarView Component
 *
 * Displays events in a monthly calendar grid. Supports month navigation,
 * highlights today, and shows event dots on days that have events.
 * Clicking a day reveals the events for that day.
 */

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, Calendar, Lock } from 'lucide-react';
import type { EventBusyBlock, EventListItem } from '../types/event';
import { getEventKindLabel, getEventTypeBadgeColor } from '../utils/eventHelpers';
import { formatCalendarDate, formatShortDateTime, formatTime } from '../utils/dateFormatting';

interface CalendarViewProps {
  events: EventListItem[];
  timezone?: string;
  /** The department's own event categories, value to name. */
  categoryLabels?: Record<string, string>;
  /**
   * Fetches the rooms restricted meetings hold that the viewer is not invited
   * to, for [start, end) as ISO strings. Without it the calendar shows only
   * `events`.
   */
  loadBusyBlocks?: ((start: string, end: string) => Promise<EventBusyBlock[]>) | undefined;
}

const NO_CATEGORIES: Record<string, string> = {};

/** The only words an outsider sees for a meeting they are not invited to. */
const PRIVATE_MEETING = 'Private meeting';

const DAYS_OF_WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const MONTH_NAMES = [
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

/**
 * Get all days to display in the calendar grid for a given month.
 * Includes trailing days from the previous month and leading days
 * from the next month to fill complete weeks.
 */
const getCalendarDays = (year: number, month: number): Date[] => {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const days: Date[] = [];

  // Fill in days from previous month to start on Sunday
  const startDayOfWeek = firstDay.getDay();
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    days.push(new Date(year, month, -i));
  }

  // Days of current month
  for (let d = 1; d <= lastDay.getDate(); d++) {
    days.push(new Date(year, month, d));
  }

  // Fill remaining days to complete the last week
  const remaining = 7 - (days.length % 7);
  if (remaining < 7) {
    for (let i = 1; i <= remaining; i++) {
      days.push(new Date(year, month + 1, i));
    }
  }

  return days;
};

/**
 * Convert a Date to a YYYY-MM-DD key string using local date parts.
 */
const toDateKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Convert an ISO datetime string to a YYYY-MM-DD key in the given timezone.
 */
const isoToDateKey = (iso: string, timezone?: string): string => {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  const opts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  if (timezone) opts.timeZone = timezone;
  // en-CA produces YYYY-MM-DD natively
  return new Intl.DateTimeFormat('en-CA', opts).format(date);
};

type Span = Pick<EventListItem, 'start_datetime' | 'end_datetime'>;

/** The first and last day an event is on; one ending at midnight is not on the next day. */
const eventSpan = (event: Span, timezone?: string): { first: string; last: string } => {
  const first = isoToDateKey(event.start_datetime, timezone);
  const end = new Date(event.end_datetime).getTime() - 1;
  const last = isNaN(end) ? first : isoToDateKey(new Date(end).toISOString(), timezone);
  return { first, last: last > first ? last : first };
};

/** The start time, with both dates when the event runs over more than one day. */
const eventTimes = (event: Span, timezone?: string): string => {
  const { first, last } = eventSpan(event, timezone);
  if (first === last) return formatTime(event.start_datetime, timezone);
  return `${formatShortDateTime(event.start_datetime, timezone)} – ${formatShortDateTime(event.end_datetime, timezone)}`;
};

/** A booked room's times; both dates when it is held for more than one day. */
const busyTimes = (block: EventBusyBlock, timezone?: string): string => {
  const { first, last } = eventSpan(block, timezone);
  if (first !== last) return eventTimes(block, timezone);
  return `${formatTime(block.start_datetime, timezone)} to ${formatTime(block.end_datetime, timezone)}`;
};

export const CalendarView: React.FC<CalendarViewProps> = ({
  events,
  timezone,
  categoryLabels = NO_CATEGORIES,
  loadBusyBlocks,
}) => {
  // The department's date, as the events are keyed: a viewer elsewhere, or in
  // the evening here, would otherwise see the ring on the wrong day.
  const todayKey = isoToDateKey(new Date().toISOString(), timezone);
  const todayYear = Number(todayKey.slice(0, 4));
  const todayMonth = Number(todayKey.slice(5, 7)) - 1;
  const [shown, setShown] = useState({ year: todayYear, month: todayMonth });
  const { year: currentYear, month: currentMonth } = shown;
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const calendarDays = useMemo(() => getCalendarDays(currentYear, currentMonth), [currentYear, currentMonth]);

  // The grid's own span, a day wider each side: the grid is in the browser's
  // zone and the day keys in the department's, so a meeting late on the last
  // shown day can start after the grid's local midnight.
  const firstShown = calendarDays[0];
  const lastShown = calendarDays[calendarDays.length - 1];
  const rangeStart = firstShown
    ? new Date(firstShown.getFullYear(), firstShown.getMonth(), firstShown.getDate() - 1).toISOString()
    : '';
  const rangeEnd = lastShown
    ? new Date(lastShown.getFullYear(), lastShown.getMonth(), lastShown.getDate() + 2).toISOString()
    : '';

  const [busy, setBusy] = useState<{ range: string; blocks: EventBusyBlock[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!loadBusyBlocks || !rangeStart || !rangeEnd) return undefined;
    const range = `${rangeStart}/${rangeEnd}`;
    let current = true;
    loadBusyBlocks(rangeStart, rangeEnd).then(
      (blocks) => {
        if (current) setBusy({ range, blocks, failed: false });
      },
      () => {
        if (current) setBusy({ range, blocks: [], failed: true });
      }
    );
    return () => {
      current = false;
    };
  }, [loadBusyBlocks, rangeStart, rangeEnd]);
  // A month still loading shows none of the last month's blocks.
  const shownBusy = busy?.range === `${rangeStart}/${rangeEnd}` ? busy : null;

  // On every day they run over, as the events are.
  const busyByDate = useMemo(() => {
    const spans = (shownBusy?.blocks ?? []).map((block) => ({ block, ...eventSpan(block, timezone) }));
    const map = new Map<string, EventBusyBlock[]>();
    for (const date of calendarDays) {
      const key = toDateKey(date);
      const onDay = spans.filter(({ first, last }) => first && first <= key && key <= last);
      if (onDay.length > 0)
        map.set(
          key,
          onDay.map(({ block }) => block)
        );
    }
    return map;
  }, [shownBusy, timezone, calendarDays]);
  // Build a map from date key -> events on that day. An event that runs over
  // several days is on each of them.
  const eventsByDate = useMemo(() => {
    const spans = events.map((event) => ({ event, ...eventSpan(event, timezone) }));
    const map = new Map<string, EventListItem[]>();
    for (const date of calendarDays) {
      const key = toDateKey(date);
      const onDay = spans.filter(({ first, last }) => first && first <= key && key <= last);
      if (onDay.length > 0)
        map.set(
          key,
          onDay.map(({ event }) => event)
        );
    }
    return map;
  }, [events, timezone, calendarDays]);

  const goToPreviousMonth = useCallback(() => {
    setShown(({ year, month }) => (month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 }));
    setSelectedDate(null);
  }, []);

  const goToNextMonth = useCallback(() => {
    setShown(({ year, month }) => (month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 }));
    setSelectedDate(null);
  }, []);

  const goToToday = useCallback(() => {
    setShown({ year: todayYear, month: todayMonth });
    setSelectedDate(todayKey);
  }, [todayYear, todayMonth, todayKey]);

  const selectedEvents = useMemo(() => {
    if (!selectedDate) return [];
    return eventsByDate.get(selectedDate) ?? [];
  }, [selectedDate, eventsByDate]);

  const selectedBusy = selectedDate ? (busyByDate.get(selectedDate) ?? []) : [];

  const monthLabel = `${MONTH_NAMES[currentMonth] ?? ''} ${currentYear}`;

  return (
    <div className="space-y-4">
      {/* Month navigation header */}
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="grid w-full grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 md:w-auto md:grid-cols-[44px_minmax(180px,1fr)_44px]">
          <button
            onClick={goToPreviousMonth}
            className="text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] rounded-lg p-2 transition-colors"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h2 className="text-theme-text-primary min-w-0 text-center text-lg font-semibold">{monthLabel}</h2>
          <button
            onClick={goToNextMonth}
            className="text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] rounded-lg p-2 transition-colors"
            aria-label="Next month"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        <button
          onClick={goToToday}
          className="btn-secondary text-theme-text-secondary hover:text-theme-text-primary touch:min-h-[44px] touch:min-w-[44px] px-3 py-1.5 text-sm font-medium"
        >
          Today
        </button>
      </div>

      {/* Calendar grid */}
      <div className="card overflow-hidden">
        {/* Day-of-week headers */}
        <div className="border-theme-surface-border grid grid-cols-7 border-b">
          {DAYS_OF_WEEK.map((day) => (
            <div
              key={day}
              className="text-theme-text-muted py-2 text-center text-xs font-medium tracking-wider uppercase"
            >
              {day}
            </div>
          ))}
        </div>

        {/* Day cells */}
        <div className="grid grid-cols-7">
          {calendarDays.map((date, index) => {
            const dateKey = toDateKey(date);
            const isCurrentMonth = date.getMonth() === currentMonth;
            const isToday = dateKey === todayKey;
            const isSelected = dateKey === selectedDate;
            const dayEvents = eventsByDate.get(dateKey);
            const hasEvents = !!dayEvents && dayEvents.length > 0;
            const restrictedCount = dayEvents?.filter((evt) => evt.is_restricted).length ?? 0;
            const dayBusy = busyByDate.get(dateKey) ?? [];
            const eventChips = dayEvents?.slice(0, 3) ?? [];
            const busyChips = dayBusy.slice(0, Math.max(0, 3 - eventChips.length));
            const hidden = (dayEvents?.length ?? 0) + dayBusy.length - eventChips.length - busyChips.length;

            return (
              <button
                key={`${dateKey}-${index}`}
                onClick={() => setSelectedDate(isSelected ? null : dateKey)}
                className={`border-theme-surface-border focus:ring-theme-focus-ring relative min-h-[72px] border-r border-b p-1.5 text-left transition-colors focus:ring-2 focus:outline-none focus:ring-inset sm:min-h-[88px] sm:p-2 ${isCurrentMonth ? 'bg-theme-surface' : 'bg-theme-surface-secondary'} ${isSelected ? 'bg-red-50 ring-2 ring-red-500/50 ring-inset dark:bg-red-500/10' : ''} ${!isSelected ? 'hover:bg-theme-surface-hover' : ''} `}
                aria-label={`${formatCalendarDate(dateKey, { month: 'long', day: 'numeric', year: 'numeric' })}${hasEvents ? `, ${dayEvents.length} event${dayEvents.length !== 1 ? 's' : ''}` : ''}${restrictedCount > 0 ? `, ${restrictedCount} restricted` : ''}${dayBusy.length > 0 ? `, ${dayBusy.length} private meeting${dayBusy.length !== 1 ? 's' : ''}` : ''}`}
              >
                <span
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-medium ${isToday ? 'bg-red-800 text-white' : ''} ${!isToday && isCurrentMonth ? 'text-theme-text-primary' : ''} ${!isToday && !isCurrentMonth ? 'text-theme-text-muted' : ''} `}
                >
                  {date.getDate()}
                </span>

                {/* Event dots / chips */}
                {(hasEvents || dayBusy.length > 0) && (
                  <div className="mt-0.5 space-y-0.5 overflow-hidden">
                    {eventChips.map((evt) => (
                      <div
                        key={evt.id}
                        className={`truncate rounded px-1 py-0.5 text-[10px] leading-tight font-medium sm:text-xs ${getEventTypeBadgeColor(evt.event_type)} ${evt.is_cancelled ? 'line-through' : ''}`}
                      >
                        {evt.is_restricted && (
                          <Lock
                            className="mr-0.5 inline h-3 w-3 align-[-2px]"
                            aria-hidden="true"
                            data-testid={`restricted-${evt.id}`}
                          />
                        )}
                        {evt.is_cancelled && <span className="sr-only">Cancelled: </span>}
                        <span className="hidden sm:inline">{evt.title}</span>
                        {!evt.is_restricted && <span className="sm:hidden">&bull;</span>}
                      </div>
                    ))}
                    {busyChips.map((block, i) => (
                      <div
                        key={`busy-${block.start_datetime}-${i}`}
                        className="bg-theme-surface-secondary text-theme-text-secondary truncate rounded px-1 py-0.5 text-[10px] leading-tight font-medium sm:text-xs"
                      >
                        <span className="hidden sm:inline">{PRIVATE_MEETING}</span>
                        <span className="sm:hidden">&bull;</span>
                      </div>
                    ))}
                    {hidden > 0 && (
                      <div className="text-theme-text-muted px-1 text-[10px] font-medium sm:text-xs">
                        +{hidden} more
                      </div>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {shownBusy?.failed && (
        <p role="status" className="text-theme-text-muted text-xs">
          Rooms held by private meetings could not be loaded, so a booked room may look free.
        </p>
      )}

      {/* Selected day events panel */}
      {selectedDate && (
        <div className="card p-4">
          <h3 className="text-theme-text-primary mb-3 text-sm font-semibold">
            {formatCalendarDate(selectedDate, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
          </h3>

          {selectedEvents.length === 0 && selectedBusy.length === 0 ? (
            <p className="text-theme-text-muted flex items-center gap-2 text-sm">
              <Calendar className="h-4 w-4" aria-hidden="true" />
              No events on this day.
            </p>
          ) : (
            <div className="space-y-2">
              {selectedEvents.map((event) => (
                <Link
                  key={event.id}
                  to={`/events/${event.id}`}
                  className="border-theme-surface-border hover:bg-theme-surface-hover flex items-center gap-3 rounded-lg border p-3 transition-colors hover:border-red-300"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h4 className="text-theme-text-primary max-w-full truncate text-sm font-medium">{event.title}</h4>
                      {event.is_restricted && (
                        <span className="bg-theme-alert-purple-bg text-theme-alert-purple-title inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Restricted
                        </span>
                      )}
                      {event.is_cancelled && (
                        <span className="inline-flex shrink-0 items-center rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-500/20 dark:text-red-300">
                          Cancelled
                        </span>
                      )}
                      {event.is_mandatory && (
                        <span className="inline-flex shrink-0 items-center rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-medium text-orange-800 dark:bg-orange-500/20 dark:text-orange-400">
                          Mandatory
                        </span>
                      )}
                      {event.counts_toward_attendance && (
                        <span className="bg-theme-alert-info-bg text-theme-alert-info-title inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-medium">
                          Counts toward attendance
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${getEventTypeBadgeColor(event.event_type)}`}
                      >
                        {getEventKindLabel(event, categoryLabels)}
                      </span>
                      <span className="text-theme-text-muted text-xs">{eventTimes(event, timezone)}</span>
                      {(event.location_name || event.location) && (
                        <span className="text-theme-text-muted truncate text-xs">
                          &middot; {event.location_name || event.location}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
              ))}
              {/* Not links: the viewer is not invited, so there is no page to open. */}
              {selectedBusy.map((block, i) => (
                <div
                  key={`busy-${block.start_datetime}-${i}`}
                  className="border-theme-surface-border flex items-center gap-3 rounded-lg border p-3"
                >
                  <Lock className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <h4 className="text-theme-text-primary truncate text-sm font-medium">{PRIVATE_MEETING}</h4>
                    <p className="text-theme-text-muted mt-0.5 text-xs">
                      {busyTimes(block, timezone)} &middot; {block.location_name}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
