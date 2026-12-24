/**
 * DateTimeQuarterHour — Date + quarter-hour time picker
 *
 * Combines a native date picker with the TimeQuarterHour component
 * (separate hour/minute/AM-PM selects offering 15-minute increments).
 *
 * A value already carrying an off-quarter minute (a recorded check-in at 9:07)
 * is shown as it is rather than floored. Flooring changed only what was on
 * screen: the parent kept, and submitted, 9:07 — Edit Times showed 9:00–1:00
 * and saved 233 minutes.
 */

import React, { useMemo } from 'react';
import TimeQuarterHour from './TimeQuarterHour';
import { getTodayLocalDate } from '../../utils/dateFormatting';

interface DateTimeQuarterHourProps {
  /** datetime-local string, e.g. "2026-03-14T09:30" */
  value: string;
  onChange: (value: string) => void;
  className?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean | undefined;
  /**
   * Department timezone. Without it, a member who picks a time before picking
   * a date gets the *browser's* today, which is a day out either side of
   * midnight for anyone not in the department's own timezone.
   */
  timezone?: string | undefined;
  /**
   * Names the time selects ("Start time" → "Start time hour", …). Without it
   * every picker on a form announces "Time hour", so a start and an end are
   * indistinguishable to a screen reader.
   */
  timeLabel?: string | undefined;
  /** Earliest selectable calendar date (YYYY-MM-DD), passed to the native date input. */
  min?: string | undefined;
  /**
   * The date (YYYY-MM-DD) a time picked before any date lands on, in place of
   * today. A correction to a past event otherwise saves today's date and
   * credits a day of attendance (Edit Times' empty check-out box).
   */
  defaultDate?: string | undefined;
  /** Error and required state from a wrapping FormField, carried by the date input the label names. */
  'aria-invalid'?: true | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: true | undefined;
}

const DateTimeQuarterHour: React.FC<DateTimeQuarterHourProps> = ({
  value,
  onChange,
  className,
  id,
  required,
  disabled,
  timezone,
  timeLabel,
  min,
  defaultDate,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'aria-required': ariaRequired,
}) => {
  const { datePart, timePart } = useMemo(() => {
    if (!value) return { datePart: '', timePart: '' };
    const sep = value.includes('T') ? 'T' : ' ';
    const [d, t] = value.split(sep);
    return { datePart: d ?? '', timePart: (t ?? '09:00').slice(0, 5) };
  }, [value]);

  const handleDateChange = (newDate: string) => {
    // Clearing the date clears the value. Keeping the time would emit "T09:00",
    // which is truthy, so an optional field (an API key's expiry, an attendance
    // request's arrival time) read as filled and was sent as a 1900 instant.
    if (!newDate) {
      onChange('');
      return;
    }
    const time = timePart || '09:00';
    onChange(`${newDate}T${time}`);
  };

  const handleTimeChange = (newTime: string) => {
    const date = datePart || defaultDate || getTodayLocalDate(timezone);
    onChange(`${date}T${newTime}`);
  };

  return (
    // Wraps rather than shrinking: the time selects keep a minimum width, so on
    // a phone the time row drops below the date instead of crushing both.
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="date"
        id={id}
        required={required}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-required={ariaRequired}
        value={datePart}
        {...(min ? { min } : {})}
        onChange={(e) => handleDateChange(e.target.value)}
        className={className}
        style={{ flex: '1 1 10rem', minWidth: '10rem' }}
      />
      <TimeQuarterHour
        value={timePart}
        onChange={(e) => handleTimeChange(e.target.value)}
        disabled={disabled}
        preserveOffQuarterMinute
        {...(className ? { className } : {})}
        {...(timeLabel ? { 'aria-label': timeLabel } : {})}
      />
    </div>
  );
};

export default DateTimeQuarterHour;
