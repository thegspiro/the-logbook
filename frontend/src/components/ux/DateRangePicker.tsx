/**
 * Date Range Picker Component (#31)
 *
 * Allows users to select a date range for filtering views
 * like events, training records, and audit logs.
 */

import React, { useId, useMemo, useRef, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import { getTodayLocalDate, toLocalDateString } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  onChange: (start: string, end: string) => void;
  className?: string;
  label?: string;
}

/**
 * First day of the month (or year) that `today` falls in.
 *
 * `today` is already the department's calendar date, so this is string
 * arithmetic. Building `new Date(y, m, 1)` instead makes local midnight on the
 * first and then reformats that *instant* in the department zone — for a
 * browser east of it, Aug 1 00:00 in New York is Jul 31 in Los Angeles, so
 * "This month" quietly began in the previous month.
 */
const startOfMonth = (today: string): string => `${today.slice(0, 7)}-01`;
const startOfYear = (today: string): string => `${today.slice(0, 4)}-01-01`;

const buildPresets = (tz: string) => [
  {
    label: 'Today',
    getDates: () => {
      const d = getTodayLocalDate(tz);
      return [d, d];
    },
  },
  {
    label: 'Last 7 days',
    getDates: () => {
      const e = new Date();
      const s = new Date(e);
      s.setDate(s.getDate() - 7);
      return [toLocalDateString(s, tz), getTodayLocalDate(tz)];
    },
  },
  {
    label: 'Last 30 days',
    getDates: () => {
      const e = new Date();
      const s = new Date(e);
      s.setDate(s.getDate() - 30);
      return [toLocalDateString(s, tz), getTodayLocalDate(tz)];
    },
  },
  {
    label: 'This month',
    getDates: () => {
      const today = getTodayLocalDate(tz);
      return [startOfMonth(today), today];
    },
  },
  {
    label: 'Last 90 days',
    getDates: () => {
      const e = new Date();
      const s = new Date(e);
      s.setDate(s.getDate() - 90);
      return [toLocalDateString(s, tz), getTodayLocalDate(tz)];
    },
  },
  {
    label: 'This year',
    getDates: () => {
      const today = getTodayLocalDate(tz);
      return [startOfYear(today), today];
    },
  },
];

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  startDate,
  endDate,
  onChange,
  className = '',
  label,
}) => {
  const tz = useTimezone();
  const presets = useMemo(() => buildPresets(tz), [tz]);
  const [showPresets, setShowPresets] = useState(false);
  const presetsButtonRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();

  const handleClear = () => {
    onChange('', '');
  };

  const hasValue = startDate || endDate;

  return (
    <div className={`relative ${className}`}>
      {/* Not a <label>: it names two fields, so it labels their group. */}
      {label && (
        <span id={labelId} className="form-label">
          {label}
        </span>
      )}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        {...(label ? { 'aria-labelledby': labelId } : {})}
      >
        <div className="card bg-theme-input-bg border-theme-input-border flex w-full min-w-0 items-center gap-1 max-sm:flex-col max-sm:items-stretch sm:w-auto">
          <div className="flex items-center pl-3 max-sm:hidden">
            <Calendar className="text-theme-text-muted h-4 w-4" />
          </div>
          <input
            type="date"
            value={startDate}
            onChange={(e) => onChange(e.target.value, endDate)}
            className="text-theme-text-primary focus:ring-theme-focus-ring touch:min-h-11 min-w-0 flex-1 rounded-sm bg-transparent px-2 py-1.5 text-sm focus:ring-2 focus:outline-hidden max-sm:w-full sm:flex-none"
            aria-label="Start date"
          />
          <span className="text-theme-text-muted text-sm max-sm:hidden">&ndash;</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => onChange(startDate, e.target.value)}
            className="text-theme-text-primary focus:ring-theme-focus-ring touch:min-h-11 min-w-0 flex-1 rounded-sm bg-transparent px-2 py-1.5 text-sm focus:ring-2 focus:outline-hidden max-sm:w-full sm:flex-none"
            aria-label="End date"
          />
          {hasValue && (
            <button
              type="button"
              onClick={handleClear}
              className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-[44px] touch:min-w-[44px] inline-flex items-center justify-center p-1.5"
              aria-label="Clear date range"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Escape closes the menu from its button or any preset: the scrim
            behind it answers only a click, so a keyboard user who opened it
            had no way to put it away. Handled here rather than with
            useEscapeToClose, which would add a module to the first load.
            It stops there: useDialog listens on the document in the bubble
            phase, so an Escape let through would also close a dialog the
            picker sits in (the narrow Equipment Check Reports filter). */}
        <div
          className="relative"
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !showPresets) return;
            e.stopPropagation();
            setShowPresets(false);
            presetsButtonRef.current?.focus();
          }}
        >
          <button
            ref={presetsButtonRef}
            type="button"
            onClick={() => setShowPresets(!showPresets)}
            className="text-theme-text-muted hover:text-theme-text-primary border-theme-surface-border hover:bg-theme-surface-hover touch:min-h-11 rounded-lg border px-2.5 py-1.5 text-sm transition-colors"
            aria-expanded={showPresets}
            aria-haspopup="true"
          >
            Presets
          </button>
          {showPresets && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setShowPresets(false)} aria-hidden="true" />
              <div className="popover-panel absolute top-full left-0 z-20 mt-1 min-w-[140px] py-1" role="menu">
                {presets.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const [s, e] = preset.getDates();
                      if (s && e) onChange(s, e);
                      setShowPresets(false);
                    }}
                    className="text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-11 w-full px-3 py-1.5 text-left text-sm transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
