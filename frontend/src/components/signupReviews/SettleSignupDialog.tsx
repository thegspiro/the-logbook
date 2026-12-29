/**
 * What happened with one imported sign-up: the member was there, was not,
 * somebody else covered it, or the question can be dropped (owner decisions,
 * 2026-12-28).
 */

import React, { useEffect, useId, useState } from 'react';
import { signupReviewService } from '../../services/signupReviewService';
import type { SignupReviewItem, SignupReviewMember } from '../../types/signupReview';
import { formatForDateTimeInput, localToUTC } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { Modal } from '../Modal';
import { signupWhen } from './signupWhen';

type Answer = 'record' | 'absent' | 'covered' | 'dismiss';

interface Props {
  item: SignupReviewItem;
  /** The signed-in officer, who cannot record their own time. */
  viewerId: string | undefined;
  tz: string;
  onClose: () => void;
  onSettled: () => void;
}

const ANSWERS: { value: Answer; label: string; hint: string }[] = [
  { value: 'record', label: 'They were there', hint: 'Record the time. It counts toward their hours.' },
  { value: 'absent', label: 'They did not attend', hint: 'The seat is marked as a no-show.' },
  {
    value: 'covered',
    label: 'Somebody else covered it',
    hint: 'The seat moves to that member. If no time of theirs matches, they are listed here in turn.',
  },
  { value: 'dismiss', label: 'Dismiss', hint: 'Stop asking. Nothing changes, and it does not count as attending.' },
];

const SettleSignupDialog: React.FC<Props> = ({ item, viewerId, tz, onClose, onSettled }) => {
  const id = useId();
  const own = item.member_id === viewerId;
  // Filler times from a date-only import are not a suggestion worth making.
  const firstStart = item.has_times ? formatForDateTimeInput(item.starts_at, tz) : '';
  const firstEnd = item.has_times ? formatForDateTimeInput(item.ends_at, tz) : '';
  const [answer, setAnswer] = useState<Answer | ''>('');
  const [start, setStart] = useState(firstStart);
  const [end, setEnd] = useState(firstEnd);
  const [coverId, setCoverId] = useState('');
  const [note, setNote] = useState('');
  const [members, setMembers] = useState<SignupReviewMember[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (answer !== 'covered' || members) return;
    let current = true;
    signupReviewService
      .members()
      .then((found) => {
        if (current) setMembers(found);
      })
      .catch((err: unknown) => {
        if (current) setError(getErrorMessage(err, 'Could not read the member list. Close this and try again.'));
      });
    return () => {
      current = false;
    };
  }, [answer, members]);

  const save = async () => {
    const said = note.trim() || undefined;
    setError(null);
    if (!answer) {
      setError('Choose what happened.');
      return;
    }
    if (answer === 'record' && (!start || !end)) {
      setError('Enter when they started and finished.');
      return;
    }
    if (answer === 'record' && end <= start) {
      setError('The end time must be after the start time.');
      return;
    }
    if (answer === 'covered' && !coverId) {
      setError('Choose who covered it.');
      return;
    }
    setSaving(true);
    try {
      if (answer === 'record') {
        await signupReviewService.recordTime(item.id, localToUTC(start, tz), localToUTC(end, tz), said);
      } else if (answer === 'covered') {
        await signupReviewService.markCovered(item.id, coverId, said);
      } else {
        await signupReviewService.settle([item.id], answer, said);
      }
      onSettled();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save that answer'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`What happened with ${item.member}'s sign-up?`}
      noValidate
      isDirty={Boolean(answer || note || start !== firstStart || end !== firstEnd)}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {item.title ? `${item.title}, ` : ''}
          {item.activity} · {signupWhen(item, tz)}
        </p>

        <fieldset className="space-y-2">
          <legend className="form-label">What happened</legend>
          {ANSWERS.map(({ value, label, hint }) => {
            const blocked = value === 'record' && own;
            return (
              <label key={value} className="touch:min-h-11 flex items-start gap-2">
                <input
                  type="radio"
                  name={`${id}-answer`}
                  className="mt-1"
                  value={value}
                  checked={answer === value}
                  disabled={saving || blocked}
                  onChange={() => setAnswer(value)}
                />
                <span>
                  <span className="text-theme-text-primary block text-sm font-medium">{label}</span>
                  <span className="text-theme-text-secondary block text-xs">
                    {blocked ? 'Another officer has to record your own time.' : hint}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        {answer === 'record' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-start`} className="form-label">
                Started
              </label>
              <input
                id={`${id}-start`}
                type="datetime-local"
                className="form-input"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`${id}-end`} className="form-label">
                Finished
              </label>
              <input
                id={`${id}-end`}
                type="datetime-local"
                className="form-input"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </div>
          </div>
        )}

        {answer === 'covered' && (
          <div>
            <label htmlFor={`${id}-cover`} className="form-label">
              Who covered it
            </label>
            <select
              id={`${id}-cover`}
              className="form-input"
              value={coverId}
              disabled={!members}
              onChange={(e) => setCoverId(e.target.value)}
            >
              <option value="">{members ? 'Choose a member' : 'Reading members…'}</option>
              {(members ?? [])
                .filter((member) => member.id !== item.member_id)
                .map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor={`${id}-note`} className="form-label">
            Note (optional)
          </label>
          <textarea
            id={`${id}-note`}
            className="form-input"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {error && (
          <p role="alert" className="alert-danger text-sm">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

export default SettleSignupDialog;
