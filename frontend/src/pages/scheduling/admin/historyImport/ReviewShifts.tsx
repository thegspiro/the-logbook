/**
 * The shifts the import proposes, and the outside-agency hours it will log.
 *
 * Rows for one unit and day are grouped into a shift when their start and end
 * times agree; a confidence of 90% or more joins them without asking, 60-89%
 * is held here for the reviewer to confirm or keep separate. The same bands
 * decide whether a proposed shift is one already on the schedule. Times are
 * shown in the import's own zone — the one the file was written in.
 */

import React, { useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Pagination } from '../../../../components/ux';
import type {
  HistoryImportAnalysis,
  HistoryImportAttendance,
  HistoryImportMappingsUpdate,
  HistoryImportShift,
  MatchDecision,
} from '../../../../modules/scheduling/types/historyImport';
import { ShiftDutyType } from '../../../../constants/enums';
import { ExistingShiftStatus } from '../../../../modules/scheduling/types/historyImport';
import { positionLabel } from '../../../../modules/scheduling/utils/positionLabels';
import { formatShortDateTime, formatTime, toLocalISODate } from '../../../../utils/dateFormatting';
import { countOf } from '../../../../utils/countOf';
import { attendanceUnitLabel, hoursLabel, memberLabel, unitLabel } from './historyImportLabels';

interface ReviewShiftsProps {
  analysis: HistoryImportAnalysis;
  timezone: string;
  busy: boolean;
  onMappings: (payload: HistoryImportMappingsUpdate) => void;
  onRowDecision: (rowId: string, decision: MatchDecision | null) => void;
  /** Keep these rows apart from the entries before them. */
  onSplit: (rowIds: string[]) => void;
  /** Answer every probable crew match still waiting, at once. */
  onDecideAll: (decision: MatchDecision) => void;
}

const PAGE_SIZE = 20;
/** Outside-agency entries are one line each, so a page holds more of them than of shift cards. */
const EXTERNAL_PAGE_SIZE = 50;

/**
 * Whether a shift ends on the local day it started. An overnight or 24-hour
 * shift that printed only the end's clock time read as a short one: a 25.5-hour
 * attendance headed "Oct 9, 6:00 AM – 7:30 AM".
 */
const endsOnStartDay = (shift: HistoryImportShift, timezone: string): boolean =>
  toLocalISODate(shift.start, timezone) === toLocalISODate(shift.end, timezone);

const needsReview = (shift: HistoryImportShift): boolean =>
  shift.existing_status === ExistingShiftStatus.PENDING || shift.attendances.some((a) => a.needs_confirmation);

const AttendanceLine: React.FC<{
  att: HistoryImportAttendance;
  analysis: HistoryImportAnalysis;
  timezone: string;
  busy: boolean;
  showUnit?: boolean;
  onRowDecision: (rowId: string, decision: MatchDecision | null) => void;
  onSplit: (rowIds: string[]) => void;
}> = ({ att, analysis, timezone, busy, showUnit = false, onRowDecision, onSplit }) => {
  const seed = att.row_ids[0] ?? '';
  return (
    <li className="py-2">
      <div className="split-row gap-2 sm:items-start">
        <div className="split-row-main text-sm">
          <span className="text-theme-text-primary font-medium">{memberLabel(analysis, att.member_ref)}</span>
          <span className="text-theme-text-secondary">
            {showUnit ? ` · ${attendanceUnitLabel(analysis, att)}` : ''}
            {att.seat ? ` · ${positionLabel(att.seat)}` : att.role ? ` · ${att.role}` : ''} ·{' '}
            {formatShortDateTime(att.start, timezone)} – {formatShortDateTime(att.end, timezone)} ·{' '}
            {hoursLabel(att.minutes)}
            {att.call_count != null ? ` · ${countOf(att.call_count, 'call')}` : ''} · line
            {att.line_numbers.length > 1 ? 's' : ''} {att.line_numbers.join(', ')}
          </span>
          <div className="mt-1 flex flex-wrap gap-2">
            {att.joined && (
              <span className="badge border border-blue-500/20 bg-blue-500/10 text-blue-700 dark:text-blue-400">
                <Link2 className="mr-1 h-3 w-3" aria-hidden="true" />
                Joined from {att.line_numbers.length} entries
              </span>
            )}
            {att.confidence < 100 && (
              <span className="badge border border-yellow-500/20 bg-yellow-500/10 text-yellow-800 dark:text-yellow-400">
                {att.confidence}% match
              </span>
            )}
            {att.duplicate_existing && (
              <span className="badge border border-gray-500/20 bg-gray-500/10 text-gray-700 dark:text-gray-300">
                Already recorded — will be skipped
              </span>
            )}
          </div>
        </div>
        {/* One aside for both, so the pair right-aligns together when the
            row wraps rather than splitting the free space between them. */}
        {(att.joined || att.needs_confirmation) && (
          <div className="split-row-aside flex flex-wrap gap-2">
            {att.joined && (
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => onSplit(att.row_ids.slice(1))}
              >
                Split apart
              </button>
            )}
            {att.needs_confirmation && (
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => onRowDecision(seed, 'accept')}
                >
                  Same shift
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => onRowDecision(seed, 'separate')}
                >
                  Keep separate
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  );
};

const ReviewShifts: React.FC<ReviewShiftsProps> = ({
  analysis,
  timezone,
  busy,
  onMappings,
  onRowDecision,
  onSplit,
  onDecideAll,
}) => {
  const [onlyReview, setOnlyReview] = useState(true);
  const [page, setPage] = useState(1);
  const [externalPage, setExternalPage] = useState(1);

  const pending = analysis.shifts.filter(needsReview).length;
  const probable = analysis.shifts.reduce(
    (total, shift) => total + shift.attendances.filter((a) => a.needs_confirmation).length,
    0
  );
  const shifts = useMemo(
    () => (onlyReview && pending > 0 ? analysis.shifts.filter(needsReview) : analysis.shifts),
    [analysis.shifts, onlyReview, pending]
  );
  // Deciding a probable match removes it from the "needs a decision" list,
  // which can leave the current page past the end.
  const current = Math.min(page, Math.max(1, Math.ceil(shifts.length / PAGE_SIZE)));
  const shown = shifts.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  // A re-analysis can shorten the list (a row excluded on the Rows tab), so
  // clamp rather than leave the reviewer on a page past the end.
  const currentExternal = Math.min(externalPage, Math.max(1, Math.ceil(analysis.external.length / EXTERNAL_PAGE_SIZE)));
  const shownExternal = analysis.external.slice(
    (currentExternal - 1) * EXTERNAL_PAGE_SIZE,
    currentExternal * EXTERNAL_PAGE_SIZE
  );

  /** null clears an earlier answer, so the shift asks again. */
  const decideExisting = (key: string, decision: MatchDecision | null) =>
    onMappings({ existing_shifts: { [key]: decision } });

  return (
    <section aria-labelledby="review-shifts-heading" className="space-y-4">
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <h2 id="review-shifts-heading" className="text-theme-text-primary text-lg font-semibold">
            Shifts
          </h2>
          <p className="text-theme-text-secondary text-sm">
            {analysis.shifts.length} {analysis.shifts.length === 1 ? 'shift' : 'shifts'} on this department's units
            {pending > 0 ? `, ${pending} waiting on a decision` : ''}. Times are in {timezone.replace(/_/g, ' ')}.
          </p>
        </div>
        {pending > 0 && (
          <label className="split-row-aside text-theme-text-secondary flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={onlyReview}
              onChange={(e) => {
                setOnlyReview(e.target.checked);
                setPage(1);
              }}
            />
            Only shifts that need a decision
          </label>
        )}
      </div>

      {probable > 0 && (
        <div className="card split-row gap-3 p-4 sm:items-center">
          <p className="split-row-main text-theme-text-secondary text-sm">
            {probable} {probable === 1 ? 'member signed' : 'members signed'} in up to two hours away from the rest of a
            crew. Answer each below, or all of them at once.
          </p>
          <div className="split-row-aside flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => onDecideAll('accept')}>
              All the same shift
            </button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => onDecideAll('separate')}>
              Keep all separate
            </button>
          </div>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="card text-theme-text-secondary p-4 text-sm">
          No shifts yet. Shifts appear once members and units are settled.
        </p>
      ) : (
        <ul className="space-y-3">
          {shown.map((shift) => (
            <li key={shift.key} className="card p-4">
              <div className="split-row gap-2 sm:items-start">
                <div className="split-row-main">
                  <h3 className="text-theme-text-primary font-semibold">
                    {unitLabel(analysis, 'own', shift.apparatus_id)} · {formatShortDateTime(shift.start, timezone)} –{' '}
                    {endsOnStartDay(shift, timezone)
                      ? formatTime(shift.end, timezone)
                      : formatShortDateTime(shift.end, timezone)}
                  </h3>
                  {shift.duty_type === ShiftDutyType.ON_CALL && (
                    <span className="badge mt-1 border border-sky-500/20 bg-sky-500/10 text-sky-800 dark:text-sky-300">
                      On call (recall)
                    </span>
                  )}
                  <p className="text-theme-text-secondary text-sm">
                    {shift.attendances.length} {shift.attendances.length === 1 ? 'member' : 'members'} ·{' '}
                    {shift.existing_status === ExistingShiftStatus.AUTO ||
                    shift.existing_status === ExistingShiftStatus.ACCEPTED
                      ? `added to the shift already on the schedule (${shift.existing_confidence ?? 100}% match)`
                      : 'a new shift'}
                  </p>
                </div>
                {shift.existing_status === ExistingShiftStatus.PENDING && (
                  <div className="split-row-aside flex flex-col gap-2 sm:items-end">
                    <span className="text-theme-text-secondary text-sm">
                      {shift.existing_confidence}% match for a shift already on the schedule
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => decideExisting(shift.key, 'accept')}
                      >
                        Add to that shift
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => decideExisting(shift.key, 'separate')}
                      >
                        Import separately
                      </button>
                    </div>
                  </div>
                )}
                {/* Only a reviewer's answer can be taken back. A match of 90% or
                    more is joined without asking, so there is nothing to undo. */}
                {(shift.existing_status === ExistingShiftStatus.ACCEPTED ||
                  shift.existing_status === ExistingShiftStatus.SEPARATED) && (
                  <div className="split-row-aside text-theme-text-secondary text-sm sm:text-right">
                    {shift.existing_status === ExistingShiftStatus.ACCEPTED
                      ? 'You chose to add these members to that shift.'
                      : `You chose to import it as a separate shift (${shift.existing_confidence ?? 0}% match).`}{' '}
                    <button
                      type="button"
                      className="underline"
                      disabled={busy}
                      onClick={() => decideExisting(shift.key, null)}
                    >
                      Undo
                    </button>
                  </div>
                )}
              </div>
              <ul className="divide-theme-surface-border mt-2 divide-y">
                {shift.attendances.map((att) => (
                  <AttendanceLine
                    key={att.key}
                    att={att}
                    analysis={analysis}
                    timezone={timezone}
                    busy={busy}
                    onRowDecision={onRowDecision}
                    onSplit={onSplit}
                  />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {shifts.length > PAGE_SIZE && (
        <Pagination currentPage={current} totalItems={shifts.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
      )}

      {analysis.external.length > 0 && (
        <section aria-labelledby="review-external-heading" className="card p-4">
          <h3 id="review-external-heading" className="text-theme-text-primary font-semibold">
            Outside-agency hours
          </h3>
          <p className="text-theme-text-secondary text-sm">
            {analysis.external.length} {analysis.external.length === 1 ? 'entry' : 'entries'} on other agencies' units,
            logged as outside-agency hours.
          </p>
          <ul className="divide-theme-surface-border mt-2 divide-y">
            {shownExternal.map((att) => (
              <AttendanceLine
                key={att.key}
                att={att}
                analysis={analysis}
                timezone={timezone}
                busy={busy}
                showUnit
                onRowDecision={onRowDecision}
                onSplit={onSplit}
              />
            ))}
          </ul>
          {analysis.external.length > EXTERNAL_PAGE_SIZE && (
            <Pagination
              currentPage={currentExternal}
              totalItems={analysis.external.length}
              pageSize={EXTERNAL_PAGE_SIZE}
              onPageChange={setExternalPage}
            />
          )}
        </section>
      )}
    </section>
  );
};

export default ReviewShifts;
