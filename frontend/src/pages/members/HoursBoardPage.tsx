/**
 * Hours Board — each member's hours and calls for the year (or the half,
 * quarter or month the department chose), in the lists the department set up
 * under Members Settings (owner decisions 2026-12-16).
 *
 * Every figure, the order and the places come from the server
 * (`GET /hours-board`), which reads them from the same calculations an
 * evaluation uses; this page only lays them out (CLAUDE.md pitfall #29). The
 * period is addressable as `?start=YYYY-MM-DD` so a board from a past year can
 * be linked to from the awards announcement.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight, Settings, Trophy } from 'lucide-react';
import { Breadcrumbs, EmptyState, SkeletonCard } from '../../components/ux';
import { hoursBoardService } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { formatCalendarDate, formatNumber } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { useTablist } from '../../hooks/useTablist';
import {
  HOURS_BOARD_COLUMN_LABELS,
  HOURS_BOARD_COUNT_COLUMNS,
  type HoursBoard,
  type HoursBoardColumn,
  type HoursBoardRow,
} from '../../types/hoursBoard';

const SETTINGS_PATH = '/members/admin/settings/hours-board';

/** Gold, silver and bronze, each with text that clears AA on its fill. */
const MEDAL_CLASSES: Record<number, string> = {
  1: 'bg-amber-200 text-amber-950',
  2: 'bg-slate-200 text-slate-900',
  3: 'bg-orange-200 text-orange-950',
};
const MEDAL_NAMES: Record<number, string> = { 1: 'Gold', 2: 'Silver', 3: 'Bronze' };

const figure = (column: HoursBoardColumn, value: number | null): string =>
  HOURS_BOARD_COUNT_COLUMNS.has(column)
    ? formatNumber(value ?? 0)
    : formatNumber(value ?? 0, { maximumFractionDigits: 2 });

/** The list's total for one column. Hours are already on the quarter, so
 * their sum is too. */
const columnTotal = (rows: HoursBoardRow[], column: HoursBoardColumn): number =>
  rows.reduce((sum, row) => sum + (row[column] ?? 0), 0);

interface PlaceProps {
  place: number | null;
  style: HoursBoard['ranking_style'];
}

const Place: React.FC<PlaceProps> = ({ place, style }) => {
  if (place == null || style === 'table') return null;
  const medal = style === 'medals' ? MEDAL_CLASSES[place] : undefined;
  return (
    <span
      className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1 text-xs font-bold ${
        medal ?? 'bg-theme-surface-secondary text-theme-text-primary'
      }`}
      title={medal ? `${MEDAL_NAMES[place] ?? ''} · place ${place}` : `Place ${place}`}
    >
      <span className="sr-only">{medal ? `${MEDAL_NAMES[place] ?? ''}, place ` : 'Place '}</span>
      {place}
    </span>
  );
};

const HoursBoardPage: React.FC = () => {
  const currentUserId = useAuthStore((state) => state.user?.id);
  const [searchParams, setSearchParams] = useSearchParams();
  const start = searchParams.get('start') ?? undefined;
  const [board, setBoard] = useState<HoursBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeList, setActiveList] = useState<string | null>(null);
  const tablist = useTablist();

  // Back and Forward can change the period while a board is still loading;
  // only the latest request may write, or an older period lands under the
  // newer URL.
  const latestRequest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const loaded = await hoursBoardService.getBoard(start);
      if (request === latestRequest.current) setBoard(loaded);
    } catch (err: unknown) {
      if (request === latestRequest.current) setError(getErrorMessage(err, 'The hours board could not be loaded.'));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [start]);

  useEffect(() => {
    void load();
  }, [load]);

  const goTo = (periodStart: string) => setSearchParams({ start: periodStart });

  const list = board?.lists.find((entry) => entry.id === activeList) ?? board?.lists[0];
  const showPlaces = board?.order === 'ranked' && board.ranking_style !== 'table';
  const periodLabel = board
    ? `${formatCalendarDate(board.period_start, { year: 'numeric', month: 'long', day: 'numeric' })} – ${formatCalendarDate(board.period_end, { year: 'numeric', month: 'long', day: 'numeric' })}`
    : '';

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <Breadcrumbs />
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-theme-text-primary text-2xl font-bold">Hours Board</h1>
          <p className="text-theme-text-muted mt-1 text-sm">
            Credited hours and calls for each member{periodLabel ? `, ${periodLabel}` : ''}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board?.enabled && (
            <>
              <button
                type="button"
                className="btn-secondary mobile-touch-target flex items-center gap-1 px-3 text-sm"
                onClick={() => goTo(board.previous_start)}
                disabled={loading}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Earlier
              </button>
              <button
                type="button"
                className="btn-secondary mobile-touch-target flex items-center gap-1 px-3 text-sm"
                onClick={() => board.next_start && goTo(board.next_start)}
                disabled={loading || !board.next_start}
              >
                Later
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
          {board?.can_manage && (
            <Link to={SETTINGS_PATH} className="btn-secondary mobile-touch-target flex items-center gap-1 px-3 text-sm">
              <Settings className="h-4 w-4" aria-hidden="true" />
              Board settings
            </Link>
          )}
        </div>
      </div>

      {loading && !board ? (
        <div className="space-y-3" aria-busy="true">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : error ? (
        <div className="alert-danger flex flex-wrap items-center gap-2" role="alert">
          <span className="min-w-0 flex-1 text-sm">{error}</span>
          <button type="button" className="btn-secondary mobile-touch-target px-3 text-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : !board?.enabled ? (
        <EmptyState
          icon={Trophy}
          title="The hours board is off"
          description={
            board?.can_manage
              ? 'Turn it on under Members Settings to show every member their department’s hours and calls.'
              : 'Your department has not turned the hours board on.'
          }
        />
      ) : !list ? (
        <EmptyState
          icon={Trophy}
          title="No lists to show"
          description="Your department keeps its lists to leadership."
        />
      ) : (
        <>
          {board.lists.length > 1 && (
            <div className="tab-scroll mb-4" role="tablist" data-mobile-scroll-region {...tablist} aria-label="Lists">
              {board.lists.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={entry.id === list.id}
                  onClick={() => setActiveList(entry.id)}
                  className={`touch:min-h-11 shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
                    entry.id === list.id
                      ? 'border-red-700 font-medium text-red-700 dark:border-red-400 dark:text-red-400'
                      : 'text-theme-text-secondary hover:text-theme-text-primary border-transparent'
                  }`}
                >
                  {entry.name}
                  {entry.visibility === 'leadership' && (
                    <span className="badge bg-theme-surface-secondary text-theme-text-primary ml-2">
                      Leadership only
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {list.rows.length === 0 ? (
            <EmptyState icon={Trophy} title="Nobody on this list yet" description="No current member matches it." />
          ) : (
            <>
              <ul className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={`${list.name} totals`}>
                {board.columns.map((column) => (
                  <li key={column} className="card p-4">
                    <p className="text-theme-text-muted text-xs font-semibold tracking-wide uppercase">
                      {HOURS_BOARD_COLUMN_LABELS[column]}
                    </p>
                    <p className="text-theme-text-primary mt-1 text-xl font-bold">
                      {figure(column, columnTotal(list.rows, column))}
                    </p>
                    {/* Five members on one call add five, so this is not the
                        number of calls the department ran. */}
                    {HOURS_BOARD_COUNT_COLUMNS.has(column) && (
                      <p className="text-theme-text-muted text-xs">Every member&apos;s added together</p>
                    )}
                  </li>
                ))}
              </ul>

              <div className="card rwd-table-container overflow-hidden">
                <table className="rwd-table rwd-table-wide w-full text-sm">
                  <caption className="sr-only">
                    {list.name}, {periodLabel}
                  </caption>
                  <thead className="bg-theme-surface-secondary">
                    <tr>
                      <th scope="col" className="text-theme-text-muted px-4 py-3 text-left text-xs uppercase">
                        Member
                      </th>
                      {board.columns.map((column) => (
                        <th
                          key={column}
                          scope="col"
                          className={`px-4 py-3 text-right text-xs uppercase ${
                            board.order === 'ranked' && column === board.rank_by
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-theme-text-muted'
                          }`}
                          aria-sort={board.order === 'ranked' && column === board.rank_by ? 'descending' : undefined}
                        >
                          {HOURS_BOARD_COLUMN_LABELS[column]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((row) => {
                      const you = row.user_id === currentUserId;
                      return (
                        <tr
                          key={row.user_id}
                          className={`border-theme-surface-border border-t ${you ? 'bg-red-50 dark:bg-red-950/30' : ''}`}
                        >
                          <td className="rwd-table-lead px-4 py-3" data-label="Member">
                            <div className="flex min-w-0 items-center gap-2">
                              {showPlaces && <Place place={row.place} style={board.ranking_style} />}
                              <div className="min-w-0">
                                <span className="text-theme-text-primary font-medium">{row.name}</span>
                                {you && <span className="badge ml-2 bg-red-800 text-white">You</span>}
                                {(row.rank || row.former_member) && (
                                  <span className="text-theme-text-muted block text-xs">
                                    {[row.rank, row.former_member ? 'Former member' : null].filter(Boolean).join(' · ')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          {board.columns.map((column) => (
                            <td
                              key={column}
                              className={`px-4 py-3 text-right tabular-nums ${
                                column === 'total_hours'
                                  ? 'text-theme-text-primary font-semibold'
                                  : 'text-theme-text-secondary'
                              }`}
                              data-label={HOURS_BOARD_COLUMN_LABELS[column]}
                            >
                              {figure(column, row[column])}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="text-theme-text-muted border-theme-surface-border border-t px-4 py-3 text-xs">
                  Shift hours and calls count once an officer finalizes the shift; a member who responds while on call
                  is credited through the on-call shift. Training counts completed records and admin hours count
                  approved entries. Hours worked for other agencies are never added to the total.
                </p>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default HoursBoardPage;
