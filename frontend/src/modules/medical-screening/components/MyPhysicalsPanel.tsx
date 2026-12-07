/**
 * "Your physicals": the signed-in member's own requirements, on the physicals
 * page (owner decision 2026-12-07).
 *
 * For each requirement that applies to them, the member sees whether they are
 * up to date and when they are booked, and can set or change the appointment
 * and mark it done. The standing is the backend's grade, reported rather than
 * re-derived (pitfall #29). It names the requirement but never a result: the
 * page is opened deliberately, unlike the dashboard, which shows counts only.
 *
 * Renders nothing when no requirement applies to the member.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2 } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import type { MyScreeningItem, MyScreenings } from '../types';
import { Skeleton } from '../../../components/ux/Skeleton';
import { getLoadFailureMessage } from '../../../utils/errorHandling';
import { formatCalendarDate, formatTimeOfDay } from '../../../utils/dateFormatting';
import { MyAppointmentDialog } from './MyAppointmentDialog';
import { MyScreeningDoneDialog } from './MyScreeningDoneDialog';

const LONG_DATE: Intl.DateTimeFormatOptions = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };

/** The member's standing in words, from the grade's own flags. */
function standing(item: MyScreeningItem): { text: string; tone: 'ok' | 'soon' | 'due' } {
  if (item.is_compliant && item.in_grace_period) {
    return { text: `Past due ${formatCalendarDate(item.due_date)}, still in the grace period`, tone: 'soon' };
  }
  if (item.is_compliant && item.expiring_soon) {
    return { text: `Due by ${formatCalendarDate(item.due_date)}`, tone: 'soon' };
  }
  if (item.is_compliant) {
    return {
      text: item.due_date ? `Up to date until ${formatCalendarDate(item.due_date)}` : 'Up to date',
      tone: 'ok',
    };
  }
  return { text: 'Not up to date', tone: 'due' };
}

const TONE_CLASS = {
  ok: 'text-green-800 dark:text-green-300',
  soon: 'text-amber-800 dark:text-amber-300',
  due: 'text-red-800 dark:text-red-300',
} as const;

export const MyPhysicalsPanel: React.FC = () => {
  const [mine, setMine] = useState<MyScreenings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<MyScreeningItem | null>(null);
  const [marking, setMarking] = useState<MyScreeningItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMine(await medicalScreeningService.getMyScreenings());
    } catch (err: unknown) {
      setError(getLoadFailureMessage(err, 'your physicals'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="mb-6" aria-busy="true" aria-label="Loading your physicals">
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="alert-danger mb-6 flex flex-wrap items-center justify-between gap-3" role="alert">
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="btn-secondary text-sm">
          Try again
        </button>
      </div>
    );
  }

  if (!mine || mine.items.length === 0) return null;

  return (
    <section className="card mb-6 p-4 sm:p-6" aria-labelledby="my-physicals-heading">
      <h2 id="my-physicals-heading" className="text-theme-text-primary text-lg font-semibold">
        Your physicals
      </h2>
      <p className="text-theme-text-muted mt-1 text-sm">
        Add your appointment here to get a confirmation and a reminder, and mark it done afterwards.
      </p>
      <ul className="divide-theme-surface-border mt-4 divide-y">
        {mine.items.map((item) => {
          const state = standing(item);
          return (
            <li
              key={item.requirement_id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="text-theme-text-primary font-medium">{item.requirement_name}</p>
                <p className={`text-sm ${TONE_CLASS[state.tone]}`}>{state.text}</p>
                {item.appointment && (
                  <p className="text-theme-text-secondary mt-1 flex items-center gap-1.5 text-sm">
                    <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Booked for {formatCalendarDate(item.appointment.scheduled_date, LONG_DATE)}
                    {item.appointment.scheduled_time ? ` at ${formatTimeOfDay(item.appointment.scheduled_time)}` : ''}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  aria-label={`${item.appointment ? 'Change date' : 'Set date'} for ${item.requirement_name}`}
                  onClick={() => setBooking(item)}
                >
                  {item.appointment ? 'Change date' : 'Set date'}
                </button>
                <button
                  type="button"
                  className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                  aria-label={`Mark done for ${item.requirement_name}`}
                  onClick={() => setMarking(item)}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Mark done
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <MyAppointmentDialog
        item={booking}
        onClose={() => setBooking(null)}
        onSaved={(next) => {
          setMine(next);
          setBooking(null);
        }}
      />
      <MyScreeningDoneDialog
        item={marking}
        offersHours={mine.claims_admin_hours}
        onClose={() => setMarking(null)}
        onSaved={(next) => {
          setMine(next);
          setMarking(null);
        }}
      />
    </section>
  );
};
