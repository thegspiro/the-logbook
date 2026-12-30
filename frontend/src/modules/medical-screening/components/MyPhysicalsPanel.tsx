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
 * What it shows follows the department's member view (owner decision
 * 2026-12-14): under `determination` only whether the member is cleared for
 * duty; under `standing` the list above; under `full` also the member's own
 * records with their results. The backend enforces each level; this only
 * renders what it is sent.
 *
 * Renders nothing when no requirement applies to the member.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import { DutyClearance, MemberView, SCREENING_STATUS_LABELS } from '../types';
import type { MyScreeningItem, MyScreenings, ScreeningRecord } from '../types';
import { Skeleton } from '../../../components/ux/Skeleton';
import { getLoadFailureMessage } from '../../../utils/errorHandling';
import { formatCalendarDate, formatTimeOfDay } from '../../../utils/dateFormatting';
import { MyAppointmentDialog } from './MyAppointmentDialog';
import { MyScreeningDoneDialog } from './MyScreeningDoneDialog';

const LONG_DATE: Intl.DateTimeFormatOptions = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };

/** The member's standing in words, from the grade's own flags. */
function standing(item: MyScreeningItem): { text: string; tone: 'ok' | 'soon' | 'due' } {
  if (item.awaiting_result_since) {
    const visit = `Visit on ${formatCalendarDate(item.awaiting_result_since)}, waiting on the doctor`;
    return item.is_compliant
      ? { text: `Up to date. ${visit}`, tone: 'ok' }
      : { text: `Not up to date yet. ${visit}`, tone: 'due' };
  }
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

/** The member's own duty determination; nothing when no duty requirement applies. */
const DutyDetermination: React.FC<{ clearance: DutyClearance }> = ({ clearance }) => {
  if (clearance === DutyClearance.NOT_APPLICABLE) return null;
  const cleared = clearance === DutyClearance.CLEARED;
  const Icon = cleared ? ShieldCheck : ShieldAlert;
  return (
    <p
      className={`flex items-start gap-2 text-sm font-medium ${
        cleared ? 'text-green-800 dark:text-green-300' : 'text-red-800 dark:text-red-300'
      }`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {cleared
        ? 'You are cleared for duty.'
        : 'You are not cleared for duty. Contact your medical officer to arrange what is due.'}
    </p>
  );
};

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
  const [records, setRecords] = useState<ScreeningRecord[]>([]);
  const [recordsStale, setRecordsStale] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await medicalScreeningService.getMyScreenings();
      setMine(next);
      setRecords(next.member_view === MemberView.FULL ? await medicalScreeningService.getMyRecords() : []);
      setRecordsStale(false);
    } catch (err: unknown) {
      setError(getLoadFailureMessage(err, 'your physicals'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A booking or a "done" changes the member's own records too.
  const refreshRecords = async (next: MyScreenings) => {
    if (next.member_view !== MemberView.FULL) return;
    try {
      setRecords(await medicalScreeningService.getMyRecords());
      setRecordsStale(false);
    } catch {
      // The standing above is already current; the list below it is not, so
      // the member is told rather than left reading the old history.
      setRecordsStale(true);
    }
  };

  if (loading) {
    return (
      <div className="mb-6" role="status" aria-label="Loading your physicals" data-loading-indicator="">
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

  if (!mine) return null;

  if (mine.member_view === MemberView.DETERMINATION) {
    if (mine.duty_clearance === DutyClearance.NOT_APPLICABLE) return null;
    return (
      <section className="card mb-6 p-4 sm:p-6" aria-labelledby="my-physicals-heading">
        <h2 id="my-physicals-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
          Your physicals
        </h2>
        <DutyDetermination clearance={mine.duty_clearance} />
      </section>
    );
  }

  // Records outlive the requirements they were filed under: a member whose
  // last requirement was retired still has their history under full record.
  if (mine.items.length === 0 && records.length === 0) return null;

  return (
    <section className="card mb-6 p-4 sm:p-6" aria-labelledby="my-physicals-heading">
      <h2 id="my-physicals-heading" className="text-theme-text-primary text-lg font-semibold">
        Your physicals
      </h2>
      <div className="mt-2">
        <DutyDetermination clearance={mine.duty_clearance} />
      </div>
      {mine.items.length > 0 && (
        <>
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
                    {item.awaiting_result_since && item.is_compliant && item.hard_limit_on && (
                      <p className="text-theme-text-secondary mt-1 text-sm">
                        This counts until {formatCalendarDate(item.hard_limit_on)} at the latest, unless the doctor
                        clears you first.
                      </p>
                    )}
                    {item.follow_up_needed && (
                      <div className="alert-warning text-theme-text-primary mt-2 text-sm">
                        <p className="font-medium">
                          Your medical office needs this from you
                          {item.follow_up_due ? ` by ${formatCalendarDate(item.follow_up_due)}` : ''}:
                        </p>
                        <p className="mt-1 break-words whitespace-pre-line">{item.follow_up_needed}</p>
                      </div>
                    )}
                    {item.appointment && (
                      <p className="text-theme-text-secondary mt-1 flex items-center gap-1.5 text-sm">
                        <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
                        Booked for {formatCalendarDate(item.appointment.scheduled_date, LONG_DATE)}
                        {item.appointment.scheduled_time
                          ? ` at ${formatTimeOfDay(item.appointment.scheduled_time)}`
                          : ''}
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
        </>
      )}

      {recordsStale && (
        <div className="alert-warning mt-6 flex flex-wrap items-center justify-between gap-3" role="alert">
          <span>Your change was saved, but we could not refresh your records. The list below may be out of date.</span>
          <button
            type="button"
            onClick={() => void refreshRecords(mine)}
            className="btn-secondary text-sm"
            aria-label="Refresh your records"
          >
            Try again
          </button>
        </div>
      )}

      {records.length > 0 && (
        <div className="border-theme-surface-border mt-6 border-t pt-4">
          <h3 className="text-theme-text-primary text-base font-semibold">Your records</h3>
          <ul className="divide-theme-surface-border mt-2 divide-y">
            {records.map((record) => (
              <li key={record.id} className="py-3 text-sm first:pt-0 last:pb-0">
                <p className="text-theme-text-primary font-medium">
                  {record.requirement_name ?? 'Screening'} — {SCREENING_STATUS_LABELS[record.status] ?? record.status}
                </p>
                <p className="text-theme-text-secondary">
                  {record.completed_date ? `Completed ${formatCalendarDate(record.completed_date)}` : 'Not completed'}
                  {record.expiration_date ? ` — expires ${formatCalendarDate(record.expiration_date)}` : ''}
                  {record.provider_name ? ` — ${record.provider_name}` : ''}
                </p>
                {record.result_summary && (
                  <p className="text-theme-text-secondary mt-1 whitespace-pre-line">{record.result_summary}</p>
                )}
                {record.notes && <p className="text-theme-text-muted mt-1 whitespace-pre-line">{record.notes}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <MyAppointmentDialog
        item={booking}
        onClose={() => setBooking(null)}
        onSaved={(next) => {
          setMine(next);
          setBooking(null);
          void refreshRecords(next);
        }}
      />
      <MyScreeningDoneDialog
        item={marking}
        offersHours={mine.claims_admin_hours}
        onClose={() => setMarking(null)}
        onSaved={(next) => {
          setMine(next);
          setMarking(null);
          void refreshRecords(next);
        }}
      />
    </section>
  );
};
