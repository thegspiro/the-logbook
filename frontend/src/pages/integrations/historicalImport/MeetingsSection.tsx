/**
 * Historical Data Import — business meetings.
 *
 * Voting eligibility can require a member to have attended a share of
 * business meetings, and it reads only the meetings on record: with none, it
 * passes every member. This step turns the old export's meeting attendance
 * into past meetings, so the rule works from real history on day one.
 *
 * Meetings are found by a yes/no column marking a meeting row or, when the
 * export has none, by the department's meeting schedule (the second Monday,
 * 8 to 9 PM, unless changed). The last 24 months are taken unless the officer
 * goes further back, and only dates enough members logged. Each becomes a past Business Meeting event
 * and a draft meeting record, the members on its rows present and every other
 * current member listed absent. None counts toward voting until a secretary
 * confirms it against the minutes, under Elections (owner decision,
 * 2026-12-28). It is safe to run again.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { FIELD_ERROR_CLASS } from '../../../components/ux/FormField';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { historicalImportService } from '../../../modules/integrations/services/historicalImportApi';
import type {
  HistoricalImportDetail,
  MeetingPreview,
  MeetingSettingsUpdate,
} from '../../../modules/integrations/types/historicalImport';
import { HistoricalUndoStep, MeetingMode } from '../../../modules/integrations/types/historicalImport';
import { PAST_MEETINGS_PATH } from '../../../modules/elections/components/pastMeetings/paths';
import { useAuthStore } from '../../../stores/authStore';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { useTimezone } from '../../../hooks/useTimezone';
import { countOf } from '../../../utils/countOf';
import { formatDate, formatNumber } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import PreviewPending from './PreviewPending';
import StepUndo from './StepUndo';
import { announceStepChanged, onStepChanged } from './stepChanged';

const WEEKS: { value: number; label: string }[] = [
  { value: 1, label: 'First' },
  { value: 2, label: 'Second' },
  { value: 3, label: 'Third' },
  { value: 4, label: 'Fourth' },
  { value: -1, label: 'Last' },
];

// date.weekday() numbering, which the server stores: 0 is Monday.
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const LOOKBACKS: { value: number; label: string }[] = [
  { value: 24, label: 'The last 24 months' },
  { value: 36, label: 'The last 3 years' },
  { value: 60, label: 'The last 5 years' },
  { value: 120, label: 'The last 10 years' },
  { value: 0, label: 'Everything in the file' },
];

interface MeetingsSectionProps {
  detail: HistoricalImportDetail;
}

const MeetingsSection: React.FC<MeetingsSectionProps> = ({ detail }) => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const importId = detail.import.id;
  const { checkPermission } = useAuthStore();
  const { isModuleOn } = useEnabledModules();
  const electionsOn = isModuleOn('elections');
  const canConfirm = electionsOn && checkPermission('meetings.manage');
  const [opened, setOpened] = useState(false);
  const [preview, setPreview] = useState<MeetingPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setLoadFailed(false);
    try {
      setPreview(await historicalImportService.getMeetingPreview(importId));
    } catch (err: unknown) {
      setLoadFailed(true);
      toast.error(getErrorMessage(err, 'Could not read the meeting rows'));
    } finally {
      setBusy(false);
    }
  }, [importId]);

  // `detail` is replaced whenever the import's mappings are saved, and those
  // decide which rows are meetings: a preview read before then would ask the
  // secretary to confirm dates other than the ones the commit makes.
  // Another step committed or undone changes it too: members it created are
  // decided here as well.
  useEffect(() => {
    if (!opened) return undefined;
    void load();
    return onStepChanged(() => void load(), HistoricalUndoStep.MEETINGS);
  }, [opened, load, detail]);

  const savedStart = preview?.settings.start ?? '';
  const savedEnd = preview?.settings.end ?? '';
  const [times, setTimes] = useState({ start: '', end: '' });
  const [timeError, setTimeError] = useState('');
  useEffect(() => {
    setTimes({ start: savedStart, end: savedEnd });
  }, [savedStart, savedEnd]);

  const save = (payload: MeetingSettingsUpdate) =>
    void (async () => {
      setBusy(true);
      try {
        setPreview(await historicalImportService.updateMeetingSettings(importId, payload));
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not save that change'));
      } finally {
        setBusy(false);
      }
    })();

  // The window is saved as a pair: sent one bound at a time, a start moved
  // past the saved end would be refused, or worse, stored as something else.
  const saveTimes = () => {
    if (!times.start || !times.end) return;
    if (times.end <= times.start) {
      setTimeError('The meeting must end after it starts.');
      return;
    }
    setTimeError('');
    if (times.start !== savedStart || times.end !== savedEnd) save({ start: times.start, end: times.end });
  };

  // Times typed but not saved (a reversed window is never saved) are not
  // what the commit would use, so it waits until they are.
  const timesUnsaved =
    preview?.settings.mode === MeetingMode.SCHEDULE &&
    (timeError !== '' || times.start !== savedStart || times.end !== savedEnd);

  const commit = async () => {
    if (timesUnsaved) return;
    // Read again before asking: a member matched or a mapping changed since
    // the preview loaded changes what the commit makes.
    let current: MeetingPreview;
    setBusy(true);
    try {
      current = await historicalImportService.getMeetingPreview(importId);
      setPreview(current);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not read the meeting rows'));
      return;
    } finally {
      setBusy(false);
    }
    if (!current.can_commit) return;
    const ok = await confirm({
      title: 'Create the business meetings?',
      message: `This makes ${countOf(Math.max(current.qualifying_dates - current.meetings_created, 0), 'past business meeting')}, each with a calendar event. Members on that date's rows are marked present, and every other current member who had joined by then is listed absent. None counts toward voting eligibility until your secretary confirms who was there, under Elections. Running it again creates nothing twice.`,
      confirmLabel: 'Create meetings',
      variant: 'info',
      cancelLabel: 'Not yet',
    });
    if (!ok) return;
    setBusy(true);
    try {
      setPreview(await historicalImportService.commitMeetings(importId));
      toast.success('Meetings created');
      announceStepChanged(HistoricalUndoStep.MEETINGS);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not create the meetings'));
    } finally {
      setBusy(false);
    }
  };

  const settings = preview?.settings;
  const scheduled = settings?.mode === MeetingMode.SCHEDULE;

  return (
    <section className="card space-y-4 p-4 sm:p-6" aria-labelledby="historical-meetings-heading">
      <div className="split-row gap-3 sm:items-start">
        <div className="split-row-main">
          <h2 id="historical-meetings-heading" className="text-theme-text-primary text-lg font-semibold">
            8. Business meetings
          </h2>
          <p className="text-theme-text-secondary mt-1 text-sm">
            Past business meetings from the old export, so voting eligibility can judge meeting attendance from real
            history instead of passing every member. Your secretary confirms each one before it counts, so plan to
            finish before the next election.
          </p>
        </div>
        {!opened && (
          <button type="button" className="split-row-aside btn-secondary" onClick={() => setOpened(true)}>
            Set up meetings
          </button>
        )}
      </div>

      {opened && !preview && <PreviewPending failed={loadFailed} onRetry={() => void load()} />}

      {preview && settings && (
        <>
          {preview.result && (
            <p role="status" className="alert-success text-sm">
              {countOf(preview.result.meetings_created ?? 0, 'meeting created', 'meetings created')},{' '}
              {countOf(preview.result.present ?? 0, 'attendance')} recorded.
            </p>
          )}
          {preview.meetings_created > 0 && (
            <div className="alert-warning text-sm">
              <p className="text-theme-text-primary">
                <strong>Next: confirm who was there, before the next election.</strong> These meetings do not count
                toward voting until your secretary compares each one with the minutes
                {canConfirm ? '.' : ', on the Past Meetings page under Elections.'}
                {!electionsOn && ' The Elections module is off, so an administrator needs to turn it on first.'}
              </p>
              {canConfirm && (
                <Link
                  to={PAST_MEETINGS_PATH}
                  className="text-theme-text-primary touch-target-phone inline-flex items-center font-medium underline"
                >
                  Confirm past meetings
                </Link>
              )}
            </div>
          )}

          <StepUndo
            importId={importId}
            step={HistoricalUndoStep.MEETINGS}
            noun="business meetings"
            onUndone={() => void load()}
          />

          <fieldset disabled={busy} className="space-y-2">
            <legend className="form-label">How meetings are found</legend>
            <label className="text-theme-text-primary flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="meeting-mode"
                className="form-checkbox rounded-full"
                checked={!scheduled}
                disabled={preview.headers.length === 0}
                onChange={() =>
                  // The server refuses column mode without a column; offer the
                  // first header, which the column picker then lets them change.
                  save({ mode: MeetingMode.COLUMN, column: settings.column || preview.headers[0] || '' })
                }
              />
              A column marks meetings
            </label>
            <label className="text-theme-text-primary flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="meeting-mode"
                className="form-checkbox rounded-full"
                checked={scheduled}
                onChange={() => save({ mode: MeetingMode.SCHEDULE })}
              />
              Meetings follow a schedule
            </label>
          </fieldset>

          <div className="field-grid gap-4">
            {scheduled ? (
              <>
                <div>
                  <label htmlFor="meeting-week" className="form-label">
                    Week of the month
                  </label>
                  <select
                    id="meeting-week"
                    className="form-input"
                    value={String(settings.week)}
                    disabled={busy}
                    onChange={(e) => save({ week: Number(e.target.value) })}
                  >
                    {WEEKS.map((w) => (
                      <option key={w.value} value={String(w.value)}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="meeting-weekday" className="form-label">
                    Day
                  </label>
                  <select
                    id="meeting-weekday"
                    className="form-input"
                    value={String(settings.weekday)}
                    disabled={busy}
                    onChange={(e) => save({ weekday: Number(e.target.value) })}
                  >
                    {WEEKDAYS.map((name, index) => (
                      <option key={name} value={String(index)}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="meeting-start" className="form-label">
                    Starts
                  </label>
                  <input
                    id="meeting-start"
                    type="time"
                    className="form-input"
                    value={times.start}
                    disabled={busy}
                    aria-invalid={timeError ? true : undefined}
                    aria-describedby={timeError ? 'meeting-time-error' : undefined}
                    onChange={(e) => setTimes((t) => ({ ...t, start: e.target.value }))}
                    onBlur={saveTimes}
                  />
                </div>
                <div>
                  <label htmlFor="meeting-end" className="form-label">
                    Ends
                  </label>
                  <input
                    id="meeting-end"
                    type="time"
                    className="form-input"
                    value={times.end}
                    disabled={busy}
                    aria-invalid={timeError ? true : undefined}
                    aria-describedby={timeError ? 'meeting-time-error' : undefined}
                    onChange={(e) => setTimes((t) => ({ ...t, end: e.target.value }))}
                    onBlur={saveTimes}
                  />
                  {timeError && (
                    <p id="meeting-time-error" role="alert" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                      {timeError}
                    </p>
                  )}
                  <p className="text-theme-text-secondary mt-1 text-xs">
                    A row counts when its times overlap this window. A row with no times counts only if it is
                    administrative hours.
                  </p>
                </div>
              </>
            ) : (
              <div>
                <label htmlFor="meeting-column" className="form-label">
                  Meeting column
                </label>
                <select
                  id="meeting-column"
                  className="form-input"
                  value={settings.column}
                  disabled={busy}
                  onChange={(e) => save({ column: e.target.value })}
                >
                  {!settings.column && <option value="">Choose a column</option>}
                  {preview.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
                <p className="text-theme-text-secondary mt-1 text-xs">A yes/no column marking a business meeting.</p>
              </div>
            )}
            <div>
              <label htmlFor="meeting-min-members" className="form-label">
                Members needed
              </label>
              <input
                inputMode="decimal"
                id="meeting-min-members"
                type="number"
                min={1}
                max={50}
                className="form-input"
                defaultValue={settings.min_members}
                key={`min-${settings.min_members}`}
                disabled={busy}
                onBlur={(e) => {
                  const value = Number(e.target.value);
                  if (!Number.isInteger(value) || value < 1 || value > 50) {
                    e.target.value = String(settings.min_members);
                  } else if (value !== settings.min_members) save({ min_members: value });
                }}
              />
              <p className="text-theme-text-secondary mt-1 text-xs">
                A date fewer members logged is not taken as a meeting held.
              </p>
            </div>
            <div>
              <label htmlFor="meeting-lookback" className="form-label">
                How far back
              </label>
              <select
                id="meeting-lookback"
                className="form-input"
                value={String(settings.lookback_months)}
                disabled={busy}
                aria-describedby="meeting-lookback-hint"
                onChange={(e) => save({ lookback_months: Number(e.target.value) })}
              >
                {LOOKBACKS.map((l) => (
                  <option key={l.value} value={String(l.value)}>
                    {l.label}
                  </option>
                ))}
              </select>
              <p id="meeting-lookback-hint" className="text-theme-text-secondary mt-1 text-xs">
                Every meeting waits for your secretary to confirm it, so going further back is more for them to check.
              </p>
            </div>
          </div>

          <p className="text-theme-text-secondary text-sm">
            <strong className="text-theme-text-primary">{countOf(preview.qualifying_dates, 'meeting')}</strong>
            {preview.first_date && preview.last_date
              ? ` from ${formatDate(preview.first_date, tz)} to ${formatDate(preview.last_date, tz)}`
              : ''}
            , from {countOf(preview.meeting_rows, 'meeting row')} on {countOf(preview.meeting_dates, 'date')}.
            {preview.meetings_created > 0 && ` ${formatNumber(preview.meetings_created)} already created.`}
          </p>

          {preview.skipped_rows > 0 && (
            <p className="alert-info text-sm">
              {countOf(preview.skipped_rows, 'meeting row names', 'meeting rows name')} someone not yet matched to a
              member. Decide who they are in an earlier step&apos;s member list and commit that step;{' '}
              {preview.skipped_rows === 1 ? 'that row then counts' : 'those rows then count'} here.
            </p>
          )}

          {preview.already_held_dates.length > 0 && (
            <p className="text-theme-text-secondary text-sm">
              {formatNumber(preview.already_held_dates.length)}{' '}
              {preview.already_held_dates.length === 1 ? 'date already has' : 'dates already have'} a business meeting
              on record and {preview.already_held_dates.length === 1 ? 'is' : 'are'} left as{' '}
              {preview.already_held_dates.length === 1 ? 'it is' : 'they are'}, so no member is counted twice:{' '}
              {preview.already_held_dates.map((d) => formatDate(d, tz)).join(', ')}.
            </p>
          )}

          {preview.short_dates.length > 0 && (
            <details>
              <summary className="text-theme-text-secondary cursor-pointer text-sm">
                {countOf(preview.short_dates.length, 'date')} with too few members, left out
              </summary>
              <ul
                aria-label="Dates with too few members"
                className="mt-2 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2"
              >
                {preview.short_dates.map((d) => (
                  <li key={d.date} className="text-theme-text-secondary">
                    {formatDate(d.date, tz)} · {d.members} {d.members === 1 ? 'member' : 'members'}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {preview.members.length > 0 && (
            <details>
              <summary className="text-theme-text-secondary cursor-pointer text-sm">
                Meetings attended by each member
              </summary>
              <table aria-label="Meetings attended by member" className="rwd-table mt-2 w-full text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="text-left">
                      Member
                    </th>
                    <th scope="col" className="text-right">
                      Meetings attended
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.members.map((m) => (
                    <tr key={m.user_id}>
                      <td data-label="Member" className="text-theme-text-primary">
                        {m.name}
                      </td>
                      <td data-label="Meetings attended" className="text-theme-text-secondary text-right">
                        {formatNumber(m.attended)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !preview.can_commit || timesUnsaved}
              onClick={() => void commit()}
            >
              {preview.meetings_created > 0 ? 'Add new meetings' : 'Create meetings'}
            </button>
          </div>
        </>
      )}
    </section>
  );
};

export default MeetingsSection;
