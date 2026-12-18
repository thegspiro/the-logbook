import React from 'react';
import { Clock, Repeat, AlertTriangle, Lock } from 'lucide-react';
import type { RecurrencePattern } from '../../../types/event';
import { formatDateCustom, formatTime, localToUTC } from '../../../utils/dateFormatting';
import DateTimeQuarterHour from '../../ux/DateTimeQuarterHour';
import { FIELD_ERROR_CLASS, FormField } from '../../ux/FormField';
import {
  EVENT_FIELD_IDS,
  MONTHS,
  ORDINALS,
  RECURRENCE_PATTERNS,
  WEEKDAYS,
  checkboxClass,
  inputClass,
  labelClass,
  selectClass,
} from '../eventFormConstants';
import type { EventFormModel } from '../useEventFormModel';
import { VolunteerSetupSelect } from '../../staffing/VolunteerSetupSelect';
import { volunteerArrivalLabel } from '../../../utils/volunteerSetup';

interface ScheduleSectionProps {
  model: Pick<
    EventFormModel,
    | 'tz'
    | 'formData'
    | 'update'
    | 'fieldErrors'
    | 'attendanceLocked'
    | 'scheduleLockHintId'
    | 'handleStartDateChange'
    | 'canSetVolunteerSetup'
    | 'conflicts'
    | 'setDuration'
    | 'isRecurring'
    | 'setIsRecurring'
    | 'recurrencePattern'
    | 'handleRecurrencePatternChange'
    | 'isRolling'
    | 'setIsRolling'
    | 'recurrenceEndDate'
    | 'handleRecurrenceEndDateChange'
    | 'recurrenceCustomDays'
    | 'toggleRecurrenceCustomDay'
    | 'recurrenceWeekOrdinal'
    | 'setRecurrenceWeekOrdinal'
    | 'recurrenceWeekday'
    | 'setRecurrenceWeekday'
    | 'recurrenceMonth'
    | 'setRecurrenceMonth'
    | 'newExceptionDate'
    | 'setNewExceptionDate'
    | 'recurrenceExceptions'
    | 'setRecurrenceExceptions'
  >;
  /** Offer the recurring-series controls under the schedule. */
  showRecurrence: boolean;
  /** Said after how a rolling series extends itself, for what else it copies. */
  rollingHint?: React.ReactNode;
}

const QUICK_DURATION_HINT_ID = 'quick-duration-hint';
const VOLUNTEER_SETUP_HINT_ID = 'volunteer-setup-hint';

/**
 * What the setup time does, with the arrival time once there is one to name.
 * `start` is the form's own "YYYY-MM-DDTHH:mm" in the department's timezone,
 * so the arithmetic is done on the wall clock and no conversion is needed.
 */
function volunteerSetupHint(start: string, minutes: number | null | undefined, tz: string): string {
  // The form's start is a wall-clock value in the department's zone. It is
  // turned into the instant it names before the setup time is taken off, as
  // the server does, so an arrival that falls across a clock change reads the
  // time the signup sheet will really start at.
  const arrival = volunteerArrivalLabel(localToUTC(start, tz), minutes, tz);
  if (!arrival) {
    return 'The public is told the start time. Volunteers are told to arrive this much earlier to set up.';
  }
  return `Volunteers arrive at ${arrival}. The public is told the start time, and the volunteer signup sheet starts at the arrival time.`;
}
const CUSTOM_DAYS_ERROR_ID = 'recurrence-custom-days-error';

/** The time zone as a member names it ("Eastern"), or its id when it has no such name. */
const zoneName = (tz: string): string => {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value;
    return name && !name.startsWith('GMT') ? name.replace(/ Time$/, '') : tz;
  } catch {
    return tz;
  }
};

const CONFLICT_START: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};

/** "Mon, Nov 16, 6:30 PM – 7:30 PM", naming the end's day only when it differs. */
const conflictWhen = (startIso: string, endIso: string, tz: string): string => {
  const sameDay =
    formatDateCustom(startIso, { year: 'numeric', month: 'numeric', day: 'numeric' }, tz) ===
    formatDateCustom(endIso, { year: 'numeric', month: 'numeric', day: 'numeric' }, tz);
  const end = sameDay ? formatTime(endIso, tz) : formatDateCustom(endIso, CONFLICT_START, tz);
  return `${formatDateCustom(startIso, CONFLICT_START, tz)} – ${end}`;
};

/** Start and end, conflicts, quick durations and, when offered, recurrence. */
export const ScheduleSection: React.FC<ScheduleSectionProps> = ({ model, showRecurrence, rollingHint }) => {
  const {
    tz,
    formData,
    update,
    fieldErrors,
    attendanceLocked,
    scheduleLockHintId,
    handleStartDateChange,
    conflicts,
    setDuration,
    isRecurring,
    setIsRecurring,
    recurrencePattern,
    handleRecurrencePatternChange,
    isRolling,
    setIsRolling,
    recurrenceEndDate,
    handleRecurrenceEndDateChange,
    recurrenceCustomDays,
    toggleRecurrenceCustomDay,
    recurrenceWeekOrdinal,
    setRecurrenceWeekOrdinal,
    recurrenceWeekday,
    setRecurrenceWeekday,
    recurrenceMonth,
    setRecurrenceMonth,
    newExceptionDate,
    setNewExceptionDate,
    recurrenceExceptions,
    setRecurrenceExceptions,
  } = model;
  return (
    <section className="space-y-6">
      <h2 className="text-theme-text-primary flex items-center space-x-2 text-xl font-bold">
        <Clock className="h-5 w-5 text-red-700" />
        <span>Schedule</span>
      </h2>
      {attendanceLocked && (
        <p id={scheduleLockHintId} className="text-theme-text-muted flex items-center gap-1.5 text-sm">
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
          Locked while attendance is finalized.
        </p>
      )}

      {/* A disabled fieldset disables every control inside it, including the
          date and time pickers, which have no disabled prop of their own. */}
      <fieldset
        disabled={attendanceLocked}
        aria-describedby={attendanceLocked ? scheduleLockHintId : undefined}
        className="min-w-0 space-y-6 disabled:opacity-60"
      >
        {/* Every control inside is disabled and out of the tab order, so
            the group's name is what a screen reader announces on reaching it. */}
        {attendanceLocked && <legend className="sr-only">Schedule, locked while attendance is finalized</legend>}
        {/* Side by side only from lg: a date and three time selects need about
            380px, and a tablet's half-width column is under 200. */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <FormField id="start-datetime" label="Start Date & Time" required error={fieldErrors.start_datetime}>
            {(field) => (
              <DateTimeQuarterHour
                {...field}
                timeLabel="Start time"
                timezone={tz}
                value={formData.start_datetime}
                onChange={(val) => handleStartDateChange(val)}
                className={inputClass}
              />
            )}
          </FormField>
          <FormField id="end-datetime" label="End Date & Time" required error={fieldErrors.end_datetime}>
            {(field) => (
              <DateTimeQuarterHour
                {...field}
                timeLabel="End time"
                timezone={tz}
                value={formData.end_datetime}
                onChange={(val) => update({ end_datetime: val })}
                className={inputClass}
              />
            )}
          </FormField>
        </div>

        {/* The second time an outreach event has (owner decision,
            2026-12-17): the public is told the start above, the volunteers
            staffing it are told to arrive this much earlier. */}
        {model.canSetVolunteerSetup && (
          <div>
            <label htmlFor="volunteer-setup-minutes" className={labelClass}>
              Volunteer Setup
            </label>
            <VolunteerSetupSelect
              id="volunteer-setup-minutes"
              value={formData.volunteer_setup_minutes}
              onChange={(minutes) => update({ volunteer_setup_minutes: minutes })}
              className={selectClass}
              aria-describedby={VOLUNTEER_SETUP_HINT_ID}
            />
            <p id={VOLUNTEER_SETUP_HINT_ID} className="text-theme-text-muted mt-1 text-sm">
              {volunteerSetupHint(formData.start_datetime, formData.volunteer_setup_minutes, tz)}
            </p>
          </div>
        )}

        {/* Conflict Warning */}
        {conflicts.length > 0 && (
          <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4" role="status" aria-live="polite">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-yellow-700 dark:text-yellow-400" />
              <div>
                <p className="text-sm font-semibold text-yellow-800 dark:text-yellow-200">Schedule conflict</p>
                <p className="mt-1 text-sm text-yellow-700 dark:text-yellow-300">
                  This time overlaps with {conflicts.length === 1 ? 'another event' : 'other events'}:
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {conflicts.map((evt) => (
                    <li key={evt.id} className="text-sm text-yellow-700 dark:text-yellow-300">
                      {`${evt.title} (${conflictWhen(evt.start_datetime, evt.end_datetime, tz)})`}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-sm text-yellow-700 dark:text-yellow-300">Advisory only: you can still save.</p>
              </div>
            </div>
          </div>
        )}

        {/* Quick Duration */}
        <div>
          <span className={labelClass}>Quick Duration</span>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 4, 8].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setDuration(h)}
                // Each sets the end from the start, so none can act before there is one.
                disabled={!formData.start_datetime}
                aria-describedby={QUICK_DURATION_HINT_ID}
                className="text-theme-text-secondary border-theme-surface-border hover:bg-theme-surface-secondary focus:ring-theme-focus-ring touch-target-phone rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-60"
              >
                {h} {h === 1 ? 'hour' : 'hours'}
              </button>
            ))}
          </div>
          <p id={QUICK_DURATION_HINT_ID} className="text-theme-text-muted mt-2 text-sm">
            {formData.start_datetime
              ? `Sets the end from the start. Times are in the department's time zone (${zoneName(tz)}).`
              : 'Set a start date and time to use these.'}
          </p>
        </div>
      </fieldset>

      {/* Recurrence */}
      {showRecurrence && (
        <>
          <label className="mobile-touch-target flex items-center justify-start space-x-3 pt-2">
            <input
              type="checkbox"
              id="is-recurring"
              checked={isRecurring}
              onChange={(e) => setIsRecurring(e.target.checked)}
              className={checkboxClass}
            />
            <span className="text-theme-text-secondary flex items-center gap-2 text-sm">
              <Repeat className="h-4 w-4" />
              Make this a recurring event
            </span>
          </label>

          {isRecurring && (
            <div className="space-y-4 border-l-2 border-red-500/30 pl-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="recurrence-pattern" className={labelClass}>
                    Repeats{' '}
                    <span className={FIELD_ERROR_CLASS} aria-hidden="true">
                      *
                    </span>
                  </label>
                  <select
                    id="recurrence-pattern"
                    value={recurrencePattern}
                    onChange={(e) => handleRecurrencePatternChange(e.target.value as RecurrencePattern)}
                    className={selectClass}
                  >
                    {RECURRENCE_PATTERNS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                {/* A heading for what it groups, as Days of the Week is: no
                    control of its own to label. */}
                <div role="group" aria-labelledby="recurrence-duration-label">
                  <span id="recurrence-duration-label" className={labelClass}>
                    Duration
                  </span>
                  <div className="space-y-3">
                    <label className="mobile-touch-target flex cursor-pointer items-center justify-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={isRolling}
                        onChange={(e) => setIsRolling(e.target.checked)}
                        className={checkboxClass}
                      />
                      <span className="text-theme-text-secondary">Rolling 12-month cycle</span>
                    </label>
                    {isRolling && (
                      <p className="text-theme-text-muted text-xs">
                        New occurrences are added automatically so the series always runs 12 months ahead.
                        {rollingHint && <> {rollingHint}</>}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* A labelled row of its own, so the refusal under it sits
                  beneath a field the officer can see the name of. */}
              {!isRolling && (
                <FormField
                  id={EVENT_FIELD_IDS.recurrence_end_date}
                  label="Series end date"
                  required
                  error={fieldErrors.recurrence_end_date}
                >
                  {(field) => (
                    <input
                      {...field}
                      type="date"
                      value={recurrenceEndDate}
                      onChange={(e) => handleRecurrenceEndDateChange(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </FormField>
              )}

              {recurrencePattern === 'custom' && (
                <div role="group" aria-labelledby="recurrence-days-label">
                  <span id="recurrence-days-label" className={labelClass}>
                    Days of the Week{' '}
                    <span className={FIELD_ERROR_CLASS} aria-hidden="true">
                      *
                    </span>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAYS.map((day, index) => (
                      <button
                        key={day}
                        type="button"
                        // Mon takes the field's id, so a refusal can focus it.
                        id={index === 0 ? EVENT_FIELD_IDS.recurrence_custom_days : undefined}
                        aria-pressed={recurrenceCustomDays.includes(index)}
                        aria-invalid={fieldErrors.recurrence_custom_days ? true : undefined}
                        aria-describedby={fieldErrors.recurrence_custom_days ? CUSTOM_DAYS_ERROR_ID : undefined}
                        onClick={() => toggleRecurrenceCustomDay(index)}
                        className={`touch-target-phone rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                          recurrenceCustomDays.includes(index)
                            ? 'border-red-700 bg-red-700 text-white'
                            : 'text-theme-text-secondary border-theme-surface-border hover:bg-theme-surface-secondary'
                        }`}
                      >
                        {day}
                      </button>
                    ))}
                  </div>
                  {fieldErrors.recurrence_custom_days && (
                    <p id={CUSTOM_DAYS_ERROR_ID} className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                      {fieldErrors.recurrence_custom_days}
                    </p>
                  )}
                </div>
              )}

              {(recurrencePattern === 'monthly_weekday' || recurrencePattern === 'annually_weekday') && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="recurrence-ordinal" className={labelClass}>
                      Which Occurrence
                    </label>
                    <select
                      id="recurrence-ordinal"
                      value={recurrenceWeekOrdinal}
                      onChange={(e) => setRecurrenceWeekOrdinal(parseInt(e.target.value))}
                      className={selectClass}
                    >
                      {ORDINALS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="recurrence-weekday" className={labelClass}>
                      Day of Week
                    </label>
                    <select
                      id="recurrence-weekday"
                      value={recurrenceWeekday}
                      onChange={(e) => setRecurrenceWeekday(parseInt(e.target.value))}
                      className={selectClass}
                    >
                      {WEEKDAYS.map((day, index) => (
                        <option key={day} value={index}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {recurrencePattern === 'annually_weekday' && (
                <div className="max-w-xs">
                  <label htmlFor="recurrence-month" className={labelClass}>
                    Month
                  </label>
                  <select
                    id="recurrence-month"
                    value={recurrenceMonth}
                    onChange={(e) => setRecurrenceMonth(parseInt(e.target.value))}
                    className={selectClass}
                  >
                    {MONTHS.map((m, index) => (
                      <option key={m} value={index + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Exception Dates */}
              <div>
                <p className={labelClass}>Exception dates (dates to skip)</p>
                <div className="mb-2 flex items-center gap-2">
                  <input
                    type="date"
                    aria-label="Date to skip"
                    value={newExceptionDate}
                    onChange={(e) => setNewExceptionDate(e.target.value)}
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newExceptionDate && !recurrenceExceptions.includes(newExceptionDate)) {
                        setRecurrenceExceptions((prev) => [...prev, newExceptionDate]);
                        setNewExceptionDate('');
                      }
                    }}
                    disabled={!newExceptionDate}
                    className="touch-target-phone rounded-lg bg-red-700 px-4 py-2 text-sm font-medium whitespace-nowrap text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
                {recurrenceExceptions.length > 0 && (
                  <ul className="space-y-1">
                    {recurrenceExceptions.map((date) => (
                      <li
                        key={date}
                        className="bg-theme-surface-secondary flex items-center justify-between rounded px-3 py-1.5 text-sm"
                      >
                        <span className="text-theme-text-primary">{date}</span>
                        <button
                          type="button"
                          onClick={() => setRecurrenceExceptions((prev) => prev.filter((d) => d !== date))}
                          aria-label={`Remove ${date}`}
                          className="text-xs font-medium text-red-800 hover:text-red-900 dark:text-red-300 dark:hover:text-red-200"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3">
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  Each occurrence is created as its own event, which you can edit or cancel on its own.
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
