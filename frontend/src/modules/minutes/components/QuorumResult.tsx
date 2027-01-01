/**
 * Whether quorum was met, and the officer's control for setting it by hand.
 *
 * The server calculates the result from the roll and settles it at approval.
 * A result set by hand is kept instead, and says who set it and why.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { PromptDialog } from '../../../components/ux/PromptDialog';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { minutesService } from '../services/api';
import type { MeetingMinutes } from '../types/minutes';
import { MeetingQuorumDialog } from './MeetingQuorumDialog';

interface QuorumResultProps {
  minutes: MeetingMinutes;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}

export const QuorumResult: React.FC<QuorumResultProps> = ({ minutes, canEdit, onChanged }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [proposed, setProposed] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [choosingFigure, setChoosingFigure] = useState(false);

  const clearOverride = async () => {
    const ok = await confirm({
      title: 'Use the calculated result?',
      message: 'The result set by hand, and the reason given for it, are removed from these minutes.',
      confirmLabel: 'Use the calculated result',
      cancelLabel: 'Keep it',
      variant: 'warning',
    });
    if (!ok) return;
    await save(() => minutesService.clearQuorumOverride(minutes.id), 'Using the calculated quorum again');
  };

  const met = minutes.quorum_met ?? null;
  const overridden = Boolean(minutes.quorum_override_reason);
  if (met === null && !canEdit) return null;

  const count = minutes.quorum_count ?? null;
  const required = minutes.quorum_required ?? null;

  const save = async (change: () => Promise<void>, done: string) => {
    setSaving(true);
    try {
      await change();
      setProposed(null);
      toast.success(done);
      await onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The quorum result could not be saved'));
    } finally {
      setSaving(false);
    }
  };

  const setByHand = (result: boolean) => (
    <button
      type="button"
      disabled={saving}
      onClick={() => setProposed(result)}
      className="text-theme-text-secondary touch:min-h-11 text-xs underline"
    >
      Set as {result ? 'met' : 'not met'}
    </button>
  );

  return (
    <div className="min-w-0">
      <span className="text-theme-text-muted">Quorum:</span>
      {met === null ? (
        <div className="text-theme-text-primary font-medium">No result</div>
      ) : (
        <div className={`font-medium ${met ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}`}>
          {met ? 'Met' : 'Not Met'}
          {count !== null && (required === null ? ` (${count})` : ` (${count} of ${required} required)`)}
        </div>
      )}
      {minutes.quorum_basis && (
        <p className="text-theme-text-secondary text-xs break-words">
          {minutes.quorum_basis}
          {minutes.quorum_type && ' (this meeting only)'}
        </p>
      )}
      {overridden && (
        <p className="text-theme-text-secondary text-xs break-words">
          Set by {minutes.quorum_override_by_name || 'an officer'}
          {minutes.quorum_override_at ? `, ${formatDateTime(minutes.quorum_override_at, tz)}` : ''}:{' '}
          {minutes.quorum_override_reason}
        </p>
      )}
      {canEdit && (
        <div className="mt-1 flex flex-wrap gap-3">
          {met !== true && setByHand(true)}
          {met !== false && setByHand(false)}
          {overridden && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void clearOverride()}
              className="text-theme-text-secondary touch:min-h-11 text-xs underline"
            >
              Use the calculated result
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => setChoosingFigure(true)}
            className="text-theme-text-secondary touch:min-h-11 text-left text-xs underline"
          >
            Change the number needed
          </button>
        </div>
      )}
      {choosingFigure && (
        <MeetingQuorumDialog minutes={minutes} onClose={() => setChoosingFigure(false)} onChanged={onChanged} />
      )}
      <PromptDialog
        isOpen={proposed !== null}
        onClose={() => setProposed(null)}
        onSubmit={(reason) => {
          const result = proposed;
          if (result === null) return;
          void save(() => minutesService.overrideQuorum(minutes.id, result, reason), 'Quorum result set');
        }}
        title={proposed ? 'Set quorum as met' : 'Set quorum as not met'}
        message="This replaces the result worked out from the roll, and stays when the minutes are approved."
        label="Why the calculated result is wrong"
        required
        minLength={10}
        multiline
        askBeforeDiscard
        hint="Printed with the minutes, beside your name."
        confirmLabel="Set the result"
        confirmVariant="warning"
        loading={saving}
      />
    </div>
  );
};
