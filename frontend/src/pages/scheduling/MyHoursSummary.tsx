/**
 * My Hours — the signed-in member's own shift hours and calls, month by month.
 *
 * Answers "how am I doing this year?" from the member's side. Everything here
 * is the caller's own attendance, so it needs no permission beyond being
 * signed in; the department-wide equivalent lives behind `scheduling.report`.
 *
 * **Credited and pending are never added together.** Hours count once an
 * officer finalizes the shift — the same rule the department's member-hours
 * report applies — so a member reading this screen and an officer reading that
 * report see the same number. Time already worked on a shift still awaiting
 * close-out is surfaced as its own line rather than folded into the total,
 * because a member who watched their hours drop after a close-out corrected a
 * check-out time would have no way to tell what happened.
 *
 * **The headline is every shift hour the member is credited with** — the
 * department's own credited hours plus the hours logged with other
 * departments (owner decision, 2026-11-16) — and the split between the two is
 * drawn and labelled under it on every card and every bar. The two sources
 * stay separate fields in the payload; the screen adds them, and never adds
 * the pending figure to either.
 *
 * The three cards read this month, the selected year, and all time. The middle
 * one follows the year picker rather than pinning to the current year, so it
 * can never state a figure the table beneath it contradicts.
 *
 * Given a `memberId`, the same view shows that member's history on their
 * profile — read from the endpoint that answers for any member to the member
 * themself or an officer with `scheduling.report` — so a profile and My Hours
 * can never disagree about what a member has done. On-call (recall) hours are
 * shown as a part of the hours, never added to them.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Flame, History, Loader2, TrendingUp } from 'lucide-react';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { MemberHoursHistory } from '../../modules/scheduling/services/api';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import { formatHours } from '../../utils/hoursFormatting';
import { formatNumber } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { HoursByMonthChart } from './HoursByMonthChart';
import { HoursByPosition } from './HoursByPosition';
import { monthTotalHours } from './hoursMonths';
import { MemberShiftHistory } from './MemberShiftHistory';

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
];

/** A count beside the department's own, for the part from other departments. */
const OutsideCount: React.FC<{ count: number | undefined }> = ({ count }) =>
  (count ?? 0) > 0 ? (
    <span className="text-theme-text-muted ml-1 text-xs font-normal">(+{formatNumber(count ?? 0)} outside)</span>
  ) : null;

const monthLabel = (month: number): string => MONTH_NAMES[month - 1] ?? '';

/**
 * Ceiling on the year picker's length. Not a limit on a member's career — it
 * bounds the list when one mistyped shift date (a shift filed under 1900)
 * would otherwise stretch the picker over a century of empty years.
 */
const MAX_YEARS_LISTED = 20;

interface StatCardProps {
  label: string;
  sublabel: string;
  /** Credited hours on the department's own shifts. */
  hours: number;
  shifts: number;
  calls: number;
  showCalls: boolean;
  /** Hours logged with other departments in the same period. */
  externalHours: number;
  externalShifts: number;
  /** Calls credited on other departments' units in the same period. */
  externalCalls: number;
  /** The part of `hours` worked on recall (on-call) shifts. */
  onCallHours: number;
  departmentLabel: string;
  icon: React.ReactNode;
}

const StatCard: React.FC<StatCardProps> = ({
  label,
  sublabel,
  hours,
  shifts,
  calls,
  showCalls,
  externalHours,
  externalShifts,
  externalCalls,
  onCallHours,
  departmentLabel,
  icon,
}) => {
  const total = hours + externalHours;
  const shiftCount = shifts + externalShifts;
  const callCount = calls + externalCalls;
  return (
    // Grouped and labelled so a screen reader announces which period a figure
    // belongs to; three bare numbers in a row carry that only visually.
    <div className="card p-4" role="group" aria-label={label}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-theme-text-secondary text-sm font-medium">{label}</p>
          <p className="text-theme-text-muted text-xs">{sublabel}</p>
        </div>
        <span className="text-violet-600 dark:text-violet-400" aria-hidden="true">
          {icon}
        </span>
      </div>
      <p className="text-theme-text-primary mt-3 text-3xl font-bold">
        {formatHours(total)}
        <span className="text-theme-text-secondary ml-1 text-base font-medium">hrs</span>
      </p>
      {/* The split bar repeats the two figures written under it, so it is
          hidden from assistive technology rather than read out twice. */}
      <div className="bg-theme-input-bg mt-2 flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
        {total > 0 && (
          <>
            <span className="h-full bg-violet-600 dark:bg-violet-400" style={{ width: `${(hours / total) * 100}%` }} />
            <span
              className="h-full bg-sky-600 dark:bg-sky-400"
              style={{ width: `${(externalHours / total) * 100}%` }}
            />
          </>
        )}
      </div>
      {externalHours > 0 && (
        <p className="text-theme-text-secondary mt-1.5 flex flex-wrap justify-between gap-x-3 text-sm">
          <span>
            {formatHours(hours)} {departmentLabel}
          </span>
          <span className="text-sky-800 dark:text-sky-300">+{formatHours(externalHours)} with other departments</span>
        </p>
      )}
      <p className="text-theme-text-secondary mt-1 text-sm">
        {formatNumber(shiftCount)} {shiftCount === 1 ? 'shift' : 'shifts'}
        {showCalls ? ` · ${formatNumber(callCount)} ${callCount === 1 ? 'call' : 'calls'}` : ''}
      </p>
      {onCallHours > 0 && (
        <p className="text-theme-text-secondary mt-1 text-sm">of which {formatHours(onCallHours)} hrs on call</p>
      )}
    </div>
  );
};

interface MyHoursSummaryProps {
  /** Show this member's history (their profile) instead of the caller's own. */
  memberId?: string | undefined;
  /** Called with the current year's history when it is read, never with a past year picked here. */
  onCurrentYear?: ((history: MemberHoursHistory) => void) | undefined;
}

export const MyHoursSummary: React.FC<MyHoursSummaryProps> = ({ memberId, onCurrentYear }) => {
  const own = memberId === undefined;
  const idPrefix = own ? 'my-hours' : 'member-hours';
  // 'off' hides the calls column outright: a department that does not record
  // call volume would otherwise read a column of zeros as a broken counter.
  const callTrackingMode = useSchedulingStore((s) => s.callTrackingMode);
  const loadSettings = useSchedulingStore((s) => s.loadSettings);
  const showCalls = callTrackingMode !== 'off';

  // Null until the first response names the year. The department's timezone
  // decides which year is current, and near midnight on 31 December the
  // browser's answer is the wrong one.
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [latestYear, setLatestYear] = useState<number | null>(null);
  const [history, setHistory] = useState<MemberHoursHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** A month chosen on the chart, opened and marked in the shift list. */
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const load = useCallback(
    async (year: number | null) => {
      setLoading(true);
      setError(null);
      try {
        const data = own
          ? await schedulingService.getMyHoursHistory(year ?? undefined)
          : await schedulingService.getMemberHoursHistory(memberId, year ?? undefined);
        setHistory(data);
        setSelectedYear((prev) => {
          if (prev !== data.year) setSelectedMonth(null);
          return data.year;
        });
        setLatestYear((prev) => (prev === null ? data.current_month.year : prev));
      } catch (err) {
        setError(getErrorMessage(err, own ? 'Failed to load your hours' : 'Failed to load shift history'));
      } finally {
        setLoading(false);
      }
    },
    [own, memberId]
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  useEffect(() => {
    if (history && history.year === history.current_month.year) onCurrentYear?.(history);
  }, [history, onCurrentYear]);

  const years = useMemo(() => {
    const newest = latestYear ?? history?.year ?? selectedYear;
    if (newest === null || newest === undefined) return [];
    const earliest = Math.min(history?.earliest_year ?? newest, selectedYear ?? newest, newest);
    const oldest = Math.max(earliest, newest - (MAX_YEARS_LISTED - 1));
    const list: number[] = [];
    for (let y = newest; y >= oldest; y--) list.push(y);
    return list;
  }, [history?.earliest_year, history?.year, latestYear, selectedYear]);

  const peakHours = useMemo(() => {
    if (!history) return 0;
    return history.months.reduce((max, m) => Math.max(max, monthTotalHours(m)), 0);
  }, [history]);

  const insights = useMemo(() => {
    if (!history) return null;
    const active = history.months.filter((m) => monthTotalHours(m) > 0);
    const busiest = active.reduce<(typeof active)[number] | null>(
      (best, m) => (best === null || monthTotalHours(m) > monthTotalHours(best) ? m : best),
      null
    );
    const activeHours = active.reduce((sum, m) => sum + monthTotalHours(m), 0);
    return {
      busiest,
      activeMonths: active.length,
      averagePerActiveMonth: active.length > 0 ? activeHours / active.length : 0,
    };
  }, [history]);

  if (loading && !history) {
    return (
      <div
        className="flex items-center justify-center py-20"
        role="status"
        aria-live="polite"
        aria-label={own ? 'Loading your hours' : 'Loading shift history'}
      >
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
        <span className="sr-only">{own ? 'Loading your hours…' : 'Loading shift history…'}</span>
      </div>
    );
  }

  if (error && !history) {
    return (
      <div className="alert-danger flex items-start gap-2" role="alert">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p>{error}</p>
          <button onClick={() => void load(selectedYear)} className="mt-2 text-sm font-medium underline">
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!history) return null;

  const { current_month: current, totals, all_time: allTime } = history;
  const pendingHours = totals.pending_hours;

  // On a profile, three zeros and an empty chart take a screen to say nothing.
  // My Hours keeps them: that screen is also where a first shift is explained.
  // `years` also holds a year whose only shifts are outside ones awaiting approval.
  const nothingRecorded = history.earliest_year === null && !history.years?.length;
  if (!own && nothingRecorded) {
    return (
      <div>
        <h3 className="text-theme-text-primary text-lg font-semibold">Shift &amp; Call History</h3>
        <p className="text-theme-text-muted mt-1 text-sm">No shifts or calls recorded yet.</p>
      </div>
    );
  }

  // The picker can sit on a past year, and "This year" would then be a lie
  // about the figure beside it. Read off the payload rather than the browser
  // clock: the department's timezone decides which year is current.
  const isCurrentYear = history.year === current.year;
  const departmentLabel = history.department_label || 'This department';

  return (
    <div className="space-y-4">
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <h3 className="text-theme-text-primary text-lg font-semibold">{own ? 'My Hours' : 'Shift & Call History'}</h3>
          <p className="text-theme-text-muted text-sm">
            {own
              ? 'Hours and calls credited to you once a shift is closed out.'
              : 'Hours and calls credited once a shift is closed out, including on-call (recall) shifts.'}
          </p>
        </div>
        <div className="split-row-aside flex flex-wrap items-center gap-2">
          <label htmlFor={`${idPrefix}-year`} className="form-label mb-0">
            Year
          </label>
          <button
            type="button"
            className="btn-icon"
            aria-label="Previous year"
            disabled={loading || !years.includes(history.year - 1)}
            onClick={() => void load(history.year - 1)}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <select
            id={`${idPrefix}-year`}
            value={selectedYear ?? history.year}
            onChange={(e) => void load(Number(e.target.value))}
            className="form-input w-32"
            disabled={loading}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-icon"
            aria-label="Next year"
            disabled={loading || !years.includes(history.year + 1)}
            onClick={() => void load(history.year + 1)}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {loading && <Loader2 className="text-theme-text-muted h-4 w-4 animate-spin" aria-hidden="true" />}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          label="This month"
          sublabel={`${monthLabel(current.month)} ${current.year}`}
          hours={current.hours}
          shifts={current.shifts}
          calls={current.calls}
          showCalls={showCalls}
          externalHours={current.external_hours ?? 0}
          externalShifts={current.external_shifts ?? 0}
          externalCalls={current.external_calls ?? 0}
          departmentLabel={departmentLabel}
          onCallHours={current.on_call_hours ?? 0}
          icon={<Flame className="h-5 w-5" />}
        />
        <StatCard
          label={isCurrentYear ? 'This year' : String(history.year)}
          sublabel={isCurrentYear ? 'Year to date' : 'Full year'}
          hours={totals.hours}
          shifts={totals.shifts}
          calls={totals.calls}
          showCalls={showCalls}
          externalHours={totals.external_hours ?? 0}
          externalShifts={totals.external_shifts ?? 0}
          externalCalls={totals.external_calls ?? 0}
          departmentLabel={departmentLabel}
          onCallHours={totals.on_call_hours ?? 0}
          icon={<TrendingUp className="h-5 w-5" />}
        />
        <StatCard
          label="All time"
          sublabel={history.earliest_year === null ? 'No shifts yet' : `Since ${history.earliest_year}`}
          hours={allTime.hours}
          shifts={allTime.shifts}
          calls={allTime.calls}
          showCalls={showCalls}
          externalHours={allTime.external_hours ?? 0}
          externalShifts={allTime.external_shifts ?? 0}
          externalCalls={allTime.external_calls ?? 0}
          departmentLabel={departmentLabel}
          onCallHours={allTime.on_call_hours ?? 0}
          icon={<History className="h-5 w-5" />}
        />
      </div>

      {pendingHours > 0 && (
        <p className="text-theme-text-muted text-sm">
          {formatHours(pendingHours)} more {pendingHours === 1 ? 'hour is' : 'hours are'} logged on shifts{' '}
          {own ? 'your officer has' : 'an officer has'} not closed out yet. Those count once the shift is finalized.
        </p>
      )}

      <section className="card p-4" aria-labelledby={`${idPrefix}-chart-heading`}>
        <h4 id={`${idPrefix}-chart-heading`} className="text-theme-text-primary font-semibold">
          {history.year} at a glance
        </h4>
        <p className="text-theme-text-muted text-sm">Includes shifts with other departments.</p>
        <div className="mt-8">
          <HoursByMonthChart
            year={history.year}
            months={history.months}
            departmentLabel={departmentLabel}
            showCalls={showCalls}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
          />
        </div>

        {insights && insights.busiest && (
          <div role="group" aria-label={`${history.year} summary`}>
            <dl className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
              <div className="bg-theme-surface-secondary rounded-lg px-3 py-2">
                <dt className="text-theme-text-muted text-xs font-semibold uppercase">Busiest month</dt>
                <dd className="text-theme-text-primary font-bold">
                  {monthLabel(insights.busiest.month)} · {formatHours(monthTotalHours(insights.busiest))} hrs
                </dd>
              </div>
              <div className="bg-theme-surface-secondary rounded-lg px-3 py-2">
                <dt className="text-theme-text-muted text-xs font-semibold uppercase">Months with shifts</dt>
                <dd className="text-theme-text-primary font-bold">{formatNumber(insights.activeMonths)} of 12</dd>
              </div>
              <div className="bg-theme-surface-secondary rounded-lg px-3 py-2">
                <dt className="text-theme-text-muted text-xs font-semibold uppercase">Avg per active month</dt>
                <dd className="text-theme-text-primary font-bold">{formatHours(insights.averagePerActiveMonth)} hrs</dd>
              </div>
              {showCalls && totals.shifts > 0 && (
                <div className="bg-theme-surface-secondary rounded-lg px-3 py-2">
                  <dt className="text-theme-text-muted text-xs font-semibold uppercase">
                    Calls per {departmentLabel} shift
                  </dt>
                  <dd className="text-theme-text-primary font-bold">
                    {formatNumber(totals.calls / totals.shifts, { maximumFractionDigits: 1 })}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}

        <button
          type="button"
          className="mt-3 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300"
          aria-expanded={showTable}
          aria-controls={`${idPrefix}-table`}
          onClick={() => setShowTable((v) => !v)}
        >
          {showTable ? 'Hide table' : 'Show as table'}
        </button>
      </section>

      <HoursByPosition
        idPrefix={idPrefix}
        year={history.year}
        positions={history.positions ?? []}
        allTimePositions={history.all_time_positions ?? []}
        totals={totals}
        allTime={allTime}
        showCalls={showCalls}
      />

      {showTable && (
        <div id={`${idPrefix}-table`} className="card overflow-hidden p-0">
          {/* `table-fixed` with explicit column widths, so the figures sit under
            their own headers. Under the default auto layout the bar column's
            width claim inflated every other column, spreading four numbers
            across the full width of the card. Below 768px `rwd-table` reflows
            the whole thing to stacked cards, where none of this applies.

            The widths are PERCENTAGES, not pixel classes, because this table
            is never as wide as the viewport: `AppLayout` reserves 256px for the
            sidebar from 768px up — the same breakpoint at which this table
            leaves its stacked mode — and the page adds another 48px of
            padding, so a 768px viewport leaves the card 447px. Pixel widths
            totalling 528px overflowed that, and the card is `overflow-hidden`,
            so the tail was clipped rather than scrollable. Percentages cannot
            exceed the table, whatever the sidebar takes. */}
          <table className="rwd-table w-full table-fixed text-sm">
            <caption className="sr-only">
              {own ? 'Your shift hours' : 'Shift hours'} by month for {history.year}
            </caption>
            <thead>
              <tr className="border-theme-surface-border bg-theme-surface-secondary text-theme-text-secondary border-b text-left">
                <th scope="col" className="w-[26%] px-4 py-3 font-medium">
                  Month
                </th>
                <th scope="col" className="w-[15%] px-4 py-3 text-right font-medium">
                  Shifts
                </th>
                <th scope="col" className="w-[22%] px-4 py-3 text-right font-medium">
                  Hours
                </th>
                {showCalls && (
                  <th scope="col" className="w-[15%] px-4 py-3 text-right font-medium">
                    Calls
                  </th>
                )}
                {/* No data-label on the matching cells, so the bar is dropped
                  from the stacked mobile view rather than reflowed into a row
                  of its own. The header is visible rather than sr-only: an
                  unlabelled bar reads as decoration, and nothing else on the
                  row says what it is measured against.

                  `table-col-tertiary` holds it back to 1024px rather than 768px.
                  Between those two widths the sidebar leaves too little room for
                  five columns, and a comparison a member can also read off the
                  Hours column is the one to drop — keeping it there is what
                  squeezed the Hours cell into wrapping and pulled its figure out
                  from under its heading. */}
                <th scope="col" className="table-col-tertiary px-4 py-3 font-medium">
                  vs. busiest month
                </th>
              </tr>
            </thead>
            <tbody>
              {history.months.map((m) => (
                <tr
                  key={m.month}
                  className="border-theme-surface-border hover:bg-theme-surface-hover border-b last:border-b-0"
                >
                  <td className="rwd-table-lead text-theme-text-primary px-4 py-3 font-medium" data-label="Month">
                    {monthLabel(m.month)}
                  </td>
                  <td className="text-theme-text-secondary px-4 py-3 text-right" data-label="Shifts">
                    <div className="min-w-0">
                      {formatNumber(m.shifts)}
                      <OutsideCount count={m.external_shifts} />
                    </div>
                  </td>
                  <td className="text-theme-text-primary px-4 py-3 text-right font-medium" data-label="Hours">
                    <div className="min-w-0">
                      {formatHours(m.hours)}
                      {m.pending_hours > 0 && (
                        <span className="text-theme-text-muted ml-1 text-xs font-normal">
                          (+{formatHours(m.pending_hours)} pending)
                        </span>
                      )}
                      {(m.on_call_hours ?? 0) > 0 && (
                        <span className="text-theme-text-muted ml-1 text-xs font-normal">
                          ({formatHours(m.on_call_hours ?? 0)} on call)
                        </span>
                      )}
                      {(m.external_hours ?? 0) > 0 && (
                        <span className="text-theme-text-muted ml-1 text-xs font-normal">
                          (+{formatHours(m.external_hours ?? 0)} outside)
                        </span>
                      )}
                    </div>
                  </td>
                  {showCalls && (
                    <td className="text-theme-text-secondary px-4 py-3 text-right" data-label="Calls">
                      <div className="min-w-0">
                        {formatNumber(m.calls)}
                        <OutsideCount count={m.external_calls} />
                      </div>
                    </td>
                  )}
                  <td
                    className="table-col-tertiary px-4 py-3"
                    title={`${formatHours(monthTotalHours(m))} of ${formatHours(peakHours)} hours in the busiest month of ${history.year}`}
                  >
                    {/* aria-hidden: the same hours are announced from the Hours
                      cell of this row, so labelling the bar would read the
                      month out twice. */}
                    <div className="bg-theme-input-bg h-2 w-full rounded-full" aria-hidden="true">
                      <div
                        className="h-2 rounded-full bg-violet-600"
                        style={{ width: peakHours > 0 ? `${(monthTotalHours(m) / peakHours) * 100}%` : '0%' }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-theme-surface-border bg-theme-surface-secondary text-theme-text-primary border-t font-semibold">
                <td className="rwd-table-lead px-4 py-3" data-label="Total">
                  Total
                </td>
                <td className="px-4 py-3 text-right" data-label="Shifts">
                  <div className="min-w-0">
                    {formatNumber(totals.shifts)}
                    <OutsideCount count={totals.external_shifts} />
                  </div>
                </td>
                <td className="px-4 py-3 text-right" data-label="Hours">
                  <div className="min-w-0">
                    {formatHours(totals.hours)}
                    {(totals.on_call_hours ?? 0) > 0 && (
                      <span className="text-theme-text-muted ml-1 text-xs font-normal">
                        ({formatHours(totals.on_call_hours ?? 0)} on call)
                      </span>
                    )}
                    {(totals.external_hours ?? 0) > 0 && (
                      <span className="text-theme-text-muted ml-1 text-xs font-normal">
                        (+{formatHours(totals.external_hours ?? 0)} outside)
                      </span>
                    )}
                  </div>
                </td>
                {showCalls && (
                  <td className="px-4 py-3 text-right" data-label="Calls">
                    <div className="min-w-0">
                      {formatNumber(totals.calls)}
                      <OutsideCount count={totals.external_calls} />
                    </div>
                  </td>
                )}
                <td className="table-col-tertiary px-4 py-3" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <MemberShiftHistory
        years={history.years ?? []}
        selectedYear={history.year}
        departmentLabel={departmentLabel}
        showCalls={showCalls}
        memberId={memberId}
        highlightMonth={selectedMonth}
        onChanged={() => void load(selectedYear)}
      />
    </div>
  );
};
