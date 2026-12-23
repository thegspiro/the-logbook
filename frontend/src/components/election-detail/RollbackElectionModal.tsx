import React, { useState } from 'react';
import { useDialog } from '../../hooks/useDialog';
import DateTimeQuarterHour from '../ux/DateTimeQuarterHour';
import { formatDateTime, getTodayLocalDate, localToUTC } from '../../utils/dateFormatting';

interface RollbackElectionModalProps {
  currentStatus: string;
  targetStatus: string;
  rolling: boolean;
  error: string | null;
  /** When voting was set to end. Reopening after it needs a new end. */
  endDate: string;
  /** No votes were cast, so reopening retires every ballot link already sent. */
  linksRetired: boolean;
  timezone: string;
  /** `newEndDate` is the picker's department-zone value, or undefined to keep the end as it is. */
  onSubmit: (reason: string, newEndDate: string | undefined) => void;
  onClose: () => void;
}

const RollbackElectionModal: React.FC<RollbackElectionModalProps> = ({
  currentStatus,
  targetStatus,
  rolling,
  error,
  endDate,
  linksRetired,
  timezone,
  onSubmit,
  onClose,
}) => {
  const dialogRef = useDialog<HTMLDivElement>({ onClose, closeOnEscape: !rolling });

  const [rollbackReason, setRollbackReason] = useState('');
  const [newEndDate, setNewEndDate] = useState('');

  // Reopened past its end, the election would close again within minutes, so
  // the server refuses it without a new end (rollback_election).
  const reopening = targetStatus.toLowerCase() === 'open';
  const needsNewEnd = reopening && new Date(endDate).getTime() <= Date.now();
  const newEndMs = newEndDate ? new Date(localToUTC(newEndDate, timezone)).getTime() : Number.NaN;
  const newEndIsPast = Number.isFinite(newEndMs) && newEndMs <= Date.now();
  const endIsReady = !needsNewEnd || (Number.isFinite(newEndMs) && !newEndIsPast);

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rollback-election-modal-title"
    >
      <div ref={dialogRef} className="modal-panel modal-panel-scroll w-full max-w-lg">
        <div className="border-theme-surface-border border-b px-6 py-4">
          <h3 id="rollback-election-modal-title" className="text-theme-text-primary text-lg font-medium">
            Roll Back Election
          </h3>
        </div>

        <div className="px-6 py-4">
          <div className="mb-4 border-l-4 border-orange-500 bg-orange-500/10 p-4">
            <div className="flex">
              <div className="shrink-0">
                <svg
                  className="h-5 w-5 text-orange-700 dark:text-orange-400"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <div className="ml-3">
                <h3 className="text-sm font-medium text-orange-700 dark:text-orange-300">Before you roll back</h3>
                <div className="mt-2 text-sm text-orange-700 dark:text-orange-300">
                  <p>Rolling back this election will:</p>
                  <ul className="mt-1 list-inside list-disc space-y-1">
                    <li>
                      Change the election status from <strong>{currentStatus.toUpperCase()}</strong> to{' '}
                      <strong>{targetStatus.toUpperCase()}</strong>
                    </li>
                    <li>Send email notifications to all leadership members</li>
                    <li>Create an audit trail entry with your reason</li>
                    {reopening && (
                      <li>
                        {linksRetired
                          ? 'Reopen voting. Every ballot link already emailed stops working, so ballots must be sent again'
                          : 'Reopen voting. Ballot links already emailed to members who have not voted work until voting ends'}
                      </li>
                    )}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div
              className="mb-4 rounded-sm border border-red-500/30 bg-red-500/10 p-3"
              role="alert"
              aria-live="assertive"
            >
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="text-theme-text-secondary block text-sm font-medium">Current Status</label>
              <div className="text-theme-text-primary mt-1 text-sm font-semibold">{currentStatus.toUpperCase()}</div>
            </div>

            <div>
              <label className="text-theme-text-secondary block text-sm font-medium">New Status After Rollback</label>
              <div className="mt-1 text-sm font-semibold text-green-700 dark:text-green-600">
                {targetStatus.toUpperCase()}
              </div>
            </div>

            {needsNewEnd && (
              <div>
                <label htmlFor="rollback-new-end" className="text-theme-text-secondary block text-sm font-medium">
                  New End Time <span aria-hidden="true">*</span>
                </label>
                <DateTimeQuarterHour
                  id="rollback-new-end"
                  timeLabel="New end time"
                  value={newEndDate}
                  onChange={setNewEndDate}
                  className="form-input mt-1 shadow-xs"
                  min={getTodayLocalDate(timezone)}
                  timezone={timezone}
                />
                <p
                  className={`mt-1 text-xs ${newEndIsPast ? 'text-red-700 dark:text-red-300' : 'text-theme-text-muted'}`}
                >
                  {newEndIsPast
                    ? 'That time has already passed. Pick a later one.'
                    : `Voting was set to end ${formatDateTime(endDate, timezone)}, which has passed.`}
                </p>
              </div>
            )}

            <div>
              <label htmlFor="rollback-reason" className="text-theme-text-secondary block text-sm font-medium">
                Reason for Rollback <span aria-hidden="true">*</span>{' '}
                <span className="text-theme-text-muted text-xs">(minimum 10 characters)</span>
              </label>
              <textarea
                id="rollback-reason"
                value={rollbackReason}
                onChange={(e) => setRollbackReason(e.target.value)}
                rows={4}
                maxLength={500}
                placeholder="e.g. Counting error found; all ballots need a recount"
                className="form-input mt-1 shadow-xs"
                required
                aria-required="true"
              />
              <p className="text-theme-text-muted mt-1 text-xs">
                This reason will be sent to all leadership members and logged in the audit trail.
              </p>
            </div>
          </div>

          <div className="mt-6 flex justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              disabled={rolling}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-md border px-4 py-2 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSubmit(rollbackReason, needsNewEnd ? newEndDate : undefined)}
              disabled={rolling || rollbackReason.trim().length < 10 || !endIsReady}
              className="rounded-md bg-orange-700 px-4 py-2 text-white hover:bg-orange-800 disabled:opacity-50"
            >
              {rolling ? 'Rolling Back...' : 'Roll Back Election'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RollbackElectionModal;
