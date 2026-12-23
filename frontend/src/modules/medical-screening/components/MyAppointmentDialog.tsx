/**
 * The member books, or moves, their own appointment for one requirement.
 *
 * The appointment is set whole: the date, and the time when they have one —
 * a time left blank is saved as no time. With the box ticked (the default),
 * they are emailed the confirmation and its calendar invite, exactly as when
 * an officer books it. The day-before reminder does not depend on the box.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { FormField } from '../../../components/ux/FormField';
import { ErrorSummary } from '../../../components/ux/ErrorSummary';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useTimezone } from '../../../hooks/useTimezone';
import { getTodayLocalDate } from '../../../utils/dateFormatting';
import { medicalScreeningService } from '../services/api';
import type { MyScreeningItem, MyScreenings } from '../types';

type Field = 'scheduled_date' | 'scheduled_time';

const FIELDS: FieldSpecs<Field> = {
  scheduled_date: { id: 'my-appointment-date', label: 'Date' },
  scheduled_time: { id: 'my-appointment-time', label: 'Time' },
};

interface MyAppointmentDialogProps {
  item: MyScreeningItem | null;
  onClose: () => void;
  onSaved: (mine: MyScreenings) => void;
}

export const MyAppointmentDialog: React.FC<MyAppointmentDialogProps> = ({ item, onClose, onSaved }) => {
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const { errors, formError, setErrors, setFromApiError, clear, summary } = useFieldErrors(FIELDS);

  // Reset on each open, so one requirement's entry is never filed against the next.
  useEffect(() => {
    if (!item) return;
    setDate(item.appointment?.scheduled_date ?? '');
    setTime((item.appointment?.scheduled_time ?? '').slice(0, 5));
    setNotify(true);
    clear();
  }, [item, clear]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;
    clear();
    if (!date) {
      setErrors({ scheduled_date: 'Choose the date of your appointment.' });
      setFocusKey((k) => k + 1);
      return;
    }
    if (date < today) {
      setErrors({ scheduled_date: 'Choose today or a later date. If it already happened, mark it done instead.' });
      setFocusKey((k) => k + 1);
      return;
    }
    setSaving(true);
    try {
      const mine = await medicalScreeningService.setMyAppointment(item.requirement_id, {
        scheduled_date: date,
        scheduled_time: time || undefined,
        notify,
      });
      if (mine.confirmation_sent) {
        toast.success('Appointment saved. A confirmation is on its way.');
      } else if (notify) {
        toast.success('Appointment saved. No confirmation was emailed, so note the date and time yourself.');
      } else {
        toast.success('Appointment saved.');
      }
      onSaved(mine);
    } catch (err: unknown) {
      setFromApiError(err, 'Your appointment could not be saved. Try again.');
      setFocusKey((k) => k + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={item !== null}
      onClose={onClose}
      title={item?.appointment ? 'Change your appointment' : 'Set your appointment'}
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {saving ? 'Saving…' : 'Save appointment'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">{item?.requirement_name}</p>
        <ErrorSummary items={summary} formError={formError} focusKey={focusKey} />
        <FormField
          id={FIELDS.scheduled_date.id}
          label={FIELDS.scheduled_date.label}
          required
          error={errors.scheduled_date}
        >
          {(control) => (
            <input
              {...control}
              type="date"
              className="form-input"
              min={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={FIELDS.scheduled_time.id}
          label={FIELDS.scheduled_time.label}
          optional
          hint="Goes in your confirmation email and its calendar invite."
          error={errors.scheduled_time}
        >
          {(control) => (
            <input
              {...control}
              type="time"
              className="form-input"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          )}
        </FormField>
        <label className="touch:min-h-11 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox mt-0.5"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
          <span>
            <span className="text-theme-text-primary">Email me a confirmation with a calendar invite</span>
            <span className="text-theme-text-muted block text-xs">
              With the office&apos;s details and a link to this page. The day-before reminder follows your email
              settings.
            </span>
          </span>
        </label>
      </div>
    </Modal>
  );
};
