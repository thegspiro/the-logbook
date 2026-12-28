/** Add a past meeting the import missed. The date is all it needs. */

import React, { useEffect, useState } from 'react';
import { Modal } from '../../../../components/Modal';
import { FIELD_ERROR_CLASS, FormField } from '../../../../components/ux/FormField';
import type { MeetingType } from '../../../minutes/types/minutes';
import { MEETING_TYPE_OPTIONS } from '../../../minutes/utils/meetingTypes';
import { pastMeetingService } from '../../../../services/pastMeetingService';
import type { PastMeetingDetail } from '../../../../types/pastMeeting';
import { getErrorMessage } from '../../../../utils/errorHandling';

const TITLE_MAX = 255;

interface AddPastMeetingDialogProps {
  isOpen: boolean;
  /** The department's current date: a past meeting cannot be later. */
  today: string;
  onClose: () => void;
  onAdded: (meeting: PastMeetingDetail) => void;
}

export const AddPastMeetingDialog: React.FC<AddPastMeetingDialogProps> = ({ isOpen, today, onClose, onAdded }) => {
  const [date, setDate] = useState('');
  const [type, setType] = useState<MeetingType>('business');
  const [title, setTitle] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDate('');
    setType('business');
    setTitle('');
    setDateError(null);
    setError(null);
  }, [isOpen]);

  const add = async () => {
    const problem = !date
      ? 'Enter the date of the meeting.'
      : date > today
        ? 'The date must not be in the future.'
        : null;
    setDateError(problem);
    if (problem) {
      document.getElementById('past-meeting-date')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onAdded(
        await pastMeetingService.create({
          meeting_date: date,
          meeting_type: type,
          title: title.trim() || undefined,
        })
      );
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not add the meeting'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add a past meeting"
      isDirty={date !== '' || title.trim() !== ''}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
      footer={
        <button type="submit" className="btn-primary" disabled={busy}>
          Add meeting
        </button>
      }
    >
      <div className="space-y-4">
        <FormField label="Date" required error={dateError} id="past-meeting-date">
          {(field) => (
            <input
              {...field}
              type="date"
              className="form-input"
              max={today}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setDateError(null);
              }}
            />
          )}
        </FormField>
        <FormField
          label="Kind of meeting"
          hint="Some voter rules count only certain kinds, so choose the one the minutes show."
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={type}
              onChange={(e) => setType(e.target.value as MeetingType)}
            >
              {MEETING_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField label="Title" optional maxLength={TITLE_MAX} count={title.length}>
          {(field) => (
            <input {...field} className="form-input" value={title} onChange={(e) => setTitle(e.target.value)} />
          )}
        </FormField>
        {error && (
          <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

export default AddPastMeetingDialog;
