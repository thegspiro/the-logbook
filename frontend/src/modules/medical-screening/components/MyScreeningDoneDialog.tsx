/**
 * The member marks their own physical done, and may claim the time spent.
 *
 * Done counts toward compliance at once and shows to officers as recorded by
 * the member (owner decision 2026-12-07). When the department credits
 * physicals to an admin-hours category, the member may enter when the visit
 * started and ended; that becomes an admin-hours entry waiting for approval,
 * like any hours they type in. The times are read in the department's
 * timezone on the date it was done, and sent as UTC instants.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { FormField } from '../../../components/ux/FormField';
import { ErrorSummary } from '../../../components/ux/ErrorSummary';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useTimezone } from '../../../hooks/useTimezone';
import { getTodayLocalDate, localToUTC } from '../../../utils/dateFormatting';
import { medicalScreeningService } from '../services/api';
import type { MyScreeningCompleted, MyScreeningItem } from '../types';

type Field = 'completed_date' | 'hours_start' | 'hours_end';

const FIELDS: FieldSpecs<Field> = {
  completed_date: { id: 'my-done-date', label: 'Date it was done' },
  hours_start: { id: 'my-done-start', label: 'Started' },
  hours_end: { id: 'my-done-end', label: 'Finished' },
};

interface MyScreeningDoneDialogProps {
  item: MyScreeningItem | null;
  /** The department credits physicals to an admin-hours category. */
  offersHours: boolean;
  onClose: () => void;
  onSaved: (result: MyScreeningCompleted) => void;
}

export const MyScreeningDoneDialog: React.FC<MyScreeningDoneDialogProps> = ({
  item,
  offersHours,
  onClose,
  onSaved,
}) => {
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const [date, setDate] = useState('');
  const [claimHours, setClaimHours] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [saving, setSaving] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const { errors, formError, setErrors, setFromApiError, clear, summary } = useFieldErrors(FIELDS);

  // Reset on each open. The booked date is the likeliest answer, unless it
  // has not come yet.
  useEffect(() => {
    if (!item) return;
    const booked = item.appointment?.scheduled_date ?? '';
    setDate(booked && booked <= today ? booked : today);
    setStart((item.appointment?.scheduled_time ?? '').slice(0, 5));
    setEnd('');
    setClaimHours(false);
    clear();
  }, [item, today, clear]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;
    clear();
    const problems: Partial<Record<Field, string>> = {};
    if (!date) problems.completed_date = 'Enter the date it was done.';
    else if (date > today) problems.completed_date = "The date it was done can't be in the future.";
    const withHours = offersHours && claimHours;
    if (withHours) {
      if (!start) problems.hours_start = 'Enter when it started.';
      if (!end) problems.hours_end = 'Enter when it finished.';
      else if (start && end <= start) problems.hours_end = 'Enter a time after it started.';
    }
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      setFocusKey((k) => k + 1);
      return;
    }
    setSaving(true);
    try {
      const result = await medicalScreeningService.completeMyScreening(item.requirement_id, {
        completed_date: date,
        hours_start: withHours ? localToUTC(`${date}T${start}`, tz) || undefined : undefined,
        hours_end: withHours ? localToUTC(`${date}T${end}`, tz) || undefined : undefined,
      });
      toast.success(
        result.hours_claimed
          ? 'Marked done, waiting on the doctor. Your hours are waiting for approval.'
          : 'Marked done, waiting on the doctor.'
      );
      onSaved(result);
    } catch (err: unknown) {
      setFromApiError(err, 'This could not be marked done. Try again.');
      setFocusKey((k) => k + 1);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={item !== null}
      onClose={onClose}
      title="Mark it done"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {saving ? 'Saving…' : 'Mark done'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {item?.requirement_name}. It then waits on the doctor. If you went before it was due, you stay up to date
          while you wait.
        </p>
        <ErrorSummary items={summary} formError={formError} focusKey={focusKey} />
        <FormField
          id={FIELDS.completed_date.id}
          label={FIELDS.completed_date.label}
          required
          error={errors.completed_date}
        >
          {(control) => (
            <input
              {...control}
              type="date"
              className="form-input"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
        </FormField>
        {offersHours && (
          <>
            <label className="touch:min-h-11 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={claimHours}
                onChange={(e) => setClaimHours(e.target.checked)}
              />
              <span>
                <span className="text-theme-text-primary">Claim the time as admin hours</span>
                <span className="text-theme-text-muted block text-xs">
                  Waits for approval like any hours you enter, and says only &ldquo;Department physical&rdquo;.
                </span>
              </span>
            </label>
            {claimHours && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={FIELDS.hours_start.id}
                  label={FIELDS.hours_start.label}
                  required
                  error={errors.hours_start}
                >
                  {(control) => (
                    <input
                      {...control}
                      type="time"
                      className="form-input"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField id={FIELDS.hours_end.id} label={FIELDS.hours_end.label} required error={errors.hours_end}>
                  {(control) => (
                    <input
                      {...control}
                      type="time"
                      className="form-input"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  )}
                </FormField>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};
