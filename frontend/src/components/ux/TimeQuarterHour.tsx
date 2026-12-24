/**
 * TimeQuarterHour — Quarter-hour time picker with separate hour/minute selects
 *
 * Renders two side-by-side `<select>` dropdowns: one for hour (12-hour with
 * AM/PM) and one for minute (00, 15, 30, 45). Emits "HH:MM" in 24-hour format.
 */

import React, { useMemo } from 'react';

interface TimeQuarterHourProps {
  /** Time string in "HH:MM" 24-hour format, e.g. "09:30" */
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  className?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean | undefined;
  placeholder?: string;
  'aria-label'?: string;
  /**
   * From FormField, which wraps this picker by its `id` (the hour select, the
   * one the label names). Put on each select, so a refusal is announced
   * wherever focus lands, not only shown under them.
   */
  'aria-invalid'?: true | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: true | undefined;
  /**
   * Show a value's real minute when it is not on a quarter hour (09:07 reads
   * as 9:07, offered as an extra option) instead of flooring it for display.
   * For a caller whose value can carry any minute — a recorded check-in — so
   * the picker never shows a different time from the one that will be saved.
   */
  preserveOffQuarterMinute?: boolean;
}

// Callers pass `form-input`: `w-full` with 16px side padding. Three of those in
// one row shrink on a phone until "12" and "AM" no longer fit beside the native
// arrow and the value disappears, and widening them instead pushes the row past
// a 320px screen. So each select keeps a 4.25rem floor with 8px side padding:
// room for its value, above the 44px touch minimum, and the row stays inside
// 320px. Inline rather than `min-w-*` / `px-*` classes because index.css resets
// `min-width: 0` on phone-width selects in unlayered CSS, which outranks
// utilities, and a padding class could lose to the caller's `form-input`.
// `width: auto` overrides that `w-full` too: the row wraps when its column is
// too narrow for all three, and a 100% width would give each select a line of
// its own instead of wrapping only the last one.
const SELECT_FIT = { width: 'auto', minWidth: '4.25rem', paddingLeft: '0.5rem', paddingRight: '0.5rem' } as const;

const HOURS_12 = Array.from({ length: 12 }, (_, i) => {
  const hour12 = i === 0 ? 12 : i;
  return { display: String(hour12), value: i };
});

const MINUTE_OPTIONS = ['00', '15', '30', '45'] as const;

function parse24(time: string, preserveMinute: boolean): { hour24: number; minute: number } | null {
  const parts = time.split(':');
  const h = parseInt(parts[0] ?? '', 10);
  const m = parseInt(parts[1] ?? '', 10);
  if (isNaN(h) || isNaN(m)) return null;
  return { hour24: h, minute: preserveMinute ? m : Math.floor(m / 15) * 15 };
}

function to24(hour12Index: number, period: 'AM' | 'PM'): number {
  // hour12Index: 0=12, 1=1, 2=2, …, 11=11
  if (period === 'AM') return hour12Index; // 0→0, 1→1, …, 11→11
  return hour12Index + 12; // 0→12, 1→13, …, 11→23
}

const TimeQuarterHour: React.FC<TimeQuarterHourProps> = ({
  value,
  onChange,
  className,
  id,
  required,
  disabled,
  placeholder,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'aria-required': ariaRequired,
  preserveOffQuarterMinute = false,
}) => {
  const parsed = useMemo(
    () => (value ? parse24(value, preserveOffQuarterMinute) : null),
    [value, preserveOffQuarterMinute]
  );

  const hour12Index = parsed ? parsed.hour24 % 12 : null;
  const minute = parsed ? parsed.minute : null;
  const period: 'AM' | 'PM' = parsed ? (parsed.hour24 < 12 ? 'AM' : 'PM') : 'AM';

  const minuteOptions = useMemo(() => {
    const quarters: string[] = [...MINUTE_OPTIONS];
    if (minute === null || minute % 15 === 0) return quarters;
    const actual = String(minute).padStart(2, '0');
    return [...quarters, actual].sort();
  }, [minute]);

  const emit = (h12: number, m: number, p: 'AM' | 'PM') => {
    const h24 = to24(h12, p);
    const val = `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    onChange({ target: { value: val } });
  };

  const handleHourChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newH = parseInt(e.target.value, 10);
    if (isNaN(newH)) return;
    emit(newH, minute ?? 0, period);
  };

  const handleMinuteChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newM = parseInt(e.target.value, 10);
    if (isNaN(newM)) return;
    emit(hour12Index ?? 0, newM, period);
  };

  const handlePeriodChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newP = e.target.value as 'AM' | 'PM';
    emit(hour12Index ?? 0, minute ?? 0, newP);
  };

  const label = ariaLabel || placeholder || 'Time';

  return (
    // Three selects at their 4.25rem floor need ~14rem. In a column narrower
    // than that — a two-column form on an iPad in portrait — `shrink-0` alone
    // let AM/PM run into the next field; capped and wrapping, it drops below.
    <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
      <select
        id={id}
        value={hour12Index !== null ? String(hour12Index) : ''}
        onChange={handleHourChange}
        className={className}
        style={SELECT_FIT}
        required={required}
        disabled={disabled}
        aria-label={`${label} hour`}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-required={ariaRequired}
      >
        {hour12Index === null && <option value="">--</option>}
        {HOURS_12.map((h) => (
          <option key={h.value} value={String(h.value)}>
            {h.display}
          </option>
        ))}
      </select>

      <span className="text-theme-text-secondary font-medium select-none">:</span>

      <select
        value={minute !== null ? String(minute).padStart(2, '0') : ''}
        onChange={handleMinuteChange}
        className={className}
        style={SELECT_FIT}
        required={required}
        disabled={disabled}
        aria-label={`${label} minute`}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-required={ariaRequired}
      >
        {minute === null && <option value="">--</option>}
        {minuteOptions.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>

      <select
        value={period}
        onChange={handlePeriodChange}
        className={className}
        style={SELECT_FIT}
        disabled={disabled}
        aria-label={`${label} AM/PM`}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
};

export default TimeQuarterHour;
