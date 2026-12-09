/**
 * Following up a low feedback rating, on the request's Requester feedback
 * section.
 *
 * Only a low rating is followed up (owner decision 2026-11-29); the backend
 * says which ratings are low and refuses a mark on any other, so this panel
 * renders nothing for a good one (pitfall #29). A mark records who, when and,
 * optionally, what was done; one made in error can be cleared, and its note
 * edited without changing who followed up or when (owner decision 2026-12-09).
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2 } from 'lucide-react';
import { outreachFeedbackService } from '../../services/outreachFeedbackServices';
import type { EventRequestFeedback } from '../../types/event';
import { FormField } from '../../components/ux/FormField';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDateTime } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { blankToNull } from '../../utils/formValues';

const NOTE_MAX = 2000;

interface FeedbackFollowUpPanelProps {
  requestId: string;
  feedback: EventRequestFeedback;
  onChange: (feedback: EventRequestFeedback) => void;
}

const NoteField: React.FC<{ value: string; onChange: (value: string) => void }> = ({ value, onChange }) => (
  <FormField label="What was done" optional maxLength={NOTE_MAX} count={value.length}>
    {(field) => (
      <textarea
        {...field}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={NOTE_MAX}
        rows={2}
        className="form-input"
        placeholder="For example: called the director and apologized for the late arrival"
      />
    )}
  </FormField>
);

const FeedbackFollowUpPanel: React.FC<FeedbackFollowUpPanelProps> = ({ requestId, feedback, onChange }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  // The note being edited on a follow-up already marked; null when not editing.
  const [draft, setDraft] = useState<string | null>(null);

  if (!feedback.low_rating) return null;

  const mark = async () => {
    setSaving(true);
    try {
      onChange(await outreachFeedbackService.markFollowedUp(requestId, note.trim() || undefined));
      setNote('');
      toast.success('Marked as followed up');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The follow-up could not be saved'));
    } finally {
      setSaving(false);
    }
  };

  const saveNote = async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      // An update: an emptied box sends null so the saved note is removed (pitfall #1).
      onChange(await outreachFeedbackService.editFollowUpNote(requestId, blankToNull(draft)));
      setDraft(null);
      toast.success('Note saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The note could not be saved'));
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    const agreed = await confirm({
      title: 'Not followed up after all?',
      message: 'The low rating will read as still open, and the note on the follow-up is removed.',
      confirmLabel: 'Mark as open',
      cancelLabel: 'Keep it',
    });
    if (!agreed) return;
    setSaving(true);
    try {
      onChange(await outreachFeedbackService.clearFollowUp(requestId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The follow-up could not be cleared'));
    } finally {
      setSaving(false);
    }
  };

  const followUp = feedback.follow_up;
  return (
    <div className="border-theme-surface-border rounded-lg border p-3">
      {followUp ? (
        <div className="space-y-2">
          <p className="text-theme-text-primary flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-400" aria-hidden="true" />
            Followed up
          </p>
          <p className="text-theme-text-secondary text-xs">
            {followUp.followed_up_by_name ? `${followUp.followed_up_by_name} · ` : ''}
            {formatDateTime(followUp.followed_up_at, tz)}
          </p>
          {draft === null ? (
            <>
              {followUp.note && <p className="text-theme-text-primary whitespace-pre-wrap">{followUp.note}</p>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  disabled={saving}
                  onClick={() => setDraft(followUp.note ?? '')}
                >
                  Edit note
                </button>
                <button type="button" className="btn-secondary text-sm" disabled={saving} onClick={() => void clear()}>
                  Not followed up after all
                </button>
              </div>
            </>
          ) : (
            <>
              <NoteField value={draft} onChange={setDraft} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary text-sm" disabled={saving} onClick={() => void saveNote()}>
                  Save note
                </button>
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  disabled={saving}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-theme-text-primary font-medium">
            <span className="mr-2 rounded-sm bg-red-800 px-1.5 py-0.5 text-xs font-medium text-white">Low rating</span>
            Not yet followed up
          </p>
          <NoteField value={note} onChange={setNote} />
          <button type="button" className="btn-primary text-sm" disabled={saving} onClick={() => void mark()}>
            Mark followed up
          </button>
        </div>
      )}
    </div>
  );
};

export default FeedbackFollowUpPanel;
