import { useState } from 'react';
import { Modal } from '@/components/Modal';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import { getErrorMessage } from '@/utils/errorHandling';
import { TextField } from '../builder/BuilderFields';

export function RetakeUnlockDialog({
  testId,
  userId,
  name,
  testName,
  onClose,
  onUnlocked,
}: {
  testId: string;
  userId: string;
  name: string;
  testName: string;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const unlock = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await knowledgeTestService.createRetakeUnlock(testId, { user_id: userId, note: note.trim() || null });
      onUnlocked();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not unlock the retake'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      title="Unlock retake"
      onClose={() => {
        if (!saving) onClose();
      }}
      isDirty={Boolean(note) && !saving}
      closeOnEscape={!saving}
      showCloseButton={!saving}
      onSubmit={(e) => {
        e.preventDefault();
        void unlock();
      }}
      footer={
        <button type="submit" disabled={saving} className="btn-primary">
          Confirm unlock
        </button>
      }
    >
      <div className="space-y-3">
        <p>
          Give <strong>{name}</strong> one more attempt at <strong>{testName}</strong>. This lifts the cooldown and
          officer-unlock rule for that attempt, but does not lift attempt limits.
        </p>
        <fieldset disabled={saving}>
          <TextField label="Retake note (optional)" value={note} change={setNote} rows={2} maxLength={500} />
        </fieldset>
        {error && (
          <p role="alert" className="alert-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
