/**
 * A date that may be known only to the year or the month, with a "circa" box.
 *
 * The value is always an ISO date string ("1962-01-01" for a year-only date),
 * which is how the server stores it; the precision says how much of it is real.
 *
 * The month is a list and a year box rather than `type="month"`: Firefox and
 * Safari on a Mac draw that as a plain text box, where nothing typed key by
 * key is ever a whole month.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { FIELD_ERROR_CLASS } from '../../../components/ux/FormField';
import { DATE_PRECISION_LABELS, type DatePrecision } from '../types';

interface PartialDateInputProps {
  label: string;
  value: string | null;
  precision: DatePrecision;
  circa: boolean;
  onChange: (next: { value: string | null; precision: DatePrecision; circa: boolean }) => void;
  disabled?: boolean;
  /** Draws the asterisk beside the legend and sets aria-required on the date. */
  required?: boolean;
}

const MONTHS = [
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
];

const FULL_YEAR = /^[1-9]\d{3}$/;

const toYear = (value: string | null) => value?.slice(0, 4) ?? '';
/** A year-only date is stored as January 1, which names no month or day. */
const toMonth = (value: string | null, precision: DatePrecision) =>
  precision === 'year' ? '' : (value?.slice(5, 7) ?? '');
const toDay = (value: string | null, precision: DatePrecision) => (precision === 'day' ? (value ?? '') : '');

export const PartialDateInput: React.FC<PartialDateInputProps> = ({
  label,
  value,
  precision,
  circa,
  onChange,
  disabled = false,
  required = false,
}) => {
  const id = useId();
  const yearRef = useRef<HTMLInputElement>(null);
  const monthRef = useRef<HTMLSelectElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const [year, setYear] = useState(toYear(value));
  const [month, setMonth] = useState(toMonth(value, precision));
  const [day, setDay] = useState(toDay(value, precision));
  const [left, setLeft] = useState(false);

  // A half-typed date is reported as no date, so the boxes keep their own
  // text. They follow the value only when it is one they did not send.
  const [followed, setFollowed] = useState(value);
  if (value !== followed) {
    setFollowed(value);
    setYear(toYear(value));
    setMonth(toMonth(value, precision));
    setDay(toDay(value, precision));
  }

  const send = (next: string | null, known: DatePrecision = precision) => {
    setFollowed(next);
    onChange({ value: next, precision: known, circa });
  };
  const changePrecision = (known: DatePrecision) => {
    const wholeYear = FULL_YEAR.test(year);
    if (known === 'day') send(day || null, known);
    else if (known === 'month') send(wholeYear && month ? `${year}-${month}-01` : null, known);
    else send(wholeYear ? `${year}-01-01` : null, known);
  };
  const changeYear = (text: string) => {
    setYear(text);
    setDay('');
    if (precision === 'year') send(FULL_YEAR.test(text) ? `${text}-01-01` : null);
    else send(FULL_YEAR.test(text) && month ? `${text}-${month}-01` : null);
  };
  const changeMonth = (chosen: string) => {
    setMonth(chosen);
    setDay('');
    send(FULL_YEAR.test(year) && chosen ? `${year}-${chosen}-01` : null);
  };
  const changeDay = (chosen: string) => {
    setDay(chosen);
    setYear(toYear(chosen));
    setMonth(toMonth(chosen, 'day'));
    send(chosen || null);
  };

  const yearProblem =
    precision !== 'day' && !FULL_YEAR.test(year) && (year || (precision === 'month' && month))
      ? 'Enter a four-digit year.'
      : '';
  const monthProblem = precision === 'month' && year && !month ? 'Choose the month, or choose “Year only”.' : '';
  const dayProblem = precision === 'day' && !day && year ? 'Enter the full date, or choose “Year only”.' : '';
  const problem = disabled ? '' : yearProblem || monthProblem || dayProblem;

  // Held on the boxes as well, so a form does not save a date it is showing
  // but would store as none.
  useEffect(() => {
    yearRef.current?.setCustomValidity(yearProblem);
    monthRef.current?.setCustomValidity(monthProblem);
    dayRef.current?.setCustomValidity(dayProblem);
  }, [yearProblem, monthProblem, dayProblem, precision]);

  const yearBox = (name: string) => (
    <input
      ref={yearRef}
      aria-label={name}
      aria-required={required || undefined}
      aria-invalid={(left && Boolean(yearProblem)) || undefined}
      aria-describedby={left && problem ? `${id}-problem` : undefined}
      inputMode="numeric"
      maxLength={4}
      placeholder="YYYY"
      value={year}
      onChange={(e) => changeYear(e.target.value.trim())}
      className="form-input w-24"
    />
  );

  return (
    <fieldset
      className="min-w-0"
      disabled={disabled}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setLeft(true);
      }}
    >
      <legend className="form-label">
        {label}
        {required && (
          <span className={FIELD_ERROR_CLASS} aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </legend>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`${label}: how much is known`}
          value={precision}
          onChange={(e) => changePrecision(e.target.value as DatePrecision)}
          className="form-input w-auto"
        >
          {(Object.keys(DATE_PRECISION_LABELS) as DatePrecision[]).map((p) => (
            <option key={p} value={p}>
              {DATE_PRECISION_LABELS[p]}
            </option>
          ))}
        </select>
        {precision === 'year' && yearBox(label)}
        {precision === 'month' && (
          <>
            <select
              ref={monthRef}
              aria-label={`${label}: month`}
              aria-required={required || undefined}
              aria-invalid={(left && Boolean(monthProblem)) || undefined}
              aria-describedby={left && problem ? `${id}-problem` : undefined}
              value={month}
              onChange={(e) => changeMonth(e.target.value)}
              className="form-input w-auto"
            >
              <option value="">Month</option>
              {MONTHS.map((name, index) => (
                <option key={name} value={String(index + 1).padStart(2, '0')}>
                  {name}
                </option>
              ))}
            </select>
            {yearBox(`${label}: year`)}
          </>
        )}
        {precision === 'day' && (
          <input
            ref={dayRef}
            aria-label={label}
            aria-required={required || undefined}
            aria-invalid={(left && Boolean(dayProblem)) || undefined}
            aria-describedby={left && problem ? `${id}-problem` : undefined}
            type="date"
            value={day}
            onChange={(e) => changeDay(e.target.value)}
            className="form-input w-auto"
          />
        )}
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={circa}
            onChange={(e) => onChange({ value, precision, circa: e.target.checked })}
          />
          <span className="text-theme-text-primary">Approximate</span>
        </label>
      </div>
      {left && problem && (
        <p id={`${id}-problem`} role="alert" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
          {problem}
        </p>
      )}
    </fieldset>
  );
};
