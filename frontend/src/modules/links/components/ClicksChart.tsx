/**
 * Clicks per day for one link.
 *
 * Follows `pages/community-engagement/CommunityCharts.tsx`: axis labels are
 * HTML beside the drawing, never SVG text, so they stay 12px at any width and
 * axe can measure their contrast; and the figures sit in a disclosure table,
 * since a pointer-only tooltip is no use to a keyboard or screen-reader user.
 */

import React, { useState } from 'react';
import { niceMax } from '../../../pages/community-engagement/communityEngagement';
import { formatDateCustom, formatNumber } from '../../../utils/dateFormatting';
import type { DailyClicks } from '../types';

/** First slot of the validated categorical palette, light then dark. */
const BAR_FILL = 'fill-[#2a78d6] dark:fill-[#3987e5]';

const PLOT_H = 180;
const TOP_PAD = 8;
/** Horizontal drawing units per day. The SVG stretches to its box, so only the ratio matters. */
const COLUMN = 10;
const BAR = 7;

const dayLabel = (date: string, long = false): string =>
  formatDateCustom(
    date,
    long ? { month: 'long', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }
  );

interface ClicksChartProps {
  series: DailyClicks[];
}

export const ClicksChart: React.FC<ClicksChartProps> = ({ series }) => {
  const [active, setActive] = useState<number | null>(null);
  const count = Math.max(1, series.length);
  const width = count * COLUMN;
  const plotH = PLOT_H - TOP_PAD;
  const top = niceMax(Math.max(0, ...series.map((d) => d.clicks)));
  const y = (v: number) => TOP_PAD + plotH - (v / top) * plotH;
  const ticks = [0, 0.5, 1].map((f) => f * top);
  const labelEvery = Math.max(1, Math.ceil(count / 6));
  const shown = active != null ? series[active] : undefined;
  const axisWidth = `${formatNumber(top).length * 0.62 + 0.25}em`;
  // Only days with a click, newest first: a year of zero rows is not a table anybody reads.
  const busyDays = series.filter((d) => d.clicks > 0).reverse();

  return (
    <figure onMouseLeave={() => setActive(null)}>
      <div className="grid grid-cols-[auto_1fr] gap-x-2">
        <div
          aria-hidden="true"
          className="text-theme-text-muted relative text-xs tabular-nums"
          style={{ height: PLOT_H, width: axisWidth }}
        >
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: y(t) }}>
              {formatNumber(Math.round(t))}
            </span>
          ))}
        </div>
        <div className="relative" style={{ height: PLOT_H }}>
          <svg
            viewBox={`0 0 ${width} ${PLOT_H}`}
            preserveAspectRatio="none"
            className="block h-full w-full"
            role="img"
            aria-label="Clicks per day over the period"
          >
            {ticks.map((t) => (
              <line
                key={t}
                x1={0}
                x2={width}
                y1={y(t)}
                y2={y(t)}
                stroke="currentColor"
                className="text-theme-surface-border"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {series.map((d, i) => (
              <g key={d.date} opacity={active != null && active !== i ? 0.55 : 1}>
                {d.clicks > 0 && (
                  <rect
                    x={i * COLUMN + (COLUMN - BAR) / 2}
                    y={y(d.clicks)}
                    width={BAR}
                    height={TOP_PAD + plotH - y(d.clicks)}
                    className={BAR_FILL}
                  />
                )}
                {/* The whole column is the hover target: a day with one click is a sliver. */}
                <rect
                  x={i * COLUMN}
                  y={0}
                  width={COLUMN}
                  height={PLOT_H}
                  fill="transparent"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => setActive(active === i ? null : i)}
                />
              </g>
            ))}
          </svg>
          {shown && active != null && (
            <div
              className="bg-theme-surface-modal border-theme-surface-border pointer-events-none absolute top-0 rounded-md border px-2.5 py-1.5 text-xs shadow-md"
              style={{
                // Centred over the column, but never past either edge of the plot.
                left: `clamp(0px, calc(${((active + 0.5) / count) * 100}% - 5.5rem), calc(100% - 11rem))`,
                width: '11rem',
              }}
              aria-hidden="true"
            >
              <div className="text-theme-text-primary font-semibold">{dayLabel(shown.date, true)}</div>
              <div className="text-theme-text-secondary">
                {formatNumber(shown.clicks)} {shown.clicks === 1 ? 'click' : 'clicks'}
              </div>
            </div>
          )}
        </div>
        <div />
        <div aria-hidden="true" className="text-theme-text-muted relative mt-1 h-5 text-xs">
          {series.map((d, i) =>
            i % labelEvery === 0 ? (
              <span
                key={d.date}
                className="absolute top-0 -translate-x-1/2 whitespace-nowrap"
                style={{ left: `clamp(1.5rem, ${((i + 0.5) / count) * 100}%, calc(100% - 1.5rem))` }}
              >
                {dayLabel(d.date)}
              </span>
            ) : null
          )}
        </div>
      </div>
      <details className="mt-2 text-xs">
        <summary className="text-theme-text-secondary touch:min-h-11 inline-flex cursor-pointer items-center">
          Show the figures
        </summary>
        {busyDays.length === 0 ? (
          <p className="text-theme-text-secondary mt-2">No clicks in this period.</p>
        ) : (
          <table className="mt-2 w-full max-w-xs" aria-label="Clicks by day">
            <thead className="text-theme-text-muted text-left">
              <tr>
                <th scope="col" className="py-1 pr-2 font-medium">
                  Day
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Clicks
                </th>
              </tr>
            </thead>
            <tbody className="text-theme-text-secondary tabular-nums">
              {busyDays.map((d) => (
                <tr key={d.date}>
                  <th scope="row" className="py-0.5 pr-2 text-left font-normal">
                    {dayLabel(d.date, true)}
                  </th>
                  <td className="py-0.5 text-right">{formatNumber(d.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </figure>
  );
};

export default ClicksChart;
