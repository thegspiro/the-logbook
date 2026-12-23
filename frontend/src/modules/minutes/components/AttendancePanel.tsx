/**
 * The roll call of a set of minutes.
 *
 * Read-only for everyone who can open the minutes; editable by a minutes
 * manager while the minutes are a draft. Each line carries a status (present,
 * late, left early, represented by proxy, excused, absent, guest) and an
 * optional note. The server derives `present` from the status and decides who
 * counts toward quorum under the department's setting, so this screen sets
 * neither — it would only be one more place to disagree.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2, UserPlus, Users } from 'lucide-react';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { minutesService } from '../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import type { AttendanceListing, AttendanceStatus, AttendeeEntry } from '../types/minutes';
import {
  ATTENDANCE_LISTINGS,
  ATTENDANCE_LISTING_LABELS,
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  isListed,
  rollStatusesFor,
  statusOf,
} from '../utils/attendance';

const STATUS_CHIP: Record<AttendanceStatus, string> = {
  present: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
  late: 'bg-lime-100 text-lime-800 dark:bg-lime-500/20 dark:text-lime-400',
  left_early: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-400',
  proxy: 'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300',
  excused: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400',
  absent: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400',
  guest: 'bg-theme-surface-secondary text-theme-text-primary',
};

interface AttendancePanelProps {
  minutesId: string;
  attendees: AttendeeEntry[];
  /** What the minutes name: this set's own choice, else the department's. */
  listing?: AttendanceListing;
  /** This set's own choice; null follows the department default. */
  listingOverride?: AttendanceListing | null;
  canEdit: boolean;
  /** Called after a save so the parent can reload the minutes (quorum moves). */
  onSaved: () => Promise<void> | void;
}

export const AttendancePanel: React.FC<AttendancePanelProps> = ({
  minutesId,
  attendees,
  listing = 'all',
  listingOverride = null,
  canEdit,
  onSaved,
}) => {
  const { confirm } = useConfirm();
  const [editing, setEditing] = useState(false);
  // The roll as it was opened, to tell whether anything has been changed.
  const [opened, setOpened] = useState<AttendeeEntry[]>([]);
  const [rows, setRows] = useState<AttendeeEntry[]>([]);
  const [guestName, setGuestName] = useState('');
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  // Whether the department uses proxies, read when the roll is opened for
  // editing (the settings read needs minutes.manage, which editing needs too).
  // Unknown reads as no: the status is then offered only on a line that
  // already holds it.
  const [proxyAttendance, setProxyAttendance] = useState(false);

  useEffect(() => {
    if (!editing) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const settings = await minutesService.getReminderSettings();
        if (!cancelled) setProxyAttendance(settings.proxy_attendance);
      } catch {
        if (!cancelled) setProxyAttendance(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [editing]);

  // The roll is recorded in full and edited in full; the listing only decides
  // what a reader of the minutes is shown.
  const shown = attendees.filter((a) => isListed(statusOf(a), listing));
  const hiddenCount = attendees.length - shown.length;
  const counts = ATTENDANCE_STATUSES.map((status) => ({
    status,
    count: shown.filter((a) => statusOf(a) === status).length,
  })).filter((c) => c.count > 0);

  const [savingListing, setSavingListing] = useState(false);
  const changeListing = async (value: string) => {
    setSavingListing(true);
    try {
      // An explicit null clears the override so the department default applies.
      await minutesService.updateMinutes(minutesId, { attendance_listing: value === '' ? null : value });
      await onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to change how attendance is listed'));
    } finally {
      setSavingListing(false);
    }
  };

  const startEditing = () => {
    const roll = attendees.map((a) => ({ ...a, status: statusOf(a) }));
    setRows(roll);
    setOpened(roll);
    setGuestName('');
    setEditing(true);
  };

  const changed = guestName.trim() !== '' || JSON.stringify(rows) !== JSON.stringify(opened);
  const requestCancel = useDiscardGuard({
    isDirty: editing && changed,
    onClose: () => setEditing(false),
    message: 'The changes you made to the roll have not been saved. Leaving will lose them.',
  });

  const setRow = (index: number, patch: Partial<AttendeeEntry>) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const handleSuggest = async () => {
    // The suggestion is built from the saved roll, so it replaces every row.
    if (
      changed &&
      !(await confirm({
        title: 'Replace the roll?',
        message:
          'The suggestion replaces the roll on screen, including the guests, statuses and notes you have not saved yet.',
        confirmLabel: 'Replace it',
        cancelLabel: 'Keep my changes',
      }))
    )
      return;
    setSuggesting(true);
    try {
      const suggestions = await minutesService.getAttendanceSuggestions(minutesId);
      setRows(suggestions.entries.map((a) => ({ ...a, status: statusOf(a) })));
      toast.success(
        suggestions.source === 'event'
          ? `Roll filled in from check-ins at ${suggestions.event_title ?? 'the linked event'}. Review it before saving.`
          : 'Roll filled in from the member list, everyone marked absent. Mark who was there.'
      );
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not build a roll call'));
    } finally {
      setSuggesting(false);
    }
  };

  const handleAddGuest = () => {
    const name = guestName.trim();
    if (!name) return;
    setRows((current) => [...current, { name, status: 'guest', present: false }]);
    setGuestName('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // Every field the roll owns is sent, so a note the secretary cleared is
      // cleared rather than silently kept (an omitted key means "leave alone").
      await minutesService.updateMinutes(minutesId, {
        attendees: rows.map((row) => ({
          user_id: row.user_id ?? null,
          name: row.name.trim(),
          role: blankToNull(row.role),
          status: statusOf(row),
          note: blankToNull(row.note),
        })),
      });
      // Quorum is a count of this roll; refresh it, but a department with no
      // quorum rule configured must not turn a saved roll into an error.
      try {
        await minutesService.recalculateQuorum(minutesId);
      } catch {
        // Quorum checking is optional and the roll itself is already saved.
      }
      await onSaved();
      setEditing(false);
      toast.success('Attendance saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save attendance'));
    } finally {
      setSaving(false);
    }
  };

  if (!editing && attendees.length === 0 && !canEdit) return null;

  return (
    <div className="border-theme-surface-border mt-4 border-t pt-4" aria-labelledby="attendance-heading">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 id="attendance-heading" className="text-theme-text-secondary flex items-center gap-2 text-sm font-medium">
          <Users className="h-4 w-4" aria-hidden="true" />
          Attendance ({shown.length})
        </h3>
        {canEdit && !editing && (
          <button type="button" onClick={startEditing} className="btn-secondary touch:min-h-11 text-sm">
            {attendees.length === 0 ? 'Take roll call' : 'Edit attendance'}
          </button>
        )}
      </div>

      {!editing && (
        <>
          {counts.length > 0 && (
            <p className="text-theme-text-muted mb-2 text-xs">
              {counts.map((c) => `${c.count} ${ATTENDANCE_STATUS_LABELS[c.status].toLowerCase()}`).join(' · ')}
            </p>
          )}
          {attendees.length === 0 ? (
            <p className="text-theme-text-muted text-xs italic">No roll call recorded.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {shown.map((a, i) => {
                const status = statusOf(a);
                return (
                  <li
                    key={`${a.user_id ?? 'guest'}-${i}`}
                    className={`rounded-sm px-2 py-1 text-xs ${STATUS_CHIP[status]}`}
                    title={a.note ?? undefined}
                  >
                    {a.name}
                    {a.role ? ` (${a.role})` : ''}
                    <span className="ml-1 font-semibold">{`· ${ATTENDANCE_STATUS_LABELS[status]}`}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {!editing && canEdit && attendees.length > 0 && (
        <div className="mt-3">
          <label htmlFor="attendance-listing" className="form-label">
            Who these minutes name
          </label>
          <select
            id="attendance-listing"
            className="form-input sm:w-72"
            value={listingOverride ?? ''}
            disabled={savingListing}
            onChange={(e) => {
              void changeListing(e.target.value);
            }}
          >
            <option value="">
              {/* With no override of its own, the listing in force is the department's. */}
              {listingOverride === null
                ? `Department default (${ATTENDANCE_LISTING_LABELS[listing].toLowerCase()})`
                : 'Department default'}
            </option>
            {ATTENDANCE_LISTINGS.map((value) => (
              <option key={value} value={value}>
                {ATTENDANCE_LISTING_LABELS[value]}
              </option>
            ))}
          </select>
          {hiddenCount > 0 && (
            <p className="text-theme-text-muted mt-1 text-xs">
              {hiddenCount} {hiddenCount === 1 ? 'member is' : 'members are'} recorded but not named on the minutes, the
              printed copy or the published copy.
            </p>
          )}
        </div>
      )}

      {editing && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={suggesting}
              onClick={() => {
                void handleSuggest();
              }}
              className="btn-secondary touch:min-h-11 text-sm"
            >
              {suggesting ? 'Building…' : 'Suggest from event or members'}
            </button>
            <button
              type="button"
              onClick={() =>
                setRows((current) =>
                  current.map((row) => (statusOf(row) === 'guest' ? row : { ...row, status: 'present' }))
                )
              }
              className="btn-secondary touch:min-h-11 text-sm"
            >
              Mark all members present
            </button>
          </div>

          {rows.length === 0 && (
            <p className="text-theme-text-muted text-xs italic">
              Nobody on the roll yet. Use the suggestion above, or add guests below.
            </p>
          )}

          <ul className="space-y-2">
            {rows.map((row, index) => (
              <li
                key={`${row.user_id ?? 'guest'}-${index}`}
                className="border-theme-surface-border grid grid-cols-1 gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)_auto] sm:items-center"
              >
                <span className="text-theme-text-primary truncate text-sm font-medium">{row.name}</span>
                <div>
                  <label htmlFor={`attendance-status-${index}`} className="sr-only">
                    Attendance for {row.name}
                  </label>
                  <select
                    id={`attendance-status-${index}`}
                    value={statusOf(row)}
                    onChange={(e) => setRow(index, { status: e.target.value as AttendanceStatus })}
                    className="form-input"
                  >
                    {rollStatusesFor(proxyAttendance, statusOf(row)).map((status) => (
                      <option key={status} value={status}>
                        {ATTENDANCE_STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`attendance-note-${index}`} className="sr-only">
                    Note for {row.name}
                  </label>
                  <input
                    id={`attendance-note-${index}`}
                    type="text"
                    maxLength={300}
                    placeholder="Note (arrived 7:20, left at 8:45…)"
                    value={row.note ?? ''}
                    onChange={(e) => setRow(index, { note: e.target.value })}
                    className="form-input"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                  className="btn-icon text-red-600 hover:text-red-700"
                  aria-label={`Remove ${row.name} from the roll`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label htmlFor="attendance-guest-name" className="form-label">
                Add a guest
              </label>
              <input
                id="attendance-guest-name"
                type="text"
                maxLength={200}
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddGuest();
                  }
                }}
                className="form-input"
              />
            </div>
            <button
              type="button"
              onClick={handleAddGuest}
              disabled={!guestName.trim()}
              className="btn-secondary touch:min-h-11 inline-flex items-center gap-1 text-sm"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Add guest
            </button>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                void handleSave();
              }}
              className="btn-primary touch:min-h-11"
            >
              {saving ? 'Saving…' : 'Save attendance'}
            </button>
            <button type="button" disabled={saving} onClick={requestCancel} className="btn-secondary">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendancePanel;
