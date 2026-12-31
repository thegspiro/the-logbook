/**
 * The dialogs an officer decides a member's clearance in, shared by the
 * member's profile and the Clearance to Staff page.
 */

import React, { useState } from 'react';
import { Modal } from '../Modal';
import { FormField } from '../ux/FormField';
import { staffingClearanceService } from '../../services/staffingClearanceService';
import { CLEARANCE_REASON_LABELS } from '../../constants/clearance';
import type { ClearanceChange, ClearanceHoldReason } from '../../types/staffingClearance';
import { getErrorMessage } from '../../utils/errorHandling';
import { blankToNull } from '../../utils/formValues';

export const NOTE_MAX_LENGTH = 2000;

interface DialogButtonsProps {
  saving: boolean;
  label: string;
  onClose: () => void;
}

export const ClearanceDialogButtons: React.FC<DialogButtonsProps> = ({ saving, label, onClose }) => (
  <div className="flex flex-wrap justify-end gap-2">
    <button type="button" className="btn-secondary btn-md" onClick={onClose} disabled={saving}>
      Cancel
    </button>
    <button type="submit" className="btn-primary" disabled={saving}>
      {saving ? 'Saving…' : label}
    </button>
  </div>
);

interface NoteDialogProps<T> {
  title: string;
  /** What happens when the officer presses the button. */
  children: React.ReactNode;
  noteLabel: string;
  noteHint: string;
  buttonLabel: string;
  onClose: () => void;
  submit: (payload: { note: string | null }) => Promise<T>;
  onDone: (result: T) => void;
}

/** One decision with an optional note. */
const NoteDialog = <T,>({
  title,
  children,
  noteLabel,
  noteHint,
  buttonLabel,
  onClose,
  submit,
  onDone,
}: NoteDialogProps<T>) => {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      setSaving(true);
      setError(null);
      onDone(await submit({ note: blankToNull(note) }));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The change was not saved.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      isDirty={Boolean(note)}
      onSubmit={(event) => void handleSubmit(event)}
      footer={<ClearanceDialogButtons saving={saving} label={buttonLabel} onClose={onClose} />}
    >
      <div className="space-y-4">
        <div className="text-theme-text-secondary space-y-2 text-sm">{children}</div>
        <FormField label={noteLabel} optional maxLength={NOTE_MAX_LENGTH} count={note.length} hint={noteHint}>
          {(field) => (
            <textarea
              {...field}
              className="form-input"
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

export interface ClearanceDialogProps {
  userId: string;
  memberName: string;
  onClose: () => void;
  onDone: (change: ClearanceChange) => void;
}

interface EndHoldDialogProps extends ClearanceDialogProps {
  hold: { id: string; reason: ClearanceHoldReason; label?: string | null | undefined };
  /** Whether this is the only thing holding them; left out where that is not known. */
  lastReason?: boolean | undefined;
}

export const EndHoldDialog: React.FC<EndHoldDialogProps> = ({
  userId,
  memberName,
  hold,
  lastReason,
  onClose,
  onDone,
}) => (
  <NoteDialog
    title={lastReason ? `Clear ${memberName} to staff` : 'Confirm this is resolved'}
    noteLabel="Message to the member"
    noteHint="Added to their email and kept on the record. For example, how you checked."
    buttonLabel={lastReason ? 'Clear and email them' : 'Confirm and email them'}
    onClose={onClose}
    submit={(payload) => staffingClearanceService.endHold(userId, hold.id, payload)}
    onDone={onDone}
  >
    <p>
      Reason: {hold.label ?? CLEARANCE_REASON_LABELS[hold.reason]}.{' '}
      {lastReason
        ? 'This is the only reason, so they will be cleared to staff. Shifts they were taken off are not put back.'
        : lastReason === false
          ? 'They stay not cleared until the other reasons end too.'
          : `${memberName} is cleared to staff once nothing else holds them. Shifts they were taken off are not put back.`}
    </p>
  </NoteDialog>
);

interface LapseDecisionProps<T> {
  userId: string;
  memberName: string;
  lapse: { hold_id: string; label: string };
  onClose: () => void;
  onDone: (result: T) => void;
}

/** Mark a member not cleared for a proposed lapse. */
export const ConfirmLapseDialog: React.FC<LapseDecisionProps<ClearanceChange> & { futureShifts: number }> = ({
  userId,
  memberName,
  lapse,
  futureShifts,
  onClose,
  onDone,
}) => (
  <NoteDialog
    title={`Mark ${memberName} not cleared to staff`}
    noteLabel="Message to the member"
    noteHint="Added to their email, which already names what lapsed. For example, who can help them fix it."
    buttonLabel="Mark not cleared and email them"
    onClose={onClose}
    submit={(payload) => staffingClearanceService.confirmLapse(userId, lapse.hold_id, payload)}
    onDone={onDone}
  >
    <p>Reason: {lapse.label}.</p>
    <p>
      They can still sign in and attend classes, but cannot take a crew seat until this is fixed.
      {futureShifts > 0 &&
        ` They are taken off ${futureShifts} ${futureShifts === 1 ? 'shift that has' : 'shifts that have'} not started.`}
    </p>
  </NoteDialog>
);

/** Leave a member cleared despite a lapse. */
export const DismissLapseDialog: React.FC<LapseDecisionProps<void>> = ({
  userId,
  memberName,
  lapse,
  onClose,
  onDone,
}) => (
  <NoteDialog
    title={`Keep ${memberName} cleared to staff`}
    noteLabel="Why"
    noteHint="Kept on the record. It is not emailed to the member."
    buttonLabel="Keep them cleared"
    onClose={onClose}
    submit={(payload) => staffingClearanceService.dismissLapse(userId, lapse.hold_id, payload)}
    onDone={onDone}
  >
    <p>
      {lapse.label} stays as it is and they stay cleared. You are asked again only if they fix it and it lapses another
      time.
    </p>
  </NoteDialog>
);
