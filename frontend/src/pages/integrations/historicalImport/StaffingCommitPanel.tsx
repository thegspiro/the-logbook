/**
 * Historical Data Import — staffing roster: unfilled seats and writing it.
 *
 * Shows what writing the roster would do and what it leaves out, by reason;
 * the members still to decide (shared with the import's other steps); the
 * unfilled seats, each skipped unless a member is assigned; and whether events
 * with no seats become calendar events. Writing fills the hours import's
 * shifts where they exist, adds members to calendar events and seats them on
 * outreach sheets. It credits no hours and is safe to run again.
 *
 * The roster and the hours share no id, so each seat is paired with the hours
 * entry of the same member whose time overlaps it most; the seat is written
 * onto that shift. The preview shows how many pair, and the first of each side
 * that pairs with nothing, so a reviewer can check before writing. A past seat
 * no recorded time of any kind backs is listed for officers to settle, and does
 * not count as attended until they do (owner decisions, 2026-12-28).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { Collapsible, Pagination } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { historicalImportService } from '../../../modules/integrations/services/historicalImportApi';
import type {
  AdminMemberMapping,
  StaffingCommitPreview,
  StaffingHoursMatch,
  StaffingUnfilledView,
} from '../../../modules/integrations/types/historicalImport';
import { HistoricalUndoStep } from '../../../modules/integrations/types/historicalImport';
import { countOf } from '../../../utils/countOf';
import { formatDate, formatNumber, formatTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import MembersToDecide from './MembersToDecide';
import { ReadFailed } from './ReadFailed';
import StaffingLeftovers from './StaffingLeftovers';
import StepUndo from './StepUndo';
import { announceStepChanged, onStepChanged } from './stepChanged';

const PAGE_SIZE = 25;

const SKIP_REASONS: Record<string, [one: string, many: string]> = {
  no_event: ['seat names an event the export does not have', 'seats name an event the export does not have'],
  undated: ['seat is on an event with no date', 'seats are on an event with no date'],
  outside_usual_range: ['seat is on an event outside the usual years', 'seats are on an event outside the usual years'],
  activity_left_out: ['seat is on an activity you left out', 'seats are on an activity you left out'],
  activity_undecided: ['seat is on an activity not yet decided', 'seats are on an activity not yet decided'],
  title_left_out: ['seat has a title you left out', 'seats have a title you left out'],
  title_undecided: ['seat has a title not yet decided', 'seats have a title not yet decided'],
  unfilled: ['seat is unfilled with nobody assigned', 'seats are unfilled with nobody assigned'],
};

type CountLabel = [one: string, many: string];

const RESULT_LABELS: Record<string, CountLabel> = {
  shifts_filled: ['existing shift filled', 'existing shifts filled'],
  shifts_filled_by_hours: ["shift found through members' hours", "shifts found through members' hours"],
  shifts_created: ['shift created', 'shifts created'],
  seats_matched_to_hours: ['seat paired with hours', 'seats paired with hours'],
  seats_added: ['crew seat added', 'crew seats added'],
  seats_updated: ['member re-seated', 'members re-seated'],
  events_created: ['calendar event created', 'calendar events created'],
  events_already_on_calendar: ['event already on the calendar', 'events already on the calendar'],
  check_ins: ['check-in', 'check-ins'],
  unconfirmed_signups: ['sign-up not confirmed as attended', 'sign-ups not confirmed as attended'],
  signups_backed_by_other_time: ['seat backed by other recorded time', 'seats backed by other recorded time'],
  signups_to_review: ['sign-up for an officer to settle', 'sign-ups for an officer to settle'],
  sheets_created: ['outreach sheet created', 'outreach sheets created'],
  outreach_seats: ['outreach role', 'outreach roles'],
  members_created: ['former member created', 'former members created'],
  rsvps: ['sign-up for an upcoming event', 'sign-ups for upcoming events'],
  already_imported: ['already imported', 'already imported'],
  already_on_shift: ['already in their seat', 'already in their seat'],
  already_checked_in: ['already checked in', 'already checked in'],
  already_on_sheet: ['already on the outreach sheet in another role', 'already on the outreach sheet in another role'],
};

// What a write left out, said apart from what it wrote.
const LEFT_OUT_LABELS: Record<string, CountLabel> = {
  member_missing: ['seat whose member is not in the department', 'seats whose member is not in the department'],
  seats_left_open_not_cleared: [
    'seat left open because its member was not cleared to staff or on leave',
    'seats left open because their members were not cleared to staff or on leave',
  ],
  shifts_deleted_since: ['shift deleted since the last write', 'shifts deleted since the last write'],
  events_deleted_since: ['calendar event deleted since the last write', 'calendar events deleted since the last write'],
  sheets_deleted_since: ['outreach sheet deleted since the last write', 'outreach sheets deleted since the last write'],
};

const listCounts = (labels: Record<string, CountLabel>, result: NonNullable<StaffingCommitPreview['result']>): string =>
  Object.entries(labels)
    .flatMap(([key, [one, many]]) => {
      const n = result[key];
      return typeof n === 'number' && n > 0 ? [countOf(n, one, many)] : [];
    })
    .join(', ');

interface StaffingCommitPanelProps {
  importId: string;
  /** Changes when an activity or title is decided, so the figures follow. */
  decisionsVersion?: number;
}

const StaffingCommitPanel: React.FC<StaffingCommitPanelProps> = ({ importId, decisionsVersion = 0 }) => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const [preview, setPreview] = useState<StaffingCommitPreview | null>(null);
  const [unfilled, setUnfilled] = useState<StaffingUnfilledView | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const latestRead = useRef(0);

  const run = useCallback(async (action: () => Promise<void>, failure: string) => {
    setBusy(true);
    try {
      await action();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, failure));
    } finally {
      setBusy(false);
    }
  }, []);

  const readUnfilled = useCallback(
    (target: number) =>
      historicalImportService.getStaffingUnfilled(importId, { offset: (target - 1) * PAGE_SIZE, limit: PAGE_SIZE }),
    [importId]
  );
  const loadUnfilled = useCallback((target: number) => readUnfilled(target).then(setUnfilled), [readUnfilled]);

  // Decisions can come faster than the roster is read; only the newest read
  // may set the figures.
  const loadAll = useCallback(async () => {
    const read = ++latestRead.current;
    setBusy(true);
    setFailed(false);
    try {
      const next = await historicalImportService.getStaffingCommit(importId);
      const seats = await readUnfilled(1);
      if (read !== latestRead.current) return;
      setPreview(next);
      setUnfilled(seats);
      setPage(1);
    } catch (err: unknown) {
      if (read !== latestRead.current) return;
      setPreview(null);
      setFailed(true);
      toast.error(getErrorMessage(err, 'Could not read what the roster would write'));
    } finally {
      if (read === latestRead.current) setBusy(false);
    }
  }, [importId, readUnfilled]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, decisionsVersion]);

  // The hours and shifts the roster is written onto come from other steps.
  useEffect(() => onStepChanged(() => void loadAll(), HistoricalUndoStep.STAFFING), [loadAll]);

  const changePage = (next: number) => {
    setPage(next);
    void run(() => loadUnfilled(next), 'Could not read the unfilled seats');
  };

  const assign = (line: number, userId: string) =>
    void run(async () => {
      setUnfilled(
        await historicalImportService.assignStaffingUnfilled(
          importId,
          { [String(line)]: userId || null },
          { offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }
        )
      );
      setPreview(await historicalImportService.getStaffingCommit(importId));
    }, 'Could not save that seat');

  const decideMembers = (members: Record<string, AdminMemberMapping | null>) =>
    void run(async () => {
      setPreview(await historicalImportService.updateStaffingMembers(importId, members));
    }, 'Could not save those members');

  const setOptions = (options: Parameters<typeof historicalImportService.setStaffingOptions>[1]) =>
    void run(async () => {
      setPreview(await historicalImportService.setStaffingOptions(importId, options));
    }, 'Could not save that change');

  const commit = async () => {
    if (!preview) return;
    const c = preview.counts;
    const ok = await confirm({
      title: 'Write the roster?',
      message: `This writes ${countOf(c.shift_seats ?? 0, 'crew seat')} on ${countOf(c.shifts ?? 0, 'shift')} (filling the hours import's shifts where they exist), ${countOf(c.events ?? 0, 'calendar event')} with ${countOf(c.check_ins ?? 0, 'check-in')} and ${countOf(c.outreach_seats ?? 0, 'outreach role')}. ${countOf(preview.hours_match.matched, 'seat is', 'seats are')} paired with the hours their members already recorded and written onto those shifts. ${countOf(preview.hours_match.to_review ?? 0, 'past sign-up has', 'past sign-ups have')} no recorded time and will be listed for officers to settle. No hours are credited. Running it again writes nothing twice, and you can undo it afterwards.`,
      confirmLabel: 'Write the roster',
      cancelLabel: 'Not yet',
      variant: 'info',
    });
    if (!ok) return;
    await run(async () => {
      setPreview(await historicalImportService.commitStaffing(importId));
      toast.success('Roster written');
      announceStepChanged(HistoricalUndoStep.STAFFING);
    }, 'Could not write the roster');
  };

  if (failed) return <ReadFailed what="What the roster would write" onRetry={() => void loadAll()} />;
  if (!preview) return <p className="text-theme-text-secondary text-sm">Working out what the roster would write…</p>;

  const counts = preview.counts;
  const skipped = Object.entries(preview.skipped).filter(([, n]) => n > 0);
  const result = preview.result;
  const leftOut = result ? listCounts(LEFT_OUT_LABELS, result) : '';

  return (
    <div className="space-y-4">
      <h3 className="text-theme-text-primary font-semibold">Write the roster</h3>

      {result && (
        <p role="status" className="alert-success text-sm">
          Last written: {listCounts(RESULT_LABELS, result) || 'nothing new'}.{leftOut && ` Not written: ${leftOut}.`}
        </p>
      )}

      <StepUndo
        importId={importId}
        step={HistoricalUndoStep.STAFFING}
        noun="roster's shifts, seats and events"
        onUndone={() =>
          void run(async () => {
            setPreview(await historicalImportService.getStaffingCommit(importId));
            await loadUnfilled(page);
          }, 'Could not re-read the roster')
        }
      />

      <ul className="text-theme-text-secondary list-disc space-y-1 pl-5 text-sm">
        <li>
          {countOf(counts.shift_seats ?? 0, 'crew seat')} on {countOf(counts.shifts ?? 0, 'shift')}.
        </li>
        <li>
          {countOf(counts.events ?? 0, 'calendar event')} ({formatNumber(counts.upcoming_events ?? 0)} upcoming),{' '}
          {countOf(counts.check_ins ?? 0, 'check-in')}
          {(counts.unconfirmed_signups ?? 0) > 0
            ? `, ${countOf(counts.unconfirmed_signups ?? 0, 'sign-up not confirmed as attended', 'sign-ups not confirmed as attended')}`
            : ''}
          {(counts.rsvps ?? 0) > 0
            ? `, ${countOf(counts.rsvps ?? 0, 'sign-up for an upcoming event', 'sign-ups for upcoming events')}`
            : ''}{' '}
          and {countOf(counts.outreach_seats ?? 0, 'outreach role')}.
        </li>
      </ul>

      <HoursMatchSummary match={preview.hours_match} tz={tz} />

      {(preview.hours_match.signups_without_hours > 0 ||
        preview.hours_match.hours_without_signup > 0 ||
        (preview.hours_match.paired_by_reviewer ?? 0) > 0) && (
        <Collapsible title="Review every unpaired seat and hours entry">
          <StaffingLeftovers
            key={decisionsVersion}
            importId={importId}
            tz={tz}
            onChanged={() =>
              void run(async () => {
                setPreview(await historicalImportService.getStaffingCommit(importId));
              }, 'Could not re-read the roster')
            }
          />
        </Collapsible>
      )}

      {skipped.length > 0 && (
        <div className="text-theme-text-secondary text-sm">
          <p>Left out:</p>
          <ul className="list-disc space-y-1 pl-5">
            {skipped.map(([reason, n]) => (
              <li key={reason}>{countOf(n, ...(SKIP_REASONS[reason] ?? [`seat: ${reason}`, `seats: ${reason}`]))}</li>
            ))}
          </ul>
        </div>
      )}

      <label className="text-theme-text-primary flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="form-checkbox"
          checked={preview.include_unstaffed}
          disabled={busy}
          onChange={(e) => setOptions({ include_unstaffed: e.target.checked })}
        />
        Add events with no seats to the calendar too
      </label>

      <label className="text-theme-text-primary flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="form-checkbox mt-0.5"
          checked={preview.signups_are_attendance ?? false}
          disabled={busy}
          onChange={(e) => setOptions({ signups_are_attendance: e.target.checked })}
        />
        <span>
          The events sheet lists who attended, not who signed up
          <span className="text-theme-text-secondary block text-xs">
            Check everyone on it in, and do not ask event managers about them.
          </span>
        </span>
      </label>

      <MembersToDecide
        members={preview.members}
        options={preview.member_options}
        busy={busy}
        idPrefix="staffing"
        onDecide={decideMembers}
      />

      {unfilled && unfilled.total > 0 && (
        <div className="space-y-2">
          <h4 className="text-theme-text-primary text-sm font-semibold">
            Unfilled seats ({formatNumber(unfilled.total)}, {formatNumber(unfilled.assigned)} assigned)
          </h4>
          <p className="text-theme-text-secondary text-xs">
            Nobody held these seats. Each is skipped unless you choose who held it.
          </p>
          <ul className="divide-theme-surface-border divide-y">
            {unfilled.items.map((seat) => {
              const id = `staffing-unfilled-${seat.line_number}`;
              return (
                <li key={seat.line_number} className="split-row gap-3 py-2">
                  <div className="split-row-main">
                    <label htmlFor={id} className="text-theme-text-primary text-sm font-medium">
                      {seat.title || 'Untitled seat'} → {seat.maps_to}
                    </label>
                    <p className="text-theme-text-muted text-xs">
                      {seat.date ? formatDate(seat.date, tz) : 'No date'} · {seat.activity} · line {seat.line_number}
                      {seat.required ? ' · required seat' : ''}
                    </p>
                  </div>
                  <select
                    id={id}
                    className="split-row-aside form-input sm:w-56"
                    value={seat.assigned_user_id ?? ''}
                    disabled={busy}
                    onChange={(e) => assign(seat.line_number, e.target.value)}
                  >
                    <option value="">Skip this seat</option>
                    {unfilled.member_options.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                        {member.membership_number ? ` (${member.membership_number})` : ''}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          {(unfilled.total > PAGE_SIZE || page > 1) && (
            <Pagination currentPage={page} totalItems={unfilled.total} pageSize={PAGE_SIZE} onPageChange={changePage} />
          )}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          className="btn-primary"
          disabled={busy || !preview.can_commit}
          onClick={() => void commit()}
        >
          {result ? 'Write again' : 'Write the roster'}
        </button>
      </div>
    </div>
  );
};

interface HoursMatchSummaryProps {
  match: StaffingHoursMatch;
  tz: string;
}

/** How the roster pairs with the hours already imported. */
const HoursMatchSummary: React.FC<HoursMatchSummaryProps> = ({ match, tz }) => (
  <section aria-labelledby="staffing-hours-match" className="space-y-2">
    <h4 id="staffing-hours-match" className="text-theme-text-primary text-sm font-semibold">
      Paired with the hours already imported
    </h4>
    <p className="text-theme-text-secondary text-xs">
      A seat pairs with the same member&apos;s hours entry whose time overlaps it by at least 30 minutes. A shift seat
      is written onto that shift, beside the hours and calls; an event seat is written there only when its title is a
      crew seat.
    </p>
    <ul className="text-theme-text-secondary list-disc space-y-1 pl-5 text-sm">
      <li>
        {countOf(match.matched, 'seat')} paired with hours
        {(match.paired_by_reviewer ?? 0) > 0 ? `, ${formatNumber(match.paired_by_reviewer ?? 0)} of them by you` : ''}.
      </li>
      <li>
        {countOf(match.signups_without_hours, 'seat')} with no recorded time: written as scheduled seats
        {(match.signups_reviewed ?? 0) > 0 ? ` (${formatNumber(match.signups_reviewed ?? 0)} reviewed)` : ''}.
      </li>
      {(match.backed_by_other_time ?? 0) > 0 && (
        <li>
          {countOf(match.backed_by_other_time ?? 0, 'seat')} backed by other recorded time, such as a class,
          administrative hours or an outside agency shift.
        </li>
      )}
      <li>
        {countOf(match.hours_without_signup, 'hours entry', 'hours entries')} on the roster&apos;s days with no seat,
        keeping their hours and calls, with no position from the roster
        {(match.hours_reviewed ?? 0) > 0 ? ` (${formatNumber(match.hours_reviewed ?? 0)} reviewed)` : ''}.
      </li>
    </ul>
    {(match.to_review ?? 0) > 0 && (
      <p className="text-theme-text-secondary text-sm">
        {countOf(match.to_review ?? 0, 'past sign-up')} will not count as attended until an officer settles{' '}
        {match.to_review === 1 ? 'it' : 'them'}. Once the roster is written, shifts are listed under{' '}
        <Link to="/scheduling/admin/signup-reviews" className="text-theme-text-primary underline">
          Scheduling Administration
        </Link>{' '}
        and events under{' '}
        <Link to="/events/admin?tab=signup_reviews" className="text-theme-text-primary underline">
          Events Administration
        </Link>
        . Mark a seat reviewed below to leave it out.
      </p>
    )}
    {match.signups_without_hours_examples.length > 0 && (
      <Collapsible title={`Seats with no hours (first ${formatNumber(match.signups_without_hours_examples.length)})`}>
        <ul className="divide-theme-surface-border divide-y text-sm">
          {match.signups_without_hours_examples.map((seat, index) => (
            <li key={`${seat.date ?? ''}-${seat.title}-${seat.member}-${index}`} className="py-1.5">
              <span className="text-theme-text-primary">{seat.member || 'Member to be created'}</span>
              <span className="text-theme-text-muted">
                {' '}
                · {seat.title || 'Untitled seat'} · {seat.date ? formatDate(seat.date, tz) : 'No date'} ·{' '}
                {seat.activity}
              </span>
            </li>
          ))}
        </ul>
      </Collapsible>
    )}
    {match.hours_without_signup_examples.length > 0 && (
      <Collapsible title={`Hours with no seat (first ${formatNumber(match.hours_without_signup_examples.length)})`}>
        <ul className="divide-theme-surface-border divide-y text-sm">
          {match.hours_without_signup_examples.map((entry, index) => (
            <li key={`${entry.start}-${entry.member}-${index}`} className="py-1.5">
              <span className="text-theme-text-primary">{entry.member}</span>
              <span className="text-theme-text-muted">
                {' '}
                · {formatDate(entry.start, tz)}, {formatTime(entry.start, tz)} to {formatTime(entry.end, tz)}
              </span>
            </li>
          ))}
        </ul>
      </Collapsible>
    )}
  </section>
);

export default StaffingCommitPanel;
